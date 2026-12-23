import * as THREE from 'three';

const tmp = { a: new THREE.Vector3(), b: new THREE.Vector3(), n: new THREE.Vector3() };
const len3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * 재질별로 사각형을 모아 한 덩어리 메시로 굽는 도구.
 * 어파인 텍스처와 버텍스 스냅이 보기 좋게 나오도록 큰 면은 약 1m 격자로 쪼갠다.
 */
export class GeoBuilder {
  constructor(cell = 1) {
    this.cell = cell;
    this.buckets = new Map();
    this.matrix = null;
  }

  bucket(mat) {
    let b = this.buckets.get(mat);
    if (!b) {
      b = { pos: [], nor: [], uv: [], col: [], idx: [] };
      this.buckets.set(mat, b);
    }
    return b;
  }

  /** 정면에서 볼 때 a: 왼쪽 아래, b: 오른쪽 아래, c: 오른쪽 위, d: 왼쪽 위 */
  quad(mat, a, b, c, d, o = {}) {
    const B = this.bucket(mat);
    const [u0, v0, u1, v1] = o.uv ?? [0, 0, 1, 1];
    const cell = o.cell ?? this.cell;
    const nu = o.nu ?? Math.max(1, Math.round(Math.max(len3(a, b), len3(d, c)) / cell));
    const nv = o.nv ?? Math.max(1, Math.round(Math.max(len3(a, d), len3(b, c)) / cell));
    tmp.a.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    tmp.b.set(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    if (tmp.b.lengthSq() < 1e-9) tmp.b.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    if (tmp.a.lengthSq() < 1e-9) tmp.a.set(c[0] - d[0], c[1] - d[1], c[2] - d[2]);
    tmp.n.crossVectors(tmp.a, tmp.b).normalize();
    if (this.matrix) tmp.n.transformDirection(this.matrix);
    const start = B.pos.length / 3;
    const sh = o.shade ?? 1;
    const top = o.shadeTop ?? sh;
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const s = i / nu;
        const t = j / nv;
        const p = mix3(mix3(a, b, s), mix3(d, c, s), t);
        if (this.matrix) {
          tmp.a.set(p[0], p[1], p[2]).applyMatrix4(this.matrix);
          B.pos.push(tmp.a.x, tmp.a.y, tmp.a.z);
        } else B.pos.push(p[0], p[1], p[2]);
        B.nor.push(tmp.n.x, tmp.n.y, tmp.n.z);
        B.uv.push(u0 + (u1 - u0) * s, v0 + (v1 - v0) * t);
        const k = sh + (top - sh) * t;
        if (o.tint) B.col.push(o.tint[0] * k, o.tint[1] * k, o.tint[2] * k);
        else B.col.push(k, k, k);
      }
    }
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const p = start + j * (nu + 1) + i;
        const q = p + 1;
        const r = p + nu + 1;
        const s = r + 1;
        // PS1 특유의 접힘이 한 방향으로 쏠리지 않도록 대각선을 번갈아 자른다
        if ((i + j) % 2) B.idx.push(p, q, s, p, s, r);
        else B.idx.push(p, q, r, q, s, r);
      }
    }
    return this;
  }

  /**
   * 벽. 정면에서 볼 때 왼쪽 끝 (x0,z0) → 오른쪽 끝 (x1,z1).
   * holes: [[u0,u1,y0,y1], ...]  u는 왼쪽 끝부터의 거리(m)
   */
  wall(mat, x0, z0, x1, z1, y0, y1, o = {}) {
    const L = Math.hypot(x1 - x0, z1 - z0);
    const us = o.us ?? 2.5;
    const vs = o.vs ?? y1 - y0;
    const vb = o.vb ?? y0;
    const uo = o.uo ?? 0;
    const at = (u) => [x0 + ((x1 - x0) * u) / L, z0 + ((z1 - z0) * u) / L];
    const piece = (ua, ub, ya, yb) => {
      if (ub - ua < 1e-4 || yb - ya < 1e-4) return;
      const [ax, az] = at(ua);
      const [bx, bz] = at(ub);
      this.quad(mat, [ax, ya, az], [bx, ya, bz], [bx, yb, bz], [ax, yb, az], {
        uv: [(ua + uo) / us, (ya - vb) / vs, (ub + uo) / us, (yb - vb) / vs],
        shade: o.shade,
        cell: o.cell,
      });
    };
    const holes = (o.holes ?? []).slice().sort((p, q) => p[0] - q[0]);
    let u = 0;
    for (const [h0, h1, hy0, hy1] of holes) {
      piece(u, h0, y0, y1);
      piece(h0, h1, y0, hy0);
      piece(h0, h1, hy1, y1);
      u = h1;
    }
    piece(u, L, y0, y1);
    return this;
  }

  floor(mat, x0, x1, z0, z1, y, us = 2, o = {}) {
    return this.quad(mat, [x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], { uv: [x0 / us, -z1 / us, x1 / us, -z0 / us], ...o });
  }

  ceil(mat, x0, x1, z0, z1, y, us = 2.5, o = {}) {
    return this.quad(mat, [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], { uv: [x0 / us, z0 / us, x1 / us, z1 / us], ...o });
  }

  /** 상자. mats는 하나 또는 {top, bottom, front(+z), back(-z), left(-x), right(+x), side} */
  box(mats, cx, cy, cz, sx, sy, sz, o = {}) {
    const x0 = cx - sx / 2;
    const x1 = cx + sx / 2;
    const y0 = cy - sy / 2;
    const y1 = cy + sy / 2;
    const z0 = cz - sz / 2;
    const z1 = cz + sz / 2;
    const isMat = mats?.isMaterial;
    const pick = (k) => (isMat ? mats : k in mats ? mats[k] : mats.side);
    const us = o.us;
    const uvFor = (w, h) => (us ? [0, 0, w / us, h / us] : [0, 0, 1, 1]);
    const q = (k, a, b, c, d, w, h) => {
      const m = pick(k);
      if (!m || o.skip?.includes(k)) return;
      this.quad(m, a, b, c, d, { uv: uvFor(w, h), cell: o.cell ?? 1.2, shade: o.shade, tint: o.tint });
    };
    q('front', [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], sx, sy);
    q('back', [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], sx, sy);
    q('left', [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], sz, sy);
    q('right', [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], sz, sy);
    q('top', [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], sx, sz);
    q('bottom', [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], sx, sz);
    return this;
  }

  /** 두 점을 잇는 각기둥. 배관, 봉, 손잡이에 쓴다. */
  tube(mat, p0, p1, r, sides = 6, o = {}) {
    const a = new THREE.Vector3(...p0);
    const b = new THREE.Vector3(...p1);
    const dir = b.clone().sub(a);
    const L = dir.length();
    dir.normalize();
    const up = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const s = new THREE.Vector3().crossVectors(up, dir).normalize();
    const t = new THREE.Vector3().crossVectors(dir, s).normalize();
    const r1 = o.r1 ?? r;
    const ring = (c, rad, i) => {
      const an = (i / sides) * Math.PI * 2 + (o.twist ?? 0);
      return [
        c.x + (s.x * Math.cos(an) + t.x * Math.sin(an)) * rad,
        c.y + (s.y * Math.cos(an) + t.y * Math.sin(an)) * rad,
        c.z + (s.z * Math.cos(an) + t.z * Math.sin(an)) * rad,
      ];
    };
    const vs = o.vs ?? 1;
    for (let i = 0; i < sides; i++) {
      const A = ring(a, r, i);
      const B = ring(a, r, i + 1);
      const C = ring(b, r1, i + 1);
      const D = ring(b, r1, i);
      this.quad(mat, A, B, C, D, { uv: [i / sides, 0, (i + 1) / sides, L / vs], cell: o.cell ?? 1.2, nu: 1 });
      if (o.capEnd && r1 > 0.001) this.quad(o.capMat ?? mat, D, C, [b.x, b.y, b.z], [b.x, b.y, b.z], { nu: 1, nv: 1, uv: o.capMat ? [0.5, 0.5, 0.5, 0.5] : [0, 0, 0.2, 0.2] });
      if (o.capStart && r > 0.001) this.quad(mat, B, A, [a.x, a.y, a.z], [a.x, a.y, a.z], { nu: 1, nv: 1, uv: [0, 0, 0.2, 0.2] });
    }
    return this;
  }

  /** 원판. 게이지나 접시처럼 텍스처 한 장을 통째로 얹을 때 쓴다. */
  disc(mat, c, n, r, sides = 8) {
    const N = new THREE.Vector3(...n).normalize();
    const up = Math.abs(N.y) > 0.9 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
    const s = new THREE.Vector3().crossVectors(up, N).normalize();
    const t = new THREE.Vector3().crossVectors(N, s).normalize();
    const B = this.bucket(mat);
    const start = B.pos.length / 3;
    const push = (x, y) => {
      const p = new THREE.Vector3(...c).addScaledVector(s, x * r).addScaledVector(t, y * r);
      if (this.matrix) p.applyMatrix4(this.matrix);
      B.pos.push(p.x, p.y, p.z);
      B.nor.push(N.x, N.y, N.z);
      B.uv.push(0.5 + x * 0.5, 0.5 + y * 0.5);
      B.col.push(1, 1, 1);
    };
    push(0, 0);
    for (let i = 0; i <= sides; i++) push(Math.cos((i / sides) * Math.PI * 2), Math.sin((i / sides) * Math.PI * 2));
    for (let i = 0; i < sides; i++) B.idx.push(start, start + 1 + i, start + 2 + i);
    return this;
  }

  /** 위아래 크기가 다른 상자. 사람 몸통, 머리, 옷자락에 쓴다. */
  taper(mats, cx, y0, y1, cz, bot, top, o = {}) {
    const [bw, bd] = bot;
    const [tw, td] = top;
    const ox = o.ox ?? 0;
    const oz = o.oz ?? 0;
    const b = [
      [cx - bw / 2, y0, cz + bd / 2],
      [cx + bw / 2, y0, cz + bd / 2],
      [cx + bw / 2, y0, cz - bd / 2],
      [cx - bw / 2, y0, cz - bd / 2],
    ];
    const t = [
      [cx + ox - tw / 2, y1, cz + oz + td / 2],
      [cx + ox + tw / 2, y1, cz + oz + td / 2],
      [cx + ox + tw / 2, y1, cz + oz - td / 2],
      [cx + ox - tw / 2, y1, cz + oz - td / 2],
    ];
    const isMat = mats?.isMaterial;
    const pick = (k) => (isMat ? mats : k in mats ? mats[k] : mats.side);
    const c = { cell: o.cell ?? 0.5 };
    if (pick('front')) this.quad(pick('front'), b[0], b[1], t[1], t[0], { ...c, uv: o.uvF });
    if (pick('right')) this.quad(pick('right'), b[1], b[2], t[2], t[1], c);
    if (pick('back')) this.quad(pick('back'), b[2], b[3], t[3], t[2], c);
    if (pick('left')) this.quad(pick('left'), b[3], b[0], t[0], t[3], c);
    if (pick('top')) this.quad(pick('top'), t[0], t[1], t[2], t[3], c);
    if (pick('bottom')) this.quad(pick('bottom'), b[3], b[2], b[1], b[0], c);
    return this;
  }

  build(group = new THREE.Group()) {
    for (const [mat, b] of this.buckets) {
      if (!b.idx.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      g.setIndex(b.idx);
      const mesh = new THREE.Mesh(g, mat);
      group.add(mesh);
    }
    return group;
  }
}
