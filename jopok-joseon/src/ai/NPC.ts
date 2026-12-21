import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { NpcTypeDef } from '../core/types';
import type { RigLocomotion, RigStance, RigState } from '../engine/assets/IAssetProvider';
import { Actor, stanceOf } from '../gameplay/Actor';
import { angleDiff, clamp, damp, dampAngle, yawTo } from '../core/MathUtil';
import { rng } from '../core/Random';

export type NpcMode = 'ambient' | 'merchant' | 'patrol' | 'guard' | 'chase' | 'damo' | 'storm' | 'return';
export type Lod = 0 | 1 | 2;

export interface Brain {
  state: string;
  think(dt: number): void;
  onHurt?(from: Actor | null): void;
}

const _e = new THREE.Euler();

/** 군중·관헌 공통 NPC — 경로 이동, LOD 전환, 리그 상태 */
export class NPC extends Actor {
  lod: Lod = 2;
  mode: NpcMode;
  brain!: Brain;
  path: number[] | null = null;
  pathI = 0;
  goalX = 0;
  goalZ = 0;
  hasGoal = false;
  desiredSpeed = 0;
  speedNow = 0;
  thinkT = rng.next() * 0.2;
  spawnTime = 0;
  persistent = false;
  /** M4: 거점 배치 표식 등 */
  userData: Record<string, unknown> = {};
  /** 보호 시간: 이 시각 전에는 디스폰 안 함 */
  keepUntil = 0;
  barkT = 0;
  seesPlayer = false;
  lastSeenPlayer = -100;
  aimPitch = 0;
  aiming = false;
  drawProgress = 0;
  locoOverride: RigLocomotion | null = null;
  /** 멈춰 있을 때 취하는 자세 (AI 가 고름; null = 그냥 서 있기) */
  restPose: RigLocomotion | null = null;
  looted = false;
  stuckT = 0;
  private lastPos = new THREE.Vector3();
  variant: number;
  lantern: THREE.Object3D | null = null;
  /** 노점 상인: 좌판 id */
  stallIndex = -1;
  /** 순찰 경로 */
  route: [number, number][] = [];
  routeI = 0;
  guardYaw = 0;
  readonly home = new THREE.Vector3();
  wide = false;
  impostorIndex = -1;
  removed = false;

  constructor(
    private ctx: GameContext,
    id: number,
    type: string,
    def: NpcTypeDef,
    mode: NpcMode,
  ) {
    super(id, 'npc', type, def);
    this.mode = mode;
    this.variant = rng.int(0, Math.max(0, ctx.assets.variantCount(def.asset) - 1));
    const pool = def.weaponPool;
    const wid = pool && pool.length ? rng.pick(pool) : def.weapon;
    this.weapon = wid ? ctx.data.weapons[wid] ?? null : null;
    const [m0, m1] = def.money;
    this.money = Math.round(m0 + rng.next() * (m1 - m0));
    this.wide = !!def.mounted;
    if (def.mounted) this.radius = 0.7;
  }

  get def2(): NpcTypeDef {
    return this.def!;
  }

  // ───────────────────────── LOD ─────────────────────────

  setLod(lod: Lod): void {
    if (lod === this.lod) return;
    const ctx = this.ctx;
    if (lod === 0) {
      const rig = ctx.assets.createCharacter(this.def2.asset, this.variant);
      this.rig = rig;
      rig.root.position.copy(this.pos);
      rig.root.rotation.y = this.yaw;
      ctx.scene.add(rig.root);
      this.attachGear();
      if (this.dead) rig.play('death', { duration: 0.01 });
    } else if (this.lod === 0) {
      this.dropRig();
    }
    this.lod = lod;
  }

  private attachGear(): void {
    const rig = this.rig;
    if (!rig) return;
    const w = this.weapon;
    if (w?.asset) {
      const obj = this.ctx.assets.create(w.asset);
      obj.quaternion.setFromEuler(_e.set(w.grip.rot[0], w.grip.rot[1], w.grip.rot[2]));
      obj.position.set(w.grip.pos[0], w.grip.pos[1], w.grip.pos[2]).applyQuaternion(obj.quaternion);
      rig.attach(w.category === 'bow' ? 'handL' : 'handR', obj);
    }
    if (this.def2.lantern && w?.category !== 'bow') {
      const l = this.ctx.assets.create('prop_lantern', { handheld: true });
      l.scale.setScalar(0.55);
      rig.attach('handL', l);
      this.lantern = l;
    }
  }

  dropRig(): void {
    if (this.rig) {
      this.rig.root.removeFromParent();
      this.rig.dispose();
      this.rig = null;
    }
    this.lantern = null;
    if (this.collider) {
      this.ctx.physics.removeCollider(this.collider);
      this.collider = null;
    }
  }

