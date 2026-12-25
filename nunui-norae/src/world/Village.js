import * as THREE from 'three';
import { Mold } from '../art/Kit.js';
import { Sculpt } from '../art/Sculpt.js';
import { shade as depth, solid } from '../art/Solid.js';
import { DITHER, ENV, HASH } from '../engine/glsl.js';
import { TAU, clamp, lerp, rng } from '../engine/math.js';
import { env } from './Env.js';
import { HALF, land } from './Land.js';

const V3 = THREE.Vector3;
/** 혼자 앉은 이들의 그루터기 */
const STOOLS = () => [[-86, 11.2], [-52, 11.3], [-27, 10.8], [146, 12.4], [-122, 11.6]].map(([a, d]) => around(a, d)).concat([[284.4, -264.6, 1], [214, -116.2]]);
const ONE = new V3(1, 1, 1);

/** 마을의 자리들. 주민과 연출이 함께 쓴다 */
const FIRE = [196, -208];
/** 가마솥에서 잰 자리. 북쪽이 0도이고 시계 방향으로 돈다 */
export const around = (deg, d) => [FIRE[0] + Math.sin((deg * Math.PI) / 180) * d, FIRE[1] - Math.cos((deg * Math.PI) / 180) * d];
export const TENTS = [[-134, 15.5], [-143, 24], [-126, 25], [-153, 31], [133, 16], [146, 23.5], [125, 25.5], [154, 31]];
export const SPOT = {
  fire: FIRE, chop: around(66, 9.6), jars: around(-6, 9.4), sled: around(-68, 9.6), forge: around(118, 13.5), hall: [286, -270], flame: [286, -263.5], roll: [252, -206], gate: [337, -219], camp: [486, -252], lip: [205, -122], grave: [92, -176], tower: [474, -262],
};

/**
 * 잔월대. 무너진 대전 아래 판자와 거적으로 엮은 움막들이 엎드려 있다.
 * 모든 집과 물건은 한 덩어리로 굳혀 한 번에 그린다.
 */
export class Village {
  constructor(kit, solids, shade) {
    this.m = kit.map;
    this.solids = solids;
    this.cast = shade.cast;
    this.mold = new Mold();
    this.r = rng(1212);
    this.n = 0;
    this.smokes = [];
    this.fires = [];
    this.yard();
    this.hall();
    this.gate();
    this.roll();
    this.camp();
    this.graves();
    this.lip();
    for (const [x, z, y] of STOOLS()) this.stool(x, z, 1, y);
    const g = this.mold.geometry();
    this.tris = this.mold.tris;
    this.mesh = new THREE.Mesh(g, solid(kit, { both: true, snap: false }));
    this.shadow = new THREE.Mesh(g, depth(kit, null));
    this.group = new THREE.Group();
    this.group.add(this.mesh);
    this.smoke();
    this.flames();
    this.mold = null;
  }

  /** 발밑 가운데 가장 낮은 곳. 집이 허공에 뜨지 않는다 */
  ground(x, z, r = 0) {
    let h = land.height(x, z);
    if (r) for (let i = 0; i < 6; i++) h = Math.min(h, land.height(x + Math.cos(i * 1.047) * r, z + Math.sin(i * 1.047) * r));
    return h;
  }

