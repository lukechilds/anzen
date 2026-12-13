import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import SavedMessages from './SavedMessages';
import { parseEncryptedBackup } from './fileExchange';
import { ActivityIndicator, Animated, AppState, BackHandler, Easing, LayoutAnimation, PanResponder, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useInsets } from './ui/insets';
import { FocusContext, Text, TextInput } from './ui/Text';
import { useKeyboardReveal } from './ui/keyboardReveal';
import { Sheet, SheetHost } from './ui/Sheet';
import { Landscape, LandscapeFade, Scene, Scrub } from './ui/Landscape';
import { Arrive, BigAmount, Card, CardHeading, CardLink, Cta, GlyphName, Orb, Pill, PlaceNote, PlacePill, Row, Section, h } from './Home';
import { Entry, Payment, Receive, SendAmount, SendCheck, SendTo, Sent, entrySats } from './WalletFlows';
import { PlaceSwitch } from './ui/PlaceSwitch';
import { explain } from './ui/placeNote';
import { AmountContext, Unit, amounts, dollars, usePrice } from './price';
import { recall, remember } from './ui/remember';
import { idleFor, touched } from './ui/activity';
import { OwnerContext } from './ui/owner';
import { EdgeBar, TopBlur } from './ui/EdgeBar';
import { Frost, liquid } from './ui/Glass';
import { PasteButton } from './ui/PasteButton';
import { haptics } from './ui/haptics';
import { authenticationName } from './ui/authenticate';
import Svg, { Path } from 'react-native-svg';
import { DarkEffects, DeviceStatus, Icon, IconName, TopFade } from './DarkChrome';
import { Activity, Grouped, MenuRow } from './DarkSurfaces';
import AddressCard, { AddressLines } from './AddressCard';
import Descriptors from './Descriptors';
import RecoveryPhrase from './RecoveryPhrase';
import ForgetVault from './ForgetVault';
import Benchmarks, { BenchmarkRunner } from './Benchmarks';
import { VaultSettings } from './VaultControls';
import { PolicyEditor } from './VaultControls';
import { DECLINED, TapArt, TapPurpose, TapState } from './Tap';
import { AddSavings, Allowance, Emergency, LostDevice, MoveAll, Rules, RulesReview, Saved, SignerPage, SignerShows, TakeOut } from './VaultFlows';
import SignerDevice from './SignerDevice';
import { useSimulatedFaceId } from './FaceId';
import { Code, Note, Page, Pager, Review } from './SignerScreens';
import { colors, fonts, formatBtc, styles as s } from './theme';
import { Deliver, DeviceTransport, JsonObject, ProtocolMessage, SignerLink, Tap, TransferResult, signerBound } from './transport';

type Props = {
  network?: 'regtest' | 'bitcoin' | 'signet';
  transport: DeviceTransport;
  incoming: ProtocolMessage | null;
  dismissIncoming: () => void;
  deliver: Deliver;
  // The Bluetooth link to the signer. Without it, messages travel as files.
  tap?: Tap;
  // The signer cannot protect the phone's recovery backup (a Ledger or a Trezor, for now), so a vault is
  // complete without one. Losing the phone then leaves only the signer's own delayed recovery.
  signerKeepsNoBackup?: boolean;
  saveBackup?: (backup: JsonObject) => Promise<TransferResult>;
  cloudBackup?: JsonObject | null;
  // Asks the owner to confirm it's them (Face ID or passcode) before the app opens, the vault
  // opens or money moves. Without it, the browser emulator plays a simulated Face ID check.
  authenticate?: () => Promise<boolean>;
  // GPU vanity-search benchmarks, shown in the wallet's settings.
  benchmark?: BenchmarkRunner;
  // This device's own settings (network, hardware wallet mode), from the native app: in the
  // wallet's settings, and behind a link on the signer.
  deviceSettings?: React.ReactNode;
  // Sheets of the surrounding app's own, presented with this one's.
  sheets?: React.ReactNode;
  // How long without a touch or a keystroke before the app asks for its owner again and, if
  // they aren't there, locks. Unset, it never does (the emulator, unless asked to).
  idleLockMs?: number;
  // What a bitcoin is worth in dollars, where the app should not look it up (the design page,
  // whose made-up wallets should not change from one day to the next).
  price?: number;
  // How long after the vault was last open it opens again without asking. The design page's live
  // phone sets none, so that going to the vault always shows it locked first.
  vaultGraceMs?: number;
};
// A wallet the platform has saved (on an iPhone, in iCloud Keychain), by what is public about it.
type SavedWallet = { name: string; saved_at: number; fingerprint: string; vault_pubkey: string; current: boolean };
type Kind = ProtocolMessage['kind'];
type ReviewKind = 'policy' | 'sweep' | 'backup' | 'offline-action' | 'restore' | 'rotation' | 'rotation-adoption' | 'share-vault';
// These finish only after the phone's transaction confirms, so the phone offers them later.
const deferred: Kind[] = ['phone-rotation-completed'];
const purposeOf = (kind: Kind): TapPurpose => kind === 'signer-hello' ? 'setup'
  : kind === 'recovery-vault-request' ? 'recover' : deferred.includes(kind) ? 'finish' : 'approve';
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
// How long the app can be away before its owner is asked for again.
const RELOCK_AFTER_MS = 30_000;
// How long after the vault was last open it opens again by itself on going back to it, without
// the locked screen or the owner's check, as long as the app has stayed in front since (putting
// the app away, as locking the phone does, ends it).
const VAULT_GRACE_MS = 5 * 60_000;
const btc = (sats: number = 0) => formatBtc(sats);
// The signer's round display is small: the same review layout, set tighter.
const r = { ...s, ...StyleSheet.create({
  heading: { ...s.heading, fontSize: 18, lineHeight: 23, marginTop: 10, marginBottom: 6 },
  row: { ...s.row, paddingVertical: 11 },
  rowValue: { ...s.rowValue, fontSize: 18, marginTop: 3 },
  subtext: { ...s.subtext, fontSize: 11.5, lineHeight: 17, marginVertical: 8 },
  tiny: { ...s.tiny, fontSize: 10.5, lineHeight: 15 },
  mono: { ...s.mono, fontSize: 10, lineHeight: 15 },
  errorText: { ...s.errorText, fontSize: 11, lineHeight: 16 },
}) };

// The signer's idle mark: radio waves, mint while a phone is connected.
function Waves({ on }: { on: boolean }) {
  const tint = on ? colors.mint : 'rgba(255,255,255,.55)';
  return <Svg width={34} height={34} viewBox="0 0 24 24" fill="none" stroke={tint} strokeWidth={1.6} strokeLinecap="round" accessibilityElementsHidden>
    <Path d="M8.5 9a4.5 4.5 0 0 1 0 6M12 6.5a8 8 0 0 1 0 11M15.5 4a11.5 11.5 0 0 1 0 16"/><Path d="M5 12h.01" strokeWidth={2.6}/>
  </Svg>;
}

// The landscape, with the drag between its scenes kept to itself: following a finger redraws
// the land at every move, and none of the app around it.
type LandscapeHandle = { scrub: (scrub: Scrub) => void };

// The app's name, at the top of the welcome and of the locked screen.
const wordmark = { color: '#fff', fontSize: 24, fontWeight: '800', letterSpacing: -1.2 } as const;

// What the locked screen says over its landscape: the app's name, and one button that asks for
// the owner again. It fades in once a check has not passed, and out when one does.
function LockFace({ shown, top, bottom, onUnlock }: { shown: boolean; top: number; bottom: number; onUnlock: () => void }) {
  const [present, setPresent] = useState(shown);
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (shown) setPresent(true);
    Animated.timing(opacity, { toValue: shown ? 1 : 0, duration: shown ? 420 : 200, delay: shown ? 180 : 0, easing: Easing.out(Easing.quad), useNativeDriver: true })
      .start(({ finished }) => { if (finished && !shown) setPresent(false); });
  }, [shown]);
  if (!shown && !present) return null;
  return <Animated.View pointerEvents={shown ? 'box-none' : 'none'} aria-hidden={!shown} style={[StyleSheet.absoluteFill, { zIndex: 85, opacity }]}>
    <Text style={[wordmark, { position: 'absolute', left: 0, right: 0, top, textAlign: 'center' }]}>anzen</Text>
    {/* The button goes at once: the wallet's own buttons arrive where it was. */}
    {shown && <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingBottom: bottom, flexDirection: 'row' }}>
      <Cta title="Unlock" icon="face" onPress={onUnlock}/>
    </View>}
  </Animated.View>;
}

// With `fade`, the copy of it over the screen's content that what scrolls under the top bar and
// the bottom buttons fades into.
// `leans`: on the wallet's and the vault's own screens the camera moves a little with the way the
// phone is held (on a phone).
function LandscapeHost({ scene, ref, fade, leans, soft = false }: { scene: Scene; ref: React.Ref<LandscapeHandle>; fade?: { top: number; bottom: number }; leans: boolean; soft?: boolean }) {
  const [scrub, setScrub] = useState<Scrub>(null);
  React.useImperativeHandle(ref, () => ({ scrub: setScrub }), []);
  return fade ? <LandscapeFade scene={scene} scrub={scrub} leans={leans} {...fade}/> : <Landscape scene={scene} scrub={scrub} leans={leans} soft={soft}/>;
}

// Replaces a refresh button: appears only when live updates need the user. A failed background
// refresh shows why with Retry; a regtest wallet left far behind by time travel offers Catch up.
function SyncStatus({ error, behind, busy, onSync }: { error?: string; behind?: number | null; busy: boolean; onSync: () => void }) {
  if (!error && !behind) return null;
  const action = error ? 'Retry' : 'Catch up';
  return <View testID="sync-status" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 10, paddingHorizontal: 12 }}>
    <Text style={[s.tiny, { flexShrink: 1, textAlign: 'center' }]} numberOfLines={3}>
      {error ? `Couldn’t update · ${error}` : `${behind!.toLocaleString('en-US')} blocks behind`}
    </Text>
    <Pressable accessibilityRole="button" accessibilityLabel={action} disabled={busy} onPress={onSync} style={({ pressed }) => ({ opacity: busy ? .4 : pressed ? .7 : 1 })}>
      <Text style={[s.tiny, { color: colors.mint, fontWeight: '600' }]}>{action}</Text>
    </Pressable>
  </View>;
}

export function Button({ title, onPress, primary = false, danger = false, disabled = false }: {
  title: string; onPress: () => void; primary?: boolean; danger?: boolean; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [s.button, primary && s.primary, danger && s.danger, { opacity: disabled ? .4 : pressed ? .7 : 1 }]}>
    <Text style={[s.buttonText, primary && s.primaryText, danger && s.dangerText]}>{title}</Text>
  </Pressable>;
}
function Field({ label, value, onChange, numeric = false }: { label: string; value: string; onChange: (s: string) => void; numeric?: boolean }) {
  return <><Text style={s.label}>{label}</Text><TextInput accessibilityLabel={label} value={value} onChangeText={onChange}
    style={s.input} keyboardType={numeric ? 'number-pad' : 'default'} autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off"
    returnKeyType="done" clearButtonMode="while-editing" /></>;
}

