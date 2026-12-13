import React, { useContext } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui/Text';
import { Icon, IconName } from './DarkChrome';
import { colors, fonts, formatBtc, styles as s } from './theme';

const c = { text: colors.text, secondary: colors.secondary, dim: colors.muted, muted: colors.quiet, faint: colors.faint };

export function IconButton({ label, name, onPress, disabled = false }: { label: string; name: IconName; onPress: () => void; disabled?: boolean }) {
  // The circle is 34 points across; its touch area reaches the 44 a finger needs.
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled} hitSlop={5}
    style={({ pressed }) => [d.iconButton, { opacity: disabled ? .35 : pressed ? .6 : 1 }]}><Icon name={name} size={16}/></Pressable>;
}

// Whether rows are in a card of their own section, as on the settings page (see `Section`, in
// Home.tsx), or run flat down a sheet. In a card they are larger, with their mark in a disc.
export const Grouped = React.createContext(false);

// A row's mark, in a card.
export function Disc({ icon, tone }: { icon: IconName; tone?: string }) {
  return <View style={[g.disc, !!tone && { backgroundColor: tone }]}><Icon name={icon} size={18} color="#fff"/></View>;
}
// What a row opens beneath itself: a warning, a phrase, a form.
export function Under({ children, style }: { children: React.ReactNode; style?: object }) {
  const grouped = useContext(Grouped);
  return <View style={[grouped ? { paddingHorizontal: 18, paddingBottom: 14 } : { paddingHorizontal: 8, paddingBottom: 8 }, style]}>{children}</View>;
}
// A line of explanation there.
export function Fine({ children, style }: { children: React.ReactNode; style?: object }) {
  const grouped = useContext(Grouped);
  return <Text style={[grouped ? g.fine : [s.tiny, { color: colors.quiet, marginTop: 4 }], style]}>{children}</Text>;
}

// And a warning there: what could go wrong, in the colour that says so.
export function Warning({ children, style }: { children: React.ReactNode; style?: object }) {
  const grouped = useContext(Grouped);
  return <Text style={[s.errorText, { marginTop: 4 }, grouped && { fontSize: 14, lineHeight: 20, color: '#FF9D8A' }, style]}>{children}</Text>;
}

// A settings row: label, optional explanation, a value on the right and a faint chevron. `disc`
// is its mark when it is in a card; flat rows in a sheet go without one.
export function MenuRow({ title, subtitle, value, icon, disc, onPress, disabled = false }: { title: string; subtitle?: string; value?: string; icon?: IconName; disc?: IconName; onPress: () => void; disabled?: boolean }) {
  const grouped = useContext(Grouped);
  if (grouped) return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} disabled={disabled}
    style={({ pressed }) => [g.row, { opacity: disabled ? .4 : pressed ? .6 : 1 }]}>
    {(disc ?? icon) && <Disc icon={(disc ?? icon)!}/>}
    <View style={{ flex: 1, minWidth: 0 }}><Text style={g.title}>{title}</Text>{subtitle && <Text style={g.detail}>{subtitle}</Text>}</View>
    {value && <Text style={g.value}>{value}</Text>}<Icon name="chevron" size={14} color="rgba(255,255,255,.45)"/>
  </Pressable>;
  return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} disabled={disabled}
    style={({ pressed }) => [d.menuRow, { opacity: disabled ? .4 : pressed ? .6 : 1 }]}>
    {icon && <View style={d.avatar}><Icon name={icon} size={16}/></View>}
    <View style={{ flex: 1 }}><Text style={d.title}>{title}</Text>{subtitle && <Text style={d.subtitle}>{subtitle}</Text>}</View>
    {value && <Text style={d.rowValue}>{value}</Text>}<Icon name="chevron" size={12} color={c.faint}/>
  </Pressable>;
}

export interface Activity {
  txid: string; kind: 'received' | 'sent' | 'self_transfer'; balance_change_sats: number;
  confirmed: boolean; timestamp: number | null; fee_sats: number | null;
}
// Rows in a card, at the home screens' sizes.
export const g = StyleSheet.create({
  row: { minHeight: 60, paddingVertical: 11, paddingHorizontal: 18, flexDirection: 'row', gap: 14, alignItems: 'center' },
  disc: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,.12)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,.22)' },
  title: { color: '#fff', fontSize: 16.5, fontWeight: '500', letterSpacing: -.25 },
  detail: { color: 'rgba(255,255,255,.6)', fontSize: 14, lineHeight: 19, marginTop: 1, letterSpacing: -.07 },
  value: { color: 'rgba(255,255,255,.6)', fontSize: 15, marginRight: 2 },
  fine: { color: 'rgba(255,255,255,.66)', fontSize: 14, lineHeight: 20, letterSpacing: -.07 },
});
export const d = StyleSheet.create({
  iconButton: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,.06)', boxShadow: '0 0 0 .5px rgba(255,255,255,.14), 0 4px 12px rgba(0,0,0,.4)' },
  pill: { flex: 1, height: 52, borderRadius: 26, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: 'rgba(255,255,255,.08)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,.16), inset 0 -1px 0 rgba(255,255,255,.03), 0 0 0 .5px rgba(255,255,255,.07), 0 12px 26px rgba(0,0,0,.45)' },
  pillText: { color: c.text, fontSize: 14, fontWeight: '500' },
  menuRow: { minHeight: 52, paddingVertical: 15, flexDirection: 'row', gap: 12, alignItems: 'center' },
  rowValue: { color: c.muted, fontSize: 12, marginRight: 2 },
  title: { color: c.secondary, fontSize: 13.5, fontWeight: '400' },
  subtitle: { color: c.muted, fontSize: 11.5, marginTop: 3 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,.06)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,.10), 0 0 0 .5px rgba(255,255,255,.05)', alignItems: 'center', justifyContent: 'center' },
  list: { marginTop: 22, marginHorizontal: -6, paddingTop: 12 },
  month: { color: c.muted, fontSize: 11.5, fontWeight: '500', paddingTop: 20, paddingBottom: 4 },
  transaction: { flexDirection: 'row', alignItems: 'center', gap: 13, paddingVertical: 10 },
  // The dashed card bleeds into the margin so its avatar lines up with the rows around it.
  pending: { borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,.18)', borderRadius: 14, paddingVertical: 9, paddingHorizontal: 14, marginHorizontal: -14, marginBottom: 6 },
  value: { color: c.secondary, fontFamily: fonts.number, fontSize: 13, fontWeight: '500', fontVariant: ['tabular-nums'] },
  empty: { paddingVertical: 45, alignItems: 'center' },
});
