import type { HanyangMapData, Vec2T, BlockDef, LandmarkType } from '../core/types';
import type { BlipKind, HudBlip, HudRegion, HudSnapshot, HudTurf, NationalMapData } from './HudTypes';
import { NationalMap, NAT_SEA, RI_M, drawNatGlyph, type Affine, type NatGlyph, type WorldRect } from './NationalMap';

/**
 * 고지도 풍 미니맵과 전체 지도.
 * 지도 전체를 한 번 오프스크린 캔버스에 그려 두고, 매 프레임 회전 원형 미니맵과 블립만 다시 그립니다.
 * 좌표: 월드 x = 동, z = 남. 지도 이미지 픽셀 = ((x − minX)·s, (z − minZ)·s).
 */

const TAU = Math.PI * 2;
const INK = '#1f1c18';
const SEAL = '#b83227';
const SEAL_L = '#e0412f';
const INDIGO = '#25405c';
const HANJI = '#f4ecd8';
const PLUM = '#7a3a64';
const JADE = '#3f6b4a';
const GOLD = '#c9a046';
const F_HANJA = '"Noto Serif KR", "Noto Serif CJK KR", "Source Han Serif K", "Batang", serif';
const F_BODY = '"Gowun Batang", "Noto Serif KR", "Batang", serif';

/** 미니맵이 보여 주는 반경 (m) */
export const MINI_RADIUS_M = 110;
/** 미니맵 바깥에 있어도 테두리에 붙여 보여 줄 블립 */
const RIM_KINDS = new Set<BlipKind>([
  'law', 'damo', 'army', 'cavalry', 'bounty', 'podocheong', 'hyeminseo', 'jumak', 'market', 'event', 'stronghold', 'hideout',
  'station', 'gaekju', 'gwana', 'trade', 'border', 'camp', 'smuggler',
]);
/** M4 지방 미니맵이 보여 주는 반경 (m) */
export const NAT_MINI_RADIUS_M = 700;
/** 팔도 지도 위 블립: 플레이어에게서 이보다 멀면 생략 (m, 사람·탈것만) */
const NAT_FAR_SKIP = 2500;
const NAT_PERSON_KINDS = new Set<BlipKind>(['law', 'damo', 'army', 'cavalry', 'gang', 'bounty', 'ally', 'vehicle', 'pickup', 'stones', 'clothesline']);
/** 지도에 덜 중요하게 (먼저, 흐리게) 그리는 블립 */
const LOW_KINDS = new Set<BlipKind>(['stones', 'pickup', 'clothesline', 'vehicle']);

/** M2 장소·탈것: 원(또는 네모) 안의 한자 한 글자 */
const HANJA_BLIPS: Partial<Record<BlipKind, { ch: string; fill: string; ink: string; ring: string; square?: boolean; alpha?: number; r?: number }>> = {
  market: { ch: '시', fill: SEAL, ink: HANJI, ring: HANJI, r: 5.4 },
  shop: { ch: '점', fill: HANJI, ink: INK, ring: INK },
  clothes: { ch: '의', fill: INDIGO, ink: HANJI, ring: HANJI },
  fence: { ch: '장', fill: '#4a2a3c', ink: '#e8c9a0', ring: HANJI },
  gambling: { ch: '도', fill: '#2b1812', ink: '#d9a933', ring: '#d9a933' },
  vehicle: { ch: '마', fill: '#6b4a2b', ink: HANJI, ring: HANJI, r: 4.4 },
  ferry: { ch: '도', fill: '#3e6d8e', ink: HANJI, ring: HANJI },
  gama: { ch: '교', fill: '#b08a3e', ink: INK, ring: INK, r: 4.4 },
  clothesline: { ch: '의', fill: 'rgba(244, 236, 216, 0.85)', ink: 'rgba(37, 64, 92, 0.85)', ring: 'rgba(37, 64, 92, 0.6)', alpha: 0.8, r: 3.9 },
  jail: { ch: '옥', fill: INK, ink: HANJI, ring: SEAL, square: true },
  // M4
  station: { ch: '역', fill: '#6b4a2b', ink: HANJI, ring: HANJI },
  gaekju: { ch: '객', fill: GOLD, ink: INK, ring: INK },
  gwana: { ch: '관', fill: INDIGO, ink: HANJI, ring: SEAL, square: true, r: 5.2 },
  mine: { ch: '광', fill: '#55504a', ink: '#e8d9b0', ring: HANJI },
  trade: { ch: '시', fill: '#8a5a1f', ink: HANJI, ring: GOLD, square: true },
  border: { ch: '수', fill: '#5c1510', ink: HANJI, ring: HANJI, square: true },
  herb: { ch: '약', fill: JADE, ink: HANJI, ring: HANJI },
  smuggler: { ch: '밀', fill: '#2a2f3a', ink: '#c9d4e0', ring: '#7a8aa0' },
  camp: { ch: '채', fill: '#4d3a22', ink: HANJI, ring: SEAL },
};
/** M4 블립 종류 (범례용) */
export const M4_BLIP_LEGEND: [BlipKind, string][] = [
  ['station', '역참'],
  ['gaekju', '객주 (어음)'],
  ['gwana', '고을 관아'],
  ['mine', '광산'],
  ['trade', '교역장'],
  ['border', '국경 파수'],
  ['herb', '약령시'],
  ['smuggler', '밀항선'],
  ['camp', '산채'],
];
const FULLMAP_SKIP = new Set<BlipKind>(['citizen', 'merchant']);

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ctx2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return ctx;
}

/** M3: 지도 위 세력 구역 바탕 농도 (미니맵·사전 렌더 / 전체 지도에서 더 얹는 양) */
const TURF_WASH_MINI = 0.18;
const TURF_WASH_FULL_EXTRA = 0.09;

/**
 * 블립 하나를 화면 좌표 (x, y)에 그림. g = 크기 배율 (200px 미니맵 기준 1)
 * color: 세력색 등 덧칠 색 (없으면 종류 기본색), pulse: 0~1 맥동 위상 (돌발 사건 고리)
 */
export function drawBlipGlyph(
  ctx: CanvasRenderingContext2D,
  kind: BlipKind,
  x: number,
  y: number,
  g: number,
  alert: boolean,
  flash: boolean,
  color?: string,
  pulse = 0,
): void {
  ctx.save();
  ctx.translate(x, y);
  const lawCol = alert ? (flash ? SEAL_L : SEAL) : color ?? INDIGO;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.1 * g;
  ctx.strokeStyle = HANJI;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  switch (kind) {
    case 'law': {
      ctx.beginPath();
      ctx.arc(0, 0, 3.6 * g, 0, TAU);
      ctx.fillStyle = lawCol;
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'damo': {
      const r = 4.4 * g;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.75, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.75, 0);
      ctx.closePath();
      ctx.fillStyle = lawCol;
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 1.1 * g, 0, TAU);
      ctx.fillStyle = HANJI;
      ctx.fill();
      break;
    }
    case 'army': {
      const r = 3.4 * g;
      ctx.fillStyle = lawCol;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.strokeRect(-r, -r, r * 2, r * 2);
      ctx.beginPath();
      ctx.moveTo(-r * 0.55, 0);
      ctx.lineTo(r * 0.55, 0);
      ctx.stroke();
      break;
    }
    case 'cavalry': {
      const r = 4.8 * g;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.9, r * 0.7);
      ctx.lineTo(-r * 0.9, r * 0.7);
      ctx.closePath();
      ctx.fillStyle = lawCol;
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'citizen': {
      ctx.beginPath();
      ctx.arc(0, 0, 1.9 * g, 0, TAU);
      ctx.fillStyle = color ?? 'rgba(58, 50, 42, 0.72)';
      ctx.fill();
      break;
    }
    case 'merchant': {
      ctx.beginPath();
      ctx.arc(0, 0, 2.4 * g, 0, TAU);
      ctx.fillStyle = color ?? '#b08a3e';
      ctx.fill();
      ctx.lineWidth = 0.8 * g;
      ctx.strokeStyle = INK;
      ctx.stroke();
      break;
    }
    case 'gang': {
      const r = 3.2 * g;
      ctx.lineCap = 'round';
      ctx.lineWidth = 3.4 * g;
      ctx.strokeStyle = HANJI;
      ctx.beginPath();
      ctx.moveTo(-r, -r);
      ctx.lineTo(r, r);
      ctx.moveTo(r, -r);
      ctx.lineTo(-r, r);
      ctx.stroke();
      ctx.lineWidth = 1.9 * g;
      ctx.strokeStyle = alert && flash ? SEAL_L : color ?? '#5c1510';
      ctx.stroke();
      break;
    }
    case 'bounty': {
      const r = 4.2 * g;
      ctx.lineWidth = 2.6 * g;
      ctx.strokeStyle = HANJI;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.stroke();
      ctx.lineWidth = 1.5 * g;
      ctx.strokeStyle = alert && flash ? SEAL_L : SEAL;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -r - 1.6 * g);
      ctx.lineTo(0, -r + 1.8 * g);
      ctx.moveTo(0, r + 1.6 * g);
      ctx.lineTo(0, r - 1.8 * g);
      ctx.moveTo(-r - 1.6 * g, 0);
      ctx.lineTo(-r + 1.8 * g, 0);
      ctx.moveTo(r + 1.6 * g, 0);
      ctx.lineTo(r - 1.8 * g, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 1.1 * g, 0, TAU);
      ctx.fillStyle = SEAL;
      ctx.fill();
      break;
    }
    case 'pickup': {
      const r = 4 * g;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU - Math.PI / 2;
        const rr = i % 2 === 0 ? r : r * 0.38;
        const px = Math.cos(a) * rr;
        const py = Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = '#d9a933';
      ctx.fill();
      ctx.lineWidth = 0.8 * g;
      ctx.strokeStyle = INK;
      ctx.stroke();
      break;
    }
    case 'jumak': {
      const r = 4.6 * g;
      ctx.fillStyle = HANJI;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.lineWidth = 1 * g;
      ctx.strokeStyle = INK;
      ctx.strokeRect(-r, -r, r * 2, r * 2);
      ctx.fillStyle = INK;
      ctx.font = `700 ${6.6 * g}px ${F_HANJA}`;
      ctx.fillText('주', 0, 0.4 * g);
      break;
    }
    case 'stones': {
      ctx.fillStyle = '#6d655a';
      ctx.strokeStyle = HANJI;
      ctx.lineWidth = 0.7 * g;
      const pts: Vec2T[] = [[-1.8, 1.2], [1.8, 1.2], [0, -1.6]];
      for (const [px, py] of pts) {
        ctx.beginPath();
        ctx.arc(px * g, py * g, 1.6 * g, 0, TAU);
        ctx.fill();
        ctx.stroke();
      }
      break;
    }
    case 'hyeminseo': {
      const r = 5 * g;
      ctx.fillStyle = '#3f6b4a';
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.lineWidth = 0.9 * g;
      ctx.strokeRect(-r, -r, r * 2, r * 2);
      ctx.fillStyle = HANJI;
      ctx.font = `700 ${7 * g}px ${F_HANJA}`;
      ctx.fillText('의', 0, 0.4 * g);
      break;
    }
    case 'market':
    case 'shop':
    case 'clothes':
    case 'fence':
    case 'gambling':
    case 'vehicle':
    case 'ferry':
    case 'gama':
    case 'clothesline':
    case 'jail':
    case 'station':
    case 'gaekju':
    case 'gwana':
    case 'mine':
    case 'trade':
    case 'border':
    case 'herb':
    case 'smuggler':
    case 'camp': {
      const spec = HANJA_BLIPS[kind];
      if (!spec) break;
      const r = (spec.r ?? 4.9) * g;
      if (spec.alpha !== undefined) ctx.globalAlpha *= spec.alpha;
      ctx.beginPath();
      if (spec.square) ctx.rect(-r, -r, r * 2, r * 2);
      else ctx.arc(0, 0, r, 0, TAU);
      ctx.fillStyle = alert && flash ? SEAL_L : color ?? spec.fill;
      ctx.fill();
      ctx.lineWidth = 0.9 * g;
      ctx.strokeStyle = spec.ring;
      ctx.stroke();
      ctx.fillStyle = spec.ink;
      ctx.font = `700 ${r * 1.32}px ${F_HANJA}`;
      ctx.fillText(spec.ch, 0, 0.35 * g);
      break;
    }
    case 'stronghold': {
      // 세력 깃발: 깃대 + 제비꼬리 기폭 (세력색)
      const px0 = -2.6 * g;
      const top = -6.4 * g;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(px0, 5.4 * g);
      ctx.lineTo(px0, top);
      ctx.lineWidth = 3 * g;
      ctx.strokeStyle = HANJI;
      ctx.stroke();
      ctx.lineWidth = 1.3 * g;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(px0, top);
      ctx.lineTo(6 * g, top);
      ctx.lineTo(3.6 * g, top + 2.9 * g);
      ctx.lineTo(6 * g, top + 5.8 * g);
      ctx.lineTo(px0, top + 5.8 * g);
      ctx.closePath();
      ctx.lineWidth = 2.4 * g;
      ctx.strokeStyle = HANJI;
      ctx.stroke();
      ctx.fillStyle = alert && flash ? SEAL_L : color ?? SEAL;
      ctx.fill();
      ctx.lineWidth = 0.8 * g;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px0, 5.4 * g, 1.6 * g, 0, TAU);
      ctx.fillStyle = INK;
      ctx.fill();
      break;
    }
    case 'hideout': {
      // 작은 초가 + 확인 표시
      const r = 4.6 * g;
      ctx.beginPath();
      ctx.moveTo(-r, -0.05 * r);
      ctx.lineTo(0, -r);
      ctx.lineTo(r, -0.05 * r);
      ctx.lineTo(r * 0.78, -0.05 * r);
      ctx.lineTo(r * 0.78, r);
      ctx.lineTo(-r * 0.78, r);
      ctx.lineTo(-r * 0.78, -0.05 * r);
      ctx.closePath();
      ctx.lineWidth = 2.4 * g;
      ctx.strokeStyle = HANJI;
      ctx.stroke();
      ctx.fillStyle = color ?? HANJI;
      ctx.fill();
      ctx.lineWidth = 0.95 * g;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-0.42 * r, 0.42 * r);
      ctx.lineTo(-0.1 * r, 0.74 * r);
      ctx.lineTo(0.46 * r, 0.1 * r);
      ctx.lineWidth = 1.5 * g;
      ctx.strokeStyle = JADE;
      ctx.stroke();
      break;
    }
    case 'event': {
      // 맥동하는 붉은 고리 + 사
      const r = 5.2 * g;
      const p = pulse - Math.floor(pulse);
      ctx.beginPath();
      ctx.arc(0, 0, r * (1.05 + p * 0.95), 0, TAU);
      ctx.lineWidth = 1.6 * g * (1 - p * 0.6);
      ctx.strokeStyle = `rgba(224, 65, 47, ${(0.9 * (1 - p)).toFixed(3)})`;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fillStyle = color ?? SEAL;
      ctx.fill();
      ctx.lineWidth = 1.1 * g;
      ctx.strokeStyle = HANJI;
      ctx.stroke();
      ctx.fillStyle = HANJI;
      ctx.font = `700 ${r * 1.25}px ${F_HANJA}`;
      ctx.fillText('사', 0, 0.35 * g);
      break;
    }
    case 'ally': {
      // 아군 조직원: 세력색 점 + 옥색 바깥 고리
      const r = 3.1 * g;
      ctx.beginPath();
      ctx.arc(0, 0, r + 1.5 * g, 0, TAU);
      ctx.lineWidth = 1.2 * g;
      ctx.strokeStyle = alert && flash ? SEAL_L : '#6fae7a';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fillStyle = color ?? JADE;
      ctx.fill();
      ctx.lineWidth = 1 * g;
      ctx.strokeStyle = HANJI;
      ctx.stroke();
      break;
    }
    case 'podocheong': {
      const r = 5 * g;
      ctx.fillStyle = SEAL;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.lineWidth = 0.9 * g;
      ctx.strokeRect(-r + 0.9 * g, -r + 0.9 * g, r * 2 - 1.8 * g, r * 2 - 1.8 * g);
      ctx.fillStyle = HANJI;
      ctx.font = `700 ${7 * g}px ${F_HANJA}`;
      ctx.fillText('포', 0, 0.4 * g);
      break;
    }
  }
  ctx.restore();
}

