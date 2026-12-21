import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { MountRig, RigLocomotion } from '../engine/assets/IAssetProvider';
import type { HudVehicle } from '../ui/HudTypes';
import { clamp, damp, dampAngle, yawTo } from '../core/MathUtil';
import { rng } from '../core/Random';
import type { NPC } from '../ai/NPC';
import { CitizenAI } from '../ai/CitizenAI';
import type { InteractOffer } from './PlayerController';
import { G, NO_TERRAIN, WORLD_SOLID } from '../engine/PhysicsWorld';
import { HY_HALF } from '../world/HanyangScale';

export type VehicleKind = 'horse' | 'oxcart' | 'boat' | 'gama';

const ASSET: Record<VehicleKind, string> = { horse: 'veh_horse', oxcart: 'veh_oxcart', boat: 'veh_boat', gama: 'veh_gama_carried' };
const NAME: Record<VehicleKind, [string, string]> = { horse: ['말', '마'], oxcart: ['달구지', '우차'], boat: ['나룻배', '도선'], gama: ['사인교 가마', '교'] };
const RIDER: Record<VehicleKind, RigLocomotion> = { horse: 'mounted', oxcart: 'drive', boat: 'row', gama: 'sit' };
const THEFT: Record<VehicleKind, string> = { horse: 'horse_theft', oxcart: 'cart_theft', boat: 'boat_theft', gama: 'gama_assault' };
/** 강물 흐름 (서쪽, m/s) */
const CURRENT = -0.55;

const _v = new THREE.Vector3();
const _o = new THREE.Vector3();
const _fwd = new THREE.Vector3();

export class Vehicle {
  readonly rig: MountRig;
  readonly pos = new THREE.Vector3();
  yaw: number;
  speed = 0;
  maxSpeed: number;
  halfL: number;
  halfW: number;
  stamina = 1;
  cargo = 0;
  readonly maxCargo: number;
  private cargoObjs: THREE.Object3D[] = [];
  /** 주인 없이 세워 둔 자리 */
  readonly home: { x: number; z: number; yaw: number };
  owned = false;
  idleT = 0;
  driverNpc: NPC | null = null;
  /** 가마 행차·가마꾼 대기 */
  bearers = true;
  route: [number, number][] | null = null;
  routeI = 0;
  routeLoop = false;
  procession = false;
  stand = false;
  law = false;
  /** M3: 경로를 스스로 따라가는 탈것 (세곡 행렬 수레) */
  scripted = false;
  scriptSpeed = 1.3;
  /** M3: 세곡 수레 — 몰면 세곡 약탈 */
  convoy = false;
  onSeized: (() => void) | null = null;
  label: string;
  visible = true;
  bob = rng.next() * 10;

  /** M4: 훔치면 걸리는 죄 (지정 시) */
  crime: string | null = null;
  /** M4: 지역 탈것 (조랑말·떼배·조운선) 에셋 */
  readonly asset: string;

  constructor(private ctx: GameContext, readonly kind: VehicleKind, x: number, z: number, yaw: number, label?: string, asset?: string) {
    this.asset = asset && ctx.assets.entry(asset) ? asset : ASSET[kind];
    this.rig = ctx.assets.createMount(this.asset);
    const ud = this.rig.root.userData as { maxSpeed?: number; length?: number; width?: number; cargoSlots?: unknown[] };
    this.maxSpeed = ud.maxSpeed ?? (kind === 'horse' ? 13 : kind === 'oxcart' ? 3.6 : kind === 'boat' ? 3.2 : 2.4);
    this.halfL = (ud.length ?? (kind === 'horse' ? 2.4 : kind === 'oxcart' ? 5.3 : kind === 'boat' ? 6 : 3)) / 2;
    this.halfW = (ud.width ?? 1.2) / 2;
    this.maxCargo = kind === 'oxcart' ? (ud.cargoSlots?.length ?? 6) : 0;
    this.yaw = yaw;
    this.home = { x, z, yaw };
    this.label = label ?? NAME[kind][0];
    this.pos.set(x, this.groundY(x, z), z);
    ctx.scene.add(this.rig.root);
    this.syncRig(0);
  }

  get name(): string {
    return NAME[this.kind][0];
  }

  groundY(x: number, z: number): number {
    const ctx = this.ctx;
    if (this.kind === 'boat') return ctx.terrain.waterAt(x, z) ?? ctx.terrain.heightAt(x, z);
    return ctx.world.surfaceY(x, z, this.pos.y + 1.2);
  }

