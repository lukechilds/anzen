//! PSBT tooling for transactions built by `anzen_protocol`.
//!
//! The protocol crate decides every transaction and signature message. PSBTs only carry the
//! descriptor metadata Miniscript needs to finalize witnesses, plus the collected signatures.
//!
//! A SHRINCS vault's inputs spend Pay-to-Merkle-Root outputs, which PSBT and Miniscript do not
//! know. Their PSBTs carry the leaf each input reveals and its SHRINCS signatures in proprietary
//! fields ([`shrincs`]), and this module builds their witnesses itself.

use anyhow::{Context, Result, bail};
use anzen_common::{
    policy::{ControllerPath, ControllerPolicy, SpendPath, VaultPolicy},
    protocol,
};
use anzen_protocol::{
    script::{Scripts, ShrincsKey},
    tx,
    wire::{ShrincsSignature, Signature},
};
use bitcoin::{
    Psbt, Transaction, TxOut,
    hashes::Hash,
    key::{Secp256k1, TapTweak},
    psbt::PsbtSighashType,
    secp256k1::{Keypair, Message, XOnlyPublicKey, schnorr},
    sighash::{Prevouts, SighashCache, TapSighashType},
    taproot::{self, TapLeafHash},
};
use miniscript::psbt::{PsbtExt, PsbtSighashMsg};
use std::collections::BTreeSet;

/// A PSBT for a protocol-built transaction. Each input gets the descriptor of its spend path.
pub fn protocol_psbt(
    transaction: &tx::Transaction,
    prevouts: &[tx::TxOut],
    spends: &[tx::SpendPath],
    vault: &VaultPolicy,
    controller: &ControllerPolicy,
) -> Result<Psbt> {
    let vault_indexes = spends
        .iter()
        .enumerate()
        .filter(|(_, spend)| !spend.is_controller())
        .map(|(index, _)| index)
        .collect::<Vec<_>>();
    let controller_indexes = spends
        .iter()
        .enumerate()
        .filter(|(_, spend)| spend.is_controller())
        .map(|(index, _)| index)
        .collect::<Vec<_>>();
    if let (Some(vault), Some(controller)) = (vault.shrincs(), controller.shrincs()) {
        let scripts = Scripts {
            vault: vault.clone(),
            controller: controller.clone(),
        };
        return shrincs::psbt(transaction, prevouts, spends, &scripts);
    }
    create_policy_psbt(
        protocol::transaction(transaction)?,
        &protocol::prevouts(prevouts),
        &vault_indexes,
        &controller_indexes,
        vault,
        controller,
    )
}

/// Verify another device's signatures through `leaf` and add them to the PSBT.
pub fn attach_signatures(
    psbt: &mut Psbt,
    input_indexes: &[usize],
    signer: XOnlyPublicKey,
    leaf: TapLeafHash,
    signatures: &[Signature],
) -> Result<()> {
    validate_default_sighashes(psbt)?;
    if input_indexes.len() != signatures.len() {
        bail!("signature count does not match the transaction inputs");
    }
    let prevouts = psbt
        .inputs
        .iter()
        .map(|input| {
            input
                .witness_utxo
                .clone()
                .context("PSBT input lacks its witness UTXO")
        })
        .collect::<Result<Vec<TxOut>>>()?;
    let secp = Secp256k1::verification_only();
    let unsigned = psbt.unsigned_tx.clone();
    let mut cache = SighashCache::new(&unsigned);
    for (&index, signature) in input_indexes.iter().zip(signatures) {
        let sighash = cache.taproot_script_spend_signature_hash(
            index,
            &Prevouts::All(&prevouts),
            leaf,
            TapSighashType::Default,
        )?;
        let signature = schnorr::Signature::from_slice(&signature.0)?;
        secp.verify_schnorr(
            &signature,
            &Message::from_digest(sighash.to_byte_array()),
            &signer,
        )
        .with_context(|| format!("invalid signature on input {index}"))?;
        psbt.inputs[index].tap_script_sigs.insert(
            (signer, leaf),
            taproot::Signature {
                signature,
                sighash_type: TapSighashType::Default,
            },
        );
    }
    Ok(())
}

/// Add finished joint signatures through the vault's key path, checking each against its input's
/// key-path message and the vault output key.
pub fn attach_key_path_signatures(
    psbt: &mut Psbt,
    input_indexes: &[usize],
    output_key: XOnlyPublicKey,
    signatures: &[[u8; 64]],
) -> Result<()> {
    validate_default_sighashes(psbt)?;
    if input_indexes.len() != signatures.len() {
        bail!("signature count does not match the transaction inputs");
    }
    let prevouts = psbt
        .inputs
        .iter()
        .map(|input| {
            input
                .witness_utxo
                .clone()
                .context("PSBT input lacks its witness UTXO")
        })
        .collect::<Result<Vec<TxOut>>>()?;
    let secp = Secp256k1::verification_only();
    let unsigned = psbt.unsigned_tx.clone();
    let mut cache = SighashCache::new(&unsigned);
    for (&index, signature) in input_indexes.iter().zip(signatures) {
        let sighash = cache.taproot_key_spend_signature_hash(
            index,
            &Prevouts::All(&prevouts),
            TapSighashType::Default,
        )?;
        let signature = schnorr::Signature::from_slice(signature)?;
        secp.verify_schnorr(
            &signature,
            &Message::from_digest(sighash.to_byte_array()),
            &output_key,
        )
        .with_context(|| format!("invalid joint signature on input {index}"))?;
        psbt.inputs[index].tap_key_sig = Some(taproot::Signature {
            signature,
            sighash_type: TapSighashType::Default,
        });
    }
    Ok(())
}

/// Create a PSBT whose inputs are partitioned between the 2-of-2 vault policy and the fixed
/// 1-of-2 connector policy. Every input must belong to exactly one partition.
pub fn create_policy_psbt(
    transaction: Transaction,
    prevouts: &[TxOut],
    vault_input_indexes: &[usize],
    controller_input_indexes: &[usize],
    vault: &VaultPolicy,
    controller: &ControllerPolicy,
) -> Result<Psbt> {
    if transaction.input.len() != prevouts.len() {
        bail!(
            "transaction has {} inputs but {} previous outputs were provided",
            transaction.input.len(),
            prevouts.len()
        );
    }
    let vault_indexes = vault_input_indexes.iter().copied().collect::<BTreeSet<_>>();
    let controller_indexes = controller_input_indexes
        .iter()
        .copied()
        .collect::<BTreeSet<_>>();
    if vault_indexes.len() != vault_input_indexes.len()
        || controller_indexes.len() != controller_input_indexes.len()
        || !vault_indexes.is_disjoint(&controller_indexes)
        || vault_indexes.len() + controller_indexes.len() != transaction.input.len()
        || vault_indexes
            .iter()
            .chain(&controller_indexes)
            .any(|index| *index >= transaction.input.len())
    {
        bail!("policy PSBT input roles do not form an exact input partition");
    }

    let mut psbt = Psbt::from_unsigned_tx(transaction)?;
    let vault_descriptor = vault.definite_descriptor()?;
    let controller_descriptor = controller.definite_descriptor()?;
    for (index, prevout) in prevouts.iter().enumerate() {
        psbt.inputs[index].witness_utxo = Some(prevout.clone());
        psbt.inputs[index].sighash_type = Some(PsbtSighashType::from(TapSighashType::Default));
        if vault_indexes.contains(&index) {
            psbt.update_input_with_descriptor(index, &vault_descriptor)
                .with_context(|| format!("failed to add vault descriptor to PSBT input {index}"))?;
        } else {
            psbt.update_input_with_descriptor(index, &controller_descriptor)
                .with_context(|| {
                    format!("failed to add controller descriptor to PSBT input {index}")
                })?;
        }
    }
    Ok(psbt)
}

