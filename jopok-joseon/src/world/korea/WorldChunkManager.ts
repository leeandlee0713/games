import { makeWater } from '../../engine/Water';
import { freezeChildren } from '../../engine/MeshTools';
import { WEBGPU_BUILD } from '../../engine/RendererAdapter';
import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '../../engine/PhysicsWorld';
import type { IAssetRegistry } from '../../engine/assets/IAssetProvider';
import { enableSeasonShading, pal } from '../../engine/assets/procedural/Materials';
import { hexToRgb, smoothstep } from '../../core/MathUtil';
import type { NavGrid } from '../NavGrid';
import type { HanyangWorld } from '../HanyangWorld';
import { HY_HALF } from '../HanyangScale';
import { KoreaGeo, vnoise } from './KoreaGeo';
import { Placer } from './Placer';
import { buildChunkContent, type ChunkSpawnInfo } from './ChunkContent';

export const CHUNK = 250;
const NEAR_CELL = 2.5;
const FAR_CELL = 12.5;
const NEAR_R = 1;
const CONTENT_R = 2;
const FAR_R = 4;
/** 한 프레임에 땅 조각을 짓는 데 쓰는 시간 (ms) */
const STEP_MS = 2.5;
/** 한양 상세 구역의 반폭 (청크 수) */
const CITY = Math.round(HY_HALF / CHUNK);

interface Chunk {
  i: number;
  j: number;
  lod: 0 | 1;
  mesh: THREE.Mesh | null;
  water: THREE.Mesh[];
  roads: THREE.Mesh | null;
  collider: RAPIER.Collider | null;
  /** 근거리: 정점 높이와 (얼음 판정용) 강 수위 */
  heights: Float32Array | null;
  riverLv: Float32Array | null;
  /** 들판 내비 막힘 (물·벼랑) */
  navRects: number[];
  content: Placer | null;
  contentNav: boolean;
  spawn: ChunkSpawnInfo | null;
}

const _c = new THREE.Color();

/**
 * 팔도 지형 청크 관리: 플레이어 둘레 3×3 은 2.5m 정밀 지형 + Rapier 높이장, 9×9 는 12.5m 원경.
 * 5×5 안에는 마을·나무·주막·역참 같은 배치물을 깔고 벗어나면 걷어냅니다.
 */
export class WorldChunkManager {
  readonly group = new THREE.Group();
  private chunks = new Map<number, Chunk>();
  private material: THREE.MeshStandardMaterial;
  private roadMat: THREE.MeshStandardMaterial;
  private riverMat: THREE.MeshStandardMaterial;
  private seaMat: THREE.MeshStandardMaterial;
  private iceMat: THREE.MeshStandardMaterial;
  private queue: { i: number; j: number; lod: 0 | 1 }[] = [];
  /** 지금 짓고 있는 조각 (여러 프레임에 나눠 지음) */
  private job: Generator<void> | null = null;
  private centerI = 1e9;
  private centerJ = 1e9;
  private frozen = false;
  private navOrigin = { i: 1e9, j: 1e9 };
  /** 높이장 정점 순서 (한양 지형이 찾은 것과 같게) */
  hfTransposed = false;
  enabled = true;
  stats = { near: 0, far: 0, content: 0, built: 0, ms: 0 };
  onContent: ((p: Placer, i: number, j: number, add: boolean) => void) | null = null;

