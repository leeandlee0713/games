import * as THREE from 'three';
import type { AssetManifestEntry } from '../../../core/types';
import type { CharacterRig, ColliderSpec, MountRig, RigState } from '../IAssetProvider';
import { MeshBuilder, T } from './MeshBuilder';
import { MAT, pal } from './Materials';
import { ROW_PIVOT, rowAmp, rowHandle, rowRate } from './ProceduralRig';

/**
 * 탈것.
 * - veh_horse: MountRig (다리 = 피벗 그룹, 속도에 따라 평보/습보), 안장 소켓 높이 ≈ 1.47 m.
 * - veh_cannon_cart: 두 바퀴 포차에 얹은 불랑기포 (정적, userData.colliders).
 * - veh_gama: 사인교 가마 (정적, userData.colliders).
 * - veh_oxcart: 달구지 MountRig (소 걸음·바퀴 회전), saddle = 마부 발판, 탄 사람 'drive'.
 * - veh_boat: 나룻배 MountRig (원점 y=0 = 수면), saddle = 선미 노 젓는 자리, 탄 사람 'row'.
 * - veh_gama_carried: 가마꾼 4명이 멘 사인교 MountRig, saddle = 가마 안 바닥, 탄 사람 'sit'.
 * 모두 +Z 정면, 원점 = 바닥 중심.
 *
 * MountRig root.userData 공통: length, width, height, colliderHalf, colliderCenter (root 로컬), colliders, maxSpeed (m/s),
 * riderLocomotion (탄 사람 리그에 줄 이동 상태).
 */

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const sstep = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

function geoOf(mb: MeshBuilder): THREE.BufferGeometry {
  const g = mb.build();
  g.userData.shared = true;
  return g;
}

function meshOf(geo: THREE.BufferGeometry, mat: THREE.Material, name: string): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.name = name;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// ───────────────────────── 말 ─────────────────────────

/** 말 치수: s = 몸 배율, kL = 다리 길이 배율, dy = 몸통 내림 (다리 위 끝이 몸에 붙도록) */
interface HorseDims {
  s: number;
  kL: number;
  dy: number;
  maxSpeed: number;
}
const HORSE_DIMS: HorseDims = { s: 1, kL: 1, dy: 0, maxSpeed: 13 };
/** 제주 조랑말: 몸 0.86배, 다리 0.78배 (짧고 굵은 다리), 기갑 ≈ 1.17 m */
const PONY_DIMS: HorseDims = { s: 0.86, kL: 0.78, dy: 1.02 * 0.78 - 1.02 * 0.86, maxSpeed: 10 };

interface HorseGeo {
  dims: HorseDims;
  body: THREE.BufferGeometry;
  neck: THREE.BufferGeometry;
  tail: THREE.BufferGeometry;
  upperF: THREE.BufferGeometry;
  lowerF: THREE.BufferGeometry;
  upperH: THREE.BufferGeometry;
  lowerH: THREE.BufferGeometry;
}

const LEG_TOP_Y = 1.02;
const HORSE_Z = 0.86;
const UPPER_LEN = 0.47;
const LOWER_LEN = 0.55;

function buildHorseGeo(colors: Record<string, string>, dims: HorseDims = HORSE_DIMS): HorseGeo {
  const pony = dims !== HORSE_DIMS;
  const body = colors.body ?? '#5a3f2b';
  const mane = colors.mane ?? '#1d1612';
  const saddle = colors.saddle ?? '#7a2a24';
  const hoof = colors.hoof ?? '#2a2420';
  const light = new THREE.Color(body).multiplyScalar(1.12).getStyle();

  // 몸통 (타원 원통) + 가슴 + 엉덩이 + 기갑 + 안장·언치·등자
  const b = new MeshBuilder({ seed: 21, soft: true, surface: 'none' });
  const barrel: [number, number, number, number][] = [
    [1.2, -0.99, 0.05, 0.08], [1.2, -0.93, 0.17, 0.2], [1.19, -0.8, 0.25, 0.285], [1.19, -0.6, 0.285, 0.325], [1.165, -0.35, 0.27, 0.3],
    [1.14, -0.05, 0.285, 0.31], [1.155, 0.2, 0.275, 0.315], [1.19, 0.42, 0.255, 0.33], [1.2, 0.62, 0.235, 0.29], [1.19, 0.78, 0.18, 0.21], [1.19, 0.87, 0.07, 0.09],
  ];
  /** 몸통 단면을 z 에서 읽어 조금 띄운 띠 (언치·뱃대끈·가슴걸이) */
  const band = (z0: number, z1: number, off: number, color: string, arc?: [number, number], surf?: 'cloth'): void => {
    const pts: [number, number, number, number][] = [];
    const k = Math.max(1, Math.round((z1 - z0) / 0.12));
    for (let i = 0; i <= k; i++) {
      const z = z0 + ((z1 - z0) * i) / k;
      let j = 0;
      while (j < barrel.length - 2 && barrel[j + 1][1] < z) j++;
      const A = barrel[j], B = barrel[j + 1], t = (z - A[1]) / (B[1] - A[1]);
      pts.push([A[0] + (B[0] - A[0]) * t, z, A[2] + (B[2] - A[2]) * t + off, A[3] + (B[3] - A[3]) * t + off]);
    }
    b.sweep(pts, 18, T(), { color, noise: 0.03, surf }, { arc, caps: false });
  };
  b.sweep(barrel, 18, T(), { color: body, noise: 0.03, shadeBottom: 0.22 });
  // 앞가슴 근육
  for (const sx of [-1, 1]) b.sphere(0.13, 10, 7, T(sx * 0.1, 1.12, 0.74, 0.2, 0, 0, 0.85, 1.25, 0.8), { color: body, noise: 0.03, shadeBottom: 0.15 });
  // 언치(안장 깔개)·다래(흙받이)·뱃대끈
  band(-0.3, 0.32, 0.014, '#2b3d63', [-1.55, 1.55], 'cloth');
  band(-0.27, 0.29, 0.02, '#c9a24a', [-1.62, -1.5]);
  band(-0.27, 0.29, 0.02, '#c9a24a', [1.5, 1.62]);
  band(-0.16, 0.24, 0.026, '#4a2f1e', [0.75, 1.95]);
  band(-0.16, 0.24, 0.026, '#4a2f1e', [-1.95, -0.75]);
  band(0.06, 0.12, 0.012, '#3a2a1a');
  // 안장: 앞가리개와 뒷가리개가 솟은 자리
  b.sweep([[1.5, -0.24, 0.17, 0.05], [1.475, -0.16, 0.19, 0.045], [1.46, 0.0, 0.17, 0.045], [1.475, 0.15, 0.17, 0.045], [1.505, 0.25, 0.13, 0.05]], 14, T(), { color: saddle, noise: 0.02 });
  b.sweep([[1.44, 0.23, 0.17, 0.05], [1.5, 0.255, 0.15, 0.03], [1.565, 0.285, 0.09, 0.02], [1.58, 0.29, 0.03, 0.01]], 12, T(), { color: saddle, noise: 0.02 });
  b.sweep([[1.44, -0.22, 0.19, 0.05], [1.5, -0.245, 0.18, 0.03], [1.55, -0.275, 0.12, 0.02], [1.565, -0.28, 0.04, 0.01]], 12, T(), { color: saddle, noise: 0.02 });
  for (const sx of [-1, 1]) {
    b.box(0.016, 0.5, 0.034, T(sx * 0.315, 1.18, 0.08, 0, 0, sx * 0.05), { color: '#3a2a1a', noise: 0 });
    b.torus(0.055, 0.011, 5, 10, T(sx * 0.33, 0.93, 0.08, 0, Math.PI / 2, 0), { color: '#5d5f62', noise: 0 });
    b.box(0.07, 0.016, 0.1, T(sx * 0.33, 0.885, 0.08), { color: '#5d5f62', noise: 0 });
  }
  // 가슴걸이·후걸이 (붉은 끈)와 늘어뜨린 술
  band(0.58, 0.62, 0.012, saddle);
  band(-0.74, -0.7, 0.012, saddle, [-2.0, 2.0]);
  for (const a of [-0.9, -0.45, 0, 0.45, 0.9]) b.cone(0.022, 0.09, 6, T(Math.sin(a) * 0.2, 1.02 - Math.cos(a) * 0.05, 0.62 + Math.cos(a) * 0.17, 0.12, 0, 0), { color: saddle, noise: 0.05 });

  // 목·머리 (피벗: 기갑 앞, y 1.35, z 0.62)
  const n = new MeshBuilder({ seed: 22, soft: true, surface: 'none' });
  const crest: [number, number, number, number][] = [
    [-0.16, -0.14, 0.17, 0.25], [0.03, 0.05, 0.135, 0.215], [0.22, 0.19, 0.098, 0.168], [0.4, 0.3, 0.08, 0.13], [0.53, 0.37, 0.073, 0.108], [0.62, 0.42, 0.055, 0.075],
  ];
  n.sweep(crest, 14, T(), { color: body, noise: 0.03 });
  // 머리: 정수리에서 볼을 지나 콧등으로 좁아짐
  n.sweep([[0.665, 0.33, 0.03, 0.035], [0.635, 0.375, 0.07, 0.085], [0.565, 0.45, 0.084, 0.115], [0.475, 0.54, 0.071, 0.095], [0.385, 0.625, 0.055, 0.07]], 14, T(), { color: body, noise: 0.03 });
  n.sweep([[0.39, 0.62, 0.0555, 0.0705], [0.325, 0.68, 0.052, 0.063], [0.275, 0.725, 0.052, 0.058], [0.245, 0.752, 0.034, 0.038]], 14, T(), { color: light, noise: 0.03 });
  for (const sx of [-1, 1]) {
    n.sweep([[0.6, 0.35, 0.022, 0.022], [0.665, 0.34, 0.027, 0.02], [0.715, 0.342, 0.022, 0.015], [0.755, 0.35, 0.003, 0.003]], 8, T(sx * 0.042, 0, 0, 0, 0, 0), { color: body, noise: 0 });
    n.sphere(0.02, 8, 6, T(sx * 0.074, 0.585, 0.475, 0, 0, 0, 0.6, 1, 1.1), { color: '#120d0a', noise: 0 });
    n.box(0.012, 0.012, 0.05, T(sx * 0.078, 0.61, 0.475, 0.8, 0, 0), { color: shadeHex(body, 0.7), noise: 0 });
    n.sphere(0.011, 7, 5, T(sx * 0.034, 0.285, 0.763, 0, 0, 0, 0.8, 1.3, 0.6), { color: '#1a1210', noise: 0 });
  }
  // 갈기: 목덜미를 따라 한쪽으로 늘어진 가닥
  const locks = 9;
  for (let i = 0; i < locks; i++) {
    const t = (i / (locks - 1)) * 3.7 + 1.0;
    const j = Math.min(crest.length - 2, Math.floor(t)), f = t - j;
    const A = crest[j], B = crest[j + 1];
    const y = A[0] + (B[0] - A[0]) * f, z = A[1] + (B[1] - A[1]) * f, h = A[3] + (B[3] - A[3]) * f;
    const cy = y + h * 0.62, cz = z - h * 0.8;
    const L = (pony ? 0.24 : 0.17) + 0.03 * Math.sin(i * 2.1);
    for (const sx of pony ? [-1, 1] : [1]) {
      n.sweep([[-L, 0.055, 0.004, 0.012], [-L * 0.6, 0.035, 0.016, 0.045], [-L * 0.2, 0.012, 0.022, 0.058], [0.035, -0.005, 0.02, 0.05]], 8, T(sx * 0.03, cy, cz, 0, 0, sx * (0.36 - i * 0.012)), { color: mane, noise: 0.1 });
    }
    n.box(0.036, 0.07, 0.09, T(0, cy + 0.01, cz, -0.6, 0, 0), { color: mane, noise: 0.08 });
  }
  n.sweep([[0.52, 0.53, 0.004, 0.006], [0.59, 0.49, 0.022, 0.014], [0.66, 0.43, 0.034, 0.022], [0.7, 0.36, 0.026, 0.02]], 8, T(), { color: mane, noise: 0.08 });
  // 굴레 (붉은 끈) + 고삐
  n.sweep([[0.40, 0.612, 0.061, 0.077], [0.375, 0.635, 0.059, 0.074]], 14, T(), { color: saddle, noise: 0 }, { caps: false });
  n.sweep([[0.625, 0.385, 0.08, 0.098], [0.605, 0.405, 0.083, 0.107]], 14, T(), { color: saddle, noise: 0 }, { caps: false });
  for (const sx of [-1, 1]) {
    n.box(0.012, 0.03, 0.27, T(sx * 0.079, 0.5, 0.51, 0.8, 0, 0), { color: saddle, noise: 0 });
    n.box(0.012, 0.014, 0.68, T(sx * 0.1, 0.27, 0.33, -0.2, sx * 0.1, 0), { color: '#3a2a1a', noise: 0 });
  }

  // 꼬리 (피벗: 엉덩이 뒤, y 1.32, z -0.92)
  const t = new MeshBuilder({ seed: 23, soft: true, surface: 'none' });
  const tk = pony ? 1.35 : 1;
  t.sweep([[-0.82, -0.17, 0.006, 0.008], [-0.7, -0.19, 0.045 * tk, 0.05 * tk], [-0.48, -0.2, 0.066 * tk, 0.075 * tk], [-0.24, -0.17, 0.058 * tk, 0.066 * tk], [-0.07, -0.09, 0.042, 0.048], [0.02, 0.02, 0.034, 0.036]], 11, T(), { color: mane, noise: 0.1 });

  // 다리 (피벗 아래로 -Y): 위(넓적다리/팔뚝), 아래(정강이+발굽)
  const legUpper = (front: boolean): THREE.BufferGeometry => {
    const m = new MeshBuilder({ seed: front ? 24 : 25, soft: true, surface: 'none' });
    m.sweep(front
      ? [[0.12, 0, 0.06, 0.1], [0.0, 0.0, 0.083, 0.125], [-0.16, 0.0, 0.073, 0.092], [-0.32, 0.004, 0.052, 0.06], [-0.44, 0.004, 0.046, 0.053], [-0.49, 0, 0.042, 0.047]]
      : [[0.16, 0.02, 0.07, 0.16], [0.02, 0.01, 0.103, 0.195], [-0.14, 0.01, 0.092, 0.145], [-0.29, -0.012, 0.06, 0.082], [-0.41, -0.032, 0.046, 0.06], [-0.49, -0.032, 0.04, 0.05]],
    12, T(), { color: body, noise: 0.03 });
    return geoOf(m);
  };
  const legLower = (front: boolean): THREE.BufferGeometry => {
    const m = new MeshBuilder({ seed: front ? 26 : 27, soft: true, surface: 'none' });
    m.sweep([[0.045, 0, 0.038, 0.044], [0, 0.004, 0.044, 0.051], [-0.07, 0, 0.038, 0.044], [-0.16, -0.003, 0.029, 0.036], [-0.32, -0.003, 0.027, 0.033], [-0.4, -0.002, 0.034, 0.041], [-0.445, 0.006, 0.031, 0.035], [-0.485, 0.012, 0.04, 0.045]], 11, T(), { color: body, noise: 0.03 });
    m.sweep([[-0.49, -0.03, 0.03, 0.02], [-0.45, -0.036, 0.036, 0.026], [-0.4, -0.02, 0.026, 0.024]], 9, T(), { color: mane, noise: 0.06 });
    m.cylinder(0.05, 0.06, 0.08, 6, T(0, -LOWER_LEN + 0.04, 0.01), { color: hoof, noise: 0.02 });
    return geoOf(m);
  };
  // 전체 길이 ≈ 2.2 m 로 앞뒤 축소
  const { s, kL, dy } = dims;
  const zs = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.scale(1, 1, HORSE_Z).scale(s, s, s).translate(0, dy, 0);
  // 몸 부분 피벗 기준 지오메트리(목·꼬리)는 피벗 위치를 따로 옮기므로 배율만
  const ps = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.scale(1, 1, HORSE_Z).scale(s, s, s);
  const ls = (g: THREE.BufferGeometry): THREE.BufferGeometry => (pony ? g.scale(s * 1.12, kL, s * 1.12) : g);
  return {
    dims,
    body: zs(geoOf(b)), neck: ps(geoOf(n)), tail: ps(geoOf(t)),
    upperF: ls(legUpper(true)), lowerF: ls(legLower(true)), upperH: ls(legUpper(false)), lowerH: ls(legLower(false)),
  };
}

