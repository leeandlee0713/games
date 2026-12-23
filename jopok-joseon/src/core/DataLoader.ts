import { scaleHanyangData } from '../world/HanyangScale';
import type { AssetManifest, FactionsData, GameData, HanyangMapData, ItemsEconomy, NpcSchedules, WantedConfig, WeaponDef } from './types';

/**
 * 글꼴 목록(index.html 의 #web-fonts)을 기다립니다 — 현판·지도 글씨를 그리기 전에 필요합니다.
 * 글꼴 서버가 느리거나 막혀 있으면 기다리지 않고 기본 글꼴로 시작합니다.
 */
export function webFonts(limitMs = 2500): Promise<void> {
  const link = document.getElementById('web-fonts') as HTMLLinkElement | null;
  if (!link || link.sheet) return Promise.resolve();
  return new Promise((ok) => {
    const done = (): void => ok();
    link.addEventListener('load', done, { once: true });
    link.addEventListener('error', done, { once: true });
    setTimeout(done, limitMs);
  });
}

/** public/data/*.json 을 불러옵니다. 상대 경로라 GitHub Pages 하위 경로에서도 동작합니다. */
export async function loadGameData(onProgress?: (p: number, label: string) => void): Promise<GameData> {
  const base = import.meta.env.BASE_URL || './';
  const files = [
    ['weapons', 'data/weapons.json', '병장기 목록'],
    ['wanted', 'data/wanted_system.json', '치안 대응 규칙'],
    ['npc', 'data/npc_schedules.json', '12시진 백성 일과'],
    ['economy', 'data/items_economy.json', '상평통보 시세'],
    ['manifest', 'data/asset_manifest.json', '에셋 명세'],
    ['map', 'data/regions/hanyang_jongno.json', '한양 도성 지도'],
    ['factions', 'data/factions.json', '팔도 세력 판도'],
  ] as const;
  const out: Record<string, unknown> = {};
  let done = 0;
  await Promise.all(
    files.map(async ([key, path, label]) => {
      let res: Response | null = null;
      let lastErr = '';
      // 정적 호스팅의 일시적 5xx·네트워크 오류는 잠시 뒤 다시 시도
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          res = await fetch(base + path, { cache: attempt === 0 ? 'no-cache' : 'reload' });
          if (res.ok) break;
          lastErr = String(res.status);
          if (res.status < 500 && res.status !== 429) break;
        } catch (err) {
          lastErr = (err as Error).message;
          res = null;
        }
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
      if (!res || !res.ok) throw new Error(`${path} 를 불러오지 못했습니다 (${lastErr})`);
      out[key] = await res.json();
      done++;
      onProgress?.(done / files.length, label);
    }),
  );
  const weaponsJson = out.weapons as { weapons: WeaponDef[] };
  const weapons: Record<string, WeaponDef> = {};
  for (const w of weaponsJson.weapons) weapons[w.id] = w;
  const data: GameData = {
    weapons,
    weaponList: weaponsJson.weapons,
    wanted: out.wanted as WantedConfig,
    npc: out.npc as NpcSchedules,
    economy: out.economy as ItemsEconomy,
    manifest: out.manifest as AssetManifest,
    map: out.map as HanyangMapData,
    factions: out.factions as FactionsData,
  };
  scaleHanyangData(data);
  return data;
}
