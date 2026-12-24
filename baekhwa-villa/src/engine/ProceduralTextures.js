import * as THREE from 'three';

/**
 * 구축빌라 픽셀 텍스처 팩.
 * 모든 그림은 실행할 때 Canvas 2D로 그린다. 외부 이미지 파일은 없다.
 */

export function rng(seed) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.47);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const hex = (c) => {
  if (Array.isArray(c)) return c;
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** t % 1 과 똑같은 값. 나머지 연산은 느려서, 수십만 칸을 채우는 무늬에는 이렇게 셈한다 */
const part = (t) => t - Math.trunc(t);

function valueNoise(seed, n) {
  const r = rng(seed);
  const g = new Float32Array(n * n);
  for (let i = 0; i < g.length; i++) g[i] = r();
  return (u, v) => {
    const x = part(part(u) + 1) * n;
    const y = part(part(v) + 1) * n;
    const [p, q] = [Math.floor(x), Math.floor(y)];
    const x0 = p < n ? p : 0;
    const y0 = q < n ? q : 0;
    const x1 = x0 + 1 < n ? x0 + 1 : 0;
    const y1 = y0 + 1 < n ? y0 + 1 : 0;
    let fx = x - p;
    let fy = y - q;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const a = g[y0 * n + x0] * (1 - fx) + g[y0 * n + x1] * fx;
    const b = g[y1 * n + x0] * (1 - fx) + g[y1 * n + x1] * fx;
    return a * (1 - fy) + b * fy;
  };
}

/** 이어 붙여도 이음매가 없는 fbm. 0..1 */
export function fbm(seed, n = 4, oct = 4, gain = 0.55) {
  const layers = [];
  let amp = 1;
  let sum = 0;
  for (let i = 0; i < oct; i++) {
    layers.push([valueNoise(seed + i * 17, n * 2 ** i), amp]);
    sum += amp;
    amp *= gain;
  }
  return (u, v) => {
    let s = 0;
    for (const [f, a] of layers) s += f(u, v) * a;
    return s / sum;
  };
}

export class Paint {
  constructor(w, h, seed = 1) {
    this.w = w;
    this.h = h;
    this.seed = seed;
    this.r = rng(seed);
    this.c = document.createElement('canvas');
    this.c.width = w;
    this.c.height = h;
    this.x = this.c.getContext('2d', { willReadFrequently: true });
    this.x.imageSmoothingEnabled = false;
  }

  css(c, a = 1) {
    const [r, g, b] = hex(c);
    return `rgba(${r | 0},${g | 0},${b | 0},${a})`;
  }

  fill(c) {
    return this.rect(0, 0, this.w, this.h, c);
  }

  rect(x, y, w, h, c, a = 1) {
    this.x.fillStyle = this.css(c, a);
    this.x.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    return this;
  }

  frame(x, y, w, h, light, dark, a = 1) {
    this.rect(x, y, w, 1, light, a);
    this.rect(x, y, 1, h, light, a);
    this.rect(x, y + h - 1, w, 1, dark, a);
    this.rect(x + w - 1, y, 1, h, dark, a);
    return this;
  }

  line(x0, y0, x1, y1, c, a = 1, w = 1) {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    this.x.fillStyle = this.css(c, a);
    for (let i = 0; i <= n; i++) {
      this.x.fillRect(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), w, w);
    }
    return this;
  }

  ellipse(cx, cy, rx, ry, c, a = 1) {
    this.x.fillStyle = this.css(c, a);
    for (let y = -Math.ceil(ry); y <= ry; y++) {
      const k = 1 - (y * y) / (ry * ry);
      if (k <= 0) continue;
      const s = Math.sqrt(k) * rx;
      this.x.fillRect(Math.round(cx - s), Math.round(cy + y), Math.max(1, Math.round(s * 2)), 1);
    }
    return this;
  }

  /** 픽셀마다 [r,g,b,a] 를 바꾸는 통로 */
  map(fn) {
    const id = this.x.getImageData(0, 0, this.w, this.h);
    const d = id.data;
    for (let y = 0, i = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++, i += 4) {
        const o = fn(d[i], d[i + 1], d[i + 2], x, y, d[i + 3]);
        if (!o) continue;
        d[i] = clamp(o[0], 0, 255);
        d[i + 1] = clamp(o[1], 0, 255);
        d[i + 2] = clamp(o[2], 0, 255);
        if (o.length > 3) d[i + 3] = clamp(o[3], 0, 255);
      }
    }
    this.x.putImageData(id, 0, 0);
    return this;
  }

  grime(lo, hi, n = 4, seed = this.seed, oct = 4) {
    const f = fbm(seed * 31 + n, n, oct);
    return this.map((r, g, b, x, y) => {
      const k = lo + (hi - lo) * f(x / this.w, y / this.h);
      return [r * k, g * k, b * k];
    });
  }

  /** 색을 마스크(0..1) 만큼 덮는다 */
  mask(c, fn) {
    const [cr, cg, cb] = hex(c);
    return this.map((r, g, b, x, y) => {
      const a = clamp(fn(x / this.w, y / this.h, x, y));
      if (a <= 0) return null;
      return [r + (cr - r) * a, g + (cg - g) * a, b + (cb - b) * a];
    });
  }

  speck(n, cols, s0 = 1, s1 = 2, a = 1) {
    for (let i = 0; i < n; i++) {
      const s = s0 + Math.floor(this.r() * (s1 - s0 + 1));
      const c = cols[Math.floor(this.r() * cols.length)];
      this.rect(this.r() * this.w, this.r() * this.h, s, Math.max(1, s - Math.floor(this.r() * 2)), c, a);
    }
    return this;
  }

  drip(x, y, len, w, c, a = 0.4) {
    let px = x;
    for (let i = 0; i < len; i++) {
      const k = 1 - i / len;
      this.rect(px, y + i, Math.max(1, w * (0.5 + 0.5 * k)), 1, c, a * (0.35 + 0.65 * k));
      if (this.r() < 0.08) px += this.r() < 0.5 ? -1 : 1;
    }
    return this;
  }

  crack(x, y, len, ang, c = '#1d1a16', a = 0.7, fork = 1) {
    let px = x;
    let py = y;
    let an = ang;
    for (let i = 0; i < len; i++) {
      this.rect(px, py, 1, 1, c, a);
      if (this.r() < 0.4) this.rect(px + 1, py + 1, 1, 1, '#d8d0bc', a * 0.18);
      an += (this.r() - 0.5) * 0.9;
      an += (ang - an) * 0.12;
      px += Math.cos(an);
      py += Math.sin(an);
      if (fork > 0 && this.r() < 0.035) this.crack(px, py, len * 0.4, an + (this.r() < 0.5 ? 0.9 : -0.9), c, a * 0.8, fork - 1);
    }
    return this;
  }

  /** 페인트가 벗겨져 시멘트가 드러난 자국 */
  peel(cx, cy, rad, under = '#6b675c', seed = 5) {
    const f = fbm(this.seed * 13 + seed, 8, 3);
    const inside = (x, y) => {
      const dx = (x - cx) / rad;
      const dy = (y - cy) / (rad * 0.8);
      return f(x / this.w, y / this.h) * 1.35 - Math.sqrt(dx * dx + dy * dy) * 0.75 > 0.18;
    };
    const [ur, ug, ub] = hex(under);
    return this.map((r, g, b, x, y) => {
      if (Math.abs(x - cx) > rad * 1.6 || Math.abs(y - cy) > rad * 1.6) return null;
      const me = inside(x, y);
      if (me) {
        const edge = !inside(x - 1, y - 1);
        const k = (edge ? 0.45 : 0.85) + 0.25 * f(x / this.w + 0.3, y / this.h + 0.1);
        return [ur * k, ug * k, ub * k];
      }
      if (inside(x + 1, y + 1)) return [r * 1.2 + 14, g * 1.2 + 14, b * 1.2 + 12];
      return null;
    });
  }

  text(str, x, y, font, c, align = 'left', a = 1) {
    this.x.font = font;
    this.x.textAlign = align;
    this.x.textBaseline = 'top';
    this.x.fillStyle = this.css(c, a);
    this.x.fillText(str, Math.round(x), Math.round(y));
    return this;
  }

  /** 색 수를 줄이고 4x4 디더를 먹여 16비트 텍스처처럼 만든다 */
  quant(levels = 22, d = 0.9) {
    const s = 255 / levels;
    return this.map((r, g, b, x, y) => {
      const t = BAYER[(y % 4) * 4 + (x % 4)] * d;
      return [Math.floor(r / s + t + 0.5) * s, Math.floor(g / s + t + 0.5) * s, Math.floor(b / s + t + 0.5) * s];
    });
  }

  tex(repeat = true) {
    const t = new THREE.CanvasTexture(this.c);
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    t.userData = { paint: this };
    return t;
  }
}

