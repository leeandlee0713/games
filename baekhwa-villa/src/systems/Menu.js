import { FONT, INK } from '../engine/UICanvas.js';
import { store } from '../engine/store.js';
import { view } from '../engine/view.js';
import { DISCLAIMER, WARNING, DAYS, LEAVE, MADE, LICENSES, OWN_WORK } from '../data/ScenarioData.js';
import { Sheet, PEN } from './Documents.js';
import { Director, newState } from './Director.js';
import { Endings } from './Endings.js';

const SETTINGS = 'baekhwa.settings';
const DEFAULTS = { volume: 0.8, sens: 1, strength: 1, calm: false };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const KEYS_DESK = [
  ['마우스', '책상 위 물건을 누른다'],
  ['E / Space', '벨 받기, 대사 넘기기'],
  ['1 ~ 4', '선택지 고르기'],
  ['Q', '관리수칙집'],
  ['R', '입주자 명부 · 택배 대장'],
  ['L', '민원 및 업무처리 일지'],
  ['C', 'CCTV (1~3, ← → 채널)'],
  ['G', '외근 나가기'],
];
const KEYS_FIELD = [
  ['W A S D', '이동'],
  ['Shift', '뛰기 (소리가 커진다)'],
  ['마우스', '시점'],
  ['E / 클릭', '상호작용'],
  ['F', '손전등'],
  ['S', '정비를 멈추고 물러서기'],
  ['ESC', '문서 닫기, 일시정지'],
];
const KEYS_TOUCH = [
  ['톡 누르기', '물건 고르기, 대사 넘기기'],
  ['끌기', '둘러보기, 문서 밀어 보기'],
  ['두 번 누르기', '문서 키우기'],
  ['스틱', '걷기'],
  ['뛰기', '한 번 누르면 켜지고, 멈춰 서면 꺼진다'],
  ['상호작용', '가운데 점이 닿은 것에 손대기'],
];
const STAMPS = { A: '모범', B: '이탈', C: '잠적', S: '퇴사' };
const ALL = ['A', 'B', 'C', 'S'];

/** 타이틀, 일시정지, 설정, 조작 안내, 엔딩 결과. 경비실 CCTV 녹화기의 화면 표시처럼 그린다 */
export class Menu {
  constructor(g) {
    this.g = g;
    this.screen = null;
    this.back = null;
    this.sel = 0;
    this.t = 0;
    this.data = null;
    this.ask = null;
    this.set = { ...DEFAULTS, ...(store.get(SETTINGS) ?? {}) };
    this.apply();
  }

  get active() {
    return !!this.screen;
  }

  /** 뒤의 게임을 멈춰야 하는 화면인가 */
  get pausing() {
    return this.active && this.root !== 'title' && this.root !== 'warn';
  }

  open(screen, data = null) {
    this.screen = screen;
    this.root = screen;
    this.data = data;
    this.back = null;
    this.ask = null;
    this.sel = 0;
    this.t = 0;
    const { g } = this;
    if (screen === 'title') {
      g.setMode('title');
      g.audio.stopAll();
      g.audio.zone('title');
      g.audio.music('title');
      g.fx.static = 1;
    } else {
      g.input.unlock();
      if (screen === 'pause') g.audio.play('channel');
      if (screen === 'result') {
        g.audio.zone('paper');
        g.setMode('black');
      }
    }
    g.audio.duck = screen === 'pause' ? 0.4 : 1;
    g.audio.setVolume(this.set.volume);
  }

  close() {
    if (!this.screen) return;
    this.screen = this.root = null;
    const { g } = this;
    g.audio.duck = 1;
    g.audio.setVolume(this.set.volume);
    g.audio.music(null);
    if (g.mode === 'field' && !g.docs.active) g.input.lock();
  }

  sub(screen) {
    this.back = { screen: this.screen, sel: this.sel, back: this.back };
    this.screen = screen;
    this.sel = 0;
    this.t = 0;
  }

  up() {
    if (this.ask) {
      this.ask = null;
      return;
    }
    if (this.back) {
      this.screen = this.back.screen;
      this.sel = this.back.sel;
      this.back = this.back.back;
      this.g.audio.play('deny', { bus: this.g.audio.ui });
      return;
    }
    if (this.root === 'pause' || this.root === 'leave') this.close();
  }

