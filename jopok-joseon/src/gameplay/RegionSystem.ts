import * as THREE from 'three';
import { localToWorld } from '../core/MathUtil';
import type { GameContext } from '../core/GameContext';
import type { HudBlip, HudRegion, NationalMapData, ShopDef, ShopItem } from '../ui/HudTypes';
import type { InteractOffer } from './PlayerController';
import type { NPC } from '../ai/NPC';
import type { Vehicle } from './VehicleSystem';
import { CitizenAI } from '../ai/CitizenAI';
import { KoreaGeo, type HubDef } from '../world/korea/KoreaGeo';
import { WorldChunkManager } from '../world/korea/WorldChunkManager';
import { Placer } from '../world/korea/Placer';
import { hubSteps, type HubAct, type HubRuntime, type HubZone } from '../world/korea/TownBuilder';
import { advance, finish } from '../core/Steps';
import { formatMoney } from '../core/MathUtil';
import { rng } from '../core/Random';
import { HY_HALF } from '../world/HanyangScale';

/** 지역 이름표 (도 id → 이름) */
interface ProvinceRules {
  id: string;
  name: string;
  hanja: string;
  lawEnforcement: Record<string, string>;
}
interface RegionalRulesData {
  provinces: ProvinceRules[];
  heroZones: { id: string; name: string; hanja: string; rules: { id: string; description: string }[] }[];
}

interface LoadedHub extends HubRuntime {
  npcList: NPC[];
  vehList: Vehicle[];
  /** ctx.world.stalls 안에 올린 이 고을 좌판 번호 */
  stallIdx: number[];
}

interface Journey {
  title: string;
  text: string;
  t: number;
  dur: number;
  done: boolean;
  onArrive: () => void;
}

export interface RegionSave {
  eoeum: number;
  visited: string[];
  sahaengUntil: number;
}

const JEJU_Z = 27400;
const ZONE_RULE: Record<string, string> = {
  gaeseong_pyeongyang: '송상 어음 — 객주에 맡긴 돈은 죽거나 잡혀도 남는다 · 수안 금광 잠채 2성',
  uiju_chaengmun: '책문 후시 — 사행 수행원만 출입 · 압록강을 몰래 건너면 범월 5성',
  jeonju_honam: '가을 호남 세곡이 군산 조창에 모인다 — 조운선 탈취는 5성',
  daegu: '대구 약령시 — 봄(2~3월)·가을(10~11월)에만 열리고 값이 출렁인다',
  dongnae_busan: '왜관 — 허가 없이 들어가면 잠상죄 3성 · 밤에는 몰래 거래가 선다',
  gangneung_hamheung: '관북 겨울 눈보라 — 몸이 얼어붙는다 · 산삼 밀채 2성 · 회령 개시 10~12월',
  jeju: '출륙금지령 — 도항 공문 없이 뭍으로 나가면 국사범(5성)',
};
const PROVINCE_HANJA: Record<string, string> = { qing: '청국' };

/** 지역 상점 */
interface RShop {
  title: string;
  hanja: string;
  greet: string;
  buy: [string, number][];
  sell: [string, number][];
  open?: (ctx: GameContext) => string | null;
  vol?: boolean;
  crime?: string;
}
const yangnyeong = (ctx: GameContext): boolean => [2, 3, 10, 11].includes(ctx.time.month);
const SHOPS: Record<string, RShop> = {
  kaesong_insam: { title: '개성 홍삼 도가', hanja: '홍삼', greet: '개성 홍삼이오. 책문이나 왜관에 가져가면 곱절은 받을 게요.', buy: [['hongsam', 380], ['cheongsimhwan', 90]], sell: [['wild_ginseng', 950]] },
  uiju_mansang: { title: '의주 만상 객주', hanja: '만상', greet: '책문 물건이면 무엇이든 받소. 홍삼은 값을 잘 쳐 주지.', buy: [['qing_silk', 330]], sell: [['hongsam', 560], ['wild_ginseng', 1300], ['gold_ore', 360]] },
  chaengmun_qing: { title: '책문 청 상인', hanja: '책문', greet: '조선 인삼! 좋소, 좋소. 은으로 셈하겠소.', buy: [['qing_silk', 240], ['silver_ingot', 820]], sell: [['hongsam', 760], ['wild_ginseng', 1650], ['gold_ore', 430], ['copper', 330]] },
  jeonju_market: { title: '전주장', hanja: '전주장', greet: '삼남 물건은 다 여기 모이지요.', buy: [['cheongsimhwan', 85], ['herbs', 130]], sell: [['qing_silk', 430], ['stolen_silk', 200], ['copper', 300], ['hongsam', 470]] },
  daegu_herb: {
    title: '대구 약령시 도가', hanja: '약령시', greet: '약령시가 섰소! 오늘 값은 오늘뿐이오.', buy: [['herbs', 120], ['cheongsimhwan', 80]], sell: [['herbs', 170], ['wild_ginseng', 1200], ['hongsam', 520]], vol: true,
    open: (ctx) => (yangnyeong(ctx) ? null : '약령시는 봄(2~3월)·가을(10~11월)에만 선다'),
  },
  eup_market: { title: '읍내 장시', hanja: '장시', greet: '닷새마다 서는 장이오. 쓸 만한 건 다 있소.', buy: [['herbs', 135], ['cheongsimhwan', 95]], sell: [['herbs', 110], ['stolen_silk', 160], ['copper', 260], ['hongsam', 430], ['wild_ginseng', 900]], vol: true },
  gangneung_herb: { title: '강릉 약재 객주', hanja: '약재', greet: '심마니가 가져온 삼이면 값을 잘 쳐 드리지.', buy: [['herbs', 140]], sell: [['wild_ginseng', 1100], ['herbs', 150]] },
  hoeryong_gaesi: {
    title: '회령 개시', hanja: '개시', greet: '개시 날이오. 청 상인과 거래하시오.', buy: [['qing_silk', 260], ['silver_ingot', 880]], sell: [['hongsam', 700], ['copper', 420], ['wild_ginseng', 1400]],
    open: (ctx) => (ctx.time.month >= 10 ? null : '회령 개시는 10~12월에만 선다'),
  },
  waegwan: {
    title: '왜관 뒷거래', hanja: '왜관', greet: '쉿… 은이나 인삼이 있소? 칼과 구리를 내주지.', buy: [['waegeom', 700], ['copper', 240]], sell: [['hongsam', 720], ['silver_ingot', 1150], ['gold_ore', 450], ['wild_ginseng', 1500]], crime: 'wae_smuggling',
    open: (ctx) => (ctx.time.hour >= 21 || ctx.time.hour < 4 ? null : '낮에는 보는 눈이 많소. 밤(해시 이후)에 다시 오시오'),
  },
};


/** 한 프레임에 땅 조각과 고을을 짓는 데 쓰는 시간 (ms) */
const HUB_MS = 3.5;

/**
 * M4 팔도: 지형 흘려 읽기, 거점 세우기, 지역·법령 판정, 역참 파발 이동, 나루, 어음, 지방 관헌, 지역 규칙.
 */
export class RegionSystem {
  readonly geo: KoreaGeo;
  readonly chunks: WorldChunkManager;
  inHanyang = true;
  wanderPoints: { x: number; z: number }[] = [];
  eoeum = 0;
  visited = new Set<string>();
  private rules: RegionalRulesData | null = null;
  private hubs = new Map<string, LoadedHub>();
  /** 다가오는 중이라 조금씩 짓고 있는 고을 */
  private hubJob: { hub: HubDef; placer: Placer; steps: Generator<void>; hurry: boolean } | null = null;
  private hubT = 0;
  private trackT = 0;
  private region: HudRegion;
  private journey: Journey | null = null;
  private wasQing = false;
  private onJeju = false;
  private legitLeaveUntil = 0;
  private zoneFlags = new Set<string>();
  private zoneT = 0;
  private coldT = 0;
  private stationHorses = new Map<string, Vehicle>();
  private actCd = new Map<string, number>();
  private sahaengUntil = -1;
  private chaengmunFerry: { a: { x: number; z: number }; b: { x: number; z: number } } | null = null;
  private spawnInfoT = 0;
  private spawnPts: { x: number; z: number; tag: string }[] = [];
  /** 0 = 한양 안, 1 = 바깥 (안개·시야 전환) */
  outsideK = 0;

