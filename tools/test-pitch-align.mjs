import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(pathToFileURL(path.join(root, 'dist', 'index.html')).href, { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(1200);
await page.evaluate(() => window.__NOCTILUCA__.start());
await page.waitForTimeout(1800);
for (const pitch of [0, -0.35, -0.75, 0.4]) {
  for (const yaw of [0, 0.7, -1.2]) {
    await page.evaluate(([y, p]) => { const d = window.__NOCTILUCA__; d.teleport(0, -28, y, p); }, [yaw, pitch]);
    await page.waitForTimeout(300);
    const before = await page.evaluate(() => {
      const d = window.__NOCTILUCA__; const c = d.camera;
      const f = c.getWorldDirection(c.position.clone());
      return { x: d.state.pos.x, z: d.state.pos.z, fx: f.x, fy: f.y, fz: f.z, order: c.rotation.order, rx: c.rotation.x, ry: c.rotation.y, rz: c.rotation.z, yaw: d.state.yaw, pitch: d.state.pitch };
    });
    await page.keyboard.down('w');
    await page.waitForTimeout(600);
    await page.keyboard.up('w');
    await page.waitForTimeout(150);
    const after = await page.evaluate(() => { const p = window.__NOCTILUCA__.state.pos; return { x: p.x, z: p.z }; });
    const dx = after.x - before.x, dz = after.z - before.z;
    const ml = Math.hypot(dx, dz) || 1;
    const fl = Math.hypot(before.fx, before.fz) || 1;
    const dot = (dx / ml) * (before.fx / fl) + (dz / ml) * (before.fz / fl);
    const angle = Math.atan2(dx, -dz) * 180 / Math.PI; // compass-ish move heading
    const camAngle = Math.atan2(before.fx, -before.fz) * 180 / Math.PI;
    console.log(`pitch=${pitch} yaw=${yaw} order=${before.order} camRot=(${before.rx.toFixed(2)},${before.ry.toFixed(2)},${before.rz.toFixed(2)}) camF=(${before.fx.toFixed(2)},${before.fy.toFixed(2)},${before.fz.toFixed(2)}) move=(${dx.toFixed(2)},${dz.toFixed(2)}) moveHeading=${angle.toFixed(1)} camHeading=${camAngle.toFixed(1)} diff=${(angle - camAngle).toFixed(2)}° align=${dot.toFixed(4)}`);
  }
}
await browser.close();
