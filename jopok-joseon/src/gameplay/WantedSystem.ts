import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { WantedLevelDef } from '../core/types';
import type { WantedState } from '../core/EventBus';
import { rng } from '../core/Random';
import { canSeePoint } from '../ai/Perception';
import type { Actor } from './Actor';
import type { HideZone } from '../world/Zones';

interface PendingReport {
  type: string;
  pos: THREE.Vector3;
  at: number;
  witnessId: number;
  /** 열기 배율 (같은 피해자 연속 폭행 감쇠) */
  heatScale?: number;
}

/**
 * 1~5성 수배 — 목격·신고, 열기(heat), 추격/수색(LKP), 쿨다운, 은신(안채·기방),
 * 성문 봉쇄·바리케이드, 결박·체포, 통금 단속.
 */
export class WantedSystem {
  heat = 0;
  level = 0;
  state: WantedState = 'clear';
  readonly lkp = new THREE.Vector3();
  unseenT = 0;
  searchProgress = 0;
  crimes: Record<string, number> = {};
  private pending: PendingReport[] = [];
  /** 피해자 id → 마지막 폭행 시각 */
  private readonly recentAssault = new Map<number, number>();
  private seenThisFrame = false;
  private spawnT = 0;
  /** 은신 추적 */
  hideZone: HideZone | null = null;
  hideKnown = false;
  hideT = 0;
  damoSent = false;
  stormed = false;
  /** 결박 */
  binderId = -1;
  bindProgress = 0;
  /** 통금 단속 */
  curfewStopBy = -1;
  curfewStopT = 0;
  curfewCooldown = 0;
  private curfewAnchor = new THREE.Vector3();
  private trespassCooldown = 0;
  /** 대궐 담장 안에 머문 시간·경고·금군 출동 */
  private palaceT = 0;
  private palaceWarned = false;
  private palaceAlarmAt = 0;
  private lastLevelNotice = 0;

  constructor(private ctx: GameContext) {}

  get def(): WantedLevelDef | null {
    return this.level > 0 ? this.ctx.data.wanted.levels[this.level - 1] : null;
  }

  private levelForHeat(h: number): number {
    let lv = 0;
    for (const l of this.ctx.data.wanted.levels) if (h >= l.minHeat) lv = l.level;
    return lv;
  }

  /** 디버그: 수배 단계 직접 지정 */
  setLevel(level: number): void {
    const levels = this.ctx.data.wanted.levels;
    level = Math.max(0, Math.min(5, Math.round(level)));
    if (level === 0) {
      this.clear(false);
      return;
    }
    this.heat = levels[level - 1].minHeat + 1;
    this.lkp.copy(this.ctx.player.actor.pos);
    this.unseenT = 0;
    this.changeLevel(level);
    this.setState('pursuit');
  }

  private setState(s: WantedState): void {
    if (s === this.state) return;
    this.state = s;
    this.ctx.bus.emit('wanted:state', { state: s });
  }

  private changeLevel(lv: number): void {
    const prev = this.level;
    if (lv === prev) return;
    this.level = lv;
    this.ctx.bus.emit('wanted:level', { level: lv, prev });
    if (lv > prev) {
      this.ctx.audio.wantedUp(lv);
      this.spawnT = Math.min(this.spawnT, 1.2);
      const d = this.def!;
      if (this.ctx.now - this.lastLevelNotice > 0.5) {
        this.ctx.hud.notify(`${'★'.repeat(lv)} ${d.label} — ${this.ctx.region && !this.ctx.region.inHanyang ? this.ctx.region.lawOrgFor(lv) : d.organizations.hanyang}`, lv >= 4 ? 'danger' : 'warn', 4);
        this.lastLevelNotice = this.ctx.now;
      }
      if (lv >= 3 && prev < 3) this.ctx.audio.gong(this.ctx.world.bellPos);
    }
  }

