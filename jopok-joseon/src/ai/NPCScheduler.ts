import * as THREE from 'three';
import { pointSegDist } from '../core/MathUtil';
import type { GameContext } from '../core/GameContext';
import type { DayPhase } from '../core/types';
import type { HudBlip, BlipKind } from '../ui/HudTypes';
import type { HideZone } from '../world/Zones';
import type { Actor } from '../gameplay/Actor';
import { rng } from '../core/Random';
import { NPC, type NpcMode, type Lod } from './NPC';
import { CitizenAI } from './CitizenAI';
import { LawEnforcementAI } from './LawEnforcementAI';
import { Impostors } from './Impostors';

const POP_SCALE = 1;
const MAX_NEAR_RIGS = 34;
/** 한 프레임에 사람 몸을 새로 만드는 데 쓸 시간 (ms) */
const RIG_MS = 1.5;
const _scr = { x: 0, y: 0 };
const _v = new THREE.Vector3();

/** NPC 생성·소멸·LOD·틱 예산 — 시간대별 인구, 순찰조, 수배 증원, 다모 파견 */
type Pose = import('../engine/assets/IAssetProvider').RigLocomotion | null;
/** 머무는 자리마다 모이는 사람·자세 */
const HANGOUT: Record<string, { n: [number, number]; types: Record<string, number>; poses: Pose[]; talk: number }> = {
  well: { n: [2, 3], types: { sangmin_f: 8, nobi: 2, sangmin_m: 1 }, poses: ['kneel_work', 'squat', 'kneel_work', 'rest_front'], talk: 0.35 },
  shade: { n: [1, 3], types: { sangmin_m: 6, nobi: 2, yangban: 2, bobusang: 2 }, poses: ['sit_ground', 'rest_pipe', 'squat', 'sit_ground', 'rest_lean'], talk: 0.3 },
  corner: { n: [2, 4], types: { sangmin_m: 6, sangmin_f: 3, yangban: 2, bobusang: 2, nobi: 1, byeolgam: 1 }, poses: ['rest_cross', 'rest_behind', 'rest_hips', null], talk: 0.7 },
  doorstep: { n: [1, 2], types: { sangmin_f: 4, sangmin_m: 4, nobi: 2 }, poses: ['squat', 'sit_ground', 'kneel_work', 'rest_pipe'], talk: 0.4 },
  bridge: { n: [1, 2], types: { sangmin_m: 4, yangban: 2, sangmin_f: 2 }, poses: ['rest_lean', 'rest_behind', 'rest_front'], talk: 0.3 },
  lane: { n: [1, 2], types: { sangmin_m: 4, nobi: 3, byeolgam: 1 }, poses: ['squat', 'rest_lean', 'rest_pipe', 'sit_ground'], talk: 0.3 },
};

export class NPCScheduler {
  readonly npcs: NPC[] = [];
  readonly impostors: Impostors;
  private spawnT = 0;
  private merchantT = 0;
  private stallMerchant = new Map<number, number>();
  private patrolSet: 'day' | 'night' | null = null;
  private corpseT = 0;
  private toWarm: [string, number][] | null = null;
  counts = { near: 0, mid: 0, far: 0 };

  constructor(private ctx: GameContext) {
    this.impostors = new Impostors(ctx.assets);
    ctx.scene.add(this.impostors.group);
    ctx.bus.on('combat:hit', (e) => {
      if (e.attackerId !== ctx.player.actor.id || (!e.killed && !e.ko)) return;
      const t = ctx.actors.get(e.targetId);
      if (t instanceof NPC) this.maybeDropWeapon(t);
    });
  }

  init(): void {
    const g = this.ctx.data.map.patrols.guards;
    for (const gd of g) {
      const n = this.spawn(gd.type, gd.pos[0], gd.pos[1], 'guard');
      if (!n) continue;
      n.persistent = true;
      n.guardYaw = gd.yaw;
      n.yaw = gd.yaw;
      n.home.set(gd.pos[0], 0, gd.pos[1]);
    }
    this.refreshPatrols(true);
  }

