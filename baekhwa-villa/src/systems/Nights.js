import { INTRO, CHANT } from '../data/ScenarioData.js';
import { shared } from '../engine/PS1Material.js';
import { Presence, GazeTrap } from './MaintenanceMinigame.js';
import { Patrol } from './Pursuit.js';
import { finale } from './FinalNight.js';

/** 밤 시각을 분으로. 자정을 넘기면 이어서 센다 */
export const at = (h, m) => (h < 12 ? h + 24 : h) * 60 + m;
const D201 = [3.05, 4.3, 1.0];
const IRON3 = [6.95, 4.3, 0.7];

// ═════════ 여러 밤에 걸쳐 쓰는 것들 ═════════

/** 이어서 시작할 때, 지난 일이 남긴 물건을 제자리에 놓는다 */
export function dress(d) {
  const { g, s } = d;
  const { map } = g;
  const F = s.f;
  if (s.day === 1) map.props.parcel.visible = !!F.parcel1 && s.seg >= 3 && s.seg <= 4;
  if (s.day === 2 && F.salt && s.seg === 3) d.showSalt();
  if (s.day === 4) map.props.parcel.visible = !!F.robe && s.seg >= 2;
  if (s.day === 5) {
    map.brick401(true);
    map.props.lock202.visible = !F.yunTaken;
  }
}

/** 밖에 나와 있는 장면에서 이어서 시작하면, 있던 자리에 세운다 */
async function afoot(d, pos, yaw) {
  const { g } = d;
  if (g.mode === 'field') return;
  g.hud.cover = 1;
  g.field.enter({ pos, yaw, quiet: true });
  await d.wait(0.3);
  await d.reveal(0.8);
}

/** 비어 있는 3층에서 누가 뛴다. 복도 끝에서 끝까지 */
export function runAbove(d, o = {}) {
  const { g } = d;
  const { audio, map, player } = g;
  const [a, b] = o.back ? [-6.4, 5.8] : [5.8, -6.4];
  const sec = audio.runAbove([a, 5.9, 2.2], [b, 5.9, 2.2], { n: 15, gap: 0.165, gain: 1.25, ...o });
  map.rig.blink('f2a', 2, 0.32);
  map.rig.blink('f2b', 3, 0.26);
  player.shake = Math.max(player.shake, o.shake ?? 0.34);
  return sec;
}

/** 지하 경보가 울리고, 내려가 밸브를 잠글 때까지 */
async function pressure(d, late, o = {}) {
  const { g } = d;
  const { audio, hud, map, player } = g;
  hud.alarm = '지하 보일러실 수압 경고';
  map.lamp('alarm', true);
  audio.startRing('alarm', 1.15, { gain: 0.6 });
  g.fx.glitch = 0.3;
  d.goal('손전등을 챙겨 지하로 내려간다');
  await d.goOut({ late });
  audio.startRing('alarm', 1.7, { pos: [4.4, -1.4, 5.4], muffle: 1300, gain: 1.1 });
  hud.alarm = null;
  d.goal('계단을 내려가 보일러실 밸브를 잠근다');
  d.bg(async () => {
    await d.until(() => player.zone === 'b1');
    map.props.parcel.visible = false;
    o.below?.();
  });
  await d.valve(o.valve);
  audio.stopRing('alarm');
  map.lamp('alarm', false);
  d.rule(3, true);
}

/** 하루치 근무일지를 적어 결재를 받는다 */
async function settle(d) {
  const { g, s } = d;
  const { hud, desk } = g;
  await d.wait(0.6);
  await d.until(() => !hud.slips.length, 6);
  await g.visit.lateNight(d);
  s.clock = at(6, 0);
  await d.cover(0.8);
  g.figs.hideAll();
  hud.reset();
  hud.cover = 1;
  const signed = desk.settle();
  await d.reveal(0.4);
  await signed;
  await d.cover(0.5);
}

/** 팩스가 들어오고, 집어 들면 새 수칙이 수칙집에 끼워진다 */
async function fax(d) {
  const { g, s } = d;
  const { audio, desk, docs, hud, map } = g;
  await d.dayCard();
  s.clock = at(22, 0);
  desk.enter();
  await d.reveal(1.2);
  await d.wait(0.8);
  audio.play('fax', { pos: [1.13, 0.9, 4.46], ref: 3 });
  const p = map.props.faxPaper;
  p.visible = true;
  await g.flow.tween(5.2, (k) => {
    p.scale.y = 0.05 + k * 0.95;
  });
  let read = false;
  desk.fax = {
    read: () => {
      desk.fax = null;
      p.visible = false;
      s.rulesUpTo = s.day;
      docs.open('rules', { page: s.day - 1 }).then(() => {
        read = true;
      }, () => {});
    },
  };
  hud.hint = '팩스를 집어 읽는다';
  await d.until(() => read);
  hud.hint = null;
}

/** 202호 문이 손가락 두 개만큼 열려 있고, 그 안에 누가 서 있다 */
function ajar(d) {
  const { g } = d;
  const { map } = g;
  map.setDoor('d202', 0.13);
  map.rig.get('room202').on = true;
  const f = g.fig('yun');
  f.show(0.196, 3, 3.4, 0).faceTo(0.76, 2.5);
  f.lookTarget = g.player.eye;
  return f;
}

function shut202(d) {
  const { g } = d;
  g.map.setDoor('d202', 0);
  g.map.rig.get('room202').on = false;
  g.fig('yun').hide();
}

/** 문틈으로 몸을 기울여 안쪽을 본다. 돌려주는 함수를 부르면 물러선다 */
async function lean(d, sec = 0.7) {
  const { player: p, field, flow, hud } = d.g;
  const fov = p.fov;
  const from = [p.pos.x, p.pos.z, p.yaw, p.pitch];
  const x = 0.76;
  const z = 2.5;
  const turn = Math.atan2(-(0.4 - x), -(3.16 - z)) - from[2];
  const to = [x, z, from[2] + Math.atan2(Math.sin(turn), Math.cos(turn)), -0.2];
  p.fov = 34;
  field.frozen = true;
  hud.subs = [];
  await flow.tween(sec, (k) => {
    const v = from.map((a, i) => a + (to[i] - a) * k);
    p.pos.x = v[0];
    p.pos.z = v[1];
    p.yaw = v[2];
    p.pitch = v[3];
  });
  field.frozen = false;
  return () => {
    p.fov = fov;
  };
}