interface Leg {
  upper: THREE.Object3D;
  lower: THREE.Object3D;
  front: boolean;
  walkOff: number;
  gallopOff: number;
}

class HorseRig implements MountRig {
  readonly root: THREE.Group;
  readonly saddle: THREE.Object3D;
  private readonly body: THREE.Object3D;
  private readonly neck: THREE.Object3D;
  private readonly tail: THREE.Object3D;
  private readonly legs: Leg[] = [];
  private phase = 0;
  private time = Math.random() * 10;
  private gallopW = 0;

  private readonly kL: number;

  constructor(geo: HorseGeo, assetId: string) {
    const { s, kL, dy, maxSpeed } = geo.dims;
    this.kL = kL;
    this.root = new THREE.Group();
    this.root.name = assetId;
    this.body = new THREE.Group();
    this.body.name = 'body';
    this.root.add(this.body);
    this.body.add(meshOf(geo.body, MAT.body, 'torso'));
    this.neck = new THREE.Group();
    this.neck.name = 'neck';
    this.neck.position.set(0, 1.35 * s + dy, 0.62 * HORSE_Z * s);
    this.neck.add(meshOf(geo.neck, MAT.body, 'head'));
    this.body.add(this.neck);
    this.tail = new THREE.Group();
    this.tail.name = 'tail';
    this.tail.position.set(0, 1.32 * s + dy, -0.92 * HORSE_Z * s);
    this.tail.add(meshOf(geo.tail, MAT.body, 'tail'));
    this.body.add(this.tail);
    // 다리: LF, RF, LH, RH — 평보 4박 (LH 0, LF .25, RH .5, RF .75), 횡습보 (RH 0, LH .1, RF .5, LF .6)
    const defs: [number, number, boolean, number, number][] = [
      [0.17, 0.5, true, 0.25, 0.6],
      [-0.17, 0.5, true, 0.75, 0.5],
      [0.17, -0.58, false, 0.0, 0.1],
      [-0.17, -0.58, false, 0.5, 0.0],
    ];
    for (const [x, z, front, wo, go] of defs) {
      const upper = new THREE.Group();
      upper.position.set(x * s, LEG_TOP_Y * kL, z * HORSE_Z * s);
      upper.add(meshOf(front ? geo.upperF : geo.upperH, MAT.body, 'legUpper'));
      const lower = new THREE.Group();
      lower.position.set(0, -UPPER_LEN * kL, front ? 0 : -0.03 * s);
      lower.add(meshOf(front ? geo.lowerF : geo.lowerH, MAT.body, 'legLower'));
      upper.add(lower);
      this.body.add(upper);
      this.legs.push({ upper, lower, front, walkOff: wo, gallopOff: go });
    }
    this.saddle = new THREE.Object3D();
    this.saddle.name = 'saddle';
    this.saddle.position.set(0, 1.47 * s + dy, 0.0);
    this.body.add(this.saddle);
    const r3 = (v: number): number => Math.round(v * 1000) / 1000;
    const cHalf: [number, number, number] = [r3(0.32 * s), r3(0.45 * s), r3(0.95 * s)];
    const cCenter: [number, number, number] = [0, r3(1.1 * s + dy), r3(0.05 * s)];
    this.root.userData = {
      assetId, source: 'procedural',
      colliders: [{ center: cCenter, half: cHalf, tag: 'solid' }] as ColliderSpec[],
      length: r3(2.3 * s), width: r3(0.7 * s), height: r3(1.75 * s + dy),
      colliderHalf: cHalf, colliderCenter: cCenter,
      footprint: [r3(0.7 * s), r3(2.3 * s)],
      saddleHeight: r3(1.47 * s + dy),
      maxSpeed,
      riderLocomotion: 'mounted',
    };
  }

