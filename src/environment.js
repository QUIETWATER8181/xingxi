// 星汐 · 天空、星海、地形、光路、水晶、星草、星鳐与流星。
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import {
  ISLANDS, PLATFORMS, DISCOVERIES, PATH_CTRLS, TERRAIN_SIZE, TERRAIN_SEGMENTS, START,
  heightAt, fbm2, valueNoise2, smoothstep, clamp, lerp, mulberry32, pathDistanceSq,
} from './terrain.js';
import {
  getGlowTexture, makeCloudTexture, makeStreakTexture, makeGalaxyTexture, makeWaterfallTexture,
  createGlowSprite, hdrColor, createCrystalMaterial, createGrass, createDustPoints, makeTube,
} from './props.js';

export const MOON_POS = new THREE.Vector3(-24, 48, -170);

function basicHDR(hex, mult = 1, opts = {}) {
  return new THREE.MeshBasicMaterial({ color: hdrColor(hex, mult), ...opts });
}

// ---------------------------------------------------------------------------
// GLSL 共用噪声（全部为连续函数，避免 pow 负数这类未定义行为）
// ---------------------------------------------------------------------------
const GLSL_NOISE2 = /* glsl */`
  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.56);
    return fract(p.x * p.y);
  }
  float noise2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
               mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm2g(vec2 p) {
    float a = 0.5, s = 0.0;
    for (int i = 0; i < 4; i++) {
      s += a * noise2(p);
      p = p * 2.03 + vec2(11.3, 7.1);
      a *= 0.5;
    }
    return s;
  }
`;
const GLSL_NOISE3 = /* glsl */`
  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float noise3(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i);
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
               mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
  }
  float fbm3g(vec3 p) {
    float a = 0.5, s = 0.0;
    for (int i = 0; i < 4; i++) {
      s += a * noise3(p);
      p = p * 2.03 + vec3(11.3, 7.1, 3.7);
      a *= 0.5;
    }
    return s;
  }
`;

// ---------------------------------------------------------------------------
// 天穹
// ---------------------------------------------------------------------------
function createSkyDome() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uTime;
      varying vec3 vDir;
      ${GLSL_NOISE3}
      void main() {
        vec3 dir = normalize(vDir);
        float y = dir.y;
        float horizon = pow(1.0 - clamp(y, 0.0, 1.0), 3.0);
        vec3 zenith = vec3(0.003, 0.006, 0.026);
        vec3 mid = vec3(0.012, 0.022, 0.085);
        vec3 horizonCol = vec3(0.075, 0.050, 0.190);
        vec3 col = mix(zenith, mid, smoothstep(0.0, 0.55, y));
        col = mix(col, horizonCol, pow(1.0 - clamp(y, 0.0, 1.0), 5.0) * 0.9);
        // 水面一直延伸到很远；地平线下也保留一层柔和的暮色，避免水面尽头出现一条暗缝。
        vec3 belowCol = horizonCol * 0.82 + vec3(0.020, 0.015, 0.045);
        col = mix(col, belowCol, 1.0 - smoothstep(-0.28, 0.0, y));

        // 斜跨夜空的银河带
        vec3 galaxyN = normalize(vec3(0.78, 0.50, 0.20));
        float gd = dot(dir, galaxyN) * 2.5;
        float band = exp(-gd * gd);
        vec3 q = dir * 2.45 + vec3(0.0, uTime * 0.0025, 0.0);
        float n1 = fbm3g(q + vec3(1.2, 0.4, 3.1));
        float n2 = fbm3g(q * 2.05 + vec3(4.3, 1.7, 0.8));
        float n3 = fbm3g(dir * 4.8 + vec3(-2.0, 0.5, 1.4));
        float cloud = smoothstep(0.43, 0.76, n1 * 0.72 + n2 * 0.28);

        vec3 nebA = vec3(0.025, 0.25, 0.56);
        vec3 nebB = vec3(0.42, 0.09, 0.62);
        vec3 nebC = vec3(0.86, 0.17, 0.45);
        vec3 neb = mix(nebA, nebB, smoothstep(0.34, 0.68, n2));
        neb = mix(neb, nebC, smoothstep(0.60, 0.82, n3) * 0.42);
        col += neb * cloud * 0.84;
        float cloud2 = smoothstep(0.50, 0.82, n2 * 0.55 + n3 * 0.45);
        col += mix(nebC, nebA, n1) * cloud2 * 0.20;

        // 银河的尘埃与柔光
        col += vec3(0.40, 0.32, 0.70) * band * (0.18 + 0.50 * cloud) * 0.58;
        float dust = smoothstep(0.53, 0.73, n3) * band;
        col = mix(col, col * vec3(0.46, 0.40, 0.68), dust * 0.55);

        // 地平线附近的极淡紫色辉光
        col += vec3(0.12, 0.075, 0.28) * pow(1.0 - clamp(y, 0.0, 1.0), 9.0) * 0.95;

        // 抖动，避免暗部出现色带
        col += (hash31(vec3(gl_FragCoord.xy, floor(uTime * 18.0))) - 0.5) * 0.004;
        gl_FragColor = vec4(max(col, 0.0), 1.0);
      }
    `,
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(900, 64, 48), mat);
  mesh.renderOrder = -100;
  mesh.frustumCulled = false;
  return mesh;
}

function createStars() {
  const count = 6200;
  const rng = mulberry32(8842);
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const phase = new Float32Array(count);
  const palette = [0xd7e7ff, 0xa7c4ff, 0xf4ecff, 0xffe0b8, 0xffb7e4, 0x9fe7ff, 0xffffff];
  const tmp = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const y = rng() * 1.12 - 0.07;
    const a = rng() * Math.PI * 2;
    const rr = Math.sqrt(Math.max(0, 1 - y * y));
    pos[i * 3] = Math.cos(a) * rr * 850;
    pos[i * 3 + 1] = y * 850;
    pos[i * 3 + 2] = Math.sin(a) * rr * 850;
    tmp.setHex(palette[Math.floor(rng() * palette.length)]);
    const bright = 0.85 + Math.pow(rng(), 2.2) * 3.1;
    col[i * 3] = tmp.r * bright; col[i * 3 + 1] = tmp.g * bright; col[i * 3 + 2] = tmp.b * bright;
    const roll = rng();
    size[i] = roll > 0.995 ? 7.0 + rng() * 3.0 : roll > 0.90 ? 2.6 + rng() * 1.9 : 1.0 + rng() * 1.6;
    phase[i] = rng() * 50;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uDpr: { value: 1 } },
    vertexShader: /* glsl */`
      uniform float uTime;
      uniform float uDpr;
      attribute float aSize;
      attribute float aPhase;
      attribute vec3 aColor;
      varying vec3 vColor;
      varying float vTw;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float tw = 0.72 + 0.28 * sin(uTime * (0.55 + fract(aPhase) * 1.7) + aPhase * 8.0);
        gl_PointSize = max(1.0, aSize * uDpr * (0.82 + 0.18 * tw));
        vColor = aColor;
        vTw = tw;
      }
    `,
    fragmentShader: /* glsl */`
      varying vec3 vColor;
      varying float vTw;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 16.0);
        float halo = exp(-r2 * 3.5) * 0.22;
        vec3 col = vColor * (core * 1.8 + halo);
        float alpha = (core + halo) * vTw;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(g, mat);
  points.frustumCulled = false;
  points.renderOrder = -90;
  return { points, material: mat };
}

