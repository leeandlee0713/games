import * as THREE from 'three';
import { ease } from '../engine/Flow.js';
import { store } from '../engine/store.js';
import { TALKS, PAY, DAYS, CHANT, LAST_DAY, LOG_FIRST } from '../data/ScenarioData.js';
import { ValveGame, FuseGame } from './MaintenanceMinigame.js';
import { NIGHTS, dress } from './Nights.js';

const SAVE = 'baekhwa.save';
const tmp = new THREE.Vector3();

export function newState() {
  return {
    v: 2, day: 1, seg: 0, clock: 22 * 60, suspicion: 20, susStart: 20, rulesUpTo: 1, truth: 0, pay: 0,
    rules: {}, today: [], faults: [], parcels: [], log: [], f: {},
  };
}

/**
 * 사건 진행. 밤마다 조각(seg)으로 나뉜 시나리오를 차례로 돌리고,
 * 대화 데이터(TALKS)가 부르는 효과 함수들을 내준다.
 */
export class Director {
  constructor(g) {
    this.g = g;
    this.s = null;
    this.tick = null;
    this.drawnMin = -1;
  }

  // ───────── 저장 ─────────

  static saved() {
    const s = store.get(SAVE);
    return s && s.v === 2 && s.day >= 1 && s.day <= LAST_DAY ? s : null;
  }

  save() {
    store.set(SAVE, this.s);
  }

  // ───────── 진행 ─────────

  async play(state) {
    const { g } = this;
    let resumed = state.seg > 0;
    this.s = g.s = state;
    this.over = false;
    g.menu.close();
    g.endings.reset();
    for (;;) {
      this.resetWorld();
      const list = NIGHTS[this.s.day];
      // 밖에 나가 있던 조각에서 이어지면 그 조각이 스스로 자리를 잡는다
      if (resumed && !list[this.s.seg]?.afoot) {
        g.desk.enter();
        await this.reveal(0.9);
      }
      while (this.s.seg < list.length) {
        this.save();
        await list[this.s.seg](this);
        this.s.seg++;
      }
      resumed = false;
      // 자고 일어나면 의심도 조금은 식는다
      const suspicion = Math.max(15, Math.round(this.s.suspicion * 0.75));
      Object.assign(this.s, { day: this.s.day + 1, seg: 0, clock: 22 * 60, today: [], faults: [], suspicion, susStart: suspicion });
    }
  }

  resetWorld() {
    const { g, s } = this;
    this.tick = null;
    g.figs.hideAll();
    g.pursuit.reset();
    g.field.reset();
    g.desk.reset();
    g.dlg.reset();
    g.docs.reset();
    g.hud.reset();
    g.hud.cover = 1;
    g.audio.stopAll();
    g.audio.setPower(true);
    g.map.reset(s.day);
    g.visit.reset();
    g.player.flash = false;
    g.player.fov = 62;
    g.player.shake = 0;
    Object.assign(g.fx, { glitch: 0, static: 0, danger: 0, flash: 0, cctv: 0, dim: 1, sat: 1, fade: 0 });
    s.f.power = true;
    if (s.seg === 0) g.setMode('black');
    dress(this);
  }

  update(dt) {
    const { g, s } = this;
    if (!s) return;
    this.tick?.(dt);
    const m = Math.floor(s.clock);
    if (m !== this.drawnMin) {
      this.drawnMin = m;
      g.map.drawClock(m);
    }
    for (const f of g.figs.all) {
      if (!f.visible || !f.steps || f.speed < 0.2) continue;
      f.gait = (f.gait ?? 0) + f.speed * dt;
      if (f.gait > 0.72) {
        f.gait = 0;
        const p = f.pos;
        const sf = g.map.floorAt(p.x, p.z, p.y)?.surface ?? 'concrete';
        g.audio.step(sf, { pos: [p.x, p.y + 0.1, p.z], gain: f.stepGain ?? 0.8, muffle: g.mode === 'desk' ? 1400 : 0 });
      }
    }
  }

  /** 뒤에서 따로 도는 짧은 장면. 중단되면 조용히 사라진다 */
  bg(fn) {
    return fn().catch((e) => {
      if (e?.name !== 'Cancelled') console.error(e);
    });
  }

