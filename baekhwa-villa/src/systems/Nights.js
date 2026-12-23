import { INTRO } from '../data/ScenarioData.js';
import { Presence, GazeTrap } from './MaintenanceMinigame.js';
import { Patrol } from './Pursuit.js';

const at = (h, m) => (h < 12 ? h + 24 : h) * 60 + m;
const D201 = [3.05, 4.3, 1.0];

// ═════════ 첫째 날 ═════════

async function welcome(d) {
  const { g, s } = d;
  const { desk, docs } = g;
  g.audio.zone('paper');
  await d.black(INTRO, { skip: true });
  await d.dayCard();
  desk.enter();
  await d.reveal(1.6);
  await d.wait(1.2);
  g.hud.hint = '울리는 전화기를 누르면 받는다';
  d.bg(async () => {
    await d.until(() => g.dlg.active);
    g.hud.hint = '{마우스를 누르거나 Space 로|화면을 눌러} 대사를 넘긴다';
    await d.until(() => g.dlg.choices || !g.dlg.active);
    g.hud.hint = null;
  });
  await d.call('welcome', 'phone').finally(() => {
    g.hud.hint = null;
  });
  await d.wait(0.5);
  d.goal('책상 위 관리수칙집을 펼쳐 본다{ (Q)|}');
  desk.guide = 'rulebook';
  await d.until(() => s.f.rulesRead && !docs.active);
  d.goal('입주자 명부를 펼쳐 본다{ (R)|}');
  desk.guide = 'register';
  await d.until(() => s.f.registerRead && !docs.active);
  desk.guide = null;
  d.goal(null);
}

async function parcel(d) {
  await d.clockTo(at(22, 26), 5);
  const f = d.visitor('courier');
  await d.call('parcel1', 'intercom', '현관');
  await (d.s.f.parcel1 ? d.deliver(f) : d.leave(f));
}

async function noise(d) {
  const { audio } = d.g;
  await d.clockTo(at(22, 47), 6);
  // 무언가가 2층 바닥을 끌려간다
  audio.play('drag', { pos: [3.5, 3, 2.4], muffle: 420, gain: 1.6, dur: 2.6 });
  d.g.fx.glitch = 0.2;
  await d.wait(2.9);
  await d.call('noise101', 'intercom', '101');
}

async function brother(d) {
  const { g, s } = d;
  const { audio, hud } = g;
  await d.clockTo(at(23, 12), 6);
  const f = d.visitor('oh');
  await d.call('oh1', 'intercom', '현관');
  if (!s.f.ohIn) {
    // 돌아서기 전에 위층 창문을 한참 올려다본다
    f.lookTarget = { x: 0, y: 5.4, z: 1.5 };
    await d.wait(2.4);
    return d.leave(f);
  }
  f.lookTarget = null;
  d.gate(0.9);
  await d.wait(0.4);
  await d.walk(f, [[-0.5, 0, 2.0], [1.4, 0, 2.05]], 1.5);
  f.lookTarget = { x: 2, y: 1.3, z: 5.6 };
  await d.wait(1.1);
  f.lookTarget = null;
  d.gate(0);
  await d.walk(f, [[4.6, 0, 1.8], [6.9, 0, 0.75]], 1.5);
  f.hide();
  for (let i = 0; i < 9; i++) {
    audio.step('concrete', { pos: [7.4 + i * 0.3, 0.6 + i * 0.25, 0.8], muffle: 900, gain: 1 - i * 0.06 });
    await d.wait(0.42);
  }
  audio.play('shutter', { pos: [6.9, 4, 0.7], muffle: 700, gain: 1.4 });
  await d.wait(2.2);
  audio.play('creak', { pos: D201, muffle: 600, dur: 1.2, f: 120, gain: 2 });
  await d.wait(1.6);
  audio.play('thud', { pos: D201, muffle: 500, gain: 2 });
  audio.play('doorClose', { pos: D201, muffle: 600, gain: 2, delay: 0.5 });
  hud.sub('위층에서 셔터 흔드는 소리가 났다. 그다음에 문 하나가 열렸다 닫혔다.');
  await d.wait(4.5);
}

async function room404(d) {
  const { g } = d;
  await d.clockTo(at(23, 30), 6);
  await d.ring('intercom', '404');
  await d.talk('call404');
  await d.wait(3.2);
  g.map.lamp('404', false);
  g.audio.play('tick', { gain: 1.2 });
}

