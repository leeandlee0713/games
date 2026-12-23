import * as THREE from 'three';
import type { AssetManifestEntry } from '../../../core/types';
import type { AssetParams, AssetUserData, ColliderSpec, DoorSpec, LightSpec } from '../IAssetProvider';
import { MeshBuilder, T, isFarDetail, type ColorIn } from './MeshBuilder';
import { MAT, pal } from './Materials';
import { Rng } from '../../../core/Random';
import { bannerMaterial, hanjaTexture, plaqueMaterial } from './TextTextures';

/*
 * 조선 후기 한양 건축물의 절차적 저폴리 생성기.
 * 원점 = 바닥 중심(y=0), 정면 = 로컬 +Z, 1 unit = 1 m.
 * 정점 색상 메쉬는 MeshBuilder 로 재질별(standard / paper / lantern / metal) 하나씩 모읍니다.
 */

export type V3 = [number, number, number];
const DEG = Math.PI / 180;
const MAX_SLOPE = 38 * DEG;
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const r4 = (v: number): number => Math.round(v * 10000) / 10000;

export function num(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 색 명도 배율 (hex → hex) */
export function shade(hex: string, k: number): string {
  const c = new THREE.Color(hex);
  c.multiplyScalar(k);
  c.r = Math.min(1, c.r);
  c.g = Math.min(1, c.g);
  c.b = Math.min(1, c.b);
  return '#' + c.getHexString();
}

/** 두 색 섞기 (k = b 의 몫) — 먼 모형은 무늬 대신 평균색 */
export function blend(a: string, b: string, k = 0.5): string {
  const c = new THREE.Color(a).lerp(new THREE.Color(b), k);
  return '#' + c.getHexString();
}

/** M · m (M 은 바꾸지 않음) */
export function mul(M: THREE.Matrix4, m: THREE.Matrix4): THREE.Matrix4 {
  return M.clone().multiply(m);
}

// ───────────────────────── 조립 컨텍스트 ─────────────────────────

export class Ctx {
  readonly std: MeshBuilder;
  readonly paper: MeshBuilder;
  readonly lantern: MeshBuilder;
  readonly metal: MeshBuilder;
  /** 활엽수 잎 (MAT.foliage — 계절 색) */
  readonly foliage: MeshBuilder;
  /** 얼음 (MAT.ice — 반투명) */
  readonly ice: MeshBuilder;
  readonly extra: THREE.Object3D[] = [];
  readonly colliders: ColliderSpec[] = [];
  readonly doors: DoorSpec[] = [];
  readonly lights: LightSpec[] = [];
  readonly gateLeaves: THREE.Object3D[] = [];
  /** finish() 후 루트에 적용할 후처리 (userData 함수 등) */
  readonly post: ((root: THREE.Group) => void)[] = [];
  readonly rng: Rng;
  /** 먼 거리용 모형: 윤곽·충돌·문·조명은 같고 잔 부품만 없음 (rng 는 같은 순서로 써야 색이 이어짐) */
  readonly far = isFarDetail();

  constructor(seed: number) {
    const s = seed >>> 0;
    this.std = new MeshBuilder({ seed: s + 1 });
    this.paper = new MeshBuilder({ seed: s + 2, keep: true });
    this.lantern = new MeshBuilder({ seed: s + 3, keep: true });
    this.metal = new MeshBuilder({ seed: s + 4 });
    this.foliage = new MeshBuilder({ seed: s + 5 });
    this.ice = new MeshBuilder({ seed: s + 6 });
    this.rng = new Rng((Math.imul(s, 7919) + 13) >>> 0);
  }

  /** 로컬 상자 충돌체 (M 으로 변환; rot = 오일러 XYZ) */
  col(M: THREE.Matrix4 | null, c: V3, h: V3, rot: V3 | null, tag: ColliderSpec['tag']): void {
    const p = new THREE.Vector3(c[0], c[1], c[2]);
    let q = new THREE.Quaternion();
    if (rot) q.setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'XYZ'));
    if (M) {
      const mp = new THREE.Vector3();
      const mq = new THREE.Quaternion();
      const ms = new THREE.Vector3();
      M.decompose(mp, mq, ms);
      p.applyMatrix4(M);
      q = mq.multiply(q);
    }
    const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
    const spec: ColliderSpec = {
      center: [r4(p.x), r4(p.y), r4(p.z)],
      half: [r4(Math.abs(h[0])), r4(Math.abs(h[1])), r4(Math.abs(h[2]))],
      tag,
    };
    if (Math.abs(e.x) + Math.abs(e.y) + Math.abs(e.z) > 1e-5) spec.rot = [r4(e.x), r4(e.y), r4(e.z)];
    this.colliders.push(spec);
  }

  door(M: THREE.Matrix4, x: number, z: number, yaw: number, kind: DoorSpec['kind']): void {
    const p = new THREE.Vector3(x, 0, z).applyMatrix4(M);
    const d = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)).transformDirection(M);
    this.doors.push({ x: r4(p.x), z: r4(p.z), yaw: r4(Math.atan2(d.x, d.z)), kind });
  }

  light(M: THREE.Matrix4, x: number, y: number, z: number, color = 0xffb060, intensity = 1.6, distance = 9): void {
    const p = new THREE.Vector3(x, y, z).applyMatrix4(M);
    this.lights.push({ x: r4(p.x), y: r4(p.y), z: r4(p.z), color, intensity, distance, night: true });
  }

  finish(assetId: string, footprint: [number, number], eave?: number, ridge?: number): THREE.Group {
    const g = new THREE.Group();
    g.name = assetId;
    const parts: [MeshBuilder, THREE.Material, string][] = [
      [this.std, MAT.standard, 'std'],
      [this.paper, MAT.paper, 'paper'],
      [this.lantern, MAT.lantern, 'lantern'],
      [this.metal, MAT.metal, 'metal'],
      [this.foliage, MAT.foliage, 'foliage'],
      [this.ice, MAT.ice, 'ice'],
    ];
    for (const [b, m, n] of parts) {
      if (b.isEmpty()) continue;
      const mesh = b.mesh(m);
      mesh.name = `${assetId}_${n}`;
      g.add(mesh);
    }
    for (const o of this.extra) g.add(o);
    const ud: AssetUserData = {
      assetId,
      source: 'procedural',
      colliders: this.colliders,
      doors: this.doors,
      lights: this.lights,
      footprint,
    };
    if (eave !== undefined) ud.eaveHeight = r4(eave);
    if (ridge !== undefined) ud.ridgeHeight = r4(ridge);
    if (this.gateLeaves.length) ud.gateLeaves = this.gateLeaves;
    Object.assign(g.userData, ud);
    return g;
  }
}

// ───────────────────────── 삼각형 모음 ─────────────────────────

/** 바깥 방향을 보고 감기 순서를 자동으로 맞추는 삼각형 모음 (색별로 묶어 MeshBuilder 에 넘김) */
export class TriSink {
  private by = new Map<string, number[]>();

  tri(color: string, a: V3, b: V3, c: V3, out: V3 | null): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-12) return;
    let arr = this.by.get(color);
    if (!arr) {
      arr = [];
      this.by.set(color, arr);
    }
    if (out && nx * out[0] + ny * out[1] + nz * out[2] < 0) arr.push(a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2]);
    else arr.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  }

  quad(color: string, a: V3, b: V3, c: V3, d: V3, out: V3 | null): void {
    this.tri(color, a, b, c, out);
    this.tri(color, a, c, d, out);
  }

  flush(b: MeshBuilder, M: THREE.Matrix4, noise = 0.03): void {
    for (const [c, v] of this.by) if (v.length) b.tris(v, M, { color: c, noise });
    this.by.clear();
  }
}

/** 두 점 사이 각재 (가로 w, 세로 h) */
export function beam(b: MeshBuilder, M: THREE.Matrix4, a: V3, c: V3, w: number, h: number, color: ColorIn, noise = 0.04): void {
  const va = new THREE.Vector3(a[0], a[1], a[2]);
  const vc = new THREE.Vector3(c[0], c[1], c[2]);
  const dir = vc.clone().sub(va);
  const len = dir.length();
  if (len < 1e-4) return;
  dir.divideScalar(len);
  const up = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const rot = new THREE.Matrix4().lookAt(vc, va, up);
  rot.setPosition(va.clone().add(vc).multiplyScalar(0.5));
  b.box(w, h, len, mul(M, rot), { color, noise });
}

const latheCache = new Map<string, THREE.BufferGeometry>();
/** 회전체 (단지·종). pts = [반지름, 높이] (아래 → 위) */
export function latheGeo(key: string, pts: [number, number][], seg: number): THREE.BufferGeometry {
  const k = `${key}|${seg}`;
  let g = latheCache.get(k);
  if (!g) {
    const lg = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y)), seg);
    g = lg.toNonIndexed();
    lg.dispose();
    g.deleteAttribute('uv');
    // 법선은 LatheGeometry 의 이어지는 법선을 그대로 씀
    latheCache.set(k, g);
  }
  return g;
}

/** 옹기 단지 (높이 h, 최대 반지름 r) */
export function jarGeo(h: number, r: number, seg = 8, lo = false): THREE.BufferGeometry {
  const hh = r4(h), rr = r4(r);
  seg = Math.max(seg, 12);
  if (lo) {
    return latheGeo(`jarlo${hh}|${rr}`, [
      [0, 0], [rr * 0.6, 0], [rr * 0.9, hh * 0.27], [rr, hh * 0.53], [rr * 0.84, hh * 0.8], [rr * 0.5, hh * 0.94], [rr * 0.54, hh], [0, hh * 0.97],
    ], seg);
  }
  return latheGeo(`jar${hh}|${rr}`, [
    [0, 0], [rr * 0.62, 0], [rr * 0.92, hh * 0.25], [rr, hh * 0.55], [rr * 0.82, hh * 0.84],
    [rr * 0.5, hh * 0.95], [rr * 0.56, hh], [rr * 0.4, hh * 0.99], [0, hh * 0.96],
  ], seg);
}

/** 범종 (높이 h, 입 반지름 r) */
export function bellGeo(h: number, r: number, seg = 12): THREE.BufferGeometry {
  return latheGeo(`bell${r4(h)}|${r4(r)}`, [
    [r * 0.84, h * 0.03], [r, 0], [r * 0.97, h * 0.07], [r * 0.86, h * 0.22], [r * 0.76, h * 0.45],
    [r * 0.72, h * 0.7], [r * 0.7, h * 0.88], [r * 0.58, h * 0.97], [0, h],
  ], seg);
}

// ───────────────────────── 작은 부품 ─────────────────────────

/** 창호지 문·창 (로컬 +Z 를 바라봄, yb = 아랫변) */
export function paperPanel(ctx: Ctx, M: THREE.Matrix4, x: number, yb: number, z: number, w: number, h: number, yaw = 0, frame = pal('woodDark', '#4a321d')): void {
  const L = mul(M, T(x, yb, z, 0, yaw, 0));
  if (ctx.far) {
    // 문살이 가리는 만큼 어둡게
    ctx.paper.plane(w + 0.06, h + 0.06, mul(L, T(0, h / 2, 0.03)), { color: shade(pal('hanji', '#f4ecd8'), 0.8), noise: 0.02 });
    return;
  }
  ctx.paper.plane(w, h, mul(L, T(0, h / 2, 0.015)), { color: pal('hanji', '#f4ecd8'), noise: 0.02 });
  const S = ctx.std;
  const o = { color: frame, noise: 0.03 };
  const fz = 0.03;
  S.plane(w + 0.1, 0.08, mul(L, T(0, h, fz)), o);
  S.plane(w + 0.1, 0.12, mul(L, T(0, 0, fz)), o);
  S.plane(0.07, h, mul(L, T(-w / 2, h / 2, fz)), o);
  S.plane(0.07, h, mul(L, T(w / 2, h / 2, fz)), o);
  const nv = Math.max(1, Math.round(w / 0.32) - 1);
  const nh = Math.max(2, Math.round(h / 0.34) - 1);
  for (let i = 1; i <= nv; i++) S.plane(0.03, h, mul(L, T(-w / 2 + (w * i) / (nv + 1), h / 2, fz)), o);
  for (let j = 1; j <= nh; j++) S.plane(w, 0.03, mul(L, T(0, (h * j) / (nh + 1), fz)), o);
}

/** 판문 (널빤지 문) */
export function plankPanel(ctx: Ctx, M: THREE.Matrix4, x: number, yb: number, z: number, w: number, h: number, yaw = 0, color = pal('wood', '#6b4a2b')): void {
  const L = mul(M, T(x, yb, z, 0, yaw, 0));
  const S = ctx.std;
  S.plane(w, h, mul(L, T(0, h / 2, 0.02)), { color: ctx.far ? shade(color, 0.92) : color, noise: 0.05 });
  if (ctx.far) return;
  const dark = shade(color, 0.6);
  const n = Math.max(1, Math.round(w / 0.25) - 1);
  for (let i = 1; i <= n; i++) S.plane(0.025, h, mul(L, T(-w / 2 + (w * i) / (n + 1), h / 2, 0.03)), { color: dark, noise: 0.02 });
  S.plane(w, 0.07, mul(L, T(0, h * 0.22, 0.035)), { color: dark, noise: 0.02 });
  S.plane(w, 0.07, mul(L, T(0, h * 0.78, 0.035)), { color: dark, noise: 0.02 });
}

/** 청사초롱 (yTop = 고리 위치). light=true 면 밤 조명 추가 */
export function chorong(ctx: Ctx, M: THREE.Matrix4, x: number, yTop: number, z: number, opts: { body?: string; cap?: string; light?: boolean; scale?: number } = {}): void {
  const s = opts.scale ?? 1;
  const L = mul(M, T(x, yTop, z, 0, 0, 0, s, s, s));
  const cap = opts.cap ?? '#2d5d8f';
  const body = opts.body ?? '#c8402a';
  ctx.std.box(0.025, 0.22, 0.025, mul(L, T(0, -0.11, 0)), { color: '#2a2018' });
  ctx.std.cylinder(0.2, 0.2, 0.07, 6, mul(L, T(0, -0.255, 0)), { color: cap });
  ctx.lantern.cylinder(0.17, 0.17, 0.44, 6, mul(L, T(0, -0.51, 0)), { color: body, noise: 0.02 });
  ctx.std.cylinder(0.2, 0.2, 0.07, 6, mul(L, T(0, -0.765, 0)), { color: cap });
  ctx.std.cone(0.05, 0.18, 4, mul(L, T(0, -0.89, 0, Math.PI, 0, 0)), { color: body });
  if (opts.light !== false) ctx.light(M, x, yTop - 0.51 * s, z, 0xffb060, 1.6, 9);
}

/** 현판 (로컬 +Z 면, 중심 x,y,z). size = 가로 현판 높이 / 세로 현판 너비 */
export function plaque(ctx: Ctx, M: THREE.Matrix4, x: number, y: number, z: number, text: string, vertical = false, size = 0.6): void {
  const mat = plaqueMaterial(text, vertical);
  const aspect = (mat.userData.aspect as number) || 1;
  const pw = vertical ? size : size * aspect;
  const ph = vertical ? size / aspect : size;
  const L = mul(M, T(x, y, z));
  ctx.std.box(pw + 0.2, ph + 0.2, 0.1, L, { color: pal('dancheongGreen', '#3d6b5a'), noise: 0.02 });
  ctx.std.box(pw + 0.08, ph + 0.08, 0.11, L, { color: pal('dancheongRed', '#9b3a2a'), noise: 0.02 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), mat);
  mul(L, T(0, 0, 0.06)).decompose(mesh.position, mesh.quaternion, mesh.scale);
  mesh.name = `plaque_${text}`;
  mesh.userData.batchable = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  ctx.extra.push(mesh);
}

/** 주막 깃발 (기둥 꼭대기 팔에서 늘어뜨린 천). 기둥 바닥 = (x, 0, z) */
export function jumakBanner(ctx: Ctx, M: THREE.Matrix4, x: number, z: number, poleH = 5.4, withCollider = true): void {
  const S = ctx.std;
  const wood = pal('wood', '#6b4a2b');
  S.cylinder(0.055, 0.08, poleH, 6, mul(M, T(x, poleH / 2, z)), { color: shade(wood, 0.9), shadeBottom: 0.2 }, true);
  beam(S, M, [x + 0.05, poleH - 0.18, z], [x - 1.05, poleH - 0.1, z], 0.06, 0.06, shade(wood, 0.8));
  const mat = bannerMaterial('주');
  const aspect = (mat.userData.aspect as number) || 0.45;
  const bw = 0.78;
  const bh = Math.min(2.2, bw / aspect);
  const top = poleH - 0.22;
  S.box(0.84, 0.05, 0.05, mul(M, T(x - 0.58, top, z)), { color: shade(wood, 0.7) });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), mat);
  mul(M, T(x - 0.58, top - bh / 2 - 0.02, z, 0, 0, 0.03)).decompose(mesh.position, mesh.quaternion, mesh.scale);
  mesh.name = 'banner_jumak';
  mesh.userData.batchable = false;
  mesh.castShadow = true;
  ctx.extra.push(mesh);
  if (withCollider) ctx.col(M, [x, poleH / 2, z], [0.1, poleH / 2, 0.1], null, 'solid');
}

/** 기단 계단 (정면 +Z, zEdge = 기단 앞 모서리). 걸을 수 있는 경사 floor 충돌체 하나 */
export function steps(ctx: Ctx, M: THREE.Matrix4, x: number, zEdge: number, width: number, top: number, color: string): void {
  if (top < 0.2) return;
  const n = Math.max(1, Math.ceil(top / 0.18) - 1);
  const rise = top / (n + 1);
  // 낮은 디딤돌은 멀리서 안 보임. 높은 계단은 경사 한 장으로
  if (ctx.far) {
    if (top > 0.9) {
      const ts = new TriSink();
      const x0 = x - width / 2, x1 = x + width / 2, z1 = zEdge + n * 0.3;
      ts.quad(color, [x0, top - rise * 0.5, zEdge], [x1, top - rise * 0.5, zEdge], [x1, 0, z1], [x0, 0, z1], UP);
      for (const sx of [1, -1]) ts.tri(shade(color, 0.85), [x + (sx * width) / 2, top - rise * 0.5, zEdge], [x + (sx * width) / 2, -0.3, zEdge], [x + (sx * width) / 2, 0, z1], [sx, 0, 0]);
      ts.flush(ctx.std, M, 0.05);
    }
  } else for (let k = 0; k < n; k++) {
    const ht = rise * (k + 1);
    const dz = (n - k) * 0.3;
    ctx.std.boxUp(width, ht + 0.3, dz, mul(M, T(x, -0.3, zEdge + dz / 2)), { color: shade(color, 1.04 - k * 0.02), noise: 0.06, shadeBottom: 0.25 });
  }
  const R = n * 0.3 + 0.15;
  const th = Math.atan2(top, R);
  const L = R / Math.cos(th);
  const t = 0.1;
  ctx.col(M, [x, top / 2 - t * Math.cos(th), zEdge + R / 2 - t * Math.sin(th)], [width / 2, t, L / 2], [th, 0, 0], 'floor');
}

function pillar(ctx: Ctx, M: THREE.Matrix4, x: number, z: number, y0: number, y1: number, r: number, color: string, seg = 6): void {
  const h = y1 - y0;
  if (h <= 0.01) return;
  if (ctx.far) seg = r > 0.24 ? 4 : 3;
  ctx.std.cylinder(r * 0.9, r, h, seg, mul(M, T(x, y0 + h / 2, z)), { color, noise: 0.04, shadeBottom: 0.18 }, true);
}

/** 벽에 붙은 기둥 — 먼 모형에서는 벽면의 띠 한 장 */
function wallPillar(ctx: Ctx, M: THREE.Matrix4, x: number, z: number, yaw: number, y0: number, y1: number, r: number, color: string, seg = 6): void {
  if (!ctx.far) {
    pillar(ctx, M, x, z, y0, y1, r, color, seg);
    return;
  }
  if (y1 - y0 <= 0.01) return;
  ctx.std.plane(r * 1.9, y1 - y0, mul(M, T(x + Math.sin(yaw) * r * 0.5, (y0 + y1) / 2, z + Math.cos(yaw) * r * 0.5, 0, yaw, 0)), { color, noise: 0.04 });
}

function pillarCol(ctx: Ctx, M: THREE.Matrix4, x: number, z: number, y0: number, y1: number, r: number): void {
  ctx.col(M, [x, (y0 + y1) / 2, z], [r, (y1 - y0) / 2, r], null, 'solid');
}

// ───────────────────────── 지붕 ─────────────────────────

export type RoofType = 'gable' | 'hip' | 'hipgable';

export interface RoofSpec {
  type: RoofType;
  /** 처마 끝 반폭 (X) */
  ex: number;
  /** 처마 끝 반깊이 (Z) */
  ez: number;
  /** 처마 끝 높이 (앞·뒤 처마 가운데) */
  y0: number;
  /** 용마루 선 높이 (지붕면 윗면) */
  y1: number;
  thatch?: boolean;
  rope?: boolean;
  ropeSpacing?: number;
  ropeColor?: string;
  /** 추녀 끝 들림 (m) */
  lift?: number;
  /** 우진각·팔작 측면 경사의 수평 길이 */
  hipRun?: number;
  /** 팔작: 합각까지의 비율 (0~1) */
  gableFrac?: number;
  cap?: number;
  th?: number;
  colorA?: string;
  colorB?: string;
  gableColor?: string;
  /** 맞배: 박공 벽 */
  gableWall?: { hx: number; hz: number; yTop: number; color: string };
  colliders?: boolean;
  /** 아래층 지붕: 충돌 경사면이 위층 몸체(inner)에서 끝나고 용마루 생략 */
  inner?: { hx: number; hz: number };
}

export interface RoofFns {
  th: number;
  cap: number;
  rise: number;
  hipRun: number;
  sG: number;
  xg: number;
  verge: number;
  ridgeHalf: number;
  hc: (s: number) => number;
  yAt: (s: number, x: number, z: number) => number;
}

