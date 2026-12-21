import * as THREE from 'three';
import type {
  CharacterRig, RigAction, RigLocomotion, RigPlayOptions, RigSocket, RigStance, RigState,
} from '../IAssetProvider';
import { BI, BONE_NAMES } from './CharacterFactory';
import { MAT } from './Materials';

/**
 * 코드로 본 쿼터니언을 움직이는 절차적 캐릭터 리그 (AnimationClip 없음).
 * - 포즈 = 본별 쿼터니언 + 골반 이동(hp). 블렌딩은 nlerp.
 * - 팔은 가슴 좌표계의 2본 IK(손 목표 위치 + 무기 방향), 다리는 필요할 때 골반 좌표계 IK.
 * - 매 프레임 할당 없음: 모든 임시 객체는 미리 만들어 둠.
 *
 * 부호 규약: lean > 0 = 왼쪽(+X)으로 기울임(왼쪽으로 도는 중), lookYaw > 0 = 왼쪽을 봄, aimPitch > 0 = 위.
 */

const NB = BONE_NAMES.length;
const TAU = Math.PI * 2;

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const smooth = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
const sstep = (a: number, b: number, v: number): number => smooth((v - a) / (b - a));
const easeIn = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x;
};

// ───────────────────────── 임시 객체 (모듈 공유) ─────────────────────────

const _e = new THREE.Euler();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _qc = new THREE.Quaternion();
const _qUp = new THREE.Quaternion();
const _qLo = new THREE.Quaternion();
const _qH = new THREE.Quaternion();
const _qS = new THREE.Quaternion();
const _d = new THREE.Vector3();
const _p = new THREE.Vector3();
const _u = new THREE.Vector3();
const _w = new THREE.Vector3();
const _t = new THREE.Vector3();
const _el = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _v = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _m = new THREE.Matrix4();
const X_AXIS = new THREE.Vector3(1, 0, 0);
const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, 1);

// ───────────────────────── 포즈 ─────────────────────────

class Pose {
  readonly q = new Float32Array(NB * 4);
  readonly hp = new Float32Array(3);
  constructor() {
    this.identity();
  }
  identity(): void {
    this.q.fill(0);
    for (let i = 0; i < NB; i++) this.q[i * 4 + 3] = 1;
    this.hp.fill(0);
  }
  copy(o: Pose): void {
    this.q.set(o.q);
    this.hp.set(o.hp);
  }
  get(i: number, out: THREE.Quaternion): THREE.Quaternion {
    const o = i * 4;
    return out.set(this.q[o], this.q[o + 1], this.q[o + 2], this.q[o + 3]);
  }
  set(i: number, q: THREE.Quaternion): void {
    const o = i * 4;
    this.q[o] = q.x;
    this.q[o + 1] = q.y;
    this.q[o + 2] = q.z;
    this.q[o + 3] = q.w;
  }
  ident(i: number): void {
    const o = i * 4;
    this.q[o] = 0;
    this.q[o + 1] = 0;
    this.q[o + 2] = 0;
    this.q[o + 3] = 1;
  }
  setE(i: number, x: number, y: number, z: number): void {
    _e.set(x, y, z, 'XYZ');
    _qa.setFromEuler(_e);
    this.set(i, _qa);
  }
  /** 로컬 후곱 (q = q · R) */
  mulE(i: number, x: number, y: number, z: number): void {
    if (x === 0 && y === 0 && z === 0) return;
    _e.set(x, y, z, 'XYZ');
    _qb.setFromEuler(_e);
    this.get(i, _qa).multiply(_qb);
    this.set(i, _qa);
  }
  /** 부모 좌표계 전곱 (q = R · q) */
  preE(i: number, x: number, y: number, z: number): void {
    if (x === 0 && y === 0 && z === 0) return;
    _e.set(x, y, z, 'XYZ');
    _qb.setFromEuler(_e);
    this.get(i, _qa).premultiply(_qb);
    this.set(i, _qa);
  }
}

const UPPER_MASK = new Uint8Array(NB);
for (let i = BI.spine; i <= BI.handR; i++) UPPER_MASK[i] = 1;

/** out = nlerp(a, b, t) — out 은 a 또는 b 와 같아도 됨 */
function blendPose(out: Pose, a: Pose, b: Pose, t: number, mask?: Uint8Array): void {
  if (t <= 0) {
    if (out !== a) {
      if (!mask) out.copy(a);
      else for (let i = 0; i < NB; i++) if (mask[i]) for (let k = 0; k < 4; k++) out.q[i * 4 + k] = a.q[i * 4 + k];
    }
    return;
  }
  const t1 = 1 - t;
  for (let i = 0; i < NB; i++) {
    if (mask && !mask[i]) {
      if (out !== a) for (let k = 0; k < 4; k++) out.q[i * 4 + k] = a.q[i * 4 + k];
      continue;
    }
    const o = i * 4;
    const ax = a.q[o], ay = a.q[o + 1], az = a.q[o + 2], aw = a.q[o + 3];
    let bx = b.q[o], by = b.q[o + 1], bz = b.q[o + 2], bw = b.q[o + 3];
    if (ax * bx + ay * by + az * bz + aw * bw < 0) {
      bx = -bx; by = -by; bz = -bz; bw = -bw;
    }
    const x = ax * t1 + bx * t, y = ay * t1 + by * t, z = az * t1 + bz * t, w = aw * t1 + bw * t;
    const n = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1);
    out.q[o] = x * n;
    out.q[o + 1] = y * n;
    out.q[o + 2] = z * n;
    out.q[o + 3] = w * n;
  }
  if (!mask) for (let k = 0; k < 3; k++) out.hp[k] = a.hp[k] * t1 + b.hp[k] * t;
  else if (out !== a) out.hp.set(a.hp);
}

// ───────────────────────── 상체 키 (가슴 좌표계, 표준 남성 단위) ─────────────────────────

type V3 = [number, number, number];
const KR = 0, KRD = 3, KRM = 6, KL = 7, KLD = 10, KLM = 13, KYAW = 14, KPIT = 15, KROL = 16, KHED = 17, KTWO = 18, KRP = 19, KLP = 22;
const KLEN = 25;

interface KeyDef {
  r?: V3; rd?: V3; rm?: number; rp?: V3;
  l?: V3; ld?: V3; lm?: number; lp?: V3;
  yaw?: number; pitch?: number; roll?: number; head?: number; two?: boolean;
}

/**
 * r/l: 손바닥 목표 (가슴 본 원점 기준), rd/ld: 손 +Z(= 무기 축) 방향,
 * rm/lm: 0 = 손 +Y 를 아래팔 쪽으로, 1 = 손 +Y 를 위(가슴 +Y)로 (활·조총),
 * two: 양손 무기 — 오른손 방향을 오른손→왼손으로 계산.
 */
function K(d: KeyDef, base?: Float32Array): Float32Array {
  const k = base ? base.slice() : new Float32Array(KLEN);
  if (!base) {
    k.set([-0.21, -0.42, 0.06], KR);
    k.set([0, 0, 1], KRD);
    k.set([0.21, -0.42, 0.06], KL);
    k.set([0, 0, 1], KLD);
    k.set([-0.45, -1, -0.45], KRP);
    k.set([0.45, -1, -0.45], KLP);
  }
  if (d.r) k.set(d.r, KR);
  if (d.rd) k.set(d.rd, KRD);
  if (d.rm !== undefined) k[KRM] = d.rm;
  if (d.rp) k.set(d.rp, KRP);
  if (d.l) k.set(d.l, KL);
  if (d.ld) k.set(d.ld, KLD);
  if (d.lm !== undefined) k[KLM] = d.lm;
  if (d.lp) k.set(d.lp, KLP);
  if (d.yaw !== undefined) k[KYAW] = d.yaw;
  if (d.pitch !== undefined) k[KPIT] = d.pitch;
  if (d.roll !== undefined) k[KROL] = d.roll;
  if (d.head !== undefined) k[KHED] = d.head;
  if (d.two !== undefined) k[KTWO] = d.two ? 1 : 0;
  return k;
}

function lerpKey(out: Float32Array, a: Float32Array, b: Float32Array, t: number): void {
  for (let i = 0; i < KLEN; i++) {
    if (i === KRM || i === KLM || i === KTWO) out[i] = t < 0.5 ? a[i] : b[i];
    else out[i] = a[i] + (b[i] - a[i]) * t;
  }
}

