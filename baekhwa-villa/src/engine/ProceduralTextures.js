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

function valueNoise(seed, n) {
  const r = rng(seed);
  const g = new Float32Array(n * n);
  for (let i = 0; i < g.length; i++) g[i] = r();
  return (u, v) => {
    const x = (((u % 1) + 1) % 1) * n;
    const y = (((v % 1) + 1) % 1) * n;
    const x0 = Math.floor(x) % n;
    const y0 = Math.floor(y) % n;
    const x1 = (x0 + 1) % n;
    const y1 = (y0 + 1) % n;
    let fx = x - Math.floor(x);
    let fy = y - Math.floor(y);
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

function face(seed, o) {
  const p = new Paint(64, 64, seed);
  const skin = hex(o.skin);
  p.fill(skin);
  p.map((r, g, b, x, y) => {
    const u = Math.abs(x / 63 - 0.5) * 2;
    const k = 1.06 - 0.42 * u ** 2.2 - 0.18 * smooth(0.6, 1, y / 63);
    return [r * k, g * k, b * k];
  });
  p.grime(0.86, 1.06, 6, seed);
  const ey = o.eyeY ?? 28;
  const L = 21;
  const R = 43;
  p.ellipse(L, ey, 8, 5, [skin[0] * 0.42, skin[1] * 0.36, skin[2] * 0.34], o.socket ?? 0.5);
  p.ellipse(R, ey, 8, 5, [skin[0] * 0.42, skin[1] * 0.36, skin[2] * 0.34], o.socket ?? 0.5);
  for (const cx of [L, R]) {
    if (o.smileEyes) {
      p.line(cx - 6, ey + 1, cx, ey - 1, '#1a120d', 0.95).line(cx, ey - 1, cx + 6, ey + 1, '#1a120d', 0.95);
      p.line(cx - 5, ey + 2, cx, ey, '#1a120d', 0.7).line(cx, ey, cx + 5, ey + 2, '#1a120d', 0.7);
    } else {
      p.ellipse(cx, ey, 5, 2.4, o.white ?? '#b9b09c');
      p.rect(cx - 1 + (o.gaze ?? 0), ey - 2, 3, 4, '#0c0908');
      p.rect(cx + (o.gaze ?? 0), ey - 1, 1, 1, '#d8d0c0');
      p.line(cx - 5, ey - 2, cx + 5, ey - 2, '#150f0b', 0.9);
    }
    const bs = cx === L ? 1 : -1;
    const tilt = (o.brow ?? 0) * bs;
    p.line(cx - 6, ey - 7 - tilt, cx + 6, ey - 7 + tilt, o.browCol ?? '#1b1410', 0.85, o.browW ?? 2);
  }
  p.line(30, 30, 28, 40, [skin[0] * 0.55, skin[1] * 0.46, skin[2] * 0.42], 0.75, 2);
  p.line(34, 28, 34, 39, [skin[0] * 1.18, skin[1] * 1.14, skin[2] * 1.08], 0.6);
  p.rect(28, 40, 8, 1, [skin[0] * 0.45, skin[1] * 0.36, skin[2] * 0.33], 0.9);
  p.rect(29, 40, 2, 1, '#120a08').rect(34, 40, 2, 1, '#120a08');
  const my = o.mouthY ?? 49;
  const sm = o.smile ?? 0;
  for (let x = -9; x <= 9; x++) {
    const y = my - Math.round(sm * (x / 9) ** 2 * 4);
    p.rect(32 + x, y, 1, 1, '#1c0c0a', 0.95);
    if (Math.abs(x) < 7) p.rect(32 + x, y + 1, 1, 2, o.lip ?? [skin[0] * 0.75, skin[1] * 0.5, skin[2] * 0.46], 0.75);
  }
  if (o.teeth) for (let x = -7; x <= 7; x++) p.rect(32 + x, my - Math.round(sm * (x / 9) ** 2 * 4) + 1, 1, 2, x % 3 ? '#c9bf9e' : '#6e5f48');
  if (o.wrinkle) {
    const wc = [skin[0] * 0.5, skin[1] * 0.42, skin[2] * 0.38];
    p.line(19, 40, 15, 52, wc, 0.6).line(45, 40, 49, 52, wc, 0.6);
    p.line(18, 14, 46, 13, wc, 0.4).line(20, 17, 44, 17, wc, 0.35);
    p.line(10, ey + 1, 5, ey - 2, wc, 0.6).line(54, ey + 1, 59, ey - 2, wc, 0.6);
    p.line(14, ey + 6, 27, ey + 7, wc, 0.5).line(37, ey + 7, 50, ey + 6, wc, 0.5);
  }
  if (o.stubble) p.map((r, g, b, x, y) => (y > 42 && p.r() < 0.4 ? [r * 0.72, g * 0.72, b * 0.74] : null));
  if (o.hair) {
    const f = fbm(seed + 77, 8, 2);
    const line = o.hairLine ?? 13;
    p.mask(o.hair, (u, v, x, y) => {
      const side = o.sideHair ? smooth(0.8, 1, Math.abs(u - 0.5) * 2) * (y < (o.sideTo ?? 30) ? 1 : 0) : 0;
      return y < line + (f(u, v) - 0.5) * 9 ? 1 : side;
    });
  }
  if (o.glasses) {
    for (const cx of [L, R]) {
      p.frame(cx - 8, ey - 5, 17, 11, '#3b3630', '#15120f');
      p.frame(cx - 7, ey - 4, 15, 9, '#3b3630', '#15120f', 0.8);
      p.line(cx - 5, ey + 2, cx - 1, ey - 3, '#e8e4d2', 0.4).line(cx - 3, ey + 3, cx + 2, ey - 3, '#e8e4d2', 0.25);
    }
    p.rect(29, ey - 1, 6, 1, '#15120f');
  }
  if (o.extra) o.extra(p);
  return p.quant(26).tex(false);
}

function clothFace(seed) {
  const p = new Paint(64, 64, seed);
  p.fill('#b8b3a4');
  const f = fbm(seed, 4, 3);
  p.map((r, g, b, x, y) => {
    const u = x / 63;
    const fold = Math.sin(u * 19 + f(u, y / 64) * 5) * 0.09;
    const k = 0.98 + fold - 0.34 * (Math.abs(u - 0.5) * 2) ** 2;
    return [r * k, g * k, b * k];
  });
  // 천 아래 눌린 눈과 입
  p.ellipse(21, 27, 7, 5, '#4a463c', 0.36).ellipse(43, 27, 7, 5, '#4a463c', 0.36);
  p.ellipse(21, 28, 4, 3, '#2c2922', 0.34).ellipse(43, 28, 4, 3, '#2c2922', 0.34);
  p.ellipse(32, 48, 6, 4, '#3b362c', 0.42).ellipse(32, 49, 3, 2, '#241f18', 0.45);
  p.mask('#5b4a30', (u, v) => smooth(0.55, 0.75, f(u + 0.4, v)) * smooth(0.6, 1, v) * 0.6);
  return p.quant(22).tex(false);
}

function thingFace(seed) {
  const p = new Paint(64, 64, seed);
  const f = fbm(seed, 6, 4);
  p.fill('#c6bda8');
  p.map((r, g, b, x, y) => {
    const u = Math.abs(x / 63 - 0.5) * 2;
    const k = (1.05 - 0.62 * u ** 1.8) * (0.72 + 0.42 * f(x / 64, y / 64));
    return [r * k, g * k, b * k * 0.96];
  });
  // 살이 아래로 끌려 내려간 자국
  for (let i = 0; i < 26; i++) p.drip(p.r() * 64, 14 + p.r() * 24, 14 + p.r() * 26, 1, '#5e5242', 0.34);
  const hole = (cx, cy, rx, ry, soft) => {
    p.mask('#050304', (u, v, x, y) => {
      const d = Math.hypot((x - cx) / rx, (y - cy) / ry) + (f(u * 1.7, v * 1.7) - 0.5) * 0.55;
      return smooth(1 + soft, 1 - soft, d);
    });
  };
  hole(19, 22, 9.5, 8, 0.22);
  hole(45, 24, 10, 9, 0.22);
  hole(32, 48, 9.5, 15, 0.16);
  p.rect(20, 23, 2, 2, '#efe6cc').rect(43, 21, 2, 2, '#efe6cc');
  for (let x = 25; x < 40; x += 3) p.rect(x, 35 + Math.abs(x - 32) * 0.3, 2, 3 + p.r() * 3, '#a59872').rect(x + 1, 59 - Math.abs(x - 32) * 0.4, 2, 3, '#8d815f');
  for (let i = 0; i < 9; i++) p.drip(15 + p.r() * 34, 28 + p.r() * 6, 8 + p.r() * 22, 1, '#0d0706', 0.8);
  p.crack(8, 6, 26, 1.1, '#2a1c14').crack(56, 10, 30, 2.0, '#2a1c14');
  return p.quant(24).tex(false);
}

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

function fabric(seed, base, o = {}) {
  const p = new Paint(64, 64, seed);
  p.fill(base).grime(0.68, 1.1, 5, seed);
  for (let x = 0; x < 64; x += 2) p.rect(x, 0, 1, 64, '#000000', 0.07);
  if (o.paint) o.paint(p);
  return p.quant(20).tex();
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
      // 문 바깥쪽에 달린 걸쇠
      p.rect(0, 47, 15, 7, '#8d8468').frame(0, 47, 15, 7, '#cfc39c', '#1c1912').rect(5, 49, 6, 3, '#15130e');
    },
  });
  T.door404 = steelDoor(75, '#3a332b', {
    rust: '#54270f',
    slot: false,
    paint: (p) => {
      p.mask('#0a0806', () => 0.28);
      nailBoard(p, 0, 34, 63, 44, 10);
      nailBoard(p, 0, 74, 63, 62, 10);
      nailBoard(p, 0, 98, 63, 104, 9);
      p.rect(24, 12, 18, 16, '#cfc7ab', 0.95).text('封', 27, 13, F11, '#8a1a10').frame(24, 12, 18, 16, '#e5dec2', '#6d6650');
    },
  });
  T.doorOffice = steelDoor(76, '#5a5648', { slot: false, paint: (p) => p.rect(14, 16, 36, 13, '#c9c1a4').frame(14, 16, 36, 13, '#e5dec2', '#5e5745').text('관리실', 18, 18, F9, '#26221a') });
  T.shutter = once(128, 128, 77, (p) => {
    p.fill('#55564f');
    for (let y = 0; y < 128; y += 8) p.rect(0, y, 128, 2, '#8a8b80', 0.6).rect(0, y + 5, 128, 3, '#23241f', 0.7);
    p.grime(0.5, 1.1, 3, 77);
    const m = fbm(78, 4, 4);
    p.mask('#5a2c14', (u, v) => smooth(0.52, 0.7, m(u, v)) * 0.8);
    p.rect(26, 40, 76, 40, '#c4bc9f').frame(26, 40, 76, 40, '#e5dec2', '#575140');
    p.text('3층 폐쇄', 64, 45, F14, '#8a1a10', 'center').text('철거 예정 구역', 64, 64, F9, '#2b261c', 'center');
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
    const labels = ['101', '102', '201', '202', '301', '302', '404', '관리'];
    labels.forEach((t, i) => {
      const x = (i % 4) * 32;
      const y = Math.floor(i / 4) * 32;
      p.rect(x + 1, y + 1, 30, 30, '#7d857f').frame(x + 1, y + 1, 30, 30, '#b3bab0', '#262a27');
      p.rect(x + 5, y + 7, 22, 4, '#0d0f0e').rect(x + 5, y + 11, 22, 1, '#aab1a6', 0.7);
      p.rect(x + 8, y + 15, 17, 10, t === '404' ? '#d6cfb4' : '#a9a386').text(t, x + 16, y + 16, F7, '#201c14', 'center');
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
      if (d >= 12 && d <= 14) p.frame(x - 2, y - 2, 9, 8, '#c02a1c', '#c02a1c');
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
  T.plates['404'] = once(32, 16, 171, (p) => p.fill('#e2dcc6').frame(0, 0, 32, 16, '#fffbe8', '#8d8570').text('404', 16, 3, F9, '#0c0a08', 'center'));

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
  T.saltBlack = once(16, 16, 192, (p) => p.fill('#2a2622').speck(40, ['#55504a', '#0d0b0a', '#6b655a'], 1, 1), true);
  T.brass = once(16, 16, 193, (p) => p.fill('#8a7236').grime(0.6, 1.3, 4, 193), true);

  // 사람
  T.robe = robe(201, 0.55, { collar: true });
  T.robeDirty = robe(203, 0.95);
  T.clothFace = clothFace(205);
  T.clothHood = robe(207, 0.25, { base: '#aaa595' });
  T.skin = once(16, 16, 209, (p) => p.fill('#a58468').grime(0.8, 1.05, 4, 209), true);
  T.skinPale = once(16, 16, 210, (p) => p.fill('#aea48e').grime(0.7, 1.05, 4, 210), true);
  T.hairBlack = once(16, 16, 211, (p) => p.fill('#17120e').speck(40, ['#2e251d', '#0b0806'], 1, 2), true);
  T.hairGray = once(16, 16, 212, (p) => p.fill('#8f8b80').speck(50, ['#b9b5a8', '#5e5b52'], 1, 2), true);
  T.vestBeige = fabric(213, '#8d7c57', { paint: (p) => p.line(32, 0, 32, 64, '#4d4228', 1, 2).rect(18, 0, 4, 22, '#c9c4b2').rect(42, 0, 4, 22, '#c9c4b2') });
  T.pantsGray = fabric(214, '#3e3c38');
  T.courier = fabric(215, '#7a3a1c', { paint: (p) => p.rect(0, 26, 64, 6, '#c9b23a').line(32, 0, 32, 64, '#2a1409', 1, 2).rect(8, 10, 15, 9, '#cfc7ab').text('택배', 9, 10, F7, '#26221a') });
  T.padding = fabric(216, '#28303a', { paint: (p) => { for (let y = 6; y < 64; y += 10) p.rect(0, y, 64, 2, '#10151b').rect(0, y + 2, 64, 1, '#46525f', 0.7); } });
  T.police = fabric(217, '#2c3a4d', { paint: (p) => p.line(32, 0, 32, 64, '#111a24', 1, 2).rect(8, 14, 13, 6, '#c9c4b2').text('경찰', 6, 13, F7, '#1a2a4a').rect(42, 13, 8, 8, '#b59a3a') });
  T.cardigan = fabric(218, '#6b4a4a', { paint: (p) => p.rect(28, 0, 8, 64, '#b9b19b') });
  T.rubberShoe = once(16, 16, 219, (p) => p.fill('#cfcabb').grime(0.85, 1.03, 4, 219), true);
  T.shoeBlack = once(16, 16, 220, (p) => p.fill('#15120f'), true);
  T.faceOwner = face(231, { skin: '#b08f70', smileEyes: true, smile: 1, teeth: true, wrinkle: true, glasses: true, hair: '#a5a196', hairLine: 9, browCol: '#c9c5b8', eyeY: 29 });
  T.faceOwnerCold = face(231, { skin: '#a58a70', smile: 0.9, teeth: true, wrinkle: true, glasses: true, hair: '#a5a196', hairLine: 9, browCol: '#c9c5b8', eyeY: 29, socket: 0.75, white: '#d8d2c0' });
  T.faceYun = face(233, { skin: '#c4a68c', socket: 0.62, brow: -2, hair: '#1a1410', hairLine: 14, sideHair: true, sideTo: 64, lip: '#8a5a50', browW: 1 });
  T.faceOh = face(235, { skin: '#ad8a6a', brow: -2, stubble: true, hair: '#1a1410', hairLine: 12, wrinkle: true });
  T.faceCourier = face(237, { skin: '#b08c6a', hair: '#1a1410', hairLine: 6, stubble: true });
  T.facePolice = face(239, { skin: '#b29a80', socket: 0.7, smile: 0.55, hair: '#101010', hairLine: 5, gaze: 0, white: '#d0cabb' });
  T.faceHan = face(241, { skin: '#9c9484', socket: 0.85, hair: '#17120e', hairLine: 15, sideHair: true, stubble: true, wrinkle: true, brow: -2 });
  T.faceThing = thingFace(251);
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
    // 얼굴 없는 흰 두건과 어깨
    p.rect(11, 6, 10, 11, '#cfcabb').rect(12, 5, 8, 1, '#cfcabb').rect(9, 17, 14, 14, '#c2bdad').rect(7, 20, 18, 11, '#b9b4a4');
    p.rect(13, 9, 6, 7, '#e6e2d4').rect(15, 0, 1, 32, '#4c524e');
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
