import * as THREE from 'three';
import type { DrawLevel } from './AutoQuality';

/**
 * 화면 후처리 (WebGL 빌드): 장면을 HDR 로 그린 뒤
 *  1. 구석·처마 밑·풀뿌리의 은은한 그늘 (주변광 차폐)
 *  2. 해·불빛·물비늘의 번짐
 *  3. 해가 나무·지붕 사이로 뻗는 빛줄기
 *  4. 필름 톤 매핑과 색 보정
 */
export type FxQuality = 0 | 1 | 2;

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const AO_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tDepth; uniform mat4 uProjInv; uniform vec2 uProj; uniform float uNear; uniform float uFar; uniform vec2 uRes;
float viewZ(float d) { return (uNear * uFar) / ((uFar - uNear) * d - uFar); }
vec3 viewPos(vec2 uv, float d) {
  float z = viewZ(d);
  return vec3((uv * 2.0 - 1.0) / uProj * -z, z);
}
void main() {
  float d = texture2D(tDepth, vUv).x;
  if (d >= 0.99999) { gl_FragColor = vec4(1.0); return; }
  vec3 p = viewPos(vUv, d);
  float dist = -p.z;
  float fade = 1.0 - smoothstep(45.0, 90.0, dist);
  if (fade <= 0.0) { gl_FragColor = vec4(1.0); return; }
  vec2 px = 1.0 / uRes;
  // 깊이 차가 작은 쪽 이웃으로 법선을 되살림 (물체 가장자리 번짐 방지)
  vec3 r = viewPos(vUv + vec2(px.x, 0.0), texture2D(tDepth, vUv + vec2(px.x, 0.0)).x) - p;
  vec3 l = p - viewPos(vUv - vec2(px.x, 0.0), texture2D(tDepth, vUv - vec2(px.x, 0.0)).x);
  vec3 u = viewPos(vUv + vec2(0.0, px.y), texture2D(tDepth, vUv + vec2(0.0, px.y)).x) - p;
  vec3 b = p - viewPos(vUv - vec2(0.0, px.y), texture2D(tDepth, vUv - vec2(0.0, px.y)).x);
  vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(b.z) ? u : b));
  float R = 1.1;
  float rs = clamp(R * uProj.y * 0.5 / dist, 0.004, 0.16);
  float ang = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float occ = 0.0;
  for (int i = 0; i < 11; i++) {
    float fi = float(i) + 0.5;
    float a = ang + fi * 2.3999632;
    vec2 o = vec2(cos(a) * uRes.y / uRes.x, sin(a)) * rs * (fi / 11.0);
    vec2 q = vUv + o;
    vec3 v = viewPos(q, texture2D(tDepth, q).x) - p;
    float vv = dot(v, v);
    float vn = dot(v, n) - 0.012 * dist * 0.12;
    float f = max(R * R - vv, 0.0) / (R * R);
    occ += f * f * max(vn / sqrt(vv + 0.002), 0.0);
  }
  float ao = clamp(1.0 - occ * 2.6 / 11.0, 0.0, 1.0);
  gl_FragColor = vec4(mix(1.0, ao, fade), 0.0, 0.0, 1.0);
}`;

const AO_BLUR = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tAO; uniform sampler2D tDepth; uniform vec2 uRes; uniform float uNear; uniform float uFar;
float viewZ(float d) { return (uNear * uFar) / (uFar - (uFar - uNear) * d); }
void main() {
  float z0 = viewZ(texture2D(tDepth, vUv).x);
  float s = 0.0, w = 0.0;
  for (int y = -2; y <= 1; y++) for (int x = -2; x <= 1; x++) {
    vec2 q = vUv + (vec2(float(x), float(y)) + 0.5) / uRes;
    float z = viewZ(texture2D(tDepth, q).x);
    float k = 1.0 / (0.02 + abs(z - z0) / (0.05 * z0 + 0.05));
    s += texture2D(tAO, q).x * k; w += k;
  }
  gl_FragColor = vec4(s / w, 0.0, 0.0, 1.0);
}`;

