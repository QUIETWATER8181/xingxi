import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const page = browser.contexts()[0].pages()[0];
await page.setViewportSize({ width: 1440, height: 900 });
const logs = [];
page.on('pageerror', (e) => logs.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()); });
await page.goto(pathToFileURL('C:\\Users\\tiann\\Downloads\\星汐-Noctiluca\\index.html').href, { waitUntil: 'load', timeout: 45000 });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
const info = await page.evaluate(() => ({
  title: document.title,
  ready: window.__NOCTILUCA__.getState().ready,
  loading: document.getElementById('loading').className,
  intro: document.getElementById('intro').className,
  hasF2: !!document.getElementById('debug-hud'),
}));
console.log(JSON.stringify(info));
console.log('ERRORS', logs.join('\n') || '(none)');
await page.screenshot({ path: 'C:\\Users\\tiann\\Downloads\\noctiluca-studio\\shots\\local-deliver-check.png' });
await browser.close();
