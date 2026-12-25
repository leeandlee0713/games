import * as THREE from 'three';
import { clamp, damp, lerp, rng, smooth } from '../engine/math.js';
import { Input } from '../engine/Input.js';
import { store } from '../engine/store.js';
import { Close } from '../play/Close.js';
import { Dust, Flakes } from '../play/Dust.js';
import { Pilot } from '../play/Pilot.js';
import { Player } from '../play/Player.js';
import { Rig } from '../play/Rig.js';
import { Runner } from '../play/Runner.js';
import { Trail } from '../play/Trail.js';
import { env } from '../world/Env.js';
import { land } from '../world/Land.js';
import { Near } from '../world/Near.js';
import { Runs } from './Runs.js';

export const CFG = { fov: 68, sens: 1, flip: false, shake: 1, assist: 1, dist: 1, slow: true, bars: true, vol: 0.8, music: 0.6, quality: 0, third: false, mini: 2 };

export class Game {
  constructor({ gfx, post, stage, shade, terrain, kit, scatter, solids, village, people, herd }) {
    Object.assign(this, { gfx, post, stage, shade, terrain, kit, scatter, solids, village, people, herd });
    this.gl = gfx.gl;
    this.cfg = { ...CFG, ...(store.get('janseol.cfg') ?? {}) };
    this.input = new Input(gfx.canvas);
    this.near = new THREE.PerspectiveCamera(70, 1, 0.12, 5200);
    this.far = new THREE.PerspectiveCamera(70, 1, 120, 42000);
    this.hold = new THREE.PerspectiveCamera(70, 1, 0.05, 30);
    this.outer = new THREE.Scene();
    this.world = new THREE.Scene();
    this.outer.add(terrain.outer.mesh);
    this.world.add(terrain.inner.mesh);

    this.pl = new Player();
    this.rig = new Rig(this.cfg);
    this.runner = new Runner(stage);
    this.close = new Close();
    /** 지금 이야기하는 사람 */
    this.talk = null;
    this.shadow = new Near(this.gl);
    this.shadow.scene.add(this.runner.whole.fig.shadow);
    post.over = (cam) => stage.draw(cam);
    this.trail = new Trail(terrain);
    this.dust = new Dust();
    this.flakes = new Flakes();
    this.world.add(this.dust.mesh, this.flakes.mesh, scatter.group, village.group);
    this.shadow.scene.add(scatter.shadows, village.shadow, people.shadows, herd.shadows);
    this.pl.solids = solids;
    this.rig.solids = solids;
    this.wind = new THREE.Vector3(6, 0, 3);
    /** 사람 키 높이에서 부는 바람. 골목과 움막에 걸려 약해진다 */
    this.breeze = new THREE.Vector3();
    this.r = rng(77);
    this.t = 0;
    this.slow = 1;
    this.fx = { frost: 0, flash: 0, bar: 0, fade: 0 };
    this.inp = { x: 0, y: 0, yaw: 0, run: false, walk: false, slide: false, jump: false, hold: false };
    this.auto = null;
    this.parts = [{ update() {}, before: (c) => scatter.before(c) }, people, village, herd];
    this.cues = people.cues = herd.cues = [];
    this.runs = new Runs();
    this.view = null;
    this.tmp = new THREE.Vector3();
    this.spawnT = 0;
    gfx.onResize.push((w, h) => {
      this.rig.aspect = w / h;
    });
    this.rig.aspect = gfx.w / gfx.h;
    this.place(205, -196, Math.PI);
  }

  place(x, z, yaw) {
    this.pl.reset(x, z, yaw);
    this.rig.yaw = yaw;
    this.rig.pitch = -0.05;
    this.rig.snapTo(this.pl);
    this.runner.fresh();
    this.trail.cx = null;
  }

  /** 절벽길을 스스로 달린다. 표지 화면과 시험에 쓴다 */
  ride(id) {
    this.auto = new Pilot(id);
    const s = this.auto.start();
    this.place(s.x, s.z, s.yaw);
  }

