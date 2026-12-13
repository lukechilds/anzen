//! The two fixed policies every vault uses, as Taproot outputs or, with SHRINCS keys, as
//! Pay-to-Merkle-Root outputs.
//!
//! Vault principal: `tr(musig(phone,hww),and_v(v:after(T),and_v(v:older(4259839),pk(hww))))`:
//! both devices together through the key path with one MuSig2 signature, or the hardware wallet
//! alone after about 388 days (a time-based relative lock). `T` is a long-past absolute locktime
//! that never delays recovery; vanity searches grind it to pick the address.
//! Connectors: `tr(phone,pk(hww))`: the phone alone through the key path, as in every policy
//! action, or the hardware wallet alone through the only leaf when it revokes.
//!
//! # SHRINCS vaults
//!
//! A vault whose two device keys are SHRINCS keys pays to P2MR outputs (witness version 2: a
//! Merkle root of scripts with no key path) and spends through leaves of the post-quantum leaf
//! version, as SHRINCSnet defines it. There is no key to aggregate, so each policy is a tree of
//! two leaves:
//!
//! Vault principal: `<phone> OP_CHECKSIGVERIFY <hww> OP_CHECKSIG`, both devices together, each
//! with its own signature; or the same time-locked recovery leaf under the hardware wallet's key.
//! Connectors: `<phone> OP_CHECKSIG` or `<hww> OP_CHECKSIG`.
//!
//! Everything else about a vault is the same: the transaction graph, the delays, and who can do
//! what alone.

use crate::{
    Error, Result,
    consts::{HWW_RECOVERY_SEQUENCE, RECOVERY_LOCKTIMES},
    crypto::{Crypto, TAPBRANCH_TAG, TAPLEAF_TAG, TAPTWEAK_TAG, TweakedKey, tagged_hash},
};
use crate::{sighash::SigningPath, tx::SpendPath};
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

const OP_CHECKSIG: u8 = 0xac;
const OP_CHECKSIGVERIFY: u8 = 0xad;
const OP_CLTV: u8 = 0xb1;
const OP_CSV: u8 = 0xb2;
const OP_VERIFY: u8 = 0x69;
const TAPSCRIPT_LEAF_VERSION: u8 = 0xc0;
/// The leaf version of P2MR whose signature opcodes take post-quantum keys.
pub const PQC_LEAF_VERSION: u8 = 0xc2;
/// The first byte of a SHRINCS public key in a leaf of [`PQC_LEAF_VERSION`]. Signature messages
/// for the key carry it as their `key_version`.
pub const SHRINCS_KEY_TYPE: u8 = 0x01;
/// A SHRINCS signature commits to its hash type with a trailing byte that is never left out, so
/// `SIGHASH_DEFAULT` is not available: every SHRINCS signature here is `SIGHASH_ALL`, which signs
/// the same data.
pub const SHRINCS_SIGHASH_TYPE: u8 = 0x01;
/// The stateful tree of every SHRINCS vault key: balanced, of depth 10. It holds 1,024 one-time
/// keys, and every signature is the same size, so a transaction's fee is known before it is signed.
/// These are the two bytes of a SHRINCS key's structure (shape, depth).
pub const SHRINCS_STRUCTURE: [u8; 2] = [1, 10];
/// The stateful signatures one SHRINCS vault key can make: its tree's one-time keys.
pub const SHRINCS_SIGNATURE_CAPACITY: u64 = 1 << SHRINCS_STRUCTURE[1];
/// Bytes of a stateful signature by a key of [`SHRINCS_STRUCTURE`], without its hash type.
pub const SHRINCS_SIGNATURE_LEN: usize = 693;

/// Length of every P2TR scriptPubKey, and of every P2MR one.
pub const P2TR_SCRIPT_LEN: usize = 34;
/// Length of a SHRINCS vault's recovery leaf.
pub const SHRINCS_RECOVERY_SCRIPT_LEN: usize = RECOVERY_SCRIPT_LEN + 17;
/// Length of a SHRINCS vault's joint leaf.
pub const SHRINCS_JOINT_SCRIPT_LEN: usize = 102;
/// Length of each leaf of a SHRINCS vault's connectors.
pub const SHRINCS_SINGLE_KEY_SCRIPT_LEN: usize = 51;
/// Length of the control block of a leaf in a tree of two.
pub const P2MR_CONTROL_BLOCK_LEN: usize = 33;
/// Length of every vault recovery leaf: its locktime is always a four-byte script number.
pub const RECOVERY_SCRIPT_LEN: usize = 47;