const NEUTRAL = K({});
const REINS = K({ r: [-0.08, -0.22, 0.33], l: [0.08, -0.22, 0.33], rd: [0.3, 0, 1], ld: [-0.3, 0, 1] });
// 달구지 몰기: 두 손을 가슴 앞으로 내밀어 고삐를 쥠
const DRIVE_REINS = K({ r: [-0.1, -0.1, 0.36], l: [0.1, -0.1, 0.36], rd: [0.35, -0.2, 1], ld: [-0.35, -0.2, 1], rp: [-0.7, -1, -0.2], lp: [0.7, -1, -0.2] });
// 가마꾼: 채를 오른 어깨에 얹고 오른손은 어깨 앞, 왼손은 가슴 앞을 가로질러 채를 잡음 (아래팔이 위로 섬)
const CARRY_POLE = K({ r: [-0.16, 0.25, 0.15], rd: [0, 0, 1], l: [-0.11, 0.24, 0.33], ld: [0, 0, 1], rp: [-0.4, -1, 0.1], lp: [0.5, -1, 0.3] });
// 주먹
const FIST_GUARD = K({ r: [-0.09, 0.2, 0.26], rd: [0, 0.35, 1], l: [0.11, 0.24, 0.33], ld: [0, 0.35, 1], yaw: -0.25, pitch: 0.05, rp: [-0.6, -1, -0.1], lp: [0.6, -1, -0.1] });
const FIST_BLOCK = K({ r: [-0.07, 0.34, 0.21], rd: [0.2, 1, 0.2], l: [0.07, 0.36, 0.22], ld: [-0.2, 1, 0.2], pitch: 0.1, rp: [-0.3, -1, 0], lp: [0.3, -1, 0] });
const JAB_C = K({ l: [0.11, 0.23, 0.24] }, FIST_GUARD);
const JAB_I = K({ l: [0.05, 0.27, 0.6], ld: [0, 0, 1], yaw: -0.4, lp: [0.9, -0.4, 0] }, FIST_GUARD);
const CROSS_C = K({ r: [-0.11, 0.2, 0.2] }, FIST_GUARD);
const CROSS_I = K({ r: [-0.03, 0.27, 0.6], rd: [0, 0, 1], yaw: 0.45, rp: [-0.9, -0.4, 0] }, FIST_GUARD);
const UPPER_C = K({ r: [-0.13, -0.06, 0.2], rd: [0, 1, 0.2], yaw: -0.35, pitch: 0.12 }, FIST_GUARD);
const UPPER_I = K({ r: [-0.05, 0.36, 0.34], rd: [0, 1, 0.3], yaw: 0.25, pitch: -0.15, rp: [-0.6, -1, 0.2] }, FIST_GUARD);
// 한손 무기 (방망이·도리깨·환도·비수)
const BLADE_GUARD = K({ r: [-0.15, 0.0, 0.3], rd: [0.05, 0.78, 0.62], l: [0.14, 0.04, 0.22], ld: [0, 0.4, 1], yaw: -0.15 });
const BLADE_BLOCK = K({ r: [-0.2, 0.2, 0.3], rd: [1, 0.35, 0.15], l: [0.09, 0.1, 0.27], yaw: -0.05, rp: [-0.8, -1, 0] });
const SL0_C = K({ r: [-0.42, 0.18, 0.04], rd: [-0.55, 0.55, -0.62], l: [0.15, 0.05, 0.25], yaw: -0.45, rp: [-0.6, -0.6, -0.6] });
const SL0_I = K({ r: [0.16, 0.05, 0.42], rd: [0.8, 0.08, 0.6], l: [0.18, -0.05, 0.15], yaw: 0.4, rp: [-0.3, -1, -0.2] });
const SL1_C = K({ r: [0.18, 0.22, 0.22], rd: [0.85, 0.45, -0.25], l: [0.15, 0.0, 0.18], yaw: 0.45, rp: [-0.2, -1, -0.4] });
const SL1_I = K({ r: [-0.4, 0.02, 0.36], rd: [-0.85, 0.05, 0.52], l: [0.2, -0.05, 0.12], yaw: -0.4, rp: [-0.8, -0.5, -0.2] });
const SL2_C = K({ r: [-0.1, 0.5, -0.04], rd: [0, 0.35, -0.94], l: [0.1, 0.28, 0.12], pitch: -0.2, rp: [-0.9, 0.2, 0] });
const SL2_I = K({ r: [-0.04, -0.06, 0.48], rd: [0, -0.35, 0.94], l: [0.12, -0.1, 0.2], pitch: 0.32 });
const HV_C = K({ r: [-0.06, 0.55, -0.1], rd: [0, 0.2, -0.98], l: [0.0, 0.52, -0.06], ld: [0, 0.2, -0.98], pitch: -0.3, rp: [-0.9, 0.2, 0], lp: [0.9, 0.2, 0] });
const HV_I = K({ r: [-0.03, -0.18, 0.46], rd: [0, -0.6, 0.8], l: [0.02, -0.15, 0.4], ld: [0, -0.6, 0.8], pitch: 0.5 });
const TH_C = K({ r: [-0.18, -0.02, -0.06], rd: [0, 0.05, 1], l: [0.16, 0.08, 0.28], yaw: -0.3 });
const TH_I = K({ r: [-0.04, 0.08, 0.56], rd: [0, 0, 1], l: [0.2, 0.0, 0.05], yaw: 0.35, pitch: 0.12, rp: [-0.7, -1, 0] });
const PARRY_1 = K({ r: [0.12, 0.26, 0.36], rd: [0.3, 0.9, 0.25], yaw: 0.2 }, BLADE_GUARD);
const PARRY_2 = K({ r: [-0.36, 0.3, 0.3], rd: [-0.6, 0.7, 0.3], yaw: -0.35 }, BLADE_GUARD);
// 장병기 (양손)
const POLE_GUARD = K({ two: true, r: [-0.13, -0.18, 0.06], l: [0.03, -0.06, 0.42], yaw: -0.2, lp: [0.6, -1, 0] });
const POLE_BLOCK = K({ two: true, r: [-0.24, 0.12, 0.28], l: [0.24, 0.22, 0.3], rp: [-0.8, -1, 0], lp: [0.8, -1, 0] });
const P0_C = K({ r: [-0.14, -0.14, -0.08], l: [0.02, -0.04, 0.3] }, POLE_GUARD);
const P0_I = K({ r: [-0.06, -0.04, 0.34], l: [0.02, 0.02, 0.6], pitch: 0.1, yaw: 0.1 }, POLE_GUARD);
const P1_C = K({ r: [-0.1, -0.12, 0.1], l: [-0.3, -0.02, 0.4], yaw: -0.4 }, POLE_GUARD);
const P1_I = K({ r: [-0.05, -0.1, 0.18], l: [0.3, -0.02, 0.4], yaw: 0.4 }, POLE_GUARD);
const P2_C = K({ r: [-0.1, 0.1, -0.05], l: [0.0, 0.45, 0.2], pitch: -0.15 }, POLE_GUARD);
const P2_I = K({ r: [-0.08, -0.12, 0.15], l: [0.0, -0.1, 0.5], pitch: 0.3 }, POLE_GUARD);
const PH_C = K({ r: [-0.1, 0.25, -0.1], l: [0.0, 0.55, 0.1], pitch: -0.25 }, POLE_GUARD);
const PH_I = K({ r: [-0.05, -0.05, 0.2], l: [0.0, -0.25, 0.5], pitch: 0.5 }, POLE_GUARD);
const PT_C = K({ r: [-0.12, -0.12, -0.1], l: [0.0, -0.02, 0.3] }, POLE_GUARD);
const PT_I = K({ r: [-0.06, -0.02, 0.38], l: [0.0, 0.04, 0.62], pitch: 0.08, yaw: 0.2 }, POLE_GUARD);
// 활
const BOW_IDLE = K({ l: [0.19, -0.32, 0.16], ld: [0, 0, 1], lm: 1 });
const BOW_NOCK = K({ l: [0.0, 0.24, 0.56], ld: [0, 0, 1], lm: 1, r: [-0.02, 0.23, 0.42], rd: [0, 0, 1], lp: [1, -0.3, 0], rp: [-0.8, -0.6, -0.2] });
const BOW_DRAW = K({ r: [-0.07, 0.3, 0.07], rd: [0, 0, 1], rp: [-0.8, 0.1, -0.6] }, BOW_NOCK);
const BOW_REL = K({ r: [-0.24, 0.32, -0.06], rd: [-0.3, 0.2, -1], rp: [-0.8, 0.1, -0.6] }, BOW_NOCK);
// 조총
const GUN_PORT = K({ r: [-0.1, -0.12, 0.22], rd: [0.25, 0.95, 0.2], l: [-0.02, 0.16, 0.29], ld: [0.25, 0.95, 0.2] });
const GUN_AIM = K({ r: [-0.1, 0.27, 0.24], rd: [0, 0, 1], rm: 1, l: [-0.09, 0.24, 0.55], ld: [0, 0, 1], rp: [-1, -0.6, 0], lp: [0.3, -1, 0] });
const GUN_RECOIL = K({ r: [-0.1, 0.3, 0.16], rd: [0, 0.28, 0.96], l: [-0.09, 0.27, 0.47], ld: [0, 0.28, 0.96], pitch: -0.1 }, GUN_AIM);
const RELOAD = K({ r: [-0.04, -0.16, 0.3], rd: [0, 1, 0.1], rm: 0, l: [0.02, 0.42, 0.33], ld: [0, -1, 0.2], lm: 0, pitch: 0.12, head: 0.15 });
// 던지기
const THROW_IDLE = K({ r: [-0.21, -0.36, 0.12] });
const THROW_AIM = K({ r: [-0.26, 0.3, -0.14], rd: [0, 0.5, -0.8], l: [0.18, 0.18, 0.45], yaw: -0.35, rp: [-1, -0.3, -0.2] });
const THROW_REL = K({ r: [-0.03, 0.18, 0.58], rd: [0, 0, 1], l: [0.2, -0.1, 0.05], yaw: 0.4, pitch: 0.15 });
const THROW_FOL = K({ r: [0.08, -0.15, 0.4], rd: [0, -0.5, 1], l: [0.2, -0.2, 0.0], yaw: 0.5, pitch: 0.25 });
// 초롱
const LANTERN = K({ l: [0.16, -0.26, 0.3], ld: [0, 0, 1], lm: 1 });
// 기타 동작
const INTERACT = K({ r: [-0.1, -0.12, 0.5], rd: [0, -0.3, 1], pitch: 0.25 });
const POINT = K({ r: [-0.1, 0.28, 0.6], rd: [0, 0, 1], rp: [-0.8, -0.6, 0] });
const WHISTLE = K({ r: [-0.02, 0.32, 0.15], rd: [0, 1, 0.2], head: -0.12, rp: [-1, -0.4, 0] });
const EAT_HOLD = K({ r: [-0.06, 0.05, 0.28], l: [0.05, 0.02, 0.28], ld: [0, 0, 1], lm: 1, pitch: 0.1 });
const EAT_MOUTH = K({ r: [-0.03, 0.3, 0.14], rd: [0, 1, 0.3] }, EAT_HOLD);
const SMOKE_MOUTH = K({ r: [-0.03, 0.31, 0.15], rd: [0, 0.3, 1], rp: [-1, -0.5, 0] });
const SMOKE_LOW = K({ r: [-0.15, 0.0, 0.25], rd: [0, 0.3, 1] });
// 쉬는 자세 (가슴 좌표: x 왼쪽+, y 위, z 앞)
const ARMS_CROSSED = K({ r: [0.11, -0.13, 0.17], rd: [1, 0.1, 0.1], l: [-0.11, -0.1, 0.14], ld: [-1, 0.1, 0.1], rp: [-1, -0.7, 0.4], lp: [1, -0.7, 0.4] });
const HANDS_BEHIND = K({ r: [-0.04, -0.44, -0.19], rd: [0, -1, -0.2], l: [0.04, -0.43, -0.19], ld: [0, -1, -0.2], rp: [-1, -0.2, -0.4], lp: [1, -0.2, -0.4] });
const HANDS_HIPS = K({ r: [-0.21, -0.36, 0.02], rd: [0.3, -1, 0.4], l: [0.21, -0.36, 0.02], ld: [-0.3, -1, 0.4], rp: [-1, 0.1, -0.3], lp: [1, 0.1, -0.3] });
const HANDS_FRONT = K({ r: [-0.02, -0.38, 0.17], rd: [1, -0.2, 0.3], l: [0.03, -0.36, 0.18], ld: [-1, -0.2, 0.3], rp: [-1, -0.6, 0], lp: [1, -0.6, 0] });
const TALK_A = K({ r: [-0.16, -0.2, 0.3], rd: [0.2, 0.3, 1], l: [0.13, -0.36, 0.12], ld: [0, -1, 0.3], rp: [-1, -0.8, 0], lp: [1, -0.6, 0] });
const TALK_B = K({ r: [-0.24, -0.06, 0.34], rd: [-0.3, 0.5, 1], l: [0.18, -0.2, 0.28], ld: [0.2, 0.3, 1], rp: [-1, -0.8, 0], lp: [1, -0.8, 0] });
const PUSH_C = K({ r: [-0.12, 0.12, 0.12], l: [0.12, 0.12, 0.12], rd: [0, 1, 0], ld: [0, 1, 0], pitch: -0.05, rp: [-1, -0.6, 0], lp: [1, -0.6, 0] });
const PUSH_I = K({ r: [-0.15, 0.15, 0.58], l: [0.15, 0.15, 0.58], pitch: 0.2 }, PUSH_C);
const SK_GRAB = K({ l: [0.04, 0.32, 0.45], ld: [0, 0, 1], r: [-0.18, 0.0, -0.05], rd: [0, 0, 1], yaw: -0.2, lp: [1, -0.5, 0] });
const SK_STAB = K({ r: [-0.02, 0.15, 0.5], rd: [0, 0, 1], yaw: 0.2, pitch: 0.12, rp: [-0.8, -1, 0] }, SK_GRAB);

// ───────────────────────── 노 젓기 (나룻배와 공유) ─────────────────────────

/**
 * 나룻배 노 손잡이 궤적. 좌표 = 노 젓는 사람 루트(= 배 saddle) 기준 m, +Z = 뱃머리.
 * 노좆(축 핀)은 ROW_PIVOT, 손잡이는 사람 앞 허리~가슴 높이에서 좌우로 8자를 그림.
 * VehicleFactory 의 veh_boat 와 ProceduralRig 의 'row' 가 같은 함수를 써서 손과 노가 맞물립니다.
 */
export const ROW_PIVOT: Readonly<V3> = [0.95, 0.3, -0.8];
/** 노 젓기 주기 (Hz) — 속도 ∝, 정지 시 느린 흔들기 */
export function rowRate(speed: number): number {
  return 0.28 + 0.26 * clamp(Math.abs(speed), 0, 3.2);
}
/** 노 젓기 진폭 0.3(정지)~1 */
export function rowAmp(speed: number): number {
  return 0.3 + 0.7 * clamp(Math.abs(speed) / 2.4, 0, 1);
}
/** 손잡이 위치 (phase 라디안) */
export function rowHandle(phase: number, amp: number, out: THREE.Vector3): THREE.Vector3 {
  const sn = Math.sin(phase);
  return out.set(0.02 + 0.16 * amp * sn, 1.06 + 0.04 * amp * Math.sin(phase * 2), 0.4 + 0.05 * amp * Math.cos(phase));
}

// ───────────────────────── 동작 표 ─────────────────────────

const FULL_BODY: ReadonlySet<RigAction> = new Set<RigAction>([
  'hit', 'stagger', 'knockdown', 'getup', 'death', 'roll', 'vault', 'climb', 'land_hard', 'bind', 'struggle',
]);

const DEFAULT_DUR: Record<RigAction, number> = {
  attack_light: 0.45, attack_heavy: 0.8, attack_thrust: 0.5, throw: 0.55, shoot: 0.35, bow_release: 0.35,
  reload: 2.0, block_hit: 0.3, parry: 0.4, hit: 0.35, stagger: 0.7, knockdown: 0.9, getup: 1.1, death: 1.2,
  roll: 0.7, vault: 0.7, climb: 1.0, land_hard: 0.6, interact: 0.7, bind: 2.5, struggle: 1.5, eat: 2.5,
  smoke: 3.0, push: 0.5, point: 1.2, stealth_kill: 1.4, whistle: 1.2,
};

const UPRIGHT: ReadonlySet<RigLocomotion> = new Set<RigLocomotion>(['idle', 'walk', 'run', 'sprint', 'crouch', 'crouch_walk', 'jump', 'fall', 'mounted', 'rest_cross', 'rest_behind', 'rest_hips', 'rest_front', 'rest_lean', 'rest_pipe', 'talk']);
/** 쉬는 자세 — 천천히 바꿔 앉고 일어섬 */
const REST_LOCO: ReadonlySet<RigLocomotion> = new Set<RigLocomotion>(['rest_cross', 'rest_behind', 'rest_hips', 'rest_front', 'rest_lean', 'rest_pipe', 'talk', 'squat', 'sit_ground', 'kneel_work']);
const CYCLE: Partial<Record<RigLocomotion, number>> = { walk: 1.3, run: 1.8, sprint: 2.2, crouch_walk: 0.9, hang_move: 0.7, swim: 1.2, mounted: 2.6, carry: 1.2 };
const LOCO_LIST: readonly RigLocomotion[] = ['idle', 'walk', 'run', 'sprint', 'crouch', 'crouch_walk', 'jump', 'fall', 'hang', 'hang_move', 'swim', 'downed', 'dead', 'sit', 'mounted', 'bound', 'cower', 'drive', 'row', 'carry', 'rest_cross', 'rest_behind', 'rest_hips', 'rest_front', 'rest_lean', 'rest_pipe', 'talk', 'squat', 'sit_ground', 'kneel_work'];
/** 탈것 자세: 손이 고삐·노·가마채에 묶여 있으므로 자세(stance)·상체 동작 오버레이·조준 피치를 억제 */
const VEHICLE_LOCO: ReadonlySet<RigLocomotion> = new Set<RigLocomotion>(['drive', 'row', 'carry']);
const STANCE_LIST: readonly RigStance[] = ['none', 'fist', 'blunt', 'blade', 'polearm', 'bow', 'gun', 'throw', 'lantern'];

