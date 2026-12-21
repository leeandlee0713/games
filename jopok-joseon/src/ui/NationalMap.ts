import type { NationalMapData } from './HudTypes';

/**
 * M4 팔도 지도 (대동여지도 풍).
 * - 바다·뭍·산 음영처럼 글자 없는 바탕은 오프스크린 캔버스에 한 번만 그려 캐시합니다.
 * - 해안선·물길·산줄기·대로·고을·글자는 매번 벡터로 그려 확대해도 선명합니다 (보이는 조각만 그림).
 * - 같은 그리기 함수가 전체 지도(회전 없음)와 지방 미니맵(카메라 기준 회전)을 함께 맡습니다.
 * 좌표: 월드 미터, x = 동, z = 남. 화면 = M · (x, z).
 */

const TAU = Math.PI * 2;
const INK = '#1f1c18';
const SEAL = '#b83227';
const SEAL_D = '#8b2219';
const HANJI = '#f4ecd8';
const INDIGO = '#25405c';
const SEA = '#cdd8d3';
const LAND = '#efe3c3';
const RIVER_IN = '#b4c8cc';
const RIVER_OUT = '#2a3b4a';
const F_HANJA = '"Noto Serif KR", "Noto Serif CJK KR", "Source Han Serif K", "Batang", serif';
const F_BODY = '"Gowun Batang", "Noto Serif KR", "Batang", serif';

/** 1리 — 실측 약 400 m 를 1:15 로 줄인 게임 안 거리 */
export const NAT_SEA = SEA;
export const RI_M = 400 / 15;
/** 산줄기 톱니 기본 간격 (m) */
const TICK_STEP = 110;
/** 대로 방점 간격: 10리 */
const DOT_STEP = RI_M * 10;
/** 바탕 캐시 최대 크기 (px) */
const BASE_MAX = 2048;

export type Affine = [number, number, number, number, number, number];
export interface WorldRect {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}
export interface NatPaintOpts {
  /** 월드 → 화면(장치 px) 아핀 */
  M: Affine;
  /** 장치 px / m */
  k: number;
  /** 글자·기호 크기 배율 (CSS px → 장치 px) */
  g: number;
  /** 화면에 보이는 월드 범위 (축 정렬, 회전 시 외접 사각형) */
  view: WorldRect;
  /** 지방 미니맵 모드 (도 이름 생략, 거점 원 항상) */
  mini: boolean;
  time: number;
  /** 한양 상세 지도 그림 (확대하면 hanyangRect 자리에 끼워 그림) */
  inset?: { img: CanvasImageSource; rect: WorldRect } | null;
  hoverHub?: string | null;
}

export type NatGlyph = 'town1' | 'town2' | 'town3' | 'station' | 'ferry' | 'hub' | 'border' | 'road' | 'range' | 'pborder' | 'river' | 'peak';

interface Chunk {
  pts: Float64Array;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  ref: number;
}

interface Tick {
  x: number;
  z: number;
  /** 바깥쪽 법선 (단위) */
  nx: number;
  nz: number;
  /** 진행 방향 (단위) */
  tx: number;
  tz: number;
  s: number;
}

interface LabelBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

type Hub = NationalMapData['hubs'][number];

function ctx2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return ctx;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function arr<T>(v: T[] | undefined | null): T[] {
  return Array.isArray(v) ? v : [];
}

function nums(v: unknown): number[] {
  return Array.isArray(v) ? (v as number[]) : [];
}

/** 평탄 점열을 size 점씩 조각내고 조각마다 경계 상자를 둠 (이웃 조각과 한 점 겹침) */
function chunkify(pts: number[], closed: boolean, ref: number, size = 40): Chunk[] {
  const n = Math.floor(pts.length / 2);
  if (n < 2) return [];
  const src = closed ? pts.concat([pts[0], pts[1]]) : pts;
  const total = closed ? n + 1 : n;
  const out: Chunk[] = [];
  for (let s = 0; s < total - 1; s += size - 1) {
    const e = Math.min(total, s + size);
    const p = new Float64Array((e - s) * 2);
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (let i = s; i < e; i++) {
      const x = src[i * 2];
      const z = src[i * 2 + 1];
      p[(i - s) * 2] = x;
      p[(i - s) * 2 + 1] = z;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    out.push({ pts: p, minX, minZ, maxX, maxZ, ref });
    if (e >= total) break;
  }
  return out;
}

function hit(c: { minX: number; minZ: number; maxX: number; maxZ: number }, v: WorldRect, pad: number): boolean {
  return c.maxX >= v.minX - pad && c.minX <= v.maxX + pad && c.maxZ >= v.minZ - pad && c.minZ <= v.maxZ + pad;
}

function inView(x: number, z: number, v: WorldRect, pad: number): boolean {
  return x >= v.minX - pad && x <= v.maxX + pad && z >= v.minZ - pad && z <= v.maxZ + pad;
}

/** 경로를 점 간격 minStep 미만은 건너뛰며 그림 (월드 좌표) */
function trace(ctx: CanvasRenderingContext2D, p: Float64Array, minStep2: number): void {
  const n = p.length / 2;
  if (n < 2) return;
  let lx = p[0];
  let lz = p[1];
  ctx.moveTo(lx, lz);
  for (let i = 1; i < n; i++) {
    const x = p[i * 2];
    const z = p[i * 2 + 1];
    const dx = x - lx;
    const dz = z - lz;
    if (i === n - 1 || dx * dx + dz * dz >= minStep2) {
      ctx.lineTo(x, z);
      lx = x;
      lz = z;
    }
  }
}

function tracePlain(ctx: CanvasRenderingContext2D, pts: number[], closed: boolean): void {
  const n = Math.floor(pts.length / 2);
  if (n < 2) return;
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 1; i < n; i++) ctx.lineTo(pts[i * 2], pts[i * 2 + 1]);
  if (closed) ctx.closePath();
}

/** 점열을 따라 step 간격 점들 (누적 거리 기준) */
function samplePolyline(pts: number[], step: number, fn: (x: number, z: number, tx: number, tz: number, i: number) => void): void {
  const n = Math.floor(pts.length / 2);
  let carry = 0;
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    const x0 = pts[i * 2];
    const z0 = pts[i * 2 + 1];
    const dx = pts[i * 2 + 2] - x0;
    const dz = pts[i * 2 + 3] - z0;
    const len = Math.hypot(dx, dz);
    if (len <= 1e-6) continue;
    const tx = dx / len;
    const tz = dz / len;
    let d = carry === 0 && i === 0 ? 0 : step - carry;
    while (d <= len) {
      fn(x0 + tx * d, z0 + tz * d, tx, tz, idx++);
      d += step;
    }
    carry = len - (d - step);
  }
}

