// The wallet's flows, each a screen over the landscape with one decision on it: receiving, and
// sending in four steps (who to, how much, check, sent). They show what they are given and say
// what was pressed; what a payment is, and whether an address is one, is Rust's to say.
import React from 'react';
import { Platform, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './ui/Text';
import { Glass } from './ui/Glass';
import { PasteButton } from './ui/PasteButton';
import { AddressBox, QrCard, hint, useCopy } from './AddressCard';
import { BigAmount, Card, Cta, Glyph, GlyphName, Orb, Pill, Row, h } from './Home';
import { fonts, styles as s } from './theme';

const white = '#fff', soft = 'rgba(255,255,255,.58)';

// Where a flow's screen sits on this phone: under the status bar, above the home indicator, and
// as wide as the phone, whose width the design's 390 points are scaled to.
export type Frame = { top: number; bottom: number; width: number };

// A screen in a flow: a round button to leave by and the screen's name along the top, what the
// screen is about beneath, and the one thing to do next along the bottom. `label` names it for
// someone who cannot see it, and is what its leave button closes.
export function FlowPage({ label, title, leave = 'back', onLeave, frame, children, dock, small, feedback }: {
  label: string; title?: string; leave?: 'back' | 'close' | 'none'; onLeave?: () => void; frame: Frame;
  children: React.ReactNode; dock?: React.ReactNode;
  // A line just above the buttons: the one thing to know before pressing.
  small?: string;
  // What the last thing asked for came back with, if it failed.
  feedback?: React.ReactNode;
}) {
  return <View role="dialog" aria-label={label} style={StyleSheet.absoluteFill}>
    <ScrollView style={StyleSheet.absoluteFill} contentContainerStyle={{ paddingTop: frame.top + 40, paddingBottom: frame.bottom + 58 + (small ? 64 : 28), paddingHorizontal: 16 }}
      keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentInsetAdjustmentBehavior="never">
      {children}
      {feedback}
    </ScrollView>
    <View pointerEvents="box-none" style={{ position: 'absolute', top: frame.top, left: 20, right: 20, height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      {leave === 'none' ? <View style={{ width: 40 }}/> : <Orb label={`Close ${label}`} icon={leave} onPress={onLeave ?? (() => {})}/>}
      {!!title && <Text accessibilityRole="header" style={{ color: white, fontSize: 17, fontWeight: '600', letterSpacing: -.34 }}>{title}</Text>}
      <View style={{ width: 40 }}/>
    </View>
    {!!small && <Text style={{ position: 'absolute', left: 34, right: 34, bottom: frame.bottom + 74, textAlign: 'center', color: 'rgba(255,255,255,.6)', fontSize: 14, lineHeight: 20 }}>{small}</Text>}
    {!!dock && <View style={{ position: 'absolute', left: 16, right: 16, bottom: frame.bottom, flexDirection: 'row', gap: 10 }}>{dock}</View>}
  </View>;
}

// What a flow's screen is about, where the balance sits on the wallet: a quiet line, then a
// question or an amount, then a pill.
function Hero({ label, head, children, top = 32 }: { label?: string; head?: string; children?: React.ReactNode; top?: number }) {
  return <View style={{ alignItems: 'center', marginTop: top, marginHorizontal: -16 }}>
    {!!label && <Text style={[h.label, { marginBottom: 2 }]} numberOfLines={1}>{label}</Text>}
    {!!head && <Text style={h.head}>{head}</Text>}
    {children}
  </View>;
}

// The start and the end of an address, for a line that says where a payment is going.
export const brief = (address: string) => address.length > 14 ? `${address.slice(0, address.lastIndexOf('1') + 6)} … ${address.slice(-4)}` : address;

// Receiving: this wallet's address as a code to scan and in groups to read, to copy or to share.
export function Receive({ address, frame, onLeave }: { address: string; frame: Frame; onLeave: () => void }) {
  const { copied, error, copy } = useCopy(address);
  const share = () => { void Share.share({ message: address }).catch(() => void copy()); };
  return <FlowPage label="Receive bitcoin" title="Receive" frame={frame} onLeave={onLeave}
    dock={<><Cta title={copied ? 'Copied' : 'Copy'} label="Copy address" icon="copy" onPress={() => void copy()}/><Cta title="Share" label="Share address" icon="out" glass onPress={share}/></>}
    feedback={!!error && <Text accessibilityRole="alert" style={s.errorText}>{error}</Text>}>
    <View style={{ alignItems: 'center', marginTop: 22 }}><QrCard address={address}/></View>
    <View style={{ marginTop: 24 }}>
      <AddressBox heading="Your bitcoin address" address={address} testID="wallet-address">
        <Text style={hint}>A new address every time you open this.</Text>
      </AddressBox>
    </View>
  </FlowPage>;
}

// Sending, first: who to. An address is pasted, or typed, and shown the way this wallet's own is
// once Rust has said it is one, so the two can be compared by eye.
export function SendTo({ destination, onChange, checked, frame, busy, onLeave, onNext }: {
  destination: string; onChange: (text: string) => void;
  // What Rust made of the address: nothing yet, a good address, or what is wrong with it.
  checked: { address: string } | { problem: string } | null;
  frame: Frame; busy: boolean; onLeave: () => void; onNext: () => void;
}) {
  const good = checked && 'address' in checked ? checked.address : '';
  // A payment link carries its address after "bitcoin:"; the address is what Rust takes.
  const paste = (text: string) => onChange(text.replace(/^bitcoin:/i, '').split('?')[0].trim());
  return <FlowPage label="Send bitcoin" title="Send" leave="close" frame={frame} onLeave={onLeave}
    dock={<Cta title="Next" onPress={onNext} disabled={busy || !good}/>}>
    <Hero head="Who is it going to?"/>
    <View style={{ marginTop: 42, gap: 12 }}>
      {good ? <AddressBox heading="To" address={good} testID="send-address">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 }}>
          <Glyph name="check" size={15} color="#4BE0A0"/><Text style={[hint, { marginTop: 0, flex: 1 }]}>A valid bitcoin address</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Change address" hitSlop={10} onPress={() => onChange('')} style={({ pressed }) => ({ opacity: pressed ? .6 : 1 })}>
            <Text style={{ color: white, fontSize: 13.5, fontWeight: '600' }}>Change</Text>
          </Pressable>
        </View>
      </AddressBox> : <Card style={{ paddingTop: 16, paddingBottom: 16, paddingHorizontal: 18 }}>
        <Text style={[h.heading, { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 6 }]}>To</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <TextInput accessibilityLabel="Destination address" value={destination} onChangeText={onChange} placeholder="Paste or type an address" placeholderTextColor={soft}
            autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off" returnKeyType="done"
            style={{ flex: 1, minHeight: 40, paddingVertical: 8, color: white, fontSize: destination ? 14 : 16, fontFamily: destination ? fonts.mono : undefined, ...(Platform.OS === 'web' ? { outlineStyle: 'none' } as object : null) }}/>
          {!destination && <PasteButton onPaste={paste}/>}
        </View>
        {!!checked && 'problem' in checked && <Text accessibilityRole="alert" style={[hint, { color: '#FFB4A8' }]}>{checked.problem}</Text>}
      </Card>}
    </View>
  </FlowPage>;
}

// What is being typed on the keys below, as an amount: bitcoin to eight places, or whole sats.
export type Entry = { unit: 'btc' | 'sats'; typed: string };
export const entrySats = ({ unit, typed }: Entry) => unit === 'sats' ? Number(typed || 0) : Math.round(Number(typed || 0) * 100_000_000);
function press(entry: Entry, key: string): string {
  const { unit, typed } = entry;
  if (key === 'delete') return typed.slice(0, -1);
  if (key === '.') return unit === 'sats' || typed.includes('.') ? typed : `${typed || '0'}.`;
  if (unit === 'btc' && typed.includes('.') && typed.split('.')[1].length >= 8) return typed;
  if (typed === '0') return key;
  // No more than there is bitcoin: 21 million, to the sat.
  return typed.replace('.', '').length >= (unit === 'sats' ? 16 : 16) ? typed : typed + key;
}

// Sending, second: how much, where the balance normally sits, on keys of the app's own so that
// the screen keeps its shape. What there is to spend is in the pill underneath.
export function SendAmount({ to, entry, onChange, available, show, frame, busy, onLeave, onReview, feedback }: {
  to: string; entry: Entry; onChange: (typed: string) => void; available: number;
  // How an amount in sats is written, in the way the person has chosen, and in the other way.
  show: { main: (sats: number) => string; other: (sats: number) => string };
  frame: Frame; busy: boolean; onLeave: () => void; onReview: () => void; feedback?: React.ReactNode;
}) {
  const sats = entrySats(entry);
  const shown = entry.unit === 'sats' ? `${Number(entry.typed || 0).toLocaleString('en-US')} sats` : `₿${entry.typed || '0'}`;
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'delete'];
  const wide = (frame.width - 44 - 16) / 3;
  return <FlowPage label="Send bitcoin" title="Send" frame={frame} onLeave={onLeave} feedback={feedback}
    dock={<Cta title="Review" label="Review payment" onPress={onReview} disabled={busy || sats <= 0}/>}>
    <Hero label={`To ${brief(to)}`}>
      <BigAmount testID="send-amount" width={frame.width} head={shown}/>
      <Pill title={`of ${show.main(available)}`}/>
      {sats > 0 && !!show.other(sats) && <Text style={[h.rowDetail, { marginTop: 10 }]}>{show.other(sats)}</Text>}
    </Hero>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 30, marginHorizontal: 6 }}>
      {keys.map(key => <Pressable key={key} accessibilityRole="button" accessibilityLabel={key === 'delete' ? 'Delete' : key === '.' ? 'Point' : key}
        disabled={key === '.' && entry.unit === 'sats'} onPress={() => onChange(press(entry, key))}
        style={({ pressed }) => ({ width: wide, opacity: key === '.' && entry.unit === 'sats' ? 0 : pressed ? .6 : 1 })}>
        <Glass interactive style={{ height: 62, borderRadius: 20, alignItems: 'center', justifyContent: 'center' }} tint="rgba(255,255,255,.07)" blur={20}>
          {key === 'delete' ? <Glyph name="delete" size={26}/> : <Text style={{ color: white, fontSize: 27, fontWeight: '500' }}>{key}</Text>}
        </Glass>
      </Pressable>)}
    </View>
  </FlowPage>;
}

