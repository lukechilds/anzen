// The vault's flows, each a screen over the landscape: meeting the signer, adding savings, and
// setting the two numbers that decide what this phone can take alone. As everywhere, they show
// what they are given: Rust validates a policy, the signer approves it, and neither is done here.
import React, { useRef } from 'react';
import { Pressable, View } from 'react-native';
import { Text, TextInput } from './ui/Text';
import { Glass } from './ui/Glass';
import { AddressBox, AddressGroups, QrCard, hint as quiet, useCopy } from './AddressCard';
import { BigAmount, Card, CardHeading, Cta, Glyph, Row, Section, Spinner, h } from './Home';
import { Disc, Fine, Grouped, MenuRow, Under, g } from './DarkSurfaces';
import { IconName } from './DarkChrome';
import SavedMessages from './SavedMessages';
import { FlowPage, Frame } from './WalletFlows';
import { TapState } from './Tap';
import { Deliver, DeviceTransport, JsonObject } from './transport';
import { useAmounts } from './price';
import { colors, fonts, styles as s } from './theme';

const white = '#fff', soft = 'rgba(255,255,255,.58)';

function Hero({ label, head, sub, children, top = 32 }: { label?: string; head?: string; sub?: string; children?: React.ReactNode; top?: number }) {
  return <View style={{ alignItems: 'center', marginTop: top, marginHorizontal: -16 }}>
    {!!label && <Text style={[h.label, { marginBottom: 4 }]} numberOfLines={1}>{label}</Text>}
    {!!head && <Text accessibilityRole="header" style={h.head}>{head}</Text>}
    {!!sub && <Text style={{ marginTop: 10, maxWidth: 310, textAlign: 'center', color: 'rgba(255,255,255,.78)', fontSize: 16, lineHeight: 22 }}>{sub}</Text>}
    {children}
  </View>;
}

// The signer, at the middle of rings going out from it: the phone is looking for it.
function Radar() {
  const ring = (size: number, shade: number) => ({ position: 'absolute' as const, width: size, height: size, borderRadius: size / 2, backgroundColor: `rgba(255,255,255,${shade})` });
  return <View accessibilityElementsHidden style={{ width: 272, height: 272, alignItems: 'center', justifyContent: 'center' }}>
    <View style={ring(272, .015)}/><View style={ring(212, .02)}/><View style={ring(156, .03)}/>
    <Glass style={{ width: 104, height: 104, borderRadius: 52, alignItems: 'center', justifyContent: 'center' }} tint="rgba(255,255,255,.14)" blur={22}><Glyph name="signer" size={44}/></Glass>
  </View>;
}

function BigTick() {
  return <View style={{ width: 84, height: 84, borderRadius: 42, marginBottom: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: white, boxShadow: '0 0 60px 6px rgba(255,255,255,.35)' }}>
    <Glyph name="check" size={40} color="#0A0A0A"/>
  </View>;
}

// One of the two keys, and whether it has said yes.
function Key({ title, done }: { title: string; done: boolean }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, height: 34, paddingLeft: 9, paddingRight: 13, borderRadius: 17, backgroundColor: 'rgba(255,255,255,.1)' }}>
    {done ? <View style={{ width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: '#3DDC8C' }}><Glyph name="check" size={12} color="#04140C"/></View> : <Spinner size={18}/>}
    <Text style={{ color: white, fontSize: 14, fontWeight: '500' }}>{title}</Text>
  </View>;
}

function Quiet({ title, onPress }: { title: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} hitSlop={10} style={({ pressed }) => ({ alignSelf: 'center', marginTop: 22, paddingVertical: 6, opacity: pressed ? .6 : 1 })}>
    <Text style={{ color: white, fontSize: 15, fontWeight: '600' }}>{title}</Text>
  </Pressable>;
}

// What the signer's own screen will show for this request, so there is something to compare:
// a vault's address, lines of what is being agreed to, or a key to check character by character.
export type SignerShows = { heading: string; address?: string; lines?: [string, string][]; code?: string; note?: string };

