import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'shots');
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
await page.setViewportSize({ width: 1440, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(pathToFileURL(path.join(root, 'dist', 'index.html')).href, { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(1200);
await page.locator('#btn-start').click({ force: true });
await page.waitForTimeout(2800);

// Audio background-pause behavior
let audio = await page.evaluate(() => { const a = window.__NOCTILUCA__.audio; return { started: a.started, paused: a.audio.paused, bg: a.backgroundPaused, t: a.audio.currentTime }; });
console.log('AUDIO before background:', JSON.stringify(audio));
await page.evaluate(() => {
  window.__hiddenDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
  Object.defineProperty(document, 'hidden', { value: true, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
});
await page.waitForTimeout(500);
audio = await page.evaluate(() => { const a = window.__NOCTILUCA__.audio; return { paused: a.audio.paused, bg: a.backgroundPaused, ctx: a.ctx ? a.ctx.state : null, t: a.audio.currentTime }; });
console.log('AUDIO while hidden:', JSON.stringify(audio));
await page.evaluate(() => {
  delete document.hidden;
  document.dispatchEvent(new Event('visibilitychange'));
});
await page.waitForTimeout(700);
audio = await page.evaluate(() => { const a = window.__NOCTILUCA__.audio; return { paused: a.audio.paused, bg: a.backgroundPaused, ctx: a.ctx ? a.ctx.state : null, t: a.audio.currentTime }; });
console.log('AUDIO after visible:', JSON.stringify(audio));
await page.evaluate(() => window.dispatchEvent(new Event('blur')));
await page.waitForTimeout(350);
audio = await page.evaluate(() => { const a = window.__NOCTILUCA__.audio; return { paused: a.audio.paused, bg: a.backgroundPaused }; });
console.log('AUDIO after window blur:', JSON.stringify(audio));
await page.evaluate(() => window.dispatchEvent(new Event('focus')));
await page.waitForTimeout(700);
audio = await page.evaluate(() => { const a = window.__NOCTILUCA__.audio; return { paused: a.audio.paused, bg: a.backgroundPaused, t: a.audio.currentTime }; });
console.log('AUDIO after window focus:', JSON.stringify(audio));

await page.evaluate(() => window.__NOCTILUCA__.setUiHidden(true));
await page.waitForTimeout(700);
const snap = async (name, x, z, tx, tz, pitch) => {
  await page.evaluate(([x, z, tx, tz, pitch]) => { const d = window.__NOCTILUCA__; d.teleport(x, z); d.lookAt(tx, tz, pitch); }, [x, z, tx, tz, pitch]);
  await page.waitForTimeout(950);
  await page.screenshot({ path: path.join(shots, name) });
  console.log('SNAP', name);
};
await snap('upgrade-start-clean.png', 0, 21.5, 0, -30, 0.08);
await snap('upgrade-heart-lake.png', 0, -1.5, 0, -13, -0.20);
await snap('upgrade-garden.png', 32.4, -49.4, 37, -50, 0.06);
await snap('upgrade-orrery.png', 0, -42.2, 0, -52, 0.22);
await snap('upgrade-lake-side.png', -12, -8, 2, -28, -0.10);
const info = await page.evaluate(() => {
  const d = window.__NOCTILUCA__;
  return { state: d.getState(), koi: d.world.env.koi.length, lotus: d.world.env.starLotus.pads.length, mist: d.world.env.mist.length, skyIslands: d.world.env.skyIslands.length, stars: d.world.env.stars.points.geometry.attributes.position.count };
});
console.log('INFO', JSON.stringify(info));
await page.evaluate(() => window.__NOCTILUCA__.setDpr(1.5));
await page.waitForTimeout(5000);
const perf = await page.evaluate(() => { const d = window.__NOCTILUCA__; return { fps: d.state.fpsAvg, dpr: d.state.dpr, calls: d.renderer.info.render.calls }; });
console.log('PERF DPR1.5', JSON.stringify(perf));
console.log('ERRORS', errors.join('\n') || '(none)');
await browser.close();
