// 산을 굽는다: 설계도 → 물길 침식 → 빗방울 침식 → 지층 → 절벽길 → 압축
import { deflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { clamp, lerp, smooth, makeNoise, fbm, ridged, resample, streamErode, dropletErode, thermal, blur, hillshade, perspective, rng } from './lib.mjs';
import * as design from './design.mjs';
import { massif, outerMacro, shelf, terraceAt, foothills, valley, riverDist, COURSES, PILLARS, LAKE, VILLAGE } from './design.mjs';

const T0 = performance.now();
const log = (m) => console.log(`${((performance.now() - T0) / 1000).toFixed(1).padStart(6)}s  ${m}`);
const OUT = new URL('../.dev/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(decodeURI(OUT), { recursive: true });
const out = (f) => decodeURI(OUT) + f;
const quick = process.argv.includes('--quick');

/** 오래 걸리는 단계는 설계가 그대로면 지난번 결과를 쓴다 */
function cached(name, deps, make) {
  const key = createHash('sha1').update(JSON.stringify([quick, deps.map(String)])).digest('hex').slice(0, 12);
  const file = out(`cache-${name}-${key}.bin`);
  if (existsSync(file)) {
    const b = readFileSync(file);
    return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  }
  const v = make();
  writeFileSync(file, Buffer.from(v.buffer, v.byteOffset, v.byteLength));
  return v;
}
const LIB = readFileSync(new URL('./lib.mjs', import.meta.url), 'utf8').split('// ───────── 그림 저장')[0];
const SHAPE = [LIB, JSON.stringify(design.RIDGES), JSON.stringify(design.PEAKS), JSON.stringify(design.RIVER), JSON.stringify(LAKE), massif, outerMacro, foothills, valley];
const SHELF = [shelf, terraceAt, JSON.stringify(design.TERRACES), JSON.stringify(design.ROAD)];

const A = makeNoise(101);
const B = makeNoise(103);
const C = makeNoise(107);
const D = makeNoise(109);

// ───────── 바깥 산맥 (32km, 32m 간격) ─────────

const ON = 1025;
const ODX = 32;
const OHALF = ((ON - 1) * ODX) / 2;

function bakeOuter() {
  let n = 257;
  let dx = 128;
  let h = new Float32Array(n * n);
  const macro = (x, z) => Math.max(outerMacro(x, z), massif(x, z, 1) * smooth(3300, 1900, Math.max(Math.abs(x), Math.abs(z))));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) h[y * n + x] = macro(-OHALF + x * dx, -OHALF + y * dx);
  const run = (iters, kdt, rounds) => {
    const N = n * n;
    const U = new Float32Array(N);
    const K = new Float32Array(N);
    const fixed = new Uint8Array(N);
    const smax = new Float32Array(N);
    const plan = Float32Array.from(h);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const wx = -OHALF + x * dx;
      const wz = -OHALF + y * dx;
      K[i] = kdt * (0.7 + 0.6 * fbm(A, wx / 2600, wz / 2600, 3));
      smax[i] = 1.15 + 0.75 * fbm(B, wx / 700, wz / 700, 4) + 0.35 * fbm(D, x / 3.1, y / 3.1, 2);
      fixed[i] = x === 0 || y === 0 || x === n - 1 || y === n - 1 || riverDist(wx, wz) < dx ? 1 : 0;
    }
    for (let r = 0; r < rounds; r++) {
      streamErode(h, n, dx, { U, K, dt: 1, iters, fixed, smax, seed: n + r });
      const diff = new Float32Array(N);
      for (let i = 0; i < N; i++) diff[i] = plan[i] - h[i];
      const lift = blur(diff, n, Math.max(2, Math.round(420 / dx)), 3);
      for (let i = 0; i < N; i++) if (!fixed[i]) h[i] += lift[i];
    }
  };
  run(8, 0.012, 4);
  for (const it of [6, 5]) {
    const m = (n - 1) * 2 + 1;
    h = resample(h, n, m);
    n = m;
    dx /= 2;
    for (let i = 0, y = 0; y < n; y++) for (let x = 0; x < n; x++, i++) h[i] += fbm(C, x / 9, y / 9, 3) * dx * 0.5 * smooth(80, 400, h[i]);
    run(it, 0.011, 3);
  }
  // 골짜기 바닥은 눈과 자갈로 메운다
  const f = blur(h, n, 2, 2);
  for (let i = 0; i < h.length; i++) h[i] = lerp(f[i], h[i], smooth(100, 340, h[i]));
  dropletErode(h, n, { drops: quick ? 60000 : 360000, seed: 5, scale: 16, life: 40, erode: 0.3, cap: 4, radius: 2 });
  thermal(h, n, dx, 1.7, 4);
  return h;
}

