import { clamp, damp, rng, smooth } from '../engine/math.js';
import { Chain } from './Chain.js';
import { Bones, euler, mul, mulT } from './Figure.js';

/** 자세를 적는 열여덟 마디. 정면은 +z, L 은 -x 쪽 */
export const J = { hip: 0, trunk: 1, head: 2, armL: 3, elbL: 4, handL: 5, armR: 6, elbR: 7, handR: 8, legL: 9, kneL: 10, footL: 11, legR: 12, kneR: 13, footR: 14, skF: 15, skB: 16, prop: 17 };
const N = 18;

//            벌림, 첫 마디, 둘째 마디 (주먹 쥐었을 때)
const FING = { in: [-1, 1.34, 1.42], mi: [-0.3, 1.4, 1.5], ri: [0.4, 1.46, 1.5], pi: [1.1, 1.52, 1.46] };
const A = new Float32Array(9);
const C = new Float32Array(9);
const T = new Float32Array(9);
const Y = new Float32Array(9);
const H = new Float32Array(9);

/**
 * 몸을 움직이는 틀. 열여덟 마디로 적은 자세를 예순 남짓한 뼈로 풀고,
 * 어깨뼈와 골반, 손가락과 옷자락, 머리카락은 스스로 따라 움직인다.
 */
export class Human {
  constructor(skel, o = {}) {
    const b = (this.b = new Bones(skel));
    this.rot = new Float32Array(N * 3);
    this.want = new Float32Array(N * 3);
    this.lift = 0;
    this.wantLift = 0;
    const at = (n) => b.id[n] * 3;
    this.i = Object.fromEntries(Object.keys(b.id).map((k) => [k, b.id[k] * 3]));
    this.legLen = -(b.off[at('kneL') + 1] + b.off[at('footL') + 1]);
    /** 예전 몸에 맞춰 적은 높이를 이 몸의 다리 길이로 바꾸는 비율 */
    this.k = this.legLen / 0.82;
    this.sole = b.bp[at('footL') + 1];
    if ((o.wide ?? 1) !== 1) this.widen(o.wide);
    this.arms = ['L', 'R'].map((s, j) => {
      const id = (n) => b.id[n + s];
      for (const n of ['clav', 'arm', 'elb']) b.free[id(n)] = 1;
      return { k: j ? 1 : -1, c: id('clav'), a: id('arm'), e: id('elb'), h: id('hand'), r: j ? 18 : 9, up: -b.off[id('elb') * 3 + 1], lo: -b.off[id('hand') * 3 + 1], f: Object.entries(FING).map(([n, v]) => [id(`${n}1`) * 3, id(`${n}2`) * 3, v]), t: [id('th1') * 3, id('th2') * 3], grip: 0.32, want: 0.32, fan: 0, wantFan: 0, pron: 0, wantPron: 0, hold: null };
    });
    /** 손에 쥔 막대가 주먹 가운데를 지나게 한다 */
    b.off[at('prop')] = -0.026;
    this.chains = o.still ? [] : skel.chains.filter((c) => !o.only || o.only.test(c.name)).map((c, i) => new Chain(b, c, i));
    this.skirts = this.chains.filter((c) => c.kind === 'skirt').map((c) => {
      const q = c.ids[0] * 3;
      const [x, y, z] = b.off.subarray(q, q + 3);
      const side = Math.abs(x) > 0.02 ? Math.sign(x) : 0;
      const fb = Math.abs(z) > 0.03 ? Math.sign(z) : 0;
      // 긴 치마는 앉으면 무릎을 넘어 꺾인다. 꺾이는 자리를 무릎 앞까지 내밀 길이
      const e = c.ids[c.ids.length - 1] * 3;
      const low = [...b.off.subarray(e, e + 3)];
      const from = b.off[at('legL') + 1] - y - low[1];
      const ext = c.ids.length === 2 && from > 0.3 * this.k ? Math.max(0, 0.092 * (o.grown ?? 1) - b.off[at('kneL') + 1] - from) : 0;
      if (ext) c.face = [fb ? 0 : side, 0, fb];
      return { c, low, ext, at: [x, y, z], side, fb, l: side > 0 ? 0.25 : 1, r: side < 0 ? 0.25 : 1, px: side * Math.abs(b.off[at('legL')]), py: b.off[at('legL') + 1] };
    });
    this.caps = Array.from({ length: 6 }, () => new Float32Array(7));
    this.limb = b.s[at('legL')];
    this.r = rng(o.seed ?? 7);
    this.t = this.r() * 20;
    this.twist = 1;
    /** 발을 땅에 붙이는 정도. 앉거나 뛰어오르면 0 */
    this.plant = 1;
    this.wantPlant = 1;
    this.hop = 0;
    this.wantHop = 0;
    this.size = 1;
    /** 늘어뜨린 팔이 옷자락에 닿지 않으려면 벌려야 하는 각 */
    this.clear = 0;
    this.grown = o.grown ?? 1;
    this.blink = 1 + this.r() * 3;
    this.shut = 0;
    this.gaze = [0, 0, 0, 0, 0];
    this.pull = null;
    /** 망토가 넘지 못하는 벽. 허리에 칼을 찬 사람만 둔다 */
    this.wall = null;
    this.air = new Float32Array(3);
    this.acc = new Float32Array(3);
    this.down = new Float32Array([0, -1, 0]);
    this.spin = new Float32Array(9);
    this.was = null;
  }

