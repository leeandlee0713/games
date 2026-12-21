import './styles.css';
import type { HanyangMapData } from '../core/types';
import { formatMoney } from '../core/MathUtil';
import type {
  BribeDef,
  BribeResult,
  DebugActions,
  GambleDef,
  GambleHandlers,
  HudBark,
  HudRegion,
  HudSnapshot,
  HudTurf,
  HudTurfHere,
  HudWeaponSlot,
  IHud,
  MinigameResult,
  ModalDef,
  NationalMapData,
  PauseHandlers,
  ShopDef,
  ShopHandlers,
  StatusInfo,
  TimingGameDef,
  TitleOptions,
} from './HudTypes';
import { JoseonMinimap } from './JoseonMinimap';
import { DebugPanel } from './DebugPanel';
import { WeaponWheel } from './WeaponWheel';
import { InteractionModal } from './InteractionModal';
import { Screens, toMs } from './Screens';
import { ShopWindow } from './ShopWindow';
import { BribeWindow } from './BribeWindow';
import { TimingGame } from './TimingGame';
import { GambleWindow } from './GambleWindow';

/**
 * HUD 총괄. 게임은 매 프레임 HudSnapshot 을 채워 update() 를 부릅니다.
 * DOM 은 값이 바뀔 때만 건드리고(이전 값 캐시), 매 프레임 레이아웃을 강제로 읽지 않습니다.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const SIJIN = Array.from('자축인묘진사오미신유술해');
/** 같은 키 입력을 UI 와 게임이 동시에 처리했을 때 두 번 토글되지 않게 하는 간격 */
const DEDUPE_MS = 150;
const DIAL_C = 2 * Math.PI * 24;
const RING_C = 2 * Math.PI * 14;
const MAX_NOTES = 5;

const GUARD_TEXT: Record<NonNullable<HudSnapshot['jail']>['guard'], string> = {
  away: '옥졸이 자리를 비웠다',
  watching: '옥졸이 지켜본다',
  coming: '옥졸이 다가온다',
  at_door: '옥졸이 옥문 앞에',
};

/** 남은 시간(시) → '3시진 반' */
function sijinText(hours: number): string {
  const sj = Math.max(0, hours) / 2;
  let full = Math.floor(sj);
  const rem = sj - full;
  let half = false;
  if (rem >= 0.75) full += 1;
  else if (rem >= 0.25) half = true;
  if (full === 0) return half ? '반 시진' : '한 각';
  return `${full}시진${half ? ' 반' : ''}`;
}

/** 탈것 빠르기 → 걸음 말 */
function paceWord(kind: string, r: number): string {
  if (r < 0.04) return kind === 'boat' ? '멈춤 · 물살에 뜸' : '멈춤';
  if (kind === 'boat') return r < 0.35 ? '느릿느릿' : r < 0.7 ? '노 젓는 중' : '힘껏 저음';
  if (kind === 'gama') return r < 0.5 ? '사뿐사뿐' : '잰걸음';
  if (kind === 'oxcart') return r < 0.5 ? '느릿느릿' : '덜컹덜컹';
  return r < 0.3 ? '평보' : r < 0.6 ? '속보' : r < 0.85 ? '구보' : '질주';
}

const WEATHER_LABEL: Record<HudSnapshot['weather'], [string, string]> = {
  clear: ['청', '맑음'],
  rain: ['우', '비'],
  fog: ['무', '안개'],
  snow: ['설', '눈'],
  storm: ['임', '장마 폭우'],
};

/** M3: 평판 단계 낱말 → 꾸밈 클래스 */
const STANDING_CLS: Record<string, string> = {
  적대: 'is-hostile',
  경계: 'is-wary',
  중립: 'is-neutral',
  우호: 'is-friendly',
  동맹: 'is-allied',
  '내 구역': 'is-mine',
};
const STANDING_ALL = ['is-hostile', 'is-wary', 'is-neutral', 'is-friendly', 'is-allied', 'is-mine'];
const SEASON_ALL = ['spring', 'summer', 'autumn', 'winter'] as const;
/** 같은 구역 알림을 다시 띄우지 않는 간격 (ms) — 경계를 오가며 깜빡이지 않게 */
const TURF_TOAST_COOLDOWN = 12000;
/** M4: 고장 진입 카드 — 보이는 시간 (ms), 같은 고장을 다시 띄우지 않는 간격 (ms) */
const REGION_CARD_MS = 3500;
const REGION_CARD_COOLDOWN = 15000;

function standingClass(t: { standing: string; hostile?: boolean }): string {
  return STANDING_CLS[t.standing] ?? (t.hostile ? 'is-hostile' : 'is-neutral');
}

type NoteKind = 'info' | 'warn' | 'danger' | 'seal' | 'quiet';

// ───────────────────────── DOM 도우미 ─────────────────────────

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (parent) parent.appendChild(e);
  return e;
}

const textCache = new WeakMap<Node, string>();
function setText(el: Node, v: string): void {
  if (textCache.get(el) !== v) {
    textCache.set(el, v);
    el.textContent = v;
  }
}

const styleCache = new WeakMap<Element, Map<string, string>>();
function setStyle(el: HTMLElement | SVGElement, prop: string, v: string): void {
  let m = styleCache.get(el);
  if (!m) {
    m = new Map();
    styleCache.set(el, m);
  }
  if (m.get(prop) !== v) {
    m.set(prop, v);
    el.style.setProperty(prop, v);
  }
}

const classCache = new WeakMap<Element, Map<string, boolean>>();
function setClass(el: Element, cls: string, on: boolean): void {
  let m = classCache.get(el);
  if (!m) {
    m = new Map();
    classCache.set(el, m);
  }
  if (m.get(cls) !== on) {
    m.set(cls, on);
    el.classList.toggle(cls, on);
  }
}

const SHIELD_EVENTS = ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'pointerdown', 'pointerup', 'wheel'];
function shield(el: HTMLElement): void {
  for (const t of SHIELD_EVENTS) {
    el.addEventListener(t, (e) => {
      e.stopPropagation();
      if (t === 'contextmenu') e.preventDefault();
    });
  }
}

function q3(v: number): string {
  return (Math.round(v * 1000) / 1000).toString();
}

// ───────────────────────── 참조 묶음 ─────────────────────────

interface SlotRefs {
  root: HTMLDivElement;
  num: HTMLSpanElement;
  ammo: HTMLSpanElement;
  hanja: HTMLDivElement;
  name: HTMLDivElement;
}

interface Refs {
  hud: HTMLDivElement;
  vig: HTMLDivElement;
  vigLow: HTMLDivElement;
  barks: HTMLDivElement;
  // 좌상단
  hpBar: HTMLDivElement;
  hpFill: HTMLDivElement;
  hpGhost: HTMLDivElement;
  hpNum: HTMLSpanElement;
  stBar: HTMLDivElement;
  stFill: HTMLDivElement;
  stNum: HTMLSpanElement;
  tl: HTMLDivElement;
  identTag: HTMLSpanElement;
  identSeal: HTMLSpanElement;
  identName: HTMLSpanElement;
  susp: HTMLDivElement;
  suspFill: HTMLDivElement;
  disg: HTMLDivElement;
  disgLabel: HTMLSpanElement;
  disgFill: HTMLDivElement;
  disgPct: HTMLSpanElement;
  disgWarn: HTMLDivElement;
  // 옥사
  jail: HTMLDivElement;
  jailTerm: HTMLSpanElement;
  jailHours: HTMLSpanElement;
  jailGuard: HTMLDivElement;
  jailGuardText: HTMLSpanElement;
  jailFill: HTMLDivElement;
  jailPct: HTMLSpanElement;
  jailHelp: HTMLDivElement;
  zone: HTMLDivElement;
  // M4: 고장
  region: HTMLDivElement;
  regionProvHj: HTMLSpanElement;
  regionProv: HTMLSpanElement;
  regionPlace: HTMLSpanElement;
  rcard: HTMLDivElement;
  rcardSeal: HTMLDivElement;
  rcardProv: HTMLDivElement;
  rcardMain: HTMLDivElement;
  rcardHanja: HTMLDivElement;
  rcardRule: HTMLDivElement;
  wantedOrg: HTMLDivElement;
  mmSeal: HTMLDivElement;
  turf: HTMLDivElement;
  turfSeal: HTMLSpanElement;
  turfOwner: HTMLSpanElement;
  turfSt: HTMLSpanElement;
  turfToast: HTMLDivElement;
  turfToastSub: HTMLDivElement;
  turfToastMain: HTMLDivElement;
  turfToastSt: HTMLDivElement;
  tagHidden: HTMLDivElement;
  tagCrouch: HTMLDivElement;
  // 우상단
  dialArc: SVGCircleElement;
  dialTicks: SVGLineElement[];
  dialCh: SVGTextElement;
  sijinHanja: HTMLSpanElement;
  sijinLabel: HTMLSpanElement;
  gak: HTMLSpanElement;
  clock: HTMLSpanElement;
  date: HTMLDivElement;
  weatherCh: HTMLSpanElement;
  weatherTx: HTMLSpanElement;
  season: HTMLDivElement;
  seasonHanja: HTMLSpanElement;
  seasonName: HTMLSpanElement;
  seasonText: HTMLDivElement;
  event: HTMLDivElement;
  eventSeal: HTMLSpanElement;
  eventTitle: HTMLDivElement;
  eventText: HTMLDivElement;
  eventTimer: HTMLDivElement;
  eventTimerFill: HTMLDivElement;
  curfew: HTMLDivElement;
  market: HTMLDivElement;
  marketText: HTMLSpanElement;
  wanted: HTMLDivElement;
  wantedLabel: HTMLDivElement;
  paes: HTMLDivElement[];
  search: HTMLDivElement;
  searchFill: HTMLDivElement;
  money: HTMLDivElement;
  // 미니맵
  mm: HTMLDivElement;
  // 중앙 하단
  bc: HTMLDivElement;
  veh: HTMLDivElement;
  vehSeal: HTMLSpanElement;
  vehName: HTMLSpanElement;
  vehPace: HTMLSpanElement;
  vehSpeedFill: HTMLDivElement;
  vehSpeedNum: HTMLSpanElement;
  vehStRow: HTMLDivElement;
  vehStLabel: HTMLSpanElement;
  vehStFill: HTMLDivElement;
  vehStNum: HTMLSpanElement;
  vehCargo: HTMLDivElement;
  vehHelp: HTMLDivElement;
  hint: HTMLDivElement;
  prompt: HTMLDivElement;
  promptKey: HTMLSpanElement;
  promptText: HTMLSpanElement;
  promptDetail: HTMLSpanElement;
  weaponName: HTMLSpanElement;
  weaponHanja: HTMLSpanElement;
  weaponAmmo: HTMLSpanElement;
  reload: HTMLDivElement;
  reloadFill: HTMLDivElement;
  slots: SlotRefs[];
  // 기타
  notes: HTMLDivElement;
  cross: HTMLDivElement;
  ring: SVGCircleElement;
  ringSvg: SVGSVGElement;
  hit: HTMLDivElement;
  dmg: HTMLDivElement;
  lock: HTMLDivElement;
  lockName: HTMLDivElement;
  lockHp: HTMLDivElement;
  struggle: HTMLDivElement;
  struggleLabel: HTMLSpanElement;
  struggleFill: HTMLDivElement;
  sys: HTMLDivElement;
  // 소지품
  status: HTMLDivElement;
  statusBody: HTMLDivElement;
}

