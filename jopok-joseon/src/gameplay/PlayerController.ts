import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { GameContext } from '../core/GameContext';
import type { WeaponDef } from '../core/types';
import type { HudWeaponSlot } from '../ui/HudTypes';
import type { RigLocomotion, RigState } from '../engine/assets/IAssetProvider';
import { G, WORLD_SOLID, groups } from '../engine/PhysicsWorld';
import { angleDiff, clamp, damp, dampAngle, lerp, yawTo } from '../core/MathUtil';
import { rng } from '../core/Random';
import { Actor, stanceOf } from './Actor';
import type { HideZone } from '../world/Zones';
import type { Interactable } from '../world/HanyangWorld';
import { handleInteract, interactPrompt } from './Interaction';

type Mode = 'normal' | 'hang' | 'traverse' | 'swim' | 'hidden';

/** M2: 시스템이 제공하는 동적 상호작용 (쓰러진 NPC 옷 벗기기, 뇌물 등) */
export interface InteractOffer {
  dist: number;
  prompt: { key: string; text: string; detail?: string; disabled?: boolean };
  run(): void;
}
export type InteractProvider = (pos: THREE.Vector3) => InteractOffer | null;

interface Traverse {
  kind: 'vault' | 'climb' | 'mantle';
  from: THREE.Vector3;
  to: THREE.Vector3;
  peak: number;
  t: number;
  dur: number;
}

const CAP_HALF = 0.5;
const CAP_R = 0.34;
const CAP_CENTER = CAP_HALF + CAP_R; // 발바닥 → 캡슐 중심
const GRAVITY = 20;
const JUMP_V = 7.4;
const HANG_REACH = 1.98;
const SAFE_FALL_V = 12;
const ROLL_REDUCTION = 0.7;
const HEAVY_HOLD = 0.28;

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _aim = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _e = new THREE.Euler();

/** 3인칭 플레이어 — 이동·점프·담 넘기·지붕 파쿠르·매달리기·낙법·전투·상호작용 */
export class PlayerController {
  readonly actor: Actor;
  collider!: RAPIER.Collider;
  private cc!: RAPIER.KinematicCharacterController;
  mode: Mode = 'normal';
  private vy = 0;
  grounded = true;
  private groundedT = 0;
  private airborneMaxFall = 0;
  private hVel = new THREE.Vector3();
  stamina = 100;
  staminaMax = 100;
  private staminaLock = 0;
  money = 150;
  owned = new Set<string>(['fist']);
  slotSel: Record<number, string> = { 1: 'fist' };
  ammo: Record<string, number> = {};
  activeSlot = 1;
  /** 조총 장전 상태 */
  private loaded = true;
  reloadT = 0;
  private fireCd = 0;
  private drawT = 0;
  private drawing = false;
  aiming = false;
  private lmbDownT = -1;
  private heavyFired = false;
  lockTarget: Actor | null = null;
  /** 이 시각까지 맨손 주먹 자세 유지 */
  private guardUntil = -1;
  private traverse: Traverse | null = null;
  private hangNormal = new THREE.Vector3();
  private hangTop = 0;
  private rollBuffer = 0;
  private stepAccum = 0;
  private speedNow = 0;
  private lean = 0;
  hideZone: HideZone | null = null;
  private hideDoor = { x: 0, z: 0, yaw: 0 };
  prompt: { key: string; text: string; detail?: string; disabled?: boolean } | null = null;
  private nearInteract: Interactable | null = null;
  private weaponObj: THREE.Object3D | null = null;
  private weaponObjId: string | null = null;
  private deathT = -1;
  private wellCooldown = 0;
  private pushCooldown = 0;
  /** 데미지 방향 (HUD) */
  damageDir: number | null = null;
  private damageDirT = 0;
  drunk = 0;
  busy = false;
  /** M2: 동적 상호작용 제공자 */
  readonly providers: InteractProvider[] = [];
  private nearOffer: InteractOffer | null = null;
  /** M2: 현재 캐릭터 에셋 (변장 시 교체) */
  rigAsset = 'chr_player';

  constructor(private ctx: GameContext) {
    this.actor = new Actor(ctx.actors.newId(), 'player', 'player', null);
    this.actor.hpMax = 100;
    this.actor.hp = 100;
    this.actor.height = 1.68;
  }

  init(): void {
    const ctx = this.ctx;
    const eco = ctx.data.economy;
    this.money = eco.startMoney;
    this.collider = ctx.physics.createCapsule(CAP_HALF, CAP_R, G.PLAYER, G.STATIC | G.PROP | G.GATE | G.NPC);
    ctx.physics.setOwner(this.collider, { kind: 'actor', id: this.actor.id });
    this.actor.collider = this.collider;
    this.cc = ctx.physics.createController();
    this.actor.rig = ctx.assets.createCharacter('chr_player');
    ctx.scene.add(this.actor.rig.root);
    ctx.actors.add(this.actor);
    this.giveWeapon('club', false);
    this.giveWeapon('stone', false);
    this.selectSlot(1, true);
    const s = ctx.data.map.spawns.player;
    this.teleport(s[0], s[1]);
    this.actor.yaw = s[2];
    ctx.bus.on('player:died', () => this.onDied());
    ctx.bus.on('player:hit', (e) => {
      const from = ctx.actors.get(e.fromId);
      if (from) {
        this.damageDir = angleDiff(yawTo(this.actor.pos.x, this.actor.pos.z, from.pos.x, from.pos.z), ctx.camera.yaw);
        this.damageDirT = 1.2;
      }
      ctx.hud.pulseDamage(Math.min(1, e.damage / 30));
      if (this.mode === 'hang') this.dropHang();
    });
  }

  // ───────────────────────── 무기·소지품 ─────────────────────────

  weapon(id: string): WeaponDef | undefined {
    return this.ctx.data.weapons[id];
  }

  get current(): WeaponDef {
    return this.weapon(this.slotSel[this.activeSlot] ?? 'fist') ?? this.ctx.data.weapons['fist'];
  }

  giveWeapon(id: string, announce = true, ammo?: number): void {
    const w = this.weapon(id);
    if (!w || !w.playerUsable) return;
    const isNew = !this.owned.has(id);
    this.owned.add(id);
    if (w.slot > 0 && (!this.slotSel[w.slot] || isNew)) this.slotSel[w.slot] = id;
    if (w.ranged) {
      const add = ammo ?? (isNew ? w.ranged.ammoStart : Math.ceil(w.ranged.ammoStart / 2));
      this.ammo[id] = Math.min(w.ranged.ammoMax, (this.ammo[id] ?? 0) + add);
    }
    if (announce) {
      this.ctx.hud.notify(`${w.name}${isNew ? '을(를) 손에 넣었다' : ' — 탄약을 챙겼다'}`, 'info', 2.6);
      this.ctx.audio.uiConfirm();
    }
    if (isNew && w.slot > 0) this.selectSlot(w.slot);
    this.ctx.bus.emit('weapon', { id });
  }

  addAmmo(id: string, n: number): number {
    const w = this.weapon(id);
    if (!w?.ranged) return 0;
    const before = this.ammo[id] ?? 0;
    this.ammo[id] = Math.min(w.ranged.ammoMax, before + n);
    return this.ammo[id] - before;
  }

  addMoney(delta: number): void {
    this.money = Math.max(0, Math.round(this.money + delta));
    this.ctx.bus.emit('money', { amount: this.money, delta });
    if (delta > 0) this.ctx.audio.coin();
  }

  selectSlot(slot: number, silent = false): void {
    const id = this.slotSel[slot];
    if (!id || !this.owned.has(id)) {
      if (!silent) this.ctx.audio.uiDeny();
      return;
    }
    this.activeSlot = slot;
    this.drawing = false;
    this.drawT = 0;
    this.reloadT = 0;
    this.actor.attack = null;
    this.actor.weapon = this.current;
    this.refreshWeaponVisual();
    if (!silent) this.ctx.audio.uiTick();
  }