const outer = cached('outer', [...SHAPE, bakeOuter], bakeOuter);
log('바깥 산맥');
const outerAt = (x, z) => {
  const gx = clamp((x + OHALF) / ODX, 0, ON - 1.001);
  const gz = clamp((z + OHALF) / ODX, 0, ON - 1.001);
  const i = Math.floor(gx);
  const j = Math.floor(gz);
  const fx = gx - i;
  const fz = gz - j;
  const o = j * ON + i;
  return lerp(lerp(outer[o], outer[o + 1], fx), lerp(outer[o + ON], outer[o + ON + 1], fx), fz);
};

// ───────── 천마봉 (4km) ─────────

const HALF = 2048;
const edge = (x, z) => Math.max(Math.abs(x), Math.abs(z));

let n = 2049;
let dx = 2;

/** 가파름의 한계. 바위가 단단한 곳은 벽으로 서고 무른 곳은 눈 쌓인 비탈로 눕는다 */
function hardness(wx, wz, v) {
  const f = fbm(B, wx / 300, wz / 300, 4) * 0.5 + 0.5;
  const g = fbm(D, wx / 80, wz / 80, 3) * 0.5 + 0.5;
  const rock = lerp(0.82, 2.35, smooth(0.4, 0.72, f * 0.62 + g * 0.38)) * lerp(0.72, 1.08, smooth(220, 900, v));
  // 마을을 받친 바위는 유난히 단단하다
  const t = terraceAt(wx, wz);
  return t ? lerp(rock, 3.1, smooth(130, 40, t.o)) : rock;
}

function bakeInner() {
  let n = 513;
  let dx = 8;
  let h = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const wx = -HALF + x * dx;
    const wz = -HALF + y * dx;
    const k = smooth(1450, 2030, edge(wx, wz));
    let v = massif(wx, wz, 1);
    v += (ridged(A, wx / 420, wz / 420, 4) - 0.5) * 150 * smooth(250, 700, v);
    v = shelf(wx, wz, valley(wx, wz, Math.max(v, foothills(wx, wz) * 0.86)));
    h[y * n + x] = lerp(v, outerAt(wx, wz), k);
  }
  const erode = (iters, kdt, rounds) => {
    const N = n * n;
    const U = new Float32Array(N);
    const K = new Float32Array(N);
    const fixed = new Uint8Array(N);
    const smax = new Float32Array(N);
    const plan = Float32Array.from(h);
    const rad = Math.round(150 / dx);
    for (let r = 0; r < rounds; r++) {
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const i = y * n + x;
        const wx = -HALF + x * dx;
        const wz = -HALF + y * dx;
        K[i] = kdt * (0.75 + 0.5 * fbm(A, wx / 700, wz / 700, 3));
        smax[i] = hardness(wx, wz, h[i]);
        const lake = Math.hypot(wx - LAKE.x, wz - LAKE.z) < LAKE.r * 1.05;
        fixed[i] = edge(wx, wz) > 2030 || lake || riverDist(wx, wz) < 40 ? 1 : 0;
        if (lake) h[i] = LAKE.y;
      }
      streamErode(h, n, dx, { U, K, dt: 1, iters, fixed, smax, seed: n + r });
      // 깎인 무게만큼 산 전체가 다시 떠오른다. 큰 형태는 설계대로 남고 골과 능선만 새겨진다
      const diff = new Float32Array(N);
      for (let i = 0; i < N; i++) diff[i] = plan[i] - h[i];
      const lift = blur(diff, n, rad, 3);
      for (let i = 0; i < N; i++) if (!fixed[i]) h[i] += lift[i];
    }
  };
  erode(9, 0.018, 4);
  log('물길 침식 8m');

  h = resample(h, 513, 1025);
  n = 1025;
  dx = 4;
  for (let i = 0, y = 0; y < n; y++) for (let x = 0; x < n; x++, i++) {
    const wx = -HALF + x * dx;
    const wz = -HALF + y * dx;
    h[i] += fbm(C, wx / 44, wz / 44, 4) * 9 * smooth(110, 420, h[i]) * smooth(2020, 1800, edge(wx, wz));
  }
  erode(7, 0.016, 3);
  log('물길 침식 4m');

  dropletErode(h, n, { drops: quick ? 150000 : 900000, seed: 9, scale: 3.4, life: 64, erode: 0.3, cap: 5, radius: 2 });
  thermal(h, n, dx, 2.7, 3);
  log('빗방울 침식 4m');

  // 2m 로 늘리며 잔결을 넣는다
  h = resample(h, 1025, 2049);
  n = 2049;
  dx = 2;
  {
    const src = Float32Array.from(h);
    for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) {
      const i = y * n + x;
      const wx = -HALF + x * dx;
      const wz = -HALF + y * dx;
      const e = smooth(2030, 1800, edge(wx, wz));
      if (e <= 0) continue;
      const s = Math.hypot(src[i + 1] - src[i - 1], src[i + n] - src[i - n]) / (2 * dx);
      const steep = smooth(0.8, 1.6, s);
      h[i] += e * smooth(105, 260, src[i]) * (fbm(D, wx / 21, wz / 21, 4) * (0.55 + steep * 3.4) + (ridged(A, wx / 34, wz / 34, 3) - 0.45) * steep * 7);
    }
  }
  dropletErode(h, n, { drops: quick ? 200000 : 1500000, seed: 21, scale: 1.7, life: 56, erode: 0.26, cap: 4.5, radius: 2 });
  log('빗방울 침식 2m');

  return h;
}

