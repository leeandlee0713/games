import * as THREE from 'three';
import type { KoreaGeo, HubDef, HubFeature } from './KoreaGeo';
import { BRK, type Placer } from './Placer';
import { localToWorld } from '../../core/MathUtil';

export interface HubAct {
  kind: string;
  x: number;
  z: number;
  label: string;
  blip?: string;
  shop?: string;
  ore?: string;
  when?: string;
  hub: string;
}
export interface HubZone {
  id: string;
  rule: string;
  rect: [number, number, number, number];
  hub: string;
}
export interface HubNpcSpec {
  type: string;
  n: number;
  rect: [number, number, number, number];
  mode: 'wander' | 'guard' | 'patrol' | 'idle';
  when?: string;
  hub: string;
}
export interface HubVehSpec {
  kind: string;
  x: number;
  z: number;
  yaw: number;
  id?: string;
  crime?: string;
  hub: string;
}
export interface HubRuntime {
  hub: HubDef;
  placer: Placer;
  acts: HubAct[];
  zones: HubZone[];
  npcs: HubNpcSpec[];
  vehicles: HubVehSpec[];
  docks: { x: number; z: number; yaw: number }[];
  wander: { x: number; z: number }[];
  gates: { x: number; z: number }[];
  /** 고을 길 (사람들이 오가는 줄) */
  streets: { points: [number, number][]; width: number }[];
  /** 장터 좌판 (yaw: 손님 쪽이 +z) */
  stalls: { x: number; z: number; yaw: number }[];
}

const num = (v: unknown, d: number): number => (typeof v === 'number' ? v : d);

/** 큰길(역로) 노면 반폭 + 말·수레가 지날 갓길 */
const ROAD_CLEAR = 3.4 + 1.6;

/** 너비 w·깊이 d 의 바닥이 큰길에 걸치는지 (바닥을 3m 간격으로 찍어 봄) */
export function onRoad(geo: KoreaGeo, x: number, z: number, yaw: number, w: number, d: number): boolean {
  const nx = Math.max(1, Math.ceil(w / 3)), nz = Math.max(1, Math.ceil(d / 3));
  for (let i = 0; i <= nx; i++)
    for (let j = 0; j <= nz; j++) {
      const [wx, wz] = localToWorld(-w / 2 + (w * i) / nx, -d / 2 + (d * j) / nz, x, z, yaw);
      if (geo.nearestRoad(wx, wz, ROAD_CLEAR)) return true;
    }
  return false;
}
let streetMat: THREE.MeshStandardMaterial | null = null;
let pierMat: THREE.MeshStandardMaterial | null = null;

