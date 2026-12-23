import * as THREE from 'three';
import type { AssetManifest, AssetManifestEntry } from '../../core/types';
import type { AssetParams, CharacterRig, FxResource, IAssetProvider, ImpostorResource, MountRig } from './IAssetProvider';
import { buildBuilding } from './procedural/BuildingFactory';
import { buildWall } from './procedural/WallFactory';
import { buildProp } from './procedural/PropFactory';
import { CharacterFactory, characterVariantCount } from './procedural/CharacterFactory';
import { ProceduralRig } from './procedural/ProceduralRig';
import { WeaponFactory } from './procedural/WeaponFactory';
import { MOUNT_BUILDERS, VehicleFactory } from './procedural/VehicleFactory';
import { FxFactory } from './procedural/FxFactory';
import { setPalette } from './procedural/Materials';

/** 알 수 없는 에셋 자리표시 (공유 자원) */
const MISSING_GEO = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
MISSING_GEO.userData.shared = true;
const MISSING_MAT = new THREE.MeshStandardMaterial({ color: 0xff00ff, roughness: 0.6 });
MISSING_MAT.name = 'missing_magenta';

/** 매니페스트에 없는 캐릭터를 요청했을 때 쓰는 기본 인물 */
const FALLBACK_CHARACTER: AssetManifestEntry = {
  assetId: '__fallback_character',
  category: 'character',
  procedural: {
    builder: 'character', body: 'male', hair: 'sangtu', hat: 'none', outfit: 'jeogori_baji',
    colors: { top: '#ff00ff', bottom: '#cfc5ae' },
  },
  astraUpgrade: { glbUrl: null },
};

export class ProceduralAssetProvider implements IAssetProvider {
  readonly mode = 'procedural-lowpoly' as const;
  manifest: AssetManifest | null = null;
  readonly characters = new CharacterFactory();
  readonly weapons = new WeaponFactory();
  readonly vehicles = new VehicleFactory();
  readonly fxFactory = new FxFactory();
  private readonly byId = new Map<string, AssetManifestEntry>();
  private readonly warned = new Set<string>();
  private missingImpostor: ImpostorResource | null = null;
  private missingFx: FxResource | null = null;

