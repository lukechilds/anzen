use super::{
    DEFAULT_RECOVERY_LOCKTIME, HWW_RECOVERY_SEQUENCE,
    protocol::{self, SoftwareCrypto},
    storage::VaultConfig,
};
use anyhow::{Context, Result, bail};
use anzen_protocol::script::{
    ControllerScript, ControllerTree, DeviceKey, ShrincsKey, VaultKeys, VaultScript, VaultTree,
    XOnlyKey,
};
use bitcoin::{
    Address, Network, ScriptBuf, WitnessProgram, WitnessVersion,
    key::TweakedPublicKey,
    opcodes::all::OP_CHECKSIG,
    script::Builder,
    secp256k1::{Secp256k1, XOnlyPublicKey},
    taproot::{ControlBlock, LeafVersion, TapLeafHash},
};
use miniscript::{
    Descriptor,
    descriptor::{DefiniteDescriptorKey, DescriptorPublicKey},
};
use serde::{Deserialize, Serialize};
use std::str::FromStr;

/// The vault's principal policy: a Taproot descriptor, or the Pay-to-Merkle-Root scripts of a
/// vault whose keys are SHRINCS keys, which no descriptor language describes yet.
#[derive(Debug, Clone)]
pub struct VaultPolicy {
    kind: Kind<VaultScript>,
    pub address: Address,
}

#[derive(Debug, Clone)]
enum Kind<Shrincs> {
    Taproot(Box<Descriptor<DescriptorPublicKey>>),
    Shrincs(Box<Shrincs>),
}

/// The address of a Pay-to-Merkle-Root output: witness version 2.
fn p2mr_address(merkle_root: &[u8; 32], network: Network) -> Result<Address> {
    Ok(Address::from_witness_program(
        WitnessProgram::new(WitnessVersion::V2, merkle_root)?,
        network,
    ))
}

/// The text Anzen records for a SHRINCS vault where a Taproot vault records its descriptor. It
/// names both leaves in descriptor style, and only [`VaultPolicy`] reads it.
fn shrincs_vault_text(keys: &VaultKeys) -> Result<String> {
    let (phone, hww) = keys.shrincs().map_err(|error| anyhow::anyhow!("{error}"))?;
    Ok(format!(
        "mr(and_v(v:pk(shrincs:{phone}),pk(shrincs:{hww})),and_v(v:after({locktime}),and_v(v:older({HWW_RECOVERY_SEQUENCE}),pk(shrincs:{hww}))))",
        phone = phone.to_hex(),
        hww = hww.to_hex(),
        locktime = keys.recovery_locktime,
    ))
}

fn shrincs_controller_text(keys: &VaultKeys) -> Result<String> {
    let (phone, hww) = keys.shrincs().map_err(|error| anyhow::anyhow!("{error}"))?;
    Ok(format!(
        "mr(pk(shrincs:{}),pk(shrincs:{}))",
        phone.to_hex(),
        hww.to_hex()
    ))
}

/// The keys [`shrincs_vault_text`] names. The text must be exactly what those keys produce.
fn parse_shrincs_vault_text(text: &str) -> Result<VaultKeys> {
    let key = |text: &str| -> Result<ShrincsKey> {
        ShrincsKey::from_hex(text.get(..96).context("invalid SHRINCS vault policy")?)
            .map_err(|error| anyhow::anyhow!("{error}"))
    };
    let phone = text
        .strip_prefix("mr(and_v(v:pk(shrincs:")
        .context("invalid SHRINCS vault policy")?;
    let hww = phone
        .get(96..)
        .and_then(|rest| rest.strip_prefix("),pk(shrincs:"))
        .context("invalid SHRINCS vault policy")?;
    let locktime = hww
        .get(96..)
        .and_then(|rest| rest.strip_prefix(")),and_v(v:after("))
        .and_then(|rest| rest.split_once(')'))
        .context("invalid SHRINCS vault policy")?
        .0;
    let keys = VaultKeys {
        phone: DeviceKey::Shrincs(key(phone)?),
        hww: DeviceKey::Shrincs(key(hww)?),
        recovery_locktime: locktime.parse().context("invalid SHRINCS vault policy")?,
    };
    if shrincs_vault_text(&keys)? != text {
        bail!("invalid SHRINCS vault policy");
    }
    Ok(keys)
}

