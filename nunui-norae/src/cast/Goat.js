import { clamp, damp, rng } from '../engine/math.js';
import { Chain } from './Chain.js';
import { Bones } from './Figure.js';
import { Human } from './Human.js';

/** 자세를 적는 열두 마디. 앞뒤 다리는 무릎까지 두 마디로 적는다 */
export const B = { body: 0, neck: 1, head: 2, flU: 3, flL: 4, frU: 5, frL: 6, blU: 7, blL: 8, brU: 9, brL: 10, tail: 11 };

/** 산양 한 마리의 뼈와 움직임. 뒷다리는 넓적다리, 정강이, 발목 셋으로 접힌다 */
export class Goat {
  constructor(skel, seed = 1) {
    const b = (this.b = new Bones(skel));
    this.rot = new Float32Array(36);
    this.want = new Float32Array(36);
    this.lift = 0;
    this.wantLift = 0;
    this.i = Object.fromEntries(Object.keys(b.id).map((k) => [k, b.id[k] * 3]));
    this.chains = skel.chains.map((c, i) => new Chain(b, c, i + seed));
    this.r = rng(seed * 31 + 7);
    this.t = this.r() * 30;
    this.air = new Float32Array(3);
    this.acc = new Float32Array(3);
    this.down = new Float32Array([0, -1, 0]);
    this.spin = new Float32Array(9);
    this.was = null;
    this.swing = false;
    this.blink = 1 + this.r() * 3;
    this.flick = [2, 3.4];
    const o = b.off;
    // 뒷다리 마디. 앞뒤 자리(z)와 높이(y)
    const v = (n) => [o[this.i[n] + 1], o[this.i[n] + 2]];
    this.hind = [v('blS'), v('blL'), v('blP')];
    // 접은 정도마다 넓적다리 관절에서 발목까지의 거리와 방향
    this.fold = [];
    for (let f = -0.35; f <= 1.75; f += 0.03) {
      const [y, z] = this.ankle(f);
      this.fold.push([Math.hypot(y, z), Math.atan2(-z, -y), f]);
    }
    this.pose(-0.05, 0.1, -0.05, 0.1, 0.1, -0.2, 0.1, -0.2);
    this.neck(0.55, -0.35);
    this.ease(1);
  }

  /** 넓적다리를 세운 채 무릎을 f 만큼 접었을 때 발목의 자리 */
  ankle(f) {
    const [s, l, p] = this.hind;
    let y = s[0], z = s[1], a = f;
    y += l[0] * Math.cos(a) - l[1] * Math.sin(a);
    z += l[0] * Math.sin(a) + l[1] * Math.cos(a);
    a -= f * 1.25;
    y += p[0] * Math.cos(a) - p[1] * Math.sin(a);
    z += p[0] * Math.sin(a) + p[1] * Math.cos(a);
    return [y, z];
  }

  set(b, x = 0, y = 0, z = 0) {
    this.want[b * 3] = x;
    this.want[b * 3 + 1] = y;
    this.want[b * 3 + 2] = z;
  }

  pose(fl, flk, fr, frk, bl, blk, br, brk) {
    this.set(B.flU, fl);
    this.set(B.flL, flk);
    this.set(B.frU, fr);
    this.set(B.frL, frk);
    this.set(B.blU, bl);
    this.set(B.blL, blk);
    this.set(B.brU, br);
    this.set(B.brL, brk);
  }

  neck(a, b, y = 0) {
    this.set(B.neck, a, y);
    this.set(B.head, b, y * 0.5);
  }

  ease(k) {
    for (let i = 0; i < 36; i++) this.rot[i] += (this.want[i] - this.rot[i]) * k;
    this.lift += (this.wantLift - this.lift) * k;
  }

