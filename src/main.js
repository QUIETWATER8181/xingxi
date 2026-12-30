// 星汐 · 主程序：渲染、漫游控制、星迹叙事、星图与声境。
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createWorld } from './world.js';
import { DreamAudio } from './audio.js';
import {
  START, DISCOVERIES, ISLANDS, PLATFORMS, PATH_CTRLS, WORLD_RADIUS, heightAt, groundHeightAt,
  islandAt, nearestDiscovery, clamp, lerp, smoothstep,
} from './terrain.js';

const $ = (id) => document.getElementById(id);
const storageKey = 'noctiluca.progress.v1';
const finaleKey = 'noctiluca.finaleSeen';
// 消融开关（仅调试定位用，默认全开）：?bloom=0 & ?grade=0 & ?fog=0 & ?refl=0（?reflrate=N 为反射更新步长）。
const AB = Object.fromEntries(new URLSearchParams(window.location.search));

function loadProgress() {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) || '[]');
    if (!Array.isArray(raw)) return new Set();
    return new Set(raw.filter((id) => DISCOVERIES.some((d) => d.id === id)));
  } catch (err) { return new Set(); }
}

const state = {
  ready: false, started: false, playing: false, locked: false, paused: false,
  chartOpen: false, chartFromPause: false, finaleOpen: false, finalePending: false,
  finaleShown: false, uiHidden: false, dragging: false, ignoreUnlock: false,
  touchMode: window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0,
  discovered: loadProgress(),
  pos: new THREE.Vector3(START.x, 0, START.z), vel: new THREE.Vector3(),
  yaw: START.yaw, pitch: START.pitch, vy: 0, onGround: true, jumpRequested: false,
  bobPhase: 0, bobAmount: 0, roll: 0, rollTarget: 0, stepDist: 0, footGlow: 0,
  keys: new Set(), joy: { x: 0, y: 0, active: false, id: null, cx: 0, cy: 0, radius: 44 },
  lookPointer: { id: null, x: 0, y: 0 },
  nearBeacon: null, interactKey: '', locationId: 'awaken',
  // 上限固定在 1.5：不在游玩途中动态改分辨率，避免部分 GPU/合成器在高 DPI 切换时只重绘一部分画布。
  dpr: Math.min(window.devicePixelRatio || 1, 1.5),
  // SCAR 式自适应分辨率：dpr 是设备上限，scale 是联动缩放系数。
  scale: 1.0,
  pendingScale: 0,
  scar: AB.scar !== '0',
  scarFrames: 0, scarAccum: 0, scarSteps: 0,
  scarBaseline: 0, scarProbe: [], scarDown: 0, scarUp: 0, scarCooldown: 0, scarTargetMs: 12.8,
  qualityReductions: 0, fpsAccum: 0, fpsFrames: 0, fpsAvg: 60,
  ftRing: new Float32Array(180), ftIdx: 0, ftCount: 0, ftP95: 16.7,
  startTime: performance.now(), time: 0, lastHudUpdate: 0, lastLocationCheck: 0, lastDebugUpdate: 0,
  lastChimePlay: 0, lastGardenPlay: 0, lastTreePlay: 0, captionTimer: null, hintTimer: null,
  toastTimer: null, locationTimer: null, finaleTimer: null,
};
state.pos.y = groundHeightAt(START.x, START.z);
state.finaleShown = state.discovered.size >= 5;
try { if (localStorage.getItem(finaleKey) === '1' && state.discovered.size >= 5) state.finaleShown = true; } catch (err) { /* ignore */ }

const dom = {
  loading: $('loading'), intro: $('intro'), hud: $('hud'), chart: $('starchart'), pause: $('pause'), finale: $('finale'),
  chartMap: $('chart-map'), chartList: $('chart-list'), chartCount: $('chart-count'), chartNote: $('chart-note'),
  caption: $('caption'), captionKicker: $('caption-kicker'), captionTitle: $('caption-title'), captionEn: $('caption-en'), captionPoem: $('caption-poem'),
  hint: $('hint'), hintText: $('hint-text'), toast: $('toast'), countNow: $('count-now'), discoverCount: $('discover-count'),
  interact: $('interact'), interactLabel: $('interact-label'), reticle: $('reticle'),
  locEl: $('location'), locName: $('loc-name'), locSub: $('loc-sub'),
  compass: document.querySelector('.compass'), compassStrip: $('compass-strip'), compassMarkers: $('compass-markers'),
  touchUi: $('touch-ui'), joystick: $('joystick'), joystickKnob: $('joystick-knob'), btnTouchInteract: $('btn-touch-interact'),
  photoTag: $('photo-tag'), photoTime: $('photo-time'), webglError: $('webgl-error'),
  introProgress: $('intro-progress'), btnStart: $('btn-start'), btnSound: $('btn-sound'),
  btnChartContinue: $('btn-chart-continue'),
  debugHud: $('debug-hud'),
};

// 标题页里让起点星碑保持安静，把第一眼留给门、月环与镜海。
const introDiscovered = new Set(state.discovered);
introDiscovered.add('awaken');

let renderer, scene, camera, world, composer, bloomPass, gradePass, canvas, audio;
let chartPlayer = null;
let compassMarkers = [];
let debugHudOn = false;
const tempV = new THREE.Vector3();
const tempV2 = new THREE.Vector3();
const clockNow = () => performance.now();

// ---------------------------------------------------------------------------
// 后处理调色
// ---------------------------------------------------------------------------
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null }, uTime: { value: 0 }, uVignette: { value: 0.62 },
    uGrain: { value: 0.014 }, uAberration: { value: 0.0013 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uAberration;
    varying vec2 vUv;
    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 345.45));
      p += dot(p, p + 34.345);
      return fract(p.x * p.y);
    }
    void main() {
      vec2 p = vUv * 2.0 - 1.0;
      float r2 = dot(p, p);
      vec2 dir = p * (uAberration * r2);
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + dir).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - dir).b;

      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(col, col * vec3(0.93, 0.985, 1.085), 0.22);
      col += vec3(0.0035, 0.0045, 0.010);
      col = mix(vec3(lum), col, 1.12);

      float vig = smoothstep(0.28, 1.34, length(p * vec2(0.88, 1.0)));
      col *= mix(1.0, 0.68, vig * uVignette);

      float n = hash(gl_FragCoord.xy + fract(uTime) * 173.0) - 0.5;
      col += n * uGrain * (0.35 + 0.65 * (1.0 - clamp(lum, 0.0, 1.0)));
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

