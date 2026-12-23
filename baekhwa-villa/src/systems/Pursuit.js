import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** 쫓아오는 것마다 몸놀림이 다르다 */
const STYLE = {
  // 201호. 전속력으로 달려와 붙잡는다
  cha: { speed: 2.66, grab: 0.78, turn: 9 },
  // 401호. 발소리 없이, 화면이 끊기듯 한 뼘씩 당겨진다. 잡음이 먼저 온다
  thing: { speed: 1.92, grab: 0.84, turn: 40, hop: 0.16 },
};

/** 같은 층 바닥에 발을 붙인다 */
function ground(map, v, k = 0.35) {
  const f = map.floorAt(v.x, v.z, v.y);
  if (f) v.y += (f.y - v.y) * k;
}

/** 길을 찾아 쫓아오는 것 */
class Chaser {
  constructor(g, kind, at, o = {}) {
    this.g = g;
    this.kind = kind;
    this.style = STYLE[kind];
    this.fig = g.fig(kind);
    const p = typeof at === 'string' ? g.map.nav.nodes[at] : new THREE.Vector3(...at);
    this.fig.show(p.x, p.y, p.z, 0);
    this.fig.faceTo(g.player.pos.x, g.player.pos.z);
    this.fig.steps = false;
    this.fig.reach = true;
    this.route = [];
    this.speed = o.speed ?? this.style.speed;
    this.delay = o.delay ?? 1;
    this.think = 0;
    this.stepT = Math.random() * 0.3;
    this.voice = 0.8 + Math.random();
    this.acc = 0;
  }

  update(dt) {
    const g = this.g;
    const f = this.fig;
    const st = this.style;
    const p = g.player.pos;
    const { pos } = f;
    f.lookTarget = g.player.eye;
    const d = Math.hypot(p.x - pos.x, p.z - pos.z) + Math.abs(p.y - pos.y) * 1.6;
    this.dist = d;
    if (this.delay > 0) {
      this.delay -= dt;
      f.speed = 0;
      f.faceTo(p.x, p.z);
      return false;
    }
    const direct = d < 5 && Math.abs(p.y - pos.y) < 0.7 && !g.map.blocked({ x: pos.x, y: pos.y + 1.1, z: pos.z }, { x: p.x, y: p.y, z: p.z });
    this.think -= dt;
    if (!direct && (this.think <= 0 || !this.route.length)) {
      this.think = 0.45;
      this.route = g.map.path(this.route[0] ?? g.map.nearestNode(pos), g.map.nearestNode(p)).nodes;
    }
    let t;
    if (direct) {
      t = p;
      this.route = [];
    } else {
      t = g.map.nav.nodes[this.route[0]];
      if (t && Math.hypot(t.x - pos.x, t.z - pos.z) < 0.3) {
        this.route.shift();
        t = this.route[0] ? g.map.nav.nodes[this.route[0]] : p;
      }
    }
    t ??= p;

    // 401호의 것은 시간을 모았다가 한꺼번에 움직인다
    let step = dt;
    if (st.hop) {
      this.acc += dt;
      if (this.acc < st.hop) step = 0;
      else {
        step = this.acc;
        this.acc = 0;
      }
    }
    const dx = t.x - pos.x;
    const dz = t.z - pos.z;
    const L = Math.hypot(dx, dz) || 1;
    const v = this.speed * (d < 1.6 ? 0.92 : 1);
    pos.x += (dx / L) * Math.min(L, v * step);
    pos.z += (dz / L) * Math.min(L, v * step);
    ground(g.map, pos, st.hop ? 0.8 : 0.35);
    f.speed = v;
    f.group.rotation.y += wrap(Math.atan2(dx, dz) - f.group.rotation.y) * Math.min(1, dt * st.turn);
    this.noise(dt, d);
    return d < st.grab;
  }

  noise(dt, d) {
    const { audio, fx, map } = this.g;
    const { pos } = this.fig;
    const at = [pos.x, pos.y + 1.5, pos.z];
    this.stepT -= dt;
    this.voice -= dt;
    if (this.kind === 'thing') {
      const near = clamp(1 - d / 5, 0, 1);
      fx.static = Math.max(fx.static, near * 0.3);
      fx.glitch = Math.max(fx.glitch, near * 0.25);
      if (this.stepT <= 0) {
        this.stepT = 0.5 + Math.random() * 0.5;
        audio.play('static', { pos: at, dur: 0.2 + Math.random() * 0.2, gain: 0.9 });
      }
      if (this.voice <= 0) {
        this.voice = 2.4 + Math.random() * 1.4;
        audio.play('chant', { line: 0, pos: at, n: 4, rate: 0.62, from: Math.floor(Math.random() * 6), gain: 1.4 });
      }
      return;
    }
    if (this.stepT <= 0) {
      this.stepT = 0.34;
      audio.step(map.floorAt(pos.x, pos.z, pos.y)?.surface ?? 'concrete', { pos: [pos.x, pos.y + 0.1, pos.z], gain: 1.15 });
    }
    if (this.voice <= 0) {
      this.voice = 1.5 + Math.random() * 1.2;
      audio.play('chant', { line: 2, pos: at, n: 6, rate: 1.7, from: Math.floor(Math.random() * 8), gain: 1.5 });
    }
  }
}

