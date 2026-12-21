// 팔도 고도 격자(korea_dem.bin)와 지도·도로·물길 자료(korea_world.json)를 굽는다.
// 실행: node tools/build_korea.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as G from './korea_geo.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'public/data/regions');

// ───────────────────────── 투영 ─────────────────────────
const KX = (111320 * G.SCALE.cosLat) / G.SCALE.h;
const KZ = 110950 / G.SCALE.h;
const toKm = (m) => (m * G.SCALE.h) / 1000; // 월드 m → 실제 km
const kmToWorld = (km) => (km * 1000) / G.SCALE.h;

function warp(x0, z0) {
  const r = Math.max(Math.abs(x0), Math.abs(z0));
  if (r < 1e-6) return [G.WARP.push, 0];
  const f = Math.max(0, 1 - r / G.WARP.fade);
  const s = (r + G.WARP.push * f * f) / r;
  return [x0 * s, z0 * s];
}
export function project(lat, lon) {
  const x0 = G.ANCHOR.x + (lon - G.ANCHOR.lon) * KX;
  const z0 = G.ANCHOR.z - (lat - G.ANCHOR.lat) * KZ;
  return warp(x0, z0);
}

// ───────────────────────── 기하 도우미 ─────────────────────────
function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const L = dx * dx + dz * dz;
  let t = L > 0 ? ((px - ax) * dx + (pz - az) * dz) / L : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + dx * t, cz = az + dz * t;
  return { d: Math.hypot(px - cx, pz - cz), t };
}
function pointInPoly(px, pz, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i], zi = pts[i + 1], xj = pts[j], zj = pts[j + 1];
    if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
/** 위경도 점열 → 월드 평탄 배열 (투영 왜곡을 따라가도록 잘게 나눔) */
function projLine(latlons, stepDeg = 0.03, closed = false) {
  const out = [];
  const n = latlons.length;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const a = latlons[i], b = latlons[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const k = Math.max(1, Math.ceil(len / stepDeg));
    for (let j = 0; j < k; j++) {
      const t = j / k;
      const [x, z] = project(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
      out.push(x, z);
    }
  }
  if (!closed) {
    const e = latlons[n - 1];
    const [x, z] = project(e[0], e[1]);
    out.push(x, z);
  }
  return out;
}
function polyLength(p) {
  let L = 0;
  for (let i = 2; i < p.length; i += 2) L += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return L;
}
/** 평탄 점열을 일정 간격으로 다시 찍기 */
function resample(p, step) {
  const out = [p[0], p[1]];
  let carry = 0;
  for (let i = 2; i < p.length; i += 2) {
    const ax = p[i - 2], az = p[i - 1], bx = p[i], bz = p[i + 1];
    const L = Math.hypot(bx - ax, bz - az);
    let s = step - carry;
    while (s <= L) {
      out.push(ax + ((bx - ax) * s) / L, az + ((bz - az) * s) / L);
      s += step;
    }
    carry = L - (s - step);
  }
  const lx = p[p.length - 2], lz = p[p.length - 1];
  if (Math.hypot(out[out.length - 2] - lx, out[out.length - 1] - lz) > step * 0.3) out.push(lx, lz);
  return out;
}
function simplify(p, tol) {
  // Douglas–Peucker
  const n = p.length / 2;
  if (n < 3) return p.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = segDist(p[i * 2], p[i * 2 + 1], p[a * 2], p[a * 2 + 1], p[b * 2], p[b * 2 + 1]).d;
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol && mi > 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2], p[i * 2 + 1]);
  return out;
}