  /** 묶은 그물에서 엉덩이께 옷의 너비를 재어 팔을 벌릴 각을 정한다. w 는 몸집의 너비 */
  measure({ geo, lo, sz, n }, w = 1) {
    const { b } = this;
    const [P, B] = [geo.attributes.aP.array, geo.attributes.aB.array];
    const arm = b.skel.names.map((q) => /^(clav|arm|elb|hand|prop|th|in|mi|ri|pi|head|neck)/.test(q));
    const s = b.id.armR * 3;
    const [sx, sy, sz0] = [b.bp[s] * w, b.bp[s + 1], b.bp[s + 2]];
    const { up, lo: low } = this.arms[1];
    const L = up + low;
    const at = (i, j) => lo[j] + (P[i * 4 + j] / 65535) * sz[j];
    let best = 0;
    for (let i = 0; i < n; i++) {
      if (arm[B[i * 4]]) continue;
      const h = sy - at(i, 1), z = at(i, 2) - sz0;
      if (h < up * 0.7 || h > L + 0.17 * (L / 0.5) || z < -0.05 || z > 0.17) continue;
      best = Math.max(best, Math.atan2(Math.abs(at(i, 0)) * w + (h < L ? 0.045 : 0.03) - sx, h));
    }
    this.clear = Math.min(best, 0.46);
  }

  /** 몸통과 팔다리를 굵게 한다 */
  widen(w) {
    const { b } = this;
    const g = (k) => 1 + (w - 1) * k;
    const set = (n, x, z = x) => b.id[n] !== undefined && b.s.set([x, 1, z], b.id[n] * 3);
    for (const n of ['hip', 'spine', 'chest']) set(n, w, g(0.8));
    set('neck', g(0.6));
    for (const s of 'LR') {
      for (const n of ['arm', 'elb', 'leg', 'kne']) set(n + s, g(0.72));
      set(`clav${s}`, g(0.8));
      b.off[b.id[`clav${s}`] * 3] *= w;
      b.off[b.id[`arm${s}`] * 3] *= g(0.9);
      b.off[b.id[`leg${s}`] * 3] *= g(0.7);
    }
    b.skel.names.forEach((n, i) => {
      if (!/^(sk|cape|end|sash)/.test(n)) return;
      b.off[i * 3] *= w;
      b.off[i * 3 + 2] *= g(0.8);
      b.s.set([w, 1, g(0.8)], i * 3);
    });
  }

  set(b, x = 0, y = 0, z = 0) {
    const i = b * 3;
    this.want[i] = x;
    this.want[i + 1] = y;
    this.want[i + 2] = z;
    return this;
  }

