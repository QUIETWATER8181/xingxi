import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2];
const prefix = process.argv[3];
const url = pathToFileURL(path.join(root, target)).href;
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(url, { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(1600);
await page.evaluate(() => window.__NOCTILUCA__.start());
await page.waitForTimeout(2200);
const shots = [
  ['gate', null],
  ['water', [0, 30, Math.PI, -0.25]],
  ['island-mid', [0, 20, Math.PI, 0.02]],
  ['lake-down', [12, 0, 0, -1.05]],
];
for (const [name, tp] of shots) {
  if (tp) await page.evaluate(([x, z, y, p]) => { window.__NOCTILUCA__.teleport(x, z, y, p); }, tp);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(root, 'shots', `ab-${prefix}-${name}.png`) });
  console.log('shot', prefix, name);
}
await browser.close();