  update(dt: number, speed: number): void {
    const d = clamp(dt, 0, 0.1);
    this.time += d;
    const sp = Math.abs(speed);
    const gTarget = sstep(2.6, 3.4, sp);
    this.gallopW += (gTarget - this.gallopW) * (1 - Math.exp(-6 * d));
    const g = this.gallopW;
    const stride = (1.6 * (1 - g) + 3.0 * g) * this.kL;
    this.phase = (this.phase + (sp * d) / stride) % 1000;
    const moving = clamp(sp / 1.2, 0, 1);
    const amp = (0.38 * (1 - g) + 0.7 * g) * moving;
    const knee = (0.9 * (1 - g) + 1.3 * g) * moving;
    for (const leg of this.legs) {
      const off = leg.walkOff * (1 - g) + leg.gallopOff * g;
      const a = (this.phase + off) * Math.PI * 2;
      const swing = -Math.sin(a) * amp;
      const lift = Math.max(0, Math.cos(a)) * knee;
      leg.upper.rotation.x = swing + (leg.front ? 0 : 0.05);
      leg.lower.rotation.x = leg.front ? lift : lift * 0.7 + 0.05;
    }
    const pa = this.phase * Math.PI * 2;
    const idle = 1 - moving;
    // 몸통 흔들림·끄덕임
    this.body.position.y = (-Math.abs(Math.sin(pa * 2)) * 0.025 * (1 - g) - Math.abs(Math.sin(pa)) * 0.06 * g) * moving + Math.sin(this.time * 1.4) * 0.006 * idle;
    this.body.rotation.x = Math.sin(pa) * 0.06 * g * moving;
    this.neck.rotation.x = Math.sin(pa * 2) * 0.07 * (1 - g) * moving + Math.sin(pa) * 0.16 * g * moving + (Math.sin(this.time * 0.37) > 0.92 ? 0.25 : 0) * idle;
    this.neck.rotation.y = Math.sin(this.time * 0.21) * 0.15 * idle;
    this.tail.rotation.x = -0.15 - g * 0.6 * moving;
    this.tail.rotation.z = Math.sin(this.time * (1.7 + g * 4)) * (0.18 + 0.1 * moving);
  }

  dispose(): void {
    this.root.removeFromParent();
  }
}

// ───────────────────────── 불랑기포 수레 ─────────────────────────

function wheel(mb: MeshBuilder, x: number, y: number, z: number, r: number, wood: string, iron: string): void {
  mb.torus(r - 0.03, 0.035, 4, 14, T(x, y, z, 0, Math.PI / 2, 0, 1, 1, 1.6), { color: wood, noise: 0.05 });
  mb.torus(r, 0.012, 3, 14, T(x, y, z, 0, Math.PI / 2, 0, 1, 1, 3.5), { color: iron, noise: 0 });
  mb.cylinder(0.07, 0.07, 0.16, 8, T(x, y, z, 0, 0, Math.PI / 2), { color: wood, noise: 0.03 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI;
    mb.box(0.03, (r - 0.04) * 2, 0.035, T(x, y, z, a, 0, 0), { color: wood, noise: 0.04 });
  }
}

function buildCannonCart(assetId: string): THREE.Group {
  const wood = pal('wood', '#6b4a2b');
  const woodD = pal('woodDark', '#4a321d');
  const bronze = pal('bronze', '#4f5d4f');
  const w = new MeshBuilder({ seed: 31 });
  const m = new MeshBuilder({ seed: 31 });
  const R = 0.45;
  for (const sx of [-1, 1]) wheel(w, sx * 0.58, R, 0.1, R, wood, '#3e4044');
  w.cylinder(0.04, 0.04, 1.3, 6, T(0, R, 0.1, 0, 0, Math.PI / 2), { color: woodD, noise: 0.03 });
  // 포가 (꼬리가 땅에 닿는 두 갈래 가로대)
  for (const sx of [-1, 1]) {
    w.box(0.09, 0.12, 1.75, T(sx * 0.2, 0.42, -0.45, -0.28, 0, 0), { color: wood, noise: 0.05 });
  }
  w.box(0.5, 0.08, 0.1, T(0, 0.56, 0.12), { color: wood, noise: 0.04 });
  w.box(0.44, 0.06, 0.1, T(0, 0.33, -0.55, -0.28, 0, 0), { color: wood, noise: 0.04 });
  w.box(0.42, 0.1, 0.12, T(0, 0.1, -1.25), { color: woodD, noise: 0.04 });
  // 포 받침 (회전 거치대)
  w.box(0.3, 0.16, 0.5, T(0, 0.68, 0.1), { color: woodD, noise: 0.04 });
  m.box(0.05, 0.22, 0.05, T(0.16, 0.8, 0.15), { color: '#3e4044', noise: 0 });
  m.box(0.05, 0.22, 0.05, T(-0.16, 0.8, 0.15), { color: '#3e4044', noise: 0 });
  // 불랑기 모포 (청동) — 포구 +Z
  const by = 0.9;
  m.cylinder(0.075, 0.11, 1.6, 10, T(0, by, 0.25, Math.PI / 2, 0, 0), { color: bronze, noise: 0.03, shadeTop: 0.1 });
  for (const z of [0.85, 0.45, -0.05]) m.cylinder(0.12 - (z + 0.1) * 0.03, 0.12 - (z + 0.1) * 0.03, 0.05, 10, T(0, by, z, Math.PI / 2, 0, 0), { color: bronze, noise: 0.02 });
  m.cylinder(0.09, 0.09, 0.06, 10, T(0, by, 1.06, Math.PI / 2, 0, 0), { color: bronze, noise: 0.02 });
  // 자포 (뒤쪽 개방부에 끼우는 약실)
  m.box(0.16, 0.2, 0.36, T(0, by + 0.05, -0.68), { color: '#3b4a3c', noise: 0.04 });
  m.cylinder(0.06, 0.06, 0.08, 8, T(0, by + 0.19, -0.68), { color: '#3b4a3c', noise: 0 });
  // 손잡이 (꼬리 막대)
  m.cylinder(0.025, 0.025, 0.55, 6, T(0, by + 0.04, -1.1, Math.PI / 2 + 0.25, 0, 0), { color: '#3e4044', noise: 0 });
  const g = new THREE.Group();
  g.name = assetId;
  const wm = meshOf(geoOf(w), MAT.standard, 'carriage');
  const mm = meshOf(geoOf(m), MAT.metal, 'gun');
  g.add(wm, mm);
  const colliders: ColliderSpec[] = [
    { center: [0, 0.55, 0.1], half: [0.68, 0.55, 0.5], tag: 'solid' },
    { center: [0, 0.75, -0.65], half: [0.3, 0.4, 0.65], tag: 'solid' },
    { center: [0, 0.9, 0.85], half: [0.14, 0.14, 0.25], tag: 'solid' },
  ];
  g.userData = { assetId, source: 'procedural', colliders, footprint: [1.4, 2.6] };
  return g;
}

// ───────────────────────── 사인교 가마 ─────────────────────────

function buildGama(assetId: string): THREE.Group {
  const wood = pal('wood', '#6b4a2b');
  const woodD = pal('woodDark', '#4a321d');
  const red = pal('dancheongRed', '#9b3a2a');
  const hanji = pal('hanji', '#f4ecd8');
  const w = new MeshBuilder({ seed: 41 });
  const y0 = 0.55;
  const W = 0.95, D = 1.05, H = 1.15;
  // 바닥 틀
  w.box(W + 0.1, 0.1, D + 0.1, T(0, y0, 0), { color: woodD, noise: 0.04 });
  // 기둥 4
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) w.box(0.07, H, 0.07, T(sx * (W / 2), y0 + H / 2, sz * (D / 2)), { color: red, noise: 0.03 });
  // 옆판: 아랫단 나무 + 윗단 창(창호지·살)
  for (const sx of [-1, 1]) {
    w.box(0.04, 0.45, D - 0.05, T(sx * (W / 2), y0 + 0.28, 0), { color: wood, noise: 0.05 });
    w.box(0.03, 0.5, D - 0.1, T(sx * (W / 2), y0 + 0.78, 0), { color: hanji, noise: 0.03 });
    for (let i = -1; i <= 1; i++) w.box(0.04, 0.5, 0.025, T(sx * (W / 2 + 0.005), y0 + 0.78, i * 0.24), { color: woodD, noise: 0 });
    w.box(0.04, 0.025, D - 0.1, T(sx * (W / 2 + 0.005), y0 + 0.78, 0), { color: woodD, noise: 0 });
  }
  // 뒤판 + 앞 휘장 (붉은 천 + 청색 단)
  w.box(W - 0.05, H - 0.1, 0.04, T(0, y0 + H / 2, -D / 2), { color: wood, noise: 0.05 });
  w.box(W - 0.1, 0.85, 0.02, T(0, y0 + 0.62, D / 2 + 0.01), { color: '#8e2f35', noise: 0.05 });
  w.box(W - 0.1, 0.1, 0.025, T(0, y0 + 1.0, D / 2 + 0.012), { color: '#2b3d63', noise: 0.02 });
  // 지붕: 낮은 맞배형 + 처마 + 꼭대기 장식
  const ry = y0 + H;
  w.box(W + 0.3, 0.06, D + 0.35, T(0, ry + 0.03, 0), { color: woodD, noise: 0.03 });
  for (const sx of [-1, 1]) w.box(W / 2 + 0.22, 0.05, D + 0.38, T(sx * (W / 4 + 0.08), ry + 0.15, 0, 0, 0, -sx * 0.42), { color: '#2e3a33', noise: 0.04 });
  w.box(0.08, 0.08, D + 0.4, T(0, ry + 0.27, 0), { color: '#2e3a33', noise: 0.03 });
  w.sphere(0.06, 6, 4, T(0, ry + 0.36, 0), { color: '#c9a227', noise: 0 });
  // 가마채 2 (네 사람이 메는 긴 채) + 멜빵 고리
  const poleY = y0 + 0.12;
  for (const sx of [-1, 1]) {
    w.box(0.08, 0.08, 3.6, T(sx * (W / 2 + 0.08), poleY, 0), { color: wood, noise: 0.05 });
    for (const sz of [-1, 1]) w.box(0.1, 0.03, 0.06, T(sx * (W / 2 + 0.08), poleY + 0.05, sz * 1.6), { color: '#3e4044', noise: 0 });
  }
  // 받침 다리 (내려놓았을 때)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) w.box(0.07, y0 - 0.05, 0.07, T(sx * (W / 2 - 0.05), (y0 - 0.05) / 2, sz * (D / 2 - 0.05)), { color: woodD, noise: 0.03 });
  const g = new THREE.Group();
  g.name = assetId;
  g.add(meshOf(geoOf(w), MAT.standard, 'gama'));
  const colliders: ColliderSpec[] = [
    { center: [0, y0 + H / 2, 0], half: [W / 2 + 0.06, H / 2 + 0.05, D / 2 + 0.06], tag: 'solid' },
    { center: [W / 2 + 0.08, poleY, 0], half: [0.04, 0.04, 1.8], tag: 'solid' },
    { center: [-(W / 2 + 0.08), poleY, 0], half: [0.04, 0.04, 1.8], tag: 'solid' },
  ];
  g.userData = { assetId, source: 'procedural', colliders, footprint: [W + 0.3, 3.6] };
  return g;
}

