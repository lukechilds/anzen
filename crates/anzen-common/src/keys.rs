use anyhow::{Context, Result};
use bip39::{Language, Mnemonic};
use bitcoin::{
    Network,
    bip32::{ChildNumber, DerivationPath, Xpriv, Xpub},
    key::Secp256k1,
    secp256k1::{All, Keypair, XOnlyPublicKey},
};
use rand::{RngCore, rngs::OsRng};
use std::str::FromStr;

#[derive(Debug, Clone)]
pub struct DeviceKeys {
    pub network: Network,
    pub mnemonic: Mnemonic,
    pub vault_key_index: u32,
    pub seed: [u8; 64],
    pub master_xpriv: Xpriv,
    pub vault_xpriv: Xpriv,
    pub vault_keypair: Keypair,
    pub vault_pubkey: XOnlyPublicKey,
}

impl DeviceKeys {
    pub fn generate(secp: &Secp256k1<All>) -> Result<Self> {
        Self::generate_for_network(secp, Network::Regtest)
    }

    pub fn generate_for_network(secp: &Secp256k1<All>, network: Network) -> Result<Self> {
        Self::generate_for_network_at_index(secp, network, 0)
    }

    pub fn generate_for_network_at_index(
        secp: &Secp256k1<All>,
        network: Network,
        vault_key_index: u32,
    ) -> Result<Self> {
        let mut entropy = [0_u8; 32];
        OsRng.fill_bytes(&mut entropy);
        let mnemonic = Mnemonic::from_entropy_in(Language::English, &entropy)
            .context("failed to generate mnemonic")?;
        Self::from_mnemonic(secp, mnemonic, network, vault_key_index)
    }

    /// A recovery phrase as someone typed it: any case, any spacing between the words.
    pub fn import_for_network(
        secp: &Secp256k1<All>,
        words: &str,
        network: Network,
    ) -> Result<Self> {
        let words = words
            .split_whitespace()
            .map(str::to_lowercase)
            .collect::<Vec<_>>()
            .join(" ");
        Mnemonic::parse_in_normalized(Language::English, &words)
            .context("that isn't a valid recovery phrase: check each word and their order")?;
        Self::parse_for_network(secp, &words, network)
    }

    pub fn parse(secp: &Secp256k1<All>, words: &str) -> Result<Self> {
        Self::parse_for_network(secp, words, Network::Regtest)
    }

    pub fn parse_for_network(secp: &Secp256k1<All>, words: &str, network: Network) -> Result<Self> {
        Self::parse_for_network_at_index(secp, words, network, 0)
    }

    pub fn parse_for_network_at_index(
        secp: &Secp256k1<All>,
        words: &str,
        network: Network,
        vault_key_index: u32,
    ) -> Result<Self> {
        let mnemonic =
            Mnemonic::parse_in_normalized(Language::English, words).context("invalid mnemonic")?;
        Self::from_mnemonic(secp, mnemonic, network, vault_key_index)
    }

    pub fn hot_descriptors(&self, secp: &Secp256k1<All>) -> Result<(String, String)> {
        let coin_type = coin_type(self.network)?;
        let account_path = DerivationPath::from_str(&format!("m/86'/{coin_type}'/0'"))?;
        let account_xpriv = self.master_xpriv.derive_priv(secp, &account_path)?;
        let account_xpub = Xpub::from_priv(secp, &account_xpriv);
        let fingerprint = self.master_xpriv.fingerprint(secp);
        Ok((
            format!("tr([{fingerprint}/86'/{coin_type}'/0']{account_xpub}/0/*)"),
            format!("tr([{fingerprint}/86'/{coin_type}'/0']{account_xpub}/1/*)"),
        ))
    }

    /// The hot wallet's public descriptor for watch-only wallets: receive and change together as
    /// one BIP389 multipath descriptor, with its checksum.
    pub fn hot_watch_descriptor(&self, secp: &Secp256k1<All>) -> Result<String> {
        let coin_type = coin_type(self.network)?;
        let account_path = DerivationPath::from_str(&format!("m/86'/{coin_type}'/0'"))?;
        let account_xpub =
            Xpub::from_priv(secp, &self.master_xpriv.derive_priv(secp, &account_path)?);
        let fingerprint = self.master_xpriv.fingerprint(secp);
        let text = format!("tr([{fingerprint}/86'/{coin_type}'/0']{account_xpub}/<0;1>/*)");
        Ok(miniscript::Descriptor::<miniscript::DescriptorPublicKey>::from_str(&text)?.to_string())
    }

    pub fn hot_private_descriptors(&self, secp: &Secp256k1<All>) -> Result<(String, String)> {
        let coin_type = coin_type(self.network)?;
        let account_path = DerivationPath::from_str(&format!("m/86'/{coin_type}'/0'"))?;
        let account_xpriv = self.master_xpriv.derive_priv(secp, &account_path)?;
        let fingerprint = self.master_xpriv.fingerprint(secp);
        Ok((
            format!("tr([{fingerprint}/86'/{coin_type}'/0']{account_xpriv}/0/*)"),
            format!("tr([{fingerprint}/86'/{coin_type}'/0']{account_xpriv}/1/*)"),
        ))
    }

    pub fn vault_parent_xpriv(&self, secp: &Secp256k1<All>) -> Result<Xpriv> {
        let coin_type = coin_type(self.network)?;
        let path = DerivationPath::from_str(&format!("m/86'/{coin_type}'/100'/0"))?;
        Ok(self.master_xpriv.derive_priv(secp, &path)?)
    }

