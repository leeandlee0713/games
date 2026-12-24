import * as THREE from 'three';
import { Sculpt } from './Sculpt.js';
import { ps1 } from '../engine/PS1Material.js';
import { Paint, fbm } from '../engine/ProceduralTextures.js';

/**
 * 옛 근무복을 입은 키 큰 사람. 머리카락도 눈썹도 없고, 얼굴만 흑백 복사본처럼 떠 보인다.
 *
 *  - 눈에 보이기만 한다. 충돌도, 소리도, 게임 수치를 건드리는 코드도 없다.
 *  - 모든 면이 LAYER 층에 있다. 이 층은 사람의 눈(책상, 외근)만 켜 두므로 CCTV 에는 그려지지 않는다.
 *  - 정면은 +z. 자세는 pose() 에 값으로 넘기고, 팔다리는 닿을 자리에 맞춰 스스로 굽는다.
 */
export const LAYER = 2;

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const bell = (x, cx, rx, y, cy, ry) => Math.exp(-(((x - cx) / rx) ** 2) - ((y - cy) / ry) ** 2);

// ───────── 치수 (m) ─────────

const HEAD = 1.36; // 보통 사람의 머리에 대한 배율
const FACE = 0.256 * HEAD; // 턱에서 정수리까지
export const HIP = 1.28; // 곧게 섰을 때 골반의 높이
const WAIST = 0.1;
const SHOULDER = [0.2, 0.655];
const NECK = [0.715, 0.15];
const ARM = [0.53, 0.62];
const LEG = [0.6, 0.575];
const LEG_X = 0.092;
const ANKLE = 0.09;

// ───────── 그림 ─────────

/** 얼굴의 높낮이. 단위는 머리 높이이고, 턱 끝이 y 0, 정수리가 y 1 이다 */
function relief(x, y) {
  const both = (cx, rx, cy, ry) => bell(x, -cx, rx, y, cy, ry) + bell(x, cx, rx, y, cy, ry);
  const half = 0.32 - 0.16 * smooth(0.42, 0, y) - 0.17 * smooth(0.74, 1.02, y);
  let z = 0.34 * Math.sqrt(Math.max(0, 1 - clamp(Math.abs(x) / half) ** 2.5)) * (1 - 0.3 * smooth(0.72, 1, y) ** 1.5);
  z += 0.022 * bell(x, 0, 0.24, y, 0.6, 0.035) + 0.018 * bell(x, 0, 0.16, y, 0.76, 0.1);
  z -= 0.05 * both(0.14, 0.075, 0.5, 0.05);
  z += 0.028 * both(0.215, 0.06, 0.39, 0.045);
  z -= 0.034 * both(0.185, 0.055, 0.24, 0.09);
  // 콧등은 좁고 끝으로 갈수록 솟는다
  const n = smooth(0.255, 0.285, y) * smooth(0.56, 0.44, y);
  z += n * (0.03 + 0.055 * smooth(0.5, 0.29, y)) * Math.exp(-((x / (0.026 + 0.028 * smooth(0.42, 0.28, y))) ** 2));
  z += 0.014 * bell(x, 0, 0.1, y, 0.187, 0.014) + 0.016 * bell(x, 0, 0.08, y, 0.142, 0.018);
  z -= 0.012 * bell(x, 0, 0.12, y, 0.105, 0.016);
  z += 0.024 * bell(x, 0, 0.075, y, 0.05, 0.04);
  return z;
}

/** 세로로 긁힌 복사기 자국. 두 픽셀 폭의 줄마다 밝기가 다르고, 군데군데 끊긴다 */
function photocopy(p, amount) {
  const cols = Array.from({ length: Math.ceil(p.w / 2) }, () => (p.r() - 0.5) * 2);
  const f = fbm(p.seed + 5, 6, 3);
  p.map((r, g, b, x, y) => {
    let l = r * 0.3 + g * 0.59 + b * 0.11;
    const c = cols[x >> 1];
    const on = smooth(0.3, 0.6, f((x >> 1) / 24, y / p.h));
    l *= 1 + amount * c * (0.45 + 0.75 * on);
    l += (f(x / p.w, y / p.h) - 0.5) * 16;
    return [l, l, l];
  });
  // 토너가 뭉친 줄과 빠진 줄
  for (let i = 0; i < p.w / 11; i++) {
    const x = Math.floor(p.r() * p.w);
    const y = Math.floor(p.r() * p.h * 0.8);
    p.rect(x, y, 1, 14 + p.r() * p.h * 0.4, p.r() < 0.55 ? '#0b0b0b' : '#f2f2f2', 0.13 + p.r() * 0.13);
  }
  return p;
}

const posterize = (p, n) => p.map((r, g, b) => [r, g, b].map((v) => (Math.round((v / 255) * n) / n) * 255));

