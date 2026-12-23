import { LAST_LINES } from '../data/ScenarioData.js';

const CLOCK = (23 + 40 / 60) * 60;
const IRON = [-3.4, -2, 5.6];
const FIRE = [6.1, -2.1, 6.2];
const GATE = [0.1, 1, 2];
const D202 = [0.4, 4.2, 3];
// 창살 안에 앉아 있는 자리
const CELLS = [[-8.35, 7.35], [-7.75, 7.6]];

/**
 * 마지막 외근. 순서는 정해져 있지 않고, 무엇을 하느냐가 엔딩을 가른다.
 *   normal 시킨 일을 할지 말지 고르는 동안   quiet 건물주가 경비실에 앉아 있을 때   chase 들켰을 때
 */
class LastErrand {
  constructor(d) {
    this.d = d;
    this.g = d.g;
    this.F = d.s.f;
    this.phase = 'normal';
    this.outcome = null;
    this.reported = false;
    this.said = 0;
    this.sayT = 0;
    this.sit = 0;
    this.chainT = 0;
    this.owner = this.g.fig('ownerTrue');
    this.owner.steps = true;
    this.task = {
      mail: { t: '로비 우편함에서 401호 칸을 연다' },
      burn: { t: '흰 봉투를 소각로에 태운다', hidden: true },
      lock: { t: '지하 철문을 잠근다', hidden: true },
      call: { t: '지하 인터폰으로 알린다', hidden: true },
      yun: { t: '202호 문에 감긴 체인을 푼다', hidden: true, alt: true },
      oh: { t: '102호 문을 두 번 두드린다', hidden: true, alt: true },
      out: { t: '현관 사슬을 풀고 나간다', hidden: true, alt: true },
    };
    // 대화 데이터가 부르는 효과들
    d.judgeReport = () => this.judge();
    d.burnLedger = () => this.burn();
    d.lockIron = () => this.lock();
    d.openIron = () => this.open();
    d.tick = (dt) => this.tick(dt);
  }

  get friends() {
    return this.g.pursuit.friends.length > 0;
  }

  // ───────── 들켰다 ─────────

  /**
   * 건물 전체가 꺼지고, 건물주가 로비로 내려온다. 뛰는 것은 차병호와 401호의 것이다.
   * from: [무엇, 어디서, 몇 초 뒤] 의 목록
   */
  chase(from, line = null) {
    if (this.phase === 'chase' || this.outcome) return;
    const { d, g, F, owner } = this;
    const { audio, map, field, hud, player, pursuit } = g;
    this.phase = 'chase';
    F.chase = true;
    field.noise = null;
    field.mini = null;
    hud.tasks = null;
    for (const k of ['mumble', 'steam', 'fire']) audio.loop(k, 0, { fade: 0.05 });
    audio.stopRing('buzzer');
    map.b1PhoneMat.uniforms.uEmit.value.setScalar(0);
    audio.play('powerDown');
    audio.play('stinger', { gain: 0.75 });
    // 3층 철문의 사슬이 풀려 계단으로 끌린다. 계단통이 울려 어느 층에서나 들린다
    audio.play('scrape', { dur: 2.2, muffle: 1900, gain: 0.9, wet: 1.6, delay: 1.3 });
    map.rig.power = false;
    audio.setPower(false);
    F.power = false;
    for (const k of ['em1', 'em2', 'emS', 'emB']) map.rig.get(k).on = true;
    g.fx.glitch = 0.9;
    player.shake = 0.7;
    // 로비에서 들켰으면 경비실 문으로 나오고, 다른 층이면 로비에서 기다린다.
    // 벽 쪽으로 붙어 뛰면 지나칠 수 있고, 머뭇거리면 손이 닿는 자리다
    const here = player.zone === 'lobby';
    const near = Math.hypot(player.pos.x - 4.2, player.pos.z - 3.5) < 2;
    const [x, z] = !here ? [3.6, 3.2] : near ? [3.85, 4.9] : [4.2, 3.5];
    owner.show(x, 0, z, 0).faceTo(here ? player.pos.x : 6.8, here ? player.pos.z : 2.2);
    owner.headSpeed = 3;
    this.sayT = 0.6;
    d.goal('현관 사슬을 풀고 나간다{  (SHIFT 뛰기)|}');
    field.off('mailbox', 'furnace', 'iron', 'phoneB1', 'd202', 'door102');
    // 불이 꺼지는 바람에 사슬이 손에서 미끄러진다
    this.gate().prog = 0;
    field.on('gate', this.gate());
    if (map.props.lock202.visible) {
      field.on('d202', { hint: '체인을 푼다', run: () => hud.sub('계단에서 발소리가 올라온다. 지금 멈추면 둘 다 갇힌다.') });
    }
    pursuit.start((c) => {
      this.outcome = { id: 'C', why: 'caught', by: c.fig };
    });
    for (const [kind, at, delay] of from) pursuit.add(kind, at, { delay });
    if (line) hud.sub(line[1], 2.6, line[0]);
    d.bg(() => this.announce(line ? 4.8 : 1.6));
    d.bg(() => this.joiner());
    // 처음에 나타나지 않은 쪽도 로비에 이르면 계단을 내려온다
    d.bg(async () => {
      await d.until(() => player.zone === 'lobby');
      await d.wait(1.4);
      pursuit.add('cha', 'u3', { delay: 0.6 });
      await d.wait(1.2);
      pursuit.add('thing', 'u3', { delay: 0.8 });
    });
  }

