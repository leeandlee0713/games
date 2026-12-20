import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { HudJail } from '../ui/HudTypes';
import { clamp, localToWorld, yawTo } from '../core/MathUtil';
import { rng } from '../core/Random';
import type { NPC, Brain } from '../ai/NPC';
import type { InteractOffer } from './PlayerController';

type GuardState = HudJail['guard'];
const _dir = new THREE.Vector3();

/** 감방 로컬 범위 (옥사 기준, 살창 = +Z) */
const CELL = { x0: -4.6, x1: 4.6, z0: 1.55, z1: 2.32, bars: 2.6 };
const GUARD_POST: [number, number] = [-2.5, 6.5];
const GUARD_AWAY: [number, number] = [-9, 12];
const DOOR: [number, number] = [0, 3.25];

interface Seized {
  weapons: string[];
  items: Record<string, number>;
  outfit: string | null;
  money: number;
}

/** 옥졸 두뇌 — 자리 비움 ↔ 감시 순환, 불려 오면 옥문 앞으로 */
class JailerBrain implements Brain {
  state = 'away';
  constructor(private sys: PrisonSystem, private n: NPC) {}
  think(): void {
    const n = this.n;
    const g = this.sys.guard;
    this.state = g;
    if (n.dead || n.isDowned(this.sys.ctx.now)) {
      n.stop();
      return;
    }
    const tgt = g === 'away' ? GUARD_AWAY : g === 'watching' ? GUARD_POST : DOOR;
    const [wx, wz] = this.sys.toWorld(tgt[0], tgt[1]);
    const d = Math.hypot(wx - n.pos.x, wz - n.pos.z);
    if (d > 0.5) {
      // 포도청 마당 안은 직선 이동 (내비 우회 없음)
      n.path = [wx, wz];
      n.pathI = 0;
      n.hasGoal = true;
      n.desiredSpeed = g === 'coming' ? 2.2 : 1.35;
      n.locoOverride = 'walk';
    } else {
      n.stop();
      n.locoOverride = null;
      const [cx, cz] = this.sys.toWorld(0, 2);
      n.yaw = yawTo(n.pos.x, n.pos.z, cx, cz);
    }
  }
  onHurt(): void {}
}

/**
 * 좌포도청 옥사 — 체포 → 수감 → 형기(곤장 후 석방) 또는 탈옥(창살 뜯기 / 옥졸 꾀어내기),
 * 압수품 궤짝 되찾기.
 */
export class PrisonSystem {
  jailed = false;
  hoursLeft = 0;
  guard: GuardState = 'away';
  barProgress = 0;
  barsBroken = false;
  doorOpen = false;
  private quietEscape = false;
  private guardT = 10;
  private jailer: NPC | null = null;
  private seized: Seized | null = null;
  private chestPos = new THREE.Vector3();
  private chestObj: THREE.Object3D | null = null;
  private lastMinutes = 0;
  private busy = false;
  private gameOpen = false;
  private comingT = 0;
  private beating = '';

  constructor(readonly ctx: GameContext) {}

  init(): void {
    const ctx = this.ctx;
    const [cx, cz] = this.toWorld(-7.4, 1.4);
    const y = ctx.world.surfaceY(cx, cz, ctx.world.oksa.y + 1);
    this.chestPos.set(cx, y, cz);
    const chest = ctx.assets.create('prop_rice_sacks');
    chest.position.copy(this.chestPos);
    chest.scale.setScalar(0.6);
    chest.visible = false;
    ctx.world.dynamicRoot.add(chest);
    this.chestObj = chest;
    ctx.player.providers.push((p) => this.chestOffer(p));
  }

  toWorld(lx: number, lz: number): [number, number] {
    const o = this.ctx.world.oksa;
    return localToWorld(lx, lz, o.x, o.z, o.rot);
  }

  private toLocal(x: number, z: number): [number, number] {
    const o = this.ctx.world.oksa;
    const dx = x - o.x, dz = z - o.z;
    const c = Math.cos(o.rot), s = Math.sin(o.rot);
    // localToWorld 의 역변환
    return [dx * c - dz * s, dx * s + dz * c];
  }

  private get floorY(): number {
    return this.ctx.world.oksa.y + 0.32;
  }

  // ───────────────────────── 수감 ─────────────────────────