function paintFace() {
  const N = 128;
  const p = new Paint(N, N, 404);
  const at = (x, y) => [(x + 0.5) / N - 0.5, 1 - (y + 0.5) / N];
  const L = new THREE.Vector3(-0.36, 0.5, 0.79).normalize();
  const n = new THREE.Vector3();
  const e = 0.006;
  p.fill('#808080').map((r, g, b, x, y) => {
    const [u, v] = at(x, y);
    n.set(relief(u - e, v) - relief(u + e, v), relief(u, v - e) - relief(u, v + e), 2 * e).normalize();
    let k = 0.2 + 0.86 * Math.max(0, n.dot(L)) ** 0.9;
    k *= 1 - 0.34 * smooth(0.16, 0.33, Math.abs(u)) - 0.2 * smooth(0.18, 0, v);
    return [k * 232, k * 232, k * 232];
  });
  // 눈가의 멍 같은 그늘. 눈 안쪽과 눈 밑이 더 짙다
  p.mask('#0a0a0a', (u, v) => {
    const X = Math.abs(u - 0.5);
    const Y = 1 - v;
    return 0.86 * bell(X, 0.138, 0.112, Y, 0.494, 0.084) + 0.34 * bell(X, 0.128, 0.085, Y, 0.418, 0.04) + 0.22 * bell(X, 0.075, 0.03, Y, 0.52, 0.05);
  });
  // 광대 밑으로 꺼진 볼
  p.mask('#141414', (u, v) => 0.36 * bell(Math.abs(u - 0.5), 0.2, 0.05, 1 - v, 0.25, 0.1));
  photocopy(p, 0.085);
  // 콧방울과 콧구멍
  p.mask('#0c0c0c', (u, v) => {
    const X = Math.abs(u - 0.5);
    const Y = 1 - v;
    return 0.95 * bell(X, 0.034, 0.021, Y, 0.262, 0.013) + 0.42 * bell(u, 0.5, 0.075, Y, 0.248, 0.014) + 0.4 * bell(X, 0.074, 0.012, Y, 0.285, 0.03);
  });
  // 다문 입. 입술은 핏기 없이 어둡고, 입꼬리는 아주 조금 처졌다
  const seam = (X) => 0.166 - 0.011 * (X / 0.12) ** 2;
  p.mask('#262626', (u, v) => {
    const X = Math.abs(u - 0.5);
    const d = 1 - v - seam(X);
    const up = d > 0 ? 0.03 - 0.008 * smooth(0.02, 0, X) : 0.034;
    return X < 0.125 ? 0.62 * smooth(up, up * 0.55, Math.abs(d)) * smooth(0.125, 0.085, X) : 0;
  });
  p.mask('#d0d0d0', (u, v) => 0.4 * bell(u, 0.5, 0.055, 1 - v, 0.144, 0.009));
  p.mask('#040404', (u, v) => {
    const X = Math.abs(u - 0.5);
    return X < 0.125 ? smooth(0.0135, 0.0065, Math.abs(1 - v - seam(X))) * smooth(0.127, 0.112, X) : 0;
  });
  // 사백안. 눈꺼풀이 어디에도 닿지 않는 작은 눈동자
  for (const d of [-1, 1]) {
    const cx = 64 + d * 17.8;
    const cy = N * 0.503;
    const inside = (x, y, rx, ry) => {
      // 안쪽 눈구석은 뾰족하고 살짝 낮다
      const X = ((x + 0.5 - cx) * d) / rx;
      const Y = (y + 0.5 - cy - Math.max(0, -X) * 1.1) / ry;
      return Math.hypot(X, Y * (1 + 0.24 * Math.max(0, -X) ** 2));
    };
    const lid = (rx, ry, c, a, soft = 0.09) => p.mask(c, (u, v, x, y) => a * smooth(1 + soft, 1 - soft, inside(x, y, rx, ry)));
    lid(11.6, 9.2, '#050505', 0.86, 0.16);
    lid(9.7, 7.1, '#fbfbfb', 1);
    // 윗눈꺼풀이 드리운 그늘과 흰자위의 가장자리
    p.mask('#5c5c5c', (u, v, x, y) => (inside(x, y, 9.7, 7.1) < 1 ? 0.62 * smooth(cy - 3.2, cy - 6.8, y) + 0.5 * smooth(0.72, 1, inside(x, y, 9.7, 7.1)) : 0));
    p.mask('#020202', (u, v, x, y) => smooth(3.15, 2.45, Math.hypot(x + 0.5 - cx, y + 0.5 - cy)));
  }
  posterize(p, 18);
  // 콧등을 가로지르는 붉은 점 넷
  for (const x of [-7.4, -2.6, 2.2, 7]) p.rect(64 + x - 1, N * 0.592, 3, 3, '#a3151a');
  return p.tex(false);
}

function paintSkull() {
  const p = new Paint(64, 64, 41);
  p.fill('#8c8c8c').grime(0.7, 1.1, 3, 7);
  photocopy(p, 0.085);
  return posterize(p, 17).tex();
}

