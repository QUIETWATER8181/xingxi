import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = await browser.newContext({ viewport: { width: 1463, height: 854 }, deviceScaleFactor: 1.5 });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const url = pathToFileURL(path.join(root, 'dist', 'index.html')).href;
await page.goto(url, { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => { try { localStorage.clear(); } catch (err) {} });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(1200);
await page.locator('#btn-start').click({ force: true });
await page.waitForTimeout(2400);
const sample = () => page.evaluate(() => {
  const d = window.__NOCTILUCA__; const gl = d.renderer.getContext(); const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  let maxSum = 0, nonBlack = 0, total = 0, sum = 0;
  for (let iy = 1; iy <= 9; iy++) for (let ix = 1; ix <= 9; ix++) {
    const px = new Uint8Array(4);
    gl.readPixels(Math.floor(w * ix / 10), Math.floor(h * iy / 10), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const s = px[0] + px[1] + px[2]; if (s > 18) nonBlack++; if (s > maxSum) maxSum = s; sum += s; total++;
  }
  return { maxSum, nonBlack, total, avg: Math.round(sum / total) };
});
const poses = [
  { name: 'spawn', x: 0, z: 21.5, y: 0 },
  { name: 'platform-center', x: 0, z: 14.4, y: 2.34 },
  { name: 'beacon-awaken', x: 0, z: 12.0, y: 2.1 },
  { name: 'beacon-tree', x: -23.5, z: -20.0, y: 4.47 },
  { name: 'beacon-chime', x: 23.2, z: -10.5, y: 2.2 },
  { name: 'beacon-orrery', x: 0, z: -42.0, y: 2.0 },
  { name: 'beacon-garden', x: 32.4, z: -49.4, y: 3.44 },
  { name: 'lake', x: 0, z: 2.0, y: 0 },
];
let tested = 0; const failures = [];
for (const p of poses) {
  for (let deg = -180; deg < 180; deg += 15) {
    const yaw = -(deg * Math.PI / 180); // compass heading = deg
    await page.evaluate(([x, z, yaw]) => { const d = window.__NOCTILUCA__; d.teleport(x, z, yaw, 0.06); }, [p.x, p.z, yaw]);
    await page.waitForTimeout(115);
    const s = await sample();
    tested++;
    if (s.nonBlack < 3 || s.avg < 6) { failures.push({ pose: p.name, heading: deg, ...s }); console.log('BLACK?', p.name, deg, JSON.stringify(s)); }
  }
  console.log('swept', p.name);
}
console.log(`SWEEP DONE tested=${tested} failures=${failures.length} errors=${errors.length}`);
if (failures.length) console.log(JSON.stringify(failures, null, 2));
if (errors.length) console.log(errors.join('\n'));
await context.close();
await browser.close();
