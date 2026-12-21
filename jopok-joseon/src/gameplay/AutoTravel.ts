import type { GameContext } from '../core/GameContext';
import { angleDiff, dampAngle, formatMoney } from '../core/MathUtil';

/** 지도에서 고르는 목적지 */
export interface TravelDest {
  name: string;
  x: number;
  z: number;
}

interface Wp {
  x: number;
  z: number;
  /** walk = 길 따라 걷기, city = 도성 안 (길찾기), ferry = 배 건너기 (다음 점으로 옮겨짐) */
  kind: 'walk' | 'city' | 'ferry';
  fare?: number;
  ferryName?: string;
}

interface Trip {
  dest: TravelDest;
  wps: Wp[];
  i: number;
  bestD: number;
  stuckT: number;
  jumpT: number;
  total: number;
}

const HANYANG_CENTER = { x: -20, z: -250 };

/**
 * 지도에서 고을을 누르면 주인공이 스스로 길을 따라 그리로 감.
 * 큰길(파발로)을 그래프로 묶어 가장 짧은 길을 찾고, 도성 안에서는 길찾기 격자를 씀.
 * 걷는 중이면 달리고, 말 위면 말을 몰아 감. 이동 키를 누르면 멈춤, Enter 는 남은 길을 건너뜀.
 */
export class AutoTravel {
  private trip: Trip | null = null;
  // 큰길 그래프 (처음 쓸 때 만듦)
  private nx: number[] = [];
  private nz: number[] = [];
  private adj: { to: number; w: number; kind: Wp['kind']; fare?: number; name?: string }[][] = [];
  private gates: number[] = [];
  private built = false;
  private resting = false;

  constructor(private ctx: GameContext) {}

  get active(): boolean {
    return !!this.trip;
  }

  get destName(): string | null {
    return this.trip?.dest.name ?? null;
  }

  // ─────────────────────────── 길 그래프 ───────────────────────────

  private build(): void {
    if (this.built) return;
    this.built = true;
    const geo = this.ctx.region?.geo;
    if (!geo) return;
    const add = (x: number, z: number): number => {
      this.nx.push(x);
      this.nz.push(z);
      this.adj.push([]);
      return this.nx.length - 1;
    };
    const link = (a: number, b: number, kind: Wp['kind'], w?: number, fare?: number, name?: string): void => {
      const d = w ?? Math.hypot(this.nx[a] - this.nx[b], this.nz[a] - this.nz[b]);
      this.adj[a].push({ to: b, w: d, kind, fare, name });
      this.adj[b].push({ to: a, w: d, kind, fare, name });
    };
    const roadNodes: number[][] = [];
    for (const r of geo.data.roads) {
      const ids: number[] = [];
      for (let i = 0; i + 1 < r.path.length; i += 2) {
        const id = add(r.path[i], r.path[i + 1]);
        if (ids.length) link(ids[ids.length - 1], id, 'walk');
        ids.push(id);
      }
      roadNodes.push(ids);
      // 도성 문 앞에서 시작하는 길은 성 안을 지나 서로 이어짐
      if (ids.length && geo.inHanyang(this.nx[ids[0]], this.nz[ids[0]], 60)) this.gates.push(ids[0]);
    }
    // 서로 다른 길이 만나는 곳 (120m 안)
    const cell = 200;
    const grid = new Map<string, number[]>();
    for (let i = 0; i < this.nx.length; i++) {
      const k = `${Math.floor(this.nx[i] / cell)},${Math.floor(this.nz[i] / cell)}`;
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
    }
    const roadOf = new Int32Array(this.nx.length);
    roadNodes.forEach((ids, ri) => ids.forEach((id) => (roadOf[id] = ri)));
    for (let i = 0; i < this.nx.length; i++) {
      const cx = Math.floor(this.nx[i] / cell), cz = Math.floor(this.nz[i] / cell);
      for (let dx = -1; dx <= 1; dx++)
        for (let dz = -1; dz <= 1; dz++)
          for (const j of grid.get(`${cx + dx},${cz + dz}`) ?? []) {
            if (j <= i || roadOf[j] === roadOf[i]) continue;
            if (Math.hypot(this.nx[i] - this.nx[j], this.nz[i] - this.nz[j]) < 120) link(i, j, 'walk');
          }
    }
    // 나루: 양쪽을 가까운 길과 이음. 도성 쪽 나루터(노량진·한강진 북쪽)는 성 안 길찾기망에 넣음
    const roadCount = this.nx.length;
    for (const f of geo.data.ferries) {
      const a = add(f.a.x, f.a.z), b = add(f.b.x, f.b.z);
      link(a, b, 'ferry', 600 + Math.hypot(f.a.x - f.b.x, f.a.z - f.b.z), f.fare, f.name);
      for (const side of [a, b]) {
        if (geo.inHanyang(this.nx[side], this.nz[side])) {
          this.gates.push(side);
          continue;
        }
        let n = -1, bd = Infinity;
        for (let i = 0; i < roadCount; i++) {
          const d = Math.hypot(this.nx[i] - this.nx[side], this.nz[i] - this.nz[side]);
          if (d < bd) {
            bd = d;
            n = i;
          }
        }
        if (n >= 0 && bd < 4000) link(side, n, 'walk');
      }
    }
    for (let a = 0; a < this.gates.length; a++)
      for (let b = a + 1; b < this.gates.length; b++) {
        const ga = this.gates[a], gb = this.gates[b];
        link(ga, gb, 'city', Math.hypot(this.nx[ga] - this.nx[gb], this.nz[ga] - this.nz[gb]) * 1.4);
      }
  }

