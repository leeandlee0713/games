import { clamp, damp, lerp, rng, smooth } from '../engine/math.js';
import { env } from '../world/Env.js';
import { Music } from './Music.js';
import { RATE } from './voices.js';

/** 바람, 발소리, 마을의 소리. 빠르기가 곧 소리의 크기다 */
export class Sound {
  constructor(cfg, voices) {
    this.cfg = cfg;
    this.V = voices;
    this.built = false;
    this.ctx = null;
    this.r = rng(31);
    this.live = 0;
    this.k = 0;
    this.flapT = 0;
    this.fireT = 0;
    this.gustT = 0;
    this.slide = 0;
  }

  /** 소리가 실제로 나고 있는가 */
  get ready() {
    return this.built && this.ctx.state === 'running';
  }

  /** 소리 길을 미리 닦아 둔다. 장치를 여는 데 걸리는 시간을 산을 불러오는 동안 끝낸다 */
  prepare() {
    const AC = window.AudioContext ?? window.webkitAudioContext;
    if (this.ctx || !AC || !this.V) return;
    try {
      this.build(new AC({ latencyHint: 'interactive', sampleRate: RATE }));
    } catch {
      this.ctx = null;
      this.built = false;
    }
  }

  /** 첫 손짓에 켠다. 브라우저는 손짓이 있기 전에는 소리를 내지 못하게 한다 */
  wake() {
    this.prepare();
    if (this.ctx?.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  build(ctx) {
    this.ctx = ctx;
    const gain = (v, to) => {
      const g = ctx.createGain();
      g.gain.value = v;
      g.connect(to);
      return g;
    };
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    // 눌러 담은 만큼 되돌리고, 그래도 넘치는 순간은 둥글게 깎아 찢어지지 않게 한다
    const trim = ctx.createGain();
    trim.gain.value = 0.62;
    const soft = ctx.createWaveShaper();
    const curve = new Float32Array(2049);
    for (let i = 0; i < 2049; i++) {
      const x = (i / 1024 - 1) * 1;
      const a = Math.abs(x);
      curve[i] = Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.26 * Math.tanh((a - 0.7) / 0.26));
    }
    soft.curve = curve;
    const rumble = ctx.createBiquadFilter();
    rumble.type = 'highpass';
    rumble.frequency.value = 46;
    comp.connect(rumble).connect(trim).connect(soft).connect(ctx.destination);
    this.master = gain(this.cfg.vol, comp);
    this.sfx = gain(1, this.master);
    this.amb = gain(1, this.master);
    this.mus = gain(this.cfg.music, this.master);
    const echo = ctx.createConvolver();
    echo.buffer = this.V.echo[0];
    echo.connect(this.master);
    this.wet = gain(0.5, echo);
    const loop = (type, f, q, rate) => {
      const s = ctx.createBufferSource();
      s.buffer = this.V.wind[0];
      s.loop = true;
      s.playbackRate.value = rate;
      const b = ctx.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      const g = gain(0, this.amb);
      s.connect(b).connect(g);
      s.start(0, this.r() * 4);
      return { f: b.frequency, g: g.gain };
    };
    this.low = loop('lowpass', 190, 0.6, 0.7);
    this.mid = loop('bandpass', 420, 0.7, 1);
    this.high = loop('bandpass', 1700, 1.1, 1.35);
    this.hiss = loop('bandpass', 3000, 0.7, 1.6);
    this.music = new Music(this);
    this.built = true;
  }

  /** 한 번 울리는 소리. at 은 듣는 이에게서 본 자리 */
  hit(name, vol = 1, o = {}) {
    if (!this.ready || this.live > 46 || vol < 0.004) return;
    const { ctx } = this;
    const list = this.V[name];
    const s = ctx.createBufferSource();
    s.buffer = list[Math.floor(this.r() * list.length)];
    s.playbackRate.value = (o.rate ?? 1) * (1 + (this.r() - 0.5) * (o.vary ?? 0.12));
    const g = ctx.createGain();
    g.gain.value = vol;
    s.connect(g);
    let out = g;
    if (o.cut) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.cut;
      g.connect(f);
      out = f;
    }
    if (o.pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(o.pan, -1, 1);
      out.connect(p);
      out = p;
    }
    out.connect(o.bus ?? this.sfx);
    if (o.wet) {
      const w = ctx.createGain();
      w.gain.value = o.wet;
      out.connect(w).connect(this.wet);
    }
    this.live++;
    s.onended = () => {
      this.live--;
      g.disconnect();
      out.disconnect();
    };
    s.start(o.when ?? 0);
  }

