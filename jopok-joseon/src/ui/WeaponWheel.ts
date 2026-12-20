import type { HudWeaponSlot, IWeaponWheel } from './HudTypes';

/** 병기 휠: 화면 가운데 6칸 원판. 게임이 슬로 모션과 입력을 맡고, 휠은 선택만 계산합니다. */

const SVG_NS = 'http://www.w3.org/2000/svg';
const DEADZONE = 40;
const MAX_LEN = 140;
const SECTORS = 6;
const R_IN = 44;
const R_OUT = 98;
const R_LABEL = 71;

function pt(angleDeg: number, r: number): string {
  const a = (angleDeg * Math.PI) / 180;
  return `${(Math.sin(a) * r).toFixed(2)} ${(-Math.cos(a) * r).toFixed(2)}`;
}

function div(cls: string, text?: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  if (text !== undefined) d.textContent = text;
  return d;
}

interface SectorLabel {
  root: HTMLDivElement;
  num: HTMLDivElement;
  hanja: HTMLDivElement;
  name: HTMLDivElement;
  ammo: HTMLDivElement;
}

export class WeaponWheel implements IWeaponWheel {
  readonly el: HTMLDivElement;
  private readonly secs: SVGPathElement[] = [];
  private readonly labs: SectorLabel[] = [];
  private readonly cHanja: HTMLDivElement;
  private readonly cName: HTMLDivElement;
  private readonly cSub: HTMLDivElement;
  private slots: HudWeaponSlot[] = [];
  private active = 1;
  private vx = 0;
  private vy = 0;
  private hl: number | null = null;
  private open_ = false;

  constructor() {
    this.el = div('jp-wheel');
    this.el.appendChild(div('jp-wheel__bg'));
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '-100 -100 200 200');
    for (let i = 0; i < SECTORS; i++) {
      const a0 = i * 60 - 30 + 1.2;
      const a1 = i * 60 + 30 - 1.2;
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute(
        'd',
        `M ${pt(a0, R_OUT)} A ${R_OUT} ${R_OUT} 0 0 1 ${pt(a1, R_OUT)} L ${pt(a1, R_IN)} A ${R_IN} ${R_IN} 0 0 0 ${pt(a0, R_IN)} Z`,
      );
      p.setAttribute('class', 'jp-wheel__sec');
      svg.appendChild(p);
      this.secs.push(p);
    }
    const ring = document.createElementNS(SVG_NS, 'circle');
    ring.setAttribute('r', String(R_OUT + 1.5));
    ring.setAttribute('class', 'jp-wheel__ring');
    svg.appendChild(ring);
    this.el.appendChild(svg);

    for (let i = 0; i < SECTORS; i++) {
      const a = (i * 60 * Math.PI) / 180;
      const root = div('jp-wheel__lab');
      root.style.left = `${50 + (Math.sin(a) * R_LABEL) / 2}%`;
      root.style.top = `${50 - (Math.cos(a) * R_LABEL) / 2}%`;
      const num = div('jp-wheel__lab-num', String(i + 1));
      const hanja = div('jp-wheel__lab-hanja');
      const name = div('jp-wheel__lab-name');
      const ammo = div('jp-wheel__lab-ammo');
      root.append(num, hanja, name, ammo);
      this.el.appendChild(root);
      this.labs.push({ root, num, hanja, name, ammo });
    }
    const center = div('jp-wheel__center jp-paper');
    this.cHanja = div('jp-wheel__c-hanja');
    this.cName = div('jp-wheel__c-name');
    this.cSub = div('jp-wheel__c-sub');
    center.append(this.cHanja, this.cName, this.cSub);
    this.el.appendChild(center);
  }

  get isOpen(): boolean {
    return this.open_;
  }

  private slotOf(n: number | null): HudWeaponSlot | undefined {
    if (n === null) return undefined;
    return this.slots.find((s) => s.slot === n);
  }

  open(slots: HudWeaponSlot[], active: number): void {
    this.slots = slots.slice();
    this.active = active;
    this.vx = 0;
    this.vy = 0;
    this.hl = null;
    for (let i = 0; i < SECTORS; i++) {
      const s = this.slotOf(i + 1);
      const owned = !!s && s.owned && !!s.id;
      const lab = this.labs[i];
      lab.hanja.textContent = owned && s ? s.hanja ?? '' : '';
      lab.name.textContent = owned && s ? s.name : '비어 있음';
      lab.ammo.textContent = owned && s && s.ammo !== undefined ? `${s.ammo}` : '';
      lab.root.classList.toggle('is-empty', !owned);
      this.secs[i].classList.toggle('is-empty', !owned);
      this.secs[i].classList.toggle('is-active', i + 1 === active);
    }
    this.open_ = true;
    this.el.classList.add('is-open');
    this.applyHighlight();
  }

  pointer(dx: number, dy: number): void {
    if (!this.open_) return;
    this.vx += dx;
    this.vy += dy;
    const len = Math.hypot(this.vx, this.vy);
    if (len > MAX_LEN) {
      this.vx = (this.vx / len) * MAX_LEN;
      this.vy = (this.vy / len) * MAX_LEN;
    }
    let next: number | null = null;
    if (len >= DEADZONE) {
      // 0 = 위, 시계 방향
      const ang = Math.atan2(this.vx, -this.vy);
      const idx = ((Math.round(ang / (Math.PI / 3)) % SECTORS) + SECTORS) % SECTORS;
      next = idx + 1;
    }
    if (next !== this.hl) {
      this.hl = next;
      this.applyHighlight();
    }
  }

  close(): number | null {
    if (!this.open_) return null;
    this.open_ = false;
    this.el.classList.remove('is-open');
    const pick = this.hl;
    this.hl = null;
    const s = this.slotOf(pick);
    return s && s.owned && s.id ? pick : null;
  }

  private applyHighlight(): void {
    for (let i = 0; i < SECTORS; i++) {
      const on = this.hl === i + 1;
      this.secs[i].classList.toggle('is-hl', on);
      this.labs[i].root.classList.toggle('is-hl', on);
    }
    const shown = this.slotOf(this.hl ?? this.active);
    if (shown && shown.owned && shown.id) {
      this.cHanja.textContent = shown.hanja ?? '';
      this.cName.textContent = shown.name;
      this.cSub.textContent = shown.ammo !== undefined ? `남은 탄 ${shown.ammo}` : this.hl === null ? '지금 든 병기' : `${shown.slot}번`;
    } else {
      this.cHanja.textContent = '';
      this.cName.textContent = this.hl === null ? '병기 고르기' : '비어 있음';
      this.cSub.textContent = this.hl === null ? '마우스를 움직이시오' : '';
    }
  }
}
