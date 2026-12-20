import { formatMoney } from '../core/MathUtil';
import type { ShopDef, ShopHandlers, ShopItem } from './HudTypes';
import { M2Window, button, clamp, make } from './M2Window';

/**
 * 상점 창. 사기/팔기 탭, 물건마다 수량 조절과 거래 단추.
 * 거래 단추를 누르면 handlers 를 동기로 부르고, 돌려받은 ShopDef 로 다시 그림 (null 이면 닫음).
 * 키: Esc 닫기, ←/→ 탭 전환. 나머지 키는 게임으로 보내지 않음.
 */

type Tab = 'buy' | 'sell';
const MAX_QTY = 99;

export class ShopWindow extends M2Window<void> {
  private def: ShopDef | null = null;
  private handlers: ShopHandlers | null = null;
  private tab: Tab = 'buy';
  private qty = new Map<string, number>();

  private readonly titleEl: HTMLHeadingElement;
  private readonly sealEl: HTMLDivElement;
  private readonly bodyEl: HTMLParagraphElement;
  private readonly moneyEl: HTMLDivElement;
  private readonly tabsEl: HTMLDivElement;
  private readonly tabBuy: HTMLButtonElement;
  private readonly tabSell: HTMLButtonElement;
  private readonly listEl: HTMLDivElement;

