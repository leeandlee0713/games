import * as THREE from 'three';
import type { IAssetRegistry } from './assets/IAssetProvider';

type FxKind = 'smoke' | 'chip' | 'spark' | 'ring';

interface Particle {
  alive: boolean;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number; max: number;
  s0: number; s1: number;
  gravity: number; drag: number;
  spin: number; rot: number;
  r: number; g: number; b: number;
}

class Pool {
  readonly mesh: THREE.InstancedMesh;
  private ps: Particle[] = [];
  private next = 0;
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();
  private dir = new THREE.Vector3();
  private zAxis = new THREE.Vector3(0, 0, 1);

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, readonly cap: number, readonly kind: FxKind) {
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    for (let i = 0; i < cap; i++) {
      this.ps.push({ alive: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, s0: 1, s1: 1, gravity: 0, drag: 0, spin: 0, rot: 0, r: 1, g: 1, b: 1 });
    }
  }

  spawn(init: Partial<Particle> & { x: number; y: number; z: number }): void {
    const p = this.ps[this.next];
    this.next = (this.next + 1) % this.cap;
    Object.assign(p, { vx: 0, vy: 0, vz: 0, max: 1, s0: 1, s1: 1, gravity: 0, drag: 0, spin: 0, rot: Math.random() * 6.28, r: 1, g: 1, b: 1 }, init);
    p.life = p.max;
    p.alive = true;
  }

  update(dt: number): void {
    let n = 0;
    for (const p of this.ps) {
      if (!p.alive) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.alive = false;
        continue;
      }
      const k = Math.exp(-p.drag * dt);
      p.vx *= k;
      p.vz *= k;
      p.vy = p.vy * k - p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.gravity > 0 && p.y < -50) p.alive = false;
      p.rot += p.spin * dt;
      const t = 1 - p.life / p.max;
      const sc = p.s0 + (p.s1 - p.s0) * t;
      this.p.set(p.x, p.y, p.z);
      if (this.kind === 'spark') {
        this.dir.set(p.vx, p.vy, p.vz);
        const len = this.dir.length();
        if (len > 0.001) this.q.setFromUnitVectors(this.zAxis, this.dir.multiplyScalar(1 / len));
        this.s.set(sc, sc, sc * (0.6 + Math.min(3, len * 0.15)));
      } else if (this.kind === 'ring') {
        this.q.identity();
        this.s.set(sc, 1, sc);
      } else {
        this.e.set(p.rot, p.rot * 0.7, 0);
        this.q.setFromEuler(this.e);
        this.s.set(sc, sc, sc);
      }
      this.m4.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(n, this.m4);
      const fade = this.kind === 'chip' ? 1 : Math.min(1, p.life / (p.max * 0.5));
      this.c.setRGB(p.r * fade, p.g * fade, p.b * fade);
      this.mesh.setColorAt(n, this.c);
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

/** 타격 먼지·파편·불꽃·총연기·파문 */
export class FXSystem {
  private pools: Record<FxKind, Pool>;

  constructor(scene: THREE.Scene, assets: IAssetRegistry) {
    const make = (id: string, cap: number, kind: FxKind): Pool => {
      const r = assets.getFx(id);
      const p = new Pool(r.geometry, r.material, cap, kind);
      scene.add(p.mesh);
      return p;
    };
    this.pools = {
      smoke: make('fx_smoke', 220, 'smoke'),
      chip: make('fx_chip', 260, 'chip'),
      spark: make('fx_spark', 160, 'spark'),
      ring: make('fx_ring', 24, 'ring'),
    };
  }

