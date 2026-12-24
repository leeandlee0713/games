import * as THREE from 'three';
import { HIP } from '../world/Entity04.js';

/**
 * 외근 중 2층 복도 서쪽 끝에 서 있는 사람.
 * 계단을 올라오는 동안 자리에 서고, 한 번 본 뒤 눈을 돌리거나 가까이 가면 소리 없이 없어진다.
 * 부딪히지도, 쫓아오지도, 의심을 올리지도 않는다.
 */
const SPOT = { x: -6.35, y: 3, z: 2.28, yaw: Math.PI / 2 };
/** 천장에 머리가 닿아 고개가 옆으로 꺾인 채 서 있다 */
const BENT = { hip: HIP + 0.01, lean: 0.03, roll: 0, nLean: 0.16, nRoll: 1.05, tilt: 1.32 };
/** 이보다 가까이 가면 없어진다(m) */
const NEAR = 6.6;
/** 한 번 외근에 나갈 때마다 나타날 확률. 본 뒤로는 그날 밤 다시 나오지 않는다 */
const ODDS = 0.3;
const V = new THREE.Vector3();

export class FarSighting {
  constructor(g, man) {
    this.g = g;
    this.man = man;
    this.reset();
  }

  reset() {
    if (this.on) this.man.hide();
    this.on = false;
    this.force = false;
    this.day = 0;
    this.trip();
  }

  /** 새 외근을 시작한다 */
  trip() {
    this.rolled = false;
    this.chance = false;
  }

  update(dt) {
    const { g } = this;
    if (g.mode !== 'field') {
      if (this.on) this.vanish();
      if (this.rolled) this.trip();
      return;
    }
    const p = g.player;
    if (!this.on) {
      const night = g.s && g.s.day >= 2 && g.s.day <= 4 && this.day !== g.s.day;
      if (!this.rolled && p.zone === 'stairs' && p.pos.y > 0.3) {
        this.rolled = true;
        this.chance = this.force || (night && Math.random() < ODDS);
      }
      if ((this.chance || this.force) && this.clear() && !this.inView()) this.stand();
      else if (this.force && p.zone === 'f2' && this.dist() > NEAR + 0.6) this.stand();
      return;
    }
    // 다른 일이 벌어지면 자리를 비킨다
    if (g.field.view || g.field.presence || g.field.watch || g.pursuit?.chasers?.length || p.zone === 'b1') return this.vanish();
    this.t += dt;
    if (this.dist() < NEAR) return this.vanish();
    if (this.inView()) {
      this.seenT += dt;
      this.away = 0;
    } else this.away += dt;
    if ((this.seenT > 0.2 && this.away > 0.22) || (this.seenT < 0.01 && this.t > 45)) this.vanish();
  }

  dist() {
    const p = this.g.player.pos;
    return Math.hypot(p.x - SPOT.x, p.z - SPOT.z);
  }

  /** 지금 서도 되는가: 계단이나 2층 홀 쪽에 있고, 다른 일이 없다 */
  clear() {
    const { g } = this;
    const { zone, pos } = g.player;
    if (this.day === g.s?.day && !this.force) return false;
    if (zone !== 'stairs' && zone !== 'f2') return false;
    if (pos.y < 0.3 || (zone === 'f2' && pos.x < 5)) return false;
    return !g.dlg.active && !g.field.view && !g.field.presence && !g.field.watch && !g.field.gaze && !g.field.frozen;
  }

  /** 지금 눈에 보이는 자리인가 */
  inView() {
    const { g } = this;
    const e = g.player.eye;
    // 계단 아래에서는 바닥에, 홀 옆쪽에서는 모퉁이에 가린다
    if (e.y < 3.05) return false;
    const at = (x) => e.z + ((SPOT.z - e.z) * (x - e.x)) / (SPOT.x - e.x);
    if (e.x > 7 && (at(7) < 1.6 || at(7) > 3)) return false;
    if (e.x > 5.2 && at(5.2) < 1.4) return false;
    const cam = g.player.cam;
    cam.updateMatrixWorld();
    for (const y of [0.3, 1.3, 2.2]) {
      V.set(SPOT.x, SPOT.y + y, SPOT.z).project(cam);
      if (Math.abs(V.x) < 1.04 && Math.abs(V.y) < 1.04 && V.z < 1) return true;
    }
    return false;
  }

  stand() {
    this.man.show().pose({ ...SPOT, ...BENT, aim: { x: SPOT.x + 12, y: SPOT.y + 1.55, z: SPOT.z } });
    this.man.glow = 2.6;
    this.man.mouth = 0;
    this.on = true;
    this.t = 0;
    this.seenT = 0;
    this.away = 0;
  }

  vanish() {
    this.man.hide();
    this.on = false;
    this.chance = this.force = false;
    // 못 보고 지나쳤으면 다음 외근에 다시 굴린다
    if (this.seenT > 0.2) this.day = this.g.s?.day ?? 0;
  }
}