  /** 양쪽에 같은 자세. z 는 바깥쪽이 양수 */
  both(l, r, x, y, z) {
    this.set(l, x, -y, -z);
    this.set(r, x, y, z);
    return this;
  }

  /**
   * 걷고 달리는 두 다리. phi 는 걸음의 차례, a 는 다리를 벌리는 폭
   * 디딘 발은 땅에 붙어 뒤꿈치부터 들리고, 내딛는 발은 발끝을 든다
   */
  gait(phi, a, { fwd = 0.05, kick = 1.6, spread = 0.03, roll = 0.5, flex = 0.1 } = {}) {
    for (const [k, p, l] of [[-1, phi, J.legL], [1, phi + Math.PI, J.legR]]) {
      const S = Math.sin(p), C = Math.cos(p);
      const sw = Math.max(0, -C);
      const leg = S * a - fwd;
      const knee = 0.06 + sw * a * kick + Math.max(0, C) * flex + Math.max(0, S) * 0.12;
      const flat = -(leg + knee) + Math.max(0, S) ** 2 * roll;
      const free = -0.12 - Math.max(0, -S) * 0.14 + Math.max(0, S) * 0.5;
      const w = sw * sw * (3 - 2 * sw);
      this.set(l, leg, 0, k * spread).set(l + 1, knee).set(l + 2, clamp(flat + (free - flat) * w, -0.7, 0.9));
    }
    return this;
  }

  /** 손을 쥔 정도(0 편 손, 1 주먹)와 손가락을 벌린 정도 */
  hands(l, r = l, fan = 0, fanR = fan) {
    this.arms[0].want = l;
    this.arms[1].want = r;
    this.arms[0].wantFan = fan;
    this.arms[1].wantFan = fanR;
    return this;
  }

  /** 아래팔을 제 축으로 비튼다. 1.57 이면 앞으로 뻗은 손의 손등이 위로 온다 */
  palms(p) {
    for (const a of this.arms) a.wantPron = p;
    return this;
  }

  /** 바라는 자세로 k 만큼 다가간다 */
  ease(k) {
    for (let i = 0; i < this.rot.length; i++) this.rot[i] += (this.want[i] - this.rot[i]) * k;
    this.lift += (this.wantLift - this.lift) * k;
    this.plant += (this.wantPlant - this.plant) * k;
    for (const a of this.arms) {
      a.grip += (a.want - a.grip) * k;
      a.fan += (a.wantFan - a.fan) * k;
      a.pron += (a.wantPron - a.pron) * k;
    }
  }

  /** 열여덟 마디를 뼈로 옮겨 적는다 */
  spread() {
    const { rot: r, b, i, t } = this;
    const B = b.rot;
    const put = (at, x, y, z) => {
      B[at] = x;
      B[at + 1] = y;
      B[at + 2] = z;
    };
    // 걸으면 골반과 가슴이 서로 반대로 비틀린다
    const tw = clamp((r[27] - r[36]) * 0.5, -0.7, 0.7) * this.twist;
    const br = Math.sin(t * 1.45) * 0.011;
    const py = -tw * 0.26;
    put(i.hip, r[0], r[1] + py, r[2]);
    put(i.spine, r[3] * 0.42, r[4] * 0.42 + tw * 0.2, r[5] * 0.42);
    put(i.chest, r[3] * 0.58 - br, r[4] * 0.58 + tw * 0.34, r[5] * 0.58);
    put(i.neck, r[6] * 0.38 + br * 0.5, r[7] * 0.36 - tw * 0.14, r[8] * 0.4);
    put(i.head, r[6] * 0.62 + br * 0.5, r[7] * 0.64 - tw * 0.14, r[8] * 0.6);
    for (const [s, k, o] of [['L', -1, 27], ['R', 1, 36]]) {
      put(i[`leg${s}`], r[o], r[o + 1] - py + k * 0.09, r[o + 2]);
      put(i[`kne${s}`], r[o + 3], r[o + 4], r[o + 5]);
      put(i[`foot${s}`], r[o + 6], r[o + 7], r[o + 8]);
      // 뒤꿈치가 들리면 발가락이 땅에 남는다
      const g = r[0] + r[o] + r[o + 3] + r[o + 6];
      put(i[`toe${s}`], -clamp(g, 0, 0.75) * (1 - clamp(r[o + 3] - 0.5)), 0, 0);
    }
    for (const a of this.arms) this.arm(a);
    // 막대를 쥔 손목은 막대 쪽으로 꺾인다
    const p = r[51];
    const adj = this.prop && p > 0.3 ? clamp(p - 1.5708, -0.6, 0.6) : 0;
    B[this.arms[1].h * 3] += adj;
    put(i.prop, p - adj, r[52], r[53]);
    this.drape();
  }