/** 배회하는 사람이 지나갈 때까지 숨을 죽인다. 들키면 거기서 끝이다 */
async function hush(d, o) {
  const { g } = d;
  let r = null;
  g.field.watch = new Patrol(g, {
    ...o,
    onCaught: (p) => {
      r = p;
    },
    onDone: () => {
      r = 'ok';
    },
  });
  await d.until(() => r);
  g.field.watch = null;
  if (r === 'ok') return;
  await d.grabbed(r.fig);
  g.field.leave();
  g.desk.reset();
  d.end('C', 'caught');
  await d.until(() => false);
}

/** 3층 철문에 귀를 대면 7조를 어기게 된다 */
function temptIron3(d) {
  const { g } = d;
  g.field.on('iron3', {
    hint: '철문에 귀를 댄다',
    run: () => d.bg(async () => {
      g.field.off('iron3');
      d.rule(7, false, '3층 계단 철문에 접근함', 8);
      d.truth(1);
      g.audio.play('chant', { line: 0, n: 9, rate: 1.15, pos: IRON3, muffle: 900, voices: 2, gain: 1.5 });
      await d.wait(1.6);
      runAbove(d, { back: true, gap: 0.12, n: 18, shake: 0.6 });
      await d.wait(1.4);
      g.hud.sub('문 바로 너머를 누가 전속력으로 지나갔다. 발이 바닥에 닿는 소리만 난다. 숨소리가 없다.', 4);
    }),
  });
}

// ═════════ 첫째 날 ═════════

async function welcome(d) {
  const { g, s } = d;
  const { desk, docs, hud } = g;
  g.audio.zone('paper');
  await d.black(INTRO, { skip: true });
  await d.dayCard();
  desk.enter();
  await d.reveal(1.6);
  await d.wait(1.2);
  hud.hint = '울리는 전화기를 누르면 받는다';
  d.bg(async () => {
    await d.until(() => g.dlg.active);
    hud.hint = '{마우스를 누르거나 Space 로|화면을 눌러} 대사를 넘긴다';
    await d.until(() => g.dlg.choices || !g.dlg.active);
    hud.hint = null;
  });
  await d.call('welcome', 'phone').finally(() => {
    hud.hint = null;
  });
  await d.wait(0.5);
  d.goal('책상 위 관리수칙집을 펼쳐 본다{ (Q)|}');
  desk.guide = 'rulebook';
  await d.until(() => s.f.rulesRead && !docs.active);
  d.goal('전임자가 쓰던 민원 일지를 펼쳐 본다{ (L)|}');
  desk.guide = 'log';
  await d.until(() => s.f.logRead && !docs.active);
  desk.guide = null;
  d.goal(null);
  await d.wait(0.8);
  await greet(d);
}

/** 건물주가 계단을 내려와 창 너머로 인사하고 올라간다 */
async function greet(d) {
  const { g } = d;
  const { map, hud } = g;
  const f = g.fig('owner');
  const sill = map.rig.get('sill');
  sill.on = true;
  f.steps = true;
  f.stepGain = 0.4;
  f.show(6.9, 0, 0.9, 0);
  await d.walk(f, [[5.2, 0, 1.9], [2.7, 0, 2.5], [1.95, 0, 3.42]], 1.25);
  f.faceTo(2.02, 5.6);
  f.lookTarget = { x: 2.02, y: 1.34, z: 5.6 };
  await d.wait(0.5);
  hud.sub('어머, 여기 계시네. 잘 부탁해요, 관리원 양반.', 1.8, 'owner');
  await d.wait(4);
  hud.sub('추우면 난로 켜세요. 저는 올라가 볼게요.', 1.5, 'owner');
  await d.wait(3.2);
  f.lookTarget = null;
  await d.walk(f, [[3.4, 0, 2.5], [6.2, 0, 1.3], [7.4, 0.2, 0.75]], 1.25);
  f.hide();
  sill.on = false;
}

async function trash(d) {
  const { g } = d;
  const { map, audio, hud, player } = g;
  await d.clockTo(at(22, 14), 5);
  if ((await d.call('trash101', 'intercom', '101')) !== 'go') return;
  const f = g.fig('granny');
  f.show(5.05, 0, 0.62, 0).faceTo(0.7, 3.6);
  d.goal('현관 앞 분리수거함을 확인한다');
  await d.goOut();
  f.lookTarget = player.eye;
  d.bg(async () => {
    await d.until(() => player.zone === 'lobby');
    await d.wait(1);
    hud.sub('저기여, 저기. 저 흰 봉다리. 아주 지독혀.', 2, 'granny');
  });
  await d.action('bins', { hint: '흰 봉투를 풀어 본다' });
  audio.play('paper', { pos: [0.7, 0.7, 3.5], gain: 1.3 });
  hud.sub('음식물이 아니다. 젖은 쑥 찌꺼기와 굵은소금이 들어 있다.', 3.4);
  d.truth(1);
  await d.wait(0.6);
  await d.action('bins', { hint: '봉투를 치운다', hold: 1.2 });
  map.bags(0);
  audio.play('drag', { pos: [0.7, 0.4, 3.5], dur: 0.6, gain: 0.7 });
  d.log('101호', '박순덕', '현관 앞 분리수거함에 음식물 쓰레기가 무단 투기되어 악취가 난다고 불편 호소.', '현장 확인. 봉투 수거 완료. (내용물: 젖은 쑥, 굵은소금)');
  await d.wait(1);
  hud.sub('아이고, 시원하네. 들어가 봐, 총각.', 2, 'granny');
  await d.comeBack();
  f.hide();
}

async function parcel(d) {
  const { g, s } = d;
  await d.clockTo(at(22, 27), 4);
  const f = d.visitor('courier');
  g.desk.guide = 'register';
  d.goal('송장과 입주자 명부를 대조한다{ (R)|}');
  await d.call('parcel1', 'intercom', '현관');
  g.desk.guide = null;
  d.goal(null);
  await (s.f.parcel1 ? d.deliver(f) : d.leave(f));
  await d.clockTo(at(22, 41), 4);
  await d.call('yun1', 'intercom', '202');
  if (!s.f.parcel1) return;
  await d.clockTo(at(22, 46), 3);
  await d.call('owner1', 'phone');
}

