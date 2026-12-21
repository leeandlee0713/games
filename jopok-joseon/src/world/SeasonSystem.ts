import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { WeatherKind } from '../core/EventBus';
import type { NPC } from '../ai/NPC';
import { GangAI, spawnGang } from '../ai/GangAI';
import { rng } from '../core/Random';
import type { Season } from '../ui/HudTypes';
import { hy } from './HanyangScale';

const NAMES: Record<Season, [string, string]> = {
  spring: ['봄', '춘'],
  summer: ['여름', '하'],
  autumn: ['가을', '추'],
  winter: ['겨울', '동'],
};
const MID_MONTH: Record<Season, number> = { spring: 3, summer: 6, autumn: 9, winter: 12 };
const MAX_PRINTS = 260;

/**
 * 4계절·기상 효과 (M3)
 * - 계절별 날씨 (여름 장마 폭우, 겨울 눈)
 * - 한겨울 한강 결빙: 얼음 위를 걷고 나룻배가 사라짐, 채빙 인부
 * - 눈 위 발자국: 포졸이 발자국을 따라 수색
 * - 진흙길·눈길 이동 둔화, 폭우 조총 불발
 */
export class SeasonSystem {
  season: Season = 'spring';
  private applied: Season | null = null;
  private prints: THREE.InstancedMesh | null = null;
  private printT = new Float32Array(MAX_PRINTS);
  private printI = 0;
  private lastPrint = new THREE.Vector3(1e9, 0, 0);
  private printSide = 1;
  private trail: { x: number; z: number; t: number }[] = [];
  private trackT = 0;
  private cutters: NPC[] = [];
  private iceProps: THREE.Object3D[] = [];
  private cutterT = 0;
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private v = new THREE.Vector3();
  private lastSnowSent = -1;
  private lastWetSent = -1;

  constructor(private ctx: GameContext) {}

  init(): void {
    const ctx = this.ctx;
    ctx.time.weatherPicker = () => this.pickWeather();
    // 발자국 인스턴스
    let geo: THREE.BufferGeometry;
    let mat: THREE.Material;
    try {
      const fx = ctx.assets.getFx('fx_footprint');
      geo = fx.geometry;
      mat = fx.material;
    } catch {
      geo = new THREE.PlaneGeometry(0.14, 0.28).rotateX(-Math.PI / 2);
      mat = new THREE.MeshBasicMaterial({ color: 0x8c96a0, transparent: true, opacity: 0.55, depthWrite: false });
    }
    const im = new THREE.InstancedMesh(geo, mat, MAX_PRINTS);
    im.frustumCulled = false;
    im.count = MAX_PRINTS;
    this.m4.makeScale(0, 0, 0);
    for (let i = 0; i < MAX_PRINTS; i++) im.setMatrixAt(i, this.m4);
    im.instanceMatrix.needsUpdate = true;
    im.renderOrder = 1;
    ctx.scene.add(im);
    this.prints = im;
    this.apply(true);
  }

  get frozen(): boolean {
    return this.ctx.terrain.frozen;
  }

  private pickWeather(): WeatherKind {
    const m = this.ctx.time.month;
    const r = rng.next();
    switch (this.ctx.time.season) {
      case 'spring':
        return r < 0.6 ? 'clear' : r < 0.8 ? 'rain' : 'fog';
      case 'summer':
        if (m <= 7) return r < 0.3 ? 'clear' : r < 0.58 ? 'rain' : r < 0.94 ? 'storm' : 'fog';
        return r < 0.5 ? 'clear' : r < 0.8 ? 'rain' : r < 0.95 ? 'storm' : 'fog';
      case 'autumn':
        return r < 0.72 ? 'clear' : r < 0.85 ? 'rain' : 'fog';
      default:
        return r < 0.45 ? 'clear' : r < 0.85 ? 'snow' : 'fog';
    }
  }

  /** 디버그·저장: 계절 바꾸기 (그 계절 가운데 달로) */
  setSeason(s: Season): void {
    const ctx = this.ctx;
    ctx.time.setMonth(MID_MONTH[s]);
    ctx.time.setWeather(this.pickWeather());
    if (s === 'winter') ctx.time.snowCover = Math.max(ctx.time.snowCover, 0.7);
    else ctx.time.snowCover = 0;
    this.apply(false);
  }

