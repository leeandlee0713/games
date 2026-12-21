import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { IAssetRegistry, AssetParams } from '../../engine/assets/IAssetProvider';
import { G, type PhysicsWorld } from '../../engine/PhysicsWorld';
import { StaticBatcher, mergeObject } from '../../engine/StaticBatcher';
import type { NavGrid } from '../NavGrid';
import type { HanyangWorld, Interactable, Door, LanternLight } from '../HanyangWorld';
import { localToWorld } from '../../core/MathUtil';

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
      for (const c of ud.colliders ?? []) {
        if (c.tag === 'gate') continue;
        this.colliders.push(this.physics.addBoxLocal(obj.position, yaw, c.center, c.half, c.rot, G.STATIC, c.tag));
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
        this.doors.push({ x: wx, z: wz, yaw: yaw + d.yaw });
      }
    }
    for (const l of ud.lights ?? []) {
      const [wx, wz] = localToWorld(l.x, l.z, x, z, yaw);
      this.lights.push({ x: wx, y: y + l.y, z: wz, color: l.color, intensity: l.intensity, distance: l.distance });
    }
    return obj;
  }

  /** 담장 선 */
  wallLine(assetId: string, ax: number, az: number, bx: number, bz: number, h?: number, maxSeg = 12): void {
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
    }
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
      this.colliders.push(this.physics.addBox({ x, y: y + 1.5, z }, { x: r, y: 1.5, z: r }, undefined, G.STATIC, 'tree'));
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
    const g = this.batcher.build(name);
    for (const [id, list] of this.inst) {
      const tpl = this.template(id);
      if (!tpl || !list.length) continue;
      const mesh = new THREE.InstancedMesh(tpl.geometry, tpl.material, list.length);
      list.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      mesh.userData.sharedGeometry = true;
      g.add(mesh);
    }
    this.inst.clear();
    for (const e of this.extras) g.add(e);
    this.group = g;
    parent.add(g);
    this.world.doors.push(...this.doors);
    this.world.lights.push(...this.lights);
  }

  /** 모두 걷어냄 */
  dispose(nav: NavGrid | null, navMarked: boolean): void {
    for (const c of this.colliders) this.physics.removeCollider(c);
    this.colliders.length = 0;
    if (nav && navMarked) for (const m of this.nav) nav.markOBB(m.x, m.z, m.hw, m.hd, m.rot, 0, -1);
    const w = this.world;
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
