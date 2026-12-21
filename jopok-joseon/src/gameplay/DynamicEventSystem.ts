import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { GangId } from '../core/types';
import type { HudBlip, HudEvent } from '../ui/HudTypes';
import type { InteractOffer } from './PlayerController';
import type { Actor } from './Actor';
import type { NPC } from '../ai/NPC';
import { GangAI, spawnGang } from '../ai/GangAI';
import type { Vehicle } from './VehicleSystem';
import { clamp, formatMoney } from '../core/MathUtil';
import { rng } from '../core/Random';
import { hy } from '../world/HanyangScale';

/** 진행 중인 돌발 사건 하나 */
export interface GameEventInstance {
  readonly id: string;
  readonly hanja: string;
  readonly tone: 'info' | 'danger';
  title: string;
  readonly center: { x: number; z: number };
  text(): string;
  timer01(): number | null;
  /** true 를 돌려주면 끝 */
  update(dt: number): boolean;
  end(): void;
  offer?(pos: THREE.Vector3): InteractOffer | null;
  /** 이 사건 때문에 치안이 마비된 곳 (살인 말고는 신고 안 됨) */
  lawless?(x: number, z: number): boolean;
  /** 관헌이 혼란에 빠진 곳 (포졸이 수배자를 못 알아봄) */
  chaos?(x: number, z: number): boolean;
}

const TYPES: { id: string; name: string }[] = [
  { id: 'amhaeng', name: '암행어사 출두' },
  { id: 'seokjeon', name: '석전' },
  { id: 'brawl', name: '유곽쟁웅 (기방 난투)' },
  { id: 'segok', name: '세곡 행렬' },
];

/** 낮 동안 n 게임분 = 현실 초 (배속 반영) */
const gameMin = (ctx: GameContext, dt: number): number => dt * ctx.time.timeScale;

/**
 * 돌발 사건 (M3): 암행어사 출두, 석전, 유곽쟁웅, 세곡 행렬 (+ 세력 탈환 습격)
 */
export class DynamicEventSystem {
  readonly active: GameEventInstance[] = [];
  private lastRollSijin = -1;
  private cooldownUntilDay = -1;

  constructor(private ctx: GameContext) {}

  init(): void {
    const ctx = this.ctx;
    ctx.bus.on('time:sijin', () => this.roll());
    ctx.player.providers.push((p) => this.offer(p));
  }

  get world(): GameEventInstance | null {
    return this.active.find((e) => e.id !== 'turf_raid') ?? null;
  }

  eventTypes(): { id: string; name: string }[] {
    return TYPES;
  }

  start(e: GameEventInstance): void {
    this.active.push(e);
  }

  trigger(id: string): boolean {
    const ctx = this.ctx;
    const w = this.world;
    if (w) {
      w.end();
      this.active.splice(this.active.indexOf(w), 1);
    }
    let e: GameEventInstance | null = null;
    try {
      if (id === 'amhaeng') e = new AmhaengEvent(ctx);
      else if (id === 'seokjeon') e = new SeokjeonEvent(ctx);
      else if (id === 'brawl') e = new BrawlEvent(ctx);
      else if (id === 'segok') e = new SegokEvent(ctx);
    } catch (err) {
      console.warn('event start failed', err);
      e = null;
    }
    if (!e) return false;
    this.start(e);
    return true;
  }

  /** 시진마다 사건이 일어날지 굴림 */
  private roll(): void {
    const ctx = this.ctx;
    const s = ctx.time.sijinIndex;
    if (s === this.lastRollSijin) return;
    this.lastRollSijin = s;
    if (this.world || ctx.prison.jailed || ctx.time.day < this.cooldownUntilDay) return;
    const h = ctx.time.hour;
    const season = ctx.time.season;
    const cands: [string, number][] = [];
    if (h >= 9 && h < 16) cands.push(['amhaeng', 0.05]);
    if (h >= 10 && h < 16 && (season === 'spring' || season === 'winter')) cands.push(['seokjeon', ctx.time.lunarDay === 15 ? 0.6 : 0.08]);
    if (h >= 19 || h < 2) cands.push(['brawl', 0.12]);
    if (h >= 7 && h < 14) cands.push(['segok', season === 'autumn' ? 0.22 : 0.03]);
    for (const [id, p] of cands) {
      if (rng.chance(p)) {
        if (this.trigger(id)) this.cooldownUntilDay = ctx.time.day;
        return;
      }
    }
  }