/** 빛바랜 연청회색 셔츠감. 주름은 세로로 흐르고 갈색 얼룩이 번져 있다 */
function dye(p, o = {}) {
  p.fill(o.base ?? '#98a7b1');
  const f = fbm(p.seed + 3, 5, 4);
  const g = fbm(p.seed + 8, 3, 4);
  p.map((r, gg, b, x, y) => {
    const u = x / p.w;
    const v = y / p.h;
    const k = 0.72 + 0.5 * f(u * 1.7, v * 0.55) + 0.12 * (g(u, v) - 0.5);
    return [r * k, gg * k, b * k];
  });
  p.mask('#6b5136', (u, v) => smooth(0.57, 0.74, g(u + 0.31, v + 0.12)) * (o.stain ?? 0.62));
  p.mask('#39342c', (u, v) => smooth(0.62, 0.8, f(v * 0.8, u + 0.4)) * 0.4);
  for (let i = 0; i < (o.drips ?? 5); i++) p.drip(p.r() * p.w, p.r() * p.h * 0.7, 6 + p.r() * 16, 1 + p.r() * 2, '#5d4630', 0.34);
  return p;
}

function paintShirt() {
  const p = dye(new Paint(64, 96, 77), { drips: 8 });
  // 옆구리로 돌아가는 그늘
  p.mask('#1c242b', (u) => smooth(0.3, 0.5, Math.abs(u - 0.5)) * 0.55);
  p.mask('#1c242b', (u, v) => smooth(0.9, 1, v) * 0.5);
  // 앞단
  p.line(28, 6, 28, 95, '#3b454c', 0.4).line(36, 6, 36, 95, '#d5dee2', 0.24);
  // 덮개 달린 가슴주머니 둘
  for (const x of [8, 39]) {
    p.rect(x, 33, 17, 20, '#c6d1d6', 0.12).frame(x, 33, 17, 20, '#4b565d', '#3a444b', 0.75);
    p.rect(x, 33, 17, 6, '#cdd8dc', 0.22).line(x, 39, x + 8, 41, '#333c42', 0.8).line(x + 8, 41, x + 16, 39, '#333c42', 0.8);
    p.rect(x + 7, 37, 3, 3, '#5d6366').rect(x + 7, 37, 2, 2, '#c1c3bb');
  }
  // 글자를 알아볼 수 없는 명찰
  p.rect(39, 24, 17, 6, '#7f6a3a').frame(39, 24, 17, 6, '#c2a865', '#40331b', 0.9);
  for (const x of [42, 47, 52]) p.rect(x, 26, 3, 3, '#3a2f1c', 0.62).rect(x + 1, 26, 1, 2, '#b39a5c', 0.5);
  p.mask('#6d5c38', (u, v, x, y) => (x > 39 && x < 55 && y > 24 && y < 29 ? 0.3 : 0));
  return p.quant(26).tex(false);
}

function paintTie() {
  const p = new Paint(16, 64, 5);
  p.fill('#2b2723').grime(0.6, 1.25, 5, 3);
  for (let y = -16; y < 64; y += 7) p.line(0, y + 14, 15, y, '#3d352c', 0.5);
  p.mask('#5a4a35', (u, v) => 0.4 * smooth(0.6, 0.9, v) * (u > 0.3 ? 1 : 0.4));
  p.line(0, 0, 0, 63, '#0d0b0a', 0.7).line(15, 0, 15, 63, '#0d0b0a', 0.7);
  return p.quant(26).tex(false);
}

function paintTrousers() {
  const p = new Paint(32, 64, 19);
  p.fill('#282d3b');
  const f = fbm(23, 4, 4);
  p.map((r, g, b, x, y) => {
    const k = 0.62 + 0.72 * f((x / 32) * 1.5, (y / 64) * 0.6);
    return [r * k, g * k, b * k];
  });
  p.line(8, 0, 8, 63, '#4b5265', 0.5).line(9, 0, 9, 63, '#0e1018', 0.55);
  p.mask('#5a4a37', (u, v) => smooth(0.56, 0.74, f(u + 0.4, v + 0.2)) * 0.5);
  p.mask('#6b6252', (u, v) => smooth(0.86, 1, v) * 0.35);
  return p.quant(26).tex();
}

/** 창백한 팔. 힘줄이 세로로 서 있고 손끝으로 갈수록 붉은 기가 빠진다 */
function paintArm() {
  const p = new Paint(32, 64, 61);
  p.fill('#bfada6').grime(0.78, 1.06, 4, 9);
  const f = fbm(71, 7, 3);
  p.mask('#6f6a78', (u, v) => smooth(0.56, 0.72, f(u * 1.4, v * 0.28)) * 0.5);
  p.mask('#e6dcd4', (u, v) => smooth(0.6, 0.76, f(u * 1.6 + 0.5, v * 0.22)) * 0.45);
  p.mask('#8c5f58', (u, v) => smooth(0.12, 0, v) * 0.3 + smooth(0.88, 1, v) * 0.22);
  return p.quant(28).tex();
}

