import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { GamblingDef, ShopDefData } from '../core/types';
import type { ShopDef, ShopItem } from '../ui/HudTypes';
import { formatMoney } from '../core/MathUtil';
import { rng } from '../core/Random';
import type { InteractOffer } from './PlayerController';
import type { NPC } from '../ai/NPC';

interface RiceStore {
  x: number;
  z: number;
  y: number;
  label: string;
  stock: number;
  max: number;
  respawn: number;
  refillAt: number;
}

interface Clothesline {
  x: number;
  z: number;
  y: number;
  outfit: string;
  takenUntil: number;
  obj: THREE.Object3D | null;
}

/**
 * 경제 루프 — 소지품·복색, 의전·대장간·약방, 장물아비(암시장), 투전·윷놀이,
 * 창고 쌀가마 털기, 빨랫줄 옷 훔치기, 쓰러진 자 옷 벗기기, 청심환.
 */
export class EconomySystem {
  readonly items: Record<string, number> = {};
  readonly outfits = new Set<string>();
  private rice: RiceStore[] = [];
  private lines: Clothesline[] = [];
  private stripped = new WeakSet<NPC>();
  private healCd = 0;

  constructor(private ctx: GameContext) {}

  init(): void {
    const ctx = this.ctx;
    const eco = ctx.data.economy;
    const m2 = ctx.data.map.m2;
    // 가게 간판
    for (const s of eco.shops) {
      const y = ctx.world.surfaceY(s.x, s.z, 30);
      const sign = ctx.assets.create('prop_shop_sign', { text: s.sign });
      const off = s.z < -255 && s.z > -265 ? -1.6 : 1.2;
      sign.position.set(s.x + 1.4, y, s.z + off * 0.4);
      ctx.world.dynamicRoot.add(sign);
    }
    for (const g of eco.gambling) {
      const y = ctx.world.surfaceY(g.x, g.z, 30);
      const mat = ctx.assets.create(g.game === 'yut' ? 'prop_yut_mat' : 'prop_tujeon_mat');
      mat.position.set(g.x, y + 0.01, g.z);
      mat.rotation.y = rng.next() * Math.PI;
      ctx.world.dynamicRoot.add(mat);
    }
    for (const r of m2.riceStores) {
      const y = ctx.world.surfaceY(r.x, r.z, 30);
      this.rice.push({ x: r.x, z: r.z, y, label: r.label, stock: r.stock, max: r.stock, respawn: r.respawn, refillAt: 0 });
    }
    for (const c of m2.clotheslines) {
      const y = ctx.world.surfaceY(c.x, c.z, 30);
      const obj = ctx.assets.create('prop_clothesline');
      obj.position.set(c.x, y, c.z);
      obj.rotation.y = c.rot;
      ctx.world.dynamicRoot.add(obj);
      this.lines.push({ x: c.x, z: c.z, y, outfit: c.outfit, takenUntil: 0, obj });
    }
    ctx.player.providers.push((p) => this.shopOffer(p));
    ctx.player.providers.push((p) => this.gambleOffer(p));
    ctx.player.providers.push((p) => this.riceOffer(p));
    ctx.player.providers.push((p) => this.lineOffer(p));
    ctx.player.providers.push((p) => this.stripOffer(p));
  }

  // ───────────────────────── 소지품 ─────────────────────────

  count(id: string): number {
    return this.items[id] ?? 0;
  }
  give(id: string, n = 1): void {
    this.items[id] = (this.items[id] ?? 0) + n;
  }
  take(id: string, n = 1): boolean {
    if ((this.items[id] ?? 0) < n) return false;
    this.items[id] -= n;
    if (this.items[id] <= 0) delete this.items[id];
    return true;
  }
  giveOutfit(id: string, announce = true): void {
    const o = this.ctx.data.economy.outfits[id];
    if (!o) return;
    const isNew = !this.outfits.has(id);
    this.outfits.add(id);
    if (announce && isNew) this.ctx.hud.notify(`${o.name}을(를) 얻었다 — [O] 옷 갈아입기`, 'info', 3);
  }
  /** 장물 소지 여부 */
  get contrabandCount(): number {
    let n = 0;
    for (const [id, c] of Object.entries(this.items)) if (this.ctx.data.economy.items[id]?.contraband) n += c;
    return n;
  }

