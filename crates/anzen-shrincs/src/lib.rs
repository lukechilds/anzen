//! # SHRINCS
//!
//! A Rust implementation of **SHRINCS** (_Shrunken SPHINCS_), the hash-based post-quantum
//! signature scheme specified by the [draft SHRINCS BIP]. It is a transcription of the normative
//! Python reference (`impl/shrincs.py`) at commit `4a01ad55578d83931ffa4b29f6a8931691725a12` and is
//! tested byte-for-byte against vectors produced by that reference.
//!
//! A SHRINCS key has two signing paths under one 48-byte public key:
//!
//! * a **stateful** path (FXMSS, a tree of WOTS+C one-time signatures) producing compact signatures
//!   of 548 bytes and up, which requires a state counter that is **never** reused;
//! * a **stateless** path (SLH-DSA under a non-standard parameter set) producing 5777-byte
//!   signatures, which needs no state.
//!
//! # State is the caller's responsibility
//!
//! [`sign`] takes the state counter as an argument and does nothing to prevent the same counter
//! from being used twice. Signing two different messages with the same key and counter lets an
//! observer forge signatures. Callers must durably record that a counter is consumed *before*
//! calling [`sign`], and must pass `None` (stateless) whenever the state is unknown, for example
//! after restoring a key from a backup.
//!
//! # Status
//!
//! The specification is a draft without a published security proof, and this crate has not been
//! audited. It is not constant-time. Do not use it to protect real funds.
//!
//! [draft SHRINCS BIP]: https://github.com/SHRINCS/shrincs-bip

#![no_std]
#![forbid(unsafe_code)]
#![warn(missing_docs)]

extern crate alloc;
#[cfg(feature = "std")]
extern crate std;

use alloc::vec::Vec;
use core::fmt;
use core::str::FromStr;

mod fxmss;
mod hash;
mod stateless;
mod wots;

/// Internals exposed for conformance testing only. Not part of the stable API.
#[doc(hidden)]
pub mod internals {
    pub use crate::fxmss::*;
    pub use crate::hash::*;
    pub use crate::stateless::*;
    pub use crate::wots::*;
}

use hash::{Hasher, Node, N};

/// Byte size of a SHRINCS public key.
pub const PUBLIC_KEY_SIZE: usize = 48;
/// Byte size of a serialized SHRINCS secret key.
pub const SECRET_KEY_SIZE: usize = 82;
/// Byte size of the key generation seed.
pub const SEED_SIZE: usize = 48;
/// Byte size of a stateless signature.
pub const STATELESS_SIGNATURE_SIZE: usize = 1 + stateless::SPHX_SIGNATURE_SIZE;
/// Minimum byte size of a stateful signature.
pub const STATEFUL_SIGNATURE_SIZE_MIN: usize = 1 + 16 + 1 + wots::WOTS_C_SIGNATURE_SIZE + 16;
/// Maximum byte size of a stateful signature.
pub const STATEFUL_SIGNATURE_SIZE_MAX: usize =
    1 + 16 + 8 + wots::WOTS_C_SIGNATURE_SIZE + 16 * FXMSS_HEIGHT as usize;
/// Maximum byte size of any SHRINCS signature.
pub const MAX_SIGNATURE_SIZE: usize = STATELESS_SIGNATURE_SIZE;
/// The maximum FXMSS leaf depth, also the fixed height of the FXMSS root. A signature whose first
/// byte equals this value is a stateless signature.
pub const FXMSS_HEIGHT: u8 = 255;
/// The maximum depth of a balanced FXMSS tree.
pub const BXMSS_MAX_DEPTH: u8 = 64;
/// The maximum length of a signing context.
pub const MAX_CONTEXT_SIZE: usize = 255;
/// The default bound on the number of WOTS+C leaves [`keygen`] and [`sign`] are willing to
/// compute for the stateful tree.
pub const DEFAULT_MAX_LEAVES: u64 = 1 << 16;

const FXMSS_INDEX_BITS: u8 = 64;
const FXMSS_SHAPE_UNBALANCED: u8 = 0;
const FXMSS_SHAPE_BALANCED: u8 = 1;

const _: () = assert!(STATELESS_SIGNATURE_SIZE == 5777);
const _: () = assert!(STATEFUL_SIGNATURE_SIZE_MIN == 548);
const _: () = assert!(STATEFUL_SIGNATURE_SIZE_MAX == 4619);