  dust(pos: THREE.Vector3Like, n = 6, color = 0xb39a74, size = 0.45): void {
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) {
      this.pools.smoke.spawn({
        x: pos.x + (Math.random() - 0.5) * 0.4, y: pos.y + Math.random() * 0.3, z: pos.z + (Math.random() - 0.5) * 0.4,
        vx: (Math.random() - 0.5) * 2.2, vy: 0.4 + Math.random() * 1.1, vz: (Math.random() - 0.5) * 2.2,
        max: 0.7 + Math.random() * 0.6, s0: size * 0.4, s1: size * (1.1 + Math.random()), drag: 2.5, spin: (Math.random() - 0.5) * 2,
        r: c.r, g: c.g, b: c.b,
      });
    }
  }

  /** 맞은 자리: 둔기=먼지, 칼=검붉은 점 */
  hit(pos: THREE.Vector3Like, kind: 'blunt' | 'blade' | 'fist' | 'pierce' | 'arrow' | 'bullet' | 'stone', dir?: THREE.Vector3Like): void {
    const blade = kind === 'blade' || kind === 'pierce' || kind === 'arrow' || kind === 'bullet';
    const n = blade ? 9 : 6;
    for (let i = 0; i < n; i++) {
      const vx = (dir ? dir.x * 3 : 0) + (Math.random() - 0.5) * 3;
      const vz = (dir ? dir.z * 3 : 0) + (Math.random() - 0.5) * 3;
      this.pools.chip.spawn({
        x: pos.x, y: pos.y, z: pos.z, vx, vy: 1 + Math.random() * 2.5, vz,
        max: 0.5 + Math.random() * 0.4, s0: blade ? 0.5 : 0.7, s1: 0.2, gravity: 14, drag: 0.8, spin: 10,
        r: blade ? 0.45 : 0.62, g: blade ? 0.06 : 0.54, b: blade ? 0.05 : 0.42,
      });
    }
    this.dust(pos, blade ? 2 : 4, 0xc8b89a, 0.3);
  }

  sparks(pos: THREE.Vector3Like, n = 14): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 3 + Math.random() * 6;
      this.pools.spark.spawn({
        x: pos.x, y: pos.y, z: pos.z,
        vx: Math.cos(a) * sp, vy: 1 + Math.random() * 4, vz: Math.sin(a) * sp,
        max: 0.18 + Math.random() * 0.25, s0: 1, s1: 0.3, gravity: 12, drag: 1.5,
        r: 1, g: 0.75 + Math.random() * 0.2, b: 0.35,
      });
    }
  }

  /** 조총·화포 연기 */
  gunSmoke(pos: THREE.Vector3Like, dir: THREE.Vector3Like, big = false): void {
    for (let i = 0; i < (big ? 22 : 12); i++) {
      const sp = Math.random() * (big ? 5 : 3);
      this.pools.smoke.spawn({
        x: pos.x, y: pos.y, z: pos.z,
        vx: dir.x * sp + (Math.random() - 0.5), vy: dir.y * sp + Math.random() * 0.6, vz: dir.z * sp + (Math.random() - 0.5),
        max: 1.6 + Math.random() * 1.6, s0: big ? 0.6 : 0.3, s1: big ? 3.2 : 1.6, drag: 1.6, spin: (Math.random() - 0.5),
        r: 0.82, g: 0.8, b: 0.76,
      });
    }
    this.sparks(pos, big ? 18 : 8);
  }

  splash(pos: THREE.Vector3Like): void {
    for (let i = 0; i < 10; i++) {
      this.pools.chip.spawn({
        x: pos.x, y: pos.y, z: pos.z,
        vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 3, vz: (Math.random() - 0.5) * 3,
        max: 0.6, s0: 0.5, s1: 0.2, gravity: 14, r: 0.7, g: 0.82, b: 0.9,
      });
    }
    this.ring(pos, 1.6, 0x9fc4d4);
  }

  ring(pos: THREE.Vector3Like, radius: number, color = 0xffd9a0, life = 0.6): void {
    const c = new THREE.Color(color);
    this.pools.ring.spawn({ x: pos.x, y: pos.y + 0.05, z: pos.z, max: life, s0: radius * 0.2, s1: radius, r: c.r, g: c.g, b: c.b });
  }

  /** 부서짐 파편 (색 지정) */
  burst(pos: THREE.Vector3Like, color: number, n = 14): void {
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) {
      this.pools.chip.spawn({
        x: pos.x + (Math.random() - 0.5) * 0.6, y: pos.y + Math.random() * 0.5, z: pos.z + (Math.random() - 0.5) * 0.6,
        vx: (Math.random() - 0.5) * 5, vy: 2 + Math.random() * 4, vz: (Math.random() - 0.5) * 5,
        max: 1 + Math.random() * 0.8, s0: 1.4, s1: 0.8, gravity: 16, drag: 0.5, spin: 8,
        r: c.r * (0.8 + Math.random() * 0.3), g: c.g * (0.8 + Math.random() * 0.3), b: c.b * (0.8 + Math.random() * 0.3),
      });
    }
    this.dust(pos, 5, color, 0.6);
  }

  update(dt: number): void {
    for (const p of Object.values(this.pools)) p.update(dt);
  }
}
