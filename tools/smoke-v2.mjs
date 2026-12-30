import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = pathToFileURL(path.join(root, 'dist', 'index.html')).href + '?scar=0';
const shots = path.join(root, 'shots');
await mkdir(shots, { recursive: true });

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
const errors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push('console: ' + msg.text());
});
page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));

await page.goto(url, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 60000 });
await page.waitForTimeout(2200);
const titleState = await page.evaluate(() => window.__NOCTILUCA__.getState());
console.log('title state:', JSON.stringify({
  ready: titleState.ready, dpr: titleState.dpr, scale: titleState.scale,
  assets: titleState.assets, render: titleState.render, fps: titleState.fps,
}, null, 2));
await page.screenshot({ path: path.join(shots, 'v2-title.png') });

await page.evaluate(() => window.__NOCTILUCA__.start());
await page.waitForTimeout(1200);
// 让风铃/花园的星碑进入已聆听状态，预览图里不会被光柱挡住。
await page.evaluate(() => {
  const d = window.__NOCTILUCA__;
  d.discover('chime');
  d.discover('garden');
});
await page.evaluate(() => window.__NOCTILUCA__.setUiHidden(true));
await page.waitForTimeout(500);
const views = [
  ['arch', 0, 21.5, 0, 15.5, 0.10, 'v2-arch.png'],
  ['heart', 0, -6.5, 0, -13, 0.14, 'v2-heart.png'],
  ['tree', -17.0, -19.5, -27.5, -24.2, 0.27, 'v2-tree.png'],
  ['chimes', 17.5, -10.0, 27.8, -14.2, 0.15, 'v2-chimes.png'],
  ['orrery', 0.0, -42.2, 0, -52, 0.22, 'v2-orrery.png'],
  ['garden', 31.0, -45.0, 37, -50, 0.12, 'v2-garden.png'],
];
for (const [name, x, z, tx, tz, pitch, file] of views) {
  await page.evaluate(([x, z, tx, tz, pitch]) => {
    const d = window.__NOCTILUCA__;
    d.teleport(x, z, 0, pitch);
    d.lookAt(tx, tz, pitch);
  }, [x, z, tx, tz, pitch]);
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(shots, file) });
  const s = await page.evaluate(() => window.__NOCTILUCA__.getState());
  console.log(name, JSON.stringify({ pos: s.pos, render: s.render, fps: s.fps, scale: s.scale }));
}
console.log('errors:', errors.length);
for (const e of errors) console.log(e);
await browser.close();
