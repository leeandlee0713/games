import * as THREE from 'three';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { AssetManifestEntry } from '../../../core/types';
import type { ImpostorResource } from '../IAssetProvider';
import { weld } from '../../MeshTools';
import { MeshBuilder, T } from './MeshBuilder';
import { MAT } from './Materials';

/**
 * 절차적 조선 인물 — 강체 스키닝 SkinnedMesh.
 * 모든 지오메트리는 "표준 남성(1.68 m)" 좌표로 만든 뒤 체형별 배율로 늘립니다.
 * 바인드 포즈: 모든 본 회전 = 항등(이동만), 팔은 몸 옆으로 곧게 내림.
 */

// ───────────────────────── 골격 ─────────────────────────

export const BONE_NAMES = [
  'root', 'hips', 'spine', 'chest', 'neck', 'head',
  'shoulderL', 'armL_up', 'armL_lo', 'handL',
  'shoulderR', 'armR_up', 'armR_lo', 'handR',
  'legL_up', 'legL_lo', 'footL',
  'legR_up', 'legR_lo', 'footR',
] as const;
export type BoneName = (typeof BONE_NAMES)[number];

export const BI = {
  root: 0, hips: 1, spine: 2, chest: 3, neck: 4, head: 5,
  shoulderL: 6, armL_up: 7, armL_lo: 8, handL: 9,
  shoulderR: 10, armR_up: 11, armR_lo: 12, handR: 13,
  legL_up: 14, legL_lo: 15, footL: 16,
  legR_up: 17, legR_lo: 18, footR: 19,
} as const;

export const BONE_PARENT: readonly number[] = [-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 3, 10, 11, 12, 1, 14, 15, 1, 17, 18];

/** 표준 남성 바인드 포즈의 본 월드 위치 (발바닥 중심 원점, +X = 왼쪽) */
const REST: readonly [number, number, number][] = [
  [0, 0, 0], // root
  [0, 0.95, 0], // hips
  [0, 1.05, 0], // spine
  [0, 1.25, 0], // chest
  [0, 1.45, 0], // neck
  [0, 1.53, 0], // head
  [0.07, 1.42, 0], // shoulderL
  [0.19, 1.42, 0], // armL_up
  [0.19, 1.13, 0], // armL_lo
  [0.19, 0.83, 0], // handL (손바닥 중심)
  [-0.07, 1.42, 0],
  [-0.19, 1.42, 0],
  [-0.19, 1.13, 0],
  [-0.19, 0.83, 0],
  [0.095, 0.9, 0], // legL_up
  [0.095, 0.49, 0], // legL_lo
  [0.095, 0.085, 0], // footL
  [-0.095, 0.9, 0],
  [-0.095, 0.49, 0],
  [-0.095, 0.085, 0],
];

const Y_HIPS = 0.95;
const Y_SPINE = 1.05;
const Y_CHEST = 1.25;
/** 머리 중심 높이 / 반지름 */
const HC = 1.585;
const HR = 0.098;

/** male_burly: 장정(경강 무뢰배) · male_big: 두목급 · male_huge: 거구 두목(마포패) */
export type BodyType = 'male' | 'female' | 'male_stout' | 'male_burly' | 'male_big' | 'male_huge';
const BODY_TYPES: readonly BodyType[] = ['male', 'female', 'male_stout', 'male_burly', 'male_big', 'male_huge'];

export const BODY_HEIGHT: Record<BodyType, number> = { male: 1.68, female: 1.58, male_stout: 1.72, male_burly: 1.74, male_big: 1.83, male_huge: 1.85 };
const BODY_WIDTH: Record<BodyType, number> = { male: 1, female: 0.9, male_stout: 1.13, male_burly: 1.12, male_big: 1.1, male_huge: 1.2 };
const BODY_DEPTH: Record<BodyType, number> = { male: 1, female: 0.95, male_stout: 1.08, male_burly: 1.1, male_big: 1.08, male_huge: 1.16 };

// ───────────────────────── 사양 해석 ─────────────────────────

export interface CharSpec {
  body: BodyType;
  hair: string;
  hat: string;
  outfit: string;
  colors: Record<string, string>;
  gear: string[];
  /** 매니페스트가 accent 색을 직접 지정했는지 */
  accentDefined: boolean;
  /** 수염: undefined = 쓰개·옷으로 자동 판단, false = 없음(변장한 주인공), true = 있음 */
  beard?: boolean;
}

const DEFAULT_COLORS: Record<string, string> = {
  top: '#d8cfb8', bottom: '#cfc5ae', belt: '#6d5a40', legwrap: '#e8e2d2', shoes: '#8a6a3e',
  skin: '#d6a57c', hair: '#15120e', hat: '#1b1b1d', accent: '#b83227', stud: '#c9a54a', flag: '#c9a227',
  band: '#f4f2ea', trim: '#d9b44a',
};

export function characterVariantCount(entry: AssetManifestEntry | undefined): number {
  if (!entry) return 1;
  const v = entry.procedural.variants;
  return 1 + (Array.isArray(v) ? v.length : 0);
}

export function resolveCharSpec(entry: AssetManifestEntry, variant = 0): CharSpec {
  const p = entry.procedural as Record<string, unknown>;
  const body = (BODY_TYPES.includes(String(p.body) as BodyType) ? p.body : 'male') as BodyType;
  const colors: Record<string, string> = { ...DEFAULT_COLORS, ...((p.colors as Record<string, string>) ?? {}) };
  if (!(p.colors as Record<string, string> | undefined)?.sleeve) colors.sleeve = colors.top;
  let hat = typeof p.hat === 'string' ? p.hat : 'none';
  const variants = Array.isArray(p.variants) ? (p.variants as Record<string, string>[]) : [];
  const vi = Math.floor(variant);
  if (vi > 0 && vi <= variants.length) {
    const ov = variants[vi - 1];
    for (const k of Object.keys(ov)) {
      const val = ov[k];
      if (typeof val !== 'string') continue;
      if (k === 'hat' && !val.startsWith('#')) hat = val;
      else colors[k] = val;
    }
  }
  return {
    body,
    hair: typeof p.hair === 'string' ? p.hair : body === 'female' ? 'jjok' : 'sangtu',
    hat,
    outfit: typeof p.outfit === 'string' ? p.outfit : body === 'female' ? 'jeogori_chima' : 'jeogori_baji',
    colors,
    gear: Array.isArray(p.gear) ? (p.gear as string[]) : [],
    accentDefined: typeof (p.colors as Record<string, string> | undefined)?.accent === 'string',
    beard: typeof p.beard === 'boolean' ? p.beard : undefined,
  };
}

// ───────────────────────── 색 도우미 ─────────────────────────

const _c = new THREE.Color();
function shade(hex: string, k: number): string {
  _c.set(hex).multiplyScalar(k);
  _c.r = Math.min(1, _c.r);
  _c.g = Math.min(1, _c.g);
  _c.b = Math.min(1, _c.b);
  return '#' + _c.getHexString();
}

const WHITE_COLLAR = '#f2efe6';
const WOOD = '#7a5a36';
const WOOD_DARK = '#4e3820';

// ───────────────────────── 스키닝 가중치 패치 ─────────────────────────

interface WeightMark {
  s: number;
  e: number;
  /** 아랫단이 다리를 따라가는 정도 (0 = 골반 고정) */
  legK: number;
}

function garmentWeights(x: number, y: number, legK: number, out: number[]): void {
  // out = [i0, i1, i2, i3, w0, w1, w2, w3]
  out.fill(0);
  if (y >= Y_CHEST) {
    out[0] = BI.chest; out[4] = 1;
  } else if (y >= Y_SPINE) {
    const t = (y - Y_SPINE) / (Y_CHEST - Y_SPINE);
    out[0] = BI.chest; out[4] = t;
    out[1] = BI.spine; out[5] = 1 - t;
  } else if (y >= Y_HIPS) {
    const t = (y - Y_HIPS) / (Y_SPINE - Y_HIPS);
    out[0] = BI.spine; out[4] = t;
    out[1] = BI.hips; out[5] = 1 - t;
  } else {
    const top = Y_HIPS - 0.06;
    const tl = Math.max(0, Math.min(1, (top - y) / top)) * legK;
    const side = Math.max(0, Math.min(1, 0.5 + x / 0.14));
    out[0] = BI.hips; out[4] = 1 - tl;
    out[1] = BI.legL_up; out[5] = tl * side;
    out[2] = BI.legR_up; out[6] = tl * (1 - side);
  }
}

function patchWeights(geo: THREE.BufferGeometry, marks: WeightMark[]): void {
  const P = geo.getAttribute('position') as THREE.BufferAttribute;
  const SI = geo.getAttribute('skinIndex') as THREE.BufferAttribute;
  const SW = geo.getAttribute('skinWeight') as THREE.BufferAttribute;
  const w = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const m of marks) {
    for (let i = m.s; i < m.e; i++) {
      garmentWeights(P.getX(i), P.getY(i), m.legK, w);
      SI.setXYZW(i, w[0], w[1], w[2], w[3]);
      SW.setXYZW(i, w[4], w[5], w[6], w[7]);
    }
  }
  SI.needsUpdate = true;
  SW.needsUpdate = true;
}

// ───────────────────────── 조립 도우미 ─────────────────────────

interface Ctx {
  mb: MeshBuilder;
  marks: WeightMark[];
  c: Record<string, string>;
  spec: CharSpec;
}

/** y0~y1 사이 원기둥 (타원 단면) */
function tube(
  cx: Ctx, rTop: number, rBot: number, y0: number, y1: number, seg: number, color: string, bone: number,
  o: { sx?: number; sz?: number; open?: boolean; x?: number; z?: number; noise?: number; shadeBottom?: number } = {},
): void {
  const h = y1 - y0;
  if (o.open && h > 0.35 && rBot - rTop > 0.03) {
    // 도포·두루마기·치마 자락: 아래로 갈수록 깊어지는 주름과 부푼 옆선
    const sx = o.sx ?? 1, sz = o.sz ?? 0.72;
    const full = rBot - rTop > 0.18;
    const n = full ? 6 : 4;
    const pts: [number, number, number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const t = 1 - i / n;
      const r = rTop + (rBot - rTop) * (t + (full ? 0.75 : 0.3) * t * t * (1 - t));
      pts.push([y0 + (h * i) / n, o.z ?? 0, r * sx, r * sz]);
    }
    cx.mb.sweep(pts, full ? 44 : 36, T(o.x ?? 0, 0, 0), { color, bone, noise: o.noise ?? 0.04, shadeBottom: o.shadeBottom }, { caps: false, folds: full ? [11, 0.055] : [8, 0.05] });
    return;
  }
  cx.mb.cylinder(rTop, rBot, h, seg, T(o.x ?? 0, (y0 + y1) / 2, o.z ?? 0, 0, 0, 0, o.sx ?? 1, 1, o.sz ?? 0.72), {
    color, bone, noise: o.noise ?? 0.04, shadeBottom: o.shadeBottom,
  }, o.open ?? false);
}

/** 어깨: 목에서 팔로 비스듬히 흘러내리는 선 */
function shoulders(cx: Ctx, w: number, h: number, d: number, y: number, color: string, noise = 0.03): void {
  const r = w / 2;
  cx.mb.sweep([
    [y - h * 1.6, 0, r * 0.74, d * 0.68],
    [y - h * 0.7, 0, r * 0.85, d * 0.64],
    [y - h * 0.05, 0, r * 0.89, d * 0.55],
    [y + h * 0.28, 0, r * 0.77, d * 0.49],
    [y + h * 0.62, 0, r * 0.46, d * 0.42],
    [y + h * 0.95, 0, r * 0.24, d * 0.36],
  ], 16, T(), { color, bone: BI.chest, noise });
}

/** 의복: fn 으로 추가한 정점을 몸통/다리 혼합 가중치로 다시 칠함 */
function garment(cx: Ctx, legK: number, fn: () => void): void {
  const s = cx.mb.vertexCount;
  fn();
  cx.marks.push({ s, e: cx.mb.vertexCount, legK });
}

/** 주름치마(철릭) — 지그재그 반지름의 열린 원뿔대 */
function pleatedSkirt(cx: Ctx, rTop: number, rBot: number, y0: number, y1: number, n: number, color: string, sz = 0.78): void {
  const v: number[] = [];
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    const k0 = i % 2 === 0 ? 1.07 : 0.95;
    const k1 = (i + 1) % 2 === 0 ? 1.07 : 0.95;
    const tx0 = Math.sin(a0) * rTop, tz0 = Math.cos(a0) * rTop * sz;
    const tx1 = Math.sin(a1) * rTop, tz1 = Math.cos(a1) * rTop * sz;
    const bx0 = Math.sin(a0) * rBot * k0, bz0 = Math.cos(a0) * rBot * k0 * sz;
    const bx1 = Math.sin(a1) * rBot * k1, bz1 = Math.cos(a1) * rBot * k1 * sz;
    // 바깥을 보도록 반시계
    v.push(tx0, y1, tz0, bx0, y0, bz0, bx1, y0, bz1);
    v.push(tx0, y1, tz0, bx1, y0, bz1, tx1, y1, tz1);
  }
  cx.mb.tris(v, new THREE.Matrix4(), { color, bone: BI.hips, noise: 0.06, shadeBottom: 0.15 });
}

/** 사다리꼴 판 (전복 앞뒤 자락) */
function panel(cx: Ctx, wTop: number, wBot: number, yTop: number, yBot: number, zTop: number, zBot: number, th: number, color: string): void {
  const a = wTop / 2, b = wBot / 2;
  const f = th / 2;
  const s = Math.sign(zTop) || 1;
  // 앞면(바깥) 4점, 뒷면(안) 4점
  const o = [[-a, yTop, zTop + f * s], [a, yTop, zTop + f * s], [b, yBot, zBot + f * s], [-b, yBot, zBot + f * s]];
  const i = [[-a, yTop, zTop - f * s], [a, yTop, zTop - f * s], [b, yBot, zBot - f * s], [-b, yBot, zBot - f * s]];
  const v: number[] = [];
  const q = (p0: number[], p1: number[], p2: number[], p3: number[]) => {
    v.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
  };
  if (s > 0) {
    q(o[3], o[2], o[1], o[0]);
    q(i[0], i[1], i[2], i[3]);
    q(o[0], o[1], i[1], i[0]);
    q(o[2], o[3], i[3], i[2]);
    q(o[1], o[2], i[2], i[1]);
    q(o[3], o[0], i[0], i[3]);
  } else {
    q(o[0], o[1], o[2], o[3]);
    q(i[3], i[2], i[1], i[0]);
    q(i[0], i[1], o[1], o[0]);
    q(i[2], i[3], o[3], o[2]);
    q(i[1], i[2], o[2], o[1]);
    q(i[3], i[0], o[0], o[3]);
  }
  cx.mb.tris(v, new THREE.Matrix4(), { color, bone: BI.hips, noise: 0.04, shadeBottom: 0.12 });
}

// ───────────────────────── 부위 ─────────────────────────

