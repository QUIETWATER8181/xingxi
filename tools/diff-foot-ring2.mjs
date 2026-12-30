import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'shots');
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
await page.evaluate(() => { const d = window.__NOCTILUCA__; d.setUiHidden(true); d.teleport(0, -28, 0, -1.05); });
await page.waitForTimeout(1300);
// freeze loop and animation time
await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
await page.waitForTimeout(200);
const freeze = await page.evaluate(() => { const d = window.__NOCTILUCA__; window.__t = d.state.time; d.state.playing = false; d.state.footGlow = 0.42; return window.__t; });
const renderWithFoot = async (strength) => {
  await page.evaluate(([strength]) => {
    const d = window.__NOCTILUCA__;
    d.world.setFoot(d.state.pos.x, d.state.pos.z, strength);
    d.camera.updateMatrixWorld();
    d.world.update(0, window.__t, d.camera, d.state.pos, d.state.discovered);
    d.composer.render(0.016);
  }, [strength]);
  await page.waitForTimeout(120);
};
await renderWithFoot(0);
await page.screenshot({ path: path.join(shots, 'foot-freeze-off.png') });
await renderWithFoot(1.0);
await page.screenshot({ path: path.join(shots, 'foot-freeze-on.png') });
console.log('frozen at', freeze);
await browser.close();