  update(dt: number): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const e = this.active[i];
      let done = false;
      try {
        done = e.update(dt);
      } catch (err) {
        console.warn('event update failed', err);
        done = true;
      }
      if (done) {
        e.end();
        this.active.splice(i, 1);
      }
    }
  }

  lawless(x: number, z: number): boolean {
    for (const e of this.active) if (e.lawless?.(x, z)) return true;
    return false;
  }

  chaosAt(x: number, z: number): boolean {
    for (const e of this.active) if (e.chaos?.(x, z)) return true;
    return false;
  }

  private offer(pos: THREE.Vector3): InteractOffer | null {
    let best: InteractOffer | null = null;
    for (const e of this.active) {
      const o = e.offer?.(pos);
      if (o && (!best || o.dist < best.dist)) best = o;
    }
    return best;
  }

  hud(): HudEvent | null {
    const e = this.active.find((x) => x.tone === 'danger') ?? this.active[0];
    if (!e) return null;
    return { id: e.id, title: e.title, hanja: e.hanja, text: e.text(), timer01: e.timer01(), tone: e.tone };
  }

  blips(out: HudBlip[]): void {
    for (const e of this.active) out.push({ x: e.center.x, z: e.center.z, kind: 'event' });
  }
}

// ───────────────────────── 공통 ─────────────────────────

function releaseAll(ctx: GameContext, list: NPC[]): void {
  for (const n of list) {
    if (n.removed) continue;
    n.persistent = false;
    n.keepUntil = ctx.now + 6;
    if (n.brain instanceof GangAI) {
      n.brain.o.task = 'patrol';
      n.brain.o.radius = 20;
      n.brain.o.isEnemy = () => false;
      n.targetId = -1;
    }
  }
}

function standing(ctx: GameContext, list: NPC[]): number {
  return list.filter((n) => !n.removed && !n.dead && !n.isDowned(ctx.now) && n.hp > n.hpMax * 0.15).length;
}

// ───────────────────────── 암행어사 출두 ─────────────────────────

class AmhaengEvent implements GameEventInstance {
  readonly id = 'amhaeng';
  readonly hanja = '출두';
  readonly tone = 'info' as const;
  title = '암행어사 출두';
  readonly center: { x: number; z: number };
  private party: NPC[] = [];
  private t = 0;
  private readonly limit = 150;
  private treasury: THREE.Object3D | null = null;
  private treasuryPos = new THREE.Vector3();
  private looted = false;
  private captive: NPC | null = null;
  private captiveGang: GangId;
  private freed = false;
  private cellDoor = new THREE.Vector3();
  private announced = false;

