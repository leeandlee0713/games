import { store } from '../engine/store.js';
import { clamp } from '../engine/math.js';
import { land } from '../world/Land.js';
import { PATHS } from '../play/Path.js';

export const COURSE = {
  goat: { name: '산양길', line: '마을 벼랑에서 거울못까지. 산양이 앞장선다.' },
  blade: { name: '칼등능선', line: '천마봉 어깨에서 칼날 같은 마루를 타고 내려간다.' },
  wall: { name: '천길벽', line: '무영봉 서쪽 벽. 발 디딜 곳보다 허공이 더 많다.' },
};

/** 절벽길 기록. 들머리를 지나면 재기 시작하고, 거울못 가에 닿으면 끝난다 */
export class Runs {
  constructor() {
    this.cur = null;
    this.best = store.get('janseol.best') ?? {};
    this.armed = null;
    this.onStart = null;
    this.onEnd = null;
    this.onClose = null;
    this.seen = new Map();
    this.tick = 0;
  }

  begin(path, pl) {
    this.cur = { path, t: 0, y0: Math.max(pl.p.y, this.armed?.y ?? 0), top: 0, air: 0, close: 0, s: 0, off: 0, calm: 0 };
    this.seen.clear();
    this.onStart?.(path.id);
  }

  cancel() {
    this.cur = null;
    this.armed = null;
  }

  update(dt, pl, solids) {
    const { p } = pl;
    if (!this.cur) {
      if ((this.tick += dt) < 0.1) return;
      this.tick = 0;
      for (const c of PATHS) {
        const q = c.find(p.x, p.z);
        const w = c.at(q.s)[4];
        if (q.s < 9 && q.d < Math.max(14, w * 1.6)) this.armed = { id: c.id, y: p.y, t: 0 };
        else if (this.armed?.id === c.id) {
          this.armed.t += 0.1;
          if (q.s > 12 && q.s < 90 && q.d < 26 && p.y < this.armed.y - 4 && pl.speed > 8) this.begin(c, pl);
          else if (this.armed.t > 7 || q.d > 60) this.armed = null;
        }
      }
      return;
    }
    const r = this.cur;
    r.t += dt;
    r.top = Math.max(r.top, pl.speed);
    if (!pl.ground) r.air = Math.max(r.air, pl.air);
    const q = r.path.find(p.x, p.z);
    r.s = Math.max(r.s, q.s);
    r.k = clamp(r.s / r.path.L);
    r.off = q.d > 90 ? r.off + dt : 0;
    // 바위와 나무, 솟은 벽을 스쳐 지난 순간
    r.calm -= dt;
    if (pl.speed > 17) {
      let n = solids.graze(p, 1.2 + pl.speed * 0.03);
      if (n && this.seen.has(n.id)) n = null;
      if (!n && r.calm < 0 && pl.speed > 21) n = this.wall(pl);
      if (n) {
        if (n.id != null) this.seen.set(n.id, 1);
        r.calm = 2.4;
        r.close++;
        this.onClose?.(r.close, n);
      }
    }
    if (r.off > 5 || r.t > 600) {
      this.cur = null;
      return;
    }
    if (r.s > r.path.L - 14) this.finish(pl);
  }

  /** 나는 길 바로 옆에 머리 위까지 솟은 벽이 있는지 */
  wall(pl) {
    const { p, v } = pl;
    if (pl.ground || pl.air < 0.2) return null;
    const h = Math.hypot(v.x, v.z);
    if (h < 8) return null;
    for (const s of [-1, 1]) {
      const x = p.x - (v.z / h) * s * 3.4;
      const z = p.z + (v.x / h) * s * 3.4;
      if (land.height(x, z) > p.y + 2.6) return { x, y: p.y, z };
    }
    return null;
  }

  finish(pl) {
    const r = this.cur;
    this.cur = null;
    const id = r.path.id;
    const old = this.best[id];
    const now = { t: r.t, top: r.top, air: r.air, close: r.close, drop: r.y0 - pl.p.y };
    const fresh = {};
    const best = { ...(old ?? {}) };
    for (const [k, less] of [['t', true], ['top', false], ['air', false], ['close', false]]) {
      if (best[k] == null || (less ? now[k] < best[k] : now[k] > best[k])) {
        fresh[k] = old?.[k] != null;
        best[k] = now[k];
      }
    }
    best.n = (old?.n ?? 0) + 1;
    this.best[id] = best;
    store.set('janseol.best', this.best);
    this.onEnd?.({ id, ...now, fresh, best, first: !old });
  }
}