  /** 불 꺼진 건물의 인터폰이 한꺼번에 켜지고, 같은 목소리가 층마다 울린다 */
  async announce(sec) {
    if (!this.F.ledgerRead || this.told) return;
    this.told = true;
    const { d, g } = this;
    await d.wait(sec);
    for (const line of LAST_LINES.told) {
      await d.until(() => !g.hud.subs.length || this.outcome, 6);
      if (this.outcome) return;
      g.audio.play('static', { dur: 0.3, gain: 0.5 });
      g.hud.sub(line, 1.8, 'owner');
      await d.wait(line.length * 0.05 + 2.4);
    }
  }

  /** 뛰는 소리가 나면 102호에서도 나온다 */
  async joiner() {
    const { d, g, F } = this;
    const { player, pursuit } = g;
    if (!F.ohShelter || pursuit.has('oh')) return;
    await d.until(() => player.zone === 'lobby' && player.pos.x < 5);
    if (this.outcome) return;
    g.map.setDoor('door102', 1);
    g.map.rig.get('room102').on = true;
    g.audio.play('doorOpen', { pos: [5.6, 1.2, 4] });
    pursuit.addFriend('oh', 5.6, 0, 3.75);
    g.hud.sub('관리원님! 뒤는 제가 보겠습니다!', 1.2, 'oh');
  }

  /** 건물주는 뛰지 않는다. 앉아서 귀를 기울이거나, 천천히 걸어온다 */
  tick(dt) {
    if (this.outcome) return;
    const { g, owner } = this;
    const { player, field, hud } = g;
    const lobby = player.zone === 'lobby';
    if (this.phase === 'quiet') {
      // 경비실에 앉아 있다. 고개를 들 때 빛이나 뜀박질을 들키면 끝이다
      this.sit += dt;
      const up = this.sit % 7 > 3.4;
      owner.lookTarget = up ? (lobby ? player.eye : { x: 2, y: 1.4, z: 2 }) : { x: 2, y: 0.75, z: 4.4 };
      if (!lobby) return;
      field.noise ??= { v: 0 };
      if (player.flash) field.noise.v += dt * (up ? 1.5 : 0.9);
      if (player.running) field.noise.v += dt * 1.3;
      if (field.noise.v >= 1) this.chase([['cha', 'u2', 0.7], ['thing', 'u4', 1.8]], ['owner', LAST_LINES.spotted]);
      return;
    }
    if (this.phase !== 'chase' || !lobby) {
      owner.speed = 0;
      return;
    }
    owner.lookTarget = player.eye;
    const dx = player.pos.x - owner.pos.x;
    const dz = player.pos.z - owner.pos.z;
    const L = Math.hypot(dx, dz);
    owner.speed = 0.54;
    owner.pos.x += (dx / L) * owner.speed * dt;
    owner.pos.z += (dz / L) * owner.speed * dt;
    owner.faceTo(player.pos.x, player.pos.z);
    this.sayT -= dt;
    if (this.sayT <= 0 && this.said < LAST_LINES.walk.length && !hud.subs.length) {
      hud.sub(LAST_LINES.walk[this.said++], 1.4, 'owner');
      this.sayT = 3;
    }
    if (L < 0.75) this.outcome = { id: 'C', why: 'grab', by: owner };
  }

