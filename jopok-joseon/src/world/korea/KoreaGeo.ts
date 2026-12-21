import { autoTownHubs } from './AutoTowns';
import { buildLakes, extraRivers, lakeQ, type Lake } from './Nature';
import { clamp, smoothstep } from '../../core/MathUtil';
import { HY_HALF, HY_SCALE } from '../HanyangScale';

/**
 * 한양 상세 지도를 HY_SCALE 배로 키웠으므로 팔도 지도도 한양 둘레를 같은 배율로 밀어냄.
 * 구운 자료(1km 한양 구멍 기준) 위에 덧씌우는 정사각 방사 늘임: 옛 경계(500m)에서 HY_SCALE 배, STRETCH_OUT 에서 1 배.
 */
const OLD_HALF = 500;
const STRETCH_OUT = 3500;
function stretchFactor(r: number): number {
  if (r <= OLD_HALF) return HY_SCALE;
  if (r >= STRETCH_OUT) return 1;
  return 1 + (HY_SCALE - 1) * (1 - smoothstep(OLD_HALF, STRETCH_OUT, r));
}
/** 구운 좌표 → 게임 좌표 */
export function stretchXZ(x: number, z: number): [number, number] {
  const k = stretchFactor(Math.max(Math.abs(x), Math.abs(z)));
  return [x * k, z * k];
}
/** 게임 좌표 → 구운 좌표 (고도·도 격자 찾기용) */
export function unstretchXZ(x: number, z: number): [number, number] {
  const R = Math.max(Math.abs(x), Math.abs(z));
  if (R >= STRETCH_OUT) return [x, z];
  if (R <= OLD_HALF * HY_SCALE) return [x / HY_SCALE, z / HY_SCALE];
  let lo = OLD_HALF, hi = R;
  for (let i = 0; i < 22; i++) {
    const m = (lo + hi) / 2;
    if (m * stretchFactor(m) < R) lo = m;
    else hi = m;
  }
  const k = R / ((lo + hi) / 2);
  return [x / k, z / k];
}
function stretchPts(a: number[]): void {
  for (let i = 0; i + 1 < a.length; i += 2) {
    const [x, z] = stretchXZ(a[i], a[i + 1]);
    a[i] = x;
    a[i + 1] = z;
  }
}
function stretchObj(o: { x: number; z: number }): void {
  [o.x, o.z] = stretchXZ(o.x, o.z);
}
/** 지방 고을 배치 배율 (길 사이·성곽·고을 반경). 건물 크기는 그대로 */
export const TOWN_SCALE = 1.5;
function scaleTown(hb: Omit<HubDef, 'x' | 'z' | 'y'>): void {
  const k = TOWN_SCALE;
  hb.r *= k;
  for (const f of hb.features) {
    if (typeof f.x === 'number') f.x *= k;
    if (typeof f.z === 'number') f.z *= k;
    if (Array.isArray(f.pts)) f.pts = (f.pts as [number, number][]).map(([a, b]) => [a * k, b * k]);
    if (Array.isArray(f.rect)) f.rect = (f.rect as number[]).map((v) => v * k);
    if (f.t === 'street' && typeof f.width === 'number') f.width *= k;
    if (f.t === 'eupseong') {
      f.w = (typeof f.w === 'number' ? f.w : 200) * k;
      f.d = (typeof f.d === 'number' ? f.d : 200) * k;
    }
    if (f.t === 'veh' && typeof f.dist === 'number') f.dist *= k;
  }
}

/** 불러온 팔도 자료의 모든 좌표를 늘림 (고도·도 격자는 찾을 때 거꾸로 되돌림) */
function stretchKorea(d: KoreaWorldData): void {
  if ((HY_SCALE as number) === 1) return;
  d.hanyangRect = [-HY_HALF, -HY_HALF, HY_HALF, HY_HALF];
  for (const c of d.coast) stretchPts(c.pts);
  for (const r of d.rivers) stretchPts(r.pts);
  for (const r of d.ranges) stretchPts(r.pts);
  for (const r of d.roads) {
    stretchPts(r.pts);
    stretchPts(r.path);
  }
  for (const pk of d.peaks) stretchObj(pk);
  for (const pv of d.provinces) [pv.labelX, pv.labelZ] = stretchXZ(pv.labelX, pv.labelZ);
  for (const b of d.provinceBorders) stretchPts(b);
  stretchPts(d.border);
  for (const h of d.hubs) stretchObj(h);
  for (const t of d.towns) stretchObj(t);
  for (const st of d.stations) stretchObj(st);
  for (const f of d.ferries) {
    stretchObj(f.a);
    stretchObj(f.b);
    [f.cx, f.cz] = stretchXZ(f.cx, f.cz);
  }
}

