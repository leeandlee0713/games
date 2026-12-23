import { FONT, INK } from '../engine/UICanvas.js';
import { store } from '../engine/store.js';
import { DISCLAIMER, WARNING, DAYS } from '../data/ScenarioData.js';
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

/** 타이틀, 일시정지, 설정, 조작 안내, 엔딩 결과. 전부 비디오 화면 표시(OSD)처럼 그린다 */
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
    this.items = [];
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
    if (this.root === 'pause') this.close();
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
    g.audio.play('tapeStop', { gain: 0.6 });
    g.run(() => g.director.play(state));
  }

  list() {
    const { g } = this;
    const saved = Director.saved();
    const resume = () => this.start(Director.saved());
    const full = {
      label: document.fullscreenElement ? '창 모드로' : '전체 화면',
      run: () => {
        if (document.fullscreenElement) document.exitFullscreen?.();
        else document.documentElement.requestFullscreen?.()?.catch?.(() => {});
      },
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
        ];
      case 'pause':
        return [
          { label: '계속', run: () => this.close() },
          { label: '마지막 지점부터 다시', disabled: !saved, run: resume },
          { label: '조작 안내', run: () => this.sub('controls') },
          { label: '설정', run: () => this.sub('settings') },
          full,
          { label: '타이틀로', run: title },
        ];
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
          { label: '마우스 감도', key: 'sens', v: (s.sens - 0.3) / 2, text: s.sens.toFixed(1) },
          { label: '화면 노이즈', key: 'strength', v: s.strength, text: `${Math.round(s.strength * 100)}` },
          { label: '번쩍임 줄이기', key: 'calm', toggle: s.calm },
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
      if (on) ui.rect(x, yy, w, h - 3, '#16348c', 0.86);
      const color = it.disabled ? '#5f625f' : on ? INK.yellow : INK.white;
      ui.osd(on ? '▶' : ' ', x + 8, yy + 4, { font, color: INK.yellow });
      ui.osd(it.label, x + 28, yy + 4, { font, color });
      if (it.key && it.toggle == null) {
        const bx = x + 168;
        for (let k = 0; k < 10; k++) ui.rect(bx + k * 15, yy + 6, 12, 11, k < Math.round(it.v * 10) ? (on ? INK.yellow : '#cfcabb') : '#23272c');
        ui.osd(it.text, bx + 160, yy + 5, { font: FONT.body, color });
      } else if (it.toggle != null) ui.osd(it.toggle ? '켬' : '끔', x + 168, yy + 4, { font, color: it.toggle ? INK.yellow : '#9a9686' });
    });
  }

  draw(ui) {
    if (!this.screen) return;
    this[`draw_${this.screen}`](ui);
    if (this.ask) this.drawAsk(ui);
  }

  drawAsk(ui) {
    ui.dim(0.55);
    ui.panel(140, 178, 360, 124, { fill: '#0b1020', alpha: 0.96, line: INK.yellow });
    ui.wrap(this.ask.text, FONT.talk, 316).forEach((l, i) => ui.text(l, 320, 198 + i * 23, { font: FONT.talk, align: 'center' }));
    if (ui.button('ask-yes', this.ask.yes, 160, 258, 156, 27, { font: FONT.bold, color: INK.yellow })) this.ask.run();
    else if (ui.button('ask-no', '그만둔다', 326, 258, 156, 27, { font: FONT.bold })) this.ask = null;
  }

  draw_warn(ui) {
    ui.dim(1);
    ui.osd('백화빌라 관리사무소', 320, 128, { font: FONT.h2, align: 'center', color: INK.white });
    ui.rect(260, 162, 120, 1, INK.red);
    WARNING.split('\n').forEach((l, i) => ui.text(l, 320, 184 + i * 24, { font: FONT.talk, align: 'center' }));
    ui.text('소리를 켜고, 되도록 헤드폰을 쓰세요.', 320, 248, { font: FONT.talk, align: 'center', color: INK.dim });
    if (ui.blink(1)) ui.osd('▶ 아무 곳이나 누르면 테이프가 돌아간다', 320, 318, { font: FONT.talk, align: 'center' });
  }

  draw_title(ui) {
    const t = this.t;
    ui.osd('PLAY ▶', 26, 22, { font: FONT.h2, color: INK.white });
    const c = Math.floor(this.g.time);
    ui.osd(`SP  0:${String(Math.floor(c / 60) % 60).padStart(2, '0')}:${String(c % 60).padStart(2, '0')}`, 26, 50, { font: FONT.body, color: INK.white });
    ui.osd('2026. 11. 12.  PM 9:58', 614, 24, { font: FONT.body, color: INK.white, align: 'right' });
    // 제목은 테이프가 씹힌 것처럼 가끔 한 줄이 밀린다
    const slip = Math.sin(t * 2.3) > 0.985 || t < 0.5 ? Math.round((Math.random() - 0.5) * 16) : 0;
    ui.osd('백화빌라', 40 + slip, 112, { font: FONT.h0, color: INK.white });
    ui.osd('관리사무소', 42 - slip, 170, { font: FONT.h1, color: INK.yellow });
    ui.osd('BAEKHWA VILLA', 44, 216, { font: FONT.h3, color: INK.blue });
    this.rows(ui, 34, 262, 236, 26);
    const seen = Endings.seen();
    const n = ['A', 'B', 'C'].filter((k) => seen[k]).length;
    if (n) {
      ui.osd('본 엔딩', 466, 384, { font: FONT.body, color: INK.white });
      ['A', 'B', 'C'].forEach((k, i) => ui.osd(`${seen[k] ? '■' : '□'} ${k}`, 516 + i * 36, 384, { font: FONT.body, color: seen[k] ? INK.yellow : INK.dim }));
    }
    DISCLAIMER.forEach((l, i) => ui.osd(l, 320, 424 + i * 15, { font: FONT.small, color: '#b5b0a0', align: 'center' }));
  }

  draw_pause(ui) {
    ui.dim(0.62);
    ui.osd('PAUSE', 26, 22, { font: FONT.h2, color: INK.white });
    if (this.g.s) ui.osd(`${DAYS[this.g.s.day].title}   ${this.g.hud.clockText()}`, 26, 50, { font: FONT.body, color: INK.white });
    this.rows(ui, 188, 158, 264, 28);
  }

  draw_fault(ui) {
    ui.dim(0.9);
    ui.osd('테이프가 끊겼다', 320, 150, { font: FONT.h2, align: 'center', color: INK.red });
    ui.text('마지막으로 저장된 지점부터 이어서 할 수 있다.', 320, 190, { font: FONT.talk, align: 'center' });
    this.rows(ui, 188, 240, 264, 28);
  }

  draw_settings(ui) {
    ui.dim(this.root === 'title' ? 0.72 : 0.78);
    ui.osd('설정', 120, 104, { font: FONT.h2, color: INK.blue });
    this.rows(ui, 112, 150, 416, 32);
    ui.osd('← → 로 조절', 120, 334, { font: FONT.body, color: INK.white });
  }

  draw_controls(ui) {
    ui.dim(this.root === 'title' ? 0.78 : 0.82);
    ui.osd('조작 안내', 60, 62, { font: FONT.h2, color: INK.blue });
    const col = (title, list, x) => {
      ui.osd(title, x, 112, { font: FONT.h3, color: INK.yellow });
      list.forEach(([k, v], i) => {
        const y = 146 + i * 27;
        const w = 76;
        ui.rect(x, y, w, 21, '#10151c', 0.95);
        ui.frame(x, y, w, 21, '#6f7a86');
        ui.text(k, x + w / 2, y + 5, { font: FONT.bold, align: 'center' });
        ui.osd(v, x + w + 12, y + 5, { font: FONT.body, color: INK.white });
      });
    };
    col('경비실', KEYS_DESK, 60);
    col('외근', KEYS_FIELD, 344);
    ui.osd('막히면 수칙집과 명부를 펼쳐 대조한다. 통화 중에도 펼칠 수 있다.', 320, 352, { font: FONT.body, align: 'center', color: INK.white });
    this.rows(ui, 240, 384, 160, 28);
  }

  draw_result(ui) {
    const { id, title } = this.data;
    const s = this.g.s;
    ui.dim(1);
    ui.osd(`ENDING ${id}`, 320, 92, { font: FONT.h3, align: 'center', color: INK.blue });
    ui.osd(title, 320, 120, { font: FONT.h1, align: 'center', color: id === 'B' ? INK.yellow : INK.white });
    ui.rect(260, 168, 120, 1, INK.red);
    const kept = Object.values(s.rules).filter((v) => v === true).length;
    const broke = Object.values(s.rules).filter((v) => v === false).length;
    const rows = [
      ['지킨 수칙', `${kept}조`],
      ['어긴 수칙', `${broke}조`],
      ['받은 일당', `${s.pay.toLocaleString('ko-KR')}원`],
      ['남은 사람', s.f.savedYun || (s.f.freed && !s.f.yunTaken) ? '202호 윤서진과 함께' : s.f.savedOh ? '오태민과 함께' : '없음'],
    ];
    rows.forEach(([k, v], i) => {
      ui.text(k, 226, 188 + i * 24, { font: FONT.talk, color: INK.dim });
      ui.text(v, 414, 188 + i * 24, { font: FONT.talk, align: 'right' });
    });
    this.rows(ui, 208, 306, 224, 28);
    const seen = Endings.seen();
    ['A', 'B', 'C'].forEach((k, i) => ui.osd(`${seen[k] ? '■' : '□'} ${k}`, 272 + i * 40, 392, { font: FONT.body, color: seen[k] ? INK.yellow : INK.dim }));
  }
}
