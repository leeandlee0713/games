import * as THREE from 'three';
import { clamp, damp, lerp } from '../engine/math.js';
import { env } from '../world/Env.js';
import { land } from '../world/Land.js';

const UP = new THREE.Vector3(0, 1, 0);
export const io = (t) => t * t * (3 - 2 * t);
const soft = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** 여러 자리를 부드럽게 잇는다 */
function along(p, t, out) {
  const n = p.length - 1;
  if (n < 1) return out.set(...p[0]);
  const f = clamp(t) * n;
  const i = Math.min(n - 1, Math.floor(f));
  const u = f - i;
  const g = (k) => p[Math.min(n, Math.max(0, k))];
  const v = [0, 1, 2].map((a) => {
    const [p0, p1, p2, p3] = [g(i - 1)[a], g(i)[a], g(i + 1)[a], g(i + 2)[a]];
    if (n === 1) return lerp(p1, p2, u);
    return 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (3 * p1 - p0 - 3 * p2 + p3) * u * u * u);
  });
  return out.set(...v);
}

/**
 * 카메라 연출. 장면마다 카메라가 지나는 자리와 바라보는 곳을 적어 두고 차례로 돌린다.
 * 장면: { sec, pos, look, fov, roll, abs(해발 높이로 적었는가), hour, text, from, to, fade:[들머리, 끝], ease, on() }
 */
export class Film {
  constructor(game, ui) {
    this.game = game;
    this.ui = ui;
    this.view = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 50, bar: 0.1, expo: 1, focus: new THREE.Vector3() };
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.e = new THREE.Euler(0, 0, 0, 'YXZ');
    this.shots = null;
    this.t = 0;
    this.clock = 0;
  }

  get on() {
    return !!this.shots;
  }

  /** 땅에서 잰 높이를 해발로 바꿔 둔다 */
  static fix(s) {
    if (s.ready || s.abs) return s;
    for (const k of ['pos', 'look']) s[k] = s[k]?.map(([x, y, z]) => [x, land.height(x, z) + y, z]);
    s.ready = true;
    return s;
  }

  play(shots, done) {
    this.shots = shots.map(Film.fix);
    this.i = -1;
    this.done = done;
    this.cut();
  }

  cut() {
    this.i++;
    this.t = 0;
    const s = this.shots[this.i];
    this.ui.caption(null);
    if (!s) {
      const { done } = this;
      this.shots = null;
      done?.();
      return;
    }
    if (s.hour != null) this.hour(s.hour);
    s.on?.();
    if (s.join) this.a = { pos: this.view.pos.clone(), quat: this.view.quat.clone(), fov: this.view.fov, bar: this.view.bar };
    this.game.view = this.view;
    this.place(0);
  }

  /** 해를 곧장 그 시각으로 옮긴다 */
  hour(h) {
    env.hour = h;
    env.update(0);
    this.game.shade.now();
    this.game.people.settle();
  }

  skip() {
    if (!this.shots) return;
    const { done } = this;
    this.shots = null;
    this.ui.caption(null);
    done?.();
  }

  update(dt) {
    if (!this.shots) return;
    this.clock += dt;
    this.t += dt;
    const s = this.shots[this.i];
    if (s.text) this.ui.caption(this.t > (s.from ?? 0.8) && this.t < (s.to ?? s.sec - 0.7) ? s.text : null);
    if (this.t >= s.sec && !s.loop) {
      this.cut();
      return;
    }
    this.place(s.loop ? (this.t % s.sec) / s.sec : this.t / s.sec);
  }

  place(u) {
    const s = this.shots[this.i];
    const { view, game } = this;
    const { fx } = game;
    if (s.join) {
      // 지금 화면에서 전령의 눈으로 이어진다
      const k = soft(clamp(u));
      const { rig } = game;
      view.pos.lerpVectors(this.a.pos, rig.pos, k);
      const g = land.height(view.pos.x, view.pos.z) + 0.5;
      if (view.pos.y < g) view.pos.y = g;
      view.quat.slerpQuaternions(this.a.quat, rig.quat, k);
      view.fov = lerp(this.a.fov, rig.fov, k);
      view.bar = lerp(this.a.bar, 0, k);
      view.focus.copy(game.pl.p);
      view.expo = lerp(1, rig.expo, k);
      fx.fade = Math.max(0, fx.fade - 0.05);
      return;
    }
    const k = (s.ease ?? io)(clamp(u));
    along(s.pos, k, view.pos);
    along(s.look, k, view.focus);
    // 손에 든 카메라처럼 아주 조금 흔들린다
    const t = this.clock;
    const w = s.shake ?? 0.0016;
    this.m.lookAt(view.pos, view.focus, UP);
    view.quat.setFromRotationMatrix(this.m);
    this.e.set((Math.sin(t * 0.9) + Math.sin(t * 2.3 + 1) * 0.4) * w, (Math.sin(t * 0.7 + 2) + Math.sin(t * 1.9) * 0.4) * w, lerp(s.roll?.[0] ?? 0, s.roll?.[1] ?? 0, k) + Math.sin(t * 0.6) * w * 0.7);
    view.quat.multiply(this.q.setFromEuler(this.e));
    view.fov = lerp(s.fov?.[0] ?? 45, s.fov?.[1] ?? s.fov?.[0] ?? 45, k);
    view.bar = s.bar ?? 0.12;
    view.expo = s.expo ?? 1;
    const [a = 0, b = 0] = s.fade ?? [];
    const left = s.sec - this.t;
    fx.fade = Math.max(a && !s.loop ? clamp(1 - this.t / a) : a ? clamp(1 - this.t / a) : 0, b && !s.loop ? clamp(1 - left / b) : 0);
  }
}