pub fn sign_vault_psbt(
    psbt: &mut Psbt,
    policy: &VaultPolicy,
    path: SpendPath,
    keypair: &Keypair,
) -> Result<()> {
    let indexes = (0..psbt.inputs.len()).collect::<Vec<_>>();
    sign_vault_psbt_inputs(psbt, policy, path, keypair, &indexes)
}

pub fn sign_vault_psbt_inputs(
    psbt: &mut Psbt,
    policy: &VaultPolicy,
    path: SpendPath,
    keypair: &Keypair,
    input_indexes: &[usize],
) -> Result<()> {
    validate_default_sighashes(psbt)?;
    let secp = Secp256k1::new();
    let (signing_pubkey, _) = XOnlyPublicKey::from_keypair(keypair);
    let leaf = policy.leaf(path)?;

    for &index in input_indexes {
        if index >= psbt.inputs.len() {
            bail!("vault signing input index {index} is out of range");
        }
        let origins = psbt.inputs[index]
            .tap_key_origins
            .get(&signing_pubkey)
            .with_context(|| {
                format!("signing key {signing_pubkey} is not in PSBT input {index}")
            })?;
        if !origins.0.contains(&leaf.leaf_hash) {
            bail!("signing key {signing_pubkey} is not authorized by the {path:?} leaf");
        }

        let unsigned_tx = psbt.unsigned_tx.clone();
        let mut cache = SighashCache::new(&unsigned_tx);
        let message = match psbt.sighash_msg(index, &mut cache, Some(leaf.leaf_hash))? {
            PsbtSighashMsg::TapSighash(sighash) => Message::from_digest(sighash.to_byte_array()),
            _ => bail!("vault input {index} did not produce a Taproot sighash"),
        };
        let signature = secp.sign_schnorr_no_aux_rand(&message, keypair);
        psbt.inputs[index].tap_script_sigs.insert(
            (signing_pubkey, leaf.leaf_hash),
            taproot::Signature {
                signature,
                sighash_type: TapSighashType::Default,
            },
        );
    }
    Ok(())
}

/// Sign connector inputs: the phone through the key path with its tweaked key, the signer through
/// its leaf.
pub fn sign_controller_psbt_inputs(
    psbt: &mut Psbt,
    policy: &ControllerPolicy,
    path: ControllerPath,
    keypair: &Keypair,
    input_indexes: &[usize],
) -> Result<()> {
    validate_default_sighashes(psbt)?;
    if shrincs::is_shrincs(psbt) {
        bail!("a SHRINCS vault's connectors are signed with the device's SHRINCS key");
    }
    let secp = Secp256k1::new();
    let (signing_pubkey, _) = XOnlyPublicKey::from_keypair(keypair);
    let signer = ControllerSigner::new(policy, path)?;
    for &index in input_indexes {
        if index >= psbt.inputs.len() {
            bail!("controller signing input index {index} is out of range");
        }
        signer.check_input(psbt, index, signing_pubkey)?;
        let message = controller_message(psbt, index, signer.leaf_hash)?;
        let signature = taproot::Signature {
            signature: match signer.merkle_root {
                Some(root) => secp.sign_schnorr_no_aux_rand(
                    &message,
                    &keypair.tap_tweak(&secp, Some(root)).to_keypair(),
                ),
                None => secp.sign_schnorr_no_aux_rand(&message, keypair),
            },
            sighash_type: TapSighashType::Default,
        };
        match signer.leaf_hash {
            Some(leaf) => {
                psbt.inputs[index]
                    .tap_script_sigs
                    .insert((signing_pubkey, leaf), signature);
            }
            None => psbt.inputs[index].tap_key_sig = Some(signature),
        }
    }
    Ok(())
}

/// What a connector signature commits to on each path. The phone's key path has no leaf and signs
/// under the tweak of the signer's leaf; the signer's leaf is signed untweaked.
struct ControllerSigner {
    path: ControllerPath,
    leaf_hash: Option<TapLeafHash>,
    merkle_root: Option<taproot::TapNodeHash>,
}

impl ControllerSigner {
    fn new(policy: &ControllerPolicy, path: ControllerPath) -> Result<Self> {
        Ok(match path {
            ControllerPath::Phone => Self {
                path,
                leaf_hash: None,
                merkle_root: Some(policy.merkle_root()?),
            },
            ControllerPath::Hww => Self {
                path,
                leaf_hash: Some(policy.leaf(path)?.leaf_hash),
                merkle_root: None,
            },
        })
    }

    /// The key must be the one this path authorizes in the input's descriptor metadata.
    fn check_input(&self, psbt: &Psbt, index: usize, key: XOnlyPublicKey) -> Result<()> {
        let input = &psbt.inputs[index];
        let authorized = match (self.leaf_hash, self.merkle_root) {
            (Some(leaf), _) => input
                .tap_key_origins
                .get(&key)
                .is_some_and(|(leaves, _)| leaves.contains(&leaf)),
            (None, root) => input.tap_internal_key == Some(key) && input.tap_merkle_root == root,
        };
        if !authorized {
            bail!(
                "key {key} is not authorized by the {:?} controller path on PSBT input {index}",
                self.path
            );
        }
        Ok(())
    }

    /// The key a signature on this path verifies against.
    fn verifying_key(&self, key: XOnlyPublicKey) -> XOnlyPublicKey {
        match self.merkle_root {
            Some(root) => key
                .tap_tweak(&Secp256k1::verification_only(), Some(root))
                .0
                .to_x_only_public_key(),
            None => key,
        }
    }
}

fn controller_message(psbt: &Psbt, index: usize, leaf: Option<TapLeafHash>) -> Result<Message> {
    let unsigned_tx = psbt.unsigned_tx.clone();
    let mut cache = SighashCache::new(&unsigned_tx);
    match psbt.sighash_msg(index, &mut cache, leaf)? {
        PsbtSighashMsg::TapSighash(sighash) => Ok(Message::from_digest(sighash.to_byte_array())),
        _ => bail!("controller input {index} did not produce a Taproot sighash"),
    }
}

