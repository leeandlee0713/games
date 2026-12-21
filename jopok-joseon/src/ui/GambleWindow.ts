import { formatMoney } from '../core/MathUtil';
import type { GambleDef, GambleHandlers } from './HudTypes';
import { M2Window, button, clamp, digitOf, make, niceStep } from './M2Window';

/**
 * 도박판 창: 투전(가보잡기)과 윷놀이 내기.
 * - 판돈은 minBet..min(maxBet, 가진 돈). 판이 끝날 때마다 handlers.onRound(delta) → 새 소지금으로 갱신.
 * - '일어선다'(Esc) 로 닫힘. 판 도중에 일어서면 판돈을 잃음(onRound(-판돈)).
 * - 투전 '밑장 빼기': 판마다 한 번. 반은 좋은 패, 반은 들켜서 onCheatCaught → 판돈 잃고 창이 닫힘.
 * - interrupt(): '들켰다!' 0.6초 뒤 닫힘 (진행 중인 판은 무효, 돈 변화 없음).
 * 키: 1·2·3 = 아래 행동 단추 순서, ←/→ = 판돈 조절, Esc = 일어서기.
 */

const UI_MS = { deal: 170, flip: 260, toss: 700, step: 130, ai: 850, caught: 1200, interrupt: 600 };

interface GambleCtx {
  readonly def: GambleDef;
  readonly bet: number;
  /** 판을 시작할 수 있나 (돈이 판돈 하한 이상) */
  canBet(): boolean;
  /** 판돈을 잠그고 판을 시작 (불가하면 false) */
  beginRound(): boolean;
  /** 판 끝: delta 만큼 정산 */
  settle(delta: number, text: string): void;
  say(text: string): void;
  later(fn: () => void, ms: number): void;
  /** 속임수가 들킴: 판돈 잃고 닫힘 */
  cheatCaught(): void;
  /** 행동 단추 갱신 알림 (숫자 키 연결) */
  setActions(btns: HTMLButtonElement[]): void;
}

interface GambleMode {
  /** 판이 없을 때 (처음·정산 뒤) */
  idle(): void;
}

/** 마지막 글자에 받침이 있나 */
function hasBatchim(w: string): boolean {
  const c = w.charCodeAt(w.length - 1);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
}
/** '6땡으로' / '가보로' */
function euro(w: string): string {
  return w + (hasBatchim(w) && !w.endsWith('ㄹ') ? '으로' : '로');
}
/** '6땡이' / '가보' (서술격 어간) */
function ida(w: string): string {
  return hasBatchim(w) ? `${w}이` : w;
}

function pick<T>(a: readonly T[]): T {
  return a[Math.floor(Math.random() * a.length)];
}

// ───────────────────────────── 투전 ─────────────────────────────

const NUM_HJ = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구', '십'];
const SUITS = [
  { ch: '인', name: '사람' },
  { ch: '어', name: '물고기' },
  { ch: '조', name: '새' },
  { ch: '치', name: '꿩' },
];

interface Card {
  n: number;
  suit: number;
}
interface HandScore {
  rank: number;
  label: string;
  /** 고른 두 장 (3장일 때) */
  best: [number, number];
}