  constructor(private ctx: GameContext, korea: { data: KoreaGeo['data']; dem: Int16Array; hubs: Omit<HubDef, 'x' | 'z' | 'y'>[] }) {
    this.geo = new KoreaGeo(korea.data, korea.dem, korea.hubs);
    this.geo.hanyangHeight = (x, z) => ctx.terrain.gridHeight(x, z);
    // 거점 바닥을 다시 (한양 높이 함수가 생긴 뒤)
    this.chunks = new WorldChunkManager(this.geo, ctx.physics, ctx.assets, ctx.nav, ctx.world);
    this.chunks.hfTransposed = ctx.terrain.hfTransposed;
    ctx.scene.add(this.chunks.group);
    const geo = this.geo;
    ctx.terrain.outer = {
      heightAt: (x, z) => geo.heightAt(x, z),
      waterAt: (x, z) => geo.waterAt(x, z),
      onIce: (x, z) => geo.onIce(x, z),
      floorAt: (x, z) => geo.floorAt(x, z),
      roadSurfaceAt: (x, z) => geo.roadSurfaceAt(x, z),
      grassAt: (x, z) => this.chunks.grassAt(x, z),
    };
    this.region = { inHanyang: true, provinceId: 'gyeonggi', province: '경기도', provinceHanja: '경기도', place: '한양 도성', placeHanja: '한양', hubId: null, lawOrg: '좌·우포도청' };
  }

  static async loadRules(base: string): Promise<RegionalRulesData | null> {
    try {
      const r = await fetch(base + 'data/regions/regional_rules.json');
      return r.ok ? ((await r.json()) as RegionalRulesData) : null;
    } catch {
      return null;
    }
  }

  setRules(rules: RegionalRulesData | null): void {
    this.rules = rules;
  }

  init(): void {
    const ctx = this.ctx;
    ctx.player.providers.push((p) => this.offer(p));
    // 의주 → 책문 나루 (압록강 건너)
    const uiju = this.geo.hubs.find((h) => h.id === 'uiju'), cm = this.geo.hubs.find((h) => h.id === 'chaengmun');
    if (uiju && cm) {
      let first: { x: number; z: number } | null = null, last: { x: number; z: number } | null = null;
      const L = Math.hypot(cm.x - uiju.x, cm.z - uiju.z);
      for (let d = 0; d <= L; d += 4) {
        const x = uiju.x + ((cm.x - uiju.x) * d) / L, z = uiju.z + ((cm.z - uiju.z) * d) / L;
        if (this.geo.nearestRiver(x, z, 0) && this.geo.data.rivers[this.geo.nearestRiver(x, z, 0)!.river].id === 'amnok') {
          if (!first) first = { x, z };
          last = { x, z };
        }
      }
      if (first && last) {
        const ux = (cm.x - uiju.x) / L, uz = (cm.z - uiju.z) / L;
        this.chaengmunFerry = { a: { x: first.x - ux * 10, z: first.z - uz * 10 }, b: { x: last.x + ux * 10, z: last.z + uz * 10 } };
      }
    }
    ctx.bus.on('player:died', () => (this.journey = null));
    // 죽거나 잡혀 한양으로 돌아오면 국경·출륙 판정 초기화
    ctx.bus.on('player:respawn', () => {
      const p = ctx.player.actor.pos;
      this.onJeju = p.z > JEJU_Z;
      this.wasQing = false;
      this.legitLeaveUntil = ctx.now + 5;
    });
  }

  nationalMap(): NationalMapData {
    const d = this.geo.data;
    return {
      bounds: d.bounds,
      hanyangRect: d.hanyangRect,
      coast: d.coast,
      relief: d.relief as unknown as NationalMapData['relief'],
      rivers: d.rivers.map((r) => ({ name: r.name, hanja: r.hanja, pts: r.pts, width: r.width })),
      ranges: d.ranges,
      peaks: d.peaks,
      roads: d.roads.map((r) => ({ id: r.id, name: r.name, hanja: r.hanja, pts: r.pts })),
      provinces: d.provinces,
      provinceBorders: d.provinceBorders,
      border: d.border,
      hubs: this.geo.hubs.filter((h) => !h.camp && !h.auto).map((h) => ({ id: h.id, name: h.name, hanja: h.hanja, x: h.x, z: h.z, r: h.r, provinceId: h.provinceId, desc: h.desc })),
      towns: d.towns,
      stations: d.stations.map((s) => ({ id: s.id, name: s.name, x: s.x, z: s.z, road: s.road })),
      lakes: this.geo.lakes.map((l) => {
        const pts: number[] = [];
        for (let a = 0; a < 36; a++) {
          const ang = (a / 36) * Math.PI * 2;
          const rr = l.r * (1 + 0.18 * Math.sin(3 * ang + l.ph[0]) + 0.1 * Math.sin(5 * ang + l.ph[1]) + 0.06 * Math.sin(8 * ang + l.ph[2]));
          pts.push(l.x + Math.sin(ang) * rr * l.sx, l.z + Math.cos(ang) * rr * l.sz);
        }
        return { name: l.name, pts };
      }),
      ferries: d.ferries.map((f) => ({ id: f.id, name: f.name, x: f.cx, z: f.cz })),
    };
  }

  // ───────────────────────── 갱신 ─────────────────────────

  update(dt: number): void {
    const ctx = this.ctx;
    const p = ctx.player.actor.pos;
    this.inHanyang = this.geo.inHanyang(p.x, p.z);
    const e = Math.max(Math.abs(p.x), Math.abs(p.z));
    this.outsideK += ((e > HY_HALF + 20 ? 1 : 0) - this.outsideK) * Math.min(1, dt * 0.8);
    if (ctx.terrain.frozen !== this.geo.ice) this.chunks.setFrozen(ctx.terrain.frozen);
    this.chunks.update(p.x, p.z);
    // 땅 조각을 짓고 남은 시간만큼 고을을 이어 지음
    if (this.hubJob && advance(this.hubJob.steps, HUB_MS - this.chunks.stats.ms)) this.hubJob = null;
    this.updateJourney(dt);
    this.hubT -= dt;
    if (this.hubT <= 0) {
      this.hubT = 0.5;
      this.updateHubs();
      this.updateStationHorses();
    }
    this.spawnInfoT -= dt;
    if (this.spawnInfoT <= 0) {
      this.spawnInfoT = 1;
      this.refreshSpawnPoints();
    }
    this.trackT -= dt;
    if (this.trackT <= 0) {
      this.trackT = 0.4;
      this.track();
    }
    this.updateCold(dt);
  }

  private refreshSpawnPoints(): void {
    const pts: { x: number; z: number; tag: string }[] = [];
    for (const s of this.chunks.spawnInfos()) for (const q of s.points) pts.push(q);
    for (const h of this.hubs.values()) for (const w of h.wander) pts.push({ x: w.x, z: w.z, tag: 'hub' });
    this.spawnPts = pts;
    this.wanderPoints = pts.map((q) => ({ x: q.x, z: q.z }));
  }

  // ───────────────────────── 지역 판정 ─────────────────────────

  private provinceInfo(id: string): { name: string; hanja: string } {
    if (id === 'qing') return { name: '청나라 땅', hanja: PROVINCE_HANJA.qing };
    const p = this.geo.data.provinces.find((q) => q.id === id);
    return { name: p?.name ?? id, hanja: p?.hanja ?? '' };
  }

  lawOrgFor(lv: number): string {
    if (this.inHanyang) return this.ctx.data.wanted.levels[Math.max(0, lv - 1)]?.organizations.hanyang ?? '';
    const pr = this.rules?.provinces.find((q) => q.id === this.region.provinceId);
    const k = `wanted${Math.max(1, lv)}`;
    if (pr?.lawEnforcement[k]) return pr.lawEnforcement[k];
    const reg = (this.ctx.data.wanted as unknown as { regional?: { orgLabel: string[] } }).regional;
    return reg?.orgLabel[Math.max(0, lv - 1)] ?? '고을 관아';
  }

