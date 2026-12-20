// 星汐 · 五处星迹与沿途的梦境建筑。
import * as THREE from 'three';
import {
  DISCOVERIES, PLATFORMS, ISLANDS, heightAt, smoothstep, clamp, lerp, mulberry32,
} from './terrain.js';
import {
  createPlatform, createBeacon, createGlowSprite, hdrColor, makeTube, createCrystalMaterial,
  getGlowTexture, createDustPoints, makePetalTexture,
} from './props.js';

function basicHDR(hex, mult = 1, opts = {}) {
  return new THREE.MeshBasicMaterial({ color: hdrColor(hex, mult), ...opts });
}

function addLine(parent, pts, material) {
  const g = new THREE.BufferGeometry().setFromPoints(pts.map((p) => (p.isVector3 ? p : new THREE.Vector3(p[0], p[1], p[2]))));
  const line = new THREE.Line(g, material);
  parent.add(line);
  return line;
}

function weightedColor(rng, list) {
  let sum = 0;
  for (const [, w] of list) sum += w;
  let r = rng() * sum;
  for (const [hex, w] of list) { r -= w; if (r <= 0) return new THREE.Color(hex); }
  return new THREE.Color(list[0][0]);
}

// ---------------------------------------------------------------------------
// 初醒之门：两道向彼此生长的月白弧线
// ---------------------------------------------------------------------------
function createArch(scene) {
  const baseY = PLATFORMS[0].base + 0.24;
  const group = new THREE.Group();
  group.position.set(0, baseY, 15.5);
  scene.add(group);

  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x46549a, roughness: 0.36, metalness: 0.42,
    emissive: 0x3444a2, emissiveIntensity: 0.75, side: THREE.DoubleSide,
  });
  const left = [
    [-2.65, 0, 0], [-2.58, 0.98, 0.04], [-2.28, 2.02, 0.0], [-1.65, 2.96, 0.0], [-0.82, 3.68, 0.0], [0.0, 4.06, 0.0],
  ];
  const mirror = (pts) => pts.map(([x, y, z]) => [-x, y, z]);
  group.add(makeTube(left, 0.20, 0.055, stoneMat, { segments: 64, radial: 10 }));
  group.add(makeTube(mirror(left), 0.20, 0.055, stoneMat, { segments: 64, radial: 10 }));

  const veinMat = basicHDR(0x7de8ff, 1.7);
  for (const side of [1, -1]) {
    const pts = left.map(([x, y, z], i) => [x * 0.955 * side, y + 0.04, z + 0.21 + (i === left.length - 1 ? 0 : 0)]);
    pts[pts.length - 1][0] = 0; pts[pts.length - 1][1] = 3.93;
    group.add(makeTube(pts, 0.022, 0.018, veinMat, { segments: 72, radial: 5 }));
  }

  const topMat = createCrystalMaterial(0xffe4b0, 1.5);
  const topStar = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), topMat);
  topStar.scale.set(1, 1.8, 1); topStar.position.set(0, 4.30, 0.05); group.add(topStar);
  const topHalo = createGlowSprite(0xffdda2, 2.8, 0.65, group);
  topHalo.position.set(0, 4.30, 0.05);

  // 门边垂下的两盏小灯
  const stringMat = new THREE.MeshBasicMaterial({ color: 0x9aacd8, transparent: true, opacity: 0.45 });
  const lanternMats = [];
  for (const sx of [-1, 1]) {
    const x = sx * 1.72, yTop = 2.92;
    const len = 0.52;
    const str = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, len, 5), stringMat);
    str.position.set(x, yTop - len / 2, 0.08); group.add(str);
    const lm = basicHDR(0xffd998, 2.0);
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 10), lm);
    orb.position.set(x, yTop - len - 0.08, 0.08); group.add(orb);
    const gl = createGlowSprite(0xffd28b, 1.7, 0.65, group);
    gl.position.copy(orb.position);
    lanternMats.push(gl.material);
  }

  return {
    group,
    update(time) {
      topStar.rotation.y = time * 0.32;
      topStar.position.y = 4.30 + Math.sin(time * 0.9) * 0.07;
      topHalo.position.y = topStar.position.y;
      topHalo.material.opacity = 0.55 + 0.12 * Math.sin(time * 1.3);
      lanternMats.forEach((m, i) => { m.opacity = 0.55 + 0.14 * Math.sin(time * 1.5 + i * 1.8); });
    },
  };
}

// ---------------------------------------------------------------------------
// 月汀：一弯搁在湖心的月亮
// ---------------------------------------------------------------------------
function crescentShape(R, r, d) {
  const x = (R * R - r * r + d * d) / (2 * d);
  const y = Math.sqrt(Math.max(0, R * R - x * x));
  const theta = Math.atan2(y, x);
  const phi = Math.acos(clamp((x - d) / r, -1, 1));
  const s = new THREE.Shape();
  s.absarc(0, 0, R, theta, Math.PI * 2 - theta, false);
  s.absarc(d, 0, r, -phi, -(Math.PI * 2 - phi), true);
  s.closePath();
  return s;
}

