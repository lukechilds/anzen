//! A device's SHRINCS vault key and the record of its one-time keys.
//!
//! SHRINCS is a hash-based signature scheme: it stays secure against a quantum computer, at the
//! cost of large signatures and of state. A vault key is a tree of 1,024 one-time keys
//! ([`SHRINCS_STRUCTURE`]). Each signature uses one up, and signing two different messages with
//! the same one lets anyone forge. So a device keeps a record ([`ShrincsSigner`]) of which
//! one-time key each message used, and writes it before it releases a signature.
//!
//! The scheme can also sign without state, with a signature eight times the size. Anzen never
//! does: every fee is fixed before signing, for a signature of exactly
//! [`SHRINCS_SIGNATURE_LEN`] bytes. A device whose key is used up, or whose record is missing,
//! refuses to sign.

use super::keys::DeviceKeys;
use anyhow::{Context, Result, bail, ensure};
use anzen_protocol::script::{
    DeviceKey, SHRINCS_SIGNATURE_CAPACITY, SHRINCS_SIGNATURE_LEN, SHRINCS_STRUCTURE, Scheme,
    ShrincsKey,
};
use anzen_shrincs::{PublicKey, SecretKey, SignatureKind, Structure};
use anzen_storage::{fs::StoragePath, read_json, write_json};
use bitcoin::Network;
use hkdf::Hkdf;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};
use zeroize::Zeroizing;

/// SHRINCSnet in `rust-bitcoin`'s terms. It is a signet of its own, with signet's addresses, and
/// `rust-bitcoin` has no name for it; testnet4 has the same addresses and no other use here.
pub const SHRINCSNET: Network = Network::Testnet4;

/// SHRINCSnet's second block, which tells it from every other signet: they share a first block.
pub const SHRINCSNET_BLOCK_ONE: &str =
    "000001723d91eb85aab7bf877ed5c62ac000e4791376fb55f299ded4b5c865b2";

/// The first block of `network`'s chain. SHRINCSnet starts from signet's.
pub fn genesis_hash(network: Network) -> bitcoin::BlockHash {
    let chain = if network == SHRINCSNET {
        Network::Signet
    } else {
        network
    };
    bitcoin::blockdata::constants::genesis_block(chain).block_hash()
}

/// Vaults on SHRINCSnet use SHRINCS keys; vaults everywhere else use secp256k1 keys.
pub fn scheme(network: Network) -> Scheme {
    if network == SHRINCSNET {
        Scheme::Shrincs
    } else {
        Scheme::Taproot
    }
}

/// The key a device contributes to a vault on its network: its SHRINCS key where vaults use
/// them, its secp256k1 vault key everywhere else.
pub fn device_key(device: &DeviceKeys) -> Result<DeviceKey> {
    Ok(match scheme(device.network) {
        Scheme::Taproot => crate::protocol::key(device.vault_pubkey).into(),
        Scheme::Shrincs => ShrincsKeys::derive(device)?.public.into(),
    })
}

/// A device's SHRINCS vault key, derived from its recovery phrase.
pub struct ShrincsKeys {
    secret: SecretKey,
    pub public: ShrincsKey,
}

impl ShrincsKeys {
    /// The SHRINCS key beside the device's secp256k1 vault key at the same index.
    pub fn derive(device: &DeviceKeys) -> Result<Self> {
        let mut seed = Zeroizing::new([0_u8; anzen_shrincs::SEED_SIZE]);
        let mut info = Vec::with_capacity(8);
        // The coin type of the device's other keys: 0 on mainnet, 1 on every test network.
        info.extend_from_slice(&u32::from(device.network != Network::Bitcoin).to_be_bytes());
        info.extend_from_slice(&device.vault_key_index.to_be_bytes());
        Hkdf::<Sha256>::new(Some(b"anzen/shrincs/v1"), &device.seed)
            .expand(&info, &mut *seed)
            .map_err(|_| anyhow::anyhow!("could not derive the SHRINCS seed"))?;
        let structure =
            Structure::from_bytes(SHRINCS_STRUCTURE).map_err(|error| anyhow::anyhow!("{error}"))?;
        let (secret, public) =
            anzen_shrincs::keygen(&seed, structure).map_err(|error| anyhow::anyhow!("{error}"))?;
        Ok(Self {
            secret,
            public: ShrincsKey(public.to_bytes()),
        })
    }
}

