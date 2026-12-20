// 星汐 · 可复用的梦境道具：发光材质、平台、星碑、水晶、星草与程序化纹理。
import * as THREE from 'three';
import {
  clamp, lerp, smoothstep, mulberry32, fbm2,
} from './terrain.js';

// ---------------------------------------------------------------------------
// 纹理：全部在浏览器里用 Canvas 画出来，不加载任何外部图片。
// ---------------------------------------------------------------------------
function makeCanvasTexture(width, height, draw, { srgb = false, filter = true } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (!filter) {
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearFilter;
  }
  tex.needsUpdate = true;
  return tex;
}

let _glowTexture = null;
export function getGlowTexture() {
  if (_glowTexture) return _glowTexture;
  _glowTexture = makeCanvasTexture(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0.0, 'rgba(255,255,255,1)');
    g.addColorStop(0.10, 'rgba(255,255,255,0.98)');
    g.addColorStop(0.24, 'rgba(255,255,255,0.52)');
    g.addColorStop(0.48, 'rgba(255,255,255,0.16)');
    g.addColorStop(0.76, 'rgba(255,255,255,0.035)');
    g.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
  return _glowTexture;
}

export function makeCloudTexture(seed = 1) {
  return makeCanvasTexture(256, 128, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const nx = (x / w) * 2 - 1, ny = (y / h) * 2 - 1;
        const env = 1 - smoothstep(0.2, 1.0, Math.sqrt(nx * nx * 0.9 + ny * ny * 2.2));
        const n = fbm2(x * 0.022 + seed * 13.1, y * 0.055 + seed * 7.7, 5, Math.floor(seed * 53));
        const wisp = fbm2(x * 0.06 + seed, y * 0.11, 3, Math.floor(seed * 97));
        const a = smoothstep(0.42, 0.72, n * 0.72 + wisp * 0.28) * env;
        const i = (y * w + x) * 4;
        img.data[i] = 255; img.data[i + 1] = 255; img.data[i + 2] = 255;
        img.data[i + 3] = Math.round(clamp(a, 0, 1) * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  });
}

export function makeStreakTexture() {
  return makeCanvasTexture(256, 24, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = x / (w - 1), v = (y / (h - 1)) * 2 - 1;
        const tail = Math.pow(clamp(u, 0, 1), 2.6);
        const head = Math.exp(-Math.pow((u - 0.96) / 0.035, 2));
        const width = 0.26 + 0.52 * Math.pow(u, 2.4);
        const cross = Math.exp(-Math.pow(v / width, 2) * 3.2);
        const a = clamp((tail * 0.75 + head) * cross, 0, 1);
        const i = (y * w + x) * 4;
        img.data[i] = 255; img.data[i + 1] = 255; img.data[i + 2] = 255;
        img.data[i + 3] = Math.round(a * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  });
}

export function makeGalaxyTexture(seed = 1) {
  const rng = mulberry32(seed * 9173 + 11);
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    // 外圈弥散光
    ctx.save(); ctx.translate(w / 2, h / 2); ctx.scale(1, 0.62);
    let g = ctx.createRadialGradient(0, 0, 4, 0, 0, 122);
    g.addColorStop(0, 'rgba(180,205,255,0.42)');
    g.addColorStop(0.3, 'rgba(125,125,255,0.18)');
    g.addColorStop(1, 'rgba(80,70,200,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 122, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    // 两条旋臂
    const cols = ['rgba(130,220,255,', 'rgba(200,150,255,', 'rgba(255,165,225,'];
    for (let arm = 0; arm < 2; arm++) {
      for (let i = 0; i < 280; i++) {
        const t = i / 280;
        const r = 6 + t * 108;
        const a = arm * Math.PI + t * 3.8 + (rng() - 0.5) * 0.32 + Math.sin(t * 8.0) * 0.12;
        const x = w / 2 + Math.cos(a) * r + (rng() - 0.5) * 7;
        const y = h / 2 + Math.sin(a) * r * 0.58 + (rng() - 0.5) * 5;
        const c = cols[Math.floor(rng() * cols.length)];
        const alpha = (1 - t * 0.85) * (0.25 + rng() * 0.55);
        const rad = 1.1 + rng() * 2.6 * (1 - t * 0.4);
        ctx.fillStyle = c + alpha.toFixed(3) + ')';
        ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
      }
    }
    // 亮核
    ctx.save(); ctx.translate(w / 2, h / 2); ctx.scale(1, 0.72);
    g = ctx.createRadialGradient(0, 0, 0, 0, 0, 36);
    g.addColorStop(0, 'rgba(255,246,220,1)');
    g.addColorStop(0.25, 'rgba(255,225,190,0.75)');
    g.addColorStop(0.55, 'rgba(180,170,255,0.32)');
    g.addColorStop(1, 'rgba(120,110,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 36, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    // 亮星点
    for (let i = 0; i < 28; i++) {
      const a = rng() * Math.PI * 2, r = rng() * 104;
      ctx.fillStyle = 'rgba(255,255,255,' + (0.35 + rng() * 0.55).toFixed(3) + ')';
      ctx.beginPath(); ctx.arc(w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r * 0.58, 0.7 + rng() * 1.3, 0, Math.PI * 2); ctx.fill();
    }
  }, { srgb: true });
}

