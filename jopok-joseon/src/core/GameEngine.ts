import { loadKorea } from '../world/korea/KoreaGeo';
import { RegionSystem } from '../gameplay/RegionSystem';
import * as THREE from 'three';
import { loadSurfaces } from '../engine/SurfaceTextures';
import { loadKits } from '../engine/assets/KitLib';
import { toTemplate, updateTreeFields } from '../world/TreeField';
import { GrassField } from '../world/GrassField';
import { EventBus } from './EventBus';
import { Input } from './Input';
import { loadGameData, webFonts } from './DataLoader';
import { TimeWeatherSystem, INJEONG_HOUR, PARU_HOUR } from './TimeWeatherSystem';
import { SaveSystem, type SaveData } from './SaveSystem';
import type { GameContext } from './GameContext';
import { formatMoney, angleDiff } from './MathUtil';
import { RendererAdapter, WEBGPU_BUILD } from '../engine/RendererAdapter';
import { PhysicsWorld } from '../engine/PhysicsWorld';
import { AudioSynth } from '../engine/AudioSynth';
import { CameraRig } from '../engine/CameraRig';
import { Settings } from './Settings';
import { RepairSystem } from '../gameplay/RepairSystem';
import { AutoTravel, HANYANG_CENTER } from '../gameplay/AutoTravel';
import { SkySystem } from '../engine/SkySystem';
import { FXSystem } from '../engine/FXSystem';
import { AssetRegistry } from '../engine/assets/AssetRegistry';
import { Terrain } from '../world/Terrain';
import { NavGrid } from '../world/NavGrid';
import { Zones } from '../world/Zones';
import { HanyangWorld } from '../world/HanyangWorld';
import { HanyangBuilder } from '../world/HanyangBuilder';
import { ActorIndex } from '../gameplay/Actor';
import { CombatSystem } from '../gameplay/CombatSystem';
import { Projectiles } from '../gameplay/Projectiles';
import { WantedSystem } from '../gameplay/WantedSystem';
import { PlayerController } from '../gameplay/PlayerController';
import { NPCScheduler } from '../ai/NPCScheduler';
import { DisguiseSystem } from '../gameplay/DisguiseSystem';
import { FactionSystem } from '../gameplay/FactionSystem';
import { DynamicEventSystem } from '../gameplay/DynamicEventSystem';
import { SeasonSystem } from '../world/SeasonSystem';
import { EconomySystem } from '../gameplay/EconomySystem';
import { PrisonSystem } from '../gameplay/PrisonSystem';
import { InteriorSystem } from '../gameplay/InteriorSystem';
import { MerchantTrade } from '../gameplay/MerchantTrade';
import { VehicleSystem, type VehicleKind } from '../gameplay/VehicleSystem';
import { MarketSpawner } from '../world/MarketSpawner';
import { HUDManager } from '../ui/HUDManager';
import type { DebugActions, HudBark, HudBlip, HudSnapshot, StatusInfo, Weather } from '../ui/HudTypes';
import { SIJIN } from './TimeWeatherSystem';
import { HY_HALF } from '../world/HanyangScale';

interface ActiveBark {
  id: number;
  actorId: number;
  text: string;
  until: number;
  kind: 'normal' | 'law' | 'shout';
}

const _head = new THREE.Vector3();
const _scr = { x: 0, y: 0 };
const _fwd = new THREE.Vector3();

/** 부팅·메인 루프·시스템 배선 */
export class GameEngine {
  /** 카메라가 너무 가까워 주인공을 숨긴 상태 */
  private playerHiddenByCam = false;
  private lastCamPos: THREE.Vector3 | null = null;
  private ctx!: GameContext;
  private builder!: HanyangBuilder;
  private sky!: SkySystem;
  private grass: GrassField | null = null;
  private grassT = 0;
  private hud: HUDManager;
  private running = false;
  private paused = true;
  private started = false;
  private last = 0;
  private fps = 60;
  private frameMs = 16;
  private barks: ActiveBark[] = [];
  private barkId = 1;
  private autosaveT = 120;
  private navDebug: THREE.Object3D | null = null;
  private wasLocked = false;
  private lockLostAt = -1;
  private warming = true;
  private warmT = 0;

  constructor(private canvas: HTMLCanvasElement, private uiRoot: HTMLElement) {
    this.hud = new HUDManager(uiRoot);
  }

