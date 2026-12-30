import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'shots');
await mkdir(shots, { recursive: true });
const target = process.argv[2] || path.join(root, 'dist', 'index.html');
const url = pathToFileURL(target).href;
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: [
    '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-sandbox',
    '--autoplay-policy=no-user-gesture-required', '--allow-file-access-from-files',
  ],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const logs = [];
page.on('console', (m) => { logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => { logs.push(`[pageerror] ${e.message}\n${e.stack || ''}`); });
page.on('requestfailed', (r) => { logs.push(`[requestfailed] ${r.url().slice(0, 160)} ${r.failure()?.errorText}`); });
await page.goto(url, { waitUntil: 'load', timeout: 60000 });
let ready = false;
try {
  await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
  ready = true;
} catch (e) { logs.push('[wait] ready timeout'); }
await page.waitForTimeout(2500);
if (ready) {
  const info = await page.evaluate(() => {
    const d = window.__NOCTILUCA__;
    const gl = d.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      state: d.getState(),
      gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
      intro: !document.getElementById('intro').classList.contains('hidden'),
      loadingHidden: document.getElementById('loading').classList.contains('hidden'),
    };
  });
  console.log(JSON.stringify(info, null, 2));
}
await page.screenshot({ path: path.join(shots, '01-intro.png') });
console.log('--- logs ---');
console.log(logs.join('\n') || '(none)');
await browser.close();