  private track(): void {
    const ctx = this.ctx;
    const p = ctx.player.actor.pos;
    const geo = this.geo;
    const r = this.region;
    r.inHanyang = this.inHanyang;
    if (this.inHanyang) {
      r.provinceId = 'gyeonggi';
      const pi = this.provinceInfo('gyeonggi');
      r.province = pi.name;
      r.provinceHanja = pi.hanja;
      r.place = '한양 도성';
      r.placeHanja = '한양';
      r.hubId = null;
      r.rule = undefined;
    } else {
      const pid = geo.provinceAt(p.x, p.z);
      const pi = this.provinceInfo(pid);
      r.provinceId = pid;
      r.province = pi.name;
      r.provinceHanja = pi.hanja;
      const hub = geo.hubAt(p.x, p.z, 1.15);
      r.hubId = hub && !hub.camp ? hub.id : null;
      r.placeHanja = undefined;
      if (hub) {
        r.place = hub.name;
        r.placeHanja = hub.hanja;
        if (!hub.camp && !this.visited.has(hub.id)) {
          this.visited.add(hub.id);
          ctx.stats.visited = this.visited.size;
        }
      } else {
        let place = '';
        for (const s of this.chunks.spawnInfos()) for (const v of s.villages) if (Math.hypot(v.x - p.x, v.z - p.z) < v.r + 40) place = v.name;
        if (!place) {
          const lk = geo.lakeHit(p.x, p.z);
          if (lk) place = lk.l.name;
        }
        if (!place) for (const pk of geo.data.peaks) if (Math.hypot(pk.x - p.x, pk.z - p.z) < 450) place = pk.name;
        if (!place) {
          const road = geo.nearestRoad(p.x, p.z, 25);
          const town = geo.nearestTown(p.x, p.z, 1600);
          if (town && Math.hypot(town.x - p.x, town.z - p.z) < 400) place = `${town.name} 고을`;
          else if (road) place = `${geo.data.roads[road.road].name}${town ? ` · ${town.name} 길` : ''}`;
          else if (town) place = `${town.name} 인근`;
          else {
            let best = '', bd = 3500;
            for (const pk of geo.data.peaks) {
              const d = Math.hypot(pk.x - p.x, pk.z - p.z);
              if (d < bd) {
                bd = d;
                best = pk.name;
              }
            }
            place = best ? `${best} 기슭` : pid === 'qing' ? '국경 너머' : `${pi.name} 산골`;
          }
        }
        r.place = place;
      }
      const zone = hub?.zone ?? null;
      r.rule = zone ? ZONE_RULE[zone] : pid === 'qing' ? '범월 — 국경을 몰래 넘으면 5성 국사범' : p.z > JEJU_Z ? ZONE_RULE.jeju : undefined;
    }
    r.lawOrg = this.lawOrgFor(Math.max(1, ctx.wanted.level));
    this.checkLaws();
  }

  hudRegion(): HudRegion {
    return this.region;
  }

  // ───────────────────────── 지역 법령 ─────────────────────────

  private checkLaws(): void {
    const ctx = this.ctx;
    const p = ctx.player.actor.pos;
    if (ctx.prison.jailed || ctx.player.actor.dead || this.journey) return;
    const pid = this.region.provinceId;
    // 범월
    const inQing = !this.inHanyang && pid === 'qing';
    const cm = this.geo.hubs.find((h) => h.id === 'chaengmun');
    const inChaengmun = !!cm && Math.hypot(cm.x - p.x, cm.z - p.z) < cm.r * 1.5;
    if (inQing && !inChaengmun && !this.wasQing) {
      ctx.wanted.forceCrime('beomwol', p);
      ctx.hud.notify('범월 — 국경을 넘었다! 진영 군사들이 쫓는다', 'danger', 4);
    }
    this.wasQing = inQing && !inChaengmun;
    // 출륙금지령
    const onJeju = p.z > JEJU_Z;
    if (this.onJeju && !onJeju && ctx.now > this.legitLeaveUntil) {
      ctx.wanted.forceCrime('chullyuk', p);
      ctx.hud.notify('출륙금지령 위반 — 공문 없이 섬을 떠났다!', 'danger', 4);
    }
    this.onJeju = onJeju;
    // 구역 규칙
    this.zoneT -= 0.4;
    for (const h of this.hubs.values()) {
      for (const z of h.zones) {
        const inside = p.x >= z.rect[0] && p.x <= z.rect[2] && p.z >= z.rect[1] && p.z <= z.rect[3];
        if (!inside) {
          this.zoneFlags.delete(z.id);
          continue;
        }
        this.zoneRule(z);
      }
    }
  }

  private zoneRule(z: HubZone): void {
    const ctx = this.ctx;
    const p = ctx.player.actor.pos;
    const first = !this.zoneFlags.has(z.id);
    this.zoneFlags.add(z.id);
    switch (z.rule) {
      case 'chaengmun_trade':
        if (first) {
          if (this.hasPass()) ctx.hud.hint('사행 수행원 패를 보이자 책문 군졸이 길을 연다', 2.5);
          else {
            ctx.wanted.forceCrime('chaengmun_smuggling', p);
            ctx.hud.notify('사행 패 없이 책문에 들었다 — 밀무역으로 쫓긴다', 'danger', 3.5);
          }
        }
        break;
      case 'waegwan_trespass':
        if (first) ctx.hud.hint('왜관 담 안 — 눈에 띄면 잠상죄', 2.2);
        if (this.zoneT <= 0 && ctx.wanted.level < 3) {
          this.zoneT = 3;
          ctx.wanted.reportCrime('waegwan_trespass', p.clone());
        }
        break;
      case 'illegal_mining':
      case 'ginseng_poaching':
        if (first) ctx.hud.hint(z.rule === 'illegal_mining' ? '금광 — 허가 없이 캐면 잠채' : '삼채단의 산 — 산삼을 캐면 밀채', 2.2);
        break;
    }
  }

  private hasPass(): boolean {
    return this.ctx.economy.count('sahaeng_pass') > 0 && this.ctx.time.day <= this.sahaengUntil;
  }

  private updateCold(dt: number): void {
    const ctx = this.ctx;
    if (this.inHanyang || ctx.time.season !== 'winter' || ctx.player.actor.dead || this.journey) return;
    if (this.region.provinceId !== 'hamgyeong' && this.region.provinceId !== 'qing') return;
    const severe = ctx.time.weather === 'snow' || ctx.time.weather === 'storm' || ctx.time.night01 > 0.6;
    if (!severe) return;
    const p = ctx.player.actor.pos;
    const warm = ctx.world.interactables.some((i) => i.kind === 'jumak' && Math.hypot(i.x - p.x, i.z - p.z) < 18) || (this.region.hubId !== null);
    if (warm) return;
    const a = ctx.player.actor;
    if (a.hp > a.hpMax * 0.25) a.hp = Math.max(a.hpMax * 0.25, a.hp - dt * 0.7);
    ctx.player.stamina = Math.max(0, ctx.player.stamina - dt * 2);
    this.coldT -= dt;
    if (this.coldT <= 0) {
      this.coldT = 25;
      ctx.hud.notify('관북 눈보라 — 몸이 얼어붙는다. 주막이나 고을에서 몸을 녹여라', 'warn', 3);
    }
  }

  // ───────────────────────── 거점 ─────────────────────────

  private whenOk(w: string | undefined): boolean {
    const t = this.ctx.time;
    if (!w) return true;
    if (w === 'day') return t.hour >= 6 && t.hour < 20;
    if (w === 'night') return t.hour >= 20 || t.hour < 5;
    if (w === 'yangnyeongsi') return [2, 3, 10, 11].includes(t.month);
    if (w === 'gaesi') return t.month >= 10;
    return true;
  }

  private updateHubs(): void {
    const ctx = this.ctx;
    const p = ctx.player.actor.pos;
    for (const hub of this.geo.hubs) {
      const d = Math.hypot(hub.x - p.x, hub.z - p.z);
      const loaded = this.hubs.get(hub.id);
      const near = hub.auto ? 560 : 900;
      if (loaded) {
        if (d > near + 300) this.unloadHub(loaded);
      } else if (d < hub.r + 180) this.finishHub(hub);
      else if (d < near) this.hubJob ??= this.startHub(hub);
      else if (this.hubJob?.hub === hub && d > near + 100) this.dropHubJob();
    }
    for (const h of this.hubs.values()) this.populateHub(h, Math.hypot(h.hub.x - p.x, h.hub.z - p.z));
  }