  constructor(private ctx: GameContext) {
    const o = ctx.world.oksa;
    const gw = ctx.zones.gwana[0];
    this.center = { x: gw?.cx ?? 281, z: gw?.cz ?? -300 };
    // 어사 일행 (관아 앞마당)
    const front = ctx.nav.nearestWalkable(this.center.x, this.center.z + 30, 12) ?? { x: 281, z: -266 };
    const boss = spawnGang(ctx, 'amhaeng', front.x, front.z, this.opts(front.x, front.z, 'guard'));
    if (boss) this.party.push(boss);
    for (let i = 0; i < 5; i++) {
      const w = ctx.nav.nearestWalkable(front.x + rng.range(-5, 5), front.z + rng.range(-4, 4), 6);
      if (!w) continue;
      const n = spawnGang(ctx, 'yeokjol', w.x, w.z, this.opts(w.x, w.z, 'guard'));
      if (n) this.party.push(n);
    }
    for (const n of this.party) n.faction = 'law';
    // 국고 궤짝 (옥사 동쪽)
    if (o) {
      const [tx, tz] = this.toWorld(7.4, 1.4);
      this.treasuryPos.set(tx, o.y, tz);
      const chest = ctx.assets.create('prop_rice_sacks');
      chest.position.copy(this.treasuryPos);
      ctx.world.dynamicRoot.add(chest);
      this.treasury = chest;
      const [dx, dz] = this.toWorld(0, 3.25);
      this.cellDoor.set(dx, o.y, dz);
    }
    // 갇힌 세력 동료
    const fs = ctx.factions;
    const best = (['geomgye', 'byeolgam', 'mapo', 'busang'] as GangId[]).sort((a, b) => fs.rep[b] - fs.rep[a])[0];
    this.captiveGang = best;
    if (o && !ctx.prison.jailed) {
      const [cx, cz] = this.toWorld(-2, 1.9);
      const def = fs.defs.get(best)!;
      const n = spawnGang(ctx, def.members[0], cx, cz, {
        task: 'guard', side: best, anchorX: cx, anchorZ: cz, radius: 1,
        hostileToPlayer: () => false, isEnemy: () => false,
      });
      if (n) {
        n.faction = best;
        n.pos.y = o.y + 0.32;
        n.locoOverride = 'cower';
        this.captive = n;
      }
    }
    if (ctx.prison.jailed) ctx.prison.chaosOpen();
    ctx.hud.showBigMessage('암행어사 출두요!', '암행어사 출두', '좌포도청이 발칵 뒤집혔다 — 국고와 옥사가 비었다', 3.2);
    ctx.audio.gong?.(new THREE.Vector3(this.center.x, 0, this.center.z));
  }

  private toWorld(lx: number, lz: number): [number, number] {
    const o = this.ctx.world.oksa!;
    const c = Math.cos(o.rot), s = Math.sin(o.rot);
    return [o.x + lx * c + lz * s, o.z - lx * s + lz * c];
  }

  private opts(x: number, z: number, task: 'guard'): GangAI['o'] {
    return {
      task, side: 'amhaeng', anchorX: x, anchorZ: z, radius: 6,
      hostileToPlayer: () => false,
      isEnemy: (a: Actor) => a.kind === 'npc' && a.targetId >= 0 && this.party.some((p) => p.id === a.targetId),
    };
  }

  text(): string {
    if (!this.looted && !this.freed) return '관아가 어수선한 틈 — 옥사 동쪽 국고, 옥문 안의 동료';
    if (!this.looted) return '국고 궤짝이 아직 남았다 (옥사 동쪽)';
    if (!this.freed && this.captive) return '옥에 갇힌 동료를 빼낼 수 있다';
    return '어사 일행이 장부를 뒤지고 있다';
  }

  timer01(): number {
    return clamp(1 - this.t / this.limit, 0, 1);
  }

  chaos(x: number, z: number): boolean {
    return Math.hypot(x - this.center.x, z - this.center.z) < 75;
  }

  update(dt: number): boolean {
    const ctx = this.ctx;
    this.t += gameMin(ctx, dt);
    if (!this.announced && this.t > 2) {
      this.announced = true;
      for (const n of this.party) n.bark(n.def2.barks, 3);
    }
    if (rng.chance(dt * 0.15) && this.party.length) rng.pick(this.party).bark(rng.pick(this.party).def2.barks, 2.2);
    // 관아 포졸들이 갈팡질팡 (움츠림)
    if (rng.chance(dt * 2)) {
      ctx.actors.query(this.center.x, this.center.z, 60, (a) => {
        if (a.kind === 'npc' && a.faction === 'law' && !this.party.includes(a as NPC) && !a.dead && rng.chance(0.1)) (a as NPC).bark('law_lost', 2, 0.3);
      });
    }
    if (this.captive && !this.freed && !this.captive.dead) this.captive.locoOverride = 'cower';
    return this.t >= this.limit;
  }

