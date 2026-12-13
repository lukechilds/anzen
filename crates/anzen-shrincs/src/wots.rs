#![allow(missing_docs)]
//! The two Winternitz one-time signature schemes: WOTS-TW (stateless path, checksummed) and
//! WOTS+C (stateful path, constant-sum via grinding).

use alloc::vec::Vec;

use crate::hash::{base_2b, Adrs, Hasher, Node, N};

/// Bits encoded per chain, for both variants.
const CHAIN_BITS: u32 = 4;
/// The last index of a chain, `2**CHAIN_BITS - 1`.
const CHAIN_MAX: u32 = (1 << CHAIN_BITS) - 1;

pub const WOTS_TW_CHAIN_COUNT1: usize = 32;
pub const WOTS_TW_CHAIN_COUNT2: usize = 3;
pub const WOTS_TW_CHAIN_COUNT: usize = WOTS_TW_CHAIN_COUNT1 + WOTS_TW_CHAIN_COUNT2;
pub const WOTS_TW_CHECKSUM_MAX: u32 = WOTS_TW_CHAIN_COUNT1 as u32 * CHAIN_MAX;
pub const WOTS_TW_CHAINS_SIZE: usize = WOTS_TW_CHAIN_COUNT * N;

pub const WOTS_C_CHAIN_COUNT: usize = 32;
pub const WOTS_C_CHAINS_SIZE: usize = WOTS_C_CHAIN_COUNT * N;
pub const WOTS_C_CONSTANT_SUM: u32 = 240;
/// Byte size of a WOTS+C signature: a 2-byte grinding counter plus the chain nodes.
pub const WOTS_C_SIGNATURE_SIZE: usize = 2 + WOTS_C_CHAINS_SIZE;

/// Iterates a hash chain from index `start` to `stop`. `adrs` is the chain's hash address; its
/// hash-index word is overwritten at every step.
fn chain_iter(h: &Hasher, mut node: Node, start: u32, stop: u32, mut adrs: Adrs) -> Node {
    debug_assert!(start <= stop && stop <= CHAIN_MAX);
    for j in start..stop {
        adrs.set_word3(j);
        node = h.th(&adrs, &node);
    }
    node
}

// ---------------------------------------------------------------------------------------------
// WOTS-TW
// ---------------------------------------------------------------------------------------------

/// `wots_tw_message_to_indexes`.
pub fn wots_tw_message_to_indexes(message: &Node) -> [u32; WOTS_TW_CHAIN_COUNT] {
    let mut indexes = [0u32; WOTS_TW_CHAIN_COUNT];
    base_2b(message, CHAIN_BITS, &mut indexes[..WOTS_TW_CHAIN_COUNT1]);
    let sum: u32 = indexes[..WOTS_TW_CHAIN_COUNT1].iter().sum();
    let checksum = WOTS_TW_CHECKSUM_MAX - sum;
    for i in 0..WOTS_TW_CHAIN_COUNT2 {
        indexes[WOTS_TW_CHAIN_COUNT - 1 - i] = (checksum >> (CHAIN_BITS * i as u32)) & CHAIN_MAX;
    }
    indexes
}

/// `wots_tw_pubkey_gen`.
pub fn wots_tw_pubkey_gen(h: &Hasher, sk_seed: &Node, layer: u8, tree: u64, keypair: u32) -> Node {
    let mut tips = [0u8; WOTS_TW_CHAINS_SIZE];
    for i in 0..WOTS_TW_CHAIN_COUNT {
        let sk = h.prf(sk_seed, &Adrs::wots_tw_prf(layer, tree, keypair, i as u32));
        let tip = chain_iter(
            h,
            sk,
            0,
            CHAIN_MAX,
            Adrs::wots_tw_hash(layer, tree, keypair, i as u32, 0),
        );
        tips[i * N..(i + 1) * N].copy_from_slice(&tip);
    }
    h.th(&Adrs::wots_tw_pk(layer, tree, keypair), &tips)
}

/// `wots_tw_sign`. Appends `WOTS_TW_CHAINS_SIZE` bytes to `out`.
pub fn wots_tw_sign(
    h: &Hasher,
    message: &Node,
    sk_seed: &Node,
    layer: u8,
    tree: u64,
    keypair: u32,
    out: &mut Vec<u8>,
) {
    let indexes = wots_tw_message_to_indexes(message);
    for (i, index) in indexes.iter().enumerate() {
        let sk = h.prf(sk_seed, &Adrs::wots_tw_prf(layer, tree, keypair, i as u32));
        let node = chain_iter(
            h,
            sk,
            0,
            *index,
            Adrs::wots_tw_hash(layer, tree, keypair, i as u32, 0),
        );
        out.extend_from_slice(&node);
    }
}