export function roofFns(r: RoofSpec): RoofFns {
  const thatch = !!r.thatch;
  const th = r.th ?? (thatch ? 0.32 : 0.16);
  const cap = r.cap ?? (thatch ? 0.22 : 0.42);
  const rise = r.y1 - r.y0;
  const L = thatch ? 0 : r.lift ?? 0.4;
  const { ex, ez } = r;
  const hipRun = r.type === 'gable' ? 1 : Math.max(0.3, Math.min(r.hipRun ?? ez, ex - 0.3));
  const sG = r.type === 'hipgable' ? clamp01(r.gableFrac ?? 0.5) : 1;
  const xg = r.type === 'hipgable' ? ex - hipRun * sG : r.type === 'hip' ? ex - hipRun : ex;
  const verge = r.type === 'hipgable' ? 0.3 : 0;
  const ridgeHalf = r.type === 'gable' ? ex : r.type === 'hip' ? ex - hipRun : xg + verge;
  const hc = thatch ? (s: number): number => 1 - Math.pow(1 - clamp01(s), 1.6) : (s: number): number => Math.pow(clamp01(s), 1.3);
  const yAt = (s: number, x: number, z: number): number => {
    const ax = Math.min(1, Math.abs(x) / ex);
    const az = Math.min(1, Math.abs(z) / ez);
    return r.y0 + rise * hc(s) + L * ax * ax * ax * az * az * az;
  };
  return { th, cap, rise, hipRun, sG, xg, verge, ridgeHalf, hc, yAt };
}

/** 기둥선(hx, hz) 위 서까래 밑면 높이 — 벽·기둥 꼭대기 */
export function roofWallTop(r: RoofSpec, hx: number, hz: number): number {
  const f = roofFns(r);
  let y = f.yAt(1 - hz / r.ez, 0, hz) - f.th;
  if (r.type !== 'gable') {
    const sS = (r.ex - hx) / f.hipRun;
    if (sS < f.sG) y = Math.min(y, f.yAt(sS, hx, 0) - f.th);
  }
  return y - 0.03;
}

interface Axis {
  pos: number[];
  rope: boolean[];
}

function axisList(half: number, colW: number, rope: boolean, ropeSpacing: number): Axis {
  const pos: number[] = [];
  const flags: boolean[] = [];
  if (rope) {
    const n = Math.max(2, Math.round((2 * half) / ropeSpacing));
    const rw = Math.min(0.09 / half, 1 / n);
    for (let k = 0; k < n; k++) {
      const a0 = -1 + (2 * k) / n;
      pos.push(a0);
      flags.push(true);
      pos.push(a0 + rw);
      flags.push(false);
    }
    pos.push(1);
  } else {
    const n = Math.max(2, 2 * Math.round(half / colW));
    for (let k = 0; k <= n; k++) pos.push(-1 + (2 * k) / n);
    for (let k = 0; k < n; k++) flags.push(false);
  }
  return { pos, rope: flags };
}

function rowList(sMax: number, rows: number, rope: boolean): Axis {
  const pos: number[] = [0];
  const flags: boolean[] = [];
  const bw = 0.03;
  for (let k = 1; k < rows; k++) {
    const c = k / rows;
    if (rope) {
      pos.push((c - bw) * sMax);
      flags.push(false);
      pos.push((c + bw) * sMax);
      flags.push(true);
    } else {
      pos.push(c * sMax);
      flags.push(false);
    }
  }
  pos.push(sMax);
  flags.push(false);
  return { pos, rope: flags };
}

const UP: V3 = [0, 1, 0];
const DOWN: V3 = [0, -1, 0];

/** 기와(곡면·추녀) 또는 초가(둥근 이엉) 지붕 + 지붕 충돌체 */
export function roof(ctx: Ctx, M: THREE.Matrix4, r: RoofSpec): RoofFns {
  const f = roofFns(r);
  const { ex, ez } = r;
  const thatch = !!r.thatch;
  const colA = r.colorA ?? (thatch ? pal('thatch', '#c2a160') : pal('giwa', '#3e4248'));
  const colB = r.colorB ?? (thatch ? shade(colA, 0.93) : pal('giwaDark', '#2b2e33'));
  const ropeC = r.ropeColor ?? shade(pal('thatchOld', '#a68a52'), 0.72);
  const underC = thatch ? shade(pal('thatchOld', '#a68a52'), 0.55) : shade(pal('wood', '#6b4a2b'), 0.72);
  const fasciaC = thatch ? shade(colA, 0.78) : shade(colB, 0.92);
  const corr = thatch ? 0 : 0.07;
  const colW = thatch ? 0.9 : 0.5;
  const rope = thatch && !!r.rope;
  const ropeSp = r.ropeSpacing ?? 1.2;
  const top = new TriSink();
  const bot = new TriSink();
  const th = f.th;
  const dn = (p: V3): V3 => [p[0], p[1] - th, p[2]];

  const Xf = (s: number): number =>
    r.type === 'gable' ? ex : r.type === 'hip' ? ex - f.hipRun * s : Math.max(f.xg + f.verge, ex - f.hipRun * s);

  if (ctx.far) {
    roofFar(ctx, M, r, f, Xf, rope ? blend(blend(colA, colB), ropeC, 0.16) : blend(colA, colB), fasciaC, underC);
    roofColliders(ctx, M, r, f);
    return f;
  }

  // ── 앞·뒤 지붕면
  const A = axisList(ex, colW, rope, ropeSp);
  const S = rowList(1, 4, rope);
  for (const side of [1, -1]) {
    const P = (i: number, j: number): V3 => {
      const s = S.pos[j];
      const x = A.pos[i] * Xf(s);
      const z = side * ez * (1 - s);
      return [x, f.yAt(s, x, z) + (i % 2 === 1 ? corr : 0), z];
    };
    for (let i = 0; i < A.pos.length - 1; i++) {
      for (let j = 0; j < S.pos.length - 1; j++) {
        let c: string;
        if (thatch) c = A.rope[i] || S.rope[j] ? ropeC : (i + j) % 2 ? colB : colA;
        else c = i % 2 ? colB : colA;
        top.quad(c, P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1), UP);
      }
      const a = P(i, 0), b = P(i + 1, 0);
      top.quad(fasciaC, a, b, dn(b), dn(a), [0, 0, side]);
    }
    const last = A.pos.length - 1;
    for (let j = 0; j < S.pos.length - 1; j++) {
      top.quad(fasciaC, P(0, j), P(0, j + 1), dn(P(0, j + 1)), dn(P(0, j)), [-1, 0, 0]);
      top.quad(fasciaC, P(last, j), P(last, j + 1), dn(P(last, j + 1)), dn(P(last, j)), [1, 0, 0]);
    }
    // 밑면 (서까래)
    const U = (a: number, s: number): V3 => {
      const x = a * Xf(s);
      const z = side * ez * (1 - s);
      return [x, f.yAt(s, x, z) - th, z];
    };
    const ua = [-1, -0.5, 0, 0.5, 1];
    const us = [0, 0.5, 1];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) bot.quad(underC, U(ua[i], us[j]), U(ua[i + 1], us[j]), U(ua[i + 1], us[j + 1]), U(ua[i], us[j + 1]), DOWN);
  }

  // ── 측면 (우진각·팔작)
  if (r.type !== 'gable') {
    const sMax = r.type === 'hip' ? 1 : f.sG;
    const B = axisList(ez, colW, rope, ropeSp);
    const SS = rowList(sMax, r.type === 'hip' ? 4 : 2, rope);
    for (const sx of [1, -1]) {
      const Q = (i: number, j: number): V3 => {
        const s = SS.pos[j];
        const x = sx * (ex - f.hipRun * s);
        const z = B.pos[i] * ez * (1 - s);
        return [x, f.yAt(s, x, z) + (i % 2 === 1 ? corr : 0), z];
      };
      for (let i = 0; i < B.pos.length - 1; i++) {
        for (let j = 0; j < SS.pos.length - 1; j++) {
          let c: string;
          if (thatch) c = B.rope[i] || SS.rope[j] ? ropeC : (i + j) % 2 ? colB : colA;
          else c = i % 2 ? colB : colA;
          top.quad(c, Q(i, j), Q(i + 1, j), Q(i + 1, j + 1), Q(i, j + 1), UP);
        }
        const a = Q(i, 0), b = Q(i + 1, 0);
        top.quad(fasciaC, a, b, dn(b), dn(a), [sx, 0, 0]);
      }
      const U = (a: number, s: number): V3 => {
        const x = sx * (ex - f.hipRun * s);
        const z = a * ez * (1 - s);
        return [x, f.yAt(s, x, z) - th, z];
      };
      const ua = [-1, 0, 1];
      for (let i = 0; i < 2; i++) bot.quad(underC, U(ua[i], 0), U(ua[i + 1], 0), U(ua[i + 1], sMax), U(ua[i], sMax), DOWN);
    }
  }

  // ── 팔작 합각 (박공 삼각벽)
  if (r.type === 'hipgable') {
    const gc = r.gableColor ?? pal('woodDark', '#4a321d');
    const zg = ez * (1 - f.sG);
    const K = 8;
    for (const sx of [1, -1]) {
      const x = sx * f.xg;
      for (let k = 0; k < K; k++) {
        const z0 = -zg + (2 * zg * k) / K;
        const z1 = -zg + (2 * zg * (k + 1)) / K;
        const b0: V3 = [x, f.yAt(f.sG, x, z0), z0];
        const b1: V3 = [x, f.yAt(f.sG, x, z1), z1];
        const t0: V3 = [x, f.yAt(1 - Math.abs(z0) / ez, x, z0) - 0.03, z0];
        const t1: V3 = [x, f.yAt(1 - Math.abs(z1) / ez, x, z1) - 0.03, z1];
        top.quad(gc, b0, b1, t1, t0, [sx, 0, 0]);
      }
    }
  }

  // ── 맞배 박공벽
  if (r.type === 'gable' && r.gableWall) {
    const gw = r.gableWall;
    const K = 8;
    for (const sx of [1, -1]) {
      const x = sx * gw.hx;
      for (let k = 0; k < K; k++) {
        const z0 = -gw.hz + (2 * gw.hz * k) / K;
        const z1 = -gw.hz + (2 * gw.hz * (k + 1)) / K;
        const y0t = f.yAt(1 - Math.abs(z0) / ez, x, z0) - th - 0.01;
        const y1t = f.yAt(1 - Math.abs(z1) / ez, x, z1) - th - 0.01;
        if (y0t <= gw.yTop && y1t <= gw.yTop) continue;
        top.quad(gw.color, [x, gw.yTop, z0], [x, gw.yTop, z1], [x, Math.max(gw.yTop, y1t), z1], [x, Math.max(gw.yTop, y0t), z0], [sx, 0, 0]);
      }
    }
  }

  top.flush(ctx.std, M, thatch ? 0.06 : 0.035);
  bot.flush(ctx.std, M, 0.02);

  // ── 용마루
  if (!r.inner) {
    const rh = f.ridgeHalf + (r.type === 'gable' ? 0.12 : 0.05);
    if (thatch) {
      ctx.std.cylinder(f.cap, f.cap, 2 * rh, 6, mul(M, T(0, r.y1 + f.cap * 0.25, 0, 0, 0, Math.PI / 2)), { color: shade(pal('thatchOld', '#a68a52'), 0.85), noise: 0.05 });
    } else {
      beam(ctx.std, M, [-rh, r.y1 + f.cap / 2 - 0.05, 0], [rh, r.y1 + f.cap / 2 - 0.05, 0], 0.5, f.cap, shade(colB, 0.9));
      beam(ctx.std, M, [-rh, r.y1 + 0.02, 0], [rh, r.y1 + 0.02, 0], 0.58, 0.09, '#cbc6b9');
      for (const sx of [1, -1]) {
        ctx.std.box(0.32, 0.42, 0.64, mul(M, T(sx * (rh + 0.04), r.y1 + f.cap * 0.78, 0, 0, 0, -sx * 0.35)), { color: '#d2ccbf', noise: 0.03 });
      }
    }
  }

  // ── 내림마루·추녀마루
  if (!thatch) {
    const rc = shade(colB, 0.85);
    const line = (p0: V3, p1: V3, p2: V3): void => {
      beam(ctx.std, M, p0, p1, 0.3, 0.24, rc);
      beam(ctx.std, M, p1, p2, 0.3, 0.24, rc);
    };
    for (const sx of [1, -1]) {
      for (const sz of [1, -1]) {
        if (r.type === 'gable') {
          const x = sx * (ex - 0.15);
          const at = (s: number): V3 => [x, f.yAt(s, x, sz * ez * (1 - s)) + 0.13, sz * ez * (1 - s)];
          line(at(1), at(0.5), at(0.02));
        } else {
          const crease = (s: number): V3 => {
            const x = sx * (ex - f.hipRun * s);
            const z = sz * ez * (1 - s);
            return [x, f.yAt(s, x, z) + 0.12, z];
          };
          const sTop = r.inner ? Math.min(0.55, f.sG) : f.sG;
          line(crease(sTop), crease(sTop / 2), crease(0));
          ctx.std.box(0.3, 0.3, 0.42, mul(M, T(sx * ex * 0.995, f.yAt(0, ex, ez) + 0.2, sz * ez * 0.995, 0, Math.atan2(sx, sz), 0)), { color: '#d2ccbf', noise: 0.03 });
        }
      }
    }
  }

  roofColliders(ctx, M, r, f);
  return f;
}

/** 먼 모형 지붕: 같은 윤곽을 큰 면 몇 장으로 */
function roofFar(ctx: Ctx, M: THREE.Matrix4, r: RoofSpec, f: RoofFns, Xf: (s: number) => number, c: string, fasciaC: string, underC: string): void {
  const { ex, ez } = r;
  const th = f.th;
  const thatch = !!r.thatch;
  const lifted = !thatch && (r.lift ?? 0.4) > 0.05;
  const ts = new TriSink();
  const as = lifted ? [-1, -0.62, 0.62, 1] : [-1, 1];
  const rows = f.rise > 1 ? [0, 0.45, 1] : [0, 1];
  const dn = (p: V3): V3 => [p[0], p[1] - th, p[2]];
  for (const side of [1, -1]) {
    const P = (a: number, s: number): V3 => {
      const x = a * Xf(s), z = side * ez * (1 - s);
      return [x, f.yAt(s, x, z), z];
    };
    for (let i = 0; i + 1 < as.length; i++) {
      for (let j = 0; j + 1 < rows.length; j++) ts.quad(c, P(as[i], rows[j]), P(as[i + 1], rows[j]), P(as[i + 1], rows[j + 1]), P(as[i], rows[j + 1]), UP);
      const a = P(as[i], 0), b = P(as[i + 1], 0);
      ts.quad(fasciaC, a, b, dn(b), dn(a), [0, 0, side]);
    }
    if (r.type === 'gable') for (const a of [1, -1]) ts.quad(fasciaC, P(a, 0), P(a, 1), dn(P(a, 1)), dn(P(a, 0)), [a, 0, 0]);
    ts.quad(underC, dn(P(-1, 0)), dn(P(1, 0)), dn(P(1, 0.5)), dn(P(-1, 0.5)), DOWN);
  }
  if (r.type !== 'gable') {
    const sMax = r.type === 'hip' ? 1 : f.sG;
    const rs = r.type === 'hip' && rows.length > 2 ? rows : [0, sMax];
    for (const sx of [1, -1]) {
      const Q = (a: number, s: number): V3 => {
        const x = sx * (ex - f.hipRun * s), z = a * ez * (1 - s);
        return [x, f.yAt(s, x, z), z];
      };
      for (let i = 0; i + 1 < as.length; i++) for (let j = 0; j + 1 < rs.length; j++) ts.quad(c, Q(as[i], rs[j]), Q(as[i + 1], rs[j]), Q(as[i + 1], rs[j + 1]), Q(as[i], rs[j + 1]), UP);
      ts.quad(fasciaC, Q(-1, 0), Q(1, 0), dn(Q(1, 0)), dn(Q(-1, 0)), [sx, 0, 0]);
      ts.quad(underC, dn(Q(-1, 0)), dn(Q(1, 0)), dn(Q(1, sMax * 0.5)), dn(Q(-1, sMax * 0.5)), DOWN);
    }
  }
  const peak = (x: number, zb: number, yb: (z: number) => number, sx: number, col: string): void => {
    ts.tri(col, [x, yb(-zb), -zb], [x, yb(zb), zb], [x, f.yAt(1, x, 0) - 0.03, 0], [sx, 0, 0]);
  };
  if (r.type === 'hipgable') {
    const gc = r.gableColor ?? pal('woodDark', '#4a321d');
    for (const sx of [1, -1]) peak(sx * f.xg, ez * (1 - f.sG), (z) => f.yAt(f.sG, f.xg, z), sx, gc);
  }
  if (r.type === 'gable' && r.gableWall) for (const sx of [1, -1]) peak(sx * r.gableWall.hx, r.gableWall.hz, () => r.gableWall!.yTop, sx, r.gableWall.color);
  // 마루: 윗면과 두 옆면만
  const bar = (a: V3, b: V3, w: number, h: number, col: string): void => {
    const dx = b[0] - a[0], dz = b[2] - a[2], l = Math.hypot(dx, dz) || 1;
    const nx = (-dz / l) * (w / 2), nz = (dx / l) * (w / 2);
    const at = (p: V3, s: number, y: number): V3 => [p[0] + nx * s, p[1] + y, p[2] + nz * s];
    ts.quad(col, at(a, 1, h / 2), at(b, 1, h / 2), at(b, -1, h / 2), at(a, -1, h / 2), UP);
    for (const s of [1, -1]) ts.quad(col, at(a, s, -h / 2), at(b, s, -h / 2), at(b, s, h / 2), at(a, s, h / 2), [nx * s, 0, nz * s]);
  };
  if (!r.inner) {
    const rh = f.ridgeHalf + (r.type === 'gable' ? 0.12 : 0.05);
    if (thatch) bar([-rh, r.y1 + f.cap * 0.25, 0], [rh, r.y1 + f.cap * 0.25, 0], f.cap * 1.7, f.cap * 1.4, shade(pal('thatchOld', '#a68a52'), 0.85));
    else bar([-rh, r.y1 + f.cap / 2 - 0.05, 0], [rh, r.y1 + f.cap / 2 - 0.05, 0], 0.5, f.cap, shade(r.colorB ?? pal('giwaDark', '#2b2e33'), 0.95));
  }
  if (!thatch) {
    const rc = shade(r.colorB ?? pal('giwaDark', '#2b2e33'), 0.85);
    const sTop = r.type === 'gable' ? 1 : r.inner ? Math.min(0.55, f.sG) : f.sG;
    for (const sx of [1, -1]) for (const sz of [1, -1]) {
      const at = (s: number): V3 => {
        const x = sx * (r.type === 'gable' ? ex - 0.15 : ex - f.hipRun * s), z = sz * ez * (1 - s);
        return [x, f.yAt(s, x, z) + 0.12, z];
      };
      bar(at(sTop), at(0.01), 0.3, 0.24, rc);
    }
  }
  ts.flush(ctx.std, M, 0.03);
}

function roofColliders(ctx: Ctx, M: THREE.Matrix4, r: RoofSpec, f: RoofFns): void {
  const { ex, ez } = r;
  if (r.colliders !== false) {
    const t = 0.1;
    const runF = r.inner ? ez - r.inner.hz : ez;
    const riseF = (r.inner ? f.yAt(1 - r.inner.hz / ez, 0, r.inner.hz) : r.y1) - r.y0;
    const thF = Math.min(Math.atan2(riseF, runF), MAX_SLOPE);
    const lenF = runF / Math.cos(thF);
    const hxF = r.inner ? (ex + r.inner.hx) / 2 : r.type === 'gable' ? ex : (ex + f.ridgeHalf) / 2;
    const ycF = r.y0 + (runF / 2) * Math.tan(thF);
    for (const side of [1, -1]) {
      const zc = side * (ez - runF / 2);
      ctx.col(M, [0, ycF - t * Math.cos(thF), zc - side * t * Math.sin(thF)], [hxF, t, lenF / 2], [side * thF, 0, 0], 'roof');
    }
    if (r.type !== 'gable') {
      const runS = r.inner ? ex - r.inner.hx : r.type === 'hip' ? f.hipRun : ex - f.xg;
      const sTopS = Math.min(1, runS / f.hipRun);
      const riseS = f.yAt(sTopS, ex - runS, 0) - r.y0;
      const thS = Math.min(Math.atan2(riseS, runS), MAX_SLOPE);
      const lenS = runS / Math.cos(thS);
      const hzS = r.inner ? (ez + r.inner.hz) / 2 : ez * (1 - sTopS / 2);
      const ycS = r.y0 + (runS / 2) * Math.tan(thS);
      for (const sx of [1, -1]) {
        const xc = sx * (ex - runS / 2);
        ctx.col(M, [xc - sx * t * Math.sin(thS), ycS - t * Math.cos(thS), 0], [lenS / 2, t, hzS], [0, 0, -sx * thS], 'roof');
      }
    }
    if (!r.inner) ctx.col(M, [0, r.y1 + (f.cap - 0.3) / 2, 0], [f.ridgeHalf + 0.1, (f.cap + 0.3) / 2, 0.3], null, 'roof');
  }
}

// ───────────────────────── 공통 살림집 몸체 ─────────────────────────

interface HouseSpec {
  w: number;
  d: number;
  plinth: number;
  inset?: number;
  insetX?: number;
  veranda?: number;
  maruH?: number;
  ov?: number;
  ovSide?: number;
  eave: number;
  ridge: number;
  roof: RoofType;
  thatch?: boolean;
  rope?: boolean;
  ropeSpacing?: number;
  ropeColor?: string;
  lift?: number;
  hipRun?: number;
  cap?: number;
  wall: string;
  wallNoise?: number;
  pillar: string;
  frame: string;
  plinthColor?: string;
  bay?: number;
  bays?: number;
  baysD?: number;
  pillarR?: number;
  pillarSeg?: number;
  midBand?: boolean;
  bandColor?: string;
  band2?: string;
  stepsW?: number;
  noSteps?: boolean;
  doorKind?: DoorSpec['kind'] | 'none';
  bodyFront?: number;
  roofColors?: [string, string];
  gableColor?: string;
}

interface HouseLayout {
  hx: number;
  hz: number;
  coreFront: number;
  floorY: number;
  maruY: number;
  wallTop: number;
  xs: number[];
  roof: RoofSpec;
}

