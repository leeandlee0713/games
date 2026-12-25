import * as THREE from 'three';
import { cast, geometry } from './load.js';
import { light, outline, toon, under } from './Toon.js';

const geos = new Map();

/** 세 각(YXZ 차례)을 3x3 으로. 가로줄 먼저 */
export const euler = (o, i, x, y, z) => {
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  o[i] = c * e + d * b * f; o[i + 1] = -c * f + d * b * e; o[i + 2] = d * a;
  o[i + 3] = a * f; o[i + 4] = a * e; o[i + 5] = -b;
  o[i + 6] = -d * e + c * b * f; o[i + 7] = d * f + c * b * e; o[i + 8] = c * a;
};
/** o = a b */
export const mul = (o, k, a, i, b, j) => {
  for (let r = 0; r < 3; r++) {
    const A = a[i + r * 3], B = a[i + r * 3 + 1], C = a[i + r * 3 + 2];
    o[k + r * 3] = A * b[j] + B * b[j + 3] + C * b[j + 6];
    o[k + r * 3 + 1] = A * b[j + 1] + B * b[j + 4] + C * b[j + 7];
    o[k + r * 3 + 2] = A * b[j + 2] + B * b[j + 5] + C * b[j + 8];
  }
};
/** o = aᵀ b */
export const mulT = (o, k, a, i, b, j) => {
  for (let r = 0; r < 3; r++) {
    const A = a[i + r], B = a[i + 3 + r], C = a[i + 6 + r];
    o[k + r * 3] = A * b[j] + B * b[j + 3] + C * b[j + 6];
    o[k + r * 3 + 1] = A * b[j + 1] + B * b[j + 4] + C * b[j + 7];
    o[k + r * 3 + 2] = A * b[j + 2] + B * b[j + 5] + C * b[j + 8];
  }
};

/** 뼈대 하나의 셈. R 은 3x3(가로줄 먼저), p 는 자리 */
export class Bones {
  constructor(skel) {
    const n = (this.n = skel.names.length);
    this.skel = skel;
    this.parent = skel.parent;
    this.id = Object.fromEntries(skel.names.map((k, i) => [k, i]));
    this.off = new Float32Array(skel.off.flat());
    this.rot = new Float32Array(n * 3);
    this.L = new Float32Array(n * 9);
    this.R = new Float32Array(n * 9);
    this.p = new Float32Array(n * 3);
    this.base = new Float32Array(3);
    this.out = new Float32Array(n * 12);
    /** 뼈마다 굵기. 길이 방향(y)은 늘 1 */
    this.s = new Float32Array(n * 3).fill(1);
    /** 1 이면 L 을 바깥에서 직접 적는다 */
    this.free = new Uint8Array(n);
    // 빚을 때의 자세를 되돌리는 행렬
    const B = (this.bind = new Float32Array(n * 3));
    skel.bind.forEach((b, i) => B.set(b, i * 3));
    this.rot.set(B);
    this.solve();
    this.bR = this.R.slice();
    this.bp = this.p.slice();
    this.rot.fill(0);
  }

  world(i) {
    const { L, R, p, off, parent } = this;
    const a = parent[i];
    const o = i * 9;
    const k = i * 3;
    if (a < 0) {
      for (let j = 0; j < 9; j++) R[o + j] = L[o + j];
      for (let j = 0; j < 3; j++) p[k + j] = off[k + j] + this.base[j];
      return;
    }
    const q = a * 9;
    const x = off[k], y = off[k + 1], z = off[k + 2];
    for (let r = 0; r < 3; r++) p[k + r] = p[a * 3 + r] + R[q + r * 3] * x + R[q + r * 3 + 1] * y + R[q + r * 3 + 2] * z;
    mul(R, o, R, q, L, o);
  }

  solve() {
    const { n, rot, L, free } = this;
    for (let i = 0; i < n; i++) {
      if (!free[i]) euler(L, i * 9, rot[i * 3], rot[i * 3 + 1], rot[i * 3 + 2]);
      this.world(i);
    }
  }