  wait(sec) {
    return this.g.flow.wait(sec);
  }

  until(pred, timeout) {
    return this.g.flow.until(pred, timeout);
  }

  goal(t) {
    this.g.hud.setObjective(t);
  }

  /** 시계를 목표 시각까지 감는다. 그동안 책상 위 물건은 마음대로 볼 수 있다 */
  async clockTo(min, sec = 6) {
    const s = this.s;
    const from = s.clock;
    if (min <= from) return;
    await this.g.flow.tween(sec, (k) => {
      s.clock = from + (min - from) * k;
    }, ease.linear);
    // 문서를 읽는 중이면 다 읽을 때까지 사건을 미룬다
    await this.until(() => !this.g.docs.active);
  }

  // ───────── 화면 가림 ─────────

  async reveal(sec = 0.6) {
    const h = this.g.hud;
    const a = h.cover;
    await this.g.flow.tween(sec, (k) => {
      h.cover = a * (1 - k);
    });
  }

  async cover(sec = 0.4) {
    const h = this.g.hud;
    const a = h.cover;
    await this.g.flow.tween(sec, (k) => {
      h.cover = a + (1 - a) * k;
    });
  }

  /** 검은 화면에 한 줄씩 찍히는 글 */
  async black(lines, o = {}) {
    const { g } = this;
    const h = g.hud;
    for (const text of lines) {
      const b = { text, n: 0, a: 1, color: o.color, skip: o.skip ? '클릭하면 넘어간다' : null };
      h.black = b;
      let next = false;
      let hold = 0;
      const len = text.replace(/\n/g, '').length;
      let last = g.time;
      await this.until(() => {
        const dt = g.time - last;
        last = g.time;
        const go = g.input.eat('Space', 'Enter', 'KeyE') || g.input.eatClick();
        if (b.n < len) {
          if (go && o.skip) b.n = len;
          hold -= dt;
          while (hold <= 0 && b.n < len) {
            b.n++;
            hold += 0.055;
            if (b.n % 2) g.audio.play('type', { bus: g.audio.ui, gain: 0.55 });
          }
          hold = b.n >= len ? (o.hold ?? 1.5) : hold;
        } else {
          hold -= dt;
          if (hold <= 0 || (go && o.skip)) next = true;
        }
        return next;
      });
      await g.flow.tween(0.35, (k) => {
        b.a = 1 - k;
      });
    }
    h.black = null;
  }

  async dayCard() {
    const { g, s } = this;
    const d = DAYS[s.day];
    g.hud.cover = 1;
    g.audio.zone('paper');
    g.audio.play('cut', { gain: 0.5 });
    g.hud.card = { title: d.title, sub: `${d.year} ${d.dow}요일  밤 10시`, t: 0 };
    await this.wait(2.8);
    g.hud.card.out = g.hud.card.t;
    await this.wait(0.7);
    g.hud.card = null;
  }

  // ───────── 전화와 인터폰 ─────────

  /** 벨을 울리고 받을 때까지 기다린다 */
  async ring(kind, lamp = null) {
    const { g } = this;
    const name = kind === 'phone' ? 'bell' : 'buzzer';
    g.desk.incoming = { kind, lamp, t: 0, picked: false };
    if (lamp) g.map.lamp(lamp, true);
    g.audio.startRing(name, kind === 'phone' ? 2.9 : 2.1, { gain: 0.85 });
    await this.until(() => g.desk.incoming.picked);
    g.audio.stopRing(name);
    g.desk.incoming = null;
    g.audio.play('pickup');
    await this.wait(0.45);
  }

  async call(id, kind, lamp = null) {
    await this.ring(kind, lamp);
    const r = await this.talk(id);
    if (lamp) this.g.map.lamp(lamp, false);
    return r;
  }