  private apply(silent: boolean): void {
    const ctx = this.ctx;
    const s = ctx.time.season;
    this.season = s;
    if (this.applied === s) return;
    const first = this.applied === null;
    this.applied = s;
    const m = ctx.time.month;
    const freeze = s === 'winter' && (m === 12 || m <= 2);
    ctx.terrain.setFrozen(freeze, ctx.physics);
    if (freeze) {
      // 얼음 위에 서 있던 탈것·사람이 빠지지 않게
      ctx.physics.markDirty();
    } else {
      this.clearCutters();
    }
    if (!first) ctx.time.setWeather(this.pickWeather());
    if (!silent && !first) {
      const [n, h] = NAMES[s];
      ctx.hud.showBigMessage(n, h, this.text(), 2.6);
    }
  }

  text(): string {
    const t = this.ctx.time;
    switch (this.season) {
      case 'spring':
        return t.month === 3 && t.lunarDay <= 15 ? '꽃샘추위 · 들판에서 석전이 벌어지곤 한다' : '꽃 피는 철 · 길이 붐빈다';
      case 'summer':
        return t.month <= 7 ? '장마철 · 폭우엔 조총이 자주 불발하고 길이 질다' : '무더위 · 소나기가 잦다';
      case 'autumn':
        return '추수철 · 세곡 행렬이 경강을 오르고 장이 크게 선다';
      default:
        return this.frozen ? '한강 결빙 · 얼음 위로 건널 수 있다 · 눈 위엔 발자국이 남는다' : '찬 바람 · 눈이 오면 발자국이 남는다';
    }
  }

  hud(): { id: Season; name: string; hanja: string; text: string } {
    const [n, h] = NAMES[this.season];
    return { id: this.season, name: n, hanja: h, text: this.text() };
  }

  /** 이동 속도 배율 (진흙·눈길·얼음) */
  speedMul(x: number, z: number): number {
    const ctx = this.ctx;
    const t = ctx.time;
    const paved = ctx.terrain.roadSurfaceAt(x, z) === 'stone';
    let m = 1;
    if (!paved) m -= t.storm01 * 0.18 + t.wetness * 0.05;
    m -= t.snowCover * (paved ? 0.04 : 0.1);
    return Math.max(0.7, m);
  }

  /** 가속 배율 (얼음판은 미끄러움) */
  gripMul(x: number, z: number): number {
    return this.ctx.terrain.onIce(x, z) ? 0.22 : 1;
  }

  /** 조총 불발 가중 (비 + 폭우) */
  get gunWet(): number {
    const t = this.ctx.time;
    return Math.min(1, t.rain01 + t.storm01 * 0.9);
  }

  /** 시야 배율 (눈·폭우) */
  get sightMul(): number {
    const t = this.ctx.time;
    return 1 - t.snow01 * 0.2 - t.storm01 * 0.25;
  }

  /** 겨울 인구 배율 */
  get popMul(): number {
    return this.season === 'winter' ? (this.ctx.time.snow01 > 0.4 ? 0.6 : 0.75) : this.ctx.time.storm01 > 0.5 ? 0.6 : 1;
  }

  update(dt: number): void {
    const ctx = this.ctx;
    const t = ctx.time;
    if (t.season !== this.applied) this.apply(false);
    // 에셋 외관 (값이 눈에 띄게 바뀔 때만)
    const snowVis = Math.round(t.snowCover * 20) / 20;
    const wetVis = Math.round(t.wetness * 10) / 10;
    if (snowVis !== this.lastSnowSent || wetVis !== this.lastWetSent || this.lastSnowSent < 0) {
      this.lastSnowSent = snowVis;
      this.lastWetSent = wetVis;
      ctx.assets.setSeason(this.season, snowVis, wetVis);
    }
    this.updatePrints(dt);
    this.updateTracking(dt);
    this.updateCutters(dt);
  }

  private updatePrints(_dt: number): void {
    const ctx = this.ctx;
    const im = this.prints;
    if (!im) return;
    const now = ctx.now;
    const a = ctx.player.actor;
    const snowy = ctx.time.snowCover > 0.25 || (ctx.terrain.onIce(a.pos.x, a.pos.z) && ctx.time.snowCover > 0.05);
    const ground = ctx.terrain.floorAt(a.pos.x, a.pos.z);
    const onGround = Math.abs(a.pos.y - ground) < 0.35;
    let dirty = false;
    if (snowy && onGround && !ctx.vehicles.active && !ctx.prison.jailed) {
      const d = Math.hypot(a.pos.x - this.lastPrint.x, a.pos.z - this.lastPrint.z);
      if (d > 0.85) {
        this.lastPrint.copy(a.pos);
        this.printSide = -this.printSide;
        const yaw = a.yaw;
        const ox = Math.cos(yaw) * 0.13 * this.printSide, oz = -Math.sin(yaw) * 0.13 * this.printSide;
        this.v.set(a.pos.x + ox, ground + 0.02, a.pos.z + oz);
        this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
        this.s.set(1, 1, 1);
        this.m4.compose(this.v, this.q, this.s);
        im.setMatrixAt(this.printI, this.m4);
        this.printT[this.printI] = now;
        this.printI = (this.printI + 1) % MAX_PRINTS;
        dirty = true;
        this.trail.push({ x: a.pos.x, z: a.pos.z, t: now });
        if (this.trail.length > 120) this.trail.shift();
      }
    }
    // 오래된·눈 녹은 발자국 지우기 (한 프레임에 몇 개씩)
    for (let k = 0; k < 6; k++) {
      const i = (this.printI + k) % MAX_PRINTS;
      const t0 = this.printT[i];
      if (t0 > 0 && (now - t0 > 150 || ctx.time.snowCover < 0.1 || ctx.time.snow01 > 0.6 && now - t0 > 60)) {
        this.printT[i] = 0;
        this.m4.makeScale(0, 0, 0);
        im.setMatrixAt(i, this.m4);
        dirty = true;
      }
    }
    if (dirty) im.instanceMatrix.needsUpdate = true;
  }

