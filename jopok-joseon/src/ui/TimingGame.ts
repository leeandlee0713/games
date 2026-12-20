import type { MinigameResult, TimingGameDef } from './HudTypes';
import { M2Window, button, clamp, make } from './M2Window';

/**
 * 타이밍 미니게임 (창살 뜯기 등). 바늘이 막대 위를 오가고, 붉은 구간 안에서 키를 누르면 성공.
 * 키: def.keyLabel ('Space' = 스페이스, 한 글자 = 그 글자 키, 그 밖에는 KeyboardEvent.key/code 와 비교),
 *     마우스 왼쪽 클릭(카드 안 어디든), Esc = 'cancel'.
 * 성공 수를 채우면 'success', 실패가 maxFails 를 넘으면 'fail', interrupt() 면 '들켰다!' 0.6초 뒤 'interrupted'.
 */

const PRESS_COOLDOWN = 0.22;
const END_DELAY_MS = 520;
const INTERRUPT_MS = 600;

export class TimingGame extends M2Window<MinigameResult> {
  private def: TimingGameDef | null = null;
  private succ = 0;
  private fails = 0;
  private phase = 0;
  private needle = 0;
  private zoneStart = 0;
  private zoneW = 0.2;
  private cooldown = 0;
  private locked = false;
  private raf = 0;
  private last = 0;
  private endTimer = 0;

  private readonly titleEl: HTMLHeadingElement;
  private readonly sealEl: HTMLDivElement;
  private readonly bodyEl: HTMLParagraphElement;
  private readonly bar: HTMLDivElement;
  private readonly zoneEl: HTMLDivElement;
  private readonly needleEl: HTMLDivElement;
  private readonly keyEl: HTMLSpanElement;
  private readonly succPips: HTMLDivElement;
  private readonly failPips: HTMLDivElement;
  private readonly statusEl: HTMLDivElement;
  private readonly cancelBtn: HTMLButtonElement;

