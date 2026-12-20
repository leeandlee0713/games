import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { DamageKind, MeleeAttackSpec, WeaponDef } from '../core/types';
import { rng } from '../core/Random';
import { angleDiff, yawTo } from '../core/MathUtil';
import type { Actor, HitResult } from './Actor';

export interface HitInfo {
  damage: number;
  stun: number;
  knockback: number;
  kind: DamageKind;
  lethal: boolean;
  /** 피해 진행 방향 (수평 단위) */
  dir: THREE.Vector3;
  melee: boolean;
  guardBreak?: boolean;
  guardPierce?: boolean;
  pierceArmor?: boolean;
  knockdown?: boolean;
  weapon?: WeaponDef | null;
  heavy?: boolean;
  point?: THREE.Vector3;
}

const PARRY_STAGGER = 1.5;
const PARRY_SLOWMO = 0.12;
const KO_TIME: [number, number] = [26, 42];

const _v = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _p = new THREE.Vector3();

/**
 * 근접 전투 — 3연타 콤보·강공격·막기·저스트 패리(0.18초)·히트스톱(35~50ms).
 * 피해 적용은 원거리 투사체도 공유합니다.
 */
export class CombatSystem {
  private hitstopT = 0;
  private slowmoT = 0;
  /** 플레이어가 최근 피해를 준 시각 (히트 마커) */
  hitMarkerT = 0;

  constructor(private ctx: GameContext) {}

  /** 게임 시뮬레이션 배율 (히트스톱·패리 슬로모션) */
  get timeScale(): number {
    if (this.hitstopT > 0) return 0.04;
    if (this.slowmoT > 0) return 0.22;
    return 1;
  }

  hitstop(seconds: number): void {
    this.hitstopT = Math.max(this.hitstopT, seconds);
  }

  /** 실시간 dt 로 호출 (히트스톱 자체는 실시간으로 흐름) */
  tickReal(realDt: number): void {
    this.hitstopT = Math.max(0, this.hitstopT - realDt);
    this.slowmoT = Math.max(0, this.slowmoT - realDt);
    this.hitMarkerT = Math.max(0, this.hitMarkerT - realDt);
  }

  attackTotal(spec: MeleeAttackSpec): number {
    return spec.windup + spec.active + spec.recovery;
  }

  /** 근접 공격 시작. 성공 시 사용한 사양 반환 */
  startMelee(a: Actor, heavy: boolean, thrust = false): MeleeAttackSpec | null {
    const now = this.ctx.now;
    const w = a.weapon ?? this.ctx.data.weapons['fist'];
    if (!a.canAct(now) || a.attack || a.attackCooldown > 0) return null;
    if (!w.light && !w.heavy) return null;
    let spec: MeleeAttackSpec | undefined;
    let combo = 0;
    if (heavy && w.heavy) spec = w.heavy;
    else if (w.light && w.light.length) {
      combo = a.comboTimer > 0 ? (a.comboIndex + 1) % w.light.length : 0;
      spec = w.light[combo];
    } else spec = w.heavy;
    if (!spec) return null;
    a.comboIndex = combo;
    a.attack = { spec, weapon: w, heavy: heavy && !!w.heavy, combo, t: 0, hit: new Set(), hitProps: new Set(), thrust: thrust || w.category === 'polearm' };
    a.blocking = false;
    a.rig?.play(a.attack.thrust ? 'attack_thrust' : heavy ? 'attack_heavy' : 'attack_light', {
      windup: spec.windup,
      active: spec.active,
      recovery: spec.recovery,
      variant: combo,
    });
    this.ctx.audio.swing(heavy, a.chest);
    return spec;
  }

  update(dt: number): void {
    const now = this.ctx.now;
    for (const a of this.ctx.actors.all.values()) {
      if (a.attackCooldown > 0) a.attackCooldown -= dt;
      if (a.comboTimer > 0) a.comboTimer -= dt;
      const at = a.attack;
      if (!at) continue;
      if (!a.canAct(now) && a.staggerUntil > now) {
        a.attack = null;
        continue;
      }
      const prevT = at.t;
      at.t += dt;
      const s = at.spec;
      const a0 = s.windup, a1 = s.windup + s.active;
      // 타격 구간 (프레임이 건너뛰어도 한 번은 판정)
      if (at.t >= a0 && prevT <= a1) this.meleeSweep(a);
      if (at.t >= this.attackTotal(s)) {
        a.attack = null;
        a.comboTimer = 0.45;
        if (at.combo === (at.weapon.light?.length ?? 1) - 1 || at.heavy) a.attackCooldown = 0.12;
      }
    }
  }