  solve(dt = 0) {
    const { b, i, rot: r } = this;
    const W = b.rot;
    this.t += dt;
    const { t } = this;
    const br = Math.sin(t * 1.9) * 0.008;
    b.base[1] = this.lift;
    const h = (r[B.blU * 3] + r[B.brU * 3]) / 2;
    const f = (r[B.flU * 3] + r[B.frU * 3]) / 2;
    W[i.body] = r[0] + br * 0.4;
    W[i.rump] = clamp(h * 0.2, -0.24, 0.24);
    // 앞다리
    for (const [u, l, p, s] of [['flU', 'flL', 'flP', B.flU], ['frU', 'frL', 'frP', B.frU]]) {
      const a = r[s * 3], k = r[s * 3 + 3];
      W[i[u]] = a;
      W[i[l]] = k;
      W[i[p]] = clamp(-(a + k) * 0.35 + k * 0.42, -0.5, 1.1);
    }
    // 뒷다리: 예전 두 마디로 적은 발목 자리를 세 마디로 찾아간다
    for (const [u, s, l, p, q] of [['blU', 'blS', 'blL', 'blP', B.blU], ['brU', 'brS', 'brL', 'brP', B.brU]]) {
      const a = r[q * 3], k = a + r[q * 3 + 3];
      const y = -0.4 * Math.cos(a) - 0.262 * Math.cos(k) - 0.018, z = -0.4 * Math.sin(a) - 0.262 * Math.sin(k) - 0.122;
      const d = Math.hypot(y, z);
      const F = this.fold;
      let m = 0;
      while (m < F.length - 2 && F[m + 1][0] > d) m++;
      const e = clamp((F[m][0] - d) / (F[m][0] - F[m + 1][0] || 1));
      const g = F[m][2] + (F[m + 1][2] - F[m][2]) * e;
      const way = F[m][1] + (F[m + 1][1] - F[m][1]) * e;
      const th = Math.atan2(-z, -y) - way;
      W[i[u]] = th - W[i.rump];
      W[i[s]] = g;
      W[i[l]] = -g * 1.25;
      W[i[p]] = clamp(-(th - g * 0.25) * 0.4 + g * 0.35, -0.6, 1);
    }
    // 목은 두 마디로 휘고 머리는 적어 둔 방향을 지킨다
    const n = r[B.neck * 3], hd = r[B.head * 3];
    W[i.neck] = n * 0.62 - f * 0.05;
    W[i.neck + 1] = r[B.neck * 3 + 1] * 0.55;
    W[i.nape] = n * 0.38 + br;
    W[i.nape + 1] = r[B.neck * 3 + 1] * 0.45;
    W[i.head] = hd;
    W[i.head + 1] = r[B.head * 3 + 1];
    // 귀를 털고 꼬리를 흔든다
    this.flick.forEach((x, j) => {
      this.flick[j] = x - dt;
      if (x < -0.3) this.flick[j] = 1.4 + this.r() * 4.5;
      const w = x < 0 ? Math.sin(clamp(-x / 0.3) * Math.PI * 3) * 0.4 : 0;
      const o = j ? i.earR : i.earL;
      const s = j ? 1 : -1;
      W[o] = w * 0.6;
      W[o + 1] = s * w * 0.5;
      W[o + 2] = s * (Math.sin(t * 0.7 + j * 2) * 0.05 + w);
    });
    W[i.tail] = r[B.tail * 3] - 0.1;
    W[i.tail + 1] = Math.sin(t * 9) * r[B.tail * 3] * 1.4;
    b.solve();
    if (dt > 0 && this.swing) {
      const c = Math.min(3, Math.ceil(dt * 100));
      for (const q of this.chains) {
        if (this.spun) q.turn(this.spin);
        q.step({ h: dt / c, n: c, air: this.air, down: this.down, acc: this.acc, t, caps: null });
      }
    } else for (const q of this.chains) q.fresh = true;
    b.skin();
  }

  eyes(dt, look) {
    this.blink -= dt;
    if (this.blink < -0.2) this.blink = 2 + this.r() * 5;
    const s = this.blink < 0 ? Math.sin(Math.min(1, -this.blink / 0.2) * Math.PI) : 0;
    look.uShut.value.set(s, s);
    look.uGaze.value.set(0, 0, 1);
  }
}

/** 바람을 타는 셈은 사람과 같다 */
Goat.prototype.feel = Human.prototype.feel;
