//! Self-consistency tests: round trips, signature sizes, header parsing and rejection of
//! malformed or mismatched signatures.

use anzen_shrincs::*;

fn seed(tag: u8) -> [u8; 48] {
    core::array::from_fn(|i| (i as u8).wrapping_mul(31) ^ tag)
}

struct XorShift(u64);
impl XorShift {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
}

#[test]
fn structure_encoding_and_capacity() {
    assert_eq!(Structure::unbalanced(7).to_bytes(), [0, 7]);
    assert_eq!(Structure::balanced(7).unwrap().to_bytes(), [1, 7]);
    assert_eq!(Structure::balanced(65), Err(Error::InvalidFxmssStructure));
    assert_eq!(
        Structure::from_bytes([2, 0]),
        Err(Error::InvalidFxmssStructure)
    );
    assert_eq!(Structure::from_bytes([1, 64]).unwrap().capacity(), None);
    assert_eq!(Structure::unbalanced(0).capacity(), Some(0));
    assert_eq!(Structure::balanced(0).unwrap().capacity(), Some(0));
    assert_eq!(Structure::unbalanced(255).capacity(), Some(256));
    assert_eq!(Structure::balanced(10).unwrap().capacity(), Some(1024));
    // The smallest and largest stateful signatures.
    assert_eq!(
        Structure::unbalanced(5).signature_size(Some(0)),
        STATEFUL_SIGNATURE_SIZE_MIN
    );
    assert_eq!(
        Structure::unbalanced(255).signature_size(Some(255)),
        1 + 16 + 8 + 514 + 255 * 16
    );
    assert_eq!(
        Structure::unbalanced(255).signature_size(Some(256)),
        STATELESS_SIGNATURE_SIZE
    );
    assert_eq!(
        Structure::balanced(64).unwrap().leaf_position(u64::MAX),
        Some((u64::MAX, 191))
    );
}

#[test]
fn depth_zero_is_rejected() {
    for structure in [Structure::unbalanced(0), Structure::balanced(0).unwrap()] {
        assert!(matches!(
            keygen(&seed(60), structure),
            Err(Error::InvalidFxmssStructure)
        ));
        // A secret key carrying a depth-zero structure signs on neither path.
        let (sk, _) = keygen(&seed(60), Structure::unbalanced(1)).unwrap();
        let mut bytes = sk.to_bytes();
        bytes[64..66].copy_from_slice(&structure.to_bytes());
        let sk = SecretKey::from_bytes(bytes).unwrap();
        for state_ctr in [None, Some(0)] {
            assert_eq!(
                sign(b"msg", b"", &sk, state_ctr, None),
                Err(Error::InvalidFxmssStructure)
            );
        }
    }
}

#[test]
fn round_trip_all_counters() {
    for (i, structure) in [
        Structure::unbalanced(1),
        Structure::unbalanced(6),
        Structure::balanced(1).unwrap(),
        Structure::balanced(4).unwrap(),
    ]
    .into_iter()
    .enumerate()
    {
        let (sk, pk) = keygen(&seed(i as u8), structure).unwrap();
        let sk = SecretKey::from_bytes(sk.to_bytes()).unwrap();
        let capacity = structure.capacity().unwrap();
        let mut positions = std::collections::BTreeSet::new();
        for ctr in 0..capacity {
            let msg = [ctr as u8; 32];
            let sig = sign(&msg, b"ctx", &sk, Some(ctr), None).unwrap();
            assert_eq!(sig.len(), structure.signature_size(Some(ctr)));
            assert!(sig.len() < STATELESS_SIGNATURE_SIZE);
            assert!(verify(&msg, &sig, b"ctx", &pk), "{structure:?} ctr {ctr}");
            assert!(!verify(&msg, &sig, b"ctX", &pk));
            assert!(!verify(&[0xEE; 32], &sig, b"ctx", &pk));
            let (leaf_index, leaf_height) = structure.leaf_position(ctr).unwrap();
            assert_eq!(
                signature_kind(&sig),
                Some(SignatureKind::Stateful {
                    leaf_height,
                    leaf_index
                })
            );
            // Every counter uses a distinct one-time key.
            assert!(positions.insert((leaf_height, leaf_index)));
            // The stateful path is deterministic and ignores opt_rand.
            assert_eq!(
                sig,
                sign(&msg, b"ctx", &sk, Some(ctr), Some(&[9; 16])).unwrap()
            );
        }
        // Out-of-range counters fall back to the stateless path.
        assert_eq!(structure.leaf_position(capacity), None);
        assert_eq!(
            structure.signature_size(Some(capacity)),
            STATELESS_SIGNATURE_SIZE
        );
    }
}