  /** 팔 하나. 팔을 들면 어깨뼈가 함께 올라가고, 비틀림은 위팔이 나눠 갖는다 */
  arm(a) {
    const { rot: r, b } = this;
    const { L, rot: B } = b;
    const { k, r: o } = a;
    euler(A, 0, r[o], r[o + 1], r[o + 2]);
    // 아래로 늘어뜨린 팔은 옷이 넓은 만큼 옆으로 벌어진다
    const add = (this.clear - Math.asin(clamp(-k * A[1], -1, 1))) * smooth(0.55, 0.88, A[4]) * (1 - smooth(0.45, 1.05, -r[o + 3]));
    if (add > 0) {
      euler(Y, 0, 0, 0, k * add);
      mul(T, 0, Y, 0, A, 0);
      A.set(T);
    }
    const e = Math.acos(clamp(A[4], -1, 1));
    const up = Math.min(0.6, Math.max(0, e - 0.4) * 0.24) + Math.sin(this.t * 1.45) * 0.008;
    const fw = clamp(-A[7], -0.6, 1) * Math.min(1, e) * 0.26;
    euler(C, 0, 0, -k * fw, k * up);
    L.set(C, a.c * 9);
    mulT(T, 0, C, 0, A, 0);
    euler(Y, 0, 0, r[o + 4] * 0.68, 0);
    mul(L, a.a * 9, T, 0, Y, 0);
    euler(T, 0, r[o + 3], r[o + 4] * 0.32, r[o + 5]);
    euler(Y, 0, 0, -k * a.pron * 0.62, 0);
    mul(L, a.e * 9, T, 0, Y, 0);
    const h = a.h * 3;
    B[h] = r[o + 6];
    B[h + 1] = r[o + 7] - k * a.pron * 0.38;
    B[h + 2] = r[o + 8] - k * 0.06;
    this.fingers(a);
  }

  fingers(a) {
    const { b } = this;
    const B = b.rot;
    const { k, grip: g, fan } = a;
    for (const [p, q, [f, c1, c2]] of a.f) {
      B[p] = f * fan * 0.3;
      B[p + 1] = 0;
      B[p + 2] = -k * (g * c1 - fan * 0.14 + (1 - g) * 0.04 * (f + 1));
      B[q + 2] = -k * (g * c2);
    }
    const [p, q] = a.t;
    const c = Math.max(0, g - 0.25) / 0.75;
    B[p] = -0.42 * c - fan * 0.3;
    B[p + 1] = 0;
    B[p + 2] = -k * 0.5 * c;
    B[q] = 0.32 * c;
    B[q + 2] = -k * 0.62 * c;
  }