  /** 같은 슬롯 안의 다른 무기로 교체 (휠 재선택) */
  cycleWithinSlot(slot: number): void {
    const list = [...this.owned].filter((id) => this.weapon(id)?.slot === slot);
    if (list.length < 2) return this.selectSlot(slot);
    const i = list.indexOf(this.slotSel[slot]);
    this.slotSel[slot] = list[(i + 1) % list.length];
    this.selectSlot(slot);
  }

  private refreshWeaponVisual(): void {
    const rig = this.actor.rig;
    if (!rig) return;
    const w = this.current;
    const asset = w.asset;
    if (this.weaponObjId === asset && this.weaponObj) return;
    rig.attach('handR', null);
    rig.attach('handL', null);
    this.weaponObj = null;
    this.weaponObjId = asset;
    if (!asset) return;
    const obj = this.ctx.assets.create(asset);
    obj.quaternion.setFromEuler(_e.set(w.grip.rot[0], w.grip.rot[1], w.grip.rot[2]));
    obj.position.set(w.grip.pos[0], w.grip.pos[1], w.grip.pos[2]).applyQuaternion(obj.quaternion);
    rig.attach(w.category === 'bow' ? 'handL' : 'handR', obj);
    this.weaponObj = obj;
  }

  slots(): HudWeaponSlot[] {
    const out: HudWeaponSlot[] = [];
    for (let s = 1; s <= 6; s++) {
      const id = this.slotSel[s] ?? null;
      const w = id ? this.weapon(id) : undefined;
      const fallback = ['맨손', '둔기', '도검', '돌팔매', '각궁', '조총'][s - 1];
      out.push({
        slot: s,
        id,
        name: w?.name ?? fallback,
        hanja: w?.hanja,
        ammo: w?.ranged ? this.ammo[w.id] ?? 0 : undefined,
        owned: !!id && this.owned.has(id),
      });
    }
    return out;
  }

  get ammoText(): string | null {
    const w = this.current;
    if (!w.ranged) return null;
    const n = this.ammo[w.id] ?? 0;
    if (w.category === 'gun') return `${this.loaded ? 1 : 0} / ${n} ${w.ranged.ammoName}`;
    return `${n} ${w.ranged.ammoName}`;
  }

  // ───────────────────────── 위치 ─────────────────────────

  teleport(x: number, z: number, y?: number): void {
    const ctx = this.ctx;
    ctx.physics.focus(x, z);
    ctx.physics.flush();
    const gy = y ?? ctx.world.surfaceY(x, z, 50);
    const top = ctx.physics.groundY(x, z, gy + 30);
    const fy = top !== null && top > gy - 0.5 && top < gy + 30 && y === undefined ? top : gy;
    this.actor.pos.set(x, fy + 0.05, z);
    this.collider.setTranslation({ x, y: fy + 0.05 + CAP_CENTER, z });
    this.vy = 0;
    this.hVel.set(0, 0, 0);
    this.mode = 'normal';
    this.traverse = null;
    this.airborneMaxFall = 0;
    this.ctx.actors.refresh(this.actor);
  }

  private setFeet(p: THREE.Vector3): void {
    this.actor.pos.copy(p);
    this.collider.setTranslation({ x: p.x, y: p.y + CAP_CENTER, z: p.z });
  }

  // ───────────────────────── 은신 ─────────────────────────

  hide(zone: HideZone, door: { x: number; z: number; yaw: number }): void {
    const a = this.actor;
    this.mode = 'hidden';
    this.hideZone = zone;
    this.hideDoor = door;
    a.hidden = true;
    a.attack = null;
    a.blocking = false;
    this.lockTarget = null;
    a.rig?.setVisible(false);
    this.collider.setEnabled(false);
    this.ctx.audio.uiConfirm();
    this.ctx.hud.notify(`${zone.name}에 숨었다 — [E] 나가기`, 'quiet', 3);
    this.ctx.wanted.onPlayerHide(zone);
    this.ctx.stats.hides = (this.ctx.stats.hides ?? 0) + 1;
  }

  unhide(): void {
    if (this.mode !== 'hidden') return;
    const a = this.actor;
    const d = this.hideDoor;
    this.mode = 'normal';
    a.hidden = false;
    a.rig?.setVisible(true);
    this.collider.setEnabled(true);
    this.teleport(d.x + Math.sin(d.yaw) * 0.6, d.z + Math.cos(d.yaw) * 0.6);
    a.yaw = d.yaw;
    this.hideZone = null;
    this.ctx.wanted.onPlayerUnhide();
  }

  /** 다모에게 들켜 끌려 나옴 */
  forceUnhide(by: Actor): void {
    this.unhide();
    this.actor.yaw = yawTo(this.actor.pos.x, this.actor.pos.z, by.pos.x, by.pos.z);
    this.actor.staggerUntil = this.ctx.now + 0.8;
    this.actor.rig?.play('stagger', { duration: 0.8 });
  }

  // ───────────────────────── 체포·사망 ─────────────────────────

  arrested(): void {
    const ctx = this.ctx;
    const cfg = ctx.data.wanted.arrest;
    const a = this.actor;
    a.bound = false;
    ctx.bus.emit('player:arrested', {});
    if (ctx.vehicles.active) ctx.vehicles.exit(true);
    const fine = Math.floor(this.money * cfg.confiscateRatio);
    const lost: string[] = [];
    for (const id of cfg.confiscateWeapons) {
      if (this.owned.has(id)) {
        this.takeWeapon(id);
        lost.push(id);
      }
    }
    this.addMoney(-fine);
    ctx.audio.stamp();
    const level = Math.max(1, ctx.wanted.level);
    ctx.wanted.clear(false);
    a.hp = Math.max(30, a.hpMax * 0.5);
    a.downedUntil = 0;
    a.dead = false;
    this.selectSlot(this.slotSel[this.activeSlot] ? this.activeSlot : 1, true);
    ctx.npcs.releaseChase(true);
    ctx.stats.arrests = (ctx.stats.arrests ?? 0) + 1;
    ctx.prison.imprison({ fine, weapons: lost, level });
  }

  /** 무기 하나를 빼앗음 (압수·도난) */
  takeWeapon(id: string): void {
    if (!this.owned.has(id)) return;
    this.owned.delete(id);
    const w = this.weapon(id);
    if (w && this.slotSel[w.slot] === id) {
      const alt = [...this.owned].find((o) => this.weapon(o)?.slot === w.slot);
      if (alt) this.slotSel[w.slot] = alt;
      else delete this.slotSel[w.slot];
    }
  }

  /** M2: 복색(캐릭터 에셋) 교체 */
  setOutfitAsset(assetId: string): void {
    const ctx = this.ctx;
    const a = this.actor;
    if (assetId === this.rigAsset && a.rig) return;
    const wasVisible = a.rig ? a.rig.root.visible : true;
    if (a.rig) {
      a.rig.root.removeFromParent();
      a.rig.dispose();
    }
    this.rigAsset = assetId;
    a.rig = ctx.assets.createCharacter(assetId);
    a.rig.root.position.copy(a.pos);
    a.rig.root.rotation.y = a.yaw;
    a.rig.root.visible = wasVisible;
    ctx.scene.add(a.rig.root);
    this.weaponObj = null;
    this.weaponObjId = null;
    this.selectSlot(this.activeSlot, true);
  }

  /** 다른 시스템이 리그를 직접 갱신할 때 (탈것·옥사) */
  updateRigExternal(dt: number, loco: RigLocomotion, speed = 0, attached = false): void {
    this.updateRig(dt, loco, speed, attached);
  }

