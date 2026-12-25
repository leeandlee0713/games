import * as THREE from 'three';
import { clamp, damp, lerp, rng, smooth } from '../engine/math.js';
import { LAKE, RIM, land } from '../world/Land.js';

const G = 23;
const DEG = Math.PI / 180;
/**
 * 스페이스를 누르고 있는 동안 몸에 붙는 힘.
 * sec 힘이 붙는 가장 긴 시간(초), up 1초에 위로 더해지는 빠르기, out 다 눌렀을 때 앞으로 더해지는 빠르기(느릴 때, 빠를 때)
 */
const LEAP = { sec: 0.38, up: 10, out: [3, 7] };
const TREAD = { sec: 0.28, up: 7.5, out: [2.2, 4.6] };
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/**
 * 전령의 몸놀림.
 * 비탈에서는 산양처럼 짧게 딛고 길게 뛴다. 발이 닿는 순간마다 방향을 틀 수 있고,
 * 벼랑이 설수록 벽을 차는 힘이 커져 더 멀리 날아간다. 아무리 높이서 떨어져도 다치지 않는다.
 */
export class Player {
  constructor() {
    this.p = v3();
    this.v = v3();
    this.n = v3(0, 1, 0);
    this.wide = v3(0, 1, 0);
    this.t1 = v3();
    this.rand = rng(4);
    this.solids = null;
    this.events = [];
    this.reset(205, -130, 0);
  }

  reset(x, z, yaw = 0) {
    this.p.set(x, land.inner ? land.height(x, z) : 0, z);
    this.v.set(0, 0, 0);
    this.ground = true;
    this.contact = 0;
    this.air = 0;
    this.jumps = 0;
    this.foot = 1;
    this.stride = 0;
    this.yaw = yaw;
    this.mode = 'stand';
    this.slope = 0;
    this.lastImpact = 0;
    this.sinceLand = 9;
    this.glide = 0;
    this.roll = 0;
    this.speed = 0;
    this.above = 0;
    this.wall = 0;
    this.stun = 0;
    /** 지금 붙고 있는 힘(LEAP, TREAD), 누르고 있은 시간, 끝까지 누른 것에 견준 정도, 솟구치는 느낌 */
    this.boost = null;
    this.held = 0;
    this.leap = 0;
    this.soar = 0;
  }

  /** 발밑의 높이. 바위와 지붕도 딛는다 */
  floor(x, z, y = 1e9) {
    let h = land.height(x, z);
    if (this.solids) h = this.solids.top(x, z, y, h);
    return h;
  }

  /** 모난 면을 살짝 고른 높이 */
  soft(x, z, y) {
    const r = 0.7;
    return this.floor(x, z, y) * 0.4 + (this.floor(x + r, z, y) + this.floor(x - r, z, y) + this.floor(x, z + r, y) + this.floor(x, z - r, y)) * 0.15;
  }

  normal(x, z, r, y, out) {
    const gx = (this.floor(x + r, z, y) - this.floor(x - r, z, y)) / (2 * r);
    const gz = (this.floor(x, z + r, y) - this.floor(x, z - r, y)) / (2 * r);
    const l = Math.hypot(gx, 1, gz);
    return out.set(-gx / l, 1 / l, -gz / l);
  }

  emit(type, power = 1) {
    this.events.push({ type, power, x: this.p.x, y: this.p.y, z: this.p.z });
  }

  update(dt, inp) {
    const n = Math.max(1, Math.ceil(dt * 120 - 0.01));
    for (let i = 0; i < n; i++) this.step(dt / n, inp);
  }