/// A BIP340 x-only public key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct XOnlyKey(pub [u8; 32]);

impl XOnlyKey {
    pub fn to_hex(&self) -> alloc::string::String {
        crate::hex::encode(&self.0)
    }

    pub fn from_hex(text: &str) -> Result<Self> {
        crate::hex::decode_array(text)
            .map(Self)
            .map_err(|_| Error::InvalidKey)
    }
}

impl Serialize for XOnlyKey {
    fn serialize<S: serde::Serializer>(
        &self,
        serializer: S,
    ) -> core::result::Result<S::Ok, S::Error> {
        crate::hex::serialize(&self.0, serializer)
    }
}

impl<'de> Deserialize<'de> for XOnlyKey {
    fn deserialize<D: serde::Deserializer<'de>>(
        deserializer: D,
    ) -> core::result::Result<Self, D::Error> {
        crate::hex::deserialize(deserializer).map(Self)
    }
}

/// A 48-byte SHRINCS public key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct ShrincsKey(pub [u8; 48]);

impl ShrincsKey {
    pub fn to_hex(&self) -> alloc::string::String {
        crate::hex::encode(&self.0)
    }

    pub fn from_hex(text: &str) -> Result<Self> {
        crate::hex::decode_array(text)
            .map(Self)
            .map_err(|_| Error::InvalidKey)
    }

    /// The key as a leaf of [`PQC_LEAF_VERSION`] pushes it: its type, then the key.
    fn push(&self, script: &mut Vec<u8>) {
        script.push(49);
        script.push(SHRINCS_KEY_TYPE);
        script.extend_from_slice(&self.0);
    }
}

/// How a vault's outputs are locked and signed for, which its device keys decide.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Scheme {
    /// secp256k1 keys in Taproot outputs: MuSig2 through the key path, BIP340 in leaves.
    Taproot,
    /// SHRINCS keys in Pay-to-Merkle-Root outputs.
    Shrincs,
}

/// One device's vault key. Both keys of a vault are of the same kind.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum DeviceKey {
    Secp(XOnlyKey),
    Shrincs(ShrincsKey),
}

impl DeviceKey {
    pub fn scheme(&self) -> Scheme {
        match self {
            Self::Secp(_) => Scheme::Taproot,
            Self::Shrincs(_) => Scheme::Shrincs,
        }
    }

    /// The secp256k1 key, or an error for a SHRINCS key.
    pub fn secp(&self) -> Result<&XOnlyKey> {
        match self {
            Self::Secp(key) => Ok(key),
            Self::Shrincs(_) => Err(Error::InvalidKey),
        }
    }

    /// The SHRINCS key, or an error for a secp256k1 key.
    pub fn shrincs(&self) -> Result<&ShrincsKey> {
        match self {
            Self::Shrincs(key) => Ok(key),
            Self::Secp(_) => Err(Error::InvalidKey),
        }
    }

    pub fn as_bytes(&self) -> &[u8] {
        match self {
            Self::Secp(key) => &key.0,
            Self::Shrincs(key) => &key.0,
        }
    }

    pub fn to_hex(&self) -> alloc::string::String {
        crate::hex::encode(self.as_bytes())
    }

    /// A key from its bytes: 32 are a secp256k1 x-only key, 48 a SHRINCS key.
    pub fn from_slice(bytes: &[u8]) -> Result<Self> {
        if let Ok(key) = <[u8; 32]>::try_from(bytes) {
            Ok(Self::Secp(XOnlyKey(key)))
        } else if let Ok(key) = <[u8; 48]>::try_from(bytes) {
            Ok(Self::Shrincs(ShrincsKey(key)))
        } else {
            Err(Error::InvalidKey)
        }
    }

