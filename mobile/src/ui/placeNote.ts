// The note that says what the wallet or the vault is. On iOS it is the system's popover, pointing
// at the pill that opened it. Elsewhere there is none, and the app draws its own (PlaceNote, in Home.tsx).
import { Platform, View } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type Runtime = { explain?: (icon: string, title: string, lines: string[], x: number, y: number, width: number, height: number) => Promise<void> };
const runtime = Platform.OS === 'ios' ? requireOptionalNativeModule<Runtime>('AnzenRuntime') : null;

// Shows the note from `anchor`. False where the system has no popover: the caller shows its own.
export function explain(anchor: View | null, note: { icon: string; title: string; lines: string[] }): boolean {
  const show = runtime?.explain;
  if (!show || !anchor) return false;
  anchor.measureInWindow((x, y, width, height) => { void show(note.icon, note.title, note.lines, x, y, width, height).catch(() => {}); });
  return true;
}
