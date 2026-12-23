import { FONT, INK } from '../engine/UICanvas.js';
import { ease } from '../engine/Flow.js';
import { shared } from '../engine/PS1Material.js';
import { store } from '../engine/store.js';
import { ENDINGS, JOB_BOARD } from '../data/ScenarioData.js';
import { closingLog } from './Documents.js';

const META = 'baekhwa.meta';
// 게시판의 머리띠와 단추
const BRICK = '#7e1f14';
const AMBIENT = shared.uAmbient.value.clone();
const FOG = shared.uFogColor.value.clone();
// 의자에 앉아 창과 책상을 보는 눈
const SEAT = [2.02, 1.3, 5.66, 2.02, 1.12, 4.4];

/** 엔딩 네 갈래. A 순응 / B 탈출 / C 무단잠적 / S 퇴사 */
export class Endings {
  constructor(g) {
    this.g = g;
    this.reset();
  }

  reset() {
    this.take = (this.take ?? 0) + 1;
    this.board = null;
    this.write = null;
    this.clear = null;
    this.lost = null;
    this.words = null;
    this.g.tv?.stop();
    this.light();
  }

  light() {
    shared.uAmbient.value.copy(AMBIENT);
    shared.uFogColor.value.copy(FOG);
  }

  static seen() {
    return store.get(META)?.seen ?? {};
  }

  async play(id, reason) {
    const { g } = this;
    const s = g.s;
    const seen = Endings.seen();
    const again = Object.keys(seen).length > 0;
    this.reset();
    g.director.resetWorld();
    g.setMode('cut');
    if (id === 'A') await this.playA(s);
    else if (id === 'B') await this.playB(s, [s.f.savedYun && 'yun', s.f.savedOh && 'oh'].filter(Boolean));
    else if (id === 'S') await this.playS();
    else await this.playC(s, reason);
    await this.news(id, again);
    if (id === 'B') await this.demoClear();
    else if (id === 'C') await this.jobBoard(s);
    seen[id] = true;
    store.set(META, { seen });
    g.menu.open('result', { id, title: ENDINGS[id].title });
  }

  /** 무대를 비우고 어둠 속의 텔레비전 앞으로 간다 */
  async news(id, again) {
    const { g } = this;
    this.take++;
    this.light();
    g.director.resetWorld();
    await g.tv.play(id, again);
    this.light();
  }

  /** 카메라를 두 자리 사이로 옮긴다 */
  aim(px, py, pz, lx, ly, lz) {
    const c = this.g.cutCam;
    c.position.set(px, py, pz);
    c.lookAt(lx, ly, lz);
    c.updateMatrixWorld();
  }

  /** 장면이 바뀌면 앞 장면에서 하던 움직임은 더 이상 카메라와 빛을 건드리지 않는다 */
  slide(sec, fn, e) {
    const n = this.take;
    return this.g.flow.tween(sec, (k) => n === this.take && fn(k), e);
  }

  dolly(a, b, sec, e = ease.inOut) {
    return this.slide(sec, (k) => this.aim(...a.map((v, i) => v + (b[i] - v) * k)), e);
  }

  lens(fov) {
    this.g.cutCam.fov = fov;
    this.g.cutCam.updateProjectionMatrix();
  }

  zoom(a, b, sec) {
    this.g.director.bg(() => this.slide(sec, (k) => this.lens(a + (b - a) * k)));
  }

  /** 자막 한 줄을 띄우고 다 읽을 때까지 기다린다 */
  async line(text, who = null) {
    const { hud, input } = this.g;
    hud.sub(text, 1.5 + text.length * 0.045, who);
    await this.g.flow.until(() => {
      const u = hud.subs[0];
      if (!u) return true;
      if (input.eat('Space', 'Enter', 'KeyE') || input.eatClick()) {
        if (u.n < u.text.length) u.n = u.text.length;
        else u.left = Math.min(u.left, 0.15);
      }
      return false;
    });
    await this.g.flow.wait(0.35);
  }

  // ───────── A. 모범 관리원 ─────────