const titles = { setup: 'Set up vault', approve: 'Approve', finish: 'Finish', recover: 'Recover' };
const waits = {
  setup: 'Your vault is ready in a moment.',
  approve: 'Then approve on your signer.',
  finish: 'Your signer switches to the new vault.',
  recover: 'Your signer shares your vault’s public details.',
};
// The signer's user said no. Shown as an outcome, not as a failure to retry.
const DECLINED = 'Declined on your signer.';

// Meeting the signer: looking for it, connected and waiting for its owner to approve, done, or
// not. Rust does the work; this says where it has got to.
export function SignerPage({ state, hint, shows, backedUp, frame, onCancel, onRetry, onDone }: {
  state: TapState; hint?: string; shows?: SignerShows | null;
  // Setting up also saved the phone's recovery backup with the signer.
  backedUp: boolean; frame: Frame; onCancel: () => void; onRetry: () => void; onDone: () => void;
}) {
  const { purpose, phase } = state;
  const declined = phase === 'failed' && state.error === DECLINED;
  const linked = phase === 'working' || phase === 'review';
  // The signer's owner is being asked: a request to approve, or the vault the two are making.
  const asking = phase === 'review' || (phase === 'working' && purpose === 'setup' && !!shows);
  return <FlowPage label="Connect signer" title={titles[purpose]} frame={frame}
    leave={phase === 'done' ? 'none' : 'back'} onLeave={onCancel}
    dock={phase === 'done' ? <Cta title="Done" onPress={onDone}/>
      : declined ? <Cta title="Close" onPress={onCancel}/>
      : phase === 'failed' ? <><Cta title="Try again" onPress={onRetry}/><Cta title="Cancel" glass onPress={onCancel}/></>
      : <Cta title={phase === 'waiting' ? 'Looking for your signer' : 'Waiting for your signer'} label="Waiting for your signer" glass disabled onPress={() => {}}/>}>
    <View testID="tap-sheet">
      {phase === 'waiting' && <>
        <View style={{ alignItems: 'center', marginTop: -6 }}><Radar/></View>
        <Hero top={-14} head={'Wake your signer\nand hold it close'} sub={hint ?? waits[purpose]}/>
        <Quiet title="Cancel" onPress={onCancel}/>
      </>}
      {linked && <>
        <Hero label="Signer connected" head={asking ? 'Approve it\non your signer' : state.step || 'Connected'}
          sub={asking ? 'Check the details on your signer’s screen.' : undefined}/>
        <View style={{ marginTop: 34, gap: 12 }}>
          {!!shows && <Card style={{ paddingTop: 14, paddingBottom: 16 }}>
            <CardHeading>Your signer will show</CardHeading>
            {!!shows.address && <View style={{ paddingHorizontal: 18, paddingTop: 8 }}>
              <Text style={{ color: white, fontSize: 16, fontWeight: '500', marginBottom: 6 }}>{shows.heading}</Text>
              <AddressGroups address={shows.address} vault/>
            </View>}
            {shows.lines?.map(([title, value]) => <View key={title} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingHorizontal: 18, paddingTop: 10 }}>
              <Text style={{ color: soft, fontSize: 16 }}>{title}</Text><Text style={{ color: white, fontSize: 16, fontWeight: '500', fontVariant: ['tabular-nums'] }}>{value}</Text>
            </View>)}
            {!!shows.code && <View style={{ paddingHorizontal: 18, paddingTop: 8 }}>
              <Text style={{ color: white, fontSize: 16, fontWeight: '500', marginBottom: 6 }}>{shows.heading}</Text>
              <Text selectable style={{ color: 'rgba(255,255,255,.86)', fontFamily: fonts.mono, fontSize: 13, lineHeight: 20 }}>{shows.code}</Text>
            </View>}
            {!!shows.note && <Text style={[quiet, { paddingHorizontal: 18 }]}>{shows.note}</Text>}
          </Card>}
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8, marginTop: 2 }}>
            <Key title="This phone" done/><Key title="Your signer" done={false}/>
          </View>
        </View>
        <Quiet title="Cancel" onPress={onCancel}/>
      </>}
      {phase === 'done' && <>
        <View style={{ alignItems: 'center', marginTop: 64 }}>
          <BigTick/>
          <Text accessibilityRole="header" style={h.head}>{purpose === 'setup' ? 'Your vault is ready' : 'Done'}</Text>
          {purpose === 'setup' && <Text style={{ marginTop: 10, textAlign: 'center', color: 'rgba(255,255,255,.78)', fontSize: 16, lineHeight: 22 }}>Protected by this phone and your signer.</Text>}
        </View>
        {purpose === 'setup' && <View style={{ marginTop: 34 }}><Card>
          <Row icon="check" tone="green" title="This phone’s key"/>
          <Row icon="check" tone="green" title="Your signer’s key"/>
          {backedUp && <Row icon="check" tone="green" title="Recovery backup" detail="Saved, and only your signer can open it"/>}
        </Card></View>}
      </>}
      {phase === 'failed' && <Hero top={96} head={declined ? 'Declined on your signer' : 'Couldn’t finish'}>
        <Text accessibilityRole={declined ? undefined : 'alert'} style={[declined ? s.subtext : s.errorText, { textAlign: 'center', marginTop: 12, paddingHorizontal: 30, fontSize: 15, lineHeight: 21 }]}>{declined ? 'Nothing was signed.' : state.error}</Text>
      </Hero>}
    </View>
  </FlowPage>;
}

