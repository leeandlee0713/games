import * as THREE from 'three';
import { clamp, damp, lerp } from '../engine/math.js';
import { land } from '../world/Land.js';

const UP = new THREE.Vector3(0, 1, 0);
const v3 = () => new THREE.Vector3();
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** 앉거나 무릎을 꿇은 채 고개만 돌리는 이들 */
const STILL = new Set(['sit', 'sitWarm', 'mend', 'read', 'cradle', 'flute', 'squat', 'pray', 'lie']);

/**
 * 이야기할 때의 카메라. 전령의 눈에서 미끄러져 나와 이야기하는 이의 얼굴을 비스듬히 잡는다.
 * 두 사람 사이에 서므로 1인칭에서도 3인칭에서도 같은 화면이 된다.
 */
export class Close {
  constructor() {
    /** 다가선 정도. 0 이면 쓰지 않는다 */
    this.k = 0;
    this.who = null;
    this.t = 0;
    this.az = 0;
    this.far = 1.5;
    this.face = v3();
    this.want = v3();
    this.at = v3();
    this.look = v3();
    this.pos = v3();
    this.probe = v3();
    this.quat = new THREE.Quaternion();
    this.q = new THREE.Quaternion();
    this.m = new THREE.Matrix4();
    this.fov = 30;
    this.none = { x: 0, z: 0 };
  }

  /** 얼굴 한가운데의 자리 */
  spot(s, out) {
    const { b, i } = s.a;
    const o = i.head * 3;
    const { p, R } = b;
    const y = 0.115;
    const z = 0.05;
    out.set(p[i.head] + R[o + 1] * y + R[o + 2] * z, p[i.head + 1] + R[o + 4] * y + R[o + 5] * z, p[i.head + 2] + R[o + 7] * y + R[o + 8] * z);
    return out.applyMatrix4(s.fig.root.matrixWorld);
  }

  /** 얼굴에서 az 쪽으로 d 만큼 물러난 자리까지 트여 있는가 */
  clear(s, az, d, game) {
    const { probe, none, face } = this;
    const { solids, village } = game;
    for (let l = 0.35; l < d + 0.2; l += 0.3) {
      const x = face.x + Math.sin(az) * l;
      const z = face.z + Math.cos(az) * l;
      if (face.y - 0.2 < land.height(x, z) + 0.3) return false;
      none.x = none.z = 0;
      solids.push(probe.set(x, face.y - 1.1, z), none);
      if (Math.abs(probe.x - x) + Math.abs(probe.z - z) > 0.02) return false;
      // 눈앞에 불꽃이 너울거리지 않는 쪽으로
      for (const o of village.fires) if (o.flame && Math.abs(o.y - face.y) < 2.4 && Math.hypot(o.x - x, o.z - z) < 1.15) return false;
    }
    return true;
  }

  /** 카메라와 얼굴 사이를 막아선 사람인가. 이야기하는 동안에는 그리지 않는다 */
  blocks(o) {
    if (this.k < 0.4 || o === this.who) return false;
    const { at, face } = this;
    const dx = face.x - at.x;
    const dz = face.z - at.z;
    const l = Math.hypot(dx, dz) || 1;
    const x = o.p.x - at.x;
    const z = o.p.z - at.z;
    const ahead = (x * dx + z * dz) / l;
    const side = Math.abs(x * dz - z * dx) / l;
    return ahead > -0.6 && ahead < l - 0.25 && (side < 0.5 || (ahead < 0.95 && side < 0.8));
  }

  /** 카메라가 설 쪽을 고른다. 얼굴을 반쯤 비스듬히 보는 자리가 먼저다 */
  aim(s, game) {
    const { pl } = game;
    const to = Math.atan2(pl.p.x - s.p.x, pl.p.z - s.p.z);
    const still = STILL.has(s.d.act);
    // 앉은 이는 몸을 돌리지 않으니 고개가 돌아가는 데까지만 간다
    const mid = still ? s.yaw + clamp(wrap(to - s.yaw), -0.95, 0.95) : to;
    this.spot(s, this.face);
    this.far = clamp(Math.hypot(pl.p.x - this.face.x, pl.p.z - this.face.z) - 0.1, 1.15, 1.7);
    const side = still ? -Math.sign(wrap(to - s.yaw)) || 1 : s.i % 2 ? 1 : -1;
    this.az = mid;
    // 앞이 막혔으면 더 다가서 보고, 그래도 막히면 옆으로 돈다
    const { far } = this;
    const near = Math.min(far, 1.15);
    for (const [a, d] of [[0.34, far], [-0.34, far], [0.12, far], [-0.12, far], [0.34, near], [-0.34, near], [0.12, near], [0.62, far], [-0.62, far], [0.62, near], [-0.62, near], [0.95, far], [-0.95, far], [0.95, near], [-0.95, near]]) {
      if (!this.clear(s, mid + a * side, d, game)) continue;
      this.az = mid + a * side;
      this.far = d;
      break;
    }
    this.t = 0;
  }

  update(dt, game) {
    const s = game.talk;
    const { rig } = game;
    if (s && s !== this.who) {
      this.who = s;
      this.aim(s, game);
    }
    if (!this.who) return;
    this.k += ((s ? 1 : 0) - this.k) * damp(s ? 5.5 : 9, dt);
    if (!s && this.k < 0.01) {
      this.k = 0;
      this.who = null;
      return;
    }
    if (s && this.k > 0.996) this.k = 1;
    this.t += dt;
    const w = this.who;
    // 끄덕이거나 몸을 흔들어도 카메라는 느긋하게 따라간다
    this.face.lerp(this.spot(w, this.want), damp(4.5, dt));
    const { size } = w.a;
    const d = this.far * (1 - 0.05 * Math.min(1, this.t / 9));
    const tall = 0.8 * lerp(1, size, 0.6);
    const f = this.face;
    const y = f.y + clamp((rig.pos.y - f.y) * 0.22, -0.16, 0.2) + Math.sin(this.t * 0.7) * 0.003;
    this.at.set(f.x + Math.sin(this.az) * d, y, f.z + Math.cos(this.az) * d);
    this.at.y = Math.max(this.at.y, land.height(this.at.x, this.at.z) + 0.35);
    // 아래쪽에는 말이 적히므로 얼굴을 가운데보다 조금 위에 둔다
    this.look.set(f.x, f.y - tall * 0.105, f.z);
    this.m.lookAt(this.at, this.look, UP);
    this.q.setFromRotationMatrix(this.m);
    const e = this.k * this.k * (3 - 2 * this.k);
    this.pos.lerpVectors(rig.pos, this.at, e);
    this.quat.slerpQuaternions(rig.quat, this.q, e);
    this.fov = lerp(rig.fov, (Math.atan(tall / 2 / d) * 360) / Math.PI, e);
  }
}
