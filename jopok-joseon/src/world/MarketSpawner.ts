import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { GamblingDef } from '../core/types';
import type { ShopDef, ShopItem } from '../ui/HudTypes';
import { pointInRect, yawTo } from '../core/MathUtil';
import { Rng, rng } from '../core/Random';
import type { Brain, NPC } from '../ai/NPC';
import { CitizenAI } from '../ai/CitizenAI';
import type { Actor } from '../gameplay/Actor';
import type { InteractOffer } from '../gameplay/PlayerController';

const OPEN_HOUR = 5; // 파루 무렵 전을 편다
const CLOSE_HOUR = 17; // 유시에 파장

type Role = 'merchant' | 'crowd' | 'drummer' | 'dancer' | 'wrestler' | 'gambler';

interface Spot {
  role: Role;
  type: string;
  x: number;
  z: number;
  yaw: number;
  npc: NPC | null;
  /** 이 시각까지 다시 세우지 않음 (도망친 뒤) */
  coolUntil: number;
  stallId?: number;
}

interface MarketStall {
  id: number;
  x: number;
  z: number;
  yaw: number;
  kind: 'cloth' | 'food' | 'goods' | 'medicine' | 'fence';
  name: string;
}

/** 장터 NPC 두뇌 — 자리 지키기 / 장터 안 서성이기. 맞거나 싸움이 나면 CitizenAI 로 넘겨 도망 */
class MarketBrain implements Brain {
  state = 'stand';
  private t = rng.range(1, 6);
  constructor(private ctx: GameContext, private sys: MarketSpawner, private n: NPC, private spot: Spot) {}
  think(dt: number): void {
    const n = this.n;
    const ctx = this.ctx;
    if (n.dead || n.isDowned(ctx.now)) {
      n.stop();
      return;
    }
    if (ctx.wanted.level >= 2 && n.distToPlayer() < 25) {
      this.panic(ctx.player.actor);
      return;
    }
    this.t -= dt;
    const s = this.spot;
    if (s.role === 'crowd') {
      if (n.arrived && this.t <= 0) {
        const r = this.sys.rect;
        const x = rng.range(r[0] + 4, r[2] - 4), z = rng.range(r[1] + 4, r[3] - 4);
        n.path = [x, z];
        n.pathI = 0;
        n.hasGoal = true;
        n.desiredSpeed = n.def2.walk * 0.85;
        this.t = rng.range(4, 12);
      }
      return;
    }
    if (Math.hypot(n.pos.x - s.x, n.pos.z - s.z) > 0.5) {
      n.path = [s.x, s.z];
      n.pathI = 0;
      n.hasGoal = true;
      n.desiredSpeed = n.def2.walk;
      return;
    }
    n.stop();
    const p = ctx.player.actor;
    const dp = n.distToPlayer();
    if ((s.role === 'merchant' || s.role === 'gambler') && dp < 4) n.yaw = yawTo(n.pos.x, n.pos.z, p.pos.x, p.pos.z);
    else n.yaw = s.yaw;
    if (s.role === 'drummer' && this.t <= 0) {
      this.t = rng.range(0.45, 0.7);
      if (dp < 40) ctx.audio.hit('blunt', n.pos);
      n.rig?.play('attack_light', { duration: 0.35 });
    }
    if (s.role === 'dancer' && this.t <= 0) {
      this.t = rng.range(1.2, 2);
      n.rig?.play(rng.chance(0.5) ? 'roll' : 'interact', { duration: 1 });
    }
    if (s.role === 'wrestler' && this.t <= 0) {
      this.t = rng.range(2, 4);
      n.rig?.play('struggle', { duration: 1.4 });
    }
    if (this.t <= 0 && dp < 9 && (s.role === 'merchant' || s.role === 'gambler')) {
      this.t = rng.range(5, 10);
      const lines = s.role === 'merchant'
        ? ['골라 골라, 장날에만 이 값이오!', '송파 장에 없는 물건은 조선 팔도에도 없소!', '구경은 공짜요, 들어와 보시오!', '보부상 물건은 믿고 사시오!']
        : ['한 판 붙어 보시려우?', '끗발 좋은 날이오, 들어오시오!'];
      ctx.bus.emit('bark', { actorId: n.id, text: rng.pick(lines), duration: 2.4 });
    }
  }
  onHurt(from: Actor | null): void {
    this.panic(from);
  }
  private panic(from: Actor | null): void {
    const n = this.n;
    this.spot.npc = null;
    this.spot.coolUntil = this.ctx.now + 120;
    n.persistent = false;
    n.keepUntil = this.ctx.now + 20;
    n.mode = 'ambient';
    const b = new CitizenAI(this.ctx, n);
    n.brain = b;
    n.onHurt = (f) => b.onHurt?.(f);
    b.onHurt?.(from ?? this.ctx.player.actor);
    this.sys.onPanic(n);
  }
}