// 在泛光之前把 HDR 缓冲里的非有限值（NaN/Inf）清掉。某些 GPU 驱动在 pow/边界插值上
// 可能给出非有限值，UnrealBloomPass 会把它扩散到整帧，表现为“全黑/半黑屏”。
const HDRSanitizeShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    float safe(float x) {
      if (!(x == x)) return 0.0;
      return clamp(x, 0.0, 24.0);
    }
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      gl_FragColor = vec4(safe(c.r), safe(c.g), safe(c.b), 1.0);
    }
  `,
};

// ---------------------------------------------------------------------------
// Blender GLB 资产：构建时 base64 内嵌，保持单文件离线可玩。
// 若没有内嵌数据（开发态），则尝试从 assets/ 读取外部 GLB。
// ---------------------------------------------------------------------------
let assetInfo = null;

function base64ToArrayBuffer(b64) {
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function parseGLB(arrayBuffer, label) {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.parse(arrayBuffer, '', (gltf) => {
      const nodes = [];
      gltf.scene.traverse((o) => { if (o.name) nodes.push(o.name); });
      resolve({ gltf, nodes, label });
    }, (err) => reject(new Error(`GLB 解析失败 (${label}): ${err && err.message ? err.message : err}`)));
  });
}

async function loadGLBAssets() {
  const embedded = window.__NOCTILUCA_ASSETS__ || {};
  const out = { landmarks: null, terrain: null, source: 'none' };
  const loadOne = async (key, file) => {
    if (embedded[key]) {
      const { gltf, nodes, label } = await parseGLB(base64ToArrayBuffer(embedded[key]), key);
      return { gltf, nodes, label, source: 'embedded' };
    }
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(file);
    const nodes = [];
    gltf.scene.traverse((o) => { if (o.name) nodes.push(o.name); });
    return { gltf, nodes, label: key, source: 'external' };
  };
  const [landmarks, terrain] = await Promise.all([
    loadOne('landmarks', 'assets/noctiluca_landmarks.glb'),
    loadOne('terrain', 'assets/noctiluca_terrain.glb'),
  ]);
  out.landmarks = landmarks.gltf;
  out.terrain = terrain.gltf;
  out.source = landmarks.source;
  out.nodes = { landmarks: landmarks.nodes, terrain: terrain.nodes };
  out.bytes = {
    landmarks: embedded.landmarks ? Math.floor(embedded.landmarks.length * 0.75) : 0,
    terrain: embedded.terrain ? Math.floor(embedded.terrain.length * 0.75) : 0,
  };
  return out;
}

// ---------------------------------------------------------------------------
// 场景与后处理初始化
// ---------------------------------------------------------------------------
async function initScene() {
  canvas = $('scene');
  try {
    const gl = canvas.getContext('webgl2', {
      antialias: false, alpha: false, powerPreference: 'high-performance',
      preserveDrawingBuffer: true, desynchronized: false,
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false, preserveDrawingBuffer: true });
  } catch (err) {
    dom.loading.classList.add('hidden');
    dom.webglError.classList.remove('hidden');
    console.error('[星汐] WebGL 初始化失败', err);
    return false;
  }

  renderer.setPixelRatio(state.dpr * state.scale);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.autoClear = true;

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(58, window.innerWidth / Math.max(1, window.innerHeight), 0.08, 5000);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  const assets = await loadGLBAssets();
  assetInfo = {
    source: assets.source,
    landmarks: !!assets.landmarks,
    terrain: !!assets.terrain,
    landmarkNodes: assets.nodes ? assets.nodes.landmarks.length : 0,
    terrainNodes: assets.nodes ? assets.nodes.terrain.length : 0,
    bytes: assets.bytes,
  };
  world = createWorld(scene, renderer, assets);
  audio = new DreamAudio();

  composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  composer.addPass(new ShaderPass(HDRSanitizeShader));
  bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.18, 0.58, 0.86);
  composer.addPass(bloomPass);
  gradePass = new ShaderPass(GradeShader);
  composer.addPass(gradePass);
  composer.addPass(new OutputPass());
  composer.addPass(new FXAAPass());
  composer.setPixelRatio(state.dpr * state.scale);
  composer.setSize(window.innerWidth, window.innerHeight);

  // 消融开关：默认全开；关闭某通道只影响该通道，用于一秒定位画面问题来源。
  if (AB.bloom === '0') bloomPass.enabled = false;
  if (AB.grade === '0') gradePass.enabled = false;
  if (AB.fog === '0') scene.fog = null;

  return true;
}

function applySize() {
  if (!renderer) return;
  const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
  const dpr = state.dpr * state.scale;
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(dpr);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (world && world.env && world.env.setReflectScale) world.env.setReflectScale(state.scale);
}

// SCAR 式自适应分辨率：探针 → 只联动受影响的分辨率子集 → 小步修复，避免跳变。
// dpr 保持设备上限不变，scale 单独作为联动系数；反射 RT 随 scale 同步缩小。
function applyScale(scale) {
  const next = clamp(scale, 0.55, 1.0);
  if (Math.abs(next - state.scale) < 0.001) return;
  state.scale = next;
  applySize();
  renderer.setRenderTarget(null);
  renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
  renderer.setScissorTest(false);
}

let surfaceRefreshTimer = null;
function scheduleSurfaceRefresh(delay = 140) {
  clearTimeout(surfaceRefreshTimer);
  surfaceRefreshTimer = setTimeout(() => {
    if (!renderer || !composer || !state.ready) return;
    applySize();
    renderer.setRenderTarget(null);
    // 注意：renderer.setViewport 的参数是 CSS 像素，内部会再乘 pixelRatio。
    // 这里必须传 CSS 尺寸，传 canvas.width/height（物理像素）会在 DPR≠1（如 Windows 150% 缩放）时
    // 把默认帧缓冲视口放大，导致画面整体缩放并向右上偏移（准星与真实朝向错位）。
    renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
    renderer.setScissorTest(false);
  }, delay);
}
window.addEventListener('resize', () => requestAnimationFrame(applySize));
window.addEventListener('focus', () => scheduleSurfaceRefresh(180));
window.addEventListener('pageshow', () => scheduleSurfaceRefresh(220));
document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleSurfaceRefresh(220); });

// ---------------------------------------------------------------------------
// 界面小工具
// ---------------------------------------------------------------------------
function showOverlay(el) {
  el.classList.remove('hidden');
  requestAnimationFrame(() => { el.classList.add('show'); });
}
function hideOverlay(el, instant = false) {
  el.classList.remove('show');
  if (instant) { el.classList.add('hidden'); return; }
  setTimeout(() => { if (!el.classList.contains('show')) el.classList.add('hidden'); }, 600);
}
function showToast(text, duration = 2300) {
  dom.toast.textContent = text;
  dom.toast.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => dom.toast.classList.remove('show'), duration);
}
function setHint(text, duration = 9000) {
  dom.hintText.textContent = text;
  dom.hint.classList.remove('fade-out');
  clearTimeout(state.hintTimer);
  state.hintTimer = setTimeout(() => dom.hint.classList.add('fade-out'), duration);
}
function updateCountUI(bump = false) {
  const count = state.discovered.size;
  dom.countNow.textContent = String(count);
  if (bump) {
    dom.discoverCount.classList.remove('bump');
    void dom.discoverCount.offsetWidth;
    dom.discoverCount.classList.add('bump');
  }
  dom.introProgress.classList.toggle('hidden', count === 0);
  if (count > 0) dom.introProgress.innerHTML = `星迹 <b>${count}</b> / 5 · ${count >= 5 ? '欢迎再次入梦' : '欢迎回来'}`;
  const label = dom.btnStart.querySelector('.btn-label');
  if (label) label.textContent = count >= 5 ? '再次入梦' : count > 0 ? '继续漫游' : '开始漫游';
}
function saveProgress() {
  try { localStorage.setItem(storageKey, JSON.stringify([...state.discovered])); } catch (err) { /* 隐身模式等 */ }
}
function showCaption(d, echo = false) {
  dom.captionKicker.textContent = echo ? `回声 · ${String(d.index).padStart(2, '0')} / 05` : `星迹 · ${String(d.index).padStart(2, '0')} / 05`;
  dom.captionTitle.textContent = d.name;
  dom.captionEn.textContent = d.en;
  dom.captionPoem.textContent = d.poem;
  dom.caption.classList.add('show');
  clearTimeout(state.captionTimer);
  state.captionTimer = setTimeout(() => dom.caption.classList.remove('show'), echo ? 5600 : 7000);
}

function buildCompass() {
  const labels = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  let html = '';
  for (let cycle = 0; cycle < 3; cycle++) {
    for (let deg = 0; deg < 360; deg += 5) {
      const left = (cycle * 360 + deg) * 2;
      html += `<i class="compass-tick${deg % 45 === 0 ? ' major' : ''}" style="left:${left}px"></i>`;
    }
    for (let i = 0; i < 8; i++) {
      const deg = i * 45;
      const left = (cycle * 360 + deg) * 2;
      html += `<span class="compass-label${deg % 90 === 0 ? ' cardinal' : ''}" style="left:${left}px">${labels[i]}</span>`;
    }
  }
  dom.compassStrip.innerHTML = html;
  dom.compassMarkers.innerHTML = '';
  compassMarkers = DISCOVERIES.map((d) => {
    const el = document.createElement('div');
    el.className = 'compass-marker';
    el.innerHTML = `<i></i><span>${d.name}</span>`;
    dom.compassMarkers.appendChild(el);
    return { el, d };
  });
}

function updateCompass() {
  const w = dom.compass.clientWidth || 400;
  const heading = ((-state.yaw * 180 / Math.PI) % 360 + 360) % 360;
  dom.compassStrip.style.transform = `translate3d(${(w / 2 - (360 + heading) * 2).toFixed(1)}px,0,0)`;
  let primaryId = null, bestD = Infinity;
  for (const d of DISCOVERIES) {
    if (state.discovered.has(d.id)) continue;
    const dd = Math.hypot(d.x - state.pos.x, d.z - state.pos.z);
    if (dd < bestD) { bestD = dd; primaryId = d.id; }
  }
  if (!primaryId) {
    for (const d of DISCOVERIES) {
      const dd = Math.hypot(d.x - state.pos.x, d.z - state.pos.z);
      if (dd < bestD) { bestD = dd; primaryId = d.id; }
    }
  }
  for (const m of compassMarkers) {
    const d = m.d;
    const dx = d.x - state.pos.x, dz = d.z - state.pos.z;
    const bearing = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360;
    const delta = ((bearing - heading + 540) % 360) - 180;
    const ad = Math.abs(delta);
    if (ad > 86) { m.el.style.opacity = '0'; continue; }
    m.el.style.left = `${(w / 2 + delta * 2.0).toFixed(1)}px`;
    m.el.style.opacity = String(clamp(1 - (ad - 56) / 30, 0, 1));
    m.el.classList.toggle('found', state.discovered.has(d.id));
    m.el.classList.toggle('primary', d.id === primaryId);
  }
}

// ---------------------------------------------------------------------------
// 星图
// ---------------------------------------------------------------------------
const MAP = { x: 260, y: 276, scale: 4.55, cz: -18 };
function mapPoint(x, z) { return [MAP.x + x * MAP.scale, MAP.y + (z - MAP.cz) * MAP.scale]; }
const ISLAND_SUBS = {
  awaken: 'SHORE OF AWAKENING', heart: 'MOONSHOAL', tree: 'ISLE OF THE LUMEN TREE',
  chime: 'ISLE OF THE CHIME SHORE', observatory: 'ISLE OF THE DREAMING ORRERY', garden: 'ISLE OF THE ECHO GARDEN',
};
const MAP_LABEL = {
  awaken: { dx: 16, dy: 2, anchor: 'start' }, tree: { dx: -16, dy: -2, anchor: 'end' },
  chime: { dx: 16, dy: 0, anchor: 'start' }, observatory: { dx: 16, dy: 0, anchor: 'start' },
  garden: { dx: 15, dy: 0, anchor: 'start' },
};

function islandMapPath(is) {
  const [cx, cy] = mapPoint(is.x, is.z);
  const rr = is.r * MAP.scale * 0.84;
  let d = '';
  for (let i = 0; i <= 30; i++) {
    const a = (i / 30) * Math.PI * 2;
    const warp = 1 + 0.11 * Math.sin(a * 3 + is.seed) + 0.06 * Math.sin(a * 5 + is.seed * 2.3);
    const px = cx + Math.cos(a) * rr * warp;
    const py = cy + Math.sin(a) * rr * warp * 0.86;
    d += `${i === 0 ? 'M' : 'L'}${px.toFixed(1)} ${py.toFixed(1)}`;
  }
  return `${d}Z`;
}

function buildChart() {
  const count = state.discovered.size;
  const rng = (() => { let s = 987654321; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })();
  let svg = `<svg viewBox="0 0 520 566" role="img" aria-label="星海星图">`;
  svg += `<circle cx="260" cy="276" r="238" class="map-ring"/><circle cx="260" cy="276" r="218" class="map-ring dash"/><circle cx="260" cy="276" r="132" class="map-ring dash"/>`;
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const r1 = i % 6 === 0 ? 229 : 234;
    svg += `<line class="map-tick" x1="${(260 + Math.cos(a) * r1).toFixed(1)}" y1="${(276 + Math.sin(a) * r1).toFixed(1)}" x2="${(260 + Math.cos(a) * 239).toFixed(1)}" y2="${(276 + Math.sin(a) * 239).toFixed(1)}"/>`;
  }
  svg += `<text class="map-compass" x="260" y="19" text-anchor="middle">N</text><text class="map-compass" x="512" y="280" text-anchor="middle">E</text><text class="map-compass" x="260" y="546" text-anchor="middle">S</text><text class="map-compass" x="8" y="280" text-anchor="middle">W</text>`;
  // 细碎的背景星
  for (let i = 0; i < 54; i++) {
    const a = rng() * Math.PI * 2, r = 62 + rng() * 168;
    const x = 260 + Math.cos(a) * r, y = 276 + Math.sin(a) * r * 0.95;
    svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(0.45 + rng() * 0.9).toFixed(2)}" fill="rgba(196,214,255,${(0.12 + rng() * 0.32).toFixed(2)})"/>`;
  }
  for (const is of ISLANDS) {
    const found = DISCOVERIES.some((d) => d.id === is.id && state.discovered.has(d.id));
    svg += `<path d="${islandMapPath(is)}" class="map-island${is.decorative ? ' deco' : ''}${found ? ' found' : ''}"/>`;
  }
  PATH_CTRLS.forEach((ctrl, i) => {
    const curve = new THREE.CatmullRomCurve3(ctrl.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
    const pts = curve.getPoints(36);
    let d = '';
    pts.forEach((p, k) => { const [x, y] = mapPoint(p.x, p.z); d += `${k === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`; });
    svg += `<path d="${d}" class="map-path${i === 0 || i === 3 ? ' bright' : ''}"/>`;
  });
  // 月汀的小标注
  const [hx, hy] = mapPoint(0, -13);
  svg += `<text class="map-note" x="${hx.toFixed(1)}" y="${(hy + 30).toFixed(1)}" text-anchor="middle">月 汀</text>`;
  for (const d of DISCOVERIES) {
    const [px, py] = mapPoint(d.x, d.z);
    const off = MAP_LABEL[d.id] || { dx: 16, dy: 0, anchor: 'start' };
    const found = state.discovered.has(d.id);
    svg += `<g class="map-node${found ? ' found' : ''}" transform="translate(${px.toFixed(1)} ${py.toFixed(1)})">`;
    svg += `<circle class="halo" r="19"/><path class="star" d="M0 -9 Q1.5 -1.5 9 0 Q1.5 1.5 0 9 Q-1.5 1.5 -9 0 Q-1.5 -1.5 0 -9Z"/>`;
    svg += `<text class="node-label" x="${off.dx}" y="${off.dy}" text-anchor="${off.anchor}">${d.name}</text>`;
    svg += `<text class="node-sub" x="${off.dx}" y="${off.dy + 11}" text-anchor="${off.anchor}">${d.en}</text></g>`;
  }
  const [px, py] = mapPoint(state.pos.x, state.pos.z);
  const rot = (-state.yaw * 180 / Math.PI).toFixed(1);
  svg += `<g id="chart-player" transform="translate(${px.toFixed(1)} ${py.toFixed(1)}) rotate(${rot})"><circle class="map-player-ring" r="14"/><path class="map-player" d="M0 -8 L5 6 L0 3 L-5 6 Z"/></g>`;
  svg += `</svg>`;
  dom.chartMap.innerHTML = svg;
  chartPlayer = document.getElementById('chart-player');

  dom.chartList.innerHTML = DISCOVERIES.map((d) => {
    const found = state.discovered.has(d.id);
    return `<li class="chart-item${found ? ' found' : ''}"><div class="chart-num">${String(d.index).padStart(2, '0')}</div><div><div class="chart-name">${d.name}</div><div class="chart-hint">${found ? d.poem : d.hint}</div></div><div class="chart-status">${found ? '已聆听' : '未抵达'}</div></li>`;
  }).join('');
  dom.chartCount.textContent = `${count} / 5 已聆听`;
  dom.chartNote.textContent = count >= 5
    ? '五枚星迹都已亮起。现在，这片星海记得你的脚步。'
    : count === 0
      ? '循着星径慢慢走。不必赶路，这里的时间比外面慢。'
      : `还有 ${5 - count} 处微光在等你。不必赶路，这里的时间比外面慢。`;
  dom.btnChartContinue.querySelector('.btn-label').textContent = state.chartFromPause ? '回到暂停页' : (count >= 5 ? '继续在星海游荡' : '合上星图 · 继续漫游');
}

