//! The phone's keys, saved with the platform so a lost phone is not a lost wallet.
//!
//! Each key this phone holds is saved once, under a name that is the hash of what it is, so
//! two different keys can never be saved under one name and saving again changes nothing. The
//! platform's store cannot replace or remove (see `anzen_storage::key_backup`); this module
//! only ever adds what is missing. A phone with no store keeps its keys on the device alone.

use super::{RestoredPhoneSummary, WalletApplication};
use anyhow::{Context, Result, bail};
use anzen_common::{
    cloud_backup::RecoveryPayload,
    keys::DeviceKeys,
    recovery_bundle::RecoveryVaultBundle,
    storage::{
        self, DeviceFile, PHONE_DEVICE_FILE,
        fs::StoragePath,
        key_backup::{KeyBackupStore, key_backups},
        network_name,
    },
};
use bitcoin::{
    Network,
    hashes::{Hash, sha256},
    key::Secp256k1,
};
use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

const KIND: &str = "anzen-phone-key";

/// What is saved: everything `phone/device.json` holds, which is everything the phone's wallet
/// and its vault key are derived from.
#[derive(Serialize, Deserialize)]
struct Record {
    version: u8,
    kind: String,
    network: String,
    mnemonic: String,
    vault_key_index: u32,
    recovery_locktime: u32,
}

impl Drop for Record {
    fn drop(&mut self) {
        self.mnemonic.zeroize();
    }
}

impl Record {
    fn of(device: &DeviceFile) -> Self {
        Self {
            version: 1,
            kind: KIND.into(),
            network: device.network.clone(),
            mnemonic: device.mnemonic.clone(),
            vault_key_index: device.vault_key_index,
            recovery_locktime: device.recovery_locktime,
        }
    }

    /// The hash of what the record is, so the name can only ever belong to this key.
    fn name(&self) -> String {
        let mut engine = sha256::Hash::engine();
        for part in [
            b"anzen.key-backup.v1".as_slice(),
            self.network.as_bytes(),
            self.mnemonic.as_bytes(),
            &self.vault_key_index.to_be_bytes(),
            &self.recovery_locktime.to_be_bytes(),
        ] {
            bitcoin::hashes::HashEngine::input(&mut engine, &(part.len() as u32).to_be_bytes());
            bitcoin::hashes::HashEngine::input(&mut engine, part);
        }
        sha256::Hash::from_engine(engine).to_string()
    }

    /// A record as the platform returned it, accepted only if it is what its name says.
    fn read(store: &dyn KeyBackupStore, name: &str) -> Result<Option<Self>> {
        let Some(text) = store.read(name)? else {
            return Ok(None);
        };
        let record: Self = serde_json::from_str(&text).context("a saved key could not be read")?;
        if record.version != 1 || record.kind != KIND || record.name() != name {
            bail!("a saved key is not what its name says it is");
        }
        Ok(Some(record))
    }

    fn keys(&self) -> Result<DeviceKeys> {
        DeviceKeys::parse_for_network_at_index(
            &Secp256k1::new(),
            &self.mnemonic,
            storage::parse_network_name(&self.network)?,
            self.vault_key_index,
        )
    }
}

/// Whether this phone's keys are saved with the platform, for the app to say truthfully.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum KeyBackupState {
    /// Every key this phone holds is in the platform's store.
    Saved,
    /// The platform has no store: the keys are on this phone only.
    Unavailable,
    /// There is a store, and it did not take or return the keys.
    Failed { reason: String },
}

/// A wallet the platform has saved, by what is public about it.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct SavedWallet {
    pub name: String,
    /// When the platform saved it, in Unix seconds; zero when the platform can't say.
    pub saved_at: u64,
    /// The key this wallet brings to a vault.
    pub vault_pubkey: String,
    /// A short name for the wallet, as other wallets show a master key's fingerprint.
    pub fingerprint: String,
    /// This phone already holds it.
    pub current: bool,
}