/**
 * 5일장 — 장날(음력 끝자리 규칙)에 파루 무렵 천막·좌판·보부상·사당패·투전판·씨름판이 서고
 * 유시에 걷힌다. 플레이어가 가까울 때만 사람을 세운다.
 */
export class MarketSpawner {
  open = false;
  forced: boolean | null = null;
  readonly rect: [number, number, number, number];
  private root = new THREE.Group();
  private spots: Spot[] = [];
  private stalls: MarketStall[] = [];
  private gambles: GamblingDef[] = [];
  private ssireum = new THREE.Vector3();
  private checkT = 0;
  private builtDay = -1;
  private wrestleCd = 0;

  constructor(private ctx: GameContext) {
    this.rect = ctx.data.map.m2.fiveDayMarket.rect;
  }

  init(): void {
    const ctx = this.ctx;
    ctx.world.dynamicRoot.add(this.root);
    ctx.player.providers.push((p) => this.stallOffer(p));
    ctx.player.providers.push((p) => this.ssireumOffer(p));
    this.refresh(true);
  }

  get def() {
    return this.ctx.data.map.m2.fiveDayMarket;
  }

  get isMarketDay(): boolean {
    return this.ctx.time.isMarketDay(this.def.cycle);
  }

  private shouldOpen(): boolean {
    if (this.forced !== null) return this.forced;
    const h = this.ctx.time.hour;
    return this.isMarketDay && h >= OPEN_HOUR && h < CLOSE_HOUR && !this.ctx.time.curfew;
  }

  contains(x: number, z: number): boolean {
    return pointInRect(x, z, this.rect, 2);
  }

  toggleForced(): boolean {
    this.forced = this.open ? false : true;
    this.refresh(true);
    return this.open;
  }

  private refresh(force = false): void {
    const want = this.shouldOpen();
    if (want === this.open && !force) return;
    if (want && !this.open) this.build();
    else if (!want && this.open) this.teardown();
  }

  // ───────────────────────── 장 세우기 ─────────────────────────

