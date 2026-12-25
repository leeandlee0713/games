import * as THREE from 'three';
import { J } from '../cast/Human.js';
import { HOLD, person } from '../cast/Person.js';
import { TAU, clamp, damp, lerp, rng, smooth } from '../engine/math.js';
import { env } from '../world/Env.js';
import { land } from '../world/Land.js';
import { ALLIANCE, CULT, muster } from './cast.js';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** 점호가 열리는 때 */
export const ROLL = [16.55, 17.0];

/** 다가온 전령을 맞는 낯빛. 첫 대사의 낯빛에 맞춘다 */
const GREET = { warm: 'warm', glad: 'glad', laugh: 'glad', ease: 'warm', proud: 'warm', smug: 'smug', wonder: 'wonder', hush: 'warm', calm: 'calm', stern: 'stern', angry: 'stern', pout: 'calm', wistful: 'ease', weary: 'ease', worry: 'worry', sad: 'sad', pain: 'pain', pant: 'glad', cold: 'cold' };
/** 불가나 지붕 아래에서 하는 일. 추위에 떨지 않는다 */
const WARM = new Set(['stir', 'serve', 'sitWarm', 'tend', 'hammer', 'chop']);

/** 하는 일과 때에 따라 얼굴에 드러나는 마음 */
function faceOf(s, act, talk, near, state) {
  const { d, t, i } = s;
  // a 초마다 b 초 동안
  const beat = (a, b) => (t + i * 3.7) % a < b;
  if (s.jolt > 0.06) return 'gasp';
  if (talk) return d.feel[s.line] ?? 'calm';
  if (s.after > 0) return d.kid ? 'laugh' : s.ally ? 'angry' : d.old ? 'pout' : ['smug', 'worry', 'glad'][i % 3];
  if (act === 'lie') return beat(13, 3.2) ? 'pain' : 'sleep';
  if (act === 'pray') return d.rest ?? 'pray';
  if (act === 'flute') return 'blow';
  if (act === 'cradle') return beat(19, 4) ? 'worry' : 'dote';
  if (act === 'train') return s.yell ? 'shout' : 'focus';
  if (act === 'chop' || act === 'hammer') return s.fast ? 'strain' : 'focus';
  if (act === 'muster') return s.ally ? 'stern' : d.kid ? 'worry' : d.old ? 'weary' : ['stern', 'weary', 'worry'][i % 3];
  if (act === 'walk') {
    if (d.loop && state === 'day') return d.lag > 2 ? 'pant' : beat(5, 2.6) ? 'laugh' : 'glad';
    if (d.carry || d.prop === 'wood' || d.prop === 'basket') return 'effort';
    if (s.ally) return beat(17, 2.4) ? 'cold' : 'stern';
  }
  // 산문 보초 둘은 자시에 존다
  if (act === 'guard') return d.role === '산문 보초' && (env.hour > 22.9 || env.hour < 1.1) ? 'doze' : beat(23, 2.6) ? 'cold' : d.rest ?? 'stern';
  if (near < 3.6) return GREET[d.feel[0]] ?? 'calm';
  if (!WARM.has(act) && !d.hall && beat(17, 2.6)) return 'cold';
  if (d.rest) return d.rest;
  if (act === 'serve') return 'warm';
  if (act === 'sitWarm' || act === 'hang' || (act === 'sit' && d.old)) return 'ease';
  if (act === 'teach') return 'stern';
  if (act === 'mend' || act === 'read' || act === 'write' || act === 'tend' || act === 'stir') return 'focus';
  if (d.kid) return beat(9, 4) ? 'wonder' : 'calm';
  return i % 3 ? 'calm' : 'weary';
}

