#![allow(missing_docs)]
//! Addresses, tweakable hash functions and pseudorandom functions.

use hashes::{sha256, Hash, HashEngine};

/// Byte length of every tweakable hash output (the security parameter `n`).
pub const N: usize = 16;

/// A 16-byte hash value.
pub type Node = [u8; N];

// ADRS type flags.
const SL_WOTS_TW_HASH: u8 = 0;
const SL_WOTS_TW_PK: u8 = 1;
const SL_XMSS_TREE: u8 = 2;
const SL_FORS_TREE: u8 = 3;
const SL_FORS_ROOTS: u8 = 4;
const SL_WOTS_TW_PRF: u8 = 5;
const SL_FORS_PRF: u8 = 6;
const SF_WOTS_C_HASH: u8 = 16;
const SF_WOTS_C_PK: u8 = 17;
const SF_FXMSS_TREE: u8 = 18;
const SF_WOTS_C_PRF: u8 = 21;
const SF_WOTS_C_GRIND: u8 = 22;

/// A serialized 22-byte tweakable-hash address.
#[derive(Clone, Copy)]
pub struct Adrs(pub [u8; 22]);

impl Adrs {
    fn pack(height: u8, index: u64, ty: u8, w1: u32, w2: u32, w3: u32) -> Self {
        let mut b = [0u8; 22];
        b[0] = height;
        b[1..9].copy_from_slice(&index.to_be_bytes());
        b[9] = ty;
        b[10..14].copy_from_slice(&w1.to_be_bytes());
        b[14..18].copy_from_slice(&w2.to_be_bytes());
        b[18..22].copy_from_slice(&w3.to_be_bytes());
        Adrs(b)
    }

    /// Sets the third payload word in place (the hash index of a chain address).
    pub fn set_word3(&mut self, w3: u32) {
        self.0[18..22].copy_from_slice(&w3.to_be_bytes());
    }

    pub fn wots_tw_hash(layer: u8, tree: u64, keypair: u32, chain: u32, hash: u32) -> Self {
        Self::pack(layer, tree, SL_WOTS_TW_HASH, keypair, chain, hash)
    }
    pub fn wots_tw_prf(layer: u8, tree: u64, keypair: u32, chain: u32) -> Self {
        Self::pack(layer, tree, SL_WOTS_TW_PRF, keypair, chain, 0)
    }
    pub fn wots_tw_pk(layer: u8, tree: u64, keypair: u32) -> Self {
        Self::pack(layer, tree, SL_WOTS_TW_PK, keypair, 0, 0)
    }
    pub fn xmss_tree(layer: u8, tree: u64, tree_height: u32, tree_index: u32) -> Self {
        Self::pack(layer, tree, SL_XMSS_TREE, 0, tree_height, tree_index)
    }
    pub fn fors_tree(
        layer: u8,
        tree: u64,
        keypair: u32,
        tree_height: u32,
        tree_index: u32,
    ) -> Self {
        Self::pack(layer, tree, SL_FORS_TREE, keypair, tree_height, tree_index)
    }
    pub fn fors_roots(layer: u8, tree: u64, keypair: u32) -> Self {
        Self::pack(layer, tree, SL_FORS_ROOTS, keypair, 0, 0)
    }
    pub fn fors_prf(layer: u8, tree: u64, keypair: u32, tree_index: u32) -> Self {
        Self::pack(layer, tree, SL_FORS_PRF, keypair, 0, tree_index)
    }
    pub fn wots_c_hash(height: u8, index: u64, chain: u32, hash: u32) -> Self {
        Self::pack(height, index, SF_WOTS_C_HASH, 0, chain, hash)
    }
    pub fn wots_c_prf(height: u8, index: u64, balanced: bool, depth: u8, chain: u32) -> Self {
        let w1 = ((balanced as u32) << 24) + ((depth as u32) << 16);
        Self::pack(height, index, SF_WOTS_C_PRF, w1, chain, 0)
    }
    pub fn wots_c_pk(height: u8, index: u64) -> Self {
        Self::pack(height, index, SF_WOTS_C_PK, 0, 0, 0)
    }
    pub fn wots_c_grind(height: u8, index: u64) -> Self {
        Self::pack(height, index, SF_WOTS_C_GRIND, 0, 0, 0)
    }
    pub fn fxmss_tree(height: u8, index: u64) -> Self {
        Self::pack(height, index, SF_FXMSS_TREE, 0, 0, 0)
    }
}