    pub fn from_hex(text: &str) -> Result<Self> {
        match text.len() {
            64 => XOnlyKey::from_hex(text).map(Self::Secp),
            96 => ShrincsKey::from_hex(text).map(Self::Shrincs),
            _ => Err(Error::InvalidKey),
        }
    }
}

impl From<XOnlyKey> for DeviceKey {
    fn from(key: XOnlyKey) -> Self {
        Self::Secp(key)
    }
}

impl From<ShrincsKey> for DeviceKey {
    fn from(key: ShrincsKey) -> Self {
        Self::Shrincs(key)
    }
}

/// Hex text in human-readable formats and the key's bytes in compact ones, where a secp256k1 key
/// is encoded exactly as an [`XOnlyKey`] is. The length says which kind of key it is.
impl Serialize for DeviceKey {
    fn serialize<S: serde::Serializer>(
        &self,
        serializer: S,
    ) -> core::result::Result<S::Ok, S::Error> {
        if serializer.is_human_readable() {
            serializer.serialize_str(&self.to_hex())
        } else {
            serializer.serialize_bytes(self.as_bytes())
        }
    }
}

impl<'de> Deserialize<'de> for DeviceKey {
    fn deserialize<D: serde::Deserializer<'de>>(
        deserializer: D,
    ) -> core::result::Result<Self, D::Error> {
        use serde::de::Error as _;
        if deserializer.is_human_readable() {
            let text = <alloc::borrow::Cow<'de, str>>::deserialize(deserializer)?;
            return Self::from_hex(&text).map_err(D::Error::custom);
        }
        struct Bytes;
        impl serde::de::Visitor<'_> for Bytes {
            type Value = DeviceKey;

            fn expecting(&self, formatter: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
                formatter.write_str("a 32-byte or 48-byte public key")
            }

            fn visit_bytes<E: serde::de::Error>(
                self,
                bytes: &[u8],
            ) -> core::result::Result<DeviceKey, E> {
                DeviceKey::from_slice(bytes).map_err(|_| E::invalid_length(bytes.len(), &self))
            }
        }
        deserializer.deserialize_bytes(Bytes)
    }
}

/// The two device keys that define one vault epoch, and the recovery leaf's locktime.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct VaultKeys {
    pub phone: DeviceKey,
    pub hww: DeviceKey,
    /// The recovery leaf's `after()` value, from [`RECOVERY_LOCKTIMES`]. Recovery transactions
    /// use it as their lock time.
    pub recovery_locktime: u32,
}

impl VaultKeys {
    /// A Taproot vault's keys.
    pub fn taproot(phone: XOnlyKey, hww: XOnlyKey, recovery_locktime: u32) -> Self {
        Self {
            phone: DeviceKey::Secp(phone),
            hww: DeviceKey::Secp(hww),
            recovery_locktime,
        }
    }

    /// The scheme both keys belong to. A vault never mixes kinds of key.
    pub fn scheme(&self) -> Result<Scheme> {
        if self.phone.scheme() != self.hww.scheme() {
            return Err(Error::InvalidKey);
        }
        Ok(self.phone.scheme())
    }

    /// Both keys of a Taproot vault.
    pub fn secp(&self) -> Result<(&XOnlyKey, &XOnlyKey)> {
        Ok((self.phone.secp()?, self.hww.secp()?))
    }

    /// Both keys of a SHRINCS vault.
    pub fn shrincs(&self) -> Result<(&ShrincsKey, &ShrincsKey)> {
        Ok((self.phone.shrincs()?, self.hww.shrincs()?))
    }
}

/// `<locktime> OP_CLTV OP_VERIFY <sequence> OP_CSV OP_VERIFY <key> OP_CHECKSIG`
/// (`and_v(v:after(locktime),and_v(v:older(sequence),pk(key)))`).
pub fn recovery_script(key: &XOnlyKey, locktime: u32, sequence: u32) -> Vec<u8> {
    let mut script = push_script_number(i64::from(locktime));
    script.push(OP_CLTV);
    script.push(OP_VERIFY);
    script.extend(push_script_number(i64::from(sequence)));
    script.push(OP_CSV);
    script.push(OP_VERIFY);
    script.push(32);
    script.extend_from_slice(&key.0);
    script.push(OP_CHECKSIG);
    script
}