  // ───────────────────────── 상점 ─────────────────────────

  private shopOpen(s: ShopDefData): boolean {
    const h = this.ctx.time.hour;
    return s.open[0] <= s.open[1] ? h >= s.open[0] && h < s.open[1] : h >= s.open[0] || h < s.open[1];
  }

  private shopOffer(pos: THREE.Vector3): InteractOffer | null {
    const ctx = this.ctx;
    let best: ShopDefData | null = null;
    let bd = 2.6;
    for (const s of ctx.data.economy.shops) {
      const d = Math.hypot(s.x - pos.x, s.z - pos.z);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    if (!best) return null;
    const s = best;
    const open = this.shopOpen(s);
    const refuse = s.type !== 'fence' && ctx.wanted.level > 0;
    return {
      dist: bd,
      prompt: {
        key: 'E',
        text: s.name,
        detail: !open ? `문 닫음 · ${s.open[0]}시~${s.open[1]}시` : refuse ? '수배 중에는 상대해 주지 않는다' : s.type === 'fence' ? '장물 팔기 · 위조 호패' : '물건 사기',
        disabled: !open || refuse,
      },
      run: () => {
        if (!open || refuse) {
          ctx.audio.uiDeny();
          return;
        }
        void this.openShop(s);
      },
    };
  }

  private parseStock(s: ShopDefData): (ShopItem & { kind: string; ref: string; qty: number })[] {
    const ctx = this.ctx;
    const eco = ctx.data.economy;
    const p = ctx.player;
    const out: (ShopItem & { kind: string; ref: string; qty: number })[] = [];
    const mul = ctx.factions.priceMul(s.id, 'buy');
    for (const line of s.stock) {
      const [kind, ref, a, b] = line.split(':');
      if (kind === 'outfit') {
        const o = eco.outfits[ref];
        if (!o) continue;
        const owned = this.outfits.has(ref);
        out.push({ id: line, kind, ref, qty: 1, name: o.name, hanja: o.hanja, price: o.price, detail: owned ? '이미 가지고 있다' : o.description, disabled: owned || p.money < o.price, contraband: !!o.blackMarket });
      } else if (kind === 'item') {
        const it = eco.items[ref];
        if (!it) continue;
        out.push({ id: line, kind, ref, qty: 1, name: it.name, price: it.price, detail: `${it.description}${this.count(ref) ? ` (가진 것 ${this.count(ref)})` : ''}`, disabled: p.money < it.price, contraband: !!it.contraband });
      } else if (kind === 'weapon') {
        const w = ctx.data.weapons[ref];
        if (!w) continue;
        const price = Number(a) || 100;
        const owned = p.owned.has(ref);
        out.push({ id: line, kind, ref, qty: 1, name: w.name, hanja: w.hanja, price, detail: owned ? '이미 가지고 있다' : `${w.lethal ? '살상 병기 — 들고 다니면 눈에 띈다' : '제압용'}`, disabled: owned || p.money < price, contraband: ref === 'jochong' });
      } else if (kind === 'ammo') {
        const w = ctx.data.weapons[ref];
        if (!w?.ranged) continue;
        const qty = Number(a) || 10;
        const price = Number(b) || 30;
        const have = p.ammo[ref] ?? 0;
        out.push({ id: line, kind, ref, qty, name: `${ref === 'bow' ? '화살' : ref === 'jochong' ? '탄환·화약' : '탄'} ${qty}개`, price, detail: `가진 것 ${have} / ${w.ranged.ammoMax}`, disabled: p.money < price || have >= w.ranged.ammoMax || !p.owned.has(ref) });
      }
    }
    if (mul !== 1) for (const o of out) o.price = Math.max(1, Math.round(o.price * mul));
    return out;
  }

  private sellList(s: ShopDefData): ShopItem[] | undefined {
    if (!s.buys) return undefined;
    const ctx = this.ctx;
    const eco = ctx.data.economy;
    const bonus = ctx.market.open ? 1 + eco.fence.marketDayBonus : 1;
    const ratio = (s.buyRatio ?? 0.5) * bonus * ctx.factions.priceMul(s.id, 'sell');
    const out: ShopItem[] = [];
    for (const [id, n] of Object.entries(this.items)) {
      const it = eco.items[id];
      if (!it?.contraband || id === 'hopae_forged' || id === 'gunho_note') continue;
      out.push({ id: `item:${id}`, name: it.name, price: Math.round(it.price * ratio), count: n, contraband: true, detail: it.description });
    }
    const cart = ctx.vehicles.nearestCart(new THREE.Vector3(s.x, 0, s.z), 14);
    if (cart && cart.cargo > 0) {
      const it = eco.items['stolen_rice'];
      out.push({ id: 'cart:rice', name: `달구지 쌀가마 (${it.name})`, price: Math.round(it.price * ratio), count: cart.cargo, contraband: true, detail: '근처에 세워 둔 달구지의 짐' });
    }
    return out;
  }

  private shopDef(s: ShopDefData): ShopDef {
    const p = this.ctx.player;
    return {
      title: s.name,
      hanja: s.hanja,
      body: `${s.greet}${this.ctx.market.open && s.buys ? '  (장날이라 값을 더 쳐 주오)' : ''}`,
      money: p.money,
      buy: this.parseStock(s),
      sell: this.sellList(s),
    };
  }

  /** 가까운 상점 자료 (실내 가게용) */
  shopNear(x: number, z: number, maxD: number): ShopDefData | null {
    let best: ShopDefData | null = null;
    let bd = maxD;
    for (const s of this.ctx.data.economy.shops) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best;
  }

  /** 실내 가게 계산대: 문 연 시간·수배 확인 후 상점 창 */
  openShopFor(s: ShopDefData): void {
    const refuse = s.type !== 'fence' && this.ctx.wanted.level > 0;
    if (!this.shopOpen(s) || refuse) {
      this.ctx.audio.uiDeny();
      this.ctx.hud.notify(refuse ? '수배 중에는 상대해 주지 않는다' : `문 닫음 · ${s.open[0]}시~${s.open[1]}시`, 'warn', 2);
      return;
    }
    void this.openShop(s);
  }

  private async openShop(s: ShopDefData): Promise<void> {
    const ctx = this.ctx;
    const p = ctx.player;
    p.busy = true;
    ctx.input.exitLock();
    ctx.audio.uiConfirm();
    await ctx.hud.openShop(this.shopDef(s), {
      onBuy: (id, qty) => {
        this.buy(s, id, Math.max(1, qty));
        return this.shopDef(s);
      },
      onSell: (id, qty) => {
        this.sell(s, id, Math.max(1, qty));
        return this.shopDef(s);
      },
    });
    p.busy = false;
  }

  private buy(s: ShopDefData, line: string, qty: number): void {
    const ctx = this.ctx;
    const p = ctx.player;
    const entry = this.parseStock(s).find((e) => e.id === line);
    if (!entry || entry.disabled) {
      ctx.audio.uiDeny();
      return;
    }
    const times = entry.kind === 'item' ? qty : 1;
    const cost = entry.price * times;
    if (p.money < cost) {
      ctx.audio.uiDeny();
      ctx.hud.hint('돈이 모자란다', 1.2);
      return;
    }
    p.addMoney(-cost);
    ctx.audio.coin();
    switch (entry.kind) {
      case 'outfit':
        this.giveOutfit(entry.ref);
        break;
      case 'item':
        this.give(entry.ref, times);
        if (entry.ref === 'gunho_note') ctx.disguise.buyGunhoNote();
        ctx.hud.hint(`${entry.name} ${times}개를 샀다`, 1.4);
        break;
      case 'weapon':
        p.giveWeapon(entry.ref, true, ctx.data.weapons[entry.ref]?.ranged ? 10 : undefined);
        break;
      case 'ammo':
        p.addAmmo(entry.ref, entry.qty);
        ctx.hud.hint(`${entry.name}을(를) 샀다`, 1.4);
        break;
    }
  }

  private sell(s: ShopDefData, id: string, qty: number): void {
    const ctx = this.ctx;
    const p = ctx.player;
    const list = this.sellList(s) ?? [];
    const e = list.find((x) => x.id === id);
    if (!e) return;
    const n = Math.min(qty, e.count ?? 0);
    if (n <= 0) return;
    if (id === 'cart:rice') {
      const cart = ctx.vehicles.nearestCart(new THREE.Vector3(s.x, 0, s.z), 14);
      if (!cart) return;
      cart.removeCargo(n);
    } else {
      const item = id.split(':')[1];
      if (!this.take(item, n)) return;
    }
    p.addMoney(e.price * n);
    ctx.audio.coin();
    ctx.stats.fenced = (ctx.stats.fenced ?? 0) + e.price * n;
    ctx.hud.hint(`${e.name} ${n}개를 ${formatMoney(e.price * n)}에 넘겼다`, 1.8);
  }

  // ───────────────────────── 도박 ─────────────────────────

  private gambleOffer(pos: THREE.Vector3): InteractOffer | null {
    const ctx = this.ctx;
    let best: GamblingDef | null = null;
    let bd = 2.4;
    for (const g of ctx.data.economy.gambling) {
      const d = Math.hypot(g.x - pos.x, g.z - pos.z);
      if (d < bd) {
        bd = d;
        best = g;
      }
    }
    // 장터 투전판·윷판 (장날)
    const mg = ctx.market.gambleSpotNear(pos, 2.4);
    if (mg && mg.dist < bd) {
      best = mg.def;
      bd = mg.dist;
    }
    if (!best) return null;
    const g = best;
    const blocked = ctx.wanted.level > 0 || ctx.time.curfew;
    return {
      dist: bd,
      prompt: { key: 'E', text: `${g.name}에 끼기`, detail: blocked ? '판이 걷혔다' : `판돈 ${formatMoney(g.minBet)}~${formatMoney(g.maxBet)}`, disabled: blocked || ctx.player.money < g.minBet },
      run: () => {
        if (blocked || ctx.player.money < g.minBet) {
          ctx.audio.uiDeny();
          return;
        }
        void this.gamble(g);
      },
    };
  }

  private async gamble(g: GamblingDef): Promise<void> {
    const ctx = this.ctx;
    const p = ctx.player;
    p.busy = true;
    ctx.input.exitLock();
    const start = p.money;
    await ctx.hud.openGamble(
      { game: g.game, title: g.name, money: p.money, minBet: g.minBet, maxBet: g.maxBet, opponent: g.opponent, houseEdge: g.houseEdge },
      {
        onRound: (delta) => {
          p.addMoney(Math.max(-p.money, Math.round(delta)));
          if (delta > 0) ctx.audio.coin();
          return p.money;
        },
        onCheatCaught: () => {
          ctx.hud.notify(`${g.opponent}: "이놈이 밑장을 빼?!" — 노름판이 뒤집혔다`, 'danger', 3.5);
          ctx.wanted.reportCrime('cheating', p.actor.pos.clone());
        },
      },
    );
    p.busy = false;
    const diff = p.money - start;
    ctx.stats.gambleNet = (ctx.stats.gambleNet ?? 0) + diff;
    if (diff !== 0) ctx.hud.hint(diff > 0 ? `노름판에서 ${formatMoney(diff)}을 땄다` : `노름판에서 ${formatMoney(-diff)}을 잃었다`, 2.2);
  }

  // ───────────────────────── 쌀가마 털기 ─────────────────────────

  private riceOffer(pos: THREE.Vector3): InteractOffer | null {
    const ctx = this.ctx;
    let best: RiceStore | null = null;
    let bd = 2.6;
    for (const r of this.rice) {
      if (r.stock <= 0) continue;
      const d = Math.hypot(r.x - pos.x, r.z - pos.z);
      if (d < bd) {
        bd = d;
        best = r;
      }
    }
    if (!best) return null;
    const r = best;
    const cart = ctx.vehicles.nearestCart(pos, 8);
    const canCart = !!cart && cart.cargo < cart.maxCargo;
    const onFoot = this.count('stolen_rice') < 1;
    return {
      dist: bd,
      prompt: {
        key: 'E',
        text: canCart ? '쌀가마를 달구지에 싣기' : '쌀가마 짊어지기',
        detail: canCart ? `달구지 ${cart!.cargo}/${cart!.maxCargo} · 남은 가마 ${r.stock}` : onFoot ? '맨몸으로는 한 가마뿐 — 달구지를 끌어오면 여럿' : '더 짊어질 수 없다 (달구지가 필요하다)',
        disabled: !canCart && !onFoot,
      },
      run: () => {
        if (canCart) cart!.addCargo(1);
        else if (onFoot) this.give('stolen_rice', 1);
        else return;
        r.stock--;
        if (r.stock <= 0) r.refillAt = ctx.now + r.respawn;
        ctx.player.actor.rig?.play('interact', { duration: 0.8 });
        ctx.audio.breakWood(ctx.player.actor.pos);
        ctx.wanted.reportCrime('warehouse_theft', ctx.player.actor.pos.clone());
        ctx.hud.hint(canCart ? `달구지에 쌀가마를 실었다 (${cart!.cargo}/${cart!.maxCargo})` : '쌀가마를 짊어졌다 — 장물아비에게 넘기자', 1.8);
      },
    };
  }

  // ───────────────────────── 빨랫줄 ─────────────────────────

  private lineOffer(pos: THREE.Vector3): InteractOffer | null {
    const ctx = this.ctx;
    let best: Clothesline | null = null;
    let bd = 2.2;
    for (const l of this.lines) {
      if (ctx.now < l.takenUntil) continue;
      const d = Math.hypot(l.x - pos.x, l.z - pos.z);
      if (d < bd) {
        bd = d;
        best = l;
      }
    }
    if (!best) return null;
    const l = best;
    const o = ctx.data.economy.outfits[l.outfit];
    const owned = this.outfits.has(l.outfit);
    return {
      dist: bd,
      prompt: { key: 'E', text: `빨랫줄에서 ${o.short} 옷 걷어 가기`, detail: owned ? '이미 가진 옷' : '들키면 절도', disabled: owned },
      run: () => {
        if (owned) return;
        this.giveOutfit(l.outfit);
        l.takenUntil = ctx.now + 1200;
        ctx.player.actor.rig?.play('interact', { duration: 0.7 });
        ctx.wanted.reportCrime('theft', ctx.player.actor.pos.clone());
      },
    };
  }

  // ───────────────────────── 쓰러진 자 옷 벗기기 ─────────────────────────

  private stripOffer(pos: THREE.Vector3): InteractOffer | null {
    const ctx = this.ctx;
    const map = ctx.data.economy.outfitFromNpc;
    let best: NPC | null = null;
    let bd = 1.9;
    ctx.actors.query(pos.x, pos.z, 1.9, (a, d) => {
      if (a.kind !== 'npc') return;
      const n = a as NPC;
      if (!(n.dead || n.isDowned(ctx.now)) || this.stripped.has(n)) return;
      if (!map[n.type]) return;
      if (d < bd) {
        bd = d;
        best = n;
      }
    });
    if (!best) return null;
    const n = best as NPC;
    const id = map[n.type];
    const o = ctx.data.economy.outfits[id];
    return {
      dist: bd,
      prompt: { key: 'E', text: `${o.short} 옷 벗겨 입기`, detail: this.outfits.has(id) ? '갈아입기만 한다' : o.name },
      run: () => {
        this.stripped.add(n);
        this.giveOutfit(id, false);
        n.rig?.play('interact', { duration: 0.4 });
        ctx.wanted.reportCrime('strip_clothes', ctx.player.actor.pos.clone(), { victim: n });
        ctx.disguise.wear(id);
      },
    };
  }

  // ───────────────────────── 매 프레임 ─────────────────────────

  update(dt: number): void {
    const ctx = this.ctx;
    this.healCd -= dt;
    for (const r of this.rice) if (r.stock <= 0 && r.refillAt > 0 && ctx.now >= r.refillAt) {
      r.stock = r.max;
      r.refillAt = 0;
    }
    for (const l of this.lines) if (l.obj) l.obj.visible = ctx.now >= l.takenUntil || ctx.player.actor.pos.distanceTo(l.obj.position) > 60;
    if (ctx.input.pressed('KeyH') && !ctx.hud.modalOpen && !ctx.hud.minigameOpen && !ctx.prison.jailed) this.useMedicine();
  }

  private useMedicine(): void {
    const ctx = this.ctx;
    const a = ctx.player.actor;
    if (this.healCd > 0) return;
    if (!this.count('cheongsimhwan')) {
      ctx.hud.hint('청심환이 없다 — 광통교 약방에서 판다', 1.6);
      return;
    }
    if (a.hp >= a.hpMax) {
      ctx.hud.hint('다친 데가 없다', 1);
      return;
    }
    this.take('cheongsimhwan', 1);
    this.healCd = 3;
    a.hp = Math.min(a.hpMax, a.hp + (ctx.data.economy.items['cheongsimhwan'].heal ?? 50));
    a.rig?.play('eat', { duration: 1 });
    ctx.hud.hint(`청심환을 삼켰다 (남은 것 ${this.count('cheongsimhwan')})`, 1.6);
  }

  /** 체포 시 장물 압수 */
  confiscateContraband(): string[] {
    const eco = this.ctx.data.economy;
    const lost: string[] = [];
    for (const id of Object.keys(this.items)) {
      if (eco.items[id]?.contraband) {
        lost.push(`${eco.items[id].name}×${this.items[id]}`);
        delete this.items[id];
      }
    }
    return lost;
  }

  statusItems(): { id: string; name: string; count: number; detail?: string; contraband?: boolean }[] {
    const eco = this.ctx.data.economy;
    return Object.entries(this.items).map(([id, n]) => ({ id, name: eco.items[id]?.name ?? id, count: n, detail: eco.items[id]?.description, contraband: !!eco.items[id]?.contraband }));
  }

  statusOutfits(): { id: string; name: string; hanja: string; worn: boolean }[] {
    const eco = this.ctx.data.economy;
    return [...this.outfits].map((id) => ({ id, name: eco.outfits[id].name, hanja: eco.outfits[id].hanja, worn: this.ctx.disguise.worn === id }));
  }

  serialize(): { items: Record<string, number>; outfits: string[] } {
    return { items: { ...this.items }, outfits: [...this.outfits] };
  }

  restore(s: { items: Record<string, number>; outfits: string[] } | undefined): void {
    for (const k of Object.keys(this.items)) delete this.items[k];
    this.outfits.clear();
    if (!s) return;
    Object.assign(this.items, s.items);
    for (const o of s.outfits) if (this.ctx.data.economy.outfits[o]) this.outfits.add(o);
  }
}