async function brother(d) {
  const { g, s } = d;
  const { audio, map } = g;
  await d.clockTo(at(22, 55), 4);
  const f = d.visitor('oh');
  const sill = map.rig.get('sill');
  // 들여보내면 3층까지 올라갔다가 되돌아온다
  d.scene = async () => {
    g.dlg.full = '';
    f.lookTarget = null;
    d.gate(0.9);
    await d.wait(0.4);
    await d.walk(f, [[-0.5, 0, 2.0], [1.4, 0, 2.05]], 1.7);
    d.gate(0);
    await d.walk(f, [[4.6, 0, 1.8], [6.9, 0, 0.75]], 1.7);
    f.hide();
    for (let i = 0; i < 9; i++) {
      audio.step('concrete', { pos: [7.4 + i * 0.3, 0.6 + i * 0.25, 0.8], muffle: 900, gain: 1 - i * 0.06 });
      await d.wait(0.36);
    }
    audio.play('locked', { pos: IRON3, muffle: 700, gain: 2 });
    audio.play('knock', { pos: IRON3, n: 4, gap: 0.24, iron: true, muffle: 700, gain: 1.6, delay: 0.7 });
    await d.wait(2.6);
    sill.on = true;
    f.show(6.4, 0, 1.2, 0);
    d.bg(() => d.clockTo(at(23, 5), 3));
    await d.walk(f, [[4.4, 0, 2.2], [1.9, 0, 3.4]], 1.8);
    f.faceTo(2.02, 5.6);
    f.lookTarget = { x: 2.02, y: 1.34, z: 5.6 };
    g.dlg.setLine('face');
  };
  await d.call('oh1', 'intercom', '현관').finally(() => {
    delete d.scene;
  });
  f.lookTarget = null;
  if (s.f.ohIn) {
    d.gate(0.9);
    await d.walk(f, [[1.0, 0, 2.1], [-0.5, 0, 2.0]], 1.6);
    d.gate(0);
    sill.on = false;
  } else {
    // 돌아서기 전에 위층 창문을 한참 올려다본다
    f.lookTarget = { x: 0, y: 5.4, z: 1.5 };
    await d.wait(2.4);
  }
  await d.leave(f);
}

async function firstValve(d) {
  const { g, s } = d;
  const { audio, hud, player, docs, map } = g;
  await d.clockTo(at(23, 14), 4);
  await pressure(d, 'late1', {
    valve: { zone: [0.38, 0.54], need: 2.2, wobble: 0.018 },
    below: () => hud.sub('경보가 울린다. 빨간 배관을 따라가면 밸브가 있다.'),
  });
  s.clock = at(23, 31);
  d.log('지하 1층', '보일러실', '밤 11시 14분 수압 경고 발생.', '감압 밸브 조정 완료.');
  await d.wait(1.4);
  audio.play('knock', { pos: [-3.5, -2, 5.75], n: 3, gap: 0.42, iron: true, gain: 1.5 });
  hud.sub('서쪽 철문 안에서 무언가 세 번 두드렸다. 배관이 식는 소리일 것이다.', 3.4);
  d.goal('경비실로 돌아간다');

  await d.until(() => player.zone === 'lobby');
  await d.wait(0.5);
  audio.play('creak', { pos: [3.4, 1.4, 0.1], dur: 0.6, f: 300, gain: 1 });
  hud.sub('우편함 하나가 저 혼자 열려 있다. 102호 칸이다.');
  d.goal('로비 우편함을 들여다본다');
  await d.action('mailbox', { hint: '102호 칸을 들여다본다' });
  await docs.open('mail');
  hud.sub('전단지 사이에 찢어진 종이가 한 장 끼워져 있다.', 1.2);
  audio.play('paper', { delay: 0.7 });
  await d.wait(2.6);
  await docs.open('page25');
  s.f.page25 = true;
  d.truth(1);
  hud.toast = { text: '민원 일지에 뒷장을 끼웠다', t: 0 };
  await d.wait(0.8);
  await d.comeBack();
  map.props.parcel.visible = false;
  if (!s.f.parcel1) return;
  await d.wait(0.6);
  hud.sub(s.f.chainKept ? '창문 앞에 쪽지만 남아 있다. ‘202호 택배, 제가 전했어요. — 건물주’' : '창문 앞에 두었던 택배가 없다. 사모님이 가져간 모양이다.', 3.2);
  await d.wait(6.4);
}

// ═════════ 둘째 날 ═════════

async function secondNight(d) {
  await fax(d);
  await d.wait(1);
  await d.call('owner2', 'phone');
}

async function quietCalls(d) {
  await d.clockTo(at(22, 18), 4);
  await d.call('call301', 'intercom', '301');
  await d.clockTo(at(22, 31), 5);
  await d.call('tv101', 'intercom', '101');
}

async function salt(d) {
  await d.clockTo(at(22, 42), 4);
  const f = d.visitor('courier');
  await d.call('parcel2', 'intercom', '현관');
  await (d.s.f.salt ? d.deliver(f, 'salt') : d.leave(f));
}

/** 전화 너머에서는 울리는데, 화면에는 아무도 없다 */
async function emptyScreen(d) {
  await d.clockTo(at(22, 57), 4);
  await d.call('yun2', 'intercom', '202');
  await d.clockTo(at(23, 4), 3);
  await d.call('lie2', 'phone');
}