// 값 잡음 (결정적)
function hash2(x, z, s) {
  let h = (x * 374761393 + z * 668265263 + s * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}
function vnoise(x, z, s) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const tx = x - xi, tz = z - zi;
  const u = tx * tx * (3 - 2 * tx), v = tz * tz * (3 - 2 * tz);
  const a = hash2(xi, zi, s), b = hash2(xi + 1, zi, s), c = hash2(xi, zi + 1, s), d = hash2(xi + 1, zi + 1, s);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
function fbm(x, z, s, oct = 5) {
  let a = 0.5, f = 1, sum = 0, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += a * vnoise(x * f, z * f, s + i * 17);
    norm += a;
    a *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ───────────────────────── 해안 ─────────────────────────
const coast = [];
coast.push({ name: '본토', pts: projLine(G.MAINLAND, 0.02, true) });
for (const isl of G.ISLANDS) coast.push({ name: isl.name, pts: projLine(isl.pts, 0.01, true) });
const coastEdges = []; // [ax,az,bx,bz]
for (const c of coast) {
  const p = c.pts;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    coastEdges.push([p[i], p[i + 1], p[j], p[j + 1]]);
  }
}
// 가장자리 격자 색인 (거리 계산 가속)
const EB = 2000;
const edgeBins = new Map();
for (const e of coastEdges) {
  const x0 = Math.floor(Math.min(e[0], e[2]) / EB), x1 = Math.floor(Math.max(e[0], e[2]) / EB);
  const z0 = Math.floor(Math.min(e[1], e[3]) / EB), z1 = Math.floor(Math.max(e[1], e[3]) / EB);
  for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
    const k = i + ',' + j;
    if (!edgeBins.has(k)) edgeBins.set(k, []);
    edgeBins.get(k).push(e);
  }
}
function coastDist(x, z) {
  const bi = Math.floor(x / EB), bj = Math.floor(z / EB);
  let best = Infinity;
  for (let r = 0; r < 12; r++) {
    for (let i = bi - r; i <= bi + r; i++) for (let j = bj - r; j <= bj + r; j++) {
      if (Math.max(Math.abs(i - bi), Math.abs(j - bj)) !== r) continue;
      const list = edgeBins.get(i + ',' + j);
      if (!list) continue;
      for (const e of list) {
        const d = segDist(x, z, e[0], e[1], e[2], e[3]).d;
        if (d < best) best = d;
      }
    }
    if (best < (r - 0.5) * EB) break;
  }
  return best;
}
function isLand(x, z) {
  for (const c of coast) if (pointInPoly(x, z, c.pts)) return true;
  return false;
}

// ───────────────────────── 산 ─────────────────────────
const ranges = G.RANGES.map((r) => {
  const pts = [];
  for (const [la, lo, h] of r.pts) {
    const [x, z] = project(la, lo);
    pts.push({ x, z, h });
  }
  return { ...r, wpts: pts };
});
const peaks = G.PEAKS.map((p) => {
  const [x, z] = project(p.lat, p.lon);
  return { ...p, x, z };
});
const plateaus = G.PLATEAUS.map((p) => ({ ...p, poly: projLine(p.pts, 0.05, true) }));

// ───────────────────────── 물길 (원형) ─────────────────────────
function borderPart(which) {
  const idx = G.BORDER.findIndex((p) => p[0] === 42.0 && p[1] === 128.06);
  if (which === 'W') return G.BORDER.slice(0, idx + 1).reverse(); // 백두산 → 압록 하구
  return G.BORDER.slice(idx); // 백두산 → 두만 하구
}
const riversRaw = G.RIVERS.map((r) => {
  let pts;
  if (r.pts === 'BORDER_W') pts = projLine(borderPart('W'), 0.02);
  else if (r.pts === 'BORDER_E') pts = projLine(borderPart('E'), 0.02);
  else {
    pts = [];
    const geo = r.pts;
    let seg = [];
    const flush = () => {
      if (seg.length >= 2) pts.push(...projLine(seg, 0.02));
      else if (seg.length === 1) pts.push(...project(seg[0][0], seg[0][1]));
      seg = [];
    };
    for (const p of geo) {
      if (p === '@HANYANG') {
        flush();
        for (const [x, z] of G.HANYANG_RIVER) pts.push(x, z);
      } else seg.push(p);
    }
    flush();
  }
  return { ...r, pts };
});

// ───────────────────────── 고도 격자 ─────────────────────────
const DEM = { minX: -19000, minZ: -46000, cell: 125, cols: 0, rows: 0 };
DEM.cols = Math.ceil((24500 - DEM.minX) / DEM.cell) + 1;
DEM.rows = Math.ceil((34500 - DEM.minZ) / DEM.cell) + 1;

