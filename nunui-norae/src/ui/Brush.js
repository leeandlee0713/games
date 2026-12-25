import { rng } from '../engine/math.js';

/**
 * 붓글씨 표제 '눈의노래'. 획마다 [x, y, 굵기] 점을 잇고, 갈필이 갈라지는 결을 남겨 도트로 찍는다.
 * 글자 하나는 대략 64x66 칸이다.
 */
const NUN = [
  [[19, 2, 5], [16, 10, 5], [16, 17, 5.4], [27, 19, 4.4], [40, 18, 4.2], [49, 15, 5.6]],
  [[1, 32, 3.6], [9, 30, 5.6], [26, 30, 4.4], [44, 28, 4.6], [58, 27, 6.8], [64, 30, 2.4]],
  [[33, 30, 4.8], [33, 38, 4.6], [31, 45, 2]],
  [[16, 43, 5.4], [14, 52, 5], [15, 60, 5.6], [26, 63, 5], [42, 62, 4.4], [55, 59, 6.6], [62, 57, 1.8]],
];
const UI = [
  [[20, 6, 4.8], [10, 9, 5], [6, 18, 4.6], [10, 28, 4.6], [20, 31, 5.2], [29, 27, 4.8], [32, 18, 4.2], [28, 9, 4], [18, 6, 3]],
  [[-3, 47, 3.8], [6, 44, 5.4], [21, 44, 4.2], [37, 40, 6], [43, 41, 1.8]],
  [[46, 0, 3], [49, 5, 6.8], [48, 24, 5.2], [47, 46, 4.4], [47, 60, 2.8], [46, 67, 0.9]],
];
const NO = [
  [[17, 4, 5.4], [14, 14, 5], [15, 23, 5.8], [27, 25, 4.6], [41, 23, 4.4], [52, 19, 6]],
  [[33, 31, 4], [34, 39, 5], [33, 48, 5]],
  [[0, 52, 3.4], [9, 50, 5.6], [28, 50, 4.6], [46, 47, 5], [60, 45, 7.2], [67, 48, 2]],
];
const RAE = [
  [[4, 11, 5], [15, 8, 4.2], [27, 7, 6.2], [28, 12, 5], [26, 23, 4]],
  [[26, 23, 4], [16, 25, 3.6], [7, 27, 4.8], [5, 34, 4.4], [6, 44, 5]],
  [[6, 44, 5], [15, 46, 4.4], [25, 43, 4.6], [35, 37, 2]],
  [[40, 9, 3], [42, 13, 5.4], [41, 30, 4.6], [41, 50, 3.2], [40, 56, 1.2]],
  [[42, 29, 3.6], [48, 28, 3.8], [55, 28, 3.4]],
  [[54, 0, 3], [57, 5, 7.2], [56, 26, 5.6], [56, 50, 4.4], [55, 64, 2.6], [54, 74, 0.8]],
];
/** 글자마다 놓이는 자리와 크기. 큰 글자와 작은 글자가 엇갈려 가락을 탄다 */
const TITLE = [[NUN, 3, 7, 1], [UI, 74, 17, 0.84], [NO, 122, 13, 0.92], [RAE, 189, 2, 1.04]];
const SIZE = [256, 84];

const spline = (p, t) => {
  const n = p.length - 1;
  const f = Math.min(n - 1e-6, Math.max(0, t * n));
  const i = Math.floor(f);
  const u = f - i;
  const g = (k) => p[Math.min(n, Math.max(0, k))];
  return [0, 1, 2].map((a) => {
    const [p0, p1, p2, p3] = [g(i - 1)[a], g(i)[a], g(i + 1)[a], g(i + 2)[a]];
    return 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (3 * p1 - p0 - 3 * p2 + p3) * u * u * u);
  });
};

export function brushTitle({ ink = [240, 236, 226], scale = 1 } = {}) {
  const W = Math.round(SIZE[0] * scale);
  const H = Math.round(SIZE[1] * scale);
  const a = new Float32Array(W * H);
  const r = rng(2026);
  const draw = (glyph, ox, oy, k) => {
    for (const raw of glyph) {
      const s = raw.map(([a0, b0, c0]) => [a0 * k, b0 * k, c0 * (0.4 + k * 0.6)]);
      const N = 260;
      // 붓털 열다섯 갈래. 획이 끝나 갈수록 몇 갈래는 먹이 마른다
      const hair = Array.from({ length: 15 }, () => ({ dry: 0.52 + r() * 0.62, w: 0.72 + r() * 0.6 }));
      let px = null;
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const [x, y, w] = spline(s, t);
        if (px) {
          const dx = x - px[0];
          const dy = y - px[1];
          const l = Math.hypot(dx, dy) || 1;
          const nx = -dy / l;
          const ny = dx / l;
          hair.forEach((h, j) => {
            const q = j / 14 - 0.5;
            const edge = Math.abs(q) * 2;
            if (t > h.dry && r() < 0.62 + edge * 0.3) return;
            const e = q * w * 1.02;
            const X = (x + nx * e + ox) * scale;
            const Y = (y + ny * e + oy) * scale;
            const R = Math.max(0.55, w * 0.075 * h.w) * scale;
            for (let b = Math.floor(Y - R); b <= Y + R; b++) for (let c = Math.floor(X - R); c <= X + R; c++) {
              if (c < 0 || b < 0 || c >= W || b >= H) continue;
              const d = Math.hypot(c + 0.5 - X, b + 0.5 - Y);
              if (d < R + 0.3) a[b * W + c] = Math.max(a[b * W + c], 1 - d * 0.12);
            }
          });
        }
        px = [x, y];
      }
      // 붓을 눌러 뗀 자리에 튄 먹
      const [ex, ey] = s[s.length - 1];
      for (let i = 0; i < 4; i++) {
        const X = Math.round((ex + ox + (r() - 0.3) * 9) * scale);
        const Y = Math.round((ey + oy + (r() - 0.5) * 6) * scale);
        if (r() < 0.5 && X > 0 && Y > 0 && X < W && Y < H) a[Y * W + X] = 0.9;
      }
    }
  };
  for (const g of TITLE) draw(...g);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d');
  const img = x.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    if (a[i] < 0.35) continue;
    const k = 0.86 + 0.14 * a[i];
    img.data.set([ink[0] * k, ink[1] * k, ink[2] * k, 255], i * 4);
  }
  x.putImageData(img, 0, 0);
  return c;
}

/** 붉은 인장. 꺼지지 않은 불꽃 하나를 새겼다 */
const SEAL = [
  '..............',
  '.############.',
  '.#####.#####..',
  '.####..######.',
  '.####...#####.',
  '.###..#..####.',
  '.##..##..####.',
  '.##.###...###.',
  '..#.##..#.###.',
  '.##....##.##..',
  '.###..##..###.',
  '.####....####.',
  '.############.',
  '...##########.',
];

export function seal(color = '#b9352a') {
  const c = document.createElement('canvas');
  c.width = c.height = 14;
  const x = c.getContext('2d');
  x.fillStyle = color;
  SEAL.forEach((row, j) => [...row].forEach((v, i) => v === '#' && x.fillRect(i, j, 1, 1)));
  return c;
}
