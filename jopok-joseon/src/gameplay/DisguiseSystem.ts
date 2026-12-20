import type { GameContext } from '../core/GameContext';
import type { OutfitDef } from '../core/types';
import type { HudDisguise } from '../ui/HudTypes';
import { canSee } from '../ai/Perception';
import { clamp } from '../core/MathUtil';
import { rng } from '../core/Random';
import type { Actor } from './Actor';
import type { InteractOffer } from './PlayerController';

/** 밤 군호(軍號) 짝 — 묻는 말과 답하는 말 */
const GUNHO: [string, string][] = [
  ['산(山)', '천(川)'], ['송(松)', '죽(竹)'], ['청(靑)', '홍(紅)'], ['용(龍)', '호(虎)'],
  ['매(梅)', '란(蘭)'], ['금(金)', '석(石)'], ['일(日)', '월(月)'], ['풍(風)', '운(雲)'],
];

/**
 * 신분 변장 — 복색 교체, 의심 게이지, 정체 발각, 통금·관아 통행, 군호 문답, 뇌물·위조 호패.
 * 관헌이 아는 '용모(knownLook)'와 지금 입은 복색이 다르면 곧바로 알아보지 못한다.
 */
export class DisguiseSystem {
  /** 입은 변장 복색 id (null = 평복) */
  worn: string | null = null;
  suspicion = 0;
  /** 관헌이 수배자로 알고 있는 용모 ('plain' 또는 복색 id) */
  knownLook = 'plain';
  private blownT = 0;
  private warning: string | null = null;
  private warnT = 0;
  private lastFightT = -100;
  private changing = false;
  /** 같은 순라에게 두 번 묻지 않음 */
  private askedBy = new Set<number>();
  private wavedBy = new Set<number>();
  private bribedBy = new Map<number, number>();
  private observeLawT = 0;
  /** 군호 쪽지를 산 날 */
  gunhoNoteDay = -1;

  constructor(private ctx: GameContext) {}

  init(): void {
    const ctx = this.ctx;
    ctx.bus.on('combat:hit', (e) => {
      if (e.attackerId === ctx.player.actor.id) this.lastFightT = ctx.now;
    });
    ctx.bus.on('time:paru', () => {
      this.askedBy.clear();
      this.wavedBy.clear();
    });
    ctx.bus.on('player:respawn', () => {
      this.suspicion = 0;
      this.blownT = 0;
    });
    ctx.player.providers.push((pos) => this.bribeOffer(pos));
  }

  get def(): OutfitDef | null {
    return this.worn ? this.ctx.data.economy.outfits[this.worn] ?? null : null;
  }
  get look(): string {
    return this.worn ?? 'plain';
  }
  get gwanaAccess(): boolean {
    return !!this.def?.gwanaAccess && this.blownT <= 0;
  }
  get gangFriendly(): boolean {
    return !!this.def?.gangFriendly;
  }
  get blown(): boolean {
    return this.blownT > 0;
  }

  // ───────────────────────── 옷 갈아입기 ─────────────────────────

  /** 복색을 갈아입음 (1.6초, 관헌이 보면 의심) */
  wear(id: string | null, instant = false): void {
    const ctx = this.ctx;
    if (this.changing) return;
    if (id && !ctx.economy.outfits.has(id)) return;
    if (id === this.worn) return;
    const p = ctx.player;
    if (p.actor.hidden || ctx.vehicles.active || ctx.prison.jailed) {
      ctx.hud.hint('지금은 옷을 갈아입을 수 없다', 1.4);
      return;
    }
    const finish = (): void => {
      this.changing = false;
      p.busy = false;
      this.worn = id;
      const asset = id ? ctx.data.economy.outfits[id].asset : 'chr_player';
      p.setOutfitAsset(asset);
      this.suspicion = 0;
      this.blownT = 0;
      // 누군가 보는 앞에서 갈아입었으면 들통
      const seer = this.lawWatching(28);
      if (seer && ctx.wanted.level > 0) {
        this.blow(seer, '옷 갈아입는 걸 들켰다!');
      } else if (seer) {
        this.suspicion = 0.6;
        ctx.bus.emit('bark', { actorId: seer.id, text: '거기서 뭘 하는 게냐?', duration: 2 });
      } else if (ctx.wanted.level > 0 && this.look !== this.knownLook) {
        ctx.hud.notify('옷을 갈아입었다 — 포졸들이 곧바로 알아보지 못한다', 'info', 3);
      } else {
        ctx.hud.hint(id ? `${ctx.data.economy.outfits[id].name}으로 갈아입었다` : '평복으로 갈아입었다', 2);
      }
      ctx.bus.emit('player:disguise', { id });
    };
    if (instant) {
      finish();
      return;
    }
    this.changing = true;
    p.busy = true;
    p.actor.rig?.play('interact', { duration: 1.5 });
    ctx.audio.uiConfirm();
    ctx.hud.setFade(0.55);
    setTimeout(() => {
      ctx.hud.setFade(0);
      finish();
    }, 900);
  }

