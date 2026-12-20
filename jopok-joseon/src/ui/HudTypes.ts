import type { HanyangMapData } from '../core/types';

/** UI 계약: 게임은 매 프레임 HudSnapshot 을 채워 HUDManager.update 로 넘깁니다. UI 는 게임 상태를 직접 읽지 않습니다. */

export type BlipKind =
  | 'law' | 'damo' | 'army' | 'cavalry' | 'citizen' | 'merchant' | 'gang' | 'bounty'
  | 'pickup' | 'jumak' | 'stones' | 'hyeminseo' | 'podocheong';

export interface HudBlip {
  x: number;
  z: number;
  kind: BlipKind;
  /** 바라보는 방향 (월드 yaw, +Z 기준 atan2(dx,dz)) */
  yaw?: number;
  /** 시야 콘 길이 m (>0 이면 콘을 그림) */
  cone?: number;
  /** 시야 콘 반각 (라디안) */
  coneHalf?: number;
  /** 추격 중 (붉게 깜빡임) */
  alert?: boolean;
}

export interface HudWeaponSlot {
  /** 1~6 */
  slot: number;
  /** 이 슬롯에 현재 선택된 무기 id (없으면 null) */
  id: string | null;
  name: string;
  hanja?: string;
  /** 원거리: 탄 수 */
  ammo?: number;
  owned: boolean;
}

export interface HudSnapshot {
  // ── 좌상단
  hp: number;
  hpMax: number;
  stamina: number;
  staminaMax: number;
  /** 현재 복색/신분 (M1: '평복 왈자') */
  identity: string;
  /** 의심도 0~1 */
  suspicion: number;
  /** '한양부 중부 운종가' */
  zoneName: string;
  // ── 우상단
  sijinHanja: string; // '酉時'
  sijinName: string; // '유시'
  sijinLabel: string; // '해 질 녘'
  /** 시진 안 경과 0~1 */
  sijinProgress: number;
  /** '초각'·'이각'… 또는 '정초' 등 각(刻) 표기 */
  gakLabel: string;
  /** 'HH:MM' (시스템 보조 표기) */
  clock: string;
  /** '정조 15년 신해년 3월 초엿새' */
  dateLabel: string;
  curfew: { active: boolean; text: string };
  wanted: {
    level: number;
    heat: number;
    maxHeat: number;
    state: 'clear' | 'pursuit' | 'searching';
    /** 수색 중 냉각 진행 0~1 (1 이면 곧 해제) */
    searchProgress: number;
    label: string;
    hanja: string;
  };
  /** 소지 엽전 (푼 단위) */
  money: number;
  // ── 중앙 하단
  slots: HudWeaponSlot[];
  activeSlot: number;
  weaponName: string;
  weaponHanja?: string;
  /** '7 / 25' 등, 근접 무기는 null */
  ammoText: string | null;
  /** 장전 진행 0~1, 장전 중이 아니면 null */
  reloading: number | null;
  prompt: { key: string; text: string; detail?: string; disabled?: boolean } | null;
  // ── 조준·락온
  crosshair: { visible: boolean; spread: number; charge: number };
  /** 화면 px 좌표 */
  lockOn: { x: number; y: number; name: string; hp01: number } | null;
  /** 적중 표시 남은 시간 (초) */
  hitMarker: number;
  /** 최근 피격 방향 (카메라 기준 라디안, 0=정면), 없으면 null */
  damageDir: number | null;
  // ── 상태
  hidden: boolean;
  crouching: boolean;
  struggle: { progress: number; label: string } | null;
  // ── 미니맵
  player: { x: number; z: number; yaw: number };
  cameraYaw: number;
  blips: HudBlip[];
  searchArea: { x: number; z: number; r: number } | null;
  waypoint: { x: number; z: number } | null;
  // ── 기타
  weather: 'clear' | 'rain' | 'fog';
  timeScale: number;
  fps: number;
}

export interface HudBark {
  id: number;
  text: string;
  /** 화면 px */
  x: number;
  y: number;
  alpha: number;
  kind?: 'normal' | 'law' | 'shout';
}

export interface StatusInfo {
  money: number;
  slots: HudWeaponSlot[];
  stones: number;
  arrows: number;
  bullets: number;
  crimes: { label: string; count: number }[];
  stats: { label: string; value: string }[];
}

