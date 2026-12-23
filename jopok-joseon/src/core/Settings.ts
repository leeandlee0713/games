import type { GameContext } from './GameContext';

export type GraphicsMode = 'auto' | 'high' | 'medium' | 'low';
const QUALITY = { auto: 'auto', high: 2, medium: 1, low: 0 } as const;

/** 브라우저에 저장되는 플레이 설정 (시점·감도·소리·화질) */
export interface SettingsData {
  freeLook: boolean;
  firstPerson: boolean;
  camDistance: number;
  /** 마우스 감도 배율 (0.4 ~ 2.5) */
  sensitivity: number;
  invertY: boolean;
  /** 전체 음량 (0 ~ 1) */
  volume: number;
  /** 화면 안내문 */
  hints: boolean;
  /** 화질 */
  graphics: GraphicsMode;
}

const KEY = 'jopok_settings_v1';
const BASE_SENS = 0.0022;

const DEFAULTS: SettingsData = {
  freeLook: false,
  firstPerson: false,
  camDistance: 6.4,
  sensitivity: 1,
  invertY: false,
  volume: 1,
  hints: true,
  graphics: 'auto',
};

export class Settings {
  data: SettingsData = { ...DEFAULTS };

  constructor(private ctx: GameContext) {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) this.data = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<SettingsData>) };
    } catch {
      this.data = { ...DEFAULTS };
    }
  }

  /** 저장된 값을 게임에 반영 */
  apply(): void {
    const { camera, input, audio, renderer } = this.ctx;
    const d = this.data;
    camera.freeLook = d.freeLook;
    camera.firstPerson = d.firstPerson;
    camera.distance = Math.max(camera.minDist, Math.min(camera.maxDist, d.camDistance));
    input.sensitivity = BASE_SENS * d.sensitivity;
    input.invertY = d.invertY;
    audio.setUserVolume(d.volume);
    this.ctx.hud.hintsEnabled = d.hints;
    renderer.qualityMode = QUALITY[d.graphics] ?? 'auto';
    renderer.applyQuality();
    this.ctx.engineRelock?.();
  }

  /** 지금 게임 상태(시점 등)를 읽어 저장 */
  save(): void {
    const { camera } = this.ctx;
    this.data.freeLook = camera.freeLook;
    this.data.firstPerson = camera.firstPerson;
    this.data.camDistance = camera.distance;
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      /* 저장소를 못 쓰면 이번 판만 */
    }
  }

  set<K extends keyof SettingsData>(k: K, v: SettingsData[K]): void {
    this.data[k] = v;
    this.apply();
    this.save();
  }

  reset(): void {
    this.data = { ...DEFAULTS };
    this.apply();
    this.save();
  }
}