  /** 'O' 키: 가진 복색 고르기 */
  async chooseOutfit(): Promise<void> {
    const ctx = this.ctx;
    const owned = [...ctx.economy.outfits];
    if (!owned.length) {
      ctx.hud.hint('갈아입을 옷이 없다 — 의전에서 사거나 빨랫줄·쓰러진 자에게서 얻을 수 있다', 2.5);
      return;
    }
    const p = ctx.player;
    p.busy = true;
    ctx.input.exitLock();
    const choice = await ctx.hud.openModal({
      title: '옷 갈아입기',
      hanja: '更衣',
      body: this.worn ? `지금 ${this.def!.name}을(를) 입고 있다. 관헌 눈앞에서 갈아입으면 들통난다.` : '지금 평복 차림이다. 관헌 눈앞에서 갈아입으면 들통난다.',
      options: [
        { id: 'plain', label: '평복 (무명 왈패)', detail: '본래 차림', disabled: this.worn === null },
        ...owned.map((id) => {
          const o = ctx.data.economy.outfits[id];
          return { id, label: `${o.name} (${o.hanja})`, detail: o.description, disabled: this.worn === id };
        }),
      ],
      cancelLabel: '그만두기',
    });
    p.busy = false;
    if (!choice) return;
    this.wear(choice === 'plain' ? null : choice);
  }

  // ───────────────────────── 관헌 인식 ─────────────────────────

  /**
   * 관헌 AI 가 플레이어를 '보았을 때' 호출. 알아보면 true.
   * 수배 중이 아니면 보이는 그대로 true (통금·관아 판정은 WantedSystem 이 따로 함).
   */
  observe(by: Actor, interval: number): boolean {
    const ctx = this.ctx;
    const w = ctx.wanted;
    this.observeLawT = ctx.now;
    // 포졸 사칭: 수배 없을 때도 의심 누적
    if (w.level === 0) {
      this.accumulate(by, interval);
      return true;
    }
    if (this.blownT > 0 || this.look === this.knownLook) return true;
    if (this.accumulate(by, interval)) {
      this.blow(by, '정체가 드러났다!');
      return true;
    }
    return false;
  }

  /** 의심 누적 — 다 차면 true */
  private accumulate(by: Actor, interval: number): boolean {
    const ctx = this.ctx;
    const cfg = ctx.data.wanted.disguise;
    const def = this.def;
    const p = ctx.player;
    const d = by.pos.distanceTo(p.actor.pos);
    const behave = this.behaviour();
    let rate: number;
    if (!def) {
      // 평복: 수배 중이면 용모가 달라졌을 때만 이 경로 (knownLook 이 변장이었음)
      if (ctx.wanted.level === 0) return false;
      rate = cfg.lookRateBase * 0.8;
    } else {
      rate = cfg.lookRateBase * def.lookMult;
      if (ctx.time.night01 > 0.6 && def.nightLookMult) rate *= def.nightLookMult;
      if (def.marketBlend && this.inMarket()) rate *= def.marketBlend;
    }
    if (ctx.wanted.level === 0) {
      // 수배 없을 때: 행동이 수상할 때만 (포졸 사칭 감시)
      if (!def || behave.score <= 0) return false;
      rate = 0;
    }
    if (d < cfg.nearRange) rate += cfg.lookRateNear * (1 - d / cfg.nearRange) * (def ? def.lookMult : 1);
    rate += behave.score;
    if (behave.text) this.setWarning(behave.text);
    this.suspicion = clamp(this.suspicion + rate * interval, 0, 1);
    if (this.suspicion >= 1) {
      if (ctx.wanted.level === 0) {
        this.suspicion = 0.4;
        if (this.worn === 'pojol') {
          ctx.bus.emit('bark', { actorId: by.id, text: '네 이놈! 포졸 행세를 하다니!', duration: 2.4 });
          this.blownT = ctx.data.wanted.disguise.blownCooldown;
          this.knownLook = this.look;
          ctx.wanted.reportCrime('impersonation', p.actor.pos.clone());
        } else {
          ctx.bus.emit('bark', { actorId: by.id, text: '수상한 자로구나… 썩 물러가라!', duration: 2.2 });
        }
        return false;
      }
      return true;
    }
    return false;
  }