  // ───────── 설정 ─────────

  apply() {
    const { g, set } = this;
    g.audio.setVolume(set.volume);
    g.player.sens = set.sens;
    g.fx.strength = set.strength;
    g.fx.calm = set.calm;
  }

  change(key, d) {
    const s = this.set;
    if (key === 'volume') s.volume = clamp(Math.round((s.volume + d * 0.1) * 10) / 10, 0, 1);
    else if (key === 'sens') s.sens = clamp(Math.round((s.sens + d * 0.1) * 10) / 10, 0.3, 2.3);
    else if (key === 'strength') s.strength = clamp(Math.round((s.strength + d * 0.1) * 10) / 10, 0, 1);
    else if (key === 'calm') s.calm = !s.calm;
    store.set(SETTINGS, s);
    this.apply();
    this.g.audio.play('tick', { bus: this.g.audio.ui });
  }

  // ───────── 항목 ─────────

  start(state) {
    const { g } = this;
    this.close();
    g.fx.static = 1.2;
    g.audio.play('cut', { gain: 0.6 });
    g.run(() => g.director.play(state));
  }

  list() {
    const { g } = this;
    const saved = Director.saved();
    const resume = () => this.start(Director.saved());
    const { touch } = g.input;
    const turn = touch && view.turns;
    const full = view.can && {
      label: view.on ? (touch ? '전체 화면 끄기' : '창 모드로') : turn && g.pad.tall ? '가로로 크게 보기' : '전체 화면',
      run: () => (view.on ? view.exit() : turn ? view.wide() : view.enter()),
    };
    const title = () => g.run(async () => {
      g.endings.reset();
      g.director.quit();
      this.open('title');
    });
    switch (this.screen) {
      case 'title':
        return [
          {
            label: '새 근무 시작',
            run: () => {
              if (saved) this.ask = { text: '처음부터 다시 시작하면 이어서 하던 근무가 지워진다.', yes: '처음부터 시작', run: () => this.start(newState()) };
              else this.start(newState());
            },
          },
          { label: saved ? `이어서 근무  (${DAYS[saved.day].title})` : '이어서 근무', disabled: !saved, run: resume },
          { label: '조작 안내', run: () => this.sub('controls') },
          { label: '설정', run: () => this.sub('settings') },
          full,
        ].filter(Boolean);
      case 'pause':
        return [
          { label: '계속', run: () => this.close() },
          { label: '마지막 지점부터 다시', disabled: !saved, run: resume },
          { label: '조작 안내', run: () => this.sub('controls') },
          { label: '설정', run: () => this.sub('settings') },
          full,
          { label: '타이틀로', run: title },
        ].filter(Boolean);
      case 'leave':
        return [
          { label: LEAVE.no, run: () => this.close() },
          {
            label: LEAVE.yes,
            run: () => {
              this.close();
              g.director.end('S');
            },
          },
        ];
      case 'credits':
        return [{ label: '돌아가기', run: () => this.up() }];
      case 'fault':
        return [
          { label: '마지막 지점부터 다시', disabled: !saved, run: resume },
          { label: '타이틀로', run: title },
        ];
      case 'result':
        return [
          { label: '마지막 지점부터 다시', disabled: !saved, run: resume },
          { label: '타이틀로', run: title },
        ];
      case 'settings': {
        const s = this.set;
        return [
          { label: '음량', key: 'volume', v: s.volume, text: `${Math.round(s.volume * 100)}` },
          { label: touch ? '시점 감도' : '마우스 감도', key: 'sens', v: (s.sens - 0.3) / 2, text: s.sens.toFixed(1) },
          { label: '화면 노이즈', key: 'strength', v: s.strength, text: `${Math.round(s.strength * 100)}` },
          { label: '번쩍임 줄이기', key: 'calm', toggle: s.calm },
          { label: '크레딧 · 라이선스', run: () => this.sub('credits') },
          { label: '돌아가기', run: () => this.up() },
        ];
      }
      case 'controls':
        return [{ label: '돌아가기', run: () => this.up() }];
      default:
        return [];
    }
  }

