// The browser emulator's settings rows: the question opens under the row, in the page. A device
// asks with the system's switch, alert and action sheet instead (Rows.tsx).
import React, { useContext, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Button } from '../AnzenApp';
import { Fine, Grouped, MenuRow, Under, Warning, g } from '../DarkSurfaces';
import { IconName } from '../DarkChrome';
import { colors, styles as s } from '../theme';
import { Text } from './Text';

export interface Option<Key extends string> { key: Key; label: string; note: string }

export function ToggleRow({ title, subtitle, value, question, onChange, icon, disabled = false }: {
  title: string; subtitle: string; value: boolean; question: string; onChange: (value: boolean) => void; icon?: IconName; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <MenuRow title={title} subtitle={subtitle} disc={icon} value={value ? 'On' : 'Off'} disabled={disabled} onPress={() => setOpen(!open)}/>
    {open && <Under>
      <Fine>{question}</Fine>
      <Button title={value ? 'Turn off' : 'Turn on'} primary onPress={() => { setOpen(false); onChange(!value); }}/>
    </Under>}
  </>;
}

function Choice({ title, note, selected, onPress }: { title: string; note: string; selected: boolean; onPress: () => void }) {
  const grouped = useContext(Grouped);
  return <Pressable accessibilityRole="radio" accessibilityLabel={title} aria-checked={selected} onPress={onPress}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 4, opacity: pressed ? .6 : 1 })}>
    <View style={{ flex: 1 }}>
      <Text style={grouped ? [g.title, { fontSize: 15.5 }] : { color: colors.text, fontSize: 14, fontWeight: '500' }}>{title}</Text>
      <Fine style={{ marginTop: 2 }}>{note}</Fine>
    </View>
    {selected && <Text style={{ color: colors.mint, fontSize: 14 }}>✓</Text>}
  </Pressable>;
}

export function SelectRow<Key extends string>({ title, subtitle, options, selected, onSelect, picked = selected, open = false, onOpen, icon, children }: {
  title: string; subtitle: string; options: Option<Key>[]; selected: Key; onSelect: (key: Key) => void; icon?: IconName;
  picked?: Key; open?: boolean; onOpen?: (open: boolean) => void; children?: React.ReactNode;
}) {
  return <>
    <MenuRow title={title} subtitle={subtitle} disc={icon} value={options.find(option => option.key === selected)?.label} onPress={() => onOpen?.(!open)}/>
    {open && <Under>
      {options.map(option => <Choice key={option.key} title={option.label} note={option.note} selected={picked === option.key} onPress={() => onSelect(option.key)}/>)}
      {children}
    </Under>}
  </>;
}

export function ConfirmRow({ title, subtitle, warning, note, action, danger = false, onConfirm, icon, disabled = false }: {
  title: string; subtitle: string; warning: string; note?: string; action: string; danger?: boolean; onConfirm: () => void; icon?: IconName; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <MenuRow title={title} subtitle={subtitle} disc={icon} onPress={() => setOpen(!open)} disabled={disabled}/>
    {open && <Under>
      {danger ? <Warning>{warning}</Warning> : <Fine>{warning}</Fine>}
      {!!note && <Fine style={{ marginTop: 8 }}>{note}</Fine>}
      <Button title={action} danger={danger} primary={!danger} disabled={disabled} onPress={() => { setOpen(false); onConfirm(); }}/>
    </Under>}
  </>;
}

// In the page the warning and its button sit under the row; nothing pops up.
export function confirmDanger(_title: string, _message: string, _action: string): Promise<boolean> {
  return Promise.resolve(true);
}
export const asksInline = true;