  /** 옷자락은 허벅지를 따라 들리고 무릎 아래로는 다시 늘어진다 */
  drape() {
    const { rot: r, b } = this;
    const [tL, tR] = [r[27], r[36]];
    const [sL, sR] = [tL + r[30], tR + r[39]];
    // 골반이 돌면 앞뒤로 벌린 다리는 옷자락보다 옆으로 나간다. 앞자락은 앞선 다리를, 뒷자락은 처진 다리를 따라 돈다
    const [yL, yR] = [b.rot[this.i.legL + 1], b.rot[this.i.legR + 1]];
    const lead = smooth(-0.3, 0.3, tL - tR);
    const kneel = smooth(0.9, 1.4, Math.min(sL, sR)) * smooth(0.7, 1.1, -Math.max(tL, tR));
    for (const s of this.skirts) {
      const { ids } = s.c;
      let a, q, z, w = 0, m = 0;
      if (s.fb > 0) {
        a = Math.min(0, tL * s.l, tR * s.r);
        q = Math.min(0, sL * s.l, sR * s.r);
        z = s.side < 0 ? Math.min(0, r[29]) : s.side > 0 ? Math.max(0, r[38]) : 0;
        if (s.ext) {
          w = (yL + (yR - yL) * lead) * 0.6 * smooth(0.1, 0.5, -a);
          m = 0.012 * smooth(0.12, 0.5, -a) + 0.01 * smooth(0.6, 1.3, -a);
        }
      } else if (s.fb < 0) {
        a = Math.max(0, tL * s.l, tR * s.r);
        const g = s.ext ? 0.95 : 0.7;
        q = Math.max(a * 0.5, clamp(sL, 0, 1.3) * s.l * g, clamp(sR, 0, 1.3) * s.r * g);
        z = 0;
        if (s.ext) {
          w = (yR + (yL - yR) * lead) * 0.6 * smooth(0.1, 0.5, a);
          m = 0.012 * smooth(0.12, 0.5, a) + 0.018 * smooth(0.6, 1.3, -Math.max(tL, tR));
          // 무릎을 꿇으면 발뒤꿈치를 덮고 땅에 눕는다
          a += (0.76 - a) * kneel;
          q += (1.36 - q) * kneel;
          m += 0.024 * kneel;
        }
      } else {
        const [th, sh] = s.side < 0 ? [tL, sL] : [tR, sR];
        a = th * (th < 0 ? 1 : 0.9);
        q = a < 0 ? Math.min(0, sh) * 0.8 : clamp(sh, 0, 1.2) * 0.6;
        z = s.side < 0 ? Math.min(0, r[29]) : Math.max(0, r[38]);
        if (s.ext) {
          w = (s.side < 0 ? yL : yR) * smooth(0.1, 0.5, Math.abs(th));
          m = 0.012 * smooth(0.12, 0.5, Math.abs(th)) + 0.014 * smooth(0.6, 1.3, -th);
          // 뒤로 접어 든 정강이를 덮는다
          if (sh > 0) q = Math.min(sh, 1.3) * 0.92 * smooth(-1, -0.4, th);
        }
      }
      a = clamp(a, s.ext ? -1.95 : -1.75, 1.2);
      // 자락의 첫 마디는 넓적다리 관절을 축으로 돈다
      const c = Math.cos(a), d = Math.sin(a);
      const y = s.at[1] - s.py;
      const o = ids[0] * 3;
      const e = y * d + s.at[2] * c;
      // m 은 다리가 닿는 만큼 겉으로 띄우는 거리
      b.off[o] = s.at[0] - y * Math.sin(z) + e * Math.sin(w) + (s.fb ? 0 : s.side * m);
      b.off[o + 1] = s.py + y * c - s.at[2] * d - s.fb * d * m;
      b.off[o + 2] = e - (s.at[0] - s.px) * Math.sin(w) + s.fb * c * m;
      b.rot[o] = a;
      b.rot[o + 1] = w;
      b.rot[o + 2] = z;
      const l = ids[ids.length - 1] * 3;
      b.rot[l] = q - a;
      if (s.ext) {
        const f = Math.sin(clamp(q - a, 0, 1.5));
        b.off[l + 1] = s.low[1] - s.ext * f;
        b.off[o + 1] += 0.014 * f * -d;
        b.off[o + 2] += 0.014 * f * c;
      }
      b.rot[l + 2] = -z * 0.6;
    }
  }

  /** 발바닥이 땅에 닿게 몸을 올리거나 내린다 */
  ground() {
    const { b, i } = this;
    const { R, p } = b;
    const h = this.sole;
    let low = 1e9;
    for (const s of ['footL', 'footR']) {
      const k = i[s], o = k * 3;
      const y = p[k + 1] - R[o + 4] * h;
      low = Math.min(low, y - R[o + 5] * 0.05 * this.k, y + R[o + 5] * 0.11 * this.k);
    }
    // 꿇은 무릎도 땅에 닿는다
    low = Math.min(low, p[i.kneL + 1] - 0.05 * this.k, p[i.kneR + 1] - 0.05 * this.k);
    const d = -low * this.plant + this.hop;
    this.sunk = d;
    for (let j = 1; j < p.length; j += 3) p[j] += d;
  }