  /** 한 자리에 물건 하나를 세운다. fn 은 { b 나무, s 눈, c 천 } 을 채운다 */
  put(x, z, yaw, fn, o = {}) {
    const y = (o.y ?? this.ground(x, z, o.r ?? 1.2)) + (o.up ?? 0);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(o.tx ?? 0, yaw, o.tz ?? 0, 'YXZ'));
    const m = new THREE.Matrix4().compose(new V3(x, y, z), q, ONE);
    const seed = 1000 + this.n++ * 13;
    const p = { b: new Sculpt(seed), s: new Sculpt(seed + 1), c: new Sculpt(seed + 2), r: rng(seed + 5), m: this.m };
    fn(p, y);
    this.mold.pour(p.b, { matrix: m, snow: o.snow ?? 0.62 });
    this.mold.pour(p.s, { matrix: m, snow: 1 });
    const top = o.hang ?? 2;
    this.mold.pour(p.c, { matrix: m, snow: 0.3, sway: (a, h) => clamp(((o.hangY ?? y + top) - h) / top) * (o.blow ?? 0.5) });
    return { x, y, z, m };
  }

  tall(x, z, h, wide = 1) {
    const i = Math.floor((x + HALF) / 2);
    const j = Math.floor((z + HALF) / 2);
    for (let b = -wide; b <= wide; b++) for (let a = -wide; a <= wide; a++) {
      const o = (j + b) * 2048 + i + a;
      this.cast[o] = Math.max(this.cast[o], Math.min(255, (h * 255) / 32));
    }
  }

  // ───────── 되풀이해 쓰는 조각 ─────────

  /** 벽 아래에 몰려 쌓인 눈 */
  berm(s, hw, hd, h = 0.42, w = 0.75) {
    const { r } = s;
    const T = this.m.snowT;
    const n = 14;
    const P = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * TAU;
      const c = Math.sign(Math.cos(a)) * Math.min(1, Math.abs(Math.cos(a)) * 1.42);
      const d = Math.sign(Math.sin(a)) * Math.min(1, Math.abs(Math.sin(a)) * 1.42);
      const k = 0.7 + r() * 0.7;
      P.push([[c * hw, h * k, d * hd], [c * (hw + w * k), -0.12, d * (hd + w * k)]]);
    }
    P[n] = P[0];
    for (let i = 0; i < n; i++) s.plate(T, P[i][1], P[i][0], P[i + 1][0], P[i + 1][1], { vary: 0.08 });
  }

  /** 지붕에 두껍게 얹힌 눈. 가장자리가 들쭉날쭉하다 */
  cap(s, w, d, e, t, o = {}) {
    const T = this.m.snowT;
    const n = o.n ?? 7;
    const over = o.over ?? 0.34;
    const th = o.thick ?? 0.17;
    for (const g of [-1, 1]) {
      const row = [];
      for (let i = 0; i <= n; i++) {
        const x = lerp(-w / 2 - 0.26, w / 2 + 0.26, i / n);
        const k = 0.62 + s.r() * 0.52;
        const zz = (d / 2 + over) * k;
        const f = zz / (d / 2);
        const y = t - (t - e) * f + th * (0.8 + s.r() * 0.5);
        const mz = zz * 0.5;
        row.push([[x, t + th * 0.95, 0], [x, t - (t - e) * (mz / (d / 2)) + th * 1.35, g * mz], [x, y, g * zz], [x, y - th * 1.5, g * (zz + 0.05)]]);
      }
      for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) {
        const A = row[i];
        const B = row[i + 1];
        if (g > 0) s.plate(T, A[j + 1], B[j + 1], B[j], A[j], { vary: 0.07 });
        else s.plate(T, B[j + 1], A[j + 1], A[j], B[j], { vary: 0.07 });
      }
    }
  }

  icicles(b, x0, x1, y, z, n) {
    for (let i = 0; i < n; i++) {
      const x = lerp(x0, x1, (i + b.r()) / n);
      const l = 0.12 + b.r() ** 2 * 0.5;
      b.tube(this.m.ice, [x, y - l, z], [x, y, z], 0.003, 4, { r1: 0.024, nu: 1, cell: 9 });
    }
  }

  jar(b, x, z, s = 1) {
    const { m } = this;
    b.loft(m.clay, [[-0.05, 0.3 * s, 0.3 * s, x, z], [0.16 * s, 0.5 * s, 0.5 * s, x, z], [0.36 * s, 0.54 * s, 0.54 * s, x, z], [0.56 * s, 0.4 * s, 0.4 * s, x, z], [0.61 * s, 0.42 * s, 0.42 * s, x, z]], { n: 8, k: 1, vary: 0.2 });
    b.loft(m.clay, [[0.6 * s, 0.47 * s, 0.47 * s, x, z], [0.66 * s, 0.3 * s, 0.3 * s, x, z]], { n: 8, k: 1, top: true, vary: 0.2 });
  }

  bucket(b, x, z, y = 0) {
    b.loft(this.m.plankN, [[y, 0.24, 0.24, x, z], [y + 0.27, 0.32, 0.32, x, z]], { n: 8, k: 1 });
    b.loft(this.m.snowT, [[y + 0.2, 0.28, 0.28, x, z], [y + 0.24, 0.05, 0.05, x, z]], { n: 8, k: 1, top: true });
  }

  crate(b, x, y, z, w, h, d) {
    b.box(this.m.plankB, x, y + h / 2, z, w, h, d, { cell: 2 });
  }

  woodpile(x, z, yaw, w = 2.2, h = 1.1) {
    this.put(x, z, yaw, ({ b, s, m }) => {
      b.box({ front: m.logs, back: m.logs, side: m.barkF, top: m.barkF }, 0, h / 2 - 0.1, 0, w, h + 0.2, 0.7, { us: 1.1, cell: 1.2 });
      for (const g of [-1, 1]) b.tube(m.barkF, [g * (w / 2 + 0.06), -0.4, 0], [g * (w / 2 + 0.1), h + 0.35, 0], 0.05, 5);
      this.cap(s, w - 0.3, 0.6, h, h + 0.04, { n: 5, over: 0.12, thick: 0.14 });
    });
    this.solids.box(x, z, w / 2, 0.4, yaw, this.ground(x, z), this.ground(x, z) + h + 0.1);
  }

  // ───────── 움막과 천막 ─────────

  shack(x, z, yaw, o = {}) {
    const { r } = this;
    const w = o.w ?? 4.5 + r() * 1.2;
    const d = o.d ?? 3.5 + r() * 0.6;
    const e = 1.95 + r() * 0.25;
    const t = e + 1.15 + r() * 0.35;
    const skin = o.wall ?? ['plank', 'plankB', 'mud', 'plank'][Math.floor(r() * 4)];
    const door = (r() - 0.5) * (w - 2);
    const at = this.put(x, z, yaw, ({ b, s, c, m, r: q }) => {
      const W = m[skin];
      const X = w / 2;
      const Z = d / 2;
      b.wall(W, -X, Z, X, Z, -0.6, e, { us: 1.7, vs: 1.9, cell: 1.4, holes: [[door + X - 0.45, door + X + 0.45, -0.6, 1.62]] });
      b.wall(W, X, Z, X, -Z, -0.6, e, { us: 1.7, vs: 1.9, cell: 1.4 });
      b.wall(W, X, -Z, -X, -Z, -0.6, e, { us: 1.7, vs: 1.9, cell: 1.4 });
      b.wall(W, -X, -Z, -X, Z, -0.6, e, { us: 1.7, vs: 1.9, cell: 1.4 });
      for (const g of [-1, 1]) b.tri(m.plankB, [g * X, e, g * Z], [g * X, e, -g * Z], [g * X, t, 0], [0, 0], [1.6, 0], [0.8, 0.6], 0.85);
      // 문간의 어둠과 거적
      b.quad(m.dark, [door - 0.48, -0.3, Z - 0.3], [door + 0.48, -0.3, Z - 0.3], [door + 0.48, 1.62, Z - 0.3], [door - 0.48, 1.62, Z - 0.3]);
      c.quad(m[['ragInk', 'ragAsh', 'ragRed'][Math.floor(q() * 3)]], [door - 0.5, 0.12, Z + 0.05], [door + 0.36, 0.1, Z + 0.1], [door + 0.5, 1.68, Z + 0.03], [door - 0.5, 1.68, Z + 0.03], { cell: 0.5 });
      for (const [gx, gz] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) b.tube(m.barkF, [gx * X, -0.6, gz * Z], [gx * (X - 0.02), e + 0.1, gz * (Z - 0.02)], 0.075, 5, { r1: 0.06 });
      b.box(m.plankB, door, 1.68, Z + 0.03, 1.15, 0.1, 0.12, { cell: 2 });
      // 바람 드는 자리마다 덧댄 거적과 널
      for (let i = 0; i < 3; i++) {
        const k = [m.tentA, m.tentB, m.plankN, m.ragRed][Math.floor(q() * 4)];
        const px = (q() - 0.5) * (w - 1);
        if (Math.abs(px - door) < 0.85) continue;
        const py = 0.4 + q() * 0.7;
        b.quad(k, [px - 0.34, py - 0.02, Z + 0.035], [px + 0.36, py + 0.05, Z + 0.035], [px + 0.33, py + 0.66, Z + 0.035], [px - 0.36, py + 0.6, Z + 0.035], { cell: 1 });
      }
      for (const g of [-1, 1]) b.quad(q() < 0.5 ? m.tentA : m.tentB, [g * (X + 0.03), 0.2, g * 0.8], [g * (X + 0.03), 0.26, -g * 0.3], [g * (X + 0.03), 1.3, -g * 0.24], [g * (X + 0.03), 1.24, g * 0.74], { cell: 1 });
      // 이엉. 두 겹으로 처져 있다
      const sl = (t - e) / Z;
      for (const g of [-1, 1]) {
        const E = (over, up, y0) => {
          const zz = Z + over;
          const ye = t - sl * zz + up;
          const a = [-g * (X + 0.32), ye - 0.1 * q(), g * zz];
          const f = [g * (X + 0.32), ye - 0.1 * q(), g * zz];
          b.quad(m.thatch, a, f, [g * (X + 0.32), t - sl * y0 + up, g * y0], [-g * (X + 0.32), t - sl * y0 + up, g * y0], { uv: [0, 0, 3, 1], cell: 0.9 });
        };
        E(0.55, 0.05, 0);
        E(-0.3, 0.12, 0);
      }
      b.tube(m.straw, [-X - 0.36, t + 0.1, 0], [X + 0.36, t + 0.1, 0], 0.11, 6, { vs: 1 });
      // 새끼줄에 돌을 매달아 지붕을 누른다
      for (let i = 0; i < 4; i++) {
        const px = lerp(-X + 0.2, X - 0.2, (i + 0.3 + q() * 0.4) / 4);
        for (const g of [-1, 1]) {
          const zz = g * (Z + 0.5);
          b.tube(m.oRope, [px, t - sl * (Z + 0.5) + 0.12, zz], [px, t + 0.2, 0], 0.016, 3, { cell: 9 });
          b.loft(m.stoneP, [[t - sl * (Z + 0.5) - 0.32, 0.1, 0.1, px, zz], [t - sl * (Z + 0.5) - 0.22, 0.2, 0.17, px, zz], [t - sl * (Z + 0.5) - 0.1, 0.1, 0.1, px, zz]], { n: 5, top: true, bottom: true, jit: 0.02 });
        }
      }
      this.cap(s, w, d, e, t + 0.1);
      this.berm(s, X, Z);
      this.icicles(b, -X, X, t - sl * (Z + 0.5) + 0.02, Z + 0.52, 7);
      // 연기 구멍
      if (o.smoke) b.loft(m.clay, [[t - 0.5, 0.26, 0.26, X * 0.5, -Z * 0.4], [t + 0.45, 0.24, 0.24, X * 0.5, -Z * 0.4]], { n: 6, k: 1 });
      // 문 옆 살림
      if (q() < 0.7) this.jar(b, door + (door > 0 ? -1.2 : 1.2), Z + 0.45, 0.8 + q() * 0.4);
      if (q() < 0.6) this.bucket(b, door + (door > 0 ? -0.75 : 0.75), Z + 0.35);
      if (q() < 0.6) for (let i = 0; i < 3; i++) b.tube(m.barkF, [X + 0.5 + i * 0.12, -0.1, -Z * 0.5 + i * 0.2], [X + 0.08, 1.7 + q() * 0.4, -Z * 0.4 + i * 0.24], 0.035, 4);
    }, { r: 2, hang: 1.6, blow: 0.35 });
    this.solids.box(x, z, w / 2, d / 2, yaw, at.y - 1, at.y + e + 0.1, at.y + t + 0.2, { over: 0.4 });
    this.tall(x, z, 2.4, 0);
    if (o.smoke) {
      const p = new V3(w / 4, t + 0.5, -d / 5).applyMatrix4(at.m);
      this.smokes.push([p.x, p.y, p.z, 0.8]);
    }
    if (o.light) {
      const p = new V3(door, 0.9, d / 2 + 0.5).applyMatrix4(at.m);
      this.fires.push({ x: p.x, y: p.y, z: p.z, r: 5.5, c: [2.2, 0.95, 0.3], flame: 0 });
    }
    return at;
  }

  tent(x, z, yaw, o = {}) {
    const { r } = this;
    const w = o.w ?? 2.5 + r() * 0.6;
    const l = o.l ?? 3.0 + r() * 0.8;
    const h = o.h ?? 1.6 + r() * 0.35;
    const K = o.mat ?? (r() < 0.55 ? 'tentA' : 'tentB');
    const at = this.put(x, z, yaw, ({ b, s, c, m, r: q }) => {
      const T = m[K];
      const L = l / 2;
      b.tube(m.barkF, [0, h + 0.02, -L - 0.25], [0, h + 0.05, L + 0.3], 0.04, 5);
      for (const g of [-1, 1]) {
        b.tube(m.barkF, [-w * 0.5, -0.3, g * L], [0.12, h + 0.3, g * L], 0.04, 5).tube(m.barkF, [w * 0.5, -0.3, g * L], [-0.12, h + 0.3, g * L], 0.04, 5);
        // 처진 자락
        const n = 4;
        const P = [];
        for (let i = 0; i <= n; i++) {
          const zz = lerp(-L, L, i / n);
          const sag = Math.sin((i / n) * Math.PI) * 0.14;
          P.push([[0, h - sag * 0.4, zz], [g * w * 0.24, h * 0.5 - 0.1 - sag * 0.6 + q() * 0.06, zz], [g * w * 0.55, -0.1, zz + (q() - 0.5) * 0.1]]);
        }
        for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) {
          const A = P[i];
          const B = P[i + 1];
          const uv = [[i / n * 1.6, 1 - (j + 1) / 2], [(i + 1) / n * 1.6, 1 - (j + 1) / 2], [(i + 1) / n * 1.6, 1 - j / 2], [i / n * 1.6, 1 - j / 2]];
          if (g < 0) b.plate(T, A[j + 1], B[j + 1], B[j], A[j], { uv, vary: 0.2 });
          else b.plate(T, B[j + 1], A[j + 1], A[j], B[j], { uv: [uv[1], uv[0], uv[3], uv[2]], vary: 0.2 });
        }
        for (let i = 0; i < 3; i++) {
          const zz = lerp(-L, L, i / 2);
          b.tube(m.oRope, [g * (w * 0.55 + 0.75), -0.05, zz], [g * w * 0.24, h * 0.5 - 0.08, zz], 0.012, 3, { cell: 9 });
        }
      }
      b.tri(T, [w * 0.52, -0.1, -L + 0.02], [-w * 0.52, -0.1, -L + 0.02], [0, h, -L + 0.02], [0, 0], [1, 0], [0.5, 1], 0.8);
      b.tri(m.dark, [-w * 0.46, -0.1, L - 0.5], [w * 0.46, -0.1, L - 0.5], [0, h * 0.94, L - 0.5], [0, 0], [1, 0], [0.5, 1]);
      c.tri(T, [-w * 0.54, -0.05, L], [-w * 0.1, 0.05, L + 0.18], [0, h, L], [0, 0], [0.45, 0], [0.5, 1], 0.95).tri(T, [w * 0.24, 0.0, L + 0.3], [w * 0.54, -0.05, L], [0, h, L], [0.7, 0], [1, 0], [0.5, 1], 1.05);
      if (!o.clean) for (const g of [-1, 1]) for (let i = 0; i < 4; i++) {
        const za = lerp(-L, L, i / 4);
        const zb = lerp(-L, L, (i + 1) / 4);
        const ka = w * (0.1 + q() * 0.12);
        const kb = w * (0.1 + q() * 0.12);
        const P = (k, zz) => [g * k, h + 0.1 - (k / (w * 0.24)) * (h * 0.5 + 0.1), zz];
        const A = [0, h + 0.13, za];
        const B = [0, h + 0.13, zb];
        if (g > 0) s.plate(m.snowT, P(ka, za), P(kb, zb), B, A, { vary: 0.06 });
        else s.plate(m.snowT, P(kb, zb), P(ka, za), A, B, { vary: 0.06 });
      }
      this.berm(s, w * 0.42, L * 0.96, o.clean ? 0.12 : 0.34, 0.6);
    }, { r: 1.6, hang: h, blow: 0.4 });
    this.solids.box(x, z, w * 0.3, l / 2, yaw, at.y - 1, at.y + h * 0.7, at.y + h * 0.7, { walk: false });
    return at;
  }

  /** 두 자리 사이에 걸어 둔 줄. 천을 넌다 */
  line(x0, z0, x1, z1, cloths, h = 2.1, o = {}) {
    const yaw = Math.atan2(x1 - x0, z1 - z0) - Math.PI / 2;
    const L = Math.hypot(x1 - x0, z1 - z0);
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const y0 = this.ground(x0, z0);
    const y1 = this.ground(x1, z1);
    const y = Math.min(y0, y1);
    this.put(cx, cz, yaw, ({ b, c, m, r }) => {
      const a = [-L / 2, y0 - y + h, 0];
      const e = [L / 2, y1 - y + h, 0];
      if (!o.bare) for (const [p, yy] of [[a, y0 - y], [e, y1 - y]]) b.tube(m.barkF, [p[0], yy - 0.5, 0], [p[0], p[1] + 0.12, 0], 0.055, 5, { r1: 0.04 });
      const sag = o.sag ?? L * 0.05;
      const pt = (t) => [lerp(a[0], e[0], t), lerp(a[1], e[1], t) - Math.sin(t * Math.PI) * sag, 0];
      for (let i = 0; i < 6; i++) b.tube(m.oRope, pt(i / 6), pt((i + 1) / 6), 0.014, 3, { cell: 9 });
      const n = cloths.length;
      cloths.forEach((k, i) => {
        const t = (i + 0.5) / n;
        const p = pt(t);
        const w = (o.w ?? 0.8) * (0.8 + r() * 0.5);
        const hh = (o.len ?? 0.95) * (0.75 + r() * 0.5);
        c.quad(m[k], [p[0] - w / 2, p[1] - hh, 0.02], [p[0] + w / 2, p[1] - hh, -0.02], [p[0] + w / 2, p[1] + 0.01, 0], [p[0] - w / 2, p[1] + 0.01, 0], { cell: 0.4 });
      });
    }, { y, hangY: y + h, hang: o.len ?? 1.1, blow: o.blow ?? 0.8 });
  }

  pole(x, z, h, cloth, w, len, o = {}) {
    const at = this.put(x, z, o.yaw ?? 0, ({ b, c, m }) => {
      b.tube(m[o.wood ?? 'barkF'], [0, -0.6, 0], [0, h, 0], 0.085, 6, { r1: 0.05 });
      b.tube(m[o.wood ?? 'barkF'], [-0.12, h - 0.18, 0], [w + 0.1, h - 0.14, 0], 0.035, 5);
      c.quad(m[cloth], [0.06, h - 0.2 - len, 0], [w, h - 0.2 - len, 0], [w, h - 0.18, 0], [0.06, h - 0.18, 0], { cell: 0.45 });
    }, { tx: o.tx ?? 0, tz: o.tz ?? 0, hang: len, hangY: this.ground(x, z, 1.2) + h, blow: o.blow ?? 1 });
    this.solids.trunk(x, z, 0.09, at.y + h);
    return at;
  }

  stool(x, z, s = 1, y) {
    this.put(x, z, this.r() * TAU, ({ b, m }) => b.loft(m.barkF, [[-0.1, 0.4 * s, 0.4 * s], [0.42, 0.38 * s, 0.38 * s]], { n: 7, k: 1, top: true, capMat: m.plankN }), { r: 0.3, y: y ? this.hallY : undefined, snow: 0.2 });
  }

  bench(x, z, yaw, l = 2) {
    this.put(x, z, yaw, ({ b, m }) => {
      b.tube(m.barkF, [-l / 2, 0.24, 0], [l / 2, 0.27, 0], 0.17, 8);
      b.disc(m.ring, [-l / 2, 0.24, 0], [-1, 0, 0], 0.17, 8).disc(m.ring, [l / 2, 0.27, 0], [1, 0, 0], 0.17, 8);
    }, { r: 0.6 });
  }

  brazier(x, z, o = {}) {
    const at = this.put(x, z, 0, ({ b, m }) => {
      for (let i = 0; i < 3; i++) b.tube(m.oIron, [Math.cos(i * 2.09) * 0.32, -0.1, Math.sin(i * 2.09) * 0.32], [Math.cos(i * 2.09) * 0.2, 0.62, Math.sin(i * 2.09) * 0.2], 0.025, 4);
      b.loft(m.oIron, [[0.5, 0.3, 0.3], [0.66, 0.6, 0.6], [0.82, 0.68, 0.68]], { n: 8, k: 1 });
      b.loft(m.coal, [[0.7, 0.58, 0.58], [0.79, 0.1, 0.1]], { n: 8, k: 1, top: true, jit: 0.03 });
    }, { r: 0.4, snow: 0.2 });
    this.fires.push({ x, y: at.y + 0.95, z, r: o.r ?? 9, c: o.c ?? [3.4, 1.5, 0.5], flame: o.flame ?? 0.75 });
    this.solids.trunk(x, z, 0.32, at.y + 0.9);
  }

  // ───────── 마당 ─────────

  yard() {
    const { r } = this;
    // 가마솥을 가운데 두고 두 겹으로 둘러앉은 움막들. 벼랑 쪽만 비워 두었다
    const deg = Math.PI / 180;
    [[-114, 16.5], [-84, 15], [-54, 16], [-24, 15.5], [10, 15.5], [40, 16.5], [71, 15.5], [101, 16.5]].forEach(([g, d], i) => {
      const [x, z] = around(g, d);
      this.shack(x, z, -g * deg + (r() - 0.5) * 0.3, { smoke: i % 3 === 0, light: i % 2 === 0 });
    });
    [[-101, 27.5], [-81, 26], [-61, 28], [-42, 26.5], [-20, 28], [0, 26], [19, 27.5], [39, 28.5], [60, 27], [82, 28]].forEach(([g, d], i) => {
      const [x, z] = around(g, d);
      this.shack(x, z, -g * deg + (r() - 0.5) * 0.4, { smoke: i % 3 === 1, light: i % 3 === 0 });
    });
    TENTS.forEach(([g, d]) => {
      const [x, z] = around(g, d);
      this.tent(x, z, -g * deg + (r() - 0.5) * 0.4);
    });

    // 온 마을이 나눠 먹는 가마솥
    const [fx, fz] = SPOT.fire;
    const F = this.put(fx, fz, 0.2, ({ b, s, c, m }) => {
      for (const [x, z] of [[-2, -1.7], [2, -1.7], [2, 1.7], [-2, 1.7]]) b.tube(m.barkF, [x, -0.6, z], [x * 0.96, 2.5 + (z < 0 ? 0.35 : 0), z * 0.96], 0.08, 6);
      const P = (x, z) => [x, 2.5 + (z < 0 ? 0.35 : 0) + 0.04 - (x === 0 ? 0.2 : 0), z];
      for (const [x0, x1] of [[-2.3, 0], [0, 2.3]]) b.quad(m.tentA, P(x0, 2.1), P(x1, 2.1), P(x1, -2.1), P(x0, -2.1), { cell: 1.2, uv: [0, 0, 1, 1.6] });
      c.quad(m.ragInk, [-2.2, 1.75, -2.12], [2.2, 1.8, -2.12], [2.2, 2.9, -2.1], [-2.2, 2.9, -2.1], { uv: [0, 0, 3, 1], cell: 0.7 });
      s.quad(m.snowT, [-2.2, 2.75, 1.2], [-0.1, 2.52, 1.4], [-0.1, 2.88, -2.05], [-2.2, 3.0, -2.05], { cell: 1.2 }).quad(m.snowT, [0.2, 2.5, 1.0], [2.2, 2.72, 1.5], [2.2, 3.0, -2.05], [0.2, 2.88, -2.05], { cell: 1.2 });
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * TAU;
        b.loft(m.stoneP, [[-0.1, 0.4, 0.4, Math.cos(a) * 0.72, Math.sin(a) * 0.72], [0.26, 0.42, 0.36, Math.cos(a) * 0.72, Math.sin(a) * 0.72], [0.38, 0.2, 0.2, Math.cos(a) * 0.7, Math.sin(a) * 0.7]], { n: 5, top: true, jit: 0.04 });
      }
      b.loft(m.coal, [[0.02, 1.1, 1.1], [0.2, 0.3, 0.3]], { n: 8, k: 1, top: true, jit: 0.05 });
      b.loft(m.oIron, [[0.34, 0.5, 0.5], [0.48, 1.05, 1.05], [0.78, 1.34, 1.34], [0.98, 1.28, 1.28], [1.0, 1.46, 1.46], [1.04, 1.46, 1.46]], { n: 12, k: 1 });
      b.loft(m.stew, [[0.92, 1.22, 1.22], [0.93, 0.05, 0.05]], { n: 10, k: 1, top: true });
      b.tube(m.plankN, [0.3, 0.9, 0.2], [0.78, 1.62, 0.5], 0.022, 4);
      this.crate(b, -1.6, 0, -1.2, 0.8, 0.6, 0.6);
      this.jar(b, 1.5, -1.25, 1.1);
      this.jar(b, 0.9, -1.45, 0.85);
      this.bucket(b, -1.5, 0.1);
    }, { snow: 0.2, hang: 1, blow: 0.5, r: 2.4 });
    this.fires.push({ x: fx, y: F.y + 0.55, z: fz, r: 15, c: [5.2, 2.2, 0.7], flame: 1.1, wide: 1.6 });
    this.smokes.push([fx, F.y + 2.9, fz, 1.5]);
    this.solids.trunk(fx, fz, 0.72, F.y + 1.05);
    for (const [x, z, a, l] of [[191.4, -204, 0.9, 2.2], [201.62, -208.6, 1.5, 2.0], [196.4, -201.6, 0.05, 2.2], [191.6, -211.4, 2.3, 1.8]]) this.bench(x, z, a, l);

    const pile = (g, d, yaw, w, h) => this.woodpile(...around(g, d), yaw, w, h);
    pile(55, 9.4, -0.9, 3.4, 1.35);
    pile(-39, 21, 0.7);
    pile(26, 21.5, -0.4);
    pile(-98, 21, 1.7);
    pile(92, 22, -1.5, 2.6);
    // 장작 패는 자리
    this.put(...SPOT.chop, 0, ({ b, m }) => {
      b.loft(m.barkF, [[-0.2, 0.62, 0.62], [0.42, 0.58, 0.58]], { n: 8, k: 1, top: true, capMat: m.plankN });
      for (let i = 0; i < 9; i++) {
        const a = b.r() * TAU;
        const d = 0.7 + b.r() * 1.2;
        b.box(m.plankN, Math.cos(a) * d, 0.05, Math.sin(a) * d, 0.12, 0.1, 0.4, { cell: 2 });
      }
    });
    this.solids.trunk(...SPOT.chop, 0.3, this.ground(...SPOT.chop) + 0.42);

    // 눈을 녹여 물을 얻는 솥과 장독
    this.put(...SPOT.jars, 0.1, ({ b, m }) => {
      for (let i = 0; i < 6; i++) this.jar(b, (i % 3) * 0.72 - 0.7, Math.floor(i / 3) * 0.74, 0.85 + b.r() * 0.45);
    });
    this.solids.box(SPOT.jars[0], SPOT.jars[1] + 0.4, 1.2, 0.8, 0.1, this.ground(...SPOT.jars), this.ground(...SPOT.jars) + 0.75);
    this.put(...SPOT.sled, 0.9, ({ b, m }) => {
      // 부서진 썰매와 짐
      for (const g of [-1, 1]) b.box(m.plankN, g * 0.42, 0.12, 0, 0.07, 0.12, 2.3, { cell: 3 }).tube(m.plankN, [g * 0.42, 0.12, 1.1], [g * 0.42, 0.5, 1.5], 0.035, 4);
      for (let i = 0; i < 5; i++) b.box(m.plankB, 0, 0.22, -0.9 + i * 0.44, 1.0, 0.05, 0.3, { cell: 3 });
      b.box(m.tentA, 0, 0.5, -0.3, 0.8, 0.5, 1.1, { cell: 1 }).tube(m.oRope, [-0.44, 0.24, -0.3], [0.44, 0.78, -0.3], 0.018, 3);
    });

    // 빨랫줄과 붉은 헝겊
    this.line(...around(110, 21), ...around(96, 30), ['ragAsh', 'tentB', 'ragBlue', 'ragAsh', 'ragInk', 'tentB']);
    this.line(...around(-118, 22), ...around(-108, 31), ['ragInk', 'ragAsh', 'ragRed', 'tentB', 'ragBlue']);
    this.line(...around(-12, 19.5), ...around(8, 20.5), ['ragAsh', 'ragBlue', 'ragAsh', 'ragInk']);
    this.forge();
    this.flight(286, -229, -251, 4.8);
    // 벼랑으로 가는 길을 알리는 말뚝
    for (let i = 0; i < 7; i++) this.pole(199 + (i % 2 ? 3.4 : -3.4) + i * 0.7, -168 + i * 6.6, 1.7, 'ragRed', 0.42, 0.62, { tz: (r() - 0.5) * 0.3, tx: (r() - 0.5) * 0.2 });
    const flags = (n) => Array.from({ length: n }, (_, i) => ['ragRed', 'ragInk', 'ragAsh'][i % 3]);
    const small = { w: 0.34, len: 0.42, sag: 1.1, blow: 1, bare: true };
    this.pole(187, -174, 7.6, 'banner', 1.9, 3.3, { tz: 0.12, tx: -0.05 });
    this.pole(209, -173, 7.0, 'banner', 1.8, 3.1, { tz: -0.1, yaw: 0.3 });
    this.pole(163, -216, 5.6, 'ragRed', 0.9, 2.4, { tz: 0.08 });
    this.pole(230, -214, 5.8, 'ragInk', 0.9, 2.5, { tz: -0.06 });
    this.line(187, -174, 209, -173, flags(14), 6.2, { ...small, sag: 1.5 });
    this.line(187, -174, 163, -216, flags(22), 5.2, { ...small, sag: 2.2 });
    this.line(209, -173, 230, -214, flags(20), 5.2, { ...small, sag: 2.2 });

    // 허물어진 돌담
    for (const [x, z, a, n] of [[160, -186, 0.6, 5], [226, -180, -0.5, 6], [170, -240, 0.3, 5], [264, -228, 0.1, 6]]) this.put(x, z, a, ({ b, m }) => {
      for (let i = 0; i < n; i++) {
        const h = 0.3 + b.r() * 0.9;
        b.box(m.stone, i * 1.05 - n / 2, h / 2 - 0.15, (b.r() - 0.5) * 0.2, 1.05, h + 0.3, 0.56, { us: 1.4, cell: 1.4 });
      }
    }, { r: 2 });
  }

  // ───────── 무너진 대전 ─────────

  hall() {
    const [cx, cz] = SPOT.hall;
    const y0 = this.ground(cx, cz, 13);
    const H = 1.5;
    const W = 27;
    const D = 17;
    const at = this.put(cx, cz, 0, ({ b, s, c, m, r }) => {
      b.box({ side: m.stone, top: m.stone, bottom: null }, 0, H / 2 - 0.8, 0, W, H + 1.6, D, { us: 3, cell: 2.6 });
      for (let i = 0; i < 4; i++) b.box({ side: m.stone, top: m.stone, bottom: null }, 0, (H - 0.36 * (i + 1)) / 2 - 0.4, D / 2 + 0.3 + i * 0.6, 8, H - 0.36 * (i + 1) + 0.8, 0.62, { us: 3, cell: 2.6 });
      // 기둥. 온전한 것은 절반도 남지 않았다
      const col = [[-11.4, -6.6, 7.2], [-6.8, -6.6, 7.2], [-2.3, -6.6, 7.2], [2.3, -6.6, 7.2], [6.8, -6.6, 5.0], [11.4, -6.6, 2.2], [-11.4, 0, 7.2], [11.4, 0, 1.2], [-11.4, 6.6, 6.4], [-6.8, 6.6, 7.2], [-2.3, 6.6, 3.1], [2.3, 6.6, 4.4], [6.8, 6.6, 1.0], [11.4, 6.6, 2.7]];
      for (const [x, z, h] of col) {
        b.loft(m.stoneP, [[H, 1.2, 1.2, x, z], [H + 0.3, 1.0, 1.0, x, z]], { n: 8, k: 1, top: true });
        b.tube(m.lacquer, [x, H + 0.28, z], [x + (r() - 0.5) * 0.12, H + h, z + (r() - 0.5) * 0.12], 0.4, 8, { r1: 0.36, vs: 2.4 });
        if (h < 7) b.tube(m.char, [x, H + h - 0.1, z], [x + 0.14, H + h + 0.55, z + 0.05], 0.3, 6, { r1: 0.03 });
        this.solids.trunk(cx + x, cz + z, 0.42, y0 + H + h);
      }
      // 남은 지붕: 북서쪽 절반이 간신히 걸려 있다
      const E = H + 7.2;
      const beam = (p, q, k = m.lacquer, rad = 0.24) => b.tube(k, p, q, rad, 6, { vs: 2.4 });
      beam([-13, E, -6.6], [3.4, E, -6.6]);
      beam([-13, E, 6.6], [-6, E - 0.1, 6.6]);
      beam([-11.4, E, -7.6], [-11.4, E, 7.6]);
      beam([-6.8, E, -7.6], [-6.8, E, 7.4]);
      beam([-2.3, E, -7.6], [-2.3, E - 0.4, 1.8], m.char);
      beam([-13, E + 3.9, 0], [0.6, E + 3.7, 0]);
      beam([-6.8, E, 0], [-6.8, E + 3.9, 0]);
      beam([-11.4, E, 0], [-11.4, E + 3.9, 0]);
      const roof = (u, v) => {
        // u -1..1 앞뒤, v 0..1 왼쪽에서 오른쪽
        const a = Math.abs(u);
        const x = lerp(-15.2, 4.4, v);
        const lift = Math.max(0, a - 0.62) * 2.3 + Math.max(0, 0.16 - v) * 5 * a;
        return [x, E + 4.25 - 4.7 * a ** 0.8 + lift + (v > 0.7 ? -(v - 0.7) * 2.6 : 0), u * 9.8];
      };
      const nu = 12;
      const nv = 14;
      for (let j = 0; j < nu; j++) for (let i = 0; i < nv; i++) {
        const u0 = (j / nu) * 2 - 1;
        const u1 = ((j + 1) / nu) * 2 - 1;
        const v0 = i / nv;
        const v1 = (i + 1) / nv;
        const front = (u0 + u1) / 2 > 0;
        // 뚫린 자리
        const gone = Math.hypot((v0 - 0.52) * 2.4, (u0 - 0.36) * 1.5) < 0.42 || (front && v0 > 0.5) || (v0 > 0.78 && r() < 0.62) || (Math.hypot((v0 - 0.3) * 3, (u0 + 0.55) * 2) < 0.24);
        if (gone) continue;
        const A = roof(u0, v0);
        const B = roof(u0, v1);
        const C = roof(u1, v1);
        const G = roof(u1, v0);
        b.plate(m.tile, front ? G : B, front ? C : A, front ? B : G, front ? A : C, { uv: [[v0 * 7, 0], [v1 * 7, 0], [v1 * 7, 0.8], [v0 * 7, 0.8]], vary: 0.16 });
        if (r() < 0.86) {
          const up = (p) => [p[0], p[1] + 0.24, p[2]];
          s.plate(m.snowT, front ? up(G) : up(B), front ? up(C) : up(A), front ? up(B) : up(G), front ? up(A) : up(C), { vary: 0.07 });
        }
      }
      b.tube(m.tile, [-15.6, E + 5.2, 0], [-13.6, E + 4.7, 0], 0.4, 6, { r1: 0.36 }).tube(m.tile, [-13.6, E + 4.6, 0], [0.4, E + 4.3, 0], 0.36, 6, { vs: 1 });
      for (let i = 0; i < 12; i++) {
        const x = -14 + i * 1.3;
        b.tube(m.plankB, [x, E + 3.6, 0.4], [x, E - 0.2, 8.6], 0.07, 4);
        b.tube(m.plankB, [x, E + 3.6, -0.4], [x, E - 0.2, -8.6], 0.07, 4);
      }
      // 뒷벽과 무너진 들보
      b.wall(m.plankB, 4.4, -7.2, -13, -7.2, H, H + 6.4, { us: 2.6, vs: 2.6, cell: 2.4, holes: [[5.2, 7.6, H + 1.8, H + 4.4]] });
      b.wall(m.plankB, -13, -7.2, -13, 1.5, H, H + 5.4, { us: 2.6, vs: 2.6, cell: 2.4 });
      for (const [a, e, k] of [[[4, H + 0.3, -3], [10.6, H + 3.6, 1.6], 0.26], [[1.5, H + 0.2, 4.6], [9.4, H + 0.5, 3.0], 0.28], [[8.6, H + 0.2, -5], [13.8, H - 0.9, 2.6], 0.26], [[-1.6, H + 0.2, 3.4], [2.0, H + 4.4, 6.2], 0.2]]) beam(a, e, m.char, k);
      for (let i = 0; i < 26; i++) {
        const x = -2 + r() * 14;
        const z = -6 + r() * 13;
        b.box(r() < 0.5 ? m.tile : m.char, x, H + 0.08, z, 0.4 + r() * 0.9, 0.12 + r() * 0.2, 0.3 + r() * 0.5, { cell: 3 });
      }
      // 지붕이 없는 쪽에 들이친 눈
      const pile = (x, z, w, d, h) => s.loft(m.snowT, [[H - 0.05, w, d, x, z], [H + h * 0.6, w * 0.7, d * 0.66, x, z], [H + h, w * 0.24, d * 0.2, x, z]], { n: 9, k: 0.95, top: true, jit: 0.16 });
      pile(9, -3.6, 8, 7, 1.3);
      pile(5.6, 3.4, 6.4, 5, 0.7);
      pile(11.6, 5.6, 4, 4.6, 0.9);
      pile(-1, 7.2, 5, 2.4, 0.5);
      // 머리 잃은 천마상
      const S = m.stoneP;
      b.box({ side: m.stone, top: m.stone, bottom: null }, -3.4, H + 0.55, -4.4, 5.4, 1.1, 3.8, { us: 2.4, cell: 2 });
      const Y = H + 1.1;
      b.loft(S, [[Y, 4.4, 3.0, -3.4, -4.2], [Y + 0.7, 4.2, 2.8, -3.4, -4.3], [Y + 1.15, 2.6, 2.0, -3.4, -4.7]], { n: 10, k: 0.8, jit: 0.06, top: true });
      b.loft(S, [[Y + 0.9, 2.1, 1.5, -3.4, -4.7], [Y + 2.2, 2.3, 1.5, -3.4, -4.75], [Y + 3.1, 2.7, 1.4, -3.4, -4.75], [Y + 3.6, 1.6, 1.0, -3.4, -4.75], [Y + 3.85, 0.7, 0.7, -3.4, -4.72]], { n: 9, k: 0.78, jit: 0.07, top: true });
      b.tube(S, [-4.8, Y + 1.1, -3.3], [-4.7, Y + 3.0, -4.7], 0.28, 7, { r1: 0.36 }).tube(S, [-3.7, Y + 0.95, -2.9], [-4.8, Y + 1.15, -3.3], 0.2, 6, { r1: 0.28 });
      b.tube(S, [-2.0, Y + 2.1, -4.4], [-2.1, Y + 3.0, -4.7], 0.24, 7, { r1: 0.36, capStart: true });
      s.loft(m.snowT, [[Y + 3.7, 1.5, 0.96, -3.4, -4.75], [Y + 3.98, 0.4, 0.3, -3.4, -4.75]], { n: 8, top: true, jit: 0.05 });
      // 바닥에 구르는 머리
      const hd = new Sculpt(77);
      hd.head(m.faceStone, S, { s: 5.6, bald: true, nose: 0.9 });
      const M = new THREE.Matrix4().compose(new V3(cx + 0.4, y0 + H + 0.5, cz - 1.0), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.75, 0.5, 0.42, 'YXZ')), ONE);
      this.mold.pour(hd, { matrix: M, snow: 0.7 });
      // 찢긴 휘장
      for (const x of [-9.1, -4.5, 0]) c.quad(m.ragRed, [x - 1.1, E - 4.4, -6.3], [x + 1.1, E - 4.2, -6.3], [x + 1.1, E - 0.1, -6.3], [x - 1.1, E - 0.1, -6.3], { cell: 0.8 });
      c.quad(m.banner, [-10.2, E - 3.6, 6.7], [-8.0, E - 3.5, 6.75], [-8.0, E - 0.1, 6.7], [-10.2, E - 0.1, 6.7], { cell: 0.7 });
      this.berm(s, W / 2, D / 2, 0.8, 1.6);
    }, { y: y0, hang: 4.2, hangY: y0 + 8.7, blow: 0.55, snow: 0.8 });
    this.hallY = y0 + H;
    this.solids.box(cx, cz, W / 2, D / 2, 0, y0 - 2, y0 + H);
    for (let i = 0; i < 4; i++) this.solids.box(cx, cz + D / 2 + 0.3 + i * 0.6, 4, 0.32, 0, y0 - 2, y0 + H - 0.36 * (i + 1));
    this.solids.box(cx - 3.4, cz - 4.4, 2.7, 1.9, 0, y0, y0 + H + 4.6, y0 + H + 4.6, { walk: false });
    this.solids.box(cx - 4.3, cz - 7.2, 8.7, 0.12, 0, y0, y0 + H + 6.2, y0 + H + 6.2, { walk: false });
    this.solids.box(cx - 13, cz - 2.8, 0.12, 4.3, 0, y0, y0 + H + 5.2, y0 + H + 5.2, { walk: false });
    for (let i = -4; i <= 0; i++) this.tall(cx + i * 3 + 1, cz - 4, 11, 1);
    this.tall(cx - 9, cz + 3, 10, 1);
    // 꺼져 가는 성화
    const [hx, hz] = SPOT.flame;
    this.put(hx - 3.4, hz, 0, ({ b, m }) => {
      b.loft(m.stoneP, [[0, 1.2, 1.2], [0.3, 1.0, 1.0]], { n: 8, k: 1, top: true });
      for (let i = 0; i < 3; i++) b.tube(m.oIron, [Math.cos(i * 2.09 + 0.5) * 0.44, 0.28, Math.sin(i * 2.09 + 0.5) * 0.44], [Math.cos(i * 2.09 + 0.5) * 0.3, 1.1, Math.sin(i * 2.09 + 0.5) * 0.3], 0.05, 5);
      b.loft(m.oIron, [[0.9, 0.5, 0.5], [1.1, 1.0, 1.0], [1.4, 1.3, 1.3], [1.46, 1.42, 1.42]], { n: 10, k: 1 });
      b.loft(m.coal, [[1.3, 1.1, 1.1], [1.4, 0.2, 0.2]], { n: 8, k: 1, top: true, jit: 0.04 });
    }, { y: this.hallY, snow: 0.1 });
    this.fires.push({ x: hx - 3.4, y: this.hallY + 1.6, z: hz, r: 13, c: [4.2, 1.2, 0.42], flame: 0.7, holy: true });
    this.solids.trunk(hx - 3.4, hz, 0.62, this.hallY + 1.5);
    // 대전으로 오르는 길의 깃대
    this.pole(268, -247, 7, 'banner', 1.8, 3.4, { tz: -0.2 });
    this.pole(308, -250, 5.4, 'ragRed', 1.0, 2.6, { tz: 0.14 });
    this.line(268, -247, 308, -250, Array.from({ length: 18 }, (_, i) => ['ragRed', 'ragInk'][i % 2]), 5.0, { w: 0.34, len: 0.42, sag: 2, blow: 1, bare: true });
  }

  /** 못과 솥만 만드는 대장간 */
  forge() {
    const [x, z] = SPOT.forge;
    const yaw = -(118 * Math.PI) / 180;
    const at = this.put(x, z, yaw, ({ b, s, m, r }) => {
      for (const [a, c, h] of [[-1.9, -1.4, 2.7], [1.9, -1.4, 2.7], [1.9, 1.5, 2.1], [-1.9, 1.5, 2.1]]) b.tube(m.barkF, [a, -0.6, c], [a, h, c], 0.09, 6);
      b.quad(m.thatch, [-2.3, 1.95, 2.0], [2.3, 1.95, 2.0], [2.3, 2.85, -1.8], [-2.3, 2.85, -1.8], { uv: [0, 0, 3, 1], cell: 1 });
      b.quad(m.plankB, [-2.2, 2.79, -1.75], [2.2, 2.79, -1.75], [2.2, 1.97, 1.7], [-2.2, 1.97, 1.7], { uv: [0, 0, 2.4, 2], cell: 1 });
      s.quad(m.snowT, [-2.2, 2.2, 1.6], [2.2, 2.16, 1.7], [2.2, 3.0, -1.75], [-2.2, 3.0, -1.75], { cell: 1.1 });
      b.wall(m.plankB, 1.9, -1.4, -1.9, -1.4, -0.4, 2.3, { us: 1.8, vs: 1.8, cell: 1.6 });
      b.box({ side: m.stone, top: m.stone, bottom: null }, -0.9, 0.35, -0.8, 1.5, 0.9, 0.9, { us: 1.4, cell: 1.4 });
      b.loft(m.stone, [[0.75, 1.3, 0.8, -0.9, -0.9], [1.7, 0.7, 0.6, -0.9, -1.0], [3.4, 0.5, 0.5, -0.9, -1.0]], { n: 6, k: 0.7, jit: 0.03 });
      b.loft(m.coal, [[0.8, 0.8, 0.5, -0.9, -0.62], [0.92, 0.3, 0.2, -0.9, -0.62]], { n: 7, top: true, jit: 0.04 });
      b.loft(m.barkF, [[-0.2, 0.5, 0.5, 0.5, 0.1], [0.48, 0.46, 0.46, 0.5, 0.1]], { n: 7, k: 1, top: true, capMat: m.plankN });
      b.box(m.oIron, 0.5, 0.58, 0.1, 0.52, 0.2, 0.2, { cell: 1 }).box(m.oIron, 0.5, 0.64, 0.1, 0.72, 0.08, 0.13, { cell: 1 });
      for (let i = 0; i < 5; i++) b.box(m.oIron, 1.3 + r() * 0.4, 0.06 + i * 0.05, -0.8 + r() * 0.3, 0.5, 0.03, 0.05, { cell: 1 });
      this.bucket(b, 1.5, 0.7);
      this.jar(b, -1.7, 0.9, 0.8);
    }, { r: 2, snow: 0.3 });
    const p = new V3(-0.9, 1.1, -0.45).applyMatrix4(at.m);
    this.fires.push({ x: p.x, y: p.y, z: p.z, r: 8, c: [3.4, 1.3, 0.4], flame: 0.42 });
    const q = new V3(-0.9, 3.5, -1).applyMatrix4(at.m);
    this.smokes.push([q.x, q.y, q.z, 0.9]);
    this.solids.box(x, z, 2, 1.5, yaw, at.y + 1.9, at.y + 2.2, at.y + 2.6);
    this.anvil = new V3(0.5, 0.68, 0.1).applyMatrix4(at.m);
  }

  /** 대전으로 오르는 돌층계. 군데군데 빠졌다 */
  flight(x, z0, z1, w) {
    const { r } = this;
    for (let z = z0; z > z1; z -= 0.5) {
      if (r() < 0.13) continue;
      const y = land.height(x, z);
      this.put(x + (r() - 0.5) * 0.3, z, (r() - 0.5) * 0.05, ({ b, m }) => {
        const n = r() < 0.4 ? 2 : 1;
        for (let i = 0; i < n; i++) {
          const ww = n === 1 ? w * (0.8 + r() * 0.2) : w * 0.44;
          b.box({ side: m.stone, top: m.stone, bottom: null }, n === 1 ? 0 : (i - 0.5) * w * 0.52, -0.2, 0, ww, 0.6, 0.56, { us: 2.2, cell: 2.6 });
        }
      }, { y, tz: (r() - 0.5) * 0.05, snow: 0.55 });
    }
    for (const g of [-1, 1]) for (let i = 0; i < 4; i++) {
      const z = lerp(z0, z1, (i + 0.4) / 4);
      this.put(x + g * (w / 2 + 0.6), z, 0, ({ b, m }) => {
        const h = 0.8 + r() * 1.3;
        b.box(m.stone, 0, h / 2 - 0.3, 0, 0.5, h + 0.6, 0.5, { us: 1.6, cell: 1.6 });
        if (h > 1.4) b.box(m.stone, 0, h + 0.08, 0, 0.72, 0.18, 0.72, { cell: 2 });
      }, { r: 0.5, tz: (r() - 0.5) * 0.2, snow: 0.8 });
    }
  }

  /** 길을 막은 거마창 */
  horse(x, z, yaw) {
    const at = this.put(x, z, yaw, ({ b, m }) => {
      b.tube(m.plankN, [-1.7, 0.72, 0], [1.7, 0.72, 0], 0.09, 6);
      for (let i = 0; i < 8; i++) {
        const X = -1.45 + i * 0.415;
        const g = i % 2 ? 1 : -1;
        b.tube(m.plankN, [X, -0.1, -g * 0.62], [X, 1.45, g * 0.56], 0.042, 5, { r1: 0.036 }).tube(m.plankB, [X, 1.45, g * 0.56], [X, 1.62, g * 0.69], 0.036, 5, { r1: 0.002 });
      }
    }, { r: 1 });
    this.solids.box(x, z, 1.7, 0.4, yaw, at.y - 1, at.y + 1.1, at.y + 1.1);
  }

  /** 부서진 산문. 이 길 하나만 밖으로 이어진다 */
  gate() {
    const [x, z] = SPOT.gate;
    const yaw = Math.PI / 2 + 0.2;
    const at = this.put(x, z, yaw, ({ b, s, m, r }) => {
      const S = m.stone;
      b.box(S, -3.6, 3.1, 0, 1.5, 7.4, 1.5, { us: 2.4, cell: 2 }).box(S, -3.6, 0.2, 0, 2.1, 1.3, 2.1, { us: 2.4, cell: 2 });
      b.box(S, 3.6, 1.4, 0, 1.5, 3.9, 1.5, { us: 2.4, cell: 2 }).box(S, 3.6, 0.2, 0, 2.1, 1.3, 2.1, { us: 2.4, cell: 2 });
      b.loft(S, [[3.3, 1.5, 1.5, 3.6, 0], [3.9, 0.9, 1.1, 3.4, 0.1], [4.3, 0.2, 0.3, 3.2, 0.2]], { n: 6, k: 0.8, top: true, jit: 0.1 });
      // 반쯤 떨어진 지붕과 들보
      b.box(m.lacquer, -1.6, 6.4, 0, 5.4, 0.5, 0.6, { us: 2.4, cell: 2 });
      b.tube(m.lacquer, [1.0, 6.4, 0], [3.4, 0.3, 1.9], 0.26, 6, { vs: 2 });
      for (const g of [-1, 1]) {
        b.quad(m.tile, [-g * 5.4 - 2, 7.0, g * 1.7], [g * 5.4 - 2, 7.0, g * 1.7], [g * 4.8 - 2, 8.1, 0], [-g * 4.8 - 2, 8.1, 0], { uv: [0, 0, 4, 0.8], cell: 1.6 });
        s.quad(m.snowT, [-g * 5.2 - 2, 7.24, g * 1.6], [g * 5.2 - 2, 7.24, g * 1.6], [g * 4.8 - 2, 8.36, 0], [-g * 4.8 - 2, 8.36, 0], { cell: 1.6 });
      }
      // 한쪽 줄만 남아 기울어진 현판
      const sg = new Sculpt(9);
      sg.box({ front: m.sign, back: m.sign, side: m.plankB }, 0, 0, 0, 3.4, 1.5, 0.16, { cell: 3 });
      const M = new THREE.Matrix4().compose(new V3(-0.7, 5.1, 0.42), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.06, 0, -0.3)), ONE);
      const w = new THREE.Matrix4().compose(new V3(x, this.ground(x, z, 3), z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), ONE).multiply(M);
      this.mold.pour(sg, { matrix: w, snow: 0.6 });
      b.tube(m.oRope, [-2.1, 5.9, 0.42], [-2.1, 6.3, 0.3], 0.03, 4);
      for (let i = 0; i < 12; i++) b.box(r() < 0.5 ? S : m.tile, 1 + r() * 4.4, 0.1, (r() - 0.5) * 5, 0.4 + r() * 0.7, 0.3 + r() * 0.4, 0.4 + r() * 0.6, { cell: 3 });
      this.berm(s, 4.6, 1, 0.5, 1.2);
    }, { r: 3, snow: 0.8 });
    const c = Math.cos(yaw);
    const q = Math.sin(yaw);
    for (const g of [-1, 1]) this.solids.box(x + g * 3.6 * c, z - g * 3.6 * q, 0.8, 0.8, yaw, at.y - 1, at.y + (g < 0 ? 6.8 : 3.4));
    this.tall(x - 3.6 * c, z + 3.6 * q, 7.5, 0);
    this.horse(x + 5.2, z - 3.4, yaw + 0.2);
    this.horse(x + 5.6, z + 1.6, yaw - 0.12);
    this.brazier(x - 3.2, z + 3.6, { r: 8 });
  }

  /** 머릿수를 세는 단. 해 질 녘마다 종이 울린다 */
  roll() {
    const [x, z] = SPOT.roll;
    const yaw = -Math.PI / 2 - 0.12;
    const at = this.put(x, z, yaw, ({ b, m }) => {
      b.box(m.plankN, 0, 0.28, 0, 5.2, 0.16, 3.2, { us: 1.6, cell: 1.6 });
      for (const [a, c] of [[-2.4, -1.4], [2.4, -1.4], [2.4, 1.4], [-2.4, 1.4]]) b.tube(m.plankN, [a, -0.6, c], [a, 0.3, c], 0.1, 6);
      // 장부를 펴 둔 상
      b.box(m.plankN, -0.9, 1.0, 0.2, 1.7, 0.08, 0.8, { cell: 2 });
      for (const [a, c] of [[-1.65, -0.1], [-0.15, -0.1], [-0.15, 0.5], [-1.65, 0.5]]) b.box(m.plankN, a, 0.66, c, 0.08, 0.62, 0.08, { cell: 3 });
      b.box(m.paper, -0.9, 1.06, 0.2, 0.62, 0.05, 0.42, { cell: 3 }).box(m.oBlue, -0.3, 1.09, 0.1, 0.12, 0.1, 0.12, { cell: 3 });
      b.box(m.tentW, 0, 1.0, -1.62, 5.0, 1.4, 0.03, { cell: 1.4, us: 1.6 });
      // 종틀
      for (const g of [-0.6, 0.6]) b.tube(m.plankN, [1.7 + g, 0.3, -0.2], [1.7 + g * 0.8, 2.5, -0.2], 0.07, 6);
      b.tube(m.plankN, [0.9, 2.5, -0.2], [2.5, 2.5, -0.2], 0.07, 6);
      b.loft(m.oIron, [[1.42, 0.66, 0.66, 1.7, -0.2], [1.55, 0.6, 0.6, 1.7, -0.2], [2.0, 0.5, 0.5, 1.7, -0.2], [2.2, 0.34, 0.34, 1.7, -0.2], [2.32, 0.1, 0.1, 1.7, -0.2]], { n: 9, k: 1, top: true });
      // 방
      b.box({ front: m.board, back: m.plankB, side: m.plankB }, -3.6, 1.55, 0.6, 1.9, 1.7, 0.1, { cell: 3 });
      for (const g of [-0.9, 0.9]) b.tube(m.plankN, [-3.6 + g, -0.6, 0.55], [-3.6 + g, 2.5, 0.55], 0.06, 5);
      b.box(m.plankN, -3.6, 2.52, 0.6, 2.2, 0.08, 0.6, { cell: 3 });
    }, { r: 2.6, snow: 0.45 });
    this.solids.box(x, z, 2.6, 1.6, yaw, at.y - 1, at.y + 0.36);
    this.rollY = at.y + 0.36;
    this.pole(x + 2.4, z - 3.4, 6.6, 'ally', 1.7, 1.7, { wood: 'plankN' });
    this.brazier(x - 3.4, z + 3.1, { r: 8 });
    // 봉인된 병기 궤짝
    this.put(x + 1.8, z + 5.6, 0.5, ({ b, m }) => {
      for (let i = 0; i < 3; i++) {
        const X = i * 1.5 - 1.5;
        b.box(m.plankB, X, 0.36, 0, 1.3, 0.72, 0.72, { cell: 2 }).box(m.oIron, X, 0.36, 0, 1.34, 0.08, 0.76, { cell: 3 });
        b.box(m.paper, X, 0.4, 0.375, 0.2, 0.62, 0.012, { cell: 3 }).box(m.oRed, X, 0.42, 0.383, 0.12, 0.12, 0.012, { cell: 3 });
      }
    }, { r: 1.4 });
    this.solids.box(x + 1.8, z + 5.6, 2.2, 0.4, 0.5, at.y - 1, at.y + 0.72);
  }

  /** 무림맹 초소. 이 산에서 유일하게 새 나무 냄새가 난다 */
  camp() {
    const [tx, tz] = SPOT.tower;
    const T = this.put(tx, tz, 0.5, ({ b, s, c, m }) => {
      const N = m.plankN;
      const H = 8.4;
      for (const [x, z] of [[-1.5, -1.5], [1.5, -1.5], [1.5, 1.5], [-1.5, 1.5]]) b.tube(N, [x * 1.35, -1, z * 1.35], [x, H + 2.3, z], 0.15, 6, { r1: 0.11, vs: 2 });
      for (let k = 0; k < 3; k++) {
        const y0 = 0.4 + k * 2.6;
        const w0 = 1.98 - k * 0.14;
        const w1 = 1.86 - k * 0.14;
        for (const [ax, az, bx, bz] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]]) b.tube(N, [ax * w0, y0, az * w0], [bx * w1, y0 + 2.3, bz * w1], 0.06, 4).tube(N, [bx * w0, y0, bz * w0], [ax * w1, y0 + 2.3, az * w1], 0.06, 4);
      }
      b.box(N, 0, H, 0, 3.9, 0.16, 3.9, { us: 1.6, cell: 1.6 });
      for (const [x, z, w, d] of [[0, 1.86, 3.8, 0.07], [0, -1.86, 3.8, 0.07], [1.86, 0, 0.07, 3.8], [-1.86, 0, 0.07, 3.8]]) b.box(N, x, H + 0.95, z, w, 0.12, d, { cell: 2 }).box(m.tentW, x, H + 0.5, z, w, 0.7, d * 0.5, { cell: 1.4, us: 1.7 });
      for (const g of [0, 1, 2, 3]) {
        const a = (g * Math.PI) / 2;
        const q = (x, y, z) => [x * Math.cos(a) + z * Math.sin(a), y, -x * Math.sin(a) + z * Math.cos(a)];
        b.tri(m.tile, q(-2.5, H + 2.2, 2.5), q(2.5, H + 2.2, 2.5), [0, H + 3.7, 0], [0, 0], [2.4, 0], [1.2, 1]);
        s.tri(m.snowT, q(-2.3, H + 2.5, 2.3), q(2.3, H + 2.5, 2.3), [0, H + 3.95, 0], [0, 0], [1, 0], [0.5, 1]);
      }
      // 사다리
      for (const g of [-0.25, 0.25]) b.tube(N, [2.5, -0.4, g], [1.75, H, g], 0.04, 4);
      for (let i = 0; i < 16; i++) b.tube(N, [2.46 - i * 0.046, 0.2 + i * 0.52, -0.25], [2.46 - i * 0.046, 0.2 + i * 0.52, 0.25], 0.026, 4, { cell: 9 });
      b.box(m.coal, 1.4, H + 1.7, 1.4, 0.2, 0.3, 0.2, { cell: 2 });
      c.quad(m.ally, [-1.6, H - 3.0, 1.92], [1.6, H - 3.0, 1.92], [1.6, H - 0.1, 1.92], [-1.6, H - 0.1, 1.92], { cell: 0.8 });
    }, { r: 2.6, hang: 3, hangY: this.ground(tx, tz, 2.6) + 8.4, blow: 0.4, snow: 0.7 });
    this.towerY = T.y + 8.48;
    this.solids.box(tx, tz, 1.95, 1.95, 0.5, T.y + 7.6, T.y + 8.48);
    this.solids.box(tx, tz, 1.4, 1.4, 0.5, T.y - 1, T.y + 7.4, T.y + 7.4, { walk: false });
    this.tall(tx, tz, 11, 0);
    this.fires.push({ x: tx + 1.6, y: T.y + 10.1, z: tz + 0.6, r: 12, c: [3, 1.7, 0.7], flame: 0 });
    this.tent(488, -262, 0.2, { w: 4, l: 4.8, h: 2.7, mat: 'tentW', clean: true });
    this.tent(498, -254, -0.7, { w: 3.6, l: 4.4, h: 2.5, mat: 'tentW', clean: true });
    this.brazier(486, -250, { r: 11, flame: 0.95 });
    this.bench(483.6, -248.6, 0.8, 1.8);
    this.bench(488.8, -248.8, -0.7, 1.8);
    this.pole(476, -243, 7.2, 'ally', 1.9, 1.9, { wood: 'plankN' });
    this.woodpile(493, -266, 0.4, 2.6, 1.2);
    this.put(480, -256, 0.4, ({ b, m }) => {
      // 창을 세워 둔 틀
      for (const g of [-0.9, 0.9]) b.tube(m.plankN, [g, -0.3, 0], [g, 1.2, 0], 0.05, 5);
      b.box(m.plankN, 0, 1.1, 0, 2, 0.07, 0.07, { cell: 3 });
      for (let i = 0; i < 5; i++) b.tube(m.plankN, [-0.7 + i * 0.35, 0, 0.35], [-0.7 + i * 0.35, 2.1, -0.08], 0.02, 4).tube(m.oSteel, [-0.7 + i * 0.35, 2.08, -0.08], [-0.7 + i * 0.35, 2.4, -0.13], 0.035, 4, { r1: 0.002 });
    });
    // 끝을 깎아 세운 울타리
    const fence = [[462, -262], [460, -254], [461, -247], [466, -240]];
    for (let i = 0; i < fence.length - 1; i++) {
      const [ax, az] = fence[i];
      const [bx, bz] = fence[i + 1];
      const n = Math.round(Math.hypot(bx - ax, bz - az) / 0.42);
      for (let k = 0; k < n; k++) {
        const x = lerp(ax, bx, k / n);
        const z = lerp(az, bz, k / n);
        this.put(x, z, 0, ({ b, m, r }) => {
          const h = 1.9 + r() * 0.35;
          b.tube(m.barkF, [0, -0.6, 0], [0, h, 0], 0.13, 5, { r1: 0.12 }).tube(m.plankN, [0, h, 0], [0, h + 0.34, 0], 0.12, 5, { r1: 0.005 });
        }, { r: 0.2 });
      }
      this.solids.box((ax + bx) / 2, (az + bz) / 2, 0.2, Math.hypot(bx - ax, bz - az) / 2, Math.atan2(bx - ax, bz - az), this.ground(ax, az) - 2, this.ground(ax, az) + 1.9, this.ground(ax, az) + 1.9, { walk: false });
    }
  }

  graves() {
    const [cx, cz] = SPOT.grave;
    const { r } = this;
    for (let j = 0; j < 5; j++) for (let i = 0; i < 9; i++) {
      const x = cx - 30 + i * 6.4 + (r() - 0.5) * 1.6;
      const z = cz - 10 + j * 6.2 + (r() - 0.5) * 1.6;
      if (Math.hypot((x - cx) / 46, (z - cz) / 28) > 0.8 || r() < 0.1) continue;
      this.put(x, z, (r() - 0.5) * 0.3, ({ b, s, c, m, r: q }) => {
        s.loft(m.snowT, [[-0.2, 1.5, 2.1], [0.34, 1.15, 1.7], [0.6, 0.4, 0.7]], { n: 8, k: 0.95, top: true, jit: 0.06 });
        const h = 0.9 + q() * 0.4;
        b.box(m.plankB, 0, h / 2 - 0.1, -1.15, 0.26, h + 0.3, 0.07, { cell: 3 });
        if (q() < 0.34) c.quad(m.ragRed, [-0.24, h - 0.62, -1.09], [0.2, h - 0.6, -1.09], [0.17, h - 0.06, -1.1], [-0.17, h - 0.06, -1.1], { cell: 0.3 });
        if (q() < 0.2) {
          // 주인 잃은 칼
          b.box(m.oSteel, 0.5, 0.42, -0.9, 0.055, 0.9, 0.016, { cell: 3 }).box(m.oIron, 0.5, 0.88, -0.9, 0.2, 0.04, 0.05, { cell: 3 }).box(m.oWoodD, 0.5, 1.02, -0.9, 0.04, 0.26, 0.04, { cell: 3 });
          c.quad(m.ragRed, [0.52, 0.5, -0.9], [0.9, 0.48, -0.9], [0.9, 0.92, -0.9], [0.52, 0.94, -0.9], { cell: 0.2 });
        }
      }, { r: 0.8, tz: (r() - 0.5) * 0.12, hang: 0.7, hangY: this.ground(x, z, 0.8) + 1.1, blow: 0.5, snow: 0.8 });
    }
    this.pole(cx - 6, cz + 14, 5.4, 'ragInk', 0.9, 2.6, { tz: 0.1 });
    this.line(cx - 6, cz + 14, cx + 22, cz + 12, Array.from({ length: 12 }, (_, i) => ['ragInk', 'ragAsh', 'ragRed'][i % 3]), 4.2, { w: 0.32, len: 0.4, sag: 1.4, blow: 1, bare: true });
    this.pole(cx + 22, cz + 12, 4.6, 'ragRed', 0.7, 1.9, { tz: -0.1 });
  }

  /** 벼랑 끝의 돌탑과 붉은 줄 */
  lip() {
    const cairn = (x, z, s) => {
      this.put(x, z, 0, ({ b, m }) => {
        let y = -0.1;
        for (let i = 0; i < 7; i++) {
          const w = (0.85 - i * 0.1) * s;
          const h = (0.26 - i * 0.018) * s;
          b.loft(m.stoneP, [[y, w * 0.8, w * 0.7], [y + h * 0.5, w, w * 0.86], [y + h, w * 0.76, w * 0.66]], { n: 6, k: 0.86, top: true, jit: 0.04 });
          y += h * 0.95;
        }
      }, { r: 0.5, snow: 0.86 });
      this.solids.trunk(x, z, 0.4 * s, this.ground(x, z) + 1.4 * s);
    };
    cairn(197.5, -113, 1.25);
    cairn(214, -112.5, 0.9);
    cairn(193, -119, 0.7);
    this.pole(196, -116, 5.6, 'ragRed', 0.8, 2.8, { tz: 0.14, tx: 0.08 });
    this.pole(218, -116, 4.8, 'ragInk', 0.8, 2.3, { tz: -0.12 });
    this.line(196, -116, 218, -116, Array.from({ length: 12 }, (_, i) => ['ragRed', 'ragInk', 'ragAsh'][i % 3]), 4.2, { w: 0.34, len: 0.44, sag: 1.0, blow: 1, bare: true });
  }

  // ───────── 연기와 불꽃 ─────────

  smoke() {
    const K = 26;
    const n = this.smokes.length * K;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const A = new Float32Array(n * 4);
    const B = new Float32Array(n * 2);
    this.smokes.forEach((s, i) => {
      for (let k = 0; k < K; k++) {
        A.set(s, (i * K + k) * 4);
        B.set([k / K, this.r()], (i * K + k) * 2);
      }
    });
    g.setAttribute('aA', new THREE.InstancedBufferAttribute(A, 4));
    g.setAttribute('aB', new THREE.InstancedBufferAttribute(B, 2));
    g.instanceCount = n;
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: env.uniforms,
      vertexShader: /* glsl */ `
        ${ENV}
        attribute vec4 aA;
        attribute vec2 aB;
        varying vec2 vC;
        varying float vT;
        varying float vD;
        varying float vV;
        varying float vR;
        void main() {
          float t = fract(aB.x + uTime * 0.055);
          vec3 r = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 u = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float up = t * (15.0 - t * 5.0);
          vec3 p = aA.xyz + vec3(0.62, 0.0, 0.34) * (t * t * 26.0) + vec3(0.0, up, 0.0);
          p.x += sin(uTime * 0.7 + t * 9.0 + aA.x) * t * 1.1;
          p.z += cos(uTime * 0.6 + t * 8.0 + aA.z) * t * 1.1;
          float s = (0.22 + t * 2.7) * aA.w;
          float a = aB.y * 6.0 + uTime * 0.15;
          vec2 q = vec2(position.x * cos(a) - position.y * sin(a), position.x * sin(a) + position.y * cos(a));
          vC = position.xy;
          vT = t;
          vR = aB.y;
          vV = sunHill(p) * sunCloud(p);
          vec3 w = p + (r * q.x + u * q.y) * s;
          vD = distance(w, uEye);
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${DITHER}
        ${HASH}
        uniform vec3 uLCol, uAmbUp, uAmbLo;
        varying vec2 vC;
        varying float vT;
        varying float vD;
        varying float vV;
        varying float vR;
        float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0)), f.x), f.y); }
        void main() {
          float r = dot(vC, vC);
          vec2 q = vC + vR * 31.0;
          q += 0.24 * sin(q.yx * 4.3) + 0.1 * sin(q.yx * 9.7 + 2.0);
          float n = vn(q * 2.7) * 0.5 + vn(mat2(0.8, 0.6, -0.6, 0.8) * q * 5.9) * 0.32 + vn(mat2(0.6, -0.8, 0.8, 0.6) * q * 11.0) * 0.18;
          // 뭉치가 피어올랐다가, 오르면서 안쪽부터 해어져 실오라기로 흩어진다. 가장자리 한 겹만 점무늬로 푼다
          float body = (1.0 - r) * 0.85 + (n - 0.5) * 1.5;
          float cut = mix(0.42, 1.12, pow(vT, 0.6)) + 0.6 * smoothstep(0.05, 0.0, vT);
          if (body - cut < (b4(floor(gl_FragCoord.xy * 0.5)) - 0.5) * 0.3) discard;
          vec3 c = mix(vec3(0.34, 0.33, 0.34), vec3(0.62, 0.64, 0.69), sqrt(vT)) * (0.84 + 0.3 * n);
          c *= uLCol * vV * 0.6 + uAmbUp + uAmbLo * 0.4;
          gl_FragColor = vec4(c, vD);
        }`,
    }));
    m.frustumCulled = false;
    this.group.add(m);
  }

  flames() {
    const L = this.fires.filter((f) => f.flame);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const A = new Float32Array(L.length * 4);
    const B = new Float32Array(L.length * 2);
    L.forEach((f, i) => {
      A.set([f.x, f.y - 0.16, f.z, f.flame], i * 4);
      B.set([f.wide ?? 0.62, f.holy ? 1 : 0], i * 2);
    });
    g.setAttribute('aA', new THREE.InstancedBufferAttribute(A, 4));
    g.setAttribute('aB', new THREE.InstancedBufferAttribute(B, 2));
    g.instanceCount = L.length;
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: env.uniforms,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        uniform vec3 uEye;
        attribute vec4 aA;
        attribute vec2 aB;
        varying vec2 vC;
        varying float vD;
        varying float vH;
        varying float vS;
        void main() {
          vec3 to = normalize(vec3(uEye.x - aA.x, 0.0, uEye.z - aA.z));
          vec3 r = vec3(to.z, 0.0, -to.x);
          vec3 w = aA.xyz + r * position.x * aA.w * 0.5 * aB.x * 1.2 + vec3(0.0, position.y * aA.w * 1.25, 0.0) + to * 0.12;
          vC = vec2(position.x, position.y);
          vD = distance(w, uEye);
          vH = aB.y;
          vS = aA.x;
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${HASH}
        uniform float uTime;
        varying vec2 vC;
        varying float vD;
        varying float vH;
        varying float vS;
        float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0)), f.x), f.y); }
        void main() {
          vec2 p = floor(vC * vec2(12.0, 22.0)) / vec2(12.0, 22.0);
          float t = floor(uTime * 14.0) / 14.0;
          float n = vn(vec2(p.x * 3.2 + vS, p.y * 3.4 - t * 3.6)) * 0.65 + vn(vec2(p.x * 7.0, p.y * 7.0 - t * 6.4)) * 0.35;
          float e = (1.0 - abs(p.x + (n - 0.5) * 0.5 * p.y)) * (1.0 - p.y * 0.86) + (n - 0.62) * 0.95;
          if (e < 0.16) discard;
          vec3 c = mix(vec3(2.6, 0.34, 0.05), vec3(4.6, 1.8, 0.35), smoothstep(0.2, 0.5, e));
          c = mix(c, vec3(6.4, 4.4, 1.8), smoothstep(0.5, 0.85, e));
          c = mix(c, c * vec3(1.0, 0.5, 0.42), vH);
          gl_FragColor = vec4(c, vD);
        }`,
    }));
    m.frustumCulled = false;
    this.group.add(m);
  }

  /** 가까운 불빛 여덟만 켠다. 불은 일렁인다 */
  lamps(eye, extra = null) {
    const u = env.uniforms;
    const list = this.fires.map((f, i) => [Math.hypot(f.x - eye.x, f.y - eye.y, f.z - eye.z) - f.r, f, i]).sort((a, b) => a[0] - b[0]);
    const day = 1 - env.night;
    const t = u.uTime.value;
    let k = 0;
    if (extra) {
      u.uLampP.value[0].set(extra.x, extra.y, extra.z, extra.r);
      u.uLampC.value[0].set(...extra.c);
      k = 1;
    }
    for (let i = 0; k < 8; i++, k++) {
      const f = list[i]?.[1];
      if (!f || list[i][0] > 260) {
        u.uLampP.value[k].set(0, -999, 0, 0.001);
        continue;
      }
      const s = list[i][2] * 1.7;
      const fl = 0.86 + Math.sin(t * 11 + s) * 0.07 + Math.sin(t * 23.7 + s * 2.3) * 0.06;
      const e = lerp(1.25, 0.5, day) * fl;
      u.uLampP.value[k].set(f.x, f.y + 0.25, f.z, f.r);
      u.uLampC.value[k].set(f.c[0] * e, f.c[1] * e, f.c[2] * e);
    }
  }

  update() {}

  before(cam) {
    this.lamps(cam.position);
  }
}
