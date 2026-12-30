// 星汐 · 世界总装：把天空、镜海、地形、地标与灯光放在同一片夜色里。
import * as THREE from 'three';
import { PLATFORMS, heightAt } from './terrain.js';
import { createEnvironment } from './environment.js';
import { createV2Landmarks } from './v2landmarks.js';
import { createLandmarks } from './landmarks.js';
import { updateCrystalMaterials } from './props.js';

export function createWorld(scene, renderer, assets = {}) {
  scene.fog = new THREE.FogExp2(0x0e1336, 0.0058);
  scene.background = new THREE.Color(0x03050f);

  const hemi = new THREE.HemisphereLight(0x9bb8ff, 0x21153f, 1.55);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xc5d4ff, 2.35);
  key.position.set(-40, 65, -55);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xffa6dd, 0.62);
  rim.position.set(40, 22, 38);
  scene.add(rim);

  const env = createEnvironment(scene, renderer);
  // Blender 地形接管可见地形；heightAt 仍是水面高度图与行走碰撞的解析真源。
  if (assets.terrain && assets.terrain.scene) {
    env.terrain.mesh.visible = false;
    const terrain = assets.terrain.scene;
    terrain.name = 'GLB_Terrain';
    scene.add(terrain);
    env.terrainGLB = terrain;
  }
  const landmarks = assets.landmarks && assets.landmarks.scene
    ? createV2Landmarks(scene, env, assets.landmarks)
    : createLandmarks(scene, env);

  // 少量真实点光源，给水晶、枝干与石台一层有方向的月光。
  const lights = [
    { p: [PLATFORMS[2].x, PLATFORMS[2].base + 8.6, PLATFORMS[2].z], c: 0x67d9ff, i: 105, d: 30 },
    { p: [PLATFORMS[2].x + 3.2, PLATFORMS[2].base + 4.5, PLATFORMS[2].z + 2.5], c: 0xff9bda, i: 46, d: 22 },
    { p: [PLATFORMS[3].x, PLATFORMS[3].base + 2.6, PLATFORMS[3].z], c: 0xffaddd, i: 62, d: 21 },
    { p: [PLATFORMS[4].x, PLATFORMS[4].base + 5.4, PLATFORMS[4].z], c: 0xb3ceff, i: 95, d: 28 },
    { p: [PLATFORMS[4].x, PLATFORMS[4].base + 2.0, PLATFORMS[4].z], c: 0xffdca6, i: 48, d: 18 },
    { p: [PLATFORMS[5].x, PLATFORMS[5].base + 1.8, PLATFORMS[5].z], c: 0xffb3d9, i: 78, d: 22 },
    { p: [PLATFORMS[1].x, PLATFORMS[1].base + 3.0, PLATFORMS[1].z], c: 0xffdfa8, i: 58, d: 20 },
    { p: [0, 5.6, 14.5], c: 0xffdba4, i: 22, d: 16 },
  ];
  for (const l of lights) {
    const light = new THREE.PointLight(l.c, l.i, l.d, 2.0);
    light.position.set(l.p[0], l.p[1], l.p[2]);
    scene.add(light);
  }

  function update(dt, time, camera, playerPos, discoveredSet) {
    env.update(dt, time, camera);
    if (landmarks) landmarks.update(dt, time, playerPos, discoveredSet);
    updateCrystalMaterials(time);
  }

  return {
    env, landmarks, update,
    heightAt,
    addRipple: env.addRipple,
    setFoot: env.setFoot,
    centers: {
      tree: new THREE.Vector3(PLATFORMS[2].x, PLATFORMS[2].base + 1.2, PLATFORMS[2].z),
      chimes: landmarks ? landmarks.chimes.centerWorld : new THREE.Vector3(),
      orrery: landmarks ? landmarks.orrery.centerWorld : new THREE.Vector3(),
      garden: landmarks ? landmarks.garden.centerWorld : new THREE.Vector3(),
      heart: new THREE.Vector3(PLATFORMS[1].x, PLATFORMS[1].base + 1.2, PLATFORMS[1].z),
    },
  };
}