const ACT = {
  stand(s, t) {
    const { a, d } = s;
    const b = Math.sin(t * 1.3);
    s.legs(0.03, 0.05, -0.04, 0.07, 0.07);
    s.bend(0.02 + b * 0.012 + s.stoop);
    a.set(J.hip, 0, b * 0.02, Math.sin(t * 0.43) * 0.025);
    // 두 손을 배 앞에 모은다
    if (d.pose === 1) a.set(J.armL, -0.2, 0, -0.16).set(J.armR, -0.24, 0, 0.16).set(J.elbL, -1.12 + b * 0.015, 0.68).set(J.elbR, -1.22 + b * 0.015, -0.72).set(J.handL, 0, 0, 0.36).set(J.handR, 0, 0, -0.4);
    else if (d.pose === 2) {
      a.set(J.armL, -0.05, 0, -0.14).set(J.elbL, -0.2);
      s.cane(-0.42, -0.62);
    } else if (d.pose === 3) {
      a.set(J.armL, 0.06 + b * 0.02, 0, -0.2).set(J.elbL, -0.34, 0.3);
      s.grab = HOLD.hilt;
    } else if (!s.load()) a.both(J.armL, J.armR, 0.05 + b * 0.02, 0, 0.17).both(J.elbL, J.elbR, -0.26, -0.3, 0);
  },
  queue(s, t) {
    const { a } = s;
    const b = Math.sin(t * 0.8);
    const w = Math.max(0, Math.sin(t * 0.31)) ** 8;
    s.legs(-0.05 * b, 0.06, 0.05 * b, 0.06, 0.05);
    s.bend(0.07 + s.stoop);
    a.set(J.armL, -0.3, 0, -0.1).set(J.elbL, -1.27, 0.3).set(J.armR, -0.24, 0, 0.1).set(J.elbR, -1.2 - w * 0.4, -0.7);
    a.set(J.hip, 0, b * 0.05, b * 0.02);
  },
  serve(s, t) {
    const { a } = s;
    const w = smooth(0.2, 0.9, Math.sin(t * 0.7));
    s.legs(-0.1, 0.1, 0.06, 0.06, 0.06);
    s.bend(0.1 + w * 0.12);
    a.set(J.armL, -0.4 - w * 0.4, 0, -0.06).set(J.elbL, -1.12 + w * 0.4, 0.2).set(J.armR, -0.3 - w * 0.36, 0, 0.1).set(J.elbR, -1.1 + w * 0.3, -0.4);
  },
  stir(s, t) {
    const { a } = s;
    const p = t * 2.1;
    s.legs(-0.18, 0.14, 0.14, 0.08, 0.08);
    s.bend(0.26 + Math.sin(p) * 0.05);
    a.set(J.armR, -1.0 + Math.sin(p) * 0.16, 0, 0.02 + Math.cos(p) * 0.2).set(J.elbR, -0.62 + Math.sin(p) * 0.2).set(J.armL, -0.7, 0, -0.1).set(J.elbL, -1.0, 0.5);
    s.plumb(0.16);
    s.both(0.26);
  },
  sit(s, t) {
    const { a, d } = s;
    s.seat(0.5);
    s.legs(-1.42, 1.5, -1.34, 1.36, 0.1);
    s.bend(0.16 + s.stoop * 0.7 + Math.sin(t * 1.1) * 0.012);
    a.both(J.armL, J.armR, -0.42, 0, 0.12).both(J.elbL, J.elbR, -0.86 - s.lap, -0.5, 0);
    if (d.prop === 'cane' || d.prop === 'crutch') s.cane(-0.7, -0.5);
  },
  sitWarm(s, t) {
    const { a } = s;
    ACT.sit(s, t);
    const rub = Math.sin(t * 7) * smooth(0.3, 0.7, Math.sin(t * 0.5));
    // 앞드림을 늘어뜨린 감시관은 두 손을 무릎이 아니라 가슴 앞에서 비빈다
    if (s.ally) a.set(J.armL, -0.6 + rub * 0.06, 0, -0.02).set(J.elbL, -1.4, 0.66).set(J.armR, -0.6 - rub * 0.06, 0, 0.02).set(J.elbR, -1.4, -0.66);
    else a.set(J.armL, -0.82 + rub * 0.06, 0, -0.02).set(J.elbL, -0.6, 0.34).set(J.armR, -0.82 - rub * 0.06, 0, 0.02).set(J.elbR, -0.6, -0.34);
    s.bend(0.26 + s.stoop * 0.6);
  },
  cradle(s, t) {
    const { a } = s;
    ACT.sit(s, t);
    a.both(J.armL, J.armR, -0.42, 0, 0.16).both(J.elbL, J.elbR, -1.35, -0.9, 0);
    a.set(J.hip, Math.sin(t * 1.6) * 0.05, 0, Math.sin(t * 0.8) * 0.03);
    a.set(J.head, 0.3, 0.12);
  },
  squat(s, t) {
    const { a } = s;
    s.legs(-1.85, 2.3, -1.7, 2.24, 0.16);
    s.bend(0.42 + Math.sin(t) * 0.014);
    const w = Math.sin(t * 2.3) * smooth(-0.2, 0.5, Math.sin(t * 0.4));
    // 긴 옷은 무릎 사이로 자락이 팽팽하다. 팔을 무릎 위에 포개 얹는다
    if (s.lap) a.set(J.armL, -1.36, 0, -0.12).set(J.elbL, -0.9 - w * 0.05, 1.1).set(J.armR, -1.42, 0, 0.12).set(J.elbR, -0.86 + w * 0.08, -1.1);
    else a.set(J.armL, -0.72, 0, -0.06).set(J.elbL, -0.66, 0.4).set(J.armR, -0.8 + w * 0.12, 0, 0.06).set(J.elbR, -0.6 + w * 0.2, -0.4);
  },
  mend(s, t) {
    const { a } = s;
    ACT.sit(s, t);
    const w = Math.sin(t * 3.1);
    a.set(J.armL, -0.4, 0, -0.08).set(J.elbL, -1.32, 0.5).set(J.armR, -0.46 + w * 0.05, 0, 0.12 + Math.max(0, w) * 0.16).set(J.elbR, -1.36 + Math.max(0, w) * 0.24, -0.62);
    a.set(J.head, 0.42);
  },
  read(s, t) {
    const { a } = s;
    ACT.sit(s, t);
    a.set(J.armL, -0.38, 0, -0.06).set(J.elbL, -1.24, 0.4).set(J.armR, -0.42, 0, 0.1).set(J.elbR, -1.32 + Math.sin(t * 9) * 0.03, -0.66 + Math.sin(t * 2.3) * 0.08);
    a.set(J.prop, 1.1).set(J.head, 0.4);
  },
  write(s, t) {
    const { a } = s;
    s.legs(-0.05, 0.05, 0.05, 0.05, 0.05);
    s.bend(0.3);
    a.set(J.armL, -0.46, 0, -0.16).set(J.elbL, -0.9, 0.3).set(J.armR, -0.6, 0, 0.04).set(J.elbR, -0.82 + Math.sin(t * 8) * 0.03, -0.3 + Math.sin(t * 1.9) * 0.14);
    a.set(J.prop, 1.5).set(J.head, 0.3);
  },
  chop(s, t) {
    const { a } = s;
    const u = (t * 0.42) % 1;
    const up = smooth(0.04, 0.46, u) * (1 - smooth(0.54, 0.62, u));
    s.legs(-0.22, 0.24, 0.16, 0.2, 0.14);
    s.bend(lerp(0.5, -0.12, up));
    a.both(J.armL, J.armR, lerp(-0.6, -2.7, up), 0, -0.12).both(J.elbL, J.elbR, lerp(-0.6, -0.85, up), -0.3, 0);
    a.set(J.prop, lerp(2.46, 1.7, up));
    s.both(-0.088);
    s.fast = u > 0.5 && u < 0.7;
    if (u > 0.61 && s.lastU <= 0.61) s.cue = 'chop';
    s.lastU = u;
  },
  hammer(s, t) {
    const { a } = s;
    const u = (t * 1.15) % 1;
    const up = smooth(0.1, 0.5, u) * (1 - smooth(0.62, 0.74, u));
    s.legs(-0.16, 0.2, 0.12, 0.16, 0.12);
    s.bend(lerp(0.36, 0.2, up));
    a.set(J.armL, -0.6, 0, -0.1).set(J.elbL, -0.72, 0.2).set(J.armR, lerp(-0.5, -1.2, up), 0, 0.1).set(J.elbR, lerp(-0.62, -1.75, up));
    a.set(J.prop, 1.75);
    s.fast = u > 0.55 && u < 0.85;
    if (u > 0.73 && s.lastU <= 0.73) s.cue = 'clang';
    s.lastU = u;
  },
  sweep(s, t) {
    const { a } = s;
    const w = Math.sin(t * 2.4);
    s.legs(-0.14, 0.14, 0.12, 0.1, 0.08);
    s.bend(0.3 + s.stoop * 0.5);
    a.set(J.trunk, 0.3, w * 0.34).set(J.armR, -0.66, 0, 0.05).set(J.elbR, -0.62, -0.2).set(J.armL, -0.86, 0, 0.12).set(J.elbL, -0.9, 0.5);
    s.plumb(-0.36);
    s.both(0.3);
    if (w > 0.9 && !s.did) s.cue = 'sweep';
    s.did = w > 0.9;
  },
  hang(s, t) {
    const { a } = s;
    const w = Math.sin(t * 1.4);
    s.legs(0, 0.03, 0, 0.03, 0.06);
    s.bend(-0.04);
    a.both(J.armL, J.armR, -2.35 + w * 0.2, 0, 0.12).both(J.elbL, J.elbR, -0.5 - w * 0.25, -0.2, 0);
    a.set(J.head, -0.3);
  },
  tend(s, t) {
    const { a } = s;
    const w = Math.sin(t * 1.1);
    s.legs(-0.1, 0.1, 0.08, 0.08, 0.07);
    s.bend(0.18);
    a.set(J.armR, -0.95 + w * 0.12, 0, 0).set(J.elbR, -0.45).set(J.armL, 0.1, 0, -0.14).set(J.elbL, -0.2);
    a.set(J.prop, 2.1);
  },
  teach(s, t) {
    const { a } = s;
    const u = (t * 0.5) % 1;
    s.legs(0, 0.03, 0, 0.03, 0.09);
    s.bend(0.02);
    a.set(J.armR, -0.3 - 1.0 * smooth(0.0, 0.1, u) * (1 - smooth(0.3, 0.6, u)), 0, 0.2).set(J.elbR, -0.5);
  },
  train(s, t) {
    const { a } = s;
    // 구령에 맞춰 함께 내리친다. 한둘은 늘 늦는다
    const u = ((env.uniforms.uTime.value * 0.5 - (s.i % 3) * 0.05) % 1 + 1) % 1;
    const up = smooth(0.12, 0.4, u) * (1 - smooth(0.55, 0.66, u));
    s.legs(-0.3, 0.3, 0.22, 0.2, 0.1);
    s.bend(lerp(0.16, -0.06, up));
    a.both(J.armL, J.armR, lerp(-1.1, -2.75, up), 0, -0.2).both(J.elbL, J.elbR, lerp(-0.2, -0.7, up), -0.4, 0);
    a.set(J.prop, lerp(2.7, 1.9, up));
    s.both(-0.13);
    s.fast = true;
    s.yell = u > 0.5 && u < 0.8;
    if (u > 0.64 && s.lastU <= 0.64 && s.i % 3 === 1) s.cue = 'shout';
    s.lastU = u;
  },
  pray(s, t) {
    const { a } = s;
    const u = (t * 0.11) % 1;
    const bow = smooth(0.3, 0.45, u) * (1 - smooth(0.62, 0.8, u));
    // 발등을 땅에 대고 발뒤꿈치에 앉는다. 모은 두 손은 절할 때 무릎 너머로 뻗는다
    s.legs(-1.24, 2.78, -1.24, 2.78, 0.08);
    a.both(J.footL, J.footR, 1.25, 0, 0);
    s.bend(0.12 + bow * 0.86 + s.stoop * 0.5);
    a.both(J.armL, J.armR, -0.55 - bow * 0.72, 0, 0.02).both(J.elbL, J.elbR, -1.62, -0.5, 0);
    a.set(J.head, 0.22 + bow * 0.16);
  },
  lie(s, t) {
    const { a } = s;
    a.wantPlant = 0;
    s.legs(-0.04, 0.05, -0.1, 0.18, 0.08);
    s.bend(Math.sin(t * 1.2) * 0.012);
    a.both(J.armL, J.armR, -0.06, 0, 0.2).both(J.elbL, J.elbR, -0.5, -0.8, 0);
  },
  flute(s, t) {
    const { a } = s;
    ACT.sit(s, t);
    const b = Math.sin(t * 0.9);
    a.both(J.armL, J.armR, -0.9, 0, 0.16).both(J.elbL, J.elbR, -1.5, -0.6, 0);
    a.hands(0.84 + Math.sin(t * 5.3) * 0.08, 0.84 + Math.sin(t * 4.1) * 0.08);
    a.set(J.prop, Math.PI / 2).set(J.head, 0.16 + b * 0.04, 0, 0.05);
    s.grab = HOLD.flute;
    a.set(J.hip, b * 0.03, 0, Math.sin(t * 0.47) * 0.04);
  },
  guard(s, t) {
    const { a } = s;
    const b = Math.sin(t * 1.2);
    s.legs(0, 0.03, 0, 0.03, 0.08);
    s.bend(0.02 + b * 0.01);
    a.set(J.armR, -0.3, 0, 0.2).set(J.elbR, -1.2).set(J.armL, 0.02, 0, -0.14).set(J.elbL, -0.2);
    s.plumb(0);
    a.set(J.hip, 0, Math.sin(t * 0.21) * 0.12);
  },
  walk(s) {
    const { a, d } = s;
    const S = Math.sin(s.phase);
    const k = clamp(s.speed / 3.4, 0.25, 1);
    const A = s.wide;
    a.gait(s.phase, A, { fwd: 0.04 + k * 0.05, kick: s.long ? 0.85 : 1.45 + k * 0.3, roll: s.long ? 0.3 : 0.45, flex: 0.07 + k * 0.12, spread: d.prop === 'wood' ? 0.07 : 0.035 });
    a.wantHop = Math.abs(S) ** 1.5 * 0.05 * Math.max(0, k - 0.45);
    a.set(J.hip, 0, 0, Math.cos(s.phase) * 0.035);
    s.bend((d.prop === 'wood' ? 0.42 : 0.05 + k * 0.12) + s.stoop);
    if (!s.load()) {
      const e = lerp(-0.3, -1.15, k);
      a.set(J.armL, d.lamp ? -0.5 : -S * A * 0.8 + 0.05, 0, -0.13).set(J.armR, S * A * 0.8 + 0.05, 0, 0.13).set(J.elbL, e + S * 0.12, 0.25).set(J.elbR, e - S * 0.12, -0.25);
    }
    if (d.prop === 'spear') {
      a.set(J.armR, -0.3, 0, 0.2).set(J.elbR, -1.2);
      s.plumb(0.1);
    } else if (d.prop === 'cane' || d.prop === 'crutch') s.cane(-0.5 + S * 0.3, -0.5);
    else a.set(J.prop, 0.9);
  },
  muster(s, t) {
    const { a } = s;
    s.legs(0.02, 0.05, -0.02, 0.05, 0.05);
    s.bend(0.05 + s.stoop + Math.sin(t * 1.1) * 0.01);
    a.both(J.armL, J.armR, 0.03, 0, 0.14).both(J.elbL, J.elbR, -0.12, 0, 0);
    a.set(J.prop, 0.2).set(J.head, 0.2);
  },
  startle(s) {
    const { a } = s;
    s.legs(-0.5, 0.4, 0.2, 0.5, 0.12);
    a.hands(0, 0, 0.9);
    s.bend(-0.26);
    a.both(J.armL, J.armR, -1.5, 0, 0.5).both(J.elbL, J.elbR, -1.5, 0.2, 0);
    a.set(J.head, -0.2);
    s.fast = true;
  },
};

