// 星汐 v2 · Blender GLB 地标 + Three.js 动态效果
//
// 静态结构（树干、拱门、风铃杆、浑天环、花瓣、地形）来自 Blender GLB；
// 这里只负责旧版里那些真正“活着”的部分：光晕、粒子、风铃摆动、浑天环旋转、
// 花瓣开合、星碑与石台。节点名与 blender/build_noctiluca_assets.py 一一对应。
import * as THREE from 'three';
import {
  DISCOVERIES, PLATFORMS, ISLANDS, heightAt, smoothstep, clamp, lerp, mulberry32,
} from './terrain.js';
import {
  createPlatform, createBeacon, createGlowSprite, hdrColor, makeTube, getGlowTexture,
  createDustPoints, makePetalTexture,
} from './props.js';

function basicHDR(hex, mult = 1, opts = {}) {
  return new THREE.MeshBasicMaterial({ color: hdrColor(hex, mult), ...opts });
}

function addLine(parent, pts, material) {
  const g = new THREE.BufferGeometry().setFromPoints(
    pts.map((p) => (p.isVector3 ? p : new THREE.Vector3(p[0], p[1], p[2]))),
  );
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

function findNode(nodes, name) {
  const n = nodes[name];
  if (!n) console.warn('[星汐 v2] GLB 节点缺失:', name);
  return n || null;
}

function attachGlow(parent, color, scale, opacity, pos) {
  const s = createGlowSprite(color, scale, opacity, parent);
  if (pos) s.position.copy(pos);
  return s;
}

function makeDecal(scene, parent, color, size, opacity, y = 0.03) {
  const decal = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshBasicMaterial({
      map: getGlowTexture(), color: new THREE.Color(color), transparent: true, opacity,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }),
  );
  decal.rotation.x = -Math.PI / 2;
  decal.position.y = y;
  parent.add(decal);
  return decal;
}

// ---------------------------------------------------------------------------
// 初醒之门：GLB 弧线/叶脉/顶星/灯笼 + 动态光晕
// ---------------------------------------------------------------------------
function buildArch(scene, nodes) {
  const pf = PLATFORMS[0];
  const group = new THREE.Group();
  group.position.set(0, pf.base + 0.24, 15.5);
  scene.add(group);

  const star = findNode(nodes, 'Arch_Star');
  const starBaseY = star ? star.position.y : 4.30;
  const topHalo = attachGlow(group, 0xffdda2, 2.8, 0.65, new THREE.Vector3(0, 4.30, 0.05));
  const lanternHalos = [];
  for (const sx of [-1, 1]) {
    const x = sx * 1.72;
    const halo = attachGlow(group, 0xffd28b, 1.7, 0.65, new THREE.Vector3(x, 2.92 - 0.52 - 0.08, 0.08));
    lanternHalos.push(halo);
  }
  return {
    group,
    update(time) {
      if (star) {
        star.rotation.y = time * 0.32;
        star.position.y = starBaseY + Math.sin(time * 0.9) * 0.07;
      }
      topHalo.position.y = (star ? star.position.y : 4.30);
      topHalo.material.opacity = 0.55 + 0.12 * Math.sin(time * 1.3);
      lanternHalos.forEach((h, i) => { h.material.opacity = 0.55 + 0.14 * Math.sin(time * 1.5 + i * 1.8); });
    },
  };
}

