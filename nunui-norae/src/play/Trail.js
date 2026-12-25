import * as THREE from 'three';

const S = 512;
const W = 64;
const T = S / W;

/** 눈 위에 남는 발자국과 미끄러진 자국. 사람을 따라다니는 64m 짜리 지도에 찍는다 */
export class Trail {
  constructor(terrain) {
    this.d = new Uint8Array(S * S);
    this.tex = new THREE.DataTexture(this.d, S, S, THREE.RedFormat, THREE.UnsignedByteType);
    this.tex.wrapS = this.tex.wrapT = THREE.RepeatWrapping;
    this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter;
    this.tex.unpackAlignment = 1;
    this.tex.needsUpdate = true;
    terrain.trail.value = this.tex;
    this.p = terrain.trailP.value;
    this.cx = null;
    this.cz = 0;
    this.last = null;
  }

  /** 새로 들어온 줄은 아무도 밟지 않은 눈이다 */
  move(x, z) {
    const cx = Math.floor(x * T);
    const cz = Math.floor(z * T);
    this.p.set(x, z, W, 0);
    if (this.cx === null || Math.abs(cx - this.cx) >= S / 2 || Math.abs(cz - this.cz) >= S / 2) {
      this.d.fill(0);
      this.dirty = true;
    } else {
      const m = S - 1;
      for (let i = this.cx; i !== cx; i += Math.sign(cx - this.cx)) {
        const c = (i + Math.sign(cx - this.cx) * (S / 2)) & m;
        for (let j = 0; j < S; j++) this.d[j * S + c] = 0;
        this.dirty = true;
      }
      for (let i = this.cz; i !== cz; i += Math.sign(cz - this.cz)) {
        const r = (i + Math.sign(cz - this.cz) * (S / 2)) & m;
        this.d.fill(0, r * S, r * S + S);
        this.dirty = true;
      }
    }
    this.cx = cx;
    this.cz = cz;
  }

  /** 길쭉한 자국 하나. a 는 놓인 방향 */
  stamp(x, z, a, len, wide, depth = 1) {
    if (this.cx === null || Math.abs(x - this.p.x) > W / 2 - 2 || Math.abs(z - this.p.y) > W / 2 - 2) return;
    const s = Math.sin(a);
    const c = Math.cos(a);
    const r = Math.ceil(Math.max(len, wide) * T) + 1;
    const X = x * T;
    const Z = z * T;
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const dx = (Math.floor(X) + i + 0.5 - X) / T;
      const dz = (Math.floor(Z) + j + 0.5 - Z) / T;
      const u = (dx * s + dz * c) / len;
      const v = (dx * c - dz * s) / wide;
      const k = 1 - (u * u + v * v);
      if (k <= 0) continue;
      const o = ((Math.floor(Z) + j) & (S - 1)) * S + ((Math.floor(X) + i) & (S - 1));
      const n = Math.min(255, k * 2.4 * depth * 255);
      if (n > this.d[o]) this.d[o] = n;
    }
    this.dirty = true;
  }

  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    this.tex.needsUpdate = true;
  }
}
