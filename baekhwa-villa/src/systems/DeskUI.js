import * as THREE from 'three';
import { FONT, INK } from '../engine/UICanvas.js';
import { shared } from '../engine/PS1Material.js';
import { rng } from '../engine/ProceduralTextures.js';
import { Sheet, PEN } from './Documents.js';
import { rayBox } from './FieldMode.js';
import { DAYS, PAY, LEAVE, ownerNote } from '../data/ScenarioData.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const KEYS = { rulebook: 'Q', register: 'R', log: 'L', cctv: 'C', flashlight: 'G' };
// 통화하면서 볼 수 있는 것
const CHECK = ['rulebook', 'register', 'log', 'cctv'];
// 부르지 않은 외근을 이만큼 이어서 누르면 다시 묻는다
const TRIES = 3;
const won = (n) => `${n.toLocaleString('ko-KR')}원`;

// 야간 근무일지의 크기와, 책상 위에 놓이는 자리
const LOG = { x: 150, y: 34, w: 416, h: 392 };
const COL = { a: 14, b: 66, c: 262, d: 312, e: 402 };

let folderArt = null;
/** 펼쳐 놓은 비닐 결재판. 왼쪽 표지는 화면 밖으로 잘린다 */
function folder() {
  if (folderArt) return folderArt;
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 480;
  const x = c.getContext('2d');
  const r = rng(5);
  const box = (a, b, w, h, col) => {
    x.fillStyle = col;
    x.fillRect(a, b, w, h);
  };
  const vinyl = (a, w) => {
    box(a, 12, w, 460, '#1c090a');
    box(a + 2, 14, w - 4, 456, '#3c1517');
    box(a + 2, 14, w - 4, 2, '#5c2626');
    for (let i = 0; i < w * 16; i++) box(a + 2 + Math.floor(r() * (w - 6)), 16 + Math.floor(r() * 452), 2, 1, r() < 0.55 ? 'rgba(0,0,0,0.16)' : 'rgba(255,190,170,0.05)');
    // 박음질
    for (let j = 22; j < 460; j += 8) for (const i of [a + 7, a + w - 8]) box(i, j, 1, 4, '#8a6a4c');
    for (let i = a + 12; i < a + w - 14; i += 8) for (const j of [20, 462]) box(i, j, 4, 1, '#8a6a4c');
  };
  vinyl(-70, 196);
  vinyl(134, 448);
  box(126, 16, 8, 452, '#120506');
  // 금박
  x.textAlign = 'center';
  x.textBaseline = 'top';
  const gilt = (t, px, py, font) => {
    x.font = font;
    x.fillStyle = '#1c090a';
    x.fillText(t, px + 1, py + 1);
    x.fillStyle = '#b8994c';
    x.fillText(t, px, py);
  };
  gilt('결', 60, 62, FONT.h1);
  gilt('재', 60, 112, FONT.h1);
  box(34, 164, 52, 1, '#b8994c');
  gilt('백화빌라', 60, 174, FONT.body);
  gilt('관리사무소', 60, 190, FONT.body);
  // 빨간 볼펜
  box(58, 268, 12, 150, 'rgba(0,0,0,0.35)');
  box(54, 262, 10, 132, '#d9d5c8');
  box(54, 262, 3, 132, '#f1eee4');
  box(62, 262, 2, 132, '#a9a596');
  box(56, 246, 6, 16, '#a8231a');
  box(54, 394, 10, 14, '#a8231a');
  box(56, 408, 6, 8, '#c9c5b8');
  box(58, 416, 2, 5, '#6c675c');
  box(64, 268, 3, 40, '#8f8b7e');
  folderArt = c;
  return c;
}

/** 책상에 앉아 있을 때의 모든 것: 물건 고르기, 벨 받기, CCTV, 외근 버튼, 근무일지 */
export class DeskUI {
  constructor(g) {
    this.g = g;
    this.cam = new THREE.PerspectiveCamera(60, 4 / 3, 0.04, 60);
    this.yaw = 0;
    this.pitch = 0;
    this.dir = new THREE.Vector3(0, 0, -1);
    this.aim = { x: 0, y: 0 };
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
    this.loop = null;
    this.tries = 0;
    this.triedAt = -99;
    this.calm = 0;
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
    this.aim.x = this.aim.y = 0;
    this.place(0);
  }

