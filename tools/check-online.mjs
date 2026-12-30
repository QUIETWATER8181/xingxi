import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
await page.setViewportSize({ width: 1440, height: 900 });
const logs = [];
page.on('pageerror', (e) => logs.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
page.on('requestfailed', (r) => logs.push(`REQFAIL ${r.url()} ${r.failure()?.errorText}`));
let resp = null;
try {
  resp = await page.goto('https://quietwater8181.github.io/xingxi/?v=356fcf1', { waitUntil: 'domcontentloaded', timeout: 60000 });
  console.log('goto status', resp && resp.status(), 'url', page.url());
} catch (e) {
  console.log('goto failed:', e.message);
}
await page.waitForTimeout(12000);
const state = await page.evaluate(() => {
  const loading = document.getElementById('loading');
  const intro = document.getElementById('intro');
  const btn = document.getElementById('btn-start');
  const err = document.getElementById('webgl-error');
  return {
    title: document.title,
    ready: !!(window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready),
    loadingClass: loading ? loading.className : null,
    loadingHidden: loading ? getComputedStyle(loading).display : null,
    loadingText: loading ? loading.innerText.slice(0, 300) : null,
    introClass: intro ? intro.className : null,
    btnText: btn ? btn.innerText : null,
    webglError: err ? err.className + ' | ' + err.innerText.slice(0, 200) : null,
    canvas: !!document.querySelector('canvas'),
    scripts: document.querySelectorAll('script').length,
  };
});
console.log(JSON.stringify(state, null, 1));
console.log('LOGS:\n' + (logs.join('\n') || '(none)'));
await page.screenshot({ path: path.join(root, 'shots', 'online-load-check.png') });
await browser.close();
