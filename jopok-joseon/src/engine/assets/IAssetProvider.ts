import type * as THREE from 'three';
import type { AssetManifest, AssetManifestEntry, AssetTransformSpec } from '../../core/types';

export type { AssetTransformSpec };

/**
 * 게임 로직은 Three.js 메쉬를 직접 만들지 않고 assetId 로 AssetRegistry 에 요청합니다.
 * 제공자(Provider)를 바꾸면 절차적 저폴리 ↔ GLB(PBR) 그래픽이 무중단으로 교체됩니다.
 */
export type AssetProviderMode = 'procedural-lowpoly' | 'astra-glb-pbr';

export interface IAssetProvider {
  readonly mode: AssetProviderMode;
  loadManifest(url: string): Promise<void>;
  getMesh(assetId: string, variant?: string): Promise<THREE.Object3D>;
  getAnimationMixer?(entityId: string, root: THREE.Object3D): THREE.AnimationMixer | null;
  dispose(): void;
}

/** 조립형 에셋(건물·담장·성문)의 크기·변형 매개변수. 단위 m, 로컬 좌표 기준. */
export interface AssetParams {
  /** 로컬 X 폭 */
  w?: number;
  /** 로컬 Z 깊이 */
  d?: number;
  /** 높이 (담장 높이, 건물 처마 높이 재정의 등) */
  h?: number;
  /** 담장: 로컬 X 방향 길이 */
  length?: number;
  /** 담장 두께 */
  thickness?: number;
  /** 결정적 변형용 시드 */
  seed?: number;
  /** 현판 한자 (예: '좌포도청', '혜민서') */
  plaque?: string;
  /** 세로 현판 여부 (숭례문) */
  plaqueVertical?: boolean;
  /** 성문 매개변수 */
  archWidth?: number;
  archHeight?: number;
  baseHeight?: number;
  /** 문 열림 상태 */
  open?: boolean;
  [k: string]: unknown;
}

/** 로컬 좌표의 회전 상자 충돌체 */
export interface ColliderSpec {
  center: [number, number, number];
  half: [number, number, number];
  /** 오일러 XYZ (라디안, 로컬) */
  rot?: [number, number, number];
  /** solid: 벽·몸체, roof: 지붕면(걸어 다닐 수 있음), floor: 기단·마루, ledge: 매달리기 가능한 모서리, gate: 성문짝 */
  tag?: 'solid' | 'roof' | 'floor' | 'ledge' | 'gate';
}

export interface DoorSpec {
  /** 로컬 좌표 (문 바로 바깥 바닥 지점) */
  x: number;
  z: number;
  /** 문을 나서는 방향 yaw (로컬, +Z 기준 atan2(dx,dz)) */
  yaw: number;
  kind?: 'house' | 'gate' | 'shop';
}

export interface LightSpec {
  x: number;
  y: number;
  z: number;
  color: number;
  intensity: number;
  distance: number;
  /** 밤에만 켜짐 */
  night: boolean;
}

/** create()/getMesh() 가 돌려주는 루트 Object3D.userData 규약 */
export interface AssetUserData {
  assetId: string;
  source: 'procedural' | 'glb';
  colliders?: ColliderSpec[];
  doors?: DoorSpec[];
  lights?: LightSpec[];
  /** [w, d] */
  footprint?: [number, number];
  eaveHeight?: number;
  ridgeHeight?: number;
  /** 성문짝 등 회전으로 여닫는 부품 (로컬 Y축 회전, 닫힘=0) */
  gateLeaves?: THREE.Object3D[];
}

// ───────────────────────── 캐릭터 리그 ─────────────────────────

export type RigLocomotion =
  | 'idle' | 'walk' | 'run' | 'sprint'
  | 'crouch' | 'crouch_walk'
  | 'jump' | 'fall'
  | 'hang' | 'hang_move'
  | 'swim'
  | 'downed' | 'dead'
  | 'sit' | 'mounted' | 'bound' | 'cower'
  // M2: 달구지 몰기(앉아 고삐) · 나룻배 노 젓기(선미에 서서) · 가마꾼 메기(어깨에 채)
  | 'drive' | 'row' | 'carry'
  // 쉬는 자세: 팔짱·뒷짐·허리에 손·두 손 모음·짝다리·곰방대·손짓하며 이야기 / 쪼그려 앉기·책상다리·무릎 꿇고 일하기
  | 'rest_cross' | 'rest_behind' | 'rest_hips' | 'rest_front' | 'rest_lean' | 'rest_pipe' | 'talk'
  | 'squat' | 'sit_ground' | 'kneel_work';

export type RigStance = 'none' | 'fist' | 'blunt' | 'blade' | 'polearm' | 'bow' | 'gun' | 'throw' | 'lantern';

export type RigAction =
  | 'attack_light' | 'attack_heavy' | 'attack_thrust'
  | 'throw' | 'shoot' | 'bow_release' | 'reload'
  | 'block_hit' | 'parry' | 'hit' | 'stagger'
  | 'knockdown' | 'getup' | 'death'
  | 'roll' | 'vault' | 'climb' | 'land_hard'
  | 'interact' | 'bind' | 'struggle' | 'eat' | 'smoke'
  | 'push' | 'point' | 'stealth_kill' | 'whistle';

