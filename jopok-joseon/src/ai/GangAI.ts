import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { Actor } from '../gameplay/Actor';
import { angleDiff, yawTo } from '../core/MathUtil';
import { rng } from '../core/Random';
import type { Brain, NPC } from './NPC';
import { canSee } from './Perception';

/**
 * 세력 조직원·싸움꾼 두뇌 (M3)
 * - patrol: 구역 안을 어슬렁거림
 * - guard: 거점 자리를 지킴
 * - ambush: 플레이어에게 몰려옴 (적대 세력 매복)
 * - assist: 플레이어 곁을 따르며 쫓아오는 포졸과 싸움 (우호 세력 지원·내 사람)
 * - brawl: 정해진 판 안에서 상대편과 싸움 (석전·유곽쟁웅)
 * - escort: 주어진 지점(수레 등)을 따라감
 */
export type GangTask = 'patrol' | 'guard' | 'ambush' | 'assist' | 'brawl' | 'escort';

export interface GangOpts {
  task: GangTask;
  /** 같은 편 표지 (세력 id, 'east'·'west', 'player' 등) */
  side: string;
  /** 지금 플레이어를 적으로 보는가 */
  hostileToPlayer: () => boolean;
  /** 이 행위자를 공격 대상으로 보는가 (플레이어 제외) */
  isEnemy: (a: Actor) => boolean;
  /** 순찰·싸움 중심과 반경 */
  anchorX: number;
  anchorZ: number;
  radius: number;
  /** 돌팔매꾼 (석전) */
  thrower?: boolean;
  /** 호위 대상 위치 */
  escortPos?: () => { x: number; z: number } | null;
  /** 같은 편이 맞았을 때 주변에 알림 */
  onAlarm?: (npc: NPC, from: Actor) => void;
}

const RECOGNIZE = 22;

export class GangAI implements Brain {
  state = 'idle';
  private t = 0;
  private retargetT = rng.next() * 0.4;
  private fightUntil = 0;
  /** 플레이어가 먼저 건드림: 이 시각까지 적대 */
  provokedUntil = 0;
  private stoneCd = 1 + rng.next() * 2;

  constructor(private ctx: GameContext, private npc: NPC, public o: GangOpts) {
    npc.mode = 'guard';
    if (o.task === 'guard') npc.guardYaw = npc.yaw;
  }

  get side(): string {
    return this.o.side;
  }

  provoke(seconds: number): void {
    this.provokedUntil = Math.max(this.provokedUntil, this.ctx.now + seconds);
  }

  hostile(): boolean {
    return this.ctx.now < this.provokedUntil || this.o.hostileToPlayer();
  }

  onHurt(from: Actor | null): void {
    const n = this.npc;
    if (n.dead || !from) return;
    if (from.kind === 'player') this.provoke(45);
    else if (from.kind === 'npc' && (from as NPC).brain instanceof GangAI && ((from as NPC).brain as GangAI).side === this.o.side) return;
    n.targetId = from.id;
    this.fightUntil = this.ctx.now + 30;
    this.state = 'fight';
    this.o.onAlarm?.(n, from);
  }

  /** 같은 편 알림을 받음 */
  alarm(from: Actor): void {
    const n = this.npc;
    if (n.dead || n.isDowned(this.ctx.now)) return;
    if (from.kind === 'player') this.provoke(45);
    if (n.targetId < 0 || this.state !== 'fight') {
      n.targetId = from.id;
      this.fightUntil = this.ctx.now + 30;
      this.state = 'fight';
    }
  }

  private validTarget(a: Actor | undefined, maxD: number): a is Actor {
    const ctx = this.ctx;
    if (!a || a.dead || a.hidden || a.isDowned(ctx.now)) return false;
    if ((a as NPC).removed) return false;
    if (a.kind === 'player' && !this.hostile()) return false;
    return Math.hypot(a.pos.x - this.npc.pos.x, a.pos.z - this.npc.pos.z) < maxD;
  }

  private findTarget(): Actor | null {
    const ctx = this.ctx;
    const n = this.npc;
    const player = ctx.player.actor;
    const o = this.o;
    if (this.hostile() && !ctx.prison.jailed && (!ctx.vehicles.active || ctx.now < this.provokedUntil)) {
      const dp = n.distToPlayer();
      const range = o.task === 'ambush' || ctx.now < this.provokedUntil ? 40 : RECOGNIZE;
      if (dp < 3.5 || (dp < range && canSee(ctx, n, player, o.task === 'ambush' ? 1.6 : 1))) return player;
    }
    let best: Actor | null = null;
    let bd = o.task === 'brawl' ? 40 : 18;
    ctx.actors.query(n.pos.x, n.pos.z, bd, (a, d) => {
      if (a === n || a.kind === 'player' || a.dead || a.hidden || a.isDowned(ctx.now)) return;
      if (!o.isEnemy(a)) return;
      if (d < bd) {
        bd = d;
        best = a;
      }
    });
    return best;
  }