/// How a vault output is spent: jointly through the key path, or by the hardware wallet alone
/// through the only leaf.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SpendPath {
    Cooperative,
    HwwRecovery,
}

/// The vault's internal key: the MuSig2 (BIP327) aggregate of both device keys.
pub fn internal_key(phone: XOnlyPublicKey, hww: XOnlyPublicKey) -> Result<XOnlyPublicKey> {
    // The aggregate depends on the keys alone.
    let keys = VaultKeys::taproot(
        XOnlyKey(phone.serialize()),
        XOnlyKey(hww.serialize()),
        DEFAULT_RECOVERY_LOCKTIME,
    );
    let aggregate = anzen_protocol::musig::aggregate_key(&mut SoftwareCrypto::new(), &keys)
        .map_err(|error| anyhow::anyhow!("{error}"))?;
    Ok(XOnlyPublicKey::from_slice(&aggregate)?)
}

/// How a connector is spent: the phone through the key path, or the signer through the only leaf.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ControllerPath {
    Phone,
    Hww,
}

#[derive(Debug, Clone)]
pub struct VaultLeaf {
    pub path: SpendPath,
    pub depth: u8,
    pub script: ScriptBuf,
    pub leaf_hash: TapLeafHash,
    pub control_block: ControlBlock,
}

#[derive(Debug, Clone)]
pub struct ControllerLeaf {
    pub path: ControllerPath,
    pub depth: u8,
    pub script: ScriptBuf,
    pub leaf_hash: TapLeafHash,
    pub control_block: ControlBlock,
}

/// The fixed 1-of-2 Taproot policy used by every connector UTXO in one vault: `tr(phone,pk(hww))`.
/// The phone spends connectors in every policy action, so it takes the smaller key path; the
/// signer's revocations use the only leaf.
///
/// It deliberately reuses the vault's phone and HWW public keys. Connector state is represented
/// by an outpoint, not by a derived key: every connector is sent to this same address until the
/// vault keys rotate.
#[derive(Debug, Clone)]
pub struct ControllerPolicy {
    kind: Kind<ControllerScript>,
    pub address: Address,
    /// The signer's secp256k1 key, when it has a Taproot leaf.
    hww: Option<XOnlyPublicKey>,
}

/// Vault output keys for one phone and signer key across many recovery locktimes, while grinding
/// a vanity address on the CPU. The internal key is aggregated once. It uses the protocol's own
/// script construction, so it cannot drift from [`VaultPolicy`]; tests check both anyway.
#[derive(Debug, Clone)]
pub struct VaultAddressTemplate {
    internal_key: [u8; 32],
    hww_pubkey: XOnlyKey,
}

impl VaultAddressTemplate {
    pub fn new(phone_pubkey: XOnlyPublicKey, hww_pubkey: XOnlyPublicKey) -> Result<Self> {
        Ok(Self {
            internal_key: internal_key(phone_pubkey, hww_pubkey)?.serialize(),
            hww_pubkey: XOnlyKey(hww_pubkey.serialize()),
        })
    }

    pub fn output_key(
        &self,
        crypto: &mut SoftwareCrypto,
        recovery_locktime: u32,
    ) -> Result<[u8; 32]> {
        Ok(anzen_protocol::script::vault_output_key(
            crypto,
            &self.internal_key,
            &self.hww_pubkey,
            recovery_locktime,
        )
        .map_err(|error| anyhow::anyhow!("{error}"))?
        .output_key)
    }

    pub fn address(
        &self,
        crypto: &mut SoftwareCrypto,
        recovery_locktime: u32,
        network: Network,
    ) -> Result<Address> {
        let output = XOnlyPublicKey::from_slice(&self.output_key(crypto, recovery_locktime)?)?;
        Ok(Address::p2tr_tweaked(
            TweakedPublicKey::dangerous_assume_tweaked(output),
            network,
        ))
    }
}