async function firstValve(d) {
  const { g, s } = d;
  const { audio, hud, map, field, player, docs } = g;
  await d.clockTo(at(23, 48), 6);
  hud.alarm = '지하 보일러실 수압 경고';
  map.lamp('alarm', true);
  audio.startRing('alarm', 1.15, { gain: 0.6 });
  g.fx.glitch = 0.3;
  d.goal('손전등을 챙겨 지하로 내려간다');
  await d.goOut({ late: 'late1' });
  audio.startRing('alarm', 1.7, { pos: [4.4, -1.4, 5.4], muffle: 1300, gain: 1.1 });
  hud.alarm = null;
  d.goal('계단을 내려가 보일러실 밸브를 잠근다');
  d.bg(async () => {
    await d.until(() => player.zone === 'b1');
    hud.sub('경보가 울린다. 빨간 배관을 따라가면 밸브가 있다.');
  });
  await d.valve({ zone: [0.38, 0.54], need: 2.2, wobble: 0.018 });
  audio.stopRing('alarm');
  map.lamp('alarm', false);
  d.rule(3, true);
  s.clock = at(0, 6);

  // 배관 위에 끼워 둔 종이가 떨어진다
  await d.wait(0.7);
  audio.play('paper', { pos: [4.35, -2.4, 5.5], gain: 1.4 });
  map.props.memo.visible = true;
  map.spots.memo.on = true;
  hud.sub('배관이 덜컹 떨리더니 틈에서 종이 한 장이 떨어졌다.');
  d.goal('바닥에 떨어진 종이를 줍는다');
  await d.action('memo', { hint: '종이를 줍는다' });
  map.props.memo.visible = false;
  map.spots.memo.on = false;
  s.f.memo = true;
  d.truth(1);
  await docs.open('memo');

  await d.wait(0.9);
  audio.play('knock', { pos: [-3.5, -2, 5.75], n: 3, gap: 0.42, iron: true, gain: 1.5 });
  hud.sub('서쪽 철문 안에서 누가 세 번 두드렸다.');
  field.on('iron', {
    hint: '철문을 두드린다',
    run: () => d.bg(async () => {
      field.off('iron');
      audio.play('knock', { n: 2, gap: 0.4, iron: true });
      await d.wait(2.4);
      audio.play('knock', { pos: [-3.7, -2, 5.75], n: 4, gap: 0.5, iron: true, gain: 1.6 });
      hud.sub('네 번. 이쪽은 두 번 두드렸는데, 네 번이 돌아왔다.');
      d.truth(1);
    }),
  });

  // 내려가 있는 사이 로비로 무언가가 지나갔다
  map.props.drag.visible = true;
  d.bg(async () => {
    await d.until(() => player.zone === 'lobby');
    audio.play('doorClose', { pos: [0, 1, 2], gain: 0.9 });
    await d.wait(1.1);
    hud.sub('바닥이 젖어 있다. 2층 계단에서 현관까지, 무거운 것을 끌고 간 자국이다.');
  });
  await d.comeBack();
}

async function settle(d) {
  const { g, s } = d;
  const { hud, desk } = g;
  await d.wait(0.6);
  await d.until(() => !hud.slips.length, 6);
  s.clock = at(6, 0);
  await d.cover(0.8);
  hud.reset();
  hud.cover = 1;
  const signed = desk.settle();
  await d.reveal(0.4);
  await signed;
  await d.cover(0.5);
}

// ═════════ 둘째 날 ═════════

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

async function secondNight(d) {
  await fax(d);
  await d.wait(1);
  await d.call('owner2', 'phone');
}

async function wrongName(d) {
  const { g, s } = d;
  await d.clockTo(at(22, 31), 5);
  const f = d.visitor('courier');
  await d.call('salt201', 'intercom', '현관');
  d.bg(() => (s.f.salt ? d.deliver(f, 'salt') : d.leave(f)));
  await d.wait(1.6);
  if (s.f.photo) {
    g.hud.sub('등기 봉투 안에 사진이 한 장 들어 있다.');
    await d.wait(1.6);
    await g.docs.open('photo');
  }
  await d.until(() => !g.fig('courier').visible);
}

