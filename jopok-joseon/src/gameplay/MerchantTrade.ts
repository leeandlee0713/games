import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { InteractOffer } from './PlayerController';
import type { NPC } from '../ai/NPC';
import type { ShopDef, ShopItem } from '../ui/HudTypes';
import { formatMoney } from '../core/MathUtil';
import { Rng } from '../core/Random';

/**
 * 거리 상인과 직접 거래: 좌판 상인·보부상·고을 상인(송상·만상·약재상 등)에게 E 로 물건을 삼.
 * 상인마다 파는 물건이 정해져 있고(좌판 자리·사람 번호로 고정), 고을 큰 상인은 특산물을 사들이기도 함.
 */
type StallKind = 'food' | 'rice_cake' | 'cloth' | 'goods' | 'medicine' | 'smithy' | 'peddler' | 'songsang' | 'qing' | 'wae';

const STALL_NAMES: Record<StallKind, string> = {
  food: '국밥·전 좌판',
  rice_cake: '떡·엿 좌판',
  cloth: '포목 좌판',
  goods: '잡화 좌판',
  medicine: '약재 좌판',
  smithy: '연장·병기 좌판',
  peddler: '보부상 봇짐',
  songsang: '송상 객주',
  qing: '청나라 상인',
  wae: '왜관 상인',
};

const GREET: Record<StallKind, string[]> = {
  food: ['"뜨끈한 국밥 한 그릇 하고 가시오!"', '"빈대떡 막 부쳤소!"'],
  rice_cake: ['"엿 사시오, 엿! 호박엿이 달다오."', '"인절미 한 덩이 맛보시오."'],
  cloth: ['"무명·삼베 좋은 걸로 들여왔소."', '"옷 한 벌 해 입으시려오?"'],
  goods: ['"짚신·바가지·빗, 없는 것 빼고 다 있소."', '"골라 보시오, 값은 깎아 드리리다."'],
  medicine: ['"청심환 한 알이면 기운이 번쩍 나오."', '"산에서 캔 약초요, 효험이 좋소."'],
  smithy: ['"몽둥이·도리깨 튼튼한 걸로 있소."', '"날이 잘 선 낫이오."'],
  peddler: ['"봇짐 풀었소, 구경이나 하시오."', '"팔도를 도는 장사꾼이오. 귀한 물건도 있소."'],
  songsang: ['"개성 인삼이오. 값은 제값 받소."', '"좋은 물건 있으면 넘기시오, 셈은 바르게 하오."'],
  qing: ['"비단이오, 연경에서 온 진품이오."', '"은자 있으면 좋은 물건 드리지."'],
  wae: ['"대마도에서 온 물건이오."', '"구리와 칼, 값을 말해 보시오."'],
};

interface Line {
  kind: 'food' | 'item' | 'outfit' | 'weapon' | 'ammo';
  ref: string;
  price: number;
  name: string;
  detail: string;
  /** 음식 효과 */
  hp?: number;
  stamina?: number;
  drunk?: number;
  qty?: number;
}

export class MerchantTrade {
  constructor(private ctx: GameContext) {}

  init(): void {
    this.ctx.player.providers.push((p) => this.offer(p));
  }

  /** 거래할 수 있는 상인인가 */
  private tradeKind(n: NPC): StallKind | null {
    if (n.dead || n.removed || n.isDowned(this.ctx.now) || n.targetId >= 0) return null;
    if (n.brain?.state === 'interior' || n.brain?.state === 'flee' || n.brain?.state === 'cower') return null;
    const t = n.type;
    if (t === 'songsang' || t === 'mansang') return 'songsang';
    if (t === 'qing_merchant') return 'qing';
    if (t === 'wae_merchant') return 'wae';
    if (t === 'yakjae') return 'medicine';
    if (t === 'bobusang') return 'peddler';
    if (t === 'merchant') {
      const kinds: StallKind[] = ['food', 'goods', 'cloth', 'rice_cake', 'medicine', 'smithy', 'food', 'goods'];
      const key = n.mode === 'merchant' && n.stallIndex >= 0 ? n.stallIndex : n.id;
      return kinds[Math.abs(key * 7 + 3) % kinds.length];
    }
    return null;
  }

  private offer(pos: THREE.Vector3): InteractOffer | null {
    const ctx = this.ctx;
    if (ctx.vehicles.active || ctx.interiors.inside) return null;
    let best: NPC | null = null;
    let bk: StallKind | null = null;
    let bd = 2.4;
    for (const n of ctx.npcs.npcs) {
      const dx = n.pos.x - pos.x, dz = n.pos.z - pos.z;
      if (dx > bd || dx < -bd || dz > bd || dz < -bd || Math.abs(n.pos.y - pos.y) > 2) continue;
      const d = Math.hypot(dx, dz);
      if (d >= bd) continue;
      const k = this.tradeKind(n);
      if (!k) continue;
      bd = d;
      best = n;
      bk = k;
    }
    if (!best || !bk) return null;
    const n = best, kind = bk;
    const refuse = ctx.wanted.level > 0 && kind !== 'wae';
    return {
      dist: bd + 0.3,
      prompt: { key: 'E', text: `${n.def2.label}에게 물건 사기`, detail: refuse ? '수배 중에는 상대해 주지 않는다' : STALL_NAMES[kind], disabled: refuse },
      run: () => {
        if (refuse) {
          ctx.audio.uiDeny();
          n.bark('merchant', 2);
          return;
        }
        void this.open(n, kind);
      },
    };
  }