    pub fn derive_vault_key_from_parent(
        secp: &Secp256k1<All>,
        parent: &Xpriv,
        vault_key_index: u32,
    ) -> Result<(Xpriv, Keypair, XOnlyPublicKey)> {
        let child = ChildNumber::from_normal_idx(vault_key_index)
            .context("vault key index must be below 2^31")?;
        let vault_xpriv = parent.derive_priv(secp, &[child])?;
        let vault_keypair = Keypair::from_secret_key(secp, &vault_xpriv.private_key);
        let (vault_pubkey, _) = vault_keypair.x_only_public_key();
        Ok((vault_xpriv, vault_keypair, vault_pubkey))
    }

    pub fn with_vault_key_index(
        mut self,
        secp: &Secp256k1<All>,
        vault_key_index: u32,
    ) -> Result<Self> {
        let parent = self.vault_parent_xpriv(secp)?;
        let (vault_xpriv, vault_keypair, vault_pubkey) =
            Self::derive_vault_key_from_parent(secp, &parent, vault_key_index)?;
        self.vault_key_index = vault_key_index;
        self.vault_xpriv = vault_xpriv;
        self.vault_keypair = vault_keypair;
        self.vault_pubkey = vault_pubkey;
        Ok(self)
    }

    fn from_mnemonic(
        secp: &Secp256k1<All>,
        mnemonic: Mnemonic,
        network: Network,
        vault_key_index: u32,
    ) -> Result<Self> {
        let coin_type = coin_type(network)?;
        let seed = mnemonic.to_seed_normalized("");
        let master_xpriv = Xpriv::new_master(network, &seed)?;
        let parent_path = DerivationPath::from_str(&format!("m/86'/{coin_type}'/100'/0"))?;
        let parent = master_xpriv.derive_priv(secp, &parent_path)?;
        let (vault_xpriv, vault_keypair, vault_pubkey) =
            Self::derive_vault_key_from_parent(secp, &parent, vault_key_index)?;
        Ok(Self {
            network,
            mnemonic,
            vault_key_index,
            seed,
            master_xpriv,
            vault_xpriv,
            vault_keypair,
            vault_pubkey,
        })
    }
}

fn coin_type(network: Network) -> Result<u32> {
    match network {
        Network::Bitcoin => Ok(0),
        Network::Regtest | Network::Signet => Ok(1),
        network if network == crate::shrincs::SHRINCSNET => Ok(1),
        other => anyhow::bail!("unsupported device-key network: {other}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mnemonic_recreates_vault_key_and_hot_descriptors() {
        let secp = Secp256k1::new();
        let generated = DeviceKeys::generate(&secp).unwrap();
        let restored = DeviceKeys::parse(&secp, &generated.mnemonic.to_string()).unwrap();
        assert_eq!(generated.vault_pubkey, restored.vault_pubkey);
        assert_eq!(
            generated.hot_descriptors(&secp).unwrap(),
            restored.hot_descriptors(&secp).unwrap()
        );
        assert_eq!(
            generated.hot_private_descriptors(&secp).unwrap(),
            restored.hot_private_descriptors(&secp).unwrap()
        );
    }

    #[test]
    fn watch_descriptor_is_the_receive_and_change_descriptors_in_one() {
        use miniscript::{Descriptor, DescriptorPublicKey};
        let secp = Secp256k1::new();
        for network in [Network::Bitcoin, Network::Signet] {
            let keys = DeviceKeys::generate_for_network(&secp, network).unwrap();
            let watch = keys.hot_watch_descriptor(&secp).unwrap();
            assert!(watch.contains("/<0;1>/*)#"));
            let singles = Descriptor::<DescriptorPublicKey>::from_str(&watch)
                .unwrap()
                .into_single_descriptors()
                .unwrap();
            let (external, internal) = keys.hot_descriptors(&secp).unwrap();
            let expected = [external, internal]
                .map(|text| Descriptor::<DescriptorPublicKey>::from_str(&text).unwrap());
            assert_eq!(singles, expected);
            // Public only.
            assert!(!watch.contains("prv"));
        }
    }

    #[test]
    fn vault_key_is_separate_from_hot_account() {
        let secp = Secp256k1::new();
        let keys = DeviceKeys::generate(&secp).unwrap();
        let (external, internal) = keys.hot_descriptors(&secp).unwrap();
        assert_ne!(external, internal);
        assert!(!external.contains(&keys.vault_pubkey.to_string()));
    }

    #[test]
    fn mainnet_uses_bip86_coin_type_zero_and_mainnet_extended_keys() {
        let secp = Secp256k1::new();
        let keys = DeviceKeys::generate_for_network(&secp, Network::Bitcoin).unwrap();
        let (external, _) = keys.hot_descriptors(&secp).unwrap();
        assert!(external.contains("/86'/0'/0']xpub"));
        assert!(!external.contains("tpub"));
    }

    #[test]
    fn indexed_vault_key_is_distinct_and_recoverable_from_the_same_mnemonic() {
        let secp = Secp256k1::new();
        let base = DeviceKeys::generate(&secp).unwrap();
        let indexed = base.clone().with_vault_key_index(&secp, 42).unwrap();
        let restored = DeviceKeys::parse_for_network_at_index(
            &secp,
            &base.mnemonic.to_string(),
            Network::Regtest,
            42,
        )
        .unwrap();

        assert_ne!(base.vault_pubkey, indexed.vault_pubkey);
        assert_eq!(indexed.vault_pubkey, restored.vault_pubkey);
        assert_eq!(indexed.vault_key_index, 42);
    }
}
