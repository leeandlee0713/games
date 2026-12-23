/**
 * 모든 소리를 Web Audio 로 직접 합성한다. 외부 음원은 하나도 쓰지 않는다.
 *
 *  앰비언스 : 60Hz 형광등 험 / 테이프 히스 / 지하 저주파 드론 / 바깥바람 / 물방울
 *  효과음   : 전화벨, 인터폰, 팩스, 철문, 발소리, 차단기, 밸브, 소각로, 스팅어 …
 *  목소리   : 포먼트 필터로 만든 웅얼거림과 "백, 백, 백…" 독경
 */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

/** 구역별 소리 배합 */
const ZONES = {
  off: { hum: 0, hiss: 0, drone: 0, wind: 0, room: 0, hall: 0 },
  title: { hum: 0, hiss: 1, drone: 0.4, wind: 0.75, room: 0, hall: 0.3 },
  office: { hum: 0.34, hiss: 0.75, drone: 0.12, wind: 0.05, room: 0.24, hall: 0 },
  lobby: { hum: 0.95, hiss: 0.65, drone: 0.22, wind: 0.18, room: 0.1, hall: 0.24 },
  stairs: { hum: 0.55, hiss: 0.6, drone: 0.4, wind: 0.1, room: 0, hall: 0.52 },
  f2: { hum: 0.85, hiss: 0.6, drone: 0.38, wind: 0.08, room: 0.06, hall: 0.36 },
  b1: { hum: 0.26, hiss: 0.6, drone: 1, wind: 0, room: 0, hall: 0.56 },
  altar: { hum: 0, hiss: 0.5, drone: 1.25, wind: 0, room: 0.28, hall: 0.14 },
  street: { hum: 0, hiss: 0.6, drone: 0.1, wind: 1, room: 0, hall: 0.12 },
  paper: { hum: 0, hiss: 0.9, drone: 0.3, wind: 0, room: 0.1, hall: 0.2 },
};

/** 사람마다 다른 목소리. f 는 기본 주파수, k 는 성도 길이 배율 */
const VOICES = {
  owner: { f: 104, k: 0.95, wob: 5, g: 1 },
  granny: { f: 176, k: 1.1, wob: 13, g: 1 },
  courier: { f: 142, k: 1.02, wob: 3, g: 1 },
  oh: { f: 126, k: 0.98, wob: 3, g: 1 },
  yun: { f: 214, k: 1.18, wob: 5, g: 0.9 },
  han: { f: 113, k: 0.97, wob: 7, g: 0.8 },
  police: { f: 98, k: 0.92, wob: 0, g: 1 },
  cult: { f: 88, k: 0.9, wob: 0, g: 1 },
  noise: { f: 0, k: 1, wob: 0, g: 1 },
};

const VOWELS = [
  [780, 1250, 2600], // 아
  [560, 1880, 2550], // 애
  [560, 950, 2500], // 어
  [430, 820, 2450], // 오
  [330, 900, 2300], // 우
  [380, 1450, 2400], // 으
  [300, 2250, 2950], // 이
];

export class AudioEngine {
  constructor(ctx = null) {
    this.ctx = ctx;
    this.ready = false;
    this.volume = 0.8;
    this.zoneName = 'off';
    this.power = true;
    this.loops = {};
    this.rings = {};
    this.heart = 0;
    this._heartT = 0;
    this.tension = 0;
    this.duck = 1;
    this._drip = 3;
    this._creak = 9;
    this.mus = null;
    if (ctx) this.build();
  }

