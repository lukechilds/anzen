# anzen-shrincs

SHRINCS (_Shrunken SPHINCS_), the hash-based post-quantum signature scheme of the
[draft SHRINCS BIP](https://github.com/SHRINCS/shrincs-bip), for Anzen's SHRINCSnet vaults.

This is a vendored copy of `bdk_shrincs` from
[shrincsnet/bdk-dev](https://github.com/shrincsnet/bdk-dev) (`crates/shrincs`, branch `feat/p2mr`,
commit `6c7e049a3416cc3ff1b635511419d62daefa0aec`), unchanged apart from the crate's name. It
transcribes the specification's Python reference at commit
`4a01ad55578d83931ffa4b29f6a8931691725a12` of `SHRINCS/shrincs-bip`, and `tests/upstream_vectors.rs`
reproduces that specification's test vectors byte for byte.

It is vendored, not a Git dependency, so the code Anzen signs with is in this repository at one
fixed revision, and because the workspace's boundary check denies wallet crates (`bdk_*`) to the
shared host crates.

## State

`sign` takes the state counter as an argument and does nothing to stop a counter from being used
twice. Signing two different messages with the same key and counter lets anyone who sees both
signatures forge. `anzen_common::shrincs` is the only caller: it records a counter as used, durably,
before it signs with it.

## Status

The specification is a draft and can change. Neither this code nor the original has been audited.
It is not constant-time. Test networks only.

## License

MIT or Apache-2.0, at your option, as the original.
