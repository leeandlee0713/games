import * as THREE from 'three';
import type { GameContext } from '../core/GameContext';
import type { Actor } from '../gameplay/Actor';
import { angleDiff, yawTo } from '../core/MathUtil';

const _eye = new THREE.Vector3();
const _tgt = new THREE.Vector3();

/** 시야 거리 배율 — 밤·안개·비·웅크리기·초롱 */
export function sightRange(ctx: GameContext, observer: Actor, target: Actor | null): number {
  const base = observer.def?.sight ?? 30;
  let m = 1;
  const night = ctx.time.night01;
  if (night > 0.3) {
    const lit = observer.def?.lantern ? 0.78 : 0.5;
    m *= 1 - (1 - lit) * Math.min(1, (night - 0.3) / 0.5);
  }
  m *= 1 - ctx.time.fog01 * 0.45;
  m *= 1 - ctx.time.rain01 * 0.15;
  m *= ctx.seasons.sightMul;
  if (target?.crouching) m *= 0.62;
  return base * m;
}

/** observer 가 target 을 볼 수 있는가 (거리·시야각·가림) */
export function canSee(ctx: GameContext, observer: Actor, target: Actor, alertBonus = 1): boolean {
  if (target.hidden || target.dead || observer.dead) return false;
  if (observer.isDowned(ctx.now)) return false;
  const dx = target.pos.x - observer.pos.x;
  const dz = target.pos.z - observer.pos.z;
  const d = Math.hypot(dx, dz);
  const range = sightRange(ctx, observer, target) * alertBonus;
  if (d > range) return false;
  if (d > 2.5) {
    const fov = alertBonus > 1 ? 160 : 125;
    const ang = Math.abs(angleDiff(yawTo(observer.pos.x, observer.pos.z, target.pos.x, target.pos.z), observer.yaw));
    if (ang > ((fov / 2) * Math.PI) / 180) return false;
  }
  _eye.set(observer.pos.x, observer.pos.y + observer.height * 0.92, observer.pos.z);
  _tgt.set(target.pos.x, target.pos.y + (target.crouching ? 0.8 : target.height * 0.8), target.pos.z);
  return ctx.physics.lineOfSight(_eye, _tgt);
}

/** observer 가 지점 p 를 볼 수 있는가 (범죄 목격) */
export function canSeePoint(ctx: GameContext, observer: Actor, p: THREE.Vector3, range: number, nearRange: number): boolean {
  if (observer.dead || observer.isDowned(ctx.now)) return false;
  const d = Math.hypot(p.x - observer.pos.x, p.z - observer.pos.z);
  if (d <= nearRange) return true;
  const r = Math.min(range, sightRange(ctx, observer, null) * 1.25);
  if (d > r) return false;
  const ang = Math.abs(angleDiff(yawTo(observer.pos.x, observer.pos.z, p.x, p.z), observer.yaw));
  if (ang > (75 * Math.PI) / 180) return false;
  _eye.set(observer.pos.x, observer.pos.y + observer.height * 0.92, observer.pos.z);
  _tgt.set(p.x, p.y + 1.0, p.z);
  return ctx.physics.lineOfSight(_eye, _tgt);
}