  imprison(info: { fine: number; weapons: string[]; level: number }): void {
    const ctx = this.ctx;
    const cfg = ctx.data.wanted.prison;
    const p = ctx.player;
    // 압수: 무기·장물·변장복
    const items: Record<string, number> = {};
    for (const [id, n] of Object.entries(ctx.economy.items)) {
      if (ctx.data.economy.items[id]?.contraband) items[id] = n;
    }
    ctx.economy.confiscateContraband();
    const outfit = ctx.disguise.worn;
    if (outfit) {
      ctx.economy.outfits.delete(outfit);
      ctx.disguise.wear(null, true);
    }
    const prev = this.seized;
    this.seized = {
      weapons: [...(prev?.weapons ?? []), ...info.weapons],
      items: { ...(prev?.items ?? {}) },
      outfit: outfit ?? prev?.outfit ?? null,
      money: (prev?.money ?? 0) + info.fine,
    };
    for (const [k, v] of Object.entries(items)) this.seized.items[k] = (this.seized.items[k] ?? 0) + v;
    if (this.chestObj) this.chestObj.visible = true;

    this.hoursLeft = cfg.sentenceHoursPerLevel[clamp(info.level - 1, 0, cfg.sentenceHoursPerLevel.length - 1)];
    this.jailed = true;
    this.barProgress = 0;
    this.barsBroken = false;
    this.doorOpen = false;
    this.quietEscape = false;
    this.guard = 'watching';
    this.guardT = rng.range(cfg.guardWatch[0], cfg.guardWatch[1]);
    this.lastMinutes = this.totalMinutes();
    this.beating = ctx.data.wanted.arrest.beating;
    if (ctx.vehicles.active) ctx.vehicles.exit(true);
    p.actor.hidden = false;
    const [x, z] = this.toWorld(0, (CELL.z0 + CELL.z1) / 2);
    p.placeAt(x, this.floorY, z);
    p.actor.yaw = this.ctx.world.oksa.rot;
    ctx.camera.yaw = p.actor.yaw;
    this.spawnJailer();
    const seizedTxt = [
      info.fine ? `엽전 ${info.fine}푼` : '',
      info.weapons.length ? info.weapons.map((w) => ctx.data.weapons[w]?.name ?? w).join('·') : '',
      Object.keys(items).length ? '장물' : '',
      outfit ? ctx.data.economy.outfits[outfit].short + ' 옷' : '',
    ].filter(Boolean).join(' · ');
    ctx.hud.showBigMessage('하옥(下獄)', '下獄', `좌포도청 옥사에 갇혔다 · 형기 ${this.hoursLeft}시간${seizedTxt ? ` · 압수: ${seizedTxt}` : ''}`, 4.5);
    setTimeout(() => ctx.hud.notify('창살 앞에서 [E] 창살 뜯기 · 옥문 앞에서 [E] 옥졸 부르기 · 안쪽에서 [E] 형기 채우기', 'info', 6), 4600);
  }

  private spawnJailer(): void {
    const ctx = this.ctx;
    if (this.jailer && !this.jailer.removed && !this.jailer.dead) {
      this.jailer.hp = this.jailer.hpMax;
      this.jailer.downedUntil = 0;
      return;
    }
    const [x, z] = this.toWorld(GUARD_POST[0], GUARD_POST[1]);
    const n = ctx.npcs.spawn('pojol', x, z, 'guard');
    if (!n) return;
    n.persistent = true;
    n.keepUntil = Infinity;
    n.brain = new JailerBrain(this, n);
    n.onHurt = () => {};
    this.jailer = n;
  }

  private totalMinutes(): number {
    const t = this.ctx.time;
    return t.day * 1440 + t.hour * 60;
  }

  // ───────────────────────── 감방 안 조작 ─────────────────────────

