import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from './ui/Text';
import Svg, { Path, Rect } from 'react-native-svg';
import { create } from 'qrcode';
import * as Clipboard from 'expo-clipboard';
import { Icon } from './DarkChrome';
import { Card, CardHeading, Glyph, h } from './Home';
import { haptics } from './ui/haptics';
import { colors, fonts, glass, styles as s } from './theme';

// The code's card: light, as a printed code is, so any scanner reads it.
const QR_CARD = 232, QR_PAD = 16, QR_INK = '#0B0A12';

// QR style: rounded dot modules, solid finder squares and a cleared centre for the
// badge. Quartile error correction keeps the code readable with the centre removed; the
// `bitcoin:` URI for a Taproot address fits version 6, which has no alignment pattern there.
// The dots fill 92% of their squares: at 86% a scanner reading the code at one pixel per point
// missed about one address in forty.
function useQr(address: string) {
  return useMemo(() => {
    const { modules } = create(`bitcoin:${address}`, { errorCorrectionLevel: 'Q' });
    const n = modules.size;
    const finder = (x: number, y: number) => (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7);
    const hole = Math.round(n * .2) | 1, low = (n - hole) / 2, high = low + hole;
    const dots: { x: number; y: number }[] = [];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const inHole = x >= low && x < high && y >= low && y < high;
      if (modules.get(y, x) && !finder(x, y) && !inHole) dots.push({ x, y });
    }
    return { n, dots, finders: [[0, 0], [n - 7, 0], [0, n - 7]] };
  }, [address]);
}

// Highlights the parts people compare: the six-character bech32m checksum, and on a vault the
// vanity "vault" prefix after the separator. Two lines of equal length.
export function AddressLines({ address, vault, testID, size = 11.5 }: { address: string; vault: boolean; testID: string; size?: number }) {
  const program = address.lastIndexOf('1') + 2;
  const prefix = vault && address.slice(program, program + 5) === 'vault';
  const bold = (i: number) => i >= address.length - 6 || (prefix && i >= program && i < program + 5);
  const middle = Math.ceil(address.length / 2);
  const runs = (from: number, to: number) => {
    const out: { text: string; bold: boolean }[] = [];
    for (let i = from; i < to; i++) {
      const last = out.at(-1);
      if (last && last.bold === bold(i)) last.text += address[i]; else out.push({ text: address[i], bold: bold(i) });
    }
    return out;
  };
  return <View testID={testID} style={{ marginTop: 18, alignItems: 'center' }}>
    {[[0, middle], [middle, address.length]].map(([from, to]) => <Text key={from} selectable style={{ fontFamily: fonts.mono, fontSize: size, letterSpacing: size * .043, lineHeight: size * 1.74, color: colors.quiet, textAlign: 'center' }}>
      {runs(from, to).map((run, i) => <Text key={i} style={run.bold ? { color: colors.text, fontWeight: '500' } : undefined}>{run.text}</Text>)}
    </Text>)}
  </View>;
}

// The code on its card, with the mark of where the address belongs (the wallet or the vault) in
// its cleared centre. The card's padding is the code's quiet zone.
export function QrCard({ address, vault = false }: { address: string; vault?: boolean }) {
  const qr = useQr(address);
  return <View testID="receive-qr" accessibilityLabel="Bitcoin receiving address QR code"
    style={{ width: QR_CARD, height: QR_CARD, padding: QR_PAD, borderRadius: 30, backgroundColor: '#F6F3EE', boxShadow: '0 30px 50px -20px rgba(0,0,0,.6)' }}>
    <Svg width={QR_CARD - QR_PAD * 2} height={QR_CARD - QR_PAD * 2} viewBox={`0 0 ${qr.n} ${qr.n}`} fill={QR_INK}>
      {qr.dots.map(({ x, y }) => <Rect key={`${x}-${y}`} x={x + .04} y={y + .04} width={.92} height={.92} rx={.28}/>)}
      {qr.finders.map(([x, y]) => <React.Fragment key={`${x}-${y}`}>
        <Path fillRule="evenodd" d={`M${x} ${y}h7v7h-7z M${x + 1} ${y + 1}h5v5h-5z`}/>
        <Rect x={x + 2} y={y + 2} width={3} height={3} rx={.4}/>
      </React.Fragment>)}
    </Svg>
    <View pointerEvents="none" style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
      <Glyph name={vault ? 'shield' : 'wallet'} size={38} color={QR_INK}/>
    </View>
  </View>;
}