/** 여는 이야기 */
export const opening = (game) => {
  const lip = [205, -116.6];
  return [
    { sec: 8.5, abs: true, hour: 16.3, pos: [[-1240, 1168, 1930], [-1480, 1128, 1985]], look: [[-6100, 1430, 3100], [-6100, 1540, 3100]], fov: [41, 36], shake: 0.0008, fade: [2.2, 0.5], text: '천하의 절반이 그 이름을 두려워하던 때가 있었다.', from: 2.2, on: () => { game.hidden = true; } },
    { sec: 4.4, hour: 15.9, pos: [[190.4, 5.0, -177.6], [189.8, 5.3, -177.0]], look: [[187, 6.0, -174.2], [186.8, 6.1, -174.2]], fov: [44, 40], fade: [0.3, 0], text: '십 년 전 겨울, 마교는 하룻밤에 무너졌다.', from: 0.7, to: 9 },
    { sec: 5.2, pos: [[287.4, 5.8, -256.4], [285.6, 2.0, -257.6]], look: [[283.4, 7.2, -268], [282.8, 2.2, -266]], fov: [58, 50], fade: [0, 0.4], text: '십 년 전 겨울, 마교는 하룻밤에 무너졌다.', from: 0, to: 3.2 },
    { sec: 6.2, pos: [[205.6, 1.35, -200.4], [200.2, 1.3, -200.9]], look: [[200.6, 1.15, -204.4], [197.4, 1.0, -206.6]], fov: [42, 40], fade: [0.4, 0.4], text: '살아남은 사람은 쉰 명.', from: 1.2 },
    { sec: 7.4, pos: [[463.5, 1.0, -249.5], [466.5, 2.4, -252.5]], look: [[475, 6.2, -262], [476, 7.6, -262]], fov: [46, 42], fade: [0.4, 0.4], text: '무림맹은 하나뿐인 산길을 막고, 해마다 그 수가 줄었는지 세러 온다.', from: 0.9 },
    {
      sec: 9.6, hour: 16.2, abs: true, shake: 0.002,
      pos: [[207.6, 1216.5, -126.6], [207.0, 1216.7, -120.6], [206.6, 1216.9, -114.6], [205.6, 1217.6, -106.4]],
      look: [[203.6, 1216.0, -112], [203.2, 1214.8, -104], [203.0, 1203, -100], [196, 1110, -78]],
      fov: [48, 66], fade: [0.6, 0.9], text: '산길은 막혔다. 절벽은 막지 않았다.', from: 2.0, to: 8.4,
      on: () => { game.hidden = false; game.place(lip[0], lip[1], Math.PI); game.rig.yaw = Math.PI; },
    },
  ];
};

