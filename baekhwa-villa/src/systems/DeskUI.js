import * as THREE from 'three';
import { FONT, INK } from '../engine/UICanvas.js';
import { shared } from '../engine/PS1Material.js';
import { Sheet, PEN } from './Documents.js';
import { rayBox } from './FieldMode.js';
import { DAYS, PAY, ownerNote } from '../data/ScenarioData.js';

const KEYS = { rulebook: 'Q', register: 'R', cctv: 'C', flashlight: 'G' };
// 통화하면서 볼 수 있는 것
const CHECK = ['rulebook', 'register', 'cctv'];

/** 책상에 앉아 있을 때의 모든 것: 물건 고르기, 벨 받기, CCTV, 외근 버튼, 일일 정산 */
export class DeskUI {
  constructor(g) {
    this.g = g;
    this.cam = new THREE.PerspectiveCamera(60, 4 / 3, 0.04, 60);
    this.yaw = 0;
    this.pitch = 0;
    this.dir = new THREE.Vector3(0, 0, -1);
    this.reset();
  }

  reset() {
    this.incoming = null;
    this.exit = null;
    this.guide = null;
    this.fax = null;
    this.cctv = false;
    this.ch = 0;
    this.pin = null;
    this.motion = null;
    this.viewT = [0, 0, 0];
    this.viewer = null;
    this.cycleT = 0;
    this.small = 0;
    this.smallT = 0;
    this.hover = null;
    this.paper = null;
    this.lean = 0;
  }

  enter() {
    const g = this.g;
    g.setMode('desk');
    g.audio.zone('office');
    g.player.teleport(3.0, 0, 5.4, 0, 0);
    this.place(0);
  }

  place(dt) {
    const d = this.g.map.deskCam;
    const m = this.g.input.mouse;
    const k = dt ? 1 - Math.exp(-dt * 5) : 1;
    const ty = this.g.ui.cursor ? -(m.x / 640 - 0.5) * 0.34 : 0;
    const tp = this.g.ui.cursor ? -(m.y / 480 - 0.5) * 0.16 : 0;
    this.yaw += (ty - this.yaw) * k;
    this.pitch += (tp - this.pitch) * k;
    const t = this.g.time;
    const c = this.cam;
    c.position.copy(d.pos);
    c.position.y += Math.sin(t * 1.15) * 0.004;
    const dx = d.look.x - d.pos.x;
    const dy = d.look.y - d.pos.y;
    const dz = d.look.z - d.pos.z;
    const sh = this.g.player.shake ** 2;
    c.rotation.set(Math.atan2(dy, Math.hypot(dx, dz)) + this.pitch + (Math.random() - 0.5) * sh * 0.1, Math.atan2(-dx, -dz) + this.yaw + (Math.random() - 0.5) * sh * 0.1, 0, 'YXZ');
    c.updateMatrixWorld();
  }

  // ───────── 진행 ─────────

  update(dt, live) {
    const g = this.g;
    const inp = g.input;
    g.player.shake = Math.max(0, g.player.shake - dt * 1.6);
    this.place(dt);
    if (this.exit) this.exit.t += dt;
    if (this.incoming) this.incoming.t += dt;
    if (this.cctv) {
      this.viewT[this.ch] += dt;
      this.viewer?.(this.ch, dt);
    }
    // 책상 위 작은 화면은 저 혼자 채널을 돌린다
    this.cycleT += dt;
    if (this.pin != null) this.small = this.pin;
    else if (this.cctv) this.small = this.ch;
    else if (this.cycleT > 6.5) {
      this.cycleT = 0;
      this.small = (this.small + 1) % 3;
    }

    // 정전 때는 손전등을 들고 앉아 있다. 빛이 커서를 따라간다
    if (g.map.rig.power) shared.uFlashCol.value.set(0, 0, 0);
    else {
      this.pointerDir(this.dir);
      shared.uFlashPos.value.copy(this.cam.position);
      shared.uFlashPos.value.y -= 0.12;
      shared.uFlashDir.value.copy(this.dir);
      shared.uFlashCol.value.set(1.7, 1.55, 1.25);
    }

    if (!live) return;
    if (inp.eat('KeyQ')) this.use('rulebook');
    else if (inp.eat('KeyR')) this.use('register');
    else if (inp.eat('KeyC')) this.use('cctv');
    else if (inp.eat('KeyG')) this.use('flashlight');
    else if (this.incoming && !g.dlg.active && inp.eat('KeyE', 'Space')) this.pickUp();
    if (this.cctv) {
      const free = !g.dlg.choices;
      if (inp.eat('ArrowLeft', 'KeyA')) this.channel((this.ch + 2) % 3);
      if (inp.eat('ArrowRight', 'KeyD')) this.channel((this.ch + 1) % 3);
      if (free) for (let i = 0; i < 3; i++) if (inp.eat(`Digit${i + 1}`)) this.channel(i);
      if (inp.eat('Escape')) this.closeCCTV();
    }
  }

