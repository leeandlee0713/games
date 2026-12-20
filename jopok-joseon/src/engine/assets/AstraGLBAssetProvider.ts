import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { AssetManifest, AssetManifestEntry } from '../../core/types';
import type { IAssetProvider } from './IAssetProvider';
import type { ProceduralAssetProvider } from './ProceduralAssetProvider';
import { enableSeasonShading, type Season } from './procedural/Materials';

/** 계절 셰이더(눈·젖음)를 입힐 GLB 범주 — 인물·탈것·무기·효과는 제외 */
const SEASON_CATEGORIES = new Set(['building', 'wall', 'prop']);

const DRACO_PATH = 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/';
const BASIS_PATH = 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/basis/';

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
    const p = this.loader()
      .loadAsync(url)
      .then((g) => {
        const scene = g.scene;
        scene.name = assetId;
        const e = this.entry(assetId);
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

  private loader(): GLTFLoader {
    if (!this.gltf) {
      this.gltf = new GLTFLoader();
      this.draco = new DRACOLoader();
      this.draco.setDecoderPath(DRACO_PATH);
      this.gltf.setDRACOLoader(this.draco);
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
    this.failed.clear();
    this.draco?.dispose();
    this.ktx2?.dispose();
    this.draco = null;
    this.ktx2 = null;
    this.gltf = null;
  }
}
