import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'shots');
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.browsers ? null : browser.contexts()[0];
const page = browser.contexts()[0].pages()[0];
await page.setViewportSize({ width: 1440, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(pathToFileURL(path.join(root, 'dist', 'index.html')).href, { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(1200);
await page.evaluate(() => window.__NOCTILUCA__.start());
await page.waitForTimeout(1800);
await page.evaluate(() => window.__NOCTILUCA__.setUiHidden(true));
await page.waitForTimeout(500);

// 站在水上，低头看足下星环
await page.evaluate(() => { const d = window.__NOCTILUCA__; d.teleport(12, 0, 0, -1.05); });
await page.waitForTimeout(1200);
await page.screenshot({ path: path.join(shots, 'foot-ring-stand.png') });
console.log('foot uniform (stand):', JSON.stringify(await page.evaluate(() => { const d = window.__NOCTILUCA__; const u = d.world.env.water.uniforms.uFoot.value; return { u: [u.x, u.y, u.z], pos: [d.state.pos.x, d.state.pos.z], footGlow: d.state.footGlow }; })));

// 向前走时看足下星环
await page.keyboard.down('w');
await page.waitForTimeout(900);
await page.screenshot({ path: path.join(shots, 'foot-ring-walk.png') });
console.log('foot uniform (walk):', JSON.stringify(await page.evaluate(() => { const d = window.__NOCTILUCA__; const u = d.world.env.water.uniforms.uFoot.value; const c = d.camera.position, p = d.state.pos; return { u: [+u.x.toFixed(2), +u.y.toFixed(2), +u.z.toFixed(2)], dx: +(c.x - p.x).toFixed(4), dz: +(c.z - p.z).toFixed(4) }; })));
await page.keyboard.up('w');
await page.waitForTimeout(300);

// 相机实际朝向 vs 实际位移
for (const yaw of [0, 0.7, -1.2, 2.5]) {
  await page.evaluate((y) => { const d = window.__NOCTILUCA__; d.teleport(12, 0, y, 0); }, yaw);
  await page.waitForTimeout(350);
  const before = await page.evaluate(() => {
    const d = window.__NOCTILUCA__; const f = d.camera.getWorldDirection(new (d.camera.position.constructor)());
    return { x: d.state.pos.x, z: d.state.pos.z, fx: f.x, fz: f.z };
  });
  await page.keyboard.down('w');
  await page.waitForTimeout(650);
  await page.keyboard.up('w');
  await page.waitForTimeout(120);
  const after = await page.evaluate(() => { const p = window.__NOCTILUCA__.state.pos; return { x: p.x, z: p.z }; });
  const dx = after.x - before.x, dz = after.z - before.z;
  const len = Math.hypot(dx, dz) || 1;
  const flen = Math.hypot(before.fx, before.fz) || 1;
  const dot = (dx / len) * (before.fx / flen) + (dz / len) * (before.fz / flen);
  console.log(`yaw=${yaw}: cameraForward=(${before.fx.toFixed(3)},${before.fz.toFixed(3)}) move=(${dx.toFixed(2)},${dz.toFixed(2)}) align=${dot.toFixed(4)}`);
}
console.log('ERRORS', errors.join('\n') || '(none)');
await browser.close();
