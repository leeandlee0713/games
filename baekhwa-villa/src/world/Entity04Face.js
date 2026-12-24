import * as THREE from 'three';
import { Paint, fbm } from '../engine/ProceduralTextures.js';
import { Relief, bell, clamp, curve, hump, lerp, shrink, smooth, toLine, unit } from '../engine/Relief.js';
import { flesh } from './Entity04Hide.js';

/**
 * 키 큰 사람의 얼굴. 그리지 않는다. 찰흙처럼 높이로 깎고, 비스듬한 위에서 빛 하나를 비춰 사진처럼 찍는다.
 *
 *  - 눈이 없다. 눈알도 눈꺼풀도, 감은 자국도 없다. 이마에서 광대까지 살가죽 한 장이 끊기지 않고 이어진다.
 *  - 콧대까지 얼굴 한가운데가 통째로 꺼졌고, 팽팽해진 가죽이 그 안으로 빨려 들어간다. 볼과 관자놀이도 푹 패였다.
 *  - 입은 둘이다. 입술도 없이 오므라든 틈과, 힘없이 벌어진 검은 구멍.
 *  - 빛깔도 밝기도 몸과 같다. 목에서 얼굴로 한 장의 가죽이 이어진다.
 *
 * 자리는 머리 높이를 1 로 잰다. 턱 끝이 y 0, 정수리가 y 1, 얼굴 한가운데가 x 0 이고 보는 사람의 오른쪽이 +x 다.
 */
const SIZE = 224; // 깎는 크기. 그림은 절반으로 줄여 112 → 56 → 28 → 14 → 7 로 낸다
const LEVELS = 5;

// ───────── 뼈대 ─────────

/** 앞에서 본 머리의 [높이, 반폭]. 머리를 깎을 때도 이 윤곽을 쓴다 */
export const OUTLINE = [[0, 0.08], [0.035, 0.124], [0.09, 0.156], [0.17, 0.182], [0.27, 0.208], [0.36, 0.242], [0.45, 0.27], [0.53, 0.264], [0.62, 0.25], [0.69, 0.256], [0.77, 0.27], [0.86, 0.246], [0.93, 0.182], [0.98, 0.1], [1, 0.05]];
/** 얼굴 한가운데가 앞으로 나온 정도, 콧등이 나온 정도, 코의 반폭. 코는 콧방울 자리만 조금 남았다 */
const PROFILE = [[0, 0.235], [0.03, 0.29], [0.075, 0.318], [0.13, 0.302], [0.2, 0.316], [0.28, 0.3], [0.36, 0.262], [0.43, 0.224], [0.5, 0.2], [0.56, 0.206], [0.62, 0.232], [0.68, 0.268], [0.74, 0.298], [0.8, 0.304], [0.88, 0.262], [0.95, 0.18], [1, 0.08]];
const RIDGE = [[0.262, 0.316], [0.28, 0.328], [0.298, 0.35], [0.316, 0.36], [0.336, 0.35], [0.358, 0.325], [0.4, 0.27], [0.44, 0.232], [0.5, 0.2], [0.555, 0.205], [0.605, 0.24]];
const NOSE = [[0.275, 0.05], [0.3, 0.066], [0.34, 0.06], [0.4, 0.05], [0.44, 0.045], [0.5, 0.045], [0.6, 0.05]];