export function makeWaterfallTexture() {
  return makeCanvasTexture(64, 256, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = x / (w - 1), v = y / (h - 1);
        const cx = 0.5 + Math.sin(v * 5.0) * 0.08;
        const width = 0.22 + 0.16 * v;
        const core = Math.exp(-Math.pow((u - cx) / width, 2) * 2.5);
        const streak = 0.55 + 0.45 * Math.sin(u * 34.0 + v * 6.0) * Math.sin(v * 23.0 + u * 9.0);
        const fade = Math.pow(1 - v, 0.8) * (0.4 + 0.6 * Math.min(1, v * 8.0));
        const a = clamp(core * streak * fade * 1.25, 0, 1);
        const i = (y * w + x) * 4;
        img.data[i] = 255; img.data[i + 1] = 255; img.data[i + 2] = 255;
        img.data[i + 3] = Math.round(a * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  });
}

export function makePetalTexture() {
  return makeCanvasTexture(64, 64, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.translate(w / 2, h / 2);
    ctx.rotate(Math.PI / 4);
    const g = ctx.createLinearGradient(0, -25, 0, 25);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,208,242,0.95)');
    g.addColorStop(1, 'rgba(190,140,255,0.68)');
    ctx.beginPath();
    ctx.moveTo(0, -25);
    ctx.bezierCurveTo(19, -17, 20, 8, 0, 25);
    ctx.bezierCurveTo(-20, 8, -19, -17, 0, -25);
    ctx.closePath();
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1; ctx.stroke();
  }, { srgb: true });
}

// ---------------------------------------------------------------------------
// 发光水晶材质：Fresnel 边缘光 + 内部流动的星纹，无需灯光也自带仙气。
// ---------------------------------------------------------------------------
const crystalMaterials = [];
const crystalCache = new Map();

export function createCrystalMaterial(color, intensity = 1) {
  const key = `${color}-${intensity}`;
  if (crystalCache.has(key)) return crystalCache.get(key);
  const c = new THREE.Color(color);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: c },
      uTime: { value: 0 },
      uIntensity: { value: intensity },
    },
    vertexShader: /* glsl */`
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      varying float vWorldY;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewPos = -mv.xyz;
        vWorldY = (modelMatrix * vec4(position, 1.0)).y;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uIntensity;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      varying float vWorldY;
      void main() {
        vec3 n = normalize(vNormalV);
        vec3 v = normalize(vViewPos);
        float fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.0);
        float bands = 0.5 + 0.5 * sin(vWorldY * 2.6 + uTime * 1.25 + n.x * 4.0 + n.z * 2.0);
        vec3 col = uColor * (0.27 + 0.65 * fres + 0.24 * bands);
        col += vec3(0.68, 0.86, 1.0) * pow(fres, 4.0) * 0.85;
        col += uColor * 0.36 * smoothstep(0.58, 1.0, bands);
        gl_FragColor = vec4(col * uIntensity * 1.35, 1.0);
      }
    `,
    side: THREE.DoubleSide,
  });
  crystalCache.set(key, mat);
  crystalMaterials.push(mat);
  return mat;
}

export function updateCrystalMaterials(time) {
  for (let i = 0; i < crystalMaterials.length; i++) crystalMaterials[i].uniforms.uTime.value = time;
}

