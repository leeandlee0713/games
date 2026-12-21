import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { Door } from '../world/HanyangWorld';
import type { InteractOffer } from './PlayerController';
import type { NPC } from '../ai/NPC';
import type { RigLocomotion } from '../engine/assets/IAssetProvider';
import { G } from '../engine/PhysicsWorld';
import { formatMoney, localToWorld } from '../core/MathUtil';
import { rng } from '../core/Random';
import { openJumak } from './Interaction';

/**
 * 건물 실내: 문 앞에서 E 로 들어가면 그 건물 위 높은 곳에 방 하나를 지어 옮겨 놓음.
 * 지도 위 자리(x,z)는 그 건물 그대로라 미니맵·고을·추격은 바깥과 이어짐.
 * 방은 하나만 두고, 나가면 허묾.
 */
export type InteriorKind = 'choga' | 'giwa' | 'shop' | 'jumak' | 'office' | 'warehouse' | 'gibang';

interface RoomDef {
  label: string;
  w: number;
  d: number;
  h: number;
  floor: string;
  wall: string;
  owner: string[];
  pose: RigLocomotion;
  /** 밤(해시~묘시)에도 주인이 깨어 있나 */
  nightOwner: boolean;
}

const ROOMS: Record<InteriorKind, RoomDef> = {
  choga: { label: '초가', w: 6.6, d: 5.6, h: 2.7, floor: '#c39a52', wall: '#e4d8bd', owner: ['sangmin_m', 'sangmin_f'], pose: 'sit_ground', nightOwner: false },
  giwa: { label: '기와집', w: 9.0, d: 6.6, h: 3.2, floor: '#c9a35a', wall: '#ece4d0', owner: ['yangban', 'yangban_f'], pose: 'sit_ground', nightOwner: false },
  shop: { label: '가게', w: 7.6, d: 6.0, h: 3.0, floor: '#8e6236', wall: '#d9caa8', owner: ['merchant'], pose: 'rest_front', nightOwner: false },
  jumak: { label: '주막', w: 9.0, d: 7.0, h: 3.0, floor: '#8a7357', wall: '#c9b08a', owner: ['sangmin_f'], pose: 'rest_hips', nightOwner: true },
  office: { label: '관아', w: 12.0, d: 8.0, h: 4.2, floor: '#7d5630', wall: '#e8dfca', owner: ['saryeong'], pose: 'rest_behind', nightOwner: true },
  warehouse: { label: '곳간', w: 10.0, d: 7.0, h: 3.4, floor: '#7e6a52', wall: '#a8916e', owner: ['nobi'], pose: 'squat', nightOwner: false },
  gibang: { label: '기방', w: 9.0, d: 6.0, h: 3.0, floor: '#c9a35a', wall: '#efe6d2', owner: ['yangban_f'], pose: 'sit_ground', nightOwner: true },
};

/** 들어갈 수 없는 건물 (문만 달린 장식·굴 입구 등) */
const NO_ENTRY = /mine_entrance|watch_hut|sungnyemun|eupseong_gate|daemun|samun|pavilion|jonggak/;

export function interiorKindOf(d: Door): InteriorKind | null {
  const a = d.asset ?? '';
  if (NO_ENTRY.test(a)) return null;
  if (/jumak/.test(a)) return 'jumak';
  if (d.kind === 'shop' || /qing_shop/.test(a)) return 'shop';
  if (/gwana|gamyeong|oksa|station|tongunjeong/.test(a)) return 'office';
  if (/warehouse|shed|jochang/.test(a)) return 'warehouse';
  if (/gibang/.test(a)) return 'gibang';
  if (/giwa|waegwan_house/.test(a)) return 'giwa';
  return 'choga';
}

interface Spot {
  lx: number;
  lz: number;
  r: number;
  prompt: () => { text: string; detail?: string; disabled?: boolean };
  run: () => void;
}

type Collider = ReturnType<GameContext['physics']['addBox']>;

interface Room {
  door: Door;
  kind: InteriorKind;
  def: RoomDef;
  key: string;
  name: string;
  root: THREE.Group;
  colliders: Collider[];
  spots: Spot[];
  owner: NPC | null;
  ownerAwake: boolean;
  floorY: number;
  windows: THREE.MeshStandardMaterial[];
  lights: THREE.PointLight[];
  stormT: number;
}

const ROOM_LIFT = 240;
const matCache = new Map<string, THREE.MeshStandardMaterial>();
function mat(color: string, emissive?: string, rough = 0.88): THREE.MeshStandardMaterial {
  const k = `${color}|${emissive ?? ''}|${rough}`;
  let m = matCache.get(k);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, emissive: emissive ?? '#000000', emissiveIntensity: emissive ? 1 : 0 });
    matCache.set(k, m);
  }
  return m;
}
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 14);

const TALK: Record<InteriorKind, { day: string[]; night: string[] }> = {
  choga: {
    day: ['"보리밥이라도 드시고 가시려오?"', '"요새 쌀값이 금값이라 살기가 팍팍하오."', '"우리 집 양반은 장에 나갔소."', '"포졸들이 골목을 들쑤시고 다녀서 무섭다오."'],
    night: ['"이 밤중에 뉘시오?"', '"통금인데 어쩌자고 돌아다니시오."'],
  },
  giwa: {
    day: ['"어디서 온 뉘시기에 남의 사랑채에 함부로 드는가."', '"요즘 장안에 왈자들이 설쳐서 큰일이로다."', '"과거가 머지않았는데 글이 손에 잡히질 않는구나."', '"우리 집 청지기가 곧 올 터이니 용건이나 말하게."'],
    night: ['"이 야심한 밤에 무슨 일인가."'],
  },
  shop: {
    day: ['"구경하고 가시오. 값은 흥정하기 나름이오."', '"요새 송상 물건이 많이 들어왔소."', '"외상은 사절이오."'],
    night: ['"문 닫았소. 내일 오시오."'],
  },
  jumak: {
    day: ['"국밥 한 그릇 하고 가시오!"', '"저 구석 손님은 사흘째 외상이라오."', '"보부상들이 어젯밤 이 고개에 도적이 났다 합디다."'],
    night: ['"늦었어도 탁주는 있소."', '"방은 없어도 평상은 비었소."'],
  },
  office: {
    day: ['"무슨 일로 관아에 들었느냐."', '"사또께서는 지금 송사를 듣고 계시다."', '"억울한 일이 있으면 아뢰어라."'],
    night: ['"밤에는 숙직 사령뿐이다. 날 밝거든 오너라."'],
  },
  warehouse: {
    day: ['"주인 나리 곳간이오. 함부로 손대면 경을 치오."', '"쌀가마 세다가 날 새겠소."'],
    night: ['"…누구요?"'],
  },
  gibang: {
    day: ['"나으리, 한 곡조 들려 드릴까요?"', '"오늘은 별감 나리들이 오신다 하였사옵니다."'],
    night: ['"밤이 깊었사옵니다. 술상을 내올까요?"'],
  },
};