  step(dt, inp) {
    const { p, v } = this;
    const sy = Math.sin(inp.yaw);
    const cy = Math.cos(inp.yaw);
    let wx = -sy * inp.y + cy * inp.x;
    let wz = -cy * inp.y - sy * inp.x;
    const wl = Math.hypot(wx, wz);
    if (wl > 1) {
      wx /= wl;
      wz /= wl;
    }
    const want = Math.min(1, wl);
    this.stun = Math.max(0, this.stun - dt);
    this.sinceLand += dt;
    this.soar += ((this.boost ? 1 : 0) - this.soar) * damp(this.boost ? 8 : 3, dt);
    const spd = v.length();

    if (this.ground) this.onGround(dt, inp, wx, wz, want, spd);
    else this.inAir(dt, inp, wx, wz, want, spd);

    // 세상의 끝에서는 바람이 되민다
    for (const k of ['x', 'z']) {
      const o = Math.abs(p[k]) - RIM;
      if (o > 0) v[k] -= Math.sign(p[k]) * o * 3 * dt;
      p[k] = clamp(p[k], -RIM - 40, RIM + 40);
    }
    if (this.solids) this.solids.push(p, v);
    this.speed = v.length();
    this.above = Math.max(0, p.y - this.floor(p.x, p.z, p.y + 0.5));
    const hs = Math.hypot(v.x, v.z);
    if (hs > 1.2) this.yaw += clampTurn(this.yaw, Math.atan2(-v.x, -v.z)) * damp(hs > 8 ? 16 : 11, dt);
  }

  /** 가고 싶은 쪽으로 진행 방향을 튼다 */
  steer(wx, wz, rate, dt) {
    const { v } = this;
    const hs = Math.hypot(v.x, v.z);
    if (hs < 0.5) return;
    const a = Math.atan2(v.x, v.z);
    const b = Math.atan2(wx, wz);
    let d = b - a;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    // 뒤로 당기는 것은 방향 전환이 아니라 제동이다
    if (Math.abs(d) > 2.3) return;
    const k = clamp(d, -rate * dt, rate * dt);
    const na = a + k;
    v.x = Math.sin(na) * hs;
    v.z = Math.cos(na) * hs;
    this.turnRate = lerp(this.turnRate ?? 0, k / dt, damp(10, dt));
  }