function updateChartPlayer() {
  if (!chartPlayer) return;
  const [px, py] = mapPoint(state.pos.x, state.pos.z);
  const rot = (-state.yaw * 180 / Math.PI).toFixed(1);
  chartPlayer.setAttribute('transform', `translate(${px.toFixed(1)} ${py.toFixed(1)}) rotate(${rot})`);
}

// ---------------------------------------------------------------------------
// 叙事：星迹、提示、终章
// ---------------------------------------------------------------------------
function setLocationNow() {
  let name = '镜海', sub = 'THE MIRROR SEA';
  const onLand = heightAt(state.pos.x, state.pos.z) > 0.12;
  const is = onLand ? islandAt(state.pos.x, state.pos.z) : null;
  if (is) {
    name = is.name;
    sub = ISLAND_SUBS[is.id] || 'A SMALL STAR SHOAL';
  }
  dom.locName.textContent = name;
  dom.locSub.textContent = sub;
  state.locationId = is ? is.id : 'sea';
}
function updateLocation() {
  const onLand = heightAt(state.pos.x, state.pos.z) > 0.12;
  const is = onLand ? islandAt(state.pos.x, state.pos.z) : null;
  const id = is ? is.id : 'sea';
  if (id === state.locationId) return;
  state.locationId = id;
  dom.locEl.classList.add('swapping');
  clearTimeout(state.locationTimer);
  state.locationTimer = setTimeout(() => {
    setLocationNow();
    dom.locEl.classList.remove('swapping');
  }, 220);
}