/// `wots_tw_pubkey_from_sig`. `signature` must be `WOTS_TW_CHAINS_SIZE` bytes.
pub fn wots_tw_pubkey_from_sig(
    h: &Hasher,
    signature: &[u8],
    message: &Node,
    layer: u8,
    tree: u64,
    keypair: u32,
) -> Node {
    debug_assert_eq!(signature.len(), WOTS_TW_CHAINS_SIZE);
    let indexes = wots_tw_message_to_indexes(message);
    let mut tips = [0u8; WOTS_TW_CHAINS_SIZE];
    for (i, index) in indexes.iter().enumerate() {
        let mut node = [0u8; N];
        node.copy_from_slice(&signature[i * N..(i + 1) * N]);
        let tip = chain_iter(
            h,
            node,
            *index,
            CHAIN_MAX,
            Adrs::wots_tw_hash(layer, tree, keypair, i as u32, 0),
        );
        tips[i * N..(i + 1) * N].copy_from_slice(&tip);
    }
    h.th(&Adrs::wots_tw_pk(layer, tree, keypair), &tips)
}

// ---------------------------------------------------------------------------------------------
// WOTS+C
// ---------------------------------------------------------------------------------------------

/// `wots_c_map_digest`: the index set for `counter`, or `None` if it is not constant-sum.
pub fn wots_c_map_digest(
    h: &Hasher,
    message_digest: &[u8; 32],
    node_height: u8,
    node_index: u64,
    counter: u16,
) -> Option<[u32; WOTS_C_CHAIN_COUNT]> {
    let hashed = h.h_grind(
        &Adrs::wots_c_grind(node_height, node_index),
        message_digest,
        counter,
    );
    let mut indexes = [0u32; WOTS_C_CHAIN_COUNT];
    base_2b(&hashed, CHAIN_BITS, &mut indexes);
    if indexes.iter().sum::<u32>() == WOTS_C_CONSTANT_SUM {
        Some(indexes)
    } else {
        None
    }
}

/// `wots_c_grind_to_constant_sum`: the lowest valid counter and its index set.
pub fn wots_c_grind_to_constant_sum(
    h: &Hasher,
    message_digest: &[u8; 32],
    node_height: u8,
    node_index: u64,
) -> Option<(u16, [u32; WOTS_C_CHAIN_COUNT])> {
    (0..=u16::MAX).find_map(|counter| {
        wots_c_map_digest(h, message_digest, node_height, node_index, counter)
            .map(|indexes| (counter, indexes))
    })
}

/// `wots_c_pubkey_gen`.
pub fn wots_c_pubkey_gen(
    h: &Hasher,
    sk_seed: &Node,
    node_height: u8,
    node_index: u64,
    tree_balanced: bool,
    tree_depth: u8,
) -> Node {
    let mut tips = [0u8; WOTS_C_CHAINS_SIZE];
    for i in 0..WOTS_C_CHAIN_COUNT {
        let sk = h.prf(
            sk_seed,
            &Adrs::wots_c_prf(node_height, node_index, tree_balanced, tree_depth, i as u32),
        );
        let tip = chain_iter(
            h,
            sk,
            0,
            CHAIN_MAX,
            Adrs::wots_c_hash(node_height, node_index, i as u32, 0),
        );
        tips[i * N..(i + 1) * N].copy_from_slice(&tip);
    }
    h.th(&Adrs::wots_c_pk(node_height, node_index), &tips)
}

/// `wots_c_sign`. Appends `WOTS_C_SIGNATURE_SIZE` bytes to `out`, or returns `None` if grinding
/// was exhausted (practically impossible).
#[allow(clippy::too_many_arguments)]
pub fn wots_c_sign(
    h: &Hasher,
    message_digest: &[u8; 32],
    sk_seed: &Node,
    node_height: u8,
    node_index: u64,
    tree_balanced: bool,
    tree_depth: u8,
    out: &mut Vec<u8>,
) -> Option<()> {
    let (counter, indexes) =
        wots_c_grind_to_constant_sum(h, message_digest, node_height, node_index)?;
    out.extend_from_slice(&counter.to_be_bytes());
    for (i, index) in indexes.iter().enumerate() {
        let sk = h.prf(
            sk_seed,
            &Adrs::wots_c_prf(node_height, node_index, tree_balanced, tree_depth, i as u32),
        );
        let node = chain_iter(
            h,
            sk,
            0,
            *index,
            Adrs::wots_c_hash(node_height, node_index, i as u32, 0),
        );
        out.extend_from_slice(&node);
    }
    Some(())
}

/// `wots_c_pubkey_from_sig`. `signature` must be `WOTS_C_SIGNATURE_SIZE` bytes.
pub fn wots_c_pubkey_from_sig(
    h: &Hasher,
    signature: &[u8],
    message_digest: &[u8; 32],
    node_height: u8,
    node_index: u64,
) -> Option<Node> {
    debug_assert_eq!(signature.len(), WOTS_C_SIGNATURE_SIZE);
    let counter = u16::from_be_bytes([signature[0], signature[1]]);
    let indexes = wots_c_map_digest(h, message_digest, node_height, node_index, counter)?;
    let mut tips = [0u8; WOTS_C_CHAINS_SIZE];
    for (i, index) in indexes.iter().enumerate() {
        let mut node = [0u8; N];
        node.copy_from_slice(&signature[2 + i * N..2 + (i + 1) * N]);
        let tip = chain_iter(
            h,
            node,
            *index,
            CHAIN_MAX,
            Adrs::wots_c_hash(node_height, node_index, i as u32, 0),
        );
        tips[i * N..(i + 1) * N].copy_from_slice(&tip);
    }
    Some(h.th(&Adrs::wots_c_pk(node_height, node_index), &tips))
}
