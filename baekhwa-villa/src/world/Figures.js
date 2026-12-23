import * as THREE from 'three';
import { GeoBuilder } from './Builder.js';
import { Sculpt } from './Sculpt.js';
import { ps1 } from '../engine/PS1Material.js';

/**
 * 각진 다면체로 깎은 저폴리곤 인물들. 정면은 +z.
 * 움직임은 초당 12번만 갱신해 옛날 콘솔처럼 뚝뚝 끊긴다.
 *
 *  owner 건물주 · ownerTrue 본모습 · guard 야간 관리원 · yun 윤서진 · oh 오태민
 *  granny 박순덕 · cha 차병호 · thing 401호의 것 · courier 택배 기사
 *  exguard 전임 관리원 · anchor 뉴스 앵커 · police 경찰관
 */
const STEP = 12;

/** 팔다리의 자세. [어깨 x, z, 팔꿈치 x] (왼쪽 기준. 오른쪽은 z 를 뒤집는다) */
const POSES = {
  // 두 손을 모으고 올려다본다
  pray: { arm: [-0.72, 0.36, -1.72], head: -0.42 },
  kneel: { arm: [-0.72, 0.36, -1.72], leg: [-0.5, 2.05], drop: 0.38, head: 0.3 },
  carry: { arm: [-0.52, 0.02, -1.02] },
  reach: { arm: [-1.42, 0.1, -0.12] },
  write: { arm: [-0.55, 0.3, -1.25] },
  offer: { arm: [-0.75, 0.12, -0.62] },
  sit: { arm: [-0.5, 0.05, -0.9], leg: [-1.45, 1.45], drop: 0.42 },
  lap: { arm: [-0.12, 0.2, -0.42] },
};

export class Figures {
  constructor(scene, T) {
    this.scene = scene;
    this.T = T;
    this.all = [];
    this.m = {};
    // 사람 텍스처(f 얼굴, s 살갗, h 머리카락, c 옷감, o 물건)마다 재질 하나
    const both = new Set(['cQuilt', 'cHoodie', 'cShawl', 'cSheet', 'cRag', 'cRagArm', 'cRagLeg']);
    const cut = new Set(['cShawl', 'cSheet', 'cRag', 'cRagArm', 'cRagLeg']);
    for (const k of Object.keys(T)) {
      if (!/^[fshco][A-Z]/.test(k)) continue;
      this.m[k] = ps1({ map: T[k], affine: 0.08, snap: k[0] === 'f' ? 0.7 : 0.85, side: both.has(k) ? THREE.DoubleSide : THREE.FrontSide, cut: cut.has(k) ? 0.5 : 0 });
    }
    this.m.dots = ps1({ map: T.dots, affine: 0, cut: 0.5, snap: 0.6, side: THREE.DoubleSide });
    this.shadowMat = ps1({ map: T.shadow, dither: 0.95, affine: 0 });
  }

  make(kind) {
    const f = new Figure(kind, this);
    this.scene.add(f.group);
    this.all.push(f);
    f.hide();
    return f;
  }

  update(dt, time) {
    for (const f of this.all) if (f.group.visible) f.update(dt, time);
  }

  hideAll() {
    for (const f of this.all) f.hide();
  }
}

class Figure {
  constructor(kind, lib) {
    this.kind = kind;
    this.lib = lib;
    this.group = new THREE.Group();
    this.body = new THREE.Group();
    this.group.add(this.body);
    // 허리 위. 굽은 등은 여기서 꺾인다
    this.trunk = new THREE.Group();
    this.body.add(this.trunk);
    this.head = new THREE.Group();
    this.trunk.add(this.head);
    this.limbs = {};
    this.speed = 0;
    this.phase = Math.random() * 6;
    this.headYaw = 0;
    this.headPitch = 0;
    this.headRoll = 0;
    this.lookTarget = null;
    this.bob = 1;
    this.path = null;
    this.onArrive = null;
    this.posed = null;
    this.home = null;
    this.spread = 0.15;
    this.eye = 1.55;
    this[`build_${kind}`]();
    this.home = this.posed;
    const s = new GeoBuilder();
    s.quad(lib.shadowMat, [-0.42, 0.012, 0.36], [0.42, 0.012, 0.36], [0.42, 0.012, -0.36], [-0.42, 0.012, -0.36], { nu: 1, nv: 1 });
    s.build(this.group);
  }

  /** 삼각형 수. 그림자 판 두 장은 뺀다 */
  get tris() {
    let n = -2;
    this.group.traverse((o) => {
      if (o.isMesh) n += o.geometry.index.count / 3;
    });
    return n;
  }

  part(fn, parent = this.trunk, pivot = [0, 0, 0], seed = 1) {
    const g = new THREE.Group();
    g.position.set(...pivot);
    const b = new Sculpt(seed * 97 + this.kind.length * 13 + this.kind.charCodeAt(0));
    fn(b);
    b.build(g);
    parent.add(g);
    return g;
  }

  /** 허리의 높이를 정하고 몸통을 만든다. 높이는 바닥에서 잰다 */
  torso(hip, fn, seed = 3) {
    this.hip = hip;
    this.trunk.position.y = hip;
    return this.part(fn, this.trunk, [0, -hip, 0], seed);
  }

  face(y, fn, o = {}) {
    this.head.position.set(0, y - this.hip, o.z ?? 0.012);
    this.eye = y + 0.14;
    return this.part(fn, this.head, [0, 0, 0], 11);
  }

  arms(o) {
    const { x, y, up, lo, r = [0.12, 0.1, 0.085], mat, hand, jit = 0.004, n = 6 } = o;
    for (const s of [-1, 1]) {
      const K = s < 0 ? 'L' : 'R';
      const uo = s < 0 ? 0.5 : 0;
      this.limbs[`arm${K}`] = this.part((b) => {
        b.loft(mat, [[0.03, r[0] * 0.44, r[0] * 0.74, -s * r[0] * 0.34], [-0.028, r[0] * 1.02, r[0] * 1.14, -s * 0.004], [-up * 0.55, r[0] * 0.97, r[0] * 1.08], [-up - 0.012, r[1], r[1] * 1.08]], { n, k: 0.86, jit, uo, v0: 0.46, v1: 1 });
      }, this.trunk, [s * x, y - this.hip, 0], 5 + s);
      this.limbs[`elb${K}`] = this.part((b) => {
        const f = o.fore ?? mat;
        b.loft(f, [[0.02, r[1] * 0.98, r[1] * 1.06], [-lo * (o.puff ? 0.84 : 0.9), r[2] + (o.puff ?? 0), r[2] * 1.1 + (o.puff ?? 0)], [-lo, r[2] * (o.cuff ?? 1), r[2] * 1.1 * (o.cuff ?? 1)]], { n, k: 0.86, jit, uo, v0: 0, v1: 0.48, bottom: !!o.inside, capMat: o.inside });
        if (o.bare) b.loft(hand, [[-lo - o.bare, 0.042, 0.052], [-lo + 0.03, 0.05, 0.06]], { n: 5 });
      }, this.limbs[`arm${K}`], [0, -up, 0], 8 + s);
      this.limbs[`hand${K}`] = this.part((b) => (o.claw ? b.claw(hand, s) : b.hand(hand, s, { s: o.hs ?? 1 })), this.limbs[`elb${K}`], [0, -lo - (o.bare ?? 0), 0.004], 9);
    }
  }

