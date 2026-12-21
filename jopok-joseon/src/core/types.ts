// 데이터 주도(Data-driven) 스키마 — public/data/*.json 의 형태를 정의합니다.
export type Vec2T = [number, number];
export type Vec3T = [number, number, number];
export type RectT = [number, number, number, number]; // x0, z0, x1, z1

// ───────────────────────── weapons.json ─────────────────────────
export type WeaponCategory = 'unarmed' | 'blunt' | 'blade' | 'polearm' | 'throw' | 'bow' | 'gun' | 'special';
export type DamageKind = 'fist' | 'blunt' | 'blade' | 'pierce' | 'stone' | 'arrow' | 'bullet' | 'explosion';

export interface MeleeAttackSpec {
  windup: number; active: number; recovery: number;
  damage: number; stun: number; range: number; arc: number;
  knockback: number; stamina: number;
  guardBreak?: boolean; knockdown?: boolean;
}

export interface RangedSpec {
  projectile: 'stone' | 'arrow' | 'bullet';
  speedMin: number; speedMax: number; drawTime: number;
  damageMin: number; damageMax: number; stun: number; gravity: number;
  spreadDeg: number; spreadMovingDeg: number;
  reloadTime: number; cooldown: number;
  ammoStart: number; ammoMax: number; ammoName: string;
  misfireRain: number; pierceArmor: boolean; maxRange: number;
}

export interface WeaponDef {
  id: string; name: string; hanja?: string;
  category: WeaponCategory; slot: number; playerUsable: boolean;
  lethal: boolean; damageKind: DamageKind;
  asset: string | null; grip: { pos: Vec3T; rot: Vec3T };
  light?: MeleeAttackSpec[]; heavy?: MeleeAttackSpec;
  guardPierce?: boolean; parryWindow: number; blockReduction: number;
  ranged?: RangedSpec;
  noise: number; heatOnUse: number; concealable: boolean;
  history: string; description: string;
}

// ───────────────────────── wanted_system.json ─────────────────────────
export interface CrimeDef {
  label: string; heat: number; minLevel?: number; levelBonus?: number;
  witnessRange?: number; heardRange?: number;
}
export interface UnitWeight { type: string; weight: number; max?: number }
export interface WantedLevelDef {
  level: number; minHeat: number; label: string; hanja: string;
  cooldown: number; searchRadius: number; maxUnits: number; spawnInterval: number;
  units: UnitWeight[]; nightUnits?: UnitWeight[];
  lethalForce: boolean; gateLockdown: boolean; barricades: boolean;
  anchaeStorm: boolean; poster: boolean;
  organizations: { hanyang: string; provincial: string };
  description: string;
}
export interface WantedConfig {
  version: number; maxHeat: number;
  levels: WantedLevelDef[];
  crimes: Record<string, CrimeDef>;
  witness: { range: number; nearRange: number; reportDelay: number };
  arrest: {
    bindTime: number; damoBindTime: number; struggleStep: number;
    confiscateRatio: number; confiscateWeapons: string[]; releaseHours: number; beating: string;
  };
  death: { fee: number; feeRatioCap: number; respawnHours: number };
  curfew: { fine: number; complyTime: number; fleeDistance: number; spotRange: number };
  hiding: { anchaeCooldownMult: number; damoDelay: number; stormDelay: number; minLevelForDamo: number };
  bounty: { base: number; perHeat: number };
  // M2
  disguise: { lookRateBase: number; lookRateNear: number; nearRange: number; decay: number; blownCooldown: number; passwordChance: number; passwordAskRange: number };
  bribe: { maxLevel: number; basePerLevel: number[]; curfewBase: number; yangbanDiscount: number; hopaeSuccess: number; hopaeSuccessYangban: number; cooldown: number };
  prison: {
    sentenceHoursPerLevel: number[]; barSuccesses: number; barStepsPerSuccess: number;
    guardCycle: Vec2T; guardWatch: Vec2T; caughtExtraHours: number;
    lureBeatDamage: number; lureMashTime: number; lureMashStep: number;
  };
}

