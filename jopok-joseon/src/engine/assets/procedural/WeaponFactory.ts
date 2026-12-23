import * as THREE from 'three';
import type { AssetManifestEntry } from '../../../core/types';
import { MeshBuilder, T } from './MeshBuilder';
import { MAT } from './Materials';
import { KITS, classMaterial } from '../KitLib';

/**
 * 무기·투사체.
 * - 근접·장병기: 원점 = 자루 끝(병부/물미), 로컬 +Y 로 뻗음. 칼날의 날 쪽 = +Z.
 *   weapons.json grip.rot = [π/2,0,0] 이면 무기 +Y → 손 +Z, grip.pos = [0,-g,0] 이면 자루 끝에서 g 지점을 쥠.
 * - 활: 원점 = 줌통, 활대는 ±Y, 활 등은 +Z(과녁 쪽), 시위는 -Z(사수 쪽). 시위 조각 'bowStringTop'/'bowStringBot' 은 리그가 당김.
 * - 조총: 원점 = 개머리 손목(방아쇠 뒤), 총구 +Y, 총의 윗면 = -Z, 화승 장치(용두) = -X(오른쪽).
 * - 돌: 중심 원점.  - 초롱: 손잡이 원점, 등은 아래로 매달림.
 * - 투사체: +Z 를 향하고 중심 원점.
 */

const WOOD = '#7a5a36';
const WOOD_DARK = '#3d2a1a';
const HILT = '#24180f';
const IRON = '#6b6e72';
const STEEL = '#b9bec4';
const BRASS = '#a88a3e';
const RED = '#9e2a22';

function finish(group: THREE.Group, assetId: string): THREE.Group {
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = false;
      m.userData.batchable = false;
      m.geometry.userData.shared = true;
    }
  });
  group.name = assetId;
  group.userData.assetId = assetId;
  group.userData.source = 'procedural';
  return group;
}

function addMesh(group: THREE.Group, mb: MeshBuilder, mat: THREE.Material, name: string): void {
  if (mb.isEmpty()) return;
  const m = mb.mesh(mat);
  m.name = name;
  group.add(m);
}

/** 두 점 사이의 상자 막대 (로컬 좌표) */
function bar(mb: MeshBuilder, a: THREE.Vector3, b: THREE.Vector3, w: number, d: number, color: string, noise = 0.03): void {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  const m = new THREE.Matrix4().compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
  mb.box(w, len, d, m, { color, noise });
}

function club(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 3 });
  // 육모방망이: 손잡이 + 육각 몸통 + 손목끈
  w.cylinder(0.018, 0.02, 0.18, 6, T(0, 0.09, 0), { color: WOOD_DARK, noise: 0.03 });
  w.cylinder(0.042, 0.03, 0.37, 6, T(0, 0.365, 0), { color: WOOD, noise: 0.06 });
  w.cylinder(0.034, 0.042, 0.03, 6, T(0, 0.565, 0), { color: WOOD, noise: 0.04 });
  w.cylinder(0.026, 0.026, 0.02, 6, T(0, 0.01, 0), { color: '#2a1d14', noise: 0 });
  w.box(0.008, 0.08, 0.03, T(0, -0.03, 0, 0, 0, 0.3), { color: RED, noise: 0 });
  addMesh(g, w, MAT.character, 'wood');
  return g;
}

function ironFlail(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 4 });
  const m = new MeshBuilder({ seed: 4 });
  // 쇠도리깨: 나무 자루 + 쇠고리 + 짧은 육각 쇠막대 (살짝 꺾여 늘어짐)
  w.cylinder(0.019, 0.022, 0.56, 6, T(0, 0.28, 0), { color: WOOD, noise: 0.05 });
  m.cylinder(0.024, 0.024, 0.04, 6, T(0, 0.56, 0), { color: IRON, noise: 0 });
  m.torus(0.018, 0.005, 3, 6, T(0, 0.6, 0, 0, Math.PI / 2, 0), { color: IRON, noise: 0 });
  m.torus(0.018, 0.005, 3, 6, T(0, 0.628, 0.004), { color: IRON, noise: 0 });
  const base = new THREE.Vector3(0, 0.645, 0.008);
  const tip = new THREE.Vector3(0, 0.645 + 0.32 * Math.cos(0.45), 0.008 + 0.32 * Math.sin(0.45));
  const mid = new THREE.Vector3().addVectors(base, tip).multiplyScalar(0.5);
  m.cylinder(0.017, 0.02, 0.32, 6, new THREE.Matrix4().compose(mid, new THREE.Quaternion().setFromEuler(new THREE.Euler(0.45, 0, 0)), new THREE.Vector3(1, 1, 1)), { color: IRON, noise: 0.03 });
  addMesh(g, w, MAT.character, 'wood');
  addMesh(g, m, MAT.metal, 'metal');
  return g;
}