  /** 옥사·탈것용: 캐릭터 컨트롤러 없이 위치 지정 */
  placeAt(x: number, y: number, z: number): void {
    this.actor.pos.set(x, y, z);
    this.collider.setTranslation({ x, y: y + CAP_CENTER, z });
    this.vy = 0;
    this.hVel.set(0, 0, 0);
    this.ctx.actors.refresh(this.actor);
  }

  get traversing(): 'vault' | 'climb' | 'mantle' | null {
    return this.traverse?.kind ?? null;
  }

  get hanging(): boolean {
    return this.mode === 'hang';
  }

  /** 지붕·담 위 (지면보다 1.6m 이상, 다리 위 제외) */
  get onRoof(): boolean {
    const p = this.actor.pos;
    if (!this.grounded) return false;
    const ground = this.ctx.terrain.heightAt(p.x, p.z);
    if (p.y < ground + 1.6) return false;
    for (const b of this.ctx.world.bridges) if (p.x >= b.x0 && p.x <= b.x1 && p.z >= b.z0 && p.z <= b.z1) return false;
    return true;
  }

  private onDied(): void {
    if (this.deathT >= 0) return;
    this.deathT = 3.5;
    this.ctx.hud.showBigMessage('쓰러졌다', '혼절', '정신이 아득해진다…', 3.2);
    this.ctx.stats.deaths = (this.ctx.stats.deaths ?? 0) + 1;
  }

  private respawnAfterDeath(): void {
    const ctx = this.ctx;
    const cfg = ctx.data.wanted.death;
    const a = this.actor;
    const fee = Math.min(cfg.fee, Math.floor(this.money * cfg.feeRatioCap));
    this.addMoney(-fee);
    ctx.wanted.clear(false);
    ctx.time.jumpToHour((ctx.time.hour + cfg.respawnHours * 2) % 24);
    const s = ctx.data.map.spawns.hyeminseo;
    a.dead = false;
    a.hp = a.hpMax;
    a.downedUntil = 0;
    a.stun = 0;
    a.bound = false;
    this.stamina = this.staminaMax;
    a.rig?.stop();
    this.teleport(s[0], s[1]);
    a.yaw = s[2] ?? 0;
    ctx.npcs.releaseChase(true);
    ctx.hud.showBigMessage('혜민서', '혜민서', `의원이 목숨을 건졌다 · 약값 ${fee}푼`, 3.5);
    ctx.bus.emit('player:respawn', { reason: 'death' });
  }

  // ───────────────────────── 매 프레임 ─────────────────────────

  update(dt: number): void {
    const ctx = this.ctx;
    const a = this.actor;
    const inp = ctx.input;
    const now = ctx.now;
    this.wellCooldown -= dt;
    this.pushCooldown -= dt;
    this.damageDirT -= dt;
    if (this.damageDirT <= 0) this.damageDir = null;
    this.drunk = Math.max(0, this.drunk - dt * 0.004);

    // 사망 처리
    if (a.dead) {
      if (this.deathT >= 0) {
        this.deathT -= dt;
        ctx.hud.setFade(clamp(1 - this.deathT / 1.2, 0, 1));
        if (this.deathT < 0) {
          this.respawnAfterDeath();
          ctx.hud.setFade(0);
        }
      }
      this.updateRig(dt, 'dead');
      return;
    }
    this.deathT = -1;

    // 카메라 입력
    const md = inp.mouseDelta();
    // 시점 전환: 좌클릭 = 마우스 시점 켜기/끄기, V = 1인칭/3인칭
    if (inp.btnPressed(0) && !ctx.hud.modalOpen && !ctx.hud.mapOpen && !a.bound) {
      ctx.camera.freeLook = !ctx.camera.freeLook;
      ctx.engineRelock?.();
      ctx.hud.hint(ctx.camera.freeLook ? '마우스 시점 — 마우스로 둘러보기 (좌클릭: 이동 방향 따라가기)' : '이동 방향 따라가기 시점 (좌클릭: 마우스 시점)', 2.2);
      ctx.settings?.save();
    }
    if (inp.pressed('KeyV') && !ctx.hud.modalOpen && !ctx.hud.mapOpen) {
      ctx.camera.firstPerson = !ctx.camera.firstPerson;
      ctx.engineRelock?.();
      ctx.hud.hint(ctx.camera.firstPerson ? '1인칭 시점 (V: 3인칭)' : '3인칭 시점 (V: 1인칭)', 1.8);
      ctx.settings?.save();
    }
    if (!ctx.hud.wheel.isOpen && !ctx.hud.modalOpen && !ctx.hud.mapOpen && (ctx.camera.mouseControlled || this.aiming || this.lockTarget)) ctx.camera.look(md.x, md.y, inp.sensitivity);
    else if (ctx.hud.wheel.isOpen) ctx.hud.wheel.pointer(md.x, md.y);
    const wheel = inp.wheel();
    if (wheel !== 0 && !this.aiming && !ctx.hud.wheel.isOpen) {
      if (inp.down('AltLeft')) ctx.camera.zoom(Math.sign(wheel));
      else this.cycleSlot(Math.sign(wheel));
    }

    this.handleUiKeys();

    // M2: 옥사 수감·탈것 탑승 중에는 해당 시스템이 조종
    if (ctx.prison.jailed) {
      ctx.prison.updatePlayer(dt);
      return;
    }
    if (ctx.vehicles.active) {
      ctx.vehicles.updatePlayer(dt);
      return;
    }

    if (this.mode === 'hidden') {
      this.updateHidden();
      return;
    }

    // 결박: 연타로 발버둥
    if (a.bound) {
      if (inp.pressed('Space') || inp.pressed('KeyE') || inp.btnPressed(2) || inp.btnPressed(0)) {
        ctx.wanted.struggle();
        a.rig?.play('struggle', { duration: 0.3 });
      }
      this.applyGravityOnly(dt);
      this.updateRig(dt, 'bound');
      return;
    }

    // 기절
    if (a.isDowned(now)) {
      this.applyGravityOnly(dt);
      this.updateRig(dt, 'downed');
      return;
    }
    if (a.downedUntil > 0 && a.downedUntil <= now) {
      a.downedUntil = 0;
      a.rig?.play('getup', { duration: 0.8 });
      a.staggerUntil = now + 0.8;
    }

    if (this.traverse) {
      this.updateTraverse(dt);
      this.updateRig(dt, this.traverse ? 'jump' : 'idle');
      return;
    }
    if (this.mode === 'hang') {
      this.updateHang(dt);
      return;
    }

    this.updateCombat(dt);
    this.updateMovement(dt);
    this.updateInteract();
  }

  private handleUiKeys(): void {
    const ctx = this.ctx;
    const inp = ctx.input;
    // 무기 휠 (Tab 누르고 있기)
    if (inp.pressed('Tab') && !ctx.hud.wheel.isOpen && this.mode !== 'hidden') {
      ctx.hud.wheel.open(this.slots(), this.activeSlot);
      ctx.simScale = 0.25;
    }
    if (inp.released('Tab') && ctx.hud.wheel.isOpen) {
      const s = ctx.hud.wheel.close();
      ctx.simScale = 1;
      if (s !== null) {
        if (s === this.activeSlot) this.cycleWithinSlot(s);
        else this.selectSlot(s);
      }
    }
    for (let s = 1; s <= 6; s++) {
      if (inp.pressed(`Digit${s}`)) {
        if (s === this.activeSlot) this.cycleWithinSlot(s);
        else this.selectSlot(s);
      }
    }
  }

  private cycleSlot(dir: number): void {
    for (let i = 1; i <= 6; i++) {
      const s = ((this.activeSlot - 1 + dir * i + 60) % 6) + 1;
      if (this.slotSel[s] && this.owned.has(this.slotSel[s])) {
        this.selectSlot(s);
        return;
      }
    }
  }