  async boot(): Promise<void> {
    const hud = this.hud;
    hud.setLoading(0, '한양으로 가는 길…');
    // 내려받기는 처음에 한꺼번에 시작하고, 쓸 자리에서 기다림
    const base = import.meta.env.BASE_URL || './';
    const assets = new AssetRegistry();
    const surfaces = loadSurfaces(base);
    const art = Promise.all([loadKits(base), WEBGPU_BUILD ? null : assets.loadNature(base), webFonts()]);
    const land = loadKorea(base).catch((err: unknown) => {
      console.warn('팔도 지리 자료를 읽지 못했다 — 한양만 연다', err);
      return null;
    });
    const rules = RegionSystem.loadRules(base);
    const data = await loadGameData((p, l) => hud.setLoading(p * 0.15, l));
    hud.setLoading(0.16, '물리 엔진을 깨우는 중');
    const physics = await PhysicsWorld.create();
    const renderer = new RendererAdapter(this.canvas);
    await renderer.init();
    const bus = new EventBus();
    assets.setRenderer(renderer.renderer);
    hud.setLoading(0.2, '에셋 목록을 읽는 중');
    await assets.init(data.manifest, 'procedural-lowpoly');
    hud.setLoading(0.21, '흙과 기와를 고르는 중');
    await art;
    const input = new Input(this.canvas);
    const time = new TimeWeatherSystem(bus, data.npc);
    const terrain = new Terrain(data.map);
    const nav = new NavGrid(HY_HALF * 2, -HY_HALF, -HY_HALF);
    const zones = new Zones(data.map);
    const world = new HanyangWorld(physics, nav, terrain, zones);
    const audio = new AudioSynth();
    const camera = new CameraRig(renderer.camera, physics);
    const ctx = {
      bus, data, input, time, save: new SaveSystem(), assets, renderer, scene: renderer.scene, physics, audio, camera,
      terrain, nav, zones, world, actors: new ActorIndex(), hud, now: 0, simScale: 1, god: false, stats: {},
    } as unknown as GameContext;
    this.ctx = ctx;
    ctx.fx = new FXSystem(renderer.scene, assets);

    hud.setLoading(0.24, '산과 물길을 빚는 중');
    terrain.buildMeshes();
    terrain.buildCollider(physics);
    renderer.scene.add(terrain.group);
    this.builder = new HanyangBuilder(data.map, assets, world, (p, l) => hud.setLoading(0.26 + p * 0.6, l));
    await this.builder.build({ x: data.map.spawns.player[0], z: data.map.spawns.player[1] });
    physics.sealCity(HY_HALF);
    renderer.scene.add(world.staticRoot, world.dynamicRoot);
    const tuft = toTemplate(assets.createFar('grass_field'));
    if (tuft) {
      this.grass = new GrassField(tuft, (x, z) => terrain.heightAt(x, z), (x, z) => (nav.walkable(x, z) ? terrain.grassAt(x, z) : 0));
      renderer.scene.add(this.grass.mesh);
    }
    hud.setLoading(0.88, '사람들을 깨우는 중');
    await new Promise((r) => setTimeout(r, 0));
    this.sky = new SkySystem(renderer, time);
    this.sky.onLightning = (d, k) => setTimeout(() => this.ctx?.audio.thunder(k), d * 1000);

    ctx.combat = new CombatSystem(ctx);
    ctx.projectiles = new Projectiles(ctx);
    ctx.wanted = new WantedSystem(ctx);
    ctx.player = new PlayerController(ctx);
    ctx.npcs = new NPCScheduler(ctx);
    ctx.disguise = new DisguiseSystem(ctx);
    ctx.economy = new EconomySystem(ctx);
    ctx.prison = new PrisonSystem(ctx);
    ctx.interiors = new InteriorSystem(ctx);
    ctx.merchants = new MerchantTrade(ctx);
    ctx.market = new MarketSpawner(ctx);
    ctx.vehicles = new VehicleSystem(ctx);
    ctx.factions = new FactionSystem(ctx);
    ctx.events = new DynamicEventSystem(ctx);
    ctx.seasons = new SeasonSystem(ctx);
    hud.setLoading(0.9, '팔도 산천을 펼치는 중');
    const korea = await land;
    ctx.region = korea ? new RegionSystem(ctx, korea) : undefined;
    ctx.region?.setRules(await rules);
    ctx.player.init();
    ctx.npcs.init();
    ctx.disguise.init();
    ctx.economy.init();
    ctx.prison.init();
    ctx.interiors.init();
    ctx.merchants.init();
    ctx.market.init();
    ctx.vehicles.init();
    ctx.seasons.init();
    ctx.factions.init();
    ctx.events.init();
    ctx.region?.init();
    camera.yaw = ctx.player.actor.yaw;
    ctx.settings = new Settings(ctx);
    ctx.engineRelock = () => this.relock();
    ctx.autoTravel = new AutoTravel(ctx);
    ctx.repair = new RepairSystem(ctx);
    ctx.settings.apply();
    world.setMarketOpen(time.marketOpen);
    world.setGate(!time.curfew);

    this.wireEvents();
    hud.mount(this.uiRoot, data.map);
    if (ctx.region) hud.setNationalMap(ctx.region.nationalMap());
    hud.attachDebug(this.debugActions());
    hud.onMinimapClick = () => {
      if (!this.started || this.paused || ctx.hud.modalOpen || ctx.hud.minigameOpen) return;
      ctx.hud.toggleMap(true);
      ctx.input.exitLock();
    };
    hud.onMapClick = (x, z, shift, hubId) => {
      if (shift) {
        if (ctx.region) ctx.region.teleport(x, z);
        else ctx.player.teleport(x, z);
        hud.hint(`순간 이동 (${x.toFixed(0)}, ${z.toFixed(0)})`, 1.4);
        return;
      }
      const hub = hubId && ctx.region ? ctx.region.geo.hubs.find((h) => h.id === hubId) : null;
      const dest = hub ? { name: hub.name, x: hub.x, z: hub.z } : this.mapDest(x, z);
      if (!dest) {
        hud.hint('고을 표식을 누르면 그리로 저절로 걸어갑니다', 2.2);
        return;
      }
      if (ctx.autoTravel?.start(dest)) {
        hud.toggleMap(false);
        this.relock();
      }
    };
    hud.setLoading(0.97, '먹을 갈고 붓을 고르는 중');
    (window as unknown as { __jopok: unknown }).__jopok = { ctx, engine: this };

    // 첫 프레임 그려 두기
    this.updateCamera(0.016);
    this.sky.update(0.016, renderer.camera.position, ctx.player.actor.pos);
    await surfaces;
    await renderer.warmUp();
    hud.setLoading(1, '준비 완료');
    renderer.render();
    hud.setLoading(null);
    const latest = await ctx.save.latest().catch(() => null);
    hud.showTitle({
      hasSave: !!latest,
      onStart: (load) => void this.start(load),
    });
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame(this.frame);
    this.canvas.addEventListener('mousedown', () => {
      if (!this.started || this.paused) return;
      if (!ctx.hud.modalOpen && !ctx.hud.minigameOpen && !ctx.hud.mapOpen && !ctx.hud.statusOpen) this.relock();
    });
    window.addEventListener('resize', () => renderer.resize());
  }