function scheduleFinale(delay = 4400) {
  state.finalePending = true;
  clearTimeout(state.finaleTimer);
  state.finaleTimer = setTimeout(tryShowFinale, delay);
}
function tryShowFinale() {
  if (!state.finalePending) return;
  if (!state.started || state.chartOpen || state.paused || state.finaleOpen) {
    state.finaleTimer = setTimeout(tryShowFinale, 1600);
    return;
  }
  showFinale();
}
function showFinale() {
  if (state.finaleOpen) return;
  state.finalePending = false; state.finaleShown = true; state.finaleOpen = true; state.playing = false;
  if (state.uiHidden) {
    state.uiHidden = false;
    document.body.classList.remove('ui-hidden');
    dom.photoTag.classList.remove('show');
  }
  state.keys.clear(); resetJoystick();
  if (state.locked) { state.ignoreUnlock = true; document.exitPointerLock(); }
  audio.setDucked(true); audio.playFinale();
  updateTouchUI(); updateInteractionUI(true); showOverlay(dom.finale);
  try { localStorage.setItem(finaleKey, '1'); } catch (err) { /* ignore */ }
}
function closeFinale() {
  if (!state.finaleOpen) return;
  hideOverlay(dom.finale);
  state.finaleOpen = false; state.playing = true; state.paused = false;
  audio.setDucked(false);
  updateTouchUI(); updateInteractionUI(true);
  if (!state.touchMode) requestPointerLock();
}

function discover(id, opts = {}) {
  const d = DISCOVERIES.find((x) => x.id === id);
  if (!d || state.discovered.has(id)) return false;
  state.discovered.add(id);
  introDiscovered.add(id);
  saveProgress();
  updateCountUI(true);
  audio.playDiscover(id);
  showCaption(d, false);
  const remaining = 5 - state.discovered.size;
  if (opts.hint !== false) {
    setHint(remaining > 0 ? `还有 ${remaining} 处星语未听 · 不必赶路` : '五枚星迹已齐 · 星海记得你', 9000);
  }
  if (state.chartOpen) buildChart();
  if (remaining === 0 && !state.finaleShown && !state.finalePending) scheduleFinale(4600);
  return true;
}

function interact() {
  if (!state.playing || state.chartOpen || state.paused || state.finaleOpen) return;
  const nb = state.nearBeacon;
  if (!nb) return;
  const d = nb.discovery;
  if (!state.discovered.has(d.id)) discover(d.id);
  else {
    showCaption(d, true);
    audio.playChime(d.index + 3, 0.42, 0, 0, 1.0);
  }
}

function updateInteractionUI(force = false) {
  const nb = state.nearBeacon;
  const found = nb ? state.discovered.has(nb.discovery.id) : false;
  const key = nb ? `${nb.discovery.id}:${found}` : 'none';
  const showBase = state.started && state.playing && !state.chartOpen && !state.paused && !state.finaleOpen && !state.uiHidden;
  const show = !!nb && showBase;
  if (force || key !== state.interactKey) {
    state.interactKey = key;
    if (nb) {
      const label = found ? `重温 · ${nb.discovery.name}` : `聆听 · ${nb.discovery.name}`;
      dom.interactLabel.textContent = label;
      dom.btnTouchInteract.querySelector('small').textContent = found ? '重温' : '聆听';
    }
  }
  dom.interact.classList.toggle('show', show);
  dom.reticle.classList.toggle('active', show);
  dom.btnTouchInteract.classList.toggle('hidden', !(show && state.touchMode));
}

function updateTouchUI() {
  const show = state.touchMode && state.started && state.playing && !state.chartOpen && !state.paused && !state.finaleOpen && !state.uiHidden;
  dom.touchUi.classList.toggle('hidden', !show);
  if (!show) resetJoystick();
}

function toggleDebugHud() {
  debugHudOn = !debugHudOn;
  dom.debugHud.classList.toggle('hidden', !debugHudOn);
  if (debugHudOn) updateDebugHud();
}

function updateDebugHud() {
  if (!debugHudOn || !camera || !world) return;
  const f = camera.getWorldDirection(tempV2);
  const camHeading = ((Math.atan2(f.x, -f.z) * 180 / Math.PI) + 360) % 360;
  const speed = Math.hypot(state.vel.x, state.vel.z);
  let moveText = '静止', diffText = '-';
  if (speed > 0.2) {
    const moveHeading = ((Math.atan2(state.vel.x, -state.vel.z) * 180 / Math.PI) + 360) % 360;
    const diff = ((moveHeading - camHeading + 540) % 360) - 180;
    moveText = `${moveHeading.toFixed(2)}°`;
    diffText = `${diff.toFixed(2)}°`;
  }
  const sr = canvas.getBoundingClientRect();
  const rr = dom.reticle.getBoundingClientRect();
  const uf = world.env.water.uniforms.uFoot.value;
  const rs = world.env.reflStats;
  const reflText = rs ? (rs.ema < 0 ? '关' : `${rs.ema.toFixed(2)} ms`) : '-';
  const reflOnText = world.env.water.uniforms.uRefl.value > 0.5 ? '开' : '关';
  dom.debugHud.textContent = [
    'F2 诊断（再按一次关闭）',
    `相机朝向: ${camHeading.toFixed(2)}°   实际移动方向: ${moveText}   偏差: ${diffText}`,
    `yaw: ${(state.yaw * 180 / Math.PI).toFixed(2)}°   camera.rotation.y: ${(camera.rotation.y * 180 / Math.PI).toFixed(2)}°   顺序: ${camera.rotation.order}`,
    `相机: (${camera.position.x.toFixed(2)}, ${camera.position.z.toFixed(2)})   身体: (${state.pos.x.toFixed(2)}, ${state.pos.z.toFixed(2)})   足环: (${uf.x.toFixed(2)}, ${uf.y.toFixed(2)})`,
    `画布中心: (${(sr.left + sr.width / 2).toFixed(1)}, ${(sr.top + sr.height / 2).toFixed(1)})   准星中心: (${(rr.left + rr.width / 2).toFixed(1)}, ${(rr.top + rr.height / 2).toFixed(1)})`,
    `帧率: ${state.fpsAvg.toFixed(1)} fps   帧时p95: ${state.ftP95.toFixed(1)} ms   反射: ${reflText}`,
    `SCAR: scale ${state.scale.toFixed(2)} · 目标 ${state.scarTargetMs.toFixed(1)} ms · ${state.scar ? '开' : '关'}   有效 DPR: ${(state.dpr * state.scale).toFixed(2)}`,
    `通道: bloom ${bloomPass && bloomPass.enabled ? '开' : '关'} · grade ${gradePass && gradePass.enabled ? '开' : '关'} · fog ${scene.fog ? '开' : '关'} · refl ${reflOnText}`,
    `按键: ${[...state.keys].join(',') || '-'}   摇杆: (${state.joy.x.toFixed(2)}, ${state.joy.y.toFixed(2)})   指针锁定: ${state.locked}`,
  ].join('\n');
}

