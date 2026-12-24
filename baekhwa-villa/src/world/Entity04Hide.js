import * as THREE from 'three';
import { Paint, fbm } from '../engine/ProceduralTextures.js';
import { Relief, bell, clamp, curve, hump, lerp, shrink, smooth, toLine, unit } from '../engine/Relief.js';

/**
 * 키 큰 사람의 몸을 덮은 살가죽. 옷은 없다. 얼굴처럼 높이로 깎고 빛을 비춰 찍는다.
 *
 *  - 살이 다 빠져 뼈에는 달라붙고, 배와 옆구리에서는 남은 가죽이 처져 접힌다.
 *  - 성별을 알 수 없다. 뼈와 힘줄, 주름밖에 없는 매끈한 가죽이다.
 *
 * 몸통의 자리는 미터로 잰다. 허리 마디가 y 0, 몸 한가운데가 x 0 이고 보는 사람의 오른쪽이 +x 다.
 */

/** 몸통 앞면 그림이 덮는 넓이. 목 밑에서 샅까지 한 장으로 이어진다 */
export const TRUNK = { w: 0.42, h: 1.00625, y: -0.29 };
const TRUNK_PX = [192, 460]; // 깎는 크기. 그림은 절반부터 낸다
const LIMB_PX = [128, 256];
const PALM_PX = [96, 96];

const KEY = { dir: unit([0.34, 0.76, 0.82]), k: 0.86, floor: 0.4 };
const FILL = { dir: unit([0, 0.05, 1]), k: 0.22 };
/** 뼈 위에 팽팽하게 당겨진 가죽의 번들거림 */
const SHEEN = { dir: unit([KEY.dir[0], KEY.dir[1], KEY.dir[2] + 1]), k: 0.1, sharp: 22 };

/** 밝기에 따른 살빛. 핏기 없는 살, 멍든 듯 푸르죽죽한 살, 무두질한 가죽 */
const TONES = {
  pale: ['#090607', '#2b2020', '#66534d', '#9f8d80', '#cfc2b0'],
  livid: ['#070609', '#221c25', '#4c434e', '#7c727c', '#b3a9ac'],
  hide: ['#090605', '#2e2119', '#685039', '#98805f', '#c6b08c'],
};
const RGB = Object.fromEntries(Object.entries(TONES).map(([k, a]) => [k, a.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)))]));
const tint = (ramp, t) => {
  const f = clamp(t) * 4;
  const i = Math.min(3, Math.floor(f));
  return [0, 1, 2].map((c) => lerp(ramp[i][c], ramp[i + 1][c], f - i));
};

/** 빛 v 를 받은 살빛. blue 는 멍든 듯 푸르죽죽한 정도, tan 은 무두질한 가죽빛의 정도. 얼굴도 이 빛깔로 뽑는다 */
export function flesh(v, blue = 0, tan = 0) {
  const t = clamp(v) ** 0.72;
  const [p, q, r] = [RGB.pale, RGB.hide, RGB.livid].map((ramp) => tint(ramp, t));
  return p.map((c, i) => lerp(lerp(c, q[i], tan), r[i], blue));
}

/** 무늬의 허리를 따라 구불구불 패인 골 */
const crease = (f, u, v, sharp) => (1 - Math.abs(2 * f(u, v) - 1)) ** sharp;

// ───────── 몸통 ─────────

