// Made-up wallets for the design page. Each story's phone is the real app, talking to one of
// these in place of Rust: a transport that answers the app's commands from a small world kept in
// memory, in the shapes Rust answers in (recorded from a regtest run). Nothing here derives a
// key, builds a transaction or reaches a network. The addresses are in Mutinynet's form and are
// not valid ones: nothing can be sent to them by mistake.
import { DeviceTransport, JsonObject, ProtocolMessage, Tap } from '../transport';

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);
const hex = (seed: number, length = 64) => Array.from({ length }, (_, i) => ((seed * 31 + i * 17 + (i * i) % 13) % 16).toString(16)).join('');
const txid = (seed: number) => hex(seed + 3);
// What a payment's row in the wallet's list is labelled, for a story to press: the first is 0.
export const paymentLabel = (index: number) => `Transaction ${txid(index)}`;

export const PHONE_KEY = hex(1), SIGNER_KEY = hex(2);
const WALLET_ADDRESS = 'tb1pzp4gudsh2t7g9k6pgnllgev4shd9u68t292u57yzup2v5062e9uqm3df9x';
export const VAULT_ADDRESS = 'tb1p2mwgfmsv57g4t5kx43p9usta9xsux7wlv67unkgfe5394sgrhu0s4zqk7e';
export const FRIEND_ADDRESS = 'tb1pxv5f7kx902a6jmp380ajgqr34tpz66d52dsp8mn3yyc9rg54r0csq9d2ta';
const WALLET_DESCRIPTOR = `tr([24d68a71/86'/1'/0']tpubDCLdTcjqTBkx52AQvwWafeX9crjaPzduiRwGqLm8ZkF3uXyAbCdEfGhJkLmNoPqRsTuVwXyZ23456789ABCDEFGHJKLMN/<0;1>/*)#q7m2x9pa`;

type Payment = { kind: 'received' | 'sent'; sats: number; daysAgo: number; confirmed?: boolean; fee?: number };
export type World = {
  // No wallet yet: a new phone. `making` holds it on the screen shown while one is made.
  wallet?: { payments: Payment[] } | null;
  making?: boolean;
  // Wallets the owner's other phones saved, offered to a phone that has none.
  saved?: { fingerprint: string; daysAgo: number }[];
  // The vault: set up with the signer, and once it has rules, what they are and what is left.
  vault?: { sats: number; monthly?: number; emergency?: number; left?: number } | null;
};

const identity = () => ({ version: 1, kind: 'phone-public-key', network: 'signet', vault_pubkey: PHONE_KEY });
const config = (world: World) => ({
  version: 3, network: 'signet', phone_vault_pubkey: PHONE_KEY, hww_vault_pubkey: SIGNER_KEY,
  phone_hot_external_descriptor: WALLET_DESCRIPTOR, phone_hot_internal_descriptor: WALLET_DESCRIPTOR,
  vault_descriptor: `tr(${hex(7)},and_v(v:after(500000000),and_v(v:older(4259839),pk(${SIGNER_KEY}))))#k3f8w2nd`,
  vault_address: VAULT_ADDRESS, hww_recovery_seconds: 33_553_920, recovery_locktime: 500_000_000,
  monthly_limit_sats: world.vault?.monthly ?? 0, emergency_access_limit_sats: world.vault?.emergency ?? 0,
});

function walletSnapshot(world: World) {
  const payments = world.wallet?.payments ?? [];
  const change = (payment: Payment) => payment.kind === 'received' ? payment.sats : -(payment.sats + (payment.fee ?? 155));
  const total = (which: (payment: Payment) => boolean) => payments.filter(which).reduce((sum, payment) => sum + change(payment), 0);
  // Money sent has left at once; money arriving counts once it confirms.
  const waiting = (payment: Payment) => payment.kind === 'received' && payment.confirmed === false;
  const confirmed = total(payment => !waiting(payment)), pending = total(waiting);
  return {
    network: 'signet', behind_blocks: null, confirmed_sats: confirmed, total_sats: confirmed + pending, available_sats: confirmed,
    pending_sats: Math.max(0, pending), immature_sats: 0,
    activity: payments.map((payment, index) => ({
      txid: txid(index), kind: payment.kind, balance_change_sats: change(payment), confirmed: payment.confirmed !== false,
      timestamp: payment.confirmed === false ? null : now() - Math.round(payment.daysAgo * DAY), fee_sats: payment.kind === 'sent' ? payment.fee ?? 155 : null,
    })),
  };
}