  legs(o) {
    const { x = 0.095, hip, knee, w = [0.165, 0.135, 0.125], d = 1.12, mat, shoe, jit = 0.004, end = 0.085, n = 6 } = o;
    for (const s of [-1, 1]) {
      const K = s < 0 ? 'L' : 'R';
      const uo = s < 0 ? 0.5 : 0;
      this.limbs[`leg${K}`] = this.part((b) => {
        b.loft(mat, [[0.03, w[0] * 0.98, w[0] * d], [-(hip - knee) * 0.45, w[0] * 0.95, w[0] * d * 0.98], [-(hip - knee) - 0.015, w[1], w[1] * d]], { n, k: 0.84, jit, uo, v0: 0.48, v1: 1 });
      }, this.body, [s * x, hip, 0], 15 + s);
      this.limbs[`kne${K}`] = this.part((b) => {
        b.loft(o.shin ?? mat, [[0.02, w[1] * 0.98, w[1] * d], [-(knee - end) * (o.bag ? 0.72 : 0.5), w[o.bag ? 2 : 1] * (o.bag ? 1 : 0.96) + (o.bag ?? 0), (w[o.bag ? 2 : 1] * (o.bag ? 1 : 0.96) + (o.bag ?? 0)) * d], [-(knee - end), w[2] * (o.cuff ?? 1), w[2] * d * (o.cuff ?? 1)]], { n, k: 0.84, jit, uo, v0: 0, v1: 0.5, bottom: !!o.ankle, capMat: o.ankle });
      }, this.limbs[`leg${K}`], [0, -(hip - knee), 0], 18 + s);
      this.part((b) => shoe(b, s), this.limbs[`kne${K}`], [0, -knee, 0], 21);
    }
    this.body.userData.hip = hip;
  }

  /** 짧게 깎은 남자 머리 */
  crop(b, mat, o = {}) {
    b.hair(mat, {
      top: 0.274, rw: 0.196, rd: 0.206, z: -0.008, bump: 0.005, m: 4,
      line: [[-180, 0.055], [-112, 0.09], [-82, 0.142], [-54, 0.188], [-20, 0.21], [20, 0.206], [54, 0.186], [82, 0.142], [112, 0.09], [180, 0.055]], ...o,
    });
  }

  cap(b, mat, badge, o = {}) {
    const y = o.y ?? 0.2;
    b.loft(mat, [[y, 0.208, 0.218, 0, -0.004], [y + 0.055, 0.21, 0.222, 0, -0.004], [y + 0.092, 0.168, 0.18, 0, -0.01], [y + 0.106, 0.07, 0.08, 0, -0.014]], { n: 10, k: 0.92, top: true, vary: 0.12, jit: 0.002 });
    // 챙
    const p = [[-0.106, y + 0.016, 0.04], [-0.092, y - 0.008, 0.142], [0, y - 0.018, 0.186], [0.092, y - 0.008, 0.142], [0.106, y + 0.016, 0.04]];
    for (let i = 0; i < 4; i++) {
      b.tri(mat, p[i], p[i + 1], [0, y + 0.022, 0.07], [0, 0], [1, 0], [0.5, 1], i % 3 ? 0.92 : 0.8);
      b.tri(this.lib.m.cVoid, p[i + 1], p[i], [0, y + 0.012, 0.07], [0, 0], [1, 0], [0.5, 1], 1);
    }
    if (badge) b.plate(badge, [-0.026, y + 0.026, 0.1125], [0.026, y + 0.026, 0.1125], [0.024, y + 0.076, 0.104], [-0.024, y + 0.076, 0.104]);
  }

  /** 셔츠나 점퍼의 깃 두 장 */
  collar(b, mat, y, o = {}) {
    const w = o.w ?? 0.078;
    const z = o.z ?? 0.078;
    b.loft(mat, [[y - 0.035, w * 2.25, z * 2.2, 0, -0.006], [y + 0.022, w * 1.72, z * 1.74, 0, -0.012]], { n: 6, a0: 38, a1: 322, vary: 0.16 });
    for (const s of [-1, 1]) {
      const a = [s * 0.012, y - 0.022, z + 0.026];
      const c = [s * w * 1.12, y - 0.004, z * 0.5];
      const t = [s * w * 0.86, y - 0.078, z + 0.036];
      const e = [s * w * 0.62, y + 0.03, z * 0.62];
      if (s < 0) b.tri(mat, t, a, e, [0, 0], [1, 0.4], [0.5, 1], 1.1).tri(mat, t, e, c, [0, 0], [0.5, 1], [0, 1], 0.95);
      else b.tri(mat, a, t, e, [0, 0.4], [1, 0], [0.5, 1], 1.16).tri(mat, e, t, c, [0.5, 1], [1, 0], [1, 1], 0.95);
    }
  }

  belt(b, y, w, d, buckle = this.lib.m.oSteel) {
    b.loft(this.lib.m.oBelt, [[y - 0.024, w, d], [y + 0.024, w, d]], { n: 8, k: 0.78 });
    b.box({ side: buckle }, 0, y, d * 0.5 + 0.004, 0.056, 0.036, 0.012);
  }

  // ───────── 건물주 ─────────