function buildHead(cx: Ctx): void {
  const { mb, c, spec } = cx;
  const skin = c.skin;
  const dark = shade(skin, 0.84);
  // 턱에서 정수리까지 이어지는 얼굴
  const slim = spec.body === 'female' ? 0.93 : 1;
  mb.sweep([
    [HC - 0.112, 0.044, 0.02 * slim, 0.018],
    [HC - 0.1, 0.034, 0.042 * slim, 0.042],
    [HC - 0.076, 0.02, 0.062 * slim, 0.066],
    [HC - 0.044, 0.01, 0.077 * slim, 0.083],
    [HC - 0.008, 0.005, 0.087, 0.093],
    [HC + 0.028, 0.002, 0.0895, 0.0965],
    [HC + 0.06, -0.002, 0.078, 0.083],
    [HC + 0.086, -0.008, 0.053, 0.057],
    [HC + 0.1, -0.01, 0.022, 0.026],
  ], 16, T(), { color: skin, bone: BI.head, noise: 0.015 });
  // 코: 콧대에서 콧방울로 넓어짐
  mb.sweep([[HC - 0.034, 0.1, 0.0145, 0.012], [HC - 0.024, 0.104, 0.013, 0.0145], [HC + 0.002, 0.097, 0.008, 0.011], [HC + 0.022, 0.09, 0.006, 0.007]], 8, T(), { color: shade(skin, 0.96), bone: BI.head, noise: 0 });
  // 입
  mb.box(0.034, 0.007, 0.012, T(0, HC - 0.058, 0.086), { color: shade(skin, 0.62), bone: BI.head, noise: 0 });
  mb.box(0.026, 0.008, 0.012, T(0, HC - 0.066, 0.083), { color: spec.body === 'female' ? '#b0554a' : shade(skin, 0.8), bone: BI.head, noise: 0 });
  for (const sx of [-1, 1]) {
    // 눈두덩·눈·눈썹·귀
    mb.sphere(0.0135, 8, 6, T(sx * 0.034, HC + 0.009, 0.0835, 0, sx * 0.3, 0, 1.25, 0.72, 0.8), { color: '#e9e2d6', bone: BI.head, noise: 0 });
    mb.sphere(0.0068, 7, 5, T(sx * 0.033, HC + 0.009, 0.0925, 0, 0, 0, 1, 1.05, 0.6), { color: '#1a1410', bone: BI.head, noise: 0 });
    mb.box(0.032, 0.0055, 0.01, T(sx * 0.034, HC + 0.0195, 0.0915, 0, sx * 0.3, -sx * 0.06), { color: dark, bone: BI.head, noise: 0 });
    mb.box(0.034, 0.006, 0.01, T(sx * 0.036, HC + 0.034, 0.0915, 0, sx * 0.32, -sx * 0.1), { color: shade(c.hair, 0.9), bone: BI.head, noise: 0 });
    mb.sphere(0.019, 8, 6, T(sx * 0.09, HC - 0.008, -0.004, 0.12, sx * 0.4, 0, 0.42, 1.3, 0.85), { color: shade(skin, 0.94), bone: BI.head, noise: 0 });
  }
  mb.cylinder(0.042, 0.047, 0.13, 6, T(0, 1.47, 0), { color: skin, bone: BI.neck, noise: 0.02 });

  // 수염: 갓·초립·탕건 쓴 사내 (양반·별감·상인)
  const autoBeard = spec.hat === 'heuknip' || spec.hat === 'heuknip_worn' || spec.hat === 'choirip' || spec.hat === 'choirip_grand' || spec.hat === 'tangeon' || spec.outfit === 'cheollik';
  if (spec.body !== 'female' && (spec.beard ?? autoBeard)) {
    mb.sweep([[HC - 0.17, 0.082, 0.004, 0.004], [HC - 0.145, 0.078, 0.016, 0.011], [HC - 0.112, 0.068, 0.03, 0.019], [HC - 0.088, 0.066, 0.03, 0.022]], 9, T(), { color: c.hair, bone: BI.head, noise: 0 });
    for (const sx of [-1, 1]) mb.box(0.026, 0.0065, 0.012, T(sx * 0.017, HC - 0.0475, 0.0875, 0, sx * 0.25, -sx * 0.32), { color: c.hair, bone: BI.head, noise: 0 });
  }

  if (spec.gear.includes('scar')) {
    // 칼자국: 왼눈썹에서 뺨까지 비스듬한 흉터
    mb.box(0.007, 0.085, 0.006, T(0.036, HC - 0.005, 0.093, -0.12, 0, 0.42), { color: '#b4685a', bone: BI.head, noise: 0 });
    mb.box(0.005, 0.03, 0.005, T(0.05, HC - 0.012, 0.09, -0.12, 0, -0.9), { color: '#b4685a', bone: BI.head, noise: 0 });
  }

  // 머리카락
  const hat = spec.hat;
  const coverAll = hat === 'jangot' || hat === 'durumi' || (hat === 'suggeon' && spec.body === 'female');
  if (spec.hair === 'chonmage') {
    // 촌마게(왜관 상인): 정수리를 민 자리(맨살) + 옆·뒷머리 + 정수리에 앞으로 접어 얹은 작은 상투
    mb.dome(HR + 0.01, 7, 3, T(0, HC - 0.01, -0.02, -1.05, 0, 0, 0.98, 1.05, 1.0), { color: c.hair, bone: BI.head, noise: 0.03 });
    mb.box(0.026, 0.024, 0.11, T(0, HC + 0.098, -0.01, 0.12, 0, 0), { color: c.hair, bone: BI.head, noise: 0 });
    mb.box(0.034, 0.03, 0.03, T(0, HC + 0.088, -0.06), { color: c.hair, bone: BI.head, noise: 0 });
  } else if (!coverAll) {
    mb.dome(HR + 0.01, 7, 3, T(0, HC - 0.004, -0.008, -0.28, 0, 0, 0.97, 1.1, 1.03), { color: c.hair, bone: BI.head, noise: 0.03 });
  }
  if (spec.hair === 'queue') {
    // 변발: 뒤통수에서 등 가운데까지 땋아 늘인 머리 + 끝 댕기
    mb.box(0.034, 0.16, 0.026, T(0, HC - 0.1, -0.1, 0.18, 0, 0), { color: c.hair, bone: BI.head, noise: 0.03 });
    mb.box(0.03, 0.36, 0.024, T(0, 1.3, -0.15, 0.05, 0, 0), { color: c.hair, bone: BI.chest, noise: 0.03 });
    mb.box(0.026, 0.07, 0.03, T(0, 1.1, -0.16), { color: c.accent, bone: BI.chest, noise: 0 });
  }
  if (spec.hair === 'sangtu' && (hat === 'none' || hat === 'suggeon' || hat === 'durumi' || hat === 'headband' || hat === 'headcloth')) {
    mb.cylinder(0.022, 0.03, 0.065, 6, T(0, HC + 0.12, -0.01), { color: c.hair, bone: BI.head, noise: 0 });
  }
  if (spec.hair === 'jjok' && hat !== 'jangot') {
    mb.sphere(0.042, 5, 4, T(0, HC - 0.065, -0.092), { color: c.hair, bone: BI.head, noise: 0 });
    mb.box(0.12, 0.012, 0.012, T(0, HC - 0.065, -0.1), { color: c.accent, bone: BI.head, noise: 0 });
  }
  if (spec.hair === 'teure') {
    // 트레머리: 머리 위의 커다란 땋은 가체 관
    mb.torus(0.085, 0.046, 4, 10, T(0, HC + 0.09, -0.01, Math.PI / 2, 0, 0, 1.12, 1.0, 1.0), { color: c.hair, bone: BI.head, noise: 0.08 });
    mb.box(0.05, 0.05, 0.02, T(0, HC + 0.02, -0.105), { color: c.accent, bone: BI.head, noise: 0 });
  }
}