  // ───────────────────────── 생성·제거 ─────────────────────────

  spawn(type: string, x: number, z: number, mode: NpcMode): NPC | null {
    const ctx = this.ctx;
    const def = ctx.data.npc.types[type];
    if (!def) return null;
    const n = new NPC(ctx, ctx.actors.newId(), type, def, mode);
    n.pos.set(x, ctx.world.surfaceY(x, z, 30), z);
    n.yaw = rng.next() * Math.PI * 2;
    n.home.set(x, 0, z);
    n.spawnTime = ctx.now;
    n.keepUntil = ctx.now + 8;
    n.brain = def.faction === 'law' ? new LawEnforcementAI(ctx, n) : new CitizenAI(ctx, n);
    n.onHurt = (from) => n.brain.onHurt?.(from);
    ctx.actors.add(n);
    this.npcs.push(n);
    return n;
  }

  despawn(n: NPC): void {
    if (n.removed) return;
    n.removed = true;
    n.dropRig();
    this.ctx.actors.remove(n);
    const i = this.npcs.indexOf(n);
    if (i >= 0) this.npcs.splice(i, 1);
    if (n.stallIndex >= 0 && this.stallMerchant.get(n.stallIndex) === n.id) this.stallMerchant.delete(n.stallIndex);
    if (this.ctx.wanted.binderId === n.id) this.ctx.wanted.binderId = -1;
  }

  /** 거리에서 마주칠 사람들의 몸을 미리 하나씩 만들어 둠 (다 만들었으면 false) */
  warmUp(): boolean {
    const { data, assets } = this.ctx;
    if (!this.toWarm) {
      const types = data.npc.types;
      const seen = new Map<string, number>();
      const add = (type: string, w: number): void => {
        const a = types[type]?.asset;
        if (a) seen.set(a, Math.max(seen.get(a) ?? 0, w));
      };
      for (const w of Object.values(data.npc.spawnWeights)) for (const [t, v] of Object.entries(w)) add(t, v);
      for (const h of Object.values(HANGOUT)) for (const [t, v] of Object.entries(h.types)) add(t, v);
      add('merchant', 50);
      for (const [t, d] of Object.entries(types)) if (d.faction === 'law' && !d.army) add(t, 0.5);
      this.toWarm = [...seen].sort((a, b) => a[1] - b[1]).flatMap(([a]) => Array.from({ length: assets.variantCount(a) }, (_, i) => [a, i] as [string, number]));
    }
    const next = this.toWarm.pop();
    if (!next) return false;
    assets.warmCharacter?.(next[0], next[1]);
    return true;
  }

  /** 화면 밖·멀리일 때 제거 */
  despawnWhenUnseen(n: NPC): void {
    const d = n.distToPlayer();
    if (d > 45 || (d > 20 && !this.onScreen(n.pos))) this.despawn(n);
  }

  private onScreen(p: THREE.Vector3): boolean {
    _v.set(p.x, p.y + 1, p.z);
    return this.ctx.renderer.project(_v, _scr);
  }

  // ───────────────────────── 질의 ─────────────────────────

  nearestDoor(x: number, z: number): { x: number; z: number } | null {
    let best: { x: number; z: number } | null = null;
    let bd = 80 * 80;
    for (const d of this.ctx.world.doors) {
      const dd = (d.x - x) ** 2 + (d.z - z) ** 2;
      if (dd < bd) {
        bd = dd;
        best = d;
      }
    }
    return best;
  }

  randomDoorNear(x: number, z: number, r: number): { x: number; z: number } | null {
    const doors = this.ctx.world.doors;
    for (let i = 0; i < 10; i++) {
      const d = doors[rng.int(0, doors.length - 1)];
      if (d && Math.hypot(d.x - x, d.z - z) < r) return d;
    }
    return null;
  }

  nearestStation(x: number, z: number): { x: number; z: number } | null {
    let best: { x: number; z: number } | null = null;
    let bd = Infinity;
    for (const [sx, sz] of this.ctx.data.map.spawns.lawStations) {
      const d = Math.hypot(sx - x, sz - z);
      if (d < bd) {
        bd = d;
        best = { x: sx, z: sz };
      }
    }
    return best;
  }

