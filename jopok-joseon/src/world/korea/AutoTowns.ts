import type { HubDef, HubFeature, KoreaGeo } from './KoreaGeo';

/**
 * 팔도 지도의 읍치(감영·목·부·군·현)와 역참·원을 걸어 다닐 수 있는 고을로 세움.
 * 손으로 꾸민 거점(hubs.json)이 없는 곳마다, 지도 위치와 지나는 큰길 방향을 따라
 * 관아·객사·장시·역참·주막·민가·장승과 고을 사람들을 자동으로 배치합니다.
 */

type Kind = 'town1' | 'town2' | 'town3' | 'station';

interface Site {
  name: string;
  x: number;
  z: number;
  rank: 1 | 2 | 3 | 4; // 4 = 역참·원만
  station: string | null;
}

const R_BY_RANK = { 1: 140, 2: 115, 3: 88, 4: 70 } as const;
/** 읍치가 아닌 원(院)·진(津)·포구 마을 */
const INNS = new Set(['홍제원', '보제원', '이태원', '퇴계원', '사리원', '조치원', '장호원', '양화진', '삼랑진', '노량진', '송파진', '광나루', '이진포', '임진나루']);

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function autoTownHubs(geo: KoreaGeo, real: HubDef[]): HubDef[] {
  const d = geo.data;
  const sites: Site[] = [];
  const nearReal = (x: number, z: number, r: number): boolean => real.some((h) => Math.hypot(h.x - x, h.z - z) < h.r * 1.6 + r);
  for (const t of d.towns) {
    // 원(院)·역(驛)·나루는 읍치가 아니라 역마을
    const inn = t.rank >= 3 && (/(역|나루|고개)$/.test(t.name) || INNS.has(t.name));
    const rank = inn ? 4 : (Math.min(3, Math.max(1, t.rank)) as 1 | 2 | 3);
    if (geo.inHanyang(t.x, t.z, 260) || nearReal(t.x, t.z, R_BY_RANK[rank])) continue;
    sites.push({ name: t.name, x: t.x, z: t.z, rank, station: inn ? t.name : null });
  }
  for (const s of d.stations) {
    if (geo.inHanyang(s.x, s.z, 260) || nearReal(s.x, s.z, R_BY_RANK[4])) continue;
    const same = sites.find((q) => Math.hypot(q.x - s.x, q.z - s.z) < 260);
    if (same) {
      same.station ??= s.name;
      continue;
    }
    sites.push({ name: s.name, x: s.x, z: s.z, rank: 4, station: s.name });
  }
  // 서로 너무 붙은 고을은 큰 쪽만
  sites.sort((a, b) => a.rank - b.rank);
  const kept: Site[] = [];
  for (const s of sites) if (!kept.some((k) => Math.hypot(k.x - s.x, k.z - s.z) < R_BY_RANK[k.rank] + R_BY_RANK[s.rank] + 30)) kept.push(s);

  const out: HubDef[] = [];
  for (const s of kept) {
    const hub = buildDef(geo, s);
    if (hub) out.push(hub);
  }
  return out;
}

