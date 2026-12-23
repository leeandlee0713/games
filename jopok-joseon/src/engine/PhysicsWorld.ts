import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

/** 충돌 그룹 비트 */
export const G = {
  STATIC: 1,
  PLAYER: 2,
  NPC: 4,
  DEBRIS: 8,
  PROP: 16,
  GATE: 32,
  TRIGGER: 64,
} as const;

/** Rapier InteractionGroups: 상위 16비트 소속, 하위 16비트 필터 */
export const groups = (member: number, filter: number): number => ((member & 0xffff) << 16) | (filter & 0xffff);

export const WORLD_SOLID = G.STATIC | G.PROP | G.GATE;

/** 레이 필터에 더하면 지형(높이맵)은 건너뜀 — 비탈을 벽으로 보지 않게 (어떤 충돌체도 이 비트에 속하지 않음) */
export const NO_TERRAIN = 0x8000;

export interface RayHit {
  toi: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  collider: RAPIER.Collider;
}

export type Owner = { kind: 'actor'; id: number } | { kind: 'prop'; id: number } | { kind: 'static'; tag?: string } | { kind: 'debris' };

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

/** Rapier3D 래퍼 — 지형·건물(정적), 캐릭터(키네마틱 + 캐릭터 컨트롤러), 파편(동적) */
export class PhysicsWorld {
  readonly world: RAPIER.World;
  readonly R = RAPIER;
  private owners = new Map<number, Owner>();
  readonly fixedDt = 1 / 60;
  private debris: { mesh: THREE.Object3D; pos: THREE.Vector3; vel: THREE.Vector3; spin: THREE.Vector3; half: number; life: number; rest: boolean }[] = [];
  /** 충돌체가 새로 생겨 장면 질의 구조를 다시 만들어야 함 (지우거나 setSolid 로 끄고 켜는 것은 그냥 통함) */
  private dirty = true;
  /** setSolid 로 꺼 둔 충돌체의 원래 묶음 */
  private readonly muted = new Map<number, number>();
  /** 도성의 정적 충돌체 — 주인공이 멀리 나가면 재워서 질의 구조를 가볍게 함 */
  private city: RAPIER.Collider[] = [];
  private cityHalf = 0;
  private cityOn = true;

  private constructor() {
    this.world = new RAPIER.World({ x: 0, y: -20, z: 0 });
    this.world.timestep = this.fixedDt;
  }

  static async create(): Promise<PhysicsWorld> {
    await RAPIER.init();
    return new PhysicsWorld();
  }

  setOwner(c: RAPIER.Collider, o: Owner): void {
    this.owners.set(c.handle, o);
  }
  ownerOf(c: RAPIER.Collider | null | undefined): Owner | undefined {
    return c ? this.owners.get(c.handle) : undefined;
  }