export default function AnzenApp({ transport, incoming, dismissIncoming, deliver, tap, saveBackup, cloudBackup, authenticate: deviceAuthenticate, network = 'regtest', benchmark, deviceSettings, sheets: hostSheets, idleLockMs, price: fixedPrice, vaultGraceMs = VAULT_GRACE_MS, signerKeepsNoBackup = false }: Props) {
  const signer = transport.role === 'signer';
  const [identity, setIdentity] = useState<JsonObject | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [tab, setTab] = useState<'wallet' | 'vault'>('wallet');
  const [page, setPage] = useState('home');
  const [vaultVisible, setVaultVisible] = useState(false);
  const [revealError, setRevealError] = useState('');
  const faceId = useSimulatedFaceId();
  const authenticate = deviceAuthenticate ?? (Platform.OS === 'web' ? faceId.authenticate : undefined);
  // An existing wallet stays covered until its owner is confirmed. So does a phone acting as the
  // signer; the emulator's signer stands for a hardware device, which has no Face ID.
  const guarded = Boolean(authenticate) && (!signer || Boolean(deviceAuthenticate));
  const [locked, setLocked] = useState(guarded);
  const [unlockFailed, setUnlockFailed] = useState(false);
  // On a device the wallet is covered while the app is put away, so the app switcher's picture of
  // it shows nothing, and it locks again once it has been away for a while.
  const [away, setAway] = useState(false);
  const leftAt = useRef(0);
  // The device's own check takes the screen for a moment, which the app sees as being put
  // away. While one is up, that is not a reason to hide the vault.
  const authenticating = useRef(false);
  const confirmOwner = async () => {
    if (!authenticate) return true;
    authenticating.current = true;
    try { return await authenticate(); }
    catch { return false; }
    // The app is told it is active again a moment after the check closes.
    finally { setTimeout(() => { authenticating.current = false; }, 600); }
  };
  // While the check is up the screen keeps its landscape, with nothing of the wallet on it. Only
  // once a check has not passed does it turn to the locked screen, and it stays that until one
  // does: asking again does not bring the wallet's landscape back in between.
  const unlocking = useRef(false);
  const unlock = async () => {
    if (unlocking.current) return;
    unlocking.current = true;
    try {
      if (await confirmOwner()) { setLocked(false); setUnlockFailed(false); } else setUnlockFailed(true);
    } finally { unlocking.current = false; }
  };
  // Anything that moves money, uses a key or changes what protects them needs the owner too.
  const owner = async (action: () => unknown) => { if (guarded && !await confirmOwner()) return false; await action(); return true; };
  const secure = async (action: () => unknown) => { await owner(action); };
  const opening = useRef(false);
  const [wallet, setWallet] = useState<JsonObject | null>(null);
  const [selectedActivity, setSelectedActivity] = useState<Activity | null>(null);
  const [vault, setVault] = useState<JsonObject | null>(null);
  const [pairing, setPairing] = useState<JsonObject | null>(null);
  const [paired, setPaired] = useState(false);
  // Bumped to read the session again, after the device's state changed under the app.
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const [backupStored, setBackupStored] = useState(false);
  // A vault is ready once it has its signer and, where the signer can protect one, its backup.
  const ready = paired && (backupStored || signerKeepsNoBackup);
  const [tapState, setTapState] = useState<TapState | null>(null);
  const [linked, setLinked] = useState(false);
  const [signerSettings, setSignerSettings] = useState(false);
  // A new phone gets its wallet straight away; this explains, once, how it is protected.
  // A new phone says what a wallet here is before making one; while it is made, the steps of
  // making it are ticked off, and the wallet is shown once the last has been.
  const [making, setMaking] = useState(0);
  // Whether this wallet's keys are saved beyond this phone (on an iPhone, in iCloud Keychain), as
  // Rust reports it; and saved wallets this phone could restore, while it is offering them.
  const [keyBackup, setKeyBackup] = useState<{ state: string; reason?: string } | null>(null);
  const [offer, setOffer] = useState<{ wallets: SavedWallet[]; late: boolean } | null>(null);
  // A signer's approval the phone could not finish with yet, e.g. before a timelock matures.
  const [retained, setRetained] = useState<ProtocolMessage | null>(null);
  const [review, setReview] = useState<JsonObject | null>(null);
  const [reviewKind, setReviewKind] = useState<ReviewKind>('policy');
  const [recoverySource, setRecoverySource] = useState<JsonObject | null>(null);
  const [recoveryTiming, setRecoveryTiming] = useState<JsonObject | null>(null);
  const [backupText, setBackupText] = useState('');
  const [restored, setRestored] = useState<JsonObject | null>(null);
  const [reviewMessage, setReviewMessage] = useState<JsonObject | null>(null);
  const [outgoing, setOutgoing] = useState<ProtocolMessage | null>(null);
  const [address, setAddress] = useState('');
  // Policy amounts as typed, in bitcoin.
  const [monthly, setMonthly] = useState('');
  const [emergency, setEmergency] = useState('');
  const [step, setStep] = useState('1');
  const [destination, setDestination] = useState('');
  // What has been typed as the amount to send, in the unit amounts are shown in, and what Rust
  // made of the address typed or pasted: a good one, or what is wrong with it.
  const [payment, setPayment] = useState('');
  const [checked, setChecked] = useState<{ address: string } | { problem: string } | null>(null);
  const [sentAs, setSentAs] = useState('');
  // What the signer's own screen will show for the request it is being asked to approve, so the
  // phone can show the same: the vault being set up, or the rules being set.
  const [signerShows, setSignerShows] = useState<(SignerShows & { of: 'setup' | 'policy' | 'restore' }) | null>(null);
  const [paymentReview, setPaymentReview] = useState<JsonObject | null>(null);
  const [recoveredPayment, setRecoveredPayment] = useState<JsonObject | null>(null);
  const [softLimit, setSoftLimit] = useState('1000000');
  const [moreMonthly, setMoreMonthly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [liveError, setLiveError] = useState<{ wallet?: string; vault?: string }>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const privacyGeneration = useRef(0);
  const screenScroll = useRef<ScrollView>(null);
  const signerScroll = useRef<ScrollView>(null);
  const keyboard = useKeyboardReveal(signer ? signerScroll : screenScroll);
  const insets = useInsets();
  const web = Platform.OS === 'web';
  // The home screens are laid out for a screen 390 points wide and scaled to this one.
  const [size, setSize] = useState({ width: 390, height: 844 });
  // The note that says what a wallet or a vault is, opened from the pill under the balance.
  const [note, setNote] = useState(false);
  // The wallet shows its latest payments; See all opens the rest out in place, to scroll through.
  // The page of every payment: how many of them are drawn so far (more as it is scrolled), and
  // where it was scrolled to, to come back to after looking at one.
  const [paymentsShown, setPaymentsShown] = useState(30);
  const paymentsAt = useRef(0);
  // How tall what a home screen scrolls is, to know whether any of it reaches under the buttons.
  const [contentTall, setContentTall] = useState(0);
  // The switch's thumb: 0 on the wallet, 1 on the vault, and in between while a finger drags.
  const side = useRef(new Animated.Value(0)).current;
  // What a home screen shows fades out under a drag, and in when it changes.
  const fade = useRef(new Animated.Value(1)).current;
  const land = useRef<LandscapeHandle>(null), landFade = useRef<LandscapeHandle>(null);
  // What a bitcoin is worth in dollars, shown beside amounts. Not on a signer, which stays offline, nor on regtest.
  const livePrice = usePrice(fixedPrice === undefined && !signer && network !== 'regtest');
  const price = fixedPrice ?? livePrice;
  const usd = (sats: number = 0) => dollars(sats, price);
  // How amounts are shown. Tapping the balance at the head of a screen moves on to the next way:
  // bitcoin, sats, then dollars where there is a price.
  const [unit, setUnit] = useState<Unit>(() => { const saved = recall().unit; return saved === 'sats' || saved === 'usd' ? saved : 'btc'; });
  // Every amount on the phone's screens follows that choice.
  const amount = amounts(unit, price), shown = amount.unit;
  // The choice is kept between launches.
  const nextUnit = () => { const next: Unit = shown === 'btc' ? 'sats' : shown === 'sats' && price !== null ? 'usd' : 'btc'; haptics.select(); setUnit(next); remember({ unit: next }); };
  // The balance in the chosen way, with the part that matters least set apart, and over it the
  // same amount another way: dollars over bitcoin or sats, bitcoin over dollars.
  const balanceParts = (sats: number) => {
    const bitcoin = `₿${formatBtc(sats)}`;
    if (shown === 'usd') { const [whole, cents] = usd(sats).split('.'); return { head: whole, tail: cents ? `.${cents}` : '', above: bitcoin, label: `${usd(sats)}, shown in dollars` }; }
    if (shown === 'sats') return { head: sats.toLocaleString('en-US'), tail: ' sats', above: usd(sats), label: `${sats.toLocaleString('en-US')} sats` };
    const [, head, tail] = /^(.*\.\d{4})(\d+)$/.exec(bitcoin) ?? [null, bitcoin, ''];
    return { head: head!, tail: tail!, above: usd(sats), label: `${bitcoin}, shown in bitcoin` };
  };
  // The scroll offset a screen rests at. (A home screen on iOS is inset below its top bar.)
  const rest = useRef(0);
  const toTop = (animated = false) => screenScroll.current?.scrollTo({ y: rest.current, animated });
  const pillRef = useRef<View>(null);
  // Dragging sideways across a home screen moves between the wallet and the vault. The land
  // follows the finger; letting go past the middle, or with a flick, finishes the move, and
  // otherwise it settles back. `live` is what the handlers need to know of the latest render.
  const live = useRef({ tab: 'wallet' as 'wallet' | 'vault', can: false, vaultScene: 'locked' as Scene, change: (_place: 'wallet' | 'vault') => {} });
  const dragging = useRef<{ to: 'wallet' | 'vault'; p: number } | null>(null);
  const settle = (place: 'wallet' | 'vault') => Animated.spring(side, { toValue: place === 'vault' ? 1 : 0, useNativeDriver: true, speed: 18, bounciness: 4 }).start();
  const finishDrag = (commit: boolean) => {
    const drag = dragging.current;
    dragging.current = null;
    if (!drag) return;
    land.current?.scrub(null); landFade.current?.scrub(null);
    if (commit) { haptics.select(); live.current.change(drag.to); }
    else { settle(live.current.tab); Animated.timing(fade, { toValue: 1, duration: 200, useNativeDriver: true }).start(); }
  };
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => live.current.can && Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.6 && (live.current.tab === 'wallet' ? g.dx < 0 : g.dx > 0),
    onPanResponderGrant: () => { dragging.current = { to: live.current.tab === 'wallet' ? 'vault' : 'wallet', p: 0 }; setNote(false); },
    onPanResponderMove: (_, g) => {
      const drag = dragging.current;
      if (!drag) return;
      const p = Math.min(1, Math.max(0, (drag.to === 'vault' ? -g.dx : g.dx) / 250));
      drag.p = p;
      const scrub: Scrub = { to: drag.to === 'vault' ? live.current.vaultScene : 'wallet', t: p };
      land.current?.scrub(scrub); landFade.current?.scrub(scrub);
      side.setValue(drag.to === 'vault' ? p : 1 - p);
      fade.setValue(Math.max(0, 1 - p * 2.4));
    },
    onPanResponderRelease: (_, g) => finishDrag(Boolean(dragging.current && (dragging.current.p > .4 || (Math.abs(g.vx) > .45 && dragging.current.p > .12)))),
    onPanResponderTerminate: () => finishDrag(false),
  })).current;
  // Pulling the wallet or the open vault down syncs it.
  const [refreshing, setRefreshing] = useState(false);
  // Whether the screen has scrolled, so its top fades what passes under the status bar.
  const [scrolled, setScrolled] = useState(false);
  // What this device calls its owner check, for the app's words about it.
  const [ownerCheck, setOwnerCheck] = useState('Face ID');
  useEffect(() => { void authenticationName().then(setOwnerCheck).catch(() => {}); }, []);
  const destinationInput = useRef<React.ComponentRef<typeof TextInput>>(null);
  // The open tap, if any: on the phone its link to the signer, on the signer the phone's
  // request waiting for an answer.
  const link = useRef<SignerLink | null>(null);
  const tapAbort = useRef<AbortController | null>(null);
  const tapMessage = useRef<ProtocolMessage | null>(null);
  // The signer's answer, kept until the phone has finished with it: retrying after a failed
  // broadcast reuses the approval instead of asking the signer again.
  const tapReply = useRef<ProtocolMessage | null>(null);
  const tapAfter = useRef<(() => void) | undefined>(undefined);
  const pendingReply = useRef<{ resolve: (message: ProtocolMessage) => void; reject: (error: Error) => void } | null>(null);
  // The page `go` last left: a way of taking out reached from the list of them goes back to it.
  const cameFrom = useRef('home');
  const go = (next: string) => {
    if (next === 'policy' && vault) {
      // Start from the current limits, or for a first policy from a share of the balance.
      const set = vault.config.monthly_limit_sats > 0;
      const round = (sats: number) => (Math.floor(sats / 10_000) / 10_000).toFixed(4);
      setMonthly(round(set ? vault.config.monthly_limit_sats : vault.balance_sats / 24));
      setEmergency(round(set ? vault.config.emergency_access_limit_sats : vault.balance_sats / 4));
    }
    cameFrom.current = page;
    // A page reached from a home screen slides in over it; reached from another page, it is there.
    setPage(next); setMoreMonthly(false); setError(''); setNotice(''); toTop();
  };
  useEffect(() => { if (cloudBackup) setBackupText(JSON.stringify(cloudBackup)); }, [cloudBackup]);
  // A received message is offered at the head of the screen. It is usually imported from
  // settings, further down: go back up to it, or nothing appears to have happened.
  useEffect(() => {
    if (!incoming) return;
    setSignerSettings(false);
    toTop(true);
    signerScroll.current?.scrollTo({ y: 0, animated: true });
  }, [incoming]);
  // Switching devices away mid-tap moves the phone away from its signer.
  useEffect(() => () => { tapAbort.current?.abort(); link.current?.close(); }, []);

  useEffect(() => {
    let active = true;
    setSessionLoaded(false);
    transport.execute({ method: 'session' }).then(async session => {
      if (!active) return;
      // A phone with no vault yet looks for wallets its owner's other phones saved: a new phone
      // offers them before making a wallet of its own, and one that already made an empty
      // wallet offers any it has not been shown before.
      let found: { wallets: SavedWallet[]; late: boolean } | null = null;
      if (!signer && !session.paired && !session.backup_stored) {
        try {
          const saved = await transport.execute({ method: 'key_backups', network });
          const seen = (recall().declinedBackups ?? '').split(',');
          const wallets = (saved.wallets as SavedWallet[]).filter(wallet => !wallet.current && !(session.identity && seen.includes(wallet.name)));
          if (saved.can_restore && wallets.length) found = { wallets, late: Boolean(session.identity) };
        } catch { /* Nowhere saves wallets on this device, or it can't be read now. */ }
        if (!active) return;
      }
      setOffer(found);
      setKeyBackup(session.key_backup ?? null);
      setIdentity(session.identity);
      if (session.identity && guarded) void unlock();
      else setLocked(false);
      setPaired(Boolean(session.paired || session.config));
      setBackupStored(Boolean(session.backup_stored));
      if (signer && session.config) setPairing(session.config);
    }).catch(e => { if (active) setError(String(e)); }).finally(() => { if (active) setSessionLoaded(true); });
    return () => { active = false; };
  }, [transport, sessionEpoch]);

  // When the vault was last open on screen, for opening it again soon after without the owner's check.
  const vaultSeenAt = useRef(0);
  const vaultFresh = () => Date.now() - vaultSeenAt.current < vaultGraceMs;
  // Presentation privacy only. Wallet operations/authorization are exclusively Rust-owned.
  const hideVault = () => { if (liveState.current.vaultVisible) vaultSeenAt.current = Date.now(); privacyGeneration.current += 1; setScrolled(false); setRevealError(''); setVaultVisible(false); setVault(null); setRecoveredPayment(null); setPage('home'); setTab('wallet'); setError(''); setNotice(''); };
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active' && !authenticating.current) hideVault();
      // The app was put away, as it is when the phone locks: the vault asks for its owner again.
      if (state === 'background' && !authenticating.current) vaultSeenAt.current = 0;
      if (!deviceAuthenticate) return;
      if (state === 'active') {
        setAway(false);
        if (leftAt.current && Date.now() - leftAt.current > RELOCK_AFTER_MS) { setPage('home'); setLocked(true); void unlock(); }
        leftAt.current = 0;
      } else if (!authenticating.current) {
        setAway(true);
        // From the first moment away: the app may be suspended before it hears it is in the background.
        if (!leftAt.current) leftAt.current = Date.now();
      }
    });
    return () => subscription.remove();
  }, []);

  // Left untouched for a while, the app asks for its owner again, as it does when it opens: it
  // is covered while the device's check is up, and stays locked if the check does not pass.
  // Something still running (a signer's review, a payment being sent) counts as being used.
  const idle = useRef({ identity: false, locked: false, working: false });
  idle.current = { identity: Boolean(identity), locked, working: busy || Boolean(tapState) };
  useEffect(() => {
    if (!idleLockMs || !guarded) return;
    touched();
    const web = Platform.OS === 'web' && typeof document !== 'undefined';
    if (web) { document.addEventListener('pointerdown', touched, true); document.addEventListener('keydown', touched, true); }
    const timer = setInterval(() => {
      const state = idle.current;
      if (state.working || authenticating.current || AppState.currentState !== 'active') { touched(); return; }
      if (!state.identity || state.locked || idleFor() < idleLockMs) return;
      touched();
      setLocked(true); void unlock();
    }, 1_000);
    return () => {
      clearInterval(timer);
      if (web) { document.removeEventListener('pointerdown', touched, true); document.removeEventListener('keydown', touched, true); }
    };
  }, [idleLockMs, guarded]);

  // Live updates: sync once on open, then again whenever the transport reports chain activity.
  // Background refreshes never set busy or show errors, so they cannot block or hide user
  // actions; the manual sync button still reports failures.
  //
  // The vault is read in the background too, from the moment the app opens, so that unlocking it
  // shows it at once instead of waiting on the chain. What was read is kept here, out of what is
  // on screen, and reaches the screen only once the owner has unlocked the vault.
  const vaultCache = useRef<JsonObject | null>(null);
  const liveState = useRef({ vaultVisible: false, ready: false, busy: false, running: false, again: false });
  liveState.current.vaultVisible = vaultVisible;
  liveState.current.ready = ready;
  liveState.current.busy = busy;
  // A device runs one command at a time. Never queue a background sync ahead of a user action:
  // a hint that arrives mid-action waits until the action finishes.
  useEffect(() => { if (!busy && liveState.current.again && !liveState.current.running) void refreshInBackground(); }, [busy]);
  async function refreshInBackground() {
    const state = liveState.current;
    if (state.running || state.busy) { state.again = true; return; }
    state.running = true;
    try {
      do {
        state.again = false;
        if (liveState.current.busy) { state.again = true; break; }
        const generation = privacyGeneration.current;
        try {
          setWallet(await transport.execute({ method: 'background_wallet_snapshot' }));
          setLiveError(current => ({ ...current, wallet: undefined }));
        } catch (e) { setLiveError(current => ({ ...current, wallet: e instanceof Error ? e.message : String(e) })); }
        if (!liveState.current.ready) continue;
        try {
          const next = await transport.execute({ method: 'vault_snapshot' });
          vaultCache.current = next;
          // Shown only if the vault is open now, and was not hidden while this was being read.
          if (liveState.current.vaultVisible && generation === privacyGeneration.current) { setVault(next); setLiveError(current => ({ ...current, vault: undefined })); }
        } catch (e) {
          if (liveState.current.vaultVisible && generation === privacyGeneration.current) setLiveError(current => ({ ...current, vault: e instanceof Error ? e.message : String(e) }));
        }
      } while (state.again);
    } finally { state.running = false; }
  }
  useEffect(() => {
    if (signer || !identity) return;
    void refreshInBackground();
    return transport.watch?.(() => void refreshInBackground());
  }, [transport, signer, identity?.vault_pubkey]);
  // A vault that has just become ready is read straight away.
  useEffect(() => { if (!signer && identity && ready) void refreshInBackground(); }, [ready]);

  async function run(command: JsonObject, after?: (value: JsonObject) => void) {
    if (busy) return;
    const generation = privacyGeneration.current;
    const stillVisible = () => generation === privacyGeneration.current;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await transport.execute(command);
      after?.(result);
      // Keep completed protocol results, but never reveal late private notices after hiding.
      if (!stillVisible()) { setNotice(''); setError(''); return result; }
      if (result.txid) {
        haptics.success();
        setNotice(`Sent · ${result.txid.slice(0, 8)}`);
        if (!signer && tab === 'wallet') {
          try { setWallet(await transport.execute({ method: 'wallet_snapshot' })); }
          catch (e) { if (stillVisible()) setError(`Transaction broadcast; balance refresh failed: ${String(e)}. Sync again to refresh the display.`); }
        }
      }
      return result;
    } catch (e) { haptics.failure(); if (stillVisible()) setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  const call = (command: JsonObject) => transport.execute(command);
  // Where a message goes. Phone to signer travels over an open tap; a signer's answer goes back
  // to the phone that asked. Anything else, or with no tap, is offered as a file.
  async function send(kind: Kind, body: JsonObject) {
    const next = { kind, body };
    if (signer) {
      const pending = pendingReply.current;
      if (pending) { pendingReply.current = null; pending.resolve(next); } else setOutgoing(next);
      return;
    }
    if (link.current && signerBound.includes(kind) && !deferred.includes(kind)) {
      await handleMessage(await link.current.request(next));
      return;
    }
    setOutgoing(next);
  }
  const progress = (text: string) => setTapState(current => current && { ...current, step: text });
  // Prepare a request in Rust, then take it to the signer: wait for a tap, send it, and handle
  // the answer, which can lead to further exchanges in the same tap.
  async function toSigner(prepare: () => Promise<ProtocolMessage>, after?: () => void) {
    if (busy || tapState) return;
    setBusy(true); setError(''); setNotice('');
    let request: ProtocolMessage;
    try { request = await prepare(); }
    catch (e) { setError(message(e)); setBusy(false); return; }
    if (!tap || !signerBound.includes(request.kind)) { setOutgoing(request); setBusy(false); after?.(); return; }
    tapMessage.current = request; tapReply.current = null; tapAfter.current = after;
    await connectAndSend();
  }
  async function connectAndSend() {
    const request = tapMessage.current;
    if (!request || !tap) return;
    const purpose = purposeOf(request.kind);
    const abort = new AbortController();
    tapAbort.current = abort;
    setBusy(true);
    try {
      if (tapReply.current) setTapState({ purpose, phase: 'working', step: 'Finishing' });
      else {
        setTapState({ purpose, phase: 'waiting' });
        const connected = await tap.connect(abort.signal);
        if (abort.signal.aborted) { connected.close(); return; }
        link.current = connected;
        setTapState(purpose === 'setup' ? { purpose, phase: 'working', step: 'Connected to your signer' } : { purpose, phase: 'review' });
        tapReply.current = await connected.request(request);
      }
      await handleMessage(tapReply.current);
      link.current?.close(); link.current = null; tapMessage.current = null; tapReply.current = null;
      haptics.success();
      setTapState(purpose === 'setup' ? { purpose, phase: 'done' } : null);
      tapAfter.current?.();
    } catch (e) {
      link.current?.close(); link.current = null;
      if (!abort.signal.aborted) { haptics.failure(); setTapState({ purpose, phase: 'failed', error: message(e) }); }
    } finally { setBusy(false); }
  }
  function cancelTap() {
    // The signer has already approved: keep its answer to finish with. A sheet the request came
    // from would cover the offer to finish and invite asking the signer again, so it closes; a
    // full page (signer recovery) shows the offer at its head and stays.
    if (tapReply.current) { setRetained(tapReply.current); if (vaultSheetLabels[page] || ['deposit', 'policy', 'policy-review'].includes(page)) setPage('home'); }
    tapAbort.current?.abort(); link.current?.close(); link.current = null; tapMessage.current = null; tapReply.current = null;
    setTapState(null); setBusy(false);
  }
  // Each uses this phone's vault key, so its owner is asked for before the signer is.
  const propose = (command: JsonObject, kind: Kind, after?: () => void) =>
    secure(() => toSigner(async () => ({ kind, body: await call(command) }), after));
  const setupVault = () => toSigner(async () => ({ kind: 'signer-hello', body: { network, phone: identity?.vault_pubkey } }));
  async function shareOutgoing() {
    if (!outgoing || busy) return;
    if (!signer && tap && signerBound.includes(outgoing.kind)) {
      const pending = outgoing;
      void toSigner(async () => pending, () => setOutgoing(null));
      return;
    }
    setBusy(true); setError('');
    const generation = privacyGeneration.current;
    try {
      const result = await deliver(outgoing);
      if (result === 'completed') setOutgoing(null);
      else if (generation === privacyGeneration.current) setNotice('File offered for sharing. Check that the other device received it; this message remains available to resend.');
    }
    catch (e) { if (generation === privacyGeneration.current) setError(`Sharing could not be confirmed: ${String(e)}. The message is still available to retry.`); }
    finally { setBusy(false); }
  }
  // What Rust says of the saved keys, read again after anything that makes or replaces them.
  const refreshKeyBackup = () => { transport.execute({ method: 'session' }).then(session => setKeyBackup(session.key_backup ?? null)).catch(() => {}); };
  const initialize = () => run({ method: 'initialize', network }, value => {
    setIdentity(value);
    if (signer && !tap) void send('signer-identity', value);
    if (!signer) refreshKeyBackup();
  });
  // Making a wallet: asked for on the welcome, by its one button. The steps tick off a beat
  // apart, the last of them only once the wallet is there, and then the wallet is shown.
  const createWallet = () => { setMaking(1); void initialize(); };
  useEffect(() => {
    if (!making) return;
    if (error) { setMaking(0); return; }
    if (making < 3 || (making === 3 && identity)) {
      const timer = setTimeout(() => setMaking(making === 3 ? 0 : making + 1), making === 3 ? 520 : 380);
      return () => clearTimeout(timer);
    }
  }, [making, Boolean(identity), error]);
  // The wallets an offer showed are not offered again, whichever was chosen, if any.
  const offerSeen = () => {
    const seen = (recall().declinedBackups ?? '').split(',').filter(Boolean);
    remember({ declinedBackups: [...new Set([...seen, ...(offer?.wallets ?? []).map(wallet => wallet.name)])].join(',') });
  };
  // Not restoring: a new phone makes its own wallet.
  const declineOffer = () => {
    if (!offer || busy) return;
    offerSeen(); setOffer(null); setError('');
  };
  const restoreSaved = (name: string) => void secure(() => run({ method: 'restore_key_backup', network, name }, value => {
    offerSeen();
    setIdentity(value); setOffer(null); setWallet(null); setNotice('Wallet restored.'); refreshKeyBackup();
  }));
  // From settings: look again for saved wallets this phone could take.
  const findSaved = () => void run({ method: 'key_backups', network }, saved => {
    const wallets = (saved.wallets as SavedWallet[]).filter(wallet => !wallet.current);
    if (!saved.can_restore) setError('A wallet with transactions or a vault can’t be replaced. Move its bitcoin out first.');
    else if (!wallets.length) setNotice('No other saved wallets found.');
    else { setOffer({ wallets, late: true }); setPage('home'); }
  });
  // Retry / Catch up: an explicit full sync, which also reports its own errors.
  const syncWallet = () => run({ method: 'wallet_snapshot' }, value => {
    setWallet(value); setLiveError(current => ({ ...current, wallet: undefined }));
  });
  const syncVault = () => {
    const generation = privacyGeneration.current;
    return run({ method: 'vault_snapshot' }, value => {
      if (generation === privacyGeneration.current) { setVault(value); setLiveError(current => ({ ...current, vault: undefined })); }
    });
  };
  // Unlocking the vault opens it: savings stay hidden until then, and hide again on leaving for
  // the wallet or leaving the app. The owner unlocks first where the device can ask.
  async function reveal() {
    if (opening.current) return;
    opening.current = true; setBusy(true); setRevealError('');
    const generation = privacyGeneration.current;
    try {
      // Open moments ago, with the app in front ever since: no need to ask again.
      if (!vaultFresh() && !await confirmOwner()) throw new Error('The vault stays locked.');
      // Already read in the background: show that at once, and bring it up to date behind.
      const cached = vaultCache.current;
      const value = cached ?? await call({ method: 'vault_snapshot' });
      vaultCache.current = value;
      if (generation === privacyGeneration.current) { setVault(value); setVaultVisible(true); }
      if (cached) void refreshInBackground();
    } catch (e) { if (generation === privacyGeneration.current) setRevealError(message(e)); }
    finally { opening.current = false; setBusy(false); }
  }
  const reviewRecovered = () => {
    const generation = privacyGeneration.current;
    return run({ method: 'review_recovered_wallet' }, value => {
      if (generation === privacyGeneration.current) setRecoveredPayment(value);
    });
  };
  function proposal(method = 'propose_policy') {
    const btcToSats = (text: string) => /^\d*\.?\d{0,8}$/.test(text.trim()) && text.trim() !== '.' ? Math.round(Number(text.trim() || '0') * 100_000_000) : NaN;
    const limits = method === 'propose_policy' ? { monthly_limit_sats: btcToSats(monthly), emergency_access_limit_sats: btcToSats(emergency) } : {};
    if (Object.values(limits).some(Number.isNaN)) { setError('Enter amounts in bitcoin, like 0.05.'); return; }
    setSignerShows(method === 'propose_policy' ? { of: 'policy', heading: 'Annual vault policy', lines: [
      ['Each month', amount.main(limits.monthly_limit_sats!)], ['In an emergency', limits.emergency_access_limit_sats ? amount.main(limits.emergency_access_limit_sats) : 'Off'], ['Until', rulesUntil],
    ] } : null);
    void propose({ method, ...limits }, 'policy-proposal', () => setPage('home'));
  }
  function requestRestore() {
    let backup: JsonObject;
    try { backup = parseEncryptedBackup(backupText); }
    catch (e) { setError(`Cannot read the encrypted cloud backup: ${String(e)}`); return; }
    // The signer shows which phone is asking for the old key: the two are compared before approving.
    setSignerShows({ of: 'restore', heading: 'This phone’s identity', code: identity?.vault_pubkey, note: 'Check your signer shows the same before you approve.' });
    void propose({ method: 'propose_restore', backup }, 'restore-proposal');
  }

  // The recovery backup goes to the cloud whenever it changes; there is nothing to export.
  async function saveToCloud() {
    if (!saveBackup) return;
    try { await saveBackup(await call({ method: 'export_backup' })); }
    catch { setNotice('Saving the recovery backup failed. Change it again from Vault settings to retry.'); }
  }
  // Every received message, by file or by tap, on either device. Rust validates each one;
  // this only routes it and shows what comes back. Throws so the sender learns of failure.
  async function handleMessage(received: ProtocolMessage) {
    const generation = privacyGeneration.current;
    const showPrivate = (nextPage?: string) => {
      if (generation !== privacyGeneration.current) return;
      setTab('vault');
      if (nextPage) setPage(nextPage);
    };
    const body = received.body;
    // A file can be opened on the wrong device. Say so, instead of whatever the other device's
    // handling would make of it.
    if (signer !== signerBound.includes(received.kind)) {
      throw new Error(signer ? 'This message is for your wallet. Open it on the phone that holds your wallet.' : 'This message is for your signer. Open it there.');
    }
    const reviewWith = async (method: string, kind: ReviewKind, args: JsonObject, keep = false) => {
      const value = await call({ method, ...args });
      setReview(value); setReviewKind(kind); if (keep) setReviewMessage(body);
    };
    const broadcast = (result: JsonObject) => { if (result.txid) setNotice(`Sent · ${result.txid.slice(0, 8)}`); };
    switch (received.kind) {
      // Signer: a phone asks who this is. A new signer creates its key on its first tap.
      case 'signer-hello': {
        // Setup needs a signer without a vault, or this phone's own when finishing an
        // interrupted setup. Refusing here keeps the phone from pairing with it.
        if (pairing && pairing.phone_vault_pubkey !== body.phone) throw new Error('This signer already protects another vault.');
        let own = identity;
        if (!own) { own = await call({ method: 'initialize', network }); setIdentity(own); }
        await send('signer-identity', own!); return;
      }
      case 'signer-identity':
        // A lost signer comes back from its own backup as the same key; a vault never changes signer.
        if (ready) throw new Error('This vault already has a signer.');
        progress('Creating your vault');
        {
          const setup = await call({ method: 'setup_vault', signer: body }); setPaired(true);
          setSignerShows({ of: 'setup', heading: 'Create a vault', address: setup.config.vault_address, note: 'Your vault’s address. The signer shows it too.' });
          await send('vault-setup', setup);
        }
        return;
      case 'vault-setup': {
        const accepted = await call({ method: 'accept_setup', config: body.config, backup: body.backup });
        setPairing(body.config); setPaired(true);
        await send('vault-accepted', accepted); return;
      }
      case 'vault-accepted':
        // A signer that keeps no backup has finished setup; one finishing a rotation only
        // confirms it switched vaults.
        if (!body.backup) { setNotice(signerKeepsNoBackup ? 'Vault set up. This signer keeps no recovery backup for your phone.' : 'Your signer now uses the new vault.'); return; }
        progress('Saving your recovery backup');
        await call({ method: 'store_backup', message: body.backup }); setBackupStored(true);
        await saveToCloud(); return;
      case 'recovery-vault-request':
        if (!pairing) throw new Error('This signer has no vault yet.');
        setReview({ vault_address: pairing.vault_address }); setReviewKind('share-vault'); return;
      case 'policy-proposal': await reviewWith('review_policy', 'policy', { request: body }); return;
      case 'sweep-proposal': await reviewWith('review_sweep', 'sweep', { request: body }); return;
      case 'sweep-approved': broadcast(await call({ method: 'activate_sweep', approval: body })); void refreshInBackground(); return;
      case 'recovery-vault': setRecoverySource(await call({ method: 'import_recovery_bundle', bundle: body })); showPrivate('signer-recovery'); return;
      case 'offline-action-proposal': await reviewWith('review_offline_action', 'offline-action', { request: body }); return;
      case 'offline-action-approved': broadcast(await call({ method: 'activate_offline_action', approval: body })); void refreshInBackground(); return;
      case 'restore-proposal': await reviewWith('review_restore', 'restore', { request: body }); return;
      case 'restore-approved':
        setRestored(await call({ method: 'store_restored_key', message: body })); showPrivate();
        setNotice('Old phone key recovered into encrypted storage. Your new wallet key is unchanged.'); return;
      case 'phone-rotation-proposal': await reviewWith('review_phone_rotation', 'rotation', { request: body }, true); return;
      case 'phone-rotation-approved': {
        const completed = await call({ method: 'activate_rotation', approval: body });
        await saveToCloud();
        setPaired(true); setBackupStored(true); setRestored(null); setRecoverySource(null); vaultCache.current = null; setVault(null); setVaultVisible(false); showPrivate('home');
        await send('phone-rotation-completed', completed);
        setNotice('Vault rotation broadcast. Once it confirms, finish on your signer.'); return;
      }
      case 'phone-rotation-completed': setReview(body); setReviewKind('rotation-adoption'); return;
      case 'backup-proposal': await reviewWith('review_backup', 'backup', { message: body }, true); return;
      case 'backup-approved': {
        const value = await call({ method: 'store_backup', message: body });
        setBackupStored(true); await saveToCloud();
        setVault(previous => previous ? { ...previous, recovery_backup_stored: value.stored } : previous);
        setNotice('Recovery backup saved.'); return;
      }
      case 'policy-approved':
        await call({ method: 'activate_policy', approval: body });
        setNotice('Allowance approved.'); void refreshInBackground(); return;
      default: throw new Error('Unsupported Anzen protocol message. Check that both devices use a compatible app version.');
    }
  }
  async function finishRetained() {
    if (!retained || busy) return;
    setBusy(true); setError(''); setNotice('');
    try { await handleMessage(retained); setRetained(null); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  // A message received as a file: opening it is the user's go-ahead to process it.
  async function importMessage() {
    if (!incoming || busy) return;
    const received = incoming;
    setBusy(true); setError(''); setNotice('');
    try { await handleMessage(received); dismissIncoming(); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  // The signer side of a tap: handle the phone's request, and answer once there is a reply,
  // which may wait for the user's approval. The phone moving away abandons the request.
  const handleRef = useRef(handleMessage);
  handleRef.current = handleMessage;
  const decline = () => { const pending = pendingReply.current; pendingReply.current = null; pending?.reject(new Error(DECLINED)); };
  useEffect(() => {
    if (!signer || !tap) return;
    return tap.answer((request, signal) => new Promise<ProtocolMessage>((resolve, reject) => {
      if (pendingReply.current) { reject(new Error('Your signer is busy with another request.')); return; }
      const finish = () => { signal.removeEventListener('abort', disconnect); setLinked(false); };
      const pending = { resolve: (reply: ProtocolMessage) => { finish(); resolve(reply); }, reject: (error: Error) => { finish(); reject(error); } };
      const disconnect = () => {
        if (pendingReply.current !== pending) return;
        pendingReply.current = null; setReview(null); setReviewMessage(null);
        pending.reject(new Error('The phone disconnected.'));
      };
      pendingReply.current = pending;
      signal.addEventListener('abort', disconnect);
      setLinked(true); setError(''); setNotice(''); setBusy(true);
      handleRef.current(request).catch(error => {
        if (pendingReply.current === pending) pendingReply.current = null;
        setError(message(error)); pending.reject(error instanceof Error ? error : new Error(String(error)));
      }).finally(() => setBusy(false));
    }));
  }, [signer, tap]);
  const inPrivate = signer || tab === 'vault';
  // Show or import this device's recovery phrase, in settings. Import only before vault setup.
  const recoveryPhrase = <RecoveryPhrase signer={signer} network={network} hasKeys={Boolean(identity)} canImport={!paired && !backupStored}
    busy={busy} run={run} secure={secure} backup={signer ? undefined : keyBackup} findSaved={signer || paired || backupStored ? undefined : findSaved} onImported={value => {
      setIdentity(value); setNotice('Recovery phrase imported.'); if (!signer) refreshKeyBackup();
      if (signer) { if (!tap) void send('signer-identity', value); }
      else setWallet(null);
    }}/>;
  // Forget this phone's vault, in settings: test networks only, and the wallet stays.
  const forgetVault = !signer && paired && network !== 'bitcoin' && <ForgetVault busy={busy} run={run} secure={secure} onForgotten={value => {
    setIdentity(value); setPaired(false); setBackupStored(false); vaultCache.current = null; setVault(null); setVaultVisible(false); setWallet(null);
    setRecoveredPayment(null); setNotice('Vault forgotten. Your wallet is unchanged.'); setSessionEpoch(epoch => epoch + 1);
  }}/>;
  // The wallet's flows are screens of their own over the landscape, not sheets (WalletFlows.tsx).
  const flow = Boolean(identity && !signer && tab === 'wallet' && ['receive', 'send', 'send-amount', 'confirm-send', 'sent', 'transaction'].includes(page));
  const vaultSheetLabels: Record<string, string> = { lost: 'Lost a device', 'saved-messages': 'Saved messages', settings: 'Vault settings', withdraw: 'Withdraw', monthly: 'Monthly allowance', emergency: 'Emergency access', sweep: 'Move vault funds' };
  // A sheet steps aside while the phone meets its signer, which is a screen of its own.
  // An open vault's settings are a page of their own, like this phone's; the rest are sheets.
  const vaultSettings = Boolean(identity && !signer && tab === 'vault' && vaultVisible && vault && page === 'settings');
  // Adding savings and setting the rules are screens over the landscape (VaultFlows.tsx).
  // Every payment the wallet has made or received, on a page of its own.
  const payments = Boolean(identity && !signer && tab === 'wallet' && page === 'payments');
  const vaultFlowPages = ['deposit', 'policy', 'policy-review', 'withdraw', 'monthly', 'emergency', 'sweep', 'lost', 'saved-messages'];
  const vaultFlow = Boolean(identity && !signer && tab === 'vault' && vaultVisible && vault && vaultFlowPages.includes(page));
  // The day new rules would run to: when the vault would next need renewing.
  const rulesUntil = new Date(Date.now() + (vault?.config.hww_recovery_seconds ?? 33_553_920) * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const anySheet = Boolean(tapState) || Boolean(offer);
  // Android's Back steps out of where the person is (a screen within a tab, then the vault)
  // before it leaves the app. Listening from the start, so a sheet, which listens later, is asked first.
  const onBack = useRef<() => boolean>(() => false);
  onBack.current = () => {
    if (signer || !identity) return false;
    if (page !== 'home') { go('home'); return true; }
    if (tab === 'vault') { hideVault(); return true; }
    return false;
  };
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => onBack.current());
    return () => back.remove();
  }, []);
  // What an action leads to (its result, an error, the next step) is shown at the foot of the
  // screen. On a long screen that is below the fold: bring it into view when it appears.
  useEffect(() => {
    if (signer || anySheet || !(outgoing || error || notice)) return;
    const timer = setTimeout(() => screenScroll.current?.scrollToEnd({ animated: true }), 80);
    return () => clearTimeout(timer);
  }, [outgoing, error, notice]);
  const feedback = <>
    {(busy || !sessionLoaded) && !making && !flow && <ActivityIndicator color={colors.mint} style={{ margin: 20 }} />}
    {!!notice && <View style={s.notice}><Text selectable style={s.noticeText}>{notice}</Text></View>}
    {!!error && <View style={[s.notice, s.error]}><Text selectable accessibilityRole="alert" style={s.errorText}>{error}</Text></View>}
  </>;
  // What is on screen. A home screen is the wallet, or the vault in one of its states; anything
  // else (settings, a recovery) is a page over it.
  const mode = making ? 'creating' : !identity ? 'welcome' : tab === 'wallet' ? 'wallet' : vaultVisible ? 'open' : !ready ? 'setup' : 'locked';
  const scene: Scene = mode === 'wallet' ? 'wallet' : mode === 'open' ? 'open' : mode === 'locked' ? 'locked' : 'first';
  const home = page === 'home';
  // No wallet on screen yet: the welcome, or the wallet being made.
  const fresh = mode === 'welcome' || mode === 'creating';
  // Arriving somewhere: the switch's thumb goes to its side, and what the screen shows fades in.
  useEffect(() => { settle(tab); }, [tab]);
  useEffect(() => {
    setNote(false);
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 280, delay: 60, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [mode]);
  // Unlocked, what the screen shows arrives the same way.
  useLayoutEffect(() => {
    if (locked) return;
    fade.setValue(0);
    Animated.timing(fade, { toValue: 1, duration: 280, delay: 60, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [locked]);
  // A new phone's wallet appears while a sheet is leaving or arriving, and iOS then leaves what
  // scrolls without its inset at the top, sitting under the bar. Once that has settled the inset
  // is given again (a hair different, so it is applied) and the screen put back at rest. The
  // same when the app is unlocked: the wallet comes back as the device's own check leaves.
  const hasWallet = !fresh;
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    if (!hasWallet || locked) return;
    const timers = [0, 150, 600].map(after => setTimeout(() => setSettled(count => count + 1), after));
    return () => timers.forEach(clearTimeout);
  }, [hasWallet, locked]);
  useEffect(() => { if (settled) toTop(); }, [settled]);
  // Coming back to a home screen from a flow, or from meeting the signer: what it shows fades in.
  // It also puts right a screen that was left before it had finished arriving: an animation stops
  // where it is when the last thing it moves leaves the screen, which would leave this one unseen.
  const atHome = home && !tapState;
  useEffect(() => { if (atHome) Animated.timing(fade, { toValue: 1, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: true }).start(); }, [atHome]);
  // Settings from a vault that is not open are this phone's own, as from the wallet.
  const ownSettings = page === 'settings' && (tab === 'wallet' || !vaultVisible);
  // Messages to act on, at the head of whatever is showing.
  const arrivals = <>
    {incoming && <View style={s.notice}><Text style={s.noticeText}>Incoming · {incoming.kind.replaceAll('-', ' ')}</Text><Button title="Open received message" onPress={importMessage} disabled={busy} /></View>}
    {retained && inPrivate && <View style={s.notice}><Text style={s.noticeText}>Approved on your signer · not finished yet</Text><Button title="Finish" onPress={() => void finishRetained()} disabled={busy} /></View>}
  </>;
  // And what an action led to, at its foot.
  const departures = <>
    {outgoing && (inPrivate || outgoing.kind === 'signer-identity' || outgoing.kind === 'vault-setup') && <View style={s.notice}>
      <Text style={s.noticeText}>{!signer && tap && deferred.includes(outgoing.kind) ? 'Once it confirms, finish on your signer' : `Ready to share · ${outgoing.kind.replaceAll('-', ' ')}`}</Text>
      <Button title={signer ? 'Send to wallet'
        : tap && signerBound.includes(outgoing.kind) ? (deferred.includes(outgoing.kind) ? 'Finish on signer' : 'Continue on signer') : 'Send to signer'} disabled={busy} onPress={shareOutgoing} />
    </View>}
    {!anySheet && feedback}
  </>;
  // Pages: one scrolling column over the landscape, dimmed.
  const pageContent = <>
      {arrivals}
      {/* Settings: a title, then each group of rows in a glass card of its own. */}
      {ownSettings && <Grouped.Provider value>
        {/* The bar over the page holds its title and its close button; this is the room for them. */}
        <View style={{ height: web ? 102 : 52 }}/>
        <OwnerContext.Provider value={owner}>{deviceSettings}</OwnerContext.Provider>
        {recoveryPhrase}
        {forgetVault}
        <Section title="Watch-only"><Descriptors kind="wallet" busy={busy} run={run} secure={secure}/></Section>
        {benchmark && <Benchmarks runner={benchmark}/>}
        <Text style={[s.footnote, { marginTop: 28 }]}>anzen · {identity?.network || network}</Text>
      </Grouped.Provider>}
      {/* The open vault's settings, laid out the same way. */}
      {vaultSettings && vault && <Grouped.Provider value>
        <View style={{ height: web ? 102 : 52 }}/>
        <VaultSettings vault={vault} disabled={busy} noBackup={signerKeepsNoBackup}
          go={go} backup={() => propose({ method: 'propose_backup' }, 'backup-proposal', () => setPage('home'))}
          reviewRecovered={() => { go('recovered-wallet'); void reviewRecovered(); }}>
          <Descriptors kind="vault" busy={busy} run={run} secure={secure}/>
        </VaultSettings>
      </Grouped.Provider>}
      {identity && !signer && tab === 'vault' && <>
        {page === 'recovered-wallet' && !recoveredPayment && <><Text style={s.heading}>Recovered wallet</Text><Text style={s.subtext}>Check the old phone’s ordinary wallet for funds you can move to this phone.</Text><Button title="Review recovered wallet funds" disabled={busy} onPress={reviewRecovered}/></>}
        {recoveredPayment && <><Text style={s.heading}>Recover the old wallet balance</Text>
          <Text style={s.subtext}>{recoveredPayment.amount_sats} sats to this phone’s fresh wallet address. Fee: {recoveredPayment.fee_sats} sats.</Text>
          <Text selectable style={s.mono}>{recoveredPayment.destination}</Text>
          <Button title="Confirm recovered wallet transfer" primary disabled={busy} onPress={() => void secure(() => run({ method: 'confirm_recovered_wallet', review_id: recoveredPayment.review_id }, () => setRecoveredPayment(null)))} />
          <Button title="Cancel recovered wallet transfer" disabled={busy} onPress={() => run({ method: 'reject_recovered_wallet', review_id: recoveredPayment.review_id }, () => setRecoveredPayment(null))} />
        </>}
        {page === 'signer-recovery' && recoverySource && <>
          <Text style={s.heading}>Signer recovery and revocation</Text>
          <Text selectable style={s.mono}>{recoverySource.vault_address}</Text>
          {tap && <Button title="Load vault from signer" disabled={busy} onPress={() => void toSigner(async () => ({ kind: 'recovery-vault-request', body: {} }))} />}
          <Text style={s.tiny}>Last policy: {btc(recoverySource.monthly_limit_sats)} BTC monthly · {btc(recoverySource.emergency_access_limit_sats)} BTC emergency</Text>
          <Button title="Check recovery timing" disabled={busy} onPress={() => run({ method: 'recovery_snapshot' }, setRecoveryTiming)} />
          {recoveryTiming && recoveryTiming.vault_address === recoverySource.vault_address && <>
            <Text style={s.rowValue}>{btc(recoveryTiming.hww.total_sats)} BTC in the recovery vault</Text>
            {recoveryTiming.utxo_count === 0 ? <Text style={s.subtext}>No confirmed vault outputs remain.</Text> : <>
              <Text style={s.label}>Signer alone</Text>
              <Text testID="source-hww-recovery-days" style={s.subtext}>{recoveryTiming.hww.seconds_remaining > 0
                ? `${Math.ceil(recoveryTiming.hww.seconds_remaining / 86_400)} days remaining · from ${new Date(recoveryTiming.hww.opens_at * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`
                : 'Available now'}</Text>
              <Text style={s.tiny}>{btc(recoveryTiming.hww.mature_sats)} BTC your signer can move alone</Text>
            </>}
          </>}
          {/* The lost phone's key, from the keys its owner's phones save: it stands in for the
              backup file below and the signer's approval to open it. */}
          {keyBackup?.state === 'saved' && !restored && <>
            <Text style={s.heading}>Restore from iCloud Keychain</Text>
            <Text style={s.tiny}>{recoverySource.phone_vault_pubkey === identity.vault_pubkey
              ? 'This phone was restored with the lost phone’s wallet. To take the vault back it needs a key no other phone has held, so it gets a new wallet. The restored wallet’s bitcoin is moved across afterwards.'
              : 'If the lost phone’s wallet was saved to your iCloud Keychain, this phone uses its key to move the vault to a key of its own. No backup file is needed.'}</Text>
            <Button title="Use the saved key" primary disabled={busy} onPress={() => void secure(() => run({ method: 'recover_vault_key', replace_this_wallet: recoverySource.phone_vault_pubkey === identity.vault_pubkey }, value => {
              if (value.identity.vault_pubkey !== identity.vault_pubkey) { setIdentity(value.identity); setWallet(null); refreshKeyBackup(); }
              setRestored(value.restored);
            }))} />
          </>}
          <Text style={s.heading}>Restore from cloud backup</Text>
          <Text style={s.tiny}>This phone’s identity · verify on the signer</Text><Text selectable style={s.mono}>{identity.vault_pubkey}</Text>
          <Text style={s.label}>Encrypted cloud backup JSON</Text>
          <TextInput accessibilityLabel="Encrypted cloud backup JSON" multiline value={backupText} onChangeText={setBackupText} maxLength={8 * 1024 * 1024} autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off" textAlignVertical="top" scrollEnabled={false} style={[s.input, { height: 90 }]} />
          {!backupText && <Text style={s.tiny}>No cloud backup loaded.</Text>}
          <Button title="Request phone key recovery" disabled={busy || !backupText} onPress={requestRestore} />
          <Button title="Check restored key" disabled={busy} onPress={() => run({ method: 'restored_phone' }, setRestored)} />
          {restored && <><Text style={s.noticeText}>Old key recovered: {restored.old_phone_public_key}. Rotation is still required.</Text>
            <Button title="Propose restored vault rotation" primary disabled={busy} onPress={() => propose({ method: 'propose_restored_rotation' }, 'phone-rotation-proposal')} />
            <Button title="Review recovered wallet funds" disabled={busy} onPress={reviewRecovered} />
          </>}
          <Field label="Recovery destination" value={destination} onChange={setDestination} />
          <Button title="Use this wallet’s fresh address" disabled={busy} onPress={() => run({ method: 'receive_address' }, value => setDestination(value.address))} />
          <Button title="Request all-action revocation" danger disabled={busy} onPress={() => propose({ method: 'propose_offline_action', action: 'revoke_actions', destination }, 'offline-action-proposal')} />
          <Button title="Request HWW fallback" disabled={busy} onPress={() => propose({ method: 'propose_offline_action', action: 'hww_recovery', destination }, 'offline-action-proposal')} />
          <Button title="Close signer recovery" onPress={() => { setRecoverySource(null); go('home'); }} />
        </>}
      </>}
      {departures}
  </>;
  // The signer's reviews, one fact per page. Rust validated each request when it arrived; the
  // pages show what an approval signs, and the last one asks for it.
  function signerReview(): Review | null {
    if (!review) return null;
    // A phone acting as the signer asks for its owner before each approval it signs.
    const approve = (method: string, kind: Kind, extra: JsonObject = {}) => () =>
      void secure(() => run({ method, review_id: review.review_id, ...extra }, value => { void send(kind, value); setReview(null); setReviewMessage(null); }));
    const reject = (method: string) => () =>
      void run({ method, review_id: review.review_id }, () => { setReview(null); setReviewMessage(null); decline(); });
    switch (reviewKind) {
      case 'policy': return {
        pages: [
          <Page title="Annual vault policy" value={`₿${btc(review.vault_input_sats)}`}><Note>in your vault. Approving renews it for another year.</Note></Page>,
          <Page eyebrow="Monthly allowance" value={`₿${btc(review.monthly_limit_sats)} a month`}>
            <Note>To your wallet · {review.funded_withdrawals} of 12 months funded</Note>
            {review.funding_warning && <Note warning>{review.funding_warning}</Note>}
          </Page>,
          <Page eyebrow="Emergency access" value={review.emergency_delay_seconds ? `Up to ₿${btc(review.emergency_access_limit_sats)}` : 'Off'}>
            <Note>{review.emergency_delay_seconds ? `Phone only, after a one-week delay (${review.emergency_delay_seconds.toLocaleString('en-US')} seconds)` : 'No emergency withdrawal'}</Note>
          </Page>,
          <Page eyebrow="Sign" value={`${review.transaction_count} transactions`}>
            <Note>Rollover fee {review.rollover_fee_sats} sats. This signer rebuilt every transaction from these limits.</Note>
            {review.previous_policy_warning && <Note warning>{review.previous_policy_warning}</Note>}
          </Page>,
        ],
        reject: { label: 'Reject policy', onPress: reject('reject_policy') },
        confirm: { label: 'Approve and sign policy', onPress: approve('approve_policy', 'policy-approved'), hold: true },
      };
      case 'sweep': return {
        pages: [
          <Page title="Move vault funds" value={`₿${btc(review.amount_sats)}`}><Note>Fee {review.fee_sats} sats · moves immediately</Note></Page>,
          <Page eyebrow="To"><Code>{review.destination}</Code><Note>Check this address independently.</Note></Page>,
          <Page eyebrow="Sign"><Note>Moves every reviewed vault output now. It does not renew the policy.</Note></Page>,
        ],
        reject: { label: 'Reject vault transfer', onPress: reject('reject_sweep') },
        confirm: { label: 'Approve vault transfer', onPress: approve('approve_sweep', 'sweep-approved'), hold: true },
      };
      case 'backup': return {
        pages: [
          <Page title="Protect phone recovery"><Code>{review.vault_address}</Code><Note>Lets this signer help restore your phone key. It does not approve spending.</Note></Page>,
        ],
        reject: { label: 'Reject recovery backup', onPress: reject('reject_backup') },
        confirm: { label: 'Approve recovery backup', onPress: approve('approve_backup', 'backup-approved', { message: reviewMessage }) },
      };
      case 'offline-action': return {
        pages: [
          <Page title={review.action === 'hww_recovery' ? 'Recover vault funds' : 'Revoke all vault actions'} value={`₿${btc(review.amount_sats)}`} testID="offline-action-amount"><Note>Fee {review.fee_sats} sats</Note></Page>,
          <Page eyebrow="To"><Code>{review.destination}</Code></Page>,
          <Page eyebrow="From vault"><Code>{review.vault_address}</Code></Page>,
          <Page eyebrow="Sign"><Note>{review.recovery_delay_seconds
            ? `Bitcoin accepts this only ${Math.round(review.recovery_delay_seconds / 86_400)} days after each input confirmed, so a yearly renewal keeps it locked. This offline signer cannot check the time; signing does not unlock funds early.`
            : 'Spends the live connectors to disable their monthly and emergency actions. Savings stay in the vault; only connector change goes to this address.'}</Note></Page>,
        ],
        reject: { label: 'Reject offline action', onPress: reject('reject_offline_action') },
        confirm: { label: 'Approve offline action', onPress: approve('approve_offline_action', 'offline-action-approved'), hold: true },
      };
      case 'restore': return {
        pages: [
          <Page title="Unlock phone recovery"><Code>{review.vault_address}</Code><Note>Releases the backup key to a replacement phone.</Note></Page>,
          <Page eyebrow="Replacement phone"><Code>{review.recipient_public_key}</Code><Note>Compare with the phone’s screen.</Note></Page>,
          <Page eyebrow="Cloud backup"><Code>{review.backup_id}</Code><Note>This signer cannot read the backup; the phone checks it. Rotate the vault afterwards.</Note></Page>,
        ],
        reject: { label: 'Reject phone recovery', onPress: reject('reject_restore') },
        confirm: { label: 'Approve phone recovery', onPress: approve('approve_restore', 'restore-approved'), hold: true },
      };
      case 'rotation': return {
        pages: [
          <Page title="Rotate the recovered vault" value={`₿${btc(review.amount_sats)}`}><Note>moves to a new vault with a fresh phone key.</Note></Page>,
          <Page eyebrow="New phone"><Code>{review.new_phone_public_key}</Code><Note>Compare with the replacement phone.</Note></Page>,
          <Page eyebrow="From"><Code>{review.old_vault_address}</Code><Text style={[r.tiny, { textAlign: 'center', marginTop: 12 }]}>To</Text><Code>{review.new_vault_address}</Code></Page>,
          <Page eyebrow="Policy">
            <Note>Preserve {btc(review.monthly_limit_sats)} BTC monthly and {btc(review.emergency_access_limit_sats)} BTC emergency. {review.funded_withdrawals} monthly withdrawals funded.</Note>
            <Note>Transfer fee {review.sweep_fee_sats} sats. {review.revokes_connectors ? 'Revoke the old connectors and return their change to the new vault.' : 'No live old connectors were supplied.'}</Note>
            {review.previous_policy_warning && <Note warning>{review.previous_policy_warning}</Note>}
          </Page>,
        ],
        reject: { label: 'Reject phone rotation', onPress: reject('reject_phone_rotation') },
        confirm: { label: 'Approve phone rotation', onPress: approve('approve_phone_rotation', 'phone-rotation-approved', { request: reviewMessage }), hold: true },
      };
      case 'rotation-adoption': return {
        pages: [<Page title="Finish rotation pairing"><Code>{review.new_vault_address}</Code><Note>The phone reports its rotation was broadcast. Check it confirmed on the phone first; this signer cannot see the chain.</Note></Page>],
        reject: { label: 'Keep previous pairing', onPress: () => { setReview(null); decline(); } },
        confirm: { label: 'Use the rotated vault', onPress: () => void secure(() => run({ method: 'adopt_phone_rotation', request_id: review.request_id }, value => {
          setPairing(value); setReview(null); setNotice('Signer paired with the rotated vault. The spending limits are preserved.'); void send('vault-accepted', { vault_address: value.vault_address });
        })) },
      };
      case 'share-vault': return {
        pages: [<Page title="Share your vault with this phone?"><Code>{review.vault_address}</Code><Note>The phone gets your vault’s public details to start a recovery. It cannot move funds without this signer.</Note></Page>],
        reject: { label: 'Don’t share', onPress: () => { setReview(null); decline(); } },
        confirm: { label: 'Share vault details', onPress: () => void run({ method: 'export_recovery_bundle' }, value => { void send('recovery-vault', value); setReview(null); }) },
      };
    }
  }
  // Between requests the signer has little to show: whether it is ready, and for files (the
  // fallback without a tap link) the messages to carry.
  const signerIdle = <>
    {!identity && !tap ? <Page title="Your second key.">
      <Note>Use this separate device to approve vault policy. A second phone is not a secure-element hardware wallet.</Note>
      <View style={{ alignSelf: 'stretch', marginTop: 12 }}><Button title="Create signer" primary onPress={initialize} disabled={busy || !sessionLoaded}/></View>
    </Page> : tap ? <View style={{ alignItems: 'center' }}>
      <Waves on={linked}/>
      <Text style={{ color: colors.text, fontSize: 24, lineHeight: 29, fontWeight: '500', letterSpacing: -.4, textAlign: 'center', marginTop: 14 }}>{linked ? 'Connected' : paired ? 'Ready.' : 'Ready to pair.'}</Text>
      <Text style={[s.tiny, { color: colors.quiet, textAlign: 'center', marginTop: 8 }]}>{linked ? 'Talking to your phone.' : paired ? 'Requests from your phone appear here.' : 'On your phone, open Vault and choose Set up vault.'}</Text>
      {pairing && !linked && <AddressLines address={pairing.vault_address} vault size={9.5} testID="signer-vault-address"/>}
    </View> : <Page title={paired ? 'Ready.' : 'Your second key.'}>
      {pairing ? <Code>{pairing.vault_address}</Code> : <View style={{ alignSelf: 'stretch', marginTop: 12 }}><Button title="Share signer public key" onPress={() => void send('signer-identity', identity!)} disabled={busy}/></View>}
      {paired && <View style={{ alignSelf: 'stretch', marginTop: 8 }}><Button title="Share public recovery vault" disabled={busy} onPress={() => run({ method: 'export_recovery_bundle' }, value => void send('recovery-vault', value))}/></View>}
    </Page>}
    {incoming && <View style={[s.notice, { marginTop: 14 }]}><Text style={[s.noticeText, { textAlign: 'center' }]}>Incoming · {incoming.kind.replaceAll('-', ' ')}</Text><Button title="Open received message" onPress={importMessage} disabled={busy}/></View>}
    {outgoing && <View style={[s.notice, { marginTop: 14 }]}><Text style={[s.noticeText, { textAlign: 'center' }]}>Ready to share · {outgoing.kind.replaceAll('-', ' ')}</Text><Button title="Send to wallet" onPress={shareOutgoing} disabled={busy}/></View>}
    {!!notice && <Note>{notice}</Note>}
    {!!error && <Text selectable accessibilityRole="alert" style={[r.errorText, { textAlign: 'center', marginTop: 10 }]}>{error}</Text>}
    {(busy || !sessionLoaded) && <ActivityIndicator color={colors.mint} style={{ marginTop: 12 }}/>}
    {identity && <SavedMessages transport={transport} deliver={deliver}/>}
    {signerSettings ? <><OwnerContext.Provider value={owner}>{deviceSettings}</OwnerContext.Provider>{recoveryPhrase}</>
      : <Pressable accessibilityRole="button" accessibilityLabel="Device settings" onPress={() => setSignerSettings(true)} hitSlop={12} style={({ pressed }) => ({ alignSelf: 'center', marginTop: 18, padding: 8, opacity: pressed ? .6 : 1 })}>
        <Text style={[s.tiny, { color: colors.quiet }]}>Device settings</Text>
      </Pressable>}
  </>;
  if (signer) {
    const current = signerReview();
    return <SheetHost sheets={hostSheets}><View style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom }}><SignerDevice screen={(_, height) => current
      ? <Pager key={review?.review_id ?? review?.request_id ?? reviewKind} review={current} busy={busy} inset={16}/>
      : <ScrollView ref={signerScroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive" automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ minHeight: height, justifyContent: 'center', padding: 18, paddingBottom: 18 + keyboard.pad }}>
        <FocusContext.Provider value={keyboard.focused}>{signerIdle}</FocusContext.Provider>
      </ScrollView>}/></View></SheetHost>;
  }
  const entry: Entry = { unit: unit === 'sats' ? 'sats' : 'btc', typed: payment };
  const reviewPayment = () => void run({ method: 'review_payment', destination: destination.trim(), amount_sats: entrySats(entry) }, value => { setPaymentReview(value); setPage('confirm-send'); });
  // Rust says whether what is in the address field is an address, a moment after it stops
  // changing. Asked beside whatever else is going on, so it never holds a button back.
  const sending = flow && page !== 'receive' && page !== 'transaction';
  useEffect(() => {
    const typed = destination.trim();
    setChecked(null);
    if (!sending || !typed) return;
    let current = true;
    const timer = setTimeout(() => {
      transport.execute({ method: 'check_address', destination: typed })
        .then(value => { if (current) setChecked({ address: value.address }); })
        .catch(e => { if (current) setChecked({ problem: e instanceof Error ? e.message : String(e) }); });
    }, 160);
    return () => { current = false; clearTimeout(timer); };
  }, [destination, sending]);
  const leaveSend = () => { setPage('home'); setError(''); setNotice(''); setPaymentReview(null); setDestination(''); setPayment(''); };
  const changeTab = (value: 'wallet' | 'vault') => {
    toTop();
    if (value === 'wallet') { hideVault(); return; }
    setTab('vault'); setPage('home'); setError(''); setNotice(''); setScrolled(false);
    // Open moments ago, with the app in front ever since: straight back in, with no locked screen
    // and nothing to tap.
    if (!ready || vaultVisible || !vaultFresh()) return;
    const cached = vaultCache.current;
    if (cached) { setVault(cached); setVaultVisible(true); void refreshInBackground(); } else void reveal();
  };
  // A drag towards the vault heads for what it will show: the open vault inside those few minutes.
  live.current = { tab, can: home && Boolean(identity) && !anySheet && !locked, vaultScene: !ready ? 'first' : vaultFresh() && vaultCache.current ? 'open' : 'locked', change: changeTab };
  // Pull to refresh, on the wallet's home and on the open vault's.
  const canRefresh = identity && page === 'home' && (tab === 'wallet' || vaultVisible);
  const refresh = async () => {
    setRefreshing(true);
    try { await (tab === 'wallet' ? syncWallet() : syncVault()); } finally { setRefreshing(false); }
  };
  // The home screens' places on a screen 390 points wide, scaled to this one. A device keeps
  // clear of its status bar and home indicator; the emulator draws its own and leaves room.
  const k = size.width / 390;
  const barTop = web ? 56 : insets.top + 6, dockBottom = web ? 34 : Math.max(insets.bottom, 20);
  const heroTop = Math.max(barTop + 70, (mode === 'welcome' ? 148 : mode === 'setup' || mode === 'creating' ? 162 : 188) * k);
  const listTop = mode === 'welcome' ? heroTop + 142 : mode === 'setup' ? heroTop + 128 : mode === 'locked' ? heroTop + 136 : Math.max(heroTop + 140, 404 * k);
  // The whole screen scrolls under the top bar. On iOS the scrolling view is inset to the bar's
  // foot, so pulling down to refresh shows its spinner there and not behind the status bar.
  const inset = Platform.OS === 'ios' ? barTop + 44 : 0;
  rest.current = home ? -inset : 0;
  // Whether what the screen shows reaches down behind the buttons at the bottom. Only then does
  // anything fade there: a screen that ends above the buttons is left exactly as it is.
  const dockTall = dockBottom + 58;
  // Where a flow's screen sits on this phone (WalletFlows.tsx).
  const frame = { top: barTop, bottom: dockBottom, width: size.width || 390 };
  // A way of taking out goes back to the list of them if that is where it was opened from.
  const fromOptions = cameFrom.current === 'withdraw', leaveOption = () => go(fromOptions ? 'withdraw' : 'home');
  // The wallet's own screen does not scroll: its latest payments sit just above the buttons, and
  // the rest are a page away. Four of them, or fewer on a short screen, so that the card stays
  // clear of the balance.
  const latest = Math.max(2, Math.min(4, Math.floor((size.height - dockTall - 14 - (heroTop + 140 + 12) - 12 - 46) / 66)));
  const reaches = inset + contentTall - (dockTall + 18) > size.height - (dockTall + 4);
  // Still, as long as all of it fits: which it does unless a message or an error has joined it,
  // and then it scrolls, so that nothing is out of reach.
  const still = mode === 'wallet' && contentTall <= size.height - inset + 1;
  const open = (next: string) => { setError(''); setNotice(''); setPage(next); };
  // The pill under the balance names the place; its note says what that is.
  const places: Record<'wallet' | 'vault', { icon: GlyphName; title: string; lines: [string, string] }> = {
    wallet: { icon: 'wallet', title: 'Phone wallet', lines: [ownerCheck ? `One key, made and kept on this phone. It opens with ${ownerCheck}.` : 'One key, made and kept on this phone.', 'For everyday spending.'] },
    vault: { icon: 'shield', title: 'Two-key vault', lines: ['Moving money takes this phone and your signer together.', 'On its own, this phone can only take the allowance you set.'] },
  };
  const place = places[tab];
  // On iOS the note is the system's popover; elsewhere the app draws it.
  const arriving = mode === 'wallet' && wallet ? wallet.pending_sats : 0;
  const pill = arriving > 0 ? <Pill waiting testID="arriving" title={`+${amount.main(arriving)}${amount.other(arriving) ? ` (${amount.other(arriving)})` : ''} arriving`}/>
    : <PlacePill ref={pillRef} icon={place.icon} title={place.title} onPress={() => { if (!explain(pillRef.current, place)) setNote(true); }}/>;
  const hero = <View style={{ alignItems: 'center', minHeight: mode === 'wallet' ? 140 : listTop - heroTop, marginHorizontal: -16 }}>
    {mode === 'welcome' && <>
      <Text style={[wordmark, { position: 'absolute', top: -80 * k }]}>anzen</Text>
      <Text accessibilityRole="header" style={h.head}>{'A wallet for today.\nA vault for the rest.'}</Text>
    </>}
    {mode === 'creating' && <><Text style={h.label}>One moment</Text><Text style={[h.head, { marginTop: 4 }]}>Making your wallet</Text></>}
    {mode === 'wallet' && <>{wallet ? <BigAmount testID="bitcoin-balance" width={size.width} {...balanceParts(wallet.available_sats)} onPress={nextUnit}/> : <BigAmount testID="bitcoin-balance" width={size.width} head="₿—"/>}{pill}</>}
    {mode === 'locked' && <><BigAmount width={size.width} head="Locked"/>{pill}</>}
    {mode === 'open' && <>{vault ? <BigAmount testID="bitcoin-balance" width={size.width} {...balanceParts(vault.balance_sats)} onPress={nextUnit}/> : <BigAmount testID="bitcoin-balance" width={size.width} head="₿—"/>}{pill}</>}
    {mode === 'setup' && <Text style={h.head}>{paired ? 'Almost there.' : 'Savings behind\ntwo keys'}</Text>}
  </View>;
  // The wallet's latest payments. The rest are a tap away.
  const activity: Activity[] = wallet?.activity || [];
  const when = (entry: Activity) => {
    if (!entry.confirmed) return 'Pending';
    if (entry.timestamp === null) return 'Confirmed';
    const date = new Date(entry.timestamp * 1000), today = new Date();
    if (date.toDateString() === today.toDateString()) return `Today, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(date.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
  };
  const paymentRow = (entry: Activity, label: string) => entry.kind === 'received' && !entry.confirmed ? <Row key={entry.txid} label={label}
    icon="wait" title="Receiving" detail="Seen on the network. About 10 minutes." amount={amount.signed(entry.balance_change_sats)} worth={amount.other(entry.balance_change_sats)}
    onPress={() => { cameFrom.current = page; setSelectedActivity(entry); open('transaction'); }}/> : <Row key={entry.txid} label={label}
    icon={entry.kind === 'received' ? 'receive' : entry.kind === 'sent' ? 'send' : 'swap'} tone={entry.kind === 'received' && entry.confirmed ? 'green' : 'plain'}
    title={entry.kind === 'received' ? 'Received' : entry.kind === 'sent' ? 'Sent' : 'Between your addresses'} detail={when(entry)}
    amount={amount.signed(entry.balance_change_sats)} worth={amount.other(entry.balance_change_sats)}
    onPress={() => { cameFrom.current = page; setSelectedActivity(entry); open('transaction'); }}/>;
  const walletList = <>
    <SyncStatus error={liveError.wallet} behind={wallet?.behind_blocks} busy={busy} onSync={() => void syncWallet()}/>
    {wallet && wallet.immature_sats > 0 && <Text style={h.quiet}>{amount.main(wallet.immature_sats)} in immature mining rewards</Text>}
    {wallet && <Card>
      {activity.length === 0 ? <View style={{ paddingVertical: 20, paddingHorizontal: 22, alignItems: 'center' }}>
        <Text style={h.rowTitle}>Your wallet is ready</Text>
        <Text style={[h.rowDetail, { textAlign: 'center', marginTop: 4, lineHeight: 20 }]}>It’s empty for now. Receive some bitcoin and it will show up here.</Text>
      </View> : activity.slice(0, latest).map(entry => paymentRow(entry, `Transaction ${entry.txid}`))}
      {activity.length > latest && <CardLink title="See all" onPress={() => { paymentsAt.current = 0; setPaymentsShown(30); go('payments'); }}/>}
    </Card>}
  </>;
  // All of them, on their own page. Only as many rows as have been scrolled to are drawn.
  const paymentsPage = payments && <>
    {/* The bar over the page holds its title and its close button; this is the room for them. */}
    <View style={{ height: web ? 102 : 52 }}/>
    <Card>{activity.slice(0, paymentsShown).map(entry => paymentRow(entry, `Transaction ${entry.txid}`))}</Card>
    {departures}
  </>;
  // The open vault: what this phone can take on its own, and what takes the signer too.
  const schedule = vault?.schedule;
  const renewBy = vault?.hww_recovery_opens_at
    ? `By ${new Date(vault.hww_recovery_opens_at * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} · ${Math.max(0, Math.ceil((vault.hww_recovery_opens_at - vault.median_time) / 86_400))} days`
    : 'With your signer';
  const vaultList = <>
    <SyncStatus error={liveError.vault} busy={busy} onSync={() => void syncVault()}/>
    {vault && <Card>
      {(schedule || vault.balance_sats > 0) && <CardHeading>This phone can take, on its own</CardHeading>}
      {/* Nothing to set until there are savings to protect. */}
      {!schedule && vault.balance_sats > 0 && <Row icon="calendar" title="Set a monthly allowance" detail="Approve it with your signer" label="Set monthly allowance" onPress={() => go('policy')}/>}
      {!!schedule?.entries.length && <Row icon="calendar" tone="mint" title={`${amount.main(vault.config.monthly_limit_sats)} a month`} detail={[amount.other(vault.config.monthly_limit_sats), `${schedule.entries.length} of 12 left`].filter(Boolean).join(' · ')}
        label="Monthly allowance" action="Take" onPress={() => go('monthly')}/>}
      {schedule?.emergency_access && <Row icon="hourglass" tone="amber" title={`${amount.main(vault.config.emergency_access_limit_sats)} in an emergency`} detail={amount.other(vault.config.emergency_access_limit_sats) ? `${amount.other(vault.config.emergency_access_limit_sats)} · after a 7-day wait` : 'After a 7-day wait'}
        label="Emergency access" onPress={() => go('emergency')}/>}
      <CardHeading>With your signer</CardHeading>
      <Row icon="signer" tone="violet" title="Any amount" detail="Straight away" label="Move all vault funds" onPress={() => go('sweep')}/>
      {schedule && <Row icon="renew" title="Renew for another year" detail={renewBy} label="Annual renewal" onPress={() => go('policy')}/>}
    </Card>}
  </>;
  // Before there is a vault: what one is, in three lines. Setup is one tap: the signer's key,
  // the vault and the recovery backup in one go.
  const setupList = <>
    {paired ? <Text style={h.quiet}>{tap ? 'Connect your signer once more to finish.' : 'Waiting for your signer to accept the vault.'}</Text> : <Card>
      <Row icon="keys" title="Phone and signer together" detail="Move anything, any time."/>
      <Row icon="phone" title="This phone on its own" detail="Only what you allow, a month at a time."/>
      <Row icon="signer" tone="violet" title="Your signer on its own" detail="Only after a year of silence, so a lost phone can never lock you out."/>
    </Card>}
    {!tap && !paired && <Text style={h.quiet}>Receive your signer’s public key to set up your vault.</Text>}
    {tap && !paired && <Pressable accessibilityRole="button" accessibilityLabel="Recover with your signer" disabled={busy} onPress={() => void toSigner(async () => ({ kind: 'recovery-vault-request', body: {} }))} hitSlop={8} style={({ pressed }) => ({ alignSelf: 'center', padding: 10, opacity: pressed ? .6 : 1 })}>
      <Text style={h.quiet}>I already have a vault</Text>
    </Pressable>}
  </>;
  // What the welcome says, and only what is true of this device: how it is locked, and whether
  // its keys are saved beyond it or the recovery phrase is the only way back.
  const saves = keyBackup?.state === 'saved';
  const welcomeList = <Card>
    <Row icon="phone" title="Made on this phone" detail="No account and no email. The key is yours alone."/>
    {ownerCheck ? <Row icon={ownerCheck === 'Face ID' ? 'face' : 'lock'} title={`Opens with ${ownerCheck}`} detail="Only you can get in."/>
      : <Row icon="lock" title="This phone has no lock" detail="Anyone holding it can open your wallet. Set a passcode in the Settings app."/>}
    {saves ? <Row icon="cloud" title="Backed up for you" detail="Saved to your iCloud Keychain, encrypted. Nothing to write down."/>
      : <Row icon="key" title="Write down your recovery phrase" detail="It’s in Settings, and it’s the only way back if you lose this phone."/>}
  </Card>;
  const madeStep = (at: number, title: string, detail?: string) => <Row icon={making > at ? 'check' : 'wait'} tone={making > at ? 'green' : 'plain'} title={title} detail={making > at ? undefined : detail}/>;
  const makingList = <>
    <Card>
      {madeStep(1, 'Key made on this phone')}
      {madeStep(2, ownerCheck ? `Locked to ${ownerCheck.startsWith('your') ? ownerCheck : `your ${ownerCheck}`}` : 'Kept on this phone')}
      {madeStep(3, saves ? 'Backing up' : 'Getting it ready', saves ? 'Saving it to your iCloud Keychain' : undefined)}
    </Card>
    {!!error && <Text accessibilityRole="alert" style={[h.quiet, { color: colors.red }]}>{error}</Text>}
  </>;
  const lockedList = !!revealError && <Text accessibilityRole="alert" style={[h.quiet, { color: colors.red }]}>{revealError}</Text>;
  const sendLabel = web ? '↑ Send' : 'Send', receiveLabel = web ? '↓ Receive' : 'Receive';
  const receive = () => void run({ method: 'receive_address' }, value => { setAddress(value.address); setPage('receive'); });
  const dock = <EdgeBar edge="bottom" off={!reaches} watch={`home ${mode}`} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 6, paddingBottom: dockBottom, flexDirection: 'row', gap: 10 }}>
    {mode === 'welcome' && <Cta title={error ? 'Try again' : 'Create my wallet'} label="Create my wallet" onPress={createWallet} disabled={busy || !sessionLoaded}/>}
    {/* An empty wallet has nothing to send, so receiving comes first. */}
    {mode === 'wallet' && (wallet && !wallet.total_sats && !wallet.activity.length ? <>
      <Cta title="Receive" label={receiveLabel} icon="receive" onPress={receive} disabled={busy}/>
      <Cta title="Send" label={sendLabel} icon="send" glass onPress={() => open('send')} disabled={busy}/>
    </> : <>
      <Cta title="Send" label={sendLabel} icon="send" onPress={() => open('send')} disabled={busy}/>
      <Cta title="Receive" label={receiveLabel} icon="receive" glass onPress={receive} disabled={busy}/>
    </>)}
    {mode === 'locked' && <Cta title={busy && !vaultFresh() ? 'Checking it’s you' : 'Unlock vault'} label="Unlock vault" icon={vaultFresh() ? 'shield' : 'face'} busy={busy} onPress={() => void reveal()} disabled={busy}/>}
    {mode === 'open' && <>
      <Cta title={vault && !vault.balance_sats ? 'Add savings' : 'Add'} label="Add" icon="plus" onPress={() => go('deposit')}/>
      <Cta title="Take out" icon="out" glass onPress={() => go('withdraw')}/>
    </>}
    {mode === 'setup' && <>
      {tap && <Cta title={paired ? 'Finish setup' : 'Set up vault'} onPress={setupVault} disabled={busy}/>}
      {paired && <Cta title="Open vault" glass={Boolean(tap)} onPress={() => void reveal()} disabled={busy}/>}
    </>}
  </EdgeBar>;
  const barStyle = { position: 'absolute', top: 0, left: 0, right: 0, height: barTop + 48, paddingTop: barTop, paddingHorizontal: 20, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', zIndex: 10 } as const;
  const homeBar = !fresh && <EdgeBar watch={`home ${mode}`} style={barStyle}>
    <PlaceSwitch place={tab} side={side} onChange={value => { haptics.select(); changeTab(value); }}/>
    <Orb label="Settings" icon="sliders" onPress={() => go('settings')}/>
  </EdgeBar>;
  // Settings closes where it was opened: its close button takes the settings button's place,
  // and its title stays in the bar beside it while the page scrolls underneath.
  const pageBar = !fresh && <EdgeBar watch={`page ${page}`} style={barStyle}>
    {(ownSettings || vaultSettings || payments) && <Text accessibilityRole="header" style={{ color: '#fff', fontSize: 34, lineHeight: 40, fontWeight: '700', letterSpacing: -1.2, marginLeft: 2 }}>{payments ? 'Payments' : vaultSettings ? 'Vault settings' : 'Settings'}</Text>}
    <Orb label={vaultSettings ? 'Close Vault settings' : tab === 'wallet' ? 'Back to wallet' : 'Back to vault'} icon="close" onPress={() => go('home')}/>
  </EdgeBar>;
  const signerShown = !tapState ? null : tapState.purpose === 'setup' ? (signerShows?.of === 'setup' ? signerShows : null)
    : tapMessage.current?.kind === 'policy-proposal' && signerShows?.of === 'policy' ? signerShows
    : tapMessage.current?.kind === 'restore-proposal' && signerShows?.of === 'restore' ? signerShows : null;
  // How what a home screen shows arrives: it fades in. Liquid Glass does not draw in a view made
  // while something above it is see-through, so on an iPhone that has it the content rises a
  // little into place instead, and the buttons along the bottom simply change.
  const arrive = liquid ? { transform: [{ translateY: fade.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] } : { opacity: fade };
  const pageView = <View role={vaultSettings ? 'dialog' : undefined} aria-label={vaultSettings ? 'Vault settings' : undefined} style={StyleSheet.absoluteFill}>
      {/* A page: one scrolling column over the landscape, which is blurred to its colours behind it. */}
      <Frost/>
      {/* What scrolls up a page fades out under the bar. Liquid Glass has the system do it. */}
      {!web && !liquid && <TopFade height={insets.top + 84} solid={insets.top + 40} shown={scrolled} strength={.5}/>}
      <ScrollView ref={screenScroll} style={!web && !liquid && { marginTop: insets.top }}
        onScroll={event => {
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          setScrolled(contentOffset.y > 6);
          if (!payments) return;
          // Where the list is, to come back to; and more of it as its end comes near.
          paymentsAt.current = contentOffset.y;
          if (paymentsShown < activity.length && contentOffset.y + layoutMeasurement.height > contentSize.height - 700) setPaymentsShown(shown => shown + 30);
        }} scrollEventThrottle={32} contentOffset={payments ? { x: 0, y: paymentsAt.current } : undefined}
        contentContainerStyle={[s.content, !web && { paddingTop: liquid ? insets.top : 0, paddingBottom: insets.bottom + 40 + keyboard.pad }, ownSettings || vaultSettings || payments ? { paddingHorizontal: 16 } : { paddingTop: 56 + (liquid ? insets.top : 0) }]}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" automaticallyAdjustKeyboardInsets showsVerticalScrollIndicator={false} contentInsetAdjustmentBehavior="never">
        <FocusContext.Provider value={keyboard.focused}>{payments ? paymentsPage : pageContent}</FocusContext.Provider>
      </ScrollView>
      <TopBlur shown/>
      {pageBar}
    </View>;
  // The locked screen: a check has not passed, and none has since.
  const shut = locked && unlockFailed;
  const softNow = tapState ? tapState.purpose !== 'setup' : !home;
  const screen = <View style={StyleSheet.absoluteFill} {...pan.panHandlers}>
    {/* The landscape itself is for the wallet's and the vault's own screens, the welcome, and
        setting the vault up with the signer. Behind everything else (sending, receiving, the
        vault's rules, settings, an approval on the signer) it is blurred to its colours. */}
    {/* Locked, nothing of the wallet is on screen, for a screen reader either, but the landscape
        stays as it was while the owner's check is up. Once a check has not passed it turns to
        what the app showed before there was a wallet, the hills under the night sky, and turns
        back when one does. (Not before the app knows there is a wallet: it would start as the
        night and turn to the wallet's under the check.) */}
    {(!locked || Boolean(identity)) && <LandscapeHost ref={land} scene={shut ? 'first' : scene} leans={shut || atHome} soft={!shut && softNow}/>}
    {locked ? null : tapState ? <Arrive name={`${tapState.purpose} ${tapState.phase === 'working' ? 'review' : tapState.phase}`} style={StyleSheet.absoluteFill}>
      <SignerPage state={tapState} hint={tap?.hint} shows={signerShown} backedUp={backupStored} frame={frame}
        onCancel={cancelTap} onRetry={() => void connectAndSend()} onDone={() => setTapState(null)}/>
    </Arrive> : home ? <>
      {/* Keyed by whether there is a wallet yet: when a new phone's wallet first appears, what
          shows it starts afresh, as it does when the app opens on one, not from where the
          "making your wallet" screen had been laid out. */}
      <Animated.View key={fresh ? 'none' : 'wallet'} pointerEvents="box-none" style={[StyleSheet.absoluteFill, arrive]} aria-hidden={anySheet}>
        {/* The balance, the pill and the list scroll together, under the bar at the top and the
            buttons at the bottom. The last of it can always be scrolled clear of the buttons. */}
        <ScrollView ref={screenScroll} style={StyleSheet.absoluteFill}
          contentContainerStyle={[{ paddingTop: heroTop - inset, paddingHorizontal: 16, paddingBottom: dockTall + 18, gap: 12 }, mode === 'wallet' && { minHeight: size.height - inset, paddingBottom: dockTall + 14 }]}
          scrollEnabled={!still} onContentSizeChange={(_, tall) => setContentTall(tall)}
          contentInset={{ top: inset + (settled % 2) * .01 }} contentOffset={{ x: 0, y: -inset }} scrollIndicatorInsets={{ top: inset }} contentInsetAdjustmentBehavior="never"
          onScroll={event => setScrolled(event.nativeEvent.contentOffset.y > rest.current + 6)} onScrollBeginDrag={() => setNote(false)} scrollEventThrottle={32}
          keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
          refreshControl={canRefresh && !web && !still ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.mint}/> : undefined}>
          {hero}
          {arrivals}
          {/* The wallet's payments sit at the foot of the screen, with what an action led to above them. */}
          {mode === 'wallet' && <><View style={{ flex: 1 }}/>{departures}</>}
          {mode === 'wallet' ? walletList : mode === 'open' ? vaultList : mode === 'setup' ? setupList : mode === 'locked' ? lockedList : mode === 'welcome' ? welcomeList : makingList}
          {mode !== 'wallet' && departures}
        </ScrollView>
      </Animated.View>
      <TopBlur shown={scrolled}/>
      {/* What scrolls under the bar or the buttons fades away into the landscape. */}
      {/* Not on the welcome, which has no bar for anything to fade under: with no band to show,
          the copy of the landscape would cover the screen whole. And not on the wallet while it
          is still: nothing scrolls there to fade. */}
      {!fresh && !still && <LandscapeHost ref={landFade} scene={scene} leans={atHome} fade={{ top: barTop + 74, bottom: reaches ? dockTall + 30 : 0 }}/>}
      <Animated.View key={fresh ? 'no-dock' : 'wallet-dock'} pointerEvents="box-none" style={[StyleSheet.absoluteFill, liquid ? null : { opacity: fade }, { zIndex: 8 }]} aria-hidden={anySheet}>{dock}</Animated.View>
      {mode === 'welcome' && <Text style={{ position: 'absolute', left: 34, right: 34, bottom: dockTall + 18, textAlign: 'center', color: 'rgba(255,255,255,.6)', fontSize: 14, lineHeight: 20 }}>No account, no email, and no company holding a key.</Text>}
      {homeBar}
      {note && !fresh && mode !== 'setup' && <PlaceNote {...place} top={heroTop + 124} onClose={() => setNote(false)}/>}
    </> : flow ? <Arrive name={page} style={StyleSheet.absoluteFill}>
      {page === 'receive' && <Receive address={address} frame={frame} onLeave={() => { setPage('home'); setError(''); }}/>}
      {page === 'send' && <SendTo destination={destination} onChange={setDestination} checked={checked} frame={frame} busy={busy} onLeave={leaveSend} onNext={() => open('send-amount')}/>}
      {page === 'send-amount' && <SendAmount to={destination.trim()} entry={entry} onChange={setPayment} available={wallet?.available_sats ?? 0} show={amount} frame={frame} busy={busy}
        onLeave={() => open('send')} onReview={reviewPayment} feedback={feedback}/>}
      {page === 'confirm-send' && paymentReview && <SendCheck review={paymentReview as never} leaves={Math.max(0, (wallet?.available_sats ?? 0) - paymentReview.total_sats)} show={amount} owner={guarded} frame={frame} busy={busy}
        onLeave={() => void run({ method: 'reject_payment', review_id: paymentReview.review_id }, () => { setPaymentReview(null); setPage('send-amount'); })}
        onSend={() => void secure(() => run({ method: 'confirm_payment', review_id: paymentReview.review_id }, value => { setSentAs(value.txid ? `Sent · ${String(value.txid).slice(0, 8)}` : ''); setPage('sent'); }))} feedback={feedback}/>}
      {page === 'sent' && paymentReview && <Sent review={paymentReview as never} show={amount} reference={sentAs} frame={frame} onDone={leaveSend}/>}
      {page === 'transaction' && selectedActivity && <Payment activity={selectedActivity} show={amount} frame={frame} onLeave={() => { setPage(cameFrom.current === 'payments' ? 'payments' : 'home'); setError(''); }} feedback={feedback}/>}
    </Arrive> : vaultFlow && vault ? <AmountContext.Provider value={amount}><Arrive name={page} style={StyleSheet.absoluteFill}>
      {page === 'deposit' && <AddSavings address={vault.config.vault_address} frame={frame} onLeave={() => go('home')}
        fromWallet={wallet && wallet.available_sats > 0 ? () => { const to = vault.config.vault_address; hideVault(); setDestination(to); setPayment(''); setPage('send-amount'); } : undefined}/>}
      {page === 'policy' && <Rules vault={vault as never} monthly={monthly} setMonthly={setMonthly} emergency={emergency} setEmergency={setEmergency} frame={frame} disabled={busy}
        onLeave={() => go('home')} onReview={() => { setError(''); setPage('policy-review'); }} onRenew={() => proposal('refresh_policy')} feedback={feedback}/>}
      {page === 'policy-review' && <RulesReview monthly={Math.round(Number(monthly || 0) * 100_000_000)} emergency={Math.round(Number(emergency || 0) * 100_000_000)} until={rulesUntil} frame={frame} disabled={busy}
        onLeave={() => setPage('policy')} onApprove={() => proposal()} feedback={feedback}/>}
      {page === 'withdraw' && <TakeOut vault={vault} frame={frame} go={go} onLeave={() => go('home')}/>}
      {page === 'monthly' && <Allowance vault={vault} frame={frame} busy={busy} back={fromOptions} onLeave={leaveOption} feedback={feedback}
        onWithdraw={() => void secure(() => run({ method: 'monthly', step: Number(step), action: 'authorization' }))}
        onRevoke={() => void secure(() => run({ method: 'monthly', step: Number(step), action: 'revocation' }))}
        more={moreMonthly} onMore={() => setMoreMonthly(true)} step={step} setStep={setStep} softLimit={softLimit} setSoftLimit={setSoftLimit}
        onApply={() => void secure(() => run({ method: 'apply_soft_limit', step: Number(step), limit_sats: Number(softLimit) }))}/>}
      {page === 'emergency' && <Emergency vault={vault} frame={frame} busy={busy} back={fromOptions} onLeave={leaveOption} feedback={feedback}
        onStart={() => void secure(() => run({ method: 'initiate_emergency' }))} onWithdraw={() => void secure(() => run({ method: 'withdraw_emergency' }))}
        onCancel={() => void secure(() => run({ method: 'cancel_emergency' }))}/>}
      {page === 'sweep' && <MoveAll destination={destination} onChange={setDestination} frame={frame} busy={busy} back={fromOptions} onLeave={leaveOption} feedback={feedback}
        onPropose={() => propose({ method: 'propose_sweep', destination }, 'sweep-proposal', () => setPage('home'))}/>}
      {/* These two are reached from the vault's settings, and go back there. */}
      {page === 'lost' && <LostDevice frame={frame} busy={busy} onLeave={() => go('settings')}
        onRecovery={() => void run({ method: 'recovery_source' }, value => { setRecoverySource(value); go('signer-recovery'); })}/>}
      {page === 'saved-messages' && <Saved transport={transport} deliver={deliver} frame={frame} onLeave={() => go('settings')}/>}
    </Arrive></AmountContext.Provider> : pageView}
  </View>;
  const sheets = <>
    {offer && <Sheet label="Restore your wallet" onClose={declineOffer}>
      <Text style={[s.balance, { fontSize: 24, lineHeight: 30, textAlign: 'center', marginTop: 26 }]}>{offer.late ? 'A saved wallet was found' : 'Welcome back'}</Text>
      <Text style={[s.subtext, { textAlign: 'center', marginTop: 10 }]}>
        {offer.wallets.length === 1 ? 'A wallet saved in your iCloud Keychain can be restored on this phone.' : 'Wallets saved in your iCloud Keychain can be restored on this phone.'}
        {offer.late ? ' The wallet on this phone now is empty, and is set aside.' : ''}
      </Text>
      <View style={{ marginTop: 14 }}>
        {offer.wallets.map((saved, index) => <MenuRow key={saved.name} icon="cloud" title={`Restore wallet ${saved.fingerprint}`} disabled={busy}
          subtitle={[saved.saved_at ? `Saved ${new Date(saved.saved_at * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}` : 'Saved', index === 0 && offer.wallets.length > 1 ? 'newest' : ''].filter(Boolean).join(' · ')}
          onPress={() => restoreSaved(saved.name)}/>)}
      </View>
      <View style={{ marginTop: 12 }}><Button title={offer.late ? 'Keep this wallet' : 'Start a new wallet'} disabled={busy} onPress={declineOffer}/></View>
      {feedback}
    </Sheet>}
    {hostSheets}
  </>;
  return <View style={s.screen} testID="device-screen" onLayout={event => setSize({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}
    onTouchStart={touched} onTouchEnd={touched}
    {...({ dataSet: { vaultHeight: vaultVisible && vault ? vault.chain_height : '', locked: locked ? 'true' : '' } } as object)}>
    {/* A sheet is its own layer over the app, so the lock's cover would sit beneath it: while the
        app is locked there are none, and they come back as they were once it is unlocked. */}
    <SheetHost sheets={locked ? null : <AmountContext.Provider value={amount}>{sheets}</AmountContext.Provider>}>
      <DeviceStatus/><DarkEffects/>
      {screen}
      {web && <View pointerEvents="none" style={{ position: 'absolute', bottom: 9, left: '50%', marginLeft: -67, width: 134, height: 5, borderRadius: 3, backgroundColor: '#ffffff3d' }}/>}
      {/* Put away, the app is covered, so that the app switcher's picture of it shows nothing of
          the wallet: by the landscape again, as it is behind what it covers. (Locked, there is
          nothing to cover.) */}
      {away && !locked && <View style={[StyleSheet.absoluteFill, { zIndex: 85, backgroundColor: colors.background }]}><Landscape scene={scene} soft={softNow}/></View>}
      <LockFace shown={shut} top={Math.max(barTop + 70, 148 * k) - 80 * k} bottom={dockBottom} onUnlock={() => void unlock()}/>
      {faceId.prompt}
    </SheetHost>
  </View>;
}
