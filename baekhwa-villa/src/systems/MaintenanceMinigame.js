import * as THREE from 'three';
import { FONT, INK } from '../engine/UICanvas.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * 정비 미니게임의 바탕.
 * 2D 패널은 실제 두꺼비집·밸브가 있는 방향에 붙어 있다. 고개를 돌리면 패널이 화면 밖으로 밀려난다.
 * 그래서 작업 중에도 뒤를 돌아볼 수 있고, 돌아보고 싶어진다.
 */
class Panel {
  constructor(g, at, w, h) {
    this.g = g;
    this.at = at;
    this.w = w;
    this.h = h;
    this.k = 1;
    this.t = 0;
    this.done = false;
    this.left = false;
  }

  place() {
    // 휴대폰에서는 판을 키우고, 위에 뜨는 날짜와 겹치지 않게 조금 내린다
    const { big } = this.g.ui;
    this.k = big ? 1.5 : 1;
    const p = this.g.player;
    const e = p.eye;
    const yaw = Math.atan2(-(this.at.x - e.x), -(this.at.z - e.z));
    const pitch = Math.atan2(this.at.y - e.y, Math.hypot(this.at.x - e.x, this.at.z - e.z));
    const dx = wrapA(p.yaw - yaw);
    const k = 1 - (1 - clamp(this.t * 4, 0, 1)) ** 3;
    this.x = Math.round(320 + clamp(dx, -2, 2) * 480 - this.w / 2);
    this.y = Math.round((big ? 262 : 232) - clamp(pitch - p.pitch, -2, 2) * 430 - this.h / 2 + (1 - k) * 60);
    this.vis = k;
    this.off = Math.abs(dx);
  }

  get shown() {
    const c = this.x + this.w / 2;
    const half = (this.w * this.k) / 2;
    return c - half < 640 && c + half > 0;
  }

  draw(ui) {
    if (this.shown) ui.zoom(this.k, this.x + this.w / 2, this.y + this.h / 2, () => this.paint(ui, ui.input.touch));
  }

  /** 화면의 한 점이 키우기 전 판의 어디인지 */
  local(px, py) {
    const cx = this.x + this.w / 2;
    const cy = this.y + this.h / 2;
    return [cx + (px - cx) / this.k, cy + (py - cy) / this.k];
  }

  drawBox(ui, title) {
    const { x, y, w, h } = this;
    ui.rect(x + 6, y + 7, w, h, '#000', 0.5);
    ui.rect(x, y, w, h, '#3b4347');
    ui.rect(x, y, w, 3, '#6f7b80');
    ui.rect(x, y, 3, h, '#59646a');
    ui.rect(x, y + h - 3, w, 3, '#1c2124');
    ui.rect(x + w - 3, y, 3, h, '#23292c');
    for (const [a, b] of [[8, 8], [w - 13, 8], [8, h - 13], [w - 13, h - 13]]) {
      ui.rect(x + a, y + b, 5, 5, '#1b1f21');
      ui.rect(x + a + 1, y + b + 1, 2, 2, '#8d979a');
    }
    ui.osd(title, x + 20, y - 25, { font: FONT.h3, color: INK.yellow });
    if (!ui.input.touch) ui.osd('[S] 물러선다', x + w - 7, y - 18, { font: FONT.body, color: INK.red, align: 'right', back: true });
  }
}

const FLOORS = ['지하', '1층', '계단', '2층'];

/** 미니게임 1. 두꺼비집: 스위치 네 개를 아래층부터 차례로 올린다 */
export class FuseGame extends Panel {
  constructor(g, at, o = {}) {
    super(g, at, 330, 238);
    this.o = o;
    // 스위치는 층 순서대로 달려 있지 않다
    this.slots = [2, 0, 3, 1];
    this.up = [false, false, false, false];
    this.anim = [0, 0, 0, 0];
    this.step = 0;
    this.fail = 0;
    this.hover = -1;
    this.flashT = 0;
  }

