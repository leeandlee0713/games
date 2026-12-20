import * as THREE from 'three';
import type { AssetManifest, AssetManifestEntry } from '../../core/types';
import type {
  AssetParams, AssetProviderMode, AssetStats, CharacterRig, FxResource, IAssetRegistry, ImpostorResource, MountRig,
} from './IAssetProvider';
import { ProceduralAssetProvider } from './ProceduralAssetProvider';
import { AstraGLBAssetProvider } from './AstraGLBAssetProvider';
import { GLBRig } from './GLBRig';
import { BODY_HEIGHT, type BodyType } from './procedural/CharacterFactory';
import { setPalette, setSeasonState, type Season } from './procedural/Materials';

/** procedural 빌드에서 GLB 복제본으로 옮겨 오는 게임플레이 userData */
const GAMEPLAY_KEYS = ['colliders', 'doors', 'lights', 'footprint', 'eaveHeight', 'ridgeHeight'] as const;

const _box = new THREE.Box3();
const _size = new THREE.Vector3();

/** GLB 말 — 클립(idle/walk/gallop)을 속도로 고르는 간단한 MountRig */
class GLBMountRig implements MountRig {
  readonly root: THREE.Object3D;
  readonly saddle: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions: Record<'idle' | 'walk' | 'gallop', THREE.AnimationAction | null>;
  private current: THREE.AnimationAction | null = null;

  constructor(root: THREE.Object3D, clips: THREE.AnimationClip[], map: Record<string, string>) {
    this.root = root;
    this.mixer = new THREE.AnimationMixer(root);
    const find = (k: string): THREE.AnimationAction | null => {
      const name = map[k] ?? k;
      const c = clips.find((x) => x.name === name) ?? clips.find((x) => x.name.toLowerCase().includes(k));
      return c ? this.mixer.clipAction(c) : null;
    };
    this.actions = { idle: find('idle'), walk: find('walk'), gallop: find('gallop') };
    const named = root.getObjectByName('saddle') ?? root.getObjectByName('Saddle');
    if (named) this.saddle = named;
    else {
      this.saddle = new THREE.Object3D();
      this.saddle.name = 'saddle';
      _box.setFromObject(root);
      this.saddle.position.set(0, _box.isEmpty() ? 1.47 : (_box.max.y - _box.min.y) * 0.78, 0);
      root.add(this.saddle);
    }
  }

  update(dt: number, speed: number): void {
    const s = Math.abs(speed);
    const next = (s > 3 ? this.actions.gallop : s > 0.2 ? this.actions.walk : this.actions.idle) ?? this.actions.walk ?? this.actions.idle;
    if (next && next !== this.current) {
      next.reset().fadeIn(0.2).play();
      this.current?.fadeOut(0.2);
      this.current = next;
    }
    if (this.current) this.current.timeScale = s > 3 ? Math.max(0.6, s / 6) : s > 0.2 ? Math.max(0.5, s / 1.6) : 1;
    this.mixer.update(dt);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    this.root.removeFromParent();
  }
}

export class AssetRegistry implements IAssetRegistry {
  manifest: AssetManifest = { version: 0, defaultProvider: 'procedural-lowpoly', palette: {}, assets: [] };
  mode: AssetProviderMode = 'procedural-lowpoly';
  readonly procedural = new ProceduralAssetProvider();
  private glb: AstraGLBAssetProvider | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly byId = new Map<string, AssetManifestEntry>();
  private fallbacks = 0;
  private season: Season = 'summer';

  async init(manifest: AssetManifest, mode?: AssetProviderMode): Promise<void> {
    this.manifest = manifest;
    setPalette(manifest.palette ?? {});
    this.procedural.setManifest(manifest);
    this.byId.clear();
    for (const e of manifest.assets) this.byId.set(e.assetId, e);
    const m = mode ?? manifest.defaultProvider ?? 'procedural-lowpoly';
    if (m === 'astra-glb-pbr') await this.setMode(m);
    else this.mode = 'procedural-lowpoly';
  }

  setRenderer(renderer: THREE.WebGLRenderer): void {
    this.renderer = renderer;
    this.glb?.setRenderer(renderer);
  }

  entry(assetId: string): AssetManifestEntry | undefined {
    return this.byId.get(assetId);
  }

  private glbReady(assetId: string): boolean {
    return this.mode === 'astra-glb-pbr' && !!this.glb && this.glb.has(assetId);
  }

  create(assetId: string, params: AssetParams = {}): THREE.Object3D {
    if (this.glbReady(assetId)) {
      const obj = this.createFromGLB(assetId, params);
      if (obj) return obj;
    }
    if (this.mode === 'astra-glb-pbr') this.fallbacks++;
    return this.procedural.build(assetId, params);
  }