function createHeart(scene) {
  const pf = PLATFORMS[1];
  const group = new THREE.Group();
  group.position.set(pf.x, pf.base + 0.24, pf.z);
  scene.add(group);

  const pedMat = new THREE.MeshStandardMaterial({
    color: 0x262d61, roughness: 0.44, metalness: 0.35,
    emissive: 0x1d2b70, emissiveIntensity: 0.6,
  });
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.28, 0.48, 40), pedMat);
  ped.position.y = 0.24; group.add(ped);
  const ringA = new THREE.Mesh(new THREE.TorusGeometry(1.02, 0.045, 8, 100), basicHDR(0xffdda5, 1.6));
  ringA.rotation.x = Math.PI / 2; ringA.position.y = 0.5; group.add(ringA);

  const shape = crescentShape(1.55, 1.31, 0.68);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.34, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.055,
    bevelSegments: 2, curveSegments: 72,
  });
  geo.translate(0, 0, -0.17);
  geo.computeVertexNormals();
  const crescent = new THREE.Mesh(geo, createCrystalMaterial(0xffe2ae, 1.08));
  crescent.scale.setScalar(1.26);
  crescent.position.set(0.1, 2.72, 0);
  group.add(crescent);

  const halo = createGlowSprite(0xffd296, 9.0, 0.40, group);
  halo.position.set(0.1, 2.95, -0.55);
  const halo2 = createGlowSprite(0x8aabff, 5.2, 0.28, group);
  halo2.position.set(0.0, 2.95, -0.7);

  const ringMat = basicHDR(0x98c7ff, 1.45, { transparent: true, opacity: 0.56 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.58, 0.024, 6, 140), ringMat);
  ring.position.set(0.05, 2.95, -0.58); group.add(ring);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(2.98, 0.013, 5, 140), basicHDR(0xffdfaa, 1.1, { transparent: true, opacity: 0.42 }));
  ring2.position.set(0.05, 2.95, -0.62); group.add(ring2);

  const decal = new THREE.Mesh(
    new THREE.PlaneGeometry(12.5, 12.5),
    new THREE.MeshBasicMaterial({
      map: getGlowTexture(), color: new THREE.Color(0xffd798), transparent: true, opacity: 0.28,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }),
  );
  decal.rotation.x = -Math.PI / 2; decal.position.y = 0.03; group.add(decal);

  // 绕着新月缓缓游动的光点
  const motes = [];
  const rng = mulberry32(9921);
  for (let i = 0; i < 6; i++) {
    const m = createGlowSprite(i % 2 ? 0x8be7ff : 0xffdfa5, 0.45, 0.8, group);
    motes.push({ sprite: m, phase: i * 1.05 + 0.3, radius: 2.05 + rng() * 0.9, y: 2.4 + rng() * 1.6, speed: 0.25 + rng() * 0.18 });
  }

  return {
    group,
    update(time) {
      crescent.rotation.y = Math.sin(time * 0.24) * 0.22;
      crescent.position.y = 2.72 + Math.sin(time * 0.7) * 0.05;
      halo.position.y = 2.95 + Math.sin(time * 0.7) * 0.05;
      halo.material.opacity = 0.34 + 0.08 * Math.sin(time * 0.9);
      ring.rotation.z = time * 0.045;
      ring2.rotation.z = -time * 0.035;
      for (const m of motes) {
        const a = time * m.speed + m.phase;
        m.sprite.position.set(Math.cos(a) * m.radius, m.y + Math.sin(a * 1.6 + m.phase) * 0.24, Math.sin(a) * m.radius * 0.55);
        m.sprite.material.opacity = 0.55 + 0.25 * Math.sin(a * 2.0 + m.phase);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// 萤梦树
// ---------------------------------------------------------------------------
function createLumenTree(scene, env, rng) {
  const pf = PLATFORMS[2];
  const group = new THREE.Group();
  group.position.set(pf.x, pf.base + 0.24, pf.z);
  scene.add(group);

  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x0c1337, roughness: 0.80, metalness: 0.16,
    emissive: 0x201553, emissiveIntensity: 0.46, side: THREE.DoubleSide,
  });
  const trunkPts = [
    new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.38, 1.7, 0.16), new THREE.Vector3(-0.24, 3.3, 0.04),
    new THREE.Vector3(0.26, 5.0, -0.16), new THREE.Vector3(0.06, 6.5, 0.05), new THREE.Vector3(0, 7.4, 0),
  ];
  const trunkCurve = new THREE.CatmullRomCurve3(trunkPts, false, 'centripetal');
  group.add(makeTube(trunkPts, 0.92, 0.36, woodMat, { segments: 54, radial: 12 }));

  // 树根
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.35 + rng() * 0.25;
    const ca = Math.cos(a), sa = Math.sin(a);
    const pts = [
      [ca * 0.45, 0.28, sa * 0.45], [ca * 1.15, 0.18, sa * 1.15],
      [ca * 1.8 + Math.sin(a * 3) * 0.15, 0.08, sa * 1.8 + Math.cos(a * 2) * 0.15], [ca * 2.65, 0.04, sa * 2.65],
    ];
    group.add(makeTube(pts, 0.34, 0.035, woodMat, { segments: 28, radial: 8 }));
  }

  // 树冠的光团中心
  const canopy = [
    { p: [4.4, 9.3, 0.8], s: 2.6 }, { p: [-4.0, 9.8, 1.2], s: 2.7 }, { p: [1.2, 10.8, -3.2], s: 2.5 },
    { p: [-1.8, 9.7, 3.8], s: 2.6 }, { p: [2.9, 8.8, 3.6], s: 2.4 }, { p: [-3.2, 8.7, -3.4], s: 2.4 },
    { p: [0.1, 11.6, 0.2], s: 2.9 }, { p: [5.1, 8.3, -1.8], s: 2.2 }, { p: [-5.0, 8.5, -1.5], s: 2.3 },
    { p: [3.6, 11.3, -1.5], s: 2.5 }, { p: [-3.1, 11.1, -1.0], s: 2.4 }, { p: [0.2, 10.5, 1.9], s: 2.4 },
  ];
  for (let i = 0; i < canopy.length; i++) {
    const c = canopy[i];
    const yStart = 4.15 + (i % 4) * 0.68;
    const sp = trunkCurve.getPointAt(clamp(yStart / 7.4, 0.05, 0.98));
    const pts = [
      [sp.x, yStart, sp.z], [c.p[0] * 0.40, yStart + 0.55, c.p[2] * 0.40],
      [c.p[0] * 0.80, c.p[1] - 0.78, c.p[2] * 0.80], [c.p[0], c.p[1] - 0.20, c.p[2]],
    ];
    group.add(makeTube(pts, 0.30, 0.04, woodMat, { segments: 34, radial: 8 }));
    // 一条细细的侧枝
    const sub = [
      [c.p[0] * 0.72, c.p[1] - 0.8, c.p[2] * 0.72],
      [c.p[0] * 1.02 + 0.3, c.p[1] - 0.4, c.p[2] * 0.85 - 0.25],
      [c.p[0] * 1.15, c.p[1] - 0.1, c.p[2] * 0.9 + 0.3],
    ];
    group.add(makeTube(sub, 0.12, 0.025, woodMat, { segments: 20, radial: 6 }));
  }

  // 沿着树干流动的星光叶脉
  const veinMat = basicHDR(0x6ee7ff, 1.75);
  for (const phase of [0, Math.PI]) {
    const pts = [];
    for (let k = 0; k <= 30; k++) {
      const t = 0.06 + (k / 30) * 0.80;
      const P = trunkCurve.getPointAt(t);
      const rad = lerp(0.92, 0.36, t) + 0.045;
      const ang = t * Math.PI * 7 + phase;
      pts.push(new THREE.Vector3(P.x + Math.cos(ang) * rad, P.y, P.z + Math.sin(ang) * rad));
    }
    group.add(makeTube(pts, 0.028, 0.021, veinMat, { segments: 100, radial: 5 }));
  }

  // 树冠的柔光云团
  const canopySprites = [];
  for (let i = 0; i < canopy.length; i++) {
    const c = canopy[i];
    const defs = [
      [0x54d5ff, c.s * 3.7, 0.235, [0, 0, 0]],
      [0xaa85ff, c.s * 2.8, 0.19, [0.9, -0.3, 0.5]],
      [0xff96d8, c.s * 2.2, 0.15, [-0.6, 0.2, -0.6]],
    ];
    for (const [hex, scale, op, off] of defs) {
      const sp = createGlowSprite(hex, scale, op, group);
      sp.position.set(c.p[0] + off[0], c.p[1] + off[1], c.p[2] + off[2]);
      canopySprites.push({ sprite: sp, base: op, phase: i * 0.8 + off[0] });
    }
  }
  const topHaze = createGlowSprite(0x5b9cff, 30, 0.18, group);
  topHaze.position.set(0, 9.6, 0);

  // 繁花：上千枚细小的光点，像一团悬浮的星尘
  const blossomPalette = [[0x7fe9ff, 35], [0xc4a7ff, 28], [0xffa7df, 22], [0xfff3d8, 10], [0xffdf9f, 5]];
  const blossomItems = [];
  for (const c of canopy) {
    for (let k = 0; k < 150; k++) {
      const ang = rng() * Math.PI * 2;
      const rr = Math.pow(rng(), 0.62) * c.s * 1.22;
      const x = c.p[0] + Math.cos(ang) * rr;
      const z = c.p[2] + Math.sin(ang) * rr * 0.9;
      const y = c.p[1] + (rng() - 0.5) * c.s * 0.95 + Math.sin(ang * 2.0) * 0.3;
      blossomItems.push({
        x: group.position.x + x, y: group.position.y + y, z: group.position.z + z,
        color: weightedColor(rng, blossomPalette).multiplyScalar(0.9 + rng() * 0.7),
        size: 0.36 + rng() * 0.9, phase: rng() * 60,
      });
    }
  }
  const blossoms = createDustPoints(blossomItems, { sizeScale: 1.0, drift: 0.2, twinkle: 0.55 });
  scene.add(blossoms.points);
  env.dust.push(blossoms);

  // 垂落的光丝
  const strandMats = [];
  const strandColors = [0x8ceaff, 0xffa6df, 0xffe1a7, 0xc5a6ff];
  for (let k = 0; k < 26; k++) {
    const c = canopy[Math.floor(rng() * canopy.length)];
    const start = new THREE.Vector3(c.p[0] + (rng() - 0.5) * 1.6, c.p[1] - 0.25, c.p[2] + (rng() - 0.5) * 1.6);
    const drop = 2.2 + rng() * 3.2;
    const end = new THREE.Vector3(start.x + (rng() - 0.5) * 0.8, start.y - drop, start.z + (rng() - 0.5) * 0.8);
    const mid = start.clone().lerp(end, 0.5).add(new THREE.Vector3((rng() - 0.5) * 0.35, 0, (rng() - 0.5) * 0.35));
    const sm = basicHDR(strandColors[k % 4], 1.2, { transparent: true, opacity: 0.40, blending: THREE.AdditiveBlending, depthWrite: false });
    strandMats.push(sm);
    addLine(group, [start, mid, end], sm);
    const tip = createGlowSprite(strandColors[k % 4], 0.5 + rng() * 0.4, 0.85, group);
    tip.position.copy(end);
  }

  // 落花
  const petalCount = 220;
  const petalPos = new Float32Array(petalCount * 3);
  const petalCol = new Float32Array(petalCount * 3);
  const petals = [];
  const petalTex = makePetalTexture();
  const petalPalette = [0xffe8ff, 0xffbfe9, 0xc9b4ff, 0xa8e7ff];
  for (let i = 0; i < petalCount; i++) {
    const c = new THREE.Color(petalPalette[Math.floor(rng() * petalPalette.length)]).multiplyScalar(1.25);
    petalCol[i * 3] = c.r; petalCol[i * 3 + 1] = c.g; petalCol[i * 3 + 2] = c.b;
    petals.push({
      angle: rng() * Math.PI * 2, radius: 0.6 + rng() * 7.2, phase: rng() * 12,
      speed: 0.25 + rng() * 0.32, sway: 0.4 + rng() * 0.6, yOffset: rng() * 2.2,
    });
  }
  const petalGeo = new THREE.BufferGeometry();
  petalGeo.setAttribute('position', new THREE.BufferAttribute(petalPos, 3));
  petalGeo.setAttribute('color', new THREE.BufferAttribute(petalCol, 3));
  const petalMat = new THREE.PointsMaterial({
    map: petalTex, size: 0.20, sizeAttenuation: true, transparent: true, opacity: 0.95,
    depthWrite: false, alphaTest: 0.015, vertexColors: true, blending: THREE.NormalBlending, toneMapped: false,
  });
  const petalPoints = new THREE.Points(petalGeo, petalMat);
  petalPoints.frustumCulled = false;
  scene.add(petalPoints);

  // 树冠与树干间游走的萤火
  const fireItems = [];
  for (let i = 0; i < 150; i++) {
    const a = rng() * Math.PI * 2, rr = 1.4 + rng() * 7.4;
    const y = 0.7 + Math.pow(rng(), 0.8) * 9.2;
    const col = [0xffe2a0, 0x8fe8ff, 0xffa6de, 0xc4a7ff][i % 4];
    fireItems.push({
      x: group.position.x + Math.cos(a) * rr, y: group.position.y + y, z: group.position.z + Math.sin(a) * rr,
      color: new THREE.Color(col).multiplyScalar(1.05), size: 0.42 + rng() * 0.58, phase: rng() * 60,
    });
  }
  const fireflies = createDustPoints(fireItems, { sizeScale: 0.9, drift: 0.55, twinkle: 0.62 });
  scene.add(fireflies.points);
  env.dust.push(fireflies);

  // 树下的光池
  const groundGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.MeshBasicMaterial({
      map: getGlowTexture(), color: new THREE.Color(0x3d9dff), transparent: true, opacity: 0.30,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }),
  );
  groundGlow.rotation.x = -Math.PI / 2; groundGlow.position.y = 0.03; group.add(groundGlow);

  // 树下的小灯菇
  for (let i = 0; i < 8; i++) {
    const a = i * 0.82 + rng() * 0.25, r = 2.9 + rng() * 0.6;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.06, 0.28, 6), basicHDR(0xa6b8e8, 0.7));
    stem.position.set(x, 0.14, z); group.add(stem);
    const col = i % 3 === 0 ? 0xffa6dc : i % 3 === 1 ? 0x83e7ff : 0xffe1a0;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), basicHDR(col, 1.9));
    cap.scale.y = 0.55; cap.position.set(x, 0.31, z); group.add(cap);
    const gl = createGlowSprite(col, 0.85, 0.55, group);
    gl.position.set(x, 0.36, z);
  }

  return {
    group,
    petals, petalGeo, petalPos, petalCount,
    update(time) {
      for (const s of canopySprites) {
        s.sprite.material.opacity = s.base * (0.85 + 0.15 * Math.sin(time * 0.55 + s.phase));
      }
      topHaze.material.opacity = 0.155 + 0.04 * Math.sin(time * 0.4);
      groundGlow.material.opacity = 0.27 + 0.04 * Math.sin(time * 0.6);
      for (let i = 0; i < petalCount; i++) {
        const p = petals[i];
        const fall = ((time * p.speed + p.phase) % 10.5);
        const y = 9.6 - fall + p.yOffset * 0.15;
        const ang = p.angle + time * 0.10 + Math.sin(time * 0.4 + p.phase) * 0.28;
        const r = p.radius * (0.82 + 0.18 * Math.sin(time * 0.35 + p.phase * 1.7)) + Math.sin(time * 0.7 + p.phase) * p.sway * 0.3;
        const x = Math.cos(ang) * r, z = Math.sin(ang) * r * 0.9;
        petalPos[i * 3] = group.position.x + x;
        petalPos[i * 3 + 1] = group.position.y + y;
        petalPos[i * 3 + 2] = group.position.z + z;
      }
      petalGeo.attributes.position.needsUpdate = true;
    },
  };
}

