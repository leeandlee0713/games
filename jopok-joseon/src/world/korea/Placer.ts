import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { IAssetRegistry, AssetParams } from '../../engine/assets/IAssetProvider';
import { G, type PhysicsWorld } from '../../engine/PhysicsWorld';
import { StaticBatcher, mergeObject } from '../../engine/StaticBatcher';
import type { NavGrid } from '../NavGrid';
import type { HanyangWorld, Interactable, Door, LanternLight, Destructible } from '../HanyangWorld';
import { localToWorld } from '../../core/MathUtil';
import { finish } from '../../core/Steps';
import { TreeField, farTemplate } from '../TreeField';

type AssetUD = {
  footprint?: [number, number];
  colliders?: { center: [number, number, number]; half: [number, number, number]; rot?: [number, number, number]; tag?: string }[];
  doors?: { x: number; z: number; yaw: number; kind?: string }[];
  lights?: { x: number; y: number; z: number; color: number; intensity: number; distance: number }[];
};

export interface NavMark {
  x: number;
  z: number;
  hw: number;
  hd: number;
  rot: number;
}

/** 인스턴스 원형 (나무 등) — 에셋마다 한 번만 병합해 공유 */
const templates = new Map<string, { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[]; half: [number, number, number] } | null>();
export function clearTemplates(): void {
  templates.clear();
}

export interface BreakSpec { hp: number; material: 'wood' | 'ceramic' | 'straw'; color: number }

/** 고을·마을 부서지는 물건 */
export const BRK = {
  stall: { hp: 26, material: 'wood', color: 0x8a6a42 },
  sack: { hp: 10, material: 'straw', color: 0xb89a66 },
  jar: { hp: 8, material: 'ceramic', color: 0x6a4a30 },
  jangdok: { hp: 20, material: 'ceramic', color: 0x5a3a22 },
  rice: { hp: 14, material: 'straw', color: 0xc2a160 },
  wood: { hp: 18, material: 'wood', color: 0x7a5a3a },
  baskets: { hp: 6, material: 'straw', color: 0xb89a66 },
} satisfies Record<string, BreakSpec>;

/**
 * 한 덩어리(청크·거점)의 배치 기록: 화면 묶음·충돌체·내비 막힘·문·조명·상호작용을
 * 모아 두었다가 한꺼번에 걷어낼 수 있게 합니다.
 */
export class Placer {
  readonly batcher = new StaticBatcher(250);
  readonly colliders: RAPIER.Collider[] = [];
  readonly nav: NavMark[] = [];
  readonly doors: Door[] = [];
  readonly lights: LanternLight[] = [];
  readonly interactables: Interactable[] = [];
  readonly wander: { x: number; z: number }[] = [];
  readonly extras: THREE.Object3D[] = [];
  private inst = new Map<string, THREE.Matrix4[]>();
  /** 부서지는 물건 (말에 치이거나 맞으면 깨지고, 장정들이 와서 고침) */
  private brk = new Map<string, { params: AssetParams; list: { x: number; y: number; z: number; yaw: number; scale: number; spec: BreakSpec }[] }>();
  readonly props: Destructible[] = [];
  private brkMeshes: THREE.InstancedMesh[] = [];
  /** 충돌체는 마지막에 한꺼번에 만듦 (여러 프레임에 나눠 짓는 동안 질의 구조를 자꾸 새로 만들지 않게) */
  private solids: (() => RAPIER.Collider)[] = [];
  group: THREE.Group | null = null;

  constructor(
    private assets: IAssetRegistry,
    private physics: PhysicsWorld,
    private world: HanyangWorld,
    readonly heightAt: (x: number, z: number) => number,
  ) {}

  has(id: string): boolean {
    return !!this.assets.entry(id);
  }