/** 유리에 눌린 손바닥. 손금과 눌린 자리의 핏기가 보인다 */
function paintPalm() {
  const p = new Paint(32, 32, 13);
  p.fill('#c6aea6').grime(0.84, 1.05, 5, 4);
  p.mask('#e2d3ca', (u, v) => 0.7 * bell(u, 0.24, 0.17, v, 0.62, 0.24) + 0.6 * bell(u, 0.76, 0.16, v, 0.62, 0.26) + 0.55 * smooth(0.2, 0.06, v));
  p.mask('#8f655e', (u, v) => 0.5 * bell(u, 0.5, 0.2, v, 0.5, 0.18));
  p.line(5, 12, 17, 9, '#5f3f3b', 0.8).line(17, 9, 27, 6, '#5f3f3b', 0.7);
  p.line(4, 14, 14, 16, '#5f3f3b', 0.75).line(14, 16, 26, 17, '#5f3f3b', 0.6);
  p.line(9, 11, 13, 19, '#5f3f3b', 0.8).line(13, 19, 13, 30, '#5f3f3b', 0.6);
  return p.quant(28).tex(false);
}

function paintPatch() {
  const p = new Paint(16, 16, 3);
  p.fill('#232b41').frame(0, 0, 16, 16, '#8f7a43', '#5b4b28', 0.9);
  p.ellipse(8, 8, 4, 5, '#8d773f', 0.8).ellipse(8, 8, 2, 3, '#2a3147').rect(4, 12, 8, 1, '#a08a4e', 0.6);
  return p.grime(0.65, 1.1, 5, 2).quant(26).tex(false);
}

// ───────── 자세를 푸는 셈 ─────────

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const X = V(1, 0, 0);
const Y = V(0, 1, 0);
const Z = V(0, 0, 1);
const basis = new THREE.Matrix4();
const spin = (axis, a) => new THREE.Quaternion().setFromAxisAngle(axis, a);
const frame = (x, y, z) => new THREE.Quaternion().setFromRotationMatrix(basis.makeBasis(x, y, z));

/** 아래(-y)로 뻗은 마디를 dir 쪽으로 돌린다. 앞면(+z)은 되도록 front 를 본다 */
function along(dir, front) {
  const y = dir.clone().negate();
  const z = front.clone().addScaledVector(y, -front.dot(y));
  if (z.lengthSq() < 1e-6) z.copy(Z).addScaledVector(y, -y.z);
  z.normalize();
  return frame(y.clone().cross(z), y, z);
}

/** a 에서 b 까지 두 마디로 닿는다. 관절은 pole 쪽으로 꺾인다 */
function bend(a, b, l1, l2, pole) {
  const d = b.clone().sub(a);
  const L = clamp(d.length(), Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.998);
  d.normalize();
  const c = (l1 * l1 + L * L - l2 * l2) / (2 * l1 * L);
  const n = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
  const mid = a.clone().addScaledVector(d, l1 * c).addScaledVector(n, l1 * Math.sqrt(Math.max(0, 1 - c * c)));
  return { mid, end: a.clone().addScaledVector(d, L) };
}

/** 손가락이 향하는 쪽과 손바닥이 보는 쪽으로 손의 방향을 정한다. d 는 바깥쪽(-1 왼쪽, 1 오른쪽) */
export function handTo(d, fingers, palm) {
  const y = V(...fingers).normalize().negate();
  const n = V(...palm);
  n.addScaledVector(y, -n.dot(y)).normalize();
  const x = n.clone().multiplyScalar(-d);
  return frame(x, y, x.clone().cross(y));
}

/** 손 모양. spread 는 손가락이 벌어진 각도, curl 은 첫째·둘째 마디가 손바닥 쪽으로 굽은 각도 */
const HANDS = {
  hang: { spread: [0.05, 0.015, -0.03, -0.08], curl: [0.14, 0.34], thumb: [0.42, 0.3, 0.16] },
  half: { spread: [0.16, 0.05, -0.06, -0.18], curl: [0.3, 0.42], thumb: [0.7, 0.3, 0.1] },
  flat: { spread: [0.27, 0.085, -0.1, -0.3], curl: [-0.02, 0.05], thumb: [0.98, 0.02, -0.12] },
  rest: { spread: [0.15, 0.045, -0.06, -0.17], curl: [0.06, 0.2], thumb: [0.85, 0.08, -0.1] },
};

/** 곧게 섰을 때의 자세 */
export const STAND = {
  hip: HIP, sway: 0, sit: 0, lean: 0.02, roll: 0, twist: 0, nLean: 0.06, nRoll: 0, tilt: 0,
};

