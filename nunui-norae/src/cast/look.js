// 인물을 여러 각도에서 보는 검토용 화면. 배포본에는 들어가지 않는다
import * as THREE from 'three';
import { Bones, looks, skinMesh } from './Figure.js';
import { Layer } from './Layer.js';
import { cast, loadCast, seal } from './load.js';
import { FACES } from './Mood.js';
import { light } from './Toon.js';
import { assemble, recipe } from './dress.js';
import { Human, J } from './Human.js';
import { ALLIANCE, CULT } from '../game/cast.js';

THREE.ColorManagement.enabled = false;
const gl = new THREE.WebGLRenderer({ canvas: document.getElementById('c'), antialias: false, preserveDrawingBuffer: true });
gl.outputColorSpace = THREE.LinearSRGBColorSpace;
gl.setPixelRatio(1);
const W = innerWidth * devicePixelRatio, H = innerHeight * devicePixelRatio;
gl.setSize(W, H, false);
gl.autoClear = false;
const layer = new Layer(gl, 4);
const cam = new THREE.PerspectiveCamera(30, 1, 0.05, 60);
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
  uniforms: { t: { value: layer.out.texture }, bg: { value: new THREE.Vector3(0.62, 0.66, 0.72) } }, depthTest: false, depthWrite: false,
  vertexShader: 'varying vec2 u; void main() { u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: 'varying vec2 u; uniform sampler2D t; uniform vec3 bg; void main() { vec4 c = texture2D(t, u); vec3 b = bg * mix(0.86, 1.08, u.y); gl_FragColor = vec4(c.rgb + b * (1.0 - c.a), 1.0); }',
}));
const flat = new THREE.Scene();
flat.add(quad);
const one = new THREE.Camera();
const figs = new Map();

const all = [...CULT, ...ALLIANCE];
const figure = (kind, parts, who, lod = 'a', add) => {
  const key = kind + parts + who + lod + JSON.stringify(add ?? 0);
  if (figs.has(key)) return figs.get(key);
  const K = cast.kinds[kind];
  const i = typeof who === 'string' ? all.findIndex((p) => p.name === who) : who;
  const rec = kind === 'folk' && who !== undefined ? recipe({ ...all[i], ...add }, i) : null;
  const skel = rec ? K.forms[rec.form] : K.skel;
  const man = kind === 'folk' || kind === 'hero' ? new Human(skel, { wide: rec?.wide ?? 1, seed: 3 + (i || 0), grown: rec?.form === 'kid' ? 0.66 : 1 }) : null;
  const bones = man ? man.b : new Bones(skel);
  const look = looks(K, rec ? `${rec.head}/a` : 'a');
  if (rec) {
    look.uPal = { value: rec.pal };
    look.uFaceRect.value.set(...K.cells[rec.cell]);
  }
  if (rec && parts) rec.parts = parts;
  const one = rec && assemble(rec, lod, Bones);
  if (one) window.count = { ...window.count, [`${all[i].name}/${lod}`]: [one.n, one.t] };
  const ms = one ? [skinMesh(kind, one, bones, look)] : (parts ?? (K.parts[lod] ? [lod] : Object.keys(K.parts))).map((p) => skinMesh(kind, p, bones, look));
  ms.forEach((m) => layer.add(m));
  const f = { K, man, bones, look, ms, show: (v) => ms.forEach((m) => { m.body.visible = m.line.visible = m.under.visible = v; }) };
  figs.set(key, f);
  return f;
};

const poses = {
  bind: (b) => b.rot.set(b.bind),
  stand: (b) => { b.rot.fill(0); const s = (n, x, y, z) => b.rot.set([x, y, z], b.id[n] * 3); s('armL', 0.08, 0, -0.16); s('armR', 0.08, 0, 0.16); s('elbL', -0.22, 0, 0); s('elbR', -0.22, 0, 0); s('legL', 0, 0, -0.03); s('legR', 0, 0, 0.03); },
};

/** 서 있는 여러 자세. 게임의 몸놀림 틀을 그대로 쓴다 */
const acts = {
  idle: (m) => m.set(J.legL, 0.02, 0, -0.05).set(J.kneL, 0.05).set(J.footL, -0.07).set(J.legR, -0.05, 0, 0.07).set(J.kneR, 0.07).set(J.footR, -0.02).both(J.armL, J.armR, 0.05, 0, 0.17).both(J.elbL, J.elbR, -0.26, -0.3, 0).hands(0.34, 0.34),
  tpose: (m) => m.both(J.armL, J.armR, 0, 0, 1.45).hands(0.05, 0.05),
  hold: (m) => acts.idle(m).set(J.armR, -0.3, 0, 0.2).set(J.elbR, -1.1).set(J.prop, 1.4).hands(0.34, 1),
  sit: (m) => {
    acts.idle(m).set(J.legL, -1.42, 0, -0.1).set(J.kneL, 1.5).set(J.footL, -0.08).set(J.legR, -1.34, 0, 0.1).set(J.kneR, 1.36).set(J.footR, -0.02).set(J.trunk, 0.16).both(J.armL, J.armR, -0.42, 0, 0.12).both(J.elbL, J.elbR, -0.86, -0.5, 0);
    m.wantPlant = m.plant = 0;
    m.wantLift = m.lift = (0.5 - m.b.bp[1]) / m.k;
  },
  fold: (m) => acts.idle(m).both(J.armL, J.armR, -0.36, 0, 0.12).both(J.elbL, J.elbR, -1.36, -1.0, 0),
  run: (m) => m.gait(1.2, 0.72, { fwd: 0.1, kick: 1.8, roll: 0.7, flex: 0.26 }).set(J.trunk, 0.22).set(J.head, -0.1).set(J.armL, -0.6, 0, -0.15).set(J.armR, 0.7, 0, 0.15).set(J.elbL, -1.2, 0.3).set(J.elbR, -1.2, -0.3).hands(0.6, 0.6),
};