/** 둘러볼 만한 자리들 */
export const VISTAS = [
  { id: 'lip', name: '하늘 벼랑', line: '길이 끝나는 곳이 아니라 시작하는 곳.', x: 205, z: -119, r: 11, y: 1214 },
  { id: 'hall', name: '무너진 천마전', line: '지붕은 내려앉고 불씨 하나가 남았다.', x: 286, z: -265, r: 19, y: 1237 },
  { id: 'grave', name: '이름 없는 무덤', line: '팻말은 비어 있다. 이름은 묵노인이 다 외운다.', x: 82, z: -174, r: 22, y: 1203 },
  { id: 'gate', name: '꺾인 산문', line: '세상으로 이어진 하나뿐인 길. 창 두 자루가 막고 섰다.', x: 334, z: -218, r: 11, y: 1219 },
  { id: 'camp', name: '무림맹 초소', line: '겨울마다 머릿수를 세어 장부에 적는다.', x: 486, z: -252, r: 20, y: 1252 },
  { id: 'peak', name: '천마봉', line: '교주가 해마다 첫눈을 맞던 자리. 산이 모두 발아래에 있다.', x: 724, z: -796, r: 26, y: 1657 },
  { id: 'shadow', name: '무영봉', line: '그림자조차 발붙이지 못한다는 벽의 꼭대기.', x: -1240, z: -412, r: 26, y: 1478 },
  { id: 'edge', name: '칼등', line: '왼쪽도 오른쪽도 구름까지 빈 하늘이다.', x: -339, z: -552, r: 24, y: 1243 },
  { id: 'wood', name: '구름 밑 솔숲', line: '구름이 지붕이 되어, 여기서는 눈이 곧게 내린다.', x: 70, z: 600, r: 70, y: 262 },
  { id: 'lake', name: '거울못', line: '얼음 아래로 물 흐르는 소리가 난다.', x: 0, z: 990, r: 120, y: 92 },
];

/** 지도에서 갈 수 있는 곳 */
export const PLACES = [
  { id: 'yard', name: '마교 마을', note: '무너진 산문 안쪽, 마흔아홉 사람의 움막.', x: 199, z: -190, yaw: 0.2 },
  { id: 'goat', name: '산양길', note: '마을 벼랑에서 곧장 거울못까지. 낙차 1,120m.', x: 205, z: -124, yaw: Math.PI, run: true },
  { id: 'blade', name: '칼등능선', note: '칼날 같은 마루를 타고 내려가는 가장 긴 길. 낙차 1,270m.', run: true },
  { id: 'wall', name: '천길벽', note: '무영봉 서쪽 벽. 발 디딜 곳보다 허공이 더 많다. 낙차 1,310m.', x: -1172.4, z: -403, yaw: 2.72, run: true },
  { id: 'peak', name: '천마봉', note: '이 산에서 가장 높은 자리. 해발 1,657m.', x: 724, z: -796, yaw: 2.4 },
  { id: 'lake', name: '거울못', note: '구름바다 아래 얼어붙은 못.', x: 10, z: 930, yaw: Math.PI },
];

/** 가만히 앉아 바라볼 때의 카메라. 등 뒤에서 천천히 돈다 */
export class Gaze {
  constructor() {
    this.view = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 46, bar: 0.1, expo: 1, focus: new THREE.Vector3() };
    this.m = new THREE.Matrix4();
    this.t = 0;
  }

  begin(game) {
    this.t = 0;
    this.yaw = game.rig.yaw;
    this.k = 0;
    this.a = { pos: game.rig.pos.clone(), quat: game.rig.quat.clone(), fov: game.rig.fov };
    this.h = game.pl.p.y;
  }

  update(dt, game) {
    this.t += dt;
    const { view, a } = this;
    const p = game.pl.p;
    const w = this.yaw + 0.5 + Math.sin(this.t * 0.055) * 0.7;
    const d = 6.4 + Math.sin(this.t * 0.04) * 1.5;
    const to = new THREE.Vector3(p.x + Math.sin(w) * d, 0, p.z + Math.cos(w) * d);
    to.y = Math.max(land.height(to.x, to.z) + 0.7, p.y + 1.5 + Math.sin(this.t * 0.05) * 0.6);
    // 사람을 가운데 두지 않고 산을 넓게 담는다
    view.focus.set(p.x - Math.sin(w) * 9 + Math.cos(w) * 2.4, p.y + 1.9, p.z - Math.cos(w) * 9 - Math.sin(w) * 2.4);
    this.m.lookAt(to, view.focus, UP);
    const q = new THREE.Quaternion().setFromRotationMatrix(this.m);
    this.k += (1 - this.k) * damp(1.5, dt);
    view.pos.lerpVectors(a.pos, to, this.k);
    view.quat.slerpQuaternions(a.quat, q, this.k);
    view.fov = lerp(a.fov, 46, this.k);
    view.focus.copy(p);
    return view;
  }
}