  build_owner(o = {}) {
    const { m } = this.lib;
    const T = o.true;
    const knit = T ? m.cKnitDirty : m.cKnitArm;
    const skin = T ? m.sPale : m.sFair;
    this.legs({ x: 0.1, hip: 0.76, knee: 0.42, w: [0.182, 0.152, 0.142], mat: T ? m.cBlackDirty : m.cBlack, ankle: skin, end: 0.1, shoe: (b) => {
      // 맨발에 파란 삼선 슬리퍼
      b.loft(skin, [[0.03, 0.074, 0.09, 0, 0], [0.13, 0.07, 0.08, 0, -0.01]], { n: 6 });
      b.taper(skin, 0, 0.026, 0.066, 0.05, [0.084, 0.22], [0.07, 0.12], { oz: -0.045 });
      b.box({ side: m.oSlipper, bottom: m.oSlipper, top: m.oSlipper }, 0, 0.014, 0.046, 0.106, 0.026, 0.272);
      b.loft(m.oSlipper, [[0.026, 0.112, 0.092, 0, 0.066], [0.062, 0.1, 0.086, 0, 0.058], [0.078, 0.07, 0.078, 0, 0.052]], { n: 8, top: true });
    } });
    this.torso(0.8, (b) => {
      b.loft(T ? m.cBlackDirty : m.cBlack, [[0.72, 0.37, 0.27], [0.84, 0.385, 0.285]], { n: 8, k: 0.78, ur: 2, v0: 0.7 });
      b.loft(m.cKnit, [[0.79, 0.4, 0.3, 0, 0.008], [0.92, 0.405, 0.312, 0, 0.014], [1.06, 0.405, 0.3, 0, 0.014], [1.18, 0.4, 0.262], [1.25, 0.32, 0.196], [1.302, 0.152, 0.146]], { n: 8, k: 0.78, jit: 0.004 });
      b.loft(m.cQuilt, [[0.765, 0.452, 0.35, 0, 0.008], [0.9, 0.446, 0.348, 0, 0.012], [1.06, 0.442, 0.334, 0, 0.012], [1.175, 0.436, 0.292], [1.242, 0.366, 0.226], [1.29, 0.214, 0.182]], { n: 10, k: 0.8, a0: 15, a1: 345, jit: 0.004 });
      b.loft(skin, [[1.27, 0.108, 0.112, 0, -0.004], [1.35, 0.1, 0.108, 0, -0.002]], { n: 6 });
      if (T) {
        // 목을 감은 광목과 어깨에 걸친 자락
        b.loft(m.cShawl, [[0.985, 0.62, 0.43, 0.01, 0.012], [1.09, 0.6, 0.41, 0, 0.012], [1.2, 0.53, 0.35, 0, 0.012], [1.275, 0.36, 0.262, 0, 0.014], [1.318, 0.2, 0.19, 0, 0.012]], { n: 10, k: 0.88, jit: 0.017, vary: 0.24 });
        b.loft(m.cShawl, [[1.175, 0.31, 0.33, 0.03, 0.035], [1.225, 0.36, 0.35, 0.02, 0.032], [1.285, 0.27, 0.26, 0, 0.026], [1.338, 0.172, 0.18, 0, 0.012]], { n: 9, k: 0.9, jit: 0.014, vary: 0.26, v0: 0.42, v1: 0.98 });
      }
    });
    if (T) {
      // 앞으로 늘어진 자락. 걸을 때 따로 흔들린다
      const sheet = (x0, x1, y1, z, back) => (b) => {
        const nx = 5;
        const ny = 5;
        const len = back ? 0.52 : 0.74;
        const P = [];
        for (let j = 0; j <= ny; j++) {
          const row = [];
          for (let i = 0; i <= nx; i++) {
            const u = i / nx;
            const v = j / ny;
            const x = x0 + (x1 - x0) * u + (back ? 0 : v * 0.055);
            const w = Math.sin(u * 9 + v * 2) * 0.014 + (b.r() - 0.5) * 0.016;
            row.push([x, y1 - len * v - (back ? 0 : u * v * 0.09), z + (back ? -1 : 1) * (0.012 + w - (u - 0.5) ** 2 * 0.17)]);
          }
          P.push(row);
        }
        for (let j = 0; j < ny; j++) {
          for (let i = 0; i < nx; i++) {
            const q = (a, c) => [a / nx, 1 - c / ny];
            const pts = [P[j + 1][i], P[j + 1][i + 1], P[j][i + 1], P[j][i]];
            const uv = [q(i, j + 1), q(i + 1, j + 1), q(i + 1, j), q(i, j)];
            if (back) pts.reverse(), uv.reverse();
            b.plate(m.cSheet, ...pts, { uv, vary: 0.26, flip: (i + j) % 2 === 0 });
          }
        }
      };
      this.flap = this.part(sheet(-0.2, 0.205, 0, 0), this.trunk, [0, 1.2 - 0.8, 0.178], 31);
      this.flapBack = this.part(sheet(-0.2, 0.2, 0, 0, true), this.trunk, [0, 1.16 - 0.8, -0.18], 32);
    }
    this.arms({ x: 0.218, y: 1.205, up: 0.235, lo: 0.225, r: [0.128, 0.112, 0.092], mat: knit, hand: skin, cuff: 0.86, hs: 0.95, jit: 0.005 });
    // 열쇠 꾸러미
    this.part((b) => {
      b.tube(m.oSteel, [0, -0.11, 0.018], [0, -0.17, 0.018], 0.004, 4);
      for (const [x, z, c, r] of [[-0.012, 0.0, m.oKey, 0.1], [0.012, 0.03, m.oSteel, -0.14], [0, 0.052, m.oKey, 0.3]]) {
        const y = -0.172;
        b.box({ side: c }, x + r * 0.03, y - 0.02, z, 0.007, 0.034, 0.034).box({ side: c }, x + r * 0.09, y - 0.07, z, 0.006, 0.07, 0.012).box({ side: c }, x + r * 0.1, y - 0.092, z + 0.01, 0.006, 0.014, 0.012);
      }
    }, this.limbs.handL);
    this.face(1.312, (b) => {
      b.head(T ? m.fOwnerTrue : m.fOwner, skin, { w: 1.04, jaw: T ? 0.98 : 1.12, cheek: T ? 1.0 : 1.07, ears: false, nose: 0.85 });
      // 굵게 만 파마머리
      b.hair(T ? m.hAsh : m.hBrown, {
        top: 0.296, rw: 0.25, rd: 0.246, z: -0.012, bump: 0.012, m: 4, curl: 0.88, vary: 0.55, fray: 2, tx: 0.012,
        line: [[-180, 0.03], [-112, 0.036], [-82, 0.05], [-60, 0.1], [-46, 0.166], [-20, 0.2], [12, 0.216], [30, 0.196], [46, 0.16], [60, 0.1], [82, 0.05], [112, 0.036], [180, 0.03]],
        degs: [-180, -146, -112, -84, -62, -40, -14, 16, 40, 62, 84, 112, 146],
      });
      b.curls(T ? m.hAsh : m.hBrown, [[-90, 0.08, 0.056], [-72, 0.15, 0.056], [-48, 0.215, 0.05], [-16, 0.246, 0.046], [20, 0.25, 0.048], [50, 0.222, 0.05], [74, 0.15, 0.056], [92, 0.082, 0.056], [-126, 0.09, 0.06], [126, 0.1, 0.06], [180, 0.08, 0.066], [178, 0.18, 0.06]], { rw: 0.182, rd: 0.186 });
    }, { z: 0.022 });
    this.stoop = 0.03;
    if (T) {
      this.headRoll = 0.07;
      this.spread = 0.18;
    }
  }

  build_ownerTrue() {
    this.build_owner({ true: true });
    this.stiff = true;
  }

  // ───────── 제복 입은 사람들 ─────────

