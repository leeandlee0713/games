import { FONT, INK } from '../engine/UICanvas.js';
import { WHO, voiceOf } from '../data/ScenarioData.js';

const LINES = {
  phone: { head: '전화', noise: 0.16, phone: true },
  door: { head: '인터폰  현관', noise: 0.24, phone: true },
  101: { head: '인터폰  101호', noise: 0.2, phone: true },
  202: { head: '인터폰  202호', noise: 0.36, phone: true },
  301: { head: '인터폰  301호', noise: 0.28, phone: true },
  401: { head: '인터폰  401호', noise: 0.7, phone: true },
  '000': { head: '내선  000', noise: 0.6, phone: true },
  knock: { head: '경비실 문', noise: 0, phone: false },
  face: { head: '', noise: 0, phone: false },
};

const PAUSE = { '.': 0.2, ',': 0.09, '…': 0.24, '?': 0.2, '!': 0.18, '\n': 0.2 };
const BOX = { x: 42, y: 344, w: 556, h: 104 };
// 휴대폰에서는 글씨를 키우고 상자를 넓힌다
const WIDE = { x: 22, y: 352, w: 596, h: 108 };

/** 타자기처럼 찍히는 대사와 선택지. 통화 중에도 수칙집·명부·CCTV를 열어 대조할 수 있다. */
export class Dialogue {
  constructor(g) {
    this.g = g;
    this.reset();
  }

  reset() {
    this.active = false;
    this.line = null;
    this.who = 'sys';
    this.full = '';
    this.n = 0;
    this.hold = 0;
    this.done = true;
    this.choices = null;
    this.list = null;
    this.pick = null;
    this.sel = 0;
    this.age = 0;
    this.memo = null;
    this.mute = 0;
    this.auto = null;
    this.g.audio.loop('line', 0);
  }

  open(line, memo = null, noise = null) {
    this.active = true;
    this.memo = memo;
    this.setLine(line, noise);
    this.full = '';
    this.choices = null;
  }

  setLine(line, noise = null) {
    this.line = LINES[line] ?? LINES.face;
    const k = noise ?? this.line.noise;
    this.noise = k;
    this.g.audio.loop('line', k, { bus: this.g.audio.sfx, fade: 0.2 });
  }

  close() {
    const wasPhone = this.line?.phone;
    this.reset();
    if (wasPhone) this.g.audio.play('hangup', { gain: 0.7 });
  }

  say(who, text) {
    this.who = who;
    this.full = text;
    this.n = 0;
    this.hold = 0;
    this.age = 0;
    this.done = false;
    this.choices = null;
    this.auto = null;
    return this.g.flow.until(() => this.done);
  }

  /** 누르지 않아도 sec 초 뒤에 지나가는 말. 전화에 섞여 든 소리에 쓴다 */
  pass(who, text, sec) {
    const r = this.say(who, text);
    this.n = text.length;
    this.auto = sec;
    return r;
  }

  /** list 는 함수다. 통화 중에 새 단서를 찾으면 선택지가 그 자리에서 늘어난다 */
  async choose(list) {
    this.list = list;
    this.choices = list();
    this.pick = null;
    this.sel = this.g.ui.cursor || this.g.input.touch ? -1 : 0;
    this.age = 0;
    await this.g.flow.until(() => this.pick);
    const c = this.pick;
    this.choices = this.list = null;
    return c;
  }

  get box() {
    return this.g.ui.big ? WIDE : BOX;
  }

  /** 통화 메모지가 화면 위쪽에서 차지하는 높이. 작은 화면에서는 그 아래로 다른 글을 내린다 */
  get memoEnd() {
    return this.active && this.memo ? (this.g.ui.big ? 32 + this.memo.length * 27 : 44) : 0;
  }

  /** 대사창이 가리고 있는 자리인가 */
  covers(m) {
    const { x, y, w, h } = this.box;
    return this.active && m.y > y - 14 && m.y < y + h && m.x > x && m.x < x + w;
  }

  get typing() {
    return this.n < this.full.length;
  }

  update(dt, live) {
    if (!this.active) return;
    this.age += dt;
    const g = this.g;
    const inp = g.input;
    if (this.mute > 0) {
      this.mute -= dt;
      return;
    }
    if (this.auto != null) {
      this.auto -= dt;
      if (this.auto <= 0) {
        this.auto = null;
        this.done = true;
      }
      return;
    }
    if (this.typing) {
      this.hold -= dt;
      while (this.hold <= 0 && this.typing) {
        const ch = this.full[this.n++];
        this.hold += 0.03 + (PAUSE[ch] ?? 0);
        if (ch.trim()) {
          g.audio.play('type', { bus: g.audio.ui, gain: 0.55 });
          const v = voiceOf(this.who, g.s);
          if (v && this.n % 2 === 0) g.audio.talk(v, { phone: !!this.line?.phone });
        }
      }
    }
    if (!live) return;
    // 단추나 책 위에서 누른 것은 대사를 넘기려는 뜻이 아니다
    const go = inp.eat('Space', 'Enter', 'KeyE') || (!this.choices && g.ui.hot == null && inp.eatClick());
    if (!this.choices) {
      if (go && this.age > 0.12) {
        if (this.typing) this.n = this.full.length;
        else if (!this.done) {
          this.done = true;
          g.audio.play('tick', { bus: g.audio.ui });
        }
      }
      return;
    }
    const now = this.list();
    if (now.length !== this.choices.length) {
      this.choices = now;
      this.age = 0;
      g.audio.play('carriage', { bus: g.audio.ui });
    }
    const n = this.choices.length;
    for (let i = 0; i < n; i++) if (inp.eat(`Digit${i + 1}`, `Numpad${i + 1}`)) return this.take(i);
    if (inp.eat('ArrowUp', 'KeyW') || inp.mouse.wheel < 0) {
      this.sel = this.sel < 0 ? n - 1 : (this.sel + n - 1) % n;
      g.audio.play('tick', { bus: g.audio.ui });
    }
    if (inp.eat('ArrowDown', 'KeyS') || inp.mouse.wheel > 0) {
      this.sel = (this.sel + 1) % n;
      g.audio.play('tick', { bus: g.audio.ui });
    }
    if (inp.mouse.moved && g.ui.cursor) this.sel = -1;
    if (go && this.sel >= 0 && this.age > 0.2) this.take(this.sel);
    else if (!g.ui.cursor && this.sel >= 0 && this.age > 0.2 && inp.eatClick()) this.take(this.sel);
  }

