/**
 * M2 창(상점·뇌물·타이밍·도박)의 공통 틀.
 * - 어두운 덮개 위 한지 카드, 열면 포인터 고정을 풂
 * - 열려 있는 동안 window 캡처 단계에서 keydown 을 가로채 게임으로 보내지 않음 (Tab·F2 제외)
 * - keyup 은 가로채지 않음 (창이 열리기 전 누르고 있던 키가 게임에서 '눌린 채' 남지 않게)
 * - 결과는 Promise 로 돌려줌
 */

export function make<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}

export function button(cls: string, text: string, onClick: () => void, parent?: HTMLElement): HTMLButtonElement {
  const b = make('button', cls, text, parent);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 범위에 맞는 보기 좋은 눈금 (1·2·5 × 10ⁿ) */
export function niceStep(range: number, parts = 20): number {
  const raw = Math.max(1, range / parts);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  const n = m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10;
  return Math.max(1, Math.round(n * p));
}

const SHIELD_EVENTS = ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'pointerdown', 'pointerup', 'wheel'];

export function isEscape(e: KeyboardEvent): boolean {
  return e.key === 'Escape' || e.code === 'Escape';
}

/** 숫자 키 1~9 (윗줄·숫자 패드). 아니면 0 */
export function digitOf(e: KeyboardEvent): number {
  const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
  if (m) return Number(m[1]);
  if (/^[1-9]$/.test(e.key)) return Number(e.key);
  return 0;
}

export abstract class M2Window<R> {
  readonly el: HTMLDivElement;
  protected readonly card: HTMLDivElement;
  private resolver: ((v: R) => void) | null = null;

  constructor(kind: string) {
    this.el = make('div', `jp-win jp-win--${kind}`);
    this.card = make('div', `jp-win__card jp-paper jp-brush jp-${kind}`, undefined, this.el);
    for (const t of SHIELD_EVENTS) {
      this.el.addEventListener(t, (e) => {
        e.stopPropagation();
        if (t === 'contextmenu') e.preventDefault();
      });
    }
    window.addEventListener('keydown', this.onKeyDown, true);
  }

  get isOpen(): boolean {
    return this.resolver !== null;
  }

  /** 게임 쪽에서 강제로 닫을 때 돌려줄 값 */
  protected abstract cancelValue(): R;

  /** Esc 를 눌렀을 때 (기본: cancelValue 로 닫기) */
  protected onEscape(): void {
    this.finish(this.cancelValue());
  }

  /** 하위 창이 키를 썼으면 true (기본 동작·전파를 막음) */
  protected handleKey(_e: KeyboardEvent): boolean {
    return false;
  }

  /** 닫힐 때 타이머·애니메이션 정리 */
  protected cleanup(): void {}

  /** 게임 쪽 interruptMinigame (기본: 바로 닫기) */
  interrupt(): void {
    if (this.isOpen) this.finish(this.cancelValue());
  }

  /** 다른 창이 열리기 전 등, 조용히 닫기 */
  forceClose(): void {
    if (this.isOpen) this.finish(this.cancelValue());
  }

  protected begin(): Promise<R> {
    if (this.resolver) this.finish(this.cancelValue());
    if (document.pointerLockElement) document.exitPointerLock();
    this.el.classList.add('is-open');
    return new Promise<R>((resolve) => {
      this.resolver = resolve;
    });
  }

  protected finish(v: R): void {
    const r = this.resolver;
    if (!r) return;
    this.resolver = null;
    this.cleanup();
    this.el.classList.remove('is-open');
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.el.contains(active)) active.blur();
    r(v);
  }

  /** 카드 위에 잠깐 큰 붓글씨 (들켰다! 등) */
  protected flash(text: string, cls = 'is-danger', ms = 600): void {
    const f = make('div', `jp-win__flash ${cls}`, text, this.card);
    window.setTimeout(() => f.remove(), ms + 80);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.resolver) return;
    if (e.key === 'F2' || e.code === 'F2') return;
    if (isEscape(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) this.onEscape();
      return;
    }
    if (this.handleKey(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    // Enter·Space 는 포커스된 단추를 브라우저가 누르도록 두고, 게임으로는 보내지 않음. Tab 은 포커스 이동.
    if (e.key !== 'Tab') e.stopImmediatePropagation();
  };
}