// ───────────────────────── 탈것 공통 ─────────────────────────

const TAU = Math.PI * 2;
const _vh = new THREE.Vector3();
const _vd = new THREE.Vector3();
const _qv = new THREE.Quaternion();
const _qr = new THREE.Quaternion();
const Z_AXIS = new THREE.Vector3(0, 0, 1);

/** 피벗 그룹 + 메쉬 (그룹 원점 = 회전축) */
function pivot(parent: THREE.Object3D, name: string, x: number, y: number, z: number, geo?: THREE.BufferGeometry, mat: THREE.Material = MAT.standard): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(x, y, z);
  if (geo) g.add(meshOf(geo, mat, `${name}_mesh`));
  parent.add(g);
  return g;
}

// ───────────────────────── 달구지 (소 + 두 바퀴 수레) ─────────────────────────

interface OxGeo {
  body: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  tail: THREE.BufferGeometry;
  upperF: THREE.BufferGeometry;
  upperH: THREE.BufferGeometry;
  lower: THREE.BufferGeometry;
  cart: THREE.BufferGeometry;
  wheel: THREE.BufferGeometry;
}

const OX_LEG_TOP = 0.78;
const OX_UP = 0.36;
const OX_LO = 0.42;
/** 소 몸 원점(몸통 아래 바닥)의 설계 좌표 z */
const OX_Z = 1.45;
const CART_R = 0.62;
const CART_AXLE_Z = -1.25;
/** 설계 좌표 → 루트: 전체 길이(수레 뒤 -2.3 ~ 소 코 +3.0)의 가운데를 원점으로 */
const OXCART_CZ = 0.35;
const OXCART_SADDLE: V3 = [0, 0.85, -0.42];
const OXCART_CARGO: V3 = [0, 0.85, -1.42];

type V3 = [number, number, number];

function buildOxGeo(colors: Record<string, string>): OxGeo {
  const body = colors.body ?? '#7a4e2a';
  const dark = colors.dark ?? '#2a1d14';
  const horn = colors.horn ?? '#d8cdb0';
  const wood = pal('wood', '#6b4a2b');
  const woodD = pal('woodDark', '#4a321d');
  const light = new THREE.Color(body).multiplyScalar(1.18).getStyle();

  // 몸통 (소 로컬: 원점 = 몸 아래 바닥, +Z 머리)
  const b = new MeshBuilder({ seed: 51, soft: true, surface: 'none' });
  b.sweep([
    [1.08, -1.03, 0.07, 0.1], [1.07, -0.95, 0.21, 0.25], [1.05, -0.8, 0.31, 0.34], [1.03, -0.58, 0.345, 0.375], [0.98, -0.2, 0.37, 0.4],
    [0.97, 0.15, 0.365, 0.405], [1.02, 0.45, 0.325, 0.385], [1.04, 0.7, 0.275, 0.33], [1.03, 0.88, 0.19, 0.24], [1.03, 0.97, 0.07, 0.1],
  ], 18, T(), { color: body, noise: 0.03, shadeBottom: 0.24 });
  b.sphere(0.2, 6, 4, T(0, 1.3, 0.48, 0, 0, 0, 0.85, 0.65, 1.3), { color: body, noise: 0.04 });
  b.box(0.08, 0.3, 0.34, T(0, 0.78, 0.86, 0.15, 0, 0), { color: body, noise: 0.03 });
  // 멍에(목에 거는 굽은 나무) + 양옆 고정 막대 + 뱃대끈
  b.box(0.86, 0.08, 0.1, T(0, 1.36, 0.8), { color: wood, noise: 0.04 });
  for (const sx of [-1, 1]) {
    b.box(0.07, 0.07, 0.1, T(sx * 0.42, 1.3, 0.8, 0, 0, sx * 0.6), { color: wood, noise: 0.03 });
    b.box(0.045, 0.36, 0.045, T(sx * 0.3, 1.16, 0.84, 0, 0, sx * 0.08), { color: woodD, noise: 0 });
  }
  b.box(0.8, 0.04, 0.04, T(0, 0.98, 0.88), { color: '#5a4630', noise: 0 });

  // 머리·목 (피벗 = 목뿌리 (0, 1.15, 0.8))
  const h = new MeshBuilder({ seed: 52, soft: true, surface: 'none' });
  h.cylinder(0.16, 0.22, 0.46, 8, T(0, -0.02, 0.18, 1.2, 0, 0, 0.85, 1, 1), { color: body, noise: 0.04 });
  h.box(0.27, 0.27, 0.42, T(0, -0.1, 0.46, 0.5, 0, 0), { color: body, noise: 0.04 });
  h.box(0.23, 0.18, 0.16, T(0, -0.26, 0.66, 0.5, 0, 0), { color: light, noise: 0.03 });
  h.box(0.2, 0.08, 0.04, T(0, -0.31, 0.74, 0.5, 0, 0), { color: dark, noise: 0 });
  for (const sx of [-1, 1]) {
    // 뿔: 옆으로 뻗다 위로 휨
    h.cone(0.04, 0.16, 5, T(sx * 0.17, 0.08, 0.34, 0.2, 0, -sx * 1.25), { color: horn, noise: 0.02 });
    h.cone(0.028, 0.12, 5, T(sx * 0.27, 0.15, 0.36, 0.3, 0, -sx * 0.35), { color: shadeHex(horn, 0.8), noise: 0.02 });
    // 귀
    h.box(0.14, 0.04, 0.07, T(sx * 0.19, 0.0, 0.3, 0, 0, sx * 0.3), { color: body, noise: 0.03 });
    // 눈
    h.box(0.02, 0.03, 0.03, T(sx * 0.135, -0.04, 0.52), { color: '#0d0b09', noise: 0 });
  }
  // 코뚜레 + 고삐(멍에로)
  h.torus(0.035, 0.008, 3, 8, T(0, -0.33, 0.76, 0.6, 0, 0), { color: '#c9b48a', noise: 0 });
  h.box(0.012, 0.012, 0.5, T(0.05, -0.2, 0.45, -0.45, 0, 0.05), { color: '#5a4630', noise: 0 });

  // 꼬리 (피벗 = 엉덩이 뒤 (0, 1.18, -0.98))
  const t = new MeshBuilder({ seed: 53, soft: true, surface: 'none' });
  t.cylinder(0.025, 0.035, 0.7, 5, T(0, -0.35, -0.03, -0.08, 0, 0), { color: body, noise: 0.04 });
  t.cone(0.06, 0.18, 5, T(0, -0.78, -0.06, Math.PI, 0, 0), { color: dark, noise: 0.05 });

  const upper = (front: boolean): THREE.BufferGeometry => {
    const m = new MeshBuilder({ seed: front ? 54 : 55, soft: true, surface: 'none' });
    m.cylinder(front ? 0.085 : 0.1, 0.065, OX_UP, 6, T(0, -OX_UP / 2, front ? 0 : -0.02), { color: body, noise: 0.04 });
    return geoOf(m);
  };
  const lo = new MeshBuilder({ seed: 56, soft: true, surface: 'none' });
  lo.sphere(0.062, 5, 3, T(0, 0, 0), { color: body, noise: 0.02 });
  lo.cylinder(0.055, 0.045, OX_LO - 0.08, 6, T(0, -(OX_LO - 0.08) / 2, 0), { color: body, noise: 0.04 });
  lo.cylinder(0.055, 0.065, 0.08, 6, T(0, -OX_LO + 0.04, 0.01), { color: dark, noise: 0.02 });

  // 수레 (설계 좌표, 정적)
  const c = new MeshBuilder({ seed: 57 });
  const bedTop = 0.85;
  c.box(1.3, 0.08, 2.3, T(0, bedTop - 0.04, -1.15), { color: shadeHex(wood, 1.12), noise: 0.05 });
  for (let i = 1; i < 6; i++) c.box(1.3, 0.012, 0.02, T(0, bedTop + 0.002, -i * 0.38), { color: shadeHex(wood, 0.75), noise: 0 });
  for (const sx of [-1, 1]) {
    c.box(0.06, 0.28, 2.3, T(sx * 0.62, bedTop + 0.14, -1.15), { color: wood, noise: 0.05 });
    for (const z of [-2.2, -1.5, -0.8, -0.1]) c.box(0.08, 0.36, 0.07, T(sx * 0.64, bedTop + 0.12, z), { color: woodD, noise: 0.03 });
    // 수레 틀 → 끌채 (소 멍에 끝까지)
    c.box(0.1, 0.1, 2.5, T(sx * 0.45, bedTop - 0.13, -1.0), { color: woodD, noise: 0.04 });
    beamZ(c, [sx * 0.45, bedTop - 0.1, 0.2], [sx * 0.4, 1.3, OX_Z + 0.8], 0.08, shadeHex(wood, 0.95));
    // 바퀴통 받침
    c.box(0.12, 0.16, 0.26, T(sx * 0.52, CART_R + 0.07, CART_AXLE_Z), { color: woodD, noise: 0.03 });
  }
  c.box(1.3, 0.28, 0.06, T(0, bedTop + 0.14, -2.27), { color: wood, noise: 0.05 });
  c.box(1.3, 0.1, 0.06, T(0, bedTop + 0.05, -0.03), { color: wood, noise: 0.04 });
  c.cylinder(0.05, 0.05, 1.62, 6, T(0, CART_R, CART_AXLE_Z, 0, 0, Math.PI / 2), { color: woodD, noise: 0.03 });
  // 마부 의자 (앉는 면 = 바닥 + 0.30)
  c.box(1.1, 0.06, 0.32, T(OXCART_SADDLE[0], bedTop + 0.27, OXCART_SADDLE[2]), { color: shadeHex(wood, 1.2), noise: 0.04 });
  for (const sx of [-1, 1]) for (const dz of [-0.11, 0.11]) c.box(0.06, 0.24, 0.06, T(sx * 0.48, bedTop + 0.12, OXCART_SADDLE[2] + dz), { color: woodD, noise: 0.03 });
  // 받침 막대 (세웠을 때) + 짚단 깔개
  c.box(0.05, 0.62, 0.05, T(0, 0.43, 0.05, 0.25, 0, 0), { color: woodD, noise: 0.03 });
  c.box(0.9, 0.03, 0.5, T(0, bedTop + 0.31, OXCART_SADDLE[2], 0, 0.05, 0), { color: pal('thatch', '#c2a160'), noise: 0.08 });

  const w = new MeshBuilder({ seed: 58 });
  wheel(w, 0, 0, 0, CART_R, shadeHex(wood, 0.9), '#3e4044');

  return {
    body: geoOf(b), head: geoOf(h), tail: geoOf(t), upperF: upper(true), upperH: upper(false), lower: geoOf(lo),
    cart: geoOf(c), wheel: geoOf(w),
  };
}

