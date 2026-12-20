import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { CharacterRig, RigStance } from '../engine/assets/IAssetProvider';
import type { FactionId, MeleeAttackSpec, NpcRole, NpcTypeDef, WeaponDef } from '../core/types';

export type ActorKind = 'player' | 'npc';
export type HitResult = 'parried' | 'blocked' | 'guardbreak' | 'hit' | 'ko' | 'killed' | 'none';

/** 진행 중인 근접 공격 */
export interface AttackState {
  spec: MeleeAttackSpec;
  weapon: WeaponDef;
  heavy: boolean;
  combo: number;
  t: number;
  /** 이번 공격에 이미 맞은 대상 id */
  hit: Set<number>;
  hitProps: Set<number>;
  thrust: boolean;
}

/** 플레이어·NPC 공통 상태 */
export class Actor {
  readonly id: number;
  readonly kind: ActorKind;
  /** npc 타입 id ('player' 는 플레이어) */
  readonly type: string;
  readonly def: NpcTypeDef | null;
  faction: FactionId;
  role: NpcRole | 'player';
  female: boolean;
  /** 발바닥 위치 */
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  yaw = 0;
  radius = 0.36;
  height = 1.68;
  hp: number;
  hpMax: number;
  armor: number;
  /** 기절 게이지 (stun 누적 → 100 이면 쓰러짐) */
  stun = 0;
  dead = false;
  /** 기절(비살상 제압) 남은 시간 */
  downedUntil = 0;
  staggerUntil = 0;
  /** 막기 시작 시각 (저스트 패리 판정) */
  blockStart = -10;
  blocking = false;
  attack: AttackState | null = null;
  comboIndex = 0;
  comboTimer = 0;
  attackCooldown = 0;
  weapon: WeaponDef | null = null;
  rig: CharacterRig | null = null;
  collider: RAPIER.Collider | null = null;
  /** 넉백 속도 (수평) */
  readonly push = new THREE.Vector3();
  lastHitBy = -1;
  lastHitTime = -10;
  /** 결박 중 (플레이어 체포 진행) */
  bound = false;
  /** 은신 중 (보이지 않음) */
  hidden = false;
  /** 웅크리기 */
  crouching = false;
  /** 쓰러진 원인 */
  koByPlayer = false;
  money = 0;
  /** AI 가 노리는 대상 id (근접 판정 아군 오인 방지) */
  targetId = -1;
  /** 피해를 받았을 때 (AI 반응) */
  onHurt: ((from: Actor | null, result: HitResult) => void) | null = null;

  constructor(id: number, kind: ActorKind, type: string, def: NpcTypeDef | null) {
    this.id = id;
    this.kind = kind;
    this.type = type;
    this.def = def;
    this.faction = def?.faction ?? 'player';
    this.role = def?.role ?? 'player';
    this.female = def?.female ?? false;
    this.hpMax = def?.hp ?? 100;
    this.hp = this.hpMax;
    this.armor = def?.armor ?? 0;
  }

  get alive(): boolean {
    return !this.dead;
  }
  isDowned(now: number): boolean {
    return this.dead || this.downedUntil > now;
  }
  /** 행동 가능 (공격·이동) */
  canAct(now: number): boolean {
    return !this.dead && this.downedUntil <= now && this.staggerUntil <= now && !this.bound;
  }
  get isLaw(): boolean {
    return this.faction === 'law';
  }
  get chest(): THREE.Vector3 {
    return _chest.set(this.pos.x, this.pos.y + this.height * 0.72, this.pos.z);
  }
  forward(out: THREE.Vector3): THREE.Vector3 {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }
}

const _chest = new THREE.Vector3();

export function stanceOf(w: WeaponDef | null): RigStance {
  if (!w) return 'fist';
  switch (w.category) {
    case 'unarmed':
      return 'fist';
    case 'blunt':
      return 'blunt';
    case 'blade':
    case 'special':
      return 'blade';
    case 'polearm':
      return 'polearm';
    case 'throw':
      return 'throw';
    case 'bow':
      return 'bow';
    case 'gun':
      return 'gun';
  }
}

/** 행위자 공간 해시 (8 m 셀) — 근접 판정·인지에 사용 */
export class ActorIndex {
  readonly all = new Map<number, Actor>();
  private cells = new Map<number, Actor[]>();
  private cellOf = new Map<number, number>();
  private nextId = 1;
  private readonly size = 8;

  newId(): number {
    return this.nextId++;
  }

  private key(x: number, z: number): number {
    return (Math.floor(x / this.size) + 512) * 2048 + (Math.floor(z / this.size) + 512);
  }

  add(a: Actor): void {
    this.all.set(a.id, a);
    this.refresh(a);
  }

  remove(a: Actor): void {
    this.all.delete(a.id);
    const k = this.cellOf.get(a.id);
    if (k !== undefined) {
      const list = this.cells.get(k);
      if (list) {
        const i = list.indexOf(a);
        if (i >= 0) list.splice(i, 1);
      }
      this.cellOf.delete(a.id);
    }
  }

  refresh(a: Actor): void {
    const k = this.key(a.pos.x, a.pos.z);
    const old = this.cellOf.get(a.id);
    if (old === k) return;
    if (old !== undefined) {
      const list = this.cells.get(old);
      if (list) {
        const i = list.indexOf(a);
        if (i >= 0) list.splice(i, 1);
      }
    }
    let list = this.cells.get(k);
    if (!list) {
      list = [];
      this.cells.set(k, list);
    }
    list.push(a);
    this.cellOf.set(a.id, k);
  }

  get(id: number): Actor | undefined {
    return this.all.get(id);
  }

  /** 반경 내 행위자 순회 */
  query(x: number, z: number, r: number, cb: (a: Actor, d: number) => void): void {
    const s = this.size;
    const x0 = Math.floor((x - r) / s), x1 = Math.floor((x + r) / s);
    const z0 = Math.floor((z - r) / s), z1 = Math.floor((z + r) / s);
    const r2 = r * r;
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const list = this.cells.get((cx + 512) * 2048 + (cz + 512));
        if (!list) continue;
        for (const a of list) {
          const dx = a.pos.x - x, dz = a.pos.z - z;
          const d2 = dx * dx + dz * dz;
          if (d2 <= r2) cb(a, Math.sqrt(d2));
        }
      }
    }
  }
}
