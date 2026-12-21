import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { Actor } from '../gameplay/Actor';
import type { HideZone } from '../world/Zones';
import { rng } from '../core/Random';
import { clamp } from '../core/MathUtil';
import type { Brain, NPC } from './NPC';
import { canSee } from './Perception';

type LState = 'patrol' | 'guard' | 'chase' | 'search' | 'gate' | 'enter' | 'roomsearch' | 'curfew' | 'return' | 'down';

const _origin = new THREE.Vector3();
const _target = new THREE.Vector3();
const _dir = new THREE.Vector3();

/** 포졸·순라·다모·오군영 — 순찰, 추격, LKP 수색, 안채 대문 대기·다모 진입·강제 수색, 결박, 통금 단속 */
export class LawEnforcementAI implements Brain {
  state: LState;
  private t = 0;
  private searchPt: { x: number; z: number } | null = null;
  private repathT = 0;
  private fireT = 1 + rng.next();
  private reloadT = 0;
  private hideZone: HideZone | null = null;
  private certain = false;
  /** 방문 진입 정체 감지 */
  private enterBestD = Infinity;
  private enterStallT = 0;
  private seeCheckT = rng.next() * 0.3;
  private returnUntil = 0;

  constructor(private ctx: GameContext, private npc: NPC) {
    this.state = npc.mode === 'guard' ? 'guard' : npc.mode === 'patrol' ? 'patrol' : npc.mode === 'chase' ? 'search' : 'patrol';
  }

  private get role() {
    return this.npc.def2.role;
  }
  private get ranged(): boolean {
    return !!this.npc.weapon?.ranged;
  }

  /** 범행 목격 등으로 즉시 경계 */
  alert(kind: 'chase' | 'curfew' = 'chase'): void {
    if (this.npc.dead) return;
    if (kind === 'curfew') this.state = 'curfew';
    else if (this.state !== 'gate' && this.state !== 'enter' && this.state !== 'roomsearch') this.state = 'chase';
  }

  sendToHide(zone: HideZone, enter: boolean, certain: boolean): void {
    this.hideZone = zone;
    this.certain = certain;
    this.state = enter ? 'enter' : 'gate';
    this.enterBestD = Infinity;
    this.enterStallT = 0;
    this.npc.keepUntil = this.ctx.now + 60;
  }

  release(): void {
    const n = this.npc;
    if (n.mode === 'patrol' || n.mode === 'guard') {
      this.state = n.mode === 'guard' ? 'guard' : 'patrol';
      n.targetId = -1;
      return;
    }
    this.state = 'return';
    this.returnUntil = this.ctx.now + 30;
    n.targetId = -1;
    n.mode = 'return';
  }

  onHurt(from: Actor | null): void {
    const n = this.npc;
    if (n.dead || !from) return;
    if (from.kind === 'player') {
      n.targetId = from.id;
      if (this.state !== 'enter' && this.state !== 'roomsearch') this.state = 'chase';
    }
  }

