import * as THREE from 'three';
import type { AssetManifestEntry } from '../../../core/types';
import type { AssetParams, ColliderSpec } from '../IAssetProvider';
import { MeshBuilder, T } from './MeshBuilder';
import { MAT, pal } from './Materials';
import { Ctx, TriSink, beam, bellGeo, chorong, hashStr, jarGeo, jumakBanner, mul, num, orePile, palisadeRun, shade, torchStand } from './BuildingFactory';
import { bannerMaterial, convoyFlagMaterial, createTurfFlag, hanjaTexture } from './TextTextures';
import { footprintResource } from './FxFactory';

/*
 * 소품·나무 생성기. 원점 = 바닥 중심, 정면 = +Z.
 * 인스턴싱/병합 대상 소품은 MAT.standard 한 가지(ctx.std)만 씁니다.
 * 예외: lantern(초롱), banner_jumak·shop_sign(깃발 텍스처), bell(청동), pickup(빛나는 고리).
 */

type M4 = THREE.Matrix4;

interface PropOut {
  footprint: [number, number];
  height: number;
  tag?: ColliderSpec['tag'];
  noAutoCollider?: boolean;
}

const WOOD = (): string => pal('wood', '#6b4a2b');
const WOOD_D = (): string => pal('woodDark', '#4a321d');

function pStall(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const wood = WOOD();
  const tw = 2.1, td = 1.1, ty = 0.78;
  S.boxUp(tw, 0.06, td, mul(M, T(0, ty, 0)), { color: shade(wood, 1.15), noise: 0.05 });
  for (const a of [-1, 1]) for (const b of [-1, 1]) S.boxUp(0.07, ty, 0.07, mul(M, T(a * (tw / 2 - 0.08), 0, b * (td / 2 - 0.08))), { color: wood });
  S.boxUp(tw - 0.2, 0.05, 0.05, mul(M, T(0, 0.25, td / 2 - 0.08)), { color: shade(wood, 0.85) });
  // 짚자리
  S.boxUp(tw - 0.1, 0.02, td - 0.1, mul(M, T(0, ty + 0.06, 0)), { color: shade(pal('thatch', '#c2a160'), 0.95), noise: 0.06 });
  const top = ty + 0.08;
  const kinds = ['cabbage', 'radish', 'pottery', 'cloth', 'fish'];
  const k1 = r.pick(kinds);
  let k2 = r.pick(kinds);
  if (k2 === k1) k2 = kinds[(kinds.indexOf(k1) + 2) % kinds.length];
  const goods = (kind: string, x0: number, x1: number): void => {
    const w = x1 - x0;
    if (kind === 'cabbage') {
      for (let i = 0; i < 5; i++) {
        const x = x0 + 0.15 + (w - 0.3) * ((i % 3) / 2);
        const z = i < 3 ? -0.2 : 0.2;
        S.sphere(0.13, 6, 4, mul(M, T(x + (i >= 3 ? 0.15 : 0), top + 0.11, z, 0, r.next() * 3, 0, 1, 0.85, 1)), { color: shade('#7fa04a', 0.9 + r.next() * 0.2), noise: 0.08 });
      }
    } else if (kind === 'radish') {
      for (let i = 0; i < 6; i++) {
        S.cylinder(0.05, 0.035, 0.36, 5, mul(M, T(x0 + 0.15 + (w - 0.3) * (i / 5), top + 0.05, (r.next() - 0.5) * 0.4, Math.PI / 2, 0, 0)), { color: '#ece6d6', noise: 0.04 });
        S.cone(0.06, 0.14, 4, mul(M, T(x0 + 0.15 + (w - 0.3) * (i / 5), top + 0.05, -0.25, -Math.PI / 2, 0, 0)), { color: '#6f9a3c' });
      }
    } else if (kind === 'pottery') {
      for (let i = 0; i < 3; i++) {
        const h = 0.22 + r.next() * 0.18;
        S.add(jarGeo(h, h * 0.5, 7, true), mul(M, T(x0 + 0.18 + (w - 0.36) * (i / 2), top, (r.next() - 0.5) * 0.3)), { color: shade('#6b4428', 0.85 + r.next() * 0.3), noise: 0.04 });
      }
      S.cylinder(0.16, 0.1, 0.08, 7, mul(M, T((x0 + x1) / 2, top + 0.04, 0.32)), { color: '#8a5a3a' });
    } else if (kind === 'cloth') {
      const cols = [pal('indigo', '#25405c'), '#8b2f2f', '#e5dcc2', pal('dancheongGreen', '#3d6b5a'), '#c9a227'];
      for (let i = 0; i < 4; i++) {
        S.boxUp(Math.min(0.8, w - 0.1), 0.09, 0.22, mul(M, T((x0 + x1) / 2, top + (i % 2) * 0.09, -0.3 + Math.floor(i / 2) * 0.3 + (i % 2) * 0.08)), { color: r.pick(cols), noise: 0.03 });
      }
    } else {
      for (let i = 0; i < 5; i++) S.box(0.07, 0.025, 0.42, mul(M, T(x0 + 0.12 + (w - 0.24) * (i / 4), top + 0.015, 0, 0, (r.next() - 0.5) * 0.3, 0)), { color: '#8d8a7e', noise: 0.06 });
      S.box(Math.max(0.2, w - 0.2), 0.02, 0.03, mul(M, T((x0 + x1) / 2, top + 0.04, -0.15)), { color: '#5a4a32' });
    }
  };
  goods(k1, -tw / 2 + 0.05, -0.02);
  goods(k2, 0.02, tw / 2 - 0.05);
  // 차양
  if (r.chance(0.5)) {
    for (const a of [-1, 1]) for (const b of [-1, 1]) S.cylinder(0.025, 0.03, 1.95, 4, mul(M, T(a * (tw / 2 - 0.05), 0.975, b * (td / 2 - 0.05))), { color: shade(wood, 0.9) }, true);
    S.box(tw + 0.2, 0.04, td + 0.3, mul(M, T(0, 1.93, 0.05, 0.12, 0, 0)), { color: shade(pal('thatch', '#c2a160'), 0.92), noise: 0.08 });
  }
  return { footprint: [2.2, 1.2], height: 2.0 };
}

/** 가가(假家): 시전 행랑 앞에 덧대어 지은 임시 점방. 뒤가 높은 외쪽 짚 지붕, 앞쪽 물건 판, 상인은 판 뒤에 섬 */
function pGaga(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const wood = WOOD();
  const straw = pal('thatch', '#c2a160');
  const W = 3.8, backZ = -1.15, frontZ = 1.15, hB = 2.55, hF = 1.95;
  for (const a of [-1, 1]) {
    S.boxUp(0.09, hB, 0.09, mul(M, T(a * (W / 2 - 0.05), 0, backZ)), { color: shade(wood, 0.9) });
    S.boxUp(0.08, hF, 0.08, mul(M, T(a * (W / 2 - 0.05), 0, frontZ)), { color: wood });
    S.boxUp(0.04, 1.5, 1.1, mul(M, T(a * (W / 2 - 0.05), 0.15, backZ + 0.6)), { color: shade(straw, 0.8), noise: 0.1 });
  }
  // 외쪽 지붕
  const len = Math.hypot(frontZ - backZ + 0.5, hB - hF);
  const tilt = Math.atan2(hB - hF, frontZ - backZ + 0.5);
  S.box(W + 0.4, 0.14, len, mul(M, T(0, (hB + hF) / 2 + 0.07, (backZ + frontZ) / 2 + 0.1, tilt, 0, 0)), { color: shade(straw, 0.9 + r.next() * 0.15), noise: 0.12 });
  S.box(W + 0.2, 0.06, 0.08, mul(M, T(0, hF - 0.03, frontZ)), { color: shade(wood, 0.85) });
  // 뒷벽 발
  S.boxUp(W - 0.1, hB - 0.2, 0.05, mul(M, T(0, 0.1, backZ - 0.02)), { color: shade(straw, 0.75 + r.next() * 0.1), noise: 0.1 });
  // 물건 판
  const cz = 0.62, ty = 0.72;
  S.boxUp(W - 0.3, 0.06, 0.9, mul(M, T(0, ty, cz)), { color: shade(wood, 1.15), noise: 0.05 });
  for (const a of [-1, 1]) for (const b of [-1, 1]) S.boxUp(0.07, ty, 0.07, mul(M, T(a * (W / 2 - 0.25), 0, cz + b * 0.38)), { color: wood });
  S.boxUp(W - 0.35, 0.5, 0.04, mul(M, T(0, 0.15, cz + 0.42)), { color: shade(wood, 0.8) });
  const top = ty + 0.06;
  const kind = r.pick(['shoes', 'pottery', 'cloth', 'baskets', 'fish', 'grain', 'brass']);
  const xs = (n: number): number[] => Array.from({ length: n }, (_, i) => -W / 2 + 0.45 + ((W - 0.9) * i) / Math.max(1, n - 1));
  if (kind === 'shoes') {
    for (const x of xs(8)) for (const k of [0, 1]) S.boxUp(0.11, 0.07, 0.26, mul(M, T(x + k * 0.13, top, cz - 0.1 + (x % 2 ? 0.2 : 0), 0, 0.1, 0)), { color: shade('#c8ac6a', 0.85 + r.next() * 0.2), noise: 0.1 });
    for (const x of xs(5)) S.boxUp(0.12, 0.08, 0.28, mul(M, T(x, hF - 0.45, frontZ - 0.1)), { color: '#b89a5a' });
  } else if (kind === 'pottery') {
    for (const x of xs(6)) {
      const h = 0.2 + r.next() * 0.22;
      S.add(jarGeo(h, h * 0.5, 7, true), mul(M, T(x, top, cz + (r.next() - 0.5) * 0.3)), { color: shade(r.pick(['#6b4428', '#8a5a3a', '#4a3020']), 0.85 + r.next() * 0.3), noise: 0.04 });
    }
  } else if (kind === 'cloth') {
    const cols = [pal('indigo', '#25405c'), '#8b2f2f', '#e5dcc2', pal('dancheongGreen', '#3d6b5a'), '#c9a227', '#f0ead8'];
    for (const x of xs(5)) for (let k = 0; k < 3; k++) S.boxUp(0.55, 0.08, 0.6, mul(M, T(x, top + k * 0.08, cz)), { color: r.pick(cols), noise: 0.03 });
    for (const x of xs(4)) S.boxUp(0.5, 0.9, 0.02, mul(M, T(x, hF - 1.05, frontZ - 0.05)), { color: r.pick(cols) });
  } else if (kind === 'baskets') {
    for (const x of xs(5)) S.cylinder(0.26, 0.18, 0.16, 9, mul(M, T(x, top + 0.08, cz)), { color: shade(straw, 0.85 + r.next() * 0.25), noise: 0.12 }, true);
    for (const x of xs(4)) S.cylinder(0.22, 0.22, 0.04, 9, mul(M, T(x, hF - 0.6, frontZ - 0.05, Math.PI / 2, 0, 0)), { color: shade(straw, 0.9) }, true);
  } else if (kind === 'fish') {
    for (const x of xs(7)) S.box(0.08, 0.03, 0.4, mul(M, T(x, top + 0.02, cz, 0, (r.next() - 0.5) * 0.4, 0)), { color: '#8d8a7e', noise: 0.06 });
    for (const x of xs(6)) for (let k = 0; k < 4; k++) S.box(0.07, 0.22, 0.03, mul(M, T(x, hF - 0.35 - k * 0.24, frontZ - 0.08)), { color: shade('#9a8a6a', 0.8 + r.next() * 0.3) });
  } else if (kind === 'grain') {
    for (const x of xs(4)) {
      S.cylinder(0.3, 0.26, 0.32, 9, mul(M, T(x, top + 0.16, cz)), { color: '#b8995a', noise: 0.12 }, true);
      S.sphere(0.27, 7, 4, mul(M, T(x, top + 0.32, cz, 0, 0, 0, 1, 0.35, 1)), { color: r.pick(['#e8dcb0', '#c9a04a', '#7a5a3a', '#d8c070']), noise: 0.15 });
    }
  } else {
    for (const x of xs(6)) S.cylinder(0.16, 0.1, 0.09, 10, mul(M, T(x, top + 0.045, cz + (r.next() - 0.5) * 0.25)), { color: shade('#c9a24a', 0.85 + r.next() * 0.25) }, true);
    for (const x of xs(3)) S.cylinder(0.22, 0.2, 0.05, 12, mul(M, T(x, top + 0.18, cz - 0.15, 0.5, 0, 0)), { color: '#b8903a' }, true);
  }
  // 상인 걸상
  S.boxUp(0.5, 0.36, 0.32, mul(M, T(r.next() < 0.5 ? -0.9 : 0.9, 0, -0.55)), { color: shade(wood, 0.95) });
  return { footprint: [W + 0.4, 2.6], height: hB };
}

/** 멍석 난전: 길바닥에 멍석을 깔고 물건을 늘어놓음 */
function pMatGoods(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const straw = pal('thatch', '#c2a160');
  S.boxUp(2.1, 0.03, 1.5, M, { color: shade(straw, 0.88 + r.next() * 0.12), noise: 0.12 });
  const kind = r.pick(['veg', 'pottery', 'shoes', 'fruit', 'wood']);
  for (let i = 0; i < 7; i++) {
    const x = -0.8 + (i % 4) * 0.52 + (r.next() - 0.5) * 0.1;
    const z = i < 4 ? -0.3 : 0.25;
    if (kind === 'veg') S.sphere(0.14, 6, 4, mul(M, T(x, 0.14, z, 0, r.next() * 3, 0, 1, 0.85, 1)), { color: shade(r.pick(['#7fa04a', '#9ab85a', '#e8e0c8']), 0.9 + r.next() * 0.2), noise: 0.08 });
    else if (kind === 'pottery') {
      const h = 0.18 + r.next() * 0.2;
      S.add(jarGeo(h, h * 0.5, 7, true), mul(M, T(x, 0.03, z)), { color: shade('#6b4428', 0.8 + r.next() * 0.35), noise: 0.04 });
    } else if (kind === 'shoes') {
      S.boxUp(0.11, 0.07, 0.26, mul(M, T(x, 0.03, z)), { color: shade('#c8ac6a', 0.85 + r.next() * 0.2), noise: 0.1 });
      S.boxUp(0.11, 0.07, 0.26, mul(M, T(x + 0.14, 0.03, z)), { color: shade('#c8ac6a', 0.85 + r.next() * 0.2), noise: 0.1 });
    } else if (kind === 'fruit') S.sphere(0.1, 6, 4, mul(M, T(x, 0.12, z)), { color: r.pick(['#d8701a', '#c8402a', '#e0a030']), noise: 0.08 });
    else S.cylinder(0.05, 0.05, 0.9, 5, mul(M, T(x, 0.08 + (i % 2) * 0.1, z, 0, 0, Math.PI / 2)), { color: shade('#6e4a2a', 0.8 + r.next() * 0.3), noise: 0.1 });
  }
  // 지게
  if (r.next() < 0.6) {
    S.box(0.06, 1.4, 0.06, mul(M, T(0.85, 0.7, 0.75, -0.25, 0, 0.05)), { color: WOOD() });
    S.box(0.06, 1.4, 0.06, mul(M, T(1.2, 0.7, 0.75, -0.25, 0, -0.05)), { color: WOOD() });
    S.box(0.45, 0.05, 0.05, mul(M, T(1.02, 0.6, 0.7)), { color: WOOD() });
  }
  return { footprint: [2.2, 1.6], height: 0.4 };
}

