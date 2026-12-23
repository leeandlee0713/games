import * as THREE from 'three';
import type { AssetManifestEntry } from '../../../core/types';
import type { AssetParams } from '../IAssetProvider';
import { T } from './MeshBuilder';
import { pal } from './Materials';
import { Ctx, TriSink, blend, hashStr, mul, num, shade } from './BuildingFactory';

/*
 * 담장·성벽 구간 생성기.
 * 구간은 로컬 X 축을 따라 −L/2 ~ +L/2. 양 끝에 튀어나오는 마감이 없어 끝과 끝을 이어 붙이면 이음매 없이 이어집니다.
 * 바깥(성벽의 여장 쪽, 석축의 보이는 면) = +Z.
 */

const DEFAULTS: Record<string, [number, number]> = {
  stone: [2.0, 0.6],
  mud: [1.9, 0.5],
  sari: [1.3, 0.12],
  gwana: [2.6, 0.6],
  fortress: [6.5, 5],
  embankment: [3.0, 1.2],
  basalt: [1.3, 0.6],
};

/** 담장 위 기와 지붕(맞배 모양 이엉) — 골 따라 들쭉날쭉한 기왓골 */
function coping(ctx: Ctx, M: THREE.Matrix4, L: number, yb: number, hw: number, rise: number): void {
  const ts = new TriSink();
  const a = pal('giwa', '#3e4248');
  const b = pal('giwaDark', '#2b2e33');
  if (ctx.far) {
    // 골 없이 두 면 + 처마 두께
    const c = blend(a, b), yr = yb + rise + 0.09;
    for (const sz of [1, -1]) {
      ts.quad(c, [-L / 2, yb + 0.02, sz * hw], [L / 2, yb + 0.02, sz * hw], [L / 2, yr, 0], [-L / 2, yr, 0], [0, 1, 0]);
      ts.quad(shade(b, 0.9), [-L / 2, yb + 0.02, sz * hw], [L / 2, yb + 0.02, sz * hw], [L / 2, yb - 0.08, sz * hw], [-L / 2, yb - 0.08, sz * hw], [0, 0, sz]);
    }
    ts.flush(ctx.std, M, 0.03);
    return;
  }
  const n = Math.max(2, 2 * Math.round(L / 1.1));
  const ya = yb + rise;
  const tk = 0.08;
  for (const sz of [1, -1]) {
    for (let i = 0; i < n; i++) {
      const x0 = -L / 2 + (L * i) / n;
      const x1 = -L / 2 + (L * (i + 1)) / n;
      const e0 = yb + (i % 2 ? 0.04 : 0);
      const e1 = yb + ((i + 1) % 2 ? 0.04 : 0);
      ts.quad(i % 2 ? b : a, [x0, e0, sz * hw], [x1, e1, sz * hw], [x1, ya, 0], [x0, ya, 0], [0, 1, 0]);
    }
    ts.quad(shade(b, 0.9), [-L / 2, yb, sz * hw], [L / 2, yb, sz * hw], [L / 2, yb - tk, sz * hw], [-L / 2, yb - tk, sz * hw], [0, 0, sz]);
  }
  ts.quad(shade(b, 0.6), [-L / 2, yb - tk, -hw], [L / 2, yb - tk, -hw], [L / 2, yb - tk, hw], [-L / 2, yb - tk, hw], [0, -1, 0]);
  for (const sx of [1, -1]) {
    const x = (sx * L) / 2;
    ts.tri(shade(b, 0.85), [x, yb, -hw], [x, yb, hw], [x, ya, 0], [sx, 0, 0]);
    ts.quad(shade(b, 0.85), [x, yb - tk, -hw], [x, yb - tk, hw], [x, yb, hw], [x, yb, -hw], [sx, 0, 0]);
  }
  ts.flush(ctx.std, M, 0.03);
  ctx.std.box(L, 0.14, 0.24, mul(M, T(0, ya + 0.04, 0)), { color: shade(b, 0.9), noise: 0.03 });
}