function setHintFromCount() {
  const remaining = 5 - state.discovered.size;
  setHint(remaining > 0 ? `还有 ${remaining} 处星语未听 · 不必赶路` : '五枚星迹已齐 · 星海记得你', 9000);
}

// ---------------------------------------------------------------------------
// 暂停 / 星图 / 声境 / 留影
// ---------------------------------------------------------------------------
function pauseGame() {
  if (!state.started || state.paused || state.chartOpen || state.finaleOpen) return;
  state.paused = true; state.playing = false;
  state.keys.clear(); resetJoystick(); state.dragging = false;
  audio.setDucked(true);
  updateTouchUI(); updateInteractionUI(true);
  showOverlay(dom.pause);
}
function resumeGame() {
  if (!state.paused || state.chartOpen) return;
  hideOverlay(dom.pause);
  state.paused = false; state.playing = true;
  audio.setDucked(false);
  updateTouchUI(); updateInteractionUI(true);
  if (!state.touchMode) requestPointerLock();
}
function openChart(fromPause = false) {
  if (!state.started || state.chartOpen || state.finaleOpen) return;
  state.chartOpen = true; state.chartFromPause = fromPause;
  state.keys.clear(); resetJoystick(); state.dragging = false;
  if (fromPause) {
    hideOverlay(dom.pause, true); state.paused = false;
  } else {
    state.playing = false; state.paused = false;
    if (state.locked) { state.ignoreUnlock = true; document.exitPointerLock(); }
  }
  audio.setDucked(true);
  buildChart();
  updateTouchUI(); updateInteractionUI(true);
  showOverlay(dom.chart);
}
function closeChart() {
  if (!state.chartOpen) return;
  hideOverlay(dom.chart);
  state.chartOpen = false;
  if (state.chartFromPause) {
    state.chartFromPause = false; state.paused = true; state.playing = false;
    audio.setDucked(true);
    showOverlay(dom.pause);
  } else {
    state.playing = true; state.paused = false;
    audio.setDucked(false);
    if (!state.touchMode) requestPointerLock();
  }
  updateTouchUI(); updateInteractionUI(true);
}
function toggleMute() {
  if (!state.started) return;
  audio.ensurePlaying();
  audio.setMuted(!audio.muted);
  dom.btnSound.classList.toggle('muted', audio.muted);
  dom.btnSound.setAttribute('aria-label', audio.muted ? '开启声境' : '静音');
  showToast(audio.muted ? '声境 · 已静音' : '声境 · 已开启');
}
function togglePhotoMode() {
  if (!state.playing || state.paused || state.chartOpen || state.finaleOpen) return;
  state.uiHidden = !state.uiHidden;
  document.body.classList.toggle('ui-hidden', state.uiHidden);
  dom.photoTag.classList.toggle('show', state.uiHidden);
  if (state.uiHidden) {
    dom.photoTime.textContent = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  } else {
    showToast('已恢复界面 · 继续漫游');
  }
  updateTouchUI(); updateInteractionUI(true);
}

function resetPlayer(ripple = false) {
  state.pos.set(START.x, groundHeightAt(START.x, START.z), START.z);
  state.vel.set(0, 0, 0); state.vy = 0; state.onGround = true; state.jumpRequested = false;
  state.yaw = START.yaw; state.pitch = START.pitch; state.bobPhase = 0; state.bobAmount = 0; state.roll = 0; state.rollTarget = 0; state.stepDist = 0; state.footGlow = 0;
  if (world && world.setFoot) world.setFoot(0, 0, 0);
  state.locationId = ''; setLocationNow();
  if (ripple && world) world.addRipple(state.pos.x, state.pos.z, state.time, 0.8);
}

// ---------------------------------------------------------------------------
// 开始 / 指针锁定 / 输入
// ---------------------------------------------------------------------------
function requestPointerLock() {
  if (state.touchMode) return;
  if (document.pointerLockElement === canvas) return;
  try {
    const p = canvas.requestPointerLock();
    if (p && typeof p.catch === 'function') p.catch(() => { /* 无指针锁时仍可按住鼠标拖动环顾 */ });
  } catch (err) { /* ignore */ }
}

function beginExperience() {
  if (!state.ready || state.started) return;
  state.started = true; state.playing = true; state.paused = false;
  resetPlayer(false);
  audio.start();
  if (!state.touchMode) requestPointerLock();
  scheduleSurfaceRefresh(280);
  hideOverlay(dom.intro);
  dom.hud.classList.remove('hidden');
  dom.hud.classList.remove('enter');
  void dom.hud.offsetWidth;
  dom.hud.classList.add('enter');
  document.body.classList.add('playing');
  updateCountUI(false);
  setHint('循着发光的小径，去听一听远方的星语', 11000);
  updateTouchUI(); updateInteractionUI(true);
  if (!state.discovered.has('awaken')) {
    setTimeout(() => { if (state.started) discover('awaken'); }, 950);
  }
}

function applyLook(dx, dy, sens = 0.0022) {
  state.yaw -= dx * sens;
  state.pitch = clamp(state.pitch - dy * sens, -1.22, 1.22);
}

function resetJoystick() {
  state.joy.active = false; state.joy.id = null; state.joy.x = 0; state.joy.y = 0;
  if (dom.joystickKnob) dom.joystickKnob.style.transform = 'translate(0px, 0px)';
}

