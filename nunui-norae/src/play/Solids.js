import { clamp } from '../engine/math.js';

const S = 16;
const key = (x, z) => Math.floor(x / S) * 8192 + Math.floor(z / S);

/** 딛고 부딪히는 것들. 바위는 타고 넘고, 나무는 비켜 가고, 집은 벽이 막고 지붕은 딛는다 */
export class Solids {
  constructor(scatter) {
    this.scatter = scatter;
    this.trunks = new Map();
    this.boxes = new Map();
    this.hits = [];
    for (const t of scatter.solid) this.trunk(...t);
  }

  trunk(x, z, r, top) {
    const k = key(x, z);
    if (!this.trunks.has(k)) this.trunks.set(k, []);
    this.trunks.get(k).push([x, z, r, top]);
  }

  /**
   * 돌려 놓은 상자. eave 처마 높이, ridge 용마루 높이(없으면 평평하다), base 바닥
   * walk 가 false 면 위로 올라설 수 없다
   */
  box(x, z, hw, hd, yaw, base, eave, ridge = eave, o = {}) {
    const b = { x, z, hw, hd, c: Math.cos(yaw), s: Math.sin(yaw), base, eave, ridge, walk: o.walk ?? true, over: o.over ?? 0, thin: o.thin ?? false };
    const R = Math.hypot(hw, hd) + 2;
    for (let j = Math.floor((z - R) / S); j <= Math.floor((z + R) / S); j++) for (let i = Math.floor((x - R) / S); i <= Math.floor((x + R) / S); i++) {
      const k = i * 8192 + j;
      if (!this.boxes.has(k)) this.boxes.set(k, []);
      this.boxes.get(k).push(b);
    }
  }

  top(x, z, y, h) {
    let t = this.scatter.top(x, z, y, h);
    const l = this.boxes.get(key(x, z));
    if (l) for (const b of l) {
      if (!b.walk) continue;
      const dx = x - b.x;
      const dz = z - b.z;
      const u = dx * b.c - dz * b.s;
      const v = dx * b.s + dz * b.c;
      if (Math.abs(u) > b.hw + b.over || Math.abs(v) > b.hd + b.over) continue;
      const q = b.eave + (b.ridge - b.eave) * (1 - Math.min(1, Math.abs(v) / b.hd));
      if (y > q - 0.75 && q > t) t = q;
    }
    return t;
  }

  /** 집채나 바위 속에 파묻히는 자리인가. 뒤따르는 카메라가 벽을 뚫고 들어가지 않게 한다 */
  buried(x, y, z, h, pad = 0.25) {
    if (y < this.scatter.top(x, z, 1e9, h) + pad) return true;
    const l = this.boxes.get(key(x, z));
    if (l) for (const b of l) {
      if (y < b.base - 0.4 || b.eave - b.base < 0.9) continue;
      const dx = x - b.x;
      const dz = z - b.z;
      const w = Math.abs(dx * b.s + dz * b.c);
      const u = Math.abs(dx * b.c - dz * b.s);
      if (u > b.hw + pad + b.over || w > b.hd + pad + b.over || y > b.eave + (b.ridge - b.eave) * (1 - Math.min(1, w / b.hd)) + pad) continue;
      // 벽 바깥이라도 처마 밑에는 지붕을 누르는 돌과 고드름이 매달려 있다
      if ((u < b.hw + pad && w < b.hd + pad) || y > b.eave - 1.5) return true;
    }
    return false;
  }

  /** 몸 옆으로 gap 안쪽을 스친 바위나 나무 하나 */
  graze(p, gap) {
    const cx = Math.floor(p.x / S);
    const cz = Math.floor(p.z / S);
    for (let j = cz - 1; j <= cz + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) for (const t of this.trunks.get(i * 8192 + j) ?? []) {
      const d = Math.hypot(p.x - t[0], p.z - t[1]) - t[2] - 0.3;
      if (d > 0.02 && d < gap && p.y < t[3] - 0.6) return { id: `${t[0]},${t[1]}`, x: t[0], y: p.y, z: t[1] };
    }
    return this.scatter.graze(p, gap);
  }

  push(p, v) {
    const cx = Math.floor(p.x / S);
    const cz = Math.floor(p.z / S);
    for (let j = cz - 1; j <= cz + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
      const l = this.trunks.get(i * 8192 + j);
      if (l) for (const t of l) {
        const dx = p.x - t[0];
        const dz = p.z - t[1];
        const R = t[2] + 0.32;
        const d2 = dx * dx + dz * dz;
        if (d2 > R * R || p.y > t[3]) continue;
        // 멈춰 세우지 않고 옆으로 흘려보낸다
        const d = Math.sqrt(d2) || 1e-3;
        const nx = dx / d;
        const nz = dz / d;
        p.x = t[0] + nx * R;
        p.z = t[1] + nz * R;
        const vn = v.x * nx + v.z * nz;
        if (vn < 0) {
          v.x -= nx * vn * 1.08;
          v.z -= nz * vn * 1.08;
          if (vn < -4) this.hits.push({ type: 'tree', power: clamp(-vn / 30), x: t[0], y: p.y, z: t[1], top: t[3] });
        }
      }
    }
    const l = this.boxes.get(cx * 8192 + cz);
    if (l) for (const b of l) {
      const dx = p.x - b.x;
      const dz = p.z - b.z;
      const u = dx * b.c - dz * b.s;
      const w = dx * b.s + dz * b.c;
      const mu = b.hw + 0.3 - Math.abs(u);
      const mw = b.hd + 0.3 - Math.abs(w);
      if (mu <= 0 || mw <= 0) continue;
      const roof = b.eave + (b.ridge - b.eave) * (1 - Math.min(1, Math.abs(w) / b.hd));
      if (p.y > (b.walk ? roof - 0.75 : b.eave) || p.y + 1.5 < b.base) continue;
      let nx;
      let nz;
      let m;
      if (mu < mw) {
        const s = Math.sign(u) || 1;
        nx = b.c * s;
        nz = -b.s * s;
        m = mu;
      } else {
        const s = Math.sign(w) || 1;
        nx = b.s * s;
        nz = b.c * s;
        m = mw;
      }
      p.x += nx * m;
      p.z += nz * m;
      const vn = v.x * nx + v.z * nz;
      if (vn < 0) {
        v.x -= nx * vn;
        v.z -= nz * vn;
      }
    }
  }
}