  /** 범죄 발생 (목격자 판정 후 열기 반영) */
  reportCrime(type: string, pos: THREE.Vector3, opts: { victim?: Actor; ranged?: boolean } = {}): void {
    const ctx = this.ctx;
    const def = ctx.data.wanted.crimes[type];
    if (!def) return;
    // 같은 사람을 연달아 때리는 것은 한 번의 폭행 — 10초 안의 재타격은 열기 1/4 (기절·살해는 별도 범죄라 그대로)
    let heatScale = 1;
    if (opts.victim && type.includes('assault')) {
      const prev = this.recentAssault.get(opts.victim.id);
      if (prev !== undefined && ctx.now - prev < 10) heatScale = 0.25;
      this.recentAssault.set(opts.victim.id, ctx.now);
      if (this.recentAssault.size > 64) for (const [k, t] of this.recentAssault) if (ctx.now - t > 10) this.recentAssault.delete(k);
    }
    if (ctx.events.lawless(pos.x, pos.z) && !type.startsWith('murder')) return;
    const chaos = ctx.events.chaosAt(pos.x, pos.z);
    const w = ctx.data.wanted.witness;
    const range = def.witnessRange ?? w.range;
    const heard = def.heardRange ?? 0;
    let lawWitness: Actor | null = null;
    let citizenWitness: Actor | null = null;
    ctx.actors.query(pos.x, pos.z, Math.max(range, heard), (a, d) => {
      if (a.kind !== 'npc' || a.dead || a.isDowned(ctx.now)) return;
      if (a === opts.victim && a.faction !== 'law') {
        if (!citizenWitness) citizenWitness = a;
        return;
      }
      const sees = (heard > 0 && d <= heard) || canSeePoint(ctx, a, pos, range, w.nearRange);
      if (!sees) return;
      if (a.faction === 'law') {
        if (chaos && a.type !== 'yeokjol' && a.type !== 'amhaeng') return;
        if (!lawWitness) lawWitness = a;
      } else if (a.faction === 'citizen' && !citizenWitness) citizenWitness = a;
    });
    if (opts.victim && opts.victim.faction === 'law' && !opts.victim.dead) lawWitness = lawWitness ?? opts.victim;
    const witness = (lawWitness ?? citizenWitness) as Actor | null;
    if (!witness) {
      if (def.heat >= 10) ctx.hud.hint('아무도 보지 못했다', 1.6);
      return;
    }
    // 목격한 백성은 놀라 달아남
    ctx.npcs.panic(pos, type === 'gunfire' ? 60 : 18, witness.id);
    const delay = lawWitness ? w.reportDelay : 3.5 + rng.next() * 3;
    this.pending.push({ type, pos: pos.clone(), at: ctx.now + delay, witnessId: witness.id, heatScale });
    if (lawWitness) ctx.npcs.alertLaw(lawWitness);
  }

  /** 대궐: 별감 차림이 아니면 들어서는 즉시 경고, 머뭇거리거나 깊이 들면 금군 출동 */
  private updatePalace(dt: number): void {
    const ctx = this.ctx;
    const p = ctx.player.actor;
    const pal = ctx.zones.palaceAt(p.pos.x, p.pos.z);
    const allowed = ctx.god || ctx.interiors.inside || (ctx.disguise.look === 'byeolgam' && !ctx.disguise.blown) || p.dead;
    if (!pal || allowed) {
      this.palaceT = 0;
      if (!pal) this.palaceWarned = false;
      return;
    }
    this.palaceT += dt;
    if (!this.palaceWarned) {
      this.palaceWarned = true;
      ctx.audio.whistle(p.pos);
      ctx.hud.notify('수문군: "물렀거라! 여기는 대궐이다!" — 머뭇거리면 금군이 덮친다', 'warn', 3.5);
    }
    const deep = Math.hypot(p.pos.x - pal.gateX, p.pos.z - pal.gateZ) > 18;
    if ((this.palaceT > 3 || deep) && ctx.now > this.palaceAlarmAt) {
      this.palaceAlarmAt = ctx.now + 25;
      this.forceCrime('palace_intrusion', p.pos);
      ctx.hud.notify('궐내 난입! 금군이 출동한다', 'seal', 4);
      ctx.audio.whistle(p.pos);
      // 대궐 안팎의 수문군·금군이 모두 달려듦
      this.lkp.copy(p.pos);
      for (const n of ctx.npcs.npcs) {
        if (n.faction !== 'law' || n.dead || n.distToPlayer() > 160) continue;
        n.targetId = p.id;
        n.lastSeenPlayer = ctx.now;
        (n.brain as { alert?: () => void }).alert?.();
      }
      // 금군 증원: 대궐 안 초소(보이지 않는 곳)에서 쏟아져 나옴
      const posts = ctx.data.map.spawns.lawStations.filter(([x, z]) => ctx.zones.palaceAt(x, z));
      for (const type of ['pogyo_elite', 'pogyo_elite', 'sasu', 'sasu', 'posu', 'sumungun']) {
        const post = posts.length ? posts[Math.floor(Math.random() * posts.length)] : null;
        const n = post
          ? ctx.npcs.spawn(type, post[0] + (Math.random() - 0.5) * 4, post[1] + (Math.random() - 0.5) * 4, 'chase')
          : ctx.npcs.spawnLaw(type, p.pos, 'chase');
        if (!n) continue;
        n.keepUntil = ctx.now + 60;
        n.targetId = p.id;
        n.lastSeenPlayer = ctx.now;
        (n.brain as { alert?: () => void }).alert?.();
      }
    }
  }