// Adding savings: the vault's own address, to pay into from anywhere, or from this phone's wallet.
export function AddSavings({ address, frame, fromWallet, onLeave }: { address: string; frame: Frame; fromWallet?: () => void; onLeave: () => void }) {
  const { copied, error, copy } = useCopy(address);
  return <FlowPage label="Vault deposit" title="Add savings" frame={frame} onLeave={onLeave}
    dock={<><Cta title={copied ? 'Copied' : 'Copy'} label="Copy address" icon="copy" onPress={() => void copy()}/>{fromWallet && <Cta title="From wallet" label="Add from wallet" icon="wallet" glass onPress={fromWallet}/>}</>}
    feedback={!!error && <Text accessibilityRole="alert" style={s.errorText}>{error}</Text>}>
    <View style={{ alignItems: 'center', marginTop: 22 }}><QrCard address={address} vault/></View>
    <View style={{ marginTop: 24, gap: 12 }}>
      <AddressBox heading="Send to the vault from anywhere" address={address} vault testID="vault-address"/>
      <Card style={{ paddingVertical: 16, paddingHorizontal: 22 }}>
        <Text style={{ color: 'rgba(255,255,255,.62)', fontSize: 15, lineHeight: 21, textAlign: 'center' }}>Adding takes only this phone. Taking out follows the rules you set.</Text>
      </Card>
    </View>
  </FlowPage>;
}

const toSats = (text: string) => /^\d*\.?\d{0,8}$/.test(text.trim()) && text.trim() !== '.' ? Math.round(Number(text.trim() || '0') * 100_000_000) : NaN;
// At least four decimal places, and every sat that matters, as amounts are written everywhere.
const toText = (sats: number) => (Math.max(0, sats) / 100_000_000).toFixed(8).replace(/0{1,4}$/, '');
// A step up or down that suits the size of the vault: about a fiftieth of it, as a round number.
function stepFor(balance: number, share: number) {
  const rough = Math.max(100_000, balance * share), size = Math.pow(10, Math.floor(Math.log10(rough)));
  return Math.max(100_000, Math.round(rough / size) * size);
}

