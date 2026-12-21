import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { AssetManifest, AssetManifestEntry } from '../../core/types';
import type { IAssetProvider } from './IAssetProvider';
import type { ProceduralAssetProvider } from './ProceduralAssetProvider';
import { enableSeasonShading, type Season } from './procedural/Materials';

/** 계절 셰이더(눈·젖음)를 입힐 GLB 범주 — 인물·탈것·무기·효과는 제외 */
const SEASON_CATEGORIES = new Set(['building', 'wall', 'prop']);

/** 디코더는 배포본에 함께 실음 (public/libs — three 0.170 과 같은 판). 외부 CDN 의존 없음 */
const LIB_BASE = `${import.meta.env.BASE_URL ?? './'}libs/`;
const DRACO_PATH = `${LIB_BASE}draco/`;
const BASIS_PATH = `${LIB_BASE}basis/`;

/** LOD 전환 거리 기본값 (m) — 매니페스트 astraUpgrade.lodDistances 로 재정의 */
export const DEFAULT_LOD_DISTANCES: Record<string, number[]> = {
  building: [0, 70, 170],
  wall: [0, 55, 140],
  vehicle: [0, 40, 110],
  prop: [0, 35, 90],
};

/** 로드된 GLB 한 개의 자원 사용량 */
export interface GLBAssetInfo {
  assetId: string;
  url: string;
  ms: number;
  triangles: number[];
  textures: number;
  clips: number;
  lod: boolean;
  compression: string[];
}

/**
 * Astra GLB(PBR) 제공자. astraUpgrade.glbUrl 이 있는 에셋만 GLB 로 읽고,
 * 없거나 실패하면 절차적 제공자로 폴백합니다 (fallbacks 집계).
 * DRACO/KTX2 디코더는 실제 GLB 를 처음 읽을 때 지연 생성합니다.
 */
export class AstraGLBAssetProvider implements IAssetProvider {
  readonly mode = 'astra-glb-pbr' as const;
  readonly fallback: ProceduralAssetProvider;
  fallbacks = 0;

  private gltf: GLTFLoader | null = null;
  private draco: DRACOLoader | null = null;
  private ktx2: KTX2Loader | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly scenes = new Map<string, THREE.Object3D>();
  private readonly anims = new Map<string, THREE.AnimationClip[]>();
  private readonly pending = new Map<string, Promise<boolean>>();
  private readonly failed = new Set<string>();
  private readonly mixers = new Map<string, THREE.AnimationMixer>();
  /** 활엽수 GLB 의 잎 머티리얼 (겨울에 숨김) */
  private readonly foliageMats = new Set<THREE.Material>();
  private season: Season = 'summer';
  /** 에셋별 로드 정보 (디버그 패널·검증용) */
  readonly info = new Map<string, GLBAssetInfo>();

  constructor(fallback: ProceduralAssetProvider) {
    this.fallback = fallback;
  }

  get manifest(): AssetManifest | null {
    return this.fallback.manifest;
  }

  setRenderer(renderer: THREE.WebGLRenderer): void {
    this.renderer = renderer;
    if (this.ktx2) this.ktx2.detectSupport(renderer);
    else if (this.gltf) this.attachKTX2(this.gltf);
  }

  async loadManifest(url: string): Promise<void> {
    await this.fallback.loadManifest(url);
  }

  entry(assetId: string): AssetManifestEntry | undefined {
    return this.fallback.entry(assetId);
  }

  /** GLB 템플릿이 로드되어 있는지 */
  has(assetId: string): boolean {
    return this.scenes.has(assetId);
  }

  template(assetId: string): THREE.Object3D | null {
    return this.scenes.get(assetId) ?? null;
  }

  animations(assetId: string): THREE.AnimationClip[] {
    return this.anims.get(assetId) ?? [];
  }

  get loadedCount(): number {
    return this.scenes.size;
  }

  async preload(ids: string[]): Promise<void> {
    await Promise.allSettled(ids.map((id) => this.load(id)));
  }