  private async start(load: boolean): Promise<void> {
    const ctx = this.ctx;
    ctx.audio.init();
    this.hud.hideTitle();
    if (load) await this.loadGame();
    this.started = true;
    this.paused = false;
    ctx.input.installLeaveGuard();
    this.relock();
    this.hud.setMenuButton(true, () => {
      if (ctx.hud.modalOpen || ctx.hud.minigameOpen) return;
      if (ctx.hud.mapOpen) ctx.hud.toggleMap(false);
      if (ctx.hud.statusOpen) ctx.hud.toggleStatus(false);
      this.setPaused(true);
    });
    this.hud.showBigMessage('정조 15년 신해년 한양', '한양', `${ctx.time.dateLabel} · 운종가 종루 앞`, 4);
    setTimeout(() => this.hud.hint('WASD 이동 · Shift 달리기 · Space 점프/담 넘기 · 우클릭 공격(길게=강공격) · 휠 단추/X 막기·조준 · E 상호작용', 7), 4200);
    setTimeout(() => this.hud.hint('좌클릭 마우스 시점 ↔ 이동 방향 시점 · V 1인칭 · 미니맵을 누르면 큰 지도 · 지도에서 고을을 누르면 자동 이동', 7), 19000);
    setTimeout(() => this.hud.hint('Tab 무기 바퀴 · Q 락온 · C 웅크리기/낙법 · M 지도 · I 소지품 · Esc 메뉴', 7), 11500);
  }

  // ───────────────────────── 이벤트 ─────────────────────────

  private wireEvents(): void {
    const ctx = this.ctx;
    const { bus, hud } = ctx;
    bus.on('notify', (e) => hud.notify(e.text, e.kind, e.duration));
    bus.on('hint', (e) => hud.hint(e.text, e.duration));
    bus.on('bark', (e) => {
      const a = ctx.actors.get(e.actorId);
      if (!a) return;
      this.barks = this.barks.filter((b) => b.actorId !== e.actorId);
      const kind = a.faction === 'law' ? 'law' : /[!！]/.test(e.text) ? 'shout' : 'normal';
      this.barks.push({ id: this.barkId++, actorId: e.actorId, text: e.text, until: ctx.now + (e.duration ?? 2.2), kind });
      if (this.barks.length > 8) this.barks.shift();
    });
    bus.on('time:bell', (e) => {
      ctx.audio.bell(ctx.world.bellPos);
      if (e.strike === 1) {
        if (e.kind === 'injeong') hud.notify(`인정 — 종루에서 ${e.total}번 종이 울린다. 도성 문을 닫는다`, 'seal', 5);
        else hud.notify(`파루 — 종루에서 ${e.total}번 종이 울린다. 통금이 풀렸다`, 'seal', 5);
      }
    });
    bus.on('time:injeong', () => {
      ctx.world.setGate(false);
      bus.emit('world:gate', { open: false });
      hud.showBigMessage('인정', '종',  '밤 10시 — 통행금지. 순라군이 돈다', 3.5);
    });
    bus.on('time:paru', () => {
      if (ctx.wanted.def?.gateLockdown) return;
      ctx.world.setGate(true);
      bus.emit('world:gate', { open: true });
      hud.showBigMessage('파루', '종',  '새벽 4시 — 통금이 풀리고 도성 문이 열린다', 3.5);
    });
    bus.on('time:sijin', (e) => {
      const s = SIJIN[e.index];
      if (s) hud.hint(`${s.name} — ${s.label}`, 2.5);
    });
    bus.on('wanted:level', (e) => {
      const lock = !!ctx.wanted.def?.gateLockdown;
      if (lock && ctx.world.gateOpen) {
        ctx.world.setGate(false);
        hud.notify('숭례문을 걸어 잠갔다 — 도성 봉쇄', 'danger', 3.5);
      } else if (!lock && !ctx.world.gateOpen && !ctx.time.curfew) ctx.world.setGate(true);
      if (e.level === 0 && e.prev > 0) ctx.stats.escapes = (ctx.stats.escapes ?? 0) + 1;
    });
    bus.on('player:respawn', () => {
      this.barks = [];
      ctx.npcs.resetAmbient();
      ctx.world.setGate(!ctx.time.curfew);
    });
    bus.on('combat:parry', (e) => {
      if (e.byPlayer) hud.hint('저스트 패리! 상대가 휘청인다', 1.2);
    });
    bus.on('weather', (e) => {
      if (e.kind === 'rain') hud.hint('비가 내린다 — 조총 화약이 젖는다', 2.5);
    });
  }

  // ───────────────────────── 루프 ─────────────────────────

  private frame = (t: number): void => {
    if (!this.running) return;
    requestAnimationFrame(this.frame);
    const renderer = this.ctx?.renderer;
    if (renderer && !renderer.pace.tick(t)) return;
    const gap = (t - this.last) / 1000;
    const realDt = Math.min(0.1, Math.max(0.0005, gap));
    this.last = t;
    this.fps = this.fps * 0.94 + (1 / realDt) * 0.06;
    if (this.started && !this.paused && !document.hidden) renderer?.tuneQuality(gap, this.frameMs);
    else if (!this.started && !this.warming) renderer?.rehearse();
    if (this.ctx) {
      updateTreeFields(this.ctx.renderer.camera.position, this.ctx.renderer.sunLow);
      const p = this.ctx.player.actor.pos;
      this.builder.city.update(p.x, p.z, this.started && !this.paused ? 2 : 8);
      this.ctx.terrain.updateLod(p.x, p.z);
      // 사람 몸 미리 만들기: 시작 화면에선 매 프레임, 노는 중엔 여유 있을 때 드문드문
      if (this.warming && ((this.warmT -= realDt) <= 0 || !this.started || this.paused)) {
        this.warmT = 0.4;
        this.warming = this.ctx.npcs.warmUp();
      }
    }
    const t0 = performance.now();
    try {
      this.tick(realDt);
    } catch (err) {
      console.error('[GameEngine] tick error', err);
    }
    this.frameMs = this.frameMs * 0.9 + (performance.now() - t0) * 0.1;
  };