/** 등이 세 번 깜빡이고, 2층에서 누가 철문을 두드린다 */
async function riot(d) {
  const { g, s } = d;
  const { audio, hud, map, field, player, pursuit, docs } = g;
  await d.clockTo(at(23, 16), 4);
  g.desk.closeCCTV();
  map.lamp('alarm', true);
  hud.alarm = '2층 복도등 점멸';
  for (const k of ['f2a', 'f2b']) map.rig.blink(k, 3, 0.75);
  for (let i = 0; i < 3; i++) {
    audio.play('flicker', { pos: [4.5, 5, 2.2], muffle: 900, gain: 1.5 });
    g.fx.glitch = 0.18;
    await d.wait(0.75);
  }
  audio.startRing('knock', 2.4, { pos: IRON3, n: 4, gap: 0.26, iron: true, muffle: 620, gain: 1.7 });
  hud.sub('복도등이 세 번 깜빡였다. 위에서 누가 철문을 두드린다.', 3);
  d.goal('2층에 올라가 무슨 일인지 확인한다');
  const oh = g.fig('oh');
  oh.show(6.42, 3, 0.72, Math.PI / 2);
  oh.reach = true;
  map.props.threads.visible = true;
  if (s.f.salt) {
    map.props.saltBags.visible = false;
    map.saltBlock.on = false;
    map.props.drag.visible = true;
  }
  await d.goOut({ late: 'late2' });
  hud.alarm = null;
  map.lamp('alarm', false);
  if (s.f.salt) d.bg(async () => {
    await d.until(() => player.zone === 'lobby' && player.pos.z < 3.6);
    hud.sub('소금 포대가 없다. 계단 쪽으로 끌고 올라간 자국이 있다.', 2.6);
  });
  await d.until(() => player.zone === 'f2');
  audio.stopRing('knock');
  audio.play('knock', { pos: IRON3, n: 4, gap: 0.26, iron: true, gain: 1.4 });
  hud.sub('형! 나야, 태민이! 안에 있어?', 1.4, 'oh');
  audio.play('scrape', { pos: IRON3, dur: 1.5, gain: 1.2, delay: 1.2 });
  await d.until(() => Math.hypot(player.pos.x - 6.4, player.pos.z - 0.72) < 2.1);
  oh.reach = false;
  oh.lookTarget = player.eye;
  oh.faceTo(player.pos.x, player.pos.z);
  await d.action('iron3', { osd: '오태민', hint: '말을 건다' });
  oh.faceTo(player.pos.x, player.pos.z);
  const r = await d.talk('riot2');
  if (r === 'hide') pursuit.addFriend('oh', oh.pos.x, 3, oh.pos.z);
  else await handOver(d, oh);

  // 남은 일 둘은 순서가 없다
  const task = {
    meter: { t: '벽면 계량기에서 301호를 찾아본다' },
    salt: { t: '수칙 4조대로 202호 앞 소금 자루를 확인한다' },
  };
  hud.tasks = Object.values(task);
  hud.sub('철문 너머에 사람이 산다면 계량기가 돌고 있을 것이다.', 3);
  let gap = false;
  ajar(d);
  field.gaze = new GazeTrap(g, map.gap202, {
    angle: 10,
    time: 0.75,
    range: 2.6,
    onSeen: () => d.bg(async () => {
      gap = true;
      g.fx.glitch = 0.5;
      const back = await lean(d, 0.45);
      await d.talk('gap2');
      back();
      shut202(d);
      audio.play('doorClose', { pos: [0, 4.2, 3.1], gain: 0.7 });
    }),
  });
  d.bg(async () => {
    await d.until(() => player.zone === 'f2' && player.pos.x < 2);
    if (!hud.subs.length) hud.sub('202호 문이 손가락 두 개만큼 열려 있다.');
  });
  const meter = async () => {
    await d.action('meters', { hint: '계량기 숫자를 읽는다' });
    await docs.open('meters');
    d.truth(1);
    task.meter.done = true;
    hud.sub('301호는 전기도 수도도 0에 멈춰 있다. 아까 인터폰을 건 사람은 누구였을까.', 2.2);
    await d.wait(3.4);
    runAbove(d);
    await d.wait(2.6);
    hud.sub('비어 있는 3층에서 누가 뛰었다. 복도 끝에서 끝까지, 또렷하게.', 3);
    await d.wait(1.8);
  };
  const sack = async () => {
    await d.until(() => !g.dlg.active);
    await d.action('salt', { hint: '소금 자루를 살핀다', hold: 1.6 });
    task.salt.done = true;
    audio.play('drag', { dur: 0.5, gain: 0.5 });
    hud.sub('소금이 흠뻑 젖어 있다. 흰 광목 실오라기가 문고리에서 자루까지 이어져 있다.', 3.2);
    d.truth(1);
    if (!gap) d.rule(4, true);
    d.log('202호', '윤서진', '2층 복도등 점멸. 수칙 4조에 따라 현장 확인.', '문 앞 소금 자루 젖어 있음. 흰 광목 실오라기 확인. CCTV에는 기록 없음.');
    await d.wait(1);
  };
  await Promise.all([meter(), sack()]);
  await d.until(() => !g.dlg.active);
  field.gaze = null;
  hud.tasks = null;
  shut202(d);
  d.bg(async () => {
    await d.until(() => player.zone !== 'f2');
    runAbove(d, { muffle: 700, gain: 0.9, shake: 0 });
  });
  await d.comeBack(s.f.ohShelter ? '오태민을 경비실로 데려간다' : '경비실로 돌아간다');
  pursuit.reset();
  g.fig('oh').hide();
  map.props.drag.visible = false;
  if (!s.f.ohShelter) return;
  await d.wait(0.6);
  hud.sub('고맙습니다. 여기 간이침대에 잠깐만 앉아 있겠습니다.', 2, 'oh');
  await d.wait(4.6);
}

/** 신고한 대가. 201호가 열리고, 흰 옷 입은 사람이 그를 데려간다 */
async function handOver(d, oh) {
  const { g } = d;
  const { audio, map, hud, player } = g;
  await d.wait(1);
  const c = g.fig('cha');
  map.setDoor('d201', 1);
  map.rig.get('room201').on = true;
  audio.play('creak', { pos: [3.05, 4.2, 1.4], dur: 1.3, f: 120, gain: 1.4 });
  audio.play('chant', { line: 0, n: 8, pos: D201, muffle: 1100, gain: 1.2, delay: 0.4 });
  c.steps = true;
  c.show(3.05, 3, 0.4, 0);
  await d.walk(c, [[3.05, 3, 1.95], [4.9, 3, 1.75]], 1.15);
  c.faceTo(oh.pos.x, oh.pos.z);
  c.lookTarget = player.eye;
  oh.lookTarget = c.pos.clone().setY(4.6);
  oh.faceTo(c.pos.x, c.pos.z);
  await d.talk('take2');
  oh.lookTarget = c.lookTarget = null;
  oh.steps = true;
  d.bg(async () => {
    await d.walk(c, [[3.5, 3, 1.95], [3.05, 3, 1.6], [3.05, 3, 0.2]], 1.05);
    c.hide();
  });
  await d.wait(0.9);
  await d.walk(oh, [[4.6, 3, 1.9], [3.05, 3, 1.9], [3.05, 3, 0.4]], 1.05);
  await d.wait(0.5);
  oh.hide();
  map.setDoor('d201', 0);
  audio.play('doorClose', { pos: [3.05, 4.2, 1.4], gain: 1 });
  audio.play('key', { pos: [3.05, 4.2, 1.4], delay: 0.8 });
  map.rig.get('room201').on = false;
  await d.wait(1.4);
  hud.sub('201호 문이 잠겼다. 안에서 여러 사람이 한꺼번에 숨을 들이쉬는 소리가 났다.', 3);
  await d.wait(3.6);
}

