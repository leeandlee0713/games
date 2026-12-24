import * as THREE from 'three';
import { Sculpt } from './Sculpt.js';
import { MAX_LIGHTS, ps1, shared } from '../engine/PS1Material.js';
import { OUTLINE, faceMaps, skullMap } from './Entity04Face.js';
import { TRUNK, hideMaps } from './Entity04Hide.js';
import { clamp, lerp, smooth } from '../engine/Relief.js';

/**
 * 아무것도 걸치지 않은 키 큰 사람. 머리카락도 눈썹도 눈도 없고, 뼈에 살가죽만 남아 있다.
 * 가죽은 뼈마디에 달라붙고, 남은 자리에서는 처져 늘어진다. 성별을 알 수 있는 데는 없다.
 *
 *  - 눈에 보이기만 한다. 충돌도, 소리도, 게임 수치를 건드리는 코드도 없다.
 *  - 모든 면이 LAYER 층에 있다. 이 층은 사람의 눈(책상, 외근)만 켜 두므로 CCTV 에는 그려지지 않는다.
 *  - 정면은 +z. 자세는 pose() 에 값으로 넘기고, 팔다리는 닿을 자리에 맞춰 스스로 굽는다.
 */
export const LAYER = 2;

// ───────── 치수 (m) ─────────

const HEAD = 1.4; // 보통 사람의 머리에 대한 배율
const FACE = 0.272 * HEAD; // 턱에서 정수리까지
export const HIP = 1.28; // 곧게 섰을 때 골반의 높이
const WAIST = 0.1;
const SHOULDER = [0.2, 0.655];
const NECK = [0.715, 0.15];
const ARM = [0.53, 0.62];
const LEG = [0.6, 0.575];
const LEG_X = 0.092;
const ANKLE = 0.09;
/** 살가죽인 면들과, 그 가죽이 어둠 속에서 떠오르는 밝기 */
const SKIN = ['face', 'skull', 'trunk', 'hide', 'neck', 'loose', 'wattle', 'arm', 'palm'];
const GLOW = 0.2;
/** 옆에서 본 머리. [높이, 앞뒤 두께, 앞으로 나온 거리] 를 얼굴 길이에 대한 비율로 적는다 */
const SIDE = [[0, 0.22, 0.215], [0.05, 0.4, 0.165], [0.14, 0.55, 0.115], [0.3, 0.67, 0.075], [0.5, 0.73, 0.045], [0.7, 0.74, 0.025], [0.86, 0.64, 0.005], [0.955, 0.42, -0.01], [1, 0.18, -0.015]];
const side = (y) => {
  const i = Math.max(1, SIDE.findIndex((p) => p[0] >= y));
  const [a, b] = [SIDE[i - 1], SIDE[i]];
  const k = (y - a[0]) / (b[0] - a[0]);
  return [1, 2].map((n) => a[n] + (b[n] - a[n]) * k);
};

// ───────── 살가죽 ─────────

/** 각진 면을 살가죽처럼 이어 준다. 점을 warp 로 옮긴 뒤, 맞닿은 면끼리 빛 받는 방향을 k 만큼 섞는다 */
function knead(b, k, warp) {
  const meet = new Map();
  const key = (p, i) => `${Math.round(p[i] * 3000)},${Math.round(p[i + 1] * 3000)},${Math.round(p[i + 2] * 3000)}`;
  for (const { pos, nor, idx } of b.buckets.values()) {
    if (warp) for (let i = 0; i < pos.length; i += 3) pos.splice(i, 3, ...warp(pos[i], pos[i + 1], pos[i + 2]));
    nor.fill(0);
    for (let i = 0; i < idx.length; i += 3) {
      const [p, q, r] = [0, 1, 2].map((n) => idx[i + n] * 3);
      const [ux, uy, uz, vx, vy, vz] = [0, 1, 2].map((n) => pos[q + n] - pos[p + n]).concat([0, 1, 2].map((n) => pos[r + n] - pos[p + n]));
      const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const L = Math.hypot(...n) || 1;
      for (const at of [p, q, r]) for (let c = 0; c < 3; c++) nor[at + c] += n[c] / L;
    }
    for (let i = 0; i < pos.length; i += 3) {
      const L = Math.hypot(nor[i], nor[i + 1], nor[i + 2]) || 1;
      const m = meet.get(key(pos, i)) ?? [0, 0, 0];
      for (let c = 0; c < 3; c++) m[c] += nor[i + c] /= L;
      meet.set(key(pos, i), m);
    }
  }
  for (const { pos, nor } of b.buckets.values()) for (let i = 0; i < pos.length; i += 3) {
    const m = meet.get(key(pos, i));
    const L = Math.hypot(...m) || 1;
    for (let c = 0; c < 3; c++) nor[i + c] += (m[c] / L - nor[i + c]) * k;
  }
}