pub fn verify_vault_psbt_signature(
    psbt: &Psbt,
    policy: &VaultPolicy,
    path: SpendPath,
    signing_pubkey: XOnlyPublicKey,
) -> Result<()> {
    let indexes = (0..psbt.inputs.len()).collect::<Vec<_>>();
    verify_vault_psbt_signatures(psbt, policy, path, signing_pubkey, &indexes)
}

pub fn verify_vault_psbt_signatures(
    psbt: &Psbt,
    policy: &VaultPolicy,
    path: SpendPath,
    signing_pubkey: XOnlyPublicKey,
    input_indexes: &[usize],
) -> Result<()> {
    validate_default_sighashes(psbt)?;
    let secp = Secp256k1::verification_only();
    let leaf = policy.leaf(path)?;
    for &index in input_indexes {
        if index >= psbt.inputs.len() {
            bail!("vault verification input index {index} is out of range");
        }
        let signature = psbt.inputs[index]
            .tap_script_sigs
            .get(&(signing_pubkey, leaf.leaf_hash))
            .with_context(|| {
                format!("PSBT input {index} lacks the expected signature from {signing_pubkey}")
            })?;
        if signature.sighash_type != TapSighashType::Default {
            bail!("PSBT input {index} uses a non-default Taproot sighash");
        }
        let unsigned_tx = psbt.unsigned_tx.clone();
        let mut cache = SighashCache::new(&unsigned_tx);
        let message = match psbt.sighash_msg(index, &mut cache, Some(leaf.leaf_hash))? {
            PsbtSighashMsg::TapSighash(sighash) => Message::from_digest(sighash.to_byte_array()),
            _ => bail!("vault input {index} did not produce a Taproot sighash"),
        };
        secp.verify_schnorr(&signature.signature, &message, &signing_pubkey)
            .with_context(|| format!("invalid vault signature on PSBT input {index}"))?;
    }
    Ok(())
}

pub fn verify_controller_psbt_signatures(
    psbt: &Psbt,
    policy: &ControllerPolicy,
    path: ControllerPath,
    signing_pubkey: XOnlyPublicKey,
    input_indexes: &[usize],
) -> Result<()> {
    validate_default_sighashes(psbt)?;
    let secp = Secp256k1::verification_only();
    let signer = ControllerSigner::new(policy, path)?;
    let verifying_key = signer.verifying_key(signing_pubkey);
    for &index in input_indexes {
        if index >= psbt.inputs.len() {
            bail!("controller verification input index {index} is out of range");
        }
        signer.check_input(psbt, index, signing_pubkey)?;
        let input = &psbt.inputs[index];
        let signature = match signer.leaf_hash {
            Some(leaf) => input.tap_script_sigs.get(&(signing_pubkey, leaf)),
            None => input.tap_key_sig.as_ref(),
        }
        .with_context(|| {
            format!(
                "PSBT input {index} lacks the expected controller signature from {signing_pubkey}"
            )
        })?;
        if signature.sighash_type != TapSighashType::Default {
            bail!("PSBT input {index} uses a non-default Taproot sighash");
        }
        let message = controller_message(psbt, index, signer.leaf_hash)?;
        secp.verify_schnorr(&signature.signature, &message, &verifying_key)
            .with_context(|| format!("invalid controller signature on PSBT input {index}"))?;
    }
    Ok(())
}

/// Every policy signature must commit to the complete transaction. Check the PSBT input field
/// that actually selects the digest, not just the type attached to an existing signature.
/// An omitted field means SIGHASH_DEFAULT under BIP371 and is safe to accept.
pub(crate) fn validate_default_sighashes(psbt: &Psbt) -> Result<()> {
    for (index, input) in psbt.inputs.iter().enumerate() {
        if let Some(sighash_type) = input.sighash_type {
            if sighash_type != PsbtSighashType::from(TapSighashType::Default) {
                bail!("PSBT input {index} must use SIGHASH_DEFAULT");
            }
        }
    }
    Ok(())
}

/// What one device's signatures for the vault inputs both devices sign come to: one finished
/// MuSig2 signature for a Taproot vault's key path, or each device's own SHRINCS signature.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JointSignature {
    Key([u8; 64]),
    Shrincs { phone: Vec<u8>, hww: Vec<u8> },
}

/// Add the finished signatures of the vault inputs both devices sign, checking each against its
/// input's message.
pub fn attach_joint_signatures(
    psbt: &mut Psbt,
    input_indexes: &[usize],
    scripts: &Scripts,
    signatures: &[JointSignature],
) -> Result<()> {
    if input_indexes.len() != signatures.len() {
        bail!("signature count does not match the transaction inputs");
    }
    if shrincs::is_shrincs(psbt) {
        let (phone, hww) = protocol::protocol(scripts.vault.keys.shrincs())?;
        for (&index, signature) in input_indexes.iter().zip(signatures) {
            let JointSignature::Shrincs {
                phone: phone_signature,
                hww: hww_signature,
            } = signature
            else {
                bail!("a SHRINCS vault input needs both devices' SHRINCS signatures");
            };
            shrincs::attach(psbt, index, phone, phone_signature)?;
            shrincs::attach(psbt, index, hww, hww_signature)?;
        }
        return Ok(());
    }
    let keys = signatures
        .iter()
        .map(|signature| match signature {
            JointSignature::Key(signature) => Ok(*signature),
            JointSignature::Shrincs { .. } => {
                bail!("a Taproot vault input needs a joint signature")
            }
        })
        .collect::<Result<Vec<_>>>()?;
    attach_key_path_signatures(
        psbt,
        input_indexes,
        XOnlyPublicKey::from_slice(&scripts.vault.output.output_key)?,
        &keys,
    )
}

/// Verify the signer's own signatures for the inputs it spends alone through `path`, and add
/// them to the PSBT.
pub fn attach_signer_signatures(
    psbt: &mut Psbt,
    input_indexes: &[usize],
    scripts: &Scripts,
    path: tx::SpendPath,
    schnorr: &[Signature],
    shrincs_signatures: &[ShrincsSignature],
) -> Result<()> {
    if shrincs::is_shrincs(psbt) {
        if !schnorr.is_empty() || input_indexes.len() != shrincs_signatures.len() {
            bail!("signature count does not match the transaction inputs");
        }
        let hww = protocol::protocol(scripts.vault.keys.hww.shrincs())?;
        for (&index, signature) in input_indexes.iter().zip(shrincs_signatures) {
            shrincs::attach(psbt, index, hww, &signature.0)?;
        }
        return Ok(());
    }
    if !shrincs_signatures.is_empty() {
        bail!("a Taproot vault's approval carries no SHRINCS signatures");
    }
    let anzen_protocol::sighash::SigningPath::Leaf(leaf) = scripts.signing_path(path) else {
        bail!("the signer spends alone only through its own leaf");
    };
    attach_signatures(
        psbt,
        input_indexes,
        protocol::bitcoin_key(*protocol::protocol(scripts.vault.keys.hww.secp())?)?,
        TapLeafHash::from_byte_array(leaf),
        schnorr,
    )
}