  // ───────── 현관 ─────────

  gate() {
    const { g, F } = this;
    return (this.gateAct ??= {
      hint: '사슬을 푼다',
      keep: true,
      hold: () => (this.friends ? 2.0 : this.phase === 'chase' ? 3.0 : this.phase === 'quiet' ? 3.6 : 4.4),
      tick: (dt, k) => {
        this.chainT -= dt;
        if (this.chainT <= 0) {
          this.chainT = 0.34;
          this.links = (this.links ?? 0) + 1;
          g.audio.play(this.links % 3 ? 'chain' : 'scrape', { pos: GATE, n: 2, dur: 0.6, gain: 0.8 });
          g.player.shake = Math.max(g.player.shake, 0.16);
        }
        if (this.phase === 'quiet') {
          g.field.noise ??= { v: 0 };
          g.field.noise.v += dt * 0.9;
        } else if (this.phase === 'normal' && k > 0.35) this.chase([['cha', 'u3', 0.4], ['thing', 'f1', 1.6]], ['owner', LAST_LINES.gate]);
      },
      run: () => {
        g.field.off('gate');
        this.outcome = { id: this.friends || F.ledger ? 'B' : 'C', why: 'empty', out: true };
      },
    });
  }

  // ───────── 시킨 일 ─────────

  mailbox() {
    const { d, g, F, task } = this;
    const { audio, field, hud, map } = g;
    field.on('mailbox', {
      hint: '401호 칸을 연다',
      run: () => d.bg(async () => {
        field.off('mailbox');
        audio.play('key', { pos: [3.4, 1.4, 0.1] });
        await d.talk('mailbox5');
        F.ledger = true;
        task.mail.done = true;
        for (const k of ['burn', 'lock', 'call', 'out']) task[k].hidden = false;
        task.yun.hidden = !map.props.lock202.visible;
        task.oh.hidden = !F.ohShelter;
        field.on('gate', this.gate());
        this.phone();
        this.furnace();
        field.on('iron', { hint: '열쇠를 꽂는다', run: () => d.bg(() => d.talk('iron5')) });
        if (!task.yun.hidden) this.rescue();
        if (!task.oh.hidden) this.fetch();
        hud.sub('노란 줄은 건물주가 시킨 일이다. 붉은 줄은 아무도 시키지 않았다.', 4.5);
        await this.nag();
      }),
    });
  }

  /** 너무 오래 걸리면 저쪽에서 먼저 묻는다 */
  async nag() {
    const { d, g, F } = this;
    const busy = () => this.reported || this.phase !== 'normal';
    await d.until(() => busy() || (F.burned && F.locked), 200);
    if (busy()) return;
    await d.until(() => !g.dlg.active && !g.docs.active);
    if (busy()) return;
    g.audio.startRing('buzzer', 2.4, { pos: [6.9, -1.5, 1.85], gain: 1.3 });
    g.map.b1PhoneMat.uniforms.uEmit.value.setScalar(1);
  }

  phone() {
    const { d, g, task } = this;
    const { audio, field, map } = g;
    field.on('phoneB1', {
      hint: '건물주에게 보고한다',
      run: () => d.bg(async () => {
        field.off('phoneB1');
        audio.stopRing('buzzer');
        map.b1PhoneMat.uniforms.uEmit.value.setScalar(0);
        audio.play('pickup');
        this.verdict = null;
        const r = await d.talk('report5');
        if (this.phase !== 'normal') return;
        if (r === 'chase' || this.verdict === 'chase') {
          if (r === 'chase') this.told = true;
          return this.chase([['cha', 'iron', 0.9], ['thing', 'b1sw', 2.2]]);
        }
        if (r === 'wait') return this.phone();
        this.reported = true;
        task.call.done = true;
        if (this.verdict === 'quiet') return this.quiet();
        await d.wait(0.8);
        this.outcome = { id: 'A' };
      }),
    });
  }

