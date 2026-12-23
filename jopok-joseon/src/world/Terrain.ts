import { makeWater, setDepth } from '../engine/Water';
import { WEBGPU_BUILD } from '../engine/RendererAdapter';
import * as THREE from 'three';
import type { BlockDef, HanyangMapData, TerrainDef } from '../core/types';
import type { PhysicsWorld } from '../engine/PhysicsWorld';
import { enableSeasonShading } from '../engine/assets/procedural/Materials';
import { hash2 } from '../core/Random';
import { clamp, hexToRgb, pointInRect, pointSegDist, smoothstep } from '../core/MathUtil';
import { pal } from '../engine/assets/procedural/Materials';

/**
 * DEM 지형: 2m 격자 높이장(Rapier heightfield) + 150m 청크 렌더 메쉬(정점 색상, 멀면 성긴 그물) + 도로 띠 + 물.
 * 좌표: x=동, z=남(북쪽이 -z), 1 = 1m.
 */
export class Terrain {
  readonly def: TerrainDef;
  readonly n: number; // 셀 수 (한 변)
  readonly cell: number;
  readonly half: number;
  readonly heights: Float32Array; // (n+1)^2, 인덱스 xi*(n+1)+zi
  readonly group = new THREE.Group();
  readonly streamZ: number;
  readonly streamWaterY: number;
  readonly streamInner: number;
  readonly riverWaterY: number;
  private material: THREE.MeshStandardMaterial;
  private roadMaterial: THREE.MeshStandardMaterial;
  private blocks: BlockDef[];
  private waterMeshes: THREE.Mesh[] = [];
  /** M3: 한강 결빙 (얼음 위를 걷고, 배는 못 띄움) */
  frozen = false;
  private iceCollider: import('@dimforge/rapier3d-compat').Collider | null = null;
  private riverColor = new THREE.Color();
  private iceColor = new THREE.Color('#dfe9ef');
  private waterT = 0;
  /** M4: 상세 구역 밖 (팔도 지형) */
  outer: {
    heightAt(x: number, z: number): number;
    waterAt(x: number, z: number): number | null;
    onIce(x: number, z: number): boolean;
    floorAt(x: number, z: number): number;
    roadSurfaceAt(x: number, z: number): 'dirt' | 'stone' | 'none';
    grassAt?(x: number, z: number): number;
  } | null = null;
  /** 높이장 정점 순서 (팔도 청크가 같은 순서를 씀) */
  hfTransposed = false;

  /** 상세 구역 안인가 */
  inside(x: number, z: number): boolean {
    return x > -this.half && x < this.half && z > -this.half && z < this.half;
  }