function wallStone(ctx: Ctx, M: THREE.Matrix4, L: number, h: number, t: number): number {
  const S = ctx.std;
  const rng = ctx.rng;
  const copH = 0.34;
  const hb = h - copH;
  const st = pal('stone', '#9a958b');
  const sd = pal('stoneDark', '#77736b');
  S.boxUp(L, hb + 0.3, t, mul(M, T(0, -0.3, 0)), { color: shade(rng.chance(0.5) ? st : sd, 1.0), noise: 0, surf: 'rubble', shadeBottom: 0.12, sides: true });
  coping(ctx, M, L, hb, t / 2 + 0.15, 0.3);
  ctx.col(M, [0, (hb - 1.2) / 2, 0], [L / 2, (hb + 1.2) / 2, t / 2], null, 'solid');
  ctx.col(M, [0, hb + 0.17, 0], [L / 2, 0.17, t / 2 + 0.15], null, 'ledge');
  return hb + 0.45;
}

function wallMud(ctx: Ctx, M: THREE.Matrix4, L: number, h: number, t: number): number {
  const S = ctx.std;
  const rng = ctx.rng;
  const hb = h - 0.28;
  const mud = shade(pal('mud', '#b89466'), 0.95 + rng.next() * 0.08);
  const st = pal('stone', '#9a958b');
  S.boxUp(L, 0.65, t + 0.06, mul(M, T(0, -0.3, 0)), { color: shade(st, 0.95), noise: 0, surf: 'rubble', sides: true });
  S.boxUp(L, hb - 0.35, t, mul(M, T(0, 0.35, 0)), { color: ctx.far ? blend(mud, st, 0.08) : mud, noise: 0.06, shadeBottom: 0.15, sides: true });
  const n = ctx.far ? 0 : Math.max(2, Math.round(L * 0.6));
  for (let i = 0; i < n; i++) {
    const x = -L / 2 + 0.35 + rng.next() * (L - 0.7);
    const y = 0.5 + rng.next() * (hb - 0.8);
    S.box(0.22 + rng.next() * 0.2, 0.13 + rng.next() * 0.1, t + 0.05, mul(M, T(x, y, 0, 0, 0, (rng.next() - 0.5) * 0.4)), { color: shade(st, 0.85 + rng.next() * 0.25), noise: 0.08 });
  }
  coping(ctx, M, L, hb, t / 2 + 0.12, 0.24);
  ctx.col(M, [0, (hb - 1.2) / 2, 0], [L / 2, (hb + 1.2) / 2, t / 2], null, 'solid');
  ctx.col(M, [0, hb + 0.14, 0], [L / 2, 0.14, t / 2 + 0.12], null, 'ledge');
  return hb + 0.38;
}

