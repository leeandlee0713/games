import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { VertexSink } from './VertexSink';
import { weld } from './MeshTools';
import { finish } from '../core/Steps';

/**
 * 정적 월드 병합기: batchable 메쉬를 청크(기본 100m)·머티리얼·속성 구성별로 하나의 메쉬로 합칩니다.
 * 병합 불가 메쉬(텍스처 현판, GLB 등)는 월드 변환을 그대로 유지한 채 복제해 넣습니다.
 */
/** 순회하되 THREE.LOD 를 만나면 onLOD 로 넘기고 그 아래는 내려가지 않음 */
export function traverseSkippingLOD(root: THREE.Object3D, onLOD: (lod: THREE.LOD) => void, visit: (o: THREE.Object3D) => void): void {
  if ((root as THREE.LOD).isLOD) { onLOD(root as THREE.LOD); return; }
  visit(root);
  for (const c of root.children) traverseSkippingLOD(c, onLOD, visit);
}

/** LOD 묶음에서는 가장 정밀한 단계(LOD0)만 순회 — 인스턴싱용 병합 */
function traverseLOD0(root: THREE.Object3D, visit: (o: THREE.Object3D) => void): void {
  traverseSkippingLOD(root, (lod) => {
    const l0 = lod.levels[0]?.object;
    if (l0) l0.traverse(visit);
  }, visit);
}

export interface SinkBucket {
  material: THREE.Material;
  sink: VertexSink;
  shadow: boolean;
}

const _c = new THREE.Vector3();

export class StaticBatcher {
  private buckets = new Map<string, { material: THREE.Material; geos: THREE.BufferGeometry[]; shadow: boolean }>();
  /** 절차적 모형: 만들자마자 한 덩어리에 이어 붙임 */
  readonly sinks = new Map<string, SinkBucket>();
  readonly loose: THREE.Object3D[] = [];

  constructor(private chunkSize = 100) {}

  private cellOf(v: number): number {
    return this.chunkSize === Infinity ? 0 : Math.floor(v / this.chunkSize);
  }

  add(obj: THREE.Object3D): void {
    obj.updateMatrixWorld(true);
    // GLB 정적 메쉬도 머티리얼별로 병합 (집마다 드로콜이 생기지 않게)
    const glb = obj.userData?.source === 'glb';
    traverseSkippingLOD(obj, (lod) => this.addLOD(lod), (o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || (m as unknown as THREE.SkinnedMesh).isSkinnedMesh) return;
      const mat = m.material as THREE.Material;
      if ((m.userData.batchable || glb) && !Array.isArray(m.material) && !(m as unknown as THREE.InstancedMesh).isInstancedMesh) {
        const layout = VertexSink.layoutOf(m.geometry);
        if (layout) {
          if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
          _c.copy(m.geometry.boundingSphere!.center).applyMatrix4(m.matrixWorld);
          const key = `${this.cellOf(_c.x)}_${this.cellOf(_c.z)}|${mat.uuid}|${layout}`;
          let b = this.sinks.get(key);
          if (!b) this.sinks.set(key, (b = { material: mat, sink: VertexSink.forGeometry(m.geometry), shadow: m.castShadow }));
          b.sink.add(m.geometry, m.matrixWorld);
          return;
        }
        const g = m.geometry.clone();
        g.applyMatrix4(m.matrixWorld);
        g.computeBoundingSphere();
        const c = g.boundingSphere!.center;
        const key = `${this.cellOf(c.x)}_${this.cellOf(c.z)}|${mat.uuid}|${Object.keys(g.attributes).sort().join(',')}|${g.index ? 'i' : 'n'}`;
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

  /**
   * M5: GLB LOD 묶음 — 같은 칸(chunkSize)·같은 단계·같은 머티리얼끼리 병합해 칸마다 THREE.LOD 하나로 만듦.
   * (집집마다 LOD 를 두면 드로콜이 건물 수만큼 늘어남)
   */
  private lodCells = new Map<string, { center: THREE.Vector3; dist: number[]; levels: Map<string, { material: THREE.Material; geos: THREE.BufferGeometry[]; shadow: boolean }>[] }>();

  private addLOD(lod: THREE.LOD): void {
    lod.updateMatrixWorld(true);
    const wp = new THREE.Vector3().setFromMatrixPosition(lod.matrixWorld);
    const size = this.chunkSize === Infinity ? 60 : this.chunkSize;
    const cx = Math.floor(wp.x / size);
    const cz = Math.floor(wp.z / size);
    const ck = `${cx}_${cz}`;
    let cell = this.lodCells.get(ck);
    if (!cell) {
      cell = { center: new THREE.Vector3((cx + 0.5) * size, 0, (cz + 0.5) * size), dist: lod.levels.map((l) => l.distance), levels: [] };
      this.lodCells.set(ck, cell);
    }
    lod.levels.forEach((lv, i) => {
      const bucket = (cell.levels[i] ??= new Map());
      if (cell.dist[i] === undefined) cell.dist[i] = lv.distance;
      lv.object.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || Array.isArray(m.material) || (m as unknown as THREE.SkinnedMesh).isSkinnedMesh) return;
        const g = m.geometry.clone();
        g.applyMatrix4(m.matrixWorld);
        g.translate(-cell.center.x, 0, -cell.center.z);
        const mat = m.material as THREE.Material;
        const key = `${mat.uuid}|${Object.keys(g.attributes).sort().join(',')}|${g.index ? 'i' : 'n'}`;
        let b = bucket.get(key);
        if (!b) bucket.set(key, (b = { material: mat, geos: [], shadow: m.castShadow }));
        b.geos.push(g);
      });
    });
  }