/** 두 점 사이 각재 (단면 w×w) */
function beamZ(mb: MeshBuilder, a: V3, b: V3, w: number, color: string): void {
  _vh.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = _vh.length();
  _qv.setFromUnitVectors(Z_AXIS, _vh.normalize());
  const m = new THREE.Matrix4().compose(new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), _qv, new THREE.Vector3(w, w, len));
  mb.box(1, 1, 1, m, { color, noise: 0.04 });
}

function shadeHex(hex: string, k: number): string {
  const c = new THREE.Color(hex).multiplyScalar(k);
  return '#' + new THREE.Color(Math.min(1, c.r), Math.min(1, c.g), Math.min(1, c.b)).getHexString();
}

interface OxLeg {
  upper: THREE.Object3D;
  lower: THREE.Object3D;
  front: boolean;
  off: number;
}

/**
 * 달구지 MountRig.
 * 원점 = 전체 발자국 바닥 중심, +Z = 소 머리. saddle = 마부 의자 앞 발판 높이(발바닥),
 * 탄 사람은 'drive' (골반 = saddle+0.45, 의자면 = saddle+0.30, 발목 = saddle 앞 0.38).
 */
class OxCartRig implements MountRig {
  readonly root: THREE.Group;
  readonly saddle: THREE.Object3D;
  private readonly ox: THREE.Object3D;
  private readonly oxBody: THREE.Object3D;
  private readonly head: THREE.Object3D;
  private readonly tail: THREE.Object3D;
  private readonly legs: OxLeg[] = [];
  private readonly wheels: THREE.Object3D[] = [];
  private phase = 0;
  private wheelA = 0;
  private time = Math.random() * 10;

  constructor(geo: OxGeo, assetId: string) {
    this.root = new THREE.Group();
    this.root.name = assetId;
    const frame = pivot(this.root, 'frame', 0, 0, -OXCART_CZ);
    frame.add(meshOf(geo.cart, MAT.standard, 'cart'));
    for (const sx of [-1, 1]) {
      const wg = pivot(frame, sx > 0 ? 'wheelL' : 'wheelR', sx * 0.76, CART_R, CART_AXLE_Z, geo.wheel);
      this.wheels.push(wg);
    }
    this.ox = pivot(frame, 'ox', 0, 0, OX_Z);
    this.oxBody = pivot(this.ox, 'oxBody', 0, 0, 0, geo.body, MAT.body);
    this.head = pivot(this.oxBody, 'oxHead', 0, 1.15, 0.8, geo.head, MAT.body);
    this.tail = pivot(this.oxBody, 'oxTail', 0, 1.18, -0.98, geo.tail, MAT.body);
    // 평보 4박: LH 0, LF .25, RH .5, RF .75
    const defs: [number, number, boolean, number][] = [[0.2, 0.55, true, 0.25], [-0.2, 0.55, true, 0.75], [0.2, -0.6, false, 0], [-0.2, -0.6, false, 0.5]];
    for (const [x, z, front, off] of defs) {
      const upper = pivot(this.oxBody, 'legUpper', x, OX_LEG_TOP, z, front ? geo.upperF : geo.upperH, MAT.body);
      const lower = pivot(upper, 'legLower', 0, -OX_UP, front ? 0 : -0.02, geo.lower, MAT.body);
      this.legs.push({ upper, lower, front, off });
    }
    this.saddle = pivot(frame, 'saddle', OXCART_SADDLE[0], OXCART_SADDLE[1], OXCART_SADDLE[2]);
    const cargoRoot = pivot(frame, 'cargoRoot', OXCART_CARGO[0], OXCART_CARGO[1], OXCART_CARGO[2]);
    const cz = -OXCART_CZ;
    const colliders: ColliderSpec[] = [
      { center: [0, 0.62, -1.15 + cz], half: [0.85, 0.62, 1.2], tag: 'solid' },
      { center: [0, 0.82, OX_Z + cz + 0.1], half: [0.42, 0.62, 1.15], tag: 'solid' },
    ];
    this.root.userData = {
      assetId, source: 'procedural',
      length: 5.3, width: 1.7, height: 1.55,
      colliderHalf: [0.85, 0.78, 2.65], colliderCenter: [0, 0.78, 0],
      colliders, footprint: [1.7, 5.3],
      cargoRoot,
      /** cargoRoot 로컬 좌표: 3-2-1 피라미드, prop_cargo_sack(바닥 중심 원점, 긴 축 X)을 그대로 놓으면 됨 */
      cargoSlots: [[0, 0, -0.52], [0, 0, 0], [0, 0, 0.52], [0, 0.38, -0.26], [0, 0.38, 0.26], [0, 0.76, 0]] as V3[],
      maxSpeed: 3.6,
      wheelRadius: CART_R,
      riderLocomotion: 'drive',
    };
  }

  update(dt: number, speed: number): void {
    const d = clamp(dt, 0, 0.1);
    this.time += d;
    const sp = Math.abs(speed);
    // 바퀴: 굴러간 거리 / 반지름
    this.wheelA = (this.wheelA + (speed * d) / CART_R) % TAU;
    for (const w of this.wheels) w.rotation.x = this.wheelA;
    // 소 걸음 (보폭 1.3 m)
    this.phase = (this.phase + (sp * d) / 1.3) % 1000;
    const moving = clamp(sp / 0.8, 0, 1);
    const amp = 0.32 * moving;
    const knee = 0.75 * moving;
    for (const leg of this.legs) {
      const a = (this.phase + leg.off) * TAU;
      leg.upper.rotation.x = -Math.sin(a) * amp + (leg.front ? 0 : 0.04);
      leg.lower.rotation.x = Math.max(0, Math.cos(a)) * knee * (leg.front ? 1 : 0.75) + (leg.front ? 0 : 0.04);
    }
    const pa = this.phase * TAU;
    const idle = 1 - moving;
    this.oxBody.position.y = -Math.abs(Math.sin(pa * 2)) * 0.02 * moving + Math.sin(this.time * 1.2) * 0.004 * idle;
    this.oxBody.rotation.z = Math.sin(pa) * 0.025 * moving;
    this.head.rotation.x = Math.sin(pa * 2 + 0.6) * 0.08 * moving + (0.12 + Math.sin(this.time * 0.4) * 0.08) * idle;
    this.head.rotation.y = Math.sin(this.time * 0.23) * 0.2 * idle;
    this.head.rotation.z = Math.sin(this.time * 2.6) * 0.03 * idle; // 되새김
    this.tail.rotation.x = 0.05 + 0.1 * moving;
    this.tail.rotation.z = Math.sin(this.time * 1.5) * 0.22;
  }

  dispose(): void {
    this.root.removeFromParent();
  }
}

// ───────────────────────── 나룻배 ─────────────────────────

interface BoatCfg {
  /** 노 젓는 자리 (발바닥) */
  saddle: V3;
  length: number;
  width: number;
  draft: number;
  height: number;
  colliderHalf: V3;
  colliderCenter: V3;
  maxSpeed: number;
  /** 물결 흔들림 배율 (큰 배일수록 작게) */
  sway: number;
}

interface BoatGeo {
  cfg: BoatCfg;
  hull: THREE.BufferGeometry;
  oar: THREE.BufferGeometry;
}

const BOAT_DRAFT = 0.25;
/** 노 젓는 자리 (선미 갑판 위 발바닥) */
const BOAT_SADDLE: V3 = [-0.35, 0.33, -2.55];

