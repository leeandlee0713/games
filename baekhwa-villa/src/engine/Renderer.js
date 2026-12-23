import * as THREE from 'three';

THREE.ColorManagement.enabled = false;

export const LOW_W = 320;
export const LOW_H = 240;
export const UI_W = 640;
export const UI_H = 480;

// 브라운관 곡률. 쉐이더와 마우스 좌표 변환이 같은 값을 써야 클릭이 어긋나지 않는다.
const CURVE_X = 0.026;
const CURVE_Y = 0.038;

const POST_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const POST_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tUI;
uniform vec2 uOut;
uniform float uTime;
uniform float uCurve;
uniform float uScan;
uniform float uAberr;
uniform float uNoise;
uniform float uVig;
uniform float uLevels;
uniform float uTrackY;
uniform float uTrackAmt;
uniform float uGlitch;
uniform float uStatic;
uniform float uCCTV;
uniform float uFade;
uniform vec3 uFadeCol;
uniform float uFlash;
uniform vec3 uFlashCol;
uniform float uDanger;
uniform float uSat;
uniform float uDim;
uniform float uWobble;
varying vec2 vUv;

const vec2 LOW = vec2(${LOW_W}.0, ${LOW_H}.0);
const vec2 UIR = vec2(${UI_W}.0, ${UI_H}.0);

