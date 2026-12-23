import * as THREE from 'three';
import { mergeObject } from '../engine/StaticBatcher';
import { FAR_SHADOW_LAYER } from '../engine/RendererAdapter';
import { largestTriangles, thinCards } from '../engine/MeshTools';
import { MAT } from '../engine/assets/procedural/Materials';
import type { IAssetRegistry } from '../engine/assets/IAssetProvider';

/**
 * 나무 무리: 카메라 가까이는 자세한 모형, 그 밖은 가벼운 모형, 아주 멀면 잎을 솎은 모형으로 나눠 그립니다.
 * 세 InstancedMesh 가 같은 자리 목록을 나눠 갖고, 카메라가 움직이면 어느 쪽에 넣을지 다시 가릅니다.
 */
export interface Template { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[]; lite?: Template }

const fields = new Set<TreeField>();
const farCache = new Map<string, Template | null>();
const NEAR = 62;
const MID = 150;
const last = new THREE.Vector3(1e9, 0, 0);
let dirty = false;
let long = false;
const count = [0, 0, 0];

export function toTemplate(obj: THREE.Object3D | null | undefined): Template | null {
  const m = obj ? mergeObject(obj) : null;
  return m ? { geometry: m.geometry, material: m.materials.length === 1 ? m.materials[0] : m.materials } : null;
}

/** 먼 거리용 원형 (없으면 null) */
export function farTemplate(assets: IAssetRegistry, id: string): Template | null {
  let t = farCache.get(id);
  if (t === undefined) {
    farCache.set(id, (t = toTemplate(assets.createFar?.(id))));
    const lite = t ? assets.createFar?.(id) : null;
    if (t && lite) {
      lite.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const card = m.material === MAT.leafCard || m.material === MAT.everCard;
        m.geometry = card ? thinCards(m.geometry, 3) : largestTriangles(m.geometry, Math.ceil(m.geometry.getAttribute('position').count / 9));
      });
      t.lite = toTemplate(lite) ?? undefined;
    }
  }
  return t;
}

export class TreeField {
  readonly group = new THREE.Group();
  /** 가까이 · 멀리 · 아주 멀리 */
  readonly levels: THREE.InstancedMesh[];
  /** 먼 그림자 지도용: 가벼운 모형으로 전부 (자리가 바뀌지 않아 다시 올릴 일이 없음) */
  private readonly shadow: THREE.InstancedMesh;
  private readonly sphere: THREE.Sphere;
  /** 무리 전체가 한 단계에 들었으면 그 단계, 섞였으면 -1 */
  private whole = -2;
  private readonly data: Float32Array;

  constructor(near: Template, far: Template, list: THREE.Matrix4[], name = '') {
    const n = list.length;
    this.data = new Float32Array(n * 16);
    list.forEach((m, i) => m.toArray(this.data, i * 16));
    const mk = (t: Template, tag: string): THREE.InstancedMesh => {
      const mesh = new THREE.InstancedMesh(t.geometry, t.material, n);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.name = `${name}${tag}`;
      mesh.userData.sharedGeometry = true;
      this.group.add(mesh);
      return mesh;
    };
    this.group.name = name;
    this.levels = [mk(near, '_near'), mk(far, '_far'), mk(far.lite ?? far, '_lite')];
    this.shadow = mk(far.lite ?? far, '_shadow');
    this.shadow.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    this.shadow.instanceMatrix.array.set(this.data);
    this.shadow.layers.set(FAR_SHADOW_LAYER);
    this.levels[0].instanceMatrix.array.set(this.data);
    this.levels[0].computeBoundingSphere();
    this.sphere = this.levels[0].boundingSphere!;
    for (const m of [...this.levels, this.shadow]) m.boundingSphere = this.sphere;
    this.castFar(long);
    this.levels[0].addEventListener('dispose', () => fields.delete(this));
    fields.add(this);
    dirty = true;
  }

  get meshes(): THREE.InstancedMesh[] {
    return [...this.levels, this.shadow];
  }

  castFar(on: boolean): void {
    this.levels[1].castShadow = this.levels[2].castShadow = on;
  }

  split(cam: THREE.Vector3): void {
    const d = this.sphere.center.distanceTo(cam), lo = d - this.sphere.radius, hi = d + this.sphere.radius;
    const whole = lo > MID ? 2 : lo > NEAR && hi < MID ? 1 : -1;
    if (whole >= 0 && whole === this.whole) return;
    this.whole = whole;
    const D = this.data;
    count.fill(0);
    for (let o = 0; o < D.length; o += 16) {
      let l = whole;
      if (l < 0) {
        const dx = D[o + 12] - cam.x, dy = D[o + 13] - cam.y, dz = D[o + 14] - cam.z, q = dx * dx + dy * dy + dz * dz;
        l = q < NEAR * NEAR ? 0 : q < MID * MID ? 1 : 2;
      }
      const T = this.levels[l].instanceMatrix.array as Float32Array, at = count[l]++ * 16;
      for (let k = 0; k < 16; k++) T[at + k] = D[o + k];
    }
    this.levels.forEach((m, l) => {
      m.count = count[l];
      m.visible = count[l] > 0;
      if (!count[l]) return;
      m.instanceMatrix.clearUpdateRanges();
      m.instanceMatrix.addUpdateRange(0, count[l] * 16);
      m.instanceMatrix.needsUpdate = true;
    });
  }
}

/** 매 프레임 호출 — 카메라가 4 m 넘게 움직였거나 새 무리가 생겼을 때만 다시 가름 */
export function updateTreeFields(cam: THREE.Vector3, sunLow: boolean): void {
  if (sunLow !== long) {
    // 해가 낮을 때만 멀리 선 나무의 긴 그림자가 발치까지 닿음
    long = sunLow;
    for (const f of fields) f.castFar(long);
  }
  if (!dirty && last.distanceToSquared(cam) < 16) return;
  dirty = false;
  last.copy(cam);
  for (const f of fields) f.split(cam);
}