function wallSari(ctx: Ctx, M: THREE.Matrix4, L: number, h: number, t: number): number {
  const S = ctx.std;
  const rng = ctx.rng;
  const brush = '#8a7048';
  const post = pal('wood', '#6b4a2b');
  if (ctx.far) {
    // 섶과 살대의 평균색 두 면
    for (const sz of [1, -1]) S.plane(L, h, mul(M, T(0, h / 2 + 0.05, sz * 0.04, 0, sz > 0 ? 0 : Math.PI, 0)), { color: shade(brush, 0.9), noise: 0.05, surf: 'thatch' });
    ctx.col(M, [0, (h - 0.2) / 2, 0], [L / 2, (h + 0.2) / 2, Math.max(0.08, t / 2)], null, 'solid');
    return h + 0.1;
  }
  const n = Math.max(1, Math.round(L / 1.5));
  for (let i = 0; i <= n; i++) {
    const x = -L / 2 + (L * i) / n;
    S.cylinder(0.05, 0.06, h + 0.25, 4, mul(M, T(x, (h + 0.25) / 2 - 0.15, 0)), { color: post, noise: 0.05 }, true);
  }
  const pw = Math.min(0.08, t * 0.7);
  S.boxUp(L, h - 0.15, pw, mul(M, T(0, 0.08, 0)), { color: brush, noise: 0.05, surf: 'thatch' });
  for (const y of [0.32, h - 0.3]) S.boxUp(L, 0.05, pw + 0.04, mul(M, T(0, y, 0)), { color: shade(brush, 0.7) });
  const m = Math.max(3, Math.round(L * 1.2));
  for (const sz of [1, -1]) {
    for (let k = 0; k < m; k++) {
      const x = -L / 2 + 0.1 + rng.next() * (L - 0.2);
      S.plane(0.05, h - 0.2, mul(M, T(x, 0.1 + (h - 0.2) / 2, sz * (pw / 2 + 0.004), 0, sz > 0 ? 0 : Math.PI, (rng.next() - 0.5) * 0.12)), { color: shade(brush, k % 2 ? 0.75 : 1.15), noise: 0.05 });
    }
  }
  ctx.col(M, [0, (h - 0.2) / 2, 0], [L / 2, (h + 0.2) / 2, Math.max(0.08, t / 2)], null, 'solid');
  return h + 0.1;
}

function wallGwana(ctx: Ctx, M: THREE.Matrix4, L: number, h: number, t: number): number {
  const S = ctx.std;
  const hb = h - 0.45;
  const st = pal('stone', '#9a958b');
  S.boxUp(L, 0.9, t + 0.08, mul(M, T(0, -0.3, 0)), { color: st, noise: 0, shadeBottom: 0.2, surf: 'rubble', sides: true });
  S.boxUp(L, hb - 0.6, t, mul(M, T(0, 0.6, 0)), { color: pal('plaster', '#e6dfcc'), noise: 0.03, shadeBottom: 0.08, sides: true });
  if (!ctx.far) S.boxUp(L, 0.1, t + 0.03, mul(M, T(0, hb - 0.12, 0)), { color: pal('woodDark', '#4a321d') });
  coping(ctx, M, L, hb, t / 2 + 0.25, 0.4);
  ctx.col(M, [0, (hb - 1.2) / 2, 0], [L / 2, (hb + 1.2) / 2, t / 2], null, 'solid');
  ctx.col(M, [0, hb + 0.2, 0], [L / 2, 0.2, t / 2 + 0.25], null, 'ledge');
  return hb + 0.58;
}

