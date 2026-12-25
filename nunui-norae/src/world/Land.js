import { META, INNER, OUTER } from '../assets/land.js';
import { clamp, smooth, tileNoise } from '../engine/math.js';

export const N = META.n;
export const DX = META.dx;
export const HALF = ((N - 1) * DX) / 2;
/** 이보다 바깥으로는 산바람이 되민다. 바깥 산은 멀리서만 그리므로 넉넉히 떨어져 있어야 한다 */
export const RIM = HALF - 340;
export const ON = META.on;
export const ODX = META.odx;
export const OHALF = ((ON - 1) * ODX) / 2;
export const LAKE = META.lake;
export const VILLAGE = META.village;
export const COURSES = META.courses;
export const TERRACES = META.terraces;
export const ROAD = META.road;

/** 잔굴곡 무늬 한 장의 칸 수와 크기(m), 가장 높은 굴곡(m) */
export const DN = 256;
export const DS = 64;
export const DA = 0.42;
/** 마을 터는 사람들이 밟아 다져서 고르다 [x, z, 반지름 x, 반지름 z] */
export const CALM = [292, -214, 262, 118];

/** 바람이 쌓고 깎은 눈결. 높이와 두 방향 기울기를 담는다 */
export const detail = (() => {
  const a = tileNoise(61);
  const b = tileNoise(62);
  const h = new Float32Array(DN * DN);
  for (let j = 0; j < DN; j++) for (let i = 0; i < DN; i++) {
    const u = i / DN;
    const v = j / DN;
    const w = a.fbm(u * 4, v * 4, 2, 4) * 0.06;
    // 바람을 따라 길게 누운 눈등
    const drift = 1 - Math.abs(b.fbm((u + w) * 5, (v + w) * 11, 2, 5, 11)) * 2.1;
    const lump = a.fbm(u * 19 + 3, v * 19, 3, 19);
    h[j * DN + i] = drift * 0.5 + lump * 0.62 + a.fbm(u * 6, v * 6, 2, 6) * 0.6 - 0.3;
  }
  const d = new Float32Array(DN * DN * 4);
  const at = (i, j) => h[((j + DN) % DN) * DN + ((i + DN) % DN)];
  const e = (2 * DS) / DN;
  for (let j = 0; j < DN; j++) for (let i = 0; i < DN; i++) {
    const o = (j * DN + i) * 4;
    d[o] = at(i, j);
    d[o + 1] = (at(i + 1, j) - at(i - 1, j)) / e;
    d[o + 2] = (at(i, j + 1) - at(i, j - 1)) / e;
    d[o + 3] = 1;
  }
  return d;
})();

/** 쉐이더에서 같은 땅 높이를 구하는 식. land.height 와 한 글자도 어긋나면 안 된다 */
export const GROUND = /* glsl */ `
uniform sampler2D tDet;
float detAmp(vec2 p, float h) {
  vec2 q = abs(p);
  float a = ${DA.toFixed(3)} * smoothstep(${HALF.toFixed(1)}, ${(HALF - 64).toFixed(1)}, max(q.x, q.y));
  a *= smoothstep(${LAKE.y.toFixed(1)} + 0.4, ${LAKE.y.toFixed(1)} + 5.0, h);
  float e = length((p - vec2(${CALM[0].toFixed(1)}, ${CALM[1].toFixed(1)})) / vec2(${CALM[2].toFixed(1)}, ${CALM[3].toFixed(1)}));
  return a * mix(0.16, 1.0, smoothstep(0.8, 1.1, e));
}
float det(vec2 p) {
  vec2 q = p * ${(DN / DS).toFixed(4)};
  vec2 i = floor(q);
  vec2 f = q - i;
  ivec2 a = ivec2(mod(i, ${DN.toFixed(1)}));
  ivec2 b = ivec2(mod(i + 1.0, ${DN.toFixed(1)}));
  return mix(mix(texelFetch(tDet, a, 0).r, texelFetch(tDet, ivec2(b.x, a.y), 0).r, f.x), mix(texelFetch(tDet, ivec2(a.x, b.y), 0).r, texelFetch(tDet, b, 0).r, f.x), f.y);
}
`;