// ---------------------------------------------------------------------------
// 风铃原
// ---------------------------------------------------------------------------
function createChimes(scene, env, rng) {
  const pf = PLATFORMS[3];
  const group = new THREE.Group();
  group.position.set(pf.x, pf.base + 0.24, pf.z);
  scene.add(group);

  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x343c7d, roughness: 0.36, metalness: 0.62,
    emissive: 0x293779, emissiveIntensity: 0.55, side: THREE.DoubleSide,
  });
  const stringMat = new THREE.MeshBasicMaterial({ color: 0xa9b9e6, transparent: true, opacity: 0.48 });
  const crystalColors = [0x8ae8ff, 0xc4a4ff, 0xffa6da, 0xffe2aa];
  const pivots = [];
  const poleCount = 7, poleR = 2.82;
  for (let i = 0; i < poleCount; i++) {
    const a = (i / poleCount) * Math.PI * 2 + 0.28;
    const ca = Math.cos(a), sa = Math.sin(a);
    const bx = ca * poleR, bz = sa * poleR;
    const pts = [
      [bx, 0, bz], [bx * 1.035, 1.5, bz * 1.035], [bx * 1.035, 2.9, bz * 1.035],
      [bx * 0.93, 3.76, bz * 0.93], [bx * 0.75, 4.15, bz * 0.75], [bx * 0.54, 4.26, bz * 0.54],
    ];
    group.add(makeTube(pts, 0.13, 0.032, metalMat, { segments: 52, radial: 9 }));
    const T = new THREE.Vector3(bx * 0.54, 4.24, bz * 0.54);
    const tangentX = -sa, tangentZ = ca;
    const offsets = [
      [0, -0.04, 0], [tangentX * 0.28, -0.10, tangentZ * 0.28], [-tangentX * 0.22, -0.11, -tangentZ * 0.22],
    ];
    for (let k = 0; k < 3; k++) {
      const len = (k === 0 ? 1.5 : k === 1 ? 0.95 : 1.95) + rng() * 0.42;
      const pivot = new THREE.Group();
      pivot.position.set(T.x + offsets[k][0], T.y + offsets[k][1], T.z + offsets[k][2]);
      group.add(pivot);
      const str = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, len, 5), stringMat);
      str.position.y = -len / 2; pivot.add(str);
      const ci = (i + k + (i % 2)) % crystalColors.length;
      const cm = createCrystalMaterial(crystalColors[ci], 1.36);
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.15, 0), cm);
      crystal.scale.set(1, 2.8, 1); crystal.position.y = -len - 0.08; pivot.add(crystal);
      const gl = createGlowSprite(crystalColors[ci], 1.15, 0.62, pivot);
      gl.position.y = -len - 0.08;
      pivots.push({
        pivot, crystal, glow: gl, phase: rng() * 10, speed: 0.75 + rng() * 0.55,
        base: 0.016 + rng() * 0.02, amp: 0.07 + rng() * 0.05,
      });
    }
    const topGlow = createGlowSprite(crystalColors[i % 4], 0.9, 0.4, group);
    topGlow.position.set(T.x, T.y + 0.12, T.z);
  }

  // 中央的星音水晶
  const pedMat = new THREE.MeshStandardMaterial({
    color: 0x283067, roughness: 0.42, metalness: 0.38,
    emissive: 0x2b2f7a, emissiveIntensity: 0.6,
  });
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 1.0, 0.36, 36), pedMat);
  ped.position.y = 0.18; group.add(ped);
  const pedRim = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.035, 8, 72), basicHDR(0xffdca5, 1.5));
  pedRim.rotation.x = Math.PI / 2; pedRim.position.y = 0.38; group.add(pedRim);
  const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.25, 0), createCrystalMaterial(0xffe3b1, 1.45));
  orb.scale.set(1, 1.65, 1); orb.position.y = 1.55; group.add(orb);
  const orbHalo = createGlowSprite(0xffd89e, 3.0, 0.62, group);
  orbHalo.position.y = 1.55;
  const orbRings = [];
  for (let i = 0; i < 2; i++) {
    const rm = new THREE.Mesh(
      new THREE.TorusGeometry(0.95 + i * 0.28, 0.022, 6, 80),
      basicHDR(i ? 0x8fe6ff : 0xffdca3, 1.4, { transparent: true, opacity: 0.68 }),
    );
    rm.position.y = 1.55; rm.rotation.x = Math.PI / 2 + (i ? 0.36 : -0.25); rm.rotation.z = i * 0.6;
    group.add(rm); orbRings.push(rm);
  }

  // 风的形状：三条细光线
  const ribbons = new THREE.Group();
  group.add(ribbons);
  const ribbonMats = [];
  for (let k = 0; k < 3; k++) {
    const pts = [];
    const R = 3.15 + k * 0.45, yb = 2.4 + k * 0.55;
    for (let j = 0; j < 72; j++) {
      const a = (j / 71) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * R, yb + Math.sin(a * 3.0 + k * 1.4) * 0.42, Math.sin(a) * R));
    }
    const mat = basicHDR(k === 1 ? 0xffb1dd : 0x86e7ff, 1.15, {
      transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    ribbonMats.push(mat);
    addLine(ribbons, pts, mat);
  }

  const decal = new THREE.Mesh(
    new THREE.PlaneGeometry(12.5, 12.5),
    new THREE.MeshBasicMaterial({
      map: getGlowTexture(), color: new THREE.Color(0xffa8d8), transparent: true, opacity: 0.26,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }),
  );
  decal.rotation.x = -Math.PI / 2; decal.position.y = 0.03; group.add(decal);

  return {
    group, centerWorld: new THREE.Vector3(pf.x, pf.base + 1.5, pf.z),
    update(time, dt, playerPos) {
      const d = Math.hypot(playerPos.x - pf.x, playerPos.z - pf.z);
      const near = 1 - smoothstep(4.2, 12.5, d);
      for (const p of pivots) {
        const amp = p.base + p.amp * near;
        p.pivot.rotation.z = Math.sin(time * p.speed + p.phase) * amp;
        p.pivot.rotation.x = Math.sin(time * p.speed * 0.73 + p.phase * 1.4) * amp * 0.62;
        p.crystal.rotation.y = time * 0.36 + p.phase;
        p.glow.material.opacity = 0.5 + 0.25 * near + 0.1 * Math.sin(time * 1.6 + p.phase);
      }
      orb.position.y = 1.55 + Math.sin(time * 1.05) * 0.10;
      orb.rotation.y = time * 0.4;
      orbHalo.position.y = orb.position.y;
      orbHalo.material.opacity = 0.52 + 0.16 * Math.sin(time * 1.4);
      orbRings[0].rotation.z = time * 0.28; orbRings[1].rotation.z = -time * 0.21;
      ribbons.rotation.y = time * 0.045;
      ribbonMats.forEach((m, i) => { m.opacity = 0.10 + 0.12 * near + 0.04 * Math.sin(time * 0.8 + i); });
      decal.material.opacity = 0.23 + 0.05 * Math.sin(time * 0.7) + 0.06 * near;
    },
  };
}

