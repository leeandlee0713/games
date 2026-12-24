import { Entity04, HIP, LAYER, handTo } from '../world/Entity04.js';
import { TRACK, TRAVEL } from '../world/SashWindow.js';
import { FarSighting } from './FarSighting.js';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, k) => a + (b - a) * k;
const mix = (a, b, k) => a.map((v, i) => lerp(v, b[i], k));
/** 숫자로 된 자세 값을 한꺼번에 섞는다 */
const blend = (a, b, k) => Object.fromEntries(Object.keys(a).map((n) => [n, lerp(a[n], b[n], k)]));

// ───────── 시간표 ─────────

export const PHASES = ['IDLE', 'ENTER_FROM_RIGHT', 'STARE_15S', 'OPEN_SINGLE_WINDOW_AND_TILT', 'STARE_10S', 'RETREAT_INSIDE', 'DONE'];
export const SECONDS = { ENTER_FROM_RIGHT: 3, STARE_15S: 15, OPEN_SINGLE_WINDOW_AND_TILT: 7.25, STARE_10S: 10, RETREAT_INSIDE: 5.5 };
/** 나타나기 전에 소리가 다 잦아드는 시간 */
const HUSH = 1.4;
/** 움직일 때만 이 빠르기로 끊어 그린다. 멈춰 서 있는 동안에는 아무것도 바뀌지 않는다 */
const FPS = 8;
const held = (t) => Math.floor(t * FPS + 1e-6) / FPS;

/** 언제 찾아오는가. 넷째 밤에는 반드시, 둘째 밤에는 절반쯤 */
const NIGHTS = { 2: { odds: 0.5, clock: 27 * 60 + 7 }, 4: { odds: 1, clock: 26 * 60 + 14 } };

// ───────── 자세 ─────────

/** 책상에 앉은 사람의 눈. 고개를 아무리 꺾어도 얼굴은 여기를 본다 */
const EYES = { x: 2.02, y: 1.3, z: 5.66 };
const AHEAD = 6;
const ANKLE = 0.09;
const HIPS = 0.108;
const STEP = 0.44;

/** 창문에 몸을 숙이고 고개를 왼쪽으로 꺾은 자세 */
const PEER = { x: 2.228, z: 3.45, hip: 0.84, lean: 0.38, roll: 0.75, nLean: 0.18, nRoll: 1.15, tilt: 1.0 };
/** 창문이 열린 뒤 상체를 조금 들이밀고 고개를 반대로 꺾은 자세 */
const LEAN = { x: 2.5, z: 3.15, hip: 0.88, lean: 0.96, roll: 0.19, nLean: 0.93, nRoll: 0.18, tilt: -0.72 };
const UPRIGHT = { hip: HIP, lean: 0.03, roll: 0, nLean: 0.06, nRoll: 0, tilt: 0 };

// 손바닥은 바깥 유리면에 붙는다
const PALM = [2.83, 1.265, TRACK.R - 0.041];
const SILL = [2.27, 1.004, 3.83];
const FLAT = handTo(1, [0.12, 1, 0], [0, 0, 1]);
const REST = handTo(1, [-0.08, 0, 1], [0, -1, 0]);
const DOWN = [0.4, -1, -0.3];

/** 걸은 거리 s 에서 한쪽 발의 자리. 앞뒤 거리와 든 높이 */
function gait(s, d) {
  const ph = (((s / (2 * STEP) + (d > 0 ? 0.5 : 0)) % 1) + 1) % 1;
  if (ph < 0.5) return [STEP * (0.5 - 2 * ph), 0];
  const w = (ph - 0.5) * 2;
  return [STEP * (w - 0.5), 0.08 * Math.sin(Math.PI * w)];
}

/** 몸이 (x, z)에서 yaw 를 보고 s 만큼 걸었을 때의 두 발 */
function feet(x, z, yaw, s, moving = 1) {
  const c = Math.cos(yaw);
  const n = Math.sin(yaw);
  const out = {};
  for (const [K, d] of [['L', 1], ['R', -1]]) {
    const [rel, up] = gait(s, d);
    const r = rel * moving;
    out[K] = [x + c * HIPS * d + n * r, ANKLE + up * moving, z - n * HIPS * d + c * r];
  }
  return out;
}

const eyes = (x, z, y, yaw, k) => {
  // 걸을 때는 가는 쪽을, 멈추면 책상을 본다
  const a = [x + Math.sin(yaw) * AHEAD, y, z + Math.cos(yaw) * AHEAD];
  const [ax, ay, az] = mix(a, [EYES.x, EYES.y, EYES.z], k);
  return { x: ax, y: ay, z: az };
};

