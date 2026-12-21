import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import { G } from '../engine/PhysicsWorld';

const _o = new THREE.Vector3();
const _down = new THREE.Vector3(0, -1, 0);
const CELL = 1.0;
const MAX_CELLS = 140;

/**
 * 실제 충돌체를 내려다보며 그 자리에서 만든 작은 격자로 길을 찾음.
 * 길찾기 격자에 표시되지 않은 담·집 모퉁이도 돌아갈 수 있게 합니다.
 * 돌려주는 값: 모퉁이 점들 (출발점 제외, 도착점 포함) 또는 null.
 */
export function planAround(ctx: GameContext, fx: number, fz: number, tx: number, tz: number, clearance = 1, pad = 45, maxCells = MAX_CELLS): { x: number; z: number }[] | null {
  let x0 = Math.min(fx, tx) - pad, x1 = Math.max(fx, tx) + pad;
  let z0 = Math.min(fz, tz) - pad, z1 = Math.max(fz, tz) + pad;
  // 너무 넓으면 출발점 쪽으로 잘라냄
  const span = maxCells * CELL;
  if (x1 - x0 > span) {
    const c = Math.max(x0 + span / 2, Math.min(x1 - span / 2, fx + Math.sign(tx - fx) * (span / 2 - pad)));
    x0 = c - span / 2;
    x1 = c + span / 2;
  }
  if (z1 - z0 > span) {
    const c = Math.max(z0 + span / 2, Math.min(z1 - span / 2, fz + Math.sign(tz - fz) * (span / 2 - pad)));
    z0 = c - span / 2;
    z1 = c + span / 2;
  }
  const W = Math.ceil((x1 - x0) / CELL), H = Math.ceil((z1 - z0) / CELL);
  const solid = new Uint8Array(W * H);
  const phys = ctx.physics;
  const baseY = ctx.world.surfaceY(fx, fz, 999);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const x = x0 + (i + 0.5) * CELL, z = z0 + (j + 0.5) * CELL;
      const gy = ctx.world.surfaceY(x, z, baseY + 10);
      // 물·벼랑은 막힘
      const wy = ctx.terrain.waterAt(x, z);
      if (wy !== null && gy < wy - 0.6) {
        solid[j * W + i] = 1;
        continue;
      }
      _o.set(x, gy + 4.5, z);
      const d = phys.rayDist(_o, _down, 4.5, G.STATIC | G.GATE);
      if (d < 4.5 && gy + 4.5 - d > gy + 0.45) solid[j * W + i] = 1;
    }
  // 몸 너비만큼 막힘을 부풀림
  const blocked = new Uint8Array(W * H);
  const r = Math.max(0, Math.floor(clearance / CELL));
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      if (!solid[j * W + i]) continue;
      for (let dj = -r; dj <= r; dj++)
        for (let di = -r; di <= r; di++) {
          const a = i + di, b = j + dj;
          if (a >= 0 && b >= 0 && a < W && b < H) blocked[b * W + a] = 1;
        }
    }
  const cell = (x: number, z: number): [number, number] => [
    Math.max(0, Math.min(W - 1, Math.floor((x - x0) / CELL))),
    Math.max(0, Math.min(H - 1, Math.floor((z - z0) / CELL))),
  ];
  const free = (ci: number, cj: number, rad: number): number => {
    for (let k = 0; k <= rad; k++)
      for (let dj = -k; dj <= k; dj++)
        for (let di = -k; di <= k; di++) {
          const a = ci + di, b = cj + dj;
          if (a >= 0 && b >= 0 && a < W && b < H && !blocked[b * W + a]) return b * W + a;
        }
    return -1;
  };
  const [si, sj] = cell(fx, fz);
  const [gi, gj] = cell(tx, tz);
  const s = free(si, sj, 3);
  const g = free(gi, gj, 6);
  if (s < 0 || g < 0) return null;
  // A* (8방향)
  const N = W * H;
  const gScore = new Float32Array(N).fill(Infinity);
  const came = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const fScore = new Float32Array(N).fill(Infinity);
  // 이진 힙 (fScore 기준)
  const heap: number[] = [];
  const push = (n: number): void => {
    heap.push(n);
    let k = heap.length - 1;
    while (k > 0) {
      const pa = (k - 1) >> 1;
      if (fScore[heap[pa]] <= fScore[heap[k]]) break;
      [heap[pa], heap[k]] = [heap[k], heap[pa]];
      k = pa;
    }
  };
  const pop = (): number => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < heap.length && fScore[heap[l]] < fScore[heap[m]]) m = l;
        if (r < heap.length && fScore[heap[r]] < fScore[heap[m]]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  const gx = g % W, gz = Math.floor(g / W);
  const h = (n: number): number => Math.hypot((n % W) - gx, Math.floor(n / W) - gz);
  gScore[s] = 0;
  fScore[s] = h(s);
  push(s);
  let found = false;
  let guard = 0;
  while (heap.length && guard++ < 200000) {
    const cur = pop();
    if (cur === g) {
      found = true;
      break;
    }
    if (closed[cur]) continue;
    closed[cur] = 1;
    const ci = cur % W, cj = Math.floor(cur / W);
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const a = ci + di, b = cj + dj;
        if (a < 0 || b < 0 || a >= W || b >= H) continue;
        const nb = b * W + a;
        if (blocked[nb] || closed[nb]) continue;
        // 대각선은 양옆이 트여야
        if (di && dj && (blocked[cj * W + a] || blocked[b * W + ci])) continue;
        const ng = gScore[cur] + (di && dj ? 1.414 : 1);
        if (ng < gScore[nb]) {
          gScore[nb] = ng;
          fScore[nb] = ng + h(nb);
          came[nb] = cur;
          push(nb);
        }
      }
  }
  if (!found) return null;
  const cells: number[] = [];
  for (let n = g; n >= 0; n = came[n]) cells.push(n);
  cells.reverse();
  // 격자 위 직선으로 볼 수 있는 점은 건너뜀 (모퉁이만 남김)
  const sees = (a: number, b: number): boolean => {
    let ax = a % W, az = Math.floor(a / W);
    const bx = b % W, bz = Math.floor(b / W);
    const dx = Math.abs(bx - ax), dz = Math.abs(bz - az);
    const sx = ax < bx ? 1 : -1, sz = az < bz ? 1 : -1;
    let err = dx - dz;
    for (;;) {
      if (blocked[az * W + ax]) return false;
      if (ax === bx && az === bz) return true;
      const e2 = 2 * err;
      if (e2 > -dz) {
        err -= dz;
        ax += sx;
      }
      if (e2 < dx) {
        err += dx;
        az += sz;
      }
    }
  };
  const out: { x: number; z: number }[] = [];
  let anchor = 0;
  for (let k = 2; k < cells.length; k++) {
    if (!sees(cells[anchor], cells[k])) {
      anchor = k - 1;
      out.push(centre(cells[anchor]));
    }
  }
  out.push({ x: tx, z: tz });
  return out;

  function centre(n: number): { x: number; z: number } {
    return { x: x0 + ((n % W) + 0.5) * CELL, z: z0 + (Math.floor(n / W) + 0.5) * CELL };
  }
}
