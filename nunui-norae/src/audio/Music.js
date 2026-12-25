import { clamp, damp, lerp, rng, smooth } from '../engine/math.js';
import { env } from '../world/Env.js';

const SCALE = [0, 3, 5, 7, 10];
const semi = (d) => {
  const o = Math.floor(d / 5);
  return SCALE[d - o * 5] + o * 12;
};
const ratio = (s) => 2 ** (s / 12);

/** 가야금 마디. [박자(초), 음, 세기, 꺾기] */
const PHRASES = [
  [[0, 5, 1], [0.7, 7, 0.7], [1.15, 8, 0.85, 1], [2.5, 7, 0.6], [3.2, 5, 0.9]],
  [[0, 3, 0.9], [0.45, 5, 0.7], [0.9, 7, 1, 1], [2.1, 5, 0.6], [2.6, 3, 0.55], [3.4, 0, 0.9]],
  [[0, 8, 0.8, 1], [1.3, 7, 0.6], [1.8, 5, 0.75], [3.1, 2, 0.8], [3.6, 0, 0.95]],
  [[0, 0, 1], [0.05, 5, 0.6], [1.6, 3, 0.6], [2.1, 5, 0.8, 1]],
  [[0, 10, 0.7, 1], [0.9, 8, 0.6], [1.35, 7, 0.65], [1.8, 5, 0.7], [2.8, 7, 0.85, 1]],
];
/**
 * 〈눈의노래〉. 긴 박과 짧은 박이 번갈아 흔들리는 여덟 마디. [자리, 음, 길이]
 * 한 마디는 세 칸이다. 눈송이처럼 내려앉다가 넷째 마디에서 한 번 솟는다.
 */
const SONG = [
  [0, 5, 2], [2, 4, 1], [3, 3, 2], [5, 2, 1], [6, 3, 3],
  [9, 3, 1], [10, 4, 1], [11, 5, 1], [12, 7, 2], [14, 5, 1],
  [15, 4, 2], [17, 3, 1], [18, 2, 2], [20, 1, 1], [21, 0, 4],
];
/** 가락을 받치는 가야금. 마디마다 [첫 박, 끝 박] */
const UNDER = [[0, 3], [3, 5], [0, 5], [2, 4], [0, 3], [-1, 2], [2, 4], [0, 5]];
/** 퉁소 가락. [박자(초), 음, 길이] */
const AIRS = [
  [[0, 0, 2.6], [2.4, 2, 1.2], [3.4, 3, 2.8], [6.4, 2, 1], [7.2, 0, 3]],
  [[0, 3, 1.8], [1.7, 5, 2.8], [4.6, 3, 1], [5.4, 2, 1], [6.2, 0, 3.2]],
  [[0, 5, 2.2], [2, 3, 0.9], [2.8, 2, 2.4], [5.2, -1, 1], [6, 0, 3.2]],
];
/** 자진모리. 한 장단은 여덟분음표 열둘 */
const BEAT = {
  drum: [1, 0, 0, 0, 0, 0, 0.62, 0, 0, 0, 0, 0.5],
  gung: [1, 0, 0, 0.5, 0, 0.62, 0.86, 0, 0, 0.55, 0, 0.45],
  chae: [0.95, 0, 0.4, 0.72, 0, 0.42, 0.9, 0, 0.4, 0.72, 0.36, 0.5],
};
const BASS = [[0, 0, 0, 4], [0, 0, 5, 3], [0, 0, 7, 5], [0, 3, 0, -1]];

/**
 * 산의 음악. 마을에서는 띄엄띄엄 가야금이 울리고, 비탈을 달리면 북과 장구가 붙는다.
 * 큰 벼랑에서 떨어지는 동안에는 장단이 멎고 바람만 남았다가, 발이 닿는 순간 다시 터진다.
 */
export class Music {
  constructor(sound) {
    this.s = sound;
    const { ctx } = sound;
    const gain = (v, to) => {
      const g = ctx.createGain();
      g.gain.value = v;
      g.connect(to);
      return g;
    };
    this.beat = gain(0, sound.mus);
    this.calm = gain(1, sound.mus);
    this.bed = gain(0, sound.mus);
    const d = ctx.createBufferSource();
    d.buffer = sound.V.drone[0];
    d.loop = true;
    d.connect(this.bed);
    d.start();
    this.r = rng(909);
    this.heat = 0;
    this.next = 0;
    this.step = 0;
    this.bar = 0;
    this.pause = 3;
    this.airT = 1.2;
    this.turn = 0;
    this.duck = 1;
  }

