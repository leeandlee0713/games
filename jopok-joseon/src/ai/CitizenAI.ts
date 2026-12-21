import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { Actor } from '../gameplay/Actor';
import { rng } from '../core/Random';
import type { Brain, NPC } from './NPC';
import { canSee } from './Perception';

type CState = 'wander' | 'idle' | 'merchant' | 'flee' | 'cower' | 'fight' | 'home' | 'down';

/** 백성·상인·왈패(별감·검계) — 배회, 장사, 도망, 웅크림, 맞서 싸움, 귀가 */
export class CitizenAI implements Brain {
  state: CState = 'wander';
  private t = 0;
  private danger = new THREE.Vector3();
  private fightUntil = 0;
  private hostileChecked = 0;

  constructor(private ctx: GameContext, private npc: NPC) {
    if (npc.mode === 'merchant') this.state = 'merchant';
  }

  get brave(): number {
    return this.npc.def2.brave;
  }

  private get isGang(): boolean {
    const f = this.npc.faction;
    return f === 'byeolgam' || f === 'geomgye' || f === 'bounty' || f === 'myeonghwajeok' || f === 'sujeok' || f === 'chaengmun' || f === 'deokdae' || f === 'samchae';
  }

  /** 근처 위험 (범죄 목격·총성) */
  panic(from: THREE.Vector3, severe: boolean): void {
    const n = this.npc;
    if (n.dead || n.isDowned(this.ctx.now) || this.state === 'fight') return;
    if (this.isGang && !severe) return;
    if (this.brave > 0.75 && !severe && n.weapon && rng.chance(0.4)) return;
    this.danger.copy(from);
    this.enterFlee();
    n.bark(n.female ? 'woman' : 'citizen_fear', 2, 0.5);
  }

  private enterFlee(): void {
    this.state = 'flee';
    this.t = 6 + rng.next() * 5;
    const n = this.npc;
    n.stallIndex = n.mode === 'merchant' ? n.stallIndex : -1;
    const dx = n.pos.x - this.danger.x, dz = n.pos.z - this.danger.z;
    const d = Math.hypot(dx, dz) || 1;
    let tx = n.pos.x + (dx / d) * 30, tz = n.pos.z + (dz / d) * 30;
    const w = this.ctx.nav.nearestWalkable(tx, tz, 10);
    if (w) {
      tx = w.x;
      tz = w.z;
    }
    n.goTo(tx, tz, n.def2.run);
  }

  onHurt(from: Actor | null): void {
    const n = this.npc;
    const ctx = this.ctx;
    if (n.dead) return;
    if (from) this.danger.copy(from.pos);
    const canFight = from && (this.isGang || (n.weapon && n.weapon.light && this.brave > 0.55) || (this.brave > 0.7 && rng.chance(0.6)));
    if (canFight && from) {
      this.state = 'fight';
      n.targetId = from.id;
      this.fightUntil = ctx.now + 25;
      n.bark(this.isGang ? n.def2.barks : 'citizen_fight', 2, 0.8);
    } else {
      n.bark('hurt', 1.6, 0.6);
      this.enterFlee();
    }
  }

