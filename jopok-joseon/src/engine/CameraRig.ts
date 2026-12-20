import * as THREE from 'three';
import type { PhysicsWorld } from './PhysicsWorld';
import { G } from './PhysicsWorld';
import { clamp, damp, dampAngle, lerp } from '../core/MathUtil';

/** 3인칭 궤도 카메라: 스프링 암 충돌 줌인, 휠 거리, 어깨 너머 조준, 락온, 흔들림 */
export class CameraRig {
  yaw = Math.PI; // 북쪽(-z)을 바라보며 시작
  pitch = -0.18;
  distance = 4.6;
  minDist = 2.2;
  maxDist = 9;
  aimBlend = 0;
  private currentDist = 4.6;
  private pivot = new THREE.Vector3();
  private shake = 0;
  private shakeT = 0;
  private fovKick = 0;
  readonly forward = new THREE.Vector3();
  readonly right = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private desired = new THREE.Vector3();

  constructor(private cam: THREE.PerspectiveCamera, private physics: PhysicsWorld) {}

  addShake(amount: number): void {
    this.shake = Math.min(1.2, this.shake + amount);
  }
  kickFov(amount: number): void {
    this.fovKick = Math.max(this.fovKick, amount);
  }

  look(dx: number, dy: number, sens: number): void {
    const s = sens * (1 - this.aimBlend * 0.45);
    this.yaw -= dx * s;
    this.pitch = clamp(this.pitch - dy * s, -1.25, 0.85);
  }

  zoom(steps: number): void {
    this.distance = clamp(this.distance + steps * 0.6, this.minDist, this.maxDist);
  }

  /**
   * @param target 플레이어 발 위치
   * @param height 플레이어 키
   * @param aiming 어깨 너머 조준
   * @param lockTarget 락온 대상 (있으면 yaw 를 끌어당김)
   */
  update(dt: number, target: THREE.Vector3, height: number, aiming: boolean, lockTarget: THREE.Vector3 | null, crouch: boolean): void {
    this.aimBlend = damp(this.aimBlend, aiming ? 1 : 0, 12, dt);
    if (lockTarget) {
      const want = Math.atan2(lockTarget.x - target.x, lockTarget.z - target.z);
      this.yaw = dampAngle(this.yaw, want, 7, dt);
      const dist = Math.hypot(lockTarget.x - target.x, lockTarget.z - target.z);
      const wantPitch = clamp(-0.12 - Math.atan2(target.y - lockTarget.y, Math.max(2, dist)) * 0.5, -0.6, 0.3);
      this.pitch = damp(this.pitch, wantPitch, 4, dt);
    }
    const pivotH = (crouch ? 0.72 : 0.86) * height + 0.25;
    this.pivot.set(target.x, damp(this.pivot.y || target.y + pivotH, target.y + pivotH, 14, dt), target.z);
    this.pivot.x = target.x;
    this.pivot.z = target.z;

    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    // 카메라가 바라보는 방향
    this.forward.set(Math.sin(this.yaw) * cp, sp, Math.cos(this.yaw) * cp);
    this.right.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));

    const shoulder = lerp(0.35, 0.62, this.aimBlend);
    const wantDist = lerp(this.distance, 1.75, this.aimBlend);
    // 어깨 오프셋 지점
    const sx = this.pivot.x + this.right.x * shoulder;
    const sz = this.pivot.z + this.right.z * shoulder;
    const sy = this.pivot.y + lerp(0, 0.08, this.aimBlend);
    this.tmp.set(-this.forward.x, -this.forward.y, -this.forward.z);
    // 스프링 암: 피벗→카메라 방향으로 레이
    const origin = { x: sx, y: sy, z: sz };
    const hitDist = this.physics.rayDist(origin, this.tmp, wantDist + 0.3, G.STATIC | G.GATE);
    const allowed = Math.max(0.6, Math.min(wantDist, hitDist - 0.3));
    this.currentDist = allowed < this.currentDist ? allowed : damp(this.currentDist, allowed, 4, dt);
    this.desired.set(sx + this.tmp.x * this.currentDist, sy + this.tmp.y * this.currentDist, sz + this.tmp.z * this.currentDist);

    this.cam.position.copy(this.desired);
    // 흔들림
    if (this.shake > 0.001) {
      this.shakeT += dt * 38;
      const a = this.shake * this.shake * 0.12;
      this.cam.position.x += Math.sin(this.shakeT * 1.3) * a;
      this.cam.position.y += Math.sin(this.shakeT * 1.7 + 1.1) * a;
      this.cam.position.z += Math.cos(this.shakeT * 1.1) * a;
      this.shake = Math.max(0, this.shake - dt * 2.4);
    }
    this.tmp.set(sx + this.forward.x * 20, sy + this.forward.y * 20, sz + this.forward.z * 20);
    this.cam.lookAt(this.tmp);
    const baseFov = lerp(62, 48, this.aimBlend);
    this.fovKick = Math.max(0, this.fovKick - dt * 8);
    const fov = baseFov + this.fovKick;
    if (Math.abs(this.cam.fov - fov) > 0.05) {
      this.cam.fov = fov;
      this.cam.updateProjectionMatrix();
    }
  }

  /** 조준점: 카메라 중앙 레이가 처음 닿는 지점 (없으면 멀리) */
  aimPoint(out: THREE.Vector3, maxDist = 220): THREE.Vector3 {
    this.cam.getWorldDirection(this.tmp);
    const hit = this.physics.raycast(this.cam.position, this.tmp, maxDist, G.STATIC | G.NPC | G.PROP | G.GATE);
    if (hit) return out.copy(hit.point);
    return out.copy(this.cam.position).addScaledVector(this.tmp, maxDist);
  }

  /** 이동 입력을 카메라 기준 월드 방향으로 */
  moveDir(ix: number, iz: number, out: THREE.Vector3): THREE.Vector3 {
    // 카메라 forward 의 수평 성분
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const rx = -Math.cos(this.yaw), rz = Math.sin(this.yaw);
    out.set(fx * iz + rx * ix, 0, fz * iz + rz * ix);
    const l = out.length();
    if (l > 1) out.multiplyScalar(1 / l);
    return out;
  }
}
