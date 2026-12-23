import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { Door } from '../world/HanyangWorld';
import type { InteractOffer } from './PlayerController';
import type { NPC } from '../ai/NPC';
import type { RigLocomotion } from '../engine/assets/IAssetProvider';
import { G } from '../engine/PhysicsWorld';
import type { Lamp } from '../engine/Lamps';
import { clamp, formatMoney, localToWorld } from '../core/MathUtil';
import { rng } from '../core/Random';
import { openJumak } from './Interaction';
import { surfaceOf } from '../engine/SurfaceTextures';
import { enableSeasonShading } from '../engine/assets/procedural/Materials';

/**
 * 건물 실내: 문 앞에서 E 로 들어가면 그 건물 위 높은 곳에 건물 크기에 맞춘 방(여러 칸)을 지어 옮겨 놓음.
 * 지도 위 자리(x,z)는 그 건물 그대로라 미니맵·고을·추격은 바깥과 이어짐. 방은 하나만 두고 나가면 허묾.
 *
 * 방 좌표: 앞벽 가운데가 원점, x 는 오른쪽(+), z 는 문 쪽 0 에서 안쪽(−)으로 −D 까지. 문은 (dX, 0).
 */
export type InteriorKind = 'choga' | 'giwa' | 'shop' | 'jumak' | 'office' | 'warehouse' | 'gibang';

interface RoomDef {
  label: string;
  h: number;
  maxW: number;
  maxD: number;
  floor: string;
  wall: string;
  /** 밤(해시~인시)에도 깨어 있나 */
  nightOwner: boolean;
}

const ROOMS: Record<InteriorKind, RoomDef> = {
  choga: { label: '초가', h: 2.7, maxW: 9, maxD: 5.2, floor: '#c39a52', wall: '#e4d8bd', nightOwner: false },
  giwa: { label: '기와집', h: 3.2, maxW: 14.5, maxD: 7.4, floor: '#c9a35a', wall: '#ece4d0', nightOwner: false },
  shop: { label: '가게', h: 3.0, maxW: 8, maxD: 8.2, floor: '#8e6236', wall: '#d9caa8', nightOwner: false },
  jumak: { label: '주막', h: 3.0, maxW: 12, maxD: 8.4, floor: '#8a7357', wall: '#c9b08a', nightOwner: true },
  office: { label: '관아', h: 4.2, maxW: 19, maxD: 9.2, floor: '#7d5630', wall: '#e8dfca', nightOwner: true },
  warehouse: { label: '곳간', h: 3.4, maxW: 12, maxD: 9.2, floor: '#7e6a52', wall: '#a8916e', nightOwner: false },
  gibang: { label: '기방', h: 3.0, maxW: 10, maxD: 7, floor: '#c9a35a', wall: '#efe6d2', nightOwner: true },
};

const C = {
  wood: '#5b3b20', woodDark: '#4a2a18', woodMid: '#6b4423', woodLight: '#7d5230', maru: '#9a6a3a', ondol: '#c39a52',
  earth: '#8a7357', paper: '#f3ecd6', brass: '#b08d3c', quiltR: '#9b3b3b', quiltB: '#34557d', cotton: '#d8c79c', white: '#e8e1cf',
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

type PromptT = { text: string; detail?: string; disabled?: boolean };

interface Spot {
  lx: number;
  lz: number;
  r: number;
  prompt: () => PromptT;
  run: () => void;
}

type Collider = ReturnType<GameContext['physics']['addBox']>;

type Role = 'owner' | 'wife' | 'servant' | 'guest' | 'clerk' | 'guard' | 'gisaeng' | 'apprentice';

/** 집안 사람 */
interface Member {
  npc: NPC;
  role: Role;
}

interface Room {
  door: Door;
  kind: InteriorKind;
  def: RoomDef;
  key: string;
  name: string;
  /** 방 원점(앞벽 가운데)과 방향 */
  ox: number;
  oz: number;
  yaw: number;
  W: number;
  D: number;
  dX: number;
  root: THREE.Group;
  colliders: Collider[];
  lamps: Lamp[];
  spots: Spot[];
  members: Member[];
  awake: boolean;
  night: boolean;
  floorY: number;
  windows: THREE.MeshStandardMaterial[];
  stormT: number;
  /** 주인이 숨겨 주기로 함 */
  sheltered: boolean;
  /** 잠든 사람이 누운 자리 (훔칠 때 깰 확률) */
  sleepers: [number, number][];
  /** 시야 가림막: 바깥벽·천장 (카메라가 그 바깥이면 숨김) */
  cutShell: { m: THREE.Object3D; side: 'L' | 'R' | 'F' | 'B' | 'C' }[];
  /** 칸막이: 카메라와 주인공 사이에 끼면 숨김 */
  cutParts: { m: THREE.Object3D; axis: 'x' | 'z'; v: number }[];
}

const ROOM_LIFT = 240;
const _cv = new THREE.Vector3();
const _pv = new THREE.Vector3();
const matCache = new Map<string, THREE.MeshStandardMaterial>();
function mat(color: string, emissive?: string, rough = 0.88): THREE.MeshStandardMaterial {
  const k = `${color}|${emissive ?? ''}|${rough}`;
  let m = matCache.get(k);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, emissive: emissive ?? '#000000', emissiveIntensity: emissive ? 1 : 0 });
    const s = emissive ? null : surfaceOf(m.color);
    if (s === 'wood' || s === 'plaster' || s === 'granite') enableSeasonShading(m, { snow: false, wet: false, surface: 'part', box: s });
    matCache.set(k, m);
  }
  return m;
}
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 14);

const TALK: Record<Role, { day: string[]; night: string[] }> = {
  owner: {
    day: ['"보리밥이라도 드시고 가시려오?"', '"요새 쌀값이 금값이라 살기가 팍팍하오."', '"포졸들이 골목을 들쑤시고 다녀서 무섭다오."', '"과거가 머지않았는데 글이 손에 잡히질 않는구나."', '"요즘 장안에 왈자들이 설쳐서 큰일이로다."'],
    night: ['"이 밤중에 뉘시오?"', '"통금인데 어쩌자고 돌아다니시오."'],
  },
  wife: {
    day: ['"바깥양반은 사랑에 계시오."', '"안방에 함부로 드시면 아니 되오."', '"오늘 장 담그는 날이라 바쁘오."'],
    night: ['"쉿, 아이들 깨겠소."'],
  },
  servant: {
    day: ['"쇤네는 시키는 일만 하옵니다."', '"나으리께서 곳간 열쇠는 늘 허리에 차고 계시지요."', '"물 길어 오다 다리가 다 붓겠소."'],
    night: ['"…누구요?"'],
  },
  guest: {
    day: ['"이 고개 너머에 도적 떼가 나온답디다."', '"송파장 날이면 장꾼이 구름같이 몰리오."', '"어제 개성 송상이 큰 거래를 텄다더군."', '"역참 말을 빌리면 평양도 사흘이면 가오."', '"관아 곳간이 털렸다는 소문이 돌더이다."'],
    night: ['"한잔 더 하시려오?"', '"내일 새벽같이 길을 떠야 하오."'],
  },
  clerk: {
    day: ['"사또께서 송사를 듣고 계시다."', '"억울한 일이 있으면 아뢰어라."', '"속전을 바치면 죄를 덜어 주기도 한다."'],
    night: ['"밤에는 숙직뿐이다. 날 밝거든 오너라."'],
  },
  guard: { day: ['"함부로 기웃거리지 마라."'], night: ['"수상한 자로구나."'] },
  gisaeng: {
    day: ['"나으리, 한 곡조 들려 드릴까요?"', '"오늘은 별감 나리들이 오신다 하였사옵니다."'],
    night: ['"밤이 깊었사옵니다. 술상을 내올까요?"'],
  },
  apprentice: { day: ['"주인 어른은 앞에 계시오."', '"창고 물건 세느라 바쁘오."'], night: ['"…"'] },
};

