/**
 * 모든 소리를 Web Audio 로 직접 합성한다. 외부 음원은 하나도 쓰지 않는다.
 *
 *  앰비언스 : 60Hz 형광등 험 / 감시 장비 잡음 / 지하 저주파 드론 / 바깥바람 / 물방울
 *  효과음   : 전화벨, 인터폰, 팩스, 철문, 발소리, 차단기, 밸브, 소각로 …
 *  추격     : 인터폰 하울링 / 층계참의 낡은 비상벨 / 기계음 주문
 *  주문     : 고장 난 라디오가 음절을 뱉는 소리. 링 변조, 비트 뭉개기, 훑고 지나가는 포먼트로 만든다.
 *             어디서 나든 사람 목소리는 섞이지 않는다
 *  말소리   : 대사 글자마다 얹는 포먼트 필터 소리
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
  alley: { hum: 0.1, hiss: 0.6, drone: 0.45, wind: 0.85, room: 0, hall: 0.3 },
  tv: { hum: 0, hiss: 0.3, drone: 0.5, wind: 0, room: 0.16, hall: 0.1 },
};

/** 사람마다 다른 목소리. f 는 기본 주파수, k 는 성도 길이 배율, mach 는 기계음이 섞인 정도 */
const VOICES = {
  owner: { f: 196, k: 1.13, wob: 10, g: 0.95 },
  ownerCold: { f: 171, k: 1.06, wob: 0, g: 1 },
  granny: { f: 176, k: 1.1, wob: 13, g: 1 },
  courier: { f: 142, k: 1.02, wob: 3, g: 1 },
  oh: { f: 126, k: 0.98, wob: 3, g: 1 },
  yun: { f: 218, k: 1.18, wob: 5, g: 0.9 },
  cha: { f: 91, k: 0.9, wob: 0, g: 1 },
  t301: { f: 117, k: 0.95, wob: 0, g: 0.9, mach: 0.25 },
  r401: { f: 104, k: 0.95, wob: 0, g: 0.9, mach: 0.75 },
  yunx: { f: 218, k: 1.18, wob: 0, g: 0.85, mach: 0.6 },
  ohx: { f: 126, k: 0.98, wob: 0, g: 0.95, mach: 0.6 },
  anchor: { f: 134, k: 1, wob: 6, g: 1 },
  machine: { f: 92, k: 1, wob: 0, g: 1, mach: 1 },
  noise: { f: 0, k: 1, wob: 0, g: 1 },
};

