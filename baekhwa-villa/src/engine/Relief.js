/**
 * 찰흙처럼 높이를 깎고 빛 하나를 비춰, 그린 그림이 아니라 찍은 사진처럼 만드는 도구.
 * 키 큰 사람의 얼굴과 몸가죽이 모두 여기서 나온다.
 */
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const lerp = (a, b, k) => a + (b - a) * k;
export const hump = (d, r) => Math.exp(-((d / r) ** 2));
export const bell = (dx, dy, rx, ry) => Math.exp(-((dx / rx) ** 2) - (dy / ry) ** 2);
export const unit = (v) => v.map((c) => c / Math.hypot(...v));

/** [자리, 값] 의 점들을 부드럽게 잇는다 */
export function curve(pts) {
  const n = pts.length - 1;
  const slope = pts.map((_, i) => {
    const [a, b] = [pts[Math.max(0, i - 1)], pts[Math.min(n, i + 1)]];
    return (b[1] - a[1]) / (b[0] - a[0]);
  });
  return (x) => {
    if (x <= pts[0][0]) return pts[0][1];
    if (x >= pts[n][0]) return pts[n][1];
    let i = 1;
    while (x > pts[i][0]) i++;
    const [[x0, y0], [x1, y1]] = [pts[i - 1], pts[i]];
    const h = x1 - x0;
    const t = (x - x0) / h;
    const s = t * t * (3 - 2 * t);
    return lerp(y0, y1, s) + h * t * (1 - t) * ((1 - t) * slope[i - 1] - t * slope[i]);
  };
}

/** 꺾인 선까지의 거리와, 선을 따라간 비율(0..1). 칸마다 수십 번 부르므로 제곱으로 견주고 뿌리는 한 번만 낸다 */
export function toLine(x, y, pts) {
  const n = pts.length - 1;
  let best = Infinity;
  let along = 0;
  for (let i = 0; i < n; i++) {
    const [a, b] = [pts[i], pts[i + 1]];
    const [ex, ey] = [b[0] - a[0], b[1] - a[1]];
    const [px, py] = [x - a[0], y - a[1]];
    const t = clamp((px * ex + py * ey) / (ex * ex + ey * ey));
    const d = (px - ex * t) ** 2 + (py - ey * t) ** 2;
    if (d < best) [best, along] = [d, (i + t) / n];
  }
  return [Math.sqrt(best), along];
}

const VOID = -9;

export class Relief {
  /** w x h 칸. span 은 가로 전체의 길이. 높이도 같은 자로 잰다. wrap 이면 왼쪽 끝과 오른쪽 끝이 이어진다 */
  constructor(w, h, span, wrap = false) {
    const n = w * h;
    Object.assign(this, { w, h, wrap, k: w / span });
    this.H = new Float32Array(n).fill(VOID);
    this.A = new Float32Array(n);
    this.S = new Float32Array(n).fill(1);
    this.O = new Float32Array(n).fill(1);
    this.V = new Float32Array(n * 3);
  }

  /** 칸마다 fn(x, y) 가 돌려준 [높이, 겉의 밝기] 로 깎는다. y 는 아래가 0. null 이면 빈 곳 */
  carve(fn, from = 0) {
    const { w, h, k, H, A } = this;
    for (let j = from; j < h; j++) for (let i = 0; i < w; i++) {
      const o = fn((i + 0.5) / k, (h - j - 0.5) / k);
      const id = j * w + i;
      H[id] = o ? o[0] : VOID;
      A[id] = o ? clamp(o[1]) : 0;
    }
    return this;
  }