function buildBoatGeo(colors: Record<string, string>): BoatGeo {
  const wood = colors.wood ?? shadeHex(pal('wood', '#6b4a2b'), 1.08);
  const woodD = pal('woodDark', '#4a321d');
  const mb = new MeshBuilder({ seed: 61 });
  const yb = -BOAT_DRAFT;
  // 양면 사각형 (안팎 모두 보이도록 두 번 감음)
  const dq = (a: V3, b: V3, c: V3, d: V3, color: string): void => {
    const v = [...a, ...b, ...c, ...a, ...c, ...d];
    const r = [...a, ...c, ...b, ...a, ...d, ...c];
    mb.tris(v, new THREE.Matrix4(), { color, noise: 0.05 });
    mb.tris(r, new THREE.Matrix4(), { color: shadeHex(color, 0.82), noise: 0.05 });
  };
  const dt = (a: V3, b: V3, c: V3, color: string): void => {
    mb.tris([...a, ...b, ...c], new THREE.Matrix4(), { color, noise: 0.05 });
    mb.tris([...a, ...c, ...b], new THREE.Matrix4(), { color: shadeHex(color, 0.82), noise: 0.05 });
  };
  const zb0 = -3.0, zb1 = 2.8, xb = 0.7;
  // 평평한 바닥
  dq([-xb, yb, zb0], [xb, yb, zb0], [xb, yb, zb1], [-xb, yb, zb1], shadeHex(wood, 0.8));
  for (const sx of [-1, 1]) {
    const b0: V3 = [sx * xb, yb, zb0], b1: V3 = [sx * xb, yb, zb1];
    const t0: V3 = [sx * 0.8, 0.55, -3.5], t1: V3 = [sx * 1.0, 0.45, -2.4], t2: V3 = [sx * 1.0, 0.45, 2.4], t3: V3 = [sx * 0.75, 0.62, 3.5];
    dq(b0, b1, t2, t1, wood);
    dt(b0, t1, t0, wood);
    dt(b1, t3, t2, wood);
    // 뱃전 (gunwale)
    beamZ(mb, t0, t1, 0.09, woodD);
    beamZ(mb, t1, t2, 0.09, woodD);
    beamZ(mb, t2, t3, 0.09, woodD);
    // 판자 이음선
    beamZ(mb, [sx * 0.86, 0.12, -2.6], [sx * 0.86, 0.12, 2.6], 0.03, shadeHex(wood, 0.7));
  }
  // 선미·선수 판 (경사진 네모 뱃머리)
  dq([-xb, yb, zb0], [xb, yb, zb0], [0.8, 0.55, -3.5], [-0.8, 0.55, -3.5], shadeHex(wood, 0.92));
  dq([-xb, yb, zb1], [xb, yb, zb1], [0.75, 0.62, 3.5], [-0.75, 0.62, 3.5], shadeHex(wood, 0.92));
  beamZ(mb, [-0.8, 0.55, -3.5], [0.8, 0.55, -3.5], 0.1, woodD);
  beamZ(mb, [-0.75, 0.62, 3.5], [0.75, 0.62, 3.5], 0.1, woodD);
  // 가룡목(가로대)·앉을 판
  for (const z of [1.7, 0.2, -1.3]) mb.box(1.9, 0.06, 0.26, T(0, 0.3, z), { color: shadeHex(wood, 1.12), noise: 0.04 });
  // 선미 갑판 (노 젓는 자리, 윗면 y = 0.33)
  mb.box(1.56, 0.06, 1.25, T(0, 0.3, -2.85), { color: shadeHex(wood, 1.18), noise: 0.04 });
  for (const sx of [-1, 1]) mb.box(0.08, 0.5, 0.08, T(sx * 0.6, 0.05, -2.3), { color: woodD, noise: 0.03 });
  // 노좆 받침 (노 축 핀) — saddle + ROW_PIVOT
  const px = BOAT_SADDLE[0] + ROW_PIVOT[0], py = BOAT_SADDLE[1] + ROW_PIVOT[1], pz = BOAT_SADDLE[2] + ROW_PIVOT[2];
  mb.box(0.14, py - 0.33, 0.14, T(px, (py + 0.33) / 2, pz), { color: woodD, noise: 0.03 });
  mb.cylinder(0.018, 0.018, 0.1, 5, T(px, py + 0.04, pz), { color: '#3e4044', noise: 0 });
  // 이물 갑판 + 계선주 + 사린 밧줄 + 짚자리
  mb.box(1.3, 0.06, 0.7, T(0, 0.38, 2.95), { color: shadeHex(wood, 1.15), noise: 0.04 });
  mb.cylinder(0.06, 0.07, 0.35, 6, T(0, 0.55, 3.1), { color: woodD, noise: 0.03 });
  mb.torus(0.16, 0.035, 3, 10, T(0.35, 0.44, 2.9, Math.PI / 2, 0, 0), { color: '#a08a5c', noise: 0.04 });
  mb.box(1.1, 0.025, 1.1, T(0, 0.345, -0.55), { color: pal('thatch', '#c2a160'), noise: 0.08 });

  // 노: 로컬 +Z = 노좆 → 손잡이, 원점 = 노좆
  const o = new MeshBuilder({ seed: 62 });
  o.cylinder(0.035, 0.035, 2.75, 6, T(0, 0, 0.35, Math.PI / 2, 0, 0), { color: shadeHex(wood, 1.15), noise: 0.03 });
  o.box(0.26, 0.04, 0.04, T(0, 0, 1.55), { color: woodD, noise: 0 });
  o.box(0.05, 0.05, 0.12, T(0, 0, 0), { color: '#3e4044', noise: 0 });
  // 노깃 (물에 잠기는 넓은 날)
  o.box(0.035, 0.12, 1.0, T(0, 0, -1.4), { color: shadeHex(wood, 1.05), noise: 0.03 });
  o.box(0.03, 0.22, 1.2, T(0, 0, -2.5), { color: shadeHex(wood, 0.95), noise: 0.03 });
  return {
    cfg: { saddle: BOAT_SADDLE, length: 7.0, width: 2.0, draft: BOAT_DRAFT, height: 0.62 + BOAT_DRAFT, colliderHalf: [1.0, 0.45, 3.5], colliderCenter: [0, 0.2, 0], maxSpeed: 3.2, sway: 1 },
    hull: geoOf(mb), oar: geoOf(o),
  };
}

/** 노 (로컬 +Z = 노좆 → 손잡이, 원점 = 노좆). bladeLen = 노좆 뒤로 뻗는 길이 */
function buildOarGeo(wood: string, woodD: string, bladeLen: number, seed: number): THREE.BufferGeometry {
  const o = new MeshBuilder({ seed });
  const tot = bladeLen + 0.95;
  o.cylinder(0.035, 0.035, tot, 6, T(0, 0, 0.95 - tot / 2, Math.PI / 2, 0, 0), { color: shadeHex(wood, 1.15), noise: 0.03 });
  o.box(0.26, 0.04, 0.04, T(0, 0, 0.85), { color: woodD, noise: 0 });
  o.box(0.05, 0.05, 0.12, T(0, 0, 0), { color: '#3e4044', noise: 0 });
  o.box(0.035, 0.12, bladeLen * 0.4, T(0, 0, -bladeLen * 0.4), { color: shadeHex(wood, 1.05), noise: 0.03 });
  o.box(0.03, 0.22, bladeLen * 0.45, T(0, 0, -bladeLen * 0.8), { color: shadeHex(wood, 0.95), noise: 0.03 });
  return geoOf(o);
}

/** 노좆 받침 기둥 (saddle + ROW_PIVOT, 바닥 y0 에서) */
function oarPost(mb: MeshBuilder, saddle: V3, y0: number, color: string): void {
  const px = saddle[0] + ROW_PIVOT[0], py = saddle[1] + ROW_PIVOT[1], pz = saddle[2] + ROW_PIVOT[2];
  mb.box(0.14, py - y0, 0.14, T(px, (py + y0) / 2, pz), { color, noise: 0.03 });
  mb.cylinder(0.018, 0.018, 0.1, 5, T(px, py + 0.04, pz), { color: '#3e4044', noise: 0 });
}

const TEU_SADDLE: V3 = [-0.35, 0.14, -1.55];

/** 테우: 제주 통나무 뗏목 (구상나무 통나무 8개 + 가로 멍에 3 + 이물 들림), 선미 노 하나 */
function buildTeuGeo(colors: Record<string, string>): BoatGeo {
  const wood = colors.wood ?? '#8a6a48';
  const woodD = pal('woodDark', '#4a321d');
  const mb = new MeshBuilder({ seed: 71 });
  const n = 8;
  const rr = 0.115;
  const W = n * rr * 2;
  for (let i = 0; i < n; i++) {
    const x = -W / 2 + rr + i * rr * 2;
    const len = 5.0 - Math.abs(i - (n - 1) / 2) * 0.12;
    const c = shadeHex(wood, 0.88 + ((i * 37) % 7) * 0.035);
    // 뒤 ¾ 은 수평, 이물 쪽 ¼ 은 살짝 들림
    const flat = len * 0.72;
    mb.cylinder(rr * 0.95, rr, flat, 7, T(x, 0.02, -len / 2 + flat / 2, Math.PI / 2, 0, 0), { color: c, noise: 0.06 });
    const up = len - flat;
    mb.cylinder(rr * 0.85, rr * 0.95, up + 0.04, 7, T(x, 0.02 + Math.sin(0.22) * up / 2, -len / 2 + flat + Math.cos(0.22) * up / 2 - 0.02, Math.PI / 2 - 0.22, 0, 0), { color: c, noise: 0.06 });
    mb.cylinder(rr * 0.85, rr * 0.85, 0.02, 7, T(x, 0.02, -len / 2, Math.PI / 2, 0, 0), { color: shadeHex(c, 1.25), noise: 0 });
  }
  // 멍에 (가로대) + 나무못
  for (const z of [-1.6, -0.2, 1.1]) mb.box(W + 0.16, 0.08, 0.12, T(0, rr + 0.04, z), { color: woodD, noise: 0.04 });
  // 짐 놓는 상자리 (가운데 판)
  mb.box(0.9, 0.05, 0.9, T(0.15, rr + 0.1, 0.45), { color: shadeHex(wood, 1.15), noise: 0.05 });
  // 그물 뭉치·밧줄 사리
  mb.sphere(0.25, 6, 3, T(0.3, rr + 0.25, 0.4, 0, 0, 0, 1.2, 0.6, 1), { color: '#8a7a58', noise: 0.12 });
  mb.torus(0.15, 0.03, 3, 9, T(-0.45, rr + 0.04, 1.3, Math.PI / 2, 0, 0), { color: '#a08a5c', noise: 0.04 });
  oarPost(mb, TEU_SADDLE, rr - 0.02, woodD);
  return {
    cfg: { saddle: TEU_SADDLE, length: 5.0, width: Math.round((W + 0.16) * 100) / 100, draft: 0.1, height: 0.5, colliderHalf: [0.98, 0.2, 2.5], colliderCenter: [0, 0.02, 0], maxSpeed: 2.6, sway: 1.25 },
    hull: geoOf(mb),
    oar: buildOarGeo(wood, woodD, 2.6, 72),
  };
}

const JOUN_DECK = 1.35;
const JOUN_SADDLE: V3 = [-0.35, JOUN_DECK, -7.3];