  async playA(s) {
    const { g } = this;
    const { director: d, audio, dlg, map, hud } = g;
    const E = ENDINGS.A;
    s.clock = 1440 + 5 * 60 + 40;
    map.props.gateChain.visible = false;
    audio.zone('office');
    // 앉은 자리 → 창 너머 얼굴 → 창턱 → 다시 얼굴
    const face = [1.8, 1.36, 5.0, 1.86, 1.42, 3.5];
    const sill = [1.95, 1.42, 5.02, 1.98, 0.93, 4.05];
    this.lens(60);
    this.aim(...SEAT);
    map.rig.get('sill').on = true;
    const owner = g.fig('owner');
    owner.show(5.1, 0, 2.6, 0);
    owner.steps = true;
    await d.reveal(1.6);
    await d.wait(0.7);
    await d.walk(owner, [[1.86, 0, 3.5]], 1.0);
    owner.faceTo(1.9, 5.4);
    owner.lookTarget = g.cutCam.position;
    d.bg(() => this.dolly(SEAT, face, 5));
    this.zoom(60, 46, 5);
    await d.wait(1.0);
    dlg.open('face');
    for (const l of E.owner) {
      const t = typeof l === 'function' ? l(s) : l;
      if (t) await dlg.say('owner', t);
    }
    dlg.close();
    d.bg(() => this.dolly(face, sill, 1.1));
    this.zoom(46, 43, 1.1);
    await d.wait(0.9);
    map.props.pay.visible = true;
    audio.play('paper');
    audio.play('thud', { gain: 0.25 });
    await d.wait(0.8);
    map.props.whiteCloth.visible = true;
    audio.play('paper', { gain: 0.6 });
    await d.wait(0.5);
    // 봉투를 보는 사이에 창밖의 얼굴이 달라진다
    owner.hide();
    const she = g.fig('ownerTrue');
    she.show(1.86, 0, 3.52, 0).faceTo(1.9, 5.4);
    she.lookTarget = g.cutCam.position;
    dlg.open('face');
    await dlg.say('sys', E.pay);
    dlg.close();
    const near = [1.84, 1.38, 4.86, 1.86, 1.44, 3.5];
    d.bg(() => this.dolly(sill, near, 1.4));
    this.zoom(43, 42, 1.4);
    await d.wait(1.5);
    dlg.open('face');
    for (const t of E.cloth) await dlg.say('owner', t);
    dlg.close();
    await d.cover(1);
    await this.lastEntry(s, E.log);
    hud.cover = 1;
    this.write = null;
  }

  /** 마지막 칸은 내가 채운다. 누르고 있는 동안 써지고, 가만히 있어도 결국 손이 움직인다 */
  async lastEntry(s, e) {
    const { director: d, audio, input, flow } = this.g;
    audio.zone('paper');
    const w = (this.write = { ...closingLog(s, e), k: 0, t: 0, on: false, done: false, seal: false });
    await d.reveal(0.9);
    await d.wait(0.5);
    w.on = true;
    let last = this.g.time;
    let idle = 0;
    let auto = false;
    let ink = 0;
    await flow.until(() => {
      const dt = this.g.time - last;
      last = this.g.time;
      const go = input.held('KeyE', 'Space', 'Enter') || input.mouse.down;
      idle = go ? 0 : idle + dt;
      auto ||= idle > 9;
      if (!go && !auto) return false;
      w.k = Math.min(1, w.k + dt / 2.6);
      ink -= dt;
      if (ink <= 0) {
        ink = 0.19;
        audio.play('pen', { gain: 0.8 });
      }
      return w.k >= 1;
    });
    w.on = false;
    w.done = true;
    await d.wait(0.7);
    w.seal = true;
    audio.play('stamp', { gain: 1 });
    audio.play('seal', { gain: 0.7 });
    await d.wait(1.8);
    await d.cover(0.7);
  }

  // ───────── B. 진실의 기록 ─────────