const DOWN_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSrc; uniform vec2 uPx; uniform float uFirst;
vec3 tap(vec2 o) {
  vec3 c = min(texture2D(tSrc, vUv + o * uPx).rgb, vec3(40.0));
  if (uFirst > 0.5) {
    float l = max(c.r, max(c.g, c.b));
    c *= smoothstep(0.85, 2.2, l);
    c /= 1.0 + l * 0.12; // 반짝이 점이 깜박이지 않게 누름
  }
  return c;
}
void main() {
  vec3 s = tap(vec2(0.0)) * 0.25;
  s += (tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0))) * 0.125;
  s += (tap(vec2(-2.0, 0.0)) + tap(vec2(2.0, 0.0)) + tap(vec2(0.0, -2.0)) + tap(vec2(0.0, 2.0))) * 0.0625;
  gl_FragColor = vec4(s, 1.0);
}`;

const UP_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSrc; uniform vec2 uPx; uniform float uGain;
void main() {
  vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
  s += (texture2D(tSrc, vUv + vec2(-1.0, 0.0) * uPx).rgb + texture2D(tSrc, vUv + vec2(1.0, 0.0) * uPx).rgb + texture2D(tSrc, vUv + vec2(0.0, -1.0) * uPx).rgb + texture2D(tSrc, vUv + vec2(0.0, 1.0) * uPx).rgb) * 2.0;
  s += texture2D(tSrc, vUv + vec2(-1.0, -1.0) * uPx).rgb + texture2D(tSrc, vUv + vec2(1.0, -1.0) * uPx).rgb + texture2D(tSrc, vUv + vec2(-1.0, 1.0) * uPx).rgb + texture2D(tSrc, vUv + vec2(1.0, 1.0) * uPx).rgb;
  gl_FragColor = vec4(s / 16.0 * uGain, 1.0);
}`;

const RAY_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tDepth; uniform sampler2D tColor; uniform vec2 uSunUv; uniform float uAspect; uniform vec3 uTint;
void main() {
  vec2 dv = (uSunUv - vUv);
  float ang = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec2 st = dv / 26.0 * 0.92;
  vec2 q = vUv + st * ang;
  float w = 1.0, s = 0.0;
  for (int i = 0; i < 26; i++) {
    if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) {
      float sky = step(0.99999, texture2D(tDepth, q).x);
      vec2 e = (uSunUv - q) * vec2(uAspect, 1.0);
      s += sky * exp(-dot(e, e) * 9.0) * w;
    }
    w *= 0.955;
    q += st;
  }
  vec2 e0 = dv * vec2(uAspect, 1.0);
  gl_FragColor = vec4(uTint * s / 15.0 * exp(-dot(e0, e0) * 1.1), 1.0);
}`;

const FINAL_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor; uniform sampler2D tAO; uniform sampler2D tBloom; uniform sampler2D tRays;
uniform vec2 uSrc; uniform float uUp;
uniform float uAO; uniform float uBloom; uniform float uRays; uniform float uExposure; uniform float uNight; uniform float uDusk; uniform float uSat; uniform float uT;
vec3 RRTAndODTFit(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
vec3 aces(vec3 c) {
  const mat3 A = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 B = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  return clamp(B * RRTAndODTFit(A * (c / 0.6)), 0.0, 1.0);
}
// 작게 그린 장면을 또렷하게 키움 (Catmull-Rom, 둘레 색 범위로 묶어 테두리 번짐 방지)
vec3 enlarge() {
  vec2 p = vUv * uSrc, c1 = floor(p - 0.5) + 0.5, f = p - c1, px = 1.0 / uSrc;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 wm = w1 + w2, t0 = (c1 - 1.0) * px, tm = (c1 + w2 / wm) * px, t3 = (c1 + 2.0) * px;
  vec3 m = texture2D(tColor, tm).rgb;
  vec3 a = texture2D(tColor, vec2(tm.x, t0.y)).rgb, b = texture2D(tColor, vec2(t0.x, tm.y)).rgb;
  vec3 c = texture2D(tColor, vec2(t3.x, tm.y)).rgb, d = texture2D(tColor, vec2(tm.x, t3.y)).rgb;
  float ka = wm.x * w0.y, kb = w0.x * wm.y, kc = w3.x * wm.y, kd = wm.x * w3.y, km = wm.x * wm.y;
  vec3 s = (m * km + a * ka + b * kb + c * kc + d * kd) / (km + ka + kb + kc + kd);
  return clamp(s, min(m, min(min(a, b), min(c, d))), max(m, max(max(a, b), max(c, d))));
}
void main() {
  vec3 c = uUp > 0.5 ? enlarge() : texture2D(tColor, vUv).rgb;
  c = max(c, vec3(0.0));
  float ao = mix(1.0, texture2D(tAO, vUv).x, uAO);
  float l0 = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // 밝은 볕에서는 그늘을 덜 얹고, 그늘에는 푸른 하늘빛을 조금 남김
  ao = mix(ao, 1.0, smoothstep(0.55, 1.6, l0) * 0.7);
  c *= mix(vec3(0.86, 0.93, 1.06), vec3(1.0), ao) * ao;
  c += texture2D(tBloom, vUv).rgb * uBloom;
  c += texture2D(tRays, vUv).rgb * uRays;
  c *= uExposure;
  c = aces(c);
  // 색 보정: 어두운 곳은 푸르게, 밝은 곳은 따뜻하게
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 sh = mix(vec3(0.975, 1.0, 1.045), vec3(0.94, 0.98, 1.1), uNight);
  vec3 hi = mix(vec3(1.02, 1.005, 0.975), vec3(1.045, 1.0, 0.94), uDusk);
  c *= mix(sh, hi, smoothstep(0.08, 0.75, l));
  c = max(mix(vec3(l), c, uSat), vec3(0.0));
  // 완만한 S 곡선: 그늘을 살짝 눌러 또렷하게
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.16);
  vec2 q = vUv - 0.5;
  c *= 1.0 - dot(q, q) * 0.38;
  c = mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  // 하늘 띠 현상을 없애는 아주 옅은 떨림
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy + uT, vec2(0.06711056, 0.00583715)))) - 0.5;
  gl_FragColor = vec4(c + n / 255.0, 1.0);
}`;