// ───────────────────────── npc_schedules.json ─────────────────────────
export type FactionId = 'citizen' | 'law' | 'byeolgam' | 'geomgye' | 'bounty' | 'player' | 'mapo' | 'busang' | 'myeonghwajeok' | 'sujeok' | 'chaengmun' | 'deokdae' | 'samchae';
/** M3: 세력 다툼을 벌이는 조직 */
export type GangId = 'geomgye' | 'byeolgam' | 'mapo' | 'busang' | 'myeonghwajeok' | 'sujeok' | 'chaengmun' | 'deokdae' | 'samchae';
export const REGIONAL_GANGS = ['myeonghwajeok', 'sujeok', 'chaengmun', 'deokdae', 'samchae'] as const;
export type NpcRole =
  | 'citizen' | 'merchant' | 'watch' | 'police' | 'officer' | 'curfew' | 'damo' | 'guard'
  | 'soldier' | 'gunner' | 'archer' | 'cavalry' | 'geumbu' | 'cannon' | 'bounty' | 'gang';
export type DayPhase = 'dawn' | 'day' | 'dusk' | 'evening' | 'curfew';

export interface DropDef { item: string; chance: number; amount?: Vec2T }
export interface NpcTypeDef {
  asset: string; label: string; faction: FactionId; role: NpcRole; female: boolean;
  social: 'yangban' | 'jungin' | 'sangmin' | 'cheonmin' | 'official';
  hp: number; walk: number; run: number; brave: number;
  weapon: string | null; weaponPool?: string[]; armor: number; sight: number; money: Vec2T;
  drops?: DropDef[]; barks: string; blockChance: number; attackCooldown: Vec2T;
  canEnterAnchae: boolean; lantern?: boolean; mounted?: boolean; army?: boolean; tier: number;
  impostor: string;
}
export interface NpcSchedules {
  version: number;
  types: Record<string, NpcTypeDef>;
  phases: Record<DayPhase, { from: number; to: number; label: string }>;
  population: { radius: number; byPhase: Record<DayPhase, number> };
  spawnWeights: Record<DayPhase, Record<string, number>>;
  barks: Record<string, string[]>;
  lod: { near: number; mid: number; hysteresis: number; midTickHz: number; farTickHz: number };
}

// ───────────────────────── items_economy.json ─────────────────────────
export interface FoodDef { name: string; price: number; hp?: number; stamina?: number; drunk?: number; description: string }
export interface ItemsEconomy {
  version: number;
  currency: { name: string; hanja: string; units: { id: string; name: string; value: number }[]; note: string };
  startMoney: number;
  food: Record<string, FoodDef>;
  services: Record<string, { name: string; price: number; hours: number; description: string }>;
  fines: { curfew: number };
  medical: { hyeminseoFee: number; feeRatioCap: number };
  ammoPrices: Record<string, number>;
  referencePrices: { id: string; name: string; price: number | Vec2T; note?: string }[];
  contraband: { id: string; name: string; basePrice: number; heatIfSeen: number; note: string }[];
  // M2
  outfits: Record<string, OutfitDef>;
  outfitFromNpc: Record<string, string>;
  items: Record<string, ItemDef>;
  shops: ShopDefData[];
  fence: { marketDayBonus: number; note: string };
  gambling: GamblingDef[];
  vehicleHire: { gama: number };
}

export interface OutfitDef {
  name: string; short: string; hanja: string; asset: string; price: number; description: string;
  lookMult: number; nightLookMult?: number; marketBlend?: number; curfewWaveChance?: number;
  curfewExempt?: boolean; gwanaAccess?: boolean; gangFriendly?: boolean; bribeMult: number; blackMarket?: boolean;
  suspicious: { sprint: number; climb: number; roof: number; weapon: number; fight: number; crouch: number };
}
export interface ItemDef { name: string; price: number; contraband?: boolean; heal?: number; description: string }
export interface ShopDefData {
  id: string; type: 'clothes' | 'smithy' | 'pharmacy' | 'fence'; name: string; hanja: string;
  x: number; z: number; sign: string; greet: string;
  /** 'outfit:id' | 'item:id' | 'weapon:id:price' | 'ammo:weapon:qty:price' */
  stock: string[]; buys?: boolean; buyRatio?: number; open: Vec2T;
}
export interface GamblingDef { id: string; game: 'tujeon' | 'yut'; name: string; opponent: string; x: number; z: number; minBet: number; maxBet: number; houseEdge: number }