class Soul {
  constructor(d, i, ally) {
    this.d = d;
    this.i = i;
    this.ally = ally;
    this.a = person(d, i);
    this.fig = this.a.fig;
    this.r = rng(900 + i * 17);
    this.t = this.r() * 60;
    this.clock = (i % 7) / 80;
    this.stoop = d.old ? 0.2 : 0;
    /** 긴 자락이 덮인 무릎에는 손을 조금 높이 얹는다 */
    this.lap = this.a.rec.parts.some((p) => /\.(dress|coat|guard)/.test(p)) ? 0.14 : 0;
    /** 발목까지 오는 옷을 입으면 종종걸음을 친다 */
    this.long = this.a.rec.parts.some((p) => /\.(dress|coat)/.test(p));
    this.p = new THREE.Vector3();
    this.yaw = 0;
    this.phase = this.r() * 6;
    this.speed = 0;
    this.far = 999;
    /** 놀란 시간, 놀란 뒤에 숨을 돌리는 시간, 지금 하는 대사 */
    this.jolt = 0;
    this.after = 0;
    this.line = 0;
    this.rest = 0;
    this.leg = 0;
    this.lastU = 0;
    this.gaze = 0;
    this.wide = 0.5;
    this.grab = null;
    this.held = null;
    this.hold = 0;
    /** 길이 막혀 돌아가는 쪽(±1), 그 방향, 그쪽으로 걸을 남은 시간 */
    this.side = 0;
    this.way = 0;
    this.detour = 0;
    this.stuck = 0;
    this.vel = new THREE.Vector3();
    this.last = new THREE.Vector3();
    const kit = [d.prop ?? ''].flat().join(' ');
    /** 아무 일이 없을 때 두 손을 쥔 정도 */
    this.fist = /bowl|sewing|shoe|book|lantern/.test(kit) ? [0.62, 0.4] : /sword/.test(kit) ? [0.32, 0.95] : this.a.prop ? [0.34, 1] : [0.34, 0.34];
    // 자루나 몸에 지닌 것으로 손을 뻗는다. 숫자면 오른손에 쥔 자루를 왼손도 쥔다
    const at = [0, 0, 0], ax = [0, 0, 0];
    this.a.pull = (h) => {
      const g = this.held;
      if (g == null || this.hold < 0.004) return;
      const { p, R } = h.b;
      const i = h.i[g.on ?? 'prop'], o = i * 3;
      for (const j of g.two ? [0, 1] : [g.on ? 1 : 0]) {
        const m = j ? 1 : -1;
        for (let k = 0; k < 3; k++) {
          const r = o + k * 3;
          ax[k] = g.on ? R[r] * g.d[0] * m + R[r + 1] * g.d[1] + R[r + 2] * g.d[2] : R[r + 1];
          at[k] = p[i + k] + (g.on ? R[r] * g.p[0] * m + R[r + 1] * g.p[1] + R[r + 2] * g.p[2] + (j ? 0 : (g.up ?? 0) * ax[k]) : ax[k] * g);
        }
        h.reach(j, at, ax, g.bend, g.calm, this.hold);
        if (j && g.up) h.b.world(h.i.prop / 3);
      }
    };
  }

