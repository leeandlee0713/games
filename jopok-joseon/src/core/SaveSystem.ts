// IndexedDB 세이브/로드 — 자동 저장 슬롯 'auto' 와 수동 슬롯 'slot1'.
export interface SaveDataM2 {
  economy: { items: Record<string, number>; outfits: string[] };
  disguise: { worn: string | null };
  prison: { seized: { weapons: string[]; items: Record<string, number>; outfit: string | null; money: number } | null };
}

export interface SaveData {
  version: 1;
  savedAt: number;
  time: { minutes: number; day: number; weather: import('./EventBus').WeatherKind; startMonth?: number; snowCover?: number };
  player: {
    pos: [number, number, number];
    yaw: number;
    hp: number;
    money: number;
    weapons: string[];
    slotSel: Record<number, string>;
    ammo: Record<string, number>;
    activeSlot: number;
  };
  stats: Record<string, number>;
  crimes: Record<string, number>;
  m2?: SaveDataM2;
  m3?: { factions: import('../gameplay/FactionSystem').FactionSave };
  m4?: import('../gameplay/RegionSystem').RegionSave;
}

const DB_NAME = 'jopok-joseon';
const STORE = 'saves';

export class SaveSystem {
  private dbp: Promise<IDBDatabase> | null = null;

  private db(): Promise<IDBDatabase> {
    if (!this.dbp) {
      this.dbp = new Promise((resolve, reject) => {
        if (!('indexedDB' in window)) {
          reject(new Error('IndexedDB 미지원'));
          return;
        }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return this.dbp;
  }

  async save(slot: string, data: SaveData): Promise<void> {
    const db = await this.db();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(data, slot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async load(slot: string): Promise<SaveData | null> {
    try {
      const db = await this.db();
      return await new Promise<SaveData | null>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get(slot);
        req.onsuccess = () => resolve((req.result as SaveData | undefined) ?? null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  /** 가장 최근 세이브 (auto/slot1 중) */
  async latest(): Promise<{ slot: string; data: SaveData } | null> {
    const [a, b] = await Promise.all([this.load('auto'), this.load('slot1')]);
    if (!a && !b) return null;
    if (a && (!b || a.savedAt >= b.savedAt)) return { slot: 'auto', data: a };
    return { slot: 'slot1', data: b! };
  }
}
