// 산을 굽는 데 쓰는 셈 도구: 잡음, 침식, 그림 저장
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function rng(seed) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 기울기 잡음. -1..1 */
export function makeNoise(seed) {
  const r = rng(seed);
  const P = new Uint8Array(512);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) P[i] = p[i & 255];
  const GX = new Float64Array(256);
  const GY = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    const a = r() * Math.PI * 2;
    GX[i] = Math.cos(a);
    GY[i] = Math.sin(a);
  }
  return (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const X = xi & 255;
    const Y = yi & 255;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = P[P[X] + Y];
    const b = P[P[X + 1] + Y];
    const c = P[P[X] + Y + 1];
    const d = P[P[X + 1] + Y + 1];
    const g0 = GX[a] * fx + GY[a] * fy;
    const g1 = GX[b] * (fx - 1) + GY[b] * fy;
    const g2 = GX[c] * fx + GY[c] * (fy - 1);
    const g3 = GX[d] * (fx - 1) + GY[d] * (fy - 1);
    return (lerp(lerp(g0, g1, u), lerp(g2, g3, u), v)) * 1.5;
  };
}

export function fbm(noise, x, y, oct, gain = 0.5, lac = 2.03) {
  let s = 0;
  let a = 1;
  let n = 0;
  for (let i = 0; i < oct; i++) {
    s += noise(x, y) * a;
    n += a;
    a *= gain;
    x = x * lac + 17.3;
    y = y * lac - 9.1;
  }
  return s / n;
}

/** 뾰족한 능선 잡음. 0..1 */
export function ridged(noise, x, y, oct, gain = 0.5, lac = 2.07) {
  let s = 0;
  let a = 1;
  let n = 0;
  let w = 1;
  for (let i = 0; i < oct; i++) {
    let v = 1 - Math.abs(noise(x, y));
    v *= v;
    s += v * a * w;
    n += a;
    w = clamp(v * 1.6);
    a *= gain;
    x = x * lac + 31.7;
    y = y * lac + 11.9;
  }
  return s / n;
}

/** n x n 격자를 m x m 으로 부드럽게 늘린다 (캣멀롬) */
export function resample(src, n, m) {
  const out = new Float32Array(m * m);
  const k = (n - 1) / (m - 1);
  const W = new Float64Array(m * 4);
  const I = new Int32Array(m * 4);
  for (let i = 0; i < m; i++) {
    const x = i * k;
    const x0 = Math.min(n - 2, Math.floor(x));
    const f = x - x0;
    W[i * 4] = ((-f + 2) * f - 1) * f * 0.5;
    W[i * 4 + 1] = ((3 * f - 5) * f * f + 2) * 0.5;
    W[i * 4 + 2] = ((-3 * f + 4) * f + 1) * f * 0.5;
    W[i * 4 + 3] = (f - 1) * f * f * 0.5;
    for (let j = 0; j < 4; j++) I[i * 4 + j] = clamp(x0 - 1 + j, 0, n - 1);
  }
  const tmp = new Float32Array(m * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < m; x++) {
      let s = 0;
      for (let j = 0; j < 4; j++) s += src[y * n + I[x * 4 + j]] * W[x * 4 + j];
      tmp[y * m + x] = s;
    }
  }
  for (let y = 0; y < m; y++) {
    for (let x = 0; x < m; x++) {
      let s = 0;
      for (let j = 0; j < 4; j++) s += tmp[I[y * 4 + j] * m + x] * W[y * 4 + j];
      out[y * m + x] = s;
    }
  }
  return out;
}

/**
 * 물길 침식 (Braun-Willett 의 암시적 풀이).
 * fixed 가 1 인 칸은 높이를 바꾸지 않는다. smax 는 칸마다 견디는 가장 가파른 기울기
 */
