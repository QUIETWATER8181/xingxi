import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'shots');
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = await browser.contexts()[0];
const page = context.pages()[0];
await page.setViewportSize({ width: 1463, height: 854 });
await page.goto(pathToFileURL(path.join(root, 'dist', 'index.html')).href, { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(1200);
await page.locator('#btn-start').click({ force: true });
await page.waitForTimeout(2200);
await page.evaluate(() => { const d = window.__NOCTILUCA__; d.teleport(0, -28, 0, -1.05); });
await page.waitForTimeout(900);
const m = await page.evaluate(() => {
  const d = window.__NOCTILUCA__;
  const rect = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 }; };
  const c = d.camera;
  const foot = c.position.clone(); foot.set(d.state.pos.x, 0, d.state.pos.z);
  const ndc = foot.clone().project(c);
  const canvas = document.getElementById('scene');
  return {
    inner: [window.innerWidth, window.innerHeight], dpr: window.devicePixelRatio,
    app: rect('#app'), scene: rect('#scene'), hud: rect('#hud'), reticle: rect('#reticle'),
    canvas: { w: canvas.width, h: canvas.height, cw: canvas.clientWidth, ch: canvas.clientHeight, rect: rect('#scene') },
    footNdc: [ndc.x, ndc.y], footScreenCss: [(ndc.x + 1) / 2 * window.innerWidth, (1 - ndc.y) / 2 * window.innerHeight],
    filmOffset: c.getFilmOffset ? c.getFilmOffset() : null, view: c.view ? { ...c.view } : null,
    camRot: [c.rotation.x, c.rotation.y, c.rotation.z], camOrder: c.rotation.order,
    pos: [d.state.pos.x, d.state.pos.z], yaw: d.state.yaw, pitch: d.state.pitch,
  };
});
console.log(JSON.stringify(m, null, 1));
await page.screenshot({ path: path.join(shots, 'center-check.png') });
await browser.close();
