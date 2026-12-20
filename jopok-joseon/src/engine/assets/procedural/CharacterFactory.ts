import * as THREE from 'three';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { AssetManifestEntry } from '../../../core/types';
import type { ImpostorResource } from '../IAssetProvider';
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

export type BodyType = 'male' | 'female' | 'male_stout';

export const BODY_HEIGHT: Record<BodyType, number> = { male: 1.68, female: 1.58, male_stout: 1.72 };
const BODY_WIDTH: Record<BodyType, number> = { male: 1, female: 0.9, male_stout: 1.13 };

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
};

export function characterVariantCount(entry: AssetManifestEntry | undefined): number {
  if (!entry) return 1;
  const v = entry.procedural.variants;
  return 1 + (Array.isArray(v) ? v.length : 0);
}

export function resolveCharSpec(entry: AssetManifestEntry, variant = 0): CharSpec {
  const p = entry.procedural as Record<string, unknown>;
  const body = (['male', 'female', 'male_stout'].includes(String(p.body)) ? p.body : 'male') as BodyType;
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
  cx.mb.cylinder(rTop, rBot, h, seg, T(o.x ?? 0, (y0 + y1) / 2, o.z ?? 0, 0, 0, 0, o.sx ?? 1, 1, o.sz ?? 0.72), {
    color, bone, noise: o.noise ?? 0.04, shadeBottom: o.shadeBottom,
  }, o.open ?? false);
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
  mb.sphere(HR, 7, 5, T(0, HC, 0.004, 0, 0, 0, 0.94, 1.08, 1.0), { color: skin, bone: BI.head, noise: 0.02 });
  mb.box(0.024, 0.034, 0.03, T(0, HC - 0.014, 0.094), { color: shade(skin, 0.9), bone: BI.head, noise: 0 });
  for (const sx of [-1, 1]) mb.box(0.024, 0.011, 0.01, T(sx * 0.034, HC + 0.012, 0.088), { color: '#1a1410', bone: BI.head, noise: 0 });
  mb.cylinder(0.042, 0.047, 0.13, 6, T(0, 1.47, 0), { color: skin, bone: BI.neck, noise: 0.02 });

  // 수염: 갓·초립·탕건 쓴 사내 (양반·별감·상인)
  const autoBeard = spec.hat === 'heuknip' || spec.hat === 'choirip' || spec.hat === 'tangeon' || spec.outfit === 'cheollik';
  if (spec.body !== 'female' && (spec.beard ?? autoBeard)) {
    mb.cone(0.032, 0.075, 4, T(0, HC - 0.115, 0.07, Math.PI, 0, 0), { color: c.hair, bone: BI.head, noise: 0 });
  }

  // 머리카락
  const hat = spec.hat;
  const coverAll = hat === 'jangot' || hat === 'durumi' || (hat === 'suggeon' && spec.body === 'female');
  if (!coverAll) {
    mb.dome(HR + 0.01, 7, 3, T(0, HC - 0.004, -0.008, -0.28, 0, 0, 0.97, 1.1, 1.03), { color: c.hair, bone: BI.head, noise: 0.03 });
  }
  if (spec.hair === 'sangtu' && (hat === 'none' || hat === 'suggeon' || hat === 'durumi')) {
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
  switch (spec.hat) {
    case 'heuknip': {
      // 흑립(갓): 얇고 넓은 양태 + 원통 대우
      mb.cylinder(0.24, 0.24, 0.008, 14, T(0, HC + 0.075, 0), { color: hc, bone: H, noise: 0.02 });
      mb.cylinder(0.07, 0.082, 0.13, 10, T(0, HC + 0.075 + 0.065, 0), { color: hc, bone: H, noise: 0.02 });
      // 갓끈 (구슬끈)
      mb.box(0.008, 0.14, 0.008, T(0.07, HC - 0.02, 0.05, 0.25, 0, 0.1), { color: shade(c.accent, 0.8), bone: H, noise: 0 });
      mb.box(0.008, 0.14, 0.008, T(-0.07, HC - 0.02, 0.05, 0.25, 0, -0.1), { color: shade(c.accent, 0.8), bone: H, noise: 0 });
      break;
    }
    case 'jeonlip': {
      // 전립: 둥근 모정 + 넓고 평평한 테
      mb.dome(0.105, 8, 3, T(0, HC + 0.035, 0, 0, 0, 0, 1, 1.15, 1), { color: hc, bone: H, noise: 0.03 });
      mb.cylinder(0.215, 0.205, 0.014, 12, T(0, HC + 0.04, 0), { color: hc, bone: H, noise: 0.03 });
      // 붉은 상모(술) — accent
      mb.cone(0.04, 0.07, 5, T(0, HC + 0.18, 0, Math.PI, 0, 0), { color: c.accent, bone: H, noise: 0 });
      mb.box(0.03, 0.1, 0.02, T(0, HC + 0.12, -0.1, -0.5, 0, 0), { color: c.accent, bone: H, noise: 0 });
      if (spec.outfit === 'cheollik') {
        // 관원: 정자(頂子) + 뒤로 꽂은 깃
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
    case 'paraengi_cotton': {
      // 패랭이: 둥근 대오리 갓
      mb.cylinder(0.19, 0.19, 0.012, 12, T(0, HC + 0.07, 0), { color: hc, bone: H, noise: 0.05 });
      mb.dome(0.088, 7, 3, T(0, HC + 0.07, 0, 0, 0, 0, 1, 0.95, 1), { color: hc, bone: H, noise: 0.05 });
      if (spec.hat === 'paraengi_cotton') {
        for (const sx of [-1, 1]) mb.sphere(0.045, 5, 4, T(sx * 0.105, HC + 0.115, 0), { color: c.accent, bone: H, noise: 0.03 });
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
    default:
      break;
  }
}

type SleeveStyle = 'narrow' | 'wide' | 'flare' | 'armor';

function buildArms(cx: Ctx, style: SleeveStyle, sleeveColor: string, cuffColor?: string): void {
  const { mb, c } = cx;
  for (const side of [1, -1]) {
    const up = side > 0 ? BI.armL_up : BI.armR_up;
    const lo = side > 0 ? BI.armL_lo : BI.armR_lo;
    const hand = side > 0 ? BI.handL : BI.handR;
    const x = 0.19 * side;
    const wide = style === 'wide';
    // 어깨 + 위팔
    mb.sphere(0.058, 6, 4, T(x, 1.41, 0), { color: sleeveColor, bone: up, noise: 0.03 });
    mb.cylinder(wide ? 0.06 : 0.052, wide ? 0.066 : 0.047, 0.29, 6, T(x, 1.275, 0), { color: sleeveColor, bone: up, noise: 0.04 });
    // 아래팔
    mb.cylinder(0.046, 0.04, 0.25, 6, T(x, 1.005, 0), { color: sleeveColor, bone: lo, noise: 0.04 });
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
    mb.box(0.065, 0.09, 0.08, T(x, 0.83, 0.005), { color: c.skin, bone: hand, noise: 0.02 });
  }
}

type LegStyle = 'baji' | 'robe' | 'skirt' | 'boots';

function buildLegs(cx: Ctx, style: LegStyle, trouserColor: string): void {
  const { mb, c, spec } = cx;
  const wraps = spec.gear.includes('haengjeon');
  for (const side of [1, -1]) {
    const up = side > 0 ? BI.legL_up : BI.legR_up;
    const lo = side > 0 ? BI.legL_lo : BI.legR_lo;
    const foot = side > 0 ? BI.footL : BI.footR;
    const x = 0.095 * side;
    if (style !== 'skirt') {
      const baggy = style === 'baji';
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
    cx.mb.box(0.43, 0.075, 0.15, T(0, 1.415, 0), { color, bone: BI.chest, noise: 0.03 });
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
        mb.box(0.38, 0.06, 0.13, T(0, 1.405, 0), { color: c.top, bone: BI.chest, noise: 0.03 });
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
      garment(cx, 0, () => mb.box(0.42, 0.08, 0.16, T(0, 1.42, 0), { color: c.top, bone: BI.chest, noise: 0.03 }));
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
        mb.box(0.45, 0.08, 0.16, T(0, 1.415, 0), { color: c.top, bone: BI.chest, noise: 0.03 });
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
  if (g.has('pouch')) {
    // 약통·탄약 주머니
    mb.box(0.1, 0.09, 0.05, T(-0.17, 0.9, 0.08, 0, 0.5, 0), { color: '#5a4028', bone: BI.hips, noise: 0.04 });
    mb.cylinder(0.025, 0.03, 0.1, 5, T(0.16, 0.88, 0.09), { color: '#3a2a1a', bone: BI.hips, noise: 0 });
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
  const mb = new MeshBuilder({ skin: true, seed: 11 });
  const cx: Ctx = { mb, marks: [], c: spec.colors, spec };
  buildHead(cx);
  buildHat(cx);
  buildOutfit(cx);
  buildGear(cx);
  const geo = mb.build();
  patchWeights(geo, cx.marks);
  const s = BODY_HEIGHT[spec.body] / 1.68;
  const w = BODY_WIDTH[spec.body];
  geo.scale(s * w, s, s * (spec.body === 'male_stout' ? 1.08 : spec.body === 'female' ? 0.95 : 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  geo.userData.shared = true;
  return geo;
}

export function buildCharacterTemplate(entry: AssetManifestEntry, variant = 0): CharacterTemplate {
  const spec = resolveCharSpec(entry, variant);
  const geo = buildCharacterGeometry(spec);
  const s = BODY_HEIGHT[spec.body] / 1.68;
  const w = BODY_WIDTH[spec.body];
  const zs = spec.body === 'male_stout' ? 1.08 : spec.body === 'female' ? 0.95 : 1;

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
  const mesh = new THREE.SkinnedMesh(geo, MAT.standard);
  mesh.name = 'body';
  mesh.castShadow = true;
  mesh.receiveShadow = false;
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
  return { root, mesh, height, triangles: geo.getAttribute('position').count / 3 };
}

// ───────────────────────── 임포스터 (정적, ≤220 삼각형) ─────────────────────────

function buildImpostorGeometry(spec: CharSpec): THREE.BufferGeometry {
  const mb = new MeshBuilder({ seed: 5 });
  const c = spec.colors;
  const o = (color: string) => ({ color, noise: 0.03 });
  const robe = spec.outfit === 'dopo' || spec.outfit === 'durumagi' || spec.outfit === 'jeogori_chima' || spec.outfit === 'cheollik';
  // 다리
  if (spec.outfit !== 'jeogori_chima') {
    const legC = spec.outfit === 'dujeonggap' || spec.outfit === 'cheollik' ? c.shoes : spec.gear.includes('haengjeon') ? c.legwrap : c.bottom;
    const robeLeg = spec.outfit === 'dopo' || spec.outfit === 'durumagi' || spec.outfit === 'cheollik';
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
  if (spec.outfit === 'dujeonggap') mb.cylinder(0.2, 0.28, 0.5, 6, T(0, 0.72, 0, 0, 0, 0, 1, 1, 0.8), o(c.top), true);
  if (spec.outfit === 'jeonbok') {
    mb.box(0.32, 0.95, 0.03, T(0, 0.96, 0.15), o(c.top));
    mb.box(0.32, 0.95, 0.03, T(0, 0.96, -0.15), o(c.top));
  }
  // 몸통
  const torsoC = spec.outfit === 'jeonbok' ? c.sleeve : c.top;
  const y0 = spec.outfit === 'jeogori_chima' ? 1.18 : 0.9;
  mb.cylinder(0.15, 0.175, 1.455 - y0, 6, T(0, (1.455 + y0) / 2, 0, 0, 0, 0, 1, 1, 0.72), o(torsoC), true);
  mb.box(0.42, 0.07, 0.15, T(0, 1.42, 0), o(torsoC));
  if (!robe && spec.outfit !== 'dujeonggap') mb.box(0.37, 0.05, 0.27, T(0, 0.95, 0), o(spec.gear.includes('jeondae') || spec.gear.includes('sash') ? c.belt : c.belt));
  // 팔
  const sleeveC = spec.outfit === 'jeonbok' ? c.sleeve : c.top;
  const sw = spec.outfit === 'dopo' ? 0.13 : 0.09;
  for (const sx of [-1, 1]) mb.box(sw, 0.62, spec.outfit === 'dopo' ? 0.2 : 0.1, T(sx * 0.2, 1.11, 0), o(sleeveC));
  // 머리 (목까지 늘린 구)
  mb.sphere(HR, 5, 3, T(0, HC - 0.02, 0, 0, 0, 0, 0.94, 1.3, 1), o(c.skin));
  if (spec.hat === 'none' || spec.hat === 'tangeon' || (spec.hat === 'suggeon' && spec.body !== 'female')) mb.dome(HR + 0.006, 5, 2, T(0, HC - 0.004, -0.008, -0.28, 0, 0), o(c.hair));
  if (spec.hair === 'teure') mb.cylinder(0.13, 0.13, 0.08, 6, T(0, HC + 0.09, -0.01), o(c.hair));
  // 쓰개
  const hc = c.hat;
  switch (spec.hat) {
    case 'heuknip':
      mb.cylinder(0.24, 0.24, 0.01, 8, T(0, HC + 0.075, 0), o(hc));
      mb.cylinder(0.07, 0.082, 0.13, 5, T(0, HC + 0.14, 0), o(hc));
      break;
    case 'jeonlip':
      mb.cylinder(0.21, 0.21, 0.014, 8, T(0, HC + 0.04, 0), o(hc));
      mb.dome(0.105, 5, 2, T(0, HC + 0.035, 0, 0, 0, 0, 1, 1.15, 1), o(hc));
      mb.cone(0.04, 0.07, 3, T(0, HC + 0.18, 0, Math.PI, 0, 0), o(c.accent));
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
      mb.cylinder(0.19, 0.19, 0.012, 8, T(0, HC + 0.07, 0), o(hc));
      mb.dome(0.088, 5, 2, T(0, HC + 0.07, 0), o(hc));
      if (spec.hat === 'paraengi_cotton') for (const sx of [-1, 1]) mb.sphere(0.05, 3, 2, T(sx * 0.105, HC + 0.115, 0), o(c.accent));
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
  if (spec.gear.includes('patch')) mb.box(0.13, 0.13, 0.01, T(0, 1.27, spec.outfit === 'jeonbok' ? 0.17 : 0.125), o('#ece6d6'));

  const geo = mb.build();
  const s = BODY_HEIGHT[spec.body] / 1.68;
  geo.scale(s * BODY_WIDTH[spec.body], s, s);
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
      r = { geometry: buildImpostorGeometry(spec), material: MAT.standard, height: BODY_HEIGHT[spec.body] };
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