function rangeHeight(x, z) {
  let m = 0, s = 0;
  for (const r of ranges) {
    let best = null;
    for (let i = 0; i < r.wpts.length - 1; i++) {
      const a = r.wpts[i], b = r.wpts[i + 1];
      const q = segDist(x, z, a.x, a.z, b.x, b.z);
      if (!best || q.d < best.d) best = { ...q, a, b };
    }
    const { a, b, t, d } = best;
    const dx = b.x - a.x, dz = b.z - a.z;
    const side = (x - a.x) * dz - (z - a.z) * dx; // >0 = 진행 방향 왼쪽(북쪽 기준 서쪽 계열)
    const east = side < 0;
    const w = kmToWorld(east ? r.wE : r.wW);
    let H = a.h + (b.h - a.h) * t;
    H *= 0.82 + 0.36 * fbm((a.x + dx * t) / 6000, (a.z + dz * t) / 6000, 91);
    const c = H * Math.exp(-((d / w) ** 2) * 1.3);
    if (c > m) m = c;
    s += c;
  }
  return m + 0.12 * (s - m);
}
function peakHeight(x, z) {
  let m = 0;
  for (const p of peaks) {
    const r = kmToWorld(p.r);
    const d = Math.hypot(x - p.x, z - p.z);
    if (d > r * 3) continue;
    const c = p.h * Math.exp(-((d / r) ** 2));
    if (c > m) m = c;
  }
  return m;
}
function plateauHeight(x, z) {
  let m = 0;
  for (const p of plateaus) {
    if (!pointInPoly(x, z, p.poly)) continue;
    let dIn = Infinity;
    const q = p.poly;
    for (let i = 0; i < q.length; i += 2) {
      const j = (i + 2) % q.length;
      dIn = Math.min(dIn, segDist(x, z, q[i], q[i + 1], q[j], q[j + 1]).d);
    }
    m = Math.max(m, p.h * smooth(0, kmToWorld(p.edgeKm), dIn));
  }
  return m;
}
function riverDist(x, z, r) {
  let best = Infinity;
  const p = r.pts;
  for (let i = 0; i < p.length - 2; i += 2) {
    if (Math.abs(p[i] - x) > 6000 && Math.abs(p[i + 2] - x) > 6000) continue;
    const d = segDist(x, z, p[i], p[i + 1], p[i + 2], p[i + 3]).d;
    if (d < best) best = d;
  }
  return best;
}

console.time('dem');
const dem = new Int16Array(DEM.cols * DEM.rows);
const landMask = new Uint8Array(DEM.cols * DEM.rows);
for (let j = 0; j < DEM.rows; j++) {
  for (let i = 0; i < DEM.cols; i++) {
    const x = DEM.minX + i * DEM.cell, z = DEM.minZ + j * DEM.cell;
    const land = isLand(x, z);
    const cd = coastDist(x, z);
    const ld = land ? cd : -cd; // 월드 m
    let h;
    if (ld > 0) {
      const km = toKm(ld);
      let e = 30 + 110 * (1 - Math.exp(-km / 22));
      e = Math.max(e, rangeHeight(x, z), peakHeight(x, z), plateauHeight(x, z));
      // 산악 거칠기
      const n1 = fbm(x / 2600, z / 2600, 7);
      const n2 = fbm(x / 700, z / 700, 13, 4);
      const ridged = 1 - Math.abs(2 * fbm(x / 1500, z / 1500, 29, 4) - 1);
      e += (n1 - 0.5) * (60 + 0.45 * e) + (n2 - 0.5) * (25 + 0.25 * e) + ridged * 0.22 * e;
      // 물길 골짜기
      for (const r of riversRaw) {
        const d = riverDist(x, z, r);
        const wv = kmToWorld(2.5 + r.width / 25);
        if (d < wv * 2.2) e *= 0.22 + 0.78 * smooth(0, wv * 2.2, d);
      }
      // 바닷가 평야
      e *= 0.15 + 0.85 * smooth(0, 9, km);
      h = Math.max(0.25, e / G.SCALE.v);
      h = 0.2 + (h - 0.2) * smooth(0, 160, ld);
    } else {
      const off = -ld;
      h = G.SEA_Y - 0.6 - Math.min(22, off * 0.004 + 1.2) + (fbm(x / 3000, z / 3000, 5) - 0.5) * 2;
      if (off < 70) h = 0.2 + (h - 0.2) * smooth(0, 70, off);
    }
    dem[j * DEM.cols + i] = Math.round(h * 10);
    landMask[j * DEM.cols + i] = ld > 0 ? 1 : 0;
  }
  if (j % 80 === 0) process.stdout.write(`  dem row ${j}/${DEM.rows}\r`);
}
console.timeEnd('dem');