  tick(real) {
    const dt = real * this.slow;
    this.t += dt;
    const { pl, rig, inp, cfg } = this;
    inp.pace = 1 / Math.max(this.slow, 0.05);
    const gust = 0.75 + Math.sin(this.t * 0.31) * 0.25 + Math.sin(this.t * 0.83 + 1) * 0.18;
    const high = smooth(500, 1500, pl.p.y);
    this.wind.set(6.2, 0, 3.4).multiplyScalar(gust * lerp(0.6, 1.5, high));
    this.breeze.copy(this.wind).multiplyScalar(0.42);

    env.update(dt);
    this.shade.update(dt, !!this.quick);

    if (this.auto) {
      const y = this.auto.aim(pl.p, pl.speed);
      rig.yaw += Math.atan2(Math.sin(y - rig.yaw), Math.cos(y - rig.yaw)) * damp(4.5, dt);
      Object.assign(inp, { x: 0, y: 1, yaw: rig.yaw, run: true, walk: false, slide: false, hold: false });
    } else if (this.idle) Object.assign(inp, { x: 0, y: 0, yaw: rig.yaw, run: false, walk: false, slide: false, jump: false, hold: false });
    else this.control(real);

    pl.update(dt, inp);
    this.trail.move(pl.p.x, pl.p.z);
    this.events(dt);
    this.brush();
    this.trail.flush();
    rig.update(dt, pl, env.uniforms.uLDir.value);
    this.runner.update(dt, pl, rig, pl.speed > 6 || !pl.ground ? this.wind : this.breeze);
    for (const p of this.parts) p.update(dt, this);
    this.close.update(dt, this);
    if (!this.view && !this.hidden) this.runs.update(dt, pl, this.solids);
    this.drift(dt);
    this.dust.vel.value.copy(this.view ? this.tmp.set(0, 0, 0) : pl.v);
    this.dust.thin.value = lerp(3.2, 9, rig.third);
    this.dust.update(dt, this.wind);
    // 구름 위는 맑아 얼음가루만 반짝이고, 구름 속과 아래로는 눈이 내린다
    const y = this.eyeY ?? pl.p.y;
    const under = smooth(690, 560, y);
    this.flakes.update(dt, this.wind, this.view ? this.tmp.set(0, 0, 0) : pl.v, lerp(0.16, 0.92, under), under > 0.3 ? 0 : 1);
    this.lens(real);
  }

  control(dt) {
    const { input, inp, rig } = this;
    // 이야기하는 동안에는 제자리에 서서 듣는다
    if (this.talk) {
      Object.assign(inp, { x: 0, y: 0, yaw: rig.yaw, run: false, slide: false, jump: false, hold: false });
      return;
    }
    const a = input.axis();
    rig.look(input.dx + input.edge.x * 900 * dt, input.dy + input.edge.y * 620 * dt);
    inp.x = a.x;
    inp.y = a.y;
    inp.yaw = rig.yaw;
    inp.run = input.has('ShiftLeft', 'ShiftRight');
    inp.slide = input.has('KeyC') || input.right;
    inp.hold = input.has('Space');
    if (input.hit('Space')) inp.jump = true;
    if (input.hit('KeyV')) this.look(!rig.wantThird);
    this.zoom(input.wheel);
  }

  /** 1인칭과 3인칭을 오간다. 고른 시점은 다음에 열어도 그대로다 */
  look(third) {
    const { rig, cfg } = this;
    if (rig.wantThird === third) return;
    rig.wantThird = cfg.third = third;
    store.set('janseol.cfg', cfg);
    this.onLook?.(third);
  }

