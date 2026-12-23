import * as THREE from 'three';
import type { AssetParams, IAssetRegistry } from '../engine/assets/IAssetProvider';
import { StaticBatcher } from '../engine/StaticBatcher';
import { VertexSink } from '../engine/VertexSink';
import { withFarDetail } from '../engine/assets/procedural/MeshBuilder';
import { FAR_SHADOW_LAYER } from '../engine/RendererAdapter';

export interface Placement {
  assetId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  params: AssetParams;
}

/** 정밀한 모형을 갈아 끼우는 칸 (m) */
const CELL = 48;
/** 먼 모형을 한 덩어리로 묶는 칸 (m) — CELL 의 배수 */
const CHUNK = 192;

interface FarMesh {
  mesh: THREE.Mesh;
  index: THREE.BufferAttribute;
  full: Uint32Array;
  parts: { cell: Cell; start: number; count: number }[];
  dirty: boolean;
}

interface Cell {
  items: Placement[];
  /** 칸 안의 것들이 차지하는 땅 */
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  far: StaticBatcher | null;
  meshes: FarMesh[];
  near: THREE.Group | null;
  want: boolean;
}

/**
 * 도성 그리기.
 * 집·담장 만여 채를 모두 정밀하게 두면 정점만 1GB 가 넘어 첫 로딩과 매 프레임이 무거우므로,
 * 윤곽만 있는 먼 모형을 늘 두고 주인공 둘레의 칸만 정밀한 모형으로 갈아 끼웁니다.
 * 정밀한 모형은 한 프레임에 정해진 시간만큼만 조립하고, 멀어지면 걷어냅니다.
 */
export class CityVisual {
  readonly group = new THREE.Group();
  private cells = new Map<number, Cell>();
  private farMeshes: FarMesh[] = [];
  private work: { cell: Cell; i: number; batch: StaticBatcher } | null = null;
  private lastX = 1e9;
  private lastZ = 1e9;
  private queue: Cell[] = [];
  /** 정밀한 모형을 두는 거리와 걷어내는 거리 (m) */
  nearIn = 105;
  nearOut = 145;

  constructor(private assets: IAssetRegistry) {
    this.group.name = 'city';
  }

  private cellAt(x: number, z: number): Cell {
    const k = Math.floor(x / CELL) * 8192 + Math.floor(z / CELL);
    let c = this.cells.get(k);
    if (!c) this.cells.set(k, (c = { items: [], x0: 1e9, z0: 1e9, x1: -1e9, z1: -1e9, far: new StaticBatcher(Infinity), meshes: [], near: null, want: false }));
    return c;
  }

  /** 먼 모형을 만들어 돌려줌 (충돌·문·등불 정보는 정밀한 것과 같음) */
  create(assetId: string, params: AssetParams): THREE.Object3D {
    return withFarDetail(() => this.assets.create(assetId, params));
  }

  /** 배치 하나 (obj = create 로 만든 먼 모형, 자리를 잡은 뒤) */
  add(p: Placement, obj: THREE.Object3D, footprint: [number, number]): void {
    const c = this.cellAt(p.x, p.z);
    c.items.push(p);
    const r = Math.hypot(footprint[0], footprint[1]) / 2;
    c.x0 = Math.min(c.x0, p.x - r);
    c.x1 = Math.max(c.x1, p.x + r);
    c.z0 = Math.min(c.z0, p.z - r);
    c.z1 = Math.max(c.z1, p.z + r);
    c.far!.add(obj);
    // 현판 글씨·깃발은 가까이에서만
    c.far!.loose.length = 0;
  }

  /** 먼 모형을 큰 칸·재질별로 묶음 */
  *buildFar(): Generator<void> {
    const chunks = new Map<string, Cell[]>();
    for (const c of this.cells.values()) {
      const p = c.items[0];
      const k = `${Math.floor(p.x / CHUNK)}_${Math.floor(p.z / CHUNK)}`;
      (chunks.get(k) ?? chunks.set(k, []).get(k)!).push(c);
    }
    for (const list of chunks.values()) {
      const mats = new Map<string, { material: THREE.Material; shadow: boolean; from: { cell: Cell; sink: VertexSink }[]; nv: number; ni: number }>();
      for (const cell of list) {
        for (const [key, b] of cell.far!.sinks) {
          const mk = key.slice(key.indexOf('|'));
          let m = mats.get(mk);
          if (!m) mats.set(mk, (m = { material: b.material, shadow: b.shadow, from: [], nv: 0, ni: 0 }));
          m.from.push({ cell, sink: b.sink });
          m.nv += b.sink.count;
          m.ni += b.sink.ni;
        }
      }
      for (const m of mats.values()) {
        const all = m.from[0].sink.blank();
        all.reserve(m.nv, m.ni);
        const parts: FarMesh['parts'] = [];
        for (const f of m.from) {
          const [start, count] = all.append(f.sink);
          parts.push({ cell: f.cell, start, count });
        }
        const g = all.build();
        const full = Uint32Array.from(g.index!.array);
        const index = g.index!;
        const mesh = new THREE.Mesh(g, m.material);
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.name = 'city_far';
        this.group.add(mesh);
        const fm: FarMesh = { mesh, index, full, parts, dirty: false };
        this.farMeshes.push(fm);
        for (const p of parts) p.cell.meshes.push(fm);
        if (m.shadow) {
          // 먼 그림자 지도에는 언제나 먼 모형 전체를 그림 (정점은 함께 쓰고 인덱스만 따로)
          const sg = new THREE.BufferGeometry();
          for (const n of Object.keys(g.attributes)) sg.setAttribute(n, g.attributes[n]);
          sg.setIndex(new THREE.BufferAttribute(g.index!.array.slice() as Uint16Array, 1));
          sg.boundingSphere = g.boundingSphere;
          sg.boundingBox = g.boundingBox;
          const sm = new THREE.Mesh(sg, m.material);
          sm.castShadow = true;
          sm.matrixAutoUpdate = false;
          sm.layers.set(FAR_SHADOW_LAYER);
          sm.name = 'city_far_shadow';
          this.group.add(sm);
        }
      }
      for (const c of list) c.far = null;
      yield;
    }
  }

