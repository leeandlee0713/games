import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { GangDef, GangId, TurfDef } from '../core/types';
import type { HudBlip, HudTurf, HudTurfHere, StatusInfo } from '../ui/HudTypes';
import type { InteractOffer } from './PlayerController';
import type { Actor } from './Actor';
import { NPC } from '../ai/NPC';
import { GangAI, hiddenSpot, spawnGang } from '../ai/GangAI';
import { clamp, formatMoney } from '../core/MathUtil';
import { rng } from '../core/Random';
import type { GameEventInstance } from './DynamicEventSystem';

export type TurfOwner = GangId | 'player';
const PLAYER_COLOR = '#c8a03c';
const PLAYER_FLAG = '暴';
const GANGS: GangId[] = ['geomgye', 'byeolgam', 'mapo', 'busang', 'myeonghwajeok', 'sujeok', 'chaengmun', 'deokdae', 'samchae'];

interface TurfState {
  def: TurfDef;
  owner: TurfOwner;
  banner: THREE.Object3D | null;
  sx: number;
  sz: number;
  sy: number;
  boss: NPC | null;
  guards: NPC[];
  allies: NPC[];
  /** 두목이 쓰러진 뒤 깃발을 바꿀 수 있는 시한 */
  bossDownUntil: number;
  /** 두목이 다시 나타나는 날 */
  bossBackDay: number;
  tribute: number;
  raid: TurfRaid | null;
}

export interface FactionSave {
  rep: Record<string, number>;
  owners: Record<string, string>;
  tribute: Record<string, number>;
  favorDay: number;
}

export function isGang(f: string): f is GangId {
  return (GANGS as string[]).includes(f);
}

/**
 * 세력 평판 (−100~+100), 구역 쟁탈, 매복·지원, 은신처, 상납금 (M3)
 */
export class FactionSystem {
  rep: Record<GangId, number> = { geomgye: 0, byeolgam: 0, mapo: 0, busang: 0, myeonghwajeok: 0, sujeok: 0, chaengmun: 0, deokdae: 0, samchae: 0 };
  readonly defs = new Map<GangId, GangDef>();
  turfs: TurfState[] = [];
  /** 순찰·매복·지원으로 부른 조직원 */
  private members: NPC[] = [];
  private tick = 0;
  private ambushT = 90;
  private assistT = 10;
  private hereId: string | null = null;
  private turfsDirty = true;
  private hitOnce = new Set<number>();
  private favorDay = -1;
  private lastHere: HudTurfHere | null = null;

  constructor(private ctx: GameContext) {}

  get cfg() {
    return this.ctx.data.factions.hanyang;
  }

  init(): void {
    const ctx = this.ctx;
    for (const g of this.cfg.factions) {
      this.defs.set(g.id, g);
      this.rep[g.id] = g.rep;
    }
    for (const t of this.cfg.turfs) {
      const w = ctx.nav.nearestWalkable(t.stronghold.x, t.stronghold.z, 10) ?? { x: t.stronghold.x, z: t.stronghold.z };
      const st: TurfState = {
        def: t, owner: t.owner, banner: null, sx: w.x, sz: w.z, sy: ctx.world.surfaceY(w.x, w.z, 30),
        boss: null, guards: [], allies: [], bossDownUntil: 0, bossBackDay: -1, tribute: 0, raid: null,
      };
      this.turfs.push(st);
      this.placeBanner(st);
    }
    ctx.bus.on('combat:hit', (e) => this.onHit(e.attackerId, e.targetId, e.killed, e.ko));
    ctx.bus.on('time:day', () => this.onDay());
    ctx.player.providers.push((p) => this.offer(p));
  }

  // ───────────────────────── 조회 ─────────────────────────

  standing(rep: number): string {
    for (const s of this.cfg.standing) if (rep <= s.max) return s.word;
    return '동맹';
  }

  isHostile(g: GangId): boolean {
    if (g === 'byeolgam' && this.ctx.disguise.gangFriendly) return false;
    return this.rep[g] <= -30;
  }

  isFriendly(g: string): boolean {
    return isGang(g) && this.rep[g] >= 30;
  }

