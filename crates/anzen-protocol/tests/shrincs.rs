//! A vault whose keys are SHRINCS keys: Pay-to-Merkle-Root outputs, leaves of the post-quantum
//! leaf version, and fees sized for two signatures of a fixed length.

use anzen_protocol::{
    address::Network,
    crypto::SoftwareCrypto,
    policy::{Input, Limits},
    script::{
        DeviceKey, P2MR_CONTROL_BLOCK_LEN, PQC_LEAF_VERSION, SHRINCS_JOINT_SCRIPT_LEN,
        SHRINCS_RECOVERY_SCRIPT_LEN, SHRINCS_SINGLE_KEY_SCRIPT_LEN, Scheme, Scripts, ShrincsKey,
        VaultKeys, XOnlyKey, is_p2mr, leaf_hash,
    },
    sighash::SigningPath,
    spend,
    tx::{OutPoint, SpendPath, Txid},
    wire::{PolicyRequest, PubNonce, RotationRequest, VERSION},
};

const HOT: &str = "tb1p8wpt9v4frpf3tkn0srd97pksgsxc5hs52lafxwru9kgeephvs7rqlqt9zj";

fn keys() -> VaultKeys {
    VaultKeys {
        phone: ShrincsKey([0x11; 48]).into(),
        hww: ShrincsKey([0x22; 48]).into(),
        recovery_locktime: 500_000_000,
    }
}

fn input(tag: u8, value_sats: u64) -> Input {
    Input {
        outpoint: OutPoint::new(Txid([tag; 32]), 0),
        value_sats,
    }
}

fn request() -> PolicyRequest {
    PolicyRequest {
        version: VERSION,
        network: Network::Shrincsnet,
        keys: keys(),
        vault_inputs: vec![input(1, 5_000_000)],
        controller_inputs: Vec::new(),
        limits: Limits {
            monthly_limit_sats: 100_000,
            emergency_access_limit_sats: 500_000,
        },
        emergency_destination: Some(HOT.to_owned()),
        allowance_destinations: vec![HOT.to_owned(); 12],
        previous_allowances_complete: false,
        phone_nonces: Vec::new(),
    }
}

#[test]
fn a_shrincs_vault_pays_to_merkle_roots_of_two_leaves() {
    let mut crypto = SoftwareCrypto::new();
    let scripts = Scripts::new(&mut crypto, &keys()).unwrap();
    assert_eq!(scripts.scheme(), Scheme::Shrincs);
    assert!(is_p2mr(&scripts.vault.script_pubkey));
    assert!(is_p2mr(&scripts.controller.script_pubkey));
    assert_ne!(
        scripts.vault.script_pubkey,
        scripts.controller.script_pubkey
    );

    let vault = scripts.vault.tree.as_ref().unwrap();
    let controller = scripts.controller.tree.as_ref().unwrap();
    assert_eq!(vault.joint.script.len(), SHRINCS_JOINT_SCRIPT_LEN);
    assert_eq!(vault.recovery.script.len(), SHRINCS_RECOVERY_SCRIPT_LEN);
    assert_eq!(controller.phone.script.len(), SHRINCS_SINGLE_KEY_SCRIPT_LEN);
    assert_eq!(controller.hww.script.len(), SHRINCS_SINGLE_KEY_SCRIPT_LEN);

    // Each leaf reveals the other's hash under the post-quantum leaf version.
    for (leaf, sibling) in [
        (&vault.joint, &vault.recovery),
        (&vault.recovery, &vault.joint),
        (&controller.phone, &controller.hww),
        (&controller.hww, &controller.phone),
    ] {
        assert_eq!(
            leaf.hash,
            leaf_hash(&mut crypto, PQC_LEAF_VERSION, &leaf.script)
        );
        assert_eq!(leaf.control_block.len(), P2MR_CONTROL_BLOCK_LEN);
        assert_eq!(leaf.control_block[0], PQC_LEAF_VERSION | 1);
        assert_eq!(leaf.control_block[1..], sibling.hash);
    }
    for path in [
        SpendPath::Cooperative,
        SpendPath::HwwRecovery,
        SpendPath::ControllerPhone,
        SpendPath::ControllerHww,
    ] {
        let leaf = scripts.merkle_leaf(path).unwrap();
        assert_eq!(
            scripts.signing_path(path),
            SigningPath::ShrincsLeaf(leaf.hash)
        );
    }
}