  private law(n: NPC): LawEnforcementAI | null {
    return n.brain instanceof LawEnforcementAI ? n.brain : null;
  }

  chaseCount(): number {
    let c = 0;
    for (const n of this.npcs) if (n.mode === 'chase' && !n.dead && !n.isDowned(this.ctx.now)) c++;
    return c;
  }

  chaseTypeCounts(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const n of this.npcs) if (n.mode === 'chase' && !n.dead) out[n.type] = (out[n.type] ?? 0) + 1;
    return out;
  }

  // ───────────────────────── 사건 ─────────────────────────

  panic(pos: THREE.Vector3, radius: number, exceptId: number): void {
    this.ctx.actors.query(pos.x, pos.z, radius, (a) => {
      if (!(a instanceof NPC) || a.id === exceptId) return;
      if (a.brain instanceof CitizenAI) a.brain.panic(pos, radius > 30);
    });
  }

  alertLaw(by: Actor, kind: 'chase' | 'curfew' = 'chase'): void {
    if (by instanceof NPC) {
      const l = this.law(by);
      l?.alert(kind);
      if (kind === 'chase') by.targetId = this.ctx.player.actor.id;
    }
    if (kind === 'chase') {
      // 근처 동료에게 호루라기
      this.ctx.actors.query(by.pos.x, by.pos.z, 30, (a) => {
        if (a instanceof NPC && a !== by) this.law(a)?.alert('chase');
      });
    }
  }

  /** 수배 증원 — 플레이어 시야 밖 길목에서 */
  spawnLaw(type: string, near: THREE.Vector3, mode: 'chase' | 'damo' | 'storm'): NPC | null {
    const ctx = this.ctx;
    const def = ctx.data.npc.types[type];
    if (!def) return null;
    const p = ctx.player.actor.pos;
    let spot: { x: number; z: number } | null = null;
    if (ctx.region && !ctx.region.inHanyang) spot = ctx.region.lawSpot(near, (x, z) => this.onScreen(_v.set(x, ctx.terrain.heightAt(x, z) + 1, z)), !!def.mounted);
    // 1) 가까운 포청·순라청
    if (!spot && ctx.region && !ctx.region.inHanyang) return null;
    for (const [sx, sz] of ctx.data.map.spawns.lawStations) {
      const d = Math.hypot(sx - p.x, sz - p.z);
      if (d > 45 && d < 130 && !this.onScreen(_v.set(sx, ctx.terrain.heightAt(sx, sz), sz)) && rng.chance(0.5)) {
        spot = { x: sx, z: sz };
        break;
      }
    }
    // 2) 수색 지점 주변 길 위
    if (!spot) {
      const pts = ctx.world.wanderPoints;
      for (let i = 0; i < 40; i++) {
        const c = pts[rng.int(0, pts.length - 1)];
        const d = Math.hypot(c.x - p.x, c.z - p.z);
        const dn = Math.hypot(c.x - near.x, c.z - near.z);
        if (d < 50 || d > 120 || dn > 140) continue;
        if (!ctx.nav.walkable(c.x, c.z, !!def.mounted)) continue;
        if (this.onScreen(_v.set(c.x, ctx.terrain.heightAt(c.x, c.z), c.z))) continue;
        spot = c;
        break;
      }
    }
    if (!spot) return null;
    const n = this.spawn(type, spot.x, spot.z, mode === 'chase' ? 'chase' : mode);
    if (!n) return null;
    n.keepUntil = ctx.now + 40;
    n.yaw = Math.atan2(p.x - spot.x, p.z - spot.z);
    return n;
  }

  sendDamo(zone: HideZone): void {
    const ctx = this.ctx;
    let damo: NPC | null = null;
    for (const n of this.npcs) {
      if (n.def2.canEnterAnchae && n.faction === 'law' && !n.dead && !n.isDowned(ctx.now) && n.distToPlayer() < 120) {
        damo = n;
        break;
      }
    }
    if (!damo) {
      const g = zone.gate;
      damo = this.spawnLaw('damo', _v.set(g.x, 0, g.z), 'damo');
      if (!damo) {
        // 길이 막히면 대문 근처에서 등장
        const w = ctx.nav.nearestWalkable(g.x + 18, g.z + 18, 10);
        if (w) damo = this.spawn('damo', w.x, w.z, 'damo');
      }
    }
    if (!damo) return;
    damo.mode = 'damo';
    this.law(damo)?.sendToHide(zone, true, false);
    damo.bark('damo', 2.4);
  }

  stormHideZone(zone: HideZone): void {
    for (const n of this.npcs) {
      if (n.faction !== 'law' || n.dead || n.distToPlayer() > 90) continue;
      const l = this.law(n);
      if (l && (l.state === 'gate' || l.state === 'search' || l.state === 'chase')) l.sendToHide(zone, true, true);
    }
  }

  releaseChase(immediate = false): void {
    for (const n of [...this.npcs]) {
      if (n.faction !== 'law') continue;
      if (immediate && (n.mode === 'chase' || n.mode === 'damo' || n.mode === 'storm' || n.mode === 'return')) {
        this.despawn(n);
        continue;
      }
      this.law(n)?.release();
    }
  }

  private maybeDropWeapon(n: NPC): void {
    const ctx = this.ctx;
    const w = n.weapon;
    if (!w || !w.playerUsable || w.slot <= 1) return;
    const chance = w.category === 'gun' ? 0.7 : w.category === 'bow' ? 0.5 : 0.35;
    if (!rng.chance(chance)) return;
    const marker = ctx.assets.create('prop_pickup');
    const y = ctx.world.surfaceY(n.pos.x, n.pos.z, n.pos.y + 1);
    marker.position.set(n.pos.x + 0.6, y, n.pos.z);
    if (w.asset) {
      const wm = ctx.assets.create(w.asset);
      wm.rotation.set(Math.PI / 2, 0, 0.4);
      wm.position.set(0, 0.25, 0);
      marker.add(wm);
    }
    ctx.world.dynamicRoot.add(marker);
    ctx.world.addInteractable({
      kind: 'pickup', x: marker.position.x, y, z: marker.position.z, radius: 1.5, label: '병기 줍기', enabled: true, ref: w.id,
      ammo: w.ranged ? Math.ceil(w.ranged.ammoStart / 2) : 0, marker,
    });
    n.weapon = null;
    n.dropRig();
    if (n.lod === 0) {
      n.lod = 1;
      n.setLod(0);
    }
  }

  /** 디버그 생성 */
  spawnDebug(type: string): void {
    const ctx = this.ctx;
    const p = ctx.player.actor;
    const def = ctx.data.npc.types[type];
    if (!def) return;
    const fx = p.pos.x + Math.sin(p.yaw) * 6, fz = p.pos.z + Math.cos(p.yaw) * 6;
    const w = ctx.nav.nearestWalkable(fx, fz, 8, !!def.mounted) ?? { x: fx, z: fz };
    const mode: NpcMode = def.faction === 'law' ? (ctx.wanted.level > 0 ? 'chase' : 'patrol') : 'ambient';
    const n = this.spawn(type, w.x, w.z, mode);
    if (!n) return;
    n.keepUntil = ctx.now + 120;
    n.yaw = Math.atan2(p.pos.x - w.x, p.pos.z - w.z);
    if (mode === 'patrol') {
      n.route = [[w.x, w.z], [w.x + 12, w.z], [w.x + 12, w.z + 12], [w.x, w.z + 12]];
    }
    if (n.brain instanceof CitizenAI) n.brain.pickWander();
  }

  // ───────────────────────── 주기 갱신 ─────────────────────────

  private refreshPatrols(force = false): void {
    const ctx = this.ctx;
    const want: 'day' | 'night' = ctx.time.curfew || ctx.time.phase === 'evening' ? 'night' : 'day';
    if (!force && want === this.patrolSet) return;
    this.patrolSet = want;
    for (const n of [...this.npcs]) {
      if (n.mode === 'patrol' && n.persistent) {
        n.persistent = false;
        this.law(n)?.release();
        n.mode = 'return';
      }
    }
    const defs = want === 'day' ? ctx.data.map.patrols.day : ctx.data.map.patrols.night;
    for (const pd of defs) {
      for (let i = 0; i < pd.count; i++) {
        const start = pd.route[(i * 2) % pd.route.length];
        const n = this.spawn(pd.type, start[0] + i * 1.3, start[1], 'patrol');
        if (!n) continue;
        n.persistent = true;
        n.route = pd.route.map((r) => [r[0], r[1]] as [number, number]);
        n.routeI = (i * 2 + 1) % pd.route.length;
      }
    }
  }

  private ambientTarget(phase: DayPhase): number {
    const r = this.ctx.region;
    if (r && !r.inHanyang) return r.ambientTarget();
    return Math.round(this.ctx.data.npc.population.byPhase[phase] * POP_SCALE * this.ctx.seasons.popMul);
  }

  private spawnAmbient(): void {
    const ctx = this.ctx;
    if (ctx.region && !ctx.region.inHanyang) {
      const s = ctx.region.ambientSpawn((x, z) => this.onScreen(_v.set(x, ctx.terrain.heightAt(x, z) + 0.5, z)));
      if (!s) return;
      const n = this.spawn(s.type, s.x, s.z, 'ambient');
      if (n && n.brain instanceof CitizenAI) {
        n.brain.pickWander();
        if (!(ctx.time.curfew || ctx.time.night01 > 0.6) && rng.chance(0.35)) this.spawnCompanions(n, s.type, s.x, s.z, null);
      }
      return;
    }
    const phase = ctx.time.phase;
    // 낮엔 일부가 동네 곳곳(우물가·그늘·모퉁이·문간)에 무리 지어 머묾
    if (phase !== 'curfew' && phase !== 'evening' && rng.chance(0.42) && this.spawnHangout()) return;
    const weights = ctx.data.npc.spawnWeights[phase];
    const type = rng.weighted(weights);
    if (!type) return;
    const p = ctx.player.actor.pos;
    const radius = ctx.data.npc.population.radius;
    const night = ctx.time.curfew;
    for (let i = 0; i < 12; i++) {
      const roll = rng.next();
      const useDoor = roll < (night ? 0.2 : 0.35);
      const onRoad = !useDoor && !night && roll < 0.8;
      const c = useDoor ? this.randomDoorNear(p.x, p.z, radius) : onRoad ? this.randomRoadPoint(p.x, p.z) : ctx.world.wanderPoints[rng.int(0, ctx.world.wanderPoints.length - 1)];
      if (!c) continue;
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d < 22 || d > radius) continue;
      // 플레이어 가까이(110m 안) 우선 — 먼 곳은 일부만
      if (d > 95 && !rng.chance(0.25)) continue;
      // 화면 안에선 집 문간에서 나오는 사람만 (허공에서 튀어나오지 않게)
      if (d < 90 && !(useDoor && d > 28) && !(onRoad && d > 60) && this.onScreen(_v.set(c.x, ctx.terrain.heightAt(c.x, c.z) + 1, c.z))) continue;
      if (!ctx.nav.walkable(c.x, c.z)) continue;
      const n = this.spawn(type, c.x, c.z, 'ambient');
      if (!n || !(n.brain instanceof CitizenAI)) return;
      n.brain.pickWander();
      // 낮엔 둘셋이 어울려 다니는 무리
      if (!night && rng.chance(0.38)) this.spawnCompanions(n, type, c.x, c.z, weights);
      return;
    }
  }

  /** 모여 머무는 자리 하나를 골라 1~4명을 앉히거나 세움 */
  private spawnHangout(): boolean {
    const ctx = this.ctx;
    const hs = ctx.world.hangouts;
    if (!hs.length) return false;
    const p = ctx.player.actor.pos;
    const now = ctx.now;
    const cand: (typeof hs)[number][] = [];
    for (const h of hs) {
      if (h.until > now) continue;
      const d = Math.hypot(h.x - p.x, h.z - p.z);
      if (d < 24 || d > 150) continue;
      cand.push(h);
    }
    for (let tries = 0; tries < 6 && cand.length; tries++) {
      const h = cand[rng.int(0, cand.length - 1)];
      const d = Math.hypot(h.x - p.x, h.z - p.z);
      if (d < 85 && this.onScreen(_v.set(h.x, ctx.terrain.heightAt(h.x, h.z) + 1, h.z))) continue;
      const spec = HANGOUT[h.kind];
      const count = rng.int(spec.n[0], spec.n[1]);
      h.until = now + 240;
      for (let i = 0; i < count; i++) {
        let x: number, z: number, fx: number, fz: number;
        if (h.kind === 'well' || h.kind === 'shade') {
          // 우물·나무를 빙 둘러: 우물은 안쪽을, 그늘은 바깥을 봄
          const base = Math.atan2(h.x - h.fx, h.z - h.fz);
          const a = base + (i - (count - 1) / 2) * 0.75;
          const rad = h.kind === 'well' ? 1.6 : 2.3;
          x = h.fx + Math.sin(a) * rad;
          z = h.fz + Math.cos(a) * rad;
          fx = h.kind === 'well' ? h.fx : x + Math.sin(a) * 3;
          fz = h.kind === 'well' ? h.fz : z + Math.cos(a) * 3;
        } else if (h.kind === 'corner') {
          // 둥글게 서서 이야기
          const a = (i / count) * Math.PI * 2 + rng.range(-0.3, 0.3);
          x = h.x + Math.sin(a) * 0.85;
          z = h.z + Math.cos(a) * 0.85;
          fx = h.x;
          fz = h.z;
        } else {
          // 문간·골목·다리: 나란히
          const dx = h.fx - h.x, dz = h.fz - h.z, l = Math.hypot(dx, dz) || 1;
          x = h.x + (-dz / l) * (i - (count - 1) / 2) * 0.9;
          z = h.z + (dx / l) * (i - (count - 1) / 2) * 0.9;
          fx = x + dx;
          fz = z + dz;
          if (count > 1 && rng.chance(0.5)) {
            fx = h.x;
            fz = h.z;
          }
        }
        if (!ctx.nav.walkable(x, z)) continue;
        const type = rng.weighted(spec.types) ?? 'sangmin_m';
        const n = this.spawn(type, x, z, 'ambient');
        if (!n || !(n.brain instanceof CitizenAI)) continue;
        const pose = count > 1 && rng.chance(spec.talk) ? 'talk' : rng.pick(spec.poses);
        n.brain.linger(pose, rng.range(45, 160), fx, fz);
      }
      return true;
    }
    return false;
  }

  /** 일행 1~2명을 붙여 함께 다니게 함 */
  private spawnCompanions(leader: NPC, type: string, x: number, z: number, weights: Record<string, number> | null): void {
    const ctx = this.ctx;
    const extra = rng.chance(0.3) ? 2 : 1;
    const kin = rng.chance(0.6) || !weights ? type : (rng.weighted(weights) ?? type);
    for (let k = 0; k < extra; k++) {
      const w = ctx.nav.nearestWalkable(x + rng.range(-1.6, 1.6), z + rng.range(-1.6, 1.6), 3);
      if (!w) break;
      const m = this.spawn(kin, w.x, w.z, 'ambient');
      if (m && m.brain instanceof CitizenAI) {
        m.brain.leader = leader;
        m.brain.pickWander();
      }
    }
  }

  /** 플레이어 둘레 25~110m 안의 큰길 위 한 점 (넓은 길일수록 잘 뽑힘) */
  private randomRoadPoint(px: number, pz: number): { x: number; z: number } | null {
    const roads = this.ctx.data.map.roads;
    for (let tries = 0; tries < 6; tries++) {
      const ang = rng.next() * Math.PI * 2;
      const dist = rng.range(25, 110);
      const qx = px + Math.sin(ang) * dist, qz = pz + Math.cos(ang) * dist;
      let best: { x: number; z: number; w: number } | null = null;
      let bd = 1e9;
      for (const r of roads) {
        for (let i = 0; i < r.points.length - 1; i++) {
          const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
          const q = pointSegDist(qx, qz, ax, az, bx, bz);
          // 넓은 길일수록 사람이 몰림
          const score = q.d - r.width * 1.6;
          if (score < bd) {
            bd = score;
            best = { x: ax + (bx - ax) * q.t, z: az + (bz - az) * q.t, w: r.width };
          }
        }
      }
      if (!best || bd > 30) continue;
      const lat = Math.max(0.5, best.w / 2 - 2);
      return { x: best.x + rng.range(-lat, lat), z: best.z + rng.range(-lat, lat) };
    }
    return null;
  }

  private updateMerchants(): void {
    const ctx = this.ctx;
    if (!ctx.world.marketOpen) return;
    const p = ctx.player.actor.pos;
    ctx.world.stalls.forEach((s, i) => {
      if (!s.merchant || this.stallMerchant.has(i)) return;
      const d = Math.hypot(s.x - p.x, s.z - p.z);
      if (d > 140) return;
      // 가까운 좌판은 화면 밖일 때만 상인을 세움 (눈앞에서 튀어나오지 않게)
      if (d < 18 && this.onScreen(_v.set(s.mx, ctx.terrain.heightAt(s.mx, s.mz) + 1, s.mz))) return;
      const prop = ctx.world.propById(s.propId);
      if (prop && (!prop.alive || prop.hidden)) return;
      const n = this.spawn('merchant', s.mx, s.mz, 'merchant');
      if (!n) return;
      n.stallIndex = i;
      n.yaw = s.yaw;
      this.stallMerchant.set(i, n.id);
    });
  }

  update(dt: number): void {
    const ctx = this.ctx;
    const now = ctx.now;
    const player = ctx.player.actor;
    const lodCfg = ctx.data.npc.lod;
    ctx.nav.beginFrame();

    // 인구 관리
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      let ambient = 0;
      for (const n of this.npcs) if (n.mode === 'ambient') ambient++;
      const target = this.ambientTarget(ctx.time.phase);
      this.spawnT = ambient < target * 0.7 ? 0.1 : 0.3;
      if (ambient < target) this.spawnAmbient();
      this.refreshPatrols();
    }
    this.merchantT -= dt;
    if (this.merchantT <= 0) {
      this.merchantT = 1.5;
      this.updateMerchants();
    }

    // LOD 결정 (거리순 상위만 근거리 리그)
    const radius = ctx.data.npc.population.radius;
    const sorted = this.npcs.map((n) => ({ n, d: n.distToPlayer() }));
    sorted.sort((a, b) => a.d - b.d);
    let nearCount = 0, spent = 0;
    this.counts = { near: 0, mid: 0, far: 0 };
    this.corpseT -= dt;
    const checkCorpse = this.corpseT <= 0;
    if (checkCorpse) this.corpseT = 2;
    for (const { n, d } of sorted) {
      // 디스폰
      if (!n.persistent && now > n.keepUntil) {
        const far = d > radius + 40;
        const deadOld = n.dead && now - n.lastHitTime > 60 && d > 30;
        if ((far && n.mode !== 'chase' && n.mode !== 'damo') || (checkCorpse && deadOld && !this.onScreen(n.pos))) {
          this.despawn(n);
          continue;
        }
        if (far && n.mode === 'chase' && d > 260) {
          this.despawn(n);
          continue;
        }
      }
      let lod: Lod;
      const h = lodCfg.hysteresis;
      if (d < lodCfg.near - (n.lod === 0 ? -h : 0) && nearCount < MAX_NEAR_RIGS) lod = 0;
      else if (d < lodCfg.mid + (n.lod <= 1 ? h : 0)) lod = 1;
      else lod = 2;
      // 정밀한 몸을 새로 만드는 데 쓰는 시간을 프레임마다 묶어 둠 (여럿이 한꺼번에 다가와도 끊기지 않게). 코앞이면 바로
      if (lod === 0 && n.lod !== 0) {
        if (d > 9 && spent > RIG_MS) lod = n.lod === 2 && d < lodCfg.mid ? 1 : n.lod;
        else {
          const t = performance.now();
          n.setLod(0);
          spent += performance.now() - t;
        }
      }
      if (lod === 0) nearCount++;
      n.setLod(lod);
      this.counts[lod === 0 ? 'near' : lod === 1 ? 'mid' : 'far']++;
    }

    // 사고·이동
    this.impostors.begin();
    for (const n of [...this.npcs]) {
      if (n.removed) continue;
      const tick = n.lod === 0 ? 0.1 : n.lod === 1 ? 1 / lodCfg.midTickHz : 1 / lodCfg.farTickHz;
      n.thinkT -= dt;
      if (n.thinkT <= 0) {
        const step = tick - n.thinkT;
        n.thinkT = tick;
        n.brain.think(step);
        if (n.removed) continue;
        if (n.lod === 2) n.integrate(step);
      }
      if (n.lod < 2) n.integrate(dt);
      if (n.lod === 0) n.updateRig(dt);
      else if (n.lod === 1) {
        const id = n.def2.impostor;
        if (id) this.impostors.push(id, n.pos.x, n.pos.y, n.pos.z, n.yaw, n.isDowned(now));
      }
      // 쓰러진 자의 엽전 챙기기
      if (!n.looted && n.money > 0 && n.isDowned(now) && n.lod === 0 && !player.dead && !player.hidden) {
        if (Math.hypot(n.pos.x - player.pos.x, n.pos.z - player.pos.z) < 1.3) {
          n.looted = true;
          ctx.player.addMoney(n.money);
          ctx.hud.hint(`엽전 ${n.money}푼을 챙겼다`, 1.4);
          if (ctx.zones.insideWall(n.pos.z)) ctx.wanted.reportCrime('theft', n.pos.clone(), { victim: n });
        }
      }
    }
    this.impostors.end();
  }

  /** HUD 미니맵 표식 */
  blips(out: HudBlip[]): void {
    const ctx = this.ctx;
    const p = ctx.player.actor.pos;
    const wanted = ctx.wanted.level > 0;
    for (const n of this.npcs) {
      if (n.dead) continue;
      const d = Math.hypot(n.pos.x - p.x, n.pos.z - p.z);
      if (d > 130) continue;
      const def = n.def2;
      let kind: BlipKind | null = null;
      if (def.faction === 'law') {
        if (def.role === 'damo') kind = 'damo';
        else if (def.role === 'cavalry') kind = 'cavalry';
        else if (def.army) kind = 'army';
        else kind = 'law';
      } else if (def.faction === 'bounty') kind = 'bounty';
      else if (def.faction === 'byeolgam' || def.faction === 'geomgye') kind = n.targetId === ctx.player.actor.id || d < 40 ? 'gang' : null;
      else if (n.mode === 'merchant') kind = d < 60 ? 'merchant' : null;
      else if (n.targetId === ctx.player.actor.id) kind = 'citizen';
      if (!kind) continue;
      const blip: HudBlip = { x: n.pos.x, z: n.pos.z, kind, yaw: n.yaw, alert: n.seesPlayer && def.faction === 'law' };
      if (def.faction === 'law' && (wanted || ctx.time.curfew) && !n.isDowned(ctx.now)) {
        blip.cone = Math.min(40, def.sight * (ctx.time.night01 > 0.5 ? 0.6 : 1));
        blip.coneHalf = (62 * Math.PI) / 180;
      }
      out.push(blip);
    }
  }

  /** 에셋 제공자 교체 → 근거리 리그 다시 만들기 */
  refreshAssets(): void {
    this.impostors.reset();
    for (const n of this.npcs) {
      if (n.lod === 0) {
        n.dropRig();
        n.lod = 1;
        n.setLod(0);
      }
    }
  }

  /** 시간 점프 등으로 군중 초기화 */
  resetAmbient(): void {
    for (const n of [...this.npcs]) if (!n.persistent && n.mode !== 'chase') this.despawn(n);
    this.stallMerchant.clear();
  }
}
