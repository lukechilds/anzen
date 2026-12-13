// The design page's storyboard: every screen worth looking at, as a made-up wallet and the
// presses that reach the screen from the moment the app opens. Each phone on the page is the app
// itself, so a story says where to go and what to notice, never what the screen looks like.
import { FRIEND_ADDRESS, World, paymentLabel } from './fixtures';

// One thing a person does: press what is labelled so, switch place, type into a field, or wait
// until something labelled so is there.
export type Step = { press: string } | { place: 'Wallet' | 'Vault' } | { type: string; into: string } | { until: string };
export type Story = {
  title: string;
  // What to notice, under the phone.
  about: string;
  world: World;
  steps?: Step[];
  // Where the signer stops: before it is found, or while its owner reads the request.
  signer?: 'finding' | 'approving' | 'reviewing';
  // The device's check does not pass: the app stays locked.
  stranger?: boolean;
};
export type Chapter = { title: string; about: string; stories: Story[] };

const BTC = 100_000_000;
const spending: World['wallet'] = { payments: [
  { kind: 'received', sats: 0.012 * BTC, daysAgo: 0.2 },
  { kind: 'sent', sats: 0.0041 * BTC, daysAgo: 1.3, fee: 212 },
  { kind: 'received', sats: 0.05 * BTC, daysAgo: 4 },
  { kind: 'sent', sats: 0.0009 * BTC, daysAgo: 9, fee: 141 },
  { kind: 'received', sats: 0.0305 * BTC, daysAgo: 16 },
  { kind: 'sent', sats: 0.015 * BTC, daysAgo: 31, fee: 180 },
] };
const empty: World['wallet'] = { payments: [] };
const savings: World['vault'] = { sats: 2.1 * BTC, monthly: 0.05 * BTC, emergency: 0.25 * BTC, left: 9 };
const unruled: World['vault'] = { sats: 2.1 * BTC };
const open: Step[] = [{ place: 'Vault' }, { press: 'Unlock vault' }];
const to: Step[] = [{ press: '↑ Send' }, { type: FRIEND_ADDRESS, into: 'Destination address' }];
const howMuch: Step[] = [...to, { press: 'Next' }, ...['0', 'Point', '0', '0', '2', '5'].map(key => ({ press: key }))];

// The phone at the head of the page, to use freely.
export const live: Story = { title: 'Wallet and vault', about: '', world: { wallet: spending, vault: savings } };

