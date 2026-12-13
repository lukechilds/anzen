import React, { useContext, useEffect, useState } from 'react';
import { AppState, View } from 'react-native';
import { Text, TextInput } from './ui/Text';
import { Button } from './AnzenApp';
import { Disc, Fine, Grouped, MenuRow, Under, Warning, g } from './DarkSurfaces';
import { Section } from './Home';
import { JsonObject } from './transport';
import { colors, styles as s } from './theme';

// This device's recovery phrase: shown on request, and imported in place of the device's own keys
// only before vault setup (Rust refuses later, and keeps the replaced keys on the device). For a
// wallet, also whether its keys are saved in iCloud Keychain, as Rust reports it.
export default function RecoveryPhrase({ signer, network, hasKeys, canImport, busy, run, secure, onImported, backup, findSaved }: {
  signer: boolean;
  network: string;
  // Whether there are keys to show yet. A signer only makes its key when it first pairs.
  hasKeys: boolean;
  canImport: boolean;
  busy: boolean;
  run: (command: JsonObject, after?: (value: JsonObject) => void) => Promise<unknown>;
  secure: (action: () => unknown) => Promise<void>;
  onImported: (identity: JsonObject) => void;
  // Whether the wallet's keys are saved beyond this phone. A signer's never are.
  backup?: { state: string; reason?: string } | null;
  // Looks for saved wallets this phone could restore. Offered only before vault setup.
  findSaved?: () => void;
}) {
  const [words, setWords] = useState<string[] | null>(null);
  const [importing, setImporting] = useState(false);
  const [typed, setTyped] = useState('');
  const keys = signer ? 'signer’s key' : 'wallet';
  const grouped = useContext(Grouped);
  // The words leave the screen with the app, so they are not in the app switcher's picture of it.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state !== 'active') setWords(null); });
    return () => subscription.remove();
  }, []);
  const show = () => words ? setWords(null)
    : void secure(() => run({ method: 'recovery_phrase' }, value => setWords(String(value.words).split(' '))));
  // Replacing this device's keys needs its owner, as showing them does.
  const importPhrase = () => void secure(() => run({ method: 'import_recovery_phrase', network, words: typed }, identity => {
    setTyped(''); setImporting(false); setWords(null); onImported(identity);
  }));
  // Only what is known to be true: the app can tell the keys were saved for syncing, not that
  // iCloud Keychain is switched on or has finished.
  const saved = !backup ? null
    : backup.state === 'saved' ? ['Saved to iCloud Keychain', 'A new iPhone on your Apple Account can restore this wallet, as long as iCloud Keychain is on in the Settings app.']
    : backup.state === 'failed' ? ['Not saved to iCloud Keychain', `${backup.reason || 'It could not be saved.'} Your recovery phrase is the only way back if you lose this phone.`]
    : ['Kept on this phone only', 'This device has nowhere else to save your wallet. Your recovery phrase is the only way back if you lose this phone.'];
  return <Section testID="recovery-phrase" title="Recovery phrase">
      {/* Where the keys are kept: green when they are saved beyond this phone, amber when not. */}
      {hasKeys && saved && (grouped ? <View testID="key-backup" style={[g.row, { alignItems: 'flex-start' }]}>
        <Disc icon="cloud" tone={backup?.state === 'saved' ? '#2BB868' : '#F28A38'}/>
        <View style={{ flex: 1, minWidth: 0 }}><Text style={g.title}>{saved[0]}</Text><Text style={g.detail}>{saved[1]}</Text></View>
      </View> : <View testID="key-backup" style={{ paddingBottom: 10 }}>
        <Text style={{ color: colors.text, fontSize: 14, fontWeight: '500' }}>{saved[0]}</Text>
        <Text style={[s.tiny, { color: colors.quiet, marginTop: 2 }]}>{saved[1]}</Text>
      </View>)}
      {hasKeys && <MenuRow disc="key" title={words ? 'Hide recovery phrase' : 'Show recovery phrase'} subtitle={`The words that restore this ${keys}.`} onPress={show} disabled={busy}/>}
      {words && <Under style={{ paddingBottom: grouped ? 16 : 12 }}>
        <Warning>Anyone with these words can take your bitcoin. Write them down and keep them offline. Never share them or type them into a website.</Warning>
        <View testID="recovery-phrase-words" style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 12 }}>
          {words.map((word, index) => <View key={index} style={{ width: '50%', flexDirection: 'row', alignItems: 'baseline', paddingVertical: grouped ? 6 : 5 }}>
            <Text style={{ color: grouped ? 'rgba(255,255,255,.45)' : colors.faint, fontSize: grouped ? 13 : 12, width: 24, textAlign: 'right', marginRight: 10, fontVariant: ['tabular-nums'] }}>{index + 1}</Text>
            <Text selectable={false} style={grouped ? { color: '#fff', fontSize: 16.5, fontWeight: '500', letterSpacing: -.2 } : { color: colors.text, fontSize: 14 }}>{word}</Text>
          </View>)}
        </View>
      </Under>}
      {canImport && findSaved && backup && backup.state !== 'unavailable' && <MenuRow disc="cloud" title="Restore a saved wallet" subtitle="From your iCloud Keychain. Only before vault setup." onPress={findSaved} disabled={busy}/>}
      {canImport && <MenuRow disc="receive" title="Import recovery phrase" subtitle="Only before vault setup." onPress={() => setImporting(!importing)} disabled={busy}/>}
      {canImport && importing && <Under>
        <Fine>
          {signer ? 'This signer’s key is replaced by the one these words restore. The current key stays on the device, set aside.'
            : 'This wallet is replaced by the one these words restore. The current wallet’s keys stay on the device, set aside. A wallet that has had transactions can’t be replaced.'}
        </Fine>
        <Text style={s.label}>Recovery phrase words</Text>
        <TextInput accessibilityLabel="Recovery phrase words" style={[s.input, { minHeight: 96, textAlignVertical: 'top' }]} value={typed} onChangeText={setTyped}
          multiline autoFocus autoCapitalize="none" autoCorrect={false} autoComplete="off" spellCheck={false} textContentType="none" keyboardType="ascii-capable" placeholder="12 or 24 words, separated by spaces" placeholderTextColor={colors.faint}/>
        <Button title="Import" primary disabled={busy || !typed.trim()} onPress={importPhrase}/>
      </Under>}
  </Section>;
}
