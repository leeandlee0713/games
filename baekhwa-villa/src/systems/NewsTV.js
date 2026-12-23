import * as THREE from 'three';
import { FONT, INK } from '../engine/UICanvas.js';
import { ease } from '../engine/Flow.js';
import { shared } from '../engine/PS1Material.js';
import { NEWS, CREDITS } from '../data/ScenarioData.js';

// 텔레비전 속 화면의 점 수
const W = 128;
const H = 96;
const FPS = 12;
// 화면 밖 어둠에서 크레딧이 올라가는 자리
const ROLL = { x: 526, w: 196, top: 34, end: 336 };
const DARK = new THREE.Color(0, 0, 0);
const V = new THREE.Vector3();

/**
 * 뉴스에 나오는 자료 화면. 게임 속 장소를 다른 카메라로 다시 찍는다.
 * a, b 는 [카메라 자리, 바라보는 곳, 화각] 이고 b 가 있으면 sec 동안 옮겨 간다.
 */
const VIEWS = {
  anchor: {
    a: [[330, 1.5, 2.75], [330, 1.36, 0], 40],
    fog: 0.02,
    on: ['studio'],
    cast: [['anchor', 330, 0, 0.05, 0]],
  },
  altar: {
    a: [[-4.0, -1.35, 5.75], [-8.4, -2.0, 5.5], 62],
    b: [[-4.7, -1.4, 5.6], [-8.4, -1.9, 5.4], 54],
    sec: 12,
    fog: 0.05,
    cap: '지하 보일러실',
    on: ['altarL', 'altarR', 'copLamp'],
    props: ['tape'],
    cast: [['police', -6.4, -3, 7.1, 2.2]],
  },
  villa: {
    a: [[201.6, 1.6, 9.2], [199.0, 2.0, 0], 50],
    b: [[200.9, 1.7, 8.8], [200.9, 6.5, 0], 38],
    sec: 9,
    fog: 0.02,
    cap: '백화빌라 앞',
    on: ['copRed', 'copBlue'],
    props: ['tape'],
    lit: 9,
    cast: [['police', 198.0, 0, 1.5, 0.3], ['police', 201.2, 0, 2.2, -0.5]],
  },
  front: {
    a: [[201.9, 1.6, 10.4], [199.8, 3.0, 0], 50],
    b: [[201.4, 1.6, 9.0], [199.6, 2.8, 0], 47],
    sec: 20,
    fog: 0.02,
    cap: '백화빌라 앞',
    on: ['copRed', 'copBlue'],
    props: ['tape'],
    cast: [['police', 198.0, 0, 1.5, 0.3], ['police', 201.2, 0, 2.2, -0.5]],
  },
  police: {
    a: [[200.6, 1.5, 5.7], [199.75, 1.12, 2.0], 42],
    b: [[200.3, 1.46, 5.1], [199.6, 1.2, 2.2], 34],
    sec: 12,
    fog: 0.02,
    flash: 1.5,
    cap: '검거 현장',
    on: ['copRed', 'copBlue', 'extPorch'],
    cast: [['owner', 199.45, 0, 2.5, 0.25], ['police', 198.8, 0, 2.25, 0.35], ['police', 200.1, 0, 2.2, -0.1], ['cha', 200.85, 0, 1.55, 0.05]],
  },
  missing: {
    a: [[330, 1.45, 2.05], [330, 1.45, -0.4], 20],
    fog: 0.01,
    on: ['studio'],
    wall: true,
    board: 2,
    cast: [['owner', 329.74, 0.13, -0.4, 0.1], ['guard', 330.26, -0.05, -0.4, -0.1]],
  },
  missing1: {
    a: [[330, 1.45, 1.7], [330, 1.47, -0.4], 20],
    fog: 0.01,
    on: ['studio'],
    wall: true,
    board: 1,
    cast: [['guard', 330, -0.04, -0.4, 0]],
  },
  r401: {
    a: [[-6.2, 4.58, 2.4], [-3.6, 4.1, 1.4], 62],
    fog: 0.1,
    flash: 2.2,
    bare: true,
    door401: true,
    cast: [['thing', -3.4, 3, 2.0, -1.5]],
  },
};