/** 11시 뒤에는 내려오지 않는다던 사람이 경비실 문을 두드린다 */
async function fakeKnock(d) {
  const { g, s } = d;
  const { audio, hud, map } = g;
  await d.clockTo(at(23, 52), 5);
  g.desk.closeCCTV();
  const door = [4.2, 1.2, 4.05];
  audio.play('knock', { pos: door, n: 3, gap: 0.42 });
  await d.wait(2.4);
  audio.play('knock', { pos: door, n: 3, gap: 0.3, gain: 1.1 });
  hud.sub('경비실 문을 누가 두드린다.', 1.2);
  await d.wait(2);
  const r = await d.talk('knock2');
  if (r !== 'open') {
    if (!s.f.ohShelter) return d.wait(1.2);
    await d.wait(0.8);
    hud.sub('…방금 그 목소리, 아까 철문 안에서도 들었습니다.', 2.4, 'oh');
    await d.wait(5.4);
    hud.sub('내일부터는 102호에 숨어 있겠습니다. 빈방인데 문이 열려 있더군요.', 2.6, 'oh');
    return d.wait(6);
  }
  hud.subs = [];
  audio.play('doorOpen', { pos: door });
  await d.cover(0.5);
  audio.play('chant', { line: 2, n: 5, pos: door, gain: 1.4 });
  g.fx.glitch = 0.8;
  await d.wait(1.4);
  const lost = !!s.f.ohShelter;
  if (lost) {
    s.f.ohShelter = false;
    s.f.ohTaken = true;
    audio.play('drag', { pos: [1, 0.3, 6], dur: 1.6, gain: 1.2 });
    await d.wait(1.8);
  }
  await d.black(lost ? ['문밖에는 아무도 없었다.', '돌아보니 간이침대도 비어 있었다.'] : ['문밖에는 아무도 없었다.', '문턱에 굵은소금이 한 줌 놓여 있었다.']);
  audio.play('doorClose', { pos: door });
  map.setDoor('office', 0, true);
  await d.reveal(0.8);
  d.rule(5, false, '밤 11시 이후 경비실 문을 열어 줌', 15);
  await d.wait(3);
}

// ═════════ 셋째 날 ═════════

async function coldNight(d) {
  await fax(d);
  d.g.hud.sub('늘 붙어 있던 인사말이 없다.', 2);
  await d.clockTo(at(22, 14), 5);
  await d.call('light3', 'intercom', '101');
}

async function room401(d) {
  const { g } = d;
  const { hud, desk, docs, fx } = g;
  await d.clockTo(at(22, 36), 5);
  await d.call('call401', 'intercom', '401');
  await d.wait(1.8);
  // 적은 적 없는 줄이 하나 늘어 있다
  fx.glitch = 0.5;
  d.log('401호', '', '이상 없음.', '아무 이상 없음.', { odd: true });
  await d.wait(1);
  hud.sub('볼펜이 저 혼자 굴렀다. 일지에 적은 적 없는 줄이 하나 늘었다.', 3);
  desk.guide = 'log';
  await d.until(() => docs.active?.id === 'log', 9);
  desk.guide = null;
  await d.until(() => !docs.active);
}

async function coldOwner(d) {
  await d.clockTo(at(22, 52), 4);
  await d.call('owner3', 'phone');
}

/** 2층 분전함을 만지다가, 복도 끝 창밖을 보게 된다 */
async function alley(d) {
  const { g } = d;
  const { audio, hud, map } = g;
  const { rig } = map;
  await d.clockTo(at(23, 9), 4);
  g.desk.closeCCTV();
  hud.alarm = '2층 복도등 점멸';
  map.lamp('alarm', true);
  for (const k of ['f2a', 'f2b']) rig.blink(k, 4, 0.5);
  audio.play('flicker', { pos: [4.5, 5, 2.2], muffle: 900, gain: 1.5 });
  g.fx.glitch = 0.2;
  d.goal('2층 복도의 분전함을 내렸다 올린다');
  await d.goOut({ late: 'late3' });
  hud.alarm = null;
  map.lamp('alarm', false);
  await d.action('panel2', { hint: '분전함을 내렸다 올린다', hold: 1.1 });
  const P = { pos: [1.7, 4.6, 3.07] };
  const hall = ['f2a', 'f2b'].map((k) => rig.get(k));
  audio.play('breaker', P);
  for (const l of hall) l.dead = true;
  await d.wait(1.3);
  audio.play('breaker', P);
  audio.play('flicker', { pos: [4.5, 5, 2.2], delay: 0.1 });
  for (const l of hall) l.dead = false;
  d.log('101호', '박순덕', '2층 복도 형광등 점멸로 통행 불편 호소.', '분전함 재기동 완료. 점등 정상.');
  await d.wait(1);
  audio.loop('mumble', 0.7, { line: 1, pos: [-8.4, 4.3, 2.3], muffle: 1500, ref: 1.6 });
  await d.wait(1.6);
  hud.sub('복도 끝 창문 밖에서 소리가 난다. 고장 난 라디오 같은 소리다.', 3);
  d.goal('복도 끝 창문을 내다본다');
  await d.action('window2', { hint: '창밖을 내다본다' });
  await prayer(d);
}

/** 뒷골목. 꽃무늬 조끼 위에 흰 광목을 두르고, 위층을 올려다보는 사람 */
async function prayer(d) {
  const { g } = d;
  const { audio, hud, map, fx, field, player, cutCam, flow } = g;
  field.frozen = true;
  player.flash = false;
  d.goal(null);
  await d.stand(-6.95, 2.25, { x: -8.6, y: 4.2, z: 2.25 });
  const f = g.fig('ownerTrue');
  const { x, z } = map.alleySpot;
  f.show(x, 0, z, 1.5).pose('pray');
  f.headSpeed = 1.6;
  await d.cover(0.25);
  const lens = (fov, fog) => {
    cutCam.fov = fov;
    cutCam.updateProjectionMatrix();
    shared.uFogDensity.value = fog;
  };
  cutCam.position.set(-7.2, 4.75, 2.05);
  cutCam.lookAt(x, 0.95, z);
  lens(44, 0.09);
  field.view = cutCam;
  hud.quiet = true;
  audio.loop('mumble', 0, { fade: 0.05 });
  audio.loop('chantOut', 0);
  await d.reveal(0.5);
  await d.wait(1.1);
  audio.play('chant', { line: 1, n: 21, from: 0, rate: 0.86, voices: 2, pos: [x, 1.5, z], ref: 5, gain: 1.7 });
  hud.sub(CHANT[1], 4.6, 'chant');
  await d.wait(4.6);
  await flow.tween(3.4, (k) => lens(44 - 27 * k, 0.09 - 0.02 * k));
  await d.wait(0.9);
  // 소리가 끊기고, 고개가 천천히 내려와 이쪽을 본다
  hud.subs = [];
  audio.stopAll();
  f.lookTarget = cutCam.position;
  await d.wait(2.6);
  d.truth(1);
  g.s.f.sawOwner = true;
  audio.play('stinger', { gain: 0.8 });
  fx.glitch = 0.8;
  await d.wait(1.1);
  cutPower(d);
  await d.wait(0.5);
  f.hide();
  field.view = null;
  hud.quiet = false;
  shared.uFogDensity.value = 0.14;
}

