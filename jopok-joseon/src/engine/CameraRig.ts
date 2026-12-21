import * as THREE from 'three';
import type { PhysicsWorld } from './PhysicsWorld';
import { G } from './PhysicsWorld';
import { angleDiff, clamp, damp, dampAngle, lerp } from '../core/MathUtil';

/** 3인칭 궤도 카메라: 스프링 암 충돌 줌인, 휠 거리, 어깨 너머 조준, 락온, 흔들림 */
export class CameraRig {
  yaw = Math.PI; // 북쪽(-z)을 바라보며 시작
  pitch = -0.18;
  distance = 6.4;
  minDist = 2.5;
  maxDist = 14;
  aimBlend = 0;
  currentDist = 6.4;
  /** 실내: 벽과 부딪혀 당겨지지 않음 (가리는 벽은 실내 쪽에서 숨김) */
  noCollide = false;
  /** 마우스 시점 (좌클릭으로 켜고 끔). 꺼져 있으면 이동 방향을 따라 카메라가 돎 */
  freeLook = false;
  /** 1인칭 */
  firstPerson = false;
  private followHeading = 0;
  private followAmount = 0;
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

  /** 이동 방향 따라가기 입력 (매 프레임): heading = 진행 방향, amount 0~1 = 얼마나 따라갈지 */
  follow(heading: number, amount: number): void {
    this.followHeading = heading;
    this.followAmount = amount;
  }

  /** 마우스로 직접 돌리는 중인지 (1인칭·조준은 늘 마우스) */
  get mouseControlled(): boolean {
    return this.freeLook || this.firstPerson || this.aimBlend > 0.3;
  }

  look(dx: number, dy: number, sens: number): void {
    const s = sens * (1 - this.aimBlend * 0.45);
    this.yaw -= dx * s;
    this.pitch = clamp(this.pitch - dy * s, this.firstPerson ? -1.4 : -1.25, this.firstPerson ? 1.35 : 0.85);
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
    // GTA 식 자동 시점: 마우스 시점이 꺼져 있으면 진행 방향 뒤로 천천히 돌아감
    if (!lockTarget && !this.mouseControlled && this.followAmount > 0.01) {
      // 천천히 따라 돎: 차이에 비례하되 초당 0.9rad 를 넘지 않음 (옆걸음으로 맴돌지 않게)
      const diff = angleDiff(this.yaw, this.followHeading);
      const step = clamp(diff * 1.6 * this.followAmount, -0.9 * this.followAmount, 0.9 * this.followAmount) * dt;
      this.yaw += step;
      this.pitch = damp(this.pitch, -0.2, 1.2 * this.followAmount, dt);
    }
    if (this.firstPerson) {
      // 1인칭: 눈높이에서 바로 봄
      const eye = (crouch ? 0.62 : 0.93) * height;
      const cp1 = Math.cos(this.pitch), sp1 = Math.sin(this.pitch);
      this.forward.set(Math.sin(this.yaw) * cp1, sp1, Math.cos(this.yaw) * cp1);
      this.right.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
      this.pivot.set(target.x, target.y + eye, target.z);
      this.cam.position.set(target.x + Math.sin(this.yaw) * 0.18, target.y + eye, target.z + Math.cos(this.yaw) * 0.18);
      this.currentDist = 0;
      if (this.shake > 0.001) {
        this.shakeT += dt * 38;
        const a = this.shake * this.shake * 0.05;
        this.cam.position.y += Math.sin(this.shakeT * 1.7) * a;
        this.shake = Math.max(0, this.shake - dt * 2.4);
      }
      this.tmp.copy(this.cam.position).addScaledVector(this.forward, 20);
      this.cam.lookAt(this.tmp);
      const fov1 = lerp(70, 52, this.aimBlend) + Math.max(0, (this.fovKick = Math.max(0, this.fovKick - dt * 8)));
      if (Math.abs(this.cam.fov - fov1) > 0.05) {
        this.cam.fov = fov1;
        this.cam.updateProjectionMatrix();
      }
      return;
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
    // 실내(인형의 집 시점)에선 벽을 가리지 않고 숨기므로 부딪힘 없음
    const hitDist = this.noCollide ? Infinity : this.physics.rayDist(origin, this.tmp, wantDist + 0.3, G.STATIC | G.GATE);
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