  updatePlayer(dt: number): void {
    const ctx = this.ctx;
    const p = ctx.player;
    const a = p.actor;
    const inp = ctx.input;
    const free = !ctx.hud.modalOpen && !ctx.hud.minigameOpen && !this.busy;
    // 이동 (감방 안에서만)
    let mx = 0, mz = 0;
    if (free) {
      if (inp.down('KeyW')) mz += 1;
      if (inp.down('KeyS')) mz -= 1;
      if (inp.down('KeyA')) mx -= 1;
      if (inp.down('KeyD')) mx += 1;
    }
    let speed = 0;
    if (mx || mz) {
      ctx.camera.moveDir(mx, mz, _dir);
      const vx = _dir.x * 1.4;
      const vz = _dir.z * 1.4;
      let [lx, lz] = this.toLocal(a.pos.x + vx * dt, a.pos.z + vz * dt);
      const exitBars = this.barsBroken && Math.abs(lx) < 0.9;
      const exitDoor = this.doorOpen && Math.abs(lx - DOOR[0]) < 0.7;
      lx = clamp(lx, CELL.x0, CELL.x1);
      lz = exitBars || exitDoor ? Math.max(lz, CELL.z0) : clamp(lz, CELL.z0, CELL.z1);
      const [nx, nz] = this.toWorld(lx, lz);
      p.placeAt(nx, this.floorY, nz);
      a.yaw = Math.atan2(vx, vz);
      speed = 1.4;
      if (lz > CELL.bars + 0.5) {
        this.escape();
        return;
      }
    }
    p.updateRigExternal(dt, speed > 0 ? 'walk' : 'idle', speed);
    p.prompt = this.prompt();
    if (free && inp.pressed('KeyE')) this.interact();
  }

  private zone(): 'bars' | 'door' | 'inside' {
    const a = this.ctx.player.actor;
    const [lx, lz] = this.toLocal(a.pos.x, a.pos.z);
    if (lz > CELL.z1 - 0.25 && Math.abs(lx - DOOR[0]) < 0.9) return 'door';
    if (lz > CELL.z1 - 0.25) return 'bars';
    return 'inside';
  }

  private prompt(): { key: string; text: string; detail?: string; disabled?: boolean } | null {
    if (this.barsBroken || this.doorOpen) return { key: 'W', text: '빠져나간다', detail: '옥사를 벗어나면 탈옥 — 수배 2성' };
    const z = this.zone();
    const watched = this.guard !== 'away';
    if (z === 'bars') return { key: 'E', text: '창살 뜯기', detail: watched ? '옥졸이 보고 있다 — 자리를 비울 때를 노려라' : `진척 ${Math.round(this.barProgress * 100)}%`, disabled: watched };
    if (z === 'door') return { key: 'E', text: this.guard === 'at_door' ? '옥졸과 이야기' : '옥졸 부르기', detail: '꾀병 · 뇌물 · 덮치기' };
    return { key: 'E', text: '형기 채우기', detail: `남은 형기 ${Math.ceil(this.hoursLeft)}시간 — 곤장 후 석방` };
  }

  private interact(): void {
    if (this.barsBroken || this.doorOpen) return;
    const z = this.zone();
    if (z === 'bars') void this.pryBars();
    else if (z === 'door') void this.callGuard();
    else void this.serve();
  }

  private async pryBars(): Promise<void> {
    const ctx = this.ctx;
    const cfg = ctx.data.wanted.prison;
    if (this.guard !== 'away') {
      ctx.audio.uiDeny();
      return;
    }
    this.busy = true;
    this.gameOpen = true;
    ctx.input.exitLock();
    const res = await ctx.hud.openTimingGame({
      title: '창살 뜯기',
      hanja: '破欄',
      body: '썩은 살창 밑동을 흔든다. 막대가 금빛 자리에 오면 힘을 준다. 옥졸이 돌아오면 멈춰야 한다.',
      successes: cfg.barSuccesses,
      maxFails: 2,
      speed: 1 + this.barProgress * 0.6,
      zone: 0.2,
      keyLabel: 'Space',
    });
    this.gameOpen = false;
    this.busy = false;
    if (res === 'success') {
      this.barsBroken = true;
      this.barProgress = 1;
      ctx.audio.breakWood(ctx.player.actor.pos);
      ctx.hud.notify('살창 두 개를 뜯어냈다 — 빠져나가자!', 'seal', 3);
    } else if (res === 'interrupted') {
      this.caught('창살을 흔드는 걸 들켰다');
    } else if (res === 'fail') {
      this.barProgress = Math.min(0.9, this.barProgress + 0.15);
      ctx.audio.clang(ctx.player.actor.pos);
      ctx.hud.hint('덜컹! 소리가 났다 — 옥졸이 오기 전에 손을 뗐다', 2);
      this.guard = 'coming';
      this.comingT = 0;
    }
  }