  pointerDir(out) {
    const m = this.g.input.mouse;
    const x = this.g.ui.cursor ? (m.x / 640) * 2 - 1 : 0;
    const y = this.g.ui.cursor ? 1 - (m.y / 480) * 2 : 0;
    return out.set(x, y, 0.5).unproject(this.cam).sub(this.cam.position).normalize();
  }

  /** 손대지 않은 곳에서만 책상 물건을 고른다. 화면 단추를 다 그린 뒤에 부른다 */
  pointer(ui, live) {
    const g = this.g;
    const items = g.map.desk;
    this.hover = null;
    if (live && !this.cctv && ui.cursor && ui.hot == null && !g.dlg.covers(g.input.mouse)) {
      const d = this.pointerDir(new THREE.Vector3());
      let best = 1e9;
      for (const id of g.dlg.active ? CHECK : Object.keys(items)) {
        const t = rayBox(this.cam.position, d, items[id].box);
        if (t != null && t < best) {
          best = t;
          this.hover = id;
        }
      }
    }
    for (const id in items) {
      const pulse = 0.5 + 0.5 * Math.sin(g.time * 7);
      let k = 0;
      if (this.incoming?.kind === id) k = 0.35 + pulse * 0.9;
      else if (this.guide === id || (id === 'flashlight' && this.exit) || (id === 'fax' && this.fax)) k = 0.2 + pulse * 0.7;
      if (this.hover === id) k = Math.max(k, 0.95);
      items[id].glow = k;
    }
    if (!this.hover) return;
    ui.hot = `desk-${this.hover}`;
    ui.cursorKind = 'hand';
    const it = items[this.hover];
    const m = g.input.mouse;
    const w = Math.max(ui.measure(it.osd, FONT.h2), ui.measure(it.hint, FONT.body)) / 2 + 24;
    const x = Math.max(w, Math.min(640 - w, m.x));
    const y = Math.max(92, m.y - 62);
    ui.osd(it.osd, x, y, { align: 'center' });
    const key = KEYS[this.hover];
    ui.osd(key ? `${it.hint}  (${key})` : it.hint, x, y + 28, { font: FONT.body, align: 'center', color: INK.blue });
    if (g.input.eatClick()) this.use(this.hover);
  }

  use(id) {
    const g = this.g;
    if (id === 'phone' || id === 'intercom') {
      if (this.incoming) {
        if (this.incoming.kind === id) return this.pickUp();
        return g.hud.sub(id === 'phone' ? '울리는 것은 인터폰이다.' : '울리는 것은 전화기다.');
      }
      if (g.dlg.active) return;
      if (id === 'phone') {
        g.audio.play('pickup');
        g.audio.play('hangup', { delay: 0.9 });
        return g.hud.sub(g.s.day === 1 ? '신호음이 들린다. 걸 데가 없다.' : '신호음이 가다 끊긴다. 외선은 집주인 방을 거친다.');
      }
      return g.hud.sub('호출등이 모두 꺼져 있다.');
    }
    if (id === 'fax') {
      if (this.fax) return this.fax.read();
      return g.hud.sub('팩스에는 용지가 가득 들어 있다.');
    }
    if (id === 'rulebook') return g.docs.open('rules').catch(() => {});
    if (id === 'register') return g.docs.open('register').catch(() => {});
    if (id === 'cctv') {
      if (this.cctv) return this.closeCCTV();
      if (!g.map.rig.power) return g.hud.sub('화면이 꺼져 있다.');
      return this.openCCTV();
    }
    if (id === 'flashlight') {
      if (g.dlg.active) return g.hud.sub('통화부터 끝낸다.');
      if (this.exit) {
        this.exit.go = true;
        // 클릭한 순간에 잠가야 브라우저가 허락한다
        g.input.lock();
        return;
      }
      return g.hud.sub(this.incoming ? '벨부터 받는다.' : '지금은 나갈 일이 없다. 자리를 비우면 일당이 깎인다.');
    }
  }