function pyeongon(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 5 });
  const m = new MeshBuilder({ seed: 5 });
  // 편곤: 긴 자루(1.5 m) + 사슬 + 짧은 편(0.45 m, 쇠테)
  w.cylinder(0.02, 0.024, 1.5, 6, T(0, 0.75, 0), { color: WOOD, noise: 0.05 });
  m.cylinder(0.026, 0.026, 0.05, 6, T(0, 1.5, 0), { color: IRON, noise: 0 });
  m.torus(0.02, 0.005, 3, 6, T(0, 1.545, 0, 0, Math.PI / 2, 0), { color: IRON, noise: 0 });
  m.torus(0.02, 0.005, 3, 6, T(0, 1.575, 0.004), { color: IRON, noise: 0 });
  const base = new THREE.Vector3(0, 1.595, 0.008);
  const ang = 0.55;
  const tip = new THREE.Vector3(0, base.y + 0.45 * Math.cos(ang), base.z + 0.45 * Math.sin(ang));
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(ang, 0, 0));
  w.cylinder(0.02, 0.022, 0.45, 6, new THREE.Matrix4().compose(new THREE.Vector3().addVectors(base, tip).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)), { color: WOOD_DARK, noise: 0.05 });
  for (const f of [0.15, 0.5, 0.85]) {
    const p = new THREE.Vector3().lerpVectors(base, tip, f);
    m.cylinder(0.025, 0.025, 0.03, 6, new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)), { color: IRON, noise: 0 });
  }
  addMesh(g, w, MAT.character, 'wood');
  addMesh(g, m, MAT.metal, 'metal');
  return g;
}

/** 약간 휜 외날 칼날 (날 = +Z, 등 = -Z, 끝이 등 쪽으로 휨) */
function curvedBlade(m: MeshBuilder, y0: number, len: number, width: number, thick: number, curve: number, color: string, segs = 4): void {
  let y = y0;
  let z = 0;
  let ang = 0;
  const segLen = len / (segs + 1);
  const dA = curve / segs;
  for (let i = 0; i < segs; i++) {
    const am = ang + dA / 2;
    const cy = y + Math.cos(am) * segLen * 0.5;
    const cz = z - Math.sin(am) * segLen * 0.5;
    const wTaper = width * (1 - (i / (segs + 1)) * 0.25);
    m.box(thick, segLen * 1.04, wTaper, T(0, cy, cz, -am, 0, 0), { color, noise: 0.02, shadeTop: 0.1 });
    y += Math.cos(am) * segLen;
    z -= Math.sin(am) * segLen;
    ang += dA;
  }
  // 칼끝 (날 쪽에서 등 쪽으로 비스듬히)
  const tw = width * 0.72;
  const v = [
    -thick / 2, 0, tw / 2, thick / 2, 0, tw / 2, 0, segLen * 1.1, -tw * 0.45,
    thick / 2, 0, -tw / 2, -thick / 2, 0, -tw / 2, 0, segLen * 1.1, -tw * 0.45,
    -thick / 2, 0, -tw / 2, -thick / 2, 0, tw / 2, 0, segLen * 1.1, -tw * 0.45,
    thick / 2, 0, tw / 2, thick / 2, 0, -tw / 2, 0, segLen * 1.1, -tw * 0.45,
  ];
  m.tris(v, T(0, y, z, -ang, 0, 0), { color, noise: 0.02 });
}