/// Hashing context for one public seed.
///
/// Caches the SHA-256 midstate after absorbing `pk_seed` padded to one 64-byte block, so that every
/// tweakable hash on a short input costs a single compression.
#[derive(Clone)]
pub struct Hasher {
    pk_seed: Node,
    midstate: sha256::Midstate,
}

fn truncate(h: sha256::Hash) -> Node {
    let mut out = [0u8; N];
    out.copy_from_slice(&h.as_byte_array()[..N]);
    out
}

impl Hasher {
    pub fn new(pk_seed: &Node) -> Self {
        let mut block = [0u8; 64];
        block[..N].copy_from_slice(pk_seed);
        let mut engine = sha256::Hash::engine();
        engine.input(&block);
        Hasher {
            pk_seed: *pk_seed,
            midstate: engine.midstate(),
        }
    }

    pub fn pk_seed(&self) -> &Node {
        &self.pk_seed
    }

    fn engine(&self) -> sha256::HashEngine {
        sha256::HashEngine::from_midstate(self.midstate, 64)
    }

    /// The tweakable hashes `T_sl`, `T_sf`, `T_k`, `F` and `H`: they differ only in the address
    /// type and the message length.
    pub fn th(&self, adrs: &Adrs, m: &[u8]) -> Node {
        let mut e = self.engine();
        e.input(&adrs.0);
        e.input(m);
        truncate(sha256::Hash::from_engine(e))
    }

    /// `H` on two child nodes.
    pub fn h2(&self, adrs: &Adrs, left: &Node, right: &Node) -> Node {
        let mut e = self.engine();
        e.input(&adrs.0);
        e.input(left);
        e.input(right);
        truncate(sha256::Hash::from_engine(e))
    }

    /// `H_grind`.
    pub fn h_grind(&self, adrs: &Adrs, digest: &[u8; 32], counter: u16) -> Node {
        let mut e = self.engine();
        e.input(&adrs.0[..10]);
        e.input(digest);
        e.input(&[0u8; 8]);
        e.input(&counter.to_be_bytes());
        truncate(sha256::Hash::from_engine(e))
    }

    /// `PRF`.
    pub fn prf(&self, sk_seed: &Node, adrs: &Adrs) -> Node {
        self.th(adrs, sk_seed)
    }
}

/// `H_msg_sl`. `parts` are concatenated to form the message `M`.
pub fn h_msg_sl(r: &Node, pk_seed: &Node, sl_root: &Node, parts: &[&[u8]]) -> [u8; 32] {
    let mut e = sha256::Hash::engine();
    e.input(r);
    e.input(pk_seed);
    e.input(sl_root);
    for p in parts {
        e.input(p);
    }
    let inner = sha256::Hash::from_engine(e);
    let mut e = sha256::Hash::engine();
    e.input(r);
    e.input(pk_seed);
    e.input(inner.as_byte_array());
    e.input(&[0u8; 4]);
    sha256::Hash::from_engine(e).to_byte_array()
}

fn leaf_bytes(leaf_height: u8, leaf_index: u64) -> [u8; 9] {
    let mut leaf = [0u8; 9];
    leaf[0] = leaf_height;
    leaf[1..].copy_from_slice(&leaf_index.to_be_bytes());
    leaf
}

/// `H_msg_sf`. `parts` are concatenated to form the message `M`.
pub fn h_msg_sf(
    r: &Node,
    pk_seed: &Node,
    sf_root: &Node,
    leaf_height: u8,
    leaf_index: u64,
    parts: &[&[u8]],
) -> [u8; 32] {
    let leaf = leaf_bytes(leaf_height, leaf_index);
    let mut e = sha256::Hash::engine();
    e.input(r);
    e.input(pk_seed);
    e.input(sf_root);
    e.input(&leaf);
    for p in parts {
        e.input(p);
    }
    let inner = sha256::Hash::from_engine(e);
    let mut e = sha256::Hash::engine();
    e.input(r);
    e.input(pk_seed);
    e.input(inner.as_byte_array());
    e.input(&leaf);
    sha256::Hash::from_engine(e).to_byte_array()
}