  async judge() {
    const { d, g, F } = this;
    const J = LAST_LINES.judge;
    const say = (t) => g.dlg.say('owner', t);
    if (F.burned && F.locked) {
      this.verdict = 'A';
      await say(F.ledgerRead ? J.read : J.good);
      return say(J.pay);
    }
    this.verdict = d.s.suspicion < 60 ? 'quiet' : 'chase';
    for (const t of this.verdict === 'quiet' ? J.quiet : J.lie) await say(t);
  }

  quiet() {
    const { g, task, owner } = this;
    const { field, hud, map } = g;
    this.phase = 'quiet';
    for (const k of ['burn', 'lock', 'call']) task[k].hidden = true;
    field.off('furnace', 'iron');
    owner.show(2.0, 0, 5.35, Math.PI).pose('sit');
    map.rig.get('lobby').gain = 0.55;
    hud.sub('건물주가 경비실에 앉아 있다. 로비에서는 손전등을 끄고 뛰지 않는다.', 5);
  }

  furnace() {
    const { d, g, F, task } = this;
    const { audio, field, map } = g;
    const fire = map.rig.get('fire');
    field.on('furnace', {
      hint: '흰 봉투를 넣는다',
      run: () => d.bg(async () => {
        fire.on = true;
        audio.play('ignite', { pos: FIRE });
        audio.loop('fire', 0.5, { pos: FIRE });
        await d.talk('furnace5');
        if (F.burned) {
          field.off('furnace');
          task.burn.done = true;
          d.sus(-10);
          await d.wait(4);
        }
        fire.on = false;
        audio.loop('fire', 0, { fade: 1.2 });
      }),
    });
  }

  async burn() {
    const { d, g, F } = this;
    F.burned = true;
    F.ledger = false;
    d.rule(9, true);
    g.audio.play('burn', { pos: FIRE });
    const fire = g.map.rig.get('fire');
    fire.gain = 1.7;
    await d.wait(1.2);
    fire.gain = 1;
  }

  async lock() {
    const { d, g, F, task } = this;
    F.locked = true;
    d.rule(10, true);
    task.lock.done = true;
    g.field.off('iron');
    g.audio.play('key', { pos: IRON });
    await d.wait(0.6);
    g.audio.play('ironClose', { pos: IRON, gain: 0.6 });
  }

  async open() {
    const { d, g, F, task } = this;
    const { audio, map } = g;
    F.opened = true;
    d.s.rules[10] = false;
    task.lock.hidden = true;
    g.field.off('iron');
    audio.play('key', { pos: IRON });
    await d.wait(0.7);
    audio.play('ironOpen', { pos: IRON });
    map.setDoor('iron', 1);
    map.rig.get('altarL').on = map.rig.get('altarR').on = true;
    const held = [...(F.yunTaken ? ['yun'] : []), ...(F.ohTaken ? ['oh'] : [])];
    d.bg(() => (held.length ? this.prison(held) : this.service()));
  }

  // ───────── 철문 안 ─────────

  /** 창살 안에 갇힌 사람을 꺼낸다 */
  async prison(held) {
    const { d, g, F } = this;
    const { player, hud, audio, map, pursuit } = g;
    held.forEach((k, i) => {
      const f = g.fig(k);
      f.show(CELLS[i][0], -3, CELLS[i][1], 0).faceTo(-7.7, 5.5);
      f.lookTarget = player.eye;
    });
    await d.until(() => player.zone === 'altar');
    d.truth(1);
    hud.sub(held[0] === 'yun' ? '진짜 열었네요. 잠그라고 했을 텐데.' : '관리원님! 여기요. 형은… 여기 없습니다. 신발만 있어요.', 2.4, held[0]);
    await d.action('cell', { hint: '걸쇠를 벗긴다', hold: 1.6 });
    audio.play('unchain', { pos: [-7.7, -2, 6.7] });
    map.setDoor('cell', 1);
    await d.wait(0.5);
    held.forEach((k, i) => pursuit.addFriend(k, CELLS[i][0], -3, CELLS[i][1]));
    F.freed = true;
    await d.until(() => player.pos.x > -3.1 || this.phase !== 'normal');
    // 나갈 길은 하나뿐이다. 쫓는 쪽은 제단 안쪽과 두꺼비집 구석, 등 뒤에서만 나온다
    this.chase([['thing', 'alt2', 1.2], ['cha', 'b1fuse', 2.1]], ['owner', LAST_LINES.opened]);
  }

