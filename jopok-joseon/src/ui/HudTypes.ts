import type { HanyangMapData } from '../core/types';

/** UI 계약: 게임은 매 프레임 HudSnapshot 을 채워 HUDManager.update 로 넘깁니다. UI 는 게임 상태를 직접 읽지 않습니다. */

export type BlipKind =
  | 'law' | 'damo' | 'army' | 'cavalry' | 'citizen' | 'merchant' | 'gang' | 'bounty'
  | 'pickup' | 'jumak' | 'stones' | 'hyeminseo' | 'podocheong'
  // M2
  | 'market' | 'shop' | 'clothes' | 'fence' | 'gambling' | 'vehicle' | 'ferry' | 'gama' | 'clothesline' | 'jail'
  // M3: 세력 거점(색은 HudBlip.color) · 은신처 · 돌발 사건 · 아군 조직원
  | 'stronghold' | 'hideout' | 'event' | 'ally'
  // M4: 역참 · 객주(어음) · 관아(지방) · 광산 · 교역장(책문·왜관) · 국경 파수 · 약령시 · 밀항선 · 산채
  | 'station' | 'gaekju' | 'gwana' | 'mine' | 'trade' | 'border' | 'herb' | 'smuggler' | 'camp';

export interface HudBlip {
  x: number;
  z: number;
  kind: BlipKind;
  /** M3: 표식 색 (세력색 '#rrggbb'). 없으면 종류 기본색 */
  color?: string;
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
  /** M2: 변장 상태 (null = 평복) */
  disguise: HudDisguise | null;
  /** '한양부 중부 운종가' */
  zoneName: string;
  // ── 우상단
  sijinHanja: string; // '유시'
  sijinName: string; // '유시'
  sijinLabel: string; // '해 질 녘'
  /** 시진 안 경과 0~1 */
  sijinProgress: number;
  /** '초각'·'이각'… 또는 '정초' 등 각 표기 */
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
  // ── M2
  /** 탑승 중인 탈것 (없으면 null) */
  vehicle: HudVehicle | null;
  /** 옥사 수감 중 (없으면 null) */
  jail: HudJail | null;
  /** 오늘 장날 정보 (장이 안 서면 null) */
  market: { name: string; open: boolean; text: string } | null;
  // ── M3
  /** 계절: 이름(봄·여름·가을·겨울)과 한자, 한 줄 설명(장마·결빙 등) */
  season: { id: Season; name: string; hanja: string; text: string };
  turfHere: HudTurfHere | null;
  event: HudEvent | null;
  // ── M4
  /** 지금 있는 고장 (한양 상세 구역 밖이면 inHanyang=false → 팔도 지도 모드) */
  region: HudRegion;
  /** 역마·나룻배로 길을 가는 중 (페이드 화면 문구), 아니면 null */
  journey: { title: string; text: string; progress01: number } | null;
  // ── 기타
  weather: Weather;
  timeScale: number;
  fps: number;
}

export interface HudDisguise {
  /** 'yangban' | 'bobusang' | 'wanderer' | 'pojol' | 'byeolgam' */
  id: string;
  /** '양반' */
  name: string;
  /** '양반' */
  hanja: string;
  /** 정체가 들통났는가 (붉게 표시) */
  blown: boolean;
  /** 지금 의심을 부르는 행동 설명 ('양반이 담을 넘다니…'), 없으면 null */
  warning: string | null;
}

export interface HudVehicle {
  /** 'horse' | 'oxcart' | 'boat' | 'gama' */
  kind: string;
  name: string;
  hanja: string;
  /** m/s */
  speed: number;
  maxSpeed: number;
  /** 말 기력·노 젓는 힘 0~1 (없으면 null) */
  stamina01: number | null;
  /** 달구지 짐: '쌀가마 3/6' 등 (없으면 null) */
  cargo: string | null;
  /** 조작 안내 한 줄 */
  help: string;
}

