import * as THREE from 'three';
import { cast, drop } from './load.js';
import { geo, skinMesh } from './Figure.js';
import { caster } from './Toon.js';

const V = new THREE.Vector3();

/** 조각 이름을 그물 한 벌로 */
export const part = (kind, name) => {
  const m = cast.kinds[kind].parts[name];
  return { geo: geo(kind, name), lo: m.lo, sz: m.sz, S: m.S, t: m.t };
};

/**
 * 화면에 서는 인물 하나. 곱기가 다른 그물을 여럿 갖고 있다가 거리에 맞는 것을 입는다.
 * root 를 옮기고 돌리면 몸이 따라간다.
 */
export class Fig {
  constructor(kind, lods, bones, look, o = {}) {
    this.lods = lods;
    this.bones = bones;
    this.look = look;
    this.o = o;
    this.root = new THREE.Object3D();
    this.root.rotation.order = 'YXZ';
    look.uRow = { value: 0 };
    // 눈앞의 두 손은 화각이 달라 굵기도 따로 잰다
    if (o.hold) look.uNear = { value: 1 };
    const m = skinMesh(kind, lods[0], bones, look, o);
    this.line = m.line;
    this.body = m.body;
    this.under = m.under;
    this.own = m.uniforms;
    this.at = 0;
    /** 곱기를 마지막으로 바꾼 때와 그때의 크기 */
    this.since = -1e4;
    this.px = 1;
    this.away = 0;
    this.r = o.r ?? 1.25;
    this.tall = o.tall ?? 1.7;
    this.head = bones.id.head * 9;
    if (o.shadow !== false) {
      const l = lods[Math.min(o.dark ?? 1, lods.length - 1)];
      this.shadow = new THREE.Mesh(l.geo, caster({ bones: bones.n, shut: false, uniforms: { uBone: this.own.uBone, uLo: { value: new THREE.Vector3(...l.lo) }, uSz: { value: new THREE.Vector3(...l.sz) } } }));
      this.shadow.frustumCulled = false;
      this.shadow.matrixAutoUpdate = false;
      this.shadow.visible = false;
    }
    this.hide();
  }

  get visible() {
    return this.root.visible;
  }

  set visible(v) {
    this.root.visible = v;
  }

  hide() {
    this.line.visible = this.body.visible = this.under.visible = false;
    this.seen = false;
  }

  /** 몇 번째 곱기를 입을지 */
  lod(i) {
    i = Math.min(i, this.lods.length - 1);
    if (i === this.at) return;
    this.at = i;
    const l = this.lods[i];
    this.line.geometry = this.body.geometry = this.under.geometry = l.geo;
    this.own.uLo.value.set(...l.lo);
    this.own.uSz.value.set(...l.sz);
  }

  /** 뿌리의 자리를 세 겹과 그림자에 옮긴다 */
  place() {
    const { root } = this;
    root.updateMatrixWorld();
    for (const x of [this.line, this.body, this.under]) x.matrixWorld.copy(root.matrixWorld);
    if (this.shadow) {
      this.shadow.matrix.copy(root.matrixWorld);
      this.shadow.matrixWorldNeedsUpdate = true;
    }
  }

  /** 햇빛을 머리 기준으로 옮겨 얼굴 그늘을 정한다 */
  face(L) {
    const e = this.root.matrixWorld.elements;
    const s = Math.hypot(e[0], e[1], e[2]) || 1;
    const x = (e[0] * L.x + e[1] * L.y + e[2] * L.z) / s, y = (e[4] * L.x + e[5] * L.y + e[6] * L.z) / s, z = (e[8] * L.x + e[9] * L.y + e[10] * L.z) / s;
    const { R } = this.bones;
    const h = this.head;
    const lx = R[h] * x + R[h + 3] * y + R[h + 6] * z, lz = R[h + 2] * x + R[h + 5] * y + R[h + 8] * z;
    const n = Math.hypot(lx, lz) || 1;
    this.look.uHeadL.value.set(lx / n, 0, lz / n, 0);
    V.set(R[h + 1], R[h + 4], R[h + 7]);
    this.look.uUp.value.set((e[0] * V.x + e[4] * V.y + e[8] * V.z) / s, (e[1] * V.x + e[5] * V.y + e[9] * V.z) / s, (e[2] * V.x + e[6] * V.y + e[10] * V.z) / s);
  }
}

/** 주인공의 그물을 아랫몸, 두 팔, 나머지로 갈라 세 벌로 쓴다. 꼭짓점은 함께 쓴다 */
function split(name) {
  const kind = 'hero';
  const m = cast.kinds[kind].parts[name];
  const g = geo(kind, name);
  const { names } = cast.kinds[kind].skel;
  const arm = names.map((n) => /^(arm|elb|hand|prop|th|in|mi|ri|pi)/.test(n));
  const top = names.map((n) => /^(head|neck|bang|side|tail|scarf|clav)/.test(n));
  const P = g.attributes.aP.array, B = g.attributes.aB.array, W = g.attributes.aW.array, I = g.index.array;
  const kindOf = new Uint8Array(m.n);
  for (let v = 0; v < m.n; v++) {
    let a = 0, t = 0;
    for (let j = 0; j < 4; j++) {
      const w = W[v * 4 + j];
      if (arm[B[v * 4 + j]]) a += w;
      if (top[B[v * 4 + j]]) t += w;
    }
    const y = m.lo[1] + (P[v * 4 + 1] / 65535) * m.sz[1];
    kindOf[v] = a > 128 ? 1 : t > 100 || y > 1.24 ? 2 : 0;
  }
  const out = [[], [], []];
  for (let i = 0; i < I.length; i += 3) {
    const [a, b, c] = [kindOf[I[i]], kindOf[I[i + 1]], kindOf[I[i + 2]]];
    const k = a === b || a === c ? a : b === c ? b : 2;
    out[k].push(I[i], I[i + 1], I[i + 2]);
  }
  const J = new I.constructor(I.length);
  J.set(out[0]);
  J.set(out[1], out[0].length);
  J.set(out[2], out[0].length + out[1].length);
  const index = new THREE.BufferAttribute(J, 1).onUpload(drop);
  g.setIndex(index);
  const make = (start, count) => {
    const q = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(g.attributes)) q.setAttribute(k, a);
    q.setIndex(index);
    q.setDrawRange(start, count);
    q.boundingSphere = g.boundingSphere;
    return { geo: q, lo: m.lo, sz: m.sz, S: m.S, t: count / 3 };
  };
  return { whole: make(0, J.length), low: make(0, out[0].length), hands: make(out[0].length, out[1].length) };
}

export function heroSets() {
  const [a, b] = ['a', 'b'].map(split);
  return { whole: [a.whole, b.whole, part('hero', 'c')], low: [a.low, b.low], hands: [a.hands] };
}
