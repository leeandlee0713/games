import * as THREE from 'three';
import { shared } from '../engine/PS1Material.js';

const EYE = 1.58;
const R = 0.27;

/** 1인칭 이동, 충돌, 손전등 */
export class Player {
  constructor(map, audio) {
    this.map = map;
    this.audio = audio;
    this.cam = new THREE.PerspectiveCamera(62, 4 / 3, 0.04, 60);
    this.pos = new THREE.Vector3(2, 0, 6.2);
    this.yaw = 0;
    this.pitch = 0;
    this.vel = new THREE.Vector2();
    this.eyeY = EYE;
    this.canMove = false;
    this.canLook = false;
    this.flash = false;
    this.flashGain = 1;
    this.flashDir = new THREE.Vector3(0, 0, -1);
    this.sens = 1;
    this.stride = 0;
    this.bobT = 0;
    this.running = false;
    this.speed = 0;
    this.zone = 'office';
    this.surface = 'lino';
    this.shake = 0;
    this.fov = 62;
    this.look = new THREE.Vector3(0, 0, -1);
    this.runFactor = 1;
  }

  teleport(x, y, z, yaw = 0, pitch = 0) {
    this.pos.set(x, y, z);
    this.yaw = yaw;
    this.pitch = pitch;
    this.vel.set(0, 0);
    this.speed = 0;
    this.eyeY = EYE;
    this.sync();
    this.flashDir.copy(this.look);
  }

  get eye() {
    return this.cam.position;
  }

  sync() {
    const cp = Math.cos(this.pitch);
    this.look.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
  }

  collide(x, z) {
    let px = x;
    let pz = z;
    const y0 = this.pos.y + 0.32;
    const y1 = this.pos.y + 1.6;
    for (let pass = 0; pass < 2; pass++) {
      for (const c of this.map.colliders) {
        if (!c.on || c.y1 < y0 || c.y0 > y1) continue;
        const nx = Math.max(c.x0, Math.min(px, c.x1));
        const nz = Math.max(c.z0, Math.min(pz, c.z1));
        const dx = px - nx;
        const dz = pz - nz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= R * R) continue;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          px = nx + (dx / d) * R;
          pz = nz + (dz / d) * R;
        } else {
          // 상자 안에 들어와 버렸으면 가장 가까운 면으로 밀어낸다
          const l = px - c.x0;
          const r = c.x1 - px;
          const t = pz - c.z0;
          const b = c.z1 - pz;
          const m = Math.min(l, r, t, b);
          if (m === l) px = c.x0 - R;
          else if (m === r) px = c.x1 + R;
          else if (m === t) pz = c.z0 - R;
          else pz = c.z1 + R;
        }
      }
    }
    return [px, pz];
  }

  update(dt, input) {
    if (this.canLook) {
      const k = 0.0021 * this.sens;
      this.yaw -= input.mouse.dx * k;
      this.pitch -= input.mouse.dy * k;
      const t = 1.9 * dt;
      if (input.held('ArrowLeft')) this.yaw += t;
      if (input.held('ArrowRight')) this.yaw -= t;
      if (input.held('ArrowUp')) this.pitch += t * 0.7;
      if (input.held('ArrowDown')) this.pitch -= t * 0.7;
      this.pitch = Math.max(-1.35, Math.min(1.35, this.pitch));
    }
    let fx = 0;
    let fz = 0;
    if (this.canMove) {
      if (input.held('KeyW')) fz += 1;
      if (input.held('KeyS')) fz -= 1;
      if (input.held('KeyD')) fx += 1;
      if (input.held('KeyA')) fx -= 1;
      // 스틱은 민 만큼만 빨라진다
      fx += input.stick.x;
      fz += input.stick.y;
    }
    this.running = this.canMove && (fx || fz) && input.held('ShiftLeft', 'ShiftRight') && fz > -0.3;
    const L = Math.max(1, Math.hypot(fx, fz));
    const max = (this.running ? 3.75 : 2.05) * this.runFactor;
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const tx = ((fx * c - fz * s) / L) * max;
    const tz = ((-fx * s - fz * c) / L) * max;
    const acc = 1 - Math.exp(-dt * 11);
    this.vel.x += (tx - this.vel.x) * acc;
    this.vel.y += (tz - this.vel.y) * acc;

    const ox = this.pos.x;
    const oz = this.pos.z;
    const step = (dx, dz) => {
      const [nx, nz] = this.collide(this.pos.x + dx, this.pos.z + dz);
      const f = this.map.floorAt(nx, nz, this.pos.y);
      if (!f) return false;
      this.pos.x = nx;
      this.pos.z = nz;
      this.ground = f;
      return true;
    };
    const n = Math.max(1, Math.ceil(Math.hypot(this.vel.x, this.vel.y) * dt / 0.12));
    for (let i = 0; i < n; i++) {
      const dx = (this.vel.x * dt) / n;
      const dz = (this.vel.y * dt) / n;
      if (!step(dx, dz) && !step(dx, 0)) step(0, dz);
    }
    const g = this.ground ?? this.map.floorAt(this.pos.x, this.pos.z, this.pos.y);
    if (g) {
      this.pos.y += (g.y - this.pos.y) * Math.min(1, dt * 14);
      if (Math.abs(g.y - this.pos.y) < 0.002) this.pos.y = g.y;
      this.surface = g.surface;
      this.zone = g.zone;
    }
    const moved = Math.hypot(this.pos.x - ox, this.pos.z - oz);
    this.speed = dt > 0 ? moved / dt : 0;

    // 발소리와 고개 흔들림
    this.stride += moved;
    this.bobT += moved * 3.3;
    const gait = this.running ? 1.32 : 0.98;
    if (this.stride > gait) {
      this.stride -= gait;
      this.audio?.step(this.surface, { gain: this.running ? 1 : 0.62 });
    }
    const b = Math.min(1, this.speed / 2);
    const bob = Math.sin(this.bobT) * 0.03 * b;
    const sway = Math.cos(this.bobT * 0.5) * 0.018 * b;

    this.sync();
    this.shake = Math.max(0, this.shake - dt * 1.6);
    const sh = this.shake * this.shake;
    this.cam.position.set(this.pos.x + c * sway, this.pos.y + EYE + bob, this.pos.z - s * sway);
    this.cam.rotation.set(this.pitch + (Math.random() - 0.5) * sh * 0.12, this.yaw + (Math.random() - 0.5) * sh * 0.12, sway * 0.25 + (Math.random() - 0.5) * sh * 0.1, 'YXZ');
    if (Math.abs(this.cam.fov - this.fov) > 0.05) {
      this.cam.fov += (this.fov - this.cam.fov) * Math.min(1, dt * 9);
      this.cam.updateProjectionMatrix();
    }
    this.cam.updateMatrixWorld();

    this.flashDir.lerp(this.look, 1 - Math.exp(-dt * 13)).normalize();
    this.applyFlash();
  }

  applyFlash() {
    const on = this.flash ? this.flashGain : 0;
    shared.uFlashPos.value.copy(this.cam.position).addScaledVector(this.look, 0.05);
    shared.uFlashPos.value.y -= 0.16;
    shared.uFlashPos.value.x += Math.cos(this.yaw) * 0.13;
    shared.uFlashPos.value.z -= Math.sin(this.yaw) * 0.13;
    shared.uFlashDir.value.copy(this.flashDir);
    shared.uFlashCol.value.set(2.5 * on, 2.3 * on, 1.85 * on);
  }
}