/// Errors returned by this crate.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum Error {
    /// The FXMSS structure specifies an unknown shape, a balanced depth above
    /// [`BXMSS_MAX_DEPTH`], or (in [`keygen`] and [`sign`]) a depth of zero.
    InvalidFxmssStructure,
    /// No WOTS+C grinding counter yielded the required sum (practically impossible).
    WotsCGrindExhausted,
    /// The signing context is longer than [`MAX_CONTEXT_SIZE`] bytes.
    ContextTooLong,
    /// The stateful tree has more leaves than the caller-supplied limit allows computing.
    TreeTooLarge,
    /// A byte string has the wrong length for the key it should encode.
    InvalidLength,
    /// A string is not valid hex.
    InvalidHex,
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Error::InvalidFxmssStructure => "invalid FXMSS tree structure",
            Error::WotsCGrindExhausted => "WOTS+C grinding exhausted",
            Error::ContextTooLong => "signing context longer than 255 bytes",
            Error::TreeTooLarge => "stateful tree exceeds the allowed number of leaves",
            Error::InvalidLength => "invalid key length",
            Error::InvalidHex => "invalid hex string",
        })
    }
}

#[cfg(feature = "std")]
impl std::error::Error for Error {}

/// The shape of the stateful FXMSS tree.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum Shape {
    /// An unbalanced tree (UXMSS): the first signatures are the smallest and each subsequent
    /// signature grows by 16 bytes. A tree of depth `d` holds `d + 1` signatures.
    Unbalanced,
    /// A balanced tree (BXMSS): signatures have a constant size. A tree of depth `d` holds `2**d`
    /// signatures.
    Balanced,
}

/// The structure of a key's stateful FXMSS tree: a [`Shape`] and a depth.
///
/// A tree of depth zero has no usable stateful leaf. The specification rejects it, so [`keygen`]
/// and [`sign`] return [`Error::InvalidFxmssStructure`] for one.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub struct Structure {
    shape: Shape,
    depth: u8,
}

impl Structure {
    /// An unbalanced tree of the given depth. Every depth is valid.
    pub const fn unbalanced(depth: u8) -> Self {
        Structure {
            shape: Shape::Unbalanced,
            depth,
        }
    }

    /// A balanced tree of the given depth, at most [`BXMSS_MAX_DEPTH`].
    pub const fn balanced(depth: u8) -> Result<Self, Error> {
        if depth > BXMSS_MAX_DEPTH {
            return Err(Error::InvalidFxmssStructure);
        }
        Ok(Structure {
            shape: Shape::Balanced,
            depth,
        })
    }

    /// Parses the 2-byte encoding: a shape byte followed by a depth byte.
    pub const fn from_bytes(bytes: [u8; 2]) -> Result<Self, Error> {
        match bytes[0] {
            FXMSS_SHAPE_UNBALANCED => Ok(Self::unbalanced(bytes[1])),
            FXMSS_SHAPE_BALANCED => Self::balanced(bytes[1]),
            _ => Err(Error::InvalidFxmssStructure),
        }
    }

    /// The 2-byte encoding: a shape byte followed by a depth byte.
    pub const fn to_bytes(self) -> [u8; 2] {
        let shape = match self.shape {
            Shape::Unbalanced => FXMSS_SHAPE_UNBALANCED,
            Shape::Balanced => FXMSS_SHAPE_BALANCED,
        };
        [shape, self.depth]
    }

    /// The tree shape.
    pub const fn shape(self) -> Shape {
        self.shape
    }

    /// The tree depth.
    pub const fn depth(self) -> u8 {
        self.depth
    }

    fn is_balanced(self) -> bool {
        self.shape == Shape::Balanced
    }

    /// The number of stateful signatures this tree supports: counters `0..capacity` select a
    /// leaf. Returns `None` if the number does not fit a `u64` (a balanced tree of depth 64, for
    /// which every counter selects a leaf).
    pub const fn capacity(self) -> Option<u64> {
        if self.depth == 0 {
            return Some(0);
        }
        match self.shape {
            Shape::Unbalanced => Some(self.depth as u64 + 1),
            Shape::Balanced if self.depth >= FXMSS_INDEX_BITS => None,
            Shape::Balanced => Some(1u64 << self.depth),
        }
    }

    /// The number of WOTS+C leaves in the tree, which is what key generation has to compute.
    /// Returns `None` if the number does not fit a `u64`.
    pub const fn leaf_count(self) -> Option<u64> {
        match self.shape {
            Shape::Unbalanced => Some(self.depth as u64 + 1),
            Shape::Balanced if self.depth >= FXMSS_INDEX_BITS => None,
            Shape::Balanced => Some(1u64 << self.depth),
        }
    }

