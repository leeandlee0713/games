import type { FactionSystem } from '../gameplay/FactionSystem';
import type { DynamicEventSystem } from '../gameplay/DynamicEventSystem';
import type { SeasonSystem } from '../world/SeasonSystem';
import type * as THREE from 'three';
import type { EventBus } from './EventBus';
import type { GameData } from './types';
import type { Input } from './Input';
import type { TimeWeatherSystem } from './TimeWeatherSystem';
import type { SaveSystem } from './SaveSystem';
import type { IAssetRegistry } from '../engine/assets/IAssetProvider';
import type { RendererAdapter } from '../engine/RendererAdapter';
import type { PhysicsWorld } from '../engine/PhysicsWorld';
import type { AudioSynth } from '../engine/AudioSynth';
import type { CameraRig } from '../engine/CameraRig';
import type { FXSystem } from '../engine/FXSystem';
import type { Terrain } from '../world/Terrain';
import type { NavGrid } from '../world/NavGrid';
import type { Zones } from '../world/Zones';
import type { HanyangWorld } from '../world/HanyangWorld';
import type { ActorIndex } from '../gameplay/Actor';
import type { CombatSystem } from '../gameplay/CombatSystem';
import type { Projectiles } from '../gameplay/Projectiles';
import type { WantedSystem } from '../gameplay/WantedSystem';
import type { PlayerController } from '../gameplay/PlayerController';
import type { NPCScheduler } from '../ai/NPCScheduler';
import type { IHud } from '../ui/HudTypes';

/** 모든 시스템이 공유하는 참조 묶음 (GameEngine 이 채움) */
import type { DisguiseSystem } from '../gameplay/DisguiseSystem';
import type { EconomySystem } from '../gameplay/EconomySystem';
import type { InteriorSystem } from '../gameplay/InteriorSystem';
import type { MerchantTrade } from '../gameplay/MerchantTrade';
import type { PrisonSystem } from '../gameplay/PrisonSystem';
import type { MarketSpawner } from '../world/MarketSpawner';
import type { VehicleSystem } from '../gameplay/VehicleSystem';

export interface GameContext {
  bus: EventBus;
  data: GameData;
  input: Input;
  time: TimeWeatherSystem;
  save: SaveSystem;
  assets: IAssetRegistry;
  renderer: RendererAdapter;
  scene: THREE.Scene;
  physics: PhysicsWorld;
  audio: AudioSynth;
  camera: CameraRig;
  fx: FXSystem;
  terrain: Terrain;
  nav: NavGrid;
  zones: Zones;
  world: HanyangWorld;
  actors: ActorIndex;
  combat: CombatSystem;
  projectiles: Projectiles;
  wanted: WantedSystem;
  player: PlayerController;
  npcs: NPCScheduler;
  // M2
  disguise: DisguiseSystem;
  economy: EconomySystem;
  prison: PrisonSystem;
  interiors: InteriorSystem;
  merchants: MerchantTrade;
  market: MarketSpawner;
  vehicles: VehicleSystem;
  // M3
  factions: FactionSystem;
  events: DynamicEventSystem;
  seasons: SeasonSystem;
  hud: IHud;
  /** 실시간 누적 (초) */
  now: number;
  /** 히트스톱·슬로모션 배율 (1 = 정상) */
  simScale: number;
  god: boolean;
  /** 이번 판 통계 */
  stats: Record<string, number>;
  /** M4 팔도 (데이터를 못 읽으면 없음) */
  region?: import('../gameplay/RegionSystem').RegionSystem;
  /** 플레이 설정 (시점·감도·소리) */
  settings?: import('./Settings').Settings;
  /** 시점 모드에 맞게 포인터 잠금 다시 맞추기 */
  engineRelock?: () => void;
  /** 지도에서 고른 곳으로 자동 이동 */
  autoTravel?: import('../gameplay/AutoTravel').AutoTravel;
  repair?: import('../gameplay/RepairSystem').RepairSystem;
}
