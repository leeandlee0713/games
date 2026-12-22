import * as THREE from 'three';
import { mergeObject } from '../engine/StaticBatcher';
import type { IAssetRegistry } from '../engine/assets/IAssetProvider';

/**
 * 나무 무리: 카메라 가까이는 자세한 모형, 멀리는 가벼운 모형으로 나눠 그립니다.
 * 두 InstancedMesh 가 같은 자리 목록을 나눠 갖고, 카메라가 움직이면 어느 쪽에 넣을지 다시 가릅니다.
 */
export interface Template { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] }

const fields = new Set<TreeField>();
const farCache = new Map<string, Template | null>();
const NEAR = 62;
const last = new THREE.Vector3(1e9, 0, 0);
let dirty = false;

export function toTemplate(obj: THREE.Object3D | null | undefined): Template | null {
  const m = obj ? mergeObject(obj) : null;
  return m ? { geometry: m.geometry, material: m.materials.length === 1 ? m.materials[0] : m.materials } : null;
}

/** 먼 거리용 원형 (없으면 null) */
export function farTemplate(assets: IAssetRegistry, id: string): Template | null {
  let t = farCache.get(id);
  if (t === undefined) farCache.set(id, (t = toTemplate(assets.createFar?.(id))));
  return t;
}

export class TreeField {
  readonly near: THREE.InstancedMesh;
  readonly far: THREE.InstancedMesh;
  private readonly data: Float32Array;

  constructor(near: Template, far: Template, private readonly list: THREE.Matrix4[], name = '') {
    const n = list.length;
    this.data = new Float32Array(n * 16);
    list.forEach((m, i) => m.toArray(this.data, i * 16));
    const mk = (t: Template, tag: string): THREE.InstancedMesh => {
      const mesh = new THREE.InstancedMesh(t.geometry, t.material, n);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.name = `${name}${tag}`;
      mesh.userData.sharedGeometry = true;
      return mesh;
    };
    this.far = mk(far, '_far');
    this.near = mk(near, '_near');
    this.far.instanceMatrix.array.set(this.data);
    this.near.instanceMatrix.array.set(this.data);
    this.near.computeBoundingSphere();
    this.far.boundingSphere = this.near.boundingSphere!.clone();
    this.near.count = 0;
    this.near.visible = false;
    this.near.addEventListener('dispose', () => fields.delete(this));
    fields.add(this);
    dirty = true;
  }

  split(cam: THREE.Vector3): void {
    const bs = this.near.boundingSphere!;
    const outside = bs.center.distanceTo(cam) > bs.radius + NEAR;
    if (outside && this.near.count === 0 && this.far.count === this.list.length) return;
    const N = this.near.instanceMatrix.array as Float32Array, F = this.far.instanceMatrix.array as Float32Array, D = this.data;
    let a = 0, b = 0;
    for (let o = 0; o < D.length; o += 16) {
      const dx = D[o + 12] - cam.x, dy = D[o + 13] - cam.y, dz = D[o + 14] - cam.z;
      if (!outside && dx * dx + dy * dy + dz * dz < NEAR * NEAR) { for (let k = 0; k < 16; k++) N[a * 16 + k] = D[o + k]; a++; }
      else { for (let k = 0; k < 16; k++) F[b * 16 + k] = D[o + k]; b++; }
    }
    this.near.count = a;
    this.far.count = b;
    this.near.visible = a > 0;
    this.far.visible = b > 0;
    this.near.instanceMatrix.needsUpdate = this.far.instanceMatrix.needsUpdate = true;
  }
}

/** 매 프레임 호출 — 카메라가 4 m 넘게 움직였거나 새 무리가 생겼을 때만 다시 가름 */
export function updateTreeFields(cam: THREE.Vector3): void {
  if (!dirty && last.distanceToSquared(cam) < 16) return;
  dirty = false;
  last.copy(cam);
  for (const f of fields) f.split(cam);
}