function newDeck(): Card[] {
  const d: Card[] = [];
  for (let s = 0; s < 4; s++) for (let n = 1; n <= 10; n++) d.push({ n, suit: s });
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

function eval2(a: Card, b: Card): { rank: number; label: string } {
  if (a.n === b.n) return { rank: 100 + a.n, label: a.n === 10 ? '장땡' : `${a.n}땡` };
  const s = (a.n + b.n) % 10;
  return { rank: s, label: s === 9 ? '가보' : s === 0 ? '망통' : `${s}끗` };
}

function scoreHand(cards: Card[]): HandScore {
  let best: HandScore = { rank: -1, label: '', best: [0, 1] };
  for (let i = 0; i < cards.length; i++) {
    for (let j = i + 1; j < cards.length; j++) {
      const e = eval2(cards[i], cards[j]);
      if (e.rank > best.rank) best = { rank: e.rank, label: e.label, best: [i, j] };
    }
  }
  return best;
}

class TujeonMode implements GambleMode {
  private deck: Card[] = [];
  private me: Card[] = [];
  private opp: Card[] = [];
  private cheatUsed = false;
  private phase: 'idle' | 'play' | 'done' = 'idle';
  private readonly meRow: HTMLDivElement;
  private readonly oppRow: HTMLDivElement;
  private readonly meLabel: HTMLDivElement;
  private readonly oppLabel: HTMLDivElement;
  private readonly actions: HTMLDivElement;

  constructor(private readonly ctx: GambleCtx, table: HTMLElement, actions: HTMLDivElement) {
    this.actions = actions;
    table.classList.add('jp-tj');
    const oppSide = make('div', 'jp-tj__side', undefined, table);
    const oh = make('div', 'jp-tj__who', undefined, oppSide);
    make('span', undefined, ctx.def.opponent, oh);
    this.oppLabel = make('div', 'jp-tj__score', '', oh);
    this.oppRow = make('div', 'jp-tj__cards', undefined, oppSide);
    make('div', 'jp-tj__mat', '투전', table);
    const meSide = make('div', 'jp-tj__side is-me', undefined, table);
    this.meRow = make('div', 'jp-tj__cards', undefined, meSide);
    const mh = make('div', 'jp-tj__who', undefined, meSide);
    make('span', undefined, '나', mh);
    this.meLabel = make('div', 'jp-tj__score', '', mh);
  }

  idle(): void {
    this.phase = 'idle';
    const can = this.ctx.canBet();
    const deal = button('jp-bigbtn jp-gm__go', '패를 받는다', () => this.start());
    deal.disabled = !can;
    this.actions.replaceChildren(deal);
    this.ctx.setActions([deal]);
    if (this.me.length === 0) {
      this.renderCards(this.oppRow, [], false, []);
      this.renderCards(this.meRow, [], false, []);
      this.meLabel.textContent = '';
      this.oppLabel.textContent = '';
    }
  }

  private start(): void {
    if (this.phase === 'play' || !this.ctx.beginRound()) return;
    this.phase = 'play';
    this.cheatUsed = false;
    this.deck = newDeck();
    this.me = [this.draw(), this.draw()];
    this.opp = [this.draw(), this.draw()];
    // 판돈 승률 보정: |edge| 확률로 상대 패를 다시 돌려 더 좋은(사기꾼, edge<0) / 더 나쁜(edge>0) 쪽을 씀
    const edge = clamp(this.ctx.def.houseEdge, -0.5, 0.5);
    if (Math.random() < Math.abs(edge)) {
      const alt = [this.draw(), this.draw()];
      const a = scoreHand(this.opp).rank;
      const b = scoreHand(alt).rank;
      if ((edge < 0 && b > a) || (edge > 0 && b < a)) {
        this.deck.push(...this.opp);
        this.opp = alt;
      } else {
        this.deck.push(...alt);
      }
    }
    this.ctx.say(pick(['자, 패 돌리오. 눈 크게 뜨시오.', '끗발 좋은 날이길 비오.', '오늘은 내 차례인 것 같소이다.', '판돈 걸었으면 물리기 없소.']));
    this.renderCards(this.oppRow, this.opp, false, [], true);
    this.renderCards(this.meRow, this.me, true, [], true);
    this.oppLabel.textContent = '?';
    this.refreshMe();
    this.playButtons();
  }

  private draw(): Card {
    const c = this.deck.pop();
    if (c) return c;
    this.deck = newDeck();
    return this.deck.pop() ?? { n: 1, suit: 0 };
  }

  /** 특정 끗수 카드를 덱에서 빼 옴 (없으면 상대 손에 없는 무늬로 만듦) */
  private take(n: number, avoid: Card[]): Card {
    const i = this.deck.findIndex((c) => c.n === n);
    if (i >= 0) return this.deck.splice(i, 1)[0];
    for (let s = 0; s < 4; s++) if (!avoid.some((c) => c.n === n && c.suit === s)) return { n, suit: s };
    return { n, suit: 0 };
  }

  private playButtons(): void {
    const more = button('jp-btn jp-gm__act', '한 장 더 받는다', () => this.more());
    more.disabled = this.me.length >= 3;
    const cheat = button('jp-btn jp-gm__act is-risky', '밑장 빼기', () => this.cheat());
    cheat.title = '반은 좋은 패, 반은 들켜서 판돈을 잃고 쫓겨난다';
    cheat.disabled = this.cheatUsed;
    const show = button('jp-btn jp-gm__act is-main', '패를 깐다', () => this.showdown());
    this.actions.replaceChildren(more, cheat, show);
    this.ctx.setActions([more, cheat, show]);
  }

  private refreshMe(): void {
    const sc = scoreHand(this.me);
    this.meLabel.textContent = sc.label;
    this.meLabel.classList.toggle('is-strong', sc.rank >= 9);
    const used: number[] = this.me.length > 2 ? sc.best : [];
    Array.from(this.meRow.children).forEach((c, i) => c.classList.toggle('is-dim', used.length > 0 && !used.includes(i)));
  }

  private more(): void {
    if (this.phase !== 'play' || this.me.length >= 3) return;
    this.me.push(this.draw());
    this.meRow.appendChild(this.cardEl(this.me[2], true, true, 0));
    this.refreshMe();
    this.playButtons();
  }

  private cheat(): void {
    if (this.phase !== 'play' || this.cheatUsed) return;
    this.cheatUsed = true;
    if (Math.random() < 0.5) {
      // 성공: 땡이나 가보
      const combos: [number, number][] = [[10, 10], [9, 9], [8, 8], [7, 7], [6, 6], [4, 5], [2, 7], [1, 8]];
      const [a, b] = pick(combos);
      this.deck.push(...this.me);
      const c1 = this.take(a, this.opp);
      const c2 = this.take(b, [...this.opp, c1]);
      this.me = [c1, c2];
      this.renderCards(this.meRow, this.me, true, [], true);
      this.refreshMe();
      this.ctx.say(pick(['…방금 손이 좀 빨랐던 것 같은데?', '흠, 눈이 침침해졌나.', '어허, 패를 왜 그리 만지작거리오?']));
      this.playButtons();
    } else {
      this.phase = 'done';
      this.actions.replaceChildren();
      this.ctx.setActions([]);
      this.ctx.say(pick(['이놈! 밑장을 빼? 판 엎어라!', '손모가지를 내놓아라, 이 사기꾼아!', '여기 협잡꾼이오! 잡아라!']));
      this.ctx.cheatCaught();
    }
  }

  private showdown(): void {
    if (this.phase !== 'play') return;
    this.phase = 'done';
    // 상대: 땡이 아니고 4끗 이하면 한 장 더
    const os = scoreHand(this.opp);
    if (os.rank < 5) this.opp.push(this.draw());
    const o = scoreHand(this.opp);
    const m = scoreHand(this.me);
    this.renderCards(this.oppRow, this.opp, true, this.opp.length > 2 ? o.best : [], true);
    this.oppLabel.textContent = o.label;
    this.oppLabel.classList.toggle('is-strong', o.rank >= 9);
    this.actions.replaceChildren();
    this.ctx.setActions([]);
    const bet = this.ctx.bet;
    this.ctx.later(() => {
      if (m.rank > o.rank) {
        this.ctx.say(pick(['허, 오늘 끗발이 매섭구려.', '에잇, 다음 판엔 어림없소.', `${ida(m.label)}라니… 가져가시오.`]));
        this.ctx.settle(bet, `${euro(m.label)} 이겼소 · +${formatMoney(bet)}`);
      } else if (m.rank < o.rank) {
        this.ctx.say(pick(['껄껄, 판돈은 내 것이오.', `${ida(o.label)}오. 미안하게 됐소.`, '노름은 원래 이런 것이외다.']));
        this.ctx.settle(-bet, `${o.label}에 졌소 · −${formatMoney(bet)}`);
      } else {
        this.ctx.say('끗수가 같으니 비긴 걸로 합시다.');
        this.ctx.settle(0, '비겼소 · 판돈은 그대로');
      }
    }, UI_MS.flip + 120);
  }

  private renderCards(row: HTMLElement, cards: Card[], faceUp: boolean, used: number[], animate = false): void {
    row.replaceChildren();
    cards.forEach((c, i) => {
      const el = this.cardEl(c, faceUp, animate, i);
      if (used.length > 0 && !used.includes(i)) el.classList.add('is-dim');
      row.appendChild(el);
    });
  }

  private cardEl(c: Card, faceUp: boolean, animate: boolean, i: number): HTMLDivElement {
    const el = make('div', `jp-tj-card${faceUp ? '' : ' is-back'}`);
    if (faceUp) {
      el.title = `${c.n}끗 · ${SUITS[c.suit].name}`;
      make('div', 'jp-tj-card__band', undefined, el);
      make('div', 'jp-tj-card__num', NUM_HJ[c.n], el);
      make('div', 'jp-tj-card__suit', SUITS[c.suit].ch, el);
      make('div', 'jp-tj-card__n', String(c.n), el);
    }
    if (animate) el.style.animationDelay = `${i * UI_MS.deal}ms`;
    else el.style.animation = 'none';
    return el;
  }
}

// ───────────────────────────── 윷놀이 ─────────────────────────────

const YUT_NAMES: Record<number, string> = { [-1]: '빽도', 1: '도', 2: '개', 3: '걸', 4: '윷', 5: '모' };
const TRACK = 20;

interface Throw {
  move: number;
  flats: boolean[];
}

function throwYut(pFlat: number): Throw {
  const flats = [0, 1, 2, 3].map(() => Math.random() < pFlat);
  const k = flats.filter((f) => f).length;
  let move = k === 0 ? 5 : k;
  // 0번 막대에 빽도 표시: 그 막대 하나만 배(평평한 면)를 보이면 빽도
  if (k === 1 && flats[0]) move = -1;
  return { move, flats };
}

function stationXY(i: number): [number, number] {
  const k = ((i % TRACK) + TRACK) % TRACK;
  const side = Math.floor(k / 5);
  const t = (k % 5) / 5;
  const A = 22;
  const B = 178;
  switch (side) {
    case 0:
      return [B, B - (B - A) * t];
    case 1:
      return [B - (B - A) * t, A];
    case 2:
      return [A, A + (B - A) * t];
    default:
      return [A + (B - A) * t, B];
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (parent) parent.appendChild(e);
  return e;
}

class YutMode implements GambleMode {
  private pos: [number, number] = [0, 0];
  private turn: 0 | 1 = 0;
  private starter: 0 | 1 = 0;
  private phase: 'idle' | 'play' | 'done' = 'idle';
  private busy = false;
  private readonly sticks: HTMLDivElement[] = [];
  private readonly resultEl: HTMLDivElement;
  private readonly turnEl: HTMLDivElement;
  private readonly tokens: SVGGElement[] = [];
  private readonly posLabels: HTMLSpanElement[] = [];
  private readonly actions: HTMLDivElement;
  private throwBtn: HTMLButtonElement | null = null;

  constructor(private readonly ctx: GambleCtx, table: HTMLElement, actions: HTMLDivElement) {
    this.actions = actions;
    table.classList.add('jp-yut');
    const boardWrap = make('div', 'jp-yut__board', undefined, table);
    const s = svgEl('svg', { viewBox: '0 0 200 200', class: 'jp-yut__svg' }, boardWrap);
    svgEl('rect', { x: 22, y: 22, width: 156, height: 156, class: 'jp-yut__ring' }, s);
    svgEl('line', { x1: 22, y1: 22, x2: 178, y2: 178, class: 'jp-yut__diag' }, s);
    svgEl('line', { x1: 178, y1: 22, x2: 22, y2: 178, class: 'jp-yut__diag' }, s);
    for (let i = 0; i < TRACK; i++) {
      const [x, y] = stationXY(i);
      const corner = i % 5 === 0;
      svgEl('circle', { cx: x, cy: y, r: corner ? 8 : 5, class: corner ? 'jp-yut__st is-corner' : 'jp-yut__st' }, s);
    }
    const [sx, sy] = stationXY(0);
    const startTx = svgEl('text', { x: sx, y: sy + 21, class: 'jp-yut__start', 'text-anchor': 'middle' }, s);
    startTx.textContent = '출발·나기';
    const center = svgEl('text', { x: 100, y: 104, class: 'jp-yut__center', 'text-anchor': 'middle', 'dominant-baseline': 'middle' }, s);
    center.textContent = '사';
    for (let side = 0; side < 2; side++) {
      const g = svgEl('g', { class: `jp-yut__tok ${side === 0 ? 'is-me' : 'is-opp'}` }, s);
      svgEl('circle', { cx: 0, cy: 0, r: 9 }, g);
      const t = svgEl('text', { x: 0, y: 1, 'text-anchor': 'middle', 'dominant-baseline': 'middle' }, g);
      t.textContent = side === 0 ? '나' : '상';
      this.tokens.push(g);
    }

    const side = make('div', 'jp-yut__side', undefined, table);
    const legend = make('div', 'jp-yut__legend', undefined, side);
    for (let k = 0; k < 2; k++) {
      const r = make('div', `jp-yut__lg ${k === 0 ? 'is-me' : 'is-opp'}`, undefined, legend);
      make('i', undefined, k === 0 ? '나' : '상', r);
      make('span', undefined, k === 0 ? '나' : ctx.def.opponent, r);
      this.posLabels.push(make('span', 'jp-yut__pos', '', r));
    }
    this.turnEl = make('div', 'jp-yut__turn', '', side);
    const stickRow = make('div', 'jp-yut__sticks', undefined, side);
    for (let i = 0; i < 4; i++) {
      const st = make('div', `jp-yut-stick${i === 0 ? ' is-marked' : ''}`, undefined, stickRow);
      make('i', 'jp-yut-stick__x', undefined, st);
      this.sticks.push(st);
    }
    this.resultEl = make('div', 'jp-yut__result', '', side);
    make('div', 'jp-yut__rule', '도1 · 개2 · 걸3 · 윷4 · 모5 (윷·모는 한 번 더) · 표시된 막대 하나만 엎어지면 빽도(−1) · 20칸 먼저 돌면 이김', side);
    this.placeTokens();
  }

  idle(): void {
    this.phase = 'idle';
    this.busy = false;
    const go = button('jp-bigbtn jp-gm__go', '판을 벌인다', () => this.start());
    go.disabled = !this.ctx.canBet();
    this.actions.replaceChildren(go);
    this.ctx.setActions([go]);
    this.throwBtn = null;
    this.turnEl.textContent = '';
  }

  private start(): void {
    if (this.phase === 'play' || !this.ctx.beginRound()) return;
    this.phase = 'play';
    this.pos = [0, 0];
    this.placeTokens();
    this.resultEl.textContent = '';
    this.turn = this.starter;
    this.starter = this.starter === 0 ? 1 : 0;
    this.throwBtn = button('jp-bigbtn jp-gm__go', '윷을 던진다', () => this.playerThrow());
    this.actions.replaceChildren(this.throwBtn);
    this.ctx.setActions([this.throwBtn]);
    this.ctx.say(pick(['윷가락 좋소. 멍석 위로 던지시오.', '말 한 마리로 한 바퀴, 먼저 나는 쪽이 임자요.', '자, 모 나와라!']));
    this.nextTurn(false);
  }

  private pFor(side: 0 | 1): number {
    if (side === 0) return 0.6;
    // houseEdge < 0 (사기꾼) 이면 상대 막대가 배를 더 자주 보여 기대 이동이 커짐
    return clamp(0.6 - this.ctx.def.houseEdge * 0.5, 0.4, 0.8);
  }

  private nextTurn(again: boolean): void {
    if (this.phase !== 'play') return;
    const mine = this.turn === 0;
    this.turnEl.textContent = mine ? (again ? '한 번 더 던지시오!' : '내 차례') : again ? `${this.ctx.def.opponent} — 한 번 더` : `${this.ctx.def.opponent}의 차례`;
    this.turnEl.classList.toggle('is-me', mine);
    if (this.throwBtn) this.throwBtn.disabled = !mine || this.busy;
    if (!mine) this.ctx.later(() => this.doThrow(1), UI_MS.ai);
  }

  private playerThrow(): void {
    if (this.phase !== 'play' || this.turn !== 0 || this.busy) return;
    this.doThrow(0);
  }

  private doThrow(side: 0 | 1): void {
    if (this.phase !== 'play' || this.busy) return;
    this.busy = true;
    if (this.throwBtn) this.throwBtn.disabled = true;
    const th = throwYut(this.pFor(side));
    this.resultEl.textContent = '';
    for (const st of this.sticks) {
      st.classList.remove('is-flat', 'is-round', 'is-tossing');
      void st.offsetWidth;
      st.style.setProperty('--spin', `${180 * (3 + Math.floor(Math.random() * 4))}deg`);
      st.style.setProperty('--hop', `${(1.2 + Math.random() * 1.6).toFixed(2)}rem`);
      st.classList.add('is-tossing');
    }
    this.ctx.later(() => {
      this.sticks.forEach((st, i) => {
        st.classList.remove('is-tossing');
        st.classList.add(th.flats[i] ? 'is-flat' : 'is-round');
      });
      const name = YUT_NAMES[th.move] ?? '';
      this.resultEl.textContent = `${side === 0 ? '나' : '상대'}: ${name}!`;
      this.resultEl.classList.toggle('is-big', th.move >= 4);
      this.resultEl.classList.toggle('is-back', th.move < 0);
      if (th.move >= 4 && side === 1) this.ctx.say(pick(['껄껄, 보았소?', `${ida(name)}오! 하늘이 돕는구려.`, '이 맛에 윷을 놀지.']));
      if (th.move >= 4 && side === 0) this.ctx.say(pick(['어허, 운 좋구려.', `${ida(name)}라… 손목이 좋소.`, '그렇게 던지는 거 아니오!']));
      this.moveToken(side, th.move, () => {
        this.busy = false;
        if (this.pos[side] >= TRACK) {
          this.finishRound(side);
          return;
        }
        const extra = th.move >= 4;
        if (!extra) this.turn = side === 0 ? 1 : 0;
        this.nextTurn(extra);
      });
    }, UI_MS.toss);
  }

  private moveToken(side: 0 | 1, move: number, done: () => void): void {
    const dir = move < 0 ? -1 : 1;
    let left = Math.abs(move);
    const step = (): void => {
      if (left <= 0 || (dir < 0 && this.pos[side] <= 0) || (dir > 0 && this.pos[side] >= TRACK)) {
        done();
        return;
      }
      this.pos[side] = clamp(this.pos[side] + dir, 0, TRACK);
      left--;
      this.placeTokens();
      this.ctx.later(step, UI_MS.step);
    };
    step();
  }

  private placeTokens(): void {
    for (let side = 0; side < 2; side++) {
      const p = this.pos[side];
      const [x, y] = stationXY(p >= TRACK ? 0 : p);
      const same = this.pos[0] === this.pos[1] || (this.pos[0] % TRACK === 0 && this.pos[1] % TRACK === 0);
      const off = same ? (side === 0 ? -5 : 5) : 0;
      this.tokens[side].setAttribute('transform', `translate(${x + off} ${y + off})`);
      this.posLabels[side].textContent = p >= TRACK ? '났다!' : `${p} / ${TRACK}칸`;
    }
  }

  private finishRound(winner: 0 | 1): void {
    this.phase = 'done';
    this.actions.replaceChildren();
    this.ctx.setActions([]);
    this.turnEl.textContent = '';
    const bet = this.ctx.bet;
    if (winner === 0) {
      this.ctx.say(pick(['허허, 말이 먼저 났구려. 가져가시오.', '내 윷가락이 오늘 영 시원찮소.', '한 판 더 합시다, 이대로는 못 일어나오.']));
      this.ctx.settle(bet, `내 말이 먼저 났소 · +${formatMoney(bet)}`);
    } else {
      this.ctx.say(pick(['껄껄, 내 말이 먼저 났소!', '윷은 손목이 아니라 운이외다.', '판돈 잘 받겠소.']));
      this.ctx.settle(-bet, `상대 말이 먼저 났소 · −${formatMoney(bet)}`);
    }
  }
}

// ───────────────────────────── 창 ─────────────────────────────

export class GambleWindow extends M2Window<void> {
  private def: GambleDef | null = null;
  private handlers: GambleHandlers | null = null;
  private mode: GambleMode | null = null;
  private money = 0;
  private bet = 0;
  private step = 1;
  private inRound = false;
  private locked = false;
  private timers: number[] = [];
  private actionBtns: HTMLButtonElement[] = [];

  private readonly titleEl: HTMLHeadingElement;
  private readonly sealEl: HTMLDivElement;
  private readonly oppEl: HTMLDivElement;
  private readonly sayEl: HTMLDivElement;
  private readonly table: HTMLDivElement;
  private readonly outcome: HTMLDivElement;
  private readonly moneyEl: HTMLDivElement;
  private readonly betWrap: HTMLDivElement;
  private readonly betRange: HTMLInputElement;
  private readonly betText: HTMLSpanElement;
  private readonly betMinus: HTMLButtonElement;
  private readonly betPlus: HTMLButtonElement;
  private readonly betNote: HTMLDivElement;
  private readonly actions: HTMLDivElement;
  private readonly standBtn: HTMLButtonElement;
  private readonly standText: HTMLSpanElement;

  constructor() {
    super('gamble');
    const head = make('div', 'jp-win__head', undefined, this.card);
    const ht = make('div', 'jp-gm__titles', undefined, head);
    this.titleEl = make('h2', 'jp-win__title', '', ht);
    this.oppEl = make('div', 'jp-gm__opp', '', ht);
    this.sealEl = make('div', 'jp-seal jp-win__seal', '', head);
    this.sayEl = make('div', 'jp-gm__say', '', this.card);
    this.table = make('div', 'jp-gm__table', undefined, this.card);
    this.outcome = make('div', 'jp-gm__outcome', '', this.card);

    const bar = make('div', 'jp-gm__bar', undefined, this.card);
    this.betWrap = make('div', 'jp-gm__bet', undefined, bar);
    make('span', 'jp-gm__betl', '판돈', this.betWrap);
    this.betMinus = button('jp-step__b', '−', () => this.bumpBet(-1), this.betWrap);
    this.betRange = make('input', 'jp-range', undefined, this.betWrap);
    this.betRange.type = 'range';
    this.betRange.step = '1';
    this.betRange.addEventListener('input', () => {
      this.bet = this.clampBet(Number(this.betRange.value));
      this.refreshBet();
    });
    this.betPlus = button('jp-step__b', '+', () => this.bumpBet(1), this.betWrap);
    this.betText = make('span', 'jp-gm__betv', '', this.betWrap);
    this.moneyEl = make('div', 'jp-win__money', '', bar);
    this.betNote = make('div', 'jp-gm__note', '', this.card);
    this.actions = make('div', 'jp-gm__actions', undefined, this.card);

    const foot = make('div', 'jp-win__foot', undefined, this.card);
    this.standBtn = button('jp-cancel', '', () => this.standUp(), foot);
    this.standText = make('span', undefined, '일어선다');
    this.standBtn.append(make('kbd', undefined, 'Esc'), this.standText);
  }

  protected cancelValue(): void {
    return undefined;
  }

  open(def: GambleDef, handlers: GambleHandlers): Promise<void> {
    const p = this.begin();
    this.def = def;
    this.handlers = handlers;
    this.money = Math.max(0, Math.floor(def.money));
    this.inRound = false;
    this.locked = false;
    this.card.classList.remove('is-caught');
    this.standBtn.disabled = false;
    this.card.classList.toggle('is-yut', def.game === 'yut');
    this.titleEl.textContent = def.title;
    this.sealEl.textContent = def.game === 'yut' ? '사희' : '투전';
    this.oppEl.textContent = `상대 · ${def.opponent}`;
    this.outcome.textContent = '';
    this.outcome.className = 'jp-gm__outcome';
    this.table.replaceChildren();
    this.table.className = 'jp-gm__table';
    this.bet = this.clampBet(def.minBet);
    const ctx = this.makeCtx(def);
    this.mode = def.game === 'yut' ? new YutMode(ctx, this.table, this.actions) : new TujeonMode(ctx, this.table, this.actions);
    this.say(
      def.game === 'yut'
        ? pick(['윷 한 판 놀고 가시오. 판돈은 두둑이!', '멍석 깔았소. 한 판 붙어 보겠소?'])
        : pick(['투전 한 판 하시려오? 앉으시오.', '끗발 좀 보러 오셨구려. 자리 내 드리리다.']),
    );
    this.refreshMoney(false);
    this.mode.idle();
    this.refreshBet();
    this.refreshStand();
    return p;
  }

  protected cleanup(): void {
    for (const t of this.timers) window.clearTimeout(t);
    this.timers = [];
    this.def = null;
    this.handlers = null;
    this.mode = null;
    this.actionBtns = [];
    this.actions.replaceChildren();
  }

  protected onEscape(): void {
    this.standUp();
  }

  interrupt(): void {
    if (!this.isOpen || this.locked) return;
    this.locked = true;
    for (const t of this.timers) window.clearTimeout(t);
    this.timers = [];
    this.card.classList.add('is-caught');
    this.setActionsDisabled();
    this.flash('들켰다!', 'is-danger', UI_MS.interrupt);
    window.setTimeout(() => this.finish(undefined), UI_MS.interrupt);
  }

  protected handleKey(e: KeyboardEvent): boolean {
    if (this.locked) return true;
    const n = digitOf(e);
    if (n > 0) {
      if (!e.repeat) {
        const b = this.actionBtns[n - 1];
        if (b && !b.disabled && b.isConnected) b.click();
      }
      return true;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (!this.inRound) this.bumpBet(e.key === 'ArrowLeft' ? -1 : 1, e.shiftKey);
      return true;
    }
    return false;
  }

  private makeCtx(def: GambleDef): GambleCtx {
    // bet 은 판마다 바뀌므로 getter 로 노출
    const self = this;
    return {
      def,
      get bet(): number {
        return self.bet;
      },
      canBet: () => this.canBet(),
      beginRound: () => this.beginRound(),
      settle: (delta, text) => this.settle(delta, text),
      say: (text) => this.say(text),
      later: (fn, ms) => this.later(fn, ms),
      cheatCaught: () => this.cheatCaught(),
      setActions: (btns) => {
        this.actionBtns = btns;
        btns.forEach((b, i) => {
          if (i < 9 && btns.length > 1 && !b.querySelector('.jp-key')) b.prepend(make('span', 'jp-key jp-key--sm', String(i + 1)));
        });
      },
    };
  }

  private later(fn: () => void, ms: number): void {
    const id = window.setTimeout(() => {
      this.timers = this.timers.filter((t) => t !== id);
      if (this.isOpen && !this.locked) fn();
    }, ms);
    this.timers.push(id);
  }

  private maxBet(): number {
    const def = this.def;
    if (!def) return 0;
    return Math.min(Math.floor(def.maxBet), this.money);
  }

  private canBet(): boolean {
    const def = this.def;
    return !!def && this.money >= def.minBet && this.maxBet() >= def.minBet;
  }

  private clampBet(v: number): number {
    const def = this.def;
    if (!def) return 0;
    const hi = this.maxBet();
    if (hi < def.minBet) return Math.max(0, Math.floor(def.minBet));
    return clamp(Math.round(v), Math.floor(def.minBet), hi);
  }

  private bumpBet(d: number, shift = false): void {
    if (this.inRound || this.locked) return;
    this.bet = this.clampBet(this.bet + d * this.step * (shift ? 5 : 1));
    this.refreshBet();
  }

  private refreshBet(): void {
    const def = this.def;
    if (!def) return;
    const can = this.canBet();
    const lo = Math.floor(def.minBet);
    const hi = Math.max(lo, this.maxBet());
    this.step = niceStep(hi - lo, 20);
    this.betRange.min = String(lo);
    this.betRange.max = String(hi);
    this.bet = this.clampBet(this.bet);
    this.betRange.value = String(this.bet);
    const lockBet = this.inRound || !can || this.locked;
    this.betRange.disabled = lockBet || hi === lo;
    this.betMinus.disabled = lockBet || this.bet <= lo;
    this.betPlus.disabled = lockBet || this.bet >= hi;
    this.betText.textContent = formatMoney(this.bet);
    this.betWrap.classList.toggle('is-locked', this.inRound);
    if (!can) this.betNote.textContent = `판돈이 모자라오 — 적어도 ${formatMoney(def.minBet)}은 있어야 하오.`;
    else this.betNote.textContent = `판돈 ${formatMoney(lo)} ~ ${formatMoney(Math.floor(def.maxBet))}${hi < def.maxBet ? ' (가진 돈까지)' : ''}`;
    this.betNote.classList.toggle('is-short', !can);
  }

  private refreshMoney(anim: boolean): void {
    this.moneyEl.textContent = '';
    make('span', 'jp-win__money-l', '전대', this.moneyEl);
    make('b', undefined, formatMoney(this.money), this.moneyEl);
    if (anim) this.moneyEl.animate([{ transform: 'translateY(-0.2rem)' }, { transform: 'none' }], { duration: 400, easing: 'ease-out' });
  }

  private refreshStand(): void {
    this.standText.textContent = this.inRound ? `판을 접고 일어선다 (판돈 ${formatMoney(this.bet)} 잃음)` : '일어선다';
    this.standBtn.classList.toggle('is-risky', this.inRound);
  }

  private say(text: string): void {
    this.sayEl.textContent = text;
    this.sayEl.animate([{ opacity: 0, transform: 'translateY(0.3rem)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' });
  }

  private beginRound(): boolean {
    if (this.inRound || this.locked || !this.canBet()) return false;
    this.bet = this.clampBet(this.bet);
    this.inRound = true;
    this.outcome.textContent = '';
    this.outcome.className = 'jp-gm__outcome';
    this.refreshBet();
    this.refreshStand();
    return true;
  }

  private settle(delta: number, text: string): void {
    const h = this.handlers;
    if (!h || !this.inRound) return;
    this.inRound = false;
    const before = this.money;
    const next = h.onRound(delta);
    if (!this.isOpen) return;
    this.money = Math.max(0, Math.floor(Number.isFinite(next) ? next : before + delta));
    this.outcome.textContent = text;
    this.outcome.className = `jp-gm__outcome ${delta > 0 ? 'is-win' : delta < 0 ? 'is-lose' : 'is-push'}`;
    this.refreshMoney(true);
    this.refreshBet();
    this.refreshStand();
    this.mode?.idle();
    if (!this.canBet()) this.say('돈 떨어졌으면 그만 일어나시오. 외상은 없소.');
  }

  private cheatCaught(): void {
    const h = this.handlers;
    if (!h) return;
    this.locked = true;
    this.card.classList.add('is-caught');
    this.setActionsDisabled();
    this.flash('들켰다!', 'is-danger', UI_MS.caught);
    const bet = this.bet;
    this.inRound = false;
    h.onCheatCaught?.();
    if (!this.isOpen) return;
    const next = h.onRound(-bet);
    if (!this.isOpen) return;
    this.money = Math.max(0, Math.floor(Number.isFinite(next) ? next : this.money - bet));
    this.outcome.textContent = `밑장이 들통났소 · −${formatMoney(bet)}`;
    this.outcome.className = 'jp-gm__outcome is-lose';
    this.refreshMoney(true);
    this.refreshStand();
    window.setTimeout(() => this.finish(undefined), UI_MS.caught);
  }

  private setActionsDisabled(): void {
    for (const b of this.actions.querySelectorAll('button')) b.disabled = true;
    this.betRange.disabled = this.betMinus.disabled = this.betPlus.disabled = true;
    this.standBtn.disabled = true;
  }

  private standUp(): void {
    if (!this.isOpen || this.locked) return;
    if (this.inRound) {
      const h = this.handlers;
      const bet = this.bet;
      this.inRound = false;
      if (h) h.onRound(-bet);
    }
    this.finish(undefined);
  }
}
