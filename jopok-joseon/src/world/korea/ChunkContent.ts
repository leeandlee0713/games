import type { KoreaGeo } from './KoreaGeo';
import { BRK, type Placer } from './Placer';
import { vnoise } from './KoreaGeo';
import { smoothstep } from '../../core/MathUtil';

export interface SpawnPoint {
  x: number;
  z: number;
  tag: 'village' | 'road' | 'jumak' | 'station' | 'ferry' | 'field' | 'coast';
}
export interface ChunkSpawnInfo {
  i: number;
  j: number;
  points: SpawnPoint[];
  villages: { x: number; z: number; r: number; name: string }[];
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seedOf = (i: number, j: number, s: number): number => (i * 73856093) ^ (j * 19349663) ^ (s * 83492791);

const VILLAGE_CELL = 800;
const JEJU_Z = 27000;
const SOUTH_Z = 9000;

/** 마을 후보 (결정적). 조건이 안 맞으면 null */
export function villageAt(geo: KoreaGeo, vi: number, vj: number): { x: number; z: number; r: number; houses: number; name: string } | null {
  const rnd = mulberry(seedOf(vi, vj, 7));
  if (rnd() < 0.22) return null;
  const x = (vi + 0.2 + rnd() * 0.6) * VILLAGE_CELL, z = (vj + 0.2 + rnd() * 0.6) * VILLAGE_CELL;
  if (!geo.inBounds(x, z) || geo.inHanyang(x, z, 320)) return null;
  const h = geo.heightAt(x, z);
  if (h < 1.2 || h > 75) return null;
  let hmin = h, hmax = h;
  for (const [dx, dz] of [[-30, 0], [30, 0], [0, -30], [0, 30], [-21, -21], [21, 21]]) {
    const q = geo.heightAt(x + dx, z + dz);
    hmin = Math.min(hmin, q);
    hmax = Math.max(hmax, q);
  }
  if (hmax - hmin > 7 || hmin < 0.8) return null;
  if (geo.hubAt(x, z, 1.8)) return null;
  const road = geo.nearestRoad(x, z, 520);
  const river = geo.nearestRiver(x, z, 380);
  if (!road && !river) return null;
  if (road && road.d < 55) return null;
  if (river && river.d < river.half + 50) return null;
  for (const s of geo.data.stations) if (Math.hypot(s.x - x, s.z - z) < 260) return null;
  const t = geo.nearestTown(x, z);
  const suffix = ['골', '말', '마을', '동', '리'][Math.floor(rnd() * 5)];
  const names = ['윗', '아랫', '안', '새', '큰', '작은', '뒷', '앞', '샘', '솔', '배나무', '느티', '감나무', '돌', '숯'];
  const name = `${names[Math.floor(rnd() * names.length)]}${suffix}${t ? ` (${t.name} 근처)` : ''}`;
  return { x, z, r: 50, houses: 4 + Math.floor(rnd() * 6), name };
}

/** 청크 하나의 배치물 */
export function buildChunkContent(geo: KoreaGeo, p: Placer, ci: number, cj: number, CH: number): ChunkSpawnInfo {
  const x0 = ci * CH, z0 = cj * CH, x1 = x0 + CH, z1 = z0 + CH;
  const info: ChunkSpawnInfo = { i: ci, j: cj, points: [], villages: [] };
  const inChunk = (x: number, z: number): boolean => x >= x0 && x < x1 && z >= z0 && z < z1;
  const rnd = mulberry(seedOf(ci, cj, 3));
  const avoid: { x: number; z: number; r: number }[] = [];
  const jeju = z0 > JEJU_Z;
  const southK = smoothstep(SOUTH_Z - 2000, SOUTH_Z + 2000, z0);
  const freeOfRoad = (x: number, z: number, m: number): boolean => !geo.nearestRoad(x, z, m);
  const dry = (x: number, z: number): boolean => geo.waterAt(x, z) === null && geo.heightAt(x, z) > 0.5;

  // ── 1. 길가: 주막·이정표·서낭당 ──
  geo.data.roads.forEach((road, ri) => {
    const n = road.path.length / 2;
    for (let k = 0; k < n; k++) {
      const x = road.path[k * 2], z = road.path[k * 2 + 1];
      if (!inChunk(x, z) || geo.inHanyang(x, z, 250)) continue;
      const rp = geo.roadPoint(ri, k);
      const nx = -rp.dz, nz = rp.dx;
      const yawFace = (side: number): number => Math.atan2(-nx * side, -nz * side);
      if (k % 27 === 13 && !geo.hubAt(x, z, 1.5) && !geo.data.stations.some((s) => Math.hypot(s.x - x, s.z - z) < 350)) {
        const side = k % 2 ? 1 : -1;
        const bx = x + nx * 15 * side, bz = z + nz * 15 * side;
        if (dry(bx, bz)) {
          p.place('bldg_jumak', bx, bz, yawFace(side), { w: 12, d: 9 });
          p.place('prop_banner_jumak', x + nx * 6 * side + rp.dx * 5, z + nz * 6 * side + rp.dz * 5, yawFace(side), {}, { collide: false });
          p.place('prop_pyeongsang', x + nx * 8.5 * side - rp.dx * 4, z + nz * 8.5 * side - rp.dz * 4, yawFace(side));
          const town = geo.nearestTown(x, z);
          const ix = x + nx * 8 * side, iz = z + nz * 8 * side;
          p.addInteractable({ kind: 'jumak', x: ix, y: geo.heightAt(ix, iz), z: iz, radius: 2.4, label: `${town ? town.name + ' 길목 ' : ''}주막에서 쉬어 가기`, enabled: true, ref: `${town ? town.name + ' 길목 ' : ''}주막` });
          info.points.push({ x: ix, z: iz, tag: 'jumak' });
          avoid.push({ x: bx, z: bz, r: 14 });
        }
      }
      if (k % 7 === 3) {
        const side = k % 14 === 3 ? 1 : -1;
        const mx = x + nx * 4.6 * side, mz = z + nz * 4.6 * side;
        if (dry(mx, mz)) p.place('prop_milestone', mx, mz, yawFace(side), {}, { collide: false });
        info.points.push({ x: x + nx * 2, z: z + nz * 2, tag: 'road' });
      }
      // 도 경계: 큰길이 도계를 넘는 곳에 경계 장승·이정표
      if (k < n - 1 && k % 3 === 0) {
        const k2 = Math.min(n - 1, k + 3);
        const pa = geo.provinceAt(x, z), pb = geo.provinceAt(road.path[k2 * 2], road.path[k2 * 2 + 1]);
        if (pa !== pb) {
          for (const s of [-1, 1]) {
            const jx = x + nx * 5 * s, jz = z + nz * 5 * s;
            if (dry(jx, jz)) p.place('prop_jangseung', jx, jz, Math.atan2(rp.dx, rp.dz), { variant: s > 0 ? 0 : 1 } as never, { collide: false });
          }
          const mx = x + nx * 7.5, mz = z + nz * 7.5;
          if (dry(mx, mz)) p.place('prop_milestone', mx, mz, yawFace(1), {}, { collide: false });
          const tx = x - nx * 9, tz = z - nz * 9;
          if (dry(tx, tz)) p.place('prop_stone_pile', tx, tz, 0, {}, { collide: false });
          avoid.push({ x, z, r: 10 });
        }
      }
      // 고갯마루 서낭당
      const h = road.heights[k];
      if (h > 28 && k > 12 && k < n - 12) {
        let top = true;
        for (let q = k - 12; q <= k + 12 && top; q++) if (q !== k && road.heights[q] >= h) top = false;
        if (top) {
          const sx = x + nx * 7, sz = z + nz * 7;
          p.place('prop_seonangdang', sx, sz, yawFace(1));
          p.instance('tree_zelkova', sx + nx * 6, sz + nz * 6, rnd() * 6, 1.1, true);
          avoid.push({ x: sx, z: sz, r: 10 });
        }
      }
    }
    // 길가 마을 (이름 있는 역참·고을)
    for (const nd of road.nodes) {
      if (!nd.name || (nd.flag !== 'S' && nd.flag !== 'T')) continue;
      const rp = geo.roadPoint(ri, nd.i);
      if (!inChunk(rp.x, rp.z) || geo.inHanyang(rp.x, rp.z, 300) || geo.hubAt(rp.x, rp.z, 1.6)) continue;
      const nx = -rp.dz, nz = rp.dx;
      const r2 = mulberry(seedOf(ri, nd.i, 11));
      if (nd.flag === 'S') {
        const side = r2() < 0.5 ? 1 : -1;
        const bx = rp.x + nx * 18 * side, bz = rp.z + nz * 18 * side;
        if (dry(bx, bz)) {
          p.place('bldg_station', bx, bz, Math.atan2(-nx * side, -nz * side), { name: nd.name } as never);
          avoid.push({ x: bx, z: bz, r: 18 });
          info.points.push({ x: rp.x + nx * 8 * side, z: rp.z + nz * 8 * side, tag: 'station' });
        }
      }
      // 장승 한 쌍
      for (const s of [-1, 1]) {
        const jx = rp.x + rp.dx * 45 * s + nx * 4.4, jz = rp.z + rp.dz * 45 * s + nz * 4.4;
        const kx = rp.x + rp.dx * 45 * s - nx * 4.4, kz = rp.z + rp.dz * 45 * s - nz * 4.4;
        if (dry(jx, jz)) p.place('prop_jangseung', jx, jz, Math.atan2(-rp.dx * s, -rp.dz * s), { variant: 0 } as never, { collide: false });
        if (dry(kx, kz)) p.place('prop_jangseung', kx, kz, Math.atan2(-rp.dx * s, -rp.dz * s), { variant: 1 } as never, { collide: false });
      }
      const houses = 4 + Math.floor(r2() * 4);
      for (let q = 0; q < houses; q++) {
        const side = q % 2 ? 1 : -1;
        const along = (r2() - 0.5) * 70;
        const off = 16 + r2() * 30;
        const hx = rp.x + rp.dx * along + nx * off * side, hz = rp.z + rp.dz * along + nz * off * side;
        if (!dry(hx, hz) || !freeOfRoad(hx, hz, 9) || avoid.some((a) => Math.hypot(a.x - hx, a.z - hz) < a.r + 8)) continue;
        const id = jeju ? 'bldg_jeju_choga' : r2() < 0.25 ? 'bldg_giwa' : 'bldg_choga';
        p.place(id, hx, hz, Math.atan2(-nx * side, -nz * side) + (r2() - 0.5) * 0.3, { w: 9 + r2() * 3, d: 7 + r2() * 2 });
        avoid.push({ x: hx, z: hz, r: 9 });
        info.points.push({ x: hx - nx * side * 6, z: hz - nz * side * 6, tag: 'village' });
      }
    }
  });

  // ── 1b. 명산 산마루: 돌무더기·산신당·봉수 ──
  for (const pk of geo.data.peaks) {
    if (!inChunk(pk.x, pk.z)) continue;
    // 가장 높은 곳 찾기 (구운 자료 위치 둘레)
    let bx = pk.x, bz = pk.z, bh = geo.heightAt(pk.x, pk.z);
    for (let a = 0; a < 16; a++) for (const rr of [20, 45, 80]) {
      const x = pk.x + Math.sin(a * 0.39) * rr, z = pk.z + Math.cos(a * 0.39) * rr;
      const h = geo.heightAt(x, z);
      if (h > bh) {
        bh = h;
        bx = x;
        bz = z;
      }
    }
    if (geo.waterAt(bx, bz) !== null) continue;
    p.place('prop_seonangdang', bx + 4, bz - 3, Math.PI, {}, { collide: false });
    for (let q = 0; q < 5; q++) {
      const a = q * 1.26;
      p.place('prop_stone_pile', bx + Math.sin(a) * 3, bz + Math.cos(a) * 3, a, {}, { collide: false });
    }
    p.place('prop_torch_stand', bx - 3, bz + 2, 0, {}, { collide: false });
    p.place('prop_turf_banner', bx - 1, bz - 4, 0, { color: '#6b4a2b', text: '산' } as never, { collide: false });
    info.points.push({ x: bx + 6, z: bz + 4, tag: 'road' });
    avoid.push({ x: bx, z: bz, r: 12 });
  }

  // ── 1c. 호숫가: 갈대·버들·정자 ──
  for (const l of geo.lakes) {
    if (l.x + l.r * 2 < x0 || l.x - l.r * 2 > x1 || l.z + l.r * 2 < z0 || l.z - l.r * 2 > z1) continue;
    const rl = mulberry(seedOf(Math.round(l.x), Math.round(l.z), 21));
    const steps = Math.max(24, Math.round(l.r * 1.6));
    let pavilion = false;
    for (let s = 0; s < steps; s++) {
      const a = (s / steps) * Math.PI * 2 + rl() * 0.1;
      // 물가 찾기: 안쪽에서 바깥으로
      let ex = l.x, ez = l.z;
      for (let d = l.r * 0.6; d < l.r * 1.6; d += 1.5) {
        const x = l.x + Math.sin(a) * d * l.sx, z = l.z + Math.cos(a) * d * l.sz;
        if (geo.waterAt(x, z) === null) {
          ex = x;
          ez = z;
          break;
        }
      }
      if (!inChunk(ex, ez) || (ex === l.x && ez === l.z)) continue;
      const ox = Math.sin(a) * l.sx, oz = Math.cos(a) * l.sz;
      if (rl() < 0.75) for (let k = 0; k < 3; k++) p.instance('prop_grass_tuft', ex - ox * rl() * 3 + (rl() - 0.5) * 3, ez - oz * rl() * 3 + (rl() - 0.5) * 3, rl() * 6, 1.2 + rl() * 0.8, false);
      if (rl() < 0.22 && !geo.nearestRoad(ex + ox * 6, ez + oz * 6, 6)) p.instance('tree_willow', ex + ox * 6, ez + oz * 6, rl() * 6, 0.9 + rl() * 0.4, true);
      else if (rl() < 0.12) p.instance('prop_wildflowers', ex + ox * 3, ez + oz * 3, rl() * 6, 1, false);
      if (!pavilion && l.r > 15 && rl() < 0.08 && !geo.nearestRoad(ex + ox * 9, ez + oz * 9, 8)) {
        pavilion = true;
        p.place('bldg_pavilion', ex + ox * 9, ez + oz * 9, Math.atan2(-ox, -oz), { w: 6, d: 6 });
        info.points.push({ x: ex + ox * 4, z: ez + oz * 4, tag: 'field' });
      }
    }
    avoid.push({ x: l.x, z: l.z, r: l.r * 1.4 });
  }

  // ── 2. 나루 ──
  for (const f of geo.data.ferries) {
    for (const [e, k] of [[f.a, 0], [f.b, 1]] as const) {
      if (!inChunk(e.x, e.z) || geo.inHanyang(e.x, e.z, 2)) continue;
      const ox = f.cx - e.x, oz = f.cz - e.z;
      const L = Math.hypot(ox, oz) || 1;
      const yaw = Math.atan2(ox / L, oz / L);
      p.place('prop_ferry_post', e.x - (ox / L) * 2, e.z - (oz / L) * 2, yaw);
      if (k === 0) p.place('prop_boat', e.x + (ox / L) * 7, e.z + (oz / L) * 7, yaw + Math.PI / 2, {}, { y: (geo.waterAt(e.x + (ox / L) * 7, e.z + (oz / L) * 7) ?? geo.seaY) - 0.15, collide: false });
      info.points.push({ x: e.x - (ox / L) * 5, z: e.z - (oz / L) * 5, tag: 'ferry' });
      avoid.push({ x: e.x, z: e.z, r: 12 });
    }
  }

  // ── 3. 마을 ──
  for (let vi = Math.floor(x0 / VILLAGE_CELL); vi <= Math.floor((x1 - 1) / VILLAGE_CELL); vi++) {
    for (let vj = Math.floor(z0 / VILLAGE_CELL); vj <= Math.floor((z1 - 1) / VILLAGE_CELL); vj++) {
      const v = villageAt(geo, vi, vj);
      if (!v || !inChunk(v.x, v.z)) continue;
      const r2 = mulberry(seedOf(vi, vj, 9));
      info.villages.push({ x: v.x, z: v.z, r: v.r, name: v.name });
      avoid.push({ x: v.x, z: v.z, r: v.r + 10 });
      p.instance('tree_zelkova', v.x, v.z, r2() * 6, 1.25, true);
      p.place('prop_well', v.x + 7, v.z + 4, 0);
      info.points.push({ x: v.x + 4, z: v.z - 3, tag: 'village' });
      const placed: { x: number; z: number }[] = [{ x: v.x, z: v.z }];
      for (let q = 0, tries = 0; q < v.houses && tries < 40; tries++) {
        const a = r2() * Math.PI * 2, rr = 16 + r2() * (v.r - 16);
        const hx = v.x + Math.cos(a) * rr, hz = v.z + Math.sin(a) * rr;
        if (placed.some((o) => Math.hypot(o.x - hx, o.z - hz) < 14) || !dry(hx, hz) || !freeOfRoad(hx, hz, 10)) continue;
        // 남향 (조금씩 비틀어)
        const yaw = Math.PI + (r2() - 0.5) * 0.7 + (Math.abs(hz - v.z) < 10 ? Math.atan2(v.x - hx, v.z - hz) * 0.3 : 0);
        const giwa = !jeju && r2() < 0.2;
        const id = jeju ? 'bldg_jeju_choga' : giwa ? 'bldg_giwa' : 'bldg_choga';
        p.place(id, hx, hz, yaw, { w: 9 + r2() * 4, d: 7 + r2() * 2 });
        placed.push({ x: hx, z: hz });
        q++;
        const fx = hx + Math.sin(yaw) * 7, fz = hz + Math.cos(yaw) * 7;
        info.points.push({ x: fx, z: fz, tag: 'village' });
        if (giwa) p.place('prop_jangdok', hx + Math.cos(yaw) * 6, hz - Math.sin(yaw) * 6, yaw);
        // 집 둘레 살림살이
        if (r2() < 0.55) p.breakable('prop_woodpile', hx - Math.cos(yaw) * 5.5 - Math.sin(yaw) * 3, hz + Math.sin(yaw) * 5.5 - Math.cos(yaw) * 3, yaw + Math.PI / 2, BRK.wood);
        if (r2() < 0.5) p.breakable('prop_baskets', fx + Math.cos(yaw) * 2.5, fz - Math.sin(yaw) * 2.5, r2() * 6, BRK.baskets);
        for (let b = 0; b < 2; b++) if (r2() < 0.6) p.instance(r2() < 0.6 ? 'prop_bush' : 'prop_wildflowers', hx + (r2() - 0.5) * 16, hz + (r2() - 0.5) * 16, r2() * 6, 0.8 + r2() * 0.4, false);
        else if (r2() < 0.6) p.place(jeju ? 'prop_jangdok' : 'prop_haystack', hx - Math.cos(yaw) * 6.5, hz + Math.sin(yaw) * 6.5, yaw);
        if (jeju && r2() < 0.7) p.wallLine('wall_basalt', fx - Math.cos(yaw) * 6, fz + Math.sin(yaw) * 6, fx - Math.cos(yaw) * 2, fz + Math.sin(yaw) * 2, 1.2);
        if (!jeju && r2() < 0.35) p.wallLine('wall_sari', fx - Math.cos(yaw) * 6, fz + Math.sin(yaw) * 6, fx - Math.cos(yaw) * 1.8, fz + Math.sin(yaw) * 1.8, 1.4);
      }
      if (jeju) p.place('prop_dolhareubang', v.x - 9, v.z + 6, r2() * 6, {}, { collide: false });
      else if (r2() < 0.45) p.place('prop_seonangdang', v.x - v.r * 0.7, v.z + v.r * 0.5, r2() * 6, {}, { collide: false });
      else {
        // 마을 어귀 장승 (길 쪽)
        const road = geo.nearestRoad(v.x, v.z, 600);
        const ang = road ? Math.atan2(road.x - v.x, road.z - v.z) : 0;
        const ex = v.x + Math.sin(ang) * (v.r + 6), ez = v.z + Math.cos(ang) * (v.r + 6);
        if (dry(ex, ez)) {
          p.place('prop_jangseung', ex + Math.cos(ang) * 2.5, ez - Math.sin(ang) * 2.5, ang, { variant: 0 } as never, { collide: false });
          p.place('prop_jangseung', ex - Math.cos(ang) * 2.5, ez + Math.sin(ang) * 2.5, ang, { variant: 1 } as never, { collide: false });
        }
      }
    }
  }

  // ── 4. 숲·바위 ──
  const S = 11;
  for (let gx = x0; gx < x1; gx += S) {
    for (let gz = z0; gz < z1; gz += S) {
      const x = gx + rnd() * S, z = gz + rnd() * S;
      const r = rnd();
      if (geo.inHanyang(x, z, 6)) continue;
      const h = geo.heightAt(x, z);
      if (h < 0.9) continue;
      const hx = geo.heightAt(x + 4, z) - geo.heightAt(x - 4, z);
      const hz = geo.heightAt(x, z + 4) - geo.heightAt(x, z - 4);
      const slope = Math.hypot(hx, hz) / 8;
      const n2 = vnoise(x / 90, z / 90, 43);
      const forest = smoothstep(0.12, 0.35, slope + (h - 18) / 80 + (n2 - 0.5) * 0.35);
      if (slope > 0.95 && r < 0.12) {
        p.instance(jeju ? 'prop_rock_basalt' : 'prop_rock', x, z, rnd() * 6, 0.7 + rnd() * 1.2, true, -0.3);
        continue;
      }
      const prob = 0.04 + forest * 0.62;
      if (r > prob) {
        // 나무가 없는 자리: 풀포기·들꽃·덤불, 숲 바닥엔 쓰러진 통나무
        const g = rnd();
        if (slope > 0.6 || !freeOfRoad(x, z, 4) || geo.nearestRiver(x, z, 4)) continue;
        if (avoid.some((a) => Math.hypot(a.x - x, a.z - z) < a.r)) continue;
        if (geo.hubAt(x, z, 1.1)) continue;
        if (forest > 0.4 && g < 0.05) p.instance('prop_fallen_log', x, z, rnd() * 6, 0.9 + rnd() * 0.3, false);
        else if (g < 0.1 + forest * 0.18) p.instance('prop_bush', x, z, rnd() * 6, 0.7 + rnd() * 0.6, false);
        else if (!jeju && g < 0.32 + forest * 0.1) p.instance('prop_grass_tuft', x, z, rnd() * 6, 1.1 + rnd() * 0.9, false);
        else if (g < 0.4 + (1 - forest) * 0.05 && h < 60) p.instance('prop_wildflowers', x, z, rnd() * 6, 0.9 + rnd() * 0.6, false);
        continue;
      }
      if (!freeOfRoad(x, z, 9)) continue;
      const rv = geo.nearestRiver(x, z, 8);
      if (rv) continue;
      if (avoid.some((a) => Math.hypot(a.x - x, a.z - z) < a.r)) continue;
      if (geo.hubAt(x, z, 1.1)) continue;
      const q = rnd();
      let id: string;
      if (jeju) id = q < 0.35 ? 'tree_camellia' : q < 0.55 ? 'tree_bamboo' : 'tree_pine';
      else id = q < 0.12 * southK ? 'tree_bamboo' : q < 0.6 - southK * 0.05 ? 'tree_pine' : h < 15 && rnd() < 0.3 ? 'tree_willow' : 'tree_oak';
      p.instance(id, x, z, rnd() * 6, 0.8 + rnd() * 0.55, true);
      // 나무 밑 덤불·풀·통나무 (숲이 짙을수록 많이)
      for (let k = 0; k < 3; k++) {
        if (rnd() > 0.75) continue;
        const a = rnd() * Math.PI * 2, d = 1.8 + rnd() * 4;
        const u = rnd();
        const kind = forest > 0.5 && u < 0.06 ? 'prop_fallen_log' : u < 0.5 ? 'prop_bush' : jeju ? 'prop_bush' : u < 0.88 ? 'prop_grass_tuft' : 'prop_wildflowers';
        const sc = kind === 'prop_bush' ? 0.9 + rnd() * 0.8 : kind === 'prop_grass_tuft' ? 1.2 + rnd() * 0.9 : 0.9 + rnd() * 0.4;
        p.instance(kind, x + Math.cos(a) * d, z + Math.sin(a) * d, rnd() * 6, sc, false);
      }
    }
  }
  // 들판 사람 자리
  for (let k = 0; k < 4; k++) {
    const x = x0 + rnd() * CH, z = z0 + rnd() * CH;
    if (dry(x, z) && geo.heightAt(x, z) < 40) info.points.push({ x, z, tag: geo.heightAt(x, z) < 2.5 ? 'coast' : 'field' });
  }
  return info;
}