/** 갈비의 아래 끝. 여기서부터 배가 푹 꺼진다 */
const ARCH = [[0, 0.392], [0.025, 0.38], [0.055, 0.345], [0.1, 0.288], [0.15, 0.25], [0.21, 0.238]];
/** 갈비 다섯 쌍의 높이를 가슴뼈에서 옆구리까지 잰 것. 아래로 갈수록 가파르게 처져 갈비의 끝과 만난다 */
const RIBS = Array.from({ length: 5 }, (_, i) => [[0, 0.63], [0.05, 0.62], [0.1, 0.602], [0.155, 0.588], [0.215, 0.584]].map(([x, y]) => [x, lerp(y, curve(ARCH)(x) + 0.016, i / 4)]));
/** 처져서 접힌 가죽. [가운데의 자리, 폭, 높이, 양끝이 올라간 정도, 깊이, 기울기]. 끊기고 어긋나 가지런하지 않다 */
const SAGS = [
  [-0.05, 0.1, 0.255, 1.0, 0.5, 0.25], [0.06, 0.11, 0.212, 1.6, 0.85, -0.3], [-0.06, 0.13, 0.172, 1.4, 1.0, 0.18], [0.06, 0.12, 0.124, 1.8, 0.8, 0.24],
  [-0.04, 0.16, 0.078, 1.3, 1.1, -0.17], [0.1, 0.08, 0.048, 1.2, 0.6, 0.42], [0.02, 0.18, 0.004, 1.2, 1.15, 0.12],
  [-0.1, 0.07, -0.03, 2.2, 0.6, -0.42], [0.05, 0.14, -0.072, 1.5, 0.95, -0.15], [-0.04, 0.12, -0.138, 1.8, 0.7, 0.2],
];
/** 빗장뼈. 목 아래 오목한 데를 사이에 두고 둘로 갈라져 있다 */
const COLLAR = [[0.03, 0.645], [0.07, 0.652], [0.115, 0.672], [0.172, 0.69]];
/** 겨드랑이에서 아래로 당겨진 주름과 샅으로 모이는 골. 선, 깊이, 폭 */
const PULLS = [
  [[[0.2, 0.56], [0.15, 0.49], [0.075, 0.45]], 0.007, 0.008],
  [[[0.21, 0.5], [0.165, 0.4], [0.14, 0.27]], 0.008, 0.009],
  [[[0.19, 0.24], [0.165, 0.12], [0.18, 0]], 0.01, 0.01],
  [[[0.16, -0.06], [0.105, -0.12], [0.055, -0.18], [0.03, -0.24]], 0.012, 0.011],
];