interface BarkEl {
  el: HTMLDivElement;
}

export class HUDManager implements IHud {
  readonly wheel: WeaponWheel;
  onMapClick?: (x: number, z: number, withShift: boolean, hubId?: string | null) => void;

  private ui: HTMLDivElement | null = null;
  private r: Refs | null = null;
  private screens: Screens | null = null;
  private minimap: JoseonMinimap | null = null;
  private readonly modal: InteractionModal;
  private readonly debug: DebugPanel;
  private readonly shopWin: ShopWindow;
  private readonly bribeWin: BribeWindow;
  private readonly timingWin: TimingGame;
  private readonly gambleWin: GambleWindow;
  private fadeEl: HTMLDivElement | null = null;
  private mounted = false;

  // 상태
  private hpGhost = 1;
  private ghostHold = 0;
  private dmgPulse = 0;
  private dmgAlpha = 0;
  private dmgDir = 0;
  private sysTimer = 0;
  private lastZone = '';
  private lastWanted = -1;
  private lastMoney = -1;
  private slotSig = '';
  private promptSig = '';
  private statusOn = false;
  private hintTimer = 0;
  private barks = new Map<number, BarkEl>();
  private mapChangedAt = -1e9;
  private mapChangeSrc: 'key' | 'api' = 'api';
  private debugChangedAt = -1e9;
  private debugChangeSrc: 'key' | 'api' = 'api';
  private lastBlown = false;
  private lastJailGuard = '';
  // M3
  private lastTurfKey: string | null = null;
  private lastToastKey = '';
  private lastToastAt = -1e9;
  private turfToastTimer = 0;
  private lastEventId = '';
  private lastSeason = '';
  private turfs: HudTurf[] = [];
  // M4
  private nationalData: NationalMapData | null = null;
  private lastRegionSig = '';
  private lastRegionKey: string | null = null;
  private regionCardAt = new Map<string, number>();
  private regionCardTimer = 0;
  private pendingCard: HudRegion | null = null;
  private lastMmSeal = '';

  constructor(root?: HTMLElement) {
    this.wheel = new WeaponWheel();
    this.modal = new InteractionModal();
    this.debug = new DebugPanel();
    // M2 창은 대화 상자 다음, HUD 키 처리보다 먼저 키를 받도록 여기서 만듦
    this.shopWin = new ShopWindow();
    this.bribeWin = new BribeWindow();
    this.timingWin = new TimingGame();
    this.gambleWin = new GambleWindow();
    window.addEventListener('keydown', this.onKey, true);
    if (root) this.ensureBase(root);
  }

  // ─────────────────────────── 장착 ───────────────────────────

  /** 첫 화면·불러오기를 mount 이전에도 쓸 수 있도록 바탕 DOM 을 만듦 */
  private ensureBase(root?: HTMLElement): HTMLDivElement {
    if (this.ui) {
      if (root && this.ui.parentElement !== root) root.appendChild(this.ui);
      return this.ui;
    }
    const host = root ?? document.getElementById('ui') ?? document.body;
    const ui = h('div', 'jp-ui');
    ui.setAttribute('lang', 'ko');
    ui.insertAdjacentHTML(
      'afterbegin',
      `<svg class="jp-defs" aria-hidden="true" focusable="false"><defs>
<filter id="jp-rough" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed="7" result="t"/><feDisplacementMap in="SourceGraphic" in2="t" scale="3.2" xChannelSelector="R" yChannelSelector="G"/></filter>
<filter id="jp-rough-l" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="0.02" numOctaves="3" seed="11" result="t"/><feDisplacementMap in="SourceGraphic" in2="t" scale="14" xChannelSelector="R" yChannelSelector="G"/></filter>
</defs></svg>`,
    );
    host.appendChild(ui);
    this.ui = ui;

    this.r = this.buildHud(ui);
    this.r.hud.classList.add('is-hidden');
    ui.appendChild(this.wheel.el);
    ui.appendChild(this.r.status);
    for (const w of this.m2Windows()) ui.appendChild(w.el);
    ui.appendChild(this.modal.el);
    ui.appendChild(this.debug.el);
    this.fadeEl = h('div', 'jp-fade', undefined, ui);
    this.screens = new Screens(ui);
    return ui;
  }

  mount(root: HTMLElement, map: HanyangMapData): void {
    const ui = this.ensureBase(root);
    const r = this.r;
    if (!r) return;
    if (this.minimap) this.minimap.dispose();
    const mm = new JoseonMinimap(map);
    mm.onMapClick = (x, z, shift, hubId) => this.onMapClick?.(x, z, shift, hubId);
    mm.attachMini(r.mm);
    if (this.turfs.length > 0) mm.setTurfs(this.turfs);
    if (this.nationalData) mm.setNational(this.nationalData);
    // 고지도는 소지품 위, 대화 상자 아래
    mm.attachFull(ui, this.modal.el);
    this.minimap = mm;
    r.hud.classList.remove('is-hidden');
    this.mounted = true;
  }

