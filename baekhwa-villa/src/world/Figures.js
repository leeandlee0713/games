import * as THREE from 'three';
import { GeoBuilder } from './Builder.js';
import { ps1 } from '../engine/PS1Material.js';

/**
 * 상자를 깎아 만든 저폴리곤 인물들. 정면은 +z.
 * 움직임은 초당 12번만 갱신해 옛날 콘솔처럼 뚝뚝 끊긴다.
 */
const STEP = 12;

export class Figures {
  constructor(scene, T) {
    this.scene = scene;
    this.T = T;
    this.all = [];
    const m = (map, o = {}) => ps1({ map, affine: 0.1, ...o });
    this.m = {
      robe: m(T.robe), robeDirty: m(T.robeDirty), clothFace: m(T.clothFace), hood: m(T.clothHood), skin: m(T.skin), skinPale: m(T.skinPale),
      hairBlack: m(T.hairBlack), hairGray: m(T.hairGray), vest: m(T.vestBeige), pants: m(T.pantsGray), courier: m(T.courier), padding: m(T.padding),
      police: m(T.police), cardigan: m(T.cardigan), shoeW: m(T.rubberShoe), shoeB: m(T.shoeBlack), box: m(T.boxCard), cap: ps1({ color: [0.1, 0.12, 0.16] }),
      capRed: ps1({ color: [0.36, 0.14, 0.06] }), shirt: ps1({ color: [0.66, 0.64, 0.56] }), uniform: m(T.uniform), thing: m(T.faceThing),
      faceOwner: m(T.faceOwner), faceOwnerCold: m(T.faceOwnerCold), faceYun: m(T.faceYun), faceOh: m(T.faceOh), faceCourier: m(T.faceCourier),
      facePolice: m(T.facePolice), faceHan: m(T.faceHan),
    };
    this.shadowMat = ps1({ map: T.shadow, dither: 0.95, affine: 0 });
  }

  make(kind) {
    const f = new Figure(kind, this);
    this.scene.add(f.group);
    this.all.push(f);
    f.hide();
    return f;
  }

  update(dt, time) {
    for (const f of this.all) if (f.group.visible) f.update(dt, time);
  }

  hideAll() {
    for (const f of this.all) f.hide();
  }
}

class Figure {
  constructor(kind, lib) {
    this.kind = kind;
    this.lib = lib;
    this.group = new THREE.Group();
    this.body = new THREE.Group();
    this.group.add(this.body);
    this.head = new THREE.Group();
    this.body.add(this.head);
    this.limbs = {};
    this.speed = 0;
    this.phase = Math.random() * 6;
    this.anim = 'idle';
    this.headYaw = 0;
    this.headPitch = 0;
    this.headRoll = 0;
    this.lookTarget = null;
    this.bob = 1;
    this.path = null;
    this.onArrive = null;
    this[`build_${kind}`]();
    const s = new GeoBuilder();
    s.quad(lib.shadowMat, [-0.42, 0.012, 0.36], [0.42, 0.012, 0.36], [0.42, 0.012, -0.36], [-0.42, 0.012, -0.36], { nu: 1, nv: 1 });
    s.build(this.group);
  }

  part(fn, parent = this.body, pivot = [0, 0, 0]) {
    const g = new THREE.Group();
    g.position.set(...pivot);
    const b = new GeoBuilder(0.5);
    fn(b);
    b.build(g);
    parent.add(g);
    return g;
  }

  headBox(face, hair, y, o = {}) {
    const { w = 0.2, h = 0.26, d = 0.21, side = hair, top = hair, back = hair } = o;
    this.head.position.set(0, y, o.z ?? 0.01);
    const g = this.part((b) => {
      b.taper({ front: face, side, top, back, bottom: this.lib.m.skin }, 0, 0, h, 0, [w * 0.84, d * 0.9], [w, d]);
      if (o.extra) o.extra(b, w, h, d);
    }, this.head);
    return g;
  }

  arms(mat, hand, y, o = {}) {
    const { x = 0.235, len = 0.5, top = 0.105, bot = 0.09, hx = 0.07, wide = 0 } = o;
    for (const s of [-1, 1]) {
      this.limbs[s < 0 ? 'armL' : 'armR'] = this.part((b) => {
        b.taper(mat, 0, -len, 0.03, 0, [bot + wide, bot + wide * 1.3], [top, top + 0.02]);
        b.taper(hand, 0, -len - 0.1, -len, 0, [hx * 0.8, hx], [hx, hx]);
      }, this.body, [s * x, y, 0]);
    }
  }