function demAt(x, z) {
  const fx = Math.max(0, Math.min(DEM.cols - 1.001, (x - DEM.minX) / DEM.cell));
  const fz = Math.max(0, Math.min(DEM.rows - 1.001, (z - DEM.minZ) / DEM.cell));
  const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
  const g = (a, b) => dem[b * DEM.cols + a] / 10;
  return (g(i, j) * (1 - tx) + g(i + 1, j) * tx) * (1 - tz) + (g(i, j + 1) * (1 - tx) + g(i + 1, j + 1) * tx) * tz;
}
const inHanyang = (x, z, m = 0) => Math.abs(x) < 500 + m && Math.abs(z) < 500 + m;

// ───────────────────────── 물길: 수위 ─────────────────────────
const rivers = [];
const RSTEP = 50;
for (const r of riversRaw) {
  const pts = resample(r.pts, RSTEP);
  const n = pts.length / 2;
  const levels = new Array(n).fill(0);
  const widths = new Array(n).fill(r.width);
  // 하구 수위: 바다 또는 이미 계산된 큰 강
  const mx = pts[(n - 1) * 2], mz = pts[(n - 1) * 2 + 1];
  let mouth = G.SEA_Y;
  for (const o of rivers) {
    const p = o.pts;
    for (let i = 0; i < p.length / 2; i++) {
      if (Math.hypot(p[i * 2] - mx, p[i * 2 + 1] - mz) < o.width) mouth = Math.max(mouth, o.levels[i]);
    }
  }
  levels[n - 1] = mouth;
  for (let i = n - 2; i >= 0; i--) {
    const x = pts[i * 2], z = pts[i * 2 + 1];
    let hs = 0, c = 0;
    for (let k = -3; k <= 3; k++) {
      const q = Math.max(0, Math.min(n - 1, i + k));
      hs += demAt(pts[q * 2], pts[q * 2 + 1]);
      c++;
    }
    const target = hs / c - 1.4;
    const prev = levels[i + 1];
    levels[i] = Math.max(prev, Math.min(target, prev + 0.0035 * RSTEP));
    if (inHanyang(x, z, 2500)) levels[i] = G.SEA_Y;
  }
  const wUp = r.widthUp ?? r.width * 0.55;
  for (let i = 0; i < n; i++) widths[i] = Math.round(wUp + (r.width - wUp) * Math.pow(i / Math.max(1, n - 1), 0.6));
  rivers.push({ id: r.id, name: r.name, hanja: r.hanja, width: r.width, pts: pts.map((v) => Math.round(v)), levels: levels.map((v) => Math.round(v * 100) / 100), widths });
}