  async playB(s, who) {
    const { g } = this;
    const { director: d, audio, map } = g;
    const E = ENDINGS.B;
    g.setMode('street');
    audio.zone('street');
    const dawn = map.rig.get('extDawn');
    dawn.on = true;
    dawn.gain = 0.35;
    shared.uAmbient.value.set(0.1, 0.12, 0.17);
    shared.uFogColor.value.set(0.05, 0.065, 0.095);
    this.lens(56);
    const spots = { yun: [200.5, 7.6], oh: [202.9, 8.1] };
    const away = { x: 199.4, y: 4, z: 0 };
    for (const k of who) {
      const f = g.fig(k);
      f.show(spots[k][0], 0, spots[k][1], 0).faceTo(199, 0);
      f.lookTarget = away;
    }
    // 뒷걸음으로 골목까지 물러난다
    for (let i = 0; i < 9; i++) audio.step('concrete', { delay: i * 0.31, gain: 0.9 - i * 0.05 });
    const near = [199.3, 1.6, 4.2, 199.2, 1.5, 0];
    const far = [201.6, 1.55, 11.4, 200.2, 3.4, 0];
    this.aim(...near);
    d.bg(() => d.reveal(1.0));
    await this.dolly(near, far, 3.2, ease.out);
    audio.play('breath', { gain: 0.5 });
    await d.wait(0.8);
    audio.music('endB');
    d.bg(() => this.slide(26, (k) => {
      dawn.gain = 0.35 + k * 0.75;
      shared.uAmbient.value.set(0.1 + k * 0.09, 0.12 + k * 0.11, 0.17 + k * 0.13);
    }, ease.linear));
    for (const x of E.scene(s, who)) {
      if (!x) continue;
      const [name, t] = Array.isArray(x) ? x : [null, x];
      if (name) g.fig(name).lookTarget = g.cutCam.position;
      await this.line(t, name);
    }
    for (const k of who) g.fig(k).lookTarget = away;
    // 고개를 숙였다가 다시 들면 한 층이 더 있다
    const low = [201.6, 1.5, 11.4, 200.9, 0.4, 5];
    await this.dolly(far, low, 0.9);
    map.fourthFloor(true);
    await d.wait(0.35);
    d.bg(() => this.dolly(low, [201.4, 1.6, 11.2, 199.0, 8.2, 0], 3.4));
    this.zoom(56, 47, 3.4);
    await d.wait(1.6);
    audio.play('flicker', { gain: 0.35 });
    await this.line(E.look);
    audio.music(null);
    await d.wait(0.5);
    await d.cover(1.1);
  }

  async demoClear() {
    const { g } = this;
    const E = ENDINGS.B;
    g.setMode('black');
    g.audio.zone('paper');
    g.audio.music('endB');
    g.hud.cover = 1;
    this.clear = { t: 0, a: E.clear, b: E.next };
    await g.director.wait(1.2);
    await g.flow.until(() => g.input.eat('Space', 'Enter', 'KeyE') || g.input.eatClick(), 5.5);
    this.clear = null;
  }

  // ───────── C. 무단잠적 ─────────