async function crowd(d) {
  const { g } = d;
  const { desk, hud, audio, map, fx } = g;
  await d.clockTo(at(23, 8), 6);
  const spots = [[2.25, 2.15], [2.75, 2.65], [3.05, 2.05], [3.45, 2.7], [3.9, 2.2]];
  const list = spots.map(([x, z]) => {
    const f = g.fig('cult', true);
    f.show(x, 3, z, 0).faceTo(3.05, 1.2);
    f.steps = false;
    return f;
  });
  map.setDoor('d201', 0.95, true);
  map.rig.get('room201').on = true;
  desk.pin = desk.motion = 1;
  audio.play('motion');
  hud.hint = '감시 화면에 움직임이 잡혔다{ (C)|}';
  audio.loop('mumble', 0.2, { pos: D201, muffle: 500 });
  await d.watch(1, 0.5);
  hud.hint = null;
  audio.loop('mumble', 0.7, { muffle: 900, wet: 0.3 });
  // 문 쪽으로 다 같이 고개를 숙였다 든다
  for (const f of list) f.headPitch = 0.5;
  await d.watch(1, 2.2);
  for (const f of list) f.headPitch = 0;
  await d.watch(1, 1.3);
  audio.loop('mumble', 0, { fade: 0.02 });
  const eye = map.cctv[1].cam.position;
  for (const f of list) {
    f.lookTarget = eye;
    f.headSpeed = 14;
    f.faceTo(eye.x, eye.z);
  }
  audio.play('stinger', { gain: 0.45 });
  await d.wait(1.7);
  fx.static = 1.4;
  fx.glitch = 1;
  audio.play('static', { dur: 0.7, gain: 0.8 });
  for (const f of list) {
    f.hide();
    f.headSpeed = 5;
  }
  map.setDoor('d201', 0, true);
  map.rig.get('room201').on = false;
  desk.motion = null;
  await d.wait(1.8);
  desk.pin = null;
  await d.call('owner2b', 'phone');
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

function shut202(d) {
  const { g } = d;
  g.map.setDoor('d202', 0);
  g.map.rig.get('room202').on = false;
  g.fig('yun').hide();
}

async function saltBowl(d) {
  const { g, s } = d;
  const { audio, hud, map, desk, field, player } = g;
  await d.clockTo(at(23, 26), 5);
  desk.pin = 1;
  desk.motion = 1;
  map.lamp('alarm', true);
  hud.alarm = '2층 복도등 점멸';
  for (const k of ['f2a', 'f2b']) map.rig.blink(k, 3, 0.75);
  for (let i = 0; i < 3; i++) {
    audio.play('flicker', { pos: [4.5, 5, 2.2], muffle: 900, gain: 1.5 });
    g.fx.glitch = 0.18;
    await d.wait(0.75);
  }
  desk.motion = null;
  hud.sub('복도등이 세 번 깜빡였다.');
  d.goal('수칙 4조대로 202호 앞 소금 그릇을 확인한다');
  await d.goOut();
  hud.alarm = null;
  map.lamp('alarm', false);
  audio.loop('mumble', 0.85, { pos: D201, muffle: 850, ref: 1.1, roll: 1.5 });
  ajar(d);
  field.gaze = new GazeTrap(g, map.gap202, {
    angle: 10,
    time: 0.75,
    range: 2.6,
    onSeen: () => d.bg(async () => {
      g.fx.glitch = 0.8;
      audio.play('stinger', { gain: 0.5 });
      const back = await lean(d, 0.35);
      await d.talk('gap1');
      back();
      shut202(d);
      audio.play('doorClose', { pos: [0, 4.2, 3.1], gain: 0.7 });
    }),
  });
  d.bg(async () => {
    await d.until(() => player.zone === 'f2' && player.pos.x < 2);
    hud.sub('202호 문이 손가락 두 개만큼 열려 있다.');
  });
  await d.action('salt', { hint: '검게 젖은 소금을 갈아 담는다', hold: 1.9, tick: () => {} });
  map.saltMat.uniforms.map.value = g.T.salt;
  audio.play('drag', { dur: 0.5, gain: 0.5 });
  field.gaze = null;
  if (!s.f.gap) d.rule(4, true);
  d.goal(null);
  await d.wait(0.9);
  if (!s.f.gap) shut202(d);

  // 막다른 쪽 등이 켜질 때마다 404호 앞의 것이 가까워진다
  const f = g.fig('cult', true);
  const lamp = map.rig.get('f2c');
  lamp.mode = 'steady';
  lamp.gain = 0.95;
  audio.loop('mumble', 0, { fade: 0.05 });
  for (const x of [-6.6, -5.2, -3.9]) {
    lamp.on = true;
    f.show(x, 3, 2.25, Math.PI / 2);
    f.lookTarget = player.eye;
    audio.play('flicker', { pos: [-4.6, 5.2, 2.2], gain: 1.6 });
    await d.wait(0.42);
    lamp.on = false;
    f.hide();
    await d.wait(0.7);
  }
  audio.play('breath', { pos: [-2.4, 4.4, 2.2], gain: 1.8 });
  await d.comeBack('경비실로 돌아간다');
  audio.loop('mumble', 0);
}

async function plea(d) {
  const { g, s } = d;
  const { audio, hud, map, desk, field, player } = g;
  await d.clockTo(at(0, 24), 6);
  await d.call('help202', 'intercom', '202');
  if (s.f.yunTaken) return procession(d);

  d.goal('202호 문 앞으로 올라간다');
  await d.goOut();
  audio.loop('mumble', 0.8, { pos: D201, muffle: 850, ref: 1.1, roll: 1.5 });
  // 201호 앞을 뛰어서 지나가면 독경이 멎는다
  d.bg(async () => {
    await d.until(() => player.zone === 'f2' && player.running && Math.abs(player.pos.x - 3.05) < 2);
    audio.loop('mumble', 0, { fade: 0.05 });
    d.sus(8);
    hud.sub('201호의 독경이 뚝 멎었다. 발소리를 들었다.');
    await d.wait(4);
    if (!field.watch) audio.loop('mumble', 0.8, { pos: D201, muffle: 850, ref: 1.1, roll: 1.5 });
  });
  await d.action('d202', { hint: '문틈에 대고 말을 건다' });
  ajar(d);
  audio.play('creak', { pos: [0, 4.2, 3.1], dur: 0.5, f: 210, gain: 0.8 });
  const back = await lean(d);
  await d.talk('gap2');
  back();
  shut202(d);
  audio.loop('mumble', 0, { fade: 0.3 });
  d.goal('손전등을 끄고 움직이지 않는다{ (F)|}');
  let r = null;
  field.watch = new Patrol(g, {
    onCaught: (p) => {
      r = p;
    },
    onDone: () => {
      r = 'ok';
    },
  });
  await d.until(() => r);
  field.watch = null;
  if (r !== 'ok') {
    s.f.caught = true;
    await d.grabbed(r.fig);
    g.hud.cover = 1;
    g.fx.glitch = 0;
    r.fig.hide();
    map.setDoor('d201', 0, true);
    map.rig.get('room201').on = false;
    field.leave();
    d.goal(null);
    g.audio.zone('paper');
    await d.wait(0.8);
    await d.black(['정신을 차려 보니 경비실 의자였다.', '소매에 굵은소금이 묻어 있다.']);
    player.fov = 62;
    desk.enter();
    await d.reveal(1);
    d.sus(25);
    return d.call('owner2d', 'phone');
  }
  ajar(d);
  const off = await lean(d);
  await d.talk('gap2b');
  off();
  shut202(d);
  await d.comeBack('경비실로 돌아간다');
  await d.wait(1.2);
  await d.call('owner2c', 'phone');
}

/** 신고한 대가. 흰 옷 둘이 꾸러미를 메고 창 앞을 지나간다 */
async function procession(d) {
  const { g } = d;
  const { audio, hud, map } = g;
  await d.wait(2.2);
  audio.play('chain', { pos: [0, 4.2, 3], muffle: 500, n: 4, gain: 1.8 });
  await d.wait(1.4);
  audio.play('thud', { pos: [0, 3.2, 2.2], muffle: 420, gain: 2 });
  await d.wait(1.6);
  audio.play('drag', { pos: [3, 3, 2.2], muffle: 420, dur: 2.4, gain: 1.7 });
  map.props.lock202.visible = false;
  await d.wait(3);
  g.desk.closeCCTV();
  const lead = g.fig('cult', true);
  lead.show(6.7, 0, 0.8, 0);
  const tail = g.fig('cult', true);
  tail.show(8.0, 0.5, 0.8, 0);
  const bundle = map.props.bundle;
  lead.steps = tail.steps = true;
  bundle.visible = true;
  // 책상 스탠드 빛이 창을 넘어가 지나가는 것들에게 닿는다
  const sill = map.rig.get('sill');
  sill.on = true;
  sill.gain = 1.5;
  const carry = () => {
    const a = lead.pos;
    const b = tail.pos;
    bundle.position.set((a.x + b.x) / 2, (a.y + b.y) / 2 + 1.12, (a.z + b.z) / 2);
    bundle.rotation.set(0, Math.atan2(-(a.z - b.z), a.x - b.x), Math.atan2(a.y - b.y, 9) + (d.twitch ?? 0));
  };
  d.tick = carry;
  carry();
  d.bg(() => d.walk(tail, [[6.2, 0, 1.6], [3.25, 0, 2.55]], 0.95));
  await d.walk(lead, [[4.6, 0, 2.55], [1.55, 0, 2.55]], 0.95);
  await d.wait(0.9);
  // 창 너머로 고개를 숙인다. 고맙다는 뜻이다
  for (const f of [lead, tail]) {
    f.faceTo(2, 5.6);
    f.lookTarget = null;
  }
  await d.wait(1.1);
  for (const f of [lead, tail]) f.headPitch = 0.75;
  hud.sub('두 사람이 창 앞에 멈춰 고개를 숙였다. 고맙다는 인사다.');
  await d.wait(2.6);
  d.tick = (dt) => {
    d.twitch = Math.sin(g.time * 31) * 0.05;
    carry(dt);
  };
  audio.play('breath', { pos: [2.4, 1.2, 2.6], muffle: 700, gain: 1.6 });
  await d.wait(0.5);
  d.twitch = 0;
  d.tick = carry;
  hud.sub('꾸러미가 한 번 움직였다.');
  for (const f of [lead, tail]) f.headPitch = 0;
  await d.wait(1.4);
  d.bg(() => d.walk(lead, [[0.9, 0, 3.1], [2.4, 0, 3.5], [6.9, 0, 2.3]], 1.05));
  await d.walk(tail, [[1.8, 0, 2.7], [1.7, 0, 3.3], [6.2, 0, 2.5]], 1.02);
  lead.hide();
  tail.hide();
  bundle.visible = false;
  sill.on = false;
  sill.gain = 1.1;
  d.tick = null;
  audio.play('ironOpen', { pos: [2, -2, 5], muffle: 380, gain: 2 });
  await d.wait(2.4);
  audio.play('ironClose', { pos: [2, -2, 5], muffle: 380, gain: 2 });
  await d.wait(1.6);
}

const CIRCUIT = [
  ['b1a', 'b1b', 'b1c'],
  ['lobby', 'lamp', 'monitorGlow', 'heater'],
  ['stairUp', 'stairDown'],
  ['f2a', 'f2b'],
];

async function blackout(d) {
  const { g, s } = d;
  const { audio, hud, map, field, player, fx } = g;
  const { rig } = map;
  await d.clockTo(at(1, 40), 6);
  g.desk.closeCCTV();
  audio.play('powerDown');
  rig.power = false;
  audio.setPower(false);
  s.f.power = false;
  map.monitorMat.uniforms.uOn.value = 0;
  fx.glitch = 0.9;
  const dark = () => {
    rig.power = false;
    for (const l of rig.lights) l.dead = false;
  };
  await d.wait(2.4);
  hud.sub('건물 전체가 꺼졌다. 손전등을 켰다.');
  await d.wait(1.6);
  await d.call('blackout', 'phone');

  // 유리문 바깥에 흰 것들이 줄지어 서 있다
  const out = [1.35, 1.68, 2.0, 2.33, 2.66].map((z, i) => {
    const f = g.fig('cult', true);
    f.steps = false;
    f.show(-0.75 - (i % 2) * 0.35, 0, z, Math.PI / 2);
    return f;
  });
  d.goal('2층 복도의 분전함을 내린다');
  await d.goOut();
  for (const f of out) f.lookTarget = player.eye;
  d.bg(async () => {
    await d.until(() => player.zone === 'lobby' && player.pos.x < 5.5);
    await d.wait(0.6);
    audio.play('whisper', { pos: [-0.6, 1.4, 2], gain: 1.2 });
    hud.sub('유리문 밖에 흰 옷들이 붙어 서 있다. 아무도 문을 두드리지 않는다.');
  });
  await d.action('panel2', {
    hint: '분전함을 내린다',
    hold: 0.9,
  });
  audio.play('breaker', { pos: [1.7, 4.6, 3.07] });
  audio.play('breaker', { pos: [1.7, 4.6, 3.07], delay: 0.16 });
  d.bg(async () => {
    await d.wait(1.3);
    if (s.f.yunTaken) {
      map.setDoor('d202', 0.5);
      audio.play('creak', { pos: [0, 4.2, 3.1], dur: 1.6, f: 150, gain: 1.4 });
      await d.wait(1.8);
      hud.sub('202호 문이 저절로 열렸다. 안은 비어 있다.');
    } else {
      audio.play('knock', { pos: [0, 4.2, 3.2], n: 3, gap: 0.5, gain: 1.2 });
      await d.wait(1.6);
      hud.sub('202호 안에서 세 번 두드렸다. 아직 있다는 뜻이다.');
    }
  });
  d.goal('지하 두꺼비집을 아래층부터 올린다');
  for (const f of out) f.hide();

  let presence = null;
  const begin = async () => {
    await d.until(() => player.zone === 'b1' && player.pos.x < 4.2);
    presence = field.presence = new Presence(g, {
      dist: 6.2,
      rate: 0.15,
      onSeen: (p) => g.run(async () => {
        s.f.lookedBack = true;
        d.rule(6, false, '지하에서 뒤를 돌아봄', 0);
        g.hud.slips.length = 0;
        await d.lookedBack(p);
        await g.endings.play('C', 'seen');
      }),
    });
    await d.wait(1.6);
    hud.sub('젖은 발소리가 따라온다. 돌아보지 않는다.');
  };
  d.bg(begin);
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
  await d.wait(1.5);

  // 전기가 들어오자 이번에는 물이 말썽이다. 저수조를 끼고 한 바퀴를 돌아야 한다
  map.lamp('alarm', true);
  audio.startRing('alarm', 1.7, { pos: [4.4, -1.4, 5.4], muffle: 1500, gain: 0.9 });
  hud.sub('왼쪽 통로 끝에서 수압 경고가 울린다. 앞만 보고 걷는다.');
  d.goal('왼쪽으로 돌아 남쪽 밸브를 잠근다');
  await d.valve({ zone: [0.4, 0.52], need: 2.6, wobble: 0.034 });
  audio.stopRing('alarm');
  map.lamp('alarm', false);
  d.rule(3, true);
  await d.wait(0.8);
  if (presence) {
    audio.play('whisper', { pos: presence.pos, n: 6, gain: 1.8 });
    hud.sub('…안 봤네.');
    presence.stop();
    field.presence = null;
    for (let i = 0; i < 6; i++) audio.step('wet', { pos: [player.pos.x + presence.dir.x * (2 + i), -2.9, player.pos.z + presence.dir.z * (2 + i)], delay: 1 + i * 0.6, gain: 0.9 });
  }
  d.rule(6, true);
  await d.wait(2.4);
  await d.comeBack('경비실로 돌아간다');
}

// ═════════ 셋째 날 ═════════

async function lastNight(d) {
  await fax(d);
  await d.wait(1);
  await d.call('owner3', 'phone');
}

async function badPolice(d) {
  const { g, s } = d;
  const { desk, hud } = g;
  await d.clockTo(at(22, 24), 5);
  const f = d.visitor('police');
  let seen = 0;
  desk.viewer = (cam, dt) => {
    if (cam !== 0 || !f.visible || s.f.sawShoes) return;
    seen += dt;
    if (seen > 1.6) {
      s.f.sawShoes = true;
      hud.sub('경찰 점퍼 밑으로 흰 옷자락이 나와 있다. 신발은 고무신이다.', 4);
    }
  };
  await d.call('police3', 'intercom', '현관');
  desk.viewer = null;
  if (s.f.policeIn) {
    d.gate(0.1);
    g.audio.play('chain', { pos: [0.1, 1, 2], n: 5, muffle: 1300 });
    await d.wait(1.4);
    d.gate(0);
  }
  await d.leave(f);
  if (s.f.policeIn) {
    await d.wait(1);
    await d.call('owner3b', 'phone');
  }
}

async function aboutYun(d) {
  const { g, s } = d;
  await d.clockTo(at(22, 51), 6);
  if (s.f.yunTaken) return d.call('strike', 'phone');
  await d.call('yun3', 'intercom', '202');
  if (s.f.yunTaken) {
    await d.wait(1.6);
    g.audio.play('drag', { pos: [3, 3, 2.2], muffle: 420, dur: 2.6, gain: 1.7 });
    g.map.props.lock202.visible = false;
    await d.wait(3);
  }
}

async function han(d) {
  const { g } = d;
  await d.clockTo(at(23, 8), 6);
  await d.ring('intercom', '404');
  await d.talk('han3');
  g.fx.glitch = 0.5;
  g.audio.play('static', { dur: 0.6, gain: 0.5 });
  await d.wait(1);
  g.map.lamp('404', false);
}

/** 마지막 외근. 순서는 정해져 있지 않고, 무엇을 하느냐가 엔딩을 가른다 */
async function finale(d) {
  const { g, s } = d;
  const { audio, hud, map, field, player, pursuit, desk } = g;
  const F = s.f;
  const { rig } = map;
  for (const k of ['ledger', 'burned', 'locked', 'freed', 'opened', 'waited', 'ledgerRead']) F[k] = false;

  await d.clockTo(at(23, 40), 5);
  await d.call('time3', 'phone');

  const task = {
    mail: { t: '로비 우편함에서 관리실 칸을 연다' },
    burn: { t: '흰 봉투를 소각로에 태운다', hidden: true },
    lock: { t: '지하 철문을 잠근다', hidden: true },
    call: { t: '지하 인터폰으로 알린다', hidden: true },
    yun: { t: '202호 사슬을 푼다', hidden: true, alt: true },
    out: { t: '현관 사슬을 풀고 나간다', hidden: true, alt: true },
  };
  hud.tasks = Object.values(task);
  let phase = 'normal';
  let outcome = null;
  let reported = false;
  const friends = () => pursuit.friends.length > 0;
  const owner = g.fig('owner');
  owner.setFace('cold');
  owner.steps = true;

  await d.goOut();
  audio.loop('mumble', 0.7, { pos: D201, muffle: 850, ref: 1.1, roll: 1.5 });

  // ── 추격 ──
  const chase = (nodes, line = null, delay = 1.1) => {
    if (phase === 'chase' || outcome) return;
    phase = 'chase';
    F.chase = true;
    field.noise = null;
    field.mini = null;
    hud.tasks = null;
    audio.loop('mumble', 0, { fade: 0.05 });
    audio.loop('steam', 0);
    audio.stopRing('buzzer');
    map.b1PhoneMat.uniforms.uEmit.value.setScalar(0);
    audio.play('powerDown');
    audio.play('stinger', { gain: 0.75 });
    rig.power = false;
    audio.setPower(false);
    s.f.power = false;
    for (const k of ['em1', 'em2', 'emS', 'emB']) rig.get(k).on = true;
    g.fx.glitch = 0.9;
    player.shake = 0.7;
    // 로비에서 들켰으면 경비실 문으로 나오고, 다른 층이면 로비에서 기다린다.
    // 벽 쪽으로 붙어 뛰면 지나칠 수 있고, 머뭇거리면 손이 닿는 자리다
    const near = Math.hypot(player.pos.x - 4.2, player.pos.z - 3.5) < 2;
    const door = player.zone !== 'lobby' ? [3.6, 3.2] : near ? [3.85, 4.9] : [4.2, 3.5];
    owner.show(door[0], 0, door[1], 0).faceTo(player.zone === 'lobby' ? player.pos.x : 6.8, player.zone === 'lobby' ? player.pos.z : 2.2);
    sayT = 0.6;
    d.goal('현관 사슬을 풀고 나간다{  (SHIFT 뛰기)|}');
    for (const id of ['mailbox', 'furnace', 'iron', 'phoneB1', 'd202']) field.off(id);
    if (!friends() && !F.yunTaken && !F.freed) field.on('d202', { hint: '사슬을 푼다', run: () => hud.sub('계단에서 발소리가 올라온다. 지금 멈추면 둘 다 갇힌다.') });
    pursuit.start(nodes, {
      delay,
      onCaught: (c) => {
        outcome = { id: 'C', why: 'caught', by: c.fig };
      },
    });
    if (line) hud.sub(line[1], 3.4, line[0]);
  };

  // 집주인은 뛰지 않는다. 로비에서 기다렸다가 천천히 걸어온다
  let said = 0;
  let sayT = 0;
  let sit = 0;
  const TALK = ['밖에 나가면 뭐가 있나.', '보증금도 떼이고, 갈 데도 없지 않나.', '여기서는 자네 이름을 아무도 안 묻네.'];
  d.tick = (dt) => {
    if (outcome) return;
    if (phase === 'quiet') {
      // 경비실에 앉아 창밖을 본다. 고개를 들 때 빛이나 뜀박질을 들키면 끝이다
      sit += dt;
      const up = sit % 7 > 3.4;
      owner.lookTarget = up ? (player.zone === 'lobby' ? player.eye : { x: 2, y: 1.4, z: 2 }) : { x: 2, y: 0.75, z: 4.4 };
      if (player.zone === 'lobby') {
        field.noise ??= { v: 0 };
        if (player.flash) field.noise.v += dt * (up ? 1.5 : 0.9);
        if (player.running) field.noise.v += dt * 1.3;
        if (field.noise.v >= 1) chase(['off1', 'l1'], ['owner', '거기 누군가. …자네구먼.'], 0.7);
      }
      return;
    }
    if (phase !== 'chase' || player.zone !== 'lobby') return;
    owner.lookTarget = player.eye;
    const dx = player.pos.x - owner.pos.x;
    const dz = player.pos.z - owner.pos.z;
    const L = Math.hypot(dx, dz);
    owner.speed = 0.52;
    owner.pos.x += (dx / L) * owner.speed * dt;
    owner.pos.z += (dz / L) * owner.speed * dt;
    owner.faceTo(player.pos.x, player.pos.z);
    sayT -= dt;
    if (sayT <= 0 && said < TALK.length) {
      hud.sub(TALK[said++], 1.4, 'owner');
      sayT = 3;
    }
    if (L < 0.75) outcome = { id: 'C', why: 'grab', by: owner };
  };

  // ── 현관 ──
  let chainT = 0;
  const gate = {
    hint: '사슬을 푼다',
    keep: true,
    hold: () => (friends() ? 2.0 : phase === 'chase' ? 3.0 : phase === 'quiet' ? 3.6 : 4.4),
    tick: (dt, k) => {
      chainT -= dt;
      if (chainT <= 0) {
        chainT = 0.34;
        audio.play('chain', { pos: [0.1, 1, 2], n: 2, gain: 0.8 });
      }
      if (phase === 'quiet') {
        field.noise ??= { v: 0 };
        field.noise.v += dt * 0.9;
      } else if (phase === 'normal' && k > 0.35) chase(['u3', 'f1'], ['owner', '자네, 거기서 뭐 하나.'], 0.3);
    },
    run: () => {
      field.off('gate');
      outcome = { id: friends() || F.ledger ? 'B' : 'C', why: 'empty', out: true };
    },
  };

  // ── 지하에서 울리는 인터폰 ──
  const report = () => {
    field.on('phoneB1', {
      hint: '집주인에게 보고한다',
      run: () => d.bg(async () => {
        field.off('phoneB1');
        audio.stopRing('buzzer');
        map.b1PhoneMat.uniforms.uEmit.value.setScalar(0);
        audio.play('pickup');
        d.verdict = null;
        const r = await d.talk('report3');
        if (r === 'chase' || d.verdict === 'chase') return chase(['iron', 'b1sw'], null, 0.9);
        if (r === 'wait') return report();
        reported = true;
        task.call.done = true;
        if (d.verdict === 'A') {
          await d.wait(0.8);
          outcome = { id: 'A' };
          return;
        }
        quiet();
      }),
    });
  };
  d.judgeReport = async () => {
    const { dlg } = g;
    if (F.burned && F.locked) {
      d.verdict = 'A';
      await dlg.say('owner', F.ledgerRead ? '읽고도 태웠구먼. 다 알고 있네. 그게 더 낫지.' : '잘했네. 안 읽었겠지. 자네는 그럴 줄 알았네.');
      return dlg.say('owner', '올라오게. 월급을 줘야지.');
    }
    if (s.suspicion < 60) {
      d.verdict = 'quiet';
      await dlg.say('owner', '그래. 그런데 목소리가 떨리는구먼. 지하가 춥지.');
      return dlg.say('owner', '경비실에 내려와 앉아 있겠네. 천천히 올라오게.');
    }
    d.verdict = 'chase';
    await dlg.say('owner', '자네는 거짓말할 때 숨을 참는구먼.');
    return dlg.say('owner', '거기 있게. 사람을 보내지.');
  };
  const quiet = () => {
    phase = 'quiet';
    for (const k of ['burn', 'lock', 'call']) task[k].hidden = true;
    for (const id of ['furnace', 'iron']) field.off(id);
    task.out.hidden = false;
    owner.show(2.0, -0.33, 5.35, Math.PI);
    rig.get('lobby').gain = 0.55;
    hud.sub('집주인이 경비실에 앉아 있다. 로비에서는 손전등을 끄고 뛰지 않는다.', 5);
  };

  // ── 우편함 ──
  field.on('mailbox', {
    hint: '관리실 칸을 연다',
    run: () => d.bg(async () => {
      field.off('mailbox');
      audio.play('key');
      await d.talk('mailbox3');
      F.ledger = true;
      task.mail.done = true;
      for (const k of ['burn', 'lock', 'call', 'out']) task[k].hidden = false;
      if (!F.yunTaken) task.yun.hidden = false;
      field.on('gate', gate);
      report();
      below();
      if (!F.yunTaken) rescue();
      hud.sub('노란 줄은 집주인이 시킨 일이다. 붉은 줄은 아무도 시키지 않았다.', 4.5);
      // 너무 오래 걸리면 저쪽에서 먼저 묻는다
      await d.until(() => reported || phase !== 'normal' || (F.burned && F.locked), 200);
      if (reported || phase !== 'normal') return;
      await d.until(() => !g.dlg.active && !g.docs.active);
      audio.startRing('buzzer', 2.4, { pos: [6.9, -1.5, 1.85], gain: 1.3 });
      map.b1PhoneMat.uniforms.uEmit.value.setScalar(1);
    }),
  });

  // ── 202호 ──
  const rescue = () => {
    let t = 0;
    field.on('d202', {
      osd: 'CHAIN',
      hint: '열쇠로 사슬을 푼다',
      hold: 2.4,
      tick: (dt) => {
        t -= dt;
        if (t <= 0) {
          t = 0.4;
          audio.play('chain', { pos: [0.4, 4.2, 3], n: 2 });
        }
      },
      run: () => d.bg(async () => {
        field.off('d202');
        F.freed = true;
        task.yun.done = true;
        audio.play('unchain', { pos: [0.4, 4.2, 3] });
        map.props.lock202.visible = false;
        map.rig.get('room202').on = true;
        const f = g.fig('yun');
        f.show(0, 3, 3.9, Math.PI);
        await d.wait(0.5);
        map.setDoor('d202', 0.95);
        audio.play('creak', { pos: [0, 4.2, 3.1], dur: 0.8, f: 170 });
        await d.wait(0.7);
        pursuit.addFriend('yun', 0, 3, 3.7);
        await d.walk(f, [[0, 3, 3.0], [0, 3, 2.4]], 1.5);
        hud.sub('신발 신고 있었어요. 가요.', 1.8, 'yun');
        if (phase !== 'normal') return;
        await d.wait(2.2);
        audio.play('creak', { pos: [-7.4, 4.2, 2.25], dur: 1.4, f: 90, gain: 2 });
        await d.wait(0.9);
        chase(['f5', 'f5'], ['yun', '404호에서 나와요! 뛰어요!'], 0.6);
      }),
    });
  };

  // ── 소각로와 철문 ──
  const below = () => {
    const fire = rig.get('fire');
    field.on('furnace', {
      hint: '흰 봉투를 넣는다',
      run: () => d.bg(async () => {
        fire.on = true;
        audio.play('ignite', { pos: [6.1, -2, 6.2] });
        audio.loop('fire', 0.5, { pos: [6.1, -2.2, 6.2] });
        await d.talk('furnace3');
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
    field.on('iron', { hint: '열쇠를 꽂는다', run: () => d.bg(() => d.talk('iron3')) });
  };
  d.burnLedger = async () => {
    F.burned = true;
    F.ledger = false;
    d.rule(7, true);
    audio.play('burn', { pos: [6.1, -2, 6.2] });
    rig.get('fire').gain = 1.7;
    await d.wait(1.2);
    rig.get('fire').gain = 1;
  };
  d.lockIron = async () => {
    F.locked = true;
    d.rule(8, true);
    task.lock.done = true;
    field.off('iron');
    audio.play('key', { pos: [-3.4, -2, 5.6] });
    await d.wait(0.6);
    audio.play('ironClose', { pos: [-3.4, -2, 5.6], gain: 0.6 });
  };
  d.openIron = async () => {
    F.opened = true;
    s.rules[8] = false;
    task.lock.hidden = true;
    field.off('iron');
    audio.play('key', { pos: [-3.4, -2, 5.6] });
    await d.wait(0.7);
    audio.play('ironOpen', { pos: [-3.5, -2, 5.75] });
    map.setDoor('iron', 1);
    rig.get('altarL').on = rig.get('altarR').on = true;
    const held = [...(F.yunTaken ? ['yun'] : []), ...(F.ohIn ? ['oh'] : [])];
    if (held.length) d.bg(() => prison(held));
    else d.bg(service);
  };

  /** 창살 안에 갇힌 사람을 꺼낸다 */
  const prison = async (held) => {
    const cells = [[-8.35, 7.35], [-7.75, 7.6]];
    held.forEach((k, i) => {
      const f = g.fig(k);
      f.show(cells[i][0], -3, cells[i][1], 0).faceTo(-7.7, 5.5);
      f.lookTarget = player.eye;
    });
    await d.until(() => player.zone === 'altar');
    d.truth(1);
    hud.sub(held[0] === 'yun' ? '진짜 열었네. 잠그라고 했을 텐데.' : '관리원님! 여기요. 형은… 어제부터 말이 없어요.', 2.4, held[0]);
    await d.action('cell', { hint: '걸쇠를 벗긴다', hold: 1.6 });
    audio.play('unchain', { pos: [-7.7, -2, 6.7] });
    map.setDoor('cell', 1);
    await d.wait(0.5);
    held.forEach((k, i) => pursuit.addFriend(k, cells[i][0], -3, cells[i][1]));
    F.savedYun = held.includes('yun');
    F.savedOh = held.includes('oh');
    F.freed = true;
    await d.until(() => player.pos.x > -3.1 || phase !== 'normal');
    // 나갈 길은 하나뿐이다. 쫓는 쪽은 제단 안쪽과 두꺼비집 구석, 등 뒤에서만 나온다
    chase(['alt2', 'b1fuse'], ['owner', '열었구먼. 전임자도 그 문을 열었지.'], 1.4);
  };

  /** 갇힌 사람이 없으면, 안에 있는 것은 기도하던 사람들이다 */
  const service = async () => {
    const list = [[-6.8, 4.9], [-6.8, 5.75], [-5.95, 4.9], [-5.95, 5.75]].map(([x, z]) => {
      const f = g.fig('cult', true);
      f.steps = false;
      f.show(x, -3.52, z, -Math.PI / 2);
      return f;
    });
    audio.loop('mumble', 0.9, { pos: [-6.4, -2, 5.3], ref: 1.4 });
    await d.until(() => player.pos.x < -2.2 && map.doors.iron.open > 0.6);
    await d.wait(1.3);
    audio.loop('mumble', 0, { fade: 0.02 });
    await d.wait(0.9);
    for (const f of list) {
      f.lookTarget = player.eye;
      f.headSpeed = 16;
      f.faceTo(player.pos.x, player.pos.z);
    }
    audio.play('stinger', { gain: 0.6 });
    await d.wait(1.0);
    for (const f of list) {
      f.headSpeed = 5;
      f.hide();
    }
    d.truth(1);
    chase(['alt2', 'alt2'], ['owner', '열었구먼. 전임자도 그 문을 열었지.'], 1.6);
  };

  await d.until(() => outcome);
  d.tick = null;
  const o = outcome;
  if (o.out) {
    field.frozen = true;
    pursuit.on = false;
    audio.play('unchain', { pos: [0.1, 1, 2] });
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
  desk.reset();
  d.end(o.id, o.why);
  // 엔딩이 이 흐름을 끊고 이어받는다
  await d.until(() => false);
}

export const NIGHTS = {
  1: [welcome, parcel, noise, brother, room404, firstValve, settle],
  2: [secondNight, wrongName, crowd, saltBowl, plea, blackout, settle],
  3: [lastNight, badPolice, aboutYun, han, finale],
};