const F7 = '8px Galmuri7';
const F9 = '10px Galmuri9';
const F11 = '12px Galmuri11';
const F11B = '12px Galmuri11Bold';
const F14 = '15px Galmuri14';

// ───────────────────────── 벽 ─────────────────────────

function twoToneWall(seed, up, lo, o = {}) {
  const p = new Paint(128, 128, seed);
  const split = o.split ?? 70;
  p.fill(up).rect(0, split, 128, 128 - split, lo);
  p.grime(0.66, 1.12, 3, seed + 1).grime(0.88, 1.08, 20, seed + 2, 2);
  for (let i = 0; i < 9; i++) p.drip(p.r() * 128, 0, 10 + p.r() * 52, 1 + p.r() * 3, '#4b3a20', 0.26);
  // 페인트 경계선과 흘러내린 자국
  p.rect(0, split - 1, 128, 1, '#ded4b8', 0.22).rect(0, split, 128, 1, '#14140f', 0.55);
  for (let i = 0; i < 5; i++) p.drip(p.r() * 128, split, 3 + p.r() * 9, 1, lo, 0.8);
  const m = fbm(seed + 40, 5, 4);
  p.mask('#12180f', (u, v) => smooth(0.5, 0.66, m(u, v)) * smooth(0.34, 0.02, v) * 0.85);
  p.mask('#0f1410', (u, v) => smooth(0.52, 0.7, m(u + 0.4, v)) * smooth(0.72, 1, v) * 0.8);
  p.mask('#0d0c0a', (u, v) => smooth(0.8, 1, v) * 0.5);
  p.peel(20 + p.r() * 24, 30 + p.r() * 14, 13, o.under, 3);
  p.peel(84 + p.r() * 20, 88 + p.r() * 18, 16, o.under, 9);
  p.peel(60 + p.r() * 10, 112, 10, o.under, 12);
  p.crack(100, 4, 52, 1.7).crack(34, 58, 40, 1.2);
  // 가구나 손이 스친 자국
  for (let i = 0; i < 8; i++) {
    const y = split + 6 + p.r() * 40;
    const x = p.r() * 110;
    p.line(x, y, x + 6 + p.r() * 18, y + (p.r() - 0.5) * 3, p.r() < 0.5 ? '#0c0c0a' : '#c9c1a8', 0.28);
  }
  p.rect(0, 121, 128, 7, '#25221d').rect(0, 121, 128, 1, '#5a5444', 0.7);
  return p.quant(24).tex();
}

function plasterWall(seed, base) {
  const p = new Paint(128, 128, seed);
  p.fill(base).grime(0.6, 1.12, 4, seed).grime(0.86, 1.1, 26, seed + 3, 2);
  for (let i = 0; i < 10; i++) p.drip(p.r() * 128, p.r() * 60, 18 + p.r() * 60, 1 + p.r() * 3, '#3d3222', 0.22);
  const m = fbm(seed + 9, 6, 4);
  p.mask('#141a13', (u, v) => smooth(0.56, 0.7, m(u, v)) * 0.6);
  p.peel(40, 44, 17, '#5d5a50', 4).peel(98, 90, 14, '#5d5a50', 8);
  p.crack(10, 20, 70, 0.7).crack(90, 6, 60, 1.9);
  // 난간 대신 벽을 짚고 다닌 손때
  p.mask('#1b1712', (u, v) => smooth(0.14, 0, Math.abs(v - 0.56)) * 0.34 * (0.5 + m(u * 2, v)));
  return p.quant(24).tex();
}

function basementWall(seed) {
  const p = new Paint(128, 128, seed);
  p.fill('#5c5a51').grime(0.5, 1.1, 3, seed).grime(0.82, 1.12, 24, seed + 2, 2);
  // 거푸집 자국과 폼타이 구멍
  for (let y = 0; y < 128; y += 32) p.rect(0, y, 128, 1, '#1e1d19', 0.6).rect(0, y + 1, 128, 1, '#8a867a', 0.2);
  for (let x = 0; x < 128; x += 64) p.rect(x, 0, 1, 128, '#1e1d19', 0.5);
  for (let y = 16; y < 128; y += 32) for (let x = 16; x < 128; x += 32) p.ellipse(x, y, 2, 2, '#1a1916', 0.8);
  for (let i = 0; i < 16; i++) p.drip(p.r() * 128, p.r() * 70, 20 + p.r() * 80, 1 + p.r() * 4, '#1a1c18', 0.35);
  // 백화 현상: 젖은 시멘트에 피는 흰 가루
  const m = fbm(seed + 21, 5, 4);
  p.mask('#c9c6b8', (u, v) => smooth(0.58, 0.72, m(u, v)) * smooth(0.25, 0.6, v) * 0.55);
  for (let i = 0; i < 7; i++) p.drip(p.r() * 128, 40 + p.r() * 40, 10 + p.r() * 34, 1, '#d6d2c2', 0.4);
  p.mask('#0b0f0c', (u, v) => smooth(0.7, 1, v) * (0.45 + 0.5 * m(u + 0.5, v)));
  p.crack(24, 0, 90, 1.4).crack(110, 30, 60, 1.8);
  return p.quant(22).tex();
}

function officeWall(seed) {
  const p = new Paint(128, 128, seed);
  p.fill('#8c7f5f');
  // 누렇게 뜬 90년대 벽지
  for (let x = 0; x < 128; x += 16) p.rect(x, 0, 1, 128, '#766a4d', 0.55).rect(x + 8, 0, 1, 128, '#a59873', 0.35);
  for (let y = 6; y < 128; y += 16) {
    for (let x = 4; x < 128; x += 16) {
      p.rect(x, y, 1, 3, '#6d5f42', 0.6).rect(x - 1, y + 1, 3, 1, '#6d5f42', 0.6);
    }
  }
  p.grime(0.6, 1.08, 3, seed);
  const m = fbm(seed + 5, 4, 4);
  p.mask('#3a2c16', (u, v) => smooth(0.5, 0.75, m(u, v)) * 0.5);
  p.mask('#12160f', (u, v) => smooth(0.55, 0.72, m(u + 0.3, v + 0.2)) * smooth(0.3, 0, v) * 0.7);
  p.rect(0, 118, 128, 10, '#3b2a1a').rect(0, 118, 128, 1, '#6a5134');
  return p.quant(24).tex();
}

// ───────────────────────── 바닥 · 천장 ─────────────────────────

function terrazzo(seed, dark = 1) {
  const p = new Paint(128, 128, seed);
  p.fill([112 * dark, 105 * dark, 92 * dark]);
  p.speck(950, ['#a39a82', '#4b4840', '#7e5a46', '#8f8a7a', '#35332e'], 1, 2, 0.75);
  p.rect(0, 0, 128, 1, '#2a2620', 0.8).rect(0, 64, 128, 1, '#2a2620', 0.8);
  p.rect(0, 0, 1, 128, '#8d7a46', 0.5).rect(64, 0, 1, 128, '#8d7a46', 0.5);
  p.grime(0.5, 1.05, 3, seed);
  const m = fbm(seed + 2, 5, 4);
  p.mask('#12100c', (u, v) => smooth(0.5, 0.72, m(u, v)) * 0.6);
  p.crack(20, 10, 60, 0.6).crack(100, 60, 50, 2.2);
  return p.quant(22).tex();
}

function basementFloor(seed) {
  const p = new Paint(128, 128, seed);
  p.fill('#45433d').grime(0.45, 1.1, 3, seed).grime(0.8, 1.15, 28, seed + 1, 2);
  const m = fbm(seed + 8, 4, 4);
  // 고인 물
  p.mask('#0b1012', (u, v) => smooth(0.5, 0.56, m(u, v)) * 0.85);
  p.map((r, g, b, x, y) => {
    const v0 = m(x / 128, y / 128);
    if (v0 > 0.502 && v0 < 0.515) return [48, 54, 54];
    return null;
  });
  p.speck(200, ['#22201c', '#6e6b60'], 1, 1, 0.5);
  p.crack(8, 70, 90, 0.2);
  return p.quant(20).tex();
}

function checkerPlate(seed) {
  const p = new Paint(64, 64, seed);
  p.fill('#4a4844');
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      const odd = ((x + y) / 8) % 2;
      if (odd) p.line(x + 1, y + 5, x + 5, y + 1, '#8b877c', 0.9);
      else p.line(x + 1, y + 1, x + 5, y + 5, '#8b877c', 0.9);
    }
  }
  p.grime(0.5, 1.1, 3, seed);
  const m = fbm(seed + 3, 4, 4);
  p.mask('#5b2f17', (u, v) => smooth(0.5, 0.68, m(u, v)) * 0.75);
  p.rect(0, 0, 64, 3, '#8d8878').rect(0, 3, 64, 1, '#17150f');
  return p.quant(20).tex();
}