/// `<key> OP_CHECKSIG` (`pk(key)`).
pub fn single_key_script(key: &XOnlyKey) -> [u8; 34] {
    let mut script = [0_u8; 34];
    script[0] = 32;
    script[1..33].copy_from_slice(&key.0);
    script[33] = OP_CHECKSIG;
    script
}

/// `OP_1 <32-byte output key>`.
pub fn p2tr_script_pubkey(output_key: &[u8; 32]) -> Vec<u8> {
    let mut script = Vec::with_capacity(P2TR_SCRIPT_LEN);
    script.push(0x51);
    script.push(32);
    script.extend_from_slice(output_key);
    script
}

pub fn is_p2tr(script_pubkey: &[u8]) -> bool {
    script_pubkey.len() == P2TR_SCRIPT_LEN && script_pubkey[0] == 0x51 && script_pubkey[1] == 32
}

pub fn tapleaf_hash<C: Crypto + ?Sized>(crypto: &mut C, script: &[u8]) -> [u8; 32] {
    leaf_hash(crypto, TAPSCRIPT_LEAF_VERSION, script)
}

/// The BIP341 leaf hash of `script` under any leaf version. P2MR hashes its leaves the same way.
pub fn leaf_hash<C: Crypto + ?Sized>(crypto: &mut C, version: u8, script: &[u8]) -> [u8; 32] {
    // Every Anzen leaf is shorter than 253 bytes, so its compact-size length is one byte.
    debug_assert!(script.len() < 0xfd);
    tagged_hash(
        crypto,
        &TAPLEAF_TAG,
        &[&[version], &[script.len() as u8], script],
    )
}

/// The BIP341 branch hash of two nodes, which sorts them first.
fn branch_hash<C: Crypto + ?Sized>(crypto: &mut C, a: &[u8; 32], b: &[u8; 32]) -> [u8; 32] {
    let (first, second) = if a <= b { (a, b) } else { (b, a) };
    tagged_hash(crypto, &TAPBRANCH_TAG, &[first, second])
}

/// `OP_2 <32-byte Merkle root>`.
pub fn p2mr_script_pubkey(merkle_root: &[u8; 32]) -> Vec<u8> {
    let mut script = Vec::with_capacity(P2TR_SCRIPT_LEN);
    script.push(0x52);
    script.push(32);
    script.extend_from_slice(merkle_root);
    script
}

pub fn is_p2mr(script_pubkey: &[u8]) -> bool {
    script_pubkey.len() == P2TR_SCRIPT_LEN && script_pubkey[0] == 0x52 && script_pubkey[1] == 32
}

/// One leaf of a P2MR tree of two, with what a spend through it reveals.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MerkleLeaf {
    pub script: Vec<u8>,
    pub hash: [u8; 32],
    /// The leaf version with its lowest bit set, then the other leaf's hash.
    pub control_block: Vec<u8>,
}

/// The two leaves of a P2MR tree and its root. A tree of a single post-quantum leaf would be
/// spendable by anyone, so every SHRINCS policy has exactly two.
fn merkle_pair<C: Crypto + ?Sized>(
    crypto: &mut C,
    first: Vec<u8>,
    second: Vec<u8>,
) -> (MerkleLeaf, MerkleLeaf, [u8; 32]) {
    let first_hash = leaf_hash(crypto, PQC_LEAF_VERSION, &first);
    let second_hash = leaf_hash(crypto, PQC_LEAF_VERSION, &second);
    let root = branch_hash(crypto, &first_hash, &second_hash);
    let leaf = |script: Vec<u8>, hash: [u8; 32], sibling: &[u8; 32]| {
        let mut control_block = Vec::with_capacity(P2MR_CONTROL_BLOCK_LEN);
        control_block.push(PQC_LEAF_VERSION | 1);
        control_block.extend_from_slice(sibling);
        MerkleLeaf {
            script,
            hash,
            control_block,
        }
    };
    (
        leaf(first, first_hash, &second_hash),
        leaf(second, second_hash, &first_hash),
        root,
    )
}