/** 갈비 아래로 배가 꺼진 몸통. 가운데로 갈수록 더 높은 데서부터 꺼진다 */
const hollow = (x, y, z) => {
  const edge = 0.385 - 1.05 * Math.min(0.145, Math.abs(x));
  const k = clamp((edge - y) / 0.05 + 0.4) * clamp((y - 0.02) / 0.12) * clamp(z / 0.05);
  return [x, y, z - 0.036 * k];
};

/** 이마와 턱 사이가 안으로 꺼진 얼굴. 돌아설 때 옆모습에서도 가운데가 우묵하다. 코와 귀는 없다 */
const cavein = (x, y, z) => {
  const [u, w] = [Math.abs(x / FACE), y / FACE + 0.265];
  const near = (a, b) => Math.exp(-a * a - b * b);
  const k = 0.105 * near(u / 0.2, (w - 0.47) / 0.15) + 0.05 * near((u - 0.17) / 0.08, (w - 0.27) / 0.1);
  return [x, y, z - FACE * k * clamp(z / 0.06)];
};

/**
 * 뼈에서 떨어져 처진 살가죽 한 자락. 자세가 바뀔 때마다 점을 다시 놓는다.
 * 열(i)은 뼈를 따라가고, 행(j)은 붙은 자리에서 늘어진 끝까지 간다
 */
class Drape {
  constructor(mat, cols, rows, [u0, v0, u1, v1]) {
    Object.assign(this, { cols, rows });
    const g = new THREE.BufferGeometry();
    const n = (cols + 1) * (rows + 1);
    const [uv, idx] = [[], []];
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      uv.push(u0 + ((u1 - u0) * j) / rows, v0 + ((v1 - v0) * i) / cols);
      if (i === cols || j === rows) continue;
      const a = j * (cols + 1) + i;
      const b = a + cols + 1;
      idx.push(...((i + j) % 2 ? [a, b, a + 1, a + 1, b, b + 1] : [a, b, b + 1, a, b + 1, a + 1]));
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
  }

  /** at(i, j) 가 돌려주는 자리에 점을 놓는다 */
  set(at) {
    const g = this.mesh.geometry;
    const p = g.attributes.position;
    for (let j = 0, k = 0; j <= this.rows; j++) for (let i = 0; i <= this.cols; i++, k++) p.setXYZ(k, ...at(i, j).toArray());
    p.needsUpdate = true;
    g.computeVertexNormals();
  }
}