export class Entity04 {
  constructor(scene, T) {
    this.group = new THREE.Group();
    this.bones = {};
    this.shapes = { L: {}, R: {} };
    const cloth = { affine: 0.1, snap: 0.55, fog: 0.55 };
    this.m = {
      // 얼굴은 옷보다 스스로 밝고 안개를 덜 탄다. 어둠 속에서 먼저 떠오르고 가장 나중에 꺼진다
      face: ps1({ map: paintFace(), color: 0.62, affine: 0.05, snap: 0.3, fog: 0.5 }),
      skull: ps1({ map: paintSkull(), color: 0.62, affine: 0.05, snap: 0.3, fog: 0.5 }),
      shirt: ps1({ map: paintShirt(), ...cloth }),
      cloth: ps1({ map: dye(new Paint(48, 64, 31)).quant(26).tex(), ...cloth }),
      collar: ps1({ map: dye(new Paint(32, 32, 57), { base: '#a9b7bf', stain: 0.4, drips: 2 }).quant(26).tex(), side: THREE.DoubleSide, ...cloth }),
      tie: ps1({ map: paintTie(), ...cloth }),
      navy: ps1({ map: paintTrousers(), ...cloth }),
      board: ps1({ color: [0.13, 0.155, 0.25], ...cloth }),
      belt: ps1({ color: [0.075, 0.07, 0.068], ...cloth }),
      brass: ps1({ color: [0.62, 0.53, 0.32], ...cloth }),
      patch: ps1({ map: paintPatch(), ...cloth }),
      arm: ps1({ map: paintArm(), emit: 0.05, ...cloth }),
      palm: ps1({ map: paintPalm(), emit: 0.05, ...cloth }),
      shoe: ps1({ color: [0.085, 0.08, 0.078], ...cloth }),
      sole: ps1({ color: [0.045, 0.042, 0.04], ...cloth }),
      inside: ps1({ color: [0.05, 0.055, 0.06], ...cloth }),
      shadow: ps1({ map: T.shadow, dither: 0.95, affine: 0 }),
    };
    this.sculpt();
    this.shade = this.bone('shade', (b) => b.quad(this.m.shadow, [-0.42, 0.012, 0.36], [0.42, 0.012, 0.36], [0.42, 0.012, -0.36], [-0.42, 0.012, -0.36], { nu: 1, nv: 1 }));
    this.group.traverse((o) => o.layers.set(LAYER));
    this.glow = 1;
    scene.add(this.group);
    this.hide();
  }

  // ───────── 깎기 ─────────

  bone(name, fn, seed = 1) {
    const b = new Sculpt(seed * 53 + 7);
    fn(b);
    const g = b.build();
    this.group.add(g);
    if (name) this.bones[name] = g;
    return g;
  }