  uniform(o) {
    const { m } = this.lib;
    this.legs({ x: 0.098, hip: 0.9, knee: 0.48, w: [0.172, 0.142, 0.134], mat: o.leg, shoe: (b) => b.shoe(m.oShoe, m.oBelt, { len: 0.27 }) });
    this.torso(0.94, (b) => {
      b.loft(o.leg, [[0.84, 0.345, 0.232], [0.985, 0.35, 0.238]], { n: 8, k: 0.78, ur: 2, v0: 0.7 });
      b.loft(o.shirt, [[0.965, 0.365, 0.25], [1.09, 0.385, 0.262], [1.24, 0.425, 0.268], [1.37, 0.446, 0.244], [1.44, 0.37, 0.19], [1.488, 0.158, 0.148]], { n: 8, k: 0.76, jit: 0.006, vary: 0.16 });
      this.belt(b, 0.972, 0.372, 0.258, o.buckle);
      this.collar(b, o.plain, 1.482);
      b.loft(o.skin, [[1.45, 0.104, 0.108, 0, -0.004], [1.54, 0.1, 0.106, 0, 0]], { n: 6 });
      for (const s of [-1, 1]) b.taper(o.plain, s * 0.158, 1.422, 1.436, -0.002, [0.1, 0.056], [0.098, 0.052], { ox: -s * 0.012 });
      o.extra?.(b);
    });
    this.arms({ x: 0.247, y: 1.385, up: 0.28, lo: 0.262, r: [0.125, 0.106, 0.09], mat: o.arm, hand: o.skin, jit: 0.006 });
  }

  build_guard() {
    const { m } = this.lib;
    this.uniform({ leg: m.cNavyLeg, shirt: m.cGuard, arm: m.cGuardArm, plain: m.cGuardArm, skin: m.sTan });
    this.face(1.5, (b) => {
      b.head(m.fGuard, m.sTan, { jaw: 1.06 });
      this.crop(b, m.hBlack, { top: 0.262, rw: 0.19, rd: 0.2 });
      this.cap(b, m.oCap, m.oBadge);
    });
    // 오른손에 손전등, 왼손에 결재판
    this.part((b) => {
      b.tube(m.oBelt, [0, -0.09, -0.07], [0, -0.09, 0.12], 0.02, 6, { capStart: true });
      b.tube(m.oBelt, [0, -0.09, 0.12], [0, -0.09, 0.185], 0.026, 6, { r1: 0.036, capEnd: true, capMat: m.oLens });
    }, this.limbs.handL);
    this.part((b) => {
      b.box({ side: m.oCarton, front: m.oCarton }, 0.034, -0.05, 0.02, 0.012, 0.26, 0.19);
      b.box({ side: m.oNote }, 0.044, -0.056, 0.02, 0.006, 0.23, 0.165);
      b.box({ side: m.oSteel }, 0.048, 0.07, 0.02, 0.012, 0.02, 0.06);
    }, this.limbs.handR);
  }

  build_exguard() {
    const { m } = this.lib;
    this.uniform({ leg: m.cNavyLegOld, shirt: m.cExguard, arm: m.cExguardArm, plain: m.cExguardArm, skin: m.sPale });
    this.face(1.492, (b) => {
      b.head(m.fExguard, m.sPale, { w: 0.98, jaw: 0.94, cheek: 0.94 });
      this.crop(b, m.hGray, {
        top: 0.266, rw: 0.188, rd: 0.2, bump: 0.004,
        line: [[-180, 0.05], [-112, 0.09], [-82, 0.142], [-60, 0.2], [-34, 0.236], [0, 0.226], [34, 0.24], [60, 0.2], [82, 0.142], [112, 0.09], [180, 0.05]],
      });
    }, { z: 0.02 });
    this.stoop = 0.07;
    this.headPitch = 0.12;
    // 뜯긴 민원 일지
    this.part((b) => {
      b.box({ side: m.oNote, front: m.oNote }, -0.02, -0.11, 0.05, 0.014, 0.13, 0.1);
      b.box({ side: m.oBelt }, -0.02, -0.044, 0.05, 0.02, 0.012, 0.1);
    }, this.limbs.handR);
    this.half = [null, [-0.5, -0.26, -1.18]];
  }

  build_police() {
    const { m } = this.lib;
    this.uniform({ leg: m.cPoliceLeg, shirt: m.cPolice, arm: m.cPoliceArm, plain: m.cPoliceArm, skin: m.sFair, extra: (b) => {
      // 무전기와 권총집
      b.box({ side: m.oBelt }, -0.196, 0.93, 0.02, 0.05, 0.13, 0.07).box({ side: m.oBelt }, -0.15, 0.98, 0.115, 0.05, 0.06, 0.03);
      b.box({ side: m.oBelt }, 0.196, 0.95, 0.03, 0.045, 0.1, 0.05).box({ side: m.oBelt }, 0.13, 0.98, 0.124, 0.06, 0.05, 0.03);
      b.tube(m.oBelt, [0.2, 1.0, 0.03], [0.2, 1.08, 0.03], 0.006, 4);
    } });
    this.face(1.505, (b) => {
      b.head(m.fPolice, m.sFair, { jaw: 1.02 });
      this.crop(b, m.hBlack, { top: 0.25, rw: 0.188, rd: 0.198 });
      // 정모
      b.loft(m.oBelt, [[0.196, 0.2, 0.212], [0.222, 0.202, 0.214]], { n: 10, k: 0.92 });
      b.loft(m.oCapDark, [[0.22, 0.206, 0.218], [0.272, 0.292, 0.292, 0, 0.006], [0.292, 0.27, 0.262, 0, -0.012], [0.3, 0.16, 0.15, 0, -0.03]], { n: 10, k: 0.92, top: true, vary: 0.16 });
      const y = 0.2;
      const p = [[-0.086, y + 0.004, 0.066], [-0.054, y - 0.026, 0.142], [0.054, y - 0.026, 0.142], [0.086, y + 0.004, 0.066]];
      const c = [0, y + 0.008, 0.09];
      for (let i = 0; i < 3; i++) b.tri(m.oShoe, p[i], p[i + 1], c, [0, 0], [1, 0], [0.5, 1], 1.1).tri(m.oShoe, p[i + 1], p[i], [0, y - 0.002, 0.088], [0, 0], [1, 0], [0.5, 1], 0.5);
      b.plate(m.oEmblem, [-0.028, 0.222, 0.114], [0.028, 0.222, 0.114], [0.03, 0.278, 0.15], [-0.03, 0.278, 0.15]);
    });
  }

  // ───────── 202호 윤서진 ─────────