function ceiling(seed, base = '#847f6d') {
  const p = new Paint(128, 128, seed);
  p.fill(base).grime(0.68, 1.06, 3, seed);
  const m = fbm(seed + 1, 4, 4);
  // 누수 얼룩의 갈색 테두리
  p.map((r, g, b, x, y) => {
    const v = m(x / 128, y / 128);
    if (v > 0.56 && v < 0.6) return [r * 0.62, g * 0.5, b * 0.34];
    if (v >= 0.6) return [r * 0.82, g * 0.74, b * 0.58];
    return null;
  });
  p.mask('#10150f', (u, v) => smooth(0.6, 0.74, m(u + 0.5, v + 0.2)) * 0.8);
  p.crack(4, 64, 110, 0.05).crack(70, 0, 60, 1.4);
  return p.quant(22).tex();
}

function linoleum(seed) {
  const p = new Paint(128, 128, seed);
  p.fill('#7a5d33');
  for (let y = 0; y < 128; y += 32) {
    for (let x = 0; x < 128; x += 32) {
      const k = 0.85 + p.r() * 0.25;
      p.rect(x, y, 32, 32, [122 * k, 93 * k, 50 * k]);
      p.frame(x, y, 32, 32, '#9c7b48', '#3a2814', 0.5);
    }
  }
  p.grime(0.55, 1.1, 4, seed);
  p.mask('#1c130a', (u, v) => smooth(0.45, 0.1, Math.hypot(u - 0.5, v - 0.6)) * 0.35);
  return p.quant(22).tex();
}

// ───────────────────────── 문 ─────────────────────────

function steelDoor(seed, base, o = {}) {
  const p = new Paint(64, 128, seed);
  const [r, g, b] = hex(base);
  const lt = [r * 1.5 + 18, g * 1.5 + 18, b * 1.5 + 18];
  const dk = [r * 0.4, g * 0.4, b * 0.4];
  p.fill(base);
  // 눌러 찍은 철판 무늬
  for (const [y, h] of [[8, 40], [54, 62]]) {
    p.frame(8, y, 48, h, dk, lt, 0.9).frame(9, y + 1, 46, h - 2, dk, lt, 0.5);
    p.frame(13, y + 5, 38, h - 10, lt, dk, 0.75);
  }
  p.grime(0.62, 1.1, 3, seed);
  // 문구멍, 우유 투입구, 손잡이판
  p.rect(30, 30, 4, 4, '#0a0a0a').rect(31, 31, 1, 1, '#b8b090');
  if (o.slot !== false) p.rect(21, 108, 22, 9, '#6b6558').frame(21, 108, 22, 9, '#a9a28d', '#1b1914').rect(24, 112, 16, 1, '#0b0a08');
  const hx = o.handleLeft ? 4 : 53;
  p.rect(hx, 62, 7, 16, '#8a816a').frame(hx, 62, 7, 16, '#c9bf9f', '#2c281f').rect(hx + 2, 65, 3, 3, '#1a1712').rect(hx + 3, 73, 1, 3, '#0b0a08');
  const m = fbm(seed + 6, 5, 4);
  p.mask(o.rust ?? '#4a2413', (u, v) => smooth(0.58, 0.7, m(u, v)) * (0.25 + 0.75 * smooth(0.55, 1, v)) * 0.9);
  p.mask('#080706', (u, v) => smooth(0.86, 1, v) * 0.6);
  if (o.stickers) {
    const ads = [['열쇠', '#b5a72c', '#7a1610'], ['24시', '#a83a2a', '#e5dcb8'], ['출장', '#c9c2a8', '#8a1a10'], ['수리', '#3f7a4a', '#e5dcb8']];
    for (let i = 0; i < o.stickers; i++) {
      const [t, bg, fg] = ads[i % ads.length];
      const x = 6 + p.r() * 26;
      const y = 48 + p.r() * 44;
      p.rect(x, y, 19, 10, bg, 0.92).text(t, x + 2, y + 1, F7, fg);
      if (p.r() < 0.5) p.rect(x + 12, y, 7, 5, base, 0.95);
    }
  }
  if (o.paint) o.paint(p);
  return p.quant(22).tex(false);
}

const nailBoard = (p, x0, y0, x1, y1, w = 9) => {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    const y = y0 + ((y1 - y0) * i) / n;
    const k = 0.7 + 0.3 * Math.sin(i * 0.7) * p.r();
    p.rect(x, y, 1, w, [104 * k, 82 * k, 52 * k]);
    p.rect(x, y, 1, 1, '#a98a5c', 0.8).rect(x, y + w - 1, 1, 1, '#1b130a', 0.9).rect(x, y + w, 1, 2, '#050403', 0.5);
    if (i % 3 === 0) p.rect(x, y + 3 + (i % 4), 1, 1, '#3f2f1a', 0.7);
  }
  for (const [nx, ny] of [[x0 + 3, y0 + 3], [x1 - 4, y1 + 3]]) p.rect(nx, ny, 2, 2, '#1c1a18').rect(nx, ny, 1, 1, '#9a958a');
};

// ───────────────────────── 얼굴 ─────────────────────────

function robe(seed, dirty = 0.6, o = {}) {
  const p = new Paint(64, 64, seed);
  const f = fbm(seed, 4, 3);
  p.fill(o.base ?? '#b6b1a1');
  p.map((r, g, b, x, y) => {
    const u = x / 64;
    const k = 0.86 + 0.16 * Math.sin(u * Math.PI * 2 * 5 + f(u, y / 64) * 4) + 0.1 * (f(u, y / 64) - 0.5);
    return [r * k, g * k, b * k];
  });
  p.mask('#2b2318', (u, v) => smooth(0.68 - f(u, 0.3) * 0.18, 1.0, v) * dirty);
  if (o.collar) {
    p.line(24, 0, 36, 24, '#6f6a5a', 0.9, 2).line(40, 0, 28, 24, '#6f6a5a', 0.9, 2);
    p.line(36, 24, 40, 44, '#8d8877', 0.9, 2);
  }
  return p.quant(22).tex();
}

// ───────────────────────── 전체 묶음 ─────────────────────────