  update(dt) {
    if (!this.screen) return;
    this.t += dt;
    const { input, audio } = this.g;
    if (this.screen === 'warn') return;
    const tick = () => audio.play('tick', { bus: audio.ui });
    if (this.ask) {
      if (input.eat('Escape', 'KeyN')) this.ask = null;
      else if (input.eat('Enter', 'KeyY')) this.ask.run();
      return;
    }
    const items = this.list();
    this.sel = Math.min(this.sel, items.length - 1);
    const step = (d) => {
      do this.sel = (this.sel + d + items.length) % items.length;
      while (items[this.sel].disabled);
      tick();
    };
    if (items.every((i) => i.disabled)) return;
    if (items[this.sel].disabled) step(1);
    if (input.eat('ArrowUp', 'KeyW')) step(-1);
    if (input.eat('ArrowDown', 'KeyS')) step(1);
    const it = items[this.sel];
    if (it.key) {
      if (input.eat('ArrowLeft', 'KeyA')) this.change(it.key, -1);
      if (input.eat('ArrowRight', 'KeyD')) this.change(it.key, 1);
      if (it.toggle != null && input.eat('Enter', 'Space', 'KeyE')) this.change(it.key, 1);
    }
    if (this.t > 0.15 && it.run && input.eat('Enter', 'Space', 'KeyE')) {
      audio.play('select', { bus: audio.ui });
      it.run();
    } else if (input.eat('Escape')) this.up();
  }

  // ───────── 그리기 ─────────

  rows(ui, x, y, w, h = 26, font = FONT.talk) {
    const items = this.list();
    const locked = !!this.ask;
    items.forEach((it, i) => {
      const yy = y + i * h;
      if (!locked && !it.disabled && ui.inside(x, yy, w, h - 2)) {
        if (this.g.input.mouse.moved || this.g.input.mouse.clicked) this.sel = i;
        ui.hot = `menu${i}`;
        ui.cursorKind = 'hand';
        if (it.key && this.g.input.mouse.clicked) {
          this.g.input.eatClick();
          const m = this.g.input.mouse.x - (x + 168);
          if (it.toggle != null) this.change(it.key, 1);
          else this.change(it.key, m < (it.v ?? 0) * 150 ? -1 : 1);
        } else if (it.run && this.t > 0.1 && this.g.input.eatClick()) {
          this.g.audio.play('select', { bus: this.g.audio.ui });
          it.run();
          return;
        }
      }
      const on = this.sel === i && !it.disabled && !locked;
      if (on) ui.rect(x, yy, w, h - 3, '#8a2014', 0.88);
      const color = it.disabled ? '#5f625f' : on ? INK.yellow : INK.white;
      ui.osd(on ? '▶' : ' ', x + 8, yy + 4, { font, color: INK.yellow });
      ui.osd(it.label, x + 28, yy + 4, { font, color });
      if (it.key && it.toggle == null) {
        const bx = x + 168;
        for (let k = 0; k < 10; k++) ui.rect(bx + k * 15, yy + 6, 12, 11, k < Math.round(it.v * 10) ? (on ? INK.yellow : '#cfcabb') : '#2b2725');
        ui.osd(it.text, bx + 160, yy + 5, { font: FONT.body, color });
      } else if (it.toggle != null) ui.osd(it.toggle ? '켬' : '끔', x + 168, yy + 4, { font, color: it.toggle ? INK.yellow : '#9a9686' });
    });
  }

  // ───────── 손가락으로 고르기 ─────────

  /** 단추 하나씩의 글과 할 일. 세로로 들면 TouchPad 가 화면 아래에, 가로로 들면 bigRows 가 화면 안에 놓는다 */
  touchRows() {
    if (this.ask) return [{ t: this.ask.yes, run: () => this.ask?.run() }, { t: '그만둔다', run: () => this.up() }];
    const { audio } = this.g;
    return this.list().map((it) => {
      if (it.key) return { t: it.label, v: it.toggle == null ? it.text : it.toggle ? '켬' : '끔', step: it.toggle == null, run: (d) => this.change(it.key, d) };
      return {
        t: it.label,
        off: !!it.disabled,
        run: () => {
          if (this.t < 0.15) return;
          audio.play('select', { bus: audio.ui });
          it.run();
        },
      };
    });
  }

