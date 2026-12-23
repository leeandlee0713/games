import { Paint, fbm, rng } from './ProceduralTextures.js';

/**
 * 사람들의 얼굴과 옷. 48~64픽셀짜리 거친 그림을 실행할 때 그린다.
 *
 *  얼굴  : 64x64. 앞에서 비춘 그대로 붙인다. 눈은 y 30, 코끝은 y 40, 입은 y 48 언저리
 *  몸통  : 128x64. 왼쪽 절반이 앞(가운데 x 32), 오른쪽 절반이 등(가운데 x 96)
 *  팔다리: 64x64. 한 바퀴를 두른다. 바깥쪽이 x 32
 */

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const hex = (c) => {
  if (Array.isArray(c)) return c;
  const n = Number.parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const mul = (c, k, cool = 0) => {
  const [r, g, b] = hex(c);
  return [r * k * (1 - cool * 0.1), g * k, b * k * (1 + cool * 0.1)];
};
const bell = (x, cx, rx, y, cy, ry) => Math.exp(-(((x - cx) / rx) ** 2) - ((y - cy) / ry) ** 2);

// ───────── 얼굴 ─────────

function portrait(seed, o) {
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
  return p.quant(28).tex(false);
}

// ───────── 옷감 ─────────

/** 천의 결과 큰 주름. 면이 접힌 자리는 한쪽이 밝고 한쪽이 어둡다 */
function weave(p, seed, amount = 1) {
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

function cloth(w, seed, base, paint, o = {}) {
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
  return p.tex(o.repeat ?? true);
}

/** 아랫단을 톱니처럼 찢는다. rag = [찢기기 시작하는 높이, 깊이] 픽셀 */
function rag(p, seed, [from, deep, holes = 0]) {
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

/** 꽃무늬. 네모 픽셀을 뿌리고 다섯 점짜리 꽃을 얹는다 */
function floral(p, cols, flowers, o = {}) {
  const { r } = p;
  const s = o.cell ?? 3;
  for (let y = 0; y < p.h; y += s) for (let x = 0; x < p.w; x += s) p.rect(x, y, s, s, cols[Math.floor(r() * cols.length)]);
  for (let i = 0; i < (o.n ?? 40); i++) {
    const x = Math.floor((r() * p.w) / s) * s;
    const y = Math.floor((r() * p.h) / s) * s;
    const [a, b] = flowers[Math.floor(r() * flowers.length)];
    p.rect(x - s, y, s * 3, s, a).rect(x, y - s, s, s * 3, a).rect(x, y, s, s, b);
  }
  if (o.quilt) {
    const q = o.quilt;
    p.map((R, G, B, x, y) => {
      const a = (x + y) % q;
      const c = (((x - y) % q) + q) % q;
      return a === 0 || c === 0 ? [R * 0.56, G * 0.54, B * 0.52] : a === 1 || c === 1 ? [R * 1.12, G * 1.12, B * 1.12] : null;
    });
  }
}

const rib = (p, y, h, a = 0.24) => {
  for (let x = 0; x < p.w; x += 3) p.rect(x, y, 1, h, '#000000', a).rect(x + 1, y, 1, h, '#ffffff', a * 0.3);
  p.rect(0, y, p.w, 1, '#000000', a * 1.3);
};

/** 제복 셔츠. 앞단추, 뚜껑 달린 주머니 둘, 이름표, 배지 */
function shirt(seed, base, o = {}) {
  return cloth(128, seed, base, (p) => {
    const lo = mul(base, 0.52);
    const hi = mul(base, 1.34);
    p.rect(29, 0, 7, 64, mul(base, 0.92)).rect(29, 0, 1, 64, lo, 0.8).rect(35, 0, 1, 64, hi, 0.5);
    for (let y = 13; y < 64; y += 9) p.rect(32, y, 1, 1, '#c9ccd2', 0.8);
    for (const x of [14, 41]) {
      p.rect(x, 22, 11, 14, mul(base, 0.95)).frame(x, 22, 11, 14, hi, lo, 0.75);
      p.rect(x, 22, 11, 5, mul(base, 1.06)).rect(x, 26, 11, 1, lo).rect(x + 5, 27, 1, 9, lo, 0.6).rect(x + 5, 25, 1, 1, '#c9ccd2');
    }
    if (o.tag) p.rect(15, 17, 9, 3, o.tag).rect(15, 19, 9, 1, '#15171c', 0.5);
    if (o.badge) {
      p.rect(43, 10, 7, 9, mul(o.badge, 0.7)).rect(44, 9, 5, 10, o.badge).rect(43, 11, 7, 6, o.badge).rect(45, 12, 3, 4, mul(o.badge, 0.62)).rect(46, 13, 1, 2, mul(o.badge, 1.3)).rect(46, 19, 1, 2, mul(o.badge, 0.8));
    }
    if (o.pin) p.rect(42, 17, 9, 3, o.pin).rect(44, 15, 5, 2, o.pin).rect(43, 18, 7, 1, mul(o.pin, 0.6));
    // 목 안쪽 흰 속옷
    p.x.fillStyle = p.css(o.under ?? '#a8a69c');
    for (let y = 0; y < 8; y++) p.x.fillRect(28 + Math.floor(y / 2), y, 9 - 2 * Math.floor(y / 2), 1);
    // 등판
    p.rect(70, 12, 52, 1, lo, 0.7).rect(70, 13, 52, 1, hi, 0.35).rect(95, 13, 1, 51, lo, 0.3);
  }, o);
}

/** 바지. 앞주름 하나와 옆선 */
function trousers(seed, base, o = {}) {
  return cloth(64, seed, base, (p) => {
    const lo = mul(base, 0.6);
    const hi = mul(base, 1.38);
    if (o.crease !== false) p.rect(16, 0, 1, 64, hi, 0.55).rect(17, 0, 1, 64, lo, 0.6);
    p.rect(32, 0, 1, 64, lo, 0.6).rect(0, 0, 1, 64, lo, 0.6);
    for (const [x, y, w] of [[8, 5, 14], [12, 28, 12], [6, 32, 9], [38, 30, 14]]) p.line(x, y, x + w, y + 3, lo, 0.45).line(x, y + 1, x + w, y + 4, hi, 0.25);
    if (o.fade) for (let y = 4; y < 60; y++) p.rect(11 + p.r() * 3, y, 7 + p.r() * 4, 1, mul(base, 1.5), 0.32);
    if (o.cargo) p.frame(26, 22, 14, 17, hi, lo, 0.9).rect(26, 22, 14, 5, mul(base, 1.14)).rect(26, 26, 14, 1, lo);
    p.rect(0, 61, 64, 1, lo, 0.8);
  }, o);
}

export function buildPeople(T) {
  const plain = (seed, c, lo = 0.8, hi = 1.12, dots = null) => {
    const p = new Paint(16, 16, seed);
    p.fill(c).grime(lo, hi, 4, seed);
    if (dots) p.speck(26, dots, 1, 2);
    return p.quant(24).tex(true);
  };

  // ── 얼굴 ──
  T.fOwner = portrait(601, { skin: '#c9a07c', eyes: 'smile', brow: [1, 1, 1, '#4a3426', 0.8], curve: 2, mouthW: 8, wrinkle: 0.42, hollow: 0.12, lip: '#a4604e', deep: 0.2 });
  T.fOwnerTrue = portrait(603, { skin: '#b4a794', eyes: 'void', brow: [1, 1, 1, '#5a5046', 0.45], agape: 1.2, mouthW: 7, wrinkle: 0.7, hollow: 0.75, lip: '#6e5a50', dirt: 0.5, dirtCol: '#4a3a2c' });
  T.fGuard = portrait(605, { skin: '#b98f69', brow: [0, 1, 3, '#1c140f', 1], open: 1.6, droop: 1, bags: 0.6, curve: -2, mouthW: 10, lip: '#94684c', wrinkle: 0.62, hollow: 0.42, stubble: 0.28 });
  T.fYun = portrait(607, { skin: '#dcb593', brow: [-3, 1, 1, '#2c1d18', 0.95], open: 2.5, droop: 1, curve: -2, mouthW: 6, lip: '#b06a5c', hollow: 0.14, deep: 0.28, bags: 0.28 });
  T.fOh = portrait(609, { skin: '#bd9069', brow: [1, -1, 3, '#15100d', 1], open: 1.7, curve: -1, mouthW: 9, lip: '#986850', hollow: 0.34, wrinkle: 0.3, stubble: 0.16 });
  T.fGranny = portrait(611, { skin: '#a67d58', brow: [0, 2, 1, '#8d877b', 0.7], open: 1.2, droop: 2, bags: 0.7, curve: -2, mouthW: 9, lip: '#80563e', wrinkle: 1, hollow: 0.62, spots: 14 });
  T.fCha = portrait(613, { skin: '#b0967a', eyes: 'void', brow: [2, 0, 1, '#1a1410', 0.6], curve: -1, mouthW: 8, wrinkle: 0.85, hollow: 1, lip: '#6d4a3e', dirt: 0.42 });
  T.fCourier = portrait(615, { skin: '#c4986f', brow: [0, 0, 3, '#17110d', 1], open: 1.8, curve: -1, mouthW: 8, lip: '#a06e54', hollow: 0.22, stubble: 0.1 });
  T.fExguard = portrait(617, { skin: '#b59a7c', brow: [-2, 2, 1, '#5d5448', 0.8], open: 1.4, droop: 2, bags: 1, curve: -3, mouthW: 9, lip: '#85664e', wrinkle: 1, hollow: 0.95, deep: 0.62, stubble: 0.34, spots: 8 });
  T.fAnchor = portrait(619, { skin: '#d2a67e', brow: [1, -1, 3, '#110d0b', 1], open: 1.9, curve: -1, mouthW: 8, lip: '#aa7259', hollow: 0.12 });
  T.fPolice = portrait(621, { skin: '#cba27c', brow: [1, 0, 3, '#14100d', 1], open: 1.7, curve: -1, mouthW: 8, lip: '#a4705a', hollow: 0.2 });

  // ── 살갗과 머리카락 ──
  T.sFair = plain(631, '#cda582', 0.86, 1.06);
  T.sTan = plain(632, '#b98f69', 0.86, 1.06);
  T.sOld = plain(633, '#a07650', 0.8, 1.08, ['#8a6242', '#b58c66']);
  T.sPale = plain(634, '#b0a08a', 0.74, 1.06, ['#8d7a64', '#c0b29c']);
  T.sBurnt = plain(635, '#33291f', 0.6, 1.3, ['#1b1511', '#4a3a2b']);
  T.hBrown = plain(641, '#46301f', 0.78, 1.26);
  T.hAsh = plain(642, '#58504a', 0.72, 1.3);
  T.hBlack = plain(643, '#1b1715', 0.7, 1.6);
  T.hDark = plain(644, '#2f1f1a', 0.7, 1.4);
  T.hWhite = plain(645, '#b4b6b4', 0.8, 1.12);
  T.hGray = plain(646, '#6f685e', 0.72, 1.24);

  // ── 건물주: 니트 위에 누빈 꽃무늬 조끼 ──
  const knit = '#b3a37f';
  T.cKnit = cloth(128, 651, knit, (p) => {
    for (let y = 1; y < 64; y += 3) for (let x = (y % 2) * 2; x < 128; x += 4) p.rect(x, y, 2, 1, '#000000', 0.07);
    rib(p, 0, 5);
    rib(p, 57, 7);
  });
  T.cKnitArm = cloth(64, 652, knit, (p) => {
    for (let y = 1; y < 64; y += 3) for (let x = (y % 2) * 2; x < 64; x += 4) p.rect(x, y, 2, 1, '#000000', 0.07);
    rib(p, 55, 9);
  });
  T.cKnitDirty = cloth(64, 653, '#a69775', (p) => rib(p, 55, 9), { dirt: 0.55 });
  T.cQuilt = (() => {
    const p = new Paint(128, 64, 655);
    floral(p, ['#6b564c', '#7b6c58', '#6c6f56', '#8a7e68', '#5a4c43', '#9a8a74', '#836460'], [['#b08488', '#d8c6a8'], ['#c8a29c', '#855254'], ['#c2b492', '#9a6662'], ['#737d60', '#bfb298']], { cell: 3, n: 74, quilt: 13 });
    weave(p, 655, 0.5);
    const trim = '#4a342e';
    // 앞단과 깃, 밑단을 두른 띠
    for (const x of [0, 124]) p.rect(x, 0, 4, 64, trim).rect(x ? x : 3, 0, 1, 64, '#2a1c18');
    p.rect(0, 0, 128, 3, trim).rect(0, 60, 128, 4, trim).rect(0, 60, 128, 1, '#2a1c18');
    for (const x of [8, 104]) p.frame(x, 40, 16, 16, '#6b4d44', '#2a1c18').rect(x, 40, 16, 3, trim).rect(x, 43, 16, 1, '#1e1412');
    return p.quant(26).tex(false);
  })();
  T.cBlack = trousers(657, '#29282a');
  T.cBlackDirty = trousers(658, '#262422', { dirt: 0.4, dirtCol: '#4a3826' });
  T.oSlipper = plain(661, '#3a567e', 0.8, 1.14);
  T.oKey = plain(662, '#a8894a', 0.7, 1.4);
  T.oSteel = plain(663, '#8f959a', 0.6, 1.4);
  // 어깨에 두른 광목. 아랫단이 찢겼다
  T.cShawl = cloth(128, 665, '#c5baa0', (p) => {
    for (let i = 0; i < 9; i++) p.line(p.r() * 128, 0, p.r() * 128, 60, '#8f8468', 0.26, 2).line(p.r() * 128, 0, p.r() * 128, 60, '#e6dcc2', 0.2, 1);
  }, { dirt: 0.7, dirtCol: '#7a4a2c', dirtLow: 0.3, rag: [50, 13], fold: 1.2 });
  T.cSheet = cloth(64, 667, '#c2b79d', (p) => {
    for (let x = 4; x < 64; x += 11) p.line(x + p.r() * 4, 0, x - 4 + p.r() * 8, 63, '#887d62', 0.26, 2).line(x + 5, 0, x + 3, 63, '#e6dcc2', 0.16, 2);
  }, { dirt: 0.85, dirtCol: '#744426', dirtLow: 0.45, rag: [46, 17], fold: 1.2, repeat: false });

  // ── 제복 ──
  const navy = '#4b546d';
  T.cGuard = shirt(671, navy, { tag: '#1c1f28', badge: '#a7a9a6' });
  T.cExguard = shirt(672, '#444c62', { pin: '#b39a56', dirt: 0.34, dirtCol: '#2a2620', under: '#8f887a' });
  T.cPolice = shirt(673, '#29303f', { tag: '#b3b1a6', badge: '#b6b2a4', under: '#23293a' });
  const sleeve = (seed, base, patch, o = {}) => cloth(64, seed, base, (p) => {
    if (patch) p.ellipse(32, 14, 6, 7, patch[0]).ellipse(32, 14, 4, 5, patch[1]).rect(31, 10, 3, 8, patch[2]).rect(29, 13, 7, 2, patch[2]);
    p.rect(0, 57, 64, 1, mul(base, 0.5)).rect(0, 58, 64, 6, mul(base, 0.86)).rect(32, 59, 1, 2, '#c9ccd2');
  }, o);
  T.cGuardArm = sleeve(675, navy, ['#8f8a70', '#2a3350', '#b9b4a0']);
  T.cExguardArm = sleeve(676, '#444c62', ['#a8925a', '#31598a', '#c2b27c'], { dirt: 0.3, dirtCol: '#2a2620' });
  T.cPoliceArm = sleeve(677, '#29303f', ['#b0924a', '#2b4f86', '#c8b46a']);
  T.cNavyLeg = trousers(679, '#262b3a');
  T.cNavyLegOld = trousers(680, '#2b3040', { dirt: 0.3, dirtCol: '#3a3024' });
  T.cPoliceLeg = trousers(681, '#1e2430');
  T.oBelt = plain(683, '#17161a', 0.7, 1.4);
  T.oCap = plain(684, '#2d3548', 0.84, 1.14);
  T.oCapDark = plain(685, '#1b2236', 0.84, 1.14);
  T.oBadge = (() => {
    const p = new Paint(16, 16, 686);
    p.fill('#2d3548').ellipse(8, 8, 5, 6, '#8b8d8c').ellipse(8, 8, 3, 4, '#b9bbb8').rect(7, 5, 2, 6, '#6c6e70').rect(5, 7, 6, 2, '#6c6e70');
    return p.quant(24).tex(false);
  })();
  T.oEmblem = (() => {
    const p = new Paint(16, 16, 687);
    p.fill('#1b2236').ellipse(8, 8, 6, 5, '#8a6c2a').rect(3, 5, 10, 4, '#c8a24a').ellipse(8, 8, 3, 4, '#d9ba62').rect(7, 6, 2, 5, '#7a5a20').rect(5, 12, 6, 2, '#b08c3c');
    return p.quant(24).tex(false);
  })();
  T.oPatch = (() => {
    const p = new Paint(16, 16, 688);
    p.fill('#2d3548').rect(1, 4, 14, 8, '#c6c4ba').rect(8, 4, 7, 4, '#a5352c').rect(1, 8, 7, 4, '#31548c').rect(3, 6, 9, 1, '#e6e2d6');
    return p.quant(24).tex(false);
  })();

  // ── 윤서진: 간호복 위에 후드 집업 ──
  T.cScrub = cloth(128, 691, '#b6cabf', (p) => {
    p.x.fillStyle = p.css('#d4ad8b');
    for (let y = 0; y < 17; y++) p.x.fillRect(23 + Math.floor(y * 0.55), y, 19 - 2 * Math.floor(y * 0.55), 1);
    p.line(22, 0, 32, 17, '#7f948a', 0.95, 2).line(42, 0, 33, 17, '#7f948a', 0.95, 2).line(21, 0, 31, 18, '#d9e6de', 0.5);
    p.line(26, 30, 30, 62, '#8ba096', 0.5).line(40, 26, 36, 60, '#8ba096', 0.45);
  });
  const hood = '#303037';
  T.cHoodie = (() => {
    const p = new Paint(128, 64, 693);
    p.fill(hood);
    weave(p, 693, 1.1);
    for (const x of [0, 125]) {
      p.rect(x, 0, 3, 64, '#1b1b20');
      for (let y = 0; y < 64; y += 2) p.rect(x ? 126 : 1, y, 1, 1, '#a3a3a0');
    }
    rib(p, 57, 7, 0.4);
    for (const [x, d] of [[5, 1], [123, -1]]) p.line(x, 34, x + d * 16, 34, '#16161a').line(x + d * 16, 34, x + d * 21, 46, '#16161a').line(x + d * 21, 46, x + d * 21, 56, '#16161a').line(x + d * 17, 35, x + d * 21, 45, '#5a5a62', 0.6);
    return p.quant(26).tex(false);
  })();
  T.cHoodArm = cloth(64, 694, hood, (p) => rib(p, 56, 8, 0.4));
  T.cHood = plain(695, hood, 0.74, 1.2);
  T.cJeans = trousers(696, '#44596f', { fade: true, crease: false });
  T.oSneaker = plain(697, '#cfcdc3', 0.84, 1.06);
  T.oSole = plain(698, '#8f8d84', 0.84, 1.06);
  T.cTote = cloth(64, 699, '#c0b08f', (p) => p.rect(0, 0, 64, 4, '#9f9073').rect(0, 62, 64, 2, '#7e7158'), { dirt: 0.25 });

  // ── 오태민: 남색 점퍼 ──
  const jk = '#2e3442';
  T.cJumper = cloth(128, 701, jk, (p) => {
    const lo = mul(jk, 0.5);
    const hi = mul(jk, 1.6);
    p.x.fillStyle = p.css('#a8a69c');
    for (let y = 0; y < 15; y++) p.x.fillRect(26 + Math.floor(y * 0.42), y, 13 - 2 * Math.floor(y * 0.42), 1);
    p.line(25, 0, 31, 15, lo, 1, 2).line(39, 0, 33, 15, lo, 1, 2);
    p.rect(31, 15, 3, 49, lo);
    for (let y = 15; y < 64; y += 2) p.rect(32, y, 1, 1, '#8b8f96');
    p.line(14, 52, 19, 41, lo, 1, 2).line(15, 53, 20, 42, hi, 0.5).line(50, 52, 45, 41, lo, 1, 2).line(49, 53, 44, 42, hi, 0.5);
    p.rect(70, 14, 52, 1, lo, 0.7).rect(95, 14, 1, 50, lo, 0.4);
  }, { fold: 1.3 });
  T.cJumperArm = cloth(64, 702, jk, (p) => rib(p, 57, 7, 0.4), { fold: 1.3 });
  T.cJumperHem = cloth(64, 703, mul(jk, 0.82), (p) => rib(p, 0, 64, 0.34));
  T.cSlacks = trousers(704, '#626468');
  T.cTee = plain(705, '#a8a69c', 0.86, 1.06);
  T.oShoe = plain(706, '#201d1c', 0.7, 1.7);

  // ── 101호 박순덕: 잔꽃 조끼와 몸빼 ──
  T.cGranny = cloth(128, 711, '#3d3230', (p) => {
    floral(p, ['#4a3a36', '#5b4038', '#3a3a2e', '#54483e', '#402e2c'], [['#a05a62', '#c99a94'], ['#8a4650', '#d0b09a'], ['#5f6b48', '#8d946a'], ['#b0808a', '#6b3038']], { cell: 2, n: 120 });
    p.rect(31, 14, 3, 50, '#2a201e');
    for (let y = 18; y < 62; y += 9) p.rect(32, y, 1, 2, '#c9b48a');
    p.x.fillStyle = p.css('#9d937c');
    for (let y = 0; y < 14; y++) p.x.fillRect(23 + Math.floor(y * 0.62), y, 19 - 2 * Math.floor(y * 0.62), 1);
    p.line(22, 0, 31, 14, '#2a201e', 1, 2).line(42, 0, 33, 14, '#2a201e', 1, 2);
    p.rect(0, 61, 128, 3, '#2a201e');
  }, { fold: 0.8 });
  T.cGrannyArm = cloth(64, 712, '#9b9078', (p) => {
    for (let i = 0; i < 34; i++) p.ellipse(p.r() * 64, p.r() * 60, 1.6 + p.r() * 2.4, 1.4 + p.r() * 1.6, ['#6d6552', '#8b6b62', '#77805f', '#b9ae93'][i % 4], 0.6);
    p.rect(0, 58, 64, 1, '#5a5242').rect(0, 59, 64, 5, '#857b66');
  }, { dirt: 0.25 });
  T.cMombbae = cloth(64, 713, '#36323a', (p) => {
    for (let i = 0; i < 40; i++) p.rect(p.r() * 64, p.r() * 64, 2, 2, ['#4b4450', '#2a272d', '#57494c'][i % 3]);
  }, { fold: 1.5 });
  T.oRubber = plain(714, '#5c5850', 0.8, 1.12);

  // ── 201호 차병호: 때 탄 무명옷 ──
  const cotton = '#c2bba6';
  T.cJeogori = cloth(128, 721, cotton, (p) => {
    // 오른쪽 자락이 위로 오는 깃
    p.x.fillStyle = p.css('#8a6f57');
    for (let y = 0; y < 13; y++) p.x.fillRect(27 + Math.floor(y * 0.4), y, 11 - 2 * Math.floor(y * 0.4), 1);
    p.line(40, 0, 25, 30, '#e2dcc8', 1, 5).line(39, 0, 24, 30, '#8b836e', 0.9, 1).line(45, 0, 30, 30, '#8b836e', 0.9, 1);
    p.line(24, 0, 33, 13, '#e2dcc8', 1, 4).line(23, 0, 32, 14, '#8b836e', 0.8, 1);
    p.line(27, 30, 25, 63, '#8b836e', 0.8, 1).line(28, 30, 26, 63, '#efe9d6', 0.5, 1);
    p.rect(95, 0, 1, 64, '#8b836e', 0.5);
  }, { dirt: 0.72, dirtCol: '#7d5a34', dirtN: 5, fold: 1.2 });
  T.cJeogoriArm = cloth(64, 722, cotton, (p) => p.rect(0, 60, 64, 1, '#8b836e', 0.7), { dirt: 0.6, dirtCol: '#7d5a34', dirtLow: 0.5, fold: 1.5 });
  T.cBaji = cloth(64, 723, '#b9b29d', null, { dirt: 0.8, dirtCol: '#6e5236', dirtLow: 0.6, fold: 1.7 });
  T.cGoreum = plain(724, '#d6cfba', 0.8, 1.06);
  T.oStraw = plain(725, '#96825f', 0.7, 1.2);

  // ── 401호의 것 ──
  T.cRag = cloth(128, 731, '#34322b', (p) => {
    p.x.fillStyle = p.css('#241a14');
    for (let y = 0; y < 22; y++) p.x.fillRect(24 + Math.floor(y * 0.36), y, 17 - 2 * Math.floor(y * 0.36), 1);
    p.line(23, 0, 31, 22, '#4c493e', 0.9, 2).line(41, 0, 33, 22, '#4c493e', 0.9, 2);
    p.rect(32, 24, 1, 40, '#1a1915');
  }, { dirt: 0.8, dirtCol: '#15130f', rag: [47, 16, 0.24], fold: 1.6 });
  T.cRagArm = cloth(64, 732, '#33312a', null, { dirt: 0.7, dirtCol: '#15130f', rag: [30, 30, 0.2], fold: 1.6 });
  T.cRagLeg = cloth(64, 733, '#262622', null, { dirt: 0.7, dirtCol: '#100f0c', rag: [44, 19, 0.26], fold: 1.6 });
  T.cVoid = plain(734, '#040404', 0.5, 1.2);
  // 얼굴 둘레에서 끓는 검은 도트
  T.dots = (() => {
    const p = new Paint(64, 64, 735);
    p.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < 620; i++) {
      const s = 1 + Math.floor(p.r() * 3);
      p.rect(p.r() * 64, p.r() * 64, s, s, p.r() < 0.9 ? '#030303' : '#2a241f');
    }
    return p.tex(true);
  })();

  // ── 택배 기사, 앵커 ──
  T.cVest = cloth(128, 741, '#262d3d', (p) => {
    const lo = '#11151e';
    const hi = '#465066';
    p.x.fillStyle = p.css('#7793a3');
    for (let y = 0; y < 20; y++) p.x.fillRect(23 + Math.floor(y * 0.42), y, 19 - 2 * Math.floor(y * 0.42), 1);
    p.line(22, 0, 31, 20, lo, 1, 2).line(42, 0, 33, 20, lo, 1, 2).rect(31, 20, 3, 44, lo);
    for (let y = 20; y < 64; y += 2) p.rect(32, y, 1, 1, '#7d838c');
    for (const x of [13, 41]) p.frame(x, 20, 11, 12, hi, lo).rect(x, 20, 11, 4, '#30384b').frame(x - 2, 38, 14, 18, hi, lo).rect(x - 2, 38, 14, 5, '#30384b');
    p.rect(43, 21, 7, 2, '#b9bcc2', 0.7);
  });
  T.cBlueArm = cloth(64, 742, '#7793a3', (p) => rib(p, 58, 6), { fold: 1.4 });
  T.cCargo = trousers(743, '#262c38', { cargo: true, crease: false, fold: 1.3 });
  T.oCarton = (() => {
    const p = new Paint(64, 64, 744);
    p.fill('#a3834f').grime(0.78, 1.08, 4, 744).frame(0, 0, 64, 64, '#c7a872', '#5e4626');
    p.rect(27, 0, 11, 16, '#c9b88e', 0.8).rect(27, 16, 11, 1, '#7a6236').line(4, 50, 26, 54, '#7a5c30', 0.5).rect(40, 40, 16, 12, '#d6cfba').rect(42, 43, 11, 1, '#4a4436').rect(42, 46, 8, 1, '#4a4436').rect(42, 49, 10, 1, '#4a4436');
    return p.quant(24).tex(false);
  })();
  T.cSuit = cloth(128, 746, '#222327', (p) => {
    const lo = '#0c0c0e';
    const hi = '#44464c';
    // 흰 셔츠와 검은 넥타이
    p.x.fillStyle = p.css('#d5d3ca');
    for (let y = 0; y < 34; y++) p.x.fillRect(21 + Math.floor(y * 0.33), y, 23 - 2 * Math.floor(y * 0.33), 1);
    p.rect(30, 0, 5, 5, '#141416').rect(31, 5, 3, 3, '#141416');
    for (let y = 7; y < 34; y++) p.rect(32 - Math.min(3, 1 + Math.floor(y / 9)), y, 1 + 2 * Math.min(3, 1 + Math.floor(y / 9)), 1, y % 7 ? '#17171a' : '#242428');
    // 깃
    for (const d of [-1, 1]) {
      p.line(32 + d * 12, 0, 32 + d * 1, 35, lo, 1, 2);
      p.line(32 + d * 18, 0, 32 + d * 19, 14, hi, 0.6).line(32 + d * 19, 14, 32 + d * 14, 16, lo, 1).line(32 + d * 18, 18, 32 + d * 2, 38, hi, 0.55);
    }
    p.rect(32, 36, 1, 28, lo).rect(33, 41, 2, 2, '#4a4c52').rect(33, 52, 2, 2, '#4a4c52');
    p.rect(12, 48, 12, 3, '#191a1d').rect(12, 51, 12, 1, lo).rect(41, 48, 12, 3, '#191a1d').rect(41, 51, 12, 1, lo).rect(42, 22, 9, 1, hi);
    p.rect(95, 0, 1, 64, lo, 0.7);
  }, { fold: 0.7 });
  T.cSuitArm = cloth(64, 747, '#222327', (p) => p.rect(0, 60, 64, 4, '#d5d3ca').rect(0, 59, 64, 1, '#0c0c0e'), { fold: 0.9 });
  T.cSuitLeg = trousers(748, '#1d1e21');
  T.oWhite = plain(749, '#d5d3ca', 0.9, 1.04);
  T.oNote = (() => {
    const p = new Paint(32, 32, 751);
    p.fill('#cfc8b2').grime(0.8, 1.05, 4, 751);
    for (let y = 8; y < 30; y += 4) p.rect(3, y, 18 + p.r() * 9, 1, '#4a4a55', 0.7);
    for (let x = 2; x < 32; x += 4) p.rect(x, 0, 2, 4, '#2a2a2c');
    return p.quant(24).tex(false);
  })();
  T.oLens = plain(752, '#c9c4a8', 0.8, 1.2);
  return T;
}