export class InteriorSystem {
  private room: Room | null = null;
  /** 문 키 → 털린 날 */
  private looted = new Map<string, number>();
  private petitioned = -1;
  private talked = new Map<string, number>();
  private savedDist: number | null = null;

  constructor(private ctx: GameContext) {}

  init(): void {
    this.ctx.player.providers.push((p) => this.offer(p));
  }

  get inside(): boolean {
    return !!this.room;
  }

  /** 저장할 때 쓸 바깥 자리 (실내에 있으면 문 앞) */
  outsidePos(): [number, number, number] | null {
    const r = this.room;
    if (!r) return null;
    const x = r.door.x + Math.sin(r.door.yaw) * 0.9, z = r.door.z + Math.cos(r.door.yaw) * 0.9;
    return [x, this.ctx.world.surfaceY(x, z, 50), z];
  }

  // ───────────────────────── 상호작용 ─────────────────────────

  private offer(pos: THREE.Vector3): InteractOffer | null {
    const ctx = this.ctx;
    if (ctx.vehicles.active || ctx.player.mode === 'hidden') return null;
    const r = this.room;
    if (r) {
      let best: Spot | null = null;
      let bd = Infinity;
      for (const s of r.spots) {
        const [wx, wz] = localToWorld(s.lx, s.lz, r.door.x, r.door.z, r.door.yaw);
        const d = Math.hypot(wx - pos.x, wz - pos.z);
        if (d < s.r && d < bd) {
          bd = d;
          best = s;
        }
      }
      if (!best) return null;
      const pr = best.prompt();
      const run = best.run;
      return { dist: bd * 0.5, prompt: { key: 'E', text: pr.text, detail: pr.detail, disabled: pr.disabled }, run: () => (pr.disabled ? ctx.audio.uiDeny() : run()) };
    }
    if (Math.abs(pos.y - ctx.world.surfaceY(pos.x, pos.z, pos.y + 1)) > 2.5) return null;
    let best: Door | null = null;
    let bd = 1.7;
    for (const list of [ctx.world.doors, ctx.world.extraDoors]) {
      for (const d of list) {
        const dx = d.x - pos.x, dz = d.z - pos.z;
        if (dx > bd || dx < -bd || dz > bd || dz < -bd) continue;
        const dist = Math.hypot(dx, dz);
        if (dist < bd && interiorKindOf(d)) {
          bd = dist;
          best = d;
        }
      }
    }
    if (!best) return null;
    const door = best;
    const kind = interiorKindOf(door)!;
    const def = ROOMS[kind];
    const night = this.isNight();
    const awake = !night || def.nightOwner;
    const detail = kind === 'shop' && night ? '문이 닫혔다 — 몰래 들어간다' : !awake ? '모두 잠들었다 — 조용히 들어간다' : kind === 'office' ? '벌금·격쟁·관아 소식' : kind === 'jumak' ? '국밥·탁주·잠자리' : undefined;
    return { dist: bd, prompt: { key: 'E', text: `${def.label}에 들어가기`, detail }, run: () => this.enter(door, kind) };
  }

  private isNight(): boolean {
    const h = this.ctx.time.hour;
    return h >= 22 || h < 5;
  }

  private doorKey(d: Door): string {
    return `${Math.round(d.x * 2)},${Math.round(d.z * 2)}`;
  }

  // ───────────────────────── 출입 ─────────────────────────

  enter(door: Door, kind: InteriorKind): void {
    const ctx = this.ctx;
    if (this.room) this.dispose();
    const def = ROOMS[kind];
    const floorY = ctx.terrain.heightAt(door.x, door.z) + ROOM_LIFT;
    const root = new THREE.Group();
    root.name = `interior_${kind}`;
    root.position.set(door.x, floorY, door.z);
    root.rotation.y = door.yaw;
    root.updateMatrixWorld(true);
    const room: Room = {
      door, kind, def, key: this.doorKey(door), name: def.label, root, colliders: [], spots: [], owner: null,
      ownerAwake: !this.isNight() || def.nightOwner, floorY, windows: [], lights: [], stormT: 0,
    };
    this.room = room;
    this.buildShell(room);
    this.furnish(room);
    ctx.renderer.scene.add(root);
    // 바닥 (NPC 용)
    const cs = [[-def.w / 2, -def.d], [def.w / 2, -def.d], [-def.w / 2, 0], [def.w / 2, 0]].map(([lx, lz]) => localToWorld(lx, lz, door.x, door.z, door.yaw));
    ctx.world.interiorFloor = {
      x0: Math.min(...cs.map((c) => c[0])), x1: Math.max(...cs.map((c) => c[0])),
      z0: Math.min(...cs.map((c) => c[1])), z1: Math.max(...cs.map((c) => c[1])), y: floorY,
    };
    if (room.ownerAwake) this.spawnOwner(room);
    // 플레이어를 문 안쪽으로
    const [px, pz] = localToWorld(0, -1.7, door.x, door.z, door.yaw);
    ctx.player.teleport(px, pz, floorY + 0.02);
    ctx.player.actor.yaw = door.yaw + Math.PI;
    ctx.camera.yaw = door.yaw + Math.PI;
    ctx.camera.pitch = -0.3;
    if (this.savedDist === null) this.savedDist = ctx.camera.distance;
    ctx.camera.distance = Math.min(ctx.camera.distance, 3.0);
    ctx.audio.uiConfirm();
    ctx.hud.setFade(0.6);
    setTimeout(() => ctx.hud.setFade(0), 260);
    ctx.hud.notify(`${room.name}에 들었다${room.ownerAwake ? '' : ' — 집안이 잠들어 있다'}`, 'quiet', 2.2);
  }