  /** 살갗을 옮기는 행렬(가로 세 줄) */
  skin() {
    const { n, R, p, bR, bp, out, s } = this;
    for (let i = 0; i < n; i++) {
      const o = i * 9, k = i * 3, m = i * 12;
      const x = bp[k], y = bp[k + 1], z = bp[k + 2];
      const u = s[k], v = s[k + 1], w = s[k + 2];
      for (let r = 0; r < 3; r++) {
        const a = R[o + r * 3] * u, b = R[o + r * 3 + 1] * v, c = R[o + r * 3 + 2] * w;
        const A = a * bR[o] + b * bR[o + 1] + c * bR[o + 2];
        const B = a * bR[o + 3] + b * bR[o + 4] + c * bR[o + 5];
        const C = a * bR[o + 6] + b * bR[o + 7] + c * bR[o + 8];
        out[m + r * 4] = A; out[m + r * 4 + 1] = B; out[m + r * 4 + 2] = C;
        out[m + r * 4 + 3] = p[k + r] - A * x - B * y - C * z;
      }
    }
    return out;
  }
}

export const geo = (kind, part) => {
  const k = `${kind}/${part}`;
  if (!geos.has(k)) geos.set(k, geometry(cast.kinds[kind].parts[part]));
  return geos.get(k);
};

/** 한꺼번에 섞는 표정과 입모양의 수 */
export const MOODS = 6;

/** 얼굴과 살빛처럼 인물마다 다른 값. face 는 표정을 가진 머리 조각의 이름 */
export const looks = (K, face = 'a') => {
  const l = {
    tAlb: { value: cast.pics[K.alb] }, tMsk: { value: cast.pics[K.msk] }, tFace: { value: cast.pics.shade }, uFaceRect: { value: new THREE.Vector4(...(K.face ?? [0, 0, 1, 1])) },
    uHeadL: { value: new THREE.Vector4(0, 0, 1, 0) }, uUp: { value: new THREE.Vector3(0, 1, 0) }, uShut: { value: new THREE.Vector2() }, uGaze: { value: new THREE.Vector3(0, 0, 1) }, uRim: { value: 1 }, uLine: { value: 1 }, uSunK: { value: 1 },
    uRoot: { value: new THREE.Vector4(0, 0, 0, 1.6) },
  };
  const { M } = K.parts[face] ?? {};
  if (M) Object.assign(l, { tMo: { value: cast.moods }, uMoAt: { value: M[0] }, uMo: { value: Array.from({ length: MOODS }, () => new THREE.Vector2()) }, uIrisK: { value: 0 } });
  if (K.fur) l.uFurSh = { value: new THREE.Vector3(...K.fur) };
  if (K.pal) l.uPal = { value: K.pal.map((c) => new THREE.Vector3(...c)) };
  return l;
};

/** 그물 하나를 세 겹(밑그림, 윤곽선, 겉)으로 그리는 묶음. part 는 조각 이름이거나 미리 묶은 그물이다 */
export function skinMesh(kind, part, bones, look, o = {}) {
  const m = part.geo ? part : cast.kinds[kind].parts[part];
  const own = {
    uBone: { value: bones.out }, uLo: { value: new THREE.Vector3(...m.lo) }, uSz: { value: new THREE.Vector3(...m.sz) },
    ...look,
  };
  const q = { bones: bones.n, shut: m.S !== undefined, mo: look.uMo && { MO_K: cast.mo.names.length, MO_W: cast.mo.w, MO_N: MOODS }, uniforms: own, slots: look.uPal, ...o };
  const g = part.geo ?? geo(kind, part);
  const add = (mat, order) => {
    if (q.slots) mat.defines.SLOTS_N = look.uPal.value.length;
    const x = new THREE.Mesh(g, mat);
    x.frustumCulled = false;
    x.matrixAutoUpdate = false;
    x.renderOrder = order;
    return x;
  };
  return { q, body: add(toon(q), 0), line: add(outline(q), 1), under: add(under(q), 0), uniforms: own };
}

export { light };
