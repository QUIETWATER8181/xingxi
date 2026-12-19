import { chromium } from 'playwright-core';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'shots');
await mkdir(shots, { recursive: true });
const url = pathToFileURL(path.join(root, 'dist', 'index.html')).href;
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = await browser.newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
});
const page = await context.newPage();
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(`[console.error] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
const results = [];
const check = (name, pass, detail = '') => { results.push({ name, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };
const getState = () => page.evaluate(() => window.__NOCTILUCA__.getState());
await page.goto(url, { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => { try { localStorage.clear(); } catch (err) {} });
await page.reload({ waitUntil: 'load', timeout: 45000 });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(1500);
let s = await getState();
check('mobile viewport ready', s.ready, `touch=${s.touch}, dpr=${s.dpr}`);
await page.screenshot({ path: path.join(shots, 'mobile-01-intro.png') });

await page.locator('#btn-start').tap();
await page.waitForTimeout(2600);
s = await getState();
check('tap starts experience', s.started && s.playing, JSON.stringify({ touch: s.touch, audio: s.audioStarted }));
await page.screenshot({ path: path.join(shots, 'mobile-02-start.png') });
const touchUiShown = await page.evaluate(() => !document.getElementById('touch-ui').classList.contains('hidden'));
check('touch controls shown', touchUiShown);
const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, sh: document.documentElement.scrollHeight, ih: window.innerHeight }));
check('no horizontal overflow', overflow.sw <= overflow.iw + 1, JSON.stringify(overflow));

// 右侧滑动环顾（CDP 触摸事件会变成 pointerType=touch 的指针事件）
const yaw0 = s.yaw;
const cdp = await context.newCDPSession(page);
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 240, y: 420, id: 1 }] });
await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 295, y: 420, id: 1 }] });
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await page.waitForTimeout(300);
s = await getState();
check('touch drag turns the view', Math.abs(s.yaw - yaw0) > 0.1, `dyaw=${(s.yaw - yaw0).toFixed(3)}`);

// 摇杆向前推
const p0 = s.pos;
const box = await page.locator('#joystick').boundingBox();
if (box) {
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy - 38, { steps: 6 });
  await page.waitForTimeout(900);
  await page.mouse.up();
  await page.waitForTimeout(250);
  s = await getState();
  check('joystick moves forward', Math.hypot(s.pos.x - p0.x, s.pos.z - p0.z) > 1.2, `moved=${Math.hypot(s.pos.x - p0.x, s.pos.z - p0.z).toFixed(2)}`);
} else check('joystick exists', false);

// 星图在手机上的布局
await page.locator('#btn-map').tap();
await page.waitForTimeout(900);
s = await getState();
check('mobile star chart opens', s.chartOpen === true);
await page.screenshot({ path: path.join(shots, 'mobile-03-chart.png') });
const chartMetrics = await page.evaluate(() => {
  const r = document.querySelector('.chart-card').getBoundingClientRect();
  const b = document.getElementById('btn-chart-continue').getBoundingClientRect();
  return { card: { x: r.x, y: r.y, w: r.width, h: r.height, bottom: r.bottom }, button: { y: b.y, bottom: b.bottom }, ih: window.innerHeight };
});
check('chart fits viewport', chartMetrics.card.bottom <= chartMetrics.ih + 1 && chartMetrics.card.x >= -1, JSON.stringify(chartMetrics));
await page.locator('#btn-chart-continue').tap();
await page.waitForTimeout(800);

// 交互按钮
await page.evaluate(() => window.__NOCTILUCA__.faceBeacon('tree', 4.2));
await page.waitForTimeout(700);
s = await getState();
const touchBtnVisible = await page.evaluate(() => !document.getElementById('btn-touch-interact').classList.contains('hidden'));
check('mobile interact button appears', s.nearBeacon === 'tree' && touchBtnVisible, `near=${s.nearBeacon}, visible=${touchBtnVisible}`);
await page.screenshot({ path: path.join(shots, 'mobile-04-interact.png') });
if (touchBtnVisible) {
  await page.locator('#btn-touch-interact').tap();
  await page.waitForTimeout(1100);
  s = await getState();
  check('tap interact discovers tree', s.discovered.includes('tree'), s.discovered.join(','));
  await page.screenshot({ path: path.join(shots, 'mobile-05-caption.png') });
}
// 手机上也会抵达终章
await page.evaluate(() => { const d = window.__NOCTILUCA__; d.discover('chime'); d.discover('observatory'); d.discover('garden'); });
await page.waitForTimeout(5600);
s = await getState();
check('mobile finale opens', s.finaleOpen === true, JSON.stringify({ finale: s.finaleOpen, playing: s.playing }));
await page.screenshot({ path: path.join(shots, 'mobile-06-finale.png') });
if (s.finaleOpen) {
  await page.locator('#btn-finale-continue').tap();
  await page.waitForTimeout(900);
  s = await getState();
  check('mobile finale continue works', !s.finaleOpen && s.playing);
}
console.log('LOGS:', logs.join('\n') || '(none)');
await writeFile(path.join(shots, 'mobile-report.json'), JSON.stringify({ results, logs, final: s }, null, 2));
await context.close();
await browser.close();
