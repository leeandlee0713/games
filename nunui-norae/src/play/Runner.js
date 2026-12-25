import * as THREE from 'three';
import { Fig, heroSets } from '../cast/Fig.js';
import { looks } from '../cast/Figure.js';
import { Human, J } from '../cast/Human.js';
import { cast } from '../cast/load.js';
import { Mood } from '../cast/Mood.js';
import { TAU, clamp, damp, lerp, smooth } from '../engine/math.js';

/**
 * 화면에 보이는 전령의 몸.
 * whole 은 3인칭의 온몸, low 는 1인칭에서 내려다보이는 몸과 다리, hands 는 1인칭의 두 팔이다.
 */
export class Runner {
  constructor(stage) {
    const K = cast.kinds.hero;
    const g = heroSets();
    const make = (set, o, f) => {
      const h = new Human(K.skel, o);
      h.swing = !o.still;
      h.fig = new Fig('hero', set, h.b, looks(K), { tall: 1.7, ...f });
      return h;
    };
    this.whole = make(g.whole, { seed: 3 }, { r: 2.3, steps: [150, 60] });
    this.low = make(g.low, { seed: 3, only: /^(sk|sash|amul)/ }, { shadow: false, near: /^(hip|leg|kne|foot|toe|sk|sash|amul)/, line: 0.8, steps: [900, 0] });
    this.hands = make(g.hands, { seed: 3, still: true }, { shadow: false, near: /^(arm|elb|hand|th|in|mi|ri|pi)/, hold: true, line: 0.8 });
    // 1인칭에서는 앞자락이 눈앞까지 뒤집혀 올라오지 않게 잡아 둔다
    for (const c of this.low.chains) if (c.kind === 'skirt') c.o = { ...c.o, a: 0.22, d: 0.3 };
    const row = stage.add(this.whole.fig).row;
    stage.add(this.low.fig, row);
    stage.add(this.hands.fig, row);
    this.hands.fig.root.matrixAutoUpdate = false;
    this.hands.plant = this.hands.wantPlant = 0;
    this.lean = 0;
    this.roll = 0;
    this.t = 0;
    this.m = new THREE.Matrix4();
    this.sway = { x: 0, y: 0, r: 0 };
    this.sit = false;
    /** 이야기를 듣는 중인가 */
    this.talk = false;
    this.mood = new Mood(this.whole.fig.look, 5);
    /** 세게 내려앉은 뒤에 이를 악물고, 박차 오를 때 숨을 뱉는 시간 */
    this.jar = 0;
    this.hup = 0;
  }

  /** 몸에 일어난 일을 얼굴에 전한다 */
  feel(e) {
    if (e.type === 'land' && e.power > 9) this.jar = 0.3 + e.power * 0.012;
    if (e.type === 'jump' || e.type === 'airstep') this.hup = 0.2;
    if (e.type === 'leap') this.hup = 0.5;
  }

  /** 달리는 품에 따라 얼굴에 드러나는 마음 */
  face(dt, pl) {
    this.jar = Math.max(0, this.jar - dt);
    this.hup = Math.max(0, this.hup - dt);
    const sp = pl.speed;
    if (this.sit) return 'sink';
    if (pl.stun > 0) return 'pain';
    if (this.jar > 0) return 'strain';
    if (this.hup > 0) return 'shout';
    if ((pl.glide ?? 0) > 0.4) return 'glad';
    if (!pl.ground && pl.v.y < -16) return 'gasp';
    if (sp > 15) return sp > 34 ? 'strain' : 'dash';
    if (this.talk) return 'warm';
    return (this.t % 21) < 2.4 && sp < 3 ? 'cold' : 'calm';
  }

  /** 자리를 옮겼으니 머리카락과 목도리를 새로 늘어뜨린다 */
  fresh() {
    for (const h of [this.whole, this.low]) {
      h.vel = null;
      h.was = null;
      for (const c of h.chains) c.fresh = true;
    }
  }