  async talk(id) {
    const { g, s } = this;
    const t = TALKS[id];
    const used = new Set();
    let node = 'start';
    let out = null;
    g.dlg.open(t.line, t.memo, t.noise);
    while (node) {
      const n = t.nodes[node];
      if (!n) throw new Error(`대화 ${id} 에 ${node} 노드가 없습니다`);
      const here = node;
      if (n.do) await n.do(this, s);
      for (const x of n.say ?? []) {
        const v = typeof x === 'function' ? x(s) : x;
        if (v == null) continue;
        await (Array.isArray(v) ? g.dlg.say(v[0], v[1]) : g.dlg.say(t.who, v));
      }
      if (n.after) await n.after(this, s);
      if (n.out) out = n.out;
      if (n.choices) {
        const c = await g.dlg.choose(() => n.choices.filter((k) => (!k.if || k.if(s)) && !(k.once && used.has(`${here}>${k.to}`))));
        used.add(`${here}>${c.to}`);
        c.do?.(this, s);
        node = c.to;
      } else node = n.to ?? null;
    }
    g.dlg.close();
    return out;
  }

  // ───────── 대화가 부르는 효과 ─────────

  sus(d) {
    const { g, s } = this;
    s.suspicion = Math.max(0, Math.min(100, s.suspicion + d));
    if (d >= 5) g.fx.glitch = Math.max(g.fx.glitch, 0.25 + d * 0.015);
  }

  truth(n) {
    this.s.truth += n;
  }

  rule(n, ok, note = '', d = 0) {
    const { g, s } = this;
    s.rules[n] = s.rules[n] === false ? false : ok;
    s.today.push({ n, ok, note });
    if (ok) return this.sus(-2);
    g.hud.slip({ head: `제${n}조`, note, fine: -PAY.rule });
    this.sus(d);
  }

  fault(note) {
    this.s.faults.push(note);
    this.g.hud.slip({ head: '업무 과실', note, fine: -PAY.fault });
  }

  parcel(to, item, res) {
    this.s.parcels.push({ d: `11/${11 + this.s.day}`, to, item, res, mine: true });
  }

  memo(lines) {
    this.g.dlg.memo = lines;
  }

  lineTo(line) {
    const a = this.g.audio;
    a.play('hangup', { gain: 0.6 });
    a.play('pickup', { delay: 0.35 });
    this.g.dlg.setLine(line);
  }

  backTo(line) {
    this.g.dlg.setLine(line);
  }

  silence(sec) {
    this.g.dlg.mute = sec;
  }

  /** 받은 민원을 《민원 및 업무처리 일지》에 한 줄 적는다 */
  log(room, name, text, result, o = {}) {
    const { g, s } = this;
    const m = Math.floor(s.clock) % 1440;
    const no = LOG_FIRST + s.log.length;
    s.log.push({
      no,
      d: `11/${11 + s.day + (s.clock >= 1440 ? 1 : 0)}`,
      t: o.t ?? `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`,
      room, name, text, result,
      ...(o.odd ? { odd: true } : {}),
    });
    if (o.quiet) return;
    g.hud.toast = { text: `민원 일지 ${no}번 기록`, t: 0 };
    g.audio.play('pen', { bus: g.audio.ui, gain: 0.7 });
  }

  /**
   * 통화를 끊지 않은 채 CAM 2를 보게 한다. 전화 너머에서는 키패드가 울리는데 화면의 복도는 비어 있다.
   * 화면 구석의 초는 같은 자리를 맴돈다
   */
  async checkCam2() {
    const { g } = this;
    const { desk, hud, audio } = g;
    const beep = () => audio.play('keypad', { n: 4, gain: 0.7 });
    desk.pin = 1;
    desk.guide = 'cctv';
    desk.loop = { cam: 1, from: 14, len: 5, at: Math.floor(g.time) };
    hud.hint = 'CCTV를 열어 CAM 2를 본다{ (C)|}';
    beep();
    const seen = await this.watch(1, 0.8, 40);
    hud.hint = null;
    desk.guide = null;
    if (seen) {
      beep();
      await this.wait(2.6);
      beep();
      await this.wait(1.8);
    }
    desk.pin = null;
    desk.loop = null;
  }