  build_yun() {
    const { m } = this.lib;
    this.legs({ x: 0.082, hip: 0.84, knee: 0.46, w: [0.152, 0.122, 0.112], mat: m.cJeans, shoe: (b) => {
      b.shoe(m.oSneaker, m.oSole, { w: 0.084, len: 0.24, z: 0.04 });
      for (const z of [0.05, 0.075, 0.1]) b.box({ side: m.oSole, top: m.oSole }, 0, 0.066 + (0.05 - z) * 0.32, z, 0.05, 0.006, 0.008);
    } });
    this.torso(0.88, (b) => {
      b.loft(m.cJeans, [[0.8, 0.31, 0.212], [0.93, 0.305, 0.208]], { n: 8, k: 0.8, ur: 2, v0: 0.7 });
      b.loft(m.cScrub, [[0.865, 0.318, 0.222], [1.0, 0.31, 0.216], [1.14, 0.33, 0.232, 0, 0.004], [1.262, 0.34, 0.2], [1.325, 0.28, 0.158], [1.372, 0.13, 0.126]], { n: 8, k: 0.8, jit: 0.004 });
      b.loft(m.cHoodie, [[0.862, 0.368, 0.268], [0.99, 0.372, 0.27], [1.14, 0.378, 0.272], [1.27, 0.382, 0.238], [1.332, 0.318, 0.192], [1.366, 0.192, 0.164]], { n: 10, k: 0.82, a0: 23, a1: 337, jit: 0.006, vary: 0.2 });
      // 뒤로 넘긴 후드
      b.loft(m.cHood, [[1.262, 0.24, 0.12, 0, -0.112], [1.32, 0.286, 0.176, 0, -0.088], [1.378, 0.222, 0.17, 0, -0.05]], { n: 8, top: true, jit: 0.008, vary: 0.24 });
      b.loft(m.cHood, [[1.302, 0.226, 0.19, 0, 0.004], [1.376, 0.166, 0.156, 0, -0.012]], { n: 8, a0: 34, a1: 326, vary: 0.2 });
      for (const s of [-1, 1]) b.box({ side: m.oWhite }, s * 0.066, 1.225, 0.127, 0.008, 0.14, 0.006);
      b.loft(m.sFair, [[1.33, 0.09, 0.094, 0, -0.004], [1.43, 0.084, 0.09, 0, 0]], { n: 6 });
    });
    this.arms({ x: 0.196, y: 1.275, up: 0.25, lo: 0.24, r: [0.108, 0.094, 0.082], mat: m.cHoodArm, hand: m.sFair, hs: 0.86, puff: 0.006, cuff: 0.84, jit: 0.005 });
    this.face(1.384, (b) => {
      b.head(m.fYun, m.sFair, { s: 0.965, w: 0.98, jaw: 0.88, cheek: 0.98, nose: 0.8 });
      b.hair(m.hDark, {
        top: 0.272, rw: 0.202, rd: 0.214, z: -0.014, bump: 0.004, m: 4, vary: 0.34, tz: 0.02,
        line: [[-180, 0.075], [-112, 0.088], [-84, 0.1], [-60, 0.146], [-30, 0.196], [0, 0.23], [30, 0.196], [60, 0.146], [84, 0.1], [112, 0.088], [180, 0.075]],
      });
      // 묶은 머리와 흘러나온 가닥
      b.loft(m.hDark, [[-0.03, 0.03, 0.03, 0, -0.128], [0.05, 0.07, 0.062, 0, -0.142], [0.11, 0.076, 0.07, 0, -0.132], [0.15, 0.04, 0.05, 0, -0.112]], { n: 6, top: true, bottom: true, jit: 0.006, vary: 0.4 });
      b.strands(m.hDark, [[-22, 0.232, 0.1, 0.05, 0.008, -0.034], [22, 0.232, 0.1, 0.05, 0.008, 0.034], [-66, 0.16, 0.19, 0.024, 0.004, 0.008], [66, 0.16, 0.18, 0.024, 0.006, -0.006], [-80, 0.13, 0.15, 0.018, 0.002, 0], [82, 0.13, 0.12, 0.016, 0.004, 0]], { rw: 0.2, rd: 0.208 });
    }, { z: 0.014 });
    // 천 가방
    this.tote = this.part((b) => {
      const { m: M } = this.lib;
      for (const x of [-0.018, 0.018]) for (const z of [-0.055, 0.055]) b.tube(M.cTote, [x, -0.3, z], [0, -0.1, z * 0.2], 0.007, 4);
      b.taper(M.cTote, 0, -0.6, -0.3, 0, [0.075, 0.2], [0.05, 0.215]);
    }, this.limbs.handR);
    this.eye = 1.52;
  }

  // ───────── 오태민 ─────────

  build_oh() {
    const { m } = this.lib;
    this.legs({ x: 0.1, hip: 0.89, knee: 0.48, w: [0.178, 0.148, 0.14], mat: m.cSlacks, shoe: (b) => b.shoe(m.oShoe, m.oBelt, { len: 0.27 }) });
    this.torso(0.93, (b) => {
      b.loft(m.cSlacks, [[0.83, 0.35, 0.238], [0.97, 0.355, 0.242]], { n: 8, k: 0.78, ur: 2, v0: 0.7 });
      b.loft(m.cJumperHem, [[0.93, 0.384, 0.27], [0.985, 0.392, 0.278]], { n: 8, k: 0.8, bottom: true });
      b.loft(m.cJumper, [[0.975, 0.396, 0.284], [1.05, 0.452, 0.318], [1.22, 0.468, 0.31], [1.36, 0.474, 0.272], [1.435, 0.392, 0.21], [1.486, 0.172, 0.16]], { n: 8, k: 0.78, jit: 0.009, vary: 0.22 });
      this.collar(b, m.cJumperHem, 1.482, { w: 0.084, z: 0.082 });
      b.loft(m.sTan, [[1.44, 0.106, 0.11, 0, -0.004], [1.54, 0.102, 0.108, 0, 0]], { n: 6 });
    });
    this.arms({ x: 0.262, y: 1.375, up: 0.28, lo: 0.262, r: [0.142, 0.124, 0.104], mat: m.cJumperArm, hand: m.sTan, puff: 0.014, cuff: 0.78, jit: 0.008 });
    this.face(1.5, (b) => {
      b.head(m.fOh, m.sTan, { jaw: 1.02 });
      this.crop(b, m.hBlack, { bump: 0.007, tx: -0.02, line: [[-180, 0.05], [-112, 0.085], [-82, 0.13], [-58, 0.17], [-34, 0.216], [-10, 0.192], [24, 0.186], [54, 0.176], [82, 0.13], [112, 0.085], [180, 0.05]] });
    });
  }

  // ───────── 101호 박순덕 ─────────