const h = cached('inner', [...SHAPE, ...SHELF, bakeOuter, hardness, bakeInner], bakeInner);
// 깎여 나간 만큼 윗산을 다시 끌어올려 설계한 높이로 맞춘다. 위로 갈수록 가팔라진다
const PEAK = 1660;
const LOW = 560;
const rise = (() => {
  let top = 0;
  for (const v of h) if (v > top) top = v;
  const k = (PEAK - LOW) / (top - LOW);
  log(`봉우리 ${top.toFixed(0)}m → ${PEAK}m (${k.toFixed(2)}배)`);
  return (v) => (v < LOW ? v : LOW + (v - LOW) * lerp(1, k, smooth(LOW, LOW + 420, v)));
})();
for (let i = 0; i < h.length; i++) h[i] = rise(h[i]);
const at = (x, z) => {
  const gx = clamp((x + HALF) / dx, 0, n - 1.001);
  const gz = clamp((z + HALF) / dx, 0, n - 1.001);
  const i = gx | 0;
  const j = gz | 0;
  const fx = gx - i;
  const fz = gz - j;
  const o = j * n + i;
  return (h[o] * (1 - fx) + h[o + 1] * fx) * (1 - fz) + (h[o + n] * (1 - fx) + h[o + n + 1] * fx) * fz;
};
log('천마봉');

// ───────── 사람이 다듬은 곳 ─────────

function spline(pts, step = 2) {
  const P = [];
  const get = (i) => pts[clamp(i, 0, pts.length - 1)];
  for (let i = 0; i < pts.length - 1; i++) {
    const p = [get(i - 1), get(i), get(i + 1), get(i + 2)];
    const L = Math.hypot(p[2][0] - p[1][0], p[2][1] - p[1][1]);
    const m = Math.max(2, Math.round(L / step));
    for (let k = 0; k < m; k++) {
      const t = k / m;
      const w = [((-t + 2) * t - 1) * t * 0.5, ((3 * t - 5) * t * t + 2) * 0.5, ((-3 * t + 4) * t + 1) * t * 0.5, (t - 1) * t * t * 0.5];
      P.push(p[0].map((_, a) => p[0][a] * w[0] + p[1][a] * w[1] + p[2][a] * w[2] + p[3][a] * w[3]));
    }
  }
  P.push(pts[pts.length - 1].slice());
  return P;
}

const soft = blur(h, n, 9, 2);
const softAt = (x, z) => soft[clamp(Math.round((z + HALF) / dx), 0, n - 1) * n + clamp(Math.round((x + HALF) / dx), 0, n - 1)];