  sculpt() {
    const { m } = this;
    this.bone('hips', (b) => {
      b.loft(m.navy, [[-0.15, 0.2, 0.15], [-0.09, 0.318, 0.19], [0.0, 0.322, 0.2], [0.075, 0.302, 0.19]], { n: 8, k: 0.8, jit: 0.003, bottom: true });
      b.loft(m.belt, [[0.062, 0.314, 0.202], [0.108, 0.31, 0.2]], { n: 8, k: 0.8 });
      b.box({ side: m.brass }, 0, 0.085, 0.103, 0.056, 0.038, 0.012);
      b.box({ front: m.belt, side: m.brass }, 0, 0.085, 0.108, 0.036, 0.02, 0.012);
    }, 2);

    this.bone('torso', (b) => {
      const rings = [[-0.02, 0.306, 0.19], [0.05, 0.334, 0.214], [0.2, 0.332, 0.204], [0.38, 0.374, 0.22], [0.54, 0.41, 0.224], [0.632, 0.392, 0.196], [0.684, 0.28, 0.158], [0.722, 0.13, 0.12]];
      b.loft((a) => (Math.abs(a) < 91 ? m.shirt : m.cloth), rings, { n: 10, k: 0.82, jit: 0.004, planar: { w: 0.42, h: 0.742, y: -0.02 }, top: true, capMat: m.cloth, vary: 0.14 });
      // 목 끝까지 잠근 깃
      b.loft(m.collar, [[0.692, 0.158, 0.156, 0, 0.002], [0.768, 0.138, 0.142, 0, 0.002]], { n: 8, a0: 14, a1: 346, vary: 0.1 });
      for (const s of [-1, 1]) {
        const root = [s * 0.006, 0.742, 0.081];
        const back = [s * 0.076, 0.752, 0.022];
        const tip = [s * 0.07, 0.655, 0.112];
        const out = [s * 0.098, 0.7, 0.05];
        const uv = [[0, 0], [1, 0.2], [0.6, 1]];
        if (s < 0) b.tri(m.collar, tip, root, back, ...uv, 1.12).tri(m.collar, tip, back, out, ...uv, 0.98);
        else b.tri(m.collar, root, tip, back, ...uv, 1.16).tri(m.collar, back, tip, out, ...uv, 0.98);
        // 짙은 남색 견장과 놋단추
        const e = [[0.092, 0.709], [0.196, 0.672]];
        const at = (i, z, up) => [s * e[i][0], e[i][1] + up, z];
        const top = s > 0 ? [at(0, 0.034, 0.014), at(1, 0.036, 0.012), at(1, -0.036, 0.012), at(0, -0.034, 0.014)] : [at(1, 0.036, 0.012), at(0, 0.034, 0.014), at(0, -0.034, 0.014), at(1, -0.036, 0.012)];
        const low = s > 0 ? [at(0, 0.037, -0.016), at(1, 0.039, -0.022)] : [at(1, 0.039, -0.022), at(0, 0.037, -0.016)];
        b.plate(m.board, ...top, { sh: 1.15 }).plate(m.board, low[0], low[1], top[1], top[0], { sh: 0.9 });
        b.box({ side: m.brass, top: m.brass }, s * 0.112, 0.715, 0.018, 0.014, 0.012, 0.014);
      }
      // 넥타이. 매듭, 늘어진 몸통, 뾰족한 끝
      const t = [[0.694, 0.1, 0.021], [0.64, 0.112, 0.022], [0.54, 0.124, 0.029], [0.38, 0.122, 0.036], [0.2, 0.114, 0.042], [0.12, 0.116, 0.041]];
      b.taper({ side: m.tie, top: m.tie, bottom: null }, 0, 0.68, 0.73, 0.09, [0.03, 0.03], [0.044, 0.03]);
      for (let i = 1; i < t.length; i++) {
        const [y1, z1, w1] = t[i - 1];
        const [y0, z0, w0] = t[i];
        const v0 = (y0 - 0.06) / 0.64;
        const v1 = (y1 - 0.06) / 0.64;
        b.plate(m.tie, [-w0, y0, z0], [w0, y0, z0], [w1, y1, z1], [-w1, y1, z1], { uv: [[0, v0], [1, v0], [1, v1], [0, v1]], vary: 0.2 });
      }
      b.tri(m.tie, [-0.041, 0.12, 0.116], [0, 0.066, 0.118], [0.041, 0.12, 0.116], [0, 0.1], [0.5, 0], [1, 0.1], 0.9);
      b.box({ side: m.brass, top: m.brass }, 0, 0.352, 0.124, 0.056, 0.01, 0.008);
    }, 5);

    this.bone('neck', (b) => {
      b.loft(m.skull, [[-0.05, 0.114, 0.118], [0.04, 0.104, 0.108], [0.12, 0.108, 0.112], [0.2, 0.122, 0.128]], { n: 8, k: 0.88, vary: 0.16 });
    }, 3);

    this.bone('head', (b) => {
      const s = HEAD;
      const y0 = -0.072;
      const R = (y, w, d, z = 0) => [(y + y0) * s, w * s, d * s, 0, (z + 0.012) * s];
      const w = FACE;
      b.loft((a) => (Math.abs(a) < 91 ? m.face : m.skull), [
        R(0, 0.066, 0.06, 0.046), R(0.028, 0.108, 0.126, 0.024), R(0.078, 0.141, 0.165, 0.007), R(0.128, 0.156, 0.186),
        R(0.186, 0.158, 0.19, -0.005), R(0.23, 0.12, 0.146, -0.012), R(0.256, 0.048, 0.06, -0.016),
      ], { n: 10, k: 0.86, planar: { w, h: w, y: y0 * s }, vary: 0.24, top: true, bottom: true, capMat: m.skull, diag: true });
      const p3 = (x, y, z) => [x * s, (y + y0) * s, (z + 0.012) * s];
      const q = (x, y) => [0.5 + (x * s) / w, (y * s) / w];
      // 코
      const tri = (A, B, C, sh) => b.tri(m.face, p3(...A), p3(...B), p3(...C), q(A[0], A[1]), q(B[0], B[1]), q(C[0], C[1]), sh);
      const [T, Tip, l, r] = [[0, 0.146, 0.09], [0, 0.077, 0.115], [-0.018, 0.069, 0.084], [0.018, 0.069, 0.084]];
      tri(l, Tip, T, 0.96);
      tri(Tip, r, T, 1.04);
      tri(l, r, Tip, 0.66);
      // 귀
      for (const d of [-1, 1]) b.taper({ side: m.skull }, d * 0.083 * s, (0.1 + y0) * s, (0.152 + y0) * s, 0.002 * s, [0.013 * s, 0.024 * s], [0.02 * s, 0.038 * s], { ox: d * 0.007 * s, oz: -0.004 * s });
    }, 8);

    for (const d of [-1, 1]) {
      const K = d < 0 ? 'R' : 'L';
      this.bone(`arm${K}`, (b) => {
        const uo = d < 0 ? 0.5 : 0;
        b.loft(m.cloth, [[0.05, 0.062, 0.09, -d * 0.05], [0.0, 0.116, 0.132, -d * 0.008], [-0.2, 0.108, 0.12], [-0.4, 0.1, 0.11], [-0.45, 0.106, 0.114]], { n: 6, k: 0.86, jit: 0.004, uo, vary: 0.16 });
        // 팔꿈치에서 두 번 접어 올린 소매
        b.loft(m.collar, [[-ARM[0] - 0.012, 0.118, 0.124], [-0.488, 0.128, 0.134], [-0.446, 0.116, 0.122]], { n: 6, k: 0.86, jit: 0.003, bottom: true, capMat: m.inside, vary: 0.2 });
        const [x, y] = [d * 0.062, -0.13];
        const c = [[x, y - 0.042, d * 0.03], [x, y - 0.042, -d * 0.03], [x, y + 0.036, -d * 0.03], [x, y + 0.036, d * 0.03]];
        b.plate(m.patch, ...c);
      }, 11 + d);
      this.bone(`fore${K}`, (b) => {
        b.loft(m.arm, [[0.03, 0.064, 0.068], [-0.1, 0.071, 0.068], [-0.3, 0.054, 0.053], [-0.5, 0.043, 0.039], [-ARM[1] - 0.006, 0.034, 0.05]], { n: 6, k: 0.9, jit: 0.003, vary: 0.14 });
      }, 14 + d);
      for (const [name, o] of Object.entries(HANDS)) {
        const g = this.bone(null, (b) => this.hand(b, d, o), 21);
        this.shapes[K][name] = g;
      }
      this.bone(`leg${K}`, (b) => {
        b.loft(m.navy, [[0.05, 0.158, 0.17], [-0.26, 0.142, 0.152], [-LEG[0] - 0.012, 0.114, 0.126]], { n: 6, k: 0.84, jit: 0.004, uo: d < 0 ? 0.5 : 0, v0: 0.46, vary: 0.16 });
      }, 31 + d);
      this.bone(`shin${K}`, (b) => {
        b.loft(m.navy, [[0.02, 0.113, 0.125], [-0.26, 0.108, 0.118], [-0.46, 0.112, 0.124], [-LEG[1] + 0.012, 0.12, 0.134]], { n: 6, k: 0.84, jit: 0.005, uo: d < 0 ? 0.5 : 0, v1: 0.5, vary: 0.18, bottom: true, capMat: m.inside });
      }, 34 + d);
      this.bone(`foot${K}`, (b) => b.shoe(m.shoe, m.sole, { w: 0.094, len: 0.29, z: 0.055 }), 40);
    }
  }