  build_granny() {
    const { m } = this.lib;
    this.legs({ x: 0.09, hip: 0.67, knee: 0.36, w: [0.196, 0.174, 0.116], bag: 0.05, cuff: 0.86, end: 0.1, mat: m.cMombbae, ankle: m.sOld, jit: 0.009, shoe: (b) => {
      b.loft(m.sOld, [[0.04, 0.066, 0.08], [0.13, 0.062, 0.074]], { n: 6 });
      b.shoe(m.oRubber, m.oRubber, { w: 0.084, len: 0.225, z: 0.036 });
    } });
    this.torso(0.7, (b) => {
      b.loft(m.cMombbae, [[0.6, 0.35, 0.28], [0.74, 0.345, 0.275]], { n: 8, k: 0.8, jit: 0.006, ur: 2, v0: 0.7 });
      b.loft(m.cGranny, [[0.675, 0.37, 0.296], [0.79, 0.362, 0.286], [0.92, 0.37, 0.28, 0, -0.008], [1.04, 0.374, 0.262, 0, -0.024], [1.105, 0.31, 0.208, 0, -0.02], [1.15, 0.15, 0.146]], { n: 8, k: 0.8, jit: 0.007, vary: 0.18 });
      b.loft(m.sOld, [[1.11, 0.098, 0.102, 0, 0], [1.2, 0.09, 0.098, 0, 0.012]], { n: 6 });
    });
    this.arms({ x: 0.196, y: 1.07, up: 0.215, lo: 0.205, r: [0.116, 0.104, 0.088], mat: m.cGrannyArm, hand: m.sOld, hs: 0.9, cuff: 0.86, jit: 0.007 });
    this.face(1.15, (b) => {
      b.head(m.fGranny, m.sOld, { s: 0.95, w: 1.0, jaw: 0.98, cheek: 0.98 });
      b.hair(m.hWhite, {
        top: 0.274, rw: 0.228, rd: 0.226, z: -0.012, bump: 0.011, m: 4, vary: 0.34, curl: 0.88,
        line: [[-180, 0.05], [-112, 0.064], [-84, 0.092], [-58, 0.158], [-26, 0.2], [0, 0.204], [26, 0.2], [58, 0.158], [84, 0.092], [112, 0.064], [180, 0.05]],
      });
    }, { z: 0.034 });
    this.stoop = 0.62;
    this.eye = 1.1;
    this.posed = POSES.lap;
    this.shuffle = true;
  }

  // ───────── 201호 차병호 ─────────

  build_cha() {
    const { m } = this.lib;
    this.legs({ x: 0.106, hip: 0.88, knee: 0.46, w: [0.212, 0.196, 0.118], bag: 0.062, cuff: 0.86, end: 0.13, mat: m.cBaji, jit: 0.012, shoe: (b) => {
      b.loft(m.cBaji, [[0.06, 0.092, 0.104], [0.15, 0.094, 0.106]], { n: 6, vary: 0.2 });
      b.shoe(m.oStraw, m.oStraw, { w: 0.092, len: 0.26 });
    } });
    this.torso(0.92, (b) => {
      b.loft(m.cBaji, [[0.8, 0.4, 0.29], [0.98, 0.37, 0.26]], { n: 8, k: 0.8, jit: 0.006, ur: 2, v0: 0.7 });
      b.loft(m.cJeogori, [[0.875, 0.51, 0.35], [0.99, 0.484, 0.326], [1.16, 0.468, 0.296], [1.34, 0.468, 0.256], [1.42, 0.38, 0.2], [1.474, 0.164, 0.15]], { n: 8, k: 0.8, jit: 0.01, vary: 0.2 });
      b.loft(m.cGoreum, [[1.435, 0.2, 0.184], [1.49, 0.134, 0.138, 0, -0.006]], { n: 8, a0: 26, a1: 334, vary: 0.2 });
      // 고름
      const z = 0.158;
      b.plate(m.cGoreum, [-0.045, 1.205, z], [-0.002, 1.2, z + 0.004], [0.012, 1.262, z - 0.002], [-0.035, 1.262, z - 0.004], { vary: 0.2 });
      b.plate(m.cGoreum, [0.0, 1.216, z + 0.002], [0.1, 1.212, z - 0.016], [0.104, 1.262, z - 0.02], [0.0, 1.25, z], { vary: 0.3 });
      b.plate(m.cGoreum, [-0.07, 1.02, z + 0.012], [-0.034, 1.012, z + 0.014], [-0.012, 1.21, z + 0.002], [-0.042, 1.21, z], { vary: 0.3 });
      b.plate(m.cGoreum, [-0.03, 0.96, z + 0.014], [0.002, 0.952, z + 0.016], [0.004, 1.21, z + 0.002], [-0.026, 1.21, z + 0.002], { vary: 0.3 });
      b.loft(m.sPale, [[1.44, 0.092, 0.098, 0, -0.004], [1.53, 0.086, 0.094, 0, 0]], { n: 6 });
    });
    this.arms({ x: 0.255, y: 1.375, up: 0.28, lo: 0.265, r: [0.138, 0.142, 0.152], mat: m.cJeogoriArm, hand: m.sPale, inside: m.cVoid, bare: 0.02, jit: 0.01 });
    this.face(1.486, (b) => {
      b.head(m.fCha, m.sPale, { w: 0.97, jaw: 0.88, cheek: 0.95, nose: 1.1 });
      this.crop(b, m.hBlack, { top: 0.284, rw: 0.206, rd: 0.216, bump: 0.011, fray: 5, line: [[-180, 0.05], [-112, 0.07], [-82, 0.12], [-54, 0.182], [-20, 0.212], [20, 0.208], [54, 0.176], [82, 0.12], [112, 0.07], [180, 0.05]] });
      b.strands(m.hBlack, [[-40, 0.226, 0.09, 0.034, 0.01, 0.01], [-22, 0.236, 0.076, 0.032, 0.014, -0.012], [-6, 0.236, 0.086, 0.034, 0.012, 0.012], [12, 0.236, 0.066, 0.03, 0.014, -0.006], [30, 0.23, 0.092, 0.034, 0.01, 0.01], [50, 0.21, 0.1, 0.034, 0.012, 0], [-60, 0.2, 0.09, 0.034, 0.014, 0], [-84, 0.17, 0.078, 0.036, 0.018, 0], [84, 0.17, 0.08, 0.036, 0.02, 0], [-116, 0.13, 0.07, 0.04, 0.018], [116, 0.13, 0.075, 0.04, 0.018]], { rw: 0.204, rd: 0.212 });
    });
    this.spread = 0.15;
  }

  // ───────── 401호의 것 ─────────

