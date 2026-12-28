import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(pathToFileURL(path.join(root, 'dist', 'index.html')).href, { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(1600);
await page.evaluate(() => window.__NOCTILUCA__.start());
await page.waitForTimeout(1800);

// 路线可达性：不用 teleport，真实按住 W、用 lookAt 转向导航，从当前位置走到每处星迹并聆听。
const BEACONS = [
  ['awaken', 0, 10.2],
  ['tree', -23.5, -23.3],
  ['chime', 23.2, -13.5],
  ['observatory', 0, -45.5],
  ['garden', 31.6, -50],
];
let failures = 0;
for (const [id, bx, bz] of BEACONS) {
  let arrived = false, stuck = 0, last = null;
  const t0 = Date.now();
  await page.keyboard.down('w');
  while (Date.now() - t0 < 60000) {
    const s = await page.evaluate(([tx, tz]) => {
      const d = window.__NOCTILUCA__;
      d.lookAt(tx, tz);
      const p = d.state.pos;
      return { x: p.x, z: p.z, d: Math.hypot(tx - p.x, tz - p.z), playing: d.state.playing, paused: d.state.paused };
    }, [bx, bz]);
    if (!s.playing || s.paused) { errors.push(`${id}: not playing/paused mid-walk`); break; }
    if (s.d < 3.2) { arrived = true; break; }
    if (last && Math.hypot(s.x - last.x, s.z - last.z) < 0.02) stuck++; else stuck = 0;
    last = s;
    if (stuck > 10) { errors.push(`${id}: stuck at (${s.x.toFixed(2)}, ${s.z.toFixed(2)})`); break; }
    await page.waitForTimeout(200);
  }
  await page.keyboard.up('w');
  const dist = await page.evaluate(([tx, tz]) => {
    const p = window.__NOCTILUCA__.state.pos; return Math.hypot(tx - p.x, tz - p.z);
  }, [bx, bz]);
  if (arrived) {
    await page.keyboard.press('e');
    await page.waitForTimeout(500);
    const got = await page.evaluate((i) => window.__NOCTILUCA__.getState().discovered.includes(i), id);
    console.log(`${got ? 'PASS' : 'FAIL'}  walk+listen ${id} — dist=${dist.toFixed(2)}s discovered=${got}`);
    if (!got) failures++;
  } else {
    console.log(`FAIL  walk ${id} — dist=${dist.toFixed(2)}s arrived=${arrived} stuck=${stuck}`);
    failures++;
  }
}
console.log('ERRORS', errors.join('\n') || '(none)');
console.log(failures === 0 && errors.length === 0 ? 'SUMMARY routes all passed' : `SUMMARY ${failures} failed`);
await browser.close();
process.exit(failures === 0 && errors.length === 0 ? 0 : 1);