function Line({ title, value }: { title: string; value: string }) {
  return <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 13, paddingHorizontal: 18 }}>
    <Text style={{ color: soft, fontSize: 16 }}>{title}</Text>
    <Text style={{ color: white, fontSize: 16, fontWeight: '500', textAlign: 'right', flexShrink: 1, fontVariant: ['tabular-nums'] }}>{value}</Text>
  </View>;
}
const rule = { height: StyleSheet.hairlineWidth, marginHorizontal: 18, backgroundColor: 'rgba(255,255,255,.12)' };

// Sending, third: everything that will happen, as Rust has worked it out, before it does.
export function SendCheck({ review, leaves, show, owner, frame, busy, onLeave, onSend, feedback }: {
  review: { destination: string; amount_sats: number; fee_sats: number; total_sats: number };
  // What the wallet will hold afterwards.
  leaves: number; show: { main: (sats: number) => string; other: (sats: number) => string };
  // The device's check, asked for as the payment is sent: named on the button by its mark.
  owner: boolean; frame: Frame; busy: boolean; onLeave: () => void; onSend: () => void; feedback?: React.ReactNode;
}) {
  return <FlowPage label="Confirm payment" title="Check" frame={frame} onLeave={onLeave} small="Bitcoin payments can’t be undone." feedback={feedback}
    dock={<Cta title="Send" label="Confirm and send" icon={owner ? 'face' : undefined} onPress={onSend} disabled={busy} busy={busy}/>}>
    <Hero label="You’re sending">
      <BigAmount testID="confirm-amount" width={frame.width} head={show.main(review.amount_sats)}/>
      {!!show.other(review.amount_sats) && <Text style={[h.rowDetail, { marginTop: 6 }]}>{show.other(review.amount_sats)}</Text>}
    </Hero>
    <View style={{ marginTop: 34, gap: 12 }}>
      <AddressBox heading="To" address={review.destination} testID="confirm-address"/>
      <Card style={{ paddingVertical: 2 }}>
        <Line title="Network fee" value={`${review.fee_sats.toLocaleString('en-US')} sats`}/>
        <View style={rule}/>
        <Line title="Arrives" value="In about 10 minutes"/>
        <View style={rule}/>
        <Line title="Leaves you" value={show.main(leaves)}/>
      </Card>
    </View>
  </FlowPage>;
}

