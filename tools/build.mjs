// 将整个梦境打包为一个可离线双击打开的单 HTML 文件。
// 这里直接调用 esbuild CLI 并把输出写入临时文件，再读回内联；
// 这样在受限的 Windows 沙箱里也不需要 Node 子进程管道。
import { readFile, writeFile, mkdir, stat, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outArgIndex = args.indexOf('--out');
const outFile = outArgIndex >= 0 && args[outArgIndex + 1]
  ? path.resolve(args[outArgIndex + 1])
  : path.join(root, 'dist', 'index.html');
const distDir = path.dirname(outFile);
await mkdir(distDir, { recursive: true });
await mkdir(path.join(root, 'dist'), { recursive: true });

const esbuild = path.join(root, 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe');
if (!existsSync(esbuild)) throw new Error('esbuild executable not found: ' + esbuild);
const t0 = performance.now();
const template = await readFile(path.join(root, 'src', 'index.template.html'), 'utf8');

const tmpJs = path.join(root, 'dist', '_bundle.js');
const tmpCss = path.join(root, 'dist', '_style.css');
function runEsbuild(argv) {
  const r = spawnSync(esbuild, argv, { stdio: 'inherit', windowsHide: true });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error('esbuild failed with exit code ' + r.status);
}
runEsbuild([
  path.join(root, 'src', 'main.js'), '--bundle', '--format=iife', '--platform=browser',
  '--target=es2020', '--minify', '--legal-comments=none', '--charset=utf8', '--log-level=warning',
  '--outfile=' + tmpJs,
]);
runEsbuild([
  path.join(root, 'src', 'style.css'), '--minify', '--charset=utf8', '--log-level=warning',
  '--outfile=' + tmpCss,
]);

let js = await readFile(tmpJs, 'utf8');
const css = await readFile(tmpCss, 'utf8');
await rm(tmpJs, { force: true });
await rm(tmpCss, { force: true });
js = js.replace(/<\/script/gi, '<\\/script');

const audioPath = path.join(root, 'public', 'ambient.m4a');
let ambientScript = 'window.__NOCTILUCA_AMBIENT__ = "";';
if (existsSync(audioPath)) {
  const audio = await readFile(audioPath);
  ambientScript = `window.__NOCTILUCA_AMBIENT__ = "data:audio/mp4;base64,${audio.toString('base64')}";`;
  console.log(`ambient audio embedded: ${(audio.length / 1024 / 1024).toFixed(2)} MB`);
} else {
  console.warn('warning: public/ambient.m4a not found; audio will be missing');
}

// Blender GLB 资产内嵌：保持单文件 HTML 离线可玩。
const assetFiles = {
  landmarks: path.join(root, 'blender', 'assets', 'noctiluca_landmarks.glb'),
  terrain: path.join(root, 'blender', 'assets', 'noctiluca_terrain.glb'),
};
const embeddedAssets = {};
for (const [key, file] of Object.entries(assetFiles)) {
  if (existsSync(file)) {
    const buf = await readFile(file);
    embeddedAssets[key] = buf.toString('base64');
    console.log(`GLB ${key} embedded: ${(buf.length / 1024 / 1024).toFixed(2)} MB`);
  } else {
    console.warn(`warning: ${file} not found; ${key} GLB will be missing`);
  }
}
const assetsScript = `window.__NOCTILUCA_ASSETS__ = ${JSON.stringify(embeddedAssets)};`;

let html = template;
html = html.replace('/*__STYLE__*/', () => css);
html = html.replace('/*__ASSETS__*/', () => assetsScript);
html = html.replace('/*__AMBIENT__*/', () => ambientScript);
html = html.replace('/*__SCRIPT__*/', () => js);
await mkdir(distDir, { recursive: true });
await writeFile(outFile, html, 'utf8');
const info = await stat(outFile);
console.log(`built ${outFile}`);
console.log(`size: ${(info.size / 1024 / 1024).toFixed(2)} MB  |  js: ${(js.length / 1024).toFixed(0)} KB  |  css: ${(css.length / 1024).toFixed(0)} KB  |  ${(performance.now() - t0).toFixed(0)} ms`);