/** 단을 고른다. 둘레 벼랑은 침식이 새긴 모양 그대로 둔다 */
for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
  const wx = -HALF + x * dx;
  const wz = -HALF + y * dx;
  if (Math.abs(wx - VILLAGE.x) > 460 || Math.abs(wz - VILLAGE.z) > 300) continue;
  const t = terraceAt(wx, wz);
  if (!t || t.o > 26) continue;
  const i = y * n + x;
  const floor = rise(t.y) + fbm(C, wx / 26, wz / 26, 3) * 0.9 + fbm(D, wx / 80, wz / 80, 2) * 1.8;
  h[i] = lerp(h[i], floor, smooth(7, -5, t.o));
}

const paths = [];
for (const c of COURSES) {
  const P = spline(c.pts);
  let s = 0;
  const S = P.map((p, i) => (i ? (s += Math.hypot(p[0] - P[i - 1][0], p[1] - P[i - 1][1])) : 0));
  const L = s;
  let Y = P.map((p) => softAt(p[0], p[1]) - p[3]);
  Y[0] = at(P[0][0], P[0][1]);
  for (let i = 1; i < 26; i++) Y[i] = Math.min(at(P[i][0], P[i][1]), Y[i]);
  // 내리막이 끊기지 않게 고른 뒤 매끄럽게 만든다
  // 중간에 늘어지지 않도록 어디서나 스무 도 넘게 기울인다. 끝은 호수로 부드럽게 눕는다
  for (let i = 1; i < Y.length; i++) {
    const f = S[i] / L;
    const tilt = c.cut ? 0.4 : f < 0.26 ? 0.06 : 0.36;
    Y[i] = Math.min(Y[i], Y[i - 1] - (S[i] - S[i - 1]) * tilt);
  }
  const E = Math.max(LAKE.y + 1, at(P[P.length - 1][0], P[P.length - 1][1]));
  for (let i = 0; i < Y.length; i++) Y[i] = Math.max(Y[i], E + (L - S[i]) * 0.2 * smooth(0, 160, L - S[i]));
  for (let k = 0; k < 60; k++) for (let i = 1; i < Y.length - 1; i++) Y[i] = (Y[i - 1] + Y[i] * 2 + Y[i + 1]) / 4;
  for (const [f, drop, run] of c.steps) {
    const at0 = f * L;
    for (let i = 0; i < Y.length; i++) {
      const q = S[i] - at0;
      if (q > -run && q <= 0) Y[i] += drop * 0.5 * smooth(-run, 0, q);
      else if (q > 0 && q < run * 1.3) Y[i] -= drop * 0.5 * (1 - smooth(3, run * 1.3, q)) * smooth(-1, 5, q);
    }
  }
  for (let i = 1; i < Y.length; i++) Y[i] = Math.min(Y[i], Y[i - 1] - 0.02);
  paths.push({ c, P, S, L, Y });
}

/** 길바닥은 1 에서 0 으로. 지층의 턱이 길을 막지 않게 한다 */
const lane = new Float32Array(n * n);