// ───────────────────────── asset_manifest.json ─────────────────────────
export type AssetCategory = 'character' | 'building' | 'wall' | 'prop' | 'weapon' | 'vehicle' | 'fx' | 'impostor';
export interface AssetTransformSpec {
  colliderHalfExtents?: Vec3T; pivotOffsetY?: number; lodDistances?: Vec3T;
}
export interface AssetManifestEntry {
  assetId: string; category: AssetCategory; label?: string;
  procedural: { builder: string; [k: string]: unknown };
  transform?: AssetTransformSpec;
  aiTags?: string[];
  astraUpgrade: {
    glbUrl: string | null; animations?: Record<string, string>; scale?: number; fit?: 'none' | 'stretch';
    /** M5: LOD 단계 전환 거리(m). 생략 시 범주 기본값 (AstraGLBAssetProvider.DEFAULT_LOD_DISTANCES) */
    lodDistances?: number[];
  };
}
export interface AssetManifest {
  version: number; defaultProvider: 'procedural-lowpoly' | 'astra-glb-pbr';
  palette: Record<string, string>;
  assets: AssetManifestEntry[];
}

// ───────────────────────── regions/hanyang_jongno.json ─────────────────────────
export interface TerrainDef {
  size: number; cell: number;
  northRise: { startZ: number; slope: number };
  hills: { name: string; x: number; z: number; height: number; sigma: number }[];
  stream: { name: string; hanja: string; z: number; floorHalf: number; bankHalf: number; depth: number; waterDepth: number };
  river: { name: string; hanja: string; bankZ: number; slope: number; maxDepth: number; waterY: number };
}
export interface RoadDef { id: string; name: string; hanja?: string; points: Vec2T[]; width: number; surface: 'dirt' | 'stone'; main?: boolean }
export interface AlleyDef { id: string; name: string; hanja?: string; points: Vec2T[]; width: number; flag?: 'pimatgol' }
export interface BridgeDef { id: string; name: string; hanja?: string; x: number; z: number; length: number; width: number; deckY: number; style: 'stone' | 'wood'; gauge?: boolean }
export interface StairDef { x: number; side: 1 | -1; width: number }
export interface GateDef { id: string; name: string; hanja: string; x: number; z: number; width: number; depth: number; archWidth: number; archHeight: number; baseHeight: number }
export interface WallDef { points: Vec2T[]; height: number; thickness: number; gate: GateDef }
export interface RowDef { id: string; road: string; side: 1 | -1; from: number; to: number; depth: number; setback: number; segment: number; gaps: Vec2T[] }
export type BlockStyle = 'choga' | 'giwa' | 'mixed' | 'yangban' | 'jumak_row' | 'warehouse' | 'field' | 'forest' | 'hillside' | 'market';
export interface BlockDef { id: string; rect: RectT; style: BlockStyle; laneX: number; laneZ: number; laneWidth: number; seed: number; density?: number; front?: 'north' | 'south' }
export interface CompoundDef { id: string; type: 'yangban' | 'gibang'; name?: string; x: number; z: number; w: number; d: number; rot: number }
export type LandmarkType = 'jonggak' | 'podocheong' | 'hyeminseo' | 'hwalteo' | 'geomgye_hut';
export interface LandmarkDef { id: string; type: LandmarkType; name: string; hanja?: string; x: number; z: number; w: number; d: number; rot: number }
export interface JumakDef { id: string; name: string; x: number; z: number; rot: number }
export interface StallLineDef { id: string; from: Vec2T; to: Vec2T; spacing: number; rot: number; merchantChance: number }
export interface StallGridDef { id: string; rect: RectT; spacing: Vec2T; rot: number; merchantChance: number }
export interface PropPlacement { type: string; x: number; z: number; rot?: number; scale?: number }
export interface PickupDef { weapon: string; x: number; z: number; ammo: number; crime?: string; respawn?: number }
export interface ZoneDef { name: string; rect: RectT; priority: number; inside: boolean }
export interface MapLabel { text: string; sub?: string; x: number; z: number; size: number; kind?: 'place' | 'water' | 'mountain' }
export interface PatrolDef { type: string; count: number; route: Vec2T[] }
export interface GuardDef { type: string; pos: Vec2T; yaw: number }