function pass(frag: string, uniforms: Record<string, THREE.IUniform>, blending: THREE.Blending = THREE.NoBlending): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, blending, toneMapped: false, fog: false });
}

const LEVELS = 5;

export class PostFX {
  /** 해 방향 (빛줄기) */
  readonly sunDir = new THREE.Vector3(0, 1, 0);
  readonly rayTint = new THREE.Color(1, 0.85, 0.6);
  rays = 0.4;
  bloom = 0.55;
  ao = 0.85;
  night = 0;
  dusk = 0;
  saturation = 1.08;
  quality: FxQuality = 2;

  private scene: THREE.WebGLRenderTarget;
  private aoA: THREE.WebGLRenderTarget;
  private aoB: THREE.WebGLRenderTarget;
  private raysT: THREE.WebGLRenderTarget;
  private mips: THREE.WebGLRenderTarget[] = [];
  private readonly quad: THREE.Mesh;
  private readonly qs = new THREE.Scene();
  private readonly qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly white: THREE.DataTexture;
  private readonly black: THREE.DataTexture;
  private readonly mAO: THREE.ShaderMaterial;
  private readonly mBlur: THREE.ShaderMaterial;
  private readonly mDown: THREE.ShaderMaterial;
  private readonly mUp: THREE.ShaderMaterial;
  private readonly mRay: THREE.ShaderMaterial;
  private readonly mFinal: THREE.ShaderMaterial;
  /** 화면(출력) 크기와 그 안에서 장면을 그리는 크기 */
  private outW = 1;
  private outH = 1;
  private w = 1;
  private h = 1;
  private samples = 2;
  /** 장면을 그리는 해상도 비율 (1 = 화면 그대로) */
  scale = 1;
  private t = 0;
  private readonly v = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();