function houseCore(ctx: Ctx, M: THREE.Matrix4, h: HouseSpec): HouseLayout {
  const S = ctx.std;
  const far = ctx.far;
  const inset = h.inset ?? 0.45;
  const insetX = h.insetX ?? inset;
  const hx = h.w / 2 - insetX;
  const hz = h.d / 2 - inset;
  const ver = h.veranda ?? 0;
  const coreFront = hz - ver;
  const floorY = h.plinth;
  const maruY = floorY + (h.maruH ?? 0);
  const ov = h.ov ?? (h.thatch ? 0.6 : 0.9);
  const ovS = h.ovSide ?? ov;
  const cap = h.cap ?? (h.thatch ? 0.22 : 0.42);
  const rs: RoofSpec = {
    type: h.roof,
    ex: hx + ovS,
    ez: hz + ov,
    y0: h.eave,
    y1: h.ridge - cap,
    cap,
    thatch: h.thatch,
    rope: h.rope,
    ropeSpacing: h.ropeSpacing,
    ropeColor: h.ropeColor,
    lift: h.lift,
    hipRun: h.hipRun,
    colorA: h.roofColors?.[0],
    colorB: h.roofColors?.[1],
    gableColor: h.gableColor,
  };
  const wallTop = roofWallTop(rs, hx, hz);
  if (rs.type === 'gable') rs.gableWall = { hx, hz, yTop: wallTop - 0.01, color: h.gableColor ?? h.wall };
  const pc = h.plinthColor ?? pal('stone', '#9a958b');

  // 기단
  S.boxUp(h.w, floorY + 1.2, h.d, mul(M, T(0, -1.2, 0)), { color: pc, noise: 0.07, shadeBottom: 0.35 });
  if (!far) S.boxUp(h.w + 0.04, 0.08, h.d + 0.04, mul(M, T(0, floorY - 0.08, 0)), { color: shade(pc, 1.08), noise: 0.05 });
  ctx.col(M, [0, (floorY - 1.2) / 2, 0], [h.w / 2, (floorY + 1.2) / 2, h.d / 2], null, 'floor');

  // 몸채 벽
  const depth = coreFront + hz;
  const czc = (coreFront - hz) / 2;
  const wallH = wallTop - floorY;
  S.boxUp(2 * hx, wallH, depth, mul(M, T(0, floorY, czc)), { color: h.wall, noise: h.wallNoise ?? 0.03, shadeBottom: 0.12, sides: true });
  // 멀리서는 단청 띠만 (처마 그늘에 묻히는 인방·하방은 뺌)
  if (!far || h.bandColor) S.boxUp(2 * hx + 0.08, 0.24, depth + 0.08, mul(M, T(0, wallTop - 0.26, czc)), { color: h.bandColor ?? h.frame, noise: 0.03, sides: true });
  if (h.band2 && !far) S.boxUp(2 * hx + 0.1, 0.12, depth + 0.1, mul(M, T(0, wallTop - 0.4, czc)), { color: h.band2, noise: 0.03 });
  if (!far) S.boxUp(2 * hx + 0.06, 0.22, depth + 0.06, mul(M, T(0, floorY, czc)), { color: h.frame, noise: 0.03 });
  if (h.midBand && !far) {
    const y = floorY + 1.05;
    S.boxUp(2 * hx + 0.06, 0.14, 0.06, mul(M, T(0, y, -hz)), { color: h.frame });
    for (const sx of [1, -1]) S.boxUp(0.06, 0.14, depth + 0.06, mul(M, T(sx * hx, y, czc)), { color: h.frame });
  }

  // 기둥
  const nb = h.bays ?? Math.max(1, Math.round((2 * hx) / (h.bay ?? 2.7)));
  const xs: number[] = [];
  for (let i = 0; i <= nb; i++) xs.push(-hx + (2 * hx * i) / nb);
  const nd = h.baysD ?? Math.max(1, Math.round((2 * hz) / (h.bay ?? 2.7)));
  const pr = h.pillarR ?? 0.14;
  const seg = h.pillarSeg ?? 6;
  for (const x of xs) {
    if (ver > 0.01) pillar(ctx, M, x, hz, floorY, wallTop, pr, h.pillar, seg);
    else wallPillar(ctx, M, x, hz, 0, floorY, wallTop, pr, h.pillar, seg);
    wallPillar(ctx, M, x, -hz, Math.PI, floorY, wallTop, pr, h.pillar, seg);
  }
  for (let j = 1; j < nd; j++) {
    const z = -hz + (2 * hz * j) / nd;
    for (const sx of [1, -1]) wallPillar(ctx, M, sx * hx, z, (sx * Math.PI) / 2, floorY, wallTop, pr, h.pillar, seg);
  }
  if (ver > 0.01) {
    if (!far || h.bandColor) S.boxUp(2 * hx + 0.2, 0.24, 0.22, mul(M, T(0, wallTop - 0.26, hz)), { color: h.bandColor ?? h.frame, noise: 0.03, sides: true });
    if (!far) for (const sx of [1, -1]) S.boxUp(0.2, 0.22, ver, mul(M, T(sx * hx, wallTop - 0.25, (hz + coreFront) / 2)), { color: h.frame, noise: 0.03 });
    if (maruY > floorY + 0.01) {
      const md = ver + 0.12;
      S.boxUp(2 * hx + 0.1, maruY - floorY, md, mul(M, T(0, floorY, coreFront + md / 2)), { color: shade(pal('wood', '#6b4a2b'), 1.18), noise: 0.04, shadeBottom: 0.3 });
      for (let k = 1; k < 4; k++) S.plane(2 * hx + 0.1, 0.02, mul(M, T(0, maruY + 0.002, coreFront + (md * k) / 4, -Math.PI / 2, 0, 0)), { color: shade(pal('wood', '#6b4a2b'), 0.85) });
      ctx.col(M, [0, (maruY + floorY) / 2, coreFront + md / 2], [hx + 0.05, (maruY - floorY) / 2, md / 2], null, 'floor');
      if (maruY - floorY > 0.15 && !far) S.boxUp(1.3, (maruY - floorY) * 0.55, 0.45, mul(M, T(0, floorY, hz + 0.32)), { color: shade(pc, 0.95), noise: 0.06 });
    }
  }

  roof(ctx, M, rs);

  if (!h.noSteps && floorY > 0.2) steps(ctx, M, 0, h.d / 2, h.stepsW ?? 1.8, floorY, pc);

  const bf = h.bodyFront ?? coreFront;
  ctx.col(M, [0, (h.eave - 0.1 - 1.2) / 2, (bf - hz) / 2], [hx, (h.eave - 0.1 + 1.2) / 2, (bf + hz) / 2], null, 'solid');
  if (h.doorKind !== 'none') ctx.door(M, 0, h.d / 2 + 0.6, 0, h.doorKind ?? 'house');

  return { hx, hz, coreFront, floorY, maruY, wallTop, xs, roof: rs };
}

function sideAndBackWindows(ctx: Ctx, M: THREE.Matrix4, L: HouseLayout, yb: number, w: number, h: number, perSide = 1): void {
  for (let i = 0; i < L.xs.length - 1; i++) {
    const xm = (L.xs[i] + L.xs[i + 1]) / 2;
    paperPanel(ctx, M, xm, yb, -L.hz, w, h, Math.PI);
  }
  const d = L.coreFront + L.hz;
  for (const sx of [1, -1]) {
    for (let k = 0; k < perSide; k++) {
      const z = -L.hz + (d * (k + 0.5)) / perSide;
      paperPanel(ctx, M, sx * L.hx, yb, z, w, h, (sx * Math.PI) / 2);
    }
  }
}

function plaqueIf(ctx: Ctx, M: THREE.Matrix4, p: AssetParams, y: number, z: number): void {
  if (typeof p.plaque === 'string' && p.plaque.length > 0) plaque(ctx, M, 0, y, z, p.plaque, !!p.plaqueVertical, 0.55);
}

// ───────────────────────── 양식별 ─────────────────────────

interface Dims {
  footprint: [number, number];
  eave: number;
  ridge: number;
}

function bGiwa(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(5, num(p.w, 10));
  const d = Math.max(4, num(p.d, 7));
  const eave = num(p.h, 2.8);
  const ridge = 5.0 + (eave - 2.8);
  const tint = 0.97 + ctx.rng.next() * 0.05;
  const L = houseCore(ctx, M, {
    w, d, plinth: 0.45, inset: 0.5, veranda: Math.min(1.0, d * 0.15), maruH: 0.35, ov: 0.9,
    eave, ridge, roof: 'hipgable', wall: shade(pal('plaster', '#e6dfcc'), tint), pillar: pal('wood', '#6b4a2b'),
    frame: pal('woodDark', '#4a321d'), midBand: true, bay: 2.6, doorKind: 'house',
  });
  const nb = L.xs.length - 1;
  const doorH = L.wallTop - L.maruY - 0.45;
  for (let i = 0; i < nb; i++) {
    const x0 = L.xs[i], bw = L.xs[i + 1] - x0;
    const n = i === Math.floor(nb / 2) ? 4 : 2;
    const lw = (bw - 0.3) / n;
    for (let k = 0; k < n; k++) paperPanel(ctx, M, x0 + 0.15 + lw * (k + 0.5), L.maruY + 0.05, L.coreFront, lw - 0.06, doorH);
  }
  sideAndBackWindows(ctx, M, L, L.floorY + 1.3, 0.8, 0.65);
  plaqueIf(ctx, M, p, L.wallTop - 0.7, L.hz + 0.16);
  return { footprint: [w, d], eave, ridge };
}

function bChoga(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(4, num(p.w, 8));
  const d = Math.max(3.5, num(p.d, 5.5));
  const eave = num(p.h, 2.1);
  const ridge = 3.4 + (eave - 2.1);
  const old = ctx.rng.next();
  const th = old > 0.6 ? pal('thatchOld', '#a68a52') : pal('thatch', '#c2a160');
  const L = houseCore(ctx, M, {
    w, d, plinth: 0.25, inset: 0.4, veranda: 0.7, maruH: 0.25, ov: 0.6, eave, ridge,
    roof: 'hip', thatch: true, rope: true, ropeSpacing: 1.3, roofColors: [th, shade(th, 0.93)],
    ropeColor: shade(th, 0.82), wall: shade(pal('mud', '#b89466'), 0.96 + ctx.rng.next() * 0.08),
    wallNoise: 0.07, pillar: shade(pal('wood', '#6b4a2b'), 1.1), frame: pal('wood', '#6b4a2b'), bay: 2.4, noSteps: true,
  });
  const nb = L.xs.length - 1;
  const doorH = Math.min(1.45, L.wallTop - L.maruY - 0.3);
  for (let i = 0; i < nb; i++) {
    const xm = (L.xs[i] + L.xs[i + 1]) / 2;
    if (i === 0 && nb > 1) plankPanel(ctx, M, xm, L.floorY + 0.05, L.coreFront, 0.85, Math.min(1.6, L.wallTop - L.floorY - 0.3));
    else paperPanel(ctx, M, xm, L.maruY + 0.05, L.coreFront, 0.75, doorH);
  }
  paperPanel(ctx, M, 0, L.floorY + 1.0, -L.hz, 0.6, 0.5, Math.PI);
  paperPanel(ctx, M, L.hx, L.floorY + 1.0, (L.coreFront - L.hz) / 2, 0.55, 0.5, Math.PI / 2);
  plaqueIf(ctx, M, p, L.wallTop - 0.45, L.hz + 0.14);
  return { footprint: [w, d], eave, ridge };
}

function bJejuChoga(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(4, num(p.w, 8));
  const d = Math.max(3.5, num(p.d, 5));
  const eave = num(p.h, 1.7);
  const ridge = 2.9 + (eave - 1.7);
  const th = pal('thatchOld', '#a68a52');
  const L = houseCore(ctx, M, {
    w, d, plinth: 0.2, inset: 0.45, veranda: 0, ov: 0.4, eave, ridge, cap: 0.2,
    roof: 'hip', thatch: true, rope: true, ropeSpacing: 0.55, roofColors: [th, shade(th, 0.95)],
    ropeColor: shade(th, 0.55), wall: '#4b4945', wallNoise: 0.16, pillar: pal('woodDark', '#4a321d'),
    frame: '#3b3936', plinthColor: '#57544f', bay: 2.4, noSteps: true,
  });
  // 정면 가운데 나무벽과 문
  const fw = Math.min(2.6, L.hx);
  const wh = L.wallTop - L.floorY - 0.2;
  plankPanel(ctx, M, 0, L.floorY + 0.2, L.coreFront + 0.01, fw, wh, 0, shade(pal('wood', '#6b4a2b'), 0.9));
  paperPanel(ctx, M, 0, L.floorY + 0.25, L.coreFront + 0.03, 0.8, Math.min(1.3, wh - 0.1));
  paperPanel(ctx, M, -L.hx * 0.6, L.floorY + 0.7, L.coreFront, 0.5, 0.45);
  plaqueIf(ctx, M, p, L.wallTop - 0.35, L.hz + 0.12);
  return { footprint: [w, d], eave, ridge };
}

function bGibang(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(7, num(p.w, 14));
  const d = Math.max(5, num(p.d, 9));
  const eave = num(p.h, 2.9);
  const ridge = 5.2 + (eave - 2.9);
  const red = '#8a3b2b';
  const L = houseCore(ctx, M, {
    w, d, plinth: 0.6, inset: 0.5, veranda: Math.min(1.3, d * 0.15), maruH: 0.5, ov: 1.0, eave, ridge,
    roof: 'hipgable', lift: 0.5, wall: pal('plaster', '#e6dfcc'), pillar: red, frame: '#3e2a1c',
    bandColor: pal('dancheongGreen', '#3d6b5a'), band2: pal('dancheongRed', '#9b3a2a'), midBand: true, bay: 2.6, stepsW: 2.0,
  });
  const nb = L.xs.length - 1;
  const doorH = L.wallTop - L.maruY - 0.5;
  for (let i = 0; i < nb; i++) {
    const x0 = L.xs[i], bw = L.xs[i + 1] - x0;
    const lw = (bw - 0.3) / 3;
    for (let k = 0; k < 3; k++) paperPanel(ctx, M, x0 + 0.15 + lw * (k + 0.5), L.maruY + 0.05, L.coreFront, lw - 0.06, doorH, 0, '#5a2f22');
  }
  sideAndBackWindows(ctx, M, L, L.floorY + 1.3, 0.9, 0.7, 2);
  // 난간 (계단 자리 비움)
  const S = ctx.std;
  const ry = L.maruY;
  const zr = L.hz + 0.02;
  const gap = 1.1;
  const span = L.hx - gap;
  for (const sx of [1, -1]) {
    const xc = sx * (gap + span / 2);
    S.boxUp(span, 0.07, 0.08, mul(M, T(xc, ry + 0.55, zr)), { color: red });
    S.boxUp(span, 0.06, 0.06, mul(M, T(xc, ry + 0.12, zr)), { color: red });
    const nbal = Math.max(2, Math.round(span / 0.9));
    for (let k = 0; k <= nbal; k++) S.boxUp(0.05, 0.43, 0.05, mul(M, T(sx * (gap + (span * k) / nbal), ry + 0.12, zr)), { color: shade(red, 0.85) });
  }
  // 청사초롱 두 개
  for (const sx of [1, -1]) chorong(ctx, M, sx * 1.3, L.wallTop - 0.27, L.hz);
  plaqueIf(ctx, M, p, L.wallTop - 0.75, L.hz + 0.16);
  return { footprint: [w, d], eave, ridge };
}

function bGwana(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(10, num(p.w, 18));
  const d = Math.max(6, num(p.d, 10));
  const eave = num(p.h, 3.8);
  const ridge = 6.8 + (eave - 3.8);
  const inset = 0.6;
  const L = houseCore(ctx, M, {
    w, d, plinth: 0.9, inset, veranda: (2 * (d / 2 - inset)) / 3, maruH: 0, ov: 1.3, eave, ridge, cap: 0.5,
    roof: 'hipgable', lift: 0.55, wall: pal('plaster', '#e6dfcc'), pillar: pal('dancheongRed', '#9b3a2a'),
    frame: '#5a2a1e', bandColor: pal('dancheongGreen', '#3d6b5a'), band2: pal('dancheongRed', '#9b3a2a'),
    bays: 5, baysD: 3, pillarR: 0.22, pillarSeg: 8, stepsW: 3.2, plinthColor: pal('granite', '#b3ada2'),
  });
  const S = ctx.std;
  // 처마 밑 단청 띠 (앞 퇴칸)
  S.boxUp(2 * L.hx + 0.3, 0.3, 0.26, mul(M, T(0, L.wallTop - 0.56, L.hz)), { color: pal('dancheongGreen', '#3d6b5a') });
  S.boxUp(2 * L.hx + 0.32, 0.06, 0.28, mul(M, T(0, L.wallTop - 0.62, L.hz)), { color: pal('dancheongRed', '#9b3a2a') });
  const doorH = L.wallTop - L.floorY - 1.0;
  for (let i = 0; i < 5; i++) {
    const x0 = L.xs[i], bw = L.xs[i + 1] - x0;
    const lw = (bw - 0.3) / 3;
    for (let k = 0; k < 3; k++) paperPanel(ctx, M, x0 + 0.15 + lw * (k + 0.5), L.floorY + 0.3, L.coreFront, lw - 0.06, doorH, 0, '#5a2a1e');
  }
  sideAndBackWindows(ctx, M, L, L.floorY + 1.2, 1.0, 0.8, 2);
  // 계단 양옆 등주 두 개
  const zl = d / 2 + 0.5;
  for (const sx of [1, -1]) {
    const x = sx * 2.4;
    S.boxUp(0.14, 2.15, 0.14, mul(M, T(x, 0, zl)), { color: pal('woodDark', '#4a321d'), shadeBottom: 0.2 });
    S.boxUp(0.36, 0.3, 0.36, mul(M, T(x, -0.1, zl)), { color: pal('stone', '#9a958b') });
    beam(S, M, [x, 2.08, zl], [x, 2.08, zl + 0.42], 0.06, 0.06, pal('woodDark', '#4a321d'));
    chorong(ctx, M, x, 2.05, zl + 0.38);
    ctx.col(M, [x, 1.07, zl], [0.18, 1.07, 0.18], null, 'solid');
  }
  plaqueIf(ctx, M, p, L.wallTop - 1.05, L.hz + 0.2);
  return { footprint: [w, d], eave, ridge };
}

/** 궁궐 정전(인정전): 두 단 월대 위 중층 전각 */
function bPalaceHall(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(16, num(p.w, 28));
  const d = Math.max(10, num(p.d, 15));
  const S = ctx.std;
  const stone = pal('granite', '#bdb7aa');
  const t1 = 1.1, t2 = 1.0;
  const W1 = w + 14, D1 = d + 16, W2 = w + 6, D2 = d + 8;
  // 하월대·상월대
  S.boxUp(W1, t1 + 1.2, D1, mul(M, T(0, -1.2, 0)), { color: stone, noise: 0.05, shadeBottom: 0.35 });
  ctx.col(M, [0, (t1 - 1.2) / 2, 0], [W1 / 2, (t1 + 1.2) / 2, D1 / 2], null, 'floor');
  S.boxUp(W2, t2, D2, mul(M, T(0, t1, -1)), { color: shade(stone, 1.04), noise: 0.05 });
  ctx.col(M, [0, t1 + t2 / 2, -1], [W2 / 2, t2 / 2, D2 / 2], null, 'floor');
  // 난간 돌기둥 (상월대 가장자리)
  for (let x = -W2 / 2 + 0.4; x <= W2 / 2 - 0.3; x += 2.2) {
    if (Math.abs(x) < 3) continue;
    S.boxUp(0.22, 0.75, 0.22, mul(M, T(x, t1 + t2, -1 + D2 / 2 - 0.2)), { color: shade(stone, 0.95) });
  }
  steps(ctx, M, 0, D1 / 2, 5, t1, stone);
  steps(ctx, mul(M, T(0, t1, 0)), 0, -1 + D2 / 2, 4.2, t2, stone);
  // 아래층
  const M2 = mul(M, T(0, t1 + t2, -3));
  const L = houseCore(ctx, M2, {
    w, d, plinth: 0.7, inset: 1.0, veranda: 1.6, maruH: 0, ov: 1.8, eave: 4.8, ridge: 7.2, cap: 0.4,
    roof: 'hip', lift: 0.8, wall: pal('plaster', '#e6dfcc'), pillar: pal('dancheongRed', '#9b3a2a'),
    frame: '#5a2a1e', bandColor: pal('dancheongGreen', '#3d6b5a'), band2: pal('dancheongRed', '#9b3a2a'),
    bays: 5, baysD: 4, pillarR: 0.34, pillarSeg: 10, stepsW: 4, plinthColor: stone, doorKind: 'none',
  });
  const doorH = L.wallTop - L.floorY - 1.2;
  for (let i = 0; i < 5; i++) {
    const x0 = L.xs[i], bw = L.xs[i + 1] - x0;
    const lw = (bw - 0.3) / 4;
    for (let k = 0; k < 4; k++) paperPanel(ctx, M2, x0 + 0.15 + lw * (k + 0.5), L.floorY + 0.3, L.coreFront, lw - 0.06, doorH, 0, '#5a2a1e');
  }
  // 위층 (중층 지붕)
  const M3 = mul(M, T(0, t1 + t2 + 5.4, -3));
  const U = houseCore(ctx, M3, {
    w: w * 0.72, d: d * 0.58, plinth: 0, noSteps: true, inset: 0.4, veranda: 0, maruH: 0, ov: 1.9, eave: 3.4, ridge: 6.6, cap: 0.55,
    roof: 'hipgable', lift: 0.9, wall: pal('dancheongGreen', '#3d6b5a'), pillar: pal('dancheongRed', '#9b3a2a'),
    frame: '#5a2a1e', bandColor: pal('dancheongGreen', '#3d6b5a'), band2: pal('dancheongRed', '#9b3a2a'),
    bays: 5, baysD: 2, pillarR: 0.28, pillarSeg: 8, doorKind: 'none',
  });
  plaqueIf(ctx, M3, p, U.wallTop - 1.1, U.hz + 0.25);
  return { footprint: [W1, D1], eave: t1 + t2 + 4.8, ridge: t1 + t2 + 5.4 + 6.6 };
}