#[cfg(test)]
fn recovery_script(key: XOnlyPublicKey, locktime: u32, sequence: u32) -> ScriptBuf {
    use bitcoin::opcodes::all::{OP_CLTV, OP_CSV, OP_VERIFY};
    Builder::new()
        .push_int(i64::from(locktime))
        .push_opcode(OP_CLTV)
        .push_opcode(OP_VERIFY)
        .push_int(i64::from(sequence))
        .push_opcode(OP_CSV)
        .push_opcode(OP_VERIFY)
        .push_x_only_key(&key)
        .push_opcode(OP_CHECKSIG)
        .into_script()
}

impl VaultPolicy {
    /// A regtest vault with the default recovery locktime, for tests.
    pub fn new(phone: XOnlyPublicKey, hww: XOnlyPublicKey) -> Result<Self> {
        Self::new_for_network(phone, hww, DEFAULT_RECOVERY_LOCKTIME, Network::Regtest)
    }

    pub fn new_for_network(
        phone: XOnlyPublicKey,
        hww: XOnlyPublicKey,
        recovery_locktime: u32,
        network: Network,
    ) -> Result<Self> {
        if !super::RECOVERY_LOCKTIMES.contains(&recovery_locktime) {
            bail!("invalid vault recovery locktime {recovery_locktime}");
        }
        let internal = internal_key(phone, hww)?;
        let descriptor_text = format!(
            "tr({internal},and_v(v:after({recovery_locktime}),and_v(v:older({HWW_RECOVERY_SEQUENCE}),pk({hww}))))"
        );
        Self::from_descriptor_for_network(&descriptor_text, network)
    }

    /// The policy of a vault with these keys, of either kind.
    pub fn for_keys(keys: &VaultKeys, network: Network) -> Result<Self> {
        match (keys.phone, keys.hww) {
            (DeviceKey::Secp(phone), DeviceKey::Secp(hww)) => Self::new_for_network(
                protocol::bitcoin_key(phone)?,
                protocol::bitcoin_key(hww)?,
                keys.recovery_locktime,
                network,
            ),
            _ => {
                let script =
                    protocol::protocol(VaultScript::new(&mut SoftwareCrypto::new(), keys))?;
                Ok(Self {
                    address: p2mr_address(&script.merkle_root, network)?,
                    kind: Kind::Shrincs(Box::new(script)),
                })
            }
        }
    }

    /// The policy of the vault a rotation moves `old` to: a new phone key, the same signer.
    pub fn rotated(
        old: &VaultConfig,
        new_phone: &super::keys::DeviceKeys,
        recovery_locktime: u32,
    ) -> Result<Self> {
        if !super::RECOVERY_LOCKTIMES.contains(&recovery_locktime) {
            bail!("invalid vault recovery locktime {recovery_locktime}");
        }
        let keys = VaultKeys {
            phone: super::shrincs::device_key(new_phone)?,
            hww: protocol::vault_keys(old)?.hww,
            recovery_locktime,
        };
        Self::for_keys(&keys, old.bitcoin_network()?)
    }

    pub fn from_descriptor(descriptor_text: &str) -> Result<Self> {
        Self::from_descriptor_for_network(descriptor_text, Network::Regtest)
    }

    pub fn from_descriptor_for_network(descriptor_text: &str, network: Network) -> Result<Self> {
        if descriptor_text.starts_with("mr(") {
            return Self::for_keys(&parse_shrincs_vault_text(descriptor_text)?, network);
        }
        let descriptor = Descriptor::<DescriptorPublicKey>::from_str(descriptor_text)
            .with_context(|| format!("invalid vault descriptor: {descriptor_text}"))?;
        let address = descriptor
            .derived_descriptor(&Secp256k1::verification_only(), 0)?
            .address(network)?;
        Ok(Self {
            kind: Kind::Taproot(Box::new(descriptor)),
            address,
        })
    }