/** 오른쪽 어둠에서 걸어와 창문 앞에 멈추고, 몸을 접어 얼굴을 내린다 */
function enter(t) {
  const walk = clamp(t / 1.75);
  const x = lerp(3.95, PEER.x, walk);
  const z = lerp(3.1, PEER.z, walk);
  const yaw = lerp(-Math.PI / 2, 0, smooth(1.5, 2.25, t));
  const fold = smooth(1.75, 2.75, t);
  const p = blend(UPRIGHT, PEER, fold);
  p.tilt = PEER.tilt * smooth(1.95, 2.9, t);
  const s = walk * 1.6;
  const reach = smooth(2.1, 2.95, t);
  return {
    pose: {
      ...p, x, z, yaw,
      sway: 0.018 * Math.sin((Math.PI * s) / STEP) * (1 - fold),
      aim: eyes(x, z, 2.2, yaw, smooth(1.6, 2.4, t)),
      feet: feet(x, z, yaw, s, 1 - smooth(1.5, 2.0, t)),
      L: reach > 0.02 ? { at: PALM, pole: DOWN, q: FLAT, shape: reach < 0.55 ? 'half' : 'flat', k: reach } : null,
    },
    glow: smooth(0.2, 1.2, t),
    open: 0,
  };
}

const PEERING = () => ({
  pose: { ...PEER, yaw: 0, aim: EYES, feet: feet(PEER.x, PEER.z, 0, 0, 0), L: { at: PALM, pole: DOWN, q: FLAT, shape: 'flat' } },
  glow: 1,
  open: 0,
});

/** 밀다가 한 번 걸리고, 다시 끝까지 민다 */
const push = (t) => 0.38 * smooth(0.4, 1.45, t) + 0.62 * smooth(1.7, 3.35, t);

/** 오른짝을 옆으로 밀어 열고, 상체를 들이민 다음, 고개를 반대로 천천히 꺾는다. 꺾는 사이에 다물었던 입이 소리 없이 벌어진다 */
function open(t) {
  const k = push(t);
  const lean = smooth(3.8, 5.0, t);
  const turn = smooth(4.9, 7.1, t);
  const p = blend(PEER, LEAN, lean);
  p.tilt = lerp(PEER.tilt, LEAN.tilt, turn);
  p.nRoll = lerp(PEER.nRoll, LEAN.nRoll, turn);
  const at = [PALM[0] - TRAVEL * k, PALM[1], PALM[2]];
  const off = smooth(3.75, 4.75, t);
  return {
    pose: {
      ...p, yaw: 0, aim: EYES,
      feet: feet(PEER.x, PEER.z, 0, 0, 0),
      L: { at: mix(at, SILL, off), pole: DOWN, q: FLAT.clone().slerp(REST, off), shape: off < 0.25 ? 'flat' : off < 0.8 ? 'half' : 'rest' },
    },
    glow: 1,
    open: k,
    mouth: smooth(5.2, 6.8, t),
  };
}

const LEANING = () => ({
  pose: { ...LEAN, yaw: 0, aim: EYES, feet: feet(PEER.x, PEER.z, 0, 0, 0), L: { at: SILL, pole: DOWN, q: REST, shape: 'rest' } },
  glow: 1,
  open: 1,
  mouth: 1,
});

/** 얼굴은 끝까지 이쪽을 보면서 뒤로 물러나, 건물 안쪽 어둠으로 걸어 들어간다 */
function retreat(t) {
  const back = clamp((t - 0.6) / 2.3);
  const away = clamp((t - 3.1) / 2.4);
  const yaw = lerp(0, Math.PI / 2, smooth(2.7, 3.6, t));
  const x = lerp(lerp(LEAN.x, 2.55, back), 5.0, away);
  const z = lerp(lerp(LEAN.z, 1.95, back), 1.45, away);
  const rise = smooth(1.0, 3.0, t);
  const p = blend(LEAN, { ...UPRIGHT, hip: HIP - 0.16, lean: 0.24, nLean: 0.34, tilt: LEAN.tilt * 0.45, nRoll: -0.1 }, rise);
  const s = back * -1.15 + away * 2.5;
  const off = smooth(0.2, 1.1, t);
  return {
    pose: {
      ...p, x, z, yaw,
      // 몸이 돌아선 뒤에도 고개만은 책상 쪽을 놓지 않다가 마지막에 돌린다
      aim: eyes(x, z, 2.2, yaw, 1 - smooth(4.6, 5.3, t)),
      feet: feet(x, z, yaw, s, Math.max(clamp((t - 0.6) / 0.3) * (1 - clamp((t - 2.6) / 0.3)), clamp((t - 3.1) / 0.3))),
      L: off < 1 ? { at: SILL, pole: DOWN, q: REST, shape: off < 0.5 ? 'rest' : 'half', k: 1 - off } : null,
    },
    // 물러서도 살빛은 어둠 속에 희끄무레하게 남아 있다가, 돌아서서 걸어가며 얼굴과 몸이 함께 꺼진다
    glow: (1 + 0.6 * smooth(0.8, 2.6, t)) * (1 - smooth(3.8, 5.3, t)),
    open: 1,
    mouth: 1,
  };
}

