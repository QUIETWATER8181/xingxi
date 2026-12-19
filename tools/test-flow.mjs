import { chromium } from 'playwright-core';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'shots');
await mkdir(shots, { recursive: true });
const url = pathToFileURL(path.join(root, 'dist', 'index.html')).href;
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
await page.setViewportSize({ width: 1440, height: 900 });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(`[console.error] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
const results = [];
const check = (name, pass, detail = '') => { results.push({ name, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };
const snap = async (name) => page.screenshot({ path: path.join(shots, name) });
const getState = () => page.evaluate(() => window.__NOCTILUCA__.getState());
const hide = async (on) => { await page.evaluate((v) => window.__NOCTILUCA__.setUiHidden(v), on); await page.waitForTimeout(650); };

await page.goto(url, { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => { try { localStorage.clear(); } catch (err) {} });
await page.reload({ waitUntil: 'load', timeout: 45000 });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(1500);
await snap('flow-01-intro.png');
let s = await getState();
check('intro ready and not started', s.ready && !s.started && s.count === 0, JSON.stringify({ count: s.count, fps: Math.round(s.fps) }));

await page.locator('#btn-start').click({ force: true });
await page.waitForTimeout(2600);
s = await getState();
check('start enters play', s.started && s.playing && !s.paused && !s.chartOpen, JSON.stringify({ locked: s.locked, audio: s.audioStarted }));
check('awaken discovered automatically', s.discovered.includes('awaken') && s.count === 1, s.discovered.join(','));
check('ambient audio started', s.audioStarted === true);
await snap('flow-02-start-hud.png');

// 行走
const p0 = s.pos;
await page.keyboard.down('w');
await page.waitForTimeout(900);
await page.keyboard.up('w');
await page.waitForTimeout(200);
s = await getState();
check('W walks forward', s.pos.z < p0.z - 1.5, `dz=${(s.pos.z - p0.z).toFixed(2)}`);
const p1 = s.pos;
await page.keyboard.down('Shift');
await page.keyboard.down('w');
await page.waitForTimeout(900);
await page.keyboard.up('w');
await page.keyboard.up('Shift');
await page.waitForTimeout(200);
s = await getState();
check('Shift sprints faster', p1.z - s.pos.z > 3.8, `dz=${(p1.z - s.pos.z).toFixed(2)}`);

// 轻跃
const yBefore = s.pos.y;
await page.keyboard.press('Space');
await page.waitForTimeout(180);
s = await getState();
check('Space jumps', s.pos.y > yBefore + 0.25, `dy=${(s.pos.y - yBefore).toFixed(2)}`);
await page.waitForTimeout(900);
s = await getState();
check('lands after jump', s.pos.y < yBefore + 0.25, `y=${s.pos.y.toFixed(2)}`);

// 萤梦树
await page.evaluate(() => window.__NOCTILUCA__.faceBeacon('tree', 4.2));
await page.waitForTimeout(500);
s = await getState();
check('tree beacon prompts within range', s.nearBeacon === 'tree', String(s.nearBeacon));
await page.keyboard.press('e');
await page.waitForTimeout(1200);
s = await getState();
check('E listens to tree', s.discovered.includes('tree') && s.count === 2, s.discovered.join(','));
await snap('flow-03-tree-hud.png');
await hide(true);
await page.evaluate(() => { const d = window.__NOCTILUCA__; d.teleport(-17.0, -19.5); d.lookAt(-27.5, -24.2, 0.27); });
await page.waitForTimeout(900);
await snap('flow-04-tree-clean.png');
await hide(false);

// 风铃原 + 星图
await page.evaluate(() => window.__NOCTILUCA__.faceBeacon('chime', 4.2));
await page.waitForTimeout(500);
await page.keyboard.press('e');
await page.waitForTimeout(1300);
s = await getState();
check('E listens to chimes', s.discovered.includes('chime') && s.count === 3, s.discovered.join(','));
await hide(true);
await page.evaluate(() => { const d = window.__NOCTILUCA__; d.teleport(17.5, -10.0); d.lookAt(27.8, -14.2, 0.15); });
await page.waitForTimeout(900);
await snap('flow-05-chime-clean.png');
await hide(false);
await page.keyboard.press('Tab');
await page.waitForTimeout(900);
s = await getState();
check('Tab opens star chart', s.chartOpen && !s.playing, JSON.stringify({ chart: s.chartOpen, paused: s.paused }));
await snap('flow-06-chart.png');
await page.keyboard.press('Tab');
await page.waitForTimeout(700);
s = await getState();
check('Tab closes star chart and resumes', !s.chartOpen && s.playing, JSON.stringify({ chart: s.chartOpen, playing: s.playing }));

// 眠星仪
await page.evaluate(() => window.__NOCTILUCA__.faceBeacon('observatory', 4.2));
await page.waitForTimeout(500);
await page.keyboard.press('e');
await page.waitForTimeout(1300);
s = await getState();
check('E listens to orrery', s.discovered.includes('observatory') && s.count === 4, s.discovered.join(','));
await hide(true);
await page.evaluate(() => { const d = window.__NOCTILUCA__; d.teleport(0.0, -42.2); d.lookAt(0, -52, 0.22); });
await page.waitForTimeout(900);
await snap('flow-07-orrery-clean.png');
await hide(false);

// 回声花园
await page.evaluate(() => { const d = window.__NOCTILUCA__; d.teleport(32.4, -49.4); d.lookAt(37, -50, 0.06); });
await page.waitForTimeout(500);
await page.keyboard.press('e');
await page.waitForTimeout(1500);
s = await getState();
check('E listens to garden (all 5)', s.discovered.includes('garden') && s.count === 5, s.discovered.join(','));
await snap('flow-08-garden-hud.png');
await hide(true);
await page.evaluate(() => { const d = window.__NOCTILUCA__; d.teleport(31.0, -45.0); d.lookAt(37, -50, 0.12); });
await page.waitForTimeout(900);
await snap('flow-09-garden-clean.png');
await hide(false);

// 终章
await page.waitForTimeout(5600);
s = await getState();
check('finale opens after fifth star', s.finaleOpen === true, JSON.stringify({ finale: s.finaleOpen, playing: s.playing }));
await snap('flow-10-finale.png');
await page.locator('#btn-finale-continue').click({ force: true });
await page.waitForTimeout(900);
s = await getState();
check('finale continue returns to play', !s.finaleOpen && s.playing, JSON.stringify({ finale: s.finaleOpen, playing: s.playing }));

// 声音与留影
await page.keyboard.press('m');
await page.waitForTimeout(250);
s = await getState();
check('M mutes audio', s.muted === true);
await page.keyboard.press('m');
await page.waitForTimeout(250);
s = await getState();
check('M unmutes audio', s.muted === false);
await page.keyboard.press('h');
await page.waitForTimeout(650);
s = await getState();
check('H enters photo mode', s.uiHidden === true);
await page.keyboard.press('h');
await page.waitForTimeout(650);
s = await getState();
check('H restores HUD', s.uiHidden === false);

// 暂停/继续（通过直接失去指针锁难以在无头里模拟，这里验证暂停弹层与继续）
await page.evaluate(() => { window.__NOCTILUCA__.state.ignoreUnlock = false; });
// 用 Esc 在未锁定状态进入暂停
await page.keyboard.press('Escape');
await page.waitForTimeout(700);
s = await getState();
check('Escape pauses when unlocked', s.paused === true, JSON.stringify({ paused: s.paused, locked: s.locked }));
await snap('flow-11-pause.png');
if (s.paused) {
  await page.locator('#btn-resume').click({ force: true });
  await page.waitForTimeout(700);
  s = await getState();
  check('resume returns to play', !s.paused && s.playing);
}

await page.waitForTimeout(1500);
s = await getState();
console.log('FINAL STATE', JSON.stringify(s));
console.log('CONSOLE ERRORS:', logs.join('\n') || '(none)');
const passed = results.filter((r) => r.pass).length;
console.log(`SUMMARY ${passed}/${results.length} passed`);
await writeFile(path.join(shots, 'flow-report.json'), JSON.stringify({ results, logs, finalState: s }, null, 2));
await browser.close();
