// What the wallet's and the vault's home screens are built from: the switch between them, the
// balance and the pill that names the place, glass cards of rows, and the buttons along the
// bottom. They sit over the landscape (ui/Landscape).
import React, { useContext, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { Text } from './ui/Text';
import { Glass, glassEdge, liquid } from './ui/Glass';
import { fonts, styles as s } from './theme';
import { Grouped } from './DarkSurfaces';

const white = '#fff', soft = 'rgba(255,255,255,.58)';

export type GlyphName = 'wallet' | 'shield' | 'sliders' | 'send' | 'receive' | 'plus' | 'out' | 'renew' | 'calendar' | 'hourglass'
  | 'signer' | 'phone' | 'face' | 'chevron' | 'close' | 'keys' | 'swap' | 'check' | 'back' | 'copy' | 'paste' | 'delete' | 'cloud' | 'key' | 'lock';
// The home screens' icons. The wallet and the shield mean the wallet and the vault everywhere.
export function Glyph({ name, size = 20, color = white }: { name: GlyphName; size?: number; color?: string }) {
  const line = { fill: 'none', stroke: color, strokeWidth: 2.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden>
    {name === 'wallet' && <Path fill={color} fillRule="evenodd" d="M5.5 4.5A3 3 0 0 0 2.5 7.5v9a3 3 0 0 0 3 3h13a3 3 0 0 0 3-3v-6a3 3 0 0 0-3-3h-.5V7A2.5 2.5 0 0 0 15.5 4.5Zm10.5 8.2a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6ZM5.5 6.5h10a.5.5 0 0 1 .5.5v.5H5.5a1 1 0 0 1 0-2Z"/>}
    {name === 'shield' && <Path fill={color} d="M12 2.6 4.6 5.4v5.9c0 4.700 3.100 8.400 7.400 9.900 4.300-1.500 7.400-5.200 7.400-9.900V5.400Z"/>}
    {name === 'sliders' && <><Path {...line} strokeWidth={2} d="M4 8h8M17 8h3M4 16h3M12 16h8"/><Circle {...line} strokeWidth={2} cx="14.5" cy="8" r="2.4"/><Circle {...line} strokeWidth={2} cx="9.5" cy="16" r="2.4"/></>}
    {name === 'send' && <Path {...line} d="M6.5 17.5 17.5 6.5M8.5 6.5h9v9"/>}
    {name === 'receive' && <Path {...line} d="M17.5 6.5 6.5 17.5M15.5 17.5h-9v-9"/>}
    {name === 'plus' && <Path {...line} d="M12 5v14M5 12h14"/>}
    {name === 'out' && <Path {...line} d="M12 19V6M6.5 11.5 12 6l5.5 5.500"/>}
    {name === 'renew' && <Path {...line} d="M19 12a7 7 0 1 1-2.050-4.950M19.5 4.5v4h-4"/>}
    {name === 'calendar' && <Path fill={color} d="M7 3.200a1 1 0 0 1 2 0V4.500h6V3.200a1 1 0 0 1 2 0V4.500h.500A3.500 3.500 0 0 1 21 8v9.500a3.500 3.500 0 0 1-3.500 3.500h-11A3.500 3.500 0 0 1 3 17.500V8a3.500 3.500 0 0 1 3.500-3.500H7Zm-2 7.300v7a1.500 1.500 0 0 0 1.500 1.500h11a1.500 1.500 0 0 0 1.500-1.500v-7Z"/>}
    {name === 'hourglass' && <Path fill={color} d="M6.500 3h11a1 1 0 0 1 0 2h-.600c-.200 3-1.700 4.700-3.300 7 1.600 2.300 3.100 4 3.300 7h.600a1 1 0 0 1 0 2h-11a1 1 0 0 1 0-2h.600c.200-3 1.700-4.700 3.300-7-1.600-2.300-3.100-4-3.300-7h-.600a1 1 0 0 1 0-2Zm2.600 2c.200 2.300 1.300 3.600 2.900 5.800 1.600-2.200 2.700-3.500 2.900-5.800Z"/>}
    {name === 'signer' && <><Rect {...line} strokeWidth={2} x="6" y="2.5" width="12" height="19" rx="3.5"/><Rect fill={color} x="9" y="5.8" width="6" height="6" rx="1.2"/><Path {...line} strokeWidth={2} d="M10.5 17h3"/></>}
    {name === 'phone' && <><Rect {...line} strokeWidth={2} x="6.5" y="2.5" width="11" height="19" rx="3"/><Path {...line} strokeWidth={2} d="M10.5 18h3"/></>}
    {name === 'face' && <Path {...line} strokeWidth={1.9} d="M3 8V6a3 3 0 0 1 3-3h2M16 3h2a3 3 0 0 1 3 3v2M21 16v2a3 3 0 0 1-3 3h-2M8 21H6a3 3 0 0 1-3-3v-2M8.500 9v1.500M15.500 9v1.500M12 9v4h-1M8.800 15.500c1.800 1.600 4.600 1.600 6.400 0"/>}
    {name === 'chevron' && <Path {...line} d="M9.500 6l6 6-6 6"/>}
    {name === 'close' && <Path {...line} d="m6.500 6.500 11 11M17.500 6.500l-11 11"/>}
    {name === 'check' && <Path {...line} d="m5.500 12.500 4.200 4.200 8.800-9.400"/>}
    {name === 'back' && <Path {...line} d="M19 12H5.500M11 6.500 5.500 12l5.500 5.500"/>}
    {name === 'copy' && <><Rect {...line} strokeWidth={2} x="8.500" y="8.500" width="11.500" height="11.500" rx="2.800"/><Path {...line} strokeWidth={2} d="M5.300 15.200A2.300 2.300 0 0 1 4 13.100V6.300A2.300 2.300 0 0 1 6.300 4h6.800a2.300 2.300 0 0 1 2.100 1.300"/></>}
    {name === 'paste' && <><Rect {...line} strokeWidth={2} x="5" y="5" width="14" height="16" rx="3"/><Rect {...line} strokeWidth={2} x="9" y="2.800" width="6" height="4.400" rx="1.500"/></>}
    {name === 'delete' && <><Path {...line} strokeWidth={2} d="M9.200 5.500h9.300A2.500 2.500 0 0 1 21 8v8a2.500 2.500 0 0 1-2.500 2.500H9.200a2.500 2.500 0 0 1-1.900-.900L3 12l4.300-5.600a2.500 2.500 0 0 1 1.900-.900Z"/><Path {...line} strokeWidth={2} d="m11.500 9.500 5 5M16.500 9.500l-5 5"/></>}
    {name === 'cloud' && <Path fill={color} d="M7.200 19a4.700 4.700 0 0 1-.800-9.330A6 6 0 0 1 18 10.200 4.400 4.400 0 0 1 17.600 19Z"/>}
    {name === 'lock' && <><Rect fill={color} x="5" y="10.500" width="14" height="10.500" rx="3"/><Path {...line} strokeWidth={2} d="M8.200 10.500V8a3.800 3.800 0 0 1 7.600 0v2.500"/></>}
    {name === 'key' && <><Circle {...line} strokeWidth={2} cx="8" cy="15.500" r="4"/><Path {...line} strokeWidth={2} d="M11 12.500 19.500 4M16 7.500l2.500 2.500M19.500 4l1.500 1.500"/></>}
    {/* Two keys, side by side: the phone's and the signer's. */}
    {name === 'keys' && <><Circle fill={color} cx="9" cy="12" r="5"/><Circle fill={color} fillOpacity={.55} cx="15.5" cy="12" r="5"/></>}
    {name === 'swap' && <Path {...line} d="M5 9h13l-3.500-3.500M19 15H6l3.500 3.500"/>}
  </Svg>;
}

const press = (pressed: boolean, disabled?: boolean) => ({ opacity: disabled ? .4 : pressed ? .7 : 1 });

// A round glass button: settings on a home screen, close on a page over it.
export function Orb({ label, icon, onPress, disabled = false }: { label: string; icon: GlyphName; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled} hitSlop={4} style={({ pressed }) => press(pressed, disabled)}>
    <Glass interactive style={h.orb} tint="rgba(255,255,255,.14)" blur={22}><Glyph name={icon} size={20}/></Glass>
  </Pressable>;
}

// The pill under the balance names the place. Tapping it opens a short note about what that is.
export function PlacePill({ icon, title, onPress, ref }: { icon: GlyphName; title: string; onPress: () => void; ref?: React.Ref<View> }) {
  return <Pressable ref={ref} accessibilityRole="button" accessibilityLabel={title} accessibilityHint="Explains what this is" onPress={onPress} hitSlop={6} style={({ pressed }) => [{ marginTop: 12 }, press(pressed)]}>
    <Glass interactive style={h.pill} tint="rgba(255,255,255,.16)" blur={22}><Glyph name={icon} size={17}/><Text style={h.pillText}>{title}</Text></Glass>
  </Pressable>;
}
// A pill that only says something: what there is to spend, or what is on its way in.
export function Pill({ title, waiting = false, testID }: { title: string; waiting?: boolean; testID?: string }) {
  return <View style={{ marginTop: 12 }}>
    <Glass style={h.pill} tint="rgba(255,255,255,.16)" blur={22}>{waiting && <Spinner size={15}/>}<Text testID={testID} style={h.pillText}>{title}</Text></Glass>
  </View>;
}

// The note the pill opens, where the system has no popover to show it in (the browser emulator, Android):
// a small glass box that grows out of the pill. A tap anywhere puts it away.
export function PlaceNote({ icon, title, lines, top, onClose }: { icon: GlyphName; title: string; lines: [string, string]; top: number; onClose: () => void }) {
  const shown = useRef(new Animated.Value(0)).current;
  useEffect(() => { Animated.timing(shown, { toValue: 1, duration: 240, easing: Easing.out(Easing.back(1.6)), useNativeDriver: true }).start(); }, []);
  return <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={[StyleSheet.absoluteFill, { zIndex: 40 }]}>
    <Animated.View style={{ position: 'absolute', top, left: 42, right: 42, opacity: shown.interpolate({ inputRange: [0, .6], outputRange: [0, 1], extrapolate: 'clamp' }),
      transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [-34, 0] }) }, { scale: shown.interpolate({ inputRange: [0, 1], outputRange: [.72, 1] }) }] }}>
      <Glass style={h.note} tint="rgba(28,28,36,.78)" blur={40}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}><Glyph name={icon} size={17}/><Text accessibilityRole="header" style={h.noteTitle}>{title}</Text></View>
        <Text style={[h.noteText, { marginTop: 6 }]}>{lines[0]}</Text>
        <Text style={[h.noteText, { marginTop: 2, color: 'rgba(255,255,255,.62)' }]}>{lines[1]}</Text>
      </Glass>
    </Animated.View>
  </Pressable>;
}

