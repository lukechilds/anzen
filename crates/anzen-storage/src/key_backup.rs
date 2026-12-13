//! The platform's recovery copy of a device's keys: on an iPhone, iCloud Keychain.
//!
//! The store can add, list and read, and nothing else. There is no way to replace or remove a
//! saved key through it, so no code path here can lose one. What a record means, when one is
//! saved and when one is restored is decided by the wallet, not here and not by the platform.

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{cell::RefCell, rc::Rc};
use zeroize::Zeroizing;

/// A saved key as the platform lists it: its name, and when the platform saved it (Unix
/// seconds, zero when the platform can't say). Neither is secret.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SavedKey {
    pub name: String,
    #[serde(default)]
    pub saved_at: u64,
}

pub trait KeyBackupStore {
    /// Save `record` under `name`. A name that is already saved keeps what it has.
    fn add(&self, name: &str, record: &str) -> Result<()>;
    fn list(&self) -> Result<Vec<SavedKey>>;
    fn read(&self, name: &str) -> Result<Option<Zeroizing<String>>>;
}

thread_local! {
    static STORE: RefCell<Option<Rc<dyn KeyBackupStore>>> = const { RefCell::new(None) };
}

/// Run `operation` with the platform's store in reach. Without this scope there is no store,
/// which is how a signer, the command line and Android run.
pub fn with_key_backups<T>(store: Rc<dyn KeyBackupStore>, operation: impl FnOnce() -> T) -> T {
    struct Restore(Option<Rc<dyn KeyBackupStore>>);
    impl Drop for Restore {
        fn drop(&mut self) {
            STORE.with(|active| *active.borrow_mut() = self.0.take());
        }
    }
    let _restore = Restore(STORE.with(|active| active.borrow_mut().replace(store)));
    operation()
}

/// The store in reach, if the platform has one.
pub fn key_backups() -> Option<Rc<dyn KeyBackupStore>> {
    STORE.with(|active| active.borrow().clone())
}

/// A name is the hash of what it names, in hex: safe to hand to any platform as an identifier.
pub fn valid_name(name: &str) -> bool {
    name.len() == 64
        && name
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// A store reached through one JSON call, as native adapters and the browser host provide it:
/// `{"method":"add","name":..,"record":..}`, `{"method":"list"}` (an array of [`SavedKey`]) and
/// `{"method":"read","name":..}` (the record, or null).
pub struct JsonKeyBackups<F>(pub F);

impl<F: Fn(Value) -> Result<Value>> KeyBackupStore for JsonKeyBackups<F> {
    fn add(&self, name: &str, record: &str) -> Result<()> {
        if !valid_name(name) {
            bail!("invalid key backup name");
        }
        (self.0)(json!({ "method": "add", "name": name, "record": record })).map(|_| ())
    }

    fn list(&self) -> Result<Vec<SavedKey>> {
        let saved: Vec<SavedKey> =
            serde_json::from_value((self.0)(json!({ "method": "list" }))?)
                .context("the platform's list of saved keys could not be read")?;
        Ok(saved
            .into_iter()
            .filter(|key| valid_name(&key.name))
            .collect())
    }

    fn read(&self, name: &str) -> Result<Option<Zeroizing<String>>> {
        if !valid_name(name) {
            bail!("invalid key backup name");
        }
        match (self.0)(json!({ "method": "read", "name": name }))? {
            Value::Null => Ok(None),
            Value::String(record) => Ok(Some(Zeroizing::new(record))),
            _ => bail!("the platform returned a saved key in a form that could not be read"),
        }
    }
}

/// A store in memory, for tests of what uses one.
#[derive(Default)]
pub struct MemoryKeyBackups {
    saved: RefCell<Vec<(String, String, u64)>>,
}

impl MemoryKeyBackups {
    /// Take a saved key away behind the store's back, as its owner can from the platform's
    /// settings. Not part of [`KeyBackupStore`]: nothing that uses a store can do this.
    pub fn lose(&self, name: &str) {
        self.saved.borrow_mut().retain(|(saved, ..)| saved != name);
    }
}

impl KeyBackupStore for MemoryKeyBackups {
    fn add(&self, name: &str, record: &str) -> Result<()> {
        let mut saved = self.saved.borrow_mut();
        if !saved.iter().any(|(existing, ..)| existing == name) {
            let at = saved.len() as u64 + 1;
            saved.push((name.to_owned(), record.to_owned(), at));
        }
        Ok(())
    }

    fn list(&self) -> Result<Vec<SavedKey>> {
        Ok(self
            .saved
            .borrow()
            .iter()
            .map(|(name, _, saved_at)| SavedKey {
                name: name.clone(),
                saved_at: *saved_at,
            })
            .collect())
    }

    fn read(&self, name: &str) -> Result<Option<Zeroizing<String>>> {
        Ok(self
            .saved
            .borrow()
            .iter()
            .find(|(saved, ..)| saved == name)
            .map(|(_, record, _)| Zeroizing::new(record.clone())))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NAME: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    #[test]
    fn a_saved_key_is_never_replaced_and_the_scope_ends_with_its_operation() {
        assert!(key_backups().is_none());
        let store = Rc::new(MemoryKeyBackups::default());
        with_key_backups(store.clone(), || {
            let reached = key_backups().unwrap();
            reached.add(NAME, "first").unwrap();
            reached.add(NAME, "second").unwrap();
            assert_eq!(&**reached.read(NAME).unwrap().unwrap(), "first");
            assert_eq!(reached.list().unwrap().len(), 1);
        });
        assert!(key_backups().is_none());
    }

    #[test]
    fn a_json_store_refuses_names_that_are_not_hashes_and_drops_them_from_lists() {
        let store = JsonKeyBackups(|request: Value| {
            Ok(match request["method"].as_str() {
                Some("list") => json!([{ "name": NAME, "saved_at": 7 }, { "name": "../other" }]),
                Some("read") => json!("record"),
                _ => Value::Null,
            })
        });
        assert!(store.add("not a hash", "record").is_err());
        assert!(store.read("../other").is_err());
        assert_eq!(
            store.list().unwrap(),
            vec![SavedKey {
                name: NAME.into(),
                saved_at: 7
            }]
        );
        assert_eq!(&**store.read(NAME).unwrap().unwrap(), "record");
    }
}