  think(dt: number): void {
    const ctx = this.ctx;
    const n = this.npc;
    const now = ctx.now;
    if (n.dead) {
      n.stop();
      return;
    }
    if (n.isDowned(now)) {
      n.stop();
      this.state = 'down';
      return;
    }
    if (this.state === 'down') {
      this.danger.copy(ctx.player.actor.pos);
      n.bark('knockout', 2, 0.7);
      this.enterFlee();
    }
    this.t -= dt;
    const player = ctx.player.actor;
    n.locoOverride = null;

    // 밤 왈패·검계: 가까이 오는 자에게 시비
    if (this.isGang && this.state !== 'fight' && now > this.hostileChecked) {
      this.hostileChecked = now + 1.5;
      const dp = n.distToPlayer();
      const night = ctx.time.night01 > 0.5;
      const aggro = n.faction === 'geomgye' ? (night ? 0.45 : 0.08) : n.faction === 'bounty' ? (ctx.wanted.level >= 3 ? 1 : 0) : night ? 0.12 : 0.03;
      const friendly = ctx.factions.isFriendly(n.faction);
      const hostileRep = (n.faction === 'geomgye' || n.faction === 'byeolgam') && ctx.factions.isHostile(n.faction);
      if (dp < (hostileRep ? 14 : 7) && !player.hidden && !friendly && !(ctx.disguise.gangFriendly && !hostileRep) && canSee(ctx, n, player) && rng.chance(hostileRep ? 0.8 : aggro)) {
        this.state = 'fight';
        n.targetId = player.id;
        this.fightUntil = now + 30;
        n.bark(n.def2.barks, 2.4);
      }
    }

    switch (this.state) {
      case 'merchant': {
        const s = ctx.world.stalls[n.stallIndex];
        if (!s || !ctx.world.marketOpen) {
          this.state = 'home';
          break;
        }
        const p = ctx.world.propById(s.propId);
        if (p && !p.alive) {
          n.bark('merchant_damage', 2.4);
          this.danger.copy(player.pos);
          this.enterFlee();
          break;
        }
        if (Math.hypot(n.pos.x - s.mx, n.pos.z - s.mz) > 0.6) n.goTo(s.mx, s.mz, n.def2.walk);
        else {
          n.stop();
          n.faceTo(s.x, s.z, dt, 4);
          if (n.distToPlayer() < 4 && rng.chance(0.05)) n.bark('merchant', 2.4, 0.5);
        }
        break;
      }
      case 'wander': {
        if (ctx.time.phase === 'curfew' && !this.isGang) {
          this.state = 'home';
          break;
        }
        if (n.arrived) {
          this.state = 'idle';
          this.t = 2 + rng.next() * 7;
          n.stop();
          if (rng.chance(0.08)) n.bark(n.def2.barks, 2.2, 0.4);
        }
        break;
      }
      case 'idle': {
        if (n.distToPlayer() < 3 && player.attack === null && rng.chance(0.02)) n.faceTo(player.pos.x, player.pos.z, dt, 3);
        if (this.t <= 0) this.pickWander();
        break;
      }
      case 'flee': {
        if (n.arrived || this.t <= 0) {
          if (rng.chance(0.4)) {
            this.state = 'cower';
            this.t = 3 + rng.next() * 4;
            n.stop();
          } else this.pickWander();
        }
        break;
      }
      case 'cower': {
        n.locoOverride = 'cower';
        n.faceTo(this.danger.x, this.danger.z, dt, 3);
        if (this.t <= 0) this.pickWander();
        break;
      }
      case 'fight': {
        const tgt = ctx.actors.get(n.targetId);
        if (!tgt || tgt.dead || tgt.hidden || tgt.isDowned(now) || now > this.fightUntil || n.hp < n.hpMax * 0.25) {
          n.targetId = -1;
          if (n.hp < n.hpMax * 0.25) {
            this.danger.copy(tgt?.pos ?? n.pos);
            this.enterFlee();
          } else this.pickWander();
          break;
        }
        const d = Math.hypot(tgt.pos.x - n.pos.x, tgt.pos.z - n.pos.z);
        if (d > 25) {
          this.pickWander();
          break;
        }
        const w = n.weapon ?? ctx.data.weapons['fist'];
        const range = (w.light?.[0]?.range ?? 1.3) * 0.9;
        if (d > range) n.goTo(tgt.pos.x, tgt.pos.z, n.def2.run);
        else {
          n.stop();
          n.faceTo(tgt.pos.x, tgt.pos.z, dt, 12);
          if (n.attackCooldown <= 0 && n.facingPlayer(0.6)) {
            ctx.combat.startMelee(n, rng.chance(0.25));
            const [c0, c1] = n.def2.attackCooldown;
            n.attackCooldown = c0 + rng.next() * (c1 - c0);
          }
        }
        break;
      }
      case 'home': {
        if (!n.hasGoal || n.arrived) {
          if (n.hasGoal && n.arrived) {
            ctx.npcs.despawn(n);
            return;
          }
          const door = ctx.npcs.nearestDoor(n.pos.x, n.pos.z);
          if (door) n.goTo(door.x, door.z, n.def2.walk * 1.1);
          else ctx.npcs.despawn(n);
        }
        break;
      }
      case 'down':
        break;
    }
  }

  pickWander(): void {
    const ctx = this.ctx;
    const n = this.npc;
    this.state = 'wander';
    const pts = ctx.region && !ctx.region.inHanyang && ctx.region.wanderPoints.length ? ctx.region.wanderPoints : (ctx.world.wanderPoints as { x: number; z: number }[]);
    for (let i = 0; i < 6; i++) {
      const p = rng.chance(0.25) ? ctx.npcs.randomDoorNear(n.pos.x, n.pos.z, 70) : rng.pick(pts);
      if (!p) continue;
      const d = Math.hypot(p.x - n.pos.x, p.z - n.pos.z);
      if (d < 8 || d > 90) continue;
      if (n.goTo(p.x + rng.range(-1.5, 1.5), p.z + rng.range(-1.5, 1.5), n.def2.walk)) return;
    }
    // 가까운 곳 서성이기
    const w = ctx.nav.nearestWalkable(n.pos.x + rng.range(-12, 12), n.pos.z + rng.range(-12, 12), 6);
    if (w) n.goTo(w.x, w.z, n.def2.walk);
  }
}