  /**
   * 손을 정해 둔 자리로 뻗는다. to 는 주먹 가운데가 놓일 자리, ax 는 쥘 막대의 방향(둘 다 몸 기준)
   * bend 는 팔꿈치가 향하는 쪽. calm 이면 위팔은 비틀지 않고 아래팔은 손을 따라 돌려, 어깨와 팔뚝에 댄 갑옷이 제 쪽을 본다.
   * w 가 1 보다 작으면 제 자세와 그 자리의 사이로 손을 옮긴다
   */
  reach(j, to, ax, bend = [0.7, -0.6, -0.25], calm = false, w = 1) {
    const { b } = this;
    const a = this.arms[j];
    const { R, p } = b;
    const S = a.a * 3;
    const l1 = a.up, l2 = a.lo;
    const hs = -b.off[a.f[1][0] + 1];
    const norm = (v) => {
      const l = Math.hypot(...v) || 1e-6;
      return v.map((x) => x / l);
    };
    const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    let pole = norm([bend[0] * a.k, bend[1], bend[2]]);
    if (w < 1) {
      const h = a.h * 3, o = a.h * 9, e = a.e * 3;
      const was = [0, 1, 2].map((q) => p[h + q] - R[o + q * 3] * a.k * 0.024 - R[o + q * 3 + 1] * hs * 1.04);
      const out = norm([0, 1, 2].map((q) => p[e + q] - (p[S + q] + p[h + q]) / 2));
      to = was.map((v, q) => v + (to[q] - v) * w);
      ax = [0, 1, 2].map((q) => R[o + q * 3 + 2] * (1 - w) + ax[q] * w);
      pole = norm(out.map((v, q) => v * (1 - w) + pole[q] * w));
    }
    let f = norm([to[0] - p[S], to[1] - p[S + 1], to[2] - p[S + 2]]);
    let e = null;
    for (let n = 0; n < 3; n++) {
      // 손의 z 는 막대, -y 는 손가락 쪽
      const z = ax ?? cross(f, [a.k, 0, 0]);
      let x = norm(cross(f.map((v) => -v), z));
      const zz = norm(z);
      const yy = cross(zz, x);
      H.set([x[0], yy[0], zz[0], x[1], yy[1], zz[1], x[2], yy[2], zz[2]]);
      const c = [-a.k * 0.024, -hs * 1.04, 0];
      const w = [0, 1, 2].map((q) => to[q] - H[q * 3] * c[0] - H[q * 3 + 1] * c[1] - H[q * 3 + 2] * c[2]);
      const d = [w[0] - p[S], w[1] - p[S + 1], w[2] - p[S + 2]];
      const D = clamp(Math.hypot(...d), Math.abs(l1 - l2) + 0.01, l1 + l2 - 0.002);
      const u = norm(d);
      const cs = clamp((l1 * l1 + D * D - l2 * l2) / (2 * l1 * D), -1, 1);
      const m = pole.map((v, q) => v - u[q] * (pole[0] * u[0] + pole[1] * u[1] + pole[2] * u[2]));
      const v = norm(m);
      const sn = Math.sqrt(1 - cs * cs);
      e = [0, 1, 2].map((q) => p[S + q] + (u[q] * cs + v[q] * sn) * l1);
      const wr = [0, 1, 2].map((q) => p[S + q] + u[q] * D);
      f = norm([wr[0] - e[0], wr[1] - e[1], wr[2] - e[2]]);
      if (n === 2) {
        const hinge = norm(cross(v, u));
        const bone = (id, dir, at, side = hinge) => {
          // -y 가 dir, x 가 경첩
          const y = dir.map((q) => -q);
          let h = side.map((q, w2) => q - y[w2] * (side[0] * y[0] + side[1] * y[1] + side[2] * y[2]));
          h = norm(h);
          const zc = cross(h, y);
          R.set([h[0], y[0], zc[0], h[1], y[1], zc[1], h[2], y[2], zc[2]], id * 9);
          p.set(at, id * 3);
        };
        const up = norm([e[0] - p[S], e[1] - p[S + 1], e[2] - p[S + 2]]);
        const o = b.parent[a.a] * 9;
        bone(a.a, up, [p[S], p[S + 1], p[S + 2]], calm ? [R[o], R[o + 3], R[o + 6]] : hinge);
        bone(a.e, f, e, calm ? [H[0], H[3], H[6]] : hinge);
        R.set(H, a.h * 9);
        p.set(wr, a.h * 3);
        for (const [q1, q2] of [...a.f, a.t]) {
          b.world(q1 / 3);
          b.world(q2 / 3);
        }
      }
    }
  }