    /// The position `(leaf_index, leaf_height)` of the WOTS+C leaf selected by `state_ctr`, or
    /// `None` if the counter is out of range for this tree, in which case signing falls back to
    /// the stateless path.
    pub const fn leaf_position(self, state_ctr: u64) -> Option<(u64, u8)> {
        // A depth-zero tree holds no usable WOTS+C leaf.
        if self.depth == 0 {
            return None;
        }
        match self.shape {
            Shape::Unbalanced => {
                if state_ctr == self.depth as u64 {
                    Some((0, FXMSS_HEIGHT - self.depth))
                } else if state_ctr < self.depth as u64 {
                    Some((1, FXMSS_HEIGHT - 1 - state_ctr as u8))
                } else {
                    None
                }
            }
            Shape::Balanced => {
                if self.depth >= FXMSS_INDEX_BITS || state_ctr < (1u64 << self.depth) {
                    Some((state_ctr, FXMSS_HEIGHT - self.depth))
                } else {
                    None
                }
            }
        }
    }

    /// The exact byte length of the signature [`sign`] produces for `state_ctr`.
    pub const fn signature_size(self, state_ctr: Option<u64>) -> usize {
        let position = match state_ctr {
            Some(ctr) => self.leaf_position(ctr),
            None => None,
        };
        match position {
            Some((_, leaf_height)) => signature_len_from_indicator(leaf_height),
            None => STATELESS_SIGNATURE_SIZE,
        }
    }
}

/// The byte width used to encode the leaf index of a stateful signature at `leaf_depth`.
const fn leaf_index_size(leaf_depth: u8) -> usize {
    let bits = if leaf_depth < FXMSS_INDEX_BITS {
        leaf_depth
    } else {
        FXMSS_INDEX_BITS
    };
    (bits as usize).div_ceil(8)
}

/// The total signature length implied by a signature's first byte, the _indicator byte_.
///
/// [`FXMSS_HEIGHT`] indicates a stateless signature; any other value is the height of the WOTS+C
/// leaf of a stateful signature.
pub const fn signature_len_from_indicator(indicator: u8) -> usize {
    if indicator == FXMSS_HEIGHT {
        return STATELESS_SIGNATURE_SIZE;
    }
    let leaf_depth = FXMSS_HEIGHT - indicator;
    1 + N + leaf_index_size(leaf_depth) + wots::WOTS_C_SIGNATURE_SIZE + leaf_depth as usize * N
}

/// Which signing path produced a signature, read from its header.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum SignatureKind {
    /// A stateless (SLH-DSA) signature.
    Stateless,
    /// A stateful (FXMSS) signature made with the WOTS+C leaf at this position.
    ///
    /// Two stateful signatures by the same key on different messages with the same leaf position
    /// mean the one-time key was reused.
    Stateful {
        /// The height of the leaf: [`FXMSS_HEIGHT`] minus its depth.
        leaf_height: u8,
        /// The left-to-right index of the leaf at its depth.
        leaf_index: u64,
    },
}

/// Parses the header of a signature. Returns `None` if the signature's length does not match the
/// length its indicator byte implies, or its leaf index is out of range.
///
/// This checks the encoding only; it says nothing about validity.
pub fn signature_kind(signature: &[u8]) -> Option<SignatureKind> {
    let indicator = *signature.first()?;
    if signature.len() != signature_len_from_indicator(indicator) {
        return None;
    }
    if indicator == FXMSS_HEIGHT {
        return Some(SignatureKind::Stateless);
    }
    let leaf_depth = FXMSS_HEIGHT - indicator;
    let size = leaf_index_size(leaf_depth);
    let mut bytes = [0u8; 8];
    bytes[8 - size..].copy_from_slice(&signature[1 + N..1 + N + size]);
    let leaf_index = u64::from_be_bytes(bytes);
    if leaf_depth < FXMSS_INDEX_BITS && leaf_index >= (1u64 << leaf_depth) {
        return None;
    }
    Some(SignatureKind::Stateful {
        leaf_height: indicator,
        leaf_index,
    })
}

fn fmt_hex(bytes: &[u8], f: &mut fmt::Formatter<'_>) -> fmt::Result {
    for b in bytes {
        write!(f, "{:02x}", b)?;
    }
    Ok(())
}

/// A 48-byte SHRINCS public key: `pk_seed || sl_root || sf_root`.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct PublicKey([u8; PUBLIC_KEY_SIZE]);