export function streamErode(h, n, dx, { U, K, dt, iters, fixed, smax, m = 0.5, seed = 1 }) {
  const N = n * n;
  const rcv = new Int32Array(N);
  const rd = new Float32Array(N);
  const nd = new Int32Array(N + 1);
  const don = new Int32Array(N);
  const stack = new Int32Array(N);
  const area = new Float64Array(N);
  const work = new Int32Array(N);
  const DX = [-1, 1, 0, 0, -1, 1, -1, 1];
  const DY = [0, 0, -1, 1, -1, -1, 1, 1];
  const L = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2].map((v) => v * dx);
  const r = rng(seed);
  for (let it = 0; it < iters; it++) {
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        rcv[i] = i;
        rd[i] = dx;
        if (fixed[i]) continue;
        let best = 0;
        for (let k = 0; k < 8; k++) {
          const X = x + DX[k];
          const Y = y + DY[k];
          if (X < 0 || Y < 0 || X >= n || Y >= n) continue;
          const j = Y * n + X;
          // 격자 방향으로 쏠리지 않게 조금 흔든다
          const s = ((h[i] - h[j]) / L[k]) * (0.86 + r() * 0.28);
          if (s > best) {
            best = s;
            rcv[i] = j;
            rd[i] = L[k];
          }
        }
      }
    }
    nd.fill(0);
    for (let i = 0; i < N; i++) if (rcv[i] !== i) nd[rcv[i] + 1]++;
    for (let i = 0; i < N; i++) nd[i + 1] += nd[i];
    work.set(nd.subarray(0, N));
    for (let i = 0; i < N; i++) if (rcv[i] !== i) don[work[rcv[i]]++] = i;
    let top = 0;
    let head = 0;
    for (let i = 0; i < N; i++) if (rcv[i] === i) stack[top++] = i;
    while (head < top) {
      const i = stack[head++];
      for (let k = nd[i]; k < nd[i + 1]; k++) stack[top++] = don[k];
    }
    area.fill(dx * dx);
    for (let s = top - 1; s >= 0; s--) {
      const i = stack[s];
      if (rcv[i] !== i) area[rcv[i]] += area[i];
    }
    for (let s = 0; s < top; s++) {
      const i = stack[s];
      if (fixed[i]) continue;
      const up = h[i] + U[i] * dt;
      if (rcv[i] === i) {
        h[i] = up;
        continue;
      }
      const F = (K[i] * dt * area[i] ** m) / rd[i];
      const base = h[rcv[i]];
      let v = (up + F * base) / (1 + F);
      const lim = base + smax[i] * rd[i];
      if (v > lim) v = lim;
      h[i] = v;
    }
  }
  return { area, rcv };
}

/** 빗방울 침식. 잔 골과 부채꼴 퇴적을 만든다 */
export function dropletErode(h, n, { drops, seed = 1, life = 48, inertia = 0.06, cap = 5, minSlope = 0.02, erode = 0.28, depos = 0.25, evap = 0.014, grav = 4, radius = 2, scale = 1, mask = null }) {
  const r = rng(seed);
  const bx = [];
  let sum = 0;
  for (let y = -radius; y <= radius; y++) {
    for (let x = -radius; x <= radius; x++) {
      const w = Math.max(0, radius + 0.5 - Math.hypot(x, y));
      if (w > 0) {
        bx.push([x, y, w]);
        sum += w;
      }
    }
  }
  const BN = bx.length;
  const BO = new Int32Array(BN);
  const BW = new Float32Array(BN);
  bx.forEach(([x, y, w], i) => {
    BO[i] = y * n + x;
    BW[i] = w / sum;
  });
  const lo = radius + 1;
  const hi = n - radius - 3;
  for (let d = 0; d < drops; d++) {
    let px = lo + r() * (hi - lo);
    let py = lo + r() * (hi - lo);
    let dx = 0;
    let dy = 0;
    let vel = 1;
    let water = 1;
    let sed = 0;
    for (let l = 0; l < life; l++) {
      const xi = px | 0;
      const yi = py | 0;
      const fx = px - xi;
      const fy = py - yi;
      const i = yi * n + xi;
      const a = h[i];
      const b = h[i + 1];
      const c = h[i + n];
      const e = h[i + n + 1];
      const gx = (b - a) * (1 - fy) + (e - c) * fy;
      const gy = (c - a) * (1 - fx) + (e - b) * fx;
      const h0 = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + e * fx * fy;
      dx = dx * inertia - gx * (1 - inertia);
      dy = dy * inertia - gy * (1 - inertia);
      const len = Math.hypot(dx, dy);
      if (len < 1e-7) break;
      dx /= len;
      dy /= len;
      const nx = px + dx;
      const ny = py + dy;
      if (nx < lo || ny < lo || nx > hi || ny > hi) break;
      const xj = nx | 0;
      const yj = ny | 0;
      const gx2 = nx - xj;
      const gy2 = ny - yj;
      const j = yj * n + xj;
      const h1 = h[j] * (1 - gx2) * (1 - gy2) + h[j + 1] * gx2 * (1 - gy2) + h[j + n] * (1 - gx2) * gy2 + h[j + n + 1] * gx2 * gy2;
      const dh = h1 - h0;
      const capa = Math.max(-dh / scale, minSlope) * vel * water * cap;
      const k = mask ? mask[i] : 1;
      if (sed > capa || dh > 0) {
        const amt = dh > 0 ? Math.min(dh, sed) : (sed - capa) * depos;
        sed -= amt;
        h[i] += amt * (1 - fx) * (1 - fy);
        h[i + 1] += amt * fx * (1 - fy);
        h[i + n] += amt * (1 - fx) * fy;
        h[i + n + 1] += amt * fx * fy;
      } else {
        const amt = Math.min((capa - sed) * erode, -dh) * k;
        for (let q = 0; q < BN; q++) h[i + BO[q]] -= amt * BW[q];
        sed += amt;
      }
      vel = Math.sqrt(Math.max(0, vel * vel - (dh / scale) * grav * 0.25));
      if (vel > 6) vel = 6;
      water *= 1 - evap;
      px = nx;
      py = ny;
    }
  }
  return h;
}