/** 종묘 정전: 낮고 길게 이어진 맞배 전각과 넓은 월대 */
function bShrineHall(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(30, num(p.w, 70));
  const d = Math.max(8, num(p.d, 11));
  const S = ctx.std;
  const stone = pal('granite', '#a9a397');
  const t = 1.2, D1 = d + 22;
  S.boxUp(w + 6, t + 1.2, D1, mul(M, T(0, -1.2, 0)), { color: stone, noise: 0.06, shadeBottom: 0.35 });
  ctx.col(M, [0, (t - 1.2) / 2, 0], [(w + 6) / 2, (t + 1.2) / 2, D1 / 2], null, 'floor');
  for (const x of [-w / 4, 0, w / 4]) steps(ctx, M, x, D1 / 2, 3.2, t, stone);
  // 신로(가운데 길)
  S.boxUp(2.4, 0.08, D1 / 2 - d / 2, mul(M, T(0, t, D1 / 4 + d / 4 - 5)), { color: shade(stone, 0.86) });
  const bays = Math.max(7, Math.round(w / 3.6));
  const M2 = mul(M, T(0, t, -D1 / 2 + d / 2 + 2));
  const L = houseCore(ctx, M2, {
    w, d, plinth: 0.5, inset: 1.4, veranda: 1.4, maruH: 0, ov: 1.4, eave: 4.0, ridge: 6.8, cap: 0.4,
    roof: 'gable', lift: 0.25, wall: '#6d2a1f', pillar: '#7a2a1e',
    frame: '#3e1c14', bandColor: pal('dancheongGreen', '#3d6b5a'), band2: '#7a2a1e',
    bays, baysD: 3, pillarR: 0.3, pillarSeg: 8, noSteps: true, plinthColor: stone, doorKind: 'none',
  });
  // 칸마다 붉은 판문
  for (let i = 0; i < bays; i++) {
    const x0 = L.xs[i], bw = L.xs[i + 1] - x0;
    S.boxUp(bw - 0.5, L.wallTop - L.floorY - 0.9, 0.08, mul(M2, T(x0 + bw / 2, L.floorY + 0.2, L.coreFront + 0.05)), { color: '#5e1f16', noise: 0.05 });
  }
  plaqueIf(ctx, M2, p, L.wallTop - 0.9, L.hz + 0.2);
  return { footprint: [w + 6, D1], eave: t + 4, ridge: t + 6.8 };
}

function bOksa(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(5, num(p.w, 10));
  const d = Math.max(4, num(p.d, 6));
  const eave = num(p.h, 2.6);
  const ridge = 4.3 + (eave - 2.6);
  const plank = '#4a3526';
  const dark = '#3a2818';
  const inset = 0.4;
  const hz0 = d / 2 - inset;
  const L = houseCore(ctx, M, {
    w, d, plinth: 0.3, inset, veranda: 1.3, maruH: 0, ov: 0.8, ovSide: 0.6, eave, ridge,
    roof: 'gable', wall: plank, wallNoise: 0.06, pillar: dark, frame: '#2e2016', bay: 2.3,
    bodyFront: hz0 + 0.06, gableColor: plank, pillarR: 0.17, noSteps: true,
  });
  const S = ctx.std;
  const yb = L.floorY, yt = L.wallTop - 0.26;
  // 감방 안쪽 어둠
  S.plane(2 * L.hx, L.wallTop - yb, mul(M, T(0, yb + (L.wallTop - yb) / 2, L.coreFront + 0.01)), { color: '#1c140e', noise: 0.02 });
  // 옆 막이벽
  for (const sx of [1, -1]) S.boxUp(0.2, L.wallTop - yb, L.hz - L.coreFront, mul(M, T(sx * L.hx, yb, (L.hz + L.coreFront) / 2)), { color: plank, noise: 0.06 });
  // 굵은 살창
  for (let x = -L.hx + 0.2; x <= L.hx - 0.19; x += 0.2) {
    S.cylinder(0.045, 0.045, yt - yb, 4, mul(M, T(x, yb + (yt - yb) / 2, L.hz)), { color: dark, noise: 0.05 }, true);
  }
  for (const y of [yb + 0.3, yt - 0.5]) S.boxUp(2 * L.hx, 0.12, 0.14, mul(M, T(0, y, L.hz)), { color: '#2e2016' });
  // 옥문 (가운데)
  for (const sx of [1, -1]) S.boxUp(0.16, yt - yb, 0.18, mul(M, T(sx * 0.55, yb, L.hz)), { color: '#2a1c12' });
  ctx.metal.box(0.14, 0.2, 0.08, mul(M, T(0.45, yb + 1.1, L.hz + 0.1)), { color: '#3a3a38' });
  // 바깥벽 널 줄눈
  for (let x = -L.hx + 0.35; x < L.hx; x += 0.35) S.plane(0.025, L.wallTop - yb, mul(M, T(x, yb + (L.wallTop - yb) / 2, -L.hz - 0.01, 0, Math.PI, 0)), { color: '#2e2016' });
  steps(ctx, M, 0, d / 2, 1.4, 0.3, pal('stone', '#9a958b'));
  plaqueIf(ctx, M, p, L.wallTop - 0.6, L.hz + 0.16);
  return { footprint: [w, d], eave, ridge };
}

function bWarehouse(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(5, num(p.w, 12));
  const d = Math.max(4, num(p.d, 8));
  const eave = num(p.h, 2.9);
  const ridge = 4.9 + (eave - 2.9);
  const plank = shade('#7a5a3a', 0.95 + ctx.rng.next() * 0.1);
  const L = houseCore(ctx, M, {
    w, d, plinth: 0.3, inset: 0.4, veranda: 0, ov: 0.8, ovSide: 0.6, eave, ridge, roof: 'gable',
    wall: plank, wallNoise: 0.06, pillar: pal('woodDark', '#4a321d'), frame: pal('woodDark', '#4a321d'),
    bay: 2.8, gableColor: shade(plank, 0.92), noSteps: true,
  });
  const S = ctx.std;
  const yb = L.floorY;
  const hgt = L.wallTop - yb;
  const bat = shade(plank, 0.62);
  // 널판 덧댐 줄
  for (let x = -L.hx + 0.4; x < L.hx - 0.2; x += 0.8) {
    if (Math.abs(x) > 1.35) S.plane(0.06, hgt, mul(M, T(x, yb + hgt / 2, L.coreFront + 0.02)), { color: bat });
    S.plane(0.06, hgt, mul(M, T(x, yb + hgt / 2, -L.hz - 0.02, 0, Math.PI, 0)), { color: bat });
  }
  for (let z = -L.hz + 0.4; z < L.coreFront - 0.2; z += 0.8) {
    for (const sx of [1, -1]) S.plane(0.06, hgt, mul(M, T(sx * (L.hx + 0.02), yb + hgt / 2, z, 0, (sx * Math.PI) / 2, 0)), { color: bat });
  }
  // 큰 두짝 판문
  const dh = Math.min(2.4, hgt - 0.35);
  for (const sx of [1, -1]) {
    plankPanel(ctx, M, sx * 0.63, yb + 0.05, L.coreFront + 0.01, 1.2, dh, 0, shade(plank, 0.8));
    for (const fy of [0.3, 0.5, 0.8]) S.plane(1.18, 0.06, mul(M, T(sx * 0.63, yb + dh * fy, L.coreFront + 0.06)), { color: '#2f2f2d' });
    ctx.metal.box(0.08, 0.14, 0.05, mul(M, T(sx * 0.12, yb + dh * 0.5, L.coreFront + 0.08)), { color: '#3a3a38' });
  }
  steps(ctx, M, 0, d / 2, 2.6, 0.3, pal('stone', '#9a958b'));
  plaqueIf(ctx, M, p, L.wallTop - 0.4, L.coreFront + 0.12);
  return { footprint: [w, d], eave, ridge };
}

function bHaengnang(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(4, num(p.w, 16));
  const d = Math.max(4.5, num(p.d, 7));
  const eave = num(p.h, 2.75);
  const ridge = 4.3 + (eave - 2.75);
  const S = ctx.std;
  const rng = ctx.rng;
  const plinth = 0.35;
  const pc = pal('stone', '#9a958b');
  const plaster = shade(pal('plaster', '#e6dfcc'), 0.97 + rng.next() * 0.04);
  const wood = pal('wood', '#6b4a2b');
  const woodDark = pal('woodDark', '#4a321d');

  // 기단과 앞 디딤돌 띠
  S.boxUp(w, plinth + 1.2, d, mul(M, T(0, -1.2, 0)), { color: pc, noise: 0.07, shadeBottom: 0.35 });
  ctx.col(M, [0, (plinth - 1.2) / 2, 0], [w / 2, (plinth + 1.2) / 2, d / 2], null, 'floor');
  S.boxUp(w, 0.47, 0.38, mul(M, T(0, -0.3, d / 2 + 0.19)), { color: shade(pc, 1.05), noise: 0.06, shadeBottom: 0.2 });
  ctx.col(M, [0, (0.17 - 0.3) / 2, d / 2 + 0.19], [w / 2, 0.235, 0.19], null, 'floor');

  const hx = w / 2 - 0.3;
  const hz = d / 2 - 0.4;
  const rs: RoofSpec = { type: 'gable', ex: w / 2, ez: hz + 0.8, y0: eave, y1: ridge - 0.4, cap: 0.4, lift: 0.22 };
  const f = roofFns(rs);
  const wallTop = roofWallTop(rs, hx, hz);
  rs.gableWall = { hx, hz, yTop: wallTop - 0.01, color: plaster };
  const shopD = 1.6;
  const zc = hz - shopD;
  const loftY = Math.min(2.2, wallTop - 0.45);

  // 뒷채 벽
  S.boxUp(2 * hx, wallTop - plinth, zc + hz, mul(M, T(0, plinth, (zc - hz) / 2)), { color: plaster, noise: 0.03, shadeBottom: 0.1 });
  S.plane(2 * hx, wallTop - plinth, mul(M, T(0, plinth + (wallTop - plinth) / 2, zc + 0.01)), { color: '#3a2a1d', noise: 0.03 });
  S.boxUp(2 * hx + 0.06, 0.22, zc + hz + 0.06, mul(M, T(0, plinth, (zc - hz) / 2)), { color: woodDark });
  S.boxUp(2 * hx + 0.08, 0.24, d - 0.8 + 0.08, mul(M, T(0, wallTop - 0.26, 0)), { color: woodDark });
  for (const sx of [1, -1]) S.boxUp(0.3, wallTop - plinth, shopD, mul(M, T(sx * (hx - 0.15), plinth, (zc + hz) / 2)), { color: plaster });

  const nb = Math.max(1, Math.round((2 * hx) / 3.2));
  const xs: number[] = [];
  for (let i = 0; i <= nb; i++) xs.push(-hx + (2 * hx * i) / nb);
  for (let i = 1; i < nb; i++) S.boxUp(0.14, wallTop - plinth, shopD, mul(M, T(xs[i], plinth, (zc + hz) / 2)), { color: plaster });
  for (const x of xs) {
    pillar(ctx, M, x, hz, plinth, wallTop, 0.14, wood);
    pillar(ctx, M, x, -hz, plinth, wallTop, 0.14, wood);
  }
  // 다락 벽 띠와 인방
  S.boxUp(2 * hx, wallTop - 0.26 - loftY, 0.14, mul(M, T(0, loftY, hz - 0.02)), { color: plaster });
  S.boxUp(2 * hx + 0.1, 0.1, 0.2, mul(M, T(0, loftY - 0.08, hz)), { color: woodDark });

  const clothCols = [pal('indigo', '#25405c'), '#8b2f2f', '#d9cfb0', pal('dancheongGreen', '#3d6b5a'), '#c9a227', '#6d4c7d'];
  const shutA = 12 * DEG;
  const shutL = 0.72;
  for (let i = 0; i < nb; i++) {
    const xm = (xs[i] + xs[i + 1]) / 2;
    const bw = xs[i + 1] - xs[i];
    // 가게 마루
    S.boxUp(bw - 0.16, 0.45, shopD - 0.05, mul(M, T(xm, plinth, zc + (shopD - 0.05) / 2)), { color: shade(wood, 1.15), noise: 0.04, shadeBottom: 0.3 });
    // 다락 창
    paperPanel(ctx, M, xm, loftY + 0.08, hz + 0.05, Math.min(1.0, bw * 0.35), Math.max(0.2, wallTop - 0.4 - loftY - 0.1));
    // 들어 올린 덧문
    const tipY = loftY - 0.04 + Math.sin(shutA) * shutL;
    const tipZ = hz + 0.06 + Math.cos(shutA) * shutL;
    S.box(bw - 0.3, 0.05, shutL, mul(M, T(xm, loftY - 0.04 + Math.sin(shutA) * shutL / 2, hz + 0.06 + Math.cos(shutA) * shutL / 2, -shutA, 0, 0)), { color: shade(wood, 0.9), noise: 0.05 });
    {
      const yU = f.yAt(1 - tipZ / rs.ez, xm, tipZ) - f.th - 0.02;
      beam(S, M, [xm, tipY, tipZ - 0.02], [xm, yU, tipZ - 0.05], 0.025, 0.025, '#3a2c1c');
    }
    // 물건
    const kind = rng.int(0, 3);
    const top = plinth + 0.45;
    if (kind === 0) {
      const n = rng.int(3, 5);
      for (let k = 0; k < n; k++) {
        const layer = k < 3 ? 0 : 1;
        const zz = zc + 0.45 + (k % 3) * 0.24 + layer * 0.12;
        S.cylinder(0.11, 0.11, Math.min(0.8, bw - 0.6), 6, mul(M, T(xm + (rng.next() - 0.5) * 0.3, top + 0.11 + layer * 0.21, zz, 0, 0, Math.PI / 2)), { color: rng.pick(clothCols), noise: 0.03 });
      }
    } else if (kind === 1) {
      const n = rng.int(2, 4);
      for (let k = 0; k < n; k++) {
        const hh = 0.35 + rng.next() * 0.3;
        S.add(jarGeo(hh, hh * 0.45, 7, true), mul(M, T(xm - bw / 2 + 0.5 + ((bw - 1.0) * k) / Math.max(1, n - 1), top, zc + 0.6 + rng.next() * 0.5)), { color: shade('#5a3a22', 0.9 + rng.next() * 0.25), noise: 0.04 });
      }
    } else if (kind === 2) {
      for (let k = 0; k < 3; k++) S.cylinder(0.24, 0.17, 0.2, 7, mul(M, T(xm - 0.6 + k * 0.6, top + 0.1, zc + 0.8)), { color: shade(pal('thatch', '#c2a160'), 0.9), noise: 0.05 });
      S.boxUp(0.5, 0.06, 0.3, mul(M, T(xm, top, zc + 1.25)), { color: '#7d8a52' });
    }
    ctx.door(M, xm, d / 2 + 0.6, 0, 'shop');
  }

  roof(ctx, M, rs);

  // 충돌체
  const zf = rs.ez - 1.2;
  const yTop = eave - 0.1;
  ctx.col(M, [0, (yTop - 1.2) / 2, (zf - hz) / 2], [hx, (yTop + 1.2) / 2, (zf + hz) / 2], null, 'solid');
  if (hz + 0.06 > zf && yTop > loftY - 0.1) {
    ctx.col(M, [0, (loftY - 0.1 + yTop) / 2, (zf + hz + 0.06) / 2], [hx, (yTop - loftY + 0.1) / 2, (hz + 0.06 - zf) / 2], null, 'solid');
  }
  if (hz > zf) ctx.col(M, [0, plinth + 0.225, (zf + hz - 0.05) / 2], [hx, 0.225, (hz - 0.05 - zf) / 2], null, 'floor');
  for (const x of xs) pillarCol(ctx, M, x, hz, 0, wallTop, 0.15);
  if (typeof p.plaque === 'string' && p.plaque) plaque(ctx, M, xs.length > 2 ? (xs[0] + xs[1]) / 2 : 0, wallTop - 0.55, hz + 0.16, p.plaque, false, 0.45);
  return { footprint: [w, d], eave, ridge };
}

function bJumak(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(8, num(p.w, 12));
  const d = Math.max(6, num(p.d, 9));
  const eave = num(p.h, 2.1);
  const dE = eave - 2.1;
  const S = ctx.std;
  const mainD = Math.max(3.4, d * 0.43);
  const wingW = Math.max(3.2, w * 0.32);
  const mud = pal('mud', '#b89466');
  const wood = pal('wood', '#6b4a2b');
  const th = pal('thatch', '#c2a160');
  const roofCols: [string, string] = [th, shade(th, 0.93)];

  // 안채 (뒤, X 방향)
  const Mm = mul(M, T(0, 0, -d / 2 + mainD / 2));
  const Lm = houseCore(ctx, Mm, {
    w, d: mainD, plinth: 0.25, inset: 0.4, veranda: 0.8, maruH: 0.25, ov: 0.6, eave, ridge: 3.5 + dE,
    roof: 'hip', thatch: true, rope: true, ropeSpacing: 1.3, ropeColor: shade(th, 0.82), roofColors: roofCols,
    wall: mud, wallNoise: 0.07, pillar: shade(wood, 1.1), frame: wood, bay: 2.4, noSteps: true, doorKind: 'shop',
  });
  const wingEdgeX = -w / 2 + wingW;
  for (let i = 0; i < Lm.xs.length - 1; i++) {
    const xm = (Lm.xs[i] + Lm.xs[i + 1]) / 2;
    if (xm < wingEdgeX + 0.3) continue;
    for (const k of [-1, 1]) paperPanel(ctx, Mm, xm + k * 0.42, Lm.maruY + 0.05, Lm.coreFront, 0.72, Math.min(1.45, Lm.wallTop - Lm.maruY - 0.3));
  }
  paperPanel(ctx, Mm, 0, Lm.floorY + 1.0, -Lm.hz, 0.6, 0.5, Math.PI);

  // 날개채 (왼쪽, Z 방향, 마당 쪽 +X 를 봄)
  const wingLen = d - mainD;
  const wcx = -w / 2 + wingW / 2;
  const wcz = -d / 2 + mainD + wingLen / 2;
  const Mw = mul(M, T(wcx, 0, wcz, 0, Math.PI / 2, 0));
  const Lw = houseCore(ctx, Mw, {
    w: wingLen, d: wingW, plinth: 0.25, inset: 0.4, veranda: 0, ov: 0.6, eave, ridge: 3.25 + dE,
    roof: 'hip', thatch: true, rope: true, ropeSpacing: 1.3, ropeColor: shade(th, 0.82), roofColors: roofCols,
    wall: mud, wallNoise: 0.07, pillar: shade(wood, 1.1), frame: wood, bay: 2.4, noSteps: true, doorKind: 'house',
  });
  paperPanel(ctx, Mw, -wingLen * 0.18, Lw.floorY + 0.1, Lw.coreFront, 0.75, Math.min(1.45, Lw.wallTop - Lw.floorY - 0.35));
  plankPanel(ctx, Mw, wingLen * 0.22, Lw.floorY + 0.05, Lw.coreFront, 0.85, Math.min(1.6, Lw.wallTop - Lw.floorY - 0.25));

  // 부엌 아궁이와 가마솥 (날개채 처마 밑, 마당 쪽)
  const sx = wingEdgeX - 0.05;
  const sz = wcz;
  S.boxUp(0.7, 0.75, 1.3, mul(M, T(sx, 0, sz)), { color: shade(mud, 0.92), noise: 0.08, shadeBottom: 0.3 });
  S.plane(0.42, 0.3, mul(M, T(sx + 0.352, 0.22, sz, 0, Math.PI / 2, 0)), { color: '#1a120c' });
  ctx.metal.sphere(0.36, 8, 4, mul(M, T(sx, 0.76, sz, 0, 0, 0, 1, 0.55, 1)), { color: '#2c2b29', noise: 0.03 });
  S.cylinder(0.34, 0.34, 0.05, 8, mul(M, T(sx, 0.97, sz)), { color: shade(wood, 1.1) });
  S.box(0.12, 0.06, 0.04, mul(M, T(sx, 1.02, sz)), { color: shade(wood, 0.7) });
  ctx.col(M, [sx, 0.4, sz], [0.36, 0.4, 0.66], null, 'solid');
  for (let k = 0; k < 4; k++) S.cylinder(0.06, 0.06, 0.9, 5, mul(M, T(sx + 0.05, 0.08 + (k % 2) * 0.11, sz + 0.85 + k * 0.03, Math.PI / 2, 0.2 * k, 0)), { color: shade(wood, 0.95) });

  // 평상
  const px = w / 2 - 2.0, pz = d / 2 - 2.3;
  S.boxUp(2.0, 0.08, 1.4, mul(M, T(px, 0.4, pz)), { color: shade(wood, 1.2), noise: 0.04 });
  for (const a of [-1, 1]) for (const b of [-1, 1]) S.boxUp(0.08, 0.4, 0.08, mul(M, T(px + a * 0.9, 0, pz + b * 0.6)), { color: wood });
  ctx.col(M, [px, 0.24, pz], [1.0, 0.24, 0.7], null, 'floor');

  // 주막 초롱 (안채 앞 처마 밑)
  const fm = roofFns(Lm.roof);
  const lz = Lm.hz + 0.25;
  const lx = Math.max(wingEdgeX + 1.2, 1.5);
  const yU = fm.yAt(1 - lz / Lm.roof.ez, lx, lz) - fm.th - 0.02;
  chorong(ctx, Mm, lx, Math.min(yU, 2.0), lz, { body: '#f0d39a', cap: '#3a2c1c' });

  // 주 깃발
  jumakBanner(ctx, M, w / 2 - 0.5, d / 2 - 0.5, 5.4);
  plaqueIf(ctx, Mm, p, Lm.wallTop - 0.45, Lm.hz + 0.14);
  return { footprint: [w, d], eave, ridge: 3.5 + dE };
}