  syncRig(dt: number): void {
    const r = this.rig.root;
    let y = this.pos.y;
    if (this.kind === 'boat') {
      this.bob += dt;
      y += Math.sin(this.bob * 1.3) * 0.05;
      r.rotation.z = Math.sin(this.bob * 0.9) * 0.025;
    }
    r.position.set(this.pos.x, y, this.pos.z);
    r.rotation.y = this.yaw;
    if (dt > 0) this.rig.update(dt, this.speed);
  }

  saddleWorld(out: THREE.Vector3): THREE.Vector3 {
    this.rig.root.updateMatrixWorld(true);
    return this.rig.saddle.getWorldPosition(out);
  }

  addCargo(n: number): void {
    const ud = this.rig.root.userData as { cargoRoot?: THREE.Object3D; cargoSlots?: [number, number, number][] };
    for (let i = 0; i < n && this.cargo < this.maxCargo; i++) {
      const slot = ud.cargoSlots?.[this.cargo];
      if (ud.cargoRoot && slot) {
        const sack = this.ctx.assets.create('prop_cargo_sack');
        sack.position.set(slot[0], slot[1], slot[2]);
        ud.cargoRoot.add(sack);
        this.cargoObjs.push(sack);
      }
      this.cargo++;
    }
  }

  removeCargo(n: number): void {
    for (let i = 0; i < n && this.cargo > 0; i++) {
      this.cargo--;
      this.cargoObjs.pop()?.removeFromParent();
    }
  }

  setBearers(v: boolean): void {
    this.bearers = v;
    const ud = this.rig.root.userData as { setBearersVisible?: (b: boolean) => void };
    ud.setBearersVisible?.(v);
  }

  dispose(): void {
    this.rig.root.removeFromParent();
    this.rig.dispose();
  }
}

/**
 * 탈것 — 말·달구지·나룻배 타기와 탈취(F), 양반 가마 대절과 가마 행차 습격, 달구지 짐.
 */
export class VehicleSystem {
  readonly list: Vehicle[] = [];
  active: Vehicle | null = null;
  private gamaDest: { name: string; x: number; z: number } | null = null;
  private bumpT = 0;
  private runoverCd = 0;

  constructor(private ctx: GameContext) {}

  get kind(): VehicleKind | null {
    return this.active?.kind ?? null;
  }

  init(): void {
    const ctx = this.ctx;
    const m2 = ctx.data.map.m2;
    for (const v of m2.vehicles) {
      const veh = this.add(v.type, v.x, v.z, v.yaw, v.label);
      veh.law = !!v.law;
    }
    for (const s of m2.gamaStands) {
      const g = this.add('gama', s.x, s.z, s.yaw, s.label);
      g.stand = true;
    }
    // 운종가 가마 행차 (가마꾼 넷이 메고 동서로 오감)
    const pr = m2.gamaProcession;
    for (let i = 0; i < pr.count; i++) {
      const [sx, sz] = pr.route[0];
      const g = this.add('gama', sx + i * 30, sz, Math.PI / 2, '양반 가마 행차');
      g.procession = true;
      g.route = pr.route.map((p) => [p[0], p[1]] as [number, number]);
      g.routeI = 1;
      g.routeLoop = true;
    }
    ctx.player.providers.push((p) => this.gamaOffer(p));
  }

  remove(v: Vehicle): void {
    if (this.active === v) this.exit(true);
    const i = this.list.indexOf(v);
    if (i >= 0) this.list.splice(i, 1);
    v.dispose();
  }

  add(kind: VehicleKind, x: number, z: number, yaw: number, label?: string, asset?: string): Vehicle {
    const v = new Vehicle(this.ctx, kind, x, z, yaw, label, asset);
    this.list.push(v);
    return v;
  }

  nearestCart(pos: THREE.Vector3, r: number): Vehicle | null {
    let best: Vehicle | null = null;
    let bd = r;
    for (const v of this.list) {
      if (v.kind !== 'oxcart') continue;
      const d = Math.hypot(v.pos.x - pos.x, v.pos.z - pos.z);
      if (d < bd) {
        bd = d;
        best = v;
      }
    }
    return best;
  }

