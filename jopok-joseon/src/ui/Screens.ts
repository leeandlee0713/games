import type { PauseHandlers, SettingsValues, TitleOptions } from './HudTypes';

/** 첫 화면 · 불러오기 · 일시정지 · 큰 전환 화면 */

function make<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(cls: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = make('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** 초 또는 밀리초 — 100 보다 크면 밀리초로 봄 */
export function toMs(d: number): number {
  return d > 100 ? d : d * 1000;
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

const TIPS = [
  '인정(밤 10시)의 종이 28번 울리면 통행이 금지된다. 파루의 33번 종이 울려야 다시 다닐 수 있다.',
  '남자 포졸은 양반가 안채에 함부로 들어가지 못한다 — 하지만 다모는 다르다.',
  '착지 직전 Space 로 낙법을 쓰면 낙하 피해가 줄어든다.',
  '주막의 국밥 한 그릇이면 혈기가 돌아온다. 탁주는 기운을 주지만 발이 꼬인다.',
  '피맛골은 높은 벼슬아치의 말을 피해 백성들이 다니던 뒷골목이다. 쫓길 때 숨어들기 좋다.',
  '막기 직전에 맞서면 저스트 패링 — 상대가 크게 흔들린다. 막기는 V 키를 권한다.',
  '복색을 바꾸면 포졸의 눈길이 달라진다. 의심이 차오르면 정체가 드러난다.',
  '수색이 시작되면 수색 범위 바깥으로 빠지거나 안채·기방에 몸을 숨겨라.',
  '돌팔매는 소리가 적고 값이 들지 않는다. 돌무더기에서 언제든 주울 수 있다.',
  '활은 오래 당길수록 멀리 날아간다. 조준 원이 다 차면 놓아라.',
  '청계천 수표교의 눈금 돌기둥으로 물높이를 쟀다. 큰비가 오면 물이 불어난다.',
  '혜민서는 가난한 백성을 치료하던 관청이다. 쓰러지면 이곳으로 옮겨진다.',
  '장날에는 사방에서 장꾼이 모여든다. 5일장이 서는 날을 놓치지 말라.',
  '포교에게 붙들리면 엽전 몇 푼이 형장보다 낫다. 위조 호패를 내밀어 보는 수도 있다.',
  '빨랫줄에 걸린 옷을 슬쩍하면 남의 복색으로 갈아입을 수 있다.',
  '옥에 갇혀도 끝이 아니다. 옥졸이 자리를 비운 틈에 창살을 뜯어라.',
  // M3: 세력 · 구역 · 사건 · 계절
  '평판이 +30을 넘으면 그 세력의 은신처에서 수배를 식힐 수 있다. 등을 돌리면 그 구역의 왈패들이 먼저 칼을 뽑는다.',
  '거점의 두목을 쓰러뜨리고 깃발을 바꿔 달면 날마다 상납금이 쌓인다. 빼앗긴 구역은 반드시 되찾으러 온다.',
  '저잣거리엔 하루에도 몇 번씩 일이 터진다. 붉은 테의 사 표식을 따라가면 돈과 평판이 걸린 판이 기다린다.',
  '겨울엔 한강이 얼어 나룻배 대신 얼음 위로 건넌다. 눈 위엔 발자국이 남는다.',
  '장마철 폭우엔 조총이 자주 불발한다. 비 오는 날엔 칼과 활을 믿어라.',
];

const CONTROLS: [string, string][][] = [
  [
    ['W A S D', '이동'],
    ['마우스', '좌클릭으로 마우스 시점 켜기·끄기'],
    ['Alt + 휠', '시점 거리'],
  ],
  [
    ['Shift', '질주'],
    ['Space', '점프 · 담 넘기 · 벽 오르기 · 매달린 뒤 오르기'],
    ['C', '웅크리기 · 떨어지는 중이면 낙법'],
  ],
  [
    ['우클릭', '약공격(3연타) · 발사 · 길게 = 강공격'],
    ['휠 단추 / X', '막기(맞기 직전 = 저스트 패리) · 조준'],
  ],
  [
    ['F', '탈것 타기 · 내리기 · 탈취 (말 · 달구지 · 나룻배 · 가마)'],
    ['탈것', 'W/S 가속 · 감속, A/D 방향, Shift 질주(말), Space 급정지'],
  ],
  [
    ['Q', '락온'],
    ['E', '상호작용(상점 · 주막 · 투전판 · 옷 갈아입기 · 뇌물/호패 · 숨기 · 줍기) · 맨손이면 씨름 메치기'],
    ['R', '조총 장전'],
    ['1 ~ 6 / 휠', '병기 고르기'],
    ['Tab (누르고 있기)', '병기 바퀴'],
  ],
  [
    ['M', '고지도'],
    ['I', '소지품'],
    ['F2', '개발 패널'],
    ['Esc', '일시정지'],
  ],
];

/** 첫 화면 배경의 먹 산수 */
const SCAPE_SVG = `<svg class="jp-title__scape" viewBox="0 0 1600 600" preserveAspectRatio="xMidYMax slice" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<defs>
<linearGradient id="jpm1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1f1c18" stop-opacity=".16"/><stop offset="1" stop-color="#1f1c18" stop-opacity="0"/></linearGradient>
<linearGradient id="jpm2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1f1c18" stop-opacity=".32"/><stop offset="1" stop-color="#1f1c18" stop-opacity=".02"/></linearGradient>
<linearGradient id="jpm3" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1f1c18" stop-opacity=".62"/><stop offset=".7" stop-color="#1f1c18" stop-opacity=".18"/><stop offset="1" stop-color="#1f1c18" stop-opacity="0"/></linearGradient>
</defs>
<path filter="url(#jp-rough-l)" fill="url(#jpm1)" d="M0 330 C120 250 190 210 260 240 C330 180 400 120 470 170 C540 210 600 150 690 110 C780 70 850 160 920 190 C1000 140 1080 90 1170 150 C1250 200 1320 130 1410 160 C1480 180 1550 220 1600 210 L1600 600 L0 600 Z"/>
<path filter="url(#jp-rough-l)" fill="url(#jpm2)" d="M0 420 C90 360 170 330 250 350 C320 300 380 260 450 300 C520 340 570 300 640 280 C720 250 790 320 860 340 C930 300 1010 260 1100 300 C1180 330 1240 290 1320 300 C1400 310 1500 360 1600 340 L1600 600 L0 600 Z"/>
<path filter="url(#jp-rough-l)" fill="url(#jpm3)" d="M820 600 C860 520 900 470 960 430 C1010 400 1040 340 1090 330 C1140 320 1170 380 1210 400 C1260 360 1310 330 1360 360 C1420 390 1460 450 1520 470 C1560 480 1590 500 1600 505 L1600 600 Z"/>
<g fill="#1f1c18" fill-opacity=".75">
<path d="M300 560 L330 540 L360 560 Z"/><rect x="306" y="560" width="48" height="16"/>
<path d="M380 566 L402 552 L424 566 Z"/><rect x="385" y="566" width="34" height="12"/>
</g>
<path d="M0 575 C200 560 400 590 640 575 C880 560 1100 590 1600 570" stroke="#25405c" stroke-opacity=".35" stroke-width="3" fill="none"/>
</svg>`;

/** 여정 화면 붓길 (3차 베지어 조절점, viewBox 500×80) */
const JP = [24, 46, 170, 8, 320, 74, 476, 34] as const;
function bezier(t: number): [number, number] {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return [a * JP[0] + b * JP[2] + c * JP[4] + d * JP[6], a * JP[1] + b * JP[3] + c * JP[5] + d * JP[7]];
}

/** 길이 비율(0~1) → 베지어 위의 점 (붓 획 dash 진행과 말 표식이 같은 자리에 오도록 호 길이로 맞춤) */
const ARC: number[] = (() => {
  const n = 96;
  const acc = [0];
  let [px, py] = bezier(0);
  for (let i = 1; i <= n; i++) {
    const [x, y] = bezier(i / n);
    acc.push(acc[i - 1] + Math.hypot(x - px, y - py));
    px = x;
    py = y;
  }
  return acc.map((v) => v / acc[n]);
})();
function pointAtFrac(f: number): [number, number] {
  const n = ARC.length - 1;
  let i = 1;
  while (i < n && ARC[i] < f) i++;
  const a = ARC[i - 1];
  const b = ARC[i];
  const t = (i - 1 + (b > a ? (f - a) / (b - a) : 0)) / n;
  return bezier(Math.max(0, Math.min(1, t)));
}

export class Screens {
  private readonly root: HTMLElement;
  // 첫 화면
  private readonly title: HTMLDivElement;
  private titleOn = false;
  private titleHideTimer = 0;
  // 불러오기
  private readonly loading: HTMLDivElement;
  private readonly loadFill: HTMLDivElement;
  private readonly loadText: HTMLSpanElement;
  private readonly loadPct: HTMLSpanElement;
  private readonly tipText: HTMLDivElement;
  private loadOn = false;
  private loadHideTimer = 0;
  private tipTimer = 0;
  private tipIndex = Math.floor(Math.random() * TIPS.length);
  private lastPct = -1;
  // 일시정지
  private readonly pause: HTMLDivElement;
  private readonly pauseBtns: HTMLDivElement;
  private readonly pauseMsg: HTMLDivElement;
  private pauseOn = false;
  private pauseMsgTimer = 0;
  private readonly pauseTitle: HTMLSpanElement;
  private readonly pauseBody: HTMLDivElement;
  private readonly menuBtn: HTMLButtonElement;
  private menuClick: (() => void) | null = null;
  private readonly travelBar: HTMLDivElement;
  private readonly travelText: HTMLSpanElement;
  private readonly travelSub: HTMLSpanElement;
  private travelSig = '';
  // 큰 전환 화면
  private readonly big: HTMLDivElement;
  private bigTimer = 0;
  private bigOutTimer = 0;
  // M4: 여정 화면
  private readonly journey: HTMLDivElement;
  private readonly jTitle: HTMLDivElement;
  private readonly jText: HTMLDivElement;
  private readonly jPath: SVGPathElement;
  private readonly jMark: SVGGElement;
  private readonly jPct: HTMLDivElement;
  private journeyOn = false;
  private jSig = '';
  private jProg = -1;

  constructor(root: HTMLElement) {
    this.root = root;

    this.title = make('div', 'jp-title');
    shield(this.title);

    this.loading = make('div', 'jp-loading');
    shield(this.loading);
    const lc = make('div', 'jp-loading__card jp-paper jp-brush');
    const lt = make('div', 'jp-loading__title');
    const ls = make('span', 'jp-seal', '한양');
    lt.append(ls, make('span', undefined, '한양으로 들어가는 중'));
    const track = make('div', 'jp-loading__track');
    this.loadFill = make('div', 'jp-loading__fill');
    track.appendChild(this.loadFill);
    const row = make('div', 'jp-loading__row');
    this.loadText = make('span', undefined, '채비하는 중…');
    this.loadPct = make('span', undefined, '0%');
    row.append(this.loadText, this.loadPct);
    const tip = make('div', 'jp-loading__tip');
    this.tipText = make('div', 'jp-loading__tiptext');
    tip.append(make('span', 'jp-seal', '전'), this.tipText);
    lc.append(lt, track, row, tip);
    this.loading.appendChild(lc);

    this.pause = make('div', 'jp-pause');
    shield(this.pause);
    const pc = make('div', 'jp-pause__card jp-paper jp-brush');
    const ph = make('div', 'jp-pause__title');
    this.pauseTitle = make('span', undefined, '메뉴');
    ph.append(make('span', 'jp-seal', '쉼'), this.pauseTitle);
    this.pauseBtns = make('div', 'jp-title__btns');
    this.pauseBody = make('div', 'jp-menu__body');
    this.pauseMsg = make('div', 'jp-pause__msg');
    pc.append(ph, this.pauseBtns, this.pauseBody, this.pauseMsg);
    this.pause.appendChild(pc);

    // 화면 위 메뉴 단추
    this.menuBtn = button('jp-menubtn', '☰ 메뉴', () => this.menuClick?.());
    this.menuBtn.title = '메뉴 (Esc)';
    shield(this.menuBtn);
    this.menuBtn.style.display = 'none';
    this.travelBar = make('div', 'jp-autotravel');
    this.travelText = make('span', 'jp-autotravel__text');
    this.travelSub = make('span', 'jp-autotravel__sub');
    this.travelBar.append(make('span', 'jp-seal jp-autotravel__seal', '길'), this.travelText, this.travelSub);

    this.big = make('div', 'jp-big');

    // M4: 여정 (역마·나룻배) — 페이드 위, 큰 전환 화면 아래
    this.journey = make('div', 'jp-journey');
    const jc = make('div', 'jp-journey__card jp-paper');
    const jh = make('div', 'jp-journey__head');
    jh.append(make('span', 'jp-seal jp-journey__seal', '행려'));
    this.jTitle = make('div', 'jp-journey__title');
    jh.appendChild(this.jTitle);
    this.jText = make('div', 'jp-journey__text');
    const NS = 'http://www.w3.org/2000/svg';
    const sv = document.createElementNS(NS, 'svg');
    sv.setAttribute('class', 'jp-journey__road');
    sv.setAttribute('viewBox', '0 0 500 80');
    sv.setAttribute('preserveAspectRatio', 'none');
    const d = `M${JP[0]} ${JP[1]} C${JP[2]} ${JP[3]} ${JP[4]} ${JP[5]} ${JP[6]} ${JP[7]}`;
    const jTrack = document.createElementNS(NS, 'path');
    jTrack.setAttribute('d', d);
    jTrack.setAttribute('class', 'jp-journey__track');
    this.jPath = document.createElementNS(NS, 'path');
    this.jPath.setAttribute('d', d);
    this.jPath.setAttribute('class', 'jp-journey__ink');
    this.jPath.setAttribute('pathLength', '100');
    this.jPath.setAttribute('filter', 'url(#jp-rough)');
    this.jMark = document.createElementNS(NS, 'g');
    this.jMark.setAttribute('class', 'jp-journey__mark');
    const mc = document.createElementNS(NS, 'circle');
    mc.setAttribute('r', '9');
    const mt = document.createElementNS(NS, 'text');
    mt.setAttribute('text-anchor', 'middle');
    mt.setAttribute('dominant-baseline', 'central');
    mt.textContent = '마';
    this.jMark.append(mc, mt);
    const ends: [number, number, string][] = [[JP[0], JP[1], '발'], [JP[6], JP[7], '착']];
    for (const [x, y, ch] of ends) {
      const t = document.createElementNS(NS, 'text');
      t.setAttribute('x', String(x));
      t.setAttribute('y', String(y + 24));
      t.setAttribute('text-anchor', 'middle');
      t.setAttribute('class', 'jp-journey__end');
      t.textContent = ch;
      sv.appendChild(t);
    }
    sv.append(jTrack, this.jPath, this.jMark);
    this.jPct = make('div', 'jp-journey__pct');
    jc.append(jh, this.jText, sv, this.jPct);
    this.journey.appendChild(jc);

    root.append(this.travelBar, this.menuBtn, this.journey, this.big, this.pause, this.title, this.loading);
  }

  // ─────────────────────────── 첫 화면 ───────────────────────────

  get titleOpen(): boolean {
    return this.titleOn;
  }

  showTitle(opts: TitleOptions): void {
    window.clearTimeout(this.titleHideTimer);
    const t = this.title;
    t.replaceChildren();
    t.insertAdjacentHTML('afterbegin', SCAPE_SVG);
    const wrap = make('div', 'jp-title__wrap');

    const left = make('div', 'jp-title__left');
    const era = make('div', 'jp-title__era');
    era.append(make('span', 'jp-seal', '신해'), make('span', undefined, '정조 15년(1791) 한양'));
    const logo = make('h1', 'jp-title__logo');
    logo.append(make('span', 'jp-title__br', '《'), document.createTextNode('조폭'), make('span', 'jp-title__br', '》'));
    const stamp = make('span', 'jp-seal jp-title__stamp', '무뢰');
    logo.appendChild(stamp);
    const sub = make('div', 'jp-title__sub', '조선의 폭력배');
    sub.appendChild(make('small', undefined, 'JOPOK: Joseon Outlaws'));
    const btns = make('div', 'jp-title__btns');
    const all: HTMLButtonElement[] = [];
    const start = (load: boolean): void => {
      for (const b of all) b.disabled = true;
      this.hideTitle();
      opts.onStart(load);
    };
    const bNew = button('jp-bigbtn', '새로 시작', () => start(false));
    all.push(bNew);
    btns.appendChild(bNew);
    if (opts.hasSave) {
      const bLoad = button('jp-bigbtn jp-bigbtn--ghost', '이어 하기', () => start(true));
      all.push(bLoad);
      btns.appendChild(bLoad);
    }
    left.append(era, logo, sub, btns);

    const right = make('div', 'jp-title__right jp-brush');
    const h2 = make('h2', undefined, '조작법');
    h2.appendChild(make('small', undefined, '조작'));
    const grid = make('div', 'jp-controls');
    for (const group of CONTROLS) {
      for (const [k, d] of group) {
        grid.append(make('kbd', undefined, k), make('span', undefined, d));
      }
    }
    const note = make('p', 'jp-title__note');
    note.append(
      make('b', undefined, 'Ctrl+W'),
      document.createTextNode(' 같은 브라우저 단축키를 피하려면 전체 화면('),
      make('b', undefined, 'F11'),
      document.createTextNode(')으로 즐기기를 권합니다.'),
    );
    right.append(h2, grid, note);

    wrap.append(left, right);
    t.appendChild(wrap);
    t.classList.remove('is-out');
    t.classList.add('is-on');
    this.titleOn = true;
    if (document.pointerLockElement) document.exitPointerLock();
    bNew.focus({ preventScroll: true });
  }

  hideTitle(): void {
    if (!this.titleOn) return;
    this.titleOn = false;
    this.title.classList.add('is-out');
    window.clearTimeout(this.titleHideTimer);
    this.titleHideTimer = window.setTimeout(() => {
      this.title.classList.remove('is-on', 'is-out');
      this.title.replaceChildren();
    }, 520);
  }

  // ─────────────────────────── 불러오기 ───────────────────────────

  get loadingOpen(): boolean {
    return this.loadOn;
  }

  setLoading(progress: number | null, text?: string): void {
    if (progress === null) {
      if (!this.loadOn) return;
      this.loadOn = false;
      window.clearInterval(this.tipTimer);
      this.loading.classList.add('is-out');
      window.clearTimeout(this.loadHideTimer);
      this.loadHideTimer = window.setTimeout(() => this.loading.classList.remove('is-on', 'is-out'), 520);
      return;
    }
    if (!this.loadOn) {
      this.loadOn = true;
      window.clearTimeout(this.loadHideTimer);
      this.loading.classList.remove('is-out');
      this.loading.classList.add('is-on');
      this.showTip();
      window.clearInterval(this.tipTimer);
      this.tipTimer = window.setInterval(() => this.showTip(), 4500);
    }
    const p = Math.max(0, Math.min(1, progress));
    const pct = Math.round(p * 100);
    if (pct !== this.lastPct) {
      this.lastPct = pct;
      this.loadFill.style.transform = `scaleX(${p.toFixed(3)})`;
      this.loadPct.textContent = `${pct}%`;
    }
    if (text !== undefined && this.loadText.textContent !== text) this.loadText.textContent = text;
  }

  private showTip(): void {
    this.tipIndex = (this.tipIndex + 1) % TIPS.length;
    const fresh = make('div', 'jp-loading__tiptext', TIPS[this.tipIndex]);
    this.tipText.replaceChildren(fresh);
  }

  // ─────────────────────────── 일시정지 ───────────────────────────

  get pauseOpen(): boolean {
    return this.pauseOn;
  }

  setAutoTravel(text: string | null, sub?: string): void {
    const sig = text === null ? '' : `${text}|${sub ?? ''}`;
    if (sig === this.travelSig) return;
    this.travelSig = sig;
    this.travelBar.classList.toggle('is-on', text !== null);
    this.travelText.textContent = text ?? '';
    this.travelSub.textContent = sub ?? '';
  }

  setMenuButton(visible: boolean, onClick?: () => void): void {
    if (onClick) this.menuClick = onClick;
    this.menuBtn.style.display = visible ? '' : 'none';
  }

  showPause(open: boolean, handlers?: PauseHandlers): void {
    if (!open) {
      this.pauseOn = false;
      this.pause.classList.remove('is-on');
      return;
    }
    const flash = (msg: string): void => {
      this.pauseMsg.textContent = msg;
      window.clearTimeout(this.pauseMsgTimer);
      this.pauseMsgTimer = window.setTimeout(() => (this.pauseMsg.textContent = ''), 2600);
    };
    const main = (): void => {
      this.pauseTitle.textContent = '메뉴';
      this.pauseBtns.replaceChildren();
      this.pauseBody.replaceChildren();
      this.pauseMsg.textContent = '';
      const resume = button('jp-bigbtn', '계속하기', () => handlers?.onResume());
      const btns: HTMLButtonElement[] = [resume];
      if (handlers?.onMap) {
        const f = handlers.onMap;
        btns.push(button('jp-bigbtn jp-bigbtn--ghost', '지도  (M)', () => f()));
      }
      if (handlers?.onStatus) {
        const f = handlers.onStatus;
        btns.push(button('jp-bigbtn jp-bigbtn--ghost', '소지품  (I)', () => f()));
      }
      if (handlers?.settings) btns.push(button('jp-bigbtn jp-bigbtn--ghost', '설정', () => settingsView()));
      btns.push(button('jp-bigbtn jp-bigbtn--ghost', '조작법', () => controlsView()));
      btns.push(
        button('jp-bigbtn jp-bigbtn--ghost', '저장', () => {
          handlers?.onSave();
          flash('행장을 기록하였소.');
        }),
      );
      btns.push(
        button('jp-bigbtn jp-bigbtn--ghost', '불러오기', () => {
          handlers?.onLoad();
          flash('기록을 펼치는 중…');
        }),
      );
      if (handlers?.onTitle) {
        const onTitle = handlers.onTitle;
        btns.push(button('jp-bigbtn jp-bigbtn--ghost', '처음 화면', () => onTitle()));
      }
      this.pauseBtns.append(...btns);
      resume.focus({ preventScroll: true });
    };
    const back = (): HTMLButtonElement => button('jp-bigbtn jp-bigbtn--ghost jp-menu__back', '← 돌아가기', () => main());
    const settingsView = (): void => {
      const acc = handlers?.settings;
      if (!acc) return;
      this.pauseTitle.textContent = '설정';
      this.pauseBtns.replaceChildren();
      const body = this.pauseBody;
      body.replaceChildren();
      const v = acc.get();
      const row = (label: string, ctl: HTMLElement, note?: string): void => {
        const r = make('label', 'jp-menu__row');
        const l = make('span', 'jp-menu__label', label);
        r.append(l, ctl);
        body.appendChild(r);
        if (note) body.appendChild(make('div', 'jp-menu__note', note));
      };
      const toggle = (k: 'freeLook' | 'firstPerson' | 'invertY' | 'hints', on: string, off: string): HTMLElement => {
        const b = make('button', 'jp-menu__toggle', v[k] ? on : off);
        b.type = 'button';
        if (v[k]) b.classList.add('is-on');
        b.addEventListener('click', () => {
          const nv = !acc.get()[k];
          acc.set(k, nv);
          b.textContent = nv ? on : off;
          b.classList.toggle('is-on', nv);
        });
        return b;
      };
      const slider = (k: 'camDistance' | 'sensitivity' | 'volume', min: number, max: number, step: number, fmt: (n: number) => string): HTMLElement => {
        const w = make('span', 'jp-menu__slider');
        const inp = make('input');
        inp.type = 'range';
        inp.min = String(min);
        inp.max = String(max);
        inp.step = String(step);
        inp.value = String(v[k]);
        const out = make('span', 'jp-menu__val', fmt(v[k]));
        inp.addEventListener('input', () => {
          const n = Number(inp.value);
          acc.set(k, n as SettingsValues[typeof k]);
          out.textContent = fmt(n);
        });
        w.append(inp, out);
        return w;
      };
      const choice = <K extends 'graphics'>(k: K, options: [SettingsValues[K], string][]): HTMLElement => {
        const w = make('span', 'jp-menu__seg');
        const btns = options.map(([val, label]) => {
          const b = make('button', 'jp-menu__toggle', label);
          b.type = 'button';
          b.classList.toggle('is-on', v[k] === val);
          b.addEventListener('click', () => {
            acc.set(k, val);
            btns.forEach((x) => x.classList.toggle('is-on', x === b));
          });
          return b;
        });
        w.append(...btns);
        return w;
      };
      row('화질', choice('graphics', [['auto', '자동'], ['high', '높음'], ['medium', '보통'], ['low', '낮음']]), '자동은 화면이 끊기지 않게 스스로 맞춥니다.');
      row('시점 조작', toggle('freeLook', '마우스로 둘러보기', '이동 방향 따라가기'), '게임 중 좌클릭으로도 바꿉니다.');
      row('보는 방식', toggle('firstPerson', '1인칭', '3인칭'), 'V 키로도 바꿉니다.');
      row('카메라 거리', slider('camDistance', 3, 14, 0.5, (n) => `${n.toFixed(1)}m`));
      row('마우스 감도', slider('sensitivity', 0.4, 2.5, 0.1, (n) => `×${n.toFixed(1)}`));
      row('위아래 반전', toggle('invertY', '반전', '보통'));
      row('소리 크기', slider('volume', 0, 1, 0.05, (n) => `${Math.round(n * 100)}%`));
      row('화면 안내문', toggle('hints', '보이기', '숨기기'));
      const reset = button('jp-menu__reset', '기본값으로', () => {
        acc.reset();
        settingsView();
        flash('설정을 처음대로 돌렸소.');
      });
      body.appendChild(reset);
      this.pauseBtns.append(back());
    };
    const controlsView = (): void => {
      this.pauseTitle.textContent = '조작법';
      this.pauseBtns.replaceChildren(back());
      const body = this.pauseBody;
      body.replaceChildren();
      const keys: [string, string][] = [
        ['W A S D', '걷기'],
        ['Shift', '달리기'],
        ['Space', '뛰기 · 담 넘기'],
        ['C', '웅크리기 · 낙법'],
        ['우클릭', '치기 (길게 누르면 세게)'],
        ['휠 단추 / X', '막기 · 겨누기'],
        ['Q', '상대 고정'],
        ['Tab', '무기 고르기'],
        ['E', '말 걸기 · 줍기 · 타기'],
        ['좌클릭', '마우스 시점 ↔ 이동 방향 시점'],
        ['V', '1인칭 ↔ 3인칭'],
        ['Alt + 휠', '카메라 거리'],
        ['M', '지도 (지도에서 고을을 누르면 자동 이동)'],
        ['I', '소지품'],
        ['H', '약 먹기'],
        ['O', '옷 갈아입기'],
        ['Esc', '메뉴'],
      ];
      const tbl = make('div', 'jp-menu__keys');
      for (const [k, d] of keys) tbl.append(make('kbd', undefined, k), make('span', undefined, d));
      body.appendChild(tbl);
    };
    main();
    this.pauseOn = true;
    this.pause.classList.add('is-on');
    if (document.pointerLockElement) document.exitPointerLock();
  }

  // ─────────────────────────── 큰 전환 화면 ───────────────────────────

  showBigMessage(title: string, hanja: string, sub: string, duration: number): void {
    window.clearTimeout(this.bigTimer);
    window.clearTimeout(this.bigOutTimer);
    const big = this.big;
    big.replaceChildren();
    big.classList.remove('is-out');
    // 먹 튀김
    const blots: [number, number, number, number][] = [
      [50, 50, 46, 0],
      [34, 42, 22, 0.05],
      [67, 58, 26, 0.08],
      [58, 32, 14, 0.12],
      [40, 66, 16, 0.1],
      [76, 40, 9, 0.16],
      [24, 58, 8, 0.18],
      [63, 74, 7, 0.2],
    ];
    for (const [x, y, size, delay] of blots) {
      const s = make('span', 'jp-big__ink');
      const jitter = 0.85 + Math.random() * 0.3;
      s.style.left = `calc(${x}% - ${(size * jitter) / 2}vmin)`;
      s.style.top = `calc(${y}% - ${(size * jitter) / 2}vmin)`;
      s.style.width = `${size * jitter}vmin`;
      s.style.height = `${size * jitter * (0.8 + Math.random() * 0.35)}vmin`;
      s.style.animationDelay = `${delay}s`;
      big.appendChild(s);
    }
    const inner = make('div', 'jp-big__inner');
    // 도장: 제목과 같으면 첫 글자만 찍음
    const sealText = !hanja ? '인' : hanja === title ? Array.from(title)[0] : hanja;
    const seal = make('div', 'jp-seal jp-big__seal', sealText);
    if (Array.from(sealText).length > 2) seal.classList.add('is-long');
    inner.append(seal, make('div', 'jp-big__title', title), make('div', 'jp-big__sub', sub));
    big.appendChild(inner);
    big.classList.add('is-on');
    const ms = Math.max(800, toMs(duration));
    this.bigTimer = window.setTimeout(() => {
      big.classList.add('is-out');
      this.bigOutTimer = window.setTimeout(() => {
        big.classList.remove('is-on', 'is-out');
        big.replaceChildren();
      }, 650);
    }, ms);
  }

  // ─────────────────────────── M4: 여정 ───────────────────────────

  /** 매 프레임: null 이면 닫힘. 값이 바뀔 때만 DOM 을 건드림 */
  setJourney(j: { title: string; text: string; progress01: number } | null): void {
    const on = !!j;
    if (on !== this.journeyOn) {
      this.journeyOn = on;
      this.journey.classList.toggle('is-on', on);
      if (!on) {
        this.jSig = '';
        this.jProg = -1;
      }
    }
    if (!j) return;
    const sig = `${j.title}\u0001${j.text}`;
    if (sig !== this.jSig) {
      this.jSig = sig;
      this.jTitle.textContent = j.title;
      this.jText.textContent = j.text;
    }
    const p = Math.round(Math.max(0, Math.min(1, j.progress01)) * 1000) / 1000;
    if (p === this.jProg) return;
    this.jProg = p;
    this.jPath.style.strokeDashoffset = String(100 - p * 100);
    const [mx, my] = pointAtFrac(p);
    this.jMark.setAttribute('transform', `translate(${mx.toFixed(1)} ${my.toFixed(1)})`);
    this.jPct.textContent = p >= 1 ? '다다랐다' : `길의 ${Math.min(9, Math.floor(p * 10))}할을 왔다`;
  }

  get journeyOpen(): boolean {
    return this.journeyOn;
  }

  /** 루트 (HUDManager 가 참조) */
  get container(): HTMLElement {
    return this.root;
  }
}