  think(dt: number): void {
    const ctx = this.ctx;
    const n = this.npc;
    const now = ctx.now;
    const w = ctx.wanted;
    const player = ctx.player.actor;
    n.aiming = false;
    n.drawProgress = 0;
    if (n.dead) {
      n.stop();
      return;
    }
    if (n.isDowned(now)) {
      n.stop();
      this.state = 'down';
      return;
    }
    if ((this.state as LState) === 'down') this.state = w.level > 0 ? 'search' : n.mode === 'guard' ? 'guard' : n.mode === 'patrol' ? 'patrol' : 'return';
    this.t -= dt;
    this.repathT -= dt;
    this.reloadT -= dt;

    // 시야 판정 (간헐)
    this.seeCheckT -= dt;
    if (this.seeCheckT <= 0) {
      this.seeCheckT = n.lod === 0 ? 0.18 : 0.45;
      const alertMul = w.level > 0 ? 1.25 : 1;
      const raw = !player.hidden && !player.dead && !ctx.prison.jailed && canSee(ctx, n, player, alertMul);
      // M2: 변장 — 보이더라도 알아보지 못할 수 있음 (의심 누적)
      const chaos = n.type !== 'yeokjol' && n.type !== 'amhaeng' && ctx.events.chaosAt(n.pos.x, n.pos.z);
      n.seesPlayer = raw && !chaos && ctx.disguise.observe(n, this.seeCheckT);
      if (n.seesPlayer) {
        n.lastSeenPlayer = now;
        w.spotted(n);
      }
    }

    // 수배 중이면 본 즉시 추격
    if (w.level > 0 && n.seesPlayer && this.state !== 'enter' && this.state !== 'roomsearch' && this.state !== 'return') {
      this.state = 'chase';
      n.targetId = player.id;
    }
    if (w.level === 0 && (this.state === 'chase' || this.state === 'search' || this.state === 'gate')) this.release();

    // 은신: 숨은 곳을 아는 경우
    if (player.hidden && w.hideKnown && w.hideZone && (this.state === 'chase' || this.state === 'search')) {
      const canEnter = n.def2.canEnterAnchae && w.level >= ctx.data.wanted.hiding.minLevelForDamo && w.damoSent;
      this.sendToHide(w.hideZone, canEnter, w.stormed);
    }

    switch (this.state) {
      case 'patrol':
        this.doPatrol();
        break;
      case 'guard':
        if (Math.hypot(n.pos.x - n.home.x, n.pos.z - n.home.z) > 0.8) n.goTo(n.home.x, n.home.z, n.def2.walk);
        else {
          n.stop();
          n.yaw = n.guardYaw;
        }
        break;
      case 'chase':
        this.doChase(dt);
        break;
      case 'search':
        this.doSearch();
        break;
      case 'gate': {
        const z = this.hideZone;
        if (!z || !player.hidden) {
          this.state = w.level > 0 ? 'search' : 'patrol';
          break;
        }
        const gx = z.gate.x + (n.id % 3 - 1) * 1.4, gz = z.gate.z + (((n.id >> 2) % 3) - 1) * 1.4;
        if (Math.hypot(n.pos.x - gx, n.pos.z - gz) > 1.2) n.goTo(gx, gz, n.def2.run);
        else {
          n.stop();
          n.faceTo(z.cx, z.cz, dt, 4);
          n.bark('law_anchae', 2.4, 0.04);
        }
        if (w.stormed && !this.certain) {
          this.sendToHide(z, true, true);
          n.bark('law_storm', 2.4);
        }
        break;
      }
      case 'enter': {
        const z = this.hideZone;
        if (!z || !player.hidden || ctx.player.hideZone !== z) {
          this.state = w.level > 0 ? 'chase' : 'return';
          break;
        }
        // 가장 가까운 방문
        let best = z.doors[0];
        let bd = Infinity;
        for (const d of z.doors) {
          const dd = Math.hypot(d.x - n.pos.x, d.z - n.pos.z);
          if (dd < bd) {
            bd = dd;
            best = d;
          }
        }
        if (bd > 1.4) {
          // 진척이 없으면(담장 안 격자 단절 등) 문 쪽으로 곧장 걸어 들어감 — 다모는 안채 출입이 허락된 사람
          if (bd < this.enterBestD - 0.4) {
            this.enterBestD = bd;
            this.enterStallT = 0;
          } else this.enterStallT += dt;
          if (this.enterStallT > 2.5 || (n.arrived && bd < 30)) {
            n.stop();
            const step = Math.min(bd, n.def2.walk * 1.4 * dt);
            n.pos.x += ((best.x - n.pos.x) / bd) * step;
            n.pos.z += ((best.z - n.pos.z) / bd) * step;
            n.pos.y = ctx.world.surfaceY(n.pos.x, n.pos.z, n.pos.y + 1);
            n.yaw = Math.atan2(best.x - n.pos.x, best.z - n.pos.z);
            n.locoOverride = 'walk';
          } else if (!n.goTo(best.x, best.z, n.def2.run)) {
            // 길이 없으면 문 앞으로 들어간 것으로 간주
            n.pos.set(best.x, ctx.terrain.heightAt(best.x, best.z), best.z);
          }
        } else {
          n.locoOverride = null;
          n.stop();
          this.state = 'roomsearch';
          this.t = this.certain ? 1.5 : 3.5;
          n.rig?.play('interact', { duration: 1.2 });
          n.bark(n.role === 'damo' ? 'damo' : 'law_search', 2.2);
        }
        break;
      }
      case 'roomsearch': {
        if (!player.hidden) {
          this.state = 'chase';
          break;
        }
        if (this.t <= 0) {
          const found = w.hideFound(n, this.certain);
          this.state = found ? 'chase' : 'return';
          if (!found) this.returnUntil = now + 20;
          n.targetId = found ? player.id : -1;
        }
        break;
      }
      case 'curfew': {
        if (!w.curfewStopActive || w.level > 0) {
          this.state = w.level > 0 ? 'chase' : n.mode === 'patrol' ? 'patrol' : 'guard';
          break;
        }
        if (n.distToPlayer() > 1.6) n.goTo(player.pos.x, player.pos.z, n.def2.walk * 1.4);
        else {
          n.stop();
          n.faceTo(player.pos.x, player.pos.z, dt, 8);
        }
        break;
      }
      case 'return': {
        const st = ctx.npcs.nearestStation(n.pos.x, n.pos.z);
        // 추격 때의 목표(도착 표시)가 남아 있으면 제자리에 서 버리므로, 초소에서 먼 한 다시 길을 잡음
        const atStation = !!st && Math.hypot(st.x - n.pos.x, st.z - n.pos.z) < 6;
        if (st && !atStation && (!n.hasGoal || n.arrived) && this.repathT <= 0) {
          n.goTo(st.x, st.z, n.def2.walk);
          this.repathT = 2;
        }
        if ((n.distToPlayer() > 70 && now > n.keepUntil) || now > this.returnUntil || atStation) ctx.npcs.despawnWhenUnseen(n);
        break;
      }
      case 'down':
        break;
    }
  }