  private tick(realDt: number): void {
    const ctx = this.ctx;
    const inp = ctx.input;
    this.handleGlobalKeys();
    if (this.paused || !this.started) {
      inp.endFrame();
      this.updateCamera(realDt);
      this.sky.update(realDt, ctx.renderer.camera.position, ctx.player.actor.pos);
      ctx.renderer.render();
      return;
    }
    // 지도·소지품 창이 열려 있으면 세상은 멈춤 (창만 갱신)
    if (ctx.hud.mapOpen || ctx.hud.statusOpen) {
      this.updateHud(realDt);
      ctx.renderer.render();
      inp.endFrame();
      return;
    }
    ctx.combat.tickReal(realDt);
    const dt = realDt * ctx.combat.timeScale * ctx.simScale;
    ctx.now += dt;
    ctx.time.update(dt);
    if (ctx.time.marketOpen !== ctx.world.marketOpen) {
      ctx.world.setMarketOpen(ctx.time.marketOpen);
      ctx.bus.emit('world:market', { open: ctx.time.marketOpen });
      ctx.hud.hint(ctx.time.marketOpen ? '난전이 열렸다' : '해가 져 난전이 파한다', 2.2);
    }
    ctx.autoTravel?.update(dt);
    ctx.repair?.update(dt);
    ctx.player.update(dt);
    ctx.combat.update(dt);
    ctx.npcs.update(dt);
    ctx.vehicles.update(dt);
    ctx.projectiles.update(dt);
    ctx.wanted.update(dt);
    ctx.disguise.update(dt);
    ctx.economy.update(dt);
    ctx.prison.update(dt);
    ctx.interiors.update(dt);
    ctx.market.update(dt);
    ctx.seasons.update(dt);
    ctx.factions.update(dt);
    ctx.events.update(dt);
    ctx.region?.update(dt);
    ctx.physics.focus(ctx.player.actor.pos.x, ctx.player.actor.pos.z);
    ctx.physics.step(dt);
    ctx.world.update(dt, ctx.player.actor.pos, ctx.time.night01, ctx.now);
    ctx.fx.update(dt);
    this.updateCamera(realDt);
    const cam = ctx.renderer.camera;
    if (ctx.region) {
      const k = ctx.region.outsideK;
      this.sky.fogScale = 1 - 0.55 * k;
      this.sky.skyScale = 1 + 1.2 * k;
      const far = 900 + 1300 * k;
      if (Math.abs(cam.far - far) > 5) {
        cam.far = far;
        cam.updateProjectionMatrix();
      }
      ctx.region.chunks.tick(ctx.now);
    }
    this.sky.indoor = ctx.interiors.inside;
    if (this.grass) {
      const p = ctx.player.actor.pos;
      this.grassT += dt;
      if (this.grassT > 5 && !ctx.terrain.inside(p.x, p.z)) {
        this.grassT = 0;
        this.grass.refresh();
      }
      this.grass.update(cam.position.x, cam.position.z, !ctx.interiors.inside);
    }
    this.sky.update(dt, cam.position, ctx.player.actor.pos);
    ctx.terrain.update(dt, cam.position.x, cam.position.z);
    // 소리
    cam.getWorldDirection(_fwd);
    ctx.audio.setListener(cam.position, _fwd);
    const crowd = Math.min(1, ctx.npcs.counts.near / 25) * (ctx.time.marketOpen ? 1 : 0.4);
    const riverD = Math.abs(ctx.player.actor.pos.z - ctx.data.map.terrain.river.bankZ);
    const streamD = ctx.terrain.distToStream(ctx.player.actor.pos.z);
    ctx.audio.setAmbience({
      rain: ctx.time.rain01,
      wind: ctx.time.wind,
      crowd,
      river: Math.max(Math.max(0, 1 - riverD / 80), Math.max(0, 1 - streamD / 30) * 0.5),
      night: ctx.time.night01,
      tension: Math.min(1, ctx.wanted.level / 4),
    });
    ctx.audio.update(dt);
    // 자동 저장
    this.autosaveT -= realDt;
    if (this.autosaveT <= 0) {
      this.autosaveT = 120;
      if (ctx.wanted.level === 0 && !ctx.player.actor.dead) void this.saveGame('auto', true);
    }
    this.updateHud(realDt);
    ctx.renderer.render();
    inp.endFrame();
  }

  private handleGlobalKeys(): void {
    const ctx = this.ctx;
    const inp = ctx.input;
    const hud = ctx.hud;
    if (!this.started) return;
    // 포인터 락이 풀리면 일시정지 (UI가 열린 경우 제외)
    if (this.wasLocked && !inp.locked && !this.paused && !hud.modalOpen && !hud.minigameOpen && !hud.mapOpen && !hud.statusOpen && !hud.wheel.isOpen) {
      if (this.lockLostAt < 0) this.lockLostAt = performance.now();
      if (performance.now() - this.lockLostAt > 120) {
        this.wasLocked = false;
        this.lockLostAt = -1;
        this.setPaused(true);
      }
    } else this.lockLostAt = -1;
    if (inp.locked) this.wasLocked = true;
    if (inp.rawPressed('Escape')) {
      if (hud.modalOpen || hud.minigameOpen || hud.mapOpen || hud.statusOpen) return;
      this.setPaused(!this.paused);
      return;
    }
    if (this.paused) return;
    if (inp.pressed('KeyM') && !hud.modalOpen && !hud.minigameOpen) {
      const open = hud.toggleMap();
      if (open) inp.exitLock();
      else this.relock();
    }
    if (inp.pressed('KeyI') && !hud.modalOpen && !hud.minigameOpen) {
      const open = !hud.statusOpen;
      hud.toggleStatus(open, open ? this.statusInfo() : undefined);
      if (open) inp.exitLock();
      else this.relock();
    }
    if (inp.pressed('Backquote')) hud.toggleDebug();
  }

