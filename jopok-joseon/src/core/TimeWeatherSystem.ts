import type { EventBus, WeatherKind } from './EventBus';
import type { DayPhase, NpcSchedules } from './types';
import { clamp, smoothstep } from './MathUtil';
import { rng } from './Random';

/** 12시진: 자시(23~1시)부터 */
export const SIJIN = [
  { hanja: '子時', name: '자시', label: '한밤' },
  { hanja: '丑時', name: '축시', label: '깊은 밤' },
  { hanja: '寅時', name: '인시', label: '새벽' },
  { hanja: '卯時', name: '묘시', label: '해 뜰 녘' },
  { hanja: '辰時', name: '진시', label: '아침' },
  { hanja: '巳時', name: '사시', label: '늦은 아침' },
  { hanja: '午時', name: '오시', label: '한낮' },
  { hanja: '未時', name: '미시', label: '한낮 지나' },
  { hanja: '申時', name: '신시', label: '오후' },
  { hanja: '酉時', name: '유시', label: '해 질 녘' },
  { hanja: '戌時', name: '술시', label: '저녁' },
  { hanja: '亥時', name: '해시', label: '밤' },
];

const DAY_NAMES = [
  '초하루', '초이틀', '초사흘', '초나흘', '초닷새', '초엿새', '초이레', '초여드레', '초아흐레', '초열흘',
  '열하루', '열이틀', '열사흘', '열나흘', '보름', '열엿새', '열이레', '열여드레', '열아흐레', '스무날',
  '스무하루', '스무이틀', '스무사흘', '스무나흘', '스무닷새', '스무엿새', '스무이레', '스무여드레', '스무아흐레', '그믐',
];
const GAK = ['초각', '이각', '삼각', '사각'];

export const INJEONG_HOUR = 22;
export const PARU_HOUR = 4;
export const MARKET_OPEN = 5;
export const MARKET_CLOSE = 19;

interface BellSeq {
  kind: 'injeong' | 'paru';
  total: number;
  struck: number;
  timer: number;
}

/**
 * 게임 시간: 현실 1초 = 게임 1분 (1시진 = 현실 2분, 하루 = 현실 24분).
 * 인정(22시) 28타 → 통금, 파루(4시) 33타 → 해제.
 */
export class TimeWeatherSystem {
  /** 하루 안의 게임 분 (0~1440) */
  minutes = 7 * 60 + 30;
  day = 0;
  timeScale = 1;
  weather: WeatherKind = 'clear';
  /** 시각 효과용 부드러운 값 */
  rain01 = 0;
  fog01 = 0;
  /** M3: 눈 (0~1) · 장마 폭우 (0~1, rain01 과 함께 오름) · 쌓인 눈 (0~1, 천천히) */
  snow01 = 0;
  storm01 = 0;
  snowCover = 0;
  wetness = 0;
  wind = 0.3;
  private weatherTimer = 0;
  /** M3: 계절별 날씨 고르기 (SeasonSystem 이 넣음) */
  weatherPicker: (() => WeatherKind) | null = null;
  private lastSijin = -1;
  private bell: BellSeq | null = null;
  private curfewFlag = false;
  private marketFlag = false;
  /** 디버그 강제 개장 상태: null = 시간에 따름 */
  marketOverride: boolean | null = null;
  private startMonth = 3;
  private startDay = 6;

  constructor(private bus: EventBus, private schedules: NpcSchedules) {
    this.curfewFlag = this.computeCurfew();
    this.marketFlag = this.computeMarket();
    this.lastSijin = this.sijinIndex;
    this.weatherTimer = 240 + rng.range(0, 300);
  }