// The amount at the head of a screen, as large as fits. `tail` is the part that matters least and
// is set smaller: a bitcoin amount's fifth to eighth decimal places, a dollar amount's cents, the
// word after a count of sats. `above` is a quiet line over the amount (the same amount another
// way), which takes no room of its own. With `onPress`, tapping the amount changes how it is shown.
const TAIL = .56;
export function BigAmount({ head, tail = '', width, testID, above, onPress, label }: {
  head: string; tail?: string; width: number; testID?: string; above?: string; onPress?: () => void; label?: string;
}) {
  const size = Math.min(58, (width - 44) / (Math.max(6, head.length + tail.length * TAIL) * .6));
  const amount = <>
    {!!above && <Text style={[h.label, { position: 'absolute', top: -23 }]} numberOfLines={1}>{above}</Text>}
    <Text testID={testID} style={[h.amount, { fontSize: size, lineHeight: size * 1.1, letterSpacing: -size * .045 }]}>{head}{!!tail && <Text style={{ fontSize: size * TAIL, letterSpacing: -size * TAIL * .03 }}>{tail}</Text>}</Text>
  </>;
  if (!onPress) return <View style={{ alignItems: 'center' }}>{amount}</View>;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint="Changes how the amount is shown" onPress={onPress} hitSlop={{ top: 26, bottom: 4, left: 20, right: 20 }}
    style={({ pressed }) => [{ alignItems: 'center' }, press(pressed)]}>{amount}</Pressable>;
}