  pickUp() {
    this.incoming.picked = true;
  }

  // ───────── CCTV ─────────

  openCCTV() {
    this.cctv = true;
    if (this.pin != null) this.ch = this.pin;
    this.g.audio.play('channel');
    this.g.fx.static = 0.8;
  }

  closeCCTV() {
    if (!this.cctv) return;
    this.cctv = false;
    this.g.audio.play('tick', { gain: 1.4 });
    this.g.fx.static = 0.3;
  }

  channel(i) {
    if (i === this.ch) return;
    this.ch = i;
    this.g.audio.play('channel');
    this.g.fx.static = 0.85;
  }

  /** 지금 화면을 그릴 카메라 */
  get view() {
    return this.cctv ? this.g.map.cctv[this.ch].cam : this.cam;
  }

  /** 책상 위 작은 모니터는 초당 여덟 장만 새로 그린다 */
  drawMonitor(dt) {
    const g = this.g;
    if (!g.map.rig.power || this.cctv) return;
    this.smallT -= dt;
    if (this.smallT > 0) return;
    this.smallT = 0.125;
    const c = g.map.cctv[this.small].cam;
    g.map.rig.apply(c.position);
    const mat = g.map.monitorMat;
    // 현관 카메라에는 이 모니터도 비친다. 그리는 중인 화면을 다시 비출 수는 없으니 잠깐 끈다
    mat.visible = false;
    g.R.renderTo(g.R.monitorRT, g.scene, c, 0x020303);
    mat.visible = true;
    mat.uniforms.uStatic.value = this.motion ? 0.22 : 0.08;
  }

  drawCCTV(ui) {
    const g = this.g;
    const c = g.map.cctv[this.ch];
    ui.osd(c.name, 26, 44, { font: FONT.h2, color: INK.white });
    ui.osd(c.sub, 26, 72, { font: FONT.talk, color: INK.white });
    if (ui.blink(0.9)) ui.rect(594, 50, 10, 10, INK.red);
    ui.osd('REC', 588, 48, { font: FONT.talk, align: 'right', color: INK.white });
    ui.osd(`${g.hud.dateText()} ${g.hud.clockText()}`, 26, 444, { font: FONT.body, color: INK.white });
    for (const [x, y, a, b] of [[22, 98, 1, 1], [618, 98, -1, 1], [22, 428, 1, -1], [618, 428, -1, -1]]) {
      ui.rect(a > 0 ? x : x - 18, y, 18, 1, '#cfe9d3', 0.6);
      ui.rect(x, b > 0 ? y : y - 18, 1, 18, '#cfe9d3', 0.6);
    }
    // 통화 중에는 대사창이 아래를 차지하므로 단추를 위로 올린다
    const talk = g.dlg.active;
    for (let i = 0; i < 3; i++) {
      const alert = this.motion === i && ui.blink(3);
      const o = { selected: i === this.ch, font: FONT.bold, color: alert ? INK.red : INK.white, line: alert ? INK.red : undefined };
      if (ui.button(`cam${i}`, `CAM ${i + 1}`, talk ? 330 + i * 66 : 208 + i * 78, talk ? 76 : 438, talk ? 60 : 70, 24, o)) this.channel(i);
    }
    const ey = talk ? 81 : 443;
    if (ui.area('cctv-exit', 528, ey - 6, 92, 28)) this.closeCCTV();
    else ui.osd('ESC : EXIT', 616, ey, { font: FONT.talk, align: 'right', color: ui.hot === 'cctv-exit' ? INK.white : INK.yellow });
  }

  // ───────── 화면 표시 ─────────

