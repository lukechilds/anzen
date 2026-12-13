//! Persisted device and vault records, plus the storage boundary every application writes through.

use super::{
    DEFAULT_RECOVERY_LOCKTIME, HWW_RECOVERY_SECONDS, keys::DeviceKeys, policy::VaultPolicy,
};
use anyhow::{Context, Result, bail};
#[cfg(target_arch = "wasm32")]
pub use anzen_storage::browser;
pub use anzen_storage::{
    fs, key_backup, read_json, tempdir, with_protected_storage, write_json, write_private,
};
use bitcoin::{Network, key::Secp256k1, secp256k1::XOnlyPublicKey};
use fs::StoragePath;
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    str::FromStr,
};

pub const CONFIG_FILE: &str = "anzen.json";
const LEGACY_CONFIG_FILE: &str = "vault.json";
pub const PHONE_DEVICE_FILE: &str = "phone/device.json";
pub const HWW_DEVICE_FILE: &str = "hww/device.json";
pub const HWW_PUBLIC_FILE: &str = "hww/public.json";
pub const PHONE_BACKUP_FILE: &str = "cloud/phone-seed-backup.json";
/// Version 3: both devices, or the hardware wallet alone after [`HWW_RECOVERY_SECONDS`], through a
/// leaf that also commits to a long-past [`VaultConfig::recovery_locktime`].
pub const VAULT_CONFIG_VERSION: u8 = 3;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultConfig {
    pub version: u8,
    pub network: String,
    pub phone_vault_pubkey: String,
    pub hww_vault_pubkey: String,
    pub phone_hot_external_descriptor: String,
    pub phone_hot_internal_descriptor: String,
    pub vault_descriptor: String,
    pub vault_address: String,
    pub hww_recovery_seconds: u32,
    /// The recovery leaf's `after()` value: ground for a vanity address, or the default.
    pub recovery_locktime: u32,
    #[serde(default, alias = "hard_limit_sats")]
    pub monthly_limit_sats: u64,
    #[serde(default)]
    pub emergency_access_limit_sats: u64,
}

impl VaultConfig {
    pub fn bitcoin_network(&self) -> Result<Network> {
        parse_network_name(&self.network)
    }

