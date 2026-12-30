import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const context = browser.contexts()[0];
const page = context.pages()[0];
await page.goto(pathToFileURL(path.join(root, 'dist', 'index.html')).href, { waitUntil: 'load' });
await page.waitForFunction(() => window.__NOCTILUCA__ && window.__NOCTILUCA__.getState().ready, null, { timeout: 30000 });
await page.waitForTimeout(800);
const results = await page.evaluate(() => {
  const d = window.__NOCTILUCA__;
  const gl = d.renderer.getContext();
  window.requestAnimationFrame = () => 0;
  const read = () => { const px = new Uint8Array(4); gl.readPixels(Math.floor(gl.drawingBufferWidth / 2), Math.floor(gl.drawingBufferHeight / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return Array.from(px); };
  const out = {};
  const c = d.composer;
  const r = c.passes[0];
  c.render(0.016);
  out.base = read();
  out.rtInfo = { s1: c.renderTarget1.samples, s2: c.renderTarget2.samples, w: c.renderTarget1.width, h: c.renderTarget1.height };
  // Test 1: MSAA off
  c.renderTarget1.samples = 0; c.renderTarget2.samples = 0;
  c.renderTarget1.dispose(); c.renderTarget2.dispose();
  c.render(0.016);
  out.noMsaa = read();
  // Test 2: skip bloom
  c.passes[1].enabled = false;
  c.render(0.016);
  out.noBloom = read();
  // Test 3: skip grade too
  c.passes[2].enabled = false;
  c.render(0.016);
  out.noGrade = read();
  // Test 4: only RenderPass: make it render to screen? instead inspect render target by direct read after render
  c.passes[1].enabled = true; c.passes[2].enabled = true; c.passes[3].enabled = false;
  c.render(0.016);
  out.noOutput = read();
  // restore output, samples 0
  c.passes[3].enabled = true;
  c.render(0.016);
  out.restored = read();
  return out;
});
console.log(JSON.stringify(results, null, 2));
await page.screenshot({ path: path.join(root, 'shots', 'debug-pipeline.png') });
await browser.close();