/** tools/build_korea.mjs 가 구운 팔도 자료 */
export interface KoreaWorldData {
  version: number;
  projection: { anchor: { lat: number; lon: number; x: number; z: number }; kx: number; kz: number; warp: { push: number; fade: number }; scaleH: number; scaleV: number };
  seaY: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  hanyangRect: [number, number, number, number];
  dem: { file: string; cols: number; rows: number; cell: number; minX: number; minZ: number; unit: number };
  coast: { name?: string; pts: number[] }[];
  relief: { cols: number; rows: number; cell: number; minX: number; minZ: number; h: number[] };
  rivers: { id: string; name: string; hanja?: string; width: number; pts: number[]; levels: number[]; widths: number[] }[];
  ranges: { name: string; hanja?: string; pts: number[] }[];
  peaks: { name: string; hanja?: string; x: number; z: number; h: number }[];
  roads: { id: string; name: string; hanja: string; pts: number[]; path: number[]; heights: number[]; nodes: { name: string | null; flag: string | null; i: number }[] }[];
  provinces: { id: string; name: string; hanja: string; color: string; labelX: number; labelZ: number }[];
  provinceGrid: { cols: number; rows: number; cell: number; minX: number; minZ: number; ids: string[]; cells: number[] };
  provinceBorders: number[][];
  border: number[];
  hubs: { id: string; name: string; hanja: string; x: number; z: number; r: number; provinceId: string; desc: string }[];
  towns: { name: string; hanja?: string; x: number; z: number; rank: 1 | 2 | 3 }[];
  stations: { id: string; name: string; x: number; z: number; road: string; roadId: string; pathIndex: number }[];
  ferries: { id: string; name: string; hanja?: string; a: { x: number; z: number }; b: { x: number; z: number }; fare: number; sea?: boolean; cx: number; cz: number; road?: string; river?: string }[];
}

export interface HubFeature {
  t: string;
  [k: string]: unknown;
}
export interface HubDef {
  id: string;
  name: string;
  hanja: string;
  zone: string | null;
  provinceId: string;
  lat: number;
  lon: number;
  r: number;
  flatten?: number;
  coast?: boolean;
  camp?: string;
  desc: string;
  features: HubFeature[];
  /** 지도 읍치·역참에서 자동으로 세운 고을 (지도 기호 종류) */
  auto?: 'town1' | 'town2' | 'town3' | 'station';
  /** 투영된 월드 좌표 (런타임) */
  x: number;
  z: number;
  /** 고른 바닥 높이 (런타임) */
  y: number;
}

/** 한 점에서 가장 가까운 길 */
export interface RoadHit {
  d: number;
  road: number;
  seg: number;
  t: number;
  /** 노면 높이 */
  h: number;
  /** 진행 방향 (단위) */
  dx: number;
  dz: number;
  x: number;
  z: number;
}
export interface RiverHit {
  d: number;
  river: number;
  seg: number;
  level: number;
  half: number;
}

const ROAD_HALF = 3.4;
const BIN = 250;