function vaultSnapshot(world: World) {
  const vault = world.vault!;
  const connector = (seed: number) => ({ outpoint: `${txid(seed)}:2`, value_sats: 1000 });
  const entries = Array.from({ length: vault.left ?? 0 }, (_, index) => {
    const step = 12 - (vault.left ?? 0) + index + 1;
    return { step, hot_address: WALLET_ADDRESS, authorization_file: `phone/transactions/${txid(40)}/monthly-${step}.json`, authorization_txid: txid(40 + step), connector: connector(40 + step), next_connector: connector(41 + step) };
  });
  return {
    config: config(world), balance_sats: vault.sats, utxo_count: vault.sats ? 3 : 0, chain_height: 2_184_302, median_time: now() - 600,
    hww_recovery_opens_at: vault.sats ? now() + 318 * DAY : null,
    schedule: vault.monthly === undefined ? null : {
      version: 1, rollover_txid: txid(40), controller_descriptor: `tr(${PHONE_KEY},pk(${hex(9)}))#x4d9s0ae`, controller_address: VAULT_ADDRESS,
      connector_value_sats: 1000, monthly_limit_sats: vault.monthly, monthly_delay_seconds: 2_678_272, emergency_access_limit_sats: vault.emergency ?? 0, entries,
      emergency_access: vault.emergency ? {
        amount_sats: vault.emergency, delay_seconds: 605_184, hot_address: WALLET_ADDRESS,
        trigger_file: `phone/transactions/${txid(40)}/emergency-trigger.json`, trigger_txid: txid(60), withdrawal_file: `phone/transactions/${txid(40)}/emergency-withdrawal.json`,
        withdrawal_txid: txid(61), trigger_connector: connector(60), withdrawal_connector: connector(61),
      } : null,
    },
    recovery_backup_stored: true, recovered_wallet_available: false,
  };
}

const never = () => new Promise<never>(() => {});
// How long things take. While a story is being taken to its screen, out of sight, nothing waits;
// once it is shown, a command takes as long as it would feel like on a phone.
export type Pace = { quick: boolean };
const waiter = (pace: Pace) => (ms: number) => new Promise<void>(resolve => setTimeout(resolve, pace.quick ? 0 : ms));