window.look = async (cells, cols, o = {}) => {
  const rows = Math.ceil(cells.length / cols);
  const w = Math.floor(W / cols), h = Math.floor(H / rows);
  layer.resize(w, h);
  gl.setRenderTarget(null);
  gl.setViewport(0, 0, W, H);
  gl.setClearColor(0x808890, 1);
  gl.clear();
  cells.forEach((c, i) => {
    if (c.mood) {
      const { shut, iris, chat, puff, ...mo } = FACES[c.mood];
      c = { ...c, shut, iris, mo: { ...mo, ...c.mo } };
    }
    c = { yaw: 0, pitch: 0, dist: 2, y: 1.5, dy: 0.1, x: 0, z: 0, fov: 26, sun: [0.6, 0.5], kind: 'hero', pose: 'bind', ...o, ...c };
    for (const f of figs.values()) f.show(false);
    const f = figure(c.kind, c.parts, c.who, c.lod, c.add);
    f.show(true);
    for (const m of f.ms) if (m.body.material.side !== (c.side ?? 0)) {
      m.body.material.side = c.side ?? 0;
      m.body.material.needsUpdate = true;
    }
    if (acts[c.pose]) {
      f.man.want.fill(0);
      f.man.wantPlant = 1;
      f.man.wantLift = 0;
      acts[c.pose](f.man);
      if (c.j) for (const [n, v] of Object.entries(c.j)) f.man.set(J[n], ...v);
      f.man.t = 1;
      f.man.ease(1);
      f.man.solve();
    } else (c.set ?? poses[c.pose])(f.bones);
    if (c.rot) for (const [n, v] of Object.entries(c.rot)) f.bones.rot.set(v, f.bones.id[n] * 3);
    if (!acts[c.pose] || c.rot) {
      f.bones.solve();
      f.bones.skin();
    }
    cam.fov = c.fov;
    cam.aspect = w / h;
    const cp = Math.cos(c.pitch), at = new THREE.Vector3(c.x, c.y, c.z);
    if (c.at) {
      const k = f.bones.id[c.at] * 3;
      at.set(f.bones.p[k] + c.x, f.bones.p[k + 1] + c.dy, f.bones.p[k + 2] + c.z);
    }
    cam.position.set(Math.sin(c.yaw) * cp, Math.sin(c.pitch), Math.cos(c.yaw) * cp).multiplyScalar(c.dist).add(at);
    cam.lookAt(at);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const [a, e] = c.sun;
    light.uL.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
    light.uEye.value.copy(cam.position);
    light.uPx.value.set(1 / w, 1 / h);
    light.uNear.value = h / (2 * Math.tan((c.fov * Math.PI) / 360));
    light.uLit.value.set(...(c.lit ?? [1, 1, 1]));
    light.uDim.value.set(...(c.dim ?? [1, 1, 1]));
    const hd = (f.bones.id.head ?? 0) * 9, R = f.bones.R, L = light.uL.value;
    const lx = R[hd] * L.x + R[hd + 3] * L.y + R[hd + 6] * L.z, lz = R[hd + 2] * L.x + R[hd + 5] * L.y + R[hd + 8] * L.z, n = Math.hypot(lx, lz) || 1;
    f.look.uHeadL.value.set(lx / n, 0, lz / n, 0);
    f.look.uUp.value.set(R[hd + 1], R[hd + 4], R[hd + 7]);
    f.look.uShut.value.set(c.shut ?? 0, c.shut ?? 0);
    f.look.uGaze.value.set(...(c.gaze ?? [0, 0]), 1);
    if (f.look.uMo) {
      const mo = Object.entries(c.mo ?? {});
      f.look.uMo.value.forEach((v, j) => (mo[j] ? v.set(cast.mo.names.indexOf(mo[j][0]), mo[j][1]) : v.set(0, 0)));
      f.look.uIrisK.value = c.iris ?? 0;
    }
    f.look.uLine.value = c.line ?? 1;
    f.look.uRim.value = c.rim ?? 1;
    gl.setClearColor(0x000000, 0);
    light.tPre.value = null;
    gl.setRenderTarget(layer.pre);
    gl.setClearColor(new THREE.Color(1000, 0, 0), 1);
    gl.clear();
    gl.render(layer.under, cam);
    light.tPre.value = layer.pre.texture;
    gl.setRenderTarget(layer.out);
    gl.setClearColor(0x000000, 0);
    gl.clear();
    gl.render(layer.scene, cam);
    gl.setRenderTarget(null);
    const col = i % cols, row = Math.floor(i / cols);
    gl.setViewport(col * w, H - (row + 1) * h, w, h);
    gl.render(flat, one);
  });
  gl.setViewport(0, 0, W, H);
};
await loadCast();
seal(gl);
window.cast = cast;
window.__ready = true;