  private caught(msg: string): void {
    const ctx = this.ctx;
    const cfg = ctx.data.wanted.prison;
    this.barProgress = 0;
    this.hoursLeft += cfg.caughtExtraHours;
    if (this.jailer) ctx.bus.emit('bark', { actorId: this.jailer.id, text: '이놈이 감히! 형기를 늘려 주마!', duration: 2.4 });
    ctx.hud.notify(`${msg} — 형기 ${cfg.caughtExtraHours}시간 추가`, 'danger', 3);
    ctx.audio.stamp();
  }

  private async callGuard(): Promise<void> {
    const ctx = this.ctx;
    const cfg = ctx.data.wanted.prison;
    const p = ctx.player;
    const j = this.jailer;
    if (!j || j.dead || j.isDowned(ctx.now)) {
      ctx.hud.hint('옥졸이 쓰러져 있다…', 1.5);
      return;
    }
    if (this.guard !== 'at_door') {
      this.guard = 'coming';
      this.comingT = 0;
      ctx.bus.emit('bark', { actorId: j.id, text: '무슨 일이냐, 시끄럽게!', duration: 2 });
      ctx.hud.hint('옥졸이 옥문 앞으로 온다…', 2);
      return;
    }
    this.busy = true;
    ctx.input.exitLock();
    const bribe = Math.max(60, Math.round(this.hoursLeft * 25));
    const choice = await ctx.hud.openModal({
      title: '옥졸',
      hanja: '獄卒',
      body: '옥졸이 살창 너머로 눈을 부라린다. "뭐냐?"',
      options: [
        { id: 'sick', label: '꾀병을 부린다', detail: '배를 움켜쥐고 쓰러지는 척 — 옥문을 열면 덮친다' },
        { id: 'bribe', label: `엽전 ${bribe}푼을 찔러 준다`, detail: '조용히 옥문을 열어 줄지도', disabled: p.money < bribe },
        { id: 'none', label: '아무것도 아니오' },
      ],
      cancelLabel: '물러선다',
    });
    if (choice === 'bribe') {
      p.addMoney(-bribe);
      ctx.audio.coin();
      if (rng.chance(0.55)) {
        ctx.bus.emit('bark', { actorId: j.id, text: '…험. 난 아무것도 못 봤다. 어서 가라.', duration: 2.6 });
        this.doorOpen = true;
        this.quietEscape = true;
        this.guard = 'away';
        this.guardT = 40;
        ctx.hud.notify('옥문 빗장이 풀렸다 — 조용히 빠져나가자', 'seal', 3);
      } else {
        ctx.bus.emit('bark', { actorId: j.id, text: '돈은 고맙다. 허나 문은 못 연다!', duration: 2.4 });
        this.hoursLeft += 1;
        this.guard = 'watching';
        this.guardT = rng.range(cfg.guardWatch[0], cfg.guardWatch[1]);
      }
    } else if (choice === 'sick') {
      ctx.bus.emit('bark', { actorId: j.id, text: '어, 어이! 왜 그래? 죽으면 내가 경을 치는데…', duration: 2.4 });
      p.actor.rig?.play('knockdown', { duration: 1 });
      this.gameOpen = true;
      const res = await ctx.hud.openTimingGame({
        title: '옥졸 덮치기',
        hanja: '襲',
        body: '옥문이 열리는 순간이다. 옥졸이 고개를 숙일 때를 맞춰 덮친다.',
        successes: 2,
        maxFails: 1,
        speed: 1.5,
        zone: 0.16,
        keyLabel: 'Space',
      });
      this.gameOpen = false;
      if (res === 'success') {
        j.hp = Math.max(1, j.hp - 9999);
        j.downedUntil = ctx.now + 9999;
        j.rig?.play('knockdown');
        ctx.audio.hit('fist', j.pos);
        this.doorOpen = true;
        this.guard = 'away';
        ctx.hud.notify('옥졸을 때려눕혔다 — 옥문이 열렸다!', 'seal', 3);
      } else {
        a_beat(ctx, cfg.lureBeatDamage);
        this.caught('꾀병이 들통났다');
        this.guard = 'watching';
        this.guardT = rng.range(cfg.guardWatch[0], cfg.guardWatch[1]);
      }
    } else {
      this.guard = 'watching';
      this.guardT = rng.range(cfg.guardWatch[0], cfg.guardWatch[1]);
    }
    this.busy = false;
  }

