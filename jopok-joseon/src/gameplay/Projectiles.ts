import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { WeaponDef } from '../core/types';
import { G, WORLD_SOLID } from '../engine/PhysicsWorld';
import { lerp, pointSegDist } from '../core/MathUtil';
import { rng } from '../core/Random';
import type { Actor } from './Actor';

interface Projectile {
  kind: 'stone' | 'arrow' | 'shell';
  from: Actor;
  weapon: WeaponDef | null;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  gravity: number;
  damage: number;
  stun: number;
  life: number;
  mesh: THREE.Object3D;
  stuck: number;
  traveled: number;
  maxRange: number;
}

interface Tracer {
  line: THREE.Line;
  life: number;
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 0, 1);

/** 돌팔매·화살(포물선 투사체), 조총(즉발 판정 + 예광), 포탄(폭발) */
export class Projectiles {
  private list: Projectile[] = [];
  private tracers: Tracer[] = [];
  private stoneGeo = new THREE.IcosahedronGeometry(0.07, 0);
  private stoneMat = new THREE.MeshStandardMaterial({ color: 0x8a8378, roughness: 1 });
  private arrowTpl: THREE.Object3D | null = null;
  private shellTpl: THREE.Object3D | null = null;
  private tracerMat = new THREE.LineBasicMaterial({ color: 0xffe2a8, transparent: true, opacity: 0.9 });

  constructor(private ctx: GameContext) {}

  private makeMesh(kind: Projectile['kind']): THREE.Object3D {
    if (kind === 'stone') {
      const m = new THREE.Mesh(this.stoneGeo, this.stoneMat);
      m.castShadow = true;
      return m;
    }
    if (kind === 'arrow') {
      if (!this.arrowTpl) this.arrowTpl = this.ctx.assets.create('proj_arrow');
      return this.arrowTpl.clone();
    }
    if (!this.shellTpl) this.shellTpl = this.ctx.assets.create('proj_shell');
    return this.shellTpl.clone();
  }

  /** 원거리 무기 발사. charge 0~1 (활 당김) */
  fire(from: Actor, weapon: WeaponDef, origin: THREE.Vector3, dir: THREE.Vector3, charge = 1): void {
    const r = weapon.ranged;
    if (!r) return;
    if (r.projectile === 'bullet') {
      this.hitscan(from, weapon, origin, dir);
      return;
    }
    const speed = lerp(r.speedMin, r.speedMax, charge);
    const kind = r.projectile === 'arrow' ? 'arrow' : 'stone';
    const mesh = this.makeMesh(kind);
    mesh.position.copy(origin);
    this.ctx.scene.add(mesh);
    this.list.push({
      kind,
      from,
      weapon,
      pos: origin.clone(),
      vel: dir.clone().normalize().multiplyScalar(speed),
      gravity: r.gravity,
      damage: lerp(r.damageMin, r.damageMax, charge),
      stun: r.stun,
      life: 6,
      mesh,
      stuck: 0,
      traveled: 0,
      maxRange: r.maxRange * 1.4,
    });
  }

  /** 홍이포 포탄 */
  fireShell(from: Actor, origin: THREE.Vector3, vel: THREE.Vector3): void {
    const mesh = this.makeMesh('shell');
    mesh.position.copy(origin);
    this.ctx.scene.add(mesh);
    this.list.push({ kind: 'shell', from, weapon: null, pos: origin.clone(), vel: vel.clone(), gravity: 9.8, damage: 90, stun: 100, life: 10, mesh, stuck: 0, traveled: 0, maxRange: 600 });
  }

  /** 목표 지점에 닿는 포물선 발사 속도 (낮은 탄도) */
  ballistic(origin: THREE.Vector3, target: THREE.Vector3, speed: number, gravity: number, out: THREE.Vector3): boolean {
    const dx = target.x - origin.x, dz = target.z - origin.z;
    const dy = target.y - origin.y;
    const x = Math.hypot(dx, dz);
    const v2 = speed * speed;
    const disc = v2 * v2 - gravity * (gravity * x * x + 2 * dy * v2);
    if (disc < 0 || x < 0.01) {
      out.set(dx, dy, dz).normalize().multiplyScalar(speed);
      return false;
    }
    const ang = Math.atan2(v2 - Math.sqrt(disc), gravity * x);
    out.set((dx / x) * Math.cos(ang) * speed, Math.sin(ang) * speed, (dz / x) * Math.cos(ang) * speed);
    return true;
  }

