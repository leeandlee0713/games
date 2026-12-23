import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** 같은 층 바닥에 발을 붙인다 */
function ground(map, v) {
  const f = map.floorAt(v.x, v.z, v.y);
  if (f) v.y += (f.y - v.y) * 0.35;
}

/** 길을 찾아 쫓아오는 신도 */
class Chaser {
  constructor(g, node, speed, delay) {
    this.g = g;
    this.fig = g.fig('cult', true);
    const p = g.map.nav.nodes[node];
    this.fig.show(p.x, p.y, p.z, 0);
    this.node = node;
    this.route = [];
    this.speed = speed;
    this.delay = delay;
    this.think = 0;
    this.stepT = Math.random() * 0.3;
    this.voice = 1 + Math.random() * 2;
    this.fig.reach = true;
  }

  update(dt) {
    const g = this.g;
    const f = this.fig;
    const p = g.player.pos;
    f.lookTarget = g.player.eye;
    if (this.delay > 0) {
      this.delay -= dt;
      f.speed = 0;
      f.faceTo(p.x, p.z);
      return false;
    }
    const pos = f.pos;
    const d = Math.hypot(p.x - pos.x, p.z - pos.z) + Math.abs(p.y - pos.y) * 1.6;
    const direct = d < 5 && Math.abs(p.y - pos.y) < 0.7 && !g.map.blocked({ x: pos.x, y: pos.y + 1.1, z: pos.z }, { x: p.x, y: p.y, z: p.z });
    this.think -= dt;
    if (!direct && (this.think <= 0 || !this.route.length)) {
      this.think = 0.45;
      const from = this.route[0] ?? g.map.nearestNode(pos);
      const to = g.map.nearestNode(p);
      const r = g.map.path(from, to).nodes;
      this.route = r;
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
    if (!t) t = p;
    const dx = t.x - pos.x;
    const dz = t.z - pos.z;
    const L = Math.hypot(dx, dz) || 1;
    const v = this.speed * (d < 1.6 ? 0.92 : 1);
    pos.x += (dx / L) * Math.min(L, v * dt);
    pos.z += (dz / L) * Math.min(L, v * dt);
    ground(g.map, pos);
    f.speed = v;
    const want = Math.atan2(dx, dz);
    const da = Math.atan2(Math.sin(want - f.group.rotation.y), Math.cos(want - f.group.rotation.y));
    f.group.rotation.y += da * Math.min(1, dt * 9);

    this.stepT -= dt;
    if (this.stepT <= 0) {
      this.stepT = 0.34;
      const s = g.map.floorAt(pos.x, pos.z, pos.y)?.surface ?? 'concrete';
      g.audio.step(s, { pos: [pos.x, pos.y + 0.1, pos.z], gain: 1.1 });
    }
    this.voice -= dt;
    if (this.voice <= 0) {
      this.voice = 1.7 + Math.random() * 1.6;
      g.audio.play('chant', { pos: [pos.x, pos.y + 1.5, pos.z], n: 3, gap: 0.24, gain: 1.5 });
    }
    this.dist = d;
    return d < 0.78;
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
    const want = Math.atan2(dx, dz);
    const da = Math.atan2(Math.sin(want - f.group.rotation.y), Math.cos(want - f.group.rotation.y));
    f.group.rotation.y += da * Math.min(1, dt * 8);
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
    this.time = 0;
  }

  /** nodes: 신도가 나타날 자리 */
  start(nodes, o = {}) {
    const g = this.g;
    for (const c of this.chasers) c.fig.hide();
    this.chasers = nodes.map((n, i) => new Chaser(g, n, (o.speed ?? 2.65) - i * 0.12, (o.delay ?? 1) + i * 0.7));
    this.on = true;
    this.time = 0;
    this.onCaught = o.onCaught;
    g.audio.loop('emergency', 0.82, { bus: g.audio.sfx });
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
    f.fig.faceTo(this.g.player.pos.x, this.g.player.pos.z);
    this.friends.push(f);
    if (!this.trail.length) this.trail.push(new THREE.Vector3(x, y, z));
    return f;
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
    this.time += dt;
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
 * 2층 복도 숨기. 201호에서 나온 신도가 복도를 훑는다.
 * 손전등을 켜거나 발소리를 내면 고개가 돌아오고, 다 돌아오면 들킨다.
 */
export class Patrol {
  constructor(g, o = {}) {
    this.g = g;
    this.fig = g.fig('cult');
    this.alert = 0;
    this.done = false;
    this.onCaught = o.onCaught;
    this.onDone = o.onDone;
    this.t = 0;
    this.stage = 0;
    this.stepT = 0;
    this.grace = 2.4;
    this.voice = 2;
    g.map.setDoor('d201', 0.95);
    g.map.rig.get('room201').on = true;
    g.audio.play('creak', { pos: [3.05, 4.2, 1.4], dur: 1.3, f: 120, gain: 1.3 });
    this.fig.show(3.05, 3, 0.4, 0);
    this.fig.walk([[3.05, 3, 1.0], [3.05, 3, 2.1]], 0.75, () => {
      this.stage = 1;
      this.t = 0;
    });
  }

  update(dt) {
    if (this.done) return;
    const g = this.g;
    const p = g.player;
    const f = this.fig;
    this.t += dt;
    this.grace -= dt;
    if (this.stage === 1 && this.t > 1.2) {
      this.stage = 2;
      const px = clamp(p.pos.x + (p.pos.x < f.pos.x ? 1.35 : -1.35), -5.5, 5);
      f.walk([[px, 3, 1.95]], 0.72, () => {
        this.stage = 3;
        this.t = 0;
      });
    } else if (this.stage === 3) {
      f.lookTarget = this.t > 0.8 ? { x: p.eye.x, y: p.eye.y + 0.05, z: p.eye.z } : null;
      if (this.t > 1 && !this.said) {
        this.said = true;
        g.audio.play('breath', { pos: [f.pos.x, 4.5, f.pos.z], gain: 2, dur: 1.6 });
      }
      if (this.t > 4.4) {
        this.stage = 4;
        f.lookTarget = null;
        f.walk([[3.05, 3, 2.0], [3.05, 3, 0.4]], 0.95, () => this.finish());
      }
    }
    this.stepT -= dt;
    if (f.speed > 0.1 && this.stepT <= 0) {
      this.stepT = 0.72;
      g.audio.step('tile', { pos: [f.pos.x, 3.1, f.pos.z], gain: 1 });
    }
    this.voice -= dt;
    if (this.voice <= 0) {
      this.voice = 3;
      g.audio.play('chant', { pos: [f.pos.x, 4.5, f.pos.z], n: 3, gap: 0.5, whisper: this.stage === 3, gain: 1.2 });
    }

    const d = Math.hypot(p.pos.x - f.pos.x, p.pos.z - f.pos.z);
    let add = 0;
    if (this.grace <= 0) {
      if (p.flash) add += 1.1;
      if (p.speed > 0.3) add += p.speed > 2.4 ? 1.3 : 0.55;
      add *= clamp(1.7 - d / 7, 0.35, 1.6);
      if (d < 0.8) add += 2.5;
    }
    this.alert = clamp(this.alert + (add > 0 ? add * dt : -0.35 * dt), 0, 1);
    if (add > 0.4 && this.stage < 3) f.lookTarget = { x: p.eye.x, y: p.eye.y, z: p.eye.z };
    else if (this.stage < 3) f.lookTarget = null;
    const near = clamp(1 - d / 6, 0, 1);
    g.fx.danger = clamp(near * 0.4 + this.alert * 0.7, 0, 1);
    g.audio.heart = 0.3 + near * 0.35 + this.alert * 0.35;
    g.audio.setTension(this.alert);
    if (this.alert >= 1) {
      this.done = true;
      this.calm();
      this.onCaught?.(this);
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
    this.g.map.setDoor('d201', 0);
    this.g.audio.play('doorClose', { pos: [3.05, 4.2, 1.4], gain: 0.8, delay: 0.9 });
    this.g.map.rig.get('room201').on = false;
    this.calm();
    this.onDone?.();
  }
}