  /** 통화 사이로 지하의 기계음이 새어 들었다가 끊긴다 */
  async crosstalk() {
    const { g } = this;
    const { fx, audio, dlg } = g;
    fx.glitch = 0.9;
    fx.static = 0.7;
    audio.play('chant', { line: 0, rate: 1.25, gain: 1.1 });
    audio.loop('line', 0.95, { bus: audio.sfx, fade: 0.05 });
    await dlg.pass('chant', CHANT[0], 2.1);
    fx.glitch = 0.7;
    dlg.setLine('101');
    dlg.full = '';
    await this.wait(0.7);
  }

  /** 문밖에서 같은 말이 되감은 듯 되풀이된다 */
  knockLoop() {
    const { audio } = this.g;
    for (let i = 0; i < 4; i++) audio.play('knock', { pos: [4.2, 1.2, 4.05], n: 3, gap: 0.21, delay: 0.1 + i * 1.05, gain: 0.9 });
  }

  /** 할머니의 목소리가 찢어지며 다른 소리로 바뀐다 */
  tearVoice() {
    const { fx, audio, player } = this.g;
    audio.play('tear');
    fx.glitch = 1;
    fx.static = 0.8;
    player.shake = 0.7;
    this.g.map.lamp('101', true);
  }

  async readLedger() {
    const { g, s } = this;
    await g.docs.open('ledger');
    if (!s.f.ledgerRead) this.truth(2);
    s.f.ledgerRead = true;
  }

  // ───────── 책상과 바깥 ─────────

  /** 해당 채널을 sec 초 동안 지켜볼 때까지 */
  watch(cam, sec, timeout) {
    const v = this.g.desk.viewT;
    const base = v[cam];
    return this.until(() => v[cam] - base >= sec, timeout);
  }

  /** [외근 나가기] 를 누를 때까지 기다렸다가 1인칭으로 바꾼다 */
  async goOut(o = {}) {
    const { g } = this;
    const { desk } = g;
    desk.exit = { t: 0, go: false };
    let late = !!o.late;
    for (;;) {
      await this.until(() => desk.exit.go || (late && desk.exit.t > 40));
      if (desk.exit.go) break;
      late = false;
      await this.call(o.late, 'phone');
    }
    desk.exit = null;
    desk.cctv = false;
    await this.cover(0.3);
    g.field.enter(o);
    await this.wait(0.2);
    await this.reveal(0.5);
  }

  async comeBack(text = '경비실 자리로 돌아간다') {
    const { g } = this;
    this.goal(text);
    await this.action('chair', { hint: '자리에 앉는다' });
    await this.toDesk();
  }

  async toDesk() {
    const { g } = this;
    g.field.frozen = true;
    await this.cover(0.35);
    g.field.leave();
    g.desk.enter();
    this.goal(null);
    await this.reveal(0.6);
  }

  /** id 자리에서 E 를 누를 때까지 */
  action(id, o = {}) {
    let done = false;
    this.g.field.on(id, {
      ...o,
      run: () => {
        done = true;
        this.g.field.off(id);
      },
    });
    return this.until(() => done);
  }

  walk(fig, points, speed) {
    let done = false;
    fig.walk(points, speed, () => {
      done = true;
    });
    return this.until(() => done);
  }

  /** 정비할 물건 앞에 자리를 잡아 준다 */
  async stand(x, z, at) {
    const p = this.g.player;
    const e = new THREE.Vector3(x, p.pos.y + 1.58, z);
    const yaw = Math.atan2(-(at.x - e.x), -(at.z - e.z));
    const pitch = Math.atan2(at.y - e.y, Math.hypot(at.x - e.x, at.z - e.z));
    const x0 = p.pos.x;
    const z0 = p.pos.z;
    const y0 = p.yaw;
    const p0 = p.pitch;
    const dy = Math.atan2(Math.sin(yaw - y0), Math.cos(yaw - y0));
    await this.g.flow.tween(0.25, (k) => {
      p.pos.x = x0 + (x - x0) * k;
      p.pos.z = z0 + (z - z0) * k;
      p.yaw = y0 + dy * k;
      p.pitch = p0 + (pitch - p0) * k;
    });
  }

