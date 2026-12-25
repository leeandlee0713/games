import * as THREE from 'three';
import { clamp } from '../engine/math.js';

const S = 128;

/**
 * 그림 조각을 128x128 여러 겹에 차곡차곡 담는다. 사람도 집도 이 한 벌만 쓰므로 그리기가 가볍다.
 * 조각은 { layer, x, y, w, h } 로 자리를 기억하고, 쉐이더가 그 안에서만 되풀이해 읽는다.
 */
export class Kit {
  constructor() {
    this.data = [];
    this.free = { '128x64': [], '64x64': [], '32x32': [] };
    this.map = {};
    this.uniform = { value: null };
  }

  take(w, h) {
    const k = `${w}x${h}`;
    if (k === '128x128') {
      this.data.push(new Uint8ClampedArray(S * S * 4));
      return [this.data.length - 1, 0, 0];
    }
    const f = this.free[k];
    if (!f.length) {
      if (k === '128x64') {
        const [l] = this.take(128, 128);
        f.push([l, 0, 64], [l, 0, 0]);
      } else if (k === '64x64') {
        const [l, x, y] = this.take(128, 64);
        f.push([l, x + 64, y], [l, x, y]);
      } else {
        const [l, x, y] = this.take(64, 64);
        f.push([l, x + 32, y + 32], [l, x, y + 32], [l, x + 32, y], [l, x, y]);
      }
    }
    return f.pop();
  }

  /** o.cut 톱니진 가장자리, o.glow 스스로 빛나는 정도 */
  add(name, paint, o = {}) {
    const { w, h } = paint;
    const [layer, x, y] = this.take(w, h);
    const px = paint.x.getImageData(0, 0, w, h).data;
    const out = this.data[layer];
    // 그림은 위에서 아래로, 무늬 좌표는 아래에서 위로 센다
    for (let j = 0; j < h; j++) out.set(px.subarray(j * w * 4, (j + 1) * w * 4), ((y + h - 1 - j) * S + x) * 4);
    const r = { isMaterial: true, name, layer, x, y, w, h, glow: o.glow ?? 0 };
    this.map[name] = r;
    return r;
  }

  finish() {
    const all = new Uint8Array(this.data.length * S * S * 4);
    this.data.forEach((d, i) => all.set(d, i * S * S * 4));
    const t = new THREE.DataArrayTexture(all, S, S, this.data.length);
    t.format = THREE.RGBAFormat;
    t.type = THREE.UnsignedByteType;
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 1;
    t.needsUpdate = true;
    this.uniform.value = t;
    this.data = [];
    return t;
  }
}

/** 모아 둔 면들을 하나의 도형으로 굳힌다 */
export class Mold {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.reg = [];
    this.ext = [];
    this.idx = [];
  }

  /** o.bone 뼈 번호, o.snow 눈이 쌓이는 정도(0..1), o.sway 바람에 흔들리는 정도(0..1). 눈과 흔들림은 자리마다 달리하는 식이어도 된다 */
  pour(b, o = {}) {
    const m = o.matrix ?? null;
    const n3 = m ? new THREE.Matrix3().getNormalMatrix(m) : null;
    const p = new THREE.Vector3();
    for (const [mat, k] of b.buckets) {
      const base = this.pos.length / 3;
      const n = k.pos.length / 3;
      for (let i = 0; i < n; i++) {
        p.set(k.pos[i * 3], k.pos[i * 3 + 1], k.pos[i * 3 + 2]);
        if (m) p.applyMatrix4(m);
        this.pos.push(p.x, p.y, p.z);
        p.set(k.nor[i * 3], k.nor[i * 3 + 1], k.nor[i * 3 + 2]);
        if (m) p.applyMatrix3(n3).normalize();
        this.nor.push(Math.round(p.x * 127), Math.round(p.y * 127), Math.round(p.z * 127), Math.round((mat.glow ?? 0) * 100));
        this.uv.push(k.uv[i * 2], k.uv[i * 2 + 1]);
        this.reg.push(mat.x / 2, mat.y / 2, mat.w / 2, mat.h / 2);
        const at = (v) => (typeof v === 'function' ? v(this.pos[this.pos.length - 3], this.pos[this.pos.length - 2], this.pos[this.pos.length - 1]) : (v ?? 0));
        const sway = at(o.sway);
        this.ext.push(mat.layer, o.bone ?? Math.round(clamp(at(o.snow)) * 255), Math.min(255, Math.round(k.col[i * 3] * 128)), Math.round(Math.min(1, sway) * 255));
      }
      for (const i of k.idx) this.idx.push(base + i);
    }
    return this;
  }

  get tris() {
    return this.idx.length / 3;
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aNor', new THREE.BufferAttribute(new Int8Array(this.nor), 4, true));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aReg', new THREE.BufferAttribute(new Uint8Array(this.reg), 4, false));
    g.setAttribute('aExt', new THREE.BufferAttribute(new Uint8Array(this.ext), 4, false));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}
