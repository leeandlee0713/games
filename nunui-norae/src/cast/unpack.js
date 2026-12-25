/** 눌러 담은 그물을 편다. tools/blender/pack.py 의 Blob 과 짝을 이룬다 */
const BV = 48, BI = 96, KN = 300;
const BACK = [0, 3, 6, 12];

const parts = (kinds) => Object.values(kinds).flatMap((k) => Object.values(k.parts));

/** b: 눌린 겹들, kinds: META.kinds, size: 펼친 크기, mo: 표정 표의 크기, rest: 일이 길어질 때 숨을 돌리는 약속 */
export async function unpack(b, kinds, size, mo = null, rest = null) {
  const out = new ArrayBuffer(size);
  const ms = parts(kinds);
  let at = 0;
  let t0 = performance.now();
  const breathe = async () => {
    if (rest && performance.now() - t0 > 14) {
      await rest();
      t0 = performance.now();
    }
  };
  const count = (n, k) => Math.ceil(n / k);
  // 묶음마다 고른 짐작의 번호
  const modes = (f, k) => ms.map((m) => {
    const n = count(f(m), k);
    at += n;
    return b.subarray(at - n, at);
  });

  // 세모
  const im = modes((m) => m.t * 3, BI);
  for (let j = 0; j < ms.length; j++) {
    const m = ms[j], n = m.t * 3, a = new Uint16Array(out, m.I, n), md = im[j];
    const hi = at + n;
    let top = 0;
    for (let s = 0, c = 0; s < n; s += BI, c++) {
      const e = Math.min(s + BI, n), back = BACK[md[c]];
      for (let i = s; i < e; i++) {
        const d = b[at + i] | (b[hi + i] << 8);
        const r = d & 1 ? -((d + 1) >> 1) : d >> 1;
        const v = (back ? (i >= back ? a[i - back] : 0) + r : top - r) & 65535;
        a[i] = v;
        if (v >= top) top = v + 1;
      }
    }
    at += n * 2;
    await breathe();
  }

  // 자리와 무늬 자리: 앞줄, 기울기, 이웃 네모
  const grid = async (key, wide, dim) => {
    const md = modes((m) => m.n, BV);
    for (let j = 0; j < ms.length; j++) {
      const m = ms[j], n = m.n, mode = md[j];
      const v = new Uint16Array(n);
      const a = new Uint16Array(out, m[key], n * wide);
      for (let c = 0; c < dim; c++) {
        const hi = at + n;
        const k = key === 'P' ? m.st[c] : 8;
        for (let s = 0, q = 0; s < n; s += BV, q++) {
          const e = Math.min(s + BV, n), w = mode[q];
          for (let i = s; i < e; i++) {
            const d = b[at + i] | (b[hi + i] << 8);
            let x = d & 1 ? -((d + 1) >> 1) : d >> 1;
            if (i) {
              if (w === 0 || i < w) x += v[i - 1];
              else if (w === 1) x += i > 1 ? 2 * v[i - 1] - v[i - 2] : 2 * v[0];
              else x += i > w ? v[i - 1] + v[i - w] - v[i - w - 1] : v[i - w];
            }
            v[i] = x;
          }
        }
        for (let i = 0, o = c; i < n; i++, o += wide) a[o] = v[i] * k;
        at += n * 2;
      }
      await breathe();
    }
  };
  await grid('P', 4, 3);
  await grid('U', 2, 2);

  for (const m of ms) {
    normals(out, m, b, at);
    at += m.n * 4;
    await breathe();
  }

  for (const key of ['B', 'W', 'X']) {
    for (const m of ms) {
      const n = m.n, a = new Uint8Array(out, m[key], n * 4);
      for (let c = 0; c < 4; c++) {
        let v = 0;
        for (let i = 0, o = c; i < n; i++, o += 4) {
          v += b[at + i];
          a[o] = v;
        }
        at += n;
      }
    }
    await breathe();
  }

  for (const m of ms) {
    if (m.S === undefined) continue;
    const n = m.n, a = new Int16Array(out, m.S, n * 4);
    for (let c = 0; c < 3; c++) {
      const hi = at + n;
      let v = 0;
      for (let i = 0, o = c; i < n; i++, o += 4) {
        const d = b[at + i] | (b[hi + i] << 8);
        v += d & 1 ? -((d + 1) >> 1) : d >> 1;
        a[o] = v * 16;
      }
      at += n * 2;
    }
  }
  await breathe();

  // 표정: 점마다 표의 줄 번호(왼쪽은 음수)를 S 의 넷째 자리에 적고, 표는 텍스처 자리에 편다
  const faces = ms.filter((m) => m.M);
  for (const m of faces) {
    const n = m.n, a = new Int16Array(out, m.S, n * 4), hi = at + n;
    let last = 0;
    for (let i = 0; i < n; i++) {
      const d = b[at + i] | (b[hi + i] << 8);
      if (!d) continue;
      const r = (d - 1) >> 1;
      last += 1 + (r & 1 ? -((r + 1) >> 1) : r >> 1);
      a[i * 4 + 3] = (d - 1) & 1 ? -last : last;
    }
    at += n * 2;
  }
  if (mo) {
    const K = mo.names.length, t = new Int16Array(out, mo.at, mo.w * K * mo.h * 4);
    for (const { M: [from, n] } of faces) {
      for (let j = 0; j < K; j++) {
        for (let c = 0; c < 3; c++) {
          const hi = at + n;
          let v = 0;
          for (let i = 0; i < n; i++) {
            const d = b[at + i] | (b[hi + i] << 8);
            v += d & 1 ? -((d + 1) >> 1) : d >> 1;
            t[((from + i) * K + j) * 4 + c] = v;
          }
          at += n * 2;
        }
      }
      await breathe();
    }
  }
  return new Uint8Array(out);
}

