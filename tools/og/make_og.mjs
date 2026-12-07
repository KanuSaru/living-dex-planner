// Renders the link-preview images src/og.png and src/og-es.png (1200 × 630) from tools/og/og.html with a local Chromium,
// through the DevTools protocol, so it needs no npm packages.
//
// Usage (from the repo root, after ./build.sh so generated/sprites exists, with internet for the fonts):
//   node tools/og/make_og.mjs
// Chromium is found in $CHROME, then on PATH, then in Playwright's cache (~/.cache/ms-playwright).
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const TEMPLATE = join(HERE, 'og.html');
const OUT = { en: join(ROOT, 'src', 'og.png'), es: join(ROOT, 'src', 'og-es.png') };
const W = 1200, H = 630;
const FONTS = ['800 80px "M PLUS Rounded 1c"', '700 24px "M PLUS Rounded 1c"', '400 27px "Atkinson Hyperlegible"'];

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const name of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable']) {
    try { return execFileSync('which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not on PATH */ }
  }
  const cache = join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(cache)) {
    for (const d of readdirSync(cache).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse()) {
      const p = join(cache, d, 'chrome-linux64', 'chrome');
      if (existsSync(p)) return p;
    }
  }
  throw new Error('Chromium not found: set CHROME to its path');
}

if (!existsSync(join(ROOT, 'generated', 'sprites', 'bw.webp'))) throw new Error('generated/sprites/bw.webp is missing: run ./build.sh first');

const port = 9222 + Math.floor(Math.random() * 700);
const chrome = spawn(findChrome(), ['--headless', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  '--allow-file-access-from-files', `--remote-debugging-port=${port}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  let targets = [];
  for (let i = 0; i < 50 && !targets.length; i++) {
    try { targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === 'page'); } catch { /* starting */ }
    if (!targets.length) await sleep(200);
  }
  if (!targets.length) throw new Error('Chromium did not start');
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.result.value;

  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Page.enable');
  for (const lang of ['en', 'es']) {
    await send('Page.navigate', { url: `${pathToFileURL(TEMPLATE).href}?lang=${lang}` });
    await sleep(1500);
    // ask for each face by name (with a Latin sample), then check it really loaded
    await evaluate(`Promise.all(${JSON.stringify(FONTS)}.map((f) => document.fonts.load(f, 'Living Dex'))).then(() => document.fonts.ready).then(() => true)`);
    const missing = await evaluate(`${JSON.stringify(FONTS)}.filter((f) => !document.fonts.check(f, 'Living Dex'))`);
    if (missing.length) throw new Error(`fonts did not load (no internet?): ${missing.join(', ')}`);
    const loaded = await evaluate(`Promise.all(['../../generated/sprites/bw.webp', '../../src/icons/icon.svg'].map((src) => new Promise((r) => { const i = new Image(); i.onload = () => r(i.naturalWidth); i.onerror = () => r(0); i.src = src; })))`);
    if (loaded.includes(0)) throw new Error('the sprite sheet or the logo did not load');
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
    writeFileSync(OUT[lang], Buffer.from(shot.result.data, 'base64'));
    console.log(`wrote ${OUT[lang]}`);
  }
  ws.close();
} finally {
  chrome.kill();
}