// ---------------------------------------------------------------------------
// 眠星仪
// ---------------------------------------------------------------------------
function createOrrery(scene, env, rng) {
  const pf = PLATFORMS[4];
  const group = new THREE.Group();
  group.position.set(pf.x, pf.base + 0.24, pf.z);
  scene.add(group);

  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x242b60, roughness: 0.42, metalness: 0.42,
    emissive: 0x202c75, emissiveIntensity: 0.6,
  });
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.52, 1.08, 8), stoneMat);
  ped.position.y = 0.54; group.add(ped);
  const baseRing = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.05, 8, 96), basicHDR(0xffdfa8, 1.5));
  baseRing.rotation.x = Math.PI / 2; baseRing.position.y = 1.1; group.add(baseRing);
  const baseRing2 = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.03, 6, 96), basicHDR(0x8fe8ff, 1.25));
  baseRing2.rotation.x = Math.PI / 2; baseRing2.position.y = 0.12; group.add(baseRing2);

  const C = new THREE.Vector3(0, 5.35, 0);
  const ringDefs = [
    { R: 3.32, tube: 0.075, color: 0xffdca5, tiltX: 0.35, tiltZ: 0.18, speed: 0.12, beads: 2, phase: 0.3, ticks: true },
    { R: 2.78, tube: 0.060, color: 0x8fe9ff, tiltX: 1.10, tiltZ: -0.32, speed: -0.17, beads: 3, phase: 1.4 },
    { R: 2.22, tube: 0.055, color: 0xffa8dc, tiltX: -0.72, tiltZ: 0.82, speed: 0.24, beads: 2, phase: 2.6 },
    { R: 1.65, tube: 0.045, color: 0xffe6ba, tiltX: 0.12, tiltZ: -1.05, speed: -0.31, beads: 1, phase: 3.3 },
  ];
  const rings = [];
  for (const d of ringDefs) {
    const pivot = new THREE.Group();
    pivot.position.copy(C);
    pivot.rotation.x = d.tiltX; pivot.rotation.z = d.tiltZ;
    group.add(pivot);
    const spin = new THREE.Group();
    pivot.add(spin);
    const ringMat = basicHDR(d.color, 1.55);
    const torus = new THREE.Mesh(new THREE.TorusGeometry(d.R, d.tube, 10, 144), ringMat);
    spin.add(torus);
    for (let b = 0; b < d.beads; b++) {
      const a = (b / d.beads) * Math.PI * 2 + d.phase;
      const bead = new THREE.Mesh(new THREE.SphereGeometry(0.15 + (b === 0 ? 0.05 : 0), 14, 10), basicHDR(d.color, 2.2));
      bead.position.set(Math.cos(a) * d.R, Math.sin(a) * d.R, 0); spin.add(bead);
      const gl = createGlowSprite(d.color, 1.35, 0.68, spin);
      gl.position.copy(bead.position);
    }
    if (d.ticks) {
      const tickGeo = new THREE.BoxGeometry(0.035, 0.27, 0.035);
      const ticks = new THREE.InstancedMesh(tickGeo, basicHDR(0xffdfa7, 1.15), 24);
      const dummy = new THREE.Object3D();
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        dummy.position.set(Math.cos(a) * d.R, Math.sin(a) * d.R, 0);
        dummy.rotation.set(0, 0, a);
        dummy.updateMatrix(); ticks.setMatrixAt(k, dummy.matrix);
      }
      ticks.instanceMatrix.needsUpdate = true; spin.add(ticks);
    }
    rings.push({ pivot, spin, speed: d.speed, phase: d.phase, R: d.R });
  }

  // 轴与中心星
  const axis = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 8.5, 8), basicHDR(0xffdfa8, 1.35));
  axis.position.copy(C); axis.rotation.z = 0.34; axis.rotation.x = 0.12; group.add(axis);
  for (const s of [-1, 1]) {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), basicHDR(0xffe6b8, 2.0));
    cap.position.set(Math.cos(0.34) * s * 4.1, 5.35 + s * 0.75, s * 0.25); group.add(cap);
    const gl = createGlowSprite(0xffdfa8, 1.2, 0.55, group); gl.position.copy(cap.position);
  }
  const star = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 2), basicHDR(0xe3f4ff, 1.8));
  star.position.copy(C); group.add(star);
  const wire = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.98, 1),
    basicHDR(0x8fdcff, 1.2, { wireframe: true, transparent: true, opacity: 0.36, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  wire.position.copy(C); group.add(wire);
  const halo1 = createGlowSprite(0x9bdcff, 9.5, 0.42, group); halo1.position.copy(C);
  const halo2 = createGlowSprite(0xffd9a2, 5.2, 0.5, group); halo2.position.copy(C);

  // 沿椭圆轨道旋转的行星
  const planetDefs = [
    { R: 4.35, size: 0.22, color: 0xffa8dc, speed: 0.075, phase: 1.0, incl: 0.55 },
    { R: 5.15, size: 0.17, color: 0x8fe9ff, speed: -0.052, phase: 3.2, incl: 0.34 },
    { R: 3.95, size: 0.135, color: 0xffe1a4, speed: 0.11, phase: 5.1, incl: 0.72 },
  ];
  const planets = [];
  for (const d of planetDefs) {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(d.size, 18, 12), basicHDR(d.color, 2.0));
    group.add(mesh);
    const gl = createGlowSprite(d.color, d.size * 7.5, 0.62, group);
    planets.push({ ...d, mesh, glow: gl });
  }

  // 四座护卫星碑
  const monolithOrbs = [];
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2;
    const mg = new THREE.Group();
    mg.position.set(Math.cos(a) * 5.3, 0, Math.sin(a) * 5.3);
    mg.lookAt(new THREE.Vector3(0, 0, 0));
    group.add(mg);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.34, 2.6, 4), stoneMat);
    body.rotation.y = Math.PI / 4; body.position.y = 1.3; mg.add(body);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.045, 1.7, 0.045), basicHDR(i % 2 ? 0xffdfa8 : 0x8fe8ff, 1.75));
    strip.position.set(0, 1.45, 0.23); mg.add(strip);
    const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), createCrystalMaterial(i % 2 ? 0xffe0aa : 0x8ee8ff, 1.4));
    orb.scale.y = 1.55; orb.position.y = 2.95; mg.add(orb);
    const gl = createGlowSprite(i % 2 ? 0xffdfa8 : 0x8fe8ff, 1.45, 0.62, mg);
    gl.position.copy(orb.position);
    monolithOrbs.push(orb);
  }

  // 平台上的星座连线
  const constellationMats = [];
  const constellations = [
    [0.4, 1.1, 2.2, 2.8, 3.6, 4.4],
    [-2.7, -2.1, -1.3, -0.4, 0.2, 0.9],
  ];
  for (let c = 0; c < 2; c++) {
    const pts = [];
    for (let k = 0; k < 6; k++) {
      const a = constellations[c][k];
      const r = 3.0 + (k % 3) * 0.55 + (c ? 0.3 : 0);
      pts.push(new THREE.Vector3(Math.cos(a) * r, 0.025, Math.sin(a) * r));
    }
    const lineMat = basicHDR(c ? 0x9adfff : 0xffdfa8, 1.0, { transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
    constellationMats.push(lineMat);
    addLine(group, pts, lineMat);
    for (const p of pts) {
      const gl = createGlowSprite(c ? 0x9adfff : 0xffdfa8, 0.6, 0.7, group);
      gl.position.set(p.x, 0.18, p.z);
    }
  }

  const decal = new THREE.Mesh(
    new THREE.PlaneGeometry(19, 19),
    new THREE.MeshBasicMaterial({
      map: getGlowTexture(), color: new THREE.Color(0x6da7ff), transparent: true, opacity: 0.25,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }),
  );
  decal.rotation.x = -Math.PI / 2; decal.position.y = 0.035; group.add(decal);

  return {
    group, centerWorld: new THREE.Vector3(pf.x, pf.base + 5.4, pf.z),
    update(time, dt) {
      for (const r of rings) {
        r.spin.rotation.z += dt * r.speed;
        r.pivot.rotation.y = Math.sin(time * 0.20 + r.phase) * 0.32;
      }
      star.rotation.y += dt * 0.22; star.rotation.x = Math.sin(time * 0.13) * 0.4;
      wire.rotation.y -= dt * 0.15; wire.rotation.z = time * 0.06;
      halo1.material.opacity = 0.46 + 0.12 * Math.sin(time * 1.25);
      halo2.material.opacity = 0.42 + 0.10 * Math.sin(time * 0.95 + 1.2);
      for (const p of planets) {
        const a = p.phase + time * p.speed;
        const x = Math.cos(a) * p.R, z = Math.sin(a) * p.R * 0.74;
        const y = C.y + Math.sin(a + p.phase) * p.R * 0.18 * p.incl;
        p.mesh.position.set(x, y, z); p.glow.position.copy(p.mesh.position);
      }
      for (let i = 0; i < monolithOrbs.length; i++) {
        monolithOrbs[i].rotation.y = time * 0.55 + i;
        monolithOrbs[i].position.y = 2.95 + Math.sin(time * 1.1 + i * 1.6) * 0.08;
      }
      decal.material.opacity = 0.22 + 0.04 * Math.sin(time * 0.8);
      constellationMats.forEach((m, i) => { m.opacity = 0.40 + 0.2 * Math.sin(time * 0.9 + i * 1.5); });
    },
  };
}

// ---------------------------------------------------------------------------
// 回声花园
// ---------------------------------------------------------------------------
function petalGeometry() {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.bezierCurveTo(0.23, 0.16, 0.30, 0.48, 0.12, 0.72);
  s.bezierCurveTo(0.05, 0.83, 0.0, 0.86, 0.0, 0.88);
  s.bezierCurveTo(0.0, 0.86, -0.05, 0.83, -0.12, 0.72);
  s.bezierCurveTo(-0.30, 0.48, -0.23, 0.16, 0, 0);
  return new THREE.ShapeGeometry(s, 14);
}

function petalMaterial(colorA, colorB) {
  return new THREE.ShaderMaterial({
    uniforms: { uColorA: { value: new THREE.Color(colorA) }, uColorB: { value: new THREE.Color(colorB) } },
    vertexShader: /* glsl */`
      varying vec2 vP;
      void main() {
        vP = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying vec2 vP;
      void main() {
        float t = clamp(vP.y / 0.86, 0.0, 1.0);
        float w = 0.20 * (0.55 + 0.95 * t);
        float u = clamp(abs(vP.x) / max(w, 0.001), 0.0, 1.0);
        float edge = 1.0 - smoothstep(0.80, 1.0, u);
        if (edge < 0.04) discard;
        vec3 col = mix(uColorA, uColorB, smoothstep(0.05, 0.95, t));
        col += vec3(0.50, 0.55, 0.82) * pow(t, 5.0) * 0.50;
        col += uColorA * 0.22 * (1.0 - t);
        gl_FragColor = vec4(col * 1.42, 0.96);
      }
    `,
    side: THREE.DoubleSide, transparent: true, depthWrite: true,
  });
}

function createGarden(scene, env, rng) {
  const pf = PLATFORMS[5];
  const group = new THREE.Group();
  group.position.set(pf.x, pf.base + 0.24, pf.z);
  scene.add(group);

  const petalGeo = petalGeometry();
  const stemMat = new THREE.MeshStandardMaterial({
    color: 0x1a2e5e, roughness: 0.55, metalness: 0.18,
    emissive: 0x23437e, emissiveIntensity: 0.55, side: THREE.DoubleSide,
  });
  const headGeo = new THREE.SphereGeometry(0.16, 14, 10);
  const colorPairs = [
    [0x7748ff, 0xffc5f0], [0x915cff, 0xffe3ff], [0x4f88ff, 0x9ef0ff],
    [0x8b5cff, 0xffaee0], [0xff83b9, 0xfff0d2], [0x5a7cff, 0xa1e7ff],
  ];
  const flowers = [];

  function addFlower(angle, radius, height, size, pairIndex) {
    const bx = Math.cos(angle) * radius, bz = Math.sin(angle) * radius;
    const bendX = Math.cos(angle) * 0.22 + (rng() - 0.5) * 0.22;
    const bendZ = Math.sin(angle) * 0.22 + (rng() - 0.5) * 0.22;
    const fg = new THREE.Group();
    fg.position.set(bx, 0, bz);
    group.add(fg);
    const stemPts = [[0, 0, 0], [bendX * 0.28, height * 0.48, bendZ * 0.28], [bendX, height, bendZ]];
    fg.add(makeTube(stemPts, 0.055, 0.022, stemMat, { segments: 24, radial: 7 }));
    // 一片小小的发光叶
    const leaf = new THREE.Mesh(petalGeo, petalMaterial(0x3b62b0, 0x82dff0));
    leaf.scale.set(0.42 * size, 0.42 * size, 0.42 * size);
    leaf.position.set(bendX * 0.25, height * 0.42, bendZ * 0.25);
    leaf.rotation.set(0.85, angle + 0.9, 0.3);
    fg.add(leaf);

    const head = new THREE.Group();
    head.position.set(bendX, height, bendZ);
    fg.add(head);
    const pair = colorPairs[pairIndex % colorPairs.length];
    const pm = petalMaterial(pair[0], pair[1]);
    const petals = [];
    for (let i = 0; i < 6; i++) {
      const pivot = new THREE.Group();
      pivot.rotation.y = (i / 6) * Math.PI * 2;
      head.add(pivot);
      const petal = new THREE.Mesh(petalGeo, pm);
      petal.scale.setScalar(size);
      petal.rotation.x = 0.12;
      pivot.add(petal);
      petals.push(petal);
    }
    const center = new THREE.Mesh(headGeo, basicHDR(pair[1], 2.0));
    center.scale.setScalar(size * 0.9); center.position.y = 0.05; head.add(center);
    const glow = createGlowSprite(pair[1], 1.5 * size, 0.66, head);
    glow.position.y = 0.1;
    const world = new THREE.Vector3(pf.x + bx + bendX, pf.base + 0.24 + height, pf.z + bz + bendZ);
    flowers.push({
      fg, head, petals, center, glow, world, size, phase: rng() * 10, open: 0.1,
    });
  }

  // 内圈与留有入口的外圈
  for (let i = 0; i < 6; i++) {
    addFlower(0.22 + (i / 6) * Math.PI * 2, 1.9 + (rng() - 0.5) * 0.25, 0.95 + rng() * 0.35, 0.92 + rng() * 0.16, i % 3);
  }
  for (let i = 0; i < 6; i++) {
    addFlower(0.55 + (i / 6) * Math.PI * 2, 3.45 + (rng() - 0.5) * 0.25, 1.25 + rng() * 0.45, 1.0 + rng() * 0.22, 3 + (i % 3));
  }

  // 中央的回声水晶
  const pedMat = new THREE.MeshStandardMaterial({
    color: 0x2b3063, roughness: 0.44, metalness: 0.38,
    emissive: 0x322c73, emissiveIntensity: 0.6,
  });
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.86, 0.34, 32), pedMat);
  ped.position.y = 0.17; group.add(ped);
  const pedRim = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.032, 8, 72), basicHDR(0xffdca4, 1.5));
  pedRim.rotation.x = Math.PI / 2; pedRim.position.y = 0.35; group.add(pedRim);
  const echo = new THREE.Mesh(new THREE.OctahedronGeometry(0.25, 0), createCrystalMaterial(0xffe0a8, 1.5));
  echo.scale.set(1, 1.6, 1); echo.position.y = 1.55; group.add(echo);
  const echoHalo = createGlowSprite(0xffd59b, 3.2, 0.62, group);
  echoHalo.position.y = 1.55;
  const echoRings = [];
  for (let i = 0; i < 3; i++) {
    const rm = new THREE.Mesh(
      new THREE.TorusGeometry(0.78 + i * 0.28, 0.018, 6, 80),
      basicHDR(i % 2 ? 0xffb4dc : 0xffdfa8, 1.35, { transparent: true, opacity: 0.62 }),
    );
    rm.position.y = 1.55; rm.rotation.x = Math.PI / 2 + (i - 1) * 0.26; rm.rotation.z = i * 0.8;
    group.add(rm); echoRings.push(rm);
  }

  // 花丛间漂浮的细碎花光
  const babyItems = [];
  const babyPalette = [0xffa8dc, 0x93e8ff, 0xc0a3ff, 0xffe1a5];
  for (let i = 0; i < 85; i++) {
    const a = rng() * Math.PI * 2, r = 0.8 + Math.sqrt(rng()) * 3.8;
    babyItems.push({
      x: pf.x + Math.cos(a) * r, y: pf.base + 0.7 + rng() * 1.9, z: pf.z + Math.sin(a) * r,
      color: new THREE.Color(babyPalette[Math.floor(rng() * 4)]).multiplyScalar(1.05),
      size: 0.35 + rng() * 0.55, phase: rng() * 30,
    });
  }
  const babies = createDustPoints(babyItems, { sizeScale: 0.8, drift: 0.2, twinkle: 0.55 });
  scene.add(babies.points);
  env.dust.push(babies);

  const decal = new THREE.Mesh(
    new THREE.PlaneGeometry(15, 15),
    new THREE.MeshBasicMaterial({
      map: getGlowTexture(), color: new THREE.Color(0xffadd8), transparent: true, opacity: 0.28,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }),
  );
  decal.rotation.x = -Math.PI / 2; decal.position.y = 0.03; group.add(decal);

  return {
    group, centerWorld: new THREE.Vector3(pf.x, pf.base + 1.2, pf.z),
    update(time, dt, playerPos, discovered) {
      for (const f of flowers) {
        const d = Math.hypot(playerPos.x - f.world.x, playerPos.z - f.world.z);
        const near = 1 - smoothstep(1.2, 5.0, d);
        const target = clamp((discovered ? 0.95 : 0.10) + near * 0.95, 0.10, 1.0);
        f.open += (target - f.open) * (1 - Math.exp(-dt * 2.6));
        const tilt = lerp(0.12, 1.06, f.open) + Math.sin(time * 0.8 + f.phase) * 0.025 * f.open;
        for (const p of f.petals) p.rotation.x = tilt;
        f.head.scale.setScalar(0.90 + f.open * 0.12 + Math.sin(time * 1.0 + f.phase) * 0.015);
        f.head.rotation.y = Math.sin(time * 0.25 + f.phase) * 0.08;
        f.glow.material.opacity = 0.42 + 0.36 * f.open + 0.08 * Math.sin(time * 1.5 + f.phase);
        f.center.scale.setScalar(f.size * (0.82 + 0.14 * f.open));
      }
      echo.position.y = 1.55 + Math.sin(time * 1.0) * 0.1;
      echo.rotation.y = time * 0.35;
      echoHalo.position.y = echo.position.y;
      echoHalo.material.opacity = 0.50 + 0.15 * Math.sin(time * 1.3);
      echoRings.forEach((r, i) => { r.rotation.z = time * (i % 2 ? -0.18 : 0.23) * (1 + i * 0.3); r.rotation.x = Math.PI / 2 + (i - 1) * 0.26 + Math.sin(time * 0.5 + i) * 0.08; });
      decal.material.opacity = 0.24 + 0.05 * Math.sin(time * 0.7);
    },
  };
}