float h1(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h2(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float b2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float b4(vec2 a) { return b2(0.5 * a) * 0.25 + b2(a); }

vec2 curve(vec2 uv) {
  vec2 c = uv * 2.0 - 1.0;
  c += c * (c.yx * c.yx) * vec2(${CURVE_X.toFixed(4)}, ${CURVE_Y.toFixed(4)}) * uCurve;
  return c * 0.5 + 0.5;
}

vec3 sceneAt(vec2 uv) {
  uv = clamp(uv, 0.0005, 0.9995);
  vec2 res = mix(LOW, vec2(192.0, 144.0), step(0.5, uCCTV));
  vec2 p = floor(uv * res);
  vec3 c = texture2D(tScene, (p + 0.5) / res).rgb;
  if (uCCTV > 0.5) {
    float l = dot(c, vec3(0.3, 0.59, 0.11));
    l = pow(clamp(l * 2.3, 0.0, 1.0), 0.72);
    l += (h2(p + floor(uTime * 15.0) * 7.0) - 0.5) * 0.11;
    l += 0.05 * smoothstep(0.12, 0.0, abs(fract(uv.y + uTime * 0.09) - 0.5));
    c = vec3(0.36, 0.92, 0.50) * max(l, 0.0) + vec3(0.012, 0.035, 0.022);
  }
  c = pow(max(c, 0.0), vec3(0.84));
  c = mix(vec3(dot(c, vec3(0.3, 0.59, 0.11))), c, uSat) * uDim;
  // 색 수 제한 + 4x4 베이어 디더링
  float d = b4(p) - 0.47;
  c = floor(c * uLevels + d * 0.95 + 0.5) / uLevels;
  return max(c, 0.0);
}

// 도트 UI는 배율이 정수가 아니어도 획 굵기가 고르게 보이도록 경계만 살짝 보간한다
vec4 uiAt(vec2 uv) {
  vec2 px = clamp(uv, 0.0, 1.0) * UIR;
  vec2 seam = floor(px + 0.5);
  vec2 w = max(fwidth(px), 0.0001);
  px = seam + clamp((px - seam) / w, -0.5, 0.5);
  return texture2D(tUI, px / UIR);
}

vec3 comp(vec2 s, vec2 u) {
  vec4 ui = uiAt(u);
  return sceneAt(s) * (1.0 - ui.a) + ui.rgb;
}

vec3 toYIQ(vec3 c) {
  return vec3(dot(c, vec3(0.299, 0.587, 0.114)), dot(c, vec3(0.596, -0.274, -0.322)), dot(c, vec3(0.211, -0.523, 0.312)));
}
vec3 toRGB(vec3 y) {
  return vec3(y.x + 0.956 * y.y + 0.621 * y.z, y.x - 0.272 * y.y - 0.647 * y.z, y.x - 1.106 * y.y + 1.703 * y.z);
}

void main() {
  vec2 uv = curve(vUv);
  vec2 e = smoothstep(vec2(0.0), vec2(0.006), uv) * smoothstep(vec2(0.0), vec2(0.006), 1.0 - uv);
  float mask = e.x * e.y;
  float t = uTime;
  float ln = floor(uv.y * LOW.y);

  // 녹화 화면의 잔떨림
  float fine = (h2(vec2(ln, floor(t * 24.0))) - 0.5) * 0.0016 * uWobble + sin(uv.y * 9.0 + t * 1.3) * 0.0007 * uWobble;
  float warp = 0.0;

  // 화면을 훑고 지나가는 트래킹 노이즈 바
  float bar = (1.0 - smoothstep(0.0, 0.05, abs(uv.y - uTrackY))) * uTrackAmt;
  float bn = h2(vec2(ln * 1.7, floor(t * 30.0)));
  warp += bar * (bn - 0.35) * 0.075;

  // 맨 아래 헤드 스위칭 노이즈
  float hs = 1.0 - smoothstep(0.006, 0.02, uv.y);
  warp += hs * (0.012 + 0.03 * h1(ln + floor(t * 20.0)));

  if (uGlitch > 0.001) {
    float bands = mix(7.0, 34.0, h1(floor(t * 13.0)));
    float blk = floor(uv.y * bands);
    float on = step(1.0 - uGlitch * 0.62, h2(vec2(blk, floor(t * 18.0))));
    warp += on * (h2(vec2(blk, floor(t * 22.0) + 3.0)) - 0.5) * 0.34 * uGlitch;
  }

  vec2 cc = uv - 0.5;
  // 위험이 등 뒤에 붙을수록 화면이 안쪽으로 울렁인다
  vec2 pull = cc * dot(cc, cc) * uDanger * 0.10 * sin(t * 5.0);
  vec2 s = uv + vec2(fine + warp, 0.0) - pull;
  vec2 u = uv + vec2(warp * 0.55, 0.0);

  float ab = uAberr * (0.55 + 2.2 * dot(cc, cc)) * (1.0 + uDanger * 2.2 + uGlitch * 5.0) / LOW.x;
  vec2 oS = vec2(ab, 0.0);
  vec2 oU = vec2(ab * 0.30, 0.0);
  vec3 col;
  col.r = comp(s + oS, u + oU).r;
  col.g = comp(s, u).g;
  col.b = comp(s - oS, u - oU).b;

  // 색 번짐: 밝기는 그대로 두고 색차만 오른쪽으로 끈다
  vec3 m = (comp(s - vec2(1.5 / LOW.x, 0.0), u - vec2(1.5 / LOW.x, 0.0))
          + comp(s - vec2(3.2 / LOW.x, 0.0), u - vec2(3.2 / LOW.x, 0.0))) * 0.5;
  vec3 yq = toYIQ(col);
  yq.yz = mix(yq.yz, toYIQ(m).yz, 0.5);
  col = toRGB(yq);

  vec2 pp = floor(uv * LOW);
  float gr = h2(pp + floor(t * 24.0) * vec2(17.0, 31.0));
  float lum = dot(col, vec3(0.3, 0.59, 0.11));
  col += (gr - 0.5) * uNoise * (1.0 - 0.6 * lum);
  // 녹화가 빠진 자리: 짧고 흰 가로줄
  float dropout = step(0.99925, h2(vec2(floor(uv.x * 26.0), ln) + floor(t * 24.0) * 1.37));
  col += dropout * 0.22 * uNoise * 9.0 * h1(ln + t);
  col = mix(col, vec3(h2(pp * 1.3 + floor(t * 30.0))) * 0.85, bar * 0.5 * step(0.42, bn));
  col = mix(col, vec3(gr) * vec3(0.8, 0.86, 0.9), clamp(uStatic, 0.0, 1.0));

  // 감시 화면의 검정은 완전한 검정이 아니다
  col = col * 0.965 + vec3(0.011, 0.014, 0.020);

  float pxPer = uOut.y / LOW.y;
  float scanK = uScan * clamp((pxPer - 1.4) / 1.4, 0.0, 1.0);
  float sc = 0.5 + 0.5 * cos(6.28318 * uv.y * LOW.y);
  col *= (1.0 - scanK * (1.0 - sc) * (1.0 - 0.35 * lum)) * (1.0 + scanK * 0.42);

  float v = 16.0 * uv.x * uv.y * (1.0 - uv.x) * (1.0 - uv.y);
  col *= mix(1.0, clamp(pow(max(v, 0.0), 0.24) * 1.04, 0.0, 1.0), uVig);
  col *= 1.0 - 0.012 * sin(t * 110.0);
  float rim = smoothstep(0.12, 0.6, dot(cc, cc) * 1.6);
  col = mix(col, col * vec3(0.75, 0.35, 0.32), rim * uDanger * 0.8);

  col = mix(col, uFlashCol, clamp(uFlash, 0.0, 1.0));
  col = mix(col, uFadeCol, clamp(uFade, 0.0, 1.0));
  gl_FragColor = vec4(col * mask, 1.0);
}`;

export class Renderer {
  constructor(container) {
    this.container = container;
    this.gl = new THREE.WebGLRenderer({ antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' });
    this.gl.autoClear = false;
    this.gl.setPixelRatio(1);
    this.canvas = this.gl.domElement;
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', '백화빌라 관리사무소 게임 화면');
    container.appendChild(this.canvas);

    const rtOpts = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: true };
    this.sceneRT = new THREE.WebGLRenderTarget(LOW_W, LOW_H, rtOpts);
    this.monitorRT = new THREE.WebGLRenderTarget(96, 72, rtOpts);

    this.uiCanvas = document.createElement('canvas');
    this.uiCanvas.width = UI_W;
    this.uiCanvas.height = UI_H;
    this.uiTexture = new THREE.CanvasTexture(this.uiCanvas);
    this.uiTexture.minFilter = THREE.LinearFilter;
    this.uiTexture.magFilter = THREE.LinearFilter;
    this.uiTexture.generateMipmaps = false;
    this.uiTexture.premultiplyAlpha = true;

    // 게임 쪽에서 값만 바꾸면 되는 화면 효과 상태
    this.fx = {
      strength: 1,
      calm: false,
      glitch: 0,
      static: 0,
      fade: 1,
      fadeCol: new THREE.Vector3(0, 0, 0),
      flash: 0,
      flashCol: new THREE.Vector3(1, 1, 1),
      danger: 0,
      cctv: 0,
      sat: 1,
      dim: 1,
    };
    this.track = { y: -0.2, amt: 0, next: 5, t: 0, dur: 0, from: 0, to: 0 };

    this.uniforms = {
      tScene: { value: this.sceneRT.texture },
      tUI: { value: this.uiTexture },
      uOut: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uCurve: { value: 1 },
      uScan: { value: 0.34 },
      uAberr: { value: 1.0 },
      uNoise: { value: 0.085 },
      uVig: { value: 1 },
      uLevels: { value: 26 },
      uTrackY: { value: -1 },
      uTrackAmt: { value: 0 },
      uGlitch: { value: 0 },
      uStatic: { value: 0 },
      uCCTV: { value: 0 },
      uFade: { value: 1 },
      uFadeCol: { value: this.fx.fadeCol },
      uFlash: { value: 0 },
      uFlashCol: { value: this.fx.flashCol },
      uDanger: { value: 0 },
      uSat: { value: 1 },
      uDim: { value: 1 },
      uWobble: { value: 1 },
    };
    this.postScene = new THREE.Scene();
    this.postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({ vertexShader: POST_VERT, fragmentShader: POST_FRAG, uniforms: this.uniforms, depthTest: false, depthWrite: false }),
    );
    this.quad.frustumCulled = false;
    this.postScene.add(this.quad);

    this.rect = { left: 0, top: 0, width: 1, height: 1 };
    // 화면 1px 에 그리는 픽셀 수의 상한. 휴대폰은 TouchPad 가 올려 잡고, 버거우면 다시 내린다
    this.cap = 2;
    this.resize = this.resize.bind(this);
    window.addEventListener('resize', this.resize);
    this.resize();
  }

  resize() {
    const ww = Math.max(160, this.container.clientWidth);
    const wh = Math.max(120, this.container.clientHeight);
    const k = Math.min(ww / 4, wh / 3);
    const w = Math.floor(k * 4);
    const h = Math.floor(k * 3);
    const dpr = Math.min(window.devicePixelRatio || 1, this.cap);
    // 주사선이 물결무늬로 깨지지 않을 만큼만 픽셀을 쓴다
    const s = Math.min(dpr, 1440 / h);
    this.gl.setSize(Math.round(w * s), Math.round(h * s), false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    /** UI 1px 이 화면에서 차지하는 크기 */
    this.scale = w / UI_W;
    this.uniforms.uOut.value.set(Math.round(w * s), Math.round(h * s));
    this.updateRect();
  }

  updateRect() {
    const r = this.canvas.getBoundingClientRect();
    this.rect = { left: r.left, top: r.top, width: Math.max(1, r.width), height: Math.max(1, r.height) };
  }

  /** 화면 좌표(px) → 곡률이 적용된 UI 좌표(640x480). out 은 화면 바깥을 가리켰다는 뜻이다 */
  toUI(cx, cy) {
    let x = ((cx - this.rect.left) / this.rect.width) * 2 - 1;
    let y = ((cy - this.rect.top) / this.rect.height) * 2 - 1;
    const k = this.uniforms.uCurve.value;
    const nx = x + x * y * y * CURVE_X * k;
    const ny = y + y * x * x * CURVE_Y * k;
    x = Math.min(1, Math.max(-1, nx));
    y = Math.min(1, Math.max(-1, ny));
    return { x: ((x + 1) / 2) * UI_W, y: ((y + 1) / 2) * UI_H, out: x !== nx || y !== ny };
  }

  update(dt, time) {
    const u = this.uniforms;
    const f = this.fx;
    const k = f.strength;
    const tr = this.track;
    // 트래킹 바: 대부분 화면 아래쪽을 훑고, 가끔 끝까지 올라간다
    if (tr.dur > 0) {
      tr.t += dt;
      const p = Math.min(1, tr.t / tr.dur);
      tr.y = tr.from + (tr.to - tr.from) * p;
      tr.amt = Math.sin(Math.PI * Math.min(1, p * 1.02)) * 0.9 + 0.1;
      if (p >= 1) {
        tr.dur = 0;
        tr.amt = 0;
        tr.next = 7 + Math.random() * 9;
      }
    } else {
      tr.next -= dt;
      if (tr.next <= 0) {
        const full = Math.random() < 0.18;
        tr.t = 0;
        tr.dur = full ? 3.4 : 2.1;
        tr.from = -0.06;
        tr.to = full ? 1.06 : 0.3;
      }
    }
    u.uTime.value = time % 1000;
    u.uTrackY.value = tr.y;
    u.uTrackAmt.value = tr.amt * k;
    u.uScan.value = 0.34 * k;
    u.uAberr.value = 1.05 * k;
    u.uNoise.value = 0.03 + 0.055 * k;
    u.uCurve.value = 1;
    u.uWobble.value = k;
    u.uGlitch.value = f.calm ? f.glitch * 0.35 : f.glitch;
    u.uStatic.value = f.calm ? Math.min(f.static, 0.6) : f.static;
    u.uCCTV.value = f.cctv;
    u.uFade.value = f.fade;
    u.uFlash.value = f.calm ? f.flash * 0.3 : f.flash;
    u.uDanger.value = f.danger;
    u.uSat.value = f.sat;
    u.uDim.value = f.dim;
  }

  renderTo(rt, scene, camera, clear) {
    this.gl.setRenderTarget(rt);
    this.gl.setClearColor(clear, 1);
    this.gl.clear(true, true, false);
    this.gl.render(scene, camera);
  }

  present() {
    this.uiTexture.needsUpdate = true;
    this.gl.setRenderTarget(null);
    this.gl.clear(true, true, false);
    this.gl.render(this.postScene, this.postCam);
  }
}