/// Check that these inputs carry everything their witnesses need.
pub fn check_inputs_finalize(psbt: &Psbt, input_indexes: &[usize]) -> Result<()> {
    if shrincs::is_shrincs(psbt) {
        for &index in input_indexes {
            shrincs::witness(psbt, index)
                .with_context(|| format!("policy input {index} cannot finalize"))?;
        }
        return Ok(());
    }
    let secp = Secp256k1::verification_only();
    let mut trial = psbt.clone();
    for &input in input_indexes {
        trial
            .finalize_inp_mut(&secp, input)
            .map_err(|error| anyhow::anyhow!("policy input {input} cannot finalize: {error:?}"))?;
    }
    Ok(())
}

pub fn finalize_vault_psbt(mut psbt: Psbt) -> Result<Transaction> {
    validate_default_sighashes(&psbt)?;
    if shrincs::is_shrincs(&psbt) {
        return shrincs::finalize(&psbt);
    }
    let secp = Secp256k1::verification_only();
    psbt.finalize_mut(&secp)
        .map_err(|errors| anyhow::anyhow!("unable to finalize vault PSBT: {errors:?}"))?;
    psbt.extract(&secp)
        .context("unable to extract finalized vault transaction")
}

/// Pay-to-Merkle-Root inputs in a PSBT: the leaf each input reveals and its SHRINCS signatures,
/// in proprietary fields, and the witness they make.
pub mod shrincs {
    use super::*;
    use anzen_common::{protocol::SoftwareCrypto, shrincs::ShrincsSigner};
    use anzen_protocol::{
        script::{PQC_LEAF_VERSION, SHRINCS_KEY_TYPE, SHRINCS_SIGHASH_TYPE, leaf_hash},
        sighash::SighashCache,
    };
    use bitcoin::{Witness, psbt::raw::ProprietaryKey};

    const PREFIX: &[u8] = b"anzen";
    const LEAF_SCRIPT: u8 = 0;
    const CONTROL_BLOCK: u8 = 1;
    /// Keyed by the 48-byte public key that made the signature.
    const SIGNATURE: u8 = 2;

    fn field(subtype: u8, key: &[u8]) -> ProprietaryKey {
        ProprietaryKey {
            prefix: PREFIX.to_vec(),
            subtype,
            key: key.to_vec(),
        }
    }

    /// Whether this PSBT spends a SHRINCS vault's outputs. A transaction never mixes them with
    /// any other kind of input.
    pub fn is_shrincs(psbt: &Psbt) -> bool {
        psbt.inputs
            .iter()
            .any(|input| input.proprietary.contains_key(&field(LEAF_SCRIPT, &[])))
    }

    /// A PSBT for a protocol-built transaction of a SHRINCS vault: every input with the leaf its
    /// spend path reveals.
    pub fn psbt(
        transaction: &tx::Transaction,
        prevouts: &[tx::TxOut],
        spends: &[tx::SpendPath],
        scripts: &Scripts,
    ) -> Result<Psbt> {
        if transaction.input.len() != prevouts.len() || prevouts.len() != spends.len() {
            bail!("transaction inputs, previous outputs and spend paths do not match");
        }
        let mut psbt = Psbt::from_unsigned_tx(protocol::transaction(transaction)?)?;
        for (index, (prevout, path)) in protocol::prevouts(prevouts).iter().zip(spends).enumerate()
        {
            let expected = if path.is_controller() {
                &scripts.controller.script_pubkey
            } else {
                &scripts.vault.script_pubkey
            };
            if prevout.script_pubkey.as_bytes() != expected.as_slice() {
                bail!("PSBT input {index} does not spend this vault's script");
            }
            let leaf = scripts
                .merkle_leaf(*path)
                .context("a SHRINCS vault spends every input through a leaf")?;
            let input = &mut psbt.inputs[index];
            input.witness_utxo = Some(prevout.clone());
            input
                .proprietary
                .insert(field(LEAF_SCRIPT, &[]), leaf.script.clone());
            input
                .proprietary
                .insert(field(CONTROL_BLOCK, &[]), leaf.control_block.clone());
        }
        Ok(psbt)
    }

    fn leaf(psbt: &Psbt, index: usize) -> Result<(&[u8], &[u8])> {
        let input = psbt
            .inputs
            .get(index)
            .with_context(|| format!("input index {index} is out of range"))?;
        let script = input
            .proprietary
            .get(&field(LEAF_SCRIPT, &[]))
            .with_context(|| format!("PSBT input {index} lacks its leaf script"))?;
        let control_block = input
            .proprietary
            .get(&field(CONTROL_BLOCK, &[]))
            .with_context(|| format!("PSBT input {index} lacks its control block"))?;
        Ok((script, control_block))
    }

    /// The SHRINCS keys a leaf checks signatures against, in script order. Anzen's leaves hold
    /// only direct pushes and single-byte opcodes.
    fn keys(script: &[u8]) -> Result<Vec<ShrincsKey>> {
        let mut keys = Vec::new();
        let mut position = 0;
        while position < script.len() {
            let opcode = usize::from(script[position]);
            position += 1;
            if (1..=75).contains(&opcode) {
                let push = script
                    .get(position..position + opcode)
                    .context("leaf script ends inside a push")?;
                if let [SHRINCS_KEY_TYPE, key @ ..] = push
                    && let Ok(key) = <[u8; 48]>::try_from(key)
                {
                    keys.push(ShrincsKey(key));
                }
                position += opcode;
            }
        }
        if keys.is_empty() {
            bail!("leaf script checks no SHRINCS key");
        }
        Ok(keys)
    }

    /// The message SHRINCS signatures cover at this input, by the protocol's own sighash code:
    /// `rust-bitcoin` cannot compute it, because the key version is not Taproot's.
    fn message(psbt: &Psbt, index: usize) -> Result<[u8; 32]> {
        let (script, _) = leaf(psbt, index)?;
        let unsigned = &psbt.unsigned_tx;
        let transaction = tx::Transaction {
            input: unsigned
                .input
                .iter()
                .map(|input| tx::TxIn {
                    previous_output: protocol::outpoint(input.previous_output),
                    sequence: input.sequence.0,
                })
                .collect(),
            output: unsigned
                .output
                .iter()
                .map(|output| tx::TxOut {
                    value: output.value.to_sat(),
                    script_pubkey: output.script_pubkey.to_bytes(),
                })
                .collect(),
            lock_time: unsigned.lock_time.to_consensus_u32(),
        };
        let mut crypto = SoftwareCrypto::new();
        if protocol::txid(transaction.txid(&mut crypto)) != unsigned.compute_txid() {
            bail!("PSBT is not a protocol transaction");
        }
        let prevouts = psbt
            .inputs
            .iter()
            .map(|input| {
                let prevout = input
                    .witness_utxo
                    .as_ref()
                    .context("PSBT input lacks its witness UTXO")?;
                Ok(tx::TxOut {
                    value: prevout.value.to_sat(),
                    script_pubkey: prevout.script_pubkey.to_bytes(),
                })
            })
            .collect::<Result<Vec<_>>>()?;
        let cache = protocol::protocol(SighashCache::new(&mut crypto, &transaction, &prevouts))?;
        let leaf = leaf_hash(&mut crypto, PQC_LEAF_VERSION, script);
        Ok(cache.shrincs_script_path(&mut crypto, index, &leaf))
    }