  exit(forced = false): void {
    const ctx = this.ctx;
    const r = this.room;
    if (!r) return;
    const d = r.door;
    this.dispose();
    const x = d.x + Math.sin(d.yaw) * 0.9, z = d.z + Math.cos(d.yaw) * 0.9;
    ctx.player.teleport(x, z);
    ctx.player.actor.yaw = d.yaw;
    ctx.camera.yaw = d.yaw;
    if (!forced) ctx.audio.uiConfirm();
    ctx.hud.setFade(0.5);
    setTimeout(() => ctx.hud.setFade(0), 220);
  }

  private dispose(): void {
    const ctx = this.ctx;
    const r = this.room;
    if (!r) return;
    this.room = null;
    r.root.removeFromParent();
    r.root.traverse((o) => {
      const l = o as THREE.PointLight;
      if (l.isPointLight) l.dispose();
    });
    for (const c of r.colliders) ctx.physics.removeCollider(c);
    if (this.savedDist !== null) ctx.camera.distance = this.savedDist;
    this.savedDist = null;
    if (r.owner && !r.owner.removed) ctx.npcs.despawn(r.owner);
    ctx.world.interiorFloor = null;
  }

  // ───────────────────────── 매 프레임 ─────────────────────────

  update(dt: number): void {
    const ctx = this.ctx;
    const r = this.room;
    if (!r) return;
    const p = ctx.player.actor.pos;
    // 체포·사망·순간이동 등으로 방을 벗어났으면 허묾
    const [cx, cz] = localToWorld(0, -r.def.d / 2, r.door.x, r.door.z, r.door.yaw);
    if (Math.abs(p.y - r.floorY) > 6 || Math.hypot(p.x - cx, p.z - cz) > r.def.w + r.def.d) {
      this.dispose();
      return;
    }
    // 창호지 밝기 (낮엔 밝고 밤엔 어둑)
    const day = 1 - ctx.time.night01;
    for (const m of r.windows) m.emissiveIntensity = 0.08 + 0.75 * day;
    // 수배 중이면 포졸이 문 앞에 모여 들이닥침
    if (ctx.wanted.level > 0) {
      let near = false;
      ctx.actors.query(r.door.x, r.door.z, 9, (a) => {
        if (a.faction === 'law' && !a.dead && Math.abs(a.pos.y - r.floorY) > 20 && !a.isDowned(ctx.now)) near = true;
      });
      r.stormT = near ? r.stormT + dt : Math.max(0, r.stormT - dt);
      if (r.stormT > 2.5) {
        ctx.hud.notify('포졸들이 문을 박차고 들이닥쳤다!', 'warn', 2.5);
        this.exit(true);
        const a = ctx.player.actor;
        a.staggerUntil = ctx.now + 0.9;
        a.rig?.play('stagger', { duration: 0.9 });
      }
    } else r.stormT = 0;
  }

  // ───────────────────────── 방 짓기 ─────────────────────────

  /** 방 안 좌표(x 오른쪽, y 바닥에서 위, z 문 쪽 0 → 안쪽 −)에 상자 */
  private box(r: Room, lx: number, ly: number, lz: number, w: number, h: number, d: number, color: string | THREE.Material, collide = true, cast = true): THREE.Mesh {
    const m = new THREE.Mesh(BOX, typeof color === 'string' ? mat(color) : color);
    m.scale.set(w, h, d);
    m.position.set(lx, ly + h / 2, lz);
    m.castShadow = cast;
    m.receiveShadow = true;
    r.root.add(m);
    if (collide) {
      const base = new THREE.Vector3(r.door.x, r.floorY, r.door.z);
      r.colliders.push(this.ctx.physics.addBoxLocal(base, r.door.yaw, [lx, ly + h / 2, lz], [w / 2, h / 2, d / 2], undefined, G.STATIC, 'interior'));
    }
    return m;
  }

  private cyl(r: Room, lx: number, ly: number, lz: number, rad: number, h: number, color: string, collide = true): THREE.Mesh {
    const m = new THREE.Mesh(CYL, mat(color, undefined, 0.6));
    m.scale.set(rad * 2, h, rad * 2);
    m.position.set(lx, ly + h / 2, lz);
    m.castShadow = true;
    m.receiveShadow = true;
    r.root.add(m);
    if (collide) {
      const base = new THREE.Vector3(r.door.x, r.floorY, r.door.z);
      r.colliders.push(this.ctx.physics.addBoxLocal(base, r.door.yaw, [lx, ly + h / 2, lz], [rad * 0.8, h / 2, rad * 0.8], undefined, G.STATIC, 'interior'));
    }
    return m;
  }

  private asset(r: Room, id: string, lx: number, lz: number, yaw = 0, scale = 1): void {
    const ctx = this.ctx;
    if (!ctx.assets.entry(id)) return;
    const o = ctx.assets.create(id, {});
    o.position.set(lx, 0, lz);
    o.rotation.y = yaw;
    o.scale.setScalar(scale);
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
    r.root.add(o);
  }

  private lamp(r: Room, lx: number, lz: number, standH = 0.9, power = 1): void {
    this.box(r, lx, 0, lz, 0.22, 0.05, 0.22, '#3a2a1a', false);
    this.box(r, lx, 0.05, lz, 0.05, standH, 0.05, '#4a3420', false);
    this.box(r, lx, standH + 0.05, lz, 0.16, 0.08, 0.16, mat('#ffd28a', '#ffb54a'), false, false);
    const l = new THREE.PointLight(0xffc27a, 9 * power, 9 + 3 * power, 1.6);
    l.position.set(lx, standH + 0.35, lz);
    r.root.add(l);
    r.lights.push(l);
  }

