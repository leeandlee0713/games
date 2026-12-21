import type { GameData, HanyangMapData, Vec2T } from '../core/types';

/**
 * 한양 도성 지도 배율. 지도 JSON 은 1km×1km 로 그려 두었고, 불러올 때 자리·거리를 이 배율로 늘림.
 * 건물 크기는 그대로 두므로 길과 길 사이가 넓어지고 구역마다 집이 더 들어섬.
 */
export const HY_SCALE = 1.5;
/** 큰길·골목·다리 너비 배율 */
export const HY_ROAD_SCALE = 1.5;
/** 좌판 사이 간격 배율 (좌판이 너무 촘촘해지지 않게) */
const STALL_GAP = 1.2;
/** 도성 상세 구역 반폭 (m) */
export const HY_HALF = 500 * HY_SCALE;

const S = HY_SCALE;
const p2 = (v: Vec2T): Vec2T => [v[0] * S, v[1] * S];
const rect = (r: [number, number, number, number]): [number, number, number, number] => [r[0] * S, r[1] * S, r[2] * S, r[3] * S];
const xz = <T extends { x: number; z: number }>(o: T): T => {
  o.x *= S;
  o.z *= S;
  return o;
};

/** 원래(1km) 지도 좌표 → 늘린 좌표 (코드에 박아 둔 한양 자리용) */
export function hy(x: number, z: number): { x: number; z: number } {
  return { x: x * S, z: z * S };
}

function scaleMap(m: HanyangMapData): void {
  m.bounds = { minX: m.bounds.minX * S, maxX: m.bounds.maxX * S, minZ: m.bounds.minZ * S, maxZ: m.bounds.maxZ * S };
  const t = m.terrain;
  t.size *= S;
  t.northRise.startZ *= S;
  t.northRise.slope /= S;
  for (const h of t.hills) {
    xz(h);
    h.sigma *= S;
  }
  t.stream.z *= S;
  t.river.bankZ *= S;
  for (const r of m.roads) {
    r.points = r.points.map(p2);
    r.width *= HY_ROAD_SCALE;
  }
  for (const a of m.alleys) {
    a.points = a.points.map(p2);
    a.width *= HY_ROAD_SCALE;
  }
  for (const b of m.bridges) {
    xz(b);
    b.width *= HY_ROAD_SCALE;
  }
  for (const s of m.stairs) s.x *= S;
  m.wall.points = m.wall.points.map(p2);
  xz(m.wall.gate);
  for (const r of m.rows) {
    r.from *= S;
    r.to *= S;
    r.gaps = r.gaps.map(p2);
  }
  for (const b of m.blocks) {
    b.rect = rect(b.rect);
    b.laneX *= S;
    b.laneZ *= S;
    b.laneWidth *= HY_ROAD_SCALE;
  }
  for (const c of m.compounds) xz(c);
  for (const l of m.landmarks) xz(l);
  for (const j of m.jumak) xz(j);
  for (const s of m.stallLines) {
    s.from = p2(s.from);
    s.to = p2(s.to);
    s.spacing *= STALL_GAP;
  }
  for (const g of m.stallGrids) {
    g.rect = rect(g.rect);
    g.spacing = [g.spacing[0] * STALL_GAP, g.spacing[1] * STALL_GAP];
  }
  for (const p of m.props) xz(p);
  m.stonePiles = m.stonePiles.map(p2);
  for (const p of m.pickups) xz(p);
  m.barricades = m.barricades.map(p2);
  for (const z of m.zones) z.rect = rect(z.rect);
  const sp = m.spawns;
  for (const k of ['player', 'hyeminseo', 'release'] as const) {
    sp[k][0] *= S;
    sp[k][1] *= S;
  }
  sp.lawStations = sp.lawStations.map(p2);
  sp.gateInside = p2(sp.gateInside);
  sp.gateOutside = p2(sp.gateOutside);
  for (const p of [...m.patrols.day, ...m.patrols.night]) p.route = p.route.map(p2);
  for (const g of m.patrols.guards) g.pos = p2(g.pos);
  for (const tp of m.teleports) xz(tp);
  for (const l of m.labels) xz(l);
  const m2 = m.m2;
  m2.fiveDayMarket.rect = rect(m2.fiveDayMarket.rect);
  for (const v of m2.vehicles) xz(v);
  for (const c of m2.clotheslines) xz(c);
  for (const r of m2.riceStores) xz(r);
  for (const g of m2.gamaStands) xz(g);
  for (const g of m2.gamaDestinations) xz(g);
  m2.gamaProcession.route = m2.gamaProcession.route.map(p2);
  xz(m2.ferry);
}

/** 세력·가게 자료 가운데 도성 안 좌표만 늘림 (지방 산채 좌표는 그대로) */
function scaleInside(o: unknown): void {
  const inside = (v: number): boolean => Math.abs(v) <= 520;
  if (Array.isArray(o)) {
    for (const v of o) scaleInside(v);
    return;
  }
  if (!o || typeof o !== 'object') return;
  const r = o as Record<string, unknown>;
  if (typeof r.x === 'number' && typeof r.z === 'number' && inside(r.x) && inside(r.z)) {
    r.x *= S;
    r.z *= S;
  }
  const rc = r.rect;
  if (Array.isArray(rc) && rc.length === 4 && rc.every((v) => typeof v === 'number' && inside(v))) r.rect = rc.map((v: number) => v * S);
  for (const k of Object.keys(r)) if (k !== 'rect' && typeof r[k] === 'object') scaleInside(r[k]);
}

/** 불러온 자료를 한 번만 늘림 */
export function scaleHanyangData(d: GameData): void {
  scaleMap(d.map);
  scaleInside(d.factions.hanyang);
  scaleInside(d.economy.shops);
  scaleInside((d.economy as unknown as Record<string, unknown>).gambling);
  scaleInside((d.economy as unknown as Record<string, unknown>).vehicleHire);
  scaleInside((d.economy as unknown as Record<string, unknown>).fence);
}