function hwando(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 6 });
  const m = new MeshBuilder({ seed: 6 });
  // 자루 (검은 감은 손잡이) + 병두 + 코등이 + 휜 칼날
  w.cylinder(0.016, 0.018, 0.21, 6, T(0, 0.115, 0, 0, 0, 0, 1, 1, 1.25), { color: HILT, noise: 0.03 });
  for (let i = 0; i < 4; i++) w.box(0.038, 0.006, 0.046, T(0, 0.04 + i * 0.05, 0, 0, 0.6, 0), { color: '#3e2c1c', noise: 0 });
  m.cylinder(0.02, 0.018, 0.02, 6, T(0, 0.01, 0, 0, 0, 0, 1, 1, 1.2), { color: BRASS, noise: 0 });
  m.cylinder(0.04, 0.04, 0.008, 10, T(0, 0.224, 0, 0, 0, 0, 0.85, 1, 1.15), { color: BRASS, noise: 0 });
  m.cylinder(0.019, 0.019, 0.025, 6, T(0, 0.24, 0, 0, 0, 0, 1, 1, 1.3), { color: BRASS, noise: 0 });
  curvedBlade(m, 0.252, 0.7, 0.032, 0.007, 0.12, STEEL, 4);
  addMesh(g, w, MAT.character, 'hilt');
  addMesh(g, m, MAT.metal, 'blade');
  return g;
}

function bisu(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 7 });
  const m = new MeshBuilder({ seed: 7 });
  w.cylinder(0.013, 0.015, 0.1, 6, T(0, 0.05, 0, 0, 0, 0, 1, 1, 1.2), { color: HILT, noise: 0.03 });
  m.box(0.016, 0.008, 0.04, T(0, 0.104, 0), { color: BRASS, noise: 0 });
  curvedBlade(m, 0.108, 0.19, 0.022, 0.005, 0.04, STEEL, 2);
  addMesh(g, w, MAT.character, 'hilt');
  addMesh(g, m, MAT.metal, 'blade');
  return g;
}

function spear(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 8 });
  const m = new MeshBuilder({ seed: 8 });
  const L = 3.2;
  w.cylinder(0.016, 0.019, L, 6, T(0, L / 2, 0), { color: WOOD, noise: 0.05 });
  m.cylinder(0.02, 0.018, 0.06, 6, T(0, 0.03, 0), { color: IRON, noise: 0 });
  m.cylinder(0.017, 0.022, 0.1, 6, T(0, L + 0.04, 0), { color: IRON, noise: 0 });
  // 잎사귀꼴 창날 (납작한 팔면체)
  m.sphere(0.5, 4, 2, T(0, L + 0.2, 0, 0, Math.PI / 4, 0, 0.05, 0.28, 0.018), { color: STEEL, noise: 0.02 });
  // 붉은 상모(술)
  w.cone(0.05, 0.12, 6, T(0, L - 0.04, 0, Math.PI, 0, 0), { color: RED, noise: 0.05 });
  addMesh(g, w, MAT.character, 'wood');
  addMesh(g, m, MAT.metal, 'metal');
  return g;
}

function dangpa(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 9 });
  const m = new MeshBuilder({ seed: 9 });
  const L = 2.3;
  w.cylinder(0.017, 0.02, L, 6, T(0, L / 2, 0), { color: WOOD, noise: 0.05 });
  m.cylinder(0.02, 0.018, 0.05, 6, T(0, 0.025, 0), { color: IRON, noise: 0 });
  m.cylinder(0.02, 0.024, 0.1, 6, T(0, L + 0.03, 0), { color: IRON, noise: 0 });
  // 삼지창: 가운데 날 + 좌우로 휘어 올라가는 곁날
  m.box(0.022, 0.32, 0.012, T(0, L + 0.24, 0), { color: STEEL, noise: 0.02 });
  m.cone(0.016, 0.06, 4, T(0, L + 0.43, 0, 0, Math.PI / 4, 0, 1, 1, 0.5), { color: STEEL, noise: 0 });
  m.box(0.24, 0.025, 0.014, T(0, L + 0.1, 0), { color: IRON, noise: 0 });
  for (const sx of [-1, 1]) {
    bar(m, new THREE.Vector3(sx * 0.11, L + 0.1, 0), new THREE.Vector3(sx * 0.13, L + 0.3, 0), 0.018, 0.012, STEEL);
    m.cone(0.012, 0.05, 4, T(sx * 0.132, L + 0.325, 0, 0, 0, -sx * 0.1), { color: STEEL, noise: 0 });
  }
  addMesh(g, w, MAT.character, 'wood');
  addMesh(g, m, MAT.metal, 'metal');
  return g;
}