/** 눈이 있어야 할 자리. 가운데, 너비와 위아래, 꺼진 깊이. 두 자리가 서로 이어져 하나로 꺼진다 */
const SOCKETS = [
  { x: -0.112, y: 0.516, in: 0.12, out: 0.12, up: 0.095, low: 0.12, deep: 0.07 },
  { x: 0.112, y: 0.502, in: 0.12, out: 0.12, up: 0.095, low: 0.12, deep: 0.065 },
];
/** 꺼진 볼과 관자놀이, 안으로 눌린 얼굴 한가운데 */
const CHEEK = { x: 0.165, y: 0.23, rx: 0.08, ry: 0.2, deep: 0.23 };
const TEMPLE = { x: 0.23, y: 0.67, rx: 0.075, ry: 0.13, deep: 0.155 };
const DISH = { y: 0.44, rx: 0.22, ry: 0.2, deep: 0.14 };
/** 이마가 안으로 우그러진 자리들. [x, y, 너비, 높이, 깊이] */
const DENTS = [[-0.07, 0.79, 0.09, 0.05, 0.02], [0.1, 0.83, 0.07, 0.06, 0.02]];
/** 솟은 뼈: 광대, 턱. 광대가 높으면 그 아래 그늘이 눈처럼 보여 낮게 둔다 */
const BONE = { cheek: 0.012, jaw: 0.014 };
/** 이마에서 코로 빨려 들어가듯 당겨진 가죽. [선, 솟은 높이, 굵기]. 좌우도 간격도 고르지 않다 */
const STRANDS = [
  [[[-0.2, 0.665], [-0.176, 0.55], [-0.14, 0.44], [-0.118, 0.36]], 0.015, 0.014],
  [[[-0.128, 0.705], [-0.102, 0.57], [-0.07, 0.45], [-0.062, 0.38]], 0.019, 0.018],
  [[[-0.046, 0.69], [-0.034, 0.57], [-0.022, 0.46]], 0.013, 0.013],
  [[[0.032, 0.71], [0.03, 0.58], [0.016, 0.46]], 0.018, 0.016],
  [[[0.112, 0.69], [0.092, 0.56], [0.062, 0.44], [0.058, 0.38]], 0.016, 0.014],
  [[[0.186, 0.66], [0.16, 0.54], [0.118, 0.42], [0.1, 0.36]], 0.018, 0.017],
];
/** 늘어진 살가죽의 깊은 주름. 선, 깊이, 폭. 얼굴 양쪽에 조금 어긋나게 패인다 */
const FOLDS = [
  [[[0.056, 0.325], [0.092, 0.262], [0.124, 0.2], [0.12, 0.11]], 0.013, 0.012],
  [[[0.205, 0.4], [0.176, 0.3], [0.152, 0.17]], 0.008, 0.01],
];
/** 말라붙은 가죽의 잔주름: 깊이와 날카로움 */
const HIDE = { deep: 0.023, sharp: 4.7 };

/** 입. 반폭, 입꼬리의 높이와 휜 정도, 한쪽으로 기운 정도, 벌어진 틈, 입술의 두께, 줄이 양끝에서 흐려지는 정도 */
const SHUT = { w: 0.1, smile: -0.004, bend: 2, skew: 0.009, gap: 0.0012, full: 0.16, fade: 0.8 };
const AGAPE = { w: 0.1, smile: -0.012, bend: 2, skew: 0.01, gap: 0.027, full: 0.2, fade: 0.8 };
const MOUTH_Y = 0.2;
/** 입을 바꿔도 달라지지 않는 높이. 두 번째 얼굴은 이 아래만 다시 깎는다 */
const BELOW = 0.345;

// ───────── 빛 ─────────

const KEY = { dir: unit([0.2, 0.8, 0.98]), k: 0.86, floor: 0.4 };
const FILL = { dir: unit([0, 0.1, 1]), k: 0.2 };
/** 눈자리에 드리운 그림자를 걷는 정도. 검은 구멍이 아니라, 꺼진 살가죽이 끊기지 않고 이어진 것이 보인다 */
const BARE = 0.55;
/** 멀리서 눈자리가 어두워지는 정도 */
const MURK = 0.25;
/** 여기부터 밝기가 천천히 오른다. 얼굴이 몸보다 희게 뜨지 않는다 */
const KNEE = 0.42;
const pit = (x, y, k = 1) => {
  const e = SOCKETS[x < 0 ? 0 : 1];
  const u = Math.abs(x) - Math.abs(e.x);
  const w = y - e.y;
  return Math.exp(-(Math.abs(u / (u < 0 ? e.in : e.out) / k) ** 2.4) - Math.abs(w / (w > 0 ? e.up : e.low) / k) ** 2.2);
};