/** 데리고 나오는 사람. 플레이어가 지나온 자리를 그대로 밟는다 */
class Companion {
  constructor(g, kind, index) {
    this.g = g;
    this.kind = kind;
    this.fig = g.fig(kind);
    this.back = 1.15 + index * 0.95;
    this.stepT = 0;
  }

  update(dt, trail) {
    const g = this.g;
    const f = this.fig;
    const pos = f.pos;
    let left = this.back;
    let t = null;
    for (let i = trail.length - 1; i > 0; i--) {
      const seg = trail[i].distanceTo(trail[i - 1]);
      if (seg >= left) {
        t = trail[i].clone().lerp(trail[i - 1], left / seg);
        break;
      }
      left -= seg;
    }
    if (!t) {
      f.speed = 0;
      return;
    }
    const dx = t.x - pos.x;
    const dz = t.z - pos.z;
    const L = Math.hypot(dx, dz);
    if (L < 0.12) {
      f.speed = 0;
      f.lookTarget = g.player.eye;
      return;
    }
    const v = clamp(L * 3.4, 1.2, 4.3);
    pos.x += (dx / L) * Math.min(L, v * dt);
    pos.z += (dz / L) * Math.min(L, v * dt);
    pos.y += (t.y - pos.y) * Math.min(1, dt * 9);
    f.speed = v;
    f.group.rotation.y += wrap(Math.atan2(dx, dz) - f.group.rotation.y) * Math.min(1, dt * 8);
    this.stepT -= dt * (v / 2.4);
    if (this.stepT <= 0) {
      this.stepT = 0.42;
      const s = g.map.floorAt(pos.x, pos.z, pos.y)?.surface ?? 'concrete';
      g.audio.step(s, { pos: [pos.x, pos.y + 0.1, pos.z], gain: 0.5 });
    }
  }
}

export class Pursuit {
  constructor(g) {
    this.g = g;
    this.reset();
  }

  reset() {
    this.chasers = [];
    this.friends = [];
    this.trail = [];
    this.on = false;
    this.onCaught = null;
  }

  start(onCaught) {
    for (const c of this.chasers) c.fig.hide();
    this.chasers = [];
    this.on = true;
    this.onCaught = onCaught;
    this.g.audio.loop('emergency', 0.82, { bus: this.g.audio.sfx });
  }

  /** at: 나타날 자리(길목 이름이나 좌표). 같은 것이 이미 쫓고 있으면 부르지 않는다 */
  add(kind, at, o) {
    if (!this.on || this.chasers.some((c) => c.kind === kind)) return;
    this.chasers.push(new Chaser(this.g, kind, at, o));
  }

  stop() {
    for (const c of this.chasers) {
      c.fig.reach = false;
      c.fig.hide();
    }
    this.chasers = [];
    this.on = false;
    this.g.audio.loop('emergency', 0);
    this.g.fx.danger = 0;
    this.g.audio.heart = 0;
    this.g.audio.setTension(0);
  }

  addFriend(kind, x, y, z) {
    const f = new Companion(this.g, kind, this.friends.length);
    f.fig.show(x, y, z, 0);
    f.fig.steps = false;
    f.fig.faceTo(this.g.player.pos.x, this.g.player.pos.z);
    this.friends.push(f);
    if (!this.trail.length) this.trail.push(new THREE.Vector3(x, y, z));
    return f;
  }

  has(kind) {
    return this.friends.some((f) => f.kind === kind);
  }

  get nearest() {
    return this.chasers.reduce((m, c) => Math.min(m, c.dist ?? 99), 99);
  }

  update(dt) {
    const g = this.g;
    if (this.friends.length) {
      const p = g.player.pos;
      const last = this.trail[this.trail.length - 1];
      if (!last || last.distanceTo(p) > 0.22) {
        this.trail.push(p.clone());
        if (this.trail.length > 60) this.trail.shift();
      }
      for (const f of this.friends) f.update(dt, this.trail);
    }
    if (!this.on) return;
    for (const c of this.chasers) {
      if (c.update(dt)) {
        this.on = false;
        this.onCaught?.(c);
        return;
      }
    }
    const k = 1 - clamp((this.nearest - 1) / 7, 0, 1);
    g.fx.danger = k * 0.7;
    g.audio.heart = 0.35 + k * 0.6;
    g.audio.setTension(0.25 + k * 0.6);
  }
}