  turfAt(x: number, z: number): TurfState | null {
    for (const t of this.turfs) {
      const r = t.def.rect;
      if (x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3]) return t;
    }
    return null;
  }

  private distToRect(r: [number, number, number, number], x: number, z: number): number {
    const dx = Math.max(r[0] - x, 0, x - r[2]);
    const dz = Math.max(r[1] - z, 0, z - r[3]);
    return Math.hypot(dx, dz);
  }

  ownerName(o: TurfOwner): string {
    return o === 'player' ? '내 패거리' : this.defs.get(o)?.name ?? o;
  }

  ownerColor(o: TurfOwner): string {
    return o === 'player' ? PLAYER_COLOR : this.defs.get(o)?.color ?? '#777777';
  }

  /** 상점 값 배율: 우호 세력의 구역·연줄이면 할인, 장물값 웃돈 */
  priceMul(shopId: string, mode: 'buy' | 'sell'): number {
    const d = this.cfg.friendly.discount;
    const fr = (g: GangId): boolean => this.rep[g] >= 30;
    if (mode === 'buy') {
      if ((shopId === 'uijeon' || shopId === 'yakbang') && fr('byeolgam')) return 1 - d;
      if (shopId === 'jangmul' && fr('geomgye')) return 1 - d;
      if (shopId.startsWith('market') && fr('busang')) return 1 - d;
      return 1;
    }
    if (shopId === 'mapo_gaekju' && fr('mapo')) return 1 + d;
    if (shopId === 'jangmul' && fr('geomgye')) return 1 + d * 0.5;
    return 1;
  }

  // ───────────────────────── 평판 ─────────────────────────

  addRep(g: GangId, delta: number, spill = true, why?: string): void {
    const before = this.rep[g];
    this.rep[g] = clamp(before + delta, -100, 100);
    const after = this.rep[g];
    const w0 = this.standing(before), w1 = this.standing(after);
    if (w0 !== w1) {
      const d = this.defs.get(g)!;
      this.ctx.hud.notify(`${d.name}(${d.hanja}) — ${w1}${why ? ` · ${why}` : ''}`, after < before ? 'warn' : 'seal', 3.2);
    }
    if (spill) {
      const rel = this.defs.get(g)?.relations ?? {};
      for (const g2 of GANGS) {
        const r = rel[g2];
        if (g2 === g || !r) continue;
        this.addRep(g2, delta * r * 0.7, false);
      }
    }
  }

  private onHit(attackerId: number, targetId: number, killed: boolean, ko: boolean): void {
    const ctx = this.ctx;
    if (attackerId !== ctx.player.actor.id) return;
    const t = ctx.actors.get(targetId);
    if (!t || t.kind !== 'npc') return;
    const f = t.faction;
    const r = this.cfg.rep;
    if (isGang(f)) {
      const boss = !!(t.def && (t.def as { tier: number }).tier >= 3 && (t as NPC).type?.startsWith?.('boss_'));
      if (killed) this.addRep(f, boss ? r.boss : r.kill);
      else if (ko) this.addRep(f, boss ? r.boss * 0.75 : r.ko);
      else if (!this.hitOnce.has(targetId)) {
        this.hitOnce.add(targetId);
        if (this.hitOnce.size > 300) this.hitOnce.clear();
        this.addRep(f, r.assault);
      }
    } else if (f === 'law' && (killed || ko)) {
      for (const g of this.defs.values()) if (g.lawHater) this.addRep(g.id, r.lawAssaultForHater, false);
    }
  }

  private onDay(): void {
    const r = this.cfg.rep;
    for (const g of this.defs.values()) {
      const cur = this.rep[g.id];
      if (Math.abs(cur - g.rep) > r.dailyDrift) this.rep[g.id] = cur + Math.sign(g.rep - cur) * r.dailyDrift;
    }
    const day = this.ctx.time.day;
    for (const t of this.turfs) {
      if (t.owner === 'player') {
        t.tribute = Math.min(t.tribute + t.def.tribute, t.def.tribute * 5);
        if (!t.raid && rng.chance(this.cfg.turf.retakeChancePerDay)) this.startRaid(t);
      }
      if (t.bossBackDay >= 0 && day >= t.bossBackDay) t.bossBackDay = -1;
    }
  }

  // ───────────────────────── 깃발·거점 ─────────────────────────

  private placeBanner(t: TurfState): void {
    const ctx = this.ctx;
    const color = this.ownerColor(t.owner);
    const text = t.owner === 'player' ? PLAYER_FLAG : this.defs.get(t.owner)!.flag;
    if (!t.banner) {
      const b = ctx.assets.create('prop_turf_banner', { color, text });
      b.position.set(t.sx + 2.2, t.sy, t.sz + 1.2);
      ctx.world.dynamicRoot.add(b);
      t.banner = b;
    } else {
      const set = t.banner.userData.setBanner as ((c: string, tx: string) => void) | undefined;
      set?.(color, text);
    }
    this.turfsDirty = true;
  }

  private setOwner(t: TurfState, o: TurfOwner): void {
    const prev = t.owner;
    t.owner = o;
    this.placeBanner(t);
    for (const g of t.guards) this.release(g);
    t.guards = [];
    if (t.boss) this.release(t.boss);
    t.boss = null;
    for (const a of t.allies) this.release(a);
    t.allies = [];
    if (prev === 'player' && o !== 'player') {
      t.tribute = 0;
      this.ctx.hud.notify(`${t.def.name}을(를) ${this.ownerName(o)}에게 빼앗겼다`, 'danger', 4);
    }
  }

  /** 지속 NPC를 평범하게 돌려 디스폰되게 함 */
  private release(n: NPC): void {
    if (n.removed) return;
    n.persistent = false;
    n.keepUntil = this.ctx.now + 4;
    if (n.brain instanceof GangAI) {
      n.brain.o.task = 'patrol';
      n.brain.o.radius = 30;
    }
  }

  private gangOpts(g: GangId, task: GangAI['o']['task'], ax: number, az: number, radius: number): GangAI['o'] {
    return {
      task,
      side: g,
      anchorX: ax,
      anchorZ: az,
      radius,
      hostileToPlayer: () => this.isHostile(g),
      isEnemy: (a: Actor) => {
        if (a.faction === 'player') return this.isHostile(g);
        if (isGang(a.faction) && a.faction !== g) {
          const rel = this.defs.get(g)?.relations[a.faction] ?? 0;
          // 서로 원수인 패거리끼리는 마주치면 시비
          return rel <= -0.45 && a.targetId >= 0;
        }
        return false;
      },
      onAlarm: (npc, from) => this.alarm(npc, from, g),
    };
  }

  private allyOpts(task: 'assist' | 'guard', ax: number, az: number): GangAI['o'] {
    return {
      task,
      side: 'player',
      anchorX: ax,
      anchorZ: az,
      radius: 6,
      hostileToPlayer: () => false,
      isEnemy: (a: Actor) => {
        const ctx = this.ctx;
        const pid = ctx.player.actor.id;
        if (a.faction === 'law') return ctx.wanted.level > 0 && (a.targetId === pid || Math.hypot(a.pos.x - ctx.player.actor.pos.x, a.pos.z - ctx.player.actor.pos.z) < 14);
        if (isGang(a.faction)) return a.targetId === pid || (a as NPC).brain instanceof GangAI && ((a as NPC).brain as GangAI).hostile();
        return a.targetId === pid && a.kind === 'npc';
      },
      onAlarm: (npc, from) => this.alarm(npc, from, 'player'),
    };
  }

  private alarm(src: NPC, from: Actor, side: string): void {
    this.ctx.actors.query(src.pos.x, src.pos.z, 18, (a) => {
      if (a === src || a.kind !== 'npc') return;
      const b = (a as NPC).brain;
      if (b instanceof GangAI && b.side === side) b.alarm(from);
    });
  }

  private spawnMember(g: GangId, x: number, z: number, task: GangAI['o']['task'], ax: number, az: number, r: number, type?: string): NPC | null {
    const def = this.defs.get(g)!;
    const n = spawnGang(this.ctx, type ?? rng.pick(def.members), x, z, this.gangOpts(g, task, ax, az, r));
    if (n) n.faction = g;
    return n;
  }

  // ───────────────────────── 매 프레임 ─────────────────────────

  update(dt: number): void {
    const ctx = this.ctx;
    if (ctx.prison.jailed) return;
    this.tick -= dt;
    this.ambushT -= dt;
    this.assistT -= dt;
    if (this.tick > 0) return;
    this.tick = 0.5;
    const p = ctx.player.actor.pos;
    const here = this.turfAt(p.x, p.z);
    if ((here?.def.id ?? null) !== this.hereId) {
      this.hereId = here?.def.id ?? null;
      if (here) {
        const hostile = here.owner !== 'player' && this.isHostile(here.owner);
        if (hostile) ctx.hud.hint(`${this.ownerName(here.owner)}의 구역 — 조직원이 알아보면 덤빈다`, 2.4);
      }
    }
    // 거점·순찰 채우기
    const cfgT = this.cfg.turf;
    for (const t of this.turfs) {
      const near = this.distToRect(t.def.rect, p.x, p.z) < cfgT.populateRange;
      const sd = Math.hypot(t.sx - p.x, t.sz - p.z);
      if (t.owner === 'player') {
        t.allies = t.allies.filter((a) => !a.removed && !a.dead);
        if (sd < 110 && t.allies.length < cfgT.allyGuards) {
          const s = hiddenSpot(ctx, t.sx, t.sz, 4, 12, undefined, 18);
          if (s) {
            const a = spawnGang(ctx, 'ally', s.x, s.z, this.allyOpts('guard', t.sx + rng.range(-3, 3), t.sz + rng.range(-3, 3)));
            if (a) t.allies.push(a);
          }
        } else if (sd > 160) {
          for (const a of t.allies) ctx.npcs.despawn(a);
          t.allies = [];
        }
        continue;
      }
      const g = t.owner;
      // 두목과 호위
      if (sd < 120 && !t.raid) {
        if ((!t.boss || t.boss.removed) && t.bossBackDay < 0) {
          const s = hiddenSpot(ctx, t.sx, t.sz, 1, 5, undefined, Math.min(28, Math.max(3, sd - 8)));
          if (s) {
            t.boss = this.spawnMember(g, s.x, s.z, 'guard', t.sx, t.sz, 10, this.defs.get(g)!.boss);
            if (t.boss) t.boss.guardYaw = rng.next() * 6.28;
          }
        }
        t.guards = t.guards.filter((n) => !n.removed);
        if (t.guards.length < cfgT.guards && t.bossBackDay < 0) {
          const s = hiddenSpot(ctx, t.sx, t.sz, 3, 9, undefined, Math.min(28, Math.max(3, sd - 12)));
          if (s) {
            const n = this.spawnMember(g, s.x, s.z, 'guard', s.x, s.z, 8);
            if (n) t.guards.push(n);
          }
        }
        // 두목 쓰러짐 → 깃발 교체 기회
        if (t.boss && (t.boss.dead || t.boss.isDowned(ctx.now)) && t.bossDownUntil === 0) {
          t.bossDownUntil = ctx.now + 90;
          ctx.hud.notify(`${t.def.stronghold.name}의 두목이 쓰러졌다 — 깃발로 가서 E`, 'seal', 4);
          t.boss.bark('turf_lost', 2.5);
        }
      } else if (sd > 170) {
        if (t.boss) ctx.npcs.despawn(t.boss);
        t.boss = null;
        for (const n of t.guards) ctx.npcs.despawn(n);
        t.guards = [];
      }
      if (t.bossDownUntil > 0 && ctx.now > t.bossDownUntil) t.bossDownUntil = 0;
      // 순찰 조직원
      if (near && here === t) {
        const want = cfgT.membersNear[0] + ((t.def.id.length + ctx.time.day) % (cfgT.membersNear[1] - cfgT.membersNear[0] + 1));
        const nearCount = this.members.filter((m) => !m.removed && m.faction === g && Math.hypot(m.pos.x - p.x, m.pos.z - p.z) < 90).length;
        if (nearCount < want) {
          const s = hiddenSpot(ctx, p.x, p.z, 35, 60, t.def.rect);
          if (s) {
            const n = this.spawnMember(g, s.x, s.z, 'patrol', s.x, s.z, 22);
            if (n) this.members.push(n);
          }
        }
      }
    }
    // 매복 (적대 세력의 구역)
    if (here && here.owner !== 'player' && this.isHostile(here.owner) && this.ambushT <= 0 && !ctx.vehicles.active) {
      const h = this.cfg.hostile;
      this.ambushT = rng.range(h.ambushEvery[0], h.ambushEvery[1]) * (this.rep[here.owner] <= -60 ? 0.6 : 1);
      const k = rng.int(h.ambushSize[0], h.ambushSize[1]);
      let made = 0;
      for (let i = 0; i < k; i++) {
        const s = hiddenSpot(ctx, p.x, p.z, 30, 48);
        if (!s) continue;
        const n = this.spawnMember(here.owner, s.x, s.z, 'ambush', p.x, p.z, 30);
        if (n) {
          this.members.push(n);
          made++;
        }
      }
      if (made) ctx.hud.notify(`${this.ownerName(here.owner)} 조직원 ${made}명이 몰려온다!`, 'danger', 3);
    }
    // 지원 (우호 세력 구역 또는 내 구역, 수배 중)
    const fcfg = this.cfg.friendly;
    if (here && ctx.wanted.level > 0 && ctx.wanted.level <= fcfg.assistMaxWanted && this.assistT <= 0 && !ctx.vehicles.active) {
      const helper: TurfOwner | null = here.owner === 'player' ? 'player' : this.isFriendly(here.owner) ? here.owner : null;
      if (helper) {
        this.assistT = fcfg.assistEvery;
        const k = rng.int(fcfg.assistSize[0], fcfg.assistSize[1]);
        let made = 0;
        for (let i = 0; i < k; i++) {
          const s = hiddenSpot(ctx, p.x, p.z, 16, 30, undefined, 14);
          if (!s) continue;
          const n = helper === 'player'
            ? spawnGang(ctx, 'ally', s.x, s.z, this.allyOpts('assist', p.x, p.z))
            : this.spawnHelper(helper, s.x, s.z);
          if (n) {
            this.members.push(n);
            made++;
            if (made === 1) n.bark('ally_join', 2.5);
          }
        }
        if (made) ctx.hud.notify(`${this.ownerName(helper)} 쪽 사람 ${made}명이 도우러 왔다`, 'seal', 3);
      }
    }
    // 멀어진 조직원 정리
    for (let i = this.members.length - 1; i >= 0; i--) {
      const m = this.members[i];
      if (m.removed) {
        this.members.splice(i, 1);
        continue;
      }
      const d = m.distToPlayer();
      const b = m.brain instanceof GangAI ? m.brain : null;
      if (d > 120 || (m.dead && d > 40) || (b?.o.task === 'assist' && ctx.wanted.level === 0 && d > 25)) {
        if (b?.o.task === 'assist' && ctx.wanted.level === 0 && d <= 120) {
          this.release(m);
        } else ctx.npcs.despawn(m);
        this.members.splice(i, 1);
      }
    }
  }

  /** 우호 세력 조직원이 포졸을 막아 줌 */
  private spawnHelper(g: GangId, x: number, z: number): NPC | null {
    const ctx = this.ctx;
    const o = this.allyOpts('assist', x, z);
    o.side = g;
    const n = spawnGang(ctx, rng.pick(this.defs.get(g)!.members), x, z, o);
    if (n) n.faction = g;
    return n;
  }

  // ───────────────────────── 상호작용 ─────────────────────────

  private offer(pos: THREE.Vector3): InteractOffer | null {
    const ctx = this.ctx;
    let best: InteractOffer | null = null;
    const consider = (o: InteractOffer | null): void => {
      if (o && (!best || o.dist < best.dist)) best = o;
    };
    for (const t of this.turfs) {
      if (!t.banner) continue;
      const bx = t.banner.position.x, bz = t.banner.position.z;
      const d = Math.hypot(bx - pos.x, bz - pos.z);
      if (d > 2.6) continue;
      if (t.owner !== 'player') {
        if (t.bossDownUntil > ctx.now) {
          consider({ dist: d, prompt: { key: 'E', text: '깃발을 바꿔 단다', detail: `${t.def.name}을(를) 차지 — ${this.ownerName(t.owner)} 평판 ${this.cfg.rep.capture}` }, run: () => this.capture(t) });
        } else {
          consider({ dist: d, prompt: { key: 'E', text: `${this.ownerName(t.owner)}의 깃발`, detail: '두목을 쓰러뜨려야 깃발을 바꿀 수 있다', disabled: true }, run: () => ctx.audio.uiDeny() });
        }
      } else {
        consider({
          dist: d,
          prompt: { key: 'E', text: t.tribute > 0 ? `상납금 거두기 (${formatMoney(t.tribute)})` : '내 거점에 숨는다', detail: t.tribute > 0 ? t.def.name : '수배를 식힌다 (3성까지)' },
          run: () => (t.tribute > 0 ? this.collect(t) : this.hide(t.def.name)),
        });
      }
    }
    // 은신처
    for (const g of this.defs.values()) {
      const h = g.hideout;
      const d = Math.hypot(h.x - pos.x, h.z - pos.z);
      if (d > 2.4) continue;
      const ok = this.rep[g.id] >= 30;
      consider({
        dist: d,
        prompt: ok
          ? { key: 'E', text: `${h.name}에 숨는다`, detail: ctx.wanted.level > 0 ? `${g.name}의 은신처 — 수배가 식는다` : `${g.name}의 은신처 — 한 시진 쉬어 간다` }
          : { key: 'E', text: `${h.name}`, detail: `${g.name}과 우호(+30)여야 들여보낸다`, disabled: true },
        run: () => (ok ? this.hide(h.name) : ctx.audio.uiDeny()),
      });
    }
    // 별감 인맥 (우호 별감 곁, 하루 한 번)
    if (ctx.wanted.level > 0 && this.rep.byeolgam >= 30 && this.favorDay !== ctx.time.day) {
      ctx.actors.query(pos.x, pos.z, 2.5, (a, d) => {
        if (a.kind !== 'npc' || a.faction !== 'byeolgam' || a.dead || a.isDowned(ctx.now) || a.targetId >= 0) return;
        consider({ dist: d, prompt: { key: 'E', text: '별감에게 무마를 청한다', detail: '수배 한 단계 낮춤 (하루 한 번)' }, run: () => this.favor(a as NPC) });
      });
    }
    return best;
  }

  private capture(t: TurfState): void {
    const ctx = this.ctx;
    const prev = t.owner as GangId;
    this.addRep(prev, this.cfg.rep.capture, true, `${t.def.name}을 빼앗김`);
    t.bossDownUntil = 0;
    t.bossBackDay = -1;
    // 남은 조직원은 흩어짐
    ctx.actors.query(t.sx, t.sz, 40, (a) => {
      if (a.kind === 'npc' && a.faction === prev && !a.dead) (a as NPC).bark('turf_lost', 2.2, 0.6);
    });
    this.setOwner(t, 'player');
    t.tribute = 0;
    ctx.stats.turfs = (ctx.stats.turfs ?? 0) + 1;
    ctx.audio.uiConfirm?.();
    ctx.hud.showBigMessage('구역 차지', '奪取', `${t.def.name} — 날마다 상납금 ${formatMoney(t.def.tribute)}`, 3);
  }

  private collect(t: TurfState): void {
    const ctx = this.ctx;
    ctx.player.addMoney(t.tribute);
    ctx.hud.hint(`${t.def.name} 상납금 ${formatMoney(t.tribute)}을 거뒀다`, 2);
    ctx.stats.tribute = (ctx.stats.tribute ?? 0) + t.tribute;
    t.tribute = 0;
  }

  private hide(name: string): void {
    const ctx = this.ctx;
    const lv = ctx.wanted.level;
    if (lv > this.cfg.friendly.hideoutMaxWanted) {
      ctx.hud.notify('추격이 너무 거세다 — 은신처를 들킬 수 있으니 먼저 따돌려라', 'warn', 3);
      ctx.audio.uiDeny();
      return;
    }
    ctx.hud.setFade(1);
    setTimeout(() => {
      ctx.wanted.clear(false);
      ctx.time.jumpToHour((ctx.time.hour + 1) % 24);
      ctx.player.actor.hp = Math.min(ctx.player.actor.hpMax, ctx.player.actor.hp + 40);
      ctx.hud.setFade(0);
      ctx.hud.notify(lv > 0 ? `${name}에 숨어 한 시진을 보냈다 — 추격이 끊겼다` : `${name}에서 한 시진 쉬었다`, 'seal', 3);
    }, 700);
  }

  private favor(n: NPC): void {
    const ctx = this.ctx;
    this.favorDay = ctx.time.day;
    ctx.wanted.setLevel(Math.max(0, ctx.wanted.level - 1));
    n.bark('gang_friendly', 2.2);
    ctx.hud.notify('별감이 포도청에 말을 넣어 주었다 — 수배 한 단계 내려감', 'seal', 3);
  }

  // ───────────────────────── 탈환 ─────────────────────────

  private startRaid(t: TurfState): void {
    const g = (this.cfg.turfs.find((x) => x.id === t.def.id)?.owner ?? 'geomgye') as GangId;
    const raid = new TurfRaid(this.ctx, this, t, g);
    t.raid = raid;
    this.ctx.events.start(raid);
  }

  raidEnded(t: TurfState, lost: boolean, by: GangId): void {
    t.raid = null;
    if (lost) this.setOwner(t, by);
  }

  spawnRaider(g: GangId, x: number, z: number, ax: number, az: number): NPC | null {
    const n = this.spawnMember(g, x, z, 'ambush', ax, az, 25);
    if (n && n.brain instanceof GangAI) {
      n.brain.o.task = 'brawl';
      n.brain.o.isEnemy = (a: Actor) => a.faction === 'player' || (a.kind === 'npc' && (a as NPC).brain instanceof GangAI && ((a as NPC).brain as GangAI).side === 'player');
      n.brain.o.hostileToPlayer = () => true;
    }
    return n;
  }

  // ───────────────────────── HUD ─────────────────────────

  hudTurfs(): HudTurf[] | null {
    if (!this.turfsDirty) return null;
    this.turfsDirty = false;
    return this.turfs.map((t) => ({
      id: t.def.id,
      name: t.def.name,
      rect: t.def.rect,
      owner: t.owner,
      ownerName: this.ownerName(t.owner),
      color: this.ownerColor(t.owner),
      stronghold: { x: t.sx, z: t.sz, name: t.def.stronghold.name },
    }));
  }

  turfHere(): HudTurfHere | null {
    const p = this.ctx.player.actor.pos;
    const t = this.turfAt(p.x, p.z);
    if (!t) {
      this.lastHere = null;
      return null;
    }
    const mine = t.owner === 'player';
    const rep = mine ? 100 : this.rep[t.owner as GangId];
    const standing = mine ? '내 구역' : this.standing(rep);
    const l = this.lastHere;
    const color = this.ownerColor(t.owner);
    if (l && l.name === t.def.name && l.rep === Math.round(rep) && l.standing === standing && l.color === color) return l;
    this.lastHere = { name: t.def.name, ownerName: this.ownerName(t.owner), color, rep: Math.round(rep), standing, hostile: !mine && this.isHostile(t.owner as GangId) };
    return this.lastHere;
  }

  blips(out: HudBlip[]): void {
    const p = this.ctx.player.actor.pos;
    for (const t of this.turfs) {
      if (Math.hypot(t.sx - p.x, t.sz - p.z) < 420) out.push({ x: t.sx, z: t.sz, kind: 'stronghold', color: this.ownerColor(t.owner) });
    }
    for (const g of this.defs.values()) {
      if (this.rep[g.id] >= 30) out.push({ x: g.hideout.x, z: g.hideout.z, kind: 'hideout', color: g.color });
    }
    for (const m of this.members) {
      if (m.removed || m.dead) continue;
      const b = m.brain instanceof GangAI ? m.brain : null;
      if (b && b.o.task === 'assist' && Math.hypot(m.pos.x - p.x, m.pos.z - p.z) < 120) out.push({ x: m.pos.x, z: m.pos.z, kind: 'ally', color: b.side === 'player' ? PLAYER_COLOR : this.ownerColor(b.side as GangId) });
    }
    for (const t of this.turfs) for (const a of t.allies) if (!a.removed && !a.dead) out.push({ x: a.pos.x, z: a.pos.z, kind: 'ally', color: PLAYER_COLOR });
  }

  status(): Pick<StatusInfo, 'factions' | 'holdings'> {
    const factions = [...this.defs.values()].map((g) => {
      const rep = Math.round(this.rep[g.id]);
      const st = this.standing(rep);
      const perk = rep >= 30 ? g.perkFriendly : rep <= -30 ? '구역에 들어서면 조직원이 덤비고 매복한다' : '건드리지 않으면 간섭하지 않는다';
      return { id: g.id, name: g.name, hanja: g.hanja, color: g.color, rep, standing: st, turfs: this.turfs.filter((t) => t.owner === g.id).length, perk };
    });
    const holdings = this.turfs.filter((t) => t.owner === 'player').map((t) => ({ name: t.def.name, tribute: t.tribute, note: t.raid ? '탈환 습격 중!' : `날마다 ${formatMoney(t.def.tribute)}` }));
    return { factions, holdings };
  }

  /** 디버그 */
  setRep(id: string, v: number): void {
    if (isGang(id)) this.rep[id] = clamp(v, -100, 100);
  }

  serialize(): FactionSave {
    const owners: Record<string, string> = {};
    const tribute: Record<string, number> = {};
    for (const t of this.turfs) {
      owners[t.def.id] = t.owner;
      tribute[t.def.id] = t.tribute;
    }
    return { rep: { ...this.rep }, owners, tribute, favorDay: this.favorDay };
  }

  restore(s: FactionSave | undefined): void {
    if (!s) return;
    for (const g of GANGS) if (typeof s.rep?.[g] === 'number') this.rep[g] = s.rep[g];
    for (const t of this.turfs) {
      const o = s.owners?.[t.def.id];
      if (o && (o === 'player' || isGang(o)) && o !== t.owner) this.setOwner(t, o as TurfOwner);
      t.tribute = s.tribute?.[t.def.id] ?? 0;
    }
    this.favorDay = s.favorDay ?? -1;
    this.turfsDirty = true;
  }
}