  /** 세상 한 자리에서 나는 소리 */
  at(name, x, y, z, vol, o = {}) {
    if (!this.ready) return;
    const { ear } = this;
    const dx = x - ear.x;
    const dy = y - ear.y;
    const dz = z - ear.z;
    const d = Math.hypot(dx, dy, dz);
    const far = o.far ?? 60;
    if (d > far) return;
    const v = vol / (1 + (d / (o.near ?? 5)) ** 1.6);
    const pan = d > 0.5 ? ((dx * ear.rx + dz * ear.rz) / d) * 0.8 : 0;
    this.hit(name, v * smooth(far, far * 0.6, d), { ...o, pan, cut: d > 18 ? lerp(9000, 1400, clamp(d / far)) : 0 });
  }

  ui(kind) {
    this.hit(kind === 'ok' ? 'tock' : 'tick', kind === 'ok' ? 0.4 : 0.2, { vary: 0.04 });
  }

  volume() {
    if (!this.built) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.cfg.vol, t, 0.05);
    this.mus.gain.setTargetAtTime(this.cfg.music, t, 0.05);
  }

  /** 몸이 산에 부딪히는 순간 */
  body(e, pl, rock) {
    if (!this.ready) return;
    const stone = rock > 0.5;
    if (e.type === 'step') this.hit(stone ? 'rock' : 'snow', stone ? 0.3 : 0.2 + e.power * 0.32, { rate: 0.95 + e.power * 0.2 });
    else if (e.type === 'hop') {
      this.hit(stone ? 'rock' : 'snow', 0.5, { rate: 0.86 });
      this.hit('spray', 0.16 + e.power * 0.14, { rate: 1.15 });
    } else if (e.type === 'jump') {
      this.hit('snow', 0.42, { rate: 0.92 });
      this.hit('cloth', 0.28, { rate: 1.1 });
    } else if (e.type === 'leap') {
      // 길게 누른 만큼 옷자락이 크게 펄럭이고 바람이 갈라진다
      this.hit('cloth', 0.34 + e.power * 0.24, { rate: 0.78 });
      this.hit('whoosh', 0.12 + e.power * 0.16, { rate: 1.12 });
    } else if (e.type === 'airstep') this.hit('step', 0.5, { wet: 0.2 });
    else if (e.type === 'land') {
      const p = clamp(e.power / 26, 0.05, 1.15);
      this.hit('thump', 0.16 + p * 0.95, { rate: 1.12 - p * 0.24, wet: p > 0.6 ? 0.16 : 0 });
      this.hit('spray', 0.12 + p * 0.42, { rate: 1.05 - p * 0.18 });
      this.hit(stone ? 'rock' : 'snow', 0.3 + p * 0.4, { rate: 0.8 });
      if (stone && p > 0.25) for (let i = 0; i < 3; i++) this.hit('rock', 0.12 + this.r() * 0.16, { rate: 1.1 + this.r() * 0.7, when: this.ctx.currentTime + 0.08 + this.r() * 0.4, pan: this.r() * 1.4 - 0.7 });
    }
  }

  cue(c) {
    const kid = c.kid;
    if (c.type === 'bell') for (let i = 0; i < 3; i++) this.at('bell', 254.2, 1220, -207, 1.5, { near: 40, far: 900, wet: 0.7, vary: 0, when: this.ctx?.currentTime + i * 2.7 });
    else if (c.type === 'chop') this.at('chop', c.x, c.y, c.z, 0.8, { wet: 0.12 });
    else if (c.type === 'clang') this.at('clang', c.x, c.y, c.z, 0.42, { wet: 0.14 });
    else if (c.type === 'sweep') this.at('spray', c.x, c.y, c.z, 0.1, { rate: 1.5 });
    else if (c.type === 'gasp') this.at('cloth', c.x, c.y, c.z, 0.7, { rate: kid ? 1.5 : 1 });
    else if (c.type === 'hoof') this.at('rock', c.x, c.y, c.z, 0.55 * (c.power ?? 1), { rate: 1.35, near: 9 });
    else if (c.type === 'pad') this.at('snow', c.x, c.y, c.z, 0.5 * (c.power ?? 1), { rate: 1.15, near: 9 });
    else if (c.type === 'tree') {
      this.hit('chop', 0.4 + c.power * 0.6, { rate: 0.7 });
      this.hit('spray', 0.5, { rate: 0.7 });
    } else if (c.type === 'drop') this.hit('whoosh', 0.6, { rate: 0.55, wet: 0.2 });
    else if (c.type === 'close') this.hit('whoosh', 0.42, { rate: 1.7, pan: c.pan });
  }

  /** st: { mode: 'play'|'title'|'film'|'still', fires } */
  frame(dt, game, st) {
    if (!this.ready) {
      game.cues.length = 0;
      return;
    }
    const { ctx, r } = this;
    const { pl, rig } = game;
    const eye = game.near.position;
    const e = game.near.matrixWorld.elements;
    this.ear = { x: eye.x, y: eye.y, z: eye.z, rx: e[0], rz: e[2] };
    for (const c of game.cues) this.cue(c);
    game.cues.length = 0;
    const t = ctx.currentTime;
    const mine = !game.view;
    const sp = mine ? pl.speed : 0;
    this.k += (smooth(3, 50, sp) - this.k) * damp(sp > 10 ? 5 : 3, dt);
    this.slide += ((mine && pl.ground && (pl.mode === 'slide' || pl.mode === 'brake') ? clamp(sp / 26) : 0) - this.slide) * damp(12, dt);
    this.gustT += dt;
    if (this.gustT > 0.09) {
      this.gustT = 0;
      const { k } = this;
      const gust = 0.72 + Math.sin(game.t * 0.31) * 0.26 + Math.sin(game.t * 0.83 + 1) * 0.2 + r() * 0.08;
      const high = smooth(400, 1500, eye.y);
      const fog = smooth(700, 600, eye.y) * smooth(430, 500, eye.y);
      const base = lerp(0.05, 0.17, high) * gust * (1 - fog * 0.5);
      const slow = lerp(0.45, 1, game.slow);
      const put = (p, v) => p.setTargetAtTime(v, t, 0.07);
      put(this.low.g, (base * 1.4 + k * 0.62) * slow);
      put(this.low.f, 130 + k * 260);
      put(this.mid.g, base * 0.6 + k ** 1.2 * 0.46 * slow);
      put(this.mid.f, (330 + gust * 150 + k * 620) * lerp(0.6, 1, game.slow));
      put(this.high.g, base * 0.12 * high + k ** 2 * 0.24 * slow + (mine ? pl.glide * 0.16 : 0));
      put(this.high.f, (1300 + k * 1500 + gust * 260) * lerp(0.55, 1, game.slow));
      put(this.hiss.g, this.slide * 0.5);
      put(this.hiss.f, 2100 + this.slide * 1900);
    }
    // 펄럭이는 소매
    this.flapT -= dt * game.slow;
    if (mine && this.flapT <= 0 && sp > 14) {
      this.flapT = lerp(0.3, 0.07, smooth(14, 46, sp)) * (0.6 + r() * 0.8) * (pl.ground ? 2 : 1);
      this.hit('cloth', (0.05 + 0.17 * smooth(14, 46, sp)) * (pl.glide > 0.3 ? 1.6 : 1), { rate: 0.8 + r() * 0.5, pan: r() * 1.2 - 0.6 });
    }
    // 불 타는 소리는 가까운 불에서만
    this.fireT -= dt;
    if (this.fireT <= 0) {
      this.fireT = 0.04 + r() * 0.2;
      for (const f of st.fires) {
        if (!f.flame || r() > 0.45) continue;
        if (Math.abs(f.x - eye.x) < 24 && Math.abs(f.z - eye.z) < 24) this.at('crackle', f.x, f.y, f.z, 0.14 + r() * 0.3 * f.flame, { near: 3.4, far: 24, vary: 0.6 });
      }
    }
    this.music.frame(dt, game, st);
  }
}