  /** 갇힌 사람이 없으면, 안에 있는 것은 기도하는 사람이다. 등을 보인 동안은 둘러볼 수 있다 */
  async service() {
    const { d, g, F } = this;
    const { player, audio, hud, map } = g;
    const cha = g.fig('cha');
    cha.steps = false;
    cha.show(-6.75, -3, 5.0, -Math.PI / 2).pose('kneel');
    const granny = F.grannyWarned ? null : g.fig('granny');
    granny?.show(-6.75, -3, 5.75, -Math.PI / 2).pose('kneel');
    audio.loop('mumble', 0.9, { line: 0, pos: [-6.6, -2, 5.2], ref: 1.4 });
    await d.until(() => player.zone === 'altar');
    d.truth(1);
    hud.sub(granny ? '두 사람이 제단 앞에 무릎을 꿇고 있다. 한 사람은 101호다.' : '누가 제단 앞에 무릎을 꿇고 있다. 이쪽을 보지 않는다.', 2.6);
    let looks = 0;
    let shown = '';
    let t = 0;
    let last = g.time;
    await d.until(() => {
      const dt = g.time - last;
      last = g.time;
      t += dt;
      // 두 군데를 살펴보고 나면 소리가 끊긴다
      const s = hud.subs[0]?.text ?? '';
      if (s !== shown) {
        shown = s;
        if (s && t > 1) looks++;
      }
      const near = Math.hypot(player.pos.x - cha.pos.x, player.pos.z - cha.pos.z);
      return this.phase !== 'normal' || t > 34 || near < 0.85 || (looks >= 2 && !g.docs.active && hud.subs[0]?.n >= shown.length) || (t > 3 && player.running);
    });
    if (this.phase !== 'normal') return;
    await d.until(() => !g.docs.active);
    await d.wait(0.1);
    audio.loop('mumble', 0, { fade: 0.02 });
    hud.subs = [];
    await d.wait(1.1);
    for (const f of [cha, granny]) {
      if (!f) continue;
      f.headSpeed = 14;
      f.lookTarget = player.eye;
    }
    await d.wait(1);
    map.setDoor('iron', 1);
    cha.pose(null);
    this.chase([['cha', [cha.pos.x, -3, cha.pos.z], 1.3], ['thing', 'b1fuse', 2.6]], ['owner', LAST_LINES.opened]);
  }

  // ───────── 아무도 시키지 않은 일 ─────────