function bSamun(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(8, num(p.w, 12));
  const d = Math.max(3, num(p.d, 4));
  const eave = num(p.h, 3.3);
  const ridge = eave + 2.0;
  const S = ctx.std;
  const plinth = 0.15;
  const pc = pal('stone', '#9a958b');
  const plaster = pal('plaster', '#e6dfcc');
  const red = pal('dancheongRed', '#9b3a2a');
  const wood = pal('woodDark', '#4a321d');
  S.boxUp(w, plinth + 1.2, d, mul(M, T(0, -1.2, 0)), { color: pc, noise: 0.07, shadeBottom: 0.35 });
  ctx.col(M, [0, (plinth - 1.2) / 2, 0], [w / 2, (plinth + 1.2) / 2, d / 2], null, 'floor');

  const hx = w / 2 - 0.4;
  const hz = d / 2 - 0.4;
  const rs: RoofSpec = { type: 'gable', ex: hx + 0.6, ez: hz + 0.6, y0: eave, y1: ridge - 0.42, cap: 0.42, lift: 0.3 };
  const f = roofFns(rs);
  const wallTop = roofWallTop(rs, hx, hz);
  rs.gableWall = { hx, hz, yTop: wallTop - 0.01, color: plaster };
  const cTop = f.yAt(1 - 0.16 / rs.ez, 0, 0.16) - f.th - 0.03;
  const cw = Math.min(1.3, hx * 0.25);
  const openC = Math.min(eave, cTop - 0.3);
  const openS = plinth + 2.4;
  const sxc = (cw + hx) / 2;
  const sw = Math.max(0.6, Math.min(1.0, (hx - cw) / 2 - 0.35));
  const wt = 0.3;

  const wallPiece = (x0: number, x1: number, yb: number, yt: number): void => {
    if (x1 - x0 < 0.01 || yt - yb < 0.01) return;
    S.boxUp(x1 - x0, yt - yb, wt, mul(M, T((x0 + x1) / 2, yb, 0)), { color: plaster, noise: 0.03 });
    const cb = yb <= plinth + 0.01 ? -1.2 : yb;
    ctx.col(M, [(x0 + x1) / 2, (cb + yt) / 2, 0], [(x1 - x0) / 2, (yt - cb) / 2, wt / 2], null, 'solid');
  };
  for (const s of [1, -1]) {
    const a0 = cw, a1 = sxc - sw, b0 = sxc + sw, b1 = hx;
    const mx = (u: number, v: number): [number, number] => (s > 0 ? [u, v] : [-v, -u]);
    let q = mx(a0, a1);
    wallPiece(q[0], q[1], plinth, cTop);
    q = mx(b0, b1);
    wallPiece(q[0], q[1], plinth, cTop);
    q = mx(a1, b0);
    wallPiece(q[0], q[1], openS, cTop);
    // 문틀
    for (const xe of [s * a0, s * a1, s * b0]) S.boxUp(0.14, (xe === s * a0 ? openC : openS) - plinth, wt + 0.06, mul(M, T(xe, plinth, 0)), { color: wood });
    S.boxUp(2 * sw, 0.14, wt + 0.06, mul(M, T(s * sxc, openS - 0.14, 0)), { color: wood });
    // 열린 문짝 (안쪽 -Z 로 젖힘)
    S.boxUp(0.08, openS - plinth - 0.06, sw - 0.04, mul(M, T(s * (sxc + sw - 0.1), plinth + 0.03, -wt / 2 - (sw - 0.04) / 2)), { color: red, noise: 0.04 });
    S.boxUp(0.08, openS - plinth - 0.06, sw - 0.04, mul(M, T(s * (sxc - sw + 0.1), plinth + 0.03, -wt / 2 - (sw - 0.04) / 2)), { color: red, noise: 0.04 });
    S.boxUp(0.08, openC - plinth - 0.06, cw - 0.04, mul(M, T(s * (cw - 0.1), plinth + 0.03, -wt / 2 - (cw - 0.04) / 2)), { color: red, noise: 0.04 });
  }
  wallPiece(-cw, cw, openC, cTop);
  S.boxUp(2 * cw + 0.14, 0.16, wt + 0.06, mul(M, T(0, openC - 0.16, 0)), { color: wood });

  // 양 끝 박공벽
  for (const s of [1, -1]) {
    S.boxUp(0.3, wallTop - plinth, 2 * hz, mul(M, T(s * hx, plinth, 0)), { color: plaster, noise: 0.03 });
    ctx.col(M, [s * hx, (wallTop - 1.2) / 2, 0], [0.15, (wallTop + 1.2) / 2, hz], null, 'solid');
  }
  // 기둥 (앞·뒤 줄)
  const px = [cw, sxc - sw, sxc + sw, hx];
  for (const s of [1, -1]) {
    for (const x of px) {
      for (const sz of [1, -1]) {
        pillar(ctx, M, s * x, sz * hz, plinth, wallTop, 0.15, red);
        if (x !== hx) pillarCol(ctx, M, s * x, sz * hz, 0, wallTop, 0.15);
      }
      S.boxUp(0.18, 0.22, 2 * hz, mul(M, T(s * x, wallTop - 0.24, 0)), { color: wood });
    }
  }
  for (const sz of [1, -1]) {
    S.boxUp(2 * hx + 0.2, 0.24, 0.22, mul(M, T(0, wallTop - 0.26, sz * hz)), { color: pal('dancheongGreen', '#3d6b5a') });
    S.boxUp(2 * hx + 0.22, 0.07, 0.24, mul(M, T(0, wallTop - 0.33, sz * hz)), { color: red });
  }

  roof(ctx, M, rs);

  if (typeof p.plaque === 'string' && p.plaque) plaque(ctx, M, 0, wallTop - 0.33 - 0.36, hz + 0.16, p.plaque, false, 0.55);
  for (const s of [1, -1]) chorong(ctx, M, s * (cw + 0.55), wallTop - 0.33, hz + 0.02);
  ctx.door(M, 0, d / 2 + 0.6, 0, 'gate');
  return { footprint: [w, d], eave, ridge };
}

function bDaemun(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(6, num(p.w, 9));
  const d = Math.max(3, num(p.d, 4));
  const S = ctx.std;
  const plinth = 0.15;
  const pc = pal('stone', '#9a958b');
  const plaster = pal('plaster', '#e6dfcc');
  const wood = pal('wood', '#6b4a2b');
  const woodDark = pal('woodDark', '#4a321d');
  S.boxUp(w, plinth + 1.2, d, mul(M, T(0, -1.2, 0)), { color: pc, noise: 0.07, shadeBottom: 0.35 });
  ctx.col(M, [0, (plinth - 1.2) / 2, 0], [w / 2, (plinth + 1.2) / 2, d / 2], null, 'floor');

  const hx = w / 2 - 0.3;
  const hz = d / 2 - 0.35;
  const ow = 1.1;
  const cw = 1.4;
  const openTop = plinth + 2.6;
  const sEave = num(p.h, 2.5);
  const dE = sEave - 2.5;
  const cEave = 3.25 + dE, cRidge = 4.9 + dE, sRidge = 3.9 + dE;

  // 가운데 솟을지붕
  const rc: RoofSpec = { type: 'gable', ex: cw + 0.5, ez: hz + 0.6, y0: cEave, y1: cRidge - 0.42, cap: 0.42, lift: 0.25 };
  const fc = roofFns(rc);
  const cTop = fc.yAt(1 - 0.16 / rc.ez, 0, 0.16) - fc.th - 0.03;
  const cWallTop = roofWallTop(rc, cw, hz);
  rc.gableWall = { hx: cw, hz, yTop: cWallTop - 0.01, color: plaster };
  roof(ctx, M, rc);

  // 행랑방 두 채
  const x0 = cw + 0.05;
  for (const s of [1, -1]) {
    const scx = (s * (x0 + hx)) / 2;
    const shw = (hx - x0) / 2;
    const xr = (s * (cw - 0.3 + hx + 0.5)) / 2;
    const rsd: RoofSpec = { type: 'gable', ex: (hx + 0.5 - (cw - 0.3)) / 2, ez: hz + 0.55, y0: sEave, y1: sRidge - 0.4, cap: 0.4, lift: 0.2 };
    const sWallTop = roofWallTop(rsd, shw, hz);
    rsd.gableWall = { hx: hx - Math.abs(xr), hz, yTop: sWallTop - 0.01, color: plaster };
    roof(ctx, mul(M, T(xr, 0, 0)), rsd);
    S.boxUp(2 * shw, sWallTop - plinth, 2 * hz, mul(M, T(scx, plinth, 0)), { color: plaster, noise: 0.03, shadeBottom: 0.1 });
    S.boxUp(2 * shw + 0.06, 0.22, 2 * hz + 0.06, mul(M, T(scx, plinth, 0)), { color: woodDark });
    S.boxUp(2 * shw + 0.08, 0.22, 2 * hz + 0.08, mul(M, T(scx, sWallTop - 0.24, 0)), { color: woodDark });
    for (const sz of [1, -1]) pillar(ctx, M, s * hx, sz * hz, plinth, sWallTop, 0.13, wood);
    plankPanel(ctx, M, scx + s * shw * 0.35, plinth + 0.05, hz, 0.8, Math.min(1.7, sWallTop - plinth - 0.3));
    paperPanel(ctx, M, scx - s * shw * 0.4, plinth + 1.0, hz, 0.7, 0.6);
    paperPanel(ctx, M, scx, plinth + 1.0, -hz, 0.7, 0.6, Math.PI);
    ctx.col(M, [scx, (sEave - 0.1 - 1.2) / 2, 0], [shw, (sEave - 0.1 + 1.2) / 2, hz], null, 'solid');
    // 문설주 벽 (통로 양옆)
    S.boxUp(x0 - ow, cTop - plinth, 0.3, mul(M, T((s * (ow + x0)) / 2, plinth, 0)), { color: plaster });
    ctx.col(M, [(s * (ow + x0)) / 2, (cTop - 1.2) / 2, 0], [(x0 - ow) / 2, (cTop + 1.2) / 2, 0.15], null, 'solid');
    S.boxUp(0.14, openTop - plinth, 0.36, mul(M, T(s * ow, plinth, 0)), { color: woodDark });
    // 열린 문짝
    S.boxUp(0.08, openTop - plinth - 0.06, ow - 0.04, mul(M, T(s * (ow - 0.1), plinth + 0.03, -0.15 - (ow - 0.04) / 2)), { color: '#6b2e22', noise: 0.04 });
    // 가운데 기둥
    for (const sz of [1, -1]) {
      pillar(ctx, M, s * cw, sz * hz, plinth, cWallTop, 0.15, wood);
      pillarCol(ctx, M, s * cw, sz * hz, 0, cWallTop, 0.15);
    }
  }
  // 인방 위 벽
  S.boxUp(2 * ow, cTop - openTop, 0.3, mul(M, T(0, openTop, 0)), { color: plaster });
  S.boxUp(2 * ow + 0.14, 0.16, 0.36, mul(M, T(0, openTop - 0.16, 0)), { color: woodDark });
  ctx.col(M, [0, (openTop + cTop) / 2, 0], [ow, (cTop - openTop) / 2, 0.15], null, 'solid');
  for (const sz of [1, -1]) S.boxUp(2 * cw + 0.2, 0.24, 0.22, mul(M, T(0, cWallTop - 0.26, sz * hz)), { color: woodDark });
  for (const s of [1, -1]) S.boxUp(0.2, 0.24, 2 * hz, mul(M, T(s * cw, cWallTop - 0.26, 0)), { color: woodDark });

  if (typeof p.plaque === 'string' && p.plaque) plaque(ctx, M, 0, cWallTop - 0.26 - 0.32, hz + 0.15, p.plaque, false, 0.45);
  ctx.door(M, 0, d / 2 + 0.6, 0, 'gate');
  return { footprint: [w, d], eave: sEave, ridge: cRidge };
}

function bJonggak(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(8, num(p.w, 12));
  const d = Math.max(6, num(p.d, 9));
  const eave = num(p.h, 4.2);
  const ridge = 7.0 + (eave - 4.2);
  const S = ctx.std;
  const plat = 0.8;
  const gr = pal('granite', '#b3ada2');
  S.boxUp(w, plat + 1.2, d, mul(M, T(0, -1.2, 0)), { color: gr, noise: 0.07, shadeBottom: 0.35 });
  S.boxUp(w + 0.08, 0.12, d + 0.08, mul(M, T(0, plat - 0.12, 0)), { color: shade(gr, 1.08), noise: 0.04 });
  ctx.col(M, [0, (plat - 1.2) / 2, 0], [w / 2, (plat + 1.2) / 2, d / 2], null, 'floor');
  steps(ctx, M, 0, d / 2, 2.4, plat, gr);
  steps(ctx, mul(M, T(0, 0, 0, 0, Math.PI, 0)), 0, d / 2, 2.4, plat, gr);
  steps(ctx, mul(M, T(0, 0, 0, 0, Math.PI / 2, 0)), 0, w / 2, 2.4, plat, gr);
  steps(ctx, mul(M, T(0, 0, 0, 0, -Math.PI / 2, 0)), 0, w / 2, 2.4, plat, gr);

  const hx = w / 2 - 0.8;
  const hz = d / 2 - 0.8;
  const rs: RoofSpec = { type: 'hipgable', ex: hx + 1.2, ez: hz + 1.2, y0: eave, y1: ridge - 0.45, cap: 0.45, lift: 0.55 };
  const wallTop = roofWallTop(rs, hx, hz);
  const red = pal('dancheongRed', '#9b3a2a');
  const green = pal('dancheongGreen', '#3d6b5a');
  const xs = [0, 1, 2, 3, 4].map((i) => -hx + (2 * hx * i) / 4);
  const zs = [0, 1, 2, 3].map((j) => -hz + (2 * hz * j) / 3);
  const pts: [number, number][] = [];
  for (const x of xs) {
    pts.push([x, hz]);
    pts.push([x, -hz]);
  }
  for (const z of zs.slice(1, 3)) {
    pts.push([hx, z]);
    pts.push([-hx, z]);
  }
  for (const [x, z] of pts) {
    pillar(ctx, M, x, z, plat, wallTop, 0.2, red, 8);
    S.boxUp(0.5, 0.12, 0.5, mul(M, T(x, plat, z)), { color: shade(gr, 0.95) });
    pillarCol(ctx, M, x, z, plat, wallTop, 0.2);
  }
  // 창방·단청 띠
  for (const sz of [1, -1]) {
    S.boxUp(2 * hx + 0.3, 0.26, 0.26, mul(M, T(0, wallTop - 0.56, sz * hz)), { color: '#6b3324' });
    S.boxUp(2 * hx + 0.4, 0.3, 0.3, mul(M, T(0, wallTop - 0.3, sz * hz)), { color: green });
  }
  for (const sx of [1, -1]) {
    S.boxUp(0.26, 0.26, 2 * hz + 0.3, mul(M, T(sx * hx, wallTop - 0.56, 0)), { color: '#6b3324' });
    S.boxUp(0.3, 0.3, 2 * hz + 0.4, mul(M, T(sx * hx, wallTop - 0.3, 0)), { color: green });
  }
  // 종 거는 들보와 대종
  S.boxUp(2 * hx, 0.32, 0.32, mul(M, T(0, wallTop - 0.62, 0)), { color: '#6b3324' });
  const bh = 2.2;
  const yTopBell = wallTop - 0.62 - 0.22;
  ctx.metal.add(bellGeo(bh, 0.85, 12), mul(M, T(0, yTopBell - bh, 0)), { color: pal('bronze', '#4f5d4f'), noise: 0.03 });
  ctx.metal.box(0.22, 0.24, 0.5, mul(M, T(0, yTopBell + 0.1, 0)), { color: shade(pal('bronze', '#4f5d4f'), 0.9) });
  ctx.metal.torus(0.12, 0.03, 4, 8, mul(M, T(0, yTopBell + 0.12, 0)), { color: '#3a3a38' });

  roof(ctx, M, rs);
  plaque(ctx, M, 0, wallTop - 0.69 - 0.42, hz + 0.18, '종각', false, 0.62);
  return { footprint: [w, d], eave, ridge };
}

function bPavilion(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(5, num(p.w, 10));
  const d = Math.max(4, num(p.d, 6));
  const eave = num(p.h, 3.2);
  const ridge = 5.4 + (eave - 3.2);
  const S = ctx.std;
  const plinth = 0.4;
  const deckY = 1.0;
  const pc = pal('stone', '#9a958b');
  const wood = pal('wood', '#6b4a2b');
  const red = '#8a3b2b';
  S.boxUp(w, plinth + 1.2, d, mul(M, T(0, -1.2, 0)), { color: pc, noise: 0.07, shadeBottom: 0.35 });
  ctx.col(M, [0, (plinth - 1.2) / 2, 0], [w / 2, (plinth + 1.2) / 2, d / 2], null, 'floor');
  const hx = w / 2 - 0.5;
  const hz = d / 2 - 0.5;
  const rs: RoofSpec = { type: 'hipgable', ex: hx + 1.0, ez: hz + 1.0, y0: eave, y1: ridge - 0.42, cap: 0.42, lift: 0.5 };
  const wallTop = roofWallTop(rs, hx, hz);
  // 마루
  const dx = hx + 0.25, dz = hz + 0.25;
  S.boxUp(2 * dx, 0.16, 2 * dz, mul(M, T(0, deckY - 0.16, 0)), { color: shade(wood, 1.2), noise: 0.04 });
  for (let k = 1; k < 6; k++) S.plane(2 * dx, 0.02, mul(M, T(0, deckY + 0.002, -dz + (2 * dz * k) / 6, -Math.PI / 2, 0, 0)), { color: shade(wood, 0.85) });
  ctx.col(M, [0, (deckY + plinth) / 2, 0], [dx, (deckY - plinth) / 2, dz], null, 'floor');
  // 기둥
  const nb = Math.max(1, Math.round((2 * hx) / 2.6));
  const nd = Math.max(1, Math.round((2 * hz) / 2.6));
  const pts: [number, number][] = [];
  for (let i = 0; i <= nb; i++) {
    const x = -hx + (2 * hx * i) / nb;
    pts.push([x, hz], [x, -hz]);
  }
  for (let j = 1; j < nd; j++) {
    const z = -hz + (2 * hz * j) / nd;
    pts.push([hx, z], [-hx, z]);
  }
  for (const [x, z] of pts) {
    pillar(ctx, M, x, z, plinth, wallTop, 0.15, red);
    pillarCol(ctx, M, x, z, deckY, wallTop, 0.15);
  }
  for (const sz of [1, -1]) {
    S.boxUp(2 * hx + 0.3, 0.24, 0.24, mul(M, T(0, wallTop - 0.26, sz * hz)), { color: pal('dancheongGreen', '#3d6b5a') });
  }
  for (const sx of [1, -1]) S.boxUp(0.24, 0.24, 2 * hz + 0.3, mul(M, T(sx * hx, wallTop - 0.26, 0)), { color: pal('dancheongGreen', '#3d6b5a') });
  // 난간
  const rail = (ax: number, az: number, bx: number, bz: number): void => {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.1) return;
    beam(S, M, [ax, deckY + 0.58, az], [bx, deckY + 0.58, bz], 0.07, 0.07, red);
    beam(S, M, [ax, deckY + 0.15, az], [bx, deckY + 0.15, bz], 0.05, 0.05, red);
    const n = Math.max(1, Math.round(len / 0.7));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      S.boxUp(0.05, 0.43, 0.05, mul(M, T(ax + (bx - ax) * t, deckY + 0.15, az + (bz - az) * t)), { color: shade(red, 0.85) });
    }
    const cx = (ax + bx) / 2, cz = (az + bz) / 2;
    const along = Math.abs(bx - ax) > Math.abs(bz - az);
    ctx.col(M, [cx, deckY + 0.33, cz], along ? [len / 2, 0.33, 0.06] : [0.06, 0.33, len / 2], null, 'solid');
  };
  const e = 0.12;
  rail(-dx + e, -dz + e, dx - e, -dz + e);
  rail(-dx + e, -dz + e, -dx + e, dz - e);
  rail(dx - e, -dz + e, dx - e, dz - e);
  rail(-dx + e, dz - e, -0.75, dz - e);
  rail(0.75, dz - e, dx - e, dz - e);
  steps(ctx, M, 0, dz, 1.4, deckY, pc);
  roof(ctx, M, rs);
  plaqueIf(ctx, M, p, wallTop - 0.65, hz + 0.16);
  return { footprint: [w, d], eave, ridge };
}

function bShed(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(2, num(p.w, 4));
  const d = Math.max(1.8, num(p.d, 3));
  const eave = num(p.h, 1.8);
  const ridge = eave + 0.7;
  const S = ctx.std;
  const wood = pal('wood', '#6b4a2b');
  const th = pal('thatchOld', '#a68a52');
  const hx = w / 2 - 0.2;
  const hz = d / 2 - 0.2;
  // 바닥 흙다짐
  S.boxUp(w, 0.1 + 0.3, d, mul(M, T(0, -0.3, 0)), { color: pal('yard', '#a68d64'), noise: 0.06 });
  // 기둥 (앞 낮고 뒤 높음)
  const zf = hz + 0.4, zb = -hz - 0.3;
  const yAtZ = (z: number): number => eave + ((zf - z) / (zf - zb)) * (ridge - eave);
  for (const sx of [1, -1]) {
    S.cylinder(0.07, 0.08, yAtZ(hz) - 0.1, 5, mul(M, T(sx * hx, 0.1 + (yAtZ(hz) - 0.1) / 2 - 0.15, hz)), { color: wood }, true);
    S.cylinder(0.07, 0.08, yAtZ(-hz), 5, mul(M, T(sx * hx, yAtZ(-hz) / 2 - 0.15, -hz)), { color: wood }, true);
  }
  // 뒷벽 (흙벽)과 옆 싸리벽
  const backH = yAtZ(-hz) - 0.25;
  S.boxUp(2 * hx, backH, 0.16, mul(M, T(0, 0.1, -hz)), { color: pal('mud', '#b89466'), noise: 0.08 });
  for (const sx of [1, -1]) S.boxUp(0.08, backH * 0.6, 2 * hz * 0.6, mul(M, T(sx * hx, 0.1, -hz * 0.4)), { color: '#8a7048', noise: 0.08 });
  // 장작더미
  for (let k = 0; k < 9; k++) {
    const row = Math.floor(k / 3);
    S.cylinder(0.08, 0.08, 1.2, 5, mul(M, T(-hx + 0.9, 0.18 + row * 0.15, -hz + 0.25 + (k % 3) * 0.17, 0, 0, Math.PI / 2)), { color: shade(wood, 1.15 - row * 0.05) });
  }
  // 외쪽 초가지붕
  const ts = new TriSink();
  const nx = 6, nz = 3, tk = 0.28;
  const ex = w / 2 + 0.25;
  const P = (i: number, j: number, off: number): V3 => {
    const x = -ex + (2 * ex * i) / nx;
    const z = zb + ((zf - zb) * j) / nz;
    const bulge = Math.sin((Math.PI * j) / nz) * 0.08;
    return [x, yAtZ(z) + bulge + off, z];
  };
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      ts.quad((i + j) % 2 ? th : shade(th, 0.93), P(i, j, 0), P(i + 1, j, 0), P(i + 1, j + 1, 0), P(i, j + 1, 0), UP);
      ts.quad(shade(th, 0.55), P(i, j, -tk), P(i + 1, j, -tk), P(i + 1, j + 1, -tk), P(i, j + 1, -tk), DOWN);
    }
    ts.quad(shade(th, 0.78), P(i, nz, 0), P(i + 1, nz, 0), P(i + 1, nz, -tk), P(i, nz, -tk), [0, 0, 1]);
    ts.quad(shade(th, 0.78), P(i, 0, 0), P(i + 1, 0, 0), P(i + 1, 0, -tk), P(i, 0, -tk), [0, 0, -1]);
  }
  for (let j = 0; j < nz; j++) {
    ts.quad(shade(th, 0.78), P(0, j, 0), P(0, j + 1, 0), P(0, j + 1, -tk), P(0, j, -tk), [-1, 0, 0]);
    ts.quad(shade(th, 0.78), P(nx, j, 0), P(nx, j + 1, 0), P(nx, j + 1, -tk), P(nx, j, -tk), [1, 0, 0]);
  }
  ts.flush(S, M, 0.06);
  // 충돌체: 지붕 경사판 + 뒷벽
  const run = zf - zb;
  const ang = Math.atan2(ridge - eave, run);
  const len = run / Math.cos(ang);
  ctx.col(M, [0, (eave + ridge) / 2 - 0.1 * Math.cos(ang), (zf + zb) / 2 - 0.1 * Math.sin(ang)], [ex, 0.1, len / 2], [ang, 0, 0], 'roof');
  ctx.col(M, [0, (backH + 0.1 - 1.2) / 2, -hz], [hx, (backH + 0.1 + 1.2) / 2, 0.12], null, 'solid');
  return { footprint: [w, d], eave, ridge };
}