/** 길을 파고 양쪽에 바위벽을 세운다. 단의 끝과 벽은 들쭉날쭉하다 */
for (const { c, P, S, L, Y } of paths) {
  const R = 110;
  const near = new Map();
  P.forEach((p, i) => {
    const key = `${Math.floor(p[0] / 32)},${Math.floor(p[1] / 32)}`;
    if (!near.has(key)) near.set(key, []);
    near.get(key).push(i);
  });
  const touched = new Set();
  for (const p of P) for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) touched.add(`${Math.floor(p[0] / 32) + a},${Math.floor(p[1] / 32) + b}`);
  for (const key of touched) {
    const [kx, kz] = key.split(',').map(Number);
    const cand = [];
    for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) cand.push(...(near.get(`${kx + a},${kz + b}`) ?? []));
    if (!cand.length) continue;
    for (let z = kz * 32; z < kz * 32 + 32; z += dx) for (let x = kx * 32; x < kx * 32 + 32; x += dx) {
      const gx = Math.round((x + HALF) / dx);
      const gz = Math.round((z + HALF) / dx);
      if (gx < 1 || gz < 1 || gx >= n - 1 || gz >= n - 1) continue;
      let bd = 1e9;
      let bi = 0;
      for (const i of cand) {
        const d = (P[i][0] - x) ** 2 + (P[i][1] - z) ** 2;
        if (d < bd) {
          bd = d;
          bi = i;
        }
      }
      const d0 = Math.sqrt(bd);
      if (d0 > R) continue;
      const i = gz * n + gx;
      const f = S[bi] / L;
      const ends = smooth(0, 0.03, f) * smooth(1, 0.94, f);
      const big = fbm(A, x / 58, z / 58, 3) * 0.5 + 0.5;
      const w = Math.max(3.5, P[bi][2] * lerp(0.62, 1.5, smooth(0.25, 0.75, big)));
      const d = Math.max(0, d0 + fbm(B, x / 19, z / 19, 3) * Math.min(6, w * 0.4));
      // 단의 끝선을 흔든다
      const bj = clamp(bi + Math.round(fbm(C, x / 34, z / 34, 2) * 6 + fbm(D, x / 9, z / 9, 2) * 1.6), 0, Y.length - 1);
      lane[i] = Math.max(lane[i], smooth(w * 1.5, w * 0.7, d));
      const floor = Y[bj] + (d / w) ** 2 * 2.2 + fbm(C, x / 17, z / 17, 3) * 1.1 + fbm(D, x / 46, z / 46, 2) * 1.8;
      const steepWall = 0.62 + 0.85 * (fbm(B, x / 40, z / 40, 3) * 0.5 + 0.5);
      if (c.cut) {
        // 벽은 아래가 서 있고 위로 갈수록 눕는다
        const o = Math.max(0, d - w);
        const wall = floor + o * lerp(2.9, 1.35, smooth(0, 40, o)) * steepWall;
        const fill = floor - Math.max(0, d - w * 1.15) * 1.35;
        let v = Math.min(h[i], lerp(h[i], wall, ends));
        v = Math.max(v, lerp(v, fill, ends * smooth(w * 2.6, w * 1.3, d)));
        if (d < w) v = lerp(v, floor, ends * smooth(w, w * 0.6, d));
        h[i] = v;
      } else {
        const wide = w * (f < 0.27 ? 1 : 1.25);
        const o = Math.max(0, d - wide);
        const wall = floor + o * 2.1 * steepWall;
        const k = smooth(0.24, 0.31, f);
        // 능선 위에서는 등을 고르기만 하고, 내려서면서 골을 판다
        let v = lerp(h[i], Math.min(h[i], wall), k);
        v = Math.max(v, lerp(v, floor - Math.max(0, d - wide) * lerp(1.7, 1.35, k), smooth(wide * 3, wide * 1.2, d)));
        if (d < wide) v = lerp(v, floor, smooth(wide, wide * 0.6, d) * 0.92);
        h[i] = v;
      }
    }
  }
}
log('절벽길');

// 절벽 곁에 떨어져 선 바위기둥. 옆면은 곧추서고 머리는 뭉툭하다
for (const [px, pz, r, ph] of PILLARS) {
  const base = at(px, pz);
  const top = base + ph;
  const R = r * 2.8;
  const rot = fbm(A, px / 7, pz / 7, 1) * 3;
  const cr = Math.cos(rot);
  const sr = Math.sin(rot);
  for (let z = pz - R; z <= pz + R; z += dx) for (let x = px - R; x <= px + R; x += dx) {
    const gx = Math.round((x + HALF) / dx);
    const gz = Math.round((z + HALF) / dx);
    const wx = -HALF + gx * dx - px;
    const wz = -HALF + gz * dx - pz;
    const u = (wx * cr + wz * sr) * 0.72;
    const v = (-wx * sr + wz * cr) * 1.35;
    const d = Math.hypot(u, v) / r + fbm(B, (wx + px) / 7, (wz + pz) / 7, 2) * 0.35;
    const i = gz * n + gx;
    const head = top - 5 * fbm(C, (wx + px) / 6, (wz + pz) / 6, 2) - ph * 0.12 * d - (u / r) * ph * 0.14;
    const k = smooth(1.12, 0.74, d);
    if (k > 0) h[i] = Math.max(h[i], lerp(h[i] + ph * 0.1 * k, head, k));
  }
}