function wallFortress(ctx: Ctx, M: THREE.Matrix4, L: number, h: number, t: number): number {
  const S = ctx.std;
  const rng = ctx.rng;
  const g = pal('granite', '#b3ada2');
  const nC = Math.max(3, Math.round(h / 1.08));
  const bat = Math.min(0.08, t * 0.02);
  const zi = -t / 2;
  let zo = t / 2;
  for (let k = 0; k < nC; k++) {
    const y0 = k === 0 ? -1.2 : (h * k) / nC;
    const y1 = (h * (k + 1)) / nC;
    zo = t / 2 - k * bat;
    const dz = zo - zi;
    const cz = (zo + zi) / 2;
    const brk = -L / 3 + rng.next() * ((2 * L) / 3);
    S.boxUp(brk + L / 2, y1 - y0, dz, mul(M, T((-L / 2 + brk) / 2, y0, cz)), { color: shade(g, 0.88 + rng.next() * 0.16), noise: 0.07 });
    S.boxUp(L / 2 - brk, y1 - y0, dz, mul(M, T((brk + L / 2) / 2, y0, cz)), { color: shade(g, 0.88 + rng.next() * 0.16), noise: 0.07 });
  }
  // 성벽 위 길 포장
  const pt = 0.9;
  const zpIn = zo - pt;
  S.boxUp(L, 0.06, zpIn - zi - 0.5, mul(M, T(0, h, (zpIn + zi + 0.5) / 2)), { color: shade(g, 0.8), noise: 0.05 });
  // 여장 (바깥 +Z): 낮은 몸체 + 타 + 총안
  S.boxUp(L, 0.6, pt, mul(M, T(0, h, zo - pt / 2)), { color: shade(g, 0.95), noise: 0.06 });
  const n = Math.max(1, Math.round(L / 3));
  const cell = L / n;
  for (let i = 0; i < n; i++) {
    const xc = -L / 2 + cell * (i + 0.5);
    const ml = cell - 0.45;
    S.boxUp(ml, 0.85, pt, mul(M, T(xc, h + 0.6, zo - pt / 2)), { color: shade(g, 0.9 + rng.next() * 0.12), noise: 0.06 });
    S.boxUp(ml + 0.08, 0.12, pt + 0.1, mul(M, T(xc, h + 1.45, zo - pt / 2)), { color: shade(g, 1.08), noise: 0.04 });
    S.plane(0.18, 0.34, mul(M, T(xc, h + 0.95, zo + 0.005)), { color: '#24211e' });
    S.plane(0.18, 0.34, mul(M, T(xc, h + 0.95, zpIn - 0.005, 0, Math.PI, 0)), { color: '#24211e' });
  }
  // 안쪽 낮은 턱 (−Z)
  S.boxUp(L, 0.45, 0.5, mul(M, T(0, h, zi + 0.25)), { color: shade(g, 0.97), noise: 0.06 });

  ctx.col(M, [0, (h - 1.2) / 2, 0], [L / 2, (h + 1.2) / 2, t / 2], null, 'solid');
  ctx.col(M, [0, h - 0.1 + 0.03, (zpIn + zi) / 2], [L / 2, 0.13, (zpIn - zi) / 2], null, 'floor');
  ctx.col(M, [0, h + 0.775, zo - pt / 2], [L / 2, 0.775, pt / 2], null, 'solid');
  ctx.col(M, [0, h + 0.225, zi + 0.25], [L / 2, 0.225, 0.25], null, 'solid');
  return h + 1.57;
}

function wallEmbankment(ctx: Ctx, M: THREE.Matrix4, L: number, h: number, t: number): number {
  const S = ctx.std;
  const rng = ctx.rng;
  const st = pal('stone', '#9a958b');
  const sd = pal('stoneDark', '#77736b');
  const nC = Math.max(2, Math.round(h / 0.6));
  const step = Math.min(0.1, (t * 0.5) / nC);
  const zi = -t / 2;
  let zTop = t / 2;
  for (let k = 0; k < nC; k++) {
    const y0 = k === 0 ? -1.0 : (h * k) / nC;
    const y1 = (h * (k + 1)) / nC - (k === nC - 1 ? 0.18 : 0);
    const zo = t / 2 - k * step;
    zTop = zo;
    const brk = -L / 3 + rng.next() * ((2 * L) / 3);
    for (const [a, b] of [[-L / 2, brk], [brk, L / 2]] as [number, number][]) {
      S.boxUp(b - a, y1 - y0, zo - zi, mul(M, T((a + b) / 2, y0, (zo + zi) / 2)), { color: shade(rng.chance(0.5) ? st : sd, 0.9 + rng.next() * 0.18), noise: 0.1 });
    }
  }
  S.boxUp(L, 0.18, zTop - zi + 0.08, mul(M, T(0, h - 0.18, (zTop + 0.08 + zi) / 2)), { color: shade(st, 1.08), noise: 0.05 });
  ctx.col(M, [0, (h - 1.0) / 2, 0], [L / 2, (h + 1.0) / 2, t / 2], null, 'solid');
  ctx.col(M, [0, h - 0.1, (zTop + 0.08 + zi) / 2], [L / 2, 0.1, (zTop + 0.08 - zi) / 2], null, 'floor');
  return h;
}