  async playC(s, reason) {
    const { g } = this;
    const { director: d, audio, fx, hud } = g;
    const lines = ENDINGS.C.reasons[reason] ?? ENDINGS.C.reasons.caught;
    if (reason === 'suspicion') {
      // 건물주가 경비실 문을 연다
      const she = g.fig('ownerTrue');
      she.steps = true;
      await this.officeDoor(she);
      await d.walk(she, [[3.8, 0, 4.3], [2.95, 0, 5.2]], 0.95);
      await this.line(lines[1].replace(/[“”]/g, ''), 'owner');
      audio.play('stinger', { big: true, gain: 0.8 });
      fx.glitch = 1;
      await d.walk(she, [[2.5, 0, 5.45]], 2.2);
      hud.cover = 1;
      hud.subs = [];
      await d.wait(0.6);
      await d.black([lines[0]], { hold: 1.8 });
    } else if (reason === 'door') {
      // 문밖에 선 사람도 같은 점퍼를 입고 있다
      const me = g.fig('guard');
      await this.officeDoor(me);
      await d.wait(0.9);
      this.zoom(62, 40, 2.4);
      await d.wait(1.3);
      audio.play('stinger', { gain: 0.9 });
      fx.glitch = 0.9;
      await d.wait(0.9);
      hud.cover = 1;
      await d.wait(0.5);
      await d.black(lines, { hold: 1.7 });
    } else if (reason === 'empty') {
      g.setMode('street');
      audio.zone('street');
      this.lens(52);
      const a = [201.2, 1.55, 8, 199.8, 3.2, 0];
      this.aim(...a);
      d.bg(() => d.reveal(1.2));
      d.bg(() => this.dolly(a, [202.6, 1.55, 14.5, 200.2, 3.6, 0], 12, ease.linear));
      for (const t of lines) await this.line(t);
      await d.cover(0.9);
    } else {
      audio.zone('off');
      await d.wait(0.5);
      await d.black(lines, { hold: 1.7 });
    }

    // 기계음 주문이 영상 신호를 덮고, 경비실 모니터가 끊긴다
    const day = 12 + s.day;
    audio.zone('paper');
    audio.play('cut');
    audio.play('static', { dur: 2.6, gain: 0.6 });
    audio.loop('mumble', 1, { line: 0, rate: 1.35, fade: 0.05 });
    hud.cover = 0;
    g.setMode('black');
    this.lost = { cam: ['suspicion', 'door', 'empty'].includes(reason) ? ['CAM 1', '1F 현관'] : ['CAM 3', 'B1 보일러실'], at: `2026-11-${day}  05:59` };
    await g.flow.tween(2.5, (k) => {
      fx.static = k > 0.86 ? 1 : 0.2 + 0.2 * k;
      fx.glitch = 0.25 + 0.6 * k;
    });
    audio.loop('mumble', 0, { fade: 0.02 });
    audio.play('cut');
    this.lost = null;
    hud.cover = 1;
    await d.wait(0.5);
  }

  /** 의자에 앉은 채로 경비실 문이 열리는 것을 본다. who 가 문밖에 서 있다 */
  async officeDoor(who) {
    const { director: d, audio, map, cutCam } = this.g;
    const at = [2.0, 1.32, 5.7, 2.02, 1.0, 4.4];
    audio.zone('office');
    this.lens(62);
    this.aim(...at);
    await d.reveal(0.5);
    map.rig.get('lamp').mode = 'dying';
    audio.play('knock', { pos: [3.8, 1.3, 4.1], n: 2, gap: 0.6 });
    await d.wait(1.5);
    await this.dolly(at, [2.0, 1.32, 5.7, 3.7, 1.25, 4.0], 0.8);
    audio.play('key', { pos: [3.8, 1.1, 4.1] });
    await d.wait(0.5);
    map.setDoor('office', 1);
    audio.play('creak', { pos: [3.8, 1.2, 4.1], dur: 1.1, f: 130 });
    // 문짝이 비켜난 자리에 이미 서 있다
    await this.g.flow.until(() => map.doors.office.open > 0.5, 2);
    who.show(3.94, 0, 3.74, 0).faceTo(2.0, 5.7);
    who.lookTarget = cutCam.position;
    await d.wait(0.6);
  }

  /** 다음 공고가 올라온다 */
  async jobBoard(s) {
    const { g } = this;
    const { director: d, audio, fx, hud, input, flow } = g;
    g.setMode('black');
    audio.zone('paper');
    hud.cover = 0;
    const b = { t: 0, view: 'list', x: 560, y: 420, hot: false, date: `2026-11-${12 + s.day} 06:0${s.day}` };
    this.board = b;
    fx.static = 0.7;
    audio.play('channel');
    const next = (sec) => flow.until(() => input.eat('Space', 'Enter', 'KeyE') || input.eatClick(), sec);
    await next(1.8);
    const x0 = b.x;
    const y0 = b.y;
    await flow.tween(1.7, (k) => {
      b.x = x0 + (246 - x0) * k;
      b.y = y0 + (228 - y0) * k + Math.sin(k * 5) * 9;
    });
    b.hot = true;
    await next(1.7);
    audio.play('select', { bus: audio.ui });
    b.view = 'detail';
    fx.glitch = 0.3;
    await d.wait(2.2);
    // 저쪽에서 누군가 벌써 전화를 걸고 있다
    audio.startRing('bell', 2.9, { gain: 0.4, muffle: 1500 });
    await next(6.2);
    audio.stopRing('bell');
    audio.play('pickup', { gain: 0.8 });
    await d.wait(1);
    audio.play('cut');
    fx.static = 1.2;
    fx.glitch = 1;
    await d.cover(0.9);
    this.board = null;
  }