  private lines(n: NPC, kind: StallKind): Line[] {
    const ctx = this.ctx;
    const eco = ctx.data.economy;
    const R = new Rng((n.mode === 'merchant' ? n.stallIndex : n.id) * 131 + ctx.time.day);
    const mul = ctx.factions.priceMul(kind === 'peddler' ? 'market_peddler' : 'street', 'buy');
    const out: Line[] = [];
    const food = (name: string, price: number, hp: number, extra: Partial<Line> = {}) =>
      out.push({ kind: 'food', ref: name, name, price: Math.max(1, Math.round(price * mul)), detail: `그 자리에서 먹는다 (혈기 +${hp})`, hp, ...extra });
    const item = (id: string, m = 1) => {
      const it = eco.items[id];
      if (!it) return;
      const have = ctx.economy.count(id);
      out.push({ kind: 'item', ref: id, name: it.name, price: Math.max(1, Math.round(it.price * m * mul)), detail: `${it.description}${have ? ` (가진 것 ${have})` : ''}` });
    };
    const outfit = (id: string, m = 1) => {
      const o = eco.outfits[id];
      if (!o) return;
      out.push({ kind: 'outfit', ref: id, name: o.name, price: Math.round(o.price * m * mul), detail: ctx.economy.outfits.has(id) ? '이미 가지고 있다' : o.description });
    };
    const weapon = (id: string, price: number) => {
      const w = ctx.data.weapons[id];
      if (!w) return;
      out.push({ kind: 'weapon', ref: id, name: w.name, price: Math.round(price * mul), detail: ctx.player.owned.has(id) ? '이미 가지고 있다' : w.lethal ? '살상 병기 — 들고 다니면 눈에 띈다' : '제압용' });
    };
    const f = eco.food;
    switch (kind) {
      case 'food':
        if (f.gukbap) food(f.gukbap.name, f.gukbap.price + 1, f.gukbap.hp ?? 40);
        if (f.bindaetteok) food(f.bindaetteok.name, f.bindaetteok.price, f.bindaetteok.hp ?? 15);
        if (f.takju) out.push({ kind: 'food', ref: 'takju', name: f.takju.name, price: f.takju.price, detail: f.takju.description, hp: 0, stamina: f.takju.stamina ?? 100, drunk: f.takju.drunk ?? 0.35 });
        food('순대 한 접시', 4, 22);
        break;
      case 'rice_cake':
        food('호박엿 한 가락', 1, 5, { stamina: 25 });
        food('인절미 한 덩이', 2, 10);
        food('수수부꾸미', 3, 14);
        if (R.next() < 0.5) food('곶감 한 줄', 6, 18, { stamina: 30 });
        break;
      case 'cloth':
        outfit('wanderer');
        outfit('bobusang');
        if (R.next() < 0.4) outfit('yangban', 1.1);
        break;
      case 'goods':
        food('짚신 한 켤레 (발이 편하다)', 2, 0, { stamina: 40, detail: '닳은 신을 갈아 신는다 (기력 +40)' });
        item('cheongsimhwan', 1.05);
        outfit('wanderer');
        weapon('club', 45);
        break;
      case 'medicine':
        item('cheongsimhwan', 0.9);
        item('herbs');
        food('쌍화탕 한 사발', 8, 25, { stamina: 50, detail: '약재를 달인 탕 (혈기 +25 · 기력 +50)' });
        if (R.next() < 0.3) item('hongsam', 1.1);
        break;
      case 'smithy':
        weapon('club', 38);
        weapon('iron_flail', 110);
        weapon('bisu', 170);
        if (ctx.data.weapons.bow) out.push({ kind: 'ammo', ref: 'bow', name: '화살 10개', price: 32, qty: 10, detail: `가진 것 ${ctx.player.ammo.bow ?? 0}` });
        break;
      case 'peddler':
        item('cheongsimhwan');
        outfit('bobusang', 0.9);
        food('육포 한 조각', 4, 16, { stamina: 20 });
        if (R.next() < 0.5) item('herbs', 0.95);
        if (R.next() < 0.3) item('qing_silk', 1.1);
        break;
      case 'songsang':
        item('hongsam');
        item('herbs');
        if (R.next() < 0.6) item('qing_silk', 1.05);
        break;
      case 'qing':
        item('qing_silk', 0.95);
        if (R.next() < 0.5) item('cheongsimhwan', 1.2);
        break;
      case 'wae':
        item('copper', 1.1);
        if (R.next() < 0.5) item('waegeom', 1.15);
        break;
    }
    return out;
  }