function pJar(ctx: Ctx, M: M4): PropOut {
  const h = 0.72 + ctx.rng.next() * 0.08;
  ctx.std.add(jarGeo(h, 0.29, 9), M, { color: shade('#5a3a22', 0.9 + ctx.rng.next() * 0.2), noise: 0.03, shadeBottom: 0.2 });
  ctx.std.cylinder(0.14, 0.15, 0.04, 8, mul(M, T(0, h + 0.01, 0)), { color: '#4a3020' });
  return { footprint: [0.6, 0.6], height: h };
}

function pJangdok(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  S.boxUp(2.4, 0.22 + 0.2, 1.6, mul(M, T(0, -0.2, 0)), { color: pal('stone', '#9a958b'), noise: 0.1, shadeBottom: 0.3 });
  const spots: [number, number, number][] = [
    [-0.75, -0.35, 0.72], [0.0, -0.4, 0.78], [0.75, -0.35, 0.7],
    [-0.85, 0.38, 0.5], [-0.2, 0.4, 0.56], [0.45, 0.42, 0.48], [0.95, 0.4, 0.38],
  ];
  for (const [x, z, h] of spots) {
    const hh = h * (0.92 + r.next() * 0.12);
    const rad = Math.min(0.36, hh * 0.46);
    S.add(jarGeo(hh, rad, 7, true), mul(M, T(x, 0.22, z, 0, r.next() * 3, 0)), { color: shade('#4e3020', 0.85 + r.next() * 0.3), noise: 0.03 });
    S.cone(rad * 0.5, 0.08, 6, mul(M, T(x, 0.22 + hh + 0.04, z)), { color: '#3e271a' });
  }
  return { footprint: [2.4, 1.6], height: 1.0 };
}

function pHaystack(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const th = pal('thatch', '#c2a160');
  S.dome(1.0, 8, 4, mul(M, T(0, 0, 0, 0, ctx.rng.next() * 3, 0, 1, 1.55, 1)), { color: th, noise: 0.08, shadeBottom: 0.35 });
  S.cone(0.38, 0.4, 6, mul(M, T(0, 1.68, 0)), { color: shade(th, 0.85), noise: 0.06 });
  S.cylinder(1.0, 1.0, 0.08, 8, mul(M, T(0, 0.55, 0, 0, 0, 0, 1.01, 1, 1.01)), { color: shade(pal('thatchOld', '#a68a52'), 0.75) }, true);
  return { footprint: [2, 2], height: 1.8 };
}

function pWell(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const st = pal('stone', '#9a958b');
  const seg = 10, ro = 0.85, ri = 0.62, h = 0.8;
  const tris: number[] = [];
  const push = (a: number[], b: number[], c: number[]): void => { tris.push(...a, ...b, ...c); };
  for (let i = 0; i < seg; i++) {
    const a0 = (Math.PI * 2 * i) / seg, a1 = (Math.PI * 2 * (i + 1)) / seg;
    const o0 = [Math.cos(a0) * ro, 0, Math.sin(a0) * ro], o1 = [Math.cos(a1) * ro, 0, Math.sin(a1) * ro];
    const O0 = [o0[0], h, o0[2]], O1 = [o1[0], h, o1[2]];
    const i0 = [Math.cos(a0) * ri, 0.2, Math.sin(a0) * ri], i1 = [Math.cos(a1) * ri, 0.2, Math.sin(a1) * ri];
    const I0 = [i0[0], h, i0[2]], I1 = [i1[0], h, i1[2]];
    // 바깥면 (바깥을 봄)
    push(o0, O1, o1); push(o0, O0, O1);
    // 윗면
    push(O0, I1, O1); push(O0, I0, I1);
    // 안쪽면 (안을 봄)
    push(i0, i1, I1); push(i0, I1, I0);
  }
  S.tris(tris, M, { color: st, noise: 0.1 });
  S.cylinder(ri, ri, 0.02, seg, mul(M, T(0, 0.3, 0)), { color: '#2c3a3c' });
  const wood = WOOD();
  for (const sx of [1, -1]) S.boxUp(0.1, 1.9, 0.1, mul(M, T(sx * 0.95, 0, 0)), { color: wood, shadeBottom: 0.2 });
  S.cylinder(0.06, 0.06, 2.1, 6, mul(M, T(0, 1.8, 0, 0, 0, Math.PI / 2)), { color: shade(wood, 0.9) });
  S.box(0.012, 0.75, 0.012, mul(M, T(0.15, 1.38, 0)), { color: '#5a4a32' });
  S.cylinder(0.14, 0.11, 0.22, 6, mul(M, T(0.15, 0.9, 0)), { color: shade(wood, 0.8) });
  S.boxUp(0.5, 0.06, 0.25, mul(M, T(0, h, ro - 0.05)), { color: shade(wood, 1.1) });
  return { footprint: [1.8, 1.8], height: 1.9 };
}

function pStonePile(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const n = 11;
  for (let i = 0; i < n; i++) {
    const a = r.next() * Math.PI * 2;
    const d = i < 7 ? 0.25 + r.next() * 0.35 : r.next() * 0.22;
    const s = 0.12 + r.next() * 0.1;
    const y = i < 7 ? s * 0.6 : 0.2 + s * 0.5;
    S.sphere(s, 5, 3, mul(M, T(Math.cos(a) * d, y, Math.sin(a) * d, r.next(), r.next() * 3, 0, 1, 0.7, 1.1)), { color: shade(pal('stone', '#9a958b'), 0.8 + r.next() * 0.35), noise: 0.1 });
  }
  return { footprint: [1.4, 1.4], height: 0.5, tag: 'floor' };
}

function pRiceSacks(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const th = pal('thatch', '#c2a160');
  const sack = (x: number, y: number, z: number): void => {
    S.cylinder(0.27, 0.27, 1.05, 8, mul(M, T(x, y, z, Math.PI / 2, (r.next() - 0.5) * 0.1, 0, 1, 1, 0.72)), { color: shade(th, 0.85 + r.next() * 0.2), noise: 0.07 });
    S.box(0.56, 0.03, 0.03, mul(M, T(x, y + 0.2, z - 0.3)), { color: shade(th, 0.6) });
    S.box(0.56, 0.03, 0.03, mul(M, T(x, y + 0.2, z + 0.3)), { color: shade(th, 0.6) });
  };
  for (let i = 0; i < 3; i++) sack(-0.58 + i * 0.58, 0.2, 0);
  for (let i = 0; i < 2; i++) sack(-0.29 + i * 0.58, 0.58, 0.02);
  return { footprint: [1.8, 1.2], height: 1.0 };
}

function pSaltJars(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const spots: [number, number][] = [[-0.6, -0.3], [0.05, -0.32], [0.65, -0.28], [-0.35, 0.33], [0.35, 0.35]];
  for (const [x, z] of spots) {
    const h = 0.72 + r.next() * 0.2;
    const rad = 0.3;
    S.add(jarGeo(h, rad, 7, true), mul(M, T(x, 0, z)), { color: shade('#6a4a33', 0.85 + r.next() * 0.25), noise: 0.03 });
    S.dome(rad * 0.48, 6, 2, mul(M, T(x, h * 0.97, z, 0, 0, 0, 1, 0.6, 1)), { color: '#f1efe8', noise: 0.03 });
  }
  return { footprint: [2, 1.4], height: 1.0 };
}

function pBarricade(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const wood = WOOD();
  S.cylinder(0.09, 0.09, 4.0, 6, mul(M, T(0, 0.8, 0, 0, 0, Math.PI / 2)), { color: shade(wood, 0.95) });
  const n = 4;
  for (let i = 0; i < n; i++) {
    const x = -1.5 + i;
    for (const s of [1, -1]) {
      const ang = s * 0.62;
      const len = 1.7;
      const L = mul(M, T(x + s * 0.06, 0.8, 0, ang, 0, 0));
      S.cylinder(0.055, 0.06, len, 5, mul(L, T(0, 0, 0)), { color: shade(wood, 1.05) }, true);
      S.cone(0.055, 0.2, 5, mul(L, T(0, len / 2 + 0.1, 0)), { color: '#c9b48a' });
    }
  }
  return { footprint: [4, 0.9], height: 1.6 };
}

function pFenceSari(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const brush = '#8a7048';
  for (const x of [-1.45, 0, 1.45]) S.cylinder(0.05, 0.06, 1.45, 5, mul(M, T(x, 0.65, 0)), { color: WOOD() }, true);
  S.boxUp(2.9, 1.15, 0.07, mul(M, T(0, 0.08, 0)), { color: brush, noise: 0.1 });
  for (const y of [0.3, 1.0]) S.boxUp(2.9, 0.05, 0.11, mul(M, T(0, y, 0)), { color: shade(brush, 0.7) });
  for (let k = 0; k < 14; k++) {
    const x = -1.4 + r.next() * 2.8;
    S.box(0.05, 1.2, 0.1, mul(M, T(x, 0.68, 0, 0, 0, (r.next() - 0.5) * 0.15)), { color: shade(brush, k % 2 ? 0.75 : 1.15), noise: 0.05 });
  }
  return { footprint: [3, 0.16], height: 1.3 };
}

function pPyeongsang(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const wood = WOOD();
  S.boxUp(2.0, 0.08, 1.5, mul(M, T(0, 0.36, 0)), { color: shade(wood, 1.2), noise: 0.04 });
  for (let k = 1; k < 5; k++) S.plane(2.0, 0.02, mul(M, T(0, 0.442, -0.75 + 0.3 * k, -Math.PI / 2, 0, 0)), { color: shade(wood, 0.8) });
  for (const a of [-1, 1]) for (const b of [-1, 1]) S.boxUp(0.09, 0.36, 0.09, mul(M, T(a * 0.9, 0, b * 0.65)), { color: wood });
  for (const b of [-1, 1]) S.boxUp(1.9, 0.06, 0.06, mul(M, T(0, 0.12, b * 0.65)), { color: shade(wood, 0.85) });
  return { footprint: [2, 1.5], height: 0.44, tag: 'floor' };
}

function pCart(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const wood = WOOD();
  // 바퀴
  for (const sx of [1, -1]) {
    const W = mul(M, T(sx * 0.75, 0.6, -0.2, 0, 0, Math.PI / 2));
    S.cylinder(0.6, 0.6, 0.1, 12, W, { color: shade(wood, 0.85), noise: 0.04 });
    S.cylinder(0.14, 0.14, 0.18, 6, W, { color: WOOD_D() });
    for (let k = 0; k < 2; k++) S.box(1.1, 0.06, 0.06, mul(M, T(sx * 0.82, 0.6, -0.2, (k * Math.PI) / 2 + 0.4, 0, 0)), { color: shade(wood, 1.1) });
  }
  S.cylinder(0.05, 0.05, 1.7, 5, mul(M, T(0, 0.6, -0.2, 0, 0, Math.PI / 2)), { color: WOOD_D() });
  // 짐칸
  S.boxUp(1.3, 0.08, 2.0, mul(M, T(0, 0.66, -0.3)), { color: shade(wood, 1.15), noise: 0.04 });
  for (const sx of [1, -1]) S.boxUp(0.06, 0.3, 2.0, mul(M, T(sx * 0.62, 0.74, -0.3)), { color: wood });
  S.boxUp(1.3, 0.3, 0.06, mul(M, T(0, 0.74, -1.27)), { color: wood });
  // 끌채
  for (const sx of [1, -1]) beam(S, M, [sx * 0.45, 0.7, 0.6], [sx * 0.35, 0.12, 1.58], 0.08, 0.08, shade(wood, 0.95));
  S.boxUp(0.9, 0.06, 0.08, mul(M, T(0, 0.4, 1.1)), { color: wood });
  return { footprint: [1.7, 3.2], height: 1.2 };
}

function pWeaponRack(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const wood = WOOD();
  for (const sx of [1, -1]) {
    S.boxUp(0.09, 1.8, 0.09, mul(M, T(sx * 0.75, 0, -0.1)), { color: WOOD_D() });
    S.boxUp(0.12, 0.06, 0.45, mul(M, T(sx * 0.75, 0, 0)), { color: WOOD_D() });
  }
  for (const y of [0.45, 1.5]) S.boxUp(1.6, 0.07, 0.08, mul(M, T(0, y, -0.1)), { color: wood });
  for (let i = 0; i < 6; i++) {
    const x = -0.6 + i * 0.24;
    const spear = i % 2 === 0 || r.chance(0.3);
    const tilt = -0.12;
    if (spear) {
      const L = mul(M, T(x, 0.95, 0.06, tilt, 0, 0));
      S.cylinder(0.022, 0.025, 1.9, 4, L, { color: shade(wood, 1.1) }, true);
      S.cone(0.04, 0.25, 4, mul(L, T(0, 1.07, 0)), { color: '#9aa0a6' });
    } else {
      S.cylinder(0.045, 0.03, 1.0, 5, mul(M, T(x, 0.5, 0.04, tilt * 0.6, 0, 0)), { color: WOOD_D() });
    }
  }
  return { footprint: [1.6, 0.5], height: 1.9 };
}

function pHyeongteul(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const wood = WOOD();
  S.boxUp(0.62, 0.08, 2.0, mul(M, T(0, 0.72, 0)), { color: shade(wood, 0.9), noise: 0.05 });
  for (const a of [-1, 1]) for (const b of [-1, 1]) S.boxUp(0.08, 0.72, 0.08, mul(M, T(a * 0.24, 0, b * 0.85)), { color: WOOD_D() });
  for (const b of [-1, 1]) S.boxUp(0.5, 0.06, 0.06, mul(M, T(0, 0.25, b * 0.85)), { color: WOOD_D() });
  for (const z of [-0.5, 0.15, 0.7]) S.boxUp(0.66, 0.1, 0.07, mul(M, T(0, 0.74, z)), { color: '#3a2a1a' });
  S.boxUp(0.4, 0.06, 0.25, mul(M, T(0, 0.8, 0.88)), { color: shade(wood, 0.8) });
  return { footprint: [0.8, 2], height: 0.86 };
}

function pTarget(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const white = '#e8e2d0';
  S.boxUp(1.5, 1.85, 0.1, mul(M, T(0, 0.3, 0)), { color: white, noise: 0.03 });
  for (const sx of [1, -1]) S.boxUp(0.12, 2.2, 0.16, mul(M, T(sx * 0.78, 0, -0.02)), { color: WOOD_D() });
  const fz = 0.055;
  const ind = pal('indigo', '#25405c');
  S.plane(1.5, 0.16, mul(M, T(0, 2.07, fz)), { color: ind });
  S.plane(1.5, 0.16, mul(M, T(0, 0.38, fz)), { color: ind });
  S.plane(0.16, 1.53, mul(M, T(-0.67, 1.225, fz)), { color: ind });
  S.plane(0.16, 1.53, mul(M, T(0.67, 1.225, fz)), { color: ind });
  S.cylinder(0.42, 0.42, 0.01, 12, mul(M, T(0, 1.225, fz + 0.002, Math.PI / 2, 0, 0)), { color: '#b8402e', noise: 0.02 });
  S.cylinder(0.22, 0.22, 0.01, 12, mul(M, T(0, 1.225, fz + 0.01, Math.PI / 2, 0, 0)), { color: '#1d1b18', noise: 0.02 });
  return { footprint: [1.6, 0.24], height: 2.2 };
}

