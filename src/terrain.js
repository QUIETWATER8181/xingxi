// 星汐 · 世界地理：所有地形高度都来自这一份可复现的解析函数。
// 这样渲染、行走碰撞、光路与地标摆放共享同一片大地，不需要任何外部模型。

export const WATER_Y = 0;
export const WORLD_RADIUS = 86;
export const TERRAIN_SIZE = 190;
export const TERRAIN_SEGMENTS = 236;

export const ISLANDS = [
  { id: 'awaken',      name: '初醒之岸', x: 0,     z: 15,    r: 11.6, h: 2.10, seed: 1.3 },
  { id: 'heart',       name: '月汀',     x: 0,     z: -13,   r: 6.4,  h: 1.25, seed: 2.7 },
  { id: 'tree',        name: '萤梦岛',   x: -27.5, z: -24.2, r: 13.8, h: 4.50, seed: 4.2 },
  { id: 'chime',       name: '风铃岛',   x: 27.8,  z: -14.2, r: 11.8, h: 2.80, seed: 5.4 },
  { id: 'observatory', name: '眠星岛',   x: 0,     z: -52,   r: 15.8, h: 3.80, seed: 6.8 },
  { id: 'garden',      name: '回声岛',   x: 37,    z: -50,   r: 10.4, h: 3.20, seed: 8.1 },
  // 装饰性的碎星小屿：不为任务服务，只为让目光有地方停靠。
  { id: 'shoal-w',     name: '碎星滩',   x: -14,   z: 1,     r: 3.8,  h: 1.00, seed: 9.1,  decorative: true },
  { id: 'shoal-e',     name: '眠鸥屿',   x: 13.5,  z: -3.5,  r: 4.1,  h: 1.15, seed: 10.3, decorative: true },
  { id: 'shoal-nw',    name: '云栖屿',   x: -18,   z: -43,   r: 5.4,  h: 1.75, seed: 11.7, decorative: true },
  { id: 'shoal-ne',    name: '听潮屿',   x: 18.5,  z: -34,   r: 4.9,  h: 1.55, seed: 12.9, decorative: true },
  { id: 'shoal-far',   name: '远星屿',   x: -45,   z: -8,    r: 6.8,  h: 2.10, seed: 14.2, decorative: true },
  { id: 'shoal-far2',  name: '晓梦屿',   x: 53,    z: -29,   r: 6.2,  h: 1.90, seed: 15.6, decorative: true },
  { id: 'shoal-s',     name: '归帆屿',   x: -31,   z: 30,    r: 5.8,  h: 1.65, seed: 17.4, decorative: true },
  { id: 'shoal-se',    name: '星屑屿',   x: 33,    z: 22,    r: 6.0,  h: 1.80, seed: 19.2, decorative: true },
];

// 星径：一条主脉从初醒之岸出发，在月汀分成四路，最终又回到眠星仪。
export const PATH_CTRLS = [
  [[0, 14.4], [1.2, 11.4], [0.4, 7.2], [-1.3, 2.2], [0.5, -4.5], [0, -9.2], [0, -13]],
  [[0, -13], [-6.5, -14.8], [-14, -17.8], [-19.5, -21.6], [-23.5, -23.3]],
  [[0, -13], [6.2, -11.7], [12.5, -10.6], [18.3, -11.7], [23.2, -13.5]],
  [[0, -13], [1.8, -19.5], [-3.1, -27.5], [1.5, -35.5], [-1.1, -41], [0, -45.5]],
  [[0, -45.5], [7.2, -46.6], [15.5, -48.2], [23.5, -48.7], [28, -49.7], [31.6, -50]],
];

// 五处可以“聆听”的星迹。它们既是叙事节点，也是罗盘与星图上的方向。
export const DISCOVERIES = [
  {
    id: 'awaken', index: 1, name: '初醒之岸', en: 'SHORE OF AWAKENING',
    x: 0, z: 10.2, color: 0xffdf9e,
    poem: '潮水退去时，把一整片银河留在了这里。',
    hint: '你醒来的地方。',
  },
  {
    id: 'tree', index: 2, name: '萤梦树', en: 'THE LUMEN TREE',
    x: -23.5, z: -23.3, color: 0x84e8ff,
    poem: '每一片落叶，都是还没来得及说出口的愿望。',
    hint: '沿星径向左，去找一棵会发光的树。',
  },
  {
    id: 'chime', index: 3, name: '风铃原', en: 'THE CHIME SHORE',
    x: 23.2, z: -13.5, color: 0xffb2da,
    poem: '风经过的时候，星子们替它记住了旋律。',
    hint: '沿星径向右，听一听风的方向。',
  },
  {
    id: 'observatory', index: 4, name: '眠星仪', en: 'THE DREAMING ORRERY',
    x: 0, z: -45.5, color: 0xa9c4ff,
    poem: '把目光交给旋转的星环，时间会在这里慢下来。',
    hint: '穿过湖心，一直走向月亮沉没的地方。',
  },
  {
    id: 'garden', index: 5, name: '回声花园', en: 'THE ECHO GARDEN',
    x: 31.6, z: -50, color: 0xffd0a0,
    poem: '你轻声念出的名字，会被花朵悄悄开一遍。',
    hint: '眠星仪的东侧，还藏着一座不在地图上的花园。',
  },
];

