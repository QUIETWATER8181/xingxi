import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
const data = await page.evaluate(() => {
  const d = window.__NOCTILUCA__; const e = d.world.env;
  return {
    time: d.state.time,
    koi: e.koi.map((k, i) => ({ i, x: +k.group.position.x.toFixed(1), y: +k.group.position.y.toFixed(2), z: +k.group.position.z.toFixed(1), color: k.color.toString(16) })),
    pads: e.starLotus.pads.slice(0, 8).map((p) => ({ x: +p.x.toFixed(1), z: +p.z.toFixed(1), s: +p.s.toFixed(2) })),
    mist: e.mist.length,
    rising: e.rising.points.geometry.attributes.position.count,
    fps: d.state.fps, dpr: d.state.dpr,
  };
});
console.log(JSON.stringify(data, null, 1));
// 选一条最靠近地图中心的锦鲤，把相机放到它旁边低头看
const k = data.koi[0];
await page.evaluate(([x, z]) => { const d = window.__NOCTILUCA__; d.teleport(x, z + 3.0); d.lookAt(x, z, -0.55); }, [k.x, k.z]);
await page.waitForTimeout(700);
await page.screenshot({ path: path.join(root, 'shots', 'inspect-koi.png') });
console.log('screenshot inspect-koi.png near koi', JSON.stringify(k));
await browser.close();