  take(i) {
    // 한 번 고르면 끝이다. 같은 순간에 두 번 눌러도 처음 것만 남는다
    if (this.pick) return;
    this.pick = this.choices[i];
    this.g.audio.play('select', { bus: this.g.audio.ui });
  }

  draw(ui, live) {
    if (!this.active || (!this.full && !this.choices)) return;
    const { x, y, w, h } = this.box;
    const { big } = ui;
    ui.panel(x, y, w, h, { fill: '#0a0605', alpha: 0.87, line: '#8d8175' });
    ui.rect(x + 1, y + 1, w - 2, 2, '#c0341f', 0.9);
    const name = WHO[this.who]?.name ?? '';
    if (name) {
      const font = big ? FONT.h3 : FONT.bold;
      const tw = ui.measure(name, font) + 22;
      const th = big ? 29 : 20;
      const ty = y - (big ? 21 : 13);
      ui.rect(x + 12, ty, tw, th, '#7d1b10');
      ui.frame(x + 12, ty, tw, th, '#e08a74', 0.8);
      ui.text(name, x + 23, ty + 4, { font, color: INK.yellow });
      const head = this.line?.head;
      if (head) ui.text(head, x + 24 + tw, ty + (big ? 5 : 4), { font: big ? FONT.talk : FONT.small, color: INK.red });
    }
    const font = big ? FONT.h3 : FONT.talk;
    const lines = ui.wrap(this.full, font, w - (big ? 36 : 44));
    const tight = lines.length > (big ? 2 : 3);
    let left = this.typing ? this.n : 1e9;
    const top = y + (tight ? 11 : 17) + (big ? 5 : 0);
    const lh = big ? (tight ? 28 : 36) : tight ? 21 : 25;
    let used = 0;
    const color = this.who === 'sys' ? '#c9c6b8' : this.who === 'chant' ? '#ff9a86' : INK.white;
    const jolt = this.auto != null && Math.random() < 0.35 ? Math.round((Math.random() - 0.5) * 14) : 0;
    for (let i = 0; i < lines.length; i++) {
      const s = lines[i].slice(0, Math.max(0, left - used));
      if (s) ui.text(s, x + (big ? 18 : 22) + jolt, top + i * lh, { font, color });
      used += lines[i].length + 1;
    }
    if (!this.choices) {
      if (!this.typing && this.auto == null && ui.blink(1.8)) ui.text('▼', x + w - 26, y + h - 20, { font: FONT.body, color: INK.yellow });
      return;
    }
    // 세로로 든 휴대폰에서는 선택지가 화면 아래 단추로 나온다
    if (this.g.pad.tall) return;
    const cs = this.choices;
    const { touch } = this.g.input;
    const rh = big ? Math.min(58, Math.floor(212 / cs.length)) : touch ? 42 : 27;
    const cw = big ? w - 24 : touch ? 500 : 432;
    const cx = x + w - cw;
    const o = { align: 'left', alpha: 0.9, font: big ? FONT.h3 : touch ? FONT.talk : FONT.body };
    let cy = y - (big ? 32 : 24) - cs.length * rh;
    for (let i = 0; i < cs.length; i++) {
      const sel = this.sel === i;
      const label = touch ? cs[i].t : `${i + 1}  ${cs[i].t}`;
      const ch = rh - (touch ? 6 : 3);
      if (live && ui.button(`choice${i}`, label, cx, cy, cw, ch, { ...o, selected: sel }) && this.age > 0.25) this.take(i);
      else if (!live) ui.button(`choice${i}`, label, cx, cy, cw, ch, { ...o, disabled: true });
      cy += rh;
    }
  }

  drawMemo(ui) {
    if (!this.active || !this.memo) return;
    // 통화하는 동안에는 날짜와 시각 자리에 메모지가 붙는다
    if (ui.big) {
      const w = Math.max(...this.memo.map((l) => ui.measure(l, FONT.h3))) + 38;
      const h = this.memo.length * 27 + 11;
      ui.rect(20, 14, w, h, '#d8c96a', 0.96);
      ui.rect(20, 14, 10, h, '#8d2a1e');
      this.memo.forEach((l, i) => ui.text(l, 42, 22 + i * 27, { font: FONT.h3, color: '#241c0a', shadow: false }));
      return;
    }
    const str = this.memo.join('    ');
    const w = ui.measure(str, FONT.body) + 92;
    const x = 26;
    ui.rect(x, 18, w, 20, '#d8c96a', 0.96);
    ui.rect(x, 18, 66, 20, '#8d2a1e');
    ui.text('통화 메모', x + 8, 22, { font: FONT.small, color: '#fff3d6', shadow: false });
    ui.text(str, x + 78, 22, { font: FONT.body, color: '#241c0a', shadow: false });
  }
}
