import { clamp } from '../core/MathUtil';

/** 셀 속성 비트 */
export const NF = {
  ANCHAE: 1,
  GIBANG: 2,
  PIMATGOL: 4,
  GWANA: 8,
  ROAD: 16,
  STREAM: 32,
  OUTSIDE: 64,
  MARKET: 128,
} as const;

/**
 * 1m 격자 내비게이션 (1000×1000). 장애물은 겹침 횟수로 관리해 파괴물 제거 시 되돌릴 수 있습니다.
 * A*: 타입 배열 + 스탬프(초기화 생략) + 이진 힙, 8방향 octile, 모서리 끼어들기 금지, 문자열 당기기 평활화.
 */
interface NavLayer {
  minX: number;
  minZ: number;
  block: Uint8Array;
  flags: Uint8Array;
  cost: Uint8Array;
  wide: Uint8Array;
  wideDirty: boolean;
  active: boolean;
}

export class NavGrid {
  readonly W: number;
  minX: number;
  minZ: number;
  block: Uint8Array;
  flags: Uint8Array;
  /** 셀 비용 ×10 (10 = 기본) */
  cost: Uint8Array;
  private wide: Uint8Array;
  private wideDirty = true;
  /** M4: 층 0 = 한양 상세 구역, 층 1 = 플레이어 둘레 들판 창 (같은 크기, 원점만 옮김) */
  private layers: NavLayer[] = [];
  private cur = 0;
  private locked = false;
  private g: Float32Array;
  private parent: Int32Array;
  private stamp: Uint32Array;
  private closed: Uint32Array;
  private gen = 1;
  private heap: Int32Array;
  private heapF: Float32Array;
  private heapN = 0;
  /** 이번 프레임에 길 찾기에 쓴 횟수와 시간 */
  private searches = 0;
  private searchMs = 0;
  /** 이번 프레임 몫의 길 찾기를 다 썼나 (다음 생각할 때 다시 시도) */
  get busy(): boolean {
    return this.searches > 6 || this.searchMs > 2.5;
  }
  beginFrame(): void {
    this.searches = 0;
    this.searchMs = 0;
  }

  constructor(size = 1000, minX = -500, minZ = -500) {
    this.W = size;
    this.minX = minX;
    this.minZ = minZ;
    const n = size * size;
    this.block = new Uint8Array(n);
    this.flags = new Uint8Array(n);
    this.cost = new Uint8Array(n).fill(13);
    this.wide = new Uint8Array(n);
    this.g = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.heap = new Int32Array(262144);
    this.heapF = new Float32Array(262144);
    this.layers.push({ minX, minZ, block: this.block, flags: this.flags, cost: this.cost, wide: this.wide, wideDirty: true, active: true });
  }

  /** 들판 층 만들기 (한 번) */
  enableField(): void {
    if (this.layers.length > 1) return;
    const n = this.W * this.W;
    this.layers.push({ minX: 1e7, minZ: 1e7, block: new Uint8Array(n), flags: new Uint8Array(n), cost: new Uint8Array(n).fill(13), wide: new Uint8Array(n), wideDirty: true, active: false });
  }
  /** 들판 층 원점 옮기고 비우기 */
  relocateField(minX: number, minZ: number): void {
    this.enableField();
    const L = this.layers[1];
    this.useLayer(1);
    L.minX = this.minX = minX;
    L.minZ = this.minZ = minZ;
    L.block.fill(0);
    L.flags.fill(0);
    L.cost.fill(13);
    L.wideDirty = this.wideDirty = true;
    L.active = true;
  }
  get fieldOrigin(): { x: number; z: number; active: boolean } {
    const L = this.layers[1];
    return L ? { x: L.minX, z: L.minZ, active: L.active } : { x: 0, z: 0, active: false };
  }
  private useLayer(k: number): void {
    if (k === this.cur) return;
    const o = this.layers[this.cur];
    o.wideDirty = this.wideDirty;
    const L = this.layers[k];
    this.cur = k;
    this.minX = L.minX;
    this.minZ = L.minZ;
    this.block = L.block;
    this.flags = L.flags;
    this.cost = L.cost;
    this.wide = L.wide;
    this.wideDirty = L.wideDirty;
  }
  /** 좌표에 맞는 층을 고름 (한양 상세 구역 안 = 층 0) */
  private sel(x: number, z: number): void {
    if (this.locked || this.layers.length < 2) return;
    const L0 = this.layers[0];
    const inH = x >= L0.minX && x < L0.minX + this.W && z >= L0.minZ && z < L0.minZ + this.W;
    this.useLayer(inH ? 0 : 1);
  }