  /** 휠로 당기고 물러난다. 3인칭에서 끝까지 당기면 1인칭이 되고, 거기서 물러나면 다시 3인칭이 된다 */
  zoom(n) {
    const { rig, cfg } = this;
    this.pull = n ? (this.pull ?? 0) + n : (this.pull ?? 0) * 0.92;
    if (!n) return;
    if (!rig.wantThird) {
      if (this.pull < 0.6) return;
      cfg.dist = 0.6;
      this.look(true);
    } else if (cfg.dist <= 0.55 && this.pull < -0.6) {
      cfg.dist = 1;
      this.look(false);
    } else {
      cfg.dist = clamp(Math.round((cfg.dist + n * 0.15) * 100) / 100, 0.55, 1.9);
      store.set('janseol.cfg', cfg);
      return;
    }
    this.pull = 0;
  }

  /** 몸이 산에 부딪히는 순간들 */
  events(dt) {
    const { pl, rig, dust, trail } = this;
    const first = rig.third < 0.5;
    const v = pl.v;
    this.runner.talk = !!this.talk;
    for (const e of pl.events) {
      this.runner.feel(e);
      const side = pl.foot * 0.13;
      const cx = Math.cos(pl.yaw);
      const cz = -Math.sin(pl.yaw);
      const rock = pl.n.y < 0.62 ? 0.7 : pl.n.y < 0.75 ? 0.3 : 0.04;
      if (e.type === 'step') {
        trail.stamp(e.x + cx * side, e.z + cz * side, pl.yaw, 0.19, 0.1, 0.8);
        if (pl.speed > 6) dust.burst(e.x + cx * side, e.y, e.z + cz * side, v.x, v.y, v.z, e.power * 0.32, rock);
        rig.hit(1.4 + e.power * 3.2, pl.foot);
      } else if (e.type === 'hop' || e.type === 'jump') {
        trail.stamp(e.x + cx * side, e.z + cz * side, pl.yaw, 0.3, 0.14, 1);
        dust.burst(e.x, e.y, e.z, v.x, v.y, v.z, 0.3 + e.power * 0.35, rock, first ? 0.45 : 0);
        rig.kick(e.type === 'jump' ? 0.36 : 0.34, pl.foot);
      } else if (e.type === 'leap') {
        // 길게 눌러 솟구치면 발밑의 공기가 고리처럼 밀려난다
        for (let i = 0; i < 30; i++) {
          const a = (i / 30) * Math.PI * 2;
          const s = 5 + this.r() * 3;
          dust.add(0, e.x + Math.cos(a) * 0.5, e.y + 0.05, e.z + Math.sin(a) * 0.5, v.x * 0.24 + Math.cos(a) * s, -1.6, v.z * 0.24 + Math.sin(a) * s, 0.45 + this.r() * 0.35, 0.12, 0.6, 0.42 * e.power);
        }
        rig.kick(0.3 * e.power, pl.foot);
      } else if (e.type === 'airstep') {
        for (let i = 0; i < 26; i++) {
          const a = (i / 26) * Math.PI * 2;
          dust.add(0, e.x, e.y - 0.1, e.z, v.x * 0.3 + Math.cos(a) * 6, -1.2, v.z * 0.3 + Math.sin(a) * 6, 0.5 + this.r() * 0.3, 0.1, 0.5, 0.5);
        }
        rig.kick(0.4, pl.foot);
      } else if (e.type === 'land') {
        const p = clamp(e.power / 24, 0.12, 1.4);
        rig.hit(e.power, pl.foot);
        trail.stamp(e.x + cx * side, e.z + cz * side, pl.yaw, 0.32 + p * 0.5, 0.18 + p * 0.3, 1);
        dust.burst(e.x, e.y, e.z, v.x, v.y, v.z, p * 0.9, rock, first ? 0.3 : 0);
        // 튀어 오른 눈이 눈앞을 스친다
        if (first && pl.speed > 9) {
          this.spray(e, p, rock);
          this.fx.frost = Math.min(1, this.fx.frost + p * 0.3);
        }
      } else if (e.type === 'scrape') {
        const a = Math.atan2(v.x, v.z);
        trail.stamp(e.x, e.z, a, 0.42, 0.17, 0.9);
        if (this.r() < 0.5) {
          const s = this.r() < 0.5 ? -1 : 1;
          dust.add(0, e.x, e.y + 0.1, e.z, v.x * 0.55 + cx * s * (1 + this.r() * 4), 1 + this.r() * 3.4 * e.power + Math.max(0, v.y * 0.4), v.z * 0.55 + cz * s * (1 + this.r() * 4), 0.6 + this.r() * 0.7, 0.12, 0.6 + e.power * 0.7, 0.55);
        }
        rig.trauma = Math.max(rig.trauma, 0.16 + e.power * 0.14);
      }
      this.on?.(e, dt);
    }
    pl.events.length = 0;
  }