#[test]
fn a_vault_never_mixes_kinds_of_key() {
    let mut crypto = SoftwareCrypto::new();
    let mixed = VaultKeys {
        phone: XOnlyKey([0x11; 32]).into(),
        ..keys()
    };
    assert!(Scripts::new(&mut crypto, &mixed).is_err());
    let shared = VaultKeys {
        phone: keys().hww,
        ..keys()
    };
    assert!(Scripts::new(&mut crypto, &shared).is_err());
}

#[test]
fn keys_keep_their_kind_through_both_wire_forms() {
    let request = request();
    let json = serde_json::to_string(&request).unwrap();
    assert!(json.contains(&"11".repeat(48)));
    assert_eq!(
        serde_json::from_str::<PolicyRequest>(&json).unwrap(),
        request
    );
    let compact = postcard::to_allocvec(&request).unwrap();
    assert_eq!(
        postcard::from_bytes::<PolicyRequest>(&compact).unwrap(),
        request
    );
    // A secp256k1 key is encoded exactly as it was before keys had kinds.
    let secp = XOnlyKey([0x33; 32]);
    assert_eq!(
        postcard::to_allocvec(&DeviceKey::from(secp)).unwrap(),
        postcard::to_allocvec(&secp).unwrap()
    );
    assert_eq!(
        serde_json::to_string(&DeviceKey::from(secp)).unwrap(),
        serde_json::to_string(&secp).unwrap()
    );
}

#[test]
fn a_shrincs_policy_pays_the_fixed_fee_rate_for_its_larger_witnesses() {
    let mut crypto = SoftwareCrypto::new();
    let (scripts, graph) = request().build(&mut crypto).unwrap();
    assert_eq!(graph.allowances.len(), 12);
    assert!(graph.emergency.is_some());
    assert_eq!(graph.joint, scripts.signing_path(SpendPath::Cooperative));
    for transaction in graph.transactions() {
        let vsize = transaction
            .transaction
            .estimated_vsize_for(Scheme::Shrincs, &transaction.spends)
            .unwrap();
        assert_eq!(transaction.fee_sats, vsize);
        // Two signatures of 694 bytes and a revealed leaf are far more than one of 64.
        assert!(
            vsize
                > transaction
                    .transaction
                    .estimated_vsize(&transaction.spends)
                    .unwrap()
                    + 300
        );
    }
    let jobs = graph.cooperative_signing_jobs(&mut crypto).unwrap();
    assert_eq!(jobs.len(), graph.cooperative_signature_count());

    // The same request with a nonce is not a SHRINCS request: there is nothing to aggregate.
    anzen_protocol::wire::check_nonces(Scheme::Shrincs, &[], jobs.len()).unwrap();
    assert!(
        anzen_protocol::wire::check_nonces(Scheme::Shrincs, &[PubNonce([2; 66])], jobs.len())
            .is_err()
    );
}

#[test]
fn a_connector_is_worth_more_than_its_revocation_costs() {
    let mut crypto = SoftwareCrypto::new();
    let scripts = Scripts::new(&mut crypto, &keys()).unwrap();
    for path in [SpendPath::ControllerPhone, SpendPath::ControllerHww] {
        let revocation = spend::controller_revocation(
            &mut crypto,
            &scripts,
            &[input(7, anzen_protocol::consts::CONNECTOR_VALUE_SATS)],
            path,
            &scripts.vault.script_pubkey,
        )
        .unwrap();
        assert_eq!(revocation.signing, scripts.signing_path(path));
        assert_eq!(revocation.messages(&mut crypto).unwrap().len(), 1);
    }
}

#[test]
fn a_rotation_keeps_the_kind_of_key() {
    let mut crypto = SoftwareCrypto::new();
    let mut rotation = RotationRequest {
        version: VERSION,
        network: Network::Shrincsnet,
        old_keys: keys(),
        new_phone: ShrincsKey([0x33; 48]).into(),
        new_recovery_locktime: 500_000_000,
        sweep_inputs: vec![input(1, 5_000_000)],
        revoke_connectors: Vec::new(),
        renewed_policy: None,
        previous_allowances_complete: false,
        sweep_nonces: Vec::new(),
    };
    let plan = rotation.build(&mut crypto).unwrap();
    assert_eq!(plan.new_scripts.scheme(), Scheme::Shrincs);
    rotation.new_phone = XOnlyKey([0x33; 32]).into();
    assert!(rotation.build(&mut crypto).is_err());
}