function buildDef(geo: KoreaGeo, s: Site): HubDef | null {
  const R = R_BY_RANK[s.rank];
  let cx = s.x, cz = s.z;
  // 고을 한가운데를 큰길 위로
  let rh = geo.nearestRoad(cx, cz, 160);
  if (rh) {
    cx = rh.x;
    cz = rh.z;
    rh = geo.nearestRoad(cx, cz, 20) ?? rh;
  }
  if (geo.demAt(cx, cz) < 0.6) return null;
  const ux = rh ? rh.dx : 1, uz = rh ? rh.dz : 0;
  const nx = -uz, nz = ux;
  const r = rng(hash(s.name + s.x));
  const L = (a: number, b: number): [number, number] => [ux * a + nx * b, uz * a + nz * b];
  const yawTo = (dx: number, dz: number): number => Math.atan2(dx, dz);
  const f: HubFeature[] = [];
  const occ: { x: number; z: number; r: number }[] = [];
  const free = (x: number, z: number, rr: number): boolean => !occ.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + rr);
  const b = (a: string, x: number, z: number, rot: number, p?: Record<string, unknown>, rr = 7): void => {
    occ.push({ x, z, r: rr });
    f.push({ t: 'b', a, x, z, rot, ...(p ? { p } : {}) } as HubFeature);
  };

  // 마을이 기울 쪽 (물·비탈이 적은 쪽)
  const score = (side: number): number => {
    let sc = 0;
    for (let a = -R * 0.6; a <= R * 0.6; a += R * 0.3) for (const off of [20, 40, 60]) {
      const [lx, lz] = L(a, off * side);
      const h = geo.demAt(cx + lx, cz + lz);
      if (h < 0.6) sc -= 3;
      sc -= Math.abs(h - geo.demAt(cx, cz)) * 0.2;
    }
    return sc;
  };
  const s0 = score(1) >= score(-1) ? 1 : -1;

  // ── 관아 (읍치) ──
  const prov = geo.provinceAt(cx, cz);
  const provName = geo.data.provinces.find((p) => p.id === prov)?.name ?? '';
  if (s.rank <= 3) {
    const half = s.rank === 1 ? [40, 30] : s.rank === 2 ? [32, 24] : [24, 18];
    const off = R * 0.62;
    const [gx, gz] = L(0, s0 * off);
    // 정문은 큰길 쪽
    const tx = -nx * s0, tz = -nz * s0;
    const side = Math.abs(tz) > Math.abs(tx) ? (tz < 0 ? 'N' : 'S') : tx > 0 ? 'E' : 'W';
    const dir: Record<string, [number, number]> = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };
    const [fx, fz] = dir[side];
    const horiz = side === 'N' || side === 'S';
    const hw = horiz ? half[0] : half[1], hd = horiz ? half[1] : half[0];
    f.push({ t: 'wall', a: s.rank === 1 ? 'wall_stone' : 'wall_gwana', rect: [gx - hw, gz - hd, gx + hw, gz + hd], h: s.rank === 1 ? 3.4 : 2.8, gate: { side, asset: 'bldg_samun' } } as HubFeature);
    occ.push({ x: gx, z: gz, r: Math.max(hw, hd) + 4 });
    const yaw = yawTo(fx, fz);
    const back = horiz ? hd : hw;
    const hallX = gx - fx * back * 0.3, hallZ = gz - fz * back * 0.3;
    const title = s.rank === 1 ? `${provName.replace(/도$/, '')}감영` : `${s.name} 동헌`;
    f.push({ t: 'b', a: s.rank === 1 ? 'bldg_gamyeong' : 'bldg_gwana', x: hallX, z: hallZ, rot: yaw, p: { plaque: title } } as HubFeature);
    // 내아·창고
    const sx = horiz ? 1 : 0, sz = horiz ? 0 : 1;
    const side2 = (horiz ? hw : hd) * 0.62;
    f.push({ t: 'b', a: 'bldg_giwa', x: hallX + sx * side2, z: hallZ + sz * side2, rot: yaw + Math.PI / 2, p: { w: 12, d: 8 } } as HubFeature);
    f.push({ t: 'b', a: 'bldg_warehouse', x: hallX - sx * side2, z: hallZ - sz * side2, rot: yaw - Math.PI / 2 } as HubFeature);
    if (s.rank <= 2) {
      // 형틀과 옥
      f.push({ t: 'b', a: 'prop_hyeongteul', x: gx + fx * back * 0.45 + sx * 6, z: gz + fz * back * 0.45 + sz * 6, rot: yaw } as HubFeature);
      f.push({ t: 'b', a: 'bldg_oksa', x: gx + fx * back * 0.3 - sx * side2, z: gz + fz * back * 0.3 - sz * side2, rot: yaw + Math.PI / 2 } as HubFeature);
    }
    f.push({ t: 'act', kind: 'gwana', x: gx + fx * (back + 4), z: gz + fz * (back + 4), label: title, blip: 'gwana' } as HubFeature);
    const gtx = gx + fx * (back + 2.5), gtz = gz + fz * (back + 2.5);
    const guard = s.rank === 1 ? 'gamyeong_guard' : 'saryeong';
    f.push({ t: 'npc', type: guard, n: 2, rect: [gtx - sx * 4.5 - 0.5, gtz - sz * 4.5 - 0.5, gtx + sx * 4.5 + 0.5, gtz + sz * 4.5 + 0.5], mode: 'guard' } as HubFeature);
    f.push({ t: 'npc', type: 'najol', n: s.rank === 3 ? 1 : 2, rect: [gx - hw * 0.6, gz - hd * 0.6, gx + hw * 0.6, gz + hd * 0.6], mode: 'patrol' } as HubFeature);
    // 관아 앞 길 (큰길과 잇는 마당길)
    const [ax, az] = L(0, s0 * 8);
    f.push({ t: 'street', pts: [[ax, az], [gtx + fx * 2, gtz + fz * 2]], width: 7, houses: 'mixed' } as HubFeature);
  } else {
    // 역마을: 짧은 골목
    const [ax, az] = L(0, s0 * 8), [bx, bz] = L(0, s0 * R * 0.7);
    f.push({ t: 'street', pts: [[ax, az], [bx, bz]], width: 6, houses: 'choga' } as HubFeature);
  }
  const [sx0, sz0] = L(0, s0 * 8), [sx1, sz1] = L(0, s0 * R * 0.62);
  occ.push({ x: (sx0 + sx1) / 2, z: (sz0 + sz1) / 2, r: 6 });
  for (let t = 0; t < 1; t += 0.1) occ.push({ x: sx0 + (sx1 - sx0) * t, z: sz0 + (sz1 - sz0) * t, r: 8 });

  // ── 객사 (목·부·감영) ──
  if (s.rank <= 2) {
    const [x, z] = L(R * 0.45, -s0 * 22);
    b('bldg_giwa', x, z, yawTo(nx * s0, nz * s0), { w: 20, d: 9, plaque: '객사' }, 13);
  }
  // ── 역참·주막 ──
  if (s.station) {
    const a0 = -R * 0.45;
    const [x, z] = L(a0, -s0 * 17);
    b('bldg_station', x, z, yawTo(nx * s0, nz * s0), { name: s.station }, 12);
    const [hx, hz] = L(a0 - 15, -s0 * 16);
    b('bldg_shed', hx, hz, yawTo(nx * s0, nz * s0), { w: 9, d: 6 }, 7);
    const [yx, yz] = L(a0 - 15, -s0 * 24);
    b('prop_haystack', yx, yz, r() * 6, undefined, 3);
  }
  {
    const a0 = s.station ? -R * 0.12 : -R * 0.3;
    const [x, z] = L(a0, s0 * -15);
    if (free(x, z, 8)) {
      occ.push({ x, z, r: 9 });
      const [ix, iz] = L(a0, -s0 * 7);
      f.push({ t: 'jumak', x, z, rot: yawTo(nx * s0, nz * s0), ix, iz, label: `${s.name} 주막` } as HubFeature);
    }
  }
  // ── 장시 (목·부·감영은 상설 객주) ──
  if (s.rank <= 2) {
    const [x, z] = L(5, s0 * 20);
    f.push({ t: 'act', kind: 'shop', shop: 'eup_market', x, z, label: `${s.name} 장시`, blip: 'market' } as HubFeature);
  }
  // ── 우물·서낭당·장승 ──
  {
    const [x, z] = L(-12, s0 * 16);
    if (free(x, z, 3)) b('prop_well', x, z, 0, undefined, 3);
    for (const e of [-1, 1]) {
      for (const v of [0, 1]) {
        const [jx, jz] = L(e * R * 0.98, (v ? 1 : -1) * 5.5);
        f.push({ t: 'b', a: 'prop_jangseung', x: jx, z: jz, rot: yawTo(-ux * e, -uz * e), p: { variant: v } } as HubFeature);
      }
      const [mx, mz] = L(e * (R * 0.98 + 6), 5.2);
      f.push({ t: 'b', a: 'prop_milestone', x: mx, z: mz, rot: yawTo(-ux * e, -uz * e) } as HubFeature);
    }
    const [qx, qz] = L(R * 0.9, -s0 * 14);
    if (free(qx, qz, 4)) b('prop_seonangdang', qx, qz, yawTo(-nx * -s0, -nz * -s0), undefined, 4);
  }

  // ── 큰길가 민가 (앞줄·뒷줄) ──
  const giwaP = s.rank === 1 ? 0.5 : s.rank === 2 ? 0.4 : s.rank === 3 ? 0.25 : 0.12;
  const rows: [number, number][] = s.rank <= 2 ? [[13, 13.5], [27, 15]] : [[13, 14]];
  if (s.rank === 3) rows.push([27, 18]);
  for (const [off, step] of rows) {
    for (let a = -R * 0.9; a <= R * 0.9; a += step) {
      for (const side of [-1, 1]) {
        const jit = (r() - 0.5) * 3;
        const [x, z] = L(a + jit, side * (off + (r() - 0.5) * 2));
        if (!free(x, z, 6.5)) continue;
        if (Math.hypot(x, z) > R * 1.02) continue;
        const giwa = r() < giwaP;
        const yaw = yawTo(-nx * side, -nz * side) + (off > 20 ? (r() - 0.5) * 0.25 : 0);
        b(giwa ? 'bldg_giwa' : 'bldg_choga', x, z, yaw, { w: 10 + r() * 2.5, d: 7.5 + r() * 1.5 }, 6.5);
        // 살림살이
        const k = r();
        const [bx, bz] = L(a + jit + 5.5, side * (off - 5));
        if (k < 0.25) f.push({ t: 'b', a: 'prop_jangdok', x: bx, z: bz, rot: yaw } as HubFeature);
        else if (k < 0.4) f.push({ t: 'b', a: 'prop_woodpile', x: bx, z: bz, rot: yaw } as HubFeature);
        else if (k < 0.5) f.push({ t: 'b', a: 'prop_haystack', x: bx, z: bz, rot: yaw } as HubFeature);
      }
    }
  }

  // ── 고을 사람들 ──
  const box = (a0: number, a1: number, b0: number, b1: number): [number, number, number, number] => {
    const pts = [L(a0, b0), L(a1, b0), L(a0, b1), L(a1, b1)];
    return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
  };
  const road = box(-R * 0.8, R * 0.8, -7, 7);
  const k = s.rank === 1 ? 1.6 : s.rank === 2 ? 1.3 : s.rank === 3 ? 1 : 0.7;
  const npc = (type: string, n: number, rect: [number, number, number, number], when?: string): void => {
    const c = Math.round(n * k);
    if (c > 0) f.push({ t: 'npc', type, n: c, rect, mode: 'wander', ...(when ? { when } : {}) } as HubFeature);
  };
  npc('sangmin_m', 4, road, 'day');
  npc('sangmin_f', 3, road, 'day');
  npc('farmer_m', 2, box(-R * 0.6, R * 0.6, -30, 30), 'day');
  npc('farmer_f', 1, box(-R * 0.6, R * 0.6, -30, 30), 'day');
  npc('bobusang', 2, road, 'day');
  if (s.rank <= 2) {
    npc('merchant', 2, box(-6, 6, s0 * 10, s0 * R * 0.5), 'day');
    npc('yangban', 2, road, 'day');
    npc('nobi', 2, road);
  }
  if (s.station) npc('yeokjol', 2, box(-R * 0.55, -R * 0.3, -s0 * 22, -s0 * 6));
  npc('sangmin_m', 1, road, 'night');

  const kind: Kind = s.rank === 4 ? 'station' : (`town${s.rank}` as Kind);
  const desc =
    s.rank === 1 ? `${provName} 감영이 선 고을. 관찰사가 도를 다스린다.`
    : s.rank === 2 ? '목·부 읍치 — 동헌과 객사, 장시가 선 큰 고을.'
    : s.rank === 3 ? '군·현 읍치 — 동헌 앞으로 민가와 주막이 늘어선 고을.'
    : `${s.station} — 파발마가 쉬어 가는 역마을.`;
  return {
    id: `auto_${hash(s.name + s.x).toString(36)}`,
    name: s.rank === 4 ? s.name : s.name,
    hanja: s.name,
    zone: null,
    provinceId: prov,
    lat: 0,
    lon: 0,
    r: R,
    flatten: 0.8,
    desc,
    features: f,
    x: cx,
    z: cz,
    y: Math.max(1.2, geo.demAt(cx, cz)),
    auto: kind,
  };
}
