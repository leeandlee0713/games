// AudioSynth — Web Audio API 절차적 효과음·환경음 (외부 음원 파일 없음, 완전 자급식)
// 범종(맥놀이), 호각, 징, 조총, 불랑기포, 칼 부딪힘, 발소리, 빗소리, 바람, 저잣거리 소음, 풀벌레, 추격 북소리.

export interface Vec3Like { x: number; y: number; z: number }
export type FootSurface = 'dirt' | 'stone' | 'wood' | 'water';

type Ctx = AudioContext;

interface Voice {
  nodes: AudioNode[];
  sources: AudioScheduledSourceNode[];
  end: number;
  start: number;
  gain: number;
  timer: number;
}

interface Bed {
  gain: GainNode;
  target: number;
}

const MAX_VOICES = 48;
const REF_DIST = 6;

function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}

export class AudioSynth {
  private ctx: Ctx | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private ambBus: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private voices: Voice[] = [];
  private volume = 0.8;
  private lp = { x: 0, y: 0, z: 0 };
  private lf = { x: 0, y: 0, z: -1 };
  private beds: Record<string, Bed> = {};
  private ambTarget = { rain: 0, wind: 0, crowd: 0, river: 0, night: 0, tension: 0 };
  private ambTime = 0;
  private crowdMods: GainNode[] = [];
  private windFilter: BiquadFilterNode | null = null;
  private nextCricket = 0;
  private nextDrum = 0;
  private nextPatter = 0;

  constructor() {}

  get ready(): boolean {
    return this.ctx !== null;
  }

  init(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC: typeof AudioContext | undefined =
      typeof window !== 'undefined'
        ? window.AudioContext || (window as any).webkitAudioContext
        : undefined;
    if (!AC) return;
    let ctx: Ctx;
    try {
      ctx = new AC();
    } catch {
      return;
    }
    const master = ctx.createGain();
    master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.25;
    master.connect(comp);
    comp.connect(ctx.destination);
    const sfx = ctx.createGain();
    sfx.gain.value = 0.9;
    sfx.connect(master);
    const amb = ctx.createGain();
    amb.gain.value = 0.7;
    amb.connect(master);

    const len = Math.floor(ctx.sampleRate * 2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    this.ctx = ctx;
    this.master = master;
    this.sfxBus = sfx;
    this.ambBus = amb;
    this.noise = buf;
    if (ctx.state === 'suspended') void ctx.resume();
  }

  /** 설정 메뉴의 음량 (일시정지 감쇠와 곱해짐) */
  private userVolume = 1;
  private duckVolume = 1;
  setUserVolume(v: number): void {
    this.userVolume = clamp(v, 0, 1);
    this.setMasterVolume(this.duckVolume);
  }

  setMasterVolume(v: number): void {
    this.duckVolume = clamp(v, 0, 1);
    this.volume = this.duckVolume * this.userVolume;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
    }
  }

  setListener(pos: Vec3Like, forward: Vec3Like): void {
    this.lp.x = pos.x; this.lp.y = pos.y; this.lp.z = pos.z;
    const l = Math.hypot(forward.x, forward.z);
    if (l > 1e-5) {
      this.lf.x = forward.x / l; this.lf.y = 0; this.lf.z = forward.z / l;
    }
  }

  // ───────────────────────── 내부 공통 ─────────────────────────