  private doPatrol(): void {
    const n = this.npc;
    if (!n.route.length) {
      this.state = 'guard';
      return;
    }
    if (!n.hasGoal || n.arrived) {
      const [x, z] = n.route[n.routeI % n.route.length];
      n.routeI = (n.routeI + 1) % n.route.length;
      n.goTo(x + ((n.id % 3) - 1) * 1.2, z + (((n.id >> 1) % 3) - 1) * 1.2, n.def2.walk);
    }
    if (this.ctx.time.curfew && n.def2.lantern) n.bark('law_night', 2.2, 0.005);
  }

  private doSearch(): void {
    const ctx = this.ctx;
    const n = this.npc;
    const w = ctx.wanted;
    const def = w.def;
    if (!def) {
      this.release();
      return;
    }
    if (!this.searchPt || n.arrived || this.t <= 0) {
      const r = def.searchRadius * (0.25 + 0.75 * clamp(w.searchProgress + 0.2, 0, 1));
      for (let i = 0; i < 5; i++) {
        const a = rng.next() * Math.PI * 2;
        const rr = rng.next() * r;
        const p = ctx.nav.nearestWalkable(w.lkp.x + Math.cos(a) * rr, w.lkp.z + Math.sin(a) * rr, 6, n.wide);
        if (p && n.goTo(p.x, p.z, n.def2.run * 0.75)) {
          this.searchPt = p;
          this.t = 8 + rng.next() * 6;
          break;
        }
      }
      n.bark('law_search', 2.2, 0.15);
    }
  }