  /** 자세를 굳힌다. dt 가 있으면 머리카락과 옷자락도 흔들린다 */
  solve(dt = 0) {
    const { b } = this;
    this.t += dt;
    b.base[1] = this.lift * this.k;
    this.spread();
    b.solve();
    if (this.plant || this.hop) this.ground();
    if (this.pull) this.pull(this);
    if (dt > 0 && this.chains.length && this.swing) this.sway(dt);
    else for (const c of this.chains) c.fresh = true;
    b.skin();
  }

  capsules() {
    const { b, i, caps } = this;
    const { p, R } = b;
    const g = this.limb;
    const seg = (c, u, v, r) => {
      c[0] = p[u]; c[1] = p[u + 1]; c[2] = p[u + 2];
      c[3] = p[v]; c[4] = p[v + 1]; c[5] = p[v + 2];
      c[6] = r;
    };
    seg(caps[0], i.legL, i.kneL, 0.074 * g * this.grown);
    seg(caps[1], i.legR, i.kneR, 0.074 * g * this.grown);
    seg(caps[2], i.kneL, i.footL, 0.058 * g * this.grown);
    seg(caps[3], i.kneR, i.footR, 0.058 * g * this.grown);
    seg(caps[4], i.hip, i.neck, 0.112 * this.grown);
    const h = i.head, o = h * 3;
    const c = caps[5];
    for (let j = 0; j < 3; j++) {
      c[j] = p[h + j] + R[o + j * 3 + 1] * 0.055;
      c[j + 3] = p[h + j] + R[o + j * 3 + 1] * 0.13;
    }
    c[6] = 0.102;
    this.legCaps ??= caps.slice(0, 4);
    this.bodyCaps ??= caps.slice(4);
    this.capeCaps ??= this.wall ? [...this.bodyCaps, new Float32Array(7)] : this.bodyCaps;
    if (!this.wall) return;
    // 칼집을 따라 아주 굵은 통을 바깥에 눕히면, 안쪽에서는 평평한 벽이 된다
    const { wall } = this;
    const w = this.capeCaps[this.bodyCaps.length];
    const k = (w[6] = 2) - wall.in;
    const q = i.hip * 3;
    for (let j = 0; j < 3; j++) {
      w[j] = w[j + 3] = p[i.hip + j];
      for (let l = 0; l < 3; l++) {
        const r = R[q + j * 3 + l], e = wall.n[l] * k - b.bp[i.hip + l];
        w[j] += r * (wall.p[l] + e);
        w[j + 3] += r * (wall.q[l] + e);
      }
    }
  }

  sway(dt) {
    const n = clamp(Math.ceil(dt * 110), 1, 4);
    this.capsules();
    const w = { h: dt / n, n, air: this.air, down: this.down, acc: this.acc, t: this.t, caps: null };
    for (const c of this.chains) {
      if (this.spun) c.turn(this.spin);
      if (c.kind === 'skirt') c.gauge();
      w.caps = c.kind === 'skirt' || c.kind === 'sash' ? this.legCaps : c.kind === 'cape' ? this.capeCaps : c.kind === 'tail' || c.kind === 'scarf' ? this.bodyCaps : null;
      w.air = c.kind === 'scarf' || c.kind === 'tail' ? this.flow(c) : this.air;
      c.step(w);
    }
  }