impl PublicKey {
    /// Wraps the serialized public key. Every 48-byte string is a syntactically valid key.
    pub const fn from_bytes(bytes: [u8; PUBLIC_KEY_SIZE]) -> Self {
        PublicKey(bytes)
    }

    /// Parses a public key from a slice of exactly [`PUBLIC_KEY_SIZE`] bytes.
    pub fn from_slice(bytes: &[u8]) -> Result<Self, Error> {
        <[u8; PUBLIC_KEY_SIZE]>::try_from(bytes)
            .map(PublicKey)
            .map_err(|_| Error::InvalidLength)
    }

    /// The serialized public key.
    pub const fn to_bytes(self) -> [u8; PUBLIC_KEY_SIZE] {
        self.0
    }

    /// The serialized public key.
    pub const fn as_bytes(&self) -> &[u8; PUBLIC_KEY_SIZE] {
        &self.0
    }

    /// The public seed.
    pub fn pk_seed(&self) -> [u8; 16] {
        self.0[0..16].try_into().expect("16 bytes")
    }

    /// The root of the stateless (SLH-DSA) component.
    pub fn sl_root(&self) -> [u8; 16] {
        self.0[16..32].try_into().expect("16 bytes")
    }

    /// The root of the stateful (FXMSS) component.
    pub fn sf_root(&self) -> [u8; 16] {
        self.0[32..48].try_into().expect("16 bytes")
    }
}

impl AsRef<[u8]> for PublicKey {
    fn as_ref(&self) -> &[u8] {
        &self.0
    }
}

impl fmt::Display for PublicKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt_hex(&self.0, f)
    }
}

impl fmt::LowerHex for PublicKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt_hex(&self.0, f)
    }
}

impl fmt::Debug for PublicKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("PublicKey(")?;
        fmt_hex(&self.0, f)?;
        f.write_str(")")
    }
}

impl FromStr for PublicKey {
    type Err = Error;

    fn from_str(s: &str) -> Result<Self, Error> {
        let s = s.as_bytes();
        if s.len() != PUBLIC_KEY_SIZE * 2 {
            return Err(Error::InvalidLength);
        }
        let nibble = |c: u8| match c {
            b'0'..=b'9' => Ok(c - b'0'),
            b'a'..=b'f' => Ok(c - b'a' + 10),
            b'A'..=b'F' => Ok(c - b'A' + 10),
            _ => Err(Error::InvalidHex),
        };
        let mut out = [0u8; PUBLIC_KEY_SIZE];
        for (i, pair) in s.chunks_exact(2).enumerate() {
            out[i] = (nibble(pair[0])? << 4) | nibble(pair[1])?;
        }
        Ok(PublicKey(out))
    }
}

/// An 82-byte SHRINCS secret key:
/// `sk_seed || sk_prf || pk_seed || sl_root || sf_structure || sf_root`.
///
/// The key carries no signing state; see the [crate-level documentation](crate) on state.
#[derive(Clone)]
pub struct SecretKey([u8; SECRET_KEY_SIZE]);

impl SecretKey {
    /// Parses a serialized secret key, validating the embedded FXMSS structure.
    ///
    /// The embedded roots are trusted, not recomputed: a key with roots that do not match its
    /// seeds produces signatures that fail verification.
    pub fn from_bytes(bytes: [u8; SECRET_KEY_SIZE]) -> Result<Self, Error> {
        Structure::from_bytes([bytes[64], bytes[65]])?;
        Ok(SecretKey(bytes))
    }

    /// The serialized secret key. Handle with care.
    pub fn to_bytes(&self) -> [u8; SECRET_KEY_SIZE] {
        self.0
    }

    /// The corresponding public key.
    pub fn public_key(&self) -> PublicKey {
        let mut pk = [0u8; PUBLIC_KEY_SIZE];
        pk[..32].copy_from_slice(&self.0[32..64]);
        pk[32..].copy_from_slice(&self.0[66..82]);
        PublicKey(pk)
    }

    /// The structure of the stateful tree.
    pub fn structure(&self) -> Structure {
        Structure::from_bytes([self.0[64], self.0[65]]).expect("validated at construction")
    }

    fn part(&self, start: usize) -> Node {
        self.0[start..start + N].try_into().expect("16 bytes")
    }
}

impl fmt::Debug for SecretKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SecretKey")
            .field("public_key", &self.public_key())
            .field("structure", &self.structure())
            .finish_non_exhaustive()
    }
}

