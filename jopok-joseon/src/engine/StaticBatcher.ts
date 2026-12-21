import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * 정적 월드 병합기: batchable 메쉬를 청크(기본 100m)·머티리얼·속성 구성별로 하나의 메쉬로 합칩니다.
 * 병합 불가 메쉬(텍스처 현판, GLB 등)는 월드 변환을 그대로 유지한 채 복제해 넣습니다.
 */
export class StaticBatcher {
  private buckets = new Map<string, { material: THREE.Material; geos: THREE.BufferGeometry[]; shadow: boolean }>();
  private loose: THREE.Object3D[] = [];

  constructor(private chunkSize = 100) {}

  add(obj: THREE.Object3D): void {
    obj.updateMatrixWorld(true);
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || (m as unknown as THREE.SkinnedMesh).isSkinnedMesh) return;
      const mat = m.material as THREE.Material;
      if (m.userData.batchable && !Array.isArray(m.material) && !(m as unknown as THREE.InstancedMesh).isInstancedMesh) {
        const g = m.geometry.clone();
        g.applyMatrix4(m.matrixWorld);
        g.computeBoundingSphere();
        const c = g.boundingSphere!.center;
        const key = `${Math.floor(c.x / this.chunkSize)}_${Math.floor(c.z / this.chunkSize)}|${mat.uuid}|${Object.keys(g.attributes).sort().join(',')}|${g.index ? 'i' : 'n'}`;
        let b = this.buckets.get(key);
        if (!b) {
          b = { material: mat, geos: [], shadow: m.castShadow };
          this.buckets.set(key, b);
        }
        b.geos.push(g);
      } else {
        const clone = m.clone();
        clone.matrixAutoUpdate = false;
        clone.matrix.copy(m.matrixWorld);
        clone.matrixWorldNeedsUpdate = true;
        this.loose.push(clone);
      }
    });
  }

  /** 지금까지 넣은 것들을 병합해 그룹으로 반환하고 내부를 비웁니다 */
  build(name = 'static'): THREE.Group {
    const out = new THREE.Group();
    out.name = name;
    for (const b of this.buckets.values()) {
      const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      if (!merged) continue;
      if (b.geos.length > 1) for (const g of b.geos) g.dispose();
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      const mesh = new THREE.Mesh(merged, b.material);
      mesh.castShadow = b.shadow;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.userData.merged = true;
      out.add(mesh);
    }
    for (const l of this.loose) out.add(l);
    this.buckets.clear();
    this.loose = [];
    return out;
  }
}

/**
 * 오브젝트 하나를 (머티리얼 그룹이 있는) 단일 지오메트리로 합칩니다 — InstancedMesh 용.
 * 로컬 좌표(루트 기준)를 유지합니다.
 */
export function mergeObject(obj: THREE.Object3D): { geometry: THREE.BufferGeometry; materials: THREE.Material[] } | null {
  obj.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(obj.matrixWorld).invert();
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material)) return;
    let g = m.geometry.clone();
    if (g.index) {
      const ni = g.toNonIndexed();
      g.dispose();
      g = ni;
    }
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'color' && name !== 'uv') g.deleteAttribute(name);
    if (!g.getAttribute('color')) {
      const n = g.getAttribute('position').count;
      const col = new Float32Array(n * 3).fill(1);
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    const list = byMat.get(m.material as THREE.Material) ?? [];
    list.push(g);
    byMat.set(m.material as THREE.Material, list);
  });
  if (byMat.size === 0) return null;
  const materials: THREE.Material[] = [];
  const parts: THREE.BufferGeometry[] = [];
  for (const [mat, geos] of byMat) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!merged) continue;
    materials.push(mat);
    parts.push(merged);
  }
  const geometry = parts.length === 1 ? parts[0] : mergeGeometries(parts, true);
  if (!geometry) return null;
  geometry.computeBoundingSphere();
  return { geometry, materials };
}