  private createFromGLB(assetId: string, params: AssetParams): THREE.Object3D | null {
    const glb = this.glb;
    const tpl = glb?.template(assetId);
    if (!glb || !tpl) return null;
    const clone = glb.cloneTemplate(assetId);
    if (!clone) return null;
    const e = this.byId.get(assetId);
    const fit = e?.astraUpgrade.fit ?? 'none';
    if (fit === 'stretch') {
      _box.setFromObject(tpl);
      _box.getSize(_size);
      const sx = typeof params.w === 'number' && _size.x > 1e-4 ? params.w / _size.x : null;
      const sz = typeof params.d === 'number' && _size.z > 1e-4 ? params.d / _size.z : null;
      const sy = typeof params.h === 'number' && _size.y > 1e-4 ? params.h / _size.y : null;
      const given = [sx, sy, sz].filter((v): v is number => v !== null);
      const avg = given.length ? given.reduce((a, b) => a + b, 0) / given.length : e?.astraUpgrade.scale ?? 1;
      clone.scale.set(sx ?? avg, sy ?? avg, sz ?? avg);
    }
    // 충돌·문·조명 등은 같은 id+params 의 절차적 빌드에서 그대로 복사 → 게임플레이 동일
    const proc = this.procedural.build(assetId, params);
    for (const k of GAMEPLAY_KEYS) {
      const v = proc.userData[k];
      if (v !== undefined) clone.userData[k] = JSON.parse(JSON.stringify(v));
    }
    clone.userData.assetId = assetId;
    clone.userData.source = 'glb';
    proc.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry && !m.geometry.userData.shared) m.geometry.dispose();
    });
    proc.removeFromParent();
    return clone;
  }

  async getMesh(assetId: string, variant?: string, params?: AssetParams): Promise<THREE.Object3D> {
    if (this.mode === 'astra-glb-pbr' && this.glb && this.byId.get(assetId)?.astraUpgrade.glbUrl) {
      await this.glb.load(assetId);
    }
    const p: AssetParams = { ...(params ?? {}) };
    if (variant !== undefined && p.variant === undefined) {
      const v = Number.parseInt(variant, 10);
      if (Number.isFinite(v)) p.variant = v;
    }
    return this.create(assetId, p);
  }

  createCharacter(assetId: string, variant = 0): CharacterRig {
    const glb = this.glb;
    if (this.glbReady(assetId) && glb) {
      const clips = glb.animations(assetId);
      const root = clips.length > 0 ? glb.cloneTemplate(assetId) : null;
      if (root) {
        const e = this.byId.get(assetId);
        const body = String(e?.procedural.body ?? 'male') as BodyType;
        const height = BODY_HEIGHT[body] ?? 1.68;
        return new GLBRig(root, clips, e?.astraUpgrade.animations ?? {}, height, assetId);
      }
    }
    if (this.mode === 'astra-glb-pbr') this.fallbacks++;
    return this.procedural.buildCharacter(assetId, variant);
  }

  createMount(assetId: string): MountRig {
    const glb = this.glb;
    if (this.glbReady(assetId) && glb) {
      const root = glb.cloneTemplate(assetId);
      const clips = glb.animations(assetId);
      if (root && clips.length > 0) return new GLBMountRig(root, clips, this.byId.get(assetId)?.astraUpgrade.animations ?? {});
    }
    if (this.mode === 'astra-glb-pbr') this.fallbacks++;
    return this.procedural.buildMount(assetId);
  }

  getImpostor(assetId: string, variant = 0): ImpostorResource {
    return this.procedural.impostor(assetId, variant);
  }

  getFx(assetId: string): FxResource {
    return this.procedural.fx(assetId);
  }

  /**
   * M3 계절 외관 — 공유 머티리얼(유니폼·visible)만 바꿈. 매 프레임 호출해도 값 변화가 작으면 아무 일도 하지 않음.
   * 권장 호출: setSeason(season, timeWeather.snowCover, timeWeather.wetness)
   */
  setSeason(season: Season, snow01: number, wet01: number): void {
    setSeasonState(season, snow01, wet01);
    this.season = season;
    this.glb?.setSeason(season);
  }

  variantCount(assetId: string): number {
    return this.procedural.variantCount(assetId);
  }

  async setMode(mode: AssetProviderMode): Promise<AssetStats> {
    if (mode === 'astra-glb-pbr') {
      if (!this.glb) {
        this.glb = new AstraGLBAssetProvider(this.procedural);
        if (this.renderer) this.glb.setRenderer(this.renderer);
        this.glb.setSeason(this.season);
      }
      const ids = this.manifest.assets.filter((a) => !!a.astraUpgrade?.glbUrl).map((a) => a.assetId);
      await Promise.allSettled(ids.map((id) => (this.glb as AstraGLBAssetProvider).load(id)));
      this.mode = 'astra-glb-pbr';
    } else {
      this.mode = 'procedural-lowpoly';
    }
    return this.stats();
  }

  stats(): AssetStats {
    return {
      mode: this.mode,
      glbDeclared: this.manifest.assets.filter((a) => !!a.astraUpgrade?.glbUrl).length,
      glbLoaded: this.glb?.loadedCount ?? 0,
      total: this.manifest.assets.length,
      fallbacks: this.fallbacks + (this.glb?.fallbacks ?? 0),
    };
  }

  dispose(): void {
    this.glb?.dispose();
    this.glb = null;
    this.procedural.dispose();
  }
}