/// Which one-time key each message was signed with.
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    version: u8,
    public_key: String,
    /// How many one-time keys are used: the index of the next free one.
    used: u64,
    /// The one-time key each message used, by the message's hex. Signing the same message again
    /// repeats the same signature and uses nothing up.
    messages: BTreeMap<String, u64>,
}

/// A device's SHRINCS key with the record of the one-time keys it has used.
pub struct ShrincsSigner {
    keys: ShrincsKeys,
    record: PathBuf,
}

impl ShrincsSigner {
    fn path(directory: &Path, key: &ShrincsKey) -> PathBuf {
        directory
            .join("shrincs")
            .join(format!("{}.json", key.to_hex()))
    }

    /// Start the record of a key that has never signed. Only for a key that was just generated:
    /// a key that comes from a recovery phrase may have signed before, and nothing here can tell
    /// how often. `directory` is the device's own (`phone` or `hww`).
    pub fn start_record(directory: &Path, device: &DeviceKeys) -> Result<ShrincsKey> {
        let keys = ShrincsKeys::derive(device)?;
        let path = Self::path(directory, &keys.public);
        ensure!(
            !path.storage_exists(),
            "this SHRINCS key already has a record of its signatures"
        );
        write_json(
            &path,
            &Record {
                version: 1,
                public_key: keys.public.to_hex(),
                used: 0,
                messages: BTreeMap::new(),
            },
        )?;
        Ok(keys.public)
    }

    /// The device's key with its record, which must exist.
    pub fn open(directory: &Path, device: &DeviceKeys) -> Result<Self> {
        let keys = ShrincsKeys::derive(device)?;
        let record = Self::path(directory, &keys.public);
        let signer = Self { keys, record };
        signer.record()?;
        Ok(signer)
    }

    pub fn public_key(&self) -> ShrincsKey {
        self.keys.public
    }

    /// How many more messages this key can sign.
    pub fn remaining(&self) -> Result<u64> {
        Ok(SHRINCS_SIGNATURE_CAPACITY - self.record()?.used)
    }

    fn record(&self) -> Result<Record> {
        ensure!(
            self.record.storage_exists(),
            "this device has no record of the signatures its SHRINCS key has made, so it cannot \
             sign safely. A SHRINCS key restored from a recovery phrase cannot sign"
        );
        let record: Record = read_json(&self.record)?;
        ensure!(
            record.version == 1
                && record.public_key == self.keys.public.to_hex()
                && record.used <= SHRINCS_SIGNATURE_CAPACITY
                && record.messages.values().all(|index| *index < record.used),
            "the record of this SHRINCS key's signatures is damaged"
        );
        Ok(record)
    }

    /// Sign `message` with a one-time key no other message has used, recording that first.
    pub fn sign(&self, message: &[u8; 32]) -> Result<Vec<u8>> {
        let mut record = self.record()?;
        let name = anzen_protocol::hex::encode(message);
        let index = match record.messages.get(&name) {
            Some(index) => *index,
            None => {
                let index = record.used;
                if index >= SHRINCS_SIGNATURE_CAPACITY {
                    bail!(
                        "this SHRINCS key has made all {SHRINCS_SIGNATURE_CAPACITY} of its \
                         signatures; replace the key to keep signing"
                    );
                }
                record.used = index + 1;
                record.messages.insert(name, index);
                write_json(&self.record, &record)
                    .context("could not record the signature; nothing was signed")?;
                index
            }
        };
        let signature = anzen_shrincs::sign(message, b"", &self.keys.secret, Some(index), None)
            .map_err(|error| anyhow::anyhow!("{error}"))?;
        // Never release anything but a stateful signature from the one-time key just recorded.
        ensure!(
            signature.len() == SHRINCS_SIGNATURE_LEN
                && matches!(
                    anzen_shrincs::signature_kind(&signature),
                    Some(SignatureKind::Stateful { .. })
                ),
            "SHRINCS signing did not produce a stateful signature"
        );
        Ok(signature)
    }
}