export function buildTextures() {
  const T = {};
  const once = (w, h, seed, fn, repeat = false) => {
    const p = new Paint(w, h, seed);
    fn(p);
    return p.quant(24).tex(repeat);
  };

  T.wallLobby = twoToneWall(11, '#9b937b', '#3f4a4d', { under: '#6b675c' });
  T.wallCorridor = twoToneWall(23, '#98917a', '#41533f', { under: '#646055' });
  T.wallStair = plasterWall(31, '#8a8674');
  T.wallBasement = basementWall(37);
  T.wallOffice = officeWall(41);
  T.floorLobby = terrazzo(51, 0.92);
  T.floorCorridor = terrazzo(53, 0.78);
  T.floorOffice = linoleum(55);
  T.floorBasement = basementFloor(57);
  T.stepIron = checkerPlate(59);
  T.ceil = ceiling(61);
  T.ceilBasement = ceiling(63, '#4b4a43');

  T.stepStone = once(64, 32, 65, (p) => {
    p.fill('#7a7364').speck(260, ['#a39a82', '#4b4840', '#7e5a46'], 1, 2, 0.7);
    p.rect(0, 0, 64, 4, '#9a854a').rect(0, 1, 64, 1, '#cdb670', 0.6).rect(0, 4, 64, 1, '#1b1812');
    p.grime(0.55, 1.05, 3, 65).mask('#0f0d0a', (u, v) => smooth(0.6, 1, v) * 0.5);
  }, true);

  // 문
  T.door101 = steelDoor(71, '#4a3022', { stickers: 2 });
  T.door102 = steelDoor(72, '#43342a', { stickers: 4, paint: (p) => p.rect(14, 40, 36, 18, '#b5ad92', 0.95).text('누수', 21, 42, F9, '#7a1610').text('공실', 21, 50, F7, '#3a342a') });
  T.door201 = steelDoor(73, '#a29c8a', {
    rust: '#6b5636',
    handleLeft: true,
    slot: true,
    paint: (p) => {
      // 문틀 위에서 늘어뜨린 흰 천과 문지방의 소금 자국
      for (let x = 0; x < 64; x++) p.rect(x, 0, 1, 5 + Math.round(Math.sin(x * 0.7) * 1.5 + 2), x % 7 === 0 ? '#8d8877' : '#cfcab9', 0.95);
      p.mask('#d8d4c6', (u, v) => smooth(0.95, 0.99, v) * 0.9);
      p.ellipse(32, 32, 4, 4, '#3a0f0a', 0.45).rect(30, 30, 4, 4, '#050505');
    },
  });
  T.door202 = steelDoor(74, '#2f3d3a', {
    stickers: 3,
    handleLeft: true,
    paint: (p) => {
      // 손잡이 쪽 틈으로 번져 나온 긁힌 자국
      for (let i = 0; i < 6; i++) p.line(8 + i * 2, 84 + p.r() * 6, 11 + i * 2, 100 + p.r() * 6, '#9da69a', 0.5);
      // 디지털 도어락
      p.rect(3, 52, 12, 24, '#23262a').frame(3, 52, 12, 24, '#6d747c', '#0a0b0d');
      for (let i = 0; i < 12; i++) p.rect(5 + (i % 3) * 3, 55 + Math.floor(i / 3) * 3, 2, 2, i === 10 ? '#d8ecff' : '#8fb2cc');
      p.rect(5, 69, 8, 4, '#3b4148').rect(11, 53, 2, 1, '#58e07a');
    },
  });
  // 벽돌로 막은 자리에 나타나는 문. 안쪽에서 긁은 자국이 밖으로 비친다
  T.door401 = steelDoor(75, '#3a332b', {
    rust: '#54270f',
    slot: false,
    paint: (p) => {
      p.mask('#0a0806', () => 0.3);
      for (let i = 0; i < 11; i++) {
        const x = 8 + p.r() * 44;
        const y = 44 + p.r() * 44;
        for (let k = 0; k < 4; k++) p.line(x + k * 3, y, x + k * 3 - 3 + p.r() * 4, y + 14 + p.r() * 14, k % 2 ? '#7a6a58' : '#15100b', 0.55);
      }
      p.rect(22, 10, 20, 20, '#cfc7ab', 0.95).text('封', 32, 14, F11, '#8a1a10', 'center').frame(22, 10, 20, 20, '#e5dec2', '#6d6650');
      p.line(24, 30, 40, 24, '#0a0806', 0.9, 2);
    },
  });
  T.doorOffice = steelDoor(76, '#5a5648', { slot: false, paint: (p) => p.rect(14, 16, 36, 13, '#c9c1a4').frame(14, 16, 36, 13, '#e5dec2', '#5e5745').text('관리실', 18, 18, F9, '#26221a') });
  // 3층으로 올라가는 철문. 사슬을 두 번 감았다
  T.door3 = once(96, 128, 77, (p) => {
    p.fill('#4d5a52').grime(0.5, 1.12, 4, 77);
    const m = fbm(78, 5, 4);
    p.mask('#5a2c14', (u, v) => smooth(0.5, 0.68, m(u, v)) * 0.8 + smooth(0.86, 1, v) * 0.5);
    for (const x of [0, 48]) {
      p.frame(x, 0, 48, 128, '#8b998d', '#161c18').frame(x + 6, 8, 36, 46, '#2c352f', '#75837a').frame(x + 6, 70, 36, 50, '#2c352f', '#75837a');
    }
    p.rect(47, 0, 2, 128, '#080a09');
    for (const x of [38, 53]) p.rect(x, 58, 5, 10, '#8d8878').frame(x, 58, 5, 10, '#c4bda6', '#1c1a14');
    for (let i = 0; i < 9; i++) p.rect(30 + i * 4, 62 + Math.round(Math.sin((i / 8) * 3.14) * 4), 3, 2, i % 2 ? '#a8aaa4' : '#5d605c');
    p.rect(44, 67, 8, 9, '#a8873a').frame(44, 67, 8, 9, '#d9ba6a', '#2f2408').rect(47, 71, 2, 3, '#120d04');
    p.rect(14, 18, 68, 30, '#c9c1a6').frame(14, 18, 68, 30, '#e8e1c8', '#4d4636');
    p.text('3층 폐쇄', 48, 20, F11B, '#8c1810', 'center').text('관리자 외 출입금지', 48, 35, F7, '#2b261c', 'center');
    p.drip(24, 48, 24, 2, '#5a2c14', 0.6).drip(70, 48, 32, 2, '#5a2c14', 0.6);
  });
  T.doorIron = once(64, 128, 79, (p) => {
    p.fill('#4c4139').grime(0.5, 1.15, 4, 79);
    const m = fbm(80, 5, 4);
    p.mask('#6b3015', (u, v) => smooth(0.42, 0.62, m(u, v)) * 0.85);
    p.mask('#1a0f08', (u, v) => smooth(0.56, 0.74, m(u + 0.4, v)) * 0.8);
    for (const y of [6, 62, 116]) {
      p.rect(0, y, 64, 7, '#5d5046').frame(0, y, 64, 7, '#94836f', '#120d09');
      for (let x = 4; x < 64; x += 11) p.rect(x, y + 2, 3, 3, '#a3927b').rect(x + 2, y + 4, 1, 1, '#1a130d');
    }
    p.rect(8, 24, 48, 27, '#c9c1a6').frame(8, 24, 48, 27, '#e8e1c8', '#4d4636');
    p.text('관리자 외', 32, 26, F9, '#8c1810', 'center').text('출입금지', 32, 38, F9, '#8c1810', 'center');
    p.mask('#4a2413', (u, v, x, y) => (y > 24 && y < 51 && x > 8 && x < 56 ? smooth(0.6, 0.72, m(u * 1.5, v * 1.5)) * 0.8 : 0));
    p.rect(46, 74, 14, 22, '#77705f').frame(46, 74, 14, 22, '#b0a78f', '#17130d').rect(51, 82, 4, 7, '#0a0806');
  });
  T.gate = once(64, 128, 81, (p) => {
    p.x.clearRect(0, 0, 64, 128);
    const fr = (x, y, w, h) => p.rect(x, y, w, h, '#3b3f3e').frame(x, y, w, h, '#7e857f', '#101211');
    p.rect(5, 5, 54, 118, '#7d9088', 0.32);
    fr(0, 0, 64, 6);
    fr(0, 122, 64, 6);
    fr(0, 0, 6, 128);
    fr(58, 0, 6, 128);
    fr(5, 78, 54, 6);
    p.line(12, 70, 40, 12, '#dfe8e0', 0.75).line(16, 72, 46, 14, '#dfe8e0', 0.6);
    p.rect(12, 92, 28, 12, '#c9c1a4', 0.95).text('미시오', 13, 94, F7, '#a02a1c');
  });

  // 로비 소품
  T.mailbox = once(128, 64, 91, (p) => {
    p.fill('#6d7470');
    const labels = ['101', '102', '201', '202', '301', '302', '401', '관리'];
    labels.forEach((t, i) => {
      const x = (i % 4) * 32;
      const y = Math.floor(i / 4) * 32;
      p.rect(x + 1, y + 1, 30, 30, '#7d857f').frame(x + 1, y + 1, 30, 30, '#b3bab0', '#262a27');
      p.rect(x + 5, y + 7, 22, 4, '#0d0f0e').rect(x + 5, y + 11, 22, 1, '#aab1a6', 0.7);
      p.rect(x + 8, y + 15, 17, 10, t === '401' ? '#d6cfb4' : '#a9a386').text(t, x + 16, y + 16, F7, '#201c14', 'center');
      p.rect(x + 25, y + 26, 3, 3, '#1c1a16');
    });
    // 301호 칸에서 넘쳐 나온 고지서
    p.rect(4, 36, 21, 9, '#c9c2aa').rect(6, 38, 22, 7, '#d8d1ba').rect(6, 38, 22, 1, '#7a2018').rect(8, 41, 12, 1, '#5e584a').rect(3, 44, 18, 5, '#bdb59a');
    p.grime(0.55, 1.08, 4, 92);
    const m = fbm(93, 5, 4);
    p.mask('#5a2f17', (u, v) => smooth(0.58, 0.72, m(u, v)) * 0.75);
  });
  T.metal = once(64, 64, 94, (p) => {
    p.fill('#6d7470').grime(0.5, 1.1, 3, 94);
    const m = fbm(95, 4, 4);
    p.mask('#5a2f17', (u, v) => smooth(0.5, 0.7, m(u, v)) * 0.75);
  }, true);
  T.metalDark = once(64, 64, 96, (p) => p.fill('#33342f').grime(0.5, 1.15, 4, 96), true);
  T.rust = once(64, 64, 97, (p) => {
    p.fill('#5b3a26').grime(0.45, 1.15, 4, 97);
    const m = fbm(98, 5, 4);
    p.mask('#8a4a1f', (u, v) => smooth(0.5, 0.66, m(u, v)) * 0.8).mask('#17100b', (u, v) => smooth(0.55, 0.74, m(u + 0.5, v)) * 0.8);
  }, true);

  T.board = once(128, 96, 101, (p) => {
    p.fill('#33483a').grime(0.7, 1.05, 5, 101).frame(0, 0, 128, 96, '#8a7a55', '#2b2416').frame(1, 1, 126, 94, '#6a5b3c', '#1b160d');
    p.rect(7, 7, 46, 40, '#cfc7ab');
    p.text('공 고', 30, 9, F9, '#1c1812', 'center').text('재개발조합', 30, 21, F7, '#2a251b', 'center').text('해산 안내', 30, 30, F7, '#2a251b', 'center');
    for (let y = 40; y < 45; y += 2) p.rect(11, y, 36, 1, '#8d8570');
    // 사람을 찾습니다
    p.rect(60, 5, 38, 58, '#d3ccb4').text('사람을', 79, 7, F7, '#8a1a10', 'center').text('찾습니다', 79, 15, F7, '#8a1a10', 'center');
    p.rect(68, 25, 22, 22, '#4b463b').ellipse(79, 34, 6, 7, '#a08e74').rect(72, 41, 14, 6, '#6e6452').rect(73, 26, 12, 4, '#1b1612');
    p.mask('#d3ccb4', (u, v, x, y) => (x > 74 && x < 85 && y > 31 && y < 37 ? 0.72 : 0));
    p.text('이정애 (62)', 79, 50, F7, '#241f17', 'center');
    p.rect(103, 9, 19, 26, '#b9a65a').text('금', 112, 11, F9, '#1c1812', 'center').text('연', 112, 22, F9, '#1c1812', 'center');
    p.rect(8, 54, 44, 32, '#bfc4bd').text('관리비 체납', 30, 57, F7, '#2a1f18', 'center').text('301 302 102', 30, 67, F7, '#8a1a10', 'center').text('퇴거 처리함', 30, 76, F7, '#2a1f18', 'center');
    p.rect(62, 69, 30, 18, '#c9b98a').text('소독', 77, 73, F7, '#2a251b', 'center');
    for (const [x, y] of [[30, 6], [79, 4], [112, 8], [30, 53], [77, 68]]) p.rect(x, y, 2, 2, '#b02a1c').rect(x, y, 1, 1, '#f0b0a0');
    p.mask('#2a2010', (u, v) => 0.18 + 0.25 * v);
  });

  T.villaPlate = once(128, 48, 105, (p) => {
    p.fill('#6d5c3a').grime(0.6, 1.15, 4, 105).frame(0, 0, 128, 48, '#b7a066', '#2a210f').frame(3, 3, 122, 42, '#3a2e18', '#a08a55');
    p.text('百花빌라', 64, 8, F14, '#2a1f0d', 'center').text('百花빌라', 63, 7, F14, '#d8c890', 'center');
    p.text('1991. 5. 준공', 64, 29, F9, '#cbb981', 'center');
  });
  T.brick = once(64, 64, 107, (p) => {
    p.fill('#2f2621');
    for (let y = 0; y < 8; y++) {
      for (let x = -1; x < 4; x++) {
        const k = 0.7 + p.r() * 0.5;
        p.rect(x * 16 + (y % 2) * 8 + 1, y * 8 + 1, 15, 7, [112 * k, 58 * k, 44 * k]);
      }
    }
    p.grime(0.55, 1.12, 4, 107);
    const m = fbm(108, 4, 3);
    p.mask('#1a1613', (u, v) => smooth(0.55, 0.8, m(u, v)) * 0.5);
  }, true);
  T.blockWall = once(128, 64, 109, (p) => {
    p.fill('#5d5b53').grime(0.55, 1.1, 4, 109);
    for (let y = 0; y < 64; y += 16) {
      p.rect(0, y, 128, 1, '#23221e', 0.8);
      for (let x = (y / 16) % 2 ? 16 : 0; x < 128; x += 32) p.rect(x, y, 1, 16, '#23221e', 0.8);
    }
    // 스프레이로 갈겨 쓴 철거 표시
    const spray = (x0, y0, x1, y1) => {
      const n = Math.hypot(x1 - x0, y1 - y0) * 1.4;
      for (let i = 0; i < n; i++) {
        const x = x0 + ((x1 - x0) * i) / n;
        const y = y0 + ((y1 - y0) * i) / n;
        p.rect(x + p.r() * 3 - 1, y + p.r() * 3 - 1, 3, 3, '#a3241a', 0.75);
      }
    };
    p.x.save();
    p.x.font = '36px Galmuri9';
    p.x.fillStyle = 'rgba(163,36,26,0.85)';
    p.x.textBaseline = 'top';
    p.x.fillText('철거', 30, 14);
    p.x.restore();
    spray(20, 8, 112, 12);
    spray(112, 12, 108, 56);
    spray(108, 56, 18, 52);
    spray(18, 52, 20, 8);
    for (let i = 0; i < 9; i++) p.drip(24 + p.r() * 84, 40 + p.r() * 14, 6 + p.r() * 12, 1, '#a3241a', 0.8);
  }, true);
  T.asphalt = once(64, 64, 111, (p) => p.fill('#2b2c2c').speck(340, ['#454644', '#191a1a', '#3a3b39'], 1, 2, 0.8).grime(0.55, 1.15, 3, 111), true);

  // 경비실
  T.desk = once(128, 64, 121, (p) => {
    p.fill('#5b4128');
    for (let y = 0; y < 64; y++) {
      const k = 0.85 + 0.25 * Math.sin(y * 0.9 + Math.sin(y * 0.23) * 3);
      p.rect(0, y, 128, 1, [96 * k, 68 * k, 41 * k], 0.7);
    }
    p.grime(0.6, 1.12, 4, 121);
    p.ellipse(84, 40, 7, 6, '#22160c', 0.5).ellipse(84, 40, 5, 4, '#5f4429', 0.6);
    p.ellipse(30, 18, 6, 5, '#22160c', 0.4).ellipse(30, 18, 4, 3, '#5f4429', 0.5);
    for (let i = 0; i < 10; i++) p.line(p.r() * 120, p.r() * 60, p.r() * 120, p.r() * 60, '#2e1f12', 0.22);
  });
  T.deskFront = once(64, 64, 122, (p) => p.fill('#4a3420').grime(0.55, 1.1, 4, 122).frame(2, 2, 60, 60, '#6d4f32', '#1b1209'));
  T.rulebook = once(64, 64, 123, (p) => {
    p.fill('#5e1f1a').grime(0.75, 1.12, 4, 123).frame(0, 0, 64, 64, '#94453a', '#240a08').rect(4, 0, 3, 64, '#3a100d');
    p.rect(13, 10, 42, 27, '#cfc7ab').frame(13, 10, 42, 27, '#e5dec2', '#7d765f');
    p.text('백화빌라', 34, 12, F7, '#241f17', 'center').text('관리수칙집', 34, 23, F7, '#8a1a10', 'center');
    p.rect(20, 48, 30, 1, '#c9a24a').rect(20, 51, 30, 1, '#c9a24a');
  });
  T.register = once(64, 64, 124, (p) => {
    p.fill('#24384a').grime(0.75, 1.12, 4, 124).frame(0, 0, 64, 64, '#4f6d85', '#0d161f').rect(4, 0, 3, 64, '#13202c');
    p.rect(13, 12, 42, 22, '#cfc7ab').frame(13, 12, 42, 22, '#e5dec2', '#7d765f').text('입주자명부', 34, 14, F7, '#2a1610', 'center').text('택배대장', 34, 23, F7, '#2a1610', 'center');
  });
  T.logbook = once(64, 64, 268, (p) => {
    p.fill('#1f211f').grime(0.7, 1.2, 4, 268).frame(0, 0, 64, 64, '#4c504b', '#050605').rect(4, 0, 4, 64, '#0f100f');
    for (const y of [10, 50]) p.rect(1, y, 9, 4, '#9a9c98').rect(2, y + 1, 7, 1, '#e0e2dc');
    p.rect(14, 9, 42, 26, '#d3ccb4').frame(14, 9, 42, 26, '#efe8d0', '#7d765f').text('민원 및', 35, 11, F7, '#2a1610', 'center').text('업무처리일지', 35, 22, F7, '#8a1a10', 'center');
    p.rect(44, 42, 13, 13, '#a02a1c', 0.12).frame(44, 42, 13, 13, '#a02a1c', '#a02a1c', 0.7);
  });
  T.paperEdge = once(16, 16, 125, (p) => {
    for (let y = 0; y < 16; y++) p.rect(0, y, 16, 1, y % 2 ? '#a8a088' : '#d3ccb4');
  }, true);
  T.phoneTop = once(64, 64, 126, (p) => {
    p.fill('#a39a80').grime(0.75, 1.08, 4, 126).frame(0, 0, 64, 64, '#cfc7ab', '#4d4735');
    const keys = '123456789*0#';
    for (let i = 0; i < 12; i++) {
      const x = 24 + (i % 3) * 12;
      const y = 22 + Math.floor(i / 3) * 10;
      p.rect(x, y, 10, 8, '#3a362b').rect(x, y, 10, 1, '#6d6753').text(keys[i], x + 3, y, F7, '#d8d0b4');
    }
    p.rect(24, 8, 34, 9, '#c9c1a4').text('외선 불통', 41, 9, F7, '#8a1a10', 'center');
    p.rect(8, 12, 6, 6, '#7a1610').rect(9, 13, 2, 2, '#d85a40');
  });
  T.phoneBody = once(32, 32, 127, (p) => p.fill('#8d846b').grime(0.7, 1.1, 3, 127), true);
  T.faxTop = once(64, 64, 128, (p) => {
    p.fill('#8f8d7e').grime(0.75, 1.08, 4, 128).frame(0, 0, 64, 64, '#c4c2b0', '#3c3a31');
    p.rect(6, 6, 52, 6, '#15140f').rect(6, 40, 26, 9, '#3f5a3a').text('수신대기', 19, 41, F7, '#a9d08a', 'center');
    for (let i = 0; i < 8; i++) p.rect(37 + (i % 4) * 6, 40 + Math.floor(i / 4) * 7, 5, 5, '#5a584c');
    p.rect(8, 54, 10, 5, '#3f6a3a').rect(20, 54, 10, 5, '#8a2a1c');
  });
  T.faxBody = once(32, 32, 129, (p) => p.fill('#7c7a6b').grime(0.7, 1.1, 3, 129), true);
  T.monitorBody = once(32, 32, 130, (p) => p.fill('#7d7a68').grime(0.65, 1.1, 3, 130), true);
  T.monitorFront = once(64, 48, 131, (p) => {
    p.fill('#8b8874').grime(0.75, 1.08, 4, 131).frame(0, 0, 64, 48, '#bdb9a2', '#36342a');
    p.rect(5, 4, 54, 36, '#0a0c0a').frame(5, 4, 54, 36, '#36342a', '#a5a28d');
    p.rect(50, 42, 3, 3, '#3fae4a').rect(40, 42, 6, 3, '#4d4a3d').rect(31, 42, 6, 3, '#4d4a3d');
  });
  T.calendar = once(64, 96, 132, (p) => {
    p.fill('#cfc8b0').rect(0, 0, 64, 34, '#4a5f52').text('백화상회', 32, 4, F9, '#d8d0b4', 'center').text('쌀 연탄 배달', 32, 18, F7, '#b9c4a8', 'center');
    p.text('11', 6, 35, F14, '#8a1a10').text('월', 26, 39, F9, '#2a251b');
    // 2026년 11월 1일은 일요일
    for (let d = 1; d <= 30; d++) {
      const x = 5 + ((d - 1) % 7) * 8;
      const y = 56 + Math.floor((d - 1) / 7) * 8;
      p.rect(x, y, 5, 4, (d - 1) % 7 === 0 ? '#a8402f' : '#5e584a', 0.85);
      if (d < 10) p.line(x - 1, y - 1, x + 5, y + 5, '#8a1a10', 0.9);
      if (d >= 12 && d <= 16) p.frame(x - 2, y - 2, 9, 8, '#c02a1c', '#c02a1c');
    }
    p.grime(0.75, 1.03, 4, 132);
  });
  T.bed = once(64, 64, 133, (p) => {
    p.fill('#4b4a3a').grime(0.6, 1.1, 4, 133);
    for (let i = 0; i < 6; i++) p.rect(0, i * 11, 64, 2, '#7a2f24', 0.5).rect(i * 11, 0, 2, 64, '#2f3a24', 0.5);
  }, true);
  T.fridge = once(32, 64, 134, (p) => p.fill('#a39f8e').grime(0.7, 1.05, 4, 134).rect(0, 20, 32, 2, '#2f2d26').rect(3, 8, 3, 9, '#5e5b4e').rect(3, 26, 3, 14, '#5e5b4e').rect(14, 28, 13, 9, '#b5a72c').text('중화', 15, 28, F7, '#7a1610'));
  T.cabinet = once(64, 64, 135, (p) => {
    p.fill('#5a6460').grime(0.6, 1.1, 4, 135).frame(1, 1, 31, 62, '#8d9891', '#222825').frame(32, 1, 31, 62, '#8d9891', '#222825');
    p.rect(26, 28, 3, 9, '#1c1f1d').rect(35, 28, 3, 9, '#1c1f1d');
  });
  T.uniform = once(64, 64, 136, (p) => {
    p.fill('#2f3b46').grime(0.65, 1.1, 4, 136).line(32, 0, 32, 64, '#151c22', 1, 2);
    p.frame(8, 20, 16, 14, '#46545f', '#161d23').frame(40, 20, 16, 14, '#46545f', '#161d23');
    for (let y = 8; y < 60; y += 12) p.rect(33, y, 2, 2, '#b0a88c');
    // 이름표가 뜯긴 자리
    p.rect(42, 13, 13, 5, '#1b232a').rect(42, 13, 1, 1, '#d8d0b4').rect(54, 17, 1, 1, '#d8d0b4').line(42, 18, 55, 18, '#6b7680', 0.6);
  });
  T.boxCard = once(64, 64, 137, (p) => {
    p.fill('#7d603c').grime(0.7, 1.08, 4, 137).rect(28, 0, 8, 64, '#a08a5a', 0.7).rect(6, 38, 20, 14, '#cfc7ab').rect(8, 41, 12, 1, '#3a342a').rect(8, 44, 15, 1, '#3a342a').rect(8, 47, 9, 1, '#3a342a');
  });

  // 지하
  T.pipe = once(32, 64, 141, (p) => {
    p.map((r, g, b, x) => {
      const k = 0.45 + 0.7 * Math.sin((x / 31) * Math.PI);
      return [98 * k, 96 * k, 84 * k, 255];
    });
    p.rect(0, 0, 32, 5, '#24231e', 0.6).grime(0.55, 1.12, 4, 141);
    const m = fbm(142, 4, 4);
    p.mask('#6b3417', (u, v) => smooth(0.5, 0.68, m(u, v)) * 0.8);
  }, true);
  T.pipeRed = once(32, 64, 143, (p) => {
    p.map((r, g, b, x) => {
      const k = 0.4 + 0.75 * Math.sin((x / 31) * Math.PI);
      return [118 * k, 42 * k, 30 * k, 255];
    });
    p.grime(0.55, 1.12, 4, 143);
  }, true);
  T.boiler = once(128, 64, 145, (p) => {
    p.fill('#4d5a50').grime(0.5, 1.12, 4, 145);
    for (const x of [0, 42, 84]) p.rect(x, 0, 3, 64, '#2a322c').rect(x + 3, 0, 1, 64, '#7d8a7d', 0.6);
    const m = fbm(146, 5, 4);
    p.mask('#6b3417', (u, v) => smooth(0.5, 0.66, m(u, v)) * smooth(0.2, 1, v) * 0.95);
    p.rect(50, 14, 28, 16, '#b5ad92').frame(50, 14, 28, 16, '#d8d0b4', '#3a342a').text('온수', 64, 15, F7, '#1c1812', 'center').text('보일러', 64, 22, F7, '#8a1a10', 'center');
    for (let i = 0; i < 10; i++) p.drip(p.r() * 128, p.r() * 30, 14 + p.r() * 34, 1, '#1a0f08', 0.5);
  }, true);
  T.furnace = once(64, 64, 147, (p) => {
    p.fill('#3a322c').grime(0.45, 1.2, 4, 147).rect(10, 14, 44, 36, '#241d18').frame(10, 14, 44, 36, '#6d5f50', '#0a0705');
    for (let y = 20; y < 46; y += 6) p.rect(16, y, 32, 3, '#050302');
    p.rect(48, 28, 9, 5, '#8a7f6a').rect(14, 4, 36, 8, '#b5ad92').text('소각로', 32, 4, F7, '#8a1a10', 'center');
  });
  T.furnaceGlow = once(64, 64, 148, (p) => {
    p.x.clearRect(0, 0, 64, 64);
    for (let y = 20; y < 46; y += 6) for (let x = 16; x < 48; x++) p.rect(x, y, 1, 3, [255, 90 + p.r() * 110, 20 + p.r() * 30]);
  });
  T.fuseBox = once(64, 64, 149, (p) => {
    p.fill('#75756a').grime(0.6, 1.1, 4, 149).frame(0, 0, 64, 64, '#aaa99a', '#24241e').frame(5, 5, 54, 54, '#24241e', '#aaa99a');
    p.rect(18, 12, 28, 14, '#c9a92c').text('위험', 32, 14, F9, '#1c1812', 'center');
    p.line(32, 30, 27, 42, '#8a1a10', 1, 3).line(27, 42, 36, 41, '#8a1a10', 1, 3).line(36, 41, 30, 54, '#8a1a10', 1, 3);
  });
  T.gauge = once(32, 32, 150, (p) => {
    p.fill('#4a4840').ellipse(16, 16, 14, 14, '#1a1814').ellipse(16, 16, 12, 12, '#cfc7ab');
    for (let a = -220; a <= 40; a += 26) {
      const r = (a * Math.PI) / 180;
      p.rect(16 + Math.cos(r) * 10, 16 + Math.sin(r) * 10, 1, 1, a > -10 ? '#a8201a' : '#26221a');
    }
    p.line(16, 16, 22, 9, '#a8201a').rect(15, 15, 2, 2, '#1a1814');
  });
  T.valve = once(32, 32, 151, (p) => p.fill('#8a2a1c').grime(0.6, 1.15, 4, 151), true);
  T.water = once(64, 64, 152, (p) => {
    p.fill('#0c1514').grime(0.5, 1.5, 4, 152);
    const m = fbm(153, 5, 3);
    p.map((r, g, b, x, y) => (Math.abs(m(x / 64, y / 64) - 0.5) < 0.012 ? [30, 43, 41] : null));
  }, true);
  T.luggage = once(64, 64, 154, (p) => {
    p.fill('#4a2f24').grime(0.6, 1.1, 4, 154).frame(2, 4, 60, 56, '#7d5a44', '#1a0f0a').rect(12, 4, 4, 56, '#241610').rect(48, 4, 4, 56, '#241610').rect(24, 0, 16, 5, '#1a1410').rect(28, 28, 9, 6, '#a59872');
  });
  T.luggage2 = once(64, 64, 155, (p) => p.fill('#2b3a44').grime(0.6, 1.1, 4, 155).frame(2, 4, 60, 56, '#54707d', '#0e161b').rect(8, 30, 48, 2, '#0e161b').rect(26, 26, 12, 9, '#a59872'));
  T.plates = {};
  const plate = (key, label, bg, fg, w = 32) => {
    T.plates[key] = once(w, 16, 160 + w + label.length, (p) => p.fill(bg).frame(0, 0, w, 16, '#efe8d0', '#4a4434').text(label, w / 2, 3, F9, fg, 'center').grime(0.75, 1.05, 4, 161));
  };
  plate('101', '101', '#c4bca0', '#1c1812');
  plate('102', '102', '#c4bca0', '#1c1812');
  plate('201', '201', '#c4bca0', '#1c1812');
  plate('202', '202', '#c4bca0', '#1c1812');
  T.plates['401'] = once(32, 16, 171, (p) => p.fill('#e2dcc6').frame(0, 0, 32, 16, '#fffbe8', '#8d8570').text('401', 16, 3, F9, '#0c0a08', 'center'));

  // 제단
  T.cloth = once(128, 128, 181, (p) => {
    const f = fbm(181, 4, 4);
    p.fill('#b3ae9f');
    p.map((r, g, b, x, y) => {
      const u = x / 128;
      const v = y / 128;
      const k = 0.78 + 0.24 * Math.sin(u * Math.PI * 2 * 7 + f(u, v) * 5) + 0.12 * (f(u, v) - 0.5);
      return [r * k, g * k, b * k];
    });
    p.mask('#3b2c1a', (u, v) => smooth(0.7, 1, v) * 0.75);
    p.mask('#5b4a30', (u, v) => smooth(0.6, 0.78, f(u + 0.4, v + 0.3)) * 0.4);
  }, true);
  T.clothMark = once(64, 128, 183, (p) => {
    const f = fbm(183, 4, 3);
    p.fill('#bdb8a8');
    p.map((r, g, b, x, y) => {
      const k = 0.86 + 0.14 * Math.sin((x / 64) * 22 + f(x / 64, y / 128) * 4);
      return [r * k, g * k, b * k];
    });
    p.x.font = '48px Galmuri11';
    p.x.textAlign = 'center';
    p.x.textBaseline = 'top';
    p.x.fillStyle = 'rgba(122,22,14,0.92)';
    p.x.fillText('白', 32, 8);
    p.x.fillText('白', 32, 66);
    for (let i = 0; i < 10; i++) p.drip(12 + p.r() * 40, 40 + p.r() * 70, 6 + p.r() * 14, 1, '#7a160e', 0.8);
    p.mask('#3b2c1a', (u, v) => smooth(0.8, 1, v) * 0.6);
  });
  T.portrait = once(48, 64, 185, (p) => {
    p.fill('#1c1410').frame(0, 0, 48, 64, '#7d6234', '#0a0705').frame(2, 2, 44, 60, '#4a381c', '#a58a4d');
    p.rect(5, 5, 38, 54, '#5a5344').ellipse(24, 25, 9, 12, '#b9b19b').rect(8, 42, 32, 17, '#a9a390');
    // 얼굴이 있어야 할 자리를 희게 지웠다
    p.ellipse(24, 26, 8, 10, '#d9d4c4').ellipse(24, 26, 6, 8, '#e6e2d4');
    p.line(5, 5, 20, 5, '#1a1410').line(43, 5, 28, 5, '#1a1410');
  });
  T.idWall = once(128, 96, 187, (p) => {
    p.fill('#8d8877').grime(0.7, 1.05, 5, 187);
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 6; c++) {
        const x = 5 + c * 20 + (p.r() - 0.5) * 3;
        const y = 4 + r * 23 + (p.r() - 0.5) * 3;
        p.rect(x, y, 15, 19, '#cfc8b4').rect(x + 2, y + 2, 11, 12, '#5b5546');
        p.ellipse(x + 7, y + 7, 3, 4, '#a89a82').rect(x + 3, y + 11, 9, 3, '#38342a').rect(x + 4, y + 3, 7, 2, '#17130e');
        if (p.r() < 0.72) p.line(x + 1, y + 1, x + 13, y + 17, '#8a1a10', 0.95, 1).line(x + 13, y + 1, x + 1, y + 17, '#8a1a10', 0.95, 1);
        p.rect(x + 2, y + 16, 9, 1, '#4a4436');
      }
    }
  });
  T.bars = once(64, 64, 188, (p) => {
    p.x.clearRect(0, 0, 64, 64);
    for (let x = 2; x < 64; x += 8) p.rect(x, 0, 1, 64, '#8a8577').rect(x + 1, 0, 1, 64, '#5a564b').rect(x + 2, 0, 1, 64, '#1f1d18');
    for (const y of [0, 30, 60]) p.rect(0, y, 64, 1, '#8a8577').rect(0, y + 1, 64, 2, '#4a463c').rect(0, y + 3, 64, 1, '#1f1d18');
  }, true);
  T.candle = once(16, 16, 189, (p) => p.fill('#c9c2aa').grime(0.8, 1.1, 4, 189), true);
  T.salt = once(16, 16, 191, (p) => p.fill('#c9c6ba').speck(40, ['#efece0', '#8d8a7e'], 1, 1), true);
  T.brass = once(16, 16, 193, (p) => p.fill('#8a7236').grime(0.6, 1.3, 4, 193), true);

  // 사람
  T.robe = robe(201, 0.55, { collar: true });
  T.rubberShoe = once(16, 16, 219, (p) => p.fill('#cfcabb').grime(0.85, 1.03, 4, 219), true);
  // 벽면 계량기. 호수마다 둥근 창이 하나씩, 301호의 원판만 서 있다
  T.meters = once(128, 80, 269, (p) => {
    p.fill('#6f7468').grime(0.6, 1.1, 4, 269).frame(0, 0, 128, 80, '#a8ad9f', '#1a1d18');
    ['101', '102', '201', '202', '301', '302'].forEach((t, i) => {
      const x = 22 + (i % 3) * 42;
      const y = 22 + Math.floor(i / 3) * 38;
      p.ellipse(x, y, 16, 16, '#2a2d29').ellipse(x, y, 14, 14, '#c8c6b2').ellipse(x, y + 4, 10, 5, '#a3a28e');
      p.rect(x - 9, y - 7, 18, 8, '#15140f').text(t === '301' ? '0000' : ['4182', '0961', '8840', '2077', '', '3310'][i], x, y - 7, F7, t === '301' ? '#ffd9c8' : '#d8d6c2', 'center');
      p.rect(x - 9, y + 4, 18, 1, '#5e5c4c').rect(x + (t === '301' ? 7 : i * 2 - 6), y + 3, 3, 3, '#a02a1c');
      p.rect(x - 9, y + 11, 18, 7, '#d9d3bd').text(t, x, y + 10, F7, t === '301' ? '#a01a10' : '#26221a', 'center');
      p.line(x - 8, y - 10, x - 2, y - 13, '#ffffff', 0.5);
    });
    p.grime(0.72, 1.05, 5, 270);
  });
  T.bins = once(96, 40, 271, (p) => {
    [['#3f5a44', '종이'], ['#6a5a34', '병·캔'], ['#4c5058', '비닐']].forEach(([c, t], i) => {
      const x = i * 32;
      p.rect(x, 0, 32, 40, c).rect(x, 0, 32, 5, '#15181a', 0.45).rect(x, 5, 32, 1, '#ffffff', 0.18).rect(x + 14, 1, 5, 3, '#0c0e0f');
      p.rect(x + 5, 12, 22, 12, '#cfc7ab').text(t, x + 16, 14, F7, '#26221a', 'center');
      for (let k = 0; k < 4; k++) p.rect(x + 3 + k * 8, 28, 2, 12, '#000000', 0.2);
    });
    p.grime(0.55, 1.08, 4, 271);
  });
  T.binNote = once(80, 56, 281, (p) => {
    p.fill('#d8cfb0').frame(2, 2, 76, 52, '#a3271b', '#a3271b');
    p.text('입주민 외', 40, 7, F9, '#23201a', 'center').text('투기 금지', 40, 20, F11B, '#a3271b', 'center').text('관리실', 40, 38, F9, '#23201a', 'center');
    p.line(41, 3, 40, 52, '#b3a886').grime(0.76, 1.05, 4, 281);
    for (const x of [6, 66]) p.rect(x, 0, 8, 4, '#e9e4cf', 0.7);
  });
  // 문틈에 꽂힌 흰 종이. 글자는 세로로 빽빽하고, 맨 위 두 자만 읽힌다
  T.flyer = once(32, 72, 283, (p) => {
    p.fill('#ddd8c6');
    p.text('白', 16, 3, F11, '#a3271b', 'center').text('白', 16, 15, F11, '#a3271b', 'center');
    for (const [x, h] of [[25, 38], [20, 34], [15, 38], [10, 22], [5, 30]]) {
      for (let y = 30; y < 30 + h; y += 3) p.rect(x, y, 3, 2, x === 10 ? '#a3271b' : '#2a2722', 0.75);
    }
    p.rect(0, 35, 32, 1, '#b7b09a').grime(0.78, 1.05, 4, 283);
  });
  T.sack = once(64, 64, 272, (p) => {
    p.fill('#b9b3a0');
    for (let y = 0; y < 64; y += 2) p.rect(0, y, 64, 1, '#a49d88', 0.5);
    for (let x = 0; x < 64; x += 3) p.rect(x, 0, 1, 64, '#cec8b6', 0.4);
    p.rect(8, 16, 48, 32, '#c9c3b0').frame(8, 16, 48, 32, '#8a1a10', '#8a1a10').text('굵은소금', 32, 20, F9, '#8a1a10', 'center').text('20kg', 32, 34, F9, '#26304a', 'center');
    p.mask('#4a4030', (u, v) => smooth(0.7, 1, v) * 0.6).grime(0.7, 1.05, 4, 272);
  });
  // 때가 낀 유리. 가장자리로 갈수록 탁하다
  T.glass = (() => {
    const p = new Paint(64, 64, 273);
    const f = fbm(273, 4, 3);
    p.map((r, g, b, x, y) => {
      const e = Math.max(Math.abs(x - 31.5), Math.abs(y - 31.5)) / 31.5;
      return [96, 108, 100, 255 * clamp(0.06 + smooth(0.6, 1, e) * 0.35 + smooth(0.5, 0.8, f(x / 64, y / 64)) * 0.22)];
    });
    p.line(10, 52, 34, 10, '#c8d8cc', 0.4).line(14, 54, 38, 12, '#c8d8cc', 0.25);
    return p.tex(false);
  })();
  // 엔딩의 안테나 TV
  T.tvFront = once(128, 96, 274, (p) => {
    p.fill('#4b3221').grime(0.6, 1.15, 4, 274);
    for (let y = 0; y < 96; y += 3) p.line(0, y, 128, y + (p.r() - 0.5) * 5, '#2c1c11', 0.4);
    p.frame(0, 0, 128, 96, '#8a6847', '#170d06').rect(5, 6, 92, 80, '#1b1c1a').frame(5, 6, 92, 80, '#050505', '#6b6d66').rect(11, 12, 80, 68, '#0a0c0b');
    p.rect(100, 6, 23, 80, '#2a2b28').frame(100, 6, 23, 80, '#6b6d66', '#0a0a09');
    for (const y of [18, 39]) p.ellipse(111, y, 8, 8, '#0d0d0c').ellipse(111, y, 6, 6, '#8d8f86').rect(110, y - 5, 2, 6, '#2a2b28');
    for (let y = 54; y < 82; y += 3) p.rect(103, y, 17, 1, '#0a0a09');
    p.rect(14, 88, 26, 5, '#b59a5a').text('백화전자', 27, 86, F7, '#2a1c0c', 'center');
  });
  T.tvWood = once(32, 32, 275, (p) => {
    p.fill('#3f2a1b');
    for (let y = 0; y < 32; y += 2) p.line(0, y, 32, y + (p.r() - 0.5) * 4, '#24170d', 0.5);
    p.grime(0.6, 1.1, 3, 275);
  }, true);
  T.policeTape = once(128, 16, 276, (p) => {
    p.fill('#d2b52c').grime(0.75, 1.06, 5, 276).rect(0, 0, 128, 1, '#6d5c0c').rect(0, 15, 128, 1, '#6d5c0c');
    p.text('출입금지', 32, 2, F11B, '#14120a', 'center').text('수사중', 96, 2, F11B, '#14120a', 'center');
  }, true);
  T.studio = once(128, 64, 277, (p) => {
    p.fill('#16223e').map((r, g, b, x, y) => [22 + x * 0.1, 34 + y * 0.3, 62 + (64 - y) * 0.7]);
    for (let x = 0; x < 128; x += 16) p.rect(x, 0, 1, 64, '#5a78a8', 0.3);
    for (let y = 4; y < 64; y += 12) p.rect(0, y, 128, 1, '#5a78a8', 0.3);
    const f = fbm(278, 6, 3);
    p.mask('#6f90c0', (u, v) => (f(u, v) > 0.55 && v > 0.15 && v < 0.8 ? 0.35 : 0));
  });
  T.shadow = (() => {
    const p = new Paint(32, 32, 1);
    p.map((r, g, b, x, y) => [0, 0, 0, 255 * smooth(1, 0.25, Math.hypot(x - 15.5, y - 15.5) / 15.5) * 0.8]);
    return p.tex(false);
  })();

  // 외부 전경(타이틀, 탈출 장면)
  T.windowDark = once(32, 32, 261, (p) => {
    p.fill('#11161a').grime(0.6, 1.4, 3, 261).frame(0, 0, 32, 32, '#7d8480', '#2a2e2c').rect(15, 0, 2, 32, '#6b726d').rect(0, 0, 32, 2, '#8a918c');
    p.line(4, 26, 13, 6, '#3a444a', 0.6).line(20, 28, 29, 8, '#3a444a', 0.5);
  });
  T.windowLit = once(32, 32, 262, (p) => {
    p.fill('#c9a45a').grime(0.75, 1.1, 3, 262).frame(0, 0, 32, 32, '#8d8a78', '#2a2e2c').rect(15, 0, 2, 32, '#5a5a4d');
    for (let x = 2; x < 30; x += 3) p.rect(x, 2, 1, 28, '#8d6a30', 0.5);
  });
  T.windowWatch = once(32, 32, 267, (p) => {
    p.fill('#2a2c26').grime(0.6, 1.3, 3, 267).frame(0, 0, 32, 32, '#7d8480', '#2a2e2c');
    // 광목을 두른 어깨와 눈이 꺼진 얼굴
    p.rect(9, 19, 14, 12, '#c2bdad').rect(7, 22, 18, 10, '#b9b4a4').line(9, 22, 20, 30, '#8f8a78', 0.8);
    p.ellipse(16, 11, 5, 7, '#a89c88').rect(11, 4, 11, 4, '#17120e').rect(10, 6, 2, 7, '#17120e').rect(21, 6, 2, 7, '#17120e');
    p.rect(12, 10, 3, 3, '#050404').rect(17, 10, 3, 3, '#050404').rect(15, 15, 3, 1, '#2a1c16').rect(15, 0, 1, 4, '#4c524e');
  });
  T.windowBoard = once(32, 32, 263, (p) => {
    p.fill('#0c0f10').frame(0, 0, 32, 32, '#6b726d', '#2a2e2c');
    nailBoard(p, 1, 6, 30, 9, 6);
    nailBoard(p, 1, 20, 30, 17, 6);
  });
  T.banner = once(128, 24, 264, (p) => {
    p.fill('#b9b29a').grime(0.6, 1.05, 4, 264);
    p.text('재개발 결사반대', 64, 5, F14, '#8a1a10', 'center').rect(0, 0, 128, 1, '#6b6552').rect(0, 23, 128, 1, '#6b6552');
    const m = fbm(265, 4, 3);
    p.mask('#3a3020', (u, v) => smooth(0.5, 0.8, m(u, v)) * 0.6);
  });
  T.signLit = once(64, 128, 266, (p) => {
    p.fill('#cfd6c4').grime(0.8, 1.05, 4, 266).frame(0, 0, 64, 128, '#5e6459', '#1c1f1a');
    ['백', '화', '빌', '라'].forEach((t, i) => {
      p.x.font = '24px Galmuri11Bold';
      p.x.textAlign = 'center';
      p.x.textBaseline = 'top';
      p.x.fillStyle = i < 2 ? '#8a1a10' : '#22392a';
      p.x.fillText(t, 32, 7 + i * 29);
    });
  });
  return T;
}