  private updateHidden(): void {
    const ctx = this.ctx;
    const d = this.hideDoor;
    this.actor.pos.set(d.x, ctx.terrain.heightAt(d.x, d.z), d.z);
    this.prompt = { key: 'E', text: '숨은 곳에서 나가기', detail: ctx.wanted.hideKnown ? '포졸이 대문을 지키고 있다' : '들키지 않았다' };
    if (ctx.input.pressed('KeyE')) this.unhide();
  }

  private applyGravityOnly(dt: number): void {
    this.vy -= GRAVITY * dt;
    this.move(_v.set(this.actor.push.x * dt, this.vy * dt, this.actor.push.z * dt));
    this.actor.push.multiplyScalar(Math.exp(-6 * dt));
    if (this.grounded) this.vy = -1;
  }

  /** 캐릭터 컨트롤러 이동 */
  private move(delta: THREE.Vector3): void {
    const c = this.collider;
    this.cc.computeColliderMovement(c, delta, this.ctx.physics.R.QueryFilterFlags.EXCLUDE_SENSORS, groups(G.PLAYER, G.STATIC | G.PROP | G.GATE | G.NPC));
    const m = this.cc.computedMovement();
    const t = c.translation();
    const nx = t.x + m.x, ny = t.y + m.y, nz = t.z + m.z;
    c.setTranslation({ x: nx, y: ny, z: nz });
    this.actor.pos.set(nx, ny - CAP_CENTER, nz);
    this.grounded = this.cc.computedGrounded();
    this.ctx.actors.refresh(this.actor);
  }

  private updateMovement(dt: number): void {
    const ctx = this.ctx;
    const a = this.actor;
    const inp = ctx.input;
    const now = ctx.now;
    const canAct = a.canAct(now);
    const ix = (inp.down('KeyD') ? 1 : 0) - (inp.down('KeyA') ? 1 : 0);
    const iz = (inp.down('KeyW') ? 1 : 0) - (inp.down('KeyS') ? 1 : 0);
    const hasInput = (ix !== 0 || iz !== 0) && canAct && !ctx.hud.modalOpen;
    ctx.camera.moveDir(ix, iz, _dir);
    if (this.drunk > 0.2) _dir.applyAxisAngle(_v2.set(0, 1, 0), Math.sin(now * 1.7) * this.drunk * 0.5);

    // 웅크리기 토글
    if (inp.pressed('KeyC') && this.grounded && this.mode === 'normal') a.crouching = !a.crouching;
    // 낙법 입력 버퍼 (C/Ctrl)
    if (!this.grounded && (inp.pressed('KeyC') || inp.pressed('ControlLeft'))) this.rollBuffer = 0.38;
    this.rollBuffer -= dt;

    // 물 (마포 앞 한강)
    const water = ctx.terrain.waterAt(a.pos.x, a.pos.z);
    const depth = water !== null ? water - a.pos.y : 0;
    const swimming = water !== null && depth > 1.25 && water < -1;
    if (swimming && this.mode !== 'swim') {
      this.mode = 'swim';
      ctx.fx.splash(a.pos);
      ctx.audio.splash(a.pos);
      a.crouching = false;
    } else if (!swimming && this.mode === 'swim') this.mode = 'normal';

    const sprintHeld = inp.down('ShiftLeft') || inp.down('ShiftRight');
    const blockingOrAiming = this.aiming || a.blocking || this.drawing;
    let target = 0;
    if (hasInput) {
      if (this.mode === 'swim') target = sprintHeld && this.stamina > 5 ? 3.4 : 2.1;
      else if (a.crouching) target = 1.9;
      else if (blockingOrAiming) target = 2.3;
      else if (sprintHeld && this.stamina > 1 && this.staminaLock <= 0) target = 7.3;
      else if (inp.down('AltLeft')) target = 1.6;
      else target = 4.7;
      if (a.attack) target *= 0.35;
      if (this.mode !== 'swim') target *= ctx.seasons.speedMul(a.pos.x, a.pos.z);
    }
    const sprinting = target > 7;
    if (sprinting) {
      a.crouching = false;
      this.stamina -= 11 * dt;
      if (this.stamina <= 0) {
        this.stamina = 0;
        this.staminaLock = 1.5;
      }
    } else if (this.mode === 'swim' && target > 3) this.stamina -= 9 * dt;
    else this.stamina = Math.min(this.staminaMax, this.stamina + (a.blocking ? 6 : 16) * dt);
    this.staminaLock -= dt;

    // 수평 속도
    const accel = (this.grounded || this.mode === 'swim' ? 14 : 3.2) * (this.grounded ? ctx.seasons.gripMul(a.pos.x, a.pos.z) : 1);
    _v.copy(_dir).multiplyScalar(target);
    this.hVel.x = damp(this.hVel.x, _v.x, accel, dt);
    this.hVel.z = damp(this.hVel.z, _v.z, accel, dt);
    this.speedNow = Math.hypot(this.hVel.x, this.hVel.z);

    // 방향
    const faceCam = this.aiming || this.drawing || (this.lockTarget === null && a.blocking) || ctx.camera.firstPerson;
    if (this.lockTarget && !this.lockTarget.dead && !this.lockTarget.isDowned(now)) {
      a.yaw = dampAngle(a.yaw, yawTo(a.pos.x, a.pos.z, this.lockTarget.pos.x, this.lockTarget.pos.z), 14, dt);
    } else if (faceCam) {
      a.yaw = dampAngle(a.yaw, ctx.camera.yaw, 18, dt);
    } else if (hasInput && this.speedNow > 0.3) {
      const want = Math.atan2(_dir.x, _dir.z);
      const before = a.yaw;
      a.yaw = dampAngle(a.yaw, want, a.attack ? 4 : 11, dt);
      this.lean = damp(this.lean, clamp(angleDiff(a.yaw, before) / dt / 6, -1, 1), 8, dt);
    }
    this.lean = damp(this.lean, 0, 4, dt);

    // 점프·담 넘기·벽 오르기
    if (inp.pressed('Space') && canAct && !ctx.hud.modalOpen) {
      if (this.mode === 'swim') {
        this.tryClimbOut();
      } else if (this.grounded) {
        if (!this.tryVaultOrClimb(hasInput || this.speedNow > 1)) {
          this.vy = JUMP_V;
          this.grounded = false;
          a.crouching = false;
          ctx.audio.footstep('dirt', 0.6, a.pos);
        }
      }
    }

    // 중력·수영
    if (this.mode === 'swim') {
      const targetY = water! - 1.25;
      this.vy = (targetY - a.pos.y) * 4;
    } else {
      this.vy -= GRAVITY * dt;
      if (this.vy < -40) this.vy = -40;
    }
    const wasGrounded = this.grounded;
    const fallV = -this.vy;
    _v.set((this.hVel.x + a.push.x) * dt, this.vy * dt, (this.hVel.z + a.push.z) * dt);
    a.push.multiplyScalar(Math.exp(-7 * dt));
    this.move(_v);
    if (this.mode === 'swim') this.grounded = false;

    if (!this.grounded && this.mode !== 'swim') {
      this.groundedT = 0;
      this.airborneMaxFall = Math.max(this.airborneMaxFall, fallV);
      // 매달리기 시도 (떨어지는 중)
      if (this.vy < 2.5 && canAct && this.tryLedgeGrab()) return;
    } else {
      if (!wasGrounded && this.mode !== 'swim') this.onLand(this.airborneMaxFall);
      this.airborneMaxFall = 0;
      this.groundedT += dt;
      if (this.vy < 0) this.vy = -1.5;
    }

    // 발소리
    if (this.grounded && this.speedNow > 0.6) {
      this.stepAccum += this.speedNow * dt;
      const stride = this.speedNow > 6 ? 1.6 : 1.15;
      if (this.stepAccum > stride) {
        this.stepAccum = 0;
        const surface = this.surface();
        ctx.audio.footstep(surface, a.crouching ? 0.25 : clamp(this.speedNow / 7, 0.3, 1), a.pos);
        if (surface === 'water' && rng.chance(0.5)) ctx.fx.splash(a.pos);
        else if (sprinting && rng.chance(0.35)) ctx.fx.dust(a.pos, 2, 0xb39a74, 0.3);
      }
    } else if (this.mode === 'swim' && this.speedNow > 0.5) {
      this.stepAccum += this.speedNow * dt;
      if (this.stepAccum > 1.4) {
        this.stepAccum = 0;
        ctx.audio.splash(a.pos);
      }
    }

    // 행인 밀치기
    if (sprinting && this.pushCooldown <= 0) {
      a.forward(_fwd);
      ctx.actors.query(a.pos.x + _fwd.x * 0.6, a.pos.z + _fwd.z * 0.6, 0.7, (b) => {
        if (b === a || b.kind !== 'npc' || b.dead || b.isDowned(now) || this.pushCooldown > 0) return;
        if (b.faction !== 'citizen') return;
        this.pushCooldown = 1.2;
        b.push.addScaledVector(_fwd, 4.5);
        if (rng.chance(0.35)) {
          b.staggerUntil = now + 1.4;
          b.rig?.play('knockdown', { duration: 1.4 });
        } else b.rig?.play('stagger', { duration: 0.6 });
        ctx.audio.grunt(b.female, b.chest);
        ctx.bus.emit('bark', { actorId: b.id, text: rng.pick(ctx.data.npc.barks['citizen_push'] ?? ['어이쿠!']), duration: 1.8 });
        this.hVel.multiplyScalar(0.55);
        ctx.wanted.reportCrime('push_citizen', b.pos.clone(), { victim: b });
      });
    }

    this.updateRig(dt);
  }