/** 겉의 법선과, 갈라진 이음매까지 이어 붙인 윤곽선 법선을 세모에서 셈한다 */
function normals(out, m, b, at) {
  const { n, t, sz, st } = m;
  const P = new Uint16Array(out, m.P, n * 4), I = new Uint16Array(out, m.I, t * 3), N = new Int16Array(out, m.N, n * 4);
  const kx = sz[0] / 65535, ky = sz[1] / 65535, kz = sz[2] / 65535;
  const G = new Float64Array(n * 3), O = new Float64Array(n * 3);
  // 같은 자리에 겹친 점을 한 점으로 묶는다
  let cap = 16;
  while (cap < n * 2) cap *= 2;
  const table = new Int32Array(cap).fill(-1), root = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const x = P[i * 4], y = P[i * 4 + 1], z = P[i * 4 + 2];
    let h = (Math.imul((x / st[0]) | 0, 73856093) ^ Math.imul((y / st[1]) | 0, 19349663) ^ Math.imul((z / st[2]) | 0, 83492791));
    h = (h ^ (h >>> 15)) & (cap - 1);
    for (;;) {
      const r = table[h];
      if (r < 0) {
        table[h] = i;
        root[i] = i;
        break;
      }
      if (P[r * 4] === x && P[r * 4 + 1] === y && P[r * 4 + 2] === z) {
        root[i] = r;
        break;
      }
      h = (h + 1) & (cap - 1);
    }
  }
  for (let i = 0; i < t * 3; i += 3) {
    const a = I[i], c = I[i + 1], d = I[i + 2];
    const x0 = P[a * 4], y0 = P[a * 4 + 1], z0 = P[a * 4 + 2];
    const ux = (P[c * 4] - x0) * kx, uy = (P[c * 4 + 1] - y0) * ky, uz = (P[c * 4 + 2] - z0) * kz;
    const vx = (P[d * 4] - x0) * kx, vy = (P[d * 4 + 1] - y0) * ky, vz = (P[d * 4 + 2] - z0) * kz;
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) {
      const v = I[i + k] * 3, w = root[I[i + k]] * 3;
      G[v] += fx; G[v + 1] += fy; G[v + 2] += fz;
      O[w] += fx; O[w + 1] += fy; O[w + 2] += fz;
    }
  }
  const h0 = at + n, l1 = at + 2 * n, h1 = at + 3 * n;
  const un = (d) => (d & 1 ? -((d + 1) >> 1) : d >> 1) / KN;
  for (let i = 0; i < n; i++) {
    let nx = G[i * 3], ny = G[i * 3 + 1], nz = G[i * 3 + 2];
    let l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l > 1e-12) { nx /= l; ny /= l; nz /= l; } else { nx = 0; ny = 1; nz = 0; }
    // 짐작한 법선에 붙인 자에서 어긋난 만큼 되돌린다
    let x = un(b[at + i] | (b[h0 + i] << 8)), y = un(b[l1 + i] | (b[h1 + i] << 8));
    const z = 1 - Math.abs(x) - Math.abs(y);
    if (z < 0) {
      const q = (1 - Math.abs(y)) * (x >= 0 ? 1 : -1);
      y = (1 - Math.abs(x)) * (y >= 0 ? 1 : -1);
      x = q;
    }
    const s = nz >= -1e-6 ? 1 : -1, a = -1 / (s + nz), c = nx * ny * a;
    const X = x * (1 + s * nx * nx * a) + y * c + z * nx, Y = x * s * c + y * (s + ny * ny * a) + z * ny, Z = -x * s * nx - y * ny + z * nz;
    put(N, i * 4, X, Y, Z);
    const r = root[i] * 3;
    let ox = O[r], oy = O[r + 1], oz = O[r + 2];
    l = Math.sqrt(ox * ox + oy * oy + oz * oz);
    if (l < 1e-12 || (ox * X + oy * Y + oz * Z) < -0.2 * l * Math.sqrt(X * X + Y * Y + Z * Z)) { ox = X; oy = Y; oz = Z; }
    put(N, i * 4 + 2, ox, oy, oz);
  }
}

/** 방향을 여덟 면에 펴서 두 수로 적는다 */
function put(a, o, x, y, z) {
  const l = 1 / (Math.abs(x) + Math.abs(y) + Math.abs(z) || 1);
  x *= l;
  y *= l;
  if (z < 0) {
    const q = (1 - Math.abs(y)) * (x >= 0 ? 1 : -1);
    y = (1 - Math.abs(x)) * (y >= 0 ? 1 : -1);
    x = q;
  }
  a[o] = Math.round(x * 32767);
  a[o + 1] = Math.round(y * 32767);
}