  // ───────── S. 현명한 퇴사 ─────────

  async playS() {
    const { g } = this;
    const { director: d, audio, map, flow, hud } = g;
    map.props.gateChain.visible = false;
    audio.zone('office');
    this.lens(60);
    const keys = [2.02, 1.24, 5.1, 2.03, 0.74, 4.58];
    this.aim(...SEAT);
    await d.reveal(0.8);
    await d.wait(0.5);
    d.bg(() => this.dolly(SEAT, keys, 1.1));
    this.zoom(60, 46, 1.1);
    await d.wait(1.15);
    map.props.keys.visible = true;
    audio.play('key', { gain: 1 });
    audio.play('thud', { gain: 0.16 });
    await d.wait(1.5);
    // 의자를 밀고 일어나 문으로 간다
    const up = [2.5, 1.56, 5.75, 3.3, 1.35, 4.9];
    this.zoom(46, 62, 1.3);
    await this.dolly(keys, up, 1.3);
    this.steps('lino', 5, 0.42);
    await this.dolly(up, [3.72, 1.58, 5.0, 3.82, 1.4, 3.6], 1.7);
    map.setDoor('office', 1);
    audio.play('doorOpen', { pos: [3.8, 1.1, 4.1] });
    await d.wait(0.7);
    audio.zone('lobby');
    this.steps('concrete', 8, 0.42);
    await this.dolly([3.72, 1.58, 5.0, 3.82, 1.4, 3.6], [3.5, 1.58, 2.5, 0.2, 1.4, 2.0], 1.9);
    await this.dolly([3.5, 1.58, 2.5, 0.2, 1.4, 2.0], [1.15, 1.58, 2.02, -1.4, 1.35, 2.0], 1.7);
    d.gate(1);
    await d.wait(0.9);
    await d.cover(0.7);

    // 정문으로 걸어 나오는 뒷일 없는 사람
    map.setDoor('office', 0, true);
    g.setMode('street');
    audio.zone('street');
    const dawn = map.rig.get('extDawn');
    dawn.on = true;
    dawn.gain = 0.8;
    shared.uAmbient.value.set(0.15, 0.17, 0.22);
    shared.uFogColor.value.set(0.07, 0.085, 0.11);
    this.lens(50);
    const from = [201.9, 1.5, 10.6, 199.4, 2.3, 0];
    this.aim(...from);
    const me = g.fig('guard');
    me.show(199.2, 0, 0.7, 0);
    me.steps = true;
    me.stepGain = 0.5;
    d.bg(() => d.reveal(1.2));
    d.bg(() => this.dolly(from, [202.2, 1.6, 12.4, 200.2, 3.4, 0], 16, ease.linear));
    d.bg(() => d.walk(me, [[199.6, 0, 3.4], [203.3, 0, 7.6], [206.6, 0, 11.6]], 1.25));
    await d.wait(3.4);
    audio.music('endB');
    const w = (this.words = { text: ENDINGS.S.text, n: 0, a: 1 });
    const len = w.text.replace(/\n/g, '').length;
    let hold = 0;
    let last = g.time;
    await flow.until(() => {
      hold -= g.time - last;
      last = g.time;
      while (hold <= 0 && w.n < len) {
        w.n++;
        hold += 0.09;
        if (w.n % 2) audio.play('type', { bus: audio.ui, gain: 0.5 });
      }
      return w.n >= len;
    });
    await d.wait(0.8);
    await flow.until(() => g.input.eat('Space', 'Enter', 'KeyE') || g.input.eatClick(), 4.6);
    await flow.tween(1.2, (k) => {
      w.a = 1 - k;
      hud.cover = k;
    });
    this.words = null;
  }

  steps(floor, n, gap) {
    for (let i = 0; i < n; i++) this.g.audio.step(floor, { delay: i * gap, gain: 0.7 });
  }

  // ───────── 그리기 ─────────

  update(dt) {
    if (this.board) this.board.t += dt;
    if (this.clear) this.clear.t += dt;
  }