  private surface(): 'dirt' | 'stone' | 'wood' | 'water' {
    const ctx = this.ctx;
    const p = this.actor.pos;
    const w = ctx.terrain.waterAt(p.x, p.z);
    if (w !== null && p.y < w + 0.05) return 'water';
    for (const b of ctx.world.bridges) {
      if (p.x >= b.x0 && p.x <= b.x1 && p.z >= b.z0 && p.z <= b.z1 && Math.abs(p.y - b.y) < 0.4) {
        const def = ctx.data.map.bridges.find((d) => Math.abs(d.x - (b.x0 + b.x1) / 2) < 1);
        return def?.style === 'wood' ? 'wood' : 'stone';
      }
    }
    const ground = ctx.terrain.heightAt(p.x, p.z);
    if (p.y > ground + 0.8) return 'wood';
    const r = ctx.terrain.roadSurfaceAt(p.x, p.z);
    return r === 'stone' ? 'stone' : 'dirt';
  }

  private onLand(v: number): void {
    const ctx = this.ctx;
    const a = this.actor;
    if (v < 4) return;
    ctx.audio.land(a.pos);
    if (v > 8) ctx.fx.dust(a.pos, 6, 0xb39a74, 0.5);
    if (v <= SAFE_FALL_V) return;
    let dmg = (v - SAFE_FALL_V) * 7;
    if (this.rollBuffer > 0 || ctx.input.down('KeyC') || ctx.input.down('ControlLeft')) {
      dmg *= 1 - ROLL_REDUCTION;
      a.rig?.play('roll', { duration: 0.55 });
      ctx.hud.hint('낙법! 충격을 흘려보냈다', 1.4);
      ctx.stats.rolls = (ctx.stats.rolls ?? 0) + 1;
      a.forward(_fwd);
      this.hVel.copy(_fwd).multiplyScalar(5);
    } else {
      a.rig?.play('land_hard', { duration: 0.6 });
      a.staggerUntil = ctx.now + 0.55;
      this.hVel.multiplyScalar(0.1);
      ctx.camera.addShake(0.35);
    }
    dmg = Math.round(dmg);
    if (dmg > 0 && !ctx.god) {
      a.hp -= dmg;
      ctx.hud.pulseDamage(Math.min(1, dmg / 30));
      ctx.audio.grunt(false, a.pos);
      if (a.hp <= 0) {
        a.hp = 0;
        a.dead = true;
        a.rig?.play('death', { duration: 1.2 });
        ctx.bus.emit('player:died', {});
      }
    }
  }

  // ───────────────────────── 파쿠르 ─────────────────────────

  /** 앞쪽 장애물 높이 측정: 벽까지 거리·윗면 높이(발 기준) */
  private probeFront(maxDist: number): { dist: number; top: number; normal: THREE.Vector3 } | null {
    const ctx = this.ctx;
    const a = this.actor;
    a.forward(_fwd);
    let hit = null;
    for (const h of [0.45, 0.95, 1.5]) {
      _origin.set(a.pos.x, a.pos.y + h, a.pos.z);
      const r = ctx.physics.raycast(_origin, _fwd, maxDist, WORLD_SOLID, this.collider);
      if (r && (!hit || r.toi < hit.toi)) hit = r;
    }
    if (!hit) return null;
    if (Math.abs(hit.normal.y) > 0.6) return null;
    const n = hit.normal.clone().setY(0).normalize();
    // 윗면 찾기: 벽 안쪽 0.35 m 위에서 아래로
    const px = hit.point.x - n.x * 0.35, pz = hit.point.z - n.z * 0.35;
    const fromY = a.pos.y + 3.4;
    _origin.set(px, fromY, pz);
    const down = ctx.physics.raycast(_origin, _v2.set(0, -1, 0), 3.6, WORLD_SOLID);
    if (!down || down.normal.y < 0.55) return null;
    // 윗면 위 머리 공간
    const top = down.point.y - a.pos.y;
    _origin.set(px, down.point.y + 0.05, pz);
    if (ctx.physics.rayDist(_origin, _v2.set(0, 1, 0), 1.3, WORLD_SOLID) < 1.2) return null;
    return { dist: hit.toi, top, normal: n };
  }

  private tryVaultOrClimb(moving: boolean): boolean {
    const a = this.actor;
    const p = this.probeFront(moving ? 1.25 : 0.8);
    if (!p || p.top < 0.45) return false;
    const ctx = this.ctx;
    a.forward(_fwd);
    if (p.top <= 1.35) {
      // 너머 착지점 확인 (담 두께 1.2 m 이하이면 넘어감)
      const beyond = p.dist + 1.6;
      _origin.set(a.pos.x + _fwd.x * beyond, a.pos.y + p.top + 0.6, a.pos.z + _fwd.z * beyond);
      const g = ctx.physics.raycast(_origin, _v2.set(0, -1, 0), 6, WORLD_SOLID);
      const lowLanding = g && g.point.y < a.pos.y + p.top - 0.3;
      const to = new THREE.Vector3();
      let kind: Traverse['kind'] = 'vault';
      if (lowLanding && g) to.set(_origin.x, g.point.y, _origin.z);
      else {
        kind = 'mantle';
        to.set(a.pos.x + _fwd.x * (p.dist + 0.45), a.pos.y + p.top + 0.02, a.pos.z + _fwd.z * (p.dist + 0.45));
      }
      this.startTraverse(kind, to, a.pos.y + p.top + 0.35, kind === 'vault' ? 0.48 : 0.42);
      a.rig?.play('vault', { duration: kind === 'vault' ? 0.48 : 0.42 });
      return true;
    }
    if (p.top <= 2.35 && this.stamina > 8) {
      const to = new THREE.Vector3(a.pos.x + _fwd.x * (p.dist + 0.45), a.pos.y + p.top + 0.02, a.pos.z + _fwd.z * (p.dist + 0.45));
      this.stamina -= 8;
      this.startTraverse('climb', to, to.y + 0.1, 0.75);
      a.rig?.play('climb', { duration: 0.75 });
      return true;
    }
    return false;
  }