  private async serve(): Promise<void> {
    const ctx = this.ctx;
    this.busy = true;
    ctx.input.exitLock();
    const ok = await ctx.hud.openModal({
      title: '형기 채우기',
      hanja: '服役',
      body: `거적 위에 누워 형기를 채운다. 남은 ${Math.ceil(this.hoursLeft)}시간이 지나면 ${this.beating}을 맞고 풀려난다.`,
      options: [{ id: 'yes', label: '눈을 붙인다' }],
      cancelLabel: '아직 아니다',
    });
    this.busy = false;
    if (ok !== 'yes') return;
    ctx.hud.setFade(1);
    setTimeout(() => {
      const target = (ctx.time.hour + Math.ceil(this.hoursLeft)) % 24;
      ctx.time.jumpToHour(target);
      this.release();
      ctx.hud.setFade(0);
    }, 700);
  }

  /** M3: 암행어사 출두 — 옥졸이 달아나 옥문이 열림 */
  chaosOpen(): void {
    if (!this.jailed) return;
    this.doorOpen = true;
    this.quietEscape = true;
    this.guard = 'away';
    this.ctx.hud.notify('암행어사 출두에 옥졸이 달아났다 — 옥문이 열려 있다!', 'seal', 4);
  }

  /** 형기 만료 → 곤장 후 석방 */
  release(): void {
    const ctx = this.ctx;
    const p = ctx.player;
    this.jailed = false;
    this.hoursLeft = 0;
    // 석방 시 압수품 일부 돌려받음 (무기·변장복), 엽전·장물은 몰수
    if (this.seized) {
      for (const w of this.seized.weapons) p.giveWeapon(w, false);
      if (this.seized.outfit) ctx.economy.giveOutfit(this.seized.outfit, false);
      this.seized = null;
      if (this.chestObj) this.chestObj.visible = false;
    }
    p.actor.hp = Math.max(p.actor.hp - 10, Math.min(p.actor.hpMax, 40));
    const r = ctx.data.map.spawns.release;
    p.teleport(r[0], r[1]);
    p.actor.yaw = r[2] ?? 0;
    ctx.hud.showBigMessage('방면(放免)', '放免', `${this.beating}을 맞고 풀려났다 · 압수된 엽전과 장물은 돌려받지 못했다`, 4);
    ctx.audio.stamp();
    ctx.bus.emit('player:respawn', { reason: 'release' });
    this.relieveJailer();
  }

  private escape(): void {
    const ctx = this.ctx;
    this.jailed = false;
    this.hoursLeft = 0;
    ctx.stats.jailbreaks = (ctx.stats.jailbreaks ?? 0) + 1;
    const p = ctx.player;
    p.teleport(p.actor.pos.x, p.actor.pos.z);
    if (this.quietEscape) {
      ctx.hud.notify('옥사를 빠져나왔다 — 압수품 궤짝은 옥사 서쪽에 있다', 'info', 4);
    } else {
      ctx.hud.showBigMessage('파옥(破獄)', '破獄', '옥사를 깨고 달아났다 — 포도청이 뒤집혔다', 3);
      ctx.audio.whistle(p.actor.pos);
      ctx.wanted.reportCrime('jailbreak', p.actor.pos.clone());
    }
    this.relieveJailer();
  }

  private relieveJailer(): void {
    const j = this.jailer;
    if (!j) return;
    j.persistent = false;
    j.keepUntil = this.ctx.now + 30;
    this.jailer = null;
    this.guard = 'away';
  }

  // ───────────────────────── 압수품 궤짝 ─────────────────────────

  private chestOffer(pos: THREE.Vector3): InteractOffer | null {
    if (!this.seized || this.jailed) return null;
    const d = Math.hypot(pos.x - this.chestPos.x, pos.z - this.chestPos.z);
    if (d > 2) return null;
    return {
      dist: d,
      prompt: { key: 'E', text: '압수품 궤짝 열기', detail: '포도청 물건을 훔치는 것 — 들키면 죄' },
      run: () => this.takeChest(),
    };
  }