  private static dist(c: Cell, x: number, z: number): number {
    return Math.hypot(Math.max(c.x0 - x, 0, x - c.x1), Math.max(c.z0 - z, 0, z - c.z1));
  }

  private scan(x: number, z: number): void {
    this.lastX = x;
    this.lastZ = z;
    this.queue.length = 0;
    for (const c of this.cells.values()) {
      const d = CityVisual.dist(c, x, z);
      if (c.near) {
        if (d > this.nearOut) this.drop(c);
        continue;
      }
      c.want = d < this.nearIn || (this.work?.cell === c && d < this.nearOut);
      if (c.want) this.queue.push(c);
    }
    this.queue.sort((a, b) => CityVisual.dist(a, x, z) - CityVisual.dist(b, x, z));
    if (this.work && !this.work.cell.want) this.work = null;
  }

  private drop(c: Cell): void {
    const g = c.near;
    if (!g) return;
    c.near = null;
    g.removeFromParent();
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    for (const f of c.meshes) f.dirty = true;
  }

  /** 모형 하나를 조립. 칸이 완성되면 true */
  private step(): boolean {
    let w = this.work;
    if (!w) {
      const cell = this.queue.find((c) => !c.near);
      if (!cell) return false;
      this.work = w = { cell, i: 0, batch: new StaticBatcher(Infinity) };
    }
    const c = w.cell;
    if (w.i < c.items.length) {
      const p = c.items[w.i++];
      const obj = this.assets.create(p.assetId, p.params);
      obj.position.set(p.x, p.y, p.z);
      obj.rotation.y = p.yaw;
      w.batch.add(obj);
      return false;
    }
    const g = w.batch.build('city_near');
    for (const m of g.children) {
      // 화면 밖에 있어도 한 번은 그려 그래픽 메모리로 미리 올림 (돌아볼 때 한꺼번에 올라가며 끊기지 않게)
      if (!(m as THREE.Mesh).isMesh || !m.frustumCulled) continue;
      m.frustumCulled = false;
      m.onAfterRender = () => {
        m.frustumCulled = true;
        m.onAfterRender = none;
      };
    }
    c.near = g;
    this.group.add(g);
    for (const f of c.meshes) f.dirty = true;
    this.queue = this.queue.filter((q) => q !== c);
    this.work = null;
    return true;
  }

  /** 정밀한 모형이 선 칸은 먼 모형에서 빼고 인덱스를 다시 채움 */
  private flush(): void {
    for (const f of this.farMeshes) {
      if (!f.dirty) continue;
      f.dirty = false;
      const out = f.index.array as Uint32Array;
      let n = 0;
      for (const p of f.parts) {
        if (p.cell.near) continue;
        out.set(f.full.subarray(p.start, p.start + p.count), n);
        n += p.count;
      }
      f.mesh.geometry.setDrawRange(0, n);
      f.mesh.visible = n > 0;
      f.index.needsUpdate = true;
    }
  }

  /** 매 프레임: 주인공 둘레의 칸을 budget(ms) 안에서 조금씩 조립 */
  update(x: number, z: number, budget = 2): void {
    if (Math.hypot(x - this.lastX, z - this.lastZ) > 3) this.scan(x, z);
    if (this.queue.length) {
      const near = CityVisual.dist(this.queue[0], x, z);
      const ms = near < 35 ? budget * 4 : near < 60 ? budget * 2 : budget;
      const t0 = performance.now();
      while (this.queue.length && !this.step() && performance.now() - t0 < ms);
    }
    this.flush();
  }

  /** 시작 지점 둘레를 미리 조립 (로딩 중) */
  *prime(x: number, z: number, r: number): Generator<number> {
    this.scan(x, z);
    const todo = this.queue.filter((c) => CityVisual.dist(c, x, z) < r).length;
    let done = 0;
    while (done < todo) {
      if (this.step()) done++;
      else if (!this.work) break;
      yield todo ? done / todo : 1;
    }
    this.flush();
  }

  get stats(): { items: number; near: number; waiting: number; cells: number } {
    let near = 0, items = 0;
    for (const c of this.cells.values()) {
      if (c.near) near++;
      items += c.items.length;
    }
    return { items, near, waiting: this.queue.length, cells: this.cells.size };
  }

  /** 에셋 제공자가 바뀜 — 정밀한 모형만 다시 만듦 */
  rebuild(): void {
    this.work = null;
    for (const c of this.cells.values()) this.drop(c);
    this.lastX = this.lastZ = 1e9;
    this.flush();
  }
}

function none(): void {}
