import * as THREE from 'three';
import { Fig, part } from '../cast/Fig.js';
import { looks } from '../cast/Figure.js';
import { Goat } from '../cast/Goat.js';
import { cast } from '../cast/load.js';
import { clamp, damp, lerp, rng, smooth, turn } from '../engine/math.js';
import { land } from '../world/Land.js';
import { PATHS } from './Path.js';

const G = 23;
/** 마리마다 조금씩 다른 털빛 */
const COATS = [[1, 1, 1], [0.95, 0.89, 0.84], [1, 0.975, 0.955], [0.80, 0.70, 0.645], [1, 0.955, 0.90], [0.90, 0.875, 0.88]];
const slopeAt = (x, z) => Math.hypot(land.height(x + 1.2, z) - land.height(x - 1.2, z), land.height(x, z + 1.2) - land.height(x, z - 1.2)) / 2.4;

/**
 * 산양 떼. 절벽길에서 기다리다가 전령이 뛰어내리면 앞장서서 바위를 차고 내려간다.
 * 뜀 하나하나는 디딜 자리를 먼저 고르고 그리로 포물선을 그린다.
 */
export class Herd {
  constructor(stage, n = 7) {
    this.shadows = new THREE.Group();
    this.r = rng(515);
    this.path = PATHS[0];
    this.look = 0;
    this.cues = [];
    this.list = Array.from({ length: n }, (_, i) => {
      const kind = i % 3 === 2 ? 'doe' : 'buck';
      const K = cast.kinds[kind];
      const a = new Goat(K.skel, i + 1);
      const size = i % 3 === 2 ? 0.86 : 1.02 + (i % 2) * 0.1;
      const look = looks(K);
      for (const c of [2, 3]) look.uPal.value[c].set(...COATS[i % COATS.length]);
      const f = stage.add(new Fig(kind, ['a', 'b', 'c'].map((l) => part(kind, l)), a.b, look, { tall: 1.45, r: 1.35, steps: [170, 40] }));
      f.root.scale.setScalar(size);
      this.shadows.add(f.shadow);
      return { a, f, i, size, seen: false, p: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), v: new THREE.Vector3(), s: 0, u: 1, T: 1, h: 0, yaw: 0, tilt: 0, rest: 0, lead: 9 + i * 5.2, lane: ((i * 0.618) % 1) * 2 - 1, t: i * 7.3, mode: 'stand', graze: 0 };
    });
    this.gather();
  }

  /** 들머리 아래 바위턱에 흩어져 쉰다 */
  gather() {
    for (const g of this.list) {
      g.s = 24 + g.i * 9;
      this.stand(g, g.s);
    }
  }

  stand(g, s) {
    const [x, z] = this.spot(g, s);
    g.s = s;
    g.p.set(x, land.height(x, z), z);
    g.u = 1;
    g.mode = 'stand';
    g.rest = 0.2 + this.r() * 0.6;
    g.yaw = this.r() * 6.283;
    g.v.set(0, 0, 0);
  }

  spot(g, s) {
    const [x, z, dx, dz, w] = this.path.at(s);
    const o = g.lane * Math.min(5.5, w * 0.7) + (this.r() - 0.5) * 1.6;
    return [x - dz * o, z + dx * o];
  }

  /** 다음 디딜 자리로 뛴다 */
  leap(g, D, v) {
    const s = clamp(g.s + D, 0, this.path.L);
    const [x, z] = this.spot(g, s);
    g.from.copy(g.p);
    g.to.set(x, land.height(x, z), z);
    const flat = Math.hypot(g.to.x - g.from.x, g.to.z - g.from.z);
    g.T = clamp(flat / Math.max(v, 3.2), 0.3, 0.86);
    let h = (G * g.T * g.T) / 8;
    for (const u of [0.2, 0.4, 0.6, 0.8]) {
      const y = land.height(lerp(g.from.x, x, u), lerp(g.from.z, z, u)) + 0.35;
      h = Math.max(h, (y - lerp(g.from.y, g.to.y, u)) / (4 * u * (1 - u)));
    }
    g.h = Math.min(h, 10);
    g.s = s;
    g.u = 0;
    g.mode = 'leap';
  }

  update(dt, game) {
    if (!dt) return;
    const P = game.pl.p;
    const v = game.pl.speed;
    this.look -= dt;
    if (this.look <= 0) {
      this.look = 0.5;
      let best = 170;
      let path = this.path;
      for (const c of PATHS) {
        const q = c.find(P.x, P.z);
        if (q.d < best - (c === this.path ? 30 : 0)) {
          best = q.d;
          path = c;
        }
      }
      if (path !== this.path) {
        this.path = path;
        const s = path.find(P.x, P.z).s;
        for (const g of this.list) this.stand(g, clamp(s + 26 + g.i * 9, 0, path.L));
      }
    }
    const me = this.path.find(P.x, P.z);
    const eye = game.view ? game.view.pos : P;
    const near = me.d < 90;
    this.close = 1e9;
    for (const g of this.list) {
      g.t += dt;
      const dist = Math.hypot(P.x - g.p.x, P.y - g.p.y, P.z - g.p.z);
      this.close = Math.min(this.close, dist);
      const { a } = g;
      if (g.mode === 'stand') {
        g.rest -= dt;
        if (near && g.rest <= 0) {
          const want = me.s + g.lead + v * (0.34 + g.i * 0.03);
          const gap = want - g.s;
          const left = this.path.L - g.s;
          if (gap < -60 && me.s < 20 && dist > 70) this.stand(g, 24 + g.i * 9);
          else if (gap > 46 && dist > 40) this.stand(g, clamp(want + 6, 0, this.path.L));
          else if (left > 6 && (v > 5 || dist < 6) && gap > 1.2) {
            const sp = clamp(v + gap * 0.95, 4, 62);
            this.leap(g, clamp(sp * lerp(0.42, 0.62, this.r()), 1.6, 34), sp);
          } else g.rest = 0.1 + this.r() * 0.3;
        }
      }
      let pitch = 0;
      if (g.mode === 'leap') {
        const px = g.p.x;
        const py = g.p.y;
        const pz = g.p.z;
        g.u += dt / g.T;
        const u = Math.min(1, g.u);
        g.p.lerpVectors(g.from, g.to, u);
        g.p.y += g.h * 4 * u * (1 - u);
        g.v.set((g.p.x - px) / dt, (g.p.y - py) / dt, (g.p.z - pz) / dt);
        const hs = Math.hypot(g.v.x, g.v.z);
        if (hs > 0.5) g.yaw += turn(g.yaw, Math.atan2(g.v.x, g.v.z)) * damp(14, dt);
        pitch = Math.atan2(-g.v.y, Math.max(hs, 2)) * 0.62;
        if (u < 0.22) {
          // 뒷발로 차고 오른다
          a.pose(-0.85, 1.35, -0.6, 1.2, 0.85, 0.1, 0.72, 0.16);
          a.neck(0.42, -0.2);
        } else if (u < 0.66) {
          a.pose(-0.95, 1.5, -0.78, 1.4, 0.35, 0.62, 0.5, 0.5);
          a.neck(0.62, -0.4);
        } else {
          // 앞발부터 내민다
          a.pose(-0.62, 0.12, -0.42, 0.18, -0.7, 0.9, -0.55, 0.85);
          a.neck(0.36, -0.12);
        }
        a.wantLift = u > 0.92 ? -0.12 : 0;
        a.ease(damp(17, dt));
        if (g.u >= 1) {
          g.p.copy(g.to);
          g.mode = 'stand';
          g.rest = v > 14 ? 0.03 + this.r() * 0.06 : 0.12 + this.r() * 0.5;
          if (dist < 90) {
            const s = slopeAt(g.p.x, g.p.z);
            game.dust.burst(g.p.x, g.p.y, g.p.z, g.v.x * 0.34, g.v.y * 0.2, g.v.z * 0.34, 0.12 + Math.min(0.34, hs * 0.009), s > 1.1 ? 0.6 : 0.1);
            game.trail.stamp(g.p.x, g.p.z, g.yaw, 0.24, 0.16, 0.8);
            this.cues.push({ type: s > 1 ? 'hoof' : 'pad', x: g.p.x, y: g.p.y, z: g.p.z, power: clamp(hs / 30, 0.2, 1) });
          }
        }
      } else {
        // 풀 대신 눈을 헤집다가, 누가 오면 고개를 든다
        const wary = dist < 34;
        g.graze += ((!wary && Math.sin(g.t * 0.37 + g.i * 2) > 0.1 ? 1 : 0) - g.graze) * damp(2, dt);
        const s = Math.sin(g.t * 1.4) * 0.02;
        a.pose(-0.04, 0.06, -0.08, 0.1, 0.06, -0.1, 0.14, -0.16);
        const at = wary ? clamp(turn(g.yaw, Math.atan2(P.x - g.p.x, P.z - g.p.z)), -1.1, 1.1) : 0;
        a.neck(lerp(0.5, 1.95, g.graze) + s, lerp(-0.3, -0.5, g.graze) - s, at * 0.7);
        a.set(11, Math.sin(g.t * 9) * 0.2 * smooth(0.6, 1, Math.sin(g.t * 0.7)));
        a.wantLift = 0;
        a.ease(damp(g.rest < 0.3 && v > 10 ? 22 : 7, dt));
        // 비탈에 선 몸은 비탈을 따라 기운다
        const e = 0.5;
        const fx = Math.sin(g.yaw);
        const fz = Math.cos(g.yaw);
        pitch = Math.atan2(land.height(g.p.x - fx * e, g.p.z - fz * e) - land.height(g.p.x + fx * e, g.p.z + fz * e), e * 2) * 0.6;
      }
      g.tilt += (pitch - g.tilt) * damp(12, dt);
      const away = Math.hypot(eye.x - g.p.x, eye.y - g.p.y, eye.z - g.p.z);
      const seen = away < 420;
      const { f } = g;
      f.visible = seen;
      f.shadow.visible = seen && dist < 80;
      if (!seen) continue;
      f.root.position.copy(g.p);
      f.root.rotation.set(g.tilt, g.yaw, 0);
      f.root.updateMatrixWorld();
      a.swing = away < 45;
      if (a.swing) a.feel(f.root.matrixWorld, game.breeze, g.v, dt);
      else a.was = null;
      a.solve(dt);
      if (away < 45) a.eyes(dt, f.look);
      f.place();
    }
  }
}