  bigRows(ui, x, y, w, h) {
    if (this.ask) return;
    const font = ui.big ? FONT.h3 : FONT.talk;
    const bh = h - 6;
    this.touchRows().forEach((r, i) => {
      const yy = y + i * h;
      const id = `menu${i}`;
      if (r.step) {
        const bw = 58;
        ui.osd(r.t, x + 9, yy + (bh - 20) / 2, { font, color: INK.white });
        ui.osd(r.v, x + w - bw * 2 - 26, yy + (bh - 20) / 2, { font, color: INK.yellow, align: 'right' });
        if (ui.button(`${id}-`, '−', x + w - bw * 2 - 8, yy, bw, bh, { font, quiet: true })) r.run(-1);
        if (ui.button(`${id}+`, '+', x + w - bw, yy, bw, bh, { font, quiet: true })) r.run(1);
        return;
      }
      if (ui.button(id, r.t, x, yy, w, bh, { font, align: 'left', disabled: r.off, quiet: true })) r.run(1);
      if (r.v) ui.osd(r.v, x + w - 14, yy + (bh - 20) / 2, { font, color: INK.yellow, align: 'right' });
    });
  }

  /** 마우스와 가로로 든 휴대폰은 늘어놓는 자리가 다르다 */
  lay(ui, pc, touch) {
    const { input, pad } = this.g;
    if (!input.touch) this.rows(ui, ...pc);
    else if (!pad.tall) this.bigRows(ui, ...touch);
  }

  // ───────── 화면마다 ─────────

  draw(ui) {
    if (!this.screen) return;
    this[`draw_${this.screen}`](ui, ui.big, this.g.input.touch && this.g.pad.tall);
    if (this.ask) this.drawAsk(ui);
  }

  drawAsk(ui) {
    const { touch } = this.g.input;
    const { text, yes } = this.ask;
    ui.dim(0.55);
    if (!touch) {
      ui.panel(140, 178, 360, 124, { alpha: 0.96, line: INK.yellow });
      ui.wrap(text, FONT.talk, 316).forEach((l, i) => ui.text(l, 320, 198 + i * 23, { font: FONT.talk, align: 'center' }));
      if (ui.button('ask-yes', yes, 160, 258, 156, 27, { font: FONT.bold, color: INK.yellow })) this.ask.run();
      else if (ui.button('ask-no', '그만둔다', 326, 258, 156, 27, { font: FONT.bold })) this.ask = null;
      return;
    }
    const { tall } = this.g.pad;
    const font = ui.big ? FONT.h3 : FONT.talk;
    ui.panel(70, 150, 500, tall ? 110 : 184, { alpha: 0.96, line: INK.yellow });
    ui.wrap(text, font, 440).forEach((l, i) => ui.text(l, 320, 176 + i * 30, { font, align: 'center' }));
    if (tall) return;
    if (ui.button('ask-yes', yes, 92, 264, 222, 48, { font, color: INK.yellow })) this.ask.run();
    else if (ui.button('ask-no', '그만둔다', 326, 264, 222, 48, { font })) this.ask = null;
  }

  draw_warn(ui, big) {
    const { touch } = this.g.input;
    const font = big ? FONT.h3 : FONT.talk;
    const lh = big ? 30 : 24;
    ui.dim(1);
    ui.osd('백화빌라 관리사무소', 320, big ? 104 : 128, { font: FONT.h2, align: 'center', color: INK.white });
    ui.rect(260, big ? 142 : 162, 120, 1, INK.red);
    let y = big ? 166 : 184;
    for (const l of WARNING.split('\n')) {
      ui.text(l, 320, y, { font, align: 'center' });
      y += lh;
    }
    ui.text(touch ? '무음 모드를 끄고, 되도록 이어폰을 쓰세요.' : '소리를 켜고, 되도록 헤드폰을 쓰세요.', 320, y + 16, { font, align: 'center', color: INK.dim });
    if (ui.blink(1)) ui.osd('▶ 아무 곳이나 누르면 CCTV 녹화가 재생된다', 320, big ? 326 : 318, { font, align: 'center' });
  }