  think(dt: number): void {
    const ctx = this.ctx;
    const n = this.npc;
    const now = ctx.now;
    n.locoOverride = null;
    if (n.dead) {
      n.stop();
      return;
    }
    if (n.isDowned(now)) {
      n.stop();
      this.state = 'down';
      return;
    }
    this.t -= dt;
    this.stoneCd -= dt;
    this.retargetT -= dt;
    if (this.retargetT <= 0) {
      this.retargetT = 0.45 + rng.next() * 0.25;
      const cur = ctx.actors.get(n.targetId);
      const keep = this.validTarget(cur, this.o.task === 'brawl' ? 45 : 32) && now < this.fightUntil;
      if (!keep) {
        n.targetId = -1;
        const t = this.findTarget();
        if (t) {
          if (n.targetId !== t.id && this.state !== 'fight') n.bark(t.kind === 'player' ? 'gang_hostile' : n.def2.barks, 2, 0.5);
          n.targetId = t.id;
          this.fightUntil = now + 25;
          this.state = 'fight';
        } else if (this.state === 'fight') {
          this.state = 'idle';
          this.t = 0;
        }
      }
    }
    if (this.state === 'fight' && n.targetId >= 0) {
      const tgt = ctx.actors.get(n.targetId);
      if (tgt) {
        this.fight(tgt, dt);
        return;
      }
    }
    this.doTask(dt);
  }

  private fight(tgt: Actor, dt: number): void {
    const ctx = this.ctx;
    const n = this.npc;
    const d = Math.hypot(tgt.pos.x - n.pos.x, tgt.pos.z - n.pos.z);
    // 판 밖으로 너무 멀리 쫓지 않음
    if (this.o.task === 'brawl' || this.o.task === 'guard') {
      const fromAnchor = Math.hypot(n.pos.x - this.o.anchorX, n.pos.z - this.o.anchorZ);
      if (fromAnchor > this.o.radius + 25 && tgt.kind !== 'player') {
        n.targetId = -1;
        this.state = 'idle';
        return;
      }
    }
    // 돌팔매
    if (this.o.thrower && d > 5 && d < 24 && this.stoneCd <= 0) {
      this.stoneCd = 2.2 + rng.next() * 2.6;
      n.stop();
      n.faceTo(tgt.pos.x, tgt.pos.z, dt, 20);
      const w = ctx.data.weapons['stone'];
      if (w?.ranged) {
        const origin = n.pos.clone();
        origin.y += 1.5;
        const target = tgt.chest.clone();
        const dir = target.clone();
        ctx.projectiles.ballistic(origin, target, w.ranged.speedMax * 0.8, w.ranged.gravity, dir);
        dir.normalize();
        const spread = 0.07;
        dir.x += (rng.next() - 0.5) * spread;
        dir.y += (rng.next() - 0.5) * spread;
        dir.z += (rng.next() - 0.5) * spread;
        dir.normalize();
        n.yaw = Math.atan2(dir.x, dir.z);
        n.rig?.play('throw', { duration: 0.42 });
        ctx.audio.stoneThrow(origin);
        ctx.projectiles.fire(n, w, origin, dir, 0.8);
        if (rng.chance(0.25)) n.bark(n.def2.barks, 1.6);
      }
      return;
    }
    const w = n.weapon ?? ctx.data.weapons['fist'];
    const range = (w.light?.[0]?.range ?? 1.3) * 0.9;
    if (d > range) {
      n.goTo(tgt.pos.x, tgt.pos.z, n.def2.run);
      return;
    }
    n.stop();
    n.faceTo(tgt.pos.x, tgt.pos.z, dt, 12);
    const facing = Math.abs(angleDiff(yawTo(n.pos.x, n.pos.z, tgt.pos.x, tgt.pos.z), n.yaw)) < 0.6;
    if (n.attackCooldown <= 0 && facing && !n.attack) {
      ctx.combat.startMelee(n, rng.chance(0.25));
      const [c0, c1] = n.def2.attackCooldown;
      n.attackCooldown = c0 + rng.next() * (c1 - c0);
    }
  }