    /// A Taproot vault's descriptor.
    pub fn descriptor(&self) -> Result<&Descriptor<DescriptorPublicKey>> {
        match &self.kind {
            Kind::Taproot(descriptor) => Ok(descriptor),
            Kind::Shrincs(_) => bail!("a SHRINCS vault has no Taproot descriptor"),
        }
    }

    /// A SHRINCS vault's scripts.
    pub fn shrincs(&self) -> Option<&VaultScript> {
        match &self.kind {
            Kind::Taproot(_) => None,
            Kind::Shrincs(script) => Some(script),
        }
    }

    /// A SHRINCS vault's two leaves.
    pub fn shrincs_tree(&self) -> Option<&VaultTree> {
        self.shrincs().and_then(|script| script.tree.as_ref())
    }

    pub fn definite_descriptor(&self) -> Result<Descriptor<DefiniteDescriptorKey>> {
        self.descriptor()?
            .at_derivation_index(0)
            .context("vault descriptor could not be made definite")
    }

    /// The hardware wallet's leaf. Joint spends use the key path and have no leaf.
    pub fn leaf(&self, path: SpendPath) -> Result<VaultLeaf> {
        if path == SpendPath::Cooperative {
            bail!("the joint spend uses the vault's key path, not a leaf");
        }
        let derived = self
            .descriptor()?
            .derived_descriptor(&Secp256k1::verification_only(), 0)?;
        let tr = match derived {
            Descriptor::Tr(tr) => tr,
            _ => bail!("vault descriptor is not Taproot"),
        };
        let spend_info = tr.spend_info();
        for (depth, miniscript) in tr.iter_scripts() {
            let script = miniscript.encode();
            let delay = bitcoin::script::Builder::new()
                .push_int(i64::from(HWW_RECOVERY_SEQUENCE))
                .into_script();
            if !script
                .as_bytes()
                .windows(delay.len())
                .any(|window| window == delay.as_bytes())
            {
                continue;
            }
            let leaf_version = LeafVersion::TapScript;
            let leaf_hash = TapLeafHash::from_script(&script, leaf_version);
            let control_block = spend_info
                .control_block(&(script.clone(), leaf_version))
                .context("vault leaf has no Taproot control block")?;
            return Ok(VaultLeaf {
                path,
                depth,
                script,
                leaf_hash,
                control_block,
            });
        }
        bail!("vault descriptor does not contain the requested {path:?} leaf")
    }

    /// The text a vault's configuration records: a Taproot vault's descriptor, or a SHRINCS
    /// vault's two leaves in the same style.
    pub fn descriptor_string(&self) -> String {
        match &self.kind {
            Kind::Taproot(descriptor) => descriptor.to_string(),
            Kind::Shrincs(script) => {
                shrincs_vault_text(&script.keys).expect("a SHRINCS vault has SHRINCS keys")
            }
        }
    }

    /// The recovery leaf's `after()` value: its script starts with that four-byte number and
    /// `OP_CHECKLOCKTIMEVERIFY`.
    pub fn recovery_locktime(&self) -> Result<u32> {
        if let Some(script) = self.shrincs() {
            return Ok(script.keys.recovery_locktime);
        }
        let leaf = self.leaf(SpendPath::HwwRecovery)?;
        match leaf.script.as_bytes() {
            [4, a, b, c, d, 0xb1, ..] => Ok(u32::from_le_bytes([*a, *b, *c, *d])),
            _ => bail!("vault descriptor has no recovery locktime"),
        }
    }
}

impl ControllerPolicy {
    pub fn new(phone: XOnlyPublicKey, hww: XOnlyPublicKey) -> Result<Self> {
        Self::new_for_network(phone, hww, Network::Regtest)
    }

    pub fn new_for_network(
        phone: XOnlyPublicKey,
        hww: XOnlyPublicKey,
        network: Network,
    ) -> Result<Self> {
        let descriptor_text = format!("tr({phone},pk({hww}))");
        let descriptor = Descriptor::<DescriptorPublicKey>::from_str(&descriptor_text)
            .with_context(|| format!("invalid controller descriptor: {descriptor_text}"))?;
        let address = descriptor
            .derived_descriptor(&Secp256k1::verification_only(), 0)?
            .address(network)?;
        Ok(Self {
            kind: Kind::Taproot(Box::new(descriptor)),
            address,
            hww: Some(hww),
        })
    }