  private meleeSweep(a: Actor): void {
    const at = a.attack!;
    const s = at.spec;
    const now = this.ctx.now;
    const fwdYaw = a.yaw;
    const reach = s.range + 0.25;
    const halfArc = ((s.arc * Math.PI) / 180) / 2;
    this.ctx.actors.query(a.pos.x, a.pos.z, reach + 1, (b, d) => {
      if (b === a || b.dead || b.hidden || at.hit.has(b.id)) return;
      if (Math.abs(b.pos.y - a.pos.y) > 1.6) return;
      if (d - b.radius > reach) return;
      if (a.kind === 'npc' && b.kind === 'npc' && b.id !== a.targetId) return;
      if (a.kind === 'npc' && b.kind === 'player' && a.faction !== 'law' && a.targetId !== b.id) return;
      const ang = Math.abs(angleDiff(yawTo(a.pos.x, a.pos.z, b.pos.x, b.pos.z), fwdYaw));
      if (ang > halfArc && d > 0.9) return;
      // 쓰러진 대상은 강공격·찌르기만
      if (b.isDowned(now) && !at.heavy) return;
      if (!this.ctx.physics.lineOfSight(a.chest.clone(), b.chest)) return;
      at.hit.add(b.id);
      _dir.set(b.pos.x - a.pos.x, 0, b.pos.z - a.pos.z);
      if (_dir.lengthSq() < 1e-4) a.forward(_dir);
      _dir.normalize();
      const w = at.weapon;
      this.applyHit(a, b, {
        damage: s.damage,
        stun: s.stun,
        knockback: s.knockback,
        kind: w.damageKind,
        lethal: w.lethal,
        dir: _dir.clone(),
        melee: true,
        guardBreak: s.guardBreak,
        guardPierce: w.guardPierce,
        knockdown: s.knockdown,
        weapon: w,
        heavy: at.heavy,
      });
    });
    // 기물 파손
    _p.set(a.pos.x + Math.sin(fwdYaw) * s.range * 0.6, a.pos.y, a.pos.z + Math.cos(fwdYaw) * s.range * 0.6);
    this.ctx.world.propsNear(_p.x, _p.z, s.range * 0.6, (p) => {
      if (at.hitProps.has(p.id)) return;
      if (Math.abs(p.y - a.pos.y) > 1.8) return;
      at.hitProps.add(p.id);
      this.damageProp(p.id, s.damage * (at.heavy ? 1.6 : 1), a);
    });
  }