/// Check a stateful SHRINCS signature of the size every fee assumes.
pub fn verify(key: &ShrincsKey, message: &[u8; 32], signature: &[u8]) -> Result<()> {
    ensure!(
        signature.len() == SHRINCS_SIGNATURE_LEN
            && anzen_shrincs::verify(message, signature, b"", &PublicKey::from_bytes(key.0)),
        "invalid SHRINCS signature"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use bitcoin::key::Secp256k1;

    fn device() -> DeviceKeys {
        DeviceKeys::generate_for_network(&Secp256k1::new(), SHRINCSNET).unwrap()
    }

    #[test]
    fn signatures_are_the_size_fees_assume_and_verify() {
        let directory = tempfile::tempdir().unwrap();
        let device = device();
        let key = ShrincsSigner::start_record(directory.path(), &device).unwrap();
        let signer = ShrincsSigner::open(directory.path(), &device).unwrap();
        assert_eq!(signer.public_key(), key);
        for byte in 0..3_u8 {
            let signature = signer.sign(&[byte; 32]).unwrap();
            assert_eq!(signature.len(), SHRINCS_SIGNATURE_LEN);
            verify(&key, &[byte; 32], &signature).unwrap();
            assert!(verify(&key, &[byte + 1; 32], &signature).is_err());
        }
        assert_eq!(signer.remaining().unwrap(), SHRINCS_SIGNATURE_CAPACITY - 3);
    }

    #[test]
    fn a_one_time_key_never_signs_two_messages() {
        let directory = tempfile::tempdir().unwrap();
        let device = device();
        ShrincsSigner::start_record(directory.path(), &device).unwrap();
        let signer = ShrincsSigner::open(directory.path(), &device).unwrap();
        let leaf = |signature: &[u8]| anzen_shrincs::signature_kind(signature).unwrap();
        let first = signer.sign(&[1; 32]).unwrap();
        let second = signer.sign(&[2; 32]).unwrap();
        assert_ne!(leaf(&first), leaf(&second));
        // The same message again is the same signature, from the same one-time key.
        let reopened = ShrincsSigner::open(directory.path(), &device).unwrap();
        assert_eq!(reopened.sign(&[1; 32]).unwrap(), first);
        assert_eq!(
            reopened.remaining().unwrap(),
            SHRINCS_SIGNATURE_CAPACITY - 2
        );
    }

    #[test]
    fn a_key_without_its_record_refuses_to_sign() {
        let directory = tempfile::tempdir().unwrap();
        let device = device();
        assert!(ShrincsSigner::open(directory.path(), &device).is_err());
        ShrincsSigner::start_record(directory.path(), &device).unwrap();
        assert!(ShrincsSigner::start_record(directory.path(), &device).is_err());
        // The same phrase derives the same key; another index derives another.
        let again = ShrincsKeys::derive(&device).unwrap().public;
        assert_eq!(
            again,
            ShrincsSigner::open(directory.path(), &device)
                .unwrap()
                .public_key()
        );
        let other = device
            .clone()
            .with_vault_key_index(&Secp256k1::new(), 1)
            .unwrap();
        assert_ne!(ShrincsKeys::derive(&other).unwrap().public, again);
    }

    #[test]
    fn a_used_up_key_refuses_rather_than_sign_without_state() {
        let directory = tempfile::tempdir().unwrap();
        let device = device();
        let key = ShrincsSigner::start_record(directory.path(), &device).unwrap();
        let signer = ShrincsSigner::open(directory.path(), &device).unwrap();
        let mut record: Record = read_json(&signer.record).unwrap();
        record.used = SHRINCS_SIGNATURE_CAPACITY - 1;
        write_json(&signer.record, &record).unwrap();
        let last = signer.sign(&[7; 32]).unwrap();
        verify(&key, &[7; 32], &last).unwrap();
        assert!(signer.sign(&[8; 32]).is_err());
        assert_eq!(signer.remaining().unwrap(), 0);
    }
}