// Sending, last: it has gone. One line says where, and how long it takes.
export function Sent({ review, show, reference, frame, onDone }: {
  review: { destination: string; amount_sats: number }; show: { main: (sats: number) => string };
  // What the network knows the payment by, for whoever needs to look it up.
  reference?: string; frame: Frame; onDone: () => void;
}) {
  return <FlowPage label="Payment sent" leave="none" frame={frame} dock={<Cta title="Done" label="Close Payment sent" onPress={onDone}/>}>
    <View style={{ alignItems: 'center', marginTop: 96 }}>
      <View style={{ width: 84, height: 84, borderRadius: 42, marginBottom: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: white, boxShadow: '0 0 60px 6px rgba(255,255,255,.35)' }}>
        <Glyph name="check" size={40} color="#0A0A0A"/>
      </View>
      <Text style={h.label}>Sent</Text>
      <BigAmount testID="sent-amount" width={frame.width} head={show.main(review.amount_sats)}/>
    </View>
    <View style={{ marginTop: 56 }}>
      <Card><Row icon="send" title={`On its way to ${brief(review.destination)}`} detail="Usually confirms in about 10 minutes"/></Card>
      {!!reference && <Text style={[h.rowDetail, { textAlign: 'center', marginTop: 14 }]}>{reference}</Text>}
    </View>
  </FlowPage>;
}

