import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'shots');
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto('http://127.0.0.1:8788/', { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(1200);
await page.evaluate(() => window.__NOCTILUCA__.start());
await page.waitForTimeout(2200);

// 水上低头行走，采样相机-身体偏移（应只有竖直 bob，dx/dz≈0）
await page.evaluate(() => { const d = window.__NOCTILUCA__; d.teleport(12, 0, 0, -1.05); });
await page.waitForTimeout(400);
await page.keyboard.down('w');
const samples = [];
for (let i = 0; i < 6; i++) {
  await page.waitForTimeout(220);
  samples.push(await page.evaluate(() => {
    const d = window.__NOCTILUCA__; const c = d.camera.position, p = d.state.pos;
    return { dx: +(c.x - p.x).toFixed(4), dy: +(c.y - p.y).toFixed(4), dz: +(c.z - p.z).toFixed(4) };
  }));
}
await page.screenshot({ path: path.join(shots, 'verify-walk-lookdown.png') });
await page.keyboard.up('w');
console.log('WALK SAMPLES (camera - body), expect dx≈0 dz≈0, dy≈1.68±bob:');
for (const s of samples) console.log(`  dx=${s.dx}  dy=${s.dy}  dz=${s.dz}`);

// 多朝向移动对齐：W 应沿相机朝向 (-sin yaw, -cos yaw)
for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
  await page.evaluate((y) => { const d = window.__NOCTILUCA__; d.teleport(0, 6, y, 0); }, yaw);
  await page.waitForTimeout(250);
  const before = await page.evaluate(() => { const p = window.__NOCTILUCA__.state.pos; return { x: p.x, z: p.z }; });
  await page.keyboard.down('w');
  await page.waitForTimeout(700);
  await page.keyboard.up('w');
  await page.waitForTimeout(150);
  const after = await page.evaluate(() => { const p = window.__NOCTILUCA__.state.pos; return { x: p.x, z: p.z }; });
  const expX = -Math.sin(yaw), expZ = -Math.cos(yaw);
  const dx = after.x - before.x, dz = after.z - before.z;
  const len = Math.hypot(dx, dz) || 1;
  const dot = (dx / len) * expX + (dz / len) * expZ;
  console.log(`yaw=${(yaw * 180 / Math.PI).toFixed(0)}°  move=(${dx.toFixed(2)},${dz.toFixed(2)})  expect=(${expX.toFixed(2)},${expZ.toFixed(2)})  align=${dot.toFixed(3)}`);
}
await browser.close();