  /** 물지게는 장대를, 등짐은 멜빵을 쥔다. 진 것이 없으면 false */
  load() {
    const { a, d } = this;
    if (d.carry) {
      a.both(J.armL, J.armR, -0.5, 0, 0.7).both(J.elbL, J.elbR, -1.9, 0.2, 0);
      a.hands(0.86);
      this.grab = HOLD.yoke;
    } else if (d.prop === 'wood' || d.prop === 'basket') {
      a.both(J.armL, J.armR, 0.1, 0, 0.16).both(J.elbL, J.elbR, -2.0, -0.4, 0);
      a.hands(0.94);
      this.grab = HOLD.strap;
    } else return false;
    return true;
  }

  legs(a, ka, b, kb, spread = 0.05) {
    const v = this.a;
    v.set(J.legL, a, 0, -spread).set(J.kneL, ka).set(J.footL, -clamp(a + ka, -0.7, 0.7));
    v.set(J.legR, b, 0, spread).set(J.kneR, kb).set(J.footR, -clamp(b + kb, -0.7, 0.7));
  }

  bend(x) {
    this.a.set(J.trunk, x);
    this.lean = x;
  }

  /** 엉덩이를 땅에서 h 높이에 올려놓는다 */
  seat(h) {
    const { a } = this;
    a.wantPlant = 0;
    a.wantLift = (h / a.size - a.b.bp[1]) / a.k;
  }