  private doChase(dt: number): void {
    const ctx = this.ctx;
    const n = this.npc;
    const w = ctx.wanted;
    const player = ctx.player.actor;
    const now = ctx.now;
    if (w.level === 0 && !n.seesPlayer && n.targetId !== player.id) {
      this.release();
      return;
    }
    // 시야를 잃은 지 오래면 수색
    if (!n.seesPlayer && now - n.lastSeenPlayer > 4) {
      this.state = 'search';
      this.searchPt = null;
      return;
    }
    const tx = n.seesPlayer ? player.pos.x : w.lkp.x;
    const tz = n.seesPlayer ? player.pos.z : w.lkp.z;
    const d = Math.hypot(tx - n.pos.x, tz - n.pos.z);
    const playerHigh = player.pos.y - ctx.terrain.heightAt(player.pos.x, player.pos.z) > 1.5;

    // 결박: 쓰러진 플레이어
    if (player.isDowned(now) && !player.dead && d < 1.8 && w.level > 0) {
      n.stop();
      n.faceTo(tx, tz, dt, 10);
      w.beginBind(n);
      return;
    }

    if (this.role === 'cannon') {
      this.doCannon(dt, d);
      return;
    }

    if (this.ranged) {
      const w0 = n.weapon!;
      const r = w0.ranged!;
      const ideal = Math.min(r.maxRange * 0.45, 28);
      if (n.seesPlayer && d < r.maxRange * 0.8 && d > 4) {
        n.stop();
        n.faceTo(tx, tz, dt, 10);
        n.aiming = true;
        this.fireT -= dt;
        if (w0.category === 'bow') n.drawProgress = clamp(1 - this.fireT / 1.2, 0, 1);
        if (this.fireT <= 0 && this.reloadT <= 0 && n.facingPlayer(0.3)) {
          this.fireAt(player);
          this.fireT = w0.category === 'gun' ? 1.0 : 1.6 + rng.next() * 1.2;
          if (w0.category === 'gun') this.reloadT = r.reloadTime;
        }
        if (d < ideal * 0.5) this.repositionAway(tx, tz);
        return;
      }
      if (d <= 4) {
        // 너무 가까우면 물러섬
        this.repositionAway(tx, tz);
        return;
      }
      this.approach(tx, tz, n.def2.run);
      return;
    }

    // 근접
    const w1 = n.weapon ?? ctx.data.weapons['fist'];
    const range = (w1.light?.[0]?.range ?? w1.heavy?.range ?? 1.4) * 0.92;
    if (playerHigh && d < 4) {
      // 지붕 위: 아래에서 대기하며 돌을 던짐
      n.stop();
      n.faceTo(tx, tz, dt, 8);
      this.fireT -= dt;
      if (this.fireT <= 0 && n.seesPlayer) {
        this.fireT = 2.5 + rng.next() * 2;
        const stone = ctx.data.weapons['stone'];
        if (stone) this.fireAt(player, stone);
        n.bark('law', 2, 0.3);
      }
      return;
    }
    if (d > range) {
      this.approach(tx, tz, d > 8 ? n.def2.run : n.def2.run * 0.8);
      n.blocking = false;
    } else {
      n.stop();
      n.faceTo(tx, tz, dt, 12);
      // 플레이어 공격 기미에 막기
      if (player.attack && player.attack.t < player.attack.spec.windup && rng.chance(n.def2.blockChance * dt * 6)) {
        n.blocking = true;
        n.blockStart = now;
      } else if (!player.attack) n.blocking = false;
      if (n.attackCooldown <= 0 && n.facingPlayer(0.55) && !player.isDowned(now)) {
        n.blocking = false;
        ctx.combat.startMelee(n, rng.chance(0.3));
        const [c0, c1] = n.def2.attackCooldown;
        n.attackCooldown = c0 + rng.next() * (c1 - c0);
      }
    }
    n.targetId = player.id;
    if (rng.chance(0.01)) n.bark(n.def2.barks, 2, 0.5);
  }