// 지층: 가파른 바위에 턱을 새긴다. 턱마다 눈이 얹히고, 뛰어내릴 발판이 된다
{
  const src = Float32Array.from(h);
  const flat = blur(src, n, 3, 1);
  for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) {
    const i = y * n + x;
    const wx = -HALF + x * dx;
    const wz = -HALF + y * dx;
    const e = smooth(2020, 1850, edge(wx, wz));
    const s = Math.hypot(flat[i + 1] - flat[i - 1], flat[i + n] - flat[i - n]) / (2 * dx);
    const amt = smooth(0.95, 1.5, s) * e * lerp(0.35, 1, smooth(0.35, 0.62, fbm(B, wx / 190, wz / 190, 3) * 0.5 + 0.5));
    if (amt * (1 - lane[i]) <= 0.01) continue;
    const q = lerp(11, 26, smooth(0.9, 2.4, s)) * (0.85 + 0.3 * (fbm(C, wx / 400, wz / 400, 2) * 0.5 + 0.5));
    const H = src[i] + wx * 0.1 + wz * 0.05 + fbm(D, wx / 95, wz / 95, 3) * 15;
    const f = H / q - Math.floor(H / q);
    const g = lerp(f, smooth(0.42, 0.78, f), 0.86);
    h[i] += (g - f) * q * amt * (1 - lane[i]);
  }
}
// 새로 깎은 벽에도 빗물이 흐른 자국을 낸다
dropletErode(h, n, { drops: quick ? 90000 : 500000, seed: 33, scale: 1.7, life: 40, erode: 0.2, cap: 3.5, radius: 2 });
log('지층');

// 절벽 가장자리는 조금 다듬고, 호수는 평평하게
thermal(h, n, dx, 4.6, 2);
for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
  const wx = -HALF + x * dx;
  const wz = -HALF + y * dx;
  const a = Math.atan2(wz - LAKE.z, wx - LAKE.x);
  const d = Math.hypot(wx - LAKE.x, wz - LAKE.z) / (LAKE.r * (1 + 0.24 * fbm(A, Math.cos(a) * 1.2, Math.sin(a) * 1.2, 3)));
  if (d > 1.9) continue;
  const i = y * n + x;
  h[i] = lerp(h[i], LAKE.y, smooth(1.02, 0.98, d));
  if (d > 1) h[i] = Math.max(LAKE.y, lerp(LAKE.y + (d - 1) * LAKE.r * 0.16, h[i], smooth(1, 1.7, d)));
}

// 바깥 산맥과 맞물리는 테두리는 바깥 격자의 직선 위에 정확히 놓는다
for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
  const wx = -HALF + x * dx;
  const wz = -HALF + y * dx;
  const e = edge(wx, wz);
  if (e < 1840) continue;
  const i = y * n + x;
  h[i] = lerp(h[i], outerAt(wx, wz), smooth(1850, 2030, e));
}
log('다듬기');

// ───────── 저장 ─────────

/** 이웃 넷으로 미리 짐작하고 빗나간 만큼만 적는다. 아래 바이트와 위 바이트를 따로 모은다 */
function pack(src, m, lo, step) {
  const q = new Int32Array(m * m);
  for (let i = 0; i < q.length; i++) q[i] = Math.max(0, Math.round((src[i] - lo) / step));
  const a = Buffer.alloc(m * m);
  const b = Buffer.alloc(m * m);
  for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) {
    const i = y * m + x;
    const L = x ? q[i - 1] : y ? q[i - m] : 0;
    const U = y ? q[i - m] : L;
    const UL = x && y ? q[i - m - 1] : U;
    const LL = x > 1 ? q[i - 2] : L;
    const UU = y > 1 ? q[i - 2 * m] : U;
    const p = x > 1 && y > 1 ? Math.round((L + U - UL) * 0.6 + (2 * L - LL) * 0.2 + (2 * U - UU) * 0.2) : L + U - UL;
    const r = q[i] - p;
    const z = r >= 0 ? r * 2 : -r * 2 - 1;
    a[i] = z & 255;
    b[i] = z >> 8;
  }
  return Buffer.concat([a, b]);
}
const step = 0.05;
const oStep = 0.4;
const inner16 = deflateRawSync(pack(h, n, 0, step), { level: 9, memLevel: 9 });
const outer16 = deflateRawSync(pack(outer, ON, 0, oStep), { level: 9, memLevel: 9 });
log(`압축: 안쪽 ${(inner16.length / 1e6).toFixed(2)}MB, 바깥 ${(outer16.length / 1e6).toFixed(2)}MB`);