  private buildLODCells(out: THREE.Group): void {
    for (const cell of this.lodCells.values()) {
      const lod = new THREE.LOD();
      lod.name = 'astra_lod_cell';
      lod.position.copy(cell.center);
      cell.levels.forEach((bucket, i) => {
        const g = new THREE.Group();
        for (const b of bucket.values()) {
          const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
          if (!merged) continue;
          if (b.geos.length > 1) for (const x of b.geos) x.dispose();
          merged.computeBoundingSphere();
          const mesh = new THREE.Mesh(merged, b.material);
          mesh.castShadow = b.shadow;
          mesh.receiveShadow = true;
          g.add(mesh);
        }
        lod.addLevel(g, cell.dist[i] ?? 60 * (i + 1), 4);
      });
      lod.updateMatrixWorld(true);
      out.add(lod);
    }
    this.lodCells.clear();
  }

  /** 지금까지 넣은 것들을 병합해 그룹으로 반환하고 내부를 비웁니다 */
  build(name = 'static'): THREE.Group {
    return finish(this.buildSteps(name));
  }

  /** build 를 덩어리마다 쉬어 가며 함 */
  *buildSteps(name = 'static'): Generator<void, THREE.Group> {
    const out = new THREE.Group();
    out.name = name;
    this.buildLODCells(out);
    for (const b of this.sinks.values()) {
      const mesh = new THREE.Mesh(yield* b.sink.buildSteps(), b.material);
      mesh.castShadow = b.shadow;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.userData.merged = true;
      out.add(mesh);
      yield;
    }
    this.sinks.clear();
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
      yield;
    }
    for (const l of this.loose) out.add(l);
    this.buckets.clear();
    this.loose.length = 0;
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
  traverseLOD0(obj, (o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || Array.isArray(m.material)) return;
    let g = m.geometry.clone();
    if (g.index) {
      const ni = g.toNonIndexed();
      g.dispose();
      g = ni;
    }
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'color' && name !== 'uv' && name !== 'aTex') g.deleteAttribute(name);
    if (!g.getAttribute('color')) {
      const n = g.getAttribute('position').count;
      const col = new Float32Array(n * 3).fill(1);
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    if (!g.getAttribute('aTex')) g.setAttribute('aTex', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 3), 3));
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
  return { geometry: weld(geometry), materials };
}
