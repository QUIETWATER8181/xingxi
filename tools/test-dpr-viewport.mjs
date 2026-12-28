import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = pathToFileURL(path.join(root, 'dist', 'index.html')).href;
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
const cdp = await context.newCDPSession(page);
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); if (!ok) failures++; };

// 回归：DPR≠1 时 renderer.setViewport 必须传 CSS 像素。若误传 canvas.width/height，
// three.js 会再乘一次 pixelRatio，默认帧缓冲视口被放大，画面整体缩放并向右上偏移。
for (const cfg of [
  { dpr: 1, w: 1280, h: 800 },
  { dpr: 1.5, w: 1280, h: 800 },
  { dpr: 1.5, w: 885, h: 907 },
]) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: cfg.w, height: cfg.h, deviceScaleFactor: cfg.dpr, mobile: false });
  await page.goto(url, { waitUntil: 'load', timeout: 45000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__NOCTILUCA__.start());
  await page.waitForTimeout(1500);
  const info = await page.evaluate(() => {
    const d = window.__NOCTILUCA__;
    const cv = d.renderer.domElement;
    const gl = d.renderer.getContext();
    const vp = Array.from(gl.getParameter(gl.VIEWPORT));
    const sr = cv.getBoundingClientRect();
    const rr = document.getElementById('reticle').getBoundingClientRect();
    return {
      vp, cw: cv.width, ch: cv.height, inner: [innerWidth, innerHeight], dpr: devicePixelRatio, stateDpr: d.state.dpr,
      canvasCenter: [sr.left + sr.width / 2, sr.top + sr.height / 2],
      reticleCenter: [rr.left + rr.width / 2, rr.top + rr.height / 2],
    };
  });
  const tag = `dpr=${cfg.dpr} ${cfg.w}x${cfg.h}`;
  check(`${tag}: GL 视口等于绘制缓冲尺寸`, info.vp[0] === 0 && info.vp[1] === 0 && info.vp[2] === info.cw && info.vp[3] === info.ch, `viewport=${JSON.stringify(info.vp)} buffer=${info.cw}x${info.ch}`);
  const dx = Math.abs(info.canvasCenter[0] - info.reticleCenter[0]);
  const dy = Math.abs(info.canvasCenter[1] - info.reticleCenter[1]);
  check(`${tag}: 画布中心与准星中心重合`, dx < 1.5 && dy < 1.5, `Δ=(${dx.toFixed(2)}, ${dy.toFixed(2)})`);
}
await cdp.send('Emulation.clearDeviceMetricsOverride');
await browser.close();
console.log(failures === 0 ? 'SUMMARY all passed' : `SUMMARY ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