  private startTraverse(kind: Traverse['kind'], to: THREE.Vector3, peak: number, dur: number): void {
    this.traverse = { kind, from: this.actor.pos.clone(), to, peak, t: 0, dur };
    this.collider.setEnabled(false);
    this.vy = 0;
    this.ctx.audio.footstep('wood', 0.5, this.actor.pos);
    this.ctx.stats.vaults = (this.ctx.stats.vaults ?? 0) + 1;
  }

  private updateTraverse(dt: number): void {
    const tr = this.traverse!;
    tr.t += dt;
    const k = clamp(tr.t / tr.dur, 0, 1);
    const p = _v;
    if (tr.kind === 'climb' || tr.kind === 'mantle') {
      // 먼저 올라가고 나중에 앞으로
      const up = clamp(k / 0.65, 0, 1);
      const fwd = clamp((k - 0.45) / 0.55, 0, 1);
      p.set(lerp(tr.from.x, tr.to.x, fwd), lerp(tr.from.y, tr.peak, Math.sin((up * Math.PI) / 2)), lerp(tr.from.z, tr.to.z, fwd));
      if (k > 0.65) p.y = lerp(tr.peak, tr.to.y, (k - 0.65) / 0.35);
    } else {
      p.lerpVectors(tr.from, tr.to, k);
      const arc = Math.sin(k * Math.PI);
      p.y = lerp(tr.from.y, tr.to.y, k) + arc * Math.max(0.3, tr.peak - Math.max(tr.from.y, tr.to.y));
    }
    this.setFeet(p);
    if (k >= 1) {
      this.traverse = null;
      this.collider.setEnabled(true);
      this.setFeet(tr.to.clone().setY(tr.to.y + 0.03));
      this.mode = 'normal';
      this.grounded = false;
      this.vy = -1;
      this.airborneMaxFall = 0;
      const a = this.actor;
      a.forward(_fwd);
      this.hVel.copy(_fwd).multiplyScalar(tr.kind === 'vault' ? 3.5 : 1.2);
    }
  }

  private tryLedgeGrab(): boolean {
    const ctx = this.ctx;
    const a = this.actor;
    a.forward(_fwd);
    _origin.set(a.pos.x, a.pos.y + 1.45, a.pos.z);
    const hit = ctx.physics.raycast(_origin, _fwd, 0.75, WORLD_SOLID, this.collider);
    if (!hit || Math.abs(hit.normal.y) > 0.5) return false;
    const n = hit.normal.clone().setY(0).normalize();
    _origin.set(hit.point.x - n.x * 0.3, a.pos.y + 2.7, hit.point.z - n.z * 0.3);
    const down = ctx.physics.raycast(_origin, _v2.set(0, -1, 0), 1.6, WORLD_SOLID);
    if (!down || down.normal.y < 0.5) return false;
    const top = down.point.y;
    if (top - a.pos.y < 1.5 || top - a.pos.y > 2.6) return false;
    this.mode = 'hang';
    this.hangNormal.copy(n);
    this.hangTop = top;
    this.vy = 0;
    this.hVel.set(0, 0, 0);
    this.airborneMaxFall = 0;
    a.yaw = Math.atan2(-n.x, -n.z);
    this.collider.setEnabled(false);
    this.setFeet(_v.set(hit.point.x + n.x * (CAP_R - 0.12), top - HANG_REACH, hit.point.z + n.z * (CAP_R - 0.12)));
    ctx.audio.footstep('wood', 0.4, a.pos);
    return true;
  }

  private dropHang(): void {
    this.mode = 'normal';
    this.collider.setEnabled(true);
    this.setFeet(_v.copy(this.actor.pos).addScaledVector(this.hangNormal, 0.25));
    this.vy = -1;
  }

  private updateHang(dt: number): void {
    const ctx = this.ctx;
    const a = this.actor;
    const inp = ctx.input;
    const n = this.hangNormal;
    const ix = (inp.down('KeyD') ? 1 : 0) - (inp.down('KeyA') ? 1 : 0);
    let loco: RigLocomotion = 'hang';
    if (ix !== 0) {
      // 벽을 따라 옆으로 (오른쪽 = 벽을 바라볼 때의 오른쪽)
      const rx = -n.z * -1, rz = n.x * -1;
      const step = ix * 1.3 * dt;
      const nx = a.pos.x + rx * step, nz = a.pos.z + rz * step;
      _origin.set(nx - n.x * 0.55, this.hangTop + 0.5, nz - n.z * 0.55);
      const down = ctx.physics.raycast(_origin, _v2.set(0, -1, 0), 0.9, WORLD_SOLID);
      if (down && Math.abs(down.point.y - this.hangTop) < 0.35) {
        this.hangTop = down.point.y;
        this.setFeet(_v.set(nx, this.hangTop - HANG_REACH, nz));
        loco = 'hang_move';
      }
    }
    if (inp.pressed('Space')) {
      const to = new THREE.Vector3(a.pos.x - n.x * 0.75, this.hangTop + 0.03, a.pos.z - n.z * 0.75);
      this.collider.setEnabled(true);
      this.startTraverse('climb', to, to.y + 0.1, 0.62);
      a.rig?.play('climb', { duration: 0.62 });
      this.mode = 'traverse';
      return;
    }
    if (inp.pressed('KeyS') || inp.pressed('KeyC') || inp.pressed('ControlLeft')) {
      this.dropHang();
      return;
    }
    this.stamina = Math.min(this.staminaMax, this.stamina + 4 * dt);
    this.updateRig(dt, loco);
  }

  private tryClimbOut(): void {
    const p = this.probeFront(1.2);
    if (!p || p.top > 1.9) return;
    const a = this.actor;
    a.forward(_fwd);
    const to = new THREE.Vector3(a.pos.x + _fwd.x * (p.dist + 0.5), a.pos.y + p.top + 0.02, a.pos.z + _fwd.z * (p.dist + 0.5));
    this.mode = 'normal';
    this.startTraverse('climb', to, to.y + 0.1, 0.7);
    a.rig?.play('climb', { duration: 0.7 });
  }

  // ───────────────────────── 전투 ─────────────────────────

  private updateCombat(dt: number): void {
    const ctx = this.ctx;
    const a = this.actor;
    const inp = ctx.input;
    const now = ctx.now;
    const w = this.current;
    a.weapon = w;
    this.fireCd -= dt;
    if (ctx.hud.modalOpen || ctx.hud.wheel.isOpen || ctx.hud.mapOpen || this.mode === 'swim') {
      a.blocking = false;
      this.aiming = false;
      this.drawing = false;
      return;
    }
    const canAct = a.canAct(now);

    // 락온
    if (inp.pressed('KeyQ')) this.toggleLock();
    if (this.lockTarget && (this.lockTarget.dead || this.lockTarget.isDowned(now) || this.lockTarget.pos.distanceTo(a.pos) > 18)) this.lockTarget = null;

    if (w.ranged) {
      a.blocking = false;
      this.aiming = this.guardHeld() && canAct;
      this.updateRanged(dt, w, canAct);
      return;
    }
    this.aiming = false;
    // 막기 (휠 단추·X 누르고 있기)
    if ((inp.btnPressed(1) || inp.pressed('KeyX')) && canAct) {
      a.blockStart = now;
      a.attack = null;
    }
    a.blocking = this.guardHeld() && canAct && !a.attack;
    if (a.blocking) this.stamina = Math.min(this.staminaMax, this.stamina);

    // 공격(우클릭): 짧게 = 약공격(3연타), 길게(0.28초) = 강공격
    if (inp.btnPressed(2) && canAct) {
      this.lmbDownT = now;
      this.heavyFired = false;
    }
    if (this.lmbDownT >= 0 && inp.btn(2) && !this.heavyFired && now - this.lmbDownT >= HEAVY_HOLD && w.heavy) {
      this.heavyFired = true;
      this.lmbDownT = -1;
      this.meleeAttack(true);
    }
    if (inp.btnReleased(2) && this.lmbDownT >= 0) {
      if (!this.heavyFired) this.meleeAttack(false);
      this.lmbDownT = -1;
    }
  }