  private buildHud(ui: HTMLElement): Refs {
    const hud = h('div', 'jp-hud', undefined, ui);
    const vig = h('div', 'jp-vig', undefined, hud);
    const vigLow = h('div', 'jp-vig-low', undefined, hud);
    const barks = h('div', 'jp-barks', undefined, hud);

    // ── 좌상단
    const tlcol = h('div', 'jp-tlcol', undefined, hud);
    const tl = h('div', 'jp-tl jp-paper jp-brush', undefined, tlcol);
    const mkBar = (cls: string, label: string, ghost: boolean): { bar: HTMLDivElement; fill: HTMLDivElement; ghost: HTMLDivElement | null; num: HTMLSpanElement } => {
      const bar = h('div', `jp-bar ${cls}`, undefined, tl);
      h('span', 'jp-bar__label', label, bar);
      const track = h('div', 'jp-bar__track', undefined, bar);
      const g = ghost ? h('div', 'jp-bar__ghost', undefined, track) : null;
      const fill = h('div', 'jp-bar__fill', undefined, track);
      const num = h('span', 'jp-bar__num', '', bar);
      return { bar, fill, ghost: g, num };
    };
    const hp = mkBar('jp-bar--hp', '혈기', true);
    const st = mkBar('jp-bar--st', '기력', false);
    const ident = h('div', 'jp-ident', undefined, tl);
    const identTag = h('span', 'jp-ident__tag', '복색', ident);
    const identSeal = h('span', 'jp-seal jp-ident__seal', '', ident);
    const identName = h('span', 'jp-ident__name', '', ident);
    const susp = h('div', 'jp-susp', undefined, ident);
    h('span', 'jp-susp__ch', '의', susp);
    const suspTrack = h('div', 'jp-susp__track', undefined, susp);
    const suspFill = h('div', 'jp-susp__fill', undefined, suspTrack);
    // 변장 중: 의심 게이지를 크게
    const disg = h('div', 'jp-disg', undefined, tl);
    const disgRow = h('div', 'jp-disg__row', undefined, disg);
    const disgLabel = h('span', 'jp-disg__label', '의심', disgRow);
    const disgTrack = h('div', 'jp-disg__track', undefined, disgRow);
    const disgFill = h('div', 'jp-disg__fill', undefined, disgTrack);
    for (let i = 1; i < 3; i++) h('i', 'jp-disg__tick', undefined, disgTrack).style.left = `${(i * 100) / 3}%`;
    const disgPct = h('span', 'jp-disg__pct', '', disgRow);
    const disgWarn = h('div', 'jp-disg__warn', '', disg);
    const zoneRow = h('div', 'jp-zonerow', undefined, tl);
    const zone = h('div', 'jp-zone', '', zoneRow);
    // M3: 지금 선 구역의 깃발 (주인 · 평판)
    const turf = h('div', 'jp-turf', undefined, zoneRow);
    h('i', 'jp-turf__flag', undefined, turf);
    const turfSeal = h('span', 'jp-seal jp-turf__seal', '아', turf);
    const turfOwner = h('span', 'jp-turf__owner', '', turf);
    const turfSt = h('span', 'jp-turf__st', '', turf);
    // M4: 도 · 고장
    const region = h('div', 'jp-region', undefined, tl);
    const rprov = h('span', 'jp-region__prov', undefined, region);
    const regionProvHj = h('b', 'jp-region__hj', '', rprov);
    const regionProv = h('span', undefined, '', rprov);
    const regionPlace = h('span', 'jp-region__place', '', region);
    const tags = h('div', 'jp-tags', undefined, tlcol);
    const tagHidden = h('div', 'jp-tag jp-tag--hidden', undefined, tags);
    h('span', 'jp-seal', '은', tagHidden);
    h('span', undefined, '은신 중', tagHidden);
    const tagCrouch = h('div', 'jp-tag', undefined, tags);
    h('span', 'jp-seal', '복', tagCrouch);
    h('span', undefined, '웅크림', tagCrouch);

    // ── 옥사
    const jail = h('div', 'jp-jail jp-paper jp-brush', undefined, tlcol);
    const jh = h('div', 'jp-jail__head', undefined, jail);
    h('span', 'jp-seal jp-jail__seal', '옥사', jh);
    const jt = h('div', 'jp-jail__titles', undefined, jh);
    h('div', 'jp-jail__title', '옥사', jt);
    const jterm = h('div', 'jp-jail__term', undefined, jt);
    const jailTerm = h('span', undefined, '', jterm);
    const jailHours = h('span', 'jp-jail__hours', '', jterm);
    const jailGuard = h('div', 'jp-jail__guard', undefined, jail);
    h('i', 'jp-jail__dot', undefined, jailGuard);
    const jailGuardText = h('span', undefined, '', jailGuard);
    const jbar = h('div', 'jp-jail__bar', undefined, jail);
    h('span', 'jp-jail__barl', '창살', jbar);
    const jtrack = h('div', 'jp-jail__track', undefined, jbar);
    const jailFill = h('div', 'jp-jail__fill', undefined, jtrack);
    const jailPct = h('span', 'jp-jail__pct', '', jbar);
    const jailHelp = h('div', 'jp-jail__help', '', jail);

    // ── 우상단
    const trcol = h('div', 'jp-trcol', undefined, hud);
    const tr = h('div', 'jp-tr jp-paper jp-brush', undefined, trcol);
    const sijin = h('div', 'jp-sijin', undefined, tr);
    const dial = svg('svg', { class: 'jp-dial', viewBox: '0 0 60 60' }, sijin);
    svg('circle', { class: 'jp-dial__track', cx: 30, cy: 30, r: 24 }, dial);
    const dialArc = svg('circle', { class: 'jp-dial__arc', cx: 30, cy: 30, r: 24, 'stroke-dasharray': DIAL_C.toFixed(2), 'stroke-dashoffset': DIAL_C.toFixed(2) }, dial);
    const dialTicks: SVGLineElement[] = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const x1 = 30 + Math.sin(a) * 27.5;
      const y1 = 30 - Math.cos(a) * 27.5;
      const x2 = 30 + Math.sin(a) * 30.5;
      const y2 = 30 - Math.cos(a) * 30.5;
      dialTicks.push(svg('line', { class: 'jp-dial__tick', x1: x1.toFixed(2), y1: y1.toFixed(2), x2: x2.toFixed(2), y2: y2.toFixed(2) }, dial));
    }
    const dialCh = svg('text', { class: 'jp-dial__ch', x: 30, y: 31, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, dial);
    const stx = h('div', 'jp-sijin__txt', undefined, sijin);
    const sMain = h('div', 'jp-sijin__main', undefined, stx);
    const sijinHanja = h('span', 'jp-sijin__hanja', '', sMain);
    h('span', undefined, ' · ', sMain);
    const sijinLabel = h('span', undefined, '', sMain);
    const sSub = h('div', 'jp-sijin__sub', undefined, stx);
    const gak = h('span', undefined, '', sSub);
    const clock = h('span', 'jp-clock', '', sSub);
    const date = h('div', 'jp-date', '', tr);
    const row = h('div', 'jp-row', undefined, tr);
    const curfew = h('div', 'jp-curfew', '', row);
    const weather = h('div', 'jp-weather', undefined, row);
    const weatherCh = h('span', 'jp-weather__ch', '', weather);
    const weatherTx = h('span', undefined, '', weather);
    // M3: 계절
    const season = h('div', 'jp-season', undefined, tr);
    const schip = h('span', 'jp-season__chip', undefined, season);
    const seasonHanja = h('span', 'jp-season__hanja', '', schip);
    const seasonName = h('span', 'jp-season__name', '', schip);
    const seasonText = h('div', 'jp-season__tx', '', season);
    const market = h('div', 'jp-market', undefined, tr);
    h('span', 'jp-market__ch', '시', market);
    const marketText = h('span', 'jp-market__tx', '', market);
    const wanted = h('div', 'jp-wanted', undefined, tr);
    const wantedLabel = h('div', 'jp-wanted__label', '', wanted);
    const paes: HTMLDivElement[] = [];
    for (let i = 0; i < 5; i++) paes.push(h('div', 'jp-pae', undefined, wanted));
    const wantedOrg = h('div', 'jp-wanted__org', '', tr);
    const search = h('div', 'jp-search', undefined, tr);
    const searchFill = h('div', 'jp-search__fill', undefined, search);
    const money = h('div', 'jp-money', undefined, tr);
    // M3: 돌발 사건 (시계판 아래)
    const event = h('div', 'jp-event jp-paper', undefined, trcol);
    const eh = h('div', 'jp-event__head', undefined, event);
    const eventSeal = h('span', 'jp-seal jp-event__seal', '', eh);
    const eventTitle = h('div', 'jp-event__title', '', eh);
    const eventText = h('div', 'jp-event__text', '', event);
    const eventTimer = h('div', 'jp-event__timer', undefined, event);
    const eventTimerFill = h('div', 'jp-event__fill', undefined, eventTimer);

    // ── 미니맵
    const mm = h('div', 'jp-mm', undefined, hud);
    mm.title = '눌러서 큰 지도 (M)';
    for (const t of ['mousedown', 'pointerdown']) mm.addEventListener(t, (e) => e.stopPropagation());
    mm.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.mapOpen) this.onMinimapClick?.();
    });
    const mmSeal = h('div', 'jp-seal jp-mm__seal', '한양', mm);
    mmSeal.setAttribute('aria-hidden', 'true');

    // ── 중앙 하단
    const bc = h('div', 'jp-bc', undefined, hud);
    const hint = h('div', 'jp-hint jp-float', '', bc);
    const prompt = h('div', 'jp-prompt jp-paper', undefined, bc);
    const promptKey = h('span', 'jp-key', 'E', prompt);
    const promptText = h('span', 'jp-prompt__text', '', prompt);
    const promptDetail = h('span', 'jp-prompt__detail', '', prompt);
    const weapon = h('div', 'jp-weapon jp-float', undefined, bc);
    const weaponHanja = h('span', 'jp-weapon__hanja', '', weapon);
    const weaponName = h('span', undefined, '', weapon);
    const weaponAmmo = h('span', 'jp-weapon__ammo', '', weapon);
    const reload = h('div', 'jp-reload', undefined, bc);
    const reloadFill = h('div', 'jp-reload__fill', undefined, reload);
    const veh = h('div', 'jp-veh jp-paper', undefined, bc);
    const vh = h('div', 'jp-veh__head', undefined, veh);
    const vehSeal = h('span', 'jp-seal jp-veh__seal', '', vh);
    const vehName = h('span', 'jp-veh__name', '', vh);
    const vehPace = h('span', 'jp-veh__pace', '', vh);
    const vrow = h('div', 'jp-veh__row', undefined, veh);
    h('span', 'jp-veh__lbl', '빠르기', vrow);
    const vtrack = h('div', 'jp-veh__track', undefined, vrow);
    const vehSpeedFill = h('div', 'jp-veh__fill', undefined, vtrack);
    const vehSpeedNum = h('span', 'jp-veh__num', '', vrow);
    const vehStRow = h('div', 'jp-veh__row is-st', undefined, veh);
    const vehStLabel = h('span', 'jp-veh__lbl', '기력', vehStRow);
    const vstrack = h('div', 'jp-veh__track', undefined, vehStRow);
    const vehStFill = h('div', 'jp-veh__fill', undefined, vstrack);
    const vehStNum = h('span', 'jp-veh__num', '', vehStRow);
    const vehCargo = h('div', 'jp-veh__cargo', '', veh);
    const vehHelp = h('div', 'jp-veh__help', '', veh);
    const slotsEl = h('div', 'jp-slots', undefined, bc);
    const slots: SlotRefs[] = [];
    for (let i = 1; i <= 6; i++) {
      const root = h('div', 'jp-slot jp-paper is-empty', undefined, slotsEl);
      const num = h('span', 'jp-slot__num', String(i), root);
      const ammo = h('span', 'jp-slot__ammo', '', root);
      const hanja = h('div', 'jp-slot__hanja', '', root);
      const name = h('div', 'jp-slot__name', '—', root);
      slots.push({ root, num, ammo, hanja, name });
    }

    // ── 알림
    const notes = h('div', 'jp-notes', undefined, hud);
    // M3: 구역에 들어설 때 붓글씨 알림
    const turfToast = h('div', 'jp-turftoast', undefined, hud);
    const turfToastSub = h('div', 'jp-turftoast__sub', '', turfToast);
    const turfToastMain = h('div', 'jp-turftoast__main', '', turfToast);
    const turfToastSt = h('div', 'jp-turftoast__st', '', turfToast);
    // M4: 고장 진입 카드
    const rcard = h('div', 'jp-rcard', undefined, hud);
    const rcardSeal = h('div', 'jp-seal jp-rcard__seal', '', rcard);
    const rcardBody = h('div', 'jp-rcard__body', undefined, rcard);
    const rcardProv = h('div', 'jp-rcard__prov', '', rcardBody);
    const rcardMain = h('div', 'jp-rcard__main', '', rcardBody);
    const rcardHanja = h('div', 'jp-rcard__hanja', '', rcardBody);
    const rcardRule = h('div', 'jp-rcard__rule', '', rcardBody);

    // ── 조준·적중·피격
    const cross = h('div', 'jp-cross', undefined, hud);
    for (const d of ['n', 's', 'e', 'w']) h('div', `jp-cross__t jp-cross__t--${d}`, undefined, cross);
    h('div', 'jp-cross__dot', undefined, cross);
    const ringSvg = svg('svg', { class: 'jp-cross__ring', viewBox: '0 0 32 32' }, cross);
    const ring = svg('circle', { cx: 16, cy: 16, r: 14, 'stroke-dasharray': RING_C.toFixed(2), 'stroke-dashoffset': RING_C.toFixed(2) }, ringSvg);
    ringSvg.style.opacity = '0';
    const hit = h('div', 'jp-hit', undefined, hud);
    for (let i = 0; i < 4; i++) h('i', undefined, undefined, hit);
    const dmg = h('div', 'jp-dmg', undefined, hud);
    h('div', 'jp-dmg__arc', undefined, dmg);

    // ── 락온
    const lock = h('div', 'jp-lock', undefined, hud);
    h('div', 'jp-lock__mark', undefined, lock);
    const lockInfo = h('div', 'jp-lock__info jp-float', undefined, lock);
    const lockName = h('div', 'jp-lock__name', '', lockInfo);
    const lockHpTrack = h('div', 'jp-lock__hp', undefined, lockInfo);
    const lockHp = h('div', 'jp-lock__hpfill', undefined, lockHpTrack);

    // ── 포박
    const struggle = h('div', 'jp-struggle jp-paper jp-brush', undefined, hud);
    const sl = h('div', 'jp-struggle__label', undefined, struggle);
    const struggleLabel = h('span', undefined, '', sl);
    h('span', 'jp-key', 'Space', sl);
    const sTrack = h('div', 'jp-struggle__track', undefined, struggle);
    const struggleFill = h('div', 'jp-struggle__fill', undefined, sTrack);

    const sys = h('div', 'jp-sys', '', hud);

    // ── 소지품 (HUD 밖, 상호작용 패널)
    const status = h('div', 'jp-status');
    shield(status);
    const sc = h('div', 'jp-status__card jp-paper jp-brush', undefined, status);
    const shead = h('div', 'jp-status__head', undefined, sc);
    h('span', 'jp-seal', '행장', shead);
    h('h2', undefined, '소지품', shead);
    const closeBtn = h('button', 'jp-btn jp-status__close', 'I · Esc 닫기', shead);
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.toggleStatus(false));
    const statusBody = h('div', undefined, undefined, sc);

    return {
      hud, vig, vigLow, barks,
      hpBar: hp.bar, hpFill: hp.fill, hpGhost: hp.ghost ?? hp.fill, hpNum: hp.num,
      stBar: st.bar, stFill: st.fill, stNum: st.num,
      tl, identTag, identSeal, identName, susp, suspFill, disg, disgLabel, disgFill, disgPct, disgWarn, zone, tagHidden, tagCrouch,
      region, regionProvHj, regionProv, regionPlace, rcard, rcardSeal, rcardProv, rcardMain, rcardHanja, rcardRule, wantedOrg, mmSeal,
      turf, turfSeal, turfOwner, turfSt, turfToast, turfToastSub, turfToastMain, turfToastSt,
      jail, jailTerm, jailHours, jailGuard, jailGuardText, jailFill, jailPct, jailHelp,
      dialArc, dialTicks, dialCh, sijinHanja, sijinLabel, gak, clock, date, weatherCh, weatherTx, curfew, market, marketText,
      season, seasonHanja, seasonName, seasonText, event, eventSeal, eventTitle, eventText, eventTimer, eventTimerFill,
      wanted, wantedLabel, paes, search, searchFill, money,
      mm,
      bc, veh, vehSeal, vehName, vehPace, vehSpeedFill, vehSpeedNum, vehStRow, vehStLabel, vehStFill, vehStNum, vehCargo, vehHelp,
      hint, prompt, promptKey, promptText, promptDetail, weaponName, weaponHanja, weaponAmmo, reload, reloadFill, slots,
      notes, cross, ring, ringSvg, hit, dmg, lock, lockName, lockHp,
      struggle, struggleLabel, struggleFill, sys,
      status, statusBody,
    };
  }

  // ─────────────────────────── 매 프레임 ───────────────────────────

  update(s: HudSnapshot, dt: number): void {
    const r = this.r;
    if (!r || !this.mounted) return;
    const d = Math.max(0, Math.min(0.25, dt));

    // ── 혈기·기력
    const hpR = s.hpMax > 0 ? Math.max(0, Math.min(1, s.hp / s.hpMax)) : 0;
    // 잃은 혈기는 옅은 자국으로 잠시 남았다가 스러짐
    if (hpR >= this.hpGhost) {
      this.hpGhost = hpR;
      this.ghostHold = 0;
    } else if (this.ghostHold < 0.45) {
      this.ghostHold += d;
    } else {
      this.hpGhost = Math.max(hpR, this.hpGhost - d * 0.6);
    }
    setStyle(r.hpFill, 'transform', `scaleX(${q3(hpR)})`);
    setStyle(r.hpGhost, 'transform', `scaleX(${q3(this.hpGhost)})`);
    setText(r.hpNum, `${Math.ceil(Math.max(0, s.hp))} / ${Math.round(s.hpMax)}`);
    setClass(r.hpBar, 'is-low', hpR < 0.3);
    setClass(r.vigLow, 'is-on', hpR > 0 && hpR < 0.3);
    const stR = s.staminaMax > 0 ? Math.max(0, Math.min(1, s.stamina / s.staminaMax)) : 0;
    setStyle(r.stFill, 'transform', `scaleX(${q3(stR)})`);
    setText(r.stNum, `${Math.round(Math.max(0, s.stamina))} / ${Math.round(s.staminaMax)}`);
    setClass(r.stBar, 'is-low', stR < 0.2);

    // ── 복색·의심·지역
    const su = Math.max(0, Math.min(1, s.suspicion));
    setStyle(r.suspFill, 'transform', `scaleX(${q3(su)})`);
    setClass(r.susp, 'is-high', su >= 0.66);
    this.updateDisguise(r, s, su);
    if (s.zoneName !== this.lastZone) {
      const first = this.lastZone === '';
      this.lastZone = s.zoneName;
      setText(r.zone, s.zoneName);
      if (!first) r.zone.animate([{ opacity: 0, transform: 'translateX(-0.6rem)' }, { opacity: 1, transform: 'none' }], { duration: 450, easing: 'ease-out' });
    }
    this.updateTurfHere(r, s.turfHere ?? null);
    this.updateRegion(r, s);
    setClass(r.tagHidden, 'is-on', s.hidden);
    setClass(r.tagCrouch, 'is-on', s.crouching && !s.hidden);

    // ── 시진
    const ch = s.sijinHanja ? s.sijinHanja.charAt(0) : '';
    setText(r.dialCh, ch);
    const si = SIJIN.indexOf(ch);
    for (let i = 0; i < 12; i++) setClass(r.dialTicks[i], 'is-cur', i === si);
    const sp = Math.max(0, Math.min(1, s.sijinProgress));
    setStyle(r.dialArc, 'stroke-dashoffset', (DIAL_C * (1 - sp)).toFixed(1));
    setText(r.sijinHanja, s.sijinHanja);
    setText(r.sijinLabel, s.sijinLabel);
    setText(r.gak, `${s.sijinName} ${s.gakLabel}`.trim());
    setText(r.clock, s.clock);
    setText(r.date, s.dateLabel);
    const [wc, wt] = WEATHER_LABEL[s.weather] ?? WEATHER_LABEL.clear;
    setText(r.weatherCh, wc);
    setText(r.weatherTx, wt);
    setText(r.curfew, s.curfew.text || (s.curfew.active ? '인정 통금' : '통행 가능'));
    setClass(r.curfew, 'is-active', s.curfew.active);
    const mk = s.market ?? null;
    setClass(r.market, 'is-on', !!mk);
    if (mk) {
      setText(r.marketText, mk.text || `장날 · ${mk.name} ${mk.open ? '열림' : '파함'}`);
      setClass(r.market, 'is-closed', !mk.open);
      r.market.title = mk.name;
    }

    this.updateSeason(r, s);
    this.updateEvent(r, s);

    // ── 수배
    const w = s.wanted;
    const lvl = Math.max(0, Math.min(5, Math.round(w.level)));
    for (let i = 0; i < 5; i++) setClass(r.paes[i], 'is-on', i < lvl);
    setClass(r.wanted, 'is-searching', lvl > 0 && w.state === 'searching');
    setClass(r.wanted, 'is-pursuit', lvl > 0 && w.state === 'pursuit');
    setText(r.wantedLabel, lvl > 0 ? w.label : '');
    const reg = (s.region as HudRegion | undefined) ?? null;
    const org = lvl > 0 && reg?.lawOrg ? `출동: ${reg.lawOrg}` : '';
    setText(r.wantedOrg, org);
    setClass(r.wantedOrg, 'is-on', !!org);
    const searching = lvl > 0 && w.state === 'searching';
    setClass(r.search, 'is-on', searching);
    if (searching) setStyle(r.searchFill, 'transform', `scaleX(${q3(1 - Math.max(0, Math.min(1, w.searchProgress)))})`);
    if (lvl !== this.lastWanted) {
      if (this.lastWanted >= 0 && lvl > this.lastWanted) {
        r.wanted.animate([{ transform: 'scale(1.25)', filter: 'brightness(1.4)' }, { transform: 'none', filter: 'none' }], { duration: 500, easing: 'ease-out' });
      }
      this.lastWanted = lvl;
    }

    // ── 돈
    if (s.money !== this.lastMoney) {
      const prev = this.lastMoney;
      this.lastMoney = s.money;
      this.renderMoney(r.money, s.money);
      if (prev >= 0) {
        const up = s.money > prev;
        r.money.animate(
          [{ color: up ? '#2f6b3a' : '#b83227', transform: 'translateY(-0.15rem)' }, { color: '#1f1c18', transform: 'none' }],
          { duration: 700, easing: 'ease-out' },
        );
      }
    }

    // ── 탈것·옥사
    this.updateVehicle(r, s);
    this.updateJail(r, s);

    // ── 병기
    this.renderSlots(r, s.slots, s.activeSlot);
    setText(r.weaponName, s.weaponName);
    setText(r.weaponHanja, '');
    setText(r.weaponAmmo, s.ammoText ?? '');
    const reloading = s.reloading !== null && s.reloading !== undefined;
    setClass(r.reload, 'is-on', reloading);
    if (reloading) setStyle(r.reloadFill, 'transform', `scaleX(${q3(Math.max(0, Math.min(1, s.reloading ?? 0)))})`);

    // ── 상호작용
    const p = s.prompt;
    const psig = p ? `${p.key}\u0001${p.text}\u0001${p.detail ?? ''}\u0001${p.disabled ? 1 : 0}` : '';
    if (psig !== this.promptSig) {
      this.promptSig = psig;
      setClass(r.prompt, 'is-on', !!p);
      if (p) {
        setText(r.promptKey, p.key);
        setText(r.promptText, p.text);
        setText(r.promptDetail, p.detail ?? '');
        setClass(r.prompt, 'is-disabled', !!p.disabled);
      }
    }

    // ── 조준
    const cr = s.crosshair;
    setClass(r.cross, 'is-on', cr.visible && !this.wheel.isOpen && !s.jail);
    if (cr.visible) {
      const spreadPx = cr.spread <= 1.5 ? 4 + cr.spread * 40 : cr.spread;
      setStyle(r.cross, '--s', `${Math.round(Math.max(2, Math.min(90, spreadPx)))}px`);
      const chg = Math.max(0, Math.min(1, cr.charge));
      setStyle(r.ringSvg, 'opacity', chg > 0.001 ? '1' : '0');
      if (chg > 0.001) {
        setStyle(r.ring, 'stroke-dashoffset', (RING_C * (1 - chg)).toFixed(1));
        setClass(r.ring, 'is-full', chg >= 0.999);
      }
    }
    setStyle(r.hit, 'opacity', s.hitMarker > 0 ? q3(Math.min(1, s.hitMarker * 5)) : '0');

    // 피격 방향
    if (s.damageDir !== null && s.damageDir !== undefined) {
      this.dmgAlpha = 1;
      this.dmgDir = s.damageDir;
    } else if (this.dmgAlpha > 0) {
      this.dmgAlpha = Math.max(0, this.dmgAlpha - d * 1.8);
    }
    setStyle(r.dmg, 'opacity', this.dmgAlpha > 0 ? q3(this.dmgAlpha) : '0');
    if (this.dmgAlpha > 0) setStyle(r.dmg, 'transform', `rotate(${this.dmgDir.toFixed(3)}rad)`);

    // 붉은 테두리
    if (this.dmgPulse > 0) this.dmgPulse = Math.max(0, this.dmgPulse - d * 1.4);
    setStyle(r.vig, 'opacity', q3(Math.min(1, this.dmgPulse)));

    // ── 락온
    const lk = s.lockOn;
    setClass(r.lock, 'is-on', !!lk);
    if (lk) {
      setStyle(r.lock, 'transform', `translate(${Math.round(lk.x)}px, ${Math.round(lk.y)}px)`);
      setText(r.lockName, lk.name);
      setStyle(r.lockHp, 'transform', `scaleX(${q3(Math.max(0, Math.min(1, lk.hp01)))})`);
    }

    // ── 포박
    const sg = s.struggle;
    setClass(r.struggle, 'is-on', !!sg);
    if (sg) {
      setText(r.struggleLabel, sg.label || '포박에서 벗어나기 — 연타');
      setStyle(r.struggleFill, 'transform', `scaleX(${q3(Math.max(0, Math.min(1, sg.progress)))})`);
    }

    // ── 시스템 표기 (초당 4번)
    this.sysTimer -= d;
    if (this.sysTimer <= 0) {
      this.sysTimer = 0.25;
      const tsv = s.timeScale;
      const tsText = Math.abs(tsv - Math.round(tsv)) < 0.01 ? `${Math.round(tsv)}` : tsv.toFixed(2);
      setText(r.sys, `×${tsText} · ${Math.round(s.fps)} fps`);
    }

    // ── 지도
    if (this.minimap) {
      this.minimap.drawMini(s, d);
      if (this.minimap.isFullOpen) this.minimap.drawFull(s);
      // 미니맵 낙관: 한양 / 지방이면 도 이름 두 글자
      const seal = this.minimap.isRegional(s) && reg ? Array.from(reg.provinceHanja || reg.province).slice(0, 2).join('') : '한양';
      if (seal !== this.lastMmSeal) {
        this.lastMmSeal = seal;
        setText(r.mmSeal, seal);
        setClass(r.mm, 'is-regional', seal !== '한양');
      }
    }

    // ── M4: 여정 화면
    const jr = s.journey ?? null;
    this.screens?.setJourney(jr);
    if (!jr && this.pendingCard) {
      const pc = this.pendingCard;
      this.pendingCard = null;
      this.showRegionCard(r, pc);
    }
    this.debug.update(d);
  }

  private updateDisguise(r: Refs, s: HudSnapshot, su: number): void {
    const d = s.disguise ?? null;
    setClass(r.tl, 'is-disguised', !!d);
    setClass(r.tl, 'is-blown', !!d && d.blown);
    if (!d) {
      setText(r.identTag, '복색');
      setText(r.identName, s.identity);
      this.lastBlown = false;
      return;
    }
    setText(r.identTag, '변장');
    setText(r.identSeal, d.hanja);
    setText(r.identName, d.blown ? `${d.name} · 탄로` : d.name);
    setText(r.disgLabel, d.blown ? '탄로' : '의심');
    setStyle(r.disgFill, 'transform', `scaleX(${q3(d.blown ? 1 : su)})`);
    setText(r.disgPct, d.blown ? '!' : `${Math.round(su * 100)}`);
    setClass(r.disg, 'is-mid', !d.blown && su >= 0.33 && su < 0.66);
    setClass(r.disg, 'is-high', !d.blown && su >= 0.66);
    setText(r.disgWarn, d.warning ?? '');
    setClass(r.disgWarn, 'is-on', !!d.warning);
    if (d.blown && !this.lastBlown) {
      r.tl.animate([{ transform: 'translateX(-0.3rem)' }, { transform: 'translateX(0.3rem)' }, { transform: 'translateX(-0.2rem)' }, { transform: 'none' }], { duration: 360, easing: 'ease-out' });
    }
    this.lastBlown = d.blown;
  }

  // ─────────────────────────── M3: 계절 · 구역 · 사건 ───────────────────────────

  private updateSeason(r: Refs, s: HudSnapshot): void {
    const se = s.season;
    if (!se) {
      setClass(r.season, 'is-on', false);
      return;
    }
    setClass(r.season, 'is-on', true);
    if (se.id !== this.lastSeason) {
      for (const id of SEASON_ALL) setClass(r.season, `is-${id}`, id === se.id);
      if (this.lastSeason !== '') r.season.animate([{ opacity: 0, transform: 'translateY(-0.3rem)' }, { opacity: 1, transform: 'none' }], { duration: 600, easing: 'ease-out' });
      this.lastSeason = se.id;
    }
    setText(r.seasonHanja, se.hanja);
    setText(r.seasonName, se.name);
    setText(r.seasonText, se.text);
    setClass(r.seasonText, 'is-on', !!se.text);
  }

  private updateTurfHere(r: Refs, th: HudTurfHere | null): void {
    setClass(r.turf, 'is-on', !!th);
    if (th) {
      const cls = standingClass(th);
      for (const c of STANDING_ALL) setClass(r.turf, c, c === cls);
      setStyle(r.turf, '--turf', th.color);
      setText(r.turfOwner, cls === 'is-mine' ? th.name : th.ownerName);
      setText(r.turfSt, th.standing);
      const rep = Math.round(th.rep);
      const tip = `${th.name} · ${th.ownerName} · 평판 ${rep > 0 ? '+' : ''}${rep}`;
      if (r.turf.title !== tip) r.turf.title = tip;
    }
    const key = th ? `${th.name}\u0001${th.ownerName}` : '';
    if (key === this.lastTurfKey) return;
    const first = this.lastTurfKey === null;
    this.lastTurfKey = key;
    if (!th || first) return;
    const now = performance.now();
    if (key === this.lastToastKey && now - this.lastToastAt < TURF_TOAST_COOLDOWN) return;
    this.lastToastKey = key;
    this.lastToastAt = now;
    this.showTurfToast(r, th);
  }

  private showTurfToast(r: Refs, th: HudTurfHere): void {
    const el = r.turfToast;
    const cls = standingClass(th);
    const mine = cls === 'is-mine';
    setText(r.turfToastSub, th.name);
    setText(r.turfToastMain, mine ? '내 구역' : `${th.ownerName}의 구역`);
    setText(r.turfToastSt, mine ? '깃발이 우리 것이다' : th.standing);
    for (const c of STANDING_ALL) setClass(r.turfToastSt, c, c === cls);
    setStyle(el, '--turf', th.color);
    setClass(el, 'is-hostile', th.hostile && !mine);
    setClass(el, 'is-mine', mine);
    // 애니메이션 처음부터 다시
    el.classList.remove('is-show');
    void el.offsetWidth;
    el.classList.add('is-show');
    window.clearTimeout(this.turfToastTimer);
    this.turfToastTimer = window.setTimeout(() => el.classList.remove('is-show'), 3400);
  }

  private updateEvent(r: Refs, s: HudSnapshot): void {
    const ev = s.event ?? null;
    setClass(r.event, 'is-on', !!ev);
    if (!ev) {
      // 내용은 남겨 두고 사라지는 애니메이션만
      this.lastEventId = '';
      return;
    }
    setText(r.eventSeal, ev.hanja);
    setText(r.eventTitle, ev.title);
    setText(r.eventText, ev.text);
    setClass(r.event, 'is-danger', ev.tone === 'danger');
    const hasTimer = ev.timer01 !== null && ev.timer01 !== undefined;
    setClass(r.eventTimer, 'is-on', hasTimer);
    if (hasTimer) {
      const t = Math.max(0, Math.min(1, ev.timer01 ?? 0));
      setStyle(r.eventTimerFill, 'transform', `scaleX(${q3(t)})`);
      setClass(r.eventTimer, 'is-low', t < 0.25);
    }
    if (ev.id !== this.lastEventId) {
      if (this.lastEventId !== '') r.event.animate([{ filter: 'brightness(1.5)', transform: 'translateX(-0.4rem)' }, { filter: 'none', transform: 'none' }], { duration: 450, easing: 'ease-out' });
      this.lastEventId = ev.id;
    }
  }

  // ─────────────────────────── M4: 고장 ───────────────────────────

  private updateRegion(r: Refs, s: HudSnapshot): void {
    const reg = (s.region as HudRegion | undefined) ?? null;
    setClass(r.region, 'is-on', !!reg);
    if (!reg) return;
    const sig = `${reg.provinceHanja}\u0001${reg.province}\u0001${reg.place}\u0001${reg.placeHanja ?? ''}`;
    if (sig !== this.lastRegionSig) {
      this.lastRegionSig = sig;
      setText(r.regionProvHj, '');
      setText(r.regionProv, reg.province);
      setText(r.regionPlace, reg.place);
      r.region.title = `${reg.province} · ${reg.place}`;
    }
    const key = `${reg.provinceId}\u0001${reg.place}`;
    if (key === this.lastRegionKey) return;
    const first = this.lastRegionKey === null;
    this.lastRegionKey = key;
    if (first) return;
    const now = performance.now();
    const at = this.regionCardAt.get(key);
    if (at !== undefined && now - at < REGION_CARD_COOLDOWN) return;
    this.regionCardAt.set(key, now);
    // 여정 화면이 덮고 있으면 끝난 뒤에 띄움
    if (s.journey) this.pendingCard = { ...reg };
    else this.showRegionCard(r, reg);
  }

  private showRegionCard(r: Refs, reg: HudRegion): void {
    const el = r.rcard;
    const hub = !!reg.hubId;
    setText(r.rcardProv, reg.province);
    setText(r.rcardMain, reg.place);
    setText(r.rcardHanja, '');
    setClass(r.rcardHanja, 'is-on', false);
    setText(r.rcardRule, reg.rule ?? '');
    setClass(r.rcardRule, 'is-on', !!reg.rule);
    const sealText = Array.from(reg.placeHanja || reg.provinceHanja || '').slice(0, hub ? 4 : 2).join('');
    setText(r.rcardSeal, sealText);
    setClass(r.rcardSeal, 'is-long', Array.from(sealText).length > 2);
    setClass(el, 'is-hub', hub);
    el.classList.remove('is-show');
    void el.offsetWidth;
    el.classList.add('is-show');
    setClass(r.hud, 'has-rcard', true);
    window.clearTimeout(this.regionCardTimer);
    this.regionCardTimer = window.setTimeout(() => {
      el.classList.remove('is-show');
      setClass(r.hud, 'has-rcard', false);
    }, REGION_CARD_MS);
  }

  setNationalMap(data: NationalMapData): void {
    this.nationalData = data;
    this.minimap?.setNational(data);
  }

  setTurfs(turfs: HudTurf[]): void {
    this.turfs = turfs.slice();
    this.minimap?.setTurfs(this.turfs);
  }

  private updateVehicle(r: Refs, s: HudSnapshot): void {
    const v = s.vehicle ?? null;
    setClass(r.veh, 'is-on', !!v);
    setClass(r.bc, 'is-riding', !!v);
    if (!v) return;
    setText(r.vehSeal, v.hanja);
    setText(r.vehName, v.name);
    const max = v.maxSpeed > 0 ? v.maxSpeed : 1;
    const sr = Math.max(0, Math.min(1, Math.abs(v.speed) / max));
    setText(r.vehPace, (v.speed < -0.05 ? '뒤로 · ' : '') + paceWord(v.kind, sr));
    setStyle(r.vehSpeedFill, 'transform', `scaleX(${q3(sr)})`);
    setText(r.vehSpeedNum, `${Math.abs(v.speed).toFixed(1)} m/s`);
    setClass(r.veh, 'is-fast', sr >= 0.85);
    const st = v.stamina01;
    const hasSt = st !== null && st !== undefined;
    setClass(r.vehStRow, 'is-on', hasSt);
    if (hasSt) {
      const sv = Math.max(0, Math.min(1, st));
      setText(r.vehStLabel, v.kind === 'boat' ? '노 힘' : v.kind === 'gama' ? '가마꾼' : '기력');
      setStyle(r.vehStFill, 'transform', `scaleX(${q3(sv)})`);
      setText(r.vehStNum, `${Math.round(sv * 100)}`);
      setClass(r.vehStRow, 'is-low', sv < 0.2);
    }
    setText(r.vehCargo, v.cargo ?? '');
    setClass(r.vehCargo, 'is-on', !!v.cargo);
    setText(r.vehHelp, v.help);
  }

  private updateJail(r: Refs, s: HudSnapshot): void {
    const j = s.jail ?? null;
    setClass(r.jail, 'is-on', !!j);
    setClass(r.hud, 'is-jailed', !!j);
    if (!j) {
      this.lastJailGuard = '';
      return;
    }
    const hrs = Math.max(0, j.hoursLeft);
    setText(r.jailTerm, hrs <= 0.05 ? '곧 풀려난다' : `형기 ${sijinText(hrs)} 남음`);
    setText(r.jailHours, hrs <= 0.05 ? '' : `약 ${Math.max(1, Math.ceil(hrs))}시간`);
    setText(r.jailGuardText, GUARD_TEXT[j.guard] ?? '');
    for (const g of ['away', 'watching', 'coming', 'at_door'] as const) setClass(r.jailGuard, `is-${g}`, j.guard === g);
    if (j.guard !== this.lastJailGuard) {
      if (this.lastJailGuard !== '' && (j.guard === 'watching' || j.guard === 'at_door')) {
        r.jailGuard.animate([{ transform: 'scale(1.08)', filter: 'brightness(1.4)' }, { transform: 'none', filter: 'none' }], { duration: 420, easing: 'ease-out' });
      }
      this.lastJailGuard = j.guard;
    }
    const bp = Math.max(0, Math.min(1, j.barProgress));
    setStyle(r.jailFill, 'transform', `scaleX(${q3(bp)})`);
    setText(r.jailPct, `${Math.round(bp * 100)}%`);
    setText(r.jailHelp, j.help);
  }

  private renderMoney(el: HTMLElement, pun: number): void {
    const p = Math.max(0, Math.floor(pun));
    const ny = Math.floor(p / 100);
    const jeon = Math.floor((p % 100) / 10);
    const pp = p % 10;
    el.replaceChildren();
    h('span', 'jp-money__coin', undefined, el);
    const add = (n: number, u: string): void => {
      h('span', 'jp-money__n', String(n), el);
      h('span', 'jp-money__u', u, el);
    };
    if (ny) add(ny, '냥');
    if (jeon) add(jeon, '전');
    if (pp || (!ny && !jeon)) add(pp, '푼');
    el.title = formatMoney(p);
  }

  private renderSlots(r: Refs, slots: HudWeaponSlot[], active: number): void {
    let sig = `${active}`;
    for (const s of slots) sig += `|${s.slot}:${s.id ?? ''}:${s.name}:${s.hanja ?? ''}:${s.ammo ?? ''}:${s.owned ? 1 : 0}`;
    if (sig === this.slotSig) return;
    this.slotSig = sig;
    for (let i = 1; i <= 6; i++) {
      const ref = r.slots[i - 1];
      const s = slots.find((x) => x.slot === i);
      const owned = !!s && s.owned && !!s.id;
      setText(ref.hanja, owned && s ? s.hanja ?? '' : '');
      setText(ref.name, owned && s ? s.name : '—');
      setText(ref.ammo, owned && s && s.ammo !== undefined ? String(s.ammo) : '');
      setClass(ref.root, 'is-empty', !owned);
      setClass(ref.root, 'is-active', i === active);
    }
  }

  // ─────────────────────────── 말풍선 ───────────────────────────

  setBarks(barks: HudBark[]): void {
    const r = this.r;
    if (!r) return;
    const seen = new Set<number>();
    for (const b of barks) {
      seen.add(b.id);
      let be = this.barks.get(b.id);
      if (!be) {
        be = { el: h('div', 'jp-bark', undefined, r.barks) };
        this.barks.set(b.id, be);
      }
      setText(be.el, b.text);
      setClass(be.el, 'is-law', b.kind === 'law');
      setClass(be.el, 'is-shout', b.kind === 'shout');
      setStyle(be.el, 'transform', `translate(${Math.round(b.x)}px, ${Math.round(b.y)}px) translate(-50%, -100%)`);
      setStyle(be.el, 'opacity', q3(Math.max(0, Math.min(1, b.alpha))));
    }
    for (const [id, be] of this.barks) {
      if (!seen.has(id)) {
        be.el.remove();
        this.barks.delete(id);
      }
    }
  }

  // ─────────────────────────── 알림·안내 ───────────────────────────

  notify(text: string, kind: NoteKind = 'info', duration = 3.5): void {
    this.ensureBase();
    const r = this.r;
    if (!r) return;
    const n = h('div', `jp-note jp-paper jp-note--${kind}`);
    if (kind === 'seal') {
      h('span', 'jp-seal', '인', n);
      h('span', undefined, text, n);
    } else {
      n.textContent = text;
    }
    r.notes.appendChild(n);
    while (r.notes.children.length > MAX_NOTES) r.notes.firstElementChild?.remove();
    window.setTimeout(() => {
      n.classList.add('is-out');
      window.setTimeout(() => n.remove(), 450);
    }, toMs(duration));
  }

  /** 미니맵을 눌렀을 때 (큰 지도 열기) */
  onMinimapClick: (() => void) | null = null;
  /** 설정에서 끄면 안내문을 띄우지 않음 */
  hintsEnabled = true;

  hint(text: string, duration = 3): void {
    this.ensureBase();
    const r = this.r;
    if (!r) return;
    if (!this.hintsEnabled && text.length > 0) return;
    window.clearTimeout(this.hintTimer);
    setText(r.hint, text);
    setClass(r.hint, 'is-on', text.length > 0);
    if (text.length > 0 && duration > 0) {
      this.hintTimer = window.setTimeout(() => setClass(r.hint, 'is-on', false), toMs(duration));
    }
  }

  // ─────────────────────────── 화면 ───────────────────────────

  setLoading(progress: number | null, text?: string): void {
    this.ensureBase();
    this.screens?.setLoading(progress, text);
  }

  showTitle(opts: TitleOptions): void {
    this.ensureBase();
    this.screens?.showTitle(opts);
  }

  hideTitle(): void {
    this.screens?.hideTitle();
  }

  showPause(open: boolean, handlers?: PauseHandlers): void {
    this.ensureBase();
    this.screens?.showPause(open, handlers);
  }

  setAutoTravel(text: string | null, sub?: string): void {
    this.ensureBase();
    this.screens?.setAutoTravel(text, sub);
  }

  setMenuButton(visible: boolean, onClick?: () => void): void {
    this.ensureBase();
    this.screens?.setMenuButton(visible, onClick);
  }

  showBigMessage(title: string, hanja: string, sub: string, duration: number): void {
    this.ensureBase();
    this.screens?.showBigMessage(title, hanja, sub, duration);
  }

  setFade(alpha: number): void {
    this.ensureBase();
    if (this.fadeEl) setStyle(this.fadeEl, 'opacity', q3(Math.max(0, Math.min(1, alpha))));
  }

  pulseDamage(amount: number): void {
    this.dmgPulse = Math.min(1, Math.max(this.dmgPulse, amount));
  }

  // ─────────────────────────── 대화 상자 ───────────────────────────

  openModal(def: ModalDef): Promise<string | null> {
    this.ensureBase();
    return this.modal.open(def);
  }

  /** 대화 상자 또는 M2 창(상점·뇌물·미니게임·도박)이 열려 있음 — 게임 입력을 막는 데 씀 */
  get modalOpen(): boolean {
    return this.modal.isOpen || this.minigameOpen;
  }

  // ─────────────────────────── M2: 상점·뇌물·미니게임·도박 ───────────────────────────

  private m2Windows(): (ShopWindow | BribeWindow | TimingGame | GambleWindow)[] {
    return [this.shopWin, this.bribeWin, this.timingWin, this.gambleWin];
  }

  /** 한 번에 한 창만: 새 창을 열기 전에 열린 창을 조용히 닫음 */
  private closeM2(): void {
    for (const w of this.m2Windows()) w.forceClose();
  }

  get minigameOpen(): boolean {
    return this.m2Windows().some((w) => w.isOpen);
  }

  openShop(def: ShopDef, handlers: ShopHandlers): Promise<void> {
    this.ensureBase();
    this.closeM2();
    return this.shopWin.open(def, handlers);
  }

  openBribe(def: BribeDef): Promise<BribeResult> {
    this.ensureBase();
    this.closeM2();
    return this.bribeWin.open(def);
  }

  openTimingGame(def: TimingGameDef): Promise<MinigameResult> {
    this.ensureBase();
    this.closeM2();
    return this.timingWin.open(def);
  }

  openGamble(def: GambleDef, handlers: GambleHandlers): Promise<void> {
    this.ensureBase();
    this.closeM2();
    return this.gambleWin.open(def, handlers);
  }

  interruptMinigame(): void {
    for (const w of this.m2Windows()) if (w.isOpen) w.interrupt();
  }

  // ─────────────────────────── 고지도 ───────────────────────────

  toggleMap(open?: boolean): boolean {
    const mm = this.minimap;
    if (!mm) return false;
    if (open === undefined) {
      // 방금 UI 가 같은 키로 처리했다면 게임 쪽의 두 번째 토글은 무시
      if (this.mapChangeSrc === 'key' && performance.now() - this.mapChangedAt < DEDUPE_MS) return mm.isFullOpen;
      open = !mm.isFullOpen;
    }
    this.setMap(open, 'api');
    return mm.isFullOpen;
  }

  get mapOpen(): boolean {
    return this.minimap?.isFullOpen ?? false;
  }

  private setMap(open: boolean, src: 'key' | 'api'): void {
    const mm = this.minimap;
    if (!mm || mm.isFullOpen === open) return;
    mm.setFullOpen(open);
    this.mapChangedAt = performance.now();
    this.mapChangeSrc = src;
    if (open && document.pointerLockElement) document.exitPointerLock();
  }

  // ─────────────────────────── 소지품 ───────────────────────────

  toggleStatus(open: boolean, info?: StatusInfo): void {
    this.ensureBase();
    const r = this.r;
    if (!r) return;
    if (open && info) this.buildStatus(r.statusBody, info);
    if (open === this.statusOn) return;
    this.statusOn = open;
    r.status.classList.toggle('is-open', open);
    if (open && document.pointerLockElement) document.exitPointerLock();
  }

  get statusOpen(): boolean {
    return this.statusOn;
  }

  private buildStatus(body: HTMLElement, info: StatusInfo): void {
    body.replaceChildren();
    const grid = h('div', 'jp-status__grid', undefined, body);
    const left = h('div', undefined, undefined, grid);
    const right = h('div', undefined, undefined, grid);
    const section = (parent: HTMLElement, title: string, hanja: string): HTMLDivElement => {
      const s = h('div', 'jp-status__sec', undefined, parent);
      const h3 = h('h3', undefined, title, s);
      if (hanja !== title) h('small', undefined, hanja, h3);
      s.style.marginBottom = '1rem';
      return s;
    };

    const sw = section(left, '병기', '병기');
    const tw = h('table', 'jp-table', undefined, sw);
    for (let i = 1; i <= 6; i++) {
      const s = info.slots.find((x) => x.slot === i);
      const owned = !!s && s.owned && !!s.id;
      const tr = h('tr', owned ? undefined : 'is-empty', undefined, tw);
      h('td', undefined, `${i}`, tr).style.width = '1.6rem';
      const td = h('td', undefined, undefined, tr);
      if (owned && s) {
        
        td.appendChild(document.createTextNode(s.name));
      } else {
        td.textContent = '비어 있음';
      }
      h('td', 'is-num', owned && s && s.ammo !== undefined ? `${s.ammo}발` : '', tr);
    }

    const sa = section(left, '탄약', '탄약');
    const ta = h('table', 'jp-table', undefined, sa);
    const ammoRows: [string, string, number, string][] = [
      ['석', '돌멩이', info.stones, '개'],
      ['시', '화살', info.arrows, '대'],
      ['환', '연환(총알)', info.bullets, '발'],
    ];
    for (const [hj, name, n, unit] of ammoRows) {
      const tr = h('tr', n > 0 ? undefined : 'is-empty', undefined, ta);
      const td = h('td', undefined, undefined, tr);
      h('span', 'jp-hj', hj, td);
      td.appendChild(document.createTextNode(name));
      h('td', 'is-num', `${n}${unit}`, tr);
    }

    const so = section(left, '복색', '복색');
    const outfits = info.outfits ?? [];
    if (outfits.length === 0) {
      h('div', 'jp-status__empty', '갈아입을 옷이 없소. 평복뿐이오.', so);
    } else {
      const to = h('table', 'jp-table', undefined, so);
      const anyWorn = outfits.some((o) => o.worn);
      const plain = h('tr', anyWorn ? 'is-empty' : 'is-worn', undefined, to);
      const ptd = h('td', undefined, undefined, plain);
      h('span', 'jp-hj', '평', ptd);
      ptd.appendChild(document.createTextNode('평복'));
      const pst = h('td', 'is-num', undefined, plain);
      if (!anyWorn) h('span', 'jp-tagw', '착용 중', pst);
      for (const o of outfits) {
        const tr = h('tr', o.worn ? 'is-worn' : undefined, undefined, to);
        const td = h('td', undefined, undefined, tr);
        
        td.appendChild(document.createTextNode(o.name));
        const st = h('td', 'is-num', undefined, tr);
        if (o.worn) h('span', 'jp-tagw', '착용 중', st);
      }
    }

    const sm = section(right, '전대', '전대');
    h('div', 'jp-status__money', formatMoney(info.money), sm);
    // M4: 송상 객주에 맡긴 어음
    const eo = Math.max(0, info.eoeum ?? 0);
    const er = h('div', `jp-status__eoeum${eo > 0 ? '' : ' is-empty'}`, undefined, sm);
    h('span', 'jp-seal jp-status__eoeum-seal', '어음', er);
    const et = h('div', 'jp-status__eoeum-tx', undefined, er);
    h('div', 'jp-status__eoeum-l', '송상 어음 (객주에 맡긴 돈)', et);
    h('div', 'jp-status__eoeum-v', eo > 0 ? formatMoney(eo) : '맡긴 돈이 없소', et);

    const si = section(right, '소지품', '잡물');
    const items = (info.items ?? []).filter((it) => it.count > 0);
    if (items.length === 0) {
      h('div', 'jp-status__empty', '봇짐이 비었소.', si);
    } else {
      const ti = h('table', 'jp-table', undefined, si);
      for (const it of items) {
        const tr = h('tr', it.contraband ? 'is-contra' : undefined, undefined, ti);
        const td = h('td', undefined, undefined, tr);
        const nm = h('div', 'jp-item__name', it.name, td);
        if (it.contraband) h('span', 'jp-tagc', '장물', nm);
        if (it.detail) {
          h('div', 'jp-item__detail', it.detail, td);
          tr.title = it.detail;
        }
        h('td', 'is-num', `${it.count}`, tr);
      }
    }

    const sc = section(right, '죄목', '죄목');
    if (info.crimes.length === 0) {
      h('div', 'jp-status__empty', '아직 깨끗한 몸이오.', sc);
    } else {
      const tc = h('table', 'jp-table', undefined, sc);
      for (const c of info.crimes) {
        const tr = h('tr', undefined, undefined, tc);
        h('td', undefined, c.label, tr);
        h('td', 'is-num', `${c.count}건`, tr);
      }
    }

    this.buildFactions(body, info);
    this.buildVisited(body, info);

    const ss = section(right, '행적', '행적');
    if (info.stats.length === 0) {
      h('div', 'jp-status__empty', '기록된 행적이 없소.', ss);
    } else {
      const tsb = h('table', 'jp-table', undefined, ss);
      for (const st of info.stats) {
        const tr = h('tr', undefined, undefined, tsb);
        h('td', undefined, st.label, tr);
        h('td', 'is-num', st.value, tr);
      }
    }
  }

  /** M3: 세력 평판과 내 거점 */
  private buildFactions(body: HTMLElement, info: StatusInfo): void {
    const factions = info.factions ?? [];
    const holdings = info.holdings ?? [];
    const sec = h('div', 'jp-status__sec jp-status__wide', undefined, body);
    h('h3', undefined, '세력', sec);
    if (factions.length === 0) {
      h('div', 'jp-status__empty', '아직 얽힌 세력이 없다.', sec);
    } else {
      const list = h('div', 'jp-fac', undefined, sec);
      for (const f of factions) {
        const row = h('div', `jp-fac__row ${standingClass(f)}`, undefined, list);
        row.style.setProperty('--turf', f.color);
        h('i', 'jp-fac__sw', undefined, row);
        const nm = h('div', 'jp-fac__name', undefined, row);
        
        nm.appendChild(document.createTextNode(f.name));
        const bar = h('div', 'jp-fac__bar', undefined, row);
        const rep = Math.max(-100, Math.min(100, Math.round(f.rep)));
        const fill = h('div', `jp-fac__fill ${rep < 0 ? 'is-neg' : 'is-pos'}`, undefined, bar);
        fill.style.width = `${Math.abs(rep) / 2}%`;
        if (rep < 0) fill.style.right = '50%';
        else fill.style.left = '50%';
        for (const tk of [-30, 30]) h('i', 'jp-fac__tick', undefined, bar).style.left = `${50 + tk / 2}%`;
        h('span', `jp-fac__num ${rep < 0 ? 'is-neg' : rep > 0 ? 'is-pos' : ''}`, `${rep > 0 ? '+' : ''}${rep}`, row);
        h('span', 'jp-fac__st', f.standing, row);
        h('span', 'jp-fac__turfs', f.turfs > 0 ? `구역 ${f.turfs}` : '구역 없음', row);
        h('div', 'jp-fac__perk', f.perk || '혜택 없음', row);
      }
    }
    const hs = h('div', 'jp-status__sub', undefined, sec);
    const h4 = h('h4', undefined, '내 거점', hs);
    h('small', undefined, '거점', h4);
    if (holdings.length === 0) {
      h('div', 'jp-status__empty', '아직 차지한 거점이 없다', hs);
      return;
    }
    const th = h('table', 'jp-table jp-hold', undefined, hs);
    let total = 0;
    for (const hd of holdings) {
      total += Math.max(0, hd.tribute);
      const tr = h('tr', undefined, undefined, th);
      const td = h('td', undefined, undefined, tr);
      h('span', 'jp-hold__flag', undefined, td);
      td.appendChild(document.createTextNode(hd.name));
      h('td', 'jp-hold__note', hd.note, tr);
      h('td', 'is-num', `상납 ${formatMoney(hd.tribute)}`, tr);
    }
    if (holdings.length > 1) {
      const tr = h('tr', 'jp-hold__sum', undefined, th);
      h('td', undefined, '합계', tr);
      h('td', undefined, '', tr);
      h('td', 'is-num', formatMoney(total), tr);
    }
  }

  /** M4: 다녀간 팔도 거점 */
  private buildVisited(body: HTMLElement, info: StatusInfo): void {
    const visited = info.visited ?? [];
    const sec = h('div', 'jp-status__sec jp-status__wide', undefined, body);
    sec.style.marginTop = '0.9rem';
    const h3 = h('h3', undefined, '유람', sec);
    h('small', undefined, '유람 · 다녀간 거점', h3);
    if (visited.length === 0) {
      h('div', 'jp-status__empty', '아직 한양 밖을 나서 본 적이 없소.', sec);
      return;
    }
    const list = h('div', 'jp-visit', undefined, sec);
    for (const v of visited) {
      const it = h('div', 'jp-visit__item', undefined, list);
      h('span', 'jp-seal jp-visit__seal', Array.from(v.hanja || v.name).slice(0, 2).join(''), it);
      const tx = h('div', 'jp-visit__tx', undefined, it);
      h('div', 'jp-visit__name', v.name, tx);
      h('div', 'jp-visit__prov', v.province, tx);
      it.title = `${v.name} · ${v.province}`;
    }
  }

  // ─────────────────────────── 개발 패널 ───────────────────────────

  attachDebug(actions: DebugActions): void {
    this.ensureBase();
    this.debug.attach(actions);
  }

  toggleDebug(open?: boolean): boolean {
    this.ensureBase();
    if (open === undefined) {
      if (this.debugChangeSrc === 'key' && performance.now() - this.debugChangedAt < DEDUPE_MS) return this.debug.isOpen;
      open = !this.debug.isOpen;
    }
    this.setDebug(open, 'api');
    return this.debug.isOpen;
  }

  private setDebug(open: boolean, src: 'key' | 'api'): void {
    if (this.debug.isOpen === open) return;
    this.debug.toggle(open);
    this.debugChangedAt = performance.now();
    this.debugChangeSrc = src;
  }

  // ─────────────────────────── 키 입력 (UI 몫) ───────────────────────────

  private onKey = (e: KeyboardEvent): void => {
    const now = performance.now();
    if (e.key === 'F2' || e.code === 'F2') {
      e.preventDefault();
      if (e.repeat) return;
      // 게임이 방금 같은 F2 로 토글했다면 다시 토글하지 않음
      if (!(this.debugChangeSrc === 'api' && now - this.debugChangedAt < DEDUPE_MS)) {
        this.ensureBase();
        this.setDebug(!this.debug.isOpen, 'key');
      }
      e.stopImmediatePropagation();
      return;
    }
    if (this.modal.isOpen || this.minigameOpen) return;
    if (this.minimap?.isFullOpen) {
      // M4: 지도가 열려 있으면 Tab 으로 도성도 ↔ 팔도 전도
      if (e.code === 'Tab' || e.key === 'Tab') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) this.minimap.toggleMode();
        return;
      }
      if (e.code === 'Escape' || e.key === 'Escape' || e.code === 'KeyM') {
        e.preventDefault();
        if (this.mapChangeSrc === 'api' && now - this.mapChangedAt < DEDUPE_MS) return;
        e.stopImmediatePropagation();
        if (!e.repeat) this.setMap(false, 'key');
      }
      return;
    }
    if (this.statusOn && (e.code === 'Escape' || e.key === 'Escape')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.toggleStatus(false);
    }
  };
}