  /** 브라우저는 첫 클릭·키 입력 뒤에만 소리를 허락한다 */
  init() {
    if (this.ready) {
      this.ctx.resume?.();
      return;
    }
    const AC = window.AudioContext ?? window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC({ latencyHint: 'interactive' });
    } catch {
      return;
    }
    this.build();
    this.ctx.resume?.();
  }

  build() {
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.volume ** 1.5;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -15;
    comp.knee.value = 14;
    comp.ratio.value = 5;
    comp.attack.value = 0.003;
    comp.release.value = 0.22;
    // 테이프에 눌린 듯한 부드러운 포화
    const sat = c.createWaveShaper();
    const curve = new Float32Array(1025);
    for (let i = 0; i < 1025; i++) {
      const x = i / 512 - 1;
      curve[i] = Math.tanh(x * 1.5) / Math.tanh(1.5);
    }
    sat.curve = curve;
    this.master.connect(comp);
    comp.connect(sat);
    sat.connect(c.destination);

    const bus = (v) => {
      const g = c.createGain();
      g.gain.value = v;
      g.connect(this.master);
      return g;
    };
    this.sfx = bus(0.9);
    this.amb = bus(0.85);
    this.ui = bus(0.7);
    this.musBus = bus(0.55);

    this.white = this.noiseBuffer('white', 2.3);
    this.pink = this.noiseBuffer('pink', 4.1);
    this.brown = this.noiseBuffer('brown', 5.3);

    this.revIn = c.createGain();
    this.revRoom = c.createConvolver();
    this.revRoom.buffer = this.impulse(0.45, 9, 0.35);
    this.revHall = c.createConvolver();
    this.revHall.buffer = this.impulse(2.3, 2.7, 0.62);
    this.gRoom = c.createGain();
    this.gHall = c.createGain();
    this.gRoom.gain.value = this.gHall.gain.value = 0;
    this.revIn.connect(this.revRoom).connect(this.gRoom).connect(this.master);
    this.revIn.connect(this.revHall).connect(this.gHall).connect(this.master);

    this.buildAmbience();
    this.ready = true;
    this.zone(this.zoneName, 0.05);
  }

  noiseBuffer(kind, sec) {
    const c = this.ctx;
    const n = Math.floor(c.sampleRate * sec);
    const buf = c.createBuffer(1, n, c.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'white') d[i] = w;
      else if (kind === 'pink') {
        b0 = 0.99765 * b0 + w * 0.099046;
        b1 = 0.963 * b1 + w * 0.2965164;
        b2 = 0.57 * b2 + w * 1.0526913;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.22;
      } else {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.4;
      }
    }
    // 이음매에서 딱 소리가 나지 않게 끝을 앞과 섞는다
    const x = Math.floor(c.sampleRate * 0.05);
    for (let i = 0; i < x; i++) {
      const k = i / x;
      d[n - x + i] = d[n - x + i] * (1 - k) + d[i] * k;
    }
    return buf;
  }

  impulse(sec, decay, damp) {
    const c = this.ctx;
    const n = Math.floor(c.sampleRate * sec);
    const buf = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let y = 0;
      for (let i = 0; i < n; i++) {
        const t = i / c.sampleRate;
        const a = Math.exp(-t * decay);
        const k = clamp(1 - damp * (1 - Math.exp(-t * 4)) - 0.12, 0.06, 1);
        y += ((Math.random() * 2 - 1) - y) * k;
        d[i] = y * a * (i < 300 ? i / 300 : 1);
      }
      for (const [t, g] of [[0.011, 0.5], [0.019, 0.42], [0.031, 0.34], [0.047, 0.26], [0.071, 0.2]]) {
        const i = Math.floor((t + ch * 0.0023) * c.sampleRate);
        if (i < n) d[i] += g;
      }
    }
    return buf;
  }

  // ───────── 기본 부품 ─────────

  get t() {
    return this.ctx.currentTime;
  }

  /** 한 번 울리고 사라지는 소리의 출구. 위치가 있으면 머리 전달 함수로 방향을 준다 */
  out(o = {}) {
    const c = this.ctx;
    const g = c.createGain();
    g.gain.value = o.gain ?? 1;
    let n = g;
    if (o.muffle) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.muffle;
      f.Q.value = 0.3;
      n.connect(f);
      n = f;
    }
    if (o.pos) {
      const p = c.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = o.ref ?? 1.3;
      p.rolloffFactor = o.roll ?? 1.25;
      p.maxDistance = 40;
      const q = Array.isArray(o.pos) ? o.pos : [o.pos.x, o.pos.y, o.pos.z];
      p.positionX.value = q[0];
      p.positionY.value = q[1];
      p.positionZ.value = q[2];
      n.connect(p);
      n = p;
      g.panner = p;
    } else if (o.pan) {
      const p = c.createStereoPanner();
      p.pan.value = o.pan;
      n.connect(p);
      n = p;
    }
    n.connect(o.bus ?? this.sfx);
    const wet = o.wet ?? 1;
    if (wet > 0 && !o.bus) {
      const w = c.createGain();
      w.gain.value = wet;
      n.connect(w);
      w.connect(this.revIn);
    }
    return g;
  }

  filter(type, f, q = 0.7) {
    const b = this.ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    return b;
  }

  /** 짧은 음 하나 */
  tone(dest, t, f, dur, o = {}) {
    const c = this.ctx;
    const s = c.createOscillator();
    s.type = o.type ?? 'sine';
    s.frequency.setValueAtTime(f, t);
    if (o.to) s.frequency.exponentialRampToValueAtTime(Math.max(1, o.to), t + (o.sweep ?? dur));
    const g = c.createGain();
    const a = o.a ?? 0.003;
    const v = o.g ?? 0.5;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(v, t + a);
    if (o.hold) g.gain.setValueAtTime(v, t + a + o.hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, a + 0.01));
    s.connect(g).connect(dest);
    s.start(t);
    s.stop(t + dur + 0.03);
    return s;
  }

  /** 걸러낸 잡음 한 토막 */
  hit(dest, t, dur, o = {}) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = o.buf ?? this.white;
    s.loop = true;
    s.playbackRate.value = o.rate ?? 1;
    const f = this.filter(o.type ?? 'bandpass', o.f ?? 1000, o.q ?? 0.8);
    if (o.to) {
      f.frequency.setValueAtTime(o.f, t);
      f.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), t + dur);
    }
    const g = c.createGain();
    const a = o.a ?? 0.002;
    const v = o.g ?? 0.5;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(v, t + a);
    if (o.hold) g.gain.setValueAtTime(v, t + a + o.hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, a + 0.01));
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random() * 1.8);
    s.stop(t + dur + 0.03);
    return g;
  }

  /** 금속성 울림. partials = [배수, 세기, 감쇠초] */
  ring(dest, t, base, partials, g = 1) {
    for (const [r, a, d] of partials) this.tone(dest, t, base * r * rnd(0.995, 1.005), d, { g: a * g, a: 0.001 });
  }

  shaper(amount) {
    const s = this.ctx.createWaveShaper();
    const n = 513;
    const k = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      k[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x));
    }
    s.curve = k;
    return s;
  }

  // ───────── 앰비언스 ─────────

  buildAmbience() {
    const c = this.ctx;
    const mk = (v = 0) => {
      const g = c.createGain();
      g.gain.value = v;
      g.connect(this.amb);
      return g;
    };
    const loop = (buf, dest, rate = 1) => {
      const s = c.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.playbackRate.value = rate;
      s.connect(dest);
      s.start();
      return s;
    };
    const lfo = (f, depth, param) => {
      const o = c.createOscillator();
      o.frequency.value = f;
      const g = c.createGain();
      g.gain.value = depth;
      o.connect(g).connect(param);
      o.start();
    };

    // 형광등 안정기: 60Hz 와 그 배음
    this.gHum = mk();
    const humMix = c.createGain();
    humMix.gain.value = 0.05;
    for (const [f, a, type] of [[60, 0.9, 'sine'], [120, 0.62, 'triangle'], [180, 0.2, 'sine'], [240, 0.22, 'sawtooth'], [360, 0.05, 'sawtooth'], [2140, 0.012, 'sine']]) {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.value = f;
      const g = c.createGain();
      g.gain.value = a;
      o.connect(g).connect(humMix);
      o.start();
    }
    humMix.connect(this.gHum);
    lfo(0.37, 0.006, humMix.gain);

    // 테이프 히스
    this.gHiss = mk();
    const hp = this.filter('highpass', 2600, 0.4);
    const hg = c.createGain();
    hg.gain.value = 0.016;
    loop(this.white, hp);
    hp.connect(hg).connect(this.gHiss);
    lfo(0.21, 0.003, hg.gain);

    // 지하 드론: 어긋난 저음 두 개가 맥놀이를 만든다
    this.gDrone = mk();
    const dl = this.filter('lowpass', 105, 1.1);
    const dg = c.createGain();
    dg.gain.value = 0.125;
    for (const [f, type, a] of [[36.6, 'sawtooth', 0.5], [37.05, 'sawtooth', 0.5], [54.7, 'triangle', 0.42], [73.5, 'sine', 0.2]]) {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.value = f;
      const g = c.createGain();
      g.gain.value = a;
      o.connect(g).connect(dl);
      o.start();
    }
    const bn = c.createGain();
    bn.gain.value = 0.7;
    loop(this.brown, bn);
    bn.connect(dl);
    dl.connect(dg).connect(this.gDrone);
    lfo(0.07, 34, dl.frequency);
    lfo(0.11, 0.05, dg.gain);

    // 바깥바람
    this.gWind = mk();
    const wf = this.filter('bandpass', 420, 0.9);
    const wg = c.createGain();
    wg.gain.value = 0.11;
    loop(this.pink, wf, 0.8);
    wf.connect(wg).connect(this.gWind);
    lfo(0.09, 190, wf.frequency);
    lfo(0.17, 0.05, wg.gain);

    // 긴장이 오르면 깔리는 높은 현 소리
    this.gTension = mk();
    const tg = c.createGain();
    tg.gain.value = 0.02;
    const tf = this.filter('bandpass', 1500, 0.8);
    for (const f of [622.3, 659.3, 698.5, 987.8, 1046.5]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = rnd(-14, 14);
      o.connect(tf);
      o.start();
      lfo(rnd(4, 7), 7, o.detune);
    }
    tf.connect(tg).connect(this.gTension);
  }

  ramp(param, v, sec = 0.6) {
    const t = this.t;
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
    param.linearRampToValueAtTime(v, t + sec);
  }

  zone(name, sec = 0.9) {
    if (!ZONES[name]) return;
    const same = this.zoneName === name;
    this.zoneName = name;
    if (!this.ready || (same && sec > 0.1 && this._zoned)) return;
    this._zoned = true;
    const z = ZONES[name];
    this.ramp(this.gHum.gain, this.power ? z.hum : 0, sec);
    this.ramp(this.gHiss.gain, z.hiss, sec);
    this.ramp(this.gDrone.gain, z.drone, sec);
    this.ramp(this.gWind.gain, z.wind, sec);
    this.ramp(this.gRoom.gain, z.room, sec);
    this.ramp(this.gHall.gain, z.hall, sec);
  }

  setPower(on) {
    this.power = on;
    if (this.ready) this.ramp(this.gHum.gain, on ? ZONES[this.zoneName].hum : 0, on ? 0.5 : 0.06);
  }

  setTension(v) {
    if (Math.abs(v - this.tension) < 0.02) return;
    this.tension = v;
    if (this.ready) this.ramp(this.gTension.gain, v, 0.35);
  }

  setVolume(v) {
    this.volume = clamp(v, 0, 1);
    if (this.ready) this.ramp(this.master.gain, this.volume ** 1.5 * this.duck, 0.08);
  }

  /** 창이 가려져 있는 동안에는 소리도 멈춘다 */
  sleep(on) {
    if (!this.ready) return;
    (on ? this.ctx.suspend() : this.ctx.resume()).catch(() => {});
  }

  listener(pos, look) {
    if (!this.ready) return;
    const l = this.ctx.listener;
    if (l.positionX) {
      l.positionX.value = pos.x;
      l.positionY.value = pos.y;
      l.positionZ.value = pos.z;
      l.forwardX.value = look.x;
      l.forwardY.value = look.y;
      l.forwardZ.value = look.z;
    } else {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(look.x, look.y, look.z, 0, 1, 0);
    }
  }

  /** 게임 시간으로 도는 반복음. 일시정지하면 같이 멈춘다 */
  update(dt) {
    if (!this.ready) return;
    for (const k in this.rings) {
      const r = this.rings[k];
      r.t -= dt;
      if (r.t <= 0) {
        this.play(k, r.opts);
        r.t = r.every;
      }
    }
    if (this.heart > 0.04) {
      this._heartT -= dt;
      if (this._heartT <= 0) {
        this._heartT = 1.05 - this.heart * 0.62;
        this.play('heart', { gain: 0.3 + this.heart * 0.8 });
      }
    }
    const z = this.zoneName;
    if (z === 'b1' || z === 'altar' || z === 'stairs') {
      this._drip -= dt;
      if (this._drip <= 0) {
        this._drip = rnd(0.7, 4.2) * (z === 'b1' ? 1 : 3);
        this.play('drip', { gain: rnd(0.12, 0.4), pan: rnd(-0.9, 0.9) });
      }
    }
    if (z !== 'title' && z !== 'off' && z !== 'street' && z !== 'paper') {
      this._creak -= dt;
      if (this._creak <= 0) {
        this._creak = rnd(11, 30);
        const s = pick(['pipe', 'settle', 'settle']);
        this.play(s, { gain: z === 'office' ? 0.16 : 0.3, pan: rnd(-1, 1), muffle: z === 'office' ? 700 : 0 });
      }
    }
    if (this.mus) this.updateMusic(dt);
  }

  /** 전화벨·인터폰·경보처럼 받을 때까지 울리는 소리 */
  startRing(name, every, opts = {}) {
    this.rings[name] = { every, t: 0, opts };
  }

  stopRing(name) {
    delete this.rings[name];
  }

  stopAll() {
    this.rings = {};
    this.heart = 0;
    this.setTension(0);
    for (const k in this.loops) this.loop(k, 0, { fade: 0.15 });
    this.music(null);
  }

  // ───────── 이어지는 소리 ─────────

  /** level 0 이면 끈다 */
  loop(name, level, o = {}) {
    if (!this.ready) return;
    let l = this.loops[name];
    if (level <= 0) {
      if (!l) return;
      delete this.loops[name];
      this.ramp(l.g.gain, 0, o.fade ?? 0.3);
      const stop = this.t + (o.fade ?? 0.3) + 0.05;
      for (const s of l.src) s.stop(stop);
      return;
    }
    if (!l) {
      const g = this.out({ gain: 0, pos: o.pos, muffle: o.muffle, wet: o.wet, ref: o.ref, roll: o.roll, bus: o.bus });
      l = { g, src: [], node: {} };
      this[`loop_${name}`](l, o);
      this.loops[name] = l;
    }
    if (l.level !== level) {
      l.level = level;
      this.ramp(l.g.gain, level, o.fade ?? 0.25);
    }
    return l;
  }

  srcNoise(l, buf, rate = 1) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.playbackRate.value = rate;
    s.start(this.t, Math.random());
    l.src.push(s);
    return s;
  }

  srcOsc(l, type, f) {
    const s = this.ctx.createOscillator();
    s.type = type;
    s.frequency.value = f;
    s.start();
    l.src.push(s);
    return s;
  }

  /** 전화선 잡음 */
  loop_line(l) {
    const c = this.ctx;
    const bp = this.filter('bandpass', 1700, 0.7);
    const g = c.createGain();
    g.gain.value = 0.16;
    this.srcNoise(l, this.white).connect(bp);
    bp.connect(g).connect(l.g);
    // 드문드문 튀는 잡음
    const cr = c.createGain();
    cr.gain.value = 0;
    const buf = c.createBuffer(1, c.sampleRate * 3, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < 70; i++) {
      const p = Math.floor(Math.random() * (d.length - 200));
      const a = Math.random() * 0.9;
      for (let j = 0; j < 90; j++) d[p + j] += (Math.random() * 2 - 1) * a * Math.exp(-j / 18);
    }
    cr.gain.value = 0.4;
    this.srcNoise(l, buf).connect(cr).connect(l.g);
    const h = this.srcOsc(l, 'sawtooth', 120);
    const hg = c.createGain();
    hg.gain.value = 0.018;
    h.connect(hg).connect(l.g);
  }

  loop_steam(l) {
    const c = this.ctx;
    const f = this.filter('highpass', 1900, 0.5);
    const g = c.createGain();
    g.gain.value = 0.3;
    this.srcNoise(l, this.white).connect(f);
    f.connect(g).connect(l.g);
    const o = this.srcOsc(l, 'sine', 9);
    const og = c.createGain();
    og.gain.value = 0.07;
    o.connect(og).connect(g.gain);
    const w = this.srcOsc(l, 'sine', 2350);
    const wg = c.createGain();
    wg.gain.value = 0.025;
    w.connect(wg).connect(l.g);
    l.node.whistle = w;
  }

  loop_fire(l) {
    const c = this.ctx;
    const f = this.filter('lowpass', 430, 0.6);
    const g = c.createGain();
    g.gain.value = 0.9;
    this.srcNoise(l, this.brown, 1.5).connect(f);
    f.connect(g).connect(l.g);
    const buf = c.createBuffer(1, c.sampleRate * 4, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < 120; i++) {
      const p = Math.floor(Math.random() * (d.length - 700));
      const a = Math.random() ** 2;
      const n = 60 + Math.random() * 500;
      for (let j = 0; j < n; j++) d[p + j] += (Math.random() * 2 - 1) * a * Math.exp(-j / (n / 5));
    }
    const cg = c.createGain();
    cg.gain.value = 0.6;
    this.srcNoise(l, buf).connect(this.filter('bandpass', 2100, 0.6)).connect(cg).connect(l.g);
  }

  /** 201호 문 너머에서 새어 나오는 독경. 박자가 맞았다 어긋났다 한다 */
  loop_mumble(l) {
    const c = this.ctx;
    const sec = 9.6;
    const n = Math.floor(c.sampleRate * sec);
    const buf = c.createBuffer(1, n, c.sampleRate);
    const d = buf.getChannelData(0);
    const voices = [[84, 0], [92, 0.03], [101, -0.02], [126, 0.05]];
    for (const [f0, off] of voices) {
      let ph = Math.random();
      for (let s = 0; s < 24; s++) {
        const st = Math.floor((s * 0.4 + 0.05 + off + Math.random() * 0.018) * c.sampleRate);
        const len = Math.floor(0.27 * c.sampleRate);
        for (let i = 0; i < len; i++) {
          const k = i / len;
          const f = f0 * (1 + 0.05 * Math.sin(k * 3) - (s % 8 === 7 ? k * 0.12 : 0));
          ph += f / c.sampleRate;
          const saw = (ph % 1) * 2 - 1;
          const env = Math.min(1, i / 420) * (k > 0.72 ? Math.max(0, (1 - k) / 0.28) : 1);
          const p = st + i;
          if (p >= 0 && p < n) d[p] += saw * env * 0.2;
        }
      }
    }
    const src = this.srcNoise(l, buf);
    const sum = c.createGain();
    sum.gain.value = 1;
    for (const [f, q, a] of [[520, 6, 1], [1750, 8, 0.45], [2500, 8, 0.15]]) {
      const b = this.filter('bandpass', f, q);
      const g = c.createGain();
      g.gain.value = a * 2.2;
      src.connect(b);
      b.connect(g).connect(sum);
    }
    sum.connect(l.g);
  }

  /** 비상 전원으로 도는 낮은 경보 */
  loop_emergency(l) {
    const c = this.ctx;
    const a = this.srcOsc(l, 'sawtooth', 196);
    const b = this.srcOsc(l, 'sawtooth', 207.6);
    const lf = this.srcOsc(l, 'sine', 0.55);
    const lg = c.createGain();
    lg.gain.value = 46;
    lf.connect(lg);
    lg.connect(a.frequency);
    lg.connect(b.frequency);
    const f = this.filter('lowpass', 900, 1.2);
    const g = c.createGain();
    g.gain.value = 0.09;
    a.connect(f);
    b.connect(f);
    f.connect(g).connect(l.g);
  }

  // ───────── 한 번 울리는 소리 ─────────

  play(name, o = {}) {
    if (!this.ready) return;
    const fn = this[`fx_${name}`];
    if (!fn) return;
    const t = this.t + (o.delay ?? 0) + 0.004;
    fn.call(this, this.out(o), t, o);
  }

  step(surface, o = {}) {
    if (!this.ready) return;
    const g = this.out({ gain: (o.gain ?? 0.7) * 1.7, pos: o.pos, muffle: o.muffle, wet: o.wet ?? 0.9 });
    const t = this.t + (o.delay ?? 0) + 0.003;
    const p = rnd(0.9, 1.1);
    if (surface === 'iron') {
      this.hit(g, t, 0.05, { f: 1500 * p, q: 0.7, g: 0.35 });
      this.tone(g, t, 92 * p, 0.13, { to: 58, g: 0.5 });
      this.ring(g, t, 212 * p, [[1, 0.17, 0.42], [1.58, 0.13, 0.34], [2.41, 0.1, 0.24], [3.73, 0.06, 0.18], [5.2, 0.04, 0.1]]);
    } else if (surface === 'wet') {
      this.tone(g, t, 86 * p, 0.09, { to: 50, g: 0.5 });
      this.hit(g, t, 0.14, { f: 1250 * p, to: 420, q: 0.9, g: 0.5 });
      this.hit(g, t + 0.05, 0.12, { f: 3000 * p, q: 1.2, g: 0.13, a: 0.02 });
      if (Math.random() < 0.5) this.tone(g, t + 0.07, 620 * p, 0.05, { to: 1300, g: 0.06 });
    } else if (surface === 'lino') {
      this.tone(g, t, 105 * p, 0.07, { to: 66, g: 0.45 });
      this.hit(g, t, 0.05, { type: 'lowpass', f: 900 * p, g: 0.35 });
      if (Math.random() < 0.18) this.hit(g, t + 0.03, 0.06, { f: 2600, q: 5, g: 0.06 });
    } else if (surface === 'tile') {
      this.tone(g, t, 118 * p, 0.08, { to: 70, g: 0.5 });
      this.hit(g, t, 0.022, { f: 2100 * p, q: 1, g: 0.5 });
      this.hit(g, t + 0.028, 0.07, { f: 3600, q: 0.6, g: 0.07 });
    } else {
      this.tone(g, t, 98 * p, 0.09, { to: 58, g: 0.55 });
      this.hit(g, t, 0.035, { f: 1150 * p, q: 0.8, g: 0.45 });
      this.hit(g, t + 0.03, 0.09, { f: 4200, q: 0.5, g: 0.06 });
    }
  }

  // 전화 · 인터폰

  fx_bell(g, t) {
    // 쇠종 두 개를 번갈아 때리는 옛 전화벨
    const lp = this.filter('highpass', 500);
    lp.connect(g);
    for (let i = 0; i < 25; i++) {
      const tt = t + i * 0.043;
      const b = i % 2 ? 1490 : 1185;
      this.ring(lp, tt, b, [[1, 0.17, 0.2], [2.71, 0.08, 0.1], [4.2, 0.04, 0.06]], i > 22 ? 0.6 : 1);
    }
    this.ring(lp, t + 1.08, 1185, [[1, 0.13, 0.75], [2.71, 0.05, 0.3]]);
  }

  fx_buzzer(g, t) {
    // 싸구려 전자 인터폰: 두 음이 빠르게 엇갈린다
    const sh = this.shaper(5);
    const f = this.filter('bandpass', 1500, 0.8);
    sh.connect(f).connect(g);
    for (let i = 0; i < 16; i++) this.tone(sh, t + i * 0.058, i % 2 ? 1046 : 1318, 0.062, { type: 'square', g: 0.2, a: 0.002, hold: 0.045 });
    this.hit(g, t, 0.95, { f: 2400, q: 0.5, g: 0.035, hold: 0.9 });
  }

  fx_alarm(g, t) {
    for (const k of [0, 0.24]) this.tone(g, t + k, 740, 0.17, { type: 'square', g: 0.13, hold: 0.13 });
  }

  fx_pickup(g, t) {
    this.hit(g, t, 0.03, { f: 1700, q: 1, g: 0.6 });
    this.tone(g, t, 260, 0.05, { to: 130, g: 0.3 });
    this.hit(g, t + 0.06, 0.2, { f: 2600, q: 0.6, g: 0.16, a: 0.03 });
    this.hit(g, t + 0.17, 0.03, { f: 3200, q: 2, g: 0.35 });
  }

  fx_hangup(g, t) {
    this.hit(g, t, 0.04, { f: 1200, q: 1, g: 0.7 });
    this.tone(g, t, 190, 0.09, { to: 95, g: 0.5 });
    this.ring(g, t + 0.02, 1185, [[1, 0.05, 0.35], [2.71, 0.03, 0.2]]);
    this.hit(g, t + 0.07, 0.03, { f: 2100, q: 1, g: 0.4 });
  }

  fx_static(g, t, o) {
    const d = o.dur ?? 0.5;
    this.hit(g, t, d, { f: 1900, q: 0.4, g: 0.42, hold: d * 0.6 });
    for (let i = 0; i < 7; i++) this.hit(g, t + Math.random() * d, 0.02, { f: rnd(700, 5000), q: 2, g: 0.6 });
  }

  fx_deadline(g, t) {
    // 외선이 끊긴 뒤의 뚜뚜 소리
    for (let i = 0; i < 5; i++) this.tone(g, t + i * 0.5, 480, 0.26, { type: 'triangle', g: 0.2, hold: 0.22 });
  }

  // 팩스 · 종이

  fx_fax(g, t) {
    const f = this.filter('bandpass', 1700, 0.5);
    f.connect(g);
    this.tone(f, t, 1100, 0.5, { g: 0.16, hold: 0.46 });
    this.tone(f, t + 0.75, 2100, 0.8, { g: 0.13, hold: 0.76 });
    for (let i = 0; i < 34; i++) this.tone(f, t + 1.62 + i * 0.026, pick([1300, 1650, 1850, 2400]), 0.03, { type: 'sawtooth', g: 0.12 });
    this.hit(f, t + 1.62, 0.9, { f: 1900, q: 0.6, g: 0.17, hold: 0.8 });
    // 종이를 밀어내는 모터
    const m = this.filter('bandpass', 900, 0.8);
    m.connect(g);
    for (let i = 0; i < 46; i++) {
      const tt = t + 2.7 + i * 0.052 + (i % 9 === 8 ? 0.02 : 0);
      this.tone(m, tt, i % 2 ? 215 : 190, 0.045, { type: 'square', g: 0.2 });
      this.hit(m, tt, 0.03, { f: 2700, q: 0.8, g: 0.12 });
    }
    this.hit(g, t + 5.15, 0.16, { f: 3600, q: 0.6, g: 0.4, a: 0.02 });
    this.tone(g, t + 5.4, 980, 0.3, { g: 0.13, hold: 0.24 });
  }

  fx_paper(g, t) {
    this.hit(g, t, 0.16, { f: 2600, to: 5200, q: 0.5, g: 0.3, a: 0.05 });
    this.hit(g, t + 0.1, 0.13, { f: 4200, to: 2300, q: 0.7, g: 0.22, a: 0.03 });
  }

  fx_stamp(g, t) {
    this.tone(g, t, 120, 0.16, { to: 48, g: 0.9 });
    this.hit(g, t, 0.05, { type: 'lowpass', f: 1300, g: 0.8 });
    this.hit(g, t + 0.13, 0.05, { f: 2400, q: 1, g: 0.13 });
  }

  fx_dot(g, t) {
    // 영수증 프린터 한 줄
    for (let i = 0; i < 9; i++) this.hit(g, t + i * 0.013, 0.012, { f: 3100 + (i % 3) * 500, q: 3, g: 0.45 });
    this.tone(g, t + 0.13, 170, 0.05, { type: 'square', g: 0.12 });
  }

  fx_type(g, t) {
    // 타자기 활자 하나
    const p = rnd(0.86, 1.16);
    this.hit(g, t, 0.012, { f: 3300 * p, q: 1.4, g: 0.55 });
    this.tone(g, t, 340 * p, 0.022, { to: 160, g: 0.22 });
    this.hit(g, t + 0.012, 0.028, { f: 1300 * p, q: 1.2, g: 0.16 });
  }

  fx_carriage(g, t) {
    this.ring(g, t, 2350, [[1, 0.09, 0.5], [2.4, 0.03, 0.2]]);
    for (let i = 0; i < 6; i++) this.hit(g, t + 0.06 + i * 0.016, 0.012, { f: 2200, q: 2, g: 0.16 });
  }

  // 화면 조작

  fx_tick(g, t) {
    this.hit(g, t, 0.012, { f: 2600, q: 2, g: 0.4 });
  }

  fx_select(g, t) {
    this.hit(g, t, 0.02, { f: 1700, q: 1.6, g: 0.6 });
    this.tone(g, t, 420, 0.05, { type: 'square', to: 300, g: 0.07 });
  }

  fx_deny(g, t) {
    for (const k of [0, 0.11]) this.tone(g, t + k, 150, 0.09, { type: 'square', g: 0.16, hold: 0.06 });
  }

  fx_tape(g, t) {
    // 테이프가 데크에 물리는 소리
    this.hit(g, t, 0.05, { f: 900, q: 0.8, g: 0.8 });
    this.tone(g, t, 150, 0.12, { to: 70, g: 0.6 });
    this.hit(g, t + 0.21, 0.03, { f: 1900, q: 1.3, g: 0.6 });
    this.tone(g, t + 0.27, 74, 0.9, { type: 'sawtooth', to: 118, g: 0.09, a: 0.2 });
    this.hit(g, t + 0.95, 0.04, { f: 1300, q: 1, g: 0.7 });
  }

  fx_channel(g, t) {
    this.hit(g, t, 0.13, { f: 3200, q: 0.4, g: 0.36 });
    this.tone(g, t, 118, 0.12, { type: 'square', to: 60, g: 0.18 });
  }

  // 문 · 열쇠 · 쇠

  fx_creak(g, t, o) {
    const c = this.ctx;
    const d = o.dur ?? 1.1;
    const s = c.createOscillator();
    s.type = 'sawtooth';
    const f0 = o.f ?? 140;
    s.frequency.setValueAtTime(f0, t);
    for (let i = 1; i <= 9; i++) s.frequency.linearRampToValueAtTime(f0 * rnd(0.75, 1.75), t + (d * i) / 9);
    const am = c.createOscillator();
    am.type = 'square';
    am.frequency.setValueAtTime(26, t);
    am.frequency.linearRampToValueAtTime(48, t + d);
    const ag = c.createGain();
    ag.gain.value = 0.5;
    const vca = c.createGain();
    vca.gain.value = 0.5;
    am.connect(ag).connect(vca.gain);
    const bp = this.filter('bandpass', 1150, 5);
    const bp2 = this.filter('bandpass', 2300, 7);
    const e = c.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(0.42, t + d * 0.2);
    e.gain.linearRampToValueAtTime(0.0001, t + d);
    s.connect(vca);
    vca.connect(bp).connect(e);
    vca.connect(bp2).connect(e);
    e.connect(g);
    s.start(t);
    am.start(t);
    s.stop(t + d + 0.05);
    am.stop(t + d + 0.05);
  }

  fx_ironOpen(g, t) {
    // 빗장이 풀리고, 녹슨 경첩이 길게 운다
    this.hit(g, t, 0.06, { f: 1500, q: 0.9, g: 0.7 });
    this.ring(g, t, 330, [[1, 0.2, 0.3], [2.3, 0.12, 0.2], [3.9, 0.07, 0.12]]);
    this.tone(g, t + 0.1, 70, 0.4, { to: 42, g: 0.6 });
    this.fx_creak(g, t + 0.25, { dur: 1.9, f: 96 });
    this.fx_creak(g, t + 0.55, { dur: 1.5, f: 171 });
    this.hit(g, t + 0.2, 2, { buf: this.brown, type: 'lowpass', f: 260, g: 0.6, a: 0.5 });
  }

  fx_ironClose(g, t) {
    this.fx_creak(g, t, { dur: 0.7, f: 118 });
    const k = t + 0.62;
    this.tone(g, k, 78, 0.7, { to: 32, g: 1.1 });
    this.hit(g, k, 0.13, { type: 'lowpass', f: 900, g: 1 });
    this.ring(g, k, 104, [[1, 0.42, 1.5], [1.62, 0.3, 1.2], [2.37, 0.24, 0.9], [3.41, 0.17, 0.7], [4.9, 0.11, 0.45], [7.1, 0.07, 0.3]]);
    this.hit(g, k + 0.16, 0.04, { f: 1700, q: 1, g: 0.5 });
  }

  fx_doorOpen(g, t) {
    this.hit(g, t, 0.03, { f: 1900, q: 1, g: 0.6 });
    this.tone(g, t, 210, 0.05, { to: 120, g: 0.3 });
    this.fx_creak(g, t + 0.08, { dur: 0.7, f: 205 });
  }

  fx_doorClose(g, t) {
    this.tone(g, t, 105, 0.2, { to: 46, g: 0.9 });
    this.hit(g, t, 0.07, { type: 'lowpass', f: 1200, g: 0.8 });
    this.hit(g, t + 0.045, 0.025, { f: 2400, q: 1.2, g: 0.45 });
    this.ring(g, t, 268, [[1, 0.09, 0.22], [2.2, 0.05, 0.12]]);
  }

  fx_locked(g, t) {
    for (const k of [0, 0.12, 0.2]) {
      this.hit(g, t + k, 0.03, { f: 1500, q: 1.2, g: 0.5 });
      this.ring(g, t + k, 390, [[1, 0.1, 0.12], [2.6, 0.06, 0.08]]);
    }
  }

  fx_key(g, t) {
    for (let i = 0; i < 5; i++) this.ring(g, t + i * 0.035 + Math.random() * 0.02, rnd(2600, 4300), [[1, 0.07, 0.1], [1.7, 0.04, 0.07]]);
    this.hit(g, t + 0.32, 0.02, { f: 2300, q: 1.5, g: 0.5 });
    this.hit(g, t + 0.55, 0.035, { f: 1300, q: 1, g: 0.7 });
    this.tone(g, t + 0.55, 160, 0.08, { to: 80, g: 0.4 });
  }

  fx_chain(g, t, o) {
    const n = o.n ?? 12;
    for (let i = 0; i < n; i++) this.ring(g, t + i * rnd(0.022, 0.05), rnd(1500, 3400), [[1, 0.09, 0.13], [1.83, 0.06, 0.09], [2.9, 0.03, 0.06]]);
    this.hit(g, t, 0.3, { f: 4200, q: 0.8, g: 0.09, a: 0.02 });
  }

  fx_unchain(g, t) {
    this.fx_chain(g, t, { n: 16 });
    this.hit(g, t + 0.5, 0.05, { f: 1100, q: 0.8, g: 0.7 });
    this.ring(g, t + 0.5, 560, [[1, 0.16, 0.3], [2.4, 0.1, 0.2]]);
    this.fx_chain(g, t + 0.55, { n: 14 });
  }

  fx_shutter(g, t) {
    for (let i = 0; i < 7; i++) {
      this.hit(g, t + i * 0.05, 0.04, { f: 1000 + i * 90, q: 0.9, g: 0.4 });
      this.ring(g, t + i * 0.05, 176 + i * 9, [[1, 0.1, 0.2], [2.8, 0.05, 0.12]]);
    }
  }

  fx_knock(g, t, o) {
    const n = o.n ?? 3;
    const gap = o.gap ?? 0.42;
    for (let i = 0; i < n; i++) {
      const k = t + i * gap;
      if (o.iron) {
        this.tone(g, k, 96, 0.3, { to: 52, g: 0.9 });
        this.ring(g, k, 143, [[1, 0.28, 0.7], [1.7, 0.18, 0.5], [2.6, 0.12, 0.35], [4.1, 0.07, 0.2]]);
        this.hit(g, k, 0.05, { type: 'lowpass', f: 800, g: 0.6 });
      } else {
        this.tone(g, k, 175, 0.08, { to: 92, g: 0.8 });
        this.hit(g, k, 0.03, { f: 850, q: 0.8, g: 0.6 });
      }
    }
  }

  // 전기

  fx_breaker(g, t) {
    this.hit(g, t, 0.014, { f: 2300, q: 0.8, g: 1 });
    this.tone(g, t, 235, 0.05, { to: 90, g: 0.7 });
    this.hit(g, t + 0.018, 0.03, { f: 950, q: 1, g: 0.6 });
    this.ring(g, t, 910, [[1, 0.07, 0.1], [2.2, 0.04, 0.07]]);
  }

  fx_spark(g, t) {
    for (let i = 0; i < 12; i++) this.hit(g, t + Math.random() * 0.34, rnd(0.008, 0.04), { f: rnd(2200, 7600), q: 0.8, g: rnd(0.3, 0.9) });
    this.tone(g, t, 120, 0.4, { type: 'sawtooth', g: 0.22, hold: 0.28 });
    this.tone(g, t, 90, 0.2, { to: 40, g: 0.7 });
  }

  fx_powerDown(g, t) {
    this.tone(g, t, 120, 1.6, { type: 'sawtooth', to: 17, g: 0.26 });
    this.tone(g, t, 60, 1.7, { to: 14, g: 0.5 });
    this.hit(g, t, 0.05, { f: 1500, q: 0.8, g: 0.8 });
    this.tone(g, t, 2100, 0.9, { to: 160, g: 0.05 });
  }

  fx_powerUp(g, t) {
    this.tone(g, t, 34, 1.1, { type: 'sawtooth', to: 120, g: 0.2, a: 0.3 });
    for (const k of [0.35, 0.52, 0.6, 0.95]) {
      this.hit(g, t + k, 0.03, { f: 3400, q: 1.4, g: 0.35 });
      this.ring(g, t + k, 1900, [[1, 0.04, 0.2]]);
    }
  }

  fx_flicker(g, t) {
    this.hit(g, t, 0.02, { f: 3900, q: 2, g: 0.35 });
    this.ring(g, t, 2300, [[1, 0.05, 0.16], [1.9, 0.02, 0.1]]);
    this.tone(g, t + 0.01, 120, 0.12, { type: 'sawtooth', g: 0.06 });
  }

  // 지하

  fx_squeak(g, t, o) {
    const r = o.rate ?? 1;
    this.tone(g, t, 720 * r, 0.16, { type: 'triangle', to: 1060 * r, g: 0.12, a: 0.03 });
    this.tone(g, t + 0.03, 1480 * r, 0.11, { to: 1900 * r, g: 0.05, a: 0.02 });
    this.hit(g, t, 0.12, { f: 1900 * r, q: 4, g: 0.12, a: 0.02 });
  }

  fx_seal(g, t) {
    this.tone(g, t, 66, 0.6, { to: 34, g: 0.9 });
    this.hit(g, t, 0.5, { type: 'highpass', f: 2400, g: 0.28 });
    this.ring(g, t, 131, [[1, 0.24, 1], [1.7, 0.14, 0.7], [2.9, 0.08, 0.4]]);
  }

  fx_drip(g, t) {
    const f = rnd(820, 1500);
    this.tone(g, t, f, 0.09, { to: f * 1.9, g: 0.35, sweep: 0.05 });
    this.tone(g, t + 0.06, f * 1.4, 0.05, { to: f * 2.1, g: 0.1 });
  }

  fx_pipe(g, t) {
    const b = rnd(150, 260);
    for (let i = 0; i < 2 + Math.random() * 3; i++) this.ring(g, t + i * rnd(0.16, 0.3), b, [[1, 0.24, 0.6], [2.1, 0.13, 0.4], [3.6, 0.07, 0.25]], 1 - i * 0.18);
  }

  fx_settle(g, t) {
    this.tone(g, t, rnd(52, 78), 0.7, { to: 36, g: 0.55, a: 0.02 });
    this.hit(g, t, 0.35, { buf: this.brown, type: 'lowpass', f: 330, g: 0.7, a: 0.02 });
  }

  fx_ignite(g, t) {
    this.hit(g, t, 1.1, { buf: this.pink, type: 'lowpass', f: 160, to: 1500, g: 1, a: 0.12 });
    this.tone(g, t, 48, 0.9, { to: 82, g: 0.7, a: 0.1 });
    this.hit(g, t + 0.1, 0.5, { f: 3200, q: 0.6, g: 0.18, a: 0.1 });
  }

  fx_burn(g, t) {
    for (let i = 0; i < 26; i++) this.hit(g, t + Math.random() * 1.7, rnd(0.01, 0.05), { f: rnd(1500, 5200), q: 1, g: rnd(0.1, 0.5) });
    this.hit(g, t, 1.8, { buf: this.pink, type: 'lowpass', f: 700, g: 0.6, a: 0.2 });
  }

  fx_drag(g, t, o) {
    // 젖은 것을 끄는 소리
    const d = o.dur ?? 1.3;
    this.hit(g, t, d, { buf: this.pink, f: 420, to: 260, q: 0.8, g: 1, a: d * 0.35 });
    this.hit(g, t + 0.06, d * 0.9, { f: 1500, to: 900, q: 0.8, g: 0.16, a: d * 0.3 });
    this.tone(g, t + 0.1, 58, d * 0.8, { to: 44, g: 0.4, a: 0.2 });
  }

  fx_thud(g, t) {
    this.tone(g, t, 82, 0.35, { to: 34, g: 1 });
    this.hit(g, t, 0.12, { type: 'lowpass', f: 500, g: 0.8 });
  }

  // 몸

  fx_heart(g, t) {
    this.tone(g, t, 62, 0.16, { to: 38, g: 0.95, a: 0.008 });
    this.tone(g, t + 0.21, 54, 0.14, { to: 33, g: 0.62, a: 0.008 });
  }

  fx_breath(g, t, o) {
    // 바로 뒤에서 쉬는 숨
    const d = o.dur ?? 1.1;
    this.hit(g, t, d * 0.55, { f: 760, to: 1500, q: 1.3, g: 0.34, a: d * 0.28 });
    this.hit(g, t + d * 0.62, d * 0.75, { f: 1250, to: 480, q: 1.2, g: 0.5, a: d * 0.12 });
  }

  // ───────── 목소리 ─────────

  /** 대사 글자마다 얹는 아주 작은 목소리. 말이 되지는 않는다 */
  talk(kind, o = {}) {
    if (!this.ready) return;
    const v = VOICES[kind];
    if (!v) return;
    const c = this.ctx;
    const t = this.t + 0.003;
    const g = this.out({ gain: 0.62 * v.g * (o.gain ?? 1), wet: 0.3, pos: o.pos });
    const hp = this.filter('highpass', o.phone === false ? 90 : 380, 0.5);
    const lp = this.filter('lowpass', o.phone === false ? 5200 : 3100, 0.5);
    hp.connect(lp).connect(g);
    if (!v.f) {
      this.hit(hp, t, 0.06, { f: rnd(700, 2600), q: 1, g: 0.5 });
      return;
    }
    const s = c.createOscillator();
    s.type = 'sawtooth';
    const f = v.f * rnd(0.93, 1.09) + rnd(-v.wob, v.wob);
    s.frequency.setValueAtTime(f, t);
    s.frequency.linearRampToValueAtTime(f * rnd(0.92, 1.05), t + 0.07);
    const e = c.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(0.5, t + 0.012);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);
    s.connect(e);
    const vo = pick(VOWELS);
    [1, 0.5, 0.2].forEach((a, i) => {
      const b = this.filter('bandpass', vo[i] * v.k, 7);
      const bg = c.createGain();
      bg.gain.value = a * 2.2;
      e.connect(b);
      b.connect(bg).connect(hp);
    });
    s.start(t);
    s.stop(t + 0.1);
  }

  /** "백" 한 음절. whisper 면 성대를 울리지 않는다 */
  baek(dest, t, f0, whisper, len = 0.24, g = 1) {
    const c = this.ctx;
    const e = c.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(g, t + 0.02);
    e.gain.setValueAtTime(g, t + len * 0.72);
    e.gain.linearRampToValueAtTime(0.0001, t + len);
    let s;
    if (whisper) {
      s = c.createBufferSource();
      s.buffer = this.white;
      s.loop = true;
      s.start(t, Math.random());
    } else {
      s = c.createOscillator();
      s.type = 'sawtooth';
      s.frequency.setValueAtTime(f0 * 1.04, t);
      s.frequency.linearRampToValueAtTime(f0 * 0.95, t + len);
      s.start(t);
    }
    s.stop(t + len + 0.03);
    for (const [f, q, a] of [[560, 6, 1], [1880, 9, 0.6], [2600, 9, 0.28]]) {
      const b = this.filter('bandpass', f, q);
      b.frequency.setValueAtTime(f * 0.7, t);
      b.frequency.linearRampToValueAtTime(f, t + 0.045);
      const bg = c.createGain();
      bg.gain.value = a * (whisper ? 1.5 : 2);
      s.connect(b);
      b.connect(bg).connect(e);
    }
    e.connect(dest);
    // 첫소리 ㅂ 과 받침 ㄱ
    this.hit(dest, t - 0.004, 0.02, { type: 'lowpass', f: 900, g: 0.5 * g });
    this.hit(dest, t + len, 0.014, { f: 1500, q: 1.5, g: 0.22 * g });
  }

  fx_chant(g, t, o) {
    const n = o.n ?? 3;
    const gap = o.gap ?? 0.42;
    const vs = o.voices ?? 1;
    for (let v = 0; v < vs; v++) {
      const f = [88, 97, 79, 118, 104][v % 5] * rnd(0.98, 1.02);
      const off = v ? rnd(0, 0.05) : 0;
      for (let i = 0; i < n; i++) this.baek(g, t + 0.01 + off + i * gap, f, !!o.whisper, Math.min(0.3, gap * 0.66), (o.whisper ? 0.5 : 0.34) / Math.sqrt(vs));
    }
  }

  fx_whisper(g, t, o) {
    // 알아들을 수 없는 귓속말
    const n = o.n ?? 7;
    let k = t;
    for (let i = 0; i < n; i++) {
      const len = rnd(0.07, 0.17);
      const v = pick(VOWELS);
      this.hit(g, k, len, { f: v[1], to: pick(VOWELS)[1], q: 3.5, g: 0.6, a: len * 0.3 });
      this.hit(g, k, len, { f: v[0], q: 3, g: 0.4, a: len * 0.3 });
      if (Math.random() < 0.6) this.hit(g, k, 0.04, { f: rnd(4500, 7200), q: 2, g: 0.32, a: 0.01 });
      k += len + rnd(0.01, 0.07);
    }
  }

  // ───────── 공포 ─────────

  /** 규칙을 어겼거나 들켰을 때 귀를 찌르는 불협화음 */
  fx_stinger(g, t, o) {
    const c = this.ctx;
    const big = o.big ? 1 : 0;
    const d = big ? 2.9 : 1.7;
    const sh = this.shaper(big ? 9 : 5);
    const f = this.filter('bandpass', 1900, 0.45);
    const e = c.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(big ? 0.85 : 0.52, t + 0.012);
    e.gain.setValueAtTime(big ? 0.85 : 0.52, t + d * 0.4);
    e.gain.exponentialRampToValueAtTime(0.0001, t + d);
    sh.connect(f).connect(e).connect(g);
    for (const m of big ? [73, 74, 79, 80, 85, 86, 91, 92] : [73, 74, 80, 85, 86]) {
      const s = c.createOscillator();
      s.type = 'sawtooth';
      const hz = 440 * 2 ** ((m - 69) / 12);
      s.frequency.setValueAtTime(hz * 0.93, t);
      s.frequency.linearRampToValueAtTime(hz * rnd(1, 1.03), t + 0.07);
      s.frequency.linearRampToValueAtTime(hz * rnd(0.94, 1.1), t + d);
      const vib = c.createOscillator();
      vib.frequency.value = rnd(6, 13);
      const vg = c.createGain();
      vg.gain.value = hz * 0.018;
      vib.connect(vg).connect(s.frequency);
      const sg = c.createGain();
      sg.gain.value = 0.13;
      s.connect(sg).connect(sh);
      s.start(t);
      vib.start(t);
      s.stop(t + d + 0.05);
      vib.stop(t + d + 0.05);
    }
    this.hit(g, t, 0.35, { f: 3800, q: 0.4, g: 0.7 });
    this.tone(g, t, 92, 0.9, { to: 30, g: 1 });
    if (big) {
      // 비명처럼 갈라지는 주파수 변조
      const car = c.createOscillator();
      const mod = c.createOscillator();
      const mg = c.createGain();
      car.type = 'sawtooth';
      car.frequency.setValueAtTime(520, t);
      car.frequency.exponentialRampToValueAtTime(1250, t + 0.22);
      car.frequency.exponentialRampToValueAtTime(430, t + 1.9);
      mod.frequency.value = 71;
      mg.gain.value = 420;
      mod.connect(mg).connect(car.frequency);
      const cg = c.createGain();
      cg.gain.setValueAtTime(0.0001, t);
      cg.gain.linearRampToValueAtTime(0.3, t + 0.03);
      cg.gain.exponentialRampToValueAtTime(0.0001, t + 2.1);
      car.connect(this.filter('bandpass', 1700, 1.1)).connect(cg).connect(g);
      car.start(t);
      mod.start(t);
      car.stop(t + 2.2);
      mod.stop(t + 2.2);
    }
  }

  fx_violation(g, t) {
    this.tone(g, t, 98, 0.75, { type: 'sawtooth', g: 0.22, hold: 0.4 });
    this.tone(g, t, 103.8, 0.75, { type: 'sawtooth', g: 0.22, hold: 0.4 });
    this.hit(g, t, 0.06, { f: 1500, q: 0.7, g: 0.5 });
  }

  fx_tapeStop(g, t) {
    this.tone(g, t, 330, 1.3, { type: 'sawtooth', to: 22, g: 0.2 });
    this.hit(g, t, 1.2, { f: 2600, to: 90, q: 0.7, g: 0.3 });
  }

  // ───────── 음악: 늘어진 테이프에 녹음된 듯한 드문 종소리 ─────────

  music(name) {
    if (name === (this.mus?.name ?? null)) return;
    this.mus = name ? { name, t: 1.2, i: 0 } : null;
  }

  updateMusic(dt) {
    const m = this.mus;
    m.t -= dt;
    if (m.t > 0) return;
    const S = {
      title: { notes: [57, 60, 62, 0, 64, 62, 57, 0, 55, 57, 0, 52, 57, 60, 59, 0], gap: [1.25, 2.3], low: [33, 40] },
      endA: { notes: [60, 64, 67, 71, 0, 67, 64, 60, 0, 59, 62, 66, 0, 60, 0, 0], gap: [0.95, 0.95], low: [36, 43] },
      endB: { notes: [57, 62, 64, 69, 0, 67, 64, 62, 0, 57, 60, 62, 64, 0, 57, 0], gap: [1.3, 1.9], low: [38, 45] },
    }[m.name];
    if (!S) {
      m.t = 1e9;
      return;
    }
    const n = S.notes[m.i % S.notes.length];
    if (m.i % 8 === 0) {
      const t = this.t + 0.01;
      const g = this.out({ bus: this.musBus, gain: 0.5 });
      for (const k of S.low) this.tone(g, t, 440 * 2 ** ((k - 69) / 12) * rnd(0.996, 1.004), 9, { type: 'triangle', g: 0.2, a: 2.6 });
    }
    m.i++;
    m.t = rnd(...S.gap);
    if (!n) return;
    const hz = 440 * 2 ** ((n - 69) / 12) * rnd(0.992, 1.006);
    const t = this.t + 0.01;
    const c = this.ctx;
    const g = this.out({ bus: this.musBus, gain: 0.8 });
    const w = c.createGain();
    w.gain.value = 0.55;
    g.connect(w).connect(this.revIn);
    const car = c.createOscillator();
    const mod = c.createOscillator();
    const mg = c.createGain();
    car.frequency.value = hz;
    mod.frequency.value = hz * 3.01;
    mg.gain.setValueAtTime(hz * 1.7, t);
    mg.gain.exponentialRampToValueAtTime(hz * 0.02, t + 0.9);
    mod.connect(mg).connect(car.frequency);
    // 테이프 와우
    const wow = c.createOscillator();
    const wg = c.createGain();
    wow.frequency.value = 0.9;
    wg.gain.value = 11;
    wow.connect(wg).connect(car.detune);
    const e = c.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(0.24, t + 0.008);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);
    car.connect(e).connect(g);
    for (const s of [car, mod, wow]) {
      s.start(t);
      s.stop(t + 3.5);
    }
  }
}