// One of the two numbers: what it is, the amount in bitcoin (which can be typed), and a button
// either side to take it down or up.
function Stepper({ title, detail, label, value, onChange, step }: { title: string; detail?: string; label: string; value: string; onChange: (value: string) => void; step: number }) {
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const sats = toSats(value);
  const nudge = (by: number) => onChange(toText(Math.max(0, (Number.isNaN(sats) ? 0 : sats) + by)));
  const button = (name: string, glyph: string, by: number) => <Pressable accessibilityRole="button" accessibilityLabel={`${name} ${title.toLowerCase()}`} onPress={() => nudge(by)} hitSlop={6}
    style={({ pressed }) => ({ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,.12)', opacity: pressed ? .6 : 1 })}>
    <Text style={{ color: white, fontSize: 22, lineHeight: 24, fontWeight: '400' }}>{glyph}</Text>
  </Pressable>;
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12, paddingHorizontal: 18 }}>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={h.rowTitle}>{title}</Text>
      {!!detail && <Text style={h.rowDetail}>{detail}</Text>}
    </View>
    {button('Less', '−', -step)}
    <Pressable accessible={false} onPress={() => input.current?.focus()} style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', minWidth: 84 }}>
      <Text style={{ color: white, fontSize: 20, fontWeight: '600', fontFamily: fonts.number }}>₿</Text>
      <TextInput ref={input} accessibilityLabel={label} value={value} onChangeText={onChange} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={soft} selectTextOnFocus
        style={{ width: Math.min(120, Math.max(2, (value || '0').length) * 11.6 + 4), padding: 0, color: Number.isNaN(sats) ? colors.red : white, fontSize: 20, fontWeight: '600', fontFamily: fonts.number, fontVariant: ['tabular-nums'] }}/>
    </Pressable>
    {button('More', '+', step)}
  </View>;
}

// The vault's rules, first: the two numbers. What they come to over a year is said beneath them,
// and what the vault can cover if it cannot cover all of it.
export function Rules({ vault, monthly, setMonthly, emergency, setEmergency, frame, disabled, onLeave, onReview, onRenew, feedback }: {
  vault: { balance_sats: number; schedule?: unknown }; monthly: string; setMonthly: (value: string) => void; emergency: string; setEmergency: (value: string) => void;
  frame: Frame; disabled: boolean; onLeave: () => void; onReview: () => void; onRenew: () => void; feedback?: React.ReactNode;
}) {
  const amount = useAmounts();
  const balance = vault.balance_sats, perMonth = toSats(monthly), reserve = toSats(emergency);
  const most = (perMonth || 0) * 12 + (reserve || 0);
  // An estimate, for the warning below; the signer shows the count Rust works out. Each month
  // also carries a small fee and the policy keeps a little back, so a balance that divides
  // exactly funds one month fewer than plain division says.
  const FEES_PER_MONTH = 1_000, KEPT_BACK = 10_000;
  const months = perMonth > 0 ? Math.floor(Math.max(0, balance - (reserve || 0) - KEPT_BACK) / (perMonth + FEES_PER_MONTH)) : 12;
  const bad = Number.isNaN(perMonth) || Number.isNaN(reserve);
  return <FlowPage label="Vault policy" title="Vault rules" leave="close" frame={frame} onLeave={onLeave} feedback={feedback}
    dock={<Cta title="Review" label="Review rules" onPress={onReview} disabled={disabled || bad}/>}>
    <Hero label="Your vault holds"><BigAmount width={frame.width} head={amount.main(balance)}/></Hero>
    <View style={{ marginTop: 34, gap: 12 }}>
      <Card>
        <CardHeading>This phone, on its own</CardHeading>
        <Stepper title="Each month" label="Monthly allowance in BTC" value={monthly} onChange={setMonthly} step={stepFor(balance, .01)}/>
        <View style={{ height: 1, marginHorizontal: 18, backgroundColor: 'rgba(255,255,255,.08)' }}/>
        <Stepper title="In an emergency" detail={reserve > 0 ? 'after a 7-day wait' : 'Off'} label="Emergency access in BTC" value={emergency} onChange={setEmergency} step={stepFor(balance, .05)}/>
        <View style={{ height: 1, marginHorizontal: 18, backgroundColor: 'rgba(255,255,255,.08)' }}/>
        <Text style={{ paddingHorizontal: 18, paddingTop: 13, paddingBottom: 12, color: 'rgba(255,255,255,.66)', fontSize: 15, lineHeight: 21 }}>
          {bad ? 'Enter amounts in bitcoin, like 0.05.' : <>Over the year, up to <Text style={{ color: white, fontWeight: '600' }}>{amount.main(most)}</Text> of your <Text style={{ color: white, fontWeight: '600' }}>{amount.main(balance)}</Text>.</>}
        </Text>
      </Card>
      {perMonth > 0 && months < 12 && <Text style={[s.errorText, { textAlign: 'center' }]}>Your vault covers about {months} of 12 months at this amount.</Text>}
      {!!vault.schedule && <Quiet title="Renew for another year" onPress={onRenew}/>}
    </View>
  </FlowPage>;
}

