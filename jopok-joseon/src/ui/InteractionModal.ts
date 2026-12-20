import type { ModalDef } from './HudTypes';

/** 한지 카드 대화 상자. 숫자 1~9 로 고르고 Esc 로 물러납니다. 결과는 option id 또는 null. */

function make<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const SHIELD_EVENTS = ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'pointerdown', 'pointerup', 'wheel'];

export class InteractionModal {
  readonly el: HTMLDivElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly hanjaEl: HTMLDivElement;
  private readonly bodyEl: HTMLParagraphElement;
  private readonly listEl: HTMLOListElement;
  private readonly cancelBtn: HTMLButtonElement;
  private readonly cancelText: HTMLSpanElement;
  private buttons: { id: string; btn: HTMLButtonElement; disabled: boolean }[] = [];
  private resolver: ((v: string | null) => void) | null = null;

  constructor() {
    this.el = make('div', 'jp-modal');
    const card = make('div', 'jp-card jp-paper jp-brush');
    const head = make('div', 'jp-card__head');
    this.titleEl = make('h2', 'jp-card__title');
    this.hanjaEl = make('div', 'jp-card__hanja jp-seal');
    head.append(this.titleEl, this.hanjaEl);
    this.bodyEl = make('p', 'jp-card__body');
    this.listEl = make('ol', 'jp-opts');
    const foot = make('div', 'jp-card__foot');
    this.cancelBtn = make('button', 'jp-cancel');
    this.cancelBtn.type = 'button';
    const kbd = make('kbd', undefined, 'Esc');
    this.cancelText = make('span', undefined, '그만두기');
    this.cancelBtn.append(kbd, this.cancelText);
    this.cancelBtn.addEventListener('click', () => this.finish(null));
    foot.appendChild(this.cancelBtn);
    card.append(head, this.bodyEl, this.listEl, foot);
    this.el.appendChild(card);

    for (const t of SHIELD_EVENTS) {
      this.el.addEventListener(t, (e) => {
        e.stopPropagation();
        if (t === 'contextmenu') e.preventDefault();
      });
    }
    // 카드 바깥(어두운 곳)을 누르면 물러남
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.finish(null);
    });
    window.addEventListener('keydown', this.onKey, true);
  }

  get isOpen(): boolean {
    return this.resolver !== null;
  }

  open(def: ModalDef): Promise<string | null> {
    if (this.resolver) this.finish(null);
    this.titleEl.textContent = def.title;
    if (def.hanja) {
      this.hanjaEl.textContent = def.hanja;
      this.hanjaEl.style.display = '';
    } else {
      this.hanjaEl.textContent = '';
      this.hanjaEl.style.display = 'none';
    }
    this.bodyEl.textContent = def.body ?? '';
    this.bodyEl.style.display = def.body ? '' : 'none';
    this.cancelText.textContent = def.cancelLabel ?? '그만두기';

    this.listEl.replaceChildren();
    this.buttons = [];
    def.options.forEach((o, i) => {
      const li = make('li');
      const btn = make('button', 'jp-opt');
      btn.type = 'button';
      btn.disabled = !!o.disabled;
      const key = make('span', 'jp-key jp-key--sm', i < 9 ? String(i + 1) : '·');
      const label = make('span', 'jp-opt__label', o.label);
      btn.append(key, label);
      if (o.detail) btn.appendChild(make('span', 'jp-opt__detail', o.detail));
      btn.addEventListener('click', () => {
        if (!o.disabled) this.finish(o.id);
      });
      li.appendChild(btn);
      this.listEl.appendChild(li);
      this.buttons.push({ id: o.id, btn, disabled: !!o.disabled });
    });

    if (document.pointerLockElement) document.exitPointerLock();
    this.el.classList.add('is-open');
    const first = this.buttons.find((b) => !b.disabled);
    (first ? first.btn : this.cancelBtn).focus({ preventScroll: true });

    return new Promise<string | null>((resolve) => {
      this.resolver = resolve;
    });
  }

  /** 게임 쪽에서 강제로 닫기 (null 로 끝남) */
  close(): void {
    if (this.resolver) this.finish(null);
  }

  private finish(v: string | null): void {
    const r = this.resolver;
    this.resolver = null;
    this.el.classList.remove('is-open');
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.el.contains(active)) active.blur();
    if (r) r(v);
  }

  private onKey = (e: KeyboardEvent): void => {
    if (!this.resolver) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.finish(null);
      return;
    }
    let n = -1;
    const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
    if (m) n = Number(m[1]);
    else if (/^[1-9]$/.test(e.key)) n = Number(e.key);
    if (n > 0) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      const b = this.buttons[n - 1];
      if (b && !b.disabled) this.finish(b.id);
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      // 포커스된 단추는 브라우저가 click 으로 처리 — 게임으로는 보내지 않음
      e.stopImmediatePropagation();
      return;
    }
    // 대화 상자가 열려 있는 동안 나머지 키도 게임으로 보내지 않음 (Tab 은 포커스 이동에 씀)
    if (e.key !== 'Tab') e.stopImmediatePropagation();
  };
}