  async loadManifest(url: string): Promise<void> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`asset manifest ${url}: HTTP ${res.status}`);
    this.setManifest((await res.json()) as AssetManifest);
  }

  setManifest(m: AssetManifest): void {
    this.manifest = m;
    this.byId.clear();
    for (const e of m.assets) this.byId.set(e.assetId, e);
    setPalette(m.palette ?? {});
  }

  entry(assetId: string): AssetManifestEntry | undefined {
    return this.byId.get(assetId);
  }

  async getMesh(assetId: string, variant?: string): Promise<THREE.Object3D> {
    const v = variant !== undefined ? Number.parseInt(variant, 10) : 0;
    return this.build(assetId, { variant: Number.isFinite(v) ? v : 0 });
  }

  /** 동기 생성. 절대 throw 하지 않음 (실패 시 자홍색 상자) */
  build(assetId: string, params: AssetParams = {}): THREE.Object3D {
    const e = this.byId.get(assetId);
    if (!e) return this.missing(assetId, 'unknown asset id');
    try {
      const obj = this.dispatch(e, params);
      if (!obj) return this.missing(assetId, `unknown builder '${e.procedural.builder}' / kind '${String(e.procedural.kind ?? '')}'`);
      return this.tag(obj, assetId);
    } catch (err) {
      console.error(`[ProceduralAssetProvider] build failed: ${assetId}`, err);
      return this.missing(assetId, 'build error');
    }
  }

  private dispatch(e: AssetManifestEntry, params: AssetParams): THREE.Object3D | null {
    switch (e.procedural.builder) {
      case 'building': return buildBuilding(e, params);
      case 'wall': return buildWall(e, params);
      case 'prop': return buildProp(e, params);
      case 'character': {
        const v = typeof params.variant === 'number' ? params.variant : 0;
        const inst = this.characters.instantiate(e, v);
        return inst.root;
      }
      case 'impostor': {
        const r = this.impostor(e.assetId, typeof params.variant === 'number' ? params.variant : 0);
        const m = new THREE.Mesh(r.geometry, r.material);
        m.castShadow = true;
        const g = new THREE.Group();
        g.add(m);
        g.userData.height = r.height;
        return g;
      }
      case 'weapon': return this.weapons.build(e);
      case 'horse':
      case 'oxcart':
      case 'boat_ferry':
      case 'gama_carried': {
        // 정지 미리보기용 루트 (움직이려면 createMount 사용)
        const rig = this.buildMountFor(e);
        rig.root.userData.mountRig = true;
        return rig.root;
      }
      case 'cannon_cart':
      case 'gama': return this.vehicles.buildStatic(e);
      case 'fx': {
        const r = this.fx(e.assetId);
        const g = new THREE.Group();
        g.add(new THREE.Mesh(r.geometry, r.material));
        return g;
      }
      default: return null;
    }
  }

  buildCharacter(assetId: string, variant = 0): CharacterRig {
    let e = this.byId.get(assetId);
    if (e && e.procedural.builder === 'impostor') e = this.byId.get(String(e.procedural.source ?? ''));
    if (!e || e.procedural.builder !== 'character') {
      this.warnOnce(assetId, 'not a character — using fallback figure');
      e = FALLBACK_CHARACTER;
    }
    const inst = this.characters.instantiate(e, variant);
    this.tag(inst.root, assetId);
    return new ProceduralRig(inst.root, inst.mesh, inst.height, assetId);
  }

  /** 몸 도형만 미리 만들어 둠 */
  warmCharacter(assetId: string, variant = 0): void {
    const e = this.byId.get(assetId);
    if (e?.procedural.builder === 'character') this.characters.getTemplate(e, variant);
  }

  buildMount(assetId: string): MountRig {
    let e = this.byId.get(assetId);
    if (!e || !MOUNT_BUILDERS.has(String(e.procedural.builder))) {
      this.warnOnce(assetId, 'not a mount — using default horse');
      e = { assetId, category: 'vehicle', procedural: { builder: 'horse' }, astraUpgrade: { glbUrl: null } };
    }
    const rig = this.buildMountFor(e);
    this.tag(rig.root, assetId);
    return rig;
  }

  /** gama_carried 는 procedural.bearer (기본 npc_nobi) 캐릭터 4명을 가마꾼으로 붙임 */
  private buildMountFor(e: AssetManifestEntry): MountRig {
    if (e.procedural.builder !== 'gama_carried') return this.vehicles.buildMount(e);
    const bearerId = typeof e.procedural.bearer === 'string' ? e.procedural.bearer : 'npc_nobi';
    const nVar = this.variantCount(bearerId);
    return this.vehicles.buildMount(e, (i) => {
      const rig = this.buildCharacter(bearerId, i % nVar);
      rig.root.userData.bearer = true;
      return rig;
    });
  }

  /** imp_* 또는 캐릭터 id 모두 허용 */
  impostor(assetId: string, variant = 0): ImpostorResource {
    let e = this.byId.get(assetId);
    if (e && e.procedural.builder === 'impostor') e = this.byId.get(String(e.procedural.source ?? ''));
    if (!e || e.procedural.builder !== 'character') {
      this.warnOnce(assetId, 'no impostor source');
      if (!this.missingImpostor) {
        const g = new THREE.BoxGeometry(0.5, 1.7, 0.3).translate(0, 0.85, 0).toNonIndexed();
        this.missingImpostor = { geometry: g, material: MISSING_MAT, height: 1.7 };
      }
      return this.missingImpostor;
    }
    return this.characters.getImpostor(e, variant);
  }

  fx(assetId: string): FxResource {
    const e = this.byId.get(assetId);
    const r = e ? this.fxFactory.get(e) : null;
    if (r) return r;
    this.warnOnce(assetId, 'unknown fx');
    if (!this.missingFx) this.missingFx = { geometry: new THREE.BoxGeometry(0.1, 0.1, 0.1), material: MISSING_MAT };
    return this.missingFx;
  }

  variantCount(assetId: string): number {
    let e = this.byId.get(assetId);
    if (e && e.procedural.builder === 'impostor') e = this.byId.get(String(e.procedural.source ?? ''));
    return characterVariantCount(e);
  }

  private tag(obj: THREE.Object3D, assetId: string): THREE.Object3D {
    obj.userData = { ...obj.userData, assetId, source: 'procedural' };
    return obj;
  }

  private missing(assetId: string, why: string): THREE.Object3D {
    this.warnOnce(assetId, why);
    const g = new THREE.Group();
    const m = new THREE.Mesh(MISSING_GEO, MISSING_MAT);
    m.castShadow = true;
    m.name = 'missing';
    g.add(m);
    g.name = `missing:${assetId}`;
    g.userData = { assetId, source: 'procedural', missing: true };
    return g;
  }

  private warnOnce(assetId: string, why: string): void {
    if (this.warned.has(assetId)) return;
    this.warned.add(assetId);
    console.warn(`[ProceduralAssetProvider] ${assetId}: ${why}`);
  }

  dispose(): void {
    this.characters.dispose();
    this.weapons.dispose();
    this.vehicles.dispose();
    this.fxFactory.dispose();
    this.missingImpostor?.geometry.dispose();
    this.missingFx?.geometry.dispose();
    this.missingImpostor = null;
    this.missingFx = null;
  }
}