function hull(ctx: Ctx, M: M4, len: number, wid: number, dep: number, color: string): void {
  const S = ctx.std;
  const bl = len * 0.78;
  S.boxUp(wid * 0.82, 0.1, bl, mul(M, T(0, 0, 0)), { color: shade(color, 0.8) });
  const flare = 0.32;
  for (const sx of [1, -1]) {
    S.box(0.08, dep, bl, mul(M, T(sx * (wid * 0.41 + Math.sin(flare) * dep * 0.5), dep / 2, 0, 0, 0, -sx * flare)), { color, noise: 0.05 });
    S.boxUp(0.12, 0.08, bl, mul(M, T(sx * (wid / 2), dep, 0)), { color: shade(color, 1.15) });
  }
  const rake = (len - bl) / 2;
  for (const sz of [1, -1]) {
    const ang = Math.atan2(rake, dep);
    S.box(wid, 0.08, Math.hypot(rake, dep), mul(M, T(0, dep / 2, sz * (bl / 2 + rake / 2), sz * (Math.PI / 2 - ang), 0, 0)), { color: shade(color, 0.92), noise: 0.05 });
  }
  for (let i = -1; i <= 1; i++) S.boxUp(wid * 0.95, 0.06, 0.25, mul(M, T(0, dep * 0.65, i * bl * 0.3)), { color: shade(color, 1.1) });
}

function pBoat(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const wood = shade(WOOD(), 1.05);
  hull(ctx, M, 6.8, 2.1, 0.62, wood);
  S.cylinder(0.035, 0.035, 4.2, 5, mul(M, T(0.55, 0.72, 0.3, Math.PI / 2 - 0.05, 0, 0.05)), { color: shade(wood, 1.25) });
  S.boxUp(0.5, 0.25, 0.5, mul(M, T(-0.5, 0.1, -1.4)), { color: shade(pal('thatch', '#c2a160'), 0.9) });
  return { footprint: [2.2, 6.8], height: 0.7, tag: 'floor' };
}

function pSailboat(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const wood = shade(WOOD(), 0.95);
  hull(ctx, M, 10.4, 3.1, 0.85, wood);
  // 뜸집 (선실)
  S.boxUp(2.0, 0.9, 2.2, mul(M, T(0, 0.6, -2.6)), { color: shade(wood, 0.9), noise: 0.05 });
  S.box(2.3, 0.08, 2.5, mul(M, T(0, 1.55, -2.6)), { color: shade(pal('thatchOld', '#a68a52'), 0.85), noise: 0.06 });
  // 돛대와 황포돛
  const mz = 0.8;
  S.cylinder(0.08, 0.11, 8.0, 6, mul(M, T(0, 4.6, mz)), { color: shade(wood, 1.1) });
  const sailC = '#c98d3a';
  S.box(0.04, 5.2, 3.2, mul(M, T(0.12, 4.9, mz - 1.5)), { color: sailC, noise: 0.04 });
  for (let k = 0; k <= 6; k++) S.box(0.07, 0.05, 3.3, mul(M, T(0.12, 2.35 + k * 0.85, mz - 1.5)), { color: shade(sailC, 0.55) });
  beam(S, M, [0, 8.4, mz], [0, 0.9, 4.9], 0.02, 0.02, '#4a3a28');
  beam(S, M, [0, 8.4, mz], [0, 0.9, -4.9], 0.02, 0.02, '#4a3a28');
  S.boxUp(0.12, 0.12, 1.6, mul(M, T(0, 0.75, -5.2)), { color: shade(wood, 0.8) });
  return { footprint: [3.2, 10.4], height: 8.6, tag: 'floor' };
}

function pGaugeStone(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const g = pal('granite', '#b3ada2');
  S.boxUp(0.95, 0.3 + 0.2, 0.95, mul(M, T(0, -0.2, 0)), { color: shade(g, 0.92), noise: 0.06 });
  S.boxUp(0.42, 2.4, 0.42, mul(M, T(0, 0.3, 0)), { color: g, noise: 0.04 });
  for (let k = 1; k <= 8; k++) S.boxUp(0.44, 0.03, 0.44, mul(M, T(0, 0.3 + k * 0.28, 0)), { color: shade(g, 0.55) });
  for (let k = 0; k < 8; k++) S.plane(0.1, 0.015, mul(M, T(0.12, 0.44 + k * 0.28, 0.215)), { color: shade(g, 0.5) });
  S.cone(0.32, 0.12, 4, mul(M, T(0, 2.76, 0, 0, Math.PI / 4, 0)), { color: shade(g, 1.04) });
  return { footprint: [0.95, 0.95], height: 2.82 };
}

function treeScale(ctx: Ctx, p: AssetParams): number {
  return num(p.scale, 0.88 + ctx.rng.next() * 0.3);
}

function pTreePine(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const s = treeScale(ctx, p);
  const bark = '#8a4a2e';
  const leaf = '#2f4a2c';
  // 비틀린 줄기 3토막
  let x = 0, z = 0, y = 0;
  const segH = 2.4 * s;
  const pts: [number, number, number][] = [[0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    x += (r.next() - 0.5) * 0.6 * s;
    z += (r.next() - 0.5) * 0.6 * s;
    y += segH;
    pts.push([x, y, z]);
  }
  for (let i = 0; i < 3; i++) {
    const a = pts[i], b = pts[i + 1];
    const rad = 0.24 - i * 0.05;
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx, dy, dz).normalize());
    const m = new THREE.Matrix4().compose(new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), q, new THREE.Vector3(1, 1, 1));
    S.cylinder(rad * s * 0.8, rad * s, len, 5, mul(M, m), { color: shade(bark, 1 - i * 0.05), noise: 0.06 }, true);
  }
  // 층층 솔잎 덩어리 (가지 끝)
  const tiers: [number, number, number][] = [];
  for (let i = 0; i < 5; i++) {
    const t = 0.45 + i * 0.14;
    const k = Math.min(2, Math.floor(t * 3));
    const a = pts[k], b = pts[k + 1];
    const f = t * 3 - k;
    const bx = a[0] + (b[0] - a[0]) * f, by = a[1] + (b[1] - a[1]) * f, bz = a[2] + (b[2] - a[2]) * f;
    const ang = r.next() * Math.PI * 2;
    const reach = (1.3 - i * 0.18) * s;
    const tx = bx + Math.cos(ang) * reach, tz = bz + Math.sin(ang) * reach, ty = by + 0.2 * s;
    beam(S, M, [bx, by, bz], [tx, ty, tz], 0.1 * s, 0.1 * s, bark);
    tiers.push([tx, ty, tz]);
  }
  tiers.push([pts[3][0], pts[3][1] + 0.2 * s, pts[3][2]]);
  for (let i = 0; i < tiers.length; i++) {
    const [tx, ty, tz] = tiers[i];
    const rad = (1.25 - i * 0.08) * s;
    S.sphere(rad, 6, 3, mul(M, T(tx, ty + 0.25 * s, tz, 0, r.next() * 3, 0, 1, 0.38, 1)), { color: shade(leaf, 0.9 + r.next() * 0.2), noise: 0.08, shadeBottom: 0.35 });
  }
  return { footprint: [0.5, 0.5], height: pts[3][1] + 0.6 * s };
}

/** 활엽수 잎 정점 색: [명도, 명도×난수, 명도×색조] — MAT.foliage 셰이더가 계절 색으로 바꿈 */
function leafCol(k: number, rnd: number, hue: number): [number, number, number] {
  const v = 0.8 * k;
  return [v, v * rnd, v * hue];
}

function pTreeWillow(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const S = ctx.std;
  const F = ctx.foliage;
  const r = ctx.rng;
  const s = treeScale(ctx, p);
  const bark = '#5d5040';
  const th = 3.4 * s;
  S.cylinder(0.22 * s, 0.32 * s, th, 6, mul(M, T(0, th / 2, 0, 0.04, 0, -0.05)), { color: bark, noise: 0.07 }, true);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + r.next();
    const ex = Math.cos(a) * 1.2 * s, ez = Math.sin(a) * 1.2 * s, ey = th + 0.9 * s;
    beam(S, M, [0, th - 0.3 * s, 0], [ex, ey, ez], 0.14 * s, 0.14 * s, bark);
    // 겨울에 드러나는 가는 가지: 위로 뻗었다가 늘어짐
    const ox = ex + Math.cos(a) * 0.9 * s, oz = ez + Math.sin(a) * 0.9 * s;
    beam(S, M, [ex, ey, ez], [ox, ey + 0.35 * s, oz], 0.05 * s, 0.05 * s, shade(bark, 1.1), 0);
    beam(S, M, [ox, ey + 0.35 * s, oz], [ox + Math.cos(a) * 0.3 * s, ey - 1.6 * s, oz + Math.sin(a) * 0.3 * s], 0.025 * s, 0.025 * s, shade(bark, 1.2), 0);
  }
  const top = th + 1.0 * s;
  const hue0 = 0.6 + r.next() * 0.4;
  F.dome(2.3 * s, 8, 3, mul(M, T(0, top - 0.2 * s, 0, 0, 0, 0, 1, 0.55, 1)), { color: leafCol(1, r.next(), hue0), noise: 0.07 });
  F.sphere(2.3 * s, 8, 2, mul(M, T(0, top - 0.2 * s, 0, 0, 0, 0, 1, 0.12, 1)), { color: leafCol(0.85, r.next(), hue0) });
  // 늘어진 가지 (거꾸로 된 원뿔 커튼)
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r.next() * 0.3;
    const rr = (1.4 + r.next() * 0.6) * s;
    const hh = (2.3 + r.next() * 1.0) * s;
    F.cone(0.55 * s, hh, 5, mul(M, T(Math.cos(a) * rr, top - 0.3 * s - hh / 2, Math.sin(a) * rr, Math.PI, a, 0)), { color: leafCol(0.85 + r.next() * 0.25, r.next(), Math.min(1, hue0 + r.next() * 0.3)), noise: 0.06 }, true);
  }
  return { footprint: [0.6, 0.6], height: top + 1.1 * s };
}

function pTreeZelkova(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const S = ctx.std;
  const F = ctx.foliage;
  const r = ctx.rng;
  const s = treeScale(ctx, p) * 1.1;
  const bark = '#6a5a48';
  const th = 3.2 * s;
  S.cylinder(0.42 * s, 0.6 * s, th, 7, mul(M, T(0, th / 2, 0)), { color: bark, noise: 0.07, shadeBottom: 0.2 }, true);
  S.cone(0.95 * s, 0.6 * s, 7, mul(M, T(0, 0.3 * s, 0)), { color: shade(bark, 0.9) }, true);
  const crowns: [number, number, number, number][] = [[0, th + 2.6 * s, 0, 3.0 * s]];
  // 가운데 줄기 연장 (겨울 맨가지)
  beam(S, M, [0, th - 0.2 * s, 0], [0.2 * s, th + 3.4 * s, -0.1 * s], 0.24 * s, 0.24 * s, bark);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + r.next() * 0.6;
    const ex = Math.cos(a) * 2.4 * s, ez = Math.sin(a) * 2.4 * s, ey = th + 1.8 * s + r.next() * 0.8 * s;
    const bx = ex * 0.7, by = ey - 0.4 * s, bz = ez * 0.7;
    beam(S, M, [0, th - 0.2 * s, 0], [bx, by, bz], 0.26 * s, 0.26 * s, bark);
    // 잔가지 2개 (잎이 지면 보임)
    for (let k = 0; k < 2; k++) {
      const b = a + (k - 0.5) * 0.9;
      beam(S, M, [bx, by, bz], [bx + Math.cos(b) * 1.4 * s, by + (1.1 + r.next() * 0.6) * s, bz + Math.sin(b) * 1.4 * s], 0.09 * s, 0.09 * s, shade(bark, 1.08), 0);
    }
    crowns.push([ex, ey, ez, (2.0 + r.next() * 0.5) * s]);
  }
  for (const [x, y, z, rad] of crowns) {
    F.sphere(rad, 7, 4, mul(M, T(x, y, z, 0, r.next() * 3, 0, 1, 0.78, 1)), { color: leafCol(0.85 + r.next() * 0.25, r.next(), r.next()), noise: 0.08, shadeBottom: 0.4 });
  }
  return { footprint: [1, 1], height: th + 5.2 * s };
}

function pLantern(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  S.boxUp(0.1, 2.0, 0.1, mul(M, T(0, 0, 0)), { color: WOOD_D(), shadeBottom: 0.2 });
  S.boxUp(0.3, 0.15, 0.3, mul(M, T(0, 0, 0)), { color: pal('stone', '#9a958b') });
  beam(S, M, [0, 1.95, 0], [0, 1.95, 0.45], 0.06, 0.06, WOOD_D());
  chorong(ctx, M, 0, 1.92, 0.4, { light: true });
  ctx.col(M, [0, 1.0, 0], [0.12, 1.0, 0.12], null, 'solid');
  return { footprint: [0.4, 0.9], height: 2.0, noAutoCollider: true };
}

function pBanner(ctx: Ctx, M: M4): PropOut {
  jumakBanner(ctx, M, 0, 0, 4.6, true);
  return { footprint: [1.3, 0.3], height: 4.6, noAutoCollider: true };
}

function pBell(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const wood = WOOD_D();
  const fh = 2.3;
  for (const sx of [1, -1]) {
    S.boxUp(0.16, fh, 0.16, mul(M, T(sx * 0.85, 0, 0)), { color: wood, shadeBottom: 0.2 });
    S.boxUp(0.3, 0.12, 0.6, mul(M, T(sx * 0.85, 0, 0)), { color: wood });
    ctx.col(M, [sx * 0.85, fh / 2, 0], [0.1, fh / 2, 0.1], null, 'solid');
  }
  S.boxUp(2.0, 0.16, 0.18, mul(M, T(0, fh, 0)), { color: wood });
  const bh = 1.3;
  ctx.metal.add(bellGeo(bh, 0.5, 12), mul(M, T(0, fh - 0.12 - bh, 0)), { color: pal('bronze', '#4f5d4f'), noise: 0.03 });
  ctx.metal.box(0.14, 0.14, 0.3, mul(M, T(0, fh - 0.06, 0)), { color: shade(pal('bronze', '#4f5d4f'), 0.85) });
  return { footprint: [2.0, 0.6], height: fh + 0.16, noAutoCollider: true };
}

function pPickup(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const cloth = r.pick([pal('indigo', '#25405c'), '#8b2f2f', '#5a6b3a', '#7a5a3a']);
  S.sphere(0.22, 6, 4, mul(M, T(0, 0.15, 0, 0, r.next() * 3, 0, 1.25, 0.7, 1)), { color: cloth, noise: 0.06 });
  S.sphere(0.07, 5, 3, mul(M, T(0, 0.31, 0)), { color: shade(cloth, 0.8) });
  for (const s of [1, -1]) S.cone(0.06, 0.14, 4, mul(M, T(s * 0.08, 0.34, 0, 0, 0, -s * 0.9)), { color: shade(cloth, 0.85) });
  ctx.lantern.torus(0.5, 0.03, 3, 16, mul(M, T(0, 0.03, 0, Math.PI / 2, 0, 0)), { color: '#ffd27a', noise: 0 });
  return { footprint: [1.0, 1.0], height: 0.4, noAutoCollider: true };
}

// ───────────────────────── M2 소품: 장터·놀이판·생활 ─────────────────────────