  note(name, base, when, d, vol, o = {}) {
    const { ctx } = this.s;
    const s = ctx.createBufferSource();
    s.buffer = this.s.V[name][0];
    const rate = ratio(semi(d) + (o.up ?? 0)) * base;
    s.playbackRate.setValueAtTime(rate * (o.bend ? 1.06 : 1), when);
    if (o.bend) {
      // 꺾는 소리. 살짝 높게 눌렀다가 흘러내린다
      s.playbackRate.setValueAtTime(rate * 1.06, when + 0.13);
      s.playbackRate.exponentialRampToValueAtTime(rate, when + 0.3);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, when);
    if (o.len) {
      g.gain.setValueAtTime(vol, when + o.len * 0.7);
      g.gain.linearRampToValueAtTime(0.0001, when + o.len);
    }
    s.connect(g);
    g.connect(o.bus ?? this.calm);
    const w = ctx.createGain();
    w.gain.value = o.wet ?? 0.35;
    g.connect(w).connect(this.s.wet);
    s.onended = () => g.disconnect();
    s.start(when);
    if (o.len) s.stop(when + o.len + 0.02);
  }

  hitAt(name, when, vol, rate = 1) {
    const { ctx } = this.s;
    const s = ctx.createBufferSource();
    s.buffer = this.s.V[name][0];
    s.playbackRate.value = rate * (1 + (this.r() - 0.5) * 0.02);
    const g = ctx.createGain();
    g.gain.value = vol * (0.92 + this.r() * 0.16);
    s.connect(g).connect(this.beat);
    s.onended = () => g.disconnect();
    s.start(when);
  }

  /** 온 가락을 한 번 분다. u 는 한 칸의 길이(초) */
  song(when, vol, u, up) {
    for (const [t, d, l] of SONG) this.note('flute', 1, when + t * u, d, vol * (l > 1 ? 1 : 0.84), { len: l * u * 1.05, bus: this.calm, wet: 0.55, up, bend: l > 2 });
    UNDER.forEach(([a, b], i) => {
      this.note('pluck110', 1, when + i * 3 * u, a, vol * 1.5, { wet: 0.4, up });
      this.note('pluck220', 1, when + (i * 3 + 2) * u + 0.02, b, vol * 0.7, { wet: 0.4, up: up - 12 });
    });
    return 25 * u;
  }

  air(when, vol, bus, wet, up = 0) {
    const a = AIRS[Math.floor(this.r() * AIRS.length)];
    let end = 0;
    for (const [t, d, l] of a) {
      this.note('flute', 1, when + t, d, vol, { len: l, bus, wet, up, bend: l > 2 });
      end = Math.max(end, t + l);
    }
    return end;
  }