export interface ModalOption {
  id: string;
  label: string;
  detail?: string;
  disabled?: boolean;
}
export interface ModalDef {
  title: string;
  hanja?: string;
  body?: string;
  options: ModalOption[];
  cancelLabel?: string;
}

export interface DebugStats {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  npcNear: number;
  npcMid: number;
  npcFar: number;
  bodies: number;
  heat: number;
  pos: string;
  assetInfo: string;
}

export type Weather = 'clear' | 'rain' | 'fog';

export interface DebugActions {
  getTimeScale(): number;
  setTimeScale(s: number): void;
  jumpTo(target: 'injeong' | 'paru' | 'noon' | 'dusk' | 'midnight'): void;
  getWanted(): number;
  setWanted(level: number): void;
  getWeather(): Weather;
  setWeather(w: Weather): void;
  getAssetMode(): 'procedural-lowpoly' | 'astra-glb-pbr';
  /** 모드 전환 후 상태 문구를 돌려줌 */
  toggleAssetMode(): Promise<string>;
  giveAllWeapons(): void;
  heal(): void;
  addMoney(pun: number): void;
  toggleGod(): boolean;
  isGod(): boolean;
  teleports(): { name: string; x: number; z: number }[];
  teleport(name: string): void;
  teleportTo(x: number, z: number): void;
  /** 난전(노점) 강제 개장/철수 — 새 상태(true=개장) 반환 */
  toggleMarket(): boolean;
  isMarketOpen(): boolean;
  npcTypes(): string[];
  spawnNpc(type: string): void;
  toggleNavDebug(): boolean;
  stats(): DebugStats;
  save(): Promise<void>;
  load(): Promise<boolean>;
}

export interface IWeaponWheel {
  readonly isOpen: boolean;
  open(slots: HudWeaponSlot[], active: number): void;
  /** 마우스 이동량 (px) */
  pointer(dx: number, dy: number): void;
  /** 닫으며 선택 슬롯 반환 (선택 없음 null) */
  close(): number | null;
}

export interface TitleOptions {
  hasSave: boolean;
  onStart(load: boolean): void;
}

export interface PauseHandlers {
  onResume(): void;
  onSave(): void;
  onLoad(): void;
  onTitle?(): void;
}

/** HUDManager 가 구현하는 공개 API */
export interface IHud {
  /** #ui 루트에 DOM 구성. map 은 미니맵/전체 지도 렌더용 */
  mount(root: HTMLElement, map: HanyangMapData): void;
  update(s: HudSnapshot, dt: number): void;
  setBarks(barks: HudBark[]): void;
  notify(text: string, kind?: 'info' | 'warn' | 'danger' | 'seal' | 'quiet', duration?: number): void;
  hint(text: string, duration?: number): void;
  /** 0~1 진행률과 문구 (null 이면 로딩 화면 닫기) */
  setLoading(progress: number | null, text?: string): void;
  showTitle(opts: TitleOptions): void;
  hideTitle(): void;
  showPause(open: boolean, handlers?: PauseHandlers): void;
  /** '체포(逮捕)'·'기절(氣絶)' 같은 큰 전환 화면 */
  showBigMessage(title: string, hanja: string, sub: string, duration: number): void;
  openModal(def: ModalDef): Promise<string | null>;
  readonly modalOpen: boolean;
  toggleMap(open?: boolean): boolean;
  readonly mapOpen: boolean;
  /** 전체 지도에서 클릭으로 길잡이 지정 / 디버그 순간이동 */
  onMapClick?: (x: number, z: number, withShift: boolean) => void;
  toggleStatus(open: boolean, info?: StatusInfo): void;
  readonly statusOpen: boolean;
  readonly wheel: IWeaponWheel;
  /** 디버그 패널 연결 (F2 로 열고 닫기) */
  attachDebug(actions: DebugActions): void;
  toggleDebug(open?: boolean): boolean;
  /** 피격 붉은 테두리 강도 0~1 */
  pulseDamage(amount: number): void;
  /** 화면 전체 페이드 (0 투명 ~ 1 검정) */
  setFade(alpha: number): void;
}