  onGround(dt, inp, wx, wz, want, spd) {
    const { p, v, n } = this;
    this.normal(p.x, p.z, clamp(0.8 + spd * 0.03, 0.8, 1.8), p.y + 1, n);
    this.contact -= dt;
    this.air = 0;
    this.jumps = 0;
    this.glide = 0;
    const ice = p.y < LAKE.y + 0.4 && Math.hypot(p.x - LAKE.x, p.z - LAKE.z) < LAKE.r * 1.2;
    const slide = inp.slide;
    const steep = Math.acos(clamp(n.y, -1, 1));

    // 비탈을 따라 흐르는 중력
    const gn = -G * n.y;
    const gx = -gn * n.x;
    const gz = -gn * n.z;
    const hs = Math.hypot(v.x, v.z);
    const dirx = hs > 0.4 ? v.x / hs : wx;
    const dirz = hs > 0.4 ? v.z / hs : wz;
    // 진행 방향의 경사. 내리막이 양수
    const down = Math.atan2(-(-(n.x * dirx + n.z * dirz) / n.y), 1);
    this.slope = lerp(this.slope, down, damp(9, dt));

    const braking = want > 0.2 && hs > 4 && (wx * v.x + wz * v.z) / hs < -0.4;
    const moving = want > 0.05 && !braking;
    const run = inp.run ? 17 : 8.2;
    let target = run * want * (inp.walk ? 0.42 : 1);
    if (down < 0) target *= inp.run ? lerp(1, 0.68, smooth(35 * DEG, 78 * DEG, -down)) : lerp(1, 0.3, smooth(28 * DEG, 58 * DEG, -down));
    this.wall = damp(8, dt) * ((inp.run && down < -38 * DEG && moving ? 1 : 0) - this.wall) + this.wall;

    if (slide) {
      v.x += gx * dt;
      v.z += gz * dt;
      const mu = ice ? 0.4 : 1.1;
      const s = Math.max(0, 1 - (mu * dt) / Math.max(spd, 0.1) - spd * 0.0092 * dt);
      v.x *= s;
      v.z *= s;
      if (want > 0.1) this.steer(wx, wz, 1.9, dt);
      this.mode = 'slide';
    } else if (moving) {
      this.steer(wx, wz, ice ? 2.2 : spd > 14 ? 5.2 : 13, dt);
      const s3 = Math.max(0.1, v.length());
      let a;
      if (s3 < target) a = Math.min(inp.run ? 34 : 40, (target - s3) * 14);
      else a = down > 12 * DEG ? -0.4 : -Math.min(inp.run ? 3.4 + (s3 - target) * 0.06 : 11, (s3 - target) * 2.2);
      // 내리막은 거저 빨라진다
      if (down > 8 * DEG) a += G * Math.sin(down) * 0.92 - spd * spd * 0.0108;
      const k = Math.max(0, s3 + a * dt) / s3;
      if (hs < 0.6) {
        v.x += wx * 38 * dt;
        v.z += wz * 38 * dt;
      } else {
        v.x *= k;
        v.z *= k;
      }
      this.mode = this.wall > 0.5 ? 'wall' : spd > 13 ? 'dash' : 'run';
    } else {
      // 발꿈치를 박아 멈춘다
      const hold = steep > 52 * DEG ? 0.55 : 1;
      if (steep > 52 * DEG) {
        v.x += gx * dt * 0.5;
        v.z += gz * dt * 0.5;
      }
      const f = (ice ? 5 : braking ? 26 : 17) * hold;
      const s = Math.max(0, 1 - (f * dt) / Math.max(hs, 0.01));
      v.x *= s;
      v.z *= s;
      this.mode = hs > 5 ? 'brake' : 'stand';
    }

    // 면을 따라가는 수직 속도. 턱을 만나도 없던 힘이 생기지는 않는다
    const was = v.length();
    v.y = -(n.x * v.x + n.z * v.z) / n.y;
    let s3 = v.length();
    const room = v.y > 0 ? was : was * 1.05 + 0.6;
    if (s3 > room && s3 > 0.1) {
      v.multiplyScalar(room / s3);
      s3 = room;
    }
    const lim = 47;
    if (s3 > lim) v.multiplyScalar(lim / s3);

    // 뛰어오르기
    if (inp.jump) {
      inp.jump = false;
      const up = 5.4 + smooth(12, 34, spd);
      if (this.wall > 0.4) {
        // 벽을 타다가 몸을 돌려 차고 나온다
        v.set(n.x * 6.8, 6.6, n.z * 6.8);
      } else {
        v.y = Math.max(v.y * 0.35, 0) + up;
        v.x += n.x * 2.4;
        v.z += n.z * 2.4;
        if (down > 20 * DEG) v.y = Math.max(v.y - s3 * Math.sin(down) * 0.55, 3.4);
      }
      this.leave('jump', 1);
      this.boost = LEAP;
      return;
    }

    // 산양 걸음: 가파른 내리막에서는 딛자마자 벽을 찬다
    if (moving && !slide && down > 30 * DEG && s3 > 8.5 && this.contact <= 0 && this.stun <= 0) {
      this.normal(p.x, p.z, 3.4, p.y + 2, this.wide);
      const w = this.wide;
      const k = smooth(30 * DEG, 68 * DEG, down);
      const kick = (lerp(2.7, 5.0, k) + s3 * 0.022) * (0.8 + this.rand() * 0.42);
      v.x += w.x * kick;
      v.z += w.z * kick;
      v.y += w.y * kick * 0.85 + lerp(0.7, 0.25, k);
      this.leave('hop', 0.35 + s3 * 0.016);
      return;
    }

    // 앞으로 나아가고, 땅이 꺼지면 그대로 날아오른다
    const ox = p.x;
    const oy = p.y;
    const oz = p.z;
    p.x += v.x * dt;
    p.z += v.z * dt;
    const g1 = this.soft(p.x, p.z, p.y + 0.9);
    const fly = oy + v.y * dt - 0.5 * G * dt * dt;
    const tol = 0.05 + 0.014 * Math.min(spd, 14) * (1 - smooth(16, 24, spd) * 0.72);
    if (fly - g1 > tol) {
      p.y = fly;
      this.leave('off', 0.4);
      return;
    }
    if (g1 - oy > 2.2 + hs * dt * 6) {
      // 너무 높은 턱은 벽이다
      p.set(ox, oy, oz);
      v.multiplyScalar(0.2);
      return;
    }
    p.y = g1;

    // 발소리와 발자국
    if (hs > 0.8 && !slide) {
      const len = lerp(1.35, 4.4, smooth(3, 24, spd));
      this.stride += (s3 * dt) / len;
      if (this.stride >= 1) {
        this.stride -= 1;
        this.foot = -this.foot;
        this.emit('step', clamp(spd / 20, 0.15, 1));
      }
    }
    if (slide && spd > 3) this.emit('scrape', spd / 40);
    if (this.mode === 'brake') this.emit('scrape', spd / 26);
  }

