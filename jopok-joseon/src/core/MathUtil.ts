export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const invLerp = (a: number, b: number, v: number): number => clamp((v - a) / (b - a), 0, 1);
export const smoothstep = (a: number, b: number, v: number): number => {
  const t = invLerp(a, b, v);
  return t * t * (3 - 2 * t);
};
/** 프레임 독립 지수 감쇠 보간 */
export const damp = (a: number, b: number, k: number, dt: number): number => lerp(a, b, 1 - Math.exp(-k * dt));
export const wrapAngle = (a: number): number => {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
};
export const angleDiff = (from: number, to: number): number => wrapAngle(to - from);
export const dampAngle = (a: number, b: number, k: number, dt: number): number => a + angleDiff(a, b) * (1 - Math.exp(-k * dt));
/** 로컬 +Z 를 바라보는 기준의 yaw — yawTo(dx, dz) 또는 yawTo(ax, az, bx, bz) (a → b) */
export function yawTo(ax: number, az: number, bx?: number, bz?: number): number {
  if (bx === undefined || bz === undefined) return Math.atan2(ax, az);
  return Math.atan2(bx - ax, bz - az);
}
export const distXZ = (ax: number, az: number, bx: number, bz: number): number => Math.hypot(ax - bx, az - bz);
export const dist2XZ = (ax: number, az: number, bx: number, bz: number): number => (ax - bx) ** 2 + (az - bz) ** 2;

export function pointInRect(x: number, z: number, r: readonly [number, number, number, number], margin = 0): boolean {
  return x >= r[0] - margin && x <= r[2] + margin && z >= r[1] - margin && z <= r[3] + margin;
}

export function rectsOverlap(a: readonly number[], b: readonly number[], margin = 0): boolean {
  return a[0] < b[2] + margin && a[2] > b[0] - margin && a[1] < b[3] + margin && a[3] > b[1] - margin;
}

/** 점과 선분 사이 거리(XZ) 및 선분상의 t */
export function pointSegDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): { d: number; t: number } {
  const vx = bx - ax, vz = bz - az;
  const len2 = vx * vx + vz * vz;
  let t = len2 > 0 ? ((px - ax) * vx + (pz - az) * vz) / len2 : 0;
  t = clamp(t, 0, 1);
  const cx = ax + vx * t, cz = az + vz * t;
  return { d: Math.hypot(px - cx, pz - cz), t };
}

/** 회전된 직사각형(중심 cx,cz, 반폭 hw,hd, 회전 rot) 안에 점이 있는지 */
export function pointInOBB(px: number, pz: number, cx: number, cz: number, hw: number, hd: number, rot: number, margin = 0): boolean {
  const dx = px - cx, dz = pz - cz;
  const c = Math.cos(rot), s = Math.sin(rot);
  // 월드 → 로컬 (rotY 역변환)
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  return Math.abs(lx) <= hw + margin && Math.abs(lz) <= hd + margin;
}

/** 로컬(lx,lz) → 월드 (rotY 회전 후 평행이동) */
export function localToWorld(lx: number, lz: number, cx: number, cz: number, rot: number): [number, number] {
  const c = Math.cos(rot), s = Math.sin(rot);
  return [cx + lx * c + lz * s, cz - lx * s + lz * c];
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function formatMoney(pun: number): string {
  const p = Math.max(0, Math.floor(pun));
  const nyang = Math.floor(p / 100);
  const jeon = Math.floor((p % 100) / 10);
  const pp = p % 10;
  const parts: string[] = [];
  if (nyang) parts.push(`${nyang}냥`);
  if (jeon) parts.push(`${jeon}전`);
  if (pp || parts.length === 0) parts.push(`${pp}푼`);
  return parts.join(' ');
}