// The app's side of the conversation with Rust. The world changes as the app is used, so a story
// can be carried on from where it starts: money sent leaves the balance, a vault set up is there.
export function fixtureTransport(start: World, pace: Pace = { quick: false }): DeviceTransport {
  const wait = waiter(pace);
  const world: World = JSON.parse(JSON.stringify(start));
  const listeners = new Set<(reason: string) => void>();
  const changed = () => setTimeout(() => listeners.forEach(listener => listener('fixture')), 50);
  const pay = (payment: Payment) => { world.wallet!.payments.unshift(payment); changed(); return { txid: txid(world.wallet!.payments.length + 80) }; };
  const reviews = new Map<string, JsonObject>();
  async function execute(command: JsonObject): Promise<JsonObject> {
    await wait(120);
    switch (command.method) {
      case 'session': return { identity: world.wallet ? identity() : null, paired: Boolean(world.vault), backup_stored: Boolean(world.vault), key_backup: { state: 'saved' } };
      case 'key_backups': return {
        can_restore: !world.vault && !(world.wallet?.payments.length),
        wallets: (world.saved ?? []).map((saved, index) => ({ name: hex(20 + index), saved_at: now() - saved.daysAgo * DAY, fingerprint: saved.fingerprint, vault_pubkey: hex(30 + index), current: false })),
      };
      case 'initialize': if (world.making) return never(); await wait(900); world.wallet = { payments: [] }; return identity();
      case 'restore_key_backup': await wait(500); world.saved = []; world.wallet = { payments: [{ kind: 'received', sats: 1_250_000, daysAgo: 12 }] }; return identity();
      case 'identity': return identity();
      case 'wallet_snapshot': case 'background_wallet_snapshot': return walletSnapshot(world);
      case 'vault_snapshot': if (!world.vault) throw new Error('This phone has no vault.'); return vaultSnapshot(world);
      case 'receive_address': return { address: WALLET_ADDRESS };
      case 'check_address': {
        const typed = String(command.destination || '').trim();
        if (!typed) throw new Error('Enter a Bitcoin address.');
        if (!/^tb1[a-z0-9]{20,}$/.test(typed)) throw new Error('That isn’t a Bitcoin address. Check it and try again.');
        return { address: typed };
      }
      case 'review_payment': {
        const amount = Number(command.amount_sats);
        if (!String(command.destination || '').trim()) throw new Error('Enter a Bitcoin address.');
        if (!amount) throw new Error('Enter an amount.');
        const review = { review_id: hex(reviews.size + 50), network: 'signet', destination: command.destination, amount_sats: amount, fee_sats: 155, total_sats: amount + 155 };
        reviews.set(review.review_id, review); return review;
      }
      case 'confirm_payment': { await wait(500); const review = reviews.get(command.review_id)!; return pay({ kind: 'sent', sats: review.amount_sats, daysAgo: 0, confirmed: false }); }
      case 'reject_payment': return {};
      case 'monthly': {
        await wait(500);
        if (command.action === 'authorization') { world.vault!.left = Math.max(0, (world.vault!.left ?? 0) - 1); world.vault!.sats -= world.vault!.monthly ?? 0; return pay({ kind: 'received', sats: world.vault!.monthly ?? 0, daysAgo: 0, confirmed: false }); }
        world.vault!.left = 0; changed(); return { txid: txid(71) };
      }
      case 'initiate_emergency': case 'cancel_emergency': await wait(500); return { txid: txid(72) };
      case 'withdraw_emergency': throw new Error('It’s too early for this. Bitcoin will only accept it once its waiting period has passed.');
      case 'apply_soft_limit': await wait(500); return { txid: txid(73) };
      case 'setup_vault': world.vault = { sats: 0 }; return { config: config(world), backup: { kind: 'backup-proposal' } };
      case 'store_backup': case 'export_backup': return {};
      case 'propose_policy': case 'refresh_policy': return {
        monthly_limit_sats: command.monthly_limit_sats ?? world.vault?.monthly ?? 0, emergency_access_limit_sats: command.emergency_access_limit_sats ?? world.vault?.emergency ?? 0,
      };
      case 'activate_policy': {
        const limits = command.approval?.request ?? {};
        world.vault = { ...world.vault!, monthly: limits.monthly_limit_sats ?? world.vault!.monthly ?? 0, emergency: limits.emergency_access_limit_sats ?? world.vault!.emergency ?? 0, left: 12 };
        changed(); return {};
      }
      case 'propose_sweep': case 'propose_backup': return {};
      case 'descriptors': return { wallet: WALLET_DESCRIPTOR.replace('/<0;1>/*', '/<0;1>/*'), vault: world.vault ? { vault: config(world).vault_descriptor, connectors: `tr(${PHONE_KEY},pk(${hex(9)}))#x4d9s0ae` } : null };
      // The test phrase every wallet developer knows: it holds nothing.
      case 'recovery_phrase': return { words: [...Array(23).fill('abandon'), 'art'].join(' ') };
      case 'recovery_source': return config(world);
      case 'outbox': return { messages: [] };
      default: throw new Error('This isn’t wired up on the design page.');
    }
  }
  return { role: 'wallet', execute, watch: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
}

// A signer for the design page: found at once, it answers what setting up a vault and setting
// its rules ask of it. `hold` stops where a story wants to stay: before a signer is found, or
// while the person reads a request (to make a vault, or to set its rules) on the signer's screen.
export function fixtureSigner(hold?: 'finding' | 'approving' | 'reviewing', pace: Pace = { quick: false }): Tap {
  const wait = waiter(pace);
  return {
    answer: () => () => {},
    async connect() {
      if (hold === 'finding') return never();
      await wait(900);
      return {
        close() {},
        async request(message: ProtocolMessage): Promise<ProtocolMessage> {
          await wait(700);
          switch (message.kind) {
            case 'signer-hello': return { kind: 'signer-identity', body: { version: 1, kind: 'hww-public-key', network: 'signet', vault_pubkey: SIGNER_KEY } };
            case 'vault-setup': if (hold === 'approving') return never(); return { kind: 'vault-accepted', body: { vault_address: VAULT_ADDRESS, backup: { kind: 'backup-approved' } } };
            case 'policy-proposal': if (hold === 'reviewing') return never(); await wait(1200); return { kind: 'policy-approved', body: { request: message.body } };
            case 'backup-proposal': return { kind: 'backup-approved', body: {} };
            default: return never();
          }
        },
      };
    },
  };
}