  private startHub(hub: HubDef): NonNullable<RegionSystem['hubJob']> {
    const placer = new Placer(this.ctx.assets, this.ctx.physics, this.ctx.world, (x, z) => this.geo.heightAt(x, z));
    return { hub, placer, steps: this.raiseHub(hub, placer), hurry: false };
  }

  /** 코앞에 있는 고을은 (순간 이동 직후 등) 곧바로 끝까지 지음 */
  private finishHub(hub: HubDef): void {
    const mine = this.hubJob?.hub === hub;
    const job = mine ? this.hubJob! : this.startHub(hub);
    const other = mine ? null : this.hubJob;
    job.hurry = true;
    this.hubJob = job;
    finish(job.steps);
    this.hubJob = other;
  }

  private dropHubJob(): void {
    const job = this.hubJob;
    if (!job) return;
    this.hubJob = null;
    job.steps.return(undefined);
    job.placer.dispose(null, false);
  }

  private *raiseHub(hub: HubDef, p: Placer): Generator<void> {
    const ctx = this.ctx;
    const rt = yield* hubSteps(this.geo, hub, p);
    yield* p.commitSteps(this.chunks.group, `hub_${hub.id}`);
    // 처음 쓰는 재질은 멀리 있을 때 뒤에서 준비해 두고 나타남
    const g = p.group!;
    if (!this.hubJob?.hurry) ctx.renderer.reveal(g);
    yield;
    // 내비 막힘 (들판 층이 덮을 때만 의미)
    for (const m of p.nav) ctx.nav.markOBB(m.x, m.z, m.hw, m.hd, m.rot, 0, 1);
    const lh: LoadedHub = { ...rt, npcList: [], vehList: [], stallIdx: [] };
    // 장터 좌판: 상인이 서고 손님이 구경하도록 공용 좌판 목록에 올림 (번호는 그대로 두고 내릴 땐 비활성)
    const all = ctx.world.stalls;
    let free = 0;
    for (const st of rt.stalls) {
      const [mx, mz] = localToWorld(0, -1.15, st.x, st.z, st.yaw);
      const slot = { x: st.x, z: st.z, yaw: st.yaw, mx, mz, propId: -1, merchant: rng.chance(0.8) };
      // 내려 둔(비활성) 자리부터 다시 씀
      while (free < all.length && all[free].x < 1e7) free++;
      if (free < all.length) {
        all[free] = slot;
        lh.stallIdx.push(free++);
      } else {
        lh.stallIdx.push(all.length);
        all.push(slot);
      }
    }
    this.hubs.set(hub.id, lh);
    for (const v of rt.vehicles) {
      yield;
      this.spawnHubVehicle(lh, v);
    }
  }

  private spawnHubVehicle(h: LoadedHub, s: HubRuntime['vehicles'][number]): void {
    const ctx = this.ctx;
    if (s.kind === 'ship' && ctx.time.season !== 'autumn') return;
    let v: Vehicle;
    if (s.kind === 'pony') v = ctx.vehicles.add('horse', s.x, s.z, s.yaw, '조랑말', 'veh_jeju_pony');
    else if (s.kind === 'teu') v = ctx.vehicles.add('boat', s.x, s.z, s.yaw, '떼배', 'veh_teu');
    else if (s.kind === 'ship') {
      v = ctx.vehicles.add('boat', s.x, s.z, s.yaw, '조운선', 'veh_joun_ship');
      v.convoy = true;
      v.onSeized = () => {
        ctx.wanted.forceCrime('joun_seizure', ctx.player.actor.pos);
        ctx.economy.give('stolen_rice', 4);
        ctx.hud.notify('조운선을 빼앗았다! 호남 세곡 네 섬 — 수군이 바다를 막는다', 'danger', 4.5);
      };
    } else v = ctx.vehicles.add(s.kind as 'horse' | 'boat' | 'oxcart', s.x, s.z, s.yaw);
    if (s.crime) v.crime = s.crime;
    h.vehList.push(v);
  }

  private unloadHub(h: LoadedHub): void {
    const ctx = this.ctx;
    const idx = new Set(h.stallIdx);
    for (const n of [...ctx.npcs.npcs]) if (n.mode === 'merchant' && idx.has(n.stallIndex)) ctx.npcs.despawn(n);
    for (const i of h.stallIdx) {
      const st = ctx.world.stalls[i];
      if (!st) continue;
      st.merchant = false;
      st.x = st.mx = 1e7;
      st.z = st.mz = 1e7;
    }
    for (const n of h.npcList) if (!n.removed && n.mode !== 'chase') ctx.npcs.despawn(n);
    h.npcList = [];
    for (const v of h.vehList) if (ctx.vehicles.active !== v && !v.owned) ctx.vehicles.remove(v);
    h.vehList = [];
    for (const m of h.placer.nav) ctx.nav.markOBB(m.x, m.z, m.hw, m.hd, m.rot, 0, -1);
    h.placer.dispose(null, false);
    this.hubs.delete(h.hub.id);
  }

  private populateHub(h: LoadedHub, d: number): void {
    const ctx = this.ctx;
    h.npcList = h.npcList.filter((n) => !n.removed);
    const want = d < h.hub.r + 160;
    if (!want) {
      for (const n of h.npcList) if (n.mode !== 'chase' && !n.dead) ctx.npcs.despawn(n);
      h.npcList = h.npcList.filter((n) => !n.removed);
      return;
    }
    for (const spec of h.npcs) {
      const key = `${spec.type}@${spec.rect.join(',')}`;
      const have = h.npcList.filter((n) => n.userData?.hubSpec === key);
      if (!this.whenOk(spec.when)) {
        for (const n of have) if (n.mode !== 'chase') ctx.npcs.despawn(n);
        continue;
      }
      for (let k = have.length; k < spec.n; k++) {
        const x = spec.rect[0] + rng.next() * (spec.rect[2] - spec.rect[0]);
        const z = spec.rect[1] + rng.next() * (spec.rect[3] - spec.rect[1]);
        const mode = spec.mode === 'guard' || spec.mode === 'idle' ? 'guard' : spec.mode === 'patrol' ? 'patrol' : 'ambient';
        const n = ctx.npcs.spawn(spec.type, x, z, mode);
        if (!n) break;
        n.persistent = true;
        n.userData = { ...(n.userData ?? {}), hubSpec: key };
        if (mode === 'guard') {
          n.guardYaw = Math.atan2(h.hub.x - x, h.hub.z - z) + Math.PI;
          n.yaw = n.guardYaw;
        } else if (mode === 'patrol') {
          n.route = [[spec.rect[0], spec.rect[1]], [spec.rect[2], spec.rect[1]], [spec.rect[2], spec.rect[3]], [spec.rect[0], spec.rect[3]]];
        } else if (n.brain instanceof CitizenAI) n.brain.pickWander();
        h.npcList.push(n);
      }
    }
  }

  private updateStationHorses(): void {
    const ctx = this.ctx;
    const p = ctx.player.actor.pos;
    for (const s of this.geo.data.stations) {
      const d = Math.hypot(s.x - p.x, s.z - p.z);
      const v = this.stationHorses.get(s.id);
      if (!v && d < 220 && !this.geo.inHanyang(s.x, s.z, 50)) {
        const rp = this.geo.roadPoint(this.geo.data.roads.findIndex((r) => r.id === s.roadId), s.pathIndex);
        const nx = -rp.dz, nz = rp.dx;
        const hx = s.x + nx * 9 + rp.dx * 6, hz = s.z + nz * 9 + rp.dz * 6;
        const h = ctx.vehicles.add('horse', hx, hz, Math.atan2(rp.dx, rp.dz), '역마');
        h.crime = 'horse_theft';
        this.stationHorses.set(s.id, h);
      } else if (v && d > 600 && ctx.vehicles.active !== v) {
        if (!v.owned) ctx.vehicles.remove(v);
        this.stationHorses.delete(s.id);
      }
    }
  }

