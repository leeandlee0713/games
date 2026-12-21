import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '../engine/PhysicsWorld';
import type { NavGrid } from './NavGrid';
import type { Terrain } from './Terrain';
import type { Zones } from './Zones';
import { damp } from '../core/MathUtil';

export type InteractKind = 'jumak' | 'stones' | 'pickup' | 'hide' | 'well' | 'hyeminseo' | 'gyeokjaeng';

export interface Interactable {
  id: number;
  kind: InteractKind;
  x: number;
  y: number;
  z: number;
  radius: number;
  label: string;
  enabled: boolean;
  /** pickup: 무기 id / hide: 은신 구역 id / jumak: 이름 */
  ref?: string;
  ammo?: number;
  crime?: string;
  respawn?: number;
  respawnAt?: number;
  /** 바닥에 놓인 표식 (pickup) */
  marker?: THREE.Object3D;
}

export interface Destructible {
  id: number;
  assetId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  half: [number, number, number];
  hp: number;
  hpMax: number;
  alive: boolean;
  material: 'wood' | 'ceramic' | 'straw';
  color: number;
  collider: RAPIER.Collider | null;
  mesh: THREE.InstancedMesh;
  index: number;
  matrix: THREE.Matrix4;
  /** 난전 좌판: 장이 닫히면 숨김 */
  market: boolean;
  hidden: boolean;
  /** 내비 격자에 막힘으로 표시되어 있는지 */
  navBlocked: boolean;
  /** 내비 격자를 건드리지 않음 (지방 고을 청크 물건) */
  noNav?: boolean;
  /** 청크가 걷혀 사라짐 */
  removed?: boolean;
}

export interface StallSlot {
  x: number;
  z: number;
  yaw: number;
  /** 상인이 서는 자리 */
  mx: number;
  mz: number;
  propId: number;
  merchant: boolean;
}

export interface Barricade {
  x: number;
  z: number;
  yaw: number;
  active: boolean;
  collider: RAPIER.Collider | null;
  obj: THREE.Object3D;
}

export interface LanternLight {
  x: number;
  y: number;
  z: number;
  color: number;
  intensity: number;
  distance: number;
}

export interface Door {
  x: number;
  z: number;
  yaw: number;
  /** 이 문이 달린 건물 에셋 (실내 종류를 정함) */
  asset?: string;
  kind?: string;
  /** 현판 이름 (관청 실내 이름으로 씀) */
  label?: string;
  /** 건물 가운데·방향·바닥 크기 (실내 방 크기를 맞춤) */
  b?: { x: number; z: number; yaw: number; w: number; d: number };
}

/** 실내 바닥 (NPC 가 지형 대신 이 높이에 섬). 방 기준점(ox,oz,yaw)에서 본 사각형 */
export interface InteriorFloor {
  ox: number;
  oz: number;
  yaw: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y: number;
}

/** 빌더가 채우는 런타임 월드 상태 */
const _grow = new THREE.Matrix4();
const _growM = new THREE.Matrix4();

export class HanyangWorld {
  readonly staticRoot = new THREE.Group();
  readonly dynamicRoot = new THREE.Group();
  interactables: Interactable[] = [];
  props: Destructible[] = [];
  stalls: StallSlot[] = [];
  barricades: Barricade[] = [];
  lights: LanternLight[] = [];
  doors: Door[] = [];
  wanderPoints: { x: number; z: number }[] = [];
  /** 사람들이 모여 머무는 자리 (우물가·나무 그늘·길모퉁이·문간·다리·골목) */
  hangouts: { x: number; z: number; fx: number; fz: number; kind: 'well' | 'shade' | 'corner' | 'doorstep' | 'bridge' | 'lane'; until: number }[] = [];
  bridges: { x0: number; x1: number; z0: number; z1: number; y: number }[] = [];
  stairs: { x: number; side: number; topZ: number; botZ: number }[] = [];
  bellPos = new THREE.Vector3();
  /** M2: 좌포도청 옥사 위치 (감방 = 로컬 z 1.3~2.6, x ±5.1, 살창 +Z) */
  oksa = { x: 0, z: 0, rot: 0, y: 0 };
  gateLeaves: THREE.Object3D[] = [];
  gateCollider: RAPIER.Collider | null = null;
  gateOpen = true;
  private gateAnim = 1;
  marketOpen = true;
  barricadesActive = false;
  private pointLights: THREE.PointLight[] = [];
  private nextId = 1;