export function Card({ children, style }: { children: React.ReactNode; style?: object }) {
  return <Glass style={[h.card, style]} blur={30}>{children}</Glass>;
}
// A card that is not glass, for a long list: glass re-reads what is behind it at every move, and
// a sheet of it taller than the screen is more than an older phone can scroll smoothly. Over a
// page's blurred backdrop the two look alike.
export function Plate({ children, style }: { children: React.ReactNode; style?: object }) {
  return <View style={[h.card, { backgroundColor: 'rgba(255,255,255,.09)', overflow: 'hidden' }, style]}>{children}</View>;
}
export function CardHeading({ children }: { children: string }) { return <Text style={h.heading}>{children}</Text>; }

// A named group of settings rows. On the settings page (inside `Grouped`) it is a glass card
// with its name inside, as the home screens' cards are; elsewhere, a small heading over flat rows.
export function Section({ title, testID, children }: { title: string; testID?: string; children: React.ReactNode }) {
  if (!useContext(Grouped)) return <View testID={testID} style={{ marginTop: 34 }}><Text style={s.sheetEyebrow}>{title}</Text><View style={{ marginTop: 12 }}>{children}</View></View>;
  return <View testID={testID} style={{ marginTop: 12 }}><Card><Text accessibilityRole="header" style={[h.heading, { paddingBottom: 4 }]}>{title}</Text>{children}</Card></View>;
}