function nangseon(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 10 });
  const m = new MeshBuilder({ seed: 10 });
  const L = 3.5;
  const bamboo = '#a7a05a';
  w.cylinder(0.018, 0.024, L, 6, T(0, L / 2, 0), { color: bamboo, noise: 0.05 });
  for (let y = 0.3; y < L; y += 0.35) w.cylinder(0.026, 0.026, 0.02, 6, T(0, y, 0), { color: '#7d7a3c', noise: 0 });
  // 위쪽 1.3 m 에 비스듬한 가지들
  let i = 0;
  for (let y = L - 1.25; y < L - 0.1; y += 0.16) {
    const a = i * 2.1;
    const len = 0.28 - (y - (L - 1.25)) * 0.12;
    const dir = new THREE.Vector3(Math.sin(a), 1.1, Math.cos(a)).normalize();
    bar(w, new THREE.Vector3(0, y, 0), new THREE.Vector3(dir.x * len, y + dir.y * len, dir.z * len), 0.01, 0.01, '#8c8746');
    i++;
  }
  m.cone(0.02, 0.18, 4, T(0, L + 0.09, 0), { color: STEEL, noise: 0 });
  addMesh(g, w, MAT.character, 'wood');
  addMesh(g, m, MAT.metal, 'metal');
  return g;
}

function jujang(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 11 });
  const m = new MeshBuilder({ seed: 11 });
  const L = 1.7;
  // 주장: 붉게 칠한 곤봉형 막대
  w.cylinder(0.024, 0.02, L, 6, T(0, L / 2, 0), { color: '#a3291f', noise: 0.04 });
  m.cylinder(0.025, 0.025, 0.05, 6, T(0, 0.025, 0), { color: IRON, noise: 0 });
  m.cylinder(0.027, 0.027, 0.06, 6, T(0, L - 0.03, 0), { color: IRON, noise: 0 });
  addMesh(g, w, MAT.character, 'wood');
  addMesh(g, m, MAT.metal, 'metal');
  return g;
}

function stone(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 12 });
  w.add(new THREE.IcosahedronGeometry(0.05, 0), T(0, 0, 0, 0.3, 0.5, 0.1, 1, 0.82, 0.95), { color: '#8d877c', noise: 0.1 });
  addMesh(g, w, MAT.character, 'stone');
  return g;
}

/** 각궁: 줌통 원점, 활 등 +Z, 시위 -Z */
const BOW_PROFILE: [number, number][] = [[0, 0], [0.15, -0.045], [0.3, -0.13], [0.44, -0.2], [0.57, -0.155]];
const BOW_TIP_Y = 0.57;
const BOW_TIP_Z = -0.155;

function bow(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 13 });
  for (const sy of [1, -1]) {
    for (let i = 0; i < BOW_PROFILE.length - 1; i++) {
      const a = new THREE.Vector3(0, BOW_PROFILE[i][0] * sy, BOW_PROFILE[i][1]);
      const b = new THREE.Vector3(0, BOW_PROFILE[i + 1][0] * sy, BOW_PROFILE[i + 1][1]);
      const tipSeg = i === BOW_PROFILE.length - 2;
      bar(w, a, b, tipSeg ? 0.022 : 0.03, tipSeg ? 0.018 : 0.02, tipSeg ? '#c9b48a' : i === 0 ? '#3a2a1e' : '#2e2119', 0.04);
    }
    w.box(0.026, 0.02, 0.03, T(0, BOW_TIP_Y * sy, BOW_TIP_Z), { color: '#e0d6bc', noise: 0 });
  }
  // 줌통 감개
  w.box(0.038, 0.12, 0.03, T(0, 0, 0.002), { color: '#7a2a1e', noise: 0.03 });
  addMesh(g, w, MAT.character, 'limbs');
  // 시위 (단위 길이 — 리그가 회전·크기 조절)
  const top = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(new THREE.BoxGeometry(0.004, 1, 0.004).translate(0, -0.5, 0), MAT.character);
  const bot = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(new THREE.BoxGeometry(0.004, 1, 0.004).translate(0, 0.5, 0), MAT.character);
  for (const s of [top, bot]) {
    const geo = s.geometry.toNonIndexed();
    s.geometry.dispose();
    const n = geo.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([0.9, 0.87, 0.78], i * 3);
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.deleteAttribute('uv');
    s.geometry = geo;
  }
  top.name = 'bowStringTop';
  bot.name = 'bowStringBot';
  top.position.set(0, BOW_TIP_Y, BOW_TIP_Z);
  top.scale.y = BOW_TIP_Y;
  bot.position.set(0, -BOW_TIP_Y, BOW_TIP_Z);
  bot.scale.y = BOW_TIP_Y;
  g.add(top, bot);
  g.userData.bowString = { tipY: BOW_TIP_Y, tipZ: BOW_TIP_Z, restZ: BOW_TIP_Z };
  return g;
}