/** 견디는 기울기보다 가파른 곳을 무너뜨린다 */
export function thermal(h, n, dx, smax, iters, rate = 0.25) {
  const d = new Float32Array(h.length);
  const D = [[-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1], [-1, -1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [1, 1, Math.SQRT2]];
  for (let it = 0; it < iters; it++) {
    d.fill(0);
    for (let y = 1; y < n - 1; y++) {
      for (let x = 1; x < n - 1; x++) {
        const i = y * n + x;
        const t = typeof smax === 'number' ? smax : smax[i];
        let worst = 0;
        let at = 0;
        for (const [ax, ay, l] of D) {
          const j = (y + ay) * n + x + ax;
          const over = h[i] - h[j] - t * dx * l;
          if (over > worst) {
            worst = over;
            at = j;
          }
        }
        if (worst > 0) {
          d[i] -= worst * rate;
          d[at] += worst * rate;
        }
      }
    }
    for (let i = 0; i < h.length; i++) h[i] += d[i];
  }
  return h;
}

export function blur(src, n, rad, passes = 2) {
  let a = Float32Array.from(src);
  let b = new Float32Array(src.length);
  const w = 2 * rad + 1;
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < n; y++) {
      let s = 0;
      const o = y * n;
      for (let x = -rad; x <= rad; x++) s += a[o + clamp(x, 0, n - 1)];
      for (let x = 0; x < n; x++) {
        b[o + x] = s / w;
        s += a[o + Math.min(n - 1, x + rad + 1)] - a[o + Math.max(0, x - rad)];
      }
    }
    [a, b] = [b, a];
    for (let x = 0; x < n; x++) {
      let s = 0;
      for (let y = -rad; y <= rad; y++) s += a[clamp(y, 0, n - 1) * n + x];
      for (let y = 0; y < n; y++) {
        b[y * n + x] = s / w;
        s += a[Math.min(n - 1, y + rad + 1) * n + x] - a[Math.max(0, y - rad) * n + x];
      }
    }
    [a, b] = [b, a];
  }
  return a;
}

// ───────── 그림 저장 ─────────

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();
const crc = (b) => {
  let c = 0xffffffff;
  for (const v of b) c = CRC[(c ^ v) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

export function writePNG(file, w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0);
    b.write(type, 4, 'latin1');
    data.copy(b, 8);
    b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const hd = Buffer.alloc(13);
  hd.writeUInt32BE(w, 0);
  hd.writeUInt32BE(h, 4);
  hd[8] = 8;
  hd[9] = 2;
  writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hd), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]));
}