/** 주문을 우리말로 읽었을 때의 홀소리. 어절마다 끊는다 */
const LITANY = [
  'EEa EEa eoou EeaEea iuouo iieu ioaaoeeeueaEooa awaEaiou awaEeiou',
  'EEE www eee awaaw aioue',
  'Ewui eeaaw',
];
const FORMANT = { a: [770, 1260], e: [590, 960], o: [430, 790], u: [320, 720], w: [390, 1430], i: [280, 2260], E: [540, 1870] };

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
    // 낡은 스피커에 눌린 듯한 부드러운 포화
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
    this.bell = this.bellBuffer();
    this.machine = LITANY.map((l, i) => this.machineBuffer(l.split(' '), i));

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

  /** 망치가 쇠종을 쉬지 않고 때리는 낡은 비상벨. 끝이 처음으로 이어진다 */
  bellBuffer() {
    const sr = 24000;
    const beat = 0.0765;
    const strikes = 40;
    const n = Math.round(sr * beat * strikes);
    const buf = this.ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    const parts = [[823, 0.3, 0.34], [1247, 0.24, 0.26], [1969, 0.13, 0.16], [2741, 0.08, 0.1], [4110, 0.05, 0.04]];
    for (let s = 0; s < strikes; s++) {
      const at = Math.round((s * beat + (s ? rnd(-0.004, 0.004) : 0)) * sr);
      // 망치가 갈 때와 올 때 세기가 다르다
      const v = (s % 2 ? 0.78 : 1) * rnd(0.86, 1);
      for (const [f, a, sec] of parts) {
        const w = (2 * Math.PI * f) / sr;
        const r = Math.exp(-1 / (sec * sr));
        const k = 2 * r * Math.cos(w);
        let y1 = a * v * Math.sin(w);
        let y2 = 0;
        for (let i = 0, len = Math.floor(sec * 5 * sr); i < len; i++) {
          d[(at + i + n) % n] += y1 * 0.5;
          const y = k * y1 - r * r * y2;
          y2 = y1;
          y1 = y;
        }
      }
    }
    return buf;
  }

  /**
   * 기계가 외는 주문. 펄스파를 링 변조하고, 홀소리 자리로 훑는 공명에 통과시킨 뒤 비트를 뭉갠다.
   * 음높이는 음절마다 계단처럼 바뀔 뿐 흔들리지 않고, 가끔 늘어진 테이프처럼 주저앉는다.
   * starts 는 어절이 시작되는 초
   */
  machineBuffer(words, seed) {
    const sr = 16000;
    const beat = 0.235;
    const total = words.reduce((n, w) => n + w.length + 1, 0);
    const n = Math.round(sr * beat * total);
    const buf = this.ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    const starts = [];
    const STEP = [0, 0, -2, 0, 3, 0, -2, -5];
    const RING = [173, 311, 433, 247, 587, 391];
    const res = [[0, 0], [0, 0], [0, 0]];
    const amp = [1, 0.75, 0.3];
    let [f1, f2] = FORMANT.w;
    let ph = 0;
    let rp = 0;
    let at = 0;
    let idx = seed * 3;
    let held = 0;
    let peak = 0;
    for (const word of words) {
      starts.push(at * beat);
      [...word].forEach((v, wi) => {
        const len = Math.floor(sr * beat * (wi === word.length - 1 ? 1.35 : 0.8));
        const i0 = Math.floor(at * beat * sr);
        const f0 = 88 * 2 ** (STEP[idx % 8] / 12);
        const rf = RING[(idx * 5 + seed) % 6];
        const drag = idx % 9 === 7;
        const [g1, g2] = FORMANT[v];
        const [s1, s2] = [f1, f2];
        for (let i = 0; i < len && i0 + i < n; i++) {
          const k = i / len;
          const slow = drag ? 1 - 0.5 * k * k : 1;
          ph = (ph + (f0 * slow) / sr) % 1;
          rp = (rp + (rf * slow * (1 + 0.35 * k)) / sr) % 1;
          // 첫 40밀리초는 모뎀이 신호를 맞추는 소리
          const sync = wi === 0 && i < sr * 0.045 ? Math.sin((i * 2 * Math.PI * (Math.floor(i / 70) % 2 ? 2225 : 1180)) / sr) * 0.34 : 0;
          const noise = i < sr * 0.016 ? (Math.random() * 2 - 1) * 1.3 : (Math.random() * 2 - 1) * 0.05;
          let x = (ph < 0.18 ? 1 : -0.22) + noise;
          x *= 0.22 + 0.78 * Math.sin(2 * Math.PI * rp);
          const m = Math.min(1, k / 0.38);
          f1 = s1 + (g1 - s1) * m;
          f2 = s2 + (g2 - s2) * m;
          let y = 0;
          for (let b = 0; b < 3; b++) {
            const f = (b === 0 ? f1 : b === 1 ? f2 : 2760) * slow;
            const r = Math.exp((-Math.PI * (b === 0 ? 85 : 130)) / sr);
            const o = res[b];
            const v0 = x * (1 - r) + 2 * r * Math.cos((2 * Math.PI * f) / sr) * o[0] - r * r * o[1];
            o[1] = o[0];
            o[0] = v0;
            y += v0 * amp[b] * 3.2;
          }
          // 끝은 소리를 내리지 않고 스위치처럼 끊는다
          const env = Math.min(1, i / 40) * (len - i < 60 ? (len - i) / 60 : 1);
          if (i % 3 === 0) held = Math.round(Math.tanh((y + sync) * 2.6) * 9) / 9;
          d[i0 + i] = held * env;
          peak = Math.max(peak, Math.abs(d[i0 + i]));
        }
        at++;
        idx++;
      });
      at++;
    }
    // 뭉갠 파형은 같은 높이라도 훨씬 크게 들린다
    for (let i = 0; i < n; i++) d[i] *= 0.26 / (peak || 1);
    return { buf, beat, starts, sec: n / sr };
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

  /** 소리를 몇 단계로 뭉갠다 */
  crusher(levels) {
    const s = this.ctx.createWaveShaper();
    const n = 1025;
    const k = new Float32Array(n);
    for (let i = 0; i < n; i++) k[i] = Math.round(Math.tanh(((i / (n - 1)) * 2 - 1) * 2) * levels) / levels;
    s.curve = k;
    return s;
  }

  /** 주문 버퍼에서 n 음절을 잘라 튼다 */
  litany(dest, t, o = {}) {
    const c = this.ctx;
    const m = this.machine[o.line ?? 0];
    const rate = o.rate ?? 1;
    const n = o.n ?? 3;
    // 낱말이 시작하는 데서 자른다. 남은 길이가 모자라면 그만큼 앞당긴다
    const want = Math.min(o.from ?? pick(m.starts), Math.max(0, m.sec - n * m.beat));
    const from = m.starts.reduce((a, b) => (b <= want + 0.01 ? b : a), 0);
    const dur = Math.min(n * m.beat, m.sec - from);
    const s = c.createBufferSource();
    s.buffer = m.buf;
    s.playbackRate.setValueAtTime(rate, t);
    if (o.toRate) s.playbackRate.linearRampToValueAtTime(o.toRate, t + dur / rate);
    const e = c.createGain();
    const sec = dur / ((rate + (o.toRate ?? rate)) / 2);
    e.gain.setValueAtTime(o.g ?? 0.5, t);
    e.gain.setValueAtTime(o.g ?? 0.5, t + Math.max(0, sec - 0.012));
    e.gain.linearRampToValueAtTime(0, t + sec);
    s.connect(e).connect(dest);
    s.start(t, from, dur);
    return sec;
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

    // 감시 장비가 내는 고른 잡음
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

    // 긴장이 오르면 어딘가의 기계가 돌기 시작한다. 어긋난 펄스 둘을 링 변조해 톱니처럼 끊고, 가는 고음을 얹는다
    this.gTension = mk();
    const ring = c.createGain();
    ring.gain.value = 0;
    for (const f of [58.3, 61.9, 87.1]) {
      const o = c.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      const g = c.createGain();
      g.gain.value = 0.16;
      o.connect(g).connect(ring);
      o.start();
    }
    lfo(31, 0.7, ring.gain);
    const crush = this.crusher(7);
    const push = c.createGain();
    push.gain.value = 1.9;
    ring.connect(crush).connect(push);
    for (const [f, q, a, r] of [[310, 5, 0.3, 0.31], [1040, 9, 0.16, 0.47], [2300, 9, 0.05, 0.23]]) {
      const b = this.filter('bandpass', f, q);
      const g = c.createGain();
      g.gain.value = a;
      push.connect(b);
      b.connect(g).connect(this.gTension);
      lfo(r, f * 0.45, b.frequency);
    }
    const thin = c.createOscillator();
    const thinG = c.createGain();
    thin.frequency.value = 1180;
    thinG.gain.value = 0.006;
    thin.connect(thinG).connect(this.gTension);
    thin.start();
    lfo(0.23, 0.005, thinG.gain);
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

  /** 전화가 오거나 화면이 꺼져 멈춘 소리를 되살린다. 손짓이 있을 때만 허락되므로 그때마다 부른다 */
  wake() {
    if (this.ready && this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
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

  /** 201호 문 너머에서 새어 나오는 기계음 주문. 고장 난 라디오처럼 박자만 맞는다 */
  loop_mumble(l, o) {
    const c = this.ctx;
    const m = this.machine[o.line ?? 0];
    const rate = o.rate ?? 0.86;
    this.throat(this.srcNoise(l, m.buf, rate), l.g, [[480, 2.4, 0.85], [1500, 3, 0.62], [2700, 4, 0.3]]);
    const low = c.createGain();
    low.gain.value = 0.2;
    this.srcNoise(l, m.buf, rate / 2).connect(low).connect(l.g);
    const st = c.createGain();
    st.gain.value = 0.05;
    this.srcNoise(l, this.white).connect(this.filter('bandpass', 2400, 0.7)).connect(st).connect(l.g);
  }

  /** 소리를 좁은 스피커 몇 개로 나누어 내보낸다. shape = [주파수, 날카로움, 세기] */
  throat(src, dest, shape) {
    for (const [f, q, a] of shape) {
      const b = this.filter('bandpass', f, q);
      const g = this.ctx.createGain();
      g.gain.value = a;
      src.connect(b);
      b.connect(g).connect(dest);
    }
  }

  /** 쫓기는 동안 층계참에서 울리는 낡은 비상벨과, 그 밑에서 따라오는 기계음 주문 */
  loop_emergency(l) {
    const c = this.ctx;
    // 벨은 벽 너머에서 난다
    const f = this.filter('lowpass', 1500, 0.5);
    const g = c.createGain();
    g.gain.value = 0.2;
    this.srcNoise(l, this.bell).connect(f);
    f.connect(g).connect(l.g);
    this.throat(this.srcNoise(l, this.machine[1].buf, 0.8), l.g, [[430, 3, 1], [1300, 4, 0.65], [2600, 5, 0.25]]);
    const low = c.createGain();
    low.gain.value = 0.4;
    this.srcNoise(l, this.machine[1].buf, 0.4).connect(this.filter('lowpass', 900, 0.5)).connect(low).connect(l.g);
  }

  /** 안테나가 신호를 놓친 텔레비전. 60Hz 로 갈리는 잡음과 드문드문 튀는 소리 */
  loop_antenna(l) {
    const c = this.ctx;
    const g = c.createGain();
    g.gain.value = 0.3;
    this.srcNoise(l, this.white).connect(this.filter('bandpass', 3100, 0.45)).connect(g).connect(l.g);
    const am = this.srcOsc(l, 'square', 60);
    const ag = c.createGain();
    ag.gain.value = 0.07;
    am.connect(ag).connect(g.gain);
    const hum = c.createGain();
    hum.gain.value = 0.05;
    this.srcOsc(l, 'sawtooth', 120).connect(this.filter('lowpass', 700, 0.5)).connect(hum).connect(l.g);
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

  fx_pen(g, t) {
    // 볼펜으로 짧게 내리고 길게 올려 긋는 체크
    this.tone(g, t, 210, 0.03, { to: 120, g: 0.26 });
    this.hit(g, t, 0.075, { f: 2700, to: 1900, q: 1.1, g: 0.58, a: 0.012 });
    this.hit(g, t + 0.09, 0.14, { f: 2200, to: 4300, q: 1.1, g: 0.66, a: 0.02 });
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

  fx_recorder(g, t) {
    // CCTV 녹화기가 켜진다: 릴레이, 돌기 시작하는 팬, 짧은 삑 소리
    this.hit(g, t, 0.025, { f: 1700, q: 1, g: 0.8 });
    this.tone(g, t, 150, 0.1, { to: 70, g: 0.5 });
    this.hit(g, t + 0.06, 1.7, { buf: this.pink, f: 280, to: 760, q: 0.8, g: 0.3, a: 0.8 });
    this.tone(g, t + 0.06, 58, 1.5, { type: 'sawtooth', to: 118, g: 0.06, a: 0.5 });
    this.hit(g, t + 0.44, 0.018, { f: 2100, q: 1.3, g: 0.5 });
    this.tone(g, t + 0.66, 1480, 0.11, { type: 'square', g: 0.07, hold: 0.09 });
  }

  fx_motion(g, t) {
    // 화면에 움직임이 잡혔다고 녹화기가 두 번 운다
    for (const k of [0, 0.17]) this.tone(g, t + k, 1480, 0.1, { type: 'square', g: 0.08, hold: 0.08 });
  }

  fx_cut(g, t) {
    // 화면 신호가 끊긴다: 릴레이가 떨어지고 전원 잡음이 가라앉는다
    this.hit(g, t, 0.03, { f: 1100, q: 0.9, g: 0.9 });
    this.tone(g, t, 190, 0.07, { to: 80, g: 0.5 });
    this.hit(g, t + 0.02, 0.5, { f: 3000, to: 420, q: 0.5, g: 0.3 });
    this.tone(g, t + 0.02, 120, 1.1, { type: 'sawtooth', to: 46, g: 0.14 });
    this.tone(g, t + 0.02, 60, 1, { to: 34, g: 0.5 });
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

  /** 사슬이 쇠를 긁으며 끌려가는 소리 */
  fx_scrape(g, t, o) {
    const d = o.dur ?? 1.4;
    this.hit(g, t, d, { f: 3100, to: 2300, q: 2.2, g: 0.2, a: d * 0.2 });
    this.hit(g, t, d, { f: 1250, to: 900, q: 1.6, g: 0.26, a: d * 0.25 });
    for (let i = 0; i < d * 16; i++) this.ring(g, t + Math.random() * d, rnd(1200, 3300), [[1, 0.06, 0.12], [1.83, 0.04, 0.09]]);
  }

  /** 도어락 키패드가 저 혼자 눌리는 소리 */
  fx_keypad(g, t, o) {
    for (let i = 0; i < (o.n ?? 4); i++) {
      this.tone(g, t + i * 0.19, 1870, 0.09, { type: 'square', g: 0.09, hold: 0.06 });
      this.tone(g, t + i * 0.19, 3740, 0.08, { g: 0.05, hold: 0.05 });
    }
  }

  /** 빈 위층에서 뛰는 발. 한 걸음씩 천장을 울린다 */
  fx_overhead(g, t) {
    const p = rnd(0.92, 1.08);
    this.tone(g, t, 79 * p, 0.2, { to: 34, g: 1.1 });
    this.hit(g, t, 0.07, { type: 'lowpass', f: 420 * p, g: 0.9 });
    this.hit(g, t + 0.012, 0.16, { buf: this.brown, type: 'lowpass', f: 190, g: 1 });
    if (Math.random() < 0.3) this.hit(g, t + 0.05, 0.1, { f: 860, q: 6, g: 0.1 });
  }

  /** 천장 위를 from 에서 to 까지 뛰어간다. 걸린 시간(초)을 돌려준다 */
  runAbove(from, to, o = {}) {
    const n = o.n ?? 11;
    const gap = o.gap ?? 0.185;
    if (this.ready) {
      for (let i = 0; i < n; i++) {
        const k = i / (n - 1);
        this.play('overhead', { delay: i * gap + rnd(0, 0.024), pos: from.map((v, a) => v + (to[a] - v) * k), gain: (o.gain ?? 1) * rnd(0.85, 1.1), muffle: o.muffle, ref: 2.2 });
      }
    }
    return n * gap;
  }

  // 텔레비전

  /** 틱— 하고 스위치가 들어가고, 브라운관이 천천히 달아오른다 */
  fx_tvOn(g, t) {
    this.hit(g, t, 0.012, { f: 2600, q: 0.9, g: 1 });
    this.tone(g, t, 210, 0.05, { to: 96, g: 0.6 });
    this.hit(g, t + 0.03, 0.02, { f: 1200, q: 1, g: 0.5 });
    this.tone(g, t + 0.07, 118, 0.7, { type: 'sawtooth', to: 60, g: 0.16, a: 0.02 });
    this.tone(g, t + 0.12, 3900, 1.6, { to: 9400, g: 0.02, a: 0.5 });
    for (let i = 0; i < 16; i++) this.hit(g, t + 0.15 + Math.random() * 0.9, rnd(0.004, 0.02), { f: rnd(3000, 8000), q: 1, g: rnd(0.05, 0.22) });
  }

  fx_tvOff(g, t) {
    this.hit(g, t, 0.012, { f: 2300, q: 0.9, g: 1 });
    this.tone(g, t, 190, 0.06, { to: 84, g: 0.7 });
    this.tone(g, t + 0.01, 8800, 0.5, { to: 1300, g: 0.03 });
    this.hit(g, t + 0.02, 0.35, { f: 5200, to: 1500, q: 0.7, g: 0.12 });
    this.tone(g, t + 0.03, 72, 0.5, { to: 30, g: 0.6 });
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
    if (kind === 'machine') {
      this.litany(hp, t, { line: o.line ?? 2, n: 1, g: 0.36 });
      return;
    }
    const s = c.createOscillator();
    s.type = v.mach ? 'square' : 'sawtooth';
    const f = v.f * (v.mach ? 1 : rnd(0.93, 1.09)) + rnd(-v.wob, v.wob);
    s.frequency.setValueAtTime(f, t);
    if (!v.mach) s.frequency.linearRampToValueAtTime(f * rnd(0.92, 1.05), t + 0.07);
    const e = c.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(0.5, t + 0.012);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);
    s.connect(e);
    let dest = hp;
    if (v.mach) {
      // 링 변조와 비트 뭉개기로 사람 목소리에서 벗겨 낸다
      const rm = c.createGain();
      rm.gain.value = 1 - v.mach;
      const ro = c.createOscillator();
      ro.frequency.value = pick([173, 311, 433]);
      const rg = c.createGain();
      rg.gain.value = v.mach;
      ro.connect(rg).connect(rm.gain);
      ro.start(t);
      ro.stop(t + 0.1);
      rm.connect(this.crusher(6)).connect(hp);
      dest = rm;
    }
    const vo = pick(VOWELS);
    [1, 0.5, 0.2].forEach((a, i) => {
      const b = this.filter('bandpass', vo[i] * v.k, 7);
      const bg = c.createGain();
      bg.gain.value = a * 2.2;
      e.connect(b);
      b.connect(bg).connect(dest);
    });
    s.start(t);
    s.stop(t + 0.1);
  }

  /** 기계음 주문 몇 음절. line 은 어느 주문인지, far 면 벽 너머 라디오처럼 얇게 들린다 */
  fx_chant(g, t, o) {
    let dest = g;
    if (o.far) {
      dest = this.filter('bandpass', 1900, 0.8);
      const up = this.ctx.createGain();
      up.gain.value = 2.2;
      dest.connect(up).connect(g);
    }
    const n = o.n ?? 3;
    const rate = (o.rate ?? 1) * rnd(0.97, 1.03);
    this.litany(dest, t, { line: o.line, n, rate, from: o.from, g: 0.42 });
    if ((o.voices ?? 1) > 1) this.litany(dest, t + 0.03, { line: o.line, n: Math.ceil(n / 2), rate: rate / 2, from: o.from, g: 0.4 });
  }

  /** 가까이 다가온 기계가 빠르게 지껄이는 소리 */
  fx_whisper(g, t, o) {
    const f = this.filter('highpass', 1500, 0.6);
    f.connect(g);
    const sec = this.litany(f, t, { line: o.line, n: o.n ?? 7, rate: 1.7, g: 1.5 });
    this.hit(g, t, sec, { f: 3400, q: 0.6, g: 0.05, a: 0.02, hold: sec * 0.8 });
  }

  /** 멀쩡하던 목소리가 찢어지며 기계음으로 늘어진다 */
  fx_tear(g, t) {
    this.howl(g, t, 0.9, 0.16);
    this.hit(g, t, 0.5, { f: 2600, to: 500, q: 1.2, g: 0.5 });
    const f = this.filter('lowpass', 3000, 0.5);
    f.connect(g);
    this.litany(f, t + 0.08, { line: 2, from: 0, n: 11, rate: 1.7, toRate: 0.62, g: 1.25 });
    this.litany(f, t + 0.16, { line: 2, from: 0, n: 6, rate: 0.5, g: 0.7 });
  }

  // ───────── 공포 ─────────

  /**
   * 들켰을 때. 릴레이가 붙고, 수화기를 들지 않은 인터폰이 스스로 울기 시작하고, 그 밑에서 기계음 주문이 돈다.
   * big 이면 층계참의 비상벨까지 함께 운다
   */
  fx_stinger(g, t, o) {
    const big = !!o.big;
    this.hit(g, t, 0.02, { f: 1500, q: 0.9, g: 0.8 });
    this.hit(g, t + 0.05, 0.035, { f: 900, q: 1, g: 0.6 });
    this.tone(g, t, 74, big ? 1.2 : 0.8, { to: 31, g: big ? 1.1 : 0.9 });
    this.hit(g, t, big ? 0.9 : 0.55, { buf: this.brown, type: 'lowpass', f: 260, g: 1, a: 0.02 });
    this.howl(g, t + 0.06, big ? 2.3 : 1.4, big ? 0.34 : 0.22);
    const low = this.filter('lowpass', 2100, 0.4);
    low.connect(g);
    this.litany(low, t + 0.14, { line: 1, from: 0, n: big ? 10 : 5, rate: 1.15, toRate: 0.7, g: big ? 1.5 : 1.05 });
    this.litany(low, t + 0.2, { line: 1, from: 0, n: big ? 5 : 2, rate: 0.5, g: big ? 1.2 : 0.8 });
    if (!big) return;
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = this.bell;
    const e = c.createGain();
    e.gain.setValueAtTime(0.34, t);
    e.gain.setValueAtTime(0.34, t + 1.5);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 2.7);
    const f = this.filter('lowpass', 2600, 0.5);
    s.connect(f).connect(e).connect(g);
    s.start(t + 0.12);
    s.stop(t + 2.75);
  }

  /** 인터폰 하울링. 가늘게 시작해 스스로 부풀고, 끝에서 한 번 꺾이며 잦아든다 */
  howl(dest, t, d, v) {
    const c = this.ctx;
    const sh = this.shaper(3);
    const f = this.filter('bandpass', 1500, 0.9);
    const e = c.createGain();
    e.gain.setValueAtTime(v * 0.05, t);
    e.gain.exponentialRampToValueAtTime(v, t + Math.min(0.3, d * 0.3));
    e.gain.setValueAtTime(v, t + d * 0.6);
    e.gain.exponentialRampToValueAtTime(0.0001, t + d);
    sh.connect(f).connect(e).connect(dest);
    const warble = c.createOscillator();
    warble.frequency.setValueAtTime(17, t);
    warble.frequency.linearRampToValueAtTime(11, t + d);
    for (const [hz, a] of [[1190, 0.5], [1201, 0.42], [2391, 0.12]]) {
      const s = c.createOscillator();
      s.frequency.setValueAtTime(hz * 0.975, t);
      s.frequency.linearRampToValueAtTime(hz, t + 0.3);
      s.frequency.setValueAtTime(hz, t + d * 0.62);
      s.frequency.linearRampToValueAtTime(hz * 0.9, t + d);
      const w = c.createGain();
      w.gain.value = hz * 0.007;
      warble.connect(w).connect(s.frequency);
      const g = c.createGain();
      g.gain.value = a;
      s.connect(g).connect(sh);
      s.start(t);
      s.stop(t + d + 0.05);
    }
    warble.start(t);
    warble.stop(t + d + 0.05);
  }

  fx_violation(g, t) {
    // 책상을 내리치는 소리와, 짧게 울다 마는 인터폰
    this.tone(g, t, 112, 0.36, { to: 44, g: 1.2 });
    this.hit(g, t, 0.05, { f: 1100, q: 0.8, g: 1.5 });
    this.hit(g, t, 0.16, { type: 'lowpass', f: 700, g: 1.5 });
    this.howl(g, t + 0.04, 0.6, 0.17);
  }

  // ───────── 음악: 멀리서 들리는 듯한 드문 종소리 ─────────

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
    // 낡은 스피커처럼 음이 천천히 흔들린다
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