/** 양면 삼각형 목록 (천처럼 위아래 모두 보임) */
function twoSided(S: Ctx['std'], M: M4, v: number[], color: string, noise = 0.04): void {
  S.tris(v, M, { color, noise });
  const r: number[] = [];
  for (let i = 0; i < v.length; i += 9) r.push(v[i], v[i + 1], v[i + 2], v[i + 6], v[i + 7], v[i + 8], v[i + 3], v[i + 4], v[i + 5]);
  S.tris(r, M, { color: shade(color, 0.8), noise });
}

/** 차일 천막: 네 기둥 위 흰 무명 천 (가운데가 살짝 솟은 지붕) + 늘어진 단 + 당김줄 */
function pTent(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const wood = WOOD();
  const cloth = '#efeadb';
  const hw = 2.0, ph = 2.6, top = 2.95;
  for (const a of [-1, 1]) for (const b of [-1, 1]) {
    S.cylinder(0.04, 0.05, ph, 5, mul(M, T(a * hw, ph / 2, b * hw)), { color: shade(wood, 0.95), shadeBottom: 0.2 }, true);
    // 당김줄 + 말뚝
    beam(S, M, [a * hw, ph - 0.05, b * hw], [a * (hw + 0.9), 0.02, b * (hw + 0.9)], 0.015, 0.015, '#8a7a5a', 0);
    S.boxUp(0.05, 0.18, 0.05, mul(M, T(a * (hw + 0.92), -0.06, b * (hw + 0.92))), { color: WOOD_D() });
  }
  const e = hw + 0.12;
  const c: [number, number, number][] = [[-e, ph, -e], [e, ph, -e], [e, ph, e], [-e, ph, e]];
  const apex: [number, number, number] = [0, top, 0];
  const v: number[] = [];
  for (let i = 0; i < 4; i++) {
    const p0 = c[i], p1 = c[(i + 1) % 4];
    // 바깥(위)을 보도록: apex → p1 → p0
    v.push(...apex, ...p1, ...p0);
  }
  twoSided(S, M, v, cloth, 0.03);
  // 늘어진 단 (청색 테두리)
  const ind = pal('indigo', '#25405c');
  for (let i = 0; i < 4; i++) {
    const yaw = (i * Math.PI) / 2;
    const L = mul(M, T(0, 0, 0, 0, yaw, 0));
    S.box(e * 2, 0.28, 0.015, mul(L, T(0, ph - 0.12, e)), { color: cloth, noise: 0.03 });
    S.box(e * 2, 0.05, 0.02, mul(L, T(0, ph - 0.27, e)), { color: ind, noise: 0 });
  }
  return { footprint: [4.2, 4.2], height: top, noAutoCollider: true };
}

/** 멍석: 짚으로 엮은 직사각 자리 (골 무늬) — 원점 바닥 */
function strawMat(S: Ctx['std'], M: M4, w: number, d: number, r: Ctx['rng']): number {
  const th = pal('thatch', '#c2a160');
  const h = 0.025;
  S.boxUp(w, h, d, M, { color: shade(th, 0.92), noise: 0.06 });
  const n = Math.round(d / 0.12);
  for (let i = 0; i < n; i++) {
    const z = -d / 2 + (i + 0.5) * (d / n);
    S.box(w - 0.02, 0.006, 0.035, mul(M, T(0, h + 0.002, z)), { color: shade(th, 0.72 + r.next() * 0.12), noise: 0 });
  }
  S.box(w + 0.03, 0.03, 0.05, mul(M, T(0, h * 0.6, d / 2)), { color: shade(th, 0.65), noise: 0.04 });
  S.box(w + 0.03, 0.03, 0.05, mul(M, T(0, h * 0.6, -d / 2)), { color: shade(th, 0.65), noise: 0.04 });
  return h + 0.006;
}

function coinStack(S: Ctx['std'], M: M4, x: number, y: number, z: number, n: number): void {
  const bronze = '#7a6a3a';
  for (let k = 0; k < n; k++) S.cylinder(0.022, 0.022, 0.006, 6, mul(M, T(x + (k % 2) * 0.002, y + 0.003 + k * 0.0065, z)), { color: shade(bronze, 0.9 + (k % 3) * 0.08), noise: 0.02 });
}

/** 투전판: 멍석 위에 흩어진 투전 패 + 엽전 꾸러미 */
function pTujeonMat(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const top = strawMat(S, M, 1.8, 1.4, r);
  // 투전 패: 길쭉한 기름종이 (가장자리 검은 띠)
  for (let i = 0; i < 16; i++) {
    const x = (r.next() - 0.5) * 1.3, z = (r.next() - 0.5) * 0.95;
    const yaw = r.next() * Math.PI;
    const L = mul(M, T(x, top + 0.002 + (i % 3) * 0.002, z, 0, yaw, 0));
    S.box(0.026, 0.003, 0.13, L, { color: '#ece2c4', noise: 0.03 });
    S.box(0.027, 0.004, 0.02, mul(L, T(0, 0, 0.052)), { color: '#2a2018', noise: 0 });
  }
  // 엎어 놓은 패 더미 2
  for (const [x, z] of [[-0.55, 0.42], [0.6, -0.4]] as [number, number][]) S.box(0.03, 0.03, 0.135, mul(M, T(x, top + 0.015, z, 0, r.next(), 0)), { color: '#d8c9a0', noise: 0.02 });
  // 엽전 쌓기 + 꿰미
  coinStack(S, M, 0.2, top, 0.35, 6);
  coinStack(S, M, -0.3, top, -0.3, 4);
  coinStack(S, M, 0.45, top, 0.1, 9);
  coinStack(S, M, -0.1, top, 0.05, 3);
  S.torus(0.09, 0.016, 3, 10, mul(M, T(-0.6, top + 0.012, -0.15, Math.PI / 2, 0, 0)), { color: '#6f6033', noise: 0.03 });
  // 술잔·담뱃대
  S.cylinder(0.035, 0.025, 0.04, 6, mul(M, T(0.7, top + 0.02, 0.5)), { color: '#e8e2d2', noise: 0.02 });
  S.cylinder(0.007, 0.007, 0.5, 4, mul(M, T(-0.2, top + 0.01, 0.55, 0, 0.4, Math.PI / 2)), { color: '#3a2a1a', noise: 0 });
  return { footprint: [1.8, 1.4], height: 0.08, noAutoCollider: true };
}

/** 윷판: 멍석 + 말판(29밭을 그린 천) + 윷가락 4 + 말 */
function pYutMat(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const top = strawMat(S, M, 1.8, 1.8, r);
  // 말판 천 (왼쪽 뒤)
  const bx = -0.35, bz = -0.3, bw = 0.8;
  S.boxUp(bw, 0.004, bw, mul(M, T(bx, top, bz)), { color: '#efe6cc', noise: 0.02 });
  const y = top + 0.005;
  const ink = '#1d1712';
  const h = bw * 0.42;
  // 테두리 4변 + 대각선 2
  for (const [x0, z0, x1, z1] of [[-h, -h, h, -h], [h, -h, h, h], [h, h, -h, h], [-h, h, -h, -h], [-h, -h, h, h], [h, -h, -h, h]] as [number, number, number, number][]) {
    const dx = x1 - x0, dz = z1 - z0;
    S.box(Math.hypot(dx, dz), 0.002, 0.008, mul(M, T(bx + (x0 + x1) / 2, y, bz + (z0 + z1) / 2, 0, -Math.atan2(dz, dx), 0)), { color: ink, noise: 0 });
  }
  // 29밭: 변마다 6점(모서리 공유) 20 + 대각선 8 + 가운데 1
  const dot = (x: number, z: number, big: boolean): void => {
    S.cylinder(big ? 0.028 : 0.018, big ? 0.028 : 0.018, 0.003, 6, mul(M, T(bx + x, y + 0.001, bz + z)), { color: big ? '#8b2f2f' : ink, noise: 0 });
  };
  for (let i = 0; i < 5; i++) {
    const t = -h + (2 * h * i) / 5;
    dot(t, -h, i === 0);
    dot(h, t, i === 0);
    dot(-t, h, i === 0);
    dot(-h, -t, i === 0);
  }
  for (const f of [1 / 3, 2 / 3]) for (const sx of [-1, 1]) for (const sz of [-1, 1]) dot(sx * h * f, sz * h * f, false);
  dot(0, 0, true);
  // 말 (흰·검 바둑돌 모양)
  for (let i = 0; i < 4; i++) S.cylinder(0.025, 0.025, 0.014, 6, mul(M, T(bx + 0.45, y + 0.007, bz - 0.25 + i * 0.07)), { color: i < 2 ? '#f2efe6' : '#1e1c1a', noise: 0.02 });
  // 윷가락 4: 반달 단면 (등 = 짙은 껍질, 배 = 흰 속살)
  for (let i = 0; i < 4; i++) {
    const x = 0.35 + (r.next() - 0.5) * 0.5, z = 0.3 + (r.next() - 0.5) * 0.6;
    const flat = r.chance(0.5);
    const L = mul(M, T(x, top + 0.015, z, 0, r.next() * Math.PI, flat ? 0 : Math.PI));
    S.box(0.045, 0.012, 0.2, mul(L, T(0, -0.004, 0)), { color: '#efe7d2', noise: 0.02 });
    S.cylinder(0.022, 0.022, 0.2, 5, mul(L, T(0, 0.002, 0, Math.PI / 2, 0, 0, 1, 1, 0.55)), { color: '#7a5634', noise: 0.03 });
  }
  return { footprint: [1.8, 1.8], height: 0.06, noAutoCollider: true };
}

/** 씨름판: 지름 7 m 모래 원 + 짚 새끼 테두리 (평평, 충돌 없음) */
function pSsireumRing(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const R = 3.5;
  const sand = '#d9c79a';
  S.cylinder(R, R + 0.12, 0.05, 24, mul(M, T(0, 0.025, 0)), { color: sand, noise: 0.05 });
  S.cylinder(R * 0.45, R * 0.45, 0.004, 12, mul(M, T(0, 0.052, 0)), { color: shade(sand, 1.06), noise: 0.04 });
  S.torus(R, 0.07, 3, 28, mul(M, T(0, 0.06, 0, Math.PI / 2, 0, 0)), { color: shade(pal('thatch', '#c2a160'), 0.8), noise: 0.08 });
  return { footprint: [7.2, 7.2], height: 0.12, noAutoCollider: true };
}

/** 빨랫줄: 기둥 둘(3.5 m) + 처진 줄 + 도포·저고리·갓 */
function pClothesline(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const wood = WOOD();
  const half = 1.75, ph = 1.95;
  for (const sx of [-1, 1]) {
    S.cylinder(0.045, 0.06, ph, 5, mul(M, T(sx * half, ph / 2, 0)), { color: shade(wood, 0.9), shadeBottom: 0.2 }, true);
    // Y자 갈래
    for (const k of [-1, 1]) beam(S, M, [sx * half, ph - 0.05, 0], [sx * half + k * 0.1, ph + 0.15, 0], 0.035, 0.035, shade(wood, 0.85));
    ctx.col(M, [sx * half, ph / 2, 0], [0.07, ph / 2, 0.07], null, 'solid');
  }
  // 처진 줄: 6토막
  const sag = 0.18, ry = ph + 0.05;
  const ropeY = (x: number): number => ry - sag * (1 - (x / half) * (x / half));
  const n = 6;
  for (let i = 0; i < n; i++) {
    const x0 = -half + (2 * half * i) / n, x1 = -half + (2 * half * (i + 1)) / n;
    beam(S, M, [x0, ropeY(x0), 0], [x1, ropeY(x1), 0], 0.012, 0.012, '#9a8a66', 0);
  }
  // 도포 (흰 긴 옷, 소매를 펼쳐 넘김)
  const robeC = '#eef0ea';
  let x = -1.0;
  let y = ropeY(x);
  S.box(0.9, 0.05, 0.05, mul(M, T(x, y - 0.03, 0)), { color: robeC, noise: 0.03 });
  S.box(0.5, 1.05, 0.03, mul(M, T(x, y - 0.56, 0)), { color: robeC, noise: 0.04, shadeBottom: 0.1 });
  for (const sx of [-1, 1]) S.box(0.22, 0.38, 0.03, mul(M, T(x + sx * 0.36, y - 0.22, 0, 0, 0, sx * 0.12)), { color: shade(robeC, 0.96), noise: 0.04 });
  // 저고리 (쪽빛, 짧음)
  x = 0.15;
  y = ropeY(x);
  const jc = r.pick([pal('indigo', '#25405c'), '#7a8a9a', '#e3d9bf']);
  S.box(0.42, 0.34, 0.03, mul(M, T(x, y - 0.2, 0)), { color: jc, noise: 0.04 });
  for (const sx of [-1, 1]) S.box(0.24, 0.13, 0.03, mul(M, T(x + sx * 0.3, y - 0.08, 0)), { color: jc, noise: 0.04 });
  S.box(0.03, 0.18, 0.035, mul(M, T(x - 0.04, y - 0.22, 0.01, 0, 0, 0.6)), { color: '#f2efe6', noise: 0 });
  // 바지 (흰 무명)
  x = 0.85;
  y = ropeY(x);
  for (const sx of [-1, 1]) S.box(0.2, 0.62, 0.03, mul(M, T(x + sx * 0.11, y - 0.33, 0, 0, 0, sx * 0.04)), { color: '#e6e0cf', noise: 0.04 });
  // 집게처럼 걸어 둔 갓 (기둥 갈래 위)
  const gx = half - 0.02, gy = ph + 0.1;
  S.cylinder(0.24, 0.24, 0.008, 12, mul(M, T(gx, gy, 0.1, 1.2, 0, 0)), { color: '#141414', noise: 0.02 });
  S.cylinder(0.07, 0.082, 0.13, 8, mul(M, T(gx, gy - 0.065 * Math.sin(1.2), 0.1 + 0.065 * Math.cos(1.2), 1.2, 0, 0)), { color: '#141414', noise: 0.02 });
  return { footprint: [3.7, 0.4], height: ph + 0.2, noAutoCollider: true };
}

/** 가게 깃발: 장대 + 가로 팔 + 글자 천 (params.text 또는 procedural.text, 기본 '의') */
function pShopSign(ctx: Ctx, M: M4, text: string): PropOut {
  const S = ctx.std;
  const wood = WOOD();
  const poleH = 3.6;
  S.boxUp(0.32, 0.16, 0.32, M, { color: pal('stone', '#9a958b'), noise: 0.08 });
  S.cylinder(0.045, 0.065, poleH, 6, mul(M, T(0, poleH / 2, 0)), { color: shade(wood, 0.9), shadeBottom: 0.2 }, true);
  beam(S, M, [0.04, poleH - 0.15, 0], [-0.95, poleH - 0.1, 0], 0.05, 0.05, shade(wood, 0.8));
  S.box(0.74, 0.045, 0.045, mul(M, T(-0.55, poleH - 0.2, 0)), { color: shade(wood, 0.7) });
  const mat = bannerMaterial(text);
  const aspect = (mat.userData.aspect as number) || 0.45;
  const bw = 0.66;
  const bh = Math.min(1.8, bw / aspect);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), mat);
  mul(M, T(-0.55, poleH - 0.22 - bh / 2, 0, 0, 0, 0.025)).decompose(mesh.position, mesh.quaternion, mesh.scale);
  mesh.name = `shop_sign_${text}`;
  mesh.userData.batchable = false;
  mesh.castShadow = true;
  ctx.extra.push(mesh);
  // 아래 술 (붉은 끈)
  S.box(0.02, 0.22, 0.01, mul(M, T(-0.55 - bw * 0.3, poleH - 0.22 - bh - 0.1, 0)), { color: '#a8322a', noise: 0 });
  S.box(0.02, 0.22, 0.01, mul(M, T(-0.55 + bw * 0.3, poleH - 0.22 - bh - 0.1, 0)), { color: '#a8322a', noise: 0 });
  ctx.col(M, [0, poleH / 2, 0], [0.12, poleH / 2, 0.12], null, 'solid');
  return { footprint: [1.1, 0.35], height: poleH, noAutoCollider: true };
}