  constructor(private r: THREE.WebGLRenderer) {
    const mk = (linear = true): THREE.WebGLRenderTarget =>
      new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: linear ? THREE.LinearFilter : THREE.NearestFilter, magFilter: linear ? THREE.LinearFilter : THREE.NearestFilter });
    this.scene = this.makeScene(this.samples);
    const r8 = { format: THREE.RedFormat, type: THREE.UnsignedByteType, depthBuffer: false } as const;
    this.aoA = new THREE.WebGLRenderTarget(1, 1, r8);
    this.aoB = new THREE.WebGLRenderTarget(1, 1, r8);
    this.raysT = mk();
    for (let i = 0; i < LEVELS; i++) this.mips.push(mk());
    const px = (v: number): THREE.DataTexture => {
      const t = new THREE.DataTexture(new Uint8Array([v, v, v, 255]), 1, 1);
      t.needsUpdate = true;
      return t;
    };
    this.white = px(255);
    this.black = px(0);
    const U = <T>(value: T): THREE.IUniform<T> => ({ value });
    this.mAO = pass(AO_FRAG, { tDepth: U(null), uProjInv: U(new THREE.Matrix4()), uProj: U(new THREE.Vector2()), uNear: U(0.1), uFar: U(1000), uRes: U(new THREE.Vector2()) });
    this.mBlur = pass(AO_BLUR, { tAO: U(null), tDepth: U(null), uRes: U(new THREE.Vector2()), uNear: U(0.1), uFar: U(1000) });
    this.mDown = pass(DOWN_FRAG, { tSrc: U(null), uPx: U(new THREE.Vector2()), uFirst: U(0) });
    this.mUp = pass(UP_FRAG, { tSrc: U(null), uPx: U(new THREE.Vector2()), uGain: U(1) }, THREE.AdditiveBlending);
    this.mRay = pass(RAY_FRAG, { tDepth: U(null), tColor: U(null), uSunUv: U(new THREE.Vector2()), uAspect: U(1), uTint: U(this.rayTint) });
    this.mFinal = pass(FINAL_FRAG, {
      tColor: U(null), tAO: U(this.white), tBloom: U(this.black), tRays: U(this.black),
      uSrc: U(new THREE.Vector2(1, 1)), uUp: U(0),
      uAO: U(1), uBloom: U(0), uRays: U(0), uExposure: U(1), uNight: U(0), uDusk: U(0), uSat: U(1), uT: U(0),
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new THREE.Mesh(g, this.mFinal);
    this.quad.frustumCulled = false;
    this.qs.add(this.quad);
  }

  private makeScene(samples: number): THREE.WebGLRenderTarget {
    const depth = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    depth.minFilter = THREE.NearestFilter;
    depth.magFilter = THREE.NearestFilter;
    return new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples, depthBuffer: true, depthTexture: depth, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  }

  /** 그리기 단계 적용. fx: 2 = 전부, 1 = 그늘 없이 가볍게, 0 = 톤 매핑과 약한 번짐만 */
  apply(l: DrawLevel): void {
    this.quality = l.fx;
    if (l.samples === this.samples && l.scale === this.scale) return;
    this.scale = l.scale;
    if (l.samples !== this.samples) {
      this.samples = l.samples;
      this.scene.dispose();
      this.scene.depthTexture?.dispose();
      this.scene = this.makeScene(l.samples);
    }
    this.setSize(this.outW, this.outH);
  }

  /** 화면의 실제 픽셀 크기 */
  setSize(outW: number, outH: number): void {
    this.outW = outW = Math.max(2, Math.floor(outW));
    this.outH = outH = Math.max(2, Math.floor(outH));
    const w = (this.w = Math.max(2, Math.round(outW * this.scale)));
    const h = (this.h = Math.max(2, Math.round(outH * this.scale)));
    (this.mFinal.uniforms.uSrc.value as THREE.Vector2).set(w, h);
    this.mFinal.uniforms.uUp.value = w < outW ? 1 : 0;
    this.scene.setSize(w, h);
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    this.aoA.setSize(hw, hh);
    this.aoB.setSize(hw, hh);
    this.raysT.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2));
    this.mips.forEach((m, i) => m.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
  }

  /** 장면에 새로 놓을 것의 셰이더만 뒤에서 만듦 */
  compileFor(obj: THREE.Object3D, scene: THREE.Scene, cam: THREE.PerspectiveCamera): Promise<unknown> {
    const r = this.r;
    const was = r.getRenderTarget();
    r.setRenderTarget(this.scene);
    const job = r.compileAsync(obj, cam, scene);
    r.setRenderTarget(was);
    return job;
  }

  /** 장면과 후처리에 쓰이는 셰이더를 한꺼번에 맡기고, 모두 준비되면 끝남 */
  async compile(scene: THREE.Scene, cam: THREE.PerspectiveCamera): Promise<void> {
    const r = this.r;
    r.setRenderTarget(this.scene);
    const jobs: Promise<unknown>[] = [r.compileAsync(scene, cam)];
    const passes: [THREE.ShaderMaterial, THREE.WebGLRenderTarget | null][] = [
      [this.mAO, this.aoA], [this.mBlur, this.aoB], [this.mDown, this.mips[0]], [this.mUp, this.mips[0]], [this.mRay, this.raysT], [this.mFinal, null],
    ];
    for (const [m, t] of passes) {
      this.quad.material = m;
      r.setRenderTarget(t);
      jobs.push(r.compileAsync(this.qs, this.qc));
    }
    r.setRenderTarget(null);
    await Promise.all(jobs);
  }

  private run(m: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = m;
    this.r.setRenderTarget(target);
    this.r.render(this.qs, this.qc);
  }

  render(scene: THREE.Scene, cam: THREE.PerspectiveCamera): void {
    const r = this.r;
    this.t = (this.t + 1) % 64;
    r.setRenderTarget(this.scene);
    r.render(scene, cam);
    const auto = r.autoClear;
    const shadowAuto = r.shadowMap.autoUpdate;
    r.autoClear = false;
    r.shadowMap.autoUpdate = false;
    const depth = this.scene.depthTexture;
    const color = this.scene.texture;
    const f = this.mFinal.uniforms;

    // 1. 구석 그늘
    const useAO = this.quality === 2 && this.ao > 0.01;
    if (useAO) {
      const u = this.mAO.uniforms;
      const e = cam.projectionMatrix.elements;
      u.tDepth.value = depth;
      (u.uProj.value as THREE.Vector2).set(e[0], e[5]);
      u.uNear.value = cam.near;
      u.uFar.value = cam.far;
      (u.uRes.value as THREE.Vector2).set(this.aoA.width, this.aoA.height);
      this.run(this.mAO, this.aoA);
      const b = this.mBlur.uniforms;
      b.tAO.value = this.aoA.texture;
      b.tDepth.value = depth;
      b.uNear.value = cam.near;
      b.uFar.value = cam.far;
      (b.uRes.value as THREE.Vector2).set(this.aoA.width, this.aoA.height);
      this.run(this.mBlur, this.aoB);
    }
    f.tAO.value = useAO ? this.aoB.texture : this.white;
    f.uAO.value = useAO ? this.ao : 0;

    // 2. 번짐
    const n = this.quality === 0 ? 3 : LEVELS;
    let src = color;
    let sw = this.w, sh = this.h;
    for (let i = 0; i < n; i++) {
      const u = this.mDown.uniforms;
      u.tSrc.value = src;
      (u.uPx.value as THREE.Vector2).set(1 / sw, 1 / sh);
      u.uFirst.value = i === 0 ? 1 : 0;
      this.run(this.mDown, this.mips[i]);
      src = this.mips[i].texture;
      sw = this.mips[i].width;
      sh = this.mips[i].height;
    }
    for (let i = n - 1; i > 0; i--) {
      const u = this.mUp.uniforms;
      u.tSrc.value = this.mips[i].texture;
      (u.uPx.value as THREE.Vector2).set(1 / this.mips[i].width, 1 / this.mips[i].height);
      u.uGain.value = 0.85;
      this.run(this.mUp, this.mips[i - 1]);
    }
    f.tBloom.value = this.mips[0].texture;
    f.uBloom.value = this.bloom / (n * 0.6);

    // 3. 빛줄기 (해가 앞쪽에 있을 때만)
    let ray = 0;
    if (this.quality > 0 && this.rays > 0.01) {
      cam.getWorldDirection(this.fwd);
      const facing = this.fwd.dot(this.sunDir);
      if (facing > 0.15 && this.sunDir.y > -0.12) {
        this.v.copy(this.sunDir).multiplyScalar(500).add(cam.position).project(cam);
        const u = this.mRay.uniforms;
        (u.uSunUv.value as THREE.Vector2).set(this.v.x * 0.5 + 0.5, this.v.y * 0.5 + 0.5);
        u.uAspect.value = this.w / this.h;
        u.tDepth.value = depth;
        this.run(this.mRay, this.raysT);
        ray = this.rays * Math.min(1, (facing - 0.15) / 0.35);
      }
    }
    f.tRays.value = ray > 0 ? this.raysT.texture : this.black;
    f.uRays.value = ray;

    // 4. 마무리
    f.tColor.value = color;
    f.uExposure.value = r.toneMappingExposure;
    f.uNight.value = this.night;
    f.uDusk.value = this.dusk;
    f.uSat.value = this.saturation;
    f.uT.value = this.t;
    this.run(this.mFinal, null);
    r.autoClear = auto;
    r.shadowMap.autoUpdate = shadowAuto;
  }
}
