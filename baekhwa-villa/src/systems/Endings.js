import { FONT, INK } from '../engine/UICanvas.js';
import { ease } from '../engine/Flow.js';
import { shared } from '../engine/PS1Material.js';
import { store } from '../engine/store.js';
import { ENDINGS, JOB_BOARD } from '../data/ScenarioData.js';
import { Sheet, PEN } from './Documents.js';

const META = 'baekhwa.meta';
// 게시판의 머리띠와 단추
const BRICK = '#7e1f14';
const AMBIENT = shared.uAmbient.value.clone();
const FOG = shared.uFogColor.value.clone();

/** 엔딩 세 갈래. A 순응 / B 탈출 / C 무단잠적 */
export class Endings {
  constructor(g) {
    this.g = g;
    this.reset();
  }

  reset() {
    this.board = null;
    this.page = null;
    this.clear = null;
    this.lost = null;
    this.veil = 0;
    shared.uAmbient.value.copy(AMBIENT);
    shared.uFogColor.value.copy(FOG);
  }

  static seen() {
    return store.get(META)?.seen ?? {};
  }

  async play(id, reason) {
    const { g } = this;
    const s = g.s;
    const together = g.pursuit.friends.map((f) => f.kind);
    this.reset();
    g.director.resetWorld();
    g.setMode('cut');
    if (id === 'A') await this.playA(s);
    else if (id === 'B') await this.playB(s, together);
    else await this.playC(s, reason);
    const seen = Endings.seen();
    seen[id] = true;
    store.set(META, { seen });
    g.menu.open('result', { id, title: ENDINGS[id].title });
  }

  /** 카메라를 두 자리 사이로 옮긴다 */
  aim(px, py, pz, lx, ly, lz) {
    const c = this.g.cutCam;
    c.position.set(px, py, pz);
    c.lookAt(lx, ly, lz);
    c.updateMatrixWorld();
  }

  dolly(a, b, sec, e = ease.inOut) {
    return this.g.flow.tween(sec, (k) => this.aim(...a.map((v, i) => v + (b[i] - v) * k)), e);
  }

  lens(fov) {
    this.g.cutCam.fov = fov;
    this.g.cutCam.updateProjectionMatrix();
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
    const seat = [2.02, 1.3, 5.66, 2.02, 1.12, 4.4];
    const face = [1.78, 1.38, 5.1, 2.46, 1.42, 3.6];
    const sill = [1.95, 1.42, 5.02, 1.98, 1.02, 4.05];
    const zoom = (a, b, sec) => d.bg(() => g.flow.tween(sec, (k) => this.lens(a + (b - a) * k)));
    this.lens(60);
    this.aim(...seat);
    map.rig.get('sill').on = true;
    const owner = g.fig('owner');
    owner.show(5.1, 0, 2.6, 0);
    owner.setFace('warm');
    owner.steps = true;
    await d.reveal(1.6);
    await d.wait(0.7);
    await d.walk(owner, [[2.56, 0, 3.5]], 1.0);
    owner.faceTo(1.9, 5.4);
    owner.lookTarget = g.cutCam.position;
    d.bg(() => this.dolly(seat, face, 5));
    zoom(60, 46, 5);
    await d.wait(1.2);
    dlg.open('face');
    for (const l of E.owner) {
      const t = typeof l === 'function' ? l(s) : l;
      if (t) await dlg.say('owner', t);
    }
    dlg.close();
    d.bg(() => this.dolly(face, sill, 1.1));
    zoom(46, 52, 1.1);
    await d.wait(0.9);
    map.props.pay.visible = true;
    audio.play('paper');
    audio.play('thud', { gain: 0.25 });
    await d.wait(0.8);
    map.props.whiteCloth.visible = true;
    audio.play('paper', { gain: 0.6 });
    await d.wait(0.5);
    dlg.open('face');
    await dlg.say('sys', E.pay);
    dlg.close();
    owner.setFace('cold');
    const near = [1.86, 1.4, 4.8, 2.5, 1.45, 3.6];
    d.bg(() => this.dolly(sill, near, 1.4));
    zoom(52, 42, 1.4);
    await d.wait(1.5);
    dlg.open('face');
    for (const t of E.cloth) await dlg.say('owner', t);
    dlg.close();
    await d.cover(1);

    // 이번에는 내가 쓴다
    audio.zone('paper');
    const sheet = new Sheet(400, 330, 'old', 41);
    sheet.holes();
    sheet.t('백화빌라 관리수칙', 200, 22, { font: FONT.h3, align: 'center' });
    sheet.line(128, 48, 144, PEN.black, 0.8, 2);
    this.page = { c: sheet.c, rows: E.rules, n: 0 };
    const total = E.rules.reduce((a, r) => a + r[1].length, 0);
    await d.reveal(0.8);
    while (this.page.n < total) {
      this.page.n++;
      if (this.page.n % 2) audio.play('type', { bus: audio.ui, gain: 0.5 });
      await d.wait(0.045);
    }
    await d.wait(2.6);
    await d.cover(0.8);
    this.page = null;

    // 새 관리원에게 거는 전화
    audio.zone('office');
    owner.show(2.62, 0, 3.3, 0).faceTo(2.0, 5.4);
    owner.lookTarget = g.cutCam.position;
    this.lens(60);
    this.aim(...seat);
    await d.reveal(1.2);
    audio.play('pickup');
    await d.wait(0.8);
    dlg.open('phone');
    for (const t of E.call.slice(0, 2)) await dlg.say('me', t);
    this.g.flow.tween(3.4, (k) => {
      this.veil = k;
    }).catch(() => {});
    await dlg.say('me', E.call[2]);
    dlg.close();
    audio.music('endA');
    await d.wait(3);
    await d.cover(2);
    hud.reset();
    hud.cover = 1;
    this.veil = 0;
  }