  update(dt, live) {
    this.t += dt;
    this.place();
    for (let i = 0; i < 4; i++) this.anim[i] += ((this.up[i] ? 1 : 0) - this.anim[i]) * Math.min(1, dt * 22);
    this.flashT = Math.max(0, this.flashT - dt * 2.4);
    if (this.fail > 0) {
      this.fail -= dt;
      if (this.fail <= 0) {
        this.up.fill(false);
        this.step = 0;
        this.g.audio.play('breaker', { pos: this.at });
        this.g.audio.play('breaker', { pos: this.at, delay: 0.07 });
        this.o.onReset?.();
      }
      return;
    }
    if (!live || this.done) return;
    const inp = this.g.input;
    this.hover = -1;
    // 마우스는 조준점이, 터치는 손가락이 닿은 자리가 가리킨다
    const m = inp.mouse;
    const [px, py] = inp.touch ? this.local(m.x, m.y) : [320, 240];
    for (let i = 0; i < 4 && m.over; i++) {
      const [sx, sy, sw, sh] = this.slot(i);
      if (px >= sx - 6 && px < sx + sw + 6 && py >= sy - 8 && py < sy + sh + 26) this.hover = i;
    }
    for (let i = 0; i < 4; i++) if (inp.eat(`Digit${i + 1}`, `Numpad${i + 1}`)) return this.flip(i);
    if (this.hover >= 0 && (inp.eat('KeyE') || inp.eatClick())) return this.flip(this.hover);
    if (inp.eat('KeyS') && this.t > 0.4) this.left = true;
  }

  slot(i) {
    return [this.x + 30 + i * 70, this.y + 74, 52, 92];
  }

  flip(i) {
    if (this.up[i]) return;
    const g = this.g;
    this.up[i] = true;
    g.audio.play('breaker', { pos: this.at });
    if (this.slots[i] === this.step) {
      this.step++;
      this.o.onStep?.(this.step, FLOORS[this.slots[i]]);
      if (this.step === 4) this.done = true;
    } else {
      this.fail = 0.42;
      this.flashT = 1;
      g.audio.play('spark', { pos: this.at, delay: 0.05 });
      g.player.shake = 0.9;
      g.flashScreen([1, 0.95, 0.75], 0.65, 0.28);
      this.o.onWrong?.();
    }
  }

  paint(ui, touch) {
    const { x, y, w, h } = this;
    this.drawBox(ui, 'FUSE BOX');
    ui.rect(x + 18, y + 18, w - 36, 34, '#c9bd92');
    ui.text('전기는 아래에서 위로.', x + 28, y + 21, { font: FONT.body, color: '#96190f', shadow: false });
    ui.text('순서가 틀리면 다 떨어짐.', x + 28, y + 36, { font: FONT.body, color: '#96190f', shadow: false });
    for (let i = 0; i < 4; i++) {
      const [sx, sy, sw, sh] = this.slot(i);
      const hot = this.hover === i && !this.done && this.fail <= 0;
      ui.rect(sx - 4, sy - 4, sw + 8, sh + 8, '#14181a');
      if (hot) ui.frame(sx - 6, sy - 6, sw + 12, sh + 12, INK.yellow);
      ui.rect(sx, sy, sw, sh, '#23292b');
      ui.rect(sx + 8, sy + 10, sw - 16, sh - 20, '#0b0d0e');
      const ky = sy + 12 + (1 - this.anim[i]) * (sh - 24 - 34);
      ui.rect(sx + 10, ky, sw - 20, 34, '#4a4f50');
      ui.rect(sx + 10, ky, sw - 20, 3, '#8a9092');
      ui.rect(sx + 14, ky + 12, sw - 28, 3, '#1d2122');
      ui.rect(sx + 14, ky + 18, sw - 28, 3, '#1d2122');
      ui.rect(sx + sw / 2 - 3, sy + 3, 6, 5, this.up[i] && this.fail <= 0 ? '#78f08a' : '#48150f');
      ui.rect(sx - 2, sy + sh + 8, sw + 4, 18, '#cfc6a4');
      ui.text(FLOORS[this.slots[i]], sx + sw / 2, sy + sh + 11, { font: FONT.bold, color: '#1b1710', align: 'center', shadow: false });
      if (!touch) ui.text(String(i + 1), sx + sw / 2, sy + sh + 31, { font: FONT.small, color: hot ? INK.yellow : '#9fa8ab', align: 'center' });
    }
    if (this.flashT > 0) ui.rect(x, y, w, h, '#fff3c0', this.flashT * 0.5);
    if (!touch) this.crosshair(ui);
  }