  constructor(private map: HanyangMapData) {
    this.def = map.terrain;
    this.cell = this.def.cell;
    this.n = Math.round(this.def.size / this.cell);
    this.half = this.def.size / 2;
    this.blocks = map.blocks;
    this.streamZ = this.def.stream.z;
    this.streamInner = this.def.stream.bankHalf - 1;
    this.streamWaterY = -this.def.stream.depth + this.def.stream.waterDepth;
    this.riverWaterY = this.def.river.waterY;
    const N = this.n + 1;
    this.heights = new Float32Array(N * N);
    for (let xi = 0; xi < N; xi++) {
      for (let zi = 0; zi < N; zi++) {
        const x = -this.half + xi * this.cell;
        const z = -this.half + zi * this.cell;
        this.heights[xi * N + zi] = this.analytic(x, z);
      }
    }
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, metalness: 0 });
    this.roadMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    enableSeasonShading(this.material, { surface: 'ground' });
    enableSeasonShading(this.roadMaterial, { surface: 'road' });
    this.group.name = 'terrain';
  }

  /** 해석적 높이 (격자 생성용) */
  analytic(x: number, z: number): number {
    const d = this.def;
    let h = 0;
    if (z < d.northRise.startZ) h += (d.northRise.startZ - z) * d.northRise.slope;
    for (const hill of d.hills) {
      const dd = (x - hill.x) ** 2 + (z - hill.z) ** 2;
      h += hill.height * Math.exp(-dd / (2 * hill.sigma * hill.sigma));
    }
    // 잔물결 같은 미세 기복 (도성 안은 약하게)
    h += (hash2(Math.floor(x / 14), Math.floor(z / 14), 3) - 0.5) * 0.25;
    // 청계천 수로
    const dz = Math.abs(z - d.stream.z);
    if (dz < d.stream.bankHalf) h = -d.stream.depth;
    // 한강 기슭
    if (z > d.river.bankZ) h -= Math.min(d.river.maxDepth, (z - d.river.bankZ) * d.river.slope);
    return h;
  }

  /** 격자 쌍선형 보간 높이 (물리 지형과 일치). 상세 구역 밖은 팔도 지형 */
  heightAt(x: number, z: number): number {
    if (this.outer && !this.inside(x, z)) return this.outer.heightAt(x, z);
    return this.gridHeight(x, z);
  }

  /** 상세 구역 격자 높이 (가장자리로 고정) */
  gridHeight(x: number, z: number): number {
    const N = this.n + 1;
    const fx = clamp((x + this.half) / this.cell, 0, this.n - 0.0001);
    const fz = clamp((z + this.half) / this.cell, 0, this.n - 0.0001);
    const xi = Math.floor(fx), zi = Math.floor(fz);
    const tx = fx - xi, tz = fz - zi;
    const h00 = this.heights[xi * N + zi];
    const h10 = this.heights[(xi + 1) * N + zi];
    const h01 = this.heights[xi * N + zi + 1];
    const h11 = this.heights[(xi + 1) * N + zi + 1];
    return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
  }

  /** 수면 높이 (물이 아니면 null) */
  waterAt(x: number, z: number): number | null {
    if (this.outer && !this.inside(x, z)) return this.outer.waterAt(x, z);
    if (Math.abs(z - this.streamZ) < this.streamInner) return this.streamWaterY;
    if (z > this.def.river.bankZ && this.heightAt(x, z) < this.riverWaterY) return this.frozen ? null : this.riverWaterY;
    return null;
  }

  /** 얼음 위인가 */
  onIce(x: number, z: number): boolean {
    if (this.outer && !this.inside(x, z)) return this.outer.onIce(x, z);
    return this.frozen && z > this.def.river.bankZ && this.heightAt(x, z) < this.riverWaterY;
  }

  /** 걸을 수 있는 바닥 높이 (얼음 포함) */
  floorAt(x: number, z: number): number {
    if (this.outer && !this.inside(x, z)) return this.outer.floorAt(x, z);
    const h = this.heightAt(x, z);
    if (this.frozen && z > this.def.river.bankZ && h < this.riverWaterY) return this.riverWaterY;
    return h;
  }

  /** M3: 결빙·해빙 — 얼음 충돌판과 강물 빛깔 */
  setFrozen(f: boolean, physics: PhysicsWorld): void {
    if (f === this.frozen) return;
    this.frozen = f;
    const river = this.waterMeshes[1];
    const m = river?.material as THREE.MeshStandardMaterial | undefined;
    if (m) {
      if (f) {
        this.riverColor.copy(m.color);
        m.color.copy(this.iceColor);
        m.roughness = 0.35;
        m.opacity = 0.97;
        if (m.userData.water) m.userData.water.uWk.value.y = 1;
        const p = river.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < p.count; i++) p.setZ(i, 0);
        p.needsUpdate = true;
        river.geometry.computeVertexNormals();
      } else {
        m.color.copy(this.riverColor);
        m.roughness = 0.18;
        m.opacity = 0.9;
        if (m.userData.water) m.userData.water.uWk.value.y = 0;
      }
    }
    if (f) {
      const z0 = this.def.river.bankZ + 0.5, z1 = this.half;
      const bottom = -this.def.river.maxDepth - 4;
      this.iceCollider = physics.addBox({ x: 0, y: (this.riverWaterY + bottom) / 2, z: (z0 + z1) / 2 }, { x: this.def.size / 2, y: (this.riverWaterY - bottom) / 2, z: (z1 - z0) / 2 }, undefined, undefined, 'ice');
    } else if (this.iceCollider) {
      physics.removeCollider(this.iceCollider);
      this.iceCollider = null;
    }
  }

  inStreamChannel(x: number, z: number): boolean {
    return Math.abs(z - this.streamZ) < this.def.stream.bankHalf && Math.abs(x) < this.half;
  }

  /** 지면 종류 색 + 재질 무게 [흙, 풀, 자갈, 바위] */
  private groundColor(x: number, z: number, h: number, out: [number, number, number], w: [number, number, number, number]): void {
    const noise = hash2(Math.floor(x / 3), Math.floor(z / 3), 11) * 0.5 + hash2(Math.floor(x / 11), Math.floor(z / 11), 12) * 0.5;
    let key = 'yard';
    let grassy = 0.25;
    const wallZ = this.map.wall.points[0][1];
    if (z > wallZ + 3) {
      key = 'grass';
      grassy = 0.7;
    }
    for (const b of this.blocks) {
      if (pointInRect(x, z, b.rect, 1)) {
        if (b.style === 'field') key = 'field';
        else if (b.style === 'forest' || b.style === 'hillside') key = 'hill';
        else if (b.style === 'choga') grassy = 0.45;
        break;
      }
    }
    if (z < -300) grassy = Math.max(grassy, 0.35);
    let c = hexToRgb(pal(key, '#a68d64'));
    const grass = hexToRgb(pal('grass', '#7d8a52'));
    const gmix = key === 'yard' ? smoothstep(0.55 - grassy * 0.4, 0.95, noise) * 0.6 : 0;
    c = [c[0] + (grass[0] - c[0]) * gmix, c[1] + (grass[1] - c[1]) * gmix, c[2] + (grass[2] - c[2]) * gmix];
    if (key === 'field') { w[0] = 0.75; w[1] = 0.45; w[2] = 0; w[3] = 0; }
    else if (key === 'yard') { w[0] = 1; w[1] = Math.min(1, gmix * 1.9); w[2] = 0.08; w[3] = 0; }
    else { w[0] = 0.3; w[1] = 1; w[2] = 0; w[3] = 0; }
    if (key === 'field') {
      const stripe = Math.sin(x * 1.6) > 0 ? 1 : 0.86;
      c = [c[0] * stripe, c[1] * stripe, c[2] * stripe];
    }
    if (this.inStreamChannel(x, z)) {
      c = hexToRgb(pal('streamBed', '#7f7a6c'));
      w[0] = 0.25; w[1] = 0; w[2] = 1;
    }
    if (z > this.def.river.bankZ - 4) {
      const sand: [number, number, number] = [0.72, 0.66, 0.52];
      const t = smoothstep(this.def.river.bankZ - 4, this.def.river.bankZ + 3, z);
      c = [c[0] + (sand[0] - c[0]) * t, c[1] + (sand[1] - c[1]) * t, c[2] + (sand[2] - c[2]) * t];
      w[0] += (0.35 - w[0]) * t;
      w[1] *= 1 - t;
      w[2] += (0.9 - w[2]) * t;
      if (h < this.riverWaterY - 0.3) c = [c[0] * 0.7, c[1] * 0.72, c[2] * 0.75];
    }
    const v = 0.9 + noise * 0.18;
    out[0] = c[0] * v;
    out[1] = c[1] * v;
    out[2] = c[2] * v;
  }

  private grassW: Float32Array | null = null;
  /** 풀이 나지 않는 자리 (돌 깐 마당 등): 가운데 x, z, 반너비, 반깊이 */
  readonly noGrass: [number, number, number, number][] = [];
  /** 풀이 자라는 정도 (0..1) */
  grassAt(x: number, z: number): number {
    if (this.outer && !this.inside(x, z)) return this.outer.grassAt?.(x, z) ?? 0;
    if (!this.grassW || !this.inside(x, z) || this.waterAt(x, z) !== null) return 0;
    for (const r of this.noGrass) if (Math.abs(x - r[0]) < r[2] && Math.abs(z - r[1]) < r[3]) return 0;
    const N = this.n + 1;
    const xi = Math.min(this.n, Math.max(0, Math.round((x + this.half) / this.cell))), zi = Math.min(this.n, Math.max(0, Math.round((z + this.half) / this.cell)));
    return this.grassW[xi * N + zi];
  }

  /** 길이 지나는 격자점 (0..1) — 길 밑 땅도 다져진 흙으로 */
  private roadMask(): Float32Array {
    const N = this.n + 1;
    const mask = new Float32Array(N * N);
    const paint = (pts: [number, number][], width: number): void => {
      const r = width / 2 + 1.2;
      for (let s = 0; s < pts.length - 1; s++) {
        const [ax, az] = pts[s], [bx, bz] = pts[s + 1];
        const g = (v: number): number => (v + this.half) / this.cell;
        const i0 = Math.max(0, Math.floor(g(Math.min(ax, bx) - r))), i1 = Math.min(this.n, Math.ceil(g(Math.max(ax, bx) + r)));
        const j0 = Math.max(0, Math.floor(g(Math.min(az, bz) - r))), j1 = Math.min(this.n, Math.ceil(g(Math.max(az, bz) + r)));
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
          const d = pointSegDist(-this.half + i * this.cell, -this.half + j * this.cell, ax, az, bx, bz).d;
          const k = 1 - smoothstep(width / 2 - 1.4, r, d);
          if (k > mask[i * N + j]) mask[i * N + j] = k;
        }
      }
    };
    for (const r of this.map.roads) paint(r.points, r.width);
    for (const a of this.map.alleys) paint(a.points, a.width);
    return mask;
  }

  /** 렌더 메쉬 (청크) 생성 */
  private chunks: { mesh: THREE.Mesh; full: THREE.BufferGeometry; far: THREE.BufferGeometry; x0: number; x1: number; z0: number; z1: number }[] = [];
  private lodX = 1e9;
  private lodZ = 1e9;

  /** 주인공 둘레만 촘촘한 땅, 나머지는 성긴 땅 (4 m 넘게 움직였을 때만 다시 고름) */
  updateLod(x: number, z: number): void {
    if (Math.abs(x - this.lodX) < 4 && Math.abs(z - this.lodZ) < 4) return;
    this.lodX = x;
    this.lodZ = z;
    for (const c of this.chunks) {
      const d = Math.hypot(Math.max(c.x0 - x, x - c.x1, 0), Math.max(c.z0 - z, z - c.z1, 0));
      if (d < 70) c.mesh.geometry = c.full;
      else if (d > 90) c.mesh.geometry = c.far;
    }
  }

  /**
   * 먼 조각의 성긴 그물: 5칸씩 한 묶음으로 그리되, 높이가 12 cm 넘게 어긋나는 묶음(둑·골짜기)은 그대로 둠.
   * 조각 가장자리와 촘촘한 묶음 옆은 원래 꼭짓점을 모두 써서 틈이 생기지 않음.
   */
  private coarseIndex(x0: number, z0: number, nx: number, nz: number): number[] {
    const B = 5, c = 2, N = this.n + 1, bx = nx / B, bz = nz / B;
    const H = (i: number, j: number): number => this.heights[(x0 + i) * N + z0 + j];
    const at = (i: number, j: number): number => i * (nz + 1) + j;
    const fine = new Uint8Array(bx * bz);
    for (let p = 0; p < bx; p++) for (let q = 0; q < bz; q++) {
      const i0 = p * B, j0 = q * B;
      const hc = H(i0 + c, j0 + c), h = [H(i0, j0 + B), H(i0 + B, j0 + B), H(i0 + B, j0), H(i0, j0)];
      const cx = [-c, B - c, B - c, -c], cz = [B - c, B - c, -c, -c];
      let worst = 0;
      for (let i = 0; i <= B; i++) for (let j = 0; j <= B; j++) {
        const x = i - c, z = j - c;
        for (let k = 0; k < 4; k++) {
          const l = (k + 1) & 3, det = cx[k] * cz[l] - cx[l] * cz[k];
          const u = (x * cz[l] - cx[l] * z) / det, v = (cx[k] * z - x * cz[k]) / det;
          if (u < -1e-6 || v < -1e-6) continue;
          worst = Math.max(worst, Math.abs(H(i0 + i, j0 + j) - (hc + (h[k] - hc) * u + (h[l] - hc) * v)));
          break;
        }
      }
      fine[p * bz + q] = worst > 0.12 ? 1 : 0;
    }
    const idx: number[] = [];
    const isFine = (p: number, q: number): boolean => p < 0 || q < 0 || p >= bx || q >= bz || fine[p * bz + q] === 1;
    for (let p = 0; p < bx; p++) for (let q = 0; q < bz; q++) {
      const i0 = p * B, j0 = q * B;
      if (fine[p * bz + q]) {
        for (let i = i0; i < i0 + B; i++) for (let j = j0; j < j0 + B; j++) {
          const a = at(i, j), b = at(i + 1, j), d = at(i, j + 1), e = at(i + 1, j + 1);
          idx.push(a, d, b, b, d, e);
        }
        continue;
      }
      // 가운데 꼭짓점에서 부채꼴로: 위(+z) → 오른쪽(+x) → 아래 → 왼쪽
      const ring: number[] = [];
      const side = (dense: boolean, f: (t: number) => number): void => {
        for (let t = 0; t < B; t += dense ? 1 : B) ring.push(f(t));
      };
      side(isFine(p, q + 1), (t) => at(i0 + t, j0 + B));
      side(isFine(p + 1, q), (t) => at(i0 + B, j0 + B - t));
      side(isFine(p, q - 1), (t) => at(i0 + B - t, j0));
      side(isFine(p - 1, q), (t) => at(i0, j0 + t));
      const m = at(i0 + c, j0 + c);
      for (let k = 0; k < ring.length; k++) idx.push(m, ring[k], ring[(k + 1) % ring.length]);
    }
    return idx;
  }

  buildMeshes(): void {
    const mask = this.roadMask();
    this.grassW = new Float32Array((this.n + 1) * (this.n + 1));
    const roadC = hexToRgb(pal('road', '#b39a70'));
    const chunkCells = 75;
    const chunks = Math.ceil(this.n / chunkCells);
    const N = this.n + 1;
    const col: [number, number, number] = [0, 0, 0];
    const gw: [number, number, number, number] = [1, 0, 0, 0];
    for (let cx = 0; cx < chunks; cx++) {
      for (let cz = 0; cz < chunks; cz++) {
        const x0 = cx * chunkCells, z0 = cz * chunkCells;
        const nx = Math.min(chunkCells, this.n - x0), nz = Math.min(chunkCells, this.n - z0);
        const vcount = (nx + 1) * (nz + 1);
        const pos = new Float32Array(vcount * 3);
        const colors = new Float32Array(vcount * 3);
        const weights = new Float32Array(vcount * 4);
        let k = 0;
        for (let i = 0; i <= nx; i++) {
          for (let j = 0; j <= nz; j++) {
            const xi = x0 + i, zi = z0 + j;
            const x = -this.half + xi * this.cell, z = -this.half + zi * this.cell;
            const h = this.heights[xi * N + zi];
            pos[k * 3] = x;
            pos[k * 3 + 1] = h;
            pos[k * 3 + 2] = z;
            this.groundColor(x, z, h, col, gw);
            const rk = this.inStreamChannel(x, z) ? 0 : mask[xi * N + zi];
            if (rk > 0) {
              for (let q = 0; q < 3; q++) col[q] += (roadC[q] * 0.97 - col[q]) * rk;
              gw[0] += (1 - gw[0]) * rk;
              gw[1] *= 1 - rk;
            }
            this.grassW[xi * N + zi] = gw[1];
            weights.set(gw, k * 4);
            colors[k * 3] = col[0];
            colors[k * 3 + 1] = col[1];
            colors[k * 3 + 2] = col[2];
            k++;
          }
        }
        const idx: number[] = [];
        for (let i = 0; i < nx; i++) {
          for (let j = 0; j < nz; j++) {
            const a = i * (nz + 1) + j, b = (i + 1) * (nz + 1) + j, c = (i + 1) * (nz + 1) + j + 1, d = i * (nz + 1) + j + 1;
            idx.push(a, d, b, b, d, c);
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        g.setAttribute('aGround', new THREE.BufferAttribute(weights, 4));
        g.setIndex(idx);
        g.computeVertexNormals();
        g.computeBoundingSphere();
        const far = new THREE.BufferGeometry();
        for (const name of ['position', 'color', 'aGround', 'normal']) far.setAttribute(name, g.getAttribute(name));
        far.setIndex(this.coarseIndex(x0, z0, nx, nz));
        far.boundingSphere = g.boundingSphere;
        const m = new THREE.Mesh(far, this.material);
        m.receiveShadow = true;
        m.matrixAutoUpdate = false;
        this.group.add(m);
        const px = -this.half + x0 * this.cell, pz = -this.half + z0 * this.cell;
        this.chunks.push({ mesh: m, full: g, far, x0: px, x1: px + nx * this.cell, z0: pz, z1: pz + nz * this.cell });
      }
    }
    this.buildRoads();
    this.buildWater();
  }

  private buildRoads(): void {
    const pos: number[] = [];
    const colors: number[] = [];
    const edges: number[] = [];
    const idx: number[] = [];
    const roadC = hexToRgb(pal('road', '#b39a70'));
    const addLine = (pts: [number, number][], width: number, dark: number, stoneRoad: boolean): void => {
      for (let s = 0; s < pts.length - 1; s++) {
        const [ax, az] = pts[s], [bx, bz] = pts[s + 1];
        const len = Math.hypot(bx - ax, bz - az);
        const steps = Math.max(1, Math.ceil(len / Math.max(2.5, this.cell)));
        const dx = (bx - ax) / len, dz = (bz - az) / len;
        const px = -dz, pz = dx; // 수직
        // 넓은 길 가운데가 땅의 굴곡에 파묻히지 않게 가로로도 잘게 나눔
        const inner = Math.max(1, Math.ceil((width * 0.76) / Math.max(2.5, this.cell)));
        const across = [-0.5];
        for (let q = 0; q <= inner; q++) across.push(-0.38 + (0.76 * q) / inner);
        across.push(0.5);
        const nA = across.length;
        let prevBase = -1;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          const skip = this.inStreamChannel(x, z) || Math.abs(z - this.streamZ) < this.def.stream.bankHalf + 0.6;
          const base = pos.length / 3;
          for (const a of across) {
            const vx = x + px * width * a, vz = z + pz * width * a;
            pos.push(vx, this.heightAt(vx, vz) + 0.05, vz);
            const edge = Math.abs(a) > 0.4 ? 0.88 : 1;
            edges.push(Math.abs(a) > 0.4 ? 1 : Math.abs(a) > 0.37 ? 0.35 : 0, 0, 0, 0);
            const n = 0.94 + hash2(Math.floor(vx * 2), Math.floor(vz * 2), 5) * 0.1;
            const k = edge * n * dark * (stoneRoad ? 1.04 : 1);
            colors.push(roadC[0] * k, roadC[1] * k, roadC[2] * k);
          }
          if (prevBase >= 0 && !skip) {
            for (let q = 0; q < nA - 1; q++) {
              const a0 = prevBase + q, a1 = prevBase + q + 1, b0 = base + q, b1 = base + q + 1;
              idx.push(a0, b0, a1, a1, b0, b1);
            }
          }
          prevBase = skip ? -1 : base;
        }
      }
    };
    for (const r of this.map.roads) addLine(r.points, r.width, r.main ? 1 : 0.97, r.surface === 'stone');
    for (const a of this.map.alleys) addLine(a.points, a.width, 0.88, false);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setAttribute('aGround', new THREE.Float32BufferAttribute(edges, 4));
    g.setIndex(idx);
    g.computeVertexNormals();
    // 법선을 위로 고정 (지형과 같은 음영)
    const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < nrm.count; i++) {
      if (nrm.getY(i) < 0) nrm.setXYZ(i, -nrm.getX(i), -nrm.getY(i), -nrm.getZ(i));
    }
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, this.roadMaterial);
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    m.name = 'roads';
    this.group.add(m);
  }

  private buildWater(): void {
    const mkMat = (color: string, opacity: number): THREE.MeshStandardMaterial =>
      new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.18, metalness: 0.1, transparent: true, opacity, depthWrite: false });
    const streamMat = WEBGPU_BUILD ? mkMat(pal('water', '#4d7480'), 0.82) : makeWater({ deep: '#1f4038', shallow: '#5f7a5c', wave: 0.55, flow: [0.55, 0] });
    const stream = new THREE.Mesh(new THREE.PlaneGeometry(this.def.size, this.streamInner * 2, 200, 4), streamMat);
    setDepth(stream.geometry, (x, y) => this.streamWaterY - this.heightAt(x, this.streamZ - y));
    stream.rotation.x = -Math.PI / 2;
    stream.position.set(0, this.streamWaterY, this.streamZ);
    stream.receiveShadow = true;
    stream.name = 'stream_water';
    const riverDepthZ = this.def.river.bankZ + 2;
    const riverLen = this.half - riverDepthZ;
    const riverMat = WEBGPU_BUILD ? mkMat(pal('river', '#587d86'), 0.9) : makeWater({ deep: '#17394a', shallow: '#5d8078', wave: 1, flow: [0.4, 0] });
    const river = new THREE.Mesh(new THREE.PlaneGeometry(this.def.size, riverLen, 240, 80), riverMat);
    setDepth(river.geometry, (x, y) => this.riverWaterY - this.heightAt(x, riverDepthZ + riverLen / 2 - y));
    river.rotation.x = -Math.PI / 2;
    river.position.set(0, this.riverWaterY, riverDepthZ + riverLen / 2);
    river.receiveShadow = true;
    river.name = 'river_water';
    this.waterMeshes.push(stream, river);
    this.group.add(stream, river);
  }

  /** 물결 (정점 흔들기) */
  update(dt: number, camX: number, camZ: number): void {
    this.waterT += dt;
    if (!WEBGPU_BUILD) return; // 물결은 셰이더가 만듦
    for (const w of this.waterMeshes) {
      if (this.frozen && w.name === 'river_water') continue;
      const p = w.geometry.getAttribute('position') as THREE.BufferAttribute;
      // 카메라 근처만 가볍게: 전체를 흔들어도 정점 수가 적음
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i) + w.position.x, y = p.getY(i);
        const wz = w.position.z - y;
        const near = Math.abs(x - camX) < 200 && Math.abs(wz - camZ) < 200;
        p.setZ(i, near ? Math.sin(x * 0.35 + this.waterT * 1.6) * 0.04 + Math.cos(y * 0.5 + this.waterT * 1.2) * 0.04 : 0);
      }
      p.needsUpdate = true;
      w.geometry.computeVertexNormals();
    }
  }

  /** Rapier 높이장 충돌체 + 인덱스 방향 자체 검사 */
  buildCollider(physics: PhysicsWorld): void {
    const N = this.n + 1;
    const tryBuild = (transpose: boolean) => {
      const h = new Float32Array(N * N);
      for (let xi = 0; xi < N; xi++) {
        for (let zi = 0; zi < N; zi++) {
          const v = this.heights[xi * N + zi];
          if (transpose) h[zi * N + xi] = v;
          else h[zi + xi * N] = v;
        }
      }
      return physics.addHeightfield(this.n, this.n, h, this.def.size, { x: 0, y: 0, z: 0 });
    };
    let c = tryBuild(false);
    physics.world.updateSceneQueries();
    // 비대칭 지점(북쪽 경사·남산)에서 검사
    const k = this.def.size / 1000;
    const probes: [number, number][] = [[-300.37, -460.61], [345.29, 178.43], [120.71, -420.33], [-420.47, 300.19], [330.6, 160.3]].map(([x, z]) => [x * k, z * k]);
    let err = 0;
    for (const [x, z] of probes) {
      const g = physics.groundY(x, z, 200, 400);
      if (g !== null) err += Math.abs(g - this.heightAt(x, z));
    }
    if (err > 1) {
      physics.removeCollider(c);
      c = tryBuild(true);
      physics.world.updateSceneQueries();
      let err2 = 0;
      for (const [x, z] of probes) {
        const g = physics.groundY(x, z, 200, 400);
        if (g !== null) err2 += Math.abs(g - this.heightAt(x, z));
      }
      if (err2 >= err) {
        physics.removeCollider(c);
        c = tryBuild(false);
        physics.world.updateSceneQueries();
      } else {
        this.hfTransposed = true;
        console.info(`[Terrain] heightfield 전치 사용 (오차 ${err.toFixed(2)} → ${err2.toFixed(2)})`);
      }
    }
  }

  /** 수로 옆 한 점이 둑 위인지 바닥인지 */
  distToStream(z: number): number {
    return Math.abs(z - this.streamZ);
  }

  /** 도로 위인지 (노면 소리용) */
  roadSurfaceAt(x: number, z: number): 'dirt' | 'stone' | 'none' {
    if (this.outer && !this.inside(x, z)) return this.outer.roadSurfaceAt(x, z);
    for (const r of this.map.roads) {
      for (let i = 0; i < r.points.length - 1; i++) {
        const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
        if (pointSegDist(x, z, ax, az, bx, bz).d < r.width / 2) return r.surface;
      }
    }
    return 'none';
  }
}

