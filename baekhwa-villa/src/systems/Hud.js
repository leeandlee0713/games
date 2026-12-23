import { FONT, INK } from '../engine/UICanvas.js';
import { WHO } from '../data/ScenarioData.js';

/** 날짜·시각, 의심도, 목표, 자막, 위반 통보서처럼 모드와 상관없이 뜨는 것들 */
export class Hud {
  constructor(g) {
    this.g = g;
    this.reset();
  }

  reset() {
    this.objective = null;
    this.objAge = 0;
    this.tasks = null;
    this.hint = null;
    this.alarm = null;
    this.subs = [];
    this.slips = [];
    this.susShown = this.g.s?.suspicion ?? 20;
    this.susPulse = 0;
    this.cover = 0;
    this.card = null;
    this.black = null;
  }

  setObjective(t) {
    if (t === this.objective) return;
    this.objective = t;
    this.objAge = 0;
    if (t) this.g.audio.play('carriage', { bus: this.g.audio.ui, gain: 0.7 });
  }

  /** 화면 아래에 잠깐 뜨는 글. 말하는 사람이 있으면 목소리도 낸다 */
  sub(text, sec = null, who = null) {
    this.subs = [{ text, who, n: 0, hold: 0, left: sec ?? 1.6 + text.length * 0.075 }];
  }

  slip(o) {
    this.slips.push({ ...o, t: 0 });
    this.g.audio.play('violation', { gain: 0.7 });
    this.g.audio.play('dot', { gain: 0.5, delay: 0.25 });
    this.g.audio.play('dot', { gain: 0.5, delay: 0.42 });
    this.g.audio.play('stamp', { gain: 0.9, delay: 0.85 });
  }

  update(dt) {
    this.objAge += dt;
    const s = this.g.s;
    if (s) {
      const d = s.suspicion - this.susShown;
      if (Math.abs(d) > 0.1) {
        this.susShown += Math.sign(d) * Math.min(Math.abs(d), dt * 16);
        this.susPulse = d > 0 ? 1 : 0.4;
      } else this.susPulse = Math.max(0, this.susPulse - dt * 0.8);
    }
    const u = this.subs[0];
    if (u) {
      if (u.n < u.text.length) {
        u.hold -= dt;
        while (u.hold <= 0 && u.n < u.text.length) {
          const ch = u.text[u.n++];
          u.hold += 0.034 + ('.…?,'.includes(ch) ? 0.13 : 0);
          if (ch.trim()) {
            if (u.who && WHO[u.who]?.voice) {
              if (u.n % 2 === 0) this.g.audio.talk(WHO[u.who].voice, { phone: false });
            } else this.g.audio.play('type', { bus: this.g.audio.ui, gain: 0.35 });
          }
        }
      } else {
        u.left -= dt;
        if (u.left <= 0) this.subs.shift();
      }
    }
    if (this.slips[0]) {
      this.slips[0].t += dt;
      if (this.slips[0].t > 4.6) this.slips.shift();
    }
    if (this.card) this.card.t += dt;
  }

  // ───────── 그리기 ─────────

  clockText() {
    const m = ((Math.floor(this.g.s.clock) % 1440) + 1440) % 1440;
    const h = Math.floor(m / 60);
    const ap = h < 12 ? 'AM' : 'PM';
    return `${ap} ${String(h % 12 === 0 ? 12 : h % 12)}:${String(m % 60).padStart(2, '0')}`;
  }

  dateText() {
    const s = this.g.s;
    const day = s.day + (s.clock >= 1440 ? 1 : 0);
    return `11/${11 + day} (${'목금토일'[day - 1]})`;
  }

  drawTop(ui) {
    if (!this.g.dlg.memo) {
      ui.osd(this.dateText(), 26, 20, { font: FONT.body, color: INK.white });
      ui.osd(this.clockText(), 106, 20, { font: FONT.body, color: INK.white });
    }
    this.drawSuspicion(ui, 614, 19);
  }

  drawSuspicion(ui, right, y) {
    const v = this.susShown;
    const shake = this.susPulse > 0.3 ? Math.round(Math.sin(this.g.time * 60) * this.susPulse * 1.6) : 0;
    let x = right - 5 * 16 + shake;
    ui.osd('의심', x - 30, y + 2, { font: FONT.small, color: this.susPulse > 0.2 ? INK.red : INK.dim });
    for (let i = 0; i < 5; i++) {
      const k = Math.max(0, Math.min(1, (v - i * 20) / 20));
      ui.rect(x, y, 14, 14, '#0a0c10', 0.8);
      ui.frame(x, y, 14, 14, '#4b525c', 0.9);
      if (k > 0) ui.rect(x + 1, y + 13 - Math.round(12 * k), 12, Math.round(12 * k), i >= 3 ? '#b3301f' : '#d9d4c4', 0.92);
      if (k > 0.5) ui.text('白', x + 1, y + 1, { font: FONT.body, color: i >= 3 ? '#ffe9d9' : '#1b1a16', shadow: false });
      x += 16;
    }
  }

  drawObjective(ui) {
    if (this.tasks) {
      let y = 44;
      for (const t of this.tasks) {
        if (t.hidden) continue;
        const color = t.done ? '#7c7a6e' : t.alt ? INK.blue : INK.yellow;
        ui.osd(`${t.done ? '■' : '□'} ${t.t}`, 26, y, { font: FONT.body, color });
        if (t.done) ui.rect(40, y + 7, ui.measure(t.t, FONT.body), 1, '#7c7a6e');
        y += 18;
      }
      return;
    }
    if (!this.objective) return;
    const a = Math.min(1, this.objAge * 2);
    const n = Math.floor(this.objAge * 30);
    ui.osd(`▶ ${this.objective.slice(0, n)}`, 26, 44, { font: FONT.body, color: this.objAge < 2 && !ui.blink(4) ? INK.white : INK.yellow, alpha: a });
  }