  place(dt) {
    const d = this.g.map.deskCam;
    const { mouse: m, touch } = this.g.input;
    const k = dt ? 1 - Math.exp(-dt * (touch ? 14 : 5)) : 1;
    // 마우스는 가리키는 쪽으로, 손가락은 밀어 놓은 만큼 고개를 돌린다
    const a = touch ? this.aim : this.g.ui.cursor ? { x: m.x / 640 - 0.5, y: m.y / 480 - 0.5 } : { x: 0, y: 0 };
    const ty = -a.x * 0.34;
    const tp = -a.y * 0.16;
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
    if (live && !g.dlg.active) this.calm += dt;
    else this.calm = this.tries = 0;
    if (live && inp.touch && !this.cctv) {
      this.aim.x = clamp(this.aim.x - inp.drag.x / 141, -0.5, 0.5);
      this.aim.y = clamp(this.aim.y - inp.drag.y / 66, -0.5, 0.5);
    }
    this.place(dt);
    if (this.exit) this.exit.t += dt;
    if (this.incoming) this.incoming.t += dt;
    if (this.cctv) {
      this.viewT[this.ch] += dt;
      this.viewer?.(this.ch, dt);
      const s = this.seconds;
      // 되감기는 순간에는 화면이 살짝 튄다
      if (this.loop?.cam === this.ch && s < this.lastSec) g.fx.static = Math.max(g.fx.static, 0.34);
      this.lastSec = s;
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
    else if (inp.eat('KeyL')) this.use('log');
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
    const { big } = ui;
    const { mouse: m, touch } = g.input;
    this.hover = null;
    if (live && !this.cctv && ui.cursor && m.over && ui.hot == null && !g.dlg.covers(m)) {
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
    const font = big ? FONT.h3 : FONT.body;
    const key = touch ? null : KEYS[this.hover];
    const hint = key ? `${it.hint}  (${key})` : it.hint;
    const w = Math.max(ui.measure(it.osd, FONT.h2), ui.measure(hint, font)) / 2 + 12;
    const x = clamp(m.x, w, 640 - w);
    // 손가락에 가리지 않을 만큼 위에 띄운다
    const y = Math.max(92, m.y - (touch ? 118 : 62));
    ui.osd(it.osd, x, y, { align: 'center' });
    ui.osd(hint, x, y + 28, { font, align: 'center', color: INK.red, back: true });
    if (g.input.eatClick()) this.use(this.hover);
  }

  use(id) {
    const g = this.g;
    if (id !== 'flashlight') this.tries = 0;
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
    if (id === 'log') return g.docs.open('log').catch(() => {});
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
      if (this.incoming) return g.hud.sub('벨부터 받는다.');
      this.trespass();
    }
  }

  /** 부르지도 않았는데 자리를 뜨려 한다. 두 번은 막고, 세 번째에는 정말이냐고 묻는다 */
  trespass() {
    const g = this.g;
    // 휴대폰에서는 '다음'과 같은 자리다. 대사를 넘기던 손이 이어서 닿은 것은 세지 않는다
    if (this.calm < 1.4) {
      this.calm = 0;
      return;
    }
    if (g.time - this.triedAt > 9) this.tries = 0;
    this.triedAt = g.time;
    if (++this.tries < TRIES) {
      g.audio.play('violation', { gain: 0.6 });
      g.fx.glitch = Math.max(g.fx.glitch, 0.12 + this.tries * 0.16);
      return;
    }
    this.tries = 0;
    this.triedAt = -99;
    g.fx.static = 0.6;
    g.menu.open('leave');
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

  /** 녹화 화면에 찍히는 초. 되감긴 화면은 같은 몇 초를 맴돈다 */
  get seconds() {
    const t = Math.floor(this.g.time);
    const l = this.loop;
    return l?.cam === this.ch ? l.from + ((t - l.at) % l.len) : t % 60;
  }

  drawCCTV(ui) {
    const g = this.g;
    const c = g.map.cctv[this.ch];
    const { big } = ui;
    // 작은 화면에서는 통화 메모지 밑으로 내려간다
    const top = big ? Math.max(48, g.dlg.memoEnd) : 44;
    ui.osd(c.name, 26, top, { font: FONT.h2, color: INK.white });
    ui.osd(c.sub, 26, top + 28, { font: big ? FONT.h3 : FONT.talk, color: INK.white });
    if (ui.blink(0.9)) ui.rect(594, top + 6, 10, 10, INK.red);
    ui.osd('REC', 588, top + (big ? 1 : 4), { font: big ? FONT.h3 : FONT.talk, align: 'right', color: INK.white });
    ui.osd(`${g.hud.dateText()} ${g.hud.clockText()}:${String(this.seconds).padStart(2, '0')}`, 26, big ? 438 : 444, { font: big ? FONT.h3 : FONT.body, color: INK.white });
    const [u, v] = [top + (big ? 62 : 54), big ? 424 : 428];
    for (const [x, y, a, b] of [[22, u, 1, 1], [618, u, -1, 1], [22, v, 1, -1], [618, v, -1, -1]]) {
      ui.rect(a > 0 ? x : x - 18, y, 18, 1, '#cfe9d3', 0.6);
      ui.rect(x, b > 0 ? y : y - 18, 1, 18, '#cfe9d3', 0.6);
    }
    if (g.input.touch) return;
    // 통화 중에는 대사창이 아래를 차지하므로 단추를 위로 올린다
    const talk = g.dlg.active;
    for (let i = 0; i < 3; i++) {
      const o = { selected: i === this.ch, font: FONT.bold, alert: this.motion === i };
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
    const { touch } = g.input;
    g.hud.drawTop(ui);
    if (this.cctv) this.drawCCTV(ui);
    if (ui.big) {
      // 알림, 목표, 안내를 위에서부터 차례로 쌓는다
      let y = Math.max(48, g.dlg.memoEnd) + (this.cctv ? 66 : 0);
      y += g.hud.drawAlarm(ui, y);
      if (!this.cctv) y += g.hud.drawObjective(ui, y);
      g.hud.drawHint(ui, y + 4);
    } else {
      g.hud.drawAlarm(ui);
      if (!this.cctv) g.hud.drawObjective(ui);
      g.hud.drawHint(ui, this.cctv ? 104 : 74);
    }
    if (this.incoming && !g.dlg.active && this.incoming.t > 1.2) this.drawRing(ui);
    else if (!touch && !g.dlg.active && !this.cctv) {
      // 부르기 전에도 단추는 늘 그 자리에 있다
      const o = this.exit ? { color: INK.yellow, line: ui.blink(1.4) ? INK.yellow : undefined } : { color: '#a29d90', alpha: 0.6, line: '#47413b' };
      if (ui.button('goout', '[외근 나가기]  G', 244, 404, 152, 28, { font: FONT.bold, quiet: !this.exit, ...o })) this.use('flashlight');
    }
    if (g.time - this.triedAt < 2.4 && !g.dlg.active) this.drawWarn(ui);
    if (!this.cctv && live && !touch) this.drawKeys(ui);
  }

  drawWarn(ui) {
    const { big } = ui;
    const font = big ? FONT.h3 : FONT.talk;
    const h = big ? 38 : 30;
    const w = ui.measure(LEAVE.warn, font) + 44;
    ui.warn(LEAVE.warn, 320 - w / 2, big ? 356 : 364, w, h, { font, hz: 3 });
  }

  drawRing(ui) {
    const { kind, lamp } = this.incoming;
    const t = kind === 'phone' ? '전화가 울린다' : `인터폰이 울린다  ${lamp}`;
    const line = ui.blink(3) ? INK.yellow : INK.red;
    if (this.g.input.touch) {
      const font = ui.big ? FONT.h3 : FONT.talk;
      const w = ui.measure(t, font) + 64;
      if (ui.button('pickup', t, 320 - w / 2, 410, w, 44, { font, color: INK.yellow, fill: '#160907', alpha: 0.9, line })) this.pickUp();
      return;
    }
    const w = ui.measure(t, FONT.bold) + 96;
    ui.rect(320 - w / 2, 408, w, 24, '#160907', 0.9);
    ui.frame(320 - w / 2, 408, w, 24, line);
    ui.text(t, 320 - w / 2 + 14, 414, { font: FONT.bold });
    if (ui.button('pickup', '[E] 받기', 320 + w / 2 - 70, 410, 68, 20, { font: FONT.body, color: INK.yellow })) this.pickUp();
  }

  /** 맨 아랫줄의 단축키. 마우스로 눌러도 된다. 통화 중에는 대조할 것만 남는다 */
  drawKeys(ui) {
    const g = this.g;
    const talk = g.dlg.active;
    const keys = [['Q 수칙집', 'rulebook'], ['R 명부·대장', 'register'], ['L 민원 일지', 'log'], ['C CCTV', 'cctv']];
    if (!talk) keys.push(['ESC 일시정지', 'pause']);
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

  // ───────── 야간 근무일지 ─────────

  /** 하루치 일당과 위반을 근무일지에 적어 결재판에 올린다. 다음 근무로 넘어가겠다고 누르면 풀린다 */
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
      lines.push([`제${n}조`, r.ok ? '이상 없음' : r.note, r.ok ? 0 : PAY.rule]);
      if (!r.ok) {
        pay += PAY.rule;
        bad++;
      }
    }
    for (const f of s.faults) {
      lines.push(['과실', f, PAY.fault]);
      pay += PAY.fault;
    }
    pay = Math.max(0, pay);
    s.pay += pay;
    this.paper = { ...this.logbook(s, lines, pay, ownerNote(s, bad)), t: 0, n: 0, hit: 0, scroll: 0, moved: false, ready: false, done: false };
    g.audio.play('paper');
    g.audio.zone('paper');
    const p = this.paper;
    return g.flow.until(() => p.done).then(() => {
      this.paper = null;
    });
  }

  /** 인쇄된 빈 양식과, 그 위에 한 줄씩 적어 나갈 순서 [소리, 줄의 높이, 그리기, 앞 줄과의 틈] */
  logbook(s, lines, pay, note) {
    const d = DAYS[s.day];
    const p = new Sheet(LOG.w, LOG.h, 'slip', 30 + s.day);
    const { a, b, c, d: e, e: end } = COL;
    p.t('야간 근무일지', a + 4, 20, { font: FONT.h3 });
    p.line(a + 4, 44, 122, PEN.black, 0.8, 2);
    p.t(`${d.year} (${d.dow})  22:00 ~ 06:00`, a + 4, 53);
    p.t('근무자   야간 관리원', a + 4, 69);
    const sign = p.approval(end - 154, 16, ['담당', '반장', '소장'], 46, 62);
    p.hand('관리원', sign[0].x + 6, sign[0].y + 17, { font: FONT.body, color: PEN.black });
    p.pen([[sign[1].x + sign[1].w - 5, sign[1].y + 5], [sign[1].x + 5, sign[1].y + sign[1].h - 6]], PEN.black);

    // 표. 남는 줄은 비워 두고 여백 표시를 한다
    const row = 21;
    const rows = Math.max(6, lines.length + 1);
    const top = 88;
    const at = (i) => top + row * (i + 1);
    p.line(a, top, end - a, 'rgba(60,40,20,0.16)', 1, row);
    p.line(a, top, end - a, PEN.black, 0.9, 2);
    [['구분', a + 8], ['점검 내용', b + 8], ['확인', c + 13], ['금액', e + 34]].forEach(([t, x]) => p.t(t, x, top + 6, { font: FONT.bold }));
    for (let i = 0; i < rows; i++) p.line(a, at(i), end - a, PEN.black, 0.35);
    const foot = at(rows);
    p.line(a, foot, end - a, PEN.black, 0.9, 2);
    for (const x of [b, c, e]) p.vline(x, top, foot - top, PEN.black, 0.45);
    if (lines.length + 1 < rows) p.t('― 이하 여백 ―', (b + c) / 2, at(lines.length + 1) + 5, { align: 'center', color: PEN.gray, alpha: 0.7 });
    p.t('받을 돈', a + 8, foot + 10, { font: FONT.bold });
    p.line(a, foot + 32, end - a, PEN.black, 0.35);
    p.t('의심', a + 8, foot + 38, { font: FONT.bold });
    p.line(a, foot + 55, end - a, PEN.black, 0.9);
    p.t('소장', a + 14, foot + 68, { font: FONT.bold });
    p.t('지시', a + 14, foot + 84, { font: FONT.bold });
    p.vline(b, foot, 114, PEN.black, 0.45);
    p.line(a, foot + 114, end - a, PEN.black, 0.9, 2);
    p.vline(a, top, foot + 115 - top, PEN.black, 0.8);
    p.vline(end - 1, top, foot + 115 - top, PEN.black, 0.8);

    const money = (t, y, font = FONT.body) => {
      p.x.font = font;
      p.hand(t, end - 10 - p.x.measureText(t).width, y, { font });
    };
    const steps = [['pen', at(0), () => {
      p.t('일당', a + 8, at(0) + 5);
      p.t('야간 근무 8시간', b + 8, at(0) + 5);
      money(won(PAY.base), at(0) + 5);
    }]];
    lines.forEach(([head, text, cut], i) => {
      const y = at(i + 1);
      steps.push([cut < 0 ? 'stamp' : 'pen', y, () => {
        p.t(head, a + 8, y + 5);
        if (cut < 0) {
          p.t(text, b + 8, y + 5, { color: PEN.ball });
          p.mark('위반', c + 6, y + 2, 38, 17, { solid: true, tilt: 0.05 });
          money(`-${won(-cut)}`, y + 5);
        } else {
          p.t(text, b + 8, y + 5);
          p.check(c + 18, y + 4);
        }
      }]);
    });
    steps.push(['pen', foot, () => money(won(pay), foot + 7, FONT.h3)]);
    steps.push(['pen', foot + 32, () => {
      const up = Math.round(s.suspicion - s.susStart);
      p.t(up > 3 ? '늘었다' : up < -3 ? '줄었다' : '그대로다', b + 8, foot + 38, { color: up > 3 ? PEN.ball : PEN.black });
      for (let i = 0; i < 5; i++) {
        const x = end - 92 + i * 17;
        const full = s.suspicion > i * 20 + 10;
        p.box(x, foot + 37, 15, 15, PEN.black, 0.6);
        if (full) p.line(x + 1, foot + 38, 13, i >= 3 ? PEN.ink : PEN.black, 0.9, 13);
        if (full) p.t('白', x + 2, foot + 39, { color: '#efe7d2' });
      }
    }]);
    steps.push(['pen', foot + 60, () => note.split('\n').forEach((l, i) => p.hand(l, b + 12, foot + 66 + i * 22))]);
    // 마지막으로 맨 위 소장 칸에 도장이 찍힌다. 작은 화면은 지시를 읽을 틈을 두고 올라간다
    steps.push(['stamp', 0, () => {
      const { x, y, w, h } = sign[2];
      p.round(x + w / 2, y + h / 2, 18);
    }, this.g.ui.big ? 2.8 : 0.9]);
    let t = 0.5;
    for (const step of steps) step.at = t += step[3] ?? 0.42;
    return { sheet: p, steps, end: t };
  }

  updateSettle(dt) {
    const p = this.paper;
    if (!p) return;
    const { input, audio, ui } = this.g;
    p.t += dt;
    p.hit = Math.max(0, p.hit - dt);
    const total = p.steps.length;
    let sound = null;
    while (p.n < total && p.t >= p.steps[p.n].at) {
      const [kind, y, write] = p.steps[p.n++];
      write();
      sound = kind;
      p.row = y;
    }
    if (sound) {
      p.sheet.c.ver = p.n;
      if (sound === 'stamp') p.hit = 0.07;
      audio.play(sound, { gain: 0.8 });
    }
    p.ready = p.n >= total && p.t > p.end + 0.4;
    if (ui.big) {
      // 적고 있는 줄을 따라 내려가고, 손가락으로 밀면 그 자리에 선다
      const max = LOG.h * 1.5 + 20 - 480;
      if (input.drag.y) p.moved = true;
      const goal = p.moved ? p.scroll - input.drag.y : p.low ? max : (p.row ?? 0) * 1.5 - 300;
      p.scroll = clamp(p.moved ? goal : p.scroll + (goal - p.scroll) * Math.min(1, dt * 5), 0, max);
    }
    if (p.n < total && (input.eat('Space', 'Enter', 'KeyE') || input.eatClick())) {
      p.t = p.end;
      p.low = true;
    } else if (p.ready && input.eat('Space', 'Enter', 'KeyE')) p.done = true;
  }

  drawSettle(ui) {
    const p = this.paper;
    const e = 1 - (1 - Math.min(1, p.t * 3)) ** 3;
    const hit = p.hit > 0 ? 2 : 0;
    const { w, h } = LOG;
    ui.dim(0.74);
    if (ui.big) {
      ui.at(1.5, 8, 10 + (1 - e) * 80 + hit - p.scroll, () => ui.sheet(p.sheet.c, 0, 0, e));
      return;
    }
    const dy = Math.round((1 - e) * 80) + hit;
    const y = LOG.y + dy;
    ui.image(folder(), 0, dy, 640, 480, e);
    ui.rect(LOG.x + 4, y + 5, w, h, '#000', 0.45 * e);
    ui.image(p.sheet.c, LOG.x, y, w, h, e);
    // 서류를 문 집게
    const cx = LOG.x + w / 2;
    ui.rect(cx - 50, y - 14, 100, 21, '#0c0c0c', 0.5 * e);
    ui.rect(cx - 52, y - 17, 100, 20, '#8d8f8e', e);
    ui.rect(cx - 52, y - 17, 100, 3, '#d2d3cf', e);
    ui.rect(cx - 52, y, 100, 3, '#4a4b4a', e);
    ui.rect(cx - 27, y - 24, 50, 11, '#6e706f', e);
    ui.rect(cx - 27, y - 24, 50, 2, '#b4b5b1', e);
    ui.rect(cx - 5, y - 11, 6, 6, '#3a3b3a', e);
    if (p.ready && !ui.input.touch && ui.button('next', '다음 근무로  ▶', cx - 70, 436, 140, 26, { font: FONT.bold, color: INK.yellow })) p.done = true;
  }
}