  private nearest(pos: THREE.Vector3, r: number, filter?: (v: Vehicle) => boolean): { v: Vehicle; d: number } | null {
    let best: Vehicle | null = null;
    let bd = r;
    for (const v of this.list) {
      if (filter && !filter(v)) continue;
      // 차체 길이를 고려한 거리 (긴 축 방향 선분)
      const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
      const dx = pos.x - v.pos.x, dz = pos.z - v.pos.z;
      const t = clamp(dx * fx + dz * fz, -v.halfL * 0.8, v.halfL * 0.8);
      const d = Math.hypot(dx - fx * t, dz - fz * t) - v.halfW;
      if (d < bd && Math.abs(pos.y - v.pos.y) < 3) {
        bd = d;
        best = v;
      }
    }
    return best ? { v: best, d: Math.max(0, bd) } : null;
  }

  // ───────────────────────── 타기·내리기 ─────────────────────────

  nearbyPrompt(): { key: string; text: string; detail?: string } | null {
    const ctx = this.ctx;
    if (this.active) return null;
    const n = this.nearest(ctx.player.actor.pos, 2.6, (v) => v.kind !== 'gama');
    if (!n) return null;
    const v = n.v;
    if (v.kind === 'boat' && !ctx.terrain.waterAt(v.pos.x, v.pos.z)) return null;
    const verb = v.kind === 'horse' ? '말에 오르기' : v.kind === 'oxcart' ? '달구지 몰기' : '나룻배 젓기';
    return { key: 'F', text: verb, detail: v.convoy ? '세곡 수레 — 빼앗으면 곧바로 4성' : v.owned ? '내 탈것' : v.driverNpc ? '몰던 사람을 끌어내린다 — 탈취' : v.law ? '포도청 군마 — 훔치면 큰 죄' : `${v.label} — 남의 것 (들키면 죄)` };
  }

  /** F 키 */
  tryEnter(): boolean {
    const ctx = this.ctx;
    if (this.active) return false;
    const p = ctx.player;
    if (p.actor.hidden || p.actor.bound || p.hanging || p.traversing) return false;
    const n = this.nearest(p.actor.pos, 2.6, (v) => v.kind !== 'gama' && !(v.kind === 'boat' && ctx.terrain.frozen));
    if (!n) return false;
    const v = n.v;
    if (v.kind === 'boat' && !ctx.terrain.waterAt(v.pos.x, v.pos.z)) return false;
    this.enter(v);
    return true;
  }

  enter(v: Vehicle, quiet = false): void {
    const ctx = this.ctx;
    const p = ctx.player;
    const a = p.actor;
    // 탈취
    if (v.convoy) {
      v.scripted = false;
      v.route = null;
      const cb = v.onSeized;
      v.onSeized = null;
      v.convoy = false;
      v.owned = true;
      cb?.();
    } else if (v.driverNpc) {
      const d = v.driverNpc;
      this.dismountNpc(v);
      ctx.wanted.reportCrime(THEFT[v.kind], a.pos.clone(), { victim: d });
      d.brain.onHurt?.(a);
    } else if (!v.owned && !quiet) {
      ctx.wanted.reportCrime(v.crime ?? (v.law ? 'horse_theft' : THEFT[v.kind]), a.pos.clone());
    }
    v.owned = true;
    v.idleT = 0;
    v.visible = true;
    v.rig.root.visible = true;
    this.active = v;
    a.crouching = false;
    p.busy = false;
    const rig = a.rig;
    if (rig) {
      v.rig.saddle.add(rig.root);
      rig.root.position.set(0, 0, 0);
      rig.root.rotation.set(0, 0, 0);
    }
    ctx.audio.uiConfirm();
    if (v.kind === 'horse') ctx.audio.footstep('dirt', 1, v.pos);
    ctx.camera.yaw = v.yaw;
    ctx.bus.emit('player:vehicle', { kind: v.kind, on: true });
  }