/** 조총: 원점 = 손목, 총구 +Y, 윗면 -Z, 용두 -X */
function jochong(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 14 });
  const m = new MeshBuilder({ seed: 14 });
  // 개머리 (뺨에 대는 짧고 굽은 개머리)
  w.box(0.04, 0.26, 0.075, T(0, -0.16, 0.012, -0.12, 0, 0), { color: WOOD, noise: 0.05 });
  // 손목
  w.box(0.032, 0.12, 0.04, T(0, 0.0, 0.0), { color: WOOD, noise: 0.05 });
  // 총대 (총열 아래)
  w.box(0.036, 0.78, 0.034, T(0, 0.42, -0.008), { color: WOOD, noise: 0.05 });
  // 꽂을대
  w.box(0.008, 0.7, 0.008, T(0, 0.45, 0.014), { color: WOOD_DARK, noise: 0 });
  // 팔각 총열
  m.cylinder(0.014, 0.016, 1.0, 8, T(0, 0.5, -0.032), { color: '#3e3f42', noise: 0.03 });
  m.cylinder(0.018, 0.018, 0.03, 8, T(0, 0.995, -0.032), { color: '#3e3f42', noise: 0 });
  // 가늠쇠·가늠자
  m.box(0.006, 0.012, 0.012, T(0, 0.97, -0.05), { color: BRASS, noise: 0 });
  m.box(0.012, 0.014, 0.012, T(0, 0.12, -0.05), { color: BRASS, noise: 0 });
  // 화약 접시 + 용두(서펜틴) — 오른쪽(-X)
  m.box(0.02, 0.03, 0.012, T(-0.024, 0.12, -0.03), { color: BRASS, noise: 0 });
  m.box(0.008, 0.07, 0.01, T(-0.026, 0.07, -0.02, -0.6, 0, 0), { color: BRASS, noise: 0 });
  m.box(0.008, 0.03, 0.01, T(-0.026, 0.1, -0.045, 0.6, 0, 0), { color: BRASS, noise: 0 });
  // 방아쇠
  m.box(0.006, 0.025, 0.02, T(0, 0.04, 0.03, 0.4, 0, 0), { color: BRASS, noise: 0 });
  // 총열 고정 띠
  for (const y of [0.3, 0.55, 0.78]) m.box(0.04, 0.012, 0.06, T(0, y, -0.018), { color: BRASS, noise: 0 });
  // 화승 (붉은 노끈)
  w.torus(0.03, 0.006, 3, 8, T(0.03, -0.05, 0.02, 0, Math.PI / 2, 0), { color: '#8a5a3a', noise: 0 });
  addMesh(g, w, MAT.character, 'stock');
  addMesh(g, m, MAT.metal, 'barrel');
  return g;
}