  /** 왼손도 자루를 쥔다. d 는 오른손에서 자루를 따라 떨어진 거리 */
  both(d) {
    this.grab = d;
    this.a.hands(1, 1);
  }

  /** 손에 쥔 긴 물건을 곧게 세운다 */
  plumb(tilt) {
    const w = this.a.want;
    this.a.set(J.prop, -(this.lean + w[J.armR * 3] + w[J.elbR * 3]) + tilt);
  }

  cane(arm, elb) {
    this.a.set(J.armR, arm, 0, 0.14).set(J.elbR, elb);
    this.plumb(0);
  }
}

/** 마을 사람과 감시관. 가까울수록 자주 움직이고, 멀면 그리지 않는다 */
export class People {
  /** 한 사람씩 만들어 불러오는 화면이 멎지 않게 한다 */
  static async born(breathe) {
    const list = [];
    for (const [i, d] of [...CULT, ...ALLIANCE].entries()) {
      list.push(new Soul(d, i, i >= CULT.length));
      if (i % 4 === 3) await breathe();
    }
    return list;
  }

  constructor(list, stage, village, solids) {
    this.village = village;
    this.solids = solids;
    this.shadows = new THREE.Group();
    this.list = list;
    this.none = { x: 0, z: 0 };
    this.probe = new THREE.Vector3();
    this.state = 'day';
    this.cues = [];
    for (const s of this.list) {
      this.home(s);
      stage.add(s.fig);
      this.shadows.add(s.fig.shadow);
      if (s.d.lamp) village.fires.push((s.lamp = { x: 0, y: -999, z: 0, r: 8, c: [2.4, 1.25, 0.45], flame: 0 }));
    }
    this.settle();
  }