  private window(r: Room, lx: number, lz: number, w: number, side: 'L' | 'R' | 'B'): void {
    const m = mat('#f3ecd6', '#fff3d6');
    const mm = m.clone();
    r.windows.push(mm);
    const y = 0.9, h = 1.0;
    if (side === 'B') this.box(r, lx, y, lz, w, h, 0.04, mm, false, false);
    else this.box(r, lx, y, lz, 0.04, h, w, mm, false, false);
    // 살
    const n = Math.max(2, Math.round(w / 0.28));
    for (let i = 1; i < n; i++) {
      const t = -w / 2 + (w * i) / n;
      if (side === 'B') this.box(r, lx + t, y, lz + 0.02, 0.025, h, 0.02, '#6b4a2a', false, false);
      else this.box(r, lx + (side === 'L' ? 0.02 : -0.02), y, lz + t, 0.02, h, 0.025, '#6b4a2a', false, false);
    }
    this.box(r, lx, y + h / 2, lz, side === 'B' ? w : 0.06, 0.03, side === 'B' ? 0.06 : w, '#6b4a2a', false, false);
  }

  private buildShell(r: Room): void {
    const { w, d, h } = r.def;
    const T = 0.25;
    const wood = '#5b3b20';
    // 바닥·천장·벽
    this.box(r, 0, -0.3, -d / 2, w + 2 * T, 0.3, d + 2 * T, r.def.floor);
    this.box(r, 0, h, -d / 2, w + 2 * T, 0.25, d + 2 * T, '#6e4b2c');
    this.box(r, -w / 2 - T / 2, 0, -d / 2, T, h, d, r.def.wall);
    this.box(r, w / 2 + T / 2, 0, -d / 2, T, h, d, r.def.wall);
    this.box(r, 0, 0, -d - T / 2, w, h, T, r.def.wall);
    this.box(r, 0, 0, T / 2, w, h, T, r.def.wall);
    // 서까래·대들보
    for (let x = -w / 2 + 0.6; x < w / 2; x += 0.9) this.box(r, x, h - 0.12, -d / 2, 0.1, 0.1, d, '#4e321b', false, false);
    this.box(r, 0, h - 0.3, -d / 2, w, 0.22, 0.24, wood, false, false);
    // 기둥
    for (const sx of [-1, 1]) for (const z of [-0.12, -d + 0.12]) this.box(r, sx * (w / 2 - 0.12), 0, z, 0.24, h, 0.24, r.kind === 'office' ? '#8e2a1e' : wood, false, false);
    // 문짝 (안쪽에서 본 문)
    this.box(r, 0, 0, -0.02, 1.2, 2.1, 0.06, '#6b4a2a', false, false);
    const dm = mat('#f3ecd6', '#fff3d6').clone();
    r.windows.push(dm);
    this.box(r, 0, 0.9, -0.06, 1.0, 1.0, 0.02, dm, false, false);
    for (let i = 1; i < 4; i++) this.box(r, -0.5 + i * 0.25, 0.9, -0.075, 0.02, 1.0, 0.02, '#6b4a2a', false, false);
    // 창
    if (r.kind !== 'warehouse') {
      this.window(r, -w / 2 + 0.03, -d * 0.45, Math.min(1.6, d * 0.35), 'L');
      this.window(r, w / 2 - 0.03, -d * 0.45, Math.min(1.6, d * 0.35), 'R');
    }
    // 나가는 자리
    r.spots.push({ lx: 0, lz: -0.6, r: 0.85, prompt: () => ({ text: '밖으로 나가기' }), run: () => this.exit() });
  }

  private ownerSpot(r: Room, lx: number, lz: number): void {
    r.spots.push({
      lx, lz, r: 1.8,
      prompt: () => (r.owner && !r.owner.dead ? { text: `${r.owner.def2.label}과(와) 이야기하기` } : { text: '아무도 없다', disabled: true }),
      run: () => this.talk(r),
    });
  }