  offer(pos: THREE.Vector3): InteractOffer | null {
    const ctx = this.ctx;
    if (this.treasury && !this.looted) {
      const d = Math.hypot(pos.x - this.treasuryPos.x, pos.z - this.treasuryPos.z);
      if (d < 2.4) return { dist: d, prompt: { key: 'E', text: '관아 국고를 턴다', detail: '어사 일행 눈에 띄면 2성' }, run: () => this.loot() };
    }
    if (this.captive && !this.freed && !ctx.prison.jailed) {
      const d = Math.hypot(pos.x - this.cellDoor.x, pos.z - this.cellDoor.z);
      if (d < 2.2) {
        const g = ctx.factions.defs.get(this.captiveGang)!;
        return { dist: d, prompt: { key: 'E', text: '옥문을 따고 동료를 빼낸다', detail: `${g.name} 평판 +${ctx.data.factions.hanyang.rep.favor}` }, run: () => this.free() };
      }
    }
    return null;
  }

  private loot(): void {
    const ctx = this.ctx;
    this.looted = true;
    const amt = rng.int(450, 800);
    ctx.player.addMoney(amt);
    ctx.audio.coin();
    ctx.hud.notify(`국고에서 엽전 ${formatMoney(amt)}을 챙겼다`, 'seal', 3);
    this.treasury?.removeFromParent();
    this.treasury = null;
    // 어사 일행만 신고함
    const seen = this.party.some((n) => !n.dead && !n.isDowned(ctx.now) && Math.hypot(n.pos.x - this.treasuryPos.x, n.pos.z - this.treasuryPos.z) < 22);
    if (seen) ctx.wanted.reportCrime('treasury_theft', this.treasuryPos.clone());
    else ctx.hud.hint('난리 통에 아무도 보지 못했다', 1.8);
  }

  private free(): void {
    const ctx = this.ctx;
    const c = this.captive!;
    this.freed = true;
    const g = this.captiveGang;
    ctx.factions.addRep(g, ctx.data.factions.hanyang.rep.favor, false, '옥에서 동료를 빼냄');
    c.locoOverride = null;
    c.pos.set(this.cellDoor.x, ctx.world.surfaceY(this.cellDoor.x, this.cellDoor.z, 30), this.cellDoor.z);
    if (c.brain instanceof GangAI) {
      c.brain.o.task = 'assist';
      c.brain.o.isEnemy = (a: Actor) => a.faction === 'law' && a.targetId === ctx.player.actor.id;
    }
    c.bark('ally', 2.5);
    c.keepUntil = ctx.now + 60;
    setTimeout(() => {
      if (!c.removed) {
        c.persistent = false;
      }
    }, 60000);
    const seen = this.party.some((n) => !n.dead && Math.hypot(n.pos.x - c.pos.x, n.pos.z - c.pos.z) < 18);
    if (seen) ctx.wanted.reportCrime('prisoner_release', c.pos.clone());
    ctx.hud.notify('동료가 옥문을 빠져나왔다', 'seal', 3);
  }

  end(): void {
    const ctx = this.ctx;
    releaseAll(ctx, this.party);
    if (this.captive && !this.freed && !this.captive.removed) ctx.npcs.despawn(this.captive);
    this.treasury?.removeFromParent();
    ctx.hud.hint('어사 일행이 관아를 떠났다', 2);
  }
}

// ───────────────────────── 석전 ─────────────────────────

class SeokjeonEvent implements GameEventInstance {
  readonly id = 'seokjeon';
  readonly hanja = '석전';
  readonly tone = 'info' as const;
  title = '석전 — 칠패 들판';
  readonly center: { x: number; z: number };
  private east: NPC[] = [];
  private west: NPC[] = [];
  private joined: 'east' | 'west' | 'watch' | null = null;
  private asking = false;
  private t = 0;
  private readonly limit = 120;
  private result = false;
  private readonly R = 46;