  /** 착지한 발끝에서 눈이 양옆으로 부챗살처럼 갈라져 눈앞을 스친다 */
  spray(e, p, rock) {
    const { dust, r } = this;
    const { v, yaw } = this.pl;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const n = 12 + p * 30;
    for (let i = 0; i < n; i++) {
      const s = i & 1 ? 1 : -1;
      const w = s * (0.3 + r() * 0.9);
      const out = s * (1.6 + r() * 6.5);
      const f = 0.4 + r() * 1.8;
      const k = 0.8 + r() * 0.3;
      const up = 0.4 + r() * 3.4 * (0.5 + p * 0.6);
      const soft = i % 3 === 0;
      dust.add(soft ? 0 : r() < rock ? 2 : 1, e.x + fx * f - fz * w, e.y + 0.15 + r() * 0.3, e.z + fz * f + fx * w, v.x * k - fz * out, Math.max(v.y, -14) * k + up, v.z * k + fx * out, soft ? 0.35 + r() * 0.4 : 0.4 + r() * 0.6, soft ? 0.1 : 0.01 + r() * 0.03, soft ? 0.5 + r() * 0.5 : 0.01, soft ? 0.34 : 1);
    }
  }

  /** 나무에 부딪히면 가지에 쌓인 눈이 쏟아진다 */
  brush() {
    const { hits } = this.solids;
    if (!hits.length) return;
    const { dust, r, rig, pl } = this;
    for (const h of hits.splice(0)) {
      if (this.t - (this.hitT ?? -9) < 0.25) continue;
      this.hitT = this.t;
      const top = Math.min(h.top, h.y + 7);
      const n = 14 + h.power * 40;
      for (let i = 0; i < n; i++) {
        const a = r() * 6.283;
        const l = 0.3 + r() * 1.5;
        dust.add(0, h.x + Math.cos(a) * l, h.y + 1.6 + r() * (top - h.y), h.z + Math.sin(a) * l, Math.cos(a) * 1.4, -1 - r() * 3, Math.sin(a) * 1.4, 0.8 + r() * 1.1, 0.16, 0.5 + r() * 0.7, 0.6);
        if (i % 3 === 0) dust.add(1, h.x + Math.cos(a) * l, h.y + 2 + r() * (top - h.y), h.z + Math.sin(a) * l, Math.cos(a), -1, Math.sin(a), 1.3, 0.03 + r() * 0.05, 0.02, 1);
      }
      rig.hit(4 + h.power * 12, pl.foot);
      this.cues.push({ type: 'tree', power: h.power });
    }
  }

