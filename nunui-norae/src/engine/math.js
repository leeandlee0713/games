export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** 시간에 고르게 따라붙는 비율 */
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
export const TAU = Math.PI * 2;
/** 두 각의 가장 짧은 차이 */
export const turn = (from, to) => {
  let d = (to - from) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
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

/** 이어 붙일 수 있는 기울기 잡음. 주기는 정수 */
export function tileNoise(seed) {
  const r = rng(seed);
  const P = new Uint8Array(512);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) P[i] = p[i & 255];
  const C = new Float32Array(256);
  const S = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const a = r() * TAU;
    C[i] = Math.cos(a);
    S[i] = Math.sin(a);
  }
  const mod = (v, m) => ((v % m) + m) % m;
  const at = (x, y, px = 256, py = px) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const x0 = mod(xi, px) & 255;
    const x1 = mod(xi + 1, px) & 255;
    const y0 = mod(yi, py) & 255;
    const y1 = mod(yi + 1, py) & 255;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = P[P[x0] + y0];
    const b = P[P[x1] + y0];
    const c = P[P[x0] + y1];
    const d = P[P[x1] + y1];
    const g0 = C[a] * fx + S[a] * fy;
    const g1 = C[b] * (fx - 1) + S[b] * fy;
    const g2 = C[c] * fx + S[c] * (fy - 1);
    const g3 = C[d] * (fx - 1) + S[d] * (fy - 1);
    return lerp(lerp(g0, g1, u), lerp(g2, g3, u), v) * 1.5;
  };
  at.fbm = (x, y, oct, px = 256, py = px, gain = 0.5) => {
    let s = 0;
    let a = 1;
    let n = 0;
    for (let i = 0; i < oct; i++) {
      s += at(x, y, px, py) * a;
      n += a;
      a *= gain;
      x *= 2;
      y *= 2;
      px *= 2;
      py *= 2;
    }
    return s / n;
  };
  return at;
}