  /** 격쟁: 수배 중이면 반은 억울함이 풀리고 반은 무고로 벌을 받음 (하루 한 번) */
  petition(): void {
    const ctx = this.ctx;
    if (this.level <= 0) return;
    if (rng.chance(0.5)) {
      this.setLevel(this.level - 1);
      ctx.hud.notify('임금이 격쟁을 듣고 다시 살피라 명했다 — 수배가 한 단계 내려간다', 'seal', 4);
    } else {
      this.forceCrime('false_petition', ctx.player.actor.pos);
      ctx.hud.notify('의금부: "거짓 격쟁으로 임금을 속이려 드느냐!"', 'warn', 3.5);
    }
  }

  /** M4: 목격자 없이도 곧바로 걸리는 국사범 (범월·출륙·관문 검문) */
  forceCrime(type: string, pos: THREE.Vector3): void {
    if (!this.ctx.data.wanted.crimes[type]) return;
    this.pending.push({ type, pos: pos.clone(), at: this.ctx.now + 0.2, witnessId: -2 });
  }

  private commit(r: PendingReport): void {
    const ctx = this.ctx;
    const def = ctx.data.wanted.crimes[r.type];
    if (!def) return;
    const forced = r.witnessId === -2;
    const witness = forced ? null : ctx.actors.get(r.witnessId);
    // 신고 전에 목격자가 쓰러지면 무효 (관헌 목격은 즉시라 해당 없음)
    if (!forced && (!witness || witness.dead || (witness.faction !== 'law' && witness.isDowned(ctx.now)))) return;
    const wFaction = forced ? 'law' : witness!.faction;
    this.crimes[r.type] = (this.crimes[r.type] ?? 0) + 1;
    const maxHeat = ctx.data.wanted.maxHeat;
    this.heat = Math.min(maxHeat, this.heat + def.heat * (r.heatScale ?? 1));
    let lv = this.levelForHeat(this.heat);
    if (def.minLevel && lv < def.minLevel) {
      lv = def.minLevel;
      this.heat = Math.max(this.heat, ctx.data.wanted.levels[lv - 1].minHeat);
    }
    if (def.levelBonus) {
      lv = Math.min(5, Math.max(lv, this.level + def.levelBonus));
      this.heat = Math.max(this.heat, ctx.data.wanted.levels[lv - 1].minHeat);
    }
    lv = Math.max(lv, this.level);
    if (lv > 0) ctx.disguise.crimeSeen(wFaction === 'law');
    if (def.heat > 0) ctx.bus.emit('crime', { type: r.type, label: def.label, x: r.pos.x, y: r.pos.y, z: r.pos.z, witnessed: true, heat: def.heat });
    if (lv === 0) {
      if (def.heat > 0) ctx.hud.hint(`${def.label} — 사람들이 수군거린다`, 2);
      return;
    }
    if (wFaction !== 'law' && witness && this.state !== 'pursuit') {
      ctx.bus.emit('bark', { actorId: witness.id, text: '포졸 나리! 저놈이오!', duration: 2.4 });
      this.lkp.copy(r.pos);
      this.unseenT = Math.max(this.unseenT, 3.1);
      this.setState('searching');
    } else {
      this.lkp.copy(ctx.player.actor.pos);
      this.unseenT = 0;
      this.setState('pursuit');
    }
    this.searchProgress = 0;
    this.changeLevel(lv);
  }