  private takeChest(): void {
    const ctx = this.ctx;
    const s = this.seized;
    if (!s) return;
    const p = ctx.player;
    for (const w of s.weapons) p.giveWeapon(w, false);
    for (const [k, v] of Object.entries(s.items)) ctx.economy.give(k, v);
    if (s.outfit) ctx.economy.giveOutfit(s.outfit, false);
    if (s.money) p.addMoney(s.money);
    this.seized = null;
    if (this.chestObj) this.chestObj.visible = false;
    p.actor.rig?.play('interact', { duration: 0.8 });
    ctx.audio.coin();
    ctx.hud.notify(`압수품을 되찾았다${s.money ? ` · 엽전 ${s.money}푼` : ''}`, 'seal', 3);
    ctx.wanted.reportCrime('theft', p.actor.pos.clone());
  }

  // ───────────────────────── 매 프레임 ─────────────────────────

  update(dt: number): void {
    const ctx = this.ctx;
    if (!this.jailed) return;
    const cfg = ctx.data.wanted.prison;
    // 형기 (게임 시간)
    const m = this.totalMinutes();
    const dm = m - this.lastMinutes;
    this.lastMinutes = m;
    if (dm > 0 && dm < 2000) this.hoursLeft -= dm / 60;
    if (this.hoursLeft <= 0 && !this.busy && !ctx.hud.modalOpen && !ctx.hud.minigameOpen) {
      this.release();
      return;
    }
    // 옥졸 순환
    const j = this.jailer;
    const jailerOk = !!j && !j.dead && !j.isDowned(ctx.now);
    if (!jailerOk) {
      this.guard = 'away';
    } else if (this.guard === 'coming') {
      this.comingT += dt;
      const [dx, dz] = this.toWorld(DOOR[0], DOOR[1]);
      if (Math.hypot(j!.pos.x - dx, j!.pos.z - dz) < 0.8 || this.comingT > 8) {
        this.guard = 'at_door';
        this.guardT = 7;
        if (j && this.comingT > 8) j.pos.set(dx, j.pos.y, dz);
      }
    } else if (this.guard === 'at_door') {
      if (!ctx.hud.modalOpen && !ctx.hud.minigameOpen) {
        this.guardT -= dt;
        if (this.guardT <= 0) {
          this.guard = 'watching';
          this.guardT = rng.range(cfg.guardWatch[0], cfg.guardWatch[1]);
        }
      }
    } else if (!this.doorOpen) {
      this.guardT -= dt;
      if (this.guardT <= 0) {
        if (this.guard === 'away') {
          this.guard = 'watching';
          this.guardT = rng.range(cfg.guardWatch[0], cfg.guardWatch[1]);
          if (j) ctx.bus.emit('bark', { actorId: j.id, text: rng.pick(['얌전히 있거라.', '어디 보자…', '흠, 별일 없군.']), duration: 2 });
        } else {
          this.guard = 'away';
          this.guardT = rng.range(cfg.guardCycle[0], cfg.guardCycle[1]);
          if (j) ctx.bus.emit('bark', { actorId: j.id, text: rng.pick(['뒷간 좀 다녀오마.', '밥때가 됐군.', '졸려 죽겠네…']), duration: 2 });
        }
      }
    }
    // 창살 뜯는 중 옥졸이 돌아오면 중단
    if (this.gameOpen && this.guard !== 'away' && ctx.hud.minigameOpen && !this.doorOpen) {
      const z = this.zone();
      if (z === 'bars') ctx.hud.interruptMinigame();
    }
  }

  hud(): HudJail | null {
    if (!this.jailed) return null;
    const z = this.zone();
    return {
      hoursLeft: Math.max(0, this.hoursLeft),
      guard: this.guard,
      barProgress: this.barProgress,
      help: this.barsBroken || this.doorOpen ? '살창 밖으로 빠져나가라' : z === 'bars' ? '[E] 창살 뜯기 — 옥졸이 자리를 비웠을 때만' : z === 'door' ? '[E] 옥졸 부르기 — 꾀병·뇌물' : '[E] 형기 채우기 · 창살·옥문 쪽으로 다가가 보자',
    };
  }

  serialize(): { seized: Seized | null } {
    return { seized: this.seized };
  }

  restore(s: { seized: Seized | null } | undefined): void {
    this.seized = s?.seized ?? null;
    if (this.chestObj) this.chestObj.visible = !!this.seized;
    this.jailed = false;
  }
}

function a_beat(ctx: GameContext, dmg: number): void {
  const a = ctx.player.actor;
  a.hp = Math.max(5, a.hp - dmg);
  ctx.hud.pulseDamage(dmg);
  ctx.audio.hit('blunt', a.pos);
}
