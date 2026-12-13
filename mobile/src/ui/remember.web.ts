// Small choices about how the app looks, kept by the browser emulator in the page's storage. A
// device keeps them in a file (remember.ts).
const KEY = 'anzen-display';

export function recall(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}'); }
  catch { return {}; }
}
export function remember(values: Record<string, string>) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...recall(), ...values })); }
  catch { /* Only a convenience. */ }
}