  constructor(private ctx: GameContext) {
    const c = ctx.nav.nearestWalkable(-15, 384, 15) ?? { x: -15, z: 384 };
    this.center = c;
    const n = 7;
    for (const side of ['east', 'west'] as const) {
      const sx = c.x + (side === 'east' ? 13 : -13);
      for (let i = 0; i < n; i++) {
        const w = ctx.nav.nearestWalkable(sx + rng.range(-4, 4), c.z + rng.range(-10, 10), 6);
        if (!w) continue;
        const npc = spawnGang(ctx, side === 'east' ? 'seokjeon_east' : 'seokjeon_west', w.x, w.z, {
          task: 'brawl', side, anchorX: c.x, anchorZ: c.z, radius: 14, thrower: i % 5 !== 4,
          hostileToPlayer: () => this.joined !== null && this.joined !== 'watch' && this.joined !== side,
          isEnemy: (a: Actor) => a.kind === 'npc' && (a as NPC).brain instanceof GangAI && ((a as NPC).brain as GangAI).side === (side === 'east' ? 'west' : 'east'),
        });
        if (!npc) continue;
        npc.faction = 'citizen';
        (side === 'east' ? this.east : this.west).push(npc);
      }
    }
    ctx.hud.notify('칠패 들판에서 석전이 벌어졌다 — 동편(칠패)과 서편(서강)이 돌을 던진다', 'info', 4.5);
  }

  lawless(x: number, z: number): boolean {
    return Math.hypot(x - this.center.x, z - this.center.z) < this.R + 15;
  }

  chaos(x: number, z: number): boolean {
    return this.lawless(x, z);
  }

  text(): string {
    const e = standing(this.ctx, this.east), w = standing(this.ctx, this.west);
    const me = this.joined === 'east' ? ' · 나는 동편' : this.joined === 'west' ? ' · 나는 서편' : '';
    return `동편 ${e}명 · 서편 ${w}명${me} — 이긴 편에 상금`;
  }

  timer01(): number {
    return clamp(1 - this.t / this.limit, 0, 1);
  }

  update(dt: number): boolean {
    const ctx = this.ctx;
    this.t += gameMin(ctx, dt);
    const dp = Math.hypot(ctx.player.actor.pos.x - this.center.x, ctx.player.actor.pos.z - this.center.z);
    if (!this.joined && !this.asking && dp < 30 && !ctx.hud.modalOpen && !ctx.vehicles.active) void this.ask();
    const e = standing(ctx, this.east), w = standing(ctx, this.west);
    if (!this.result && (e === 0 || w === 0)) {
      this.result = true;
      this.finish(e === 0 ? 'west' : 'east');
      return true;
    }
    if (this.t >= this.limit) {
      ctx.hud.hint('해가 기울어 석전이 끝났다 — 승부가 나지 않았다', 2.4);
      return true;
    }
    return false;
  }

  private async ask(): Promise<void> {
    const ctx = this.ctx;
    this.asking = true;
    ctx.input.exitLock();
    const r = await ctx.hud.openModal({
      title: '석전에 끼어들겠는가',
      hanja: '석전',
      body: '동편은 칠패 장꾼(보부상 접장패가 뒤를 봐줌), 서편은 서강 뱃사람(마포패가 뒤를 봐줌)이다. 석전판에선 포졸도 손을 놓는다. 이긴 편에 서면 상금과 평판을 얻는다.',
      options: [
        { id: 'east', label: '동편(칠패)에 선다', detail: '흰 머리띠' },
        { id: 'west', label: '서편(서강)에 선다', detail: '검은 머리띠' },
      ],
      cancelLabel: '구경만 한다',
    });
    this.joined = r === 'east' || r === 'west' ? r : 'watch';
    if (this.joined !== 'watch') ctx.hud.hint(`${this.joined === 'east' ? '동편' : '서편'}에 섰다 — 상대편을 쓰러뜨려라`, 2.4);
  }