const POSES = { ENTER_FROM_RIGHT: (t) => enter(held(t)), STARE_15S: PEERING, OPEN_SINGLE_WINDOW_AND_TILT: (t) => open(held(t)), STARE_10S: LEANING, RETREAT_INSIDE: (t) => retreat(held(t)) };

/**
 * 심야 관리사무소 유리창에 찾아오는 무음 이벤트.
 * 아무것도 해치지 않는다: 의심도, 게임오버, 충돌, 추격 어디에도 손대지 않고, 유리 밖에서 보기만 한다.
 * 그동안 시나리오의 시계(Flow)는 멈춰 있어 전화나 팩스가 끼어들지 않는다. 책상 일은 그대로 할 수 있다.
 */
export class SilentVisit {
  constructor(g) {
    this.g = g;
    this.man = new Entity04(g.scene, g.T);
    // 이 몸은 사람의 눈으로만 보인다. CCTV 카메라에는 이 레이어를 켜지 않는다
    for (const c of [g.desk.cam, g.player.cam]) c.layers.enable(LAYER);
    // 책상 쪽 불빛이 유리를 넘어 이 몸에만 닿는다. 등 뒤의 로비까지는 가지 않는다
    this.lit = g.map.rig.add({ name: 'visit', pos: [2.1, 1.5, 5.0], color: [0.92, 0.86, 0.74], range: 3.3, min: [0.3, -0.1, 1.4], max: [4.5, 2.5, 4.03], mains: false, on: false, gain: 1 });
    this.debug = import.meta.env.DEV || new URLSearchParams(location.search).has('debug');
    this.env = { cam: 0, dark: 0 };
    this.state = 'IDLE';
    this.far = new FarSighting(g, this.man);
    this.reset();
  }

  /** 하루를 새로 시작할 때. 지도는 이미 제자리로 돌아와 있다 */
  reset() {
    this.lobby = null;
    this.stop();
    this.far.reset();
    this.state = 'IDLE';
    this.t = 0;
  }

  /** 하던 것을 그 자리에서 거두고 소리와 화면을 되돌린다 */
  stop() {
    const { g } = this;
    this.man.hide();
    this.armed = 0;
    this.state = this.state === 'IDLE' ? 'IDLE' : 'DONE';
    this.env.cam = this.env.dark = 0;
    this.lens(0);
    this.light(0);
    this.quiet(false, 0.08);
  }

  /** 이벤트가 진행 중인가. 이 동안 시나리오는 멈춘다 */
  get holding() {
    return this.armed > 0 || (this.state !== 'IDLE' && this.state !== 'DONE');
  }

  // ───────── 발동 ─────────

  /** 근무 끝 무렵, 책상이 조용할 때. Nights.js 의 하루 마무리에서 부른다 */
  async lateNight(d) {
    const { g } = this;
    const plan = NIGHTS[d.s.day];
    const key = `visit${d.s.day}`;
    if (!plan || d.s.f[key] || Math.random() >= plan.odds) return;
    await d.clockTo(plan.clock, 5.5);
    if (!(await d.until(() => this.free, 60))) return;
    d.s.f[key] = true;
    this.start();
    await d.until(() => !this.holding);
    // 열린 창문과 빈 로비를 CCTV 로 확인해 볼 틈
    await d.wait(9);
    await d.until(() => !g.desk.cctv && !g.docs.active, 17);
  }

  /** 책상이 비어 있고 부르는 데가 없는가 */
  get free() {
    const { g } = this;
    const k = g.desk;
    return g.mode === 'desk' && !g.menu.active && !g.docs.active && !g.dlg.active && !k.cctv && !k.paper && !k.incoming && !k.fax && !g.hud.slips.length && !Object.keys(g.audio.rings).length && k.calm > 0.8;
  }

  start() {
    const { g } = this;
    g.map.sash.reset();
    this.state = 'IDLE';
    this.t = 0;
    this.armed = HUSH;
    const l = g.map.rig.get('lobby');
    this.lobby ??= { mode: l.mode, gain: l.gain };
    this.quiet(true, HUSH - 0.1);
  }

  // ───────── 한 프레임 ─────────