// ---------------------------------------------------------------------------
// 远处的迷你萤树与引路灯：只为让视野的边缘也有故事
// ---------------------------------------------------------------------------
function createMiniTrees(scene, env, rng) {
  const decorative = ISLANDS.filter((i) => i.decorative);
  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x171b47, roughness: 0.7, metalness: 0.15,
    emissive: 0x2b206b, emissiveIntensity: 0.55, side: THREE.DoubleSide,
  });
  const palette = [[0x7fe8ff, 40], [0xc3a6ff, 30], [0xffa5db, 20], [0xffdfa2, 10]];
  const items = [];
  for (let ii = 0; ii < decorative.length; ii++) {
    const is = decorative[ii];
    const h = heightAt(is.x, is.z);
    const g = new THREE.Group();
    g.position.set(is.x, h + 0.02, is.z);
    scene.add(g);
    const sc = 0.72 + (is.r / 7) * 0.36;
    const trunk = [[0, 0, 0], [0.22, 0.9, 0.05], [-0.15, 1.8, 0], [0.10, 2.55, 0]];
    g.add(makeTube(trunk.map((p) => [p[0] * sc, p[1] * sc, p[2] * sc]), 0.36 * sc, 0.12 * sc, woodMat, { segments: 28, radial: 8 }));
    const centers = [
      [0.25 * sc, 3.2 * sc, 0.1 * sc, 1.15 * sc], [-1.15 * sc, 2.75 * sc, 0.4 * sc, 1.05 * sc], [1.15 * sc, 2.85 * sc, -0.35 * sc, 1.05 * sc],
    ];
    for (let k = 0; k < centers.length; k++) {
      const [cx, cy, cz, cs] = centers[k];
      g.add(makeTube([[0.05 * sc, (1.6 + k * 0.2) * sc, 0], [cx * 0.55, cy - 0.5 * sc, cz * 0.55], [cx, cy, cz]], 0.15 * sc, 0.03 * sc, woodMat, { segments: 20, radial: 6 }));
      const colHex = [0x66dcff, 0xbb97ff, 0xff9bd9][k % 3];
      const sp = createGlowSprite(colHex, cs * 3.6, 0.23, g);
      sp.position.set(cx, cy, cz);
      items.push({ x: is.x + cx, y: h + cy, z: is.z + cz, color: new THREE.Color(colHex).multiplyScalar(1.0), size: cs * 3.1, phase: rng() * 20 });
      for (let j = 0; j < 44; j++) {
        const a = rng() * Math.PI * 2, rr = Math.pow(rng(), 0.65) * cs * 1.1;
        items.push({
          x: is.x + cx + Math.cos(a) * rr, y: h + cy + (rng() - 0.5) * cs * 0.9, z: is.z + cz + Math.sin(a) * rr * 0.9,
          color: weightedColor(rng, palette).multiplyScalar(0.9 + rng() * 0.6),
          size: 0.34 + rng() * 0.55, phase: rng() * 50,
        });
      }
    }
  }
  const dust = createDustPoints(items, { sizeScale: 1.0, drift: 0.14, twinkle: 0.52 });
  scene.add(dust.points);
  env.dust.push(dust);

  // 碎星小屿上的引路灯
  const lanternSpots = [[-18, -43], [18.5, -34], [-45, -8], [53, -29], [-31, 30], [33, 22]];
  for (let i = 0; i < lanternSpots.length; i++) {
    const [x, z] = lanternSpots[i];
    const y = heightAt(x, z);
    if (y < 0.3) continue;
    const g = new THREE.Group(); g.position.set(x + 0.9, y, z + 0.5); scene.add(g);
    g.add(makeTube([[0, 0, 0], [0.12, 1.2, 0.04], [0.25, 2.35, 0.1], [0.58, 2.72, 0.2], [0.74, 2.56, 0.2]], 0.055, 0.022, woodMat, { segments: 30, radial: 6 }));
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 10), basicHDR(0xffdf9f, 2.0));
    orb.position.set(0.74, 2.32, 0.2); g.add(orb);
    const gl = createGlowSprite(0xffd28c, 2.2, 0.66, g); gl.position.copy(orb.position);
    const str = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.26, 5), basicHDR(0xffdfa8, 0.8));
    str.position.set(0.74, 2.5, 0.2); g.add(str);
  }
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------
export function createLandmarks(scene, env) {
  const rng = mulberry32(31415926);

  const platforms = PLATFORMS.map((p) => {
    const pf = createPlatform(p, getGlowTexture());
    scene.add(pf.group);
    return pf;
  });

  const beacons = DISCOVERIES.map((d) => {
    const b = createBeacon(d, heightAt(d.x, d.z));
    scene.add(b.group);
    return b;
  });

  const arch = createArch(scene);
  const heart = createHeart(scene);
  const tree = createLumenTree(scene, env, rng);
  const chimes = createChimes(scene, env, rng);
  const orrery = createOrrery(scene, env, rng);
  const garden = createGarden(scene, env, rng);
  createMiniTrees(scene, env, rng);

  return {
    platforms, beacons, arch, heart, tree, chimes, orrery, garden,
    update(dt, time, playerPos, discoveredSet) {
      for (const pf of platforms) pf.topMat.uniforms.uTime.value = time;
      for (const b of beacons) {
        const dx = playerPos.x - b.discovery.x, dz = playerPos.z - b.discovery.z;
        b.update(time, dt, discoveredSet.has(b.discovery.id), dx * dx + dz * dz < 5.6 * 5.6);
      }
      arch.update(time);
      heart.update(time);
      tree.update(time, dt);
      chimes.update(time, dt, playerPos);
      orrery.update(time, dt);
      garden.update(time, dt, playerPos, discoveredSet.has('garden'));
    },
  };
}