/** 빌라 전체가 꺼진다 */
export function cutPower(d) {
  const { g, s } = d;
  const { audio, map, fx } = g;
  audio.play('powerDown');
  audio.setPower(false);
  map.rig.power = false;
  map.monitorMat.uniforms.uOn.value = 0;
  s.f.power = false;
  fx.glitch = 0.9;
  g.player.shake = Math.max(g.player.shake, 0.5);
}

const CIRCUIT = [
  ['b1a', 'b1b', 'b1c'],
  ['lobby', 'lamp', 'monitorGlow', 'heater'],
  ['stairUp', 'stairDown', 'stairMoon'],
  ['f2a', 'f2b'],
];

/** 지하 두꺼비집을 올리는 동안, 등 뒤에서 무언가 주문을 왼다 */
async function blackout(d) {
  const { g, s } = d;
  const { audio, hud, map, field, player } = g;
  const { rig } = map;
  if (g.mode !== 'field') cutPower(d);
  await afoot(d, [-6.7, 3, 2.25], -Math.PI / 2);
  field.frozen = false;
  player.flash = true;
  s.clock = Math.max(s.clock, at(23, 26));
  hud.sub('건물 전체가 꺼졌다. 골목에는 아무도 없다.', 2.4);
  d.goal('지하 두꺼비집을 아래층부터 올린다');
  const dark = () => {
    rig.power = false;
    for (const l of rig.lights) l.dead = false;
  };
  let presence = null;
  d.bg(async () => {
    await d.until(() => player.zone === 'b1' && player.pos.x < 4.2);
    presence = field.presence = new Presence(g, {
      dist: 6.2,
      rate: 0.15,
      onSeen: (p) => g.run(async () => {
        s.f.lookedBack = true;
        d.rule(6, false, '지하에서 뒤를 돌아봄', 0);
        hud.slips.length = 0;
        await d.lookedBack(p);
        await g.endings.play('C', 'seen');
      }),
    });
    await d.wait(1.6);
    hud.sub('젖은 발소리가 따라온다. 돌아보지 않는다.', 2.6);
    await d.wait(6);
    if (!g.dlg.active) hud.sub(CHANT[0], 3.4, 'chant');
  });
  await d.fuse({
    onStep: (n) => {
      if (n === 1) {
        rig.power = true;
        for (const l of rig.lights) if (l.mains) l.dead = true;
      }
      for (const k of CIRCUIT[n - 1]) rig.get(k).dead = false;
      audio.play('flicker', { gain: 0.7 });
    },
    onReset: dark,
    onWrong: () => presence?.push(1.3),
  });
  for (const l of rig.lights) l.dead = false;
  audio.play('powerUp');
  audio.setPower(true);
  s.f.power = true;
  map.monitorMat.uniforms.uOn.value = 1;
  d.goal(null);
  d.log('지하 1층', '보일러실', '밤 11시 26분 건물 전체 정전.', '두꺼비집 복구 완료. 뒤돌아보지 않음.');
  await d.wait(1.8);
  if (presence) {
    audio.play('whisper', { pos: presence.pos, line: 1, n: 7, gain: 1.8 });
    hud.sub('…안 봤네.', 1.6);
    presence.stop();
    field.presence = null;
    for (let i = 0; i < 6; i++) audio.step('wet', { pos: [player.pos.x + presence.dir.x * (2 + i), -2.9, player.pos.z + presence.dir.z * (2 + i)], delay: 1 + i * 0.6, gain: 0.9 });
  }
  d.rule(6, true);
  await d.wait(2.2);
  await d.comeBack('경비실로 돌아간다');
  await glare(d);
}

/** 웃음기가 가신 얼굴이 유리 너머에서 경비실 안을 들여다본다 */
async function glare(d) {
  const { g } = d;
  const { audio, map, hud, fx } = g;
  const f = g.fig('ownerTrue');
  await d.wait(1.1);
  // 먼저 책상 위 모니터에 잡힌다. 다음 순간에는 카메라 바로 앞이다
  f.show(-1.2, 0, 1.9, 0).faceTo(-0.18, 2.62);
  f.lookTarget = map.cctv[0].cam.position;
  g.desk.closeCCTV();
  g.desk.pin = 0;
  audio.play('knock', { pos: [0, 1.4, 1.6], n: 2, gap: 0.6, gain: 1.1 });
  await d.wait(0.7);
  hud.sub('CAM 1에 누가 서 있다. 현관 바로 앞이다.', 1.2);
  await d.wait(2.9);
  f.show(-0.5, 0, 1.55, 0).faceTo(-0.18, 2.62);
  audio.play('static', { dur: 0.3, gain: 0.5 });
  await d.wait(1.5);
  const dip = async () => {
    map.rig.power = false;
    fx.glitch = 0.5;
    audio.play('flicker', { gain: 1.2 });
    await d.wait(0.26);
  };
  await dip();
  g.desk.closeCCTV();
  g.desk.pin = null;
  const sill = map.rig.get('sill');
  sill.on = true;
  f.show(1.72, 0, 3.5, 0).faceTo(2.02, 5.66);
  f.lookTarget = { x: 2.02, y: 1.36, z: 5.6 };
  f.headSpeed = 30;
  map.rig.power = true;
  hud.subs = [];
  audio.play('stinger', { gain: 0.45 });
  audio.loop('mumble', 0.35, { line: 2, pos: [1.7, 1.4, 3.5], muffle: 900 });
  await d.wait(3.6);
  audio.loop('mumble', 0, { fade: 0.03 });
  await dip();
  f.hide();
  sill.on = false;
  map.rig.power = true;
  await d.wait(1.2);
  hud.sub('유리에 손자국 두 개가 남아 있다. 안쪽에.', 2.6);
  await d.wait(4.4);
}

// ═════════ 넷째 날 ═════════

async function fourthNight(d) {
  const { g, s } = d;
  await fax(d);
  await d.clockTo(at(22, 12), 5);
  g.audio.runAbove([5.8, 5.9, 3.9], [-2, 5.9, 3.9], { n: 14, gap: 0.12, muffle: 420, gain: 1.3 });
  await d.wait(1.8);
  await d.call('yun4', 'intercom', '202');
  if (!s.f.yunTaken) return;
  await d.wait(1.8);
  g.audio.play('chain', { pos: [0, 4.2, 3], muffle: 500, n: 4, gain: 1.8 });
  g.audio.play('scrape', { pos: [0, 4.2, 3], muffle: 800, dur: 1, gain: 1.7, delay: 0.3 });
  await d.wait(1.4);
  g.audio.play('drag', { pos: [3, 3, 2.2], muffle: 420, dur: 2.4, gain: 1.7 });
  await d.wait(2.4);
}