  /**
   * 면의 방향(V), 그림자(S), 구석의 어둠(O)을 높이에서 잰다.
   * L 빛이 오는 쪽, reach 그림자가 닿는 거리, floor 그림자 속의 밝기, rings 구석을 재는 거리들
   */
  study(L, { reach, floor, rings, soft = 5, dark = 0.115 }, from = 0) {
    const { w, h, k, wrap, H, S, O, V } = this;
    const flat = Math.hypot(L[0], L[1]);
    // 훑을 칸들을 미리 잰다. 가로와 세로로 몇 칸 떨어졌는지, 빛이 그 위로 얼마나 높이 지나는지
    const N = 26;
    const ray = { x: new Int16Array(N), y: new Int16Array(N), z: new Float32Array(N), w: new Float32Array(N) };
    for (let i = 0; i < N; i++) {
      const t = reach * ((i + 1) / N) ** 1.6 + 1.2 / k;
      ray.x[i] = Math.round((L[0] / flat) * t * k);
      ray.y[i] = Math.round((-L[1] / flat) * t * k);
      ray.z[i] = 0.00625 * reach + (L[2] / flat) * t;
      ray.w[i] = soft / (t + reach / 12);
    }
    const M = rings.length;
    const ring = { x: new Int16Array(10 * M), y: new Int16Array(10 * M), t: new Float32Array(10 * M) };
    for (let n = 0; n < 10; n++) rings.forEach((t, i) => {
      ring.x[n * M + i] = Math.round(Math.cos((n * Math.PI) / 5) * t * k);
      ring.y[n * M + i] = Math.round(Math.sin((n * Math.PI) / 5) * t * k);
      ring.t[n * M + i] = t * t;
    });
    const look = (i, j) => {
      if (j < 0 || j >= h) return VOID;
      if (i < 0 || i >= w) {
        if (!wrap) return VOID;
        i += i < 0 ? w : -w;
      }
      return H[j * w + i];
    };
    for (let j = from; j < h; j++) for (let i = 0; i < w; i++) {
      const id = j * w + i;
      const z = H[id];
      if (z <= VOID) continue;
      const near = (p, q) => {
        const v = look(p, q);
        return v <= VOID ? z : v;
      };
      const nx = ((near(i - 1, j) - near(i + 1, j)) * k) / 2;
      const ny = ((near(i, j + 1) - near(i, j - 1)) * k) / 2;
      const nz = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      V[id * 3] = nx * nz;
      V[id * 3 + 1] = ny * nz;
      V[id * 3 + 2] = nz;
      let sh = 1;
      for (let n = 0; n < N && sh > 0; n++) {
        const o = look(i + ray.x[n], j + ray.y[n]);
        if (o > VOID) sh = Math.min(sh, 0.5 + (z + ray.z[n] - o) * ray.w[n]);
      }
      S[id] = lerp(floor, 1, clamp(sh));
      let occ = 0;
      for (let n = 0; n < 10; n++) {
        let m = 0;
        for (let q = n * M; q < n * M + M; q++) {
          const o = look(i + ring.x[q], j + ring.y[q]) - z;
          if (o > 0) m = Math.max(m, o / Math.sqrt(ring.t[q] + o * o));
        }
        occ += m;
      }
      O[id] = clamp(1 - dark * occ) ** 1.5;
    }
    return this;
  }

  /** 면이 v 쪽을 보는 정도 */
  dot(id, v) {
    const { V } = this;
    return V[id * 3] * v[0] + V[id * 3 + 1] * v[1] + V[id * 3 + 2] * v[2];
  }

  /** 가로로 한 번, 세로로 한 번 번지게 한다. r 은 span 과 같은 자 */
  blur(src, r) {
    const { w, h, wrap } = this;
    const px = r * this.k;
    const R = Math.ceil(px * 2);
    const g = Array.from({ length: R * 2 + 1 }, (_, i) => hump(i - R, px));
    let a = src;
    for (const step of [1, w]) {
      const b = new Float32Array(w * h);
      const n = step === 1 ? w : h;
      const round = wrap && step === 1;
      for (let id = 0; id < w * h; id++) {
        const c = step === 1 ? id % w : (id / w) | 0;
        const lo = round ? -R : Math.max(-R, -c);
        const hi = round ? R : Math.min(R, n - 1 - c);
        let s = 0;
        let q = 0;
        for (let i = lo; i <= hi; i++) {
          let d = i;
          if (round && c + i < 0) d += w;
          else if (round && c + i >= w) d -= w;
          s += a[id + d * step] * g[i + R];
          q += g[i + R];
        }
        b[id] = s / q;
      }
      a = b;
    }
    return a;
  }

  /** 칸마다 fn(id, x, y) 로 밝기를 셈한 한 장. 빈 곳은 0 */
  shoot(fn) {
    const { w, h, k, H } = this;
    const out = new Float32Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const id = j * w + i;
      if (H[id] > VOID) out[id] = fn(id, (i + 0.5) / k, (h - j - 0.5) / k);
    }
    return out;
  }
}

/** 넓이의 평균으로 가로세로를 반씩 줄인다 */
export function shrink(src, w, h) {
  const [a, b] = [w >> 1, h >> 1];
  const out = new Float32Array(a * b);
  for (let y = 0; y < b; y++) for (let x = 0; x < a; x++) {
    const i = y * 2 * w + x * 2;
    out[y * a + x] = (src[i] + src[i + 1] + src[i + w] + src[i + w + 1]) / 4;
  }
  return out;
}