  exit(force = false): void {
    const ctx = this.ctx;
    const v = this.active;
    if (!v) return;
    const p = ctx.player;
    const a = p.actor;
    if (!force && v.speed > 4) {
      ctx.hud.hint('너무 빨라서 내릴 수 없다 — Space로 세워라', 1.4);
      return;
    }
    this.active = null;
    if (v.kind === 'gama') {
      this.gamaDest = null;
      v.route = null;
      v.speed = 0;
    }
    if (a.rig) {
      ctx.scene.add(a.rig.root);
    }
    // 옆으로 내림 (오른쪽 → 왼쪽 → 뒤)
    const rx = -Math.cos(v.yaw), rz = Math.sin(v.yaw);
    let placed = false;
    for (const [ox, oz] of [[rx, rz], [-rx, -rz], [-Math.sin(v.yaw), -Math.cos(v.yaw)]]) {
      const back = ox === -Math.sin(v.yaw) ? v.halfL + 0.8 : v.halfW + 0.8;
      const x = v.pos.x + ox * back, z = v.pos.z + oz * back;
      if (v.kind === 'boat') {
        if (ctx.terrain.waterAt(x, z) !== null) continue;
      }
      if (ctx.nav.walkable(x, z) || force) {
        p.teleport(x, z);
        placed = true;
        break;
      }
    }
    if (!placed) {
      if (v.kind === 'boat') {
        // 물 위면 그냥 뛰어내림 (헤엄)
        p.teleport(v.pos.x + rx * (v.halfW + 0.8), v.pos.z + rz * (v.halfW + 0.8), v.pos.y - 0.6);
      } else p.teleport(v.pos.x + rx * (v.halfW + 0.8), v.pos.z + rz * (v.halfW + 0.8));
    }
    a.yaw = v.yaw;
    v.speed = 0;
    ctx.bus.emit('player:vehicle', { kind: v.kind, on: false });
  }

  private dismountNpc(v: Vehicle): void {
    const ctx = this.ctx;
    const d = v.driverNpc;
    if (!d) return;
    v.driverNpc = null;
    v.route = null;
    const rx = -Math.cos(v.yaw), rz = Math.sin(v.yaw);
    d.pos.set(v.pos.x - rx * (v.halfW + 0.9), ctx.world.surfaceY(v.pos.x, v.pos.z, v.pos.y + 1), v.pos.z - rz * (v.halfW + 0.9));
    d.locoOverride = null;
    d.persistent = false;
    d.keepUntil = ctx.now + 30;
    d.mode = 'ambient';
    const b = new CitizenAI(ctx, d);
    d.brain = b;
    d.onHurt = (f) => b.onHurt?.(f);
    d.downedUntil = ctx.now + 1.2;
    d.rig?.play('knockdown');
  }

  // ───────────────────────── 가마 ─────────────────────────

  private gamaOffer(pos: THREE.Vector3): InteractOffer | null {
    const ctx = this.ctx;
    if (this.active) return null;
    const n = this.nearest(pos, 2.2, (v) => v.kind === 'gama');
    if (!n) return null;
    const v = n.v;
    if (v.procession) {
      if (!v.bearers) return null;
      return {
        dist: n.d,
        prompt: { key: 'E', text: '가마 행차를 덮친다', detail: '가마꾼이 도망치고 곧바로 수배 (2성)' },
        run: () => this.assaultGama(v),
      };
    }
    if (!v.stand) return null;
    const fee = ctx.data.economy.vehicleHire.gama;
    const okLook = ctx.disguise.worn === 'yangban' || ctx.disguise.worn === 'byeolgam';
    return {
      dist: n.d,
      prompt: {
        key: 'E',
        text: `가마 타기 (${fee}푼)`,
        detail: !okLook ? '가마꾼: "상놈을 태울 순 없소" — 양반 차림이 필요하다' : ctx.wanted.level >= 2 ? '포졸이 쫓는 중엔 안 태운다' : '양반 행차는 검문도 피해 간다',
        disabled: !okLook || ctx.wanted.level >= 2 || ctx.player.money < fee,
      },
      run: () => void this.hireGama(v),
    };
  }

  private async hireGama(v: Vehicle): Promise<void> {
    const ctx = this.ctx;
    const p = ctx.player;
    const fee = ctx.data.economy.vehicleHire.gama;
    const okLook = ctx.disguise.worn === 'yangban' || ctx.disguise.worn === 'byeolgam';
    if (!okLook || ctx.wanted.level >= 2 || p.money < fee) {
      ctx.audio.uiDeny();
      return;
    }
    p.busy = true;
    ctx.input.exitLock();
    const dests = ctx.data.map.m2.gamaDestinations;
    const choice = await ctx.hud.openModal({
      title: '사인교 가마',
      hanja: '교',
      body: `가마꾼: "나으리, 어디로 모실깝쇼?" (삯 ${fee}푼 · F로 언제든 내린다)`,
      options: dests.map((d, i) => ({ id: String(i), label: d.name, detail: `약 ${Math.round(Math.hypot(d.x - v.pos.x, d.z - v.pos.z))}m` })),
      cancelLabel: '그만두기',
    });
    p.busy = false;
    if (choice === null) return;
    const dest = dests[Number(choice)];
    const path = ctx.nav.findPath(v.pos.x, v.pos.z, dest.x, dest.z, { wide: true, maxExpand: 60000 }) ?? ctx.nav.findPath(v.pos.x, v.pos.z, dest.x, dest.z, { maxExpand: 60000 });
    if (!path) {
      ctx.hud.hint('가마꾼: "그쪽은 가마가 못 들어갑니다요"', 2);
      return;
    }
    p.addMoney(-fee);
    ctx.audio.coin();
    v.route = [];
    for (let i = 0; i < path.length; i += 2) v.route.push([path[i], path[i + 1]]);
    v.routeI = 0;
    v.routeLoop = false;
    this.gamaDest = dest;
    this.enter(v, true);
    ctx.hud.notify(`${dest.name}(으)로 간다 — 양반 가마는 순라도 길을 비킨다`, 'info', 3);
  }