/** 북: 붉은 통에 흰 가죽, 나무 받침대 위에 비스듬히 (북면 = +Z) */
function pDrum(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const wood = WOOD_D();
  const red = pal('dancheongRed', '#9b3a2a');
  const cy = 0.72, R = 0.33, L = 0.42;
  for (const sx of [-1, 1]) {
    beam(S, M, [sx * 0.42, 0, 0.22], [sx * 0.3, cy + 0.15, 0], 0.05, 0.05, wood);
    beam(S, M, [sx * 0.42, 0, -0.22], [sx * 0.3, cy + 0.15, 0], 0.05, 0.05, wood);
  }
  S.box(0.66, 0.05, 0.05, mul(M, T(0, cy - 0.2, 0)), { color: wood });
  const D = mul(M, T(0, cy, 0, Math.PI / 2 - 0.25, 0, 0));
  S.cylinder(R, R, L * 0.7, 12, D, { color: red, noise: 0.04 });
  S.cylinder(R * 0.92, R, L * 0.15, 12, mul(D, T(0, L * 0.42, 0)), { color: shade(red, 0.92), noise: 0.03 });
  S.cylinder(R, R * 0.92, L * 0.15, 12, mul(D, T(0, -L * 0.42, 0)), { color: shade(red, 0.92), noise: 0.03 });
  S.cylinder(R * 0.93, R * 0.93, 0.012, 12, mul(D, T(0, L / 2 + 0.006, 0)), { color: '#ece2c8', noise: 0.02 });
  S.cylinder(R * 0.93, R * 0.93, 0.012, 12, mul(D, T(0, -L / 2 - 0.006, 0)), { color: '#ece2c8', noise: 0.02 });
  // 태극 비슷한 북면 무늬 (청·홍 반원)
  S.cylinder(R * 0.38, R * 0.38, 0.004, 8, mul(D, T(0.04, L / 2 + 0.014, 0)), { color: '#2b4a8a', noise: 0 });
  S.cylinder(R * 0.38, R * 0.38, 0.004, 8, mul(D, T(-0.04, L / 2 + 0.016, 0.02)), { color: '#b8322a', noise: 0 });
  // 징 박은 테
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    S.box(0.02, 0.02, 0.02, mul(D, T(Math.cos(a) * R * 0.98, L * 0.34, Math.sin(a) * R * 0.98)), { color: '#c9a54a', noise: 0 });
  }
  // 북채 2
  for (const sx of [-1, 1]) S.cylinder(0.012, 0.016, 0.36, 4, mul(M, T(sx * 0.12, 0.02, 0.45, 0, sx * 0.3, Math.PI / 2)), { color: '#6b4a2b', noise: 0 });
  return { footprint: [0.9, 0.6], height: cy + R, noAutoCollider: true };
}

/** 장구: 가운데가 잘록한 통 + 큰 가죽면 두 개 + 붉은 조임줄, 짚방석 위에 누움 (축 = X) */
function pJanggu(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  strawMat(S, mul(M, T(0, 0, 0)), 0.8, 0.5, r);
  const cy = 0.24;
  const A = mul(M, T(0, cy, 0, 0, 0, Math.PI / 2));
  const body = '#8a2a22';
  const hy = 0.27;
  S.cylinder(0.05, 0.16, 0.2, 10, mul(A, T(0, hy - 0.1 - 0.02, 0)), { color: body, noise: 0.04 });
  S.cylinder(0.16, 0.05, 0.2, 10, mul(A, T(0, -hy + 0.1 + 0.02, 0)), { color: body, noise: 0.04 });
  S.cylinder(0.05, 0.05, 0.1, 8, A, { color: shade(body, 0.85), noise: 0.03 });
  for (const sy of [-1, 1]) {
    S.cylinder(0.22, 0.22, 0.03, 12, mul(A, T(0, sy * hy, 0)), { color: '#f0e6cc', noise: 0.02 });
    S.torus(0.215, 0.012, 3, 12, mul(A, T(0, sy * (hy + 0.016), 0, Math.PI / 2, 0, 0)), { color: '#b8322a', noise: 0 });
  }
  // 지그재그 조임줄
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const a2 = ((k + 0.5) / 8) * Math.PI * 2;
    beam(S, A, [Math.cos(a) * 0.21, hy, Math.sin(a) * 0.21], [Math.cos(a2) * 0.21, -hy, Math.sin(a2) * 0.21], 0.008, 0.008, '#c23a2a', 0);
  }
  // 채 (열채·궁채)
  S.cylinder(0.006, 0.006, 0.36, 4, mul(M, T(0.05, 0.03, 0.2, 0, 0.3, Math.PI / 2)), { color: '#c9b48a', noise: 0 });
  S.sphere(0.022, 5, 3, mul(M, T(-0.12, 0.04, 0.24)), { color: '#5a3a22', noise: 0 });
  S.cylinder(0.005, 0.005, 0.3, 4, mul(M, T(-0.12 + 0.15, 0.04, 0.24 - 0.02, 0, 0.1, Math.PI / 2)), { color: '#c9b48a', noise: 0 });
  return { footprint: [0.8, 0.5], height: cy + 0.22, noAutoCollider: true };
}

/** 쌀가마니 1개: 0.8(X)×0.45(Y)×0.5(Z), 원점 = 바닥 중심. 달구지 cargoSlots 에 그대로 놓음 */
function pCargoSack(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const th = pal('thatch', '#c2a160');
  S.cylinder(0.25, 0.25, 0.72, 8, mul(M, T(0, 0.225, 0, 0, 0, Math.PI / 2, 0.9, 1, 1)), { color: shade(th, 0.95), noise: 0.07 });
  for (const sx of [-1, 1]) S.cylinder(0.2, 0.25, 0.05, 8, mul(M, T(sx * 0.385, 0.225, 0, 0, 0, -sx * Math.PI / 2, 0.9, 1, 1)), { color: shade(th, 0.8), noise: 0.05 });
  for (const x of [-0.22, 0, 0.22]) S.torus(0.24, 0.014, 3, 10, mul(M, T(x, 0.225, 0, 0, Math.PI / 2, 0, 1, 0.88, 1)), { color: shade(th, 0.55), noise: 0 });
  return { footprint: [0.8, 0.5], height: 0.45 };
}


// ───────────────────────── M3 소품 ─────────────────────────

/** 조금 휘날리는 깃발 천 (원점 = 깃대 쪽 위 모서리, +X 로 뻗고 -Y 로 내려옴). 공유 지오메트리 */
const flagGeoCache = new Map<string, THREE.BufferGeometry>();
function flagGeo(w: number, h: number, wave: number): THREE.BufferGeometry {
  const key = `${w}|${h}|${wave}`;
  let g = flagGeoCache.get(key);
  if (!g) {
    g = new THREE.PlaneGeometry(w, h, 6, 1);
    g.translate(w / 2, -h / 2, 0);
    const P = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i);
      const t = x / w;
      P.setZ(i, Math.sin(t * Math.PI * 1.6) * wave * t);
      P.setY(i, P.getY(i) - t * t * h * 0.06);
    }
    g.computeVertexNormals();
    g.userData.shared = true;
    flagGeoCache.set(key, g);
  }
  return g;
}

function hexOr(v: unknown, fallback: string): string {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : fallback;
}

/**
 * 세력 깃발: 돌 받침 + 높은 장대 + 큰 깃발 천 (params.color '#rrggbb', params.text 1~2자).
 * root.userData.setBanner(color, text) 로 제자리에서 다시 칠함 (거점 주인이 바뀔 때).
 */
function pTurfBanner(ctx: Ctx, M: M4, p: AssetParams, entry: AssetManifestEntry): PropOut {
  const S = ctx.std;
  const wood = WOOD_D();
  const poleH = 6.2;
  const color = hexOr(p.color, hexOr(entry.procedural.color, '#b83227'));
  const text = typeof p.text === 'string' && p.text ? p.text : typeof entry.procedural.text === 'string' ? entry.procedural.text : '검';
  // 받침: 돌 두 덩이 + 쐐기
  S.boxUp(0.7, 0.32, 0.7, M, { color: pal('stone', '#9a958b'), noise: 0.1, shadeBottom: 0.3 });
  S.boxUp(0.42, 0.16, 0.42, mul(M, T(0, 0.32, 0)), { color: shade(pal('stone', '#9a958b'), 0.9), noise: 0.08 });
  for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) beam(S, M, [Math.sin(a) * 0.32, 0.3, Math.cos(a) * 0.32], [Math.sin(a) * 0.07, 0.9, Math.cos(a) * 0.07], 0.05, 0.05, shade(wood, 1.1));
  // 장대 + 창끝 + 붉은 상모
  S.cylinder(0.05, 0.075, poleH, 6, mul(M, T(0, poleH / 2, 0)), { color: wood, shadeBottom: 0.15 }, true);
  S.cone(0.05, 0.28, 4, mul(M, T(0, poleH + 0.14, 0)), { color: '#8a8a86', noise: 0 });
  S.cone(0.11, 0.18, 6, mul(M, T(0, poleH - 0.02, 0, Math.PI, 0, 0)), { color: '#a8322a', noise: 0.05 });
  // 깃발 고리
  for (const y of [poleH - 0.3, poleH - 1.15, poleH - 2.0]) S.torus(0.075, 0.015, 3, 8, mul(M, T(0, y, 0, Math.PI / 2, 0, 0)), { color: shade(wood, 0.7), noise: 0 });
  const flag = createTurfFlag(color, text);
  const fw = 1.45, fh = 1.95;
  const mesh = new THREE.Mesh(flagGeo(fw, fh, 0.14), flag.material);
  mul(M, T(0.05, poleH - 0.25, 0)).decompose(mesh.position, mesh.quaternion, mesh.scale);
  mesh.name = 'turf_flag';
  mesh.userData.batchable = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  ctx.extra.push(mesh);
  ctx.col(M, [0, 0.24, 0], [0.36, 0.24, 0.36], null, 'solid');
  ctx.col(M, [0, poleH / 2, 0], [0.09, poleH / 2, 0.09], null, 'solid');
  ctx.post.push((root) => {
    root.userData.bannerColor = color;
    root.userData.bannerText = text;
    root.userData.setBanner = (c: string, t: string): void => {
      const cc = hexOr(c, root.userData.bannerColor as string);
      const tt = typeof t === 'string' && t ? t : (root.userData.bannerText as string);
      flag.redraw(cc, tt);
      root.userData.bannerColor = cc;
      root.userData.bannerText = tt;
    };
    root.userData.disposeBanner = (): void => flag.dispose();
  });
  return { footprint: [0.7, 0.7], height: poleH + 0.3, noAutoCollider: true };
}

/** 세곡 조운 깃발: 수레에 꽂는 짧은 깃대 + 누런 '조' 깃발 (원점 = 깃대 밑동) */
function pSegokFlag(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const S = ctx.std;
  const poleH = 2.3;
  const text = typeof p.text === 'string' && p.text ? p.text : '조';
  S.cylinder(0.025, 0.035, poleH, 5, mul(M, T(0, poleH / 2, 0)), { color: WOOD(), shadeBottom: 0.1 }, true);
  S.cone(0.03, 0.14, 4, mul(M, T(0, poleH + 0.07, 0)), { color: '#8a8a86', noise: 0 });
  S.sphere(0.05, 5, 3, mul(M, T(0, poleH - 0.04, 0)), { color: '#a8322a', noise: 0 });
  const mat = convoyFlagMaterial(text);
  const fw = 0.62, fh = 0.88;
  const mesh = new THREE.Mesh(flagGeo(fw, fh, 0.07), mat);
  mul(M, T(0.03, poleH - 0.1, 0)).decompose(mesh.position, mesh.quaternion, mesh.scale);
  mesh.name = 'segok_flag';
  mesh.userData.batchable = false;
  mesh.castShadow = true;
  ctx.extra.push(mesh);
  return { footprint: [0.1, 0.1], height: poleH + 0.14, noAutoCollider: true };
}

/** 채빙한 얼음 덩이 (약 0.9×0.45×0.6 m, 날이 선 반투명 직육면체 + 톱 자국) */
function pIceBlock(ctx: Ctx, M: M4): PropOut {
  const I = ctx.ice;
  const r = ctx.rng;
  const w = 0.9 + r.next() * 0.1, h = 0.45, d = 0.6;
  I.boxUp(w, h, d, mul(M, T(0, 0, 0, 0, (r.next() - 0.5) * 0.08, 0)), { color: '#bfe0f0', noise: 0.06, shadeBottom: 0.25, shadeTop: 0.1 });
  // 깎인 모서리 (위 앞뒤)
  for (const sz of [-1, 1]) I.box(w * 0.98, 0.06, 0.08, mul(M, T(0, h - 0.02, sz * (d / 2 - 0.02), sz * 0.6, 0, 0)), { color: '#d8eef8', noise: 0.04 });
  // 톱 자국 (짙은 줄)
  ctx.std.box(w * 1.002, 0.012, d * 1.002, mul(M, T(0, h * 0.55, 0)), { color: '#8fb4c8', noise: 0 });
  return { footprint: [w, d], height: h };
}

/** 작은 눈 무더기 (치운 눈 · 길가 눈더미). 원점 = 바닥 중심 */
function pSnowPile(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const k = num(p.scale, 0.8 + r.next() * 0.5);
  const snow = '#e9eef4';
  S.dome(0.85 * k, 7, 3, mul(M, T(0, -0.05, 0, 0, r.next() * 3, 0, 1.15, 0.55, 0.9)), { color: snow, noise: 0.04, shadeBottom: 0.25 });
  for (let i = 0; i < 3; i++) {
    const a = r.next() * Math.PI * 2;
    S.dome((0.3 + r.next() * 0.2) * k, 6, 2, mul(M, T(Math.cos(a) * 0.65 * k, -0.03, Math.sin(a) * 0.5 * k, 0, a, 0, 1, 0.6, 1)), { color: shade(snow, 0.97), noise: 0.04, shadeBottom: 0.2 });
  }
  return { footprint: [1.9 * k, 1.5 * k], height: 0.45 * k, noAutoCollider: true };
}

/** 눈 위 발자국 한 개 (앞꿈치·뒤꿈치 두 타원, 길이 ≈ 0.3 m, +Z = 진행 방향). 대량 배치는 getFx('fx_footprint') 를 InstancedMesh 로 */
function pFootprint(ctx: Ctx): PropOut {
  const r = footprintResource();
  const mesh = new THREE.Mesh(r.geometry, r.material);
  mesh.name = 'footprint';
  mesh.userData.batchable = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 1;
  ctx.extra.push(mesh);
  return { footprint: [0.12, 0.3], height: 0.01, noAutoCollider: true };
}

// ───────────────────────── M4 팔도: 지방 소품·나무 ─────────────────────────

