import { mul } from './Figure.js';

/**
 * 흔들리는 뼈줄. 머리카락, 목도리, 옷자락, 가슴털.
 * k 제 모양으로 돌아가려는 힘, c 잦아듦, d 바람을 타는 정도, g 무게, a 마디가 꺾일 수 있는 각, f 펄럭임
 */
const KIND = {
  bang: { k: 760, c: 13, d: 0.5, g: 0.2, a: 0.42, f: 0.6 },
  lock: { k: 190, c: 7, d: 0.55, g: 0.6, a: 0.85, f: 0.7 },
  tail: { k: 52, c: 3.2, d: 0.62, g: 1, a: 1.25, f: 0.9 },
  scarf: { k: 5, c: 1.2, d: 1.9, g: 1, a: 1.5, f: 1.35 },
  skirt: { k: 120, c: 5.5, d: 0.62, g: 0.35, a: 0.8, f: 0.9 },
  cape: { k: 34, c: 3, d: 0.85, g: 1, a: 1.1, f: 0.9 },
  sash: { k: 60, c: 3.5, d: 0.9, g: 1, a: 1.2, f: 1 },
  charm: { k: 70, c: 1.6, d: 0.2, g: 1, a: 1.0, f: 0.2 },
  fleece: { k: 260, c: 8, d: 0.4, g: 0.3, a: 0.6, f: 0.5 },
};

const T = new Float32Array(9);
const Q = new Float32Array(9);

/** a 를 b 로 돌리는 가장 짧은 회전. 둘 다 길이 1 */
const arc = (o, ax, ay, az, bx, by, bz) => {
  const c = ax * bx + ay * by + az * bz;
  const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
  const k = 1 / (1 + Math.max(c, -0.98));
  o[0] = c + k * x * x; o[1] = k * x * y - z; o[2] = k * x * z + y;
  o[3] = k * x * y + z; o[4] = c + k * y * y; o[5] = k * y * z - x;
  o[6] = k * x * z - y; o[7] = k * y * z + x; o[8] = c + k * z * z;
};