  private finish(winner: 'east' | 'west'): void {
    const ctx = this.ctx;
    const name = winner === 'east' ? '동편(칠패)' : '서편(서강)';
    if (this.joined === winner) {
      const prize = 180;
      ctx.player.addMoney(prize);
      const g: GangId = winner === 'east' ? 'busang' : 'mapo';
      ctx.factions.addRep(g, 10, false, '석전 승리');
      ctx.hud.showBigMessage('석전 승리', '승', `${name}이 이겼다 — 상금 ${formatMoney(prize)}`, 3);
    } else if (this.joined && this.joined !== 'watch') {
      ctx.hud.notify(`${name}이 이겼다 — 우리 편이 졌다`, 'warn', 3);
    } else ctx.hud.notify(`석전은 ${name}의 승리로 끝났다`, 'info', 3);
    for (const n of winner === 'east' ? this.east : this.west) if (!n.dead && rng.chance(0.6)) n.bark('seokjeon', 2.5);
  }

  end(): void {
    releaseAll(this.ctx, this.east);
    releaseAll(this.ctx, this.west);
  }
}

// ───────────────────────── 유곽쟁웅 ─────────────────────────

class BrawlEvent implements GameEventInstance {
  readonly id = 'brawl';
  readonly hanja = '쟁웅';
  readonly tone = 'info' as const;
  title = '유곽쟁웅 — 다방골 기방 앞 난투';
  readonly center: { x: number; z: number };
  private a: NPC[] = [];
  private b: NPC[] = [];
  private t = 0;
  private readonly limit = 90;
  private helped: Record<string, number> = { byeolgam: 0, geomgye: 0 };
  private unsub: () => void;

  constructor(private ctx: GameContext) {
    const c = ctx.nav.nearestWalkable(20, -97, 10) ?? { x: 20, z: -97 };
    this.center = c;
    const fs = ctx.factions;
    const mk = (g: 'byeolgam' | 'geomgye', list: NPC[], ox: number): void => {
      const def = fs.defs.get(g)!;
      for (let i = 0; i < 4; i++) {
        const w = ctx.nav.nearestWalkable(c.x + ox + rng.range(-2, 2), c.z + rng.range(-3, 3), 5);
        if (!w) continue;
        const other = g === 'byeolgam' ? 'geomgye' : 'byeolgam';
        const n = spawnGang(ctx, def.members[i % def.members.length], w.x, w.z, {
          task: 'brawl', side: g, anchorX: c.x, anchorZ: c.z, radius: 10,
          hostileToPlayer: () => fs.isHostile(g),
          isEnemy: (x: Actor) => x.kind === 'npc' && (x as NPC).brain instanceof GangAI && ((x as NPC).brain as GangAI).side === other,
          onAlarm: (src, from) => ctx.actors.query(src.pos.x, src.pos.z, 15, (q) => {
            const br = (q as NPC).brain;
            if (q !== src && br instanceof GangAI && br.side === g) br.alarm(from);
          }),
        });
        if (n) {
          n.faction = g;
          n.hpMax = Math.round(n.hpMax * 2);
          n.hp = n.hpMax;
          list.push(n);
        }
      }
    };
    mk('byeolgam', this.a, 3);
    mk('geomgye', this.b, -3);
    this.unsub = ctx.bus.on('combat:hit', (e) => {
      if (e.attackerId !== ctx.player.actor.id) return;
      const t = ctx.actors.get(e.targetId);
      if (!t) return;
      if (this.a.includes(t as NPC)) this.helped.geomgye++;
      else if (this.b.includes(t as NPC)) this.helped.byeolgam++;
    });
    ctx.hud.notify('다방골 기방 앞에서 별감 패거리와 검계가 맞붙었다', 'info', 4);
  }

  text(): string {
    return `별감 패거리 ${standing(this.ctx, this.a)}명 · 검계 ${standing(this.ctx, this.b)}명 — 편을 들면 평판이 갈린다`;
  }

