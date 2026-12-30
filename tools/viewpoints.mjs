import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'shots');
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
await page.goto(pathToFileURL(path.join(root, 'dist', 'index.html')).href, { waitUntil: 'load' });
await page.evaluate(() => { try { localStorage.clear(); } catch (err) {} });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(1000);
await page.locator('#btn-start').click({ force: true });
await page.waitForTimeout(2500);
await page.evaluate(() => window.__NOCTILUCA__.setUiHidden(true));
await page.waitForTimeout(800);
const views = [
  ['tree-a', -16, -20, -27.5, -24.2, 0.38],
  ['tree-b', -18, -22.5, -27.5, -24.2, 0.40],
  ['chime-a', 16.5, -11.5, 27.8, -14.2, 0.16],
  ['garden-a', 32.5, -49.5, 37, -50, 0.08],
  ['garden-b', 31.6, -50.0, 37, -50, 0.10],
  ['heart', 0, -5.0, 0, -13, 0.08],
  ['lake', 0, 1.0, 0, -30, 0.03],
];
for (const [name, x, z, tx, tz, pitch] of views) {
  await page.evaluate(([x, z, tx, tz, pitch]) => { const d = window.__NOCTILUCA__; d.teleport(x, z); d.lookAt(tx, tz, pitch); }, [x, z, tx, tz, pitch]);
  await page.waitForTimeout(850);
  await page.screenshot({ path: path.join(shots, `view-${name}.png`) });
  console.log('captured', name);
}
await browser.close();