// A ring that turns: something is on its way, or being done.
export function Spinner({ size = 22 }: { size?: number }) {
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, []);
  const width = Math.max(2, size * .115);
  return <Animated.View accessibilityElementsHidden style={{ width: size, height: size, borderRadius: size / 2, borderWidth: width, borderColor: 'rgba(255,255,255,.25)', borderTopColor: white,
    transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}/>;
}

const badges = { plain: 'rgba(255,255,255,.12)', green: '#2BB868', mint: '#2FB98A', amber: '#F28A38', violet: '#7B62F0' };
// `icon` 'wait' is the turning ring: a row for something still happening.
export function Badge({ icon, tone = 'plain' }: { icon: GlyphName | 'wait'; tone?: keyof typeof badges }) {
  return <View style={[h.badge, { backgroundColor: badges[tone] }]}>{icon === 'wait' ? <Spinner/> : <Glyph name={icon} size={icon === 'check' ? 20 : 22}/>}</View>;
}

// A row in a card: what it is, a line about it, and on the right an amount, a button or a chevron.
export function Row({ icon, tone, title, detail, accent, amount, worth, action, onPress, label, disabled = false }: {
  icon: GlyphName | 'wait'; tone?: keyof typeof badges; title: string; detail?: string;
  // Words at the start of the detail that are good news, e.g. "Ready now".
  accent?: string; amount?: string;
  // Under the amount: what it is worth in dollars.
  worth?: string; action?: string; onPress?: () => void; label?: string; disabled?: boolean;
}) {
  const inside = <>
    <Badge icon={icon} tone={tone}/>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={h.rowTitle} numberOfLines={1}>{title}</Text>
      {!!detail && <Text style={h.rowDetail} numberOfLines={2}>{accent && <Text style={{ color: '#4BE0A0' }}>{accent}</Text>}{accent ? ' · ' : ''}{detail}</Text>}
    </View>
    {amount ? <View style={{ alignItems: 'flex-end' }}><Text style={h.rowAmount}>{amount}</Text>{!!worth && <Text style={h.rowDetail}>{worth}</Text>}</View>
      : action ? <View style={h.take}><Text style={h.takeText}>{action}</Text></View>
      : onPress ? <Glyph name="chevron" size={16} color="rgba(255,255,255,.5)"/> : null}
  </>;
  if (!onPress) return <View style={h.row}>{inside}</View>;
  // A row named for what it does is read out with what it shows.
  return <Pressable accessibilityRole="button" accessibilityLabel={label ?? title} accessibilityHint={label && label !== title ? [title, detail, amount].filter(Boolean).join(', ') : undefined}
    onPress={onPress} disabled={disabled} style={({ pressed }) => [h.row, press(pressed, disabled)]}>{inside}</Pressable>;
}

