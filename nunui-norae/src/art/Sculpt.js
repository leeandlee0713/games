import { GeoBuilder } from './Builder.js';
import { rng } from '../engine/math.js';

const TAU = Math.PI * 2;
const pw = (v, k) => Math.sign(v) * Math.abs(v) ** k;
const RAD = Math.PI / 180;

/**
 * 사람을 깎는 도구. 고리를 쌓아 몸통과 팔다리를 두르고, 삼각형마다 따로 꺾어 각진 주름을 만든다.
 * 각도는 정면(+z)이 0, 보는 사람의 오른쪽(+x)으로 갈수록 커진다.
 */
export class Sculpt extends GeoBuilder {
  constructor(seed = 1) {
    super(0.5);
    this.r = rng(seed);
  }

  /** 꼭짓점마다 텍스처 자리를 따로 정하는 삼각형 */
  tri(mat, a, b, c, ua, ub, uc, sh = 1) {
    const x1 = b[0] - a[0];
    const y1 = b[1] - a[1];
    const z1 = b[2] - a[2];
    const x2 = c[0] - a[0];
    const y2 = c[1] - a[1];
    const z2 = c[2] - a[2];
    const nx = y1 * z2 - z1 * y2;
    const ny = z1 * x2 - x1 * z2;
    const nz = x1 * y2 - y1 * x2;
    const L = Math.hypot(nx, ny, nz);
    if (L < 1e-7) return this;
    const B = this.bucket(mat);
    const s = B.pos.length / 3;
    for (const [p, t] of [[a, ua], [b, ub], [c, uc]]) {
      B.pos.push(p[0], p[1], p[2]);
      B.nor.push(nx / L, ny / L, nz / L);
      B.uv.push(t[0], t[1]);
      B.col.push(sh, sh, sh);
    }
    B.idx.push(s, s + 1, s + 2);
    return this;
  }

  /** 네 점을 두 삼각형으로 꺾어 붙인다. 앞에서 볼 때 왼쪽 아래부터 시계 반대 방향 */
  plate(mat, a, b, c, d, o = {}) {
    const [ua, ub, uc, ud] = o.uv ?? [[0, 0], [1, 0], [1, 1], [0, 1]];
    const sh = o.sh ?? 1;
    const v = o.vary ?? 0;
    const s1 = sh * (1 + (this.r() - 0.5) * v);
    const s2 = sh * (1 + (this.r() - 0.5) * v);
    if (o.flip) this.tri(mat, a, b, d, ua, ub, ud, s1).tri(mat, b, c, d, ub, uc, ud, s2);
    else this.tri(mat, a, b, c, ua, ub, uc, s1).tri(mat, a, c, d, ua, uc, ud, s2);
    return this;
  }