  /** 변장 신분에 어긋나는 행동 점수 (초당 의심 증가량) */
  private behaviour(): { score: number; text: string | null } {
    const ctx = this.ctx;
    const def = this.def;
    if (!def) return { score: 0, text: null };
    const p = ctx.player;
    const a = p.actor;
    const s = def.suspicious;
    const short = def.short;
    if (ctx.now - this.lastFightT < 2.5 && s.fight > 0) return { score: s.fight, text: `${short} 차림으로 주먹질이라니…` };
    if ((p.traversing === 'climb' || p.traversing === 'vault' || p.hanging) && s.climb > 0) return { score: s.climb, text: `${short}이(가) 담을 넘다니…` };
    if (p.onRoof && s.roof > 0) return { score: s.roof, text: `${short}이(가) 지붕 위에?` };
    const w = p.current;
    if (w.lethal && w.id !== 'fist' && s.weapon > 0) return { score: s.weapon, text: `${short} 차림에 흉기를 들고 있다` };
    if (p.aiming && w.ranged && s.weapon > 0) return { score: s.weapon, text: '사람을 겨누고 있다' };
    if (p.speed > 6.2 && s.sprint > 0) return { score: s.sprint, text: `${short}이(가) 내달리다니…` };
    if (a.crouching && s.crouch > 0) return { score: s.crouch, text: '살금살금 기는 꼴이 수상하다' };
    return { score: 0, text: null };
  }

  private setWarning(t: string): void {
    this.warning = t;
    this.warnT = 1.2;
  }

  /** 정체 발각 — 관헌이 지금 용모를 기억 */
  private blow(by: Actor | null, msg: string): void {
    const ctx = this.ctx;
    this.knownLook = this.look;
    this.suspicion = 1;
    this.blownT = ctx.data.wanted.disguise.blownCooldown;
    if (by) {
      ctx.bus.emit('bark', { actorId: by.id, text: this.worn ? '변장을 했어도 알아보겠다! 저놈이다!' : '저기 있다!', duration: 2.2 });
      ctx.audio.whistle(by.pos);
    }
    if (this.worn) ctx.hud.notify(`${msg} — ${this.def!.short} 차림이 들통났다`, 'danger', 3);
  }

  /** 범죄가 신고되어 수배가 붙음: 지금 용모가 알려짐 */
  crimeSeen(byLaw: boolean): void {
    this.knownLook = this.look;
    if (byLaw && this.worn) {
      this.blownT = this.ctx.data.wanted.disguise.blownCooldown;
      this.suspicion = 1;
    }
  }

  private lawWatching(range: number): Actor | null {
    const ctx = this.ctx;
    const p = ctx.player.actor;
    let seer: Actor | null = null;
    ctx.actors.query(p.pos.x, p.pos.z, range, (a) => {
      if (seer || a.kind !== 'npc' || a.faction !== 'law' || a.dead || a.isDowned(ctx.now)) return;
      if (canSee(ctx, a, p)) seer = a;
    });
    return seer;
  }

  private inMarket(): boolean {
    const ctx = this.ctx;
    const p = ctx.player.actor.pos;
    if (ctx.market.contains(p.x, p.z) && ctx.market.open) return true;
    if (!ctx.world.marketOpen) return false;
    for (const s of ctx.world.stalls) if (Math.abs(s.x - p.x) < 14 && Math.abs(s.z - p.z) < 14) return true;
    return false;
  }