const ROLE_TYPES: Record<Role, string[]> = {
  owner: ['sangmin_m'],
  wife: ['sangmin_f'],
  servant: ['nobi'],
  guest: ['bobusang', 'sangmin_m', 'merchant'],
  clerk: ['saryeong'],
  guard: ['pojol'],
  gisaeng: ['yangban_f'],
  apprentice: ['sangmin_m', 'nobi'],
};

export class InteriorSystem {
  private room: Room | null = null;
  /** 자리 키 → 털린 날 */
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

  private W(r: Room, lx: number, lz: number): [number, number] {
    return localToWorld(lx, lz, r.ox, r.oz, r.yaw);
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
        const [wx, wz] = this.W(r, s.lx, s.lz);
        const d = Math.hypot(wx - pos.x, wz - pos.z);
        if (d < s.r && d / s.r < bd) {
          bd = d / s.r;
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
    const detail = kind === 'shop' && night ? '문이 닫혔다 — 몰래 들어간다' : !awake ? '모두 잠들었다 — 조용히 들어간다' : kind === 'office' ? '벌금·격쟁·관아 소식' : kind === 'jumak' ? '국밥·탁주·잠자리·나그네 소문' : undefined;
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

  /** 건물 크기에서 방 크기와 문 자리를 정함 */
  private layout(door: Door, def: RoomDef): { W: number; D: number; cx: number } {
    const b = door.b;
    if (!b) return { W: Math.min(def.maxW, 7), D: Math.min(def.maxD, 5.5), cx: 0 };
    const side = Math.abs(Math.sin(door.yaw - b.yaw)) > 0.7;
    const bw = side ? b.d : b.w, bd = side ? b.w : b.d;
    // 문 자리에서 본 건물 가운데 (옆으로 얼마나 비켜 있나)
    const dx = b.x - door.x, dz = b.z - door.z, c = Math.cos(door.yaw), s = Math.sin(door.yaw);
    let cx = dx * c - dz * s;
    const W = clamp(bw - 0.8, 4.2, def.maxW);
    const D = clamp(bd - 0.8, 4.0, def.maxD);
    cx = clamp(cx, -(W / 2 - 1.0), W / 2 - 1.0);
    return { W, D, cx };
  }

  enter(door: Door, kind: InteriorKind): void {
    const ctx = this.ctx;
    if (this.room) this.dispose();
    const def = ROOMS[kind];
    const { W, D, cx } = this.layout(door, def);
    const floorY = ctx.terrain.heightAt(door.x, door.z) + ROOM_LIFT;
    const [ox, oz] = localToWorld(cx, 0, door.x, door.z, door.yaw);
    const root = new THREE.Group();
    root.name = `interior_${kind}`;
    root.position.set(ox, floorY, oz);
    root.rotation.y = door.yaw;
    root.updateMatrixWorld(true);
    const night = this.isNight();
    const room: Room = {
      door, kind, def, key: this.doorKey(door), name: door.label ?? def.label, ox, oz, yaw: door.yaw, W, D, dX: -cx, root, colliders: [], lamps: [], spots: [], members: [],
      awake: !night || def.nightOwner, night, floorY, windows: [], stormT: 0, sheltered: false, sleepers: [], cutShell: [], cutParts: [],
    };
    this.room = room;
    ctx.world.interiorFloors = [{ ox, oz, yaw: door.yaw, x0: -W / 2, x1: W / 2, z0: -D, z1: 0, y: floorY }];
    const n0 = root.children.length;
    this.buildShell(room);
    this.classifyShell(room, n0);
    this.furnish(room);
    ctx.renderer.scene.add(root);
    ctx.world.roomLamps = room.lamps;
    const [px, pz] = this.W(room, room.dX, -1.7);
    ctx.player.teleport(px, pz, floorY + 0.02);
    ctx.player.actor.yaw = door.yaw + Math.PI;
    ctx.camera.yaw = door.yaw + Math.PI;
    // 실내: 인형의 집처럼 비스듬히 내려다봄 (가리는 벽·천장은 숨김)
    ctx.camera.pitch = -0.62;
    if (this.savedDist === null) this.savedDist = ctx.camera.distance;
    ctx.camera.distance = 6.2;
    ctx.camera.noCollide = true;
    ctx.audio.uiConfirm();
    ctx.hud.setFade(0.6);
    setTimeout(() => ctx.hud.setFade(0), 260);
    ctx.hud.notify(`${room.name}에 들었다${room.awake ? '' : ' — 집안이 잠들어 있다'}`, 'quiet', 2.2);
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
    ctx.world.roomLamps = [];
    for (const c of r.colliders) ctx.physics.removeCollider(c);
    for (const m of r.members) if (!m.npc.removed) ctx.npcs.despawn(m.npc);
    if (this.savedDist !== null) ctx.camera.distance = this.savedDist;
    this.savedDist = null;
    ctx.camera.noCollide = false;
    ctx.world.interiorFloors = [];
  }

  // ───────────────────────── 매 프레임 ─────────────────────────

  update(dt: number): void {
    const ctx = this.ctx;
    const r = this.room;
    if (!r) return;
    const p = ctx.player.actor.pos;
    // 체포·사망·순간이동 등으로 방을 벗어났으면 허묾
    const [cx, cz] = this.W(r, 0, -r.D / 2);
    if (Math.abs(p.y - r.floorY) > 6 || Math.hypot(p.x - cx, p.z - cz) > r.W + r.D) {
      this.dispose();
      return;
    }
    const day = 1 - ctx.time.night01;
    for (const m of r.windows) m.emissiveIntensity = 0.08 + 0.75 * day;
    this.updateCutaway(r);
    // 수배 중이면 포졸이 문 앞에 모여 들이닥침 (숨겨 준 집은 그냥 지나침)
    if (ctx.wanted.level > 0 && !r.sheltered) {
      let near = false;
      ctx.actors.query(r.door.x, r.door.z, 9, (a) => {
        if (a.faction === 'law' && !a.dead && Math.abs(a.pos.y - r.floorY) > 20 && !a.isDowned(ctx.now)) near = true;
      });
      r.stormT = near ? r.stormT + dt : Math.max(0, r.stormT - dt * 0.3);
      if (r.stormT > 2.5) {
        ctx.hud.notify('포졸들이 문을 박차고 들이닥쳤다!', 'warn', 2.5);
        this.exit(true);
        const a = ctx.player.actor;
        a.staggerUntil = ctx.now + 0.9;
        a.rig?.play('stagger', { duration: 0.9 });
      }
    } else r.stormT = 0;
    if (ctx.wanted.level === 0) r.sheltered = false;
  }

  // ───────────────────────── 짓기 도구 ─────────────────────────

  private box(r: Room, lx: number, ly: number, lz: number, w: number, h: number, d: number, color: string | THREE.Material, collide = true, cast = true): THREE.Mesh {
    const m = new THREE.Mesh(BOX, typeof color === 'string' ? mat(color) : color);
    m.scale.set(w, h, d);
    m.position.set(lx, ly + h / 2, lz);
    m.castShadow = cast;
    m.receiveShadow = true;
    r.root.add(m);
    if (collide) {
      const base = new THREE.Vector3(r.ox, r.floorY, r.oz);
      r.colliders.push(this.ctx.physics.addBoxLocal(base, r.yaw, [lx, ly + h / 2, lz], [w / 2, h / 2, d / 2], undefined, G.STATIC, 'interior'));
    }
    return m;
  }

  private cyl(r: Room, lx: number, ly: number, lz: number, rad: number, h: number, color: string, collide = true): void {
    const m = new THREE.Mesh(CYL, mat(color, undefined, 0.6));
    m.scale.set(rad * 2, h, rad * 2);
    m.position.set(lx, ly + h / 2, lz);
    m.castShadow = true;
    m.receiveShadow = true;
    r.root.add(m);
    if (collide) {
      const base = new THREE.Vector3(r.ox, r.floorY, r.oz);
      r.colliders.push(this.ctx.physics.addBoxLocal(base, r.yaw, [lx, ly + h / 2, lz], [rad * 0.8, h / 2, rad * 0.8], undefined, G.STATIC, 'interior'));
    }
  }

  private asset(r: Room, id: string, lx: number, lz: number, yaw = 0, scale = 1, ly = 0): void {
    const ctx = this.ctx;
    if (!ctx.assets.entry(id)) return;
    const o = ctx.assets.create(id, {});
    o.position.set(lx, ly, lz);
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
    this.light(r, lx, standH + 0.35, lz, 0xffc27a, (r.night ? 11 : 6) * power, 8 + 3 * power, 1.6);
  }

  private light(r: Room, lx: number, y: number, lz: number, color: number, intensity: number, distance: number, decay: number): void {
    const [x, z] = this.W(r, lx, lz);
    r.lamps.push({ x, y: r.floorY + y, z, color, intensity, distance, decay });
  }

  private window(r: Room, lx: number, lz: number, w: number, side: 'L' | 'R' | 'B'): void {
    const mm = mat(C.paper, '#fff3d6').clone();
    r.windows.push(mm);
    const y = 0.9, h = 1.0;
    if (side === 'B') this.box(r, lx, y, lz, w, h, 0.04, mm, false, false);
    else this.box(r, lx, y, lz, 0.04, h, w, mm, false, false);
    const n = Math.max(2, Math.round(w / 0.28));
    for (let i = 1; i < n; i++) {
      const t = -w / 2 + (w * i) / n;
      if (side === 'B') this.box(r, lx + t, y, lz - 0.025, 0.025, h, 0.02, '#6b4a2a', false, false);
      else this.box(r, lx + (side === 'L' ? 0.025 : -0.025), y, lz + t, 0.02, h, 0.025, '#6b4a2a', false, false);
    }
  }

  /** 바닥 덧깔기 (마루·흙바닥 구분) */
  private floorPatch(r: Room, x0: number, x1: number, z0: number, z1: number, color: string, planks = false): void {
    this.box(r, (x0 + x1) / 2, 0, (z0 + z1) / 2, x1 - x0, 0.015, z1 - z0, color, false, false);
    if (planks) for (let x = x0 + 0.3; x < x1; x += 0.3) this.box(r, x, 0.015, (z0 + z1) / 2, 0.012, 0.004, z1 - z0, '#6e4a28', false, false);
  }

  /** 앞뒤로 뻗은 칸막이 벽 (x 자리, 문틀 가운데 doorZ) */
  private partitionZ(r: Room, x: number, doorZ: number): void {
    const h = r.def.h, D = r.D, dw = 1.0;
    const a = doorZ + dw / 2, b = doorZ - dw / 2;
    const ms: THREE.Mesh[] = [];
    if (-a > 0.05) ms.push(this.box(r, x, 0, a / 2, 0.14, h, -a, r.def.wall));
    ms.push(this.box(r, x, 0, (b - D) / 2, 0.14, h, b + D, r.def.wall));
    ms.push(this.box(r, x, 2.0, doorZ, 0.16, h - 2.0, dw, C.wood, false));
    ms.push(this.box(r, x, 0, a - 0.05, 0.18, 2.0, 0.1, C.wood, false, false));
    ms.push(this.box(r, x, 0, b + 0.05, 0.18, 2.0, 0.1, C.wood, false, false));
    for (const m of ms) r.cutParts.push({ m, axis: 'x', v: x });
  }

  /** 옆으로 뻗은 칸막이 벽 (z 자리, 문틀 가운데 doorX) */
  private partitionX(r: Room, z: number, doorX: number): void {
    const h = r.def.h, W = r.W, dw = 1.0;
    const a = doorX - dw / 2, b = doorX + dw / 2;
    const ms: THREE.Mesh[] = [];
    if (a + W / 2 > 0.05) ms.push(this.box(r, (a - W / 2) / 2, 0, z, a + W / 2, h, 0.14, r.def.wall));
    if (W / 2 - b > 0.05) ms.push(this.box(r, (b + W / 2) / 2, 0, z, W / 2 - b, h, 0.14, r.def.wall));
    ms.push(this.box(r, doorX, 2.0, z, dw, h - 2.0, 0.16, C.wood, false));
    for (const m of ms) r.cutParts.push({ m, axis: 'z', v: z });
  }

  /** 높은 바닥 (평상·대청 단). NPC 도 그 위에 섬 */
  private platform(r: Room, x0: number, x1: number, z0: number, z1: number, h: number, color: string): void {
    this.box(r, (x0 + x1) / 2, 0, (z0 + z1) / 2, x1 - x0, h, z1 - z0, color);
    this.ctx.world.interiorFloors.push({ ox: r.ox, oz: r.oz, yaw: r.yaw, x0, x1, z0, z1, y: r.floorY + h });
  }

  /** 껍데기(바깥벽·창·문·천장)를 어느 면에 붙었는지로 나눔 */
  private classifyShell(r: Room, from: number): void {
    const h = r.def.h, W = r.W, D = r.D;
    const kids = r.root.children.slice(from);
    for (const m of kids) {
      const p = m.position;
      if (p.y < 0) continue; // 바닥
      let side: 'L' | 'R' | 'F' | 'B' | 'C' | null = null;
      if (p.y > h - 0.45) side = 'C';
      else if (p.z > -0.45) side = 'F';
      else if (p.z < -D + 0.45) side = 'B';
      else if (p.x < -W / 2 + 0.45) side = 'L';
      else if (p.x > W / 2 - 0.45) side = 'R';
      if (side) r.cutShell.push({ m, side });
    }
  }

  /** 카메라와 주인공 사이를 가리는 벽·천장·칸막이를 숨김 */
  private updateCutaway(r: Room): void {
    const cam = this.ctx.renderer.camera.position;
    const c = r.root.worldToLocal(_cv.copy(cam));
    const pl = r.root.worldToLocal(_pv.copy(this.ctx.player.actor.pos));
    const h = r.def.h, W = r.W, D = r.D;
    const out = {
      L: c.x < -W / 2 + 0.15,
      R: c.x > W / 2 - 0.15,
      F: c.z > -0.15,
      B: c.z < -D + 0.15,
      C: c.y > h - 0.35,
    };
    for (const s of r.cutShell) s.m.visible = !out[s.side];
    for (const p of r.cutParts) {
      const cv = p.axis === 'x' ? c.x : c.z, pv = p.axis === 'x' ? pl.x : pl.z;
      p.m.visible = (cv - p.v) * (pv - p.v) >= 0 || Math.abs(pv - p.v) < 0.3;
    }
  }

  private buildShell(r: Room): void {
    const { W, D } = r;
    const h = r.def.h;
    const T = 0.25;
    this.box(r, 0, -0.3, -D / 2, W + 2 * T, 0.3, D + 2 * T, r.def.floor);
    // 둘레 마당 (위에서 내려다볼 때 허공 대신)
    this.box(r, 0, -0.42, -D / 2, W + 70, 0.1, D + 70, '#3b3127', false, false);
    this.box(r, 0, h, -D / 2, W + 2 * T, 0.25, D + 2 * T, '#6e4b2c');
    this.box(r, -W / 2 - T / 2, 0, -D / 2, T, h, D, r.def.wall);
    this.box(r, W / 2 + T / 2, 0, -D / 2, T, h, D, r.def.wall);
    this.box(r, 0, 0, -D - T / 2, W, h, T, r.def.wall);
    this.box(r, 0, 0, T / 2, W, h, T, r.def.wall);
    for (let x = -W / 2 + 0.6; x < W / 2; x += 0.9) this.box(r, x, h - 0.12, -D / 2, 0.1, 0.1, D, '#4e321b', false, false);
    this.box(r, 0, h - 0.3, -D / 2, W, 0.22, 0.24, C.wood, false, false);
    for (const sx of [-1, 1]) for (const z of [-0.12, -D + 0.12]) this.box(r, sx * (W / 2 - 0.12), 0, z, 0.24, h, 0.24, r.kind === 'office' ? '#8e2a1e' : C.wood, false, false);
    // 문짝
    const dX = r.dX;
    this.box(r, dX, 0, -0.02, 1.2, 2.1, 0.06, '#6b4a2a', false, false);
    const dm = mat(C.paper, '#fff3d6').clone();
    r.windows.push(dm);
    this.box(r, dX, 0.9, -0.06, 1.0, 1.0, 0.02, dm, false, false);
    for (let i = 1; i < 4; i++) this.box(r, dX - 0.5 + i * 0.25, 0.9, -0.075, 0.02, 1.0, 0.02, '#6b4a2a', false, false);
    // 창
    if (r.kind !== 'warehouse') {
      for (const s of [-1, 1]) {
        const x = s * W * 0.3;
        if (Math.abs(x - dX) > 1.6 && W > 6) this.window(r, x, -0.03, Math.min(1.4, W * 0.15), 'B');
      }
      this.window(r, -W / 2 + 0.03, -D * 0.5, Math.min(1.6, D * 0.3), 'L');
      this.window(r, W / 2 - 0.03, -D * 0.5, Math.min(1.6, D * 0.3), 'R');
    }
    r.spots.push({ lx: dX, lz: -0.6, r: 0.85, prompt: () => ({ text: '밖으로 나가기' }), run: () => this.exit() });
  }

  // ───────────────────────── 꾸미기 ─────────────────────────

  private furnish(r: Room): void {
    switch (r.kind) {
      case 'choga':
        return this.furnishChoga(r);
      case 'giwa':
      case 'gibang':
        return this.furnishGiwa(r);
      case 'shop':
        return this.furnishShop(r);
      case 'jumak':
        return this.furnishJumak(r);
      case 'office':
        return this.furnishOffice(r);
      default:
        return this.furnishWarehouse(r);
    }
  }

  /** 잠자는 방 한 칸: 이부자리·반닫이·소반·등잔 (x0~x1) */
  private bedroom(r: Room, x0: number, x1: number, opts: { chest: string; sleepers: number; screen?: boolean; tag: string }): void {
    const D = r.D;
    const w = x1 - x0;
    const bx = x0 + Math.min(1.0, w * 0.25);
    if (r.night && opts.sleepers > 0) {
      // 깔아 둔 이부자리와 잠든 사람
      for (let i = 0; i < opts.sleepers; i++) {
        const x = x0 + 0.9 + i * 1.05;
        if (x > x1 - 0.6) break;
        this.box(r, x, 0, -D + 1.2, 0.9, 0.06, 2.0, C.cotton, false);
        this.box(r, x, 0.06, -D + 1.35, 0.85, 0.22, 1.5, i % 2 ? C.quiltB : C.quiltR, false);
        this.box(r, x, 0.06, -D + 0.38, 0.4, 0.14, 0.22, C.white, false, false);
        this.box(r, x, 0.12, -D + 0.55, 0.22, 0.18, 0.22, '#2a2018', false, false);
        r.sleepers.push([x, -D + 1.2]);
      }
    } else {
      this.box(r, bx, 0, -D + 0.5, 1.2, 0.18, 0.7, C.quiltR);
      this.box(r, bx, 0.18, -D + 0.5, 1.15, 0.16, 0.68, C.quiltB, false);
      this.box(r, bx, 0.34, -D + 0.5, 1.1, 0.12, 0.66, C.cotton, false);
    }
    r.spots.push({ lx: bx, lz: -D + 1.4, r: 1.1, prompt: () => this.sleepPrompt(r), run: () => this.sleep(r) });
    // 반닫이
    const cx = x1 - 0.8;
    this.box(r, cx, 0, -D + 0.35, 1.1, 0.72, 0.5, C.woodMid);
    this.box(r, cx, 0.45, -D + 0.09, 0.3, 0.18, 0.02, mat(C.brass, undefined, 0.4), false, false);
    r.spots.push({ lx: cx, lz: -D + 1.1, r: 1.0, prompt: () => this.stealPrompt(r, opts.tag, opts.chest), run: () => this.steal(r, opts.tag, opts.chest) });
    if (opts.screen && w > 3) {
      const pw = Math.min(2.4, w * 0.45), n = 6;
      for (let i = 0; i < n; i++) {
        const x = (x0 + x1) / 2 - 0.4 - pw / 2 + (pw * (i + 0.5)) / n;
        this.box(r, x, 0, -D + 0.08 + (i % 2) * 0.05, pw / n - 0.02, 1.4, 0.03, i % 2 ? '#d9c79b' : '#cdb88a', false);
        this.box(r, x, 0.45, -D + 0.11 + (i % 2) * 0.05, pw / n - 0.12, 0.6, 0.01, ['#5c7a52', '#8c3b2e', '#3f5a7a'][i % 3], false, false);
      }
    }
    // 소반
    if (!r.night) {
      const tx = (x0 + x1) / 2 + 0.3, tz = -D / 2 - 0.2;
      this.box(r, tx, 0, tz, 0.45, 0.22, 0.45, C.woodMid);
      this.box(r, tx, 0.22, tz, 0.7, 0.05, 0.7, C.woodLight, false);
      this.cyl(r, tx - 0.15, 0.27, tz - 0.1, 0.09, 0.08, C.brass, false);
      this.cyl(r, tx + 0.15, 0.27, tz + 0.1, 0.08, 0.06, C.white, false);
    }
    this.lamp(r, x0 + 0.35, -1.0, 0.8, r.night ? 0.5 : 0.9);
  }

  private furnishChoga(r: Room): void {
    const { W, D, dX } = r;
    let mx0 = -W / 2, mx1 = W / 2;
    const side = dX <= 0 ? 1 : -1;
    if (W >= 6.5) {
      // 부엌: 문에서 먼 쪽 끝 (흙바닥, 부뚜막, 물독)
      const kw = 2.4;
      const px = side * (W / 2 - kw);
      this.partitionZ(r, px, -1.0);
      const k0 = side > 0 ? px : -W / 2, k1 = side > 0 ? W / 2 : px;
      this.floorPatch(r, k0 + 0.07, k1 - 0.07, -D, 0, C.earth);
      const hx = side * (W / 2 - 1.0);
      this.box(r, hx, 0, -D + 0.6, 1.6, 0.75, 1.0, '#8a6a4a');
      this.cyl(r, hx, 0.72, -D + 0.6, 0.42, 0.3, '#222222', false);
      this.light(r, hx, 0.35, -D + 1.2, 0xff8a3a, r.night ? 2 : 4, 5, 1.8);
      this.asset(r, 'prop_jar', side * (W / 2 - 0.45), -1.4, 0.4, 0.9);
      this.asset(r, 'prop_jar', side * (W / 2 - 0.5), -2.3, 1.2, 0.7);
      r.spots.push({ lx: side * (W / 2 - 1.0), lz: -1.6, r: 1.0, prompt: () => ({ text: '물독에서 물 마시기', detail: '기력 회복' }), run: () => this.ctx.player.drinkWell() });
      r.spots.push({ lx: hx, lz: -D + 1.5, r: 1.0, prompt: () => this.potPrompt(r), run: () => this.pot(r) });
      if (side > 0) mx1 = px;
      else mx0 = px;
    } else {
      this.asset(r, 'prop_jar', W / 2 - 0.5, -1.0, 0.4, 0.9);
      r.spots.push({ lx: W / 2 - 0.9, lz: -1.0, r: 0.9, prompt: () => ({ text: '물독에서 물 마시기', detail: '기력 회복' }), run: () => this.ctx.player.drinkWell() });
    }
    this.bedroom(r, mx0 + 0.07, mx1 - 0.07, { chest: '반닫이 뒤지기', sleepers: 2, tag: 'chest' });
    if (r.awake) {
      const mid = (mx0 + mx1) / 2;
      this.member(r, 'owner', mid - 0.6, -D / 2 - 0.2, 'sit_ground');
      if (W >= 6.5) this.member(r, 'wife', side * (W / 2 - 1.6), -D + 1.6, 'kneel_work');
    }
  }

  private furnishGiwa(r: Room): void {
    const { W, D, dX } = r;
    const gibang = r.kind === 'gibang';
    if (W < 9.5) {
      this.bedroom(r, -W / 2, W / 2, { chest: '반닫이 뒤지기', sleepers: 2, screen: true, tag: 'chest' });
      this.study(r, W / 2 - 0.3, -D / 2 + 0.6);
      if (r.awake) this.member(r, gibang ? 'gisaeng' : 'owner', 0.8, -D / 2 - 0.2, 'sit_ground', gibang ? undefined : 'yangban');
      if (gibang) this.gibangSpot(r, 0, -D / 2 + 0.6);
      return;
    }
    // 안방 | 대청 | 사랑방
    let a = Math.min(3.8, W * 0.3);
    if (Math.abs(dX) > W / 2 - a - 0.7) a = Math.max(2.4, W / 2 - Math.abs(dX) - 0.7);
    const lx = -W / 2 + a, rx = W / 2 - a;
    this.partitionZ(r, lx, -1.3);
    this.partitionZ(r, rx, -1.3);
    this.floorPatch(r, lx + 0.07, rx - 0.07, -D, 0, C.maru, true);
    const mid = (lx + rx) / 2;
    // 대청: 뒤주·장독·찬장
    this.box(r, mid - 1.0, 0, -D + 0.5, 1.2, 0.9, 0.7, C.woodDark);
    this.box(r, mid - 1.0, 0.9, -D + 0.5, 1.25, 0.06, 0.75, C.woodMid, false);
    r.spots.push({ lx: mid - 1.0, lz: -D + 1.3, r: 1.0, prompt: () => this.stealPrompt(r, 'rice', '뒤주에서 쌀 퍼 담기'), run: () => this.steal(r, 'rice', '뒤주') });
    this.asset(r, 'prop_jar', mid + 1.0, -D + 0.5, 0.3, 0.9);
    this.asset(r, 'prop_jar', mid + 1.7, -D + 0.55, 1.3, 0.75);
    this.box(r, rx - 0.4, 0, -D / 2, 0.5, 1.3, 1.0, C.wood);
    for (let i = 0; i < 3; i++) this.box(r, rx - 0.4, 0.3 + i * 0.35, -D / 2, 0.45, 0.04, 0.6, C.woodLight, false, false);
    this.lamp(r, mid + 1.4, -1.2, 1.1, 1.0);
    // 안방 (왼쪽)
    this.bedroom(r, -W / 2, lx, { chest: '안방 반닫이 뒤지기', sleepers: 2, screen: true, tag: 'chest' });
    // 사랑방 (오른쪽): 서안·책장·바둑판·문갑
    this.study(r, W / 2 - 0.3, -D / 2 + 0.6);
    const bx = (rx + W / 2) / 2;
    this.box(r, bx, 0, -D / 2 - 0.6, 0.5, 0.2, 0.5, C.woodLight);
    for (let i = 0; i < 5; i++) this.box(r, bx - 0.24 + i * 0.12, 0.2, -D / 2 - 0.6, 0.005, 0.003, 0.48, '#2a2018', false, false);
    if (r.night) {
      this.box(r, bx, 0, -D + 1.2, 0.9, 0.06, 2.0, C.cotton, false);
      this.box(r, bx, 0.06, -D + 1.35, 0.85, 0.22, 1.5, C.quiltB, false);
      r.sleepers.push([bx, -D + 1.2]);
    } else r.spots.push({ lx: bx, lz: -D / 2 + 0.1, r: 1.0, prompt: () => this.badukPrompt(r), run: () => this.baduk(r) });
    this.box(r, rx + 0.7, 0, -D + 0.3, 1.0, 0.7, 0.4, C.woodDark);
    r.spots.push({ lx: rx + 0.7, lz: -D + 1.0, r: 0.9, prompt: () => this.stealPrompt(r, 'mungap', '문갑 서랍 뒤지기'), run: () => this.steal(r, 'mungap', '문갑') });
    if (gibang) this.gibangSpot(r, mid, -D / 2);
    if (r.awake) {
      this.member(r, gibang ? 'gisaeng' : 'owner', bx - 0.2, -D / 2 - 1.2, 'sit_ground', gibang ? undefined : 'yangban');
      this.member(r, gibang ? 'gisaeng' : 'wife', (-W / 2 + lx) / 2 + 0.3, -D / 2, 'sit_ground', gibang ? undefined : 'yangban_f');
      this.member(r, 'servant', mid - 0.2, -D + 1.6, 'squat');
    }
  }

  /** 책장과 서안 (서책 보기) */
  private study(r: Room, bookX: number, bookZ: number): void {
    const D = r.D;
    this.box(r, bookX, 0, bookZ, 0.4, 1.6, 1.2, '#5a3a20');
    for (let i = 0; i < 4; i++) this.box(r, bookX - 0.22, 0.2 + i * 0.38, bookZ, 0.02, 0.25, 1.0, ['#3a4a6a', '#7a3a2a', '#c8b68a', '#4a5a3a'][i], false, false);
    this.box(r, bookX - 1.4, 0, -D + 0.6, 1.1, 0.32, 0.5, '#5a3a20');
    this.box(r, bookX - 1.4, 0.32, -D + 0.6, 0.6, 0.01, 0.35, '#f2ecdc', false, false);
    r.spots.push({ lx: bookX - 1.4, lz: -D + 1.2, r: 0.9, prompt: () => ({ text: '서책 펼쳐 보기', detail: '한 시진이 흐른다' }), run: () => this.read() });
    this.lamp(r, bookX - 0.3, -D + 0.4, 0.8, 0.8);
  }

  private furnishShop(r: Room): void {
    const { W, D } = r;
    const front = D >= 7 ? 4.6 : D;
    const cz = -Math.min(2.1, front * 0.45);
    this.box(r, 0, 0, cz, W - 2.0, 0.9, 0.6, C.woodMid);
    this.box(r, 0, 0.9, cz, W - 1.9, 0.05, 0.7, C.woodLight, false);
    const back = -front + 0.25;
    this.box(r, 0, 0, back, W - 1.0, 0.04, 0.4, C.wood);
    for (let i = 0; i < 3; i++) this.box(r, 0, 0.5 + i * 0.6, back, W - 1.0, 0.04, 0.4, C.wood, false);
    const goods = ['#8c3b2e', '#3f5a7a', '#c8b68a', '#5c7a52', C.brass, C.white];
    for (let i = 0; i < 3; i++)
      for (let x = -W / 2 + 0.9; x < W / 2 - 0.9; x += 0.45) {
        const hh = 0.18 + (Math.abs(Math.round(x * 7 + i)) % 3) * 0.06;
        this.box(r, x, 0.54 + i * 0.6, back, 0.32, hh, 0.3, goods[Math.abs(Math.round(x * 3 + i)) % goods.length], false);
      }
    this.asset(r, 'prop_jar', -W / 2 + 0.6, -1.0, 0, 1);
    this.box(r, W / 2 - 1.6, 0.95, cz, 0.35, 0.18, 0.25, C.woodDark, false);
    this.lamp(r, W / 2 - 0.5, -1.0, 0.9, 1.1);
    r.spots.push({ lx: -0.6, lz: cz + 0.7, r: 1.2, prompt: () => this.shopPrompt(r), run: () => this.shop(r) });
    r.spots.push({ lx: W / 2 - 1.6, lz: cz + 0.65, r: 0.8, prompt: () => this.stealPrompt(r, 'till', '돈궤 털기'), run: () => this.steal(r, 'till', '돈궤') });
    if (D >= 7) {
      // 뒷방 창고 (비단·포목 더미)
      const dx = W / 2 - 1.0;
      this.partitionX(r, -front, dx);
      for (let i = 0; i < 4; i++) {
        const x = -W / 2 + 0.8 + i * 1.2;
        if (x > W / 2 - 2) break;
        for (let k = 0; k < 2; k++) this.box(r, x, k * 0.5, -D + 0.6, 1.0, 0.5, 0.8, k ? '#c8b58a' : '#a88a5c', k === 0);
      }
      this.box(r, -W / 2 + 0.7, 0, -front - 1.2, 0.9, 0.9, 0.9, C.woodDark);
      r.spots.push({ lx: -W / 2 + 1.5, lz: -front - 1.2, r: 1.0, prompt: () => this.stealPrompt(r, 'store', '창고 비단 챙기기'), run: () => this.steal(r, 'store', '창고') });
      this.lamp(r, W / 2 - 0.5, -front - 0.8, 0.9, 0.6);
      if (r.awake) this.member(r, 'apprentice', 0.6, -D + 1.6, 'squat');
    }
    if (r.awake) this.member(r, 'owner', 0, cz - 0.9, 'rest_front', 'merchant');
  }

  private furnishJumak(r: Room): void {
    const { W, D } = r;
    // 부엌 (뒤쪽 오른편): 부뚜막과 가마솥
    const kx = W / 2 - 1.5;
    this.box(r, kx, 0, -D + 0.8, 2.4, 0.8, 1.3, '#8a6a4a');
    this.cyl(r, kx - 0.5, 0.75, -D + 0.8, 0.5, 0.35, '#222222', false);
    this.cyl(r, kx + 0.6, 0.75, -D + 0.8, 0.35, 0.3, '#2a2a2a', false);
    this.light(r, kx, 0.5, -D + 1.6, 0xff8a3a, 6, 7, 1.8);
    for (let i = 0; i < 3; i++) this.asset(r, 'prop_jar', W / 2 - 0.5, -1.0 - i * 0.8, i, 0.85 - i * 0.08);
    r.spots.push({ lx: kx, lz: -D + 2.1, r: 1.3, prompt: () => ({ text: '주모에게 주문하기', detail: this.ctx.wanted.level > 0 ? '수배 중에는 상대해 주지 않는다' : '국밥·탁주·장죽', disabled: this.ctx.wanted.level > 0 }), run: () => void openJumak(this.ctx, { ref: '주막' } as never) });
    // 방 한 칸 (왼쪽 끝)
    const px = -W / 2 + 3.0;
    this.partitionZ(r, px, -1.2);
    this.floorPatch(r, -W / 2 + 0.07, px - 0.07, -D, 0, C.ondol);
    this.bedroom(r, -W / 2, px, { chest: '나그네 봇짐 뒤지기', sleepers: 2, tag: 'bundle' });
    // 평상과 손님
    const p0 = px + 0.6, p1 = Math.min(kx - 1.6, px + 3.2);
    const rows = [-2.6, -D + 3.4].filter((z, i) => i === 0 || z < -4.6);
    rows.forEach((z, i) => {
      this.platform(r, p0, p1, z - 0.9, z + 0.9, 0.45, C.woodLight);
      this.box(r, (p0 + p1) / 2, 0.45, z, 0.7, 0.25, 0.7, C.woodMid, false);
      this.cyl(r, (p0 + p1) / 2 - 0.1, 0.7, z - 0.1, 0.12, 0.1, C.white, false);
      this.cyl(r, (p0 + p1) / 2 + 0.2, 0.7, z + 0.1, 0.1, 0.14, '#8a6a4a', false);
      if (r.awake && (!r.night || i === 0)) this.member(r, 'guest', p0 + 0.5, z, 'sit_ground');
      if (r.awake && !r.night && rng.chance(0.6)) this.member(r, 'guest', p1 - 0.5, z + 0.2, 'talk');
    });
    this.lamp(r, (p0 + p1) / 2, -D / 2, 1.4, 1.4);
    if (r.awake) this.member(r, 'owner', kx - 1.4, -D + 1.8, 'rest_hips', 'sangmin_f');
  }

  private furnishOffice(r: Room): void {
    const { W, D } = r;
    // 형방 (오른쪽 끝 칸): 문서 선반과 관아 궤
    const px = W / 2 - 3.6;
    this.partitionZ(r, px, -1.4);
    for (let i = 0; i < 3; i++) this.box(r, W / 2 - 0.3, 0, -D + 1.0 + i * 1.6, 0.45, 2.0, 1.3, C.wood);
    for (let i = 0; i < 9; i++) this.box(r, W / 2 - 0.55, 0.3 + (i % 3) * 0.6, -D + 0.6 + Math.floor(i / 3) * 1.6, 0.02, 0.3, 0.9, '#e8dcb8', false, false);
    this.box(r, px + 1.2, 0, -D + 0.5, 1.1, 0.8, 0.6, C.woodDark);
    r.spots.push({ lx: px + 1.2, lz: -D + 1.3, r: 0.9, prompt: () => this.stealPrompt(r, 'gwe', '관아 궤짝 뒤지기'), run: () => this.steal(r, 'gwe', '관아 궤') });
    this.lamp(r, px + 0.5, -1.0, 1.2, 0.8);
    // 동헌 대청: 단 위 사또 자리, 일월오봉도
    const cx = (-W / 2 + px) / 2;
    const dw = Math.min(8, px + W / 2 - 2);
    this.platform(r, cx - dw / 2, cx + dw / 2, -D, -D + 2.6, 0.5, C.woodLight);
    this.box(r, cx, 0.5, -D + 1.2, 2.2, 0.6, 0.8, '#5a2f1a');
    this.box(r, cx, 0.5, -D + 0.1, 4.2, 2.6, 0.04, '#2f5a6a', false);
    this.box(r, cx - 1.2, 2.3, -D + 0.13, 0.5, 0.5, 0.02, '#c8322a', false, false);
    this.box(r, cx + 1.2, 2.3, -D + 0.13, 0.5, 0.5, 0.02, '#ecebe6', false, false);
    for (let i = 0; i < 5; i++) this.box(r, cx - 1.6 + i * 0.8, 0.5, -D + 0.12, 0.6, 1.0 + (i % 2 ? 0.2 : 0.6), 0.02, '#3d6b4a', false, false);
    for (const sx of [-1, 1]) for (const z of [-2.4, -D + 3.2]) if (z < -1.6) this.box(r, cx + sx * (dw / 2 + 0.6), 0, z, 0.32, r.def.h, 0.32, '#8e2a1e');
    // 형구
    this.asset(r, 'prop_hyeongteul', -W / 2 + 1.6, -D + 3.6, 0.4, 0.9);
    this.lamp(r, cx - dw / 2 + 0.4, -D + 2.9, 1.3, 1.6);
    this.lamp(r, cx + dw / 2 - 0.4, -D + 2.9, 1.3, 1.6);
    r.spots.push({ lx: cx, lz: -D + 3.4, r: 1.6, prompt: () => ({ text: '관원에게 아뢰기', detail: '속전·격쟁·고을 소식' }), run: () => void this.office(r) });
    if (r.awake) {
      if (!r.night) this.member(r, 'owner', cx, -D + 1.9, 'sit_ground', 'yangban');
      this.member(r, 'clerk', cx + 1.8, -D + 3.2, 'rest_behind');
      this.member(r, 'guard', r.dX + 1.3, -1.0, 'idle');
      if (!r.night) this.member(r, 'clerk', px + 1.5, -D / 2, 'kneel_work');
    }
  }

  private furnishWarehouse(r: Room): void {
    const { W, D } = r;
    const cols = Math.max(2, Math.floor((W - 3) / 1.15));
    for (let row = 0; row < 3; row++) {
      const z = -D + 0.8 + row * 1.5;
      if (z > -2.4) break;
      for (let i = 0; i < cols; i++) {
        const x = -W / 2 + 1.0 + i * 1.15;
        for (let k = 0; k < 3; k++) this.box(r, x, k * 0.42, z, 1.0, 0.42, 0.7, k % 2 ? '#c8b58a' : '#d4c298', k === 0);
      }
    }
    for (let i = 0; i < 3; i++) this.box(r, W / 2 - 1.0, 0, -D + 1.0 + i * 1.2, 1.0, 0.8 + (i % 2) * 0.3, 1.0, '#6b4a2a');
    this.lamp(r, -W / 2 + 0.6, -1.2, 1.2, 1.0);
    r.spots.push({ lx: -W / 2 + 2.1, lz: -2.0, r: 1.3, prompt: () => this.stealPrompt(r, 'sack', '쌀가마 짊어지기'), run: () => this.steal(r, 'sack', '쌀가마') });
    if (r.awake) this.member(r, 'servant', 0.8, -1.9, 'squat');
  }

  private gibangSpot(r: Room, lx: number, lz: number): void {
    this.box(r, lx - 1.2, 0, lz - 0.4, 1.2, 0.12, 0.4, '#7a4a28');
    for (let i = 0; i < 12; i++) this.box(r, lx - 1.7 + i * 0.09, 0.12, lz - 0.4, 0.01, 0.06, 0.36, '#e8d9b0', false, false);
    r.spots.push({ lx, lz: lz + 0.4, r: 1.2, prompt: () => this.gibangPrompt(), run: () => this.gibang() });
  }

  // ───────────────────────── 집안 사람 ─────────────────────────

  private member(r: Room, role: Role, lx: number, lz: number, pose: RigLocomotion, type?: string): void {
    const ctx = this.ctx;
    const types = (type ? [type] : ROLE_TYPES[role]).filter((t) => ctx.data.npc.types[t]);
    if (!types.length) return;
    const [x, z] = this.W(r, lx, lz);
    const n = ctx.npcs.spawn(rng.pick(types), x, z, 'ambient');
    if (!n) return;
    n.pos.set(x, ctx.world.surfaceY(x, z, r.floorY + 2), z);
    const [fx, fz] = this.W(r, r.dX, -1.7);
    const face = Math.atan2(fx - x, fz - z);
    n.yaw = face;
    n.keepUntil = Infinity;
    n.home.set(x, 0, z);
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
        const official = role === 'guard' || role === 'clerk';
        ctx.bus.emit('bark', { actorId: n.id, text: official ? '"이놈! 관아에서 행패냐!"' : '"사람 살려! 강도야!"', duration: 2.5 });
        const crime = official ? 'gwana_assault' : n.type.startsWith('yangban') ? 'assault_yangban' : 'assault_citizen';
        ctx.wanted.forceCrime(crime, new THREE.Vector3(r.door.x, 0, r.door.z));
        for (const m of r.members) m.npc.locoOverride = null;
      },
    };
    const m: Member = { npc: n, role };
    r.members.push(m);
    r.spots.push({ lx, lz: lz + 0.4, r: 1.5, prompt: () => this.talkPrompt(r, m), run: () => this.talk(r, m) });
  }

