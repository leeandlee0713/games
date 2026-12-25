import { clamp } from '../engine/math.js';
import { COURSES, land } from '../world/Land.js';

/** 절벽길을 스스로 내려가는 길잡이. 표지 화면과 산양과 시험에 쓴다 */
export class Pilot {
  constructor(id) {
    this.c = COURSES.find((c) => c.id === id);
    this.i = 0;
  }

  /** 지금 자리에서 앞을 내다보고 돌아볼 방향을 정한다 */
  aim(p, speed) {
    const { pts } = this.c;
    let best = 1e9;
    for (let k = Math.max(0, this.i - 3); k < Math.min(pts.length, this.i + 14); k++) {
      const d = (pts[k][0] - p.x) ** 2 + (pts[k][1] - p.z) ** 2;
      if (d < best) {
        best = d;
        this.i = k;
      }
    }
    const look = 1 + Math.round(clamp(speed * 0.045, 0, 3));
    const t = pts[Math.min(pts.length - 1, this.i + look)];
    this.off = Math.sqrt(best);
    this.end = this.i >= pts.length - 2;
    return Math.atan2(-(t[0] - p.x), -(t[1] - p.z));
  }

  start() {
    const [a, b] = this.c.pts;
    this.i = 0;
    return { x: a[0], z: a[1], y: land.height(a[0], a[1]), yaw: Math.atan2(-(b[0] - a[0]), -(b[1] - a[1])) };
  }
}