export interface HanyangMapData {
  version: number; id: string; name: string; era: string;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  terrain: TerrainDef;
  roads: RoadDef[]; alleys: AlleyDef[];
  bridges: BridgeDef[]; stairs: StairDef[];
  wall: WallDef; rows: RowDef[]; blocks: BlockDef[];
  compounds: CompoundDef[]; landmarks: LandmarkDef[]; jumak: JumakDef[];
  stallLines: StallLineDef[]; stallGrids: StallGridDef[];
  props: PropPlacement[]; stonePiles: Vec2T[]; pickups: PickupDef[];
  barricades: Vec2T[];
  zones: ZoneDef[];
  spawns: { player: Vec3T; hyeminseo: Vec3T; release: Vec3T; lawStations: Vec2T[]; gateInside: Vec2T; gateOutside: Vec2T };
  patrols: { day: PatrolDef[]; night: PatrolDef[]; guards: GuardDef[] };
  teleports: { name: string; x: number; z: number }[];
  labels: MapLabel[];
  m2: MapM2;
}

export interface MapM2 {
  fiveDayMarket: { id: string; name: string; hanja: string; cycle: Vec2T; rect: [number, number, number, number]; note: string };
  vehicles: { type: 'horse' | 'oxcart' | 'boat'; x: number; z: number; yaw: number; label: string; law?: boolean }[];
  clotheslines: { x: number; z: number; rot: number; outfit: string }[];
  riceStores: { x: number; z: number; label: string; stock: number; respawn: number }[];
  gamaStands: { x: number; z: number; yaw: number; label: string }[];
  gamaDestinations: { name: string; x: number; z: number }[];
  gamaProcession: { route: Vec2T[]; count: number };
  ferry: { x: number; z: number; label: string };
}

export interface GameData {
  weapons: Record<string, WeaponDef>;
  weaponList: WeaponDef[];
  wanted: WantedConfig;
  npc: NpcSchedules;
  economy: ItemsEconomy;
  manifest: AssetManifest;
  map: HanyangMapData;
  factions: FactionsData;
}

// ───────────────────────── M3: 세력 ─────────────────────────
export interface GangDef {
  id: GangId; name: string; hanja: string; color: string; flag: string; rep: number;
  members: string[]; boss: string;
  relations: Partial<Record<GangId, number>>;
  hideout: { x: number; z: number; name: string };
  perkFriendly: string;
  lawHater?: boolean;
}
export interface TurfDef {
  id: string; name: string; owner: GangId; rect: [number, number, number, number];
  stronghold: { x: number; z: number; name: string }; tribute: number;
}
export interface FactionsHanyang {
  standing: { max: number; word: string }[];
  factions: GangDef[];
  turfs: TurfDef[];
  rep: { assault: number; ko: number; kill: number; boss: number; aidEnemyHit: number; aidEnemyKo: number; lawAssaultForHater: number; favor: number; capture: number; dailyDrift: number };
  hostile: { recognition: number; ambushEvery: Vec2T; ambushSize: Vec2T };
  friendly: { discount: number; assistMaxWanted: number; assistSize: Vec2T; assistEvery: number; hideoutMaxWanted: number };
  turf: { membersNear: Vec2T; populateRange: number; guards: number; retakeChancePerDay: number; retakeGraceHours: number; allyGuards: number };
}
export interface FactionsData { version: number; hanyang: FactionsHanyang }