// ---------------------------------------------------------------------------
// 带环巨月
// ---------------------------------------------------------------------------
function createMoon() {
  const group = new THREE.Group();
  group.position.copy(MOON_POS);

  const moonMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec3 vN;
      varying vec3 vP;
      varying vec3 vLocal;
      void main() {
        vLocal = normalize(position);
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vP = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vP;
      varying vec3 vLocal;
      ${GLSL_NOISE3}
      void main() {
        vec3 n = normalize(vN);
        vec3 lp = normalize(vLocal);
        float n1 = fbm3g(lp * 2.4 + vec3(1.3, 0.2, 4.1));
        float n2 = fbm3g(lp * 6.8 + vec3(3.1, 2.2, 0.5));
        float maria = smoothstep(0.45, 0.62, n1 * 0.7 + n2 * 0.3);
        float craters = smoothstep(0.57, 0.75, fbm3g(lp * 13.0 + vec3(1.7, 0.3, 6.2)));
        vec3 base = mix(vec3(0.62, 0.70, 1.00), vec3(0.21, 0.25, 0.58), maria);
        base = mix(base, vec3(0.43, 0.49, 0.86), craters * 0.32);
        vec3 L = normalize(vec3(0.52, 0.42, 0.72));
        float wrap = clamp(dot(n, L) * 0.55 + 0.55, 0.0, 1.0);
        float diff = pow(wrap, 1.35);
        vec3 col = base * (0.11 + 0.96 * diff);
        vec3 V = normalize(cameraPosition - vP);
        float fres = pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 2.4);
        col += vec3(0.34, 0.50, 1.0) * fres * 0.88;
        col += vec3(0.12, 0.14, 0.38) * 0.11;
        // 月面上流动的极淡光晕
        col += vec3(0.15, 0.20, 0.55) * pow(max(0.0, sin(lp.y * 9.0 + uTime * 0.06 + n1 * 4.0)), 6.0) * 0.06;
        gl_FragColor = vec4(col * 1.38, 1.0);
      }
    `,
  });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(23.5, 96, 64), moonMat);
  group.add(moon);

  const halo1 = createGlowSprite(0x5878ff, 154, 0.50, group);
  halo1.material.depthTest = true;
  const halo2 = createGlowSprite(0xb078ff, 68, 0.28, group);
  halo2.material.depthTest = true;

  // 月环
  const ringVert = /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;
  const ringFrag = /* glsl */`
    uniform vec3 uColorA;
    uniform vec3 uColorB;
    uniform float uTime;
    uniform float uInner;
    uniform float uOpacity;
    varying vec2 vUv;
    ${GLSL_NOISE2}
    void main() {
      vec2 p = vUv * 2.0 - 1.0;
      float r = length(p);
      float t = (r - uInner) / (1.0 - uInner);
      float ang = atan(p.y, p.x);
      float bands = 0.5 + 0.5 * sin(t * 116.0 + sin(ang * 3.0 + uTime * 0.05) * 1.5);
      float broad = 0.5 + 0.5 * sin(t * 29.0 + 1.2);
      float gaps = smoothstep(0.04, 0.22, abs(sin(t * 19.0 + 0.8)));
      float fine = smoothstep(0.55, 0.9, fbm2g(vec2(t * 88.0, ang * 2.0)));
      float edge = smoothstep(0.0, 0.075, t) * (1.0 - smoothstep(0.92, 1.0, t));
      float a = edge * (0.20 + 0.38 * broad + 0.22 * bands) * (0.7 + 0.3 * gaps);
      vec3 col = mix(uColorA, uColorB, broad);
      col += vec3(0.85, 0.72, 0.55) * fine * 0.22;
      col *= 0.85 + broad * 0.6;
      gl_FragColor = vec4(col * a * uOpacity * 1.85, a * uOpacity * 1.25);
    }
  `;
  const ringGroup = new THREE.Group();
  ringGroup.rotation.set(1.13, 0.14, -0.33);
  ringGroup.scale.setScalar(1.09);
  group.add(ringGroup);
  const ringDefs = [
    { inner: 29 / 50, outer: 50, op: 1.0, a: 0x5b7cff, b: 0xffa5e5 },
    { inner: 52 / 55, outer: 55, op: 0.72, a: 0x8aa7ff, b: 0xffd9aa },
    { inner: 25 / 28, outer: 28, op: 0.48, a: 0x4c6ee8, b: 0xb88cff },
  ];
  for (const def of ringDefs) {
    const rm = new THREE.ShaderMaterial({
      uniforms: {
        uColorA: { value: new THREE.Color(def.a) }, uColorB: { value: new THREE.Color(def.b) },
        uTime: { value: 0 }, uInner: { value: def.inner }, uOpacity: { value: def.op },
      },
      vertexShader: ringVert, fragmentShader: ringFrag,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(def.outer * 0.985, def.outer, 200, 4), rm);
    ring.renderOrder = 4;
    ringGroup.add(ring);
  }

  return { group, moonMat, ringMats: ringGroup.children.map((c) => c.material), halo1, halo2 };
}

// ---------------------------------------------------------------------------
// 极光帘幕
// ---------------------------------------------------------------------------
function createAurora() {
  const group = new THREE.Group();
  const defs = [
    { deg: -108, w: 190, h: 76, y: 58, a: 0x42e2d4, b: 0x7c58ff, seed: 1.2, op: 0.66 },
    { deg: -66, w: 175, h: 86, y: 64, a: 0x56e7cb, b: 0xb35aff, seed: 2.7, op: 0.70 },
    { deg: -88, w: 190, h: 88, y: 60, a: 0x4ae9c4, b: 0x8f63ff, seed: 12.4, op: 0.60 },
    { deg: -30, w: 165, h: 78, y: 58, a: 0x61b9ff, b: 0xff6fdc, seed: 3.9, op: 0.58 },
    { deg: 4, w: 190, h: 82, y: 64, a: 0x54e4d2, b: 0x9160ff, seed: 5.2, op: 0.62 },
    { deg: 38, w: 175, h: 76, y: 58, a: 0x57d7ef, b: 0xff74cd, seed: 6.6, op: 0.56 },
    { deg: 56, w: 180, h: 84, y: 60, a: 0x56d8ff, b: 0xff76d2, seed: 13.7, op: 0.56 },
    { deg: 76, w: 170, h: 82, y: 62, a: 0x47dcdc, b: 0x8a66ff, seed: 7.4, op: 0.64 },
    { deg: 118, w: 180, h: 72, y: 56, a: 0x4ed7e0, b: 0xb166ff, seed: 8.9, op: 0.55 },
    { deg: 162, w: 180, h: 72, y: 56, a: 0x51cfe6, b: 0xff7fd4, seed: 10.3, op: 0.52 },
  ];
  const matList = [];
  for (const d of defs) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 }, uSeed: { value: d.seed }, uOpacity: { value: d.op },
        uColorA: { value: new THREE.Color(d.a) }, uColorB: { value: new THREE.Color(d.b) },
      },
      vertexShader: /* glsl */`
        uniform float uTime;
        uniform float uSeed;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 p = position;
          p.z += sin(p.x * 0.075 + uTime * 0.055 + uSeed * 3.0) * 8.0 * uv.y;
          p.x += sin(p.y * 0.06 + uTime * 0.04 + uSeed) * 4.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        uniform float uTime;
        uniform float uSeed;
        uniform float uOpacity;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec2 vUv;
        ${GLSL_NOISE2}
        void main() {
          float t = uTime * 0.045;
          float x = vUv.x * 4.6 + uSeed * 13.0;
          float n = fbm2g(vec2(x * 1.05 + t, t * 1.45 + uSeed));
          float ribbons = 0.5 + 0.5 * sin(x * 6.4 + sin(x * 2.3 + t * 2.0) * 2.2
                          + fbm2g(vec2(x * 2.7, t + uSeed)) * 4.6);
          float rays = 0.5 + 0.5 * sin(x * 36.0 + n * 9.0 + t * 4.0);
          float v = vUv.y;
          float vertical = smoothstep(0.0, 0.16, v) * pow(clamp(1.0 - v, 0.0, 1.0), 1.55);
          float body = smoothstep(0.34, 0.66, n + ribbons * 0.13);
          float edgeX = smoothstep(0.0, 0.2, vUv.x) * (1.0 - smoothstep(0.8, 1.0, vUv.x));
          float a = body * vertical * (0.30 + 0.5 * ribbons) * (0.52 + 0.48 * rays) * edgeX;
          vec3 col = mix(uColorA, uColorB, smoothstep(0.12, 0.86, v + n * 0.26));
          col += vec3(0.25, 0.20, 0.42) * pow(ribbons, 5.0) * 0.25;
          gl_FragColor = vec4(col * a * uOpacity * 2.85, a * uOpacity * 1.0);
        }
      `,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(d.w, d.h, 32, 8), mat);
    const a = THREE.MathUtils.degToRad(d.deg);
    mesh.position.set(Math.sin(a) * 235, d.y - 5, -Math.cos(a) * 235);
    mesh.lookAt(0, d.y * 0.45, 0);
    mesh.renderOrder = -45;
    mesh.frustumCulled = false;
    group.add(mesh);
    matList.push(mat);
  }
  return { group, materials: matList };
}

// ---------------------------------------------------------------------------
// 地平线云层
// ---------------------------------------------------------------------------
function createClouds() {
  const group = new THREE.Group();
  const textures = [1, 2, 3, 4].map((s) => makeCloudTexture(s));
  const defs = [
    { deg: -154, y: 15, R: 180, sx: 115, sy: 32, c: 0x6b66b8, op: 0.24, s: 0.0018, t: 0 },
    { deg: -112, y: 10, R: 168, sx: 96, sy: 25, c: 0x4d6cbd, op: 0.22, s: 0.0022, t: 1 },
    { deg: -76, y: 21, R: 190, sx: 128, sy: 38, c: 0x7a60b6, op: 0.20, s: 0.0014, t: 2 },
    { deg: -43, y: 12, R: 176, sx: 104, sy: 27, c: 0x4968b3, op: 0.18, s: 0.002, t: 3 },
    { deg: 35, y: 13, R: 178, sx: 118, sy: 30, c: 0x655ab4, op: 0.20, s: 0.0017, t: 1 },
    { deg: 72, y: 20, R: 188, sx: 132, sy: 36, c: 0x4e70bc, op: 0.18, s: 0.0021, t: 0 },
    { deg: 108, y: 9, R: 170, sx: 100, sy: 24, c: 0x7962b8, op: 0.20, s: 0.0019, t: 2 },
    { deg: 146, y: 18, R: 185, sx: 122, sy: 33, c: 0x4c6bb5, op: 0.21, s: 0.0015, t: 3 },
    { deg: 180, y: 11, R: 170, sx: 95, sy: 26, c: 0x7260b7, op: 0.19, s: 0.0023, t: 0 },
    { deg: -178, y: 28, R: 195, sx: 130, sy: 38, c: 0x4d6bb9, op: 0.14, s: 0.0012, t: 2 },
    { deg: -20, y: 29, R: 196, sx: 112, sy: 34, c: 0x7c61b7, op: 0.13, s: 0.0013, t: 1 },
    { deg: 58, y: 35, R: 200, sx: 124, sy: 32, c: 0x5169b4, op: 0.11, s: 0.001, t: 3 },
  ];
  const clouds = [];
  for (const d of defs) {
    const mat = new THREE.SpriteMaterial({
      map: textures[d.t], color: new THREE.Color(d.c), transparent: true, opacity: d.op,
      depthWrite: false, blending: THREE.NormalBlending, toneMapped: false, fog: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(d.sx, d.sy, 1);
    const a = THREE.MathUtils.degToRad(d.deg);
    sp.position.set(Math.sin(a) * d.R, d.y, -Math.cos(a) * d.R);
    sp.material.rotation = (d.deg % 11) * 0.013;
    group.add(sp);
    clouds.push({ sprite: sp, angle: a, R: d.R, y: d.y, speed: d.s, baseOpacity: d.op, phase: d.deg * 0.17 });
  }
  return { group, clouds };
}

// ---------------------------------------------------------------------------
// 地形与供水面着色器使用的高度图
// ---------------------------------------------------------------------------
function createTerrain(scene) {
  const size = TERRAIN_SIZE, seg = TERRAIN_SEGMENTS;
  const n = seg + 1, count = n * n;
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
  const idx = new Uint32Array(seg * seg * 6);
  const C = {
    deep: new THREE.Color(0x040d22), shore: new THREE.Color(0x15365b),
    sand: new THREE.Color(0x7771a8), mossA: new THREE.Color(0x293a76),
    mossB: new THREE.Color(0x464485), top: new THREE.Color(0x7166ad),
    teal: new THREE.Color(0x226b84), pink: new THREE.Color(0x85569c),
  };
  const c = new THREE.Color();
  for (let iz = 0; iz < n; iz++) {
    const z = -size / 2 + (iz / seg) * size;
    for (let ix = 0; ix < n; ix++) {
      const x = -size / 2 + (ix / seg) * size;
      const h = heightAt(x, z);
      const k = iz * n + ix;
      pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;

      const nz = fbm2(x * 0.12 + 5, z * 0.12 - 3, 3, 71);
      const nv = valueNoise2(x * 0.65, z * 0.65, 13);
      if (h < -0.06) {
        c.copy(C.deep).lerp(C.shore, smoothstep(-1.6, -0.06, h));
      } else {
        c.copy(C.shore).lerp(C.mossA, smoothstep(-0.04, 0.5, h));
        c.lerp(C.mossB, smoothstep(0.8, 2.2, h) * 0.72);
        c.lerp(C.top, smoothstep(2.4, 4.8, h) * 0.70);
        if (nz > 0.53) c.lerp(C.teal, clamp((nz - 0.53) * 2.9, 0, 0.58));
        else if (nz < 0.40) c.lerp(C.pink, clamp((0.40 - nz) * 2.9, 0, 0.50));
        c.lerp(C.sand, (1 - smoothstep(0.06, 0.38, h)) * 0.55);
      }
      c.multiplyScalar(0.80 + 0.42 * nv);
      col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
    }
  }
  let p = 0;
  for (let iz = 0; iz < seg; iz++) {
    for (let ix = 0; ix < seg; ix++) {
      const a = iz * n + ix, b = a + 1, d = a + n, e = d + 1;
      idx[p++] = a; idx[p++] = d; idx[p++] = b;
      idx[p++] = b; idx[p++] = d; idx[p++] = e;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.80, metalness: 0.06,
    emissive: new THREE.Color(0x0b1330), emissiveIntensity: 0.55,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vTerrainPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
        varying vec3 vTerrainPos;
        float tHash(vec2 p) { p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.56); return fract(p.x * p.y); }
        float tNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x),
                     mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
      `)
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
        vec2 tfw = fwidth(vTerrainPos.xz);
        float tPx = max(tfw.x, tfw.y);
        float tDetail = 1.0 - smoothstep(0.035, 0.12, tPx);
        float tHi = mix(0.5, tNoise(vTerrainPos.xz * 5.2), tDetail);
        float tN = tNoise(vTerrainPos.xz * 1.6) * 0.62 + tHi * 0.38;
        float tMoss = smoothstep(0.44, 0.72, tN);
        diffuseColor.rgb *= 0.86 + 0.26 * tMoss;
        diffuseColor.rgb += vec3(0.010, 0.024, 0.036) * smoothstep(0.58, 0.82, tN);
        totalEmissiveRadiance += diffuseColor.rgb * 0.20;
        vec2 tCell = floor(vTerrainPos.xz * 6.0);
        float tSporeFade = 1.0 - smoothstep(0.05, 0.16, tPx);
        float tSpore = smoothstep(0.982, 1.0, tHash(tCell + floor(vTerrainPos.xz * 1.3))) * tSporeFade;
        float tFade = 1.0 - smoothstep(24.0, 58.0, length(vTerrainPos.xz - cameraPosition.xz));
        totalEmissiveRadiance += vec3(0.20, 0.52, 0.88) * tSpore * (0.35 + 0.65 * tFade) * 0.95;
      `);
  };
  mat.customProgramCacheKey = () => 'noctiluca-terrain-v2';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);

  // 供镜海采样岸线的高度图
  const HN = 256;
  const data = new Uint8Array(HN * HN * 4);
  for (let iz = 0; iz < HN; iz++) {
    for (let ix = 0; ix < HN; ix++) {
      const x = (ix / (HN - 1) - 0.5) * size;
      const z = (iz / (HN - 1) - 0.5) * size;
      const h = heightAt(x, z);
      const v = clamp((h + 2.5) / 9.0, 0, 1);
      const i = (iz * HN + ix) * 4;
      data[i] = Math.round(v * 255); data[i + 1] = data[i]; data[i + 2] = data[i]; data[i + 3] = 255;
    }
  }
  const heightTexture = new THREE.DataTexture(data, HN, HN, THREE.RGBAFormat, THREE.UnsignedByteType);
  heightTexture.minFilter = THREE.LinearFilter;
  heightTexture.magFilter = THREE.LinearFilter;
  heightTexture.wrapS = heightTexture.wrapT = THREE.ClampToEdgeWrapping;
  heightTexture.needsUpdate = true;
  return { mesh, material: mat, heightTexture };
}

// ---------------------------------------------------------------------------
// 镜海：Reflector 负责真实倒影，水面着色器负责波光、岸线荧光与脚步涟漪。
// ---------------------------------------------------------------------------
function createWater(scene, renderer, heightTexture) {
  const ripples = [];
  for (let i = 0; i < 6; i++) ripples.push(new THREE.Vector4(0, 0, -100, 0));
  // 反射消融/步长开关：?refl=0 完全关闭反射；?reflrate=N 为更新步长（默认每 2 帧一次）。
  const qRef = new URLSearchParams(window.location.search);
  const REFL_OFF = qRef.get('refl') === '0';
  const REFL_RATE = Math.max(1, Math.round(Number(qRef.get('reflrate')) || 2));

  const waterShader = {
    name: 'NoctilucaWater',
    uniforms: {
      color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
      uTime: { value: 0 }, uHeightMap: { value: null }, uWorldSize: { value: TERRAIN_SIZE },
      uRipples: { value: ripples }, uGlow: { value: 1.0 },
      uFoot: { value: new THREE.Vector3(0, 0, 0) },
      uRefl: { value: REFL_OFF ? 0 : 1 },
      uDeepColor: { value: new THREE.Color(0x020716) }, uShallowColor: { value: new THREE.Color(0x0a2146) },
      uMoonDir: { value: MOON_POS.clone().normalize() },
    },
    vertexShader: /* glsl */`
      uniform mat4 textureMatrix;
      varying vec4 vUv;
      varying vec3 vWorldPos;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorldPos = world.xyz;
        vUv = textureMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse;
      uniform sampler2D uHeightMap;
      uniform float uTime;
      uniform float uWorldSize;
      uniform float uGlow;
      uniform vec4 uRipples[6];
      uniform vec3 uFoot;
      uniform float uRefl;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uMoonDir;
      varying vec4 vUv;
      varying vec3 vWorldPos;
      ${GLSL_NOISE2}
      void main() {
        vec2 wp = vWorldPos.xz;
        float t = uTime;

        // 四层方向波，给镜面一点呼吸感
        vec2 grad = vec2(0.0);
        float amp = 1.0, freq = 0.52;
        for (int i = 0; i < 4; i++) {
          float fi = float(i);
          vec2 d = normalize(vec2(sin(fi * 2.1 + 0.7), cos(fi * 1.7 + 1.3)));
          float ph = dot(wp, d) * freq + t * (0.62 + fi * 0.12) + fi * 1.9;
          grad += d * cos(ph) * amp * freq;
          amp *= 0.58; freq *= 1.72;
        }
        vec2 distortion = grad * 0.0065;

        float n1 = noise2(wp * 1.35 + vec2(t * 0.12, -t * 0.07));
        float n2 = noise2(wp * 2.7 - vec2(t * 0.10, t * 0.15));
        distortion += vec2(n1 - n2, n2 - n1) * 0.0026;

        float rippleGlow = 0.0;
        for (int i = 0; i < 6; i++) {
          vec4 r = uRipples[i];
          float age = t - r.z;
          if (age > 0.0 && age < 2.4 && r.w > 0.001) {
            vec2 dv = wp - r.xy;
            float dl = length(dv);
            float rad = age * 1.25;
            float q = (dl - rad) * 1.8;
            float band = exp(-q * q);
            float fade = exp(-age * 1.55) * r.w;
            float wave = sin((dl - rad) * 11.0 - age) * band * fade;
            distortion += normalize(dv + vec2(1e-4)) * wave * 0.013;
            rippleGlow += band * fade * (0.36 + 0.36 * sin((dl - rad) * 11.0));
          }
        }
        // 始终跟随脚下的足下星环：让水波的中心明确落在相机正下方。
        float footS = uFoot.z;
        if (footS > 0.001) {
          vec2 fdv = wp - uFoot.xy;
          float fdl = length(fdv);
          float fq = (fdl - 0.62) * 3.6;
          float fband = exp(-fq * fq);
          float fwave = sin(fdl * 22.0 - t * 3.2);
          distortion += normalize(fdv + vec2(1e-4)) * fband * footS * 0.0045 * fwave;
          rippleGlow += fband * footS * (0.16 + 0.22 * (0.5 + 0.5 * fwave));
          rippleGlow += exp(-fdl * fdl * 5.5) * 0.07 * footS;
        }

        // 远处的水面几乎与视线平行，放大任何微小扰动都会在倒影纹理边缘形成锯齿；
        // 因此让扰动随距离淡出，并把投影坐标轻轻夹在纹理内部。
        float camDist = length(vWorldPos.xz - cameraPosition.xz);
        distortion *= mix(0.10, 1.0, 1.0 - smoothstep(65.0, 220.0, camDist));
        // fwidth 感知的闪斑淡出：像素足迹变大（远处）时让高频闪斑渐归中性，消除中距离闪烁。
        vec2 wfw = fwidth(wp);
        float gPx = 1.0 - smoothstep(0.06, 0.22, max(wfw.x, wfw.y));
        vec2 ruv = clamp(vUv.xy / vUv.w + distortion, vec2(0.001), vec2(0.999));
        vec3 refl = texture2D(tDiffuse, ruv).rgb;

        vec2 huv = wp / uWorldSize + 0.5;
        float terrainH = texture2D(uHeightMap, huv).r * 9.0 - 2.5;
        float shoreBand = smoothstep(-0.44, -0.04, terrainH) * (1.0 - smoothstep(0.0, 0.14, terrainH));

        vec3 V = normalize(cameraPosition - vWorldPos);
        float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 3.0);
        float mixRefl = mix(0.62, 0.96, fres);
        vec3 base = mix(uDeepColor, uShallowColor, smoothstep(-1.4, 0.0, terrainH) * 0.36 + 0.16);
        // uRefl=0 时完全不混入反射（分支避免未初始化 RT 的 NaN 经 mix 系数 0 泄漏）。
        float rf = mixRefl * uRefl;
        vec3 col = (rf > 0.001) ? mix(base, refl, rf) : base;
        col *= vec3(0.94, 0.98, 1.12);

        float sw = fbm2g(wp * 0.16 + vec2(t * 0.017, -t * 0.011));
        float swirl = smoothstep(0.57, 0.77, sw) * smoothstep(0.25, 0.82, fres);
        col += vec3(0.045, 0.24, 0.38) * swirl * 0.26;

        vec2 cell = floor(wp * 2.3);
        float hsh = hash21(cell + floor(t * 1.35));
        float glint = smoothstep(0.988, 1.0, hsh)
                    * smoothstep(0.72, 0.98, noise2(wp * 3.0 + vec2(t * 0.9, t * 0.7)));
        col += vec3(0.68, 0.84, 1.0) * glint * 0.42 * gPx * (1.0 - smoothstep(100.0, 260.0, camDist));

        float shimmer = 0.65 + 0.35 * sin(t * 1.5 + wp.x * 1.8 + wp.y * 1.3);
        col += vec3(0.10, 0.58, 0.78) * shoreBand * shimmer * 0.56 * uGlow;
        col += vec3(0.25, 0.72, 1.0) * rippleGlow * 0.85 * uGlow;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  };

  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  // 反射 RT 降一档（新宿决战 v008 同套路）：倒影经畸变+菲涅尔混合采样，略软不可见；像素省约 36%。
  const texH = 576;
  const texW = clamp(Math.round(texH * aspect), 768, 1280);
  const water = new Reflector(new THREE.PlaneGeometry(6400, 6400), {
    clipBias: 0.003,
    textureWidth: texW,
    textureHeight: texH,
    color: 0xffffff,
    shader: waterShader,
    multisample: 2,
  });
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0;
  water.material.uniforms.uHeightMap.value = heightTexture;
  water.material.uniforms.uWorldSize.value = TERRAIN_SIZE;
  water.material.uniforms.uDeepColor.value = new THREE.Color(0x020716);
  water.material.uniforms.uShallowColor.value = new THREE.Color(0x0a2146);
  water.material.uniforms.uMoonDir.value = MOON_POS.clone().normalize();
  water.material.uniforms.uRipples.value = ripples;
  scene.add(water);

  // 反射更新步长与计时：默认每 2 帧刷新一次（水面有波纹与畸变，旧一帧的倒影肉眼不可见）；
  // 首帧必渲（避免空 RT），?refl=0 时彻底跳过反射通道渲染。计时写入 reflStats 供 F2/自动化读取。
  const reflStats = { ema: REFL_OFF ? -1 : 0, renders: 0, skips: 0 };
  let tick = 0;
  const baseOBR = water.onBeforeRender;
  water.onBeforeRender = function (renderer, sceneArg, cameraArg) {
    if (REFL_OFF) return;
    tick++;
    if (tick > 1 && tick % REFL_RATE !== 0) { reflStats.skips++; return; }
    const t0 = performance.now();
    baseOBR.call(this, renderer, sceneArg, cameraArg);
    const ms = performance.now() - t0;
    reflStats.renders++;
    reflStats.ema += (ms - reflStats.ema) * 0.08;
  };
  function setReflectScale(scale) {
    const rt = water.getRenderTarget ? water.getRenderTarget() : null;
    if (!rt) return;
    const s = clamp(scale, 0.55, 1.0);
    rt.setSize(Math.max(640, Math.round(1280 * s)), Math.max(320, Math.round(576 * s)));
  }
  return { mesh: water, uniforms: water.material.uniforms, ripples, index: 0, reflStats, setReflectScale };
}