  crosshair(ui) {
    ui.rect(315, 239, 11, 2, '#000', 0.6);
    ui.rect(319, 235, 2, 11, '#000', 0.6);
    ui.rect(316, 239, 9, 1, INK.yellow);
    ui.rect(320, 235, 1, 9, INK.yellow);
  }
}

/** 미니게임 2. 보일러 수압 밸브: 바늘을 붉은 영역에 맞춰 잠시 붙들어 둔다 */
export class ValveGame extends Panel {
  constructor(g, at, o = {}) {
    super(g, at, 356, 222);
    this.o = o;
    this.zone = o.zone ?? [0.4, 0.54];
    this.need = o.need ?? 2.4;
    this.wob = o.wobble ?? 0.02;
    this.v = 0;
    this.needle = 0.97;
    this.vel = 0;
    this.held = 0;
    this.sq = 0;
    this.kick = 0;
    this.kickT = 2.5;
    this.grab = false;
  }

  update(dt, live) {
    this.t += dt;
    this.place();
    const g = this.g;
    const inp = g.input;
    let turn = 0;
    if (live && !this.done) {
      if (inp.held('KeyD')) turn += 0.3 * dt;
      if (inp.held('KeyA')) turn -= 0.3 * dt;
      turn += inp.mouse.wheel * 0.018;
      this.grab = !inp.touch && inp.mouse.down && this.off < 0.75;
      if (inp.touch) turn += this.crank(inp);
      else if (this.grab) {
        turn += inp.mouse.dx * 0.0011;
        inp.mouse.dx = 0;
        inp.mouse.dy = 0;
      }
      if (inp.eat('KeyS') && this.t > 0.4) this.left = true;
    }
    const before = this.v;
    this.v = clamp(this.v + turn, 0, 1);
    const moved = Math.abs(this.v - before);
    this.sq += moved;
    if (this.sq > 0.036) {
      this.sq = 0;
      g.audio.play('squeak', { pos: this.at, rate: 0.82 + this.v * 0.5, gain: 0.8 });
    }
    // 압력이 한 번씩 튄다
    this.kickT -= dt;
    if (this.kickT <= 0) {
      this.kickT = 1.6 + Math.random() * 2.4;
      this.kick = (Math.random() < 0.6 ? 1 : -1) * this.wob * 2.6;
    }
    this.kick *= Math.exp(-dt * 1.7);
    const goal = clamp(0.97 - this.v * 0.98 + Math.sin(this.t * 2.3) * this.wob + this.kick, 0.01, 1);
    this.vel += (goal - this.needle) * 34 * dt;
    this.vel *= Math.exp(-dt * 6.5);
    this.needle = clamp(this.needle + this.vel * dt, 0, 1);

    const inZone = this.needle > this.zone[0] && this.needle < this.zone[1];
    this.inZone = inZone;
    if (!this.done) {
      this.held = clamp(this.held + (inZone ? dt : -dt * 1.2), 0, this.need);
      if (this.held >= this.need) this.done = true;
    }
    g.audio.loop('steam', this.done ? 0 : 0.05 + smooth(this.zone[1], 1, this.needle) * 0.24, { pos: this.at, fade: 0.15 });
    g.map.props.valve.rotation.z = -this.v * 13;
  }