  get hour(): number {
    return this.minutes / 60;
  }
  get sijinIndex(): number {
    return Math.floor((((this.hour + 1) % 24) + 24) % 24 / 2);
  }
  get sijinProgress(): number {
    const h = (((this.hour + 1) % 24) + 24) % 24;
    return (h % 2) / 2;
  }
  get gakLabel(): string {
    const s = SIJIN[this.sijinIndex].name.replace('시', '');
    const h = (((this.hour + 1) % 24) + 24) % 24;
    const half = h % 2 < 1 ? '초' : '정';
    const m = this.minutes % 60;
    return `${s}${half} ${GAK[Math.min(3, Math.floor(m / 15))]}`;
  }
  get clock(): string {
    const h = Math.floor(this.hour);
    const m = Math.floor(this.minutes % 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  get dateLabel(): string {
    const total = this.startDay - 1 + this.day;
    const d = total % 30;
    return `정조 15년 신해년 ${this.month}월 ${DAY_NAMES[d]}`;
  }
  /** M3: 음력 달 (1~12) */
  get month(): number {
    const total = this.startDay - 1 + this.day;
    return ((((this.startMonth - 1 + Math.floor(total / 30)) % 12) + 12) % 12) + 1;
  }
  /** M3: 계절 (1~2·12월 겨울, 3~5 봄, 6~8 여름, 9~11 가을) */
  get season(): 'spring' | 'summer' | 'autumn' | 'winter' {
    const m = this.month;
    return m >= 3 && m <= 5 ? 'spring' : m >= 6 && m <= 8 ? 'summer' : m >= 9 && m <= 11 ? 'autumn' : 'winter';
  }
  /** M3: 지금 날짜는 두고 달만 바꿈 (디버그 계절 전환·저장 복원) */
  setMonth(m: number): void {
    const diff = (((m - this.month) % 12) + 12) % 12;
    this.startMonth += diff;
    this.weatherTimer = 0;
  }
  get startMonthValue(): number {
    return this.startMonth;
  }
  set startMonthValue(v: number) {
    this.startMonth = v;
  }
  /** 음력 날짜 (1~30) — 5일장 장날 계산용 */
  get lunarDay(): number {
    return ((this.startDay - 1 + this.day) % 30) + 1;
  }
  /** 5일장 장날인가 (끝자리 규칙: cycle[0] 이 1~5) */
  isMarketDay(cycle: [number, number]): boolean {
    return this.lunarDay % 5 === cycle[0] % 5;
  }
  /** 다음 장날까지 남은 날 수 (오늘이면 0) */
  daysToMarket(cycle: [number, number]): number {
    for (let i = 0; i < 6; i++) {
      const d = ((this.startDay - 1 + this.day + i) % 30) + 1;
      if (d % 5 === cycle[0] % 5) return i;
    }
    return 0;
  }
  get curfew(): boolean {
    return this.curfewFlag;
  }
  get marketOpen(): boolean {
    return this.marketOverride ?? this.marketFlag;
  }
  get phase(): DayPhase {
    const h = this.hour;
    const p = this.schedules.phases;
    for (const key of ['dawn', 'day', 'dusk', 'evening'] as DayPhase[]) {
      if (h >= p[key].from && h < p[key].to) return key;
    }
    return 'curfew';
  }
  /** 태양 고도 (라디안, 음수면 지평선 아래) — 음력 3월(양력 4월) 한양 기준 */
  get sunElevation(): number {
    const h = this.hour;
    const t = (h - 6.1) / (18.9 - 6.1); // 해 뜸 6:06 · 해 짐 18:54
    return Math.sin(t * Math.PI) * 1.02 - (t < 0 || t > 1 ? 0.25 * Math.min(1, Math.abs(t < 0 ? t : t - 1) * 3) : 0);
  }
  /** 0 = 한낮, 1 = 깊은 밤 */
  get night01(): number {
    return 1 - smoothstep(-0.12, 0.18, this.sunElevation);
  }
  get bellRinging(): boolean {
    return this.bell !== null;
  }

  private computeCurfew(): boolean {
    const h = this.hour;
    return h >= INJEONG_HOUR || h < PARU_HOUR;
  }
  private computeMarket(): boolean {
    const h = this.hour;
    return h >= MARKET_OPEN && h < MARKET_CLOSE;
  }

  setWeather(w: WeatherKind): void {
    if (w === this.weather) return;
    this.weather = w;
    this.weatherTimer = 200 + rng.range(0, 400);
    this.bus.emit('weather', { kind: w });
  }

  /** 특정 시각으로 건너뛰기 (종 이벤트는 경계를 넘으면 발생) */
  jumpToHour(hour: number): void {
    let target = hour * 60;
    if (target <= this.minutes) {
      target += 1440;
    }
    this.advance(target - this.minutes, true);
  }

  update(realDt: number): void {
    this.advance(realDt * this.timeScale, false);
    // 종소리는 현실 시간 기준
    if (this.bell) {
      this.bell.timer -= realDt;
      if (this.bell.timer <= 0) {
        this.bell.struck++;
        this.bus.emit('time:bell', { strike: this.bell.struck, total: this.bell.total, kind: this.bell.kind });
        this.bell.timer = this.bell.struck === 1 ? 1.6 : Math.max(0.35, 1.35 / Math.sqrt(Math.max(1, this.timeScale / 4)));
        if (this.bell.struck >= this.bell.total) this.bell = null;
      }
    }
    // 날씨 (현실 시간 기준 전환)
    this.weatherTimer -= realDt * Math.max(1, this.timeScale * 0.25);
    if (this.weatherTimer <= 0) {
      const r = rng.next();
      this.setWeather(this.weatherPicker ? this.weatherPicker() : r < 0.62 ? 'clear' : r < 0.84 ? 'rain' : 'fog');
    }
    const k = 1 - Math.exp(-realDt * 0.35);
    this.rain01 += ((this.weather === 'rain' || this.weather === 'storm' ? 1 : 0) - this.rain01) * k;
    this.storm01 += ((this.weather === 'storm' ? 1 : 0) - this.storm01) * k;
    this.snow01 += ((this.weather === 'snow' ? 1 : 0) - this.snow01) * k;
    this.fog01 += ((this.weather === 'fog' ? 1 : 0) - this.fog01) * k;
    const snowing = this.snow01 > 0.4;
    this.snowCover = clamp(this.snowCover + (snowing ? realDt * 0.012 * Math.max(1, this.timeScale * 0.25) : -realDt * (this.season === 'winter' ? 0.0008 : 0.01) * Math.max(1, this.timeScale * 0.25)), 0, 1);
    this.wetness = clamp(this.wetness + (this.rain01 > 0.3 ? realDt * 0.05 : -realDt * 0.01), 0, 1);
    this.wind += (0.3 + this.rain01 * 0.5 - this.wind) * k;
  }

  private advance(gameMinutes: number, jumping: boolean): void {
    if (gameMinutes <= 0) return;
    let remaining = gameMinutes;
    // 경계를 놓치지 않도록 최대 30분씩
    while (remaining > 0) {
      const step = Math.min(30, remaining);
      remaining -= step;
      const prevH = this.hour;
      this.minutes += step;
      if (this.minutes >= 1440) {
        this.minutes -= 1440;
        this.day++;
        this.bus.emit('time:day', { day: this.day });
      }
      const h = this.hour;
      const crossed = (edge: number): boolean => (prevH < edge && h >= edge) || (prevH > h && (edge > prevH || edge <= h));
      if (crossed(INJEONG_HOUR)) this.startBell('injeong', jumping);
      if (crossed(PARU_HOUR)) this.startBell('paru', jumping);
      const c = this.computeCurfew();
      if (c !== this.curfewFlag) this.curfewFlag = c;
      const m = this.computeMarket();
      if (m !== this.marketFlag) {
        this.marketFlag = m;
        if (this.marketOverride === null) this.bus.emit('world:market', { open: m });
      }
      const s = this.sijinIndex;
      if (s !== this.lastSijin) {
        this.lastSijin = s;
        this.bus.emit('time:sijin', { index: s });
      }
    }
  }

  private startBell(kind: 'injeong' | 'paru', jumping: boolean): void {
    this.bell = { kind, total: kind === 'injeong' ? 28 : 33, struck: 0, timer: jumping ? 0.2 : 0.05 };
    if (kind === 'injeong') this.bus.emit('time:injeong', {});
    else this.bus.emit('time:paru', {});
  }

  serialize(): { minutes: number; day: number; weather: WeatherKind; startMonth?: number; snowCover?: number } {
    return { minutes: this.minutes, day: this.day, weather: this.weather, startMonth: this.startMonth, snowCover: this.snowCover };
  }
  restore(s: { minutes: number; day: number; weather: WeatherKind; startMonth?: number; snowCover?: number }): void {
    this.minutes = s.minutes;
    this.day = s.day;
    this.weather = s.weather;
    if (typeof s.startMonth === 'number') this.startMonth = s.startMonth;
    this.snowCover = s.snowCover ?? 0;
    this.rain01 = s.weather === 'rain' || s.weather === 'storm' ? 1 : 0;
    this.storm01 = s.weather === 'storm' ? 1 : 0;
    this.snow01 = s.weather === 'snow' ? 1 : 0;
    this.fog01 = s.weather === 'fog' ? 1 : 0;
    this.curfewFlag = this.computeCurfew();
    this.marketFlag = this.computeMarket();
    this.lastSijin = this.sijinIndex;
    this.bell = null;
  }
}