  floor(x, z, y) {
    return this.solids.top(x, z, y, land.height(x, z));
  }

  /** 하루 일을 하는 자리 */
  home(s) {
    const { d } = s;
    const v = this.village;
    let at = d.at;
    if (d.forge) {
      at = [v.anvil.x + (v.anvil.x - 196) * 0.055, v.anvil.z + (v.anvil.z + 208) * 0.055];
      d.to = [v.anvil.x, v.anvil.z];
    }
    if (d.path) at = d.path[0];
    if (d.loop) at = d.loop[0];
    const g = d.hall ? v.hallY : d.deck ? v.rollY : d.tower ? v.towerY : null;
    s.at = new THREE.Vector3(at[0], g ?? land.height(at[0], at[1]), at[1]);
    if (d.up) s.at.y += d.up - 0.43;
    s.face = d.to ? Math.atan2(d.to[0] - at[0], d.to[1] - at[1]) : 0;
    s.fixed = g != null;
  }

  /** 시각에 맞는 자리로 곧장 옮긴다. 시간을 건너뛴 뒤에 부른다 */
  settle() {
    this.state = this.phaseOf();
    let k = 0;
    for (const s of this.list) {
      const m = !s.ally ? k++ : -1;
      s.slot = m >= 0 ? muster(m) : null;
      s.p.copy(s.at);
      s.yaw = s.face;
      s.mode = 'do';
      s.gone = false;
      if (s.d.path) {
        s.leg = 1;
        s.mode = 'path';
        s.rest = (s.d.lag ?? 0) + 0.2;
      }
      if (s.d.loop) s.mode = 'loop';
      if (this.state === 'roll' && s.slot && s.d.act !== 'lie') {
        s.p.set(s.slot[0], this.floor(s.slot[0], s.slot[1], 1e4), s.slot[1]);
        s.yaw = Math.PI / 2;
        s.mode = 'muster';
      }
      if (this.state === 'night' && this.sleeps(s)) s.gone = true;
      s.a.ease(1);
    }
  }

  sleeps(s) {
    return !s.ally && !['sitWarm', 'tend', 'lie', 'flute'].includes(s.d.act);
  }

  phaseOf() {
    const h = env.hour;
    if (h > ROLL[0] && h < ROLL[1]) return 'roll';
    return h > 20.2 || h < 5.6 ? 'night' : 'day';
  }

  /** a 쪽으로 몇 걸음 앞까지 트여 있는가 */
  open(s, a) {
    const { probe, none } = this;
    for (const d of [0.5, 1.1, 1.7]) {
      const x = s.p.x + Math.sin(a) * d;
      const z = s.p.z + Math.cos(a) * d;
      none.x = none.z = 0;
      this.solids.push(probe.set(x, s.p.y, z), none);
      if (Math.abs(probe.x - x) + Math.abs(probe.z - z) > 0.02) return false;
    }
    return true;
  }

  /** 막힌 곳을 끼고 돌아갈 방향을 고른다. 한번 고른 쪽을 지킨다 */
  skirt(s, a) {
    const k = s.side || (s.i % 2 ? 1 : -1);
    s.detour = 0.45;
    s.stuck = 0;
    for (let i = 1; i <= 5; i++) for (const w of s.side ? [k] : [k, -k]) {
      if (!this.open(s, a + w * i * 0.52)) continue;
      s.side = w;
      s.way = a + w * i * 0.52;
      return;
    }
    s.side = -k;
    s.way = a - k * 1.57;
  }