  syncCollider(): void {
    if (!this.collider) return;
    const lying = this.isDowned(this.ctx.now);
    const half = this.def2.mounted ? 0.9 : 0.5;
    const r = this.def2.mounted ? 0.6 : 0.34;
    this.collider.setEnabled(!lying);
    this.collider.setTranslation({ x: this.pos.x, y: this.pos.y + half + r, z: this.pos.z });
  }

  // ───────────────────────── 이동 ─────────────────────────

  /** 목표 지점 지정 (경로 탐색) */
  goTo(x: number, z: number, speed: number): boolean {
    const ctx = this.ctx;
    this.desiredSpeed = speed;
    if (this.hasGoal && Math.hypot(x - this.goalX, z - this.goalZ) < 1.2 && this.path) return true;
    this.goalX = x;
    this.goalZ = z;
    this.hasGoal = true;
    if (ctx.nav.lineWalkable(this.pos.x, this.pos.z, x, z, this.wide)) {
      this.path = [x, z];
      this.pathI = 0;
      return true;
    }
    if (ctx.nav.searchesThisFrame > 6) {
      this.path = null;
      return false;
    }
    const p = ctx.nav.findPath(this.pos.x, this.pos.z, x, z, { wide: this.wide, maxExpand: this.lod === 0 ? 9000 : 4000 });
    this.path = p;
    this.pathI = 0;
    if (!p) this.hasGoal = false;
    return !!p;
  }

  stop(): void {
    this.path = null;
    this.hasGoal = false;
    this.desiredSpeed = 0;
  }

  get arrived(): boolean {
    return !this.path || this.pathI * 2 >= this.path.length;
  }

  faceTo(x: number, z: number, dt: number, rate = 8): void {
    this.yaw = dampAngle(this.yaw, yawTo(this.pos.x, this.pos.z, x, z), rate, dt);
  }

  /** 매 프레임(근거리) 또는 저빈도(중·원거리) 이동 적분 */
  integrate(dt: number): void {
    const ctx = this.ctx;
    const now = ctx.now;
    let vx = 0, vz = 0;
    const canMove = this.canAct(now) && !this.attack;
    let target = 0;
    if (canMove && this.path && this.pathI * 2 < this.path.length) {
      const tx = this.path[this.pathI * 2], tz = this.path[this.pathI * 2 + 1];
      const dx = tx - this.pos.x, dz = tz - this.pos.z;
      const d = Math.hypot(dx, dz);
      const last = (this.pathI + 1) * 2 >= this.path.length;
      if (d < (last ? 0.45 : 0.9)) {
        this.pathI++;
      } else {
        target = this.desiredSpeed;
        if (last && d < 2) target = Math.min(target, Math.max(0.8, d * 1.5));
        vx = (dx / d) * target;
        vz = (dz / d) * target;
        if (this.lod < 2) this.yaw = dampAngle(this.yaw, Math.atan2(dx, dz), 9, dt);
        else this.yaw = Math.atan2(dx, dz);
      }
    }
    this.speedNow = this.lod === 0 ? damp(this.speedNow, target, 8, dt) : target;
    const k = target > 0 ? this.speedNow / target : 0;
    let nx = this.pos.x + vx * k * dt + this.push.x * dt;
    let nz = this.pos.z + vz * k * dt + this.push.z * dt;
    this.push.multiplyScalar(Math.exp(-6 * dt));
    // 근거리: 서로 비켜서기 + 막힌 칸 회피
    if (this.lod === 0) {
      ctx.actors.query(nx, nz, 1.0, (o, d) => {
        if (o === this || o.dead || o.isDowned(now) || o.hidden) return;
        const min = this.radius + o.radius;
        if (d < min && d > 1e-3) {
          const f = ((min - d) / d) * (o.kind === 'player' ? 1 : 0.5);
          nx += (nx - o.pos.x) * f;
          nz += (nz - o.pos.z) * f;
        }
      });
    }
    if (!ctx.nav.walkable(nx, nz, this.wide) && ctx.nav.walkable(this.pos.x, this.pos.z, this.wide)) {
      if (ctx.nav.walkable(nx, this.pos.z, this.wide)) nz = this.pos.z;
      else if (ctx.nav.walkable(this.pos.x, nz, this.wide)) nx = this.pos.x;
      else {
        nx = this.pos.x;
        nz = this.pos.z;
      }
    }
    this.pos.x = nx;
    this.pos.z = nz;
    const gy = ctx.world.surfaceY(nx, nz, this.pos.y + 0.6);
    this.pos.y = this.lod === 0 ? damp(this.pos.y, gy, 18, dt) : gy;
    // 끼임 감지
    if (target > 0.5) {
      if (this.lastPos.distanceToSquared(this.pos) < (0.05 * dt * 60) ** 2) this.stuckT += dt;
      else this.stuckT = 0;
      if (this.stuckT > 1.5) {
        this.stuckT = 0;
        this.path = null;
        this.hasGoal = false;
        const w = ctx.nav.nearestWalkable(this.pos.x, this.pos.z, 4, this.wide);
        if (w) {
          this.pos.x = w.x;
          this.pos.z = w.z;
        }
      }
    }
    this.lastPos.copy(this.pos);
    ctx.actors.refresh(this);
    if (this.lod === 0) this.syncCollider();
  }