// 국경 쪽 판정 (길 보정용)
const borderEarly = projLine(G.BORDER, 0.02);
function qingSideFn(x, z) {
  let bd = Infinity, side = 0;
  for (let i = 0; i < borderEarly.length - 2; i += 2) {
    const ax = borderEarly[i], az = borderEarly[i + 1], bx = borderEarly[i + 2], bz = borderEarly[i + 3];
    const q = segDist(x, z, ax, az, bx, bz);
    if (q.d < bd) { bd = q.d; side = (x - ax) * (bz - az) - (z - az) * (bx - ax); }
  }
  return z < -12000 && side > 0;
}
// ───────────────────────── 길 ─────────────────────────
const roads = [];
const stations = [];
const townsFromRoads = [];
for (const r of G.ROADS) {
  const nodes = [];
  const geo = [];
  const coarse = [];
  for (const p of r.pts) {
    if (typeof p === 'string') {
      const [x, z] = G.HANYANG_EXITS[p];
      coarse.push(x, z);
      nodes.push({ x, z, name: null, flag: 'X' });
      continue;
    }
    const [x, z] = project(p[0], p[1]);
    coarse.push(x, z);
    nodes.push({ x, z, name: p[2] ?? null, flag: p[3] ?? null });
    geo.push(p);
  }
  // 점 사이를 위경도 공간에서 잘게 나눠 투영 왜곡을 따라가게
  const dense = [];
  for (let i = 0; i < r.pts.length - 1; i++) {
    const a = r.pts[i], b = r.pts[i + 1];
    const A = typeof a === 'string' ? null : a, B = typeof b === 'string' ? null : b;
    if (A && B) {
      const seg = projLine([A, B], 0.01);
      if (dense.length) seg.splice(0, 2);
      dense.push(...seg);
    } else {
      const pa = typeof a === 'string' ? G.HANYANG_EXITS[a] : project(a[0], a[1]);
      const pb = typeof b === 'string' ? G.HANYANG_EXITS[b] : project(b[0], b[1]);
      if (!dense.length) dense.push(pa[0], pa[1]);
      // 한양 출구 → 첫 고을: 구역 경계 바깥으로 곧게 나간 뒤 이어지게
      const out = typeof a === 'string' ? [pa[0] + Math.sign(pa[0]) * (Math.abs(pa[0]) >= 500 ? 60 : 0), pa[1] + (Math.abs(pa[1]) >= 500 ? Math.sign(pa[1]) * 60 : 0)] : null;
      if (out) dense.push(out[0], out[1]);
      dense.push(pb[0], pb[1]);
    }
  }
  const path = resample(dense, 40);
  // 국경 강(압록·두만) 건너편이나 강물 위로 넘어간 점은 우리 쪽 기슭으로 당긴다
  {
    const brs = riversRaw.filter((q) => q.id === 'amnok' || q.id === 'duman');
    for (let k = 0; k < path.length; k += 2) {
      const x = path[k], z = path[k + 1];
      let best = null;
      for (const rv of brs) {
        const q = rv.pts;
        for (let i = 0; i < q.length - 2; i += 2) {
          const h = segDist(x, z, q[i], q[i + 1], q[i + 2], q[i + 3]);
          if (!best || h.d < best.d) best = { d: h.d, t: h.t, i, q, rv };
        }
      }
      if (!best) continue;
      const need = best.rv.width / 2 + 70;
      if (best.d > need && !(qingSideFn(x, z) && best.d < 3000)) continue;
      const { q, i, t } = best;
      const ax = q[i], az = q[i + 1], bx = q[i + 2], bz = q[i + 3];
      const cx = ax + (bx - ax) * t, cz = az + (bz - az) * t;
      const L = Math.hypot(bx - ax, bz - az) || 1;
      let nx = -(bz - az) / L, nz = (bx - ax) / L;
      if (qingSideFn(cx + nx * 50, cz + nz * 50)) { nx = -nx; nz = -nz; }
      path[k] = cx + nx * need;
      path[k + 1] = cz + nz * need;
    }
  }
  // 노면 높이: 지형을 넓게 고른 값
  const n = path.length / 2;
  const raw = [];
  for (let i = 0; i < n; i++) raw.push(Math.max(0.3, demAt(path[i * 2], path[i * 2 + 1])));
  const hs = [];
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0;
    for (let k = -5; k <= 5; k++) {
      const q = Math.max(0, Math.min(n - 1, i + k));
      s += raw[q];
      c++;
    }
    hs.push(Math.round((s / c) * 10) / 10);
  }
  // 노드의 path 색인
  for (const nd of nodes) {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(path[i * 2] - nd.x, path[i * 2 + 1] - nd.z);
      if (d < bd) { bd = d; bi = i; }
    }
    nd.i = bi;
    if (nd.name && nd.flag === 'S') stations.push({ id: `${r.id}_${stations.length}`, name: nd.name, x: Math.round(nd.x), z: Math.round(nd.z), road: r.name, roadId: r.id, pathIndex: bi });
    if (nd.name) townsFromRoads.push({ name: nd.name, x: Math.round(nd.x), z: Math.round(nd.z), rank: 3 });
  }
  roads.push({
    id: r.id, name: r.name, hanja: r.hanja,
    pts: simplify(path, 30).map((v) => Math.round(v)),
    path: path.map((v) => Math.round(v * 10) / 10),
    heights: hs,
    nodes: nodes.map((nd) => ({ name: nd.name, flag: nd.flag, i: nd.i })),
  });
}