  private meleeAttack(heavy: boolean): void {
    const ctx = this.ctx;
    const a = this.actor;
    const w = this.current;
    const spec = heavy ? w.heavy : w.light?.[a.comboTimer > 0 ? (a.comboIndex + 1) % (w.light?.length ?? 1) : 0];
    if (!spec) return;
    if (this.stamina < spec.stamina * 0.5) {
      ctx.hud.hint('숨이 차다', 0.8);
      return;
    }
    // 락온이 없으면 가까운 적 쪽으로 살짝 몸을 돌림 (어시스트)
    if (!this.lockTarget) {
      let best: Actor | null = null;
      let bd = spec.range + 1.2;
      ctx.actors.query(a.pos.x, a.pos.z, bd, (b, d) => {
        if (b === a || b.dead || b.isDowned(ctx.now) || b.hidden) return;
        const ang = Math.abs(angleDiff(yawTo(a.pos.x, a.pos.z, b.pos.x, b.pos.z), a.yaw));
        if (ang < 1.0 && d < bd) {
          bd = d;
          best = b;
        }
      });
      if (best) a.yaw = yawTo(a.pos.x, a.pos.z, (best as Actor).pos.x, (best as Actor).pos.z);
    }
    if (ctx.combat.startMelee(a, heavy)) {
      this.stamina = Math.max(0, this.stamina - spec.stamina);
      a.forward(_fwd);
      this.hVel.addScaledVector(_fwd, heavy ? 2.5 : 1.4);
      if (w.lethal && w.heatOnUse > 0 && ctx.zones.insideWall(a.pos.z)) ctx.stats.bladeSwings = (ctx.stats.bladeSwings ?? 0) + 1;
    }
  }

  private toggleLock(): void {
    const ctx = this.ctx;
    const a = this.actor;
    if (this.lockTarget) {
      this.lockTarget = null;
      return;
    }
    let best: Actor | null = null;
    let score = Infinity;
    ctx.actors.query(a.pos.x, a.pos.z, 14, (b, d) => {
      if (b === a || b.dead || b.isDowned(ctx.now) || b.hidden) return;
      const ang = Math.abs(angleDiff(yawTo(a.pos.x, a.pos.z, b.pos.x, b.pos.z), ctx.camera.yaw));
      if (ang > 1.1) return;
      const hostile = b.targetId === a.id || b.faction === 'law' ? 0 : 6;
      const s = d + ang * 6 + hostile;
      if (s < score) {
        score = s;
        best = b;
      }
    });
    this.lockTarget = best;
    if (best) ctx.audio.uiTick();
  }

  /** 막기·조준: 휠 단추 또는 X 를 누르고 있기 */
  private guardHeld(): boolean {
    const inp = this.ctx.input;
    return inp.btn(1) || inp.down('KeyX');
  }

