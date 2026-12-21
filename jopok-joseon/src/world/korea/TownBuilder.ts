import * as THREE from 'three';
import type { KoreaGeo, HubDef, HubFeature } from './KoreaGeo';
import type { Placer } from './Placer';
import { G, type PhysicsWorld } from '../../engine/PhysicsWorld';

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
}

const num = (v: unknown, d: number): number => (typeof v === 'number' ? v : d);
let streetMat: THREE.MeshStandardMaterial | null = null;
let pierMat: THREE.MeshStandardMaterial | null = null;

/** hubs.json 의 거점 하나를 세움 */
export function buildHub(geo: KoreaGeo, hub: HubDef, p: Placer, physics: PhysicsWorld): HubRuntime {
  const rt: HubRuntime = { hub, placer: p, acts: [], zones: [], npcs: [], vehicles: [], docks: [], wander: [], gates: [] };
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

  const rectWalls = (asset: string, r: [number, number, number, number], h: number, gateSide: string | null, gap: number): void => {
    const [ax, az, bx, bz] = r;
    const sides: [string, number, number, number, number][] = [
      ['N', ax, az, bx, az],
      ['E', bx, az, bx, bz],
      ['S', bx, bz, ax, bz],
      ['W', ax, bz, ax, az],
    ];
    for (const [side, x0, z0, x1, z1] of sides) {
      const [wx0, wz0] = W(x0, z0), [wx1, wz1] = W(x1, z1);
      if (side === gateSide) {
        const mx = (wx0 + wx1) / 2, mz = (wz0 + wz1) / 2;
        const L = Math.hypot(wx1 - wx0, wz1 - wz0);
        const ux = (wx1 - wx0) / L, uz = (wz1 - wz0) / L;
        p.wallLine(asset, wx0, wz0, mx - ux * gap / 2, mz - uz * gap / 2, h);
        p.wallLine(asset, mx + ux * gap / 2, mz + uz * gap / 2, wx1, wz1, h);
        rt.gates.push({ x: mx, z: mz });
      } else p.wallLine(asset, wx0, wz0, wx1, wz1, h);
    }
  };

  for (const f of hub.features) {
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
        for (const side of ['N', 'E', 'S', 'W']) {
          const [x0, z0, x1, z1] = corners[side];
          const [wx0, wz0] = W(x0, z0), [wx1, wz1] = W(x1, z1);
          if (gates.some((g) => g.side === side)) {
            const mx = (wx0 + wx1) / 2, mz = (wz0 + wz1) / 2;
            const L = Math.hypot(wx1 - wx0, wz1 - wz0);
            const ux = (wx1 - wx0) / L, uz = (wz1 - wz0) / L;
            const gw = 18;
            p.wallLine(wall, wx0, wz0, mx - (ux * gw) / 2, mz - (uz * gw) / 2, h, 14);
            p.wallLine(wall, mx + (ux * gw) / 2, mz + (uz * gw) / 2, wx1, wz1, h, 14);
            const yaw = Math.atan2(-uz, ux);
            p.place('bldg_eupseong_gate', mx, mz, yaw, { w: gw, d: 8 });
            rt.gates.push({ x: mx, z: mz });
            taken.push({ x: mx, z: mz, r: 12 });
          } else p.wallLine(wall, wx0, wz0, wx1, wz1, h, 14);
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
        rectWalls('prop_palisade', r, 2.6, (f.gate as string) ?? null, 8);
        break;
      }
      case 'wall': {
        const r = f.rect as [number, number, number, number];
        const g = f.gate as { side: string; asset?: string } | undefined;
        rectWalls((f.a as string) ?? 'wall_stone', r, num(f.h, 3), g?.side ?? null, 7);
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
        p.place(f.a as string, x, z, yaw, (f.p as Record<string, unknown>) ?? {});
        break;
      }
      case 'street': {
        const pts = (f.pts as [number, number][]).map(([a, b]) => W(a, b));
        const width = num(f.width, 8);
        streetRibbon(geo, p, pts, width);
        const houses = (f.houses as string) ?? 'mixed';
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
              p.place(id, x, z, yaw, { w: spacing - 1.2, d: dep });
              taken.push({ x, z, r: 6 });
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
          if (dry(wx, wz)) p.place(f.a as string, wx, wz, num(f.rot, 0));
        }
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
        p.colliders.push(physics.addBox({ x: cx, y: y - 0.2, z: cz }, { x: 2, y: 0.2, z: len / 2 }, q, G.STATIC, 'floor'));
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
      if (k > 0) for (let q = 0; q < 2; q++) idx.push(base - 3 + q, base + q, base - 3 + q + 1, base - 3 + q + 1, base + q, base + q + 1);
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
