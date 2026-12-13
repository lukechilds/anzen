//! Reproduces the upstream SHRINCS test vector files byte-for-byte and checks them against the
//! SHA-256 fingerprints committed in the specification repository
//! (`SHRINCS/shrincs-bip` at `4a01ad55578d83931ffa4b29f6a8931691725a12`, `vectors/*.csv.fp`).
//!
//! Upstream publishes only the fingerprints of `keygen.csv` and `signatures_valid.csv`; the files
//! themselves are produced by `tools/gen_test_vectors.py` from the inputs replicated below.
//! Matching a fingerprint therefore proves that every key and signature in the file is identical to
//! the one computed by the normative Python reference.

use anzen_shrincs::{keygen_with_limit, sign, verify, SecretKey, Structure};
use hashes::{sha256, Hash};

/// `vectors/keygen.csv.fp`
const KEYGEN_FINGERPRINT: &str = "bb95274a3fdcca72c7743fe0f4336827e62bab92f8a048320edacfc0548f672a";
/// `vectors/signatures_valid.csv.fp`
const SIGNATURES_VALID_FINGERPRINT: &str =
    "d63891b6bbc7076b8e7b2b7e8c8e6a8ed346d45f1b2f77c2d37f49a9e21c364a";

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

fn unhex(s: &str) -> Vec<u8> {
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}

/// Python's `csv.writer` terminates rows with CRLF.
fn csv(rows: &[Vec<String>]) -> String {
    rows.iter().map(|r| r.join(",") + "\r\n").collect()
}

fn fingerprint(data: &str) -> String {
    hex(sha256::Hash::hash(data.as_bytes()).as_byte_array())
}

#[test]
fn keygen_csv_matches_upstream_fingerprint() {
    let inputs: [(&str, Structure); 6] = [
        ("bxmss-5", Structure::balanced(5).unwrap()),
        ("bxmss-8", Structure::balanced(8).unwrap()),
        ("uxmss-5", Structure::unbalanced(5)),
        ("uxmss-6", Structure::unbalanced(6)),
        ("uxmss-8", Structure::unbalanced(8)),
        ("uxmss-255", Structure::unbalanced(255)),
    ];
    let mut rows = vec![vec![
        "seed".into(),
        "structure".into(),
        "seckey".into(),
        "pubkey".into(),
    ]];
    for (tag, structure) in inputs {
        let mut derived = Vec::new();
        derived.extend_from_slice(sha256::Hash::hash(format!("{tag}1").as_bytes()).as_byte_array());
        derived.extend_from_slice(sha256::Hash::hash(format!("{tag}2").as_bytes()).as_byte_array());
        let seed: [u8; 48] = derived[..48].try_into().unwrap();
        let (sk, pk) = keygen_with_limit(&seed, structure, 1 << 8).unwrap();
        assert_eq!(sk.public_key(), pk);
        assert_eq!(sk.structure(), structure);
        rows.push(vec![
            hex(&seed),
            hex(&structure.to_bytes()),
            hex(&sk.to_bytes()),
            hex(pk.as_bytes()),
        ]);
    }
    assert_eq!(fingerprint(&csv(&rows)), KEYGEN_FINGERPRINT);
}

#[test]
fn signatures_valid_csv_matches_upstream_fingerprint() {
    const UXMSS_6: &str = "9808b8a20a3985fe718939c9346d8965d46620508f040f53774de8070795a061759a6b5e090187b5ec68cd47e03b7339b001fdf281e15e0cdf8f43c54ebc8a96000608aaad9493ab2c607c3c3addfa746b6b";
    const BXMSS_5: &str = "659f1db58b8e2d879fc3915ba778c93b62262cbc144bf4707d0705780ba2e2e8fd88bc133af444b91aa77bcd01bd27dda8750154f486a3e00a563d51d96729ad0105d5dab9e1d2e67006791e40f0a8e5f1a9";
    const UXMSS_255: &str = "da5224d25101b32ec768fe5d206ec439c1fd6eedad5b4f07ead77a8a36b1158b18c9d2e2458f0582e6c6b00c8730d32e4f1e1570c8dba6513f40863fb1182bd000ff3f9abe47a311611b9c19528571e21f23";
    // (seckey, state_ctr), all with message "hello", an empty context and no extra randomness.
    let inputs: [(&str, Option<u64>); 6] = [
        (UXMSS_6, Some(0)),
        (UXMSS_6, Some(2)),
        (BXMSS_5, Some(22)),
        (UXMSS_6, None),
        // Leaf index 1 at depth 65, beyond FXMSS_INDEX_BITS.
        (UXMSS_255, Some(64)),
        // Leaf index 1 at depth 255, the deepest leaf.
        (UXMSS_255, Some(254)),
    ];

    let mut rows = vec![[
        "seckey",
        "pubkey",
        "message",
        "ctx",
        "opt_rand",
        "state_ctr",
        "signature",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect::<Vec<_>>()];
    for (seckey, state_ctr) in inputs {
        let sk = SecretKey::from_bytes(unhex(seckey).try_into().unwrap()).unwrap();
        let pk = sk.public_key();
        let signature = sign(b"hello", b"", &sk, state_ctr, None).unwrap();
        assert!(verify(b"hello", &signature, b"", &pk));
        assert_eq!(signature.len(), sk.structure().signature_size(state_ctr));
        rows.push(vec![
            seckey.to_string(),
            hex(pk.as_bytes()),
            hex(b"hello"),
            String::new(),
            String::new(),
            state_ctr.map(|c| c.to_string()).unwrap_or_default(),
            hex(&signature),
        ]);
    }
    assert_eq!(fingerprint(&csv(&rows)), SIGNATURES_VALID_FINGERPRINT);
}