function bindEvents() {
  document.body.classList.toggle('touch', state.touchMode);
  let audioSuspendedForBackground = false;
  let audioBlurTimer = null;
  const suspendAudioInBackground = () => {
    if (audioSuspendedForBackground) return;
    audioSuspendedForBackground = true;
    audio.setBackgroundPaused(true);
  };
  const resumeAudioFromBackground = () => {
    if (!audioSuspendedForBackground) return;
    audioSuspendedForBackground = false;
    audio.setBackgroundPaused(false);
  };

  dom.btnStart.addEventListener('click', beginExperience);
  $('btn-map').addEventListener('click', () => { if (state.paused) openChart(true); else if (state.playing) openChart(false); });
  $('btn-sound').addEventListener('click', toggleMute);
  $('btn-hide').addEventListener('click', togglePhotoMode);
  $('btn-chart-close').addEventListener('click', closeChart);
  dom.btnChartContinue.addEventListener('click', closeChart);
  $('btn-resume').addEventListener('click', resumeGame);
  $('btn-pause-map').addEventListener('click', () => { if (state.paused) openChart(true); });
  $('btn-pause-reset').addEventListener('click', () => {
    hideOverlay(dom.pause); state.paused = false; state.playing = true; resetPlayer(true);
    audio.setDucked(false); showToast('已回到初醒之岸'); updateTouchUI(); updateInteractionUI(true);
    if (!state.touchMode) requestPointerLock();
  });
  $('btn-finale-continue').addEventListener('click', closeFinale);
  dom.btnTouchInteract.addEventListener('click', interact);

  document.addEventListener('pointerlockchange', () => {
    scheduleSurfaceRefresh(160);
    state.keys.clear(); resetJoystick();
    const locked = document.pointerLockElement === canvas;
    const was = state.locked;
    state.locked = locked;
    if (locked) {
      state.dragging = false;
      return;
    }
    if (was) {
      if (state.ignoreUnlock) { state.ignoreUnlock = false; return; }
      if (state.playing && !state.chartOpen && !state.finaleOpen) pauseGame();
    }
  });
  document.addEventListener('pointerlockerror', () => {
    state.locked = false; state.ignoreUnlock = false; state.dragging = false;
  });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    console.warn('[星汐] WebGL context lost — waiting for restore');
    if (state.started) showToast('星海正在重新凝聚画面…', 3200);
  });
  canvas.addEventListener('webglcontextrestored', () => {
    window.location.reload();
  });

  document.addEventListener('mousemove', (e) => {
    if (!state.started || !state.playing || state.paused || state.chartOpen || state.finaleOpen) return;
    if (state.locked || state.dragging) applyLook(e.movementX || 0, e.movementY || 0, 0.00215);
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (!state.playing || state.paused || state.chartOpen || state.finaleOpen) return;
    if (e.pointerType === 'touch') {
      if (state.lookPointer.id === null) {
        state.lookPointer.id = e.pointerId;
        state.lookPointer.x = e.clientX; state.lookPointer.y = e.clientY;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      }
    } else if (e.pointerType === 'mouse') {
      if (!state.locked) {
        state.dragging = true;
        state.lookPointer.id = e.pointerId;
        state.lookPointer.x = e.clientX; state.lookPointer.y = e.clientY;
        requestPointerLock();
      }
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' && state.lookPointer.id === e.pointerId) {
      if (!state.playing || state.paused || state.chartOpen || state.finaleOpen) return;
      const dx = e.clientX - state.lookPointer.x, dy = e.clientY - state.lookPointer.y;
      state.lookPointer.x = e.clientX; state.lookPointer.y = e.clientY;
      applyLook(dx, dy, 0.0042);
    }
  });
  const endCanvasPointer = (e) => {
    if (state.lookPointer.id === e.pointerId) {
      state.lookPointer.id = null;
      if (e.pointerType === 'mouse') state.dragging = false;
    }
  };
  canvas.addEventListener('pointerup', endCanvasPointer);
  canvas.addEventListener('pointercancel', endCanvasPointer);

  // 触屏摇杆
  const moveJoystick = (e) => {
    const dx = e.clientX - state.joy.cx, dy = e.clientY - state.joy.cy;
    const len = Math.hypot(dx, dy);
    const k = len > state.joy.radius ? state.joy.radius / len : 1;
    const ox = dx * k, oy = dy * k;
    state.joy.x = ox / state.joy.radius;
    state.joy.y = -oy / state.joy.radius;
    dom.joystickKnob.style.transform = `translate(${ox.toFixed(1)}px, ${oy.toFixed(1)}px)`;
  };
  dom.joystick.addEventListener('pointerdown', (e) => {
    if (!state.playing || state.paused || state.chartOpen || state.finaleOpen) return;
    e.preventDefault(); e.stopPropagation();
    state.joy.active = true; state.joy.id = e.pointerId;
    const r = dom.joystick.getBoundingClientRect();
    state.joy.cx = r.left + r.width / 2; state.joy.cy = r.top + r.height / 2;
    state.joy.radius = r.width * 0.34;
    try { dom.joystick.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    moveJoystick(e);
  });
  dom.joystick.addEventListener('pointermove', (e) => {
    if (state.joy.active && state.joy.id === e.pointerId) { e.preventDefault(); moveJoystick(e); }
  });
  const endJoy = (e) => { if (state.joy.id === e.pointerId) resetJoystick(); };
  dom.joystick.addEventListener('pointerup', endJoy);
  dom.joystick.addEventListener('pointercancel', endJoy);

  document.addEventListener('keydown', (e) => {
    const code = e.code;
    if (code === 'F2') {
      e.preventDefault();
      toggleDebugHud();
      return;
    }
    if (code === 'Tab') {
      if (!state.started || state.finaleOpen) return;
      e.preventDefault();
      if (state.chartOpen) closeChart();
      else if (state.playing) openChart(false);
      else if (state.paused) openChart(true);
      return;
    }
    if (code === 'Escape') {
      if (state.chartOpen) { e.preventDefault(); closeChart(); return; }
      if (state.playing && !state.locked && !state.touchMode) { pauseGame(); return; }
      if (state.paused && !state.chartOpen) { resumeGame(); return; }
      return;
    }
    if (code === 'KeyM') { if (state.started && !state.chartOpen) toggleMute(); return; }
    if (code === 'KeyH') { if (state.started) togglePhotoMode(); return; }
    if (code === 'KeyE') { if (state.playing && !e.repeat) { interact(); } return; }
    if (!state.started || state.chartOpen || state.paused || state.finaleOpen) return;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space'].includes(code)) {
      if (state.playing) e.preventDefault();
      if (code === 'Space') {
        if (state.playing && !e.repeat) state.jumpRequested = true;
      } else {
        state.keys.add(code);
      }
    }
  });
  document.addEventListener('keyup', (e) => { state.keys.delete(e.code); });
  window.addEventListener('blur', () => {
    state.keys.clear(); resetJoystick(); state.dragging = false;
    // 稍等一下：页面内控件之间的焦点切换不应被当成“进入后台”。
    clearTimeout(audioBlurTimer);
    audioBlurTimer = setTimeout(() => { suspendAudioInBackground(); }, 120);
  });
  window.addEventListener('focus', () => { clearTimeout(audioBlurTimer); resumeAudioFromBackground(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      state.keys.clear(); resetJoystick(); state.dragging = false;
      suspendAudioInBackground();
    } else {
      resumeAudioFromBackground();
    }
  });
}

// ---------------------------------------------------------------------------
// 漫游：脚步、碰撞、涟漪、镜头
// ---------------------------------------------------------------------------
const obstacles = [
  { x: PLATFORMS[2].x, z: PLATFORMS[2].z, r: 1.28 },
  { x: PLATFORMS[4].x, z: PLATFORMS[4].z, r: 1.80 },
  { x: PLATFORMS[1].x, z: PLATFORMS[1].z, r: 1.60 },
  { x: PLATFORMS[3].x, z: PLATFORMS[3].z, r: 1.32 },
  { x: PLATFORMS[5].x, z: PLATFORMS[5].z, r: 1.20 },
  { x: -2.65, z: 15.5, r: 0.62 }, { x: 2.65, z: 15.5, r: 0.62 },
  ...DISCOVERIES.map((d) => ({ x: d.x, z: d.z, r: 1.05 })),
];

function resolveObstacles(p) {
  for (const o of obstacles) {
    const dx = p.x - o.x, dz = p.z - o.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < o.r * o.r) {
      const d = Math.sqrt(d2) || 0.0001;
      p.x = o.x + (dx / d) * o.r;
      p.z = o.z + (dz / d) * o.r;
    }
  }
}