  /** 위치 기반 감쇠·패닝. 들리지 않으면 null. 반환: {gain, pan} */
  private spatial(pos: Vec3Like | undefined, maxRange: number): { g: number; pan: number } | null {
    if (!pos) return { g: 1, pan: 0 };
    const dx = pos.x - this.lp.x, dy = pos.y - this.lp.y, dz = pos.z - this.lp.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist >= maxRange) return null;
    let g = REF_DIST / Math.max(REF_DIST, dist);
    // 최대 거리 근처에서 부드럽게 0으로
    const fade = 1 - clamp((dist - maxRange * 0.7) / (maxRange * 0.3), 0, 1);
    g *= fade;
    if (g < 0.003) return null;
    // 오른쪽 벡터 = forward × up  → (-fz, 0, fx)
    const rx = -this.lf.z, rz = this.lf.x;
    const hd = Math.hypot(dx, dz);
    let pan = 0;
    if (hd > 0.01) pan = clamp((dx * rx + dz * rz) / hd, -1, 1) * clamp(hd / 3, 0, 1) * 0.85;
    return { g, pan };
  }

  /** 원샷 보이스 시작: 출력 노드(게인→패너→버스)를 돌려준다 */
  private voice(pos: Vec3Like | undefined, maxRange: number, dur: number, level = 1): { out: GainNode; v: Voice; t: number } | null {
    const ctx = this.ctx;
    if (!ctx || !this.sfxBus) return null;
    const sp = this.spatial(pos, maxRange);
    if (!sp) return null;
    const gain = sp.g * level;
    this.cull(gain);
    const t = ctx.currentTime + 0.005;
    const out = ctx.createGain();
    out.gain.value = gain;
    const nodes: AudioNode[] = [out];
    if (Math.abs(sp.pan) > 0.01 && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = sp.pan;
      out.connect(p);
      p.connect(this.sfxBus);
      nodes.push(p);
    } else {
      out.connect(this.sfxBus);
    }
    const v: Voice = { nodes, sources: [], end: t + dur, start: t, gain, timer: 0 };
    this.voices.push(v);
    v.timer = window.setTimeout(() => this.release(v), (dur + 0.25) * 1000);
    return { out, v, t };
  }

  private cull(newGain: number): void {
    while (this.voices.length >= MAX_VOICES) {
      // 가장 조용한 것 또는 가장 오래된 것 제거
      let idx = 0;
      let score = Infinity;
      const now = this.ctx ? this.ctx.currentTime : 0;
      for (let i = 0; i < this.voices.length; i++) {
        const vv = this.voices[i];
        const age = now - vv.start;
        const s = vv.gain - age * 0.05;
        if (s < score) { score = s; idx = i; }
      }
      if (score > newGain && this.voices.length > MAX_VOICES + 4) return;
      const victim = this.voices[idx];
      window.clearTimeout(victim.timer);
      this.release(victim);
    }
  }

  private release(v: Voice): void {
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
    for (const s of v.sources) {
      try { s.stop(); } catch { /* 이미 정지 */ }
      try { s.disconnect(); } catch { /* 무시 */ }
    }
    for (const n of v.nodes) {
      try { n.disconnect(); } catch { /* 무시 */ }
    }
    v.sources.length = 0;
    v.nodes.length = 0;
  }

  private osc(v: Voice, type: OscillatorType, freq: number, t: number, dur: number): OscillatorNode {
    const o = this.ctx!.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.start(t);
    o.stop(t + dur + 0.05);
    v.sources.push(o);
    v.nodes.push(o);
    return o;
  }

  private noiseSrc(v: Voice, t: number, dur: number, rate = 1): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    s.playbackRate.value = rate;
    s.start(t, Math.random() * 1.5);
    s.stop(t + dur + 0.05);
    v.sources.push(s);
    v.nodes.push(s);
    return s;
  }

  private filt(v: Voice, type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode {
    const f = this.ctx!.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    v.nodes.push(f);
    return f;
  }

  /** 엔벨로프 게인: 어택 a, 피크 p, 지수 감쇠 d 초 */
  private env(v: Voice, t: number, a: number, peak: number, d: number): GainNode {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + Math.max(a, 0.001));
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    v.nodes.push(g);
    return g;
  }

  private chain(...n: AudioNode[]): void {
    for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]);
  }

  /** 노이즈 버스트 (필터 + 엔벨로프) */
  private burst(v: Voice, out: AudioNode, t: number, type: BiquadFilterType, f: number, q: number, a: number, peak: number, d: number, rate = 1): BiquadFilterNode {
    const s = this.noiseSrc(v, t, a + d, rate);
    const fl = this.filt(v, type, f, q);
    const e = this.env(v, t, a, peak, d);
    this.chain(s, fl, e, out);
    return fl;
  }

  /** 사인 부분음 (감쇠) */
  private partial(v: Voice, out: AudioNode, t: number, freq: number, peak: number, a: number, d: number, type: OscillatorType = 'sine'): OscillatorNode {
    const o = this.osc(v, type, freq, t, a + d);
    const e = this.env(v, t, a, peak, d);
    this.chain(o, e, out);
    return o;
  }

  /** 단순 피드백 딜레이 에코 꼬리 */
  private echo(v: Voice, input: AudioNode, out: AudioNode, time: number, fb: number, lpf: number): void {
    const ctx = this.ctx!;
    const dl = ctx.createDelay(1.5);
    dl.delayTime.value = time;
    const g = ctx.createGain();
    g.gain.value = fb;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = lpf;
    input.connect(dl);
    dl.connect(f);
    f.connect(g);
    g.connect(dl);
    f.connect(out);
    v.nodes.push(dl, g, f);
  }

  private rnd(a: number, b: number): number {
    return a + Math.random() * (b - a);
  }

  // ───────────────────────── 원샷 효과음 ─────────────────────────

  bell(pos?: Vec3Like): void {
    const dur = 9;
    const r = this.voice(pos, 1500, dur, 0.55);
    if (!r) return;
    const { out, v, t } = r;
    const f0 = this.rnd(74, 82);
    const lpf = this.filt(v, 'lowpass', pos ? 2400 : 3600, 0.5);
    lpf.connect(out);
    // [비율, 세기, 감쇠(s), 맥놀이 디튠(Hz)]
    const parts: [number, number, number, number][] = [
      [0.5, 0.55, 8.5, 0.6],
      [1.0, 0.7, 8.0, 1.0],
      [1.19, 0.32, 6.0, 0.8],
      [1.56, 0.28, 5.0, 1.3],
      [2.0, 0.3, 4.2, 1.1],
      [2.66, 0.18, 3.2, 1.4],
      [3.0, 0.14, 2.6, 0.9],
      [4.1, 0.1, 1.8, 1.5],
    ];
    for (const [ratio, amp, d, det] of parts) {
      const f = f0 * ratio;
      // 맥놀이: 디튠된 쌍
      this.partial(v, lpf, t, f, amp * 0.5, 0.008, d);
      this.partial(v, lpf, t, f + det, amp * 0.5, 0.008, d * 0.95);
    }
    // 당목 타격음: 부드러운 저음 쿵
    const th = this.osc(v, 'sine', 110, t, 0.4);
    th.frequency.exponentialRampToValueAtTime(45, t + 0.25);
    const the = this.env(v, t, 0.004, 0.5, 0.35);
    this.chain(th, the, out);
    this.burst(v, out, t, 'lowpass', 600, 0.5, 0.002, 0.25, 0.12);
  }

  whistle(pos?: Vec3Like): void {
    const r = this.voice(pos, 220, 1.0, 0.32);
    if (!r) return;
    const { out, v, t } = r;
    const base = this.rnd(2500, 2850);
    for (let b = 0; b < 2; b++) {
      const st = t + b * 0.42;
      const len = b === 0 ? 0.26 : 0.34;
      const o = this.osc(v, 'triangle', base, st, len);
      // 떨림(트릴): 완두콩 호각 특유의 빠른 변조
      const lfo = this.osc(v, 'square', this.rnd(22, 30), st, len);
      const lg = this.ctx!.createGain();
      lg.gain.value = base * 0.035;
      v.nodes.push(lg);
      this.chain(lfo, lg, o.frequency as unknown as AudioNode);
      const e = this.ctx!.createGain();
      e.gain.setValueAtTime(0.0001, st);
      e.gain.linearRampToValueAtTime(0.6, st + 0.02);
      e.gain.setValueAtTime(0.6, st + len - 0.04);
      e.gain.linearRampToValueAtTime(0.0001, st + len);
      v.nodes.push(e);
      const bp = this.filt(v, 'bandpass', base, 3);
      this.chain(o, bp, e, out);
      // 숨소리
      this.burst(v, out, st, 'bandpass', base * 1.2, 2, 0.02, 0.08, len);
    }
  }

  gong(pos?: Vec3Like): void {
    const r = this.voice(pos, 300, 4.2, 0.45);
    if (!r) return;
    const { out, v, t } = r;
    const f0 = this.rnd(160, 190);
    const ratios = [1, 1.47, 2.09, 2.56, 3.18, 4.21];
    ratios.forEach((ra, i) => {
      const o = this.partial(v, out, t, f0 * ra, 0.35 / (i + 1), 0.02 + i * 0.01, 4 - i * 0.45);
      // 징 특유의 음고 하강(슈~웅)
      o.frequency.setValueAtTime(f0 * ra * 1.02, t);
      o.frequency.exponentialRampToValueAtTime(f0 * ra * 0.985, t + 1.5);
    });
    this.partial(v, out, t, f0 * 0.5, 0.3, 0.01, 2.5);
    this.burst(v, out, t, 'bandpass', 900, 0.8, 0.003, 0.2, 0.25);
  }

  /** M3: 천둥 (가까울수록 크고 날카로움) */
  thunder(k = 0.6): void {
    const r = this.voice(undefined, 0, 5.5, 0.5 + k * 0.5);
    if (!r) return;
    const { out, v, t } = r;
    if (k > 0.6) this.burst(v, out, t, 'highpass', 1200, 0.6, 0.002, 0.5 * k, 0.25);
    const b = this.burst(v, out, t, 'lowpass', 260 + k * 300, 0.7, 0.08, 1.0, 4.2);
    b.frequency.exponentialRampToValueAtTime(70, t + 4);
    const b2 = this.burst(v, out, t + 0.5, 'lowpass', 180, 0.9, 0.3, 0.7, 3.2);
    b2.frequency.exponentialRampToValueAtTime(60, t + 3.5);
  }

  gunshot(pos?: Vec3Like): void {
    const r = this.voice(pos, 600, 2.2, 0.9);
    if (!r) return;
    const { out, v, t } = r;
    const wet = this.ctx!.createGain();
    wet.gain.value = 0.35;
    v.nodes.push(wet);
    this.echo(v, wet, out, 0.23, 0.35, 1400);
    // 날카로운 크랙
    const c = this.burst(v, out, t, 'highpass', 1800, 0.7, 0.001, 0.9, 0.09);
    c.connect(wet);
    // 몸통 폭음
    const b = this.burst(v, out, t, 'lowpass', 900, 0.8, 0.002, 1.0, 0.45);
    b.frequency.exponentialRampToValueAtTime(200, t + 0.4);
    b.connect(wet);
    const o = this.osc(v, 'sine', 120, t, 0.4);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.3);
    const e = this.env(v, t, 0.002, 0.8, 0.35);
    this.chain(o, e, out);
  }

  cannon(pos?: Vec3Like): void {
    const r = this.voice(pos, 900, 4, 1);
    if (!r) return;
    const { out, v, t } = r;
    const wet = this.ctx!.createGain();
    wet.gain.value = 0.4;
    v.nodes.push(wet);
    this.echo(v, wet, out, 0.37, 0.42, 700);
    const b = this.burst(v, out, t, 'lowpass', 600, 0.9, 0.003, 1.0, 1.6, 0.7);
    b.frequency.exponentialRampToValueAtTime(90, t + 1.4);
    b.connect(wet);
    this.burst(v, out, t, 'bandpass', 1500, 0.6, 0.001, 0.45, 0.12);
    const o = this.osc(v, 'sine', 80, t, 1.2);
    o.frequency.exponentialRampToValueAtTime(28, t + 1.0);
    const e = this.env(v, t, 0.004, 1.0, 1.1);
    this.chain(o, e, out);
    // 잔향 우르릉
    this.burst(v, out, t + 0.15, 'lowpass', 180, 0.5, 0.3, 0.45, 2.5, 0.5);
  }

  explosion(pos?: Vec3Like): void {
    const r = this.voice(pos, 700, 3.2, 1);
    if (!r) return;
    const { out, v, t } = r;
    const b = this.burst(v, out, t, 'lowpass', 1200, 0.8, 0.002, 1.0, 1.2, 0.8);
    b.frequency.exponentialRampToValueAtTime(120, t + 1.1);
    const o = this.osc(v, 'sine', 70, t, 0.9);
    o.frequency.exponentialRampToValueAtTime(30, t + 0.8);
    this.chain(o, this.env(v, t, 0.003, 0.9, 0.85), out);
    // 파편 튀는 소리
    for (let i = 0; i < 9; i++) {
      const st = t + 0.08 + Math.random() * 1.2;
      this.burst(v, out, st, 'bandpass', this.rnd(1500, 5000), 4, 0.001, this.rnd(0.05, 0.2), 0.04);
    }
  }

  incoming(pos?: Vec3Like): void {
    const r = this.voice(pos, 700, 1.3, 0.28);
    if (!r) return;
    const { out, v, t } = r;
    const o = this.osc(v, 'sine', 1900, t, 1.2);
    o.frequency.exponentialRampToValueAtTime(420, t + 1.2);
    const e = this.ctx!.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(0.5, t + 0.9);
    e.gain.linearRampToValueAtTime(0.0001, t + 1.2);
    v.nodes.push(e);
    this.chain(o, e, out);
    const f = this.burst(v, out, t, 'bandpass', 1900, 5, 0.9, 0.2, 0.3);
    f.frequency.exponentialRampToValueAtTime(420, t + 1.2);
  }

  clang(pos?: Vec3Like): void {
    const r = this.voice(pos, 160, 0.8, 0.5);
    if (!r) return;
    const { out, v, t } = r;
    const f0 = this.rnd(1250, 1550);
    [1, 1.51, 2.33, 2.97, 4.08].forEach((ra, i) => {
      this.partial(v, out, t, f0 * ra * this.rnd(0.995, 1.005), 0.3 / (1 + i * 0.6), 0.001, 0.6 - i * 0.08);
    });
    this.burst(v, out, t, 'highpass', 3500, 0.7, 0.001, 0.5, 0.05);
  }

  hit(kind: 'blunt' | 'blade' | 'fist', pos?: Vec3Like): void {
    const r = this.voice(pos, 80, 0.4, 0.6);
    if (!r) return;
    const { out, v, t } = r;
    if (kind === 'blade') {
      this.burst(v, out, t, 'bandpass', 2600, 1.2, 0.002, 0.6, 0.12);
      this.burst(v, out, t + 0.01, 'lowpass', 700, 0.8, 0.002, 0.5, 0.1);
    } else {
      const deep = kind === 'blunt';
      const o = this.osc(v, 'sine', deep ? 140 : 190, t, 0.2);
      o.frequency.exponentialRampToValueAtTime(deep ? 55 : 80, t + 0.12);
      this.chain(o, this.env(v, t, 0.002, deep ? 0.9 : 0.6, deep ? 0.18 : 0.1), out);
      this.burst(v, out, t, 'lowpass', deep ? 1100 : 1700, 0.7, 0.001, 0.6, deep ? 0.09 : 0.05);
    }
  }

  block(pos?: Vec3Like): void {
    const r = this.voice(pos, 100, 0.35, 0.5);
    if (!r) return;
    const { out, v, t } = r;
    this.partial(v, out, t, this.rnd(420, 520), 0.35, 0.001, 0.18, 'triangle');
    this.partial(v, out, t, this.rnd(900, 1100), 0.12, 0.001, 0.1);
    this.burst(v, out, t, 'bandpass', 1200, 0.9, 0.001, 0.6, 0.07);
  }

  swing(heavy: boolean, pos?: Vec3Like): void {
    const len = heavy ? 0.38 : 0.2;
    const r = this.voice(pos, 40, len + 0.05, heavy ? 0.45 : 0.3);
    if (!r) return;
    const { out, v, t } = r;
    const f = this.burst(v, out, t, 'bandpass', heavy ? 500 : 900, 1.4, len * 0.55, 0.8, len * 0.45);
    f.frequency.setValueAtTime(heavy ? 350 : 600, t);
    f.frequency.exponentialRampToValueAtTime(heavy ? 1100 : 2000, t + len * 0.55);
    f.frequency.exponentialRampToValueAtTime(heavy ? 400 : 800, t + len);
  }

  footstep(surface: FootSurface, intensity: number, pos?: Vec3Like): void {
    const k = clamp(intensity, 0, 1);
    const r = this.voice(pos, 35, 0.16, 0.12 + k * 0.22);
    if (!r) return;
    const { out, v, t } = r;
    const j = this.rnd(0.9, 1.1);
    switch (surface) {
      case 'dirt':
        this.burst(v, out, t, 'lowpass', 520 * j, 0.6, 0.004, 0.7, 0.07 + k * 0.03);
        this.burst(v, out, t + 0.01, 'bandpass', 2200 * j, 0.8, 0.003, 0.15, 0.04);
        break;
      case 'stone':
        this.burst(v, out, t, 'bandpass', 1500 * j, 1.5, 0.001, 0.6, 0.04);
        this.burst(v, out, t, 'lowpass', 400, 0.6, 0.002, 0.4, 0.05);
        break;
      case 'wood': {
        const o = this.osc(v, 'sine', 210 * j, t, 0.12);
        o.frequency.exponentialRampToValueAtTime(140 * j, t + 0.08);
        this.chain(o, this.env(v, t, 0.002, 0.5, 0.09), out);
        this.burst(v, out, t, 'bandpass', 900 * j, 2, 0.001, 0.35, 0.05);
        break;
      }
      case 'water':
        this.burst(v, out, t, 'bandpass', 1100 * j, 0.9, 0.01, 0.5, 0.12);
        this.burst(v, out, t + 0.03, 'highpass', 3000, 0.7, 0.005, 0.2, 0.08);
        break;
    }
  }

  land(pos?: Vec3Like): void {
    const r = this.voice(pos, 50, 0.4, 0.7);
    if (!r) return;
    const { out, v, t } = r;
    const o = this.osc(v, 'sine', 95, t, 0.3);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.2);
    this.chain(o, this.env(v, t, 0.003, 0.9, 0.25), out);
    this.burst(v, out, t, 'lowpass', 700, 0.6, 0.003, 0.7, 0.15);
  }

  bowRelease(pos?: Vec3Like): void {
    const r = this.voice(pos, 60, 0.4, 0.4);
    if (!r) return;
    const { out, v, t } = r;
    const o = this.osc(v, 'triangle', 170, t, 0.3);
    o.frequency.exponentialRampToValueAtTime(120, t + 0.25);
    const lp = this.filt(v, 'lowpass', 1400, 2);
    this.chain(o, lp, this.env(v, t, 0.001, 0.6, 0.28), out);
    this.burst(v, out, t, 'bandpass', 2500, 1, 0.001, 0.4, 0.04);
    this.burst(v, out, t + 0.02, 'bandpass', 1200, 1.5, 0.03, 0.2, 0.12);
  }

  arrowImpact(pos?: Vec3Like): void {
    const r = this.voice(pos, 70, 0.3, 0.5);
    if (!r) return;
    const { out, v, t } = r;
    const o = this.osc(v, 'sine', 260, t, 0.15);
    o.frequency.exponentialRampToValueAtTime(110, t + 0.1);
    this.chain(o, this.env(v, t, 0.001, 0.7, 0.12), out);
    this.burst(v, out, t, 'bandpass', 1600, 1.2, 0.001, 0.5, 0.05);
    // 화살대 떨림
    const w = this.osc(v, 'triangle', 95, t + 0.02, 0.25);
    const am = this.osc(v, 'sine', 28, t + 0.02, 0.25);
    const ag = this.ctx!.createGain();
    ag.gain.value = 0.5;
    v.nodes.push(ag);
    const we = this.env(v, t + 0.02, 0.005, 0.15, 0.22);
    this.chain(am, ag, we.gain as unknown as AudioNode);
    this.chain(w, we, out);
  }

  stoneThrow(pos?: Vec3Like): void {
    const r = this.voice(pos, 30, 0.25, 0.25);
    if (!r) return;
    const { out, v, t } = r;
    const f = this.burst(v, out, t, 'bandpass', 700, 1.6, 0.08, 0.7, 0.12);
    f.frequency.exponentialRampToValueAtTime(1600, t + 0.15);
  }

  stoneImpact(pos?: Vec3Like): void {
    const r = this.voice(pos, 70, 0.25, 0.5);
    if (!r) return;
    const { out, v, t } = r;
    this.burst(v, out, t, 'bandpass', this.rnd(1800, 2600), 3, 0.001, 0.8, 0.05);
    this.partial(v, out, t, this.rnd(1300, 1700), 0.15, 0.001, 0.06);
    this.burst(v, out, t + 0.06, 'bandpass', 2200, 3, 0.001, 0.25, 0.03);
  }

  breakWood(pos?: Vec3Like): void {
    const r = this.voice(pos, 120, 0.9, 0.7);
    if (!r) return;
    const { out, v, t } = r;
    this.burst(v, out, t, 'lowpass', 900, 0.7, 0.002, 0.8, 0.25);
    for (let i = 0; i < 7; i++) {
      const st = t + Math.random() * 0.45;
      const o = this.osc(v, 'square', this.rnd(140, 380), st, 0.08);
      const lp = this.filt(v, 'lowpass', 1200, 1);
      this.chain(o, lp, this.env(v, st, 0.001, this.rnd(0.1, 0.25), 0.06), out);
      this.burst(v, out, st, 'bandpass', this.rnd(600, 1800), 2, 0.001, 0.3, 0.05);
    }
  }

  breakCeramic(pos?: Vec3Like): void {
    const r = this.voice(pos, 120, 1.0, 0.6);
    if (!r) return;
    const { out, v, t } = r;
    this.burst(v, out, t, 'highpass', 1500, 0.6, 0.001, 0.9, 0.18);
    this.burst(v, out, t, 'lowpass', 500, 0.7, 0.002, 0.5, 0.12);
    for (let i = 0; i < 10; i++) {
      const st = t + 0.02 + Math.random() * 0.6;
      this.partial(v, out, st, this.rnd(2500, 6500), this.rnd(0.04, 0.12), 0.001, this.rnd(0.05, 0.2));
    }
  }

  splash(pos?: Vec3Like): void {
    const r = this.voice(pos, 80, 1.0, 0.6);
    if (!r) return;
    const { out, v, t } = r;
    const f = this.burst(v, out, t, 'lowpass', 2500, 0.6, 0.01, 0.8, 0.6);
    f.frequency.exponentialRampToValueAtTime(500, t + 0.6);
    for (let i = 0; i < 8; i++) {
      const st = t + 0.1 + Math.random() * 0.6;
      const o = this.osc(v, 'sine', this.rnd(500, 1200), st, 0.06);
      o.frequency.exponentialRampToValueAtTime(this.rnd(1200, 2400), st + 0.05);
      this.chain(o, this.env(v, st, 0.002, 0.08, 0.05), out);
    }
  }

  reload(pos?: Vec3Like): void {
    const r = this.voice(pos, 30, 1.2, 0.4);
    if (!r) return;
    const { out, v, t } = r;
    // 화약 붓기(사르르), 꽂을대 세 번, 화승 끼우는 딸깍
    this.burst(v, out, t, 'bandpass', 4000, 1, 0.05, 0.15, 0.25);
    for (let i = 0; i < 3; i++) {
      const st = t + 0.4 + i * 0.15;
      this.burst(v, out, st, 'bandpass', 1800 - i * 200, 4, 0.001, 0.45, 0.05);
      this.partial(v, out, st, 900 + i * 40, 0.08, 0.001, 0.05, 'triangle');
    }
    this.burst(v, out, t + 1.0, 'highpass', 3000, 2, 0.001, 0.5, 0.03);
    this.partial(v, out, t + 1.0, 2400, 0.1, 0.001, 0.04, 'square');
  }

  misfire(pos?: Vec3Like): void {
    const r = this.voice(pos, 40, 0.8, 0.45);
    if (!r) return;
    const { out, v, t } = r;
    this.burst(v, out, t, 'highpass', 2500, 1, 0.001, 0.4, 0.03);
    const f = this.burst(v, out, t + 0.03, 'bandpass', 3500, 1.2, 0.05, 0.3, 0.55);
    f.frequency.exponentialRampToValueAtTime(1500, t + 0.6);
  }

  /** 포먼트 필터를 통과한 목소리 비슷한 소리 */
  private vocal(v: Voice, out: AudioNode, t: number, f0: number, f1: number, dur: number, formants: [number, number, number][], peak: number): void {
    const o = this.osc(v, 'sawtooth', f0, t, dur);
    o.frequency.setValueAtTime(f0, t);
    o.frequency.linearRampToValueAtTime(f1, t + dur);
    const vib = this.osc(v, 'sine', 6, t, dur);
    const vg = this.ctx!.createGain();
    vg.gain.value = f0 * 0.02;
    v.nodes.push(vg);
    this.chain(vib, vg, o.frequency as unknown as AudioNode);
    const n = this.noiseSrc(v, t, dur);
    const ng = this.ctx!.createGain();
    ng.gain.value = 0.25;
    v.nodes.push(ng);
    const mix = this.ctx!.createGain();
    mix.gain.value = 1;
    v.nodes.push(mix);
    o.connect(mix);
    this.chain(n, ng, mix);
    const e = this.ctx!.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.linearRampToValueAtTime(peak, t + dur * 0.15);
    e.gain.setValueAtTime(peak * 0.8, t + dur * 0.6);
    e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    v.nodes.push(e);
    for (const [ff, q, g] of formants) {
      const bp = this.filt(v, 'bandpass', ff, q);
      const gg = this.ctx!.createGain();
      gg.gain.value = g;
      v.nodes.push(gg);
      this.chain(mix, bp, gg, e);
    }
    e.connect(out);
  }

  grunt(female: boolean, pos?: Vec3Like): void {
    const dur = this.rnd(0.18, 0.28);
    const r = this.voice(pos, 40, dur + 0.05, 0.35);
    if (!r) return;
    const { out, v, t } = r;
    const f0 = female ? this.rnd(230, 270) : this.rnd(105, 130);
    // '읍/윽' 계열 포먼트
    this.vocal(v, out, t, f0 * 1.1, f0 * 0.85, dur,
      female ? [[500, 6, 1], [1700, 8, 0.4]] : [[420, 6, 1], [1300, 8, 0.35]], 0.5);
  }

  scream(female: boolean, pos?: Vec3Like): void {
    const dur = this.rnd(0.45, 0.6);
    const r = this.voice(pos, 90, dur + 0.05, 0.35);
    if (!r) return;
    const { out, v, t } = r;
    const f0 = female ? this.rnd(480, 560) : this.rnd(260, 320);
    // '아!' 계열 포먼트
    this.vocal(v, out, t, f0 * 1.15, f0 * 0.8, dur,
      female ? [[950, 5, 1], [1600, 6, 0.6], [3000, 8, 0.25]] : [[800, 5, 1], [1250, 6, 0.6], [2600, 8, 0.2]], 0.45);
  }

  uiTick(): void {
    const r = this.voice(undefined, 1, 0.08, 0.18);
    if (!r) return;
    const { out, v, t } = r;
    this.partial(v, out, t, 1800, 0.4, 0.001, 0.04, 'triangle');
  }

  uiConfirm(): void {
    const r = this.voice(undefined, 1, 0.5, 0.2);
    if (!r) return;
    const { out, v, t } = r;
    // 가야금 뜯는 느낌의 5음 음계(황-태) 두 음
    this.pluck(v, out, t, 392);
    this.pluck(v, out, t + 0.09, 523.25);
  }

  uiDeny(): void {
    const r = this.voice(undefined, 1, 0.4, 0.2);
    if (!r) return;
    const { out, v, t } = r;
    this.pluck(v, out, t, 220);
    this.pluck(v, out, t + 0.1, 196);
  }

  private pluck(v: Voice, out: AudioNode, t: number, f: number): void {
    const o = this.osc(v, 'sawtooth', f, t, 0.35);
    const lp = this.filt(v, 'lowpass', f * 6, 1);
    lp.frequency.setValueAtTime(f * 8, t);
    lp.frequency.exponentialRampToValueAtTime(f * 1.5, t + 0.25);
    this.chain(o, lp, this.env(v, t, 0.002, 0.45, 0.3), out);
  }

  stamp(): void {
    const r = this.voice(undefined, 1, 0.3, 0.45);
    if (!r) return;
    const { out, v, t } = r;
    const o = this.osc(v, 'sine', 150, t, 0.15);
    o.frequency.exponentialRampToValueAtTime(60, t + 0.1);
    this.chain(o, this.env(v, t, 0.001, 0.9, 0.12), out);
    this.burst(v, out, t, 'lowpass', 1000, 0.7, 0.001, 0.5, 0.06);
    this.burst(v, out, t + 0.005, 'bandpass', 2500, 1, 0.001, 0.12, 0.03);
  }

  wantedUp(level: number): void {
    const lv = clamp(Math.round(level), 1, 5);
    const r = this.voice(undefined, 1, 1.4, 0.35 + lv * 0.05);
    if (!r) return;
    const { out, v, t } = r;
    // 북(좌고) 타격 lv회
    const hits = Math.min(lv, 3);
    for (let i = 0; i < hits; i++) {
      const st = t + i * 0.14;
      const o = this.osc(v, 'sine', 90 + lv * 6, st, 0.4);
      o.frequency.exponentialRampToValueAtTime(48, st + 0.3);
      this.chain(o, this.env(v, st, 0.002, 0.8, 0.35), out);
      this.burst(v, out, st, 'lowpass', 500, 0.7, 0.001, 0.35, 0.08);
    }
    // 불협 음정(단2도/증4도), 단계가 오를수록 높고 날카롭게
    const st = t + hits * 0.14;
    const base = 220 * Math.pow(2, (lv - 1) * 2 / 12);
    const second = lv >= 4 ? base * Math.SQRT2 : base * Math.pow(2, 1 / 12);
    for (const f of [base, second]) {
      const o = this.osc(v, 'sawtooth', f, st, 0.9);
      const lp = this.filt(v, 'lowpass', 900 + lv * 250, 1);
      this.chain(o, lp, this.env(v, st, 0.03, 0.14, 0.8), out);
    }
  }

  coin(): void {
    const r = this.voice(undefined, 1, 0.6, 0.25);
    if (!r) return;
    const { out, v, t } = r;
    for (let i = 0; i < 5; i++) {
      const st = t + i * this.rnd(0.04, 0.09);
      const f = this.rnd(2800, 4200);
      this.partial(v, out, st, f, 0.18, 0.001, 0.12);
      this.partial(v, out, st, f * 1.48, 0.07, 0.001, 0.08);
    }
  }

  // ───────────────────────── 환경음 베드 ─────────────────────────

  setAmbience(a: { rain: number; wind: number; crowd: number; river: number; night: number; tension: number }): void {
    this.ambTarget.rain = clamp(a.rain, 0, 1);
    this.ambTarget.wind = clamp(a.wind, 0, 1);
    this.ambTarget.crowd = clamp(a.crowd, 0, 1);
    this.ambTarget.river = clamp(a.river, 0, 1);
    this.ambTarget.night = clamp(a.night, 0, 1);
    this.ambTarget.tension = clamp(a.tension, 0, 1);
    if (!this.ctx) return;
    for (const k of ['rain', 'wind', 'crowd', 'river', 'night', 'tension'] as const) {
      const val = this.ambTarget[k];
      if (val > 0.001 && !this.beds[k]) this.createBed(k);
      const b = this.beds[k];
      if (b) b.target = val;
    }
  }

  private loopNoise(rate = 1): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    s.playbackRate.value = rate;
    s.start(this.ctx!.currentTime, Math.random() * 1.5);
    return s;
  }

  private createBed(k: 'rain' | 'wind' | 'crowd' | 'river' | 'night' | 'tension'): void {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = 0;
    g.connect(this.ambBus!);
    const bed: Bed = { gain: g, target: 0 };
    this.beds[k] = bed;
    switch (k) {
      case 'rain': {
        const s = this.loopNoise();
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass'; hp.frequency.value = 900;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass'; lp.frequency.value = 7000;
        const lv = ctx.createGain(); lv.gain.value = 0.35;
        s.connect(hp); hp.connect(lp); lp.connect(lv); lv.connect(g);
        const s2 = this.loopNoise(0.5);
        const lp2 = ctx.createBiquadFilter();
        lp2.type = 'lowpass'; lp2.frequency.value = 500;
        const lv2 = ctx.createGain(); lv2.gain.value = 0.25;
        s2.connect(lp2); lp2.connect(lv2); lv2.connect(g);
        break;
      }
      case 'wind': {
        const s = this.loopNoise(0.6);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass'; lp.frequency.value = 400; lp.Q.value = 3;
        const lv = ctx.createGain(); lv.gain.value = 0.6;
        s.connect(lp); lp.connect(lv); lv.connect(g);
        this.windFilter = lp;
        break;
      }
      case 'crowd': {
        // 서로 다른 대역의 웅성거림 4갈래, 각기 느린 무작위 진폭 변조
        const bands = [320, 520, 800, 1150];
        for (const f of bands) {
          const s = this.loopNoise(this.rnd(0.85, 1.1));
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 4;
          const bp2 = ctx.createBiquadFilter();
          bp2.type = 'bandpass'; bp2.frequency.value = f * 2.3; bp2.Q.value = 6;
          const m = ctx.createGain(); m.gain.value = 0.2;
          const m2 = ctx.createGain(); m2.gain.value = 0.35;
          s.connect(bp); bp.connect(m);
          s.connect(bp2); bp2.connect(m2); m2.connect(m);
          m.connect(g);
          this.crowdMods.push(m);
        }
        break;
      }
      case 'river': {
        const s = this.loopNoise(0.8);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass'; bp.frequency.value = 650; bp.Q.value = 0.6;
        const lv = ctx.createGain(); lv.gain.value = 0.45;
        const lfo = ctx.createOscillator(); lfo.frequency.value = 0.13;
        const lg = ctx.createGain(); lg.gain.value = 180;
        lfo.connect(lg); lg.connect(bp.frequency); lfo.start();
        s.connect(bp); bp.connect(lv); lv.connect(g);
        const s2 = this.loopNoise(1.3);
        const bp2 = ctx.createBiquadFilter();
        bp2.type = 'bandpass'; bp2.frequency.value = 2200; bp2.Q.value = 1.2;
        const lv2 = ctx.createGain(); lv2.gain.value = 0.12;
        s2.connect(bp2); bp2.connect(lv2); lv2.connect(g);
        break;
      }
      case 'night':
      case 'tension':
        // 스케줄링으로 짧은 소리를 g에 흘려보낸다(update 참조)
        break;
    }
  }

  update(dt: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.ambTime += dt;
    const now = ctx.currentTime;
    for (const k in this.beds) {
      const b = this.beds[k];
      const scale = k === 'tension' ? 0.8 : k === 'night' ? 0.5 : 0.55;
      b.gain.gain.setTargetAtTime(b.target * scale, now, 0.6);
    }
    // 바람: 느린 돌풍
    if (this.windFilter) {
      const w = this.ambTarget.wind;
      const gust = 0.5 + 0.5 * Math.sin(this.ambTime * 0.31) * Math.sin(this.ambTime * 0.137 + 1.3);
      this.windFilter.frequency.setTargetAtTime(220 + gust * (300 + w * 700), now, 0.4);
    }
    // 장터 웅성거림: 갈래별 무작위 진폭
    for (const m of this.crowdMods) {
      if (Math.random() < dt * 2.5) m.gain.setTargetAtTime(this.rnd(0.05, 0.4), now, this.rnd(0.15, 0.5));
    }
    // 빗방울 톡톡
    const rain = this.ambTarget.rain;
    if (rain > 0.05 && this.beds.rain && now >= this.nextPatter) {
      this.nextPatter = now + this.rnd(0.02, 0.12) / (0.3 + rain);
      this.ambOneShot(this.beds.rain.gain, (o, t) => {
        const f = this.rnd(1800, 5000);
        const osc = ctx.createOscillator();
        osc.frequency.setValueAtTime(f, t);
        osc.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.03);
        const e = ctx.createGain();
        e.gain.setValueAtTime(this.rnd(0.02, 0.07), t);
        e.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
        osc.connect(e); e.connect(o);
        osc.start(t); osc.stop(t + 0.05);
        return osc;
      });
    }
    // 풀벌레(귀뚜라미): 짧은 펄스 묶음
    const night = this.ambTarget.night;
    if (night > 0.02 && this.beds.night && now >= this.nextCricket) {
      this.nextCricket = now + this.rnd(0.25, 0.9);
      const f = this.rnd(4300, 5200);
      const pulses = 2 + Math.floor(Math.random() * 3);
      const pan = this.rnd(-0.8, 0.8);
      this.ambOneShot(this.beds.night.gain, (o, t) => {
        const osc = ctx.createOscillator();
        osc.frequency.value = f;
        const e = ctx.createGain();
        e.gain.setValueAtTime(0, t);
        for (let i = 0; i < pulses; i++) {
          const pt = t + i * 0.045;
          e.gain.setValueAtTime(0, pt);
          e.gain.linearRampToValueAtTime(0.06, pt + 0.008);
          e.gain.linearRampToValueAtTime(0, pt + 0.03);
        }
        osc.connect(e);
        if (typeof ctx.createStereoPanner === 'function') {
          const p = ctx.createStereoPanner();
          p.pan.value = pan;
          e.connect(p); p.connect(o);
        } else {
          e.connect(o);
        }
        osc.start(t); osc.stop(t + pulses * 0.045 + 0.05);
        return osc;
      });
    }
    // 추격 긴장 북: 심장 박동처럼 쿵-쿵
    const ten = this.ambTarget.tension;
    if (ten > 0.02 && this.beds.tension && now >= this.nextDrum) {
      const period = 0.95 - ten * 0.35;
      this.nextDrum = Math.max(now, this.nextDrum) + period;
      for (const [off, amp] of [[0, 0.6], [0.2, 0.4]] as const) {
        this.ambOneShot(this.beds.tension.gain, (o, t) => {
          const st = t + off;
          const osc = ctx.createOscillator();
          osc.frequency.setValueAtTime(75, st);
          osc.frequency.exponentialRampToValueAtTime(42, st + 0.2);
          const e = ctx.createGain();
          e.gain.setValueAtTime(0.0001, st);
          e.gain.linearRampToValueAtTime(amp, st + 0.005);
          e.gain.exponentialRampToValueAtTime(0.0001, st + 0.3);
          osc.connect(e); e.connect(o);
          osc.start(st); osc.stop(st + 0.35);
          return osc;
        });
      }
    }
  }

  /** 환경음용 짧은 소리: 끝나면 자동 해제 */
  private ambOneShot(out: AudioNode, make: (o: AudioNode, t: number) => AudioScheduledSourceNode): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const src = make(out, ctx.currentTime + 0.01);
    src.onended = () => {
      try { src.disconnect(); } catch { /* 무시 */ }
    };
  }
}