  frame(dt, game, st) {
    const { ctx, V } = this.s;
    const now = ctx.currentTime;
    const { pl } = game;
    // 여는 이야기는 늘 이 가락으로 시작한다
    if (st.mode === 'film' && this.was !== 'film' && !(this.songT > now)) {
      this.airT = 0.7;
      this.turn = 0;
      this.pause = 4;
    }
    this.was = st.mode;
    const mine = !game.view;
    const run = mine && st.mode === 'play' ? smooth(15, 42, pl.speed) * (pl.slope > 0.12 || !pl.ground || pl.speed > 20 ? 1 : 0.35) : 0;
    this.heat += (run - this.heat) * damp(run > this.heat ? 0.75 : 0.3, dt);
    const h = this.heat;
    // 큰 낙하 동안의 정적
    const fall = mine && !pl.ground && pl.air > 0.75 && pl.above > 13;
    this.duck += ((fall ? 0.1 : 1) - this.duck) * damp(fall ? 7 : 16, dt);
    this.beat.gain.setTargetAtTime(smooth(0.06, 0.3, h) * 1.05 * this.duck, now, 0.04);
    this.calm.gain.setTargetAtTime(1 - smooth(0.12, 0.4, h) * 0.9, now, 0.2);
    this.bed.gain.setTargetAtTime(0.07 * smooth(0.1, 0.5, h) * this.duck + (st.mode === 'film' ? 0.06 : 0), now, 0.3);

    if (h > 0.05) {
      if (this.next < now) {
        this.next = now + 0.05;
        this.step = 0;
        this.singAt = this.bar - 7;
      }
      while (this.next < now + 0.16) {
        const i = this.step;
        const t = this.next;
        const swing = i % 3 === 1 ? 0.012 : 0;
        if (BEAT.drum[i]) this.hitAt('drum', t, BEAT.drum[i] * 0.95);
        if (h > 0.22 && BEAT.gung[i]) this.hitAt('gung', t + swing, BEAT.gung[i] * 0.55);
        if (h > 0.34 && BEAT.chae[i]) this.hitAt('chae', t + swing, BEAT.chae[i] * lerp(0.16, 0.4, h));
        if (h > 0.46 && i % 3 === 0) {
          const d = BASS[this.bar % 4][i / 3];
          this.note('pluck110', 0.5, t, d, 0.62, { bus: this.beat, wet: 0.08, len: 0.5 });
          if (h > 0.62) this.note('pluck110', 1, t + 0.004, d, 0.3, { bus: this.beat, wet: 0.1, len: 0.4 });
        }
        // 신명이 오르면 북 위로 같은 가락이 빠르게 얹힌다. 한 칸이 여덟분음표 둘이다
        if (i === 0 && h > 0.56 && this.bar - (this.singAt ?? -9) >= 8) this.singAt = this.bar;
        const at = (this.bar - (this.singAt ?? -9)) * 6 + i / 2;
        if (at < 24 && i % 2 === 0) for (const [q, d, l] of SONG) if (q === at) this.note('flute', 1, t, d, 0.3 * smooth(0.3, 0.6, h), { len: l * 2 * (60 / lerp(300, 372, h)), bus: this.beat, wet: 0.35 });
        this.next += 60 / lerp(300, 372, h);
        if (++this.step === 12) {
          this.step = 0;
          this.bar++;
        }
      }
    } else this.next = 0;

    // 고요한 때의 가야금
    this.pause -= dt;
    if (this.pause <= 0 && h < 0.16) {
      const p = PHRASES[Math.floor(this.r() * PHRASES.length)];
      const low = this.r() < 0.4;
      const v = st.mode === 'film' ? 0.44 : 0.34;
      for (const [t, d, a, b] of p) this.note(low ? 'pluck110' : 'pluck220', 1, now + 0.06 + t + this.r() * 0.02, d - (low ? 0 : 3), a * v, { bend: b, wet: 0.5 });
      this.pause = p[p.length - 1][0] + (st.mode === 'film' ? 1.6 : 4 + this.r() * 7);
    }
    // 벼랑 끝의 악사가 부는 퉁소
    this.airT -= dt;
    if (this.airT <= 0 && h < 0.2) {
      const e = this.s.ear;
      const d = Math.hypot(e.x - 214, e.y - 1216, e.z + 116.2);
      const near = env.hour > 16.5 && env.hour < 17.05 ? 0 : smooth(74, 6, d);
      const v = Math.max(near * 0.34, ['film', 'still', 'title'].includes(st.mode) ? 0.15 : 0);
      if (v < 0.01) this.airT = 1;
      else if (this.turn++ % 2 === 0) {
        const l = this.song(now + 0.1, v, st.mode === 'film' ? 0.6 : 0.56, -5);
        this.songT = now + l;
        this.airT = l + 2.5 + this.r() * 3;
        this.pause = Math.max(this.pause, l + 0.5);
      } else this.airT = this.air(now + 0.1, v, this.calm, 0.55, -5) + 2.5 + this.r() * 4;
    }
    // 사람이 산을 이기는 소리: 큰 낙하 끝에 발이 닿을 때 북을 크게 친다
    if (mine && pl.sinceLand < 0.03 && pl.lastAir > 0.9 && h > 0.1 && !this.boom) {
      this.boom = true;
      this.duck = 1;
      this.hitAt('drum', now, clamp(pl.lastImpact / 26, 0.5, 1.2), 0.8);
      this.step = 0;
      this.next = now + 60 / 330;
    } else if (pl.sinceLand > 0.2) this.boom = false;
  }
}
