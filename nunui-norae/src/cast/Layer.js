import * as THREE from 'three';
import { target } from '../engine/Gfx.js';
import { clamp, lerp, smooth } from '../engine/math.js';
import { env } from '../world/Env.js';
import { Probe, ROWS } from './Probe.js';
import { light, stage } from './Toon.js';

/** 인물과 동물만 또렷하게 그리는 층. 밑그림을 먼저 그려 가장자리 빛과 머리 그늘에 쓴다 */
export class Layer {
  constructor(gl, samples = 4) {
    this.gl = gl;
    this.pre = target(4, 4, { filter: THREE.NearestFilter, depth: true, format: THREE.RGFormat });
    this.out = new THREE.WebGLRenderTarget(4, 4, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true, resolveDepthBuffer: false, resolveStencilBuffer: false, samples, generateMipmaps: false });
    this.under = new THREE.Scene();
    this.scene = new THREE.Scene();
    this.under.matrixWorldAutoUpdate = this.scene.matrixWorldAutoUpdate = false;
  }

  resize(w, h) {
    if (this.w === w && this.h === h) return;
    this.w = w;
    this.h = h;
    this.pre.setSize(w, h);
    this.out.setSize(w, h);
  }

  add(m) {
    this.under.add(m.under);
    this.scene.add(m.line, m.body);
  }
}

const tone = (c) => {
  c = Math.max(c, 0);
  const a = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14));
  const b = (c * (1 + c / 12)) / (1 + c);
  return (a + b) / 2;
};
/** 흰 천이 그 빛을 받으면 화면에서 띠는 빛깔 */
const shown = (r, g, b, k) => {
  const c = [r, g, b].map((x) => tone(x * k));
  const l = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
  const t = smooth(0.04, 0.72, l);
  return [0, 1, 2].map((i) => (Math.max(0, lerp(l, c[i], 1.06)) * lerp([0.84, 0.985, 1.17][i], [1.05, 1.005, 0.95][i], t)) ** (1 / 2.12));
};

const FR = new THREE.Frustum();
const M = new THREE.Matrix4();
const S = new THREE.Sphere();
const C = new THREE.Vector3();
const M2 = new THREE.Matrix4();
const B4 = new THREE.Vector4();
const BLACK = new THREE.Color(0, 0, 0);
const FAR = new THREE.Color(1000, 0, 0);

/** 세상 그림 위에 인물들을 세우는 무대 */
export class Stage {
  constructor(gfx, post) {
    stage.on = true;
    this.gfx = gfx;
    this.gl = gfx.gl;
    this.post = post;
    this.layer = new Layer(gfx.gl, 4);
    this.probe = new Probe();
    this.figs = [];
    this.rows = 0;
    /** 점 하나를 몇으로 나눠 그릴지 */
    this.k = 2;
    this.rect = new THREE.Vector4();
    this.n = 0;
    gfx.onResize.push(() => this.resize());
    light.uTime = env.uniforms.uTime;
  }

  resize(k = this.k) {
    this.k = Math.min(k, this.gfx.s || k);
    const { w, h } = this.gfx;
    this.layer.resize(w * this.k, h * this.k);
    stage.uniforms.uRes.value.set(w, h);
  }

  /** 같은 줄(row)을 쓰면 같은 자리에서 잰 빛을 함께 쓴다 */
  add(f, row) {
    f.row = row ?? this.rows++;
    if (f.row >= ROWS) throw new Error('인물이 너무 많다');
    f.look.uRow.value = f.row;
    this.figs.push(f);
    this.layer.add(f);
    return f;
  }

  /** 낮밤에 따라 밝은 쪽과 그늘진 쪽이 띠는 빛깔 */
  tint() {
    const { sun, up, lo, fs } = env.c;
    const u = env.uniforms;
    const fx = this.post.fx;
    const k = 0.62 * fx.uExpo.value * (1 - fx.uDark.value);
    const s = u.uLCol.value;
    const amb = ['x', 'y', 'z'].map((c) => up[c] * 0.62 + lo[c] * 0.38 + (fs[c] * 0.2 + up[c] * 0.25) * 0.4);
    const a = shown(s.x * 0.86 + amb[0], s.y * 0.86 + amb[1], s.z * 0.86 + amb[2], k);
    const b = shown(...amb, k);
    const soft = (c, keep, floor) => {
      const m = Math.max(...c, 0.001);
      const l = floor + (1 - floor) * Math.min(1, m / 0.87);
      return c.map((x) => lerp(1, x / m, keep) * l);
    };
    light.uLit.value.set(...soft(a, 0.55, 0.30));
    light.uDim.value.set(...soft(b, 0.52, 0.42));
    light.uRimC.value.set(...soft(a, 0.4, 0.6));
    light.uL.value.copy(u.uLDir.value);
    return sun;
  }