/** 빼앗긴 세력이 거점을 되찾으러 옴 */
class TurfRaid implements GameEventInstance {
  readonly id = 'turf_raid';
  readonly hanja = '奪還';
  readonly tone = 'danger' as const;
  title: string;
  private raiders: NPC[] = [];
  private t = 0;
  private spawned = false;
  private readonly limit: number;

  constructor(private ctx: GameContext, private fs: FactionSystem, private turf: TurfState, private by: GangId) {
    this.title = `${fs.ownerName(by)} 탈환 습격`;
    this.limit = fs.cfg.turf.retakeGraceHours * 60;
    ctx.hud.notify(`${fs.ownerName(by)}가 ${turf.def.name}을(를) 되찾으러 온다! 거점을 지켜라`, 'danger', 4.5);
  }

  get center(): { x: number; z: number } {
    return { x: this.turf.sx, z: this.turf.sz };
  }

  text(): string {
    const alive = this.raiders.filter((r) => !r.removed && !r.dead && !r.isDowned(this.ctx.now)).length;
    return this.spawned ? `${this.turf.def.name} — 습격자 ${alive}명 남음` : `${this.turf.def.name}로 가서 거점을 지켜라`;
  }

  timer01(): number {
    return clamp(1 - this.t / this.limit, 0, 1);
  }