  /** true = GLB 사용 가능 */
  load(assetId: string): Promise<boolean> {
    if (this.scenes.has(assetId)) return Promise.resolve(true);
    if (this.failed.has(assetId)) return Promise.resolve(false);
    const running = this.pending.get(assetId);
    if (running) return running;
    const url = this.entry(assetId)?.astraUpgrade.glbUrl;
    if (!url) return Promise.resolve(false);
    const t0 = performance.now();
    const p = this.loader()
      .loadAsync(url)
      .then((g) => {
        const e = this.entry(assetId);
        const scene = this.assembleLOD(g.scene, e);
        scene.name = assetId;
        const seasonal = !!e && SEASON_CATEGORIES.has(String(e.category));
        const deciduous = assetId.startsWith('tree_') && assetId !== 'tree_pine';
        scene.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) {
            m.castShadow = true;
            m.receiveShadow = true;
            // M3 계절: 공유 유니폼 기반 눈·젖음 (best effort — MeshStandard/Physical 계열만)
            if (seasonal) {
              const mats = Array.isArray(m.material) ? m.material : [m.material];
              for (const mat of mats) {
                enableSeasonShading(mat);
                if (deciduous && /leaf|leaves|foliage|canopy|잎/i.test(`${mat.name} ${m.name}`)) {
                  this.foliageMats.add(mat);
                  mat.visible = this.season !== 'winter';
                }
              }
            }
          }
        });
        scene.userData = { ...scene.userData, assetId, source: 'glb' };
        this.info.set(assetId, this.describe(assetId, url, scene, g, performance.now() - t0));
        this.scenes.set(assetId, scene);
        this.anims.set(assetId, g.animations ?? []);
        return true;
      })
      .catch((err: unknown) => {
        console.warn(`[AstraGLBAssetProvider] ${assetId}: GLB load failed (${url}) — procedural fallback`, err);
        this.failed.add(assetId);
        return false;
      })
      .finally(() => this.pending.delete(assetId));
    this.pending.set(assetId, p);
    return p;
  }

  /** 로드된 템플릿 복제 (스킨 메쉬 포함, 지오메트리·머티리얼 공유) */
  cloneTemplate(assetId: string): THREE.Object3D | null {
    const t = this.scenes.get(assetId);
    if (!t) return null;
    const c = skeletonClone(t);
    c.userData = { ...t.userData, assetId, source: 'glb' };
    const scale = this.entry(assetId)?.astraUpgrade.scale;
    if (typeof scale === 'number' && scale !== 1) c.scale.multiplyScalar(scale);
    return c;
  }

  async getMesh(assetId: string, variant?: string): Promise<THREE.Object3D> {
    const ok = await this.load(assetId);
    const c = ok ? this.cloneTemplate(assetId) : null;
    if (c) return c;
    this.fallbacks++;
    return this.fallback.getMesh(assetId, variant);
  }

  getAnimationMixer(entityId: string, root: THREE.Object3D): THREE.AnimationMixer | null {
    let m = this.mixers.get(entityId);
    if (!m || m.getRoot() !== root) {
      if (m) m.stopAllAction();
      m = new THREE.AnimationMixer(root);
      this.mixers.set(entityId, m);
    }
    return m;
  }

  releaseMixer(entityId: string): void {
    const m = this.mixers.get(entityId);
    if (!m) return;
    m.stopAllAction();
    m.uncacheRoot(m.getRoot());
    this.mixers.delete(entityId);
  }

  /** M3: GLB 활엽수 잎 숨김(겨울). 눈·젖음은 공유 유니폼이라 Materials.setSeasonState 가 처리 */
  setSeason(season: Season): void {
    if (season === this.season) return;
    this.season = season;
    for (const m of this.foliageMats) m.visible = season !== 'winter';
  }

  /**
   * 노드 이름 규약 'LOD0', 'LOD1', 'LOD2' … 가 형제로 있으면 THREE.LOD 로 조립.
   * (tools/astra/pipeline.mjs 가 이 구조로 내보냄. 직접 만든 GLB 도 같은 이름이면 그대로 동작)
   */
  private assembleLOD(scene: THREE.Group, e: AssetManifestEntry | undefined): THREE.Group {
    const groups: THREE.Object3D[] = [];
    scene.traverse((o) => {
      if (o.children.some((c) => /^LOD0$/i.test(c.name))) groups.push(o);
    });
    for (const parent of groups) {
      const levels = parent.children
        .filter((c) => /^LOD\d+$/i.test(c.name))
        .sort((a, b) => Number(a.name.slice(3)) - Number(b.name.slice(3)));
      if (levels.length < 2) continue;
      const cat = String(e?.category ?? 'prop');
      const dist = (e?.astraUpgrade as { lodDistances?: number[] } | undefined)?.lodDistances ?? DEFAULT_LOD_DISTANCES[cat] ?? DEFAULT_LOD_DISTANCES.prop;
      const lod = new THREE.LOD();
      lod.name = 'astra_lod';
      levels.forEach((lv, i) => {
        parent.remove(lv);
        // 낮은 단계는 그림자를 받기만 (그림자 맵 비용 절감)
        if (i > 0) lv.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = i < 2; });
        lod.addLevel(lv, dist[i] ?? (dist[dist.length - 1] ?? 60) * (i + 1), 4);
      });
      parent.add(lod);
    }
    return scene;
  }

  private describe(assetId: string, url: string, scene: THREE.Object3D, g: { parser: { json: { extensionsUsed?: string[] } }; animations: THREE.AnimationClip[] }, ms: number): GLBAssetInfo {
    const tris: number[] = [];
    const texs = new Set<THREE.Texture>();
    const countTris = (root: THREE.Object3D): number => {
      let t = 0;
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const geo = m.geometry;
        t += (geo.index ? geo.index.count : geo.getAttribute('position').count) / 3;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) for (const v of Object.values(mat)) if (v instanceof THREE.Texture) texs.add(v);
      });
      return Math.round(t);
    };
    let lod = false;
    scene.traverse((o) => {
      if ((o as THREE.LOD).isLOD && !lod) {
        lod = true;
        for (const l of (o as THREE.LOD).levels) tris.push(countTris(l.object));
      }
    });
    if (!lod) tris.push(countTris(scene));
    return {
      assetId, url, ms: Math.round(ms), triangles: tris, textures: texs.size, clips: g.animations?.length ?? 0, lod,
      compression: (g.parser.json.extensionsUsed ?? []).filter((x) => /draco|meshopt|basisu|quantization|webp/i.test(x)),
    };
  }

  private loader(): GLTFLoader {
    if (!this.gltf) {
      this.gltf = new GLTFLoader();
      this.draco = new DRACOLoader();
      this.draco.setDecoderPath(DRACO_PATH);
      this.gltf.setDRACOLoader(this.draco);
      this.gltf.setMeshoptDecoder(MeshoptDecoder);
      this.attachKTX2(this.gltf);
    }
    return this.gltf;
  }

  private attachKTX2(gltf: GLTFLoader): void {
    if (this.ktx2 || !this.renderer) return;
    this.ktx2 = new KTX2Loader();
    this.ktx2.setTranscoderPath(BASIS_PATH);
    this.ktx2.detectSupport(this.renderer);
    gltf.setKTX2Loader(this.ktx2);
  }

  dispose(): void {
    for (const id of [...this.mixers.keys()]) this.releaseMixer(id);
    for (const s of this.scenes.values()) {
      s.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry?.dispose();
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
          mat.dispose();
        }
      });
    }
    this.scenes.clear();
    this.anims.clear();
    this.info.clear();
    this.failed.clear();
    this.draco?.dispose();
    this.ktx2?.dispose();
    this.draco = null;
    this.ktx2 = null;
    this.gltf = null;
  }
}