export interface RigState {
  locomotion: RigLocomotion;
  /** 수평 속도 m/s (보폭·팔 흔들기) */
  speed: number;
  stance: RigStance;
  /** 원거리 조준 자세 */
  aiming: boolean;
  /** 조준 상하각 (라디안, +위) */
  aimPitch: number;
  /** 막기 자세 */
  blocking: boolean;
  /** 활 시위 당김 0~1 */
  drawProgress: number;
  /** 회전 기울기 -1~1 */
  lean: number;
  /** 머리 좌우 (라디안, 몸 기준) */
  lookYaw: number;
}

export interface RigPlayOptions {
  /** 전체 길이(초) — windup/active/recovery 를 주면 무시 */
  duration?: number;
  /** 공격: 준비 → 타격 자세 도달 시점 */
  windup?: number;
  /** 공격: 타격 유지 */
  active?: number;
  /** 공격: 회복 */
  recovery?: number;
  /** 동작 변형 (3연타 콤보 0/1/2, 피격 앞/뒤 0/1 등) */
  variant?: number;
}

export type RigSocket = 'handR' | 'handL' | 'back' | 'hip' | 'head' | 'chest';

export interface CharacterRig {
  /** 씬에 추가할 루트 (발바닥 중심 원점, +Z 를 바라봄) */
  readonly root: THREE.Object3D;
  /** 키 (m) */
  readonly height: number;
  readonly assetId: string;
  update(dt: number, state: RigState): void;
  /** 1회성 동작 (상체 오버레이 또는 전신) */
  play(action: RigAction, opts?: RigPlayOptions): void;
  isPlaying(action?: RigAction): boolean;
  /** 진행 중인 1회성 동작 중단 */
  stop(): void;
  /** 소켓에 물체 부착 (null 이면 해제). 무기 grip 변환은 호출 측이 obj 에 미리 적용 */
  attach(slot: RigSocket, obj: THREE.Object3D | null): void;
  getSocketWorld(slot: RigSocket, out: THREE.Vector3): THREE.Vector3;
  /** 피격 번쩍임 (초) */
  flash(duration: number): void;
  setVisible(v: boolean): void;
  dispose(): void;
}

/** 말 등 탈것 리그 */
export interface MountRig {
  readonly root: THREE.Object3D;
  /** 기수 리그 root 를 붙일 안장 소켓 */
  readonly saddle: THREE.Object3D;
  update(dt: number, speed: number): void;
  dispose(): void;
}

/** 중거리 LOD 용 InstancedMesh 자원 (정지 자세, 원점 발바닥, +Z 정면) */
export interface ImpostorResource {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  height: number;
}

/** 파티클·효과용 지오메트리/머티리얼 */
export interface FxResource {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

export interface AssetStats {
  mode: AssetProviderMode;
  /** GLB 경로가 선언된 에셋 수 */
  glbDeclared: number;
  /** 실제 로드된 GLB 수 */
  glbLoaded: number;
  /** 매니페스트 전체 에셋 수 */
  total: number;
  /** GLB 모드에서 절차적으로 폴백된 생성 횟수 */
  fallbacks: number;
}

export interface IAssetRegistry {
  readonly manifest: AssetManifest;
  readonly mode: AssetProviderMode;
  init(manifest: AssetManifest, mode?: AssetProviderMode): Promise<void>;
  entry(assetId: string): AssetManifestEntry | undefined;
  /** 동기 생성: 절차적 생성 또는 이미 로드된 GLB 템플릿 복제 */
  create(assetId: string, params?: AssetParams): THREE.Object3D;
  /** 먼 거리용 가벼운 모형 (없으면 null) */
  createFar?(assetId: string): THREE.Object3D | null;
  /** IAssetProvider.getMesh 와 같은 의미의 비동기 생성 */
  getMesh(assetId: string, variant?: string, params?: AssetParams): Promise<THREE.Object3D>;
  createCharacter(assetId: string, variant?: number): CharacterRig;
  /** 몸 도형을 미리 만들어 둠 (처음 나타날 때 끊기지 않게) */
  warmCharacter?(assetId: string, variant?: number): void;
  createMount(assetId: string): MountRig;
  getImpostor(assetId: string, variant?: number): ImpostorResource;
  getFx(assetId: string): FxResource;
  /** 캐릭터 색 변형 수 (기본 1 + variants 길이) */
  variantCount(assetId: string): number;
  setMode(mode: AssetProviderMode): Promise<AssetStats>;
  stats(): AssetStats;
  /**
   * M3: 계절 외관. 공유 머티리얼만 바꾼다 (지오메트리 재생성 없음, 배칭된 정적 메시에도 적용).
   * - 활엽수 잎(느티나무·버드나무): 봄 연두 / 여름 짙은 초록 / 가을 붉은·노란빛 / 겨울 잎 숨김(가지만)
   * - snow01 (0~1): 위를 향한 면(지붕 기와·초가·담 위·바위·소나무 잎 윗면)에 눈 덮임
   * - wet01 (0~1): 비에 젖어 어둡고 번들거림
   */
  setSeason(season: 'spring' | 'summer' | 'autumn' | 'winter', snow01: number, wet01: number): void;
  dispose(): void;
}