/// `<type ‖ key> OP_CHECKSIG` in a leaf of [`PQC_LEAF_VERSION`].
pub fn shrincs_single_key_script(key: &ShrincsKey) -> Vec<u8> {
    let mut script = Vec::with_capacity(SHRINCS_SINGLE_KEY_SCRIPT_LEN);
    key.push(&mut script);
    script.push(OP_CHECKSIG);
    script
}

/// `<type ‖ phone> OP_CHECKSIGVERIFY <type ‖ hww> OP_CHECKSIG`: both devices, each with its own
/// signature. The phone's signature is the witness item nearest the script.
pub fn shrincs_joint_script(phone: &ShrincsKey, hww: &ShrincsKey) -> Vec<u8> {
    let mut script = Vec::with_capacity(SHRINCS_JOINT_SCRIPT_LEN);
    phone.push(&mut script);
    script.push(OP_CHECKSIGVERIFY);
    hww.push(&mut script);
    script.push(OP_CHECKSIG);
    script
}

/// `<locktime> OP_CLTV OP_VERIFY <sequence> OP_CSV OP_VERIFY <type ‖ key> OP_CHECKSIG`: the
/// Taproot vault's recovery leaf with a SHRINCS key.
pub fn shrincs_recovery_script(key: &ShrincsKey, locktime: u32, sequence: u32) -> Vec<u8> {
    let mut script = push_script_number(i64::from(locktime));
    script.push(OP_CLTV);
    script.push(OP_VERIFY);
    script.extend(push_script_number(i64::from(sequence)));
    script.push(OP_CSV);
    script.push(OP_VERIFY);
    key.push(&mut script);
    script.push(OP_CHECKSIG);
    script
}

/// The two leaves of a SHRINCS vault's principal outputs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultTree {
    /// Both devices together.
    pub joint: MerkleLeaf,
    /// The hardware wallet alone, after its delay.
    pub recovery: MerkleLeaf,
}

/// The two leaves of a SHRINCS vault's connectors.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ControllerTree {
    pub phone: MerkleLeaf,
    pub hww: MerkleLeaf,
}

fn output_key<C: Crypto + ?Sized>(
    crypto: &mut C,
    internal_key: &[u8; 32],
    merkle_root: [u8; 32],
) -> Result<TweakedKey> {
    let tweak = tagged_hash(crypto, &TAPTWEAK_TAG, &[internal_key, &merkle_root]);
    crypto.taproot_tweak(internal_key, &tweak)
}

fn validate_keys<C: Crypto + ?Sized>(crypto: &mut C, keys: &VaultKeys) -> Result<()> {
    match keys.scheme()? {
        Scheme::Taproot => {
            let (phone, hww) = keys.secp()?;
            if !crypto.is_valid_xonly_key(&phone.0) || !crypto.is_valid_xonly_key(&hww.0) {
                return Err(Error::InvalidKey);
            }
        }
        // Every 48 bytes are a SHRINCS key. Two devices must not share one.
        Scheme::Shrincs => {
            if keys.phone == keys.hww {
                return Err(Error::InvalidKey);
            }
        }
    }
    if !RECOVERY_LOCKTIMES.contains(&keys.recovery_locktime) {
        return Err(Error::InvalidRecoveryLocktime);
    }
    Ok(())
}

/// The hash of the vault's only leaf, the signer's time-locked recovery path. It depends only on
/// the signer key and the locktime, not the phone key.
pub fn hww_recovery_leaf<C: Crypto + ?Sized>(
    crypto: &mut C,
    hww: &XOnlyKey,
    locktime: u32,
) -> [u8; 32] {
    tapleaf_hash(
        crypto,
        &recovery_script(hww, locktime, HWW_RECOVERY_SEQUENCE),
    )
}

/// The vault's output key from its internal key, signer key and recovery locktime. Vanity
/// searches compute the internal key once and call this per locktime.
pub fn vault_output_key<C: Crypto + ?Sized>(
    crypto: &mut C,
    internal_key: &[u8; 32],
    hww: &XOnlyKey,
    recovery_locktime: u32,
) -> Result<TweakedKey> {
    if !RECOVERY_LOCKTIMES.contains(&recovery_locktime) {
        return Err(Error::InvalidRecoveryLocktime);
    }
    let leaf = hww_recovery_leaf(crypto, hww, recovery_locktime);
    output_key(crypto, internal_key, leaf)
}

