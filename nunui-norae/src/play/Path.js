import { COURSES } from '../world/Land.js';

/** 절벽길 하나를 거리로 읽는다 */
export class Path {
  constructor(c) {
    this.id = c.id;
    this.name = c.name;
    this.pts = c.pts;
    this.S = [0];
    for (let i = 1; i < c.pts.length; i++) this.S.push(this.S[i - 1] + Math.hypot(c.pts[i][0] - c.pts[i - 1][0], c.pts[i][1] - c.pts[i - 1][1]));
    this.L = this.S[this.S.length - 1];
  }

  /** 들머리에서 s 만큼 간 자리. [x, z, 앞쪽 x, 앞쪽 z, 길의 반폭] */
  at(s) {
    const { S, pts } = this;
    let a = 0;
    let b = S.length - 1;
    while (b - a > 1) {
      const m = (a + b) >> 1;
      if (S[m] <= s) a = m;
      else b = m;
    }
    const l = S[b] - S[a] || 1;
    const t = Math.min(1, Math.max(0, (s - S[a]) / l));
    const [ax, az, aw = 6] = pts[a];
    const [bx, bz, bw = 6] = pts[b];
    return [ax + (bx - ax) * t, az + (bz - az) * t, (bx - ax) / l, (bz - az) / l, aw + (bw - aw) * t];
  }

  /** 가장 가까운 길 위의 자리. s 거리, d 길에서 벗어난 정도 */
  find(x, z) {
    let best = 1e18;
    let s = 0;
    const { pts, S } = this;
    for (let i = 1; i < pts.length; i++) {
      const ax = pts[i - 1][0];
      const az = pts[i - 1][1];
      const dx = pts[i][0] - ax;
      const dz = pts[i][1] - az;
      const l2 = dx * dx + dz * dz || 1;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2));
      const d = (ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2;
      if (d < best) {
        best = d;
        s = S[i - 1] + (S[i] - S[i - 1]) * t;
      }
    }
    return { s, d: Math.sqrt(best) };
  }
}

export const PATHS = COURSES.map((c) => new Path(c));
export const pathOf = (id) => PATHS.find((p) => p.id === id);