  private build(): void {
    const ctx = this.ctx;
    this.open = true;
    this.builtDay = ctx.time.day;
    const R = new Rng(1791 + ctx.time.day * 31);
    const [x0, z0, x1, z1] = this.rect;
    const cy = (x: number, z: number) => ctx.world.surfaceY(x, z, 30);
    const add = (id: string, x: number, z: number, yaw: number, params?: Record<string, unknown>) => {
      const o = ctx.assets.create(id, params as never);
      o.position.set(x, cy(x, z), z);
      o.rotation.y = yaw;
      this.root.add(o);
      return o;
    };
    this.spots = [];
    this.stalls = [];
    this.gambles = [];
    // 가운데 장길 (동서) 양쪽에 천막·좌판 줄
    const midZ = (z0 + z1) / 2;
    const kinds: MarketStall['kind'][] = ['cloth', 'food', 'goods', 'food', 'medicine', 'goods', 'cloth', 'fence', 'food', 'goods'];
    const names: Record<MarketStall['kind'], string> = { cloth: '포목전', food: '국밥·떡 좌판', goods: '보부상 잡화', medicine: '약초 좌판', fence: '장돌림 거간' };
    let id = 0;
    for (let x = x0 + 10, i = 0; x < x1 - 8; x += 13, i++) {
      for (const side of [-1, 1]) {
        const sz = midZ + side * 7.5;
        const yaw = side < 0 ? 0 : Math.PI;
        const tent = R.next() < 0.6;
        add(tent ? 'prop_tent' : 'prop_stall', x + R.range(-1, 1), sz, yaw);
        const kind = kinds[(i * 2 + (side > 0 ? 1 : 0)) % kinds.length];
        const st: MarketStall = { id: id++, x, z: sz + side * -1.6, yaw, kind, name: names[kind] };
        this.stalls.push(st);
        this.spots.push({ role: 'merchant', type: kind === 'goods' ? 'bobusang' : kind === 'fence' ? 'nobi' : 'merchant', x, z: sz + side * 1.4, yaw: yaw + Math.PI, npc: null, coolUntil: 0, stallId: st.id });
        if (R.next() < 0.5) add('prop_cargo_sack', x + 2.2, sz + side * 0.8, R.next() * 6);
        if (R.next() < 0.4) add('prop_jar', x - 2.3, sz + side * 0.5, 0);
      }
    }
    // 사당패 놀이마당 (서쪽 끝)
    const px = x0 + 6, pz = midZ;
    add('prop_drum', px - 1.5, pz - 2.5, 0.4);
    add('prop_janggu', px + 1.5, pz - 2.5, -0.4);
    this.spots.push({ role: 'drummer', type: 'sangmin_m', x: px - 1.5, z: pz - 3.4, yaw: 0, npc: null, coolUntil: 0 });
    this.spots.push({ role: 'drummer', type: 'sangmin_m', x: px + 1.5, z: pz - 3.4, yaw: 0, npc: null, coolUntil: 0 });
    this.spots.push({ role: 'dancer', type: 'sangmin_f', x: px, z: pz, yaw: Math.PI / 2, npc: null, coolUntil: 0 });
    // 씨름판 (동쪽 끝)
    const wx = x1 - 10, wz = midZ;
    add('prop_ssireum_ring', wx, wz, 0);
    this.ssireum.set(wx, cy(wx, wz), wz);
    this.spots.push({ role: 'wrestler', type: 'sangmin_m', x: wx - 0.6, z: wz, yaw: Math.PI / 2, npc: null, coolUntil: 0 });
    this.spots.push({ role: 'wrestler', type: 'sangmin_m', x: wx + 0.6, z: wz, yaw: -Math.PI / 2, npc: null, coolUntil: 0 });
    // 투전판·윷판
    const tj: GamblingDef = { id: 'market_tujeon', game: 'tujeon', name: '송파장 투전판', opponent: '장돌뱅이 투전꾼', x: x0 + 30, z: z1 - 5, minBet: 5, maxBet: 300, houseEdge: -0.04 };
    const yt: GamblingDef = { id: 'market_yut', game: 'yut', name: '송파장 윷판', opponent: '장꾼 노인', x: x0 + 62, z: z1 - 5, minBet: 5, maxBet: 200, houseEdge: 0 };
    for (const g of [tj, yt]) {
      add(g.game === 'yut' ? 'prop_yut_mat' : 'prop_tujeon_mat', g.x, g.z, 0);
      this.gambles.push(g);
      this.spots.push({ role: 'gambler', type: 'sangmin_m', x: g.x, z: g.z - 1.3, yaw: 0, npc: null, coolUntil: 0 });
    }
    // 장꾼 무리
    const crowdTypes = ['sangmin_m', 'sangmin_f', 'bobusang', 'sangmin_m', 'yangban', 'nobi', 'sangmin_f', 'bobusang'];
    const crowdN = this.ctx.time.season === 'autumn' ? 22 : 14;
    for (let i = 0; i < crowdN; i++) {
      const x = R.range(x0 + 6, x1 - 6), z = R.range(z0 + 6, z1 - 6);
      this.spots.push({ role: 'crowd', type: crowdTypes[i % crowdTypes.length], x, z, yaw: 0, npc: null, coolUntil: 0 });
    }
    // 장터 깃발
    add('prop_banner_jumak', x0 + 2, midZ - 10, 0, { text: '송파장' });
    if (this.ctx.player.actor.pos.distanceTo(new THREE.Vector3((x0 + x1) / 2, 0, midZ)) < 400) {
      ctx.hud.notify(`${this.def.name}(${this.def.hanja})이 섰다 — 칠패 동쪽 들판`, 'info', 4);
    }
    ctx.bus.emit('market:fiveday', { open: true });
  }