  /** 미니게임을 끝낼 때까지. 도중에 물러섰다 다시 붙어도 진행도는 남는다 */
  async work(id, x, z, at, hint, make) {
    const { g } = this;
    const { field } = g;
    let game = null;
    for (;;) {
      await this.action(id, { hint });
      await this.stand(x, z, at);
      game ??= make();
      game.left = false;
      game.t = 0;
      field.mini = game;
      await this.until(() => game.done || game.left);
      if (game.done) {
        await this.wait(0.45);
        field.mini = null;
        return game;
      }
      field.mini = null;
    }
  }

  valve(o = {}) {
    const at = new THREE.Vector3(3.5, -1.95, 6.84);
    this.g.audio.loop('steam', 0.24, { pos: at });
    return this.work('valve', 3.5, 5.98, at, '밸브를 돌린다', () => new ValveGame(this.g, at, o)).then((r) => {
      this.g.audio.loop('steam', 0);
      this.g.audio.play('seal', { pos: at });
      return r;
    });
  }

  fuse(o = {}) {
    const at = new THREE.Vector3(-3.3, -1.55, 1.0);
    return this.work('fuse', -2.45, 1.0, at, '차단기를 올린다', () => new FuseGame(this.g, at, o));
  }

  // ───────── 현관 손님 ─────────

  visitor(kind) {
    const f = this.g.fig(kind);
    f.steps = true;
    f.stepGain = 0.5;
    f.show(-1.7, 0, -2.9, 0);
    f.carry?.(true);
    f.walk([[-1.35, 0, 1.95]], 1.5, () => {
      f.faceTo(0, 2.5);
      f.lookTarget = { x: -0.18, y: 1.75, z: 2.6 };
    });
    return f;
  }

  async leave(f) {
    f.lookTarget = null;
    await this.walk(f, [[-1.7, 0, 0.4], [-1.7, 0, -3.3]], 1.35);
    f.hide();
  }

  gate(open) {
    const { map, audio } = this.g;
    map.setDoor('gateL', open);
    map.setDoor('gateR', open);
    audio.play(open ? 'doorOpen' : 'doorClose', { pos: [0.1, 1.2, 2], muffle: this.g.mode === 'desk' ? 1500 : 0 });
  }

  /** 기사가 로비로 들어와 창 앞에 짐을 놓고 나간다 */
  async deliver(f, kind = 'box') {
    const { map, audio } = this.g;
    f.lookTarget = null;
    this.gate(0.9);
    await this.wait(0.5);
    await this.walk(f, [[-0.5, 0, 2.0], [1.0, 0, 2.05], [1.55, 0, 3.35]], 1.7);
    f.faceTo(1.55, 5);
    await this.wait(0.45);
    if (kind === 'box') {
      f.carry(false);
      map.props.parcel.visible = true;
      audio.play('thud', { pos: [1.5, 1, 4], gain: 0.7, muffle: 1600 });
    } else {
      for (let i = 0; i < 4; i++) audio.play('thud', { pos: [1.8, 0.3, 3.7], delay: i * 0.5, muffle: 900 });
      await this.wait(1.5);
      f.carry(false);
      this.showSalt();
    }
    await this.wait(0.7);
    await this.walk(f, [[1.0, 0, 2.05], [-0.5, 0, 2.0]], 1.7);
    this.gate(0);
    await this.leave(f);
  }

  showSalt() {
    this.g.map.props.saltBags.visible = true;
    this.g.map.saltBlock.on = true;
  }

  // ───────── 놀래키기 ─────────

  /** 인물의 얼굴을 똑바로 보게 되는 고개 각도 */
  faceAngles(fig) {
    const p = this.g.player.pos;
    fig.group.updateWorldMatrix(true, true);
    const h = fig.head.localToWorld(tmp.set(0, 0.13, 0.06));
    const x = h.x - p.x;
    const z = h.z - p.z;
    return [Math.atan2(-x, -z), Math.atan2(h.y - (p.y + 1.58), Math.hypot(x, z))];
  }

