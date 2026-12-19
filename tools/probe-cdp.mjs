import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'shots');
await mkdir(shots, { recursive: true });
const target = process.argv[2] || path.join(root, 'dist', 'index.html');
const url = pathToFileURL(target).href;
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
let page = context.pages()[0];
if (!page) page = await context.newPage();
await page.setViewportSize({ width: 1440, height: 900 });
const logs = [];
page.on('console', (m) => { logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => { logs.push(`[pageerror] ${e.message}\n${e.stack || ''}`); });
page.on('requestfailed', (r) => { logs.push(`[requestfailed] ${r.url().slice(0, 160)} ${r.failure()?.errorText}`); });
try {
  await page.goto(url, { waitUntil: 'load', timeout: 45000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (err) {} });
  await page.reload({ waitUntil: 'load', timeout: 45000 });
  await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
  await page.waitForTimeout(2300);
  const info = await page.evaluate(() => {
    const d = window.__NOCTILUCA__;
    const gl = d.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      state: d.getState(),
      gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
      introShown: document.getElementById('intro').classList.contains('show'),
      loadingHidden: document.getElementById('loading').classList.contains('hidden'),
    };
  });
  console.log(JSON.stringify(info, null, 2));
} catch (err) {
  console.log('PROBE ERROR:', err.message);
}
await page.screenshot({ path: path.join(shots, '01-intro.png') });
console.log('--- logs ---');
console.log(logs.join('\n') || '(none)');
await browser.close();