    /// Verify `signature` by `key` on this input and add it to the PSBT.
    pub fn attach(psbt: &mut Psbt, index: usize, key: &ShrincsKey, signature: &[u8]) -> Result<()> {
        let (script, _) = leaf(psbt, index)?;
        if !keys(script)?.contains(key) {
            bail!("SHRINCS key is not authorized by the leaf of PSBT input {index}");
        }
        anzen_common::shrincs::verify(key, &message(psbt, index)?, signature)
            .with_context(|| format!("invalid signature on input {index}"))?;
        psbt.inputs[index]
            .proprietary
            .insert(field(SIGNATURE, &key.0), signature.to_vec());
        Ok(())
    }

    /// Sign these inputs with the device's SHRINCS key, which their leaves must authorize.
    pub fn sign(psbt: &mut Psbt, signer: &ShrincsSigner, input_indexes: &[usize]) -> Result<()> {
        let key = signer.public_key();
        for &index in input_indexes {
            let (script, _) = leaf(psbt, index)?;
            if !keys(script)?.contains(&key) {
                bail!("this device's key is not authorized by the leaf of PSBT input {index}");
            }
            let signature = signer.sign(&message(psbt, index)?)?;
            attach(psbt, index, &key, &signature)?;
        }
        Ok(())
    }

    /// The witness of one input: a signature for every key its leaf checks, the last key's
    /// first, each followed by its hash type; then the leaf and its control block.
    pub fn witness(psbt: &Psbt, index: usize) -> Result<Witness> {
        let (script, control_block) = leaf(psbt, index)?;
        let message = message(psbt, index)?;
        let mut witness = Witness::new();
        for key in keys(script)?.iter().rev() {
            let signature = psbt.inputs[index]
                .proprietary
                .get(&field(SIGNATURE, &key.0))
                .with_context(|| format!("PSBT input {index} lacks a signature its leaf needs"))?;
            anzen_common::shrincs::verify(key, &message, signature)
                .with_context(|| format!("invalid signature on input {index}"))?;
            let mut item = signature.clone();
            item.push(SHRINCS_SIGHASH_TYPE);
            witness.push(item);
        }
        witness.push(script);
        witness.push(control_block);
        Ok(witness)
    }

