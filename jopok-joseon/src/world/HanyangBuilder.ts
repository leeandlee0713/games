import * as THREE from 'three';
import type { BlockDef, HanyangMapData, RectT } from '../core/types';
import type { AssetParams, AssetUserData, IAssetRegistry } from '../engine/assets/IAssetProvider';
import { G } from '../engine/PhysicsWorld';
import { StaticBatcher, mergeObject } from '../engine/StaticBatcher';
import { MeshBuilder, T } from '../engine/assets/procedural/MeshBuilder';
import { MAT, pal } from '../engine/assets/procedural/Materials';
import { Rng } from '../core/Random';
import { localToWorld, pointSegDist, rectsOverlap } from '../core/MathUtil';
import { NF } from './NavGrid';
import type { Destructible, HanyangWorld } from './HanyangWorld';
import type { HideZone } from './Zones';
import { HY_SCALE } from './HanyangScale';
import { TreeField, farTemplate } from './TreeField';
import { CityVisual, type Placement } from './CityVisual';
import { FAR_SHADOW_LAYER } from '../engine/RendererAdapter';

interface InstanceEntry {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  destructible?: { hp: number; material: 'wood' | 'ceramic' | 'straw'; color: number; market: boolean };
  collide: boolean;
  propRef?: Destructible;
}

/** 브라우저가 화면을 그리고 입력을 받을 틈 (setTimeout 은 가려진 탭에서 1초씩 밀리므로 쓰지 않음) */
const breathe = (): Promise<void> => new Promise((r) => {
  const c = new MessageChannel();
  c.port1.onmessage = () => r();
  c.port2.postMessage(0);
});
/** 한 번에 이만큼 일하고 숨을 돌림 (ms) */
const SLICE = 40;

/**
 * 한양 종로 일대 빌더 — 지도 JSON 을 읽어 건물·담장·다리·성곽·좌판을 배치하고
 * Rapier 충돌체와 내비 격자, 상호작용 지점을 함께 만듭니다.
 * 시각 메쉬는 배치 목록에서 다시 만들 수 있어(rebuildVisuals) 에셋 제공자 전환에 대응합니다.
 */
/** 인스턴스 소품을 나누는 칸 (m) */
const INST_CELL = 160;
const TREE_CELL = 300;
/** 이 거리보다 멀면 소품을 그리지 않음 (0 = 늘 그림). 나무·큰 것은 멀리서도 보임 */
function instFar(assetId: string, he: number[]): number {
  if (assetId.startsWith('tree_')) return 0;
  if (assetId === 'prop_gaga') return 280;
  const size = Math.max(he[0], he[1], he[2]);
  return size > 1.4 ? 260 : size > 0.7 ? 200 : 150;
}

export class HanyangBuilder {
  private placements: Placement[] = [];
  private custom: THREE.Mesh[] = [];
  private instances = new Map<string, InstanceEntry[]>();
  private instancedMeshes: THREE.InstancedMesh[] = [];
  private instanceLODs: THREE.Object3D[] = [];
  private reserved: RectT[] = [];
  private batcher = new StaticBatcher(200);
  private staticVisual: THREE.Group | null = null;
  readonly city: CityVisual;
  private streetCache = new Map<number, boolean>();

  constructor(
    private map: HanyangMapData,
    private assets: IAssetRegistry,
    private world: HanyangWorld,
    private progress?: (p: number, label: string) => void,
  ) {
    this.city = new CityVisual(assets);
  }

  private get physics() {
    return this.world.physics;
  }
  private get nav() {
    return this.world.nav;
  }
  private get terrain() {
    return this.world.terrain;
  }

  /** start: 처음 서 있을 자리 — 그 둘레는 정밀한 모형까지 지어 둠 */
  async build(start: { x: number; z: number }): Promise<void> {
    const steps: [string, () => void | Generator<unknown>, number?][] = [
      ['땅을 고르는 중', () => this.reserveAreas()],
      ['길을 닦는 중', () => this.navBase()],
      ['청계천 석축과 다리를 놓는 중', () => this.buildStream()],
      ['도성을 쌓는 중', () => this.buildCityWall()],
      ['운종가 시전 행랑을 세우는 중', () => this.buildRows()],
      ['양반가와 기방을 짓는 중', () => this.buildCompounds()],
      ['종각과 포도청을 세우는 중', () => this.buildLandmarks()],
      ['왈패들의 소굴을 꾸미는 중', () => this.buildDens()],
      ['창덕궁과 종묘, 궐 앞 관아를 짓는 중', () => this.buildPalace()],
      ['주막을 여는 중', () => this.buildJumak()],
      ['백성들의 집을 짓는 중', () => this.buildBlocks(), 9],
      ['난전 좌판을 펴는 중', () => this.buildStalls()],
      ['나루와 소품을 놓는 중', () => this.buildProps()],
      ['저잣거리에 짐과 간판을 늘어놓는 중', () => this.buildStreetLife()],
      ['강가에 버드나무를 심는 중', () => this.buildRiverside()],
      ['동네 사람들이 모일 자리를 고르는 중', () => this.buildHangouts()],
      ['한양을 마무리하는 중', () => this.finalize(), 4],
      ['종루 앞거리를 단장하는 중', () => this.city.prime(start.x, start.z, 75), 5],
    ];
    const total = steps.reduce((s, x) => s + (x[2] ?? 1), 0);
    let done = 0;
    for (const [label, run, weight = 1] of steps) {
      this.progress?.(done / total, label);
      await breathe();
      const it = run();
      if (it) {
        let t = performance.now();
        for (let r = it.next(); !r.done; r = it.next()) {
          if (performance.now() - t < SLICE) continue;
          if (typeof r.value === 'number') this.progress?.((done + weight * r.value) / total, label);
          await breathe();
          t = performance.now();
        }
      }
      done += weight;
    }
    this.progress?.(1, '완료');
  }

  // ───────────────────────── 공용 도우미 ─────────────────────────