async function wrongFloor(d) {
  const { g, s } = d;
  await d.clockTo(at(22, 30), 5);
  const f = d.visitor('courier');
  await d.call('parcel4', 'intercom', '현관');
  await (s.f.robe ? d.deliver(f) : d.leave(f));
  await d.clockTo(at(22, 47), 5);
  await d.call('call000', 'intercom', '000');
  g.fx.glitch = 0.5;
  g.audio.play('static', { dur: 0.6, gain: 0.5 });
}

/** 할머니의 목소리가 찢어지고, 지하 화면에는 전임자가 서 있다 */
async function tornVoice(d) {
  const { g } = d;
  const { audio, desk, hud, map, fx } = g;
  await d.clockTo(at(23, 2), 4);
  await d.ring('intercom', '101');
  await d.talk('granny4');
  await d.wait(1.4);
  const f = g.fig('exguard');
  const cam = map.cctv[2].cam.position;
  f.show(4.9, -3, 5.55, 0).faceTo(3.4, 4.4);
  desk.pin = desk.motion = 2;
  audio.play('motion');
  hud.hint = '감시 화면에 움직임이 잡혔다{ (C)|}';
  if (await d.watch(2, 1.5, 22)) {
    hud.hint = null;
    hud.sub('벽에 걸린 점퍼와 같은 옷이다. 수첩에 무언가 적고 있다.', 2);
    await d.watch(2, 2.8, 8);
    f.faceTo(cam.x, cam.z);
    f.lookTarget = cam;
    f.headSpeed = 16;
    audio.play('chant', { line: 0, n: 5, rate: 0.7, gain: 0.9 });
    await d.watch(2, 1.4, 5);
    fx.static = 1.4;
    fx.glitch = 0.9;
    audio.play('static', { dur: 0.7, gain: 0.8 });
    d.truth(1);
  }
  hud.hint = null;
  f.hide();
  desk.motion = null;
  await d.wait(1.2);
  desk.pin = null;
  await d.clockTo(at(23, 16), 3);
  await d.call('owner4', 'phone');
}

/** 밸브를 잠그고 나면, 계단에서 누가 내려온다 */
async function hideBelow(d) {
  const { g, s } = d;
  const { audio, hud, map, docs, player } = g;
  await d.clockTo(at(23, 30), 5);
  map.lamp('101', false);
  await pressure(d, 'late4', { valve: { zone: [0.4, 0.53], need: 2.4, wobble: 0.03 } });
  d.log('지하 1층', '보일러실', '밤 11시 30분 수압 경고 발생.', '감압 밸브 조정 완료.');
  await d.wait(0.8);
  audio.play('chant', { line: 2, n: 9, pos: [9.9, 0.2, 2.2], muffle: 1100, gain: 1.5 });
  hud.sub('계단에서 누가 내려온다. 사람 소리가 아니다.', 2.4);
  d.goal('손전등을 끄고 저수조 뒤로 비켜선다{ (F)|}');
  await d.wait(0.6);
  const fire = map.rig.get('fire');
  await hush(d, {
    from: [10.4, -1.5, 1.5],
    grace: 7,
    line: 2,
    legs: [
      { to: [[9.9, -1.5, 0.7], [7.4, -2.8, 0.7], [6.1, -3, 0.75]], v: 0.95 },
      { to: [[5.2, -3, 3.3]], v: 0.8, wait: 1.6, peer: true },
      { to: [[4.75, -3, 5.2], [5.4, -3, 5.55]], v: 0.8 },
      {
        face: [6.1, 6.4], wait: 3.4,
        at: () => {
          fire.on = true;
          audio.play('ignite', { pos: [6.1, -2, 6.2] });
          audio.loop('fire', 0.5, { pos: [6.1, -2.2, 6.2] });
          audio.play('paper', { pos: [6, -2, 6], delay: 1.2, gain: 1.4 });
        },
        end: () => {
          fire.on = false;
          audio.loop('fire', 0, { fade: 1 });
        },
      },
      { to: [[4.75, -3, 5.2], [5.2, -3, 3.3]], v: 0.85, wait: 1.2, peer: true },
      { to: [[6.1, -3, 0.75], [7.4, -2.8, 0.7], [9.9, -1.5, 0.7], [10.4, -1.5, 1.5]], v: 1 },
    ],
  });
  await d.wait(0.7);
  map.props.memo.visible = true;
  map.spots.memo.on = true;
  hud.sub('소각로에 무언가를 던져 넣고 갔다. 한 장은 타지 않고 바닥에 남았다.', 3);
  d.goal('소각로 앞에 떨어진 종이를 줍는다');
  await d.action('memo', { hint: '종이를 줍는다' });
  map.props.memo.visible = false;
  map.spots.memo.on = false;
  await docs.open('page26');
  s.f.page26 = true;
  d.truth(1);
  hud.toast = { text: '민원 일지에 뒷장을 끼웠다', t: 0 };
  s.clock = Math.max(s.clock, at(23, 52));
  await d.until(() => player.zone !== 'altar');
}