  private furnish(r: Room): void {
    const { w, d } = r.def;
    const kind = r.kind;
    if (kind === 'choga' || kind === 'giwa' || kind === 'gibang') {
      // 이부자리
      this.box(r, -w / 2 + 0.8, 0, -d + 0.55, 1.2, 0.18, 0.7, '#9b3b3b');
      this.box(r, -w / 2 + 0.8, 0.18, -d + 0.55, 1.15, 0.16, 0.68, '#34557d', false);
      this.box(r, -w / 2 + 0.8, 0.34, -d + 0.55, 1.1, 0.12, 0.66, '#d8c79c', false);
      r.spots.push({ lx: -w / 2 + 0.8, lz: -d + 1.3, r: 1.1, prompt: () => this.sleepPrompt(r), run: () => this.sleep(r) });
      // 반닫이
      const cx = w / 2 - 0.9;
      this.box(r, cx, 0, -d + 0.4, 1.2, 0.72, 0.5, kind === 'choga' ? '#6b4423' : '#5a2f1a');
      this.box(r, cx, 0.45, -d + 0.14, 0.3, 0.18, 0.02, mat('#b08d3c', undefined, 0.4), false, false);
      if (kind === 'giwa') this.box(r, cx, 0.72, -d + 0.4, 1.1, 0.5, 0.45, '#5a2f1a');
      r.spots.push({ lx: cx, lz: -d + 1.1, r: 1.0, prompt: () => this.stealPrompt(r, '반닫이 뒤지기'), run: () => this.steal(r) });
      // 소반
      this.box(r, 0.2, 0, -d / 2 - 0.2, 0.5, 0.22, 0.5, '#6b4423');
      this.box(r, 0.2, 0.22, -d / 2 - 0.2, 0.75, 0.05, 0.75, '#7a5230', false);
      this.cyl(r, 0.05, 0.27, -d / 2 - 0.3, 0.09, 0.08, '#b08d3c', false);
      this.cyl(r, 0.35, 0.27, -d / 2 - 0.1, 0.08, 0.06, '#e8e1cf', false);
      this.lamp(r, -w / 2 + 0.45, -1.1, 0.8, kind === 'choga' ? 0.8 : 1.1);
      if (kind === 'choga') {
        this.asset(r, 'prop_jar', w / 2 - 0.55, -0.9, 0.4, 0.9);
        r.spots.push({ lx: w / 2 - 0.9, lz: -0.9, r: 0.9, prompt: () => ({ text: '물독에서 물 마시기', detail: '기력 회복' }), run: () => this.ctx.player.drinkWell() });
      }
      if (kind === 'giwa' || kind === 'gibang') {
        // 병풍
        const pw = Math.min(3.6, w * 0.45), n = 8;
        for (let i = 0; i < n; i++) {
          const x = -pw / 2 + (pw * (i + 0.5)) / n;
          this.box(r, x + 0.8, 0, -d + 0.1 + (i % 2) * 0.06, pw / n - 0.02, 1.5, 0.03, i % 2 ? '#d9c79b' : '#cdb88a', false);
          this.box(r, x + 0.8, 0.45, -d + 0.08 + (i % 2) * 0.06, pw / n - 0.15, 0.6, 0.01, ['#5c7a52', '#8c3b2e', '#3f5a7a', '#6b6b40'][i % 4], false, false);
        }
        this.lamp(r, w / 2 - 0.5, -1.2, 0.8, 0.9);
      }
      if (kind === 'giwa') {
        // 책장·서안
        this.box(r, w / 2 - 0.3, 0, -d / 2 + 0.6, 0.4, 1.6, 1.2, '#5a3a20');
        for (let i = 0; i < 4; i++) this.box(r, w / 2 - 0.52, 0.2 + i * 0.38, -d / 2 + 0.6, 0.02, 0.25, 1.0, ['#3a4a6a', '#7a3a2a', '#c8b68a', '#4a5a3a'][i], false, false);
        this.box(r, -0.6, 0, -1.6, 1.1, 0.32, 0.5, '#5a3a20');
        this.box(r, -0.6, 0.32, -1.6, 0.6, 0.01, 0.35, '#f2ecdc', false, false);
        r.spots.push({ lx: -0.6, lz: -1.0, r: 0.9, prompt: () => ({ text: '서책 펼쳐 보기', detail: '한 시진이 흐른다' }), run: () => this.read() });
      }
      if (kind === 'gibang') {
        this.box(r, -1.2, 0, -2.2, 1.2, 0.12, 0.4, '#7a4a28');
        for (let i = 0; i < 12; i++) this.box(r, -1.7 + i * 0.09, 0.12, -2.2, 0.01, 0.06, 0.36, '#e8d9b0', false, false);
        r.spots.push({ lx: 0.2, lz: -d / 2 + 0.6, r: 1.2, prompt: () => this.gibangPrompt(), run: () => this.gibang() });
      }
      this.ownerAt(r, 1.4, -d / 2 - 0.3);
      return;
    }
    if (kind === 'shop') {
      this.box(r, 0, 0, -2.1, w - 2.0, 0.9, 0.6, '#6b4423');
      this.box(r, 0, 0.9, -2.1, w - 1.9, 0.05, 0.7, '#7d5230', false);
      // 선반과 물건
      for (let i = 0; i < 3; i++) this.box(r, 0, 0.5 + i * 0.6, -d + 0.25, w - 1.0, 0.04, 0.4, '#5a3a20', false);
      this.box(r, 0, 0, -d + 0.25, w - 1.0, 0.04, 0.4, '#5a3a20');
      const goods = ['#8c3b2e', '#3f5a7a', '#c8b68a', '#5c7a52', '#b08d3c', '#e8e1cf'];
      for (let i = 0; i < 3; i++)
        for (let x = -w / 2 + 0.9; x < w / 2 - 0.9; x += 0.45) {
          const hh = 0.18 + ((x * 7 + i) % 3) * 0.06;
          this.box(r, x, 0.54 + i * 0.6, -d + 0.25, 0.32, hh, 0.3, goods[Math.abs(Math.round(x * 3 + i)) % goods.length], false);
        }
      this.asset(r, 'prop_jar', -w / 2 + 0.6, -1.0, 0, 1);
      this.asset(r, 'prop_jar', -w / 2 + 0.6, -1.7, 1, 0.8);
      this.box(r, w / 2 - 1.6, 0.95, -2.1, 0.35, 0.18, 0.25, '#4a2a18', false);
      this.lamp(r, w / 2 - 0.5, -1.0, 0.9, 1.1);
      r.spots.push({ lx: -0.6, lz: -1.4, r: 1.2, prompt: () => this.shopPrompt(r), run: () => this.shop(r) });
      r.spots.push({ lx: w / 2 - 1.6, lz: -1.45, r: 0.8, prompt: () => this.stealPrompt(r, '돈궤 털기'), run: () => this.steal(r) });
      this.ownerAt(r, 0, -3.1);
      return;
    }
    if (kind === 'jumak') {
      // 평상 둘
      for (const x of [-w / 2 + 1.6, -w / 2 + 1.6]) void x;
      this.box(r, -w / 2 + 1.5, 0, -2.4, 2.4, 0.45, 1.8, '#7a5230');
      this.box(r, -w / 2 + 1.5, 0, -5.0, 2.4, 0.45, 1.8, '#7a5230');
      this.box(r, -w / 2 + 1.5, 0.45, -2.4, 0.7, 0.25, 0.7, '#6b4423', false);
      this.cyl(r, -w / 2 + 1.4, 0.7, -2.5, 0.12, 0.1, '#e8e1cf', false);
      this.cyl(r, -w / 2 + 1.7, 0.7, -2.3, 0.1, 0.14, '#8a6a4a', false);
      // 부뚜막과 가마솥
      this.box(r, w / 2 - 1.3, 0, -d + 1.0, 2.2, 0.8, 1.4, '#8a6a4a');
      this.cyl(r, w / 2 - 1.3, 0.75, -d + 1.0, 0.5, 0.35, '#222222', false);
      const fire = new THREE.PointLight(0xff8a3a, 6, 7, 1.8);
      fire.position.set(w / 2 - 1.3, 0.5, -d + 0.2);
      r.root.add(fire);
      r.lights.push(fire);
      for (let i = 0; i < 4; i++) this.asset(r, 'prop_jangdok', w / 2 - 0.55, -1.0 - i * 0.9, i, 0.75);
      this.lamp(r, 0, -d / 2, 1.4, 1.4);
      r.spots.push({ lx: w / 2 - 1.3, lz: -d + 2.3, r: 1.3, prompt: () => ({ text: '주모에게 주문하기', detail: '국밥·탁주·장죽', disabled: this.ctx.wanted.level > 0 }), run: () => void openJumak(this.ctx, { ref: '주막' } as never) });
      r.spots.push({ lx: -w / 2 + 2.9, lz: -5.0, r: 1.2, prompt: () => this.sleepPrompt(r), run: () => this.sleep(r) });
      this.ownerAt(r, w / 2 - 2.6, -d + 1.6);
      return;
    }
    if (kind === 'office') {
      // 대청 단과 사또 자리
      this.box(r, 0, 0, -d + 1.3, w - 2, 0.5, 2.4, '#7d5230');
      this.box(r, 0, 0.5, -d + 1.0, 2.2, 0.7, 0.9, '#5a2f1a');
      this.box(r, 0, 0.5, -d + 0.4, 0.9, 1.2, 0.5, '#8e2a1e');
      // 일월오봉도
      this.box(r, 0, 0.5, -d + 0.1, 4.2, 2.6, 0.04, '#2f5a6a', false);
      this.box(r, -1.2, 2.3, -d + 0.13, 0.5, 0.5, 0.02, '#c8322a', false, false);
      this.box(r, 1.2, 2.3, -d + 0.13, 0.5, 0.5, 0.02, '#ecebe6', false, false);
      for (let i = 0; i < 5; i++) this.box(r, -1.6 + i * 0.8, 0.5, -d + 0.12, 0.6, 1.0 + (i % 2 ? 0.2 : 0.6), 0.02, '#3d6b4a', false, false);
      // 붉은 기둥 줄
      for (const sx of [-1, 1]) for (const z of [-2.2, -4.6]) this.box(r, sx * (w / 2 - 1.6), 0, z, 0.32, r.def.h, 0.32, '#8e2a1e');
      // 깃발·형틀
      this.box(r, -w / 2 + 0.8, 0, -2.0, 0.08, 2.6, 0.08, '#4a3420', false);
      this.box(r, -w / 2 + 0.8, 1.6, -1.6, 0.02, 0.9, 0.7, '#c8a02a', false, false);
      this.lamp(r, -2.2, -d + 2.0, 1.3, 1.6);
      this.lamp(r, 2.2, -d + 2.0, 1.3, 1.6);
      this.lamp(r, -w / 2 + 1.0, -1.4, 1.3, 1.2);
      // 관아 궤
      this.box(r, w / 2 - 0.9, 0, -2.2, 1.1, 0.8, 0.6, '#4a2a18');
      r.spots.push({ lx: 0, lz: -d + 3.2, r: 1.6, prompt: () => ({ text: '관원에게 아뢰기', detail: '벌금·격쟁·고을 소식' }), run: () => void this.office(r) });
      r.spots.push({ lx: w / 2 - 0.9, lz: -1.5, r: 0.9, prompt: () => this.stealPrompt(r, '관아 궤짝 뒤지기'), run: () => this.steal(r) });
      this.ownerAt(r, 1.6, -d + 3.0);
      return;
    }
    // 곳간
    for (let i = 0; i < 6; i++) {
      const x = -w / 2 + 1.0 + (i % 3) * 1.1, z = -d + 0.8 + Math.floor(i / 3) * 1.4;
      for (let k = 0; k < 3; k++) this.box(r, x, k * 0.42, z, 1.0, 0.42, 0.7, k % 2 ? '#c8b58a' : '#d4c298', k === 0);
    }
    for (let i = 0; i < 3; i++) this.box(r, w / 2 - 1.0, 0, -d + 1.0 + i * 1.2, 1.0, 0.8 + (i % 2) * 0.3, 1.0, '#6b4a2a');
    this.lamp(r, -w / 2 + 0.6, -1.2, 1.2, 1.0);
    r.spots.push({ lx: -w / 2 + 2.1, lz: -d + 3.2, r: 1.3, prompt: () => this.stealPrompt(r, '쌀가마 짊어지기'), run: () => this.steal(r) });
    this.ownerAt(r, 0.8, -d / 2);
  }