  /** 감시 카메라의 신호가 끊긴 모니터 */
  drawLost(ui) {
    const { big } = ui;
    const f = big ? FONT.h3 : FONT.talk;
    ui.osd(this.lost.cam[0], 26, 44, { font: FONT.h2, color: INK.white });
    ui.osd(this.lost.cam[1], 26, 72, { font: f, color: INK.white });
    ui.osd(this.lost.at, 26, big ? 438 : 440, { font: f, color: INK.white });
    if (!ui.blink(1.4)) return;
    ui.rect(190, 206, 260, 58, '#0b0d10', 0.92);
    ui.frame(190, 206, 260, 58, '#cfd3d6', 0.9);
    ui.osd('영상 신호 없음', 320, 223, { align: 'center', color: INK.white });
  }

  draw(ui) {
    if (this.lost) this.drawLost(ui);
    if (this.board) this.drawBoard(ui);
    if (this.write) this.drawWrite(ui);
    if (this.words) this.drawWords(ui);
    this.g.tv.draw(ui);
  }

  /** 민원 일지의 마지막 칸 */
  drawWrite(ui) {
    const w = this.write;
    const { big } = ui;
    ui.dim(0.88);
    const k = big ? 1.36 : 1;
    const x = big ? 320 - (w.w / 2) * k : 320 - w.w / 2;
    const y = big ? Math.max(6, (430 - w.h * k) / 2) : Math.max(24, (440 - w.h) / 2);
    ui.at(k, x, y, () => {
      ui.rect(6, 7, w.w, w.h, '#000', 0.5);
      ui.sheet(w.blank, 0, 0);
      const b = w.box;
      if (w.k > 0) ui.part(w.full, b.x, b.y, Math.ceil(b.w * w.k), b.h);
      if (w.seal) ui.part(w.sealed, w.mark.x, w.mark.y, w.mark.w, w.mark.h);
      // 볼펜 끝이 닿을 자리
      if (w.on && ui.blink(1.5)) ui.rect(b.x + Math.ceil(b.w * w.k) + 1, b.y + 1, 2, 13, '#b3261b');
    });
    if (w.on) ui.osd(ui.input.touch ? '누르고 있기   처리결과를 적는다' : '[E] 누르고 있기   처리결과를 적는다', 320, big ? 446 : 446, { font: big ? FONT.h3 : FONT.body, align: 'center', color: INK.yellow, back: true });
  }

  drawWords(ui) {
    const w = this.words;
    const font = ui.big ? FONT.h3 : FONT.h3;
    const lh = ui.big ? 40 : 38;
    let left = w.n;
    let y = ui.big ? 84 : 92;
    for (const l of w.text.split('\n')) {
      const t = l.slice(0, Math.max(0, left));
      if (t) ui.osd(t, 320 - ui.measure(l, font) / 2, y, { font, color: INK.white, alpha: w.a, back: true });
      left -= l.length;
      y += lh;
    }
  }

  drawClear(ui) {
    const c = this.clear;
    if (!c) return;
    const n = Math.floor(c.t * 14);
    ui.osd(c.a.slice(0, n), 320, 192, { font: FONT.h0, align: 'center', color: INK.yellow });
    if (c.t > 1.6) ui.osd(c.b, 320, 262, { font: FONT.h2, align: 'center', color: INK.white, alpha: Math.min(1, (c.t - 1.6) * 1.4) });
    if (c.t > 2.6 && ui.blink(1)) ui.osd('▶▶', 320, 306, { font: FONT.h3, align: 'center', color: INK.red });
  }