  /** 지도에서 누른 곳 → 목적지 (고을, 한양, 또는 도성 안의 한 점) */
  private mapDest(x: number, z: number): { name: string; x: number; z: number } | null {
    const ctx = this.ctx;
    const reg = ctx.region;
    const p = ctx.player.actor.pos;
    if (reg) {
      // 가장 가까운 고을 (반경의 2배 또는 1.2km 안)
      let best: { name: string; x: number; z: number } | null = null, bd = Infinity;
      for (const h of reg.geo.hubs) {
        if (h.camp) continue;
        const d = Math.hypot(h.x - x, h.z - z);
        if (d < Math.max(h.r * 2, 1200) && d < bd) {
          bd = d;
          best = { name: h.name, x: h.x, z: h.z };
        }
      }
      const inCity = reg.geo.inHanyang(x, z);
      if (inCity && reg.geo.inHanyang(p.x, p.z)) {
        // 도성 안에서 도성 안 한 점: 그 자리로 걸어감
        const w = ctx.nav.nearestWalkable(x, z, 10);
        return w ? { name: '그곳', x: w.x, z: w.z } : null;
      }
      if (inCity) return { name: '한양', ...HANYANG_CENTER };
      if (best && Math.hypot(best.x - p.x, best.z - p.z) < 60) return null;
      return best;
    }
    const w = ctx.nav.nearestWalkable(x, z, 10);
    return w ? { name: '그곳', x: w.x, z: w.z } : null;
  }

  /** 마우스 시점·1인칭일 때만 포인터를 잠금 (따라가기 시점은 커서를 풀어 두어 지도·메뉴를 누를 수 있게) */
  relock(): void {
    const ctx = this.ctx, c = ctx.camera, hud = ctx.hud;
    const uiOpen = !this.started || this.paused || hud.modalOpen || hud.minigameOpen || hud.mapOpen || hud.statusOpen;
    if ((c.freeLook || c.firstPerson) && !uiOpen) ctx.input.requestLock();
    else if (!(c.freeLook || c.firstPerson)) {
      // 일부러 푼 것은 일시정지로 보지 않음
      this.wasLocked = false;
      ctx.input.exitLock();
    }
  }

  private setPaused(p: boolean): void {
    const ctx = this.ctx;
    if (p === this.paused) return;
    this.paused = p;
    if (p) {
      ctx.input.exitLock();
      ctx.hud.showPause(true, {
        onResume: () => this.setPaused(false),
        onSave: () => void this.saveGame('slot1'),
        onLoad: () => void this.loadGame().then(() => this.setPaused(false)),
        onMap: () => {
          this.setPaused(false);
          if (!ctx.hud.mapOpen) ctx.hud.toggleMap(true);
          ctx.input.exitLock();
        },
        onStatus: () => {
          this.setPaused(false);
          ctx.hud.toggleStatus(true, this.statusInfo());
          ctx.input.exitLock();
        },
        settings: ctx.settings
          ? {
              get: () => ({ ...ctx.settings!.data }),
              set: (k, v) => ctx.settings!.set(k, v),
              reset: () => ctx.settings!.reset(),
            }
          : undefined,
      });
      ctx.audio.setMasterVolume(0.35);
    } else {
      ctx.hud.showPause(false);
      this.relock();
      ctx.audio.setMasterVolume(1);
      this.last = performance.now();
    }
  }

  private updateCamera(dt: number): void {
    const ctx = this.ctx;
    const p = ctx.player;
    const lock = p.lockTarget && !p.lockTarget.dead ? p.lockTarget.chest.clone() : null;
    // 진행 방향 (위치 변화로) — 자동 시점이 이 방향 뒤로 돎
    const pos = p.actor.pos;
    if (this.lastCamPos && dt > 0) {
      const dx = pos.x - this.lastCamPos.x, dz = pos.z - this.lastCamPos.z;
      const sp = Math.hypot(dx, dz) / dt;
      const riding = !!ctx.vehicles.active;
      if (sp > 1.2 && sp < 60) {
        const heading = Math.atan2(dx, dz);
        // 뒷걸음질(카메라 쪽으로 오는 이동)은 따라 돌지 않음
        const back = Math.abs(angleDiff(heading, ctx.camera.yaw)) > 2.2;
        const amt = back ? 0 : Math.min(1, (sp - 1.2) / 3) * (riding ? 1.4 : 1);
        ctx.camera.follow(heading, amt);
      } else ctx.camera.follow(ctx.camera.yaw, 0);
    }
    (this.lastCamPos ??= pos.clone()).copy(pos);
    ctx.camera.update(dt, p.actor.pos, p.actor.height, p.aiming, lock, p.actor.crouching);
    // 좁은 곳(옥사·골목·벽 앞)에서 카메라가 몸에 붙으면, 또는 1인칭이면 주인공을 숨김
    const near = ctx.camera.firstPerson || ctx.camera.currentDist < (this.playerHiddenByCam ? 1.05 : 0.9);
    if (near !== this.playerHiddenByCam && p.actor.rig && !p.actor.hidden) {
      this.playerHiddenByCam = near;
      p.actor.rig.setVisible(!near);
    }
  }

  // ───────────────────────── HUD ─────────────────────────