    /// The connector policy of a vault with these keys, of either kind.
    pub fn for_keys(keys: &VaultKeys, network: Network) -> Result<Self> {
        match (keys.phone, keys.hww) {
            (DeviceKey::Secp(phone), DeviceKey::Secp(hww)) => Self::new_for_network(
                protocol::bitcoin_key(phone)?,
                protocol::bitcoin_key(hww)?,
                network,
            ),
            _ => {
                let script =
                    protocol::protocol(ControllerScript::new(&mut SoftwareCrypto::new(), keys))?;
                Ok(Self {
                    address: p2mr_address(&script.merkle_root, network)?,
                    kind: Kind::Shrincs(Box::new(script)),
                    hww: None,
                })
            }
        }
    }

    /// The connector policy of a configured vault.
    pub fn for_config(config: &VaultConfig) -> Result<Self> {
        Self::for_keys(&protocol::vault_keys(config)?, config.bitcoin_network()?)
    }

    /// A Taproot vault's connector descriptor.
    pub fn descriptor(&self) -> Result<&Descriptor<DescriptorPublicKey>> {
        match &self.kind {
            Kind::Taproot(descriptor) => Ok(descriptor),
            Kind::Shrincs(_) => bail!("a SHRINCS vault's connectors have no Taproot descriptor"),
        }
    }

    /// A SHRINCS vault's connector scripts.
    pub fn shrincs(&self) -> Option<&ControllerScript> {
        match &self.kind {
            Kind::Taproot(_) => None,
            Kind::Shrincs(script) => Some(script),
        }
    }

    /// The two leaves of a SHRINCS vault's connectors.
    pub fn shrincs_tree(&self) -> Option<&ControllerTree> {
        self.shrincs().and_then(|script| script.tree.as_ref())
    }

    pub fn definite_descriptor(&self) -> Result<Descriptor<DefiniteDescriptorKey>> {
        self.descriptor()?
            .at_derivation_index(0)
            .context("controller descriptor could not be made definite")
    }

    /// The phone's key-path signature commits to this through the Taproot tweak.
    pub fn merkle_root(&self) -> Result<bitcoin::taproot::TapNodeHash> {
        match self
            .descriptor()?
            .derived_descriptor(&Secp256k1::verification_only(), 0)?
        {
            Descriptor::Tr(tr) => tr
                .spend_info()
                .merkle_root()
                .context("controller descriptor has no script tree"),
            _ => bail!("controller descriptor is not Taproot"),
        }
    }

    /// The signer's leaf. The phone has none: it spends through the key path.
    pub fn leaf(&self, path: ControllerPath) -> Result<ControllerLeaf> {
        let key = match path {
            ControllerPath::Phone => bail!("the phone spends connectors through the key path"),
            ControllerPath::Hww => self
                .hww
                .context("a SHRINCS vault's connectors have no Taproot leaf")?,
        };
        let target_script = Builder::new()
            .push_x_only_key(&key)
            .push_opcode(OP_CHECKSIG)
            .into_script();
        let derived = self
            .descriptor()?
            .derived_descriptor(&Secp256k1::verification_only(), 0)?;
        let tr = match derived {
            Descriptor::Tr(tr) => tr,
            _ => bail!("controller descriptor is not Taproot"),
        };
        let spend_info = tr.spend_info();
        for (depth, miniscript) in tr.iter_scripts() {
            let script = miniscript.encode();
            if script != target_script {
                continue;
            }
            let leaf_version = LeafVersion::TapScript;
            let leaf_hash = TapLeafHash::from_script(&script, leaf_version);
            let control_block = spend_info
                .control_block(&(script.clone(), leaf_version))
                .context("controller leaf has no Taproot control block")?;
            return Ok(ControllerLeaf {
                path,
                depth,
                script,
                leaf_hash,
                control_block,
            });
        }
        bail!("controller descriptor does not contain the requested {path:?} leaf")
    }