  private assaultGama(v: Vehicle): void {
    const ctx = this.ctx;
    const a = ctx.player.actor;
    v.setBearers(false);
    v.route = null;
    v.speed = 0;
    v.procession = false;
    // 가마꾼 넷 + 양반 도망
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    const rx = -Math.cos(v.yaw), rz = Math.sin(v.yaw);
    for (const [l, s] of [[1.6, 0.6], [1.6, -0.6], [-1.6, 0.6], [-1.6, -0.6]]) {
      const n = ctx.npcs.spawn('nobi', v.pos.x + fx * l + rx * s, v.pos.z + fz * l + rz * s, 'ambient');
      if (n) {
        n.keepUntil = ctx.now + 30;
        n.brain.onHurt?.(a);
      }
    }
    const yb = ctx.npcs.spawn('yangban', v.pos.x + rx * 1.4, v.pos.z + rz * 1.4, 'ambient');
    if (yb) {
      yb.keepUntil = ctx.now + 30;
      ctx.bus.emit('bark', { actorId: yb.id, text: '네 이놈! 감히 누구의 행차인 줄 알고!', duration: 2.6 });
      yb.brain.onHurt?.(a);
    }
    ctx.audio.scream(false, v.pos);
    const loot = rng.int(120, 380);
    ctx.player.addMoney(loot);
    ctx.audio.coin();
    ctx.hud.notify(`가마 안 전대를 털었다 — 엽전 ${loot}푼`, 'warn', 3);
    ctx.wanted.reportCrime('gama_assault', a.pos.clone(), { victim: yb ?? undefined });
    // 이후 행차 재개 (멀어지면)
    v.idleT = -240;
  }

  // ───────────────────────── 조종 ─────────────────────────

  /** PlayerController.update 대신 호출 (탑승 중) */
  updatePlayer(dt: number): void {
    const ctx = this.ctx;
    const v = this.active!;
    const p = ctx.player;
    const a = p.actor;
    const inp = ctx.input;
    const free = !ctx.hud.modalOpen && !ctx.hud.minigameOpen;
    if (a.dead || a.bound) {
      this.exit(true);
      return;
    }
    if (free && inp.pressed('KeyF')) {
      this.exit();
      if (!this.active) return;
    }
    if (v.kind === 'gama') this.driveGama(v, dt);
    else this.drive(v, dt, free);
    // 플레이어 위치 = 안장
    v.syncRig(dt);
    v.saddleWorld(_v);
    p.placeAt(_v.x, _v.y, _v.z);
    a.yaw = v.yaw;
    const loco = RIDER[v.kind];
    p.updateRigExternal(dt, loco, Math.abs(v.speed), true);
    p.prompt = v.kind === 'gama' ? { key: 'F', text: '가마에서 내리기', detail: this.gamaDest ? `${this.gamaDest.name}(으)로 가는 중` : undefined } : null;
    // 들이받기
    if (Math.abs(v.speed) > 4 && v.kind === 'horse') this.trample(v);
    if (Math.abs(v.speed) > 0.3 && v.kind === 'horse') this.smashProps(v);
    // 달구지·말: 관헌 눈앞에서 수배 중이면 그대로 추격
  }