  // ───────────────────────── 통금 ─────────────────────────

  /** 통금 검문을 그냥 통과하는가 (WantedSystem.spotted 에서 호출) */
  curfewPass(by: Actor): boolean {
    const ctx = this.ctx;
    const def = this.def;
    if (!def || this.blownT > 0) return false;
    if (ctx.vehicles.active && ctx.vehicles.kind === 'gama') {
      if (!this.wavedBy.has(by.id)) {
        this.wavedBy.add(by.id);
        ctx.bus.emit('bark', { actorId: by.id, text: '대감마님 행차시다, 길을 비켜라!', duration: 2.2 });
      }
      return true;
    }
    if (def.curfewExempt) {
      this.maybeAskPassword(by);
      return true;
    }
    if (this.wavedBy.has(by.id)) return true;
    const chance = def.curfewWaveChance ?? 0;
    if (chance <= 0) return false;
    this.wavedBy.add(by.id);
    if (rng.chance(chance)) {
      const line = this.worn === 'yangban' ? '나으리, 밤이 깊었습니다. 어서 댁으로 드시지요.' : this.worn === 'byeolgam' ? '…별감 나리시구먼. 조심해 가시오.' : '어서 가던 길 가게.';
      ctx.bus.emit('bark', { actorId: by.id, text: line, duration: 2.4 });
      return true;
    }
    return false;
  }

  private tonightGunho(): [string, string] {
    const day = this.nightKey();
    const i = ((day * 7 + 3) % GUNHO.length + GUNHO.length) % GUNHO.length;
    return GUNHO[i];
  }

  /** 포졸 차림: 순라가 군호를 물음 */
  private maybeAskPassword(by: Actor): void {
    const ctx = this.ctx;
    const cfg = ctx.data.wanted.disguise;
    if (this.askedBy.has(by.id) || by.role !== 'curfew' || ctx.hud.modalOpen || ctx.hud.minigameOpen) return;
    if (by.pos.distanceTo(ctx.player.actor.pos) > cfg.passwordAskRange) return;
    this.askedBy.add(by.id);
    if (!rng.chance(cfg.passwordChance)) return;
    void this.askPassword(by);
  }

  private async askPassword(by: Actor): Promise<void> {
    const ctx = this.ctx;
    const [q, a] = this.tonightGunho();
    const wrong = rng.pick(GUNHO.filter((g) => g[1] !== a));
    const wrong2 = rng.pick(GUNHO.filter((g) => g[1] !== a && g[1] !== wrong[1]));
    const opts = [a, wrong[1], wrong2[1]].sort(() => rng.next() - 0.5);
    const hasNote = this.gunhoNoteDay === this.nightKey();
    ctx.bus.emit('bark', { actorId: by.id, text: `군호! ${q}!`, duration: 2.5 });
    const p = ctx.player;
    p.busy = true;
    ctx.input.exitLock();
    const prev = ctx.simScale;
    ctx.simScale = 0.05;
    const choice = await ctx.hud.openModal({
      title: '순라의 군호 문답',
      hanja: '軍號',
      body: `순라군이 초롱을 들이대며 묻는다: "군호! ${q}!"${hasNote ? `  (쪽지에 적힌 오늘 밤 답: ${a})` : ''}`,
      options: opts.map((o) => ({ id: o, label: `"${o}!"` })),
      cancelLabel: '얼버무린다',
    });
    ctx.simScale = prev;
    p.busy = false;
    if (choice === a) {
      ctx.bus.emit('bark', { actorId: by.id, text: '수고하오. 지나가시오.', duration: 2 });
      ctx.audio.uiConfirm();
      return;
    }
    ctx.audio.uiDeny();
    this.blow(by, '군호를 틀렸다');
    ctx.wanted.reportCrime('impersonation', p.actor.pos.clone(), { victim: by });
  }

  private nightKey(): number {
    return this.ctx.time.day + (this.ctx.time.hour < 5 ? -1 : 0);
  }

  buyGunhoNote(): void {
    const t = this.ctx.time;
    this.gunhoNoteDay = t.hour < 5 ? t.day - 1 : t.day;
  }

