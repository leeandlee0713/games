import { formatMoney } from '../core/MathUtil';
import type { BribeDef, BribeResult } from './HudTypes';
import { M2Window, button, clamp, digitOf, make, niceStep } from './M2Window';

/**
 * 뇌물 창. 금액 눈금자(min..min(max, 가진 돈))와 '넉넉하다 싶은 금액' 표지.
 * 키: 1 엽전을 건넨다, 2 위조 호패, 3·Esc 거절. ←/→(↑/↓) 금액 조절 (Shift 다섯 눈금).
 */

export class BribeWindow extends M2Window<BribeResult> {
  private def: BribeDef | null = null;
  private amount = 0;
  private lo = 0;
  private hi = 0;
  private step = 1;

  private readonly titleEl: HTMLHeadingElement;
  private readonly sealEl: HTMLDivElement;
  private readonly bodyEl: HTMLParagraphElement;
  private readonly moneyEl: HTMLDivElement;
  private readonly amountEl: HTMLDivElement;
  private readonly judgeEl: HTMLDivElement;
  private readonly range: HTMLInputElement;
  private readonly marker: HTMLDivElement;
  private readonly rangeLo: HTMLSpanElement;
  private readonly rangeHi: HTMLSpanElement;
  private readonly payBtn: HTMLButtonElement;
  private readonly hopaeBtn: HTMLButtonElement;
  private readonly hopaeCount: HTMLSpanElement;
  private readonly refuseBtn: HTMLButtonElement;
  private readonly shortEl: HTMLDivElement;

  constructor() {
    super('bribe');
    const head = make('div', 'jp-win__head', undefined, this.card);
    this.titleEl = make('h2', 'jp-win__title', '', head);
    this.sealEl = make('div', 'jp-seal jp-win__seal', '', head);
    this.bodyEl = make('p', 'jp-win__body jp-bribe__say', '', this.card);
    this.moneyEl = make('div', 'jp-win__money jp-bribe__money', '', this.card);

    const box = make('div', 'jp-bribe__box', undefined, this.card);
    const top = make('div', 'jp-bribe__top', undefined, box);
    this.amountEl = make('div', 'jp-bribe__amount', '', top);
    this.judgeEl = make('div', 'jp-bribe__judge', '', top);
    const rwrap = make('div', 'jp-bribe__range', undefined, box);
    this.range = make('input', 'jp-range', undefined, rwrap);
    this.range.type = 'range';
    this.marker = make('div', 'jp-bribe__marker', undefined, rwrap);
    make('span', undefined, '넉넉히', this.marker);
    this.range.addEventListener('input', () => {
      this.amount = clamp(Math.round(Number(this.range.value)), this.lo, this.hi);
      this.refreshAmount();
    });
    const ends = make('div', 'jp-bribe__ends', undefined, box);
    this.rangeLo = make('span', undefined, '', ends);
    this.rangeHi = make('span', undefined, '', ends);
    this.shortEl = make('div', 'jp-bribe__short', '', box);

    const opts = make('ol', 'jp-opts jp-bribe__opts', undefined, this.card);
    const opt = (n: number, label: string, onClick: () => void): { btn: HTMLButtonElement; lab: HTMLSpanElement } => {
      const li = make('li', undefined, undefined, opts);
      const btn = button('jp-opt', '', onClick, li);
      btn.append(make('span', 'jp-key jp-key--sm', String(n)));
      const lab = make('span', 'jp-opt__label', label, btn);
      return { btn, lab };
    };
    this.payBtn = opt(1, '엽전을 건넨다', () => this.pay()).btn;
    const ho = opt(2, '위조 호패를 내민다', () => this.hopae());
    this.hopaeBtn = ho.btn;
    this.hopaeCount = make('span', 'jp-opt__detail', '', this.hopaeBtn);
    this.refuseBtn = opt(3, '거절하고 버틴다', () => this.finish({ action: 'refuse' })).btn;
    this.refuseBtn.append(make('span', 'jp-opt__detail', 'Esc'));
  }

  protected cancelValue(): BribeResult {
    return { action: 'refuse' };
  }