// The vault's rules, second: what is being agreed to, in plain words, with the worst case as a number.
export function RulesReview({ monthly, emergency, until, frame, disabled, onLeave, onApprove, feedback }: {
  monthly: number; emergency: number;
  // The day the rules run to: when the vault next needs renewing.
  until: string; frame: Frame; disabled: boolean; onLeave: () => void; onApprove: () => void; feedback?: React.ReactNode;
}) {
  const amount = useAmounts();
  const most = monthly * 12 + emergency;
  return <FlowPage label="Review vault policy" title="Review" frame={frame} onLeave={onLeave} feedback={feedback}
    dock={<Cta title="Approve on signer" label="Continue on signer" onPress={onApprove} disabled={disabled}/>}>
    <Hero label="For the next year" head={`Until ${until}`}/>
    <View style={{ marginTop: 34, gap: 12 }}>
      <Card>
        {monthly > 0 ? <Row icon="calendar" tone="mint" title={`${amount.main(monthly)} a month`} detail="This phone alone, twelve times"/>
          : <Row icon="calendar" title="No monthly allowance" detail="Nothing leaves month by month"/>}
        {emergency > 0 ? <Row icon="hourglass" tone="amber" title={`${amount.main(emergency)} in an emergency`} detail="This phone alone, after a 7-day wait"/>
          : <Row icon="hourglass" title="No emergency access" detail="Off"/>}
        <Row icon="signer" tone="violet" title="Everything else" detail="Needs your signer"/>
      </Card>
      <Card style={{ paddingVertical: 16, paddingHorizontal: 20 }}>
        <Text style={{ color: 'rgba(255,255,255,.7)', fontSize: 16, lineHeight: 23 }}>
          {most > 0 ? <>If someone got into this phone, the most they could take over the year is <Text style={{ color: white, fontWeight: '600' }}>{amount.main(most)}</Text>, and your signer can stop them at any point.</>
            : 'If someone got into this phone, they could take nothing: every move needs your signer.'}
        </Text>
      </Card>
    </View>
  </FlowPage>;
}

// Taking out: the ways there are, and what each one takes.
export function TakeOut({ vault, frame, go, onLeave }: { vault: JsonObject; frame: Frame; go: (page: string) => void; onLeave: () => void }) {
  const amount = useAmounts(), schedule = vault.schedule;
  const monthly = Boolean(schedule?.entries.length), emergency = Boolean(schedule?.emergency_access);
  return <FlowPage label="Withdraw" title="Take out" leave="close" frame={frame} onLeave={onLeave}>
    <Grouped.Provider value><View style={{ marginTop: 20 }}>
      <Section title="This phone alone">
        {monthly && <MenuRow disc="wallet" title="Monthly allowance" subtitle={`Up to ${amount.main(vault.config.monthly_limit_sats)} a month`} onPress={() => go('monthly')}/>}
        {emergency && <MenuRow disc="clock" title="Emergency access" subtitle={`Up to ${amount.main(vault.config.emergency_access_limit_sats)}, a week after you start`} onPress={() => go('emergency')}/>}
        {!monthly && !emergency && <Under><Fine>Nothing yet. Set the vault’s rules with your signer, and this phone can take a monthly allowance on its own.</Fine></Under>}
      </Section>
      <Section title="With your signer">
        <MenuRow disc="key" title="Move all vault funds" subtitle="Any amount, straight away" onPress={() => go('sweep')}/>
      </Section>
    </View></Grouped.Provider>
  </FlowPage>;
}