const carvedMatCache = new Map<string, THREE.MeshStandardMaterial>();
/** 나무·돌에 새긴 세로 글씨 (배경 = 바탕색, 글자 = 먹) */
function carvedMaterial(text: string, bg: string, fg = '#1a1410', border = bg): THREE.MeshStandardMaterial {
  const key = `${text}|${bg}|${fg}|${border}`;
  let m = carvedMatCache.get(key);
  if (!m) {
    const tex = hanjaTexture(text, { vertical: true, fg, bg, border, size: 112 });
    m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0 });
    m.name = `carved_${text}`;
    m.userData.aspect = tex.userData.aspect as number;
    carvedMatCache.set(key, m);
  }
  return m;
}

/** 세로 글씨 판 하나 (가로 w 고정, 세로는 글자 비율, 최대 hMax) */
function textStrip(ctx: Ctx, M: M4, mat: THREE.MeshStandardMaterial, w: number, hMax: number, L: M4, name: string): number {
  const aspect = (mat.userData.aspect as number) || 0.3;
  const h = Math.min(hMax, w / aspect);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  mul(M, L).decompose(mesh.position, mesh.quaternion, mesh.scale);
  mesh.name = name;
  mesh.userData.batchable = false;
  mesh.receiveShadow = true;
  ctx.extra.push(mesh);
  return h;
}

/** 장승 한 기둥 (원점 = 바닥 중심, 얼굴 = +Z). 높이 h. 반환 = 글씨 시작 높이 */
function jangseungPost(ctx: Ctx, M: M4, h: number, male: boolean, text: string): void {
  const S = ctx.std;
  const wood = '#7a6248';
  const r = 0.19 * (h / 2.6);
  S.cylinder(r * 0.95, r * 1.08, h, 7, mul(M, T(0, h / 2, 0)), { color: wood, noise: 0.08, shadeBottom: 0.3 }, true);
  const hy = h - r * 2.0;
  // 얼굴 (붉은 칠): 부릅뜬 눈, 주먹코, 드러난 이
  const face = male ? '#a8382a' : '#b8503a';
  S.cylinder(r * 1.12, r * 1.08, r * 2.4, 7, mul(M, T(0, hy, 0)), { color: face, noise: 0.06 }, true);
  for (const sx of [-1, 1]) {
    S.sphere(r * 0.24, 5, 3, mul(M, T(sx * r * 0.42, hy + r * 0.35, r * 1.02, 0, 0, 0, 1, 1, 0.5)), { color: '#ece6d6', noise: 0 });
    S.sphere(r * 0.12, 4, 2, mul(M, T(sx * r * 0.42, hy + r * 0.35, r * 1.13)), { color: '#14110e', noise: 0 });
    S.box(r * 0.5, r * 0.1, r * 0.1, mul(M, T(sx * r * 0.42, hy + r * 0.65, r * 1.03, 0, 0, sx * 0.35)), { color: '#14110e', noise: 0 });
  }
  S.box(r * 0.34, r * 0.5, r * 0.32, mul(M, T(0, hy, r * 1.08)), { color: shade(face, 0.85), noise: 0.04 });
  S.box(r * 0.8, r * 0.2, r * 0.08, mul(M, T(0, hy - r * 0.55, r * 1.1)), { color: '#ece6d6', noise: 0 });
  if (male) {
    // 관모
    S.cylinder(r * 0.8, r * 1.0, r * 1.3, 6, mul(M, T(0, h + r * 0.45, 0)), { color: '#1c1a18', noise: 0.04 });
    S.cylinder(r * 1.5, r * 1.5, r * 0.14, 8, mul(M, T(0, h - r * 0.15, 0)), { color: '#1c1a18', noise: 0.03 });
    for (const sx of [-1, 1]) S.box(r * 0.08, r * 1.2, r * 0.08, mul(M, T(sx * r * 0.85, hy - r * 1.2, r * 0.9)), { color: '#1c1a18', noise: 0 });
  } else {
    S.dome(r * 1.05, 6, 2, mul(M, T(0, h - r * 0.4, 0)), { color: '#1c1a18', noise: 0.04 });
  }
  const mat = carvedMaterial(text, '#d9cdb0', '#1a1410', '#7a6248');
  textStrip(ctx, M, mat, r * 1.1, h * 0.55, T(0, hy - r * 1.6 - Math.min(h * 0.55, r * 1.1 / ((mat.userData.aspect as number) || 0.25)) / 2, r * 1.09), `jangseung_${text}`);
}

function pJangseung(ctx: Ctx, M: M4): PropOut {
  const h = 2.6;
  for (const [sx, male, text] of [[-1, true, '천하대장군'], [1, false, '지하녀장군']] as [number, boolean, string][]) {
    const Mp = mul(M, T(sx * 0.85, 0, 0, 0, -sx * 0.12, 0));
    jangseungPost(ctx, Mp, male ? h : h * 0.92, male, text);
    ctx.std.dome(0.45, 6, 2, mul(Mp, T(0, -0.05, 0, 0, 0, 0, 1, 0.3, 1)), { color: '#8a8478', noise: 0.12 });
    ctx.col(Mp, [0, h / 2, 0], [0.22, h / 2, 0.22], null, 'solid');
  }
  return { footprint: [2.2, 0.6], height: h + 0.4, noAutoCollider: true };
}

function pMilestone(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const text = typeof p.text === 'string' && p.text ? p.text : '십리';
  jangseungPost(ctx, M, 1.45, true, text);
  return { footprint: [0.4, 0.4], height: 1.7 };
}

/** 오색 천 띠 하나 (끈에 매달려 늘어짐) */
const OBANG = ['#e8e2d2', '#b8322a', '#d9b030', '#2b5a9a', '#2e6a40'];

function pSeonangdang(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  // 돌무더기 (서낭 돌탑)
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const sx0 = -1.2;
  S.dome(1.0, 7, 3, mul(M, T(sx0, -0.05, 0, 0, 0, 0, 1, 0.75, 1)), { color: '#8a8478', noise: 0.14, shadeBottom: 0.3 });
  for (let i = 0; i < 16; i++) {
    const a = r.next() * Math.PI * 2;
    const d = r.next() * 0.85;
    const y = 0.7 * (1 - (d / 1.0) ** 2) + 0.05;
    const s = 0.12 + r.next() * 0.12;
    S.add(geo, mul(M, T(sx0 + Math.cos(a) * d, y, Math.sin(a) * d, r.next() * 3, r.next() * 3, 0, s * 1.2, s * 0.8, s)), { color: shade('#8a8478', 0.8 + r.next() * 0.35), noise: 0.1 });
  }
  S.add(geo, mul(M, T(sx0, 0.85, 0, 0.3, 0.5, 0, 0.18, 0.22, 0.16)), { color: '#9a958b', noise: 0.08 });
  geo.dispose();
  ctx.col(M, [sx0, 0.4, 0], [0.9, 0.4, 0.9], null, 'solid');
  // 서낭나무 (늙은 활엽수)
  const tx = 1.0;
  const th = 3.0;
  const bark = '#5d5040';
  S.cylinder(0.3, 0.42, th, 7, mul(M, T(tx, th / 2, 0, 0, 0, 0.05)), { color: bark, noise: 0.08, shadeBottom: 0.2 }, true);
  const crowns: [number, number, number, number][] = [[tx, th + 2.0, 0, 2.4]];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    const ex = tx + Math.cos(a) * 1.9, ez = Math.sin(a) * 1.9, ey = th + 1.3;
    beam(S, M, [tx, th - 0.3, 0], [ex * 0.7 + tx * 0.3, ey, ez * 0.7], 0.2, 0.2, bark);
    crowns.push([ex, ey + 0.3, ez, 1.7]);
  }
  for (const [x, y, z, rad] of crowns) ctx.foliage.sphere(rad, 7, 4, mul(M, T(x, y, z, 0, r.next() * 3, 0, 1, 0.75, 1)), { color: leafCol(0.8 + r.next() * 0.2, r.next(), r.next() * 0.6), noise: 0.08, shadeBottom: 0.4 });
  ctx.col(M, [tx, th / 2, 0], [0.4, th / 2, 0.4], null, 'solid');
  // 금줄 + 오색 천 (줄기에 감은 새끼줄에 매달림)
  S.torus(0.4, 0.035, 4, 10, mul(M, T(tx, 1.7, 0, Math.PI / 2, 0, 0)), { color: '#bfa877', noise: 0.04 });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const c = OBANG[i % 5];
    S.box(0.09, 0.62 + r.next() * 0.3, 0.012, mul(M, T(tx + Math.cos(a) * 0.43, 1.33 - r.next() * 0.08, Math.sin(a) * 0.43, (r.next() - 0.5) * 0.15, -a + Math.PI / 2, (r.next() - 0.5) * 0.12)), { color: c, noise: 0.03 });
  }
  // 가지에 건 천 몇 가닥
  for (let i = 0; i < 6; i++) {
    const a = r.next() * Math.PI * 2;
    S.box(0.08, 0.5, 0.012, mul(M, T(tx + Math.cos(a) * 1.3, th + 0.4, Math.sin(a) * 1.3, 0, a, 0)), { color: OBANG[(i + 2) % 5], noise: 0.03 });
  }
  return { footprint: [4.6, 3.0], height: th + 4.2, noAutoCollider: true };
}

function pDolhareubang(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const ba = '#4a4742';
  const o = { color: ba, noise: 0.16 };
  // 받침돌
  S.cylinder(0.42, 0.46, 0.22, 7, mul(M, T(0, 0.11, 0)), { color: shade(ba, 0.9), noise: 0.15 }, true);
  // 몸통 (길쭉한 기둥)
  S.cylinder(0.27, 0.32, 0.78, 8, mul(M, T(0, 0.61, 0, 0, 0, 0, 1, 1, 0.85)), o, true);
  // 머리
  S.cylinder(0.24, 0.27, 0.42, 8, mul(M, T(0, 1.18, 0.02, 0, 0, 0, 1, 1, 0.9)), o, true);
  // 벙거지 모자 (낮은 둥근 모자 + 챙)
  S.cylinder(0.3, 0.3, 0.05, 9, mul(M, T(0, 1.41, 0.02)), o);
  S.dome(0.24, 7, 3, mul(M, T(0, 1.42, 0.02, 0, 0, 0, 1, 0.9, 1)), o);
  // 부리부리한 눈 (툭 튀어나온 동그란 눈), 큰 코, 다문 입
  for (const sx of [-1, 1]) {
    S.sphere(0.075, 6, 3, mul(M, T(sx * 0.1, 1.26, 0.22, 0, 0, 0, 1, 1, 0.6)), o);
    S.torus(0.075, 0.018, 3, 8, mul(M, T(sx * 0.1, 1.26, 0.235)), { color: shade(ba, 0.75), noise: 0.05 });
  }
  S.cone(0.075, 0.18, 5, mul(M, T(0, 1.14, 0.25, -0.15, 0, 0)), o);
  S.box(0.18, 0.06, 0.06, mul(M, T(0, 1.13, 0.24)), o);
  S.box(0.13, 0.02, 0.02, mul(M, T(0, 1.04, 0.24)), { color: shade(ba, 0.6), noise: 0 });
  // 배 위에 얹은 두 손 (한 손 위, 한 손 아래)
  S.box(0.36, 0.12, 0.08, mul(M, T(0.02, 0.86, 0.27, 0, 0, -0.18)), o);
  S.box(0.34, 0.12, 0.08, mul(M, T(-0.03, 0.66, 0.29, 0, 0, 0.15)), o);
  for (const sx of [-1, 1]) S.box(0.09, 0.45, 0.11, mul(M, T(sx * 0.29, 0.86, 0.12, 0.2, 0, sx * 0.1)), o);
  return { footprint: [0.8, 0.8], height: 1.65 };
}

function pGinsengShade(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const L = Math.max(3, num(p.length, 12));
  const wood = '#7a6248';
  const straw = '#b89a5e';
  const hf = 1.25, hb = 0.85;
  const zf = 0.75, zb = -0.75;
  const n = Math.max(2, Math.round(L / 1.8));
  for (let i = 0; i <= n; i++) {
    const x = -L / 2 + (L * i) / n;
    S.cylinder(0.035, 0.04, hf, 4, mul(M, T(x, hf / 2, zf)), { color: wood, noise: 0.05 }, true);
    S.cylinder(0.035, 0.04, hb, 4, mul(M, T(x, hb / 2, zb)), { color: wood, noise: 0.05 }, true);
  }
  for (const [z, y] of [[zf, hf], [zb, hb]] as [number, number][]) beam(S, M, [-L / 2, y, z], [L / 2, y, z], 0.05, 0.05, wood);
  // 기울어진 이엉 (앞 높고 뒤 낮음 — 볕을 가림)
  const ang = Math.atan2(hf - hb, zf - zb);
  const sl = Math.hypot(hf - hb, zf - zb) + 0.3;
  const seg = Math.max(2, Math.round(L / 1.2));
  for (let k = 0; k < seg; k++) {
    const x = -L / 2 + (L * (k + 0.5)) / seg;
    S.box(L / seg + 0.02, 0.06, sl, mul(M, T(x, (hf + hb) / 2 + 0.04, (zf + zb) / 2, -ang, 0, 0)), { color: shade(straw, 0.9 + r.next() * 0.18), noise: 0.12 });
  }
  // 앞 드리운 짚 자락
  S.box(L, 0.28, 0.03, mul(M, T(0, hf - 0.1, zf + 0.04)), { color: shade(straw, 0.85), noise: 0.12 });
  // 두둑 + 인삼 잎 (작은 녹색 무더기)
  S.boxUp(L - 0.1, 0.22, 1.3, mul(M, T(0, -0.02, 0)), { color: '#6a5236', noise: 0.08 });
  for (let i = 0; i < Math.round(L * 2.2); i++) {
    const x = -L / 2 + 0.2 + r.next() * (L - 0.4);
    const z = (r.next() - 0.5) * 1.0;
    S.cone(0.1, 0.2, 4, mul(M, T(x, 0.3, z, Math.PI, r.next() * 3, 0)), { color: shade('#3e6a32', 0.85 + r.next() * 0.3), noise: 0.05 });
  }
  ctx.col(M, [0, hf / 2, 0], [L / 2, hf / 2, 0.8], null, 'solid');
  return { footprint: [L, 1.7], height: hf + 0.1, noAutoCollider: true };
}