  private reserve(x0: number, z0: number, x1: number, z1: number): void {
    this.reserved.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1)]);
  }

  private isFree(r: RectT, margin = 0.5): boolean {
    for (const q of this.reserved) if (rectsOverlap(r, q, margin)) return false;
    return true;
  }

  /** 회전된 발자국 모서리 중 가장 높은 지형 */
  private footY(x: number, z: number, w: number, d: number, yaw: number): number {
    let h = this.terrain.heightAt(x, z);
    for (const [lx, lz] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]) {
      const [wx, wz] = localToWorld(lx, lz, x, z, yaw);
      h = Math.max(h, this.terrain.heightAt(wx, wz));
    }
    return h;
  }

  private addColliders(ud: AssetUserData, pos: THREE.Vector3, yaw: number, nav: boolean): void {
    for (const c of ud.colliders ?? []) {
      if (c.tag === 'gate') continue;
      this.physics.addBoxLocal(pos, yaw, c.center, c.half, c.rot, G.STATIC, c.tag);
      if (!nav) continue;
      const tag = c.tag ?? 'solid';
      const tilted = c.rot && (Math.abs(c.rot[0]) > 0.01 || Math.abs(c.rot[2]) > 0.01);
      if (tilted || (tag !== 'solid' && tag !== 'floor')) continue;
      const bottom = c.center[1] - c.half[1], top = c.center[1] + c.half[1];
      if (bottom > 0.7 || top < 0.3) continue;
      const [wx, wz] = localToWorld(c.center[0], c.center[2], pos.x, pos.z, yaw);
      this.nav.markOBB(wx, wz, c.half[0], c.half[2], yaw + (c.rot?.[1] ?? 0), 0.3, 1);
    }
  }

  /** 에셋 배치 (시각·충돌·내비·문·조명) */
  private place(
    assetId: string,
    x: number,
    z: number,
    yaw: number,
    params: AssetParams = {},
    opts: { y?: number; collide?: boolean; nav?: boolean; homes?: boolean; interior?: boolean } = {},
  ): AssetUserData {
    const obj = this.city.create(assetId, params);
    const ud = obj.userData as AssetUserData;
    const fp = ud.footprint ?? [params.w ?? 4, params.d ?? 4];
    const y = opts.y ?? this.footY(x, z, fp[0], fp[1], yaw);
    obj.position.set(x, y, z);
    obj.rotation.y = yaw;
    const p: Placement = { assetId, x, y, z, yaw, params };
    if (ud.source === 'glb') {
      // 나무·바위 묶음은 먼 모형이 따로 없으니 늘 그대로 그림
      this.batcher.add(obj);
      this.placements.push(p);
    } else this.city.add(p, obj, fp);
    if (opts.collide !== false) this.addColliders(ud, obj.position, yaw, opts.nav !== false);
    if (opts.homes !== false || opts.interior) {
      for (const d of ud.doors ?? []) {
        if (d.kind === 'gate') continue;
        const [wx, wz] = localToWorld(d.x, d.z, x, z, yaw);
        (opts.homes !== false ? this.world.doors : this.world.extraDoors).push({ x: wx, z: wz, yaw: yaw + d.yaw, asset: assetId, kind: d.kind, b: { x, z, yaw, w: fp[0], d: fp[1] }, label: typeof params.plaque === 'string' ? params.plaque : undefined });
      }
    }
    for (const l of ud.lights ?? []) {
      const [wx, wz] = localToWorld(l.x, l.z, x, z, yaw);
      this.world.lights.push({ x: wx, y: y + l.y, z: wz, color: l.color, intensity: l.intensity, distance: l.distance, decay: 1.6 });
    }
    return ud;
  }

  /** 담장 선 (구간 분할) */
  private wallLine(assetId: string, ax: number, az: number, bx: number, bz: number, h?: number, t?: number, maxSeg = 16): void {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.6) return;
    const n = Math.max(1, Math.ceil(len / maxSeg));
    const yaw = Math.atan2(-(bz - az), bx - ax);
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n;
      const sx = ax + (bx - ax) * t0, sz = az + (bz - az) * t0;
      const ex = ax + (bx - ax) * t1, ez = az + (bz - az) * t1;
      const mx = (sx + ex) / 2, mz = (sz + ez) / 2;
      const y = Math.min(this.terrain.heightAt(sx, sz), this.terrain.heightAt(ex, ez), this.terrain.heightAt(mx, mz)) - 0.12;
      this.place(assetId, mx, mz, yaw, { length: len / n + 0.02, h, thickness: t }, { y, homes: false });
    }
  }

  private addInstance(assetId: string, x: number, z: number, yaw: number, e: Partial<InstanceEntry> = {}): void {
    let list = this.instances.get(assetId);
    if (!list) {
      list = [];
      this.instances.set(assetId, list);
    }
    list.push({ x, y: e.y ?? this.world.surfaceY(x, z, 5), z, yaw, scale: e.scale ?? 1, destructible: e.destructible, collide: e.collide ?? true });
  }

  private isStreet(x: number, z: number): boolean {
    const key = Math.floor(x) * 4096 + Math.floor(z);
    const c = this.streetCache.get(key);
    if (c !== undefined) return c;
    let v = false;
    for (const r of [...this.map.roads, ...this.map.alleys]) {
      for (let i = 0; i < r.points.length - 1 && !v; i++) {
        const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
        if (pointSegDist(x, z, ax, az, bx, bz).d < r.width / 2 + 0.5) v = true;
      }
      if (v) break;
    }
    this.streetCache.set(key, v);
    return v;
  }

  private customMesh(mb: MeshBuilder, material: THREE.Material = MAT.standard): void {
    if (mb.isEmpty()) return;
    const m = mb.mesh(material);
    this.custom.push(m);
  }

  // ───────────────────────── 단계별 ─────────────────────────

  private reserveAreas(): void {
    const m = this.map;
    for (const c of m.compounds) this.reserveOBB(c.x, c.z, c.w / 2 + 1.5, c.d / 2 + 1.5, c.rot);
    for (const l of m.landmarks) {
      if (l.type === 'hwalteo') this.reserve(l.x - 8, l.z - 12, l.x + 55, l.z + 12);
      else this.reserveOBB(l.x, l.z, l.w / 2 + 2, l.d / 2 + 2, l.rot);
    }
    for (const j of m.jumak) this.reserveOBB(j.x, j.z, 8, 7, j.rot);
    for (const g of m.stallGrids) this.reserve(g.rect[0] - 1, g.rect[1] - 1, g.rect[2] + 1, g.rect[3] + 1);
    for (const p of m.props) this.reserve(p.x - 4, p.z - 4, p.x + 4, p.z + 4);
    for (const s of m.stonePiles) this.reserve(s[0] - 1.5, s[1] - 1.5, s[0] + 1.5, s[1] + 1.5);
    for (const p of m.pickups) this.reserve(p.x - 2, p.z - 2, p.x + 2, p.z + 2);
    const g = m.wall.gate;
    this.reserve(g.x - g.width / 2 - 6, g.z - 14, g.x + g.width / 2 + 6, g.z + 14);
  }

  private reserveOBB(x: number, z: number, hw: number, hd: number, rot: number): void {
    const c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot));
    const rx = c * hw + s * hd, rz = s * hw + c * hd;
    this.reserve(x - rx, z - rz, x + rx, z + rz);
  }

  private navBase(): void {
    const nav = this.nav;
    const t = this.terrain;
    const W = nav.W;
    for (let iz = 0; iz < W; iz++) {
      const z = nav.minZ + iz + 0.5;
      for (let ix = 0; ix < W; ix++) {
        const x = nav.minX + ix + 0.5;
        const i = iz * W + ix;
        if (z > this.map.wall.points[0][1] + 2.5) nav.flags[i] |= NF.OUTSIDE;
        if (t.inStreamChannel(x, z)) {
          nav.flags[i] |= NF.STREAM;
          let onBridge = false;
          for (const b of this.map.bridges) if (Math.abs(x - b.x) < b.width / 2 - 0.4 && Math.abs(z - b.z) <= b.length / 2) onBridge = true;
          if (!onBridge) nav.block[i] = 1;
        } else if (z > this.map.terrain.river.bankZ && t.heightAt(x, z) < t.riverWaterY - 0.6) {
          nav.block[i] = 1;
        }
        if (ix === 0 || iz === 0 || ix === W - 1 || iz === W - 1) nav.block[i] = 1;
      }
    }
    for (const r of this.map.roads) for (let i = 0; i < r.points.length - 1; i++) nav.costLine(r.points[i][0], r.points[i][1], r.points[i + 1][0], r.points[i + 1][1], r.width, 10, NF.ROAD);
    for (const a of this.map.alleys)
      for (let i = 0; i < a.points.length - 1; i++) nav.costLine(a.points[i][0], a.points[i][1], a.points[i + 1][0], a.points[i + 1][1], a.width, 10, a.flag === 'pimatgol' ? NF.PIMATGOL : 0);
    for (const b of this.map.blocks) if (b.style === 'field') nav.costLine(b.rect[0], (b.rect[1] + b.rect[3]) / 2, b.rect[2], (b.rect[1] + b.rect[3]) / 2, b.rect[3] - b.rect[1], 16);
    // 배회 지점: 도로를 따라
    for (const r of this.map.roads) {
      for (let i = 0; i < r.points.length - 1; i++) {
        const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        const px = -(bz - az) / len, pz = (bx - ax) / len;
        // 큰길은 더 촘촘히, 길 가운데 쪽에도 (오가는 사람으로 길이 차도록)
        const wide = r.width >= 18;
        const offs = wide ? [r.width / 2 - 1.5, r.width / 2 - 7, r.width * 0.12] : [r.width / 2 - 1.5];
        for (let d = 6; d < len; d += wide ? 6 : 14) {
          for (const side of [-1, 1]) {
            for (const o of offs) {
              const off = o * side;
              const x = ax + ((bx - ax) * d) / len + px * off, z = az + ((bz - az) * d) / len + pz * off;
              if (!t.inStreamChannel(x, z)) this.world.wanderPoints.push({ x, z });
            }
          }
        }
      }
    }
  }

  private buildStream(): void {
    const s = this.map.terrain.stream;
    const sz = s.z;
    const depth = s.depth;
    const half = this.terrain.def.size / 2;
    const inner = s.bankHalf - 1; // 석축 안쪽 면
    const wallT = 1.6;
    // 석축 (양쪽, 계단 자리 비움)
    for (const side of [-1, 1] as const) {
      const zc = sz + side * (inner + wallT / 2);
      const stairs = this.map.stairs.filter((st) => st.side === side).map((st) => st.x).sort((a, b) => a - b);
      let x = -half;
      const cuts = [...stairs.map((sx) => [sx - 1.7, sx + 1.7]), [half, half]];
      for (const [c0, c1] of cuts) {
        if (c0 > x + 0.5) this.embankment(x, c0, zc, side, depth + 0.3);
        x = c1;
      }
    }
    // 계단
    for (const st of this.map.stairs) this.buildStair(st.x, st.side, st.width);
    // 다리
    for (const b of this.map.bridges) this.buildBridge(b.x, b.z, b.length, b.width, b.deckY, b.style);
    // 수표
    const gaugeBridge = this.map.bridges.find((b) => b.gauge);
    if (gaugeBridge) {
      const gx = gaugeBridge.x - gaugeBridge.width / 2 - 2.2;
      this.place('prop_gauge_stone', gx, sz + 1.5, 0, {}, { y: -depth, homes: false });
    }
  }

  private embankment(x0: number, x1: number, zc: number, side: number, h: number): void {
    // 석축 면이 수로 쪽(+Z 로컬)을 향하도록: side -1(북쪽 둑) → 남쪽을 봄 → yaw 0
    const yaw = side < 0 ? 0 : Math.PI;
    const len = x1 - x0;
    const n = Math.max(1, Math.ceil(len / 24));
    for (let i = 0; i < n; i++) {
      const a = x0 + (len * i) / n, b = x0 + (len * (i + 1)) / n;
      this.place('wall_embankment', (a + b) / 2, zc, yaw, { length: b - a + 0.02, h, thickness: 1.6 }, { y: -this.map.terrain.stream.depth - 0.1, homes: false, nav: false });
    }
  }

  private buildStair(x: number, side: number, width: number): void {
    const s = this.map.terrain.stream;
    const topZ = s.z + side * s.bankHalf;
    const botZ = s.z + side * (s.bankHalf - 5);
    const depth = s.depth;
    const mb = new MeshBuilder({ seed: Math.floor(x) });
    const steps = 10;
    const stone = pal('granite', '#b3ada2');
    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      const z = topZ + (botZ - topZ) * (t + 0.05);
      const y = -depth * t;
      mb.boxUp(width, Math.max(0.2, y + depth), 0.55, T(x, -depth, z), { color: stone, noise: 0.06, shadeBottom: 0.3 });
    }
    // 옆벽
    for (const sx of [-1, 1]) mb.boxUp(0.4, depth + 0.4, Math.abs(botZ - topZ), T(x + sx * (width / 2 + 0.2), -depth, (topZ + botZ) / 2), { color: pal('stoneDark', '#77736b'), noise: 0.05 });
    this.customMesh(mb);
    // 경사로 충돌체
    const len = Math.hypot(Math.abs(botZ - topZ), depth);
    const ang = Math.atan2(depth, Math.abs(botZ - topZ));
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(side < 0 ? ang : -ang, 0, 0));
    this.physics.addBox({ x, y: -depth / 2 - 0.12, z: (topZ + botZ) / 2 }, { x: width / 2, y: 0.12, z: len / 2 }, q, G.STATIC, 'stair');
    this.world.stairs.push({ x, side, topZ, botZ });
    // 계단 위 지점은 통행 가능하게 유지 (둑 위)
  }

  private buildBridge(x: number, z: number, length: number, width: number, deckY: number, style: 'stone' | 'wood'): void {
    const mb = new MeshBuilder({ seed: Math.floor(x * 7) });
    const depth = this.map.terrain.stream.depth;
    const stone = pal('granite', '#b3ada2');
    const wood = pal('wood', '#6b4a2b');
    const deckT = style === 'stone' ? 0.55 : 0.3;
    mb.box(width, deckT, length, T(x, deckY - deckT / 2, z), { color: style === 'stone' ? stone : wood, noise: 0.08, shadeBottom: 0.25 });
    // 교각
    const pierRows = style === 'stone' ? [-0.3, 0, 0.3] : [-0.33, 0, 0.33];
    for (const pr of pierRows) {
      for (let k = -1; k <= 1; k++) {
        const px = x + (k * width) / 3;
        mb.boxUp(style === 'stone' ? 0.8 : 0.3, depth + deckY - deckT, style === 'stone' ? 0.8 : 0.3, T(px, -depth, z + pr * length), {
          color: style === 'stone' ? pal('stoneDark', '#77736b') : pal('woodDark', '#4a321d'),
          noise: 0.06,
          shadeBottom: 0.4,
        });
        if (style === 'stone') mb.box(width / 3, 0.35, 1.0, T(px, deckY - deckT - 0.17, z + pr * length), { color: stone, noise: 0.05 });
      }
    }
    // 난간
    for (const sx of [-1, 1]) {
      const rx = x + sx * (width / 2 - 0.15);
      if (style === 'stone') {
        mb.box(0.25, 0.12, length, T(rx, deckY + 0.75, z), { color: stone, noise: 0.04 });
        for (let i = 0; i <= Math.floor(length / 2); i++) mb.boxUp(0.28, 0.8, 0.28, T(rx, deckY, z - length / 2 + i * 2), { color: stone, noise: 0.05 });
      } else {
        mb.box(0.1, 0.1, length, T(rx, deckY + 0.8, z), { color: wood });
        for (let i = 0; i <= Math.floor(length / 2.5); i++) mb.boxUp(0.12, 0.85, 0.12, T(rx, deckY, z - length / 2 + i * 2.5), { color: wood });
      }
      this.physics.addBox({ x: rx, y: deckY + 0.45, z }, { x: 0.15, y: 0.45, z: length / 2 }, undefined, G.STATIC, 'rail');
    }
    this.customMesh(mb);
    this.physics.addBox({ x, y: deckY - deckT / 2, z }, { x: width / 2, y: deckT / 2, z: length / 2 + 0.3 }, undefined, G.STATIC, 'bridge');
    // 다리 끝 경사 (둑과 상판 높이 차를 메움)
    for (const sz of [-1, 1]) {
      const ez = z + sz * (length / 2 + 0.8);
      const gy = this.terrain.heightAt(x, ez);
      if (deckY - gy > 0.05) {
        const ang = Math.atan2(deckY - gy, 1.6);
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(sz < 0 ? -ang : ang, 0, 0));
        this.physics.addBox({ x, y: (deckY + gy) / 2 - 0.15, z: ez }, { x: width / 2, y: 0.15, z: 0.9 }, q, G.STATIC, 'ramp');
      }
    }
    this.world.bridges.push({ x0: x - width / 2, x1: x + width / 2, z0: z - length / 2 - 0.4, z1: z + length / 2 + 0.4, y: deckY });
  }

  private buildCityWall(): void {
    const w = this.map.wall;
    const g = w.gate;
    const [a, b] = w.points;
    const gx0 = g.x - g.width / 2, gx1 = g.x + g.width / 2;
    const segs: [number, number][] = [[a[0], gx0], [gx1, b[0]]];
    for (const [x0, x1] of segs) {
      let x = x0;
      while (x < x1 - 0.5) {
        const slope = Math.abs(this.terrain.heightAt(x + 10, a[1]) - this.terrain.heightAt(x, a[1]));
        const segLen = Math.min(x1 - x, slope > 1 ? 10 : 25);
        const mx = x + segLen / 2;
        let y = Infinity;
        for (let s = 0; s <= 4; s++) y = Math.min(y, this.terrain.heightAt(x + (segLen * s) / 4, a[1] - w.thickness / 2), this.terrain.heightAt(x + (segLen * s) / 4, a[1] + w.thickness / 2));
        this.place('wall_fortress', mx, a[1], 0, { length: segLen + 0.05, h: w.height + 0.6, thickness: w.thickness }, { y: y - 0.6, homes: false });
        x += segLen;
      }
    }
    // 숭례문
    const gy = this.footY(g.x, g.z, g.width, g.depth, 0);
    const obj = this.assets.create('bldg_sungnyemun', { w: g.width, d: g.depth, archWidth: g.archWidth, archHeight: g.archHeight, baseHeight: g.baseHeight, plaque: '숭례문', plaqueVertical: true, open: true });
    obj.position.set(g.x, gy - 0.3, g.z);
    const ud = obj.userData as AssetUserData;
    this.addColliders(ud, obj.position, 0, true);
    // 성문짝은 움직이므로 병합하지 않고 동적 루트에 둔다
    this.world.gateLeaves = ud.gateLeaves ?? [];
    const leaves = this.world.gateLeaves;
    for (const l of leaves) l.removeFromParent();
    this.batcher.add(obj);
    this.placements.push({ assetId: 'bldg_sungnyemun', x: g.x, y: gy - 0.3, z: g.z, yaw: 0, params: { w: g.width, d: g.depth } });
    const leafRoot = new THREE.Group();
    leafRoot.position.copy(obj.position);
    for (const l of leaves) leafRoot.add(l);
    this.world.dynamicRoot.add(leafRoot);
    // 아치 통로를 막는 성문 충돌체 (닫힐 때만)
    const gc = this.physics.addBox({ x: g.x, y: gy + g.archHeight / 2, z: g.z }, { x: g.archWidth / 2, y: g.archHeight / 2, z: 0.4 }, undefined, G.GATE, 'gate');
    this.physics.setSolid(gc, false);
    this.world.gateCollider = gc;
    // 성문 내비: 통로는 열어둠 (닫히면 AI 가 막힘 처리)
  }

  private buildRows(): void {
    for (const row of this.map.rows) {
      const road = this.map.roads.find((r) => r.id === row.road);
      if (!road) continue;
      const roadZ = road.points[0][1];
      const zc = roadZ + row.side * (road.width / 2 + row.setback + row.depth / 2);
      const yaw = row.side < 0 ? 0 : Math.PI;
      const gaps = [...row.gaps].sort((a, b) => a[0] - b[0]);
      const free: [number, number][] = [];
      let x = row.from;
      for (const [g0, g1] of gaps) {
        if (g0 > x) free.push([x, g0]);
        x = Math.max(x, g1);
      }
      if (x < row.to) free.push([x, row.to]);
      for (const [a, b] of free) {
        const len = b - a;
        if (len < 5) continue;
        const n = Math.max(1, Math.round(len / row.segment));
        const seg = len / n;
        for (let i = 0; i < n; i++) {
          const cx = a + seg * (i + 0.5);
          const rect: RectT = [cx - seg / 2, zc - row.depth / 2, cx + seg / 2, zc + row.depth / 2];
          if (!this.isFree(rect, 0)) continue;
          this.place('bldg_haengnang', cx, zc, yaw, { w: seg - 0.35, d: row.depth, seed: Math.floor(cx * 13) });
          this.reserve(...rect);
        }
      }
    }
  }

  private toWorld(lx: number, lz: number, c: { x: number; z: number; rot: number }): [number, number] {
    return localToWorld(lx, lz, c.x, c.z, c.rot);
  }

  /** 로컬 좌표 사각 담장 (정면 +Z 에 문 간격) */
  private compoundWalls(c: { x: number; z: number; w: number; d: number; rot: number }, assetId: string, h: number, gateHalf: number, gateLx = 0): void {
    const hw = c.w / 2, hd = c.d / 2;
    const L = (lx: number, lz: number) => this.toWorld(lx, lz, c);
    const line = (a: [number, number], b: [number, number]) => this.wallLine(assetId, a[0], a[1], b[0], b[1], h, undefined, 14);
    line(L(-hw, -hd), L(hw, -hd));
    line(L(-hw, -hd), L(-hw, hd));
    line(L(hw, -hd), L(hw, hd));
    line(L(-hw, hd), L(gateLx - gateHalf, hd));
    line(L(gateLx + gateHalf, hd), L(hw, hd));
  }

  private buildCompounds(): void {
    let n = 0;
    for (const c of this.map.compounds) {
      const rng = new Rng(1000 + n++);
      const hw = c.w / 2, hd = c.d / 2;
      if (c.type === 'yangban') {
        // 솟을대문 + 사랑채(앞마당) + 안담 + 안채(뒤)
        this.compoundWalls(c, 'wall_stone', 2.3, 4.6);
        const [dx, dz] = this.toWorld(0, hd - 2.0, c);
        const gateUd = this.place('bldg_daemun', dx, dz, c.rot, { w: 9.2, d: 4, seed: rng.int(0, 999) }, { homes: false });
        const gateDoor = gateUd.doors?.[0];
        const gatePos = gateDoor ? this.toWorld(gateDoor.x, hd - 2.0 + gateDoor.z, c) : this.toWorld(0, hd + 1, c);
        const [sx, sz] = this.toWorld(-hw * 0.25, hd - 11, c);
        this.place('bldg_giwa', sx, sz, c.rot, { w: Math.min(12, c.w - 10), d: 6.5, seed: rng.int(0, 999) });
        // 안담 (중문 간격)
        const L = (lx: number, lz: number) => this.toWorld(lx, lz, c);
        const innerZ = -1.5;
        const a = L(-hw, innerZ), b = L(hw * 0.35 - 1, innerZ), e = L(hw * 0.35 + 1, innerZ), f = L(hw, innerZ);
        this.wallLine('wall_mud', a[0], a[1], b[0], b[1], 2.0);
        this.wallLine('wall_mud', e[0], e[1], f[0], f[1], 2.0);
        const anchaeD = 8;
        const anchaeLz = -hd + anchaeD / 2 + 3.5;
        const [ax, az] = this.toWorld(0, anchaeLz, c);
        const aud = this.place('bldg_giwa', ax, az, c.rot, { w: Math.min(15, c.w - 8), d: anchaeD, seed: rng.int(0, 999) }, { homes: false });
        const hideDoors = (aud.doors ?? []).map((d) => {
          const [wx, wz] = this.toWorld(d.x, anchaeLz + d.z, c);
          return { x: wx, z: wz, yaw: c.rot + d.yaw };
        });
        if (hideDoors.length === 0) {
          const [wx, wz] = this.toWorld(0, anchaeLz + anchaeD / 2 + 0.8, c);
          hideDoors.push({ x: wx, z: wz, yaw: c.rot });
        }
        const [jx, jz] = this.toWorld(hw - 3.5, -hd + 2.5, c);
        this.addInstance('prop_jangdok', jx, jz, c.rot, { destructible: { hp: 20, material: 'ceramic', color: 0x5a3a22, market: false } });
        const [tx, tz] = this.toWorld(-hw + 3, innerZ + 4, c);
        this.addInstance('tree_pine', tx, tz, rng.range(0, 6.28), { scale: 0.8 });
        const [cx, cz] = this.toWorld(0, (-hd + innerZ) / 2, c);
        const zone: HideZone = {
          id: c.id, type: 'anchae', name: `${c.name ?? '양반가'} 안채`,
          cx, cz, hw: hw - 0.8, hd: (hd + innerZ) / 2 - 0.4, rot: c.rot,
          doors: hideDoors, gate: { x: gatePos[0], z: gatePos[1] },
        };
        this.world.zones.hide.push(zone);
        this.nav.setFlagOBB(cx, cz, zone.hw, zone.hd, c.rot, NF.ANCHAE);
        for (const d of hideDoors) this.world.addInteractable({ kind: 'hide', x: d.x, y: this.terrain.heightAt(d.x, d.z), z: d.z, radius: 1.6, label: '안채 방으로 숨기', enabled: true, ref: c.id });
      } else {
        // 기방: 담 + 대문 초롱 + 본채
        this.compoundWalls(c, 'wall_stone', 2.2, 1.8);
        const [bx, bz] = this.toWorld(0, -hd + 9.5, c);
        const bud = this.place('bldg_gibang', bx, bz, c.rot, { w: Math.min(18, c.w - 8), d: 10, seed: rng.int(0, 999) }, { homes: false });
        for (const s of [-1, 1]) {
          const [lx, lz] = this.toWorld(s * 2.6, hd + 0.6, c);
          this.place('prop_lantern', lx, lz, c.rot, {}, { homes: false, nav: false });
        }
        const [px, pz] = this.toWorld(hw - 5, hd - 6, c);
        this.place('prop_pyeongsang', px, pz, c.rot + 0.2, {}, { homes: false });
        const doors = (bud.doors ?? []).map((d) => {
          const [wx, wz] = this.toWorld(d.x, -hd + 9.5 + d.z, c);
          return { x: wx, z: wz, yaw: c.rot + d.yaw };
        });
        if (doors.length === 0) {
          const [wx, wz] = this.toWorld(0, -hd + 15, c);
          doors.push({ x: wx, z: wz, yaw: c.rot });
        }
        const gate = this.toWorld(0, hd + 1.2, c);
        const zone: HideZone = { id: c.id, type: 'gibang', name: c.name ?? '기방', cx: c.x, cz: c.z, hw: hw - 0.8, hd: hd - 0.8, rot: c.rot, doors, gate: { x: gate[0], z: gate[1] } };
        this.world.zones.hide.push(zone);
        this.nav.setFlagOBB(c.x, c.z, zone.hw, zone.hd, c.rot, NF.GIBANG);
        for (const d of doors) this.world.addInteractable({ kind: 'hide', x: d.x, y: this.terrain.heightAt(d.x, d.z), z: d.z, radius: 1.6, label: '기방 안채로 숨기', enabled: true, ref: c.id });
      }
    }
  }

  private buildLandmarks(): void {
    for (const l of this.map.landmarks) {
      const c = { x: l.x, z: l.z, w: l.w, d: l.d, rot: l.rot };
      const hw = l.w / 2, hd = l.d / 2;
      switch (l.type) {
        case 'jonggak': {
          const y = this.footY(l.x, l.z, l.w, l.d, l.rot);
          this.place('bldg_jonggak', l.x, l.z, l.rot, { w: l.w, d: l.d }, { y, homes: false });
          this.world.bellPos.set(l.x, y + 3.5, l.z);
          break;
        }
        case 'podocheong': {
          this.compoundWalls(c, 'wall_gwana', 2.7, 6.2);
          const [sx, sz] = this.toWorld(0, hd - 2, c);
          this.place('bldg_samun', sx, sz, l.rot, { w: 12, d: 4, plaque: '좌포도청' }, { homes: false });
          const [gx, gz] = this.toWorld(0, -hd + 11, c);
          this.place('bldg_gwana', gx, gz, l.rot, { w: 20, d: 10 }, { homes: false, interior: true });
          const [ox, oz] = this.toWorld(hw - 10, -hd + 8, c);
          this.place('bldg_oksa', ox, oz, l.rot, { w: 11, d: 6 }, { homes: false });
          this.world.oksa = { x: ox, z: oz, rot: l.rot, y: this.world.surfaceY(ox, oz, 30) };
          for (const s of [-1, 1]) {
            const [bx, bz] = this.toWorld(s * (hw - 6), 4, c);
            this.place('bldg_giwa', bx, bz, l.rot - s * (Math.PI / 2), { w: 14, d: 6, seed: 77 + s }, { homes: false, interior: true });
          }
          // 병기 걸이 (실제 줍기 지점은 pickups)
          const pk = this.map.pickups.filter((p) => p.crime === 'gwana_theft');
          if (pk.length) {
            const mx = pk.reduce((s, p) => s + p.x, 0) / pk.length;
            const mz = pk.reduce((s, p) => s + p.z, 0) / pk.length;
            this.place('prop_weapon_rack', mx, mz - 1.0, l.rot, {}, { homes: false });
          }
          const [hx, hz] = this.toWorld(8, -3, c);
          this.place('prop_hyeongteul', hx, hz, l.rot + 0.3, {}, { homes: false });
          for (const s of [-1, 1]) {
            const [lx, lz] = this.toWorld(s * 7.2, hd + 0.4, c);
            this.place('prop_lantern', lx, lz, l.rot, {}, { homes: false, nav: false });
          }
          this.world.zones.gwana.push({ id: l.id, cx: l.x, cz: l.z, hw: hw - 1, hd: hd - 1, rot: l.rot });
          this.nav.setFlagOBB(l.x, l.z, hw - 1, hd - 1, l.rot, NF.GWANA);
          break;
        }
        case 'hyeminseo': {
          this.compoundWalls(c, 'wall_stone', 2.2, 3.0);
          const [mx, mz] = this.toWorld(0, -hd + 9, c);
          const ud = this.place('bldg_giwa', mx, mz, l.rot, { w: 16, d: 8, plaque: '혜민서', seed: 5 }, { homes: false });
          const door = ud.doors?.[0];
          const [ix, iz] = door ? this.toWorld(door.x, -hd + 9 + door.z, c) : this.toWorld(0, -hd + 14, c);
          this.world.addInteractable({ kind: 'hyeminseo', x: ix, y: this.terrain.heightAt(ix, iz), z: iz, radius: 1.8, label: '혜민서 의원에게 치료 받기', enabled: true });
          for (let i = 0; i < 6; i++) {
            const [jx, jz] = this.toWorld(-hw + 3 + i * 1.1, hd - 4, c);
            this.addInstance('prop_jar', jx, jz, i, { destructible: { hp: 8, material: 'ceramic', color: 0x6a4a30, market: false } });
          }
          break;
        }
        case 'hwalteo': {
          this.place('bldg_pavilion', l.x, l.z, l.rot, { w: l.w, d: l.d }, { homes: false });
          // 과녁: 정자 정면(로컬 +Z) 방향 45m
          for (const off of [-4, 0, 4]) {
            const [tx, tz] = localToWorld(off, 45, l.x, l.z, l.rot);
            this.place('prop_target', tx, tz, l.rot + Math.PI, {}, { homes: false });
          }
          break;
        }
        case 'geomgye_hut':
          // 검계 산채는 buildDens 에서 목책을 둘러 따로 지음
          break;
      }
    }
  }

  // ───────────────────────── 대궐·종묘·관아 ─────────────────────────

  /** 관청 한 곳: 담장·삼문·정청(현판)·곁채, 문지기 사령 */
  private office(x: number, z: number, name: string, w = 62, d = 52, rot = 0): void {
    const c = { x, z, w, d, rot };
    const hw = w / 2, hd = d / 2;
    this.compoundWalls(c, 'wall_stone', 2.6, 4.2);
    const [gx, gz] = this.toWorld(0, hd - 2, c);
    this.place('bldg_samun', gx, gz, rot, { w: 11, d: 4, plaque: name }, { homes: false });
    const [hx, hz] = this.toWorld(0, -hd + 12, c);
    this.place('bldg_gwana', hx, hz, rot, { w: Math.min(22, w - 16), d: 10, plaque: name, seed: Math.floor(x + z) });
    const [sx, sz] = this.toWorld(-hw + 8, 2, c);
    this.place('bldg_giwa', sx, sz, rot + Math.PI / 2, { w: 14, d: 6.5, seed: Math.floor(x * 2) }, { homes: false });
    const [ex, ez] = this.toWorld(hw - 8, 2, c);
    this.place('bldg_warehouse', ex, ez, rot - Math.PI / 2, { w: 12, d: 6.5, seed: Math.floor(z * 2) }, { homes: false });
    for (const s of [-1, 1]) {
      const [lx, lz] = this.toWorld(s * 7.5, hd + 0.6, c);
      this.place('prop_lantern', lx, lz, rot, {}, { homes: false, nav: false });
      const [px, pz] = this.toWorld(s * 3.2, hd + 1.4, c);
      this.map.patrols.guards.push({ type: 'saryeong', pos: [px, pz], yaw: rot });
    }
    this.world.zones.gwana.push({ id: name, cx: x, cz: z, hw: hw - 1, hd: hd - 1, rot });
    this.nav.setFlagOBB(x, z, hw - 1, hd - 1, rot, NF.GWANA);
    this.reserve(x - hw - 1, z - hd - 1, x + hw + 1, z + hd + 4);
  }

  private buildPalace(): void {
    const S = HY_SCALE;
    const rng = new Rng(1791);
    const t = this.terrain;
    // ── 창덕궁 (정조 때 임금이 머물던 법궁) ──
    const P = { x: 265 * S, z: -444.5 * S, w: 222 * S - 6, d: 101 * S - 6, rot: 0 };
    const hw = P.w / 2, hd = P.d / 2;
    const gateLx = 190 * S - P.x;
    this.compoundWalls(P, 'wall_stone', 4.4, 10, gateLx);
    const L = (lx: number, lz: number) => this.toWorld(lx, lz, P);
    {
      const [x, z] = L(gateLx, hd);
      this.place('bldg_eupseong_gate', x, z, 0, { w: 22, d: 9, baseHeight: 4.6, archWidth: 5, archHeight: 4.2, name: '돈화문', hanja: '돈화문' }, { homes: false });
      // 격쟁: 대궐 문 앞에서 징을 쳐 억울함을 아룀 (정조 때 크게 늘었다)
      const [ix, iz] = L(gateLx + 9, hd + 6);
      this.world.addInteractable({ kind: 'gyeokjaeng', x: ix, y: t.heightAt(ix, iz), z: iz, radius: 2.0, label: '격쟁 — 징을 쳐 억울함을 아뢴다', enabled: true });
      this.place('prop_drum', ix, iz - 0.8, 0, {}, { homes: false });
      for (const s of [-1, 1]) {
        const [gx, gz] = L(gateLx + s * 4, hd + 6);
        this.map.patrols.guards.push({ type: 'sumungun', pos: [gx, gz], yaw: 0 });
      }
    }
    // 박석 마당과 품계석, 길
    const mb = new MeshBuilder({ seed: 1791 });
    const courtC = { lx: -40, lz: -2 };
    let slabs = 0;
    const slab = (lx: number, lz: number, w: number, d: number, col = '#c9c3b5') => {
      const [x, z] = L(lx, lz);
      // 땅의 기울기를 그대로 따라 깔아 발이 묻히거나 뜨지 않게 함 (겹치는 자리는 나중 것이 위)
      const lift = 0.075 + slabs++ * 0.008;
      const cuts = (lo: number, hi: number): number[] => {
        const h = t.cell / 2;
        const out = [lo];
        for (let v = Math.ceil(lo / h + 0.05) * h; v < hi - h * 0.05; v += h) out.push(v);
        out.push(hi);
        return out;
      };
      const xs = cuts(x - w / 2, x + w / 2), zs = cuts(z - d / 2, z + d / 2);
      const v: number[] = [];
      const pt = (i: number, j: number): void => { v.push(xs[i], t.heightAt(xs[i], zs[j]) + lift, zs[j]); };
      for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < zs.length; j++) {
        pt(i, j); pt(i, j + 1); pt(i + 1, j + 1);
        pt(i, j); pt(i + 1, j + 1); pt(i + 1, j);
      }
      mb.tris(v, T(), { color: col, noise: 0, surf: 'paving' });
      t.noGrass.push([x, z, w / 2 + 0.3, d / 2 + 0.3]);
    };
    slab(gateLx, hd - 14, 8, 28);
    slab((gateLx + courtC.lx) / 2, 58, courtC.lx - gateLx + 8, 8);
    slab(courtC.lx, courtC.lz, 62, 80);
    slab(courtC.lx, 50, 7, 20);
    for (let lz = -8; lz <= 34; lz += 4.2) {
      for (const s of [-1, 1]) {
        const [x, z] = L(courtC.lx + s * 5, lz);
        mb.box(0.5, 0.7, 0.35, T(x, t.heightAt(x, z) + 0.35, z), { color: '#a8a296', noise: 0.08 });
      }
    }
    // 금천교 (금천 물길 위 돌다리)
    {
      const [x, z] = L(gateLx, hd - 20);
      const y = t.heightAt(x, z);
      mb.box(26, 0.3, 4, T(x, y - 0.3, z), { color: '#4e6f80', noise: 0.08 });
      mb.box(6, 0.5, 4.6, T(x, y + 0.2, z), { color: '#b5afa2', noise: 0.06 });
      for (const s of [-1, 1]) mb.box(0.3, 0.7, 4.6, T(x + s * 2.9, y + 0.8, z), { color: '#a29c90', noise: 0.06 });
    }
    // 부용지 (후원의 네모난 연못)
    {
      const [x, z] = L(128, 30);
      const y = t.heightAt(x, z);
      mb.box(24, 0.5, 18, T(x, y - 0.2, z), { color: '#a49e92', noise: 0.06 });
      mb.box(22, 0.4, 16, T(x, y - 0.05, z), { color: '#3f6a7a', noise: 0.05 });
      mb.box(5, 0.6, 5, T(x, y + 0.1, z), { color: '#6e8f4a', noise: 0.1 });
      this.nav.markOBB(x, z, 11, 8, 0, 0.3, 1);
    }
    this.customMesh(mb);
    // 진선문·인정문 (안쪽 문) 과 조정 담장
    {
      const [x, z] = L(gateLx, hd - 34);
      this.place('bldg_daemun', x, z, 0, { w: 12, d: 5, plaque: '진선문' }, { homes: false });
      const C = { x: L(courtC.lx, courtC.lz)[0], z: L(courtC.lx, courtC.lz)[1], w: 66, d: 84, rot: 0 };
      this.compoundWalls(C, 'wall_gwana', 3.0, 7);
      const [ix, iz] = L(courtC.lx, courtC.lz + 40);
      this.place('bldg_daemun', ix, iz, 0, { w: 14, d: 5, plaque: '인정문' }, { homes: false });
      for (const s of [-1, 1]) {
        const [gx, gz] = L(courtC.lx + s * 5, courtC.lz + 44);
        this.map.patrols.guards.push({ type: 'pogyo_elite', pos: [gx, gz], yaw: 0 });
        const [jx, jz] = L(gateLx + s * 4.5, hd - 30);
        this.map.patrols.guards.push({ type: 'sumungun', pos: [jx, jz], yaw: 0 });
      }
    }
    // 인정전 (정전), 선정전, 희정당, 대조전, 궐내각사, 주합루
    {
      const [x, z] = L(courtC.lx, courtC.lz - 25);
      this.place('bldg_palace_hall', x, z, 0, { w: 30, d: 15, plaque: '인정전' }, { homes: false });
    }
    const hall = (id: string, lx: number, lz: number, params: AssetParams, guard?: string) => {
      const [x, z] = L(lx, lz);
      this.place(id, x, z, 0, params, { homes: false });
      if (guard) {
        const [gx, gz] = L(lx + 4, lz + (params.d as number ?? 9) / 2 + 3);
        this.map.patrols.guards.push({ type: guard, pos: [gx, gz], yaw: 0 });
      }
    };
    hall('bldg_gwana', 30, -38, { w: 18, d: 9, plaque: '선정전' }, 'pogyo_elite');
    hall('bldg_gamyeong', 82, -32, { w: 22, d: 11, plaque: '희정당' }, 'pogyo_elite');
    hall('bldg_giwa', 120, -52, { w: 16, d: 7.5, plaque: '대조전' });
    hall('bldg_gwana', -128, -36, { w: 18, d: 9, plaque: '홍문관' });
    hall('bldg_gwana', -128, -2, { w: 18, d: 9, plaque: '내의원' });
    hall('bldg_pavilion', 128, 8, { w: 10, d: 7, plaque: '주합루' });
    hall('bldg_warehouse', 40, 30, { w: 16, d: 8 });
    hall('bldg_giwa', 80, 34, { w: 14, d: 7 });
    // 후원 나무
    for (let i = 0; i < 46; i++) {
      const lx = rng.range(-hw + 6, hw - 6), lz = rng.range(-hd + 5, hd - 5);
      if (Math.abs(lx - courtC.lx) < 38 && Math.abs(lz - courtC.lz) < 48) continue;
      if (Math.abs(lx - gateLx) < 8) continue;
      const [x, z] = L(lx, lz);
      if (!this.nav.walkable(x, z)) continue;
      this.addInstance(rng.chance(0.6) ? 'tree_pine' : 'tree_zelkova', x, z, rng.range(0, 6.28), { scale: rng.range(0.9, 1.3) });
      this.nav.markOBB(x, z, 0.6, 0.6, 0, 0.2, 1);
    }
    // 금군 순찰 (담장 안) — 난입하면 여기서 금군이 쏟아져 나옴
    for (const [lx, lz] of [[-60, 40], [60, 0], [100, 50], [-140, 30]] as const) {
      const [x, z] = L(lx, lz);
      this.map.spawns.lawStations.push([x, z]);
      this.map.patrols.guards.push({ type: rng.chance(0.5) ? 'sasu' : 'pogyo_elite', pos: [x, z], yaw: rng.range(0, 6.28) });
    }
    const [pgx, pgz] = L(gateLx, hd);
    this.world.zones.palace.push({ id: 'changdeok', cx: P.x, cz: P.z, hw: hw - 1.5, hd: hd - 1.5, rot: 0, gateX: pgx, gateZ: pgz });
    this.reserve(P.x - hw - 2, P.z - hd - 2, P.x + hw + 2, P.z + hd + 12);

    // ── 종묘 (역대 임금의 신주를 모신 사당) ──
    {
      const J = { x: 281 * S, z: -364 * S, w: 118, d: 62, rot: Math.PI };
      this.compoundWalls(J, 'wall_stone', 3.2, 4.5);
      const [gx, gz] = this.toWorld(0, J.d / 2 - 2, J);
      this.place('bldg_samun', gx, gz, J.rot, { w: 11, d: 4, plaque: '종묘' }, { homes: false });
      const [hx, hz] = this.toWorld(0, -6, J);
      this.place('bldg_shrine_hall', hx, hz, J.rot + Math.PI, { w: 76, d: 11, plaque: '정전' }, { homes: false });
      for (let i = 0; i < 16; i++) {
        const lx = rng.range(-J.w / 2 + 3, J.w / 2 - 3), lz = J.d / 2 - rng.range(3, 9);
        if (Math.abs(lx) < 8) continue;
        const [x, z] = this.toWorld(lx, lz, J);
        if (this.nav.walkable(x, z)) this.addInstance('tree_pine', x, z, rng.range(0, 6.28), { scale: 1.1 });
      }
      for (const s of [-1, 1]) {
        const [px, pz] = this.toWorld(s * 3.2, J.d / 2 + 1.4, J);
        this.map.patrols.guards.push({ type: 'sumungun', pos: [px, pz], yaw: Math.PI });
      }
      this.world.zones.gwana.push({ id: '종묘', cx: J.x, cz: J.z, hw: J.w / 2 - 1, hd: J.d / 2 - 1, rot: J.rot });
      this.reserve(J.x - J.w / 2 - 1, J.z - J.d / 2 - 4, J.x + J.w / 2 + 1, J.z + J.d / 2 + 1);
    }

    // ── 궐 앞 관아: 비변사는 돈화문 앞, 의정부·육조 계열은 서쪽 ──
    const oz = -621;
    this.office(100, oz, '비변사');
    this.office(180, oz, '의금부', 58);
    this.office(-250, oz, '의정부');
    this.office(-160, oz, '한성부');
    this.office(-70, oz, '형조');
    this.office(20, oz, '사헌부');
  }

  // ───────────────────────── 세력 소굴 ─────────────────────────

  /** 로컬 좌표 사각 목책 (정면 +Z 가운데 문) */
  private palisadeRing(c: { x: number; z: number; w: number; d: number; rot: number }, h = 2.7, gateHalf = 2.6): void {
    const hw = c.w / 2, hd = c.d / 2;
    const run = (ax: number, az: number, bx: number, bz: number): void => {
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.5) return;
      const n = Math.max(1, Math.ceil(len / 6));
      const ux = (bx - ax) / len, uz = (bz - az) / len;
      const yaw = c.rot + Math.atan2(-uz, ux);
      const L = len / n;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const [wx, wz] = this.toWorld(ax + (bx - ax) * t, az + (bz - az) * t, c);
        const y = this.terrain.heightAt(wx, wz) - 0.1;
        this.place('prop_palisade', wx, wz, yaw, { length: L + 0.15, h }, { collide: false, homes: false, y });
        this.physics.addBoxLocal(new THREE.Vector3(wx, y, wz), yaw, [0, h / 2, 0], [L / 2, h / 2, 0.25], undefined, G.STATIC, 'wall');
        this.nav.markOBB(wx, wz, L / 2, 0.3, yaw, 0.2, 1);
      }
    };
    run(-hw, -hd, hw, -hd);
    run(-hw, -hd, -hw, hd);
    run(hw, -hd, hw, hd);
    run(-hw, hd, -gateHalf, hd);
    run(gateHalf, hd, hw, hd);
  }

  /** 세력마다 결이 다른 소굴 */
  private buildDens(): void {
    const S = HY_SCALE;
    const rng = new Rng(9090);
    const at = (c: { x: number; z: number; rot: number }, lx: number, lz: number) => this.toWorld(lx, lz, c);
    const put = (c: { x: number; z: number; rot: number }, id: string, lx: number, lz: number, yaw: number, params: AssetParams = {}, opts: { collide?: boolean } = {}) => {
      const [x, z] = at(c, lx, lz);
      if (!this.nav.walkable(x, z) && id.startsWith('prop_')) return;
      this.place(id, x, z, c.rot + yaw, params, { homes: false, ...opts });
    };
    const inst = (c: { x: number; z: number; rot: number }, id: string, lx: number, lz: number, yaw: number, e: Partial<InstanceEntry> = {}) => {
      const [x, z] = at(c, lx, lz);
      this.addInstance(id, x, z, c.rot + yaw, e);
    };
    const sacks = { destructible: { hp: 14, material: 'straw' as const, color: 0xc2a160, market: false } };
    const jars = { destructible: { hp: 10, material: 'ceramic' as const, color: 0x6b5040, market: false } };

    // 1) 검계 — 남산 대숲 속 목책 산채: 칼 수련 마당, 망루, 숨은 움막
    {
      const c = { x: 384 * S, z: 205 * S, w: 30, d: 34, rot: Math.PI };
      this.palisadeRing(c, 2.8, 2.8);
      put(c, 'bldg_sanchae', 6, -9, 0, { w: 12, d: 7, seed: 41 });
      put(c, 'bldg_shed', -8, -13, 0, { w: 5, d: 3.6 });
      put(c, 'bldg_watch_hut', 11.5, -14, Math.PI / 4, {});
      for (const z of [-1, 3, 7]) put(c, 'prop_target', -11, z, Math.PI / 2);
      put(c, 'prop_weapon_rack', -4, -3, 0);
      put(c, 'prop_weapon_rack', -1, -3, 0);
      inst(c, 'prop_woodpile', 3, 3, 0.3);
      for (const [x, z] of [[0, 6], [7, 0], [-12, 13], [12, 13]] as const) put(c, 'prop_torch_stand', x, z, 0);
      put(c, 'prop_tent', 10, 7, 0.2);
      put(c, 'prop_turf_banner', -6, 13.5, 0, { color: '#2b2d3a', text: '검' });
      inst(c, 'prop_rice_sacks', 12.5, 1, 1.2, sacks);
      inst(c, 'prop_cargo_sack', -12.5, -8, 0.5, sacks);
      for (const x of [-4.5, 4.5]) put(c, 'prop_jangseung', x, 19.5, 0);
      // 바깥 둘레를 대숲으로 가림 (문 앞은 비움)
      const hw = c.w / 2 + 3, hd = c.d / 2 + 3;
      for (let a = 0; a < Math.PI * 2; a += 0.16) {
        const lx = Math.max(-hw, Math.min(hw, Math.sin(a) * hw * 1.5)), lz = Math.max(-hd, Math.min(hd, Math.cos(a) * hd * 1.5));
        if (lz > hd - 1 && Math.abs(lx) < 7) continue;
        const [x, z] = at(c, lx + rng.range(-1, 1), lz + rng.range(-1, 1));
        if (!this.nav.walkable(x, z)) continue;
        this.addInstance('tree_bamboo', x, z, rng.range(0, 6.28), { scale: rng.range(0.9, 1.3) });
        this.nav.markOBB(x, z, 0.4, 0.4, 0, 0.1, 1);
      }
      this.reserve(c.x - 20, c.z - 22, c.x + 20, c.z + 22);
    }

    // 2) 검계 투전방 — 수표교 곁 노름 마당
    {
      const c = { x: 230 * S, z: -162 * S, rot: 0 };
      const [x, z] = at(c, 0, 0);
      if (this.isFree([x - 6, z - 5, x + 6, z + 5], 0) && this.nav.walkable(x, z)) {
        put(c, 'bldg_shed', 0, -2.5, 0, { w: 6, d: 3.5 });
        put(c, 'prop_tujeon_mat', -2, 2.2, 0.2, {}, { collide: false });
        put(c, 'prop_tujeon_mat', 2.4, 2.0, -0.3, {}, { collide: false });
        for (const lx of [-4.5, 4.5]) put(c, 'prop_lantern', lx, 1, 0);
        this.reserve(x - 6, z - 5, x + 6, z + 5);
      }
    }

    // 3) 별감 패거리 — 다방골 기방 사이 풍류 마당: 누정·북·장구·투전판·붉은 등
    {
      const c = { x: 30 * S, z: -96 * S, rot: 0 };
      const [x, z] = at(c, 0, 0);
      const free = (lx: number, lz: number, r: number) => {
        const [wx, wz] = at(c, lx, lz);
        return this.isFree([wx - r, wz - r, wx + r, wz + r], 0) && this.nav.walkable(wx, wz);
      };
      if (free(0, -4, 4)) put(c, 'bldg_pavilion', 0, -4, 0, { w: 7, d: 5 });
      if (free(-6, 2, 1.2)) put(c, 'prop_drum', -6, 2, 0.4);
      if (free(-4, 3.5, 1)) put(c, 'prop_janggu', -4, 3.5, 0.2);
      if (free(5, 2.5, 1.5)) put(c, 'prop_tujeon_mat', 5, 2.5, -0.2, {}, { collide: false });
      if (free(9, 1, 1.5)) put(c, 'prop_yut_mat', 9, 1, 0.3, {}, { collide: false });
      if (free(-9, -2, 1)) put(c, 'prop_turf_banner', -9, -2, 0, { color: '#b8322a', text: '별' });
      for (let lx = -12; lx <= 12; lx += 4) if (free(lx, 6, 0.6)) put(c, 'prop_lantern', lx, 6, 0);
      this.reserve(x - 13, z - 9, x + 13, z + 7);
    }

    // 4) 마포패 — 강가 객주 곳간 마당: 흙담, 곳간 두 채, 쌀섬·소금독·수레
    {
      const c = { x: -350 * S, z: 393 * S, w: 34, d: 24, rot: 0 };
      const ok = this.isFree([c.x - 17, c.z - 12, c.x + 17, c.z + 12], 0.5);
      if (ok) {
        this.compoundWalls(c, 'wall_mud', 2.2, 3.2);
        put(c, 'bldg_warehouse', -8, -7, 0, { w: 12, d: 7.5, seed: 61 });
        put(c, 'bldg_warehouse', 9, -7, 0, { w: 10, d: 7.5, seed: 62 });
        for (let i = 0; i < 4; i++) inst(c, 'prop_rice_sacks', -14 + i * 2.3, 3, rng.range(0, 3), sacks);
        for (let i = 0; i < 3; i++) inst(c, 'prop_salt_jars', 10 + i * 2.2, 2.5, rng.range(0, 3), jars);
        inst(c, 'prop_cargo_sack', 4, 4.5, 0.4, sacks);
        put(c, 'prop_cart', 13, 8, 0.3);
        put(c, 'prop_weapon_rack', -14.5, 8, Math.PI / 2);
        put(c, 'prop_turf_banner', 5, 10, 0, { color: '#2f6d7a', text: '강' });
        put(c, 'prop_ferry_post', -5, 10.5, 0);
        this.reserve(c.x - 17, c.z - 12, c.x + 17, c.z + 12);
      }
    }

    // 5) 보부상 접장패 — 칠패 접장 도가(임방): 기와 도가, 짐 마당, 물미장 시렁
    {
      const c = { x: -112 * S, z: 352 * S, w: 28, d: 14, rot: Math.PI };
      const ok = this.isFree([c.x - 14, c.z - 7, c.x + 14, c.z + 7], 0.5);
      if (ok) {
        put(c, 'bldg_giwa', 0, -2.5, 0, { w: 13, d: 6.5, plaque: '임방', seed: 71 });
        for (const lx of [-11, -9, 9, 11]) put(c, 'prop_mat_goods', lx, 3, 0, {}, { collide: false });
        inst(c, 'prop_cargo_sack', -12, -3, 0.2, sacks);
        inst(c, 'prop_baskets', 12, -3, 0.5);
        put(c, 'prop_weapon_rack', 8.5, -4.5, 0);
        put(c, 'prop_turf_banner', -8, 5.5, 0, { color: '#a8772a', text: '부' });
        put(c, 'prop_shop_sign', 6, 5.5, 0, { text: '도가' });
        this.reserve(c.x - 14, c.z - 7, c.x + 14, c.z + 7);
      }
    }
  }

  private addJumak(x: number, z: number, yaw: number, name: string, w = 12, d = 9): void {
    const ud = this.place('bldg_jumak', x, z, yaw, { w, d, seed: Math.floor(x * 3 + z) });
    const door = ud.doors?.[0];
    const [ix, iz] = door ? localToWorld(door.x, door.z, x, z, yaw) : localToWorld(0, d / 2 + 1, x, z, yaw);
    this.world.addInteractable({ kind: 'jumak', x: ix, y: this.terrain.heightAt(ix, iz), z: iz, radius: 2.2, label: `${name}에서 쉬어 가기`, enabled: true, ref: name });
    const [px, pz] = localToWorld(w / 2 - 2.2, d / 2 + 2.4, x, z, yaw);
    if (!this.terrain.inStreamChannel(px, pz)) this.place('prop_pyeongsang', px, pz, yaw, {}, { homes: false });
  }

  private buildJumak(): void {
    for (const j of this.map.jumak) this.addJumak(j.x, j.z, j.rot, j.name);
  }

  private blockCells(b: BlockDef): RectT[] {
    const [x0, z0, x1, z1] = b.rect;
    const lw = b.laneWidth;
    const xs = [x0];
    for (let x = x0 + b.laneX; x < x1 - b.laneX * 0.45; x += b.laneX) xs.push(x);
    xs.push(x1);
    const zs = [z0];
    for (let z = z0 + b.laneZ; z < z1 - b.laneZ * 0.45; z += b.laneZ) zs.push(z);
    zs.push(z1);
    const cells: RectT[] = [];
    for (let i = 0; i < xs.length - 1; i++) {
      for (let j = 0; j < zs.length - 1; j++) {
        cells.push([
          xs[i] + (i > 0 ? lw / 2 : 0),
          zs[j] + (j > 0 ? lw / 2 : 0),
          xs[i + 1] - (i + 1 < xs.length - 1 ? lw / 2 : 0),
          zs[j + 1] - (j + 1 < zs.length - 1 ? lw / 2 : 0),
        ]);
      }
    }
    // 골목 내비 비용
    for (let i = 1; i < xs.length - 1; i++) this.nav.costLine(xs[i], z0, xs[i], z1, lw, 10);
    for (let j = 1; j < zs.length - 1; j++) this.nav.costLine(x0, zs[j], x1, zs[j], lw, 10);
    return cells;
  }

  private *buildBlocks(): Generator<number> {
    let k = 0;
    for (const b of this.map.blocks) {
      const at = k++ / this.map.blocks.length;
      yield at;
      const rng = new Rng(b.seed * 7919 + 13);
      if (b.style === 'forest') {
        this.forest(b.rect, rng, 9.5);
        continue;
      }
      if (b.style === 'field') {
        this.field(b, rng);
        continue;
      }
      for (const cell of this.blockCells(b)) {
        this.fillCell(b, cell, rng);
        yield at;
      }
    }
  }

  private forest(r: RectT, rng: Rng, spacing: number): void {
    for (let x = r[0] + spacing / 2; x < r[2]; x += spacing) {
      for (let z = r[1] + spacing / 2; z < r[3]; z += spacing) {
        const tx = x + rng.range(-spacing * 0.4, spacing * 0.4);
        const tz = z + rng.range(-spacing * 0.4, spacing * 0.4);
        if (!this.isFree([tx - 1.5, tz - 1.5, tx + 1.5, tz + 1.5], 0) || this.isStreet(tx, tz)) continue;
        const kind = rng.chance(0.85) ? 'tree_pine' : 'tree_zelkova';
        this.addInstance(kind, tx, tz, rng.range(0, 6.28), { scale: rng.range(0.75, 1.25) });
        this.nav.markOBB(tx, tz, 0.4, 0.4, 0, 0.2, 1);
      }
    }
  }

  private field(b: BlockDef, rng: Rng): void {
    const [x0, z0, x1, z1] = b.rect;
    // 싸리 울 (출입 간격)
    const gap = 4;
    const mx = (x0 + x1) / 2;
    this.wallLine('wall_sari', x0, z0, mx - gap, z0, 1.3, 0.12, 12);
    this.wallLine('wall_sari', mx + gap, z0, x1, z0, 1.3, 0.12, 12);
    this.wallLine('wall_sari', x0, z1, mx - gap, z1, 1.3, 0.12, 12);
    this.wallLine('wall_sari', mx + gap, z1, x1, z1, 1.3, 0.12, 12);
    for (let i = 0; i < 9; i++) {
      const x = rng.range(x0 + 4, x1 - 4), z = rng.range(z0 + 4, z1 - 4);
      if (!this.isFree([x - 1.5, z - 1.5, x + 1.5, z + 1.5], 0)) continue;
      this.addInstance('prop_haystack', x, z, rng.range(0, 6.28), { scale: rng.range(0.8, 1.15) });
      this.nav.markOBB(x, z, 1.0, 1.0, 0, 0.2, 1);
    }
    if (this.isFree([x0 + 1, z0 + 1, x0 + 7, z0 + 6], 0)) this.place('bldg_shed', x0 + 4, z0 + 4, 0, { w: 4.5, d: 3.2 });
    // 밭이랑: 두둑마다 작물 줄 (구역마다 작물이 다름)
    const mb = new MeshBuilder({ seed: b.seed });
    const crops = ['#6f8f3a', '#8aa64a', '#5f7f32', '#a3b85a', '#7d9a44'];
    const plotW = 36;
    for (let px = x0 + 3; px < x1 - 3; px += plotW) {
      const pw = Math.min(plotW - 2, x1 - 3 - px);
      const crop = crops[rng.int(0, crops.length - 1)];
      const bare = rng.chance(0.18);
      for (let z = z0 + 3; z < z1 - 3; z += 2.1) {
        for (let sx = px; sx < px + pw - 0.5; sx += 12) {
          const sw = Math.min(12, px + pw - sx);
          const cx = sx + sw / 2;
          if (!this.isFree([cx - sw / 2, z - 0.6, cx + sw / 2, z + 0.6], 0) || this.isStreet(cx, z)) continue;
          const y = this.world.surfaceY(cx, z, 5);
          mb.box(sw, 0.12, 1.7, T(cx, y + 0.0, z), { color: '#6e5236', noise: 0.1 });
          if (!bare) for (let k = sx + 0.8; k < sx + sw - 0.6; k += 2.2) mb.box(1.5, 0.16, 0.38, T(k + 0.75, y + 0.13, z), { color: crop, noise: 0.22 });
        }
      }
    }
    this.customMesh(mb);
  }

  /** 사람들이 모여 머무는 자리: 우물가·나무 그늘·길모퉁이·문간·다리·골목 */
  private buildHangouts(): void {
    const rng = new Rng(4242);
    const hs = this.world.hangouts;
    const t = this.terrain;
    const ok = (x: number, z: number): boolean => this.nav.walkable(x, z) && !t.inStreamChannel(x, z);
    const add = (x: number, z: number, fx: number, fz: number, kind: (typeof hs)[number]['kind']): void => {
      if (ok(x, z)) hs.push({ x, z, fx, fz, kind, until: 0 });
    };
    for (const id of ['tree_zelkova', 'tree_willow', 'tree_pine']) {
      for (const e of this.instances.get(id) ?? []) {
        if (id === 'tree_pine' && !rng.chance(0.12)) continue;
        const a = rng.range(0, 6.28);
        add(e.x + Math.sin(a) * 2.4, e.z + Math.cos(a) * 2.4, e.x, e.z, 'shade');
      }
    }
    for (const i of this.world.interactables) {
      if (i.kind !== 'well') continue;
      for (const a of [0.4, 3.0]) add(i.x + Math.sin(a) * 1.7, i.z + Math.cos(a) * 1.7, i.x, i.z, 'well');
    }
    for (const d of this.world.doors) {
      if (!rng.chance(0.22)) continue;
      const fx = Math.sin(d.yaw), fz = Math.cos(d.yaw);
      add(d.x + fx * 1.5 + fz * 1.1, d.z + fz * 1.5 - fx * 1.1, d.x + fx * 6, d.z + fz * 6, 'doorstep');
    }
    for (const r of this.map.roads) {
      for (const [x, z] of r.points) {
        for (const s of [-1, 1]) {
          const o = r.width / 2 - 2.2;
          add(x + s * o, z + o, x + s * o + 1, z + o + 1, 'corner');
        }
      }
      for (let i = 0; i < r.points.length - 1; i++) {
        const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        const px = -(bz - az) / len, pz = (bx - ax) / len;
        for (let d = 20; d < len - 10; d += rng.range(26, 48)) {
          const s = rng.chance(0.5) ? 1 : -1;
          const off = (r.width / 2 - (r.width >= 18 ? 9 : 2.5)) * s;
          const x = ax + ((bx - ax) * d) / len + px * off, z = az + ((bz - az) * d) / len + pz * off;
          add(x, z, x + rng.range(-1, 1), z + rng.range(-1, 1), 'corner');
        }
      }
    }
    for (const a of this.map.alleys) {
      for (let i = 0; i < a.points.length - 1; i++) {
        const [ax, az] = a.points[i], [bx, bz] = a.points[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        const px = -(bz - az) / len, pz = (bx - ax) / len;
        for (let d = 10; d < len - 5; d += rng.range(22, 40)) {
          const s = rng.chance(0.5) ? 1 : -1;
          const x = ax + ((bx - ax) * d) / len + px * (a.width / 2 - 0.5) * s, z = az + ((bz - az) * d) / len + pz * (a.width / 2 - 0.5) * s;
          add(x, z, x - px * s * 3, z - pz * s * 3, 'lane');
        }
      }
    }
    for (const b of this.world.bridges) {
      const cz = (b.z0 + b.z1) / 2;
      add(b.x1 - 0.5, cz, b.x1 + 3, cz, 'bridge');
      add(b.x0 + 0.5, cz + 1.5, b.x0 - 3, cz + 1.5, 'bridge');
    }
  }

  /** 성 밖 강가: 버드나무 줄과 빨래터 돌 */
  private buildRiverside(): void {
    const rv = this.map.terrain.river;
    if (!rv) return;
    const rng = new Rng(777);
    const H = this.map.terrain.size / 2;
    for (let x = -H + 20; x < H - 20; x += rng.range(11, 17)) {
      const z = rv.bankZ - rng.range(9, 15);
      if (!this.isFree([x - 1.5, z - 1.5, x + 1.5, z + 1.5], 0) || this.isStreet(x, z) || !this.nav.walkable(x, z)) continue;
      this.addInstance('tree_willow', x, z, rng.range(0, 6.28), { scale: rng.range(0.8, 1.15) });
      this.nav.markOBB(x, z, 0.5, 0.5, 0, 0.2, 1);
      if (rng.chance(0.25)) this.addInstance('prop_rock', x + rng.range(2, 4), rv.bankZ - rng.range(3, 5), rng.range(0, 6.28), { scale: rng.range(0.5, 0.8), collide: false });
    }
  }

  /** 블록 안 셀을 집터로 나눠 채움 */
  private fillCell(b: BlockDef, cell: RectT, rng: Rng): void {
    const [cx0, cz0, cx1, cz1] = cell;
    const cw = cx1 - cx0, cd = cz1 - cz0;
    if (cw < 7 || cd < 7) return;
    const style = b.style;
    const ranges: Record<string, [number, number, number]> = {
      giwa: [14, 18, 13],
      yangban: [22, 28, 20],
      mixed: [11, 16, 11],
      choga: [11, 14, 11],
      jumak_row: [10, 14, 10],
      warehouse: [16, 21, 12],
      hillside: [12, 15, 11],
      market: [10, 12, 10],
    };
    const [minW, maxW, minD] = ranges[style] ?? [12, 16, 11];
    // 남향 기본, 길에 닿은 면을 정면으로
    const northStreet = this.isStreet((cx0 + cx1) / 2, cz0 - 2.5) || this.isStreet(cx0 + cw * 0.25, cz0 - 2.5);
    const southStreet = this.isStreet((cx0 + cx1) / 2, cz1 + 2.5) || this.isStreet(cx0 + cw * 0.25, cz1 + 2.5);
    type Row = { z0: number; z1: number; face: 1 | -1 };
    const rows: Row[] = [];
    if (style === 'jumak_row') {
      const face: 1 | -1 = b.front === 'north' ? -1 : 1;
      const d = Math.min(cd, 15);
      rows.push(face > 0 ? { z0: cz1 - d, z1: cz1, face } : { z0: cz0, z1: cz0 + d, face });
    } else if (cd >= minD * 2 && northStreet && southStreet) {
      const mid = (cz0 + cz1) / 2;
      rows.push({ z0: cz0, z1: mid, face: -1 }, { z0: mid, z1: cz1, face: 1 });
    } else if (cd >= minD * 2.2) {
      const mid = (cz0 + cz1) / 2;
      rows.push({ z0: cz0, z1: mid, face: northStreet ? -1 : 1 }, { z0: mid, z1: cz1, face: 1 });
    } else {
      rows.push({ z0: cz0, z1: cz1, face: !southStreet && northStreet ? -1 : 1 });
    }
    for (const row of rows) {
      let x = cx0;
      let first = true;
      while (x < cx1 - minW * 0.7) {
        let w = rng.range(minW, maxW);
        if (cx1 - (x + w) < minW * 0.7) w = cx1 - x;
        const lot: RectT = [x, row.z0, x + w, row.z1];
        const last = x + w >= cx1 - 0.01;
        if (this.isFree(lot, 0.3)) this.buildLot(style, lot, row.face, rng, first, last);
        else if (rng.chance(0.4)) {
          const tx = x + w / 2, tz = (row.z0 + row.z1) / 2;
          if (this.isFree([tx - 1.5, tz - 1.5, tx + 1.5, tz + 1.5], 0)) this.addInstance('tree_pine', tx, tz, rng.range(0, 6), { scale: 0.7 });
        }
        first = false;
        x += w;
      }
    }
  }

  private buildLot(style: string, lot: RectT, face: 1 | -1, rng: Rng, first: boolean, last: boolean): void {
    const [x0, z0, x1, z1] = lot;
    const W = x1 - x0, D = z1 - z0;
    const cx = (x0 + x1) / 2;
    const frontZ = face > 0 ? z1 : z0;
    const backZ = face > 0 ? z0 : z1;
    const yaw = face > 0 ? 0 : Math.PI;
    const inset = 0.35;
    const fz = frontZ - face * inset, bz = backZ + face * inset;
    const lx0 = x0 + inset, lx1 = x1 - inset;
    let kind: 'giwa' | 'choga' | 'jumak' | 'warehouse' | 'yangban' | 'trees' = 'giwa';
    let wallId = 'wall_stone';
    let wallH = 2.0;
    let frontWall = true;
    switch (style) {
      case 'giwa': kind = 'giwa'; break;
      case 'yangban': kind = 'yangban'; wallH = 2.3; break;
      case 'mixed': kind = rng.chance(0.58) ? 'choga' : 'giwa'; break;
      case 'choga': kind = 'choga'; break;
      case 'hillside': kind = rng.chance(0.5) ? 'choga' : 'trees'; break;
      case 'warehouse': kind = 'warehouse'; wallId = 'wall_mud'; frontWall = false; break;
      case 'jumak_row': {
        const r = rng.next();
        kind = r < 0.22 && W >= 12 && D >= 10 ? 'jumak' : r < 0.65 ? 'giwa' : 'choga';
        frontWall = false;
        wallId = 'wall_mud';
        break;
      }
    }
    if (kind === 'choga') {
      wallId = rng.chance(0.55) ? 'wall_sari' : 'wall_mud';
      wallH = wallId === 'wall_sari' ? 1.3 : 1.8;
    }
    if (kind === 'trees') {
      for (let i = 0; i < 3; i++) {
        const tx = rng.range(x0 + 2, x1 - 2), tz = rng.range(z0 + 2, z1 - 2);
        this.addInstance('tree_pine', tx, tz, rng.range(0, 6), { scale: rng.range(0.8, 1.2) });
        this.nav.markOBB(tx, tz, 0.4, 0.4, 0, 0.2, 1);
      }
      return;
    }
    // 담장: 정면(문 간격)·뒤·왼쪽 (+마지막 집터는 오른쪽)
    const wt = wallId === 'wall_sari' ? 0.12 : undefined;
    const gateHalf = kind === 'yangban' ? 4.6 : kind === 'warehouse' ? 3.5 : 1.3;
    if (frontWall) {
      this.wallLine(wallId, lx0, fz, cx - gateHalf, fz, wallH, wt);
      this.wallLine(wallId, cx + gateHalf, fz, lx1, fz, wallH, wt);
    }
    this.wallLine(wallId, lx0, bz, lx1, bz, wallH, wt);
    if (first || style !== 'jumak_row') this.wallLine(wallId, lx0, fz, lx0, bz, wallH, wt);
    if (last) this.wallLine(wallId, lx1, fz, lx1, bz, wallH, wt);
    // 집
    const seed = rng.int(0, 99999);
    const depthAvail = D - 1.5;
    if (kind === 'yangban') {
      this.place('bldg_daemun', cx, frontZ - face * 2.2, yaw, { w: 9.2, d: 4, seed }, { homes: false });
      const hd = Math.min(8, depthAvail - 8);
      this.place('bldg_giwa', cx, backZ + face * (hd / 2 + 2.5), yaw, { w: Math.min(15, W - 6), d: hd, seed });
      this.addInstance('prop_jangdok', x0 + 3, backZ + face * 2.2, yaw, { destructible: { hp: 20, material: 'ceramic', color: 0x5a3a22, market: false } });
      return;
    }
    if (kind === 'jumak') {
      const d = Math.min(9, depthAvail - 0.5);
      this.addJumak(cx, frontZ - face * (d / 2 + 0.8), yaw, '주막', Math.min(12, W - 1), d);
      return;
    }
    if (kind === 'warehouse') {
      const d = Math.min(10, depthAvail - 3);
      this.place('bldg_warehouse', cx, backZ + face * (d / 2 + 1.5), yaw, { w: Math.min(16, W - 3), d, seed });
      for (let i = 0; i < 2; i++) {
        const px = rng.range(x0 + 2, x1 - 2), pz = frontZ - face * rng.range(1.5, 3);
        this.addInstance('prop_rice_sacks', px, pz, rng.range(0, 6), { destructible: { hp: 14, material: 'straw', color: 0xc2a160, market: false } });
      }
      if (rng.chance(0.5)) this.addInstance('prop_cart', cx + rng.range(-3, 3), frontZ - face * 2.5, rng.range(0, 6), {});
      return;
    }
    const isGiwa = kind === 'giwa';
    const hw = Math.min(isGiwa ? 12 : 9, W - 3.2);
    const hd = Math.min(isGiwa ? rng.range(6.5, 8) : 5.6, depthAvail - 3);
    if (hw < 4.5 || hd < 3.5) return;
    const front = style === 'jumak_row';
    const hz = front ? frontZ - face * (hd / 2 + 0.8) : backZ + face * (hd / 2 + 1.4);
    this.place(isGiwa ? 'bldg_giwa' : 'bldg_choga', cx + rng.range(-0.6, 0.6), hz, yaw, { w: hw, d: hd, seed });
    // 마당 소품
    const yardZ = front ? backZ + face * 2.0 : frontZ - face * 2.6;
    if (rng.chance(0.45)) {
      const jx = rng.chance(0.5) ? x0 + 2.2 : x1 - 2.2;
      this.addInstance('prop_jangdok', jx, front ? yardZ : backZ + face * 1.8, yaw, { destructible: { hp: 20, material: 'ceramic', color: 0x5a3a22, market: false } });
    }
    if (!isGiwa && rng.chance(0.4)) {
      const hx = rng.chance(0.5) ? x0 + 2.4 : x1 - 2.4;
      this.addInstance('prop_haystack', hx, yardZ, rng.range(0, 6), { scale: rng.range(0.6, 0.85) });
    }
    if (rng.chance(0.18)) {
      const tx = rng.chance(0.5) ? x0 + 2 : x1 - 2;
      const tree = Math.abs(yardZ - this.map.terrain.stream.z) < 25 ? 'tree_willow' : rng.chance(0.3) ? 'tree_zelkova' : 'tree_pine';
      this.addInstance(tree, tx, yardZ, rng.range(0, 6), { scale: rng.range(0.6, 0.9) });
    }
  }

  private stallIdx = 0;
  private addStall(x: number, z: number, yaw: number, merchantChance: number): void {
    const rng = new Rng(9000 + this.stallIdx++);
    // 좌판마다 물건이 다르게: 시드가 다른 8가지 모양을 번갈아 씀
    this.addInstance(`prop_stall@${this.stallIdx % 8}`, x, z, yaw, { destructible: { hp: 26, material: 'wood', color: 0x8a6a42, market: true } });
    const [mx, mz] = localToWorld(0, -1.15, x, z, yaw);
    this.world.stalls.push({ x, z, yaw, mx, mz, propId: -1, merchant: rng.chance(merchantChance) });
    this.nav.setFlagOBB(x, z, 2, 2, 0, NF.MARKET);
  }

  private buildStalls(): void {
    for (const l of this.map.stallLines) {
      const len = Math.hypot(l.to[0] - l.from[0], l.to[1] - l.from[1]);
      const n = Math.floor(len / l.spacing);
      for (let i = 0; i <= n; i++) {
        const t = n ? i / n : 0;
        const x = l.from[0] + (l.to[0] - l.from[0]) * t, z = l.from[1] + (l.to[1] - l.from[1]) * t;
        if (!this.isFree([x - 1.2, z - 1, x + 1.2, z + 1], 0)) continue;
        this.addStall(x, z, l.rot, l.merchantChance);
      }
    }
    for (const g of this.map.stallGrids) {
      for (let x = g.rect[0] + g.spacing[0] / 2; x < g.rect[2]; x += g.spacing[0]) {
        for (let z = g.rect[1] + g.spacing[1] / 2; z < g.rect[3]; z += g.spacing[1]) this.addStall(x, z, g.rot, g.merchantChance);
      }
    }
  }

  // ───────────────────────── 저잣거리 살림살이 ─────────────────────────

  /** 큰길 가운데 난전, 길가의 짐·독·수레, 가게 간판과 초롱 — 번화한 저잣거리 */
  private buildStreetLife(): void {
    const rng = new Rng(4242);
    const placed: [number, number][] = [];
    const t = this.terrain;
    const stalls = this.world.stalls;
    const roads = this.map.roads;
    const near = (x: number, z: number, r: number, list: { x: number; z: number }[] | [number, number][]): boolean => {
      for (const q of list as ({ x: number; z: number } | [number, number])[]) {
        const qx = Array.isArray(q) ? q[0] : q.x, qz = Array.isArray(q) ? q[1] : q.z;
        if ((qx - x) ** 2 + (qz - z) ** 2 < r * r) return true;
      }
      return false;
    };
    // 다른 길과 만나는 네거리는 비워 둠
    const atCrossing = (x: number, z: number, self: string): boolean => {
      for (const r of roads) {
        if (r.id === self) continue;
        for (let i = 0; i < r.points.length - 1; i++) {
          const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
          if (pointSegDist(x, z, ax, az, bx, bz).d < r.width / 2 + 3) return true;
        }
      }
      return false;
    };
    const okSpot = (x: number, z: number, self: string, clear = 2.6, door = 1.4): boolean =>
      this.nav.walkable(x, z) && !t.inStreamChannel(x, z) && !atCrossing(x, z, self) && !near(x, z, clear, stalls) && !near(x, z, door, this.world.doors) && !near(x, z, 2.0, placed) && this.isFree([x - 0.8, z - 0.8, x + 0.8, z + 0.8], 0);

    // 1) 운종가 한가운데 난전 (양쪽으로 4m 넘게 길을 남김)
    const jong = roads.find((r) => r.id === 'jongno');
    if (jong) {
      const zc = jong.points[0][1];
      for (let x = jong.points[0][0] + 210 * HY_SCALE; x < jong.points[1][0] - 255 * HY_SCALE; x += 11) {
        if (x > -84 * HY_SCALE && x < -38 * HY_SCALE) continue;
        const flip = Math.round(x / 11) % 2 === 0;
        const z = zc + (flip ? 0.6 : -0.6);
        if (!okSpot(x, z, 'jongno', 3)) continue;
        this.addStall(x, z, flip ? 0 : Math.PI, 0.7);
        placed.push([x, z]);
      }
    }

    // 1b) 가가: 큰길 양쪽 행랑 앞에 덧대어 지은 임시 점방, 그 안쪽 길바닥엔 멍석 난전
    const alleyNear = (x: number, z: number, pad: number): boolean => {
      for (const a of this.map.alleys) {
        for (let i = 0; i < a.points.length - 1; i++) {
          const [ax, az] = a.points[i], [bx, bz] = a.points[i + 1];
          if (pointSegDist(x, z, ax, az, bx, bz).d < a.width / 2 + pad) return true;
        }
      }
      return false;
    };
    let gk = 0, mk = 0;
    for (const id of ['jongno', 'namdaemunno']) {
      const r = roads.find((q) => q.id === id);
      if (!r) continue;
      for (let i = 0; i < r.points.length - 1; i++) {
        const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        const ux = (bx - ax) / len, uz = (bz - az) / len;
        const nx = uz, nz = -ux;
        for (const side of [-1, 1]) {
          const face = Math.atan2(-nx * side, -nz * side);
          // 가가 줄
          let d = 6;
          while (d < len - 6) {
            const off = r.width / 2 - 1.45;
            const x = ax + ux * d + nx * off * side, z = az + uz * d + nz * off * side;
            const ok =
              this.nav.walkable(x, z) && !t.inStreamChannel(x, z) && !atCrossing(x, z, r.id) && !alleyNear(x, z, 3) &&
              !near(x, z, 3.5, this.world.doors) && !near(x, z, 3.4, stalls) && !near(x, z, 4.4, placed);
            if (!ok || !rng.chance(0.72)) {
              d += 2.5;
              continue;
            }
            const y = this.world.surfaceY(x, z, 5);
            this.addInstance(`prop_gaga@${gk % 8}`, x, z, face, { collide: false, y });
            const base = new THREE.Vector3(x, y, z);
            this.physics.addBoxLocal(base, face, [0, 0.42, 0.62], [1.75, 0.42, 0.48], undefined, G.STATIC, 'gaga');
            this.physics.addBoxLocal(base, face, [0, 1.25, -1.17], [1.95, 1.25, 0.08], undefined, G.STATIC, 'gaga');
            for (const a of [-1, 1]) this.physics.addBoxLocal(base, face, [a * 1.85, 0.9, -0.55], [0.06, 0.9, 0.62], undefined, G.STATIC, 'gaga');
            this.nav.markOBB(x, z, 2.0, 1.3, face, 0.2, 1);
            const [fx, fz] = localToWorld(0, 1.9, x, z, face);
            const [mx, mz] = localToWorld(0, -0.45, x, z, face);
            this.world.stalls.push({ x: fx, z: fz, yaw: face, mx, mz, propId: -1, merchant: rng.chance(0.75) });
            placed.push([x, z], [x + ux * 1.8, z + uz * 1.8], [x - ux * 1.8, z - uz * 1.8]);
            gk++;
            d += 4.3 + rng.range(0.3, 2.6);
          }
          // 멍석 난전 줄 (가가 앞으로 길 안쪽)
          for (let dd = 8; dd < len - 8; dd += rng.range(7, 12)) {
            if (!rng.chance(0.5)) continue;
            const off = r.width / 2 - 5.4;
            if (off < 4) break;
            const x = ax + ux * dd + nx * off * side, z = az + uz * dd + nz * off * side;
            if (!this.nav.walkable(x, z) || t.inStreamChannel(x, z) || atCrossing(x, z, r.id) || near(x, z, 3.2, stalls) || near(x, z, 3.0, placed)) continue;
            this.addInstance(`prop_mat_goods@${mk % 8}`, x, z, face + rng.range(-0.15, 0.15), { collide: false });
            const [fx, fz] = localToWorld(0, 1.6, x, z, face);
            const [mx, mz] = localToWorld(0, -1.05, x, z, face);
            this.world.stalls.push({ x: fx, z: fz, yaw: face, mx, mz, propId: -1, merchant: rng.chance(0.7) });
            this.nav.setFlagOBB(x, z, 1.2, 1.0, face, NF.MARKET);
            placed.push([x, z]);
            mk++;
          }
        }
      }
    }

    // 2) 길가 짐 무더기
    type Pile = 'sacks' | 'jars' | 'rice' | 'hay' | 'cart' | 'bench' | 'jangdok';
    const mainW: [Pile, number][] = [['sacks', 26], ['jars', 22], ['rice', 16], ['hay', 8], ['cart', 9], ['bench', 9], ['jangdok', 10]];
    const sideW: [Pile, number][] = [['sacks', 18], ['jars', 24], ['rice', 8], ['hay', 18], ['cart', 6], ['bench', 6], ['jangdok', 20]];
    const pick = (w: [Pile, number][]): Pile => {
      let sum = 0;
      for (const [, v] of w) sum += v;
      let r = rng.next() * sum;
      for (const [k, v] of w) if ((r -= v) <= 0) return k;
      return w[0][0];
    };
    const sack = { destructible: { hp: 10, material: 'straw' as const, color: 0xb89a66, market: false } };
    const jar = { destructible: { hp: 8, material: 'ceramic' as const, color: 0x6a4a30, market: false } };
    const pile = (kind: Pile, x: number, z: number, along: number, out: number): void => {
      // out: 길 바깥쪽(벽 쪽) 단위 방향 각
      const ox = Math.sin(out), oz = Math.cos(out);
      const ax = Math.sin(along), az = Math.cos(along);
      const at = (a: number, o: number): [number, number] => [x + ax * a + ox * o, z + az * a + oz * o];
      switch (kind) {
        case 'sacks': {
          const n = rng.int(2, 4);
          for (let i = 0; i < n; i++) {
            const [px, pz] = at((i - n / 2) * 0.62 + rng.range(-0.1, 0.1), rng.range(-0.15, 0.2));
            this.addInstance('prop_cargo_sack', px, pz, rng.range(0, 6.28), { ...sack, scale: rng.range(0.85, 1.1) });
          }
          break;
        }
        case 'jars': {
          const n = rng.int(1, 4);
          for (let i = 0; i < n; i++) {
            const [px, pz] = at((i - n / 2) * 0.6, rng.range(-0.1, 0.25));
            this.addInstance('prop_jar', px, pz, rng.range(0, 6.28), { ...jar, scale: rng.range(0.6, 0.95) });
          }
          break;
        }
        case 'jangdok': {
          const [px, pz] = at(0, 0.2);
          this.addInstance('prop_jangdok', px, pz, along, { destructible: { hp: 20, material: 'ceramic', color: 0x5a3a22, market: false }, scale: rng.range(0.7, 0.85) });
          break;
        }
        case 'rice':
          this.addInstance('prop_rice_sacks', x + ox * 0.2, z + oz * 0.2, along + rng.range(-0.3, 0.3), { destructible: { hp: 14, material: 'straw', color: 0xc2a160, market: false }, scale: rng.range(0.75, 0.95) });
          break;
        case 'hay':
          this.addInstance('prop_haystack', x + ox * 0.3, z + oz * 0.3, rng.range(0, 6.28), { scale: rng.range(0.42, 0.58) });
          break;
        case 'cart':
          this.addInstance('prop_cart', x, z, along + (rng.chance(0.5) ? 0 : Math.PI) + rng.range(-0.2, 0.2), {});
          break;
        case 'bench': {
          const ud = this.place('prop_pyeongsang', x + ox * 0.3, z + oz * 0.3, along + Math.PI / 2, {}, { homes: false });
          void ud;
          break;
        }
      }
      placed.push([x, z]);
    };
    for (const r of roads) {
      if (r.width < 6) continue;
      const main = !!r.main || r.id === 'chilpae';
      const chance = main ? 0.6 : 0.35;
      const step = main ? 3.6 : 5.5;
      for (let i = 0; i < r.points.length - 1; i++) {
        const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        const along = Math.atan2(bx - ax, bz - az);
        const nx = (bz - az) / len, nz = -(bx - ax) / len; // 길에 수직
        for (let d = 3; d < len - 3; d += step) {
          for (const side of [-1, 1]) {
            if (!rng.chance(chance)) continue;
            const off = r.width / 2 - (main ? 1.3 : 0.85);
            const x = ax + ((bx - ax) * d) / len + nx * off * side + rng.range(-0.8, 0.8) * (bx - ax) / len;
            const z = az + ((bz - az) * d) / len + nz * off * side + rng.range(-0.8, 0.8) * (bz - az) / len;
            if (!okSpot(x, z, r.id)) continue;
            pile(pick(main ? mainW : sideW), x, z, along, Math.atan2(nx * side, nz * side));
          }
        }
      }
    }

    // 3) 시전 간판과 길가 초롱 (운종가·남대문로)
    const signs = ['포목', '쌀', '술', '약방', '종이', '소금', '생선', '엿', '갓', '국수', '실', '비단', '기름', '국밥', '차', '철물', '그릇', '책'];
    for (const id of ['jongno', 'namdaemunno']) {
      const r = roads.find((q) => q.id === id);
      if (!r) continue;
      const [ax, az] = r.points[0], [bx, bz] = r.points[r.points.length - 1];
      const len = Math.hypot(bx - ax, bz - az);
      const along = Math.atan2(bx - ax, bz - az);
      const nx = (bz - az) / len, nz = -(bx - ax) / len;
      let k = 0;
      for (let d = 8; d < len - 8; d += 9) {
        for (const side of [-1, 1]) {
          const off = r.width / 2 - 0.35;
          const x = ax + ((bx - ax) * d) / len + nx * off * side;
          const z = az + ((bz - az) * d) / len + nz * off * side;
          if (!okSpot(x, z, r.id, 1.6)) continue;
          const lantern = k % 3 === 2;
          k++;
          if (lantern) this.place('prop_lantern', x, z, along, {}, { homes: false, nav: false });
          else if (rng.chance(0.75)) {
            // 간판은 길 안쪽으로 내걸림
            const yaw = Math.atan2(nx * side, nz * side) + Math.PI / 2;
            this.place('prop_shop_sign', x, z, yaw, { text: signs[rng.int(0, signs.length - 1)] }, { homes: false, nav: false });
          } else continue;
          placed.push([x, z]);
        }
      }
    }
  }

  private buildProps(): void {
    const t = this.terrain;
    for (const p of this.map.props) {
      if (p.type === 'pier') {
        this.buildPier(p.x, p.z, p.scale ?? 20, p.rot ?? 0);
        continue;
      }
      if (p.type === 'boat' || p.type === 'sailboat') {
        this.place(`prop_${p.type}`, p.x, p.z, p.rot ?? 0, {}, { y: t.riverWaterY - 0.25, homes: false });
        continue;
      }
      if (p.type.startsWith('tree_')) {
        this.addInstance(p.type, p.x, p.z, p.rot ?? 0, { scale: 1.3 });
        this.nav.markOBB(p.x, p.z, 0.6, 0.6, 0, 0.2, 1);
        continue;
      }
      if (p.type === 'rice_sacks' || p.type === 'salt_jars') {
        this.addInstance(`prop_${p.type}`, p.x, p.z, p.rot ?? 0, {
          destructible: { hp: p.type === 'salt_jars' ? 12 : 14, material: p.type === 'salt_jars' ? 'ceramic' : 'straw', color: p.type === 'salt_jars' ? 0x6b5040 : 0xc2a160, market: false },
        });
        continue;
      }
      if (p.type === 'cart') {
        this.addInstance('prop_cart', p.x, p.z, p.rot ?? 0, {});
        continue;
      }
      const ud = this.place(`prop_${p.type}`, p.x, p.z, p.rot ?? 0, {}, { homes: false });
      this.propCollider(`prop_${p.type}`, p.x, p.z, p.rot ?? 0, ud);
      if (p.type === 'well') this.world.addInteractable({ kind: 'well', x: p.x, y: t.heightAt(p.x, p.z), z: p.z, radius: 2.0, label: '우물물 마시기', enabled: true });
    }
    for (const [x, z] of this.map.stonePiles) {
      const ud = this.place('prop_stone_pile', x, z, x * 0.7, {}, { homes: false, nav: false });
      this.propCollider('prop_stone_pile', x, z, x * 0.7, ud, false);
      this.world.addInteractable({ kind: 'stones', x, y: this.world.surfaceY(x, z), z, radius: 1.8, label: '돌멩이 줍기', enabled: true });
    }
    for (const p of this.map.pickups) {
      const marker = this.assets.create('prop_pickup');
      const y = this.world.surfaceY(p.x, p.z, 5);
      marker.position.set(p.x, y, p.z);
      const wdef = this.weaponAsset(p.weapon);
      if (wdef) {
        const wm = this.assets.create(wdef);
        wm.rotation.set(Math.PI / 2, 0, 0.4);
        wm.position.set(0, 0.25, 0);
        marker.add(wm);
      }
      this.world.dynamicRoot.add(marker);
      this.world.addInteractable({
        kind: 'pickup', x: p.x, y, z: p.z, radius: 1.6, label: '병기 줍기', enabled: true, ref: p.weapon, ammo: p.ammo, crime: p.crime, respawn: p.respawn, marker,
      });
    }
    for (const [x, z] of this.map.barricades) {
      // 길을 가로지르도록: 남북 도로면 yaw 0, 동서 도로면 90°
      const ns = this.map.roads.some((r) => r.points.length === 2 && r.points[0][0] === r.points[1][0] && Math.abs(r.points[0][0] - x) < r.width);
      const yaw = ns ? 0 : Math.PI / 2;
      const obj = this.assets.create('prop_barricade');
      obj.position.set(x, this.terrain.heightAt(x, z), z);
      obj.rotation.y = yaw;
      obj.visible = false;
      this.world.dynamicRoot.add(obj);
      const he = this.assets.entry('prop_barricade')?.transform?.colliderHalfExtents ?? [2, 0.8, 0.45];
      const pos = obj.position.clone();
      const col = this.physics.addBoxLocal(pos, yaw, [0, he[1], 0], [he[0] * 1.6, he[1], he[2]], undefined, G.PROP, 'barricade');
      this.physics.setSolid(col, false);
      this.world.barricades.push({ x, z, yaw, active: false, collider: col, obj });
    }
  }

  private weaponAsset(id: string): string | null {
    const known: Record<string, string> = { hwando: 'wpn_hwando', bow: 'wpn_bow', pyeongon: 'wpn_pyeongon', club: 'wpn_club', iron_flail: 'wpn_iron_flail', jochong: 'wpn_jochong' };
    return known[id] ?? null;
  }

  /** 매니페스트 colliderHalfExtents 로 소품 충돌체 */
  private propCollider(assetId: string, x: number, z: number, yaw: number, ud: AssetUserData, nav = true): void {
    if (ud.colliders && ud.colliders.length) return;
    const he = this.assets.entry(assetId)?.transform?.colliderHalfExtents;
    if (!he) return;
    const y = this.world.surfaceY(x, z, 5);
    this.physics.addBoxLocal(new THREE.Vector3(x, y, z), yaw, [0, he[1], 0], [he[0], he[1], he[2]], undefined, G.STATIC, 'prop');
    if (nav) this.nav.markOBB(x, z, he[0], he[2], yaw, 0.25, 1);
  }

  private buildPier(x: number, z: number, length: number, yaw: number): void {
    const mb = new MeshBuilder({ seed: Math.floor(x) });
    const deckY = this.terrain.riverWaterY + 0.85;
    const wood = pal('wood', '#6b4a2b');
    const startY = this.terrain.heightAt(x, z);
    const w = 3;
    for (let i = 0; i < Math.ceil(length / 0.6); i++) {
      const lz = i * 0.6 + 0.3;
      const [wx, wz] = localToWorld(0, lz, x, z, yaw);
      mb.box(w, 0.12, 0.55, T(wx, deckY, wz, 0, yaw, 0), { color: wood, noise: 0.12 });
    }
    for (let i = 0; i <= Math.floor(length / 3); i++) {
      for (const s of [-1, 1]) {
        const [px, pz] = localToWorld((s * w) / 2, i * 3, x, z, yaw);
        const gy = this.terrain.heightAt(px, pz);
        mb.boxUp(0.18, deckY - gy + 0.3, 0.18, T(px, gy - 0.3, pz), { color: pal('woodDark', '#4a321d'), noise: 0.08 });
      }
    }
    this.customMesh(mb);
    const [cx, cz] = localToWorld(0, length / 2, x, z, yaw);
    this.physics.addBoxLocal(new THREE.Vector3(cx, deckY, cz), yaw, [0, -0.06, 0], [w / 2, 0.06, length / 2], undefined, G.STATIC, 'pier');
    // 둑에서 다리로 오르는 경사
    if (deckY > startY + 0.1) {
      const ang = Math.atan2(deckY - startY, 2);
      const [rx, rz] = localToWorld(0, -0.8, x, z, yaw);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-ang, yaw, 0, 'YXZ'));
      this.physics.addBox({ x: rx, y: (deckY + startY) / 2 - 0.1, z: rz }, { x: w / 2, y: 0.1, z: 1.1 }, q, G.STATIC, 'ramp');
    }
  }

  // ───────────────────────── 마무리 ─────────────────────────

  private *finalize(): Generator<unknown> {
    yield* this.city.buildFar();
    this.world.staticRoot.add(this.city.group);
    for (const m of this.custom) this.batcher.add(m);
    this.addStatic(this.batcher);
    yield;
    yield* this.buildInstances(false);
  }

  /** 늘 그리는 것들 (성문·다리·둑·밭) */
  private addStatic(b: StaticBatcher): void {
    this.staticVisual = b.build('hanyang_static');
    for (const m of this.staticVisual.children) if (m.castShadow) m.layers.enable(FAR_SHADOW_LAYER);
    this.world.staticRoot.add(this.staticVisual);
  }

  private *buildInstances(rebuild: boolean): Generator<void> {
    for (const m of this.instancedMeshes) {
      m.removeFromParent();
      m.dispose();
    }
    for (const l of this.instanceLODs) l.removeFromParent();
    this.instancedMeshes = [];
    this.instanceLODs = [];
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    for (const [key, all] of this.instances) {
      yield;
      const [assetId, variant] = key.split('@');
      const tpl = this.assets.create(assetId, variant !== undefined ? { seed: 7919 * (Number(variant) + 1) } : {});
      const merged = mergeObject(tpl);
      if (!merged) continue;
      const mat = merged.materials.length === 1 ? merged.materials[0] : merged.materials;
      const he = this.assets.entry(assetId)?.transform?.colliderHalfExtents ?? [0.5, 0.5, 0.5];
      // 칸별로 나눠 화면 밖 칸은 그리지 않고, 작은 소품은 멀면 숨김
      const cells = new Map<string, typeof all>();
      const farT = all.some((e) => e.destructible) ? null : farTemplate(this.assets, assetId);
      const cell = farT ? TREE_CELL : INST_CELL;
      for (const e of all) {
        const ck = `${Math.floor(e.x / cell)},${Math.floor(e.z / cell)}`;
        (cells.get(ck) ?? cells.set(ck, []).get(ck)!).push(e);
      }
      const far = instFar(assetId, he);
      for (const [ck, list] of cells) {
      if (farT) {
        const ms = list.map((e) => new THREE.Matrix4().compose(new THREE.Vector3(e.x, e.y, e.z), q.setFromAxisAngle(up, e.yaw), new THREE.Vector3(e.scale, e.scale, e.scale)));
        const f = new TreeField({ geometry: merged.geometry, material: mat }, farT, ms, `inst_${key}#${ck}`);
        this.instancedMeshes.push(...f.meshes);
        this.instanceLODs.push(f.group);
        this.world.staticRoot.add(f.group);
        if (!rebuild) for (const e of list) if (e.collide) this.physics.addBoxLocal(new THREE.Vector3(e.x, e.y, e.z), e.yaw, [0, he[1] * e.scale, 0], [he[0] * e.scale, he[1] * e.scale, he[2] * e.scale], undefined, G.STATIC, assetId);
        continue;
      }
      const mesh = new THREE.InstancedMesh(merged.geometry, mat, list.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = `inst_${key}#${ck}`;
      list.forEach((e, i) => {
        q.setFromAxisAngle(up, e.yaw);
        const m4 = new THREE.Matrix4().compose(new THREE.Vector3(e.x, e.y, e.z), q, new THREE.Vector3(e.scale, e.scale, e.scale));
        if (rebuild && e.propRef) {
          e.propRef.mesh = mesh;
          e.propRef.index = i;
          e.propRef.matrix = m4;
          mesh.setMatrixAt(i, e.propRef.alive && !e.propRef.hidden ? m4 : new THREE.Matrix4().makeScale(0, 0, 0));
          return;
        }
        mesh.setMatrixAt(i, m4);
        if (rebuild) return;
        const half: [number, number, number] = [he[0] * e.scale, he[1] * e.scale, he[2] * e.scale];
        let collider = null;
        if (e.collide) {
          collider = this.physics.addBoxLocal(new THREE.Vector3(e.x, e.y, e.z), e.yaw, [0, half[1], 0], half, undefined, e.destructible ? G.PROP : G.STATIC, assetId);
        }
        if (e.destructible) {
          const d: Destructible = {
            id: this.world.newId(), assetId, x: e.x, y: e.y, z: e.z, yaw: e.yaw, half,
            hp: e.destructible.hp, hpMax: e.destructible.hp, alive: true,
            material: e.destructible.material, color: e.destructible.color,
            collider, mesh, index: i, matrix: m4, market: e.destructible.market, hidden: false, navBlocked: false,
          };
          if (collider) this.physics.setOwner(collider, { kind: 'prop', id: d.id });
          e.propRef = d;
          this.world.props.push(d);
          if (!assetId.startsWith('tree_')) {
            this.nav.markOBB(e.x, e.z, half[0], half[2], e.yaw, 0.25, 1);
            d.navBlocked = true;
          }
        } else if (e.collide && assetId === 'prop_cart') {
          this.nav.markOBB(e.x, e.z, half[0], half[2], e.yaw, 0.25, 1);
        }
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      if (Math.max(he[0], he[1], he[2]) > 1) mesh.layers.enable(FAR_SHADOW_LAYER);
      this.instancedMeshes.push(mesh);
      if (far > 0) {
        // LOD 는 기준점에서 거리를 재므로 칸 가운데에 두고 메쉬를 그만큼 되돌림
        const bs = mesh.boundingSphere!;
        const lod = new THREE.LOD();
        lod.matrixAutoUpdate = false;
        lod.name = `instlod_${key}`;
        lod.position.set(bs.center.x, 0, bs.center.z);
        lod.updateMatrix();
        mesh.position.set(-bs.center.x, 0, -bs.center.z);
        mesh.updateMatrix();
        lod.addLevel(mesh, 0);
        lod.addLevel(new THREE.Object3D(), far + bs.radius * 0.5);
        lod.updateMatrixWorld(true);
        this.instanceLODs.push(lod);
        this.world.staticRoot.add(lod);
      } else this.world.staticRoot.add(mesh);
      }
    }
    // 좌판 → 파괴물 연결
    if (!rebuild) {
      const byPos = new Map<string, number>();
      for (const p of this.world.props) if (p.assetId === 'prop_stall') byPos.set(`${p.x.toFixed(2)},${p.z.toFixed(2)}`, p.id);
      this.world.stalls.forEach((s) => (s.propId = byPos.get(`${s.x.toFixed(2)},${s.z.toFixed(2)}`) ?? -1));
    }
  }

  /** 에셋 제공자 전환 후 시각 메쉬만 다시 생성 (충돌·내비는 유지) */
  rebuildVisuals(): void {
    if (this.staticVisual) {
      this.staticVisual.removeFromParent();
      this.staticVisual.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.geometry) m.geometry.dispose();
      });
    }
    const b = new StaticBatcher(200);
    for (const p of this.placements) {
      if (p.assetId === 'bldg_sungnyemun') {
        const g = this.map.wall.gate;
        const obj = this.assets.create(p.assetId, { w: g.width, d: g.depth, archWidth: g.archWidth, archHeight: g.archHeight, baseHeight: g.baseHeight, plaque: '숭례문', plaqueVertical: true, open: true });
        for (const l of (obj.userData as AssetUserData).gateLeaves ?? []) l.removeFromParent();
        obj.position.set(p.x, p.y, p.z);
        b.add(obj);
        continue;
      }
      const obj = this.assets.create(p.assetId, p.params);
      obj.position.set(p.x, p.y, p.z);
      obj.rotation.y = p.yaw;
      b.add(obj);
    }
    for (const m of this.custom) b.add(m);
    this.addStatic(b);
    this.city.rebuild();
    for (const _ of this.buildInstances(true));
  }

  get counts(): { placements: number; instances: number } {
    let n = 0;
    for (const l of this.instances.values()) n += l.length;
    return { placements: this.placements.length + this.city.stats.items, instances: n };
  }
}
