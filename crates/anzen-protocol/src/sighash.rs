//! BIP341 signature messages for key and script paths.
//!
//! Anzen signs every input over all inputs, their amounts and scripts, and all outputs. Taproot
//! signatures say so with `SIGHASH_DEFAULT`. SHRINCS signatures must name a hash type, so they use
//! `SIGHASH_ALL`, which signs the same data. No other hash type is representable here.

use crate::{
    Error, Result,
    crypto::{Crypto, TAPSIGHASH_TAG, tagged_hash},
    script::{SHRINCS_KEY_TYPE, SHRINCS_SIGHASH_TYPE},
    tx::{Transaction, TxOut, VERSION, write_compact_size, write_output},
};
use alloc::vec::Vec;

/// How one input is signed for: which message its signatures cover.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SigningPath {
    /// The Taproot key path.
    Key,
    /// A tapscript leaf, by its hash, signed by a secp256k1 key.
    Leaf([u8; 32]),
    /// A P2MR post-quantum leaf, by its hash, signed by a SHRINCS key.
    ShrincsLeaf([u8; 32]),
}

/// Precomputed per-transaction digests shared by every input's message.
pub struct SighashCache {
    prevouts: [u8; 32],
    amounts: [u8; 32],
    script_pubkeys: [u8; 32],
    sequences: [u8; 32],
    outputs: [u8; 32],
    lock_time: u32,
}

impl SighashCache {
    pub fn new<C: Crypto + ?Sized>(
        crypto: &mut C,
        transaction: &Transaction,
        prevouts: &[TxOut],
    ) -> Result<Self> {
        if prevouts.len() != transaction.input.len() {
            return Err(Error::PrevoutCountMismatch);
        }
        let mut buffer = Vec::new();
        for input in &transaction.input {
            buffer.extend_from_slice(&input.previous_output.txid.0);
            buffer.extend_from_slice(&input.previous_output.vout.to_le_bytes());
        }
        let prevout_hash = crypto.sha256(&[&buffer]);

        buffer.clear();
        for prevout in prevouts {
            buffer.extend_from_slice(&prevout.value.to_le_bytes());
        }
        let amounts = crypto.sha256(&[&buffer]);

        buffer.clear();
        for prevout in prevouts {
            write_compact_size(&mut buffer, prevout.script_pubkey.len() as u64);
            buffer.extend_from_slice(&prevout.script_pubkey);
        }
        let script_pubkeys = crypto.sha256(&[&buffer]);

        buffer.clear();
        for input in &transaction.input {
            buffer.extend_from_slice(&input.sequence.to_le_bytes());
        }
        let sequences = crypto.sha256(&[&buffer]);

        buffer.clear();
        for output in &transaction.output {
            write_output(&mut buffer, output);
        }
        let outputs = crypto.sha256(&[&buffer]);

        Ok(Self {
            prevouts: prevout_hash,
            amounts,
            script_pubkeys,
            sequences,
            outputs,
            lock_time: transaction.lock_time,
        })
    }

    /// The message the key path signs at `input_index`: the vault's joint MuSig2 signature.
    pub fn key_path<C: Crypto + ?Sized>(&self, crypto: &mut C, input_index: usize) -> [u8; 32] {
        let mut message = self.common(0, 0);
        message.extend_from_slice(&(input_index as u32).to_le_bytes());
        tagged_hash(crypto, &TAPSIGHASH_TAG, &[&message])
    }

    /// The message a key signs to satisfy `leaf_hash` at `input_index`.
    pub fn script_path<C: Crypto + ?Sized>(
        &self,
        crypto: &mut C,
        input_index: usize,
        leaf_hash: &[u8; 32],
    ) -> [u8; 32] {
        self.leaf(crypto, input_index, leaf_hash, 0, 0)
    }

    /// The message a SHRINCS key signs to satisfy the post-quantum leaf `leaf_hash` at
    /// `input_index`: the tapscript message under `SIGHASH_ALL`, with the key's type as its key
    /// version.
    pub fn shrincs_script_path<C: Crypto + ?Sized>(
        &self,
        crypto: &mut C,
        input_index: usize,
        leaf_hash: &[u8; 32],
    ) -> [u8; 32] {
        self.leaf(
            crypto,
            input_index,
            leaf_hash,
            SHRINCS_SIGHASH_TYPE,
            SHRINCS_KEY_TYPE,
        )
    }

    /// The message signatures for `path` cover at `input_index`.
    pub fn message<C: Crypto + ?Sized>(
        &self,
        crypto: &mut C,
        input_index: usize,
        path: &SigningPath,
    ) -> [u8; 32] {
        match path {
            SigningPath::Key => self.key_path(crypto, input_index),
            SigningPath::Leaf(leaf) => self.script_path(crypto, input_index, leaf),
            SigningPath::ShrincsLeaf(leaf) => self.shrincs_script_path(crypto, input_index, leaf),
        }
    }

    fn leaf<C: Crypto + ?Sized>(
        &self,
        crypto: &mut C,
        input_index: usize,
        leaf_hash: &[u8; 32],
        hash_type: u8,
        key_version: u8,
    ) -> [u8; 32] {
        // ext_flag = 1 (script path), no annex.
        let mut message = self.common(hash_type, 2);
        message.extend_from_slice(&(input_index as u32).to_le_bytes());
        message.extend_from_slice(leaf_hash);
        message.push(key_version);
        message.extend_from_slice(&u32::MAX.to_le_bytes()); // No OP_CODESEPARATOR.
        tagged_hash(crypto, &TAPSIGHASH_TAG, &[&message])
    }

    /// Everything up to the input index, ending with the spend type byte.
    fn common(&self, hash_type: u8, spend_type: u8) -> Vec<u8> {
        let mut message = Vec::with_capacity(210);
        message.push(0); // Sighash epoch.
        message.push(hash_type);
        message.extend_from_slice(&VERSION.to_le_bytes());
        message.extend_from_slice(&self.lock_time.to_le_bytes());
        message.extend_from_slice(&self.prevouts);
        message.extend_from_slice(&self.amounts);
        message.extend_from_slice(&self.script_pubkeys);
        message.extend_from_slice(&self.sequences);
        message.extend_from_slice(&self.outputs);
        message.push(spend_type);
        message
    }
}