function buildHat(cx: Ctx): void {
  const { mb, c, spec } = cx;
  const hc = c.hat;
  const H = BI.head;
  const v0 = mb.vertexCount;
  switch (spec.hat) {
    case 'heuknip':
    case 'heuknip_tilt':
    case 'heuknip_worn': {
      // 흑립(갓): 얇고 넓은 양태 + 원통 대우. worn = 해진 갓(테가 이지러지고 대우가 눌림)
      const worn = spec.hat === 'heuknip_worn';
      if (worn) {
        mb.cylinder(0.225, 0.225, 0.008, 9, T(0, HC + 0.072, 0, 0.05, 0.3, -0.03), { color: hc, bone: H, noise: 0.08 });
        mb.cylinder(0.068, 0.08, 0.115, 7, T(0.004, HC + 0.072 + 0.057, 0, 0, 0, 0.09), { color: shade(hc, 0.92), bone: H, noise: 0.08 });
        // 찢어진 테 조각 (처진 자락)
        mb.box(0.07, 0.006, 0.05, T(0.17, HC + 0.055, 0.11, 0.35, 0.6, -0.3), { color: shade(hc, 0.85), bone: H, noise: 0 });
      } else {
        mb.cylinder(0.24, 0.24, 0.008, 14, T(0, HC + 0.075, 0), { color: hc, bone: H, noise: 0.02 });
        mb.cylinder(0.07, 0.082, 0.13, 10, T(0, HC + 0.075 + 0.065, 0), { color: hc, bone: H, noise: 0.02 });
      }
      // 갓끈 (구슬끈)
      mb.box(0.008, 0.14, 0.008, T(0.07, HC - 0.02, 0.05, 0.25, 0, 0.1), { color: shade(c.accent, 0.8), bone: H, noise: 0 });
      mb.box(0.008, 0.14, 0.008, T(-0.07, HC - 0.02, 0.05, 0.25, 0, -0.1), { color: shade(c.accent, 0.8), bone: H, noise: 0 });
      if (spec.hat === 'heuknip_tilt') {
        // 왈자: 가슴까지 늘어진 호박 구슬 갓끈
        for (const sx of [-1, 1]) {
          for (let i = 0; i < 3; i++) mb.sphere(0.013, 4, 3, T(sx * (0.06 - i * 0.012), HC - 0.11 - i * 0.05, 0.085 + i * 0.012), { color: c.accent, bone: BI.neck, noise: 0 });
        }
      }
      break;
    }
    case 'headcloth': {
      // 수건 두건: 이마에 질끈 동여맨 무명 수건 + 앞 왼쪽 매듭과 꽁지
      mb.cylinder(0.106, 0.104, 0.055, 8, T(0, HC + 0.03, -0.004, -0.14, 0, 0), { color: hc, bone: H, noise: 0.05 }, true);
      mb.dome(HR + 0.006, 7, 2, T(0, HC + 0.03, -0.012, -0.2, 0, 0, 1, 0.75, 1.02), { color: shade(hc, 0.94), bone: H, noise: 0.05 });
      mb.box(0.045, 0.04, 0.035, T(0.07, HC + 0.04, 0.08), { color: shade(hc, 0.85), bone: H, noise: 0 });
      mb.box(0.03, 0.09, 0.012, T(0.095, HC + 0.0, 0.085, 0.2, 0.4, -0.5), { color: hc, bone: H, noise: 0.03 });
      mb.box(0.03, 0.07, 0.012, T(0.06, HC + 0.08, 0.095, -0.2, 0.3, 0.6), { color: hc, bone: H, noise: 0.03 });
      break;
    }
    case 'headband': {
      // 석전 머리띠: 굵은 띠 + 뒤로 길게 날리는 두 꽁지 (멀리서도 편 구분)
      const bc = c.band;
      mb.cylinder(0.105, 0.103, 0.042, 8, T(0, HC + 0.035, -0.004, -0.12, 0, 0), { color: bc, bone: H, noise: 0.02 }, true);
      mb.box(0.05, 0.045, 0.035, T(0, HC + 0.02, -0.108), { color: shade(bc, 0.9), bone: H, noise: 0 });
      mb.box(0.04, 0.28, 0.012, T(0.03, HC - 0.11, -0.13, 0.35, 0, 0.18), { color: bc, bone: H, noise: 0.02 });
      mb.box(0.04, 0.24, 0.012, T(-0.03, HC - 0.1, -0.125, 0.3, 0, -0.22), { color: bc, bone: H, noise: 0.02 });
      break;
    }
    case 'heukgeon': {
      // 흑건: 머리를 덮어 뒤로 늘어뜨린 검은 천 (검계 두목)
      mb.dome(HR + 0.016, 7, 3, T(0, HC - 0.004, -0.012, -0.3, 0, 0, 1.0, 1.18, 1.06), { color: hc, bone: H, noise: 0.04 });
      mb.box(0.15, 0.03, 0.1, T(0, HC + 0.105, -0.015, -0.1, 0, 0), { color: shade(hc, 0.85), bone: H, noise: 0 });
      mb.box(0.17, 0.26, 0.025, T(0, HC - 0.1, -0.11, 0.18, 0, 0), { color: hc, bone: H, noise: 0.04 });
      mb.box(0.1, 0.022, 0.012, T(0, HC + 0.035, 0.103), { color: '#3a0e0e', bone: H, noise: 0 });
      break;
    }
    case 'choirip_grand': {
      // 별감 두목: 큰 초립 + 대모관자 + 공작깃 + 금빛 구슬 갓끈
      mb.cylinder(0.215, 0.215, 0.01, 14, T(0, HC + 0.078, 0), { color: hc, bone: H, noise: 0.04 });
      mb.cylinder(0.062, 0.076, 0.12, 9, T(0, HC + 0.138, 0), { color: hc, bone: H, noise: 0.04 });
      mb.cylinder(0.08, 0.08, 0.018, 9, T(0, HC + 0.09, 0), { color: c.accent, bone: H, noise: 0 }, true);
      for (const sx of [-1, 1]) {
        mb.cylinder(0.022, 0.022, 0.012, 7, T(sx * 0.1, HC + 0.005, 0.0, 0, 0, Math.PI / 2), { color: c.stud, bone: H, noise: 0.05 });
        for (let i = 0; i < 4; i++) mb.sphere(0.012, 4, 3, T(sx * (0.07 - i * 0.012), HC - 0.07 - i * 0.055, 0.06 + i * 0.018), { color: c.accent, bone: i < 1 ? H : BI.neck, noise: 0 });
      }
      // 공작깃 두 대
      for (const k of [0, 1]) {
        mb.box(0.012, 0.32, 0.006, T(0.06 + k * 0.03, HC + 0.28, -0.06 - k * 0.02, -0.4, 0, -0.3 - k * 0.15), { color: '#2d5e4e', bone: H, noise: 0 });
        mb.cylinder(0.026, 0.026, 0.006, 6, T(0.115 + k * 0.05, HC + 0.42 - k * 0.02, -0.13 - k * 0.02, Math.PI / 2 - 0.4, 0, 0), { color: '#2a4aa0', bone: H, noise: 0 });
      }
      break;
    }
    case 'nambawi': {
      // 남바위: 귀를 덮는 겨울 털모자 (정수리 트임) + 털 테
      mb.dome(HR + 0.018, 7, 3, T(0, HC - 0.006, -0.01, -0.2, 0, 0, 1.02, 1.05, 1.06), { color: hc, bone: H, noise: 0.04 });
      mb.torus(0.105, 0.018, 3, 10, T(0, HC + 0.03, 0.005, Math.PI / 2 - 0.15, 0, 0), { color: c.accent, bone: H, noise: 0.06 });
      for (const sx of [-1, 1]) mb.box(0.03, 0.13, 0.1, T(sx * 0.1, HC - 0.05, -0.01, 0, 0, sx * 0.06), { color: hc, bone: H, noise: 0.04 });
      mb.box(0.17, 0.12, 0.03, T(0, HC - 0.07, -0.1, 0.12, 0, 0), { color: hc, bone: H, noise: 0.04 });
      mb.sphere(0.028, 5, 3, T(0, HC + 0.11, -0.01), { color: c.flag, bone: H, noise: 0 });
      break;
    }
    case 'jeonlip':
    case 'jeonlip_small':
    case 'jeonlip_band':
    case 'jeonlip_gongjak': {
      // 전립: 둥근 모정 + 넓고 평평한 테. small = 나졸의 작은 벙거지, band = 모정에 두른 색 테(토포 포졸), gongjak = 공작깃(군관)
      const small = spec.hat === 'jeonlip_small';
      mb.dome(small ? 0.1 : 0.105, 8, 3, T(0, HC + 0.035, 0, 0, 0, 0, 1, small ? 1.0 : 1.15, 1), { color: hc, bone: H, noise: 0.03 });
      mb.cylinder(small ? 0.165 : 0.215, small ? 0.158 : 0.205, 0.014, 12, T(0, HC + 0.04, 0), { color: hc, bone: H, noise: 0.03 });
      // 붉은 상모(술) — accent
      mb.cone(0.04, 0.07, 5, T(0, HC + (small ? 0.16 : 0.18), 0, Math.PI, 0, 0), { color: c.accent, bone: H, noise: 0 });
      if (!small) mb.box(0.03, 0.1, 0.02, T(0, HC + 0.12, -0.1, -0.5, 0, 0), { color: c.accent, bone: H, noise: 0 });
      if (spec.hat === 'jeonlip_band') mb.cylinder(0.104, 0.108, 0.035, 8, T(0, HC + 0.065, 0), { color: c.band, bone: H, noise: 0 }, true);
      if (spec.hat === 'jeonlip_gongjak') {
        // 공작깃 두 대 (뒤로 비스듬히) + 정자
        mb.sphere(0.026, 5, 3, T(0, HC + 0.205, 0), { color: c.stud, bone: H, noise: 0 });
        for (const k of [0, 1]) {
          mb.box(0.012, 0.3, 0.006, T(-0.03 + k * 0.05, HC + 0.26, -0.09 - k * 0.02, -0.55, 0, 0.12 - k * 0.24), { color: '#2d5e4e', bone: H, noise: 0 });
          mb.cylinder(0.026, 0.026, 0.006, 6, T(-0.045 + k * 0.08, HC + 0.38, -0.18 - k * 0.02, Math.PI / 2 - 0.55, 0, 0), { color: '#2a4aa0', bone: H, noise: 0 });
        }
      } else if (spec.outfit === 'cheollik') {
        // 관원: 정자 + 뒤로 꽂은 깃
        mb.sphere(0.026, 5, 3, T(0, HC + 0.205, 0), { color: c.accent, bone: H, noise: 0 });
        mb.box(0.018, 0.2, 0.006, T(0.02, HC + 0.22, -0.08, -0.75, 0, -0.15), { color: '#e8e0c8', bone: H, noise: 0 });
      }
      break;
    }
    case 'tugu': {
      // 투구: 반구 + 테 + 뾰족한 간주 + 목가리개
      mb.dome(0.112, 8, 3, T(0, HC + 0.005, 0, 0, 0, 0, 1, 1.25, 1.02), { color: hc, bone: H, noise: 0.03 });
      mb.cylinder(0.118, 0.118, 0.03, 8, T(0, HC + 0.015, 0), { color: shade(hc, 0.7), bone: H, noise: 0 }, true);
      mb.cylinder(0.006, 0.018, 0.15, 4, T(0, HC + 0.21, 0), { color: shade(hc, 1.15), bone: H, noise: 0 });
      mb.cone(0.035, 0.06, 5, T(0, HC + 0.155, 0, Math.PI, 0, 0), { color: c.accent, bone: H, noise: 0 });
      mb.box(0.24, 0.15, 0.022, T(0, HC - 0.06, -0.105, 0.12, 0, 0), { color: c.top, bone: H, noise: 0.03 });
      for (const sx of [-1, 1]) mb.box(0.022, 0.15, 0.15, T(sx * 0.112, HC - 0.06, 0, 0, 0, sx * -0.1), { color: c.top, bone: H, noise: 0.03 });
      break;
    }
    case 'choirip': {
      // 초립: 노란 풀 갓 (작은 테·좁은 대우) + 깃 장식
      mb.cylinder(0.17, 0.17, 0.008, 12, T(0, HC + 0.075, 0), { color: hc, bone: H, noise: 0.05 });
      mb.cylinder(0.058, 0.07, 0.1, 8, T(0, HC + 0.125, 0), { color: hc, bone: H, noise: 0.05 });
      mb.box(0.014, 0.16, 0.006, T(0.07, HC + 0.18, -0.02, -0.3, 0, -0.35), { color: c.accent, bone: H, noise: 0 });
      break;
    }
    case 'satgat': {
      // 삿갓: 큰 원뿔
      mb.cone(0.3, 0.2, 10, T(0, HC + 0.14, 0), { color: hc, bone: H, noise: 0.07, shadeBottom: 0.25 });
      break;
    }
    case 'satgat_deep': {
      // 깊게 눌러쓴 큰 삿갓: 테가 눈 아래(코끝)까지 내려와 얼굴을 가림. 속면은 어두운 안감(뒤집힌 원뿔)
      const rim = HC - 0.048;
      mb.cone(0.34, 0.26, 12, T(0, rim + 0.13, 0), { color: hc, bone: H, noise: 0.07, shadeBottom: 0.3 }, true);
      mb.cone(0.336, 0.255, 12, T(0, rim + 0.13, 0, 0, 0, 0, -1, 1, 1), { color: shade(hc, 0.42), bone: H, noise: 0.03 }, true);
      // 꼭지 + 턱끈
      mb.cylinder(0.02, 0.03, 0.035, 5, T(0, rim + 0.27, 0), { color: shade(hc, 0.7), bone: H, noise: 0 });
      for (const sx of [-1, 1]) mb.box(0.008, 0.15, 0.008, T(sx * 0.075, HC - 0.1, 0.03, 0.15, 0, sx * 0.25), { color: '#2a2218', bone: H, noise: 0 });
      break;
    }
    case 'paraengi':
    case 'paraengi_cotton':
    case 'paraengi_cotton_big': {
      // 패랭이: 둥근 대오리 갓
      mb.cylinder(0.19, 0.19, 0.012, 12, T(0, HC + 0.07, 0), { color: hc, bone: H, noise: 0.05 });
      mb.dome(0.088, 7, 3, T(0, HC + 0.07, 0, 0, 0, 0, 1, 0.95, 1), { color: hc, bone: H, noise: 0.05 });
      if (spec.hat === 'paraengi_cotton') {
        for (const sx of [-1, 1]) mb.sphere(0.045, 5, 4, T(sx * 0.105, HC + 0.115, 0), { color: c.accent, bone: H, noise: 0.03 });
      } else if (spec.hat === 'paraengi_cotton_big') {
        // 접장: 큼직한 목화송이 다섯 (양옆 둘씩 + 앞)
        for (const sx of [-1, 1]) {
          mb.sphere(0.066, 6, 4, T(sx * 0.11, HC + 0.125, 0.02), { color: c.accent, bone: H, noise: 0.04 });
          mb.sphere(0.05, 5, 4, T(sx * 0.1, HC + 0.12, -0.075), { color: c.accent, bone: H, noise: 0.04 });
        }
        mb.sphere(0.045, 5, 4, T(0, HC + 0.17, 0.06), { color: c.accent, bone: H, noise: 0.04 });
      }
      break;
    }
    case 'suggeon': {
      if (spec.body === 'female') {
        mb.dome(HR + 0.012, 7, 3, T(0, HC - 0.005, -0.01, -0.3, 0, 0, 0.98, 1.02, 1.05), { color: hc, bone: H, noise: 0.03 });
        mb.box(0.06, 0.03, 0.05, T(0, HC - 0.02, -0.11), { color: shade(hc, 0.9), bone: H, noise: 0 });
      } else {
        mb.cylinder(0.1, 0.1, 0.045, 8, T(0, HC + 0.065, -0.005, -0.12, 0, 0), { color: hc, bone: H, noise: 0.03 }, true);
        mb.box(0.05, 0.035, 0.04, T(0.06, HC + 0.07, 0.075), { color: shade(hc, 0.92), bone: H, noise: 0 });
      }
      break;
    }
    case 'tangeon': {
      mb.cylinder(0.088, 0.095, 0.075, 6, T(0, HC + 0.075, 0), { color: hc, bone: H, noise: 0.02 });
      mb.box(0.13, 0.05, 0.1, T(0, HC + 0.13, -0.01), { color: hc, bone: H, noise: 0.02 });
      mb.box(0.09, 0.035, 0.08, T(0, HC + 0.17, -0.015), { color: hc, bone: H, noise: 0.02 });
      break;
    }
    case 'durumi': {
      // 망건 + 머리에 둘러 묶은 검은 천 + 뒤 매듭 끈
      mb.dome(HR + 0.012, 7, 3, T(0, HC + 0.0, -0.01, -0.38, 0, 0, 0.98, 1.1, 1.04), { color: hc, bone: H, noise: 0.04 });
      mb.cylinder(0.1, 0.1, 0.028, 8, T(0, HC + 0.055, -0.005, -0.15, 0, 0), { color: '#0e0e10', bone: H, noise: 0 }, true);
      mb.box(0.055, 0.045, 0.04, T(0, HC + 0.04, -0.105), { color: hc, bone: H, noise: 0 });
      mb.box(0.035, 0.17, 0.012, T(0.025, HC - 0.04, -0.12, 0.25, 0, 0.2), { color: hc, bone: H, noise: 0 });
      mb.box(0.035, 0.15, 0.012, T(-0.028, HC - 0.035, -0.118, 0.2, 0, -0.25), { color: hc, bone: H, noise: 0 });
      break;
    }
    case 'jangot': {
      // 장옷: 머리부터 무릎까지 덮어쓰는 녹색 쓰개
      mb.dome(0.118, 7, 3, T(0, HC - 0.012, -0.01, -0.2, 0, 0, 1, 1.18, 1.06), { color: hc, bone: H, noise: 0.03 });
      mb.cylinder(0.12, 0.15, 0.14, 8, T(0, 1.47, -0.01, 0, 0, 0, 1, 1, 0.9), { color: hc, bone: BI.neck, noise: 0.03 }, true);
      garment(cx, 0.4, () => {
        tube(cx, 0.15, 0.34, 0.52, 1.42, 8, hc, BI.chest, { open: true, sz: 0.82, shadeBottom: 0.15 });
        // 흰 거들지(앞섶 테)
        mb.box(0.03, 0.85, 0.012, T(0.05, 0.98, 0.255, -0.17, 0, 0.04), { color: WHITE_COLLAR, bone: BI.chest, noise: 0 });
      });
      // 고름 (accent)
      mb.box(0.03, 0.12, 0.012, T(0.0, 1.38, 0.13), { color: c.accent, bone: BI.chest, noise: 0 });
      break;
    }
    case 'beonggeoji':
    case 'beonggeoji_ryeong': {
      // 벙거지(사령·군뢰): 둥근 테 + 깔때기처럼 높이 솟은 검은 모정 + 붉은 상모. ryeong = 모정 앞 '영' 표식
      mb.cylinder(0.2, 0.196, 0.012, 12, T(0, HC + 0.055, 0), { color: hc, bone: H, noise: 0.03 });
      mb.cylinder(0.05, 0.102, 0.25, 8, T(0, HC + 0.18, 0), { color: hc, bone: H, noise: 0.03 });
      mb.cone(0.045, 0.08, 5, T(0, HC + 0.33, 0, Math.PI, 0, 0), { color: c.accent, bone: H, noise: 0 });
      mb.box(0.03, 0.12, 0.02, T(0, HC + 0.25, -0.07, -0.6, 0, 0), { color: c.accent, bone: H, noise: 0 });
      if (spec.hat === 'beonggeoji_ryeong') {
        const z = 0.086;
        const ry = HC + 0.15;
        mb.box(0.075, 0.085, 0.01, T(0, ry, z, -0.19, 0, 0), { color: '#ece6d6', bone: H, noise: 0 });
        // 영: 지붕 획 두 개 + 가로획 + 아래 꺾임
        mb.box(0.042, 0.008, 0.006, T(-0.014, ry + 0.022, z + 0.007, -0.19, 0, 0.6), { color: '#1a1410', bone: H, noise: 0 });
        mb.box(0.042, 0.008, 0.006, T(0.014, ry + 0.022, z + 0.007, -0.19, 0, -0.6), { color: '#1a1410', bone: H, noise: 0 });
        mb.box(0.03, 0.007, 0.006, T(0, ry + 0.002, z + 0.004, -0.19, 0, 0), { color: '#1a1410', bone: H, noise: 0 });
        mb.box(0.008, 0.032, 0.006, T(0.004, ry - 0.02, z, -0.19, 0, 0), { color: '#1a1410', bone: H, noise: 0 });
      }
      break;
    }
    case 'tugu_round': {
      // 속오군 둥근 투구: 낮은 반구 + 테 + 정자(구슬 꼭지) + 천 목가리개
      mb.dome(0.11, 8, 3, T(0, HC + 0.01, 0, 0, 0, 0, 1, 1.05, 1.02), { color: hc, bone: H, noise: 0.04 });
      mb.cylinder(0.116, 0.116, 0.028, 8, T(0, HC + 0.018, 0), { color: shade(hc, 0.72), bone: H, noise: 0 }, true);
      mb.cylinder(0.014, 0.02, 0.04, 5, T(0, HC + 0.13, 0), { color: shade(hc, 0.8), bone: H, noise: 0 });
      mb.sphere(0.028, 5, 3, T(0, HC + 0.165, 0), { color: c.stud, bone: H, noise: 0 });
      mb.box(0.22, 0.13, 0.02, T(0, HC - 0.05, -0.104, 0.14, 0, 0), { color: shade(c.top, 0.9), bone: H, noise: 0.04 });
      break;
    }
    case 'dugeon': {
      // 명화적 검은 두건: 머리를 감싸 뒤로 늘어진 천 + 이마 매듭
      mb.dome(HR + 0.018, 7, 3, T(0, HC - 0.01, -0.01, -0.32, 0, 0, 1.02, 1.12, 1.06), { color: hc, bone: H, noise: 0.05 });
      mb.box(0.15, 0.2, 0.024, T(0, HC - 0.1, -0.108, 0.2, 0, 0), { color: hc, bone: H, noise: 0.05 });
      mb.box(0.045, 0.04, 0.035, T(0.03, HC + 0.07, 0.085), { color: shade(hc, 0.8), bone: H, noise: 0 });
      mb.box(0.03, 0.08, 0.01, T(0.06, HC + 0.03, 0.09, 0, 0, -0.5), { color: hc, bone: H, noise: 0.03 });
      break;
    }
    case 'fur_cap': {
      // 털모자: 두툼한 털 테 + 둥근 모정 + 귀덮개 (책문·삼채)
      mb.cylinder(0.12, 0.118, 0.085, 9, T(0, HC + 0.035, -0.005), { color: c.accent, bone: H, noise: 0.08 }, true);
      mb.dome(0.104, 7, 3, T(0, HC + 0.075, -0.005, 0, 0, 0, 1, 0.95, 1), { color: hc, bone: H, noise: 0.04 });
      for (const sx of [-1, 1]) mb.box(0.032, 0.12, 0.095, T(sx * 0.105, HC - 0.04, -0.005, 0, 0, sx * 0.08), { color: c.accent, bone: H, noise: 0.08 });
      mb.box(0.15, 0.1, 0.03, T(0, HC - 0.04, -0.105, 0.1, 0, 0), { color: c.accent, bone: H, noise: 0.08 });
      break;
    }
    case 'gwapimo': {
      // 과피모(청 상인): 여섯 쪽 둥근 모자 + 좁은 테 + 붉은 꼭지 매듭
      mb.dome(HR + 0.014, 6, 2, T(0, HC + 0.02, -0.006, 0, 0, 0, 1, 0.9, 1.02), { color: hc, bone: H, noise: 0.04 });
      mb.cylinder(0.113, 0.113, 0.022, 9, T(0, HC + 0.025, -0.006), { color: shade(hc, 0.8), bone: H, noise: 0 }, true);
      mb.sphere(0.024, 5, 3, T(0, HC + 0.125, -0.006), { color: c.accent, bone: H, noise: 0 });
      break;
    }
    case 'jeongdang': {
      // 정당벌립(제주 테우리): 넓고 평평한 대오리 테 + 낮은 모정 + 턱끈
      mb.cylinder(0.24, 0.275, 0.03, 12, T(0, HC + 0.07, 0), { color: hc, bone: H, noise: 0.06 });
      mb.cylinder(0.085, 0.095, 0.08, 8, T(0, HC + 0.12, 0), { color: shade(hc, 0.92), bone: H, noise: 0.05 });
      mb.cylinder(0.098, 0.098, 0.02, 8, T(0, HC + 0.095, 0), { color: shade(hc, 0.6), bone: H, noise: 0 }, true);
      for (const sx of [-1, 1]) mb.box(0.008, 0.14, 0.008, T(sx * 0.075, HC - 0.03, 0.03, 0.15, 0, sx * 0.25), { color: '#3a2e20', bone: H, noise: 0 });
      break;
    }
    default:
      break;
  }
  if (spec.hat === 'heuknip_tilt') {
    // 비스듬히 젖혀 쓴 갓 (오른쪽·뒤로)
    const pivot = new THREE.Vector3(0, HC + 0.06, 0);
    const m = new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z)
      .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.12, 0, -0.24)))
      .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
    mb.transformRange(v0, mb.vertexCount, m);
  }
}

type SleeveStyle = 'narrow' | 'wide' | 'flare' | 'armor' | 'rolled' | 'bare' | 'padded';