  private ownerOf(r: Room): Member | undefined {
    return r.members.find((m) => !m.npc.dead && !m.npc.isDowned(this.ctx.now) && (m.role === 'owner' || m.role === 'gisaeng'));
  }

  private canShelter(r: Room, m: Member): boolean {
    return this.ctx.wanted.level > 0 && (m.role === 'owner' || m.role === 'wife' || m.role === 'gisaeng') && !r.sheltered && r.kind !== 'office';
  }

  private canHeal(r: Room, m: Member): boolean {
    const a = this.ctx.player.actor;
    return a.hp < a.hpMax * 0.6 && (m.role === 'wife' || m.role === 'owner' || m.role === 'gisaeng') && this.talked.get(`${r.key}:heal`) !== this.ctx.time.day && r.kind !== 'office' && r.kind !== 'shop';
  }

  private talkPrompt(r: Room, m: Member): PromptT {
    const ctx = this.ctx;
    const n = m.npc;
    if (n.dead || n.isDowned(ctx.now)) return { text: '쓰러져 있다', disabled: true };
    const name = n.def2.label;
    if (this.canShelter(r, m)) {
      const fee = this.shelterFee(r);
      return { text: `${name}에게 숨겨 달라고 하기 — ${formatMoney(fee)}`, detail: '포졸이 와도 모른 척해 준다', disabled: ctx.player.money < fee };
    }
    if (this.canHeal(r, m)) return { text: `${name}에게 상처 동여매 달라고 하기`, detail: '하루 한 번' };
    const code = name.charCodeAt(name.length - 1) - 0xac00;
    const josa = code >= 0 && code < 11172 && code % 28 ? '과' : '와';
    return { text: `${name}${josa} 이야기하기` };
  }

