import * as THREE from 'three';
import type { IAssetRegistry } from '../engine/assets/IAssetProvider';

interface Batch {
  mesh: THREE.InstancedMesh;
  count: number;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _up = new THREE.Vector3(0, 1, 0);
const _lie = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

/** 중거리(60~180 m) NPC — 임포스터 InstancedMesh (매 프레임 다시 채움) */
export class Impostors {
  private batches = new Map<string, Batch>();
  readonly group = new THREE.Group();

  constructor(private assets: IAssetRegistry, private cap = 160) {
    this.group.name = 'impostors';
  }

  private batch(id: string): Batch {
    let b = this.batches.get(id);
    if (!b) {
      const res = this.assets.getImpostor(id);
      const mesh = new THREE.InstancedMesh(res.geometry, res.material, this.cap);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.name = `imp_${id}`;
      this.group.add(mesh);
      b = { mesh, count: 0 };
      this.batches.set(id, b);
    }
    return b;
  }

  begin(): void {
    for (const b of this.batches.values()) b.count = 0;
  }

  push(id: string, x: number, y: number, z: number, yaw: number, lying: boolean): void {
    const b = this.batch(id);
    if (b.count >= this.cap) return;
    _q.setFromAxisAngle(_up, yaw);
    if (lying) _q.multiply(_lie);
    _p.set(x, y + (lying ? 0.15 : 0), z);
    _m.compose(_p, _q, _s);
    b.mesh.setMatrixAt(b.count++, _m);
  }

  end(): void {
    for (const b of this.batches.values()) {
      b.mesh.count = b.count;
      b.mesh.visible = b.count > 0;
      if (!b.count) continue;
      const m = b.mesh.instanceMatrix;
      m.clearUpdateRanges();
      m.addUpdateRange(0, b.count * 16);
      m.needsUpdate = true;
    }
  }

  /** 에셋 제공자 교체 시 */
  reset(): void {
    for (const b of this.batches.values()) {
      b.mesh.removeFromParent();
      b.mesh.dispose();
    }
    this.batches.clear();
  }
}