/** 팔을 따라 늘어진 가죽. [어깨나 팔꿈치에서의 거리, 처진 길이(m)] */
const SLACK = {
  arm: [[0, 0], [0.12, 0.07], [0.27, 0.1], [0.43, 0.088], [0.6, 0.094], [0.78, 0.05], [0.96, 0.012]],
  fore: [[0.02, 0.012], [0.12, 0.05], [0.26, 0.046], [0.42, 0.054], [0.6, 0.03], [0.78, 0.022], [0.95, 0.002]],
};
/** 턱 밑에서 목 아래 오목한 데까지 늘어진 두 줄기 가죽. 위 자리는 얼굴 길이에 대한 비율, 아래 자리는 몸통의 자리, 끝 값은 목에 붙은 정도 */
const WATTLE = [
  [[-0.13, 0.08, 0.13], [-0.056, 0.69, 0.016], 0.72], [[-0.068, 0.036, 0.225], [-0.034, 0.66, 0.05], 0.04], [[-0.012, 0.02, 0.25], [-0.006, 0.65, 0.044], 0.5],
  [[0.052, 0.024, 0.25], [0.026, 0.66, 0.052], 0.12], [[0.1, 0.05, 0.19], [0.046, 0.672, 0.036], 0.44], [[0.135, 0.09, 0.12], [0.06, 0.69, 0.014], 0.74],
];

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
    const skin = { affine: 0.1, snap: 0.55, fog: 0.55 };
    this.faces = faceMaps();
    const hide = hideMaps();
    this.m = {
      // 얼굴도 몸과 같은 가죽이다. 이목구비가 떨리지 않도록 격자에만 덜 붙는다
      face: ps1({ map: this.faces[0], ...skin, affine: 0.05, snap: 0.3 }),
      skull: ps1({ map: skullMap(), ...skin, affine: 0.05, snap: 0.3 }),
      trunk: ps1({ map: hide.trunk, ...skin }),
      hide: ps1({ map: hide.limb, ...skin }),
      neck: ps1({ map: hide.limb, color: [0.82, 0.77, 0.8], ...skin }),
      loose: ps1({ map: hide.limb, color: 0.86, side: THREE.DoubleSide, ...skin }),
      wattle: ps1({ map: hide.limb, color: [0.84, 0.79, 0.82], side: THREE.DoubleSide, ...skin }),
      arm: ps1({ map: hide.limb, ...skin }),
      palm: ps1({ map: hide.palm, ...skin }),
      nail: ps1({ color: [0.2, 0.165, 0.12], ...skin }),
      shadow: ps1({ map: T.shadow, dither: 0.95, affine: 0 }),
    };
    this.sculpt();
    this.drape();
    this.shade = this.bone('shade', (b) => b.quad(this.m.shadow, [-0.42, 0.012, 0.36], [0.42, 0.012, 0.36], [0.42, 0.012, -0.36], [-0.42, 0.012, -0.36], { nu: 1, nv: 1 }));
    this.catchLight();
    this.group.traverse((o) => o.layers.set(LAYER));
    this.glow = 1;
    scene.add(this.group);
    this.hide();
  }

  /**
   * 빛은 방마다 상자에 갇혀 벽에서 딱 끊긴다. 창문에 걸친 몸이 그 자리에서 두 빛깔로 갈려 보이지 않도록,
   * 이 몸은 골반이 선 자리에 닿는 빛만 온몸으로 고르게 받는다
   */
  catchLight() {
    const [uLMin, uLMax] = [0, 1].map(() => ({ value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) }));
    for (const n of [...SKIN, 'nail']) Object.assign(this.m[n].uniforms, { uLMin, uLMax });
    const box = new THREE.Box3();
    const root = new THREE.Vector3();
    const sort = () => {
      this.bones.hips.getWorldPosition(root);
      for (let i = 0; i < MAX_LIGHTS; i++) {
        const far = box.set(shared.uLMin.value[i], shared.uLMax.value[i]).containsPoint(root) ? 999 : -999;
        uLMin.value[i].setScalar(-far);
        uLMax.value[i].setScalar(far);
      }
    };
    this.group.traverse((o) => { if (o.isMesh) o.onBeforeRender = sort; });
  }

  // ───────── 깎기 ─────────

  /** warp(x, y, z) 는 점을 옮기고, dim(x, y, z) 는 살이 맞닿아 빛이 들지 않는 자리를 어둡게 한다 */
  bone(name, fn, seed = 1, { warp, dim } = {}) {
    const b = new Sculpt(seed * 53 + 7);
    fn(b);
    if (name !== 'shade') knead(b, name === 'head' ? 1 : 0.72, warp);
    if (dim) for (const { pos, col } of b.buckets.values()) for (let i = 0; i < pos.length; i += 3) {
      const k = dim(pos[i], pos[i + 1], pos[i + 2]);
      for (let c = 0; c < 3; c++) col[i + c] *= k;
    }
    const g = b.build();
    this.group.add(g);
    if (name) this.bones[name] = g;
    return g;
  }

  sculpt() {
    const { m } = this;
    const vary = 0.06;
    /** 등을 따라 불거진 등뼈 마디. [높이, 등의 자리] */
    const spine = (b, at) => at.forEach(([y, z]) => b.loft(m.hide, [[y - 0.028, 0.018, 0.02, 0, z + 0.006], [y - 0.01, 0.036, 0.034, 0, z + 0.002], [y + 0.01, 0.034, 0.032, 0, z + 0.002], [y + 0.026, 0.016, 0.018, 0, z + 0.006]], { n: 5, k: 1, vary }));
    /** 앞면은 한 장으로 이어진 몸통 가죽, 옆과 등은 두르는 가죽 */
    const front = (a) => (Math.abs(a) < 91 ? m.trunk : m.hide);
    const sheet = (y) => ({ n: 12, k: 0.9, jit: 0.003, vary, diag: true, planar: { w: TRUNK.w, h: TRUNK.h, y } });

    this.bone('hips', (b) => {
      b.loft(front, [[-0.135, 0.06, 0.06, 0, -0.014], [-0.1, 0.15, 0.092, 0, -0.012], [-0.045, 0.238, 0.128, 0, -0.005], [0.02, 0.266, 0.146], [0.062, 0.238, 0.132], [0.095, 0.194, 0.12]], { ...sheet(TRUNK.y + WAIST), bottom: true, capMat: m.hide, v0: 0.12, v1: 0.3 });
      spine(b, [[-0.03, -0.066], [0.03, -0.072], [0.085, -0.066]]);
    }, 2, { dim: (_x, y) => lerp(0.2, 1, smooth(-0.12, 0.045, y)) });

    this.bone('torso', (b) => {
      b.loft(front, [
        [-0.03, 0.2, 0.134, 0, -0.005], [0.03, 0.186, 0.122, 0, -0.012], [0.1, 0.19, 0.12, 0, -0.016], [0.17, 0.222, 0.142, 0, -0.01],
        [0.235, 0.272, 0.176, 0, 0], [0.3, 0.302, 0.196, 0, 0.004], [0.42, 0.332, 0.208, 0, 0.004], [0.53, 0.346, 0.2, 0, 0],
        [0.6, 0.35, 0.178, 0, -0.004], [0.655, 0.33, 0.142, 0, -0.012], [0.695, 0.21, 0.118, 0, -0.014], [0.722, 0.12, 0.104, 0, -0.012],
      ], { ...sheet(TRUNK.y), top: true, capMat: m.hide, v0: 0.3, v1: 0.74 });
      spine(b, [[0.045, -0.072], [0.105, -0.076], [0.165, -0.08], [0.225, -0.087], [0.285, -0.093], [0.345, -0.097], [0.405, -0.1], [0.465, -0.101], [0.525, -0.099], [0.585, -0.094], [0.64, -0.086], [0.69, -0.074]]);
      // 등에서 들뜬 날개뼈
      for (const s of [-1, 1]) b.loft(m.hide, [[0.4, 0.02, 0.018, s * 0.07, -0.096], [0.45, 0.066, 0.034, s * 0.078, -0.102], [0.54, 0.096, 0.038, s * 0.098, -0.1], [0.592, 0.112, 0.03, s * 0.108, -0.088], [0.61, 0.06, 0.016, s * 0.11, -0.078]], { n: 6, k: 1, vary, top: true, bottom: true });
      // 불거진 어깨뼈
      for (const s of [-1, 1]) b.loft(m.hide, [[0.575, 0.05, 0.07, s * 0.168, -0.006], [0.615, 0.09, 0.098, s * 0.178, -0.006], [0.652, 0.094, 0.1, s * 0.184, -0.006], [0.682, 0.07, 0.076, s * 0.178, -0.007], [0.7, 0.036, 0.044, s * 0.166, -0.008]], { n: 6, k: 1, vary, top: true });
    }, 5, { warp: hollow });

    this.bone('neck', (b) => {
      b.loft(m.neck, [[-0.05, 0.112, 0.112], [0.02, 0.084, 0.09], [0.09, 0.076, 0.086], [0.15, 0.084, 0.098], [0.2, 0.108, 0.122]], { n: 8, k: 0.94, vary });
    }, 3);

    this.bone('head', (b) => {
      // 자리는 얼굴 그림과 같은 자로 잰다: 턱 끝 0, 정수리 1
      const y0 = -0.265;
      const s = FACE;
      const rings = OUTLINE.map(([y, half]) => {
        const [depth, front] = side(y);
        return [(y + y0) * s, (half / 0.479) * s, depth * s, 0, front * s];
      });
      const o = { n: 10, k: 0.86, planar: { w: s, h: s, y: y0 * s }, diag: true };
      b.loft((a) => (Math.abs(a) < 91 ? m.face : null), rings, { ...o, vary: 0.05 });
      b.loft((a) => (Math.abs(a) < 91 ? null : m.skull), rings, { ...o, vary: 0.05, top: true, bottom: true, capMat: m.skull });
    }, 8, { warp: cavein });

    for (const d of [-1, 1]) {
      const K = d < 0 ? 'R' : 'L';
      const o = { n: 8, k: 0.94, jit: 0.003, uo: d < 0 ? 0.5 : 0, vary };
      // 뼈마디만 굵고 그 사이는 마른 가지처럼 가늘다
      this.bone(`arm${K}`, (b) => {
        b.loft(m.arm, [[0.036, 0.036, 0.044, -d * 0.014], [0.018, 0.068, 0.076, -d * 0.006], [-0.028, 0.078, 0.086], [-0.09, 0.066, 0.074], [-0.2, 0.054, 0.062], [-0.35, 0.05, 0.056], [-0.46, 0.058, 0.066], [-ARM[0] - 0.006, 0.076, 0.084]], o);
      }, 11 + d);
      this.bone(`fore${K}`, (b) => {
        b.loft(m.arm, [[0.036, 0.058, 0.064], [0, 0.082, 0.09, 0, -0.006], [-0.05, 0.068, 0.074, 0, -0.002], [-0.13, 0.07, 0.066], [-0.3, 0.05, 0.048], [-0.5, 0.038, 0.036], [-ARM[1] + 0.03, 0.044, 0.05], [-ARM[1] - 0.006, 0.034, 0.05]], o);
      }, 14 + d);
      for (const [name, h] of Object.entries(HANDS)) this.shapes[K][name] = this.bone(null, (b) => this.hand(b, d, h), 21);
      this.bone(`leg${K}`, (b) => {
        b.loft(m.hide, [[0.072, 0.046, 0.05, d * 0.008, 0.008], [0.03, 0.086, 0.106, d * 0.004, 0.009], [-0.03, 0.12, 0.134, -d * 0.003, 0.006], [-0.1, 0.112, 0.122, -d * 0.003, 0.002], [-0.2, 0.09, 0.1], [-0.32, 0.076, 0.086], [-0.5, 0.068, 0.078], [-LEG[0], 0.09, 0.102, 0, 0.004]], o);
      }, 31 + d, { dim: (x, y) => 1 - 0.66 * smooth(-0.26, -0.05, y) * smooth(-0.008, 0.044, -d * x) });
      this.bone(`shin${K}`, (b) => {
        b.loft(m.hide, [[0.036, 0.074, 0.084, 0, 0.004], [-0.004, 0.092, 0.104, 0, 0.008], [-0.06, 0.07, 0.082], [-0.16, 0.064, 0.076, 0, -0.008], [-0.32, 0.052, 0.058, 0, -0.004], [-0.5, 0.042, 0.048], [-LEG[1], 0.054, 0.064]], o);
      }, 34 + d);
      this.bone(`foot${K}`, (b) => this.foot(b, d), 40);
    }
  }

  /** 처져 늘어진 가죽 자락들: 두 팔의 위아래와 턱 밑 */
  drape() {
    const { m } = this;
    const sheet = (...a) => {
      const d = new Drape(...a);
      this.group.add(d.mesh);
      return d;
    };
    const cut = (n) => SLACK[n].length - 1;
    this.loose = { L: { arm: sheet(m.loose, cut('arm'), 2, [0.2, 0.86, 0.42, 0.2]), fore: sheet(m.loose, cut('fore'), 2, [0.6, 0.84, 0.76, 0.2]) }, R: { arm: sheet(m.loose, cut('arm'), 2, [0.7, 0.86, 0.92, 0.2]), fore: sheet(m.loose, cut('fore'), 2, [0.1, 0.84, 0.26, 0.2]) } };
    this.wattle = sheet(m.wattle, WATTLE.length - 1, 3, [0.24, 0.05, 0.76, 0.95]);
  }

  /** 뼈 a→b 를 따라 가죽을 늘어뜨린다. 뼈가 곧게 설수록 처질 데가 없어져 살 속으로 숨는다. rib 은 겨드랑이가 붙은 갈비의 자리 */
  hang(sheet, slack, a, b, r, rib) {
    const dir = b.clone().sub(a);
    const len = dir.length();
    dir.normalize();
    const g = V(0, -1, 0).addScaledVector(dir, dir.y);
    const out = dir.clone().cross(g);
    sheet.set((i, j) => {
      const [s, drop] = slack[i];
      const top = a.clone().addScaledVector(dir, s * len).addScaledVector(g, r * 0.55);
      if (!j) return i || !rib ? top : rib.clone().lerp(a, 0.7);
      const low = top.clone().addScaledVector(g, drop);
      if (rib) low.lerp(rib, [1, 0.5, 0.16][i] ?? 0);
      return j === 2 ? low : top.lerp(low, 0.5).addScaledVector(out, i % 2 ? 0.011 : -0.007);
    });
  }

  /** 맨발. 발목이 (0, 0.09, 0) 이고 발가락은 앞(+z) */
  foot(b, d) {
    const { m } = this;
    b.taper(m.hide, 0, 0, 0.056, -0.034, [0.052, 0.074], [0.046, 0.062]);
    b.taper({ side: m.hide, top: m.hide, bottom: null }, 0, 0.004, 0.05, 0.05, [0.082, 0.16], [0.046, 0.08], { oz: -0.034 });
    b.taper({ side: m.hide, top: null, bottom: null }, 0, 0.034, 0.1, 0, [0.05, 0.09], [0.048, 0.054], { oz: -0.006 });
    [[-0.03, 0.062, 0.0125], [-0.01, 0.058, 0.0095], [0.007, 0.052, 0.009], [0.022, 0.044, 0.0085], [0.035, 0.034, 0.008]].forEach(([x, L, r]) => {
      const [p, q] = [[d * x, 0.017, 0.118], [d * x * 1.25, 0.009, 0.118 + L]];
      b.tube(m.hide, q, p, r * 0.8, 4, { r1: r, capStart: true, twist: Math.PI / 4 });
    });
  }

  /** 가늘고 긴 손. 손목이 원점, 손가락은 아래로, 손바닥은 안쪽(-d x), 엄지는 앞(+z) */
  hand(b, d, o) {
    const { m } = this;
    const N = -d;
    b.taper({ side: m.arm, left: d > 0 ? m.palm : m.arm, right: d > 0 ? m.arm : m.palm }, 0, -0.134, 0.012, 0, [0.026, 0.1], [0.034, 0.05]);
    const seg = (base, dir, len, r0, r1, curl) => {
      let p = base;
      let a = 0;
      const R = [r0, (r0 + r1) * 0.62, r1];
      for (let i = 0; i < 2; i++) {
        a += curl[i];
        const c = Math.cos(a);
        const q = [p[0] + N * Math.sin(a) * len[i], p[1] + dir[0] * c * len[i], p[2] + dir[1] * c * len[i]];
        b.tube(m.arm, q, p, R[i + 1], 4, { r1: R[i], capStart: i === 1, twist: Math.PI / 4, vs: 0.3 });
        // 길게 자란 검누런 손톱
        if (i) b.tube(m.nail, [q[0] - N * 0.002 + N * Math.sin(a) * 0.017, q[1] + dir[0] * c * 0.017, q[2] + dir[1] * c * 0.017], q, 0.0016, 4, { r1: r1 * 0.72, twist: Math.PI / 4 });
        p = q;
      }
    };
    [[0.0375, 0.198], [0.0125, 0.224], [-0.0125, 0.21], [-0.0365, 0.166]].forEach(([z, L], i) => {
      const a = o.spread[i];
      seg([0, -0.127 + Math.abs(z) * 0.12, z], [-Math.cos(a), Math.sin(a)], [L * 0.54, L * 0.46], 0.0124, 0.0066, o.curl);
    });
    const a = o.thumb[0];
    seg([N * 0.004, -0.03, 0.034], [-Math.cos(a), Math.sin(a)], [0.088, 0.072], 0.0145, 0.0078, o.thumb.slice(1));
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

  /** 어둠 속에서 살가죽이 희끄무레하게 떠오른 정도. 얼굴과 몸이 똑같이 밝다. 0 이면 어둠에 묻힌다 */
  set glow(v) {
    this._glow = v;
    for (const n of SKIN) this.m[n].uniforms.uEmit.value.setScalar(GLOW * v);
  }

  get glow() {
    return this._glow;
  }

  /** 입이 벌어진 정도. 0 다문 입, 1 검게 벌어진 입 */
  set mouth(k) {
    this.m.face.uniforms.map.value = this.faces[Math.round(clamp(k) * (this.faces.length - 1))];
  }

  /**
   * 자세를 한 번에 정한다. 방향은 모두 몸의 앞(+z)을 기준으로 잰다.
   *  x, y, z, yaw    선 자리와 몸이 향한 쪽
   *  hip, sway, sit  골반의 높이, 옆으로·앞으로 옮긴 거리
   *  lean, roll, twist   상체를 앞으로 / 보는 사람의 왼쪽으로 기울이고 비튼 각도
   *  nLean, nRoll    목을 앞으로 / 보는 사람의 왼쪽으로 꺾은 각도
   *  tilt            얼굴을 꺾은 각도. + 면 정수리가 보는 사람의 왼쪽으로 간다
   *  aim             얼굴이 향하는 자리(세계 좌표)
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

    const chin = ([x, y, z]) => V(x * FACE, (y - 0.265) * FACE, z * FACE).applyQuaternion(B.head.quaternion).add(skull);
    this.wattle.set((i, j) => {
      const [top, low, stuck] = WATTLE[i];
      const t = j / 3;
      const belly = Math.sin(Math.PI * t);
      const p = chin(top).lerp(on(...low), t).lerp(skull.clone().lerp(throat, t), stuck * belly);
      p.y -= 0.034 * (1 - stuck) * belly;
      return p;
    });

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
      this.hang(this.loose[K].arm, SLACK.arm, a, mid, 0.032, on(d * 0.165, 0.45, -0.012));
      this.hang(this.loose[K].fore, SLACK.fore, mid, end, 0.03);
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