function buildArms(cx: Ctx, style: SleeveStyle, sleeveColor: string, cuffColor?: string): void {
  const { mb, c } = cx;
  for (const side of [1, -1]) {
    const up = side > 0 ? BI.armL_up : BI.armR_up;
    const lo = side > 0 ? BI.armL_lo : BI.armR_lo;
    const hand = side > 0 ? BI.handL : BI.handR;
    const x = 0.19 * side;
    const wide = style === 'wide';
    const pad = style === 'padded';
    const upperC = style === 'bare' ? c.skin : sleeveColor;
    const foreC = style === 'bare' || style === 'rolled' ? c.skin : sleeveColor;
    // 어깨 + 위팔
    mb.sphere(pad ? 0.072 : style === 'bare' ? 0.062 : 0.058, 6, 4, T(x * 0.95, 1.366, 0, 0, 0, side * 0.5, 0.95, 1.12, 1.04), { color: upperC, bone: up, noise: 0.03 });
    mb.cylinder(pad ? 0.07 : wide ? 0.06 : style === 'bare' ? 0.056 : 0.052, pad ? 0.064 : wide ? 0.066 : 0.047, 0.23, 6, T(x, 1.243, 0), { color: upperC, bone: up, noise: 0.04 });
    // 팔꿈치 + 아래팔
    mb.sphere(pad ? 0.063 : style === 'rolled' ? 0.047 : 0.049, 8, 6, T(x, 1.13, 0), { color: foreC, bone: lo, noise: 0.03 });
    mb.cylinder(pad ? 0.062 : 0.046, pad ? 0.054 : 0.04, 0.25, 6, T(x, 1.005, 0), { color: foreC, bone: lo, noise: 0.04 });
    if (style === 'rolled') {
      // 팔꿈치 위로 걷어붙인 소매 뭉치
      mb.cylinder(0.062, 0.064, 0.06, 6, T(x, 1.15, 0), { color: shade(sleeveColor, 0.9), bone: up, noise: 0.05 });
    } else if (pad) {
      // 솜 누빔 줄
      for (const yy of [1.33, 1.2, 1.05, 0.95]) mb.cylinder(0.07, 0.07, 0.012, 6, T(x, yy, 0), { color: shade(sleeveColor, 0.72), bone: yy > 1.13 ? up : lo, noise: 0 }, true);
    }
    if (style === 'wide') {
      // 도포의 넓은 소매 (아래로 처진 배래)
      mb.box(0.1, 0.3, 0.25, T(x, 0.99, -0.03), { color: sleeveColor, bone: lo, noise: 0.04, shadeBottom: 0.15 });
    } else if (style === 'flare') {
      mb.cylinder(0.05, 0.085, 0.2, 6, T(x, 0.98, 0), { color: sleeveColor, bone: lo, noise: 0.04 }, true);
    } else if (style === 'armor') {
      // 엄갑 (어깨 가리개)
      mb.box(0.12, 0.16, 0.15, T(x + side * 0.01, 1.35, 0, 0, 0, side * 0.15), { color: c.top, bone: up, noise: 0.03 });
      for (let i = 0; i < 2; i++) {
        mb.cone(0.012, 0.012, 3, T(x + side * 0.072, 1.38 - i * 0.07, 0, 0, 0, -side * Math.PI / 2), { color: c.stud, bone: up, noise: 0 });
      }
    }
    if (cuffColor) mb.cylinder(0.044, 0.044, 0.035, 6, T(x, 0.895, 0), { color: cuffColor, bone: lo, noise: 0 });
    // 손 (주먹)
    mb.sweep([[0.775, 0.012, 0.02, 0.026], [0.79, 0.012, 0.03, 0.04], [0.825, 0.008, 0.033, 0.043], [0.86, 0.003, 0.028, 0.034], [0.892, 0, 0.024, 0.027]], 10, T(x, 0, 0), { color: c.skin, bone: hand, noise: 0.02 });
    mb.box(0.022, 0.05, 0.024, T(x - side * 0.022, 0.835, 0.04, -0.3, 0, -side * 0.25), { color: shade(c.skin, 0.95), bone: hand, noise: 0 });
  }
}

type LegStyle = 'baji' | 'robe' | 'skirt' | 'boots' | 'bare';

function buildLegs(cx: Ctx, style: LegStyle, trouserColor: string): void {
  const { mb, c, spec } = cx;
  const wraps = spec.gear.includes('haengjeon');
  const rolled = spec.gear.includes('bare_shins');
  for (const side of [1, -1]) {
    const up = side > 0 ? BI.legL_up : BI.legR_up;
    const lo = side > 0 ? BI.legL_lo : BI.legR_lo;
    const foot = side > 0 ? BI.footL : BI.footR;
    const x = 0.095 * side;
    if (style === 'bare') {
      // 맨다리·맨발 (잠녀): 물소중이 아래 드러난 다리
      mb.cylinder(0.072, 0.058, 0.43, 6, T(x, 0.695, 0), { color: c.skin, bone: up, noise: 0.03 });
      mb.cylinder(0.056, 0.04, 0.38, 6, T(x, 0.3, 0), { color: c.skin, bone: lo, noise: 0.03 });
      mb.box(0.075, 0.06, 0.2, T(x, 0.03, 0.04), { color: shade(c.skin, 0.95), bone: foot, noise: 0.03 });
      continue;
    }
    if (rolled && style === 'baji') {
      // 무릎까지 걷어 올린 바지 + 맨 종아리 (수군·수적·농부)
      mb.cylinder(0.1, 0.085, 0.43, 6, T(x, 0.695, 0), { color: trouserColor, bone: up, noise: 0.04 });
      mb.cylinder(0.088, 0.088, 0.07, 6, T(x, 0.49, 0), { color: shade(trouserColor, 0.85), bone: lo, noise: 0.03 });
      mb.cylinder(0.054, 0.04, 0.38, 6, T(x, 0.27, 0), { color: c.skin, bone: lo, noise: 0.03 });
      mb.box(0.088, 0.06, 0.21, T(x, 0.035, 0.045), { color: c.shoes, bone: foot, noise: 0.05 });
      continue;
    }
    if (style !== 'skirt') {
      const baggy = style === 'baji';
      mb.sphere(baggy ? 0.077 : 0.069, 10, 7, T(x, 0.485, 0), { color: trouserColor, bone: lo, noise: 0.03 });
      mb.cylinder(baggy ? 0.1 : 0.085, baggy ? 0.078 : 0.07, 0.43, 6, T(x, 0.695, 0), { color: trouserColor, bone: up, noise: 0.04 });
    }
    if (style === 'boots') {
      // 목화(가죽 장화)
      mb.cylinder(0.062, 0.055, 0.36, 6, T(x, 0.3, 0), { color: c.shoes, bone: lo, noise: 0.03 });
    } else if (wraps) {
      // 행전: 흰 무릎 아래 감발
      mb.cylinder(0.062, 0.047, 0.38, 6, T(x, 0.3, 0), { color: c.legwrap, bone: lo, noise: 0.05 });
      mb.cylinder(0.066, 0.066, 0.03, 6, T(x, 0.47, 0), { color: shade(c.legwrap, 0.85), bone: lo, noise: 0 });
    } else if (style === 'skirt') {
      mb.cylinder(0.05, 0.042, 0.36, 5, T(x, 0.29, 0), { color: '#ece6d8', bone: lo, noise: 0.02 });
    } else {
      mb.cylinder(0.07, 0.05, 0.38, 6, T(x, 0.3, 0), { color: trouserColor, bone: lo, noise: 0.04 });
      mb.cylinder(0.052, 0.052, 0.03, 6, T(x, 0.13, 0), { color: shade(trouserColor, 0.75), bone: lo, noise: 0 });
    }
    // 신 (짚신·가죽신) — 코가 살짝 들린
    mb.box(0.088, 0.075, 0.22, T(x, 0.04, 0.045), { color: c.shoes, bone: foot, noise: 0.04 });
    mb.box(0.05, 0.03, 0.04, T(x, 0.085, 0.16, -0.5, 0, 0), { color: c.shoes, bone: foot, noise: 0 });
  }
}

/** 남자 저고리 상체 (y0~1.46) */
function jacketTorso(cx: Ctx, color: string, y0: number, rBot = 0.175): void {
  garment(cx, 0, () => {
    tube(cx, 0.15, rBot, y0, 1.455, 8, color, BI.chest, { shadeBottom: 0.1 });
    shoulders(cx, 0.43, 0.075, 0.15, 1.415, color);
  });
}

function collarV(cx: Ctx, color = WHITE_COLLAR, y = 1.36): void {
  cx.mb.box(0.03, 0.17, 0.012, T(-0.03, y, 0.123, -0.08, 0, -0.55), { color, bone: BI.chest, noise: 0 });
}

function goreum(cx: Ctx, color: string, len = 0.16, y = 1.22): void {
  cx.mb.box(0.026, len, 0.01, T(-0.05, y, 0.126, 0, 0, 0.08), { color, bone: BI.chest, noise: 0 });
  cx.mb.box(0.026, len * 0.8, 0.01, T(-0.075, y + 0.01, 0.124, 0, 0, -0.12), { color, bone: BI.chest, noise: 0 });
}

function beltRing(cx: Ctx, color: string, y: number, r: number, h = 0.05): void {
  garment(cx, 0, () => tube(cx, r, r, y - h / 2, y + h / 2, 8, color, BI.hips, { open: true, noise: 0.02 }));
}

