import * as THREE from 'three';
import type { AssetManifestEntry } from '../../../core/types';
import type { ColliderSpec, MountRig } from '../IAssetProvider';
import { MeshBuilder, T } from './MeshBuilder';
import { MAT, pal } from './Materials';

/**
 * 탈것.
 * - veh_horse: MountRig (다리 = 피벗 그룹, 속도에 따라 평보/습보), 안장 소켓 높이 ≈ 1.47 m.
 * - veh_cannon_cart: 두 바퀴 포차에 얹은 불랑기포 (정적, userData.colliders).
 * - veh_gama: 사인교 가마 (정적, userData.colliders).
 * 모두 +Z 정면, 원점 = 바닥 중심.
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
    this.body.add(meshOf(geo.body, MAT.standard, 'torso'));
    this.neck = new THREE.Group();
    this.neck.name = 'neck';
    this.neck.position.set(0, 1.35, 0.62 * HORSE_Z);
    this.neck.add(meshOf(geo.neck, MAT.standard, 'head'));
    this.body.add(this.neck);
    this.tail = new THREE.Group();
    this.tail.name = 'tail';
    this.tail.position.set(0, 1.32, -0.92 * HORSE_Z);
    this.tail.add(meshOf(geo.tail, MAT.standard, 'tail'));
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
      upper.add(meshOf(front ? geo.upperF : geo.upperH, MAT.standard, 'legUpper'));
      const lower = new THREE.Group();
      lower.position.set(0, -UPPER_LEN, front ? 0 : -0.03);
      lower.add(meshOf(front ? geo.lowerF : geo.lowerH, MAT.standard, 'legLower'));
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

// ───────────────────────── 팩토리 ─────────────────────────

export class VehicleFactory {
  private horseGeo = new Map<string, HorseGeo>();
  private statics = new Map<string, THREE.Group>();

  buildMount(entry: AssetManifestEntry): MountRig {
    const colors = (entry.procedural.colors as Record<string, string> | undefined) ?? {};
    let geo = this.horseGeo.get(entry.assetId);
    if (!geo) {
      geo = buildHorseGeo(colors);
      this.horseGeo.set(entry.assetId, geo);
    }
    return new HorseRig(geo, entry.assetId);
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
    for (const t of this.statics.values()) {
      t.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
    }
    this.horseGeo.clear();
    this.statics.clear();
  }
}