  // ───────────────────────── 뇌물·위조 호패 ─────────────────────────

  private bribeTarget(): Actor | null {
    const ctx = this.ctx;
    const w = ctx.wanted;
    const p = ctx.player.actor;
    const cfg = ctx.data.wanted.bribe;
    if (w.curfewStopActive) {
      const by = ctx.actors.get(w.curfewStopBy);
      if (by && by.pos.distanceTo(p.pos) < 4.5) return by;
      return null;
    }
    if (w.level < 1 || w.level > cfg.maxLevel) return null;
    let best: Actor | null = null;
    let bd = 3.6;
    ctx.actors.query(p.pos.x, p.pos.z, 3.6, (a, d) => {
      if (a.kind !== 'npc' || a.faction !== 'law' || a.dead || a.isDowned(ctx.now)) return;
      if (a.role === 'soldier' || a.role === 'gunner' || a.role === 'cavalry' || a.role === 'cannon') return;
      if (d < bd) {
        bd = d;
        best = a;
      }
    });
    return best;
  }

  private bribeOffer(pos: { x: number; z: number }): InteractOffer | null {
    const ctx = this.ctx;
    if (ctx.player.actor.bound) return null;
    const by = this.bribeTarget();
    if (!by) return null;
    const until = this.bribedBy.get(by.id) ?? -1;
    if (ctx.now < until) return null;
    return {
      dist: Math.max(0.1, Math.hypot(by.pos.x - pos.x, by.pos.z - pos.z) - 1.5),
      prompt: { key: 'E', text: '뇌물·호패 내밀기', detail: ctx.wanted.curfewStopActive ? '통금 검문 무마' : '포교에게 엽전을 쥐여 준다' },
      run: () => void this.bribe(by),
    };
  }

  private async bribe(by: Actor): Promise<void> {
    const ctx = this.ctx;
    const w = ctx.wanted;
    const cfg = ctx.data.wanted.bribe;
    const p = ctx.player;
    const curfew = w.curfewStopActive;
    const def = this.def;
    const mult = def?.bribeMult ?? 1;
    const base = curfew ? cfg.curfewBase : cfg.basePerLevel[Math.min(cfg.basePerLevel.length - 1, w.level - 1)];
    const required = Math.round(base * mult);
    const hopae = ctx.economy.count('hopae_forged');
    this.bribedBy.set(by.id, ctx.now + cfg.cooldown);
    p.busy = true;
    ctx.input.exitLock();
    const prev = ctx.simScale;
    ctx.simScale = 0.03;
    ctx.bus.emit('bark', { actorId: by.id, text: curfew ? '이 밤중에 어딜 쏘다니느냐!' : '꼼짝 마라!', duration: 2 });
    const res = await ctx.hud.openBribe({
      title: curfew ? '통금 검문' : '포교와의 흥정',
      hanja: curfew ? '巡邏' : '賂物',
      body: curfew
        ? `순라군: "인정이 지났는데 웬 놈이냐? 호패를 보자."`
        : `포교: "네 죄를 알렷다! …허나 사정이 딱하다면 들어나 보마."`,
      money: p.money,
      suggested: required,
      min: Math.min(p.money, Math.max(1, Math.round(required * 0.2))),
      max: Math.max(1, Math.min(p.money, required * 3)),
      forgedHopae: hopae,
    });
    ctx.simScale = prev;
    p.busy = false;
    if (res.action === 'refuse') {
      ctx.bus.emit('bark', { actorId: by.id, text: '흥, 고분고분 따라오지 않겠다?', duration: 2 });
      return;
    }
    if (res.action === 'hopae') {
      const chance = this.worn === 'yangban' ? cfg.hopaeSuccessYangban : cfg.hopaeSuccess;
      if (rng.chance(chance)) {
        ctx.bus.emit('bark', { actorId: by.id, text: curfew ? '…흠, 급한 볼일이 있었구먼. 가 보게.' : '…사람을 잘못 봤나 보오. 가시오.', duration: 2.4 });
        this.letGo(curfew, '위조 호패가 통했다');
      } else {
        ctx.economy.take('hopae_forged', 1);
        ctx.bus.emit('bark', { actorId: by.id, text: '이건 가짜 호패가 아니냐! 이놈을 묶어라!', duration: 2.4 });
        ctx.hud.notify('위조 호패를 빼앗겼다 — 죄가 무거워진다', 'danger', 3);
        if (curfew) w.curfewStopBy = -1;
        this.blow(by, '위조 호패가 들통났다');
        w.reportCrime('forgery', p.actor.pos.clone(), { victim: by });
      }
      return;
    }
    const amount = Math.max(0, Math.min(p.money, Math.round(res.amount)));
    p.addMoney(-amount);
    ctx.audio.coin();
    const ratio = amount / Math.max(1, required);
    const chance = clamp(Math.pow(ratio, 1.6) * 0.92, 0, 0.97);
    if (rng.chance(chance)) {
      ctx.bus.emit('bark', { actorId: by.id, text: ratio > 1.4 ? '허허, 내 오늘 아무것도 못 보았네.' : '…험, 이번만 봐주는 게다.', duration: 2.4 });
      this.letGo(curfew, `엽전 ${amount}푼을 쥐여 주었다`);
    } else {
      ctx.bus.emit('bark', { actorId: by.id, text: amount < required * 0.5 ? '이걸 받으라고? 나를 뭘로 보고!' : '돈은 잘 받았다. 그래도 죄는 죄지!', duration: 2.4 });
      ctx.hud.notify('뇌물이 통하지 않았다 — 뇌물 공여죄가 더해진다', 'danger', 3);
      if (curfew) w.curfewStopBy = -1;
      w.reportCrime('bribery', p.actor.pos.clone(), { victim: by });
    }
  }

