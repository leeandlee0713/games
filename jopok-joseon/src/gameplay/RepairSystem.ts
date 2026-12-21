import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { Destructible } from '../world/HanyangWorld';
import type { CharacterRig, RigState } from '../engine/assets/IAssetProvider';
import { angleDiff, dampAngle } from '../core/MathUtil';
import { rng } from '../core/Random';

/** 부서지고 나서 장정들이 오기까지 (초) */
const DELAY = 14;
/** 한 물건 고치는 시간 (초) */
const WORK = 9;
/** 이보다 멀면 장정 없이 조용히 고쳐 둠 */
const NEAR = 140;
const MAX_CREWS = 3;
const WALK = 1.7;

interface Worker {
  rig: CharacterRig;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** 0: 메로 두드림, 1: 널빤지를 대어 맞춤 */
  role: number;
  swingT: number;
  moving: boolean;
}

interface Crew {
  props: Destructible[];
  i: number;
  phase: 'come' | 'work' | 'leave';
  workT: number;
  workers: Worker[];
  homeX: number;
  homeZ: number;
  told: boolean;
}

/**
 * 부서진 물건 수리: 잠시 뒤 장정 둘이 와서 두드리고 맞추면 물건이 아래부터 다시 차올라
 * 원래대로 돌아옵니다. 멀리 있을 때 부서진 것은 조용히 고쳐 둡니다.
 */
export class RepairSystem {
  private pending: { p: Destructible; at: number }[] = [];
  readonly crews: Crew[] = [];

  constructor(private ctx: GameContext) {
    ctx.world.onBroken = (p) => this.pending.push({ p, at: ctx.now + DELAY + rng.range(0, 6) });
  }

  get busy(): number {
    return this.crews.length;
  }

  update(dt: number): void {
    const ctx = this.ctx;
    const pp = ctx.player.actor.pos;
    const now = ctx.now;
    // 때가 된 일감 → 장정 부르기
    for (let k = this.pending.length - 1; k >= 0; k--) {
      const job = this.pending[k];
      const p = job.p;
      if (p.removed || p.alive || p.hidden) {
        this.pending.splice(k, 1);
        continue;
      }
      if (now < job.at) continue;
      if (Math.hypot(p.x - pp.x, p.z - pp.z) > NEAR) {
        ctx.world.restoreProp(p);
        this.pending.splice(k, 1);
        continue;
      }
      if (this.crews.length >= MAX_CREWS) {
        job.at = now + 4;
        continue;
      }
      // 가까이 부서진 것들은 한 패가 맡음
      const group: Destructible[] = [];
      for (let j = this.pending.length - 1; j >= 0; j--) {
        const q = this.pending[j].p;
        if (q.removed || q.alive || q.hidden) continue;
        if (Math.hypot(q.x - p.x, q.z - p.z) < 12) {
          group.push(q);
          this.pending.splice(j, 1);
        }
      }
      k = Math.min(k, this.pending.length);
      group.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
      this.crews.push(this.makeCrew(group));
    }
    for (let c = this.crews.length - 1; c >= 0; c--) {
      if (this.updateCrew(this.crews[c], dt)) {
        this.disposeCrew(this.crews[c]);
        this.crews.splice(c, 1);
      }
    }
  }