function trunk() {
  const arch = curve(ARCH);
  const ribs = RIBS.map(curve);
  const collar = curve(COLLAR);
  const [wave, blot, pore, vein, flat, tall] = [fbm(61, 5, 2), fbm(63, 7, 2), fbm(67, 60, 1), fbm(71, 6, 2), fbm(73, 7, 2), fbm(79, 8, 2)];
  return (px, py) => {
    const x = px - TRUNK.w / 2;
    // 좌우가 조금씩 어긋나 있다
    const y = py + TRUNK.y + 0.014 * (wave(px * 1.4, py) - 0.5);
    const ax = Math.abs(x);
    let a = 0.74;
    const cage = smooth(-0.014, 0.012, y - arch(ax));
    const high = smooth(0.7, 0.62, y);

    // 갈비 안에 달라붙은 가죽
    let z = 0.045 * cage;
    let rib = 0;
    if (cage > 0) for (const at of ribs) {
      const d = y - at(ax);
      if (Math.abs(d) < 0.045) rib = Math.max(rib, hump(d, 0.0125 + 0.004 * wave(ax * 2, y)));
    }
    z += 0.019 * rib * cage * lerp(0.45, 1, smooth(0.64, 0.54, y)) * smooth(0.006, 0.03, ax);
    // 가슴뼈의 골과, 갈비가 붙는 자리마다 튀어나온 마디
    z -= 0.009 * hump(ax, 0.013) * smooth(0.39, 0.44, y) * high;
    for (const line of RIBS.slice(0, 4)) z += 0.008 * bell(ax - 0.032, y - line[0][1] + 0.007, 0.011, 0.011);

    // 빗장뼈. 위아래가 깊게 꺼졌다
    const [bone, along] = toLine(ax + 0.004 * Math.sign(x), y, COLLAR);
    z -= 0.036 * bell(ax - 0.1, y - 0.706, 0.04, 0.018) + 0.018 * bell(ax - 0.12, y - 0.632, 0.05, 0.018) + 0.03 * bell(x, y - 0.664, 0.016, 0.022);
    z += lerp(0.024, 0.013, along) * hump(bone, lerp(0.0135, 0.0095, along));
    // 목으로 올라가는 힘줄 둘과 어깨 마디
    const cord = hump(toLine(ax, y, [[0.022, 0.654], [0.034, 0.69], [0.052, 0.722]])[0], 0.0105);
    z += 0.024 * cord + 0.016 * bell(ax - 0.196, y - 0.645, 0.026, 0.034);

    // 등가죽에 붙을 듯 꺼진 배와 옆구리, 솟은 골반뼈
    const low = 1 - cage;
    z -= 0.032 * bell(x, y - 0.19, 0.12, 0.1) * low + 0.018 * bell(ax - 0.19, y - 0.12, 0.05, 0.08);
    z += 0.024 * hump(toLine(ax, y, [[0.075, -0.115], [0.115, -0.05], [0.165, -0.012], [0.21, -0.008]])[0], 0.014);
    z -= 0.022 * bell(ax - 0.095, y + 0.13, 0.05, 0.045);

    // 남은 가죽이 처져 접힌다. 접힌 위쪽은 도톰하고 아래쪽은 깊다
    let fold = 0;
    if (low > 0) for (let i = 0; i < SAGS.length; i++) {
      const [cx, wide, y0, rise, deep, tilt] = SAGS[i];
      const u = x - cx;
      const far = y - y0 - rise * u * u - tilt * u;
      if (Math.abs(u) > wide || Math.abs(far) > 0.09) continue;
      const d = far - 0.06 * (wave(x * 2.6 + i * 0.31, 0.17 * i) - 0.5);
      if (Math.abs(d) > 0.06) continue;
      const m = deep * low * smooth(1, 0.35, Math.abs(u) / wide) * (0.55 + 0.9 * blot(x * 2.4 + i * 0.23, 0.4));
      z += m * (0.014 * hump(d - 0.019, 0.0175) - 0.0075 * hump(d, 0.0056));
      fold = Math.max(fold, m * hump(d, 0.0055));
    }
    for (const [line, deep, wide] of PULLS) {
      const [d] = toLine(ax + 0.006 * Math.sign(x), y, line);
      z += 0.4 * deep * hump(d - wide * 2, wide * 1.4) - deep * hump(d, wide);
    }

    // 마른 잔주름. 배와 골반은 가로로, 가슴은 세로로 잡힌다
    const c = lerp(crease(flat, x * 1.6 + 0.3, y * 4 + 3 * x * x, 5), crease(tall, x * 4.5, y * 1.1 + 0.2, 6), cage);
    z -= 0.0048 * c;

    // 살갗의 얼룩과 결, 비쳐 보이는 핏줄
    a *= 0.7 + 0.42 * blot(x * 1.5 + 0.4, y * 1.2) + 0.1 * pore(px, py);
    a *= 1 - 0.42 * smooth(0.55, 0.72, wave(x * 2.2 + 0.7, y * 1.3 + 0.35));
    a *= 1 - 0.3 * hump(vein(x * 2.2 + 0.1, y * 1.5) - 0.5, 0.016) * smooth(0.42, 0.6, blot(x * 2 + 0.2, y * 1.6 + 0.6));
    a *= (1 - 0.22 * clamp(fold)) * (1 - 0.25 * c) * (1 - 0.42 * cage * (1 - rib) * smooth(0.65, 0.6, y));
    // 빗장뼈 뒤는 깊은 그늘이고, 목의 힘줄만 그 위로 솟는다
    a *= 1 - 0.62 * smooth(0.006, 0.022, y - collar(ax)) * (1 - 0.7 * cord);
    z += 0.0012 * pore(px * 1.3, py * 1.3);
    return [z, a];
  };
}

// ───────── 팔다리 ─────────