/** 제주 현무암 돌담(밭담·올레담): 검은 구멍 숭숭한 돌을 성기게 쌓아 틈이 비침. 기와 없이 돌만 */
function wallBasalt(ctx: Ctx, M: THREE.Matrix4, L: number, h: number, t: number): number {
  const S = ctx.std;
  const rng = ctx.rng;
  if (ctx.far) {
    S.boxUp(L, h, t * 0.9, mul(M, T(0, 0, 0)), { color: '#383632', noise: 0.1, surf: 'granite' });
    ctx.col(M, [0, (h - 0.2) / 2, 0], [L / 2, (h + 0.2) / 2, t / 2], null, 'solid');
    return h;
  }
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const cols = ['#35332f', '#2b2a27', '#403d38', '#4a4640'];
  // 밭담은 주먹돌, 높은 성벽은 큰 돌로 (작은 돌로 6m 를 쌓으면 한 토막이 만 개 가까운 삼각형)
  const nRow = Math.max(2, Math.round(h / Math.min(0.62, 0.36 + Math.max(0, h - 2) * 0.07)));
  const rowH = h / nRow;
  // 성벽은 속을 채워 돌 틈으로 건너편이 비치지 않게 (밭담은 바람구멍이 제 모습)
  if (h > 2) S.boxUp(L, h - rowH * 0.45, t * 0.32, mul(M, T(0, 0, 0)), { color: '#2d2b27', noise: 0.12, surf: 'granite' });
  for (let k = 0; k < nRow; k++) {
    const yc = rowH * (k + 0.5);
    const top = k === nRow - 1;
    const sz = rowH * (top ? 0.62 : 0.68);
    const step = sz * 2.05;
    const n = Math.max(1, Math.round(L / step));
    const off = (k % 2) * 0.5;
    for (let i = 0; i < n; i++) {
      let x = -L / 2 + (L * (i + 0.5 + off)) / n;
      if (x > L / 2 - sz * 0.6) x -= L / n * 0.5;
      const sx = sz * (0.9 + rng.next() * 0.35);
      const sy = sz * (0.75 + rng.next() * 0.25);
      const szz = (t / 2) * (0.85 + rng.next() * 0.25);
      S.add(geo, mul(M, T(x + (rng.next() - 0.5) * 0.06, yc + (rng.next() - 0.5) * 0.05, (rng.next() - 0.5) * 0.05, rng.next() * 3, rng.next() * 3, rng.next() * 3, sx, sy, szz)), { color: shade(cols[Math.floor(rng.next() * cols.length)], 0.9 + rng.next() * 0.2), noise: 0.16, surf: 'granite' });
    }
  }
  geo.dispose();
  ctx.col(M, [0, (h - 0.2) / 2, 0], [L / 2, (h + 0.2) / 2, t / 2], null, 'solid');
  return h;
}

export function buildWall(entry: AssetManifestEntry, params: AssetParams): THREE.Group {
  const style = String(entry.procedural.style ?? 'stone');
  const def = DEFAULTS[style] ?? DEFAULTS.stone;
  const L = Math.max(0.5, num(params.length, 10));
  const h = Math.max(0.4, num(params.h, def[0]));
  const t = Math.max(0.05, num(params.thickness, def[1]));
  const seed = num(params.seed, hashStr(entry.assetId) ^ Math.round(L * 131)) >>> 0;
  const ctx = new Ctx(seed);
  const M = new THREE.Matrix4();
  let top: number;
  switch (style) {
    case 'mud': top = wallMud(ctx, M, L, h, t); break;
    case 'sari': top = wallSari(ctx, M, L, h, t); break;
    case 'gwana': top = wallGwana(ctx, M, L, h, t); break;
    case 'fortress': top = wallFortress(ctx, M, L, h, t); break;
    case 'embankment': top = wallEmbankment(ctx, M, L, h, t); break;
    case 'basalt': top = wallBasalt(ctx, M, L, h, t); break;
    case 'stone':
    default: top = wallStone(ctx, M, L, h, t); break;
  }
  return ctx.finish(entry.assetId, [L, t], h, top);
}