  private updateHud(dt: number): void {
    const ctx = this.ctx;
    const p = ctx.player;
    const a = p.actor;
    const w = ctx.wanted;
    const t = ctx.time;
    const s = SIJIN[t.sijinIndex];
    const blips: HudBlip[] = [];
    ctx.npcs.blips(blips);
    for (const it of ctx.world.interactables) {
      if (!it.enabled) continue;
      const d = Math.hypot(it.x - a.pos.x, it.z - a.pos.z);
      if (it.kind === 'pickup' && d < 200) blips.push({ x: it.x, z: it.z, kind: 'pickup' });
      else if (it.kind === 'jumak' && d < 250) blips.push({ x: it.x, z: it.z, kind: 'jumak' });
      else if (it.kind === 'stones' && d < 90) blips.push({ x: it.x, z: it.z, kind: 'stones' });
      else if (it.kind === 'hyeminseo') blips.push({ x: it.x, z: it.z, kind: 'hyeminseo' });
    }
    for (const g of ctx.zones.gwana) blips.push({ x: g.cx, z: g.cz, kind: 'podocheong' });
    // M2 표식
    const eco = ctx.data.economy;
    for (const sh of eco.shops) {
      const d = Math.hypot(sh.x - a.pos.x, sh.z - a.pos.z);
      if (d < 320) blips.push({ x: sh.x, z: sh.z, kind: sh.type === 'clothes' ? 'clothes' : sh.type === 'fence' ? 'fence' : 'shop' });
    }
    for (const g of eco.gambling) if (Math.hypot(g.x - a.pos.x, g.z - a.pos.z) < 260) blips.push({ x: g.x, z: g.z, kind: 'gambling' });
    for (const c of ctx.data.map.m2.clotheslines) if (Math.hypot(c.x - a.pos.x, c.z - a.pos.z) < 120) blips.push({ x: c.x, z: c.z, kind: 'clothesline' });
    for (const v of ctx.vehicles.list) {
      if (v === ctx.vehicles.active) continue;
      if (Math.hypot(v.pos.x - a.pos.x, v.pos.z - a.pos.z) > 200) continue;
      blips.push({ x: v.pos.x, z: v.pos.z, kind: v.kind === 'boat' ? 'ferry' : v.kind === 'gama' ? 'gama' : 'vehicle' });
    }
    {
      const mr = ctx.data.map.m2.fiveDayMarket.rect;
      if (ctx.market.open) blips.push({ x: (mr[0] + mr[2]) / 2, z: (mr[1] + mr[3]) / 2, kind: 'market' });
      const o = ctx.world.oksa;
      blips.push({ x: o.x, z: o.z, kind: 'jail' });
    }
    ctx.factions.blips(blips);
    ctx.region?.blips(blips);
    ctx.events.blips(blips);
    {
      const turfs = ctx.factions.hudTurfs();
      if (turfs) ctx.hud.setTurfs(turfs);
    }
    const curfewText = t.curfew ? '인정 뒤 통행금지 — 순라군 주의' : t.hour >= INJEONG_HOUR - 1 && t.hour < INJEONG_HOUR ? '곧 인정 — 통금' : t.hour >= PARU_HOUR && t.hour < PARU_HOUR + 1 ? '파루 — 통금 해제' : '';
    const lvDef = w.def;
    let lockOn: HudSnapshot['lockOn'] = null;
    if (p.lockTarget && !p.lockTarget.dead) {
      _head.copy(p.lockTarget.pos).setY(p.lockTarget.pos.y + p.lockTarget.height + 0.3);
      if (ctx.renderer.project(_head, _scr)) lockOn = { x: _scr.x, y: _scr.y, name: p.lockTarget.def?.label ?? '', hp01: p.lockTarget.hp / p.lockTarget.hpMax };
    }
    const cw = p.current;
    const bind = w.binderId >= 0 ? { progress: Math.max(0, w.bindProgress), label: '오랏줄에 묶인다! [Space] 연타로 발버둥' } : null;
    const snapshot: HudSnapshot = {
      hp: a.hp,
      hpMax: a.hpMax,
      stamina: p.stamina,
      staminaMax: p.staminaMax,
      identity: (ctx.disguise.def ? `${ctx.disguise.def.short} 행세` : '무명 왈패') + (ctx.god ? ' (무적)' : ''),
      suspicion: ctx.disguise.def ? ctx.disguise.suspicion : Math.min(1, w.heat / ctx.data.wanted.maxHeat + (w.curfewStopActive ? 0.3 : 0)),
      zoneName: ctx.region && !ctx.region.inHanyang ? ctx.region.hudRegion().place : ctx.zones.nameAt(a.pos.x, a.pos.z),
      sijinHanja: s.hanja,
      sijinName: s.name,
      sijinLabel: s.label,
      sijinProgress: t.sijinProgress,
      gakLabel: t.gakLabel,
      clock: t.clock,
      dateLabel: t.dateLabel,
      curfew: { active: t.curfew, text: curfewText },
      wanted: {
        level: w.level,
        heat: w.heat,
        maxHeat: ctx.data.wanted.maxHeat,
        state: w.state,
        searchProgress: w.searchProgress,
        label: lvDef?.label ?? '',
        hanja: lvDef?.hanja ?? '',
      },
      money: p.money,
      slots: p.slots(),
      activeSlot: p.activeSlot,
      weaponName: cw.name,
      weaponHanja: cw.hanja,
      ammoText: p.ammoText,
      reloading: p.reloadT > 0 && cw.ranged ? 1 - p.reloadT / cw.ranged.reloadTime : null,
      prompt: p.prompt,
      crosshair: { visible: !!cw.ranged && !a.hidden, spread: p.aiming ? 0.15 : 0.5 + Math.min(0.5, p.speed / 10), charge: 0 },
      lockOn,
      hitMarker: ctx.combat.hitMarkerT > 0 ? ctx.combat.hitMarkerT / 0.18 : 0,
      damageDir: p.damageDir,
      hidden: a.hidden,
      crouching: a.crouching,
      struggle: bind,
      player: { x: a.pos.x, z: a.pos.z, yaw: a.yaw },
      cameraYaw: ctx.camera.yaw,
      blips,
      searchArea: w.searchArea,
      waypoint: null,
      weather: t.weather,
      timeScale: t.timeScale,
      fps: Math.round(this.fps),
      disguise: ctx.disguise.hud(),
      vehicle: ctx.vehicles.hud(),
      jail: ctx.prison.hud(),
      market: ctx.market.hud(),
      season: ctx.seasons.hud(),
      turfHere: ctx.factions.turfHere(),
      event: ctx.events.hud(),
      region: ctx.region ? ctx.region.hudRegion() : { inHanyang: true, provinceId: 'gyeonggi', province: '경기도', provinceHanja: '경기도', place: '한양 도성', hubId: null, lawOrg: '좌·우포도청' },
      journey: ctx.region?.journeyHud() ?? null,
    };
    ctx.hud.update(snapshot, dt);
    // 말풍선
    const out: HudBark[] = [];
    this.barks = this.barks.filter((b) => b.until > ctx.now);
    for (const b of this.barks) {
      const act = ctx.actors.get(b.actorId);
      if (!act || act.dead) continue;
      if (act.pos.distanceTo(a.pos) > 45) continue;
      _head.set(act.pos.x, act.pos.y + act.height + 0.45, act.pos.z);
      if (!ctx.renderer.project(_head, _scr)) continue;
      out.push({ id: b.id, text: b.text, x: _scr.x, y: _scr.y, alpha: Math.min(1, (b.until - ctx.now) * 2), kind: b.kind });
    }
    ctx.hud.setBarks(out);
  }