  /** 관헌 AI 가 플레이어를 보았을 때 호출 */
  spotted(by: Actor): void {
    const ctx = this.ctx;
    this.seenThisFrame = true;
    const p = ctx.player.actor;
    if (this.level > 0) {
      this.lkp.copy(p.pos);
      if (this.state !== 'pursuit') {
        ctx.bus.emit('bark', { actorId: by.id, text: rng.pick(ctx.data.npc.barks['law'] ?? ['저기 있다!']), duration: 2 });
        ctx.audio.whistle(by.pos);
      }
      return;
    }
    // 수배 전: 관아 침입, 통금
    if (this.trespassCooldown <= 0 && ctx.zones.gwanaAt(p.pos.x, p.pos.z) && !ctx.god && !ctx.disguise.gwanaAccess && !ctx.events.chaosAt(p.pos.x, p.pos.z)) {
      this.trespassCooldown = 20;
      ctx.bus.emit('bark', { actorId: by.id, text: '웬 놈이 관아에 함부로 드느냐!', duration: 2.2 });
      this.reportCrime('trespass_gwana', p.pos.clone());
      return;
    }
    if (ctx.time.curfew && this.curfewStopBy < 0 && this.curfewCooldown <= 0 && ctx.zones.insideWall(p.pos.z)) {
      const cfg = ctx.data.wanted.curfew;
      const d = by.pos.distanceTo(p.pos);
      if (d <= cfg.spotRange && !ctx.disguise.curfewPass(by)) {
        this.curfewStopBy = by.id;
        this.curfewStopT = 0;
        this.curfewAnchor.copy(p.pos);
        ctx.audio.whistle(by.pos);
        ctx.bus.emit('bark', { actorId: by.id, text: rng.pick(ctx.data.npc.barks['citizen_curfew'] ?? ['게 섰거라! 인정이 지났다!']), duration: 2.5 });
        ctx.hud.notify(`순라에 걸렸다 — 멈추면 벌금 ${cfg.fine}푼, 달아나면 수배`, 'warn', 4);
        ctx.npcs.alertLaw(by, 'curfew');
      }
    }
  }

  /** 순라군이 다가와 벌금을 매김 */
  curfewFine(): void {
    const ctx = this.ctx;
    const cfg = ctx.data.wanted.curfew;
    const pay = Math.min(cfg.fine, ctx.player.money);
    ctx.player.addMoney(-pay);
    ctx.audio.stamp();
    if (pay < cfg.fine) ctx.hud.notify(`벌금을 다 못 내 곤장을 맞았다 (${pay}푼 압수)`, 'danger', 4);
    else ctx.hud.notify(`통금 위반 벌금 ${pay}푼을 물었다. "어서 집으로 가거라."`, 'seal', 4);
    if (pay < cfg.fine) ctx.player.actor.hp = Math.max(10, ctx.player.actor.hp - 25);
    this.curfewStopBy = -1;
    this.curfewCooldown = 90;
  }

  /** 은신 시작 (플레이어가 안채·기방에 숨음) */
  onPlayerHide(zone: HideZone): void {
    this.hideZone = zone;
    this.hideT = 0;
    this.damoSent = false;
    this.stormed = false;
    this.hideKnown = this.level > 0 && (this.state === 'pursuit' || this.unseenT < 2.5);
    if (this.hideKnown) {
      this.lkp.set(zone.gate.x, this.ctx.terrain.heightAt(zone.gate.x, zone.gate.z), zone.gate.z);
      this.unseenT = Math.max(this.unseenT, 3.1);
      this.setState('searching');
      this.ctx.hud.notify('숨어드는 것을 들켰다 — 포졸들이 대문을 지킨다', 'warn', 3.5);
    } else if (this.level > 0) {
      this.ctx.hud.hint('아무도 보지 못했다. 숨을 죽이고 기다린다…', 3);
    }
  }