/** 성문 석축(좌·우 육축) + 홍예(아치) + 여장. 아치 통로는 비워 둠 (원점 = 바닥 중심, 아치 축 = Z) */
function fortGateBase(ctx: Ctx, M: THREE.Matrix4, W: number, D: number, BH: number, AW: number, AH: number): { ar: number; spring: number } {
  const ar = AW / 2;
  const spring = AH - ar;
  const S = ctx.std;
  const rng = ctx.rng;
  const g1 = pal('granite', '#b3ada2');
  // ── 석축 (좌·우 육축)
  const nC = Math.max(4, Math.round(BH / 0.95));
  for (const sx of [1, -1]) {
    const x0 = ar, x1 = W / 2;
    const cx = (sx * (x0 + x1)) / 2;
    for (let k = 0; k < nC; k++) {
      const y0 = k === 0 ? -1.2 : (BH * k) / nC;
      const y1 = (BH * (k + 1)) / nC;
      const brk = x0 + (x1 - x0) * (0.3 + rng.next() * 0.4);
      const c = shade(g1, 0.9 + rng.next() * 0.14);
      const c2 = shade(g1, 0.9 + rng.next() * 0.14);
      const pr = k % 2 ? 0.02 : 0;
      S.boxUp(brk - x0, y1 - y0, D + pr, mul(M, T((sx * (x0 + brk)) / 2, y0, 0)), { color: c, noise: 0.06 });
      S.boxUp(x1 - brk, y1 - y0, D + pr, mul(M, T((sx * (brk + x1)) / 2, y0, 0)), { color: c2, noise: 0.06 });
    }
    ctx.col(M, [cx, (BH - 1.2) / 2, 0], [(x1 - x0) / 2, (BH + 1.2) / 2, D / 2], null, 'solid');
  }
  // ── 홍예 (아치) 앞·뒤 면과 천장
  const ts = new TriSink();
  const ringW = 0.55;
  const R = ar + ringW;
  const Hh = BH - spring;
  const angs: number[] = [];
  const K = 14;
  for (let k = 0; k <= K; k++) angs.push((Math.PI * k) / K);
  const ac = Math.atan2(Hh, R);
  angs.push(ac, Math.PI - ac);
  angs.sort((a, b) => a - b);
  const rectPt = (a: number, z: number): V3 => {
    const c = Math.cos(a), s = Math.sin(a);
    const t = Math.min(Math.abs(c) > 1e-6 ? R / Math.abs(c) : 1e9, s > 1e-6 ? Hh / s : 1e9);
    return [c * t, spring + s * t, z];
  };
  const arcPt = (a: number, r: number, z: number): V3 => [Math.cos(a) * r, spring + Math.sin(a) * r, z];
  const ringC = shade(g1, 1.1);
  const vaultC = shade(g1, 0.78);
  for (const sz of [1, -1]) {
    const z = sz * (D / 2 + 0.03);
    for (let k = 0; k < angs.length - 1; k++) {
      const a0 = angs[k], a1 = angs[k + 1];
      if (a1 - a0 < 1e-6) continue;
      ts.quad(ringC, arcPt(a0, ar, z), arcPt(a1, ar, z), arcPt(a1, R, z), arcPt(a0, R, z), [0, 0, sz]);
      ts.quad(g1, arcPt(a0, R, z), arcPt(a1, R, z), rectPt(a1, z), rectPt(a0, z), [0, 0, sz]);
    }
    // 홍예 이맛돌 줄눈
    for (let k = 1; k < 9; k++) {
      const a = (Math.PI * k) / 9;
      beam(S, M, arcPt(a, ar + 0.02, z + sz * 0.005), arcPt(a, R - 0.02, z + sz * 0.005), 0.035, 0.012, shade(g1, 0.7), 0.01);
    }
  }
  for (let k = 0; k < K; k++) {
    const a0 = (Math.PI * k) / K, a1 = (Math.PI * (k + 1)) / K;
    const am = (a0 + a1) / 2;
    ts.quad(vaultC, arcPt(a0, ar, -D / 2), arcPt(a1, ar, -D / 2), arcPt(a1, ar, D / 2), arcPt(a0, ar, D / 2), [-Math.cos(am), -Math.sin(am), 0]);
  }
  // 아치 위 덩어리 윗면은 석축 윗면과 같은 높이
  ts.quad(g1, [-ar, BH, -D / 2], [ar, BH, -D / 2], [ar, BH, D / 2], [-ar, BH, D / 2], UP);
  ts.flush(S, M, 0.05);
  ctx.col(M, [0, (AH + BH) / 2, 0], [ar, (BH - AH) / 2, D / 2], null, 'solid');
  const c45 = ar * Math.SQRT1_2;
  for (const sx of [1, -1]) {
    ctx.col(M, [(sx * (c45 + ar)) / 2, (spring + c45 + AH) / 2, 0], [(ar - c45) / 2, (AH - spring - c45) / 2, D / 2], null, 'solid');
  }
  ctx.col(M, [0, BH - 0.1, 0], [W / 2, 0.1, D / 2], null, 'floor');

  // ── 여장
  const ph = 1.0, pt = 0.5;
  const nM = Math.max(3, Math.round(W / 3.2));
  const cell = W / nM;
  for (const sz of [1, -1]) {
    const z = sz * (D / 2 - pt / 2);
    S.boxUp(W, 0.45, pt, mul(M, T(0, BH, z)), { color: shade(g1, 0.95), noise: 0.05 });
    for (let i = 0; i < nM; i++) {
      const xc = -W / 2 + cell * (i + 0.5);
      S.boxUp(cell - 0.4, ph - 0.45, pt, mul(M, T(xc, BH + 0.45, z)), { color: shade(g1, 0.92 + rng.next() * 0.1), noise: 0.05 });
      S.boxUp(cell - 0.32, 0.1, pt + 0.08, mul(M, T(xc, BH + ph, z)), { color: shade(g1, 1.06) });
      S.plane(0.16, 0.28, mul(M, T(xc, BH + 0.68, z + sz * (pt / 2 + 0.005), 0, sz > 0 ? 0 : Math.PI, 0)), { color: '#2a2724' });
    }
    ctx.col(M, [0, BH + ph / 2, z], [W / 2, ph / 2, pt / 2], null, 'solid');
  }
  for (const sx of [1, -1]) {
    const x = sx * (W / 2 - pt / 2);
    S.boxUp(pt, ph, D - 2 * pt, mul(M, T(x, BH, 0)), { color: shade(g1, 0.95), noise: 0.05 });
    S.boxUp(pt + 0.08, 0.1, D - 2 * pt, mul(M, T(x, BH + ph, 0)), { color: shade(g1, 1.06) });
    ctx.col(M, [x, BH + ph / 2, 0], [pt / 2, ph / 2, D / 2 - pt], null, 'solid');
  }

  return { ar, spring };
}

function bSungnyemun(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const W = Math.max(16, num(p.w, 30));
  const D = Math.max(8, num(p.d, 13));
  const BH = Math.max(4, num(p.baseHeight, 7.6));
  const AW = Math.min(W * 0.4, Math.max(3, num(p.archWidth, 5.6)));
  const AH = Math.min(BH - 1.2, Math.max(AW / 2 + 1, num(p.archHeight, 5.2)));
  const ar = AW / 2;
  const spring = AH - ar;
  fortGateBase(ctx, M, W, D, BH, AW, AH);
  const S = ctx.std;
  const red = pal('dancheongRed', '#9b3a2a');
  const green = pal('dancheongGreen', '#3d6b5a');

  // ── 문루 아래층
  const phx = Math.min(W / 2 - 1.6, 9.6);
  const phz = Math.min(D / 2 - 2.0, 3.8);
  const floorY = BH + 0.25;
  S.boxUp(2 * phx + 0.8, 0.25, 2 * phz + 0.8, mul(M, T(0, BH, 0)), { color: shade(pal('wood', '#6b4a2b'), 1.1), noise: 0.04 });
  ctx.col(M, [0, BH + 0.125, 0], [phx + 0.4, 0.125, phz + 0.4], null, 'floor');
  const lowEave = num(p.h, BH + 3.6);
  const uhx = phx - 1.2, uhz = phz - 0.8;
  const lr: RoofSpec = { type: 'hip', ex: phx + 1.6, ez: phz + 1.6, y0: lowEave, y1: lowEave + 1.8, cap: 0.45, lift: 0.6, inner: { hx: uhx, hz: uhz } };
  const fl = roofFns(lr);
  const lowWallTop = roofWallTop(lr, phx, phz);
  const plankRed = '#6e2f22';
  S.boxUp(2 * phx - 0.1, lowWallTop - floorY, 2 * phz - 0.1, mul(M, T(0, floorY, 0)), { color: plankRed, noise: 0.04 });
  const lxs: number[] = [];
  for (let i = 0; i <= 5; i++) lxs.push(-phx + (2 * phx * i) / 5);
  for (const x of lxs) {
    for (const sz of [1, -1]) pillar(ctx, M, x, sz * phz, floorY, lowWallTop, 0.3, red, 8);
  }
  for (const sx of [1, -1]) pillar(ctx, M, sx * phx, 0, floorY, lowWallTop, 0.3, red, 8);
  for (let i = 0; i < 5; i++) {
    const xm = (lxs[i] + lxs[i + 1]) / 2;
    plankPanel(ctx, M, xm, floorY + 0.1, phz - 0.05, (2 * phx) / 5 - 0.9, lowWallTop - floorY - 0.9, 0, shade(plankRed, 1.1));
  }
  for (const sz of [1, -1]) {
    S.boxUp(2 * phx + 0.4, 0.4, 0.4, mul(M, T(0, lowWallTop - 0.42, sz * phz)), { color: green });
    S.boxUp(2 * phx + 0.42, 0.1, 0.42, mul(M, T(0, lowWallTop - 0.52, sz * phz)), { color: red });
  }
  for (const sx of [1, -1]) {
    S.boxUp(0.4, 0.4, 2 * phz + 0.4, mul(M, T(sx * phx, lowWallTop - 0.42, 0)), { color: green });
  }
  ctx.col(M, [0, (floorY + lowEave - 0.1) / 2, 0], [phx, (lowEave - 0.1 - floorY) / 2, phz], null, 'solid');
  roof(ctx, M, lr);

  // ── 문루 위층
  const upEave = lowEave + 3.8;
  const upTop = upEave + 3.6;
  const ur: RoofSpec = { type: 'hip', ex: uhx + 1.6, ez: uhz + 1.8, y0: upEave, y1: upTop - 0.5, cap: 0.5, lift: 0.7 };
  const upWallTop = roofWallTop(ur, uhx, uhz);
  const ub = fl.yAt(1 - uhz / lr.ez, 0, uhz) - 0.35;
  S.boxUp(2 * uhx, upWallTop - ub, 2 * uhz, mul(M, T(0, ub, 0)), { color: plankRed, noise: 0.04 });
  const uxs: number[] = [];
  for (let i = 0; i <= 5; i++) uxs.push(-uhx + (2 * uhx * i) / 5);
  for (const x of uxs) for (const sz of [1, -1]) pillar(ctx, M, x, sz * uhz, ub, upWallTop, 0.26, red, 8);
  for (let i = 0; i < 5; i++) {
    if (i === 2) continue;
    const xm = (uxs[i] + uxs[i + 1]) / 2;
    paperPanel(ctx, M, xm, ub + 0.9, uhz, (2 * uhx) / 5 - 1.0, 1.2, 0, '#5a2a1e');
    paperPanel(ctx, M, xm, ub + 0.9, -uhz, (2 * uhx) / 5 - 1.0, 1.2, Math.PI, '#5a2a1e');
  }
  S.boxUp(2 * uhx + 0.5, 0.55, 2 * uhz + 0.5, mul(M, T(0, upWallTop - 0.6, 0)), { color: green, noise: 0.03 });
  S.boxUp(2 * uhx + 0.52, 0.12, 2 * uhz + 0.52, mul(M, T(0, upWallTop - 0.72, 0)), { color: red });
  ctx.col(M, [0, (ub + upEave - 0.1) / 2, 0], [uhx, (upEave - 0.1 - ub) / 2, uhz], null, 'solid');
  roof(ctx, M, ur);
  const plaqueY = (ub + upWallTop - 0.72) / 2;
  plaque(ctx, M, 0, plaqueY, uhz + 0.08, '숭례문', true, 0.85);

  // ── 성문짝 (홍예 안, z = 0 평면)
  const hingeX = ar - 0.35;
  const leafW = hingeX;
  const leafT = 0.22;
  const leafH = Math.min(spring + Math.sqrt(Math.max(0, ar * ar - hingeX * hingeX)) - 0.06, AH - 0.3);
  const open = p.open !== false;
  const doorC = '#5b3a22';
  for (const sx of [-1, 1]) {
    const lb = new MeshBuilder({ seed: 31 + sx });
    const mb = new MeshBuilder({ seed: 41 + sx });
    const dir = -sx;
    lb.boxUp(leafW, leafH, leafT, T((dir * leafW) / 2, 0, 0), { color: doorC, noise: 0.05 });
    for (const fz of [1, -1]) {
      for (let k = 1; k < 6; k++) lb.plane(0.03, leafH - 0.1, T(dir * (leafW * k) / 6, leafH / 2, fz * (leafT / 2 + 0.005), 0, fz > 0 ? 0 : Math.PI, 0), { color: shade(doorC, 0.65) });
    }
    for (const fy of [0.12, 0.42, 0.72, 0.94]) mb.box(leafW - 0.05, 0.1, leafT + 0.03, T((dir * leafW) / 2, leafH * fy, 0), { color: '#30302e' });
    mb.box(0.08, leafH * 0.9, leafT + 0.04, T(dir * 0.06, leafH / 2, 0), { color: '#30302e' });
    const g = new THREE.Group();
    g.name = sx < 0 ? 'gateLeaf_L' : 'gateLeaf_R';
    const m1 = lb.mesh(MAT.standard);
    const m2 = mb.mesh(MAT.metal);
    m1.userData.batchable = false;
    m2.userData.batchable = false;
    g.add(m1, m2);
    const hp = new THREE.Vector3(sx * hingeX, 0, 0).applyMatrix4(M);
    g.position.copy(hp);
    const openAngle = sx < 0 ? Math.PI / 2 : -Math.PI / 2;
    g.rotation.y = open ? openAngle : 0;
    g.userData.openAngle = openAngle;
    g.userData.hingeSide = sx < 0 ? 'left' : 'right';
    g.userData.leafWidth = leafW;
    g.userData.leafHeight = leafH;
    ctx.extra.push(g);
    ctx.gateLeaves.push(g);
    // 문설주
    S.boxUp(ar - hingeX + 0.02, leafH, 0.36, mul(M, T((sx * (ar + hingeX)) / 2, 0, 0)), { color: shade(doorC, 0.8) });
  }
  // 문짝 위 고정 판벽 (홍예 곡선)
  const tsb = new TriSink();
  const xa = Math.sqrt(Math.max(0, ar * ar - (leafH - spring) * (leafH - spring)));
  const KT = 10;
  for (const fz of [1, -1]) {
    for (let k = 0; k < KT; k++) {
      const xA = -xa + (2 * xa * k) / KT, xB = -xa + (2 * xa * (k + 1)) / KT;
      const yA = spring + Math.sqrt(Math.max(0, ar * ar - xA * xA)) - 0.02;
      const yB = spring + Math.sqrt(Math.max(0, ar * ar - xB * xB)) - 0.02;
      const z = fz * 0.08;
      tsb.quad(shade(doorC, 0.85), [xA, leafH + 0.02, z], [xB, leafH + 0.02, z], [xB, yB, z], [xA, yA, z], [0, 0, fz]);
    }
  }
  tsb.flush(S, M, 0.03);
  S.boxUp(2 * xa, 0.14, 0.24, mul(M, T(0, leafH + 0.02, 0)), { color: shade(doorC, 0.7) });

  ctx.door(M, 0, D / 2 + 1.0, 0, 'gate');
  ctx.door(M, 0, -D / 2 - 1.0, Math.PI, 'gate');
  return { footprint: [W, D], eave: lowEave, ridge: upTop };
}

// ───────────────────────── M4 팔도: 지방 건축 ─────────────────────────

