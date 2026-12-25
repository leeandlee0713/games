import { rng } from '../engine/math.js';

/** 도트 그림을 그리는 붓. 모든 그림은 실행할 때 Canvas 2D 로 그린다 */

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.47);
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const hex = (c) => {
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
}