  private drive(v: Vehicle, dt: number, free: boolean): void {
    const ctx = this.ctx;
    const inp = ctx.input;
    const w = free && inp.down('KeyW');
    const s = free && inp.down('KeyS');
    const steer = free ? (inp.down('KeyA') ? 1 : 0) - (inp.down('KeyD') ? 1 : 0) : 0;
    const brake = free && inp.down('Space');
    const sprint = free && inp.down('ShiftLeft') && v.kind === 'horse' && v.stamina > 0.05;
    let target = 0;
    let max = v.maxSpeed;
    if (v.kind === 'horse') max = sprint ? v.maxSpeed : 7;
    if (w) target = max;
    else if (s) target = v.kind === 'boat' ? -1.2 : -1.6;
    const acc = v.kind === 'horse' ? (sprint ? 5 : 3.5) : v.kind === 'oxcart' ? 1.1 : 0.9;
    if (brake) v.speed = damp(v.speed, 0, 6, dt);
    else if (target > v.speed) v.speed = Math.min(target, v.speed + acc * dt);
    else v.speed = Math.max(target, v.speed - (target === 0 ? acc * 0.9 : acc * 1.4) * dt);
    if (v.kind === 'horse') {
      v.stamina = clamp(v.stamina + (sprint && Math.abs(v.speed) > 8 ? -0.09 : 0.06) * dt, 0, 1);
    }
    // 방향 (느릴수록 잘 돎, 소·배는 느리게)
    const turnRate = v.kind === 'horse' ? 2.2 : v.kind === 'oxcart' ? 0.8 : 0.7;
    const sp = Math.abs(v.speed);
    const turnK = v.kind === 'boat' ? 0.35 + Math.min(1, sp / 1.5) * 0.65 : Math.min(1, sp / 1.2);
    v.yaw += steer * turnRate * turnK * dt * (v.speed < 0 ? -1 : 1);
    this.move(v, dt);
  }

  private driveGama(v: Vehicle, dt: number): void {
    const ctx = this.ctx;
    if (!v.route || v.routeI >= v.route.length) {
      v.speed = damp(v.speed, 0, 4, dt);
      if (this.gamaDest && v.speed < 0.2) {
        const d = this.gamaDest;
        this.gamaDest = null;
        ctx.hud.notify(`가마꾼: "${d.name}에 다 왔습니다요, 나으리"`, 'info', 3);
        this.exit(true);
        // 가마는 대기소로 돌아감
        v.idleT = 999;
      }
      return;
    }
    this.followRoute(v, dt, v.maxSpeed);
  }