  /** 빠르게 날 때 목도리는 양옆으로 갈라지고 머리채는 위로 흐른다. 곧장 뒤로 날리면 뒤에서 볼 때 머리를 덮어 버린다 */
  flow(c) {
    const a = this.air;
    const o = (this.gust ??= new Float32Array(3));
    const A = Math.hypot(a[0], a[1], a[2]);
    const k = smooth(4, 15, A);
    if (c.kind === 'scarf') {
      const side = (c.side ??= Math.sign(c.ids.reduce((x, i) => x + this.b.off[i * 3], 0)) || 1);
      o[0] = a[0] + side * A * 0.62 * k;
      o[1] = a[1] * (1 - 0.35 * k);
      o[2] = a[2] * (1 - 0.15 * k);
    } else {
      o[0] = a[0] + A * 0.24 * k * Math.sin(this.t * 1.7 + c.seed);
      o[1] = a[1] + A * 0.5 * k;
      o[2] = a[2] * (1 - 0.4 * k);
    }
    return o;
  }

  /**
   * 세상의 바람과 몸의 빠르기를 몸 기준으로 옮긴다. M 은 몸이 놓인 행렬
   * wx.. 바람, v 몸의 빠르기(m/s)
   */
  feel(M, wind, v, dt) {
    const e = M.elements;
    const s = Math.hypot(e[0], e[1], e[2]) || 1;
    const m = (this.now ??= new Float32Array(9));
    // 몸 기준 -> 세상
    m[0] = e[0] / s; m[1] = e[4] / s; m[2] = e[8] / s;
    m[3] = e[1] / s; m[4] = e[5] / s; m[5] = e[9] / s;
    m[6] = e[2] / s; m[7] = e[6] / s; m[8] = e[10] / s;
    const a = [wind.x - v.x, wind.y - v.y, wind.z - v.z];
    const old = (this.vel ??= [v.x, v.y, v.z]);
    const ac = [v.x, v.y, v.z].map((x, i) => (dt > 0 ? clamp((old[i] - x) / dt, -34, 34) : 0));
    this.vel = [v.x, v.y, v.z];
    for (let i = 0; i < 3; i++) {
      this.air[i] = m[i] * a[0] + m[3 + i] * a[1] + m[6 + i] * a[2];
      this.acc[i] = m[i] * ac[0] + m[3 + i] * ac[1] + m[6 + i] * ac[2];
      this.down[i] = -m[3 + i];
    }
    this.spun = false;
    if (this.was) {
      mulT(this.spin, 0, m, 0, this.was, 0);
      this.spun = true;
    } else this.was = new Float32Array(9);
    this.was.set(m);
  }

  /** 눈을 깜빡이고 눈길을 준다. x, y 는 보고 싶은 쪽(-1..1), rest 는 늘 감고 있는 정도(빼면 크게 뜬다), wink 는 깜빡이는 세기 */
  eyes(dt, look, x = 0, y = 0, rest = 0, wink = 1) {
    this.blink -= dt;
    if (this.blink < -0.17) this.blink = 1.6 + this.r() * 4.4;
    const b = this.blink < 0 ? Math.sin(Math.min(1, -this.blink / 0.17) * Math.PI) : 0;
    const shut = rest + (1 - rest) * Math.min(1, b * 1.3) * wink;
    look.uShut.value.set(shut, shut);
    const g = this.gaze;
    g[4] -= dt;
    if (g[4] < 0) {
      g[4] = 0.6 + this.r() * 2.6;
      g[2] = (this.r() - 0.5) * 0.36;
      g[3] = (this.r() - 0.5) * 0.2;
    }
    const k = damp(22, dt);
    g[0] += (clamp(x + g[2], -1, 1) - g[0]) * k;
    g[1] += (clamp(y + g[3], -1, 1) - g[1]) * k;
    look.uGaze.value.set(g[0] * 0.0052, g[1] * 0.003, 1);
  }
}