  /** 정적 회전 상자 (중심·반크기·쿼터니언) */
  addBox(center: THREE.Vector3Like, half: THREE.Vector3Like, quat?: THREE.Quaternion, member: number = G.STATIC, tag?: string): RAPIER.Collider {
    const d = RAPIER.ColliderDesc.cuboid(Math.max(0.01, half.x), Math.max(0.01, half.y), Math.max(0.01, half.z))
      .setTranslation(center.x, center.y, center.z)
      .setCollisionGroups(groups(member, 0xffff))
      .setFriction(0.6);
    if (quat) d.setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });
    const c = this.world.createCollider(d);
    this.dirty = true;
    this.owners.set(c.handle, member === G.PROP ? { kind: 'prop', id: -1 } : { kind: 'static', tag });
    return c;
  }

  /** 로컬 회전(euler XYZ)이 있는 상자를 부모 변환(위치·yaw)과 합성해 추가 */
  addBoxLocal(
    parentPos: THREE.Vector3,
    parentYaw: number,
    center: [number, number, number],
    half: [number, number, number],
    rot: [number, number, number] | undefined,
    member: number = G.STATIC,
    tag?: string,
  ): RAPIER.Collider {
    const c = Math.cos(parentYaw), s = Math.sin(parentYaw);
    const wx = parentPos.x + center[0] * c + center[2] * s;
    const wz = parentPos.z - center[0] * s + center[2] * c;
    const wy = parentPos.y + center[1];
    _q.setFromAxisAngle(_up, parentYaw);
    if (rot && (rot[0] || rot[1] || rot[2])) {
      _e.set(rot[0], rot[1], rot[2], 'XYZ');
      _q.multiply(_q2.setFromEuler(_e));
    }
    return this.addBox({ x: wx, y: wy, z: wz }, { x: half[0], y: half[1], z: half[2] }, _q, member, tag);
  }

  addHeightfield(nrows: number, ncols: number, heights: Float32Array, size: number, center: THREE.Vector3Like): RAPIER.Collider {
    const d = RAPIER.ColliderDesc.heightfield(nrows, ncols, heights, { x: size, y: 1, z: size })
      .setTranslation(center.x, center.y, center.z)
      .setCollisionGroups(groups(G.STATIC, 0xffff))
      .setFriction(0.8);
    const c = this.world.createCollider(d);
    this.dirty = true;
    this.owners.set(c.handle, { kind: 'static', tag: 'terrain' });
    return c;
  }

  addTrimesh(vertices: Float32Array, indices: Uint32Array, tag = 'mesh'): RAPIER.Collider {
    const d = RAPIER.ColliderDesc.trimesh(vertices, indices).setCollisionGroups(groups(G.STATIC, 0xffff));
    const c = this.world.createCollider(d);
    this.dirty = true;
    this.owners.set(c.handle, { kind: 'static', tag });
    return c;
  }

  /** 캐릭터용 캡슐 (몸 중심 기준). 위치는 setTranslation 으로 직접 갱신 */
  createCapsule(halfHeight: number, radius: number, member: number, filter: number): RAPIER.Collider {
    const d = RAPIER.ColliderDesc.capsule(halfHeight, radius).setCollisionGroups(groups(member, filter));
    this.dirty = true;
    return this.world.createCollider(d);
  }

  createController(): RAPIER.KinematicCharacterController {
    const cc = this.world.createCharacterController(0.03);
    cc.setUp({ x: 0, y: 1, z: 0 });
    cc.setSlideEnabled(true);
    cc.enableAutostep(0.42, 0.18, false);
    cc.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    cc.setMinSlopeSlideAngle((58 * Math.PI) / 180);
    cc.enableSnapToGround(0.35);
    cc.setApplyImpulsesToDynamicBodies(true);
    return cc;
  }

  removeCollider(c: RAPIER.Collider): void {
    this.owners.delete(c.handle);
    this.muted.delete(c.handle);
    this.world.removeCollider(c, false);
  }

  /** 충돌체를 켜고 끔. 충돌 묶음만 바꾸므로 질의 구조를 다시 만들지 않아도 곧바로 통함 */
  setSolid(c: RAPIER.Collider | null | undefined, on: boolean): void {
    if (!c) return;
    const kept = this.muted.get(c.handle);
    if (on && kept !== undefined) {
      c.setCollisionGroups(kept);
      this.muted.delete(c.handle);
    } else if (!on && kept === undefined) {
      this.muted.set(c.handle, c.collisionGroups());
      c.setCollisionGroups(0);
    }
  }

  /** 도성을 다 지은 뒤: 지금까지의 충돌체(땅 빼고)를 도성 것으로 묶어 둠 */
  sealCity(half: number): void {
    this.cityHalf = half;
    this.city = [];
    this.world.colliders.forEach((c) => {
      const o = this.owners.get(c.handle);
      if (!(o?.kind === 'static' && o.tag === 'terrain')) this.city.push(c);
    });
  }

  /** 주인공 자리에 따라 도성 충돌체 (수만 개) 를 재우거나 깨움 */
  focus(x: number, z: number): void {
    if (!this.city.length) return;
    const d = Math.max(Math.abs(x), Math.abs(z)) - this.cityHalf;
    const on = this.cityOn ? d < 260 : d < 200;
    if (on === this.cityOn) return;
    this.cityOn = on;
    for (const c of this.city) if (c.isValid()) c.setEnabled(on);
    this.dirty = true;
  }

  /** 바뀐 것이 있으면 질의 구조를 지금 바로 맞춤 */
  flush(): void {
    if (!this.dirty) return;
    this.world.updateSceneQueries();
    this.dirty = false;
  }

  /** 레이캐스트. dir 은 정규화되어 있어야 함. filterMask: 맞힐 그룹들 */
  raycast(
    origin: THREE.Vector3Like,
    dir: THREE.Vector3Like,
    maxDist: number,
    filterMask: number = WORLD_SOLID,
    exclude?: RAPIER.Collider | null,
  ): RayHit | null {
    _ray.origin.x = origin.x;
    _ray.origin.y = origin.y;
    _ray.origin.z = origin.z;
    _ray.dir.x = dir.x;
    _ray.dir.y = dir.y;
    _ray.dir.z = dir.z;
    const hit = this.world.castRayAndGetNormal(
      _ray,
      maxDist,
      true,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      groups(0xffff, filterMask),
      exclude ?? undefined,
      undefined,
      filterMask & NO_TERRAIN ? this.notTerrain : undefined,
    );
    if (!hit) return null;
    const t = hit.timeOfImpact;
    return {
      toi: t,
      point: new THREE.Vector3(origin.x + dir.x * t, origin.y + dir.y * t, origin.z + dir.z * t),
      normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
      collider: hit.collider,
    };
  }

  private readonly notTerrain = (c: RAPIER.Collider): boolean => { const o = this.owners.get(c.handle); return !(o && o.kind === 'static' && o.tag === 'terrain'); };

  /** 가벼운 레이 (거리만) */
  rayDist(origin: THREE.Vector3Like, dir: THREE.Vector3Like, maxDist: number, filterMask: number = WORLD_SOLID, exclude?: RAPIER.Collider | null): number {
    _ray.origin.x = origin.x;
    _ray.origin.y = origin.y;
    _ray.origin.z = origin.z;
    _ray.dir.x = dir.x;
    _ray.dir.y = dir.y;
    _ray.dir.z = dir.z;
    const hit = this.world.castRay(_ray, maxDist, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups(0xffff, filterMask), exclude ?? undefined, undefined, filterMask & NO_TERRAIN ? this.notTerrain : undefined);
    return hit ? hit.timeOfImpact : Infinity;
  }

  /** 위에서 아래로 쏴서 바닥 높이 */
  groundY(x: number, z: number, fromY: number, maxDrop = 60, filterMask: number = G.STATIC | G.PROP): number | null {
    const d = this.rayDist({ x, y: fromY, z }, _down, maxDrop, filterMask);
    return d === Infinity ? null : fromY - d;
  }

  /** 시야선 확인 (막히면 false) */
  lineOfSight(a: THREE.Vector3Like, b: THREE.Vector3Like, filterMask: number = G.STATIC | G.GATE): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.01) return true;
    _dir.set(dx / len, dy / len, dz / len);
    return this.rayDist(a, _dir, len - 0.05, filterMask) === Infinity;
  }

  /** 파편 (작은 상자) — 가벼운 자체 탄도 계산, 일정 시간 후 제거 */
  spawnDebris(mesh: THREE.Object3D, pos: THREE.Vector3, vel: THREE.Vector3, half: number, life = 6): void {
    if (this.debris.length > 80) {
      const old = this.debris.shift()!;
      old.mesh.removeFromParent();
    }
    mesh.position.copy(pos);
    this.debris.push({
      mesh,
      pos: pos.clone(),
      vel: vel.clone(),
      spin: new THREE.Vector3((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12),
      half,
      life,
      rest: false,
    });
  }

  /**
   * 정적 세계만 있으므로 Rapier step 은 돌리지 않음 (수만 개 정적 충돌체의 광역 단계 비용 회피).
   * 캐릭터 컨트롤러·레이캐스트용 장면 질의 구조는 충돌체가 새로 생긴 프레임에만 갱신.
   */
  step(dt: number): void {
    this.flush();
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt;
      if (!d.rest) {
        d.vel.y -= 20 * dt;
        const len = d.vel.length() * dt;
        if (len > 1e-4) {
          _dir.copy(d.vel).normalize();
          const hit = this.raycast(d.pos, _dir, len + d.half, G.STATIC | G.PROP);
          if (hit) {
            d.pos.copy(hit.point).addScaledVector(hit.normal, d.half);
            const vn = d.vel.dot(hit.normal);
            d.vel.addScaledVector(hit.normal, -1.3 * vn).multiplyScalar(0.55);
            d.spin.multiplyScalar(0.6);
            if (d.vel.lengthSq() < 0.6 && hit.normal.y > 0.5) d.rest = true;
          } else d.pos.addScaledVector(d.vel, dt);
        }
        d.mesh.position.copy(d.pos);
        d.mesh.rotation.x += d.spin.x * dt;
        d.mesh.rotation.y += d.spin.y * dt;
        d.mesh.rotation.z += d.spin.z * dt;
      }
      if (d.life <= 0 || d.pos.y < -40) {
        d.mesh.removeFromParent();
        this.debris.splice(i, 1);
      }
    }
  }

  get bodyCount(): number {
    return this.world.colliders.len();
  }
}

const _up = new THREE.Vector3(0, 1, 0);
const _down = { x: 0, y: -1, z: 0 };
const _dir = new THREE.Vector3();
const _q2 = new THREE.Quaternion();
const _ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