// ───────────────────────── 나루: 길과 물길이 만나는 곳 ─────────────────────────
function segInter(ax, az, bx, bz, cx, cz, dx, dz) {
  const r1x = bx - ax, r1z = bz - az, r2x = dx - cx, r2z = dz - cz;
  const den = r1x * r2z - r1z * r2x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((cx - ax) * r2z - (cz - az) * r2x) / den;
  const u = ((cx - ax) * r1z - (cz - az) * r1x) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { t, u, x: ax + r1x * t, z: az + r1z * t };
}
const ferries = [];
for (const road of roads) {
  const p = road.path;
  for (const rv of rivers) {
    const q = rv.pts;
    for (let i = 0; i < p.length - 2; i += 2) {
      for (let j = 0; j < q.length - 2; j += 2) {
        const hit = segInter(p[i], p[i + 1], p[i + 2], p[i + 3], q[j], q[j + 1], q[j + 2], q[j + 3]);
        if (!hit) continue;
        if (inHanyang(hit.x, hit.z, 200)) continue;
        const w = rv.widths[j / 2] ?? rv.width;
        // 강을 가로지르는 방향 = 강의 수직
        const rdx = q[j + 2] - q[j], rdz = q[j + 3] - q[j + 1];
        const L = Math.hypot(rdx, rdz) || 1;
        const nx = -rdz / L, nz = rdx / L;
        const off = w / 2 + 18;
        const a = { x: Math.round(hit.x + nx * off), z: Math.round(hit.z + nz * off) };
        const b = { x: Math.round(hit.x - nx * off), z: Math.round(hit.z - nz * off) };
        if (ferries.some((f) => Math.hypot(f.cx - hit.x, f.cz - hit.z) < 300)) continue;
        ferries.push({ id: `${road.id}_${rv.id}_${ferries.length}`, name: `${rv.name} 나루`, hanja: '渡', a, b, fare: 3, cx: Math.round(hit.x), cz: Math.round(hit.z), road: road.id, river: rv.id });
      }
    }
  }
}
for (const f of G.SEA_FERRIES) {
  const pt = (e) => (e.local ? { x: e.local[0], z: e.local[1] } : (() => { const [x, z] = project(e.geo[0], e.geo[1]); return { x: Math.round(x), z: Math.round(z) }; })());
  const a = pt(f.a), b = pt(f.b);
  ferries.push({ id: f.id, name: f.name, hanja: f.hanja, a, b, fare: f.fare, sea: !!f.sea, cx: Math.round((a.x + b.x) / 2), cz: Math.round((a.z + b.z) / 2) });
}

// ───────────────────────── 도 ─────────────────────────
const provinces = G.PROVINCES.map((p) => {
  const [lx, lz] = project(p.label[0], p.label[1]);
  return { id: p.id, name: p.name, hanja: p.hanja, color: p.color, labelX: Math.round(lx), labelZ: Math.round(lz), seeds: p.seeds.map(([a, b]) => project(a, b)) };
});
const QING = { id: 'qing', name: '청나라 땅', hanja: '淸國', color: '#8a8a8a' };
const borderW = projLine(G.BORDER, 0.02);
function qingSide(x, z) {
  let bd = Infinity, side = 0;
  for (let i = 0; i < borderW.length - 2; i += 2) {
    const ax = borderW[i], az = borderW[i + 1], bx = borderW[i + 2], bz = borderW[i + 3];
    const q = segDist(x, z, ax, az, bx, bz);
    if (q.d < bd) {
      bd = q.d;
      const dx = bx - ax, dz = bz - az;
      side = (x - ax) * dz - (z - az) * dx;
    }
  }
  return side > 0;
}
const PG = { cell: 500, minX: DEM.minX, minZ: DEM.minZ, cols: 0, rows: 0 };
PG.cols = Math.ceil((24500 - PG.minX) / PG.cell);
PG.rows = Math.ceil((34500 - PG.minZ) / PG.cell);
const pids = new Array(PG.cols * PG.rows).fill(0);
const allProv = [...provinces, { ...QING, seeds: [] }];
const qingIndex = allProv.length - 1;
for (let j = 0; j < PG.rows; j++) {
  for (let i = 0; i < PG.cols; i++) {
    const x = PG.minX + (i + 0.5) * PG.cell, z = PG.minZ + (j + 0.5) * PG.cell;
    if (z < -12000 && qingSide(x, z)) {
      pids[j * PG.cols + i] = qingIndex;
      continue;
    }
    let best = 0, bd = Infinity;
    provinces.forEach((p, k) => {
      for (const [sx, sz] of p.seeds) {
        const d = Math.hypot(sx - x, sz - z);
        if (d < bd) { bd = d; best = k; }
      }
    });
    pids[j * PG.cols + i] = best;
  }
}
// 도 경계 (뭍에서만)
const provinceBorders = [];
const landAt = (x, z) => demAt(x, z) > 0;
for (let j = 0; j < PG.rows; j++) {
  for (let i = 0; i < PG.cols; i++) {
    const a = pids[j * PG.cols + i];
    const x0 = PG.minX + i * PG.cell, z0 = PG.minZ + j * PG.cell;
    if (i + 1 < PG.cols && pids[j * PG.cols + i + 1] !== a && a !== qingIndex && pids[j * PG.cols + i + 1] !== qingIndex) {
      const x = x0 + PG.cell;
      if (landAt(x, z0 + PG.cell / 2)) provinceBorders.push([x, z0, x, z0 + PG.cell]);
    }
    if (j + 1 < PG.rows && pids[(j + 1) * PG.cols + i] !== a && a !== qingIndex && pids[(j + 1) * PG.cols + i] !== qingIndex) {
      const z = z0 + PG.cell;
      if (landAt(x0 + PG.cell / 2, z)) provinceBorders.push([x0, z, x0 + PG.cell, z]);
    }
  }
}