  private shelterFee(r: Room): number {
    const lvl = this.ctx.wanted.level;
    return (r.kind === 'giwa' || r.kind === 'gibang' ? 40 : r.kind === 'jumak' ? 15 : 10) * lvl;
  }

  private talk(r: Room, m: Member): void {
    const ctx = this.ctx;
    const n = m.npc;
    const p = ctx.player;
    p.actor.rig?.play('interact', { duration: 0.5 });
    if (this.canShelter(r, m)) {
      const fee = this.shelterFee(r);
      const chance = clamp((r.kind === 'giwa' ? 0.35 : 0.75) - 0.12 * ctx.wanted.level, 0.05, 0.9);
      if (rng.chance(chance)) {
        p.addMoney(-fee);
        r.sheltered = true;
        ctx.bus.emit('bark', { actorId: n.id, text: '"어서 안쪽으로 드시오. 아무도 못 봤소."', duration: 3 });
        ctx.hud.notify('주인이 숨겨 주기로 했다 — 포졸이 와도 들이닥치지 않는다', 'seal', 3);
      } else {
        ctx.bus.emit('bark', { actorId: n.id, text: '"쫓기는 사람은 못 들이오! 나가시오!"', duration: 3 });
        ctx.hud.notify('거절당했다 — 주인이 소리를 지른다', 'warn', 2.4);
        r.stormT = 1.5;
      }
      return;
    }
    if (this.canHeal(r, m)) {
      this.talked.set(`${r.key}:heal`, ctx.time.day);
      const a = p.actor;
      a.hp = Math.min(a.hpMax, a.hp + 30);
      ctx.bus.emit('bark', { actorId: n.id, text: '"쯧쯧, 어디서 이리 다치셨소. 이리 대 보시오."', duration: 3 });
      ctx.hud.notify('상처를 동여맸다 (혈기 +30)', 'quiet', 2.4);
      return;
    }
    const lines = TALK[m.role][r.night ? 'night' : 'day'];
    ctx.bus.emit('bark', { actorId: n.id, text: rng.pick(lines), duration: 3.2 });
    const tk = `${r.key}:treat`;
    if (this.talked.get(tk) !== ctx.time.day && (r.kind === 'choga' || r.kind === 'jumak') && m.role !== 'guest' && rng.chance(0.5)) {
      this.talked.set(tk, ctx.time.day);
      p.stamina = Math.min(p.staminaMax, p.stamina + 30);
      setTimeout(() => ctx.hud.notify('숭늉 한 사발을 얻어 마셨다 (기력 +30)', 'quiet', 2.4), 900);
    }
  }