function polyLength(pts: number[]): number {
  let L = 0;
  for (let i = 0; i + 3 < pts.length; i += 2) L += Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]);
  return L;
}

/** 점열의 길이 절반 지점 */
function midPoint(pts: number[]): [number, number, number] {
  const L = polyLength(pts);
  let acc = 0;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const seg = Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]);
    if (acc + seg >= L / 2 && seg > 0) {
      const t = (L / 2 - acc) / seg;
      const ang = Math.atan2(pts[i + 3] - pts[i + 1], pts[i + 2] - pts[i]);
      return [pts[i] + (pts[i + 2] - pts[i]) * t, pts[i + 1] + (pts[i + 3] - pts[i + 1]) * t, ang];
    }
    acc += seg;
  }
  return [pts[0] ?? 0, pts[1] ?? 0, 0];
}

/** 짧은 선분들(격자 경계)을 끝점끼리 이어 긴 점열로 묶음 (갈림 지점에서 끊음) */
function chainSegments(segs: number[][]): number[][] {
  const edges: [number, number, number, number][] = [];
  for (const sg of segs) {
    const p = nums(sg);
    for (let i = 0; i + 3 < p.length; i += 2) edges.push([p[i], p[i + 1], p[i + 2], p[i + 3]]);
  }
  const key = (x: number, z: number): string => `${Math.round(x)},${Math.round(z)}`;
  const adj = new Map<string, number[]>();
  edges.forEach((e, i) => {
    for (const k of [key(e[0], e[1]), key(e[2], e[3])]) {
      const l = adj.get(k);
      if (l) l.push(i);
      else adj.set(k, [i]);
    }
  });
  const used = new Uint8Array(edges.length);
  const out: number[][] = [];
  const walk = (x: number, z: number, from: number): number[] => {
    const pts: number[] = [];
    let cx = x;
    let cz = z;
    let prev = from;
    for (;;) {
      const l = adj.get(key(cx, cz)) ?? [];
      if (l.length !== 2) break;
      const nx = l[0] === prev ? l[1] : l[0];
      if (used[nx]) break;
      used[nx] = 1;
      const e = edges[nx];
      const fwd = key(e[0], e[1]) === key(cx, cz);
      cx = fwd ? e[2] : e[0];
      cz = fwd ? e[3] : e[1];
      pts.push(cx, cz);
      prev = nx;
    }
    return pts;
  };
  edges.forEach((e, i) => {
    if (used[i]) return;
    used[i] = 1;
    const ahead = walk(e[2], e[3], i);
    const back = walk(e[0], e[1], i);
    const line: number[] = [];
    for (let j = back.length - 2; j >= 0; j -= 2) line.push(back[j], back[j + 1]);
    line.push(e[0], e[1], e[2], e[3], ...ahead);
    out.push(line);
  });
  return out;
}

/** 차이킨 다듬기 (끝점 유지) — 계단 모양 경계를 부드럽게 */
function chaikin(pts: number[], iters: number): number[] {
  let p = pts;
  for (let it = 0; it < iters; it++) {
    const n = p.length / 2;
    if (n < 3) return p;
    const q: number[] = [p[0], p[1]];
    for (let i = 0; i < n - 1; i++) {
      const x0 = p[i * 2];
      const z0 = p[i * 2 + 1];
      const x1 = p[i * 2 + 2];
      const z1 = p[i * 2 + 3];
      q.push(x0 * 0.75 + x1 * 0.25, z0 * 0.75 + z1 * 0.25, x0 * 0.25 + x1 * 0.75, z0 * 0.25 + z1 * 0.75);
    }
    q.push(p[(n - 1) * 2], p[(n - 1) * 2 + 1]);
    p = q;
  }
  return p;
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [122, 58, 100];
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

// ───────────────────────── 기호 (범례에서도 씀) ─────────────────────────

function sealBox(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, text: string, rot = 0): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  const s = size;
  ctx.fillStyle = SEAL;
  ctx.fillRect(-s / 2, -s / 2, s, s);
  ctx.strokeStyle = 'rgba(244, 236, 216, 0.75)';
  ctx.lineWidth = Math.max(0.8, s * 0.06);
  ctx.strokeRect(-s / 2 + s * 0.09, -s / 2 + s * 0.09, s * 0.82, s * 0.82);
  ctx.fillStyle = HANJI;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const chars = Array.from(text);
  if (chars.length <= 1) {
    ctx.font = `900 ${s * 0.62}px ${F_HANJA}`;
    ctx.fillText(text, 0, s * 0.03);
  } else if (chars.length === 2) {
    // 세로쓰기 두 글자
    ctx.font = `900 ${s * 0.4}px ${F_HANJA}`;
    ctx.fillText(chars[0], 0, -s * 0.19);
    ctx.fillText(chars[1], 0, s * 0.21);
  } else {
    // 네 글자: 오른쪽 열부터 세로
    ctx.font = `900 ${s * 0.34}px ${F_HANJA}`;
    const cols = [chars.slice(0, 2), chars.slice(2, 4)];
    cols.forEach((col, ci) => {
      col.forEach((ch, ri) => ctx.fillText(ch, (ci === 0 ? 1 : -1) * s * 0.19, (ri === 0 ? -1 : 1) * s * 0.19));
    });
  }
  ctx.restore();
}