function buildOutfit(cx: Ctx): void {
  const { mb, c, spec } = cx;
  const hasSash = spec.gear.includes('sash');
  const hasJeondae = spec.gear.includes('jeondae');
  switch (spec.outfit) {
    case 'dopo': {
      jacketTorso(cx, c.top, 1.0, 0.17);
      collarV(cx);
      garment(cx, 0.55, () => tube(cx, 0.18, 0.3, 0.13, 1.06, 8, c.bottom, BI.hips, { open: true, sz: 0.8, shadeBottom: 0.12 }));
      // 세조대 (가슴 높이 끈) + 늘어진 술
      garment(cx, 0, () => tube(cx, 0.166, 0.166, 1.17, 1.19, 8, c.belt, BI.chest, { open: true, noise: 0 }));
      garment(cx, 0.3, () => {
        mb.box(0.018, 0.55, 0.012, T(-0.07, 0.9, 0.15, 0.1, 0, 0.03), { color: c.belt, bone: BI.hips, noise: 0 });
        mb.box(0.018, 0.5, 0.012, T(-0.095, 0.92, 0.148, 0.1, 0, -0.02), { color: c.belt, bone: BI.hips, noise: 0 });
      });
      buildArms(cx, 'wide', c.top);
      buildLegs(cx, 'robe', '#e8e4da');
      break;
    }
    case 'durumagi': {
      // 두루마기: 도포보다 좁은 소매, 종아리까지 오는 겉옷 + 고름
      jacketTorso(cx, c.top, 1.0, 0.172);
      collarV(cx);
      goreum(cx, spec.accentDefined ? c.accent : shade(c.top, 0.78), 0.2, 1.2);
      garment(cx, 0.55, () => tube(cx, 0.178, 0.285, 0.2, 1.06, 8, c.bottom, BI.hips, { open: true, sz: 0.8, shadeBottom: 0.14 }));
      if (!hasSash && !hasJeondae) beltRing(cx, c.belt, 1.0, 0.178, 0.03);
      buildArms(cx, 'narrow', c.top);
      buildLegs(cx, 'robe', '#d9d4c8');
      break;
    }
    case 'jeogori_chima': {
      // 아주 짧은 저고리 + 바닥까지 퍼지는 치마
      garment(cx, 0.45, () => tube(cx, 0.135, 0.37, 0.015, 1.27, 10, c.bottom, BI.hips, { open: true, sz: 0.85, shadeBottom: 0.15 }));
      garment(cx, 0, () => {
        tube(cx, 0.135, 0.148, 1.18, 1.44, 8, c.top, BI.chest, { shadeBottom: 0.05 });
        shoulders(cx, 0.38, 0.06, 0.13, 1.405, c.top, 0.03);
      });
      collarV(cx, WHITE_COLLAR, 1.37);
      goreum(cx, c.accent, 0.26, 1.13);
      buildArms(cx, 'narrow', c.top, c.accent);
      buildLegs(cx, 'skirt', c.bottom);
      break;
    }
    case 'cheollik': {
      jacketTorso(cx, c.top, 0.97, 0.172);
      collarV(cx, shade(c.top, 0.75));
      garment(cx, 0.5, () => pleatedSkirt(cx, 0.17, 0.33, 0.24, 1.01, 16, c.bottom));
      if (!hasJeondae) {
        beltRing(cx, c.belt, 1.0, 0.178, 0.045);
        garment(cx, 0.3, () => {
          mb.box(0.02, 0.36, 0.014, T(0.05, 0.82, 0.155, 0.12, 0, 0), { color: c.belt, bone: BI.hips, noise: 0 });
          mb.box(0.02, 0.32, 0.014, T(0.08, 0.84, 0.15, 0.12, 0, -0.05), { color: c.belt, bone: BI.hips, noise: 0 });
        });
      }
      buildArms(cx, 'flare', c.top);
      buildLegs(cx, 'boots', shade(c.bottom, 0.8));
      break;
    }
    case 'jeonbok': {
      // 소매 있는 저고리 + 소매 없는 긴 전복 (옆트임)
      jacketTorso(cx, c.sleeve, 0.9);
      garment(cx, 0, () => shoulders(cx, 0.42, 0.08, 0.16, 1.42, c.top, 0.03));
      garment(cx, 0.45, () => {
        panel(cx, 0.3, 0.36, 1.45, 0.48, 0.125, 0.2, 0.02, c.top);
        panel(cx, 0.3, 0.36, 1.45, 0.48, -0.125, -0.19, 0.02, c.top);
      });
      collarV(cx, WHITE_COLLAR, 1.37);
      buildArms(cx, 'narrow', c.sleeve);
      buildLegs(cx, 'baji', c.bottom);
      garment(cx, 0.3, () => tube(cx, 0.17, 0.175, 0.78, 0.97, 8, c.bottom, BI.hips, { open: true, noise: 0.03 }));
      break;
    }
    case 'dujeonggap': {
      // 두정갑: 무릎길이 갑옷 외투 + 두정(징)
      garment(cx, 0, () => {
        tube(cx, 0.165, 0.19, 0.92, 1.455, 8, c.top, BI.chest, { sz: 0.76, shadeBottom: 0.08 });
        shoulders(cx, 0.45, 0.08, 0.16, 1.415, c.top, 0.03);
        mb.cylinder(0.07, 0.075, 0.05, 6, T(0, 1.43, 0), { color: c.bottom, bone: BI.chest, noise: 0 }, true);
      });
      garment(cx, 0.5, () => {
        tube(cx, 0.2, 0.27, 0.5, 0.96, 8, c.top, BI.hips, { open: true, sz: 0.8, shadeBottom: 0.1 });
        tube(cx, 0.275, 0.28, 0.45, 0.51, 8, c.bottom, BI.hips, { open: true, sz: 0.8, noise: 0.02 });
      });
      // 앞여밈 띠
      garment(cx, 0.3, () => mb.box(0.035, 0.95, 0.012, T(0.0, 0.97, 0.155, 0.05, 0, 0), { color: c.bottom, bone: BI.chest, noise: 0 }));
      // 징: 몸통 (앞뒤 2줄)
      garment(cx, 0, () => {
        for (const zs of [1, -1]) {
          for (let row = 0; row < 2; row++) {
            for (let i = 0; i < 4; i++) {
              const xx = -0.105 + i * 0.07;
              const yy = 1.32 - row * 0.15;
              mb.cone(0.013, 0.014, 3, T(xx, yy, zs * 0.132, zs * Math.PI / 2, 0, 0), { color: c.stud, bone: BI.chest, noise: 0 });
            }
          }
        }
      });
      // 징: 치마 한 줄
      garment(cx, 0.5, () => {
        for (let i = 0; i < 8; i++) {
          const a = ((i + 0.5) / 8) * Math.PI * 2;
          const r = 0.245;
          const m = new THREE.Matrix4().makeRotationY(a).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
          m.setPosition(Math.sin(a) * r, 0.68, Math.cos(a) * r * 0.8);
          mb.cone(0.013, 0.014, 3, m, { color: c.stud, bone: BI.hips, noise: 0 });
        }
      });
      buildArms(cx, 'armor', c.top);
      buildLegs(cx, 'boots', c.bottom);
      break;
    }
    case 'kwaeja': {
      // 쾌자: 화려한 소매 없는 긴 겉옷(옆트임) + 금빛 테두리 — 왈자 협객
      jacketTorso(cx, c.sleeve, 0.9);
      garment(cx, 0, () => shoulders(cx, 0.42, 0.08, 0.16, 1.42, c.top, 0.03));
      garment(cx, 0.45, () => {
        panel(cx, 0.3, 0.38, 1.45, 0.42, 0.125, 0.21, 0.02, c.top);
        panel(cx, 0.3, 0.38, 1.45, 0.42, -0.125, -0.2, 0.02, c.top);
        // 테두리 (앞자락 아랫단 + 가운데 여밈선)
        mb.box(0.39, 0.03, 0.028, T(0, 0.44, 0.215), { color: c.trim, bone: BI.hips, noise: 0 });
        mb.box(0.39, 0.03, 0.028, T(0, 0.44, -0.205), { color: c.trim, bone: BI.hips, noise: 0 });
      });
      garment(cx, 0, () => mb.box(0.024, 0.5, 0.026, T(0, 1.18, 0.15), { color: c.trim, bone: BI.chest, noise: 0 }));
      collarV(cx, WHITE_COLLAR, 1.37);
      buildArms(cx, 'narrow', c.sleeve, c.trim);
      buildLegs(cx, 'baji', c.bottom);
      garment(cx, 0.3, () => tube(cx, 0.17, 0.175, 0.78, 0.97, 8, c.bottom, BI.hips, { open: true, noise: 0.03 }));
      break;
    }
    case 'short_jacket': {
      // 경강 무뢰배: 허리 위 짧은 저고리 + 걷어붙인 소매 + 드러난 아래팔
      jacketTorso(cx, c.top, 1.0, 0.172);
      collarV(cx, shade(c.top, 0.7));
      garment(cx, 0.3, () => tube(cx, 0.172, 0.178, 0.78, 1.02, 8, c.bottom, BI.hips, { open: true, noise: 0.03 }));
      if (!hasSash && !hasJeondae) beltRing(cx, c.belt, 0.99, 0.18, 0.05);
      buildArms(cx, 'rolled', c.top);
      buildLegs(cx, 'baji', c.bottom);
      break;
    }
    case 'open_vest': {
      // 마포패 두목: 맨가슴 + 앞섶을 풀어헤친 조끼 + 맨팔
      const sk = c.skin;
      garment(cx, 0, () => {
        tube(cx, 0.152, 0.185, 0.95, 1.455, 8, sk, BI.chest, { shadeBottom: 0.06 });
        // 가슴·배 근육 덩이
        for (const sx of [-1, 1]) mb.box(0.12, 0.09, 0.05, T(sx * 0.065, 1.33, 0.115, -0.1, 0, 0), { color: shade(sk, 0.96), bone: BI.chest, noise: 0.03 });
        mb.sphere(0.12, 6, 4, T(0, 1.07, 0.06, 0, 0, 0, 1.25, 0.85, 1), { color: shade(sk, 0.98), bone: BI.spine, noise: 0.03 });
        // 조끼: 등판 + 양옆 앞자락 (가운데가 벌어짐)
        mb.box(0.4, 0.5, 0.03, T(0, 1.2, -0.135), { color: c.top, bone: BI.chest, noise: 0.04 });
        for (const sx of [-1, 1]) {
          mb.box(0.1, 0.5, 0.03, T(sx * 0.15, 1.2, 0.13, 0, sx * -0.5, 0), { color: c.top, bone: BI.chest, noise: 0.04 });
          mb.box(0.03, 0.5, 0.2, T(sx * 0.2, 1.2, 0, 0, 0, 0), { color: c.top, bone: BI.chest, noise: 0.04 });
          mb.box(0.11, 0.06, 0.25, T(sx * 0.15, 1.43, 0), { color: c.top, bone: BI.chest, noise: 0.03 });
        }
      });
      garment(cx, 0.3, () => tube(cx, 0.19, 0.19, 0.78, 1.0, 8, c.bottom, BI.hips, { open: true, noise: 0.03 }));
      if (!hasSash && !hasJeondae) beltRing(cx, c.belt, 0.97, 0.195, 0.06);
      buildArms(cx, 'bare', c.top);
      buildLegs(cx, 'baji', c.bottom);
      break;
    }
    case 'padded': {
      // 솜옷: 두툼한 누비 저고리·바지 (채빙 인부)
      garment(cx, 0, () => {
        tube(cx, 0.168, 0.2, 0.86, 1.455, 8, c.top, BI.chest, { shadeBottom: 0.1 });
        shoulders(cx, 0.47, 0.09, 0.18, 1.41, c.top, 0.03);
        for (const yy of [1.3, 1.16, 1.02]) tube(cx, 0.182 + (1.3 - yy) * 0.06, 0.182 + (1.3 - yy) * 0.06, yy - 0.006, yy + 0.006, 8, shade(c.top, 0.72), BI.chest, { open: true, noise: 0 });
      });
      collarV(cx, shade(c.top, 1.2));
      garment(cx, 0.3, () => tube(cx, 0.2, 0.205, 0.74, 0.95, 8, c.bottom, BI.hips, { open: true, noise: 0.03 }));
      if (!hasSash && !hasJeondae) beltRing(cx, c.belt, 0.92, 0.205, 0.05);
      buildArms(cx, 'padded', c.top);
      buildLegs(cx, 'baji', c.bottom);
      break;
    }
    case 'myeongap': {
      // 면갑(속오군): 솜을 누빈 무릎길이 갑옷 — 가로 누빔 줄, 깃·앞여밈 테, 징 없음
      garment(cx, 0, () => {
        tube(cx, 0.168, 0.196, 0.92, 1.455, 8, c.top, BI.chest, { sz: 0.76, shadeBottom: 0.08, noise: 0.06 });
        shoulders(cx, 0.46, 0.085, 0.17, 1.415, c.top, 0.04);
        mb.cylinder(0.075, 0.08, 0.05, 6, T(0, 1.43, 0), { color: c.trim, bone: BI.chest, noise: 0 }, true);
        for (const yy of [1.33, 1.2, 1.07]) tube(cx, 0.18 + (1.33 - yy) * 0.05, 0.18 + (1.33 - yy) * 0.05, yy - 0.007, yy + 0.007, 8, shade(c.top, 0.7), BI.chest, { open: true, noise: 0, sz: 0.78 });
      });
      garment(cx, 0.5, () => {
        tube(cx, 0.2, 0.27, 0.5, 0.96, 8, c.top, BI.hips, { open: true, sz: 0.8, shadeBottom: 0.1, noise: 0.06 });
        tube(cx, 0.24, 0.24, 0.73, 0.745, 8, shade(c.top, 0.7), BI.hips, { open: true, sz: 0.8, noise: 0 });
        tube(cx, 0.274, 0.28, 0.46, 0.51, 8, c.trim, BI.hips, { open: true, sz: 0.8, noise: 0.02 });
      });
      garment(cx, 0.3, () => mb.box(0.035, 0.95, 0.012, T(0.0, 0.97, 0.157, 0.05, 0, 0), { color: c.trim, bone: BI.chest, noise: 0 }));
      if (!hasSash && !hasJeondae) beltRing(cx, c.belt, 0.97, 0.2, 0.05);
      buildArms(cx, 'padded', c.top);
      buildLegs(cx, 'baji', c.bottom);
      break;
    }
    case 'haori_hakama': {
      // 왜관 상인: 기모노 위 하오리(엉덩이 길이 겉옷, 네모진 넓은 소매) + 주름 잡힌 하카마
      jacketTorso(cx, c.top, 0.86, 0.182);
      garment(cx, 0.35, () => tube(cx, 0.182, 0.2, 0.72, 0.9, 8, c.top, BI.hips, { open: true, noise: 0.03 }));
      // 앞이 벌어진 하오리 사이로 보이는 기모노 + 겹깃
      garment(cx, 0, () => {
        mb.box(0.09, 0.42, 0.012, T(0, 1.18, 0.132), { color: c.sleeve, bone: BI.chest, noise: 0 });
        mb.box(0.026, 0.24, 0.012, T(-0.035, 1.34, 0.128, -0.06, 0, -0.42), { color: WHITE_COLLAR, bone: BI.chest, noise: 0 });
        mb.box(0.026, 0.24, 0.012, T(0.035, 1.34, 0.128, -0.06, 0, 0.42), { color: WHITE_COLLAR, bone: BI.chest, noise: 0 });
        for (const sx of [-1, 1]) mb.box(0.03, 0.5, 0.014, T(sx * 0.062, 1.15, 0.137), { color: shade(c.top, 0.8), bone: BI.chest, noise: 0 });
        // 하오리 끈 (가슴 매듭)
        mb.sphere(0.018, 4, 3, T(0, 1.22, 0.145), { color: '#ece6d6', bone: BI.chest, noise: 0 });
        // 가문 문양 (등·가슴의 흰 동그라미)
        for (const sx of [-1, 1]) mb.cylinder(0.018, 0.018, 0.006, 6, T(sx * 0.1, 1.33, 0.118, Math.PI / 2, 0, 0), { color: '#ece6d6', bone: BI.chest, noise: 0 });
        mb.cylinder(0.022, 0.022, 0.006, 6, T(0, 1.35, -0.112, Math.PI / 2, 0, 0), { color: '#ece6d6', bone: BI.chest, noise: 0 });
      });
      beltRing(cx, c.belt, 0.96, 0.178, 0.05);
      garment(cx, 0.55, () => pleatedSkirt(cx, 0.17, 0.26, 0.06, 0.97, 16, c.bottom, 0.82));
      buildArms(cx, 'wide', c.top);
      buildLegs(cx, 'robe', c.bottom);
      break;
    }
    case 'qing_robe': {
      // 청 상인: 장포(발목까지 오는 긴 옷, 말굽 소맷부리) + 마괘(허리까지 오는 짙은 덧옷, 가운데 매듭단추)
      garment(cx, 0.5, () => tube(cx, 0.178, 0.27, 0.08, 0.98, 8, c.bottom, BI.hips, { open: true, sz: 0.8, shadeBottom: 0.12 }));
      jacketTorso(cx, c.top, 0.84, 0.19);
      garment(cx, 0.2, () => tube(cx, 0.19, 0.192, 0.83, 0.86, 8, shade(c.top, 0.8), BI.hips, { open: true, noise: 0 }));
      // 둥근 깃 + 단추
      mb.cylinder(0.068, 0.075, 0.04, 7, T(0, 1.445, 0.005), { color: c.top, bone: BI.chest, noise: 0 }, true);
      garment(cx, 0, () => {
        for (let i = 0; i < 4; i++) mb.box(0.022, 0.016, 0.016, T(0, 1.37 - i * 0.13, 0.135 + i * 0.004), { color: c.trim, bone: BI.chest, noise: 0 });
      });
      buildArms(cx, 'narrow', c.bottom, shade(c.bottom, 0.75));
      // 마괘 소매 (팔꿈치까지)
      for (const side of [1, -1]) {
        mb.cylinder(0.064, 0.074, 0.3, 6, T(0.19 * side, 1.27, 0), { color: c.top, bone: side > 0 ? BI.armL_up : BI.armR_up, noise: 0.03 }, true);
      }
      buildLegs(cx, 'boots', c.bottom);
      break;
    }
    case 'haenyeo': {
      // 잠녀 물옷: 흰 무명 물적삼(긴소매) + 넓적다리까지 몸을 가리는 물소중이
      garment(cx, 0, () => {
        tube(cx, 0.136, 0.152, 0.92, 1.44, 8, c.top, BI.chest, { shadeBottom: 0.05 });
        shoulders(cx, 0.37, 0.06, 0.13, 1.405, c.top, 0.03);
      });
      collarV(cx, shade(c.top, 0.85), 1.37);
      garment(cx, 0.55, () => tube(cx, 0.155, 0.19, 0.55, 0.99, 8, c.bottom, BI.hips, { open: true, sz: 0.8, shadeBottom: 0.1 }));
      beltRing(cx, c.belt, 0.96, 0.158, 0.035);
      buildArms(cx, 'narrow', c.top);
      buildLegs(cx, 'bare', c.bottom);
      break;
    }
    case 'jeogori_baji':
    default: {
      jacketTorso(cx, c.top, 0.9);
      collarV(cx);
      goreum(cx, spec.accentDefined ? c.accent : shade(c.top, 0.82));
      garment(cx, 0.3, () => tube(cx, 0.17, 0.175, 0.78, 0.97, 8, c.bottom, BI.hips, { open: true, noise: 0.03 }));
      if (!hasSash && !hasJeondae) beltRing(cx, c.belt, 0.95, 0.18, 0.04);
      buildArms(cx, 'narrow', c.top);
      buildLegs(cx, 'baji', c.bottom);
      break;
    }
  }
}