  /** 시설 이상 알림 */
  drawAlarm(ui, y = 20) {
    if (!this.alarm) return;
    const t = `시설 알림   ${this.alarm}`;
    const w = ui.measure(t, FONT.bold) + 28;
    const on = ui.blink(1.4);
    ui.rect(320 - w / 2, y, w, 20, on ? '#8f1d10' : '#3a0f0a', 0.92);
    ui.frame(320 - w / 2, y, w, 20, '#ff7a55', 0.8);
    ui.text(t, 320, y + 4, { font: FONT.bold, color: on ? '#fff2cf' : '#d9a893', align: 'center' });
  }

  drawHint(ui, y = 48) {
    if (!this.hint) return;
    const w = ui.measure(this.hint, FONT.body) + 30;
    ui.rect(320 - w / 2, y, w, 22, '#0c1d4d', 0.88);
    ui.frame(320 - w / 2, y, w, 22, ui.blink(1.2) ? INK.yellow : '#50649c');
    ui.text(this.hint, 320, y + 5, { font: FONT.body, color: INK.yellow, align: 'center' });
  }

  drawSubs(ui, y = 398) {
    const u = this.subs[0];
    if (!u) return;
    const name = u.who ? WHO[u.who]?.name : null;
    const lines = ui.wrap(u.text, FONT.talk, 520);
    const fade = Math.min(1, u.left * 3);
    let left = u.n;
    let yy = y - (lines.length - 1) * 11;
    const w = Math.max(...lines.map((l) => ui.measure(l, FONT.talk))) + 28;
    ui.rect(320 - w / 2, yy - 7, w, lines.length * 22 + 9, '#000', 0.6 * fade);
    if (name) ui.osd(name, 320, yy - 23, { font: FONT.body, color: INK.blue, align: 'center', alpha: fade });
    for (const l of lines) {
      const s = l.slice(0, Math.max(0, left));
      if (s) ui.text(s, 320 - ui.measure(l, FONT.talk) / 2, yy, { font: FONT.talk, alpha: fade });
      left -= l.length + 1;
      yy += 22;
    }
  }

  drawSlip(ui, y = 288) {
    const s = this.slips[0];
    if (!s) return;
    const e = (t) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
    const k = e(s.t / 0.35) * (1 - e((s.t - 4.1) / 0.4));
    const w = 214;
    const h = 112;
    const x = 640 - (w + 18) * k;
    ui.rect(x + 3, y + 3, w, h, '#000', 0.5);
    ui.rect(x, y, w, h, '#dfa49c');
    for (let i = 0; i < 12; i++) ui.rect(x, y + 4 + i * 9, 4, 4, '#1a0d0c', 0.75);
    ui.rect(x + 12, y + 24, w - 22, 1, '#7a2a22');
    ui.text('위반 통보서', x + 14, y + 8, { font: FONT.bold, color: '#5c130d', shadow: false });
    ui.text(s.head, x + w - 14, y + 8, { font: FONT.body, color: '#5c130d', shadow: false, align: 'right' });
    ui.wrap(s.note, FONT.body, w - 34).forEach((l, i) => ui.text(l, x + 14, y + 32 + i * 16, { color: '#2c0e0a', shadow: false }));
    ui.text(`일당에서 ${s.fine.toLocaleString('ko-KR')}원 공제`, x + 14, y + h - 22, { font: FONT.body, color: '#2c0e0a', shadow: false });
    if (s.t > 0.85) {
      const j = s.t < 0.95 ? 2 : 0;
      ui.frame(x + w - 48 - j, y + 58 - j, 34 + j * 2, 34 + j * 2, '#b5261a');
      ui.frame(x + w - 46 - j, y + 60 - j, 30 + j * 2, 30 + j * 2, '#b5261a');
      ui.text('위반', x + w - 31, y + 69, { font: FONT.body, color: '#b5261a', shadow: false, align: 'center' });
    }
  }

  /** 검은 화면 위의 글: 도입부와 날짜 카드 */
  drawBlack(ui) {
    if (this.cover > 0.001) ui.dim(this.cover);
    const b = this.black;
    if (!b) return;
    const lines = b.text.split('\n').flatMap((l) => ui.wrap(l, FONT.talk, 480));
    let left = b.n;
    let y = Math.round(232 - lines.length * 14);
    for (const l of lines) {
      const s = l.slice(0, Math.max(0, left));
      if (s) ui.text(s, 320 - ui.measure(l, FONT.talk) / 2, y, { font: FONT.talk, alpha: b.a, color: b.color ?? INK.white });
      left -= l.length;
      y += 28;
    }
    if (b.skip && ui.blink(1)) ui.text(b.skip, 610, 446, { font: FONT.small, color: INK.dim, align: 'right' });
  }

  drawCard(ui) {
    const c = this.card;
    if (!c) return;
    const a = Math.min(1, c.t * 1.4) * (c.out != null ? Math.max(0, 1 - (c.t - c.out) * 1.6) : 1);
    ui.osd(c.title, 320, 194, { font: FONT.h1, color: INK.white, align: 'center', alpha: a });
    ui.rect(320 - 60, 244, 120, 1, INK.red, a);
    ui.osd(c.sub, 320, 254, { font: FONT.body, color: INK.yellow, align: 'center', alpha: a });
  }
}