// ---------------------------------------------------------------------------
// 基础造型辅助
// ---------------------------------------------------------------------------
export function createGlowSprite(color, scale = 2, opacity = 0.6, parent = null) {
  const mat = new THREE.SpriteMaterial({
    map: getGlowTexture(),
    color: new THREE.Color(color),
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const s = new THREE.Sprite(mat);
  s.scale.setScalar(scale);
  if (parent) parent.add(s);
  return s;
}

export function hdrColor(hex, mult = 1) {
  return new THREE.Color(hex).multiplyScalar(mult);
}

/**
 * 沿 Catmull-Rom 曲线生成一根粗细渐变的管子。树干、枝桠、拱门与花茎都用它。
 */
export function taperedTube(points, r0, r1, material, options = {}) {
  const radial = options.radial ?? 8;
  const segments = options.segments ?? Math.max(10, points.length * 9);
  const pts = points.map((p) => (p.isVector3 ? p.clone() : new THREE.Vector3(p[0], p[1], p[2])));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const frames = curve.computeFrenetFrames(segments, false);
  const pos = [], nor = [], uv = [], idx = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const P = curve.getPointAt(t);
    const N = frames.normals[i], B = frames.binormals[i];
    const radius = options.radiusAt ? options.radiusAt(t) : lerp(r0, r1, Math.pow(t, options.power ?? 1));
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const nx = N.x * Math.cos(a) + B.x * Math.sin(a);
      const ny = N.y * Math.cos(a) + B.y * Math.sin(a);
      const nz = N.z * Math.cos(a) + B.z * Math.sin(a);
      pos.push(P.x + nx * radius, P.y + ny * radius, P.z + nz * radius);
      nor.push(nx, ny, nz);
      uv.push(j / radial, t);
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j, b = a + radial + 1, c = a + 1, d = b + 1;
      idx.push(a, b, c, c, b, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  return mesh;
}

export function makeTube(points, r0, r1, material, options = {}) {
  return taperedTube(points, r0, r1, material, options);
}

// ---------------------------------------------------------------------------
// 石台：上面刻着会呼吸的星纹。
// ---------------------------------------------------------------------------
const platformTopVertex = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const platformTopFragment = /* glsl */`
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uGlow;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float a = atan(p.y, p.x);
    float grain = 0.5 + 0.5 * sin(r * 29.0 + sin(a * 7.0) * 0.9) * sin(a * 5.0 - r * 17.0);
    vec3 stone = mix(vec3(0.020, 0.026, 0.070), vec3(0.060, 0.072, 0.170), grain);
    stone += vec3(0.035, 0.025, 0.070) * sin(r * 64.0 + a * 2.0);
    float rings = smoothstep(0.965, 1.0, sin(r * 42.0)) * 0.7
                + smoothstep(0.978, 1.0, sin(r * 17.0 + 1.2)) * 0.8;
    float spokes = smoothstep(0.986, 1.0, abs(cos(a * 12.0)))
                 * smoothstep(0.25, 0.46, r) * (1.0 - smoothstep(0.86, 0.96, r));
    float diamonds = (1.0 - smoothstep(0.0, 0.035, abs(abs(p.x) + abs(p.y) - 0.27)))
                   + (1.0 - smoothstep(0.0, 0.030, abs(abs(p.x) + abs(p.y) - 0.47))) * 0.65;
    float center = 1.0 - smoothstep(0.03, 0.105, r);
    float pulse = 0.72 + 0.28 * sin(uTime * 0.85 + a * 2.0);
    vec3 col = stone * 0.9;
    col += uColor * (rings * 0.34 + spokes * 0.42 + diamonds * 0.72 + center * 1.0) * pulse * uGlow;
    col += uColor * 0.42 * smoothstep(0.80, 1.0, r) * uGlow;
    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createPlatform({ x, z, r, base, color = 0x9ab8ff }, glowTexture = getGlowTexture()) {
  const group = new THREE.Group();
  group.position.set(x, base, z);
  const accent = new THREE.Color(color);

  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x1a214d, roughness: 0.58, metalness: 0.22,
    emissive: new THREE.Color(color).multiplyScalar(0.12), emissiveIntensity: 0.55,
  });
  const baseMesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.035, 0.24, 80, 1), baseMat);
  baseMesh.position.y = 0.12;
  group.add(baseMesh);

  // 侧面的细金边，让石台在夜色里有一道克制的轮廓。
  const lowerRim = new THREE.Mesh(
    new THREE.TorusGeometry(r * 1.032, 0.035, 8, 140),
    new THREE.MeshBasicMaterial({ color: hdrColor(color, 0.9) }),
  );
  lowerRim.rotation.x = Math.PI / 2; lowerRim.position.y = 0.055; group.add(lowerRim);

  const topMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: accent }, uTime: { value: 0 }, uGlow: { value: 1.0 } },
    vertexShader: platformTopVertex,
    fragmentShader: platformTopFragment,
  });
  const top = new THREE.Mesh(new THREE.CircleGeometry(r * 0.965, 96), topMat);
  top.rotation.x = -Math.PI / 2; top.position.y = 0.246; group.add(top);

  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(r * 0.966, 0.055, 10, 150),
    new THREE.MeshBasicMaterial({ color: hdrColor(color, 2.0) }),
  );
  rim.rotation.x = Math.PI / 2; rim.position.y = 0.25; group.add(rim);

  const decal = new THREE.Mesh(
    new THREE.PlaneGeometry(r * 3.4, r * 3.4),
    new THREE.MeshBasicMaterial({
      map: glowTexture, color: accent.clone().multiplyScalar(0.8), transparent: true,
      opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }),
  );
  decal.rotation.x = -Math.PI / 2; decal.position.y = 0.035; group.add(decal);

  return { group, topMat, rim, decal };
}

// ---------------------------------------------------------------------------
// 星碑：未聆听时是一束直通天穹的光，聆听后化作一枚安静的星。
// ---------------------------------------------------------------------------
const beamVertex = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const beamFragment = /* glsl */`
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uSeed;
  varying vec2 vUv;
  void main() {
    float ripple = 0.65 + 0.35 * sin(vUv.y * 58.0 - uTime * 1.7 + uSeed)
                               * sin(vUv.x * 31.4 + uTime * 0.6 + uSeed * 2.0);
    float body = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.85) * smoothstep(0.0, 0.035, vUv.y);
    float a = body * ripple;
    vec3 col = uColor * (0.8 + ripple * 0.7) * a * 1.85 * uIntensity;
    gl_FragColor = vec4(col, a * 0.66 * uIntensity);
  }
`;

export function createBeacon(discovery, baseY) {
  const group = new THREE.Group();
  group.position.set(discovery.x, baseY + 0.05, discovery.z);
  const accent = new THREE.Color(discovery.color);
  const seed = discovery.index * 3.71;

  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x222b5a, roughness: 0.42, metalness: 0.35,
    emissive: accent.clone().multiplyScalar(0.12), emissiveIntensity: 0.7,
  });
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.68, 0.46, 6), stoneMat);
  pedestal.position.y = 0.23; group.add(pedestal);
  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.56, 0.5, 0.12, 6),
    new THREE.MeshBasicMaterial({ color: accent.clone().multiplyScalar(1.35) }),
  );
  cap.position.y = 0.5; group.add(cap);

  const runeRing = new THREE.Mesh(
    new THREE.RingGeometry(0.92, 1.17, 64),
    new THREE.MeshBasicMaterial({
      color: accent.clone().multiplyScalar(1.8), transparent: true, opacity: 0.8,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }),
  );
  runeRing.rotation.x = -Math.PI / 2; runeRing.position.y = 0.035; group.add(runeRing);

  const runeRing2 = new THREE.Mesh(
    new THREE.RingGeometry(1.28, 1.31, 64),
    new THREE.MeshBasicMaterial({
      color: accent.clone().multiplyScalar(1.2), transparent: true, opacity: 0.5,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }),
  );
  runeRing2.rotation.x = -Math.PI / 2; runeRing2.position.y = 0.04; group.add(runeRing2);

  const groundGlow = createGlowSprite(accent, 4.2, 0.36, group);
  groundGlow.material.rotation = 0;
  groundGlow.scale.set(4.4, 4.4, 1);
  groundGlow.position.y = 0.35;
  // Sprite 始终朝向相机；平铺的柔和光斑改用一块贴地平面。
  group.remove(groundGlow);
  const groundPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(4.6, 4.6),
    new THREE.MeshBasicMaterial({
      map: getGlowTexture(), color: accent.clone().multiplyScalar(0.9), transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }),
  );
  groundPlane.rotation.x = -Math.PI / 2; groundPlane.position.y = 0.028; group.add(groundPlane);

  const crystalMat = createCrystalMaterial(discovery.color, 1.5);
  const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.3, 0), crystalMat);
  crystal.scale.set(1, 1.72, 1);
  crystal.position.y = 1.62; group.add(crystal);

  const halo = createGlowSprite(accent, 2.9, 0.72, group);
  halo.position.y = 1.62;

  const orbitRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.66, 0.018, 6, 64),
    new THREE.MeshBasicMaterial({ color: accent.clone().multiplyScalar(1.8) }),
  );
  orbitRing.rotation.x = Math.PI / 2 + 0.25; orbitRing.position.y = 1.62; group.add(orbitRing);

  const beamMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: accent.clone() }, uTime: { value: 0 },
      uIntensity: { value: 0.56 }, uSeed: { value: seed },
    },
    vertexShader: beamVertex, fragmentShader: beamFragment,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.24, 15.5, 12, 1, true), beamMat);
  beam.position.y = 8.0; group.add(beam);

  // 四粒绕星旋转的光尘
  const motes = [];
  for (let i = 0; i < 4; i++) {
    const m = createGlowSprite(accent, 0.34, 0.85, group);
    m.position.y = 1.62;
    motes.push({ sprite: m, phase: i * Math.PI * 0.5 + seed, radius: 0.72 + (i % 2) * 0.22, speed: 0.5 + i * 0.07 });
  }

  return {
    group, crystal, halo, orbitRing, beam, beamMat, runeRing, runeRing2, groundPlane, motes,
    discovery, baseY, currentIntensity: 0.56,
    update(time, dt, discovered, near) {
      beamMat.uniforms.uTime.value = time;
      const target = discovered ? 0.07 : (near ? 0.86 : 0.56);
      this.currentIntensity += (target - this.currentIntensity) * (1 - Math.exp(-dt * 2.2));
      beamMat.uniforms.uIntensity.value = this.currentIntensity;
      const bob = Math.sin(time * 1.1 + seed) * 0.11;
      crystal.position.y = 1.62 + bob;
      crystal.rotation.y = time * 0.42 + seed;
      crystal.rotation.z = Math.sin(time * 0.35 + seed) * 0.14;
      halo.position.y = 1.62 + bob;
      const pulse = 0.82 + 0.18 * Math.sin(time * 1.7 + seed);
      halo.material.opacity = (discovered ? 0.42 : 0.7) * pulse;
      halo.scale.setScalar(discovered ? 2.2 : 2.9 + 0.15 * Math.sin(time * 1.2 + seed));
      orbitRing.position.y = 1.62 + bob;
      orbitRing.rotation.y = time * 0.5;
      orbitRing.rotation.z = Math.sin(time * 0.33 + seed) * 0.2;
      runeRing.rotation.z = time * 0.08;
      runeRing2.rotation.z = -time * 0.12;
      runeRing.material.opacity = discovered ? 0.42 : 0.72 + 0.2 * Math.sin(time * 1.4 + seed);
      groundPlane.material.opacity = discovered ? 0.28 : 0.46 + 0.08 * Math.sin(time * 1.1 + seed);
      for (const m of motes) {
        const a = time * m.speed + m.phase;
        m.sprite.position.set(Math.cos(a) * m.radius, 1.62 + bob + Math.sin(a * 1.7 + m.phase) * 0.28, Math.sin(a) * m.radius);
        m.sprite.material.opacity = discovered ? 0.35 : 0.7 + 0.25 * Math.sin(a * 2.0);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// 星草：一整片合并成一次绘制，用顶点着色器轻轻摆动。
// ---------------------------------------------------------------------------
const grassVertex = /* glsl */`
  uniform float uTime;
  attribute vec3 color;
  attribute float aPhase;
  attribute float aHeight;
  varying vec3 vColor;
  varying float vHeight;
  void main() {
    vColor = color;
    vHeight = aHeight;
    vec3 p = position;
    float sway = sin(uTime * 1.15 + aPhase + p.x * 0.25 + p.z * 0.19);
    float sway2 = cos(uTime * 0.8 + aPhase * 1.7 + p.z * 0.23);
    p.x += (sway * 0.16 + sway2 * 0.04) * aHeight * aHeight;
    p.z += (sway2 * 0.10) * aHeight * aHeight;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;
const grassFragment = /* glsl */`
  varying vec3 vColor;
  varying float vHeight;
  void main() {
    vec3 col = vColor * (0.46 + 0.58 * vHeight);
    float alpha = smoothstep(0.0, 0.15, vHeight) * 0.86;
    gl_FragColor = vec4(col, alpha);
  }
`;

export function createGrass(samples, glowTexture = getGlowTexture()) {
  const pos = [], col = [], phase = [], hgt = [];
  for (const s of samples) {
    const c = s.color;
    for (let k = 0; k < 2; k++) {
      const a = s.angle + k * Math.PI / 2;
      const dx = Math.cos(a) * s.width, dz = Math.sin(a) * s.width;
      const leanX = Math.cos(a + 1.1) * s.height * 0.12, leanZ = Math.sin(a + 1.1) * s.height * 0.12;
      // 每片草叶由两个交叉的三角形组成，从任何角度看都不会消失。
      pos.push(s.x - dx, s.y, s.z - dz, s.x + dx, s.y, s.z + dz, s.x + leanX, s.y + s.height, s.z + leanZ);
      const base = c.clone().multiplyScalar(0.3), tip = c.clone().multiplyScalar(1.55);
      col.push(base.r, base.g, base.b, base.r, base.g, base.b, tip.r, tip.g, tip.b);
      phase.push(s.phase, s.phase, s.phase);
      hgt.push(0, 0, 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aPhase', new THREE.Float32BufferAttribute(phase, 1));
  g.setAttribute('aHeight', new THREE.Float32BufferAttribute(hgt, 1));
  g.computeBoundingSphere();
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: grassVertex, fragmentShader: grassFragment,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return { mesh, material: mat };
}

// ---------------------------------------------------------------------------
// 通用粒子着色器：星尘、萤火、花瓣光点都能共用。
// ---------------------------------------------------------------------------
const dustVertex = /* glsl */`
  uniform float uTime;
  uniform float uDpr;
  uniform float uSizeScale;
  uniform float uDrift;
  uniform float uTwinkle;
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec3 p = position;
    float ph = aPhase;
    p.x += sin(uTime * 0.17 + ph * 1.7) * uDrift;
    p.y += sin(uTime * 0.24 + ph) * uDrift * 0.62;
    p.z += cos(uTime * 0.13 + ph * 2.3) * uDrift;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float dist = max(1.0, -mv.z);
    gl_PointSize = clamp(aSize * uSizeScale * uDpr * (190.0 / dist), 1.0, 42.0 * uDpr);
    float tw = 1.0 - uTwinkle * (0.5 + 0.5 * sin(uTime * (0.8 + fract(ph) * 1.4) + ph * 5.0));
    vColor = aColor;
    vAlpha = tw;
  }
`;
const dustFragment = /* glsl */`
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float core = exp(-r2 * 7.5);
    float halo = exp(-r2 * 2.1) * 0.24;
    float alpha = (core + halo) * vAlpha;
    gl_FragColor = vec4(vColor * (0.65 + core * 1.7), alpha);
  }
`;

export function createDustPoints(items, { sizeScale = 1, drift = 0.5, twinkle = 0.4 } = {}) {
  const n = items.length;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const size = new Float32Array(n), phase = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const it = items[i];
    pos[i * 3] = it.x; pos[i * 3 + 1] = it.y; pos[i * 3 + 2] = it.z;
    const c = it.color;
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    size[i] = it.size ?? 1.0;
    phase[i] = it.phase ?? (i * 2.399963);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uDpr: { value: 1 }, uSizeScale: { value: sizeScale },
      uDrift: { value: drift }, uTwinkle: { value: twinkle },
    },
    vertexShader: dustVertex, fragmentShader: dustFragment,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(g, mat);
  points.frustumCulled = false;
  return { points, material: mat, geometry: g };
}

// ---------------------------------------------------------------------------
// 几组小工具
// ---------------------------------------------------------------------------
export function ringBasis(angle, radius) {
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
}

export function randomAround(rng, x, z, radius) {
  const a = rng() * Math.PI * 2;
  const r = Math.sqrt(rng()) * radius;
  return [x + Math.cos(a) * r, z + Math.sin(a) * r];
}

export function disposeObject(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => { if (m && m.dispose) m.dispose(); });
    }
  });
}