function lantern(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 15 });
  const p = new MeshBuilder({ seed: 15 });
  // 손잡이 막대 + 고리 + 위·아래 덮개 + 청사초롱 (위 청색, 몸 홍색) + 술
  w.cylinder(0.012, 0.012, 0.14, 5, T(0, 0.04, 0), { color: WOOD_DARK, noise: 0 });
  w.box(0.004, 0.1, 0.004, T(0, -0.08, 0), { color: '#2a2a2a', noise: 0 });
  w.cylinder(0.07, 0.1, 0.035, 8, T(0, -0.145, 0), { color: WOOD_DARK, noise: 0.03 });
  w.cylinder(0.1, 0.08, 0.03, 8, T(0, -0.445, 0), { color: WOOD_DARK, noise: 0.03 });
  w.cone(0.025, 0.09, 5, T(0, -0.5, 0, Math.PI, 0, 0), { color: '#b8352a', noise: 0 });
  p.cylinder(0.11, 0.115, 0.08, 8, T(0, -0.2, 0), { color: '#3a5a9a', noise: 0.03 });
  p.cylinder(0.115, 0.1, 0.19, 8, T(0, -0.335, 0), { color: '#d0452f', noise: 0.03 });
  addMesh(g, w, MAT.character, 'frame');
  addMesh(g, p, MAT.lantern, 'paper');
  g.userData.lightOffset = [0, -0.3, 0];
  return g;
}

function arrow(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 16 });
  // 0.85 m, +Z 방향, 중심 원점. 촉(+Z), 깃(-Z)
  w.box(0.008, 0.008, 0.78, T(0, 0, -0.015), { color: '#c9b78e', noise: 0.03 });
  w.cone(0.011, 0.06, 4, T(0, 0, 0.395, Math.PI / 2, 0, 0), { color: '#55585c', noise: 0 });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    w.box(0.002, 0.026, 0.11, T(Math.sin(a) * 0.012, Math.cos(a) * 0.012, -0.34, 0, 0, -a), { color: i === 0 ? '#9e2a22' : '#ece6d6', noise: 0 });
  }
  w.box(0.012, 0.012, 0.015, T(0, 0, -0.415), { color: '#3d2a1a', noise: 0 });
  addMesh(g, w, MAT.character, 'arrow');
  return g;
}

function shell(): THREE.Group {
  const g = new THREE.Group();
  const m = new MeshBuilder({ seed: 17 });
  m.sphere(0.12, 8, 6, T(), { color: '#2e2f31', noise: 0.04 });
  addMesh(g, m, MAT.metal, 'shell');
  return g;
}

/** 왜검: 환도보다 길고 휜 외날, 끈을 마름모로 감은 자루 + 둥근 코등이 (칼집 없음) */
function waegeom(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 18 });
  const m = new MeshBuilder({ seed: 18 });
  // 자루 (상어가죽 흰 바탕 + 검은 끈 마름모 감기)
  w.cylinder(0.017, 0.018, 0.25, 6, T(0, 0.135, 0, 0, 0, 0, 1, 1, 1.3), { color: '#e4dccb', noise: 0.02 });
  for (let i = 0; i < 6; i++) {
    const y = 0.03 + i * 0.04;
    w.box(0.04, 0.01, 0.05, T(0, y, 0, 0, 0.75, 0.35), { color: '#1a1714', noise: 0 });
    w.box(0.04, 0.01, 0.05, T(0, y + 0.02, 0, 0, -0.75, -0.35), { color: '#1a1714', noise: 0 });
  }
  m.cylinder(0.02, 0.018, 0.022, 6, T(0, 0.011, 0, 0, 0, 0, 1, 1, 1.25), { color: '#2e2c2a', noise: 0 });
  // 둥근 코등이 (쓰바) + 하바키
  m.cylinder(0.042, 0.042, 0.007, 12, T(0, 0.264, 0, 0, 0, 0, 1, 1, 1.1), { color: '#2e2c2a', noise: 0 });
  m.cylinder(0.016, 0.016, 0.025, 6, T(0, 0.28, 0, 0, 0, 0, 0.8, 1, 1.4), { color: BRASS, noise: 0 });
  curvedBlade(m, 0.292, 0.74, 0.03, 0.007, 0.2, STEEL, 5);
  addMesh(g, w, MAT.character, 'hilt');
  addMesh(g, m, MAT.metal, 'blade');
  return g;
}