/** 한 자리의 [높이, 겉의 밝기] */
function clay(M) {
  const [half, mid, ridge, wide] = [OUTLINE, PROFILE, RIDGE, NOSE].map(curve);
  const [blot, pore, grit, wave] = [fbm(3, 9, 1), fbm(5, 34, 1), fbm(8, 110, 1), fbm(21, 5, 2)];
  const [flat, tall] = [fbm(31, 6, 2), fbm(37, 6, 2)];
  /** 무늬의 허리를 따라 구불구불 패인 골 */
  const crease = (f, u, v) => (1 - Math.abs(2 * f(u, v) - 1)) ** HIDE.sharp;
  return (px, y) => {
    const x = px - 0.5;
    const ax = Math.abs(x);
    const hw = half(y);
    if (ax > hw * 1.04) return null;
    let z = mid(y) - 0.3 * (1 - Math.sqrt(1 - Math.min(1, ax / hw) ** 2.7));
    let a = 0.8;

    // 안으로 꺼진 자리들
    z -= DISH.deep * bell(x, y - DISH.y, DISH.rx, DISH.ry);
    z -= TEMPLE.deep * bell(ax - TEMPLE.x, y - TEMPLE.y, TEMPLE.rx, TEMPLE.ry);
    z -= CHEEK.deep * bell(ax - CHEEK.x + (CHEEK.y - y) * 0.12, y - CHEEK.y, CHEEK.rx, CHEEK.ry);
    for (const [cx, cy, rx, ry, deep] of DENTS) z -= deep * bell(x - cx, y - cy, rx, ry);
    // 살가죽을 버티는 뼈
    z += BONE.cheek * bell(ax - 0.172, y - 0.42 - (ax - 0.172) * 0.4, 0.062, 0.036);
    z += BONE.jaw * hump(toLine(ax, y, [[0.196, 0.31], [0.16, 0.14], [0.096, 0.05], [0, 0.036]])[0], 0.024);
    // 눈자리. 눈알도 눈꺼풀도 없이 살가죽이 그대로 꺼져 들어간다
    const p = pit(x, y);
    z -= SOCKETS[x < 0 ? 0 : 1].deep * p;

    for (const [line, high, wide] of STRANDS) {
      // 양끝은 이마와 광대로 퍼지며 녹아들고, 가운데가 가장 가늘다
      const [d, t] = toLine(x + 0.014 * (wave(y * 1.6, x * 2) - 0.5), y, line);
      if (d < 0.08) z += high * hump(d, wide * (0.78 + 1.2 * (2 * t - 1) ** 2)) * smooth(0, 0.2, t) * smooth(1, 0.8, t);
    }

    // 늘어진 가죽의 골. 골 옆은 도톰하게 접힌다
    for (const [i, [line, deep, wideness]] of FOLDS.entries()) {
      const [d] = toLine(ax + 0.006 * Math.sign(x) * (i % 2 ? 1 : -1), y + 0.012 * (wave(y, x) - 0.5), line);
      if (d < 0.07) z += 0.45 * deep * hump(d - wideness * 2, wideness * 1.4) - deep * hump(d, wideness);
    }

    // 이마는 가로로, 볼은 세로로 마른 주름이 잡힌다
    const brow = smooth(0.5, 0.6, y);
    const calm = Math.max(p, hump(y - 0.665, 0.085)); // 눈썹 자리는 주름도 없이 매끈하다. 주름이 있으면 감은 눈처럼 보인다
    z -= HIDE.deep * (1 - 0.8 * calm) * (brow * crease(flat, x * 0.8 + 0.2, y * 2.4 + 1.2 * x * x) + (1 - brow) * crease(tall, x * 2.6 + 0.1 * wave(x, y), y * 0.8));

    // 살이 빠져 납작한 코
    if (y > 0.262 && y < 0.605) {
      const nz = lerp(z, ridge(y) - DISH.deep * 0.8, 0.62);
      const nx = Math.abs(x - 0.004 * Math.sin((y - 0.3) * 15));
      if (nz > z) z = lerp(nz, z, smooth(0.12, 1.05, nx / wide(y)));
      z += 0.006 * bell(x, y - 0.334, 0.022, 0.018) + 0.018 * bell(ax - 0.041, y - 0.314, 0.0157, 0.0175);
      z -= 0.012 * bell(ax - 0.061, y - 0.32, 0.009, 0.02) + 0.006 * bell(ax - 0.0266, y - 0.33, 0.007, 0.012);
      const hole = bell(ax - 0.0257, y - 0.298, 0.0109, 0.0068);
      z -= 0.03 * hole;
      a *= 1 - 0.45 * hole;
    }

    // 입 둘레. 이가 없는 듯 오므라든다
    z -= 0.034 * bell(x, y - MOUTH_Y - 0.004, 0.12, 0.05);
    // 입. 윗입술은 거의 그대로고 아랫입술이 처진다
    const k = x / M.w;
    const q = Math.sqrt(Math.max(0, 1 - k * k));
    const dy = y - (MOUTH_Y + M.smile * Math.abs(k) ** M.bend + M.skew * k - 0.003 * Math.cos(k * 3.1) + 0.006 * (wave(x * 2.2, 0.3) - 0.5));
    const up = 0.55 * M.gap * q ** 1.2;
    const low = 1.45 * M.gap * q ** 1.2;
    const upH = 0.03 * M.full * q * (1 + 0.25 * hump(ax - 0.022, 0.018) - 0.25 * hump(x, 0.01));
    const lowH = 0.034 * M.full * q;
    if (dy > up) z += 0.016 * M.full * q * hump(dy - up - upH * 0.45, upH * 0.6 + 0.002);
    if (dy < -low) z += 0.02 * M.full * q * hump(-dy - low - lowH * 0.5, lowH * 0.6 + 0.002);
    const seam = hump(Math.max(0, dy - up, -low - dy), 0.0052) * smooth(1.12, 0.9, Math.abs(k)) * lerp(1, smooth(1.05, 0.3, Math.abs(k)), M.fade);
    z -= 0.03 * seam + 0.014 * (1 - M.fade) * bell(ax - M.w * 1.03, y - MOUTH_Y - M.smile - M.skew * Math.sign(x), 0.014, 0.012);
    const lip = (dy > 0 ? smooth(upH + 0.006, upH - 0.004, dy - up) : smooth(lowH + 0.006, lowH - 0.004, -dy - low)) * smooth(1.02, 0.9 - 0.4 * M.fade, Math.abs(k));
    a = lerp(a, 0.72, lip) * (1 - 0.9 * seam);
    // 벌어진 틈에는 아무것도 없다
    a = lerp(a, 0.02, smooth(0, 0.006, Math.min(up - dy, dy + low)));
    z -= 0.01 * bell(x, y - MOUTH_Y + 0.062 + M.gap, 0.06, 0.014) + 0.006 * bell(x, y - MOUTH_Y - 0.055, 0.008, 0.022);

    // 살갗의 얼룩과 잔 결, 거뭇한 턱
    a *= 0.8 + 0.22 * blot(x + 0.3, y * 1.1) + 0.084 * pore(x, y) + 0.056 * grit(x, y);
    a *= 1 - 0.42 * smooth(0.54, 0.7, wave(x * 1.1 + 0.37, y * 0.8 + 0.1));
    a *= 1 - 0.2 * smooth(0.34, 0.2, y) * smooth(0, 0.06, y) * (0.5 + 0.5 * smooth(0.05, 0.12, ax + (y < 0.15 ? 0.1 : 0))) * (0.7 + 0.6 * grit(x * 2, y * 2));
    z += 0.0018 * pore(x * 1.4, y * 1.4) + 0.0012 * grit(x, y);
    return [z, a];
  };
}