  draw_title(ui, big, tall) {
    const { touch } = this.g.input;
    const t = this.t;
    const f = big ? FONT.h3 : FONT.body;
    // 골목 카메라에 남은 이 분짜리 녹화를 되풀이해 튼다
    const sec = Math.floor(this.g.time) % 120;
    ui.osd('CAM 4', 26, 22, { font: FONT.h2, color: INK.white });
    ui.osd('정문 앞 골목', 26, big ? 52 : 50, { font: f, color: INK.white });
    ui.osd(`2026-11-12 (목)  21:${58 + Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`, 614, big ? 25 : 24, { font: f, color: INK.white, align: 'right' });
    ui.osd('경비실 녹화분 재생', big ? 588 : 598, big ? 52 : 44, { font: f, color: INK.white, align: 'right' });
    if (ui.blink(0.8)) ui.osd('▶', 614, big ? 52 : 44, { font: f, color: INK.red, align: 'right' });
    // 제목은 녹화가 튄 것처럼 가끔 한 줄이 밀린다
    const slip = Math.sin(t * 2.3) > 0.985 || t < 0.5 ? Math.round((Math.random() - 0.5) * 16) : 0;
    const wide = touch && !tall;
    const y = tall ? 146 : !wide ? 112 : big ? 84 : 92;
    ui.osd('백화빌라', 40 + slip, y, { font: FONT.h0, color: INK.white });
    ui.osd('관리사무소', 42 - slip, y + 58, { font: FONT.h1, color: INK.yellow });
    if (wide && big) ui.osd('BAEKHWA VILLA', 236, y + 74, { font: FONT.h3, color: INK.red });
    else ui.osd('BAEKHWA VILLA', 44, y + 104, { font: FONT.h3, color: INK.red });
    this.lay(ui, [34, 262, 236, 26], big ? [34, 188, 316, 46] : [34, 228, 280, 38]);
    const seen = Endings.seen();
    if (ALL.some((k) => seen[k])) {
      const [x, sy, step] = big ? [358, tall ? 336 : 384, 46] : [440, 384, 34];
      ui.osd('본 엔딩', x, sy, { font: f, color: INK.white });
      this.drawSeen(ui, x + (big ? 84 : 50), sy, step, f);
    }
    // 두 줄로 나뉘는 글은 길이가 비슷하게 꺾는다
    const half = (l) => ui.wrap(l, FONT.h3, ui.measure(l, FONT.h3) > 600 ? 400 : 600);
    const lines = tall && big ? DISCLAIMER.flatMap(half) : DISCLAIMER;
    const [df, lh] = tall && big ? [FONT.h3, 25] : big ? [FONT.talk, 20] : [FONT.small, 15];
    lines.forEach((l, i) => ui.osd(l, 320, 454 - (lines.length - 1) * lh - (big ? 8 : 15) + i * lh, { font: df, color: '#b5b0a0', align: 'center' }));
  }

  drawSeen(ui, x, y, step, font) {
    const seen = Endings.seen();
    // 네 번째는 보기 전까지 이름을 밝히지 않는다
    ALL.forEach((k, i) => ui.osd(`${seen[k] ? '■' : '□'} ${k === 'S' && !seen.S ? '?' : k}`, x + i * step, y, { font, color: seen[k] ? INK.yellow : INK.dim }));
  }

  draw_pause(ui, big, tall) {
    ui.dim(0.62);
    const s = this.g.s;
    const when = s ? `${DAYS[s.day].title}   ${this.g.hud.clockText()}` : '';
    if (tall) {
      ui.osd('일시정지', 320, 180, { font: FONT.h1, color: INK.white, align: 'center' });
      ui.osd(when, 320, 234, { font: FONT.h3, color: INK.white, align: 'center' });
      return;
    }
    ui.osd('일시정지', 26, 22, { font: FONT.h2, color: INK.white });
    ui.osd(when, 26, big ? 54 : 50, { font: big ? FONT.h3 : FONT.body, color: INK.white });
    this.lay(ui, [188, 158, 264, 28], big ? [150, 96, 340, 56] : [170, 110, 300, 46]);
  }