  /** 눈 위 발자국을 포졸이 따라옴 */
  private updateTracking(dt: number): void {
    const ctx = this.ctx;
    const w = ctx.wanted;
    this.trackT -= dt;
    if (this.trackT > 0) return;
    this.trackT = 3;
    if (w.level === 0 || ctx.time.snowCover < 0.3 || ctx.player.actor.hidden) return;
    if (w.state !== 'searching') return;
    const now = ctx.now;
    // 수색 지점 가까운 발자국을 찾으면 그 뒤로 이어진 발자국을 따라 LKP 를 옮김
    let found = -1;
    for (let i = this.trail.length - 1; i >= 0; i--) {
      const tp = this.trail[i];
      if (now - tp.t > 120) break;
      let seen = false;
      ctx.actors.query(tp.x, tp.z, 14, (a) => {
        if (!seen && a.kind === 'npc' && a.faction === 'law' && !a.dead && !a.isDowned(now)) seen = true;
      });
      if (seen) {
        found = i;
        break;
      }
    }
    if (found < 0) return;
    const ahead = this.trail[Math.min(this.trail.length - 1, found + 8)];
    if (now - ahead.t < 4) return;
    w.lkp.set(ahead.x, ctx.world.surfaceY(ahead.x, ahead.z, 30), ahead.z);
    w.unseenT = Math.min(w.unseenT, 4);
    if (rng.chance(0.4)) ctx.hud.hint('포졸이 눈 위 발자국을 따라온다', 2);
  }

  /** 한강 얼음 위 채빙 인부 (낮) */
  private updateCutters(dt: number): void {
    const ctx = this.ctx;
    this.cutterT -= dt;
    if (this.cutterT > 0) return;
    this.cutterT = 2;
    const want = this.frozen && ctx.time.hour >= 7 && ctx.time.hour < 17;
    const p = ctx.player.actor.pos;
    const { x: cx, z: cz } = hy(-150, 450);
    const near = Math.hypot(p.x - cx, p.z - cz) < 180;
    if (want && near && this.cutters.length === 0) {
      for (let i = 0; i < 4; i++) {
        const x = cx + rng.range(-14, 14), z = cz + rng.range(-6, 8);
        if (!ctx.terrain.onIce(x, z)) continue;
        const n = spawnGang(ctx, 'ice_cutter', x, z, {
          task: 'guard', side: 'citizen', anchorX: x, anchorZ: z, radius: 3,
          hostileToPlayer: () => false, isEnemy: () => false,
        });
        if (n) {
          n.faction = 'citizen';
          n.pos.y = ctx.terrain.floorAt(x, z);
          this.cutters.push(n);
        }
        const ice = ctx.assets.create('prop_ice_block');
        ice.position.set(x + 1.2, ctx.terrain.floorAt(x, z), z + 0.6);
        ice.rotation.y = rng.next() * 3;
        ctx.world.dynamicRoot.add(ice);
        this.iceProps.push(ice);
      }
    } else if ((!want || !near) && this.cutters.length) {
      if (!near || !want) this.clearCutters();
    }
    for (const c of this.cutters) {
      if (c.brain instanceof GangAI && !c.dead && rng.chance(0.15)) c.rig?.play('attack_heavy', { duration: 0.8 });
    }
  }

  private clearCutters(): void {
    for (const c of this.cutters) this.ctx.npcs.despawn(c);
    this.cutters = [];
    for (const o of this.iceProps) o.removeFromParent();
    this.iceProps = [];
  }

  serialize(): { season: Season } {
    return { season: this.season };
  }
}