  timer01(): number {
    return clamp(1 - this.t / this.limit, 0, 1);
  }

  update(dt: number): boolean {
    const ctx = this.ctx;
    this.t += gameMin(ctx, dt);
    const sa = standing(ctx, this.a), sb = standing(ctx, this.b);
    if (sa === 0 || sb === 0) {
      const win: 'byeolgam' | 'geomgye' = sa === 0 ? 'geomgye' : 'byeolgam';
      const name = win === 'byeolgam' ? '별감 패거리' : '검계';
      if (this.helped[win] > 0) {
        ctx.factions.addRep(win, ctx.data.factions.hanyang.rep.favor * 0.7, false, '난투에서 편을 들어 줌');
        ctx.player.addMoney(60);
        ctx.hud.notify(`${name}이 이겼다 — 고맙다며 엽전 60푼을 쥐여 준다`, 'seal', 3);
      } else ctx.hud.notify(`기방 난투는 ${name}의 승리로 끝났다`, 'info', 3);
      return true;
    }
    if (this.t >= this.limit) {
      ctx.hud.notify('순라군 호각 소리에 패거리들이 흩어졌다', 'info', 3);
      return true;
    }
    return false;
  }

  end(): void {
    this.unsub();
    releaseAll(this.ctx, this.a);
    releaseAll(this.ctx, this.b);
  }
}

// ───────────────────────── 세곡 행렬 ─────────────────────────

class SegokEvent implements GameEventInstance {
  readonly id = 'segok';
  readonly hanja = '세곡';
  tone: 'info' | 'danger' = 'info';
  title = '세곡 행렬';
  private carts: Vehicle[] = [];
  private escorts: NPC[] = [];
  private alarmed = false;
  private robbed = 0;
  private t = 0;
  private readonly limit = 420;
  private flags: THREE.Object3D[] = [];
  private unsub: () => void;

  constructor(private ctx: GameContext) {
    const vs = ctx.vehicles;
    const start = ctx.nav.nearestWalkable(-360, 400, 15) ?? { x: -360, z: 400 };
    const c0 = hy(-60, -244);
    const end = ctx.nav.nearestWalkable(c0.x, c0.z, 15) ?? c0;
    const path = ctx.nav.findPath(start.x, start.z, end.x, end.z, { wide: true, maxExpand: 90000 });
    if (!path) throw new Error('segok route');
    const route: [number, number][] = [];
    for (let i = 0; i < path.length; i += 2) route.push([path[i], path[i + 1]]);
    for (let k = 0; k < 2; k++) {
      const [sx, sz] = route[0];
      const v = vs.add('oxcart', sx - k * 7, sz + k * 2, 0, '세곡 수레');
      v.scripted = true;
      v.scriptSpeed = 1.25;
      v.convoy = true;
      v.route = route.map((p) => [p[0], p[1]] as [number, number]);
      v.routeI = 1 + k * 0;
      v.addCargo(6);
      v.onSeized = () => this.seized(v);
      try {
        const f = ctx.assets.create('prop_segok_flag');
        f.position.set(0.7, 0.9, -1.2);
        v.rig.root.add(f);
        this.flags.push(f);
      } catch {
        /* 깃발 없음 */
      }
      this.carts.push(v);
    }
    const types = ['salsu', 'salsu', 'salsu', 'sasu', 'pojol_spear'];
    for (let i = 0; i < types.length; i++) {
      const cart = this.carts[i % 2];
      const w = ctx.nav.nearestWalkable(cart.pos.x + rng.range(-3, 3), cart.pos.z + rng.range(-3, 3), 6);
      if (!w) continue;
      const n = spawnGang(ctx, types[i], w.x, w.z, {
        task: 'escort', side: 'convoy', anchorX: w.x, anchorZ: w.z, radius: 10,
        hostileToPlayer: () => this.alarmed,
        isEnemy: (a: Actor) => this.alarmed && a.kind === 'npc' && a.targetId >= 0 && (this.escorts.some((e) => e.id === a.targetId)),
        escortPos: () => (cart.convoy || cart.scripted ? { x: cart.pos.x, z: cart.pos.z } : null),
        onAlarm: () => this.alarm(),
      });
      if (n) {
        n.faction = 'law';
        this.escorts.push(n);
      }
    }
    this.unsub = ctx.bus.on('combat:hit', (e) => {
      if (e.attackerId !== ctx.player.actor.id) return;
      if (this.escorts.some((n) => n.id === e.targetId)) this.alarm();
    });
    ctx.hud.notify('경강에 세곡선이 닿았다 — 세곡 수레가 마포에서 도성으로 오른다', 'info', 4.5);
  }