  update(dt, pl, rig, wind) {
    this.t += dt;
    const { t } = this;
    const sp = pl.speed;
    const k = smooth(3, 17, sp);
    const run = Math.min(1, sp / 17);
    const phi = Math.PI * ((pl.foot > 0 ? 0 : 1) + pl.stride);
    const S = Math.sin(phi);
    const C = Math.cos(phi);
    const lead = pl.foot > 0;
    const w = this.whole;
    const h = this.hands;
    let rate = 14;
    let lean = 0;
    let hip = 0;
    let trunk = 0.05;
    let lift = 0;
    let headX = 0;
    let plant = 1;
    let hop = 0;
    // 손을 쥔 정도, 손가락을 벌린 정도, 손등이 위로 오게 아래팔을 비튼 정도, 손목을 젖힌 정도. 앞은 온몸, 뒤는 눈앞의 두 손
    let grip = [0.32, 0, 0];
    let palm = [0.3, 0.1, 0.5, 0];
    const fl = (a, f) => Math.sin(t * f + a) * 0.5 + Math.sin(t * f * 1.73 + a * 2.1) * 0.5;
    const pair = (av, A, B, one, two) => {
      const [p, q] = lead ? [one, two] : [two, one];
      av.set(A, p[0], -p[1], -p[2]);
      av.set(B, q[0], q[1], q[2]);
    };
    const put = (av, a, ka, b, kb, spread) => {
      const [p, q] = lead ? [[a, ka], [b, kb]] : [[b, kb], [a, ka]];
      av.set(J.legL, p[0], 0, -spread).set(J.kneL, p[1]).set(J.footL, -clamp(p[0] + p[1], -0.6, 0.9) * 0.55);
      av.set(J.legR, q[0], 0, spread).set(J.kneR, q[1]).set(J.footR, -clamp(q[0] + q[1], -0.6, 0.9) * 0.55);
    };
    const legs = (a, ka, b, kb, spread = 0.05) => put(w, a, ka, b, kb, spread);
    // 1인칭에서 내려다보이는 다리. 앞으로 뻗어 발끝이 보이게 한다
    let eye = null;
    const mode = this.sit ? 'sit' : pl.stun > 0 ? 'crouch' : pl.ground && pl.slope > 0.5 && sp > 9 && pl.mode !== 'slide' ? 'press' : pl.mode;
    switch (mode) {
      case 'sit':
        // 가부좌
        rate = 5;
        plant = 0;
        lift = -0.8;
        w.set(J.legL, -1.42, 0, -0.86).set(J.kneL, 2.5, -1.5, 0).set(J.footL, 0.3).set(J.legR, -1.42, 0, 0.86).set(J.kneR, 2.5, 1.5, 0).set(J.footR, 0.3);
        w.both(J.armL, J.armR, -0.42, 0, 0.3).both(J.elbL, J.elbR, -0.8, -0.3, 0);
        h.both(J.armL, J.armR, 0.1, 0, 0.3).both(J.elbL, J.elbR, -0.8, 0, 0);
        trunk = 0.02 + Math.sin(t * 0.9) * 0.012;
        grip = [0.3, 0, 0];
        break;
      case 'crouch':
        rate = 24;
        trunk = 0.72;
        headX = -0.5;
        legs(-1.35, 1.95, -0.2, 1.75, 0.16);
        pair(w, J.armL, J.armR, [-0.62, 0, 0.2], [0.85, 0, 0.62]);
        pair(w, J.elbL, J.elbR, [-0.1, 0, 0], [-0.25, 0, 0]);
        pair(h, J.armL, J.armR, [-1.05, 0, 0.02], [-0.95, 0, 0.5]);
        pair(h, J.elbL, J.elbR, [-0.35, 0, 0], [-0.7, 0, 0]);
        grip = [0.12, 0.9, 1];
        palm = [0.1, 0.8, 1.35, 0.5];
        break;
      case 'press':
        // 벽을 딛는 짧은 순간
        rate = 26;
        lean = pl.slope * 0.34;
        trunk = 0.3;
        headX = -0.2;
        legs(-0.98, 1.4, -0.4, 1.55, 0.1);
        eye = [-1.02, 0.86, -0.42, 1.2, 0.13];
        w.both(J.armL, J.armR, -0.25, 0, 0.95).both(J.elbL, J.elbR, -0.62, 0, 0);
        h.both(J.armL, J.armR, -0.86, 0, 0.3).both(J.elbL, J.elbR, -0.8, 0, 0);
        grip = [0.15, 0.7, 0.6];
        palm = [0.2, 0.6, 1.35, 0.36];
        break;
      case 'bound':
      case 'air': {
        const bounce = mode === 'bound';
        const near = pl.v.y < 0 && pl.above < 1.2 - pl.v.y * 0.12;
        const up = clamp(pl.v.y / 8, -1, 1);
        rate = near ? 16 : 12;
        plant = near ? 0.5 : 0;
        lean = pl.slope * (bounce ? 0.36 : 0.2);
        // 짧게 뛰면 무릎을 접어 톡 뛰고, 길게 누를수록 다리를 앞뒤로 크게 벌리고 소매를 펼친다
        const far = pl.kind === 'jump' || pl.kind === 'step' ? smooth(0.12, 0.85, pl.leap) : 0.6;
        const mix = (a, b) => a.map((x, i) => lerp(x, b[i], far));
        trunk = lerp(0.18, 0.34, clamp(up * 0.5 + 0.5)) + far * 0.06;
        headX = -0.12 - far * 0.08;
        if (near) legs(-0.82, 0.42, -0.5, 0.5, 0.12);
        else legs(...mix([-0.86, 1.4, -0.12, 1.45], [-1.18, 0.66, 0.84, 0.42]), 0.06);
        eye = near ? [-1.0, 0.3, -0.84, 0.36, 0.13] : [-0.96 + up * 0.12, lerp(0.9, 0.22, far), -0.4, 0.95, 0.1];
        const f = fl(0, 9) * 0.12;
        const g = fl(2, 8.2) * 0.12;
        const open = bounce ? 1.12 : lerp(0.72, 1.6, far);
        const swing = bounce ? 0 : far * 0.42;
        pair(w, J.armL, J.armR, [-0.22 + f + swing, 0, open + g], [-0.22 - g - swing, 0, open + f]);
        w.both(J.elbL, J.elbR, lerp(-0.75, -0.24, far), 0, 0);
        const y = near ? -1.12 : -1.2 + up * 0.1;
        const wide = near ? 0 : (far - 0.6) * 0.42;
        pair(h, J.armL, J.armR, [y + f * 0.7, 0, 0.34 + g * 0.5 + wide], [y + 0.14 - g * 0.7, 0, 0.44 + f * 0.5 + wide]);
        pair(h, J.elbL, J.elbR, [-0.42 + g * 0.5 + wide * 0.6, 0, 0.1], [-0.66 + f * 0.5 + wide, 0, 0.1]);
        if (pl.kind === 'step' && pl.air < 0.34) h.both(J.armL, J.armR, -0.8, 0, 0.75);
        grip = [0.08, 0.8, 0];
        palm = [0.12, 0.7, 1.25, 0.32];
        break;
      }
      case 'glide':
        rate = 7;
        plant = 0;
        hip = 0.92 - clamp(pl.v.y + 6, -4, 4) * 0.05;
        trunk = 0.05;
        headX = -0.75;
        legs(0.26, 0.34, 0.12, 0.2, 0.09);
        w.set(J.armL, 0.05 + fl(1, 6) * 0.05, 0, -1.5).set(J.armR, 0.05 + fl(3, 6) * 0.05, 0, 1.5).both(J.elbL, J.elbR, -0.1, 0, 0);
        h.set(J.armL, -1.24 + fl(1, 7) * 0.04, 0, -0.5).set(J.armR, -1.24 + fl(3, 7) * 0.04, 0, 0.5).both(J.elbL, J.elbR, -0.12, 0, 0.1);
        grip = [0.02, 0.7, 0];
        palm = [0.06, 0.8, 1.35, 0.2];
        break;
      case 'dive':
        rate = 8;
        plant = 0;
        hip = 0.78;
        trunk = 0.1;
        headX = -0.55;
        legs(0.3, 0.5, 0.05, 0.75, 0.08);
        w.set(J.armL, 0.6 + fl(1, 11) * 0.1, 0, -0.62).set(J.armR, 0.6 + fl(4, 11) * 0.1, 0, 0.62).both(J.elbL, J.elbR, -0.2, 0, 0);
        h.set(J.armL, -1.12 + fl(1, 12) * 0.07, 0, -0.5).set(J.armR, -1.12 + fl(4, 12) * 0.07, 0, 0.5).both(J.elbL, J.elbR, -0.35, 0, 0.1);
        grip = [0.06, 0.4, 0];
        palm = [0.12, 0.6, 1.25, 0.24];
        break;
      case 'slide':
        rate = 11;
        lean = -0.42 + pl.slope * 0.4;
        trunk = 0.16;
        headX = 0.1;
        legs(-1.2, 0.1, -1.12, 1.55, 0.09);
        pair(w, J.armL, J.armR, [-0.85, 0, 0.42], [0.72, 0, 0.62]);
        pair(w, J.elbL, J.elbR, [-0.7, 0, 0], [-0.12, 0, 0]);
        pair(h, J.armL, J.armR, [-1.0, 0, 0.12], [-0.92, 0, 0.62]);
        pair(h, J.elbL, J.elbR, [-0.62, 0, 0], [-0.3, 0, 0]);
        grip = [0.1, 0.9, 0.6];
        palm = [0.12, 0.7, 1.35, 0.36];
        break;
      case 'wall': {
        rate = 18;
        lean = pl.slope * 0.12;
        trunk = 0.12;
        headX = -0.25;
        const q = Math.sin(phi * 1.0);
        w.set(J.legL, -0.8 + q * 0.85, 0, -0.06).set(J.kneL, 1.0 - q * 0.6).set(J.legR, -0.8 - q * 0.85, 0, 0.06).set(J.kneR, 1.0 + q * 0.6).set(J.footL, 0.2).set(J.footR, 0.2);
        w.set(J.armL, -2.0 - q * 0.6, 0, -0.18).set(J.armR, -2.0 + q * 0.6, 0, 0.18).both(J.elbL, J.elbR, -0.55, 0, 0);
        h.set(J.armL, -0.96 - q * 0.3, 0, -0.24).set(J.armR, -0.96 + q * 0.3, 0, 0.24).both(J.elbL, J.elbR, -0.98, 0, 0);
        grip = [0.15, 0.6, 1.1];
        palm = [0.16, 0.6, 1.5, 0.56];
        break;
      }
      case 'brake':
        lean = -0.24;
        trunk = 0.16;
        legs(-0.72, 0.4, -0.35, 0.8, 0.1);
        w.both(J.armL, J.armR, -0.3, 0, 0.95).both(J.elbL, J.elbR, -0.5, 0, 0);
        h.both(J.armL, J.armR, -1.0, 0, 0.4).both(J.elbL, J.elbR, -0.55, 0, 0);
        grip = [0.1, 0.8, 0.6];
        palm = [0.12, 0.7, 1.35, 0.44];
        break;
      case 'dash': {
        // 경공. 몸을 낮추고 소매를 뒤로 흘린다
        rate = 20;
        lean = 0.1 + pl.slope * 0.2;
        trunk = 0.5;
        headX = -0.42;
        hop = Math.abs(S) ** 1.4 * 0.1;
        w.gait(phi, 0.98, { fwd: 0.18, kick: 1.6, spread: 0.04, roll: 0.7, flex: 0.3 });
        w.set(J.armL, 0.92 + S * 0.14, 0, -0.34).set(J.armR, 0.92 - S * 0.14, 0, 0.34).both(J.elbL, J.elbR, -0.2, 0, 0);
        h.set(J.armL, -0.88 - S * 0.14, 0, -0.22).set(J.armR, -0.88 + S * 0.14, 0, 0.22).both(J.elbL, J.elbR, -1.1, 0, -0.1);
        grip = [0.1, 0.2, 0];
        palm = [0.34, 0, 0.9, 0.1];
        break;
      }
      case 'run': {
        const a = 0.34 + 0.44 * k;
        trunk = 0.05 + 0.2 * k;
        headX = -0.12 * k;
        hop = Math.abs(S) ** 1.4 * 0.075 * k;
        rate = 22;
        w.gait(phi, a, { fwd: 0.05 + 0.06 * k, kick: 1.5 + 0.35 * k, roll: 0.5 + 0.2 * k, flex: 0.08 + 0.2 * k });
        const e = lerp(-0.3, -1.25, k);
        w.set(J.armL, -S * a * 1.05 + 0.1 * k, 0, -0.15).set(J.armR, S * a * 1.05 + 0.1 * k, 0, 0.15).set(J.elbL, e + S * 0.2 * k, 0.3 * k).set(J.elbR, e - S * 0.2 * k, -0.3 * k);
        // 눈앞의 손은 조금만 빨라져도 가슴께로 올라온다
        const up = clamp(k * 2.2);
        h.set(J.armL, lerp(-0.1, -0.86, up) - S * a * 0.24, 0, -0.2).set(J.armR, lerp(-0.1, -0.86, up) + S * a * 0.24, 0, 0.2).both(J.elbL, J.elbR, lerp(-0.6, -1.2, up), 0, -0.1);
        grip = [lerp(0.32, 0.62, k), 0, 0];
        palm = [lerp(0.3, 0.78, k), 0, 0.6, 0.05];
        break;
      }
      default: {
        const b = Math.sin(t * 1.5);
        rate = 8;
        legs(0.02, 0.05, -0.03, 0.06, 0.07);
        w.both(J.armL, J.armR, 0.05 + b * 0.02, 0, 0.19).both(J.elbL, J.elbR, -0.24, -0.25, 0);
        h.both(J.armL, J.armR, 0.12 + b * 0.02, 0, 0.2).both(J.elbL, J.elbR, -0.45, 0, 0);
        trunk = 0.02 + b * 0.012;
      }
    }

    w.set(J.trunk, trunk, 0, clamp(-(pl.turnRate ?? 0) * 0.03, -0.18, 0.18));
    w.set(J.head, headX, clamp((rig.yaw - pl.yaw + Math.PI * 5) % TAU - Math.PI, -0.9, 0.9) * 0.8, 0);
    w.set(J.hip, hip);
    w.wantLift = lift;
    w.wantPlant = plant;
    w.hands(grip[0], grip[0], grip[1]).palms(grip[2]);
    const q = damp(rate, dt);
    const l = this.low;
    if (eye) put(l, ...eye);
    else for (let b = J.legL; b <= J.footR; b++) l.want.set(w.want.subarray(b * 3, b * 3 + 3), b * 3);
    w.ease(q);
    w.hop += (hop - w.hop) * q;
    h.set(J.hip).set(J.trunk);
    h.hands(palm[0], palm[0], palm[1]).palms(palm[2]).both(J.handL, J.handR, 0, 0, palm[3] ?? 0);
    h.ease(damp(rate * 0.9, dt));
    this.lean += (lean - this.lean) * damp(10, dt);
    this.roll += (clamp(-(pl.turnRate ?? 0) * Math.min(1, sp / 20) * 0.12, -0.5, 0.5) - this.roll) * damp(7, dt);

    const g = w.fig.root;
    g.rotation.set(this.lean, pl.yaw + Math.PI, this.roll, 'YXZ');
    g.position.copy(pl.p);
    g.position.y = rig.feet;
    g.updateMatrixWorld();
    w.feel(g.matrixWorld, wind, pl.v, dt);
    w.solve(dt);
    w.fig.place();
    const rest = this.mood.update(dt, this.face(dt, pl));
    w.eyes(dt, w.fig.look, clamp(rig.dYaw ?? 0, -1, 1), clamp(-headX * 0.5, -1, 1), rest, this.mood.blink);

    // 1인칭에서 내려다보이는 몸은 가슴을 조금 물려 눈을 가리지 않게 한다
    if (l.fig.visible) {
      for (let i = 0; i < l.rot.length; i++) {
        if (i >= J.legL * 3 && i < J.footR * 3 + 3) l.rot[i] += (l.want[i] - l.rot[i]) * q;
        else l.rot[i] = w.rot[i];
      }
      l.lift = w.lift;
      l.plant = w.plant;
      l.hop = w.hop;
      l.rot[J.trunk * 3] = Math.min(l.rot[J.trunk * 3], 0.04);
      l.rot[J.hip * 3] = 0;
      // 몸은 눈이 보는 쪽에서 크게 벗어나지 않는다
      const ly = rig.yaw + clamp(((pl.yaw - rig.yaw + Math.PI * 5) % TAU) - Math.PI, -0.6, 0.6);
      const b = l.fig.root;
      b.rotation.set(clamp(this.lean, -0.5, 0.2) * 0.5, ly + Math.PI, 0, 'YXZ');
      b.position.copy(g.position);
      b.position.x += Math.sin(rig.yaw) * 0.17;
      b.position.z += Math.cos(rig.yaw) * 0.17;
      b.updateMatrixWorld();
      l.feel(b.matrixWorld, wind, pl.v, dt);
      l.solve(dt);
      l.fig.place();
    }

    // 두 팔은 눈에 매달아 화면 아래쪽에 늘 잘 보이게 둔다
    const y = this.sway;
    y.x += (clamp(rig.dYaw * 0.5, -0.12, 0.12) - y.x) * damp(9, dt);
    y.y += (clamp(-rig.dPitch * 0.4 - rig.dip * 0.35, -0.12, 0.12) - y.y) * damp(9, dt);
    if (h.fig.visible) {
      h.solve();
      const bob = pl.ground && sp > 1 ? Math.abs(C) * 0.02 * run : 0;
      this.m.makeRotationY(Math.PI).setPosition(y.x, -0.17 - 1.332 + y.y + bob, -0.1);
      h.fig.root.matrix.multiplyMatrices(rig.world, this.m);
      h.fig.root.matrixWorldNeedsUpdate = true;
      h.fig.place();
    }
  }
}