/** 깎은 얼굴에 빛을 비춘다. 그림자와 구석의 어둠도 높이에서 잰다 */
function expose(R, from) {
  R.study(KEY.dir, { reach: 0.24, floor: KEY.floor, rings: [0.012, 0.026, 0.05, 0.085] }, from);
  const shade = R.blur(R.S, 0.012);
  const open = R.blur(R.O, 0.003);
  const half = curve(OUTLINE);
  const out = R.shoot((id, px, y) => {
    const x = px - 0.5;
    const bare = BARE * pit(x, y);
    const v = R.A[id] * (lerp(open[id], 1, bare) * (0.09 + FILL.k * Math.max(0, R.dot(id, FILL.dir))) + KEY.k * lerp(shade[id], 1, bare) * Math.max(0, (R.dot(id, KEY.dir) + 0.15) / 1.15));
    // 몸통처럼 가장자리가 어둡다. 볼은 이마보다 훨씬 안쪽부터 어두워져 광대에서 턱까지 홀쭉하다
    const up = smooth(0.36, 0.52, y);
    const edge = lerp(lerp(0.3, 0.6, up), 1, smooth(1, lerp(0.36, 0.6, up), Math.abs(x) / half(y)));
    const lit = 1.16 * v * edge * lerp(1.12, 1, smooth(0.86, 0.66, y)) * lerp(0.75, 1, smooth(-0.04, 0.14, y));
    // 콧등과 광대도 몸에서 가장 밝은 데보다 희어지지 않게 누른다
    return Math.min(lit, KNEE + (lit - KNEE) * 0.45);
  });
  // 윤곽 밖은 가장자리의 살빛으로 메운다. 줄인 그림에 검은 테가 배어 얼굴만 어두워지지 않는다
  for (let j = 0; j < SIZE; j++) {
    const row = out.subarray(j * SIZE, (j + 1) * SIZE);
    let [a, b] = [0, SIZE - 1];
    while (a < b && !row[a]) a++;
    while (b > a && !row[b]) b--;
    row.fill(row[a], 0, a).fill(row[b], b + 1);
  }
  // 살 속으로 스민 빛
  const soft = R.blur(out, 0.006);
  return out.map((v, id) => lerp(v, soft[id], 0.6));
}