  draw(ui, live) {
    const g = this.g;
    if (this.paper) return this.drawSettle(ui);
    g.hud.drawTop(ui);
    if (this.cctv) this.drawCCTV(ui);
    g.hud.drawAlarm(ui);
    if (!this.cctv) g.hud.drawObjective(ui);
    g.hud.drawHint(ui, this.cctv ? 104 : 74);
    if (this.incoming && !g.dlg.active && this.incoming.t > 1.2) {
      const t = this.incoming.kind === 'phone' ? '전화가 울린다' : `인터폰이 울린다  ${this.incoming.lamp}`;
      const w = ui.measure(t, FONT.bold) + 96;
      ui.rect(320 - w / 2, 408, w, 24, '#0c1d4d', 0.9);
      ui.frame(320 - w / 2, 408, w, 24, ui.blink(3) ? INK.yellow : '#50649c');
      ui.text(t, 320 - w / 2 + 14, 414, { font: FONT.bold });
      if (ui.button('pickup', '[E] 받기', 320 + w / 2 - 70, 410, 68, 20, { font: FONT.body, color: INK.yellow })) this.pickUp();
    } else if (this.exit && !g.dlg.active && !this.cctv) {
      if (ui.button('goout', '[외근 나가기]  G', 244, 404, 152, 28, { font: FONT.bold, color: INK.yellow, line: ui.blink(1.4) ? INK.yellow : '#57616d' })) this.use('flashlight');
    }
    if (!this.cctv && live) this.drawKeys(ui);
  }

  /** 맨 아랫줄의 단축키. 마우스로 눌러도 된다. 통화 중에는 대조할 것만 남는다 */
  drawKeys(ui) {
    const g = this.g;
    const talk = g.dlg.active;
    const keys = [['Q 수칙집', 'rulebook'], ['R 명부·대장', 'register'], ['C CCTV', 'cctv']];
    if (!talk) keys.push(['G 외근', 'flashlight'], ['ESC 일시정지', 'pause']);
    const gap = 18;
    const w = keys.map(([t]) => ui.measure(t, FONT.body));
    const y = talk ? 453 : 450;
    let x = Math.round(320 - (w.reduce((a, b) => a + b, 0) + gap * (keys.length - 1)) / 2);
    keys.forEach(([t, id], i) => {
      const hit = ui.area(`key-${id}`, x - gap / 2, y - 5, w[i] + gap, 22);
      ui.osd(t, x, y, { font: FONT.body, color: ui.hot === `key-${id}` ? INK.yellow : INK.white, alpha: 0.85 });
      if (hit) {
        if (id === 'pause') g.menu.open('pause');
        else this.use(id);
      }
      x += Math.round(w[i]) + gap;
    });
  }

  // ───────── 일일 정산 ─────────

  /** 하루치 일당과 위반을 셈한다. 다음 근무로 넘어가겠다고 누르면 풀린다 */
  settle() {
    const g = this.g;
    const s = g.s;
    const lines = [];
    let pay = PAY.base;
    const seen = new Map();
    for (const r of s.today) {
      const k = seen.get(r.n);
      if (!k) seen.set(r.n, { ...r });
      else if (!r.ok) Object.assign(k, r);
    }
    let bad = 0;
    for (const n of [...seen.keys()].sort()) {
      const r = seen.get(n);
      lines.push([`제${n}조`, r.ok ? '준수' : r.note, r.ok ? 0 : PAY.rule]);
      if (!r.ok) {
        pay += PAY.rule;
        bad++;
      }
    }
    for (const f of s.faults) {
      lines.push(['과실', f, PAY.fault]);
      pay += PAY.fault;
    }
    s.pay += Math.max(0, pay);
    const sheet = new Sheet(392, 396, 'slip', 30 + s.day);
    sheet.t('일일 근무 정산서', 196, 20, { font: FONT.h3, align: 'center' });
    sheet.t(`${DAYS[s.day].year}  ${DAYS[s.day].title}`, 196, 48, { align: 'center', color: PEN.gray });
    sheet.line(28, 68, 336, PEN.black, 0.9, 2);
    this.paper = { sheet: sheet.c, lines, pay: Math.max(0, pay), bad, t: 0, n: 0, done: false, note: ownerNote(s, bad), from: s.susStart, to: s.suspicion, stamped: false };
    g.audio.play('paper');
    g.audio.zone('paper');
    const p = this.paper;
    return g.flow.until(() => p.done).then(() => {
      this.paper = null;
    });
  }