  // ───────────────────────── 사람·관헌 ─────────────────────────

  /** 불러온 고을들의 길 (사람들이 따라 걷는 줄) */
  get townStreets(): { points: [number, number][]; width: number }[] {
    const out: { points: [number, number][]; width: number }[] = [];
    for (const h of this.hubs.values()) out.push(...h.streets);
    return out;
  }

  /** 플레이어가 있는 고을 (길이 있는 큰 고을만) */
  private townAt(x: number, z: number): LoadedHub | null {
    for (const h of this.hubs.values()) {
      if (!h.streets.length) continue;
      if (Math.hypot(h.hub.x - x, h.hub.z - z) < h.hub.r + 70) return h;
    }
    return null;
  }

  ambientTarget(): number {
    const ctx = this.ctx;
    const pts = this.spawnPts.length;
    if (!pts) return 0;
    const night = ctx.time.curfew || ctx.time.night01 > 0.6;
    const town = this.townAt(ctx.player.actor.pos.x, ctx.player.actor.pos.z);
    if (town) {
      // 고을 안: 큰 고을일수록 붐빔
      const base = Math.min(150, 40 + town.hub.r * 0.42);
      return Math.round(base * (night ? 0.2 : 1) * ctx.seasons.popMul);
    }
    const base = Math.min(24, 6 + Math.floor(pts / 5));
    return Math.round(base * (night ? 0.35 : 1) * ctx.seasons.popMul);
  }