// ───────── 인화 ─────────

/** 몸가죽과 같은 살빛으로 뽑은 한 장. 줄여서 무뎌진 자리를 다시 세우고 잔 알갱이를 얹는다 */
function print(N, src) {
  const [grain, cold, warm] = [fbm(43, 61, 1), fbm(45, 5, 2), fbm(49, 5, 2)];
  const get = (x, y) => src[clamp(y, 0, N - 1) * N + clamp(x, 0, N - 1)];
  return new Paint(N, N, 404 + N).fill('#000000').map((_r, _g, _b, x, y) => {
    const [u, w] = [(x + 0.5) / N, 1 - (y + 0.5) / N];
    const p = pit(u - 0.5, w);
    let v = get(x, y);
    // 멀어지면 눈자리는 흐린 그늘로만 남는다
    if (N <= 28) v *= 1 - MURK * p ** (28 / N);
    if (N >= 28) {
      const cross = get(x - 1, y) + get(x + 1, y) + get(x, y - 1) + get(x, y + 1);
      const diag = get(x - 1, y - 1) + get(x + 1, y - 1) + get(x - 1, y + 1) + get(x + 1, y + 1);
      v = Math.max(0, v + 0.5 * (v - (v + cross + diag / 2) / 7));
      v *= 0.94 + 0.12 * grain(x * 0.37 + y * 0.013, y * 0.41);
    }
    // 꺼진 자리는 멍든 듯 푸르죽죽하고, 뼈가 버티는 자리는 가죽빛이 돈다
    return flesh(v, clamp(0.5 * smooth(0.46, 0.68, cold(u, w)) + 0.3 * p), 0.5 * smooth(0.42, 0.64, warm(u, w)) * (1 - 0.5 * p));
  });
}

/** 한 얼굴의 큰 그림부터 멀리서 볼 작은 그림까지 */
function develop(shot) {
  const prints = [];
  for (let n = SIZE, a = shot; prints.length < LEVELS;) {
    a = shrink(a, n, n);
    prints.push(print((n >>= 1), a));
  }
  const t = prints[0].tex(false);
  t.mipmaps = prints.map((p) => p.c);
  t.minFilter = THREE.NearestMipmapNearestFilter;
  return t;
}

/** 다문 입, 막 벌어지는 입, 벌어진 입의 세 장 */
export function faceMaps() {
  const R = new Relief(SIZE, SIZE, 1);
  const shots = [[SHUT, 0], [AGAPE, Math.floor((1 - BELOW) * SIZE)]].map(([mouth, from]) => expose(R.carve(clay(mouth), from), from));
  shots.splice(1, 0, shots[0].map((v, i) => (v + shots[1][i]) / 2));
  return shots.map(develop);
}

/** 얼굴 뒤로 이어지는 머리. 얼굴과 같은 가죽이 팽팽하게 덮여 있다 */
export function skullMap() {
  const N = 64;
  const [blot, pore, cold, warm] = [fbm(43, 4, 2), fbm(47, 40, 1), fbm(45, 5, 2), fbm(49, 5, 2)];
  return new Paint(N, N, 41).fill('#000000').map((_r, _g, _b, x, y) => {
    const [u, w] = [x / N, 1 - y / N];
    return flesh(0.42 + 0.26 * (blot(u, w) - 0.5) + 0.09 * (pore(u, w) - 0.5), 0.5 * smooth(0.46, 0.68, cold(u, w)), 0.28 * smooth(0.42, 0.64, warm(u, w)));
  }).tex();
}