  /**
   * 발. 뒤꿈치에서 발끝까지 자른 면을 잇는다. secs = [[z, 반폭, 발등 높이], …]
   * lace 를 주면 발등을 가로지르는 끈을 두른다
   */
  foot(mat, sole, y, secs, lace) {
    const n = secs.length - 1;
    const low = (q, s, w = 1) => [s * q[1] * w, y + 0.016, q[0]];
    const rim = (q, s) => [s * q[1] * 0.86, y + 0.016 + (q[2] - 0.016) * 0.66, q[0]];
    const mid = (q) => [0, y + q[2], q[0]];
    for (let i = 0; i < n; i++) {
      const a = secs[i];
      const b = secs[i + 1];
      const uv = [[0, i / n], [0.5, i / n], [0.5, (i + 1) / n], [0, (i + 1) / n]];
      for (const s of [1, -1]) {
        this.plate(mat, rim(a, s), mid(a), mid(b), rim(b, s), { uv, vary: 0.22, flip: s < 0 });
        this.plate(mat, low(a, s), low(b, s), rim(b, s), rim(a, s), { uv, vary: 0.22, sh: 0.86 });
        const [p, q] = [low(a, s, 1.1), low(b, s, 1.1)];
        this.plate(sole, [p[0], y, p[2]], [q[0], y, q[2]], [q[0], y + 0.02, q[2]], [p[0], y + 0.02, p[2]]);
      }
      this.plate(sole, [secs[i][1] * 1.1, y, a[0]], [-a[1] * 1.1, y, a[0]], [-b[1] * 1.1, y, b[0]], [b[1] * 1.1, y, b[0]]);
    }
    for (const [q, d] of [[secs[0], -0.004], [secs[n], 0.012]]) {
      this.plate(mat, low(q, 1), low(q, -1), rim(q, -1), rim(q, 1), { sh: 0.9 });
      this.tri(mat, rim(q, 1), rim(q, -1), mid(q), [0, 0], [1, 0], [0.5, 1], 0.95);
      this.plate(sole, [q[1] * 1.1, y, q[0] + d], [-q[1] * 1.1, y, q[0] + d], [-q[1] * 1.1, y + 0.02, q[0] + d], [q[1] * 1.1, y + 0.02, q[0] + d]);
    }
    if (lace) for (const z of [0.035, 0.078, 0.12]) {
      let i = 0;
      while (i < n - 1 && secs[i + 1][0] < z) i++;
      const t = (z - secs[i][0]) / (secs[i + 1][0] - secs[i][0]);
      const at = (k) => [z + k, secs[i][1] + (secs[i + 1][1] - secs[i][1]) * t + 0.004, secs[i][2] + (secs[i + 1][2] - secs[i][2]) * t + 0.006];
      const a = at(-0.008);
      const b = at(0.008);
      for (const s of [1, -1]) {
        this.plate(lace, rim(a, s), mid(a), mid(b), rim(b, s));
        this.plate(lace, low(a, s), low(b, s), rim(b, s), rim(a, s), { sh: 0.85 });
      }
    }
    return this;
  }