/** 조운선: 평저 세곡선 (길이 ≈ 18 m, 돛대 둘 + 대 엮은 돛, 갑판에 볏섬, 선미 키·노) */
function buildJounGeo(colors: Record<string, string>): BoatGeo {
  const wood = colors.wood ?? shadeHex(pal('wood', '#6b4a2b'), 1.02);
  const woodD = pal('woodDark', '#4a321d');
  const sailC = colors.sail ?? '#bfa878';
  const mb = new MeshBuilder({ seed: 81 });
  const yb = -0.85;
  const L0 = -8.6, L1 = 8.0;
  const xb = 1.9, xt = 2.65;
  const yt = JOUN_DECK + 0.45;
  const quad = (a: V3, b: V3, c: V3, d: V3, color: string): void => {
    mb.tris([...a, ...b, ...c, ...a, ...c, ...d], new THREE.Matrix4(), { color, noise: 0.05 });
    mb.tris([...a, ...c, ...b, ...a, ...d, ...c], new THREE.Matrix4(), { color: shadeHex(color, 0.8), noise: 0.05 });
  };
  // 평평한 바닥 + 옆판 (선수·선미로 좁아지고 들림)
  quad([-xb, yb, L0], [xb, yb, L0], [xb, yb, L1], [-xb, yb, L1], shadeHex(wood, 0.75));
  for (const sx of [-1, 1]) {
    const b0: V3 = [sx * xb, yb, L0], b1: V3 = [sx * xb, yb, L1];
    const t0: V3 = [sx * 2.1, yt + 0.35, -9.0], t1: V3 = [sx * xt, yt, -6.0], t2: V3 = [sx * xt, yt, 5.5], t3: V3 = [sx * 1.9, yt + 0.55, 9.0];
    quad(b0, b1, t2, t1, wood);
    mb.tris([...b0, ...t1, ...t0], new THREE.Matrix4(), { color: wood, noise: 0.05 });
    mb.tris([...b0, ...t0, ...t1], new THREE.Matrix4(), { color: shadeHex(wood, 0.8), noise: 0.05 });
    mb.tris([...b1, ...t3, ...t2], new THREE.Matrix4(), { color: wood, noise: 0.05 });
    mb.tris([...b1, ...t2, ...t3], new THREE.Matrix4(), { color: shadeHex(wood, 0.8), noise: 0.05 });
    beamZ(mb, t0, t1, 0.16, woodD);
    beamZ(mb, t1, t2, 0.16, woodD);
    beamZ(mb, t2, t3, 0.16, woodD);
    for (const yy of [0.0, 0.7]) beamZ(mb, [sx * (xb + (xt - xb) * ((yy - yb) / (yt - yb))) * 1.005, yy, -5.6], [sx * (xb + (xt - xb) * ((yy - yb) / (yt - yb))) * 1.005, yy, 5.2], 0.05, shadeHex(wood, 0.68));
  }
  // 선수·선미 판
  quad([-xb, yb, L0], [xb, yb, L0], [2.1, yt + 0.35, -9.0], [-2.1, yt + 0.35, -9.0], shadeHex(wood, 0.9));
  quad([-xb, yb, L1], [xb, yb, L1], [1.9, yt + 0.55, 9.0], [-1.9, yt + 0.55, 9.0], shadeHex(wood, 0.9));
  beamZ(mb, [-2.1, yt + 0.35, -9.0], [2.1, yt + 0.35, -9.0], 0.18, woodD);
  beamZ(mb, [-1.9, yt + 0.55, 9.0], [1.9, yt + 0.55, 9.0], 0.18, woodD);
  // 갑판 (윗면 y = JOUN_DECK) — 가룡목 머리가 뱃전 밖으로 나옴
  mb.box(2 * xt - 0.1, 0.1, 16.2, T(0, JOUN_DECK - 0.05, -0.4), { color: shadeHex(wood, 1.12), noise: 0.05 });
  for (const z of [-5.5, -2.5, 0.5, 3.5, 6.2]) mb.box(2 * xt + 0.5, 0.14, 0.18, T(0, JOUN_DECK - 0.2, z), { color: woodD, noise: 0.04 });
  // 돛대 둘 + 대나무 살을 댄 돛 (활대 위·아래)
  const masts: [number, number, number][] = [[3.4, 12.0, 4.2], [-1.6, 10.0, 3.6]];
  for (const [mz, mh, sw] of masts) {
    mb.cylinder(0.12, 0.2, mh, 7, T(0, JOUN_DECK + mh / 2, mz), { color: woodD, noise: 0.04 });
    mb.box(0.5, 0.5, 0.5, T(0, JOUN_DECK + 0.25, mz), { color: woodD, noise: 0.03 });
    const s0 = JOUN_DECK + 2.0, s1 = JOUN_DECK + mh - 0.6;
    const sz = mz - 0.25;
    // 돛 천 (앞뒤 두 면) — 살짝 뒤로 처짐
    const nb = 7;
    for (let k = 0; k < nb; k++) {
      const y0 = s0 + ((s1 - s0) * k) / nb, y1 = s0 + ((s1 - s0) * (k + 1)) / nb;
      const w0 = sw * (1 - 0.12 * (k / nb)), w1 = sw * (1 - 0.12 * ((k + 1) / nb));
      const c = k % 2 ? sailC : shadeHex(sailC, 0.93);
      const bulge = 0.18;
      mb.tris([-w0 / 2, y0, sz - bulge, w0 / 2, y0, sz - bulge, w1 / 2, y1, sz - bulge, -w0 / 2, y0, sz - bulge, w1 / 2, y1, sz - bulge, -w1 / 2, y1, sz - bulge], new THREE.Matrix4(), { color: c, noise: 0.04 });
      mb.tris([-w0 / 2, y0, sz - bulge, w1 / 2, y1, sz - bulge, w0 / 2, y0, sz - bulge, -w0 / 2, y0, sz - bulge, -w1 / 2, y1, sz - bulge, w1 / 2, y1, sz - bulge], new THREE.Matrix4(), { color: shadeHex(c, 0.85), noise: 0.04 });
      mb.box(w0 + 0.2, 0.06, 0.06, T(0, y0, sz - bulge - 0.04), { color: '#6e5a3a', noise: 0 });
    }
    mb.box(sw * 0.9 + 0.3, 0.1, 0.1, T(0, s1, sz - 0.22), { color: woodD, noise: 0 });
    // 돛줄
    mb.box(0.02, mh - 1.0, 0.02, T(0, JOUN_DECK + (mh - 1.0) / 2 + 0.5, mz + 0.35, -0.02, 0, 0), { color: '#5a4a32', noise: 0 });
  }
  // 볏섬 (가마니) — 두 돛대 사이와 앞쪽에 층층이
  const sack = '#c9b07a';
  for (const [z0, nz] of [[-0.9, 6], [4.4, 3]] as [number, number][]) {
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < 5; ix++) {
        for (let iy = 0; iy < 2 - (ix === 0 || ix === 4 ? 1 : 0); iy++) {
          const x = -1.8 + ix * 0.9, z = z0 + iz * 0.55, y = JOUN_DECK + 0.25 + iy * 0.44;
          mb.cylinder(0.25, 0.25, 0.85, 7, T(x, y, z, 0, 0, Math.PI / 2, 1, 1, 0.9), { color: shadeHex(sack, 0.9 + ((ix + iz + iy) % 3) * 0.06), noise: 0.1 });
        }
      }
    }
  }
  // 선미 키 (큰 키판 + 키자루), 선미 갑판 짚자리, 이물 닻줄 감개
  mb.box(0.12, 2.6, 1.3, T(0, 0.2, -9.35), { color: woodD, noise: 0.04 });
  mb.box(0.12, 0.12, 2.4, T(0, JOUN_DECK + 0.9, -8.2, 0.15, 0, 0), { color: woodD, noise: 0.03 });
  mb.box(2.4, 0.03, 1.4, T(0, JOUN_DECK + 0.01, -6.6), { color: pal('thatch', '#c2a160'), noise: 0.08 });
  mb.cylinder(0.18, 0.18, 1.6, 8, T(0, JOUN_DECK + 0.5, 7.6, 0, 0, Math.PI / 2), { color: woodD, noise: 0.03 });
  mb.torus(0.32, 0.06, 3, 10, T(0.9, JOUN_DECK + 0.07, 7.0, Math.PI / 2, 0, 0), { color: '#a08a5c', noise: 0.04 });
  // 세곡 깃발 장대 (선미)
  mb.cylinder(0.04, 0.05, 3.2, 5, T(1.9, JOUN_DECK + 1.6, -8.3), { color: woodD, noise: 0 });
  mb.box(0.02, 0.8, 0.6, T(1.9, JOUN_DECK + 2.8, -8.62), { color: '#c9a227', noise: 0.03 });
  oarPost(mb, JOUN_SADDLE, JOUN_DECK, woodD);
  return {
    cfg: { saddle: JOUN_SADDLE, length: 18.0, width: 5.4, draft: 0.85, height: JOUN_DECK + 12.0 + 0.85, colliderHalf: [2.65, 1.3, 9.0], colliderCenter: [0, 0.45, 0], maxSpeed: 4.5, sway: 0.45 },
    hull: geoOf(mb),
    oar: buildOarGeo(wood, woodD, 4.6, 82),
  };
}

/**
 * 나룻배 MountRig. 원점 y=0 = 수면, +Z = 이물. saddle = 선미 갑판의 노 젓는 자리(발바닥), 탄 사람은 'row'.
 * 노는 탄 사람 리그 root.userData.rowPhase/rowAmp 를 읽어 손과 같은 위상으로 흔들립니다 (없으면 자체 위상).
 */
class BoatRig implements MountRig {
  readonly root: THREE.Group;
  readonly saddle: THREE.Object3D;
  private readonly hull: THREE.Object3D;
  private readonly oar: THREE.Object3D;
  private readonly pivotPos = new THREE.Vector3();
  private phase = 0;
  private amp = 0.3;
  private time = Math.random() * 10;
  private readonly cfg: BoatCfg;

  constructor(geo: BoatGeo, assetId: string) {
    this.root = new THREE.Group();
    this.root.name = assetId;
    this.hull = pivot(this.root, 'hull', 0, 0, 0, geo.hull);
    const c = geo.cfg;
    this.cfg = c;
    const sd = c.saddle;
    this.saddle = pivot(this.hull, 'saddle', sd[0], sd[1], sd[2]);
    this.pivotPos.set(sd[0] + ROW_PIVOT[0], sd[1] + ROW_PIVOT[1], sd[2] + ROW_PIVOT[2]);
    this.oar = pivot(this.hull, 'oar', this.pivotPos.x, this.pivotPos.y, this.pivotPos.z, geo.oar);
    this.root.userData = {
      assetId, source: 'procedural',
      length: c.length, width: c.width, draft: c.draft, height: c.height,
      colliderHalf: [...c.colliderHalf], colliderCenter: [...c.colliderCenter],
      colliders: [{ center: [...c.colliderCenter], half: [...c.colliderHalf], tag: 'solid' }] as ColliderSpec[],
      footprint: [c.width, c.length],
      deckHeight: sd[1],
      maxSpeed: c.maxSpeed,
      riderLocomotion: 'row',
    };
    this.placeOar(0, 0.3);
  }