  constructor(
    readonly physics: PhysicsWorld,
    readonly nav: NavGrid,
    readonly terrain: Terrain,
    readonly zones: Zones,
  ) {
    this.staticRoot.name = 'world_static';
    this.dynamicRoot.name = 'world_dynamic';
    for (let i = 0; i < 6; i++) {
      const l = new THREE.PointLight(0xffb566, 0, 14, 1.6);
      l.visible = false;
      this.pointLights.push(l);
      this.dynamicRoot.add(l);
    }
  }

  newId(): number {
    return this.nextId++;
  }

  /** 다리 위면 다리 상판, 아니면 지형 높이 */
  /** 집 출입(NPC 귀가)에는 쓰지 않고 실내 출입에만 쓰는 문 */
  readonly extraDoors: Door[] = [];
  interiorFloors: InteriorFloor[] = [];

  surfaceY(x: number, z: number, yHint = 0): number {
    if (this.interiorFloors.length) {
      let best = -Infinity;
      for (const f of this.interiorFloors) {
        if (yHint < f.y - 1.6) continue;
        const dx = x - f.ox, dz = z - f.oz, c = Math.cos(f.yaw), s = Math.sin(f.yaw);
        const lx = dx * c - dz * s, lz = dx * s + dz * c;
        if (lx >= f.x0 && lx <= f.x1 && lz >= f.z0 && lz <= f.z1 && f.y > best) best = f.y;
      }
      if (best > -Infinity) return best;
    }
    for (const b of this.bridges) {
      if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && yHint > b.y - 1.6) return b.y;
    }
    return this.terrain.floorAt(x, z);
  }

  addInteractable(i: Omit<Interactable, 'id'>): Interactable {
    const it = { ...i, id: this.newId() } as Interactable;
    this.interactables.push(it);
    return it;
  }

  /** 가장 가까운 상호작용 대상 */
  nearestInteractable(p: THREE.Vector3, maxDist = 2.4): Interactable | null {
    let best: Interactable | null = null;
    let bd = maxDist;
    for (const it of this.interactables) {
      if (!it.enabled) continue;
      const d = Math.hypot(it.x - p.x, it.z - p.z);
      if (d < Math.max(bd, 0) && d < it.radius + 0.6 && Math.abs(it.y - p.y) < 2.5) {
        bd = d;
        best = it;
      }
    }
    return best;
  }

  /** 부서질 때 알림 (수리꾼 호출) */
  onBroken: ((p: Destructible) => void) | null = null;

  /** 수리 끝: 원래대로 */
  restoreProp(p: Destructible): void {
    if (p.removed) return;
    p.alive = true;
    p.hp = p.hpMax;
    if (!p.hidden) this.setPropVisible(p, true);
  }

  /** 고치는 중: 아래부터 차오르는 모습 (충돌 없음) */
  setPropGrowth(p: Destructible, k: number): void {
    if (p.removed || p.alive || p.hidden) return;
    _grow.makeScale(1, Math.max(0.02, k), 1);
    _growM.multiplyMatrices(p.matrix, _grow);
    p.mesh.setMatrixAt(p.index, _growM);
    p.mesh.instanceMatrix.needsUpdate = true;
  }

  propById(id: number): Destructible | undefined {
    return this.props.find((p) => p.id === id);
  }

  /** 근처 파괴물 (원기둥 판정) */
  propsNear(x: number, z: number, r: number, cb: (p: Destructible) => void): void {
    for (const p of this.props) {
      if (!p.alive || p.hidden) continue;
      if (Math.abs(p.x - x) > r + 2 || Math.abs(p.z - z) > r + 2) continue;
      if (Math.hypot(p.x - x, p.z - z) < r + Math.max(p.half[0], p.half[2])) cb(p);
    }
  }

  private setPropVisible(p: Destructible, visible: boolean): void {
    if (visible) p.mesh.setMatrixAt(p.index, p.matrix);
    else p.mesh.setMatrixAt(p.index, ZERO);
    p.mesh.instanceMatrix.needsUpdate = true;
    p.collider?.setEnabled(visible);
    this.physics.markDirty();
    if (p.noNav) return;
    if (visible && !p.navBlocked) {
      this.nav.markOBB(p.x, p.z, p.half[0], p.half[2], p.yaw, 0.25, 1);
      p.navBlocked = true;
    } else if (!visible && p.navBlocked) {
      this.nav.markOBB(p.x, p.z, p.half[0], p.half[2], p.yaw, 0.25, -1);
      p.navBlocked = false;
    }
  }

  /** 파괴물 피해. 부서지면 true */
  damageProp(p: Destructible, dmg: number): boolean {
    if (!p.alive || p.hidden) return false;
    p.hp -= dmg;
    if (p.hp > 0) return false;
    p.alive = false;
    this.setPropVisible(p, false);
    this.onBroken?.(p);
    return true;
  }

  setMarketOpen(open: boolean): void {
    this.marketOpen = open;
    for (const p of this.props) {
      if (!p.market) continue;
      if (open) {
        p.hidden = false;
        p.alive = true;
        p.hp = p.hpMax;
        this.setPropVisible(p, true);
      } else {
        p.hidden = true;
        this.setPropVisible(p, false);
      }
    }
  }

  setGate(open: boolean): void {
    this.gateOpen = open;
    this.gateCollider?.setEnabled(!open);
    this.physics.markDirty();
  }

  setBarricades(on: boolean): void {
    if (on === this.barricadesActive) return;
    this.barricadesActive = on;
    for (const b of this.barricades) {
      b.active = on;
      b.obj.visible = on;
      b.collider?.setEnabled(on);
      this.physics.markDirty();
      this.nav.markOBB(b.x, b.z, 2.0, 0.45, b.yaw, 0.3, on ? 1 : -1);
    }
  }

  update(dt: number, focus: THREE.Vector3, night01: number, now: number): void {
    // 성문 여닫이 애니메이션
    this.gateAnim = damp(this.gateAnim, this.gateOpen ? 1 : 0, 2.2, dt);
    this.gateLeaves.forEach((leaf, i) => {
      leaf.rotation.y = (i % 2 === 0 ? 1 : -1) * (Math.PI / 2) * this.gateAnim;
    });
    // 무기 재생성
    for (const it of this.interactables) {
      if (!it.enabled && it.respawnAt && now >= it.respawnAt) {
        it.enabled = true;
        it.respawnAt = undefined;
        if (it.marker) it.marker.visible = true;
      }
      if (it.marker && it.enabled) it.marker.rotation.y += dt * 1.2;
    }
    // 밤 초롱 점광원: 가까운 6개만
    const lit = night01 > 0.35;
    if (!lit) {
      for (const l of this.pointLights) l.visible = false;
      return;
    }
    const near: { l: LanternLight; d: number }[] = [];
    for (const l of this.lights) {
      const d = (l.x - focus.x) ** 2 + (l.z - focus.z) ** 2;
      if (d < 70 * 70) near.push({ l, d });
    }
    near.sort((a, b) => a.d - b.d);
    for (let i = 0; i < this.pointLights.length; i++) {
      const pl = this.pointLights[i];
      const n = near[i];
      if (!n) {
        pl.visible = false;
        continue;
      }
      pl.visible = true;
      pl.position.set(n.l.x, n.l.y, n.l.z);
      pl.color.setHex(n.l.color);
      pl.distance = n.l.distance;
      pl.intensity = n.l.intensity * Math.min(1, (night01 - 0.35) * 3) * (0.92 + Math.sin(now * 9 + i) * 0.04);
    }
  }
}

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