  // ───────── B. 진실의 기록 ─────────

  async playB(s, who) {
    const { g } = this;
    const { director: d, audio, hud, map, flow } = g;
    const E = ENDINGS.B;
    g.setMode('street');
    audio.zone('street');
    map.rig.get('extDawn').on = true;
    const dawn = map.rig.get('extDawn');
    dawn.gain = 0.35;
    shared.uAmbient.value.set(0.1, 0.12, 0.17);
    shared.uFogColor.value.set(0.05, 0.065, 0.095);
    this.lens(56);
    const spots = { yun: [200.5, 7.6], oh: [202.9, 8.1] };
    for (const k of who) {
      const f = g.fig(k);
      f.show(spots[k][0], 0, spots[k][1], 0).faceTo(199, 0);
      f.lookTarget = { x: 199.4, y: 4, z: 0 };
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
    d.bg(() => flow.tween(26, (k) => {
      dawn.gain = 0.35 + k * 0.75;
      shared.uAmbient.value.set(0.1 + k * 0.09, 0.12 + k * 0.11, 0.17 + k * 0.13);
    }, ease.linear));
    for (const x of E.scene(s, who)) {
      if (!x) continue;
      const [name, t] = Array.isArray(x) ? x : [null, x];
      if (name) {
        const f = g.fig(name);
        f.lookTarget = g.cutCam.position;
      }
      await this.line(t, name);
    }
    for (const k of who) g.fig(k).lookTarget = { x: 199.4, y: 4, z: 0 };
    // 창문에 하나씩 선다
    const order = [5, 3, 8, 6, 1, 9, 4, 10, 0, 7, 2].filter((i) => i < map.facadeWindows.length);
    for (const i of order) {
      map.watchers(true, i);
      audio.play('flicker', { gain: 0.35 });
      await d.wait(0.34);
    }
    await this.line(E.look);
    audio.music(null);
    audio.startRing('bell', 2.9, { gain: 0.34, muffle: 2600 });
    await this.line(E.call);
    audio.stopRing('bell');
    audio.play('pickup', { gain: 0.8 });
    audio.loop('line', 0.2, { bus: audio.sfx });
    await d.wait(1.1);
    await this.line(E.owner, 'owner');
    audio.loop('line', 0, { fade: 0.02 });
    audio.play('stinger', { gain: 0.5 });
    g.fx.glitch = 1;
    g.fx.static = 1.2;
    hud.cover = 1;
    await d.wait(1.1);
    audio.music('endB');
    this.clear = { t: 0, a: E.clear, b: E.next };
    await d.wait(6.5);
    this.clear = null;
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

  // ───────── C. 무단잠적 ─────────

  async playC(s, reason) {
    const { g } = this;
    const { director: d, audio, map, fx, hud } = g;
    const lines = ENDINGS.C.reasons[reason] ?? ENDINGS.C.reasons.caught;
    if (reason === 'suspicion') {
      // 집주인이 경비실 문을 연다
      audio.zone('office');
      this.lens(62);
      this.aim(2.0, 1.32, 5.7, 2.02, 1.0, 4.4);
      const owner = g.fig('owner');
      owner.setFace('cold');
      owner.steps = true;
      owner.show(3.95, 0, 3.4, 0);
      await d.reveal(0.5);
      map.rig.get('lamp').mode = 'dying';
      audio.play('knock', { pos: [3.8, 1.3, 4.1], n: 2, gap: 0.6 });
      await d.wait(1.5);
      await this.dolly([2.0, 1.32, 5.7, 2.02, 1.0, 4.4], [2.0, 1.32, 5.7, 3.6, 1.2, 4.3], 0.8);
      audio.play('key', { pos: [3.8, 1.1, 4.1] });
      await d.wait(0.5);
      map.setDoor('office', 1);
      audio.play('creak', { pos: [3.8, 1.2, 4.1], dur: 1.1, f: 130 });
      await d.wait(0.6);
      owner.lookTarget = g.cutCam.position;
      await d.walk(owner, [[3.8, 0, 4.3], [2.95, 0, 5.2]], 0.95);
      await this.line(lines[1].replace(/[“”]/g, ''), 'owner');
      audio.play('stinger', { big: true, gain: 0.8 });
      fx.glitch = 1;
      await d.walk(owner, [[2.5, 0, 5.45]], 2.2);
      hud.cover = 1;
      hud.subs = [];
      await d.wait(0.6);
      await d.black([lines[0]], { hold: 1.8 });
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

    // 경비실 모니터의 신호가 끊기고, 다음 공고가 올라온다
    const day = 12 + s.day;
    audio.zone('paper');
    audio.play('cut');
    audio.play('static', { dur: 2.3, gain: 0.6 });
    hud.cover = 0;
    g.setMode('black');
    this.lost = `2026-11-${day}  05:59`;
    await g.flow.tween(2.2, (k) => {
      fx.static = k > 0.88 ? 1 : 0.42;
      fx.glitch = 0.35 + 0.45 * k;
    });
    this.lost = null;
    const b = { t: 0, view: 'list', x: 560, y: 420, hot: false, date: `2026-11-${day} 06:0${s.day}` };
    this.board = b;
    fx.static = 0.7;
    audio.play('channel');
    await d.wait(1.8);
    const x0 = b.x;
    const y0 = b.y;
    await g.flow.tween(1.7, (k) => {
      b.x = x0 + (246 - x0) * k;
      b.y = y0 + (228 - y0) * k + Math.sin(k * 5) * 9;
    });
    b.hot = true;
    await d.wait(1.7);
    audio.play('select', { bus: audio.ui });
    b.view = 'detail';
    fx.glitch = 0.3;
    await d.wait(2.2);
    // 저쪽에서 누군가 벌써 전화를 걸고 있다
    audio.startRing('bell', 2.9, { gain: 0.4, muffle: 1500 });
    await g.flow.until(() => g.input.eat('Space', 'Enter', 'KeyE', 'Escape') || g.input.eatClick(), 6.2);
    audio.stopRing('bell');
    audio.play('pickup', { gain: 0.8 });
    await d.wait(1);
    audio.play('cut');
    fx.static = 1.2;
    fx.glitch = 1;
    await d.cover(0.9);
    this.board = null;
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
    ui.osd('CAM 3', 26, 44, { font: FONT.h2, color: INK.white });
    ui.osd('B1 보일러실', 26, 72, { font: f, color: INK.white });
    ui.osd(this.lost, 26, big ? 438 : 440, { font: f, color: INK.white });
    if (!ui.blink(1.4)) return;
    ui.rect(190, 206, 260, 58, '#0b0d10', 0.92);
    ui.frame(190, 206, 260, 58, '#cfd3d6', 0.9);
    ui.osd('영상 신호 없음', 320, 223, { align: 'center', color: INK.white });
  }

  draw(ui) {
    if (this.lost) this.drawLost(ui);
    if (this.board) this.drawBoard(ui);
    if (this.page) this.drawPage(ui);
    if (this.veil > 0) {
      // 얼굴에 흰 천을 쓴다. 올 사이로 방이 비쳐 보인다
      const y = Math.round(-480 + 480 * Math.min(1, this.veil * 1.15));
      ui.rect(0, y, 640, 480, '#d9d4c4', 0.86);
      for (let j = 0; j < 480; j += 3) ui.rect(0, y + j, 640, 1, '#a9a493', 0.5);
      for (let i = 0; i < 640; i += 3) ui.rect(i, y, 1, 480, '#efeadb', 0.35);
      ui.rect(0, y + 474, 640, 6, '#8d8776', 0.8);
    }
  }

  drawPage(ui) {
    const p = this.page;
    ui.dim(0.86);
    ui.zoom(ui.big ? 1.45 : 1, 320, ui.big ? 236 : 231, () => {
      const x = 120;
      const y = 66;
      ui.rect(x + 6, y + 7, 400, 330, '#000', 0.5);
      ui.sheet(p.c, x, y);
      let left = p.n;
      let ty = y + 72;
      for (const [head, text] of p.rows) {
        if (left <= 0) break;
        ui.text(head, x + 34, ty + 2, { font: FONT.bold, color: PEN.black, shadow: false });
        let used = 0;
        for (const l of ui.wrap(text, FONT.talk, 270)) {
          const t = l.slice(0, Math.max(0, left - used));
          ui.text(t, x + 92, ty, { font: FONT.talk, color: PEN.ball, shadow: false });
          used += l.length + 1;
          ty += 24;
        }
        left -= text.length;
        ty += 14;
      }
    });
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
    const c = ui.x;
    c.fillStyle = '#0a0a0a';
    c.fillRect(Math.round(b.x), Math.round(b.y), 3, 14);
    c.fillRect(Math.round(b.x), Math.round(b.y), 10, 3);
    c.fillStyle = '#ffffff';
    for (let i = 0; i < 10; i++) c.fillRect(Math.round(b.x) + 1, Math.round(b.y) + 1 + i, Math.max(1, 9 - i), 1);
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