impl WalletApplication {
    /// The key files this phone holds: its own, and one made for a rotation that has not
    /// finished, which the vault may already have moved to.
    fn held_keys(&self) -> Result<Vec<DeviceFile>> {
        let mut held = Vec::new();
        for relative in [PHONE_DEVICE_FILE, super::rotation::PENDING_KEY_FILE] {
            let path = self.data_dir.join(relative);
            if path.storage_exists() {
                held.push(storage::read_json(&path)?);
            }
        }
        Ok(held)
    }

    /// Save any key this phone holds that the platform's store does not have, and check each
    /// reads back as itself. Never fails a command: what happened is the state it returns.
    pub fn ensure_key_backup(&self) -> KeyBackupState {
        let Some(store) = key_backups() else {
            return KeyBackupState::Unavailable;
        };
        let saved = || -> Result<()> {
            let names: Vec<String> = store.list()?.into_iter().map(|key| key.name).collect();
            for device in self.held_keys()? {
                let record = Record::of(&device);
                let name = record.name();
                if !names.contains(&name) {
                    store.add(&name, &serde_json::to_string(&record)?)?;
                }
                if Record::read(&*store, &name)?.is_none() {
                    bail!("the saved key was not there to read back");
                }
            }
            Ok(())
        };
        match saved() {
            Ok(()) => KeyBackupState::Saved,
            Err(error) => KeyBackupState::Failed {
                reason: format!("{error:#}"),
            },
        }
    }

    /// The wallets the platform has saved for `network`, newest first. A saved key that can't
    /// be read, or isn't what its name says, is left out.
    pub fn key_backups(&self, network: Network) -> Result<Vec<SavedWallet>> {
        self.check_access(network)?;
        let Some(store) = key_backups() else {
            return Ok(Vec::new());
        };
        let held: Vec<String> = self
            .held_keys()
            .unwrap_or_default()
            .iter()
            .map(|device| Record::of(device).name())
            .collect();
        let mut wallets = Vec::new();
        for key in store.list()? {
            let Ok(Some(record)) = Record::read(&*store, &key.name) else {
                continue;
            };
            if record.network != network_name(network) {
                continue;
            }
            let Ok(keys) = record.keys() else { continue };
            wallets.push(SavedWallet {
                current: held.contains(&key.name),
                name: key.name,
                saved_at: key.saved_at,
                vault_pubkey: keys.vault_pubkey.to_string(),
                fingerprint: keys.master_xpriv.fingerprint(&Secp256k1::new()).to_string(),
            });
        }
        wallets.sort_by(|a, b| b.saved_at.cmp(&a.saved_at).then(a.name.cmp(&b.name)));
        Ok(wallets)
    }