  onPlayerUnhide(): void {
    this.hideZone = null;
    this.hideKnown = false;
  }

  /** 다모·관군이 안채를 뒤져 찾아냄 */
  hideFound(by: Actor, certain: boolean): boolean {
    const ctx = this.ctx;
    if (!this.hideZone) return false;
    if (!certain && !rng.chance(0.55)) {
      ctx.bus.emit('bark', { actorId: by.id, text: '…이 방엔 아무도 없소.', duration: 2 });
      this.hideKnown = false;
      return false;
    }
    ctx.bus.emit('bark', { actorId: by.id, text: rng.pick(ctx.data.npc.barks['damo'] ?? ['여기 숨어 있었구나!']), duration: 2.4 });
    ctx.player.forceUnhide(by);
    this.lkp.copy(ctx.player.actor.pos);
    this.unseenT = 0;
    this.setState('pursuit');
    return true;
  }

  /** 결박 시도 (관헌 AI) */
  beginBind(by: Actor): void {
    if (this.binderId >= 0 && this.binderId !== by.id) return;
    if (this.binderId !== by.id) {
      this.binderId = by.id;
      this.bindProgress = 0;
      this.ctx.player.actor.bound = true;
      by.rig?.play('bind', { duration: 1.2 });
      this.ctx.bus.emit('bark', { actorId: by.id, text: '오라를 받아라!', duration: 2 });
    }
  }

  breakBind(): void {
    if (this.binderId < 0) return;
    const b = this.ctx.actors.get(this.binderId);
    if (b) {
      b.staggerUntil = this.ctx.now + 1.2;
      b.rig?.play('stagger', { duration: 1.2 });
    }
    this.binderId = -1;
    this.bindProgress = 0;
    const p = this.ctx.player.actor;
    p.bound = false;
    p.downedUntil = 0;
    this.ctx.hud.notify('오랏줄을 끊고 몸을 빼냈다!', 'info', 2.5);
  }

  /** 발버둥 (키 연타) */
  struggle(): void {
    if (this.binderId < 0) return;
    this.bindProgress -= this.ctx.data.wanted.arrest.struggleStep;
    if (this.bindProgress < -0.35) this.breakBind();
  }

  clear(notify = true): void {
    const prev = this.level;
    this.heat = 0;
    this.level = 0;
    this.searchProgress = 0;
    this.unseenT = 0;
    this.hideKnown = false;
    this.pending = [];
    this.setState('clear');
    if (prev > 0) {
      this.ctx.bus.emit('wanted:level', { level: 0, prev });
      this.ctx.npcs.releaseChase();
      if (notify) this.ctx.hud.notify('수배가 풀렸다 — 포도청이 추적을 거두었다', 'seal', 3.5);
    }
  }

  private cooldownTime(): number {
    const d = this.def;
    if (!d) return 1;
    let t = d.cooldown;
    const p = this.ctx.player;
    if (p.actor.hidden && !this.hideKnown) t /= this.ctx.data.wanted.hiding.anchaeCooldownMult;
    return t;
  }

