import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2] || path.join(root, 'dist', 'index.html');
const label = process.argv[3] || 'run';
const url = (path.isAbsolute(target) || target.startsWith('file:') ? (target.startsWith('file:') ? target : pathToFileURL(target).href) : pathToFileURL(path.join(root, target)).href) + (process.argv[4] || '');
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
await page.waitForTimeout(1800);
// 水面占据大半屏的机位：反射开销最明显
await page.evaluate(() => { const d = window.__NOCTILUCA__; d.teleport(0, 30, Math.PI, -0.25); });
await page.waitForTimeout(900);
const r = await page.evaluate(() => {
  const d = window.__NOCTILUCA__;
  const gl = d.renderer.getContext();
  const t = [];
  for (let i = 0; i < 90; i++) {
    const a = performance.now();
    d.composer.render(0.016);
    gl.finish(); // 强制等待 GPU 完成，测到真实帧时而非 CPU 提交
    t.push(performance.now() - a);
  }
  t.sort((x, y) => x - y);
  const perf = d.getState().perf || null;
  return {
    median: t[Math.floor(t.length / 2)], p95: t[Math.floor(t.length * 0.95)], min: t[0], max: t[t.length - 1],
    reflMs: perf ? perf.reflMs : null, reflRenders: perf ? perf.reflRenders : null, reflSkips: perf ? perf.reflSkips : null,
  };
});
console.log(JSON.stringify({ label, url: url.slice(-40), ...r, median: +r.median.toFixed(2), p95: +r.p95.toFixed(2), min: +r.min.toFixed(2), max: +r.max.toFixed(2), reflMs: r.reflMs == null ? null : +r.reflMs.toFixed(2) }));
await browser.close();