  updateSettle(dt) {
    const p = this.paper;
    if (!p) return;
    const g = this.g;
    p.t += dt;
    const total = p.lines.length + 4;
    const n = Math.min(total, Math.floor((p.t - 0.5) / 0.42));
    if (n > p.n) {
      p.n = n;
      g.audio.play(n === total ? 'stamp' : 'dot', { gain: 0.8 });
    }
    if (p.n < total && (g.input.eat('Space', 'Enter', 'KeyE') || g.input.eatClick())) p.t = 0.5 + total * 0.42;
    else if (p.n >= total && p.t > 0.9 + total * 0.42 && g.input.eat('Space', 'Enter', 'KeyE')) p.done = true;
  }

  drawSettle(ui) {
    const p = this.paper;
    const x = 124;
    const e = 1 - (1 - Math.min(1, p.t * 3)) ** 3;
    const y = Math.round(34 + (1 - e) * 80);
    ui.dim(0.72);
    ui.rect(x + 6, y + 7, 392, 396, '#000', 0.5 * e);
    ui.image(p.sheet, x, y, 392, 396, e);
    const won = (n) => `${n.toLocaleString('ko-KR')}원`;
    const T = (str, tx, ty, o = {}) => ui.text(str, x + tx, y + ty, { color: PEN.black, shadow: false, ...o });
    let ty = 80;
    if (p.n >= 1) {
      T('일당', 32, ty, { font: FONT.bold });
      T(won(PAY.base), 360, ty, { align: 'right' });
    }
    ty += 24;
    p.lines.forEach((l, i) => {
      if (p.n < i + 2) return;
      const bad = l[2] < 0;
      T(l[0], 32, ty + i * 21, { font: FONT.bold, color: bad ? PEN.red : PEN.black });
      T(l[1], 82, ty + i * 21, { color: bad ? PEN.red : PEN.black });
      T(bad ? `-${won(-l[2])}` : '○', 360, ty + i * 21, { align: 'right', color: bad ? PEN.red : PEN.blue });
    });
    ty += p.lines.length * 21 + 6;
    const k = p.n - p.lines.length;
    if (k >= 2) {
      ui.rect(x + 28, y + ty, 336, 1, PEN.black);
      T('받을 돈', 32, ty + 9, { font: FONT.bold });
      T(won(p.pay), 360, ty + 6, { align: 'right', font: FONT.h3 });
    }
    if (k >= 3) {
      const d = Math.round(p.to - p.from);
      T('의심', 32, ty + 38, { font: FONT.bold });
      const word = d > 3 ? '늘었다' : d < -3 ? '줄었다' : '그대로다';
      T(word, 82, ty + 38, { color: d > 3 ? PEN.red : PEN.black });
      for (let i = 0; i < 5; i++) {
        const full = p.to > i * 20 + 10;
        ui.rect(x + 278 + i * 17, y + ty + 37, 14, 14, full ? (i >= 3 ? '#b3301f' : '#2a251b') : '#cfc8b2');
        if (full) ui.text('白', x + 279 + i * 17, y + ty + 38, { color: '#efe7d2', shadow: false });
      }
    }
    if (k >= 4) {
      const ny = 330;
      p.note.split('\n').forEach((l, i) => T(l, 34, ny + i * 22, { font: FONT.talk, color: PEN.blue }));
      ui.rect(x + 312, y + 322, 50, 50, '#b02a1c', 0.88);
      ui.frame(x + 315, y + 325, 44, 44, '#e6d8b6', 0.9);
      ui.text('白', x + 337, y + 335, { font: FONT.h2r, align: 'center', color: '#e6d8b6', shadow: false });
      if (p.t > 0.9 + (p.lines.length + 4) * 0.42 && ui.button('next', '다음 근무로  ▶', 250, 440, 140, 25, { font: FONT.bold, color: INK.yellow })) p.done = true;
    }
  }
}