  /** 가늘고 긴 손. 손목이 원점, 손가락은 아래로, 손바닥은 안쪽(-d x), 엄지는 앞(+z) */
  hand(b, d, o) {
    const { m } = this;
    const N = -d;
    b.taper({ side: m.arm, left: d > 0 ? m.palm : m.arm, right: d > 0 ? m.arm : m.palm }, 0, -0.134, 0.012, 0, [0.026, 0.1], [0.034, 0.054]);
    const seg = (base, dir, len, r0, r1, curl) => {
      let p = base;
      let a = 0;
      const R = [r0, (r0 + r1) * 0.58, r1];
      for (let i = 0; i < 2; i++) {
        a += curl[i];
        const c = Math.cos(a);
        const q = [p[0] + N * Math.sin(a) * len[i], p[1] + dir[0] * c * len[i], p[2] + dir[1] * c * len[i]];
        b.tube(m.arm, q, p, R[i + 1], 4, { r1: R[i], capStart: i === 1, twist: Math.PI / 4 });
        p = q;
      }
    };
    [[0.0375, 0.198], [0.0125, 0.224], [-0.0125, 0.21], [-0.0365, 0.166]].forEach(([z, L], i) => {
      const a = o.spread[i];
      seg([0, -0.127 + Math.abs(z) * 0.12, z], [-Math.cos(a), Math.sin(a)], [L * 0.54, L * 0.46], 0.0132, 0.0074, o.curl);
    });
    const a = o.thumb[0];
    seg([N * 0.004, -0.03, 0.034], [-Math.cos(a), Math.sin(a)], [0.088, 0.072], 0.0155, 0.0084, o.thumb.slice(1));
  }

  get tris() {
    let n = 0;
    this.group.traverse((o) => {
      if (o.isMesh && o.material !== this.m.shadow && o.parent.visible) n += o.geometry.index.count / 3;
    });
    return n;
  }

  // ───────── 다루기 ─────────

  get visible() {
    return this.group.visible;
  }

  show() {
    this.group.visible = true;
    return this;
  }

  hide() {
    this.group.visible = false;
    return this;
  }

  /** 어둠 속에서 스스로 밝은 정도. 1 이면 또렷하고 0 이면 얼굴도 어둠에 묻힌다 */
  set glow(v) {
    this._glow = v;
    this.m.face.uniforms.uEmit.value.setScalar(0.74 * v);
    this.m.skull.uniforms.uEmit.value.setScalar(0.52 * v);
    this.m.palm.uniforms.uEmit.value.setScalar(0.16 * v);
    this.m.arm.uniforms.uEmit.value.setScalar(0.13 * v);
  }

