import * as THREE from 'three';
import { card } from './card.js';
import { FULL_VERT } from './glsl.js';

THREE.ColorManagement.enabled = false;

const triangle = new THREE.BufferGeometry();
triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
triangle.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
const flatCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

/** 화면을 통째로 덮는 그리기 한 번 */
export class Pass {
  constructor(fragmentShader, uniforms = {}, extra = {}) {
    this.uniforms = uniforms;
    this.material = new THREE.ShaderMaterial({ vertexShader: FULL_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...extra });
    this.scene = new THREE.Scene();
    this.scene.matrixAutoUpdate = false;
    const m = new THREE.Mesh(triangle, this.material);
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    this.scene.add(m);
  }

  draw(gl, target) {
    gl.setRenderTarget(target);
    gl.render(this.scene, flatCam);
  }
}

export const target = (w, h, o = {}) =>
  new THREE.WebGLRenderTarget(w, h, {
    type: o.type ?? THREE.HalfFloatType,
    format: o.format ?? THREE.RGBAFormat,
    minFilter: o.filter ?? THREE.LinearFilter,
    magFilter: o.filter ?? THREE.LinearFilter,
    wrapS: o.wrap ?? THREE.ClampToEdgeWrapping,
    wrapT: o.wrap ?? THREE.ClampToEdgeWrapping,
    depthBuffer: o.depth ?? false,
    stencilBuffer: false,
    generateMipmaps: o.mips ?? false,
    colorSpace: THREE.NoColorSpace,
  });

/** 화면 크기에 맞춰 점 하나가 몇 픽셀인지 정한다. 점은 늘 정수 배라 뭉개지지 않는다 */
export class Gfx {
  constructor(host) {
    this.host = host;
    this.gl = new THREE.WebGLRenderer({ antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    this.gl.autoClear = false;
    this.gl.setPixelRatio(1);
    this.gl.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.gl.info.autoReset = false;
    this.canvas = this.gl.domElement;
    this.card = card(this.gl.getContext());
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', '눈의노래 게임 화면');
    host.appendChild(this.canvas);
    /** 세로로 이만한 줄 수에 가깝게 점 크기를 고른다 */
    this.lines = 450;
    this.w = 1;
    this.h = 1;
    /** 점 하나가 차지하는 화면 칸 수 */
    this.s = 1;
    this.onResize = [];
    this.resize = this.resize.bind(this);
  }

  /** 크기를 받을 것들이 onResize 에 다 모인 뒤에 부른다. 여는 동안 창 크기가 바뀌어도 첫 크기를 빠뜨리지 않는다 */
  open() {
    this.resize();
    window.addEventListener('resize', this.resize);
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const pw = Math.max(320, Math.round(this.host.clientWidth * dpr));
    const ph = Math.max(200, Math.round(this.host.clientHeight * dpr));
    const s = Math.max(1, Math.round(ph / this.lines));
    const w = Math.ceil(pw / s);
    const h = Math.ceil(ph / s);
    this.dot = s / dpr;
    this.canvas.style.width = `${w * this.dot}px`;
    this.canvas.style.height = `${h * this.dot}px`;
    document.documentElement.style.setProperty('--d', `${this.dot}px`);
    if (w === this.w && h === this.h && s === this.s) return;
    this.w = w;
    this.h = h;
    this.s = s;
    // 세상은 점으로 찍고 인물은 화면 칸 그대로 그리므로 화면은 제 크기로 둔다
    this.gl.setSize(w * s, h * s, false);
    for (const f of this.onResize) f(w, h);
  }
}