/** 2층. 문을 두 번 두드려 약속을 하고, 돌아가는 길에는 숨을 죽인다 */
async function promises(d) {
  const { g, s } = d;
  const { audio, hud, map, player, field } = g;
  const F = s.f;
  await afoot(d, [3.4, -3, 5.4], 0.6);
  temptIron3(d);
  if (F.yunTaken) {
    d.goal('2층 202호가 조용하다. 올라가 본다');
    map.setDoor('d202', 0.5, true);
    map.props.threads.visible = true;
  } else d.goal('202호 문을 두 번 두드린다');
  // 벽돌로 막은 자리에, 보지 않는 사이 문이 생긴다
  d.bg(async () => {
    await d.until(() => player.zone === 'f2' && player.pos.x < 5);
    await d.until(() => player.look.x > 0.2 || player.pos.x < -4.6);
    map.brick401(true);
    await d.until(() => player.zone === 'f2' && player.pos.x < -1 && Math.abs(player.pos.x + 3.6) < 2.4 && player.look.z < -0.3);
    d.truth(1);
    audio.play('chant', { line: 0, n: 5, pos: [-3.6, 4.2, 1.1], muffle: 900, gain: 1.3 });
    hud.sub('벽돌로 막혀 있던 자리에 문이 있다. 401호.', 3);
  });
  await d.until(() => player.zone === 'f2');
  audio.loop('mumble', 0.7, { line: 2, pos: D201, muffle: 850, ref: 1.1, roll: 1.5 });
  await d.wait(0.6);
  runAbove(d, { gap: 0.115, n: 20, shake: 0.4 });

  if (F.yunTaken) {
    await d.action('d202', { hint: '안을 들여다본다' });
    hud.sub('불이 꺼져 있다. 신발 한 켤레가 현관에 나란히 놓여 있고, 체인을 달 자리에 연필 자국만 있다.', 4);
    await d.wait(4.6);
  } else {
    await d.action('d202', { hint: '두 번 두드린다' });
    audio.play('knock', { pos: [0, 4.2, 3.1], n: 2, gap: 0.5 });
    await d.wait(1.7);
    ajar(d);
    audio.play('creak', { pos: [0, 4.2, 3.1], dur: 0.5, f: 210, gain: 0.8 });
    const back = await lean(d);
    await d.talk('plan202');
    back();
    shut202(d);
    audio.play('key', { pos: [0, 4.2, 3.1], delay: 0.5 });
  }
  audio.loop('mumble', 0, { fade: 0.2 });
  audio.play('chant', { line: 1, n: 8, pos: [9.9, 1.8, 2.2], muffle: 1000, gain: 1.6 });
  hud.sub('계단에서 그 소리가 올라온다.', 1.8);
  // 그가 지나갈 길목에 서 있으면 비켜서라고 일러 준다
  const inWay = player.pos.x > 4.4 || Math.abs(player.pos.x - 3.05) < 1.4;
  d.goal(inWay ? '복도 안쪽으로 비켜서고 손전등을 끈다{ (F)|}' : '손전등을 끄고 움직이지 않는다{ (F)|}');
  const near = (p) => Math.max(-5.4, Math.min(5, p.x + (p.x < 6 ? 1.4 : -1.4)));
  await hush(d, {
    from: [10.4, 1.5, 1.5],
    grace: 6,
    line: 1,
    legs: [
      { to: [[9.9, 1.5, 2.3], [7.3, 2.85, 2.3], [6.2, 3, 2.3]], v: 0.95 },
      { to: (p) => [[near(p), 3, 1.95]], v: 0.8, wait: 3.6, peer: true, breath: true },
      {
        to: [[3.05, 3, 2.0]], v: 0.95,
        at: () => {
          map.setDoor('d201', 0.95);
          map.rig.get('room201').on = true;
          audio.play('creak', { pos: [3.05, 4.2, 1.4], dur: 1.3, f: 120, gain: 1.3 });
        },
        wait: 0.7,
      },
      { to: [[3.05, 3, 0.3]], v: 0.8 },
    ],
  });
  map.setDoor('d201', 0);
  map.rig.get('room201').on = false;
  audio.play('doorClose', { pos: [3.05, 4.2, 1.4], gain: 0.9, delay: 0.3 });

  if (F.ohShelter) {
    d.goal('1층 102호 문을 두 번 두드린다');
    await d.action('door102', { hint: '두 번 두드린다' });
    audio.play('knock', { pos: [5.6, 1.2, 4], n: 2, gap: 0.5 });
    await d.wait(1.6);
    map.setDoor('door102', 0.82);
    map.rig.get('room102').on = true;
    audio.play('doorOpen', { pos: [5.6, 1.2, 4], gain: 0.6 });
    const f = g.fig('oh');
    f.show(5.84, 0, 4.46, Math.PI);
    f.lookTarget = player.eye;
    await d.stand(5.66, 2.95, { x: 5.8, y: 1.46, z: 4.46 });
    await d.talk('plan102');
    map.setDoor('door102', 0);
    audio.play('doorClose', { pos: [5.6, 1.2, 4], gain: 0.6 });
    await d.wait(0.7);
    map.rig.get('room102').on = false;
    f.hide();
  }
  field.off('iron3');
  await d.comeBack('경비실로 돌아간다');
  map.brick401(false);
  await d.wait(1.2);
}

// ═════════ 다섯째 날 ═════════

async function lastNight(d) {
  const { audio } = d.g;
  await fax(d);
  await d.wait(0.6);
  // 전화보다 소리가 먼저 온다. 현관에 사슬이 쇠를 긁으며 감긴다
  const pos = [0, 1.2, 1.8];
  audio.play('scrape', { pos, dur: 1.7, muffle: 3200, gain: 1.5 });
  audio.play('scrape', { pos, dur: 1.3, muffle: 3200, gain: 1.4, delay: 1.9 });
  audio.play('chain', { pos, n: 6, muffle: 3200, gain: 1.2, delay: 3.2 });
  await d.wait(4.2);
  await d.call('owner5', 'phone');
}

async function lastCalls(d) {
  const { g } = d;
  const { audio, map, hud } = g;
  await d.clockTo(at(22, 26), 5);
  await d.call('granny5', 'intercom', '101');
  await d.clockTo(at(22, 44), 5);
  const door = [4.2, 1.1, 4.05];
  d.bg(async () => {
    await d.until(() => g.dlg.active);
    for (;;) {
      await d.wait(2.2 + Math.random() * 1.4);
      if (!g.dlg.active) return;
      audio.play('locked', { pos: door, gain: 1.1 });
      g.player.shake = Math.max(g.player.shake, 0.25);
    }
  });
  await d.ring('intercom', '401');
  if ((await d.talk('call401b')) === 'open') {
    audio.play('doorOpen', { pos: door });
    map.setDoor('office', 1);
    await d.wait(0.5);
    d.end('C', 'door');
    return d.until(() => false);
  }
  map.lamp('401', false);
  audio.play('knock', { pos: door, n: 6, gap: 0.16, gain: 1.4 });
  await d.wait(1.8);
  hud.sub('문고리가 멈췄다. 발소리는 들리지 않았다.', 2);
  await d.wait(3.4);
}

export const NIGHTS = {
  1: [welcome, trash, parcel, brother, firstValve, settle],
  2: [secondNight, quietCalls, salt, emptyScreen, riot, fakeKnock, settle],
  3: [coldNight, room401, coldOwner, alley, blackout, settle],
  4: [fourthNight, wrongFloor, tornVoice, hideBelow, promises, settle],
  5: [lastNight, lastCalls, finale],
};
// 밖에 나와 있는 채로 이어지는 조각
for (const fn of [blackout, promises]) fn.afoot = true;