  private statusInfo(): StatusInfo {
    const ctx = this.ctx;
    const p = ctx.player;
    const crimes = Object.entries(ctx.wanted.crimes).map(([k, n]) => ({ label: ctx.data.wanted.crimes[k]?.label ?? k, count: n }));
    const st = ctx.stats;
    return {
      money: p.money,
      slots: p.slots(),
      stones: p.ammo['stone'] ?? 0,
      arrows: p.ammo['bow'] ?? 0,
      bullets: p.ammo['jochong'] ?? 0,
      crimes,
      outfits: ctx.economy.statusOutfits(),
      eoeum: ctx.region?.eoeum ?? 0,
      visited: ctx.region?.visitedList() ?? [],
      items: ctx.economy.statusItems(),
      stats: [
        { label: '가진 돈', value: formatMoney(p.money) },
        { label: '기절시킨 자', value: `${st.knockouts ?? 0}명` },
        { label: '죽인 자', value: `${st.kills ?? 0}명` },
        { label: '저스트 패리', value: `${st.parries ?? 0}회` },
        { label: '낙법', value: `${st.rolls ?? 0}회` },
        { label: '담 넘기·벽 오르기', value: `${st.vaults ?? 0}회` },
        { label: '수배를 따돌림', value: `${st.escapes ?? 0}회` },
        { label: '포박', value: `${st.arrests ?? 0}회` },
        { label: '부순 기물', value: `${st.propsBroken ?? 0}개` },
        { label: '뇌물로 무마', value: `${st.bribes ?? 0}회` },
        { label: '탈옥', value: `${st.jailbreaks ?? 0}회` },
        { label: '장물로 번 돈', value: formatMoney(st.fenced ?? 0) },
        { label: '노름 손익', value: `${(st.gambleNet ?? 0) >= 0 ? '+' : '−'}${formatMoney(Math.abs(st.gambleNet ?? 0))}` },
        { label: '씨름 승리', value: `${st.ssireumWins ?? 0}회` },
        { label: '차지한 구역', value: `${st.turfs ?? 0}곳` },
        { label: '거둔 상납금', value: formatMoney(st.tribute ?? 0) },
      ],
      ...ctx.factions.status(),
    };
  }

  // ───────────────────────── 저장 ─────────────────────────

  private async saveGame(slot: string, silent = false): Promise<void> {
    const ctx = this.ctx;
    const data: SaveData = {
      version: 1,
      savedAt: Date.now(),
      time: ctx.time.serialize(),
      player: ctx.player.serialize(),
      stats: { ...ctx.stats },
      crimes: ctx.wanted.serialize(),
      m2: { economy: ctx.economy.serialize(), disguise: ctx.disguise.serialize(), prison: ctx.prison.serialize() },
      m3: { factions: ctx.factions.serialize() },
      m4: ctx.region?.serialize(),
    };
    try {
      await ctx.save.save(slot, data);
      if (!silent) ctx.hud.notify('행장을 꾸려 두었다 (저장)', 'quiet', 2);
    } catch (err) {
      console.warn('save failed', err);
      if (!silent) ctx.hud.notify('저장하지 못했다', 'warn', 2);
    }
  }

  private async loadGame(): Promise<boolean> {
    const ctx = this.ctx;
    const latest = await ctx.save.latest().catch(() => null);
    if (!latest) {
      ctx.hud.notify('저장된 기록이 없다', 'warn', 2);
      return false;
    }
    const d = latest.data;
    ctx.wanted.clear(false);
    ctx.npcs.releaseChase(true);
    ctx.time.restore(d.time);
    ctx.player.restore(d.player);
    ctx.stats = { ...d.stats };
    ctx.wanted.crimes = { ...d.crimes };
    if (ctx.vehicles.active) ctx.vehicles.exit(true);
    ctx.economy.restore(d.m2?.economy);
    ctx.prison.restore(d.m2?.prison);
    ctx.disguise.restore(d.m2?.disguise);
    ctx.factions.restore(d.m3?.factions);
    ctx.region?.restore(d.m4);
    ctx.region?.afterLoad();
    ctx.npcs.resetAmbient();
    ctx.world.setGate(!ctx.time.curfew);
    ctx.world.setMarketOpen(ctx.time.marketOpen);
    ctx.bus.emit('player:respawn', { reason: 'load' });
    ctx.hud.notify('기록을 불러왔다', 'quiet', 2);
    return true;
  }

  // ───────────────────────── 디버그 ─────────────────────────