  leave(kind, power) {
    this.ground = false;
    this.air = 0;
    this.kind = kind;
    this.top = this.p.y;
    this.from = this.p.y;
    this.foot = -this.foot;
    this.contact = 0;
    this.boost = null;
    this.held = this.leap = 0;
    this.emit(kind, power);
  }

  /**
   * 뛰어오른 뒤 스페이스를 누르고 있는 동안에는 몸이 가벼워져 더 높이, 더 멀리 솟는다.
   * 일찍 놓을수록 솟던 힘이 꺾여 낮고 짧게 뛴다.
   */
  rise(dt, inp, wx, wz, want) {
    const { v, boost } = this;
    if (!inp.hold) {
      this.boost = null;
      if (v.y > 0) v.y *= lerp(0.7, 1, smooth(0, 0.62, this.leap));
      return;
    }
    // 느린 장면에서도 손으로 누른 시간 그대로 센다
    const d = Math.min(dt * (inp.pace ?? 1), boost.sec - this.held);
    const was = this.leap;
    this.held += d;
    this.leap = this.held / boost.sec;
    v.y += G * dt + boost.up * d;
    const hs = Math.hypot(v.x, v.z);
    if (hs > 2 || want > 0.1) {
      const a = (lerp(boost.out[0], boost.out[1], smooth(6, 24, hs)) * d) / boost.sec;
      v.x += (hs > 2 ? v.x / hs : wx) * a;
      v.z += (hs > 2 ? v.z / hs : wz) * a;
    }
    if (was < 0.42 && this.leap >= 0.42) this.emit('leap', boost === LEAP ? 1 : 0.6);
    if (this.leap > 0.999) this.boost = null;
  }