// ---------------------------------------------------------------------------
// 月汀：GLB 新月/石座/月环 + 动态光晕与游动光点
// ---------------------------------------------------------------------------
function buildHeart(scene, nodes) {
  const pf = PLATFORMS[1];
  const group = new THREE.Group();
  group.position.set(pf.x, pf.base + 0.24, pf.z);
  scene.add(group);

  const crescent = findNode(nodes, 'Heart_Crescent');
  const crescentBaseY = crescent ? crescent.position.y : 2.72;
  const ringA = findNode(nodes, 'Heart_RingA');
  const ringB = findNode(nodes, 'Heart_RingB');

  const halo = attachGlow(group, 0xffd296, 7.5, 0.30, new THREE.Vector3(0.1, 2.95, -0.55));
  const halo2 = attachGlow(group, 0x8aabff, 4.4, 0.20, new THREE.Vector3(0.0, 2.95, -0.7));
  const decal = makeDecal(scene, group, 0xffd798, 12.5, 0.28, 0.03);

  const motes = [];
  const rng = mulberry32(9921);
  for (let i = 0; i < 6; i++) {
    const m = attachGlow(group, i % 2 ? 0x8be7ff : 0xffdfa5, 0.45, 0.8);
    motes.push({ sprite: m, phase: i * 1.05 + 0.3, radius: 2.05 + rng() * 0.9, y: 2.4 + rng() * 1.6, speed: 0.25 + rng() * 0.18 });
  }
  return {
    group,
    update(time) {
      if (crescent) {
        crescent.rotation.y = Math.sin(time * 0.24) * 0.22;
        crescent.position.y = crescentBaseY + Math.sin(time * 0.7) * 0.05;
      }
      if (ringA) ringA.rotation.z = time * 0.045;
      if (ringB) ringB.rotation.z = -time * 0.035;
      halo.position.y = 2.95 + Math.sin(time * 0.7) * 0.05;
      halo.material.opacity = 0.26 + 0.06 * Math.sin(time * 0.9);
      for (const m of motes) {
        const a = time * m.speed + m.phase;
        m.sprite.position.set(Math.cos(a) * m.radius, m.y + Math.sin(a * 1.6 + m.phase) * 0.24, Math.sin(a) * m.radius * 0.55);
        m.sprite.material.opacity = 0.55 + 0.25 * Math.sin(a * 2.0 + m.phase);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// 萤梦树：GLB 树干/根/枝/叶脉 + 旧版树冠光团、花尘、垂丝、落花、萤火
// ---------------------------------------------------------------------------
function buildTree(scene, env, nodes, rng) {
  const pf = PLATFORMS[2];
  const group = new THREE.Group();
  group.position.set(pf.x, pf.base + 0.24, pf.z);
  scene.add(group);

  const canopy = [
    { p: [4.4, 9.3, 0.8], s: 2.6 }, { p: [-4.0, 9.8, 1.2], s: 2.7 }, { p: [1.2, 10.8, -3.2], s: 2.5 },
    { p: [-1.8, 9.7, 3.8], s: 2.6 }, { p: [2.9, 8.8, 3.6], s: 2.4 }, { p: [-3.2, 8.7, -3.4], s: 2.4 },
    { p: [0.1, 11.6, 0.2], s: 2.9 }, { p: [5.1, 8.3, -1.8], s: 2.2 }, { p: [-5.0, 8.5, -1.5], s: 2.3 },
    { p: [3.6, 11.3, -1.5], s: 2.5 }, { p: [-3.1, 11.1, -1.0], s: 2.4 }, { p: [0.2, 10.5, 1.9], s: 2.4 },
  ];

  const canopySprites = [];
  for (let i = 0; i < canopy.length; i++) {
    const c = canopy[i];
    const defs = [
      [0x54d5ff, c.s * 3.7, 0.235, [0, 0, 0]],
      [0xaa85ff, c.s * 2.8, 0.19, [0.9, -0.3, 0.5]],
      [0xff96d8, c.s * 2.2, 0.15, [-0.6, 0.2, -0.6]],
    ];
    for (const [hex, scale, op, off] of defs) {
      const sp = attachGlow(group, hex, scale, op, new THREE.Vector3(c.p[0] + off[0], c.p[1] + off[1], c.p[2] + off[2]));
      canopySprites.push({ sprite: sp, base: op, phase: i * 0.8 + off[0] });
    }
  }
  const topHaze = attachGlow(group, 0x5b9cff, 30, 0.18, new THREE.Vector3(0, 9.6, 0));

  // 繁花：上千枚细小光点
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
    const tip = attachGlow(group, strandColors[k % 4], 0.5 + rng() * 0.4, 0.85, end);
    tip.userData.v2Tip = true;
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
  const groundGlow = makeDecal(scene, group, 0x3d9dff, 24, 0.30, 0.03);

  // 树下的小灯菇
  for (let i = 0; i < 8; i++) {
    const a = i * 0.82 + rng() * 0.25, r = 2.9 + rng() * 0.6;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.06, 0.28, 6), basicHDR(0xa6b8e8, 0.7));
    stem.position.set(x, 0.14, z); group.add(stem);
    const col = i % 3 === 0 ? 0xffa6dc : i % 3 === 1 ? 0x83e7ff : 0xffe1a0;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), basicHDR(col, 1.9));
    cap.scale.y = 0.55; cap.position.set(x, 0.31, z); group.add(cap);
    attachGlow(group, col, 0.85, 0.55, new THREE.Vector3(x, 0.36, z));
  }

  return {
    group,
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
// 风铃原：GLB 七根拱枝 + 21 组垂丝水晶 + 中央星音水晶
// ---------------------------------------------------------------------------
function buildChimes(scene, nodes, rng) {
  const pf = PLATFORMS[3];
  const group = new THREE.Group();
  group.position.set(pf.x, pf.base + 0.24, pf.z);
  scene.add(group);

  const crystalColors = [0x8ae8ff, 0xc4a4ff, 0xffa6da, 0xffe2aa];
  const pivots = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.28;
    const ca = Math.cos(a), sa = Math.sin(a);
    const bx = ca * 2.82, bz = sa * 2.82;
    const T = new THREE.Vector3(bx * 0.54, 4.24, bz * 0.54);
    attachGlow(group, crystalColors[i % 4], 0.9, 0.4, new THREE.Vector3(T.x, T.y + 0.12, T.z));
    for (let k = 0; k < 3; k++) {
      const pivot = findNode(nodes, `Chime_Pivot_${i}_${k}`);
      if (!pivot) continue;
      const crystal = findNode(nodes, `Chime_Crystal_${i}_${k}`);
      const glow = attachGlow(pivot, crystalColors[(i + k + (i % 2)) % 4], 1.15, 0.62,
        crystal ? crystal.position.clone() : new THREE.Vector3(0, -1.5, 0));
      const idx = i * 3 + k;
      pivots.push({
        pivot, crystal, glow,
        phase: (idx * 1.37) % 10,
        speed: 0.75 + (idx % 5) * 0.11,
        base: 0.016 + (idx % 4) * 0.006,
        amp: 0.07 + (idx % 3) * 0.018,
      });
    }
  }

  const orb = findNode(nodes, 'Chime_Orb');
  const orbMesh = findNode(nodes, 'Chime_Orb_Mesh');
  const orbBaseY = orb ? orb.position.y : 1.55;
  const orbHalo = attachGlow(group, 0xffd89e, 2.6, 0.52, new THREE.Vector3(0, 1.55, 0));
  const orbRings = [findNode(nodes, 'Chime_OrbRing_0'), findNode(nodes, 'Chime_OrbRing_1')];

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
  const decal = makeDecal(scene, group, 0xffa8d8, 12.5, 0.26, 0.03);

  return {
    group,
    centerWorld: new THREE.Vector3(pf.x, pf.base + 1.5, pf.z),
    update(time, dt, playerPos) {
      const d = Math.hypot(playerPos.x - pf.x, playerPos.z - pf.z);
      const near = 1 - smoothstep(4.2, 12.5, d);
      for (const p of pivots) {
        const amp = p.base + p.amp * near;
        p.pivot.rotation.z = Math.sin(time * p.speed + p.phase) * amp;
        p.pivot.rotation.x = Math.sin(time * p.speed * 0.73 + p.phase * 1.4) * amp * 0.62;
        if (p.crystal) p.crystal.rotation.y = time * 0.36 + p.phase;
        p.glow.material.opacity = 0.5 + 0.25 * near + 0.1 * Math.sin(time * 1.6 + p.phase);
      }
      if (orb) {
        orb.position.y = orbBaseY + Math.sin(time * 1.05) * 0.10;
        orbHalo.position.y = orb.position.y;
      }
      if (orbMesh) orbMesh.rotation.y = time * 0.4;
      orbHalo.material.opacity = 0.44 + 0.12 * Math.sin(time * 1.4);
      orbRings.forEach((r, i) => {
        if (!r) return;
        r.rotation.x = Math.PI / 2 + (i ? 0.36 : -0.25);
        r.rotation.z = time * (i ? -0.21 : 0.28);
      });
      ribbons.rotation.y = time * 0.045;
      ribbonMats.forEach((m, i) => { m.opacity = 0.10 + 0.12 * near + 0.04 * Math.sin(time * 0.8 + i); });
      decal.material.opacity = 0.23 + 0.05 * Math.sin(time * 0.7) + 0.06 * near;
    },
  };
}

// ---------------------------------------------------------------------------
// 眠星仪：GLB 四重浑天环/刻度/行星/护卫星碑 + 动态旋转与光晕
// ---------------------------------------------------------------------------
function buildOrrery(scene, nodes) {
  const pf = PLATFORMS[4];
  const group = new THREE.Group();
  group.position.set(pf.x, pf.base + 0.24, pf.z);
  scene.add(group);
  const C = new THREE.Vector3(0, 5.35, 0);

  const ringDefs = [
    { color: 0xffdca5, tiltX: 0.35, tiltZ: 0.18, speed: 0.12, phase: 0.3 },
    { color: 0x8fe9ff, tiltX: 1.10, tiltZ: -0.32, speed: -0.17, phase: 1.4 },
    { color: 0xffa8dc, tiltX: -0.72, tiltZ: 0.82, speed: 0.24, phase: 2.6 },
    { color: 0xffe6ba, tiltX: 0.12, tiltZ: -1.05, speed: -0.31, phase: 3.3 },
  ];
  const rings = [];
  for (let i = 0; i < ringDefs.length; i++) {
    const tilt = findNode(nodes, `Orrery_Tilt_${i}`);
    const spin = findNode(nodes, `Orrery_Spin_${i}`);
    if (!tilt || !spin) continue;
    rings.push({ tilt, spin, ...ringDefs[i] });
    for (let b = 0; b < 4; b++) {
      const bead = nodes[`Orrery_Bead_${i}_${b}`];
      if (bead) attachGlow(bead, ringDefs[i].color, 1.35, 0.68);
    }
  }

  const star = findNode(nodes, 'Orrery_Star');
  const halo1 = attachGlow(group, 0x9bdcff, 7.2, 0.26, C.clone());
  const halo2 = attachGlow(group, 0xffd9a2, 4.0, 0.30, C.clone());

  const planetDefs = [
    { R: 4.35, size: 0.22, color: 0xffa8dc, speed: 0.075, phase: 1.0, incl: 0.55 },
    { R: 5.15, size: 0.17, color: 0x8fe9ff, speed: -0.052, phase: 3.2, incl: 0.34 },
    { R: 3.95, size: 0.135, color: 0xffe1a4, speed: 0.11, phase: 5.1, incl: 0.72 },
  ];
  const planets = [];
  for (let i = 0; i < planetDefs.length; i++) {
    const node = findNode(nodes, `Orrery_Planet_${i}`);
    if (!node) continue;
    const def = planetDefs[i];
    attachGlow(node, def.color, def.size * 7.5, 0.62);
    planets.push({ ...def, node });
  }

  const monolithOrbs = [];
  for (let i = 0; i < 4; i++) {
    const orb = findNode(nodes, `Orrery_MonolithOrb_${i}`);
    if (!orb) continue;
    attachGlow(orb, i % 2 ? 0xffdfa8 : 0x8fe8ff, 1.45, 0.62);
    monolithOrbs.push(orb);
  }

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
    for (const p of pts) attachGlow(group, c ? 0x9adfff : 0xffdfa8, 0.6, 0.7, new THREE.Vector3(p.x, 0.18, p.z));
  }
  const decal = makeDecal(scene, group, 0x6da7ff, 19, 0.25, 0.035);

  return {
    group,
    centerWorld: new THREE.Vector3(pf.x, pf.base + 5.4, pf.z),
    update(time, dt) {
      for (const r of rings) {
        r.tilt.rotation.x = r.tiltX;
        r.tilt.rotation.z = r.tiltZ;
        r.spin.rotation.z += dt * r.speed;
        r.tilt.rotation.y = Math.sin(time * 0.20 + r.phase) * 0.32;
      }
      if (star) {
        star.rotation.y += dt * 0.22;
        star.rotation.x = Math.sin(time * 0.13) * 0.4;
      }
      halo1.material.opacity = 0.28 + 0.08 * Math.sin(time * 1.25);
      halo2.material.opacity = 0.26 + 0.07 * Math.sin(time * 0.95 + 1.2);
      for (const p of planets) {
        const a = p.phase + time * p.speed;
        const x = Math.cos(a) * p.R, z = Math.sin(a) * p.R * 0.74;
        const y = C.y + Math.sin(a + p.phase) * p.R * 0.18 * p.incl;
        p.node.position.set(x, y, z);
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
// 回声花园：GLB 十二朵发光莲花 + 中央回声水晶 + 动态开合/花光
// ---------------------------------------------------------------------------
function buildGarden(scene, env, nodes, rng) {
  const pf = PLATFORMS[5];
  const group = new THREE.Group();
  group.position.set(pf.x, pf.base + 0.24, pf.z);
  scene.add(group);

  const flowers = [];
  for (let i = 0; i < 12; i++) {
    const head = findNode(nodes, `Garden_Head_${i}`);
    if (!head) continue;
    const petals = [];
    head.traverse((o) => {
      if (/^Garden_Petal_\d+_\d+$/.test(o.name)) petals.push(o);
    });
    const center = nodes[`Garden_Center_${i}`] || null;
    const size = petals[0] ? petals[0].scale.x : 1.0;
    const color = petals[0] && petals[0].material && petals[0].material.emissive
      ? petals[0].material.emissive.clone() : new THREE.Color(0xffd0a0);
    const glow = attachGlow(head, color, 1.35 * size, 0.50, new THREE.Vector3(0, 0.1, 0));
    const world = new THREE.Vector3();
    head.getWorldPosition(world);
    flowers.push({
      head, petals, center, glow, size, world,
      phase: i * 1.37,
      open: 0.1,
      centerBaseScale: center ? center.scale.clone() : null,
    });
  }

  const echo = findNode(nodes, 'Garden_Echo');
  const echoBaseY = echo ? echo.position.y : 1.55;
  const echoHalo = attachGlow(group, 0xffd59b, 2.7, 0.50, new THREE.Vector3(0, 1.55, 0));
  const echoRings = [0, 1, 2].map((i) => findNode(nodes, `Garden_EchoRing_${i}`));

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
  const decal = makeDecal(scene, group, 0xffadd8, 15, 0.28, 0.03);

  return {
    group,
    centerWorld: new THREE.Vector3(pf.x, pf.base + 1.2, pf.z),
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
        f.glow.material.opacity = 0.34 + 0.28 * f.open + 0.06 * Math.sin(time * 1.5 + f.phase);
        if (f.center && f.centerBaseScale) {
          f.center.scale.copy(f.centerBaseScale).multiplyScalar((0.82 + 0.14 * f.open) / 0.9);
        }
      }
      if (echo) {
        echo.position.y = echoBaseY + Math.sin(time * 1.0) * 0.1;
        echo.rotation.y = time * 0.35;
        echoHalo.position.y = echo.position.y;
      }
      echoHalo.material.opacity = 0.42 + 0.12 * Math.sin(time * 1.3);
      echoRings.forEach((r, i) => {
        if (!r) return;
        r.rotation.z = time * (i % 2 ? -0.18 : 0.23) * (1 + i * 0.3);
        r.rotation.x = Math.PI / 2 + (i - 1) * 0.26 + Math.sin(time * 0.5 + i) * 0.08;
      });
      decal.material.opacity = 0.24 + 0.05 * Math.sin(time * 0.7);
    },
  };
}

// ---------------------------------------------------------------------------
// 远处碎星小屿上的迷你萤树与引路灯（装饰，仍为程序化）
// ---------------------------------------------------------------------------
function buildMiniTrees(scene, env, rng) {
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
export function createV2Landmarks(scene, env, gltf) {
  const rng = mulberry32(31415926);
  const nodes = {};
  gltf.scene.traverse((o) => { if (o.name) nodes[o.name] = o; });
  scene.add(gltf.scene);
  gltf.scene.updateMatrixWorld(true);

  // 让 GLB 材质更贴近旧版的梦幻高光；透明水晶保持 physical 材质。
  const tunedMaterials = new Set();
  gltf.scene.traverse((o) => {
    if (!o.isMesh || !o.material || tunedMaterials.has(o.material)) return;
    const m = o.material;
    tunedMaterials.add(m);
    if ('envMapIntensity' in m) m.envMapIntensity = 0.85;
    // KHR_materials_emissive_strength 已经写入 emissiveIntensity，不再额外放大。
    // 运行时关闭 transmission/clearcoat：GLB 仍保留 Principled 数据，但 Three.js 的
    // 透射通道会额外渲染一遍全场景，在实时漫游里性价比很低；水晶靠自发光+高光已足够。
    if ('transmission' in m && m.transmission) { m.transmission = 0; m.thickness = 0; }
    if ('clearcoat' in m && m.clearcoat) m.clearcoat = 0;
    m.needsUpdate = true;
  });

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

  const arch = buildArch(scene, nodes);
  const heart = buildHeart(scene, nodes);
  const tree = buildTree(scene, env, nodes, rng);
  const chimes = buildChimes(scene, nodes, rng);
  const orrery = buildOrrery(scene, nodes);
  const garden = buildGarden(scene, env, nodes, rng);
  buildMiniTrees(scene, env, rng);

  return {
    platforms, beacons, arch, heart, tree, chimes, orrery, garden,
    nodes, root: gltf.scene,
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