  private debugActions(): DebugActions {
    const ctx = this.ctx;
    const hourOf: Record<string, number> = { injeong: INJEONG_HOUR - 0.05, paru: PARU_HOUR - 0.05, noon: 12, dusk: 18.5, midnight: 0 };
    return {
      getTimeScale: () => ctx.time.timeScale,
      setTimeScale: (s) => (ctx.time.timeScale = s),
      jumpTo: (target) => {
        ctx.time.jumpToHour(hourOf[target]);
        ctx.world.setGate(!ctx.time.curfew && !ctx.wanted.def?.gateLockdown);
      },
      getWanted: () => ctx.wanted.level,
      setWanted: (lv) => ctx.wanted.setLevel(lv),
      getWeather: () => ctx.time.weather as Weather,
      setWeather: (w) => ctx.time.setWeather(w),
      getAssetMode: () => ctx.assets.mode,
      toggleAssetMode: async () => {
        const next = ctx.assets.mode === 'procedural-lowpoly' ? 'astra-glb-pbr' : 'procedural-lowpoly';
        ctx.hud.notify(next === 'astra-glb-pbr' ? 'GLB(PBR) 에셋으로 전환 중…' : '절차적 저폴리 에셋으로 전환 중…', 'quiet', 2);
        const stats = await ctx.assets.setMode(next);
        this.builder.rebuildVisuals();
        ctx.npcs.refreshAssets();
        const p = ctx.player;
        if (p.actor.rig) {
          p.actor.rig.root.removeFromParent();
          p.actor.rig.dispose();
        }
        p.actor.rig = ctx.assets.createCharacter(p.rigAsset);
        ctx.scene.add(p.actor.rig.root);
        p.selectSlot(p.activeSlot, true);
        ctx.bus.emit('assets:mode', { mode: stats.mode, glbCount: stats.glbLoaded, total: stats.total });
        const msg = stats.mode === 'astra-glb-pbr'
          ? `GLB 모드: ${stats.glbLoaded}/${stats.glbDeclared}개 로드, 나머지 ${stats.total - stats.glbLoaded}개는 절차적 에셋으로 대체`
          : '절차적 저폴리 모드';
        ctx.hud.notify(msg, 'info', 3.5);
        return msg;
      },
      giveAllWeapons: () => {
        for (const w of ctx.data.weaponList) if (w.playerUsable && w.slot > 0) ctx.player.giveWeapon(w.id, false, w.ranged?.ammoMax);
        ctx.hud.notify('모든 병기를 얻었다', 'info', 2);
      },
      heal: () => {
        const a = ctx.player.actor;
        a.hp = a.hpMax;
        a.dead = false;
        a.downedUntil = 0;
        ctx.player.stamina = ctx.player.staminaMax;
      },
      addMoney: (n) => ctx.player.addMoney(n),
      toggleGod: () => (ctx.god = !ctx.god),
      isGod: () => ctx.god,
      teleports: () => ctx.data.map.teleports,
      teleport: (name) => {
        const t = ctx.data.map.teleports.find((x) => x.name === name);
        if (t) ctx.player.teleport(t.x, t.z);
      },
      teleportTo: (x, z) => ctx.player.teleport(x, z),
      toggleMarket: () => {
        const open = !ctx.time.marketOpen;
        ctx.time.marketOverride = open;
        return open;
      },
      isMarketOpen: () => ctx.time.marketOpen,
      npcTypes: () => Object.keys(ctx.data.npc.types),
      spawnNpc: (type) => ctx.npcs.spawnDebug(type),
      toggleNavDebug: () => this.toggleNavDebug(),
      stats: () => {
        const r = ctx.renderer.stats();
        const p = ctx.player.actor.pos;
        const as = ctx.assets.stats();
        return {
          fps: Math.round(this.fps),
          frameMs: Math.round(this.frameMs * 10) / 10,
          drawCalls: r.calls,
          triangles: r.triangles,
          npcNear: ctx.npcs.counts.near,
          npcMid: ctx.npcs.counts.mid,
          npcFar: ctx.npcs.counts.far,
          bodies: ctx.physics.bodyCount,
          heat: Math.round(ctx.wanted.heat),
          pos: `${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`,
          assetInfo: `${as.mode} · GLB ${as.glbLoaded}/${as.glbDeclared} · 대체 ${as.fallbacks} · 렌더러 ${ctx.renderer.kind}`,
        };
      },
      hubList: () => ctx.region?.hubList() ?? [],
      teleportHub: (id) => ctx.region?.teleportHub(id),
      stationList: () => ctx.region?.stationList() ?? [],
      teleportStation: (id) => ctx.region?.teleportStation(id),
      streamInfo: () => ctx.region?.streamInfo() ?? '팔도 자료 없음',
      toggleFiveDayMarket: () => ctx.market.toggleForced(),
      isFiveDayMarketOpen: () => ctx.market.open,
      giveAllOutfits: () => {
        for (const id of Object.keys(ctx.data.economy.outfits)) ctx.economy.giveOutfit(id, false);
        ctx.hud.notify('모든 복색을 얻었다 — [O] 옷 갈아입기', 'info', 2.5);
      },
      outfitIds: () => Object.entries(ctx.data.economy.outfits).map(([id, o]) => ({ id, name: o.name })),
      wearOutfit: (id) => {
        if (id) ctx.economy.giveOutfit(id, false);
        ctx.disguise.wear(id, true);
      },
      vehicleTypes: () => [
        { id: 'horse', name: '말' },
        { id: 'oxcart', name: '달구지' },
        { id: 'boat', name: '나룻배' },
      ],
      spawnVehicle: (id) => ctx.vehicles.spawnNear(id as VehicleKind),
      sendToJail: () => {
        if (ctx.prison.jailed) return;
        if (ctx.wanted.level < 1) ctx.wanted.setLevel(2);
        ctx.player.arrested();
      },
      getSeason: () => ctx.seasons.season,
      setSeason: (s) => ctx.seasons.setSeason(s),
      eventTypes: () => ctx.events.eventTypes(),
      triggerEvent: (id) => {
        if (!ctx.events.trigger(id)) ctx.hud.notify('지금은 그 사건을 일으킬 수 없다', 'warn', 2);
      },
      factionList: () => [...ctx.factions.defs.values()].map((g) => ({ id: g.id, name: g.name, rep: Math.round(ctx.factions.rep[g.id]) })),
      setFactionRep: (id, rep) => ctx.factions.setRep(id, rep),
      save: () => this.saveGame('slot1'),
      load: () => this.loadGame(),
    };
  }

  private toggleNavDebug(): boolean {
    const ctx = this.ctx;
    if (this.navDebug) {
      this.navDebug.removeFromParent();
      this.navDebug = null;
      return false;
    }
    const p = ctx.player.actor.pos;
    const pts: number[] = [];
    const cols: number[] = [];
    for (let z = Math.floor(p.z) - 60; z < p.z + 60; z++) {
      for (let x = Math.floor(p.x) - 60; x < p.x + 60; x++) {
        const blocked = !ctx.nav.walkable(x + 0.5, z + 0.5);
        const flag = ctx.nav.flagAt(x + 0.5, z + 0.5);
        if (!blocked && !flag) continue;
        pts.push(x + 0.5, ctx.world.surfaceY(x + 0.5, z + 0.5, 50) + 0.15, z + 0.5);
        if (blocked) cols.push(0.9, 0.2, 0.15);
        else cols.push(0.2, 0.5, 0.9);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const m = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.35, vertexColors: true, depthTest: true }));
    ctx.scene.add(m);
    this.navDebug = m;
    return true;
  }
}
