import React from 'react';
import { ConfirmRow } from './ui/Rows';
import { JsonObject } from './transport';
import { Section } from './Home';

// Forget this phone's vault, keeping its wallet, so a vault can be set up again with the same
// signer or another. Test networks only (Rust refuses on mainnet), and nothing is deleted: the
// vault's records are set aside on the device.
export default function ForgetVault({ busy, run, secure, onForgotten }: {
  busy: boolean;
  // Asks for the device's owner first.
  secure: (action: () => unknown) => Promise<void>;
  run: (command: JsonObject, after?: (value: JsonObject) => void) => Promise<unknown>;
  onForgotten: (identity: JsonObject) => void;
}) {
  return <Section testID="forget-vault" title="Vault">
      <ConfirmRow icon="vault" title="Forget vault" subtitle="Set a vault up again, with this signer or another." disabled={busy} danger action="Forget vault"
        warning="Move any bitcoin out of the vault first. This phone will no longer know the vault, its policy or its recovery backup."
        note="Your wallet and its recovery phrase stay. For test networks only."
        onConfirm={() => void secure(() => run({ method: 'forget_vault' }, onForgotten))}/>
  </Section>;
}