  private approach(tx: number, tz: number, speed: number): void {
    const n = this.npc;
    if (this.repathT <= 0 || !n.hasGoal || Math.hypot(tx - n.goalX, tz - n.goalZ) > 2.5) {
      this.repathT = n.lod === 0 ? 0.5 : 1.2;
      const p = this.ctx.nav.walkable(tx, tz, n.wide) ? { x: tx, z: tz } : this.ctx.nav.nearestWalkable(tx, tz, 6, n.wide);
      if (p) n.goTo(p.x, p.z, speed);
    }
    n.desiredSpeed = speed;
  }

  private repositionAway(tx: number, tz: number): void {
    const n = this.npc;
    const dx = n.pos.x - tx, dz = n.pos.z - tz;
    const d = Math.hypot(dx, dz) || 1;
    const p = this.ctx.nav.nearestWalkable(n.pos.x + (dx / d) * 8, n.pos.z + (dz / d) * 8, 5, n.wide);
    if (p) n.goTo(p.x, p.z, n.def2.run);
  }

  private fireAt(target: Actor, weaponOverride?: import('../core/types').WeaponDef): void {
    const ctx = this.ctx;
    const n = this.npc;
    const w = weaponOverride ?? n.weapon!;
    const r = w.ranged!;
    _origin.set(n.pos.x, n.pos.y + 1.4, n.pos.z);
    _target.copy(target.chest);
    // 이동 예측
    const dist = _origin.distanceTo(_target);
    if (r.projectile !== 'bullet') {
      const speed = r.speedMax * 0.85;
      ctx.projectiles.ballistic(_origin, _target, speed, r.gravity, _dir);
      _dir.normalize();
    } else _dir.copy(_target).sub(_origin).normalize();
    const skill = n.def2.tier >= 3 ? 1 : 1.6;
    const spread = ((r.spreadDeg * 2.2 * skill + (ctx.player.speed > 3 ? 1.8 : 0)) * Math.PI) / 180;
    _dir.x += (rng.next() - 0.5) * spread * 2;
    _dir.y += (rng.next() - 0.5) * spread * 2;
    _dir.z += (rng.next() - 0.5) * spread * 2;
    _dir.normalize();
    n.yaw = Math.atan2(_dir.x, _dir.z);
    if (w.category === 'gun') {
      ctx.audio.gunshot(_origin);
      ctx.fx.gunSmoke(_origin.clone().addScaledVector(_dir, 0.9), _dir, true);
      n.rig?.play('shoot', { duration: 0.4 });
      if (dist < 30) ctx.camera.addShake(0.08);
    } else if (w.category === 'bow') {
      ctx.audio.bowRelease(_origin);
      n.rig?.play('bow_release', { duration: 0.3 });
    } else {
      ctx.audio.stoneThrow(_origin);
      n.rig?.play('throw', { duration: 0.42 });
    }
    // 원거리는 정확도를 거리로 보정 (멀수록 빗나감)
    ctx.projectiles.fire(n, w, _origin.clone(), _dir.clone(), 0.85);
  }

  private doCannon(dt: number, d: number): void {
    const ctx = this.ctx;
    const n = this.npc;
    n.stop();
    const w = ctx.wanted;
    n.faceTo(w.lkp.x, w.lkp.z, dt, 2);
    this.fireT -= dt;
    if (this.fireT > 0 || d < 35 || d > 170) return;
    this.fireT = 9 + rng.next() * 4;
    _origin.set(n.pos.x, n.pos.y + 1.2, n.pos.z);
    _target.set(w.lkp.x + rng.range(-5, 5), w.lkp.y, w.lkp.z + rng.range(-5, 5));
    ctx.projectiles.ballistic(_origin, _target, 48, 9.8, _dir);
    ctx.audio.cannon(_origin);
    ctx.fx.gunSmoke(_origin, _dir.clone().normalize(), true);
    ctx.projectiles.fireShell(n, _origin.clone(), _dir.clone());
    setTimeout(() => ctx.audio.incoming(_target), 900);
    n.bark('army', 2.2, 0.6);
  }
}