  private letGo(curfew: boolean, msg: string): void {
    const ctx = this.ctx;
    const w = ctx.wanted;
    if (curfew) {
      w.curfewStopBy = -1;
      w.curfewCooldown = 90;
      ctx.hud.notify(`${msg} — 순라가 눈감아 주었다`, 'info', 3);
    } else {
      w.clear(false);
      ctx.npcs.releaseChase();
      ctx.hud.notify(`${msg} — 포교가 추적을 거두었다`, 'seal', 3.5);
    }
    ctx.stats.bribes = (ctx.stats.bribes ?? 0) + 1;
  }

  // ───────────────────────── 매 프레임 ─────────────────────────

  update(dt: number): void {
    const ctx = this.ctx;
    this.blownT = Math.max(0, this.blownT - (ctx.wanted.level === 0 ? dt * 3 : dt));
    this.warnT -= dt;
    if (this.warnT <= 0) this.warning = null;
    // 관헌이 한동안 안 보면 의심이 가라앉음
    if (ctx.now - this.observeLawT > 0.6) {
      let decay = ctx.data.wanted.disguise.decay;
      if (this.def?.marketBlend && this.inMarket()) decay *= 3;
      if (this.blownT <= 0) this.suspicion = Math.max(0, this.suspicion - decay * dt);
    }
    // 수배가 풀리면 관헌의 용모 기억도 흐려짐
    if (ctx.wanted.level === 0 && this.blownT <= 0) this.knownLook = 'plain';
    // 수배 중 의심 경고 (행동)
    if (this.def && ctx.now - this.observeLawT < 0.6) {
      const b = this.behaviour();
      if (b.text) this.setWarning(b.text);
    }
    if (ctx.input.pressed('KeyO') && !ctx.hud.modalOpen && !ctx.hud.minigameOpen && !ctx.player.busy && !ctx.prison.jailed) void this.chooseOutfit();
  }

  hud(): HudDisguise | null {
    const def = this.def;
    if (!def) return null;
    return { id: this.worn!, name: def.short, hanja: def.hanja, blown: this.blownT > 0, warning: this.warning };
  }

  serialize(): { worn: string | null } {
    return { worn: this.worn };
  }

  restore(s: { worn: string | null } | undefined): void {
    const id = s?.worn ?? null;
    this.worn = null;
    if (id && this.ctx.economy.outfits.has(id)) this.wear(id, true);
    else this.ctx.player.setOutfitAsset('chr_player');
    this.suspicion = 0;
    this.blownT = 0;
    this.knownLook = 'plain';
  }
}
