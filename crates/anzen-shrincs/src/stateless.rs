#![allow(missing_docs)]
//! The stateless component: SLH-DSA (FIPS-205 algorithms) under the non-standard SHRINCS
//! parameter set, built from WOTS-TW, XMSS, a hypertree and FORS.

use alloc::vec::Vec;

use crate::hash::{self, base_2b, merkle_root_and_path, Adrs, Hasher, Node, N};
use crate::wots::{self, WOTS_TW_CHAINS_SIZE};

pub const SPHX_LAYER_COUNT: usize = 5;
pub const SPHX_XMSS_HEIGHT: u32 = 9;
pub const SPHX_FORS_HEIGHT: u32 = 13;
pub const SPHX_FORS_COUNT: usize = 10;

pub const SPHX_XMSS_SIGNATURE_SIZE: usize = WOTS_TW_CHAINS_SIZE + N * SPHX_XMSS_HEIGHT as usize;
pub const HYPERTREE_SIGNATURE_SIZE: usize = SPHX_LAYER_COUNT * SPHX_XMSS_SIGNATURE_SIZE;
pub const FORS_DIGEST_SIZE: usize = 17;
pub const FORS_SIGNATURE_SIZE: usize = N * SPHX_FORS_COUNT * (SPHX_FORS_HEIGHT as usize + 1);
pub const SPHX_TREE_INDEX_BITS: u32 = SPHX_XMSS_HEIGHT * (SPHX_LAYER_COUNT as u32 - 1);
pub const SPHX_DIGEST_TREE_INDEX_SIZE: usize = 5;
pub const SPHX_DIGEST_LEAF_INDEX_SIZE: usize = 2;
pub const SPHX_SIGNATURE_SIZE: usize = N + FORS_SIGNATURE_SIZE + HYPERTREE_SIGNATURE_SIZE;

const XMSS_LEAVES: usize = 1 << SPHX_XMSS_HEIGHT;
const FORS_LEAVES: usize = 1 << SPHX_FORS_HEIGHT;

/// All WOTS-TW public keys of one XMSS tree, i.e. its leaf layer.
fn xmss_leaves(h: &Hasher, sk_seed: &Node, layer: u8, tree: u64) -> Vec<Node> {
    (0..XMSS_LEAVES as u32)
        .map(|i| wots::wots_tw_pubkey_gen(h, sk_seed, layer, tree, i))
        .collect()
}

/// The root of the XMSS tree at (`layer`, `tree`): `xmss_node` at the full tree height.
pub fn xmss_root(h: &Hasher, sk_seed: &Node, layer: u8, tree: u64) -> Node {
    let leaves = xmss_leaves(h, sk_seed, layer, tree);
    merkle_root_and_path(leaves, 0, |height, index, l, r| {
        h.h2(&Adrs::xmss_tree(layer, tree, height, index), l, r)
    })
    .0
}

/// `xmss_sign`: appends an XMSS signature on `message` to `out` and returns the tree root.
fn xmss_sign(
    h: &Hasher,
    message: &Node,
    sk_seed: &Node,
    keypair: u32,
    layer: u8,
    tree: u64,
    out: &mut Vec<u8>,
) -> Node {
    wots::wots_tw_sign(h, message, sk_seed, layer, tree, keypair, out);
    let leaves = xmss_leaves(h, sk_seed, layer, tree);
    let (root, path) = merkle_root_and_path(leaves, keypair as usize, |height, index, l, r| {
        h.h2(&Adrs::xmss_tree(layer, tree, height, index), l, r)
    });
    for node in &path {
        out.extend_from_slice(node);
    }
    root
}

/// `xmss_pubkey_from_sig`. `signature` must be `SPHX_XMSS_SIGNATURE_SIZE` bytes.
fn xmss_pubkey_from_sig(
    h: &Hasher,
    keypair: u32,
    signature: &[u8],
    message: &Node,
    layer: u8,
    tree: u64,
) -> Node {
    let (wots_sig, auth) = signature.split_at(WOTS_TW_CHAINS_SIZE);
    let mut node = wots::wots_tw_pubkey_from_sig(h, wots_sig, message, layer, tree, keypair);
    for k in 0..SPHX_XMSS_HEIGHT {
        let parent = Adrs::xmss_tree(layer, tree, k + 1, keypair >> (k + 1));
        let mut sibling = [0u8; N];
        sibling.copy_from_slice(&auth[k as usize * N..(k as usize + 1) * N]);
        node = if (keypair >> k) % 2 == 1 {
            h.h2(&parent, &sibling, &node)
        } else {
            h.h2(&parent, &node, &sibling)
        };
    }
    node
}