// One payment, looked at again: what it changed, whether the network has confirmed it, and the
// name the network knows it by.
export function Payment({ activity, show, frame, onLeave, feedback }: {
  activity: { txid: string; kind: string; balance_change_sats: number; confirmed: boolean; timestamp: number | null; fee_sats: number | null };
  show: { signed: (sats: number) => string; other: (sats: number) => string }; frame: Frame; onLeave: () => void; feedback?: React.ReactNode;
}) {
  const change = activity.balance_change_sats, out = change < 0, moved = activity.kind === 'self_transfer';
  const when = activity.timestamp === null ? '' : new Date(activity.timestamp * 1000).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return <FlowPage label="Transaction details" title={moved ? 'Moved' : out ? 'Sent' : 'Received'} leave="close" frame={frame} onLeave={onLeave} feedback={feedback}>
    <Hero label={moved ? 'Moved within your wallet' : out ? 'Left your wallet' : 'Came into your wallet'}>
      <BigAmount testID="payment-amount" width={frame.width} head={show.signed(change)}/>
      {!!show.other(change) && <Text style={[h.rowDetail, { marginTop: 6 }]}>{show.other(change)}</Text>}
    </Hero>
    <View style={{ marginTop: 34, gap: 12 }}>
      <Card style={{ paddingVertical: 2 }}>
        <Line title="Status" value={activity.confirmed ? 'Confirmed' : 'Awaiting confirmation'}/>
        {!!when && <><View style={rule}/><Line title="When" value={when}/></>}
        {out && activity.fee_sats !== null && <><View style={rule}/><Line title="Network fee" value={`${activity.fee_sats.toLocaleString('en-US')} sats`}/></>}
      </Card>
      <Card style={{ paddingVertical: 16, paddingHorizontal: 18 }}>
        <Text style={{ color: soft, fontSize: 15 }}>Transaction ID</Text>
        <Text selectable style={[s.mono, { color: 'rgba(255,255,255,.86)', fontSize: 13, lineHeight: 19, marginTop: 6 }]}>{activity.txid}</Text>
      </Card>
      {out && <Text style={{ color: 'rgba(255,255,255,.6)', fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 4 }}>The amount includes the network fee.</Text>}
    </View>
  </FlowPage>;
}

export type { GlyphName };