export class Chain {
  constructor(b, c, i) {
    this.b = b;
    this.ids = c.bones;
    this.name = c.name;
    this.kind = c.kind;
    this.o = KIND[c.kind];
    this.seed = i * 1.7;
    const n = (this.n = c.bones.length);
    /** 마디마다 다음 마디로 가는 길. 끝은 앞마디를 그대로 잇는다 */
    this.u = new Float32Array(n * 3);
    this.len = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      const q = c.bones[Math.min(j + 1, n - 1)] * 3;
      const [x, y, z] = [b.off[q], b.off[q + 1], b.off[q + 2]];
      const l = Math.hypot(x, y, z) || 0.05;
      this.u.set([x / l, y / l, z / l], j * 3);
      this.len[j] = l;
    }
    this.p = new Float32Array(n * 3);
    this.v = new Float32Array(n * 3);
    this.fresh = true;
    /** 다리를 덮은 긴 자락의 겉쪽(제 마디 기준). 이런 자락은 다리가 움직인 만큼 곧바로 따라 움직이고, 안쪽으로는 조금밖에 밀리지 않는다 */
    this.face = null;
    this.g = null;
  }

  /** 앉아서 무릎 앞까지 내민 옷자락은 마디 사이가 길어진다. 달라진 길이를 다시 잰다 */
  gauge() {
    const { b, ids, u, len } = this;
    for (let j = 0; j < this.n - 1; j++) {
      const q = ids[j + 1] * 3, k = j * 3;
      const x = b.off[q], y = b.off[q + 1], z = b.off[q + 2];
      const l = Math.hypot(x, y, z);
      u[k] = x / l;
      u[k + 1] = y / l;
      u[k + 2] = z / l;
      len[j] = l;
    }
  }

  /** 자세가 정해진 뒤에 부른다. w 는 { h 한 걸음, n 걸음 수, air 몸이 받는 바람, down 아래쪽, t, caps 부딪힐 몸 } */
  step(w) {
    const { b, ids, n, u, len, p, v, o } = this;
    const { R, L } = b;
    const { h, air, down, t, caps } = w;
    const A = Math.hypot(air[0], air[1], air[2]);
    const drag = o.d * (1 + A * 0.02);
    const cosA = Math.cos(o.a), sinA = Math.sin(o.a);
    const fl = A * 0.24 * o.f;
    for (let s = 0; s < w.n; s++) {
      const last = s === w.n - 1;
      let px = b.p[ids[0] * 3], py = b.p[ids[0] * 3 + 1], pz = b.p[ids[0] * 3 + 2];
      for (let i = 0; i < n; i++) {
        const id = ids[i] * 9;
        const pa = b.parent[ids[i]] * 9;
        // 어미뼈가 흔들린 대로 따라간 자리에서 제 모양을 잡는다
        if (i) mul(T, 0, R, pa, L, id);
        else for (let j = 0; j < 9; j++) T[j] = R[id + j];
        const l = len[i];
        const k = i * 3;
        const ux = u[k], uy = u[k + 1], uz = u[k + 2];
        const tx = T[0] * ux + T[1] * uy + T[2] * uz, ty = T[3] * ux + T[4] * uy + T[5] * uz, tz = T[6] * ux + T[7] * uy + T[8] * uz;
        const gx = px + tx * l, gy = py + ty * l, gz = pz + tz * l;
        if (this.fresh) {
          p[k] = gx; p[k + 1] = gy; p[k + 2] = gz;
          v[k] = v[k + 1] = v[k + 2] = 0;
        }
        const { face } = this;
        if (face) {
          const g = (this.g ??= new Float32Array(n * 3));
          if (!s) {
            if (!this.fresh) { p[k] += (gx - g[k]) * 0.94; p[k + 1] += (gy - g[k + 1]) * 0.94; p[k + 2] += (gz - g[k + 2]) * 0.94; }
            g[k] = gx; g[k + 1] = gy; g[k + 2] = gz;
          }
        }
        const f = t * (5 + A * 0.34) - i * 0.85 + this.seed;
        const nx = Math.sin(f) * 0.7 + Math.sin(f * 2.31 + 1) * 0.3, ny = Math.cos(f * 0.87 + this.seed) * 0.8, nz = Math.cos(f * 1.13) * 0.7;
        const ox = p[k], oy = p[k + 1], oz = p[k + 2];
        const ax = o.k * (gx - ox) + drag * (air[0] + nx * fl - v[k]) + down[0] * 9.8 * o.g + w.acc[0] - o.c * v[k];
        const ay = o.k * (gy - oy) + drag * (air[1] + ny * fl - v[k + 1]) + down[1] * 9.8 * o.g + w.acc[1] - o.c * v[k + 1];
        const az = o.k * (gz - oz) + drag * (air[2] + nz * fl - v[k + 2]) + down[2] * 9.8 * o.g + w.acc[2] - o.c * v[k + 2];
        v[k] += ax * h; v[k + 1] += ay * h; v[k + 2] += az * h;
        let x = ox + v[k] * h, y = oy + v[k + 1] * h, z = oz + v[k + 2] * h;
        if (caps) for (const c of caps) {
          // 몸통과 다리 속으로 파고들지 않는다
          const sx = c[3] - c[0], sy = c[4] - c[1], sz = c[5] - c[2];
          let q = ((x - c[0]) * sx + (y - c[1]) * sy + (z - c[2]) * sz) / (sx * sx + sy * sy + sz * sz + 1e-9);
          q = q < 0 ? 0 : q > 1 ? 1 : q;
          const dx = x - c[0] - sx * q, dy = y - c[1] - sy * q, dz = z - c[2] - sz * q;
          const d = dx * dx + dy * dy + dz * dz;
          if (d < c[6] * c[6] && d > 1e-8) {
            const m = c[6] / Math.sqrt(d);
            x += dx * (m - 1); y += dy * (m - 1); z += dz * (m - 1);
          }
        }
        if (face) {
          const ex = T[0] * face[0] + T[2] * face[2], ey = T[3] * face[0] + T[5] * face[2], ez = T[6] * face[0] + T[8] * face[2];
          const e = (x - gx) * ex + (y - gy) * ey + (z - gz) * ez + 0.012 + 0.03 * i;
          if (e < 0) { x -= ex * e; y -= ey * e; z -= ez * e; }
        }
        // 길이는 늘지 않고, 정한 각보다 더 꺾이지 않는다
        let dx = x - px, dy = y - py, dz = z - pz;
        let d = 1 / (Math.hypot(dx, dy, dz) || 1e-6);
        dx *= d; dy *= d; dz *= d;
        const c = dx * tx + dy * ty + dz * tz;
        if (c < cosA) {
          let ex = dx - tx * c, ey = dy - ty * c, ez = dz - tz * c;
          d = sinA / (Math.hypot(ex, ey, ez) || 1e-6);
          dx = tx * cosA + ex * d; dy = ty * cosA + ey * d; dz = tz * cosA + ez * d;
        }
        x = px + dx * l; y = py + dy * l; z = pz + dz * l;
        v[k] = (x - ox) / h; v[k + 1] = (y - oy) / h; v[k + 2] = (z - oz) / h;
        const sp = Math.hypot(v[k], v[k + 1], v[k + 2]);
        if (sp > 14) {
          const m = 14 / sp;
          v[k] *= m; v[k + 1] *= m; v[k + 2] *= m;
        }
        p[k] = x; p[k + 1] = y; p[k + 2] = z;
        arc(Q, tx, ty, tz, dx, dy, dz);
        mul(R, id, Q, 0, T, 0);
        if (last) {
          const m = ids[i] * 3;
          b.p[m] = px; b.p[m + 1] = py; b.p[m + 2] = pz;
        }
        px = x; py = y; pz = z;
      }
      this.fresh = false;
      // 다음 걸음은 처음 자세에서 다시 잡는다
      if (!last) b.world(ids[0]);
    }
  }

  /** 몸이 돌면 기억해 둔 자리도 함께 돌린다. 세상에 대고는 그대로 있는 셈이다 */
  turn(M) {
    const { p, v, n } = this;
    for (const a of [p, v]) for (let i = 0; i < n * 3; i += 3) {
      const x = a[i], y = a[i + 1], z = a[i + 2];
      a[i] = M[0] * x + M[1] * y + M[2] * z;
      a[i + 1] = M[3] * x + M[4] * y + M[5] * z;
      a[i + 2] = M[6] * x + M[7] * y + M[8] * z;
    }
  }
}