  build_thing() {
    const { m } = this.lib;
    this.legs({ x: 0.12, hip: 1.08, knee: 0.58, w: [0.158, 0.13, 0.12], bag: 0.012, end: 0.2, mat: m.cRagLeg, ankle: m.sBurnt, jit: 0.012, shoe: (b) => {
      b.loft(m.sBurnt, [[0.05, 0.062, 0.076], [0.3, 0.076, 0.084], [0.56, 0.088, 0.096]], { n: 5, jit: 0.004 });
      b.taper(m.sBurnt, 0, 0, 0.062, 0.05, [0.092, 0.25], [0.06, 0.12], { oz: -0.05 });
      for (const x of [-0.03, -0.01, 0.01, 0.03]) b.taper(m.sBurnt, x, 0, 0.02, 0.19, [0.014, 0.05], [0.012, 0.03], { oz: -0.01 });
    } });
    this.torso(1.1, (b) => {
      b.loft(m.sBurnt, [[1.0, 0.27, 0.18], [1.2, 0.26, 0.17], [1.44, 0.36, 0.2], [1.68, 0.44, 0.2], [1.8, 0.32, 0.15], [1.9, 0.1, 0.11, 0, 0.02]], { n: 6, jit: 0.008 });
      b.loft(m.cRagLeg, [[0.98, 0.31, 0.21], [1.16, 0.3, 0.2]], { n: 8, jit: 0.006 });
      b.loft(m.cRag, [[0.93, 0.4, 0.28], [1.12, 0.36, 0.25], [1.36, 0.42, 0.262], [1.6, 0.53, 0.276], [1.72, 0.54, 0.25], [1.79, 0.42, 0.19], [1.84, 0.19, 0.16]], { n: 9, k: 0.84, jit: 0.016, vary: 0.34 });
      this.collar(b, m.cRag, 1.83, { w: 0.09, z: 0.086 });
    });
    this.arms({ x: 0.29, y: 1.735, up: 0.4, lo: 0.4, r: [0.112, 0.084, 0.062], mat: m.cRagArm, fore: m.sBurnt, hand: m.sBurnt, claw: true, jit: 0.007 });
    // 소매 밑으로 드러난 마른 팔
    for (const K of ['L', 'R']) this.part((b) => b.loft(m.sBurnt, [[-0.42, 0.062, 0.07], [-0.1, 0.074, 0.08], [0.0, 0.08, 0.09]], { n: 5, jit: 0.004 }), this.limbs[`arm${K}`], [0, 0, 0], 41);
    this.face(1.87, (b) => {
      b.head(m.cVoid, m.cVoid, { s: 1.04, w: 0.95, jaw: 0.86, cheek: 0.9, ears: false, nose: 0.5 });
      this.crop(b, m.cVoid, { top: 0.31, rw: 0.236, rd: 0.246, bump: 0.016, fray: 8, line: [[-180, -0.02], [-112, 0.0], [-82, 0.03], [-54, 0.13], [-20, 0.19], [20, 0.18], [54, 0.12], [82, 0.03], [112, 0], [180, -0.02]] });
      const L = [];
      for (let i = 0; i < 20; i++) {
        const d = -170 + i * 18;
        L.push([d, 0.2 - Math.abs(d) * 0.0006 + (i % 3) * 0.012, (Math.abs(d) < 40 ? 0.12 : 0.2) + (i % 4) * 0.024, 0.045, 0.02 + (i % 3) * 0.012, ((i % 5) - 2) * 0.007]);
      }
      b.strands(m.cVoid, L, { rw: 0.236, rd: 0.242 });
    }, { z: 0.05 });
    // 얼굴 둘레에서 끓는 검은 도트
    this.fuzz = this.part((b) => {
      b.loft(m.dots, [[-0.05, 0.2, 0.2], [0.05, 0.3, 0.31], [0.18, 0.33, 0.34], [0.3, 0.24, 0.25], [0.36, 0.08, 0.08]], { n: 8, k: 0.9, jit: 0.012 });
      b.loft(m.dots, [[-0.02, 0.16, 0.18, 0, 0.01], [0.08, 0.24, 0.26, 0, 0.01], [0.2, 0.25, 0.27, 0, 0.005], [0.3, 0.14, 0.15]], { n: 7, k: 0.9, jit: 0.01 });
    }, this.head, [0, 0, 0], 43);
    this.stoop = 0.1;
    this.headRoll = 0.16;
    this.spread = 0.2;
    this.eye = 2.0;
    this.odd = true;
  }

  // ───────── 바깥에서 온 사람들 ─────────

  build_courier() {
    const { m } = this.lib;
    this.legs({ x: 0.102, hip: 0.88, knee: 0.48, w: [0.186, 0.162, 0.15], bag: 0.008, mat: m.cCargo, jit: 0.008, shoe: (b) => b.shoe(m.oShoe, m.oBelt, { len: 0.275, w: 0.1 }) });
    this.torso(0.92, (b) => {
      b.loft(m.cCargo, [[0.82, 0.355, 0.245], [0.96, 0.36, 0.248]], { n: 8, k: 0.78, ur: 2, v0: 0.7 });
      b.loft(m.cVest, [[0.9, 0.42, 0.29], [1.04, 0.43, 0.3], [1.2, 0.448, 0.3], [1.34, 0.444, 0.262], [1.42, 0.37, 0.2], [1.464, 0.164, 0.152]], { n: 8, k: 0.78, jit: 0.006, vary: 0.16 });
      b.loft(m.sFair, [[1.42, 0.104, 0.108, 0, -0.004], [1.52, 0.1, 0.106]], { n: 6 });
    });
    this.arms({ x: 0.245, y: 1.355, up: 0.275, lo: 0.255, r: [0.132, 0.114, 0.094], mat: m.cBlueArm, hand: m.sFair, jit: 0.008, puff: 0.006 });
    const parcel = this.part((b) => b.box({ front: m.oCarton, back: m.oCarton, side: m.oCarton, top: m.oCarton }, 0, 1.03, 0.4, 0.46, 0.27, 0.32), this.trunk, [0, -0.92, 0]);
    // 상자를 안고 있을 때와 내려놓은 뒤
    this.carry = (on) => {
      parcel.visible = on;
      this.pose(on ? 'carry' : null);
    };
    this.face(1.474, (b) => {
      b.head(m.fCourier, m.sFair, { jaw: 1.02 });
      this.crop(b, m.hBlack, { top: 0.258, rw: 0.188, rd: 0.198 });
      this.cap(b, m.oCap, m.oPatch);
    });
    this.carry(true);
  }

  build_anchor() {
    const { m } = this.lib;
    this.legs({ x: 0.096, hip: 0.91, knee: 0.49, w: [0.168, 0.14, 0.132], mat: m.cSuitLeg, shoe: (b) => b.shoe(m.oShoe, m.oBelt, { len: 0.27 }) });
    this.torso(0.95, (b) => {
      b.loft(m.cSuitLeg, [[0.85, 0.34, 0.23], [1.0, 0.345, 0.234]], { n: 8, k: 0.78, ur: 2, v0: 0.7 });
      b.loft(m.cSuit, [[0.84, 0.43, 0.286], [0.99, 0.408, 0.272], [1.14, 0.408, 0.27], [1.3, 0.45, 0.272], [1.4, 0.462, 0.236], [1.462, 0.374, 0.186], [1.506, 0.158, 0.146]], { n: 8, k: 0.76, jit: 0.004, vary: 0.14 });
      this.collar(b, m.oWhite, 1.5, { w: 0.07, z: 0.074 });
      b.loft(m.sFair, [[1.46, 0.1, 0.106, 0, -0.004], [1.56, 0.097, 0.104]], { n: 6 });
    });
    this.arms({ x: 0.253, y: 1.402, up: 0.285, lo: 0.265, r: [0.122, 0.104, 0.09], mat: m.cSuitArm, hand: m.sFair, jit: 0.004 });
    this.face(1.518, (b) => {
      b.head(m.fAnchor, m.sFair, { jaw: 0.98 });
      this.crop(b, m.hBlack, { top: 0.288, rw: 0.202, rd: 0.212, bump: 0.005, tx: 0.03, line: [[-180, 0.05], [-112, 0.085], [-82, 0.132], [-56, 0.17], [-30, 0.2], [0, 0.216], [26, 0.226], [54, 0.186], [82, 0.132], [112, 0.085], [180, 0.05]] });
    });
  }