// ---------------------------------------------------------------------------
// 星径与踏脚石
// ---------------------------------------------------------------------------
function createPaths(scene, env) {
  const rng = mulberry32(7741);
  const samples = [];
  const curves = [];
  const dummy = new THREE.Object3D();
  const palette = [new THREE.Color(0x9ec8ff), new THREE.Color(0xb2a2ff), new THREE.Color(0x82e4e3), new THREE.Color(0xffe0ac)];
  const stones = [];
  const moteItems = [];
  const tmpC = new THREE.Color();

  for (const ctrl of PATH_CTRLS) {
    const curve = new THREE.CatmullRomCurve3(ctrl.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
    const len = curve.getLength();
    const num = Math.max(4, Math.round(len / 1.28));
    const pts = curve.getSpacedPoints(num);
    curves.push(curve);
    for (let i = 0; i <= num; i++) {
      const p = pts[i];
      samples.push({ x: p.x, z: p.z });
    }
  }

  for (let i = 0; i < curves.length; i++) {
    const curve = curves[i];
    const len = curve.getLength();
    const num = Math.max(4, Math.round(len / 1.28));
    const pts = curve.getSpacedPoints(num);
    for (let j = 1; j < num; j++) {
      const p = pts[j];
      const x = p.x + (rng() - 0.5) * 0.22, z = p.z + (rng() - 0.5) * 0.22;
      let skip = false;
      for (const pf of PLATFORMS) {
        const rr = pf.r + 0.25;
        if ((x - pf.x) ** 2 + (z - pf.z) ** 2 < rr * rr) { skip = true; break; }
      }
      if (!skip) {
        for (const d of DISCOVERIES) {
          if ((x - d.x) ** 2 + (z - d.z) ** 2 < 1.65 * 1.65) { skip = true; break; }
        }
      }
      if (skip) continue;
      const y = Math.max(heightAt(x, z), 0) + 0.075;
      const s = 0.78 + rng() * 0.26;
      dummy.position.set(x, y, z);
      dummy.rotation.set((rng() - 0.5) * 0.05, rng() * Math.PI * 2, (rng() - 0.5) * 0.05);
      dummy.scale.set(s, 0.72 + rng() * 0.25, s * (0.82 + rng() * 0.18));
      dummy.updateMatrix();
      const colorIdx = rng() < 0.16 ? 3 : Math.floor(rng() * 3);
      stones.push({ matrix: dummy.matrix.clone(), color: palette[colorIdx] });
      if (rng() < 0.78) {
        tmpC.copy(palette[colorIdx]).multiplyScalar(1.3);
        moteItems.push({
          x: x + (rng() - 0.5) * 0.5, y: y + 0.28 + rng() * 0.55, z: z + (rng() - 0.5) * 0.5,
          color: tmpC.clone(), size: 0.35 + rng() * 0.55, phase: rng() * 30,
        });
      }
    }
  }

  const geo = new THREE.CylinderGeometry(0.72, 0.83, 0.12, 7, 1);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.34, metalness: 0.25,
    emissive: new THREE.Color(0x355cff), emissiveIntensity: 1.15,
  });
  const inst = new THREE.InstancedMesh(geo, mat, stones.length);
  for (let i = 0; i < stones.length; i++) {
    inst.setMatrixAt(i, stones[i].matrix);
    inst.setColorAt(i, stones[i].color);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.frustumCulled = false;
  scene.add(inst);

  const motes = createDustPoints(moteItems, { sizeScale: 0.92, drift: 0.3, twinkle: 0.5 });
  scene.add(motes.points);
  env.dust.push(motes);

  return { inst, samples, curves, moteCount: moteItems.length };
}