  constructor() {
    super('timing');
    const head = make('div', 'jp-win__head', undefined, this.card);
    this.titleEl = make('h2', 'jp-win__title', '', head);
    this.sealEl = make('div', 'jp-seal jp-win__seal', '', head);
    this.bodyEl = make('p', 'jp-win__body', '', this.card);

    this.bar = make('div', 'jp-timing__bar', undefined, this.card);
    this.zoneEl = make('div', 'jp-timing__zone', undefined, this.bar);
    for (let i = 1; i < 10; i++) make('i', 'jp-timing__tick', undefined, this.bar).style.left = `${i * 10}%`;
    this.needleEl = make('div', 'jp-timing__needle', undefined, this.bar);

    const row = make('div', 'jp-timing__row', undefined, this.card);
    const press = make('div', 'jp-timing__press', undefined, row);
    this.keyEl = make('span', 'jp-key', 'Space', press);
    make('span', undefined, '붉은 자리에서 누르기 · 클릭', press);
    const pips = make('div', 'jp-timing__pips', undefined, row);
    const sp = make('div', 'jp-timing__pipline', undefined, pips);
    make('span', 'jp-timing__pipl', '성공', sp);
    this.succPips = make('div', 'jp-pips', undefined, sp);
    const fp = make('div', 'jp-timing__pipline', undefined, pips);
    make('span', 'jp-timing__pipl', '실수', fp);
    this.failPips = make('div', 'jp-pips jp-pips--fail', undefined, fp);
    this.statusEl = make('div', 'jp-timing__status', '', this.card);

    const foot = make('div', 'jp-win__foot', undefined, this.card);
    this.cancelBtn = button('jp-cancel', '', () => this.finishLater('cancel', 0), foot);
    this.cancelBtn.tabIndex = -1;
    this.cancelBtn.append(make('kbd', undefined, 'Esc'), make('span', undefined, '그만둔다'));
    // 단추가 포커스를 가져가 Space 로 눌리지 않도록
    this.cancelBtn.addEventListener('mousedown', (e) => e.preventDefault());

    this.card.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement | null)?.closest('button')) return;
      e.preventDefault();
      this.press();
    });
  }

  protected cancelValue(): MinigameResult {
    return 'cancel';
  }

  open(def: TimingGameDef): Promise<MinigameResult> {
    const p = this.begin();
    this.def = def;
    this.succ = 0;
    this.fails = 0;
    this.phase = Math.random() * 0.5;
    this.cooldown = 0;
    this.locked = false;
    this.zoneW = clamp(def.zone, 0.03, 0.9);
    this.card.classList.remove('is-ok', 'is-bad', 'is-caught', 'is-done');
    this.titleEl.textContent = def.title;
    this.sealEl.textContent = def.hanja ?? '';
    this.sealEl.style.display = def.hanja ? '' : 'none';
    this.bodyEl.textContent = def.body ?? '';
    this.bodyEl.style.display = def.body ? '' : 'none';
    this.keyEl.textContent = def.keyLabel || 'Space';
    this.statusEl.textContent = '';
    this.buildPips();
    this.newZone();
    const a = document.activeElement;
    if (a instanceof HTMLElement) a.blur();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
    return p;
  }

  protected onEscape(): void {
    if (this.locked) return;
    this.finishLater('cancel', 0);
  }

  interrupt(): void {
    if (!this.isOpen || this.card.classList.contains('is-caught')) return;
    this.locked = true;
    window.clearTimeout(this.endTimer);
    this.card.classList.add('is-caught');
    this.statusEl.textContent = '';
    this.flash('들켰다!', 'is-danger', INTERRUPT_MS);
    this.endTimer = window.setTimeout(() => this.finish('interrupted'), INTERRUPT_MS);
  }

  protected cleanup(): void {
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.endTimer);
    this.def = null;
  }

  protected handleKey(e: KeyboardEvent): boolean {
    if (!this.matchesKey(e)) return false;
    if (!e.repeat) this.press();
    return true;
  }

  private matchesKey(e: KeyboardEvent): boolean {
    const label = (this.def?.keyLabel || 'Space').trim();
    const l = label.toLowerCase();
    if (l === 'space' || l === '스페이스' || label === ' ') return e.code === 'Space' || e.key === ' ';
    if (l === 'enter') return e.key === 'Enter';
    if (label.length === 1) {
      const up = label.toUpperCase();
      if (/^[A-Z]$/.test(up)) return e.code === `Key${up}` || e.key.toUpperCase() === up;
      if (/^[0-9]$/.test(up)) return e.code === `Digit${up}` || e.code === `Numpad${up}` || e.key === up;
      return e.key === label;
    }
    return e.code === label || e.key.toLowerCase() === l;
  }

  private buildPips(): void {
    const def = this.def;
    if (!def) return;
    this.succPips.replaceChildren();
    this.failPips.replaceChildren();
    const ns = Math.max(1, Math.round(def.successes));
    for (let i = 0; i < ns; i++) make('i', undefined, undefined, this.succPips);
    const nf = Math.max(0, Math.round(def.maxFails));
    for (let i = 0; i < nf; i++) make('i', undefined, undefined, this.failPips);
    // 마지막(넘으면 끝) 칸
    make('i', 'is-fatal', undefined, this.failPips);
  }

  private refreshPips(): void {
    Array.from(this.succPips.children).forEach((c, i) => c.classList.toggle('is-on', i < this.succ));
    Array.from(this.failPips.children).forEach((c, i) => c.classList.toggle('is-on', i < this.fails));
  }

  private newZone(): void {
    // 바늘이 있는 곳과 겹치지 않게 조금 떨어뜨림
    let s = 0;
    for (let k = 0; k < 6; k++) {
      s = Math.random() * (1 - this.zoneW);
      const c = s + this.zoneW / 2;
      if (Math.abs(c - this.needle) > this.zoneW + 0.08) break;
    }
    this.zoneStart = s;
    this.zoneEl.style.left = `${(s * 100).toFixed(2)}%`;
    this.zoneEl.style.width = `${(this.zoneW * 100).toFixed(2)}%`;
    this.zoneEl.animate([{ opacity: 0.2, transform: 'scaleY(0.4)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' });
    this.refreshPips();
  }

  private tick = (now: number): void => {
    if (!this.isOpen || !this.def) return;
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (!this.locked) {
      this.phase = (this.phase + dt * Math.max(0.05, this.def.speed)) % 1;
      this.needle = this.phase < 0.5 ? this.phase * 2 : 2 - this.phase * 2;
      this.needleEl.style.left = `${(this.needle * 100).toFixed(2)}%`;
    }
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
    this.raf = requestAnimationFrame(this.tick);
  };

  private press(): void {
    const def = this.def;
    if (!def || this.locked || this.cooldown > 0) return;
    this.cooldown = PRESS_COOLDOWN;
    const pad = 0.008;
    const hit = this.needle >= this.zoneStart - pad && this.needle <= this.zoneStart + this.zoneW + pad;
    this.card.classList.remove('is-ok', 'is-bad');
    void this.card.offsetWidth;
    if (hit) {
      this.succ++;
      this.card.classList.add('is-ok');
      this.statusEl.textContent = '좋다 — 한 번 더.';
      if (this.succ >= Math.max(1, Math.round(def.successes))) {
        this.refreshPips();
        this.statusEl.textContent = '해냈다!';
        this.flash('해냈다', 'is-good', END_DELAY_MS);
        this.finishLater('success', END_DELAY_MS);
        return;
      }
      this.newZone();
    } else {
      this.fails++;
      this.card.classList.add('is-bad');
      this.statusEl.textContent = '빗나갔다…';
      this.refreshPips();
      if (this.fails > Math.max(0, Math.round(def.maxFails))) {
        this.statusEl.textContent = '더는 안 되겠다…';
        this.flash('실패', 'is-danger', END_DELAY_MS);
        this.finishLater('fail', END_DELAY_MS);
      }
    }
  }

  private finishLater(v: MinigameResult, ms: number): void {
    if (!this.isOpen) return;
    if (ms <= 0) {
      this.finish(v);
      return;
    }
    this.locked = true;
    this.card.classList.add('is-done');
    window.clearTimeout(this.endTimer);
    this.endTimer = window.setTimeout(() => this.finish(v), ms);
  }
}