/// `hypertree_sign`.
fn hypertree_sign(
    h: &Hasher,
    message: &Node,
    sk_seed: &Node,
    mut tree_index: u64,
    mut leaf_index: u32,
    out: &mut Vec<u8>,
) {
    let mut message = *message;
    for layer in 0..SPHX_LAYER_COUNT as u8 {
        message = xmss_sign(h, &message, sk_seed, leaf_index, layer, tree_index, out);
        leaf_index = (tree_index % XMSS_LEAVES as u64) as u32;
        tree_index >>= SPHX_XMSS_HEIGHT;
    }
}

/// `hypertree_verify`.
fn hypertree_verify(
    h: &Hasher,
    message: &Node,
    signature: &[u8],
    mut tree_index: u64,
    mut leaf_index: u32,
    sl_root: &Node,
) -> bool {
    let mut message = *message;
    for (layer, layer_sig) in signature.chunks_exact(SPHX_XMSS_SIGNATURE_SIZE).enumerate() {
        message = xmss_pubkey_from_sig(h, leaf_index, layer_sig, &message, layer as u8, tree_index);
        leaf_index = (tree_index % XMSS_LEAVES as u64) as u32;
        tree_index >>= SPHX_XMSS_HEIGHT;
    }
    message == *sl_root
}

/// `fors_sign`: appends a FORS signature to `out` and returns the FORS public key.
fn fors_sign(
    h: &Hasher,
    message_digest: &[u8; FORS_DIGEST_SIZE],
    sk_seed: &Node,
    layer: u8,
    tree: u64,
    keypair: u32,
    out: &mut Vec<u8>,
) -> Node {
    let mut index_set = [0u32; SPHX_FORS_COUNT];
    base_2b(message_digest, SPHX_FORS_HEIGHT, &mut index_set);
    let mut roots = [0u8; SPHX_FORS_COUNT * N];
    for (i, index) in index_set.iter().enumerate() {
        let base = (i * FORS_LEAVES) as u32;
        let tree_index = base + index;
        let preimage = h.prf(sk_seed, &Adrs::fors_prf(layer, tree, keypair, tree_index));
        out.extend_from_slice(&preimage);
        let leaves: Vec<Node> = (0..FORS_LEAVES as u32)
            .map(|j| {
                let sk = h.prf(sk_seed, &Adrs::fors_prf(layer, tree, keypair, base + j));
                h.th(&Adrs::fors_tree(layer, tree, keypair, 0, base + j), &sk)
            })
            .collect();
        // Node indexes are global across the FORS trees: the nodes of tree `i` at height `j`
        // start at index `i * 2**(FORS_HEIGHT - j)`.
        let (root, path) = merkle_root_and_path(leaves, *index as usize, |height, idx, l, r| {
            let offset = base >> height;
            h.h2(
                &Adrs::fors_tree(layer, tree, keypair, height, offset + idx),
                l,
                r,
            )
        });
        for node in &path {
            out.extend_from_slice(node);
        }
        roots[i * N..(i + 1) * N].copy_from_slice(&root);
    }
    h.th(&Adrs::fors_roots(layer, tree, keypair), &roots)
}

/// `fors_pubkey_from_sig`. `signature` must be `FORS_SIGNATURE_SIZE` bytes.
fn fors_pubkey_from_sig(
    h: &Hasher,
    signature: &[u8],
    message_digest: &[u8; FORS_DIGEST_SIZE],
    layer: u8,
    tree: u64,
    keypair: u32,
) -> Node {
    let mut index_set = [0u32; SPHX_FORS_COUNT];
    base_2b(message_digest, SPHX_FORS_HEIGHT, &mut index_set);
    let mut roots = [0u8; SPHX_FORS_COUNT * N];
    let tree_sig_size = N * (SPHX_FORS_HEIGHT as usize + 1);
    for (i, index) in index_set.iter().enumerate() {
        let sig = &signature[i * tree_sig_size..(i + 1) * tree_sig_size];
        let tree_index = (i * FORS_LEAVES) as u32 + index;
        let mut node = h.th(
            &Adrs::fors_tree(layer, tree, keypair, 0, tree_index),
            &sig[..N],
        );
        for j in 0..SPHX_FORS_HEIGHT {
            let parent = Adrs::fors_tree(layer, tree, keypair, j + 1, tree_index >> (j + 1));
            let mut sibling = [0u8; N];
            sibling.copy_from_slice(&sig[N * (j as usize + 1)..N * (j as usize + 2)]);
            node = if (tree_index >> j) % 2 == 1 {
                h.h2(&parent, &sibling, &node)
            } else {
                h.h2(&parent, &node, &sibling)
            };
        }
        roots[i * N..(i + 1) * N].copy_from_slice(&node);
    }
    h.th(&Adrs::fors_roots(layer, tree, keypair), &roots)
}