// ───────────────────────── 지도 음영 ─────────────────────────
const RF = 4; // 500m
const relief = { cols: Math.floor(DEM.cols / RF), rows: Math.floor(DEM.rows / RF), cell: DEM.cell * RF, minX: DEM.minX, minZ: DEM.minZ, h: [] };
for (let j = 0; j < relief.rows; j++) for (let i = 0; i < relief.cols; i++) relief.h.push(Math.round(dem[j * RF * DEM.cols + i * RF] / 10));

// ───────────────────────── 거점 ─────────────────────────
const hubsSrc = JSON.parse(readFileSync(join(OUT_DIR, 'hubs.json'), 'utf8')).hubs;
const hubs = hubsSrc.map((h) => {
  const [x, z] = project(h.lat, h.lon);
  return { id: h.id, name: h.name, hanja: h.hanja, x: Math.round(x), z: Math.round(z), r: h.r, provinceId: h.provinceId, desc: h.desc };
});
const towns = [];
for (const [name, hanja, la, lo, rank] of G.TOWNS) {
  const [x, z] = project(la, lo);
  towns.push({ name, hanja, x: Math.round(x), z: Math.round(z), rank });
}
for (const t of townsFromRoads) if (!towns.some((o) => o.name === t.name || Math.hypot(o.x - t.x, o.z - t.z) < 250)) towns.push(t);

// ───────────────────────── 쓰기 ─────────────────────────
const bounds = { minX: -17500, maxX: 24000, minZ: -45500, maxZ: 33500 };
const world = {
  version: 1,
  generated: 'tools/build_korea.mjs',
  projection: { anchor: G.ANCHOR, kx: KX, kz: KZ, warp: G.WARP, scaleH: G.SCALE.h, scaleV: G.SCALE.v },
  seaY: G.SEA_Y,
  bounds,
  hanyangRect: G.HANYANG_RECT,
  dem: { file: 'korea_dem.bin', cols: DEM.cols, rows: DEM.rows, cell: DEM.cell, minX: DEM.minX, minZ: DEM.minZ, unit: 0.1 },
  coast: coast.map((c) => ({ name: c.name, pts: simplify(c.pts, 25).map((v) => Math.round(v)) })),
  relief,
  rivers,
  ranges: ranges.map((r) => ({ name: r.name, hanja: r.hanja, pts: r.wpts.flatMap((p) => [Math.round(p.x), Math.round(p.z)]) })),
  peaks: peaks.map((p) => ({ name: p.name, hanja: p.hanja, x: Math.round(p.x), z: Math.round(p.z), h: p.h })),
  roads,
  provinces: provinces.map(({ seeds, ...p }) => p),
  provinceGrid: { cols: PG.cols, rows: PG.rows, cell: PG.cell, minX: PG.minX, minZ: PG.minZ, ids: allProv.map((p) => p.id), cells: pids },
  provinceBorders,
  border: borderW.map((v) => Math.round(v)),
  hubs,
  towns,
  stations,
  ferries,
};
writeFileSync(join(OUT_DIR, 'korea_world.json'), JSON.stringify(world));
writeFileSync(join(OUT_DIR, 'korea_dem.bin'), Buffer.from(dem.buffer));
console.log(`DEM ${DEM.cols}x${DEM.rows} (${(dem.byteLength / 1024).toFixed(0)} KB), rivers ${rivers.length}, roads ${roads.length}, stations ${stations.length}, ferries ${ferries.length}, borders ${provinceBorders.length}`);
for (const h of hubs) console.log(`  hub ${h.id} (${h.x}, ${h.z}) h=${demAt(h.x, h.z).toFixed(1)}`);