export interface HudJail {
  /** 남은 형기 (게임 시간, 시) */
  hoursLeft: number;
  /** 옥졸 경계 상태 */
  guard: 'away' | 'watching' | 'coming' | 'at_door';
  /** 창살 뜯기 진행 0~1 */
  barProgress: number;
  /** 안내 문구 */
  help: string;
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
  /** M2: 가진 변장 복색과 착용 중인 것 */
  outfits: { id: string; name: string; hanja: string; worn: boolean }[];
  /** M2: 소지품 (장물·위조 호패 등) */
  items: { id: string; name: string; count: number; detail?: string; contraband?: boolean }[];
  crimes: { label: string; count: number }[];
  stats: { label: string; value: string }[];
  /** M3: 세력 평판 */
  factions: { id: string; name: string; hanja: string; color: string; rep: number; standing: string; turfs: number; perk: string }[];
  /** M3: 플레이어가 차지한 거점과 쌓인 상납금 */
  holdings: { name: string; tribute: number; note: string }[];
  /** M4: 송상 객주에 맡긴 어음 (푼) */
  eoeum: number;
  /** M4: 다녀간 팔도 거점 */
  visited: { name: string; hanja: string; province: string }[];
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

// ───────────────────────── M2: 상점·도박·뇌물·미니게임 ─────────────────────────

export interface ShopItem {
  id: string;
  name: string;
  hanja?: string;
  /** 푼 */
  price: number;
  detail?: string;
  /** 살 때: 남은 수량 (무한이면 undefined) / 팔 때: 가진 수량 */
  count?: number;
  disabled?: boolean;
  /** 장물·금지품 표시 */
  contraband?: boolean;
}

export interface ShopDef {
  title: string;
  hanja?: string;
  /** 주인 대사 */
  body?: string;
  money: number;
  buy: ShopItem[];
  /** 이 가게가 사들이는 물건 (없으면 팔기 탭 숨김) */
  sell?: ShopItem[];
}

/** 한 건 거래 요청. 게임이 처리한 뒤 갱신된 ShopDef 를 돌려주면 창을 그대로 유지, null 이면 닫음 */
export interface ShopHandlers {
  onBuy(id: string, qty: number): ShopDef | null;
  onSell?(id: string, qty: number): ShopDef | null;
}

export interface BribeDef {
  title: string;
  hanja?: string;
  /** 포교 대사 */
  body: string;
  money: number;
  /** 넉넉하다 싶은 금액 (푼) — 게이지 눈금 표시용 */
  suggested: number;
  min: number;
  max: number;
  /** 위조 호패를 낼 수 있으면 개수, 없으면 0 */
  forgedHopae: number;
}
/** 'pay' 는 amount 푼 건넴, 'hopae' 는 위조 호패 제시, 'refuse' 는 거절(도주/저항) */
export type BribeResult = { action: 'pay'; amount: number } | { action: 'hopae' } | { action: 'refuse' };

export interface TimingGameDef {
  title: string;
  hanja?: string;
  body?: string;
  /** 성공해야 하는 횟수 */
  successes: number;
  /** 허용 실패 수 (넘으면 실패) */
  maxFails: number;
  /** 바늘 왕복 속도 (초당 왕복 횟수) */
  speed: number;
  /** 성공 구간 너비 0~1 */
  zone: number;
  /** 누를 키 표기 */
  keyLabel: string;
}
/** 'success' | 'fail' | 'cancel' | 'interrupted'(게임이 interruptMinigame 호출) */
export type MinigameResult = 'success' | 'fail' | 'cancel' | 'interrupted';

export interface GambleDef {
  /** 'tujeon' 투전(가보잡기) | 'yut' 윷놀이 내기 */
  game: 'tujeon' | 'yut';
  title: string;
  money: number;
  minBet: number;
  maxBet: number;
  /** 상대 이름 ('투전꾼 박 서방') */
  opponent: string;
  /** 판돈 승률 보정 (-0.2~0.2, 0 이 공정) — 사기꾼이면 음수 */
  houseEdge: number;
}
/** 한 판 끝날 때마다 호출: delta 만큼 돈 변화 (+딴 돈 / -잃은 돈). 반환값은 갱신된 소지금 */
export interface GambleHandlers {
  onRound(delta: number): number;
  /** 플레이어가 속임수를 쓰다 들킴 (투전에서 '밑장') */
  onCheatCaught?(): void;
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

export type Weather = 'clear' | 'rain' | 'fog' | 'snow' | 'storm';
/** M3: 계절 */
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

/** M3: 세력 구역 (지도·미니맵 색 칠하기, 주인이 바뀌면 setTurfs 로 다시 보냄) */
export interface HudTurf {
  id: string;
  name: string;
  /** [x0, z0, x1, z1] */
  rect: [number, number, number, number];
  /** 주인 세력 id 또는 'player' */
  owner: string;
  ownerName: string;
  color: string;
  /** 거점 위치 (없으면 null) */
  stronghold: { x: number; z: number; name: string } | null;
}

/** M3: 지금 서 있는 구역 표시 (좌상단 구역명 옆) */
export interface HudTurfHere {
  name: string;
  ownerName: string;
  color: string;
  /** -100 ~ 100 (플레이어 구역이면 100) */
  rep: number;
  /** '적대' | '경계' | '중립' | '우호' | '동맹' | '내 구역' */
  standing: string;
  hostile: boolean;
}

/** M3: 진행 중인 돌발 사건 배너 (우상단 시계 아래) */
export interface HudEvent {
  id: string;
  title: string;
  hanja: string;
  /** 한 줄 상황 설명 · 목표 */
  text: string;
  /** 남은 시간 0~1 (없으면 null) */
  timer01: number | null;
  /** 'info' | 'danger' */
  tone: 'info' | 'danger';
}

export interface DebugActions {
  getTimeScale(): number;
  setTimeScale(s: number): void;
  jumpTo(target: 'injeong' | 'paru' | 'noon' | 'dusk' | 'midnight'): void;
  getWanted(): number;
  setWanted(level: number): void;
  getWeather(): Weather;
  // M4
  hubList(): { id: string; name: string; province: string }[];
  teleportHub(id: string): void;
  stationList(): { id: string; name: string; road: string }[];
  teleportStation(id: string): void;
  /** 지형 청크·NPC 등 스트리밍 현황 한 줄 */
  streamInfo(): string;
  // M3
  getSeason(): Season;
  setSeason(s: Season): void;
  eventTypes(): { id: string; name: string }[];
  triggerEvent(id: string): void;
  factionList(): { id: string; name: string; rep: number }[];
  setFactionRep(id: string, rep: number): void;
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
  // ── M2
  /** 5일장 강제 개장/철수 — 새 상태 반환 */
  toggleFiveDayMarket(): boolean;
  isFiveDayMarketOpen(): boolean;
  giveAllOutfits(): void;
  outfitIds(): { id: string; name: string }[];
  wearOutfit(id: string | null): void;
  vehicleTypes(): { id: string; name: string }[];
  spawnVehicle(id: string): void;
  sendToJail(): void;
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
  /** 메뉴에서 지도 열기 */
  onMap?(): void;
  /** 메뉴에서 소지품 열기 */
  onStatus?(): void;
  /** 설정 읽기·바꾸기 */
  settings?: SettingsAccess;
}

/** 메뉴의 설정 화면이 쓰는 값들 */
export interface SettingsValues {
  freeLook: boolean;
  firstPerson: boolean;
  camDistance: number;
  sensitivity: number;
  invertY: boolean;
  volume: number;
  hints: boolean;
  graphics: 'auto' | 'high' | 'medium' | 'low';
}
export interface SettingsAccess {
  get(): SettingsValues;
  set<K extends keyof SettingsValues>(k: K, v: SettingsValues[K]): void;
  reset(): void;
}

/** HUDManager 가 구현하는 공개 API */
export interface IHud {
  /** #ui 루트에 DOM 구성. map 은 미니맵/전체 지도 렌더용 */
  mount(root: HTMLElement, map: HanyangMapData): void;
  update(s: HudSnapshot, dt: number): void;
  setBarks(barks: HudBark[]): void;
  notify(text: string, kind?: 'info' | 'warn' | 'danger' | 'seal' | 'quiet', duration?: number): void;
  hint(text: string, duration?: number): void;
  hintsEnabled: boolean;
  onMinimapClick: (() => void) | null;
  /** 자동 이동 띠 (null 이면 숨김) */
  setAutoTravel(text: string | null, sub?: string): void;
  /** 0~1 진행률과 문구 (null 이면 로딩 화면 닫기) */
  setLoading(progress: number | null, text?: string): void;
  showTitle(opts: TitleOptions): void;
  hideTitle(): void;
  showPause(open: boolean, handlers?: PauseHandlers): void;
  /** 화면 위 '메뉴' 단추 (보이기·누를 때 할 일) */
  setMenuButton(visible: boolean, onClick?: () => void): void;
  /** '체포'·'기절' 같은 큰 전환 화면 */
  showBigMessage(title: string, hanja: string, sub: string, duration: number): void;
  openModal(def: ModalDef): Promise<string | null>;
  readonly modalOpen: boolean;
  toggleMap(open?: boolean): boolean;
  readonly mapOpen: boolean;
  /** 전체 지도에서 클릭으로 길잡이 지정 / 디버그 순간이동 */
  onMapClick?: (x: number, z: number, withShift: boolean, hubId?: string | null) => void;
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
  // ── M2
  /** 상점 창 (사고팔기 여러 번, 닫으면 resolve) */
  openShop(def: ShopDef, handlers: ShopHandlers): Promise<void>;
  /** 뇌물·위조 호패 제시 창 */
  openBribe(def: BribeDef): Promise<BribeResult>;
  /** 타이밍 미니게임 (창살 뜯기 등) */
  openTimingGame(def: TimingGameDef): Promise<MinigameResult>;
  /** 진행 중 미니게임을 게임 쪽에서 끊음 (옥졸에게 들킴 등) */
  interruptMinigame(): void;
  /** 투전·윷놀이 도박판 (여러 판, 일어서면 resolve) */
  openGamble(def: GambleDef, handlers: GambleHandlers): Promise<void>;
  readonly minigameOpen: boolean;
  // ── M3
  /** 세력 구역 목록 (주인이 바뀔 때마다 다시 호출) */
  setTurfs(turfs: HudTurf[]): void;
  // ── M4
  /** 팔도 지도 자료 (부팅 때 한 번) */
  setNationalMap(data: NationalMapData): void;
}

// ───────────────────────── M4: 팔도 ─────────────────────────

export interface HudRegion {
  /** 한양 상세 구역(±500m) 안인가 */
  inHanyang: boolean;
  provinceId: string;
  /** '경상도' */
  province: string;
  /** '경상도' */
  provinceHanja: string;
  /** '대구부 약령시' / '동래대로 문경새재' / '지리산 기슭' */
  place: string;
  placeHanja?: string;
  /** 거점 안이면 거점 id */
  hubId: string | null;
  /** 이 고장 특수 법령 한 줄 (예: '출륙금지령 — 도항 공문 없이 뭍으로 나가면 국사범') */
  rule?: string;
  /** 지금 수배되면 나오는 관원 ('고을 관아 사령·나졸') */
  lawOrg: string;
}

/** 팔도 지도: 모든 좌표는 월드 미터 (x=동, z=남). 점열은 [x0,z0,x1,z1,...] 평탄 배열 */
export interface NationalMapData {
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** 한양 상세 구역 [x0,z0,x1,z1] */
  hanyangRect: [number, number, number, number];
  /** 해안선 다각형 (본토·섬). 닫힌 고리 */
  coast: { name?: string; pts: number[] }[];
  /** 높이 음영용 저해상 고도 격자 (행 우선, z 방향 rows, 단위 m) */
  relief: { cols: number; rows: number; cell: number; minX: number; minZ: number; h: Int16Array };
  rivers: { name: string; hanja?: string; pts: number[]; width: number }[];
  /** 백두대간·정맥 산줄기 (대동여지도식 톱니 산 표시) */
  ranges: { name: string; hanja?: string; pts: number[] }[];
  peaks: { name: string; hanja?: string; x: number; z: number; h: number }[];
  /** 6대로 */
  roads: { id: string; name: string; hanja: string; pts: number[] }[];
  provinces: { id: string; name: string; hanja: string; labelX: number; labelZ: number; color: string }[];
  /** 도 경계 (점선) */
  provinceBorders: number[][];
  /** 국경 (압록강·두만강) */
  border: number[];
  hubs: { id: string; name: string; hanja: string; x: number; z: number; r: number; provinceId: string; desc: string }[];
  /** 고을(읍치) 이름 표시 */
  towns: { name: string; hanja?: string; x: number; z: number; rank: 1 | 2 | 3 }[];
  stations: { id: string; name: string; x: number; z: number; road: string }[];
  ferries: { id: string; name: string; x: number; z: number }[];
  /** 호수·못 (물가 다각형) */
  lakes?: { name: string; pts: number[] }[];
}