  update(dt: number, speed: number): void {
    const d = clamp(dt, 0, 0.1);
    this.time += d;
    // 탄 사람의 노 위상을 따름
    let riderPhase = NaN, riderAmp = NaN;
    const kids = this.saddle.children;
    for (let i = 0; i < kids.length; i++) {
      const ud = kids[i].userData;
      if (typeof ud.rowPhase === 'number' && kids[i].visible) {
        riderPhase = ud.rowPhase as number;
        riderAmp = typeof ud.rowAmp === 'number' ? (ud.rowAmp as number) : rowAmp(speed);
        break;
      }
    }
    if (Number.isFinite(riderPhase)) {
      this.phase = riderPhase;
      this.amp = riderAmp;
    } else {
      this.phase = (this.phase + d * TAU * rowRate(speed)) % (TAU * 1000);
      this.amp += (rowAmp(speed) - this.amp) * (1 - Math.exp(-3 * d));
    }
    this.placeOar(this.phase, this.amp);
    // 선체: 물결 흔들림 + 노 젓는 반동 + 속도에 따른 이물 들림
    const t = this.time;
    const sn = Math.sin(this.phase);
    const v = clamp(Math.abs(speed) / this.cfg.maxSpeed, 0, 1);
    const k = this.cfg.sway;
    this.hull.position.y = (Math.sin(t * 1.1) * 0.022 + Math.sin(t * 2.3 + 1) * 0.008) * k;
    this.hull.rotation.z = (Math.sin(t * 0.8) * 0.018 + sn * 0.012 * this.amp) * k;
    this.hull.rotation.x = (Math.sin(t * 0.63 + 2) * 0.008 - 0.012 * v) * k;
    this.hull.rotation.y = Math.sin(this.phase + 0.5) * 0.006 * this.amp * k;
  }

  /** 노 방향 = 노좆 → 손잡이(rowHandle), 노깃 비틀기(roll) = cos(phase) */
  private placeOar(phase: number, amp: number): void {
    rowHandle(phase, amp, _vh);
    const sd = this.cfg.saddle;
    _vh.x += sd[0];
    _vh.y += sd[1];
    _vh.z += sd[2];
    _vd.copy(_vh).sub(this.pivotPos).normalize();
    _qv.setFromUnitVectors(Z_AXIS, _vd);
    _qr.setFromAxisAngle(Z_AXIS, Math.cos(phase) * 0.55 * amp);
    this.oar.quaternion.copy(_qv).multiply(_qr);
  }

  dispose(): void {
    this.root.removeFromParent();
  }
}

// ───────────────────────── 사인교 + 가마꾼 4명 ─────────────────────────

/** 가마꾼 어깨 위 가마채 중심 높이 (carry 자세, 표준 남성) */
const CARRY_POLE_Y = 1.49;
/** buildGama 의 가마채 높이 (내려놓았을 때) */
const GAMA_POLE_Y = 0.67;
const GAMA_POLE_X = 0.555;
const GAMA_FLOOR_Y = 0.6;
const BEARER_Z = 1.42;
/** carry 자세에서 채가 놓이는 어깨의 로컬 X (오른 어깨 = -X) */
const BEARER_SHOULDER_X = -0.17;

/**
 * 가마꾼이 멘 사인교. saddle = 가마 안 바닥(앉는 사람 발/엉덩이 바닥), 탄 사람은 'sit' (골반 = saddle+0.12).
 * setBearersVisible(false) → 가마꾼을 숨기고 가마를 땅에 내려놓음.
 */
class GamaCarriedRig implements MountRig {
  readonly root: THREE.Group;
  readonly saddle: THREE.Object3D;
  private readonly box: THREE.Object3D;
  private readonly bearers: CharacterRig[] = [];
  private readonly state: RigState = { locomotion: 'carry', speed: 0, stance: 'none', aiming: false, aimPitch: 0, blocking: false, drawProgress: 0, lean: 0, lookYaw: 0 };
  private bearersOn = true;
  private time = Math.random() * 10;
  private dist = 0;
  private readonly colliderHalf: [number, number, number] = [0.7, 1.44, 1.85];
  private readonly colliderCenter: [number, number, number] = [0, 1.44, 0];

  constructor(gamaGeo: THREE.BufferGeometry, assetId: string, makeBearer?: (index: number) => CharacterRig) {
    this.root = new THREE.Group();
    this.root.name = assetId;
    this.box = pivot(this.root, 'gamaBox', 0, 0, 0, gamaGeo);
    this.saddle = pivot(this.box, 'saddle', 0, GAMA_FLOOR_Y, 0);
    if (makeBearer) {
      // 앞 둘·뒤 둘. 왼쪽(+X) 채를 멘 둘은 좌우 반전해 왼 어깨에 멤
      const spots: [number, number][] = [[-1, 1], [1, 1], [-1, -1], [1, -1]];
      for (let i = 0; i < spots.length; i++) {
        const [sx, sz] = spots[i];
        const rig = makeBearer(i);
        const r = rig.root;
        r.position.set(sx * (GAMA_POLE_X + BEARER_SHOULDER_X), 0, sz * BEARER_Z);
        if (sx > 0) r.scale.x = -1;
        this.root.add(r);
        this.bearers.push(rig);
        // 뒤 둘은 반 박자 늦게 (발 맞춤이 너무 기계적이지 않게)
        if (sz < 0) {
          this.state.speed = 1.2;
          rig.update(0.5, this.state);
          this.state.speed = 0;
        }
        rig.update(0.2, this.state);
      }
    }
    const self = this;
    this.root.userData = {
      assetId, source: 'procedural',
      length: 3.7, width: 1.4,
      colliderHalf: this.colliderHalf, colliderCenter: this.colliderCenter,
      footprint: [1.4, 3.7],
      maxSpeed: 2.4,
      riderLocomotion: 'sit',
      bearers: this.bearers.length,
      setBearersVisible(visible: boolean): void {
        self.setBearersVisible(visible);
      },
    };
    this.setBearersVisible(this.bearers.length > 0);
  }

  setBearersVisible(visible: boolean): void {
    this.bearersOn = visible && this.bearers.length > 0;
    for (const b of this.bearers) b.setVisible(this.bearersOn);
    const lift = this.bearersOn ? CARRY_POLE_Y - GAMA_POLE_Y : 0;
    this.box.position.set(0, lift, 0);
    this.box.rotation.set(0, 0, 0);
    const top = 2.06 + lift;
    this.colliderHalf[1] = top / 2;
    this.colliderCenter[1] = top / 2;
    this.root.userData.height = top;
  }

  update(dt: number, speed: number): void {
    const d = clamp(dt, 0, 0.1);
    this.time += d;
    if (!this.bearersOn) return;
    const sp = Math.abs(speed);
    this.dist += sp * d;
    this.state.speed = speed;
    for (const b of this.bearers) b.update(d, this.state);
    // 가마 흔들림: 걸음(1.2 m 주기)에 맞춘 좌우 기울기·상하, 정지 시 미세한 숨
    const mv = clamp(sp / 0.8, 0, 1);
    const ph = (this.dist / 1.2) * TAU;
    const lift = CARRY_POLE_Y - GAMA_POLE_Y;
    this.box.position.y = lift - Math.abs(Math.sin(ph)) * 0.015 * mv + Math.sin(this.time * 1.6) * 0.003;
    this.box.rotation.z = Math.sin(ph) * 0.022 * mv;
    this.box.rotation.x = Math.sin(ph * 2 + 0.7) * 0.008 * mv;
  }

  dispose(): void {
    for (const b of this.bearers) b.dispose();
    this.bearers.length = 0;
    this.root.removeFromParent();
  }
}

// ───────────────────────── 팩토리 ─────────────────────────

/** MountRig 를 만드는 builder 이름 */
export const MOUNT_BUILDERS: ReadonlySet<string> = new Set(['horse', 'oxcart', 'boat_ferry', 'gama_carried']);

export class VehicleFactory {
  private horseGeo = new Map<string, HorseGeo>();
  private oxGeo = new Map<string, OxGeo>();
  private boatGeo = new Map<string, BoatGeo>();
  private gamaGeo: THREE.BufferGeometry | null = null;
  private statics = new Map<string, THREE.Group>();

  /**
   * builder 별 MountRig. 알 수 없는 builder 는 말.
   * makeBearer: gama_carried 의 가마꾼 리그 생성기 (없으면 가마꾼 없이 땅에 놓인 가마).
   */
  buildMount(entry: AssetManifestEntry, makeBearer?: (index: number) => CharacterRig): MountRig {
    const colors = (entry.procedural.colors as Record<string, string> | undefined) ?? {};
    switch (entry.procedural.builder) {
      case 'oxcart': {
        let g = this.oxGeo.get(entry.assetId);
        if (!g) {
          g = buildOxGeo(colors);
          this.oxGeo.set(entry.assetId, g);
        }
        return new OxCartRig(g, entry.assetId);
      }
      case 'boat_ferry': {
        let g = this.boatGeo.get(entry.assetId);
        if (!g) {
          const hull = String(entry.procedural.hull ?? 'ferry');
          g = hull === 'teu' ? buildTeuGeo(colors) : hull === 'joun' ? buildJounGeo(colors) : buildBoatGeo(colors);
          this.boatGeo.set(entry.assetId, g);
        }
        return new BoatRig(g, entry.assetId);
      }
      case 'gama_carried': {
        if (!this.gamaGeo) {
          const tpl = buildGama('__gama_geo');
          const m = tpl.children[0] as THREE.Mesh;
          this.gamaGeo = m.geometry;
        }
        return new GamaCarriedRig(this.gamaGeo, entry.assetId, makeBearer);
      }
      default: {
        let geo = this.horseGeo.get(entry.assetId);
        if (!geo) {
          geo = buildHorseGeo(colors, entry.procedural.pony === true ? PONY_DIMS : HORSE_DIMS);
          this.horseGeo.set(entry.assetId, geo);
        }
        return new HorseRig(geo, entry.assetId);
      }
    }
  }

  /** 정적 탈것 (null = 알 수 없는 builder) */
  buildStatic(entry: AssetManifestEntry): THREE.Group | null {
    const builder = entry.procedural.builder;
    let t = this.statics.get(entry.assetId);
    if (!t) {
      if (builder === 'cannon_cart') t = buildCannonCart(entry.assetId);
      else if (builder === 'gama') t = buildGama(entry.assetId);
      else return null;
      this.statics.set(entry.assetId, t);
    }
    const c = t.clone(true);
    c.userData = JSON.parse(JSON.stringify(t.userData));
    return c;
  }

  dispose(): void {
    for (const g of this.horseGeo.values()) for (const k of Object.keys(g) as (keyof HorseGeo)[]) if (k !== 'dims') g[k].dispose();
    for (const g of this.oxGeo.values()) for (const k of Object.keys(g) as (keyof OxGeo)[]) g[k].dispose();
    for (const g of this.boatGeo.values()) {
      g.hull.dispose();
      g.oar.dispose();
    }
    this.gamaGeo?.dispose();
    this.gamaGeo = null;
    for (const t of this.statics.values()) {
      t.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
    }
    this.horseGeo.clear();
    this.oxGeo.clear();
    this.boatGeo.clear();
    this.statics.clear();
  }
}