    pub fn descriptor_string(&self) -> String {
        match &self.kind {
            Kind::Taproot(descriptor) => descriptor.to_string(),
            Kind::Shrincs(script) => {
                shrincs_controller_text(&script.keys).expect("a SHRINCS vault has SHRINCS keys")
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys::DeviceKeys;
    use bitcoin::key::Secp256k1;

    #[test]
    fn descriptor_is_static_and_has_expected_policy() {
        let secp = Secp256k1::new();
        let phone = DeviceKeys::generate(&secp).unwrap();
        let hww = DeviceKeys::generate(&secp).unwrap();
        let first = VaultPolicy::new(phone.vault_pubkey, hww.vault_pubkey).unwrap();
        let second = VaultPolicy::new(phone.vault_pubkey, hww.vault_pubkey).unwrap();
        assert_eq!(first.address, second.address);
        let text = first.descriptor_string();
        let internal = internal_key(phone.vault_pubkey, hww.vault_pubkey).unwrap();
        assert!(text.starts_with(&format!(
            "tr({internal},and_v(v:after(500000000),and_v(v:older(4259839),pk("
        )));
        assert!(!text.contains(&phone.vault_pubkey.to_string()));
        assert_eq!(
            first.recovery_locktime().unwrap(),
            DEFAULT_RECOVERY_LOCKTIME
        );
        assert!(first.leaf(SpendPath::Cooperative).is_err());
        assert_eq!(first.leaf(SpendPath::HwwRecovery).unwrap().depth, 0);
        // Aggregation is symmetric: it sorts the keys first.
        assert_eq!(
            internal,
            internal_key(hww.vault_pubkey, phone.vault_pubkey).unwrap()
        );
    }

    #[test]
    fn the_same_script_policy_encodes_for_mainnet() {
        let secp = Secp256k1::new();
        let phone = DeviceKeys::generate_for_network(&secp, Network::Bitcoin).unwrap();
        let hww = DeviceKeys::generate_for_network(&secp, Network::Bitcoin).unwrap();
        let policy = VaultPolicy::new_for_network(
            phone.vault_pubkey,
            hww.vault_pubkey,
            DEFAULT_RECOVERY_LOCKTIME,
            Network::Bitcoin,
        )
        .unwrap();
        assert!(policy.address.to_string().starts_with("bc1p"));
    }

    #[test]
    fn the_recovery_locktime_changes_the_address_and_must_be_long_past() {
        let secp = Secp256k1::new();
        let phone = DeviceKeys::generate(&secp).unwrap();
        let hww = DeviceKeys::generate(&secp).unwrap();
        let at = |locktime| {
            VaultPolicy::new_for_network(
                phone.vault_pubkey,
                hww.vault_pubkey,
                locktime,
                Network::Regtest,
            )
        };
        assert_ne!(
            at(DEFAULT_RECOVERY_LOCKTIME).unwrap().address,
            at(DEFAULT_RECOVERY_LOCKTIME + 1).unwrap().address
        );
        for locktime in [0, 1, crate::RECOVERY_LOCKTIMES.end] {
            assert!(at(locktime).is_err(), "{locktime}");
        }
    }

    #[test]
    fn fast_address_template_matches_the_canonical_miniscript_policy() {
        let secp = Secp256k1::new();
        for (network, locktime) in [
            (Network::Regtest, DEFAULT_RECOVERY_LOCKTIME),
            (Network::Bitcoin, 1_234_567_890),
        ] {
            let phone = DeviceKeys::generate_for_network(&secp, network).unwrap();
            let hww = DeviceKeys::generate_for_network(&secp, network).unwrap();
            let policy = VaultPolicy::new_for_network(
                phone.vault_pubkey,
                hww.vault_pubkey,
                locktime,
                network,
            )
            .unwrap();
            let template = VaultAddressTemplate::new(phone.vault_pubkey, hww.vault_pubkey).unwrap();

            assert_eq!(
                template
                    .address(&mut SoftwareCrypto::new(), locktime, network)
                    .unwrap(),
                policy.address
            );
            assert_eq!(
                recovery_script(hww.vault_pubkey, locktime, HWW_RECOVERY_SEQUENCE),
                policy.leaf(SpendPath::HwwRecovery).unwrap().script
            );
        }
    }

    #[test]
    fn controller_reuses_vault_keys_with_the_phone_as_internal_key() {
        let secp = Secp256k1::new();
        let phone = DeviceKeys::generate(&secp).unwrap();
        let hww = DeviceKeys::generate(&secp).unwrap();
        let controller = ControllerPolicy::new(phone.vault_pubkey, hww.vault_pubkey).unwrap();
        assert!(controller.descriptor_string().starts_with(&format!(
            "tr({},pk({}))#",
            phone.vault_pubkey, hww.vault_pubkey
        )));

        assert!(
            controller
                .descriptor_string()
                .contains(&phone.vault_pubkey.to_string())
        );
        assert!(
            controller
                .descriptor_string()
                .contains(&hww.vault_pubkey.to_string())
        );
        assert!(controller.leaf(ControllerPath::Phone).is_err());
        let hww_leaf = controller.leaf(ControllerPath::Hww).unwrap();
        assert_eq!(hww_leaf.depth, 0);
        assert_eq!(
            controller.merkle_root().unwrap(),
            bitcoin::taproot::TapNodeHash::from(hww_leaf.leaf_hash)
        );
        // The same output as the protocol's own construction.
        let keys = VaultKeys {
            phone: XOnlyKey(phone.vault_pubkey.serialize()).into(),
            hww: XOnlyKey(hww.vault_pubkey.serialize()).into(),
            recovery_locktime: DEFAULT_RECOVERY_LOCKTIME,
        };
        let protocol =
            anzen_protocol::script::ControllerScript::new(&mut SoftwareCrypto::new(), &keys)
                .unwrap();
        assert_eq!(
            controller.address.script_pubkey().as_bytes(),
            protocol.script_pubkey
        );
    }
}

#[cfg(test)]
mod shrincs_tests {
    use super::*;
    use crate::shrincs::SHRINCSNET;

    fn keys() -> VaultKeys {
        VaultKeys {
            phone: ShrincsKey([0x11; 48]).into(),
            hww: ShrincsKey([0x22; 48]).into(),
            recovery_locktime: DEFAULT_RECOVERY_LOCKTIME,
        }
    }

    #[test]
    fn a_shrincs_vault_is_recorded_as_text_that_names_its_leaves() {
        let vault = VaultPolicy::for_keys(&keys(), SHRINCSNET).unwrap();
        let text = vault.descriptor_string();
        let read = VaultPolicy::from_descriptor_for_network(&text, SHRINCSNET).unwrap();
        assert_eq!(read.address, vault.address);
        assert_eq!(read.shrincs().unwrap().keys, keys());
        assert_eq!(read.recovery_locktime().unwrap(), DEFAULT_RECOVERY_LOCKTIME);
        // Witness version 2, in signet's encoding.
        assert!(vault.address.to_string().starts_with("tb1z"));
        assert!(vault.definite_descriptor().is_err());

        let controller = ControllerPolicy::for_keys(&keys(), SHRINCSNET).unwrap();
        assert!(controller.address.to_string().starts_with("tb1z"));
        assert_ne!(controller.address, vault.address);
        assert!(controller.shrincs_tree().is_some());
    }

    #[test]
    fn text_that_is_not_exactly_a_shrincs_vault_is_refused() {
        let text = VaultPolicy::for_keys(&keys(), SHRINCSNET)
            .unwrap()
            .descriptor_string();
        for wrong in [
            text.replace("after(", "after(x"),
            text.replace("older(", "older(1"),
            format!("{text} "),
            text.replacen("11", "1g", 1),
            text[..text.len() - 1].to_owned(),
        ] {
            assert!(VaultPolicy::from_descriptor_for_network(&wrong, SHRINCSNET).is_err());
        }
    }
}