  legs(mat, shoe, o = {}) {
    const { hip = 0.84, w = 0.13 } = o;
    for (const s of [-1, 1]) {
      this.limbs[s < 0 ? 'legL' : 'legR'] = this.part((b) => {
        b.taper(mat, 0, -hip + 0.07, 0, 0, [w * 0.85, w * 0.95], [w * 1.15, w * 1.3]);
        b.taper(shoe, 0, -hip, -hip + 0.08, 0.04, [0.095, 0.25], [0.085, 0.17]);
      }, this.body, [s * 0.095, hip, 0]);
    }
  }

  build_cult() {
    const m = this.lib.m;
    this.part((b) => {
      b.taper(m.robe, 0, 0.03, 0.98, 0, [0.6, 0.48], [0.36, 0.25]);
      b.taper(m.robe, 0, 0.98, 1.42, 0, [0.36, 0.25], [0.45, 0.23]);
      b.taper(m.robe, 0, 1.42, 1.5, 0, [0.45, 0.23], [0.16, 0.14]);
      for (const x of [-0.1, 0.1]) b.taper(m.shoeW, x, 0, 0.07, 0.2, [0.09, 0.2], [0.07, 0.14]);
    });
    this.arms(m.robe, m.skinPale, 1.38, { len: 0.52, wide: 0.07 });
    this.headBox(m.clothFace, m.hood, 1.48, {
      w: 0.21, h: 0.27, d: 0.22, back: m.hood,
      extra: (b) => {
        // 얼굴을 덮은 천은 가슴께까지 내려온다
        b.quad(m.hood, [-0.1, -0.16, 0.13], [0.1, -0.16, 0.13], [0.092, 0.02, 0.108], [-0.092, 0.02, 0.108], { uv: [0, 0, 0.6, 0.5] });
        b.taper(m.hood, 0, -0.12, 0.06, -0.03, [0.3, 0.2], [0.21, 0.2]);
      },
    });
    this.glide = true;
  }

  build_owner() {
    const m = this.lib.m;
    this.legs(m.pants, m.shoeW, { hip: 0.76 });
    this.part((b) => {
      b.taper(m.pants, 0, 0.72, 0.9, 0, [0.31, 0.21], [0.33, 0.22]);
      b.taper(m.vest, 0, 0.86, 1.3, 0.02, [0.35, 0.24], [0.41, 0.23], { oz: 0.03 });
      b.taper(m.shirt, 0, 1.3, 1.37, 0.05, [0.41, 0.22], [0.14, 0.13]);
    });
    this.arms(m.shirt, m.skin, 1.27, { x: 0.225, len: 0.46 });
    this.faces = { warm: m.faceOwner, cold: m.faceOwnerCold };
    this.faceMesh = this.headBox(m.faceOwner, m.hairGray, 1.35, { z: 0.07, side: m.skin, h: 0.25 });
    this.part((b) => b.taper(m.hairGray, 0, 0.12, 0.262, -0.02, [0.215, 0.2], [0.2, 0.19]), this.head);
    this.stoop = 0.09;
  }

  setFace(key) {
    if (!this.faces || !this.faces[key]) return;
    this.faceMesh.traverse((o) => {
      if (o.isMesh && Object.values(this.faces).includes(o.material)) o.material = this.faces[key];
    });
  }

  build_yun() {
    const m = this.lib.m;
    this.legs(m.pants, m.shoeB, { hip: 0.78, w: 0.11 });
    this.part((b) => {
      b.taper(m.pants, 0, 0.74, 0.92, 0, [0.29, 0.19], [0.27, 0.18]);
      b.taper(m.cardigan, 0, 0.8, 1.28, 0, [0.34, 0.22], [0.36, 0.19]);
      b.taper(m.cardigan, 0, 1.28, 1.35, 0, [0.36, 0.19], [0.12, 0.12]);
    });
    this.arms(m.cardigan, m.skin, 1.25, { x: 0.2, len: 0.45, top: 0.09, bot: 0.08, hx: 0.055 });
    this.headBox(m.faceYun, m.hairBlack, 1.34, {
      w: 0.185, h: 0.245, d: 0.2,
      extra: (b) => {
        b.taper(m.hairBlack, 0, -0.2, 0.25, -0.05, [0.22, 0.1], [0.205, 0.14]);
        b.taper(m.hairBlack, -0.1, -0.16, 0.2, 0.02, [0.03, 0.1], [0.03, 0.16]);
        b.taper(m.hairBlack, 0.1, -0.16, 0.2, 0.02, [0.03, 0.1], [0.03, 0.16]);
      },
    });
  }

