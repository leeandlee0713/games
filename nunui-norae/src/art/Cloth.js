import { rng } from '../engine/math.js';
import { Paint, clamp, fbm, hex, smooth } from './Paint.js';

/**
 * 돌에 새긴 얼굴과 옷감. 64픽셀짜리 거친 그림을 그린다.
 *
 *  얼굴: 64x64. 앞에서 비춘 그대로 붙인다. 눈은 y 30, 코끝은 y 40, 입은 y 48 언저리
 */

export const mul = (c, k, cool = 0) => {
  const [r, g, b] = hex(c);
  return [r * k * (1 - cool * 0.1), g * k, b * k * (1 + cool * 0.1)];
};
const bell = (x, cx, rx, y, cy, ry) => Math.exp(-(((x - cx) / rx) ** 2) - ((y - cy) / ry) ** 2);

// ───────── 얼굴 ─────────

export function portrait(seed, o) {
  const p = new Paint(64, 64, seed);
  const S = hex(o.skin);
  const dark = (k) => [S[0] * k, S[1] * k * 0.93, S[2] * k * 0.88];
  const hollow = o.hollow ?? 0.3;
  p.fill(S);
  // 광대와 이마는 앞으로 나오고 볼과 눈가는 들어간다
  p.map((r, g, b, x, y) => {
    const u = Math.abs(x - 31.5) / 32;
    const both = (cx, rx, cy, ry) => bell(x, 32 - cx, rx, y, cy, ry) + bell(x, 32 + cx, rx, y, cy, ry);
    let k = 1.05 - 0.34 * u ** 2.4;
    k += 0.07 * bell(x, 32, 12, y, 13, 8) + 0.1 * both(15, 5, 37, 4);
    k -= hollow * 0.42 * both(17, 6, 48, 8) + 0.14 * bell(x, 32, 9, y, 53, 2.5);
    k += 0.06 * bell(x, 32, 6, y, 58, 4);
    k -= 0.14 * smooth(0.86, 1, y / 63);
    return [r * k, g * k, b * k];
  });
  p.grime(0.88, 1.06, 7, seed);
  const ey = o.eyeY ?? 30;
  for (const d of [-1, 1]) {
    const cx = 32 + d * 11;
    const at = (n) => cx + d * n; // n 이 크면 바깥쪽
    const deep = o.deep ?? 0.36;
    p.ellipse(cx, ey - 1, 8, 5, dark(0.42), deep).ellipse(cx, ey, 6, 3.4, dark(0.36), deep * 0.8);
    if (o.eyes === 'void') {
      const f = fbm(seed + 9, 8, 3);
      p.mask('#4a2f22', (u, v, x, y) => smooth(1.5, 0.8, Math.hypot((x - cx) / 9.5, (y - ey) / 7) + (f(u, v) - 0.5) * 0.5) * 0.7);
      p.mask('#050303', (u, v, x, y) => smooth(1.12, 0.84, Math.hypot((x - cx) / 8.6, (y - ey) / 5.8) + (f(v, u) - 0.5) * 0.35));
    } else if (o.eyes === 'smile') {
      p.line(at(-5), ey, at(-1), ey - 1, '#1a110c', 0.95).line(at(-1), ey - 1, at(5), ey + 1, '#1a110c', 0.95);
      p.rect(cx - 3, ey, 6, 1, '#b8ab96').rect(cx - 1, ey, 3, 1, '#120b08');
      p.line(at(-4), ey + 2, at(5), ey + 2, dark(0.62), 0.7).line(at(6), ey - 1, at(9), ey - 3, dark(0.6), 0.55).line(at(6), ey + 1, at(9), ey + 2, dark(0.6), 0.5);
    } else {
      const op = o.open ?? 1.9;
      const dr = o.droop ?? 0;
      p.ellipse(cx, ey + 0.3, 4.6, op, o.white ?? '#c6bda8');
      p.rect(cx - 1 + (o.gaze ?? 0), ey - Math.round(op) + 1, 3, Math.round(op * 2) - 1, '#160d09').rect(cx + (o.gaze ?? 0), ey - 1, 1, 1, '#ded6c4');
      p.line(at(-5), ey, at(-2), ey - op, '#1a110c', 0.95).line(at(-2), ey - op, at(3), ey - op + dr * 0.5, '#1a110c', 0.95).line(at(3), ey - op + dr * 0.5, at(6), ey + dr, '#1a110c', 0.9);
      p.line(at(-4), ey + op + 1, at(4), ey + op + 1, dark(0.58), 0.6);
      p.line(at(-4), ey - op - 2, at(5), ey - op - 2 + dr, dark(0.6), 0.55);
    }
    if (o.bags) p.line(at(-5), ey + 5, at(2), ey + 6, dark(0.5), o.bags).line(at(2), ey + 6, at(6), ey + 4, dark(0.5), o.bags * 0.8);
    const [bi, bo, bw, bc, ba] = o.brow ?? [0, 0, 2, '#1c140f', 0.9];
    p.line(at(-6), ey - 7 + bi, at(1), ey - 8 + (bi + bo) / 2, bc, ba ?? 0.9, bw).line(at(1), ey - 8 + (bi + bo) / 2, at(7), ey - 7 + bo, bc, (ba ?? 0.9) * 0.9, Math.max(1, bw - 1));
  }
  // 코
  const ny = o.noseY ?? 40;
  p.line(29, ey - 3, 28, ny - 2, dark(0.64), 0.5, 2).line(33, ey - 4, 33, ny - 2, mul(S, 1.16), 0.6, 2);
  p.rect(27, ny, 10, 1, dark(0.46), 0.8).rect(28, ny, 2, 1, '#170c08').rect(34, ny, 2, 1, '#170c08');
  p.line(26, ny - 2, 26, ny, dark(0.55), 0.6).line(37, ny - 2, 37, ny, dark(0.55), 0.6);
  // 입
  const my = o.mouthY ?? 48;
  const mw = o.mouthW ?? 8;
  const cv = o.curve ?? 0;
  const lip = o.lip ?? [S[0] * 0.72, S[1] * 0.5, S[2] * 0.46];
  if (o.agape) p.ellipse(32, my + 1, mw * 0.66, o.agape + 1, dark(0.4), 0.8).ellipse(32, my + 1, mw * 0.55, o.agape, '#0a0504');
  for (let x = -mw; x <= mw; x++) {
    const y = my - Math.round(cv * (x / mw) ** 2);
    if (!o.agape) p.rect(32 + x, y, 1, 1, '#24110d', 0.92);
    if (Math.abs(x) < mw - 1) p.rect(32 + x, y - 1, 1, 1, lip, 0.8).rect(32 + x, y + (o.agape ? o.agape * 2 : 1), 1, 2, lip, 0.6);
  }
  p.rect(32 - 4, my + 5, 9, 1, dark(0.6), 0.5);
  const W = o.wrinkle ?? 0;
  if (W) {
    const wc = dark(0.48);
    p.line(24, 41, 21, 51, wc, 0.75 * W).line(40, 41, 43, 51, wc, 0.75 * W);
    p.line(20, 15, 44, 14, wc, 0.5 * W).line(18, 19, 46, 18, wc, 0.42 * W).line(22, 11, 42, 11, wc, 0.35 * W);
    p.line(30, 22, 30, 26, wc, 0.5 * W).line(35, 22, 34, 26, wc, 0.4 * W);
    if (W > 0.8) p.line(12, 40, 16, 54, wc, 0.5).line(52, 40, 48, 54, wc, 0.5).line(26, 53, 24, 60, wc, 0.45).line(39, 53, 41, 60, wc, 0.45).line(10, 33, 6, 30, wc, 0.6).line(54, 33, 58, 30, wc, 0.6);
  }
  if (o.stubble) p.map((r, g, b, x, y) => (y > 43 && p.r() < o.stubble && Math.abs(x - 32) < 27 ? [r * 0.74, g * 0.76, b * 0.8] : null));
  if (o.spots) for (let i = 0; i < o.spots; i++) p.rect(6 + p.r() * 52, 8 + p.r() * 50, 1 + p.r() * 2, 1, dark(0.62), 0.55);
  if (o.dirt) {
    const f = fbm(seed + 31, 5, 4);
    p.mask(o.dirtCol ?? '#3a2a1c', (u, v) => smooth(0.5, 0.8, f(u, v)) * o.dirt);
  }
  if (o.extra) o.extra(p);
  return p.quant(28);
}