  private doTask(dt: number): void {
    const ctx = this.ctx;
    const n = this.npc;
    const o = this.o;
    const player = ctx.player.actor;
    switch (o.task) {
      case 'guard': {
        const d = Math.hypot(n.pos.x - o.anchorX, n.pos.z - o.anchorZ);
        if (d > 1.5) n.goTo(o.anchorX, o.anchorZ, n.def2.walk * 1.3);
        else {
          n.stop();
          n.yaw += Math.sin(ctx.now * 0.3 + n.id) * 0.002;
          if (n.distToPlayer() < 5 && !this.hostile()) n.faceTo(player.pos.x, player.pos.z, dt, 2);
          // 지키는 동안 이따금 자세를 바꿈 (적이 다가오면 일어섬)
          if (this.hostile() && n.distToPlayer() < 12) n.restPose = null;
          else if (this.t <= 0) {
            this.t = 10 + rng.next() * 15;
            n.restPose = n.pickRestPose(rng.chance(0.2));
          }
        }
        break;
      }
      case 'ambush': {
        const dp = n.distToPlayer();
        if (dp > 6) n.goTo(player.pos.x, player.pos.z, n.def2.run * 0.9);
        else n.stop();
        break;
      }
      case 'assist': {
        const dp = n.distToPlayer();
        if (dp > 7) n.goTo(player.pos.x + Math.sin(n.id) * 2.5, player.pos.z + Math.cos(n.id) * 2.5, dp > 14 ? n.def2.run : n.def2.walk * 1.6);
        else if (dp < 3) n.stop();
        break;
      }
      case 'escort': {
        const p = o.escortPos?.();
        if (!p) {
          n.stop();
          break;
        }
        const side = (n.id % 2 ? 1 : -1) * 2.2;
        const tx = p.x + side, tz = p.z - ((n.id % 3) - 1) * 2.5;
        const d = Math.hypot(n.pos.x - tx, n.pos.z - tz);
        if (d > 1.2) n.goTo(tx, tz, d > 6 ? n.def2.run : n.def2.walk * 1.4);
        else n.stop();
        break;
      }
      case 'patrol':
      case 'brawl': {
        if (this.state !== 'walk' && this.state !== 'idle') this.state = 'idle';
        if (this.state === 'walk' && n.arrived) {
          this.state = 'idle';
          this.t = 2 + rng.next() * 6;
          n.stop();
          n.restPose = n.pickRestPose(o.task === 'brawl' ? false : rng.chance(0.3));
          if (n.restPose === 'squat' || n.restPose === 'sit_ground') this.t += 5 + rng.next() * 6;
          if (rng.chance(0.12)) n.bark(this.hostile() ? n.def2.barks : 'gang_friendly', 2, 0.6);
        }
        if (this.state === 'idle' && this.t <= 0) {
          const r = o.task === 'brawl' ? Math.min(8, o.radius) : o.radius;
          const w = ctx.nav.nearestWalkable(o.anchorX + rng.range(-r, r), o.anchorZ + rng.range(-r, r), 6);
          if (w && n.goTo(w.x, w.z, o.task === 'brawl' ? n.def2.run * 0.6 : n.def2.walk)) this.state = 'walk';
          else this.t = 1.5;
        }
        break;
      }
    }
  }
}

const _sv = new THREE.Vector3();
const _scr = new THREE.Vector2();

/** 조직원 하나를 GangAI 로 생성 (지속 NPC — 직접 치워야 함) */
export function spawnGang(ctx: GameContext, type: string, x: number, z: number, o: GangOpts): NPC | null {
  const n = ctx.npcs.spawn(type, x, z, 'guard');
  if (!n) return null;
  n.persistent = true;
  const b = new GangAI(ctx, n, o);
  n.brain = b;
  n.onHurt = (f) => b.onHurt(f);
  return n;
}

/** 플레이어 눈에 안 띄는 생성 자리 (중심 cx,cz 에서 rMin~rMax, rect 안) */
export function hiddenSpot(
  ctx: GameContext,
  cx: number,
  cz: number,
  rMin: number,
  rMax: number,
  rect?: [number, number, number, number],
  minFromPlayer = 30,
): { x: number; z: number } | null {
  const p = ctx.player.actor.pos;
  for (let i = 0; i < 14; i++) {
    const a = rng.next() * Math.PI * 2;
    const r = rMin + rng.next() * (rMax - rMin);
    let x = cx + Math.sin(a) * r, z = cz + Math.cos(a) * r;
    if (rect) {
      x = Math.min(rect[2] - 2, Math.max(rect[0] + 2, x));
      z = Math.min(rect[3] - 2, Math.max(rect[1] + 2, z));
    }
    const w = ctx.nav.nearestWalkable(x, z, 8);
    if (!w) continue;
    if (ctx.terrain.waterAt(w.x, w.z) !== null) continue;
    const dp = Math.hypot(w.x - p.x, w.z - p.z);
    if (dp < minFromPlayer) continue;
    _sv.set(w.x, ctx.world.surfaceY(w.x, w.z, 30) + 1, w.z);
    if (i < 10 && dp < 60 && ctx.renderer.project(_sv, _scr)) continue;
    return w;
  }
  return null;
}