  /**
   * 고리를 쌓아 옆면을 두른다. rings = [[높이, 폭, 깊이, x, z], …]
   * mat 에 함수를 주면 (정면에서 잰 각도) 마다 재질을 고른다. null 이면 비운다
   */
  loft(mat, rings, o = {}) {
    const n = o.n ?? 8;
    const k = o.k ?? 0.8;
    const jit = o.jit ?? 0;
    const closed = o.a1 == null;
    const a0 = closed ? -Math.PI / 2 - Math.PI / n : o.a0 * RAD;
    const a1 = closed ? a0 + TAU : o.a1 * RAD;
    const R = rings[0][0] > rings[rings.length - 1][0] ? [...rings].reverse() : rings;
    const ang = Array.from({ length: n + 1 }, (_, i) => a0 + ((a1 - a0) * i) / n);
    const at = (w, d, a) => [pw(Math.sin(a), k) * w * 0.5, pw(Math.cos(a), k) * d * 0.5];
    // 텍스처의 가로 자리는 가장 넓은 고리의 둘레로 잰다
    const big = R.reduce((m, r) => (r[1] + r[2] > m[1] + m[2] ? r : m));
    const L = [0];
    for (let i = 1; i <= n; i++) {
      const p = at(big[1], big[2], ang[i - 1]);
      const q = at(big[1], big[2], ang[i]);
      L.push(L[i - 1] + Math.hypot(q[0] - p[0], q[1] - p[1]));
    }
    let u;
    if (closed) {
      const m = Math.floor(n / 4);
      const front = (L[m] + L[m + 1]) / 2;
      u = L.map((l) => (l - front) / L[n] + 0.25 + (o.uo ?? 0));
    } else u = L.map((l) => l / L[n]);
    const y0 = R[0][0];
    const y1 = R[R.length - 1][0];
    const v0 = o.v0 ?? 0;
    const v1 = o.v1 ?? 1;
    const P = R.map(([y, w, d, x = 0, z = 0], j) => {
      const end = j === 0 || j === R.length - 1;
      const row = ang.map((a) => {
        const [px, pz] = at(w, d, a);
        const e = jit * (end ? 0.35 : 1);
        const g = 1 + ((this.r() - 0.5) * 2 * e) / Math.max(0.05, Math.hypot(px, pz));
        return [x + px * g, y + (end ? 0 : (this.r() - 0.5) * e * 2.4), z + pz * g];
      });
      if (closed) row[n] = row[0];
      return row;
    });
    if (o.ur) u = u.map((x) => (x - 0.25) * o.ur + 0.25);
    const V = R.map(([y]) => v0 + ((v1 - v0) * (y - y0)) / (y1 - y0 || 1));
    const uvAt = (i, j, planar) => (planar ? [0.5 + P[j][i][0] / planar.w, (P[j][i][1] - (planar.y ?? 0)) / planar.h] : [u[i], V[j]]);
    for (let j = 0; j < R.length - 1; j++) {
      for (let i = 0; i < n; i++) {
        const mid = Math.atan2(Math.sin((ang[i] + ang[i + 1]) / 2), Math.cos((ang[i] + ang[i + 1]) / 2)) / RAD;
        const m = typeof mat === 'function' ? mat(mid, j) : mat;
        if (!m) continue;
        const pl = o.planar && Math.abs(mid) < (o.planar.to ?? 91) ? o.planar : null;
        this.plate(m, P[j][i], P[j][i + 1], P[j + 1][i + 1], P[j + 1][i], {
          uv: [uvAt(i, j, pl), uvAt(i + 1, j, pl), uvAt(i + 1, j + 1, pl), uvAt(i, j + 1, pl)],
          vary: o.vary ?? 0.1,
          sh: o.sh,
          flip: o.diag ? (i + j) % 2 === 0 : i + 0.5 < n / 2,
        });
      }
    }
    const cap = (row, up, m) => {
      const c = [0, 0, 0];
      for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) c[a] += row[i][a] / n;
      for (let i = 0; i < n; i++) {
        const [a, b] = up ? [row[i], row[i + 1]] : [row[i + 1], row[i]];
        this.tri(m, a, b, c, [0.1, 0.1], [0.4, 0.1], [0.25, 0.3], up ? 1.04 : 0.8);
      }
    };
    const one = o.capMat ?? (typeof mat === 'function' ? mat(0, 0) : mat);
    if (o.top) cap(P[P.length - 1], true, one);
    if (o.bottom) cap(P[0], false, one);
    return this;
  }

  /** 다면체 머리. 턱 끝이 원점이고 정수리는 0.256 위 */
  head(face, skin, o = {}) {
    const s = o.s ?? 1;
    const w = (o.w ?? 1) * s;
    const jaw = (o.jaw ?? 1) * s;
    const chk = (o.cheek ?? 1) * s;
    const F = { w: 0.19 * s, h: 0.256 * s };
    this.loft((a, j) => (Math.abs(a) < 91 ? face : j < 2 || o.bald ? skin : null), [
      [0, 0.078 * jaw, 0.07 * s, 0, 0.04 * s],
      [0.03 * s, 0.13 * jaw, 0.138 * s, 0, 0.018 * s],
      [0.072 * s, 0.158 * ((jaw + chk) / 2), 0.168 * s, 0, 0.006 * s],
      [0.118 * s, 0.179 * chk, 0.186 * s, 0, 0],
      [0.16 * s, 0.176 * w, 0.187 * s, 0, -0.002 * s],
      [0.206 * s, 0.166 * w, 0.18 * s, 0, -0.008 * s],
      [0.242 * s, 0.112 * w, 0.128 * s, 0, -0.014 * s],
      [0.256 * s, 0.04 * w, 0.05 * s, 0, -0.016 * s],
    ], { n: 10, k: 0.86, planar: F, bottom: true, capMat: skin, vary: 0.05 });
    // 코
    const q = (p) => [0.5 + p[0] / F.w, p[1] / F.h];
    const N = o.nose ?? 1;
    const B = [0, 0.152 * s, 0.0915 * s];
    const T = [0, 0.104 * s, (0.092 + 0.024 * N) * s];
    const l = [-0.0165 * s, 0.097 * s, 0.087 * s];
    const r = [0.0165 * s, 0.097 * s, 0.087 * s];
    this.tri(face, l, T, B, q(l), q(T), q(B), 0.94).tri(face, T, r, B, q(T), q(r), q(B), 1.02).tri(face, l, r, T, q(l), q(r), q([0, 0.1 * s]), 0.7);
    if (o.ears !== false) for (const d of [-1, 1]) this.taper({ side: skin, top: null, bottom: null }, d * 0.09 * w, 0.092 * s, 0.15 * s, -0.01 * s, [0.014 * s, 0.022 * s], [0.02 * s, 0.036 * s], { ox: d * 0.004 });
    return this;
  }

  /**
   * 머리에 따로 얹는 덩어리 머리카락. line = [[각도, 끝나는 높이], …] (-180~180)
   * 가장자리는 안쪽으로 접어 두께를 보인다
   */
  hair(mat, o) {
    const degs = o.degs ?? [-180, -146, -112, -82, -54, -27, 0, 27, 54, 82, 112, 146];
    const n = degs.length;
    const m = o.m ?? 4;
    const bump = o.bump ?? 0.006;
    const line = [...o.line].sort((a, b) => a[0] - b[0]);
    if (line[0][0] > -180) line.unshift([-180, line[line.length - 1][1]]);
    const yb = (deg) => {
      for (let i = 1; i < line.length; i++) {
        if (deg <= line[i][0]) {
          const [d0, a] = line[i - 1];
          const [d1, b] = line[i];
          return a + ((b - a) * (deg - d0)) / (d1 - d0 || 1);
        }
      }
      return line[line.length - 1][1];
    };
    const top = [o.tx ?? 0, o.top, (o.z ?? -0.008) + (o.tz ?? 0)];
    const P = [];
    for (let j = 0; j <= m; j++) {
      const t = j / m;
      const row = degs.map((deg) => {
        if (!j) return top;
        const a = deg * RAD;
        const rho = Math.sin(Math.min(1, t * (o.open ?? 1.7)) * Math.PI * 0.5) * (j === m ? (o.curl ?? 0.96) : 1) + ((this.r() - 0.5) * 2 * bump) / 0.1;
        const y = o.top - (o.top - yb(deg)) * t ** 1.45 + (this.r() - 0.5) * bump * (j === m ? (o.fray ?? 1.4) : 1.6);
        return [Math.sin(a) * o.rw * 0.5 * rho + (o.x ?? 0), y, Math.cos(a) * o.rd * 0.5 * rho + (o.z ?? -0.008)];
      });
      row.push(row[0]);
      P.push(row);
    }
    const uv = (i, j) => [i * 0.31, 1 - j * 0.27];
    for (let j = 0; j < m; j++) {
      for (let i = 0; i < n; i++) {
        this.plate(mat, P[j + 1][i], P[j + 1][i + 1], P[j][i + 1], P[j][i], { uv: [uv(i, j + 1), uv(i + 1, j + 1), uv(i + 1, j), uv(i, j)], vary: o.vary ?? 0.42, flip: this.r() < 0.5 });
      }
    }
    // 가장자리의 두께
    const inner = P[m].map(([x, y, z]) => [x * 0.8, y + 0.014, (z + 0.008) * 0.8 - 0.008]);
    for (let i = 0; i < n; i++) this.plate(mat, inner[i], inner[i + 1], P[m][i + 1], P[m][i], { sh: 0.55, vary: 0.2 });
    return this;
  }

  /** 파마머리의 굵은 컬. list = [[각도, 높이, 크기], …] */
  curls(mat, list, o = {}) {
    const { rw = 0.25, rd = 0.25, z = -0.012 } = o;
    for (const [deg, y, s] of list) {
      const a = deg * RAD;
      const c = [Math.sin(a) * rw * 0.5, y, Math.cos(a) * rd * 0.5 + z];
      const t = this.r() * 1.5;
      const e = (an, r, h) => [c[0] + Math.sin(an) * r, c[1] + h, c[2] + Math.cos(an) * r];
      const up = [c[0], c[1] + s * 0.9, c[2]];
      const dn = [c[0], c[1] - s * 0.95, c[2]];
      const ring = [0, 1, 2, 3].map((i) => e(t + (i * Math.PI) / 2, s * (0.85 + this.r() * 0.3), (this.r() - 0.5) * s * 0.5));
      for (let i = 0; i < 4; i++) {
        const p = ring[i];
        const q = ring[(i + 1) % 4];
        this.tri(mat, p, q, up, [0, 0], [0.6, 0], [0.3, 0.6], 0.85 + this.r() * 0.45).tri(mat, q, p, dn, [0, 0], [0.6, 0], [0.3, 0.6], 0.55 + this.r() * 0.3);
      }
    }
    return this;
  }

  /** 흘러내린 머리 가닥. list = [[각도, 뿌리 높이, 길이, 폭, 벌어짐], …] */
  strands(mat, list, o = {}) {
    const { rw = 0.2, rd = 0.2, z = -0.008 } = o;
    for (const [deg, y, len, w, out = 0, bend = 0] of list) {
      const a = deg * RAD;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const root = [s * rw * 0.5, y, c * rd * 0.5 + z];
      const A = [root[0] - c * w * 0.5, y, root[2] + s * w * 0.5];
      const B = [root[0] + c * w * 0.5, y, root[2] - s * w * 0.5];
      const M = [root[0] + s * (out * 0.6 + 0.012) + c * bend, y - len * 0.5, root[2] + c * (out * 0.6 + 0.012) - s * bend];
      const T = [root[0] + s * out + c * bend * 1.6, y - len, root[2] + c * out - s * bend * 1.6];
      const sh = 0.75 + this.r() * 0.5;
      this.tri(mat, A, M, B, [0, 1], [0.3, 0.5], [0.6, 1], sh).tri(mat, B, M, A, [0, 1], [0.3, 0.5], [0.6, 1], sh * 0.8);
      this.tri(mat, A, T, M, [0, 1], [0.3, 0], [0.4, 0.5], sh * 0.9).tri(mat, M, T, B, [0.2, 0.5], [0.3, 0], [0.6, 1], sh * 1.1);
      this.tri(mat, M, T, A, [0, 1], [0.3, 0], [0.4, 0.5], sh * 0.7).tri(mat, B, T, M, [0.2, 0.5], [0.3, 0], [0.6, 1], sh * 0.7);
    }
    return this;
  }

  /** 손. 손목이 원점이고 아래로 뻗는다. d 는 바깥쪽(-1 왼쪽, 1 오른쪽) */
  hand(mat, d, o = {}) {
    const s = o.s ?? 1;
    const all = (extra = {}) => ({ side: mat, bottom: mat, top: null, ...extra });
    this.taper(all({ bottom: null }), 0, -0.088 * s, 0.006, 0.002, [0.034 * s, 0.08 * s], [0.042 * s, 0.05 * s]);
    // 손가락은 두 덩어리로 묶는다
    this.taper(all(), -d * 0.006 * s, -0.162 * s, -0.084 * s, 0.018 * s, [0.021 * s, 0.027 * s], [0.031 * s, 0.038 * s], { ox: d * 0.006 * s });
    this.taper(all(), -d * 0.01 * s, -0.15 * s, -0.084 * s, -0.018 * s, [0.02 * s, 0.024 * s], [0.03 * s, 0.036 * s], { ox: d * 0.01 * s });
    this.taper(all(), -d * 0.012 * s, -0.108 * s, -0.026 * s, 0.056 * s, [0.018 * s, 0.018 * s], [0.028 * s, 0.03 * s], { oz: -0.018 * s, ox: d * 0.006 * s });
    return this;
  }

  /** 손가락이 하나하나 보이는 손. 눈앞에 두는 팔에 쓴다. bend 손가락을 오므린 정도 */
  palm(mat, d, o = {}) {
    const bend = o.bend ?? 0.35;
    const fan = o.fan ?? 1;
    const all = { side: mat, bottom: mat, top: null };
    this.taper({ ...all, bottom: null }, 0, -0.03, 0.012, 0, [0.036, 0.058], [0.04, 0.052]);
    this.taper(all, 0, -0.1, -0.028, 0.002, [0.03, 0.088], [0.036, 0.06]);
    [[0.036, 0.074], [0.012, 0.084], [-0.012, 0.079], [-0.034, 0.06]].forEach(([z, L], i) => {
      const f = (1.2 - i * 0.75) * 0.13 * fan;
      const a = [-d * 0.003, -0.094, z];
      const b = [-d * (0.004 + L * 0.5 * bend * 0.7), -0.094 - L * 0.5, z + f * L * 0.5];
      const c = [-d * (0.008 + L * bend * 1.1), -0.094 - L * (1 - bend * 0.22), z + f * L];
      this.tube(mat, b, a, 0.0104, 5, { r1: 0.0118 });
      this.tube(mat, c, b, 0.0076, 5, { r1: 0.0104, capStart: true });
    });
    this.tube(mat, [-d * 0.014, -0.07, 0.07], [0, -0.022, 0.03], 0.0112, 5, { r1: 0.015 });
    this.tube(mat, [-d * 0.026, -0.108, 0.084], [-d * 0.014, -0.07, 0.07], 0.0084, 5, { r1: 0.0112, capStart: true });
    return this;
  }

  /** 마디가 길고 끝이 뾰족한 손 */
  claw(mat, d) {
    this.taper(mat, 0, -0.12, 0.01, 0, [0.036, 0.1], [0.036, 0.046]);
    for (let i = 0; i < 4; i++) {
      const z = 0.042 - i * 0.028;
      const L = [0.17, 0.2, 0.19, 0.15][i];
      const k = [0, -0.115, z];
      const j = [-d * 0.004, -0.115 - L * 0.5, z * 1.35 + 0.01];
      this.tube(mat, j, k, 0.0095, 4, { r1: 0.012 });
      this.tube(mat, [-d * 0.034, -0.115 - L, z * 1.2], j, 0.002, 4, { r1: 0.0098 });
    }
    this.tube(mat, [-d * 0.012, -0.09, 0.082], [0, -0.04, 0.042], 0.0095, 4, { r1: 0.013 });
    this.tube(mat, [-d * 0.03, -0.165, 0.092], [-d * 0.012, -0.09, 0.082], 0.002, 4, { r1: 0.0098 });
    return this;
  }

  /** 신발. 발목이 (0, 0.09, 0) */
  shoe(mat, sole, o = {}) {
    const w = o.w ?? 0.094;
    const len = o.len ?? 0.265;
    const z = o.z ?? 0.045;
    this.box({ side: sole, top: null, bottom: sole }, 0, 0.012, z, w + 0.008, 0.024, len + 0.01, { cell: 1 });
    this.taper({ side: mat, bottom: null, top: mat }, 0, 0.022, 0.062, z, [w, len], [w * 0.86, len * 0.72], { oz: -0.02 });
    this.taper({ side: mat, bottom: null, top: mat }, 0, 0.055, 0.1, z - 0.045, [w * 0.84, len * 0.6], [w * 0.8, len * 0.42], { oz: -0.012 });
    return this;
  }
}