  /** 파괴물 피해 (근접·투사체 공용) */
  damageProp(id: number, dmg: number, by: Actor | null): void {
    const ctx = this.ctx;
    const p = ctx.world.propById(id);
    if (!p || !p.alive) return;
    _p.set(p.x, p.y + p.half[1], p.z);
    const broke = ctx.world.damageProp(p, dmg);
    if (!broke) {
      ctx.fx.hit(_p, 'blunt');
      ctx.audio.hit('blunt', _p);
      return;
    }
    // 파편
    const n = p.material === 'straw' ? 5 : 7;
    for (let i = 0; i < n; i++) {
      const size = 0.12 + rng.next() * 0.18;
      const geo = new THREE.BoxGeometry(size * 2, size * (p.material === 'ceramic' ? 1.2 : 0.6), size * 1.4);
      const mat = new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.9 });
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      ctx.scene.add(m);
      _v.set(rng.range(-3, 3), rng.range(2.5, 6), rng.range(-3, 3));
      ctx.physics.spawnDebris(m, new THREE.Vector3(p.x + rng.range(-0.4, 0.4), p.y + p.half[1] + rng.range(0, 0.4), p.z + rng.range(-0.4, 0.4)), _v.clone(), size, 5 + rng.next() * 3);
    }
    ctx.fx.dust(_p, 10, p.material === 'straw' ? 0xd2b36b : 0xa89070, 0.7);
    if (p.material === 'ceramic') ctx.audio.breakCeramic(_p);
    else ctx.audio.breakWood(_p);
    if (by && by.kind === 'player') {
      ctx.stats.propsBroken = (ctx.stats.propsBroken ?? 0) + 1;
      if (p.market || ctx.zones.insideWall(p.z)) ctx.wanted.reportCrime('property_damage', _p.clone());
    }
  }

  private facing(target: Actor, from: Actor | null, dir: THREE.Vector3, limitDeg: number): boolean {
    const yawFrom = from ? yawTo(target.pos.x, target.pos.z, from.pos.x, from.pos.z) : Math.atan2(-dir.x, -dir.z);
    return Math.abs(angleDiff(yawFrom, target.yaw)) < (limitDeg * Math.PI) / 180;
  }

  /** 피해 적용. 결과 종류 반환 */
  applyHit(from: Actor | null, b: Actor, h: HitInfo): HitResult {
    const ctx = this.ctx;
    const now = ctx.now;
    if (b.dead) return 'none';
    const chest = b.chest.clone();
    const hitPos = h.point ?? chest;
    let dmg = h.damage;
    let stun = h.stun;
    let blocked = false;

    // NPC 자동 막기 (상대를 인지하고 마주 볼 때)
    if (b.kind === 'npc' && !b.blocking && h.melee && b.def && b.canAct(now) && !b.attack && from && b.targetId === from.id) {
      if (this.facing(b, from, h.dir, 70) && rng.chance(b.def.blockChance)) {
        b.blocking = true;
        b.blockStart = now - 1;
        setTimeout(() => (b.blocking = false), 450);
      }
    }

    const canGuard = (h.melee || h.kind === 'stone') && b.blocking && b.canAct(now) && this.facing(b, from, h.dir, 75);
    if (canGuard) {
      const window = b.weapon?.parryWindow ?? 0.18;
      if (h.melee && from && now - b.blockStart <= window) {
        // ── 저스트 패리
        from.attack = null;
        from.staggerUntil = now + PARRY_STAGGER;
        from.rig?.play('stagger', { duration: PARRY_STAGGER });
        b.rig?.play('parry', { duration: 0.35 });
        this.slowmoT = PARRY_SLOWMO;
        this.hitstop(0.05);
        ctx.fx.sparks(hitPos, 22);
        ctx.audio.clang(hitPos);
        ctx.camera.addShake(0.25);
        ctx.bus.emit('combat:parry', { x: hitPos.x, y: hitPos.y, z: hitPos.z, byPlayer: b.kind === 'player' });
        if (b.kind === 'player') ctx.stats.parries = (ctx.stats.parries ?? 0) + 1;
        return 'parried';
      }
      if (h.guardBreak) {
        b.blocking = false;
        b.staggerUntil = now + 0.7;
        b.rig?.play('stagger', { duration: 0.7 });
        dmg *= 0.5;
        stun *= 1.2;
        ctx.audio.block(hitPos);
        ctx.fx.sparks(hitPos, 8);
        this.hitstop(0.05);
        this.finishDamage(from, b, h, dmg, stun, hitPos, 'guardbreak');
        return 'guardbreak';
      }
      const red = (b.weapon?.blockReduction ?? 0.7) * (h.guardPierce ? 0.5 : 1);
      dmg *= 1 - red;
      stun *= 1 - red;
      blocked = true;
      b.rig?.play('block_hit', { duration: 0.25 });
      ctx.audio.block(hitPos);
      ctx.fx.sparks(hitPos, 6);
      this.hitstop(0.035);
    }
    if (!h.pierceArmor) dmg *= 1 - Math.min(0.6, b.armor);
    return this.finishDamage(from, b, h, dmg, stun, hitPos, blocked ? 'blocked' : 'hit');
  }

  private finishDamage(from: Actor | null, b: Actor, h: HitInfo, dmg: number, stun: number, hitPos: THREE.Vector3, base: HitResult): HitResult {
    const ctx = this.ctx;
    const now = ctx.now;
    const byPlayer = from?.kind === 'player';
    const god = b.kind === 'player' && ctx.god;
    if (god) dmg = 0;
    const wasDowned = b.isDowned(now);
    b.hp -= dmg;
    b.stun += stun;
    b.lastHitBy = from?.id ?? -1;
    b.lastHitTime = now;
    // 넉백
    const kb = h.knockback * (base === 'blocked' ? 0.4 : 1);
    b.push.addScaledVector(h.dir, kb * 3.2);
    let result: HitResult = base;
    if (b.hp <= 0) {
      if (h.lethal || wasDowned) {
        b.hp = 0;
        b.dead = true;
        b.attack = null;
        b.blocking = false;
        b.rig?.play('death', { duration: 1.2 });
        result = 'killed';
      } else {
        b.hp = Math.max(1, b.hpMax * 0.12);
        result = 'ko';
      }
    } else if (b.stun >= 100 && !wasDowned) {
      result = 'ko';
    }
    if (result === 'ko') {
      b.stun = 0;
      b.attack = null;
      b.blocking = false;
      b.downedUntil = now + (b.kind === 'player' ? 6 : KO_TIME[0] + rng.next() * (KO_TIME[1] - KO_TIME[0]));
      b.koByPlayer = byPlayer;
      b.rig?.play('knockdown', { duration: 0.8 });
    } else if (result === 'hit' && (h.knockdown || (h.heavy && h.melee && dmg > 12))) {
      b.staggerUntil = now + 0.9;
      b.rig?.play('knockdown', { duration: 0.9 });
    } else if (result === 'hit' && dmg > 0) {
      b.staggerUntil = Math.max(b.staggerUntil, now + 0.22);
      b.attack = b.attack && b.attack.t < b.attack.spec.windup ? null : b.attack;
      b.rig?.play('hit', { duration: 0.3, variant: this.facing(b, from, h.dir, 90) ? 0 : 1 });
    }
    // 연출
    if (dmg > 0 || result === 'killed') {
      b.rig?.flash(0.12);
      const fxKind = h.kind === 'explosion' ? 'blunt' : h.kind;
      if (result !== 'blocked') ctx.fx.hit(hitPos, fxKind, h.dir);
      if (h.melee) {
        const k = h.kind === 'blade' || h.kind === 'pierce' ? 'blade' : h.kind === 'fist' ? 'fist' : 'blunt';
        if (result !== 'blocked') ctx.audio.hit(k, hitPos);
        this.hitstop(result === 'killed' || result === 'ko' || h.heavy ? 0.05 : 0.035);
      }
      if (result !== 'blocked' && rng.chance(0.6)) ctx.audio.grunt(b.female, hitPos);
      if (result === 'killed') ctx.audio.scream(b.female, hitPos);
    }
    if (byPlayer && result !== 'blocked') {
      this.hitMarkerT = 0.18;
      ctx.camera.addShake(result === 'killed' ? 0.18 : 0.08);
    }
    if (b.kind === 'player' && dmg > 0) {
      ctx.camera.addShake(Math.min(0.5, dmg / 40));
      ctx.bus.emit('player:hit', { damage: dmg, fromId: from?.id ?? -1 });
      if (result === 'killed') ctx.bus.emit('player:died', {});
      else if (result === 'ko') ctx.bus.emit('player:downed', {});
    }
    ctx.bus.emit('combat:hit', { attackerId: from?.id ?? -1, targetId: b.id, lethal: h.lethal, killed: result === 'killed', ko: result === 'ko' });
    if (byPlayer && b.kind === 'npc') this.reportPlayerViolence(b, result, h);
    b.onHurt?.(from, result);
    return result;
  }

  /** 플레이어 폭력 → 범죄 종류 판정 */
  private reportPlayerViolence(b: Actor, result: HitResult, h: HitInfo): void {
    const def = b.def;
    if (!def) return;
    const ctx = this.ctx;
    if (b.faction === 'player') return;
    const lawless = ctx.events.lawless(b.pos.x, b.pos.z);
    const killed = result === 'killed';
    const ko = result === 'ko';
    let crime: string;
    const army = !!def.army || def.role === 'soldier' || def.role === 'gunner' || def.role === 'cavalry' || def.role === 'cannon';
    if (def.faction === 'law') {
      if (army) crime = killed ? 'murder_soldier' : 'assault_soldier';
      else crime = killed ? 'murder_police' : ko ? 'knockout_police' : 'assault_police';
    } else if (b.faction === 'byeolgam') {
      if (b.targetId >= 0 && !killed) return;
      crime = killed ? 'murder_citizen' : 'byeolgam_assault';
    } else if (def.social === 'yangban') {
      crime = killed ? 'murder_yangban' : ko ? 'knockout_citizen' : 'assault_yangban';
    } else {
      // 먼저 덤빈 왈패·검계에게 맞서는 것은 정당방위 (살인만 범죄)
      const gangF = b.faction === 'geomgye' || b.faction === 'bounty' || b.faction === 'mapo' || b.faction === 'busang';
      const selfDefense = (gangF && b.targetId >= 0) || (lawless && !killed);
      if (selfDefense && !killed) return;
      crime = killed ? 'murder_citizen' : ko ? 'knockout_citizen' : 'assault_citizen';
    }
    if (killed) ctx.stats.kills = (ctx.stats.kills ?? 0) + 1;
    if (ko) ctx.stats.knockouts = (ctx.stats.knockouts ?? 0) + 1;
    if (killed && def.faction === 'law' && ctx.zones.gwanaAt(b.pos.x, b.pos.z)) crime = 'gwana_assault';
    ctx.wanted.reportCrime(crime, b.pos.clone(), { victim: b, ranged: !h.melee });
  }
}