/** params.hanja → params.name → params.plaque → 기본값 */
function plaqueText(p: AssetParams, fallback: string): string {
  for (const k of ['hanja', 'name', 'plaque']) {
    const v = p[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return fallback;
}

/** 붉은 천 간판 (청 상인 점포) */
const redSignCache = new Map<string, THREE.MeshStandardMaterial>();
function redSignMaterial(text: string): THREE.MeshStandardMaterial {
  let m = redSignCache.get(text);
  if (!m) {
    const tex = hanjaTexture(text, { vertical: true, fg: '#f2d27a', bg: '#a8241e', border: '#6e1410', size: 128 });
    m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
    m.name = `redsign_${text}`;
    m.userData.aspect = tex.userData.aspect as number;
    redSignCache.set(text, m);
  }
  return m;
}

/** 텍스처 평면 하나를 ctx.extra 에 (현판·간판·장승 글씨) */
export function textPlane(ctx: Ctx, M: THREE.Matrix4, mat: THREE.Material, w: number, h: number, L: THREE.Matrix4, name: string, side = false): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  mul(M, L).decompose(mesh.position, mesh.quaternion, mesh.scale);
  mesh.name = name;
  mesh.userData.batchable = false;
  mesh.castShadow = side;
  mesh.receiveShadow = true;
  ctx.extra.push(mesh);
  return mesh;
}

/** 목책 한 구간: 로컬 X 로 −L/2~+L/2, 뾰족 통나무 + 뒤(−Z) 가로대. 끝 마감 없이 이어 붙일 수 있음 */
export function palisadeRun(ctx: Ctx, M: THREE.Matrix4, L: number, h = 2.5, collider = true): void {
  const S = ctx.std;
  const r = ctx.rng;
  const wood = pal('wood', '#6b4a2b');
  const n = Math.max(2, Math.round(L / 0.27));
  const step = L / n;
  for (let i = 0; i < n; i++) {
    const x = -L / 2 + step * (i + 0.5);
    const hh = h * (0.9 + r.next() * 0.16);
    const rad = 0.1 + r.next() * 0.03;
    const c = shade(wood, 0.85 + r.next() * 0.3);
    S.cylinder(rad, rad * 1.05, hh, 5, mul(M, T(x, hh / 2 - 0.3, 0, (r.next() - 0.5) * 0.05, 0, (r.next() - 0.5) * 0.06)), { color: c, noise: 0.06, shadeBottom: 0.25 }, true);
    S.cone(rad, 0.32, 5, mul(M, T(x, hh - 0.3 + 0.16, 0)), { color: shade(c, 1.15), noise: 0.05 });
  }
  for (const y of [0.55, h - 0.75]) S.box(L, 0.1, 0.1, mul(M, T(0, y, -0.15)), { color: shade(wood, 0.8), noise: 0.05 });
  if (collider) ctx.col(M, [0, (h - 0.3 - 0.3) / 2 + 0.0, 0], [L / 2, (h + 0.3) / 2, 0.16], null, 'solid');
}

/** 횃대 (기둥 + 쇠 바구니 + 불꽃). 바닥 = (x, 0, z). 밤 조명 + post 로 userData.fires 에 불 위치 추가 */
export function torchStand(ctx: Ctx, M: THREE.Matrix4, x: number, z: number, h = 2.3, collider = true): void {
  const S = ctx.std;
  const wood = pal('woodDark', '#4a321d');
  S.cylinder(0.05, 0.07, h, 6, mul(M, T(x, h / 2, z)), { color: wood, shadeBottom: 0.2 }, true);
  for (const a of [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3]) beam(S, M, [x + Math.sin(a) * 0.35, 0, z + Math.cos(a) * 0.35], [x, 0.7, z], 0.045, 0.045, shade(wood, 1.1));
  ctx.metal.cylinder(0.17, 0.1, 0.2, 6, mul(M, T(x, h + 0.08, z)), { color: '#2e2c2a', noise: 0.03 }, true);
  ctx.metal.torus(0.17, 0.015, 3, 8, mul(M, T(x, h + 0.18, z, Math.PI / 2, 0, 0)), { color: '#2e2c2a', noise: 0 });
  S.sphere(0.13, 5, 3, mul(M, T(x, h + 0.12, z, 0, 0, 0, 1, 0.6, 1)), { color: '#3a2a1a', noise: 0.1 });
  // 불꽃 (등불 머티리얼 — 밤에 빛남)
  ctx.lantern.cone(0.15, 0.42, 6, mul(M, T(x, h + 0.36, z)), { color: '#ff9a2a', noise: 0.08, shadeTop: 0.3 });
  ctx.lantern.cone(0.08, 0.5, 5, mul(M, T(x + 0.03, h + 0.42, z - 0.02, 0.1, 0.6, -0.12)), { color: '#ffd060', noise: 0.05 });
  ctx.light(M, x, h + 0.5, z, 0xff9a40, 2.0, 11);
  const p = new THREE.Vector3(x, h + 0.4, z).applyMatrix4(M);
  ctx.post.push((root) => {
    const arr = (root.userData.fires as number[][] | undefined) ?? [];
    arr.push([r4(p.x), r4(p.y), r4(p.z)]);
    root.userData.fires = arr;
  });
  if (collider) ctx.col(M, [x, h / 2, z], [0.12, h / 2, 0.12], null, 'solid');
}

/** 광석 더미 (원점 = 바닥 중심, 반지름 ≈ 1.1 m × k) */
export function orePile(ctx: Ctx, M: THREE.Matrix4, k = 1): void {
  const S = ctx.std;
  const r = ctx.rng;
  const rock = '#6e665c';
  S.dome(1.0 * k, 7, 3, mul(M, T(0, -0.05, 0, 0, r.next() * 3, 0, 1.2, 0.55, 1.0)), { color: shade(rock, 0.85), noise: 0.12, shadeBottom: 0.3 });
  const geo = new THREE.IcosahedronGeometry(1, 0);
  for (let i = 0; i < 12; i++) {
    const a = r.next() * Math.PI * 2;
    const d = r.next() * 0.9 * k;
    const s = (0.12 + r.next() * 0.12) * k;
    const y = Math.max(0.05, 0.5 * k * (1 - (d / (1.1 * k)) ** 2)) + s * 0.3;
    S.add(geo, mul(M, T(Math.cos(a) * d * 1.1, y, Math.sin(a) * d, r.next() * 3, r.next() * 3, 0, s, s * 0.8, s)), { color: shade(rock, 0.75 + r.next() * 0.4), noise: 0.1 });
  }
  // 금·은빛 반짝이 (금속 머티리얼)
  for (let i = 0; i < 7; i++) {
    const a = r.next() * Math.PI * 2;
    const d = r.next() * 0.7 * k;
    const y = 0.5 * k * (1 - (d / (1.1 * k)) ** 2) + 0.06;
    const s = (0.045 + r.next() * 0.04) * k;
    ctx.metal.add(geo, mul(M, T(Math.cos(a) * d * 1.1, y, Math.sin(a) * d, r.next() * 3, r.next() * 3, 0, s, s, s)), { color: i % 3 === 0 ? '#c9ccd0' : '#d9b040', noise: 0.05 });
  }
  geo.dispose();
}

function bEupseongGate(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const W = Math.max(12, num(p.w, 18));
  const D = Math.max(6, num(p.d, 8));
  const BH = Math.max(3.5, num(p.baseHeight, 5.0));
  const AW = Math.min(W * 0.35, Math.max(2.6, num(p.archWidth, 4.0)));
  const AH = Math.min(BH - 0.8, Math.max(AW / 2 + 0.8, num(p.archHeight, 4.0)));
  fortGateBase(ctx, M, W, D, BH, AW, AH);
  const S = ctx.std;
  const red = pal('dancheongRed', '#9b3a2a');
  const green = pal('dancheongGreen', '#3d6b5a');
  // 단층 문루
  const phx = Math.min(W / 2 - 1.8, 6.2);
  const phz = Math.min(D / 2 - 1.5, 2.5);
  const floorY = BH + 0.2;
  S.boxUp(2 * phx + 0.7, 0.2, 2 * phz + 0.7, mul(M, T(0, BH, 0)), { color: shade(pal('wood', '#6b4a2b'), 1.1), noise: 0.04 });
  ctx.col(M, [0, BH + 0.1, 0], [phx + 0.35, 0.1, phz + 0.35], null, 'floor');
  const eave = num(p.h, floorY + 3.0);
  const rs: RoofSpec = { type: 'hipgable', ex: phx + 1.3, ez: phz + 1.3, y0: eave, y1: eave + 2.0, cap: 0.42, lift: 0.55 };
  const wallTop = roofWallTop(rs, phx, phz);
  const xs: number[] = [];
  for (let i = 0; i <= 3; i++) xs.push(-phx + (2 * phx * i) / 3);
  for (const x of xs) for (const sz of [1, -1]) {
    pillar(ctx, M, x, sz * phz, floorY, wallTop, 0.2, red, 8);
    pillarCol(ctx, M, x, sz * phz, floorY, wallTop, 0.2);
  }
  for (const sx of [1, -1]) {
    pillar(ctx, M, sx * phx, 0, floorY, wallTop, 0.2, red, 8);
    pillarCol(ctx, M, sx * phx, 0, floorY, wallTop, 0.2);
  }
  for (const sz of [1, -1]) {
    S.boxUp(2 * phx + 0.3, 0.3, 0.3, mul(M, T(0, wallTop - 0.32, sz * phz)), { color: green });
    S.boxUp(2 * phx + 0.32, 0.08, 0.32, mul(M, T(0, wallTop - 0.4, sz * phz)), { color: red });
  }
  for (const sx of [1, -1]) S.boxUp(0.3, 0.3, 2 * phz + 0.3, mul(M, T(sx * phx, wallTop - 0.32, 0)), { color: green });
  // 문루 난간 (앞뒤 + 옆)
  const railY = floorY;
  for (const sz of [1, -1]) {
    beam(S, M, [-phx, railY + 0.55, sz * phz], [phx, railY + 0.55, sz * phz], 0.07, 0.07, red);
    beam(S, M, [-phx, railY + 0.15, sz * phz], [phx, railY + 0.15, sz * phz], 0.05, 0.05, red);
    for (let k = 0; k <= 12; k++) S.boxUp(0.05, 0.4, 0.05, mul(M, T(-phx + (2 * phx * k) / 12, railY + 0.15, sz * phz)), { color: shade(red, 0.85) });
    ctx.col(M, [0, railY + 0.33, sz * phz], [phx, 0.33, 0.06], null, 'solid');
  }
  roof(ctx, M, rs);
  plaque(ctx, M, 0, wallTop - 0.75, phz + 0.2, plaqueText(p, '남문'), false, 0.55);
  ctx.door(M, 0, D / 2 + 1.0, 0, 'gate');
  ctx.door(M, 0, -D / 2 - 1.0, Math.PI, 'gate');
  return { footprint: [W, D], eave, ridge: eave + 2.0 + 0.42 };
}

function bGamyeong(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(14, num(p.w, 20));
  const d = Math.max(8, num(p.d, 12));
  const eave = num(p.h, 4.4);
  const ridge = 7.9 + (eave - 4.4);
  const inset = 0.8;
  const L = houseCore(ctx, M, {
    w, d, plinth: 1.3, inset, veranda: (2 * (d / 2 - inset)) / 4, maruH: 0, ov: 1.5, eave, ridge, cap: 0.55,
    roof: 'hipgable', lift: 0.65, wall: pal('plaster', '#e6dfcc'), pillar: pal('dancheongRed', '#9b3a2a'),
    frame: '#5a2a1e', bandColor: pal('dancheongGreen', '#3d6b5a'), band2: pal('dancheongRed', '#9b3a2a'),
    bays: 7, baysD: 4, pillarR: 0.25, pillarSeg: 8, stepsW: 3.6, plinthColor: pal('granite', '#b3ada2'),
  });
  const S = ctx.std;
  S.boxUp(2 * L.hx + 0.3, 0.34, 0.28, mul(M, T(0, L.wallTop - 0.6, L.hz)), { color: pal('dancheongGreen', '#3d6b5a') });
  S.boxUp(2 * L.hx + 0.32, 0.07, 0.3, mul(M, T(0, L.wallTop - 0.67, L.hz)), { color: pal('dancheongRed', '#9b3a2a') });
  const doorH = L.wallTop - L.floorY - 1.1;
  for (let i = 0; i < 7; i++) {
    const x0 = L.xs[i], bw = L.xs[i + 1] - x0;
    const lw = (bw - 0.3) / 4;
    for (let k = 0; k < 4; k++) paperPanel(ctx, M, x0 + 0.15 + lw * (k + 0.5), L.floorY + 0.3, L.coreFront, lw - 0.06, doorH, 0, '#5a2a1e');
  }
  sideAndBackWindows(ctx, M, L, L.floorY + 1.3, 1.1, 0.9, 2);
  // 월대 앞 좌우 석등 대신 초롱 기둥
  const zl = d / 2 + 0.6;
  for (const sx of [1, -1]) {
    const x = sx * 3.0;
    S.boxUp(0.16, 2.3, 0.16, mul(M, T(x, 0, zl)), { color: pal('woodDark', '#4a321d'), shadeBottom: 0.2 });
    S.boxUp(0.4, 0.3, 0.4, mul(M, T(x, -0.1, zl)), { color: pal('stone', '#9a958b') });
    beam(S, M, [x, 2.22, zl], [x, 2.22, zl + 0.44], 0.06, 0.06, pal('woodDark', '#4a321d'));
    chorong(ctx, M, x, 2.2, zl + 0.4);
    ctx.col(M, [x, 1.15, zl], [0.2, 1.15, 0.2], null, 'solid');
  }
  plaque(ctx, M, 0, L.wallTop - 1.15, L.hz + 0.22, plaqueText(p, '선화당'), false, 0.65);
  return { footprint: [w, d], eave, ridge };
}

function bStation(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const W = Math.max(12, num(p.w, 16));
  const D = Math.max(8, num(p.d, 10));
  const S = ctx.std;
  const wood = pal('wood', '#6b4a2b');
  const th = pal('thatch', '#c2a160');
  // 역사 (초가, 왼쪽 뒤)
  const hw = W * 0.56, hd = Math.min(6, D * 0.6);
  const hx0 = -W / 2 + hw / 2, hz0 = -D / 2 + hd / 2;
  const Mh = mul(M, T(hx0, 0, hz0));
  const L = houseCore(ctx, Mh, {
    w: hw, d: hd, plinth: 0.3, inset: 0.4, veranda: 0.9, maruH: 0.3, ov: 0.65, eave: 2.2, ridge: 3.6,
    roof: 'hip', thatch: true, rope: true, ropeSpacing: 1.3, roofColors: [th, shade(th, 0.93)], ropeColor: shade(th, 0.82),
    wall: shade(pal('mud', '#b89466'), 1.0), wallNoise: 0.07, pillar: shade(wood, 1.1), frame: wood, bay: 2.4, noSteps: true,
  });
  for (let i = 0; i < L.xs.length - 1; i++) {
    const xm = (L.xs[i] + L.xs[i + 1]) / 2;
    if (i === 0) plankPanel(ctx, Mh, xm, L.floorY + 0.05, L.coreFront, 0.85, 1.6);
    else paperPanel(ctx, Mh, xm, L.maruY + 0.05, L.coreFront, 0.8, Math.min(1.45, L.wallTop - L.maruY - 0.3));
  }
  paperPanel(ctx, Mh, 0, L.floorY + 1.0, -L.hz, 0.6, 0.5, Math.PI);
  plaqueIf(ctx, Mh, p, L.wallTop - 0.45, L.hz + 0.14);
  // 마구간: 기둥 위 지붕만 있는 긴 헛간 (오른쪽)
  const sw = W - hw - 0.6, sd = Math.min(4.6, D * 0.5);
  const sx0 = W / 2 - sw / 2, sz0 = -D / 2 + sd / 2 + 0.3;
  const Ms = mul(M, T(sx0, 0, sz0));
  const shx = sw / 2 - 0.2, shz = sd / 2 - 0.2;
  const rs: RoofSpec = { type: 'gable', ex: sw / 2 + 0.3, ez: sd / 2 + 0.4, y0: 2.2, y1: 3.3, thatch: true, rope: true, ropeSpacing: 1.2, cap: 0.2, colorA: shade(th, 0.92), colorB: shade(th, 0.86) };
  const top = roofWallTop(rs, shx, shz);
  const nb = Math.max(2, Math.round((2 * shx) / 2.0));
  for (let i = 0; i <= nb; i++) {
    const x = -shx + (2 * shx * i) / nb;
    for (const sz of [1, -1]) {
      pillar(ctx, Ms, x, sz * shz, 0, top, 0.09, shade(wood, 1.05), 5);
      pillarCol(ctx, Ms, x, sz * shz, 0, top, 0.1);
    }
    // 칸막이 (뒤쪽 반)
    if (i > 0 && i < nb) S.boxUp(0.06, 1.2, shz, mul(Ms, T(x, 0, -shz / 2)), { color: shade(wood, 0.9), noise: 0.06 });
  }
  S.boxUp(2 * shx, 1.3, 0.08, mul(Ms, T(0, 0, -shz)), { color: shade(wood, 0.85), noise: 0.06 });
  ctx.col(Ms, [0, 0.65, -shz], [shx, 0.65, 0.08], null, 'solid');
  for (const sx of [1, -1]) {
    S.boxUp(0.08, 1.3, 2 * shz, mul(Ms, T(sx * shx, 0, 0)), { color: shade(wood, 0.85), noise: 0.06 });
    ctx.col(Ms, [sx * shx, 0.65, 0], [0.08, 0.65, shz], null, 'solid');
  }
  S.boxUp(2 * shx, 0.06, 0.06, mul(Ms, T(0, top - 0.2, shz)), { color: wood });
  // 여물통 + 짚 깔개
  S.boxUp(2 * shx - 0.3, 0.45, 0.4, mul(Ms, T(0, 0, -shz + 0.35)), { color: shade(wood, 0.75), noise: 0.06, shadeBottom: 0.2 });
  S.boxUp(2 * shx - 0.4, 0.04, 0.3, mul(Ms, T(0, 0.42, -shz + 0.35)), { color: shade(th, 0.85), noise: 0.1 });
  S.boxUp(2 * shx - 0.2, 0.05, 2 * shz - 0.4, mul(Ms, T(0, 0, 0.1)), { color: shade(th, 0.8), noise: 0.12 });
  roof(ctx, Ms, rs);
  // 말 매는 말뚝 가로대 (마당)
  const tz = D / 2 - 1.2;
  for (const x of [1.0, 4.0]) S.cylinder(0.07, 0.08, 1.1, 5, mul(M, T(x, 0.55, tz)), { color: shade(wood, 0.9) }, true);
  beam(S, M, [1.0, 1.0, tz], [4.0, 1.0, tz], 0.07, 0.07, wood);
  ctx.col(M, [2.5, 0.55, tz], [1.6, 0.55, 0.1], null, 'solid');
  ctx.post.push((root) => {
    const c = new THREE.Vector3(sx0, 0, sz0 + shz * 0.1).applyMatrix4(M);
    root.userData.stable = { x: r4(c.x), z: r4(c.z), w: r4(2 * shx), d: r4(2 * shz) };
  });
  return { footprint: [W, D], eave: 2.2, ridge: 3.6 };
}

function bJochang(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const pp: AssetParams = { ...p, w: Math.max(14, num(p.w, 28)), d: Math.max(6, num(p.d, 10)), h: num(p.h, 3.4) };
  const dims = bWarehouse(ctx, pp, M);
  const w = pp.w as number, d = pp.d as number;
  const coreFront = d / 2 - 0.4;
  const yb = 0.3;
  const dh = 2.4;
  const plank = '#6a4c30';
  const S = ctx.std;
  for (const sx of [1, -1]) {
    const xc = sx * w * 0.3;
    for (const k of [1, -1]) {
      plankPanel(ctx, M, xc + k * 0.63, yb + 0.05, coreFront + 0.01, 1.2, dh, 0, plank);
      for (const fy of [0.3, 0.5, 0.8]) S.plane(1.18, 0.06, mul(M, T(xc + k * 0.63, yb + dh * fy, coreFront + 0.06)), { color: '#2f2f2d' });
    }
    ctx.metal.box(0.08, 0.14, 0.05, mul(M, T(xc, yb + dh * 0.5, coreFront + 0.08)), { color: '#3a3a38' });
    steps(ctx, M, xc, d / 2, 2.6, 0.3, pal('stone', '#9a958b'));
    ctx.door(M, xc, d / 2 + 0.6, 0, 'house');
  }
  if (!(typeof p.plaque === 'string' && p.plaque)) plaque(ctx, M, 0, dims.eave - 0.35, coreFront + 0.12, plaqueText(p, '조창'), false, 0.5);
  return dims;
}

function bMineEntrance(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const S = ctx.std;
  const earth = '#7d6a4e';
  const rockC = '#8a8070';
  const wood = shade(pal('wood', '#6b4a2b'), 0.9);
  const Hm = Math.max(3.2, num(p.h, 4.8));
  const ex = 6.5;
  const zf = -1.2;
  const zb = 5.2;
  const ph = 1.3;
  const pTop = 2.5;
  const tunD = 3.6;
  const hAt = (x: number, z: number): number => {
    const fx = Math.max(0, 1 - (x / ex) ** 2);
    const t = (z - zf) / (zb - zf);
    const fz = t < 0.35 ? 0.76 + 0.24 * (t / 0.35) : Math.max(0, 1 - ((t - 0.35) / 0.65) ** 2);
    return Hm * fx * fz;
  };
  const ts = new TriSink();
  const nx = 20, nz = 8;
  const X = (i: number): number => -ex + (2 * ex * i) / nx;
  const Z = (j: number): number => zf + ((zb - zf) * j) / nz;
  const P = (i: number, j: number): V3 => [X(i), hAt(X(i), Z(j)), Z(j)];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) ts.quad((i + j) % 3 === 0 ? shade(earth, 0.92) : earth, P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1), UP);
    // 앞 절개면 (갱도 자리 비움)
    const x0 = X(i), x1 = X(i + 1);
    const y0 = hAt(x0, zf), y1 = hAt(x1, zf);
    const inPortal = x0 >= -ph - 1e-6 && x1 <= ph + 1e-6;
    const fc = shade(rockC, 0.9 + (i % 2) * 0.08);
    if (inPortal) ts.quad(fc, [x0, pTop, zf], [x1, pTop, zf], [x1, y1, zf], [x0, y0, zf], [0, 0, -1]);
    else ts.quad(fc, [x0, 0, zf], [x1, 0, zf], [x1, y1, zf], [x0, y0, zf], [0, 0, -1]);
  }
  ts.flush(S, M, 0.08);
  // 박힌 바윗돌
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const r = ctx.rng;
  for (let k = 0; k < 9; k++) {
    const x = (r.next() * 2 - 1) * ex * 0.8;
    const z = zf + 0.4 + r.next() * (zb - zf - 1.5);
    if (Math.abs(x) < ph + 0.6 && z < zf + tunD + 0.6) continue;
    const s = 0.3 + r.next() * 0.45;
    S.add(geo, mul(M, T(x, hAt(x, z) - s * 0.3, z, r.next() * 3, r.next() * 3, 0, s * 1.3, s, s)), { color: shade(rockC, 0.8 + r.next() * 0.3), noise: 0.1 });
  }
  geo.dispose();
  // 갱도: 어두운 안벽·천장·바닥 + 나무 버팀목 틀
  const dark = '#1c1610';
  S.plane(2 * ph, pTop, mul(M, T(0, pTop / 2, zf + tunD, 0, Math.PI, 0)), { color: '#0c0906', noise: 0 });
  for (const sx of [1, -1]) S.plane(tunD, pTop, mul(M, T(sx * ph, pTop / 2, zf + tunD / 2, 0, -sx * Math.PI / 2, 0)), { color: dark, noise: 0.05 });
  S.plane(2 * ph, tunD, mul(M, T(0, pTop, zf + tunD / 2, Math.PI / 2, 0, 0)), { color: dark, noise: 0.05 });
  S.boxUp(2 * ph, 0.04, tunD, mul(M, T(0, 0, zf + tunD / 2)), { color: shade(earth, 0.6), noise: 0.06 });
  for (let k = 0; k < 4; k++) {
    const z = zf - 0.05 + k * (tunD / 3.4);
    const pw = k === 0 ? 0.24 : 0.16;
    for (const sx of [1, -1]) S.boxUp(pw, pTop, pw, mul(M, T(sx * (ph - pw / 2), 0, z)), { color: shade(wood, 1 - k * 0.12), noise: 0.06, shadeBottom: 0.2 });
    S.box(2 * ph + 0.1, pw, pw, mul(M, T(0, pTop - pw / 2, z)), { color: shade(wood, 0.95 - k * 0.12), noise: 0.06 });
  }
  // 들보 위 판재 + 입구 앞 버팀 쐐기
  S.box(2 * ph + 0.6, 0.12, 0.5, mul(M, T(0, pTop + 0.06, zf - 0.15)), { color: shade(wood, 0.85), noise: 0.06 });
  for (const sx of [1, -1]) beam(S, M, [sx * (ph + 0.9), 0, zf - 0.7], [sx * (ph + 0.05), 1.6, zf - 0.05], 0.14, 0.14, shade(wood, 0.8));
  // 광석 더미 + 버린 돌무더기
  orePile(ctx, mul(M, T(ex * 0.62, 0, zf - 2.4)), 1.0);
  ctx.col(M, [ex * 0.62, 0.3, zf - 2.4], [1.1, 0.3, 0.95], null, 'floor');
  orePile(ctx, mul(M, T(-ex * 0.55, 0, zf - 1.6)), 0.7);
  ctx.col(M, [-ex * 0.55, 0.2, zf - 1.6], [0.8, 0.2, 0.7], null, 'floor');
  // 충돌체: 흙더미 (갱도 비움)
  const hC = hAt(0, zf + 1.2);
  ctx.col(M, [-(ph + ex) / 2, Hm * 0.32, (zf + zb) / 2 - 0.4], [(ex - ph) / 2, Hm * 0.32, (zb - zf) / 2 - 0.4], null, 'solid');
  ctx.col(M, [(ph + ex) / 2, Hm * 0.32, (zf + zb) / 2 - 0.4], [(ex - ph) / 2, Hm * 0.32, (zb - zf) / 2 - 0.4], null, 'solid');
  ctx.col(M, [0, (pTop + hC) / 2, zf + tunD / 2], [ph, Math.max(0.1, (hC - pTop) / 2), tunD / 2], null, 'solid');
  ctx.col(M, [0, Hm * 0.38, (zf + tunD + zb) / 2], [ph, Hm * 0.38, Math.max(0.2, (zb - zf - tunD) / 2)], null, 'solid');
  for (const sx of [1, -1]) ctx.col(M, [sx * (ph - 0.1), pTop / 2, zf + tunD / 2], [0.1, pTop / 2, tunD / 2], null, 'solid');
  ctx.door(M, 0, zf - 0.8, Math.PI, 'gate');
  ctx.post.push((root) => {
    // 갱도 입구 = -Z 쪽. 안쪽 끝 (막힌 벽) 좌표
    root.userData.entrance = { x: 0, z: r4(zf), yaw: r4(Math.PI), width: 2 * ph, height: pTop, depth: tunD };
  });
  return { footprint: [2 * ex, zb - zf + 3.4], eave: pTop, ridge: Hm };
}