// ───────── 옷감 ─────────

/** 천의 결과 큰 주름. 면이 접힌 자리는 한쪽이 밝고 한쪽이 어둡다 */
export function weave(p, seed, amount = 1) {
  const f = fbm(seed + 5, 3, 2);
  const g = fbm(seed + 8, 8, 3);
  const { w, h } = p;
  p.map((r, G, b, x, y) => {
    const d = f(x / w + 0.012, y / h + 0.03) - f(x / w - 0.012, y / h - 0.03);
    const k = 1 + amount * (d * 1.1 + (g(x / w, y / h) - 0.5) * 0.16) - (x % 2 ? 0.03 : 0);
    return [r * k, G * k, b * k];
  });
  const base = p.x.getImageData(w >> 1, h >> 1, 1, 1).data;
  for (let i = 0; i < 5 * amount * (w / 64); i++) {
    const x = p.r() * w;
    const y = 6 + p.r() * (h - 14);
    const dx = (p.r() - 0.5) * 22;
    const dy = 4 + p.r() * 11;
    p.line(x, y, x + dx, y + dy, [base[0] * 0.6, base[1] * 0.6, base[2] * 0.6], 0.32, 1).line(x + 1, y - 1, x + dx + 1, y + dy - 1, [base[0] * 1.35, base[1] * 1.35, base[2] * 1.35], 0.24, 1);
  }
  return p;
}

