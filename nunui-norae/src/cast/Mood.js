import { damp } from '../engine/math.js';
import { MOODS } from './Figure.js';
import { cast } from './load.js';

/**
 * 낯빛. 블렌더에서 빚은 얼굴 모양(tools/blender/head.py 의 MORPHS)을 섞는 세기다.
 * shut 은 눈을 감은 정도(빼면 크게 뜬다), iris 는 눈동자가 줄어든 정도,
 * chat 은 이를 떠는 세기, puff 는 숨을 몰아쉬는 세기
 */
export const FACES = {
  calm: {},
  warm: { smile: 0.9 },
  glad: { smile: 0.55, grin: 0.75, raise: 0.25, shut: 0.1 },
  laugh: { joy: 1, grin: 1 },
  ease: { smile: 0.5, shut: 0.26 },
  dote: { smile: 0.85, sad: 0.18, shut: 0.38 },
  smug: { smile: 0.8, angry: 0.3, shut: 0.16 },
  proud: { smile: 0.6, raise: 0.4, shut: 0.14 },
  wonder: { raise: 0.85, O: 0.22, shut: -0.06, iris: 0.1 },
  gasp: { raise: 1, O: 0.85, shut: -0.12, iris: 0.42 },
  stern: { angry: 0.55, frown: 0.45 },
  angry: { angry: 1, grit: 0.75 },
  pout: { angry: 0.4, frown: 0.85 },
  focus: { angry: 0.24, shut: 0.16 },
  dash: { angry: 0.62, frown: 0.2, shut: 0.12 },
  strain: { angry: 0.75, grit: 0.85, shut: 0.26 },
  effort: { angry: 0.4, A: 0.12, shut: 0.16, puff: 0.16 },
  wistful: { sad: 0.62, smile: 0.35, shut: 0.16 },
  worry: { sad: 0.8, raise: 0.3, frown: 0.35 },
  sad: { sad: 1, frown: 0.65, shut: 0.14 },
  weary: { sad: 0.45, frown: 0.25, shut: 0.32 },
  pain: { sad: 0.85, grit: 0.7, shut: 0.5 },
  cold: { sad: 0.5, grit: 0.5, shut: 0.34, chat: 1 },
  pant: { sad: 0.5, raise: 0.2, A: 0.25, puff: 0.3 },
  hush: { raise: 0.35, smile: 0.25 },
  blow: { U: 0.5, sad: 0.2, shut: 0.62 },
  shout: { angry: 0.45, A: 0.95 },
  doze: { sad: 0.15, shut: 0.82 },
  pray: { shut: 0.84 },
  mourn: { sad: 0.9, frown: 0.4, shut: 0.72 },
  sleep: { shut: 1, A: 0.08 },
  sink: { smile: 0.2, shut: 0.96 },
};

/** 입으로 짓는 모양. 말할 때는 이것이 입 모양에 자리를 내준다 */
const LIPS = ['A', 'I', 'U', 'E', 'O'];
const MOUTH = [...LIPS, 'smile', 'frown', 'grin', 'grit'];

// ── 말소리를 입 모양으로 ──
/** 가운뎃소리 스물하나. [처음 모양, 세기, …][끝 모양, 세기, …] */
const VOWEL = [
  [['A', 1]], [['E', 0.95]], [['I', 0.5], ['A', 0.3]], [['E', 0.9]], [['A', 0.42, 'O', 0.4]], [['E', 0.85]], [['I', 0.4], ['A', 0.4, 'O', 0.4]], [['E', 0.85]],
  [['O', 1]], [['O', 0.8], ['A', 0.95]], [['O', 0.7], ['E', 0.9]], [['O', 0.6], ['E', 0.75]], [['I', 0.35], ['O', 1]], [['U', 1]], [['U', 0.8], ['A', 0.42, 'O', 0.4]], [['U', 0.8], ['E', 0.8]], [['U', 0.8], ['I', 0.8]], [['I', 0.35], ['U', 1]],
  [['I', 0.6]], [['I', 0.55], ['I', 0.85]], [['I', 1]],
];
VOWEL[2][1] = ['A', 1];
/** 두 입술이 맞닿는 첫소리(ㅁ ㅂ ㅃ ㅍ)와 끝소리 */
const SEAL0 = new Set([6, 7, 8, 17]);
const SEAL1 = new Set([10, 11, 14, 16, 17, 18, 26]);
/** 한 글자를 소리 내는 시간(초) */
const BEAT = 0.136;
const REST = { ' ': 0.035, ',': 0.2, '.': 0.34, '?': 0.36, '!': 0.3, '…': 0.3, '‘': 0, '’': 0, "'": 0, '"': 0 };

/** 대사 한 줄을 [때, 모양, 세기, …] 의 줄로 바꾼다. 끝에는 다문 입이 온다 */
export function lips(text, gain = 1) {
  const keys = [];
  let t = 0.06;
  let n = 0;
  for (const ch of text) {
    const c = ch.charCodeAt(0) - 0xac00;
    if (c < 0 || c > 11171) {
      const r = REST[ch] ?? 0.08;
      if (r > 0.1) keys.push([t, null]);
      if (ch === ' ') n = 0;
      t += r;
      continue;
    }
    const first = Math.floor(c / 588);
    const last = c % 28;
    const v = VOWEL[Math.floor((c % 588) / 28)];
    // 낱말의 첫 글자를 가장 또렷하게 낸다
    const g = gain * (n === 0 ? 1 : 0.72 + ((c * 7 + n * 5) % 10) * 0.022);
    let u = t;
    if (SEAL0.has(first)) {
      keys.push([u, null]);
      u += 0.045;
    }
    keys.push([u, v[0], g]);
    if (v[1]) keys.push([u + 0.05, v[1], g]);
    t += BEAT;
    if (SEAL1.has(last)) keys.push([t - 0.042, null]);
    else if (last) keys.push([t - 0.04, v[v.length - 1], g * 0.55]);
    n++;
  }
  keys.push([t, null]);
  return keys;
}