  /** 이번 장면에 보일 인물을 고르고 거리에 맞는 옷을 입힌다 */
  cull(cam, hold, eye) {
    const { figs, layer, rect } = this;
    M.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    FR.setFromProjectionMatrix(M);
    const near = layer.h / (2 * Math.tan((cam.fov * Math.PI) / 360));
    const close = layer.h / (2 * Math.tan((hold.fov * Math.PI) / 360));
    light.uNear.value = near;
    light.uEye.value.copy(eye);
    light.uPx.value.set(1 / layer.w, 1 / layer.h);
    stage.uniforms.uHold.value.copy(hold.projectionMatrix);
    rect.set(1, 1, -1, -1);
    let n = 0;
    let full = 0;
    const now = performance.now();
    const e = cam.matrixWorldInverse.elements;
    const tx = cam.projectionMatrix.elements[0], ty = cam.projectionMatrix.elements[5];
    // 지난 장면에서 가까웠던 차례로 본다
    for (const f of this.line ?? figs) {
      const { root } = f;
      if (!root.visible) {
        if (f.seen) f.hide();
        continue;
      }
      const m = root.matrixWorld.elements;
      const s = Math.hypot(m[4], m[5], m[6]);
      C.set(m[12] + m[4] * f.tall * 0.5, m[13] + m[5] * f.tall * 0.5, m[14] + m[6] * f.tall * 0.5);
      const d = C.distanceTo(eye);
      S.center.copy(C);
      S.radius = f.r * s;
      if (f.o.near ? !this.span(f, f.o.hold ? hold : cam) : !FR.intersectsSphere(S)) {
        if (f.seen) f.hide();
        continue;
      }
      n++;
      f.seen = true;
      f.away = f.o.hold ? 0 : d;
      if (f.o.hold) f.own.uNear.value = close;
      // 1m 가 화면에서 차지하는 점 수로 곱기를 고른다. 오갈 때 깜빡이지 않게 조금 버틴다
      const px = (near * s) / Math.max(d, 0.2);
      const [A0, B] = f.o.steps ?? [330, 62];
      // 얼굴을 당겨 볼 때 뒤에 선 사람들까지 가장 고운 몸을 입으면 그래픽 카드가 벅차다. 가까운 셋 다음부터는 기준을 높인다
      const A = A0 * (1 + 0.45 * Math.max(0, full - 2));
      const slack = 1.12;
      let l = px > A ? 0 : px > B ? 1 : 2;
      if (l > f.at && px > (f.at ? B : A) / slack) l = f.at;
      if (l !== f.at) {
        if (now - f.since < 500 && Math.abs(Math.log(px / f.px)) < 0.4) l = f.at;
        else {
          f.since = now;
          f.px = px;
        }
      }
      if (!l && !f.o.near) full++;
      f.lod(l);
      const line = px > 24;
      f.body.visible = true;
      f.line.visible = line;
      f.under.visible = px > 42;
      f.look.uRim.value = smooth(42, 70, px);
      f.look.uLine.value = smooth(24, 34, px) * (f.o.line ?? 1);
      this.probe.at[f.row].set(m[12], m[13], m[14], f.tall * s);
      f.look.uRoot.value.copy(this.probe.at[f.row]);
      f.face(light.uL.value);
      // 화면에서 차지하는 네모
      const x = e[0] * C.x + e[4] * C.y + e[8] * C.z + e[12], y = e[1] * C.x + e[5] * C.y + e[9] * C.z + e[13], z = -(e[2] * C.x + e[6] * C.y + e[10] * C.z + e[14]);
      const r = S.radius;
      if (f.o.near) {
        rect.x = Math.min(rect.x, B4.x);
        rect.y = Math.min(rect.y, B4.y);
        rect.z = Math.max(rect.z, B4.z);
        rect.w = Math.max(rect.w, B4.w);
      } else if (z < r + 0.15) rect.set(-1, -1, 1, 1);
      else {
        const a = 1 / (z - r), b = 1 / (z + r);
        rect.x = Math.min(rect.x, (x - r) * tx * (x - r < 0 ? a : b));
        rect.z = Math.max(rect.z, (x + r) * tx * (x + r > 0 ? a : b));
        rect.y = Math.min(rect.y, (y - r) * ty * (y - r < 0 ? a : b));
        rect.w = Math.max(rect.w, (y + r) * ty * (y + r > 0 ? a : b));
      }
    }
    this.n = n;
    // 앞사람부터 그려 뒤에 가린 곳의 헛일을 줄인다. 윤곽선은 몸이 모두 선 다음에 두른다
    if (this.line?.length !== figs.length) this.line = [...figs];
    this.line.sort((a, b) => a.away - b.away);
    for (let i = 0; i < this.line.length; i++) {
      const f = this.line[i];
      f.under.renderOrder = f.body.renderOrder = i;
      f.line.renderOrder = 1000 + i;
    }
    // 쓰는 만큼만 지우고 그린다
    const { w, h } = layer;
    const q = this.box ??= new THREE.Vector4();
    const x0 = Math.max(0, Math.floor((rect.x * 0.5 + 0.5) * w) - 4), y0 = Math.max(0, Math.floor((rect.y * 0.5 + 0.5) * h) - 4);
    const x1 = Math.min(w, Math.ceil((rect.z * 0.5 + 0.5) * w) + 4), y1 = Math.min(h, Math.ceil((rect.w * 0.5 + 0.5) * h) + 4);
    q.set(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0));
    if (!q.z || !q.w) this.n = 0;
  }

  /** 눈앞에 있는 몸은 뼈마다 화면 자리를 재어 네모를 구한다. 아무 뼈도 안 보이면 거짓 */
  span(f, cam) {
    const { p } = f.bones;
    f.reach ??= f.bones.skel.names.map((n, i) => (f.o.near.test(n) ? i * 3 : -1)).filter((i) => i >= 0);
    M2.multiplyMatrices(cam.matrixWorldInverse, f.root.matrixWorld);
    const e = M2.elements;
    const tx = cam.projectionMatrix.elements[0], ty = cam.projectionMatrix.elements[5];
    B4.set(1, 1, -1, -1);
    for (const i of f.reach) {
      const x = e[0] * p[i] + e[4] * p[i + 1] + e[8] * p[i + 2] + e[12], y = e[1] * p[i] + e[5] * p[i + 1] + e[9] * p[i + 2] + e[13], z = -(e[2] * p[i] + e[6] * p[i + 1] + e[10] * p[i + 2] + e[14]);
      const r = 0.17;
      if (z + r < 0.03) continue;
      const a = 1 / Math.max(z - r, 0.09), b = 1 / Math.max(z + r, 0.09);
      const x0 = (x - r) * tx * (x - r < 0 ? a : b), x1 = (x + r) * tx * (x + r > 0 ? a : b), y0 = (y - r) * ty * (y - r < 0 ? a : b), y1 = (y + r) * ty * (y + r > 0 ? a : b);
      if (x0 > 1 || x1 < -1 || y0 > 1 || y1 < -1) continue;
      B4.x = Math.min(B4.x, x0);
      B4.y = Math.min(B4.y, y0);
      B4.z = Math.max(B4.z, x1);
      B4.w = Math.max(B4.w, y1);
    }
    return B4.z > B4.x;
  }

  /** 첫 만남에 멈칫하지 않도록 모든 몸을 곱기마다 한 번씩 그려 둔다 */
  async warm(breathe) {
    const { gl, layer, figs } = this;
    const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
    const pose = new THREE.Vector4(0, 0, 8, 8);
    for (const t of [layer.pre, layer.out]) {
      t.scissor.copy(pose);
      t.scissorTest = true;
    }
    const show = (f, on) => (f.line.visible = f.body.visible = f.under.visible = on);
    for (const f of figs) show(f, true);
    this.probe.draw(gl);
    await Promise.all([gl.compileAsync(layer.under, cam), gl.compileAsync(layer.scene, cam)]);
    for (const f of figs) show(f, false);
    let t0 = performance.now();
    for (const f of figs) {
      show(f, true);
      for (let l = f.lods.length - 1; l >= 0; l--) {
        f.lod(l);
        light.tPre.value = null;
        gl.setRenderTarget(layer.pre);
        gl.render(layer.under, cam);
        light.tPre.value = layer.pre.texture;
        gl.setRenderTarget(layer.out);
        gl.render(layer.scene, cam);
      }
      show(f, false);
      f.seen = false;
      if (performance.now() - t0 > 12) {
        await breathe();
        t0 = performance.now();
      }
    }
    gl.setRenderTarget(null);
  }

  /** 세상 그림이 다 된 뒤에 부른다 */
  draw(cam) {
    const { gl, layer, post } = this;
    const p = post.present.uniforms;
    p.uOn.value = this.n ? 1 : 0;
    if (!this.n) return;
    this.probe.pass.uniforms.uHaze.value = post.compose.uniforms.uHaze.value;
    this.probe.pass.uniforms.uExpo.value = post.fx.uExpo.value * (1 - post.fx.uDark.value);
    this.probe.draw(gl);
    stage.uniforms.tScene.value = post.scene.texture;
    stage.uniforms.uSS.value = post.ss;
    stage.uniforms.uBarrel.value = post.compose.uniforms.uBarrel.value;
    const { box } = this;
    for (const t of [layer.pre, layer.out]) {
      t.scissor.copy(box);
      t.scissorTest = true;
    }
    light.tPre.value = null;
    gl.setRenderTarget(layer.pre);
    gl.setClearColor(FAR, 1);
    gl.clear(true, true, false);
    gl.render(layer.under, cam);
    light.tPre.value = layer.pre.texture;
    gl.setRenderTarget(layer.out);
    gl.setClearColor(BLACK, 0);
    gl.clear(true, true, false);
    gl.render(layer.scene, cam);
    p.tLayer.value = layer.out.texture;
    p.uBox.value.set(box.x / layer.w, box.y / layer.h, (box.x + box.z) / layer.w, (box.y + box.w) / layer.h);
  }
}

export { light };