  private teardown(): void {
    const ctx = this.ctx;
    this.open = false;
    for (const s of this.spots) {
      if (s.npc && !s.npc.removed) {
        s.npc.persistent = false;
        s.npc.keepUntil = 0;
        ctx.npcs.despawnWhenUnseen(s.npc);
        if (!s.npc.removed) {
          // 화면에 보이면 집으로 돌려보냄
          s.npc.mode = 'ambient';
          const b = new CitizenAI(ctx, s.npc);
          s.npc.brain = b;
          b.pickWander();
        }
      }
    }
    this.spots = [];
    this.stalls = [];
    this.gambles = [];
    for (const c of [...this.root.children]) {
      c.removeFromParent();
      c.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.geometry && !(m.geometry.userData as { shared?: boolean }).shared) m.geometry.dispose?.();
      });
    }
    ctx.bus.emit('market:fiveday', { open: false });
  }

  onPanic(_n: NPC): void {
    // 장터에서 소란 — 근처 장꾼도 흩어짐
    const ctx = this.ctx;
    for (const s of this.spots) {
      if (!s.npc || s.npc.removed) continue;
      if (s.npc.distToPlayer() < 14 && rng.chance(0.6)) s.npc.brain.onHurt?.(ctx.player.actor);
    }
  }

  // ───────────────────────── 사람 세우기 ─────────────────────────

  private populate(): void {
    const ctx = this.ctx;
    const p = ctx.player.actor.pos;
    const cx = (this.rect[0] + this.rect[2]) / 2, cz = (this.rect[1] + this.rect[3]) / 2;
    const d = Math.hypot(p.x - cx, p.z - cz);
    if (d > 260) {
      // 멀면 사람을 거둬들임 (천막은 남김)
      for (const s of this.spots) {
        if (s.npc && !s.npc.removed && s.npc.brain instanceof MarketBrain) {
          ctx.npcs.despawn(s.npc);
        }
        s.npc = null;
      }
      return;
    }
    let budget = 4; // 한 번에 몇 명씩
    for (const s of this.spots) {
      if (s.npc && (s.npc.removed || s.npc.dead)) s.npc = null;
      if (s.npc || ctx.now < s.coolUntil || budget <= 0) continue;
      const n = ctx.npcs.spawn(s.type, s.x, s.z, 'guard');
      if (!n) continue;
      n.persistent = true;
      n.keepUntil = Infinity;
      n.yaw = s.yaw;
      const b = new MarketBrain(ctx, this, n, s);
      n.brain = b;
      n.onHurt = (f) => b.onHurt(f);
      s.npc = n;
      budget--;
    }
  }

  // ───────────────────────── 상호작용 ─────────────────────────

  gambleSpotNear(pos: THREE.Vector3, r: number): { def: GamblingDef; dist: number } | null {
    if (!this.open) return null;
    let best: GamblingDef | null = null;
    let bd = r;
    for (const g of this.gambles) {
      const d = Math.hypot(g.x - pos.x, g.z - pos.z);
      if (d < bd) {
        bd = d;
        best = g;
      }
    }
    return best ? { def: best, dist: bd } : null;
  }

  private stallOffer(pos: THREE.Vector3): InteractOffer | null {
    if (!this.open) return null;
    let best: MarketStall | null = null;
    let bd = 2.4;
    for (const s of this.stalls) {
      const d = Math.hypot(s.x - pos.x, s.z - pos.z);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    if (!best) return null;
    const st = best;
    const spot = this.spots.find((s) => s.stallId === st.id);
    const manned = !!spot?.npc && !spot.npc.removed && !spot.npc.dead && spot.npc.brain instanceof MarketBrain;
    return {
      dist: bd,
      prompt: { key: 'E', text: `${st.name} 구경`, detail: manned ? (st.kind === 'fence' ? '장물도 슬쩍 받는다' : '장날 물건') : '주인이 없다', disabled: !manned },
      run: () => {
        if (manned) void this.openStall(st);
      },
    };
  }

  private stallDef(st: MarketStall): ShopDef {
    const ctx = this.ctx;
    const eco = ctx.data.economy;
    const p = ctx.player;
    const buy: ShopItem[] = [];
    const R = new Rng(st.id * 97 + this.builtDay);
    const disc = 0.85 * ctx.factions.priceMul('market', 'buy');
    const pushItem = (id: string, mult = disc) => {
      const it = eco.items[id];
      if (!it) return;
      const price = Math.round(it.price * mult);
      buy.push({ id: `item:${id}:${price}`, name: it.name, price, detail: it.description, disabled: p.money < price, contraband: !!it.contraband });
    };
    const pushOutfit = (id: string) => {
      const o = eco.outfits[id];
      const price = Math.round(o.price * disc);
      const owned = ctx.economy.outfits.has(id);
      buy.push({ id: `outfit:${id}:${price}`, name: o.name, hanja: o.hanja, price, detail: owned ? '이미 가지고 있다' : o.description, disabled: owned || p.money < price });
    };
    const food = (name: string, price: number, heal: number) => buy.push({ id: `food:${heal}:${price}`, name, price, detail: `그 자리에서 먹는다 (혈기 +${heal})`, disabled: p.money < price });
    switch (st.kind) {
      case 'cloth': pushOutfit('bobusang'); pushOutfit('wanderer'); if (R.next() < 0.5) pushOutfit('yangban'); break;
      case 'food': food('국밥 한 그릇', 12, 30); food('빈대떡', 6, 14); food('엿', 3, 6); break;
      case 'goods': pushOutfit('bobusang'); pushItem('cheongsimhwan', 0.95); break;
      case 'medicine': pushItem('cheongsimhwan', 0.75); break;
      case 'fence': pushItem('hopae_forged', 1.1); pushItem('gunho_note', 1.0); break;
    }
    let sell: ShopItem[] | undefined;
    if (st.kind === 'fence') {
      sell = [];
      for (const [id, n] of Object.entries(ctx.economy.items)) {
        const it = eco.items[id];
        if (!it?.contraband || id === 'hopae_forged' || id === 'gunho_note') continue;
        sell.push({ id: `item:${id}`, name: it.name, price: Math.round(it.price * 0.62), count: n, contraband: true, detail: it.description });
      }
    }
    return { title: `${this.def.name} ${st.name}`, hanja: this.def.hanja, body: st.kind === 'fence' ? '"장날엔 물건이 섞여 돌아서 아무도 출처를 안 묻지."' : '"장날 값이오. 오늘 지나면 이 값 없소!"', money: p.money, buy, sell };
  }

  private async openStall(st: MarketStall): Promise<void> {
    const ctx = this.ctx;
    const p = ctx.player;
    p.busy = true;
    ctx.input.exitLock();
    await ctx.hud.openShop(this.stallDef(st), {
      onBuy: (id) => {
        const [kind, ref, priceS] = id.split(':');
        const price = Number(priceS) || 0;
        if (p.money < price) {
          ctx.audio.uiDeny();
          return this.stallDef(st);
        }
        if (kind === 'outfit') {
          if (ctx.economy.outfits.has(ref)) return this.stallDef(st);
          ctx.economy.giveOutfit(ref);
        } else if (kind === 'item') {
          ctx.economy.give(ref, 1);
          if (ref === 'gunho_note') ctx.disguise.buyGunhoNote();
        } else if (kind === 'food') {
          const a = p.actor;
          a.hp = Math.min(a.hpMax, a.hp + Number(ref));
        }
        p.addMoney(-price);
        ctx.audio.coin();
        return this.stallDef(st);
      },
      onSell: (id, qty) => {
        const item = id.split(':')[1];
        const it = ctx.data.economy.items[item];
        const n = Math.min(qty, ctx.economy.count(item));
        if (it && n > 0 && ctx.economy.take(item, n)) {
          p.addMoney(Math.round(it.price * 0.62) * n);
          ctx.audio.coin();
        }
        return this.stallDef(st);
      },
    });
    p.busy = false;
  }

  private ssireumOffer(pos: THREE.Vector3): InteractOffer | null {
    if (!this.open) return null;
    const ctx = this.ctx;
    const d = Math.hypot(pos.x - this.ssireum.x, pos.z - this.ssireum.z);
    if (d > 4) return null;
    const stake = 30;
    const cd = this.wrestleCd > ctx.now;
    return {
      dist: d + 0.5,
      prompt: { key: 'E', text: '씨름판에 나서기', detail: cd ? '숨 좀 돌리고 다시' : `판돈 ${stake}푼 · 이기면 ${stake * 3}푼과 황소 대신 엽전`, disabled: cd || ctx.player.money < stake },
      run: () => {
        if (cd || ctx.player.money < stake) return;
        void this.wrestle(stake);
      },
    };
  }

  private async wrestle(stake: number): Promise<void> {
    const ctx = this.ctx;
    const p = ctx.player;
    p.busy = true;
    ctx.input.exitLock();
    p.addMoney(-stake);
    const res = await ctx.hud.openTimingGame({
      title: '씨름',
      hanja: '각저',
      body: '샅바를 잡았다. 상대의 중심이 흔들릴 때를 노려 들배지기!',
      successes: 3,
      maxFails: 2,
      speed: 1.25,
      zone: 0.18,
      keyLabel: 'Space',
    });
    p.busy = false;
    this.wrestleCd = ctx.now + 20;
    if (res === 'success') {
      p.addMoney(stake * 3);
      ctx.audio.coin();
      ctx.hud.notify(`씨름판에서 이겼다! 엽전 ${stake * 3}푼`, 'seal', 3);
      ctx.stats.ssireumWins = (ctx.stats.ssireumWins ?? 0) + 1;
    } else if (res === 'fail') {
      p.actor.hp = Math.max(5, p.actor.hp - 6);
      ctx.hud.hint('모래판에 나동그라졌다…', 2);
    } else {
      p.addMoney(stake);
    }
  }

  // ───────────────────────── 매 프레임 ─────────────────────────

  update(dt: number): void {
    this.checkT -= dt;
    if (this.checkT > 0) return;
    this.checkT = 1;
    // 장날이 바뀌면 debug 강제 해제
    if (this.forced !== null && this.open && this.builtDay !== this.ctx.time.day && this.forced === true) this.forced = null;
    this.refresh();
    if (this.open) this.populate();
  }

  hud(): { name: string; open: boolean; text: string } | null {
    const ctx = this.ctx;
    const def = this.def;
    const p = ctx.player.actor.pos;
    const cx = (this.rect[0] + this.rect[2]) / 2, cz = (this.rect[1] + this.rect[3]) / 2;
    const near = Math.hypot(p.x - cx, p.z - cz) < 320;
    if (this.open) return { name: def.name, open: true, text: `장날 · ${CLOSE_HOUR}시 유시에 파장` };
    if (!near) return null;
    const days = ctx.time.daysToMarket(def.cycle);
    if (days === 0) return { name: def.name, open: false, text: ctx.time.hour < OPEN_HOUR ? '오늘 장날 · 파루에 전을 편다' : '오늘 장은 파했다' };
    return { name: def.name, open: false, text: `다음 장 ${days}일 뒤 (${def.cycle[0]}·${def.cycle[1]}일장)` };
  }
}