  inAir(dt, inp, wx, wz, want, spd) {
    const { p, v, n } = this;
    this.air += dt;
    this.turnRate = lerp(this.turnRate ?? 0, 0, damp(3, dt));
    const hs = Math.hypot(v.x, v.z);
    if (inp.jump) {
      inp.jump = false;
      if (this.jumps < 3) {
        // 허공을 디딘다
        this.jumps++;
        v.y = Math.max(v.y * 0.25, 0) + 5.5 - this.jumps * 0.35;
        const f = want > 0.1 ? 2.6 : 0;
        v.x += wx * f;
        v.z += wz * f;
        this.kind = 'step';
        this.air = 0.12;
        this.boost = TREAD;
        this.held = this.leap = 0;
        this.emit('airstep', 1);
      }
    }
    if (this.boost) this.rise(dt, inp, wx, wz, want);
    // 솟던 힘이 다하고도 누르고 있으면 옷자락을 펴고 난다
    const g0 = inp.hold && v.y < -2 && this.air > 0.3 ? 1 : 0;
    this.glide += (g0 - this.glide) * damp(g0 ? 5 : 9, dt);
    let grav = G;
    if (this.glide > 0.02) {
      const k = this.glide;
      const sink = -6.5;
      if (v.y < sink) v.y += (sink - v.y) * damp(3.4 * k, dt);
      grav *= 1 - k * 0.72;
      const s = lerp(1, 1 - clamp((hs - 21) * 0.03, 0, 0.5) * dt, k);
      v.x *= s;
      v.z *= s;
      if (want > 0.1 && hs < 19) {
        v.x += wx * 9 * k * dt;
        v.z += wz * 9 * k * dt;
      }
    }
    v.y -= grav * dt;
    if (want > 0.1) {
      this.steer(wx, wz, lerp(1.7, 2.6, this.glide), dt);
      if (hs < 9) {
        v.x += wx * 15 * dt;
        v.z += wz * 15 * dt;
      } else {
        // 좌우로 살짝 민다
        const rx = -v.z / hs;
        const rz = v.x / hs;
        const lat = wx * rx + wz * rz;
        v.x += rx * lat * 7 * dt;
        v.z += rz * lat * 7 * dt;
      }
    }
    // 벽에서 너무 멀어지면 기운으로 다시 끌어당겨, 떨어지는 게 아니라 벽을 달려 내려간다
    if (want > 0.1 && this.glide < 0.3 && v.y < -2 && this.jumps === 0) {
      this.pull = (this.pull ?? 0) - 1;
      if (this.pull <= 0) {
        this.pull = 4;
        this.normal(p.x, p.z, 4.5, 1e9, this.wide);
        this.gap = (p.y - this.floor(p.x, p.z, p.y + 1)) * this.wide.y;
      }
      const w = this.wide;
      const a = smooth(0.78, 0.42, w.y) * smooth(15, 2.5, this.gap) * 19 * dt;
      v.x -= w.x * a;
      v.z -= w.z * a;
    }
    const drag = 1 - spd * 0.0058 * dt;
    v.multiplyScalar(drag);
    if (v.y < -58) v.y = -58;
    this.mode = this.glide > 0.4 ? 'glide' : this.kind === 'hop' ? 'bound' : v.y < -21 && this.air > 0.9 ? 'dive' : 'air';
    const s0 = Math.atan2(-v.y, Math.max(hs, 0.5));
    this.slope = lerp(this.slope, clamp(s0, -0.6, 1.3), damp(3.2, dt));

    p.x += v.x * dt;
    p.y += v.y * dt;
    p.z += v.z * dt;
    if (p.y > this.top) this.top = p.y;
    const g1 = this.soft(p.x, p.z, p.y + 0.9);
    if (p.y > g1) return;

    // 닿았다
    this.normal(p.x, p.z, 1.5, p.y + 1, n);
    const deep = g1 - p.y;
    if (n.y < 0.62) {
      p.x += n.x * deep * n.y;
      p.z += n.z * deep * n.y;
      p.y = Math.max(p.y + n.y * deep * n.y, this.soft(p.x, p.z, p.y + 1.5));
    } else p.y = g1;
    const vn = v.x * n.x + v.y * n.y + v.z * n.z;
    if (vn > 0.5) return;
    const hit = -vn;
    v.x -= n.x * vn;
    v.y -= n.y * vn;
    v.z -= n.z * vn;
    // 떨어진 힘의 일부는 앞으로 흘려보낸다
    const s1 = v.length();
    const keep = 1 - clamp((hit - 9) / 95, 0, 0.32);
    const gain = Math.min(hit * 0.1, 2.4) * (want > 0.2 ? 1 : 0);
    if (s1 > 0.5) v.multiplyScalar((s1 * keep + gain) / s1);
    this.ground = true;
    this.boost = null;
    this.lastImpact = hit;
    this.sinceLand = 0;
    this.lastAir = this.air;
    this.contact = 0.045 + clamp(hit * 0.0052, 0, 0.14);
    if (hit > 24 && n.y > 0.72) {
      this.stun = 0.34;
      this.contact = 0.34;
    }
    this.emit('land', hit);
  }
}

function clampTurn(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