/// `slh_dsa_digest_message`.
fn digest_message(
    r: &Node,
    pk_seed: &Node,
    sl_root: &Node,
    parts: &[&[u8]],
) -> ([u8; FORS_DIGEST_SIZE], u64, u32) {
    let digest = hash::h_msg_sl(r, pk_seed, sl_root, parts);
    let mut fors_digest = [0u8; FORS_DIGEST_SIZE];
    fors_digest.copy_from_slice(&digest[..FORS_DIGEST_SIZE]);
    let mut tree_bytes = [0u8; 8];
    tree_bytes[8 - SPHX_DIGEST_TREE_INDEX_SIZE..]
        .copy_from_slice(&digest[FORS_DIGEST_SIZE..FORS_DIGEST_SIZE + SPHX_DIGEST_TREE_INDEX_SIZE]);
    let tree_index = u64::from_be_bytes(tree_bytes) % (1u64 << SPHX_TREE_INDEX_BITS);
    let off = FORS_DIGEST_SIZE + SPHX_DIGEST_TREE_INDEX_SIZE;
    let leaf_index =
        u32::from(u16::from_be_bytes([digest[off], digest[off + 1]])) % XMSS_LEAVES as u32;
    (fors_digest, tree_index, leaf_index)
}

/// `slh_dsa_sign`. `message_parts` are concatenated to form the message. Appends
/// `SPHX_SIGNATURE_SIZE` bytes to `out`.
#[allow(clippy::too_many_arguments)]
pub fn slh_dsa_sign(
    h: &Hasher,
    message_parts: &[&[u8]],
    ctx: &[u8],
    sk_seed: &Node,
    sk_prf: &Node,
    sl_root: &Node,
    opt_rand: Option<&Node>,
    out: &mut Vec<u8>,
) {
    debug_assert!(ctx.len() <= 255);
    let prefix = [0u8, ctx.len() as u8];
    let mut parts: Vec<&[u8]> = Vec::with_capacity(message_parts.len() + 2);
    parts.push(&prefix);
    parts.push(ctx);
    parts.extend_from_slice(message_parts);

    let opt_rand = opt_rand.unwrap_or(h.pk_seed());
    let r = hash::prf_msg_sl(sk_prf, opt_rand, &parts);
    let (fors_digest, tree_index, leaf_index) = digest_message(&r, h.pk_seed(), sl_root, &parts);
    out.extend_from_slice(&r);
    let fors_pubkey = fors_sign(h, &fors_digest, sk_seed, 0, tree_index, leaf_index, out);
    hypertree_sign(h, &fors_pubkey, sk_seed, tree_index, leaf_index, out);
}

/// `slh_dsa_verify`. `message_parts` are concatenated to form the message.
pub fn slh_dsa_verify(
    h: &Hasher,
    message_parts: &[&[u8]],
    signature: &[u8],
    ctx: &[u8],
    sl_root: &Node,
) -> bool {
    if signature.len() != SPHX_SIGNATURE_SIZE || ctx.len() > 255 {
        return false;
    }
    let prefix = [0u8, ctx.len() as u8];
    let mut parts: Vec<&[u8]> = Vec::with_capacity(message_parts.len() + 2);
    parts.push(&prefix);
    parts.push(ctx);
    parts.extend_from_slice(message_parts);

    let mut r = [0u8; N];
    r.copy_from_slice(&signature[..N]);
    let fors_signature = &signature[N..N + FORS_SIGNATURE_SIZE];
    let hypertree_signature = &signature[N + FORS_SIGNATURE_SIZE..];
    let (fors_digest, tree_index, leaf_index) = digest_message(&r, h.pk_seed(), sl_root, &parts);
    let fors_pubkey =
        fors_pubkey_from_sig(h, fors_signature, &fors_digest, 0, tree_index, leaf_index);
    hypertree_verify(
        h,
        &fors_pubkey,
        hypertree_signature,
        tree_index,
        leaf_index,
        sl_root,
    )
}
