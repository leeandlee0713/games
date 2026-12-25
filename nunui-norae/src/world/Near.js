import * as THREE from 'three';
import { target } from '../engine/Gfx.js';
import { env } from './Env.js';

const S = 1024;
const R = 32;
const D = 120;

/** 가까운 사람과 짐승과 집의 또렷한 그림자. 보는 사람 둘레 64m 만 뜬다 */
export class Near {
  constructor(gl) {
    this.gl = gl;
    this.rt = target(S, S, { type: THREE.FloatType, format: THREE.RedFormat, depth: true, filter: THREE.NearestFilter });
    this.cam = new THREE.OrthographicCamera(-R, R, R, -R, 1, D * 2);
    this.scene = new THREE.Scene();
    env.uniforms.tMan.value = this.rt.texture;
    this.white = new THREE.Color(1, 1, 1);
    this.black = new THREE.Color(0, 0, 0);
    this.a = new THREE.Vector3();
    this.b = new THREE.Vector3();
  }

  /** 처음 드리우는 그림자에 멈칫하지 않도록 그림자마다 한 번씩 그려 둔다 */
  async warm(breathe) {
    const { gl, scene, cam } = this;
    const off = [];
    scene.traverse((o) => {
      if (o.visible) return;
      off.push(o);
      o.visible = true;
    });
    await gl.compileAsync(scene, cam);
    await breathe();
    gl.setRenderTarget(this.rt);
    gl.render(scene, cam);
    gl.setRenderTarget(null);
    for (const o of off) o.visible = false;
  }

  update(p) {
    const u = env.uniforms;
    const { cam, gl } = this;
    const on = u.uLCol.value.x + u.uLCol.value.y > 0.05;
    u.uManOn.value = on ? 1 : 0;
    if (!on) return;
    const d = u.uLDir.value;
    cam.position.copy(p).addScaledVector(d, D);
    cam.lookAt(p);
    // 한 칸씩만 움직여 그림자 가장자리가 떨리지 않게 한다
    const e = cam.matrixWorld.elements;
    const t = (2 * R) / S;
    this.a.set(e[0], e[1], e[2]);
    this.b.set(e[4], e[5], e[6]);
    const x = this.a.dot(cam.position);
    const y = this.b.dot(cam.position);
    cam.position.addScaledVector(this.a, Math.round(x / t) * t - x).addScaledVector(this.b, Math.round(y / t) * t - y);
    cam.updateMatrixWorld();
    u.uManM.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    gl.setRenderTarget(this.rt);
    gl.setClearColor(this.white, 1);
    gl.clear(true, true, false);
    gl.render(this.scene, cam);
    gl.setClearColor(this.black, 0);
  }
}