  private followRoute(v: Vehicle, dt: number, speed: number): void {
    const r = v.route!;
    const [tx, tz] = r[v.routeI];
    const dx = tx - v.pos.x, dz = tz - v.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1.2) {
      v.routeI++;
      if (v.routeI >= r.length && v.routeLoop) {
        r.reverse();
        v.routeI = 1;
      }
      return;
    }
    v.yaw = dampAngle(v.yaw, Math.atan2(dx, dz), 3, dt);
    v.speed = damp(v.speed, speed, 2, dt);
    v.pos.x += Math.sin(v.yaw) * v.speed * dt;
    v.pos.z += Math.cos(v.yaw) * v.speed * dt;
    v.pos.y = damp(v.pos.y, v.groundY(v.pos.x, v.pos.z), 10, dt);
  }

  /** 지형·충돌을 고려한 이동 */
  private move(v: Vehicle, dt: number): void {
    const ctx = this.ctx;
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    let dx = fx * v.speed * dt, dz = fz * v.speed * dt;
    if (v.kind === 'boat') dx += CURRENT * dt;
    const dir = v.speed >= 0 ? 1 : -1;
    // 앞쪽 충돌 (가슴 높이 레이 두 줄)
    if (Math.abs(v.speed) > 0.05) {
      const look = v.halfL + Math.abs(v.speed) * dt + 0.25;
      _fwd.set(fx * dir, 0, fz * dir);
      let hit = false;
      // 달리는 말은 가벼운 물건(독·자루·좌판)을 부수고 지나감
      // 땅 위 탈것은 지형(비탈)을 벽으로 치지 않음 — 비탈은 아래 경사로 따로 봄
      const mask = (v.kind === 'horse' && Math.abs(v.speed) > 0.3 ? G.STATIC | G.GATE : WORLD_SOLID) | (v.kind === 'boat' ? 0 : NO_TERRAIN);
      for (const side of [-1, 0, 1]) {
        const rx = -Math.cos(v.yaw) * side * v.halfW * 0.8, rz = Math.sin(v.yaw) * side * v.halfW * 0.8;
        _o.set(v.pos.x + rx, v.pos.y + (v.kind === 'boat' ? 0.5 : 0.9), v.pos.z + rz);
        if (ctx.physics.rayDist(_o, _fwd, look, mask) < look) {
          hit = true;
          break;
        }
      }
      const nx = v.pos.x + fx * dir * look, nz = v.pos.z + fz * dir * look;
      if (v.kind === 'boat') {
        const wy = ctx.terrain.waterAt(nx, nz);
        if (wy === null || ctx.terrain.heightAt(nx, nz) > wy - 0.35) hit = true;
      } else {
        if (ctx.terrain.waterAt(nx, nz) !== null && ctx.terrain.heightAt(nx, nz) < (ctx.terrain.waterAt(nx, nz) ?? 0) - 0.6) hit = true;
        const gy = ctx.world.surfaceY(nx, nz, v.pos.y + 1.2);
        const tg = ctx.terrain.heightAt(nx, nz);
        if (gy - Math.max(v.pos.y, tg) > 0.7) hit = true; // 계단·담 턱 (땅보다 솟은 것)
        else if (tg - v.pos.y > look * 0.9) hit = true; // 너무 가파른 비탈
      }
      if (hit) {
        if (Math.abs(v.speed) > 5 && this.bumpT <= 0) {
          ctx.audio.breakWood(v.pos);
          ctx.camera.addShake(0.3);
          this.bumpT = 0.6;
        }
        v.speed = 0;
        dx = v.kind === 'boat' ? CURRENT * dt : 0;
        dz = 0;
        if (v.kind === 'boat') {
          const wy = ctx.terrain.waterAt(v.pos.x + dx, v.pos.z);
          if (wy === null || ctx.terrain.heightAt(v.pos.x + dx, v.pos.z) > wy - 0.35) dx = 0;
        }
      }
    }
    this.bumpT -= dt;
    v.pos.x += dx;
    v.pos.z += dz;
    const gy = v.groundY(v.pos.x, v.pos.z);
    v.pos.y = v.kind === 'boat' ? gy : damp(v.pos.y, gy, 12, dt);
  }

  /** 말 앞의 부서지는 물건을 깸 */
  private smashProps(v: Vehicle): void {
    const ctx = this.ctx;
    const dir = v.speed >= 0 ? 1 : -1;
    const fx = Math.sin(v.yaw) * dir, fz = Math.cos(v.yaw) * dir;
    const cx = v.pos.x + fx * v.halfL * 0.9, cz = v.pos.z + fz * v.halfL * 0.9;
    const auto = !!ctx.autoTravel?.active;
    ctx.world.propsNear(cx, cz, v.halfW + 0.3, (p) => {
      if (Math.abs(p.y - v.pos.y) > 1.6) return;
      ctx.combat.damageProp(p.id, 999, auto ? null : ctx.player.actor);
      ctx.camera.addShake(0.12);
      v.speed *= 0.93;
    });
  }

  private trample(v: Vehicle): void {
    const ctx = this.ctx;
    const now = ctx.now;
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    const cx = v.pos.x + fx * (v.halfL * 0.8), cz = v.pos.z + fz * (v.halfL * 0.8);
    ctx.actors.query(cx, cz, 1.3, (a) => {
      if (a.kind !== 'npc' || a.dead || a.isDowned(now)) return;
      const side = (a.pos.x - v.pos.x) * -Math.cos(v.yaw) + (a.pos.z - v.pos.z) * Math.sin(v.yaw) >= 0 ? 1 : -1;
      a.push.set(-Math.cos(v.yaw) * side * 6 + fx * 3, 0, Math.sin(v.yaw) * side * 6 + fz * 3);
      if (Math.abs(v.speed) > 8) {
        a.downedUntil = now + 2.5;
        a.hp = Math.max(1, a.hp - 25);
        a.rig?.play('knockdown');
        ctx.audio.hit('blunt', a.pos);
        if (this.runoverCd <= now) {
          this.runoverCd = now + 4;
          ctx.wanted.reportCrime(a.faction === 'law' ? 'assault_police' : 'assault_citizen', a.pos.clone(), { victim: a });
        }
      }
    });
  }

  // ───────────────────────── 매 프레임 (주인 없는·행차 탈것) ─────────────────────────

  update(dt: number): void {
    const ctx = this.ctx;
    const pp = ctx.player.actor.pos;
    for (const v of this.list) {
      if (v === this.active) continue;
      const d = Math.hypot(v.pos.x - pp.x, v.pos.z - pp.z);
      const vis = d < 260 && !(v.kind === 'boat' && ctx.terrain.frozen);
      if (vis !== v.visible) {
        v.visible = vis;
        v.rig.root.visible = vis;
      }
      // 가마 행차 이동
      if (v.procession && v.route && v.bearers) {
        this.followRoute(v, dt, 1.6);
      } else if (v.scripted && v.route && v.routeI < v.route.length) {
        this.followRoute(v, dt, v.scriptSpeed);
      } else if (v.kind === 'boat' && Math.abs(v.speed) > 0.01) {
        v.speed = damp(v.speed, 0, 1.2, dt);
        this.move(v, dt);
      } else if (Math.abs(v.speed) > 0.01) {
        v.speed = damp(v.speed, 0, 3, dt);
        this.move(v, dt);
      } else {
        v.speed = 0;
      }
      // 가마 행차가 습격당한 뒤 시간이 지나면 다시 행차
      if (!v.bearers && !v.stand) {
        v.idleT += dt;
        if (v.idleT > 0 && d > 120) {
          const pr = ctx.data.map.m2.gamaProcession;
          v.setBearers(true);
          v.procession = true;
          v.route = pr.route.map((p) => [p[0], p[1]] as [number, number]);
          v.routeI = 0;
          v.routeLoop = true;
          v.pos.set(pr.route[0][0], v.groundY(pr.route[0][0], pr.route[0][1]), pr.route[0][1]);
        }
      }
      // 세워 둔 탈것: 오래 방치되고 멀면 제자리로
      if (v.owned || (v.stand && v.idleT > 900)) {
        v.idleT += dt;
        if ((v.idleT > 300 && d > 150) || (v.stand && v.idleT > 999 && d > 60)) {
          v.owned = false;
          v.idleT = 0;
          v.pos.set(v.home.x, v.groundY(v.home.x, v.home.z), v.home.z);
          v.yaw = v.home.yaw;
          v.speed = 0;
          v.route = null;
        }
      }
      if (vis) v.syncRig(d < 90 ? dt : 0);
    }
  }

  hud(): HudVehicle | null {
    const v = this.active;
    if (!v) return null;
    const [name, hanja] = NAME[v.kind];
    const help =
      v.kind === 'horse' ? 'W/S 가속·감속 · A/D 방향 · Shift 질주 · Space 급정지 · F 내리기'
        : v.kind === 'oxcart' ? 'W/S 몰기 · A/D 방향 · Space 세우기 · F 내리기 · 쌀가마 곁에서 E로 싣기'
          : v.kind === 'boat' ? 'W/S 노 젓기 · A/D 방향 · 강물이 서쪽으로 흐른다 · F 뭍에서 내리기'
            : `가마꾼이 모신다 · F 내리기${this.gamaDest ? ` · ${this.gamaDest.name}행` : ''}`;
    return {
      kind: v.kind,
      name,
      hanja,
      speed: Math.abs(v.speed),
      maxSpeed: v.maxSpeed,
      stamina01: v.kind === 'horse' ? v.stamina : null,
      cargo: v.kind === 'oxcart' ? `쌀가마 ${v.cargo}/${v.maxCargo}` : null,
      help,
    };
  }

  /** 디버그: 플레이어 앞에 탈것 */
  spawnNear(kind: VehicleKind): void {
    const ctx = this.ctx;
    const a = ctx.player.actor;
    let x = a.pos.x + Math.sin(a.yaw) * 4, z = a.pos.z + Math.cos(a.yaw) * 4;
    if (kind === 'boat') {
      // 가장 가까운 강물
      const bank = ctx.data.map.terrain.river.bankZ;
      z = Math.max(z, bank + 18);
      x = clamp(x, -(HY_HALF - 30), HY_HALF - 30);
    }
    const v = this.add(kind, x, z, a.yaw);
    v.owned = true;
    ctx.hud.hint(`${NAME[kind][0]}을(를) 불러왔다 — F로 탄다`, 2);
    if (kind === 'boat') ctx.player.teleport(x, bankShore(ctx, x, z));
    void yawTo;
  }

  serialize(): null {
    return null;
  }
}

function bankShore(ctx: GameContext, x: number, z: number): number {
  for (let zz = z; zz > z - 40; zz -= 1) if (ctx.terrain.waterAt(x, zz) === null) return zz - 1;
  return z - 20;
}