// 可行走的石台，顶面比地形高 0.24m；用于脚底高度修正。
export const PLATFORMS = [
  { x: 0, z: 14.4, r: 3.55, base: 2.10, color: 0xffdfa6 },
  { x: 0, z: -13, r: 3.35, base: 1.25, color: 0xa6d9ff },
  { x: -27.5, z: -24.2, r: 3.8, base: 4.50, color: 0x8be8ff },
  { x: 27.8, z: -14.2, r: 3.65, base: 2.80, color: 0xffb4df },
  { x: 0, z: -52, r: 6.2, base: 3.80, color: 0xb4c6ff },
  { x: 37, z: -50, r: 4.8, base: 3.20, color: 0xffd0a2 },
];

export const START = { x: 0, z: 21.5, yaw: 0, pitch: 0.08 };

export function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
export function lerp(a, b, t) { return a + (b - a) * t; }
export function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
export function smootherstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- 2D value noise / fbm（用于地形与散布） ---------------------------------
function hash2(ix, iz, seed = 0) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

export function valueNoise2(x, z, seed = 0) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

export function fbm2(x, z, octaves = 4, seed = 0) {
  let sum = 0, amp = 0.5, norm = 0, f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2(x * f, z * f, seed + i * 17.3);
    norm += amp; amp *= 0.5; f *= 2.03;
  }
  return sum / norm;
}

// ---- 岛屿地形 ---------------------------------------------------------------
const BASE_DEPTH = -1.7;

export function heightAt(x, z) {
  let h = BASE_DEPTH + (fbm2(x * 0.06, z * 0.06, 3, 5) - 0.5) * 0.32;

  for (let i = 0; i < ISLANDS.length; i++) {
    const is = ISLANDS[i];
    const dx = x - is.x, dz = z - is.z;
    const limit = is.r * 1.24;
    if (dx * dx + dz * dz > limit * limit) continue;

    const ang = Math.atan2(dz, dx);
    const warp = 1
      + 0.11 * Math.sin(ang * 3 + is.seed * 1.7)
      + 0.065 * Math.sin(ang * 5 + is.seed * 2.3)
      + 0.035 * Math.sin(ang * 8 + is.seed * 4.1);
    const d = Math.hypot(dx, dz) / (is.r * warp);
    if (d >= 1.06) continue;

    // 岛心是一小块平坦的高台，边缘再自然地向水面倾斜。
    const plateau = 1 - smootherstep(0.43, 1.04, d);
    let contribution = (is.h - BASE_DEPTH) * plateau;

    // 只在坡面上加入起伏，岛心留给地标与石台。
    const slopeMask = smoothstep(0.40, 0.72, d) * (1 - smoothstep(0.93, 1.06, d));
    const rough = fbm2(x * 0.19 + is.seed * 4.1, z * 0.19 - is.seed * 2.7, 4, Math.floor(is.seed * 100)) - 0.5;
    contribution += rough * 1.25 * slopeMask;
    contribution += (valueNoise2(x * 0.75, z * 0.75, is.seed * 9) - 0.5) * 0.16 * slopeMask;

    h = Math.max(h, BASE_DEPTH + contribution);
  }
  return h;
}

export function groundHeightAt(x, z) {
  let g = Math.max(heightAt(x, z), WATER_Y);
  for (let i = 0; i < PLATFORMS.length; i++) {
    const p = PLATFORMS[i];
    const dx = x - p.x, dz = z - p.z;
    if (dx * dx + dz * dz < p.r * p.r) g = Math.max(g, p.base + 0.24);
  }
  return g;
}

export function islandAt(x, z) {
  let best = null, bestScore = 0;
  for (const is of ISLANDS) {
    const dx = x - is.x, dz = z - is.z;
    const d = Math.hypot(dx, dz) / is.r;
    if (d < 1.05) {
      const score = 1 - d;
      if (score > bestScore) { bestScore = score; best = is; }
    }
  }
  return best;
}

export function nearestDiscovery(x, z) {
  let best = null, bestD = Infinity;
  for (const d of DISCOVERIES) {
    const dist = Math.hypot(x - d.x, z - d.z);
    if (dist < bestD) { bestD = dist; best = d; }
  }
  return { discovery: best, distance: bestD };
}

export function pathDistanceSq(x, z, samples) {
  let best = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const dx = x - s.x, dz = z - s.z;
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return best;
}