  // ───────── 동작 ─────────

  /** 자세를 바꾼다. 이름이 없으면 원래 서 있던 모습으로 */
  pose(name) {
    this.posed = name ? POSES[name] : this.home;
    return this;
  }

  set reach(on) {
    this._reach = on;
    this.pose(on ? 'reach' : null);
  }

  get reach() {
    return !!this._reach;
  }

  show(x, y, z, yaw = 0) {
    this.group.visible = true;
    this.group.position.set(x, y, z);
    this.group.rotation.set(0, yaw, 0);
    this.speed = 0;
    this.path = null;
    this.onArrive = null;
    this.lookTarget = null;
    this.headYaw = 0;
    this.headPitch = this.kind === 'exguard' ? 0.12 : 0;
    this._hy = this._hp = 0;
    this._reach = false;
    this.pose(null);
    this.carry?.(true);
    return this;
  }

  hide() {
    this.group.visible = false;
    this.path = null;
    this.onArrive = null;
    return this;
  }

  get visible() {
    return this.group.visible;
  }

  get pos() {
    return this.group.position;
  }

  faceTo(x, z) {
    this.group.rotation.y = Math.atan2(x - this.pos.x, z - this.pos.z);
    return this;
  }

  /** 점들을 차례로 지나간다. 각 점은 [x,y,z] */
  walk(points, speed, done) {
    this.path = points.map((p) => new THREE.Vector3(...p));
    this.speed = speed;
    this.onArrive = done ?? null;
    return this;
  }

  update(dt, time) {
    if (this.path?.length) {
      const t = this.path[0];
      const p = this.pos;
      const dx = t.x - p.x;
      const dy = t.y - p.y;
      const dz = t.z - p.z;
      const d = Math.hypot(dx, dy, dz);
      const s = this.speed * dt;
      if (d <= s) {
        p.copy(t);
        this.path.shift();
        if (!this.path.length) {
          this.speed = 0;
          const cb = this.onArrive;
          this.onArrive = null;
          cb?.();
        }
      } else {
        p.x += (dx / d) * s;
        p.y += (dy / d) * s;
        p.z += (dz / d) * s;
        const want = Math.atan2(dx, dz);
        let da = want - this.group.rotation.y;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        this.group.rotation.y += da * Math.min(1, dt * 8);
      }
    }
    this.animate(dt, time);
  }

  animate(dt, time) {
    const v = this.speed;
    const L = this.limbs;
    const P = this.posed;
    this.phase += dt * v * 3.6;
    const q = Math.floor(time * STEP) / STEP;
    const w = Math.floor(this.phase * 2.2) / 2.2;
    const go = v > 0.05;
    const amp = go ? Math.min(0.62, 0.1 + v * 0.26) * (this.shuffle ? 0.55 : 1) : 0;
    const s = Math.sin(w * 1.6);
    const c = Math.cos(w * 1.6);
    const breath = Math.sin(q * 1.1 + this.phase);
    const lean = this.stoop ?? 0;
    const kneel = P?.leg;
    for (const [K, d] of [['L', -1], ['R', 1]]) {
      const S = s * -d;
      const C = c * -d;
      L[`leg${K}`].rotation.x = kneel && !go ? kneel[0] : S * amp;
      L[`kne${K}`].rotation.x = kneel && !go ? kneel[1] : go ? Math.max(0, -C) * amp * 1.5 + 0.06 : this.shuffle ? 0.12 : 0.02;
      if (this.shuffle && !kneel) L[`leg${K}`].rotation.x -= 0.06;
      const arm = L[`arm${K}`];
      const elb = L[`elb${K}`];
      const one = this.half?.[d < 0 ? 0 : 1];
      if (P || one) {
        const [ax, az, ex] = one ?? P.arm;
        const wob = this._reach ? Math.sin(q * 9 + d) * 0.06 : breath * 0.012;
        arm.rotation.set(ax - lean + wob, 0, -d * (one ? -az : az));
        elb.rotation.x = ex + (this._reach ? Math.cos(q * 8 + d) * 0.07 : 0);
      } else {
        arm.rotation.set(-lean * 0.9 + (go ? -S * amp * 0.8 : breath * 0.02), 0, d * this.spread);
        elb.rotation.x = go ? -0.22 - Math.max(0, S) * amp * 0.6 : -0.1;
      }
    }
    this.body.position.y = (go ? Math.abs(s) * 0.035 * this.bob : 0) - (kneel && !go ? P.drop : 0);
    this.body.rotation.z = go ? s * 0.035 : this.stiff ? 0 : Math.sin(q * 0.8 + this.phase) * 0.01;
    this.trunk.rotation.x = lean + breath * 0.008;
    if (this.flap) {
      this.flap.rotation.x = go ? Math.max(-0.05, -Math.abs(s) * amp * 0.5) : breath * 0.012;
      this.flapBack.rotation.x = go ? Math.abs(s) * amp * 0.5 : -breath * 0.012;
    }
    if (this.fuzz && this._q !== q) {
      const { value } = this.lib.m.dots.uniforms.uUvOff;
      value.set(Math.random(), Math.random());
      this.fuzz.rotation.y = Math.random() * 6.3;
      // 가끔 한 토막씩 건너뛴 것처럼 머리가 꺾인다
      if (Math.random() < 0.07) this._tw = (Math.random() - 0.5) * 0.7;
      else if (Math.random() < 0.3) this._tw = 0;
    }
    this._q = q;
    let hy = this.headYaw;
    let hp = this.headPitch + (P?.head ?? 0);
    if (this.lookTarget) {
      const lt = this.lookTarget;
      const rel = Math.atan2(lt.x - this.pos.x, lt.z - this.pos.z) - this.group.rotation.y;
      hy = Math.max(-1.5, Math.min(1.5, Math.atan2(Math.sin(rel), Math.cos(rel))));
      const dist = Math.hypot(lt.x - this.pos.x, lt.z - this.pos.z);
      hp = -Math.atan2(lt.y - (this.pos.y + this.eye), dist) * 0.9;
    }
    const k = Math.min(1, dt * (this.headSpeed ?? 5));
    this._hy = (this._hy ?? 0) + (hy - (this._hy ?? 0)) * k;
    this._hp = (this._hp ?? 0) + (hp - (this._hp ?? 0)) * k;
    const qz = (n) => Math.round(n * 26) / 26;
    this.head.rotation.set(qz(this._hp) - lean * 0.92, qz(this._hy), this.headRoll + (this._tw ?? 0));
  }
}