function updatePlayer(dt, time) {
  if (!state.playing || state.paused || state.chartOpen || state.finaleOpen) return;
  const k = state.keys;
  let forward = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) + state.joy.y;
  let right = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) + state.joy.x;
  const inputLen = Math.hypot(forward, right);
  if (inputLen > 1) { forward /= inputLen; right /= inputLen; }
  const moving = inputLen > 0.05;
  const sprinting = moving && (k.has('ShiftLeft') || k.has('ShiftRight')) && inputLen > 0.25;
  const speed = sprinting ? 8.1 : 4.25;

  // 移动方向直接取相机此刻的真实朝向（水平投影），而不是另一个可能不同步的角度变量。
  camera.rotation.set(state.pitch, state.yaw, 0);
  camera.updateMatrixWorld();
  camera.getWorldDirection(tempV);
  let fwdX = tempV.x, fwdZ = tempV.z;
  const fwdLen = Math.hypot(fwdX, fwdZ) || 1;
  fwdX /= fwdLen; fwdZ /= fwdLen;
  const rightX = -fwdZ, rightZ = fwdX;
  let desX = (fwdX * forward + rightX * right) * speed;
  let desZ = (fwdZ * forward + rightZ * right) * speed;
  // 更跟手的移动响应：转向时速度方向尽快对齐相机朝向，减少惯性带来的侧滑感。
  const accel = 1 - Math.exp(-dt * (moving ? 18.0 : 14.0));
  state.vel.x += (desX - state.vel.x) * accel;
  state.vel.z += (desZ - state.vel.z) * accel;

  state.pos.x += state.vel.x * dt;
  state.pos.z += state.vel.z * dt;
  resolveObstacles(state.pos);
  const radius = Math.hypot(state.pos.x, state.pos.z);
  if (radius > WORLD_RADIUS) {
    const s = WORLD_RADIUS / radius;
    state.pos.x *= s; state.pos.z *= s;
    state.vel.multiplyScalar(0.2);
  }

  const ground = groundHeightAt(state.pos.x, state.pos.z);
  if (state.jumpRequested && state.onGround) {
    state.vy = 5.35; state.onGround = false;
  }
  state.jumpRequested = false;

  if (state.onGround) {
    state.pos.y += (ground - state.pos.y) * (1 - Math.exp(-dt * 16));
    if (ground - state.pos.y > 1.0) state.pos.y = ground;
  } else {
    state.vy -= 15.5 * dt;
    state.pos.y += state.vy * dt;
    if (state.pos.y <= ground) {
      state.pos.y = ground; state.vy = 0; state.onGround = true;
      world.addRipple(state.pos.x, state.pos.z, time, 1.15);
    }
  }

  const movingGround = moving && state.onGround;
  state.bobPhase += dt * (sprinting ? 11.2 : 8.2) * (movingGround ? Math.min(1, inputLen + 0.2) : 0);
  state.bobAmount += ((movingGround ? (sprinting ? 0.020 : 0.013) : 0) - state.bobAmount) * (1 - Math.exp(-dt * 7));

  // 走过的地方会留下一圈小小的星纹涟漪
  const moved = Math.hypot(state.vel.x, state.vel.z) * dt;
  if (state.onGround && moving) state.stepDist += moved;
  if (state.onGround && state.stepDist > 1.05) {
    state.stepDist = 0;
    const onWater = heightAt(state.pos.x, state.pos.z) < 0.05;
    world.addRipple(state.pos.x, state.pos.z, time, onWater ? 0.95 : 0.48);
  }
  // 足下星环：无论是否刚跨过一步，水面波纹中心始终跟随相机正下方。
  const footOnWater = state.onGround && heightAt(state.pos.x, state.pos.z) < 0.05;
  const footTarget = footOnWater ? (moving ? 1.0 : 0.42) : 0.0;
  state.footGlow += (footTarget - state.footGlow) * (1 - Math.exp(-dt * 5));
  if (world.setFoot) world.setFoot(state.pos.x, state.pos.z, state.footGlow);
}

function updateCamera(dt, time) {
  if (!state.started) {
    // 标题页：镜头只做极轻的呼吸，把整片星海留在画面里
    const baseY = groundHeightAt(START.x, START.z);
    camera.position.set(START.x + Math.sin(time * 0.07) * 0.25, baseY + 1.68 + Math.sin(time * 0.2) * 0.025, START.z);
    camera.rotation.set(START.pitch + Math.sin(time * 0.11) * 0.008, START.yaw + Math.sin(time * 0.075) * 0.018, 0);
    camera.fov += (58 - camera.fov) * (1 - Math.exp(-dt * 2));
    camera.updateProjectionMatrix();
    return;
  }
  const bob = Math.sin(state.bobPhase) * state.bobAmount;
  // 相机严格固定在身体正上方：去掉横向 sway 与侧倾 roll，避免视角与身体/脚步错位。
  camera.position.set(state.pos.x, state.pos.y + 1.68 + bob, state.pos.z);
  camera.rotation.set(state.pitch, state.yaw, 0);
  const sprinting = state.playing && state.onGround && (state.keys.has('ShiftLeft') || state.keys.has('ShiftRight')) && Math.hypot(state.vel.x, state.vel.z) > 5.0;
  const targetFov = sprinting ? 60.5 : 58;
  if (Math.abs(camera.fov - targetFov) > 0.01) {
    camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-dt * 3.5));
    camera.updateProjectionMatrix();
  }
}

function updateGameLogic(dt, time) {
  if (!state.started) return;
  const near = nearestDiscovery(state.pos.x, state.pos.z);
  state.nearBeacon = near.distance <= 5.6 ? near : null;
  updateInteractionUI(false);

  // 罗盘、位置与触屏状态按较低频率刷新
  if (time - state.lastHudUpdate > 0.055) {
    state.lastHudUpdate = time;
    if (!state.uiHidden) updateCompass();
    if (state.chartOpen) updateChartPlayer();
  }
  if (time - state.lastLocationCheck > 0.24) {
    state.lastLocationCheck = time;
    if (!state.uiHidden) updateLocation();
  }

  if (!state.playing) return;
  // 靠近风铃、萤梦树或花园时，会听见环境里自然长出来的钟琴声
  const p = state.pos;
  const dc = Math.hypot(p.x - world.centers.chimes.x, p.z - world.centers.chimes.z);
  if (dc < 11.5 && time - state.lastChimePlay > 0.85 + Math.random() * 0.85) {
    state.lastChimePlay = time;
    const pan = clamp((world.centers.chimes.x - p.x) / 14, -0.7, 0.7);
    audio.playChime(4 + Math.floor(Math.random() * 8), 0.25 + 0.08 * Math.random(), pan, 0, 0.88);
  }
  const dg = Math.hypot(p.x - world.centers.garden.x, p.z - world.centers.garden.z);
  if (dg < 8.2 && time - state.lastGardenPlay > 1.25 + Math.random() * 1.2) {
    state.lastGardenPlay = time;
    audio.playChime(5 + Math.floor(Math.random() * 7), 0.24 + 0.08 * Math.random(), clamp((world.centers.garden.x - p.x) / 10, -0.7, 0.7), 0, 0.9);
  }
  const dtTree = Math.hypot(p.x - world.centers.tree.x, p.z - world.centers.tree.z);
  if (dtTree < 15 && time - state.lastTreePlay > 3.4 + Math.random() * 2.5) {
    state.lastTreePlay = time;
    audio.playChime(Math.floor(Math.random() * 5), 0.20 + 0.06 * Math.random(), clamp((world.centers.tree.x - p.x) / 18, -0.7, 0.7), 0, 0.72);
  }
}