  private ownerAt(r: Room, lx: number, lz: number): void {
    (r as Room & { ownerLX?: number; ownerLZ?: number }).ownerLX = lx;
    (r as Room & { ownerLX?: number; ownerLZ?: number }).ownerLZ = lz;
    this.ownerSpot(r, lx, lz);
  }

  private spawnOwner(r: Room): void {
    const ctx = this.ctx;
    const ex = r as Room & { ownerLX?: number; ownerLZ?: number };
    if (ex.ownerLX === undefined || ex.ownerLZ === undefined) return;
    const [x, z] = localToWorld(ex.ownerLX, ex.ownerLZ, r.door.x, r.door.z, r.door.yaw);
    const types = r.def.owner.filter((t) => ctx.data.npc.types[t]);
    if (!types.length) return;
    const n = ctx.npcs.spawn(rng.pick(types), x, z, 'ambient');
    if (!n) return;
    n.pos.set(x, r.floorY, z);
    const face = r.door.yaw;
    n.yaw = face;
    n.keepUntil = Infinity;
    n.home.set(x, 0, z);
    const pose = r.def.pose;
    let cried = false;
    n.brain = {
      state: 'interior',
      think: () => {
        n.stop();
        n.locoOverride = n.targetId >= 0 ? null : pose;
        if (!cried) n.yaw = face;
      },
      onHurt: () => {
        if (cried) return;
        cried = true;
        ctx.bus.emit('bark', { actorId: n.id, text: '"사람 살려! 강도야!"', duration: 2.5 });
        ctx.wanted.forceCrime(r.kind === 'giwa' ? 'assault_yangban' : 'assault_citizen', new THREE.Vector3(r.door.x, 0, r.door.z));
      },
    };
    r.owner = n;
  }

  // ───────────────────────── 행동 ─────────────────────────

  private talk(r: Room): void {
    const ctx = this.ctx;
    const n = r.owner;
    if (!n || n.dead) return;
    const lines = TALK[r.kind][this.isNight() ? 'night' : 'day'];
    ctx.bus.emit('bark', { actorId: n.id, text: rng.pick(lines), duration: 3.2 });
    ctx.player.actor.rig?.play('interact', { duration: 0.5 });
    // 하루 한 번 대접
    if (this.talked.get(r.key) !== ctx.time.day && (r.kind === 'choga' || r.kind === 'jumak') && rng.chance(0.5)) {
      this.talked.set(r.key, ctx.time.day);
      const p = ctx.player;
      p.stamina = Math.min(p.staminaMax, p.stamina + 30);
      setTimeout(() => ctx.hud.notify('주인이 숭늉 한 사발을 내주었다 (기력 +30)', 'quiet', 2.4), 900);
    }
  }

