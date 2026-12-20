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

interface HorseGeo {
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

function buildHorseGeo(colors: Record<string, string>): HorseGeo {
  const body = colors.body ?? '#5a3f2b';
  const mane = colors.mane ?? '#1d1612';
  const saddle = colors.saddle ?? '#7a2a24';
  const hoof = colors.hoof ?? '#2a2420';
  const light = new THREE.Color(body).multiplyScalar(1.12).getStyle();

  // 몸통 (타원 원통) + 가슴 + 엉덩이 + 기갑 + 안장·언치·등자
  const b = new MeshBuilder({ seed: 21 });
  b.cylinder(0.3, 0.3, 1.25, 10, T(0, 1.16, -0.05, Math.PI / 2, 0, 0, 0.92, 1, 1.1), { color: body, noise: 0.04, shadeBottom: 0.2 });
  b.sphere(0.33, 8, 5, T(0, 1.18, 0.55, 0, 0, 0, 0.9, 1.0, 0.85), { color: body, noise: 0.04, shadeBottom: 0.2 });
  b.sphere(0.34, 8, 5, T(0, 1.2, -0.62, 0, 0, 0, 0.95, 1.0, 0.9), { color: body, noise: 0.04, shadeBottom: 0.2 });
  b.box(0.14, 0.12, 0.35, T(0, 1.46, 0.42, -0.25, 0, 0), { color: body, noise: 0.03 });
  // 언치(안장 깔개)와 안장
  b.box(0.66, 0.025, 0.6, T(0, 1.445, 0.02), { color: '#2b3d63', noise: 0.02 });
  b.box(0.38, 0.06, 0.46, T(0, 1.49, 0.02), { color: saddle, noise: 0.03 });
  b.box(0.3, 0.08, 0.06, T(0, 1.53, 0.24), { color: saddle, noise: 0.02 });
  b.box(0.32, 0.07, 0.06, T(0, 1.52, -0.2), { color: saddle, noise: 0.02 });
  for (const sx of [-1, 1]) {
    b.box(0.015, 0.5, 0.03, T(sx * 0.3, 1.2, 0.08, 0, 0, sx * 0.12), { color: '#3a2a1a', noise: 0 });
    b.box(0.07, 0.03, 0.1, T(sx * 0.33, 0.93, 0.08), { color: '#5d5f62', noise: 0 });
    // 다래(흙받이)
    b.box(0.012, 0.32, 0.4, T(sx * 0.31, 1.25, 0.02, 0, 0, sx * 0.1), { color: '#4a2f1e', noise: 0.03 });
  }
  // 가슴걸이·후걸이 (붉은 끈)
  b.box(0.6, 0.04, 0.02, T(0, 1.22, 0.78), { color: saddle, noise: 0 });
  b.box(0.62, 0.04, 0.02, T(0, 1.18, -0.9, 0.3, 0, 0), { color: saddle, noise: 0 });

  // 목·머리 (피벗: 기갑 앞, y 1.35, z 0.62)
  const n = new MeshBuilder({ seed: 22 });
  const neckAng = -0.65;
  n.cylinder(0.13, 0.2, 0.7, 8, T(0, 0.26, 0.16, neckAng, 0, 0, 0.75, 1, 1.1), { color: body, noise: 0.04 });
  n.box(0.05, 0.55, 0.12, T(0, 0.32, 0.06, neckAng, 0, 0), { color: mane, noise: 0.06 });
  // 머리: 목 끝 (0, 0.55, 0.38) 에서 앞아래로
  n.box(0.18, 0.2, 0.3, T(0, 0.55, 0.44, 0.55, 0, 0), { color: body, noise: 0.04 });
  n.box(0.14, 0.14, 0.3, T(0, 0.43, 0.62, 0.85, 0, 0), { color: light, noise: 0.04 });
  for (const sx of [-1, 1]) {
    n.cone(0.035, 0.1, 4, T(sx * 0.06, 0.7, 0.36, -0.2, 0, -sx * 0.2), { color: body, noise: 0 });
    n.box(0.02, 0.025, 0.025, T(sx * 0.09, 0.58, 0.5), { color: '#111111', noise: 0 });
  }
  // 굴레 (붉은 끈) + 고삐
  n.box(0.2, 0.03, 0.03, T(0, 0.45, 0.63, 0.85, 0, 0), { color: saddle, noise: 0 });
  n.box(0.2, 0.03, 0.03, T(0, 0.6, 0.36, 0.3, 0, 0), { color: saddle, noise: 0 });
  n.box(0.012, 0.012, 0.6, T(0, 0.38, 0.1, 0.5, 0, 0), { color: '#3a2a1a', noise: 0 });

  // 꼬리 (피벗: 엉덩이 뒤, y 1.32, z -0.92)
  const t = new MeshBuilder({ seed: 23 });
  t.cylinder(0.05, 0.09, 0.7, 6, T(0, -0.33, -0.08, -0.25, 0, 0), { color: mane, noise: 0.08 });

  // 다리 (피벗 아래로 -Y): 위(넓적다리/팔뚝), 아래(정강이+발굽)
  const legUpper = (front: boolean): THREE.BufferGeometry => {
    const m = new MeshBuilder({ seed: front ? 24 : 25 });
    m.cylinder(front ? 0.075 : 0.09, front ? 0.05 : 0.055, UPPER_LEN, 6, T(0, -UPPER_LEN / 2, front ? 0.0 : -0.03), { color: body, noise: 0.04 });
    return geoOf(m);
  };
  const legLower = (front: boolean): THREE.BufferGeometry => {
    const m = new MeshBuilder({ seed: front ? 26 : 27 });
    m.sphere(0.05, 5, 3, T(0, 0, 0), { color: body, noise: 0.02 });
    m.cylinder(0.04, 0.035, LOWER_LEN - 0.08, 6, T(0, -(LOWER_LEN - 0.08) / 2, 0), { color: body, noise: 0.04 });
    m.cylinder(0.045, 0.055, 0.05, 6, T(0, -LOWER_LEN + 0.105, 0.005), { color: mane, noise: 0.03 });
    m.cylinder(0.05, 0.06, 0.08, 6, T(0, -LOWER_LEN + 0.04, 0.01), { color: hoof, noise: 0.02 });
    return geoOf(m);
  };
  // 전체 길이 ≈ 2.2 m 로 앞뒤 축소
  const zs = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.scale(1, 1, HORSE_Z);
  return {
    body: zs(geoOf(b)), neck: zs(geoOf(n)), tail: zs(geoOf(t)),
    upperF: legUpper(true), lowerF: legLower(true), upperH: legUpper(false), lowerH: legLower(false),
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

  constructor(geo: HorseGeo, assetId: string) {
    this.root = new THREE.Group();
    this.root.name = assetId;
    this.body = new THREE.Group();
    this.body.name = 'body';
    this.root.add(this.body);
    this.body.add(meshOf(geo.body, MAT.character, 'torso'));
    this.neck = new THREE.Group();
    this.neck.name = 'neck';
    this.neck.position.set(0, 1.35, 0.62 * HORSE_Z);
    this.neck.add(meshOf(geo.neck, MAT.character, 'head'));
    this.body.add(this.neck);
    this.tail = new THREE.Group();
    this.tail.name = 'tail';
    this.tail.position.set(0, 1.32, -0.92 * HORSE_Z);
    this.tail.add(meshOf(geo.tail, MAT.character, 'tail'));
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
      upper.position.set(x, LEG_TOP_Y, z * HORSE_Z);
      upper.add(meshOf(front ? geo.upperF : geo.upperH, MAT.character, 'legUpper'));
      const lower = new THREE.Group();
      lower.position.set(0, -UPPER_LEN, front ? 0 : -0.03);
      lower.add(meshOf(front ? geo.lowerF : geo.lowerH, MAT.character, 'legLower'));
      upper.add(lower);
      this.body.add(upper);
      this.legs.push({ upper, lower, front, walkOff: wo, gallopOff: go });
    }
    this.saddle = new THREE.Object3D();
    this.saddle.name = 'saddle';
    this.saddle.position.set(0, 1.47, 0.0);
    this.body.add(this.saddle);
    this.root.userData = {
      assetId, source: 'procedural',
      colliders: [{ center: [0, 1.1, 0.05], half: [0.32, 0.45, 0.95], tag: 'solid' }] as ColliderSpec[],
      length: 2.3, width: 0.7, height: 1.75,
      colliderHalf: [0.32, 0.45, 0.95], colliderCenter: [0, 1.1, 0.05],
      footprint: [0.7, 2.3],
      maxSpeed: 13,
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
    const stride = 1.6 * (1 - g) + 3.0 * g;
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
  const b = new MeshBuilder({ seed: 51 });
  b.cylinder(0.36, 0.36, 1.4, 10, T(0, 1.0, 0, Math.PI / 2, 0, 0, 0.95, 1, 1), { color: body, noise: 0.04, shadeBottom: 0.2 });
  b.sphere(0.38, 8, 5, T(0, 1.02, 0.6, 0, 0, 0, 0.9, 1.0, 0.8), { color: body, noise: 0.04, shadeBottom: 0.2 });
  b.sphere(0.37, 8, 5, T(0, 1.04, -0.64, 0, 0, 0, 0.95, 1.0, 0.85), { color: body, noise: 0.04, shadeBottom: 0.2 });
  b.sphere(0.34, 7, 4, T(0, 0.86, 0, 0, 0, 0, 1, 0.7, 1.6), { color: body, noise: 0.04, shadeBottom: 0.25 });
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
  const h = new MeshBuilder({ seed: 52 });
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
  const t = new MeshBuilder({ seed: 53 });
  t.cylinder(0.025, 0.035, 0.7, 5, T(0, -0.35, -0.03, -0.08, 0, 0), { color: body, noise: 0.04 });
  t.cone(0.06, 0.18, 5, T(0, -0.78, -0.06, Math.PI, 0, 0), { color: dark, noise: 0.05 });

  const upper = (front: boolean): THREE.BufferGeometry => {
    const m = new MeshBuilder({ seed: front ? 54 : 55 });
    m.cylinder(front ? 0.085 : 0.1, 0.065, OX_UP, 6, T(0, -OX_UP / 2, front ? 0 : -0.02), { color: body, noise: 0.04 });
    return geoOf(m);
  };
  const lo = new MeshBuilder({ seed: 56 });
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
    this.oxBody = pivot(this.ox, 'oxBody', 0, 0, 0, geo.body, MAT.character);
    this.head = pivot(this.oxBody, 'oxHead', 0, 1.15, 0.8, geo.head, MAT.character);
    this.tail = pivot(this.oxBody, 'oxTail', 0, 1.18, -0.98, geo.tail, MAT.character);
    // 평보 4박: LH 0, LF .25, RH .5, RF .75
    const defs: [number, number, boolean, number][] = [[0.2, 0.55, true, 0.25], [-0.2, 0.55, true, 0.75], [0.2, -0.6, false, 0], [-0.2, -0.6, false, 0.5]];
    for (const [x, z, front, off] of defs) {
      const upper = pivot(this.oxBody, 'legUpper', x, OX_LEG_TOP, z, front ? geo.upperF : geo.upperH, MAT.character);
      const lower = pivot(upper, 'legLower', 0, -OX_UP, front ? 0 : -0.02, geo.lower, MAT.character);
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

interface BoatGeo {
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
  return { hull: geoOf(mb), oar: geoOf(o) };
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

  constructor(geo: BoatGeo, assetId: string) {
    this.root = new THREE.Group();
    this.root.name = assetId;
    this.hull = pivot(this.root, 'hull', 0, 0, 0, geo.hull);
    this.saddle = pivot(this.hull, 'saddle', BOAT_SADDLE[0], BOAT_SADDLE[1], BOAT_SADDLE[2]);
    this.pivotPos.set(BOAT_SADDLE[0] + ROW_PIVOT[0], BOAT_SADDLE[1] + ROW_PIVOT[1], BOAT_SADDLE[2] + ROW_PIVOT[2]);
    this.oar = pivot(this.hull, 'oar', this.pivotPos.x, this.pivotPos.y, this.pivotPos.z, geo.oar);
    this.root.userData = {
      assetId, source: 'procedural',
      length: 7.0, width: 2.0, draft: BOAT_DRAFT, height: 0.62 + BOAT_DRAFT,
      colliderHalf: [1.0, 0.45, 3.5], colliderCenter: [0, 0.2, 0],
      colliders: [{ center: [0, 0.2, 0], half: [1.0, 0.45, 3.5], tag: 'solid' }] as ColliderSpec[],
      footprint: [2.0, 7.0],
      deckHeight: BOAT_SADDLE[1],
      maxSpeed: 3.2,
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
    const v = clamp(Math.abs(speed) / 3.2, 0, 1);
    this.hull.position.y = Math.sin(t * 1.1) * 0.022 + Math.sin(t * 2.3 + 1) * 0.008;
    this.hull.rotation.z = Math.sin(t * 0.8) * 0.018 + sn * 0.012 * this.amp;
    this.hull.rotation.x = Math.sin(t * 0.63 + 2) * 0.008 - 0.012 * v;
    this.hull.rotation.y = Math.sin(this.phase + 0.5) * 0.006 * this.amp;
  }

  /** 노 방향 = 노좆 → 손잡이(rowHandle), 노깃 비틀기(roll) = cos(phase) */
  private placeOar(phase: number, amp: number): void {
    rowHandle(phase, amp, _vh);
    _vh.x += BOAT_SADDLE[0];
    _vh.y += BOAT_SADDLE[1];
    _vh.z += BOAT_SADDLE[2];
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
          g = buildBoatGeo(colors);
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
          geo = buildHorseGeo(colors);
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
    for (const g of this.horseGeo.values()) for (const k of Object.keys(g) as (keyof HorseGeo)[]) g[k].dispose();
    for (const g of this.oxGeo.values()) for (const k of Object.keys(g) as (keyof OxGeo)[]) g[k].dispose();
    for (const g of this.boatGeo.values()) for (const k of Object.keys(g) as (keyof BoatGeo)[]) g[k].dispose();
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