  /** 202호. 택배로 시킨 체인이 바깥쪽에 감겨 있다 */
  rescue() {
    const { d, g, F, task } = this;
    const { audio, field, hud, map, player, pursuit } = g;
    let t = 0;
    field.on('d202', {
      osd: '문걸이 체인',
      hint: '작은 열쇠로 체인을 푼다',
      hold: 2.4,
      tick: (dt) => {
        t -= dt;
        if (t > 0) return;
        t = 0.4;
        audio.play('chain', { pos: D202, n: 2 });
      },
      run: () => d.bg(async () => {
        field.off('d202');
        F.freed = true;
        task.yun.done = true;
        audio.play('unchain', { pos: D202 });
        map.props.lock202.visible = false;
        map.rig.get('room202').on = true;
        const f = g.fig('yun');
        f.show(0, 3, 3.9, Math.PI);
        await d.wait(0.5);
        map.setDoor('d202', 0.95);
        audio.play('creak', { pos: [0, 4.2, 3.1], dur: 0.8, f: 170 });
        await d.wait(0.7);
        // 문 앞에 선 나를 비켜서 나온다
        const side = player.pos.x > 0 ? -0.62 : 0.62;
        await d.walk(f, [[side * 0.2, 3, 3.0], [side, 3, 2.4]], 1.5);
        pursuit.addFriend('yun', side, 3, 2.4);
        hud.sub(F.yunPlan ? '신발 신고 있었어요. 가요.' : '…오셨네요. 신발은 신고 있었어요. 가요.', 1.8, 'yun');
        if (this.phase !== 'normal') return;
        await d.wait(2.2);
        audio.play('creak', { pos: [-3.6, 4.2, 1.4], dur: 1.4, f: 90, gain: 2 });
        audio.play('static', { pos: [-3.6, 4.3, 1.6], dur: 0.8, gain: 1.4 });
        await d.wait(0.9);
        this.chase([['thing', 'f4', 0.8]], ['yun', '401호에서 나와요! 뛰어요!']);
        // 지나친 다음에야 201호가 열린다
        await d.until(() => player.zone !== 'f2' || player.pos.x > 4.7);
        if (this.outcome) return;
        map.setDoor('d201', 0.95);
        map.rig.get('room201').on = true;
        audio.play('ironOpen', { pos: [3.05, 4.2, 1.4], gain: 0.5 });
        pursuit.add('cha', [3.05, 3, 1.8], { delay: 0.8 });
      }),
    });
  }

  /** 102호. 두 번 두드리면 관리원인 줄 안다고 했다 */
  fetch() {
    const { d, g, task } = this;
    const { audio, field, hud, map, pursuit } = g;
    field.on('door102', {
      hint: '두 번 두드린다',
      run: () => d.bg(async () => {
        field.off('door102');
        audio.play('knock', { pos: [5.6, 1.2, 4], n: 2, gap: 0.5 });
        await d.wait(1.5);
        if (pursuit.has('oh')) return;
        task.oh.done = true;
        map.setDoor('door102', 1);
        map.rig.get('room102').on = true;
        audio.play('doorOpen', { pos: [5.6, 1.2, 4] });
        await d.wait(0.5);
        pursuit.addFriend('oh', 5.6, 0, 3.75);
        hud.sub('형 지팡이가 이 방에 있었습니다. …가시죠. 앞장서 주십시오.', 2, 'oh');
      }),
    });
  }

  // ───────── 끝 ─────────

  async close() {
    const { d, g, F } = this;
    const { audio, field, map, hud, pursuit } = g;
    const o = this.outcome;
    d.tick = null;
    if (o.out) {
      field.frozen = true;
      pursuit.on = false;
      for (const f of pursuit.friends) F[f.kind === 'yun' ? 'savedYun' : 'savedOh'] = true;
      audio.play('unchain', { pos: GATE });
      map.props.gateChain.visible = false;
      await d.wait(0.35);
      d.gate(1);
      hud.objective = null;
      await d.wait(0.5);
      await d.cover(0.5);
      pursuit.stop();
    } else if (o.id === 'A') {
      field.frozen = true;
      await d.cover(1.2);
    } else {
      pursuit.on = false;
      await d.grabbed(o.by);
    }
    field.leave();
    g.desk.reset();
    d.end(o.id, o.why);
    // 엔딩이 이 흐름을 끊고 이어받는다
    await d.until(() => false);
  }
}

export async function finale(d) {
  const { g, s } = d;
  for (const k of ['ledger', 'burned', 'locked', 'freed', 'opened', 'waited', 'ledgerRead', 'chase', 'savedYun', 'savedOh']) s.f[k] = false;
  await d.clockTo(CLOCK, 5);
  await d.call('time5', 'phone');
  const e = new LastErrand(d);
  g.hud.tasks = Object.values(e.task);
  await d.goOut();
  g.audio.loop('mumble', 0.7, { line: 2, pos: [3.05, 4.3, 1.0], muffle: 850, ref: 1.1, roll: 1.5 });
  e.mailbox();
  await d.until(() => e.outcome);
  await e.close();
}