  idx(x: number, z: number): number {
    const ix = Math.floor(x - this.minX), iz = Math.floor(z - this.minZ);
    if (ix < 0 || iz < 0 || ix >= this.W || iz >= this.W) return -1;
    return iz * this.W + ix;
  }
  cx(i: number): number {
    return (i % this.W) + this.minX + 0.5;
  }
  cz(i: number): number {
    return Math.floor(i / this.W) + this.minZ + 0.5;
  }

  walkable(x: number, z: number, wide = false): boolean {
    this.sel(x, z);
    const i = this.idx(x, z);
    if (i < 0) return false;
    if (wide) {
      this.ensureWide();
      return this.wide[i] === 0;
    }
    return this.block[i] === 0;
  }

  flagAt(x: number, z: number): number {
    this.sel(x, z);
    const i = this.idx(x, z);
    return i < 0 ? 0 : this.flags[i];
  }

  /** 회전 사각형 래스터화. delta=+1 막기, -1 해제 */
  markOBB(cx: number, cz: number, hw: number, hd: number, rot: number, inflate: number, delta: 1 | -1): void {
    this.sel(cx, cz);
    const c = Math.cos(rot), s = Math.sin(rot);
    const ew = hw + inflate, ed = hd + inflate;
    const rx = Math.abs(c) * ew + Math.abs(s) * ed;
    const rz = Math.abs(s) * ew + Math.abs(c) * ed;
    const x0 = Math.floor(cx - rx), x1 = Math.ceil(cx + rx);
    const z0 = Math.floor(cz - rz), z1 = Math.ceil(cz + rz);
    for (let z = z0; z < z1; z++) {
      for (let x = x0; x < x1; x++) {
        const px = x + 0.5 - cx, pz = z + 0.5 - cz;
        const lx = px * c - pz * s;
        const lz = px * s + pz * c;
        if (Math.abs(lx) > ew || Math.abs(lz) > ed) continue;
        const i = this.idx(x + 0.5, z + 0.5);
        if (i < 0) continue;
        if (delta > 0) this.block[i] = Math.min(255, this.block[i] + 1);
        else if (this.block[i] > 0) this.block[i]--;
      }
    }
    this.wideDirty = true;
  }

  markRect(x0: number, z0: number, x1: number, z1: number, delta: 1 | -1): void {
    this.markOBB((x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (z1 - z0) / 2, 0, 0, delta);
  }

  setFlagOBB(cx: number, cz: number, hw: number, hd: number, rot: number, flag: number): void {
    this.sel(cx, cz);
    const c = Math.cos(rot), s = Math.sin(rot);
    const rx = Math.abs(c) * hw + Math.abs(s) * hd;
    const rz = Math.abs(s) * hw + Math.abs(c) * hd;
    for (let z = Math.floor(cz - rz); z < Math.ceil(cz + rz); z++) {
      for (let x = Math.floor(cx - rx); x < Math.ceil(cx + rx); x++) {
        const px = x + 0.5 - cx, pz = z + 0.5 - cz;
        if (Math.abs(px * c - pz * s) > hw || Math.abs(px * s + pz * c) > hd) continue;
        const i = this.idx(x + 0.5, z + 0.5);
        if (i >= 0) this.flags[i] |= flag;
      }
    }
  }

  /** 선분 주변 셀 비용 설정 (도로=싸게) */
  costLine(ax: number, az: number, bx: number, bz: number, width: number, cost: number, flag = 0): void {
    this.sel(ax, az);
    const len = Math.hypot(bx - ax, bz - az);
    const steps = Math.ceil(len);
    const px = -(bz - az) / len, pz = (bx - ax) / len;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      for (let w = -width / 2; w <= width / 2; w += 0.7) {
        const j = this.idx(x + px * w, z + pz * w);
        if (j < 0) continue;
        this.cost[j] = Math.min(this.cost[j], cost);
        this.flags[j] |= flag;
      }
    }
  }