/** 한 바퀴를 두르는 가죽. 가로가 둘레(0..1), 세로가 길이(0..2). 양끝의 마디에서 겹겹이 접힌다 */
function limb() {
  const [wave, blot, pore, vein, tall, flat] = [fbm(83, 4, 2), fbm(85, 5, 2), fbm(87, 48, 1), fbm(89, 5, 2), fbm(91, 7, 2), fbm(99, 6, 2)];
  const cords = [[0.08, 0.034, 1], [0.24, 0.026, 0.8], [0.37, 0.04, 1.1], [0.56, 0.028, 0.75], [0.72, 0.036, 1], [0.88, 0.024, 0.7]];
  // 힘줄이 그 높이에서 휘어 간 자리. 한 줄을 깎는 동안에는 그대로다
  let [row, at] = [];
  return (x, y) => {
    const v = y / 2;
    if (y !== row) [row, at] = [y, cords.map(([u0]) => u0 + 0.06 * (wave(u0, v) - 0.5))];
    let z = 0;
    let a = 0.74;
    for (let i = 0; i < cords.length; i++) {
      const [, r, k] = cords[i];
      let d = x - at[i];
      d -= Math.round(d);
      z += 0.026 * k * hump(d, r) * smooth(0, 0.18, v) * smooth(1, 0.82, v);
    }
    // 마디에서 접힌 겹주름, 그 사이의 성긴 처진 주름
    const end = Math.max(smooth(0.2, 0.03, v), smooth(0.8, 0.97, v));
    const ring = crease(flat, x, v * 7, 4);
    z -= 0.013 * end * ring;
    const sag = smooth(0.93, 0.99, 0.5 + 0.5 * Math.cos(2 * Math.PI * (v * 5 + 1.7 * wave(x, v)))) * smooth(0.4, 0.62, blot(x, v + 0.3));
    z -= 0.013 * sag * (1 - end);
    const c = crease(tall, x * 2, v * 1, 5);
    z -= 0.014 * c;
    a *= 0.68 + 0.44 * blot(x, v) + 0.1 * pore(x, v);
    a *= 1 - 0.42 * smooth(0.54, 0.72, wave(x + 0.3, v + 0.6));
    a *= 1 - 0.32 * hump(vein(x, v) - 0.5, 0.02);
    a *= (1 - 0.16 * end * ring) * (1 - 0.25 * c) * (1 - 0.2 * sag);
    z += 0.003 * pore(x, v);
    return [z, a];
  };
}

/** 유리에 눌린 손바닥. 가로가 손의 폭, 아래가 손가락 쪽이다 */
function palm() {
  const [wave, pore, tall] = [fbm(93, 4, 2), fbm(95, 40, 1), fbm(97, 9, 2)];
  const lines = [[[0.06, 0.62], [0.34, 0.7], [0.62, 0.8], [0.94, 0.84]], [[0.05, 0.56], [0.36, 0.52], [0.66, 0.42], [0.86, 0.3]], [[0.18, 0.72], [0.4, 0.5], [0.46, 0.26], [0.42, 0.02]], [[0.6, 0.9], [0.56, 0.6], [0.62, 0.3]]];
  return (x, y) => {
    let z = 0.1 * bell(x - 0.22, y - 0.32, 0.17, 0.24) + 0.08 * bell(x - 0.78, y - 0.36, 0.15, 0.28);
    for (const u of [0.14, 0.38, 0.62, 0.86]) z += 0.06 * bell(x - u, y - 0.9, 0.09, 0.08);
    let a = 0.62 + 0.3 * smooth(0.02, 0.08, z);
    let deep = 0;
    for (const l of lines) deep = Math.max(deep, hump(toLine(x + 0.04 * (wave(x, y) - 0.5), y, l)[0], 0.018));
    const c = crease(tall, x, y, 6);
    z -= 0.05 * deep + 0.022 * c;
    a *= (0.84 + 0.24 * wave(x + 0.4, y) + 0.08 * pore(x, y)) * (1 - 0.5 * deep) * (1 - 0.25 * c);
    return [z, a];
  };
}

// ───────── 인화 ─────────