  /** 신분·직업에 맞는 쉬는 자세를 하나 고름 (talking: 누구와 이야기 중) */
  pickRestPose(talking = false): RigLocomotion | null {
    const d = this.def2;
    if (d.mounted || (d.role !== 'citizen' && d.role !== 'merchant' && d.role !== 'gang')) {
      // 포졸·군사: 무기를 든 채 서 있거나 가끔 뒷짐·허리에 손
      if (this.weapon) return null;
      return rng.pick<RigLocomotion | null>([null, 'rest_behind', 'rest_hips']);
    }
    if (talking && rng.chance(0.65)) return 'talk';
    const w: [RigLocomotion | null, number][] =
      d.role === 'gang'
        ? [['rest_cross', 4], ['rest_lean', 4], ['squat', 2], ['rest_hips', 2], ['rest_pipe', 1]]
        : d.social === 'yangban'
          ? d.female
            ? [['rest_front', 6], [null, 2], ['rest_behind', 1]]
            : [['rest_behind', 6], ['rest_pipe', 3], [null, 1], ['rest_front', 1]]
          : d.role === 'merchant'
            ? d.female
              ? [['squat', 3], ['sit_ground', 2], ['rest_front', 3], ['rest_hips', 1]]
              : [['rest_cross', 3], ['rest_hips', 3], ['rest_front', 1], ['squat', 1], ['rest_pipe', 1]]
            : d.female
              ? [['rest_front', 5], ['squat', 3], ['rest_hips', 1], ['kneel_work', 1], [null, 1]]
              : [['squat', 3], ['rest_cross', 2], ['rest_hips', 2], ['rest_lean', 2], ['rest_pipe', 2], ['sit_ground', 1], ['kneel_work', 1], ['rest_behind', 1], [null, 1]];
    let tot = 0;
    for (const [, k] of w) tot += k;
    let r = rng.next() * tot;
    for (const [pose, k] of w) {
      r -= k;
      if (r <= 0) return pose;
    }
    return null;
  }

  // ───────────────────────── 리그 ─────────────────────────

  updateRig(dt: number): void {
    const rig = this.rig;
    if (!rig) return;
    const now = this.ctx.now;
    let loco: RigLocomotion;
    if (this.dead) loco = 'dead';
    else if (this.isDowned(now)) loco = 'downed';
    else if (this.locoOverride) loco = this.locoOverride;
    else if (this.def2.mounted) loco = 'mounted';
    else if (this.speedNow > this.def2.run * 0.85 && this.speedNow > 5) loco = 'sprint';
    else if (this.speedNow > 2.6) loco = 'run';
    else if (this.speedNow > 0.2) loco = 'walk';
    else loco = this.targetId >= 0 || this.mode === 'chase' || this.attack ? 'idle' : this.restPose ?? 'idle';
    const st: RigState = {
      locomotion: loco,
      speed: this.speedNow,
      stance: this.rigStance(),
      aiming: this.aiming,
      aimPitch: this.aimPitch,
      blocking: this.blocking,
      drawProgress: this.drawProgress,
      lean: 0,
      lookYaw: 0,
    };
    rig.root.position.copy(this.pos);
    rig.root.rotation.y = this.yaw;
    rig.update(dt, st);
  }

  /** 싸울 때만 주먹·칼을 들어 올림 — 평소엔 팔을 내리고 (창·활·총은 든 자세 유지) */
  private rigStance(): RigStance {
    const fighting = this.targetId >= 0 || this.mode === 'chase' || !!this.attack || this.blocking || this.aiming;
    if (this.lantern && !fighting) return 'lantern';
    const st = stanceOf(this.weapon);
    if (fighting) return st;
    return st === 'fist' || st === 'blunt' || st === 'blade' || st === 'throw' ? 'none' : st;
  }

  bark(key: string, duration = 2.2, chance = 1): void {
    const ctx = this.ctx;
    if (this.barkT > ctx.now || !rng.chance(chance) || this.dead) return;
    const list = ctx.data.npc.barks[key];
    if (!list || !list.length) return;
    this.barkT = ctx.now + 4 + rng.next() * 4;
    ctx.bus.emit('bark', { actorId: this.id, text: rng.pick(list), duration });
  }

  distToPlayer(): number {
    const p = this.ctx.player.actor.pos;
    return Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
  }

  facingPlayer(limit = 0.5): boolean {
    const p = this.ctx.player.actor.pos;
    return Math.abs(angleDiff(yawTo(this.pos.x, this.pos.z, p.x, p.z), this.yaw)) < limit;
  }

  clampHp(): void {
    this.hp = clamp(this.hp, 0, this.hpMax);
  }
}