// An address in groups of four, to read aloud or compare by eye, with the start and the end
// brightest, since those are what people check. A vault's address begins with the word "vault"
// after its prefix, which is picked out. The groups are separate pieces of text set apart by
// space, not by spaces, so that what is read from the screen is the address itself.
export function AddressGroups({ address, vault = false, testID }: { address: string; vault?: boolean; testID?: string }) {
  const head = address.slice(0, address.lastIndexOf('1') + 2);
  const named = vault && address.slice(head.length, head.length + 5) === 'vault';
  const rest = address.slice(head.length + (named ? 5 : 0)).match(/.{1,4}/g) ?? [];
  // The end is the last group, and the one before it where the last is a short one.
  const bright = rest.length - (rest.length > 1 && rest[rest.length - 1].length < 4 ? 2 : 1);
  const text = { color: colors.text, fontFamily: fonts.mono, fontSize: 16, lineHeight: 27, fontWeight: '600' as const, letterSpacing: .2 };
  const dim = { color: 'rgba(255,255,255,.6)', fontWeight: '500' as const };
  return <View testID={testID} style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 8 }}>
    <Text selectable style={text}>{head}{named && <Text style={{ color: '#7DF2C4' }}>vault</Text>}</Text>
    {rest.map((group, index) => <Text key={index} selectable style={[text, index < bright && dim]}>{group}</Text>)}
  </View>;
}

// An address in a card under a line that says whose it is, with a line beneath for what to know.
export function AddressBox({ heading, address, vault = false, testID, children }: { heading: string; address: string; vault?: boolean; testID?: string; children?: React.ReactNode }) {
  return <Card style={{ paddingTop: 16, paddingBottom: 18, paddingHorizontal: 18 }}>
    <Text style={[h.heading, { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 6 }]}>{heading}</Text>
    <AddressGroups address={address} vault={vault} testID={testID}/>
    {children}
  </Card>;
}
export const hint = { color: 'rgba(255,255,255,.58)', fontSize: 13.5, lineHeight: 19, marginTop: 8 };

// Copying an address: "Copied" is about a moment ago, not for as long as the screen stays open.
export function useCopy(address: string) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copy() {
    setError('');
    try {
      if (!await Clipboard.setStringAsync(address)) throw new Error('Clipboard access was not granted');
      setCopied(true); haptics.success();
    } catch { setError('Could not copy. Select the address to copy it by hand.'); }
  }
  return { copied, error, copy };
}

// An address to pay into, in a sheet: the vault's.
export default function AddressCard({ address, vault = false }: { address: string; vault?: boolean }) {
  const { copied, error, copy } = useCopy(address);
  return <View style={{ alignItems: 'center' }}>
    <View style={{ marginTop: 18 }}><QrCard address={address} vault={vault}/></View>
    <View style={{ alignSelf: 'stretch', marginTop: 18 }}>
      <AddressBox heading={vault ? 'Your vault’s address' : 'Your bitcoin address'} address={address} vault={vault} testID={vault ? 'vault-address' : 'wallet-address'}/>
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel="Copy address" onPress={copy}
      style={({ pressed }) => ({ height: 40, marginTop: 16, paddingHorizontal: 22, borderRadius: 20, flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: 'rgba(255,255,255,.08)', boxShadow: glass, transform: [{ scale: pressed ? .95 : 1 }] })}>
      <Icon name="copy" size={13} color="rgba(255,255,255,.64)"/>
      <Text style={{ color: colors.text, fontSize: 12.5, fontWeight: '500' }}>{copied ? 'Copied' : 'Copy address'}</Text>
    </Pressable>
    {!!error && <Text accessibilityRole="alert" style={s.errorText}>{error}</Text>}
  </View>;
}