    /// Recovering a vault on a new phone, once the signer has shared the vault: the key its lost
    /// phone held, found among the keys the platform saved, becomes the key to rotate the vault
    /// away from. It stands in for the recovery backup file and the signer's approval to open
    /// it; the rotation that follows, and the signer's approval of that, are unchanged.
    ///
    /// A phone that was restored with the lost phone's own wallet holds that key as its own, and
    /// a vault is only ever rotated to a key no other phone has held. With `replace_this_wallet`
    /// it gets a new wallet of its own first; the restored one is set aside on the device, and is
    /// the key recovered from, so its bitcoin is moved across with the rest.
    pub fn recover_vault_key(&self, replace_this_wallet: bool) -> Result<RestoredPhoneSummary> {
        let source_path = self.data_dir.join("phone/recovery-source.json");
        if storage::config_exists(&self.data_dir) || !source_path.storage_exists() {
            bail!("ask the signer for the vault to recover first, on a phone with no vault");
        }
        let config = self.recovery_source()?;
        let network = config.bitcoin_network()?;
        self.check_access(network)?;
        let payload = |device: &DeviceFile| RecoveryPayload {
            version: 1,
            kind: "vault-recovery-payload".into(),
            network: config.network.clone(),
            phone_mnemonic: device.mnemonic.clone(),
            phone_vault_key_index: device.vault_key_index,
            phone_vault_pubkey: config.phone_vault_pubkey.clone(),
            vault_descriptor: config.vault_descriptor.clone(),
            vault_address: config.vault_address.clone(),
        };
        let own: DeviceFile = storage::read_json(&self.data_dir.join(PHONE_DEVICE_FILE))?;
        if self.public_identity()?.vault_pubkey == config.phone_vault_pubkey {
            if !replace_this_wallet {
                bail!(
                    "this phone holds the lost phone's own wallet: recovering the vault gives it a new one"
                );
            }
            let mut old = payload(&own);
            old.validate_against(&config)?;
            // What the signer shared lives beside the keys that are about to be set aside.
            let bundle_path = self.data_dir.join("phone/recovery-bundle.json");
            let bundle: Option<RecoveryVaultBundle> = if bundle_path.storage_exists() {
                Some(storage::read_json(&bundle_path)?)
            } else {
                None
            };
            storage::set_aside(&self.data_dir, "phone")?;
            crate::initialize(&self.data_dir, network)?;
            storage::write_json(&source_path, &config)?;
            if let Some(bundle) = bundle {
                storage::write_json(&bundle_path, &bundle)?;
            }
            let stored = self.store_recovered_payload(&config, &old);
            old.phone_mnemonic.zeroize();
            stored?;
            return self.restored_phone();
        }
        let store = key_backups().context("this device has nowhere that saves wallets")?;
        for key in store.list()? {
            let Ok(Some(record)) = Record::read(&*store, &key.name) else {
                continue;
            };
            if record.network != config.network
                || record.keys().map_or(true, |keys| {
                    keys.vault_pubkey.to_string() != config.phone_vault_pubkey
                })
            {
                continue;
            }
            let mut old = payload(&DeviceFile {
                kind: "phone".into(),
                network: record.network.clone(),
                mnemonic: record.mnemonic.clone(),
                vault_key_index: record.vault_key_index,
                recovery_locktime: record.recovery_locktime,
            });
            let stored = self.store_recovered_payload(&config, &old);
            old.phone_mnemonic.zeroize();
            stored?;
            return self.restored_phone();
        }
        bail!("no saved key for this vault was found: load its recovery backup instead")
    }

    /// Whether this phone would take a saved wallet in place of its own: it has no vault, and
    /// the wallet it has, if any, has never had a transaction.
    pub fn can_restore_key_backup(&self) -> bool {
        if storage::config_exists(&self.data_dir)
            || self
                .data_dir
                .join(storage::PHONE_BACKUP_FILE)
                .storage_exists()
        {
            return false;
        }
        !self.data_dir.join(PHONE_DEVICE_FILE).storage_exists()
            || crate::HotWallet::open_or_create(&self.data_dir)
                .is_ok_and(|wallet| !wallet.has_history())
    }

    /// Make a saved wallet this phone's wallet. Only before vault setup, and only while the
    /// wallet it replaces has no transactions; that wallet's keys are set aside, not deleted.
    pub fn restore_key_backup(&self, network: Network, name: &str) -> Result<()> {
        self.check_access(network)?;
        let store = key_backups().context("this device has nowhere that saves wallets")?;
        let record =
            Record::read(&*store, name)?.context("that saved wallet is no longer there")?;
        if record.network != network_name(network) {
            bail!("that saved wallet is for a different Bitcoin network");
        }
        if self
            .held_keys()?
            .first()
            .is_some_and(|device| Record::of(device).name() == name)
        {
            return Ok(());
        }
        crate::restore_phone(
            &self.data_dir,
            network,
            &record.mnemonic,
            record.vault_key_index,
            record.recovery_locktime,
        )?;
        Ok(())
    }
}