  ambientSpawn(onScreen: (x: number, z: number) => boolean): { type: string; x: number; z: number } | null {
    const ctx = this.ctx;
    const p = ctx.player.actor.pos;
    const pts = this.spawnPts;
    if (!pts.length) return null;
    // 고을 안이면 대부분 길 위에서 (60m 밖이면 화면 안이어도)
    const town = this.townAt(p.x, p.z);
    if (town && rng.chance(0.75)) {
      for (let i = 0; i < 8; i++) {
        const st = town.streets[rng.int(0, town.streets.length - 1)];
        const k = rng.int(0, st.points.length - 2);
        const [ax, az] = st.points[k], [bx, bz] = st.points[k + 1];
        const t = rng.next();
        const L = Math.hypot(bx - ax, bz - az) || 1;
        const lat = rng.range(-1, 1) * Math.max(0.5, st.width / 2 - 1.8);
        const x = ax + (bx - ax) * t + (-(bz - az) / L) * lat, z = az + (bz - az) * t + ((bx - ax) / L) * lat;
        const d = Math.hypot(x - p.x, z - p.z);
        if (d < 22 || d > 150) continue;
        if (d < 60 && onScreen(x, z)) continue;
        if (!ctx.nav.walkable(x, z)) continue;
        return { type: this.ambientType('hub', x, z), x, z };
      }
    }
    for (let i = 0; i < 14; i++) {
      const c = pts[rng.int(0, pts.length - 1)];
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d < 30 || d > 170) continue;
      if (d < 90 && onScreen(c.x, c.z)) continue;
      if (!ctx.nav.walkable(c.x, c.z)) continue;
      return { type: this.ambientType(c.tag, c.x, c.z), x: c.x, z: c.z };
    }
    return null;
  }

  private ambientType(tag: string, x: number, z: number): string {
    const jeju = z > JEJU_Z;
    const pid = this.region.provinceId;
    const h = this.geo.heightAt(x, z);
    const w: Record<string, number> = {};
    const add = (k: string, n: number): void => {
      w[k] = (w[k] ?? 0) + n;
    };
    if (jeju) {
      add('jeju_m', 4);
      add('jeju_f', 4);
      if (tag === 'coast' || h < 4) add('haenyeo', 4);
      if (tag === 'road') add('bobusang', 1);
    } else if (tag === 'road' || tag === 'station' || tag === 'ferry') {
      add('bobusang', 4);
      add('sangmin_m', 4);
      add('yangban', 1);
      add('farmer_m', 2);
    } else if (tag === 'jumak') {
      add('sangmin_m', 3);
      add('bobusang', 3);
      add('sangmin_f', 1);
    } else if (tag === 'coast') {
      add('fisher', 5);
      add('farmer_m', 1);
    } else if (tag === 'hub') {
      add('sangmin_m', 4);
      add('sangmin_f', 3);
      add('yangban', 1);
      add('bobusang', 2);
    } else {
      add('farmer_m', 5);
      add('farmer_f', 4);
      add('sangmin_m', 1);
      if (h > 35) add('hwajeonmin', 4);
      if (h > 30 && (pid === 'gangwon' || pid === 'hamgyeong')) add('simmani', 3);
    }
    return rng.weighted(w) ?? 'sangmin_m';
  }

  /** 지방 관헌 병종 치환 */
  remapLaw(type: string): string {
    if (this.inHanyang) return type;
    const reg = (this.ctx.data.wanted as unknown as { regional?: { remap: Record<string, string>; coastal: string } }).regional;
    let t = reg?.remap[type] ?? type;
    const p = this.ctx.player.actor.pos;
    if (t === 'sokogun' && reg && this.geo.demAt(p.x, p.z) < 8 && rng.chance(0.5)) t = reg.coastal;
    if (!this.ctx.data.npc.types[t]) return type;
    return t;
  }

  lawSpot(near: THREE.Vector3, onScreen: (x: number, z: number) => boolean, wide: boolean): { x: number; z: number } | null {
    const ctx = this.ctx;
    const p = ctx.player.actor.pos;
    const pts = this.spawnPts;
    for (let i = 0; i < 40; i++) {
      let c: { x: number; z: number };
      if (pts.length && rng.chance(0.6)) c = pts[rng.int(0, pts.length - 1)];
      else {
        const a = rng.next() * Math.PI * 2, r = 55 + rng.next() * 60;
        c = { x: p.x + Math.sin(a) * r, z: p.z + Math.cos(a) * r };
      }
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d < 45 || d > 130 || Math.hypot(c.x - near.x, c.z - near.z) > 150) continue;
      if (!ctx.nav.walkable(c.x, c.z, wide)) continue;
      if (onScreen(c.x, c.z)) continue;
      return c;
    }
    return null;
  }

  // ───────────────────────── 상호작용 ─────────────────────────

  private offer(pos: THREE.Vector3): InteractOffer | null {
    return this.stationOffer(pos) ?? this.ferryOffer(pos) ?? this.actOffer(pos);
  }

  private stationOffer(pos: THREE.Vector3): InteractOffer | null {
    const ctx = this.ctx;
    for (const s of this.geo.data.stations) {
      const d = Math.hypot(s.x - pos.x, s.z - pos.z);
      if (d > 12 || this.geo.inHanyang(s.x, s.z, 50)) continue;
      const wanted = ctx.wanted.level > 0;
      return {
        dist: Math.max(0, d - 8),
        prompt: { key: 'E', text: `${s.name} 역리에게 파발마 부탁하기`, detail: wanted ? '수배 중에는 역참이 말을 내주지 않는다' : `${s.road} · 마패나 양반 행색이면 삯이 반`, disabled: wanted },
        run: () => void this.openStation(s),
      };
    }
    return null;
  }

  private fareMul(): number {
    const ctx = this.ctx;
    return ctx.economy.count('mapae') > 0 || ctx.disguise.worn === 'yangban' ? 0.5 : 1;
  }

  private async openStation(from: KoreaGeo['data']['stations'][number]): Promise<void> {
    const ctx = this.ctx;
    if (ctx.wanted.level > 0) {
      ctx.audio.uiDeny();
      return;
    }
    const p = ctx.player;
    const list = this.geo.data.stations.filter((s) => s.id !== from.id).map((s) => ({ s, d: Math.hypot(s.x - from.x, s.z - from.z) }));
    list.sort((a, b) => a.d - b.d);
    const pick = list.slice(0, 10);
    // 거점 가까운 역참도
    for (const h of this.geo.hubs) {
      if (h.camp || h.auto) continue;
      let best: (typeof list)[number] | null = null;
      for (const e of list) if (!best || Math.hypot(e.s.x - h.x, e.s.z - h.z) < Math.hypot(best.s.x - h.x, best.s.z - h.z)) best = e;
      if (best && !pick.includes(best)) pick.push(best);
    }
    pick.sort((a, b) => a.d - b.d);
    const mul = this.fareMul();
    const fare = (d: number): number => Math.round((12 + d / 55) * mul);
    p.busy = true;
    ctx.input.exitLock();
    const choice = await ctx.hud.openModal({
      title: `${from.name} 역참`,
      hanja: '역',
      body: `역리: "어디로 가시려오? 파발마로 모셔다 드리리다."  (가진 돈 ${formatMoney(p.money)}${mul < 1 ? ' · 삯 반값' : ''})`,
      options: pick.map(({ s, d }) => {
        const near = this.geo.hubs.find((h) => !h.camp && !h.auto && Math.hypot(h.x - s.x, h.z - s.z) < 2500);
        const hours = Math.max(1, Math.round((d * 15) / 1000 / 45));
        return { id: s.id, label: `${s.name} (${s.road})${near ? ` — ${near.name} 가까이` : ''}`, detail: `${formatMoney(fare(d))} · 약 ${hours}시간`, disabled: p.money < fare(d) };
      }),
      cancelLabel: '그만두기',
    });
    p.busy = false;
    if (!choice) return;
    const e = pick.find((q) => q.s.id === choice);
    if (!e) return;
    const cost = fare(e.d);
    if (p.money < cost) return;
    p.addMoney(-cost);
    ctx.audio.coin();
    const hours = Math.max(1, Math.round((e.d * 15) / 1000 / 45));
    const ri = this.geo.data.roads.findIndex((r) => r.id === e.s.roadId);
    const rp = this.geo.roadPoint(ri, e.s.pathIndex);
    this.startJourney(`${from.name} → ${e.s.name}`, `파발마를 갈아타며 ${e.s.road}을 달린다… (${hours}시간)`, 3.2, () => {
      ctx.time.jumpToHour((ctx.time.hour + hours) % 24);
      this.teleport(rp.x - rp.dz * 6, rp.z + rp.dx * 6);
    });
  }

  private ferryOffer(pos: THREE.Vector3): InteractOffer | null {
    const list: { id: string; name: string; from: { x: number; z: number }; to: { x: number; z: number }; fare: number; kind: 'river' | 'jeju_out' | 'jeju_in' | 'chaengmun' | 'chaengmun_back' }[] = [];
    for (const f of this.geo.data.ferries) {
      // 한양 경강 나루는 M2 나룻배가 맡는다
      if (f.id === 'noryang' || f.id === 'hangangjin') continue;
      const jeju = f.id === 'jeju_strait';
      list.push({ id: f.id, name: f.name, from: f.a, to: f.b, fare: f.fare, kind: jeju ? 'jeju_in' : 'river' });
      list.push({ id: f.id, name: f.name, from: f.b, to: f.a, fare: f.fare, kind: jeju ? 'jeju_out' : 'river' });
    }
    if (this.chaengmunFerry) {
      list.push({ id: 'chaengmun', name: '의주 나루 (책문 길)', from: this.chaengmunFerry.a, to: this.chaengmunFerry.b, fare: 5, kind: 'chaengmun' });
      list.push({ id: 'chaengmun', name: '책문 나루 (의주 길)', from: this.chaengmunFerry.b, to: this.chaengmunFerry.a, fare: 5, kind: 'chaengmun_back' });
    }
    for (const f of list) {
      const d = Math.hypot(f.from.x - pos.x, f.from.z - pos.z);
      if (d > 7) continue;
      let detail = `삯 ${formatMoney(f.fare)}`;
      if (f.kind === 'jeju_out') detail = this.ctx.economy.count('dohang_permit') ? '도항 공문을 보이면 태워 준다' : this.ctx.economy.count('dohang_forged') ? '위조 공문 — 수군이 알아챌지도' : '도항 공문이 없으면 못 탄다 (출륙금지령)';
      if (f.kind === 'chaengmun') detail = this.hasPass() ? '사행 수행원 — 책문으로 건넌다' : '사행 패가 없으면 뇌물로 건너야 한다 (밀무역 3성)';
      return { dist: d, prompt: { key: 'E', text: `${f.name} 배 타기`, detail }, run: () => void this.takeFerry(f) };
    }
    return null;
  }

  private async takeFerry(f: { name: string; to: { x: number; z: number }; fare: number; kind: string }): Promise<void> {
    const ctx = this.ctx;
    const p = ctx.player;
    let fare = f.fare;
    let crime: string | null = null;
    if (f.kind === 'jeju_out') {
      if (ctx.economy.count('dohang_permit') > 0) ctx.economy.take('dohang_permit');
      else if (ctx.economy.count('dohang_forged') > 0) {
        ctx.economy.take('dohang_forged');
        if (rng.chance(0.3)) {
          ctx.wanted.forceCrime('permit_forgery', p.actor.pos);
          ctx.hud.notify('수군: "이 공문, 가짜 아니냐!" — 위조가 들통났다', 'danger', 3.5);
          ctx.audio.uiDeny();
          return;
        }
      } else {
        ctx.hud.notify('사공: "도항 공문 없이는 못 태우오. 출륙금지령이오."', 'warn', 3);
        ctx.audio.uiDeny();
        return;
      }
    }
    if (f.kind === 'chaengmun' && !this.hasPass()) {
      fare = 150;
      crime = 'chaengmun_smuggling';
    }
    if (p.money < fare) {
      ctx.hud.notify(`삯 ${formatMoney(fare)}이 없다`, 'warn', 2);
      ctx.audio.uiDeny();
      return;
    }
    p.addMoney(-fare);
    ctx.audio.coin();
    if (f.kind === 'jeju_out') this.legitLeaveUntil = ctx.now + 30;
    const sea = f.kind.startsWith('jeju');
    this.startJourney(f.name, sea ? '돛배가 거친 바다를 건넌다…' : '사공이 삿대를 밀어 강을 건넌다…', sea ? 3.5 : 1.6, () => {
      if (sea) ctx.time.jumpToHour((ctx.time.hour + 5) % 24);
      this.teleport(f.to.x, f.to.z);
      if (crime) {
        ctx.wanted.forceCrime(crime, ctx.player.actor.pos);
        ctx.hud.notify('뇌물을 먹은 사공이 내려 주었지만 군졸 눈에 띄었다 — 밀무역', 'danger', 3.5);
      }
    });
  }

  private allActs(): HubAct[] {
    const out: HubAct[] = [];
    for (const h of this.hubs.values()) for (const a of h.acts) out.push(a);
    return out;
  }

  private actOffer(pos: THREE.Vector3): InteractOffer | null {
    const ctx = this.ctx;
    let best: HubAct | null = null, bd = 3;
    for (const a of this.allActs()) {
      const d = Math.hypot(a.x - pos.x, a.z - pos.z);
      if (d < bd && this.whenOk(a.when)) {
        bd = d;
        best = a;
      }
    }
    if (!best) return null;
    const a = best;
    let detail: string | undefined;
    let disabled = false;
    const cd = this.actCd.get(`${a.hub}:${a.x}`) ?? 0;
    switch (a.kind) {
      case 'eoeum':
        detail = `맡긴 돈 ${formatMoney(this.eoeum)} — 죽거나 잡혀도 잃지 않는다`;
        break;
      case 'shop': {
        const s = SHOPS[a.shop ?? ''];
        const closed = s?.open?.(ctx) ?? null;
        detail = closed ?? '사고팔기';
        disabled = !!closed;
        break;
      }
      case 'smuggle_wae': {
        const closed = SHOPS.waegwan.open!(ctx);
        detail = closed ?? '밀무역 — 들키면 3성';
        disabled = !!closed;
        break;
      }
      case 'mine':
      case 'ginseng':
        disabled = ctx.now < cd;
        detail = disabled ? '방금 캐낸 자리다' : a.kind === 'mine' ? '곡괭이질 — 보는 눈이 있으면 잠채 2성' : '조심조심 캐낸다 — 들키면 밀채 2성';
        break;
      case 'envoy':
        detail = this.hasPass() ? '이미 사행 수행원 패를 받았다' : '연행 사행 — 수행원 자리를 산다';
        break;
      case 'permit':
        detail = ctx.wanted.level > 0 ? '수배 중에는 관아에 들 수 없다' : '도항 공문을 청한다';
        disabled = ctx.wanted.level > 0;
        break;
      case 'smuggler_ship':
        detail = ctx.factions.rep.sujeok >= 31 ? '수적 밀항선 — 뭍으로 몰래 건넌다' : `수적이 낯선 자는 안 태운다 (수적 평판 ${Math.round(ctx.factions.rep.sujeok)} / 31)`;
        break;
      case 'gwana':
        detail = `지방 관헌 — ${this.lawOrgFor(Math.max(2, ctx.wanted.level))}`;
        break;
    }
    return { dist: bd, prompt: { key: 'E', text: a.label, detail, disabled }, run: () => void this.runAct(a) };
  }

  private async runAct(a: HubAct): Promise<void> {
    const ctx = this.ctx;
    const p = ctx.player;
    switch (a.kind) {
      case 'eoeum': {
        p.busy = true;
        ctx.input.exitLock();
        const ch = await ctx.hud.openModal({
          title: '송상 객주',
          hanja: '송상',
          body: `객주: "돈을 맡기면 어음을 써 드리지요. 개성·평양 어느 객주에서나 찾을 수 있소."  (가진 돈 ${formatMoney(p.money)} · 맡긴 돈 ${formatMoney(this.eoeum)})`,
          options: [
            { id: 'all', label: '가진 돈을 모두 맡기기', disabled: p.money <= 0 },
            { id: 'half', label: '절반만 맡기기', disabled: p.money < 2 },
            { id: 'out', label: `어음으로 모두 찾기 (수수료 1할)`, disabled: this.eoeum <= 0 },
          ],
          cancelLabel: '그냥 나가기',
        });
        p.busy = false;
        if (ch === 'all' || ch === 'half') {
          const m = ch === 'all' ? p.money : Math.floor(p.money / 2);
          p.addMoney(-m);
          this.eoeum += m;
          ctx.audio.coin();
          ctx.hud.notify(`${formatMoney(m)}을 맡기고 어음을 받았다`, 'info', 2.5);
        } else if (ch === 'out') {
          const m = Math.floor(this.eoeum * 0.9);
          this.eoeum = 0;
          p.addMoney(m);
          ctx.audio.coin();
          ctx.hud.notify(`어음으로 ${formatMoney(m)}을 찾았다`, 'info', 2.5);
        }
        return;
      }
      case 'shop':
        if (a.shop && SHOPS[a.shop]) await this.openShop(a.shop);
        return;
      case 'smuggle_wae':
        await this.openShop('waegwan');
        return;
      case 'mine':
      case 'ginseng': {
        const key = `${a.hub}:${a.x}`;
        if (ctx.now < (this.actCd.get(key) ?? 0)) return;
        this.actCd.set(key, ctx.now + (a.kind === 'mine' ? 90 : 600));
        p.busy = true;
        p.actor.rig?.play('interact', { duration: 2.6 });
        ctx.hud.hint(a.kind === 'mine' ? '곡괭이로 광맥을 쪼갠다…' : '흙을 살살 걷어낸다…', 2.4);
        for (let k = 0; k < 4; k++) setTimeout(() => ctx.audio.stoneImpact(p.actor.pos), 400 + k * 550);
        await new Promise((r) => setTimeout(r, 2600));
        p.busy = false;
        if (p.actor.dead) return;
        const item = a.kind === 'ginseng' ? 'wild_ginseng' : a.ore === 'silver' ? 'silver_ore' : 'gold_ore';
        const n = a.kind === 'ginseng' ? 1 : 1 + rng.int(0, 2);
        ctx.economy.give(item, n);
        ctx.hud.notify(`${ctx.data.economy.items[item]?.name ?? item} ${n}개를 얻었다`, 'info', 2.5);
        ctx.wanted.reportCrime(a.kind === 'mine' ? 'illegal_mining' : 'ginseng_poaching', p.actor.pos.clone());
        return;
      }
      case 'envoy': {
        if (this.hasPass()) return;
        p.busy = true;
        ctx.input.exitLock();
        const price = ctx.disguise.worn === 'yangban' ? 150 : 260;
        const ch = await ctx.hud.openModal({
          title: '사행 역관',
          hanja: '역관',
          body: `역관: "연행 사행이 압록강을 건너오. 수행원 자리 하나쯤은… 성의만 보이시오." (사행 패는 이레 동안 쓴다)`,
          options: [{ id: 'buy', label: `수행원 패 받기 — ${formatMoney(price)}`, disabled: p.money < price }],
          cancelLabel: '그만두기',
        });
        p.busy = false;
        if (ch === 'buy' && p.money >= price) {
          p.addMoney(-price);
          ctx.economy.give('sahaeng_pass');
          this.sahaengUntil = ctx.time.day + 7;
          ctx.audio.coin();
          ctx.hud.notify('사행 수행원 패를 받았다 — 의주 나루에서 책문으로 건널 수 있다', 'seal', 3.5);
        }
        return;
      }
      case 'permit': {
        p.busy = true;
        ctx.input.exitLock();
        const ch = await ctx.hud.openModal({
          title: '제주목 관아',
          hanja: '제주목',
          body: '아전: "뭍에 나갈 일이 무엇이오? 공문은 함부로 내주지 않소."',
          options: [
            { id: 'pay', label: `사정을 아뢰고 공문 받기 — ${formatMoney(300)}`, disabled: p.money < 300 },
          ],
          cancelLabel: '그만두기',
        });
        p.busy = false;
        if (ch === 'pay' && p.money >= 300) {
          p.addMoney(-300);
          ctx.economy.give('dohang_permit');
          ctx.audio.coin();
          ctx.hud.notify('도항 공문을 받았다 — 화북포에서 뭍으로 가는 배를 탈 수 있다', 'seal', 3.5);
        }
        return;
      }
      case 'smuggler_ship': {
        const ok = ctx.factions.rep.sujeok >= 31;
        p.busy = true;
        ctx.input.exitLock();
        const ch = await ctx.hud.openModal({
          title: '수적 밀항선',
          hanja: '밀항',
          body: ok ? '수적: "물때가 좋소. 뭍 어디든 대 드리지."' : '수적: "누구냐, 네놈은? 우리 사람이 아니면 못 태운다."',
          options: [
            { id: 'go', label: `뭍으로 밀항 — ${formatMoney(120)}`, disabled: !ok || p.money < 120 },
            { id: 'forge', label: `위조 도항 공문 사기 — ${formatMoney(420)}`, disabled: !ok || p.money < 420 },
          ],
          cancelLabel: '그만두기',
        });
        p.busy = false;
        if (ch === 'forge' && p.money >= 420) {
          p.addMoney(-420);
          ctx.economy.give('dohang_forged');
          ctx.audio.coin();
        } else if (ch === 'go' && p.money >= 120) {
          p.addMoney(-120);
          this.legitLeaveUntil = ctx.now + 30;
          const f = this.geo.data.ferries.find((q) => q.id === 'jeju_strait');
          const to = f ? { x: f.a.x - 160, z: f.a.z + 30 } : { x: -2800, z: 23400 };
          const w = this.geo.heightAt(to.x, to.z) > 0.5 ? to : f ? f.a : to;
          this.startJourney('밀항', '수적의 배가 어둠을 타고 뭍으로 숨어든다…', 3.5, () => {
            ctx.time.jumpToHour((ctx.time.hour + 6) % 24);
            this.teleport(w.x, w.z);
          });
        }
        return;
      }
      case 'gwana':
        ctx.hud.notify(`${this.region.province} 관헌 — 1성 ${this.lawOrgFor(1)} · 3성 ${this.lawOrgFor(3)} · 5성 ${this.lawOrgFor(5)}`, 'info', 5);
        return;
    }
  }

  private shopPrice(id: string, base: number, vol: boolean, sell: boolean): number {
    if (!vol) return base;
    const day = this.ctx.time.day;
    let h = (day * 2654435761) ^ id.length * 97 ^ (sell ? 13 : 7);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    const k = 0.65 + (((h >>> 0) % 1000) / 1000) * 0.9;
    return Math.max(1, Math.round(base * k));
  }

  private shopDef(key: string): ShopDef {
    const ctx = this.ctx;
    const s = SHOPS[key];
    const items = ctx.data.economy.items;
    const buy: ShopItem[] = s.buy.map(([id, pr]) => {
      const price = this.shopPrice(id, pr, !!s.vol, false);
      return { id, name: items[id]?.name ?? id, price, detail: items[id]?.description, disabled: ctx.player.money < price, contraband: !!items[id]?.contraband, count: undefined };
    });
    const sell: ShopItem[] = s.sell
      .filter(([id]) => ctx.economy.count(id) > 0)
      .map(([id, pr]) => ({ id, name: items[id]?.name ?? id, price: this.shopPrice(id, pr, !!s.vol, true), count: ctx.economy.count(id), contraband: !!items[id]?.contraband, detail: items[id]?.description }));
    return { title: s.title, hanja: s.hanja, body: `${s.greet}${s.vol ? '  (오늘 시세)' : ''}`, money: ctx.player.money, buy, sell };
  }

  private async openShop(key: string): Promise<void> {
    const ctx = this.ctx;
    const s = SHOPS[key];
    const closed = s.open?.(ctx) ?? null;
    if (closed) {
      ctx.hud.notify(closed, 'warn', 2.5);
      ctx.audio.uiDeny();
      return;
    }
    const p = ctx.player;
    p.busy = true;
    ctx.input.exitLock();
    await ctx.hud.openShop(this.shopDef(key), {
      onBuy: (id, qty) => {
        const e = s.buy.find(([i]) => i === id);
        if (!e) return this.shopDef(key);
        const n = Math.max(1, qty);
        const cost = this.shopPrice(id, e[1], !!s.vol, false) * n;
        if (p.money < cost) {
          ctx.audio.uiDeny();
          return this.shopDef(key);
        }
        p.addMoney(-cost);
        ctx.economy.give(id, n);
        ctx.audio.coin();
        if (s.crime) ctx.wanted.reportCrime(s.crime, p.actor.pos.clone());
        return this.shopDef(key);
      },
      onSell: (id, qty) => {
        const e = s.sell.find(([i]) => i === id);
        if (!e) return this.shopDef(key);
        const n = Math.min(Math.max(1, qty), ctx.economy.count(id));
        if (n <= 0 || !ctx.economy.take(id, n)) return this.shopDef(key);
        p.addMoney(this.shopPrice(id, e[1], !!s.vol, true) * n);
        ctx.audio.coin();
        if (s.crime) ctx.wanted.reportCrime(s.crime, p.actor.pos.clone());
        return this.shopDef(key);
      },
    });
    p.busy = false;
  }

  // ───────────────────────── 이동 ─────────────────────────

  teleport(x: number, z: number): void {
    const ctx = this.ctx;
    if (ctx.vehicles.active) ctx.vehicles.exit(true);
    this.chunks.ensureNear(x, z);
    this.inHanyang = this.geo.inHanyang(x, z);
    this.onJeju = z > JEJU_Z;
    ctx.player.teleport(x, z);
    ctx.npcs.resetAmbient();
    this.hubT = 0;
    this.spawnInfoT = 0;
    this.track();
  }

  /** 여정 화면을 띄우고 중간에 onArrive (자동 이동의 배·건너뛰기용) */
  travel(title: string, text: string, dur: number, onArrive: () => void): void {
    if (this.journey) return;
    this.startJourney(title, text, dur, onArrive);
  }

  private startJourney(title: string, text: string, dur: number, onArrive: () => void): void {
    this.ctx.player.busy = true;
    this.journey = { title, text, t: 0, dur, done: false, onArrive };
  }

  private updateJourney(dt: number): void {
    const j = this.journey;
    if (!j) return;
    const ctx = this.ctx;
    j.t += dt;
    const k = j.t / j.dur;
    ctx.hud.setFade(Math.min(1, j.t * 3, (j.dur + 0.6 - j.t) * 2.5));
    if (!j.done && k >= 0.55) {
      j.done = true;
      j.onArrive();
    }
    if (j.t >= j.dur + 0.6) {
      this.journey = null;
      ctx.player.busy = false;
      ctx.hud.setFade(0);
    }
  }

  journeyHud(): { title: string; text: string; progress01: number } | null {
    const j = this.journey;
    return j ? { title: j.title, text: j.text, progress01: Math.min(1, j.t / j.dur) } : null;
  }

  // ───────────────────────── 지도 표식 ─────────────────────────

  blips(out: HudBlip[]): void {
    const p = this.ctx.player.actor.pos;
    const near = (x: number, z: number, r: number): boolean => Math.abs(x - p.x) < r && Math.abs(z - p.z) < r;
    for (const s of this.geo.data.stations) if (near(s.x, s.z, 3000)) out.push({ x: s.x, z: s.z, kind: 'station' });
    for (const f of this.geo.data.ferries) if (near(f.cx, f.cz, 3000) && !this.geo.inHanyang(f.cx, f.cz)) out.push({ x: f.cx, z: f.cz, kind: 'ferry' });
    if (this.chaengmunFerry && near(this.chaengmunFerry.a.x, this.chaengmunFerry.a.z, 3000)) out.push({ x: this.chaengmunFerry.a.x, z: this.chaengmunFerry.a.z, kind: 'ferry' });
    for (const a of this.allActs()) if (a.blip) out.push({ x: a.x, z: a.z, kind: a.blip as HudBlip['kind'] });
    for (const h of this.geo.hubs) if (h.camp && near(h.x, h.z, 4000)) out.push({ x: h.x, z: h.z, kind: 'camp', color: this.ctx.factions.ownerColor(h.camp as never) });
  }

  // ───────────────────────── 디버그·저장 ─────────────────────────

  hubList(): { id: string; name: string; province: string }[] {
    return this.geo.hubs.map((h) => ({ id: h.id, name: h.name, province: this.provinceInfo(h.provinceId).name }));
  }
  teleportHub(id: string): void {
    const h = this.geo.hubs.find((q) => q.id === id);
    if (!h) return;
    // 거점 안 빈 길 위 (남쪽 문 앞)
    const x = h.x, z = h.z + Math.min(h.r * 0.5, 60);
    this.teleport(x, z);
    this.ctx.hud.hint(`순간 이동 — ${h.name}`, 1.6);
  }
  stationList(): { id: string; name: string; road: string }[] {
    return this.geo.data.stations.map((s) => ({ id: s.id, name: s.name, road: s.road }));
  }
  teleportStation(id: string): void {
    const s = this.geo.data.stations.find((q) => q.id === id);
    if (!s) return;
    const rp = this.geo.roadPoint(this.geo.data.roads.findIndex((r) => r.id === s.roadId), s.pathIndex);
    this.teleport(rp.x - rp.dz * 4, rp.z + rp.dx * 4);
  }
  streamInfo(): string {
    const c = this.chunks.loadedCounts;
    const p = this.ctx.player.actor.pos;
    return `청크 근${c.near}·원${c.far}·배치${c.content} 대기${c.queue} · 거점 ${[...this.hubs.keys()].join(',') || '-'} · ${this.region.province} ${this.region.place} (${p.x.toFixed(0)}, ${p.z.toFixed(0)}) · ${this.chunks.stats.ms.toFixed(1)}ms`;
  }

  visitedList(): { name: string; hanja: string; province: string }[] {
    return [...this.visited].map((id) => this.geo.hubs.find((h) => h.id === id)).filter((h): h is HubDef => !!h).map((h) => ({ name: h.name, hanja: h.hanja, province: this.provinceInfo(h.provinceId).name }));
  }

  serialize(): RegionSave {
    return { eoeum: this.eoeum, visited: [...this.visited], sahaengUntil: this.sahaengUntil };
  }
  restore(s: RegionSave | undefined): void {
    if (!s) return;
    this.eoeum = s.eoeum ?? 0;
    this.visited = new Set(s.visited ?? []);
    this.sahaengUntil = s.sahaengUntil ?? -1;
  }
  /** 불러온 뒤 플레이어가 바깥이면 발밑 청크 */
  afterLoad(): void {
    const p = this.ctx.player.actor.pos;
    if (!this.geo.inHanyang(p.x, p.z)) this.teleport(p.x, p.z);
  }
}