export const chapters: Chapter[] = [
  { title: 'The views', about: 'Two places and one switch between them. The wallet is the valley at dawn. The vault is the peak at night, and the aurora comes in once it is open.', stories: [
    { title: 'Onboarding', about: 'Night over the hills. One sentence, three plain promises and one button.', world: { wallet: null } },
    { title: 'Wallet', about: 'No tab bar and no row of round buttons. The latest payments sit under the balance, with Send and Receive under your thumb. The two icons at the top left are the way to the vault, the pill under the balance names where you are, and settings is always at the top right.', world: { wallet: spending, vault: savings } },
    { title: 'Vault, locked', about: 'The hills have become the peak, grey under the stars. One button along the bottom. The switch and settings are exactly where they were on the wallet.', world: { wallet: spending, vault: savings }, steps: [{ place: 'Vault' }] },
    { title: 'Vault, open', about: 'The vault’s rules in two groups: what this phone can take alone, and what needs the signer. Add and Take out along the bottom. There is no lock button: the vault locks itself when you leave it.', world: { wallet: spending, vault: savings }, steps: open },
  ] },
  { title: 'First run', about: 'Nothing to type and nothing to write down. The wallet is made the moment you ask for it, and the sun comes up when it is there.', stories: [
    { title: '1. Welcome', about: 'What a wallet here is, said before one is made: where its key lives, what opens it, and where it is saved.', world: { wallet: null } },
    { title: '2. Making the wallet', about: 'The three steps tick off as they happen. It takes a moment.', world: { wallet: null, making: true }, steps: [{ press: 'Create my wallet' }] },
    { title: '3. Ready', about: 'Full dawn. The wallet is empty, so Receive is the white button and the card says what to do first.', world: { wallet: null }, steps: [{ press: 'Create my wallet' }, { until: '↓ Receive' }] },
    { title: 'A saved wallet is found', about: 'A new phone on the same Apple Account is offered the wallet its owner already has, before it makes another.', world: { wallet: null, saved: [{ fingerprint: '3420cfb5', daysAgo: 41 }] } },
    { title: 'Restored', about: 'The same wallet and its payments, after Face ID.', world: { wallet: null, saved: [{ fingerprint: '3420cfb5', daysAgo: 41 }] }, steps: [{ press: 'Restore wallet 3420cfb5' }] },
  ] },
  { title: 'Receive', about: 'Getting bitcoin in. The address is shown once, large, in groups you can read aloud.', stories: [
    { title: '1. Your address', about: 'A code to scan, and the address in groups of four with the start and the end brightest, since those are what people check.', world: { wallet: spending }, steps: [{ press: '↓ Receive' }] },
    { title: '2. On its way', about: 'A payment shows as soon as it is seen. The amount waits in the pill until the network confirms it, then joins the balance.', world: { wallet: { payments: [{ kind: 'received', sats: 0.012 * BTC, daysAgo: 0, confirmed: false }, ...spending!.payments.slice(1)] } } },
  ] },
  { title: 'Send', about: 'Who, how much, check, go. Four screens, one decision on each.', stories: [
    { title: '1. Who to', about: 'Pasted, not typed. Once it is in, the address is shown the same way as your own, so the two can be compared by eye.', world: { wallet: spending }, steps: to },
    { title: '2. How much', about: 'The amount where the balance normally sits, so the screen keeps its shape. What you have is in the pill underneath.', world: { wallet: spending }, steps: howMuch },
    { title: '3. Check', about: 'Everything that will happen, including what you will have left. The fee is in sats because that is the honest size of it.', world: { wallet: spending }, steps: [...howMuch, { press: 'Review payment' }] },
    { title: '4. Sent', about: 'One line says where it went and how long it takes.', world: { wallet: spending }, steps: [...howMuch, { press: 'Review payment' }, { press: 'Confirm and send' }] },
  ] },
  { title: 'Set up the vault', about: 'Before there is a vault there is no mountain, only the hills at night. Setting it up is one meeting with the signer.', stories: [
    { title: '1. What a vault is', about: 'The whole model in three lines, each with the keys it takes. Nothing here mentions how it works underneath.', world: { wallet: spending }, steps: [{ place: 'Vault' }] },
    { title: '2. Find the signer', about: 'No menus or pairing codes. Wake it, hold it close, and the phone finds it.', world: { wallet: spending }, steps: [{ place: 'Vault' }, { press: 'Set up vault' }], signer: 'finding' },
    { title: '3. One approval', about: 'The phone shows what the signer will show, so there is something to compare: the address of the vault the two of them make.', world: { wallet: spending }, steps: [{ place: 'Vault' }, { press: 'Set up vault' }], signer: 'approving' },
    { title: '4. The vault is ready', about: 'One meeting does all of it: the signer’s key, the vault, and the phone’s recovery backup.', world: { wallet: spending }, steps: [{ place: 'Vault' }, { press: 'Set up vault' }, { until: 'Done' }] },
    { title: '5. An empty vault', about: 'The peak under the aurora, with nothing in it yet and one thing to do.', world: { wallet: spending, vault: { sats: 0 } }, steps: open },
    { title: '6. Add savings', about: 'The vault’s own address, to pay into from anywhere, or straight from this phone’s wallet.', world: { wallet: spending, vault: { sats: 0 } }, steps: [...open, { press: 'Add' }] },
  ] },
  { title: 'Set the vault’s rules', about: 'Two numbers decide what this phone can do without the signer: a monthly allowance, and one larger amount for an emergency.', stories: [
    { title: '1. Two numbers', about: 'Each can be stepped up or down, or typed. What they come to over the year is said beneath them.', world: { wallet: spending, vault: unruled }, steps: [...open, { press: 'Set monthly allowance' }] },
    { title: '2. The year in plain words', about: 'What you are agreeing to, with the worst case stated as a number.', world: { wallet: spending, vault: unruled }, steps: [...open, { press: 'Set monthly allowance' }, { press: 'Review rules' }] },
    { title: '3. Signing the year ahead', about: 'The signer shows the same numbers. It approves once and signs all twelve months in advance, which is why taking an allowance later never needs it.', world: { wallet: spending, vault: unruled }, steps: [...open, { press: 'Set monthly allowance' }, { press: 'Review rules' }, { press: 'Continue on signer' }], signer: 'reviewing' },
    { title: '4. Set for a year', about: 'Back on the vault with the rules in place: twelve months of allowance, and the date to renew by.', world: { wallet: spending, vault: unruled }, steps: [...open, { press: 'Set monthly allowance' }, { press: 'Review rules' }, { press: 'Continue on signer' }, { until: 'Monthly allowance' }] },
  ] },
  { title: 'Take from the vault', about: 'What this phone can take on its own, and what needs the signer.', stories: [
    { title: 'This month’s allowance', about: 'The phone takes it alone: the signer already signed it. Giving up what is left of the year is here too.', world: { wallet: spending, vault: savings }, steps: [...open, { press: 'Monthly allowance' }] },
    { title: 'Emergency access', about: 'One larger amount for this phone alone, a week after it is started. It can be cancelled during the week.', world: { wallet: spending, vault: savings }, steps: [...open, { press: 'Emergency access' }] },
    { title: 'Any amount, with the signer', about: 'Both keys together move anything, straight away.', world: { wallet: spending, vault: savings }, steps: [...open, { press: 'Move all vault funds' }] },
    { title: 'Ways to take out', about: 'What this phone can take alone, and what needs the signer, in one list.', world: { wallet: spending, vault: savings }, steps: [...open, { press: 'Take out' }] },
    { title: 'Renew for another year', about: 'The same two numbers again. Renewing also restarts the year after which the signer could act alone.', world: { wallet: spending, vault: savings }, steps: [...open, { press: 'Annual renewal' }] },
  ] },
  { title: 'Settings and safety', about: 'Where the keys are, what to do when a device is lost, and what the app shows a stranger.', stories: [
    { title: 'Settings', about: 'This phone’s own: where its keys are saved, the recovery phrase, and a descriptor for watching the wallet from elsewhere.', world: { wallet: spending, vault: savings }, steps: [{ press: 'Settings' }] },
    { title: 'Settings, vault locked', about: 'Opened over the locked vault, Settings is still this phone’s own. The vault’s settings wait until the vault is open.', world: { wallet: spending, vault: savings }, steps: [{ place: 'Vault' }, { press: 'Settings' }] },
    { title: 'Vault settings', about: 'The rules, the recovery backup, what to do about a lost device, and descriptors for watching the vault.', world: { wallet: spending, vault: savings }, steps: [...open, { press: 'Settings' }] },
    { title: 'Lost a device', about: 'Three cases in plain words: the signer, the phone, or both.', world: { wallet: spending, vault: savings }, steps: [...open, { press: 'Settings' }, { press: 'Lost a device?' }] },
    { title: 'All payments', about: 'See all opens every payment on a page of its own. The wallet’s own screen never scrolls: it keeps the latest four just above the buttons.', world: { wallet: spending, vault: savings }, steps: [{ press: 'See all' }] },
    { title: 'A payment', about: 'Tap a payment in the list: what it changed, whether it is confirmed, and the name the network knows it by.', world: { wallet: spending, vault: savings }, steps: [{ press: paymentLabel(1) }] },
    { title: 'Locked', about: 'Face ID did not pass, or the app sat untouched for a minute. Nothing of the wallet is on screen: the landscape turns to the welcome’s hills and night sky, under the name and one button. It turns back when Face ID passes.', world: { wallet: spending, vault: savings }, stranger: true },
  ] },
];