impl Drop for SecretKey {
    fn drop(&mut self) {
        // Best-effort scrubbing; without `unsafe` the compiler is free to elide it.
        self.0.fill(0);
        core::hint::black_box(&self.0);
    }
}

fn check_tree_size(structure: Structure, max_leaves: u64) -> Result<(), Error> {
    match structure.leaf_count() {
        Some(n) if n <= max_leaves => Ok(()),
        _ => Err(Error::TreeTooLarge),
    }
}

/// Generates a key pair from a 48-byte seed, which must come from a cryptographically secure
/// random source, and the structure of the stateful tree.
///
/// Refuses, with [`Error::TreeTooLarge`], a tree with more than [`DEFAULT_MAX_LEAVES`] leaves; use
/// [`keygen_with_limit`] to raise the bound.
pub fn keygen(
    seed: &[u8; SEED_SIZE],
    structure: Structure,
) -> Result<(SecretKey, PublicKey), Error> {
    keygen_with_limit(seed, structure, DEFAULT_MAX_LEAVES)
}

/// Like [`keygen`], with a caller-chosen bound on the number of WOTS+C leaves to compute. Each
/// leaf costs roughly 500 hash evaluations.
pub fn keygen_with_limit(
    seed: &[u8; SEED_SIZE],
    structure: Structure,
    max_leaves: u64,
) -> Result<(SecretKey, PublicKey), Error> {
    // A depth-zero tree has no usable leaf; the specification rejects it outright.
    if structure.depth == 0 {
        return Err(Error::InvalidFxmssStructure);
    }
    check_tree_size(structure, max_leaves)?;
    let sk_seed: Node = seed[0..16].try_into().expect("16 bytes");
    let pk_seed: Node = seed[32..48].try_into().expect("16 bytes");
    let h = Hasher::new(&pk_seed);

    let sl_root = stateless::xmss_root(&h, &sk_seed, stateless::SPHX_LAYER_COUNT as u8 - 1, 0);
    let sf_root = fxmss::fxmss_node(
        &h,
        &sk_seed,
        0,
        FXMSS_HEIGHT,
        structure.is_balanced(),
        structure.depth,
    );

    let mut sk = [0u8; SECRET_KEY_SIZE];
    sk[..48].copy_from_slice(seed);
    sk[48..64].copy_from_slice(&sl_root);
    sk[64..66].copy_from_slice(&structure.to_bytes());
    sk[66..82].copy_from_slice(&sf_root);
    let sk = SecretKey(sk);
    let pk = sk.public_key();
    Ok((sk, pk))
}

/// Signs `message` under context `ctx`.
///
/// With `state_ctr = Some(n)`, where `n` is the number of stateful signatures this key has issued
/// before, the stateful path is used if `n` selects a leaf of the key's tree. Otherwise, or with
/// `state_ctr = None`, the stateless path is used. `opt_rand` optionally hedges the stateless path
/// with fresh randomness; the stateful path ignores it.
///
/// **The caller must ensure `state_ctr` is never used twice with the same key**, and must have
/// durably recorded its consumption before calling this function.
///
/// For a balanced tree, the authentication path is computed from scratch, which costs as many
/// leaf computations as the tree has leaves. Trees above [`DEFAULT_MAX_LEAVES`] leaves are refused
/// on the stateful path; see [`sign_with_limit`].
pub fn sign(
    message: &[u8],
    ctx: &[u8],
    sk: &SecretKey,
    state_ctr: Option<u64>,
    opt_rand: Option<&[u8; 16]>,
) -> Result<Vec<u8>, Error> {
    sign_with_limit(message, ctx, sk, state_ctr, opt_rand, DEFAULT_MAX_LEAVES)
}