  /** 능선과 앞길에서 바람에 날리는 눈보라 */
  drift(dt) {
    const { pl, dust, wind, r } = this;
    const at = this.view ? this.near.position : pl.p;
    this.spawnT += dt * (this.idle ? 3 : lerp(9, 34, smooth(6, 40, pl.speed)));
    while (this.spawnT > 1) {
      this.spawnT -= 1;
      const l = 6 + r() * lerp(26, 62, smooth(8, 40, pl.speed));
      const dir = pl.speed > 4 ? Math.atan2(pl.v.x, pl.v.z) + (r() - 0.5) * 1.7 : r() * 6.283;
      const x = at.x + Math.sin(dir) * l;
      const z = at.z + Math.cos(dir) * l;
      const y = land.height(x, z);
      if (Math.abs(y - at.y) > l * 1.7 + 8) continue;
      // 바람을 등진 마루에서 더 세게 인다
      const lee = y - land.height(x + wind.x * 0.6, z + wind.z * 0.6);
      const k = clamp(0.4 + lee * 0.16, 0.12, 1.5);
      dust.add(0, x, y + 0.12, z, wind.x * (1 + r()), 0.5 + r() * 1.6 * k, wind.z * (1 + r()), 1.1 + r() * 1.7, 0.14 + 0.2 * r(), 0.9 + r() * 1.5 * k, 0.16 + 0.3 * k * r());
    }
  }

  lens(dt) {
    const { rig, pl, fx, post } = this;
    const p = post.fx;
    const k = this.view ? 0 : rig.k * (1 - rig.third * 0.45);
    fx.frost = Math.max(0, fx.frost - dt * 0.55);
    fx.flash = Math.max(0, fx.flash - dt * 1.6);
    const bar = this.view ? this.view.bar ?? 0.1 : this.talk && this.cfg.bars ? 0.05 : this.cfg.bars ? 0.062 * smooth(23, 36, pl.speed) : 0;
    fx.bar += (bar - fx.bar) * damp(2.4, dt);
    p.uFrost.value = fx.frost * 0.55;
    p.uFlash.value = fx.flash;
    p.uBar.value = fx.bar;
    p.uFade.value = fx.fade;
    p.uBlur.value = this.view ? 0 : pl.speed * 0.0044 * smooth(14, 36, pl.speed);
    p.uVan.value.copy(rig.van);
    p.uExpo.value = 1.12 * (this.view ? this.view.expo ?? 1 : rig.expo);
    p.uVig.value = 0.5 + k * 0.28;
    post.compose.uniforms.uBarrel.value = this.view ? 0.04 : lerp(0.05, 0.2, k);
  }

  render() {
    const { gl, gfx, post, stage, near, far, hold, rig, runner } = this;
    const v = this.view ?? (this.close.k > 0 ? this.close : null);
    const pos = v ? v.pos : rig.pos;
    const quat = v ? v.quat : rig.quat;
    const fov = v ? v.fov : rig.fov;
    this.eyeY = pos.y;
    for (const c of [near, far, hold]) {
      c.fov = c === hold ? lerp(66, 58, rig.k) : fov;
      c.aspect = gfx.w / gfx.h;
      c.position.copy(pos);
      c.quaternion.copy(quat);
      c.updateProjectionMatrix();
      c.updateMatrixWorld();
    }
    const first = !v && rig.third < 0.35;
    const { whole, low, hands } = runner;
    // 이야기하러 다가서는 카메라가 전령의 머릿속을 지날 때는 몸을 그리지 않는다
    whole.fig.visible = !first && !this.hidden && !(v === this.close && (rig.third < 0.35 || Math.hypot(pos.x - this.pl.p.x, pos.z - this.pl.p.z) < 0.62));
    low.fig.visible = hands.fig.visible = first && !this.hidden;
    whole.fig.shadow.visible = !this.hidden;

    env.uniforms.uEye.value.copy(pos);
    gl.info.reset();
    stage.tint();
    stage.cull(near, hold, pos);
    this.shadow.update(v ? v.focus ?? pos : this.pl.p);
    this.terrain.update(near, far);
    for (const p of this.parts) p.before?.(near, this);
    gl.setRenderTarget(post.scene);
    gl.clear(true, true, false);
    gl.render(this.outer, far);
    gl.clearDepth();
    gl.render(this.world, near);
    post.draw(near);
  }
}