function bWaegwanHouse(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const w = Math.max(8, num(p.w, 14));
  const d = Math.max(6, num(p.d, 9));
  const eave = num(p.h, 2.6);
  const ridge = 4.6 + (eave - 2.6);
  const plank = '#5a4632';
  const L = houseCore(ctx, M, {
    w, d, plinth: 0.45, inset: 0.45, veranda: 1.1, maruH: 0.15, ov: 0.95, ovSide: 0.7, eave, ridge, cap: 0.32,
    roof: 'gable', lift: 0.06, wall: plank, wallNoise: 0.05, pillar: '#3e2e20', frame: '#2e2218', bay: 1.8,
    roofColors: ['#3a3d42', '#2a2c30'], gableColor: '#e6dfcc', midBand: false, doorKind: 'house', stepsW: 1.6,
  });
  const S = ctx.std;
  // 툇마루(엔가와) 앞으로 내민 판 + 받침
  S.boxUp(2 * L.hx + 0.3, 0.08, 0.5, mul(M, T(0, L.maruY - 0.08, L.hz + 0.2)), { color: shade(pal('wood', '#6b4a2b'), 1.25), noise: 0.04 });
  for (let i = 0; i <= 6; i++) S.boxUp(0.09, L.maruY - 0.08, 0.09, mul(M, T(-L.hx + (2 * L.hx * i) / 6, 0, L.hz + 0.38)), { color: '#3e2e20' });
  ctx.col(M, [0, L.maruY - 0.04, L.hz + 0.2], [L.hx + 0.15, 0.04, 0.25], null, 'floor');
  // 미닫이 창호 (칸마다 두 짝, 가는 살)
  const nb = L.xs.length - 1;
  const doorH = L.wallTop - L.maruY - 0.35;
  for (let i = 0; i < nb; i++) {
    const x0 = L.xs[i], bw = L.xs[i + 1] - x0;
    const lw = (bw - 0.16) / 2;
    for (let k = 0; k < 2; k++) paperPanel(ctx, M, x0 + 0.08 + lw * (k + 0.5) + (k ? -0.03 : 0.03), L.maruY + 0.03, L.coreFront + (k ? 0.03 : 0), lw, doorH, 0, '#3a2a1e');
  }
  // 판벽 덧댐 (가로 비늘판 느낌)
  const hgt = L.wallTop - L.floorY;
  for (let k = 1; k < 6; k++) {
    const y = L.floorY + (hgt * k) / 6;
    S.plane(2 * L.hx, 0.04, mul(M, T(0, y, -L.hz - 0.02, 0, Math.PI, 0)), { color: shade(plank, 0.65) });
    for (const sx of [1, -1]) S.plane(L.coreFront + L.hz, 0.04, mul(M, T(sx * (L.hx + 0.02), y, (L.coreFront - L.hz) / 2, 0, (sx * Math.PI) / 2, 0)), { color: shade(plank, 0.65) });
  }
  paperPanel(ctx, M, 0, L.floorY + 1.0, -L.hz, 1.2, 0.7, Math.PI, '#3a2a1e');
  plaqueIf(ctx, M, p, L.wallTop - 0.35, L.hz + 0.14);
  return { footprint: [w, d], eave, ridge };
}

function bQingShop(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const W = Math.max(6, num(p.w, 10));
  const D = Math.max(5, num(p.d, 7));
  const S = ctx.std;
  const plank = '#6e5238';
  const dark = '#3a2a1c';
  const bodyD = D - 2.0;
  const bz = -D / 2 + bodyD / 2;
  const Mb = mul(M, T(0, 0, bz));
  const plinth = 0.25;
  const hx = W / 2 - 0.3, hz = bodyD / 2 - 0.3;
  const eave = num(p.h, 3.0);
  S.boxUp(W, plinth + 1.2, bodyD, mul(Mb, T(0, -1.2, 0)), { color: '#8a8478', noise: 0.07, shadeBottom: 0.35 });
  ctx.col(Mb, [0, (plinth - 1.2) / 2, 0], [W / 2, (plinth + 1.2) / 2, bodyD / 2], null, 'floor');
  const rs: RoofSpec = { type: 'gable', ex: W / 2 + 0.2, ez: hz + 0.7, y0: eave, y1: eave + 1.5, cap: 0.36, lift: 0.12, colorA: '#56595c', colorB: '#44474a' };
  const wallTop = roofWallTop(rs, hx, hz);
  rs.gableWall = { hx, hz, yTop: wallTop - 0.01, color: plank };
  // 뒤·옆 판벽
  S.boxUp(2 * hx, wallTop - plinth, 0.14, mul(Mb, T(0, plinth, -hz)), { color: plank, noise: 0.06 });
  for (const sx of [1, -1]) S.boxUp(0.14, wallTop - plinth, 2 * hz, mul(Mb, T(sx * hx, plinth, 0)), { color: plank, noise: 0.06 });
  for (const sx of [1, -1]) for (const sz of [1, -1]) pillar(ctx, Mb, sx * hx, sz * hz, plinth, wallTop, 0.13, dark);
  // 가게 앞: 열린 칸 + 판매대 + 안쪽 어둠 + 위 들창 판
  S.plane(2 * hx - 0.2, wallTop - plinth, mul(Mb, T(0, plinth + (wallTop - plinth) / 2, -hz + 0.08)), { color: '#24180f', noise: 0.02 });
  S.boxUp(2 * hx - 1.4, 0.95, 0.6, mul(Mb, T(-0.6, plinth, hz - 0.3)), { color: shade(plank, 1.1), noise: 0.05, shadeBottom: 0.2 });
  S.boxUp(2 * hx - 1.3, 0.05, 0.7, mul(Mb, T(-0.6, plinth + 0.95, hz - 0.3)), { color: shade(plank, 1.3), noise: 0.03 });
  S.boxUp(2 * hx, 0.5, 0.12, mul(Mb, T(0, wallTop - 0.5, hz)), { color: dark, noise: 0.05 });
  // 비단 두루마리·상자 (판매대 위)
  const silk = ['#a8322a', '#2b5a8a', '#c9a227', '#3d6b5a', '#7a3a6a'];
  for (let k = 0; k < 5; k++) S.cylinder(0.08, 0.08, 0.5, 6, mul(Mb, T(-hx + 1.0 + k * 0.55, plinth + 1.06, hz - 0.3, 0, 0, Math.PI / 2)), { color: silk[k], noise: 0.03 });
  for (let k = 0; k < 3; k++) S.boxUp(0.5, 0.35, 0.4, mul(Mb, T(-hx + 0.6 + k * 0.6, plinth, -hz + 0.45)), { color: shade('#8a5a32', 0.9 + k * 0.08), noise: 0.05 });
  roof(ctx, Mb, rs);
  ctx.col(Mb, [0, (eave - 0.1 - 1.2) / 2, -0.05], [hx, (eave - 0.1 + 1.2) / 2, hz - 0.35], null, 'solid');
  ctx.col(Mb, [-0.6, plinth + 0.5, hz - 0.3], [hx - 0.7, 0.5, 0.33], null, 'solid');
  // 천막 차양 (처마에서 앞 기둥 둘로)
  const zf = D / 2 - 0.15;
  const az = bz + hz + 0.1;
  const yA = wallTop - 0.1, yB = 2.15;
  const canvas = '#cdbf9e';
  const aw = W - 0.6;
  for (const sx of [1, -1]) {
    S.cylinder(0.05, 0.06, yB, 5, mul(M, T(sx * (aw / 2), yB / 2, zf)), { color: dark }, true);
    ctx.col(M, [sx * (aw / 2), yB / 2, zf], [0.07, yB / 2, 0.07], null, 'solid');
    beam(S, M, [sx * (aw / 2), yB + 0.05, zf], [sx * (aw / 2) * 1.08, 0, zf + 0.9], 0.015, 0.015, '#4a3a28', 0);
  }
  const ts = new TriSink();
  const nA = 6;
  for (let i = 0; i < nA; i++) {
    const x0 = -aw / 2 + (aw * i) / nA, x1 = -aw / 2 + (aw * (i + 1)) / nA;
    const sag = 0.08;
    const c = i % 2 ? canvas : shade(canvas, 0.9);
    ts.quad(c, [x0, yA, az], [x1, yA, az], [x1, yB + sag, zf], [x0, yB + sag, zf], UP);
    ts.quad(shade(c, 0.8), [x0, yA, az], [x0, yB + sag, zf], [x1, yB + sag, zf], [x1, yA, az], DOWN);
    // 앞 늘어진 자락
    ts.quad(shade(c, 0.95), [x0, yB + sag, zf], [x1, yB + sag, zf], [x1, yB - 0.22, zf + 0.02], [x0, yB - 0.22, zf + 0.02], [0, 0, 1]);
    ts.quad(shade(c, 0.8), [x0, yB + sag, zf], [x0, yB - 0.22, zf + 0.02], [x1, yB - 0.22, zf + 0.02], [x1, yB + sag, zf], [0, 0, -1]);
  }
  ts.flush(S, M, 0.03);
  // 붉은 간판 천 (차양 기둥에 세로로)
  const text = typeof p.text === 'string' && p.text ? p.text : '주단';
  const mat = redSignMaterial(text);
  const aspect = (mat.userData.aspect as number) || 0.5;
  const sw = 0.5, sh = Math.min(1.6, sw / aspect);
  textPlane(ctx, M, mat, sw, sh, T(aw / 2 - 0.35, yB - 0.3 - sh / 2, zf + 0.06), 'qing_sign', true);
  S.box(sw + 0.08, 0.04, 0.04, mul(M, T(aw / 2 - 0.35, yB - 0.28, zf + 0.05)), { color: dark });
  ctx.door(M, 1.6, D / 2 + 0.5, 0, 'shop');
  return { footprint: [W, D], eave, ridge: eave + 1.5 + 0.36 };
}

function bWatchHut(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const S = ctx.std;
  const wood = pal('wood', '#6b4a2b');
  const th = pal('thatchOld', '#a68a52');
  const hw = Math.max(1.0, num(p.w, 2.4) / 2);
  const deck = Math.max(1.6, num(p.h, 2.8));
  const top = deck + 2.0;
  for (const sx of [1, -1]) for (const sz of [1, -1]) {
    S.cylinder(0.08, 0.1, top, 5, mul(M, T(sx * hw, top / 2, sz * hw)), { color: shade(wood, 0.95), shadeBottom: 0.2 }, true);
    ctx.col(M, [sx * hw, top / 2, sz * hw], [0.1, top / 2, 0.1], null, 'solid');
  }
  // 버팀 X자
  for (const sz of [1, -1]) {
    beam(S, M, [-hw, 0.3, sz * hw], [hw, deck - 0.2, sz * hw], 0.06, 0.06, shade(wood, 0.85));
    beam(S, M, [hw, 0.3, sz * hw], [-hw, deck - 0.2, sz * hw], 0.06, 0.06, shade(wood, 0.85));
  }
  // 망루 바닥 + 난간
  S.boxUp(2 * hw + 0.4, 0.12, 2 * hw + 0.4, mul(M, T(0, deck - 0.12, 0)), { color: shade(wood, 1.15), noise: 0.05 });
  ctx.col(M, [0, deck - 0.06, 0], [hw + 0.2, 0.06, hw + 0.2], null, 'floor');
  for (const [ax, az, bx, bz] of [[-1, 1, 1, 1], [-1, -1, 1, -1], [-1, -1, -1, 1], [1, -1, 1, 0.2]] as [number, number, number, number][]) {
    beam(S, M, [ax * (hw + 0.15), deck + 0.85, az * (hw + 0.15)], [bx * (hw + 0.15), deck + 0.85, bz * (hw + 0.15)], 0.06, 0.06, wood);
    beam(S, M, [ax * (hw + 0.15), deck + 0.4, az * (hw + 0.15)], [bx * (hw + 0.15), deck + 0.4, bz * (hw + 0.15)], 0.05, 0.05, wood);
    const along = Math.abs(bx - ax) > 0;
    const len = (along ? Math.abs(bx - ax) : Math.abs(bz - az)) * (hw + 0.15);
    ctx.col(M, [((ax + bx) / 2) * (hw + 0.15), deck + 0.45, ((az + bz) / 2) * (hw + 0.15)], along ? [len / 2, 0.45, 0.05] : [0.05, 0.45, len / 2], null, 'solid');
  }
  // 사다리 (오른쪽 +X 면, 뒤쪽)
  const lx = hw + 0.35;
  const lz0 = 0.15;
  const tilt = 0.22;
  for (const dz of [-0.22, 0.22]) beam(S, M, [lx + Math.tan(tilt) * deck, 0, lz0 + dz], [lx, deck + 0.4, lz0 + dz], 0.06, 0.06, shade(wood, 1.05));
  for (let k = 1; k <= Math.floor(deck / 0.35); k++) {
    const y = k * 0.35;
    const x = lx + Math.tan(tilt) * (deck - y);
    S.box(0.04, 0.04, 0.5, mul(M, T(x, y, lz0)), { color: shade(wood, 1.1) });
  }
  ctx.col(M, [lx + Math.tan(tilt) * deck / 2, deck / 2, lz0], [0.12, deck / 2, 0.28], [0, 0, tilt], 'ledge');
  // 초가 지붕
  roof(ctx, M, { type: 'hip', ex: hw + 0.55, ez: hw + 0.55, y0: top - 0.15, y1: top + 0.9, thatch: true, cap: 0.16, hipRun: hw + 0.4, colorA: th, colorB: shade(th, 0.92) });
  return { footprint: [2 * hw + 1.2, 2 * hw + 0.6], eave: top - 0.15, ridge: top + 1.06 };
}

function bTongunjeong(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const W = Math.max(9, num(p.w, 12));
  const D = Math.max(8, num(p.d, 10));
  const BH = Math.max(1.5, num(p.baseHeight, 3.0));
  const S = ctx.std;
  const rng = ctx.rng;
  const g1 = pal('granite', '#b3ada2');
  // 높은 석축 (돌 줄눈 단)
  const nC = Math.max(3, Math.round(BH / 0.5));
  for (let k = 0; k < nC; k++) {
    const y0 = k === 0 ? -1.0 : (BH * k) / nC;
    const y1 = (BH * (k + 1)) / nC;
    const inset = k * 0.04;
    S.boxUp(W - inset, y1 - y0, D - inset, mul(M, T(0, y0, 0)), { color: shade(g1, 0.88 + rng.next() * 0.14), noise: 0.07, shadeBottom: k === 0 ? 0.3 : 0.05 });
  }
  ctx.col(M, [0, (BH - 1.0) / 2, 0], [W / 2, (BH + 1.0) / 2, D / 2], null, 'floor');
  // 석축 위 낮은 돌난간 (계단 자리 비움)
  const pr = 0.5, pt = 0.3;
  const gap = 1.3;
  const segs: [number, number, number, number][] = [[-W / 2, -D / 2, W / 2, -D / 2], [-W / 2, -D / 2, -W / 2, D / 2], [W / 2, -D / 2, W / 2, D / 2], [-W / 2, D / 2, -gap, D / 2], [gap, D / 2, W / 2, D / 2]];
  for (const [ax, az, bx, bz] of segs) {
    const along = Math.abs(bx - ax) > 0.01;
    const len = along ? Math.abs(bx - ax) : Math.abs(bz - az);
    const cx = (ax + bx) / 2 - (along ? 0 : Math.sign(ax) * pt / 2);
    const cz = (az + bz) / 2 - (along ? Math.sign(az) * pt / 2 : 0);
    S.boxUp(along ? len : pt, pr, along ? pt : len, mul(M, T(cx, BH, cz)), { color: shade(g1, 0.95), noise: 0.05 });
    S.boxUp(along ? len + 0.04 : pt + 0.08, 0.06, along ? pt + 0.08 : len + 0.04, mul(M, T(cx, BH + pr, cz)), { color: shade(g1, 1.08) });
    ctx.col(M, [cx, BH + pr / 2, cz], along ? [len / 2, pr / 2, pt / 2] : [pt / 2, pr / 2, len / 2], null, 'solid');
  }
  steps(ctx, M, 0, D / 2, 2.4, BH, g1);
  // 정자 (석축 위)
  const pw = Math.min(W - 2.4, num(p.pavilionW, 8));
  const pd = Math.min(D - 2.4, num(p.pavilionD, 6));
  const Mp = mul(M, T(0, BH, -0.3));
  const pp: AssetParams = { w: pw, d: pd, h: num(p.h, 3.4), plaque: plaqueText(p, '통군정') };
  const dims = bPavilion(ctx, pp, Mp);
  const run = (Math.max(1, Math.ceil(BH / 0.18) - 1)) * 0.3 + 0.15;
  return { footprint: [W, D + 2 * run], eave: BH + dims.eave, ridge: BH + dims.ridge };
}

function bSanchae(ctx: Ctx, p: AssetParams, M: THREE.Matrix4): Dims {
  const W = Math.max(12, num(p.w, 20));
  const D = Math.max(10, num(p.d, 16));
  const th = pal('thatchOld', '#a68a52');
  const wood = pal('wood', '#6b4a2b');
  // 큰 초막 (뒤쪽)
  const hw = Math.min(W - 6, 11), hd = Math.min(D - 7, 6.5);
  const Mh = mul(M, T(0, 0, -D / 2 + 1.4 + hd / 2));
  const L = houseCore(ctx, Mh, {
    w: hw, d: hd, plinth: 0.2, inset: 0.45, veranda: 1.0, maruH: 0.2, ov: 0.75, eave: 2.3, ridge: 4.1,
    roof: 'hip', thatch: true, rope: true, ropeSpacing: 0.9, roofColors: [th, shade(th, 0.9)], ropeColor: shade(th, 0.6),
    wall: shade(pal('mud', '#b89466'), 0.82), wallNoise: 0.12, pillar: shade(wood, 0.9), frame: shade(wood, 0.8), bay: 2.6, noSteps: true,
  });
  for (let i = 0; i < L.xs.length - 1; i++) {
    const xm = (L.xs[i] + L.xs[i + 1]) / 2;
    plankPanel(ctx, Mh, xm, L.maruY + 0.04, L.coreFront, Math.min(1.1, (L.xs[i + 1] - L.xs[i]) * 0.5), Math.min(1.7, L.wallTop - L.maruY - 0.25), 0, shade(wood, 0.8));
  }
  plaqueIf(ctx, Mh, p, L.wallTop - 0.45, L.hz + 0.14);
  // 목책 울타리 (앞쪽 가운데 문 자리 비움)
  const gate = 3.2;
  const ph = 2.6;
  palisadeRun(ctx, mul(M, T(0, 0, -D / 2)), W, ph);
  for (const sx of [1, -1]) palisadeRun(ctx, mul(M, T(sx * W / 2, 0, 0, 0, sx * Math.PI / 2, 0)), D, ph);
  const fl = (W - gate) / 2;
  for (const sx of [1, -1]) palisadeRun(ctx, mul(M, T(sx * (gate / 2 + fl / 2), 0, D / 2, 0, Math.PI, 0)), fl, ph);
  // 문 기둥 + 횃대
  for (const sx of [1, -1]) {
    ctx.std.cylinder(0.16, 0.18, 3.4, 6, mul(M, T(sx * gate / 2, 1.5, D / 2)), { color: shade(wood, 0.85), shadeBottom: 0.2 }, true);
    ctx.col(M, [sx * gate / 2, 1.5, D / 2], [0.18, 1.8, 0.18], null, 'solid');
    torchStand(ctx, M, sx * (gate / 2 + 0.9), D / 2 + 0.8, 2.3);
  }
  beam(ctx.std, M, [-gate / 2 - 0.2, 3.1, D / 2], [gate / 2 + 0.2, 3.1, D / 2], 0.18, 0.18, shade(wood, 0.8));
  // 마당 횃대 둘 (본채 앞)
  for (const sx of [1, -1]) torchStand(ctx, M, sx * hw * 0.35, -D / 2 + 1.4 + hd + 1.4, 2.2);
  ctx.door(M, 0, D / 2 + 0.8, 0, 'gate');
  return { footprint: [W + 0.4, D + 0.4], eave: 2.3, ridge: 4.1 };
}

// ───────────────────────── 진입점 ─────────────────────────

export function buildBuilding(entry: AssetManifestEntry, params: AssetParams): THREE.Group {
  const style = String(entry.procedural.style ?? 'giwa');
  const seed = num(params.seed, hashStr(entry.assetId)) >>> 0;
  const ctx = new Ctx(seed);
  const M = new THREE.Matrix4();
  let dims: Dims;
  switch (style) {
    case 'haengnang': dims = bHaengnang(ctx, params, M); break;
    case 'choga': dims = bChoga(ctx, params, M); break;
    case 'jumak': dims = bJumak(ctx, params, M); break;
    case 'gibang': dims = bGibang(ctx, params, M); break;
    case 'gwana': dims = bGwana(ctx, params, M); break;
    case 'oksa': dims = bOksa(ctx, params, M); break;
    case 'samun': dims = bSamun(ctx, params, M); break;
    case 'daemun': dims = bDaemun(ctx, params, M); break;
    case 'jonggak': dims = bJonggak(ctx, params, M); break;
    case 'sungnyemun': dims = bSungnyemun(ctx, params, M); break;
    case 'warehouse': dims = bWarehouse(ctx, params, M); break;
    case 'pavilion': dims = bPavilion(ctx, params, M); break;
    case 'shed': dims = bShed(ctx, params, M); break;
    case 'jeju_choga': dims = bJejuChoga(ctx, params, M); break;
    case 'eupseong_gate': dims = bEupseongGate(ctx, params, M); break;
    case 'gamyeong': dims = bGamyeong(ctx, params, M); break;
    case 'station': dims = bStation(ctx, params, M); break;
    case 'jochang': dims = bJochang(ctx, params, M); break;
    case 'mine_entrance': dims = bMineEntrance(ctx, params, M); break;
    case 'waegwan_house': dims = bWaegwanHouse(ctx, params, M); break;
    case 'qing_shop': dims = bQingShop(ctx, params, M); break;
    case 'watch_hut': dims = bWatchHut(ctx, params, M); break;
    case 'tongunjeong': dims = bTongunjeong(ctx, params, M); break;
    case 'sanchae': dims = bSanchae(ctx, params, M); break;
    case 'palace_hall': dims = bPalaceHall(ctx, params, M); break;
    case 'shrine_hall': dims = bShrineHall(ctx, params, M); break;
    case 'giwa':
    default: dims = bGiwa(ctx, params, M); break;
  }
  const root = ctx.finish(entry.assetId, dims.footprint, dims.eave, dims.ridge);
  for (const fn of ctx.post) fn(root);
  return root;
}