  private sleepPrompt(r: Room): { text: string; detail?: string; disabled?: boolean } {
    const ctx = this.ctx;
    const fee = this.sleepFee(r);
    if (ctx.wanted.level > 0) return { text: '눈 붙이기', detail: '쫓기는 몸으로는 잠이 오지 않는다', disabled: true };
    if (!r.owner) return { text: '몰래 눈 붙이기', detail: '들키면 쫓겨난다' };
    return { text: fee > 0 ? `하룻밤 묵기 — ${formatMoney(fee)}` : '눈 붙이기', detail: this.isNight() ? '아침까지 잔다' : '두 시진 쉰다', disabled: ctx.player.money < fee };
  }

  private sleepFee(r: Room): number {
    if (!r.owner) return 0;
    return r.kind === 'jumak' ? 4 : r.kind === 'giwa' || r.kind === 'gibang' ? 20 : 3;
  }

  private sleep(r: Room): void {
    const ctx = this.ctx;
    const p = ctx.player;
    const fee = this.sleepFee(r);
    if (fee > 0) p.addMoney(-fee);
    const caught = !r.owner && rng.chance(0.25);
    ctx.hud.setFade(0.95);
    p.busy = true;
    setTimeout(() => {
      const h = ctx.time.hour;
      const night = h >= 20 || h < 5;
      ctx.time.jumpToHour(caught ? (h + 1) % 24 : night ? 6 : (h + 4) % 24);
      p.actor.hp = Math.min(p.actor.hpMax, p.actor.hp + (caught ? 10 : 60));
      p.stamina = p.staminaMax;
      p.drunk = 0;
      p.busy = false;
      ctx.hud.setFade(0);
      if (caught) {
        ctx.hud.notify('"웬 놈이 남의 집에서 자빠져 자?" — 쫓겨났다', 'warn', 2.8);
        this.exit(true);
      } else ctx.hud.notify(night ? '푹 자고 일어났다 — 혈기와 기력이 돌았다' : '한숨 돌렸다', 'quiet', 2.6);
    }, 900);
  }

  private read(): void {
    const ctx = this.ctx;
    ctx.hud.setFade(0.7);
    setTimeout(() => {
      ctx.time.jumpToHour((ctx.time.hour + 2) % 24);
      ctx.hud.setFade(0);
      const lines = ['《소학》을 펼쳤다 — 글자가 눈에 들어오지 않는다', '《동국여지승람》 — 팔도 고을과 길이 적혀 있다', '《열하일기》 필사본 — 청나라 이야기가 흥미롭다', '족보를 들춰 보았다 — 이 집안도 대단하지는 않다'];
      ctx.hud.notify(rng.pick(lines), 'quiet', 3);
    }, 600);
  }

  private stealPrompt(r: Room, text: string): { text: string; detail?: string; disabled?: boolean } {
    const ctx = this.ctx;
    if (this.looted.get(r.key) === ctx.time.day) return { text, detail: '이미 털었다', disabled: true };
    const crime = r.kind === 'office' ? '관아 물건 — 큰 죄' : r.owner && !r.owner.dead && !r.owner.isDowned(ctx.now) ? '주인이 보고 있다 — 들키면 절도' : '집안이 잠들었다 — 소리 나면 들킨다';
    return { text, detail: crime };
  }

  private steal(r: Room): void {
    const ctx = this.ctx;
    const p = ctx.player;
    this.looted.set(r.key, ctx.time.day);
    p.actor.rig?.play('interact', { duration: 0.9 });
    const doorPos = new THREE.Vector3(r.door.x, ctx.terrain.heightAt(r.door.x, r.door.z), r.door.z);
    let msg = '';
    switch (r.kind) {
      case 'choga': {
        const m = rng.int(2, 14);
        p.addMoney(m);
        msg = `엽전 ${m}푼을 챙겼다`;
        break;
      }
      case 'giwa':
      case 'gibang': {
        const m = rng.int(15, 70);
        p.addMoney(m);
        msg = `엽전 ${m}푼을 챙겼다`;
        if (rng.chance(0.4)) {
          ctx.economy.give('brass_bowl', 1);
          msg += ' · 놋그릇 한 벌';
        }
        break;
      }
      case 'shop': {
        const m = rng.int(20, 60);
        p.addMoney(m);
        msg = `돈궤에서 ${m}푼을 쓸어 담았다`;
        break;
      }
      case 'office': {
        const m = rng.int(60, 160);
        p.addMoney(m);
        msg = `관아 궤짝에서 ${m}푼`;
        if (rng.chance(0.3)) {
          ctx.economy.give('hopae_forged', 1);
          msg += ' · 빈 호패';
        }
        break;
      }
      case 'warehouse':
        ctx.economy.give('stolen_rice', 1);
        msg = '쌀가마 하나를 짊어졌다';
        break;
      case 'jumak':
        break;
    }
    ctx.audio.coin();
    ctx.hud.notify(msg, 'seal', 2.6);
    const crime = r.kind === 'office' ? 'gwana_theft' : r.kind === 'warehouse' ? 'warehouse_theft' : 'theft';
    const owner = r.owner;
    if (owner && !owner.dead && !owner.isDowned(ctx.now)) {
      ctx.bus.emit('bark', { actorId: owner.id, text: r.kind === 'office' ? '"이놈! 관아 물건에 손을 대?"' : '"도둑이야! 도둑 잡아라!"', duration: 2.6 });
      ctx.wanted.forceCrime(crime, doorPos);
    } else if (r.kind === 'office' || rng.chance(0.22)) {
      setTimeout(() => ctx.hud.notify('안쪽에서 인기척이… "도둑이야!"', 'warn', 2.4), 700);
      ctx.wanted.forceCrime(crime, doorPos);
    }
  }