  /** 손잡이를 쥔 손가락이 축을 돌면 밸브도 그만큼 돈다 */
  crank(inp) {
    const hx = this.x + 270;
    const hy = this.y + 96;
    let turn = 0;
    for (const f of inp.fingers.values()) {
      const [x, y] = this.local(f.x, f.y);
      const r = Math.hypot(x - hx, y - hy);
      f.grip ??= r < 78;
      if (!f.grip) continue;
      this.grab = true;
      // 축에 바짝 붙으면 각이 튄다
      const a = r > 12 ? Math.atan2(y - hy, x - hx) : null;
      if (a != null && f.turn != null) turn += wrapA(a - f.turn) / 13;
      f.turn = a;
    }
    return turn;
  }

  paint(ui, touch) {
    const { x, y, w, h } = this;
    this.drawBox(ui, 'VALVE');
    // 압력계
    const cx = x + 112;
    const cy = y + 118;
    const R = 78;
    this.dial(ui, cx, cy, R);
    // 핸들
    const vx = x + 270;
    const vy = y + 96;
    const c = ui.x;
    const a0 = this.v * 13;
    const px = (r, a) => [Math.round(vx + Math.cos(a) * r), Math.round(vy + Math.sin(a) * r)];
    c.fillStyle = touch && this.grab ? '#8a7a2a' : '#171b1d';
    for (let i = 0; i < 40; i++) {
      const [a, b] = px(47, (i / 40) * Math.PI * 2);
      c.fillRect(a - 6, b - 6, 12, 12);
    }
    for (let i = 0; i < 40; i++) {
      const an = (i / 40) * Math.PI * 2;
      const [a, b] = px(47, an);
      c.fillStyle = Math.sin(an) < -0.2 ? '#d0503a' : '#97311f';
      c.fillRect(a - 4, b - 4, 8, 8);
    }
    for (let s = 0; s < 4; s++) {
      for (let r = 6; r < 44; r += 3) {
        const [a, b] = px(r, a0 + (s * Math.PI) / 2);
        c.fillStyle = '#97311f';
        c.fillRect(a - 3, b - 3, 6, 6);
      }
    }
    ui.rect(vx - 8, vy - 8, 16, 16, '#2a2f31');
    ui.rect(vx - 5, vy - 5, 10, 10, '#79868b');
    if (touch) ui.text('손가락으로 쥐고 돌린다', vx, y + 162, { font: FONT.body, align: 'center', color: INK.white });
    else {
      ui.text('◀ A    D ▶', vx, y + 158, { font: FONT.body, align: 'center', color: INK.white });
      ui.text('휠 · 누른 채 좌우로 돌리기', vx, y + 176, { font: FONT.small, align: 'center', color: '#aab3b6' });
    }
    // 안정 표시
    ui.rect(x + 22, y + h - 24, 182, 10, '#0c0f10');
    const k = this.held / this.need;
    ui.rect(x + 23, y + h - 23, 180 * k, 8, this.inZone ? '#ff6a4a' : '#6e2c20');
    ui.text(this.done ? '압력 안정' : this.inZone ? '그대로 붙들고 있는다' : '바늘을 붉은 칸에 맞춘다', x + 212, y + h - (touch ? 27 : 26), { font: touch ? FONT.body : FONT.small, color: this.inZone ? INK.yellow : '#c6cccd' });
  }