  update(dt) {
    const { g } = this;
    if (this.debug) this.keys();
    // 책상을 떠나거나 엔딩으로 넘어가면 붙잡아 둔 시나리오를 바로 놓아준다
    if (this.holding && (g.mode !== 'desk' || g.next || g.queued || g.desk.exit?.go)) this.stop();
    if (this.holding) {
      if (this.armed > 0) {
        this.armed -= dt;
        if (this.armed <= 0) this.go('ENTER_FROM_RIGHT', -this.armed);
      } else {
        this.t += dt;
        while (this.holding && this.t >= SECONDS[this.state]) this.go(PHASES[PHASES.indexOf(this.state) + 1], this.t - SECONDS[this.state]);
      }
      if (this.state !== 'DONE' && this.armed <= 0) this.act();
    }
    this.surround(dt);
    this.far.update(dt);
  }

  go(state, t = 0) {
    this.state = state;
    this.t = t;
    this.armed = 0;
    if (state === 'ENTER_FROM_RIGHT') this.man.show();
    if (state === 'OPEN_SINGLE_WINDOW_AND_TILT') this.scrapes = [0.45, 1.05, 1.8, 2.5, 3.1];
    if (state === 'DONE') {
      this.man.hide();
      this.quiet(false, 3.8);
    }
  }

  act() {
    const { pose, glow, open, mouth } = POSES[this.state](this.t);
    this.man.pose(pose);
    this.man.glow = glow;
    this.man.mouth = mouth ?? 0;
    this.g.map.sash.slide(TRAVEL * open);
    if (this.state === 'OPEN_SINGLE_WINDOW_AND_TILT') while (this.scrapes.length && this.t >= this.scrapes[0]) this.scrape(this.scrapes.shift());
  }

  // ───────── 둘레: 소리, 빛, 눈 ─────────

  /** 모든 소리를 죽인다. 메뉴와 문서를 넘기는 소리만 남는다 */
  quiet(on, sec) {
    const { audio } = this.g;
    if (!on === !this.hushed || !audio.ready) return;
    this.hushed = on;
    for (const [n, v] of [['amb', 0.85], ['sfx', 0.9], ['musBus', 0.55], ['revIn', 1]]) audio.ramp(audio[n].gain, on ? 0 : v, sec);
  }

  /** 틀에 쓸리는 아주 작고 짧은 소리 하나 */
  scrape(at) {
    const { audio } = this.g;
    if (!audio.ready) return;
    const g = audio.out({ bus: audio.master, gain: 0.035, pan: 0.3 });
    const t = audio.t + 0.01;
    const n = 2 + Math.round(at);
    for (let i = 0; i < n; i++) audio.hit(g, t + i * 0.07, 0.09, { f: 1400 - i * 90, to: 900, q: 1.6, g: 0.5, a: 0.02 });
  }

  /** 로비 형광등은 거의 꺼지고, 창문 앞에 선 몸에만 책상 불빛이 닿는다. 눈은 창문 쪽으로 천천히 당겨진다 */
  surround(dt) {
    const { g, env } = this;
    const on = this.holding ? 1 : 0;
    const toward = (v, to, up, down) => (v < to ? Math.min(to, v + dt / up) : Math.max(to, v - dt / down));
    env.dark = toward(env.dark, on, 1.2, 3.2);
    env.cam = toward(env.cam, this.holding && this.armed <= 0 ? 1 : 0, 2.6, 2.6);
    if (env.dark > 0 || this.lobby) this.light(env.dark);
    if (env.cam > 0 || this.lensed) this.lens(smooth(0, 1, env.cam));
  }

  light(k) {
    const l = this.g.map.rig.get('lobby');
    if (this.lobby) {
      const b = this.lobby;
      l.mode = k > 0.02 ? 'steady' : b.mode;
      l.gain = b.gain * lerp(1, 0.035, k);
      if (k <= 0) this.lobby = null;
    }
    const at = { ENTER_FROM_RIGHT: smooth(0.6, 2.2, this.t), RETREAT_INSIDE: 1 - smooth(0.6, 3.4, this.t) }[this.state] ?? 1;
    this.lit.on = this.holding && this.armed <= 0 && at > 0;
    this.lit.gain = at * k;
  }

  lens(k) {
    const c = this.g.desk.cam;
    c.fov = lerp(60, 50, k);
    c.rotation.x += 0.118 * k;
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    this.lensed = k > 0;
  }

  // ───────── 개발용 단축키 ─────────

  /** F8: 창문 이벤트를 바로 시작한다. F9: 다음에 2층 복도가 보일 때 반드시 서 있게 한다 */
  keys() {
    const { g } = this;
    if (!g.s) return;
    if (g.input.eat('F9')) this.far.force = true;
    if (!g.input.eat('F8') || g.mode !== 'desk' || g.desk.paper) return;
    if (g.docs.active) g.docs.close();
    g.desk.closeCCTV();
    if (this.holding) this.stop();
    this.start();
  }
}