function buildGear(cx: Ctx): void {
  const { mb, c, spec } = cx;
  const g = new Set(spec.gear);
  const waistY = spec.outfit === 'dujeonggap' ? 0.97 : spec.outfit === 'cheollik' ? 1.0 : 0.95;
  const waistR = spec.outfit === 'dujeonggap' ? 0.2 : 0.185;
  if (g.has('sash')) {
    beltRing(cx, c.belt, waistY, waistR, 0.06);
    garment(cx, 0.35, () => {
      mb.box(0.045, 0.24, 0.015, T(0.13, waistY - 0.15, 0.1, 0.05, 0.5, 0.06), { color: c.belt, bone: BI.hips, noise: 0.03 });
      mb.box(0.045, 0.2, 0.015, T(0.155, waistY - 0.13, 0.075, 0.05, 0.6, -0.05), { color: c.belt, bone: BI.hips, noise: 0.03 });
    });
  }
  if (g.has('jeondae')) {
    // 붉은 전대: 허리띠 + 앞 왼쪽 매듭 + 긴 끈
    beltRing(cx, c.belt, waistY, waistR + 0.005, 0.055);
    garment(cx, 0.4, () => {
      mb.box(0.06, 0.05, 0.04, T(0.08, waistY, 0.15), { color: c.belt, bone: BI.hips, noise: 0 });
      mb.box(0.04, 0.42, 0.014, T(0.09, waistY - 0.23, 0.16, 0.06, 0, 0.05), { color: c.belt, bone: BI.hips, noise: 0.03 });
      mb.box(0.04, 0.36, 0.014, T(0.125, waistY - 0.2, 0.15, 0.06, 0, -0.06), { color: c.belt, bone: BI.hips, noise: 0.03 });
    });
  }
  if (g.has('patch')) {
    // 흉배: 가슴·등의 흰 원판 + 가운데 붉은 원
    const zf = spec.outfit === 'jeonbok' ? 0.205 : 0.13;
    mb.cylinder(0.068, 0.068, 0.01, 8, T(0, 1.27, zf - 0.03, Math.PI / 2, 0, 0), { color: '#ece6d6', bone: BI.chest, noise: 0 });
    mb.cylinder(0.035, 0.035, 0.012, 6, T(0, 1.27, zf - 0.027, Math.PI / 2, 0, 0), { color: c.accent, bone: BI.chest, noise: 0 });
    mb.cylinder(0.068, 0.068, 0.01, 8, T(0, 1.27, -zf + 0.03, Math.PI / 2, 0, 0), { color: '#ece6d6', bone: BI.chest, noise: 0 });
  }
  if (g.has('jige')) {
    // 지게: 등 뒤 A자 나무틀 + 짐
    const z = -0.19;
    for (const sx of [-1, 1]) {
      mb.box(0.04, 1.25, 0.04, T(sx * 0.14, 1.1, z - 0.02, -0.08, 0, sx * -0.06), { color: WOOD, bone: BI.chest, noise: 0.05 });
      mb.box(0.03, 0.3, 0.03, T(sx * 0.17, 0.95, z - 0.15, -1.0, 0, 0), { color: WOOD, bone: BI.chest, noise: 0.05 });
      mb.box(0.025, 0.5, 0.012, T(sx * 0.11, 1.3, 0.0, 0.2, 0, 0), { color: WOOD_DARK, bone: BI.chest, noise: 0 });
    }
    mb.box(0.32, 0.03, 0.03, T(0, 1.42, z - 0.01), { color: WOOD, bone: BI.chest, noise: 0.05 });
    mb.box(0.34, 0.03, 0.03, T(0, 1.15, z - 0.03), { color: WOOD, bone: BI.chest, noise: 0.05 });
    mb.box(0.4, 0.34, 0.28, T(0, 1.2, z - 0.24, -0.08, 0, 0), { color: '#c8b48a', bone: BI.chest, noise: 0.08, shadeBottom: 0.2 });
  }
  if (g.has('quiver')) {
    // 전동(화살통) — 등 뒤 대각선
    mb.cylinder(0.05, 0.045, 0.55, 6, T(0.06, 1.2, -0.18, 0, 0, -0.35), { color: '#5a3a22', bone: BI.chest, noise: 0.04 });
    for (let i = 0; i < 3; i++) {
      mb.box(0.008, 0.2, 0.008, T(-0.02 + i * 0.02, 1.53 + i * 0.005, -0.18 + (i - 1) * 0.015, 0, 0, -0.35), { color: '#c9b78e', bone: BI.chest, noise: 0 });
      mb.box(0.003, 0.07, 0.03, T(-0.045 + i * 0.02, 1.6 + i * 0.005, -0.18 + (i - 1) * 0.015, 0, 0, -0.35), { color: '#f2eee4', bone: BI.chest, noise: 0 });
    }
  }
  if (g.has('back_flag')) {
    // 등기 (배지기)
    mb.box(0.022, 1.2, 0.022, T(-0.06, 1.65, -0.2), { color: WOOD_DARK, bone: BI.chest, noise: 0 });
    mb.box(0.012, 0.42, 0.3, T(-0.06, 2.02, -0.36), { color: c.flag, bone: BI.chest, noise: 0.04 });
    mb.box(0.014, 0.05, 0.31, T(-0.06, 2.25, -0.36), { color: shade(c.flag, 0.7), bone: BI.chest, noise: 0 });
  }
  if (g.has('cross_band')) {
    // 석전 어깨띠: 오른어깨→왼허리 대각 띠 (앞뒤) — 멀리서 편 구분
    const bc = c.band;
    const zf = spec.outfit === 'padded' ? 0.15 : 0.13;
    garment(cx, 0, () => {
      mb.box(0.06, 0.56, 0.014, T(0.0, 1.2, zf, -0.05, 0, 0.62), { color: bc, bone: BI.chest, noise: 0.02 });
      mb.box(0.06, 0.56, 0.014, T(0.0, 1.2, -zf, 0.05, 0, -0.62), { color: bc, bone: BI.chest, noise: 0.02 });
      mb.box(0.03, 0.06, 0.24, T(-0.16, 1.4, 0), { color: bc, bone: BI.chest, noise: 0 });
    });
  }
  if (g.has('bundle')) {
    // 봇짐: 등에 멘 무명 보따리 + 앞가슴 매듭
    mb.box(0.32, 0.26, 0.17, T(0, 1.2, -0.23, -0.06, 0, 0), { color: '#d9cfb4', bone: BI.chest, noise: 0.07, shadeBottom: 0.2 });
    mb.box(0.08, 0.06, 0.06, T(0, 1.34, -0.14), { color: '#bfb393', bone: BI.chest, noise: 0 });
    for (const sx of [-1, 1]) mb.box(0.025, 0.36, 0.012, T(sx * 0.09, 1.3, 0.13, -0.1, 0, sx * 0.35), { color: '#bfb393', bone: BI.chest, noise: 0 });
  }
  if (g.has('staff_back')) {
    // 물미장: 등 뒤에 비스듬히 멘 긴 지팡이 (쇠물미)
    mb.cylinder(0.018, 0.022, 1.55, 5, T(0.02, 1.15, -0.2, 0, 0, 0.42), { color: WOOD_DARK, bone: BI.chest, noise: 0.04 });
    mb.cone(0.024, 0.09, 4, T(0.02 + Math.sin(0.42) * 0.82, 1.15 - Math.cos(0.42) * 0.82, -0.2, Math.PI, 0, 0.42), { color: '#6a6a66', bone: BI.chest, noise: 0 });
    mb.sphere(0.035, 5, 3, T(0.02 - Math.sin(0.42) * 0.78, 1.15 + Math.cos(0.42) * 0.78, -0.2), { color: c.accent, bone: BI.chest, noise: 0.03 });
  }
  if (g.has('ice_pick')) {
    // 얼음 끌(쇠꼬챙이 달린 자루) — 허리 오른쪽에 꽂음
    mb.cylinder(0.016, 0.018, 0.62, 5, T(-0.2, 0.78, 0.05, 0.15, 0, -0.08), { color: WOOD, bone: BI.hips, noise: 0.04 });
    mb.cone(0.022, 0.16, 4, T(-0.21, 0.42, 0.1, Math.PI + 0.15, 0, -0.08), { color: '#7a7a78', bone: BI.hips, noise: 0 });
    mb.box(0.1, 0.02, 0.02, T(-0.19, 1.08, 0.0, 0, 0, 0.1), { color: '#7a7a78', bone: BI.hips, noise: 0 });
  }
  if (g.has('mapae')) {
    // 마패: 허리춤의 둥근 구리 패 + 끈
    garment(cx, 0.3, () => {
      mb.cylinder(0.045, 0.045, 0.012, 8, T(0.15, 0.86, 0.15, Math.PI / 2, 0, 0.2), { color: '#a07a3a', bone: BI.hips, noise: 0.03 });
      mb.box(0.008, 0.1, 0.008, T(0.14, 0.94, 0.15), { color: '#8a2a22', bone: BI.hips, noise: 0 });
    });
  }
  if (g.has('patches')) {
    // 해진 도포의 기운 자국
    garment(cx, 0.5, () => {
      mb.box(0.09, 0.08, 0.01, T(0.12, 0.62, 0.22, -0.15, 0.3, 0), { color: shade(c.bottom, 0.78), bone: BI.hips, noise: 0.02 });
      mb.box(0.07, 0.1, 0.01, T(-0.16, 0.42, -0.2, 0.15, 2.7, 0), { color: shade(c.bottom, 0.85), bone: BI.hips, noise: 0.02 });
    });
    mb.box(0.06, 0.07, 0.01, T(0.19, 1.02, -0.13, 0, 0.6, 0), { color: shade(c.top, 0.8), bone: BI.armL_lo, noise: 0 });
  }
  if (g.has('gold_trim')) {
    // 금빛 선단: 소맷부리·치맛단·허리·깃
    for (const side of [1, -1]) mb.cylinder(0.088, 0.088, 0.03, 6, T(0.19 * side, 0.885, 0), { color: c.trim, bone: side > 0 ? BI.armL_lo : BI.armR_lo, noise: 0 }, true);
    garment(cx, 0.5, () => pleatedSkirt(cx, 0.325, 0.335, 0.235, 0.27, 16, c.trim));
    garment(cx, 0, () => mb.box(0.03, 0.2, 0.014, T(-0.03, 1.36, 0.126, -0.08, 0, -0.55), { color: c.trim, bone: BI.chest, noise: 0 }));
    garment(cx, 0, () => {
      for (const zs of [1, -1]) mb.cylinder(0.04, 0.04, 0.008, 8, T(0, 1.27, zs * 0.128, Math.PI / 2, 0, 0), { color: c.trim, bone: BI.chest, noise: 0 });
    });
  }
  if (g.has('pouch')) {
    // 약통·탄약 주머니
    mb.box(0.1, 0.09, 0.05, T(-0.17, 0.9, 0.08, 0, 0.5, 0), { color: '#5a4028', bone: BI.hips, noise: 0.04 });
    mb.cylinder(0.025, 0.03, 0.1, 5, T(0.16, 0.88, 0.09), { color: '#3a2a1a', bone: BI.hips, noise: 0 });
  }
  buildGearM4(cx, g, waistY, waistR);
}

/** 두 점 사이 원기둥 (한 본에 묶음) */
function rod(cx: Ctx, a: [number, number, number], b: [number, number, number], r0: number, r1: number, seg: number, color: string, bone: number, noise = 0.04): void {
  const va = new THREE.Vector3(a[0], a[1], a[2]);
  const vb = new THREE.Vector3(b[0], b[1], b[2]);
  const d = vb.clone().sub(va);
  const len = d.length();
  if (len < 1e-4) return;
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  const m = new THREE.Matrix4().compose(va.clone().add(vb).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
  cx.mb.cylinder(r1, r0, len, seg, m, { color, bone, noise });
}

/** M4 팔도 확장 장비 */
function buildGearM4(cx: Ctx, g: Set<string>, waistY: number, waistR: number): void {
  const { mb, c } = cx;
  const IRONC = '#6e7072';
  if (g.has('sheath')) {
    // 환도 칼집: 왼허리에 비스듬히 (칼자루 앞·위)
    rod(cx, [0.215, 0.6, -0.3], [0.215, 1.08, 0.12], 0.024, 0.02, 5, '#1d1a18', BI.hips, 0.02);
    rod(cx, [0.215, 1.08, 0.12], [0.215, 1.2, 0.22], 0.017, 0.017, 5, '#24180f', BI.hips, 0);
    mb.cylinder(0.036, 0.036, 0.008, 7, T(0.215, 1.085, 0.125, 0.85, 0, 0), { color: '#a88a3e', bone: BI.hips, noise: 0 });
    for (const t of [0.3, 0.75]) mb.box(0.05, 0.014, 0.05, T(0.215, 0.6 + 0.48 * t, -0.3 + 0.42 * t, 0.85, 0, 0), { color: '#a88a3e', bone: BI.hips, noise: 0 });
  }
  if (g.has('back_flag_small')) {
    // 작은 영기: 등에 꽂은 짧은 깃대 + 삼각 깃발
    mb.box(0.018, 0.85, 0.018, T(0.05, 1.55, -0.19), { color: WOOD_DARK, bone: BI.chest, noise: 0 });
    mb.box(0.01, 0.24, 0.26, T(0.05, 1.82, -0.33), { color: c.flag, bone: BI.chest, noise: 0.04 });
    mb.box(0.012, 0.03, 0.27, T(0.05, 1.95, -0.33), { color: shade(c.flag, 0.65), bone: BI.chest, noise: 0 });
    mb.cone(0.016, 0.06, 4, T(0.05, 2.0, -0.19), { color: IRONC, bone: BI.chest, noise: 0 });
  }
  if (g.has('abacus')) {
    // 주판: 오른허리에 찬 나무 틀 + 알
    garment(cx, 0.3, () => {
      mb.box(0.2, 0.11, 0.025, T(-0.11, waistY - 0.1, waistR - 0.005, 0, -0.35, 0), { color: '#4a3220', bone: BI.hips, noise: 0.03 });
      for (let i = 0; i < 5; i++) mb.box(0.022, 0.07, 0.018, T(-0.17 + i * 0.03, waistY - 0.1, waistR + 0.01 - i * 0.01, 0, -0.35, 0), { color: '#d9c9a0', bone: BI.hips, noise: 0 });
    });
  }
  if (g.has('sickle')) {
    // 낫: 왼허리 띠에 꽂음
    rod(cx, [0.18, 0.72, 0.1], [0.18, 1.02, 0.12], 0.016, 0.016, 5, WOOD, BI.hips, 0.03);
    mb.box(0.012, 0.035, 0.2, T(0.18, 1.04, 0.2, -0.35, 0, 0), { color: IRONC, bone: BI.hips, noise: 0 });
  }
  if (g.has('homi')) {
    // 호미: 오른허리 띠에 꽂음
    rod(cx, [-0.18, 0.86, 0.1], [-0.18, 1.0, 0.12], 0.016, 0.016, 5, WOOD, BI.hips, 0.03);
    mb.box(0.012, 0.12, 0.06, T(-0.18, 0.8, 0.15, 0.5, 0, 0), { color: IRONC, bone: BI.hips, noise: 0 });
  }
  if (g.has('net_bundle')) {
    // 그물 꾸러미: 어깨에 둘러멘 둥근 그물 뭉치 + 찌
    mb.sphere(0.2, 6, 4, T(0.05, 1.22, -0.22, 0.2, 0, 0, 1.2, 0.85, 0.75), { color: '#8a7a58', bone: BI.chest, noise: 0.12 });
    for (let i = 0; i < 4; i++) mb.sphere(0.03, 4, 2, T(-0.14 + i * 0.1, 1.08 + (i % 2) * 0.12, -0.3), { color: '#d9cfae', bone: BI.chest, noise: 0 });
    mb.box(0.03, 0.42, 0.012, T(0.04, 1.28, 0.13, -0.1, 0, -0.55), { color: '#6e5e40', bone: BI.chest, noise: 0 });
  }
  if (g.has('mangtae')) {
    // 망태기: 오른 옆구리에 멘 새끼 그물 자루 + 어깨끈
    garment(cx, 0.25, () => {
      mb.cylinder(0.1, 0.075, 0.26, 6, T(-0.22, 0.82, -0.02, 0, 0, 0.08), { color: '#9a8458', bone: BI.hips, noise: 0.12, shadeBottom: 0.2 });
      for (const yy of [0.76, 0.86]) mb.cylinder(0.098, 0.098, 0.012, 6, T(-0.22, yy, -0.02), { color: '#6a5a3a', bone: BI.hips, noise: 0 }, true);
    });
    garment(cx, 0, () => {
      mb.box(0.025, 0.6, 0.012, T(-0.02, 1.2, 0.132, -0.06, 0, 0.62), { color: '#7a6a48', bone: BI.chest, noise: 0 });
      mb.box(0.025, 0.6, 0.012, T(-0.02, 1.2, -0.132, 0.06, 0, -0.62), { color: '#7a6a48', bone: BI.chest, noise: 0 });
    });
  }
  if (g.has('staff_hand')) {
    // 긴 지팡이(마대): 왼손에 짚음
    rod(cx, [0.19, 0.02, 0.08], [0.19, 1.62, 0.04], 0.022, 0.018, 5, WOOD_DARK, BI.handL, 0.05);
    mb.sphere(0.03, 4, 3, T(0.19, 1.64, 0.04), { color: WOOD, bone: BI.handL, noise: 0 });
  }
  if (g.has('firewood_back')) {
    // 등짐 장작: 등에 멘 장작단 + 멜빵
    for (let i = 0; i < 6; i++) {
      const row = Math.floor(i / 3);
      mb.cylinder(0.045, 0.045, 0.62, 5, T(-0.1 + (i % 3) * 0.1, 1.28 + row * 0.09, -0.21 - row * 0.03, 0, 0, Math.PI / 2 + (i % 2 ? 0.08 : -0.06)), { color: shade(WOOD, 1.1 - row * 0.1), bone: BI.chest, noise: 0.06 });
    }
    mb.box(0.36, 0.42, 0.04, T(0, 1.2, -0.16), { color: '#7a6448', bone: BI.chest, noise: 0.05 });
    for (const sx of [-1, 1]) mb.box(0.025, 0.42, 0.012, T(sx * 0.09, 1.3, 0.132, -0.1, 0, sx * 0.3), { color: '#6e5a3e', bone: BI.chest, noise: 0 });
  }
  if (g.has('heobeok')) {
    // 물구덕 + 물허벅: 등에 진 대바구니 속 둥근 물동이
    mb.cylinder(0.17, 0.15, 0.24, 7, T(0, 1.12, -0.3), { color: '#a48a58', bone: BI.chest, noise: 0.1, shadeBottom: 0.2 });
    mb.sphere(0.15, 7, 4, T(0, 1.3, -0.3, 0, 0, 0, 1, 0.85, 1), { color: '#6a4a32', bone: BI.chest, noise: 0.04 });
    mb.cylinder(0.035, 0.045, 0.08, 6, T(0, 1.45, -0.3), { color: '#5a3e2a', bone: BI.chest, noise: 0 });
    for (const sx of [-1, 1]) mb.box(0.028, 0.4, 0.012, T(sx * 0.09, 1.3, 0.13, -0.1, 0, sx * 0.3), { color: '#d9cfb4', bone: BI.chest, noise: 0 });
  }
  if (g.has('tewak')) {
    // 테왁(둥근 박 뒤웅박) + 망사리: 왼손에 듦
    mb.sphere(0.14, 7, 4, T(0.22, 0.78, 0.1, 0, 0, 0, 1, 0.86, 1), { color: '#e0c890', bone: BI.handL, noise: 0.05 });
    mb.cone(0.11, 0.3, 6, T(0.22, 0.56, 0.1, Math.PI, 0, 0), { color: '#7a6a4a', bone: BI.handL, noise: 0.1 }, true);
  }
  if (g.has('herb_back')) {
    // 약초 다발: 등에 멘 마른 풀뿌리 묶음
    for (let i = 0; i < 4; i++) {
      const x = -0.12 + i * 0.08;
      mb.cylinder(0.05, 0.035, 0.5, 5, T(x, 1.28, -0.2, -0.12, 0, (i - 1.5) * 0.12), { color: i % 2 ? '#7a7a46' : '#8f7a4e', bone: BI.chest, noise: 0.1 });
    }
    mb.box(0.36, 0.05, 0.12, T(0, 1.22, -0.2), { color: '#c9b58a', bone: BI.chest, noise: 0 });
    for (const sx of [-1, 1]) mb.box(0.025, 0.4, 0.012, T(sx * 0.09, 1.3, 0.132, -0.1, 0, sx * 0.3), { color: '#bfb393', bone: BI.chest, noise: 0 });
  }
  if (g.has('gonjang')) {
    // 곤장: 등에 비스듬히 멘 넓적한 붉은 매
    mb.box(0.09, 1.45, 0.022, T(0.0, 1.2, -0.17, 0, 0, -0.45), { color: '#7a2a1e', bone: BI.chest, noise: 0.04 });
    mb.box(0.05, 0.3, 0.03, T(0.0 + Math.sin(0.45) * 0.62, 1.2 - Math.cos(0.45) * 0.62, -0.17, 0, 0, -0.45), { color: '#3a2414', bone: BI.chest, noise: 0 });
  }
  if (g.has('fan')) {
    // 접은 부채: 왼허리 띠에 꽂음
    mb.box(0.03, 0.26, 0.02, T(0.1, waistY + 0.02, waistR + 0.01, 0.15, 0, -0.25), { color: '#3a2a1a', bone: BI.hips, noise: 0 });
  }
  if (g.has('fur_vest')) {
    // 털 배자 / 개가죽 조끼: 소매 없는 덧옷 + 털 테두리
    const fc = c.fur ?? '#6a5034';
    garment(cx, 0.1, () => {
      tube(cx, 0.176, 0.205, 0.9, 1.44, 8, fc, BI.chest, { open: true, noise: 0.1, sz: 0.78 });
      tube(cx, 0.208, 0.21, 0.88, 0.93, 8, shade(fc, 1.25), BI.chest, { open: true, noise: 0.1, sz: 0.78 });
      shoulders(cx, 0.44, 0.07, 0.18, 1.43, shade(fc, 1.2), 0.1);
    });
  }
  if (g.has('tatters')) {
    // 누더기: 해진 아랫단 자락 + 기운 자국
    garment(cx, 0.4, () => {
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + 0.3;
        mb.cone(0.04, 0.12, 3, T(Math.sin(a) * 0.17, 0.85, Math.cos(a) * 0.13, Math.PI, a, 0), { color: shade(c.top, 0.85 + (i % 3) * 0.08), bone: BI.hips, noise: 0.06 });
      }
    });
    mb.box(0.08, 0.07, 0.01, T(0.06, 1.28, 0.128, 0, 0, 0.2), { color: shade(c.top, 1.25), bone: BI.chest, noise: 0 });
    mb.box(0.07, 0.06, 0.01, T(-0.08, 1.05, -0.13, 0, Math.PI, -0.3), { color: shade(c.top, 0.7), bone: BI.chest, noise: 0 });
  }
  if (g.has('pelt_cape') || g.has('tiger_pelt')) {
    // 짐승 가죽 어깨걸이 (호피 = 줄무늬). 앞으로 늘어진 두 앞발
    const tiger = g.has('tiger_pelt');
    const pc = tiger ? '#c0782a' : c.fur ?? '#3a2c22';
    mb.box(0.46, 0.5, 0.035, T(0, 1.2, -0.155, 0.08, 0, 0), { color: pc, bone: BI.chest, noise: 0.1 });
    mb.box(0.5, 0.06, 0.3, T(0, 1.445, -0.01), { color: shade(pc, 1.1), bone: BI.chest, noise: 0.1 });
    for (const sx of [-1, 1]) {
      mb.box(0.13, 0.08, 0.26, T(sx * 0.2, 1.42, 0, 0, 0, -sx * 0.35), { color: pc, bone: BI.chest, noise: 0.1 });
      mb.box(0.06, 0.26, 0.025, T(sx * 0.09, 1.28, 0.135, -0.08, 0, sx * 0.1), { color: shade(pc, 0.9), bone: BI.chest, noise: 0.1 });
    }
    if (tiger) {
      for (let i = 0; i < 4; i++) mb.box(0.42, 0.03, 0.01, T(0, 1.02 + i * 0.12, -0.177 + i * 0.005, 0.08, 0, (i % 2 ? 0.1 : -0.1)), { color: '#1e1810', bone: BI.chest, noise: 0 });
    }
  }
  if (g.has('pickaxe_back')) {
    // 곡괭이: 등에 비스듬히 멤
    mb.box(0.035, 1.0, 0.035, T(0.02, 1.18, -0.19, 0, 0, 0.5), { color: WOOD, bone: BI.chest, noise: 0.05 });
    const hx = 0.02 - Math.sin(0.5) * 0.48, hy = 1.18 + Math.cos(0.5) * 0.48;
    mb.box(0.5, 0.045, 0.04, T(hx, hy, -0.19, 0, 0, 0.5 - 0.25), { color: IRONC, bone: BI.chest, noise: 0.03 });
  }
  if (g.has('pack')) {
    // 큰 등짐: 무명 보따리를 새끼로 묶어 짐 (책문 밀수단)
    mb.box(0.4, 0.42, 0.24, T(0, 1.2, -0.27, -0.06, 0, 0), { color: c.pack ?? '#bfae88', bone: BI.chest, noise: 0.08, shadeBottom: 0.2 });
    mb.box(0.42, 0.03, 0.26, T(0, 1.24, -0.27, -0.06, 0, 0), { color: '#6e5a3e', bone: BI.chest, noise: 0 });
    mb.box(0.03, 0.44, 0.26, T(0, 1.2, -0.27, -0.06, 0, 0), { color: '#6e5a3e', bone: BI.chest, noise: 0 });
    for (const sx of [-1, 1]) mb.box(0.03, 0.42, 0.012, T(sx * 0.09, 1.3, 0.135, -0.1, 0, sx * 0.3), { color: '#6e5a3e', bone: BI.chest, noise: 0 });
  }
  if (g.has('earth_stain')) {
    // 흙 묻은 옷자락 (광부)
    garment(cx, 0.3, () => {
      mb.box(0.12, 0.1, 0.01, T(0.08, 0.82, 0.172), { color: '#6a5236', bone: BI.hips, noise: 0.05 });
      mb.box(0.1, 0.08, 0.01, T(-0.1, 1.0, 0.17), { color: '#6a5236', bone: BI.hips, noise: 0.05 });
    });
  }
}