  dial(ui, cx, cy, R) {
    const c = ui.x;
    const ang = (v) => Math.PI * (1.18 - v * 1.36);
    const at = (r, v) => [Math.round(cx + Math.cos(ang(v)) * r), Math.round(cy - Math.sin(ang(v)) * r)];
    c.fillStyle = '#15191b';
    c.beginPath();
    c.arc(cx, cy, R + 9, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#d6cfb6';
    c.beginPath();
    c.arc(cx, cy, R, 0, Math.PI * 2);
    c.fill();
    for (let i = 0; i <= 60; i++) {
      const v = i / 60;
      if (v < this.zone[0] || v > this.zone[1]) continue;
      for (let r = R - 22; r < R - 5; r += 3) {
        const [a, b] = at(r, v);
        c.fillStyle = '#c03a24';
        c.fillRect(a - 2, b - 2, 5, 5);
      }
    }
    for (let i = 0; i <= 20; i++) {
      const long = i % 5 === 0;
      for (let r = R - (long ? 17 : 11); r < R - 4; r += 1) {
        const [a, b] = at(r, i / 20);
        c.fillStyle = '#221d14';
        c.fillRect(a, b, long ? 2 : 1, long ? 2 : 1);
      }
      if (long) {
        const [a, b] = at(R - 30, i / 20);
        ui.text(String(i / 5 * 2), a, b - 5, { font: FONT.small, color: '#221d14', align: 'center', shadow: false });
      }
    }
    ui.text('수압', cx, cy + 26, { font: FONT.bold, color: '#221d14', align: 'center', shadow: false });
    ui.text('kgf/cm', cx, cy + 42, { font: FONT.tiny, color: '#5a523f', align: 'center', shadow: false });
    for (let r = -14; r < R - 13; r += 1) {
      const [a, b] = at(r, this.needle);
      c.fillStyle = '#0d0b08';
      c.fillRect(a - 1, b - 1, 3, 3);
    }
    ui.rect(cx - 5, cy - 5, 10, 10, '#3a3a36');
  }
}

/**
 * 제6조 판정.
 * 등 뒤의 것은 언제나 플레이어가 온 쪽에 있다. 앞으로 걸으면 뒤를 따라 돌고, 멈춰 서면 그 자리에서 다가온다.
 * 카메라의 시선 벡터와 그것이 있는 방향 사이의 각이 좁아지면, 본 것이다.
 */
export class Presence {
  constructor(g, o = {}) {
    this.g = g;
    this.dir = new THREE.Vector3(0, 0, 1);
    this.dist = o.dist ?? 6.5;
    this.min = o.min ?? 1.35;
    this.rate = o.rate ?? 0.16;
    this.onSeen = o.onSeen;
    this.active = true;
    this.t = 0;
    this.stepT = 0.4;
    this.voiceT = 2.2;
    this.breathT = 3;
    this.pull = 0;
    this.prev = g.player.pos.clone();
    this.seen = false;
    this.limit = Math.cos((o.angle ?? 50) * (Math.PI / 180));
    const l = g.player.look;
    this.dir.set(-l.x, 0, -l.z).normalize();
  }

  get pos() {
    const p = this.g.player.pos;
    return [p.x + this.dir.x * this.dist, p.y + 1.2, p.z + this.dir.z * this.dist];
  }

  /** 실수하면 한 걸음 더 다가온다 */
  push(m) {
    this.dist = Math.max(this.min, this.dist - m);
    this.g.audio.play('chant', { pos: this.pos, n: 3, whisper: true, gain: 1.2 });
  }

