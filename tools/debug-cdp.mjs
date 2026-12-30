import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
const url = pathToFileURL(path.join(root, 'dist', 'index.html')).href;
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(1800);
const info = await page.evaluate(() => {
  const d = window.__NOCTILUCA__;
  const gl = d.renderer.getContext();
  d.composer.render(0.016);
  const px = new Uint8Array(4);
  gl.readPixels(Math.floor(gl.drawingBufferWidth / 2), Math.floor(gl.drawingBufferHeight / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const px2 = new Uint8Array(4);
  gl.readPixels(Math.floor(gl.drawingBufferWidth * 0.75), Math.floor(gl.drawingBufferHeight * 0.5), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px2);
  const programs = d.renderer.info.programs ? d.renderer.info.programs.map((p) => ({ name: p.name, usedTimes: p.usedTimes, hasDiag: !!p.diagnostics, runnable: p.diagnostics?.runnable, log: p.diagnostics?.programLog?.slice(0, 300) })).filter((p) => p.hasDiag) : [];
  const c = d.camera;
  return {
    camera: { pos: c.position.toArray(), rot: [c.rotation.x, c.rotation.y, c.rotation.z], fov: c.fov, aspect: c.aspect, near: c.near, far: c.far },
    children: d.world ? d.world.env.skyRoot.children.length : -1,
    sceneChildren: d.composer.passes[0].scene ? d.composer.passes[0].scene.children.length : -1,
    passes: d.composer.passes.map((p) => ({ type: p.constructor.name, enabled: p.enabled, renderToScreen: p.renderToScreen })),
    glErr: gl.getError(),
    pixelsCenter: Array.from(px), pixelsRight: Array.from(px2),
    renderInfo: JSON.parse(JSON.stringify(d.renderer.info.render)),
    programs,
    memory: JSON.parse(JSON.stringify(d.renderer.info.memory)),
    introDisplay: getComputedStyle(document.getElementById('intro')).display,
    introBg: getComputedStyle(document.getElementById('intro')).backgroundColor,
    canvasStyle: (() => { const s = getComputedStyle(document.getElementById('scene')); return { w: s.width, h: s.height, opacity: s.opacity, visibility: s.visibility, display: s.display, z: s.zIndex }; })(),
  };
});
console.log(JSON.stringify(info, null, 2));
await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
await page.waitForTimeout(150);
const direct = await page.evaluate(() => {
  const d = window.__NOCTILUCA__;
  const gl = d.renderer.getContext();
  const scene = d.composer.passes[0].scene;
  const cam = d.camera;
  d.renderer.setRenderTarget(null);
  d.renderer.clear();
  d.renderer.render(scene, cam);
  const px = new Uint8Array(4);
  gl.readPixels(Math.floor(gl.drawingBufferWidth / 2), Math.floor(gl.drawingBufferHeight / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const px2 = new Uint8Array(4);
  gl.readPixels(Math.floor(gl.drawingBufferWidth * 0.3), Math.floor(gl.drawingBufferHeight * 0.35), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px2);
  return { center: Array.from(px), upperLeft: Array.from(px2), renderInfo: JSON.parse(JSON.stringify(d.renderer.info.render)), skyVisible: d.world.env.sky.visible, skyMat: d.world.env.sky.material.type, sceneBg: scene.background ? scene.background.getHexString() : null };
});
console.log('DIRECT RENDER', JSON.stringify(direct, null, 2));
await page.screenshot({ path: path.join(root, 'shots', 'debug-direct.png') });
await page.evaluate(() => { for (const el of document.querySelectorAll('.overlay, #hud, .loading-screen, .atmosphere, #touch-ui')) el.style.display = 'none'; });
await page.waitForTimeout(300);
await page.locator('#scene').screenshot({ path: path.join(root, 'shots', 'debug-canvas.png') });
await page.screenshot({ path: path.join(root, 'shots', 'debug-page.png') });
await browser.close();