  get glow() {
    return this._glow;
  }

  /**
   * 자세를 한 번에 정한다. 방향은 모두 몸의 앞(+z)을 기준으로 잰다.
   *  x, y, z, yaw    선 자리와 몸이 향한 쪽
   *  hip, sway, sit  골반의 높이, 옆으로·앞으로 옮긴 거리
   *  lean, roll, twist   상체를 앞으로 / 보는 사람의 왼쪽으로 기울이고 비튼 각도
   *  nLean, nRoll    목을 앞으로 / 보는 사람의 왼쪽으로 꺾은 각도
   *  tilt            얼굴을 꺾은 각도. + 면 정수리가 보는 사람의 왼쪽으로 간다
   *  aim             눈이 향하는 자리(세계 좌표)
   *  L, R            손. {at: 손목 자리, pole: 팔꿈치 쪽, q: 손의 방향, shape} 를 비우면 늘어뜨린다
   *  feet            {L: [x, y, z], R: [x, y, z]} 발목 자리(세계 좌표). 비우면 제자리에 선다
   */
  pose(p) {
    const { bones: B, group: g } = this;
    const o = { y: 0, yaw: 0, ...STAND, ...p };
    g.position.set(o.x, o.y, o.z);
    g.rotation.set(0, o.yaw, 0);
    g.updateMatrixWorld(true);
    const put = (n, pos, q) => {
      n.position.copy(pos);
      n.quaternion.copy(q);
    };
    const local = (a) => g.worldToLocal(V(...a));

    const hips = V(o.sway, o.hip, o.sit);
    const lean = spin(Z, o.roll).multiply(spin(X, o.lean)).multiply(spin(Y, o.twist));
    put(B.hips, hips, new THREE.Quaternion().slerp(lean, 0.3));
    const waist = V(0, WAIST, 0).applyQuaternion(B.hips.quaternion).add(hips);
    put(B.torso, waist, lean);

    const on = (x, y, z = 0) => V(x, y, z).applyQuaternion(lean).add(waist);
    const throat = on(0, NECK[0], 0.004);
    const nq = spin(Z, o.nRoll).multiply(spin(X, o.nLean));
    put(B.neck, throat, nq);
    const skull = V(0, NECK[1], 0).applyQuaternion(nq).add(throat);
    // 얼굴은 언제나 보는 곳을 똑바로 향하고, 그 자리에서 꺾이기만 한다
    const f = o.aim ? local([o.aim.x, o.aim.y, o.aim.z]).sub(skull).normalize() : V(0, 0, 1);
    const right = Y.clone().cross(f).normalize();
    put(B.head, skull, frame(right, f.clone().cross(right), f).multiply(spin(Z, o.tilt)));

    for (const d of [-1, 1]) {
      const K = d < 0 ? 'R' : 'L';
      const h = o[K];
      const a = on(d * SHOULDER[0], SHOULDER[1]);
      const down = V(d * 0.035, -(ARM[0] + ARM[1]) * 0.988, 0.05);
      const to = h?.at ? local(h.at) : a.clone().add(down);
      if (h?.at && h.k != null && h.k < 1) to.lerp(a.clone().add(down), 1 - h.k);
      const pole = V(...(h?.pole ?? [d * 0.25, 0, -1]));
      const { mid, end } = bend(a, to, ...ARM, pole);
      put(B[`arm${K}`], a, along(mid.clone().sub(a).normalize(), pole.clone().negate()));
      const fd = end.clone().sub(mid).normalize();
      put(B[`fore${K}`], mid, along(fd, pole.clone().negate()));
      const q = along(V(0, -1, 0.05).normalize(), Z);
      if (h?.q) q.slerp(h.q, h.k ?? 1);
      const shape = h?.shape ?? 'hang';
      for (const [name, n] of Object.entries(this.shapes[K])) {
        n.visible = name === shape;
        if (n.visible) put(n, end, q);
      }

      const root = V(d * LEG_X, -0.03, 0).applyQuaternion(B.hips.quaternion).add(hips);
      const foot = o.feet?.[K] ? local(o.feet[K]) : V(d * (LEG_X + 0.016), ANKLE, 0);
      const fwd = V(d * 0.12, 0, 1);
      const leg = bend(root, foot, ...LEG, fwd);
      put(B[`leg${K}`], root, along(leg.mid.clone().sub(root).normalize(), fwd));
      put(B[`shin${K}`], leg.mid, along(leg.end.clone().sub(leg.mid).normalize(), fwd));
      put(B[`foot${K}`], leg.end.clone().add(V(0, -ANKLE, 0)), spin(Y, d * 0.12));
    }
    this.shade.position.y = 0;
    return this;
  }
}
