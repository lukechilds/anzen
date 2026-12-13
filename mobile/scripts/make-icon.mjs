// Writes the app icon: the wallet's dawn, cropped square, as the app's own landscape draws it.
// The drawing is the app's code (src/ui/Landscape.web.tsx), which runs in a browser, so this asks
// the built design page for it. Run after `npm run export:web`:
//
//   node scripts/make-icon.mjs
//
// It writes assets/icon.png (iOS, and the base for everything else) and
// assets/adaptive-icon.png (Android's foreground layer: the same picture, which fills it).
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

const mobile = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (!existsSync(resolve(mobile, 'dist/design.html'))) throw new Error('Build the web app first: npm run export:web');
const port = 8085;
const server = spawn(process.execPath, [resolve(mobile, 'scripts/preview-web.mjs')], { cwd: mobile, env: { ...process.env, ANZEN_STATIC_PORT: String(port) }, stdio: 'ignore' });
try {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (let tries = 0; ; tries++) {
    try { await page.goto(`http://localhost:${port}/design.html`); break; }
    catch (error) { if (tries > 40) throw error; await new Promise(resolve => setTimeout(resolve, 250)); }
  }
  await page.waitForFunction(() => typeof window.anzenIcon === 'function');
  const drawn = Buffer.from((await page.evaluate(() => window.anzenIcon(1024))).split(',')[1], 'base64');
  // An app icon has no see-through part, and iOS wants a file that cannot have one.
  const png = PNG.sync.write(PNG.sync.read(drawn), { colorType: 2 });
  for (const file of ['assets/icon.png', 'assets/adaptive-icon.png']) { writeFileSync(resolve(mobile, file), png); console.log(`${file}: ${png.length} bytes`); }
  await browser.close();
} finally { server.kill(); }