  footY(x: number, z: number, w: number, d: number, yaw: number): number {
    let h = this.heightAt(x, z);
    for (const [lx, lz] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]) {
      const [wx, wz] = localToWorld(lx, lz, x, z, yaw);
      h = Math.max(h, this.heightAt(wx, wz));
    }
    return h;
  }

  /** 에셋 배치 (시각·충돌·내비·문·조명) */
  place(assetId: string, x: number, z: number, yaw: number, params: AssetParams = {}, opts: { y?: number; collide?: boolean; homes?: boolean; sink?: number } = {}): THREE.Object3D | null {
    if (!this.has(assetId)) return null;
    const obj = this.assets.create(assetId, params);
    const ud = obj.userData as AssetUD;
    const fp = ud.footprint ?? [(params.w as number) ?? 4, (params.d as number) ?? 4];
    const y = opts.y ?? this.footY(x, z, fp[0], fp[1], yaw) - (opts.sink ?? 0.05);
    obj.position.set(x, y, z);
    obj.rotation.y = yaw;
    this.batcher.add(obj);
    if (opts.collide !== false) {
      const at = new THREE.Vector3(x, y, z);
      for (const c of ud.colliders ?? []) {
        if (c.tag === 'gate') continue;
        this.solids.push(() => this.physics.addBoxLocal(at, yaw, c.center, c.half, c.rot, G.STATIC, c.tag));
        const tilted = c.rot && (Math.abs(c.rot[0]) > 0.01 || Math.abs(c.rot[2]) > 0.01);
        const tag = c.tag ?? 'solid';
        if (tilted || (tag !== 'solid' && tag !== 'floor')) continue;
        const bottom = c.center[1] - c.half[1], top = c.center[1] + c.half[1];
        if (bottom > 0.7 || top < 0.3) continue;
        const [wx, wz] = localToWorld(c.center[0], c.center[2], x, z, yaw);
        this.nav.push({ x: wx, z: wz, hw: c.half[0] + 0.3, hd: c.half[2] + 0.3, rot: yaw + (c.rot?.[1] ?? 0) });
      }
    }
    if (opts.homes !== false) {
      for (const d of ud.doors ?? []) {
        if (d.kind === 'gate') continue;
        const [wx, wz] = localToWorld(d.x, d.z, x, z, yaw);
        this.doors.push({ x: wx, z: wz, yaw: yaw + d.yaw, asset: assetId, kind: d.kind, b: { x, z, yaw, w: fp[0], d: fp[1] } });
      }
    }
    for (const l of ud.lights ?? []) {
      const [wx, wz] = localToWorld(l.x, l.z, x, z, yaw);
      this.lights.push({ x: wx, y: y + l.y, z: wz, color: l.color, intensity: l.intensity, distance: l.distance, decay: 1.6 });
    }
    return obj;
  }

  /** 바닥·벽 충돌 상자 하나 */
  solid(center: THREE.Vector3Like, half: THREE.Vector3Like, quat: THREE.Quaternion | undefined, tag: string): void {
    this.solids.push(() => this.physics.addBox(center, half, quat, G.STATIC, tag));
  }

  /** 담장 선 */
  wallLine(assetId: string, ax: number, az: number, bx: number, bz: number, h?: number, maxSeg = 12): void {
    finish(this.wallSteps(assetId, ax, az, bx, bz, h, maxSeg));
  }

  /** 담장 선을 토막마다 쉬어 가며 놓음 */
  *wallSteps(assetId: string, ax: number, az: number, bx: number, bz: number, h?: number, maxSeg = 12): Generator<void> {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.6) return;
    const n = Math.max(1, Math.ceil(len / maxSeg));
    const yaw = Math.atan2(-(bz - az), bx - ax);
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n;
      const sx = ax + (bx - ax) * t0, sz = az + (bz - az) * t0;
      const ex = ax + (bx - ax) * t1, ez = az + (bz - az) * t1;
      const mx = (sx + ex) / 2, mz = (sz + ez) / 2;
      const y = Math.min(this.heightAt(sx, sz), this.heightAt(ex, ez), this.heightAt(mx, mz)) - 0.15;
      this.place(assetId, mx, mz, yaw, { length: len / n + 0.02, h }, { y, homes: false });
      yield;
    }
  }

  /** 부서지는 물건 배치 (모양이 같은 것끼리 한 덩어리로 그림) */
  breakable(assetId: string, x: number, z: number, yaw: number, spec: BreakSpec, params: AssetParams = {}, scale = 1): void {
    if (!this.has(assetId)) return;
    const key = `${assetId}@${JSON.stringify(params)}`;
    let e = this.brk.get(key);
    if (!e) this.brk.set(key, (e = { params, list: [] }));
    const he = this.assets.entry(assetId)?.transform?.colliderHalfExtents ?? [0.5, 0.5, 0.5];
    const y = this.footY(x, z, he[0] * 2 * scale, he[2] * 2 * scale, yaw) - 0.04;
    e.list.push({ x, y, z, yaw, scale, spec });
  }

  /** 부서지는 물건의 모양을 종류마다 하나씩 만듦 */
  private *breakableMeshes(g: THREE.Object3D): Generator<void> {
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    for (const [key, e] of this.brk) {
      const assetId = key.slice(0, key.indexOf('@'));
      const merged = mergeObject(this.assets.create(assetId, e.params));
      if (!merged || !e.list.length) continue;
      const mesh = new THREE.InstancedMesh(merged.geometry, merged.materials.length === 1 ? merged.materials[0] : merged.materials, e.list.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const he = this.assets.entry(assetId)?.transform?.colliderHalfExtents ?? [0.5, 0.5, 0.5];
      e.list.forEach((it, i) => {
        q.setFromAxisAngle(up, it.yaw);
        const m4 = new THREE.Matrix4().compose(new THREE.Vector3(it.x, it.y, it.z), q, new THREE.Vector3(it.scale, it.scale, it.scale));
        mesh.setMatrixAt(i, m4);
        const half: [number, number, number] = [he[0] * it.scale, he[1] * it.scale, he[2] * it.scale];
        this.solids.push(() => {
          const collider = this.physics.addBoxLocal(new THREE.Vector3(it.x, it.y, it.z), it.yaw, [0, half[1], 0], half, undefined, G.PROP, assetId);
          const d: Destructible = {
            id: this.world.newId(), assetId, x: it.x, y: it.y, z: it.z, yaw: it.yaw, half,
            hp: it.spec.hp, hpMax: it.spec.hp, alive: true, material: it.spec.material, color: it.spec.color,
            collider, mesh, index: i, matrix: m4, market: false, hidden: false, navBlocked: false, noNav: true,
          };
          this.physics.setOwner(collider, { kind: 'prop', id: d.id });
          this.props.push(d);
          return collider;
        });
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.brkMeshes.push(mesh);
      g.add(mesh);
      yield;
    }
    this.brk.clear();
  }

  /** 인스턴스 (나무·바위). collide = 줄기 충돌 */
  instance(assetId: string, x: number, z: number, yaw: number, scale: number, collide: boolean, yOff = 0): void {
    if (!this.has(assetId)) return;
    let list = this.inst.get(assetId);
    if (!list) this.inst.set(assetId, (list = []));
    const y = this.heightAt(x, z) + yOff;
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(scale, scale, scale));
    list.push(m);
    if (collide) {
      const tpl = this.template(assetId);
      const r = Math.min(0.6, (tpl?.half[0] ?? 0.4) * 0.25 * scale + 0.15);
      this.solid({ x, y: y + 1.5, z }, { x: r, y: 1.5, z: r }, undefined, 'tree');
      this.nav.push({ x, z, hw: r + 0.2, hd: r + 0.2, rot: 0 });
    }
  }

  private template(assetId: string): { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[]; half: [number, number, number] } | null {
    if (templates.has(assetId)) return templates.get(assetId)!;
    const obj = this.assets.create(assetId);
    const merged = mergeObject(obj);
    const he = this.assets.entry(assetId)?.transform?.colliderHalfExtents ?? [0.5, 0.5, 0.5];
    const t = merged ? { geometry: merged.geometry, material: merged.materials.length === 1 ? merged.materials[0] : merged.materials, half: he as [number, number, number] } : null;
    templates.set(assetId, t);
    return t;
  }

  addInteractable(i: Omit<Interactable, 'id'>): Interactable {
    const it = this.world.addInteractable(i);
    this.interactables.push(it);
    return it;
  }

  /** 모은 것을 장면·월드에 붙임 */
  commit(parent: THREE.Object3D, name: string): void {
    finish(this.commitSteps(parent, name));
  }

  /** commit 을 덩어리마다 쉬어 가며 함 — 장면·월드에 붙이는 일은 마지막 걸음에 한꺼번에 */
  *commitSteps(parent: THREE.Object3D, name: string): Generator<void> {
    const g = yield* this.batcher.buildSteps(name);
    for (const [id, list] of this.inst) {
      const tpl = this.template(id);
      if (!tpl || !list.length) continue;
      const far = farTemplate(this.assets, id);
      if (far) {
        const f = new TreeField(tpl, far, list, id);
        g.add(f.group);
        yield;
        continue;
      }
      const mesh = new THREE.InstancedMesh(tpl.geometry, tpl.material, list.length);
      list.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      mesh.userData.sharedGeometry = true;
      g.add(mesh);
      yield;
    }
    this.inst.clear();
    yield* this.breakableMeshes(g);
    for (const e of this.extras) g.add(e);
    // 여기서부터는 한 번에
    for (const make of this.solids) this.colliders.push(make());
    this.solids.length = 0;
    this.world.props.push(...this.props);
    this.group = g;
    parent.add(g);
    this.world.doors.push(...this.doors);
    this.world.lights.push(...this.lights);
  }

  /** 모두 걷어냄 */
  dispose(nav: NavGrid | null, navMarked: boolean): void {
    for (const c of this.colliders) this.physics.removeCollider(c);
    this.colliders.length = 0;
    this.solids.length = 0;
    if (nav && navMarked) for (const m of this.nav) nav.markOBB(m.x, m.z, m.hw, m.hd, m.rot, 0, -1);
    const w = this.world;
    if (this.props.length) {
      for (const d of this.props) d.removed = true;
      w.props = w.props.filter((d) => !d.removed);
      this.props.length = 0;
      for (const m of this.brkMeshes) m.geometry.dispose();
      this.brkMeshes.length = 0;
    }
    if (this.doors.length) {
      const s = new Set(this.doors);
      w.doors = w.doors.filter((d) => !s.has(d));
    }
    if (this.lights.length) {
      const s = new Set(this.lights);
      w.lights = w.lights.filter((d) => !s.has(d));
    }
    if (this.interactables.length) {
      const s = new Set(this.interactables);
      for (const it of this.interactables) it.marker?.removeFromParent();
      w.interactables = w.interactables.filter((d) => !s.has(d));
    }
    if (this.group) {
      this.group.removeFromParent();
      this.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.userData.merged) m.geometry.dispose();
        if ((m as unknown as THREE.InstancedMesh).isInstancedMesh) (m as unknown as THREE.InstancedMesh).dispose();
      });
      this.group = null;
    }
  }
}