  private nearestNode(x: number, z: number, skip = -1): number {
    let best = -1, bd = Infinity;
    for (let i = 0; i < this.nx.length; i++) {
      if (i === skip) continue;
      const d = (this.nx[i] - x) ** 2 + (this.nz[i] - z) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  /** 두 점 사이 큰길 경로 (노드 번호 + 구간 종류) */
  private route(sx: number, sz: number, tx: number, tz: number): Wp[] | null {
    const geo = this.ctx.region?.geo;
    const n = this.nx.length;
    if (!geo || !n) return null;
    const S = n, T = n + 1;
    const extra: { from: number; to: number; w: number; kind: Wp['kind'] }[] = [];
    const startIn = geo.inHanyang(sx, sz);
    const destIn = geo.inHanyang(tx, tz);
    if (startIn) for (const g of this.gates) extra.push({ from: S, to: g, w: Math.hypot(this.nx[g] - sx, this.nz[g] - sz) * 1.4, kind: 'city' });
    else {
      const a = this.nearestNode(sx, sz);
      extra.push({ from: S, to: a, w: Math.hypot(this.nx[a] - sx, this.nz[a] - sz), kind: 'walk' });
    }
    if (destIn) for (const g of this.gates) extra.push({ from: g, to: T, w: Math.hypot(this.nx[g] - tx, this.nz[g] - tz) * 1.4, kind: 'city' });
    else {
      const b = this.nearestNode(tx, tz);
      extra.push({ from: b, to: T, w: Math.hypot(this.nx[b] - tx, this.nz[b] - tz), kind: 'walk' });
    }
    // 다익스트라 (노드 수 수천 개라 단순 배열 힙으로 충분)
    const dist = new Float64Array(n + 2).fill(Infinity);
    const prev = new Int32Array(n + 2).fill(-1);
    const prevKind: (Wp['kind'] | undefined)[] = new Array(n + 2);
    const prevFare: (number | undefined)[] = new Array(n + 2);
    const prevName: (string | undefined)[] = new Array(n + 2);
    const heap: [number, number][] = [[0, S]];
    dist[S] = 0;
    const edges = (u: number): { to: number; w: number; kind: Wp['kind']; fare?: number; name?: string }[] => {
      const out = u < n ? this.adj[u].slice() : [];
      for (const e of extra) if (e.from === u) out.push({ to: e.to, w: e.w, kind: e.kind });
      return out;
    };
    while (heap.length) {
      let bi = 0;
      for (let i = 1; i < heap.length; i++) if (heap[i][0] < heap[bi][0]) bi = i;
      const [d, u] = heap[bi];
      heap[bi] = heap[heap.length - 1];
      heap.pop();
      if (d > dist[u]) continue;
      if (u === T) break;
      for (const e of edges(u)) {
        const nd = d + e.w;
        if (nd < dist[e.to]) {
          dist[e.to] = nd;
          prev[e.to] = u;
          prevKind[e.to] = e.kind;
          prevFare[e.to] = e.fare;
          prevName[e.to] = e.name;
          heap.push([nd, e.to]);
        }
      }
    }
    if (!isFinite(dist[T])) return null;
    const out: Wp[] = [];
    for (let v = T; v !== S && v >= 0; v = prev[v]) {
      const x = v === T ? tx : this.nx[v], z = v === T ? tz : this.nz[v];
      out.push({ x, z, kind: prevKind[v] ?? 'walk', fare: prevFare[v], ferryName: prevName[v] });
    }
    return out.reverse();
  }

  // ─────────────────────────── 시작·멈춤 ───────────────────────────

  /** 목적지로 자동 이동 시작. 실패하면 이유를 알림 */
  start(dest: TravelDest): boolean {
    const ctx = this.ctx;
    const p = ctx.player.actor.pos;
    if (ctx.prison.jailed || ctx.player.actor.dead) return false;
    let wps: Wp[] | null;
    const geo = ctx.region?.geo;
    if (!geo) {
      // 팔도 자료가 없으면 도성 안 길찾기만
      wps = [{ x: dest.x, z: dest.z, kind: 'city' }];
    } else if (geo.inHanyang(p.x, p.z) && geo.inHanyang(dest.x, dest.z)) {
      wps = [{ x: dest.x, z: dest.z, kind: 'city' }];
    } else {
      this.build();
      wps = this.route(p.x, p.z, dest.x, dest.z);
    }
    if (!wps || !wps.length) {
      ctx.hud.notify(`${dest.name}(으)로 가는 길을 찾지 못했다`, 'warn', 2.6);
      return false;
    }
    // 제주를 떠나는 배는 도항 공문이 있어야 함 (출륙금지령)
    const leavesJeju = p.z > 27400 && dest.z < 27400;
    if (leavesJeju && !ctx.economy.count('dohang_permit') && !ctx.economy.count('dohang_forged')) {
      ctx.hud.notify('도항 공문이 없으면 제주를 떠날 수 없다 (출륙금지령)', 'warn', 3);
      return false;
    }
    let total = 0;
    let px = p.x, pz = p.z;
    for (const w of wps) {
      total += Math.hypot(w.x - px, w.z - pz);
      px = w.x;
      pz = w.z;
    }
    this.trip = { dest, wps, i: 0, bestD: Infinity, stuckT: 0, jumpT: 0, total };
    this.skipAhead();
    this.expandCity();
    ctx.hud.notify(`${dest.name}(으)로 길을 나선다 — ${this.km(total)}`, 'info', 3);
    return true;
  }

  /** 마지막으로 멈춘 까닭 (디버그용) */
  lastStop = '';

  cancel(msg?: string): void {
    if (!this.trip) return;
    this.lastStop = msg ?? 'done';
    this.trip = null;
    this.ctx.input.virtual.clear();
    this.ctx.hud.setAutoTravel(null);
    if (msg) this.ctx.hud.hint(msg, 2);
  }

  private km(m: number): string {
    return m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`;
  }

  /** 지금 자리보다 앞쪽에 더 가까운 점이 있으면 건너뜀 (길 중간에서 시작할 때) */
  private skipAhead(): void {
    const t = this.trip;
    if (!t) return;
    const p = this.ctx.player.actor.pos;
    let best = t.i, bd = Math.hypot(t.wps[t.i].x - p.x, t.wps[t.i].z - p.z);
    for (let k = t.i + 1; k < Math.min(t.wps.length, t.i + 40); k++) {
      if (t.wps[k].kind !== 'walk') break;
      const d = Math.hypot(t.wps[k].x - p.x, t.wps[k].z - p.z);
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    t.i = best;
  }

  /** 도성 안 구간은 길찾기 격자로 실제 골목 경로를 펼침 */
  private expandCity(): void {
    const t = this.trip;
    if (!t) return;
    const w = t.wps[t.i];
    if (!w || w.kind !== 'city') return;
    const p = this.ctx.player.actor.pos;
    // 성 밖 점이면 성 안 가장 가까운 곳까지 길을 찾고 나머지는 곧장 감
    const nav = this.ctx.nav;
    const cl = (v: number): number => Math.max(-470, Math.min(470, v));
    const inner = nav.nearestWalkable(cl(w.x), cl(w.z), 25) ?? { x: cl(w.x), z: cl(w.z) };
    // 서 있는 칸이 막힌 칸(정자·좌판 옆)일 수 있어 가까운 빈칸에서 시작
    const from = nav.walkable(p.x, p.z) ? { x: p.x, z: p.z } : nav.nearestWalkable(p.x, p.z, 6) ?? { x: p.x, z: p.z };
    const path = nav.findPath(from.x, from.z, inner.x, inner.z, { maxExpand: 400000 });
    const pts: Wp[] = [];
    if (path && path.length >= 4) {
      // 4칸마다 한 점 (너무 촘촘하면 흔들림)
      for (let k = 0; k + 1 < path.length; k += 8) pts.push({ x: path[k], z: path[k + 1], kind: 'walk' });
    }
    pts.push({ x: w.x, z: w.z, kind: 'walk' });
    t.wps.splice(t.i, 1, ...pts);
  }

  // ─────────────────────────── 매 프레임 ───────────────────────────

  update(dt: number): void {
    const t = this.trip;
    const ctx = this.ctx;
    const inp = ctx.input;
    inp.virtual.clear();
    if (!t) return;
    // 손으로 움직이면 자동 이동을 멈춤
    for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) {
      if (inp.rawPressed(k)) {
        this.cancel('자동 이동을 멈췄다');
        return;
      }
    }
    if (ctx.player.actor.dead || ctx.prison.jailed) return this.cancel();
    if (ctx.hud.modalOpen || ctx.hud.minigameOpen || ctx.player.busy) return;
    if (inp.rawPressed('Enter') || inp.rawPressed('NumpadEnter')) return this.skip();
    if (ctx.wanted.level > 0 && !ctx.vehicles.active) {
      // 쫓기는 중엔 스스로 판단하도록 멈춤
      this.cancel('쫓기는 몸이라 자동 이동을 멈췄다');
      return;
    }
    const p = ctx.player.actor.pos;
    let w = t.wps[t.i];
    if (!w) return this.arrive();
    if (w.kind === 'ferry') {
      this.crossFerry(w);
      return;
    }
    if (w.kind === 'city') {
      this.expandCity();
      w = t.wps[t.i];
    }
    const riding = !!ctx.vehicles.active;
    const reach = riding ? 9 : 4.5;
    let d = Math.hypot(w.x - p.x, w.z - p.z);
    while (d < reach) {
      t.i++;
      t.bestD = Infinity;
      t.stuckT = 0;
      w = t.wps[t.i];
      if (!w) return this.arrive();
      if (w.kind !== 'walk') return;
      d = Math.hypot(w.x - p.x, w.z - p.z);
    }
    // 막힘: 2.5초간 가까워지지 않으면 뛰어넘기, 8초면 다음 점으로 옮김
    if (d < t.bestD - 0.8) {
      t.bestD = d;
      t.stuckT = 0;
    } else t.stuckT += dt;
    if (t.stuckT > 2.5 && t.jumpT <= 0) t.jumpT = 0.35;
    if (t.stuckT > 5.5) {
      t.stuckT = 0;
      t.bestD = Infinity;
      if (riding) ctx.vehicles.exit(true);
      const nw = t.wps[Math.min(t.wps.length - 1, t.i + 1)];
      const spot = ctx.nav.nearestWalkable(nw.x, nw.z, 6) ?? nw;
      if (ctx.region) ctx.region.teleport(spot.x, spot.z);
      else ctx.player.teleport(spot.x, spot.z);
      t.i = Math.min(t.wps.length - 1, t.i + 1);
      return;
    }
    t.jumpT -= dt;
    const want = Math.atan2(w.x - p.x, w.z - p.z);
    const v = inp.virtual;
    if (riding) {
      const veh = ctx.vehicles.active!;
      const diff = angleDiff(veh.yaw, want);
      if (diff > 0.06) v.add('KeyA');
      else if (diff < -0.06) v.add('KeyD');
      v.add('KeyW'); // 서 있는 말은 돌지 못하니 늘 앞으로 가며 돎
      if (Math.abs(diff) < 0.4 && veh.stamina > 0.35) v.add('ShiftLeft');
    } else {
      // 카메라를 가는 쪽으로 돌리고 앞으로 달림
      ctx.camera.yaw = dampAngle(ctx.camera.yaw, want, 5, dt);
      v.add('KeyW');
      // 막히면 옆걸음으로 비켜 봄 (1초마다 방향을 바꿈)
      if (t.stuckT > 2.5) v.add(Math.floor(t.stuckT) % 2 ? 'KeyA' : 'KeyD');
      // 기력이 바닥나면 걷다가 넉넉히 차면 다시 달림
      const st = ctx.player.stamina;
      if (st < 8) this.resting = true;
      else if (st > 70) this.resting = false;
      if (!this.resting) v.add('ShiftLeft');
      if (t.jumpT > 0) v.add('Space');
    }
    // 남은 거리
    let rest = d;
    for (let k = t.i + 1; k < t.wps.length; k++) rest += Math.hypot(t.wps[k].x - t.wps[k - 1].x, t.wps[k].z - t.wps[k - 1].z);
    ctx.hud.setAutoTravel(`${t.dest.name}(으)로 가는 중 · ${this.km(rest)} 남음`, 'W A S D: 멈춤 · Enter: 건너뛰기');
  }

  private crossFerry(w: Wp): void {
    const ctx = this.ctx;
    const t = this.trip!;
    const next = t.wps[t.i + 1] ?? w;
    const fare = w.fare ?? 0;
    if (ctx.player.money < fare) {
      this.cancel(`뱃삯 ${formatMoney(fare)}이 모자란다`);
      return;
    }
    if (fare) ctx.player.addMoney(-fare);
    if (ctx.vehicles.active) ctx.vehicles.exit(true);
    t.i++;
    ctx.region?.travel(w.ferryName ?? '나루', '사공이 배를 띄운다…', 2.2, () => {
      const spot = ctx.nav.nearestWalkable(w.x, w.z, 8) ?? w;
      ctx.region!.teleport(spot.x, spot.z);
    });
    void next;
  }

  /** Enter: 남은 길을 시간만 흘려 건너뜀 */
  private skip(): void {
    const ctx = this.ctx;
    const t = this.trip;
    if (!t) return;
    const p = ctx.player.actor.pos;
    let rest = 0, px = p.x, pz = p.z;
    for (let k = t.i; k < t.wps.length; k++) {
      rest += Math.hypot(t.wps[k].x - px, t.wps[k].z - pz);
      px = t.wps[k].x;
      pz = t.wps[k].z;
    }
    const dest = t.dest;
    this.cancel();
    // 걸음으로 하루 45km 남짓 (지도 축척 15배)
    const hours = Math.max(1, Math.round((rest * 15) / 1000 / 45));
    const land = (): void => {
      const spot = ctx.nav.nearestWalkable(dest.x, dest.z, 12) ?? dest;
      if (ctx.region) ctx.region.teleport(spot.x, spot.z);
      else ctx.player.teleport(spot.x, spot.z);
      ctx.time.jumpToHour((ctx.time.hour + hours) % 24);
    };
    if (ctx.region) ctx.region.travel(`→ ${dest.name}`, `길을 재촉한다… (${hours}시간)`, 2.6, land);
    else land();
  }

  private arrive(): void {
    const name = this.trip?.dest.name ?? '';
    this.cancel();
    this.ctx.hud.notify(`${name}에 닿았다`, 'seal', 3);
  }
}

export { HANYANG_CENTER };