  constructor() {
    super('shop');
    const head = make('div', 'jp-win__head', undefined, this.card);
    this.titleEl = make('h2', 'jp-win__title', '', head);
    this.sealEl = make('div', 'jp-seal jp-win__seal', '', head);
    this.bodyEl = make('p', 'jp-win__body', '', this.card);
    const bar = make('div', 'jp-shop__bar', undefined, this.card);
    this.tabsEl = make('div', 'jp-shop__tabs', undefined, bar);
    this.tabBuy = button('jp-shop__tab', '사기', () => this.setTab('buy'), this.tabsEl);
    this.tabSell = button('jp-shop__tab', '팔기', () => this.setTab('sell'), this.tabsEl);
    this.moneyEl = make('div', 'jp-win__money', '', bar);
    this.listEl = make('div', 'jp-shop__list', undefined, this.card);
    const foot = make('div', 'jp-win__foot', undefined, this.card);
    const close = button('jp-cancel', '', () => this.finish(undefined), foot);
    close.append(make('kbd', undefined, 'Esc'), make('span', undefined, '가게를 나선다'));
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.finish(undefined);
    });
  }

  protected cancelValue(): void {
    return undefined;
  }

  open(def: ShopDef, handlers: ShopHandlers): Promise<void> {
    const p = this.begin();
    this.def = def;
    this.handlers = handlers;
    this.tab = 'buy';
    this.qty.clear();
    this.titleEl.textContent = def.title;
    this.render(true);
    return p;
  }

  protected cleanup(): void {
    this.def = null;
    this.handlers = null;
  }

  protected handleKey(e: KeyboardEvent): boolean {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const tg = e.target;
      if (tg instanceof HTMLInputElement) return false;
      this.setTab(e.key === 'ArrowLeft' ? 'buy' : 'sell');
      return true;
    }
    return false;
  }

  private canSell(): boolean {
    return !!this.def?.sell && !!this.handlers?.onSell;
  }

  private setTab(t: Tab): void {
    if (t === 'sell' && !this.canSell()) return;
    if (this.tab === t) return;
    this.tab = t;
    this.qty.clear();
    this.render(true);
  }

  /** 이 물건을 지금 몇 개까지 거래할 수 있나 (0 = 불가) */
  private maxQty(it: ShopItem, money: number): number {
    if (it.disabled) return 0;
    if (this.tab === 'buy') {
      const stock = it.count ?? MAX_QTY;
      const afford = it.price > 0 ? Math.floor(money / it.price) : MAX_QTY;
      return clamp(Math.min(stock, afford), 0, MAX_QTY);
    }
    return clamp(it.count ?? 1, 0, MAX_QTY);
  }

  private render(resetScroll: boolean): void {
    const def = this.def;
    if (!def) return;
    const scroll = this.listEl.scrollTop;
    if (def.title !== this.titleEl.textContent) this.titleEl.textContent = def.title;
    this.sealEl.textContent = def.hanja ?? '';
    this.sealEl.style.display = def.hanja ? '' : 'none';
    this.bodyEl.textContent = def.body ?? '';
    this.bodyEl.style.display = def.body ? '' : 'none';
    this.moneyEl.textContent = '';
    make('span', 'jp-win__money-l', '전대', this.moneyEl);
    make('b', undefined, formatMoney(def.money), this.moneyEl);

    const sellable = this.canSell();
    if (!sellable && this.tab === 'sell') this.tab = 'buy';
    this.tabSell.style.display = sellable ? '' : 'none';
    this.tabBuy.classList.toggle('is-on', this.tab === 'buy');
    this.tabSell.classList.toggle('is-on', this.tab === 'sell');
    this.tabsEl.classList.toggle('is-single', !sellable);

    const items = this.tab === 'buy' ? def.buy : def.sell ?? [];
    this.listEl.replaceChildren();
    if (items.length === 0) {
      make('div', 'jp-shop__empty', this.tab === 'buy' ? '오늘은 팔 물건이 없다 하오.' : '이 가게가 사들일 물건이 없소.', this.listEl);
    }
    for (const it of items) this.renderRow(it, def.money);
    this.listEl.scrollTop = resetScroll ? 0 : scroll;
  }

  private renderRow(it: ShopItem, money: number): void {
    const max = this.maxQty(it, money);
    const q = clamp(this.qty.get(it.id) ?? 1, 1, Math.max(1, max));
    this.qty.set(it.id, q);
    const row = make('div', 'jp-shop__row', undefined, this.listEl);
    if (max === 0) row.classList.add('is-off');
    if (it.contraband) row.classList.add('is-contra');

    make('div', 'jp-shop__hj', it.hanja ?? it.name.charAt(0), row);
    const info = make('div', 'jp-shop__info', undefined, row);
    const nm = make('div', 'jp-shop__name', it.name, info);
    if (it.contraband) make('span', 'jp-tagc', '장물', nm);
    if (it.detail) make('div', 'jp-shop__detail', it.detail, info);
    if (it.detail) row.title = it.detail;

    const meta = make('div', 'jp-shop__meta', undefined, row);
    make('div', 'jp-shop__price', formatMoney(it.price), meta);
    let countText = '';
    if (this.tab === 'buy') countText = it.count === undefined ? '넉넉함' : it.count > 0 ? `남은 ${it.count}` : '다 팔림';
    else countText = `가진 ${it.count ?? 0}`;
    make('div', 'jp-shop__count', countText, meta);

    const step = make('div', 'jp-step', undefined, row);
    const minus = make('button', 'jp-step__b', '−', step);
    make('span', 'jp-step__v', String(q), step);
    const plus = make('button', 'jp-step__b', '+', step);
    minus.type = plus.type = 'button';
    minus.addEventListener('click', (e) => this.bump(it, -1, max, e.shiftKey));
    plus.addEventListener('click', (e) => this.bump(it, 1, max, e.shiftKey));
    minus.disabled = max === 0 || q <= 1;
    plus.disabled = max === 0 || q >= max;
    plus.title = '하나 더 (Shift: 다섯 개씩)';
    minus.title = '하나 덜 (Shift: 다섯 개씩)';

    const verb = this.tab === 'buy' ? '사기' : '팔기';
    const act = button('jp-btn jp-shop__act', '', () => this.trade(it.id), row);
    make('span', undefined, verb, act);
    make('small', undefined, formatMoney(it.price * q), act);
    act.disabled = max === 0;
    if (max === 0) {
      act.title = it.disabled
        ? '지금은 거래할 수 없소'
        : this.tab === 'buy'
          ? it.count === 0
            ? '물건이 다 떨어졌소'
            : '돈이 모자라오'
          : '가진 것이 없소';
    }
  }

  private bump(it: ShopItem, d: number, max: number, shift: boolean): void {
    const mult = shift ? 5 : 1;
    const q = clamp((this.qty.get(it.id) ?? 1) + d * mult, 1, Math.max(1, max));
    this.qty.set(it.id, q);
    this.render(false);
  }

  private trade(id: string): void {
    const h = this.handlers;
    const def = this.def;
    if (!h || !def) return;
    const items = this.tab === 'buy' ? def.buy : def.sell ?? [];
    const it = items.find((x) => x.id === id);
    if (!it) return;
    const max = this.maxQty(it, def.money);
    if (max <= 0) return;
    const q = clamp(this.qty.get(id) ?? 1, 1, max);
    let next: ShopDef | null;
    if (this.tab === 'buy') next = h.onBuy(id, q);
    else if (h.onSell) next = h.onSell(id, q);
    else return;
    // 핸들러 안에서 창이 닫혔을 수 있음
    if (!this.isOpen) return;
    if (!next) {
      this.finish(undefined);
      return;
    }
    this.def = next;
    this.qty.set(id, 1);
    this.render(false);
    this.moneyEl.animate([{ transform: 'translateY(-0.15rem)', color: '#b83227' }, { transform: 'none', color: 'inherit' }], { duration: 450, easing: 'ease-out' });
  }
}