/// Like [`sign`], with a caller-chosen bound on the number of WOTS+C leaves the stateful path may
/// compute.
pub fn sign_with_limit(
    message: &[u8],
    ctx: &[u8],
    sk: &SecretKey,
    state_ctr: Option<u64>,
    opt_rand: Option<&[u8; 16]>,
    max_leaves: u64,
) -> Result<Vec<u8>, Error> {
    if ctx.len() > MAX_CONTEXT_SIZE {
        return Err(Error::ContextTooLong);
    }
    let sk_seed = sk.part(0);
    let sk_prf = sk.part(16);
    let pk_seed = sk.part(32);
    let sl_root = sk.part(48);
    let sf_root = sk.part(66);
    let structure = sk.structure();
    // A depth-zero tree has no usable leaf; the specification rejects it outright, on both paths.
    if structure.depth == 0 {
        return Err(Error::InvalidFxmssStructure);
    }
    let h = Hasher::new(&pk_seed);

    let Some((leaf_index, leaf_height)) = state_ctr.and_then(|c| structure.leaf_position(c)) else {
        // Stateless path. The signature is bound to the stateful keypair.
        let mut sig = Vec::with_capacity(STATELESS_SIGNATURE_SIZE);
        sig.push(FXMSS_HEIGHT);
        stateless::slh_dsa_sign(
            &h,
            &[&sf_root, message],
            ctx,
            &sk_seed,
            &sk_prf,
            &sl_root,
            opt_rand,
            &mut sig,
        );
        debug_assert_eq!(sig.len(), STATELESS_SIGNATURE_SIZE);
        return Ok(sig);
    };

    // Stateful path.
    check_tree_size(structure, max_leaves)?;
    // Bind the signature to the stateless keypair and the context in the same manner as the
    // stateless component.
    let prefix = [0u8, ctx.len() as u8];
    let bound: [&[u8]; 4] = [&prefix, ctx, &sl_root, message];
    let r = hash::prf_msg_sf(&sk_prf, &pk_seed, leaf_height, leaf_index, &bound);
    let digest = hash::h_msg_sf(&r, &pk_seed, &sf_root, leaf_height, leaf_index, &bound);

    let leaf_depth = FXMSS_HEIGHT - leaf_height;
    let index_size = leaf_index_size(leaf_depth);
    let mut sig = Vec::with_capacity(signature_len_from_indicator(leaf_height));
    sig.push(leaf_height);
    sig.extend_from_slice(&r);
    sig.extend_from_slice(&leaf_index.to_be_bytes()[8 - index_size..]);
    fxmss::fxmss_sign(
        &h,
        &digest,
        &sk_seed,
        leaf_index,
        leaf_height,
        structure.is_balanced(),
        structure.depth,
        &mut sig,
    )
    .ok_or(Error::WotsCGrindExhausted)?;
    debug_assert_eq!(sig.len(), signature_len_from_indicator(leaf_height));
    Ok(sig)
}

/// Verifies that `signature` is a valid stateful or stateless SHRINCS signature on `message`
/// under `pk` and the context `ctx` used for signing.
///
/// Never panics, whatever the input.
pub fn verify(message: &[u8], signature: &[u8], ctx: &[u8], pk: &PublicKey) -> bool {
    if ctx.len() > MAX_CONTEXT_SIZE {
        return false;
    }
    let pk_seed = pk.pk_seed();
    let sl_root = pk.sl_root();
    let sf_root = pk.sf_root();

    let Some(&indicator) = signature.first() else {
        return false;
    };
    let h = Hasher::new(&pk_seed);

    if indicator == FXMSS_HEIGHT {
        // Stateless signatures are bound to the stateful keypair.
        return stateless::slh_dsa_verify(&h, &[&sf_root, message], &signature[1..], ctx, &sl_root);
    }

    if !(STATEFUL_SIGNATURE_SIZE_MIN..=STATEFUL_SIGNATURE_SIZE_MAX).contains(&signature.len()) {
        return false;
    }
    let leaf_height = indicator;
    let leaf_depth = FXMSS_HEIGHT - leaf_height;
    let index_size = leaf_index_size(leaf_depth);
    let r: Node = signature[1..17].try_into().expect("16 bytes");
    let mut index_bytes = [0u8; 8];
    index_bytes[8 - index_size..].copy_from_slice(&signature[17..17 + index_size]);
    let leaf_index = u64::from_be_bytes(index_bytes);
    if leaf_depth < FXMSS_INDEX_BITS && leaf_index >= (1u64 << leaf_depth) {
        return false;
    }
    let fxmss_signature = &signature[17 + index_size..];
    if fxmss_signature.len() != wots::WOTS_C_SIGNATURE_SIZE + leaf_depth as usize * N {
        return false;
    }

    let prefix = [0u8, ctx.len() as u8];
    let bound: [&[u8]; 4] = [&prefix, ctx, &sl_root, message];
    let digest = hash::h_msg_sf(&r, &pk_seed, &sf_root, leaf_height, leaf_index, &bound);
    match fxmss::fxmss_pubkey_from_sig(&h, leaf_index, leaf_height, fxmss_signature, &digest) {
        Some(root) => root == sf_root,
        None => false,
    }
}

#[cfg(doctest)]
#[doc = include_str!("../README.md")]
struct ReadmeDoctests;