/** hubs.json 의 거점 하나를 세움 — 집·담 한 채마다 쉬어 가는 걸음들 */
export function* hubSteps(geo: KoreaGeo, hub: HubDef, p: Placer): Generator<void, HubRuntime> {
  const rt: HubRuntime = { hub, placer: p, acts: [], zones: [], npcs: [], vehicles: [], docks: [], wander: [], gates: [], streets: [], stalls: [] };
  const W = (lx: number, lz: number): [number, number] => [hub.x + lx, hub.z + lz];
  const taken: { x: number; z: number; r: number }[] = [];
  const free = (x: number, z: number, r: number): boolean => !taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + r);
  const dry = (x: number, z: number): boolean => geo.waterAt(x, z) === null && geo.heightAt(x, z) > 0.4;

  // 물 쪽 방향 (포구용)
  const waterDir = (): { x: number; z: number; yaw: number; d: number } | null => {
    let best: { x: number; z: number; yaw: number; d: number } | null = null;
    for (let a = 0; a < 24; a++) {
      const ang = (a / 24) * Math.PI * 2;
      const sx = Math.sin(ang), sz = Math.cos(ang);
      for (let d = 10; d < hub.r * 2.2; d += 6) {
        const x = hub.x + sx * d, z = hub.z + sz * d;
        if (geo.waterAt(x, z) !== null) {
          if (!best || d < best.d) best = { x, z, yaw: ang, d };
          break;
        }
      }
    }
    return best;
  };
  const wd = hub.coast || hub.features.some((f) => f.toward === 'water') ? waterDir() : null;

  // 먼저 표지 건물 자리 잡기
  for (const f of hub.features) {
    if (f.t === 'b' || f.t === 'act') {
      const [x, z] = W(num(f.x, 0), num(f.z, 0));
      taken.push({ x, z, r: f.t === 'b' ? 9 : 4 });
    }
  }

  const landmarks = taken.slice();
  const rectWalls = function* (asset: string, r: [number, number, number, number], h: number, gateSide: string | null, gap: number): Generator<void> {
    const [ax, az, bx, bz] = r;
    const sides: [string, number, number, number, number][] = [
      ['N', ax, az, bx, az],
      ['E', bx, az, bx, bz],
      ['S', bx, bz, ax, bz],
      ['W', ax, bz, ax, az],
    ];
    for (const [side, x0, z0, x1, z1] of sides) {
      const [wx0, wz0] = W(x0, z0), [wx1, wz1] = W(x1, z1);
      const L = Math.hypot(wx1 - wx0, wz1 - wz0);
      if (L < 0.5) continue;
      const ux = (wx1 - wx0) / L, uz = (wz1 - wz0) / L;
      // 터진 구간: 지정 문 + 큰길이 가로지르는 곳
      const open: [number, number][] = [];
      if (side === gateSide) open.push([L / 2 - gap / 2, L / 2 + gap / 2]);
      let run = -1;
      for (let s = 0; s <= L; s += 2) {
        const hit = !!geo.nearestRoad(wx0 + ux * s, wz0 + uz * s, ROAD_CLEAR + 1);
        if (hit && run < 0) run = s;
        if ((!hit || s + 2 > L) && run >= 0) {
          open.push([Math.max(0, run - 2), Math.min(L, (hit ? s : s - 2) + 2)]);
          run = -1;
        }
      }
      open.sort((a, b) => a[0] - b[0]);
      const merged: [number, number][] = [];
      for (const o of open) {
        const last = merged[merged.length - 1];
        if (last && o[0] <= last[1] + 1) last[1] = Math.max(last[1], o[1]);
        else merged.push([o[0], o[1]]);
      }
      let at = 0;
      for (const [o0, o1] of merged) {
        if (o0 - at > 1) yield* p.wallSteps(asset, wx0 + ux * at, wz0 + uz * at, wx0 + ux * o0, wz0 + uz * o0, h);
        const m = (o0 + o1) / 2;
        rt.gates.push({ x: wx0 + ux * m, z: wz0 + uz * m });
        at = o1;
      }
      if (L - at > 1) yield* p.wallSteps(asset, wx0 + ux * at, wz0 + uz * at, wx1, wz1, h);
    }
  };

  for (const f of hub.features) {
    yield;
    switch (f.t) {
      case 'eupseong': {
        const w = num(f.w, 200), d = num(f.d, 200), h = num(f.h, 6);
        const wall = (f.wall as string) ?? 'wall_fortress';
        const gates = (f.gates as { side: string }[]) ?? [];
        const corners: Record<string, [number, number, number, number]> = {
          N: [-w / 2, -d / 2, w / 2, -d / 2],
          E: [w / 2, -d / 2, w / 2, d / 2],
          S: [w / 2, d / 2, -w / 2, d / 2],
          W: [-w / 2, d / 2, -w / 2, -d / 2],
        };
        const gw = 18;
        for (const side of ['N', 'E', 'S', 'W']) {
          const [x0, z0, x1, z1] = corners[side];
          const [wx0, wz0] = W(x0, z0), [wx1, wz1] = W(x1, z1);
          const L = Math.hypot(wx1 - wx0, wz1 - wz0);
          const ux = (wx1 - wx0) / L, uz = (wz1 - wz0) / L;
          // 터진 구간: 정해 둔 문(가운데) + 큰길이 성벽에 닿는 구간 전부
          const open: [number, number][] = gates.some((g) => g.side === side) ? [[L / 2 - gw / 2, L / 2 + gw / 2]] : [];
          let run = -1;
          for (let t = 0; t <= L + 0.01; t += 2) {
            const hit = !!geo.nearestRoad(wx0 + ux * t, wz0 + uz * t, ROAD_CLEAR + 1);
            if (hit && run < 0) run = t;
            if ((!hit || t + 2 > L) && run >= 0) {
              const end = hit ? t : t - 2;
              const mid = (run + end) / 2, half = Math.max(gw / 2, (end - run) / 2 + 2);
              open.push([Math.max(0, mid - half), Math.min(L, mid + half)]);
              run = -1;
            }
          }
          open.sort((a, b) => a[0] - b[0]);
          const merged: [number, number][] = [];
          for (const o of open) {
            const last = merged[merged.length - 1];
            if (last && o[0] <= last[1] + 4) last[1] = Math.max(last[1], o[1]);
            else merged.push([o[0], o[1]]);
          }
          let from = 0;
          for (const [o0, o1] of merged) {
            if (o0 - from > 1) yield* p.wallSteps(wall, wx0 + ux * from, wz0 + uz * from, wx0 + ux * o0, wz0 + uz * o0, h, 14);
            // 문루는 터진 구간 가운데에 (길면 양끝은 무너진 성벽처럼 그냥 트임)
            const c = (o0 + o1) / 2;
            const gx = wx0 + ux * c, gz = wz0 + uz * c;
            // 큰길이 지나는 터는 문루 없이 성벽만 틈 (문루 기둥 사이가 좁아 말·수레가 걸림)
            const rh = geo.nearestRoad(gx, gz, ROAD_CLEAR + gw / 2);
            const roadHere = !!rh && !(rh.d < 1.2 && Math.abs(rh.dx * ux + rh.dz * uz) < 0.2);
            if (o1 - o0 <= gw + 0.5 && !roadHere) p.place('bldg_eupseong_gate', gx, gz, Math.atan2(-uz, ux), { w: gw, d: 8 });
            rt.gates.push({ x: gx, z: gz });
            taken.push({ x: gx, z: gz, r: 12 });
            from = o1;
            yield;
          }
          if (L - from > 1) yield* p.wallSteps(wall, wx0 + ux * from, wz0 + uz * from, wx1, wz1, h, 14);
        }
        break;
      }
      case 'gate': {
        const [x, z] = W(num(f.x, 0), num(f.z, 0));
        p.place('bldg_eupseong_gate', x, z, num(f.rot, 0), { w: 18, d: 8 });
        rt.gates.push({ x, z });
        taken.push({ x, z, r: 12 });
        break;
      }
      case 'palisade': {
        const r = f.rect as [number, number, number, number];
        yield* rectWalls('prop_palisade', r, 2.6, (f.gate as string) ?? null, 8);
        break;
      }
      case 'wall': {
        const r = f.rect as [number, number, number, number];
        const g = f.gate as { side: string; asset?: string } | undefined;
        yield* rectWalls((f.a as string) ?? 'wall_stone', r, num(f.h, 3), g?.side ?? null, 7);
        if (g?.asset) {
          const gg = rt.gates[rt.gates.length - 1];
          const horiz = g.side === 'N' || g.side === 'S';
          if (gg) p.place(g.asset, gg.x, gg.z, horiz ? 0 : Math.PI / 2);
        }
        break;
      }
      case 'b': {
        let [x, z] = W(num(f.x, 0), num(f.z, 0));
        let yaw = num(f.rot, 0);
        if (f.toward === 'water' && wd) {
          const dist = num(f.dist, 20);
          x = hub.x + Math.sin(wd.yaw) * (wd.d + dist - 10);
          z = hub.z + Math.cos(wd.yaw) * (wd.d + dist - 10);
          yaw = wd.yaw;
          const wy = geo.waterAt(x, z);
          p.place(f.a as string, x, z, yaw + Math.PI / 2, {}, { y: (wy ?? geo.seaY) - 0.15, collide: false });
          break;
        }
        if (!dry(x, z) && !(f.a as string).startsWith('prop_')) break;
        // 큰길을 막는 건물은 짓지 않음 (말·수레·자동 이동이 지나야 함)
        if ((f.a as string).startsWith('bldg_') && onRoad(geo, x, z, yaw, 10, 8)) break;
        p.place(f.a as string, x, z, yaw, (f.p as Record<string, unknown>) ?? {});
        break;
      }
      case 'street': {
        const pts = (f.pts as [number, number][]).map(([a, b]) => W(a, b));
        const width = num(f.width, 8);
        streetRibbon(geo, p, pts, width);
        const houses = (f.houses as string) ?? 'mixed';
        rt.streets.push({ points: pts, width });
        yield;
        yield* streetLife(geo, hub, p, rt, pts, width, rt.streets.length === 1, landmarks);
        for (let s = 0; s < pts.length - 1; s++) {
          const [ax, az] = pts[s], [bx, bz] = pts[s + 1];
          const L = Math.hypot(bx - ax, bz - az);
          const ux = (bx - ax) / L, uz = (bz - az) / L, nx = -uz, nz = ux;
          for (let t = 8; t < L - 6; t += 6) rt.wander.push({ x: ax + ux * t, z: az + uz * t });
          if (houses === 'none') continue;
          const spacing = houses === 'haengnang' ? 15 : 13;
          let k = 0;
          for (let t = spacing / 2 + 4; t < L - spacing / 2; t += spacing, k++) {
            for (const side of [-1, 1]) {
              const id = houses === 'haengnang' ? 'bldg_haengnang' : houses === 'giwa' ? 'bldg_giwa' : houses === 'choga' ? 'bldg_choga' : houses === 'jeju' ? 'bldg_jeju_choga' : (k + (side > 0 ? 1 : 0)) % 3 === 0 ? 'bldg_giwa' : 'bldg_choga';
              const dep = id === 'bldg_haengnang' ? 8 : 8;
              const off = width / 2 + dep / 2 + 1.2;
              const x = ax + ux * t + nx * off * side, z = az + uz * t + nz * off * side;
              if (!free(x, z, 6) || !dry(x, z) || Math.hypot(x - hub.x, z - hub.z) > hub.r * 1.05) continue;
              const yaw = Math.atan2(-nx * side, -nz * side);
              if (onRoad(geo, x, z, yaw, spacing - 1.2, dep)) continue;
              p.place(id, x, z, yaw, { w: spacing - 1.2, d: dep });
              taken.push({ x, z, r: 6 });
              yield;
            }
          }
        }
        break;
      }
      case 'grid': {
        const [ax, az, bx, bz] = f.rect as [number, number, number, number];
        const [sx, sz] = f.step as [number, number];
        for (let x = ax; x <= bx; x += sx) for (let z = az; z <= bz; z += sz) {
          const [wx, wz] = W(x, z);
          if (dry(wx, wz) && !onRoad(geo, wx, wz, num(f.rot, 0), 4, 4)) p.place(f.a as string, wx, wz, num(f.rot, 0));
          yield;
        }
        break;
      }
      case 'jumak': {
        // 길가 주막: 집·깃발·평상·쉬어 가기
        const [x, z] = W(num(f.x, 0), num(f.z, 0));
        const yaw = num(f.rot, 0);
        if (!dry(x, z) || onRoad(geo, x, z, yaw, 12, 9)) break;
        p.place('bldg_jumak', x, z, yaw, { w: 12, d: 9 });
        const [ix, iz] = W(num(f.ix, 0), num(f.iz, 0));
        const sx = Math.sin(yaw), sz = Math.cos(yaw);
        p.place('prop_banner_jumak', ix + sz * 5, iz - sx * 5, yaw, {}, { collide: false });
        p.place('prop_pyeongsang', ix - sz * 4, iz + sx * 4, yaw);
        p.addInteractable({ kind: 'jumak', x: ix, y: geo.heightAt(ix, iz), z: iz, radius: 2.4, label: `${f.label as string}에서 쉬어 가기`, enabled: true, ref: f.label as string });
        rt.wander.push({ x: ix, z: iz });
        break;
      }
      case 'act': {
        const [x, z] = W(num(f.x, 0), num(f.z, 0));
        rt.acts.push({ kind: f.kind as string, x, z, label: f.label as string, blip: f.blip as string | undefined, shop: f.shop as string | undefined, ore: f.ore as string | undefined, when: f.when as string | undefined, hub: hub.id });
        break;
      }
      case 'zone': {
        const [ax, az, bx, bz] = f.rect as [number, number, number, number];
        rt.zones.push({ id: f.id as string, rule: f.rule as string, rect: [hub.x + ax, hub.z + az, hub.x + bx, hub.z + bz], hub: hub.id });
        break;
      }
      case 'npc': {
        const [ax, az, bx, bz] = f.rect as [number, number, number, number];
        rt.npcs.push({ type: f.type as string, n: num(f.n, 1), rect: [hub.x + ax, hub.z + az, hub.x + bx, hub.z + bz], mode: (f.mode as HubNpcSpec['mode']) ?? 'wander', when: f.when as string | undefined, hub: hub.id });
        break;
      }
      case 'dock': {
        if (!wd) break;
        const len = num(f.len, 20);
        const yaw = wd.yaw;
        const sx = Math.sin(yaw), sz = Math.cos(yaw);
        // 물가에서 물 쪽으로 뻗은 잔교
        const startD = Math.max(4, wd.d - 6);
        const cx = hub.x + sx * (startD + len / 2), cz = hub.z + sz * (startD + len / 2);
        const y = Math.max(geo.seaY + 0.7, geo.heightAt(hub.x + sx * startD, hub.z + sz * startD) - 0.1);
        if (!pierMat) pierMat = new THREE.MeshStandardMaterial({ color: '#7a5c3a', roughness: 0.9 });
        const deck = new THREE.Mesh(new THREE.BoxGeometry(4, 0.4, len), pierMat);
        deck.position.set(cx, y - 0.2, cz);
        deck.rotation.y = yaw;
        deck.castShadow = deck.receiveShadow = true;
        deck.userData.merged = true;
        p.extras.push(deck);
        for (let k = 0; k <= len; k += 4) {
          for (const s of [-1, 1]) {
            const post = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 4, 6), pierMat);
            post.position.set(hub.x + sx * (startD + k) + Math.cos(yaw) * 1.8 * s, y - 2, hub.z + sz * (startD + k) - Math.sin(yaw) * 1.8 * s);
            post.userData.merged = true;
            p.extras.push(post);
          }
        }
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
        p.solid({ x: cx, y: y - 0.2, z: cz }, { x: 2, y: 0.2, z: len / 2 }, q, 'floor');
        rt.docks.push({ x: hub.x + sx * (startD + len + 3), z: hub.z + sz * (startD + len + 3), yaw });
        rt.wander.push({ x: hub.x + sx * (startD + 2), z: hub.z + sz * (startD + 2) });
        break;
      }
      case 'veh': {
        if (f.toward === 'water') {
          const d = rt.docks[rt.docks.length - 1];
          if (d) rt.vehicles.push({ kind: f.kind as string, x: d.x + Math.cos(d.yaw) * 4, z: d.z - Math.sin(d.yaw) * 4, yaw: d.yaw + Math.PI / 2, id: f.id as string | undefined, hub: hub.id });
        } else {
          const [x, z] = W(num(f.x, 0), num(f.z, 0));
          rt.vehicles.push({ kind: f.kind as string, x, z, yaw: num(f.rot, 0), id: f.id as string | undefined, crime: f.crime as string | undefined, hub: hub.id });
        }
        break;
      }
    }
  }
  if (!rt.wander.length) rt.wander.push({ x: hub.x, z: hub.z + 6 });
  // 거점 둘레 나무 몇 그루
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2 + 0.3;
    const x = hub.x + Math.sin(a) * hub.r * 1.12, z = hub.z + Math.cos(a) * hub.r * 1.12;
    if (dry(x, z) && !geo.nearestRoad(x, z, 9)) p.instance(hub.zone === 'jeju' ? 'tree_camellia' : 'tree_pine', x, z, a * 3, 1.1, true);
  }
  return rt;
}

