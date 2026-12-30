import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'shots');
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
await page.setViewportSize({ width: 1440, height: 900 });
const url = 'http://127.0.0.1:8788/';
await page.goto(url, { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(1200);
await page.evaluate(() => window.__NOCTILUCA__.start());
await page.waitForTimeout(2200);

// 1) 探测若干点的地面高度，找出水面（y 最低处）
const spots = [[0, 0], [12, 0], [-12, 0], [0, -6], [20, -6], [0, 6], [-20, -6], [8, 8], [-8, -8]];
const probe = [];
for (const [x, z] of spots) {
  const y = await page.evaluate(([x, z]) => { const d = window.__NOCTILUCA__; d.teleport(x, z, 0, 0); return d.getState().pos.y; }, [x, z]);
  probe.push({ x, z, y });
}
probe.sort((a, b) => a.y - b.y);
console.log('PROBE (sorted by height):');
for (const p of probe) console.log(`  (${p.x}, ${p.z}) -> y=${p.y.toFixed(3)}`);
const water = probe[0];
console.log('PICK water spot:', JSON.stringify(water));

// 2) 站上水面，低头，读相机与身体坐标差
await page.evaluate(([x, z]) => { const d = window.__NOCTILUCA__; d.teleport(x, z, 0, -1.25); }, [water.x, water.z]);
await page.waitForTimeout(400);
const offset = await page.evaluate(() => {
  const d = window.__NOCTILUCA__;
  const c = d.camera.position, p = d.state.pos;
  return { cam: [c.x, c.y, c.z], pos: [p.x, p.y, p.z], dx: c.x - p.x, dy: c.y - p.y, dz: c.z - p.z };
});
console.log('CAMERA vs BODY:', JSON.stringify(offset));

// 3) 制造涟漪，等它扩散，截图
await page.evaluate(() => window.__NOCTILUCA__.ripple());
await page.waitForTimeout(950);
await page.screenshot({ path: path.join(shots, 'ripple-current.png') });
console.log('screenshot: ripple-current.png');

// 4) 再测 movement：设 yaw=0 朝 -Z，按 W，看实际位移方向
await page.evaluate(() => { const d = window.__NOCTILUCA__; d.teleport(0, 6, 0, 0); });
await page.waitForTimeout(300);
const before = await page.evaluate(() => { const p = window.__NOCTILUCA__.state.pos; return { x: p.x, z: p.z }; });
await page.keyboard.down('w');
await page.waitForTimeout(800);
await page.keyboard.up('w');
await page.waitForTimeout(200);
const after = await page.evaluate(() => { const p = window.__NOCTILUCA__.state.pos; return { x: p.x, z: p.z }; });
console.log('MOVE yaw=0 W: before', JSON.stringify(before), 'after', JSON.stringify(after), 'delta', JSON.stringify({ dx: after.x - before.x, dz: after.z - before.z }));

await browser.close();