  update(dt: number): boolean {
    const ctx = this.ctx;
    this.t += dt * ctx.time.timeScale;
    const p = ctx.player.actor.pos;
    const d = Math.hypot(this.turf.sx - p.x, this.turf.sz - p.z);
    if (!this.spawned && d < 110) {
      this.spawned = true;
      const k = rng.int(4, 6);
      for (let i = 0; i < k; i++) {
        const s = hiddenSpot(ctx, this.turf.sx, this.turf.sz, 18, 34, undefined, 22);
        if (!s) continue;
        const n = this.fs.spawnRaider(this.by, s.x, s.z, this.turf.sx, this.turf.sz);
        if (n) this.raiders.push(n);
      }
    }
    if (this.spawned) {
      const alive = this.raiders.filter((r) => !r.removed && !r.dead && !r.isDowned(ctx.now));
      if (alive.length === 0) {
        ctx.hud.notify(`${this.turf.def.name}을(를) 지켜 냈다`, 'seal', 3.5);
        this.fs.addRep(this.by, -6, false);
        this.fs.raidEnded(this.turf, false, this.by);
        return true;
      }
    }
    if (this.t >= this.limit) {
      const lost = !this.spawned || d > 60;
      if (!lost) {
        this.t = this.limit - 30;
        return false;
      }
      this.fs.raidEnded(this.turf, true, this.by);
      return true;
    }
    return false;
  }

  end(): void {
    for (const r of this.raiders) {
      if (r.removed) continue;
      r.persistent = false;
      r.keepUntil = this.ctx.now + 5;
    }
  }
}