// ---------------------------------------------------------------------------
// 星草、水晶、星尘、萤火
// ---------------------------------------------------------------------------
function scatterFlora(scene, env, pathSamples) {
  const rng = mulberry32(919273);
  const grassPalette = [
    [0x59d2ff, 34], [0x8c84ff, 25], [0xd08aff, 15], [0xff9ed7, 15], [0xffe0a0, 7], [0x59c7c5, 4],
  ];
  const crystalPalette = [0x79dcff, 0xb294ff, 0xff9ad6, 0xffe2a8];
  const allGrass = [];
  const haloItems = [];
  const crystalBins = crystalPalette.map(() => []);

  function pickWeighted(list) {
    let sum = 0;
    for (const [, w] of list) sum += w;
    let r = rng() * sum;
    for (const [hex, w] of list) { r -= w; if (r <= 0) return new THREE.Color(hex); }
    return new THREE.Color(list[0][0]);
  }
  function excluded(x, z, margin = 0) {
    if ((x - START.x) ** 2 + (z - START.z) ** 2 < 4.2 * 4.2) return true;
    for (const p of PLATFORMS) {
      const rr = p.r + margin;
      if ((x - p.x) ** 2 + (z - p.z) ** 2 < rr * rr) return true;
    }
    for (const d of DISCOVERIES) {
      const rr = 1.5 + margin;
      if ((x - d.x) ** 2 + (z - d.z) ** 2 < rr * rr) return true;
    }
    const rr = 1.15 + margin;
    return pathDistanceSq(x, z, pathSamples) < rr * rr;
  }

  // ---- 星草 ----
  for (const is of ISLANDS) {
    const target = is.decorative ? 82 : 230;
    let made = 0, attempts = 0;
    while (made < target && attempts < target * 6) {
      attempts++;
      const a = rng() * Math.PI * 2;
      const d = 0.39 + Math.sqrt(rng()) * 0.58;
      const x = is.x + Math.cos(a) * is.r * d, z = is.z + Math.sin(a) * is.r * d;
      const h = heightAt(x, z);
      if (h < 0.25) continue;
      if (excluded(x, z, 0.15)) continue;
      const c = pickWeighted(grassPalette);
      const count = 1 + Math.floor(rng() * 3);
      for (let k = 0; k < count; k++) {
        allGrass.push({
          x: x + (rng() - 0.5) * 0.5, y: h - 0.03, z: z + (rng() - 0.5) * 0.5,
          height: (0.24 + rng() * 0.5) * (is.decorative ? 0.85 : 1),
          width: 0.022 + rng() * 0.03, angle: rng() * Math.PI, phase: rng() * 20, color: c,
        });
      }
      made++;
    }
  }
  const grass = createGrass(allGrass);
  scene.add(grass.mesh);
  env.grass = grass;

  // ---- 岛屿岩石：让岛面有一点体积与遮挡层次 ----
  const rockBins = [];
  const dummyRock = new THREE.Object3D();
  for (const is of ISLANDS) {
    const target = is.decorative ? 3 : 9;
    let made = 0, attempts = 0;
    while (made < target && attempts < target * 12) {
      attempts++;
      const a = rng() * Math.PI * 2, d = 0.42 + Math.sqrt(rng()) * 0.52;
      const x = is.x + Math.cos(a) * is.r * d, z = is.z + Math.sin(a) * is.r * d;
      const h = heightAt(x, z);
      if (h < 0.35) continue;
      if (excluded(x, z, 0.55)) continue;
      const sx = 0.7 + rng() * 1.3, sy = 0.45 + rng() * 0.75, sz = 0.7 + rng() * 1.1;
      dummyRock.position.set(x, h + sy * 0.22, z);
      dummyRock.rotation.set((rng() - 0.5) * 0.5, rng() * Math.PI * 2, (rng() - 0.5) * 0.5);
      dummyRock.scale.set(sx, sy, sz);
      dummyRock.updateMatrix();
      rockBins.push(dummyRock.matrix.clone());
      made++;
    }
  }
  const rockGeo = new THREE.IcosahedronGeometry(0.55, 1);
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x1b2552, roughness: 0.9, metalness: 0.06, emissive: 0x0d173e, emissiveIntensity: 0.45, flatShading: true,
  });
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockBins.length);
  for (let i = 0; i < rockBins.length; i++) rockInst.setMatrixAt(i, rockBins[i]);
  rockInst.instanceMatrix.needsUpdate = true;
  rockInst.frustumCulled = false;
  scene.add(rockInst);

  // ---- 水晶簇 ----
  const dummy = new THREE.Object3D();
  for (const is of ISLANDS) {
    const target = is.decorative ? 3 : 7;
    let made = 0, attempts = 0;
    while (made < target && attempts < target * 12) {
      attempts++;
      const a = rng() * Math.PI * 2;
      const d = 0.46 + Math.sqrt(rng()) * 0.43;
      const x = is.x + Math.cos(a) * is.r * d, z = is.z + Math.sin(a) * is.r * d;
      const h = heightAt(x, z);
      if (h < 0.38) continue;
      if (excluded(x, z, 0.55)) continue;
      const ci = rng() < 0.38 ? 0 : rng() < 0.66 ? 1 : rng() < 0.86 ? 2 : 3;
      const baseColor = new THREE.Color(crystalPalette[ci]);
      const shardCount = 3 + Math.floor(rng() * 3);
      for (let k = 0; k < shardCount; k++) {
        const oa = rng() * Math.PI * 2, or = 0.08 + rng() * 0.34;
        const sx = x + Math.cos(oa) * or, sz = z + Math.sin(oa) * or;
        const height = (is.decorative ? 0.50 : 0.62) + rng() * (is.decorative ? 0.5 : 0.82);
        const width = 0.50 + rng() * 0.42;
        const tilt = 0.15 + rng() * 0.42;
        dummy.position.set(sx, h - 0.02 + height * 0.46, sz);
        dummy.rotation.set(Math.sin(oa) * tilt, rng() * Math.PI, -Math.cos(oa) * tilt);
        dummy.scale.set(width, height / 0.56, width);
        dummy.updateMatrix();
        crystalBins[ci].push(dummy.matrix.clone());
      }
      haloItems.push({
        x, y: h + 0.7, z, color: baseColor.clone().multiplyScalar(1.15),
        size: 1.3 + rng() * 1.1, phase: rng() * 20,
      });
      made++;
    }
  }
  const octa = new THREE.OctahedronGeometry(0.28, 0);
  for (let ci = 0; ci < crystalPalette.length; ci++) {
    const arr = crystalBins[ci];
    if (!arr.length) continue;
    const mat = createCrystalMaterial(crystalPalette[ci], 1.22);
    const inst = new THREE.InstancedMesh(octa, mat, arr.length);
    for (let i = 0; i < arr.length; i++) inst.setMatrixAt(i, arr[i]);
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    scene.add(inst);
  }
  const halos = createDustPoints(haloItems, { sizeScale: 1.25, drift: 0.08, twinkle: 0.32 });
  scene.add(halos.points);
  env.dust.push(halos);

  // ---- 星尘 ----
  const dustItems = [];
  const dustPalette = [0x84ddff, 0x9c94ff, 0xffa6db, 0xffe2b0, 0x7de8de];
  for (let i = 0; i < 760; i++) {
    const x = (rng() - 0.5) * 126;
    const z = -72 + rng() * 112;
    const y = 0.5 + Math.pow(rng(), 1.3) * 13;
    const col = new THREE.Color(dustPalette[Math.floor(rng() * dustPalette.length)]);
    dustItems.push({ x, y, z, color: col.multiplyScalar(0.85 + rng() * 0.7), size: 0.42 + rng() * 0.82, phase: rng() * 50 });
  }
  const dust = createDustPoints(dustItems, { sizeScale: 1.0, drift: 0.8, twinkle: 0.52 });
  scene.add(dust.points);
  env.dust.push(dust);

  // ---- 岛上的萤火 ----
  const flyItems = [];
  for (const is of ISLANDS) {
    const count = is.decorative ? 20 : 48;
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2, d = 0.22 + rng() * 0.72;
      const x = is.x + Math.cos(a) * is.r * d, z = is.z + Math.sin(a) * is.r * d;
      const h = heightAt(x, z);
      if (h < 0.15) continue;
      const col = new THREE.Color(rng() < 0.45 ? 0xffe3a0 : rng() < 0.72 ? 0x8de8ff : 0xffa6de);
      flyItems.push({ x, y: h + 0.45 + rng() * 2.0, z, color: col.multiplyScalar(1.1), size: 0.62 + rng() * 0.72, phase: rng() * 40 });
    }
    // 贴近地面的星苔小花：让岛面不再是一块光滑的色面
    const bloomCount = is.decorative ? 18 : 44;
    for (let i = 0; i < bloomCount; i++) {
      const a = rng() * Math.PI * 2, d = 0.28 + Math.sqrt(rng()) * 0.67;
      const x = is.x + Math.cos(a) * is.r * d, z = is.z + Math.sin(a) * is.r * d;
      const h = heightAt(x, z);
      if (h < 0.22 || excluded(x, z, 0.1)) continue;
      const col = new THREE.Color(rng() < 0.4 ? 0xffe2a0 : rng() < 0.72 ? 0x8de8ff : 0xffa6de);
      flyItems.push({
        x, y: h + 0.10 + rng() * 0.22, z, color: col.multiplyScalar(0.9),
        size: 0.34 + rng() * 0.42, phase: rng() * 50,
      });
    }
  }
  const flies = createDustPoints(flyItems, { sizeScale: 0.9, drift: 0.45, twinkle: 0.62 });
  scene.add(flies.points);
  env.dust.push(flies);
}