  /** 목적지로 걷는다. 닿으면 true */
  go(s, x, z, v, dt) {
    const dx = x - s.p.x;
    const dz = z - s.p.z;
    const l = Math.hypot(dx, dz);
    if (l < 0.25) {
      s.speed = 0;
      return true;
    }
    s.speed = v;
    let a = Math.atan2(dx, dz);
    if (s.side && (s.detour -= dt) <= 0) {
      if (this.open(s, a)) s.side = 0;
      else this.skirt(s, a);
    }
    if (s.side) a = s.way;
    s.yaw += wrap(a - s.yaw) * damp(6, dt);
    const st = Math.min(l, v * dt);
    const px = (s.p.x += Math.sin(a) * st);
    const pz = (s.p.z += Math.cos(a) * st);
    if (!s.fixed || s.far < 200) {
      this.none.x = 0;
      this.none.z = 0;
      this.solids.push(s.p, this.none);
      // 벽에 막혀 제자리걸음이면 돌아간다
      s.stuck = Math.hypot(s.p.x - px, s.p.z - pz) > st * 0.6 ? s.stuck + dt : 0;
      if (s.stuck > 0.12) this.skirt(s, Math.atan2(x - s.p.x, z - s.p.z));
    }
    s.p.y = this.floor(s.p.x, s.p.z, s.p.y + 0.8);
    // 보폭은 다리 길이와 빠르기를 따른다. 디딘 발이 미끄러지지 않는다
    const leg = s.a.legLen * s.a.size;
    const want = clamp(0.26 + (v / leg) * 0.13, 0.3, 0.86) * (s.long ? 0.82 : 1);
    s.wide += (want - s.wide) * damp(5, dt);
    s.phase += (st / (2 * leg * Math.sin(s.wide) * (1 + smooth(2.2, 4.5, v / leg) * 0.35))) * TAU * 0.5;
    return false;
  }

