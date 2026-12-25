import { clamp, smooth } from '../engine/math.js';
import { PATHS } from '../play/Path.js';
import { LAKE, ROAD, land } from '../world/Land.js';

/** 지도에 담는 네모. 한 점이 8m */
const X0 = -1500;
const Z0 = -1040;
const SPAN = 2400;
const N = 300;

export const mapAt = (x, z) => [((x - X0) / SPAN) * 100, ((z - Z0) / SPAN) * 100];

/**
 * 종이에 먹이 스민 빛깔. 비탈이 설수록 먹이 짙고, 구름바다 아래는 푸른 물이 든다.
 * dx, dz 는 동쪽과 남쪽으로의 기울기, cut 은 등고선이 지나는 칸인가, i, j 는 종이 결을 정하는 칸 번호
 */
export function ink(x, z, y, dx, dz, cut, i, j, out) {
  const steep = Math.hypot(dx, dz);
  const lit = (0.55 * dx + 0.55 * dz + 0.63) / Math.hypot(steep, 1);
  let t = 0.98 - smooth(0.35, 2.4, steep) * 0.5 - clamp(0.6 - lit) * 0.42;
  if (cut) t -= 0.13;
  let q = Math.imul(i, 374761393) + Math.imul(j, 668265263);
  q = Math.imul(q ^ (q >>> 13), 1274126177);
  const noise = ((q >>> 16) & 15) / 15 - 0.5;
  t = clamp(Math.round((t + noise * 0.06) * 14) / 14, 0.1, 1);
  const w = y < 640 ? smooth(640, 420, y) * 0.55 : 0;
  out[0] = (226 * t + 6) * (1 - w * 0.42);
  out[1] = (217 * t + 8) * (1 - w * 0.24);
  out[2] = (197 * t + 14) * (1 - w * 0.02) + 8 * w;
  if (y < LAKE.y + 0.6 && (x - LAKE.x) ** 2 + (z - LAKE.z) ** 2 < LAKE.r * LAKE.r * 2) {
    out[0] = 128;
    out[1] = 152;
    out[2] = 170;
  }
  return out;
}

/** 옛 산수화처럼 먹으로 그린 산길 지도 */
export function drawMap() {
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d');
  const h = new Float32Array((N + 2) * (N + 2));
  const s = SPAN / N;
  for (let j = 0; j < N + 2; j++) for (let i = 0; i < N + 2; i++) h[j * (N + 2) + i] = land.base(X0 + i * s, Z0 + j * s);
  const img = g.createImageData(N, N);
  const col = [0, 0, 0, 255];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * (N + 2) + i;
    const y = h[k];
    const dx = (h[k + 1] - y) / s;
    const dz = (h[k + N + 2] - y) / s;
    const cut = Math.floor(y / 100) !== Math.floor(h[k + 1] / 100) || Math.floor(y / 100) !== Math.floor(h[k + N + 2] / 100);
    ink(X0 + i * s, Z0 + j * s, y, dx, dz, cut, i, j, col);
    img.data.set(col, (j * N + i) * 4);
  }
  g.putImageData(img, 0, 0);
  const dot = (x, z, color, w = 1) => {
    g.fillStyle = color;
    g.fillRect(Math.round(((x - X0) / SPAN) * N - w / 2), Math.round(((z - Z0) / SPAN) * N - w / 2), w, w);
  };
  for (const p of PATHS) for (let d = 0; d < p.L; d += 5) {
    const [x, z] = p.at(d);
    dot(x, z, '#efe6d2', 4);
  }
  for (const p of PATHS) for (let d = 0; d < p.L; d += 6) {
    const [x, z] = p.at(d);
    if (Math.floor(d / 30) % 5 !== 4) dot(x, z, '#a8321f', 2);
  }
  ROAD.forEach(([x, z]) => dot(x, z, '#4a4336', 2));
  // 종이 가장자리
  g.fillStyle = '#0a0d17';
  for (let i = 0; i < N; i++) {
    const a = Math.floor(Math.abs(Math.sin(i * 0.37) + Math.sin(i * 0.113 + 2)) * 1.2);
    g.fillRect(i, 0, 1, a);
    g.fillRect(i, N - Math.floor(Math.abs(Math.sin(i * 0.29 + 1)) * 2), 1, 3);
    g.fillRect(0, i, a, 1);
    g.fillRect(N - Math.floor(Math.abs(Math.sin(i * 0.23)) * 2), i, 3, 1);
  }
  return c;
}