  private updateRanged(dt: number, w: WeaponDef, canAct: boolean): void {
    const ctx = this.ctx;
    const inp = ctx.input;
    const r = w.ranged!;
    const a = this.actor;
    const ammo = this.ammo[w.id] ?? 0;
    // 장전 (조총)
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        this.loaded = true;
        this.ammo[w.id] = Math.max(0, ammo - 1);
        ctx.audio.uiTick();
      }
      return;
    }
    if (w.category === 'gun' && !this.loaded && (inp.pressed('KeyR') || (inp.btnPressed(2) && ammo > 0))) {
      if (ammo <= 0) {
        ctx.hud.hint('탄환·화약이 없다', 1.2);
        return;
      }
      this.reloadT = r.reloadTime;
      a.rig?.play('reload', { duration: r.reloadTime });
      ctx.audio.reload(a.chest);
      return;
    }
    if (!canAct || this.fireCd > 0) return;
    if (w.category === 'bow') {
      if (inp.btnPressed(2)) {
        if (ammo <= 0) {
          ctx.hud.hint('화살이 없다', 1.2);
          ctx.audio.uiDeny();
          return;
        }
        this.drawing = true;
        this.drawT = 0;
      }
      if (this.drawing) {
        this.drawT += dt;
        if (inp.btnReleased(2) || !inp.btn(2)) {
          const charge = clamp(this.drawT / r.drawTime, 0.15, 1);
          this.drawing = false;
          this.drawT = 0;
          this.shoot(w, charge);
        }
      }
      return;
    }
    if (inp.btnPressed(2)) {
      if (w.category === 'gun' && !this.loaded) return;
      if (w.category !== 'gun' && ammo <= 0) {
        ctx.hud.hint(`${r.ammoName}이(가) 없다 — 돌무더기에서 [E]`, 1.6);
        ctx.audio.uiDeny();
        return;
      }
      this.shoot(w, 1);
    }
  }

  private shoot(w: WeaponDef, charge: number): void {
    const ctx = this.ctx;
    const a = this.actor;
    const r = w.ranged!;
    this.fireCd = r.cooldown;
    // 조준점
    ctx.camera.aimPoint(_aim);
    if (this.lockTarget && !this.aiming) _aim.copy(this.lockTarget.chest);
    const sock = a.rig ? a.rig.getSocketWorld(w.category === 'bow' ? 'handL' : 'handR', _origin) : _origin.copy(a.chest);
    if (w.category === 'gun' || w.category === 'bow') sock.y = Math.max(sock.y, a.pos.y + 1.35);
    const dir = _v.copy(_aim).sub(sock).normalize();
    // 탄도 보정 (투척물은 조준점에 닿도록 약간 위로)
    if (r.projectile !== 'bullet') {
      const dist = sock.distanceTo(_aim);
      const speed = lerp(r.speedMin, r.speedMax, charge);
      const tFlight = dist / speed;
      dir.y += (0.5 * r.gravity * tFlight * tFlight) / Math.max(dist, 1);
      dir.normalize();
    }
    const moving = this.speedNow > 1;
    const spread = ((moving ? r.spreadMovingDeg : r.spreadDeg) * (this.aiming ? 1 : 1.8) * Math.PI) / 180;
    dir.x += (rng.next() - 0.5) * spread * 2;
    dir.y += (rng.next() - 0.5) * spread * 2;
    dir.z += (rng.next() - 0.5) * spread * 2;
    dir.normalize();
    a.yaw = Math.atan2(dir.x, dir.z);
    if (w.category === 'gun') {
      this.loaded = false;
      if (rng.chance(r.misfireRain * ctx.seasons.gunWet)) {
        ctx.audio.misfire(sock);
        ctx.hud.hint('화약이 젖어 불발이다!', 1.5);
        ctx.fx.gunSmoke(sock, dir, false);
        return;
      }
      ctx.audio.gunshot(sock);
      ctx.fx.gunSmoke(sock.clone().addScaledVector(dir, 0.9), dir, true);
      ctx.camera.addShake(0.35);
      ctx.camera.kickFov(4);
      a.rig?.play('shoot', { duration: 0.4 });
      if (ctx.zones.insideWall(a.pos.z)) ctx.wanted.reportCrime('gunfire', a.pos.clone());
    } else if (w.category === 'bow') {
      this.ammo[w.id] = Math.max(0, (this.ammo[w.id] ?? 0) - 1);
      ctx.audio.bowRelease(sock);
      a.rig?.play('bow_release', { duration: 0.3 });
    } else {
      this.ammo[w.id] = Math.max(0, (this.ammo[w.id] ?? 0) - 1);
      ctx.audio.stoneThrow(sock);
      a.rig?.play('throw', { duration: 0.42 });
    }
    ctx.projectiles.fire(a, w, sock.clone(), dir.clone(), charge);
    ctx.stats.shots = (ctx.stats.shots ?? 0) + 1;
  }

  // ───────────────────────── 상호작용 ─────────────────────────

  private updateInteract(): void {
    const ctx = this.ctx;
    const a = this.actor;
    // F: 탈것 타기·탈취
    if (ctx.input.pressed('KeyF') && !ctx.hud.modalOpen && !ctx.hud.minigameOpen && !this.busy && a.canAct(ctx.now)) {
      if (ctx.vehicles.tryEnter()) return;
    }
    this.nearInteract = ctx.world.nearestInteractable(a.pos, 2.4);
    // 시스템 제공 상호작용 — 일반 상호작용보다 가까우면 우선
    this.nearOffer = null;
    let bestOffer: InteractOffer | null = null;
    for (const pr of this.providers) {
      const o = pr(a.pos);
      if (o && (!bestOffer || o.dist < bestOffer.dist)) bestOffer = o;
    }
    if (bestOffer) {
      const itD = this.nearInteract ? Math.hypot(this.nearInteract.x - a.pos.x, this.nearInteract.z - a.pos.z) : Infinity;
      if (bestOffer.dist < itD) {
        this.nearOffer = bestOffer;
        this.nearInteract = null;
      }
    }
    const vPrompt = ctx.vehicles.nearbyPrompt();
    if (this.nearOffer) {
      this.prompt = this.nearOffer.prompt;
      if (ctx.input.pressed('KeyE') && !ctx.hud.modalOpen && !ctx.hud.minigameOpen && !this.busy) this.nearOffer.run();
      return;
    }
    let wrestle: Actor | null = null;
    if (!this.nearInteract && this.current.category === 'unarmed') {
      a.forward(_fwd);
      ctx.actors.query(a.pos.x + _fwd.x * 0.8, a.pos.z + _fwd.z * 0.8, 0.9, (b) => {
        if (b !== a && !b.dead && !b.isDowned(ctx.now) && b.kind === 'npc' && !wrestle) wrestle = b;
      });
    }
    this.prompt = this.nearInteract ? interactPrompt(ctx, this.nearInteract) : vPrompt ? vPrompt : wrestle ? { key: 'E', text: '씨름 메치기' } : null;
    if (!ctx.input.pressed('KeyE') || ctx.hud.modalOpen || ctx.hud.minigameOpen || this.busy) return;
    if (this.nearInteract) {
      handleInteract(ctx, this.nearInteract);
      return;
    }
    if (wrestle) this.throwWrestle(wrestle);
  }

  private throwWrestle(b: Actor): void {
    const ctx = this.ctx;
    const a = this.actor;
    if (this.stamina < 12) {
      ctx.hud.hint('숨이 차다', 0.8);
      return;
    }
    this.stamina -= 12;
    a.yaw = yawTo(a.pos.x, a.pos.z, b.pos.x, b.pos.z);
    a.rig?.play('push', { duration: 0.5 });
    a.forward(_fwd);
    ctx.combat.applyHit(a, b, { damage: 9, stun: 55, knockback: 2.8, kind: 'fist', lethal: false, dir: _fwd.clone(), melee: true, knockdown: true, heavy: true });
    ctx.audio.land(b.pos);
    ctx.fx.dust(b.pos, 8, 0xb39a74, 0.6);
  }

  /** 우물: 기력 회복 */
  drinkWell(): void {
    if (this.wellCooldown > 0) {
      this.ctx.hud.hint('방금 마셨다', 1);
      return;
    }
    this.wellCooldown = 30;
    this.stamina = this.staminaMax;
    this.actor.hp = Math.min(this.actor.hpMax, this.actor.hp + 8);
    this.drunk = Math.max(0, this.drunk - 0.3);
    this.actor.rig?.play('interact', { duration: 0.9 });
    this.ctx.audio.splash(this.actor.pos);
    this.ctx.hud.hint('시원한 우물물을 들이켰다', 1.6);
  }

  // ───────────────────────── 리그 ─────────────────────────

  private updateRig(dt: number, forced?: RigLocomotion, speedOverride?: number, attached = false): void {
    const a = this.actor;
    const rig = a.rig;
    if (!rig) return;
    let loco: RigLocomotion = forced ?? 'idle';
    if (!forced) {
      if (this.mode === 'swim') loco = 'swim';
      else if (!this.grounded) loco = this.vy > 0 ? 'jump' : 'fall';
      else if (a.crouching) loco = this.speedNow > 0.3 ? 'crouch_walk' : 'crouch';
      else if (this.speedNow > 6.2) loco = 'sprint';
      else if (this.speedNow > 3) loco = 'run';
      else if (this.speedNow > 0.25) loco = 'walk';
    }
    const w = this.current;
    // 맨손 주먹 자세는 싸움 중에만 (공격·피격·조준 고정·막기·수배 중) — 평소엔 팔을 내리고 다님
    const now = this.ctx.now;
    if (rig.isPlaying() || a.blocking || this.lockTarget || now - a.lastHitTime < 1 || this.ctx.wanted.level > 0) this.guardUntil = now + 6;
    const relaxed = stanceOf(w) === 'fist' && now > this.guardUntil;
    const st: RigState = {
      locomotion: loco,
      speed: speedOverride ?? this.speedNow,
      stance: relaxed ? 'none' : stanceOf(w),
      aiming: (this.aiming || this.drawing) && !!w.ranged,
      aimPitch: this.ctx.camera.pitch * -1,
      blocking: a.blocking,
      drawProgress: this.drawing && w.ranged ? clamp(this.drawT / w.ranged.drawTime, 0, 1) : 0,
      lean: this.lean,
      lookYaw: clamp(angleDiff(this.ctx.camera.yaw, a.yaw), -1, 1) * 0.6,
    };
    if (!attached) {
      rig.root.position.copy(a.pos);
      rig.root.rotation.y = a.yaw;
    }
    rig.update(dt, st);
  }

  get speed(): number {
    return this.speedNow;
  }

  get isHanging(): boolean {
    return this.mode === 'hang';
  }

  serialize(): { pos: [number, number, number]; yaw: number; hp: number; money: number; weapons: string[]; slotSel: Record<number, string>; ammo: Record<string, number>; activeSlot: number } {
    const p = this.actor.pos;
    const out = this.ctx.interiors?.outsidePos();
    return {
      pos: out ?? [p.x, p.y, p.z],
      yaw: this.actor.yaw,
      hp: this.actor.hp,
      money: this.money,
      weapons: [...this.owned],
      slotSel: { ...this.slotSel },
      ammo: { ...this.ammo },
      activeSlot: this.activeSlot,
    };
  }

  restore(s: ReturnType<PlayerController['serialize']>): void {
    if (this.mode === 'hidden') this.unhide();
    this.owned = new Set(s.weapons);
    this.owned.add('fist');
    this.slotSel = { ...s.slotSel, 1: s.slotSel[1] ?? 'fist' };
    this.ammo = { ...s.ammo };
    this.money = s.money;
    const a = this.actor;
    a.hp = s.hp;
    a.dead = false;
    a.downedUntil = 0;
    a.bound = false;
    this.teleport(s.pos[0], s.pos[2], s.pos[1] + 0.2);
    a.yaw = s.yaw;
    this.weaponObjId = '__';
    this.selectSlot(s.activeSlot, true);
  }
}