const lerp = (a, b, k) => a + (b - a) * k;

/** 불 꺼진 방의 안테나 텔레비전. 정규 엔딩의 크레딧은 모두 이 앞에서 올라간다 */
export class NewsTV {
  constructor(g) {
    this.g = g;
    const near = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false };
    this.rt = new THREE.WebGLRenderTarget(W, H, near);
    this.c = document.createElement('canvas');
    this.c.width = W;
    this.c.height = H;
    this.x = this.c.getContext('2d');
    this.tex = Object.assign(new THREE.CanvasTexture(this.c), near);
    this.cam = new THREE.PerspectiveCamera(50, W / H, 0.05, 60);
    this.u = g.map.tvMat.uniforms;
    this.u.map.value = this.rt.texture;
    this.u.over.value = this.tex;
    this.cast = [];
    this.stop();
  }

  stop() {
    this.on = false;
    this.clearStage();
    this.v = null;
    this.t = 0;
    this.due = 0;
    this.snow = 1;
    this.burst = 0;
    this.roll = 0;
    this.credits = null;
    this.skipped = false;
    this.canSkip = false;
    this.u.uOn.value = 0;
    this.g.map.rig.get('tv').on = false;
  }

  // ───────── 자료 화면 ─────────

  clearStage() {
    const { map } = this.g;
    for (const f of this.cast) f.hide();
    this.cast = [];
    const v = this.v;
    if (!v) return;
    for (const k of v.on ?? []) map.rig.get(k).on = false;
    for (const k of v.props ?? []) map.props[k].visible = false;
    if (v.door401) map.brick401(false);
    if (v.lit) map.lightWindow(v.lit, false);
    map.photoWall.visible = false;
  }

  show(name) {
    const { g } = this;
    const { map } = g;
    this.clearStage();
    const v = { ...VIEWS[name], name, t: 0 };
    this.v = v;
    for (const k of v.on ?? []) map.rig.get(k).on = true;
    for (const k of v.props ?? []) map.props[k].visible = true;
    if (v.door401) map.brick401(true);
    if (v.lit) map.lightWindow(v.lit, true);
    map.photoWall.visible = !!v.wall;
    this.cast = (v.cast ?? []).map(([kind, x, y, z, yaw]) => {
      const f = g.fig(kind, true);
      f.show(x, y, z, yaw);
      return f;
    });
    this.due = 0;
  }

  /** 채널이 튀듯 화면을 바꾼다 */
  cut(name) {
    this.burst = 1;
    this.roll = 1;
    this.g.audio.play('static', { dur: 0.35, gain: 0.35 });
    this.show(name);
  }

  // ───────── 진행 ─────────

  /** 카메라. 처음에는 어둠 한가운데 놓인 텔레비전만 보이고, 크레딧이 오르면 왼쪽으로 비켜 앉는다 */
  sit(k) {
    const c = this.g.cutCam;
    const { pos, look, fov } = this.g.map.tvCam;
    const n = this.g.map.tvNear;
    c.position.lerpVectors(pos, n.pos, k);
    c.lookAt(V.lerpVectors(look, n.look, k));
    c.fov = lerp(fov, n.fov, k);
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }

  async play(id, seen) {
    const { g, u } = this;
    const { director: d, audio, flow, hud } = g;
    this.stop();
    this.on = true;
    this.canSkip = seen;
    g.setMode('cut');
    shared.uFogDensity.value = 0.2;
    shared.uFogColor.value.copy(DARK);
    shared.uAmbient.value.set(0.05, 0.055, 0.075);
    audio.zone('tv');
    this.sit(0);
    const short = id === 'S';
    const end = NEWS[id];
    const lines = short ? [end] : [...NEWS.common, end];
    await d.reveal(1.4);
    await d.wait(short ? 0.5 : 1.3);

    // 틱
    audio.play('tvOn');
    g.map.rig.get('tv').on = true;
    audio.loop('antenna', 0.55, { fade: 0.4 });
    await flow.tween(0.95, (k) => {
      u.uOn.value = k;
    }, ease.linear);
    await d.wait(0.7);
    this.show(lines[0].view);
    this.roll = 1;
    audio.loop('antenna', 0.12, { fade: 1.6 });
    await flow.tween(1.7, (k) => {
      this.snow = 1 - 0.95 * k;
    });
    d.bg(() => flow.tween(short ? 4 : 7.5, (k) => this.sit(k)));
    const parts = lines.map((l) => this.text(l, id).split('|').map((t) => t.trim()));
    const all = parts.flat();
    if (!short) await d.wait(0.6);
    let left = all.reduce((a, t) => a + this.span(t), 0) + lines.length * 0.9 + (short ? 15 : 0);
    this.credits = { y: 0, v: 0, rows: null, h: 0, left };
    for (let i = 0; i < lines.length; i++) {
      if (this.skipped && i < lines.length - 1) continue;
      if (i) {
        this.cut(lines[i].view);
        await d.wait(0.6);
      }
      left -= 0.9;
      for (const t of parts[i]) {
        this.credits.left = left;
        await this.say(t, short ? null : 'anchor');
        left -= this.span(t);
        if (this.skipped && i < lines.length - 1) break;
      }
    }
    this.canSkip = false;
    if (short) {
      this.credits.left = 13;
      await flow.until(() => this.credits.done || g.input.eat('Space', 'Enter', 'KeyE') || g.input.eatClick(), 16);
    } else {
      this.credits.left = 0.5;
      await d.wait(0.5);
    }
    await this.finish(id);
    hud.cover = 1;
    this.stop();
    g.setMode('black');
  }

  /** 사흘째에 사라졌으면 뉴스도 사흘이라고 말한다 */
  text(l, id) {
    return id === 'C' ? l.t.replace('닷새', ['하루', '이틀', '사흘', '나흘', '닷새'][this.g.s.day - 1]) : l.t;
  }

  span(t) {
    return 1.4 + t.length * 0.088;
  }

  /** 앵커의 말 한 토막. 누르면 다음으로 넘어간다 */
  async say(t, who) {
    const { hud, input, flow } = this.g;
    hud.sub(t, 1.05 + t.length * 0.045, who, { plain: true });
    const u = hud.subs[0];
    await flow.until(() => {
      if (this.skipped || hud.subs[0] !== u) return true;
      if (input.eat('Space', 'Enter', 'KeyE') || input.eatClick()) {
        if (u.n < u.text.length) u.n = u.text.length;
        else u.left = Math.min(u.left, 0.12);
      }
      return false;
    });
    if (this.skipped) hud.subs = [];
    await flow.wait(0.22);
  }

  /** 엔딩마다 텔레비전이 다르게 꺼진다 */
  async finish(id) {
    const { g } = this;
    const { director: d, audio, fx } = g;
    if (id === 'B') {
      // 존재하지 않는 호실이 전파에 끼어든다
      audio.play('static', { dur: 1.3, gain: 0.8 });
      audio.play('tear', { gain: 0.7 });
      this.burst = 1.4;
      await d.wait(0.35);
      this.show('r401');
      this.snow = 0.3;
      this.cast[0].lookTarget = this.cam.position;
      fx.glitch = 0.5;
      await d.wait(0.5);
      this.burst = 0.9;
      await d.wait(0.35);
      this.snow = 0.16;
      await d.wait(0.6);
    } else if (id === 'A') {
      audio.play('static', { dur: 1.6, gain: 0.7 });
      await g.flow.tween(0.5, (k) => {
        this.snow = 0.05 + 0.75 * k;
      });
      // 주문이 1초 흐르는 동안 두 사람이 고개를 든다
      for (const f of this.cast) f.lookTarget = this.cam.position;
      audio.loop('mumble', 1.1, { line: 0, rate: 1.15, fade: 0.02 });
      fx.glitch = 0.7;
      await d.wait(1);
      audio.loop('mumble', 0, { fade: 0.02 });
    } else await d.wait(id === 'S' ? 0.4 : 0.7);
    await this.off();
    await d.wait(id === 'C' ? 0.9 : 1.3);
  }

  async off() {
    const { audio, flow, map } = this.g;
    audio.play('tvOff');
    audio.loop('antenna', 0, { fade: 0.03 });
    this.credits = null;
    await flow.tween(0.3, (k) => {
      this.u.uOn.value = 1 - k;
    }, ease.linear);
    map.rig.get('tv').on = false;
  }

  update(dt) {
    if (!this.on) return;
    const { input, map } = this.g;
    if (this.canSkip && this.credits && input.eat('Escape')) this.skipped = true;
    this.t += dt;
    if (this.v) this.v.t += dt;
    this.burst = Math.max(0, this.burst - dt * 2.1);
    this.roll = Math.max(0, this.roll - dt * (0.5 + this.roll * 1.6));
    this.u.uStatic.value = Math.min(1, this.snow + this.burst);
    this.u.uRoll.value = this.roll;
    const f = Math.sin(this.t * 31) * Math.sin(this.t * 17.3);
    map.rig.get('tv').gain = this.u.uOn.value * (0.92 + 0.12 * f + 0.25 * this.burst);
    const c = this.credits;
    if (c?.rows) {
      const rest = Math.max(0, c.h - c.y);
      c.left = Math.max(0.5, c.left - dt);
      const v = Math.min(150, rest / c.left);
      c.v += (v - c.v) * Math.min(1, dt * 1.5);
      c.y += c.v * dt;
      c.done = c.y >= c.h;
    }
  }

  // ───────── 그리기 ─────────

  /** 방송 화면을 찍어 브라운관에 넣는다. 본 화면을 그리기 전에 부른다 */
  render(dt) {
    if (!this.on || this.u.uOn.value <= 0) return;
    this.due -= dt;
    if (this.due > 0) return;
    this.due = 1 / FPS;
    this.paint();
    this.tex.needsUpdate = true;
    const { v, cam } = this;
    if (!v) return;
    const { R, map, scene } = this.g;
    const k = v.b ? ease.inOut(Math.min(1, v.t / v.sec)) : 0;
    const to = v.b ?? v.a;
    cam.position.set(...v.a[0].map((n, i) => lerp(n, to[0][i], k)));
    cam.lookAt(V.set(...v.a[1].map((n, i) => lerp(n, to[1][i], k))));
    cam.fov = lerp(v.a[2], to[2], k);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const { uFogDensity: fog, uFogColor: col, uAmbient: amb, uFlashCol, uFlashPos, uFlashDir } = shared;
    const keep = [fog.value, col.value.clone(), amb.value.clone()];
    fog.value = v.fog;
    col.value.set(0.02, 0.024, 0.034);
    amb.value.set(0.13, 0.14, 0.17);
    if (v.flash) {
      uFlashPos.value.copy(cam.position);
      cam.getWorldDirection(uFlashDir.value);
      uFlashCol.value.set(1, 0.93, 0.78).multiplyScalar(v.flash);
    }
    map.tvScreen.visible = false;
    map.rig.apply(cam.position);
    R.renderTo(this.rt, scene, cam, 0x05060a);
    map.tvScreen.visible = true;
    fog.value = keep[0];
    col.value.copy(keep[1]);
    amb.value.copy(keep[2]);
    uFlashCol.value.set(0, 0, 0);
  }

  /** 자막 바와 사진판. 뚫어 둔 자리로 자료 화면이 비친다 */
  paint() {
    const { x, v } = this;
    x.clearRect(0, 0, W, H);
    if (!v || v.bare) return;
    const put = (t, px, py, font, color, align = 'left') => {
      x.font = font;
      x.textAlign = align;
      x.textBaseline = 'top';
      x.fillStyle = '#000';
      x.fillText(t, px + 1, py + 1);
      x.fillStyle = color;
      x.fillText(t, px, py);
    };
    if (v.board) this.board(put, v.board);
    // 속보 띠
    x.fillStyle = '#c4200f';
    x.fillRect(0, 71, 30, 15);
    x.fillStyle = '#efe9da';
    x.fillRect(30, 71, W - 30, 15);
    x.save();
    x.beginPath();
    x.rect(30, 71, W - 30, 15);
    x.clip();
    x.font = FONT.bold;
    x.textAlign = 'left';
    x.textBaseline = 'top';
    x.fillStyle = '#1a1414';
    const w = Math.ceil(x.measureText(NEWS.ticker).width) + 30;
    const at = Math.round((this.t * 21) % w);
    for (let i = 0; i < 3; i++) x.fillText(NEWS.ticker, 34 - at + i * w, 73);
    x.restore();
    if (Math.floor(this.t * 1.6) % 5) put('속보', 4, 73, FONT.bold, '#fff');
    x.fillStyle = 'rgba(10,9,12,0.86)';
    x.fillRect(0, 86, W, 10);
    put('한밤뉴스', 3, 87, FONT.tiny, '#e8e2d2');
    put('오전 7:00', W - 3, 87, FONT.tiny, '#c9c2b0', 'right');
    if (v.cap) {
      x.font = FONT.tiny;
      const cw = Math.ceil(x.measureText(v.cap).width) + 6;
      x.fillStyle = 'rgba(10,9,12,0.72)';
      x.fillRect(3, 4, cw, 11);
      put(v.cap, 6, 5, FONT.tiny, '#fff');
    }
  }

  board(put, n) {
    const { x } = this;
    const win = n === 2 ? [[12, 18, 46, 40], [70, 18, 46, 40]] : [[39, 16, 50, 43]];
    const names = n === 2 ? ['건물주 (50대)', '야간 관리원'] : ['야간 관리원'];
    x.fillStyle = '#241a1c';
    x.fillRect(0, 0, W, 71);
    for (let i = 0; i < 71; i += 3) {
      x.fillStyle = 'rgba(255,255,255,0.03)';
      x.fillRect(0, i, W, 1);
    }
    win.forEach(([a, b, w, h], i) => {
      x.fillStyle = '#e9e2cf';
      x.fillRect(a - 2, b - 2, w + 4, h + 4);
      x.clearRect(a, b, w, h);
      put(names[i], a + w / 2, b + h + 3, FONT.tiny, '#fff', 'center');
    });
    put(n === 2 ? '행방 추적 중' : '실종', W / 2, 2, FONT.bold, '#ff7a63', 'center');
  }

  /** 텔레비전 바깥의 어둠으로 올라가는 이름들 */
  draw(ui) {
    const c = this.credits;
    if (!this.on || !c) return;
    const { big } = ui;
    c.rows ??= this.lay(ui, c);
    for (const r of c.rows) {
      const y = Math.round(ROLL.end + r.y - c.y);
      if (y < ROLL.top - 30 || y > ROLL.end) continue;
      const a = Math.min(1, (ROLL.end - y) / 34, (y - ROLL.top) / 30);
      if (a > 0) ui.text(r.t, ROLL.x, y, { font: r.f, color: r.c, align: 'center', alpha: a });
    }
    if (this.canSkip && !ui.input.touch) ui.text('ESC  뉴스 건너뛰기', 616, big ? 14 : 16, { font: FONT.small, color: INK.dim, align: 'right' });
  }

  lay(ui, c) {
    const { big } = ui;
    const small = big ? FONT.talk : FONT.small;
    const main = big ? FONT.h3 : FONT.talk;
    const rows = [];
    let y = 0;
    const add = (t, f, col, lh) => {
      for (const l of ui.wrap(t, f, ROLL.w)) {
        rows.push({ t: l, f, c: col, y });
        y += lh;
      }
    };
    CREDITS.forEach((r, i) => {
      if (!r) {
        y += big ? 30 : 26;
        return;
      }
      if (r[0]) add(r[0], small, INK.dim, big ? 21 : 15);
      if (r[1]) add(r[1], i ? main : big ? FONT.h2 : FONT.h3, i ? INK.white : INK.yellow, big ? 27 : i ? 21 : 27);
      y += big ? 14 : 11;
    });
    c.h = y + ROLL.end - ROLL.top;
    return rows;
  }
}