  constructor(
    readonly geo: KoreaGeo,
    private physics: PhysicsWorld,
    private assets: IAssetRegistry,
    private nav: NavGrid,
    private world: HanyangWorld,
  ) {
    this.group.name = 'korea_chunks';
    freezeChildren(this.group);
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, metalness: 0 });
    this.roadMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    enableSeasonShading(this.material, { surface: 'ground' });
    enableSeasonShading(this.roadMat, { surface: 'road' });
    const mk = (c: string, o: number): THREE.MeshStandardMaterial =>
      new THREE.MeshStandardMaterial({ color: new THREE.Color(c), roughness: 0.18, metalness: 0.1, transparent: true, opacity: o, depthWrite: false });
    this.riverMat = WEBGPU_BUILD ? mk(pal('river', '#587d86'), 0.88) : makeWater({ deep: '#17394a', shallow: '#5d8078', wave: 0.95 });
    this.seaMat = WEBGPU_BUILD ? mk('#3f6a7a', 0.92) : makeWater({ deep: '#0d3346', shallow: '#4f8f8c', wave: 1.7, sea: true });
    this.iceMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#dfe9ef'), roughness: 0.35, metalness: 0.05, transparent: true, opacity: 0.97 });
    nav.enableField();
  }

  private key(i: number, j: number): number {
    return (i + 1000) * 2048 + (j + 1000);
  }
  /** 한양 상세 구역이 덮는 청크 (지형을 만들지 않음) */
  private inSlice(i: number, j: number): boolean {
    return i >= -CITY && i < CITY && j >= -CITY && j < CITY;
  }

  // ───────────────────────── 갱신 ─────────────────────────

  update(px: number, pz: number): void {
    if (!this.enabled) return;
    const ci = Math.floor(px / CHUNK), cj = Math.floor(pz / CHUNK);
    if (ci !== this.centerI || cj !== this.centerJ) {
      this.centerI = ci;
      this.centerJ = cj;
      this.schedule();
    }
    // 프레임마다 정한 시간만큼만 지음
    const t0 = performance.now();
    while (performance.now() - t0 < STEP_MS) {
      const q = this.job ? null : this.queue.shift();
      if (q) this.job = this.steps(q.i, q.j, q.lod);
      if (!this.job) break;
      if (this.job.next().done) this.job = null;
    }
    this.stats.ms = performance.now() - t0;
    this.updateNavWindow(px, pz);
  }

  /** 순간 이동 직후: 발밑 청크를 곧바로 만듦 */
  ensureNear(x: number, z: number): void {
    const ci = Math.floor(x / CHUNK), cj = Math.floor(z / CHUNK);
    this.centerI = ci;
    this.centerJ = cj;
    this.schedule();
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) this.build(ci + di, cj + dj, 0);
    this.queue = this.queue.filter((q) => q.lod !== 0 || Math.max(Math.abs(q.i - ci), Math.abs(q.j - cj)) > 1);
    this.updateNavWindow(x, z, true);
  }

  private schedule(): void {
    // 짓다 만 조각은 버리고 새 목록에서 다시 고름
    this.job?.return(undefined);
    this.job = null;
    const ci = this.centerI, cj = this.centerJ;
    const want = new Map<number, { i: number; j: number; lod: 0 | 1 }>();
    for (let di = -FAR_R; di <= FAR_R; di++) {
      for (let dj = -FAR_R; dj <= FAR_R; dj++) {
        const i = ci + di, j = cj + dj;
        const d = Math.max(Math.abs(di), Math.abs(dj));
        want.set(this.key(i, j), { i, j, lod: d <= NEAR_R ? 0 : 1 });
      }
    }
    // 내릴 것
    for (const [k, c] of this.chunks) {
      const w = want.get(k);
      if (!w) this.unload(c);
      else {
        if (w.lod === 1 && c.lod === 0) this.downgrade(c);
        const d = Math.max(Math.abs(c.i - ci), Math.abs(c.j - cj));
        if (d > CONTENT_R && c.content) this.dropContent(c);
        if (d > NEAR_R && c.contentNav) this.setContentNav(c, false);
      }
    }
    // 올릴 것 (가까운 순)
    const list: { i: number; j: number; lod: 0 | 1; d: number }[] = [];
    for (const [k, w] of want) {
      const c = this.chunks.get(k);
      const d = Math.max(Math.abs(w.i - ci), Math.abs(w.j - cj));
      if (!c || (!c.mesh && !this.inSlice(w.i, w.j)) || (w.lod === 0 && c.lod === 1) || (d <= CONTENT_R && !c.content && !this.inSlice(w.i, w.j))) list.push({ ...w, d });
      else if (c && d <= NEAR_R && c.content && !c.contentNav) this.setContentNav(c, true);
    }
    list.sort((a, b) => a.d - b.d);
    this.queue = list.map(({ i, j, lod }) => ({ i, j, lod }));
  }

  /** 한 번에 끝까지 지음 (순간 이동 직후) */
  private build(i: number, j: number, lod: 0 | 1): void {
    const s = this.steps(i, j, lod);
    while (!s.next().done);
  }

  private *steps(i: number, j: number, lod: 0 | 1): Generator<void> {
    const k = this.key(i, j);
    let c = this.chunks.get(k);
    const t0 = performance.now();
    if (!c) {
      c = { i, j, lod, mesh: null, water: [], roads: null, collider: null, heights: null, riverLv: null, navRects: [], content: null, contentNav: false, spawn: null };
      this.chunks.set(k, c);
      if (!this.inSlice(i, j)) {
        // 다 짓기 전에 목록이 바뀌면 다시 고르도록, 지을 때까지는 먼 조각으로 적어 둠
        c.lod = 1;
        yield* this.buildTerrain(c, lod);
      }
    } else if ((lod === 0 && c.lod === 1 || !c.mesh) && !this.inSlice(i, j)) yield* this.buildTerrain(c, lod);
    yield;
    const d = Math.max(Math.abs(i - this.centerI), Math.abs(j - this.centerJ));
    if (d <= CONTENT_R && !c.content && !this.inSlice(i, j)) {
      const p = new Placer(this.assets, this.physics, this.world, (x, z) => this.geo.heightAt(x, z));
      try {
        const spawn = buildChunkContent(this.geo, p, i, j, CHUNK);
        yield;
        yield* p.commitSteps(this.group, `chunk_${i}_${j}`);
        c.spawn = spawn;
        c.content = p;
      } finally {
        // 도중에 그만두면 먼저 내놓은 상호작용 등을 거둠
        if (!c.content) p.dispose(null, false);
      }
      c.contentNav = false;
      if (d <= NEAR_R) this.setContentNav(c, true);
      this.onContent?.(p, i, j, true);
    }
    this.stats.built++;
    this.stats.ms = Math.max(this.stats.ms, performance.now() - t0);
  }

  // ───────────────────────── 지형 ─────────────────────────

  private *buildTerrain(c: Chunk, lod: 0 | 1): Generator<void> {
    const geo = this.geo;
    const cell = lod === 0 ? NEAR_CELL : FAR_CELL;
    const n = Math.round(CHUNK / cell);
    const N = n + 1;
    const x0 = c.i * CHUNK, z0 = c.j * CHUNK;
    const H = new Float32Array(N * N); // [xi*N+zi]
    const lv = lod === 0 ? new Float32Array(N * N).fill(NaN) : null;
    for (let xi = 0; xi < N; xi++) {
      for (let zi = 0; zi < N; zi++) {
        const x = x0 + xi * cell, z = z0 + zi * cell;
        H[xi * N + zi] = geo.heightAt(x, z);
        if (lv) {
          const rv = geo.nearestRiver(x, z, 2);
          if (rv) lv[xi * N + zi] = rv.level;
        }
      }
      if (xi % 8 === 7) yield;
    }
    // 메쉬 (가장자리 치마 포함)
    const M = N + 2;
    const pos = new Float32Array(M * M * 3);
    const col = new Float32Array(M * M * 3);
    const nor = new Float32Array(M * M * 3);
    const wgt = new Float32Array(M * M * 4);
    const gw: [number, number, number, number] = [0, 1, 0, 0];
    // 가장자리는 이웃 청크의 실제 높이로 법선을 구해 이음매 음영을 없앤다
    const hAt = (xi: number, zi: number): number => (xi >= 0 && zi >= 0 && xi <= n && zi <= n ? H[xi * N + zi] : geo.heightAt(x0 + xi * cell, z0 + zi * cell));
    let k = 0;
    const rgb: [number, number, number] = [0, 0, 0];
    for (let a = -1; a <= n + 1; a++) {
      for (let b = -1; b <= n + 1; b++) {
        const xi = Math.min(n, Math.max(0, a)), zi = Math.min(n, Math.max(0, b));
        const skirt = a < 0 || b < 0 || a > n || b > n;
        const x = x0 + xi * cell, z = z0 + zi * cell;
        const h = H[xi * N + zi];
        pos[k * 3] = x;
        pos[k * 3 + 1] = skirt ? h - 4 : h;
        pos[k * 3 + 2] = z;
        const hx = hAt(xi + 1, zi) - hAt(xi - 1, zi);
        const hz = hAt(xi, zi + 1) - hAt(xi, zi - 1);
        const nl = Math.hypot(hx, 2 * cell, hz);
        nor[k * 3] = -hx / nl;
        nor[k * 3 + 1] = (2 * cell) / nl;
        nor[k * 3 + 2] = -hz / nl;
        const slope = Math.hypot(hx, hz) / (cell * 2);
        this.groundColor(x, z, h, slope, rgb, gw);
        wgt.set(gw, k * 4);
        col[k * 3] = rgb[0];
        col[k * 3 + 1] = rgb[1];
        col[k * 3 + 2] = rgb[2];
        k++;
      }
      if ((a & 7) === 7) yield;
    }
    const idx = new Uint32Array((M - 1) * (M - 1) * 6);
    let q = 0;
    for (let a = 0; a < M - 1; a++) {
      for (let b = 0; b < M - 1; b++) {
        const i0 = a * M + b, i1 = (a + 1) * M + b, i2 = (a + 1) * M + b + 1, i3 = a * M + b + 1;
        idx[q++] = i0; idx[q++] = i3; idx[q++] = i1;
        idx[q++] = i1; idx[q++] = i3; idx[q++] = i2;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aGround', new THREE.BufferAttribute(wgt, 4));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.material);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.name = `terrain_${c.i}_${c.j}_${lod}`;
    yield;
    // 여기서부터는 한 번에: 옛 조각을 걷고 새것을 놓음
    this.clearTerrain(c);
    c.lod = lod;
    this.group.add(mesh);
    c.mesh = mesh;
    if (lod === 0) {
      c.heights = H;
      c.riverLv = lv;
    }
    c.roads = this.buildRoads(c, lod);
    c.water = this.buildWater(c, lod);
    if (lod === 0) {
      c.collider = this.buildCollider(c);
      // 들판 내비: 물속·가파른 곳
      const rects: number[] = [];
      for (let xi = 0; xi < n; xi++) {
        for (let zi = 0; zi < n; zi++) {
          const h0 = H[xi * N + zi], h1 = H[(xi + 1) * N + zi], h2 = H[xi * N + zi + 1], h3 = H[(xi + 1) * N + zi + 1];
          const hmin = Math.min(h0, h1, h2, h3), hmax = Math.max(h0, h1, h2, h3);
          const l = lv![xi * N + zi];
          const wet = (!isNaN(l) && hmin < l - 0.4 && !this.frozen) || hmax < geo.seaY - 0.3;
          if (wet || hmax - hmin > cell * 1.25) rects.push(x0 + xi * cell, z0 + zi * cell);
        }
      }
      c.navRects = rects;
      if (this.navActive()) this.markRects(c, 1);
    }
  }

  private readonly tmpC: [number, number, number] = [0, 0, 0];
  private readonly tmpW: [number, number, number, number] = [0, 0, 0, 0];
  /** 풀이 자라는 정도 (0..1) — 길·물·고을 안은 0 */
  grassAt(x: number, z: number): number {
    const geo = this.geo;
    if (geo.waterAt(x, z) !== null || geo.roadSurfaceAt(x, z) !== 'none') return 0;
    const h = geo.heightAt(x, z);
    const slope = Math.hypot(geo.heightAt(x + 2, z) - h, geo.heightAt(x, z + 2) - h) / 2;
    this.groundColor(x, z, h, slope, this.tmpC, this.tmpW);
    return Math.min(1, this.tmpW[1]);
  }

  private groundColor(x: number, z: number, h: number, slope: number, out: [number, number, number], w: [number, number, number, number]): void {
    const geo = this.geo;
    const n1 = vnoise(x / 23, z / 23, 41), n2 = vnoise(x / 90, z / 90, 43);
    const south = smoothstep(4000, 16000, z);
    // 기본: 풀밭
    let r = 0.44 + (n1 - 0.5) * 0.06, g = 0.5 + (n1 - 0.5) * 0.07, b = 0.3;
    // 숲 (비탈·높은 곳)
    const forest = smoothstep(0.12, 0.35, slope + (h - 18) / 80 + (n2 - 0.5) * 0.35);
    r += (0.27 - r) * forest;
    g += (0.37 + south * 0.03 - g) * forest;
    b += (0.21 - b) * forest;
    // 바위 (가파름·높이)
    const rock = Math.max(smoothstep(0.75, 1.3, slope), smoothstep(110, 190, h + (n1 - 0.5) * 30) * 0.7);
    r += (0.5 - r) * rock;
    g += (0.48 - g) * rock;
    b += (0.44 - b) * rock;
    w[0] = 0.25 + forest * 0.2;
    w[1] = 1 - rock * 0.75;
    w[2] = 0;
    w[3] = rock * 1.15;
    // 들판·논 (낮고 평평, 길·물가 근처)
    if (h > 0.6 && h < 30 && slope < 0.08) {
      const road = geo.nearestRoad(x, z, 320);
      const rv = road ? null : geo.nearestRiver(x, z, 300);
      if (road || rv) {
        const t = (1 - smoothstep(0.03, 0.08, slope)) * (0.55 + n2 * 0.45);
        const paddy = Math.floor(x / 18) + Math.floor(z / 14);
        const stripe = paddy % 2 === 0 ? 1 : 0.9;
        r += (0.62 * stripe - r) * t;
        g += (0.58 * stripe - g) * t;
        b += (0.36 * stripe - b) * t;
        w[0] += (0.8 - w[0]) * t;
        w[1] += (0.5 - w[1]) * t;
      }
    }
    // 모래 (물가·바닷가)
    const rv = geo.nearestRiver(x, z, 12);
    const sand = Math.max(smoothstep(1.6, 0.2, h - geo.seaY), rv ? smoothstep(rv.half + 10, rv.half, rv.d) : 0);
    r += (0.73 - r) * sand;
    g += (0.67 - g) * sand;
    b += (0.52 - b) * sand;
    w[0] += (0.45 - w[0]) * sand;
    w[1] *= 1 - sand;
    w[2] = sand * 0.85;
    w[3] *= 1 - sand;
    // 물속 바닥
    if (h < geo.seaY - 0.3 || (rv && rv.d < rv.half)) {
      r *= 0.72;
      g *= 0.74;
      b *= 0.78;
    }
    const v = 0.92 + n1 * 0.14;
    out[0] = r * v;
    out[1] = g * v;
    out[2] = b * v;
  }

  private buildRoads(c: Chunk, lod: 0 | 1): THREE.Mesh | null {
    const geo = this.geo;
    const x0 = c.i * CHUNK, z0 = c.j * CHUNK, x1 = x0 + CHUNK, z1 = z0 + CHUNK;
    const segs = geo.roadSegsIn(x0, z0, x1, z1);
    if (!segs.length) return null;
    const step = lod === 0 ? 4 : 12;
    const lift = lod === 0 ? 0.05 : 0.35;
    const width = 6.2;
    const roadC = hexToRgb(pal('road', '#b39a70'));
    const pos: number[] = [], colors: number[] = [], edges: number[] = [], idx: number[] = [];
    for (const [ri, si] of segs) {
      const p = geo.data.roads[ri].path;
      const ax = p[si * 2], az = p[si * 2 + 1], bx = p[si * 2 + 2], bz = p[si * 2 + 3];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.1) continue;
      const dx = (bx - ax) / len, dz = (bz - az) / len, px = -dz, pz = dx;
      const steps = Math.max(1, Math.ceil(len / step));
      let prev = -1;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        const inside = x >= x0 - step && x <= x1 + step && z >= z0 - step && z <= z1 + step && !geo.inHanyang(x, z, 2);
        const wet = geo.waterAt(x, z) !== null;
        const base = pos.length / 3;
        for (const a of [-0.5, -0.3, 0.3, 0.5]) {
          const vx = x + px * width * a, vz = z + pz * width * a;
          pos.push(vx, geo.heightAt(vx, vz) + lift, vz);
          edges.push(Math.abs(a) > 0.4 ? 1 : 0.1, 0, 0, 0);
          const k = (Math.abs(a) > 0.4 ? 0.86 : 1) * (0.94 + vnoise(vx * 0.6, vz * 0.6, 5) * 0.12);
          colors.push(roadC[0] * k, roadC[1] * k, roadC[2] * k);
        }
        if (prev >= 0 && inside && !wet) {
          for (let q = 0; q < 3; q++) {
            const a0 = prev + q, a1 = prev + q + 1, b0 = base + q, b1 = base + q + 1;
            // 위에서 보이는 쪽이 앞면이 되게 감음
            idx.push(a0, a1, b0, a1, b1, b0);
          }
        }
        prev = base;
      }
    }
    if (!idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setAttribute('aGround', new THREE.Float32BufferAttribute(edges, 4));
    g.setIndex(idx);
    g.computeVertexNormals();
    const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < nrm.count; i++) if (nrm.getY(i) < 0) nrm.setXYZ(i, -nrm.getX(i), -nrm.getY(i), -nrm.getZ(i));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, this.roadMat);
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    this.group.add(m);
    return m;
  }

  private buildWater(c: Chunk, lod: 0 | 1): THREE.Mesh[] {
    const geo = this.geo;
    const cell = lod === 0 ? 5 : 25;
    const n = CHUNK / cell, N = n + 1;
    const x0 = c.i * CHUNK, z0 = c.j * CHUNK;
    const lvl = new Float32Array(N * N).fill(NaN);
    const isRiver = new Uint8Array(N * N);
    const hgt = new Float32Array(N * N);
    let any = false;
    for (let a = 0; a < N; a++) {
      for (let b = 0; b < N; b++) {
        const x = x0 + a * cell, z = z0 + b * cell;
        const w = geo.waterLevelAt(x, z);
        const h = c.heights && lod === 0 ? c.heights[a * 2 * (CHUNK / NEAR_CELL + 1) + b * 2] : geo.heightAt(x, z);
        hgt[a * N + b] = h;
        if (w) {
          lvl[a * N + b] = w.level;
          isRiver[a * N + b] = w.river ? 1 : 0;
          if (h < w.level) any = true;
        }
      }
    }
    if (!any) return [];
    const out: THREE.Mesh[] = [];
    for (const river of [0, 1]) {
      const pos: number[] = [], idx: number[] = [], dep: number[] = [];
      const vmap = new Int32Array(N * N).fill(-1);
      const vert = (a: number, b: number, fallback: number): number => {
        const k = a * N + b;
        if (vmap[k] >= 0) return vmap[k];
        const l = isNaN(lvl[k]) ? fallback : lvl[k];
        vmap[k] = pos.length / 3;
        pos.push(x0 + a * cell, l, z0 + b * cell);
        dep.push(l - hgt[k]);
        return vmap[k];
      };
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < n; b++) {
          const ks = [a * N + b, (a + 1) * N + b, (a + 1) * N + b + 1, a * N + b + 1];
          let L = -Infinity, wet = false, riv = 0;
          for (const k of ks) {
            if (isNaN(lvl[k])) continue;
            L = Math.max(L, lvl[k]);
            riv |= isRiver[k];
            if (hgt[k] < lvl[k]) wet = true;
          }
          if (!wet || riv !== river) continue;
          if (geo.inHanyang(x0 + (a + 0.5) * cell, z0 + (b + 0.5) * cell)) continue;
          const v0 = vert(a, b, L), v1 = vert(a + 1, b, L), v2 = vert(a + 1, b + 1, L), v3 = vert(a, b + 1, L);
          idx.push(v0, v3, v1, v1, v3, v2);
        }
      }
      if (!idx.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('aDepth', new THREE.Float32BufferAttribute(dep, 1));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, river ? (this.frozen ? this.iceMat : this.riverMat) : this.seaMat);
      m.userData.river = !!river;
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      m.renderOrder = 1;
      this.group.add(m);
      out.push(m);
    }
    return out;
  }

  private buildCollider(c: Chunk): RAPIER.Collider {
    const n = CHUNK / NEAR_CELL, N = n + 1;
    const H = c.heights!, lv = c.riverLv!;
    const h = new Float32Array(N * N);
    for (let xi = 0; xi < N; xi++) {
      for (let zi = 0; zi < N; zi++) {
        let v = H[xi * N + zi];
        if (this.frozen) {
          const l = lv[xi * N + zi];
          if (!isNaN(l) && v < l) v = l;
        }
        if (this.hfTransposed) h[zi * N + xi] = v;
        else h[zi + xi * N] = v;
      }
    }
    return this.physics.addHeightfield(n, n, h, CHUNK, { x: c.i * CHUNK + CHUNK / 2, y: 0, z: c.j * CHUNK + CHUNK / 2 });
  }

  private clearTerrain(c: Chunk): void {
    if (c.mesh) {
      c.mesh.removeFromParent();
      c.mesh.geometry.dispose();
      c.mesh = null;
    }
    if (c.roads) {
      c.roads.removeFromParent();
      c.roads.geometry.dispose();
      c.roads = null;
    }
    for (const w of c.water) {
      w.removeFromParent();
      w.geometry.dispose();
    }
    c.water = [];
    if (c.collider) {
      this.physics.removeCollider(c.collider);
      c.collider = null;
    }
    if (c.navRects.length && this.navActive()) this.markRects(c, -1);
    c.navRects = [];
    c.heights = null;
    c.riverLv = null;
  }

  private downgrade(c: Chunk): void {
    if (this.inSlice(c.i, c.j)) {
      c.lod = 1;
      return;
    }
    const s = this.buildTerrain(c, 1);
    while (!s.next().done);
  }

  private dropContent(c: Chunk): void {
    if (!c.content) return;
    this.onContent?.(c.content, c.i, c.j, false);
    c.content.dispose(this.nav, c.contentNav && this.navActive());
    c.content = null;
    c.contentNav = false;
    c.spawn = null;
  }

  private setContentNav(c: Chunk, on: boolean): void {
    if (!c.content || c.contentNav === on) return;
    c.contentNav = on;
    if (!this.navActive()) return;
    for (const m of c.content.nav) this.nav.markOBB(m.x, m.z, m.hw, m.hd, m.rot, 0, on ? 1 : -1);
  }

  private unload(c: Chunk): void {
    this.dropContent(c);
    this.clearTerrain(c);
    this.chunks.delete(this.key(c.i, c.j));
  }

  // ───────────────────────── 들판 내비 ─────────────────────────

  private navActive(): boolean {
    return this.nav.fieldOrigin.active;
  }

  private markRects(c: Chunk, delta: 1 | -1): void {
    const r = c.navRects;
    for (let k = 0; k < r.length; k += 2) this.nav.markOBB(r[k] + NEAR_CELL / 2, r[k + 1] + NEAR_CELL / 2, NEAR_CELL / 2, NEAR_CELL / 2, 0, 0, delta);
  }

  /** 플레이어 청크가 바뀌면 들판 내비 창을 옮기고 다시 칠함 */
  private updateNavWindow(px: number, pz: number, force = false): void {
    if (this.geo.inHanyang(px, pz, -60) && !force) return;
    const ci = Math.floor(px / CHUNK), cj = Math.floor(pz / CHUNK);
    if (!force && ci === this.navOrigin.i && cj === this.navOrigin.j) return;
    this.navOrigin = { i: ci, j: cj };
    const W = this.nav.W;
    const cx = ci * CHUNK + CHUNK / 2, cz = cj * CHUNK + CHUNK / 2;
    this.nav.relocateField(Math.round(cx - W / 2), Math.round(cz - W / 2));
    for (const c of this.chunks.values()) {
      if (c.navRects.length) this.markRects(c, 1);
      if (c.content && c.contentNav) for (const m of c.content.nav) this.nav.markOBB(m.x, m.z, m.hw, m.hd, m.rot, 0, 1);
    }
    // 길은 싸게
    const x0 = cx - W / 2, z0 = cz - W / 2;
    for (const [ri, si] of this.geo.roadSegsIn(x0, z0, x0 + W, z0 + W)) {
      const p = this.geo.data.roads[ri].path;
      this.nav.costLine(p[si * 2], p[si * 2 + 1], p[si * 2 + 2], p[si * 2 + 3], 5, 7, 16);
    }
  }

  // ───────────────────────── 계절 ─────────────────────────

  setFrozen(f: boolean): void {
    if (f === this.frozen) return;
    this.frozen = f;
    this.geo.setIce(f);
    for (const c of this.chunks.values()) {
      for (const w of c.water) if (w.userData.river) w.material = f ? this.iceMat : this.riverMat;
      if (c.lod === 0 && c.heights) {
        if (c.collider) this.physics.removeCollider(c.collider);
        c.collider = this.buildCollider(c);
        if (this.navActive()) this.markRects(c, -1);
        // 얼면 강 위도 걸을 수 있음
        const n = CHUNK / NEAR_CELL, N = n + 1, H = c.heights, lv = c.riverLv!;
        const rects: number[] = [];
        for (let xi = 0; xi < n; xi++) {
          for (let zi = 0; zi < n; zi++) {
            const h0 = H[xi * N + zi], h1 = H[(xi + 1) * N + zi], h2 = H[xi * N + zi + 1], h3 = H[(xi + 1) * N + zi + 1];
            const hmin = Math.min(h0, h1, h2, h3), hmax = Math.max(h0, h1, h2, h3);
            const l = lv[xi * N + zi];
            const wet = (!isNaN(l) && hmin < l - 0.4 && !f) || hmax < this.geo.seaY - 0.3;
            if (wet || (hmax - hmin > NEAR_CELL * 1.25 && !(f && !isNaN(l)))) rects.push(c.i * CHUNK + xi * NEAR_CELL, c.j * CHUNK + zi * NEAR_CELL);
          }
        }
        c.navRects = rects;
        if (this.navActive()) this.markRects(c, 1);
      }
    }
  }

  /** 근처 청크의 사람 둘 자리 */
  spawnInfos(): ChunkSpawnInfo[] {
    const out: ChunkSpawnInfo[] = [];
    for (const c of this.chunks.values()) if (c.spawn && Math.max(Math.abs(c.i - this.centerI), Math.abs(c.j - this.centerJ)) <= CONTENT_R) out.push(c.spawn);
    return out;
  }

  get loadedCounts(): { near: number; far: number; content: number; queue: number } {
    let near = 0, far = 0, content = 0;
    for (const c of this.chunks.values()) {
      if (c.lod === 0 && c.mesh) near++;
      else if (c.mesh) far++;
      if (c.content) content++;
    }
    return { near, far, content, queue: this.queue.length };
  }

  /** 물결: 강물 색 살짝 흔들기 (정점은 그대로) */
  tick(t: number): void {
    if (!WEBGPU_BUILD) return;
    _c.set(pal('river', '#587d86'));
    this.riverMat.color.copy(_c).offsetHSL(0, 0, Math.sin(t * 0.7) * 0.012);
  }

  setVisible(v: boolean): void {
    this.group.visible = v;
  }
}