interface BowStringRef {
  top: THREE.Object3D;
  bot: THREE.Object3D;
  tipY: number;
  tipZ: number;
  restZ: number;
}

// ───────────────────────── 리그 ─────────────────────────

export class ProceduralRig implements CharacterRig {
  readonly root: THREE.Object3D;
  readonly height: number;
  readonly assetId: string;

  private readonly mesh: THREE.SkinnedMesh;
  private readonly bones: THREE.Bone[] = [];
  private readonly hipsRest = new THREE.Vector3();
  private readonly s: number;
  private readonly w: number;
  // 골격 치수 (현재 체형, m)
  private readonly jArm: [THREE.Vector3, THREE.Vector3]; // [R, L] 가슴 좌표계 위팔 관절
  private readonly armL1: number;
  private readonly armL2: number;
  private readonly jLeg: [THREE.Vector3, THREE.Vector3]; // [R, L] 골반 좌표계 넓적다리 관절
  private readonly legL1: number;
  private readonly legL2: number;
  private readonly spinePos = new THREE.Vector3();
  private readonly chestPos = new THREE.Vector3();
  private readonly chestRestY: number;

  // 포즈 버퍼
  private readonly pLoco = new Pose();
  private readonly pBase = new Pose();
  private readonly pAct = new Pose();
  private readonly pOut = new Pose();
  private readonly pFrom = new Pose();
  private readonly pLast = new Pose();
  private readonly pT1 = new Pose();
  private readonly kTmp = new Float32Array(KLEN);
  private readonly pT2 = new Pose();
  private readonly baseKey = new Float32Array(KLEN);
  private readonly actKey = new Float32Array(KLEN);

  // 상태
  private time = 0;
  private phase = 0;
  private draw = 0;
  private stateKey = -1;
  private fadeT = 1;
  private fadeDur = 0.15;
  private loco: RigLocomotion = 'idle';
  private stanceOn = false;
  private rowPhase = 0;
  private rowA = 0.3;
  private readonly driveKey = new Float32Array(KLEN);

  // 1회성 동작
  private act: RigAction | null = null;
  private actT = 0;
  private actDur = 1;
  private actVar = 0;
  private actWind = 0;
  private actActive = 0;
  private actFull = false;
  private actKick = false;
  private actRelease = -1;
  private actStop = -1;
  private readonly seqK: (Float32Array | null)[] = [null, null, null, null, null, null, null, null];
  private readonly seqT = new Float32Array(8);
  private seqN = 0;

  // 소켓·부착물
  private readonly sockets: Record<RigSocket, THREE.Object3D>;
  private readonly attached: Record<RigSocket, THREE.Object3D | null> = { handR: null, handL: null, back: null, hip: null, head: null, chest: null };
  private bowString: BowStringRef | null = null;

  // 피격 번쩍임
  private flashT = 0;
  private flashDur = 0;
  private flashMat: THREE.MeshStandardMaterial | null = null;

  constructor(root: THREE.Object3D, mesh: THREE.SkinnedMesh, height: number, assetId: string) {
    this.root = root;
    this.mesh = mesh;
    this.height = height;
    this.assetId = assetId;
    const byName = new Map<string, THREE.Bone>();
    for (const b of mesh.skeleton.bones) byName.set(b.name, b);
    for (const n of BONE_NAMES) {
      const b = byName.get(n);
      if (!b) throw new Error(`ProceduralRig: bone '${n}' missing in ${assetId}`);
      this.bones.push(b);
    }
    const B = this.bones;
    this.hipsRest.copy(B[BI.hips].position);
    this.s = this.hipsRest.y / 0.95;
    this.w = Math.abs(B[BI.armL_up].position.x + B[BI.shoulderL].position.x) / (0.19 * this.s) || 1;
    this.spinePos.copy(B[BI.spine].position);
    this.chestPos.copy(B[BI.chest].position);
    this.chestRestY = this.hipsRest.y + this.spinePos.y + this.chestPos.y;
    this.jArm = [
      B[BI.shoulderR].position.clone().add(B[BI.armR_up].position),
      B[BI.shoulderL].position.clone().add(B[BI.armL_up].position),
    ];
    this.armL1 = B[BI.armL_lo].position.length();
    this.armL2 = B[BI.handL].position.length();
    this.jLeg = [B[BI.legR_up].position.clone(), B[BI.legL_up].position.clone()];
    this.legL1 = B[BI.legL_lo].position.length();
    this.legL2 = B[BI.footL].position.length();

    const s = this.s;
    const mk = (parent: THREE.Object3D, name: string, x: number, y: number, z: number, dir?: V3): THREE.Object3D => {
      const o = new THREE.Object3D();
      o.name = name;
      o.position.set(x, y, z);
      if (dir) o.quaternion.setFromUnitVectors(FWD, _v.set(dir[0], dir[1], dir[2]).normalize());
      parent.add(o);
      return o;
    };
    this.sockets = {
      handR: B[BI.handR],
      handL: B[BI.handL],
      back: mk(B[BI.chest], 'socket_back', 0, 0.03 * s, -0.17 * s, [-0.45, 0.89, 0]),
      hip: mk(B[BI.hips], 'socket_hip', 0.17 * s * this.w, -0.03 * s, 0.05 * s, [0.12, -0.45, -0.88]),
      head: mk(B[BI.head], 'socket_head', 0, 0.17 * s, 0),
      chest: mk(B[BI.chest], 'socket_chest', 0, 0.05 * s, 0.14 * s),
    };
    this.mesh.material = MAT.character;
  }

  // ───────────────────────── 공개 API ─────────────────────────

  update(dt: number, st: RigState): void {
    const d = clamp(dt, 0, 0.1);
    this.time += d;
    const loco = st.locomotion;
    // 상태 변화 → 직전 출력에서 교차 페이드
    const li = LOCO_LIST.indexOf(loco);
    const key = li * 64 + STANCE_LIST.indexOf(st.stance) * 4 + (st.aiming ? 2 : 0) + (st.blocking ? 1 : 0);
    if (key !== this.stateKey) {
      if (this.stateKey >= 0) {
        const locoChanged = loco !== this.loco;
        this.pFrom.copy(this.pLast);
        this.fadeT = 0;
        this.fadeDur = locoChanged ? (REST_LOCO.has(loco) || REST_LOCO.has(this.loco) ? 0.5 : 0.15) : st.blocking ? 0.08 : 0.12;
      }
      this.stateKey = key;
      this.loco = loco;
    }
    // 보행 위상
    const cyc = CYCLE[loco];
    if (cyc) {
      const sp = loco === 'hang_move' ? Math.max(0.5, st.speed) : st.speed;
      this.phase = (this.phase + (sp * d * TAU) / cyc) % (TAU * 1000);
    }
    if (loco === 'row') {
      this.rowPhase = (this.rowPhase + d * TAU * rowRate(st.speed)) % (TAU * 1000);
      this.rowA += (rowAmp(st.speed) - this.rowA) * (1 - Math.exp(-3 * d));
      // 배(veh_boat)가 노를 같은 위상으로 움직이도록 공개
      const ud = this.root.userData;
      ud.rowPhase = this.rowPhase;
      ud.rowAmp = this.rowA;
    }
    const drawTarget = st.stance === 'bow' && st.aiming ? clamp(st.drawProgress, 0, 1) : 0;
    this.draw += (drawTarget - this.draw) * (1 - Math.exp(-18 * d));

    // 1) 이동 자세
    this.genLoco(this.pLoco, loco, st.speed);
    // 2) 자세(stance) 상체
    this.pBase.copy(this.pLoco);
    this.stanceOn = this.computeStanceKey(st, this.baseKey);
    if (this.stanceOn) this.applyKey(this.pBase, this.baseKey);
    // 3) 1회성 동작
    this.pOut.copy(this.pBase);
    if (this.act) this.evalAction(d, st);
    // 4) 가산: 기울기·시선·조준 피치
    this.applyAdditive(this.pOut, st);
    // 5) 교차 페이드
    if (this.fadeT < this.fadeDur) {
      this.fadeT += d;
      blendPose(this.pOut, this.pFrom, this.pOut, smooth(this.fadeT / this.fadeDur));
    }
    this.pLast.copy(this.pOut);
    // 6) 본 적용
    const q = this.pOut.q;
    for (let i = 1; i < NB; i++) this.bones[i].quaternion.set(q[i * 4], q[i * 4 + 1], q[i * 4 + 2], q[i * 4 + 3]);
    const hp = this.pOut.hp;
    this.bones[BI.hips].position.set(this.hipsRest.x + hp[0], this.hipsRest.y + hp[1], this.hipsRest.z + hp[2]);
    // 7) 활시위, 번쩍임
    this.updateBowString();
    this.updateFlash(d);
  }

  play(action: RigAction, opts: RigPlayOptions = {}): void {
    this.act = action;
    this.actT = 0;
    this.actVar = Math.floor(opts.variant ?? 0);
    this.actRelease = -1;
    this.actStop = -1;
    this.actFull = FULL_BODY.has(action);
    this.actKick = false;
    const hasPhases = opts.windup !== undefined || opts.active !== undefined || opts.recovery !== undefined;
    let dur = opts.duration ?? DEFAULT_DUR[action];
    let wind = dur * 0.4;
    let active = dur * 0.15;
    if (hasPhases) {
      wind = Math.max(0.02, opts.windup ?? 0.2);
      active = Math.max(0, opts.active ?? 0.08);
      const rec = Math.max(0.05, opts.recovery ?? 0.25);
      dur = wind + active + rec;
    }
    this.actDur = Math.max(0.05, dur);
    this.actWind = wind;
    this.actActive = active;
    this.buildSequence(action);
  }

  isPlaying(action?: RigAction): boolean {
    if (!this.act || this.actT >= this.actDur || this.actStop >= 0) return false;
    return !action || action === this.act;
  }

  stop(): void {
    if (this.act && this.actStop < 0) this.actStop = 0;
  }

  attach(slot: RigSocket, obj: THREE.Object3D | null): void {
    const prev = this.attached[slot];
    if (prev && prev !== obj) {
      prev.removeFromParent();
      if (slot === 'handL') this.bowString = null;
    }
    this.attached[slot] = obj;
    if (!obj) return;
    this.sockets[slot].add(obj);
    if (slot === 'handL') {
      const bs = obj.userData?.bowString as { tipY: number; tipZ: number; restZ: number } | undefined;
      const top = obj.getObjectByName('bowStringTop');
      const bot = obj.getObjectByName('bowStringBot');
      this.bowString = bs && top && bot ? { top, bot, tipY: bs.tipY, tipZ: bs.tipZ, restZ: bs.restZ } : null;
    }
  }

  getSocketWorld(slot: RigSocket, out: THREE.Vector3): THREE.Vector3 {
    return this.sockets[slot].getWorldPosition(out);
  }