  /** 오래된 구인 게시판 */
  drawBoard(ui) {
    const b = this.board;
    const { big } = ui;
    const X = 30;
    const Y = 30;
    const W = 580;
    const H = 420;
    ui.rect(0, 0, 640, 480, '#241713');
    ui.rect(X, Y, W, H, '#cfcbbd');
    ui.frame(X, Y, W, H, '#f4f1e4');
    ui.rect(X + 3, Y + 3, W - 6, 20, BRICK);
    ui.text(`${JOB_BOARD.site} : ${JOB_BOARD.tag}`, X + 12, Y + 7, { font: FONT.bold, color: '#f2efe2', shadow: false });
    ui.rect(X + W - 21, Y + 6, 14, 14, '#cfcbbd');
    ui.text('×', X + W - 14, Y + 6, { font: FONT.bold, color: '#1a1a1a', align: 'center', shadow: false });
    const T = (t, x, y, o = {}) => ui.text(t, x, y, { color: '#1d1c18', shadow: false, ...o });
    ui.rect(X + 8, Y + 30, W - 16, H - 38, '#f1eee1');
    T(JOB_BOARD.site, X + 22, Y + 42, { font: FONT.h2, color: BRICK });
    T(JOB_BOARD.tag, X + 104, Y + (big ? 48 : 53), { font: big ? FONT.talk : FONT.body, color: '#5b574a' });
    if (!big) T('야간 > 경비 · 관리', X + W - 26, Y + 53, { align: 'right', color: '#5b574a' });
    ui.rect(X + 20, Y + 74, W - 40, 2, BRICK);
    if (b.view === 'list') this.drawList(ui, b, X, Y, W, H, T);
    else {
      const font = big ? FONT.h3 : FONT.talk;
      const lh = big ? 41 : 34;
      T(JOB_BOARD.rows[1][1], X + 24, Y + 90, { font: big ? FONT.talk : FONT.bold, color: '#b3241a' });
      T(`등록  ${b.date}     조회  1`, X + 24, Y + 112, { font: big ? FONT.body : FONT.small, color: '#6b6756' });
      ui.rect(X + 20, Y + 130, W - 40, 1, '#a9a48f');
      JOB_BOARD.detail.forEach(([k, v], i) => {
        const y = Y + (big ? 142 : 146) + i * lh;
        ui.rect(X + 20, y - 7, 76, lh - 7, '#d9d5c4');
        T(k, X + 34, y, { font });
        T(v, X + 110, y - (big ? 0 : 1), { font });
        ui.rect(X + 20, y + lh - 13, W - 40, 1, '#c9c4b2');
      });
      ui.rect(X + W / 2 - 80, Y + 352, 160, 34, BRICK);
      T('전화로 지원하기', X + W / 2, Y + (big ? 359 : 363), { font: big ? FONT.h3 : FONT.bold, color: '#fff7d6', align: 'center' });
    }
    // 저절로 움직이는 커서
    ui.drawCursor(b.x, b.y);
  }

  /** 공고 목록. 작은 화면에서는 번호와 제목만 크게 보여 준다 */
  drawList(ui, b, X, Y, W, H, T) {
    const { big } = ui;
    const font = big ? FONT.h3 : FONT.body;
    const rh = big ? 56 : 36;
    const cols = big ? [X + 26, X + 84] : [X + 26, X + 70, X + 470, X + 516];
    const top = Y + (big ? 86 : 116);
    if (!big) {
      ui.rect(X + 20, Y + 86, W - 40, 22, '#d9d5c4');
      ['번호', '제목', '지역', '급여'].forEach((h, i) => T(h, cols[i], Y + 91, { font: FONT.bold }));
    }
    JOB_BOARD.rows.forEach((r, i) => {
      const y = top + i * rh;
      const ours = i === 1;
      const hot = ours && b.hot;
      if (hot) ui.rect(X + 20, y, W - 40, rh - 4, '#fff3a6');
      cols.forEach((x, k) => {
        const lines = ui.wrap(r[k], font, big ? 460 : 400);
        lines.forEach((l, j) => {
          const ly = y + (big ? (lines.length > 1 ? 4 : 15) : 10) + j * 23;
          T(l, x, ly, { font, color: ours && k === 1 ? '#b3241a' : '#1d1c18' });
          if (hot && k === 1) ui.rect(x, ly + (big ? 21 : 13), ui.measure(l, font), 1, '#b3241a');
        });
      });
      ui.rect(X + 20, y + rh - 3, W - 40, 1, '#c9c4b2');
    });
    if (!big) T('1  2  3  다음', X + W / 2, Y + 312, { align: 'center', color: BRICK });
    T(`마지막 등록  ${b.date}`, X + 26, Y + H - 34, { font: big ? FONT.body : FONT.small, color: '#6b6756' });
  }
}
