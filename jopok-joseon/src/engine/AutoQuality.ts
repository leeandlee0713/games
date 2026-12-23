import type { FxQuality } from './PostFX';

/** 그리기 단계: 후처리 품질, 계단 현상 제거 표본 수, 장면을 그리는 해상도 비율 */
export interface DrawLevel {
  fx: FxQuality;
  samples: number;
  scale: number;
}

/** 자동 화질이 오르내리는 단계 (앞쪽일수록 곱고 무거움) */
export const DRAW_LEVELS: readonly DrawLevel[] = [
  { fx: 2, samples: 4, scale: 1 },
  { fx: 2, samples: 2, scale: 1 },
  { fx: 2, samples: 2, scale: 0.9 },
  { fx: 2, samples: 2, scale: 0.8 },
  { fx: 2, samples: 2, scale: 0.72 },
  { fx: 1, samples: 2, scale: 0.65 },
  { fx: 1, samples: 2, scale: 0.57 },
  { fx: 0, samples: 0, scale: 0.5 },
];

/** 한 단계를 그리는 데 드는 상대 비용 (어림) */
const cost = (l: DrawLevel): number => 0.2 + 0.8 * l.scale * l.scale * (l.samples > 2 ? 1.14 : l.samples ? 1 : 0.88) * (l.fx === 2 ? 1.08 : 1);

/**
 * 자동 화질: 프레임을 자꾸 놓치고 그 까닭이 그래픽 쪽이면 한 단계 낮추고, 여유가 이어지면 다시 올림.
 * 올렸다가 바로 내려오는 일이 되풀이되면 다음번엔 더 오래 지켜본 뒤 올림.
 */
export class AutoQuality {
  level = 1;
  /** 놓친 프레임의 비율 (최근 1초쯤) */
  private missed = 0;
  private hold = 2;
  private calm = 0;
  private wait = 5;
  private sinceUp = 1e9;

  /**
   * @param dt 지난 프레임 간격(초) @param target 목표 간격(ms)
   * @param gpu 그래픽 처리 시간(ms, 못 재면 0) @param cpu 게임 계산 시간(ms)
   * @param still 시점이 멈춰 있나 (가장 고운 단계는 처음 켤 때 잠깐 멈추므로 이때만 올림)
   */
  update(dt: number, target: number, gpu: number, cpu: number, still: boolean): number {
    if (dt > 0.3) {
      this.missed = 0;
      this.hold = Math.max(this.hold, 1);
      return this.level;
    }
    const miss = dt * 1000 > target * 1.4 ? 1 : 0;
    this.missed += (miss - this.missed) * Math.min(1, dt / 0.7);
    this.sinceUp += dt;
    if ((this.hold -= dt) > 0) return this.level;
    const last = DRAW_LEVELS.length - 1;
    const gpuBound = gpu > 0 ? gpu > target * 0.7 : cpu < target * 0.7;
    if (this.missed > 0.22 && gpuBound && this.level < last) {
      if (this.sinceUp < 15) this.wait = Math.min(120, this.wait * 2.5);
      this.set(Math.min(last, this.level + (gpu > target * 1.35 ? 2 : 1)), 1.4);
      return this.level;
    }
    if (this.level > 0) {
      const next = (gpu * cost(DRAW_LEVELS[this.level - 1])) / cost(DRAW_LEVELS[this.level]);
      const roomy = this.missed < 0.03 && (gpu > 0 ? next < target * 0.76 : true);
      this.calm = roomy ? this.calm + dt : Math.max(0, this.calm - dt * 2);
      // 그래픽 시간을 못 재는 브라우저에서는 더 뜸하게 올려 봄
      if (this.calm > (gpu > 0 ? this.wait : this.wait * 4) && (still || this.level > 1)) {
        this.set(this.level - 1, 1.4);
        this.sinceUp = 0;
      }
    }
    return this.level;
  }

  private set(level: number, hold: number): void {
    this.level = level;
    this.hold = hold;
    this.calm = this.missed = 0;
  }
}

/** 그래픽칩이 한 화면을 그리는 데 걸린 시간 (잴 수 없는 브라우저에서는 0) */
export class GpuTimer {
  /** 최근 값의 부드러운 평균 (ms) */
  ms = 0;
  /** 개발용 계측기가 같은 시계를 쓸 때 꺼 둠 */
  enabled = true;
  private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private readonly pending: WebGLQuery[] = [];
  private readonly free: WebGLQuery[] = [];
  private active = false;
  private n = 0;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as typeof this.ext;
  }

  begin(): void {
    // 세 화면에 한 번만 잼
    if (!this.ext || !this.enabled || ++this.n % 3 || this.pending.length > 3) return;
    const q = this.free.pop() ?? this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.pending.push(q);
    this.active = true;
  }

  end(): void {
    const { gl, ext } = this;
    if (!ext) return;
    if (this.active) {
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      this.active = false;
      return;
    }
    const q = this.pending[0];
    if (!q || !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) return;
    this.pending.shift();
    this.free.push(q);
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return;
    const ms = (gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6;
    if (ms > 0 && ms < 400) this.ms += (ms - this.ms) * (this.ms ? 0.12 : 1);
  }

  /** 단계가 바뀌면 옛 값을 새 비용에 맞춰 옮김 */
  rescale(k: number): void {
    this.ms *= k;
  }
}

export const levelCost = cost;

/**
 * 화면 주사율에 맞춘 박자. 120Hz 넘는 화면에서 매번 그릴 힘이 없으면 두 번에 한 번만 그려
 * 8ms·16ms 가 뒤섞여 덜컥거리는 대신 고르게 60프레임이 나오게 함.
 */
export class FramePacer {
  /** 화면이 새로 그려지는 간격 (ms) */
  refresh = 1000 / 60;
  /** 몇 번에 한 번 그릴지 */
  every = 1;
  private last = 0;
  private readonly seen: number[] = [];
  private n = 0;
  private roomy = 0;

  /** 화면 갱신마다 부름. false 면 이번에는 그리지 않고 쉼 */
  tick(t: number): boolean {
    const d = t - this.last;
    this.last = t;
    if (d > 2 && d < 60 && this.seen.push(d) >= 40) {
      this.seen.sort((a, b) => a - b);
      this.refresh = this.seen[6];
      this.seen.length = 0;
    }
    return ++this.n % this.every === 0;
  }

  /** 그린 뒤: 빠른 화면이면 힘이 남는지 보고 매번 그릴지 정함 */
  tune(dt: number, gpu: number, cpu: number): void {
    const half = Math.max(1, Math.floor((1000 / this.refresh + 2) / 58));
    if (half === 1) {
      this.every = 1;
      return;
    }
    const load = Math.max(gpu, cpu) / this.refresh;
    const ok = gpu > 0 && load < (this.every === 1 ? 0.8 : 0.55);
    this.roomy = ok ? Math.min(3, this.roomy + dt) : this.every === 1 ? this.roomy - dt * 2 : 0;
    if (this.every !== 1 && this.roomy >= 3) this.every = 1;
    else if (this.every === 1 && this.roomy <= 0) this.every = half;
  }

  /** 지금 목표로 삼는 프레임 간격 (ms) */
  get target(): number {
    return this.refresh * this.every;
  }
}