  update(dt, game) {
    if (!dt) return;
    const P = game.pl.p;
    const eye = game.view ? game.view.pos : P;
    const now = this.phaseOf();
    if (now !== this.state) {
      if (now === 'roll') this.cues.push({ type: 'bell' });
      this.state = now;
    }
    this.focus = null;
    let best = 2.7;
    const fx = -Math.sin(game.rig.yaw);
    const fz = -Math.cos(game.rig.yaw);
    for (const s of this.list) {
      const { d, a } = s;
      const dx = P.x - s.p.x;
      const dz = P.z - s.p.z;
      const near = Math.hypot(dx, dz, P.y - s.p.y);
      s.far = Math.hypot(eye.x - s.p.x, eye.z - s.p.z, eye.y - s.p.y);
      s.t += dt;
      s.after = s.jolt > 0 ? 1.9 : Math.max(0, s.after - dt);
      s.jolt = Math.max(0, s.jolt - dt);
      s.fast = false;
      // 코앞을 바람처럼 스치면 놀란다
      if (near < 3.4 && game.pl.speed > 13 && s.jolt <= 0 && d.act !== 'lie' && !game.hidden) {
        s.jolt = 0.9;
        this.cues.push({ type: 'gasp', x: s.p.x, y: s.p.y, z: s.p.z, kid: d.kid });
      }

      let act = d.act ?? 'stand';
      const talk = game.talk === s;
      if (s.jolt > 0.3) act = 'startle';
      else if (talk && !['sit', 'sitWarm', 'mend', 'read', 'cradle', 'flute', 'squat', 'pray', 'lie'].includes(act)) act = d.prop === 'spear' ? 'guard' : 'stand';
      else if (this.state === 'roll' && s.slot && act !== 'lie') {
        if (s.mode === 'muster') act = 'muster';
        else if (this.go(s, s.slot[0], s.slot[1], d.old ? 2.0 : s.long ? 2.35 : 2.9, dt)) {
          s.mode = 'muster';
          act = 'muster';
        } else act = 'walk';
        if (s.mode === 'muster') s.yaw += wrap(Math.PI / 2 - s.yaw) * damp(4, dt);
      } else if (this.state === 'night' && this.sleeps(s)) {
        s.gone = true;
        s.mode = 'back';
      } else {
        if (s.gone) {
          s.gone = false;
          s.p.copy(s.at);
        }
        if (s.mode === 'muster') s.mode = 'back';
        if (s.mode === 'back') {
          if (this.go(s, s.at.x, s.at.z, 1.7, dt)) {
            s.mode = d.path ? 'path' : d.loop ? 'loop' : 'do';
            s.p.copy(s.at);
          }
          act = 'walk';
        } else if (d.path) {
          if (s.rest > 0) {
            s.rest -= dt;
            act = 'stand';
            s.speed = 0;
          } else {
            const q = d.path[s.leg];
            if (this.go(s, q[0], q[1], d.carry || d.prop === 'wood' ? 1.15 : 1.45, dt)) {
              s.leg = (s.leg + 1) % d.path.length;
              s.rest = d.lamp || s.ally ? 0.6 : 2 + s.r() * 3;
            }
            act = 'walk';
          }
        } else if (d.loop) {
          const [c, R] = d.loop;
          const w = env.uniforms.uTime.value * 0.62 - (d.lag ?? 0) * 0.42;
          const rr = R + Math.sin(w * 1.7) * 1.8;
          this.go(s, c[0] + Math.cos(w) * rr, c[1] + Math.sin(w) * rr * 0.8, 4.3, dt);
          act = 'walk';
        } else s.yaw += wrap((talk || (near < 2.4 && act === 'stand') ? Math.atan2(dx, dz) : s.face) - s.yaw) * damp(3, dt);
      }
      if (talk && act !== 'lie' && act !== 'sit') s.yaw += wrap(Math.atan2(dx, dz) - s.yaw) * damp(4, dt);

      const seen = s.far < 260 && !s.gone && !(s.far < 9 && game.close.blocks(s));
      const { root } = s.fig;
      const was = s.fig.visible;
      s.fig.visible = seen;
      s.fig.shadow.visible = seen && s.far < 70;
      if (s.lamp) {
        s.lamp.x = s.p.x + Math.sin(s.yaw) * 0.5;
        s.lamp.y = seen ? s.p.y + 0.8 : -999;
        s.lamp.z = s.p.z + Math.cos(s.yaw) * 0.5;
      }
      if (!seen) continue;

      root.position.copy(s.p);
      if (act === 'lie') {
        root.position.y += 0.2;
        root.rotation.set(-Math.PI / 2, s.yaw, 0);
      } else root.rotation.set(0, s.yaw, 0);
      root.updateMatrixWorld();

      // 가까우면 매 장면, 멀면 띄엄띄엄 자세를 고친다
      s.clock += dt;
      const step = !was ? 0 : s.fig.seen || s.far < 12 ? (s.far < 26 ? 0 : s.far < 60 ? 1 / 30 : s.far < 130 ? 1 / 14 : 1 / 7) : 1 / 5;
      if (s.clock >= step) {
        const h = Math.min(0.3, s.clock);
        s.clock = 0;
        a.wantLift = 0;
        a.wantPlant = 1;
        a.wantHop = 0;
        s.grab = null;
        a.set(J.hip).set(J.head).set(J.prop).set(J.handL).set(J.handR);
        a.hands(...s.fist);
        s.cue = null;
        ACT[act](s, s.t, h);
        // 다가온 사람을 눈으로 좇는다. 눈이 먼저 가고 고개가 따라간다
        const face = wrap(Math.atan2(dx, dz) - s.yaw);
        const look = near < 7 && act !== 'lie' ? clamp(face, -1.05, 1.05) * smooth(7, 4, near) : 0;
        s.gaze += (look - s.gaze) * damp(6, h);
        const i = J.head * 3;
        a.want[i + 1] += s.gaze;
        if (Math.abs(s.gaze) > 0.1) a.want[i] *= 0.4;
        // 말할 때는 고개도 말끝을 따라 끄덕인다
        const { mood } = a;
        if (mood.say > 0.01) {
          a.want[i] += (Math.sin(mood.t * 4.7) * 0.035 + Math.sin(mood.t * 2.1 + s.i) * 0.03) * mood.say;
          a.want[i + 2] += Math.sin(mood.t * 1.7 + s.i) * 0.05 * mood.say;
        }
        const k = was ? damp(s.fast ? 24 : act === 'walk' ? 18 : 8, h) : 1;
        a.ease(k);
        if (s.grab != null) s.held = s.grab;
        s.hold += ((s.grab != null) - s.hold) * (was ? damp(10, h) : 1);
        if (s.hold > 0.996) s.hold = 1;
        a.hop += (a.wantHop - a.hop) * k;
        // 가까운 사람만 머리카락과 옷자락이 바람을 탄다
        a.swing = s.far < 34 && s.fig.seen;
        if (a.swing) {
          if (h > 0) s.vel.copy(s.p).sub(s.last).divideScalar(h);
          if (!was || s.vel.lengthSq() > 200) s.vel.set(0, 0, 0);
          a.feel(root.matrixWorld, game.breeze, s.vel, Math.min(h, 0.06));
        } else a.was = a.vel = null;
        s.last.copy(s.p);
        a.solve(Math.min(h, 0.06));
        if (s.cue && s.far < 60) this.cues.push({ type: s.cue, x: s.p.x, y: s.p.y + 1, z: s.p.z });
        // 얼굴이 알아보일 만큼 가까우면 낯빛을 바꾸고 말소리에 입을 맞춘다
        if (s.far < 40 || (s.fig.seen && s.fig.at < 2)) {
          const rest = mood.update(h, faceOf(s, act, talk, near, this.state));
          const seeing = near < 9 && Math.abs(face) < 1.5 ? smooth(9, 6, near) : 0;
          a.eyes(h, s.fig.look, seeing * clamp((face - a.rot[i + 1]) * 1.4, -1, 1), seeing * clamp((P.y - s.p.y) * 0.4, -0.6, 0.6), rest, mood.blink);
        } else mood.off();
      }
      s.fig.place();

      if (near < best && !game.hidden) {
        const l = Math.hypot(dx, dz) || 1;
        if ((-dx * fx - dz * fz) / l > 0.35) {
          best = near;
          this.focus = s;
        }
      }
    }
  }

  before() {}
}