const meta = {
  n, dx, step, on: ON, odx: ODX, ostep: oStep, lake: LAKE, village: { ...VILLAGE, y: +rise(VILLAGE.y).toFixed(1) }, terraces: design.TERRACES.map((t) => ({ ...t, y: +rise(t.y).toFixed(1) })), road: design.ROAD.map(([x, z, y]) => [x, z, +rise(y).toFixed(1)]),
  courses: paths.map(({ c, P, S, L, Y }) => {
    const every = 6;
    const pts = [];
    for (let i = 0; i < P.length; i += every) pts.push([+P[i][0].toFixed(1), +P[i][1].toFixed(1), +P[i][2].toFixed(1)]);
    pts.push([+P[P.length - 1][0].toFixed(1), +P[P.length - 1][1].toFixed(1), +P[P.length - 1][2].toFixed(1)]);
    return { id: c.id, name: c.name, len: Math.round(L), top: Math.round(Y[0]), end: Math.round(Y[Y.length - 1]), pts };
  }),
};
writeFileSync(new URL('../src/assets/land.js', import.meta.url), `// tools/bake.mjs 가 만든 파일. 직접 고치지 않는다\nexport const META = ${JSON.stringify(meta)};\nexport const INNER = '${inner16.toString('base64')}';\nexport const OUTER = '${outer16.toString('base64')}';\n`);
log('저장');

// ───────── 미리보기 ─────────

const gridLine = (P) => P.map((p) => [(p[0] + HALF) / dx, (p[1] + HALF) / dx]);
hillshade(out('map.png'), h, n, dx, 1000, { cloud: 600, lines: paths.map(({ P }, i) => ({ pts: gridLine(P), c: [[255, 60, 40], [255, 170, 30], [200, 60, 255]][i] })), marks: [{ x: (VILLAGE.x + HALF) / dx, y: (VILLAGE.z + HALF) / dx, c: [255, 220, 0] }] });
hillshade(out('map_top.png'), h, n, dx, 1000, { x0: (-160 + HALF) / dx, y0: (-460 + HALF) / dx, w: 400, lines: [{ pts: gridLine(paths[0].P) }] });
hillshade(out('outer.png'), outer, ON, ODX, 900, { cloud: 600 });
const world = (x, z) => (edge(x, z) < 2046 ? at(x, z) : outerAt(x, z));
const views = {
  village: { x: 330, z: 300, y: 1270, yaw: -0.24, pitch: -0.12 },
  yard: { x: 60, z: -120, y: 1210, yaw: 1.9, pitch: -0.05 },
  couloir: { x: 128, z: 80, y: at(128, 80) + 6, yaw: Math.PI + 0.1, pitch: -0.62 },
  up: { x: 118, z: 366, y: at(118, 366) + 3, yaw: 0, pitch: 0.42 },
  lip: { x: 190, z: -92, y: at(190, -92) + 3, yaw: Math.PI + 0.12, pitch: -0.5 },
  south: { x: 60, z: 2300, y: 900, yaw: 0.02, pitch: -0.05 },
  west: { x: -2600, z: 1200, y: 1300, yaw: 1.05, pitch: -0.1 },
};
for (const [k, v] of Object.entries(views)) perspective(out(`view_${k}.png`), world, v, 860, 500, { cloud: k === 'south' ? 480 : 600, fov: k === 'lip' ? 95 : 80 });
log('미리보기');
for (const { c, S, L, Y } of paths) {
  const top = Y[0];
  const end = Y[Y.length - 1];
  console.log(`${c.name}: 길이 ${Math.round(L)}m, ${Math.round(top)}m → ${Math.round(end)}m, 평균 ${((Math.atan((top - end) / L) * 180) / Math.PI).toFixed(0)}도`);
  let row = '';
  for (let i = 0; i < Y.length; i += Math.floor(Y.length / 20)) row += `${Math.round(Y[i])} `;
  console.log('   ', row);
  // 실제로 파인 바닥을 따라가며 거꾸로 솟은 곳이 있는지 본다
  let low = 1e9;
  const bad = [];
  for (let i = 0; i < Y.length; i++) {
    const q = paths.find((v) => v.c === c).P[i];
    const v = at(q[0], q[1]);
    if (v > low + 5) bad.push(`${Math.round((i / Y.length) * 100)}%:+${(v - low).toFixed(0)}`);
    low = Math.min(low, v);
  }
  if (bad.length) console.log('    솟은 곳', bad.filter((_, i) => i % Math.ceil(bad.length / 12) === 0).join(' '));
}
let lo = 1e9;
let hi = -1e9;
for (const v of h) {
  if (v < lo) lo = v;
  if (v > hi) hi = v;
}
console.log('높이', lo.toFixed(1), hi.toFixed(1), '바깥', Math.min(...outer.subarray(0, 100000)).toFixed(0));
