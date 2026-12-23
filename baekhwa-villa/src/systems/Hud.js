import { FONT, INK, ALERT } from '../engine/UICanvas.js';
import { WHO, voiceOf } from '../data/ScenarioData.js';
import { Sheet, PEN } from './Documents.js';

/** 집주인이 책상에 던져 놓고 가는 시정 지시서. 도장은 놓인 다음에 찍힌다 */
function orderSheet(o) {
  const s = new Sheet(252, 134, 'slip', 60 + o.note.length);
  s.t('시정 지시서', 14, 13, { font: FONT.h3 });
  s.t('야간 관리원 앞', 15, 38, { font: FONT.small, color: PEN.gray });
  const [, head] = s.approval(152, 9, ['담당', '소장'], 38, 45);
  const rows = [['조항', o.head], ['지적', o.note], ['공제', '']];
  const top = 60;
  s.line(12, top, 228, PEN.black, 0.9, 2);
  rows.forEach(([k, v], i) => {
    const y = top + i * 22;
    s.t(k, 18, y + 6, { font: FONT.bold });
    s.t(v, 56, y + 6);
    s.line(12, y + 22, 228, PEN.black, i === 2 ? 0.9 : 0.35);
  });
  s.vline(48, top, 66, PEN.black, 0.5);
  s.hand(`- ${o.fine.toLocaleString('ko-KR')}원`, 58, top + 47, { font: FONT.talk });
  return { s, head };
}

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
    this.toast = null;
    this.susShown = this.g.s?.suspicion ?? 20;
    this.susPulse = 0;
    this.cover = 0;
    this.card = null;
    this.black = null;
    // 장면만 보여 줄 때는 위쪽 표시와 목표를 감춘다
    this.quiet = false;
  }

  setObjective(t) {
    if (t === this.objective) return;
    this.objective = t;
    this.objAge = 0;
    if (t) this.g.audio.play('carriage', { bus: this.g.audio.ui, gain: 0.7 });
  }

  /** 화면 아래에 잠깐 뜨는 글. 말하는 사람이 있으면 목소리도 낸다. o.plain 이면 이름표를 달지 않는다 */
  sub(text, sec = null, who = null, o = {}) {
    this.subs = [{ text, who, n: 0, hold: 0, left: sec ?? 1.6 + text.length * 0.075, ...o }];
  }

  slip(o) {
    const { audio } = this.g;
    this.slips.push({ ...o, t: 0, paper: null, stamped: false });
    audio.play('violation', { gain: 0.7 });
    audio.play('paper', { gain: 0.8 });
    audio.play('pen', { gain: 0.6, delay: 0.34 });
    audio.play('stamp', { gain: 0.9, delay: 0.85 });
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
            const v = u.who && voiceOf(u.who, s);
            if (v) {
              if (u.n % 2 === 0) this.g.audio.talk(v, { phone: false });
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
    // 지시서가 놓여 있는 동안에는 쪽지를 뒤로 미룬다
    if (this.toast && !this.slips[0] && (this.toast.t += dt) > 3.2) this.toast = null;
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
    return `11/${11 + day} (${'목금토일월화'[day - 1]})`;
  }

  drawTop(ui) {
    const { big } = ui;
    if (!this.g.dlg.memo) {
      const o = { font: big ? FONT.h3 : FONT.body, color: INK.white };
      ui.osd(this.dateText(), big ? 22 : 26, big ? 18 : 20, o);
      ui.osd(this.clockText(), big ? 140 : 106, big ? 18 : 20, o);
    }
    this.drawSuspicion(ui, big ? 618 : 614, big ? 16 : 19);
    if (this.toast && !this.slips[0]) this.drawToast(ui, big ? 618 : 614, big ? 48 : 43);
  }

  /** 일지에 한 줄 적었다는 표시. 볼펜 체크가 뒤따라 그어진다 */
  drawToast(ui, right, y) {
    const { text, t } = this.toast;
    const font = ui.big ? FONT.h3 : FONT.body;
    const [h, pad] = ui.big ? [30, 34] : [20, 24];
    const w = ui.measure(text, font) + pad + 10;
    const x = right - w + Math.round((1 - Math.min(1, t * 6)) * 18);
    const a = Math.min(1, t * 6, (3.2 - t) * 4);
    ui.rect(x, y, w, h, '#e6dcc0', 0.95 * a);
    ui.rect(x, y + h - 1, w, 1, '#8d8064', a);
    ui.text(text, x + pad, y + (ui.big ? 5 : 4), { font, color: '#241d10', shadow: false, alpha: a });
    const k = ui.big ? 1.5 : 1;
    const n = Math.floor(Math.max(0, t - 0.25) * 60);
    for (let i = 0; i < Math.min(14, n); i++) {
      const px = i < 5 ? 6 + i : 6 + 4 + (i - 4);
      const py = i < 5 ? 9 + i : 13 - (i - 4);
      ui.rect(x + px * k, y + py * k, 2 * k, 2 * k, '#b3261a', a);
    }
  }

  drawSuspicion(ui, right, y) {
    const v = this.susShown;
    const shake = this.susPulse > 0.3 ? Math.round(Math.sin(this.g.time * 60) * this.susPulse * 1.6) : 0;
    const { big } = ui;
    const n = big ? 22 : 14;
    const font = big ? FONT.h3 : FONT.body;
    let x = right - 5 * (n + 2) + shake;
    if (this.susPulse > 0.3) ui.warn('의심', x - (big ? 54 : 34), y - 1, big ? 48 : 28, n + 2, { font: big ? FONT.h3 : FONT.small, hz: 4 });
    else ui.osd('의심', x - (big ? 46 : 30), y + (big ? 1 : 2), { font: big ? FONT.h3 : FONT.small, color: INK.dim });
    for (let i = 0; i < 5; i++) {
      const k = Math.max(0, Math.min(1, (v - i * 20) / 20));
      const fill = Math.round((n - 2) * k);
      ui.rect(x, y, n, n, '#0a0c10', 0.8);
      ui.frame(x, y, n, n, '#4b525c', 0.9);
      if (k > 0) ui.rect(x + 1, y + n - 1 - fill, n - 2, fill, i >= 3 ? '#b3301f' : '#d9d4c4', 0.92);
      if (k > 0.5) ui.text('白', x + 1, y + 1, { font, color: i >= 3 ? '#ffe9d9' : '#1b1a16', shadow: false });
      x += n + 2;
    }
  }

  /** 그린 높이를 돌려준다. 작은 화면에서는 목표, 알림, 안내를 차례로 쌓는다 */
  drawObjective(ui, y = ui.big ? 48 : 44) {
    const { big } = ui;
    const font = big ? FONT.h3 : FONT.body;
    const x = big ? 22 : 26;
    if (this.tasks) {
      // 고르는 말과 겹치지 않게, 이야기하는 동안은 접어 둔다
      if (this.g.dlg.active) return 0;
      const y0 = y;
      for (const t of this.tasks) {
        if (t.hidden) continue;
        const color = t.done ? '#7c7a6e' : t.alt ? INK.red : INK.yellow;
        ui.osd(`${t.done ? '■' : '□'} ${t.t}`, x, y, { font, color, back: t.alt && !t.done });
        if (t.done) ui.rect(x + (big ? 24 : 14), y + (big ? 11 : 7), ui.measure(t.t, font), big ? 2 : 1, '#7c7a6e');
        y += big ? 28 : 18;
      }
      return y - y0;
    }
    if (!this.objective) return 0;
    const a = Math.min(1, this.objAge * 2);
    const n = Math.floor(this.objAge * 30);
    ui.osd(`▶ ${ui.say(this.objective).slice(0, n)}`, x, y, { font, color: this.objAge < 2 && !ui.blink(4) ? INK.white : INK.yellow, alpha: a });
    return big ? 34 : 18;
  }

  /** 시설 이상 알림 */
  drawAlarm(ui, y = 20) {
    if (!this.alarm) return 0;
    const t = `시설 알림   ${this.alarm}`;
    const font = ui.big ? FONT.h3 : FONT.bold;
    const h = ui.big ? 32 : 20;
    const w = ui.measure(t, font) + 28;
    ui.warn(t, 320 - w / 2, y, w, h, { font });
    return h + 10;
  }

  drawHint(ui, y = 48) {
    if (!this.hint) return;
    const t = ui.say(this.hint);
    const font = ui.big ? FONT.h3 : FONT.body;
    const h = ui.big ? 34 : 22;
    const w = ui.measure(t, font) + 30;
    ui.rect(320 - w / 2, y, w, h, '#160907', 0.9);
    ui.frame(320 - w / 2, y, w, h, ui.blink(1.2) ? INK.yellow : INK.red);
    ui.text(t, 320, y + (ui.big ? 7 : 5), { font, color: INK.yellow, align: 'center' });
  }

  drawSubs(ui, y = 398) {
    const u = this.subs[0];
    if (!u) return;
    const { big } = ui;
    const name = u.who && u.who !== 'chant' && !u.plain ? WHO[u.who]?.name : null;
    const font = big ? FONT.h3 : FONT.talk;
    const lh = big ? 28 : 22;
    const lines = ui.wrap(u.text, font, big ? 570 : 520);
    const fade = Math.min(1, u.left * 3);
    let left = u.n;
    let yy = y - ((lines.length - 1) * lh) / 2;
    const w = Math.max(...lines.map((l) => ui.measure(l, font))) + 28;
    ui.rect(320 - w / 2, yy - 7, w, lines.length * lh + 9, '#000', 0.6 * fade);
    if (name) ui.osd(name, 320, yy - (big ? 32 : 23), { font: big ? FONT.h3 : FONT.body, color: INK.red, align: 'center', alpha: fade, back: true });
    for (const l of lines) {
      const s = l.slice(0, Math.max(0, left));
      if (s) ui.text(s, 320 - ui.measure(l, font) / 2, yy, { font, alpha: fade });
      left -= l.length + 1;
      yy += lh;
    }
  }

  /** 위에서 내려놓은 지시서. 잠시 뒤 소장 칸과 공제 칸에 도장이 찍힌다 */
  drawSlip(ui, y = 48) {
    const o = this.slips[0];
    if (!o) return;
    const { s, head } = (o.paper ??= orderSheet(o));
    if (o.t > 0.85 && !o.stamped) {
      o.stamped = true;
      s.round(head.x + head.w / 2, head.y + head.h / 2, 13);
      s.mark('위반', 178, 105, 50, 19, { solid: true });
      s.c.ver = 1;
    }
    const e = (t) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
    const k = ui.big ? 1.5 : 1;
    const a = e(o.t / 0.22) * (1 - e((o.t - 4.2) / 0.3));
    const hit = o.stamped && o.t < 0.93 ? 2 : 0;
    const x = 640 - s.w * k - (ui.big ? 12 : 20);
    ui.at(k, x, y - (1 - e(o.t / 0.26)) * 34 + hit, () => {
      ui.rect(4, 5, s.w, s.h, '#000', 0.5 * a);
      // 먹지에 눌린 부본이 한 장 비어져 나와 있다
      ui.rect(-3, 3, s.w, s.h, '#a99f86', 0.9 * a);
      ui.sheet(s.c, 0, 0, a);
    });
  }

  /** 검은 화면 위의 글: 도입부와 날짜 카드 */
  drawBlack(ui) {
    if (this.cover > 0.001) ui.dim(this.cover);
    const b = this.black;
    if (!b) return;
    const font = ui.big ? FONT.h3 : FONT.talk;
    const lh = ui.big ? 38 : 28;
    const lines = b.text.split('\n').flatMap((l) => ui.wrap(l, font, ui.big ? 570 : 480));
    let left = b.n;
    let y = Math.round(232 - (lines.length * lh) / 2);
    for (const l of lines) {
      const s = l.slice(0, Math.max(0, left));
      if (s) ui.text(s, 320 - ui.measure(l, font) / 2, y, { font, alpha: b.a, color: b.color ?? INK.white });
      left -= l.length;
      y += lh;
    }
    if (b.skip && !ui.input.touch && ui.blink(1)) ui.text(b.skip, 610, 446, { font: FONT.small, color: INK.dim, align: 'right' });
  }

  drawCard(ui) {
    const c = this.card;
    if (!c) return;
    const a = Math.min(1, c.t * 1.4) * (c.out != null ? Math.max(0, 1 - (c.t - c.out) * 1.6) : 1);
    ui.osd(c.title, 320, 194, { font: FONT.h1, color: INK.white, align: 'center', alpha: a });
    ui.rect(320 - 60, 244, 120, 1, INK.red, a);
    ui.osd(c.sub, 320, 254, { font: ui.big ? FONT.h3 : FONT.body, color: INK.yellow, align: 'center', alpha: a });
  }
}