  private canHit(from: Actor, b: Actor): boolean {
    if (b === from || b.dead || b.hidden) return false;
    if (from.kind === 'player') return true;
    if (b.kind === 'player') return true;
    return b.faction !== from.faction && from.targetId === b.id;
  }

  /** 선분과 겹치는 첫 행위자 */
  private actorOnSegment(from: Actor, a: THREE.Vector3, b: THREE.Vector3): { actor: Actor; t: number } | null {
    const len = a.distanceTo(b);
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    let best: { actor: Actor; t: number } | null = null;
    this.ctx.actors.query(mx, mz, len / 2 + 1.2, (act) => {
      if (!this.canHit(from, act)) return;
      const { d, t } = pointSegDist(act.pos.x, act.pos.z, a.x, a.z, b.x, b.z);
      if (d > act.radius + 0.12) return;
      const y = a.y + (b.y - a.y) * t;
      const downed = act.isDowned(this.ctx.now);
      const top = act.pos.y + (downed ? 0.5 : act.height + 0.05);
      if (y < act.pos.y - 0.05 || y > top) return;
      if (!best || t < best.t) best = { actor: act, t };
    });
    return best;
  }

  private hitscan(from: Actor, weapon: WeaponDef, origin: THREE.Vector3, dir: THREE.Vector3): void {
    const r = weapon.ranged!;
    const ctx = this.ctx;
    const maxD = r.maxRange;
    const exclude = from.collider;
    const hit = ctx.physics.raycast(origin, dir, maxD, WORLD_SOLID, exclude);
    const worldD = hit ? hit.toi : maxD;
    _b.copy(origin).addScaledVector(dir, worldD);
    // 행위자: 8 m 간격으로 구간 검사
    let actorHit: { actor: Actor; t: number } | null = null;
    let segStart = 0;
    while (segStart < worldD && !actorHit) {
      const segEnd = Math.min(worldD, segStart + 8);
      _a.copy(origin).addScaledVector(dir, segStart);
      const e = origin.clone().addScaledVector(dir, segEnd);
      const h = this.actorOnSegment(from, _a, e);
      if (h) actorHit = { actor: h.actor, t: (segStart + h.t * (segEnd - segStart)) / worldD };
      segStart = segEnd;
    }
    const end = actorHit ? origin.clone().addScaledVector(dir, actorHit.t * worldD) : _b.clone();
    this.tracer(origin, end);
    if (actorHit) {
      const falloff = 1 - Math.min(0.5, (actorHit.t * worldD) / maxD) * 0.6;
      ctx.combat.applyHit(from, actorHit.actor, {
        damage: lerp(r.damageMin, r.damageMax, rng.next()) * falloff,
        stun: r.stun,
        knockback: 2.2,
        kind: 'bullet',
        lethal: weapon.lethal,
        dir: new THREE.Vector3(dir.x, 0, dir.z).normalize(),
        melee: false,
        pierceArmor: r.pierceArmor,
        knockdown: true,
        weapon,
        point: end,
      });
    } else if (hit) {
      ctx.fx.hit(hit.point, 'bullet', hit.normal);
      ctx.fx.dust(hit.point, 5, 0x9a8a70, 0.4);
      const o = ctx.physics.ownerOf(hit.collider);
      if (o?.kind === 'prop') ctx.combat.damageProp(o.id, 60, from);
      const w = ctx.terrain.waterAt(end.x, end.z);
      if (w !== null && Math.abs(end.y - w) < 0.4) ctx.fx.splash(end);
    }
  }

  private tracer(a: THREE.Vector3, b: THREE.Vector3): void {
    const geo = new THREE.BufferGeometry().setFromPoints([a.clone(), b.clone()]);
    const line = new THREE.Line(geo, this.tracerMat.clone());
    this.ctx.scene.add(line);
    this.tracers.push({ line, life: 0.09 });
  }

  /** 폭발 (포탄) */
  explode(pos: THREE.Vector3, from: Actor | null, radius = 4.5, damage = 90): void {
    const ctx = this.ctx;
    ctx.fx.burst(pos, 0xffa040, 26);
    ctx.fx.gunSmoke(pos, new THREE.Vector3(0, 1, 0), true);
    ctx.fx.ring(pos, radius, 0xffcf8a, 0.7);
    ctx.fx.dust(pos, 20, 0x8a7458, 1.2);
    ctx.audio.explosion(pos);
    const pd = ctx.player.actor.pos.distanceTo(pos);
    ctx.camera.addShake(Math.max(0, 1 - pd / 40) * 0.9);
    ctx.actors.query(pos.x, pos.z, radius, (b, d) => {
      if (b.dead) return;
      const f = 1 - d / radius;
      const dir = new THREE.Vector3(b.pos.x - pos.x, 0, b.pos.z - pos.z);
      if (dir.lengthSq() < 1e-4) dir.set(1, 0, 0);
      dir.normalize();
      ctx.combat.applyHit(from, b, { damage: damage * f, stun: 100 * f, knockback: 5 * f, kind: 'explosion', lethal: true, dir, melee: false, pierceArmor: true, knockdown: true, point: b.chest.clone() });
    });
    ctx.world.propsNear(pos.x, pos.z, radius, (p) => ctx.combat.damageProp(p.id, 200, from));
  }