  build_oh() {
    const m = this.lib.m;
    this.legs(m.pants, m.shoeB);
    this.part((b) => {
      b.taper(m.padding, 0, 0.76, 1.38, 0, [0.42, 0.3], [0.48, 0.28]);
      b.taper(m.padding, 0, 1.38, 1.48, 0, [0.46, 0.26], [0.2, 0.18]);
    });
    this.arms(m.padding, m.skin, 1.36, { x: 0.28, len: 0.5, top: 0.14, bot: 0.12 });
    this.headBox(m.faceOh, m.hairBlack, 1.46);
  }

  build_courier() {
    const m = this.lib.m;
    this.legs(m.pants, m.shoeB);
    this.part((b) => {
      b.taper(m.courier, 0, 0.8, 1.38, 0, [0.38, 0.24], [0.45, 0.24]);
      b.taper(m.courier, 0, 1.38, 1.46, 0, [0.45, 0.24], [0.16, 0.14]);
    });
    const parcel = this.part((b) => b.box({ front: m.box, side: m.box }, 0, 1.02, 0.31, 0.38, 0.26, 0.28));
    this.arms(m.shirt, m.skin, 1.34, { len: 0.4 });
    // 상자를 안고 있을 때와 내려놓은 뒤
    this.carry = (on) => {
      parcel.visible = on;
      this.fixedArms = on;
      this.limbs.armL.rotation.x = this.limbs.armR.rotation.x = on ? -0.85 : 0;
    };
    this.carry(true);
    this.headBox(m.faceCourier, m.hairBlack, 1.45, {
      extra: (b) => {
        b.taper(m.capRed, 0, 0.19, 0.29, 0, [0.22, 0.23], [0.19, 0.19]);
        b.box(m.capRed, 0, 0.2, 0.15, 0.17, 0.015, 0.1);
      },
    });
  }

  build_police() {
    const m = this.lib.m;
    // 점퍼는 경찰인데, 밑단 아래로 흰 옷자락과 고무신이 보인다
    this.part((b) => {
      b.taper(m.robe, 0, 0.08, 0.86, 0, [0.5, 0.4], [0.36, 0.25]);
      for (const x of [-0.11, 0.11]) b.taper(m.shoeW, x, 0, 0.09, 0.15, [0.1, 0.28], [0.08, 0.2]);
      b.taper(m.police, 0, 0.8, 1.38, 0, [0.42, 0.28], [0.47, 0.25]);
      b.taper(m.police, 0, 1.38, 1.46, 0, [0.47, 0.25], [0.17, 0.15]);
    });
    this.arms(m.police, m.skinPale, 1.34, { x: 0.25 });
    this.headBox(m.facePolice, m.hairBlack, 1.45, {
      extra: (b) => {
        b.taper(m.cap, 0, 0.2, 0.31, 0, [0.21, 0.22], [0.27, 0.27]);
        b.box(m.cap, 0, 0.205, 0.14, 0.18, 0.015, 0.09);
        b.box(m.vest, 0, 0.255, 0.135, 0.05, 0.05, 0.01);
      },
    });
    this.glide = true;
  }

  build_han() {
    const m = this.lib.m;
    this.legs(m.pants, m.shoeW);
    this.part((b) => {
      b.taper(m.uniform, 0, 0.78, 1.36, 0, [0.35, 0.22], [0.42, 0.22]);
      b.taper(m.uniform, 0, 1.36, 1.44, 0, [0.42, 0.22], [0.14, 0.13]);
    });
    this.arms(m.uniform, m.skinPale, 1.32);
    this.headBox(m.faceHan, m.hairBlack, 1.43);
  }

  build_thing() {
    const m = this.lib.m;
    this.part((b) => {
      b.taper(m.robeDirty, 0, 0.0, 1.1, 0, [0.7, 0.56], [0.36, 0.24]);
      b.taper(m.robeDirty, 0, 1.1, 1.62, 0, [0.36, 0.24], [0.5, 0.22], { oz: 0.05 });
      b.taper(m.robeDirty, 0, 1.62, 1.68, 0.05, [0.5, 0.22], [0.12, 0.12]);
      b.taper(m.skinPale, 0, 1.66, 1.92, 0.05, [0.09, 0.09], [0.075, 0.08], { oz: 0.08 });
    });
    this.arms(m.robeDirty, m.skinPale, 1.58, { x: 0.26, len: 0.72, wide: 0.04, hx: 0.1 });
    this.headBox(m.thing, m.skinPale, 1.88, { w: 0.23, h: 0.36, d: 0.23, z: 0.13, top: m.skinPale, back: m.skinPale });
    this.headRoll = 0.22;
    this.glide = true;
  }

  // ───────── 동작 ─────────