export function CardLink({ title, onPress }: { title: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={({ pressed }) => [{ paddingTop: 12, paddingBottom: 14, alignItems: 'center' }, press(pressed)]}>
    <Text style={{ color: white, fontSize: 15.5, fontWeight: '500' }}>{title}</Text>
  </Pressable>;
}

// A button on the bottom edge. The first of a pair is white; the second is glass.
export function Cta({ title, label = title, icon, onPress, glass = false, disabled = false, busy = false }: {
  title: string; label?: string; icon?: GlyphName; onPress: () => void; glass?: boolean; disabled?: boolean; busy?: boolean;
}) {
  const ink = glass ? white : '#000';
  const inside = <>{icon && <Glyph name={icon} size={21} color={ink}/>}<Text style={[h.ctaText, { color: ink }]} numberOfLines={1}>{title}</Text></>;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ busy }} onPress={onPress} disabled={disabled}
    style={({ pressed }) => [{ flex: 1, opacity: disabled ? .45 : 1, transform: [{ scale: pressed ? .97 : 1 }] }]}>
    {glass ? <Glass interactive style={[h.cta, { boxShadow: glassEdge }]} tint="rgba(255,255,255,.14)" blur={24}>{inside}</Glass>
      : <View style={[h.cta, { backgroundColor: white, boxShadow: '0 10px 30px -10px rgba(0,0,0,.6)' }]}>{inside}</View>}
  </Pressable>;
}

// Brings its children in when `name` changes, as one screen's content replaces another's: they
// fade in. Liquid Glass does not draw in a view made while something above it is see-through,
// so on an iPhone that has it they rise a little into place instead.
export function Arrive({ name, children, style }: { name: string; children: React.ReactNode; style?: object }) {
  const shown = useRef(new Animated.Value(1)).current, [seen, setSeen] = useState(name);
  useEffect(() => {
    if (name === seen) return;
    setSeen(name);
    shown.setValue(0);
    Animated.timing(shown, { toValue: 1, duration: 280, delay: 60, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [name]);
  return <Animated.View style={[style, liquid ? { transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] } : { opacity: shown }]} pointerEvents="box-none">{children}</Animated.View>;
}

export const h = StyleSheet.create({
  orb: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', boxShadow: glassEdge },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 38, paddingHorizontal: 16, borderRadius: 19, boxShadow: glassEdge },
  pillText: { color: white, fontSize: 15, fontWeight: '500', letterSpacing: -.15 },
  note: { borderRadius: 24, paddingHorizontal: 18, paddingTop: 15, paddingBottom: 16, boxShadow: 'inset 0 1px 0 rgba(255,255,255,.32), inset 0 0 0 .5px rgba(255,255,255,.16), 0 22px 44px -12px rgba(0,0,0,.5)' },
  noteTitle: { color: white, fontSize: 15.5, fontWeight: '600', letterSpacing: -.15 },
  noteText: { color: 'rgba(255,255,255,.86)', fontSize: 14.5, lineHeight: 20, letterSpacing: -.15 },
  amount: { color: white, fontWeight: '700', textAlign: 'center', fontVariant: ['tabular-nums'], fontFamily: Platform.OS === 'web' ? fonts.number : undefined, textShadowColor: 'rgba(0,0,0,.35)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 22 },
  head: { color: white, fontSize: 36, lineHeight: 40, fontWeight: '700', letterSpacing: -1.4, textAlign: 'center', paddingHorizontal: 26, textShadowColor: 'rgba(0,0,0,.35)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 22 },
  label: { color: 'rgba(255,255,255,.9)', fontSize: 15, fontWeight: '500', letterSpacing: -.15, textAlign: 'center' },
  card: { borderRadius: 26, paddingVertical: 6, boxShadow: 'inset 0 1px 0 rgba(255,255,255,.07)' },
  heading: { color: soft, fontSize: 14, fontWeight: '500', letterSpacing: -.14, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 11, paddingHorizontal: 18 },
  badge: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', boxShadow: 'inset 0 1px 0 rgba(255,255,255,.25)' },
  rowTitle: { color: white, fontSize: 16.5, fontWeight: '500', letterSpacing: -.25 },
  rowDetail: { color: soft, fontSize: 14, marginTop: 1, letterSpacing: -.07 },
  rowAmount: { color: white, fontSize: 16.5, fontWeight: '500', fontVariant: ['tabular-nums'], fontFamily: Platform.OS === 'web' ? fonts.number : undefined },
  take: { height: 34, paddingHorizontal: 15, borderRadius: 17, backgroundColor: white, alignItems: 'center', justifyContent: 'center' },
  takeText: { color: '#000', fontSize: 14.5, fontWeight: '600' },
  cta: { height: 58, borderRadius: 29, flexDirection: 'row', gap: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  ctaText: { fontSize: 17.5, fontWeight: '600', letterSpacing: -.35 },
  quiet: { color: 'rgba(255,255,255,.78)', fontSize: 15, fontWeight: '500', textAlign: 'center' },
});
