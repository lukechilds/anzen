// The design page is the same build as the emulator, opened at /design.html: give it a file of
// that name, so any static host serves it without a rewrite rule.
import { copyFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = resolve(dirname(fileURLToPath(import.meta.url)), '../dist');
copyFileSync(resolve(dist, 'index.html'), resolve(dist, 'design.html'));
