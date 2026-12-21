import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { Actor } from '../gameplay/Actor';
import { rng } from '../core/Random';
import type { Brain, NPC } from './NPC';
import { canSee } from './Perception';
import { localToWorld } from '../core/MathUtil';
import type { RigLocomotion } from '../engine/assets/IAssetProvider';

type CState = 'wander' | 'idle' | 'merchant' | 'flee' | 'cower' | 'fight' | 'home' | 'down' | 'browse' | 'follow';

/** 백성·상인·왈패(별감·검계) — 배회, 장사, 도망, 웅크림, 맞서 싸움, 귀가 */
export class CitizenAI implements Brain {
  state: CState = 'wander';
  private t = 0;
  private danger = new THREE.Vector3();
  private fightUntil = 0;
  private hostileChecked = 0;
  /** 일행(함께 다니는 사람) — 있으면 그 사람을 따라 걷고, 멈추면 마주 보고 이야기 */
  leader: NPC | null = null;
  private side = rng.chance(0.5) ? 1 : -1;
  private browseStall = -1;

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
    // 쉬는 자세는 멈춰 쉬는 상태에서만
    if (this.state !== 'idle' && this.state !== 'browse' && this.state !== 'merchant' && this.state !== 'follow') n.restPose = null;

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
          const near = n.distToPlayer() < 4;
          if (near && rng.chance(0.05)) {
            n.bark('merchant', 2.4, 0.5);
            n.restPose = 'talk';
            this.t = 3;
          }
          // 손님을 부르다가 이따금 자세를 바꿈
          if (this.t <= 0 || n.restPose === null) {
            this.t = 12 + rng.next() * 20;
            n.restPose = n.pickRestPose();
          }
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
          this.t = 1.5 + rng.next() * 5;
          n.restPose = n.pickRestPose();
          // 앉거나 쪼그린 사람은 좀 더 오래 쉼
          if (n.restPose === 'squat' || n.restPose === 'sit_ground' || n.restPose === 'kneel_work') this.t += 6 + rng.next() * 10;
          else if (n.restPose && rng.chance(0.4)) this.t += 3 + rng.next() * 5;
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
      case 'browse': {
        const s = ctx.world.stalls[this.browseStall];
        if (!s || !ctx.world.marketOpen) {
          this.pickWander();
          break;
        }
        if (n.arrived || !n.hasGoal) {
          if (this.t > 30) {
            this.t = 5 + rng.next() * 10;
            n.restPose = rng.chance(0.35) ? 'talk' : n.pickRestPose();
          }
          n.stop();
          n.faceTo(s.x, s.z, dt, 5);
          if (rng.chance(0.01)) n.bark(n.def2.barks, 2.2, 0.35);
          if (this.t <= 0) this.pickWander();
        }
        break;
      }
      case 'follow': {
        const l = this.leader;
        if (!l || l.removed || l.dead || l.isDowned(now) || l.pos.distanceTo(n.pos) > 30 || ctx.time.phase === 'curfew') {
          this.leader = null;
          this.pickWander();
          break;
        }
        const ls = (l.brain as CitizenAI).state;
        const d = Math.hypot(l.pos.x - n.pos.x, l.pos.z - n.pos.z);
        if (ls === 'flee') {
          this.danger.copy(ctx.player.actor.pos);
          this.enterFlee();
          break;
        }
        if (ls === 'wander' || ls === 'follow') {
          // 일행 옆에서 나란히 걷기
          if (this.t <= 0 || d > 3.5) {
            this.t = 0.6;
            const fx = Math.sin(l.yaw), fz = Math.cos(l.yaw);
            const tx = l.pos.x - fz * 0.85 * this.side - fx * 0.4, tz = l.pos.z + fx * 0.85 * this.side - fz * 0.4;
            n.goTo(tx, tz, d > 3 ? n.def2.walk * 1.35 : n.def2.walk);
          }
        } else {
          // 멈춰 서서 이야기
          if (d > 1.9) {
            if (this.t <= 0) {
              this.t = 0.8;
              n.goTo(l.pos.x + this.side * 1.1, l.pos.z + 0.7, n.def2.walk);
            }
          } else {
            n.stop();
            n.faceTo(l.pos.x, l.pos.z, dt, 4);
            if (rng.chance(0.006)) n.bark(n.def2.barks, 2.2, 0.3);
            // 번갈아 말하고 들음
            if (this.t <= 0) {
              this.t = 2.5 + rng.next() * 4;
              n.restPose = n.restPose === 'talk' ? n.pickRestPose() : n.pickRestPose(true);
              if (l.speedNow < 0.2) l.restPose = n.restPose === 'talk' ? (l.restPose === 'talk' ? l.pickRestPose() : l.restPose) : 'talk';
            }
          }
        }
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

  /** 한자리에 오래 머묾 (우물가·그늘·길모퉁이) */
  linger(pose: RigLocomotion | null, t: number, fx: number, fz: number): void {
    const n = this.npc;
    this.state = 'idle';
    this.t = t;
    n.stop();
    n.yaw = Math.atan2(fx - n.pos.x, fz - n.pos.z);
    n.restPose = pose;
  }

  pickWander(): void {
    const ctx = this.ctx;
    const n = this.npc;
    if (this.leader && !this.leader.removed && !this.leader.dead) {
      this.state = 'follow';
      this.t = 0;
      return;
    }
    this.leader = null;
    // 이번 프레임 길찾기 예산이 바닥났으면 잠깐 뒤 다시 (실패해서 멍하니 서 있지 않게)
    if (ctx.nav.searchesThisFrame > 6) {
      this.state = 'idle';
      this.t = 0.15 + rng.next() * 0.5;
      return;
    }
    // 장이 서 있으면 가까운 좌판에 들러 물건 구경
    if (ctx.world.marketOpen && ctx.time.phase !== 'curfew' && ctx.time.phase !== 'evening' && rng.chance(0.35) && this.tryBrowse()) return;
    this.state = 'wander';
    const inHanyang = !ctx.region || ctx.region.inHanyang;
    // 한양: 절반은 가까운 큰길을 따라 오가기 (길이 사람으로 차도록)
    if (rng.chance(inHanyang ? 0.55 : 0.6) && this.walkStreet()) return;
    const pts = !inHanyang && ctx.region?.wanderPoints.length ? ctx.region.wanderPoints : (ctx.world.wanderPoints as { x: number; z: number }[]);
    for (let i = 0; i < 30; i++) {
      const p = rng.chance(0.25) ? ctx.npcs.randomDoorNear(n.pos.x, n.pos.z, 70) : rng.pick(pts);
      if (!p) continue;
      const d = Math.hypot(p.x - n.pos.x, p.z - n.pos.z);
      if (d < 8 || d > 90) continue;
      if (n.goTo(p.x + rng.range(-1.5, 1.5), p.z + rng.range(-1.5, 1.5), n.def2.walk)) return;
      if (ctx.nav.searchesThisFrame > 6) {
        this.state = 'idle';
        this.t = 0.2 + rng.next() * 0.5;
        return;
      }
    }
    // 가까운 곳 서성이기
    const w = ctx.nav.nearestWalkable(n.pos.x + rng.range(-12, 12), n.pos.z + rng.range(-12, 12), 6);
    if (w) n.goTo(w.x, w.z, n.def2.walk);
  }

  private tryBrowse(): boolean {
    const ctx = this.ctx;
    const n = this.npc;
    const stalls = ctx.world.stalls;
    let best = -1;
    let bd = 45;
    for (let k = 0; k < 10; k++) {
      const i = rng.int(0, stalls.length - 1);
      const s = stalls[i];
      if (!s) continue;
      const d = Math.hypot(s.x - n.pos.x, s.z - n.pos.z);
      if (d < bd && d > 2) {
        bd = d;
        best = i;
      }
    }
    if (best < 0) {
      // 무작위로 못 찾으면 가까운 것부터 훑기
      for (let i = 0; i < stalls.length; i++) {
        const s = stalls[i];
        const d = Math.hypot(s.x - n.pos.x, s.z - n.pos.z);
        if (d < bd && d > 2) {
          bd = d;
          best = i;
        }
      }
    }
    if (best < 0) return false;
    const s = stalls[best];
    const prop = ctx.world.propById(s.propId);
    if (prop && (!prop.alive || prop.hidden)) return false;
    const [cx, cz] = localToWorld(rng.range(-0.7, 0.7), rng.range(1.35, 1.9), s.x, s.z, s.yaw);
    if (!n.goTo(cx, cz, n.def2.walk)) return false;
    this.state = 'browse';
    this.browseStall = best;
    this.t = 99;
    return true;
  }

  /** 가까운 길 위의 한 점(20~80m 앞뒤)으로 걷기 */
  private walkStreet(): boolean {
    const ctx = this.ctx;
    const n = this.npc;
    const inHanyang = !ctx.region || ctx.region.inHanyang;
    const roads: { points: [number, number][]; width: number }[] = inHanyang ? ctx.data.map.roads : ctx.region!.townStreets;
    if (!roads.length) return false;
    for (let tries = 0; tries < 4; tries++) {
      let best: { ax: number; az: number; bx: number; bz: number; w: number; t: number; len: number; d: number } | null = null;
      for (const r of roads) {
        for (let i = 0; i < r.points.length - 1; i++) {
          const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
          const dx = bx - ax, dz = bz - az;
          const len = Math.hypot(dx, dz) || 1;
          const t = Math.max(0, Math.min(1, ((n.pos.x - ax) * dx + (n.pos.z - az) * dz) / (len * len)));
          const d = Math.hypot(ax + dx * t - n.pos.x, az + dz * t - n.pos.z);
          // 가까운 길일수록, 넓은 길일수록 잘 고름
          const score = d / (0.6 + r.width / 10) + rng.next() * 25;
          if (d < 70 && (!best || score < best.d)) best = { ax, az, bx, bz, w: r.width, t, len, d: score };
        }
      }
      if (!best) return false;
      const step = (rng.chance(0.5) ? 1 : -1) * rng.range(20, 80);
      const t2 = Math.max(0, Math.min(1, best.t + step / best.len));
      const dx = (best.bx - best.ax) / best.len, dz = (best.bz - best.az) / best.len;
      const lat = rng.range(-1, 1) * Math.max(0.5, best.w / 2 - 2.2);
      const x = best.ax + (best.bx - best.ax) * t2 + dz * lat, z = best.az + (best.bz - best.az) * t2 - dx * lat;
      if (Math.hypot(x - n.pos.x, z - n.pos.z) < 10) continue;
      if (n.goTo(x, z, n.def2.walk)) {
        this.state = 'wander';
        return true;
      }
      if (ctx.nav.searchesThisFrame > 6) {
        this.state = 'idle';
        this.t = 0.2 + rng.next() * 0.5;
        return true;
      }
    }
    return false;
  }
}