// ---------------------------------------------------------------------------
// 巡游的星鳐（Manta）：一片会呼吸的星空
// ---------------------------------------------------------------------------
function createMantaGeometry(span) {
  const US = 36, VS = 22;
  const pos = [], uv = [], idx = [];
  for (let iv = 0; iv <= VS; iv++) {
    const v = iv / VS;
    for (let iu = 0; iu <= US; iu++) {
      const u = (iu / US) * 2 - 1;
      const au = Math.abs(u);
      const tip = Math.sqrt(Math.max(0, 1 - Math.pow(au, 2.4)));
      const nose = span * (0.95 * (1 - 0.70 * Math.pow(au, 1.4)) + 0.08 * au);
      const tail = span * (-0.80 * (1 - 0.60 * Math.pow(au, 1.3)) + 0.25 * au);
      const mid = nose + (tail - nose) * 0.5;
      const z = mid + (nose + (tail - nose) * v - mid) * tip;
      const y = span * (0.065 * Math.pow(1 - au, 2.0) * Math.sin(v * Math.PI)
                         + 0.055 * Math.pow(au, 2.2)
                         + 0.012 * Math.sin(v * Math.PI * 2.0 + au * 4.0));
      pos.push(u * span * 0.5, y, z);
      uv.push(u * 0.5 + 0.5, v);
    }
  }
  for (let iv = 0; iv < VS; iv++) {
    for (let iu = 0; iu < US; iu++) {
      const a = iv * (US + 1) + iu, b = a + 1, c = a + US + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

function createMantas(scene) {
  const defs = [
    { span: 15, cx: -5, cy: 31, cz: -34, rx: 52, rz: 47, speed: 0.044, phase: -2.0, yAmp: 3.2, yFreq: 2.0, yPhase: 0.2, cA: 0x162b86, cB: 0x53d7ff, flap: 0.42, flapAmp: 1.5, tint: 0x3f86ff, glow: 0.17 },
    { span: 8.6, cx: -14, cy: 15, cz: -30, rx: 24, rz: 22, speed: -0.073, phase: 1.2, yAmp: 2.0, yFreq: 1.5, yPhase: 0.9, cA: 0x352183, cB: 0xff8fe0, flap: 0.62, flapAmp: 0.9, tint: 0xb070ff, glow: 0.16 },
  ];
  const mantas = [];
  const m = new THREE.Matrix4();
  const right = new THREE.Vector3(), up = new THREE.Vector3(), target = new THREE.Vector3();
  for (let i = 0; i < defs.length; i++) {
    const d = defs[i];
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 }, uPhase: { value: d.phase * 3.0 }, uFlapSpeed: { value: d.flap },
        uFlapAmp: { value: d.flapAmp }, uColorA: { value: new THREE.Color(d.cA) }, uColorB: { value: new THREE.Color(d.cB) },
      },
      vertexShader: /* glsl */`
        uniform float uTime;
        uniform float uPhase;
        uniform float uFlapSpeed;
        uniform float uFlapAmp;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 p = position;
          float wing = abs(uv.x * 2.0 - 1.0);
          float flap = sin(uTime * uFlapSpeed * 2.2 + uPhase - wing * 1.1);
          p.y += flap * uFlapAmp * pow(wing, 1.65);
          p.z += cos(uTime * uFlapSpeed * 1.3 + uPhase) * 0.12 * uFlapAmp * wing * wing;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        uniform float uTime;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec2 vUv;
        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.56);
          return fract(p.x * p.y);
        }
        void main() {
          float u = vUv.x * 2.0 - 1.0;
          float au = abs(u);
          float edge = smoothstep(0.55, 1.0, au);
          float spanFade = smoothstep(0.0, 0.075, vUv.y) * (1.0 - smoothstep(0.82, 1.0, vUv.y));
          float head = 1.0 - smoothstep(0.0, 0.30, vUv.y);
          vec3 col = mix(uColorA, uColorB, smoothstep(0.18, 0.92, au));
          col += vec3(0.32, 0.66, 1.0) * (edge * 0.85 + head * 0.28);
          vec2 g = floor(vUv * vec2(88.0, 44.0));
          float sp = step(0.984, hash21(g + floor(uTime * 0.35)));
          col += vec3(0.82, 0.92, 1.0) * sp * 1.6;
          vec2 e1 = vUv - vec2(0.415, 0.115);
          vec2 e2 = vUv - vec2(0.585, 0.115);
          float eye = exp(-dot(e1, e1) * 1350.0) + exp(-dot(e2, e2) * 1350.0);
          col += vec3(0.58, 0.95, 1.0) * eye * 3.4;
          float alpha = (0.20 + edge * 0.56 + sp * 0.42 + eye * 0.9) * spanFade;
          gl_FragColor = vec4(col * alpha * 1.25, alpha * 0.92);
        }
      `,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(createMantaGeometry(d.span), mat);
    mesh.frustumCulled = false;
    const group = new THREE.Group();
    group.add(mesh);
    const halo = createGlowSprite(d.tint, d.span * 1.15, d.glow, group);
    halo.position.y = -d.span * 0.06;
    halo.material.depthTest = true;
    scene.add(group);
    mantas.push({ ...d, group, mesh, mat, halo });
  }
  return mantas;
}

// ---------------------------------------------------------------------------
// 星系、薄雾、浮空灯、星莲、光鲤与远空浮岛
// ---------------------------------------------------------------------------
function createGalaxySprites(skyRoot) {
  const tex = makeGalaxyTexture(7);
  const list = [];
  const defs = [
    { p: [-330, 170, -480], s: [190, 125], r: -0.42, c: 0xb9ccff, o: 0.86 },
    { p: [360, 220, -420], s: [160, 100], r: 0.55, c: 0xd4b8ff, o: 0.70 },
    { p: [120, 300, 380], s: [150, 95], r: -0.2, c: 0x9fc6ff, o: 0.56 },
  ];
  for (const d of defs) {
    const mat = new THREE.SpriteMaterial({
      map: tex, color: new THREE.Color(d.c), transparent: true, opacity: d.o,
      depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(d.p[0], d.p[1], d.p[2]);
    sp.scale.set(d.s[0], d.s[1], 1);
    sp.material.rotation = d.r;
    sp.renderOrder = -85;
    skyRoot.add(sp);
    list.push({ sprite: sp, baseRotation: d.r, speed: 0.003 + list.length * 0.001 });
  }
  return list;
}

function createMist(scene) {
  const textures = [1, 2, 3, 4].map((s) => makeCloudTexture(s));
  const defs = [
    { x: -11, z: -6, y: 1.2, sx: 36, sy: 7, c: 0x8e9cff, op: 0.15, t: 1, drift: 5, sp: 0.050 },
    { x: 11, z: -8, y: 1.4, sx: 32, sy: 6, c: 0x7bc9ff, op: 0.13, t: 2, drift: 4, sp: 0.060 },
    { x: 0, z: -26, y: 1.5, sx: 46, sy: 8, c: 0xb18aff, op: 0.14, t: 3, drift: 6, sp: 0.045 },
    { x: -15, z: -31, y: 1.1, sx: 30, sy: 6, c: 0x7cc8ff, op: 0.11, t: 4, drift: 4, sp: 0.070 },
    { x: 16, z: -30, y: 1.2, sx: 32, sy: 6, c: 0xcf8cff, op: 0.11, t: 1, drift: 5, sp: 0.060 },
    { x: 0, z: 2, y: 0.9, sx: 32, sy: 5, c: 0x8a9cff, op: 0.09, t: 2, drift: 4, sp: 0.050 },
    { x: -27, z: -8, y: 1.2, sx: 30, sy: 6, c: 0x82bcff, op: 0.11, t: 3, drift: 4, sp: 0.060 },
    { x: 29, z: -30, y: 1.3, sx: 34, sy: 6, c: 0xbe90ff, op: 0.11, t: 4, drift: 5, sp: 0.050 },
    { x: 0, z: -48, y: 1.4, sx: 40, sy: 7, c: 0x8fa8ff, op: 0.10, t: 2, drift: 4, sp: 0.050 },
  ];
  const list = [];
  for (let i = 0; i < defs.length; i++) {
    const d = defs[i];
    const mat = new THREE.SpriteMaterial({
      map: textures[d.t - 1], color: new THREE.Color(d.c), transparent: true, opacity: d.op,
      depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(d.x, d.y, d.z);
    sp.scale.set(d.sx, d.sy, 1);
    scene.add(sp);
    list.push({ sprite: sp, ...d, phase: i * 1.37 });
  }
  return list;
}

function createRisingLights(scene) {
  const rng = mulberry32(918273);
  const count = 74;
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
  const size = new Float32Array(count), phase = new Float32Array(count), speed = new Float32Array(count);
  const palette = [0xffe2a6, 0xffb5da, 0xa8e8ff, 0xfff1d0, 0xc5a6ff];
  const tmp = new THREE.Color();
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (rng() - 0.5) * 98;
    pos[i * 3 + 1] = rng() * 15;
    pos[i * 3 + 2] = -66 + rng() * 88;
    tmp.setHex(palette[Math.floor(rng() * palette.length)]);
    col[i * 3] = tmp.r * 1.2; col[i * 3 + 1] = tmp.g * 1.2; col[i * 3 + 2] = tmp.b * 1.2;
    size[i] = 0.55 + rng() * 0.95;
    phase[i] = rng() * 40;
    speed[i] = 0.10 + rng() * 0.22;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  g.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uDpr: { value: 1 } },
    vertexShader: /* glsl */`
      uniform float uTime;
      uniform float uDpr;
      attribute float aSize;
      attribute float aPhase;
      attribute float aSpeed;
      attribute vec3 aColor;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        float span = 16.0;
        p.y = mod(position.y + uTime * aSpeed, span) + 0.15;
        p.x += sin(uTime * 0.25 + aPhase) * 1.15;
        p.z += cos(uTime * 0.2 + aPhase * 1.4) * 0.95;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = max(1.0, -mv.z);
        gl_PointSize = clamp(aSize * uDpr * (190.0 / dist), 1.0, 36.0 * uDpr);
        vColor = aColor;
        float fadeIn = smoothstep(0.0, 1.5, p.y);
        float fadeOut = 1.0 - smoothstep(12.8, 15.8, p.y);
        vAlpha = fadeIn * fadeOut * (0.72 + 0.28 * sin(uTime * 1.3 + aPhase * 5.0));
      }
    `,
    fragmentShader: /* glsl */`
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 8.0);
        float halo = exp(-r2 * 2.2) * 0.25;
        gl_FragColor = vec4(vColor * (0.7 + core * 1.5), (core + halo) * vAlpha);
      }
    `,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(g, mat);
  points.frustumCulled = false;
  scene.add(points);
  return { points, material: mat };
}

function createStarLotus(scene, env, pathSamples) {
  const rng = mulberry32(4419);
  const pads = [];
  let tries = 0;
  while (pads.length < 30 && tries < 900) {
    tries++;
    const x = (rng() - 0.5) * 88, z = -72 + rng() * 92;
    if (heightAt(x, z) > -0.45) continue;
    if (pathDistanceSq(x, z, pathSamples) < 2.3 * 2.3) continue;
    let near = false;
    for (const p of PLATFORMS) if ((x - p.x) ** 2 + (z - p.z) ** 2 < (p.r + 1.3) ** 2) { near = true; break; }
    if (near) continue;
    for (const d of DISCOVERIES) if ((x - d.x) ** 2 + (z - d.z) ** 2 < 2.6 * 2.6) { near = true; break; }
    if (near) continue;
    if (pads.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < 2.0 * 2.0)) continue;
    pads.push({ x, z, s: 0.72 + rng() * 0.62, rot: rng() * Math.PI * 2 });
  }
  const padGeo = new THREE.CylinderGeometry(0.52, 0.58, 0.035, 7, 1);
  const padMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.5, metalness: 0.1, emissive: 0x1d5f7a, emissiveIntensity: 0.55,
  });
  const inst = new THREE.InstancedMesh(padGeo, padMat, pads.length);
  const dummy = new THREE.Object3D();
  const padCols = [0x1f5b78, 0x2b3a80, 0x4b367a, 0x1b6a78];
  const lights = [];
  const lightPalette = [0xffd6a0, 0xff9bd5, 0x8fe8ff, 0xfff0d0, 0xb9a0ff];
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i];
    dummy.position.set(p.x, 0.035, p.z);
    dummy.rotation.set(0, p.rot, 0);
    dummy.scale.set(p.s, 1, p.s);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
    inst.setColorAt(i, new THREE.Color(padCols[i % padCols.length]));
    const c = new THREE.Color(lightPalette[Math.floor(rng() * lightPalette.length)]);
    lights.push({
      x: p.x + (rng() - 0.5) * 0.25, y: 0.26 + rng() * 0.16, z: p.z + (rng() - 0.5) * 0.25,
      color: c.multiplyScalar(1.25), size: 0.75 + rng() * 0.75, phase: rng() * 30,
    });
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.frustumCulled = false;
  scene.add(inst);
  const points = createDustPoints(lights, { sizeScale: 1.0, drift: 0.14, twinkle: 0.5 });
  scene.add(points.points);
  env.dust.push(points);
  return { inst, points, pads };
}

function createKoiMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec2 vP;
      void main() {
        vP = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      uniform float uTime;
      varying vec2 vP;
      void main() {
        float t = clamp((vP.y + 1.3) / 2.3, 0.0, 1.0);
        float stripes = 0.5 + 0.5 * sin(vP.y * 23.0 + sin(vP.x * 11.0) * 1.6 + uTime * 1.1);
        vec3 col = mix(uColor * 0.35, uColor * 1.5, 0.3 + 0.7 * stripes);
        col += vec3(1.0, 0.92, 0.78) * pow(smoothstep(0.82, 1.0, stripes), 3.0) * 0.35;
        col += vec3(0.7, 0.85, 1.0) * smoothstep(0.78, 1.0, t) * 0.22;
        gl_FragColor = vec4(col * 1.25, 0.92);
      }
    `,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
}

function makeKoiShapes() {
  const body = new THREE.Shape();
  body.moveTo(0, 0.95);
  body.bezierCurveTo(0.22, 0.72, 0.38, 0.40, 0.36, 0.08);
  body.bezierCurveTo(0.34, -0.18, 0.16, -0.40, 0.07, -0.58);
  body.lineTo(-0.07, -0.58);
  body.bezierCurveTo(-0.16, -0.40, -0.34, -0.18, -0.36, 0.08);
  body.bezierCurveTo(-0.38, 0.40, -0.22, 0.72, 0, 0.95);
  const bodyGeo = new THREE.ExtrudeGeometry(body, {
    depth: 0.10, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2, curveSegments: 12,
  });
  const tail = new THREE.Shape();
  tail.moveTo(0, 0.05);
  tail.bezierCurveTo(0.12, -0.15, 0.28, -0.38, 0.42, -0.55);
  tail.bezierCurveTo(0.24, -0.56, 0.08, -0.62, 0, -0.78);
  tail.bezierCurveTo(-0.08, -0.62, -0.24, -0.56, -0.42, -0.55);
  tail.bezierCurveTo(-0.28, -0.38, -0.12, -0.15, 0, 0.05);
  const tailGeo = new THREE.ExtrudeGeometry(tail, { depth: 0.06, bevelEnabled: false, curveSegments: 12 });
  const fin = new THREE.Shape();
  fin.moveTo(0.30, 0.22);
  fin.quadraticCurveTo(0.62, 0.18, 0.74, -0.02);
  fin.quadraticCurveTo(0.55, -0.16, 0.28, -0.22);
  fin.lineTo(0.30, 0.22);
  const finGeo = new THREE.ExtrudeGeometry(fin, { depth: 0.025, bevelEnabled: false, curveSegments: 8 });
  return { bodyGeo, tailGeo, finGeo };
}

function createKoi(scene, env) {
  const defs = [
    { cx: 0, cz: -13, rx: 9.2, rz: 8.8, speed: 0.070, dir: 1, phase: 0.2, color: 0x8fe8ff, scale: 0.88 },
    { cx: 0, cz: -13, rx: 11.2, rz: 10.6, speed: 0.052, dir: -1, phase: 2.4, color: 0xffa6dc, scale: 0.80 },
    { cx: 0, cz: -13, rx: 7.9, rz: 7.4, speed: 0.085, dir: 1, phase: 4.1, color: 0xffdf9e, scale: 0.76 },
    { cx: 0, cz: -29, rx: 8.0, rz: 6.0, speed: 0.060, dir: 1, phase: 1.0, color: 0xb99cff, scale: 0.92 },
    { cx: 0, cz: -29, rx: 5.6, rz: 4.8, speed: 0.075, dir: -1, phase: 3.3, color: 0x8fe8ff, scale: 0.80 },
    { cx: 13, cz: -22, rx: 4.0, rz: 4.0, speed: 0.080, dir: 1, phase: 0.8, color: 0xffb0d8, scale: 0.82 },
  ];
  const { bodyGeo, tailGeo, finGeo } = makeKoiShapes();
  const list = [];
  for (let i = 0; i < defs.length; i++) {
    const d = defs[i];
    const mat = createKoiMaterial(d.color);
    env.timeUniforms.push(mat.uniforms.uTime);
    const group = new THREE.Group();
    const body = new THREE.Mesh(bodyGeo, mat);
    body.rotation.x = Math.PI / 2;
    body.position.y = 0.12;
    group.add(body);
    const finR = new THREE.Mesh(finGeo, mat);
    finR.rotation.x = Math.PI / 2; finR.position.y = 0.105;
    group.add(finR);
    const finL = new THREE.Mesh(finGeo, mat);
    finL.rotation.x = Math.PI / 2; finL.position.y = 0.105; finL.scale.x = -1;
    group.add(finL);
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0, -0.55);
    group.add(tailPivot);
    const tail = new THREE.Mesh(tailGeo, mat);
    tail.rotation.x = Math.PI / 2;
    tail.position.set(0, 0.10, -0.55);
    tailPivot.add(tail);
    const halo = createGlowSprite(d.color, 1.6, 0.20, group);
    halo.position.y = 0.05;
    group.scale.setScalar(d.scale);
    scene.add(group);
    list.push({ ...d, group, tailPivot, halo });
  }
  return list;
}

function createSkyIslands(scene, env) {
  const waterfallTex = makeWaterfallTexture();
  const defs = [
    { x: -66, y: 35, z: -78, r: 4.8, c: 0x7fe3ff, seed: 1.2 },
    { x: 68, y: 43, z: -102, r: 5.4, c: 0xffb1dc, seed: 2.7 },
    { x: -42, y: 56, z: -152, r: 4.2, c: 0xb59cff, seed: 3.9 },
    { x: 86, y: 38, z: 34, r: 4.4, c: 0x93e8ff, seed: 5.1 },
  ];
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x1a2352, roughness: 0.86, metalness: 0.08, emissive: 0x0d1740, emissiveIntensity: 0.5,
  });
  const rockMat2 = new THREE.MeshStandardMaterial({
    color: 0x10193d, roughness: 0.9, metalness: 0.05, emissive: 0x0a1230, emissiveIntensity: 0.5,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x0c1337, roughness: 0.8, metalness: 0.16, emissive: 0x201553, emissiveIntensity: 0.46, side: THREE.DoubleSide,
  });
  const rng = mulberry32(88031);
  const dustItems = [];
  const list = [];
  for (const d of defs) {
    const r = d.r;
    const g = new THREE.Group();
    g.position.set(d.x, d.y, d.z);
    g.rotation.y = d.seed * 0.8;
    scene.add(g);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.82, r * 0.28, 9, 1), rockMat);
    g.add(top);
    const under = new THREE.Mesh(new THREE.ConeGeometry(r * 0.82, r * 1.9, 9, 2), rockMat2);
    under.rotation.x = Math.PI; under.position.y = -r * 1.08; g.add(under);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(r * 0.98, 0.045, 6, 72), basicHDR(d.c, 1.5));
    rim.rotation.x = Math.PI / 2; rim.position.y = r * 0.15; g.add(rim);
    for (let i = 0; i < 4; i++) {
      const a = i * 1.7 + d.seed;
      const cr = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), createCrystalMaterial(i % 2 ? 0x9be8ff : 0xffc2e4, 1.2));
      cr.scale.set(0.8, 1.8, 0.8);
      cr.position.set(Math.cos(a) * r * 0.55, r * 0.3, Math.sin(a) * r * 0.55);
      g.add(cr);
    }
    g.add(makeTube([[0.3, 0.12, 0], [0.5, 1.3, 0.1], [0.2, 2.4, 0], [0.3, 3.1, 0]], 0.32, 0.08, woodMat, { segments: 24, radial: 6 }));
    const canopy = [[0.3, 3.6, 0, 5.4, 0x6fe4ff], [1.6, 3.1, 0.6, 4.4, 0xb99aff], [-0.9, 3.2, -0.5, 4.0, 0xffa2d9]];
    for (const [dx, dy, dz, sc, hex] of canopy) {
      const sp = createGlowSprite(hex, sc, 0.32, g);
      sp.position.set(dx, dy, dz);
    }
    for (const [dx, dy, dz, sc, hex] of canopy) {
      for (let k = 0; k < 22; k++) {
        const a = rng() * Math.PI * 2, rr = Math.pow(rng(), 0.65) * sc * 0.2;
        dustItems.push({
          x: d.x + dx + Math.cos(a) * rr, y: d.y + dy + (rng() - 0.5) * sc * 0.16, z: d.z + dz + Math.sin(a) * rr,
          color: new THREE.Color(hex).multiplyScalar(0.9 + rng() * 0.5), size: 0.45 + rng() * 0.55, phase: rng() * 40,
        });
      }
    }
    const wfMat = new THREE.SpriteMaterial({
      map: waterfallTex, color: new THREE.Color(d.c), transparent: true, opacity: 0.62,
      depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    });
    const wf = new THREE.Sprite(wfMat);
    wf.position.set(r * 0.55, -r * 1.4, r * 0.15);
    wf.scale.set(2.2, r * 3.6, 1);
    g.add(wf);
    const wf2Mat = wfMat.clone(); wf2Mat.opacity = 0.4;
    const wf2 = new THREE.Sprite(wf2Mat);
    wf2.position.set(r * 0.35, -r * 1.5, r * 0.15);
    wf2.scale.set(1.2, r * 3.2, 1);
    g.add(wf2);
    list.push({ group: g, baseY: d.y, phase: d.seed, wfMats: [wfMat, wf2Mat] });
  }
  const dust = createDustPoints(dustItems, { sizeScale: 1.0, drift: 0.2, twinkle: 0.55 });
  scene.add(dust.points);
  env.dust.push(dust);
  return list;
}

// ---------------------------------------------------------------------------
// 流星
// ---------------------------------------------------------------------------
function createShootingStars(skyRoot) {
  const tex = makeStreakTexture();
  const stars = [];
  for (let i = 0; i < 4; i++) {
    const mat = new THREE.SpriteMaterial({
      map: tex, color: new THREE.Color(0xcfe2ff), transparent: true, opacity: 0,
      depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(36, 2.3, 1);
    sprite.position.set(0, 100, -300);
    sprite.renderOrder = -70;
    skyRoot.add(sprite);
    stars.push({ sprite, mat, active: false, t: 0, dur: 1, start: new THREE.Vector3(), end: new THREE.Vector3() });
  }
  return { stars, next: 2.6, rng: mulberry32(5103) };
}

function launchShootingStar(sys, camera) {
  const s = sys.stars.find((x) => !x.active);
  if (!s) return;
  const rng = sys.rng;
  const fwd = new THREE.Vector3();
  camera.getWorldDirection(fwd);
  fwd.y = 0; fwd.normalize();
  const right = new THREE.Vector3(fwd.z, 0, -fwd.x).normalize();
  const side = (rng() - 0.5) * 1.8;
  const start = fwd.clone().multiplyScalar(0.78).add(right.clone().multiplyScalar(side));
  start.y = 0.30 + rng() * 0.42;
  start.normalize();
  const end = start.clone()
    .add(right.clone().multiplyScalar(0.22 + rng() * 0.20))
    .add(new THREE.Vector3(0, -0.14 - rng() * 0.12, 0))
    .normalize();
  s.start.copy(start); s.end.copy(end);
  s.active = true; s.t = 0; s.dur = 0.75 + rng() * 0.65;
}

function updateShootingStars(sys, time, dt, camera) {
  if (time > sys.next) {
    launchShootingStar(sys, camera);
    sys.next = time + 2.6 + sys.rng() * 4.4;
  }
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const dir = new THREE.Vector3(), motion = new THREE.Vector3();
  for (const s of sys.stars) {
    if (!s.active) { s.mat.opacity = 0; continue; }
    s.t += dt / s.dur;
    const p = clamp(s.t, 0, 1);
    dir.copy(s.start).lerp(s.end, p).normalize();
    s.sprite.position.copy(dir).multiplyScalar(390);
    motion.copy(s.end).sub(s.start);
    const angle = Math.atan2(motion.dot(up), motion.dot(right));
    s.mat.rotation = angle;
    s.mat.opacity = Math.pow(Math.sin(Math.PI * p), 0.65) * 0.95;
    if (s.t >= 1) { s.active = false; s.mat.opacity = 0; }
  }
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------
export function createEnvironment(scene, renderer) {
  const env = {
    dust: [], timeUniforms: [], dpr: Math.min(window.devicePixelRatio || 1, 1.75),
  };
  const mantaTarget = new THREE.Vector3();
  env.dpr = renderer.getPixelRatio();

  const skyRoot = new THREE.Group();
  scene.add(skyRoot);
  const sky = createSkyDome();
  skyRoot.add(sky);
  const stars = createStars();
  skyRoot.add(stars.points);
  const galaxies = createGalaxySprites(skyRoot);
  const shooting = createShootingStars(skyRoot);
  env.skyRoot = skyRoot; env.sky = sky; env.stars = stars; env.galaxies = galaxies; env.shooting = shooting;
  env.timeUniforms.push(sky.material.uniforms.uTime, stars.material.uniforms.uTime);

  const moon = createMoon();
  scene.add(moon.group);
  env.moon = moon;

  const aurora = createAurora();
  scene.add(aurora.group);
  env.aurora = aurora;
  for (const m of aurora.materials) env.timeUniforms.push(m.uniforms.uTime);

  const clouds = createClouds();
  scene.add(clouds.group);
  env.clouds = clouds;
  const mist = createMist(scene);
  env.mist = mist;

  const terrain = createTerrain(scene);
  env.terrain = terrain;

  const water = createWater(scene, renderer, terrain.heightTexture);
  env.water = water;
  env.setReflectScale = water.setReflectScale;
  env.reflStats = water.reflStats;
  env.timeUniforms.push(water.uniforms.uTime);

  const paths = createPaths(scene, env);
  env.paths = paths;

  scatterFlora(scene, env, paths.samples);
  env.starLotus = createStarLotus(scene, env, paths.samples);
  env.koi = createKoi(scene, env);
  env.rising = createRisingLights(scene);
  env.timeUniforms.push(env.rising.material.uniforms.uTime);
  // 远空浮岛在真实相机视角下只露出背光的锥底，观感像黑色三角，故不启用。
  env.skyIslands = [];

  const mantas = createMantas(scene);
  env.mantas = mantas;
  for (const m of mantas) env.timeUniforms.push(m.mat.uniforms.uTime);

  // 材质中的时间与像素比
  env.update = function update(dt, time, camera) {
    for (const u of env.timeUniforms) u.value = time;
    for (const m of moon.ringMats) m.uniforms.uTime.value = time;
    moon.moonMat.uniforms.uTime.value = time;

    skyRoot.position.copy(camera.position);
    for (const d of env.dust) {
      d.material.uniforms.uTime.value = time;
      d.material.uniforms.uDpr.value = renderer.getPixelRatio();
    }
    env.grass.material.uniforms.uTime.value = time;

    // 云层极慢地沿地平线漂移
    for (const c of clouds.clouds) {
      const a = c.angle + time * c.speed;
      c.sprite.position.set(Math.sin(a) * c.R, c.y + Math.sin(time * 0.03 + c.phase) * 1.2, -Math.cos(a) * c.R);
      c.sprite.material.opacity = c.baseOpacity * (0.86 + 0.14 * Math.sin(time * 0.08 + c.phase));
    }
    for (const g of galaxies) {
      g.sprite.material.rotation = g.baseRotation + Math.sin(time * 0.02 + g.baseRotation * 3.0) * 0.08;
    }
    for (const m of mist) {
      m.sprite.position.x = m.x + Math.sin(time * m.sp + m.phase) * m.drift;
      m.sprite.position.z = m.z + Math.cos(time * m.sp * 0.8 + m.phase) * m.drift * 0.5;
      m.sprite.material.opacity = m.op * (0.82 + 0.18 * Math.sin(time * 0.13 + m.phase));
    }
    env.rising.material.uniforms.uDpr.value = renderer.getPixelRatio();
    for (const k of env.koi) {
      const a = k.phase + time * k.speed * k.dir;
      const x = k.cx + Math.cos(a) * k.rx;
      const z = k.cz + Math.sin(a) * k.rz;
      const y = 0.11 + Math.sin(time * 1.4 + k.phase) * 0.025;
      k.group.position.set(x, y, z);
      mantaTarget.set(x - Math.sin(a) * k.rx * k.dir, y, z + Math.cos(a) * k.rz * k.dir);
      k.group.lookAt(mantaTarget);
      k.tailPivot.rotation.y = Math.sin(time * 5.0 + k.phase) * 0.38;
      k.halo.material.opacity = 0.14 + 0.06 * Math.sin(time * 1.5 + k.phase);
    }
    for (const isl of env.skyIslands) {
      isl.group.position.y = isl.baseY + Math.sin(time * 0.12 + isl.phase) * 1.2;
      isl.group.rotation.y += dt * 0.012;
      isl.wfMats[0].opacity = 0.52 + 0.14 * Math.sin(time * 0.6 + isl.phase);
      isl.wfMats[1].opacity = 0.34 + 0.10 * Math.sin(time * 0.7 + isl.phase + 1.5);
    }

    // 星鳐沿着各自的椭圆轨道巡游
    for (const m of mantas) {
      const a = m.phase + time * m.speed;
      const x = m.cx + Math.cos(a) * m.rx;
      const z = m.cz + Math.sin(a) * m.rz;
      const y = m.cy + Math.sin(a * m.yFreq + m.yPhase) * m.yAmp;
      m.group.position.set(x, y, z);
      const tx = -Math.sin(a) * m.rx * m.speed;
      const tz = Math.cos(a) * m.rz * m.speed;
      const ty = Math.cos(a * m.yFreq + m.yPhase) * m.yAmp * m.yFreq * m.speed;
      mantaTarget.set(x + tx, y + ty, z + tz);
      m.group.lookAt(mantaTarget);
      m.group.rotateZ(Math.sin(a * 0.9 + 0.6) * 0.22);
      m.group.rotateX(Math.sin(a * 0.7 + 1.1) * 0.10);
    }

    updateShootingStars(shooting, time, dt, camera);
  };

  env.addRipple = function addRipple(x, z, time, strength = 1) {
    const arr = water.uniforms.uRipples.value;
    const i = water.index++ % arr.length;
    arr[i].set(x, z, time, strength);
  };
  env.setFoot = function setFoot(x, z, strength) {
    water.uniforms.uFoot.value.set(x, z, strength);
  };

  return env;
}
