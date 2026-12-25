import * as THREE from 'three';
import { clamp, damp, lerp, rng, smooth } from '../engine/math.js';
import { land } from '../world/Land.js';

const v3 = () => new THREE.Vector3();

/** 출렁이는 용수철 하나 */
class Spring {
  constructor(k, c) {
    this.k = k;
    this.c = c;
    this.x = 0;
    this.v = 0;
  }

  step(dt, to = 0) {
    const n = Math.max(1, Math.ceil(dt * 120));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += ((to - this.x) * this.k - this.v * this.c) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

/**
 * 눈. 1인칭과 3인칭을 오간다.
 * 비탈을 달려 내려가면 시선이 저절로 비탈 아래를 향하고, 빨라질수록 시야가 넓게 휜다.
 */
export class Rig {
  constructor(cfg) {
    this.cfg = cfg;
    this.yaw = 0;
    this.pitch = -0.06;
    this.third = 0;
    this.wantThird = !!cfg.third;
    this.solids = null;
    this.assist = 0;
    this.idle = 0;
    this.feet = 0;
    this.up = new Spring(190, 15);
    this.nod = new Spring(150, 14);
    this.tilt = new Spring(90, 11);
    this.trauma = 0;
    this.eyeH = 1.56;
    this.roll = 0;
    this.fov = cfg.fov;
    this.arm = 5;
    this.over = 0;
    this.k = 0;
    this.pos = v3();
    this.quat = new THREE.Quaternion();
    this.world = new THREE.Matrix4();
    this.van = new THREE.Vector2(0.5, 0.5);
    this.dYaw = 0;
    this.dPitch = 0;
    this.dip = 0;
    this.expo = 1;
    this.lit = 1;
    this.tick = 0;
    this.r = rng(8);
    this.t = 0;
    this.e = new THREE.Euler(0, 0, 0, 'YXZ');
    this.a = v3();
    this.b = v3();
    this.c = v3();
    this.one = new THREE.Vector3(1, 1, 1);
  }

  look(dx, dy) {
    const s = 0.0021 * this.cfg.sens;
    this.dYaw = -dx * s;
    this.dPitch = -dy * s * (this.cfg.flip ? -1 : 1);
    this.yaw += this.dYaw;
    this.pitch = clamp(this.pitch + this.dPitch, -1.4 - this.assist, 1.3);
    if (Math.abs(dy) > 1) this.idle = 0;
  }

  /** 딛거나 떨어졌을 때의 충격 */
  hit(power, foot) {
    const s = this.cfg.shake;
    const p = Math.min(power, 32);
    this.up.v -= p * 0.1 * lerp(0.45, 1, s);
    this.nod.v -= p * 0.021 * lerp(0.3, 1, s);
    this.tilt.v += foot * (0.18 + p * 0.022) * s;
    this.trauma = Math.min(1, this.trauma + Math.max(0, p - 7) * 0.026 * s);
  }

  kick(p, foot) {
    this.nod.v += p * this.cfg.shake;
    this.tilt.v -= foot * p * 0.5 * this.cfg.shake;
  }

  snapTo(pl) {
    this.feet = pl.p.y;
    this.third = this.wantThird ? 1 : 0;
    this.assist = 0;
  }

  update(dt, pl, sun) {
    this.t += dt;
    const { cfg } = this;
    const sp = pl.speed;
    // 눈높이는 잔굴곡을 고르게 지우되, 빠르게 떨어질 때 뒤처지지 않는다
    this.feet += pl.v.y * dt;
    this.feet += (pl.p.y - this.feet) * damp(pl.ground ? 17 : 40, dt);
    if (Math.abs(this.feet - pl.p.y) > 1.6) this.feet = pl.p.y + Math.sign(this.feet - pl.p.y) * 1.6;

    this.k += (smooth(12, 44, sp) - this.k) * damp(3.2, dt);
    const { k } = this;

    // 비탈 아래로 시선이 따라간다
    this.idle += dt;
    const hs = Math.hypot(pl.v.x, pl.v.z);
    const down = clamp(pl.slope, 0, 1.25) * smooth(7, 15, sp);
    const share = lerp(0.6, 0.86, this.third);
    const up = pl.mode === 'wall' ? 0.42 : 0;
    this.assist += ((up - down * share) * cfg.assist - this.assist) * damp(pl.ground ? 3.4 : 2.4, dt);
    if (sp > 12 && this.idle > 1.1) this.pitch += (-0.02 - this.pitch) * damp(0.9, dt);

    this.dip = this.up.step(dt);
    const nod = this.nod.step(dt);
    const tilt = this.tilt.step(dt);
    this.trauma = Math.max(0, this.trauma - dt * 1.7);
    const T = this.trauma ** 2 * 0.05 + k * k * 0.0045 * cfg.shake;
    const n = (f, o) => Math.sin(this.t * f + o) * 0.6 + Math.sin(this.t * f * 1.83 + o * 2.7) * 0.4;
    const lean = clamp(-(pl.turnRate ?? 0) * Math.min(1, sp / 24) * 0.075, -0.24, 0.24) * lerp(0.4, 1, cfg.shake);
    this.roll += (lean - this.roll) * damp(5, dt);

    const pitch = clamp(this.pitch + this.assist + nod + n(31, 1) * T, -1.5, 1.45);
    const yaw = this.yaw + n(27, 4) * T;
    const roll = this.roll * lerp(1, 0.45, this.third) + tilt * lerp(1, 0.25, this.third) + n(23, 7) * T;

    this.third += ((this.wantThird ? 1 : 0) - this.third) * damp(7, dt);
    if (Math.abs(this.third - (this.wantThird ? 1 : 0)) < 0.004) this.third = this.wantThird ? 1 : 0;

    const low = pl.stun > 0 ? 0.95 : pl.mode === 'slide' ? 0.86 : this.sit ? 0.78 : pl.mode === 'dash' ? 1.44 : 1.56;
    this.eyeH += (low - this.eyeH) * damp(9, dt);

    // 1인칭
    const f = this.a.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    this.pos.set(pl.p.x + f.x * 0.1, this.feet + this.eyeH + this.dip, pl.p.z + f.z * 0.1);
    const g = land.height(this.pos.x, this.pos.z) + 0.42;
    if (this.pos.y < g) this.pos.y = g;

    // 3인칭. 뒤쪽 위에서 따라가고, 산에 막히면 다가선다
    if (this.third > 0) {
      const cp = Math.cos(pitch);
      const d = this.b.set(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
      const from = this.c.set(pl.p.x, this.feet + 1.5 + this.dip * 0.4, pl.p.z);
      // 등 뒤가 막혀 바짝 다가서면 어깨 너머로 비켜 본다
      const tight = smooth(1.7, 0.8, this.arm);
      const side = 0.42 + tight * 0.2;
      from.x += Math.cos(yaw) * side;
      from.z -= Math.sin(yaw) * side;
      from.y += tight * 0.16;
      const want = lerp(4.4, 7.4, k) * cfg.dist;
      let free = want;
      for (let i = 1; i <= 12; i++) {
        const l = (want * i) / 12;
        const x = from.x - d.x * l;
        const y = from.y - d.y * l;
        const z = from.z - d.z * l;
        const h = land.height(x, z);
        // 등 뒤가 완만하게 높으면 다가서지 않고 그 위로 들린다
        const lift = Math.max(0, h + 0.95 - y);
        if (lift > l * 0.45 || (l > 0.5 && this.solids?.buried(x, y + lift, z, h))) {
          free = Math.max(0.7, (want * (i - 1)) / 12);
          break;
        }
      }
      this.arm += (free - this.arm) * damp(free < this.arm ? 18 : 2.6, dt);
      from.addScaledVector(d, -this.arm);
      const rise = Math.max(0, land.height(from.x, from.z) + 0.95 - from.y);
      from.y += rise;
      const e = this.third * this.third * (3 - 2 * this.third);
      this.pos.lerp(from, e);
      // 들린 만큼 고개를 숙여 몸이 화면 밖으로 빠지지 않게 한다. 크게 벗어날수록 서두른다
      const over = (pitch - Math.atan2(this.arm * d.y - rise, this.arm * cp)) * 0.92 * e;
      this.over += (over - this.over) * damp(lerp(7, 14, smooth(0.12, 0.5, Math.abs(over - this.over))), dt);
    } else this.over = 0;

    this.e.set(pitch - this.over, yaw, roll);
    this.quat.setFromEuler(this.e);
    this.world.compose(this.pos, this.quat, this.one);
    const wide = lerp(cfg.fov, cfg.fov - 8, this.third) + lerp(25, 19, this.third) * k + (pl.glide ?? 0) * 5 + (pl.soar ?? 0) * 5;
    this.fov += (Math.min(112, wide) - this.fov) * damp(3.4, dt);

    // 달려가는 쪽이 화면의 어디인지. 거기서부터 풍경이 흘러나온다
    const q = this.quat;
    this.b.copy(pl.v).applyQuaternion(q.clone().invert());
    if (this.b.z < -0.1 && hs + Math.abs(pl.v.y) > 3) {
      const t = Math.tan((this.fov * Math.PI) / 360);
      const x = clamp(0.5 + (this.b.x / -this.b.z / t / this.aspect) * 0.5, 0.05, 0.95);
      const y = clamp(0.5 + (this.b.y / -this.b.z / t) * 0.5, 0.05, 0.95);
      this.van.x += (x - this.van.x) * damp(8, dt);
      this.van.y += (y - this.van.y) * damp(8, dt);
    }

    // 그늘에 들면 눈이 천천히 밝아진다
    if ((this.tick = (this.tick + 1) % 9) === 0) this.lit = this.sunny(pl.p, sun);
    this.expo += (lerp(1.42, 0.97, this.lit) - this.expo) * damp(this.lit > 0.5 ? 1.5 : 0.8, dt);
  }

  /** 서 있는 자리에 해가 드는가 */
  sunny(p, d) {
    if (d.y < 0.02) return 0.4;
    let l = 6;
    for (let i = 0; i < 30; i++) {
      const x = p.x + d.x * l;
      const z = p.z + d.z * l;
      const y = p.y + 1.4 + d.y * l;
      if (y > 1700) break;
      if (y < land.height(x, z)) return 0;
      l *= 1.19;
    }
    return 1;
  }
}