/// Internal key, leaf, output key and scriptPubKey of the principal-holding vault policy.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultScript {
    pub keys: VaultKeys,
    /// The MuSig2 aggregate of both keys; the key path spends with one joint signature. A SHRINCS
    /// vault has no key path, and this is all zeros.
    pub internal_key: [u8; 32],
    pub hww_recovery_leaf: [u8; 32],
    /// A Taproot vault's tree has one leaf, so its root is that leaf's hash. Joint signatures
    /// commit to it through the Taproot tweak. A SHRINCS vault's output is this root itself.
    pub merkle_root: [u8; 32],
    /// The Taproot output key. For a SHRINCS vault, the Merkle root its output commits to.
    pub output: TweakedKey,
    pub script_pubkey: Vec<u8>,
    /// The leaves of a SHRINCS vault.
    pub tree: Option<VaultTree>,
}

impl VaultScript {
    pub fn new<C: Crypto + ?Sized>(crypto: &mut C, keys: &VaultKeys) -> Result<Self> {
        validate_keys(crypto, keys)?;
        match (keys.phone, keys.hww) {
            (DeviceKey::Secp(_), DeviceKey::Secp(hww)) => {
                let internal_key = crate::musig::aggregate_key(crypto, keys)?;
                let hww_recovery_leaf = hww_recovery_leaf(crypto, &hww, keys.recovery_locktime);
                let output = output_key(crypto, &internal_key, hww_recovery_leaf)?;
                Ok(Self {
                    keys: *keys,
                    internal_key,
                    hww_recovery_leaf,
                    merkle_root: hww_recovery_leaf,
                    script_pubkey: p2tr_script_pubkey(&output.output_key),
                    output,
                    tree: None,
                })
            }
            (DeviceKey::Shrincs(phone), DeviceKey::Shrincs(hww)) => {
                let (joint, recovery, merkle_root) = merkle_pair(
                    crypto,
                    shrincs_joint_script(&phone, &hww),
                    shrincs_recovery_script(&hww, keys.recovery_locktime, HWW_RECOVERY_SEQUENCE),
                );
                Ok(Self {
                    keys: *keys,
                    internal_key: [0; 32],
                    hww_recovery_leaf: recovery.hash,
                    merkle_root,
                    script_pubkey: p2mr_script_pubkey(&merkle_root),
                    output: TweakedKey {
                        output_key: merkle_root,
                        odd_y: false,
                    },
                    tree: Some(VaultTree { joint, recovery }),
                })
            }
            _ => Err(Error::InvalidKey),
        }
    }

    pub fn scheme(&self) -> Scheme {
        if self.tree.is_some() {
            Scheme::Shrincs
        } else {
            Scheme::Taproot
        }
    }
}

/// Leaf, output key and scriptPubKey of the 1-of-2 connector policy. In a Taproot vault the phone
/// key is the internal key: the phone spends connectors far more often, so its spends take the
/// smaller key path. In a SHRINCS vault each device has a leaf.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ControllerScript {
    pub keys: VaultKeys,
    pub hww_leaf: [u8; 32],
    /// A Taproot vault's tree has one leaf, so its root is that leaf's hash. The phone's key-path
    /// signature commits to it through the Taproot tweak. A SHRINCS vault's output is this root.
    pub merkle_root: [u8; 32],
    /// The Taproot output key. For a SHRINCS vault, the Merkle root its output commits to.
    pub output: TweakedKey,
    pub script_pubkey: Vec<u8>,
    /// The leaves of a SHRINCS vault's connectors.
    pub tree: Option<ControllerTree>,
}