/** 지도 기호 하나를 화면 (x, y)에 (g = 크기 배율) */
export function drawNatGlyph(ctx: CanvasRenderingContext2D, kind: NatGlyph, x: number, y: number, g: number, hanja?: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  switch (kind) {
    case 'town1': {
      // 감영: 겹원 + 붉은 속
      ctx.beginPath();
      ctx.arc(0, 0, 5 * g, 0, TAU);
      ctx.fillStyle = HANJI;
      ctx.fill();
      ctx.lineWidth = 1.3 * g;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 3.1 * g, 0, TAU);
      ctx.fillStyle = SEAL;
      ctx.fill();
      ctx.lineWidth = 0.8 * g;
      ctx.stroke();
      break;
    }
    case 'town2': {
      // 목·부: 네모 + 먹점
      const r = 3.6 * g;
      ctx.fillStyle = HANJI;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.lineWidth = 1.2 * g;
      ctx.strokeStyle = INK;
      ctx.strokeRect(-r, -r, r * 2, r * 2);
      ctx.beginPath();
      ctx.arc(0, 0, 1.1 * g, 0, TAU);
      ctx.fillStyle = INK;
      ctx.fill();
      break;
    }
    case 'town3': {
      // 군·현: 작은 원
      ctx.beginPath();
      ctx.arc(0, 0, 2.7 * g, 0, TAU);
      ctx.fillStyle = HANJI;
      ctx.fill();
      ctx.lineWidth = 1.1 * g;
      ctx.strokeStyle = INK;
      ctx.stroke();
      break;
    }
    case 'station': {
      const r = 4 * g;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fillStyle = '#6b4a2b';
      ctx.fill();
      ctx.lineWidth = 0.9 * g;
      ctx.strokeStyle = HANJI;
      ctx.stroke();
      ctx.fillStyle = HANJI;
      ctx.font = `700 ${r * 1.3}px ${F_HANJA}`;
      ctx.fillText('역', 0, 0.3 * g);
      break;
    }
    case 'ferry': {
      const r = 4 * g;
      ctx.beginPath();
      ctx.moveTo(-r, -r * 0.8);
      ctx.lineTo(r, -r * 0.8);
      ctx.lineTo(r * 0.75, r * 0.9);
      ctx.lineTo(-r * 0.75, r * 0.9);
      ctx.closePath();
      ctx.fillStyle = '#3e6d8e';
      ctx.fill();
      ctx.lineWidth = 0.9 * g;
      ctx.strokeStyle = HANJI;
      ctx.stroke();
      ctx.fillStyle = HANJI;
      ctx.font = `700 ${r * 1.25}px ${F_HANJA}`;
      ctx.fillText('도', 0, 0.3 * g);
      break;
    }
    case 'hub': {
      const s = 11 * g;
      ctx.lineWidth = 2.6 * g;
      ctx.strokeStyle = HANJI;
      ctx.strokeRect(-s / 2 - 1.6 * g, -s / 2 - 1.6 * g, s + 3.2 * g, s + 3.2 * g);
      ctx.lineWidth = 1.2 * g;
      ctx.strokeStyle = SEAL;
      ctx.strokeRect(-s / 2 - 1.6 * g, -s / 2 - 1.6 * g, s + 3.2 * g, s + 3.2 * g);
      ctx.restore();
      sealBox(ctx, x, y, s, hanja ? Array.from(hanja)[0] : '거');
      return;
    }
    case 'border': {
      ctx.setLineDash([5 * g, 3 * g]);
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(-8 * g, 0);
      ctx.lineTo(8 * g, 0);
      ctx.lineWidth = 4.6 * g;
      ctx.strokeStyle = 'rgba(244, 236, 216, 0.8)';
      ctx.stroke();
      ctx.lineWidth = 2.4 * g;
      ctx.strokeStyle = SEAL_D;
      ctx.stroke();
      break;
    }
    case 'pborder': {
      ctx.setLineDash([3 * g, 2.5 * g]);
      ctx.beginPath();
      ctx.moveTo(-8 * g, 0);
      ctx.lineTo(8 * g, 0);
      ctx.lineWidth = 1.2 * g;
      ctx.strokeStyle = 'rgba(31, 28, 24, 0.7)';
      ctx.stroke();
      break;
    }
    case 'road': {
      ctx.beginPath();
      ctx.moveTo(-8 * g, 0);
      ctx.lineTo(8 * g, 0);
      ctx.lineWidth = 1.6 * g;
      ctx.strokeStyle = SEAL;
      ctx.stroke();
      ctx.fillStyle = SEAL_D;
      for (const px of [-5, 0, 5]) {
        ctx.beginPath();
        ctx.arc(px * g, 0, 1.5 * g, 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'range': {
      ctx.beginPath();
      ctx.moveTo(-8 * g, 2 * g);
      ctx.lineTo(8 * g, 2 * g);
      ctx.lineWidth = 2.4 * g;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.fillStyle = INK;
      for (const [px, hh] of [[-5.5, 4.5], [0, 6], [5.5, 4]] as const) {
        ctx.beginPath();
        ctx.moveTo((px - 2.4) * g, 2 * g);
        ctx.lineTo(px * g, (2 - hh) * g);
        ctx.lineTo((px + 2.4) * g, 2 * g);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'river': {
      ctx.beginPath();
      ctx.moveTo(-8 * g, 1 * g);
      ctx.quadraticCurveTo(0, -3 * g, 8 * g, 1 * g);
      ctx.lineWidth = 4.4 * g;
      ctx.strokeStyle = RIVER_OUT;
      ctx.stroke();
      ctx.lineWidth = 2.6 * g;
      ctx.strokeStyle = RIVER_IN;
      ctx.stroke();
      break;
    }
    case 'peak': {
      drawPeakShape(ctx, 0, 0, g, 1);
      break;
    }
  }
  ctx.restore();
}

/** 작은 산 기호 (세 봉우리) */
function drawPeakShape(ctx: CanvasRenderingContext2D, x: number, y: number, g: number, big: number): void {
  const w = 7 * g * big;
  const hh = 7.5 * g * big;
  ctx.beginPath();
  ctx.moveTo(x - w, y + hh * 0.35);
  ctx.quadraticCurveTo(x - w * 0.62, y - hh * 0.2, x - w * 0.42, y - hh * 0.1);
  ctx.quadraticCurveTo(x - w * 0.15, y - hh * 0.95, x, y - hh * 0.75);
  ctx.quadraticCurveTo(x + w * 0.2, y - hh * 1.05, x + w * 0.42, y - hh * 0.15);
  ctx.quadraticCurveTo(x + w * 0.66, y - hh * 0.25, x + w, y + hh * 0.35);
  ctx.closePath();
  ctx.fillStyle = 'rgba(77, 94, 60, 0.85)';
  ctx.fill();
  ctx.lineWidth = 1.1 * g;
  ctx.strokeStyle = INK;
  ctx.stroke();
  // 골 주름
  ctx.beginPath();
  ctx.moveTo(x - w * 0.15, y - hh * 0.55);
  ctx.lineTo(x - w * 0.25, y + hh * 0.2);
  ctx.moveTo(x + w * 0.22, y - hh * 0.5);
  ctx.lineTo(x + w * 0.3, y + hh * 0.2);
  ctx.lineWidth = 0.7 * g;
  ctx.stroke();
}

// ───────────────────────── 본체 ─────────────────────────

export class NationalMap {
  readonly data: NationalMapData;
  /** 바다·뭍·산 음영 (글자 없음) */
  readonly base: HTMLCanvasElement;
  readonly bounds: WorldRect;
  private readonly coast: Chunk[] = [];
  private readonly rivers: Chunk[] = [];
  private readonly roads: Chunk[] = [];
  private readonly ranges: Chunk[] = [];
  private readonly pborders: Chunk[] = [];
  private readonly border: Chunk[] = [];
  private readonly ticks: Tick[] = [];
  private readonly dots: Float64Array;
  private readonly riverLabels: { x: number; z: number; text: string; len: number }[] = [];
  private readonly rangeLabels: { x: number; z: number; text: string; len: number }[] = [];
  private readonly peaks: NationalMapData['peaks'];
  private readonly towns: NationalMapData['towns'];
  private labels: LabelBox[] = [];

  constructor(raw: NationalMapData) {
    // relief.h 가 JSON 숫자 배열로 올 수도 있음
    const rel = raw.relief;
    const relief = rel
      ? { ...rel, h: rel.h instanceof Int16Array ? rel.h : Int16Array.from(nums(rel.h as unknown)) }
      : { cols: 0, rows: 0, cell: 1, minX: 0, minZ: 0, h: new Int16Array(0) };
    this.data = {
      ...raw,
      relief,
      coast: arr(raw.coast),
      rivers: arr(raw.rivers),
      ranges: arr(raw.ranges),
      peaks: arr(raw.peaks),
      roads: arr(raw.roads),
      provinces: arr(raw.provinces),
      provinceBorders: arr(raw.provinceBorders),
      border: nums(raw.border),
      hubs: arr(raw.hubs),
      towns: arr(raw.towns),
      stations: arr(raw.stations),
      // 나루는 양쪽 끝(a·b)과 가운데(cx·cz)로 올 수도 있음
      ferries: arr(raw.ferries).map((f) => {
        const o = f as typeof f & { cx?: number; cz?: number; a?: { x: number; z: number } };
        return { ...f, x: Number.isFinite(f.x) ? f.x : o.cx ?? o.a?.x ?? 0, z: Number.isFinite(f.z) ? f.z : o.cz ?? o.a?.z ?? 0 };
      }),
    };
    const d = this.data;
    this.bounds = { minX: d.bounds.minX, minZ: d.bounds.minZ, maxX: d.bounds.maxX, maxZ: d.bounds.maxZ };

    d.coast.forEach((c, i) => this.coast.push(...chunkify(nums(c.pts), true, i)));
    d.rivers.forEach((r, i) => {
      const p = nums(r.pts);
      this.rivers.push(...chunkify(p, false, i));
      const len = polyLength(p);
      if (len > 0) {
        const [mx, mz] = midPoint(p);
        this.riverLabels.push({ x: mx, z: mz, text: r.name, len });
      }
    });
    d.roads.forEach((r, i) => this.roads.push(...chunkify(nums(r.pts), false, i)));
    d.ranges.forEach((r, i) => {
      const p = nums(r.pts);
      this.ranges.push(...chunkify(p, false, i));
      const rnd = mulberry32(977 + i * 131);
      samplePolyline(p, TICK_STEP, (x, z, tx, tz, k) => {
        const side = k % 2 === 0 ? 1 : -1;
        this.ticks.push({ x, z, tx, tz, nx: tz * side, nz: -tx * side, s: 0.7 + rnd() * 0.6 });
      });
      const len = polyLength(p);
      if (len > 0 && r.name) {
        const [mx, mz] = midPoint(p);
        this.rangeLabels.push({ x: mx, z: mz, text: r.name, len });
      }
    });
    chainSegments(d.provinceBorders).forEach((b, i) => this.pborders.push(...chunkify(chaikin(b, 3), false, i)));
    this.border.push(...chunkify(d.border, false, 0));
    const dots: number[] = [];
    for (const r of d.roads) samplePolyline(nums(r.pts), DOT_STEP, (x, z, _tx, _tz, k) => dots.push(x, z, k));
    this.dots = new Float64Array(dots);
    this.riverLabels.sort((a, b) => b.len - a.len);
    this.rangeLabels.sort((a, b) => b.len - a.len);
    this.peaks = d.peaks.slice().sort((a, b) => b.h - a.h);
    this.towns = d.towns.slice().sort((a, b) => a.rank - b.rank);

    this.base = this.renderBase();
  }

  // ─────────────────────────── 바탕 캐시 ───────────────────────────

  private grainTile(seed: number, rgb: [number, number, number], maxA: number): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = 160;
    const g = ctx2d(c);
    const img = g.createImageData(160, 160);
    const rnd = mulberry32(seed);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = rnd();
      img.data[i] = rgb[0];
      img.data[i + 1] = rgb[1];
      img.data[i + 2] = rgb[2];
      img.data[i + 3] = Math.floor(v * v * maxA);
    }
    g.putImageData(img, 0, 0);
    g.lineCap = 'round';
    for (let i = 0; i < 50; i++) {
      const x = rnd() * 160;
      const y = rnd() * 160;
      const len = 6 + rnd() * 20;
      const a = rnd() * TAU;
      g.strokeStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${0.04 + rnd() * 0.07})`;
      g.lineWidth = 0.4 + rnd() * 0.6;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + Math.cos(a) * len * 0.5 + (rnd() - 0.5) * 6, y + Math.sin(a) * len * 0.5 + (rnd() - 0.5) * 6, x + Math.cos(a) * len, y + Math.sin(a) * len);
      g.stroke();
    }
    return c;
  }

  /** 물결 무늬 (바다) */
  private waveTile(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = 120;
    c.height = 60;
    const g = ctx2d(c);
    const rnd = mulberry32(4421);
    g.strokeStyle = 'rgba(37, 64, 92, 0.12)';
    g.lineWidth = 0.8;
    g.lineCap = 'round';
    for (let row = 0; row < 4; row++) {
      const y0 = 8 + row * 15;
      const x0 = (row % 2) * 30 + rnd() * 8;
      for (let k = 0; k < 2; k++) {
        const x = x0 + k * 60;
        g.beginPath();
        g.moveTo(x, y0);
        g.quadraticCurveTo(x + 7, y0 - 4, x + 14, y0);
        g.quadraticCurveTo(x + 21, y0 + 4, x + 28, y0);
        g.stroke();
      }
    }
    return c;
  }

  private landPath(ctx: CanvasRenderingContext2D): void {
    ctx.beginPath();
    for (const c of this.data.coast) tracePlain(ctx, nums(c.pts), true);
  }

  private renderBase(): HTMLCanvasElement {
    const b = this.bounds;
    const w = Math.max(1, b.maxX - b.minX);
    const hgt = Math.max(1, b.maxZ - b.minZ);
    const s = BASE_MAX / Math.max(w, hgt);
    const W = Math.max(1, Math.ceil(w * s));
    const H = Math.max(1, Math.ceil(hgt * s));
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = ctx2d(c);
    const world = (): void => ctx.setTransform(s, 0, 0, s, -b.minX * s, -b.minZ * s);
    const ident = (): void => ctx.setTransform(1, 0, 0, 1, 0, 0);

    // 바다: 옅은 쪽빛 + 한지 결 + 물결
    ctx.fillStyle = SEA;
    ctx.fillRect(0, 0, W, H);
    const seaGrain = ctx.createPattern(this.grainTile(611, [60, 80, 96], 26), 'repeat');
    if (seaGrain) {
      ctx.fillStyle = seaGrain;
      ctx.fillRect(0, 0, W, H);
    }
    const wave = ctx.createPattern(this.waveTile(), 'repeat');
    if (wave) {
      ctx.fillStyle = wave;
      ctx.fillRect(0, 0, W, H);
    }

    // 물가 짙은 띠 (뭍을 덮으면 바다 쪽만 남음)
    world();
    ctx.lineJoin = 'round';
    for (const [lw, a] of [[1600, 0.1], [800, 0.12], [320, 0.14]] as const) {
      this.landPath(ctx);
      ctx.lineWidth = lw;
      ctx.strokeStyle = `rgba(37, 64, 92, ${a})`;
      ctx.stroke();
    }

    // 뭍
    this.landPath(ctx);
    ctx.fillStyle = LAND;
    ctx.fill();
    ctx.save();
    this.landPath(ctx);
    ctx.clip();
    ident();
    const landGrain = ctx.createPattern(this.grainTile(1791, [96, 76, 46], 30), 'repeat');
    if (landGrain) {
      ctx.fillStyle = landGrain;
      ctx.fillRect(0, 0, W, H);
    }
    world();
    const shade = this.reliefLayers();
    if (shade) {
      const r = this.data.relief;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(shade.tint, r.minX, r.minZ, r.cols * r.cell, r.rows * r.cell);
      ctx.drawImage(shade.shade, r.minX, r.minZ, r.cols * r.cell, r.rows * r.cell);
    }
    ctx.restore();

    return c;
  }

  /** 고도 격자 → 산 음영(빛: 북서) + 높이 먹빛 */
  private reliefLayers(): { shade: HTMLCanvasElement; tint: HTMLCanvasElement } | null {
    const r = this.data.relief;
    const { cols, rows, cell } = r;
    const hgt = r.h;
    if (cols < 3 || rows < 3 || hgt.length < cols * rows || !(cell > 0)) return null;
    let hmax = 1;
    for (let i = 0; i < cols * rows; i++) if (hgt[i] > hmax) hmax = hgt[i];
    const at = (cx: number, cz: number): number => hgt[Math.min(rows - 1, Math.max(0, cz)) * cols + Math.min(cols - 1, Math.max(0, cx))];
    const gx = new Float32Array(cols * rows);
    const gz = new Float32Array(cols * rows);
    const mags: number[] = [];
    for (let z = 0; z < rows; z++) {
      for (let x = 0; x < cols; x++) {
        const i = z * cols + x;
        const dx = (at(x + 1, z) - at(x - 1, z)) / (2 * cell);
        const dz = (at(x, z + 1) - at(x, z - 1)) / (2 * cell);
        gx[i] = dx;
        gz[i] = dz;
        if (hgt[i] > 0 && (i & 3) === 0) mags.push(Math.hypot(dx, dz));
      }
    }
    mags.sort((a, b) => a - b);
    const p95 = mags.length ? mags[Math.floor(mags.length * 0.95)] : 0;
    const ex = p95 > 1e-6 ? 0.75 / p95 : 1;
    // 빛 방향 (북서 위)
    let lx = -0.62;
    let ly = 0.7;
    let lz = -0.62;
    const ll = Math.hypot(lx, ly, lz);
    lx /= ll;
    ly /= ll;
    lz /= ll;
    const mk = (): [HTMLCanvasElement, CanvasRenderingContext2D, ImageData] => {
      const c = document.createElement('canvas');
      c.width = cols;
      c.height = rows;
      const g = ctx2d(c);
      return [c, g, g.createImageData(cols, rows)];
    };
    const [sc, sg, simg] = mk();
    const [tc, tg, timg] = mk();
    for (let i = 0; i < cols * rows; i++) {
      const hv = hgt[i];
      if (hv <= 0) continue;
      let nx = -gx[i] * ex;
      let nz = -gz[i] * ex;
      let ny = 1;
      const nl = Math.hypot(nx, ny, nz);
      nx /= nl;
      ny /= nl;
      nz /= nl;
      const dd = nx * lx + ny * ly + nz * lz - ly;
      const o = i * 4;
      if (dd < 0) {
        simg.data[o] = 74;
        simg.data[o + 1] = 56;
        simg.data[o + 2] = 34;
        simg.data[o + 3] = Math.round(Math.min(0.32, -dd * 0.8) * 255);
      } else {
        simg.data[o] = 255;
        simg.data[o + 1] = 251;
        simg.data[o + 2] = 238;
        simg.data[o + 3] = Math.round(Math.min(0.2, dd * 0.7) * 255);
      }
      const t = Math.pow(Math.min(1, hv / hmax), 0.8);
      timg.data[o] = 84;
      timg.data[o + 1] = 96;
      timg.data[o + 2] = 66;
      timg.data[o + 3] = Math.round(t * 0.24 * 255);
    }
    sg.putImageData(simg, 0, 0);
    tg.putImageData(timg, 0, 0);
    return { shade: sc, tint: tc };
  }

  // ─────────────────────────── 조회 ───────────────────────────

  /** 화면 좌표 근처의 거점 (전체 지도 툴팁) */
  hubAt(sx: number, sy: number, M: Affine, k: number, g: number): Hub | null {
    let best: Hub | null = null;
    let bd = Infinity;
    for (const hb of this.data.hubs) {
      const x = M[0] * hb.x + M[2] * hb.z + M[4];
      const y = M[1] * hb.x + M[3] * hb.z + M[5];
      const d = Math.hypot(sx - x, sy - y);
      const lim = Math.max(11 * g, hb.r * k);
      if (d < lim && d < bd) {
        bd = d;
        best = hb;
      }
    }
    return best;
  }

  provinceHanja(id: string): string {
    return this.data.provinces.find((p) => p.id === id)?.hanja ?? '';
  }

  // ─────────────────────────── 그리기 ───────────────────────────

  private place(x0: number, y0: number, x1: number, y1: number): boolean {
    for (const b of this.labels) if (x0 < b.x1 && x1 > b.x0 && y0 < b.y1 && y1 > b.y0) return false;
    this.labels.push({ x0, y0, x1, y1 });
    return true;
  }

  /**
   * 글자 붙이기 (겹치면 생략). anchor: 'r' = 기호 오른쪽, 'c' = 가운데, 'b' = 아래
   * main 은 한자(또는 주 이름), sub 는 작게 붙는 한글
   */
  private label(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    main: string,
    sub: string,
    o: { size: number; g: number; color?: string; subColor?: string; anchor?: 'r' | 'c' | 'b'; off?: number; force?: boolean; box?: string; weight?: number; font?: string },
  ): boolean {
    // 한자를 한글로 바꾼 뒤 같은 이름이 두 번 나오지 않게
    if (sub === main) sub = '';
    if (!main && sub) {
      main = sub;
      sub = '';
    }
    const g = o.g;
    const size = o.size;
    const subSize = size * 0.78;
    ctx.font = `${o.weight ?? 700} ${size}px ${o.font ?? F_HANJA}`;
    const mw = main ? ctx.measureText(main).width : 0;
    ctx.font = `400 ${subSize}px ${F_BODY}`;
    const sw = sub ? ctx.measureText(sub).width : 0;
    const gap = main && sub ? 0.3 * size : 0;
    const tw = mw + gap + sw;
    const th = size * 1.15;
    const off = o.off ?? 6 * g;
    let lx: number;
    let ly: number;
    const anchor = o.anchor ?? 'r';
    if (anchor === 'r') {
      lx = x + off;
      ly = y;
    } else if (anchor === 'b') {
      lx = x - tw / 2;
      ly = y + off + th / 2;
    } else {
      lx = x - tw / 2;
      ly = y;
    }
    const pad = 2 * g;
    if (!this.place(lx - pad, ly - th / 2 - pad, lx + tw + pad, ly + th / 2 + pad) && !o.force) return false;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    if (o.box) {
      ctx.fillStyle = 'rgba(244, 236, 216, 0.92)';
      ctx.fillRect(lx - 3 * g, ly - th / 2 - 1 * g, tw + 6 * g, th + 2 * g);
      ctx.lineWidth = 1.2 * g;
      ctx.strokeStyle = o.box;
      ctx.strokeRect(lx - 3 * g, ly - th / 2 - 1 * g, tw + 6 * g, th + 2 * g);
    }
    if (main) {
      ctx.font = `${o.weight ?? 700} ${size}px ${o.font ?? F_HANJA}`;
      if (!o.box) {
        ctx.lineWidth = 3 * g;
        ctx.strokeStyle = 'rgba(244, 236, 216, 0.85)';
        ctx.strokeText(main, lx, ly);
      }
      ctx.fillStyle = o.color ?? INK;
      ctx.fillText(main, lx, ly);
    }
    if (sub) {
      ctx.font = `400 ${subSize}px ${F_BODY}`;
      const sx = lx + mw + gap;
      if (!o.box) {
        ctx.lineWidth = 2.6 * g;
        ctx.strokeStyle = 'rgba(244, 236, 216, 0.85)';
        ctx.strokeText(sub, sx, ly + size * 0.06);
      }
      ctx.fillStyle = o.subColor ?? o.color ?? INK;
      ctx.fillText(sub, sx, ly + size * 0.06);
    }
    return true;
  }

  /** 지도 그리기 (전체 지도 / 지방 미니맵 공용) */
  paint(ctx: CanvasRenderingContext2D, o: NatPaintOpts): void {
    const { M, k, g, view: v } = o;
    const d = this.data;
    const kc = k / g; // CSS px / m — 상세도 판정
    const W = (n: number): number => (n * g) / k; // CSS px → 월드
    const step2 = (1.25 / k) ** 2;
    const pad = W(12);
    const world = (): void => ctx.setTransform(M[0], M[1], M[2], M[3], M[4], M[5]);
    const ident = (): void => ctx.setTransform(1, 0, 0, 1, 0, 0);
    const toS = (x: number, z: number): [number, number] => [M[0] * x + M[2] * z + M[4], M[1] * x + M[3] * z + M[5]];
    const b = this.bounds;
    this.labels = [];

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // 1. 바탕
    world();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.base, b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ);

    // 도엽 테두리 (전체 지도)
    if (!o.mini) {
      ctx.lineJoin = 'miter';
      ctx.lineWidth = W(3);
      ctx.strokeStyle = 'rgba(31, 28, 24, 0.85)';
      ctx.strokeRect(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ);
      ctx.lineWidth = W(1);
      ctx.strokeRect(b.minX - W(6), b.minZ - W(6), b.maxX - b.minX + W(12), b.maxZ - b.minZ + W(12));
      ctx.lineJoin = 'round';
    }

    // 2. 한양 상세 지도 (확대 시)
    let insetA = 0;
    const ins = o.inset;
    if (ins) {
      const rw = (ins.rect.maxX - ins.rect.minX) * k;
      insetA = Math.max(0, Math.min(1, (rw - 46 * g) / (70 * g)));
      if (insetA > 0 && hit(ins.rect, v, 0)) {
        ctx.globalAlpha = insetA;
        ctx.drawImage(ins.img, ins.rect.minX, ins.rect.minZ, ins.rect.maxX - ins.rect.minX, ins.rect.maxZ - ins.rect.minZ);
        ctx.globalAlpha = 1;
      }
    }

    // 3. 도 경계 (점선)
    ctx.beginPath();
    for (const c of this.pborders) if (hit(c, v, pad)) trace(ctx, c.pts, step2);
    ctx.setLineDash([W(4), W(3.2)]);
    ctx.lineCap = 'butt';
    ctx.lineWidth = W(o.mini ? 1.6 : 1.2);
    ctx.strokeStyle = 'rgba(31, 28, 24, 0.55)';
    ctx.stroke();

    // 4. 국경 (굵은 점선)
    ctx.beginPath();
    for (const c of this.border) if (hit(c, v, pad)) trace(ctx, c.pts, step2);
    ctx.setLineDash([W(7), W(4.5)]);
    ctx.lineWidth = W(5);
    ctx.strokeStyle = 'rgba(244, 236, 216, 0.7)';
    ctx.stroke();
    ctx.lineWidth = W(2.6);
    ctx.strokeStyle = SEAL_D;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineCap = 'round';

    // 5. 물길 (쌍선, 실제 폭)
    const riverW = (i: number): number => Math.max(W(o.mini ? 1.8 : 1.5), d.rivers[i]?.width ?? 0);
    const visRivers = this.rivers.filter((c) => hit(c, v, pad + (d.rivers[c.ref]?.width ?? 0)));
    for (const pass of [0, 1]) {
      for (const c of visRivers) {
        const wv = riverW(c.ref);
        ctx.beginPath();
        trace(ctx, c.pts, step2);
        ctx.lineWidth = pass === 0 ? wv + W(1.7) : wv;
        ctx.strokeStyle = pass === 0 ? RIVER_OUT : RIVER_IN;
        ctx.stroke();
      }
    }

    // 5b. 호수·못
    for (const lk of d.lakes ?? []) {
      ctx.beginPath();
      tracePlain(ctx, lk.pts, true);
      ctx.fillStyle = RIVER_IN;
      ctx.fill();
      ctx.lineWidth = W(1.1);
      ctx.strokeStyle = RIVER_OUT;
      ctx.stroke();
    }

    // 6. 해안선
    ctx.beginPath();
    for (const c of this.coast) if (hit(c, v, pad)) trace(ctx, c.pts, step2);
    ctx.lineWidth = W(o.mini ? 1.7 : 1.25);
    ctx.strokeStyle = 'rgba(31, 28, 24, 0.88)';
    ctx.stroke();

    // 7. 산줄기 (굵은 먹선 + 봉우리 톱니)
    const rangeLw = Math.min(4.2, 2 + kc * 22);
    ctx.beginPath();
    for (const c of this.ranges) if (hit(c, v, pad)) trace(ctx, c.pts, step2);
    ctx.lineWidth = W(rangeLw);
    ctx.strokeStyle = 'rgba(31, 28, 24, 0.9)';
    ctx.stroke();
    let every = 1;
    while (TICK_STEP * every * kc < 7 && every < 256) every *= 2;
    const tickH = Math.min(o.mini ? 6.5 : 7, Math.max(3, TICK_STEP * every * kc * 0.6));
    ctx.beginPath();
    for (let i = 0; i < this.ticks.length; i += every) {
      const t = this.ticks[i];
      if (!inView(t.x, t.z, v, pad)) continue;
      const hh = W(tickH * t.s);
      const half = W(Math.min(tickH * 0.5, 3.6));
      const bx = t.x + t.nx * W(rangeLw * 0.35);
      const bz = t.z + t.nz * W(rangeLw * 0.35);
      ctx.moveTo(bx - t.tx * half, bz - t.tz * half);
      ctx.lineTo(bx + t.nx * hh, bz + t.nz * hh);
      ctx.lineTo(bx + t.tx * half, bz + t.tz * half);
      ctx.closePath();
    }
    ctx.fillStyle = 'rgba(31, 28, 24, 0.86)';
    ctx.fill();

    // 8. 대로 (붉은 선 + 10리 방점)
    ctx.beginPath();
    for (const c of this.roads) if (hit(c, v, pad)) trace(ctx, c.pts, step2);
    if (o.mini) {
      ctx.lineWidth = W(4.2);
      ctx.strokeStyle = 'rgba(244, 236, 216, 0.55)';
      ctx.stroke();
    }
    ctx.lineWidth = W(o.mini ? 2.2 : 1.5);
    ctx.strokeStyle = 'rgba(184, 50, 39, 0.9)';
    ctx.stroke();
    let dEvery = 1;
    for (const n of [1, 2, 5, 10, 20, 50, 100]) {
      dEvery = n;
      if (DOT_STEP * n * kc >= 9) break;
    }
    ident();
    ctx.beginPath();
    const dr = (o.mini ? 1.9 : 1.6) * g;
    for (let i = 0; i < this.dots.length; i += 3) {
      if (this.dots[i + 2] % dEvery !== 0) continue;
      const x = this.dots[i];
      const z = this.dots[i + 1];
      if (!inView(x, z, v, pad)) continue;
      const [sx, sy] = toS(x, z);
      ctx.moveTo(sx + dr, sy);
      ctx.arc(sx, sy, dr, 0, TAU);
    }
    ctx.fillStyle = SEAL_D;
    ctx.fill();

    // 9. 도 이름 (큰 한자 + 작은 한글) — 전체 지도만
    if (!o.mini) {
      const fade = kc > 0.05 ? Math.max(0.25, 1 - (kc - 0.05) / 0.06) : 1;
      const size = Math.max(22, Math.min(48, 30 * Math.pow(kc / 0.014, 0.4))) * g;
      for (const p of d.provinces) {
        if (!inView(p.labelX, p.labelZ, v, W(200))) continue;
        const [sx, sy] = toS(p.labelX, p.labelZ);
        const [cr, cg, cb] = hexToRgb(p.color || '#7a3a64');
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.font = `900 ${size}px ${F_HANJA}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const chars = Array.from(p.hanja || p.name);
        const sp = size * 1.08;
        const total = sp * (chars.length - 1);
        // 붓 자국 밑줄 (도 색)
        ctx.beginPath();
        ctx.moveTo(sx - total / 2 - size * 0.4, sy + size * 0.62);
        ctx.quadraticCurveTo(sx, sy + size * 0.5, sx + total / 2 + size * 0.45, sy + size * 0.66);
        ctx.lineWidth = size * 0.16;
        ctx.strokeStyle = `rgba(${cr}, ${cg}, ${cb}, 0.45)`;
        ctx.stroke();
        chars.forEach((ch, i) => {
          const cx = sx - total / 2 + i * sp;
          ctx.lineWidth = size * 0.14;
          ctx.strokeStyle = 'rgba(244, 236, 216, 0.55)';
          ctx.strokeText(ch, cx, sy);
          ctx.fillStyle = 'rgba(31, 28, 24, 0.62)';
          ctx.fillText(ch, cx, sy);
        });
        ctx.font = `400 ${size * 0.36}px ${F_BODY}`;
        ctx.fillStyle = 'rgba(31, 28, 24, 0.7)';
        if (p.hanja && p.hanja !== p.name) ctx.fillText(p.name, sx, sy + size * 0.98);
        ctx.restore();
      }
    }

    // 10. 거점 원 (확대 시·미니맵)
    world();
    for (const hb of d.hubs) {
      const rs = hb.r * k;
      if (rs < 7 * g || !inView(hb.x, hb.z, v, hb.r + pad)) continue;
      ctx.beginPath();
      ctx.arc(hb.x, hb.z, hb.r, 0, TAU);
      ctx.fillStyle = 'rgba(184, 50, 39, 0.07)';
      ctx.fill();
      ctx.setLineDash([W(5), W(4)]);
      ctx.lineWidth = W(1.5);
      ctx.strokeStyle = 'rgba(184, 50, 39, 0.75)';
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ident();

    // 11. 기호
    const pk = this.peaks;
    for (let i = 0; i < pk.length; i++) {
      const p = pk[i];
      if (!inView(p.x, p.z, v, pad)) continue;
      if (!o.mini && kc < 0.02 && i >= 12) continue;
      const [sx, sy] = toS(p.x, p.z);
      drawPeakShape(ctx, sx, sy, g, i < 5 ? 1.15 : 0.9);
    }
    const showT3 = kc >= 0.016;
    for (const t of this.towns) {
      if (t.rank === 3 && !showT3) continue;
      if (!inView(t.x, t.z, v, pad)) continue;
      const [sx, sy] = toS(t.x, t.z);
      drawNatGlyph(ctx, t.rank === 1 ? 'town1' : t.rank === 2 ? 'town2' : 'town3', sx, sy, g);
    }
    if (kc >= 0.018) {
      for (const st of d.stations) {
        if (!inView(st.x, st.z, v, pad)) continue;
        const [sx, sy] = toS(st.x, st.z);
        if (kc >= 0.034) drawNatGlyph(ctx, 'station', sx, sy, g * (o.mini ? 0.95 : 0.85));
        else {
          ctx.beginPath();
          ctx.arc(sx, sy, 1.7 * g, 0, TAU);
          ctx.fillStyle = '#6b4a2b';
          ctx.fill();
        }
      }
    }
    if (kc >= 0.022) {
      for (const f of d.ferries) {
        if (!inView(f.x, f.z, v, pad)) continue;
        const [sx, sy] = toS(f.x, f.z);
        drawNatGlyph(ctx, 'ferry', sx, sy, g * 0.85);
      }
    }

    // 한양 낙관
    const hr = d.hanyangRect;
    if (hr && hr.length === 4) {
      const cx = (hr[0] + hr[2]) / 2;
      const cz = (hr[1] + hr[3]) / 2;
      if (inView(cx, cz, v, W(40) + 1000)) {
        if (insetA < 0.99) {
          const [sx, sy] = toS(cx, cz);
          ctx.globalAlpha = 1 - insetA * 0.7;
          sealBox(ctx, sx, sy, 21 * g, '한양', -0.05);
          ctx.globalAlpha = 1;
          this.place(sx - 12 * g, sy - 12 * g, sx + 12 * g, sy + 12 * g);
        } else {
          const [sx, sy] = toS(Math.max(hr[0], hr[2]), Math.min(hr[1], hr[3]));
          sealBox(ctx, sx + 9 * g, sy + 9 * g, 15 * g, '한양', 0.06);
        }
      }
    }

    // 거점 (붉은 인장)
    const visHubs: [Hub, number, number][] = [];
    for (const hb of d.hubs) {
      if (!inView(hb.x, hb.z, v, pad)) continue;
      const [sx, sy] = toS(hb.x, hb.z);
      const hov = o.hoverHub === hb.id;
      drawNatGlyph(ctx, 'hub', sx, sy, g * (hov ? 1.3 : 1), hb.hanja);
      this.place(sx - 8 * g, sy - 8 * g, sx + 8 * g, sy + 8 * g);
      visHubs.push([hb, sx, sy]);
    }

    // 12. 글자 (우선순위 순)
    const fs = (n: number): number => n * g;
    for (const [hb, sx, sy] of visHubs) {
      this.label(ctx, sx, sy, hb.name, hb.hanja, { size: fs(12), g, color: SEAL_D, subColor: SEAL, box: SEAL, off: 11 * g, font: F_BODY, force: o.hoverHub === hb.id });
    }
    for (const t of this.towns) {
      if (t.rank !== 1 || !inView(t.x, t.z, v, pad)) continue;
      const [sx, sy] = toS(t.x, t.z);
      this.label(ctx, sx, sy, t.hanja ?? '', t.name, { size: fs(12), g, off: 7 * g });
    }
    const peakLim = o.mini ? pk.length : kc < 0.02 ? 6 : kc < 0.04 ? 20 : pk.length;
    for (let i = 0; i < Math.min(peakLim, pk.length); i++) {
      const p = pk[i];
      if (!inView(p.x, p.z, v, pad)) continue;
      const [sx, sy] = toS(p.x, p.z);
      this.label(ctx, sx, sy, p.hanja ?? '', p.name, { size: fs(10.5), g, color: '#2f3a25', anchor: 'b', off: 3 * g });
    }
    if (kc >= 0.02 || o.mini) {
      for (const t of this.towns) {
        if (t.rank !== 2 || !inView(t.x, t.z, v, pad)) continue;
        const [sx, sy] = toS(t.x, t.z);
        this.label(ctx, sx, sy, t.hanja ?? '', t.name, { size: fs(10.5), g, off: 6 * g });
      }
    }
    const rivLim = o.mini ? this.riverLabels.length : kc < 0.02 ? 5 : kc < 0.04 ? 14 : this.riverLabels.length;
    for (let i = 0; i < Math.min(rivLim, this.riverLabels.length); i++) {
      const rl = this.riverLabels[i];
      if (!inView(rl.x, rl.z, v, pad)) continue;
      const [sx, sy] = toS(rl.x, rl.z);
      this.label(ctx, sx, sy, '', rl.text, { size: fs(11), g, color: INDIGO, anchor: 'c' });
    }
    if (kc >= 0.03 && !o.mini) {
      for (const rl of this.rangeLabels.slice(0, 10)) {
        if (!inView(rl.x, rl.z, v, pad)) continue;
        const [sx, sy] = toS(rl.x, rl.z);
        this.label(ctx, sx, sy - 10 * g, '', rl.text, { size: fs(10), g, color: 'rgba(31, 28, 24, 0.75)', anchor: 'c' });
      }
    }
    if (kc >= 0.038 || o.mini) {
      for (const t of this.towns) {
        if (t.rank !== 3 || !inView(t.x, t.z, v, pad)) continue;
        const [sx, sy] = toS(t.x, t.z);
        this.label(ctx, sx, sy, t.hanja ?? '', t.name, { size: fs(9.5), g, off: 5 * g });
      }
    }
    if (kc >= 0.06 || o.mini) {
      for (const st of d.stations) {
        if (!inView(st.x, st.z, v, pad)) continue;
        const [sx, sy] = toS(st.x, st.z);
        this.label(ctx, sx, sy, '', st.name, { size: fs(9), g, color: '#5a3d22', off: 6 * g });
      }
      for (const f of d.ferries) {
        if (!inView(f.x, f.z, v, pad)) continue;
        const [sx, sy] = toS(f.x, f.z);
        this.label(ctx, sx, sy, '', f.name, { size: fs(9), g, color: '#2f5672', off: 6 * g });
      }
    }
    ctx.restore();
  }
}