/**
 * 숨죽여 보내기. 차병호가 정해진 길을 훑고 지나간다.
 * 손전등을 켜거나 발소리를 내면 고개가 돌아오고, 다 돌아오면 들킨다. 벽 뒤에서는 빛은 새지 않고 소리만 샌다.
 *   legs 의 to 지나갈 점들(함수면 플레이어 자리로 정한다)  v 걸음  wait 다 와서 머무는 시간
 *        peer 머무는 동안 이쪽을 본다  breath 숨소리  face 바라볼 곳  at·end 머물기 시작할 때와 끝날 때
 */
export class Patrol {
  constructor(g, o) {
    this.g = g;
    this.o = o;
    this.fig = g.fig('cha');
    this.fig.show(...o.from, 0);
    this.fig.steps = false;
    this.alert = 0;
    this.done = false;
    this.grace = o.grace ?? 3;
    this.stepT = 0;
    this.voice = 0.6;
    this.leg = -1;
    this.next();
  }

  next() {
    const leg = this.o.legs[++this.leg];
    if (!leg) return this.finish();
    this.staying = false;
    const arrive = () => {
      this.staying = true;
      this.t = 0;
      if (leg.face) this.fig.faceTo(...leg.face);
      leg.at?.();
      if (leg.breath) this.g.audio.play('breath', { pos: this.mouth, gain: 2, dur: 1.6, delay: 1 });
    };
    const to = typeof leg.to === 'function' ? leg.to(this.g.player.pos) : leg.to;
    if (to) this.fig.walk(to, leg.v ?? 0.85, arrive);
    else arrive();
  }

  get mouth() {
    const { pos } = this.fig;
    return [pos.x, pos.y + 1.5, pos.z];
  }

  update(dt) {
    if (this.done) return;
    const { g, fig: f } = this;
    const p = g.player;
    this.grace -= dt;
    const leg = this.o.legs[this.leg];
    if (this.staying) {
      this.t += dt;
      if (this.t > (leg.wait ?? 0)) {
        leg.end?.();
        this.next();
        if (this.done) return;
      }
    }
    this.stepT -= dt;
    if (f.speed > 0.1 && this.stepT <= 0) {
      this.stepT = 0.72;
      g.audio.step(g.map.floorAt(f.pos.x, f.pos.z, f.pos.y)?.surface ?? 'concrete', { pos: [f.pos.x, f.pos.y + 0.1, f.pos.z], gain: 1 });
    }
    this.voice -= dt;
    if (this.voice <= 0) {
      this.voice = 3.4;
      g.audio.play('chant', { line: this.o.line, pos: this.mouth, n: 7, rate: 1.05, from: Math.floor(Math.random() * 5), gain: 1.3 });
    }

    const d = Math.hypot(p.pos.x - f.pos.x, p.pos.z - f.pos.z);
    const level = Math.abs(p.pos.y - f.pos.y) < 1.2;
    const seen = level && !g.map.blocked({ x: f.pos.x, y: f.pos.y + 1.5, z: f.pos.z }, { x: p.pos.x, y: p.pos.y, z: p.pos.z });
    let add = 0;
    if (this.grace <= 0 && level) {
      const k = clamp(1.7 - d / 7, 0.35, 1.6);
      if (p.flash && seen) add += 1.1 * k;
      if (p.speed > 0.3) add += (p.speed > 2.4 ? 1.3 : 0.55) * k * (seen ? 1 : 0.25);
    }
    if (level && d < 0.8) add += 2.5;
    this.alert = clamp(this.alert + (add > 0 ? add * dt : -0.35 * dt), 0, 1);
    f.lookTarget = add > 0.4 || (this.staying && leg.peer && this.t > 0.7) ? p.eye : null;
    const near = level ? clamp(1 - d / 6, 0, 1) : 0;
    g.fx.danger = clamp(near * 0.4 + this.alert * 0.7, 0, 1);
    g.audio.heart = 0.3 + near * 0.35 + this.alert * 0.35;
    g.audio.setTension(this.alert);
    if (this.alert >= 1) {
      this.done = true;
      this.calm();
      this.o.onCaught?.(this);
    }
  }

  calm() {
    this.g.fx.danger = 0;
    this.g.audio.heart = 0;
    this.g.audio.setTension(0);
  }

  finish() {
    this.done = true;
    this.fig.hide();
    this.calm();
    this.o.onDone?.();
  }
}