  private shopPrompt(r: Room): { text: string; detail?: string; disabled?: boolean } {
    const ctx = this.ctx;
    if (!r.owner) return { text: '물건 사기', detail: '주인이 없다', disabled: true };
    if (ctx.wanted.level > 0) return { text: '물건 사기', detail: '수배 중에는 상대해 주지 않는다', disabled: true };
    const s = ctx.economy.shopNear(r.door.x, r.door.z, 16);
    return { text: s ? s.name : '물건 사기', detail: s ? '가게 주인과 흥정' : '요깃거리·약' };
  }

  private shop(r: Room): void {
    const ctx = this.ctx;
    const s = ctx.economy.shopNear(r.door.x, r.door.z, 16);
    if (s) {
      ctx.economy.openShopFor(s);
      return;
    }
    void this.generalShop();
  }

  /** 상점 자료가 없는 가게: 요깃거리와 청심환 */
  private async generalShop(): Promise<void> {
    const ctx = this.ctx;
    const p = ctx.player;
    const eco = ctx.data.economy;
    const items: { id: string; label: string; price: number; detail: string; run: () => void }[] = [];
    for (const [id, f] of Object.entries(eco.food)) {
      if (f.drunk) continue;
      const price = f.price + 1;
      items.push({
        id: `food:${id}`, label: `${f.name}`, price, detail: f.description,
        run: () => {
          if (f.hp) p.actor.hp = Math.min(p.actor.hpMax, p.actor.hp + f.hp);
          if (f.stamina) p.stamina = Math.min(p.staminaMax, p.stamina + f.stamina);
          p.actor.rig?.play('eat', { duration: 1.4 });
        },
      });
    }
    const ch = eco.items['cheongsimhwan'];
    if (ch) items.push({ id: 'item:cheongsimhwan', label: ch.name, price: ch.price, detail: ch.description, run: () => ctx.economy.give('cheongsimhwan', 1) });
    p.busy = true;
    ctx.input.exitLock();
    const choice = await ctx.hud.openModal({
      title: '잡화 가게',
      hanja: '잡화',
      body: `주인: "필요한 거 있으면 말씀하시오."  (가진 돈 ${formatMoney(p.money)})`,
      options: items.map((it) => ({ id: it.id, label: `${it.label} — ${formatMoney(it.price)}`, detail: it.detail, disabled: p.money < it.price })),
      cancelLabel: '그냥 나가기',
    });
    p.busy = false;
    const it = items.find((i) => i.id === choice);
    if (!it || p.money < it.price) return;
    p.addMoney(-it.price);
    it.run();
    ctx.audio.coin();
    ctx.hud.notify(`${it.label}을(를) 샀다`, 'info', 2);
  }

  private gibangPrompt(): { text: string; detail?: string; disabled?: boolean } {
    const fee = 30;
    return { text: `술상 받기 — ${formatMoney(fee)}`, detail: '가야금 소리에 한 시진', disabled: this.ctx.player.money < fee || this.ctx.wanted.level > 0 };
  }

  private gibang(): void {
    const ctx = this.ctx;
    const p = ctx.player;
    p.addMoney(-30);
    ctx.hud.setFade(0.75);
    setTimeout(() => {
      ctx.time.jumpToHour((ctx.time.hour + 2) % 24);
      p.actor.hp = Math.min(p.actor.hpMax, p.actor.hp + 35);
      p.stamina = p.staminaMax;
      p.drunk = Math.min(1, p.drunk + 0.35);
      ctx.hud.setFade(0);
      ctx.hud.notify('가야금 가락에 술잔이 돌았다 — 혈기 회복, 거나하게 취했다', 'quiet', 3);
    }, 700);
  }

  private fineOf(level: number): number {
    return [0, 40, 120, 300, 700, 1500][Math.min(5, level)] ?? 1500;
  }

  private async office(r: Room): Promise<void> {
    const ctx = this.ctx;
    const p = ctx.player;
    const lvl = ctx.wanted.level;
    const fine = this.fineOf(lvl);
    const today = ctx.time.day;
    p.busy = true;
    ctx.input.exitLock();
    const choice = await ctx.hud.openModal({
      title: '관아',
      hanja: '관아',
      body: r.owner ? `사령: "무슨 일로 왔느냐."  (가진 돈 ${formatMoney(p.money)})` : '숙직 아전이 졸고 있다.',
      options: [
        { id: 'fine', label: lvl > 0 ? `죄를 자복하고 속전 바치기 — ${formatMoney(fine)}` : '자복할 죄가 없다', detail: lvl > 0 ? '수배가 풀린다' : undefined, disabled: lvl === 0 || p.money < fine || lvl >= 4 },
        { id: 'petition', label: '격쟁 — 억울한 일을 아뢴다', detail: this.petitioned === today ? '오늘은 이미 아뢰었다' : '하루 한 번', disabled: this.petitioned === today || lvl > 0 },
        { id: 'news', label: '고을 소식 묻기' },
      ],
      cancelLabel: '물러나기',
    });
    p.busy = false;
    if (choice === 'fine') {
      if (p.money < fine) return;
      p.addMoney(-fine);
      ctx.wanted.clear(false);
      ctx.audio.uiConfirm();
      ctx.hud.notify(`속전 ${formatMoney(fine)}을 바치고 죄를 씻었다`, 'seal', 3);
    } else if (choice === 'petition') {
      this.petitioned = today;
      if (rng.chance(0.45)) {
        const m = rng.int(8, 30);
        p.addMoney(m);
        ctx.hud.notify(`사또가 억울함을 들어 주었다 — 위로금 ${m}푼`, 'seal', 3);
      } else ctx.hud.notify('"증좌도 없이 무슨 소리냐! 물러가라!"', 'warn', 2.6);
    } else if (choice === 'news') {
      const lines = [
        '"요새 밤마다 왈자 패거리가 골목에서 싸움질이다."',
        '"송파장이 닷새마다 서니 그날은 사람이 몰린다."',
        '"관아 곳간을 노리는 도적 이야기가 있으니 조심해라."',
        '"역참에서 말을 빌리면 먼 고을도 금방이다."',
        '"수배된 자는 관아에서 속전을 바치면 죄를 덜 수 있다."',
      ];
      ctx.hud.notify(rng.pick(lines), 'quiet', 3.5);
    }
  }
}
