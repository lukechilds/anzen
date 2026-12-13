// Small choices about how the app looks (which unit amounts are shown in), kept between launches
// in a file of the app's own. Nothing secret. The browser emulator keeps them in the page's
// storage (remember.web.ts).
import { File, Paths } from 'expo-file-system';

const file = () => new File(Paths.document, 'anzen-display.json');

export function recall(): Record<string, string> {
  try { const saved = file(); return saved.exists ? JSON.parse(saved.textSync()) : {}; }
  catch { return {}; }
}
export function remember(values: Record<string, string>) {
  try { const saved = file(); if (!saved.exists) saved.create(); saved.write(JSON.stringify({ ...recall(), ...values })); }
  catch { /* Only a convenience. */ }
}