  /** 고을 큰 상인이 사들이는 물건 */
  private buysList(kind: StallKind): ShopItem[] | undefined {
    const want: Record<string, string[]> = {
      songsang: ['hongsam', 'wild_ginseng', 'smuggled_ginseng', 'silver_ore', 'gold_ore', 'qing_silk'],
      qing: ['hongsam', 'wild_ginseng', 'silver_ingot', 'silver_ore'],
      wae: ['hongsam', 'brass_bowl', 'copper', 'qing_silk'],
      medicine: ['herbs', 'wild_ginseng'],
      peddler: ['herbs', 'brass_bowl'],
    };
    const ids = want[kind];
    if (!ids) return undefined;
    const eco = this.ctx.data.economy;
    const ratio = kind === 'peddler' ? 0.45 : 0.6;
    const out: ShopItem[] = [];
    for (const id of ids) {
      const n = this.ctx.economy.count(id);
      const it = eco.items[id];
      if (!n || !it) continue;
      out.push({ id: `sell:${id}`, name: it.name, price: Math.round(it.price * ratio), count: n, contraband: !!it.contraband, detail: it.description });
    }
    return out;
  }

  private def(n: NPC, kind: StallKind, greet: string): ShopDef {
    const p = this.ctx.player;
    const buy: ShopItem[] = this.lines(n, kind).map((l, i) => {
      const owned = (l.kind === 'outfit' && this.ctx.economy.outfits.has(l.ref)) || (l.kind === 'weapon' && p.owned.has(l.ref));
      return { id: `${i}`, name: l.name, price: l.price, detail: l.detail, disabled: owned || p.money < l.price, contraband: l.kind === 'item' && !!this.ctx.data.economy.items[l.ref]?.contraband };
    });
    return { title: `${n.def2.label} · ${STALL_NAMES[kind]}`, body: `${greet}  (가진 돈 ${formatMoney(p.money)})`, money: p.money, buy, sell: this.buysList(kind) };
  }

  private async open(n: NPC, kind: StallKind): Promise<void> {
    const ctx = this.ctx;
    const p = ctx.player;
    const R = new Rng(n.id * 17 + Math.floor(ctx.now));
    const greet = GREET[kind][R.int(0, GREET[kind].length - 1)];
    // 상인이 손님 쪽으로 돌아섬
    n.stop();
    n.yaw = Math.atan2(p.actor.pos.x - n.pos.x, p.actor.pos.z - n.pos.z);
    n.restPose = 'talk';
    p.busy = true;
    ctx.input.exitLock();
    ctx.audio.uiConfirm();
    await ctx.hud.openShop(this.def(n, kind, greet), {
      onBuy: (id, qty) => {
        const l = this.lines(n, kind)[Number(id)];
        if (l) this.buy(l, Math.max(1, qty));
        return this.def(n, kind, greet);
      },
      onSell: (id, qty) => {
        const ref = id.split(':')[1];
        const row = this.buysList(kind)?.find((r) => r.id === id);
        if (row) {
          const k = Math.min(qty, row.count ?? 0);
          if (k > 0 && ctx.economy.take(ref, k)) {
            p.addMoney(row.price * k);
            ctx.audio.coin();
            ctx.hud.hint(`${row.name} ${k}개를 ${formatMoney(row.price * k)}에 넘겼다`, 1.8);
          }
        }
        return this.def(n, kind, greet);
      },
    });
    p.busy = false;
    n.restPose = null;
  }

  private buy(l: Line, qty: number): void {
    const ctx = this.ctx;
    const p = ctx.player;
    const times = l.kind === 'item' ? qty : 1;
    const cost = l.price * times;
    if (p.money < cost) {
      ctx.audio.uiDeny();
      ctx.hud.hint('돈이 모자란다', 1.2);
      return;
    }
    if ((l.kind === 'outfit' && ctx.economy.outfits.has(l.ref)) || (l.kind === 'weapon' && p.owned.has(l.ref))) return;
    p.addMoney(-cost);
    ctx.audio.coin();
    switch (l.kind) {
      case 'food': {
        const a = p.actor;
        if (l.hp) a.hp = Math.min(a.hpMax, a.hp + l.hp);
        if (l.stamina) p.stamina = Math.min(p.staminaMax, p.stamina + l.stamina);
        if (l.drunk) p.drunk = Math.min(1, p.drunk + l.drunk);
        a.rig?.play('eat', { duration: 1.2 });
        ctx.hud.hint(`${l.name} — 맛있게 먹었다`, 1.4);
        break;
      }
      case 'item':
        ctx.economy.give(l.ref, times);
        ctx.hud.hint(`${l.name} ${times}개를 샀다`, 1.4);
        break;
      case 'outfit':
        ctx.economy.giveOutfit(l.ref);
        break;
      case 'weapon':
        p.giveWeapon(l.ref, true);
        break;
      case 'ammo':
        p.addAmmo(l.ref, l.qty ?? 10);
        ctx.hud.hint(`${l.name}을(를) 샀다`, 1.4);
        break;
    }
  }
}
