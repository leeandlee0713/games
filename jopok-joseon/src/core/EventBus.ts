// 모듈 간 느슨한 결합을 위한 타입 안전 Pub/Sub 이벤트 버스.
export type WantedState = 'clear' | 'pursuit' | 'searching';
export type WeatherKind = 'clear' | 'rain' | 'fog' | 'snow' | 'storm';
export type NotifyKind = 'info' | 'warn' | 'danger' | 'seal' | 'quiet';

export interface GameEvents {
  notify: { text: string; kind?: NotifyKind; duration?: number };
  hint: { text: string; duration?: number };
  bark: { actorId: number; text: string; duration?: number };
  crime: { type: string; label: string; x: number; y: number; z: number; witnessed: boolean; heat: number };
  'wanted:level': { level: number; prev: number };
  'wanted:state': { state: WantedState };
  'time:sijin': { index: number };
  'time:injeong': Record<string, never>;
  'time:paru': Record<string, never>;
  'time:bell': { strike: number; total: number; kind: 'injeong' | 'paru' };
  'time:day': { day: number };
  weather: { kind: WeatherKind };
  'player:hit': { damage: number; fromId: number };
  'player:downed': Record<string, never>;
  'player:arrested': Record<string, never>;
  'player:died': Record<string, never>;
  'player:respawn': { reason: 'arrest' | 'death' | 'load' | 'release' };
  'player:disguise': { id: string | null };
  'player:vehicle': { kind: string; on: boolean };
  'market:fiveday': { open: boolean };
  'combat:parry': { x: number; y: number; z: number; byPlayer: boolean };
  'combat:hit': { attackerId: number; targetId: number; lethal: boolean; killed: boolean; ko: boolean };
  'assets:mode': { mode: string; glbCount: number; total: number };
  money: { amount: number; delta: number };
  weapon: { id: string };
  'world:gate': { open: boolean };
  'world:market': { open: boolean };
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<keyof GameEvents, Set<Handler<unknown>>>();

  on<K extends keyof GameEvents>(type: K, fn: Handler<GameEvents[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(fn as Handler<unknown>);
    return () => set!.delete(fn as Handler<unknown>);
  }

  emit<K extends keyof GameEvents>(type: K, payload: GameEvents[K]): void {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const fn of Array.from(set)) {
      try {
        (fn as Handler<GameEvents[K]>)(payload);
      } catch (err) {
        console.error(`[EventBus] ${String(type)} handler error`, err);
      }
    }
  }
}
