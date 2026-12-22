import * as THREE from 'three';
import type { Template } from './TreeField';

/**
 * 플레이어 둘레의 들풀. 세계 좌표에 고정된 칸마다 풀포기 하나를 두고, 걸음에 따라 새로 들어온 칸만 다시 심습니다.
 * (멀어지면 셰이더에서 스르르 작아짐)
 */
const CELL = 0.5;
const M = 128;
const S = new THREE.Vector3(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), MX = new THREE.Matrix4(), C = new THREE.Color();

function h2(x: number, z: number, s: number): number {
  let n = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(s, 2147483647);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export class GrassField {
  readonly mesh: THREE.InstancedMesh;
  private ci = 1e9;
  private cj = 1e9;
  private queue: number[] = [];

  constructor(tpl: Template, private height: (x: number, z: number) => number, private grass: (x: number, z: number) => number) {
    this.mesh = new THREE.InstancedMesh(tpl.geometry, tpl.material, M * M);
    this.mesh.name = 'grass_field';
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < M * M; i++) { this.mesh.setMatrixAt(i, zero); this.mesh.setColorAt(i, C.setRGB(1, 1, 1)); }
  }

  /** 땅이 바뀌었을 수 있을 때 (청크가 늦게 들어온 뒤 등) 모든 칸을 차례로 다시 심음 */
  refresh(): void {
    if (this.queue.length) return;
    const r = M / 2;
    for (let i = this.ci - r; i < this.ci + r; i++) for (let j = this.cj - r; j < this.cj + r; j++) this.queue.push(i, j);
  }

  update(x: number, z: number, visible: boolean): void {
    this.mesh.visible = visible;
    if (!visible) return;
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    if (ci !== this.ci || cj !== this.cj) {
      const r = M / 2, all = Math.abs(ci - this.ci) >= M || Math.abs(cj - this.cj) >= M;
      if (all) this.queue.length = 0;
      for (let i = ci - r; i < ci + r; i++) for (let j = cj - r; j < cj + r; j++) {
        if (all || i < this.ci - r || i >= this.ci + r || j < this.cj - r || j >= this.cj + r) this.queue.push(i, j);
      }
      this.ci = ci;
      this.cj = cj;
    }
    if (!this.queue.length) return;
    let n = 0;
    const r = M / 2;
    while (this.queue.length && n < 2200) {
      const j = this.queue.pop()!, i = this.queue.pop()!;
      if (i < ci - r || i >= ci + r || j < cj - r || j >= cj + r) continue;
      this.plant(i, j);
      n++;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  private plant(i: number, j: number): void {
    const k = (((i % M) + M) % M) * M + (((j % M) + M) % M);
    const x = (i + h2(i, j, 1)) * CELL, z = (j + h2(i, j, 2)) * CELL;
    const g = this.grass(x, z);
    // 무리 지어 자라게: 넓은 잡음으로 성긴 데와 우거진 데를 나눔
    const clump = h2(Math.floor(i / 5), Math.floor(j / 5), 3) * 0.6 + h2(Math.floor(i / 13), Math.floor(j / 13), 4) * 0.4;
    const s = g * (0.42 + clump * 0.75) > h2(i, j, 5) * 0.95 ? (0.2 + 0.24 * h2(i, j, 6)) * (0.6 + clump * 0.8) * Math.min(1, 0.45 + g) : 0;
    P.set(x, s > 0 ? this.height(x, z) - 0.02 : -999, z);
    MX.compose(P, Q.setFromAxisAngle(UP, h2(i, j, 7) * 6.283), S.set(s * 1.5, s * (0.75 + h2(i, j, 8) * 0.5), s * 1.5));
    this.mesh.setMatrixAt(k, MX);
    const d = 0.46 + h2(i, j, 9) * 0.26, dry = h2(i, j, 10) < 0.12 ? 1 : 0;
    this.mesh.setColorAt(k, C.setRGB(d * (1 + dry * 0.45), d * (1 + dry * 0.1), d));
  }
}