impl ControllerScript {
    pub fn new<C: Crypto + ?Sized>(crypto: &mut C, keys: &VaultKeys) -> Result<Self> {
        validate_keys(crypto, keys)?;
        match (keys.phone, keys.hww) {
            (DeviceKey::Secp(phone), DeviceKey::Secp(hww)) => {
                let hww_leaf = tapleaf_hash(crypto, &single_key_script(&hww));
                let output = output_key(crypto, &phone.0, hww_leaf)?;
                Ok(Self {
                    keys: *keys,
                    hww_leaf,
                    merkle_root: hww_leaf,
                    script_pubkey: p2tr_script_pubkey(&output.output_key),
                    output,
                    tree: None,
                })
            }
            (DeviceKey::Shrincs(phone), DeviceKey::Shrincs(hww)) => {
                let (phone, hww, merkle_root) = merkle_pair(
                    crypto,
                    shrincs_single_key_script(&phone),
                    shrincs_single_key_script(&hww),
                );
                Ok(Self {
                    keys: *keys,
                    hww_leaf: hww.hash,
                    merkle_root,
                    script_pubkey: p2mr_script_pubkey(&merkle_root),
                    output: TweakedKey {
                        output_key: merkle_root,
                        odd_y: false,
                    },
                    tree: Some(ControllerTree { phone, hww }),
                })
            }
            _ => Err(Error::InvalidKey),
        }
    }
}

/// Both scripts of one vault epoch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Scripts {
    pub vault: VaultScript,
    pub controller: ControllerScript,
}

impl Scripts {
    pub fn new<C: Crypto + ?Sized>(crypto: &mut C, keys: &VaultKeys) -> Result<Self> {
        Ok(Self {
            vault: VaultScript::new(crypto, keys)?,
            controller: ControllerScript::new(crypto, keys)?,
        })
    }

    pub fn scheme(&self) -> Scheme {
        self.vault.scheme()
    }

    /// What the signatures of an input spent through `path` cover.
    pub fn signing_path(&self, path: SpendPath) -> SigningPath {
        match (path, &self.vault.tree, &self.controller.tree) {
            (SpendPath::Cooperative, Some(tree), _) => SigningPath::ShrincsLeaf(tree.joint.hash),
            (SpendPath::HwwRecovery, Some(tree), _) => SigningPath::ShrincsLeaf(tree.recovery.hash),
            (SpendPath::ControllerPhone, _, Some(tree)) => {
                SigningPath::ShrincsLeaf(tree.phone.hash)
            }
            (SpendPath::ControllerHww, _, Some(tree)) => SigningPath::ShrincsLeaf(tree.hww.hash),
            (SpendPath::Cooperative | SpendPath::ControllerPhone, ..) => SigningPath::Key,
            (SpendPath::HwwRecovery, ..) => SigningPath::Leaf(self.vault.hww_recovery_leaf),
            (SpendPath::ControllerHww, ..) => SigningPath::Leaf(self.controller.hww_leaf),
        }
    }

    /// The leaf a SHRINCS vault reveals to spend through `path`.
    pub fn merkle_leaf(&self, path: SpendPath) -> Option<&MerkleLeaf> {
        match path {
            SpendPath::Cooperative => self.vault.tree.as_ref().map(|tree| &tree.joint),
            SpendPath::HwwRecovery => self.vault.tree.as_ref().map(|tree| &tree.recovery),
            SpendPath::ControllerPhone => self.controller.tree.as_ref().map(|tree| &tree.phone),
            SpendPath::ControllerHww => self.controller.tree.as_ref().map(|tree| &tree.hww),
        }
    }
}

/// Minimal CScriptNum push, matching `script::Builder::push_int`.
fn push_script_number(value: i64) -> Vec<u8> {
    match value {
        0 => alloc::vec![0x00],
        -1 => alloc::vec![0x4f],
        1..=16 => alloc::vec![0x50 + value as u8],
        _ => {
            let negative = value < 0;
            let mut magnitude = value.unsigned_abs();
            let mut bytes = Vec::new();
            while magnitude > 0 {
                bytes.push((magnitude & 0xff) as u8);
                magnitude >>= 8;
            }
            if bytes.last().is_some_and(|last| last & 0x80 != 0) {
                bytes.push(if negative { 0x80 } else { 0x00 });
            } else if negative {
                *bytes.last_mut().expect("nonzero value has a byte") |= 0x80;
            }
            let mut script = Vec::with_capacity(bytes.len() + 1);
            script.push(bytes.len() as u8);
            script.extend_from_slice(&bytes);
            script
        }
    }
}