/** 위를 가리키는 플레이어 화살표 (angle: 화면 회전, 0 = 위) */
function drawArrow(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, g: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const r = 6.5 * g;
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.lineTo(r * 0.72, r * 0.8);
  ctx.lineTo(0, r * 0.38);
  ctx.lineTo(-r * 0.72, r * 0.8);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.6 * g;
  ctx.strokeStyle = HANJI;
  ctx.stroke();
  ctx.fillStyle = SEAL;
  ctx.fill();
  ctx.lineWidth = 1 * g;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.restore();
}

function drawWaypointGlyph(ctx: CanvasRenderingContext2D, x: number, y: number, g: number): void {
  ctx.save();
  ctx.translate(x, y);
  // 깃발
  ctx.lineWidth = 1.4 * g;
  ctx.strokeStyle = INK;
  ctx.beginPath();
  ctx.moveTo(0, 4 * g);
  ctx.lineTo(0, -8 * g);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, -8 * g);
  ctx.lineTo(7 * g, -5.5 * g);
  ctx.lineTo(0, -3 * g);
  ctx.closePath();
  ctx.fillStyle = SEAL;
  ctx.fill();
  ctx.lineWidth = 0.8 * g;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 4 * g, 1.8 * g, 0, TAU);
  ctx.fillStyle = SEAL;
  ctx.fill();
  ctx.restore();
}

const LANDMARK_CHAR: Record<LandmarkType, string> = {
  jonggak: '종',
  podocheong: '포',
  hyeminseo: '의',
  hwalteo: '사',
  geomgye_hut: '검',
};

interface FullView {
  cx: number;
  cz: number;
  zoom: number;
}

export type MapMode = 'hanyang' | 'national';

/** 한양 구역 밖인가 (팔도 모드) */
function regionOf(s: HudSnapshot | null): HudRegion | null {
  return (s?.region as HudRegion | undefined) ?? null;
}

export class JoseonMinimap {
  /** 지도 전체 사전 렌더 */
  readonly base: HTMLCanvasElement;
  readonly miniCanvas: HTMLCanvasElement;
  readonly fullEl: HTMLDivElement;
  /** 전체 지도 클릭 (월드 좌표) */
  onMapClick?: (x: number, z: number, withShift: boolean, hubId?: string | null) => void;

  private readonly map: HanyangMapData;
  private readonly scale: number;
  private readonly miniCtx: CanvasRenderingContext2D;
  private miniSize = 0;
  private readonly fullCanvas: HTMLCanvasElement;
  private readonly fullCtx: CanvasRenderingContext2D;
  private fullW = 0;
  private fullH = 0;
  private fullOpen = false;
  private view: FullView = { cx: 0, cz: 0, zoom: 1 };
  private drag: { id: number; x: number; y: number; moved: number } | null = null;
  private last: HudSnapshot | null = null;
  private time = 0;
  private dpr = 1;
  private observers: ResizeObserver[] = [];
  /** 지도 바탕 중 구역 색보다 아래층 (종이·산·구획) — 한 번만 그림 */
  private under: HTMLCanvasElement | null = null;
  private turfs: HudTurf[] = [];
  private legendTurfs: HTMLDivElement | null = null;
  // M4: 팔도 지도
  private national: NationalMap | null = null;
  private mode: MapMode = 'hanyang';
  private nview: FullView = { cx: 0, cz: 0, zoom: 1 };
  private nviewInit = false;
  private hoverHub: string | null = null;
  private tabs: HTMLDivElement | null = null;
  private tabHan: HTMLButtonElement | null = null;
  private tabNat: HTMLButtonElement | null = null;
  private titleV: HTMLDivElement | null = null;
  private titleS: HTMLDivElement | null = null;
  private legendHan: HTMLDivElement | null = null;
  private legendNat: HTMLDivElement | null = null;
  private helpEl: HTMLDivElement | null = null;
  private tip: HTMLDivElement | null = null;

  constructor(map: HanyangMapData) {
    this.map = map;
    const b = map.bounds;
    const w = Math.max(1, b.maxX - b.minX);
    const h = Math.max(1, b.maxZ - b.minZ);
    // 1 m ≈ 1~2 px. 큰 지도는 2048 px 안으로 줄임
    this.scale = Math.min(2, 2048 / Math.max(w, h));
    this.base = document.createElement('canvas');
    this.base.width = Math.ceil(w * this.scale);
    this.base.height = Math.ceil(h * this.scale);
    this.render();
    this.reRenderWhenFontsReady();

    this.miniCanvas = document.createElement('canvas');
    this.miniCanvas.className = 'jp-mm__canvas';
    this.miniCtx = ctx2d(this.miniCanvas);

    this.fullEl = document.createElement('div');
    this.fullEl.className = 'jp-map';
    this.fullCanvas = document.createElement('canvas');
    this.fullCanvas.className = 'jp-map__canvas';
    this.fullCtx = ctx2d(this.fullCanvas);
    this.buildFull();
  }

  // ─────────────────────────────── 장착 ───────────────────────────────