let AT = null;
const mixes = {};
/** 이름으로 적은 모양을 번호로 바꿔 둔다 */
const mixOf = (name) => {
  AT ??= Object.fromEntries(cast.mo.names.map((k, i) => [k, i]));
  return (mixes[name] ??= Object.entries(FACES[name] ?? FACES.calm).filter(([k]) => k in AT).map(([k, v]) => [AT[k], v, MOUTH.includes(k), LIPS.includes(k)]));
};

/**
 * 한 사람의 얼굴. 낯빛은 천천히, 입술은 빠르게 옮겨 간다.
 * 가장 센 모양 몇 개만 골라 화면에 넘긴다.
 */
export class Mood {
  constructor(look, seed = 0) {
    this.look = look;
    const n = cast.mo.names.length;
    this.w = new Float32Array(n);
    this.to = new Float32Array(n);
    this.lip = new Float32Array(n);
    this.seed = seed * 1.73;
    this.shut = 0;
    this.iris = 0;
    this.say = 0;
    this.keys = null;
    this.t = 0;
    this.at = 0;
    this.time = seed;
    /** 말소리의 크기. 아이는 크게, 노인은 작게 움직인다 */
    this.gain = 0.86;
    this.live = true;
  }

  /** 대사 한 줄을 소리 내기 시작한다. null 이면 입을 다문다 */
  speak(text) {
    this.keys = text ? lips(text, this.gain) : null;
    this.t = 0;
    this.at = -1;
  }

  get talking() {
    return !!this.keys;
  }

  /** ^^ 하고 웃는 동안에는 따로 눈을 깜빡이지 않는다 */
  get blink() {
    return Math.max(0, 1 - this.w[AT.joy] * 1.5);
  }

  /** 멀어서 얼굴이 보이지 않을 때 */
  off() {
    if (!this.live) return;
    this.live = false;
    this.w.fill(0);
    this.lip.fill(0);
    this.look.uMo.value[0].set(0, 0);
    this.look.uIrisK.value = 0;
  }

  update(dt, name) {
    const { w, to, lip, look } = this;
    const mix = mixOf(name);
    const f = FACES[name] ?? FACES.calm;
    this.time += dt;
    const t = this.time;
    // 멀리 있다가 막 보이기 시작했으면 곧장 그 낯빛이 된다
    const now = !this.live;
    this.live = true;

    let key = null;
    if (this.keys) {
      this.t += dt;
      while (this.at + 1 < this.keys.length && this.keys[this.at + 1][0] <= this.t) this.at++;
      key = this.keys[Math.max(0, this.at)];
      if (this.at >= this.keys.length - 1) this.keys = null;
    }
    this.say += ((this.keys ? 1 : 0) - this.say) * damp(this.keys ? 16 : 7, dt);

    to.fill(0);
    for (const [i, v, mouth, open] of mix) to[i] = v * (mouth ? 1 - this.say * (open || i === AT.grin || i === AT.grit ? 1 : 0.5) : 1);
    if (f.puff) to[AT.A] += (0.5 + 0.5 * Math.sin(t * 7.4)) * f.puff * (1 - this.say);
    // 가만히 있어도 눈썹과 입가는 아주 조금씩 움직인다
    to[AT.raise] += Math.max(0, Math.sin(t * 0.61 + this.seed)) ** 6 * 0.3;
    to[AT.smile] += Math.max(0, Math.sin(t * 0.37 + this.seed * 2.1)) ** 4 * 0.14;
    // 말할 때는 힘을 준 글자마다 눈썹이 따라 들린다
    if (this.keys) to[AT.raise] += Math.max(0, Math.sin(this.t * 2.9 + this.seed)) ** 3 * 0.34;

    const slow = now ? 1 : damp(8.5, dt);
    for (let i = 0; i < w.length; i++) w[i] += (to[i] - w[i]) * slow;

    // 입술은 다음 소리로 미끄러지듯 옮겨 간다
    const quick = now ? 1 : damp(27, dt);
    const s = key?.[1];
    for (const k of LIPS) {
      const i = AT[k];
      const v = s ? (s[0] === k ? s[1] : s[2] === k ? s[3] : 0) * key[2] : 0;
      lip[i] += (v - lip[i]) * quick;
      if (lip[i] < 0.004 && !v) lip[i] = 0;
    }

    this.shut += ((f.shut ?? 0) - this.shut) * (now ? 1 : damp(name === 'gasp' ? 26 : 9, dt));
    this.iris += ((f.iris ?? 0) - this.iris) * (now ? 1 : damp(name === 'gasp' ? 22 : 6, dt));
    look.uIrisK.value = this.iris;

    // 센 것부터 추린다
    const out = look.uMo.value;
    const shake = f.chat ? 1 + 0.4 * Math.sin(t * 41) : 1;
    let n = 0;
    for (let i = 0; i < w.length; i++) {
      const v = w[i] * (i === AT.grit ? shake : 1) + lip[i];
      if (Math.abs(v) < 0.012) continue;
      let j = Math.min(n, MOODS - 1);
      if (n < MOODS) n++;
      else if (Math.abs(out[j].y) >= Math.abs(v)) continue;
      while (j > 0 && Math.abs(out[j - 1].y) < Math.abs(v)) {
        out[j].copy(out[j - 1]);
        j--;
      }
      out[j].set(i, v);
    }
    for (let j = n; j < MOODS; j++) out[j].set(0, 0);
    return this.shut;
  }
}