  update(dt: number): void {
    const ctx = this.ctx;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      if (p.stuck > 0) {
        p.stuck -= dt;
        if (p.stuck <= 0) {
          ctx.scene.remove(p.mesh);
          this.list.splice(i, 1);
        }
        continue;
      }
      p.life -= dt;
      p.vel.y -= p.gravity * dt;
      _a.copy(p.pos);
      _b.copy(p.pos).addScaledVector(p.vel, dt);
      const segLen = _a.distanceTo(_b);
      p.traveled += segLen;
      _d.copy(_b).sub(_a).divideScalar(Math.max(segLen, 1e-5));
      const wh = ctx.physics.raycast(_a, _d, segLen, WORLD_SOLID | G.DEBRIS, p.from.collider);
      const ah = this.actorOnSegment(p.from, _a, _b);
      const worldT = wh ? wh.toi / segLen : 2;
      const water = ctx.terrain.waterAt(_b.x, _b.z);
      if (ah && ah.t <= worldT) {
        const hp = _a.clone().lerp(_b, ah.t);
        if (p.kind === 'shell') {
          this.explode(hp, p.from);
          this.removeAt(i);
          continue;
        }
        ctx.combat.applyHit(p.from, ah.actor, {
          damage: p.damage,
          stun: p.stun,
          knockback: p.kind === 'stone' ? 1.0 : 1.4,
          kind: p.kind === 'stone' ? 'stone' : 'arrow',
          lethal: p.weapon?.lethal ?? false,
          dir: new THREE.Vector3(p.vel.x, 0, p.vel.z).normalize(),
          melee: false,
          pierceArmor: p.weapon?.ranged?.pierceArmor,
          weapon: p.weapon,
          point: hp,
        });
        if (p.kind === 'stone') ctx.audio.stoneImpact(hp);
        else ctx.audio.arrowImpact(hp);
        this.removeAt(i);
        continue;
      }
      if (wh) {
        const hp = wh.point;
        if (p.kind === 'shell') {
          this.explode(hp, p.from);
          this.removeAt(i);
          continue;
        }
        const o = ctx.physics.ownerOf(wh.collider);
        if (o?.kind === 'prop') ctx.combat.damageProp(o.id, p.damage * 0.6, p.from);
        if (p.kind === 'arrow') {
          ctx.audio.arrowImpact(hp);
          ctx.fx.hit(hp, 'arrow', wh.normal);
          p.mesh.position.copy(hp).addScaledVector(_d, 0.15);
          p.stuck = 9;
        } else {
          ctx.audio.stoneImpact(hp);
          ctx.fx.dust(hp, 4, 0x9a8a70, 0.3);
          this.removeAt(i);
        }
        continue;
      }
      if (water !== null && _b.y < water) {
        ctx.fx.splash(_b);
        ctx.audio.splash(_b);
        if (p.kind === 'shell') this.explode(_b, p.from, 3, 40);
        this.removeAt(i);
        continue;
      }
      if (p.life <= 0 || p.traveled > p.maxRange || _b.y < -20) {
        this.removeAt(i);
        continue;
      }
      p.pos.copy(_b);
      p.mesh.position.copy(_b);
      if (p.kind !== 'stone') {
        _q.setFromUnitVectors(_up, _d);
        p.mesh.quaternion.copy(_q);
      } else p.mesh.rotation.x += dt * 12;
    }
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      (t.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, t.life / 0.09);
      if (t.life <= 0) {
        ctx.scene.remove(t.line);
        t.line.geometry.dispose();
        (t.line.material as THREE.Material).dispose();
        this.tracers.splice(i, 1);
      }
    }
  }

  private removeAt(i: number): void {
    this.ctx.scene.remove(this.list[i].mesh);
    this.list.splice(i, 1);
  }

  get count(): number {
    return this.list.length;
  }
}