export function cloth(w, seed, base, paint, o = {}) {
  const p = new Paint(w, 64, seed);
  p.fill(base);
  weave(p, seed, o.fold ?? 1);
  paint?.(p);
  if (o.dirt) {
    const f = fbm(seed + 40, o.dirtN ?? 4, 4);
    p.mask(o.dirtCol ?? '#5a3c22', (u, v) => smooth(0.54, 0.8, f(u, v) + (o.dirtLow ?? 0) * (v - 0.5)) * o.dirt);
  }
  p.quant(o.levels ?? 24);
  if (o.rag) rag(p, seed, o.rag);
  return p;
}

/** 아랫단을 톱니처럼 찢는다. rag = [찢기기 시작하는 높이, 깊이] 픽셀 */
export function rag(p, seed, [from, deep, holes = 0]) {
  const r = rng(seed * 7 + 3);
  const cut = [];
  let y = 0;
  for (let x = 0; x < p.w; x++) {
    if (r() < 0.34) y = r() * deep;
    else y += (r() - 0.45) * 5;
    y = clamp(y, 0, deep);
    cut.push(from + y);
  }
  for (let i = 0; i < 4; i++) cut[p.w - 1 - i] = cut[i];
  const f = fbm(seed + 71, 5, 3);
  p.map((R, G, B, x, yy) => {
    if (yy > cut[x]) return [R, G, B, 0];
    if (holes && yy > 10 && f(x / p.w, yy / p.h) > 1 - holes) return [R, G, B, 0];
    return yy > cut[x] - 2 ? [R * 0.7, G * 0.66, B * 0.6, 255] : null;
  });
}

/** 밧줄과 쇠붙이처럼 무늬 없는 조각 */
export function plain(seed, c, lo = 0.8, hi = 1.12, dots = null) {
  const p = new Paint(32, 32, seed);
  p.fill(c).grime(lo, hi, 4, seed);
  if (dots) p.speck(60, dots, 1, 2);
  return p.quant(24);
}