  private ensureWide(): void {
    if (!this.wideDirty) return;
    this.wideDirty = false;
    const W = this.W, b = this.block, w = this.wide;
    for (let z = 0; z < W; z++) {
      for (let x = 0; x < W; x++) {
        const i = z * W + x;
        let v = b[i];
        if (!v) {
          if (x > 0 && b[i - 1]) v = 1;
          else if (x < W - 1 && b[i + 1]) v = 1;
          else if (z > 0 && b[i - W]) v = 1;
          else if (z < W - 1 && b[i + W]) v = 1;
        }
        w[i] = v ? 1 : 0;
      }
    }
  }

  /** r 반경 안의 가장 가까운 통행 셀 중심 */
  nearestWalkable(x: number, z: number, r = 8, wide = false): { x: number; z: number } | null {
    if (this.walkable(x, z, wide)) return { x, z };
    for (let rad = 1; rad <= r; rad++) {
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const px = x + Math.cos(ang) * rad, pz = z + Math.sin(ang) * rad;
        if (this.walkable(px, pz, wide)) return { x: Math.floor(px) + 0.5, z: Math.floor(pz) + 0.5 };
      }
    }
    return null;
  }

  /** 두 점 사이를 막힘 없이 걸을 수 있는지 (반 셀 간격 표본) */
  lineWalkable(ax: number, az: number, bx: number, bz: number, wide = false): boolean {
    const len = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(len / 0.45));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (!this.walkable(ax + (bx - ax) * t, az + (bz - az) * t, wide)) return false;
    }
    return true;
  }

  private push(i: number, f: number): void {
    if (this.heapN >= this.heap.length) return;
    let k = this.heapN++;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (this.heapF[p] <= f) break;
      this.heap[k] = this.heap[p];
      this.heapF[k] = this.heapF[p];
      k = p;
    }
    this.heap[k] = i;
    this.heapF[k] = f;
  }

  private pop(): number {
    const top = this.heap[0];
    const lastI = this.heap[--this.heapN];
    const lastF = this.heapF[this.heapN];
    let k = 0;
    for (;;) {
      let c = 2 * k + 1;
      if (c >= this.heapN) break;
      if (c + 1 < this.heapN && this.heapF[c + 1] < this.heapF[c]) c++;
      if (this.heapF[c] >= lastF) break;
      this.heap[k] = this.heap[c];
      this.heapF[k] = this.heapF[c];
      k = c;
    }
    this.heap[k] = lastI;
    this.heapF[k] = lastF;
    return top;
  }

  /**
   * 경로 탐색. 결과는 [x0,z0,x1,z1,...] 웨이포인트 (시작점 제외, 목표 포함).
   * 확장 한도 초과 시 목표에 가장 가까웠던 지점까지의 부분 경로.
   */
  findPath(sx: number, sz: number, tx: number, tz: number, opts: { wide?: boolean; maxExpand?: number; avoidFlags?: number } = {}): number[] | null {
    this.sel(sx, sz);
    if (this.layers.length > 1 && this.cur === 1 && !this.layers[1].active) return null;
    this.locked = true;
    const t0 = performance.now();
    try {
      return this.findPathIn(sx, sz, tx, tz, opts);
    } finally {
      this.searchMs += performance.now() - t0;
      this.locked = false;
    }
  }

  private findPathIn(sx: number, sz: number, tx: number, tz: number, opts: { wide?: boolean; maxExpand?: number; avoidFlags?: number }): number[] | null {
    const wide = !!opts.wide;
    if (wide) this.ensureWide();
    const blk = wide ? this.wide : this.block;
    const s0 = this.nearestWalkable(sx, sz, 4, wide);
    const t0 = this.nearestWalkable(tx, tz, 10, wide);
    if (!s0 || !t0) return null;
    const start = this.idx(s0.x, s0.z), goal = this.idx(t0.x, t0.z);
    if (start < 0 || goal < 0) return null;
    this.searches++;
    if (start === goal) return [t0.x, t0.z];
    if (this.lineWalkable(s0.x, s0.z, t0.x, t0.z, wide) && Math.hypot(t0.x - s0.x, t0.z - s0.z) < 60) return [t0.x, t0.z];

    const gen = ++this.gen;
    if (gen > 0xfffffff0) {
      this.stamp.fill(0);
      this.closed.fill(0);
      this.gen = 1;
    }
    const W = this.W;
    const gx = goal % W, gz = Math.floor(goal / W);
    const H = (i: number): number => {
      const dx = Math.abs((i % W) - gx), dz = Math.abs(Math.floor(i / W) - gz);
      return (dx + dz + (1.4142 - 2) * Math.min(dx, dz)) * 1.0;
    };
    this.heapN = 0;
    this.g[start] = 0;
    this.stamp[start] = gen;
    this.parent[start] = -1;
    this.push(start, H(start));
    const maxExpand = opts.maxExpand ?? 24000;
    const avoid = opts.avoidFlags ?? 0;
    let expanded = 0;
    let best = start, bestH = H(start);
    let found = false;
    while (this.heapN > 0) {
      const cur = this.pop();
      if (this.closed[cur] === gen) continue;
      this.closed[cur] = gen;
      if (cur === goal) {
        found = true;
        break;
      }
      const hcur = H(cur);
      if (hcur < bestH) {
        bestH = hcur;
        best = cur;
      }
      if (++expanded > maxExpand) break;
      const cx = cur % W, cz = Math.floor(cur / W);
      const gcur = this.g[cur];
      for (let dz = -1; dz <= 1; dz++) {
        const nz = cz + dz;
        if (nz < 0 || nz >= W) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= W) continue;
          const ni = nz * W + nx;
          if (blk[ni] || this.closed[ni] === gen) continue;
          if (dx && dz && (blk[cz * W + nx] || blk[nz * W + cx])) continue;
          let step = (dx && dz ? 1.4142 : 1) * this.cost[ni] * 0.1;
          if (avoid && this.flags[ni] & avoid) step += 6;
          const ng = gcur + step;
          if (this.stamp[ni] !== gen || ng < this.g[ni]) {
            this.stamp[ni] = gen;
            this.g[ni] = ng;
            this.parent[ni] = cur;
            this.push(ni, ng + H(ni));
          }
        }
      }
    }
    const end = found ? goal : best;
    if (end === start) return null;
    // 역추적
    const cells: number[] = [];
    for (let c = end; c !== -1 && cells.length < 6000; c = this.parent[c]) cells.push(c);
    cells.reverse();
    // 문자열 당기기
    const out: number[] = [];
    let ax = s0.x, az = s0.z;
    let k = 0;
    while (k < cells.length - 1) {
      let far = k + 1;
      const limit = Math.min(cells.length - 1, k + 48);
      for (let j = limit; j > k + 1; j--) {
        if (this.lineWalkable(ax, az, this.cx(cells[j]), this.cz(cells[j]), wide)) {
          far = j;
          break;
        }
      }
      ax = this.cx(cells[far]);
      az = this.cz(cells[far]);
      out.push(ax, az);
      k = far;
    }
    if (found) {
      out[out.length - 2] = t0.x;
      out[out.length - 1] = t0.z;
    }
    return out;
  }

  /** 디버그 표시용: 주변 막힘 셀 목록 */
  sampleBlocked(x: number, z: number, r: number): number[] {
    this.sel(x, z);
    const out: number[] = [];
    const x0 = Math.floor(clamp(x - r, this.minX, this.minX + this.W - 1)), x1 = Math.floor(clamp(x + r, this.minX, this.minX + this.W - 1));
    const z0 = Math.floor(clamp(z - r, this.minZ, this.minZ + this.W - 1)), z1 = Math.floor(clamp(z + r, this.minZ, this.minZ + this.W - 1));
    for (let zz = z0; zz <= z1; zz++) for (let xx = x0; xx <= x1; xx++) if (!this.walkable(xx + 0.5, zz + 0.5)) out.push(xx + 0.5, zz + 0.5);
    return out;
  }
}