  get center(): { x: number; z: number } {
    const c = this.carts.find((v) => v.convoy) ?? this.carts[0];
    return { x: c.pos.x, z: c.pos.z };
  }

  private alarm(): void {
    const ctx = this.ctx;
    if (this.alarmed) return;
    this.alarmed = true;
    this.tone = 'danger';
    this.title = '세곡 약탈';
    ctx.wanted.reportCrime('segok_robbery', ctx.player.actor.pos.clone());
    for (const n of this.escorts) {
      if (n.brain instanceof GangAI) n.brain.provoke(300);
    }
    ctx.audio.whistle(ctx.player.actor.pos);
  }

  private seized(v: Vehicle): void {
    const ctx = this.ctx;
    this.robbed++;
    const amt = rng.int(250, 400);
    ctx.player.addMoney(amt);
    ctx.hud.notify(`세곡 궤짝에서 엽전 ${formatMoney(amt)} — 쌀가마 ${v.cargo}섬은 장물아비에게`, 'seal', 4);
    this.alarm();
  }

  text(): string {
    if (this.alarmed) return this.robbed ? `수레 ${this.robbed}대를 빼앗았다 — 쌀가마는 마포 객주·피맛골 장물아비에게` : '호송 군졸이 덤빈다 — 수레를 빼앗아라(F)';
    return '군졸이 지키는 세곡 수레 두 대 — 빼앗으면(F) 곧바로 4성';
  }

  timer01(): number {
    return clamp(1 - this.t / this.limit, 0, 1);
  }

  update(dt: number): boolean {
    const ctx = this.ctx;
    this.t += gameMin(ctx, dt);
    // 경로 끝에 닿은 수레는 창고로 들어감
    for (const v of this.carts) {
      if (v.convoy && v.route && v.routeI >= v.route.length) {
        v.convoy = false;
        v.scripted = false;
        if (v !== ctx.vehicles.active) ctx.vehicles.remove(v);
      }
    }
    // 무기를 든 채 수레에 바짝 붙으면 경계
    if (!this.alarmed) {
      const p = ctx.player;
      for (const v of this.carts) {
        if (!v.convoy) continue;
        const d = Math.hypot(v.pos.x - p.actor.pos.x, v.pos.z - p.actor.pos.z);
        if (d < 3 && p.actor.weapon && p.actor.weapon.lethal && rng.chance(dt * 0.5)) {
          for (const n of this.escorts) if (!n.dead && n.distToPlayer() < 10) n.bark('law', 2);
        }
      }
    }
    const moving = this.carts.some((v) => v.convoy && this.ctx.vehicles.list.includes(v));
    if (!moving && (!this.alarmed || ctx.wanted.level === 0 || this.t > 60)) return true;
    return this.t >= this.limit;
  }

  end(): void {
    const ctx = this.ctx;
    this.unsub();
    releaseAll(ctx, this.escorts);
    for (const n of this.escorts) if (!n.removed && n.brain instanceof GangAI) n.brain.o.task = 'patrol';
    for (const v of this.carts) {
      if (v.convoy && ctx.vehicles.list.includes(v) && v !== ctx.vehicles.active) ctx.vehicles.remove(v);
      v.scripted = false;
      v.convoy = false;
    }
    for (const f of this.flags) f.removeFromParent();
  }
}

