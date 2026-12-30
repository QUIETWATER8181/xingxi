import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = pathToFileURL(path.join(root, 'dist', 'index.html')).href + '?scar=0';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
};

await page.goto(url, { waitUntil: 'load', timeout: 60000 });
await page.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 60000 });
await page.waitForTimeout(1600);

const info = await page.evaluate(() => {
  const d = window.__NOCTILUCA__;
  const s = d.getState();
  const lm = d.world.landmarks;
  const mats = new Set();
  let textured = 0;
  lm.root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    mats.add(o.material);
    if (o.material.map) textured++;
  });
  const terrainMat = d.world.env.terrainGLB ? d.world.env.terrainGLB.getObjectByName('Terrain_Rock').material : null;
  return {
    assets: s.assets,
    landmarkRoot: !!lm.root,
    nodeNames: ['LM_Arch', 'LM_Heart', 'LM_Tree', 'LM_Chimes', 'LM_Orrery', 'LM_Garden']
      .filter((n) => !!lm.nodes[n]),
    materialCount: mats.size,
    texturedMeshes: textured,
    terrainGLB: !!d.world.env.terrainGLB,
    oldTerrainHidden: d.world.env.terrain.mesh.visible === false,
    terrainMaterial: terrainMat ? {
      type: terrainMat.type, map: !!terrainMat.map, normalMap: !!terrainMat.normalMap,
    } : null,
  };
});
check('GLB 已从单文件内嵌数据解析', info.assets.source === 'embedded', JSON.stringify(info.assets));
check('地标 GLB 已挂载', info.assets.landmarks && info.landmarkRoot && info.nodeNames.length === 6, info.nodeNames.join(','));
check('地标材质为 PBR 且带贴图', info.materialCount >= 10 && info.texturedMeshes >= 1, `materials=${info.materialCount}, texturedMeshes=${info.texturedMeshes}`);
check('地形 GLB 已挂载', info.assets.terrain && info.terrainGLB);
check('旧程序化地形已隐藏', info.oldTerrainHidden);
check('地形 GLB 材质带 baseColor/normal 贴图', info.terrainMaterial && info.terrainMaterial.map && info.terrainMaterial.normalMap, JSON.stringify(info.terrainMaterial));
const terrainMatch = await page.evaluate(() => {
  const d = window.__NOCTILUCA__;
  const mesh = d.world.env.terrainGLB.getObjectByName('Terrain_Rock');
  const pos = mesh.geometry.attributes.position;
  const step = Math.max(1, Math.floor(pos.count / 600));
  let maxErr = 0, samples = 0;
  for (let i = 0; i < pos.count; i += step) {
    const err = Math.abs(pos.getY(i) - d.world.heightAt(pos.getX(i), pos.getZ(i)));
    if (err > maxErr) maxErr = err;
    samples++;
  }
  return { maxErr, samples, vertices: pos.count };
});
check('GLB 地形高度与碰撞 heightAt 同源一致', terrainMatch.maxErr < 0.02, JSON.stringify(terrainMatch));

await page.evaluate(() => window.__NOCTILUCA__.start());
await page.waitForTimeout(700);
const sample = () => page.evaluate(() => {
  const d = window.__NOCTILUCA__;
  const n = d.world.landmarks.nodes;
  const get = (name, prop) => (n[name] ? n[name][prop] : null);
  return {
    archStar: get('Arch_Star', 'rotation').y,
    heartRing: get('Heart_RingA', 'rotation').z,
    chimePivot: get('Chime_Pivot_0_0', 'rotation').z,
    orrerySpin: get('Orrery_Spin_0', 'rotation').z,
    gardenPetal: get('Garden_Petal_0_0', 'rotation').x,
    gardenEcho: get('Garden_Echo', 'rotation').y,
  };
});
const a = await sample();
await page.waitForTimeout(420);
const b = await sample();
check('拱门顶星在旋转', Math.abs(a.archStar - b.archStar) > 0.01, `${a.archStar} → ${b.archStar}`);
check('月汀月环在旋转', Math.abs(a.heartRing - b.heartRing) > 0.005, `${a.heartRing} → ${b.heartRing}`);
check('风铃在摆动', Math.abs(a.chimePivot - b.chimePivot) > 0.0005, `${a.chimePivot} → ${b.chimePivot}`);
check('浑天环在旋转', Math.abs(a.orrerySpin - b.orrerySpin) > 0.005, `${a.orrerySpin} → ${b.orrerySpin}`);
check('花园花瓣在开合', Math.abs(a.gardenPetal - b.gardenPetal) > 0.0005, `${a.gardenPetal} → ${b.gardenPetal}`);
check('花园回声水晶在旋转', Math.abs(a.gardenEcho - b.gardenEcho) > 0.01, `${a.gardenEcho} → ${b.gardenEcho}`);

const scar = await page.evaluate(async () => {
  const d = window.__NOCTILUCA__;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  d.setAutoScale(false);
  d.setScale(1);
  await wait(180);
  const full = {
    scale: d.state.scale,
    pixelRatio: d.renderer.getPixelRatio(),
    canvas: [d.renderer.domElement.width, d.renderer.domElement.height],
    refl: [d.world.env.water.mesh.getRenderTarget().width, d.world.env.water.mesh.getRenderTarget().height],
  };
  d.setScale(0.7);
  await wait(180);
  const low = {
    scale: d.state.scale,
    pixelRatio: d.renderer.getPixelRatio(),
    canvas: [d.renderer.domElement.width, d.renderer.domElement.height],
    refl: [d.world.env.water.mesh.getRenderTarget().width, d.world.env.water.mesh.getRenderTarget().height],
  };
  d.setScale(1);
  await wait(180);
  return { full, low, dpr: d.state.dpr, inner: [innerWidth, innerHeight] };
});
check('SCAR scale 联动主渲染像素比', Math.abs(scar.low.pixelRatio - scar.dpr * 0.7) < 0.02, JSON.stringify(scar));
check('SCAR scale 联动画布绘制缓冲', scar.low.canvas[0] < scar.full.canvas[0] && scar.low.canvas[1] < scar.full.canvas[1], `${scar.full.canvas} → ${scar.low.canvas}`);
check('SCAR scale 联动反射 RT', scar.low.refl[0] < scar.full.refl[0] && scar.low.refl[1] < scar.full.refl[1], `${scar.full.refl} → ${scar.low.refl}`);
check('SCAR 可回退到 1.0', Math.abs(scar.full.scale - 1) < 0.001 && Math.abs(scar.full.pixelRatio - scar.dpr) < 0.02);
const autoScar = await page.evaluate(async () => {
  const d = window.__NOCTILUCA__;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  d.setScale(1);
  d.setAutoScale(true);
  // 人为把目标压到 1ms，强制控制器在无头环境也能演示自动降档。
  d.state.scarBaseline = 1;
  d.state.scarTargetMs = 1;
  d.state.scarDown = 0; d.state.scarUp = 0; d.state.scarCooldown = 0;
  await wait(2600);
  const out = { scale: d.state.scale, steps: d.state.scarSteps, target: d.state.scarTargetMs };
  d.setAutoScale(false);
  d.setScale(1);
  await wait(150);
  return out;
});
check('SCAR 自动降档生效', autoScar.scale < 1 && autoScar.steps > 0, JSON.stringify(autoScar));
check('运行期间无 console error', errors.length === 0, errors.join(' | '));

console.log(failures === 0 ? 'SUMMARY all passed' : `SUMMARY ${failures} failed`);
await browser.close();
process.exit(failures === 0 ? 0 : 1);