    /// The finished transaction, every signature checked.
    pub fn finalize(psbt: &Psbt) -> Result<Transaction> {
        let mut transaction = psbt.unsigned_tx.clone();
        for index in 0..transaction.input.len() {
            transaction.input[index].witness = witness(psbt, index)?;
        }
        Ok(transaction)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use anzen_common::{CONNECTOR_VALUE_SATS, HWW_RECOVERY_SEQUENCE, keys::DeviceKeys, musig};
    use anzen_protocol::{
        policy::Input,
        script::{Scripts, VaultKeys},
        spend,
    };
    use bitcoin::{
        Amount, OutPoint, ScriptBuf, Sequence, TxIn, Witness, absolute, transaction::Version,
    };

    fn vault_keys(phone: &DeviceKeys, hww: &DeviceKeys) -> VaultKeys {
        VaultKeys {
            phone: protocol::key(phone.vault_pubkey).into(),
            hww: protocol::key(hww.vault_pubkey).into(),
            recovery_locktime: anzen_common::DEFAULT_RECOVERY_LOCKTIME,
        }
    }

    fn output_key(phone: &DeviceKeys, hww: &DeviceKeys) -> XOnlyPublicKey {
        let scripts = Scripts::new(
            &mut protocol::SoftwareCrypto::new(),
            &vault_keys(phone, hww),
        );
        XOnlyPublicKey::from_slice(&scripts.unwrap().vault.output.output_key).unwrap()
    }

    /// Both devices' MuSig2 signature over each input's key-path message, as the phone and
    /// signer produce it in practice.
    fn joint_signatures(
        psbt: &Psbt,
        phone: &DeviceKeys,
        hww: &DeviceKeys,
        inputs: &[usize],
    ) -> Vec<[u8; 64]> {
        let keys = vault_keys(phone, hww);
        let root = Scripts::new(&mut protocol::SoftwareCrypto::new(), &keys)
            .unwrap()
            .vault
            .merkle_root;
        let prevouts = psbt
            .inputs
            .iter()
            .map(|input| input.witness_utxo.clone().unwrap())
            .collect::<Vec<_>>();
        let mut cache = SighashCache::new(&psbt.unsigned_tx);
        inputs
            .iter()
            .map(|&index| {
                let message = cache
                    .taproot_key_spend_signature_hash(
                        index,
                        &Prevouts::All(&prevouts),
                        TapSighashType::Default,
                    )
                    .unwrap()
                    .to_byte_array();
                let phone_secret = phone.vault_keypair.secret_bytes();
                let (secret, public) =
                    musig::phone_nonce(&phone_secret, &keys, &root, &message).unwrap();
                let half = musig::sign_last(
                    &hww.vault_keypair.secret_bytes(),
                    &keys,
                    &root,
                    &message,
                    &public,
                )
                .unwrap();
                musig::complete(
                    &phone_secret,
                    &secret,
                    &keys,
                    &root,
                    &message,
                    &public,
                    &half,
                )
                .unwrap()
            })
            .collect()
    }

    fn create_vault_psbt(
        transaction: Transaction,
        prevouts: &[TxOut],
        policy: &VaultPolicy,
        phone: &DeviceKeys,
        hww: &DeviceKeys,
    ) -> Result<Psbt> {
        let controller = ControllerPolicy::new(phone.vault_pubkey, hww.vault_pubkey)?;
        let indexes = (0..transaction.input.len()).collect::<Vec<_>>();
        create_policy_psbt(transaction, prevouts, &indexes, &[], policy, &controller)
    }

    /// A one-input vault spend. Recovery spends carry the leaf's lock time, as the protocol
    /// builds them; joint spends a zero one.
    fn fixture(sequence: Sequence) -> (VaultPolicy, DeviceKeys, DeviceKeys, Psbt) {
        let lock_time = if sequence == Sequence(HWW_RECOVERY_SEQUENCE) {
            absolute::LockTime::from_consensus(anzen_common::DEFAULT_RECOVERY_LOCKTIME)
        } else {
            absolute::LockTime::ZERO
        };
        fixture_at(sequence, lock_time)
    }

    fn fixture_at(
        sequence: Sequence,
        lock_time: absolute::LockTime,
    ) -> (VaultPolicy, DeviceKeys, DeviceKeys, Psbt) {
        let secp = Secp256k1::new();
        let phone = DeviceKeys::generate(&secp).unwrap();
        let hww = DeviceKeys::generate(&secp).unwrap();
        let policy = VaultPolicy::new(phone.vault_pubkey, hww.vault_pubkey).unwrap();
        let prevout = TxOut {
            value: Amount::from_sat(20_000_000),
            script_pubkey: policy.address.script_pubkey(),
        };
        let tx = Transaction {
            version: Version::TWO,
            lock_time,
            input: vec![TxIn {
                previous_output: OutPoint::null(),
                script_sig: ScriptBuf::new(),
                sequence,
                witness: Witness::new(),
            }],
            output: vec![TxOut {
                value: Amount::from_sat(19_999_800),
                script_pubkey: ScriptBuf::new_p2tr(&secp, phone.vault_pubkey, None),
            }],
        };
        let psbt = create_vault_psbt(tx, &[prevout], &policy, &phone, &hww).unwrap();
        (policy, phone, hww, psbt)
    }

    #[test]
    fn vault_and_controller_signatures_require_default_sighash_metadata() {
        let (vault, phone, hww, unsigned) = fixture(Sequence::MAX);
        let controller = ControllerPolicy::new(phone.vault_pubkey, hww.vault_pubkey).unwrap();
        let controller_unsigned = create_policy_psbt(
            unsigned.unsigned_tx.clone(),
            &[TxOut {
                value: Amount::from_sat(20_000_000),
                script_pubkey: controller.address.script_pubkey(),
            }],
            &[],
            &[0],
            &vault,
            &controller,
        )
        .unwrap();
        let mut vault_signed = unsigned.clone();
        sign_vault_psbt(
            &mut vault_signed,
            &vault,
            SpendPath::HwwRecovery,
            &hww.vault_keypair,
        )
        .unwrap();
        let joint = joint_signatures(&unsigned, &phone, &hww, &[0]);
        let mut controller_signed = controller_unsigned.clone();
        sign_controller_psbt_inputs(
            &mut controller_signed,
            &controller,
            ControllerPath::Phone,
            &phone.vault_keypair,
            &[0],
        )
        .unwrap();

        // Only exercise rejection: no signatures using these modes should ever be produced.
        for raw_type in [1, 2, 3, 0x81, 0x82, 0x83, 0xff] {
            let rejected_type = Some(PsbtSighashType::from_u32(raw_type));
            let mut psbt = unsigned.clone();
            psbt.inputs[0].sighash_type = rejected_type;
            let error = sign_vault_psbt(
                &mut psbt,
                &vault,
                SpendPath::HwwRecovery,
                &hww.vault_keypair,
            )
            .unwrap_err();
            assert!(error.to_string().contains("SIGHASH_DEFAULT"));
            assert!(psbt.inputs[0].tap_script_sigs.is_empty());
            let error =
                attach_key_path_signatures(&mut psbt, &[0], output_key(&phone, &hww), &joint)
                    .unwrap_err();
            assert!(error.to_string().contains("SIGHASH_DEFAULT"));
            assert!(psbt.inputs[0].tap_key_sig.is_none());

            let mut psbt = controller_unsigned.clone();
            psbt.inputs[0].sighash_type = rejected_type;
            assert!(
                sign_controller_psbt_inputs(
                    &mut psbt,
                    &controller,
                    ControllerPath::Phone,
                    &phone.vault_keypair,
                    &[0],
                )
                .is_err()
            );
            assert!(psbt.inputs[0].tap_script_sigs.is_empty());

            let mut psbt = vault_signed.clone();
            psbt.inputs[0].sighash_type = rejected_type;
            assert!(
                verify_vault_psbt_signature(
                    &psbt,
                    &vault,
                    SpendPath::HwwRecovery,
                    hww.vault_pubkey,
                )
                .unwrap_err()
                .to_string()
                .contains("SIGHASH_DEFAULT")
            );
            assert!(
                finalize_vault_psbt(psbt)
                    .unwrap_err()
                    .to_string()
                    .contains("SIGHASH_DEFAULT")
            );

            let mut psbt = controller_signed.clone();
            psbt.inputs[0].sighash_type = rejected_type;
            assert!(
                verify_controller_psbt_signatures(
                    &psbt,
                    &controller,
                    ControllerPath::Phone,
                    phone.vault_pubkey,
                    &[0],
                )
                .unwrap_err()
                .to_string()
                .contains("SIGHASH_DEFAULT")
            );
        }
    }

    #[test]
    fn default_sighash_can_be_explicit_or_omitted() {
        let (_, phone, hww, unsigned) = fixture(Sequence::MAX);
        let joint = joint_signatures(&unsigned, &phone, &hww, &[0]);
        for field in [None, Some(TapSighashType::Default.into())] {
            let mut psbt = unsigned.clone();
            psbt.inputs[0].sighash_type = field;
            attach_key_path_signatures(&mut psbt, &[0], output_key(&phone, &hww), &joint).unwrap();
            assert!(finalize_vault_psbt(psbt).is_ok());
        }
    }

    #[test]
    fn unsupported_sighash_in_later_input_is_rejected_before_any_signing() {
        let (policy, phone, _, mut psbt) = fixture(Sequence::MAX);
        psbt.unsigned_tx
            .input
            .push(psbt.unsigned_tx.input[0].clone());
        psbt.inputs.push(psbt.inputs[0].clone());
        psbt.inputs[1].sighash_type = Some(TapSighashType::All.into());
        assert!(
            sign_vault_psbt(
                &mut psbt,
                &policy,
                SpendPath::HwwRecovery,
                &phone.vault_keypair
            )
            .is_err()
        );
        assert!(
            psbt.inputs
                .iter()
                .all(|input| input.tap_script_sigs.is_empty())
        );
    }

    #[test]
    fn a_cooperative_spend_is_one_joint_key_path_signature() {
        let (_, phone, hww, mut psbt) = fixture(Sequence::MAX);
        assert!(finalize_vault_psbt(psbt.clone()).is_err());
        // Neither device's own signature satisfies the aggregate key.
        let mut cache = SighashCache::new(&psbt.unsigned_tx);
        let prevouts = [psbt.inputs[0].witness_utxo.clone().unwrap()];
        let message = cache
            .taproot_key_spend_signature_hash(0, &Prevouts::All(&prevouts), TapSighashType::Default)
            .unwrap();
        let secp = Secp256k1::new();
        for keys in [&phone, &hww] {
            let alone = secp
                .sign_schnorr_no_aux_rand(
                    &Message::from_digest(message.to_byte_array()),
                    &keys.vault_keypair,
                )
                .serialize();
            assert!(
                attach_key_path_signatures(
                    &mut psbt.clone(),
                    &[0],
                    output_key(&phone, &hww),
                    &[alone]
                )
                .is_err()
            );
        }
        let joint = joint_signatures(&psbt, &phone, &hww, &[0]);
        attach_key_path_signatures(&mut psbt, &[0], output_key(&phone, &hww), &joint).unwrap();
        let tx = finalize_vault_psbt(psbt).unwrap();
        assert_eq!(tx.input[0].witness.len(), 1);
        let mut unsigned = tx.clone();
        for input in &mut unsigned.input {
            input.witness = Witness::new();
        }
        let protocol_tx = anzen_protocol::tx::Transaction {
            input: vec![anzen_protocol::tx::TxIn {
                previous_output: protocol::outpoint(unsigned.input[0].previous_output),
                sequence: unsigned.input[0].sequence.to_consensus_u32(),
            }],
            output: vec![anzen_protocol::tx::TxOut {
                value: unsigned.output[0].value.to_sat(),
                script_pubkey: unsigned.output[0].script_pubkey.to_bytes(),
            }],
            lock_time: unsigned.lock_time.to_consensus_u32(),
        };
        assert_eq!(
            protocol_tx
                .estimated_vsize(&[anzen_protocol::tx::SpendPath::Cooperative])
                .unwrap(),
            tx.vsize() as u64
        );
    }

    #[test]
    fn the_phone_alone_can_never_finalize_a_vault_spend() {
        for path in [SpendPath::Cooperative, SpendPath::HwwRecovery] {
            let (policy, phone, _hww, mut psbt) = fixture(Sequence(HWW_RECOVERY_SEQUENCE));
            let signed = sign_vault_psbt(&mut psbt, &policy, path, &phone.vault_keypair);
            assert!(signed.is_err() || finalize_vault_psbt(psbt).is_err());
        }
    }

    #[test]
    fn hww_recovery_finalizes_with_only_hww_signature() {
        let (policy, _phone, hww, mut psbt) = fixture(Sequence(HWW_RECOVERY_SEQUENCE));
        sign_vault_psbt(
            &mut psbt,
            &policy,
            SpendPath::HwwRecovery,
            &hww.vault_keypair,
        )
        .unwrap();
        let tx = finalize_vault_psbt(psbt).unwrap();
        assert_eq!(tx.input[0].sequence, Sequence(HWW_RECOVERY_SEQUENCE));
        assert_eq!(tx.input[0].witness.len(), 3);
    }

    #[test]
    fn hww_recovery_cannot_finalize_without_the_leaf_lock_time() {
        let (policy, _phone, hww, mut psbt) =
            fixture_at(Sequence(HWW_RECOVERY_SEQUENCE), absolute::LockTime::ZERO);
        sign_vault_psbt(
            &mut psbt,
            &policy,
            SpendPath::HwwRecovery,
            &hww.vault_keypair,
        )
        .unwrap();
        assert!(finalize_vault_psbt(psbt).is_err());
    }

    #[test]
    fn policy_action_stays_incomplete_until_a_controller_signature_is_added() {
        let secp = Secp256k1::new();
        let phone = DeviceKeys::generate(&secp).unwrap();
        let hww = DeviceKeys::generate(&secp).unwrap();
        let vault = VaultPolicy::new(phone.vault_pubkey, hww.vault_pubkey).unwrap();
        let controller = ControllerPolicy::new(phone.vault_pubkey, hww.vault_pubkey).unwrap();
        let prevouts = vec![
            TxOut {
                value: Amount::from_sat(1_000_000),
                script_pubkey: vault.address.script_pubkey(),
            },
            TxOut {
                value: Amount::from_sat(CONNECTOR_VALUE_SATS),
                script_pubkey: controller.address.script_pubkey(),
            },
        ];
        let tx = Transaction {
            version: Version::TWO,
            lock_time: absolute::LockTime::ZERO,
            input: vec![
                TxIn {
                    previous_output: OutPoint::null(),
                    script_sig: ScriptBuf::new(),
                    sequence: Sequence::MAX,
                    witness: Witness::new(),
                },
                TxIn {
                    previous_output: OutPoint::new(bitcoin::Txid::all_zeros(), 1),
                    script_sig: ScriptBuf::new(),
                    sequence: Sequence::ENABLE_RBF_NO_LOCKTIME,
                    witness: Witness::new(),
                },
            ],
            output: vec![TxOut {
                value: Amount::from_sat(1_009_000),
                script_pubkey: ScriptBuf::new_p2tr(&secp, phone.vault_pubkey, None),
            }],
        };
        let mut psbt = create_policy_psbt(tx, &prevouts, &[0], &[1], &vault, &controller).unwrap();
        let joint = joint_signatures(&psbt, &phone, &hww, &[0]);
        attach_key_path_signatures(&mut psbt, &[0], output_key(&phone, &hww), &joint).unwrap();
        assert!(finalize_vault_psbt(psbt.clone()).is_err());
        assert!(
            sign_controller_psbt_inputs(
                &mut psbt.clone(),
                &controller,
                ControllerPath::Phone,
                &phone.vault_keypair,
                &[0],
            )
            .is_err()
        );
        sign_controller_psbt_inputs(
            &mut psbt,
            &controller,
            ControllerPath::Phone,
            &phone.vault_keypair,
            &[1],
        )
        .unwrap();
        let finalized = finalize_vault_psbt(psbt).unwrap();
        // Both are key-path spends: the vault's joint signature and the phone's own.
        assert_eq!(finalized.input[0].witness.len(), 1);
        assert_eq!(finalized.input[1].witness.len(), 1);
    }

    #[test]
    fn either_device_can_revoke_a_connector_and_change_never_recreates_controller_state() {
        let secp = Secp256k1::new();
        let phone = DeviceKeys::generate(&secp).unwrap();
        let hww = DeviceKeys::generate(&secp).unwrap();
        let controller = ControllerPolicy::new(phone.vault_pubkey, hww.vault_pubkey).unwrap();
        let destination = ScriptBuf::new_p2tr(&secp, phone.vault_pubkey, None);
        let vault = VaultPolicy::new(phone.vault_pubkey, hww.vault_pubkey).unwrap();
        let mut crypto = protocol::SoftwareCrypto::new();
        let scripts = Scripts::new(
            &mut crypto,
            &anzen_protocol::script::VaultKeys {
                phone: protocol::key(phone.vault_pubkey).into(),
                hww: protocol::key(hww.vault_pubkey).into(),
                recovery_locktime: anzen_common::DEFAULT_RECOVERY_LOCKTIME,
            },
        )
        .unwrap();
        let revocation = spend::controller_revocation(
            &mut crypto,
            &scripts,
            &[Input {
                outpoint: protocol::outpoint(OutPoint::null()),
                value_sats: CONNECTOR_VALUE_SATS,
            }],
            anzen_protocol::tx::SpendPath::ControllerPhone,
            destination.as_bytes(),
        )
        .unwrap();
        let fee_sats = revocation.fee_sats;
        let unsigned = protocol_psbt(
            &revocation.transaction,
            &revocation.prevouts,
            &revocation.spends,
            &vault,
            &controller,
        )
        .unwrap();
        assert_eq!(
            unsigned.unsigned_tx.input[0].sequence,
            Sequence::ENABLE_RBF_NO_LOCKTIME
        );
        assert_eq!(unsigned.unsigned_tx.output.len(), 1);
        assert_eq!(unsigned.unsigned_tx.output[0].script_pubkey, destination);
        assert_ne!(
            unsigned.unsigned_tx.output[0].script_pubkey,
            controller.address.script_pubkey()
        );
        assert_eq!(
            unsigned.unsigned_tx.output[0].value.to_sat() + fee_sats,
            CONNECTOR_VALUE_SATS
        );
        for (path, keypair) in [
            (ControllerPath::Phone, &phone.vault_keypair),
            (ControllerPath::Hww, &hww.vault_keypair),
        ] {
            let mut psbt = unsigned.clone();
            sign_controller_psbt_inputs(&mut psbt, &controller, path, keypair, &[0]).unwrap();
            assert!(finalize_vault_psbt(psbt).is_ok());
        }
    }

    mod shrincs_vault {
        use super::*;
        use anzen_common::shrincs::{SHRINCSNET, ShrincsSigner};
        use anzen_protocol::tx::SpendPath;
        use std::str::FromStr;

        struct Devices {
            _directory: tempfile::TempDir,
            phone: ShrincsSigner,
            hww: ShrincsSigner,
            scripts: Scripts,
        }

        fn devices() -> Devices {
            let directory = tempfile::tempdir().unwrap();
            let secp = bitcoin::key::Secp256k1::new();
            let signer = |name: &str| {
                let keys = DeviceKeys::generate_for_network(&secp, SHRINCSNET).unwrap();
                let directory = directory.path().join(name);
                ShrincsSigner::start_record(&directory, &keys).unwrap();
                ShrincsSigner::open(&directory, &keys).unwrap()
            };
            let (phone, hww) = (signer("phone"), signer("hww"));
            let scripts = Scripts::new(
                &mut protocol::SoftwareCrypto::new(),
                &VaultKeys {
                    phone: phone.public_key().into(),
                    hww: hww.public_key().into(),
                    recovery_locktime: anzen_common::DEFAULT_RECOVERY_LOCKTIME,
                },
            )
            .unwrap();
            Devices {
                _directory: directory,
                phone,
                hww,
                scripts,
            }
        }

        fn inputs(values: &[u64]) -> Vec<Input> {
            values
                .iter()
                .enumerate()
                .map(|(index, &value_sats)| Input {
                    outpoint: anzen_protocol::tx::OutPoint {
                        txid: anzen_protocol::tx::Txid([index as u8 + 1; 32]),
                        vout: 0,
                    },
                    value_sats,
                })
                .collect()
        }

        fn psbt(scripts: &Scripts, spend: &spend::Spend) -> Psbt {
            shrincs::psbt(&spend.transaction, &spend.prevouts, &spend.spends, scripts).unwrap()
        }

        #[test]
        fn both_devices_sign_a_vault_spend_through_the_joint_leaf() {
            let devices = devices();
            let destination = [&[0x51, 0x20][..], &[7; 32]].concat();
            let spend = spend::vault_sweep(
                &mut protocol::SoftwareCrypto::new(),
                &devices.scripts,
                &inputs(&[60_000, 40_000]),
                SpendPath::Cooperative,
                &destination,
            )
            .unwrap();
            let mut psbt = psbt(&devices.scripts, &spend);
            assert!(shrincs::is_shrincs(&psbt));
            // The protocol's messages are the ones the PSBT is signed over.
            let messages = spend
                .messages(&mut protocol::SoftwareCrypto::new())
                .unwrap();
            let signatures = messages
                .iter()
                .map(|message| JointSignature::Shrincs {
                    phone: devices.phone.sign(message).unwrap(),
                    hww: devices.hww.sign(message).unwrap(),
                })
                .collect::<Vec<_>>();
            assert!(finalize_vault_psbt(psbt.clone()).is_err());
            // A signature for another input is refused.
            let swapped = [signatures[1].clone(), signatures[0].clone()];
            assert!(
                attach_joint_signatures(&mut psbt.clone(), &[0, 1], &devices.scripts, &swapped)
                    .is_err()
            );
            attach_joint_signatures(&mut psbt, &[0, 1], &devices.scripts, &signatures).unwrap();
            check_inputs_finalize(&psbt, &[0, 1]).unwrap();
            // PSBT text carries everything: policy transactions are stored that way.
            let psbt = Psbt::from_str(&psbt.to_string()).unwrap();
            let transaction = finalize_vault_psbt(psbt).unwrap();
            let leaf = devices.scripts.merkle_leaf(SpendPath::Cooperative).unwrap();
            for input in &transaction.input {
                let witness = input.witness.to_vec();
                assert_eq!(witness.len(), 4);
                assert_eq!((witness[0].len(), witness[1].len()), (694, 694));
                assert_eq!(witness[2], leaf.script);
                assert_eq!(witness[3], leaf.control_block);
            }
            // The fee the protocol fixed covers the real size at 1 sat/vB.
            assert!(spend.fee_sats >= transaction.vsize() as u64);
            assert!(spend.fee_sats <= transaction.vsize() as u64 + 2);
        }

        #[test]
        fn either_device_spends_a_connector_through_its_own_leaf() {
            let devices = devices();
            let destination = [&[0x51, 0x20][..], &[7; 32]].concat();
            for (path, signer, other) in [
                (SpendPath::ControllerPhone, &devices.phone, &devices.hww),
                (SpendPath::ControllerHww, &devices.hww, &devices.phone),
            ] {
                let spend = spend::controller_revocation(
                    &mut protocol::SoftwareCrypto::new(),
                    &devices.scripts,
                    &inputs(&[CONNECTOR_VALUE_SATS]),
                    path,
                    &destination,
                )
                .unwrap();
                let mut psbt = psbt(&devices.scripts, &spend);
                // The other device's key is not in this leaf.
                assert!(shrincs::sign(&mut psbt, other, &[0]).is_err());
                shrincs::sign(&mut psbt, signer, &[0]).unwrap();
                let transaction = finalize_vault_psbt(psbt).unwrap();
                let witness = transaction.input[0].witness.to_vec();
                assert_eq!(witness.len(), 3);
                assert_eq!(
                    witness[1],
                    devices.scripts.merkle_leaf(path).unwrap().script
                );
                assert!(spend.fee_sats >= transaction.vsize() as u64);
            }
        }
    }
}