  // ───────────────────────── 행동 ─────────────────────────

  private sleepPrompt(r: Room): PromptT {
    const ctx = this.ctx;
    const fee = this.sleepFee(r);
    if (ctx.wanted.level > 0 && !r.sheltered) return { text: '눈 붙이기', detail: '쫓기는 몸으로는 잠이 오지 않는다', disabled: true };
    if (!this.ownerOf(r)) return { text: '몰래 눈 붙이기', detail: '들키면 쫓겨난다' };
    return { text: fee > 0 ? `하룻밤 묵기 — ${formatMoney(fee)}` : '눈 붙이기', detail: this.isNight() ? '아침까지 잔다' : '두 시진 쉰다', disabled: ctx.player.money < fee };
  }

  private sleepFee(r: Room): number {
    if (!this.ownerOf(r)) return 0;
    return r.kind === 'jumak' ? 4 : r.kind === 'giwa' || r.kind === 'gibang' ? 20 : 3;
  }

  private sleep(r: Room): void {
    const ctx = this.ctx;
    const p = ctx.player;
    const fee = this.sleepFee(r);
    if (fee > 0) p.addMoney(-fee);
    const caught = !this.ownerOf(r) && rng.chance(0.25);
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

  /** 부엌 솥: 주인이 있으면 누룽지 얻어먹기, 없으면 몰래 퍼 먹기 */
  private potPrompt(r: Room): PromptT {
    const done = this.talked.get(`${r.key}:pot`) === this.ctx.time.day;
    return { text: this.ownerOf(r) ? '솥에서 누룽지 얻어먹기' : '솥에 남은 밥 몰래 먹기', detail: done ? '솥이 비었다' : '혈기 회복', disabled: done };
  }

  private pot(r: Room): void {
    const ctx = this.ctx;
    this.talked.set(`${r.key}:pot`, ctx.time.day);
    const a = ctx.player.actor;
    a.hp = Math.min(a.hpMax, a.hp + 20);
    a.rig?.play('eat', { duration: 1.4 });
    ctx.hud.notify('식은 밥을 한술 떴다 (혈기 +20)', 'quiet', 2.2);
  }

  private stealPrompt(r: Room, tag: string, text: string): PromptT {
    const ctx = this.ctx;
    if (this.looted.get(`${r.key}:${tag}`) === ctx.time.day) return { text, detail: '이미 털었다', disabled: true };
    const awake = r.members.some((m) => !m.npc.dead && !m.npc.isDowned(ctx.now));
    const detail = r.kind === 'office' ? '관아 물건 — 큰 죄' : awake ? '집안 사람이 보고 있다 — 들키면 절도' : r.sleepers.length ? '자는 사람이 깰 수 있다' : '조용히 하면 아무도 모른다';
    return { text, detail };
  }

  private steal(r: Room, tag: string, what: string): void {
    const ctx = this.ctx;
    const p = ctx.player;
    this.looted.set(`${r.key}:${tag}`, ctx.time.day);
    p.actor.rig?.play('interact', { duration: 0.9 });
    const pp = p.actor.pos;
    const doorPos = new THREE.Vector3(r.door.x, ctx.terrain.heightAt(r.door.x, r.door.z), r.door.z);
    let msg = '';
    const rich = r.kind === 'giwa' || r.kind === 'gibang';
    if (tag === 'rice' || tag === 'sack') {
      ctx.economy.give('stolen_rice', 1);
      msg = '쌀가마 하나를 짊어졌다';
    } else if (tag === 'store') {
      ctx.economy.give('stolen_silk', 1);
      msg = '비단 한 필을 챙겼다';
    } else if (tag === 'gwe') {
      const m = rng.int(60, 160);
      p.addMoney(m);
      msg = `관아 궤짝에서 ${m}푼`;
      if (rng.chance(0.3)) {
        ctx.economy.give('hopae_forged', 1);
        msg += ' · 빈 호패';
      }
    } else if (tag === 'till') {
      const m = rng.int(20, 60);
      p.addMoney(m);
      msg = `돈궤에서 ${m}푼을 쓸어 담았다`;
    } else {
      const m = rich ? rng.int(15, 70) : tag === 'bundle' ? rng.int(5, 25) : rng.int(2, 14);
      p.addMoney(m);
      msg = `${what}에서 엽전 ${m}푼`;
      if ((rich || tag === 'mungap') && rng.chance(0.4)) {
        ctx.economy.give('brass_bowl', 1);
        msg += ' · 놋그릇 한 벌';
      }
    }
    ctx.audio.coin();
    ctx.hud.notify(msg, 'seal', 2.6);
    const crime = r.kind === 'office' ? 'gwana_theft' : tag === 'rice' || tag === 'sack' ? 'warehouse_theft' : 'theft';
    // 지켜보는 사람 (가까이 깨어 있는 집안 사람)
    let witness: Member | undefined;
    for (const m of r.members) {
      if (m.npc.dead || m.npc.isDowned(ctx.now)) continue;
      if (Math.hypot(m.npc.pos.x - pp.x, m.npc.pos.z - pp.z) < 9) witness = m;
    }
    if (witness) {
      ctx.bus.emit('bark', { actorId: witness.npc.id, text: r.kind === 'office' ? '"이놈! 관아 물건에 손을 대?"' : '"도둑이야! 도둑 잡아라!"', duration: 2.6 });
      ctx.wanted.forceCrime(crime, doorPos);
      return;
    }
    // 잠든 사람 곁이면 깰 수 있음
    let wake = r.kind === 'office' ? 1 : 0.12;
    for (const [sx, sz] of r.sleepers) {
      const [wx, wz] = this.W(r, sx, sz);
      if (Math.hypot(wx - pp.x, wz - pp.z) < 3.2) wake += 0.25;
    }
    if (rng.chance(wake)) {
      setTimeout(() => ctx.hud.notify('이불 속에서 누가 벌떡 일어났다 — "도둑이야!"', 'warn', 2.4), 700);
      ctx.wanted.forceCrime(crime, doorPos);
    }
  }

  private badukPrompt(r: Room): PromptT {
    const o = this.ownerOf(r);
    const done = this.talked.get(`${r.key}:baduk`) === this.ctx.time.day;
    return { text: '바둑 한 판 두기 — 10푼 내기', detail: !o ? '상대가 없다' : done ? '오늘은 이미 두었다' : '이기면 두 배', disabled: !o || done || this.ctx.player.money < 10 };
  }

  private baduk(r: Room): void {
    const ctx = this.ctx;
    this.talked.set(`${r.key}:baduk`, ctx.time.day);
    ctx.hud.setFade(0.6);
    setTimeout(() => {
      ctx.time.jumpToHour((ctx.time.hour + 1) % 24);
      ctx.hud.setFade(0);
      const o = this.ownerOf(r);
      if (rng.chance(0.45)) {
        ctx.player.addMoney(10);
        ctx.audio.coin();
        if (o) ctx.bus.emit('bark', { actorId: o.npc.id, text: '"허허, 내가 졌네. 수가 깊구먼."', duration: 3 });
        ctx.hud.notify('바둑을 이겼다 (+10푼)', 'seal', 2.4);
      } else {
        ctx.player.addMoney(-10);
        if (o) ctx.bus.emit('bark', { actorId: o.npc.id, text: '"대마가 죽었구먼. 다음에 또 오게."', duration: 3 });
        ctx.hud.notify('바둑을 졌다 (−10푼)', 'quiet', 2.4);
      }
    }, 600);
  }

  private shopPrompt(r: Room): PromptT {
    const ctx = this.ctx;
    if (!this.ownerOf(r)) return { text: '물건 사기', detail: '주인이 없다', disabled: true };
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

  private gibangPrompt(): PromptT {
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
    const staffed = r.members.some((m) => m.role === 'clerk' && !m.npc.dead);
    p.busy = true;
    ctx.input.exitLock();
    const choice = await ctx.hud.openModal({
      title: '관아',
      hanja: '관아',
      body: staffed ? `사령: "무슨 일로 왔느냐."  (가진 돈 ${formatMoney(p.money)})` : '숙직 아전이 졸고 있다.',
      options: [
        { id: 'fine', label: lvl > 0 ? `죄를 자복하고 속전 바치기 — ${formatMoney(fine)}` : '자복할 죄가 없다', detail: lvl > 0 ? (lvl >= 4 ? '죄가 무거워 속전으로는 안 된다' : '수배가 풀린다') : undefined, disabled: lvl === 0 || p.money < fine || lvl >= 4 },
        { id: 'petition', label: '격쟁 — 억울한 일을 아뢴다', detail: this.petitioned === today ? '오늘은 이미 아뢰었다' : '하루 한 번', disabled: this.petitioned === today || lvl > 0 || r.night },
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