function pHerbStall(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const y0 = strawMat(S, M, 1.8, 1.2, r);
  // 말린 약초 다발 (뿌리·잎 묶음)
  const herbCols = ['#8a7a4e', '#7a6a3a', '#9a8458', '#6e6440', '#a8946a', '#5e5a3a'];
  for (let i = 0; i < 8; i++) {
    const x = -0.7 + (i % 4) * 0.36;
    const z = i < 4 ? 0.3 : -0.05;
    S.cylinder(0.06, 0.04, 0.32, 5, mul(M, T(x, y0 + 0.06, z, Math.PI / 2, 0, 0.1 * (r.next() - 0.5))), { color: herbCols[i % herbCols.length], noise: 0.12 });
    S.box(0.13, 0.02, 0.03, mul(M, T(x, y0 + 0.06, z)), { color: '#c9b58a', noise: 0 });
  }
  // 소쿠리 둘 (말린 열매·편)
  for (const [x, z, c] of [[0.45, -0.35, '#6a2a1e'], [0.0, -0.4, '#c9b070']] as [number, number, string][]) {
    S.cylinder(0.22, 0.17, 0.1, 9, mul(M, T(x, y0 + 0.05, z)), { color: '#a48a58', noise: 0.1, shadeBottom: 0.3 }, true);
    S.dome(0.19, 8, 2, mul(M, T(x, y0 + 0.08, z, 0, 0, 0, 1, 0.3, 1)), { color: c, noise: 0.14 });
  }
  // 약탕기 + 화로
  S.cylinder(0.15, 0.12, 0.16, 7, mul(M, T(-0.55, y0 + 0.08, -0.4)), { color: '#3a3430', noise: 0.06 }, true);
  ctx.lantern.sphere(0.1, 6, 2, mul(M, T(-0.55, y0 + 0.16, -0.4, 0, 0, 0, 1, 0.3, 1)), { color: '#ff7a2a', noise: 0.1 });
  S.add(jarGeo(0.22, 0.12, 8, true), mul(M, T(-0.55, y0 + 0.17, -0.4)), { color: '#6a4630', noise: 0.04 });
  S.box(0.2, 0.025, 0.025, mul(M, T(-0.4, y0 + 0.3, -0.4, 0, 0, 0.3)), { color: '#3a2a1a', noise: 0 });
  // 위에 매단 약초 끈 (낮은 시렁)
  for (const sx of [-1, 1]) S.cylinder(0.025, 0.03, 1.3, 4, mul(M, T(sx * 0.85, 0.65, -0.55)), { color: WOOD_D() }, true);
  beam(S, M, [-0.85, 1.25, -0.55], [0.85, 1.25, -0.55], 0.04, 0.04, WOOD_D());
  for (let i = 0; i < 6; i++) S.cylinder(0.05, 0.02, 0.36, 4, mul(M, T(-0.65 + i * 0.26, 1.04, -0.55, Math.PI, 0, 0)), { color: herbCols[(i + 2) % herbCols.length], noise: 0.12 });
  return { footprint: [1.8, 1.2], height: 1.3 };
}

function pOrePile(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const k = num(p.scale, 1);
  orePile(ctx, M, k);
  ctx.col(M, [0, 0.25 * k, 0], [1.0 * k, 0.25 * k, 0.85 * k], null, 'floor');
  return { footprint: [2.4 * k, 2.0 * k], height: 0.6 * k, noAutoCollider: true };
}

function pTorchStand(ctx: Ctx, M: M4): PropOut {
  torchStand(ctx, M, 0, 0, 2.3, true);
  return { footprint: [0.8, 0.8], height: 2.9, noAutoCollider: true };
}

function rockLump(ctx: Ctx, M: M4, k: number, cols: string[], flat: number, noise: number): void {
  const S = ctx.std;
  const r = ctx.rng;
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const P = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    const j = 0.82 + 0.36 * Math.abs(Math.sin(x * 3.1 + z * 2.3 + r.next() * 0.0 + k) * Math.cos(y * 2.7 - x));
    P.setXYZ(i, x * j, y * j, z * j);
  }
  S.add(geo, mul(M, T(0, 0.32 * k * flat, 0, 0, r.next() * 6, (r.next() - 0.5) * 0.2, 1.1 * k, 0.75 * k * flat, 0.9 * k)), { color: cols[0], noise, shadeBottom: 0.35 });
  const g2 = new THREE.IcosahedronGeometry(1, 0);
  for (let i = 0; i < 2; i++) {
    const a = r.next() * Math.PI * 2;
    const s = (0.35 + r.next() * 0.2) * k;
    S.add(g2, mul(M, T(Math.cos(a) * 0.95 * k, s * 0.4, Math.sin(a) * 0.8 * k, r.next() * 3, r.next() * 3, 0, s, s * 0.7 * flat, s)), { color: cols[1 + (i % (cols.length - 1))], noise, shadeBottom: 0.3 });
  }
  geo.dispose();
  g2.dispose();
}

function pRock(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const k = num(p.scale, 0.8 + ctx.rng.next() * 0.6);
  rockLump(ctx, M, k, ['#8a857a', '#7a756c', '#969084'], 1, 0.1);
  ctx.col(M, [0, 0.45 * k, 0], [1.0 * k, 0.45 * k, 0.85 * k], null, 'solid');
  return { footprint: [2.2 * k, 1.9 * k], height: 1.0 * k, noAutoCollider: true };
}

function pRockBasalt(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const k = num(p.scale, 0.8 + ctx.rng.next() * 0.6);
  rockLump(ctx, M, k, ['#3a3834', '#2e2d2a', '#45423d'], 0.75, 0.22);
  // 숭숭한 구멍 (짙은 점)
  const r = ctx.rng;
  for (let i = 0; i < 10; i++) {
    const a = r.next() * Math.PI * 2;
    const y = (0.15 + r.next() * 0.45) * k;
    ctx.std.sphere(0.05 * k, 4, 2, mul(M, T(Math.cos(a) * 0.98 * k, y, Math.sin(a) * 0.8 * k, 0, -a, 0, 0.4, 1, 1)), { color: '#1a1917', noise: 0 });
  }
  ctx.col(M, [0, 0.34 * k, 0], [1.0 * k, 0.34 * k, 0.85 * k], null, 'solid');
  return { footprint: [2.2 * k, 1.9 * k], height: 0.75 * k, noAutoCollider: true };
}

const ferryFlagCache = new Map<string, THREE.MeshStandardMaterial>();
function pFerryPost(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const S = ctx.std;
  const poleH = 5.2;
  const text = typeof p.text === 'string' && p.text ? p.text : '도';
  S.cylinder(0.3, 0.36, 0.3, 7, mul(M, T(0, 0.15, 0)), { color: pal('stone', '#9a958b'), noise: 0.1 }, true);
  S.cylinder(0.055, 0.085, poleH, 6, mul(M, T(0, poleH / 2, 0)), { color: shade(WOOD(), 0.85), shadeBottom: 0.2 }, true);
  S.cone(0.06, 0.2, 5, mul(M, T(0, poleH + 0.1, 0)), { color: '#8a8a86', noise: 0 });
  let mat = ferryFlagCache.get(text);
  if (!mat) {
    const tex = hanjaTexture(text, { fg: '#17130f', bg: '#efe8d6', border: '#2b4a8a', size: 128 });
    mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    mat.name = `ferry_flag_${text}`;
    ferryFlagCache.set(text, mat);
  }
  const mesh = new THREE.Mesh(flagGeo(0.7, 0.62, 0.06), mat);
  mul(M, T(0.06, poleH - 0.1, 0)).decompose(mesh.position, mesh.quaternion, mesh.scale);
  mesh.name = 'ferry_flag';
  mesh.userData.batchable = false;
  mesh.castShadow = true;
  ctx.extra.push(mesh);
  // 배 매는 말뚝 + 밧줄 감김
  S.cylinder(0.08, 0.1, 1.0, 5, mul(M, T(0.7, 0.5, 0.5)), { color: shade(WOOD(), 0.75) }, true);
  S.torus(0.1, 0.03, 4, 8, mul(M, T(0.7, 0.75, 0.5, Math.PI / 2, 0, 0)), { color: '#bfa877', noise: 0.03 });
  ctx.col(M, [0, poleH / 2, 0], [0.12, poleH / 2, 0.12], null, 'solid');
  ctx.col(M, [0.7, 0.5, 0.5], [0.1, 0.5, 0.1], null, 'solid');
  return { footprint: [1.0, 1.0], height: poleH + 0.2, noAutoCollider: true };
}

function pPalisade(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const L = Math.max(0.5, num(p.length, 4));
  const h = Math.max(1.2, num(p.h, 2.5));
  palisadeRun(ctx, M, L, h, true);
  return { footprint: [L, 0.4], height: h, noAutoCollider: true };
}

/** 왜관 설문: 두 기둥 + 맞배 작은 지붕 + 닫힌 두 짝 판문 (gateLeaves, 충돌 tag 'gate') */
function pWaeGate(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const S = ctx.std;
  const W = Math.max(2.4, num(p.w, 3.6));
  const H = 3.0;
  const post = '#3e2e20';
  const half = W / 2;
  for (const sx of [-1, 1]) {
    S.boxUp(0.26, H, 0.26, mul(M, T(sx * half, 0, 0)), { color: post, noise: 0.05, shadeBottom: 0.2 });
    S.boxUp(0.4, 0.2, 0.4, mul(M, T(sx * half, -0.05, 0)), { color: '#8a8478', noise: 0.08 });
    // 뒤 버팀 기둥 (히카에바시라)
    S.boxUp(0.16, H - 0.6, 0.16, mul(M, T(sx * half, 0, -0.9)), { color: post, noise: 0.05 });
    beam(S, M, [sx * half, H - 0.75, 0], [sx * half, H - 0.75, -0.9], 0.12, 0.12, post);
    ctx.col(M, [sx * half, H / 2, -0.45], [0.15, H / 2, 0.55], null, 'solid');
  }
  // 가로대 (가사기·누키)
  S.box(W + 0.9, 0.22, 0.3, mul(M, T(0, H + 0.05, 0)), { color: post, noise: 0.04 });
  S.box(W + 0.3, 0.14, 0.16, mul(M, T(0, H - 0.45, 0)), { color: post, noise: 0.04 });
  // 작은 맞배 기와 지붕
  const ts = new TriSink();
  const ex = W / 2 + 0.7, ez = 0.75, y0 = H + 0.2, y1 = H + 0.85;
  const ga = '#3a3d42', gb = '#2a2c30';
  for (const sz of [1, -1]) {
    const n = Math.max(4, Math.round((2 * ex) / 0.3));
    for (let i = 0; i < n; i++) {
      const x0 = -ex + (2 * ex * i) / n, x1 = -ex + (2 * ex * (i + 1)) / n;
      ts.quad(i % 2 ? ga : gb, [x0, y0, sz * ez], [x1, y0, sz * ez], [x1, y1, 0], [x0, y1, 0], [0, 1, 0]);
    }
    ts.quad(gb, [-ex, y0 - 0.05, sz * ez], [ex, y0 - 0.05, sz * ez], [ex, y1 - 0.05, 0], [-ex, y1 - 0.05, 0], [0, -1, 0]);
  }
  ts.flush(S, M, 0.03);
  S.box(2 * ex + 0.1, 0.14, 0.18, mul(M, T(0, y1 + 0.03, 0)), { color: gb, noise: 0.03 });
  // 닫힌 두 짝 판문 (경첩 = 기둥 쪽, 닫힘 rotation.y = 0, 열림 = userData.openAngle)
  const leafW = half - 0.13;
  const leafH = H - 0.7;
  const leafT = 0.08;
  const doorC = '#5a4632';
  for (const sx of [-1, 1]) {
    const lb = new MeshBuilder({ seed: 51 + sx });
    const dir = -sx;
    lb.boxUp(leafW, leafH, leafT, T((dir * leafW) / 2, 0.08, 0), { color: doorC, noise: 0.05 });
    for (const fz of [1, -1]) {
      for (let k = 1; k < 5; k++) lb.plane(0.03, leafH - 0.1, T((dir * (leafW * k)) / 5, 0.08 + leafH / 2, fz * (leafT / 2 + 0.005), 0, fz > 0 ? 0 : Math.PI, 0), { color: shade(doorC, 0.65) });
      for (const fy of [0.2, 0.75]) lb.plane(leafW - 0.06, 0.08, T((dir * leafW) / 2, 0.08 + leafH * fy, fz * (leafT / 2 + 0.006), 0, fz > 0 ? 0 : Math.PI, 0), { color: shade(doorC, 0.75) });
    }
    const g = new THREE.Group();
    g.name = sx < 0 ? 'gateLeaf_L' : 'gateLeaf_R';
    const m1 = lb.mesh(MAT.standard);
    m1.userData.batchable = false;
    m1.castShadow = true;
    g.add(m1);
    const hp = new THREE.Vector3(sx * (half - 0.13), 0, 0).applyMatrix4(M);
    g.position.copy(hp);
    const openAngle = sx < 0 ? Math.PI / 2 : -Math.PI / 2;
    g.userData.openAngle = openAngle;
    g.userData.hingeSide = sx < 0 ? 'left' : 'right';
    g.userData.leafWidth = leafW;
    g.userData.leafHeight = leafH;
    ctx.extra.push(g);
    ctx.gateLeaves.push(g);
  }
  // 닫힌 문 충돌체 (열면 이 tag 'gate' 콜라이더를 끄면 됨)
  ctx.col(M, [0, 0.08 + leafH / 2, 0], [half - 0.13, leafH / 2, 0.06], null, 'gate');
  ctx.door(M, 0, 0.8, 0, 'gate');
  ctx.door(M, 0, -0.8, Math.PI, 'gate');
  return { footprint: [W + 1.0, 2.0], height: y1 + 0.1, noAutoCollider: true };
}

/** 대숲 한 무리 (상록 — 계절 셰이더 쓰지 않는 표준 머티리얼, 겨울에 눈만 얹힘) */
function pTreeBamboo(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const s = treeScale(ctx, p);
  const n = 9 + Math.floor(r.next() * 4);
  let hMax = 0;
  for (let i = 0; i < n; i++) {
    const a = r.next() * Math.PI * 2;
    const d = Math.sqrt(r.next()) * 0.9 * s;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const h = (5.5 + r.next() * 2.5) * s;
    hMax = Math.max(hMax, h);
    const lean = (r.next() - 0.5) * 0.12;
    const lean2 = (r.next() - 0.5) * 0.12;
    const cul = r.next() < 0.3 ? '#8a9a4a' : '#5e7a3a';
    S.cylinder(0.035 * s, 0.05 * s, h, 5, mul(M, T(x + lean * h * 0.5, h / 2, z + lean2 * h * 0.5, lean2, 0, -lean)), { color: cul, noise: 0.05, shadeBottom: 0.15 }, true);
    // 마디
    for (let k = 1; k < 3; k++) {
      const y = (h * k) / 4;
      S.cylinder(0.055 * s, 0.055 * s, 0.03, 5, mul(M, T(x + lean * y, y, z + lean2 * y)), { color: shade(cul, 0.8), noise: 0 });
    }
    // 잎 무더기 (위쪽 2~3덩이)
    for (let k = 0; k < 3; k++) {
      const y = h * (0.62 + k * 0.16);
      const ox = x + lean * y + (r.next() - 0.5) * 0.5 * s, oz = z + lean2 * y + (r.next() - 0.5) * 0.5 * s;
      S.cone((0.55 - k * 0.1) * s, 0.9 * s, 4, mul(M, T(ox, y, oz, Math.PI + (r.next() - 0.5) * 0.4, r.next() * 3, (r.next() - 0.5) * 0.4)), { color: shade('#3f6a34', 0.85 + r.next() * 0.3), noise: 0.08 });
    }
  }
  return { footprint: [2.0 * s, 2.0 * s], height: hMax + 0.4 * s };
}