  /** 부르지 않은 외근을 고집했을 때 */
  draw_leave(ui, big, tall) {
    ui.dim(0.72);
    ui.osd(LEAVE.ask, 320, tall ? 214 : big ? 126 : 176, { font: FONT.h2, align: 'center', color: INK.white });
    this.lay(ui, [212, 236, 216, 30], big ? [150, 196, 340, 60] : [180, 230, 280, 48]);
  }

  /** 만든 사람과, 빌려 쓴 것의 저작권 표기 */
  draw_credits(ui, big, tall) {
    ui.dim(this.root === 'title' ? 0.86 : 0.9);
    const { touch } = this.g.input;
    const [h, f, lh] = big ? [FONT.h3, FONT.talk, 21] : [FONT.talk, FONT.body, 17];
    const x = big ? 34 : 78;
    const w = 640 - x * 2;
    let y = big ? 34 : 76;
    ui.osd('크레딧 · 라이선스', x, y, { font: FONT.h2, color: INK.red });
    y += big ? 48 : 46;
    for (const [k, v] of MADE) {
      ui.osd(k, x, y, { font: h, color: INK.dim });
      ui.osd(v, x + (big ? 170 : 124), y, { font: h, color: INK.white });
      y += big ? 29 : 24;
    }
    y += big ? 8 : 12;
    ui.rect(x, y, w, 1, '#6a615a');
    y += big ? 14 : 16;
    for (const l of LICENSES) {
      ui.osd(l.name, x, y, { font: h, color: INK.yellow });
      ui.osd(l.kind, 640 - x, y + (big ? 2 : 1), { font: f, color: INK.white, align: 'right' });
      ui.osd(l.by, x, y + (big ? 24 : 20), { font: f, color: INK.dim });
      ui.osd(l.url, 640 - x, y + (big ? 24 : 20), { font: f, color: INK.dim, align: 'right' });
      y += big ? 52 : 46;
    }
    y += 8;
    for (const l of ui.wrap(OWN_WORK, f, w)) {
      ui.osd(l, x, y, { font: f, color: INK.white });
      y += lh;
    }
    if (touch) this.lay(ui, null, [220, 414, 200, 52]);
    else this.rows(ui, 240, 412, 160, 28);
  }

  draw_fault(ui, big) {
    ui.dim(0.9);
    ui.osd('녹화가 끊겼다', 320, big ? 120 : 150, { font: FONT.h2, align: 'center', color: INK.red });
    ui.text('근무일지에 적힌 마지막 줄부터 이어서 할 수 있다.', 320, big ? 170 : 190, { font: big ? FONT.h3 : FONT.talk, align: 'center' });
    this.lay(ui, [188, 240, 264, 28], [150, 240, 340, 56]);
  }

  draw_settings(ui, big, tall) {
    const { touch } = this.g.input;
    ui.dim(this.root === 'title' ? 0.72 : 0.78);
    if (tall) {
      ui.osd('설정', 320, 200, { font: FONT.h1, color: INK.red, align: 'center' });
      return;
    }
    ui.osd('설정', touch ? 70 : 120, touch ? 56 : 104, { font: FONT.h2, color: INK.red });
    this.lay(ui, [112, 150, 416, 32], [62, 104, 516, 58]);
    if (!touch) ui.osd('← → 로 조절', 120, 362, { font: FONT.body, color: INK.white });
  }