/**
 * 깎고, 비추고, 줄여서 그림 한 벌로 만든다.
 * dim(x, y) 는 자리마다의 어둠, stain(x, y) 는 [푸르죽죽한 정도, 가죽빛의 정도]
 */
function develop([w, h], span, fn, { wrap = false, levels = 3, reach, rings, dim, stain, seed }) {
  const R = new Relief(w, h, span, wrap).carve(fn);
  R.study(KEY.dir, { reach, floor: KEY.floor, rings: rings.map((r) => r * reach), dark: 0.085 });
  const shade = R.blur(R.S, 0.03 * reach);
  const raw = R.shoot((id, x, y) => dim(x, y) * (R.A[id] * (R.O[id] * (0.09 + FILL.k * Math.max(0, R.dot(id, FILL.dir))) + KEY.k * shade[id] * Math.max(0, (R.dot(id, KEY.dir) + 0.1) / 1.1)) + SHEEN.k * shade[id] * Math.max(0, R.dot(id, SHEEN.dir)) ** SHEEN.sharp));
  const grain = fbm(seed + 5, 61, 1);
  const prints = [];
  for (let a = raw, n = w, m = h; prints.length < levels;) {
    a = shrink(a, n, m);
    n >>= 1;
    m >>= 1;
    const src = a;
    const [W, H] = [n, m];
    const get = (x, y) => src[clamp(y, 0, H - 1) * W + (wrap ? (x + W) % W : clamp(x, 0, W - 1))];
    prints.push(new Paint(W, H, seed).fill('#000000').map((_r, _g, _b, x, y) => {
      let v = get(x, y);
      v = Math.max(0, v + 0.55 * (v - (get(x - 1, y) + get(x + 1, y) + get(x, y - 1) + get(x, y + 1) + v) / 5));
      v *= 0.94 + 0.12 * grain(x * 0.37 + y * 0.013, y * 0.41);
      return flesh(v, ...stain(((x + 0.5) / W) * span, (1 - (y + 0.5) / H) * span * (h / w)));
    }));
  }
  const t = prints[0].quant(34).tex(wrap);
  t.mipmaps = prints.map((p) => p.c);
  t.minFilter = THREE.NearestMipmapNearestFilter;
  return t;
}

/** 몸통 앞면, 팔다리와 등을 두르는 가죽, 손바닥 */
export function hideMaps() {
  const [f, g] = [fbm(101, 3, 2), fbm(103, 3, 2)];
  return {
    trunk: develop(TRUNK_PX, TRUNK.w, trunk(), {
      reach: 0.09, rings: [0.08, 0.17, 0.34, 0.6], seed: 211,
      dim: (px, py) => lerp(0.34, 1, smooth(0.212, 0.12, Math.abs(px - TRUNK.w / 2))) * lerp(0.98, 1.26, smooth(0.1, 0.62, py + TRUNK.y)),
      stain: (x, y) => [0.5 * smooth(0.46, 0.66, f(x * 1.3, y * 0.9)) + 0.2 * smooth(0.2, -0.2, y + TRUNK.y), 0.8 * smooth(0.42, 0.62, g(x * 1.2 + 0.3, y * 0.8))],
    }),
    limb: develop(LIMB_PX, 1, limb(), {
      wrap: true, reach: 0.22, rings: [0.08, 0.17, 0.34, 0.6], seed: 223,
      dim: () => 1,
      stain: (x, y) => [0.42 * smooth(0.48, 0.7, f(x, y / 2)), 0.5 * smooth(0.42, 0.64, g(x, y / 2 + 0.4))],
    }),
    palm: develop(PALM_PX, 1, palm(), {
      reach: 0.25, rings: [0.08, 0.17, 0.34, 0.6], seed: 227,
      dim: () => 1,
      stain: (x, y) => [0.7 * smooth(0.4, 0.6, f(x * 0.7, y * 0.7)), 0.4 * smooth(0.45, 0.66, g(x * 0.7, y * 0.7))],
    }),
  };
}