// ───────────────────────── 템플릿 ─────────────────────────

export interface CharacterTemplate {
  root: THREE.Group;
  mesh: THREE.SkinnedMesh;
  height: number;
  triangles: number;
}

function buildCharacterGeometry(spec: CharSpec): THREE.BufferGeometry {
  const mb = new MeshBuilder({ skin: true, seed: 11, soft: true, surface: 'cloth', bare: [spec.colors.skin, spec.colors.hair] });
  const cx: Ctx = { mb, marks: [], c: spec.colors, spec };
  buildHead(cx);
  buildHat(cx);
  buildOutfit(cx);
  buildGear(cx);
  const geo = mb.build();
  patchWeights(geo, cx.marks);
  const s = BODY_HEIGHT[spec.body] / 1.68;
  const w = BODY_WIDTH[spec.body];
  geo.scale(s * w, s, s * BODY_DEPTH[spec.body]);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  geo.userData.shared = true;
  return geo;
}

export function buildCharacterTemplate(entry: AssetManifestEntry, variant = 0): CharacterTemplate {
  const spec = resolveCharSpec(entry, variant);
  const raw = buildCharacterGeometry(spec);
  const geo = weld(raw, true);
  const s = BODY_HEIGHT[spec.body] / 1.68;
  const w = BODY_WIDTH[spec.body];
  const zs = BODY_DEPTH[spec.body];

  const bones: THREE.Bone[] = BONE_NAMES.map((n) => {
    const b = new THREE.Bone();
    b.name = n;
    return b;
  });
  for (let i = 0; i < bones.length; i++) {
    const p = BONE_PARENT[i];
    const r = REST[i];
    const pr = p >= 0 ? REST[p] : [0, 0, 0];
    bones[i].position.set((r[0] - pr[0]) * s * w, (r[1] - pr[1]) * s, (r[2] - pr[2]) * s * zs);
    if (p >= 0) bones[p].add(bones[i]);
  }
  const mesh = new THREE.SkinnedMesh(geo, MAT.body);
  mesh.name = 'body';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.add(bones[0]);
  const root = new THREE.Group();
  root.name = entry.assetId;
  root.add(mesh);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  mesh.bind(skeleton);
  const height = BODY_HEIGHT[spec.body];
  root.userData = { assetId: entry.assetId, source: 'procedural', height, body: spec.body, variant };
  return { root, mesh, height, triangles: raw.getAttribute('position').count / 3 };
}

// ───────────────────────── 임포스터 (정적, ≤220 삼각형) ─────────────────────────