/// HMAC-SHA256 with a key that is already padded to exactly one block.
fn hmac_sha256(padded_key: &[u8; 64], parts: &[&[u8]]) -> [u8; 32] {
    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5cu8; 64];
    for i in 0..64 {
        ipad[i] ^= padded_key[i];
        opad[i] ^= padded_key[i];
    }
    let mut e = sha256::Hash::engine();
    e.input(&ipad);
    for p in parts {
        e.input(p);
    }
    let inner = sha256::Hash::from_engine(e);
    let mut e = sha256::Hash::engine();
    e.input(&opad);
    e.input(inner.as_byte_array());
    let out = sha256::Hash::from_engine(e).to_byte_array();
    // Best-effort scrubbing of key-derived material.
    ipad.fill(0);
    opad.fill(0);
    core::hint::black_box((&ipad, &opad));
    out
}

/// `PRF_msg_sl`. `parts` are concatenated to form the message `M`.
pub fn prf_msg_sl(sk_prf: &Node, opt_rand: &Node, parts: &[&[u8]]) -> Node {
    let mut key = [0u8; 64];
    key[..N].copy_from_slice(sk_prf);
    let mut all: alloc::vec::Vec<&[u8]> = alloc::vec::Vec::with_capacity(parts.len() + 1);
    all.push(opt_rand);
    all.extend_from_slice(parts);
    let out = hmac_sha256(&key, &all);
    key.fill(0);
    core::hint::black_box(&key);
    let mut r = [0u8; N];
    r.copy_from_slice(&out[..N]);
    r
}

/// `PRF_msg_sf`. `parts` are concatenated to form the message `M`.
pub fn prf_msg_sf(
    sk_prf: &Node,
    pk_seed: &Node,
    leaf_height: u8,
    leaf_index: u64,
    parts: &[&[u8]],
) -> Node {
    let mut key = [0xFFu8; 64];
    key[..N].copy_from_slice(sk_prf);
    let leaf = leaf_bytes(leaf_height, leaf_index);
    let mut all: alloc::vec::Vec<&[u8]> = alloc::vec::Vec::with_capacity(parts.len() + 2);
    all.push(pk_seed);
    all.push(&leaf);
    all.extend_from_slice(parts);
    let out = hmac_sha256(&key, &all);
    key.fill(0);
    core::hint::black_box(&key);
    let mut r = [0u8; N];
    r.copy_from_slice(&out[..N]);
    r
}

/// Decomposes `x` into `out.len()` groups of `b` bits, each parsed as a big-endian integer.
/// Missing trailing input bits are treated as zero. Requires `b <= 24`.
pub fn base_2b(x: &[u8], b: u32, out: &mut [u32]) {
    debug_assert!(b <= 24);
    let mut j = 0usize;
    let mut bits = 0u32;
    let mut total = 0u64;
    for o in out.iter_mut() {
        while bits < b {
            total = (total << 8) + u64::from(x.get(j).copied().unwrap_or(0));
            j += 1;
            bits += 8;
        }
        bits -= b;
        *o = (total >> bits) as u32;
        total &= (1u64 << bits) - 1;
    }
}

/// Computes a Merkle root and the authentication path of `leaf_index` from a full leaf layer.
///
/// `combine(parent_height, parent_index, left, right)` hashes two children into their parent, where
/// leaves are at height 0. `leaves.len()` must be a power of two.
pub fn merkle_root_and_path(
    mut layer: alloc::vec::Vec<Node>,
    leaf_index: usize,
    mut combine: impl FnMut(u32, u32, &Node, &Node) -> Node,
) -> (Node, alloc::vec::Vec<Node>) {
    debug_assert!(layer.len().is_power_of_two());
    let mut path = alloc::vec::Vec::new();
    let mut idx = leaf_index;
    let mut height = 0u32;
    while layer.len() > 1 {
        path.push(layer[idx ^ 1]);
        height += 1;
        let next: alloc::vec::Vec<Node> = layer
            .chunks_exact(2)
            .enumerate()
            .map(|(i, pair)| combine(height, i as u32, &pair[0], &pair[1]))
            .collect();
        layer = next;
        idx >>= 1;
    }
    (layer[0], path)
}
