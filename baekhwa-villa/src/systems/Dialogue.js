import { FONT, INK } from '../engine/UICanvas.js';
import { WHO } from '../data/ScenarioData.js';

const LINES = {
  phone: { head: '전화', noise: 0.16, phone: true },
  door: { head: '인터폰  현관', noise: 0.24, phone: true },
  101: { head: '인터폰  101호', noise: 0.2, phone: true },
  202: { head: '인터폰  202호', noise: 0.36, phone: true },
  404: { head: '인터폰  404호', noise: 0.7, phone: true },
  face: { head: '', noise: 0, phone: false },
};

const PAUSE = { '.': 0.2, ',': 0.09, '…': 0.24, '?': 0.2, '!': 0.18, '\n': 0.2 };
const BOX = { x: 42, y: 344, w: 556, h: 104 };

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
    return this.g.flow.until(() => this.done);
  }

  /** list 는 함수다. 통화 중에 새 단서를 찾으면 선택지가 그 자리에서 늘어난다 */
  async choose(list) {
    this.list = list;
    this.choices = list();
    this.pick = null;
    this.sel = this.g.ui.cursor ? -1 : 0;
    this.age = 0;
    await this.g.flow.until(() => this.pick);
    const c = this.pick;
    this.choices = this.list = null;
    return c;
  }

  /** 대사창이 가리고 있는 자리인가 */
  covers(m) {
    return this.active && m.y > BOX.y - 14 && m.y < BOX.y + BOX.h && m.x > BOX.x && m.x < BOX.x + BOX.w;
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
    if (this.typing) {
      this.hold -= dt;
      while (this.hold <= 0 && this.typing) {
        const ch = this.full[this.n++];
        this.hold += 0.03 + (PAUSE[ch] ?? 0);
        if (ch.trim()) {
          g.audio.play('type', { bus: g.audio.ui, gain: 0.55 });
          const v = WHO[this.who]?.voice;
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
    const { x, y, w, h } = BOX;
    ui.panel(x, y, w, h, { fill: '#05080d', alpha: 0.86, line: '#7c8a99' });
    ui.rect(x + 1, y + 1, w - 2, 2, '#2d5bd0', 0.85);
    const name = WHO[this.who]?.name ?? '';
    if (name) {
      const tw = ui.measure(name, FONT.bold) + 22;
      ui.rect(x + 12, y - 13, tw, 20, '#1d3f9c');
      ui.frame(x + 12, y - 13, tw, 20, '#8fb1ff', 0.8);
      ui.text(name, x + 23, y - 9, { font: FONT.bold, color: INK.yellow });
      const head = this.line?.head;
      if (head) ui.text(head, x + 24 + tw, y - 9, { font: FONT.small, color: INK.blue });
    }
    const lines = ui.wrap(this.full, FONT.talk, w - 44);
    let left = this.typing ? this.n : 1e9;
    const top = y + (lines.length > 3 ? 11 : 17);
    const lh = lines.length > 3 ? 21 : 25;
    let used = 0;
    for (let i = 0; i < lines.length; i++) {
      const s = lines[i].slice(0, Math.max(0, left - used));
      if (s) ui.text(s, x + 22, top + i * lh, { font: FONT.talk, color: this.who === 'sys' ? '#c9c6b8' : INK.white });
      used += lines[i].length + 1;
    }
    if (!this.choices) {
      if (!this.typing && ui.blink(1.8)) ui.text('▼', x + w - 26, y + h - 20, { font: FONT.body, color: INK.yellow });
      return;
    }
    const cs = this.choices;
    const rh = 27;
    const cw = 432;
    const cx = x + w - cw;
    let cy = y - 24 - cs.length * rh;
    for (let i = 0; i < cs.length; i++) {
      const sel = this.sel === i;
      if (live && ui.button(`choice${i}`, `${i + 1}  ${cs[i].t}`, cx, cy, cw, rh - 3, { align: 'left', selected: sel, alpha: 0.9 }) && this.age > 0.25) this.take(i);
      else if (!live) ui.button(`choice${i}`, `${i + 1}  ${cs[i].t}`, cx, cy, cw, rh - 3, { align: 'left', disabled: true, alpha: 0.9 });
      cy += rh;
    }
  }

  drawMemo(ui) {
    if (!this.active || !this.memo) return;
    // 통화하는 동안에는 날짜와 시각 자리에 메모지가 붙는다
    const str = this.memo.join('    ');
    const w = ui.measure(str, FONT.body) + 92;
    const x = 26;
    ui.rect(x, 18, w, 20, '#d8c96a', 0.96);
    ui.rect(x, 18, 66, 20, '#8d2a1e');
    ui.text('통화 메모', x + 8, 22, { font: FONT.small, color: '#fff3d6', shadow: false });
    ui.text(str, x + 78, 22, { font: FONT.body, color: '#241c0a', shadow: false });
  }
}