  show(x, y, z, yaw = 0) {
    this.group.visible = true;
    this.group.position.set(x, y, z);
    this.group.rotation.set(0, yaw, 0);
    this.speed = 0;
    this.path = null;
    this.onArrive = null;
    this.lookTarget = null;
    this.headYaw = this.headPitch = 0;
    this.body.position.set(0, 0, 0);
    this.body.rotation.set(0, 0, 0);
    this.anim = 'idle';
    return this;
  }

  hide() {
    this.group.visible = false;
    this.path = null;
    this.onArrive = null;
    return this;
  }

  get visible() {
    return this.group.visible;
  }

  get pos() {
    return this.group.position;
  }

  faceTo(x, z) {
    this.group.rotation.y = Math.atan2(x - this.pos.x, z - this.pos.z);
    return this;
  }

  /** 점들을 차례로 지나간다. 각 점은 [x,y,z] */
  walk(points, speed, done) {
    this.path = points.map((p) => new THREE.Vector3(...p));
    this.speed = speed;
    this.onArrive = done ?? null;
    return this;
  }

  update(dt, time) {
    if (this.path?.length) {
      const t = this.path[0];
      const p = this.pos;
      const dx = t.x - p.x;
      const dy = t.y - p.y;
      const dz = t.z - p.z;
      const d = Math.hypot(dx, dy, dz);
      const s = this.speed * dt;
      if (d <= s) {
        p.copy(t);
        this.path.shift();
        if (!this.path.length) {
          this.speed = 0;
          const cb = this.onArrive;
          this.onArrive = null;
          cb?.();
        }
      } else {
        p.x += (dx / d) * s;
        p.y += (dy / d) * s;
        p.z += (dz / d) * s;
        const want = Math.atan2(dx, dz);
        let da = want - this.group.rotation.y;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        this.group.rotation.y += da * Math.min(1, dt * 8);
      }
    }
    const v = this.speed;
    this.phase += dt * v * 3.6;
    const q = Math.floor(time * STEP) / STEP;
    const w = Math.floor(this.phase * 2.2) / 2.2;
    const amp = Math.min(0.62, v * 0.28);
    if (v > 0.05) {
      const s = Math.sin(w * 1.6);
      if (this.limbs.legL) {
        this.limbs.legL.rotation.x = s * amp;
        this.limbs.legR.rotation.x = -s * amp;
      }
      if (this.limbs.armL && !this.fixedArms) {
        this.limbs.armL.rotation.x = -s * amp * 0.8;
        this.limbs.armR.rotation.x = s * amp * 0.8;
      }
      this.body.position.y = Math.abs(s) * 0.035 * this.bob;
      this.body.rotation.z = s * 0.035;
    } else {
      for (const k of ['legL', 'legR']) if (this.limbs[k]) this.limbs[k].rotation.x = 0;
      if (this.limbs.armL && !this.fixedArms && !this.reach) {
        this.limbs.armL.rotation.x = Math.sin(q * 1.1) * 0.02;
        this.limbs.armR.rotation.x = Math.sin(q * 1.1 + 1) * 0.02;
      }
      this.body.position.y = 0;
      this.body.rotation.z = Math.sin(q * 0.8 + this.phase) * 0.012;
    }
    if (this.reach) {
      this.limbs.armL.rotation.x = -1.35 + Math.sin(q * 9) * 0.06;
      this.limbs.armR.rotation.x = -1.35 + Math.cos(q * 8) * 0.06;
    }
    if (this.limbs.armL) {
      this.limbs.armL.rotation.z = -0.06;
      this.limbs.armR.rotation.z = 0.06;
    }
    this.body.rotation.x = this.stoop ?? 0;
    let hy = this.headYaw;
    let hp = this.headPitch;
    if (this.lookTarget) {
      const lt = this.lookTarget;
      const rel = Math.atan2(lt.x - this.pos.x, lt.z - this.pos.z) - this.group.rotation.y;
      hy = Math.max(-1.5, Math.min(1.5, Math.atan2(Math.sin(rel), Math.cos(rel))));
      const dist = Math.hypot(lt.x - this.pos.x, lt.z - this.pos.z);
      hp = -Math.atan2(lt.y - (this.pos.y + 1.6), dist) * 0.9;
    }
    const k = Math.min(1, dt * (this.headSpeed ?? 5));
    this._hy = (this._hy ?? 0) + (hy - (this._hy ?? 0)) * k;
    this._hp = (this._hp ?? 0) + (hp - (this._hp ?? 0)) * k;
    const qz = (n) => Math.round(n * 26) / 26;
    this.head.rotation.set(qz(this._hp) - (this.stoop ?? 0) * 0.8, qz(this._hy), this.headRoll);
  }
}