function buildImpostorGeometry(spec: CharSpec): THREE.BufferGeometry {
  const mb = new MeshBuilder({ seed: 5, surface: 'none' });
  const c = spec.colors;
  const o = (color: string) => ({ color, noise: 0.03 });
  const robe = spec.outfit === 'dopo' || spec.outfit === 'durumagi' || spec.outfit === 'jeogori_chima' || spec.outfit === 'cheollik' || spec.outfit === 'qing_robe' || spec.outfit === 'haori_hakama';
  // 다리
  if (spec.outfit !== 'jeogori_chima') {
    const legC = spec.outfit === 'dujeonggap' || spec.outfit === 'cheollik' || spec.outfit === 'qing_robe' ? c.shoes
      : spec.outfit === 'haenyeo' || spec.gear.includes('bare_shins') ? c.skin : spec.gear.includes('haengjeon') ? c.legwrap : c.bottom;
    const robeLeg = spec.outfit === 'dopo' || spec.outfit === 'durumagi' || spec.outfit === 'cheollik' || spec.outfit === 'qing_robe' || spec.outfit === 'haori_hakama';
    for (const sx of [-1, 1]) {
      if (robeLeg) mb.box(0.11, 0.5, 0.12, T(sx * 0.095, 0.25, 0.01), o(legC));
      else mb.box(0.12, 0.88, 0.13, T(sx * 0.095, 0.44, 0.01), o(legC === c.bottom ? c.bottom : legC));
    }
    if (!robeLeg) mb.box(0.3, 0.2, 0.14, T(0, 0.82, 0), o(c.bottom));
  }
  // 하의 자락
  if (spec.outfit === 'jeogori_chima') mb.cylinder(0.14, 0.37, 1.25, 6, T(0, 0.64, 0, 0, 0, 0, 1, 1, 0.85), o(c.bottom), true);
  if (spec.outfit === 'dopo') mb.cylinder(0.18, 0.3, 0.92, 6, T(0, 0.6, 0, 0, 0, 0, 1, 1, 0.8), o(c.bottom), true);
  if (spec.outfit === 'durumagi') mb.cylinder(0.178, 0.285, 0.86, 6, T(0, 0.63, 0, 0, 0, 0, 1, 1, 0.8), o(c.bottom), true);
  if (spec.outfit === 'cheollik') mb.cylinder(0.17, 0.33, 0.77, 6, T(0, 0.63, 0, 0, 0, 0, 1, 1, 0.8), o(c.bottom), true);
  if (spec.outfit === 'dujeonggap' || spec.outfit === 'myeongap') mb.cylinder(0.2, 0.28, 0.5, 6, T(0, 0.72, 0, 0, 0, 0, 1, 1, 0.8), o(c.top), true);
  if (spec.outfit === 'qing_robe') mb.cylinder(0.178, 0.27, 0.9, 6, T(0, 0.53, 0, 0, 0, 0, 1, 1, 0.8), o(c.bottom), true);
  if (spec.outfit === 'haori_hakama') mb.cylinder(0.17, 0.27, 0.91, 6, T(0, 0.515, 0, 0, 0, 0, 1, 1, 0.82), o(c.bottom), true);
  if (spec.outfit === 'haenyeo') mb.cylinder(0.155, 0.19, 0.44, 6, T(0, 0.77, 0, 0, 0, 0, 1, 1, 0.8), o(c.bottom), true);
  if (spec.gear.includes('bare_shins') && !robe) for (const sx of [-1, 1]) mb.box(0.13, 0.42, 0.14, T(sx * 0.095, 0.7, 0.01), o(c.bottom));
  const vestLike = spec.outfit === 'jeonbok' || spec.outfit === 'kwaeja';
  if (vestLike) {
    const yb = spec.outfit === 'kwaeja' ? 0.92 : 0.96;
    mb.box(0.32, 0.95 + (0.96 - yb) * 2, 0.03, T(0, yb, 0.15), o(c.top));
    mb.box(0.32, 0.95 + (0.96 - yb) * 2, 0.03, T(0, yb, -0.15), o(c.top));
    if (spec.outfit === 'kwaeja') mb.box(0.33, 0.04, 0.33, T(0, 0.45, 0), o(c.trim));
  }
  // 몸통
  const pad = spec.outfit === 'padded' || spec.outfit === 'myeongap';
  const torsoC = vestLike ? c.sleeve : spec.outfit === 'open_vest' ? c.skin : c.top;
  const y0 = spec.outfit === 'jeogori_chima' ? 1.18 : spec.outfit === 'short_jacket' || spec.outfit === 'open_vest' ? 0.98 : spec.outfit === 'qing_robe' ? 0.84 : 0.9;
  mb.cylinder(pad ? 0.17 : 0.15, pad ? 0.2 : 0.175, 1.455 - y0, 6, T(0, (1.455 + y0) / 2, 0, 0, 0, 0, 1, 1, 0.72), o(torsoC), true);
  mb.box(pad ? 0.47 : 0.42, 0.07, pad ? 0.18 : 0.15, T(0, 1.42, 0), o(spec.outfit === 'open_vest' ? c.top : torsoC));
  if (spec.outfit === 'open_vest') {
    mb.box(0.4, 0.5, 0.03, T(0, 1.2, -0.135), o(c.top));
    for (const sx of [-1, 1]) mb.box(0.1, 0.5, 0.03, T(sx * 0.15, 1.2, 0.13), o(c.top));
  }
  if (!robe && spec.outfit !== 'dujeonggap') mb.box(0.37, 0.05, 0.27, T(0, 0.95, 0), o(c.belt));
  // 팔
  const sleeveC = vestLike ? c.sleeve : spec.outfit === 'open_vest' ? c.skin : c.top;
  const wideSl = spec.outfit === 'dopo' || spec.outfit === 'haori_hakama';
  const sw = wideSl ? 0.13 : pad ? 0.12 : 0.09;
  for (const sx of [-1, 1]) {
    if (spec.outfit === 'short_jacket') {
      mb.box(sw, 0.3, 0.1, T(sx * 0.2, 1.27, 0), o(sleeveC));
      mb.box(0.08, 0.32, 0.08, T(sx * 0.2, 0.96, 0), o(c.skin));
    } else mb.box(sw, 0.62, wideSl ? 0.2 : pad ? 0.12 : 0.1, T(sx * 0.2, 1.11, 0), o(spec.outfit === 'qing_robe' ? c.bottom : sleeveC));
    if (spec.outfit === 'qing_robe') mb.box(0.13, 0.3, 0.13, T(sx * 0.2, 1.27, 0), o(c.top));
  }
  // 머리 (목까지 늘린 구)
  mb.sphere(HR, 5, 3, T(0, HC - 0.02, 0, 0, 0, 0, 0.94, 1.3, 1), o(c.skin));
  if (spec.hat === 'none' || spec.hat === 'tangeon' || spec.hat === 'headband' || spec.hat === 'headcloth' || (spec.hat === 'suggeon' && spec.body !== 'female')) mb.dome(HR + 0.006, 5, 2, T(0, HC - 0.004, -0.008, -0.28, 0, 0), o(c.hair));
  if (spec.hair === 'teure') mb.cylinder(0.13, 0.13, 0.08, 6, T(0, HC + 0.09, -0.01), o(c.hair));
  if (spec.hair === 'chonmage') {
    mb.dome(HR + 0.006, 5, 2, T(0, HC - 0.01, -0.02, -1.05, 0, 0), o(c.hair));
    mb.box(0.03, 0.03, 0.11, T(0, HC + 0.098, -0.01), o(c.hair));
  }
  if (spec.hair === 'queue') mb.box(0.035, 0.5, 0.03, T(0, 1.3, -0.15), o(c.hair));
  // 쓰개
  const hc = c.hat;
  switch (spec.hat) {
    case 'heuknip':
    case 'heuknip_worn':
      mb.cylinder(0.24, 0.24, 0.01, 8, T(0, HC + 0.075, 0), o(hc));
      mb.cylinder(0.07, 0.082, 0.13, 5, T(0, HC + 0.14, 0), o(hc));
      break;
    case 'heuknip_tilt':
      mb.cylinder(0.24, 0.24, 0.01, 8, T(0.012, HC + 0.072, 0, -0.12, 0, -0.24), o(hc));
      mb.cylinder(0.07, 0.082, 0.13, 5, T(0.045, HC + 0.135, -0.008, -0.12, 0, -0.24), o(hc));
      break;
    case 'headcloth':
      mb.cylinder(0.108, 0.108, 0.06, 6, T(0, HC + 0.03, 0), o(hc), true);
      mb.box(0.05, 0.05, 0.04, T(0.07, HC + 0.04, 0.08), o(hc));
      break;
    case 'headband':
      mb.cylinder(0.108, 0.108, 0.045, 6, T(0, HC + 0.035, 0), o(c.band), true);
      mb.box(0.06, 0.26, 0.02, T(0, HC - 0.1, -0.13, 0.32, 0, 0), o(c.band));
      break;
    case 'heukgeon':
      mb.dome(HR + 0.016, 5, 2, T(0, HC - 0.004, -0.012, -0.3, 0, 0, 1, 1.18, 1.06), o(hc));
      mb.box(0.17, 0.26, 0.03, T(0, HC - 0.1, -0.11, 0.18, 0, 0), o(hc));
      break;
    case 'choirip_grand':
      mb.cylinder(0.215, 0.215, 0.012, 8, T(0, HC + 0.078, 0), o(hc));
      mb.cylinder(0.062, 0.076, 0.12, 5, T(0, HC + 0.138, 0), o(hc));
      mb.box(0.014, 0.32, 0.01, T(0.08, HC + 0.28, -0.07, -0.4, 0, -0.35), o('#2d5e4e'));
      break;
    case 'nambawi':
      mb.dome(HR + 0.018, 5, 2, T(0, HC - 0.006, -0.01, -0.2, 0, 0, 1.02, 1.05, 1.06), o(hc));
      mb.cylinder(0.12, 0.12, 0.035, 6, T(0, HC + 0.03, 0), o(c.accent), true);
      mb.box(0.22, 0.13, 0.12, T(0, HC - 0.05, -0.03), o(hc));
      break;
    case 'jeonlip':
    case 'jeonlip_small':
    case 'jeonlip_band':
    case 'jeonlip_gongjak': {
      const small = spec.hat === 'jeonlip_small';
      mb.cylinder(small ? 0.165 : 0.21, small ? 0.165 : 0.21, 0.014, 8, T(0, HC + 0.04, 0), o(hc));
      mb.dome(small ? 0.1 : 0.105, 5, 2, T(0, HC + 0.035, 0, 0, 0, 0, 1, small ? 1 : 1.15, 1), o(spec.hat === 'jeonlip_band' ? c.band : hc));
      mb.cone(0.04, 0.07, 3, T(0, HC + 0.18, 0, Math.PI, 0, 0), o(c.accent));
      if (spec.hat === 'jeonlip_gongjak') mb.box(0.014, 0.3, 0.01, T(0, HC + 0.26, -0.1, -0.55, 0, 0), o('#2d5e4e'));
      break;
    }
    case 'beonggeoji':
    case 'beonggeoji_ryeong':
      mb.cylinder(0.2, 0.2, 0.012, 8, T(0, HC + 0.055, 0), o(hc));
      mb.cylinder(0.05, 0.102, 0.25, 5, T(0, HC + 0.18, 0), o(hc));
      mb.cone(0.045, 0.08, 3, T(0, HC + 0.33, 0, Math.PI, 0, 0), o(c.accent));
      if (spec.hat === 'beonggeoji_ryeong') mb.box(0.075, 0.085, 0.01, T(0, HC + 0.15, 0.088, -0.19, 0, 0), o('#ece6d6'));
      break;
    case 'tugu_round':
      mb.dome(0.11, 5, 2, T(0, HC + 0.01, 0, 0, 0, 0, 1, 1.05, 1), o(hc));
      mb.sphere(0.03, 3, 2, T(0, HC + 0.16, 0), o(c.stud));
      mb.box(0.22, 0.13, 0.03, T(0, HC - 0.05, -0.1), o(shade(c.top, 0.9)));
      break;
    case 'dugeon':
      mb.dome(HR + 0.018, 5, 2, T(0, HC - 0.01, -0.01, -0.32, 0, 0, 1.02, 1.12, 1.06), o(hc));
      mb.box(0.15, 0.2, 0.03, T(0, HC - 0.1, -0.105, 0.2, 0, 0), o(hc));
      break;
    case 'fur_cap':
      mb.cylinder(0.12, 0.12, 0.085, 6, T(0, HC + 0.035, 0), o(c.accent), true);
      mb.dome(0.104, 5, 2, T(0, HC + 0.075, 0), o(hc));
      mb.box(0.23, 0.12, 0.13, T(0, HC - 0.04, -0.02), o(c.accent));
      break;
    case 'gwapimo':
      mb.dome(HR + 0.014, 5, 2, T(0, HC + 0.02, -0.006, 0, 0, 0, 1, 0.9, 1), o(hc));
      mb.sphere(0.026, 3, 2, T(0, HC + 0.125, 0), o(c.accent));
      break;
    case 'jeongdang':
      mb.cylinder(0.24, 0.275, 0.03, 8, T(0, HC + 0.07, 0), o(hc));
      mb.cylinder(0.085, 0.095, 0.08, 5, T(0, HC + 0.12, 0), o(hc));
      break;
    case 'tugu':
      mb.dome(0.112, 5, 2, T(0, HC + 0.005, 0, 0, 0, 0, 1, 1.25, 1), o(hc));
      mb.cone(0.018, 0.16, 3, T(0, HC + 0.2, 0), o(hc));
      mb.box(0.24, 0.15, 0.03, T(0, HC - 0.06, -0.1), o(c.top));
      break;
    case 'choirip':
      mb.cylinder(0.17, 0.17, 0.01, 8, T(0, HC + 0.075, 0), o(hc));
      mb.cylinder(0.058, 0.07, 0.1, 5, T(0, HC + 0.125, 0), o(hc));
      break;
    case 'satgat':
      mb.cone(0.3, 0.2, 8, T(0, HC + 0.14, 0), o(hc));
      break;
    case 'satgat_deep':
      mb.cone(0.34, 0.26, 8, T(0, HC + 0.082, 0), o(hc));
      break;
    case 'paraengi':
    case 'paraengi_cotton':
    case 'paraengi_cotton_big':
      mb.cylinder(0.19, 0.19, 0.012, 8, T(0, HC + 0.07, 0), o(hc));
      mb.dome(0.088, 5, 2, T(0, HC + 0.07, 0), o(hc));
      if (spec.hat === 'paraengi_cotton') for (const sx of [-1, 1]) mb.sphere(0.05, 3, 2, T(sx * 0.105, HC + 0.115, 0), o(c.accent));
      if (spec.hat === 'paraengi_cotton_big') {
        for (const sx of [-1, 1]) mb.sphere(0.07, 4, 2, T(sx * 0.11, HC + 0.125, -0.02), o(c.accent));
        mb.sphere(0.05, 3, 2, T(0, HC + 0.17, 0.06), o(c.accent));
      }
      break;
    case 'suggeon':
      mb.box(0.2, 0.05, 0.2, T(0, HC + 0.03, 0), o(hc));
      break;
    case 'tangeon':
      mb.box(0.17, 0.12, 0.17, T(0, HC + 0.1, 0), o(hc));
      break;
    case 'durumi':
      mb.dome(HR + 0.008, 5, 2, T(0, HC, -0.006, -0.18, 0, 0), o(hc));
      mb.box(0.05, 0.16, 0.02, T(0, HC - 0.04, -0.12, 0.25, 0, 0), o(hc));
      break;
    case 'jangot':
      mb.dome(0.118, 5, 2, T(0, HC - 0.012, -0.01, -0.2, 0, 0, 1, 1.18, 1.06), o(hc));
      mb.cylinder(0.15, 0.34, 1.0, 6, T(0, 1.0, 0, 0, 0, 0, 1, 1, 0.82), o(hc), true);
      break;
    default:
      break;
  }
  // 장비 실루엣
  if (spec.gear.includes('jige')) {
    for (const sx of [-1, 1]) mb.box(0.04, 1.25, 0.04, T(sx * 0.14, 1.1, -0.21), o(WOOD));
    mb.box(0.4, 0.34, 0.28, T(0, 1.2, -0.43), o('#c8b48a'));
  }
  if (spec.gear.includes('back_flag')) {
    mb.box(0.022, 1.2, 0.022, T(-0.06, 1.65, -0.2), o(WOOD_DARK));
    mb.box(0.012, 0.42, 0.3, T(-0.06, 2.02, -0.36), o(c.flag));
  }
  if (spec.gear.includes('quiver')) mb.box(0.09, 0.55, 0.09, T(0.06, 1.2, -0.18, 0, 0, -0.35), o('#5a3a22'));
  if (spec.gear.includes('cross_band')) {
    mb.box(0.07, 0.56, 0.02, T(0, 1.2, pad ? 0.155 : 0.135, 0, 0, 0.62), o(c.band));
    mb.box(0.07, 0.56, 0.02, T(0, 1.2, pad ? -0.155 : -0.135, 0, 0, -0.62), o(c.band));
  }
  if (spec.gear.includes('bundle')) mb.box(0.32, 0.26, 0.17, T(0, 1.2, -0.23), o('#d9cfb4'));
  if (spec.gear.includes('staff_back')) mb.box(0.04, 1.55, 0.04, T(0.02, 1.15, -0.2, 0, 0, 0.42), o(WOOD_DARK));
  if (spec.gear.includes('gold_trim')) mb.cylinder(0.335, 0.335, 0.04, 6, T(0, 0.25, 0, 0, 0, 0, 1, 1, 0.8), o(c.trim), true);
  if (spec.gear.includes('patch')) mb.box(0.13, 0.13, 0.01, T(0, 1.27, spec.outfit === 'jeonbok' ? 0.17 : 0.125), o('#ece6d6'));
  // M4 장비 실루엣
  const gs = new Set(spec.gear);
  if (gs.has('back_flag_small')) {
    mb.box(0.018, 0.85, 0.018, T(0.05, 1.55, -0.19), o(WOOD_DARK));
    mb.box(0.012, 0.24, 0.26, T(0.05, 1.82, -0.33), o(c.flag));
  }
  if (gs.has('sheath')) mb.box(0.04, 0.68, 0.05, T(0.215, 0.9, -0.08, 0.72, 0, 0), o('#1d1a18'));
  if (gs.has('net_bundle')) mb.sphere(0.2, 4, 3, T(0.05, 1.22, -0.22, 0, 0, 0, 1.2, 0.85, 0.75), o('#8a7a58'));
  if (gs.has('mangtae')) mb.box(0.18, 0.26, 0.16, T(-0.22, 0.82, -0.02), o('#9a8458'));
  if (gs.has('staff_hand')) mb.box(0.04, 1.6, 0.04, T(0.2, 0.82, 0.06), o(WOOD_DARK));
  if (gs.has('firewood_back')) mb.box(0.62, 0.3, 0.2, T(0, 1.3, -0.24), o(shade(WOOD, 1.05)));
  if (gs.has('heobeok')) {
    mb.cylinder(0.17, 0.15, 0.24, 5, T(0, 1.12, -0.3), o('#a48a58'));
    mb.sphere(0.15, 5, 3, T(0, 1.3, -0.3, 0, 0, 0, 1, 0.85, 1), o('#6a4a32'));
  }
  if (gs.has('tewak')) mb.sphere(0.14, 5, 3, T(0.22, 0.78, 0.1, 0, 0, 0, 1, 0.86, 1), o('#e0c890'));
  if (gs.has('herb_back')) mb.box(0.36, 0.5, 0.14, T(0, 1.28, -0.21), o('#857a4a'));
  if (gs.has('gonjang')) mb.box(0.09, 1.45, 0.03, T(0, 1.2, -0.17, 0, 0, -0.45), o('#7a2a1e'));
  if (gs.has('fur_vest')) mb.cylinder(0.18, 0.21, 0.54, 6, T(0, 1.17, 0, 0, 0, 0, 1, 1, 0.78), o(c.fur ?? '#6a5034'), true);
  if (gs.has('pelt_cape') || gs.has('tiger_pelt')) {
    const pc = gs.has('tiger_pelt') ? '#c0782a' : c.fur ?? '#3a2c22';
    mb.box(0.46, 0.5, 0.04, T(0, 1.2, -0.16), o(pc));
    mb.box(0.52, 0.07, 0.3, T(0, 1.445, 0), o(pc));
  }
  if (gs.has('pickaxe_back')) mb.box(0.04, 1.0, 0.04, T(0.02, 1.18, -0.19, 0, 0, 0.5), o(WOOD));
  if (gs.has('pack')) mb.box(0.4, 0.42, 0.24, T(0, 1.2, -0.27), o(c.pack ?? '#bfae88'));

  const geo = mb.build();
  const s = BODY_HEIGHT[spec.body] / 1.68;
  geo.scale(s * BODY_WIDTH[spec.body], s, s * BODY_DEPTH[spec.body]);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  geo.userData.shared = true;
  return geo;
}

// ───────────────────────── 팩토리 ─────────────────────────

export interface CharacterInstance {
  root: THREE.Object3D;
  mesh: THREE.SkinnedMesh;
  height: number;
}

export class CharacterFactory {
  private templates = new Map<string, CharacterTemplate>();
  private impostors = new Map<string, ImpostorResource>();

  getTemplate(entry: AssetManifestEntry, variant = 0): CharacterTemplate {
    const v = this.clampVariant(entry, variant);
    const key = `${entry.assetId}#${v}`;
    let t = this.templates.get(key);
    if (!t) {
      t = buildCharacterTemplate(entry, v);
      this.templates.set(key, t);
    }
    return t;
  }

  /** 지오메트리를 공유하는 새 인스턴스 (SkeletonUtils.clone) */
  instantiate(entry: AssetManifestEntry, variant = 0): CharacterInstance {
    const t = this.getTemplate(entry, variant);
    const root = skeletonClone(t.root);
    root.userData = { ...t.root.userData };
    let mesh: THREE.SkinnedMesh | null = null;
    root.traverse((o) => {
      if (!mesh && (o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh;
    });
    const m = mesh as unknown as THREE.SkinnedMesh;
    m.castShadow = true;
    m.frustumCulled = false;
    return { root, mesh: m, height: t.height };
  }

  getImpostor(entry: AssetManifestEntry, variant = 0): ImpostorResource {
    const v = this.clampVariant(entry, variant);
    const key = `${entry.assetId}#${v}`;
    let r = this.impostors.get(key);
    if (!r) {
      const spec = resolveCharSpec(entry, v);
      r = { geometry: buildImpostorGeometry(spec), material: MAT.body, height: BODY_HEIGHT[spec.body] };
      this.impostors.set(key, r);
    }
    return r;
  }

  private clampVariant(entry: AssetManifestEntry, variant: number): number {
    const n = characterVariantCount(entry);
    const v = Math.floor(variant || 0);
    return v < 0 || v >= n ? 0 : v;
  }

  dispose(): void {
    for (const t of this.templates.values()) {
      t.mesh.geometry.dispose();
      t.mesh.skeleton.dispose();
    }
    for (const r of this.impostors.values()) r.geometry.dispose();
    this.templates.clear();
    this.impostors.clear();
  }
}