  draw_controls(ui, big, tall) {
    ui.dim(this.root === 'title' ? 0.78 : 0.82);
    if (this.g.input.touch) {
      const font = big ? FONT.h3 : FONT.talk;
      ui.osd('조작 안내', 40, tall ? 44 : 28, { font: FONT.h2, color: INK.red });
      const y0 = tall ? 98 : 72;
      KEYS_TOUCH.forEach(([k, v], i) => {
        const y = y0 + i * 45;
        ui.rect(40, y, 136, 35, '#14100e', 0.95);
        ui.frame(40, y, 136, 35, '#7d756c');
        ui.text(k, 108, y + (big ? 8 : 10), { font, align: 'center' });
        ui.osd(v, 192, y + (big ? 8 : 10), { font, color: INK.white });
      });
      ui.osd('막히면 수칙집과 명부를 펼쳐 대조한다.', 320, y0 + 282, { font, align: 'center', color: INK.yellow });
      ui.osd('통화 중에도 펼칠 수 있다.', 320, y0 + 310, { font, align: 'center', color: INK.yellow });
      this.lay(ui, null, [220, 414, 200, 52]);
      return;
    }
    ui.osd('조작 안내', 60, 62, { font: FONT.h2, color: INK.red });
    const col = (title, list, x) => {
      ui.osd(title, x, 112, { font: FONT.h3, color: INK.yellow });
      list.forEach(([k, v], i) => {
        const y = 146 + i * 27;
        const w = 76;
        ui.rect(x, y, w, 21, '#14100e', 0.95);
        ui.frame(x, y, w, 21, '#7d756c');
        ui.text(k, x + w / 2, y + 5, { font: FONT.bold, align: 'center' });
        ui.osd(v, x + w + 12, y + 5, { font: FONT.body, color: INK.white });
      });
    };
    col('경비실', KEYS_DESK, 60);
    col('외근', KEYS_FIELD, 344);
    ui.osd('막히면 수칙집과 명부를 펼쳐 대조한다. 통화 중에도 펼칠 수 있다.', 320, 374, { font: FONT.body, align: 'center', color: INK.white });
    this.rows(ui, 240, 400, 160, 28);
  }

  /** 그동안의 근무를 한 장에 묶은 기록. 끝맺음에 따라 찍힌 고무인이 다르다 */
  report() {
    const s = this.g.s;
    const count = (v) => Object.values(s.rules).filter((x) => x === v).length;
    const rows = [
      ['지킨 수칙', `${count(true)}조`],
      ['어긴 수칙', `${count(false)}조`],
      ['받은 일당', `${s.pay.toLocaleString('ko-KR')}원`],
      ['남은 사람', [s.f.savedYun && '윤서진', s.f.savedOh && '오태민'].filter(Boolean).join(', ') || '없음'],
    ];
    const p = new Sheet(340, 172, 'slip', 70);
    p.t('야간 근무 기록', 16, 13, { font: FONT.h3 });
    p.t(`${DAYS[1].year} ~ ${DAYS[s.day].year.slice(6)}`, 324, 21, { font: FONT.small, align: 'right', color: PEN.gray });
    p.line(14, 40, 312, PEN.black, 0.9, 2);
    rows.forEach(([k, v], i) => {
      const y = 42 + i * 29;
      p.t(k, 22, y + 9, { font: FONT.bold });
      p.hand(v, 106, y + 7);
      p.line(14, y + 29, 312, PEN.black, i === 3 ? 0.9 : 0.35);
    });
    p.vline(94, 40, 118, PEN.black, 0.5);
    p.mark(STAMPS[this.data.id], 242, 92, 74, 42, { font: FONT.h2, tilt: 0.09 });
    return p.c;
  }

  draw_result(ui, big, tall) {
    const { id, title } = this.data;
    const paper = (this.data.paper ??= this.report());
    const [y, k, py] = tall ? [36, 1.6, 134] : big ? [20, 1.25, 104] : [40, 1, 122];
    ui.dim(1);
    ui.osd(id === 'S' ? 'SECRET ENDING' : `ENDING ${id}`, 320, y, { font: FONT.h3, align: 'center', color: INK.red });
    ui.osd(title, 320, y + 26, { font: FONT.h1, align: 'center', color: 'BS'.includes(id) ? INK.yellow : INK.white });
    ui.at(k, 320 - 170 * k, py, () => ui.sheet(paper, 0, 0));
    this.lay(ui, [208, 314, 224, 28], big ? [170, 336, 300, 48] : [190, 312, 260, 44]);
    const font = big ? FONT.h3 : FONT.body;
    const step = big ? 56 : 40;
    this.drawSeen(ui, 320 - step * 2 + 6, tall ? 432 : big ? 442 : this.g.input.touch ? 416 : 392, step, font);
  }
}