  /** 미니맵 캔버스를 컨테이너에 붙이고 크기를 따라감 */
  attachMini(container: HTMLElement): void {
    container.appendChild(this.miniCanvas);
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        this.dpr = Math.min(3, window.devicePixelRatio || 1);
        const size = Math.max(32, Math.round(e.contentRect.width * this.dpr));
        if (size !== this.miniSize) {
          this.miniSize = size;
          this.miniCanvas.width = size;
          this.miniCanvas.height = size;
          if (this.last) this.drawMini(this.last, 0);
        }
      }
    });
    ro.observe(this.miniCanvas);
    this.observers.push(ro);
  }

  attachFull(root: HTMLElement, before: Node | null = null): void {
    root.insertBefore(this.fullEl, before);
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        this.dpr = Math.min(3, window.devicePixelRatio || 1);
        const w = Math.max(1, Math.round(e.contentRect.width * this.dpr));
        const h = Math.max(1, Math.round(e.contentRect.height * this.dpr));
        if (w !== this.fullW || h !== this.fullH) {
          // 숨겨진 동안 1px 로 잡혔던 크기에서 처음 제 크기를 얻으면 시점을 다시 맞춤
          const firstSize = this.fullW <= 1 || this.fullH <= 1;
          this.fullW = w;
          this.fullH = h;
          this.fullCanvas.width = w;
          this.fullCanvas.height = h;
          if (firstSize) this.resetView();
          this.clampView();
          this.redrawFull();
        }
      }
    });
    ro.observe(this.fullCanvas);
    this.observers.push(ro);
  }

  get isFullOpen(): boolean {
    return this.fullOpen;
  }

  setFullOpen(open: boolean): void {
    if (open === this.fullOpen) return;
    this.fullOpen = open;
    this.fullEl.classList.toggle('is-open', open);
    this.drag = null;
    this.fullCanvas.classList.remove('is-drag');
    if (open) {
      // 한양 구역 안이면 도성도, 밖이면 팔도 전도로 엶
      const reg = regionOf(this.last);
      this.applyMode(this.national && reg && !reg.inHanyang ? 'national' : 'hanyang');
      if (this.fullW > 1 && this.fullH > 1) this.resetView();
      this.redrawFull();
    } else {
      this.setTip(null);
    }
  }

  // ─────────────────────────────── M4: 팔도 ───────────────────────────────

  /** 팔도 지도 자료 (부팅 때 한 번) */
  setNational(data: NationalMapData): void {
    this.national = new NationalMap(data);
    this.nviewInit = false;
    this.buildNatLegend();
    this.tabs?.classList.add('is-on');
    if (this.fullOpen) this.redrawFull();
  }

  get mapMode(): MapMode {
    return this.mode;
  }

  /** 지금 미니맵이 지방(팔도) 모드인가 */
  isRegional(s: HudSnapshot | null = this.last): boolean {
    const reg = regionOf(s);
    return !!this.national && !!reg && !reg.inHanyang;
  }

  setMode(m: MapMode): void {
    if (m === 'national' && !this.national) return;
    if (m === this.mode) return;
    this.applyMode(m);
    if (this.fullW > 1 && this.fullH > 1) this.resetView();
    this.redrawFull();
  }

  toggleMode(): MapMode {
    this.setMode(this.mode === 'national' ? 'hanyang' : 'national');
    return this.mode;
  }

  private applyMode(m: MapMode): void {
    this.mode = m;
    const nat = m === 'national';
    this.tabHan?.classList.toggle('is-on', !nat);
    this.tabNat?.classList.toggle('is-on', nat);
    this.legendHan?.classList.toggle('is-off', nat);
    this.legendNat?.classList.toggle('is-off', !nat);
    if (this.titleV) this.titleV.textContent = nat ? '팔도전도' : '한양도성도';
    if (this.titleS) this.titleS.textContent = nat ? '대동여지도 본 · 팔도 전도' : `${this.map.name || '한양'} · ${this.map.era || '정조 15년'}`;
    if (this.helpEl) {
      this.helpEl.textContent = nat
        ? '휠 확대·축소(1~8배) · 끌어서 옮기기 · 고을 클릭 = 자동 이동 · Shift+클릭 순간이동(개발) · Tab 도성도 · M / Esc 닫기'
        : '휠 확대·축소 · 끌어서 옮기기 · 클릭 = 그곳으로 자동 이동 · Shift+클릭 순간이동(개발)' + (this.national ? ' · Tab 팔도 전도' : '') + ' · M / Esc 닫기';
    }
    this.hoverHub = null;
    this.setTip(null);
  }

  private setTip(t: { x: number; y: number; title: string; sub: string; desc: string } | null): void {
    const el = this.tip;
    if (!el) return;
    if (!t) {
      el.classList.remove('is-on');
      return;
    }
    el.replaceChildren();
    const hd = document.createElement('div');
    hd.className = 'jp-map__tip-h';
    const nm = document.createElement('b');
    nm.textContent = t.title;
    const sb = document.createElement('span');
    sb.textContent = t.sub;
    hd.append(nm, sb);
    const ds = document.createElement('div');
    ds.className = 'jp-map__tip-d';
    ds.textContent = t.desc;
    el.append(hd, ds);
    el.style.transform = `translate(${Math.round(t.x)}px, ${Math.round(t.y)}px)`;
    el.classList.add('is-on');
  }

  private buildNatLegend(): void {
    const lg = this.legendNat;
    if (!lg) return;
    lg.replaceChildren();
    const lh = document.createElement('h4');
    lh.textContent = '범례 · 팔도';
    lg.appendChild(lh);
    const items: [NatGlyph, string, string?][] = [
      ['town1', '감영'],
      ['town2', '목·부 읍치'],
      ['town3', '군·현 읍치'],
      ['hub', '거점', '거'],
      ['station', '역참'],
      ['ferry', '나루 진도'],
      ['road', '대로 · 10리 방점'],
      ['river', '물길'],
      ['range', '산줄기'],
      ['peak', '명산'],
      ['pborder', '도 경계'],
      ['border', '국경'],
    ];
    for (const [kind, label, hj] of items) {
      const item = document.createElement('div');
      item.className = 'jp-lg';
      const c = document.createElement('canvas');
      c.width = c.height = 48;
      const cx = c.getContext('2d');
      if (cx) drawNatGlyph(cx, kind, 24, kind === 'peak' ? 28 : 24, kind === 'hub' ? 2.4 : 2.6, hj);
      const t = document.createElement('span');
      t.textContent = label;
      item.append(c, t);
      lg.appendChild(item);
    }
    // 지방 표식은 아이콘 한 줄 (마우스를 올리면 이름)
    const row = document.createElement('div');
    row.className = 'jp-lg-icons';
    for (const [kind, label] of M4_BLIP_LEGEND) {
      const c = document.createElement('canvas');
      c.width = c.height = 40;
      c.title = label;
      const cx = c.getContext('2d');
      if (cx) drawBlipGlyph(cx, kind, 20, 20, 3, false, false);
      const w = document.createElement('span');
      w.className = 'jp-lg-icon';
      const t = document.createElement('i');
      t.textContent = label.replace(/ \(.*\)$/, '');
      w.append(c, t);
      row.appendChild(w);
    }
    lg.appendChild(row);
  }

  // ─────────────────────────────── 사전 렌더 ───────────────────────────────

  private reRenderWhenFontsReady(): void {
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (!fonts) return;
    const loads = [
      fonts.load(`700 16px "Noto Serif KR"`, '운종가종각청계천숭례문경강남산주포의'),
      fonts.load(`16px "Gowun Batang"`, '운종가종각청계천숭례문한강남산'),
    ];
    Promise.allSettled(loads)
      .then(() => fonts.ready)
      .then(() => {
        this.render();
        if (this.fullOpen) this.redrawFull();
      })
      .catch(() => undefined);
  }

  private grainTile(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = 192;
    const g = ctx2d(c);
    const img = g.createImageData(192, 192);
    const rnd = mulberry32(1791);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = rnd();
      img.data[i] = 96;
      img.data[i + 1] = 76;
      img.data[i + 2] = 46;
      img.data[i + 3] = Math.floor(v * v * 30);
    }
    g.putImageData(img, 0, 0);
    // 닥나무 섬유
    g.lineCap = 'round';
    for (let i = 0; i < 70; i++) {
      const x = rnd() * 192;
      const y = rnd() * 192;
      const len = 6 + rnd() * 22;
      const a = rnd() * TAU;
      g.strokeStyle = `rgba(120, 96, 60, ${0.05 + rnd() * 0.08})`;
      g.lineWidth = 0.4 + rnd() * 0.6;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(
        x + Math.cos(a) * len * 0.5 + (rnd() - 0.5) * 6,
        y + Math.sin(a) * len * 0.5 + (rnd() - 0.5) * 6,
        x + Math.cos(a) * len,
        y + Math.sin(a) * len,
      );
      g.stroke();
    }
    return c;
  }

  /** 종이·산·구획 (글자가 없어 글꼴과 무관) */
  private renderUnder(): HTMLCanvasElement {
    const b = this.map.bounds;
    const s = this.scale;
    const W = this.base.width;
    const H = this.base.height;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = ctx2d(c);
    ctx.fillStyle = '#eee2c4';
    ctx.fillRect(0, 0, W, H);
    const pat = ctx.createPattern(this.grainTile(), 'repeat');
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, W, H);
    }
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);
    vg.addColorStop(0, 'rgba(150, 120, 70, 0)');
    vg.addColorStop(1, 'rgba(140, 108, 60, 0.24)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    ctx.setTransform(s, 0, 0, s, -b.minX * s, -b.minZ * s);
    this.drawNorth(ctx);
    this.drawHills(ctx);
    this.drawBlocks(ctx);
    return c;
  }

  private render(): void {
    const b = this.map.bounds;
    const s = this.scale;
    const W = this.base.width;
    const H = this.base.height;
    if (!this.under) this.under = this.renderUnder();
    const ctx = ctx2d(this.base);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(this.under, 0, 0);
    ctx.setTransform(s, 0, 0, s, -b.minX * s, -b.minZ * s);
    this.drawTurfWash(ctx);
    this.drawRoads(ctx);
    this.drawWater(ctx);
    this.drawWall(ctx);
    this.drawCompounds(ctx);
    this.drawLandmarks(ctx);
    this.drawBridges(ctx);
    this.drawJumak(ctx);
    this.drawLabels(ctx);

    // 테두리
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = 'rgba(31, 28, 24, 0.85)';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, W - 8, H - 8);
    ctx.lineWidth = 1.2;
    ctx.strokeRect(12, 12, W - 24, H - 24);
  }

  // ─────────────────────────────── M3: 세력 구역 ───────────────────────────────

  /** 구역 목록 갱신 — 사전 렌더 지도를 다시 합성 (주인이 바뀔 때만 불림) */
  setTurfs(turfs: HudTurf[]): void {
    this.turfs = turfs.slice();
    this.render();
    this.buildTurfLegend();
    if (this.fullOpen) this.redrawFull();
  }

  /** 길·물·글자 아래에 깔리는 옅은 세력색 (사전 렌더) */
  private drawTurfWash(ctx: CanvasRenderingContext2D): void {
    if (this.turfs.length === 0) return;
    ctx.save();
    for (const t of this.turfs) {
      const [x0, z0, x1, z1] = t.rect;
      const w = x1 - x0;
      const h = z1 - z0;
      if (w <= 0 || h <= 0) continue;
      const mine = t.owner === 'player';
      ctx.globalAlpha = TURF_WASH_MINI;
      ctx.fillStyle = t.color;
      ctx.fillRect(x0, z0, w, h);
      ctx.globalAlpha = 1;
      if (mine) {
        this.hatch(ctx, t.rect, 6, 1, 'rgba(201, 160, 70, 0.42)', 1.1);
        ctx.strokeStyle = 'rgba(176, 138, 62, 0.85)';
        ctx.lineWidth = 1.6;
      } else {
        ctx.strokeStyle = t.color;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1.1;
      }
      ctx.strokeRect(x0 + 0.8, z0 + 0.8, w - 1.6, h - 1.6);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  /** 전체 지도: 더 짙은 바탕 + 먹 점선 경계 + 이름 */
  private drawTurfsFull(ctx: CanvasRenderingContext2D, toS: (x: number, z: number) => [number, number], z: number, g: number): void {
    if (this.turfs.length === 0) return;
    const W = this.fullW;
    const H = this.fullH;
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    for (const t of this.turfs) {
      const [x0, y0] = toS(t.rect[0], t.rect[1]);
      const [x1, y1] = toS(t.rect[2], t.rect[3]);
      const w = x1 - x0;
      const h = y1 - y0;
      if (w <= 0 || h <= 0 || x1 < 0 || y1 < 0 || x0 > W || y0 > H) continue;
      const mine = t.owner === 'player';
      ctx.globalAlpha = TURF_WASH_FULL_EXTRA;
      ctx.fillStyle = t.color;
      ctx.fillRect(x0, y0, w, h);
      ctx.globalAlpha = 1;
      ctx.setLineDash([7 * g, 4 * g]);
      ctx.lineWidth = (mine ? 1.8 : 1.3) * g;
      ctx.strokeStyle = mine ? 'rgba(150, 112, 40, 0.95)' : 'rgba(31, 28, 24, 0.72)';
      ctx.strokeRect(x0, y0, w, h);
      ctx.setLineDash([]);
      if (mine) {
        ctx.lineWidth = 0.8 * g;
        ctx.strokeStyle = 'rgba(201, 160, 70, 0.9)';
        ctx.strokeRect(x0 + 2.5 * g, y0 + 2.5 * g, w - 5 * g, h - 5 * g);
      }
      // 구역 이름 (왼쪽 위 안쪽)
      if (w > 70 * g && h > 22 * g) {
        const fs = Math.max(11, Math.min(16, z * 7)) * (this.dpr > 1 ? this.dpr * 0.75 : 1);
        const label = `${t.name} · ${t.ownerName}`;
        ctx.font = `700 ${fs}px ${F_BODY}`;
        const tx = x0 + 4 * g;
        const ty = y0 + 3.5 * g;
        ctx.lineWidth = fs * 0.28;
        ctx.strokeStyle = 'rgba(244, 236, 216, 0.9)';
        ctx.strokeText(label, tx, ty);
        ctx.fillStyle = mine ? '#7a5a1c' : t.color;
        ctx.fillText(label, tx, ty);
      }
    }
    ctx.restore();
  }

  /** 전체 지도: 거점 깃발과 이름 (블립 위에) */
  private drawStrongholdsFull(ctx: CanvasRenderingContext2D, toS: (x: number, z: number) => [number, number], g: number, flash: boolean): void {
    const W = this.fullW;
    const H = this.fullH;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    for (const t of this.turfs) {
      const sh = t.stronghold;
      if (!sh) continue;
      const [sx, sy] = toS(sh.x, sh.z);
      if (sx < -40 || sy < -40 || sx > W + 40 || sy > H + 40) continue;
      const mine = t.owner === 'player';
      if (mine) {
        ctx.beginPath();
        ctx.arc(sx, sy, 9 * g, 0, TAU);
        ctx.fillStyle = 'rgba(201, 160, 70, 0.28)';
        ctx.fill();
        ctx.lineWidth = 1 * g;
        ctx.strokeStyle = 'rgba(150, 112, 40, 0.9)';
        ctx.stroke();
      }
      drawBlipGlyph(ctx, 'stronghold', sx, sy, g * 1.35, false, flash, mine ? GOLD : t.color);
      const fs = 8.5 * g;
      ctx.font = `700 ${fs}px ${F_BODY}`;
      ctx.lineWidth = fs * 0.32;
      ctx.strokeStyle = 'rgba(244, 236, 216, 0.92)';
      ctx.strokeText(sh.name, sx, sy + 8.5 * g);
      ctx.fillStyle = INK;
      ctx.fillText(sh.name, sx, sy + 8.5 * g);
    }
    ctx.restore();
  }

  /** 범례의 세력 구역 칸 (주인별 하나) */
  private buildTurfLegend(): void {
    const box = this.legendTurfs;
    if (!box) return;
    box.replaceChildren();
    const seen = new Map<string, HudTurf>();
    for (const t of this.turfs) if (!seen.has(t.owner)) seen.set(t.owner, t);
    box.classList.toggle('is-on', seen.size > 0);
    if (seen.size === 0) return;
    const hh = document.createElement('h4');
    hh.textContent = '세력 구역 세력';
    box.appendChild(hh);
    const owners = Array.from(seen.values()).sort((p, q) => (p.owner === 'player' ? -1 : q.owner === 'player' ? 1 : 0));
    for (const t of owners) {
      const item = document.createElement('div');
      item.className = 'jp-lg';
      const i = document.createElement('i');
      i.className = t.owner === 'player' ? 'is-turf is-mine' : 'is-turf';
      i.style.setProperty('--turf', t.color);
      const n = this.turfs.filter((x) => x.owner === t.owner).length;
      const tx = document.createElement('span');
      tx.textContent = t.owner === 'player' ? `내 구역 (${n})` : `${t.ownerName} (${n})`;
      item.append(i, tx);
      box.appendChild(item);
    }
  }

  private drawPeak(ctx: CanvasRenderingContext2D, x: number, z: number, w: number, h: number, rnd: () => number): void {
    const grad = ctx.createLinearGradient(0, z - h, 0, z);
    grad.addColorStop(0, 'rgba(70, 88, 62, 0.62)');
    grad.addColorStop(1, 'rgba(150, 160, 118, 0.08)');
    ctx.beginPath();
    ctx.moveTo(x - w / 2, z);
    ctx.quadraticCurveTo(x - w * 0.2, z - h * 0.55, x, z - h);
    ctx.quadraticCurveTo(x + w * 0.24, z - h * 0.5, x + w / 2, z);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    // 윤곽 (먹)
    ctx.beginPath();
    ctx.moveTo(x - w / 2, z);
    ctx.quadraticCurveTo(x - w * 0.2, z - h * 0.55, x, z - h);
    ctx.quadraticCurveTo(x + w * 0.24, z - h * 0.5, x + w / 2, z);
    ctx.strokeStyle = 'rgba(31, 28, 24, 0.82)';
    ctx.lineWidth = Math.max(0.7, w * 0.03);
    ctx.lineCap = 'round';
    ctx.stroke();
    // 준법
    ctx.strokeStyle = 'rgba(31, 28, 24, 0.32)';
    ctx.lineWidth = Math.max(0.4, w * 0.015);
    const n = 2 + Math.floor(rnd() * 3);
    for (let i = 0; i < n; i++) {
      const sx = x + (rnd() - 0.4) * w * 0.25;
      const sz = z - h * (0.65 + rnd() * 0.2);
      ctx.beginPath();
      ctx.moveTo(sx, sz);
      ctx.quadraticCurveTo(sx + w * 0.05, sz + h * 0.2, sx + (rnd() - 0.3) * w * 0.3, z - h * (0.1 + rnd() * 0.2));
      ctx.stroke();
    }
  }

  private drawNorth(ctx: CanvasRenderingContext2D): void {
    const b = this.map.bounds;
    const nr = this.map.terrain.northRise;
    if (!nr || nr.slope <= 0 || nr.startZ <= b.minZ) return;
    const wash = ctx.createLinearGradient(0, b.minZ, 0, nr.startZ);
    wash.addColorStop(0, 'rgba(78, 92, 64, 0.3)');
    wash.addColorStop(1, 'rgba(78, 92, 64, 0)');
    ctx.fillStyle = wash;
    ctx.fillRect(b.minX, b.minZ, b.maxX - b.minX, nr.startZ - b.minZ);
    const rnd = mulberry32(4401);
    const rows = [
      { z: b.minZ + 22, h: 20, w: 46 },
      { z: b.minZ + 40, h: 14, w: 36 },
    ];
    for (const row of rows) {
      if (row.z > nr.startZ) continue;
      for (let x = b.minX - 10; x < b.maxX + 20; x += row.w * (0.55 + rnd() * 0.3)) {
        this.drawPeak(ctx, x + (rnd() - 0.5) * 8, row.z + (rnd() - 0.5) * 6, row.w * (0.8 + rnd() * 0.4), row.h * (0.75 + rnd() * 0.5), rnd);
      }
    }
  }

  private drawHills(ctx: CanvasRenderingContext2D): void {
    let seed = 77;
    for (const hill of this.map.terrain.hills) {
      const R = hill.sigma * 1.5;
      const wash = ctx.createRadialGradient(hill.x, hill.z, 0, hill.x, hill.z, R);
      wash.addColorStop(0, 'rgba(80, 98, 66, 0.34)');
      wash.addColorStop(0.6, 'rgba(90, 104, 70, 0.14)');
      wash.addColorStop(1, 'rgba(90, 104, 70, 0)');
      ctx.fillStyle = wash;
      ctx.beginPath();
      ctx.arc(hill.x, hill.z, R, 0, TAU);
      ctx.fill();
      const rnd = mulberry32(seed++ * 131);
      const count = Math.round(4 + hill.height / 4);
      const peaks: { x: number; z: number; w: number; h: number }[] = [];
      for (let i = 0; i < count; i++) {
        const a = rnd() * TAU;
        const d = Math.sqrt(rnd()) * R * 0.72;
        const k = 1 - d / (R * 0.9);
        const w = hill.sigma * (0.35 + rnd() * 0.3) * (0.6 + k * 0.6);
        const h = w * (0.45 + k * 0.45) + hill.height * 0.4 * k;
        peaks.push({ x: hill.x + Math.cos(a) * d, z: hill.z + Math.sin(a) * d * 0.8, w, h });
      }
      peaks.sort((p, q) => p.z - q.z);
      for (const p of peaks) this.drawPeak(ctx, p.x, p.z, p.w, p.h, rnd);
    }
  }

  private hatch(ctx: CanvasRenderingContext2D, r: readonly number[], spacing: number, slope: number, style: string, width: number): void {
    const [x0, z0, x1, z1] = r;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, z0, x1 - x0, z1 - z0);
    ctx.clip();
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.beginPath();
    const h = z1 - z0;
    for (let x = x0 - Math.abs(slope) * h - spacing; x < x1 + spacing; x += spacing) {
      ctx.moveTo(x, z1);
      ctx.lineTo(x + slope * h, z0);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawTrees(ctx: CanvasRenderingContext2D, blk: BlockDef, per: number): void {
    const [x0, z0, x1, z1] = blk.rect;
    const area = (x1 - x0) * (z1 - z0);
    const n = Math.min(900, Math.floor(area / per));
    const rnd = mulberry32(blk.seed * 977 + 3);
    for (let i = 0; i < n; i++) {
      const x = x0 + 2 + rnd() * (x1 - x0 - 4);
      const z = z0 + 2 + rnd() * (z1 - z0 - 4);
      const r = 1.4 + rnd() * 1.4;
      ctx.beginPath();
      ctx.arc(x, z, r, 0, TAU);
      ctx.fillStyle = `rgba(${44 + Math.floor(rnd() * 20)}, ${70 + Math.floor(rnd() * 24)}, 44, 0.55)`;
      ctx.fill();
      ctx.lineWidth = 0.35;
      ctx.strokeStyle = 'rgba(31, 28, 24, 0.45)';
      ctx.stroke();
    }
  }

  private drawBlocks(ctx: CanvasRenderingContext2D): void {
    for (const blk of this.map.blocks) {
      const [x0, z0, x1, z1] = blk.rect;
      const w = x1 - x0;
      const h = z1 - z0;
      let fill = 'rgba(120, 105, 80, 0.14)';
      switch (blk.style) {
        case 'field': fill = 'rgba(150, 166, 92, 0.3)'; break;
        case 'forest': fill = 'rgba(72, 96, 62, 0.24)'; break;
        case 'hillside': fill = 'rgba(112, 122, 82, 0.2)'; break;
        case 'giwa': fill = 'rgba(64, 64, 72, 0.15)'; break;
        case 'choga': fill = 'rgba(176, 144, 84, 0.2)'; break;
        case 'mixed': fill = 'rgba(128, 110, 82, 0.16)'; break;
        case 'yangban': fill = 'rgba(96, 82, 92, 0.15)'; break;
        case 'jumak_row': fill = 'rgba(164, 112, 70, 0.19)'; break;
        case 'warehouse': fill = 'rgba(104, 92, 70, 0.22)'; break;
        case 'market': fill = 'rgba(184, 50, 39, 0.1)'; break;
      }
      ctx.fillStyle = fill;
      ctx.fillRect(x0, z0, w, h);
      switch (blk.style) {
        case 'field':
          this.hatch(ctx, blk.rect, 4, 0, 'rgba(90, 110, 50, 0.22)', 0.5);
          break;
        case 'forest':
          this.drawTrees(ctx, blk, 70);
          break;
        case 'hillside':
          this.drawTrees(ctx, blk, 200);
          break;
        case 'giwa':
          this.hatch(ctx, blk.rect, 3.2, 0.6, 'rgba(40, 40, 50, 0.12)', 0.45);
          break;
        case 'warehouse':
          this.hatch(ctx, blk.rect, 4, 0.8, 'rgba(60, 50, 40, 0.16)', 0.5);
          this.hatch(ctx, blk.rect, 4, -0.8, 'rgba(60, 50, 40, 0.16)', 0.5);
          break;
        case 'yangban':
          this.hatch(ctx, blk.rect, 5, -0.5, 'rgba(70, 50, 70, 0.1)', 0.45);
          break;
        default:
          break;
      }
      ctx.lineWidth = 0.6;
      ctx.strokeStyle = 'rgba(31, 28, 24, 0.26)';
      ctx.strokeRect(x0 + 0.3, z0 + 0.3, w - 0.6, h - 0.6);
    }
  }

  private polyline(ctx: CanvasRenderingContext2D, pts: Vec2T[]): void {
    ctx.beginPath();
    pts.forEach(([x, z], i) => (i === 0 ? ctx.moveTo(x, z) : ctx.lineTo(x, z)));
  }

  private drawRoads(ctx: CanvasRenderingContext2D): void {
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // 테두리 먹선
    for (const r of this.map.roads) {
      this.polyline(ctx, r.points);
      ctx.strokeStyle = r.main ? 'rgba(31, 28, 24, 0.78)' : 'rgba(31, 28, 24, 0.55)';
      ctx.lineWidth = r.width + (r.main ? 2.4 : 1.6);
      ctx.stroke();
    }
    for (const r of this.map.roads) {
      this.polyline(ctx, r.points);
      ctx.strokeStyle = r.surface === 'stone' ? '#ddd5c2' : '#ebdcb6';
      ctx.lineWidth = r.width;
      ctx.stroke();
      if (r.main) {
        this.polyline(ctx, r.points);
        ctx.strokeStyle = 'rgba(184, 50, 39, 0.28)';
        ctx.lineWidth = Math.max(0.8, r.width * 0.08);
        ctx.setLineDash([6, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    // 골목
    for (const a of this.map.alleys) {
      this.polyline(ctx, a.points);
      ctx.strokeStyle = 'rgba(244, 236, 216, 0.85)';
      ctx.lineWidth = a.width;
      ctx.stroke();
      this.polyline(ctx, a.points);
      ctx.strokeStyle = a.flag === 'pimatgol' ? 'rgba(122, 58, 40, 0.8)' : 'rgba(31, 28, 24, 0.62)';
      ctx.lineWidth = Math.max(0.8, a.width * 0.35);
      ctx.setLineDash([3.5, 2.6]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  private drawWater(ctx: CanvasRenderingContext2D): void {
    const b = this.map.bounds;
    const x0 = b.minX - 20;
    const xw = b.maxX - b.minX + 40;
    // 청계천
    const st = this.map.terrain.stream;
    ctx.fillStyle = 'rgba(37, 64, 92, 0.26)';
    ctx.fillRect(x0, st.z - st.bankHalf, xw, st.bankHalf * 2);
    ctx.fillStyle = 'rgba(37, 64, 92, 0.88)';
    ctx.fillRect(x0, st.z - st.floorHalf, xw, st.floorHalf * 2);
    ctx.strokeStyle = 'rgba(31, 28, 24, 0.75)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(x0, st.z - st.bankHalf);
    ctx.lineTo(x0 + xw, st.z - st.bankHalf);
    ctx.moveTo(x0, st.z + st.bankHalf);
    ctx.lineTo(x0 + xw, st.z + st.bankHalf);
    ctx.stroke();
    // 석축 눈금
    ctx.strokeStyle = 'rgba(31, 28, 24, 0.28)';
    ctx.lineWidth = 0.4;
    ctx.beginPath();
    for (let x = x0; x < x0 + xw; x += 3) {
      ctx.moveTo(x, st.z - st.bankHalf);
      ctx.lineTo(x, st.z - st.bankHalf + 1.2);
      ctx.moveTo(x + 1.5, st.z + st.bankHalf);
      ctx.lineTo(x + 1.5, st.z + st.bankHalf - 1.2);
    }
    ctx.stroke();
    // 물결
    ctx.strokeStyle = 'rgba(244, 236, 216, 0.55)';
    ctx.lineWidth = 0.45;
    ctx.beginPath();
    for (let x = x0; x <= x0 + xw; x += 1.5) {
      const z = st.z + Math.sin(x * 0.9) * 0.9;
      if (x === x0) ctx.moveTo(x, z);
      else ctx.lineTo(x, z);
    }
    ctx.stroke();

    // 경강
    const rv = this.map.terrain.river;
    const bottom = b.maxZ + 20;
    if (rv.bankZ < bottom) {
      ctx.fillStyle = 'rgba(214, 196, 150, 0.65)';
      ctx.fillRect(x0, rv.bankZ - 6, xw, 6);
      const g = ctx.createLinearGradient(0, rv.bankZ, 0, bottom);
      g.addColorStop(0, 'rgba(48, 78, 108, 0.78)');
      g.addColorStop(1, 'rgba(28, 50, 74, 0.95)');
      ctx.fillStyle = g;
      ctx.fillRect(x0, rv.bankZ, xw, bottom - rv.bankZ);
      ctx.strokeStyle = 'rgba(31, 28, 24, 0.8)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (let x = x0; x <= x0 + xw; x += 4) {
        const z = rv.bankZ + Math.sin(x * 0.05) * 0.8;
        if (x === x0) ctx.moveTo(x, z);
        else ctx.lineTo(x, z);
      }
      ctx.stroke();
      // 물결 무늬
      ctx.strokeStyle = 'rgba(244, 236, 216, 0.42)';
      ctx.lineWidth = 0.55;
      let row = 0;
      for (let z = rv.bankZ + 6; z < bottom; z += 7, row++) {
        ctx.beginPath();
        for (let x = x0 + (row % 2) * 6; x < x0 + xw; x += 12) {
          ctx.moveTo(x - 2.8, z);
          ctx.arc(x, z, 2.8, Math.PI, 0);
        }
        ctx.stroke();
      }
    }
  }

  private drawWall(ctx: CanvasRenderingContext2D): void {
    const wall = this.map.wall;
    const gate = wall.gate;
    const gapHalf = gate.width / 2;
    const pieces: { ax: number; az: number; bx: number; bz: number }[] = [];
    let gateAngle = 0;
    for (let i = 0; i < wall.points.length - 1; i++) {
      const [ax, az] = wall.points[i];
      const [bx, bz] = wall.points[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      const ux = (bx - ax) / len;
      const uz = (bz - az) / len;
      const t = (gate.x - ax) * ux + (gate.z - az) * uz;
      const perp = Math.abs((gate.x - ax) * -uz + (gate.z - az) * ux);
      if (perp < Math.max(gate.depth, wall.thickness * 2) && t > -gapHalf && t < len + gapHalf) {
        gateAngle = Math.atan2(uz, ux);
        const t0 = t - gapHalf;
        const t1 = t + gapHalf;
        if (t0 > 0) pieces.push({ ax, az, bx: ax + ux * t0, bz: az + uz * t0 });
        if (t1 < len) pieces.push({ ax: ax + ux * t1, az: az + uz * t1, bx, bz });
      } else {
        pieces.push({ ax, az, bx, bz });
      }
    }
    ctx.lineCap = 'butt';
    for (const p of pieces) {
      const len = Math.hypot(p.bx - p.ax, p.bz - p.az);
      const ux = (p.bx - p.ax) / len;
      const uz = (p.bz - p.az) / len;
      const ox = -uz; // 바깥쪽 (진행 방향 오른쪽)
      const oz = ux;
      ctx.beginPath();
      ctx.moveTo(p.ax, p.az);
      ctx.lineTo(p.bx, p.bz);
      ctx.strokeStyle = '#2b2620';
      ctx.lineWidth = wall.thickness * 1.25;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(160, 150, 130, 0.55)';
      ctx.lineWidth = wall.thickness * 0.35;
      ctx.stroke();
      // 여장
      ctx.fillStyle = '#2b2620';
      const off = wall.thickness * 0.62 + 0.9;
      for (let d = 2.5; d < len - 1; d += 5) {
        const cx = p.ax + ux * d + ox * off;
        const cz = p.az + uz * d + oz * off;
        ctx.save();
        ctx.translate(cx, cz);
        ctx.rotate(Math.atan2(uz, ux));
        ctx.fillRect(-1, -0.9, 2, 1.8);
        ctx.restore();
      }
    }
    // 문루
    ctx.save();
    ctx.translate(gate.x, gate.z);
    ctx.rotate(gateAngle);
    const gw = gate.width * 0.86;
    const gd = gate.depth * 0.8;
    ctx.fillStyle = '#cfc5ad';
    ctx.fillRect(-gw / 2, -gd / 2, gw, gd);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.9;
    ctx.strokeRect(-gw / 2, -gd / 2, gw, gd);
    ctx.fillStyle = 'rgba(31, 28, 24, 0.75)';
    ctx.fillRect(-gate.archWidth / 2, -gd / 2, gate.archWidth, gd);
    // 지붕
    const rw = gw * 1.12;
    const rd = gd * 0.62;
    ctx.beginPath();
    ctx.moveTo(-rw / 2 - 2, -rd / 2 - 1.5);
    ctx.quadraticCurveTo(0, -rd / 2 + 1.2, rw / 2 + 2, -rd / 2 - 1.5);
    ctx.lineTo(rw / 2 - 1, rd / 2);
    ctx.quadraticCurveTo(0, rd / 2 - 1, -rw / 2 + 1, rd / 2);
    ctx.closePath();
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.fillStyle = HANJI;
    ctx.font = `700 ${Math.max(4, rd * 0.9)}px ${F_HANJA}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('문', 0, 0.3);
    ctx.restore();
  }

  private drawCompounds(ctx: CanvasRenderingContext2D): void {
    for (const c of this.map.compounds) {
      ctx.save();
      ctx.translate(c.x, c.z);
      ctx.rotate(-c.rot);
      const yb = c.type === 'yangban';
      ctx.fillStyle = yb ? 'rgba(184, 50, 39, 0.13)' : 'rgba(122, 58, 100, 0.17)';
      ctx.fillRect(-c.w / 2, -c.d / 2, c.w, c.d);
      ctx.strokeStyle = yb ? SEAL : PLUM;
      ctx.lineWidth = 1.3;
      ctx.lineCap = 'round';
      ctx.setLineDash([0.1, 2.6]);
      ctx.strokeRect(-c.w / 2 + 0.8, -c.d / 2 + 0.8, c.w - 1.6, c.d - 1.6);
      ctx.setLineDash([]);
      // 안채 표시: 작은 마당 □
      ctx.strokeStyle = yb ? 'rgba(184, 50, 39, 0.5)' : 'rgba(122, 58, 100, 0.55)';
      ctx.lineWidth = 0.6;
      ctx.strokeRect(-c.w * 0.18, -c.d * 0.18, c.w * 0.36, c.d * 0.36);
      ctx.restore();
    }
  }

  private drawLandmarks(ctx: CanvasRenderingContext2D): void {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const lm of this.map.landmarks) {
      ctx.save();
      ctx.translate(lm.x, lm.z);
      ctx.rotate(-lm.rot);
      const big = lm.w > 30 || lm.d > 30;
      if (big) {
        ctx.fillStyle = 'rgba(184, 50, 39, 0.16)';
        ctx.fillRect(-lm.w / 2, -lm.d / 2, lm.w, lm.d);
        ctx.strokeStyle = SEAL;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(-lm.w / 2, -lm.d / 2, lm.w, lm.d);
      }
      ctx.restore();
      const sz = big ? 14 : Math.max(8, Math.min(14, Math.min(lm.w, lm.d)));
      ctx.save();
      ctx.translate(lm.x, lm.z);
      ctx.rotate(-0.05);
      ctx.fillStyle = SEAL;
      ctx.fillRect(-sz / 2, -sz / 2, sz, sz);
      ctx.strokeStyle = 'rgba(244, 236, 216, 0.8)';
      ctx.lineWidth = sz * 0.06;
      ctx.strokeRect(-sz / 2 + sz * 0.1, -sz / 2 + sz * 0.1, sz * 0.8, sz * 0.8);
      ctx.fillStyle = HANJI;
      ctx.font = `700 ${sz * 0.62}px ${F_HANJA}`;
      ctx.fillText(LANDMARK_CHAR[lm.type] ?? (lm.hanja ? lm.hanja.charAt(0) : '인'), 0, sz * 0.04);
      ctx.restore();
    }
  }

  private drawBridges(ctx: CanvasRenderingContext2D): void {
    for (const br of this.map.bridges) {
      const x0 = br.x - br.width / 2;
      const z0 = br.z - br.length / 2;
      ctx.fillStyle = br.style === 'wood' ? '#a8845a' : '#d3cab3';
      ctx.fillRect(x0, z0, br.width, br.length);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(x0, z0);
      ctx.lineTo(x0, z0 + br.length);
      ctx.moveTo(x0 + br.width, z0);
      ctx.lineTo(x0 + br.width, z0 + br.length);
      ctx.stroke();
      // 난간 눈금
      ctx.lineWidth = 0.4;
      ctx.beginPath();
      for (let z = z0 + 2; z < z0 + br.length - 1; z += 2.5) {
        ctx.moveTo(x0, z);
        ctx.lineTo(x0 + 1.2, z);
        ctx.moveTo(x0 + br.width, z);
        ctx.lineTo(x0 + br.width - 1.2, z);
      }
      ctx.stroke();
      if (br.gauge) {
        ctx.fillStyle = INDIGO;
        ctx.fillRect(br.x + br.width / 2 + 1.5, br.z - 1, 1.6, 2);
      }
    }
  }

  private drawJumak(ctx: CanvasRenderingContext2D): void {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const j of this.map.jumak) {
      ctx.beginPath();
      ctx.arc(j.x, j.z, 5.5, 0, TAU);
      ctx.fillStyle = 'rgba(244, 236, 216, 0.95)';
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.fillStyle = INK;
      ctx.font = `700 7px ${F_HANJA}`;
      ctx.fillText('주', j.x, j.z + 0.4);
    }
  }

  private drawLabels(ctx: CanvasRenderingContext2D): void {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const l of this.map.labels) {
      const size = l.size;
      let fill = INK;
      let halo = 'rgba(244, 236, 216, 0.88)';
      if (l.kind === 'water') {
        const inRiver = l.z > this.map.terrain.river.bankZ;
        fill = inRiver ? HANJI : INDIGO;
        halo = inRiver ? 'rgba(25, 45, 66, 0.85)' : 'rgba(244, 236, 216, 0.88)';
      } else if (l.kind === 'mountain') {
        fill = '#2f3d2a';
      }
      ctx.font = `700 ${size}px ${F_HANJA}`;
      const text = l.text;
      // 글자 사이를 조금 띄워 붓글씨 간판처럼
      const chars = Array.from(text);
      const gap = size * 0.08;
      const widths = chars.map((ch) => ctx.measureText(ch).width);
      const total = widths.reduce((a, w) => a + w, 0) + gap * (chars.length - 1);
      let x = l.x - total / 2;
      ctx.lineWidth = size * 0.22;
      ctx.strokeStyle = halo;
      chars.forEach((ch, i) => {
        ctx.strokeText(ch, x + widths[i] / 2, l.z);
        x += widths[i] + gap;
      });
      x = l.x - total / 2;
      ctx.fillStyle = fill;
      chars.forEach((ch, i) => {
        ctx.fillText(ch, x + widths[i] / 2, l.z);
        x += widths[i] + gap;
      });
      if (l.sub) {
        const ss = Math.max(4.5, size * 0.52);
        ctx.font = `${ss}px ${F_BODY}`;
        ctx.lineWidth = ss * 0.3;
        ctx.strokeStyle = halo;
        ctx.strokeText(l.sub, l.x, l.z + size * 0.82);
        ctx.fillStyle = fill;
        ctx.globalAlpha = 0.85;
        ctx.fillText(l.sub, l.x, l.z + size * 0.82);
        ctx.globalAlpha = 1;
      }
    }
  }

  // ─────────────────────────────── 미니맵 ───────────────────────────────

  /** 매 프레임: 회전 원형 미니맵 */
  drawMini(s: HudSnapshot, dt: number): void {
    this.last = s;
    this.time += dt;
    const S = this.miniSize;
    if (S <= 0) return;
    const ctx = this.miniCtx;
    const g = S / 200;
    const rim = 9 * g;
    const R = S / 2 - rim;
    const C = S / 2;
    const regional = this.isRegional(s);
    const radius = regional ? NAT_MINI_RADIUS_M : MINI_RADIUS_M;
    const k = R / radius;
    const px = s.player.x;
    const pz = s.player.z;
    const cy = s.cameraYaw;
    const c = Math.cos(cy);
    const sn = Math.sin(cy);
    const flash = Math.sin(this.time * 12) > 0;
    const pulse = this.time * 0.9;
    const b = this.map.bounds;

    const toScreen = (x: number, z: number): [number, number] => {
      const dx = x - px;
      const dz = z - pz;
      return [C + k * (-dx * c + dz * sn), C - k * (dx * sn + dz * c)];
    };
    const dirScreen = (ux: number, uz: number): [number, number] => [-ux * c + uz * sn, -(ux * sn + uz * c)];

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, S, S);

    ctx.save();
    ctx.beginPath();
    ctx.arc(C, C, R, 0, TAU);
    ctx.clip();
    ctx.fillStyle = regional ? NAT_SEA : '#d9cba8';
    ctx.fillRect(0, 0, S, S);

    // 지도 (월드 → 화면 아핀 변환)
    const a = -k * c;
    const bb = -k * sn;
    const cc = k * sn;
    const d = -k * c;
    const M: Affine = [a, bb, cc, d, C - (a * px + cc * pz), C - (bb * px + d * pz)];
    if (regional && this.national) {
      const rr = radius * 1.05;
      this.national.paint(ctx, {
        M,
        k,
        g,
        view: { minX: px - rr, minZ: pz - rr, maxX: px + rr, maxZ: pz + rr },
        mini: true,
        time: this.time,
        inset: { img: this.base, rect: { minX: b.minX, minZ: b.minZ, maxX: b.maxX, maxZ: b.maxZ } },
      });
    } else {
      ctx.setTransform(M[0], M[1], M[2], M[3], M[4], M[5]);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.base, b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // 수색 범위
    if (s.searchArea) {
      const [sx, sy] = toScreen(s.searchArea.x, s.searchArea.z);
      ctx.beginPath();
      ctx.arc(sx, sy, s.searchArea.r * k, 0, TAU);
      ctx.fillStyle = 'rgba(184, 50, 39, 0.08)';
      ctx.fill();
      ctx.setLineDash([5 * g, 4 * g]);
      ctx.lineDashOffset = -this.time * 10 * g;
      ctx.lineWidth = 1.6 * g;
      ctx.strokeStyle = 'rgba(184, 50, 39, 0.8)';
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 시야 콘
    for (const bl of s.blips) {
      if (!bl.cone || bl.cone <= 0 || bl.yaw === undefined) continue;
      const dist = Math.hypot(bl.x - px, bl.z - pz);
      if (dist > radius + bl.cone) continue;
      const [sx, sy] = toScreen(bl.x, bl.z);
      const [vx, vy] = dirScreen(Math.sin(bl.yaw), Math.cos(bl.yaw));
      const ang = Math.atan2(vy, vx);
      const half = bl.coneHalf ?? 0.6;
      const rr = bl.cone * k;
      const grad = ctx.createRadialGradient(sx, sy, 0, sx, sy, rr);
      const col = bl.alert ? '184, 50, 39' : '37, 64, 92';
      grad.addColorStop(0, `rgba(${col}, ${bl.alert ? 0.52 : 0.42})`);
      grad.addColorStop(1, `rgba(${col}, 0.06)`);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.arc(sx, sy, rr, ang - half, ang + half);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }

    // 블립 (중요도 낮은 것 먼저)
    const order = (bl: HudBlip): number => (bl.kind === 'citizen' || bl.kind === 'merchant' ? 0 : LOW_KINDS.has(bl.kind) ? 1 : 2);
    const sorted = s.blips.slice().sort((p, q) => order(p) - order(q));
    const inner = R - 5 * g;
    for (const bl of sorted) {
      let [sx, sy] = toScreen(bl.x, bl.z);
      const ddx = sx - C;
      const ddy = sy - C;
      const dl = Math.hypot(ddx, ddy);
      let gg = g;
      if (dl > inner) {
        if (!RIM_KINDS.has(bl.kind)) continue;
        sx = C + (ddx / dl) * inner;
        sy = C + (ddy / dl) * inner;
        gg = g * 0.75;
        ctx.globalAlpha = 0.75;
      }
      drawBlipGlyph(ctx, bl.kind, sx, sy, gg, !!bl.alert, flash, bl.color, pulse);
      ctx.globalAlpha = 1;
    }

    // 길잡이
    if (s.waypoint) {
      const [wx, wy] = toScreen(s.waypoint.x, s.waypoint.z);
      const ddx = wx - C;
      const ddy = wy - C;
      const dl = Math.hypot(ddx, ddy);
      if (dl <= R - 8 * g) {
        drawWaypointGlyph(ctx, wx, wy, g);
      } else if (dl > 0) {
        const ux = ddx / dl;
        const uy = ddy / dl;
        const ex = C + ux * (R - 7 * g);
        const ey = C + uy * (R - 7 * g);
        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(Math.atan2(uy, ux));
        ctx.beginPath();
        ctx.moveTo(6 * g, 0);
        ctx.lineTo(-4 * g, -5 * g);
        ctx.lineTo(-1.5 * g, 0);
        ctx.lineTo(-4 * g, 5 * g);
        ctx.closePath();
        ctx.fillStyle = SEAL;
        ctx.fill();
        ctx.lineWidth = 1.2 * g;
        ctx.strokeStyle = HANJI;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 플레이어
    const [fx, fy] = dirScreen(Math.sin(s.player.yaw), Math.cos(s.player.yaw));
    drawArrow(ctx, C, C, Math.atan2(fy, fx) + Math.PI / 2, g);

    // M4: 축척 막대 (리 단위)
    if (regional) this.drawScaleBar(ctx, C, C + R * 0.66, k, g, R);

    // 안쪽 그림자
    const shade = ctx.createRadialGradient(C, C, R * 0.7, C, C, R);
    shade.addColorStop(0, 'rgba(60, 40, 20, 0)');
    shade.addColorStop(1, 'rgba(60, 40, 20, 0.28)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, S, S);
    ctx.restore();

    // 테두리 (옻칠 원판)
    ctx.beginPath();
    ctx.arc(C, C, R + rim / 2, 0, TAU);
    ctx.lineWidth = rim;
    ctx.strokeStyle = '#2b1812';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(C, C, R + 0.8 * g, 0, TAU);
    ctx.lineWidth = 1.2 * g;
    ctx.strokeStyle = 'rgba(176, 138, 62, 0.9)';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(C, C, R + rim - 1.5 * g, 0, TAU);
    ctx.lineWidth = 0.8 * g;
    ctx.strokeStyle = 'rgba(176, 138, 62, 0.55)';
    ctx.stroke();

    // 사방 눈금 (지도와 함께 회전)
    const [nx, ny] = dirScreen(0, -1);
    const nAng = Math.atan2(ny, nx);
    ctx.strokeStyle = 'rgba(244, 236, 216, 0.75)';
    ctx.lineWidth = 1.2 * g;
    ctx.beginPath();
    for (let i = 1; i < 8; i++) {
      const aa = nAng + (i * TAU) / 8;
      const len = i % 2 === 0 ? 4.5 * g : 2.5 * g;
      ctx.moveTo(C + Math.cos(aa) * (R + rim / 2 - len / 2), C + Math.sin(aa) * (R + rim / 2 - len / 2));
      ctx.lineTo(C + Math.cos(aa) * (R + rim / 2 + len / 2), C + Math.sin(aa) * (R + rim / 2 + len / 2));
    }
    ctx.stroke();

    // 북 표지
    const mx = C + Math.cos(nAng) * (R + rim / 2);
    const my = C + Math.sin(nAng) * (R + rim / 2);
    ctx.beginPath();
    ctx.arc(mx, my, 8.5 * g, 0, TAU);
    ctx.fillStyle = SEAL;
    ctx.fill();
    ctx.lineWidth = 1.2 * g;
    ctx.strokeStyle = HANJI;
    ctx.stroke();
    ctx.fillStyle = HANJI;
    ctx.font = `700 ${10 * g}px ${F_HANJA}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('북', mx, my + 0.6 * g);
  }

  /** 미니맵 아래쪽 '십리' 축척 막대 (게임 안 1리 ≈ 27 m) */
  private drawScaleBar(ctx: CanvasRenderingContext2D, cx: number, cy: number, k: number, g: number, R: number): void {
    const opts: [number, string][] = [[20, '이십리'], [10, '십리'], [5, '오리'], [2, '이리'], [1, '일리']];
    let ri = 10;
    let label = '십리';
    for (const [n, l] of opts) {
      ri = n;
      label = l;
      if (n * RI_M * k <= R * 0.62) break;
    }
    const len = ri * RI_M * k;
    const x0 = cx - len / 2;
    const h = 3.2 * g;
    ctx.save();
    ctx.fillStyle = 'rgba(244, 236, 216, 0.9)';
    ctx.fillRect(x0 - 4 * g, cy - 10 * g, len + 8 * g, 14.5 * g);
    const segs = ri >= 5 ? 5 : ri;
    for (let i = 0; i < segs; i++) {
      ctx.fillStyle = i % 2 === 0 ? INK : HANJI;
      ctx.fillRect(x0 + (len * i) / segs, cy, len / segs, h);
    }
    ctx.lineWidth = 0.9 * g;
    ctx.strokeStyle = INK;
    ctx.strokeRect(x0, cy, len, h);
    ctx.fillStyle = INK;
    ctx.font = `700 ${6.8 * g}px ${F_HANJA}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(label, cx, cy - 2 * g);
    ctx.restore();
  }

  // ─────────────────────────────── 전체 지도 ───────────────────────────────

  private buildFull(): void {
    const el = this.fullEl;
    const frame = document.createElement('div');
    frame.className = 'jp-map__frame jp-paper';
    const rodT = document.createElement('div');
    rodT.className = 'jp-map__rod jp-map__rod--t';
    const rodB = document.createElement('div');
    rodB.className = 'jp-map__rod jp-map__rod--b';
    frame.append(rodT, rodB, this.fullCanvas);

    const title = document.createElement('div');
    title.className = 'jp-map__title';
    const tv = document.createElement('div');
    tv.className = 'jp-map__title-v';
    tv.textContent = '한양도성도';
    const ts = document.createElement('div');
    ts.className = 'jp-map__title-s';
    ts.textContent = `${this.map.name || '한양'} · ${this.map.era || '정조 15년'}`;
    const seal = document.createElement('div');
    seal.className = 'jp-seal';
    seal.textContent = '도서';
    title.append(tv, ts, seal);
    this.titleV = tv;
    this.titleS = ts;

    // M4: 한양 도성도 / 팔도 전도 탭 (팔도 자료가 들어오면 보임)
    const tabs = document.createElement('div');
    tabs.className = 'jp-map__tabs';
    const mkTab = (hj: string, ko: string, m: MapMode): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'jp-map__tab';
      const bh = document.createElement('b');
      bh.textContent = hj;
      const bs = document.createElement('span');
      bs.textContent = ko;
      b.append(bh, bs);
      b.addEventListener('click', () => {
        this.setMode(m);
        b.blur();
      });
      tabs.appendChild(b);
      return b;
    };
    this.tabHan = mkTab('한양 도성도', '도성 안', 'hanyang');
    this.tabNat = mkTab('팔도 전도', '조선 팔도', 'national');
    const tabKey = document.createElement('span');
    tabKey.className = 'jp-key jp-map__tabkey';
    tabKey.textContent = 'Tab';
    tabs.appendChild(tabKey);
    this.tabHan.classList.add('is-on');
    this.tabs = tabs;

    const legendNat = document.createElement('div');
    legendNat.className = 'jp-map__legend jp-map__legend--nat is-off';
    this.legendNat = legendNat;
    const tip = document.createElement('div');
    tip.className = 'jp-map__tip jp-paper';
    this.tip = tip;

    const legend = document.createElement('div');
    legend.className = 'jp-map__legend';
    this.legendHan = legend;
    const lh = document.createElement('h4');
    lh.textContent = '범례';
    legend.appendChild(lh);
    const glyphItems: [BlipKind, string][] = [
      ['podocheong', '포도청'],
      ['hyeminseo', '혜민서'],
      ['jumak', '주막'],
      ['law', '포졸·순라군'],
      ['damo', '다모'],
      ['army', '군병'],
      ['cavalry', '기마'],
      ['bounty', '현상금 사냥꾼'],
      ['gang', '왈패·검계'],
      ['pickup', '줍는 병기'],
      ['stones', '돌무더기'],
      ['market', '장터 (5일장)'],
      ['shop', '가게'],
      ['clothes', '옷전·포목점'],
      ['clothesline', '빨랫줄 (옷 훔치기)'],
      ['fence', '장물아비'],
      ['gambling', '투전판·윷판'],
      ['vehicle', '말·달구지'],
      ['gama', '가마'],
      ['ferry', '나루'],
      ['jail', '옥사'],
      ['stronghold', '세력 거점'],
      ['hideout', '은신처'],
      ['event', '돌발 사건'],
      ['ally', '우리 편 조직원'],
    ];
    for (const [kind, label] of glyphItems) {
      const item = document.createElement('div');
      item.className = 'jp-lg';
      const c = document.createElement('canvas');
      c.width = c.height = 40;
      const cx = c.getContext('2d');
      if (cx) drawBlipGlyph(cx, kind, 20, 20, 3, false, false);
      const t = document.createElement('span');
      t.textContent = label;
      item.append(c, t);
      legend.appendChild(item);
    }
    const swatches: [string, string][] = [
      ['is-yangban', '양반가 안채 (숨을 곳)'],
      ['is-gibang', '기방 (숨을 곳)'],
      ['is-wall', '도성 성곽'],
      ['is-water', '하천·경강'],
      ['is-search', '수색 범위'],
    ];
    for (const [cls, label] of swatches) {
      const item = document.createElement('div');
      item.className = 'jp-lg';
      const i = document.createElement('i');
      i.className = cls;
      const t = document.createElement('span');
      t.textContent = label;
      item.append(i, t);
      legend.appendChild(item);
    }

    const lt = document.createElement('div');
    lt.className = 'jp-map__lgturf';
    legend.appendChild(lt);
    this.legendTurfs = lt;

    const help = document.createElement('div');
    help.className = 'jp-map__help';
    help.textContent = '휠 확대·축소 · 끌어서 옮기기 · 클릭 = 그곳으로 자동 이동 · Shift+클릭 순간이동(개발) · M / Esc 닫기';
    this.helpEl = help;

    el.append(frame, title, legend, legendNat, tabs, tip, help);

    // 입력이 게임으로 새지 않도록
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'pointerdown', 'pointerup']) {
      el.addEventListener(type, (e) => {
        e.stopPropagation();
        if (type === 'contextmenu') e.preventDefault();
      });
    }

    const cv = this.fullCanvas;
    cv.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.setTip(null);
        this.hoverHub = null;
        const rect = cv.getBoundingClientRect();
        const mx = (e.clientX - rect.left) * this.dpr;
        const my = (e.clientY - rect.top) * this.dpr;
        const [wx, wz] = this.fullToWorld(mx, my);
        const vw = this.vw;
        const [zMin, zMax] = this.zoomRange();
        const nz = Math.min(zMax, Math.max(zMin, vw.zoom * Math.exp(-e.deltaY * 0.0015)));
        vw.zoom = nz;
        vw.cx = wx - (mx - this.fullW / 2) / nz;
        vw.cz = wz - (my - this.fullH / 2) / nz;
        this.clampView();
        this.redrawFull();
      },
      { passive: false },
    );
    el.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
    cv.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      cv.setPointerCapture(e.pointerId);
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
    });
    cv.addEventListener('pointermove', (e) => {
      const dr = this.drag;
      if (!dr || dr.id !== e.pointerId) {
        if (!dr) this.hover(e);
        return;
      }
      const dx = e.clientX - dr.x;
      const dy = e.clientY - dr.y;
      dr.x = e.clientX;
      dr.y = e.clientY;
      dr.moved += Math.abs(dx) + Math.abs(dy);
      if (dr.moved > 5) cv.classList.add('is-drag');
      const vw = this.vw;
      vw.cx -= (dx * this.dpr) / vw.zoom;
      vw.cz -= (dy * this.dpr) / vw.zoom;
      if (dr.moved > 5) this.setTip(null);
      this.clampView();
      this.redrawFull();
    });
    const end = (e: PointerEvent): void => {
      const dr = this.drag;
      if (!dr || dr.id !== e.pointerId) return;
      this.drag = null;
      cv.classList.remove('is-drag');
      if (cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId);
      if (e.type === 'pointerup' && dr.moved <= 5) {
        const rect = cv.getBoundingClientRect();
        const [wx, wz] = this.fullToWorld((e.clientX - rect.left) * this.dpr, (e.clientY - rect.top) * this.dpr);
        // 팔도 지도: 마우스 아래 거점 (화면 기준으로 판정)
        let hubId: string | null = null;
        if (this.mode === 'national' && this.national) {
          const hb = this.national.hubAt((e.clientX - rect.left) * this.dpr, (e.clientY - rect.top) * this.dpr, this.natAffine(), this.nview.zoom, this.natG());
          hubId = hb ? hb.id : null;
        }
        this.onMapClick?.(wx, wz, e.shiftKey, hubId);
      }
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('pointerleave', () => {
      if (this.hoverHub) {
        this.hoverHub = null;
        this.redrawFull();
      }
      this.setTip(null);
    });
  }

  /** 팔도 지도: 거점 위에 마우스를 올리면 설명 툴팁 */
  private hover(e: PointerEvent): void {
    const nat = this.national;
    if (!nat || this.mode !== 'national' || this.fullW <= 1) return;
    const rect = this.fullCanvas.getBoundingClientRect();
    const sx = (e.clientX - rect.left) * this.dpr;
    const sy = (e.clientY - rect.top) * this.dpr;
    const hb = nat.hubAt(sx, sy, this.natAffine(), this.nview.zoom, this.natG());
    const id = hb ? hb.id : null;
    if (id !== this.hoverHub) {
      this.hoverHub = id;
      this.redrawFull();
    }
    if (!hb) {
      this.setTip(null);
      return;
    }
    const host = this.fullEl.getBoundingClientRect();
    const pv = nat.data.provinces.find((p) => p.id === hb.provinceId);
    this.setTip({
      x: e.clientX - host.left + 16,
      y: e.clientY - host.top + 14,
      title: hb.name,
      sub: pv ? pv.name : '',
      desc: hb.desc,
    });
  }

  private get vw(): FullView {
    return this.mode === 'national' && this.national ? this.nview : this.view;
  }

  private get fb(): WorldRect {
    if (this.mode === 'national' && this.national) return this.national.bounds;
    const b = this.map.bounds;
    return { minX: b.minX, minZ: b.minZ, maxX: b.maxX, maxZ: b.maxZ };
  }

  /** 확대 범위: 도성도는 기존대로, 팔도는 전도 맞춤의 1~8배 */
  private zoomRange(): [number, number] {
    const fit = this.fitZoom();
    if (this.mode === 'national' && this.national) return [fit, fit * 8];
    return [fit * 0.85, 8 * this.dpr];
  }

  private natG(): number {
    return Math.max(1, this.dpr * 0.9);
  }

  private natAffine(): Affine {
    const z = this.nview.zoom;
    return [z, 0, 0, z, this.fullW / 2 - this.nview.cx * z, this.fullH / 2 - this.nview.cz * z];
  }

  private fitZoom(): number {
    const b = this.fb;
    if (this.fullW <= 0 || this.fullH <= 0) return 1;
    return Math.min(this.fullW / (b.maxX - b.minX), this.fullH / (b.maxZ - b.minZ));
  }

  private resetView(): void {
    const fit = this.fitZoom();
    const p = this.last?.player;
    const b = this.fb;
    const nv: FullView = {
      cx: p ? p.x : (b.minX + b.maxX) / 2,
      cz: p ? p.z : (b.minZ + b.maxZ) / 2,
      zoom: fit * (this.mode === 'national' ? 1.4 : 1.7),
    };
    if (this.mode === 'national' && this.national) {
      this.nview = nv;
      this.nviewInit = true;
    } else {
      this.view = nv;
    }
    this.clampView();
  }

  private clampView(): void {
    const b = this.fb;
    const vw = this.vw;
    const [zMin, zMax] = this.zoomRange();
    if (this.mode === 'national' && this.national) vw.zoom = Math.min(zMax, Math.max(zMin, vw.zoom));
    const hw = this.fullW / 2 / vw.zoom;
    const hh = this.fullH / 2 / vw.zoom;
    const cxMin = b.minX + hw;
    const cxMax = b.maxX - hw;
    const czMin = b.minZ + hh;
    const czMax = b.maxZ - hh;
    vw.cx = cxMin > cxMax ? (b.minX + b.maxX) / 2 : Math.min(cxMax, Math.max(cxMin, vw.cx));
    vw.cz = czMin > czMax ? (b.minZ + b.maxZ) / 2 : Math.min(czMax, Math.max(czMin, vw.cz));
  }

  private fullToWorld(sx: number, sy: number): [number, number] {
    const vw = this.vw;
    return [(sx - this.fullW / 2) / vw.zoom + vw.cx, (sy - this.fullH / 2) / vw.zoom + vw.cz];
  }

  private redrawFull(): void {
    if (this.fullOpen && this.last) this.drawFull(this.last);
  }

  /** 전체 지도 (열려 있을 때만 그림) */
  drawFull(s: HudSnapshot): void {
    this.last = s;
    if (!this.fullOpen || this.fullW <= 0) return;
    if (this.mode === 'national' && this.national) {
      this.drawFullNational(s, this.national);
      return;
    }
    const ctx = this.fullCtx;
    const W = this.fullW;
    const H = this.fullH;
    const z = this.view.zoom;
    const b = this.map.bounds;
    const g = Math.max(1.2, Math.min(2.6, z * 0.9)) * (this.dpr > 1 ? this.dpr * 0.75 : 1);
    const flash = Math.sin(this.time * 12) > 0;
    const toS = (x: number, zz: number): [number, number] => [(x - this.view.cx) * z + W / 2, (zz - this.view.cz) * z + H / 2];

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#e4d6b4';
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    const [ox, oy] = toS(b.minX, b.minZ);
    ctx.drawImage(this.base, ox, oy, (b.maxX - b.minX) * z, (b.maxZ - b.minZ) * z);
    this.drawTurfsFull(ctx, toS, z, g);

    if (s.searchArea) {
      const [sx, sy] = toS(s.searchArea.x, s.searchArea.z);
      ctx.beginPath();
      ctx.arc(sx, sy, s.searchArea.r * z, 0, TAU);
      ctx.fillStyle = 'rgba(184, 50, 39, 0.1)';
      ctx.fill();
      ctx.setLineDash([6 * g, 5 * g]);
      ctx.lineWidth = 1.5 * g;
      ctx.strokeStyle = 'rgba(184, 50, 39, 0.85)';
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const pulse = this.time * 0.9;
    for (const bl of s.blips) {
      if (FULLMAP_SKIP.has(bl.kind)) continue;
      // 구역 목록에 있는 거점은 아래에서 이름과 함께 그림
      if (bl.kind === 'stronghold' && this.turfs.some((t) => t.stronghold && Math.abs(t.stronghold.x - bl.x) < 4 && Math.abs(t.stronghold.z - bl.z) < 4)) continue;
      const [sx, sy] = toS(bl.x, bl.z);
      if (sx < -20 || sy < -20 || sx > W + 20 || sy > H + 20) continue;
      if (bl.cone && bl.cone > 0 && bl.yaw !== undefined) {
        const ang = Math.atan2(Math.cos(bl.yaw), Math.sin(bl.yaw));
        const half = bl.coneHalf ?? 0.6;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.arc(sx, sy, bl.cone * z, ang - half, ang + half);
        ctx.closePath();
        ctx.fillStyle = bl.alert ? 'rgba(184, 50, 39, 0.22)' : 'rgba(37, 64, 92, 0.18)';
        ctx.fill();
      }
      drawBlipGlyph(ctx, bl.kind, sx, sy, g, !!bl.alert, flash, bl.color, pulse);
    }
    this.drawStrongholdsFull(ctx, toS, g, flash);
    if (s.waypoint) {
      const [wx, wy] = toS(s.waypoint.x, s.waypoint.z);
      drawWaypointGlyph(ctx, wx, wy, g * 1.2);
    }
    const [px, py] = toS(s.player.x, s.player.z);
    const ang = Math.atan2(Math.cos(s.player.yaw), Math.sin(s.player.yaw)) + Math.PI / 2;
    ctx.beginPath();
    ctx.arc(px, py, 13 * g, 0, TAU);
    ctx.strokeStyle = 'rgba(184, 50, 39, 0.45)';
    ctx.lineWidth = 1.5 * g;
    ctx.stroke();
    drawArrow(ctx, px, py, ang, g * 1.25);
  }

  /** 팔도 전도 (열려 있을 때만) */
  private drawFullNational(s: HudSnapshot, nat: NationalMap): void {
    if (!this.nviewInit && this.fullW > 1) this.resetView();
    const ctx = this.fullCtx;
    const W = this.fullW;
    const H = this.fullH;
    const z = this.nview.zoom;
    const g = this.natG();
    const M = this.natAffine();
    const flash = Math.sin(this.time * 12) > 0;
    const pulse = this.time * 0.9;
    const toS = (x: number, zz: number): [number, number] => [M[0] * x + M[4], M[3] * zz + M[5]];
    const view: WorldRect = {
      minX: this.nview.cx - W / 2 / z,
      maxX: this.nview.cx + W / 2 / z,
      minZ: this.nview.cz - H / 2 / z,
      maxZ: this.nview.cz + H / 2 / z,
    };
    const hb = this.map.bounds;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#b9c4c0';
    ctx.fillRect(0, 0, W, H);
    nat.paint(ctx, {
      M,
      k: z,
      g,
      view,
      mini: false,
      time: this.time,
      inset: { img: this.base, rect: { minX: hb.minX, minZ: hb.minZ, maxX: hb.maxX, maxZ: hb.maxZ } },
      hoverHub: this.hoverHub,
    });
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    if (s.searchArea) {
      const [sx, sy] = toS(s.searchArea.x, s.searchArea.z);
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(4 * g, s.searchArea.r * z), 0, TAU);
      ctx.fillStyle = 'rgba(184, 50, 39, 0.1)';
      ctx.fill();
      ctx.setLineDash([6 * g, 5 * g]);
      ctx.lineWidth = 1.5 * g;
      ctx.strokeStyle = 'rgba(184, 50, 39, 0.85)';
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // 블립: 사람·탈것처럼 자잘한 것은 플레이어 가까이만, 확대가 낮으면 생략
    const kc = z / g;
    const px0 = s.player.x;
    const pz0 = s.player.z;
    for (const bl of s.blips) {
      if (FULLMAP_SKIP.has(bl.kind)) continue;
      const person = NAT_PERSON_KINDS.has(bl.kind);
      if (person && (kc < 0.03 || Math.hypot(bl.x - px0, bl.z - pz0) > NAT_FAR_SKIP)) continue;
      const [sx, sy] = toS(bl.x, bl.z);
      if (sx < -20 || sy < -20 || sx > W + 20 || sy > H + 20) continue;
      drawBlipGlyph(ctx, bl.kind, sx, sy, g * (person ? 0.85 : 1), !!bl.alert, flash, bl.color, pulse);
    }
    if (s.waypoint) {
      const [wx, wy] = toS(s.waypoint.x, s.waypoint.z);
      drawWaypointGlyph(ctx, wx, wy, g * 1.3);
    }
    const [px, py] = toS(px0, pz0);
    const ang = Math.atan2(Math.cos(s.player.yaw), Math.sin(s.player.yaw)) + Math.PI / 2;
    const ring = 0.5 + 0.5 * Math.sin(this.time * 3);
    ctx.beginPath();
    ctx.arc(px, py, (14 + ring * 6) * g, 0, TAU);
    ctx.strokeStyle = `rgba(184, 50, 39, ${(0.55 - ring * 0.35).toFixed(3)})`;
    ctx.lineWidth = 2 * g;
    ctx.stroke();
    drawArrow(ctx, px, py, ang, g * 1.35);
  }

  dispose(): void {
    for (const ro of this.observers) ro.disconnect();
    this.observers = [];
  }
}
