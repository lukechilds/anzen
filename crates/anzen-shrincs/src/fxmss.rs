#![allow(missing_docs)]
//! FXMSS: the flexible (balanced or unbalanced) XMSS tree of WOTS+C leaves used by the stateful
//! path.

use alloc::vec::Vec;

use crate::hash::{Adrs, Hasher, Node, N};
use crate::wots::{self, WOTS_C_SIGNATURE_SIZE};
use crate::FXMSS_HEIGHT;

/// `x >> s`, yielding zero when `s` reaches the integer width (as an unbounded integer would).
fn shr(x: u64, s: u32) -> u64 {
    x.checked_shr(s).unwrap_or(0)
}

/// `fxmss_node`: the node at (`node_index`, `node_height`), computed from scratch.
pub fn fxmss_node(
    h: &Hasher,
    sk_seed: &Node,
    node_index: u64,
    node_height: u8,
    tree_balanced: bool,
    tree_depth: u8,
) -> Node {
    let node_depth = FXMSS_HEIGHT - node_height;
    // Leaves are at the bottom layer or right children on the unbalanced spine.
    if node_depth == tree_depth || (!tree_balanced && node_index == 1) {
        return wots::wots_c_pubkey_gen(
            h,
            sk_seed,
            node_height,
            node_index,
            tree_balanced,
            tree_depth,
        );
    }
    let lchild_index = node_index << 1;
    let child_height = node_height - 1;
    let lchild = fxmss_node(
        h,
        sk_seed,
        lchild_index,
        child_height,
        tree_balanced,
        tree_depth,
    );
    let rchild = fxmss_node(
        h,
        sk_seed,
        lchild_index + 1,
        child_height,
        tree_balanced,
        tree_depth,
    );
    h.h2(&Adrs::fxmss_tree(node_height, node_index), &lchild, &rchild)
}

/// `fxmss_sign`. Appends the WOTS+C signature and authentication path to `out`. Returns `None` if
/// WOTS+C grinding was exhausted.
#[allow(clippy::too_many_arguments)]
pub fn fxmss_sign(
    h: &Hasher,
    message_digest: &[u8; 32],
    sk_seed: &Node,
    leaf_index: u64,
    leaf_height: u8,
    tree_balanced: bool,
    tree_depth: u8,
    out: &mut Vec<u8>,
) -> Option<()> {
    let leaf_depth = FXMSS_HEIGHT - leaf_height;
    debug_assert!(if tree_balanced {
        leaf_depth == tree_depth
    } else {
        leaf_index == 1 || leaf_depth == tree_depth
    });
    wots::wots_c_sign(
        h,
        message_digest,
        sk_seed,
        leaf_height,
        leaf_index,
        tree_balanced,
        tree_depth,
        out,
    )?;
    for level in 0..leaf_depth {
        let sibling_index = shr(leaf_index, level as u32) ^ 1;
        let sibling_height = leaf_height + level;
        let node = fxmss_node(
            h,
            sk_seed,
            sibling_index,
            sibling_height,
            tree_balanced,
            tree_depth,
        );
        out.extend_from_slice(&node);
    }
    Some(())
}

/// `fxmss_pubkey_from_sig`. The caller must have checked that `signature` holds a WOTS+C signature
/// followed by exactly `FXMSS_HEIGHT - leaf_height` nodes, and that `leaf_index` is in range.
pub fn fxmss_pubkey_from_sig(
    h: &Hasher,
    leaf_index: u64,
    leaf_height: u8,
    signature: &[u8],
    message_digest: &[u8; 32],
) -> Option<Node> {
    let leaf_depth = FXMSS_HEIGHT - leaf_height;
    let (wots_sig, auth) = signature.split_at(WOTS_C_SIGNATURE_SIZE);
    debug_assert_eq!(auth.len(), leaf_depth as usize * N);
    let mut node =
        wots::wots_c_pubkey_from_sig(h, wots_sig, message_digest, leaf_height, leaf_index)?;
    for level in 0..leaf_depth {
        let ancestor_index = shr(leaf_index, level as u32);
        let parent = Adrs::fxmss_tree(leaf_height + level + 1, ancestor_index >> 1);
        let mut sibling = [0u8; N];
        sibling.copy_from_slice(&auth[level as usize * N..(level as usize + 1) * N]);
        node = if ancestor_index % 2 == 0 {
            h.h2(&parent, &node, &sibling)
        } else {
            h.h2(&parent, &sibling, &node)
        };
    }
    Some(node)
}