  flash(duration: number): void {
    this.flashDur = Math.max(0.01, duration);
    this.flashT = this.flashDur;
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  dispose(): void {
    for (const k of Object.keys(this.attached) as RigSocket[]) {
      this.attached[k]?.removeFromParent();
      this.attached[k] = null;
    }
    this.bowString = null;
    this.mesh.material = MAT.character;
    if (this.flashMat) {
      this.flashMat.dispose();
      this.flashMat = null;
    }
    this.mesh.skeleton.dispose();
    this.root.removeFromParent();
  }

  // ───────────────────────── IK ─────────────────────────

  /**
   * 2본 해석 IK. 관절 J, 목표 T, 극(pole) P 모두 같은 좌표계 F.
   * hinge = +1: 아래 마디가 위 마디의 +Z 쪽으로 굽음(팔꿈치), -1: -Z 쪽(무릎).
   * 결과: _qUp(F 기준 위 마디 회전), _qLo(위 마디 기준), _w(아래 마디 방향, F)
   */
  private solve2(jx: number, jy: number, jz: number, L1: number, L2: number, tx: number, ty: number, tz: number, px: number, py: number, pz: number, hinge: number): void {
    _d.set(tx - jx, ty - jy, tz - jz);
    let dist = _d.length();
    if (dist < 1e-5) {
      _d.set(0, -1, 0);
      dist = 1e-5;
    } else _d.multiplyScalar(1 / dist);
    dist = clamp(dist, Math.abs(L1 - L2) + 1e-3, (L1 + L2) * 0.9995);
    const cosA = clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    _p.set(px, py, pz);
    _p.addScaledVector(_d, -_p.dot(_d));
    if (_p.lengthSq() < 1e-8) {
      _p.set(0, 0, 1).addScaledVector(_d, -_d.z);
      if (_p.lengthSq() < 1e-8) _p.set(1, 0, 0).addScaledVector(_d, -_d.x);
    }
    _p.normalize();
    _u.copy(_d).multiplyScalar(cosA).addScaledVector(_p, sinA);
    _el.set(jx, jy, jz).addScaledVector(_u, L1);
    _t.set(jx, jy, jz).addScaledVector(_d, dist);
    _w.copy(_t).sub(_el).normalize();
    const beta = Math.acos(clamp(_u.dot(_w), -1, 1));
    _y.copy(_u).negate();
    _z.copy(_w).addScaledVector(_u, -_w.dot(_u));
    if (_z.lengthSq() < 1e-6) {
      _z.copy(_p).addScaledVector(_u, -_p.dot(_u)).negate();
      if (_z.lengthSq() < 1e-8) _z.set(0, 0, 1);
    }
    _z.normalize().multiplyScalar(hinge);
    _x.crossVectors(_y, _z).normalize();
    _z.crossVectors(_x, _y);
    _m.makeBasis(_x, _y, _z);
    _qUp.setFromRotationMatrix(_m);
    _qLo.setFromAxisAngle(X_AXIS, -hinge * beta);
  }

  /** 팔 IK — 목표는 가슴 좌표계 (m). side: +1 왼팔, -1 오른팔 */
  private armIK(p: Pose, side: number, tx: number, ty: number, tz: number, dx: number, dy: number, dz: number, mode: number, px: number, py: number, pz: number): void {
    const j = this.jArm[side > 0 ? 1 : 0];
    this.solve2(j.x, j.y, j.z, this.armL1, this.armL2, tx, ty, tz, px, py, pz, 1);
    const up = side > 0 ? BI.armL_up : BI.armR_up;
    p.ident(side > 0 ? BI.shoulderL : BI.shoulderR);
    p.set(up, _qUp);
    p.set(up + 1, _qLo);
    // 손 방향 기저: z = 무기 축, y = 아래팔 쪽(mode 0) 또는 위(mode 1)
    _z.set(dx, dy, dz);
    if (_z.lengthSq() < 1e-8) _z.copy(FWD);
    _z.normalize();
    if (mode > 0.5) _y.copy(UP);
    else _y.copy(_w).negate();
    _y.addScaledVector(_z, -_y.dot(_z));
    if (_y.lengthSq() < 1e-4) {
      _y.set(0, 0, -1).addScaledVector(_z, -_z.z);
      if (_y.lengthSq() < 1e-4) _y.copy(UP).addScaledVector(_z, -_z.y);
    }
    _y.normalize();
    _x.crossVectors(_y, _z);
    _m.makeBasis(_x, _y, _z);
    _qH.setFromRotationMatrix(_m);
    _qc.copy(_qUp).multiply(_qLo).invert().multiply(_qH);
    p.set(up + 2, _qc);
  }

  /** 다리 IK — 발목 목표는 루트 좌표계. 발은 루트 기준 수평. side: +1 왼다리 */
  private legIK(p: Pose, side: number, ax: number, ay: number, az: number, px: number, py: number, pz: number, footPitch = 0): void {
    p.get(BI.hips, _qS);
    _v.set(ax - this.hipsRest.x - p.hp[0], ay - this.hipsRest.y - p.hp[1], az - this.hipsRest.z - p.hp[2]);
    _qb.copy(_qS).invert();
    _v.applyQuaternion(_qb);
    _pos.set(px, py, pz).applyQuaternion(_qb);
    const j = this.jLeg[side > 0 ? 1 : 0];
    this.solve2(j.x, j.y, j.z, this.legL1, this.legL2, _v.x, _v.y, _v.z, _pos.x, _pos.y, _pos.z, -1);
    const up = side > 0 ? BI.legL_up : BI.legR_up;
    p.set(up, _qUp);
    p.set(up + 1, _qLo);
    // 발: (hips · up · lo)⁻¹ · Rx(footPitch)
    _qc.copy(_qS).multiply(_qUp).multiply(_qLo).invert();
    if (footPitch !== 0) {
      _e.set(footPitch, 0, 0, 'XYZ');
      _qa.setFromEuler(_e);
      _qc.multiply(_qa);
    }
    p.set(up + 2, _qc);
  }

  /** 루트 좌표의 점 → 포즈 p 의 가슴 본 좌표 (out) */
  private rootToChest(p: Pose, x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    p.get(BI.hips, _qS);
    _pos.set(this.hipsRest.x + p.hp[0], this.hipsRest.y + p.hp[1], this.hipsRest.z + p.hp[2]);
    _v.copy(this.spinePos).applyQuaternion(_qS);
    _pos.add(_v);
    _qS.multiply(p.get(BI.spine, _qa));
    _v.copy(this.chestPos).applyQuaternion(_qS);
    _pos.add(_v);
    _qS.multiply(p.get(BI.chest, _qa));
    out.set(x, y, z).sub(_pos).applyQuaternion(_qS.invert());
    return out;
  }

  // ───────────────────────── 상체 키 적용 ─────────────────────────

  private applyKey(p: Pose, k: Float32Array): void {
    const sp = k[KPIT] * 0.5, sy = k[KYAW] * 0.5, sr = k[KROL] * 0.5;
    p.mulE(BI.spine, sp, sy, sr);
    p.mulE(BI.chest, sp, sy, sr);
    p.mulE(BI.neck, -k[KPIT] * 0.35, -k[KYAW] * 0.6, -k[KROL] * 0.4);
    if (k[KHED] !== 0) p.mulE(BI.head, k[KHED], 0, 0);
    const s = this.s, sw = this.s * this.w;
    const rx = k[KR] * sw, ry = k[KR + 1] * s, rz = k[KR + 2] * s;
    const lx = k[KL] * sw, ly = k[KL + 1] * s, lz = k[KL + 2] * s;
    let dx = k[KRD], dy = k[KRD + 1], dz = k[KRD + 2];
    let ldx = k[KLD], ldy = k[KLD + 1], ldz = k[KLD + 2];
    if (k[KTWO] > 0.5) {
      dx = lx - rx; dy = ly - ry; dz = lz - rz;
      ldx = dx; ldy = dy; ldz = dz;
    }
    this.armIK(p, -1, rx, ry, rz, dx, dy, dz, k[KRM], k[KRP], k[KRP + 1], k[KRP + 2]);
    this.armIK(p, 1, lx, ly, lz, ldx, ldy, ldz, k[KLM], k[KLP], k[KLP + 1], k[KLP + 2]);
  }

  private computeStanceKey(st: RigState, out: Float32Array): boolean {
    if (VEHICLE_LOCO.has(st.locomotion)) {
      out.set(NEUTRAL);
      return false;
    }
    const upright = UPRIGHT.has(st.locomotion);
    let src: Float32Array | null = null;
    switch (st.stance) {
      case 'fist': src = st.blocking ? FIST_BLOCK : FIST_GUARD; break;
      case 'blunt':
      case 'blade': src = st.blocking ? BLADE_BLOCK : BLADE_GUARD; break;
      case 'polearm': src = st.blocking ? POLE_BLOCK : POLE_GUARD; break;
      case 'bow':
        if (st.aiming) {
          lerpKey(out, BOW_NOCK, BOW_DRAW, this.draw);
          return upright;
        }
        src = BOW_IDLE;
        break;
      case 'gun': src = st.aiming ? GUN_AIM : GUN_PORT; break;
      case 'throw': src = st.aiming ? THROW_AIM : THROW_IDLE; break;
      case 'lantern': src = LANTERN; break;
      default: src = st.locomotion === 'mounted' ? REINS : null; break;
    }
    out.set(src ?? NEUTRAL);
    return upright && src !== null;
  }

  // ───────────────────────── 이동 자세 ─────────────────────────

  private genLoco(p: Pose, loco: RigLocomotion, speed: number): void {
    switch (loco) {
      case 'idle': this.genIdle(p); break;
      case 'walk': this.genGait(p, 0, speed); break;
      case 'run': this.genGait(p, 1, speed); break;
      case 'sprint': this.genGait(p, 2, speed); break;
      case 'crouch': this.genCrouch(p, false, speed); break;
      case 'crouch_walk': this.genCrouch(p, true, speed); break;
      case 'jump': this.genJump(p); break;
      case 'fall': this.genFall(p); break;
      case 'hang': this.genHang(p, false); break;
      case 'hang_move': this.genHang(p, true); break;
      case 'swim': this.genSwim(p, speed); break;
      case 'downed': this.genDowned(p, this.time); break;
      case 'dead': this.genDead(p); break;
      case 'sit': this.genSit(p); break;
      case 'mounted': this.genMounted(p, speed); break;
      case 'bound': this.genBound(p); break;
      case 'cower': this.genCower(p); break;
      case 'drive': this.genDrive(p, speed); break;
      case 'row': this.genRow(p); break;
      case 'carry': this.genCarry(p, speed); break;
      case 'rest_cross': this.genRest(p, ARMS_CROSSED, 0); break;
      case 'rest_behind': this.genRest(p, HANDS_BEHIND, 0); break;
      case 'rest_hips': this.genRest(p, HANDS_HIPS, 0); break;
      case 'rest_front': this.genRest(p, HANDS_FRONT, 0); break;
      case 'rest_lean': this.genRest(p, ARMS_CROSSED, 1); break;
      case 'rest_pipe': this.genPipe(p); break;
      case 'talk': this.genTalk(p); break;
      case 'squat': this.genSquat(p); break;
      case 'sit_ground': this.genSitGround(p); break;
      case 'kneel_work': this.genKneelWork(p); break;
      default: this.genIdle(p); break;
    }
  }

  private relaxedArms(p: Pose, out: number, elbow: number, fwd = 0.02): void {
    p.setE(BI.armL_up, fwd, 0, out);
    p.setE(BI.armR_up, fwd, 0, -out);
    p.setE(BI.armL_lo, -elbow, 0, 0);
    p.setE(BI.armR_lo, -elbow, 0, 0);
  }

  private genIdle(p: Pose): void {
    p.identity();
    const t = this.time;
    const b = Math.sin(t * 1.7);
    const sway = Math.sin(t * 0.45);
    p.setE(BI.hips, 0, 0, sway * 0.02);
    p.hp[0] = sway * 0.012 * this.s;
    p.hp[1] = -0.006 * this.s;
    p.setE(BI.spine, 0.02 + b * 0.008, 0, -sway * 0.015);
    p.setE(BI.chest, -0.01 - b * 0.012, 0, 0);
    p.setE(BI.neck, 0.02, 0, 0);
    p.setE(BI.head, -0.02 + b * 0.005, Math.sin(t * 0.23) * 0.08, 0);
    this.relaxedArms(p, 0.07 + b * 0.006, 0.14);
    p.setE(BI.legL_up, -0.03, 0, 0.02 - sway * 0.02);
    p.setE(BI.legR_up, -0.03, 0, -0.02 - sway * 0.02);
    p.setE(BI.legL_lo, 0.06, 0, 0);
    p.setE(BI.legR_lo, 0.06, 0, 0);
    p.setE(BI.footL, -0.03, 0, sway * 0.02);
    p.setE(BI.footR, -0.03, 0, sway * 0.02);
  }

  private genGait(p: Pose, kind: number, speed: number): void {
    p.identity();
    const thighA = [0.42, 0.72, 0.92][kind];
    const kneeA = [0.75, 1.45, 1.7][kind];
    const kneeB = [0.08, 0.25, 0.3][kind];
    const lean = [0.03, 0.16, 0.3][kind];
    const armA = [0.32, 0.55, 0.75][kind];
    const elbow = [0.18, 1.25, 1.45][kind];
    const bob = [0.035, 0.05, 0.06][kind];
    const twist = [0.08, 0.12, 0.15][kind];
    const nominal = [1.5, 3.8, 5.8][kind];
    const amp = clamp(speed / nominal, 0.35, 1.3);
    const ph = this.phase;
    const sn = Math.sin(ph), cs = Math.cos(ph);
    const thL = -sn * thighA * amp - (kind > 0 ? 0.12 : 0);
    const thR = sn * thighA * amp - (kind > 0 ? 0.12 : 0);
    const knL = kneeB + Math.max(0, cs) * kneeA * amp;
    const knR = kneeB + Math.max(0, -cs) * kneeA * amp;
    p.setE(BI.legL_up, thL, 0, 0.02);
    p.setE(BI.legR_up, thR, 0, -0.02);
    p.setE(BI.legL_lo, knL, 0, 0);
    p.setE(BI.legR_lo, knR, 0, 0);
    p.setE(BI.footL, -(thL + knL) * 0.55 + lean * 0.5, 0, 0);
    p.setE(BI.footR, -(thR + knR) * 0.55 + lean * 0.5, 0, 0);
    const s2 = kind === 0 ? sn * sn : cs * cs;
    p.hp[1] = (-bob * s2 * amp - (kind === 0 ? 0 : kind === 1 ? 0.03 : 0.05)) * this.s;
    p.setE(BI.hips, 0, -sn * twist * 0.7, 0);
    p.setE(BI.spine, lean, sn * twist, 0);
    p.setE(BI.chest, lean * 0.3, sn * twist * 0.5, 0);
    p.setE(BI.neck, -lean * 0.9, -sn * twist * 1.2, 0);
    p.setE(BI.armL_up, sn * armA * amp, 0, 0.08);
    p.setE(BI.armR_up, -sn * armA * amp, 0, -0.08);
    p.setE(BI.armL_lo, -elbow - Math.max(0, -sn) * 0.25 * amp, 0, 0);
    p.setE(BI.armR_lo, -elbow - Math.max(0, sn) * 0.25 * amp, 0, 0);
  }

  private genCrouch(p: Pose, moving: boolean, speed: number): void {
    p.identity();
    const s = this.s;
    p.hp[1] = -0.36 * s;
    p.setE(BI.hips, 0.15, 0, 0);
    p.setE(BI.spine, 0.25, 0, 0);
    p.setE(BI.chest, 0.1, 0, 0);
    p.setE(BI.neck, -0.32, 0, 0);
    const amp = moving ? clamp(speed / 1.2, 0.3, 1.2) : 0;
    const sn = Math.sin(this.phase), cs = Math.cos(this.phase);
    for (const side of [1, -1]) {
      const sg = side > 0 ? 1 : -1;
      const z = 0.03 * s + sg * sn * 0.2 * s * amp;
      const lift = Math.max(0, sg * cs) * 0.07 * s * amp;
      this.legIK(p, side, side * 0.12 * s * this.w, 0.085 * s + lift, z, side * 0.3, 0, 1);
    }
    p.setE(BI.armL_up, -0.35 - sn * 0.15 * amp, 0, 0.12);
    p.setE(BI.armR_up, -0.35 + sn * 0.15 * amp, 0, -0.12);
    p.setE(BI.armL_lo, -0.7, 0, 0);
    p.setE(BI.armR_lo, -0.7, 0, 0);
  }

  private genJump(p: Pose): void {
    p.identity();
    p.setE(BI.spine, -0.05, 0, 0);
    p.setE(BI.legL_up, -0.6, 0, 0.04);
    p.setE(BI.legL_lo, 1.0, 0, 0);
    p.setE(BI.footL, -0.25, 0, 0);
    p.setE(BI.legR_up, -0.2, 0, -0.04);
    p.setE(BI.legR_lo, 0.6, 0, 0);
    p.setE(BI.footR, 0.1, 0, 0);
    p.setE(BI.armL_up, -0.5, 0, 0.45);
    p.setE(BI.armR_up, -0.5, 0, -0.45);
    p.setE(BI.armL_lo, -0.4, 0, 0);
    p.setE(BI.armR_lo, -0.4, 0, 0);
  }

  private genFall(p: Pose): void {
    p.identity();
    const t = this.time;
    p.setE(BI.spine, -0.1, 0, 0);
    p.setE(BI.neck, 0.1, 0, 0);
    p.setE(BI.armL_up, -0.2 + Math.sin(t * 7) * 0.25, 0, 1.25 + Math.sin(t * 9) * 0.15);
    p.setE(BI.armR_up, -0.2 + Math.sin(t * 7 + 2) * 0.25, 0, -1.25 - Math.sin(t * 9 + 1) * 0.15);
    p.setE(BI.armL_lo, -0.3, 0, 0);
    p.setE(BI.armR_lo, -0.3, 0, 0);
    p.setE(BI.legL_up, -0.35 + Math.sin(t * 6) * 0.25, 0, 0.05);
    p.setE(BI.legR_up, -0.15 - Math.sin(t * 6) * 0.25, 0, -0.05);
    p.setE(BI.legL_lo, 0.55, 0, 0);
    p.setE(BI.legR_lo, 0.4, 0, 0);
  }

  /** 매달리기: 손바닥 = 루트 (±0.2, height+0.30, +0.18) */
  private genHang(p: Pose, moving: boolean): void {
    p.identity();
    const t = this.time;
    const H = this.height;
    const ty = H + 0.3;
    const reach = (this.armL1 + this.armL2) * 0.985;
    const offL = moving ? 0.1 * Math.sin(this.phase) : 0;
    const offR = moving ? 0.1 * Math.sin(this.phase + 1.2) : 0;
    // 몸 높이: 팔이 거의 곧게 펴지도록
    const jl = this.jArm[1];
    const dx = 0.2 - jl.x, dz = 0.18 - jl.z;
    const dyMax = Math.sqrt(Math.max(0.01, reach * reach - dx * dx - dz * dz));
    p.hp[1] = ty - (this.chestRestY + jl.y) - dyMax;
    p.hp[0] = moving ? 0.04 * Math.sin(this.phase) * this.s : 0;
    p.setE(BI.hips, Math.sin(t * 1.3) * 0.03, 0, moving ? Math.sin(this.phase) * 0.05 : 0);
    p.setE(BI.neck, -0.15, 0, 0);
    p.setE(BI.head, -0.15, 0, 0);
    p.setE(BI.legL_up, 0.06 + Math.sin(t * 1.4) * 0.05, 0, 0.03);
    p.setE(BI.legR_up, 0.02 - Math.sin(t * 1.4) * 0.05, 0, -0.03);
    p.setE(BI.legL_lo, 0.22, 0, 0);
    p.setE(BI.legR_lo, 0.3, 0, 0);
    p.setE(BI.footL, 0.35, 0, 0);
    p.setE(BI.footR, 0.35, 0, 0);
    this.rootToChest(p, 0.2 + offL, ty, 0.18, _t);
    const lx = _t.x, ly = _t.y, lz = _t.z;
    this.rootToChest(p, -0.2 + offR, ty, 0.18, _t);
    const rx = _t.x, ry = _t.y, rz = _t.z;
    this.armIK(p, 1, lx, ly, lz, 0, 0, 1, 0, 1, 0, -0.5);
    this.armIK(p, -1, rx, ry, rz, 0, 0, 1, 0, -1, 0, -0.5);
  }

  private genSwim(p: Pose, speed: number): void {
    p.identity();
    const t = this.time;
    const mv = clamp(speed / 1.2, 0, 1);
    const ph = mv > 0.1 ? this.phase : t * 3.2;
    const sn = Math.sin(ph), cs = Math.cos(ph);
    p.setE(BI.hips, 0.1 + mv * 0.35, 0, 0);
    p.setE(BI.spine, 0.1 + mv * 0.2, 0, 0);
    p.setE(BI.neck, -0.2 - mv * 0.45, 0, 0);
    p.setE(BI.legL_up, -0.6 + sn * 0.3, 0, 0.25);
    p.setE(BI.legR_up, -0.6 - sn * 0.3, 0, -0.25);
    p.setE(BI.legL_lo, 1.1 + cs * 0.35, 0, 0);
    p.setE(BI.legR_lo, 1.1 - cs * 0.35, 0, 0);
    p.setE(BI.footL, 0.4, 0, 0);
    p.setE(BI.footR, 0.4, 0, 0);
    p.setE(BI.armL_up, -0.3 - mv * 0.6, sn * 0.45, 1.1 - mv * 0.3);
    p.setE(BI.armR_up, -0.3 - mv * 0.6, -sn * 0.45, -1.1 + mv * 0.3);
    p.setE(BI.armL_lo, -0.5 - Math.max(0, cs) * 0.4, 0, 0);
    p.setE(BI.armR_lo, -0.5 - Math.max(0, cs) * 0.4, 0, 0);
  }

  /** 누운 자세 공통: 등을 대고 누움 (머리 -Z, 발 +Z) */
  private lieOnBack(p: Pose, y: number): void {
    p.setE(BI.hips, -Math.PI / 2 + 0.06, 0, 0);
    p.hp[0] = 0;
    p.hp[1] = y - this.hipsRest.y;
    p.hp[2] = -0.25 * this.s;
  }

  private genDowned(p: Pose, t: number): void {
    p.identity();
    this.lieOnBack(p, 0.13 * this.s);
    const wr = Math.sin(t * 1.3), wr2 = Math.sin(t * 0.9 + 1);
    p.setE(BI.spine, 0.1, 0, wr2 * 0.08);
    p.setE(BI.chest, 0.08 + wr * 0.03, 0, 0);
    p.setE(BI.neck, 0.35, 0, 0);
    p.setE(BI.head, 0.1, wr2 * 0.2, 0);
    p.setE(BI.legL_up, -0.7 + wr * 0.15, 0, 0.08);
    p.setE(BI.legL_lo, 1.25 + wr * 0.15, 0, 0);
    p.setE(BI.footL, -0.4, 0, 0);
    p.setE(BI.legR_up, -0.08 - wr2 * 0.06, 0, -0.06);
    p.setE(BI.legR_lo, 0.18, 0, 0);
    p.setE(BI.footR, -1.0, 0, 0);
    p.setE(BI.armR_up, -0.35, 0, -0.15);
    p.setE(BI.armR_lo, -1.65 + wr * 0.1, 0, 0);
    p.setE(BI.armL_up, 0.05, 0, 0.6 + wr2 * 0.12);
    p.setE(BI.armL_lo, -0.45, 0, 0);
  }

  private genDead(p: Pose): void {
    p.identity();
    this.lieOnBack(p, 0.11 * this.s);
    p.setE(BI.neck, 0.05, 0, 0);
    p.setE(BI.head, 0, 0.75, 0);
    p.setE(BI.armL_up, 0.1, 0, 1.05);
    p.setE(BI.armL_lo, -0.35, 0, 0);
    p.setE(BI.armR_up, 0.05, 0, -0.4);
    p.setE(BI.armR_lo, -0.2, 0, 0);
    p.setE(BI.legL_up, -0.05, 0, 0.18);
    p.setE(BI.legR_up, -0.12, 0, -0.1);
    p.setE(BI.legL_lo, 0.1, 0, 0);
    p.setE(BI.legR_lo, 0.25, 0, 0);
    p.setE(BI.footL, -1.1, 0.3, 0);
    p.setE(BI.footR, -1.0, -0.3, 0);
  }

  /** 책상다리: 골반 ≈ 루트+0.12 */
  private genSit(p: Pose): void {
    p.identity();
    const s = this.s;
    const b = Math.sin(this.time * 1.5);
    p.hp[1] = 0.12 - this.hipsRest.y;
    p.setE(BI.spine, 0.12 + b * 0.01, 0, 0);
    p.setE(BI.chest, 0.04, 0, 0);
    p.setE(BI.neck, -0.12, 0, 0);
    this.legIK(p, 1, -0.13 * s, 0.065, 0.2 * s, 1, 0.3, 0.6, 0);
    this.legIK(p, -1, 0.13 * s, 0.1, 0.16 * s, -1, 0.3, 0.6, 0);
    p.setE(BI.armL_up, -0.45, 0, 0.28);
    p.setE(BI.armR_up, -0.45, 0, -0.28);
    p.setE(BI.armL_lo, -0.85, 0, 0);
    p.setE(BI.armR_lo, -0.85, 0, 0);
  }

  /** 선 채 쉬는 자세: 숨 쉬듯 흔들리는 몸 + 팔 자세 키. lean=1 이면 한쪽 다리에 몸을 실은 짝다리 */
  private genRest(p: Pose, arms: Float32Array, lean: number): void {
    this.genIdle(p);
    if (lean > 0) {
      const s = this.s;
      p.hp[0] = 0.045 * s;
      p.hp[1] = -0.012 * s;
      p.setE(BI.hips, 0, 0.08, 0.07);
      p.setE(BI.spine, 0.03, -0.05, -0.06);
      p.setE(BI.legL_up, -0.02, 0, -0.03);
      p.setE(BI.legL_lo, 0.03, 0, 0);
      p.setE(BI.legR_up, -0.18, 0.15, -0.12);
      p.setE(BI.legR_lo, 0.32, 0, 0);
      p.setE(BI.footR, -0.12, 0, 0.1);
    }
    this.applyKey(p, arms);
  }

  /** 곰방대: 아래로 쥐고 있다가 이따금 입에 물고 빰 */
  private genPipe(p: Pose): void {
    this.genIdle(p);
    const t = this.time % 9;
    const up = t < 5 ? 0 : t < 5.6 ? (t - 5) / 0.6 : t < 7.6 ? 1 : t < 8.3 ? 1 - (t - 7.6) / 0.7 : 0;
    lerpKey(this.kTmp, SMOKE_LOW, SMOKE_MOUTH, up);
    this.kTmp.set(HANDS_BEHIND.subarray(KL, KL + 3), KL);
    this.kTmp.set(HANDS_BEHIND.subarray(KLD, KLD + 3), KLD);
    this.kTmp.set(HANDS_BEHIND.subarray(KLP, KLP + 3), KLP);
    this.applyKey(p, this.kTmp);
    if (up > 0.9) p.mulE(BI.head, -0.08, 0, 0);
  }

  /** 손짓하며 이야기: 손이 오가고 고개를 끄덕임 */
  private genTalk(p: Pose): void {
    this.genIdle(p);
    const t = this.time;
    const g = 0.5 + 0.5 * Math.sin(t * 2.3 + Math.sin(t * 0.7) * 2);
    lerpKey(this.kTmp, TALK_A, TALK_B, g);
    this.applyKey(p, this.kTmp);
    p.mulE(BI.head, Math.sin(t * 3.1) * 0.06, Math.sin(t * 0.9) * 0.12, 0);
    p.mulE(BI.chest, 0, Math.sin(t * 1.3) * 0.05, 0);
  }

  /** 쪼그려 앉기: 발바닥 붙이고 엉덩이를 내림, 팔은 무릎에 걸침 */
  private genSquat(p: Pose): void {
    p.identity();
    const s = this.s;
    const b = Math.sin(this.time * 1.4);
    p.hp[1] = -0.56 * s;
    p.hp[2] = -0.06 * s;
    p.setE(BI.hips, 0.25, 0, 0);
    p.setE(BI.spine, 0.32 + b * 0.01, 0, 0);
    p.setE(BI.chest, 0.12, 0, 0);
    p.setE(BI.neck, -0.32, 0, 0);
    p.setE(BI.head, -0.12, Math.sin(this.time * 0.3) * 0.15, 0);
    for (const side of [1, -1]) this.legIK(p, side, side * 0.17 * s * this.w, 0.075 * s, 0.06 * s, side * 0.45, 0.2, 1);
    this.armIK(p, 1, 0.16 * s, -0.36 * s, 0.33 * s, 0, -1, 0.4, 0, 1, -0.4, 0.2);
    this.armIK(p, -1, -0.16 * s, -0.36 * s, 0.33 * s, 0, -1, 0.4, 0, -1, -0.4, 0.2);
  }

  /** 책상다리: 바닥에 앉아 발목을 엇걸고 손은 무릎 위 */
  private genSitGround(p: Pose): void {
    p.identity();
    const s = this.s;
    const b = Math.sin(this.time * 1.5);
    p.hp[1] = 0.1 * s - this.hipsRest.y;
    p.setE(BI.spine, 0.1 + b * 0.012, 0, 0);
    p.setE(BI.chest, 0.02, 0, 0);
    p.setE(BI.neck, -0.08, 0, 0);
    p.setE(BI.head, 0, Math.sin(this.time * 0.25) * 0.2, 0);
    this.legIK(p, 1, -0.1 * s, 0.06 * s, 0.26 * s, 1, 0.35, 0.2, 0.4);
    this.legIK(p, -1, 0.12 * s, 0.09 * s, 0.2 * s, -1, 0.35, 0.2, 0.4);
    this.armIK(p, 1, 0.21 * s, -0.5 * s, 0.25 * s, 0, -1, 0.5, 0, 1, -0.3, -0.2);
    this.armIK(p, -1, -0.21 * s, -0.5 * s, 0.25 * s, 0, -1, 0.5, 0, -1, -0.3, -0.2);
  }

  /** 한쪽 무릎 꿇고 땅에서 일하기 (손이 오르내림) */
  private genKneelWork(p: Pose): void {
    p.identity();
    const s = this.s;
    const t = this.time;
    const w = Math.sin(t * 3.2);
    p.hp[1] = -0.5 * s;
    p.setE(BI.hips, 0.15, 0, 0);
    p.setE(BI.spine, 0.42 + w * 0.04, 0, 0);
    p.setE(BI.chest, 0.15, 0, 0);
    p.setE(BI.neck, -0.15, 0, 0);
    p.setE(BI.head, 0.15, 0, 0);
    this.legIK(p, 1, 0.15 * s, 0.075 * s, 0.32 * s, 0.3, 0.2, 1);
    this.legIK(p, -1, -0.12 * s, 0.1 * s, -0.42 * s, -0.2, -1, 0.6, -0.9);
    this.armIK(p, 1, 0.11 * s, -0.48 * s + w * 0.05 * s, 0.4 * s, 0, -1, 0.3, 0, 1, -0.5, 0);
    this.armIK(p, -1, -0.11 * s, -0.48 * s - w * 0.05 * s, 0.42 * s, 0, -1, 0.3, 0, -1, -0.5, 0);
  }

  /** 말 위: 골반 ≈ 루트+0.05 (루트 = 안장 소켓), 다리 벌려 굽힘 */
  private genMounted(p: Pose, speed: number): void {
    p.identity();
    const s = this.s;
    const g = clamp(speed / 3, 0, 1.5);
    const bob = Math.sin(this.phase * 2) * 0.02 * g;
    p.hp[1] = 0.05 - this.hipsRest.y + bob;
    p.hp[2] = -0.02 * s;
    p.setE(BI.hips, 0.04 + g * 0.06, 0, 0);
    p.setE(BI.spine, 0.04 + g * 0.08 + bob, 0, 0);
    p.setE(BI.neck, -0.08 - g * 0.1, 0, 0);
    for (const side of [1, -1]) this.legIK(p, side, side * 0.27 * s, 0.05 - 0.52 * s, 0.1 * s, side * 0.5, 0, 1, -0.1);
    this.relaxedArms(p, 0.1, 0.9, -0.3);
  }

  /**
   * 달구지 몰기: 루트 = 발판(발바닥 높이), 골반 본 = 루트+0.45, 의자면 ≈ 루트+0.30.
   * 발목은 앞 0.38 m 에 내려놓고, 두 손은 가슴 앞에서 고삐를 쥠. 속도에 비례해 덜컹임.
   */
  private genDrive(p: Pose, speed: number): void {
    p.identity();
    const s = this.s;
    const t = this.time;
    const g = clamp(Math.abs(speed) / 2.5, 0, 1.3);
    const bob = (Math.sin(t * 7.3) * 0.009 + Math.sin(t * 3.1 + 1) * 0.006) * g + Math.sin(t * 1.4) * 0.002;
    p.hp[1] = 0.45 - this.hipsRest.y + bob;
    p.hp[2] = -0.02 * s;
    p.setE(BI.hips, -0.04, 0, Math.sin(t * 2.3) * 0.015 * g);
    p.setE(BI.spine, 0.1 + bob * 2, 0, 0);
    p.setE(BI.chest, 0.03, 0, 0);
    p.setE(BI.neck, -0.12 - bob * 1.5, 0, 0);
    p.setE(BI.head, 0, Math.sin(t * 0.31) * 0.12, 0);
    this.legIK(p, 1, 0.13 * s * this.w, 0.085 * s, 0.38 * s, 0.15, 0.4, 1, 0);
    this.legIK(p, -1, -0.13 * s * this.w, 0.085 * s, 0.38 * s, -0.15, 0.4, 1, 0);
    const k = this.driveKey;
    k.set(DRIVE_REINS);
    const rb = Math.sin(t * 7.3 + 0.6) * 0.012 * g;
    k[KR + 1] += rb;
    k[KL + 1] += rb;
    this.applyKey(p, k);
  }

  /**
   * 나룻배 노 젓기: 선미에 서서 두 손으로 노 손잡이(rowHandle)를 잡고 8자로 밀고 당김.
   * 루트 = 배 saddle (발바닥). 오른손 = 손잡이 끝, 왼손 = 노좆 쪽으로 0.22 m.
   */
  private genRow(p: Pose): void {
    p.identity();
    const s = this.s;
    const ph = this.rowPhase;
    const a = this.rowA;
    const sn = Math.sin(ph), cs = Math.cos(ph), s2 = Math.sin(ph * 2);
    p.hp[0] = 0.035 * a * sn * s;
    p.hp[1] = (-0.04 - 0.015 * a * (1 - cs * cs)) * s;
    p.setE(BI.hips, 0.04, 0.12 * a * sn, -0.03 * a * sn);
    p.setE(BI.spine, 0.14 + 0.05 * a * s2, 0.14 * a * sn, -0.04 * a * sn);
    p.setE(BI.chest, 0.04, 0.1 * a * sn, -0.03 * a * sn);
    p.setE(BI.neck, -0.16, -0.18 * a * sn, 0.03 * a * sn);
    p.setE(BI.head, 0, -0.06 * a * sn, 0);
    // 다리: 왼발 앞·오른발 뒤로 벌려 딛고 무릎을 살짝 굽힘
    this.legIK(p, 1, 0.16 * s * this.w, 0.085 * s, 0.2 * s, 0.3, 0.2, 1, 0);
    this.legIK(p, -1, -0.15 * s * this.w, 0.085 * s, -0.22 * s, -0.3, 0.2, 1, 0);
    // 손: 노 손잡이 + 노좆 방향
    rowHandle(ph, a, _pos);
    const hx = _pos.x, hy = _pos.y, hz = _pos.z;
    _d.set(ROW_PIVOT[0] - hx, ROW_PIVOT[1] - hy, ROW_PIVOT[2] - hz).normalize();
    const ux = _d.x, uy = _d.y, uz = _d.z;
    this.rootToChest(p, hx, hy, hz, _t);
    const rx = _t.x, ry = _t.y, rz = _t.z;
    this.rootToChest(p, hx + ux * 0.22, hy + uy * 0.22, hz + uz * 0.22, _t);
    const lx = _t.x, ly = _t.y, lz = _t.z;
    // 손 방향(무기 축) = 노 축 (손잡이 → 노좆), 가슴 좌표로
    p.get(BI.hips, _qS).multiply(p.get(BI.spine, _qa)).multiply(p.get(BI.chest, _qa)).invert();
    _v.set(ux, uy, uz).applyQuaternion(_qS);
    const dx = _v.x, dy = _v.y, dz = _v.z;
    this.armIK(p, -1, rx, ry, rz, dx, dy, dz, 0, -0.6, -1, -0.3);
    this.armIK(p, 1, lx, ly, lz, dx, dy, dz, 0, 0.8, -1, -0.2);
  }

  /**
   * 가마꾼: 오른 어깨에 가마채, 무릎을 굽혀 걷기(속도 ∝, 0이면 버티고 선 자세).
   * 몸통 비틀기와 상하 흔들림을 줄여 채가 어깨에서 덜 뜨게 함.
   */
  private genCarry(p: Pose, speed: number): void {
    const mv = sstep(0.05, 0.45, Math.abs(speed));
    if (mv <= 0) this.genIdle(p);
    else if (mv >= 1) this.genGait(p, 0, speed);
    else {
      this.genIdle(this.pT1);
      this.genGait(this.pT2, 0, Math.max(0.5, speed));
      blendPose(p, this.pT1, this.pT2, mv);
    }
    const s = this.s;
    p.hp[0] *= 0.5;
    p.hp[1] = p.hp[1] * 0.5 - 0.025 * s;
    p.mulE(BI.legL_up, -0.25, 0, 0.03);
    p.mulE(BI.legR_up, -0.25, 0, -0.03);
    p.mulE(BI.legL_lo, 0.5, 0, 0);
    p.mulE(BI.legR_lo, 0.5, 0, 0);
    p.mulE(BI.footL, -0.25, 0, 0);
    p.mulE(BI.footR, -0.25, 0, 0);
    p.setE(BI.spine, 0.05, 0, -0.03);
    p.setE(BI.chest, 0.02, 0, -0.02);
    p.setE(BI.neck, -0.06, 0, 0.06);
    p.setE(BI.head, -0.03, 0.05, 0.05);
    this.applyKey(p, CARRY_POLE);
  }

  /** 포박: 무릎 꿇고 손목은 등 뒤 */
  private genBound(p: Pose): void {
    p.identity();
    const t = this.time;
    p.hp[1] = (0.53 - 0.95) * this.s;
    p.setE(BI.spine, 0.15, 0, Math.sin(t * 0.7) * 0.02);
    p.setE(BI.chest, 0.05, 0, 0);
    p.setE(BI.neck, 0.28, 0, 0);
    p.setE(BI.legL_up, 0, 0, 0.06);
    p.setE(BI.legR_up, 0, 0, -0.06);
    p.setE(BI.legL_lo, Math.PI / 2, 0, 0);
    p.setE(BI.legR_lo, Math.PI / 2, 0, 0);
    p.setE(BI.footL, Math.PI / 2 - 0.2, 0, 0);
    p.setE(BI.footR, Math.PI / 2 - 0.2, 0, 0);
    const s = this.s;
    this.armIK(p, 1, 0.045 * s, -0.3 * s, -0.17 * s, 0, -0.3, -1, 0, 1, 0, -0.2);
    this.armIK(p, -1, -0.045 * s, -0.3 * s, -0.17 * s, 0, -0.3, -1, 0, -1, 0, -0.2);
  }

  /** 웅크림: 쪼그려 앉아 팔로 머리를 감쌈 */
  private genCower(p: Pose): void {
    p.identity();
    const s = this.s;
    const tr = Math.sin(this.time * 25) * 0.004 * s;
    p.hp[0] = tr;
    p.hp[1] = -0.42 * s;
    p.setE(BI.hips, 0.2, 0, 0);
    p.setE(BI.spine, 0.45, 0, 0);
    p.setE(BI.chest, 0.2, 0, 0);
    p.setE(BI.neck, 0.1, 0, 0);
    p.setE(BI.head, 0.2, 0, 0);
    for (const side of [1, -1]) this.legIK(p, side, side * 0.13 * s * this.w, 0.085 * s, 0.05 * s, side * 0.35, 0, 1);
    this.armIK(p, 1, 0.07 * s, 0.4 * s, 0.17 * s, 0, 1, 0, 0, 1, -0.2, 0.3);
    this.armIK(p, -1, -0.07 * s, 0.4 * s, 0.17 * s, 0, 1, 0, 0, -1, -0.2, 0.3);
  }

  /** 앞구르기용 웅크린 공 자세 (골반 ≈ 0.48) */
  private genTuck(p: Pose): void {
    p.identity();
    const s = this.s;
    p.hp[1] = 0.48 * s - this.hipsRest.y;
    p.setE(BI.spine, 0.7, 0, 0);
    p.setE(BI.chest, 0.5, 0, 0);
    p.setE(BI.neck, 0.6, 0, 0);
    p.setE(BI.legL_up, -2.1, 0, 0.1);
    p.setE(BI.legR_up, -2.1, 0, -0.1);
    p.setE(BI.legL_lo, 2.3, 0, 0);
    p.setE(BI.legR_lo, 2.3, 0, 0);
    p.setE(BI.footL, 0.3, 0, 0);
    p.setE(BI.footR, 0.3, 0, 0);
    this.armIK(p, 1, 0.12 * s, -0.12 * s, 0.3 * s, 0, 0, 1, 0, 1, -0.5, -0.3);
    this.armIK(p, -1, -0.12 * s, -0.12 * s, 0.3 * s, 0, 0, 1, 0, -1, -0.5, -0.3);
  }

  // ───────────────────────── 1회성 동작 ─────────────────────────

  private pushSeq(k: Float32Array | null, t: number): void {
    if (this.seqN >= 8) return;
    this.seqK[this.seqN] = k;
    this.seqT[this.seqN] = t;
    this.seqN++;
  }

  /** 상체 동작의 키 순서 (null = 현재 자세 키) */
  private buildSequence(action: RigAction): void {
    this.seqN = 0;
    if (this.actFull) return;
    const D = this.actDur, W = this.actWind, A = this.actActive;
    const v = ((this.actVar % 3) + 3) % 3;
    const stance = this.lastStance;
    const fist = stance === 'fist' || stance === 'none' || stance === 'lantern';
    const pole = stance === 'polearm';
    const attack = (c: Float32Array, i: Float32Array) => {
      this.pushSeq(null, 0);
      this.pushSeq(c, W * 0.62);
      this.pushSeq(i, W);
      this.pushSeq(i, W + A);
      this.pushSeq(null, D);
    };
    switch (action) {
      case 'attack_light':
        if (fist) attack(v === 0 ? JAB_C : v === 1 ? CROSS_C : UPPER_C, v === 0 ? JAB_I : v === 1 ? CROSS_I : UPPER_I);
        else if (pole) attack(v === 0 ? P0_C : v === 1 ? P1_C : P2_C, v === 0 ? P0_I : v === 1 ? P1_I : P2_I);
        else attack(v === 0 ? SL0_C : v === 1 ? SL1_C : SL2_C, v === 0 ? SL0_I : v === 1 ? SL1_I : SL2_I);
        break;
      case 'attack_heavy':
        if (fist) {
          this.actKick = true;
          this.actFull = true;
          this.pushSeq(null, 0);
          this.pushSeq(null, D);
        } else if (pole) attack(PH_C, PH_I);
        else attack(HV_C, HV_I);
        break;
      case 'attack_thrust':
        if (pole) attack(PT_C, PT_I);
        else attack(TH_C, TH_I);
        break;
      case 'stealth_kill':
        this.pushSeq(null, 0);
        this.pushSeq(SK_GRAB, D * 0.25);
        this.pushSeq(SK_GRAB, D * 0.4);
        this.pushSeq(SK_STAB, D * 0.5);
        this.pushSeq(SK_STAB, D * 0.8);
        this.pushSeq(null, D);
        break;
      case 'throw':
        this.pushSeq(null, 0);
        this.pushSeq(THROW_AIM, D * 0.35);
        this.pushSeq(THROW_REL, D * 0.55);
        this.pushSeq(THROW_FOL, D * 0.72);
        this.pushSeq(null, D);
        break;
      case 'shoot':
        this.pushSeq(GUN_AIM, 0);
        this.pushSeq(GUN_RECOIL, Math.min(0.06, D * 0.2));
        this.pushSeq(GUN_AIM, D);
        break;
      case 'bow_release':
        this.pushSeq(BOW_DRAW, 0);
        this.pushSeq(BOW_REL, Math.min(0.07, D * 0.25));
        this.pushSeq(BOW_REL, D * 0.55);
        this.pushSeq(null, D);
        break;
      case 'reload':
        this.pushSeq(null, 0);
        this.pushSeq(RELOAD, D * 0.15);
        this.pushSeq(RELOAD, D * 0.85);
        this.pushSeq(null, D);
        break;
      case 'block_hit':
        this.pushSeq(null, 0);
        this.pushSeq(null, D);
        break;
      case 'parry':
        this.pushSeq(null, 0);
        this.pushSeq(PARRY_1, D * 0.3);
        this.pushSeq(PARRY_2, D * 0.6);
        this.pushSeq(null, D);
        break;
      case 'interact':
        this.pushSeq(null, 0);
        this.pushSeq(INTERACT, D * 0.4);
        this.pushSeq(INTERACT, D * 0.6);
        this.pushSeq(null, D);
        break;
      case 'point':
        this.pushSeq(null, 0);
        this.pushSeq(POINT, D * 0.2);
        this.pushSeq(POINT, D * 0.8);
        this.pushSeq(null, D);
        break;
      case 'whistle':
        this.pushSeq(null, 0);
        this.pushSeq(WHISTLE, D * 0.2);
        this.pushSeq(WHISTLE, D * 0.8);
        this.pushSeq(null, D);
        break;
      case 'eat':
        this.pushSeq(null, 0);
        this.pushSeq(EAT_HOLD, D * 0.12);
        this.pushSeq(EAT_HOLD, D * 0.88);
        this.pushSeq(null, D);
        break;
      case 'smoke':
        this.pushSeq(null, 0);
        this.pushSeq(SMOKE_MOUTH, D * 0.18);
        this.pushSeq(SMOKE_MOUTH, D * 0.45);
        this.pushSeq(SMOKE_LOW, D * 0.6);
        this.pushSeq(SMOKE_LOW, D * 0.85);
        this.pushSeq(null, D);
        break;
      case 'push':
        this.pushSeq(null, 0);
        this.pushSeq(PUSH_C, D * 0.3);
        this.pushSeq(PUSH_I, D * 0.5);
        this.pushSeq(PUSH_I, D * 0.65);
        this.pushSeq(null, D);
        break;
      default:
        this.pushSeq(null, 0);
        this.pushSeq(null, D);
        break;
    }
  }

  private lastStance: RigStance = 'none';

  private sampleSeq(t: number, out: Float32Array): void {
    const n = this.seqN;
    if (n === 0) {
      out.set(this.baseKey);
      return;
    }
    let i = 0;
    while (i < n - 2 && t >= this.seqT[i + 1]) i++;
    const a = this.seqK[i] ?? this.baseKey;
    const b = this.seqK[Math.min(i + 1, n - 1)] ?? this.baseKey;
    const t0 = this.seqT[i], t1 = this.seqT[Math.min(i + 1, n - 1)];
    const u = t1 > t0 ? clamp((t - t0) / (t1 - t0), 0, 1) : 1;
    // 타격 구간(준비 → 타격)은 가속, 나머지는 부드럽게
    const strike = i === 1 && (this.act === 'attack_light' || this.act === 'attack_heavy' || this.act === 'attack_thrust');
    lerpKey(out, a, b, strike ? easeIn(u) : smooth(u));
  }

  private evalAction(dt: number, st: RigState): void {
    const act = this.act as RigAction;
    this.actT += dt;
    let w = 1;
    const fadeIn = this.actFull ? 0.1 : 0.06;
    w = Math.min(1, this.actT / fadeIn);
    const holding = act === 'knockdown' || act === 'death';
    if (this.actT >= this.actDur) {
      if (holding) {
        const target: RigLocomotion = act === 'knockdown' ? 'downed' : 'dead';
        if (this.actRelease < 0 && (st.locomotion === target || this.actT > this.actDur + 4)) this.actRelease = 0;
        if (this.actRelease >= 0) {
          this.actRelease += dt;
          w = 1 - this.actRelease / 0.25;
        }
      } else {
        const over = this.actT - this.actDur;
        w = 1 - over / 0.08;
      }
    }
    if (this.actStop >= 0) {
      this.actStop += dt;
      w = Math.min(w, 1 - this.actStop / 0.12);
    }
    if (w <= 0) {
      this.act = null;
      return;
    }
    // 탈것 자세: 상체 동작(공격·상호작용 등)과 발차기는 손을 고삐·노·채에서 떼므로 시간만 흘려 보냄
    if (VEHICLE_LOCO.has(st.locomotion) && (!this.actFull || this.actKick)) return;
    const tt = Math.min(this.actT, this.actDur);
    const u = tt / this.actDur;
    if (this.actFull) this.fullBody(act, tt, u);
    else {
      this.pAct.copy(this.pLoco);
      this.sampleSeq(tt, this.actKey);
      this.modulateKey(act, tt, u, this.actKey);
      this.applyKey(this.pAct, this.actKey);
    }
    blendPose(this.pOut, this.pBase, this.pAct, smooth(w), this.actFull ? undefined : UPPER_MASK);
  }

  /** 반복·충격 모듈레이션 */
  private modulateKey(act: RigAction, t: number, u: number, k: Float32Array): void {
    const env = sstep(0, 0.15, u) * (1 - sstep(0.85, 1, u));
    switch (act) {
      case 'reload': {
        const r = Math.sin(t * 9) * 0.1 * env;
        k[KL + 1] += r;
        break;
      }
      case 'eat': {
        const m = Math.max(0, Math.sin(t * 4.2 - 1.2)) * env;
        lerpKey(k, k, EAT_MOUTH, m);
        break;
      }
      case 'block_hit': {
        const b = Math.sin(Math.PI * clamp(u * 1.6, 0, 1)) * (1 - u * 0.3);
        k[KR + 2] -= 0.09 * b;
        k[KL + 2] -= 0.09 * b;
        k[KR + 1] += 0.03 * b;
        k[KL + 1] += 0.03 * b;
        k[KPIT] -= 0.14 * b;
        break;
      }
      case 'stealth_kill': {
        if (u > 0.5 && u < 0.8) k[KR + 2] += Math.sin((u - 0.5) * 30) * 0.05;
        break;
      }
      default:
        break;
    }
  }

  private fullBody(act: RigAction, t: number, u: number): void {
    const P = this.pAct;
    const s = this.s;
    switch (act) {
      case 'hit': {
        const b = u < 0.18 ? smooth(u / 0.18) : 1 - smooth((u - 0.18) / 0.82);
        const sg = this.actVar === 1 ? 1 : -1;
        P.copy(this.pBase);
        P.mulE(BI.spine, sg * 0.3 * b, 0, 0);
        P.mulE(BI.chest, sg * 0.25 * b, 0, 0);
        P.mulE(BI.neck, sg * 0.35 * b, 0, 0);
        P.mulE(BI.armL_up, 0, 0, 0.3 * b);
        P.mulE(BI.armR_up, 0, 0, -0.3 * b);
        P.mulE(BI.legL_lo, 0.2 * b, 0, 0);
        P.mulE(BI.legR_lo, 0.2 * b, 0, 0);
        P.hp[1] -= 0.03 * b * s;
        P.hp[2] += -sg * -0.05 * b * s;
        break;
      }
      case 'stagger': {
        const b = u < 0.15 ? smooth(u / 0.15) : u < 0.55 ? 1 : 1 - smooth((u - 0.55) / 0.45);
        const sw = Math.sin(u * TAU) * b;
        P.copy(this.pBase);
        P.mulE(BI.spine, -0.35 * b, 0, sw * 0.15);
        P.mulE(BI.chest, -0.2 * b, sw * 0.2, 0);
        P.mulE(BI.neck, -0.3 * b, 0, -sw * 0.2);
        P.mulE(BI.armL_up, -0.2 * b, 0, 0.75 * b);
        P.mulE(BI.armR_up, -0.2 * b, 0, -0.75 * b);
        P.mulE(BI.legR_up, 0.4 * b, 0, 0);
        P.mulE(BI.legR_lo, 0.35 * b, 0, 0);
        P.mulE(BI.legL_lo, 0.3 * b, 0, 0);
        P.hp[1] -= 0.07 * b * s;
        P.hp[2] -= 0.12 * b * s;
        break;
      }
      case 'knockdown': {
        const P1 = this.pT1, P2 = this.pT2;
        this.staggerBack(P1);
        this.genDowned(P2, 0);
        if (u < 0.25) blendPose(P, this.pBase, P1, smooth(u / 0.25));
        else {
          const v = (u - 0.25) / 0.75;
          blendPose(P, P1, P2, smooth(v));
          P.hp[1] = P1.hp[1] + (P2.hp[1] - P1.hp[1]) * easeIn(v);
        }
        break;
      }
      case 'getup': {
        const P1 = this.pT1, P2 = this.pT2;
        if (u < 0.35) {
          this.genDowned(P1, this.time);
          this.sitUp(P2);
          blendPose(P, P1, P2, smooth(u / 0.35));
        } else if (u < 0.7) {
          this.sitUp(P1);
          this.genCrouch(P2, false, 0);
          blendPose(P, P1, P2, smooth((u - 0.35) / 0.35));
        } else {
          this.genCrouch(P1, false, 0);
          blendPose(P, P1, this.pBase, smooth((u - 0.7) / 0.3));
        }
        break;
      }
      case 'death': {
        const P1 = this.pT1, P2 = this.pT2;
        this.buckle(P1);
        this.genDead(P2);
        if (u < 0.3) blendPose(P, this.pBase, P1, smooth(u / 0.3));
        else {
          const v = (u - 0.3) / 0.7;
          blendPose(P, P1, P2, smooth(v));
          P.hp[1] = P1.hp[1] + (P2.hp[1] - P1.hp[1]) * easeIn(v);
        }
        break;
      }
      case 'roll': {
        this.genTuck(this.pT1);
        const wt = sstep(0, 0.18, u) * (1 - sstep(0.82, 1, u));
        blendPose(P, this.pBase, this.pT1, wt);
        const th = TAU * sstep(0.12, 0.88, u);
        P.preE(BI.hips, th, 0, 0);
        break;
      }
      case 'vault': {
        const V = this.pT1;
        V.copy(this.pBase);
        V.hp[1] += 0.35 * s;
        V.setE(BI.hips, 0.2, 0, -0.45);
        V.setE(BI.spine, 0.15, 0, 0.25);
        V.setE(BI.legL_up, -0.9, 0, -0.5);
        V.setE(BI.legR_up, -0.7, 0, -0.75);
        V.setE(BI.legL_lo, 0.6, 0, 0);
        V.setE(BI.legR_lo, 0.7, 0, 0);
        V.setE(BI.armR_up, -0.3, 0, -0.8);
        V.setE(BI.armR_lo, -0.3, 0, 0);
        this.rootToChest(V, 0.12 * s, 0.95 * s, 0.4 * s, _t);
        this.armIK(V, 1, _t.x, _t.y, _t.z, 0, 0, 1, 0, 1, 0, -0.5);
        const wv = sstep(0, 0.3, u) * (1 - sstep(0.7, 1, u));
        blendPose(P, this.pBase, V, wv);
        break;
      }
      case 'climb': {
        const P1 = this.pT1, P2 = this.pT2;
        if (u < 0.4) {
          this.genHang(P1, false);
          this.climbPress(P2);
          blendPose(P, P1, P2, smooth(u / 0.4));
        } else if (u < 0.75) {
          this.climbPress(P1);
          this.genCrouch(P2, false, 0);
          blendPose(P, P1, P2, smooth((u - 0.4) / 0.35));
        } else {
          this.genCrouch(P1, false, 0);
          blendPose(P, P1, this.pBase, smooth((u - 0.75) / 0.25));
        }
        break;
      }
      case 'land_hard': {
        const L = this.pT1;
        this.genCrouch(L, false, 0);
        L.hp[1] = -0.5 * s;
        for (const side of [1, -1]) this.legIK(L, side, side * 0.14 * s * this.w, 0.085 * s, 0.06 * s, side * 0.35, 0, 1);
        L.setE(BI.spine, 0.55, 0, 0);
        L.setE(BI.neck, -0.45, 0, 0);
        this.armIK(L, 1, 0.16 * s, -0.3 * s, 0.35 * s, 0, -0.3, 1, 0, 1, -1, 0);
        this.armIK(L, -1, -0.16 * s, -0.3 * s, 0.35 * s, 0, -0.3, 1, 0, -1, -1, 0);
        const wl = sstep(0, 0.12, u) * (1 - sstep(0.45, 1, u));
        blendPose(P, this.pBase, L, wl);
        break;
      }
      case 'bind': {
        const B = this.pT1;
        B.identity();
        B.hp[1] = -0.45 * s;
        B.setE(BI.spine, 0.45, 0, 0);
        B.setE(BI.chest, 0.1, 0, 0);
        B.setE(BI.neck, -0.1, 0, 0);
        this.legIK(B, 1, 0.13 * s, 0.085 * s, 0.32 * s, 0.2, 0, 1);
        this.legIK(B, -1, -0.11 * s, 0.09 * s, -0.3 * s, -0.1, -0.3, 1, 0.9);
        const tw = Math.sin(t * 6), tw2 = Math.cos(t * 6);
        this.armIK(B, 1, (0.07 + tw * 0.04) * s, (-0.48 + tw2 * 0.03) * s, (0.4 + tw2 * 0.04) * s, 0, -0.5, 1, 0, 1, -0.6, 0);
        this.armIK(B, -1, (-0.07 + tw2 * 0.04) * s, (-0.48 - tw * 0.03) * s, (0.4 - tw * 0.04) * s, 0, -0.5, 1, 0, -1, -0.6, 0);
        const wb = sstep(0, 0.15, u) * (1 - sstep(0.88, 1, u));
        blendPose(P, this.pBase, B, wb);
        break;
      }
      case 'struggle': {
        const e = sstep(0, 0.1, u) * (1 - sstep(0.85, 1, u));
        P.copy(this.pBase);
        P.mulE(BI.spine, 0, Math.sin(t * 9) * 0.3 * e, Math.sin(t * 7) * 0.12 * e);
        P.mulE(BI.chest, 0, Math.sin(t * 9 + 0.5) * 0.2 * e, 0);
        P.mulE(BI.neck, 0, -Math.sin(t * 9) * 0.25 * e, 0);
        P.mulE(BI.armL_up, Math.sin(t * 11) * 0.25 * e, 0, Math.abs(Math.sin(t * 8)) * 0.15 * e);
        P.mulE(BI.armR_up, Math.sin(t * 11 + 1.5) * 0.25 * e, 0, -Math.abs(Math.sin(t * 8 + 1)) * 0.15 * e);
        P.hp[0] += Math.sin(t * 9) * 0.03 * e * s;
        break;
      }
      default: {
        if (this.actKick) this.kick(t);
        else P.copy(this.pBase);
        break;
      }
    }
  }

  /** 주먹 자세 강공격 = 앞차기 (다리 덮어씀) */
  private kick(t: number): void {
    const P = this.pAct;
    P.copy(this.pLoco);
    this.actKey.set(FIST_GUARD);
    this.applyKey(P, this.actKey);
    const W = this.actWind, A = this.actActive, D = this.actDur;
    let env: number, ext: number;
    if (t < W * 0.6) {
      env = smooth(t / (W * 0.6));
      ext = 0;
    } else if (t < W) {
      env = 1;
      ext = easeIn((t - W * 0.6) / (W * 0.4));
    } else if (t < W + A) {
      env = 1;
      ext = 1;
    } else {
      const r = (t - W - A) / Math.max(0.01, D - W - A);
      env = 1 - smooth(r);
      ext = 1 - smooth(r * 1.6);
    }
    P.setE(BI.legR_up, -1.45 * env, 0, -0.04);
    P.setE(BI.legR_lo, 1.8 * env * (1 - ext) + 0.05 * env, 0, 0);
    P.setE(BI.footR, -0.5 * env * ext, 0, 0);
    P.setE(BI.legL_up, -0.08 * env, 0, 0.03);
    P.setE(BI.legL_lo, 0.18 * env, 0, 0);
    P.setE(BI.footL, -0.1 * env, 0, 0);
    P.mulE(BI.spine, -0.18 * env, 0, 0);
    P.hp[1] -= 0.03 * env * this.s;
  }

  private staggerBack(p: Pose): void {
    p.copy(this.pBase);
    p.mulE(BI.spine, -0.4, 0, 0);
    p.mulE(BI.chest, -0.2, 0, 0);
    p.mulE(BI.neck, -0.3, 0, 0);
    p.setE(BI.armL_up, -0.6, 0, 0.9);
    p.setE(BI.armR_up, -0.6, 0, -0.9);
    p.setE(BI.armL_lo, -0.4, 0, 0);
    p.setE(BI.armR_lo, -0.4, 0, 0);
    p.setE(BI.legL_up, -0.25, 0, 0.05);
    p.setE(BI.legR_up, -0.15, 0, -0.05);
    p.setE(BI.legL_lo, 0.55, 0, 0);
    p.setE(BI.legR_lo, 0.5, 0, 0);
    p.hp[1] = -0.15 * this.s;
    p.hp[2] = -0.1 * this.s;
  }

  private buckle(p: Pose): void {
    p.copy(this.pBase);
    p.setE(BI.hips, 0.1, 0, 0.05);
    p.setE(BI.spine, 0.35, 0, 0);
    p.setE(BI.chest, 0.1, 0, 0);
    p.setE(BI.neck, 0.4, 0, 0);
    p.setE(BI.head, 0.1, 0.2, 0);
    p.setE(BI.legL_up, -0.5, 0, 0.05);
    p.setE(BI.legR_up, -0.35, 0, -0.05);
    p.setE(BI.legL_lo, 1.0, 0, 0);
    p.setE(BI.legR_lo, 0.8, 0, 0);
    this.relaxedArms(p, 0.05, 0.1, 0.1);
    p.hp[0] = 0;
    p.hp[1] = -0.3 * this.s;
    p.hp[2] = 0;
  }

  private sitUp(p: Pose): void {
    p.identity();
    p.hp[1] = 0.14 - this.hipsRest.y;
    p.hp[2] = -0.2 * this.s;
    p.setE(BI.hips, -0.35, 0, 0);
    p.setE(BI.spine, 0.25, 0, 0);
    p.setE(BI.chest, 0.1, 0, 0);
    p.setE(BI.neck, 0.1, 0, 0);
    p.setE(BI.legL_up, -1.3, 0, 0.1);
    p.setE(BI.legR_up, -1.0, 0, -0.1);
    p.setE(BI.legL_lo, 1.9, 0, 0);
    p.setE(BI.legR_lo, 1.4, 0, 0);
    p.setE(BI.footL, -0.3, 0, 0);
    p.setE(BI.footR, -0.2, 0, 0);
    p.setE(BI.armL_up, 0.6, 0, 0.2);
    p.setE(BI.armR_up, 0.6, 0, -0.2);
    p.setE(BI.armL_lo, -0.1, 0, 0);
    p.setE(BI.armR_lo, -0.1, 0, 0);
  }

  /** 기어오르기 중간: 턱 위로 몸을 밀어 올림 (게임이 루트를 턱 위로 옮긴다고 가정) */
  private climbPress(p: Pose): void {
    p.identity();
    const s = this.s;
    p.hp[1] = -0.2 * s;
    p.setE(BI.hips, 0.4, 0, 0);
    p.setE(BI.spine, 0.45, 0, 0);
    p.setE(BI.neck, -0.4, 0, 0);
    p.setE(BI.legL_up, -1.4, 0, 0.05);
    p.setE(BI.legL_lo, 1.9, 0, 0);
    p.setE(BI.legR_up, -0.3, 0, -0.05);
    p.setE(BI.legR_lo, 0.6, 0, 0);
    p.setE(BI.footR, 0.4, 0, 0);
    this.rootToChest(p, 0.22 * s, this.hipsRest.y + 0.05 * s, 0.3 * s, _t);
    this.armIK(p, 1, _t.x, _t.y, _t.z, 0, -0.2, 1, 0, 1, 0, -1);
    this.rootToChest(p, -0.22 * s, this.hipsRest.y + 0.05 * s, 0.3 * s, _t);
    this.armIK(p, -1, _t.x, _t.y, _t.z, 0, -0.2, 1, 0, -1, 0, -1);
  }

  // ───────────────────────── 가산 레이어 ─────────────────────────

  private applyAdditive(p: Pose, st: RigState): void {
    const loco = st.locomotion;
    this.lastStance = st.stance;
    if (loco === 'dead') return;
    const lying = loco === 'downed';
    const fullAct = this.act !== null && this.actFull && !this.actKick;
    // 기울기
    if (!lying && !fullAct && (loco === 'walk' || loco === 'run' || loco === 'sprint' || loco === 'crouch_walk' || loco === 'mounted')) {
      const l = clamp(st.lean, -1, 1) * 0.22;
      p.mulE(BI.spine, 0, 0, l * 0.5);
      p.mulE(BI.chest, 0, 0, l * 0.5);
      p.mulE(BI.neck, 0, 0, -l * 0.4);
    }
    // 조준 피치
    const pitch = clamp(st.aimPitch, -1.2, 1.2);
    if (pitch !== 0 && !lying && !fullAct && loco !== 'hang' && loco !== 'hang_move') {
      const ranged = st.aiming && !VEHICLE_LOCO.has(loco) && (st.stance === 'bow' || st.stance === 'gun' || st.stance === 'throw');
      if (ranged) {
        p.mulE(BI.spine, -pitch * 0.4, 0, 0);
        p.mulE(BI.chest, -pitch * 0.4, 0, 0);
        p.mulE(BI.neck, -pitch * 0.2, 0, 0);
      } else {
        p.mulE(BI.neck, -pitch * 0.3, 0, 0);
        p.mulE(BI.head, -pitch * 0.3, 0, 0);
      }
    }
    // 시선
    const yaw = clamp(st.lookYaw, -1.2217, 1.2217);
    if (yaw !== 0) {
      p.mulE(BI.neck, 0, yaw * 0.4, 0);
      p.mulE(BI.head, 0, yaw * 0.6, 0);
    }
  }

  // ───────────────────────── 부착물 보조 ─────────────────────────

  private updateBowString(): void {
    const bs = this.bowString;
    if (!bs) return;
    const nockZ = bs.restZ - this.draw * 0.55 * this.s;
    const dz = nockZ - bs.tipZ;
    const len = Math.sqrt(bs.tipY * bs.tipY + dz * dz);
    bs.top.position.set(0, bs.tipY, bs.tipZ);
    bs.top.rotation.set(Math.atan2(-dz, bs.tipY), 0, 0);
    bs.top.scale.set(1, len, 1);
    bs.bot.position.set(0, -bs.tipY, bs.tipZ);
    bs.bot.rotation.set(Math.atan2(dz, bs.tipY), 0, 0);
    bs.bot.scale.set(1, len, 1);
  }

  private updateFlash(dt: number): void {
    if (this.flashT > 0) {
      if (!this.flashMat) {
        this.flashMat = (MAT.character as THREE.MeshStandardMaterial).clone();
        this.flashMat.name = 'proc_flash';
      }
      this.flashT = Math.max(0, this.flashT - dt);
      const k = this.flashT / this.flashDur;
      this.flashMat.emissive.setRGB(1, 0.55 + 0.45 * k, 0.5 + 0.5 * k);
      this.flashMat.emissiveIntensity = 1.6 * k;
      if (this.mesh.material !== this.flashMat) this.mesh.material = this.flashMat;
      if (this.flashT <= 0) this.mesh.material = MAT.character;
    }
  }
}