function hash2(x: number, z: number, s: number): number {
  let h = (x * 374761393 + z * 668265263 + s * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}
export function vnoise(x: number, z: number, s: number): number {
  const xi = Math.floor(x), zi = Math.floor(z);
  const tx = x - xi, tz = z - zi;
  const u = tx * tx * (3 - 2 * tx), v = tz * tz * (3 - 2 * tz);
  const a = hash2(xi, zi, s), b = hash2(xi + 1, zi, s), c = hash2(xi, zi + 1, s), d = hash2(xi + 1, zi + 1, s);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

/**
 * 팔도 지형 질의: 고도 격자 + 잔기복 + 거점 고르기 + 길 깎기 + 물길 파기 + 한양 경계 이음.
 * 좌표는 한양 상세 구역과 같은 월드 m (x=동, z=남).
 */
export class KoreaGeo {
  readonly seaY: number;
  readonly hubs: HubDef[] = [];
  /** 호수·못·저수지 */
  lakes: Lake[] = [];
  /** 한양 상세 구역 높이 (경계 이음용) */
  hanyangHeight: ((x: number, z: number) => number) | null = null;
  private roadBins = new Map<number, number[]>(); // key → [road, seg, ...]
  private riverBins = new Map<number, number[]>();
  private hubBins = new Map<number, number[]>();
  private winterIce = false;

  constructor(readonly data: KoreaWorldData, readonly dem: Int16Array, hubDefs: Omit<HubDef, 'x' | 'z' | 'y'>[]) {
    this.seaY = data.seaY;
    data.roads.forEach((r, ri) => {
      const p = r.path;
      for (let i = 0; i < p.length / 2 - 1; i++) this.binSeg(this.roadBins, p[i * 2], p[i * 2 + 1], p[i * 2 + 2], p[i * 2 + 3], 30, ri, i);
    });
    // 구운 자료에 없는 샛강·지류
    data.rivers.push(...extraRivers(this));
    data.rivers.forEach((r, ri) => {
      const p = r.pts;
      for (let i = 0; i < p.length / 2 - 1; i++) this.binSeg(this.riverBins, p[i * 2], p[i * 2 + 1], p[i * 2 + 2], p[i * 2 + 3], r.widths[i] / 2 + 40, ri, i);
    });
    for (const h of hubDefs) {
      const [x, z] = this.project(h.lat, h.lon);
      const hub: HubDef = { ...h, x, z, y: 0 };
      hub.y = Math.max(h.coast ? 0.9 : 1.2, this.demAt(x, z));
      this.hubs.push(hub);
    }
    this.hubs.push(...autoTownHubs(this, this.hubs.slice()));
    this.lakes = buildLakes(this).filter((l) => !this.hubs.some((h) => Math.hypot(h.x - l.x, h.z - l.z) < h.r * 0.6 + l.r * 0.5));
    this.hubs.forEach((h, i) => {
      const R = h.r * 1.3;
      for (let bx = Math.floor((h.x - R) / BIN); bx <= Math.floor((h.x + R) / BIN); bx++)
        for (let bz = Math.floor((h.z - R) / BIN); bz <= Math.floor((h.z + R) / BIN); bz++) this.push(this.hubBins, bx, bz, i);
    });
  }

  private key(bx: number, bz: number): number {
    return (bx + 2000) * 4096 + (bz + 2000);
  }
  private push(m: Map<number, number[]>, bx: number, bz: number, ...v: number[]): void {
    const k = this.key(bx, bz);
    let a = m.get(k);
    if (!a) m.set(k, (a = []));
    a.push(...v);
  }
  private binSeg(m: Map<number, number[]>, ax: number, az: number, bx: number, bz: number, pad: number, a: number, b: number): void {
    const x0 = Math.floor((Math.min(ax, bx) - pad) / BIN), x1 = Math.floor((Math.max(ax, bx) + pad) / BIN);
    const z0 = Math.floor((Math.min(az, bz) - pad) / BIN), z1 = Math.floor((Math.max(az, bz) + pad) / BIN);
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) this.push(m, i, j, a, b);
  }

  // ───────────────────────── 투영 ─────────────────────────

  project(lat: number, lon: number): [number, number] {
    const P = this.data.projection;
    const x0 = P.anchor.x + (lon - P.anchor.lon) * P.kx;
    const z0 = P.anchor.z - (lat - P.anchor.lat) * P.kz;
    const r = Math.max(Math.abs(x0), Math.abs(z0));
    if (r < 1e-6) return stretchXZ(P.warp.push, 0);
    const f = Math.max(0, 1 - r / P.warp.fade);
    const s = (r + P.warp.push * f * f) / r;
    return stretchXZ(x0 * s, z0 * s);
  }

  inHanyang(x: number, z: number, margin = 0): boolean {
    return Math.abs(x) < HY_HALF + margin && Math.abs(z) < HY_HALF + margin;
  }
  inBounds(x: number, z: number): boolean {
    const b = this.data.bounds;
    return x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ;
  }

  // ───────────────────────── 고도 ─────────────────────────

  /** 구운 고도 격자 (쌍선형) */
  demAt(x: number, z: number): number {
    [x, z] = unstretchXZ(x, z);
    const D = this.data.dem;
    const fx = clamp((x - D.minX) / D.cell, 0, D.cols - 1.001);
    const fz = clamp((z - D.minZ) / D.cell, 0, D.rows - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
    const C = D.cols, d = this.dem;
    const a = d[j * C + i], b = d[j * C + i + 1], c = d[(j + 1) * C + i], e = d[(j + 1) * C + i + 1];
    return ((a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + e * tx) * tz) * D.unit;
  }

  /** 잔기복을 더한 자연 지형 */
  natural(x: number, z: number): number {
    const h = this.demAt(x, z);
    if (h < 0.1) return h;
    const rough = 0.35 + Math.min(1, h / 60) * 2.2;
    const n = (vnoise(x / 47, z / 47, 3) - 0.5) * rough + (vnoise(x / 13, z / 13, 7) - 0.5) * rough * 0.35;
    return h + n * smoothstep(0.1, 3, h);
  }

  nearestRoad(x: number, z: number, maxD: number): RoadHit | null {
    const list = this.roadBins.get(this.key(Math.floor(x / BIN), Math.floor(z / BIN)));
    if (!list) return null;
    let best: RoadHit | null = null;
    const roads = this.data.roads;
    for (let k = 0; k < list.length; k += 2) {
      const r = roads[list[k]], i = list[k + 1], p = r.path;
      const ax = p[i * 2], az = p[i * 2 + 1], bx = p[i * 2 + 2], bz = p[i * 2 + 3];
      const dx = bx - ax, dz = bz - az;
      const L2 = dx * dx + dz * dz || 1;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1);
      const cx = ax + dx * t, cz = az + dz * t;
      const d = Math.hypot(x - cx, z - cz);
      if (d > maxD || (best && d >= best.d)) continue;
      const L = Math.sqrt(L2);
      best = { d, road: list[k], seg: i, t, h: r.heights[i] + (r.heights[i + 1] - r.heights[i]) * t, dx: dx / L, dz: dz / L, x: cx, z: cz };
    }
    return best;
  }

  nearestRiver(x: number, z: number, extra: number): RiverHit | null {
    const list = this.riverBins.get(this.key(Math.floor(x / BIN), Math.floor(z / BIN)));
    if (!list) return null;
    let best: RiverHit | null = null;
    const rivers = this.data.rivers;
    for (let k = 0; k < list.length; k += 2) {
      const r = rivers[list[k]], i = list[k + 1], p = r.pts;
      const ax = p[i * 2], az = p[i * 2 + 1], bx = p[i * 2 + 2], bz = p[i * 2 + 3];
      const dx = bx - ax, dz = bz - az;
      const L2 = dx * dx + dz * dz || 1;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1);
      const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
      const half = (r.widths[i] + (r.widths[i + 1] - r.widths[i]) * t) / 2;
      if (d - half > extra) continue;
      if (best && d - half >= best.d - best.half) continue;
      best = { d, river: list[k], seg: i, level: r.levels[i] + (r.levels[i + 1] - r.levels[i]) * t, half };
    }
    return best;
  }

  hubAt(x: number, z: number, pad = 1.3): HubDef | null {
    const list = this.hubBins.get(this.key(Math.floor(x / BIN), Math.floor(z / BIN)));
    if (!list) return null;
    for (const i of list) {
      const h = this.hubs[i];
      if (Math.hypot(x - h.x, z - h.z) < h.r * pad) return h;
    }
    return null;
  }

  /** 최종 지형 높이 (메쉬·충돌·배치가 모두 이것을 씀) */
  heightAt(x: number, z: number): number {
    if (this.inHanyang(x, z) && this.hanyangHeight) return this.hanyangHeight(x, z);
    let h = this.natural(x, z);
    // 길: 노면을 고르고 둑·깎기 비탈
    const road = this.nearestRoad(x, z, 60);
    if (road) {
      const fade = Math.min(45, 8 + Math.abs(h - road.h) * 1.3);
      const t = smoothstep(ROAD_HALF, ROAD_HALF + fade, road.d);
      h = road.h + (h - road.h) * t;
    }
    // 거점: 바닥 고르기
    const hub = this.hubAt(x, z, 1.25);
    if (hub) {
      const d = Math.hypot(x - hub.x, z - hub.z);
      const k = hub.flatten ?? 1;
      const t = smoothstep(hub.r * 0.85, hub.r * 1.25, d);
      const raw = this.demAt(x, z);
      if (!hub.coast || raw > -0.4) h = hub.y + (h - hub.y) * (1 - (1 - t) * k);
    }
    // 물길: 강바닥과 둑 (샛강은 큰길이 지나는 곳을 둑길로 남김)
    const rv = this.nearestRiver(x, z, 30);
    const ford = !!rv && !!road && road.d < ROAD_HALF + 2.5 && !!(this.data.rivers[rv.river] as { ford?: boolean }).ford;
    // 호수·못
    const lk = this.lakeHit(x, z);
    if (lk && !(road && road.d < ROAD_HALF + 3)) {
      const shore = lk.l.level + 0.4;
      if (lk.q < 1) h = Math.min(h, lk.l.level - 0.3 - lk.l.depth * (1 - lk.q * lk.q));
      else h = shore + (h - shore) * smoothstep(1, 1.5, lk.q);
    }
    if (rv && !ford) {
      const bank = rv.level + 0.45;
      if (rv.d < rv.half) {
        const depth = 1.2 + rv.half / 22;
        const q = rv.d / rv.half;
        h = Math.min(h, rv.level - 0.35 - depth * (1 - q * q));
      } else {
        const t = smoothstep(rv.half, rv.half + 30, rv.d);
        const shore = Math.max(bank, Math.min(h, bank + 1.5));
        h = shore + (Math.max(h, bank) - shore) * t;
      }
    }
    // 한양 상세 구역 경계 이음
    if (this.hanyangHeight) {
      const e = Math.max(Math.abs(x), Math.abs(z)) - HY_HALF;
      if (e < 300) {
        const hy = this.hanyangHeight(clamp(x, -HY_HALF + 0.1, HY_HALF - 0.1), clamp(z, -HY_HALF + 0.1, HY_HALF - 0.1));
        const t = smoothstep(0, 300, e);
        h = hy + (h - hy) * t;
      }
    }
    return h;
  }

  /** 가까운 호수 (물가 1.5배 안) */
  lakeHit(x: number, z: number): { l: Lake; q: number } | null {
    for (const l of this.lakes) {
      if (Math.abs(x - l.x) > l.r * 2.4 || Math.abs(z - l.z) > l.r * 2.4) continue;
      const q = lakeQ(l, x, z);
      if (q < 1.5) return { l, q };
    }
    return null;
  }

  /** 수면 높이 (물이 아니면 null). frozen = 얼어붙은 강은 null */
  waterAt(x: number, z: number, h = this.heightAt(x, z)): number | null {
    const lk = this.lakeHit(x, z);
    if (lk && lk.q < 1.05 && h < lk.l.level) return this.winterIce ? null : lk.l.level;
    const rv = this.nearestRiver(x, z, 2);
    if (rv && h < rv.level) {
      if (this.winterIce) return null;
      return rv.level;
    }
    if (h < this.seaY) return this.seaY;
    return null;
  }
  /** 강물 수위 (렌더용: 물이 덮을 수 있는 수위) */
  waterLevelAt(x: number, z: number): { level: number; river: boolean } | null {
    const lk = this.lakeHit(x, z);
    if (lk && lk.q < 1.25) return { level: lk.l.level, river: true };
    const rv = this.nearestRiver(x, z, 12);
    if (rv) return { level: rv.level, river: true };
    if (this.demAt(x, z) < 1.5) return { level: this.seaY, river: false };
    return null;
  }
  setIce(on: boolean): void {
    this.winterIce = on;
  }
  get ice(): boolean {
    return this.winterIce;
  }
  /** 얼음 위인가 */
  onIce(x: number, z: number): boolean {
    if (!this.winterIce) return false;
    const lk = this.lakeHit(x, z);
    if (lk && lk.q < 1.05 && this.heightAt(x, z) < lk.l.level) return true;
    const rv = this.nearestRiver(x, z, 2);
    return !!rv && this.heightAt(x, z) < rv.level;
  }
  /** 걸을 수 있는 바닥 (얼음 포함) */
  floorAt(x: number, z: number): number {
    const h = this.heightAt(x, z);
    if (!this.winterIce) return h;
    const rv = this.nearestRiver(x, z, 2);
    return rv && h < rv.level ? rv.level : h;
  }
  roadSurfaceAt(x: number, z: number): 'dirt' | 'stone' | 'none' {
    const r = this.nearestRoad(x, z, ROAD_HALF + 0.5);
    return r ? 'dirt' : 'none';
  }

  // ───────────────────────── 도·지명 ─────────────────────────

  provinceAt(x: number, z: number): string {
    [x, z] = unstretchXZ(x, z);
    const g = this.data.provinceGrid;
    const i = clamp(Math.floor((x - g.minX) / g.cell), 0, g.cols - 1);
    const j = clamp(Math.floor((z - g.minZ) / g.cell), 0, g.rows - 1);
    return g.ids[g.cells[j * g.cols + i]];
  }

  nearestTown(x: number, z: number, maxD = Infinity): KoreaWorldData['towns'][number] | null {
    let best: KoreaWorldData['towns'][number] | null = null;
    let bd = maxD;
    for (const t of this.data.towns) {
      const d = Math.hypot(t.x - x, t.z - z) / (t.rank === 1 ? 1.6 : t.rank === 2 ? 1.25 : 1);
      if (d < bd) {
        bd = d;
        best = t;
      }
    }
    return best;
  }

  /** 길 방향 단위 벡터와 노면 점 (길 위 배치용) */
  roadPoint(road: number, s: number): { x: number; z: number; dx: number; dz: number; h: number } {
    const r = this.data.roads[road];
    const n = r.path.length / 2;
    const i = clamp(Math.floor(s), 0, n - 2);
    const t = clamp(s - i, 0, 1);
    const p = r.path;
    const ax = p[i * 2], az = p[i * 2 + 1], bx = p[i * 2 + 2], bz = p[i * 2 + 3];
    const L = Math.hypot(bx - ax, bz - az) || 1;
    return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / L, dz: (bz - az) / L, h: r.heights[i] + (r.heights[i + 1] - r.heights[i]) * t };
  }

  /** 도로 구간 목록 (청크 범위 안) */
  roadSegsIn(x0: number, z0: number, x1: number, z1: number): [number, number][] {
    const out: [number, number][] = [];
    const seen = new Set<number>();
    for (let bx = Math.floor(x0 / BIN); bx <= Math.floor(x1 / BIN); bx++) {
      for (let bz = Math.floor(z0 / BIN); bz <= Math.floor(z1 / BIN); bz++) {
        const list = this.roadBins.get(this.key(bx, bz));
        if (!list) continue;
        for (let k = 0; k < list.length; k += 2) {
          const id = list[k] * 100000 + list[k + 1];
          if (seen.has(id)) continue;
          seen.add(id);
          out.push([list[k], list[k + 1]]);
        }
      }
    }
    return out;
  }
}