// ---------------------------------------------------------------------------
// 性能：只记录帧率供诊断，不在游玩途中动态改分辨率（避免高 DPI 合成器只重绘局部画布）。
// ---------------------------------------------------------------------------
function updatePerformance(rawDt) {
  if (!(rawDt > 0) || rawDt > 0.18) return;
  state.ftRing[state.ftIdx] = rawDt * 1000;
  state.ftIdx = (state.ftIdx + 1) % state.ftRing.length;
  state.ftCount = Math.min(state.ftCount + 1, state.ftRing.length);
  state.fpsAccum += rawDt; state.fpsFrames++;
  // 每 30 帧重算一次 p95 帧时（180 帧环形窗，约 1.5–3 秒）。
  if (state.fpsFrames % 30 === 0 && state.ftCount > 8) {
    const arr = Array.from(state.ftRing.subarray(0, state.ftCount)).sort((a, b) => a - b);
    state.ftP95 = arr[Math.min(arr.length - 1, Math.floor(arr.length * 0.95))];
  }
  if (state.fpsAccum >= 2.0) {
    state.fpsAvg = state.fpsFrames / state.fpsAccum;
    state.fpsAccum = 0; state.fpsFrames = 0;
  }

  // SCAR 式自适应分辨率控制器：轻量探针 → 只联动 scale/反射 RT → 小步修复。
  // 先探测显示器/无头环境的基线帧时，目标取 max(12.8ms, 基线×1.05) 且不超过 16.7ms：
  // 60Hz 环境不会被误判为“性能不足”而无限降档；144Hz/高刷环境仍按 78fps 目标工作。
  // 每 45 个渲染帧取一次均值，连续 2 个窗口超阈才下调 6%，连续 3 个窗口有余量才回调 4%。
  if (!state.scar || !state.started || state.paused) {
    state.scarFrames = 0; state.scarAccum = 0;
    return;
  }
  if (state.time < 1.2) return;
  if (!state.scarBaseline) {
    state.scarProbe.push(rawDt * 1000);
    if (state.scarProbe.length < 36) return;
    const sorted = state.scarProbe.slice().sort((a, b) => a - b);
    const baseline = sorted[Math.floor(sorted.length * 0.25)];
    state.scarBaseline = baseline;
    state.scarTargetMs = clamp(Math.max(12.8, baseline * 1.05), 12.8, 16.7);
    state.scarProbe = [];
    return;
  }
  if (state.scarCooldown > 0) { state.scarCooldown--; return; }
  state.scarFrames++;
  state.scarAccum += rawDt;
  if (state.scarFrames < 45) return;
  const avgMs = (state.scarAccum / state.scarFrames) * 1000;
  state.scarFrames = 0; state.scarAccum = 0;
  const targetMs = state.scarTargetMs;
  if (avgMs > targetMs * 1.08) {
    state.scarDown++; state.scarUp = 0;
    if (state.scarDown >= 2) {
      state.scarDown = 0;
      if (state.scale > 0.55) {
        state.pendingScale = state.scale * 0.94;
        state.scarSteps++;
        state.scarCooldown = 2;
      }
    }
  } else if (avgMs < targetMs * 0.72) {
    state.scarUp++; state.scarDown = 0;
    if (state.scarUp >= 3) {
      state.scarUp = 0;
      if (state.scale < 1.0) {
        state.pendingScale = state.scale * 1.04;
        state.scarSteps++;
        state.scarCooldown = 2;
      }
    }
  } else {
    state.scarDown = 0; state.scarUp = 0;
  }
}

// ---------------------------------------------------------------------------
// 渲染循环
// ---------------------------------------------------------------------------
let lastFrame = clockNow();
function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = (now - lastFrame) / 1000;
  lastFrame = now;
  const dt = clamp(rawDt, 0.0001, 0.05);
  state.time = (now - state.startTime) / 1000;
  // 分辨率缩放必须和本帧渲染一起完成：先改尺寸会清空画布，不能留到下一帧才重绘。
  if (state.pendingScale) {
    const nextScale = state.pendingScale;
    state.pendingScale = 0;
    applyScale(nextScale);
  }

  updatePlayer(dt, state.time);
  updateCamera(dt, state.time);
  camera.updateMatrixWorld();
  world.update(dt, state.time, camera, state.pos, state.started ? state.discovered : introDiscovered);
  updateGameLogic(dt, state.time);
  if (debugHudOn && state.time - state.lastDebugUpdate > 0.15) {
    state.lastDebugUpdate = state.time;
    updateDebugHud();
  }
  if (gradePass) gradePass.uniforms.uTime.value = state.time;
  // 每一帧都把默认帧缓冲的视口与裁剪状态恢复为整张画布，避免任何渲染通道留下局部区域。
  // setViewport 以 CSS 像素为单位（内部再乘 pixelRatio），不能用 canvas.width/height 物理像素。
  renderer.setRenderTarget(null);
  renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
  renderer.setScissorTest(false);
  composer.render(dt);
  updatePerformance(rawDt);
}

// ---------------------------------------------------------------------------
// 调试 / 自动化接口（不影响普通游玩）
// ---------------------------------------------------------------------------
function installDebugApi() {
  window.__NOCTILUCA__ = {
    getState() {
      return {
        ready: state.ready, started: state.started, playing: state.playing, locked: state.locked,
        paused: state.paused, chartOpen: state.chartOpen, finaleOpen: state.finaleOpen, uiHidden: state.uiHidden,
        pos: { x: state.pos.x, y: state.pos.y, z: state.pos.z }, yaw: state.yaw, pitch: state.pitch,
        discovered: [...state.discovered], count: state.discovered.size,
        nearBeacon: state.nearBeacon ? state.nearBeacon.discovery.id : null,
        location: state.locationId, fps: state.fpsAvg, dpr: state.dpr, scale: state.scale,
        effectiveDpr: state.dpr * state.scale, scar: state.scar, scarSteps: state.scarSteps,
        scarTargetMs: state.scarTargetMs, assets: assetInfo, touch: state.touchMode,
        audioStarted: !!(audio && audio.started), muted: !!(audio && audio.muted),
        perf: {
          fps: state.fpsAvg, p95: state.ftP95,
          scale: state.scale, scarSteps: state.scarSteps, scarTargetMs: state.scarTargetMs,
          reflMs: world && world.env && world.env.reflStats ? world.env.reflStats.ema : 0,
          reflRenders: world && world.env && world.env.reflStats ? world.env.reflStats.renders : 0,
          reflSkips: world && world.env && world.env.reflStats ? world.env.reflStats.skips : 0,
        },
        render: renderer ? { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles } : null,
      };
    },
    start: beginExperience,
    teleport(x, z, yaw = state.yaw, pitch = state.pitch) {
      state.pos.set(x, groundHeightAt(x, z), z); state.vel.set(0, 0, 0); state.vy = 0; state.onGround = true;
      state.yaw = yaw; state.pitch = pitch; state.locationId = '';
    },
    lookAt(tx, tz, pitch = state.pitch) {
      state.yaw = Math.atan2(-(tx - state.pos.x), -(tz - state.pos.z));
      state.pitch = pitch;
    },
    faceBeacon(id, dist = 4.2) {
      const d = DISCOVERIES.find((x) => x.id === id); if (!d) return false;
      const px = d.x, pz = d.z + dist;
      const yaw = Math.atan2(-(d.x - px), -(d.z - pz));
      this.teleport(px, pz, yaw, 0.0);
      return true;
    },
    discover(id) { return discover(id); },
    interact,
    openChart() { openChart(false); }, closeChart,
    showFinale() { state.finalePending = true; showFinale(); }, closeFinale,
    setUiHidden(hidden = true) { if (state.uiHidden !== hidden) togglePhotoMode(); },
    toggleMute,
    resetProgress() {
      state.discovered.clear(); introDiscovered.clear(); introDiscovered.add('awaken');
      saveProgress(); updateCountUI(false); if (state.chartOpen) buildChart();
    },
    ripple() { world.addRipple(state.pos.x, state.pos.z, state.time, 1.1); },
    setScale(scale) { applyScale(Number(scale)); return state.scale; },
    setAutoScale(on = true) {
      state.scar = !!on; state.scarFrames = 0; state.scarAccum = 0;
      state.scarBaseline = 0; state.scarProbe = []; state.scarDown = 0; state.scarUp = 0;
      return state.scar;
    },
    setBloom(strength, radius, threshold) {
      if (typeof strength === 'number') bloomPass.strength = strength;
      if (typeof radius === 'number') bloomPass.radius = radius;
      if (typeof threshold === 'number') bloomPass.threshold = threshold;
    },
    setDpr(dpr) { state.dpr = dpr; applySize(); },
    world, renderer, composer, camera, audio, state,
  };
}

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------
async function boot() {
  if (!(await initScene())) return;
  installDebugApi();
  bindEvents();
  buildCompass();
  applySize();
  updateCountUI(false);
  resetPlayer(false);
  updateCamera(0, 0);
  camera.updateMatrixWorld();
  world.update(0.016, 0, camera, state.pos, introDiscovered);
  composer.render(0.016);
  state.ready = true;
  state.lastHudUpdate = 0;
  // 第一帧已经安静地渲染好，现在让标题页浮上来
  setTimeout(() => {
    dom.loading.classList.add('done');
    showOverlay(dom.intro);
    setTimeout(() => dom.loading.classList.add('hidden'), 1200);
  }, 420);
  requestAnimationFrame(frame);
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', () => setTimeout(boot, 40));
} else {
  setTimeout(boot, 40);
}