  update(dt: number): void {
    const ctx = this.ctx;
    const now = ctx.now;
    this.trespassCooldown -= dt;
    this.curfewCooldown -= dt;
    this.updatePalace(dt);
    // 대기 중인 신고
    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (now >= this.pending[i].at) {
        const r = this.pending.splice(i, 1)[0];
        this.commit(r);
      }
    }
    this.updateCurfewStop(dt);
    this.updateBind(dt);
    if (this.level === 0) {
      this.seenThisFrame = false;
      ctx.world.setBarricades(false);
      return;
    }
    const d = this.def!;
    if (this.seenThisFrame && !ctx.player.actor.hidden) {
      this.unseenT = 0;
      this.searchProgress = 0;
      this.setState('pursuit');
    } else {
      this.unseenT += dt;
      if (this.unseenT > 3) {
        this.setState('searching');
        this.searchProgress = Math.min(1, this.searchProgress + dt / this.cooldownTime());
        if (this.searchProgress >= 1) {
          this.clear();
          this.seenThisFrame = false;
          return;
        }
      }
    }
    this.seenThisFrame = false;
    // 은신 수색
    if (ctx.player.actor.hidden && this.hideZone && this.hideKnown) {
      this.hideT += dt;
      const hcfg = ctx.data.wanted.hiding;
      this.searchProgress = Math.min(this.searchProgress, 0.6);
      if (!this.damoSent && this.level >= hcfg.minLevelForDamo && this.hideT >= hcfg.damoDelay) {
        this.damoSent = true;
        ctx.npcs.sendDamo(this.hideZone);
        ctx.hud.notify('다모가 안채로 들어선다!', 'danger', 3);
      }
      if (!this.stormed && d.anchaeStorm && this.hideT >= hcfg.stormDelay) {
        this.stormed = true;
        ctx.npcs.stormHideZone(this.hideZone);
        ctx.hud.notify('관군이 담을 넘어 들이닥친다!', 'danger', 3);
      }
    }
    // 증원
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      this.spawnT = d.spawnInterval;
      if (ctx.npcs.chaseCount() < d.maxUnits) {
        const pool = ctx.time.night01 > 0.6 && d.nightUnits?.length ? d.nightUnits : d.units;
        const type = this.pickUnit(pool);
        if (type) ctx.npcs.spawnLaw(ctx.region ? ctx.region.remapLaw(type) : type, this.lkp, 'chase');
      }
    }
    ctx.world.setBarricades(d.barricades);
  }

  private pickUnit(pool: { type: string; weight: number; max?: number }[]): string | null {
    const counts = this.ctx.npcs.chaseTypeCounts();
    const avail = pool.filter((u) => u.max === undefined || (counts[u.type] ?? 0) < u.max);
    if (!avail.length) return null;
    const w: Record<string, number> = {};
    for (const u of avail) w[u.type] = (w[u.type] ?? 0) + u.weight;
    return rng.weighted(w);
  }

  private updateBind(dt: number): void {
    const ctx = this.ctx;
    if (this.binderId < 0) return;
    const b = ctx.actors.get(this.binderId);
    const p = ctx.player.actor;
    if (!b || !b.canAct(ctx.now) || b.pos.distanceTo(p.pos) > 2.2) {
      this.binderId = -1;
      this.bindProgress = 0;
      p.bound = false;
      return;
    }
    const cfg = ctx.data.wanted.arrest;
    const t = b.role === 'damo' ? cfg.damoBindTime : cfg.bindTime;
    this.bindProgress += dt / (t * 1.6);
    if (this.bindProgress >= 1) {
      this.binderId = -1;
      ctx.player.arrested();
    }
  }

  private updateCurfewStop(dt: number): void {
    const ctx = this.ctx;
    if (this.curfewStopBy < 0) return;
    const cfg = ctx.data.wanted.curfew;
    const by = ctx.actors.get(this.curfewStopBy);
    const p = ctx.player.actor;
    if (!by || !by.canAct(ctx.now) || this.level > 0 || !ctx.time.curfew) {
      this.curfewStopBy = -1;
      return;
    }
    this.curfewStopT += dt;
    const fled = p.pos.distanceTo(this.curfewAnchor) > cfg.fleeDistance || p.hidden;
    if (fled || this.curfewStopT > cfg.complyTime * 3) {
      this.curfewStopBy = -1;
      this.curfewCooldown = 20;
      ctx.bus.emit('bark', { actorId: by.id, text: '저놈 잡아라! 통금 위반이다!', duration: 2.4 });
      this.reportCrime('curfew_violation', p.pos.clone());
      return;
    }
    if (by.pos.distanceTo(p.pos) < 2.2) this.curfewFine();
  }

  get curfewStopActive(): boolean {
    return this.curfewStopBy >= 0;
  }

  get searchArea(): { x: number; z: number; r: number } | null {
    const d = this.def;
    if (!d || this.state !== 'searching') return null;
    return { x: this.lkp.x, z: this.lkp.z, r: d.searchRadius };
  }

  serialize(): Record<string, number> {
    return { ...this.crimes };
  }
}