  open(def: BribeDef): Promise<BribeResult> {
    const p = this.begin();
    this.def = def;
    this.titleEl.textContent = def.title;
    this.sealEl.textContent = def.hanja ?? '뇌';
    this.bodyEl.textContent = def.body;
    this.moneyEl.textContent = '';
    make('span', 'jp-win__money-l', '전대', this.moneyEl);
    make('b', undefined, formatMoney(def.money), this.moneyEl);

    const min = Math.max(0, Math.floor(def.min));
    const max = Math.max(min, Math.floor(def.max));
    const money = Math.max(0, Math.floor(def.money));
    this.lo = min;
    this.hi = Math.min(max, money);
    const can = this.hi >= this.lo && money >= min;
    this.step = niceStep(Math.max(1, this.hi - this.lo), 20);
    this.range.min = String(this.lo);
    this.range.max = String(Math.max(this.lo, this.hi));
    this.range.step = '1';
    this.range.disabled = !can || this.hi === this.lo;
    this.amount = can ? clamp(Math.round(def.suggested), this.lo, this.hi) : 0;
    this.range.value = String(this.amount);
    this.rangeLo.textContent = formatMoney(this.lo);
    this.rangeHi.textContent = can ? formatMoney(this.hi) + (this.hi < max ? ' (가진 돈 전부)' : '') : formatMoney(max);

    // '넉넉히' 표지
    const span = this.hi - this.lo;
    if (can && span > 0) {
      const t = clamp((def.suggested - this.lo) / span, 0, 1);
      this.marker.style.display = '';
      this.marker.style.left = `calc(${(t * 100).toFixed(2)}% + ${(0.5 - t).toFixed(3)} * 1.1rem)`;
      this.marker.classList.toggle('is-beyond', def.suggested > this.hi);
    } else {
      this.marker.style.display = 'none';
    }

    this.payBtn.disabled = !can;
    this.shortEl.textContent = can ? '' : `가진 돈이 모자라오 — 적어도 ${formatMoney(min)}은 있어야 하오.`;
    this.shortEl.style.display = can ? 'none' : '';
    const hp = Math.max(0, Math.floor(def.forgedHopae));
    this.hopaeBtn.parentElement?.style.setProperty('display', hp > 0 ? '' : 'none');
    this.hopaeBtn.disabled = hp <= 0;
    this.hopaeCount.textContent = `위조 호패 ${hp}장`;
    this.refreshAmount();
    (can ? this.payBtn : hp > 0 ? this.hopaeBtn : this.refuseBtn).focus({ preventScroll: true });
    return p;
  }

  protected cleanup(): void {
    this.def = null;
  }

  protected handleKey(e: KeyboardEvent): boolean {
    const dir = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : 0;
    if (dir !== 0) {
      if (!this.range.disabled) {
        this.amount = clamp(this.amount + dir * this.step * (e.shiftKey ? 5 : 1), this.lo, this.hi);
        this.range.value = String(this.amount);
        this.refreshAmount();
      }
      return true;
    }
    const n = digitOf(e);
    if (n === 0) return false;
    if (e.repeat) return true;
    if (n === 1) this.pay();
    else if (n === 2) this.hopae();
    else if (n === 3) this.finish({ action: 'refuse' });
    return true;
  }

  private refreshAmount(): void {
    const def = this.def;
    if (!def) return;
    this.amountEl.textContent = this.payBtn.disabled ? '—' : formatMoney(this.amount);
    let judge = '';
    let cls = '';
    if (!this.payBtn.disabled) {
      if (this.amount >= def.suggested) {
        judge = '넉넉하다 싶은 액수';
        cls = 'is-good';
      } else if (this.amount >= def.suggested * 0.6) {
        judge = '아슬아슬한 액수';
        cls = 'is-mid';
      } else {
        judge = '박하다 할 액수';
        cls = 'is-low';
      }
    }
    this.judgeEl.textContent = judge;
    this.judgeEl.className = `jp-bribe__judge ${cls}`;
  }

  private pay(): void {
    if (this.payBtn.disabled || !this.def) return;
    this.finish({ action: 'pay', amount: clamp(this.amount, this.lo, this.hi) });
  }

  private hopae(): void {
    if (this.hopaeBtn.disabled || !this.def || this.def.forgedHopae <= 0) return;
    this.finish({ action: 'hopae' });
  }
}