#[test]
fn stateless_round_trip_and_binding() {
    let (sk, pk) = keygen(&seed(40), Structure::unbalanced(2)).unwrap();
    let (_, other_pk) = keygen(&seed(41), Structure::unbalanced(2)).unwrap();
    let det = sign(b"msg", b"", &sk, None, None).unwrap();
    assert_eq!(det.len(), STATELESS_SIGNATURE_SIZE);
    assert_eq!(signature_kind(&det), Some(SignatureKind::Stateless));
    assert_eq!(det, sign(b"msg", b"", &sk, None, None).unwrap());
    // An exhausted counter gives the same signature as no counter.
    assert_eq!(det, sign(b"msg", b"", &sk, Some(3), None).unwrap());
    let hedged = sign(b"msg", b"", &sk, None, Some(&[7; 16])).unwrap();
    assert_ne!(det, hedged);
    for sig in [&det, &hedged] {
        assert!(verify(b"msg", sig, b"", &pk));
        assert!(!verify(b"msh", sig, b"", &pk));
        assert!(!verify(b"msg", sig, b"x", &pk));
        assert!(!verify(b"msg", sig, b"", &other_pk));
    }
    // The stateless signature is bound to the stateful root: changing sf_root invalidates it.
    let mut bytes = pk.to_bytes();
    bytes[47] ^= 1;
    assert!(!verify(b"msg", &det, b"", &PublicKey::from_bytes(bytes)));
    // And the stateful signature is bound to the stateless root.
    let sf = sign(b"msg", b"", &sk, Some(0), None).unwrap();
    let mut bytes = pk.to_bytes();
    bytes[16] ^= 1;
    assert!(verify(b"msg", &sf, b"", &pk));
    assert!(!verify(b"msg", &sf, b"", &PublicKey::from_bytes(bytes)));
}

#[test]
fn context_and_limits() {
    let (sk, pk) = keygen(&seed(50), Structure::unbalanced(1)).unwrap();
    let long = [1u8; 256];
    assert_eq!(
        sign(b"m", &long, &sk, Some(0), None),
        Err(Error::ContextTooLong)
    );
    let sig = sign(b"m", &long[..255], &sk, Some(0), None).unwrap();
    assert!(verify(b"m", &sig, &long[..255], &pk));
    assert!(!verify(b"m", &sig, &long, &pk));

    let big = Structure::balanced(20).unwrap();
    assert_eq!(keygen(&seed(51), big).unwrap_err(), Error::TreeTooLarge);
    assert_eq!(
        keygen_with_limit(&seed(51), Structure::balanced(5).unwrap(), 31).unwrap_err(),
        Error::TreeTooLarge
    );
    assert!(keygen_with_limit(&seed(51), Structure::balanced(5).unwrap(), 32).is_ok());
    assert!(SecretKey::from_bytes([2u8; 82]).is_err());
}

#[test]
fn public_key_hex_round_trip() {
    let (sk, pk) = keygen(&seed(60), Structure::unbalanced(1)).unwrap();
    let s = pk.to_string();
    assert_eq!(s.len(), 96);
    assert_eq!(s.parse::<PublicKey>().unwrap(), pk);
    assert_eq!(s.to_uppercase().parse::<PublicKey>().unwrap(), pk);
    assert_eq!("abcd".parse::<PublicKey>(), Err(Error::InvalidLength));
    assert_eq!("zz".repeat(48).parse::<PublicKey>(), Err(Error::InvalidHex));
    assert!(!format!("{sk:?}").contains(&hex(&sk.to_bytes()[..16])));
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|b| format!("{b:02x}")).collect()
}

#[test]
fn mutated_signatures_are_rejected_without_panicking() {
    let (sk, pk) = keygen(&seed(70), Structure::unbalanced(3)).unwrap();
    let (bsk, bpk) = keygen(&seed(71), Structure::balanced(3).unwrap()).unwrap();
    let sigs = [
        (sign(b"message", b"c", &sk, Some(0), None).unwrap(), pk),
        (sign(b"message", b"c", &sk, Some(3), None).unwrap(), pk),
        (sign(b"message", b"c", &bsk, Some(5), None).unwrap(), bpk),
        (sign(b"message", b"c", &sk, None, None).unwrap(), pk),
    ];
    let mut rng = XorShift(0x9E3779B97F4A7C15);
    for (sig, pk) in &sigs {
        assert!(verify(b"message", sig, b"c", pk));
        // Every single-bit flip in the header region and a sample elsewhere must be rejected.
        let positions: Vec<usize> = (0..40)
            .chain((0..300).map(|_| rng.next() as usize % sig.len()))
            .collect();
        for pos in positions {
            let mut bad = sig.clone();
            bad[pos] ^= 1 << (rng.next() % 8);
            assert!(
                !verify(b"message", &bad, b"c", pk),
                "flip at {pos} accepted"
            );
            let _ = signature_kind(&bad);
        }
        // Truncations, extensions and re-labelled indicators.
        for len in [0, 1, 2, 17, 18, 100, sig.len() - 1] {
            assert!(!verify(b"message", &sig[..len], b"c", pk));
            assert_eq!(signature_kind(&sig[..len]), None);
        }
        let mut longer = sig.clone();
        longer.push(0);
        assert!(!verify(b"message", &longer, b"c", pk));
        assert_eq!(signature_kind(&longer), None);
        for indicator in 0..=255u8 {
            if indicator != sig[0] {
                let mut bad = sig.clone();
                bad[0] = indicator;
                assert!(!verify(b"message", &bad, b"c", pk));
            }
        }
    }
    // Random garbage of plausible lengths.
    for _ in 0..500 {
        let len = match rng.next() % 4 {
            0 => rng.next() as usize % 64,
            1 => 548 + rng.next() as usize % 64,
            2 => STATELESS_SIGNATURE_SIZE,
            _ => rng.next() as usize % 6000,
        };
        let garbage: Vec<u8> = (0..len).map(|_| rng.next() as u8).collect();
        assert!(!verify(b"message", &garbage, b"c", &pk));
        let _ = signature_kind(&garbage);
    }
}