    /// Reconstruct the fixed policy instead of trusting descriptor/address metadata from a peer.
    pub fn validate_public_policy(&self) -> Result<()> {
        if self.version != VAULT_CONFIG_VERSION {
            bail!("unsupported vault configuration version");
        }
        let network = self.bitcoin_network()?;
        validate_supported_network(network)?;
        let phone = XOnlyPublicKey::from_str(&self.phone_vault_pubkey)?;
        let hww = XOnlyPublicKey::from_str(&self.hww_vault_pubkey)?;
        if phone == hww {
            bail!("phone and hardware wallet must use independent keys");
        }
        // A SHRINCS vault's policy is the one its recorded text names: the two keys above only
        // identify the devices to each other.
        let policy = if crate::shrincs::scheme(network) == anzen_protocol::script::Scheme::Shrincs {
            let policy = VaultPolicy::from_descriptor_for_network(&self.vault_descriptor, network)?;
            if policy.shrincs().is_none() || policy.recovery_locktime()? != self.recovery_locktime {
                bail!("a vault on SHRINCSnet must use SHRINCS keys");
            }
            policy
        } else {
            VaultPolicy::new_for_network(phone, hww, self.recovery_locktime, network)?
        };
        if self.hww_recovery_seconds != HWW_RECOVERY_SECONDS
            || self.vault_descriptor != policy.descriptor_string()
            || self.vault_address != policy.address.to_string()
        {
            bail!("vault configuration does not match the fixed Anzen policy");
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceFile {
    pub kind: String,
    #[serde(default = "default_network_name")]
    pub network: String,
    pub mnemonic: String,
    #[serde(default)]
    pub vault_key_index: u32,
    /// The phone's choice of recovery locktime for the vault it will pair into: ground with a
    /// vanity address, or the default. Signers ignore it.
    #[serde(default = "default_recovery_locktime")]
    pub recovery_locktime: u32,
}

fn default_recovery_locktime() -> u32 {
    DEFAULT_RECOVERY_LOCKTIME
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublicDeviceFile {
    pub version: u8,
    pub kind: String,
    pub network: String,
    pub vault_pubkey: String,
    /// The device's SHRINCS vault key, on a network whose vaults use SHRINCS keys. `vault_pubkey`
    /// is then only the key the other device knows this one by.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shrincs_pubkey: Option<String>,
}

impl PublicDeviceFile {
    pub fn bitcoin_network(&self) -> Result<Network> {
        parse_network_name(&self.network)
    }

    pub fn parsed_vault_pubkey(&self) -> Result<XOnlyPublicKey> {
        XOnlyPublicKey::from_str(&self.vault_pubkey).context("invalid public device vault key")
    }

    pub fn parsed_shrincs_pubkey(&self) -> Result<Option<anzen_protocol::script::ShrincsKey>> {
        self.shrincs_pubkey
            .as_deref()
            .map(|key| {
                anzen_protocol::script::ShrincsKey::from_hex(key)
                    .map_err(|_| anyhow::anyhow!("invalid public device SHRINCS key"))
            })
            .transpose()
    }

    /// The key this device contributes to a vault on its network.
    pub fn device_key(&self) -> Result<anzen_protocol::script::DeviceKey> {
        Ok(match self.parsed_shrincs_pubkey()? {
            Some(key) => key.into(),
            None => crate::protocol::key(self.parsed_vault_pubkey()?).into(),
        })
    }

    pub fn validate_kind(&self, expected: &str) -> Result<()> {
        if self.version != 1 || self.kind != expected {
            bail!("unsupported public device identity");
        }
        let network = self.bitcoin_network()?;
        validate_supported_network(network)?;
        self.parsed_vault_pubkey()?;
        let shrincs = crate::shrincs::scheme(network) == anzen_protocol::script::Scheme::Shrincs;
        if self.shrincs_pubkey.is_some() != shrincs {
            bail!("public device identity has the wrong kind of vault key for its network");
        }
        self.parsed_shrincs_pubkey()?;
        Ok(())
    }
}

impl DeviceFile {
    pub fn bitcoin_network(&self) -> Result<Network> {
        parse_network_name(&self.network)
    }
}

#[derive(Debug)]
pub struct InitializedDevice {
    pub mnemonic: String,
    pub vault_pubkey: String,
    pub vault_key_index: u32,
    pub recovery_locktime: u32,
}

pub fn load_config(data_dir: &Path) -> Result<VaultConfig> {
    read_json(&config_path(data_dir))
}

/// Where [`set_aside`] keeps the directories it moves.
pub const REPLACED_DIR: &str = "replaced";

/// Move a device's directory (`phone` or `hww`), or one of its files, out of the way, to
/// `replaced/<name>-<n>`: keys are never deleted, only replaced. Nothing to move is fine.
pub fn set_aside(data_dir: &Path, relative: &str) -> Result<()> {
    let from = data_dir.join(relative);
    if !from.storage_exists() {
        return Ok(());
    }
    let replaced = data_dir.join(REPLACED_DIR);
    let to = (1_u32..)
        .map(|n| replaced.join(format!("{relative}-{n}")))
        .find(|path| !path.storage_exists())
        .context("no free name to set the old device aside")?;
    fs::create_dir_all(to.parent().unwrap_or(&replaced))?;
    fs::rename(&from, &to).with_context(|| format!("failed to set {} aside", from.display()))?;
    Ok(())
}

/// Set aside everything that makes a phone part of a vault: the phone's own directory (its keys,
/// wallet and every vault record), the vault's configuration, the signer's public key and the
/// recovery backup. A signer that shares the directory, as in the simulation, keeps its keys.
pub fn set_vault_aside(data_dir: &Path) -> Result<()> {
    for relative in [
        "phone",
        CONFIG_FILE,
        LEGACY_CONFIG_FILE,
        HWW_PUBLIC_FILE,
        "cloud",
    ] {
        set_aside(data_dir, relative)?;
    }
    Ok(())
}

pub fn config_exists(data_dir: &Path) -> bool {
    data_dir.join(CONFIG_FILE).storage_exists()
        || data_dir.join(LEGACY_CONFIG_FILE).storage_exists()
}

pub fn set_policy_limits(
    data_dir: &Path,
    monthly_limit_sats: u64,
    emergency_access_limit_sats: u64,
) -> Result<VaultConfig> {
    let mut config = load_config(data_dir)?;
    config.monthly_limit_sats = monthly_limit_sats;
    config.emergency_access_limit_sats = emergency_access_limit_sats;
    write_json(&config_path(data_dir), &config)?;
    Ok(config)
}

fn config_path(data_dir: &Path) -> PathBuf {
    let current = data_dir.join(CONFIG_FILE);
    if current.storage_exists() {
        return current;
    }

    let legacy = data_dir.join(LEGACY_CONFIG_FILE);
    if legacy.storage_exists() {
        return legacy;
    }

    current
}

pub fn load_device(data_dir: &Path, relative_path: &str) -> Result<DeviceFile> {
    read_json(&data_dir.join(relative_path))
}

pub fn load_public_device(data_dir: &Path, relative_path: &str) -> Result<PublicDeviceFile> {
    read_json(&data_dir.join(relative_path))
}

pub fn load_device_keys(data_dir: &Path, relative_path: &str) -> Result<DeviceKeys> {
    let file = load_device(data_dir, relative_path)?;
    DeviceKeys::parse_for_network_at_index(
        &Secp256k1::new(),
        &file.mnemonic,
        file.bitcoin_network()?,
        file.vault_key_index,
    )
}

pub fn network_name(network: Network) -> &'static str {
    match network {
        Network::Bitcoin => "mainnet",
        Network::Regtest => "regtest",
        Network::Signet => "mutinynet",
        network if network == crate::shrincs::SHRINCSNET => "shrincsnet",
        _ => "unsupported",
    }
}

pub fn parse_network_name(name: &str) -> Result<Network> {
    match name {
        "mainnet" | "bitcoin" => Ok(Network::Bitcoin),
        "regtest" => Ok(Network::Regtest),
        "mutinynet" => Ok(Network::Signet),
        "shrincsnet" => Ok(crate::shrincs::SHRINCSNET),
        _ => bail!("unsupported vault network: {name}"),
    }
}

pub fn validate_supported_network(network: Network) -> Result<()> {
    match network {
        Network::Bitcoin | Network::Regtest | Network::Signet => Ok(()),
        network if network == crate::shrincs::SHRINCSNET => Ok(()),
        other => bail!("unsupported vault network: {other}"),
    }
}

fn default_network_name() -> String {
    "regtest".to_owned()
}
