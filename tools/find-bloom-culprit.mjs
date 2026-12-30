import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = await browser.newContext({ viewport: { width: 1463, height: 854 }, deviceScaleFactor: 1.5 });
const page = await context.newPage();
const url = pathToFileURL(path.join(root, 'dist', 'index.html')).href;
await page.goto(url, { waitUntil: 'load', timeout: 45000 });
await page.evaluate(() => { try { localStorage.clear(); } catch (err) {} });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(1200);
await page.locator('#btn-start').click({ force: true });
await page.waitForTimeout(2400);
await page.evaluate(() => { const d = window.__NOCTILUCA__; d.teleport(0, 14.4, -0.9, 0.06); });
await page.waitForTimeout(700);

const sample = () => page.evaluate(() => {
  const d = window.__NOCTILUCA__; const gl = d.renderer.getContext(); const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  let maxSum = 0, nonBlack = 0, total = 0;
  for (let iy = 1; iy <= 7; iy++) for (let ix = 1; ix <= 7; ix++) {
    const px = new Uint8Array(4);
    gl.readPixels(Math.floor(w * ix / 8), Math.floor(h * iy / 8), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const s = px[0] + px[1] + px[2]; if (s > 15) nonBlack++; if (s > maxSum) maxSum = s; total++;
  }
  return { maxSum, nonBlack, total };
});

const groups = await page.evaluate(() => {
  const d = window.__NOCTILUCA__; const e = d.world.env, l = d.world.landmarks;
  const scene = d.composer.passes[0].scene;
  const cats = {
    water: [e.water.mesh], skyStars: [e.skyRoot], aurora: [e.aurora.group], clouds: [e.clouds.group],
    terrain: [e.terrain.mesh], grass: [e.grass.mesh], pathStones: [e.paths.inst],
    mantas: e.mantas.map(m => m.group), dustPoints: e.dust.map(x => x.points),
    platforms: l.platforms.map(p => p.group), beacons: l.beacons.map(b => b.group),
    arch: [l.arch.group], heart: [l.heart.group], tree: [l.tree.group], chimes: [l.chimes.group],
    orrery: [l.orrery.group], garden: [l.garden.group],
  };
  const crystalInstances = scene.children.filter(o => o.isInstancedMesh && o !== e.paths.inst);
  cats.crystalInstances = crystalInstances;
  const spriteParents = [];
  scene.traverse(o => { if (o.isSprite && o.parent === scene) spriteParents.push(o); });
  cats.rootSprites = spriteParents;
  window.__CULPRIT_CATS__ = cats;
  return Object.fromEntries(Object.entries(cats).map(([k, v]) => [k, v.length]));
});
console.log('CATEGORIES', JSON.stringify(groups));
console.log('baseline', JSON.stringify(await sample()));
const names = Object.keys(groups);
for (const name of names) {
  const r = await page.evaluate((name) => {
    const cats = window.__CULPRIT_CATS__; const arr = cats[name]; const old = arr.map(o => o.visible);
    arr.forEach(o => { o.visible = false; });
    return old.length;
  }, name);
  await page.waitForTimeout(260);
  const s = await sample();
  console.log(name, 'hidden', r, JSON.stringify(s), s.nonBlack > 0 ? '  <<< VISIBLE' : '');
  await page.evaluate((name) => { const cats = window.__CULPRIT_CATS__; cats[name].forEach(o => { o.visible = true; }); }, name);
  await page.waitForTimeout(160);
}
// 如果单个分类都没有恢复，尝试隐藏全部后再逐个恢复
const allKeys = names;
await page.evaluate((keys) => { for (const k of keys) window.__CULPRIT_CATS__[k].forEach(o => { o._oldVis = o.visible; o.visible = false; }); }, allKeys);
await page.waitForTimeout(300);
console.log('all hidden', JSON.stringify(await sample()));
for (const name of allKeys) {
  await page.evaluate((name) => { window.__CULPRIT_CATS__[name].forEach(o => { o.visible = o._oldVis; }); }, name);
  await page.waitForTimeout(260);
  const s = await sample();
  console.log('only ' + name + ' visible', JSON.stringify(s), s.nonBlack > 0 ? '  <<< VISIBLE' : '');
  await page.evaluate((name) => { window.__CULPRIT_CATS__[name].forEach(o => { o.visible = false; }); }, name);
  await page.waitForTimeout(100);
}
await context.close();
await browser.close();