  update(dt) {
    if (!this.active || this.seen) return;
    const g = this.g;
    const p = g.player;
    this.t += dt;
    const move = p.pos.clone().sub(this.prev);
    move.y = 0;
    this.prev.copy(p.pos);
    const speed = move.length() / Math.max(dt, 0.001);
    const flat = new THREE.Vector3(p.look.x, 0, p.look.z).normalize();

    let goal = null;
    let rate = 0;
    const ahead = speed > 0.5 ? move.normalize().dot(flat) : 0;
    if (ahead > 0.5) {
      goal = move.clone().negate();
      rate = 2.5;
    } else {
      goal = flat.clone().negate();
      rate = speed > 0.5 ? 0.9 : 0.22;
    }
    // 뒷걸음질은 그것에게 등을 갖다 대는 짓이다
    if (ahead < -0.5) this.dist = Math.max(this.min, this.dist - dt * 2.4);
    const cur = Math.atan2(this.dir.x, this.dir.z);
    const want = Math.atan2(goal.x, goal.z);
    const d = wrapA(want - cur);
    const na = cur + clamp(d, -rate * dt, rate * dt);
    this.dir.set(Math.sin(na), 0, Math.cos(na));

    // 다가온다. 뛰면 잠깐 벌어지지만 금방 따라붙는다
    const k = speed > 2.6 ? -0.5 : this.rate * (speed > 0.5 ? 1.5 : 1);
    this.dist = clamp(this.dist - k * dt, this.min, 7.5);
    this.stepT -= dt;
    if (this.stepT <= 0 && (speed > 0.5 || this.dist > this.min + 0.1)) {
      this.stepT = speed > 2.6 ? 0.33 : speed > 0.5 ? 0.52 : 1.05;
      g.audio.step('wet', { pos: this.pos, gain: 1.15 });
    }
    this.voiceT -= dt;
    if (this.voiceT <= 0) {
      this.voiceT = 3.4 + Math.random() * 3.2;
      const near = this.dist < 3.2;
      if (near && Math.random() < 0.4) g.audio.play('whisper', { pos: this.pos, gain: 1.5, n: 8 });
      else g.audio.play('chant', { pos: this.pos, n: near ? 4 : 3, whisper: near, voices: near ? 1 : 3, gain: near ? 1.5 : 1.1 });
      // 부르는 소리에 고개가 저절로 끌린다
      if (this.t > 5) this.pull = 0.9;
    }
    this.breathT -= dt;
    if (this.breathT <= 0 && this.dist < 2.4) {
      this.breathT = 2.4 + Math.random();
      g.audio.play('breath', { pos: this.pos, gain: 1.6 });
    }
    if (this.pull > 0) {
      this.pull -= dt;
      const side = Math.sign(wrapA(Math.atan2(-this.dir.x, -this.dir.z) - p.yaw)) || 1;
      p.yaw += side * 0.16 * dt * smooth(0, 0.4, this.pull);
    }

    const cos = flat.dot(this.dir) * Math.sqrt(Math.max(0, 1 - p.look.y * p.look.y));
    this.angle = Math.acos(clamp(cos, -1, 1)) * (180 / Math.PI);
    const near = 1 - smooth(this.min, 6.5, this.dist);
    const peek = smooth(118, 56, this.angle);
    this.level = clamp(near * 0.55 + peek * 0.75, 0, 1);
    g.fx.danger = this.level;
    g.audio.heart = Math.max(0.2, near * 0.6 + peek * 0.5);
    g.audio.setTension(peek * 0.9 + near * 0.2);
    g.fx.glitch = Math.max(g.fx.glitch, peek * peek * 0.5);

    if (cos > this.limit && this.t > 0.6) {
      this.seen = true;
      this.onSeen?.(this);
    }
  }

  stop() {
    this.active = false;
    this.g.fx.danger = 0;
    this.g.audio.heart = 0;
    this.g.audio.setTension(0);
  }
}

/** 제4조 판정: 열린 문틈을 정해진 시간 넘게 들여다봤는지 */
export class GazeTrap {
  constructor(g, target, o = {}) {
    this.g = g;
    this.target = target;
    this.cos = Math.cos(((o.angle ?? 9) * Math.PI) / 180);
    this.time = o.time ?? 0.7;
    this.max = o.range ?? 3;
    this.onSeen = o.onSeen;
    this.t = 0;
    this.hit = false;
  }

  update(dt) {
    if (this.hit) return;
    const e = this.g.player.eye;
    const d = this.target.clone().sub(e);
    const len = d.length();
    const c = d.normalize().dot(this.g.player.look);
    const on = len < this.max && c > this.cos;
    this.t = clamp(this.t + (on ? dt : -dt), 0, this.time);
    this.g.fx.glitch = Math.max(this.g.fx.glitch, (this.t / this.time) * 0.28);
    if (this.t >= this.time) {
      this.hit = true;
      this.onSeen?.();
    }
  }
}