// A field on one of these pages, and a button that is not the page's main one.
function Entry({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <View style={{ marginTop: 12 }}>
    <Text style={[g.fine, { marginBottom: 6 }]}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} keyboardType="number-pad" autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off" returnKeyType="done"
      style={[s.input, { fontSize: 16 }]}/>
  </View>;
}
function Second({ title, onPress, disabled }: { title: string; onPress: () => void; disabled: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} disabled={disabled}
    style={({ pressed }) => ({ height: 46, borderRadius: 23, marginTop: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,.14)', opacity: disabled ? .4 : pressed ? .7 : 1 })}>
    <Text style={{ color: white, fontSize: 15.5, fontWeight: '600' }}>{title}</Text>
  </Pressable>;
}
// The amount one of these pages is about, with what it is worth beneath.
function Sum({ label, sats, width }: { label: string; sats: number; width: number }) {
  const amount = useAmounts();
  return <Hero label={label}>
    <BigAmount width={width} head={amount.main(sats)}/>
    {!!amount.other(sats) && <Text style={[h.rowDetail, { marginTop: 6 }]}>{amount.other(sats)}</Text>}
  </Hero>;
}

// This month's allowance: the phone takes it alone, because the signer signed it in advance.
// `back` is whether this was reached from the ways of taking out, to go back to.
export function Allowance({ vault, frame, busy, back, onLeave, onWithdraw, onRevoke, more, onMore, step, setStep, softLimit, setSoftLimit, onApply, feedback }: {
  vault: JsonObject; frame: Frame; busy: boolean; back: boolean; onLeave: () => void; onWithdraw: () => void; onRevoke: () => void;
  more: boolean; onMore: () => void; step: string; setStep: (value: string) => void; softLimit: string; setSoftLimit: (value: string) => void; onApply: () => void;
  feedback?: React.ReactNode;
}) {
  return <FlowPage label="Monthly allowance" title="Monthly allowance" leave={back ? 'back' : 'close'} frame={frame} onLeave={onLeave} feedback={feedback}
    dock={<Cta title="Withdraw" label="Withdraw monthly allowance" onPress={onWithdraw} disabled={busy}/>}>
    <Sum label="This month, to your wallet" sats={vault.config.monthly_limit_sats} width={frame.width}/>
    <Grouped.Provider value><View style={{ marginTop: 22 }}>
      <Section title="This phone alone">
        <Under><Fine>Your signer approved the year’s allowances in advance, so taking one needs only this phone.</Fine></Under>
      </Section>
      <Section title="More">
        <MenuRow disc="close" title="Revoke remaining allowances" subtitle="Give up what is left of this year’s allowance" disabled={busy} onPress={onRevoke}/>
        {!more ? <MenuRow disc="settings" title="More options" subtitle="Allowance step and soft limit" onPress={onMore}/> : <Under>
          <Entry label="Allowance step" value={step} onChange={setStep}/>
          <Entry label="Soft limit in sats" value={softLimit} onChange={setSoftLimit}/>
          <Second title="Apply soft limit" onPress={onApply} disabled={busy}/>
          <Fine style={{ marginTop: 10 }}>Returns anything above the soft limit to the vault.</Fine>
        </Under>}
      </Section>
    </View></Grouped.Provider>
  </FlowPage>;
}

// Emergency access: one larger amount for this phone alone, a week after it is started.
export function Emergency({ vault, frame, busy, back, onLeave, onStart, onWithdraw, onCancel, feedback }: {
  vault: JsonObject; frame: Frame; busy: boolean; back: boolean; onLeave: () => void; onStart: () => void; onWithdraw: () => void; onCancel: () => void; feedback?: React.ReactNode;
}) {
  return <FlowPage label="Emergency access" title="Emergency access" leave={back ? 'back' : 'close'} frame={frame} onLeave={onLeave} feedback={feedback}
    dock={<Cta title="Start emergency access" onPress={onStart} disabled={busy}/>}>
    <Sum label="This phone alone, a week after you start" sats={vault.config.emergency_access_limit_sats} width={frame.width}/>
    <Grouped.Provider value><View style={{ marginTop: 22 }}>
      <Section title="Once it is started">
        <MenuRow disc="wallet" title="Withdraw emergency funds" subtitle="When the week has passed" disabled={busy} onPress={onWithdraw}/>
        <MenuRow disc="close" title="Cancel emergency access" subtitle="Stops it before the week is up" disabled={busy} onPress={onCancel}/>
      </Section>
    </View></Grouped.Provider>
  </FlowPage>;
}

// Moving everything, with the signer: where to, then the two of them approve it together.
export function MoveAll({ destination, onChange, frame, busy, back, onLeave, onPropose, feedback }: {
  destination: string; onChange: (value: string) => void; frame: Frame; busy: boolean; back: boolean; onLeave: () => void; onPropose: () => void; feedback?: React.ReactNode;
}) {
  return <FlowPage label="Move vault funds" title="Move all funds" leave={back ? 'back' : 'close'} frame={frame} onLeave={onLeave} feedback={feedback}
    small="Everything in the vault moves straight away." dock={<Cta title="Continue on signer" label="Propose vault transfer" onPress={onPropose} disabled={busy}/>}>
    <Hero head="Where is it going?" top={44}/>
    <View style={{ marginTop: 30, gap: 12 }}>
      <Card style={{ paddingTop: 16, paddingBottom: 16, paddingHorizontal: 18 }}>
        <Text style={[h.heading, { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 6 }]}>To</Text>
        <TextInput accessibilityLabel="Vault transfer destination" value={destination} onChangeText={onChange} placeholder="Paste or type an address" placeholderTextColor={soft}
          autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off" returnKeyType="done"
          style={{ minHeight: 40, paddingVertical: 8, color: white, fontSize: destination ? 14 : 16, fontFamily: destination ? fonts.mono : undefined }}/>
      </Card>
      <Card style={{ paddingVertical: 16, paddingHorizontal: 22 }}>
        <Text style={{ color: 'rgba(255,255,255,.62)', fontSize: 15, lineHeight: 21, textAlign: 'center' }}>This phone and your signer approve it together. It doesn’t renew the vault’s rules.</Text>
      </Card>
    </View>
  </FlowPage>;
}

// A lost device: the three cases in plain words, and the way into recovery.
const losses: [IconName, string, string][] = [
  ['key', 'Lost your signer?', 'Restore it from the backup its maker gave you. It comes back as the same key, so your vault doesn’t change.'],
  ['phone', 'Lost your phone?', 'On a new phone, open Vault and recover with your signer. This phone’s key comes back from your iCloud Keychain or your recovery backup, and the vault moves to the new phone’s key.'],
  ['clock', 'Lost both?', 'Nobody can move your savings. Restore your signer from its backup: it can move them alone a year after your last renewal.'],
];
export function LostDevice({ frame, busy, onLeave, onRecovery }: { frame: Frame; busy: boolean; onLeave: () => void; onRecovery: () => void }) {
  return <FlowPage label="Lost a device" title="Lost a device" frame={frame} onLeave={onLeave}>
    <Grouped.Provider value><View style={{ marginTop: 20 }}>
      <Section title="What to do">
        {losses.map(([icon, title, detail]) => <View key={icon} style={[g.row, { alignItems: 'flex-start' }]}>
          <Disc icon={icon}/>
          <View style={{ flex: 1 }}><Text style={g.title}>{title}</Text><Text style={[g.detail, { marginTop: 3 }]}>{detail}</Text></View>
        </View>)}
      </Section>
      <Section title="Recover">
        <MenuRow disc="key" title="Signer recovery and revocation" subtitle="Restore a phone or disable vault actions" disabled={busy} onPress={onRecovery}/>
      </Section>
    </View></Grouped.Provider>
  </FlowPage>;
}

// The requests this phone has made, kept so that one can be sent again as a file.
export function Saved({ transport, deliver, frame, onLeave }: { transport: DeviceTransport; deliver: Deliver; frame: Frame; onLeave: () => void }) {
  return <FlowPage label="Saved messages" title="Saved messages" frame={frame} onLeave={onLeave}>
    <Grouped.Provider value><View style={{ marginTop: 20 }}>
      <Section title="Send again as a file"><Under><SavedMessages transport={transport} deliver={deliver} open/></Under></Section>
    </View></Grouped.Provider>
  </FlowPage>;
}