  /** 고개가 저절로 그쪽으로 돌아가고, 돌아간 뒤에도 얼굴에서 떨어지지 않는다 */
  async stare(fig, turn, sec, step) {
    const { player, flow } = this.g;
    const y0 = player.yaw;
    const p0 = player.pitch;
    await flow.tween(turn, (k) => {
      const [yaw, pitch] = this.faceAngles(fig);
      player.yaw = y0 + Math.atan2(Math.sin(yaw - y0), Math.cos(yaw - y0)) * k;
      player.pitch = p0 + (pitch - p0) * k;
    });
    await flow.tween(sec, (k) => {
      step(k);
      const [yaw, pitch] = this.faceAngles(fig);
      player.yaw += Math.atan2(Math.sin(yaw - player.yaw), Math.cos(yaw - player.yaw));
      player.pitch = pitch;
    }, ease.linear);
  }

  /** 등 뒤의 것을 보고 말았다 */
  async lookedBack(presence) {
    const { g } = this;
    const { player, audio, fx, map, field } = g;
    presence.active = false;
    field.frozen = true;
    field.mini = null;
    const { dir } = presence;
    const p = player.pos;
    let d = 1.2;
    while (d > 0.75 && map.blocked({ x: p.x, y: p.y + 1.2, z: p.z }, { x: p.x + dir.x * (d + 0.25), y: 0, z: p.z + dir.z * (d + 0.25) })) d -= 0.1;
    const f = g.fig('thing');
    f.show(p.x + dir.x * d, p.y, p.z + dir.z * d, Math.atan2(-dir.x, -dir.z));
    f.headPitch = 0.3;
    f.reach = true;
    audio.stopAll();
    audio.play('stinger', { big: true });
    g.flashScreen([0.9, 0.95, 0.9], 0.7, 0.16);
    fx.glitch = 1;
    fx.danger = 1;
    player.shake = 1.5;
    player.fov = 46;
    // 천장까지 닿던 것이 허리를 굽혀 눈높이로 내려온다
    await this.stare(f, 0.14, 1.35, (k) => {
      const c = Math.max(0, (k - 0.2) / 0.8);
      const r = d + (0.62 - d) * c;
      f.pos.set(p.x + dir.x * r, p.y - 0.4 * c, p.z + dir.z * r);
      fx.glitch = 0.25 + c * c * 0.75;
      player.shake = Math.max(player.shake, 0.55);
    });
    f.reach = false;
  }

  /** 잡혔다. 가까운 것에게로 고개가 돌아간다 */
  async grabbed(fig, big = true) {
    const { g } = this;
    const { player, audio, fx, field, map } = g;
    field.frozen = true;
    field.mini = null;
    audio.stopAll();
    audio.play('stinger', { big });
    player.shake = 1.3;
    player.fov = 44;
    fx.glitch = 1;
    // 겹쳐 서 있으면 얼굴이 보이지 않는다. 팔 길이만큼 앞에 세운다
    const p = player.pos;
    const l = Math.hypot(player.look.x, player.look.z) || 1;
    const lx = player.look.x / l;
    const lz = player.look.z / l;
    const L = Math.hypot(fig.pos.x - p.x, fig.pos.z - p.z);
    const ways = [[lx, lz], [-lx, -lz], [lz, -lx], [-lz, lx]];
    if (L > 0.3) ways.unshift([(fig.pos.x - p.x) / L, (fig.pos.z - p.z) / L]);
    const free = ([x, z]) => !map.blocked({ x: p.x, y: p.y + 1.2, z: p.z }, { x: p.x + x * 1.05, y: p.y, z: p.z + z * 1.05 });
    const [ux, uz] = ways.find(free) ?? ways[0];
    fig.path = null;
    fig.speed = 0;
    const put = (r) => fig.pos.set(p.x + ux * r, p.y, p.z + uz * r);
    put(0.95);
    fig.faceTo(p.x, p.z);
    fig.lookTarget = player.eye;
    fig.reach = true;
    await this.stare(fig, 0.16, 1.05, (k) => {
      put(0.95 - 0.28 * k);
      player.shake = Math.max(player.shake, 0.4);
    });
    fig.reach = false;
  }

  end(id, reason) {
    const { g } = this;
    if (this.over) return;
    this.over = true;
    g.run(() => g.endings.play(id, reason));
  }

  /** 타이틀로 나갈 때: 무대를 비우고 진행 상태를 놓는다 */
  quit() {
    if (!this.s) return;
    this.resetWorld();
    this.s = this.g.s = null;
  }
}