/** 위에서 본 음영 그림. 눈과 바위를 기울기로 나눈다 */
export function hillshade(file, h, n, dx, size, opt = {}) {
  const { x0 = 0, y0 = 0, w = n, marks = [], lines = [], cloud = null } = opt;
  const k = w / size;
  const rgb = new Uint8Array(size * size * 3);
  const L = [-0.62, 0.5, 0.6];
  const ll = Math.hypot(...L);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const X = clamp(Math.round(x0 + x * k), 1, n - 2);
      const Y = clamp(Math.round(y0 + y * k), 1, n - 2);
      const i = Y * n + X;
      const gx = (h[i + 1] - h[i - 1]) / (2 * dx);
      const gz = (h[i + n] - h[i - n]) / (2 * dx);
      const l = Math.hypot(gx, 1, gz);
      const nx = -gx / l;
      const ny = 1 / l;
      const nz = -gz / l;
      const s = clamp((nx * L[0] + ny * L[1] + nz * L[2]) / ll);
      const snow = smooth(0.5, 0.66, ny);
      let c = [lerp(88, 236, snow), lerp(78, 238, snow), lerp(74, 245, snow)];
      const sh = 0.28 + 0.8 * s;
      c = c.map((v) => v * sh);
      if (cloud != null && h[i] < cloud) c = [c[0] * 0.72, c[1] * 0.82, c[2] * 1.0];
      const o = (y * size + x) * 3;
      if (Math.floor(h[i] / 100) !== Math.floor(h[i + 1] / 100) || Math.floor(h[i] / 100) !== Math.floor(h[i + n] / 100)) c = c.map((v) => v * 0.8);
      rgb[o] = clamp(c[0], 0, 255);
      rgb[o + 1] = clamp(c[1], 0, 255);
      rgb[o + 2] = clamp(c[2], 0, 255);
    }
  }
  const dot = (px, py, r, c) => {
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      const X = Math.round(px + x);
      const Y = Math.round(py + y);
      if (X < 0 || Y < 0 || X >= size || Y >= size) continue;
      const o = (Y * size + X) * 3;
      rgb.set(c, o);
    }
  };
  for (const l of lines) for (const [gx, gy] of l.pts) dot((gx - x0) / k, (gy - y0) / k, l.r ?? 0, l.c ?? [255, 60, 40]);
  for (const m of marks) dot((m.x - x0) / k, (m.y - y0) / k, m.r ?? 3, m.c ?? [255, 40, 40]);
  writePNG(file, size, size, rgb);
}

/** 간단한 원근 미리보기 (열마다 광선을 앞으로 밀며 높이를 쌓는다) */
export function perspective(file, sample, cam, W = 900, H = 500, opt = {}) {
  const { far = 14000, cloud = null, sun = [-0.8, 0.28, 0.5], fov = 80 } = opt;
  const rgb = new Uint8Array(W * H * 3);
  const sl = Math.hypot(...sun);
  const S = sun.map((v) => v / sl);
  const f = W / 2 / Math.tan((fov * Math.PI) / 360);
  const hor = H * 0.5 - Math.tan(cam.pitch ?? -0.2) * f;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 3;
    const t = clamp((y - (hor - H * 0.6)) / (H * 0.6));
    rgb[o] = lerp(70, 250, t);
    rgb[o + 1] = lerp(100, 190, t);
    rgb[o + 2] = lerp(170, 140, t);
  }
  const sy = Math.sin(cam.yaw);
  const cy = Math.cos(cam.yaw);
  for (let x = 0; x < W; x++) {
    const u = (x - W / 2) / f;
    const dx = sy + cy * u;
    const dz = -cy + sy * u;
    let ymin = H;
    let d = 2;
    while (d < far && ymin > 0) {
      const px = cam.x + dx * d;
      const pz = cam.z + dz * d;
      let hh = sample(px, pz);
      let isCloud = false;
      if (cloud != null && hh < cloud) {
        hh = cloud;
        isCloud = true;
      }
      const sY = Math.floor(hor - ((hh - cam.y) / d) * f);
      if (sY < ymin) {
        const e = Math.max(2, d * 0.004);
        const gx = (sample(px + e, pz) - sample(px - e, pz)) / (2 * e);
        const gz = (sample(px, pz + e) - sample(px, pz - e)) / (2 * e);
        const l = Math.hypot(gx, 1, gz);
        const ny = 1 / l;
        const s = clamp((-gx * S[0] + S[1] - gz * S[2]) / l);
        const snow = smooth(0.5, 0.66, ny);
        let c = [lerp(80, 235, snow), lerp(72, 232, snow), lerp(72, 236, snow)];
        if (isCloud) c = [250, 214, 190];
        else c = [c[0] * (0.24 + s * 1.05), c[1] * (0.3 + s * 0.8), c[2] * (0.46 + s * 0.52)];
        const fog = 1 - Math.exp(-d / 9000);
        c = [lerp(c[0], 214, fog), lerp(c[1], 170, fog), lerp(c[2], 160, fog)];
        for (let y = Math.max(0, sY); y < ymin; y++) {
          const o = (y * W + x) * 3;
          rgb[o] = clamp(c[0], 0, 255);
          rgb[o + 1] = clamp(c[1], 0, 255);
          rgb[o + 2] = clamp(c[2], 0, 255);
        }
        ymin = Math.max(0, sY);
      }
      d += Math.max(1, d * 0.0035);
    }
  }
  writePNG(file, W, H, rgb);
}