  private makeCrew(props: Destructible[]): Crew {
    const ctx = this.ctx;
    const p0 = props[0];
    // 가까운 문에서 나오고, 없으면 길 한쪽에서 옴
    let hx = p0.x, hz = p0.z;
    let bd = 40 * 40;
    let found = false;
    for (const d of ctx.world.doors) {
      const dd = (d.x - p0.x) ** 2 + (d.z - p0.z) ** 2;
      if (dd > 36 && dd < bd) {
        bd = dd;
        hx = d.x;
        hz = d.z;
        found = true;
      }
    }
    if (!found) {
      const a = rng.range(0, Math.PI * 2);
      hx = p0.x + Math.sin(a) * 16;
      hz = p0.z + Math.cos(a) * 16;
    }
    const workers: Worker[] = [];
    for (let r = 0; r < 2; r++) {
      const rig = ctx.assets.createCharacter(r === 0 ? 'npc_farmer_m' : 'npc_nobi', rng.int(0, 7));
      if (r === 0) {
        const mallet = ctx.assets.create('wpn_club');
        mallet.quaternion.setFromEuler(new THREE.Euler(1.5708, 0, 0));
        mallet.position.set(0, -0.09, 0).applyQuaternion(mallet.quaternion);
        rig.attach('handR', mallet);
      } else {
        const plank = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.05, 1.4), new THREE.MeshStandardMaterial({ color: 0x9a7650, roughness: 0.9 }));
        plank.position.set(0, 0, 0.35);
        rig.attach('handR', plank);
      }
      const x = hx + (r ? 0.8 : -0.8), z = hz + (r ? 0.5 : -0.5);
      const y = ctx.world.surfaceY(x, z, ctx.player.actor.pos.y + 2);
      rig.root.position.set(x, y, z);
      ctx.scene.add(rig.root);
      workers.push({ rig, x, y, z, yaw: 0, role: r, swingT: rng.range(0, 0.8), moving: false });
    }
    return { props, i: 0, phase: 'come', workT: 0, workers, homeX: hx, homeZ: hz, told: false };
  }

  /** 끝나면 true */
  private updateCrew(c: Crew, dt: number): boolean {
    const ctx = this.ctx;
    const pp = ctx.player.actor.pos;
    // 남은 물건 중 사라진(청크가 걷힌) 것은 건너뜀
    while (c.phase !== 'leave' && c.i < c.props.length && (c.props[c.i].removed || c.props[c.i].hidden || c.props[c.i].alive)) c.i++;
    if (c.phase !== 'leave' && c.i >= c.props.length) c.phase = 'leave';
    const far = Math.hypot(c.workers[0].x - pp.x, c.workers[0].z - pp.z) > NEAR + 80;
    if (far) {
      for (let k = c.i; k < c.props.length; k++) if (!c.props[k].alive) ctx.world.restoreProp(c.props[k]);
      return true;
    }
    const p = c.props[c.i];
    if (c.phase === 'come') {
      const all = this.walkTo(c, p, dt);
      if (all) {
        c.phase = 'work';
        c.workT = 0;
        if (!c.told && Math.hypot(p.x - pp.x, p.z - pp.z) < 35) {
          c.told = true;
          ctx.hud.notify('장정들이 부서진 것을 고치러 왔다', 'info', 2.5);
        }
      }
    } else if (c.phase === 'work') {
      c.workT += dt;
      ctx.world.setPropGrowth(p, 0.12 + 0.88 * Math.min(1, c.workT / WORK));
      for (const w of c.workers) {
        w.moving = false;
        w.yaw = dampAngle(w.yaw, Math.atan2(p.x - w.x, p.z - w.z), 6, dt);
        w.swingT -= dt;
        if (w.swingT <= 0) {
          if (w.role === 0) {
            w.swingT = 0.75 + rng.range(0, 0.25);
            w.rig.play('attack_light', { duration: 0.6 });
            if (Math.hypot(w.x - pp.x, w.z - pp.z) < 30) ctx.audio.hit('blunt', w.rig.root.position);
          } else {
            w.swingT = 1.6 + rng.range(0, 0.6);
            w.rig.play('interact', { duration: 1.2 });
          }
        }
      }
      if (c.workT >= WORK) {
        // 플레이어가 그 자리에 서 있으면 비킬 때까지 기다림
        if (Math.hypot(p.x - pp.x, p.z - pp.z) > Math.max(p.half[0], p.half[2]) + 0.6) {
          ctx.world.restoreProp(p);
          c.i++;
          c.phase = 'come';
        }
      }
    } else {
      // 돌아가 사라짐
      let done = true;
      for (const w of c.workers) {
        const tx = c.homeX + (w.role ? 0.8 : -0.8), tz = c.homeZ;
        if (!this.step(w, tx, tz, dt)) done = false;
      }
      if (done) return true;
    }
    for (const w of c.workers) this.animate(w, dt);
    return false;
  }

  /** 물건 양옆 자리로 걸어감. 둘 다 닿으면 true */
  private walkTo(c: Crew, p: Destructible, dt: number): boolean {
    const r = Math.max(p.half[0], p.half[2]) + 0.65;
    let all = true;
    for (const w of c.workers) {
      const side = w.role === 0 ? 1 : -1;
      const tx = p.x + Math.cos(p.yaw) * r * side, tz = p.z - Math.sin(p.yaw) * r * side;
      if (!this.step(w, tx, tz, dt)) all = false;
    }
    return all;
  }

  /** 한 걸음. 닿으면 true */
  private step(w: Worker, tx: number, tz: number, dt: number): boolean {
    const dx = tx - w.x, dz = tz - w.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.25) {
      w.moving = false;
      return true;
    }
    const want = Math.atan2(dx, dz);
    w.yaw = dampAngle(w.yaw, want, 8, dt);
    const sp = Math.abs(angleDiff(w.yaw, want)) < 1 ? Math.min(WALK, d / dt) : 0.3;
    w.x += Math.sin(w.yaw) * sp * dt;
    w.z += Math.cos(w.yaw) * sp * dt;
    w.moving = true;
    return false;
  }

  private animate(w: Worker, dt: number): void {
    w.y = this.ctx.world.surfaceY(w.x, w.z, w.y + 1.5);
    const st: RigState = {
      locomotion: w.moving ? 'walk' : 'idle',
      speed: w.moving ? WALK : 0,
      stance: w.role === 0 ? 'blunt' : 'none',
      aiming: false,
      aimPitch: 0,
      blocking: false,
      drawProgress: 0,
      lean: 0,
      lookYaw: 0,
    };
    w.rig.root.position.set(w.x, w.y, w.z);
    w.rig.root.rotation.y = w.yaw;
    w.rig.update(dt, st);
  }

  private disposeCrew(c: Crew): void {
    for (const w of c.workers) {
      w.rig.root.removeFromParent();
      w.rig.dispose();
    }
  }
}