/** 참나무 (활엽, MAT.foliage 계절색 — 가을 갈색·겨울 낙엽) */
function pTreeOak(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const S = ctx.std;
  const F = ctx.foliage;
  const r = ctx.rng;
  const s = treeScale(ctx, p);
  const bark = '#5a5048';
  const th = 2.8 * s;
  S.cylinder(0.28 * s, 0.4 * s, th, 7, mul(M, T(0, th / 2, 0, 0.03, 0, -0.04)), { color: bark, noise: 0.1, shadeBottom: 0.2 }, true);
  // 골이 깊은 껍질 줄
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    S.box(0.04 * s, th * 0.9, 0.04 * s, mul(M, T(Math.cos(a) * 0.33 * s, th * 0.45, Math.sin(a) * 0.33 * s, 0, -a, 0)), { color: shade(bark, 0.7), noise: 0 });
  }
  const crowns: [number, number, number, number][] = [[0, th + 2.4 * s, 0, 2.3 * s]];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + r.next() * 0.7;
    const ex = Math.cos(a) * 1.9 * s, ez = Math.sin(a) * 1.9 * s, ey = th + 1.2 * s + r.next() * 0.9 * s;
    beam(S, M, [0, th - 0.3 * s, 0], [ex * 0.75, ey - 0.3 * s, ez * 0.75], 0.18 * s, 0.18 * s, bark);
    beam(S, M, [ex * 0.75, ey - 0.3 * s, ez * 0.75], [ex * 1.2, ey + 0.6 * s, ez * 1.2], 0.07 * s, 0.07 * s, shade(bark, 1.1), 0);
    crowns.push([ex, ey, ez, (1.6 + r.next() * 0.5) * s]);
  }
  const hue = 0.15 + r.next() * 0.25;
  for (const [x, y, z, rad] of crowns) {
    F.sphere(rad, 7, 4, mul(M, T(x, y, z, 0, r.next() * 3, 0, 1, 0.72, 1)), { color: leafCol(0.78 + r.next() * 0.2, r.next(), hue), noise: 0.1, shadeBottom: 0.4 });
  }
  return { footprint: [0.8, 0.8], height: th + 4.4 * s };
}

/** 동백 (상록 — 짙고 윤기 나는 잎 + 붉은 꽃 점). 표준 머티리얼 */
function pTreeCamellia(ctx: Ctx, M: M4, p: AssetParams): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const s = treeScale(ctx, p) * 0.9;
  const bark = '#7a6e62';
  const th = 1.2 * s;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + r.next();
    beam(S, M, [0, 0, 0], [Math.cos(a) * 0.35 * s, th + 0.5 * s, Math.sin(a) * 0.35 * s], 0.09 * s, 0.09 * s, bark);
  }
  const leaf = '#24432a';
  const crowns: [number, number, number, number][] = [[0, th + 1.5 * s, 0, 1.45 * s], [0.6 * s, th + 0.9 * s, 0.3 * s, 1.0 * s], [-0.55 * s, th + 1.0 * s, -0.35 * s, 1.05 * s], [0.1 * s, th + 2.4 * s, -0.1 * s, 0.85 * s]];
  for (const [x, y, z, rad] of crowns) S.sphere(rad, 7, 4, mul(M, T(x, y, z, 0, r.next() * 3, 0, 1, 0.9, 1)), { color: shade(leaf, 0.9 + r.next() * 0.2), noise: 0.08, shadeBottom: 0.45 });
  // 붉은 꽃 (겉면에 흩뿌린 작은 점) + 노란 꽃술
  for (let i = 0; i < 26; i++) {
    const c = crowns[i % crowns.length];
    const u = r.next() * 2 - 1;
    const ph = r.next() * Math.PI * 2;
    const k = Math.sqrt(1 - u * u);
    const nx = k * Math.cos(ph), ny = u * 0.9, nz = k * Math.sin(ph);
    if (ny < -0.5) continue;
    const px = c[0] + nx * c[3] * 0.98, py = c[1] + ny * c[3] * 0.98, pz = c[2] + nz * c[3] * 0.98;
    S.sphere(0.08 * s, 4, 2, mul(M, T(px, py, pz, 0, 0, 0, 1, 0.7, 1)), { color: i % 4 ? '#b81e24' : '#d02a2e', noise: 0.04 });
    if (i % 3 === 0) S.sphere(0.03 * s, 3, 2, mul(M, T(px + nx * 0.05 * s, py + ny * 0.05 * s, pz + nz * 0.05 * s)), { color: '#e8c040', noise: 0 });
  }
  // 떨어진 꽃
  for (let i = 0; i < 6; i++) {
    const a = r.next() * Math.PI * 2;
    const d = (0.6 + r.next() * 0.9) * s;
    S.sphere(0.07 * s, 4, 2, mul(M, T(Math.cos(a) * d, 0.03, Math.sin(a) * d, 0, 0, 0, 1, 0.5, 1)), { color: '#a81a20', noise: 0.04 });
  }
  return { footprint: [0.44, 0.44], height: th + 3.3 * s };
}

/** 덤불 (잎 뭉치 몇 개, 계절색) */
function pBush(ctx: Ctx, M: M4): PropOut {
  const F = ctx.foliage;
  const r = ctx.rng;
  const hue = 0.2 + r.next() * 0.3;
  const n = 3 + Math.floor(r.next() * 3);
  for (let i = 0; i < n; i++) {
    const a = r.next() * Math.PI * 2, d = r.next() * 0.55;
    const rad = 0.45 + r.next() * 0.35;
    F.sphere(rad, 6, 4, mul(M, T(Math.cos(a) * d, rad * 0.6, Math.sin(a) * d, 0, r.next() * 3, 0, 1, 0.75, 1)), { color: leafCol(0.7 + r.next() * 0.25, r.next(), hue), noise: 0.12, shadeBottom: 0.45 });
  }
  return { footprint: [1.6, 1.6], height: 1.1 };
}

/** 쓰러진 통나무 (이끼 낀) */
function pFallenLog(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const L = 3 + r.next() * 2.5, rad = 0.22 + r.next() * 0.14;
  S.cylinder(rad, rad * 1.1, L, 7, mul(M, T(0, rad, 0, 0, 0, Math.PI / 2)), { color: '#5d5044', noise: 0.12, shadeBottom: 0.3 });
  for (const sx of [1, -1]) S.cylinder(rad * 0.92, rad * 0.92, 0.02, 7, mul(M, T((sx * L) / 2, rad, 0, 0, 0, Math.PI / 2)), { color: '#a08a68', noise: 0.08 });
  // 이끼
  for (let i = 0; i < 4; i++) S.sphere(rad * 0.55, 5, 3, mul(M, T((r.next() - 0.5) * L * 0.8, rad * 1.7, (r.next() - 0.5) * rad, 0, 0, 0, 1.6, 0.35, 1)), { color: '#5d7a3a', noise: 0.15 });
  // 꺾인 가지
  S.cylinder(0.05, 0.07, 0.9, 5, mul(M, T(L * 0.15, rad * 1.6, 0.1, 0.5, 0, 0.6)), { color: '#4e4238' });
  ctx.col(M, [0, rad, 0], [L / 2, rad, rad], null, 'solid');
  return { footprint: [L, rad * 2], height: rad * 2, noAutoCollider: true };
}

/** 들꽃 무더기 (풀 + 작은 꽃) */
function pWildflowers(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const cols = [['#e8d24a', '#f0f0e6'], ['#c45a9a', '#e9a8c8'], ['#5a7ad0', '#e8e4f0'], ['#e07030', '#f0d040']][Math.floor(r.next() * 4)];
  for (let i = 0; i < 9; i++) {
    const a = r.next() * Math.PI * 2, d = r.next() * 0.9;
    const h = 0.25 + r.next() * 0.35;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    S.cone(0.09, h, 4, mul(M, T(x, h / 2, z)), { color: '#5f8a3c', noise: 0.15 });
    if (r.next() < 0.75) S.sphere(0.06, 5, 3, mul(M, T(x, h + 0.03, z, 0, 0, 0, 1, 0.6, 1)), { color: cols[i % 2], noise: 0.05 });
  }
  return { footprint: [1.8, 1.8], height: 0.6 };
}

/** 풀포기 */
function pGrassTuft(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  const g = ['#6d8f44', '#7a9a4a', '#8a9a52'][Math.floor(r.next() * 3)];
  for (let i = 0; i < 6; i++) {
    const a = r.next() * Math.PI * 2, d = r.next() * 0.3;
    const h = 0.35 + r.next() * 0.4;
    S.cone(0.07, h, 3, mul(M, T(Math.cos(a) * d, h / 2, Math.sin(a) * d, (r.next() - 0.5) * 0.5, 0, (r.next() - 0.5) * 0.5)), { color: shade(g, 0.85 + r.next() * 0.3), noise: 0.1 });
  }
  return { footprint: [0.8, 0.8], height: 0.7 };
}

/** 장작더미 (쪼갠 나무를 쌓고 거적) */
function pWoodpile(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  for (let row = 0; row < 4; row++)
    for (let i = 0; i < 6 - row; i++) {
      const x = (i - (5 - row) / 2) * 0.24;
      S.cylinder(0.11, 0.11, 1.2, 6, mul(M, T(x, 0.11 + row * 0.2, 0, Math.PI / 2, 0, 0)), { color: shade('#8a6a48', 0.8 + r.next() * 0.35), noise: 0.1 });
    }
  S.box(1.6, 0.05, 1.4, mul(M, T(0, 0.95, 0, 0.05, 0, 0.04)), { color: '#a68a52', noise: 0.1 });
  return { footprint: [1.6, 1.3], height: 1.0 };
}

/** 빨랫줄 대신 쓰는 소쿠리·채반 더미 */
function pBaskets(ctx: Ctx, M: M4): PropOut {
  const S = ctx.std;
  const r = ctx.rng;
  for (let i = 0; i < 3; i++) {
    const y = i * 0.12;
    S.cylinder(0.42 - i * 0.04, 0.3 - i * 0.03, 0.14, 10, mul(M, T((r.next() - 0.5) * 0.1, 0.07 + y, (r.next() - 0.5) * 0.1)), { color: shade('#c2a160', 0.85 + r.next() * 0.25), noise: 0.12 }, true);
  }
  S.cylinder(0.35, 0.3, 0.28, 8, mul(M, T(0.7, 0.14, 0.1)), { color: '#b8995a', noise: 0.12 });
  S.sphere(0.25, 6, 4, mul(M, T(0.7, 0.3, 0.1, 0, 0, 0, 1, 0.4, 1)), { color: ['#c8402a', '#e0c050', '#7a9a4a'][Math.floor(r.next() * 3)], noise: 0.1 });
  return { footprint: [1.4, 0.9], height: 0.5 };
}

export function buildProp(entry: AssetManifestEntry, params: AssetParams): THREE.Group {
  const kind = String(entry.procedural.kind ?? 'jar');
  const seed = num(params.seed, hashStr(entry.assetId)) >>> 0;
  const ctx = new Ctx(seed);
  const M = new THREE.Matrix4();
  let out: PropOut;
  switch (kind) {
    case 'stall': out = pStall(ctx, M); break;
    case 'gaga': out = pGaga(ctx, M); break;
    case 'mat_goods': out = pMatGoods(ctx, M); break;
    case 'jar': out = pJar(ctx, M); break;
    case 'jangdok': out = pJangdok(ctx, M); break;
    case 'haystack': out = pHaystack(ctx, M); break;
    case 'well': out = pWell(ctx, M); break;
    case 'stone_pile': out = pStonePile(ctx, M); break;
    case 'rice_sacks': out = pRiceSacks(ctx, M); break;
    case 'salt_jars': out = pSaltJars(ctx, M); break;
    case 'barricade': out = pBarricade(ctx, M); break;
    case 'fence_sari': out = pFenceSari(ctx, M); break;
    case 'pyeongsang': out = pPyeongsang(ctx, M); break;
    case 'cart': out = pCart(ctx, M); break;
    case 'weapon_rack': out = pWeaponRack(ctx, M); break;
    case 'hyeongteul': out = pHyeongteul(ctx, M); break;
    case 'target': out = pTarget(ctx, M); break;
    case 'boat': out = pBoat(ctx, M); break;
    case 'sailboat': out = pSailboat(ctx, M); break;
    case 'gauge_stone': out = pGaugeStone(ctx, M); break;
    case 'tree_pine': out = pTreePine(ctx, M, params); break;
    case 'tree_willow': out = pTreeWillow(ctx, M, params); break;
    case 'tree_zelkova': out = pTreeZelkova(ctx, M, params); break;
    case 'lantern': out = pLantern(ctx, M); break;
    case 'banner_jumak': out = pBanner(ctx, M); break;
    case 'bell': out = pBell(ctx, M); break;
    case 'pickup': out = pPickup(ctx, M); break;
    case 'tent': out = pTent(ctx, M); break;
    case 'tujeon_mat': out = pTujeonMat(ctx, M); break;
    case 'yut_mat': out = pYutMat(ctx, M); break;
    case 'ssireum_ring': out = pSsireumRing(ctx, M); break;
    case 'clothesline': out = pClothesline(ctx, M); break;
    case 'shop_sign': {
      const t = typeof params.text === 'string' && params.text ? params.text : typeof entry.procedural.text === 'string' ? entry.procedural.text : '의';
      out = pShopSign(ctx, M, t);
      break;
    }
    case 'drum': out = pDrum(ctx, M); break;
    case 'janggu': out = pJanggu(ctx, M); break;
    case 'cargo_sack': out = pCargoSack(ctx, M); break;
    case 'turf_banner': out = pTurfBanner(ctx, M, params, entry); break;
    case 'segok_flag': out = pSegokFlag(ctx, M, params); break;
    case 'ice_block': out = pIceBlock(ctx, M); break;
    case 'snow_pile': out = pSnowPile(ctx, M, params); break;
    case 'footprint': out = pFootprint(ctx); break;
    case 'palisade': out = pPalisade(ctx, M, params); break;
    case 'wae_gate': out = pWaeGate(ctx, M, params); break;
    case 'jangseung': out = pJangseung(ctx, M); break;
    case 'seonangdang': out = pSeonangdang(ctx, M); break;
    case 'dolhareubang': out = pDolhareubang(ctx, M); break;
    case 'ginseng_shade': out = pGinsengShade(ctx, M, params); break;
    case 'herb_stall': out = pHerbStall(ctx, M); break;
    case 'ore_pile': out = pOrePile(ctx, M, params); break;
    case 'torch_stand': out = pTorchStand(ctx, M); break;
    case 'rock': out = pRock(ctx, M, params); break;
    case 'rock_basalt': out = pRockBasalt(ctx, M, params); break;
    case 'ferry_post': out = pFerryPost(ctx, M, params); break;
    case 'milestone': out = pMilestone(ctx, M, params); break;
    case 'tree_bamboo': out = pTreeBamboo(ctx, M, params); break;
    case 'tree_oak': out = pTreeOak(ctx, M, params); break;
    case 'tree_camellia': out = pTreeCamellia(ctx, M, params); break;
    case 'bush': out = pBush(ctx, M); break;
    case 'fallen_log': out = pFallenLog(ctx, M); break;
    case 'wildflowers': out = pWildflowers(ctx, M); break;
    case 'grass_tuft': out = pGrassTuft(ctx, M); break;
    case 'woodpile': out = pWoodpile(ctx, M); break;
    case 'baskets': out = pBaskets(ctx, M); break;
    default: out = pJar(ctx, M); break;
  }
  const he = entry.transform?.colliderHalfExtents;
  let footprint = out.footprint;
  if (he && !out.noAutoCollider) {
    ctx.colliders.push({ center: [0, he[1], 0], half: [he[0], he[1], he[2]], tag: out.tag ?? 'solid' });
    if (!kind.startsWith('tree_')) footprint = [he[0] * 2, he[2] * 2];
  }
  const root = ctx.finish(entry.assetId, footprint, undefined, out.height);
  for (const fn of ctx.post) fn(root);
  return root;
}