/** 곡괭이: 긴 나무 자루 + 양쪽으로 뻗은 쇠 머리 (한쪽 뾰족, 한쪽 납작) */
function pickaxe(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 19 });
  const m = new MeshBuilder({ seed: 19 });
  const L = 0.92;
  w.cylinder(0.019, 0.024, L, 6, T(0, L / 2, 0), { color: WOOD, noise: 0.05 });
  w.cylinder(0.026, 0.026, 0.04, 6, T(0, 0.02, 0), { color: WOOD_DARK, noise: 0 });
  m.box(0.05, 0.07, 0.07, T(0, L - 0.02, 0), { color: IRON, noise: 0.03 });
  // 앞(+Z) 뾰족 날 — 살짝 아래로 휨
  m.cone(0.028, 0.3, 5, T(0, L - 0.04, 0.18, Math.PI / 2 + 0.18, 0, 0, 1, 1, 0.8), { color: IRON, noise: 0.03 });
  // 뒤 납작 날
  m.box(0.07, 0.035, 0.2, T(0, L - 0.05, -0.13, -0.18, 0, 0), { color: IRON, noise: 0.03 });
  addMesh(g, w, MAT.character, 'wood');
  addMesh(g, m, MAT.metal, 'metal');
  return g;
}

/** 횃불: 나무 막대 + 감은 기름 헝겊 + 불꽃 (MAT.lantern — 밤에 빛남). userData.lightOffset = 불꽃 위치 */
function torch(): THREE.Group {
  const g = new THREE.Group();
  const w = new MeshBuilder({ seed: 20 });
  const p = new MeshBuilder({ seed: 20 });
  const L = 0.62;
  w.cylinder(0.018, 0.022, L, 6, T(0, L / 2 - 0.1, 0), { color: WOOD, noise: 0.06 });
  // 감은 헝겊 (그을린 색) + 묶은 끈
  w.cylinder(0.04, 0.034, 0.15, 6, T(0, L - 0.08, 0), { color: '#3a2a1e', noise: 0.12 });
  w.cylinder(0.042, 0.042, 0.015, 6, T(0, L - 0.14, 0), { color: '#6e5a3e', noise: 0 });
  // 불꽃 (등불 머티리얼)
  p.cone(0.055, 0.2, 6, T(0, L + 0.08, 0), { color: '#ff9a2a', noise: 0.08 });
  p.cone(0.032, 0.17, 5, T(0.01, L + 0.15, 0.005, 0.12, 0, -0.1), { color: '#ffd060', noise: 0.05 });
  addMesh(g, w, MAT.character, 'wood');
  addMesh(g, p, MAT.lantern, 'flame');
  g.userData.lightOffset = [0, L + 0.12, 0];
  g.userData.fire = true;
  return g;
}

const BUILDERS: Record<string, () => THREE.Group> = {
  club, iron_flail: ironFlail, pyeongon, hwando, bisu, spear, dangpa, nangseon, jujang,
  stone, bow, jochong, lantern, arrow, shell, waegeom, pickaxe, torch,
};

/** 블렌더 모형이 있으면 겉모습을 갈아 끼움 (활시위·불빛 자리 같은 값은 그대로) */
function sculpted(kind: string, g: THREE.Group): THREE.Group {
  const geos = KITS.weapons?.geometries(kind) ?? [];
  if (!geos.length) return g;
  for (const o of [...g.children]) {
    if (o.name.startsWith('bowString')) continue;
    o.removeFromParent();
    (o as THREE.Mesh).geometry?.dispose();
  }
  for (const { cls, geometry } of geos) {
    const m = new THREE.Mesh(geometry, classMaterial(cls, MAT.body));
    m.name = cls === 'M' ? 'metal' : cls === 'L' ? 'paper' : 'wood';
    g.add(m);
  }
  return g;
}

export function weaponKinds(): string[] {
  return Object.keys(BUILDERS);
}

export class WeaponFactory {
  private templates = new Map<string, THREE.Group>();

  /** null = 알 수 없는 kind */
  build(entry: AssetManifestEntry): THREE.Group | null {
    const kind = String(entry.procedural.kind ?? '');
    let t = this.templates.get(entry.assetId);
    if (!t) {
      const fn = BUILDERS[kind];
      if (!fn) return null;
      t = finish(sculpted(kind, fn()), entry.assetId);
      this.templates.set(entry.assetId, t);
    }
    const c = t.clone(true);
    c.userData = { ...t.userData };
    return c;
  }

  dispose(): void {
    for (const t of this.templates.values()) {
      t.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
    }
    this.templates.clear();
  }
}