/** 고을 길가의 짐·독·수레와 장터 좌판 */
function* streetLife(
  geo: KoreaGeo,
  hub: HubDef,
  p: Placer,
  rt: HubRuntime,
  pts: [number, number][],
  width: number,
  mainStreet: boolean,
  landmarks: { x: number; z: number; r: number }[],
): Generator<void> {
  let seed = 0;
  for (const ch of hub.id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  seed += rt.streets.length * 977;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const range = (a: number, b: number): number => a + (b - a) * rnd();
  const dry = (x: number, z: number): boolean => geo.waterAt(x, z) === null && geo.heightAt(x, z) > 0.4;
  const clear = (x: number, z: number, r: number): boolean =>
    !landmarks.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + r) && !rt.gates.some((g) => Math.hypot(g.x - x, g.z - z) < 12 + r) && !geo.nearestRoad(x, z, ROAD_CLEAR + r * 0.5);
  const jeju = hub.zone === 'jeju';
  const kinds = jeju
    ? ['jar', 'jar', 'hay', 'sacks', 'jangdok', 'wood', 'baskets', 'bush']
    : ['sacks', 'sacks', 'jars', 'jars', 'rice', 'hay', 'cart', 'bench', 'jangdok', 'wood', 'baskets', 'baskets', 'bush', 'flowers'];
  for (let sgi = 0; sgi < pts.length - 1; sgi++) {
    const [ax, az] = pts[sgi], [bx, bz] = pts[sgi + 1];
    const L = Math.hypot(bx - ax, bz - az);
    const ux = (bx - ax) / L, uz = (bz - az) / L, nx = -uz, nz = ux;
    const along = Math.atan2(ux, uz);
    // 장터: 첫(큰) 길, 고을 한가운데 쪽에 좌판 줄
    if (mainStreet && width >= 8) {
      let k = 0;
      for (let t = 10; t < L - 10; t += 7, k++) {
        const side = k % 2 === 0 ? 1 : -1;
        const off = width / 2 - 1.7;
        const x = ax + ux * t + nx * off * side, z = az + uz * t + nz * off * side;
        if (Math.hypot(x - hub.x, z - hub.z) > hub.r * 0.55 || !dry(x, z) || !clear(x, z, 2)) continue;
        if (rnd() < 0.2) continue;
        const yaw = Math.atan2(-nx * side, -nz * side);
        p.breakable('prop_stall', x, z, yaw, BRK.stall, { seed: 101 + (rt.stalls.length % 4) * 13 });
        rt.stalls.push({ x, z, yaw });
      }
    }
    // 길가 살림살이
    for (let t = 5; t < L - 5; t += 4.5) {
      yield;
      for (const side of [-1, 1]) {
        if (rnd() > (mainStreet ? 0.42 : 0.3)) continue;
        const off = width / 2 - 0.8;
        const x = ax + ux * (t + range(-1, 1)) + nx * off * side, z = az + uz * (t + range(-1, 1)) + nz * off * side;
        if (!dry(x, z) || !clear(x, z, 1.5) || Math.hypot(x - hub.x, z - hub.z) > hub.r * 1.05) continue;
        if (rt.stalls.some((q) => Math.hypot(q.x - x, q.z - z) < 3.2)) continue;
        const ox = nx * side, oz = nz * side;
        const kind = kinds[Math.floor(rnd() * kinds.length)];
        switch (kind) {
          case 'sacks': {
            const n = 2 + Math.floor(rnd() * 3);
            for (let i = 0; i < n; i++) p.breakable('prop_cargo_sack', x + ux * (i - n / 2) * 0.62 + ox * range(-0.1, 0.2), z + uz * (i - n / 2) * 0.62 + oz * range(-0.1, 0.2), range(0, 6.28), BRK.sack);
            break;
          }
          case 'jars':
          case 'jar': {
            const n = 1 + Math.floor(rnd() * 3);
            for (let i = 0; i < n; i++) p.breakable('prop_jar', x + ux * (i - n / 2) * 0.62, z + uz * (i - n / 2) * 0.62, range(0, 6.28), BRK.jar);
            break;
          }
          case 'jangdok':
            p.breakable('prop_jangdok', x + ox * 0.2, z + oz * 0.2, along, BRK.jangdok);
            break;
          case 'rice':
            p.breakable('prop_rice_sacks', x + ox * 0.2, z + oz * 0.2, along, BRK.rice);
            break;
          case 'hay':
            p.instance('prop_haystack', x + ox * 0.4, z + oz * 0.4, range(0, 6.28), range(0.42, 0.58), false);
            break;
          case 'cart':
            p.place('prop_cart', x, z, along + (rnd() < 0.5 ? 0 : Math.PI));
            break;
          case 'bench':
            p.place('prop_pyeongsang', x + ox * 0.3, z + oz * 0.3, along + Math.PI / 2);
            break;
          case 'wood':
            p.breakable('prop_woodpile', x + ox * 0.35, z + oz * 0.35, along, BRK.wood);
            break;
          case 'baskets':
            p.breakable('prop_baskets', x + ox * 0.2, z + oz * 0.2, range(0, 6.28), BRK.baskets);
            break;
          case 'bush':
            p.instance('prop_bush', x + ox * 0.5, z + oz * 0.5, range(0, 6.28), range(0.7, 1.1), false);
            break;
          case 'flowers':
            p.instance('prop_wildflowers', x + ox * 0.5, z + oz * 0.5, range(0, 6.28), range(0.8, 1.2), false);
            break;
        }
      }
    }
  }
}