export async function loadKorea(base: string): Promise<{ data: KoreaWorldData; dem: Int16Array; hubs: Omit<HubDef, 'x' | 'z' | 'y'>[] }> {
  const get = async (path: string): Promise<Response> => {
    let last = '';
    for (let a = 0; a < 5; a++) {
      try {
        const r = await fetch(base + path, { cache: a === 0 ? 'no-cache' : 'reload' });
        if (r.ok) return r;
        last = String(r.status);
      } catch (e) {
        last = (e as Error).message;
      }
      await new Promise((r) => setTimeout(r, 600 * (a + 1)));
    }
    throw new Error(`${path} 를 불러오지 못했습니다 (${last})`);
  };
  const [w, d, h] = await Promise.all([get('data/regions/korea_world.json'), get('data/regions/korea_dem.bin'), get('data/regions/hubs.json')]);
  const data = (await w.json()) as KoreaWorldData;
  stretchKorea(data);
  const dem = new Int16Array(await d.arrayBuffer());
  const hubs = ((await h.json()) as { hubs: Omit<HubDef, 'x' | 'z' | 'y'>[] }).hubs;
  for (const hb of hubs) scaleTown(hb);
  for (const hb of data.hubs) hb.r *= TOWN_SCALE;
  return { data, dem, hubs };
}