function bytes(b64) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(b64);
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** tools/bake.mjs 의 pack 을 거꾸로 푼다 */
async function unpack(b64, m, step) {
  const stream = new Blob([bytes(b64)]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const N2 = m * m;
  const q = new Int32Array(N2);
  const h = new Float32Array(N2);
  for (let y = 0; y < m; y++) {
    for (let x = 0; x < m; x++) {
      const i = y * m + x;
      const z = raw[i] | (raw[N2 + i] << 8);
      const r = z & 1 ? -((z + 1) >> 1) : z >> 1;
      let p;
      if (x > 1 && y > 1) {
        const L = q[i - 1];
        const U = q[i - m];
        p = Math.round((L + U - q[i - m - 1]) * 0.6 + (2 * L - q[i - 2]) * 0.2 + (2 * U - q[i - 2 * m]) * 0.2);
      } else {
        const L = x ? q[i - 1] : y ? q[i - m] : 0;
        const U = y ? q[i - m] : L;
        const UL = x && y ? q[i - m - 1] : U;
        p = L + U - UL;
      }
      q[i] = p + r;
      h[i] = q[i] * step;
    }
  }
  return h;
}

const idx = (v, n) => (v < 0 ? 0 : v > n - 1 ? n - 1 : v);

/** 산의 높이. 화면에 그리는 면과 똑같은 높이를 돌려준다 */
export const land = {
  inner: null,
  outer: null,

  async load() {
    [this.inner, this.outer] = await Promise.all([unpack(INNER, N, META.step), unpack(OUTER, ON, META.ostep)]);
    this.perch(-1173, -401.5, 1409, 4.6, 10);
  },

  /** 마루 위에 발 디딜 자리를 고른다. r0 안은 평평하고 r1 에서 본래 산과 만난다 */
  perch(x, z, y, r0, r1) {
    const c = (v) => Math.round((v + HALF) / DX);
    const n = Math.ceil(r1 / DX);
    for (let j = c(z) - n; j <= c(z) + n; j++) for (let i = c(x) - n; i <= c(x) + n; i++) {
      const d = Math.hypot(i * DX - HALF - x, j * DX - HALF - z);
      const k = smooth(r1, r0, d);
      this.inner[j * N + i] += (y - this.inner[j * N + i]) * k;
    }
  },

  /** 아홉 점을 부드럽게 이은 높이. 모난 데가 없다 */
  base(x, z) {
    let h = this.inner;
    let n = N;
    let gx = (x + HALF) / DX;
    let gz = (z + HALF) / DX;
    if (gx < 0 || gz < 0 || gx > N - 1 || gz > N - 1) {
      h = this.outer;
      n = ON;
      gx = clamp((x + OHALF) / ODX, 0, ON - 1);
      gz = clamp((z + OHALF) / ODX, 0, ON - 1);
    }
    const i = Math.floor(gx + 0.5);
    const j = Math.floor(gz + 0.5);
    const s = gx - i;
    const t = gz - j;
    const ax = 0.5 * (0.5 - s) * (0.5 - s);
    const bx = 0.75 - s * s;
    const cx = 0.5 * (0.5 + s) * (0.5 + s);
    const i0 = idx(i - 1, n);
    const i1 = idx(i, n);
    const i2 = idx(i + 1, n);
    const j0 = idx(j - 1, n) * n;
    const j1 = idx(j, n) * n;
    const j2 = idx(j + 1, n) * n;
    return (h[j0 + i0] * ax + h[j0 + i1] * bx + h[j0 + i2] * cx) * 0.5 * (0.5 - t) * (0.5 - t)
      + (h[j1 + i0] * ax + h[j1 + i1] * bx + h[j1 + i2] * cx) * (0.75 - t * t)
      + (h[j2 + i0] * ax + h[j2 + i1] * bx + h[j2 + i2] * cx) * 0.5 * (0.5 + t) * (0.5 + t);
  },

  /** 잔굴곡의 세기 */
  amp(x, z, h) {
    const m = Math.max(Math.abs(x), Math.abs(z));
    if (m >= HALF) return 0;
    const e = Math.hypot((x - CALM[0]) / CALM[2], (z - CALM[1]) / CALM[3]);
    return DA * smooth(HALF, HALF - 64, m) * smooth(LAKE.y + 0.4, LAKE.y + 5, h) * (0.16 + 0.84 * smooth(0.8, 1.1, e));
  },

  height(x, z) {
    const h = this.base(x, z);
    const a = this.amp(x, z, h);
    if (a <= 0) return h;
    const qx = x * (DN / DS);
    const qz = z * (DN / DS);
    const i = Math.floor(qx);
    const j = Math.floor(qz);
    const fx = qx - i;
    const fz = qz - j;
    const i0 = i & (DN - 1);
    const i1 = (i + 1) & (DN - 1);
    const j0 = (j & (DN - 1)) * DN;
    const j1 = ((j + 1) & (DN - 1)) * DN;
    const p = detail[(j0 + i0) * 4] * (1 - fx) + detail[(j0 + i1) * 4] * fx;
    const q = detail[(j1 + i0) * 4] * (1 - fx) + detail[(j1 + i1) * 4] * fx;
    return h + (p * (1 - fz) + q * fz) * a;
  },

  /** 반지름 r 로 고른 면의 법선 */
  normal(x, z, r, out) {
    const gx = (this.height(x + r, z) - this.height(x - r, z)) / (2 * r);
    const gz = (this.height(x, z + r) - this.height(x, z - r)) / (2 * r);
    const l = Math.hypot(gx, 1, gz);
    return out.set(-gx / l, 1 / l, -gz / l);
  },
};