function streetRibbon(geo: KoreaGeo, p: Placer, pts: [number, number][], width: number): void {
  if (!streetMat) streetMat = new THREE.MeshStandardMaterial({ color: '#b8a27a', roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const pos: number[] = [], idx: number[] = [];
  for (let s = 0; s < pts.length - 1; s++) {
    const [ax, az] = pts[s], [bx, bz] = pts[s + 1];
    const L = Math.hypot(bx - ax, bz - az);
    const ux = (bx - ax) / L, uz = (bz - az) / L, nx = -uz, nz = ux;
    const steps = Math.max(1, Math.ceil(L / 4));
    for (let k = 0; k <= steps; k++) {
      const x = ax + ((bx - ax) * k) / steps, z = az + ((bz - az) * k) / steps;
      const base = pos.length / 3;
      for (const a of [-0.5, 0, 0.5]) {
        const vx = x + nx * width * a, vz = z + nz * width * a;
        pos.push(vx, geo.heightAt(vx, vz) + 0.06, vz);
      }
      // 위를 보는 면이 되도록 감는 순서 (반대로 감으면 위에서 볼 때 컬링되어 길이 안 보임)
      if (k > 0) for (let q = 0; q < 2; q++) idx.push(base - 3 + q, base - 3 + q + 1, base + q, base - 3 + q + 1, base + q + 1, base + q);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < nrm.count; i++) if (nrm.getY(i) < 0) nrm.setXYZ(i, -nrm.getX(i), -nrm.getY(i), -nrm.getZ(i));
  const m = new THREE.Mesh(g, streetMat);
  m.receiveShadow = true;
  m.userData.merged = true;
  p.extras.push(m);
}

export type { HubFeature };
