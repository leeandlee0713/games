import * as THREE from 'three';
import { DITHER, ENV, HASH } from '../engine/glsl.js';
import { env } from '../world/Env.js';

export const BONES = 18;

const VERT = (o) => /* glsl */ `
attribute vec4 aNor;
attribute vec4 aReg;
attribute vec4 aExt;
uniform vec2 uSnap;
uniform float uTime;
${o.bones ? `uniform mat4 uBone[${BONES}];` : ''}
${o.inst ? 'attribute vec4 aI;\nattribute vec4 aK;\nuniform vec3 uEye;' : ''}
varying vec3 vW;
varying vec3 vN;
varying vec2 vT;
flat varying vec4 vReg;
flat varying float vLayer;
varying float vShade;
varying float vGlow;
varying float vSnow;
void main() {
  vec4 p = vec4(position, 1.0);
  vec3 n = aNor.xyz;
  ${o.bones ? `mat4 b = uBone[int(aExt.y + 0.5)];
  p = b * p;
  n = mat3(b) * n;
  vSnow = 0.0;` : 'vSnow = aExt.y / 255.0;'}
  ${o.inst ? `
  float cy = cos(aK.x), sy = sin(aK.x);
  p.xyz = vec3(p.x * cy + p.z * sy, p.y * aK.y, p.z * cy - p.x * sy) * aI.w + aI.xyz;
  n = vec3(n.x * cy + n.z * sy, n.y, n.z * cy - n.x * sy);
  if (aK.w > 0.0 && distance(aI.xyz, uEye) > aK.w) p.xyz = aI.xyz;` : ''}
  vec4 w = modelMatrix * p;
  ${o.bones ? '' : `
  float sw = aExt.w / 255.0;
  if (sw > 0.0) {
    float g = sin(uTime * 2.1 + w.x * 0.35 + w.z * 0.22) * 0.6 + sin(uTime * 5.7 + w.x * 0.9 - w.y * 1.3) * 0.4;
    w.xyz += vec3(0.62, 0.1, 0.34) * (g + 0.55) * sw * 0.5${o.inst ? ' * min(1.0, aI.w * 0.1)' : ''};
  }`}
  vW = w.xyz;
  vN = mat3(modelMatrix) * n;
  vT = uv;
  vReg = aReg * 2.0;
  vLayer = aExt.x;
  vShade = aExt.z / 128.0 ${o.inst ? '* aK.z' : ''};
  vGlow = aNor.w * 1.27;
  vec4 c = projectionMatrix * viewMatrix * w;
  // 꼭짓점이 도트에 맞물려 움직인다
  if (uSnap.x > 0.0 && c.w > 0.4) c.xy = floor(c.xy / c.w * uSnap + 0.5) / uSnap * c.w;
  gl_Position = c;
}`;

const FRAG = (o) => /* glsl */ `
${DITHER}
${HASH}
${ENV}
uniform highp sampler2DArray tKit;
uniform float uSnowOn;
uniform vec3 uRim;
uniform float uOwn;
varying vec3 vW;
varying vec3 vN;
varying vec2 vT;
flat varying vec4 vReg;
flat varying float vLayer;
varying float vShade;
varying float vGlow;
varying float vSnow;
void main() {
  vec2 f = clamp(fract(vT) * vReg.zw, vec2(0.02), vReg.zw - 0.02);
  vec4 t = textureGrad(tKit, vec3((vReg.xy + f) / 128.0, vLayer), dFdx(vT) * vReg.zw / 128.0, dFdy(vT) * vReg.zw / 128.0);
  if (t.a < 0.5) discard;
  vec3 V = uEye - vW;
  float dist = length(V);
  V /= dist;
  vec3 N = normalize(vN);
  ${o.both ? 'if (!gl_FrontFacing) N = -N;' : ''}
  vec3 al = pow(t.rgb, vec3(2.2)) * vShade * vShade;
  ${o.bones ? '' : `
  // 지붕과 난간에 쌓인 눈
  vec2 tx = floor(f) + floor(vT) * 64.0;
  float sn = smoothstep(0.42, 0.62, N.y + (h21(floor(tx * 0.5) + vLayer) - 0.5) * 0.34 + (vSnow - 0.6)) * step(0.02, vSnow);
  al = mix(al, vec3(0.74, 0.80, 0.90) * (0.86 + 0.18 * h21(tx + 3.0)), sn);`}
  float vis = sunHill(vW + N * 0.4) * sunCloud(vW) * sunMan(vW + N * 0.06);
  float nl = max(dot(N, uLDir), 0.0);
  ${o.bones ? 'float wrap = clamp((dot(N, uLDir) + 0.3) / 1.3, 0.0, 1.0); nl = mix(nl, wrap * wrap, 0.5);' : ''}
  vec3 L = uLCol * nl * vis + ambient(N) * (0.72 + 0.28 * clamp(N.y + 0.6, 0.0, 1.0));
  // 눈밭이 아래에서 되비추는 빛
  L += (uLCol * max(uLDir.y, 0.0) * vis * 0.5 + uAmbUp * 0.35) * max(-N.y + 0.25, 0.0) * 0.6;
  L += lamps(vW, N);
  ${o.thin ? '// 얇은 천은 뒤에서 드는 볕에 제 빛깔로 비친다\n  L += uLCol * vis * max(dot(-N, uLDir), 0.0) * 0.85;' : ''}
  vec3 c = al * L;
  // 해를 등진 윤곽
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * max(dot(-V, uLDir), 0.0);
  c += uLCol * rim * vis * 0.32 * uRim;
  c += al * vGlow * vec3(3.2, 1.9, 0.9);
  gl_FragColor = vec4(c, uOwn > 0.5 ? -dist : dist);
}`;

/** 점 격자. 화면 크기가 바뀌면 함께 바뀐다 */
export const snap = { value: new THREE.Vector2(360, 225) };

export function solid(kit, o = {}) {
  const uniforms = { ...env.uniforms, tKit: kit.uniform, uSnap: o.snap === false ? { value: new THREE.Vector2() } : snap, uSnowOn: { value: 1 }, uRim: { value: new THREE.Vector3(1, 1, 1) }, uOwn: { value: o.own ? 1 : 0 } };
  if (o.bones) uniforms.uBone = { value: o.bones };
  return new THREE.ShaderMaterial({ vertexShader: VERT(o), fragmentShader: FRAG(o), uniforms, side: o.both ? THREE.DoubleSide : THREE.FrontSide });
}

/** 사람 그림자를 뜨는 재질 */
export function shade(kit, bones, inst = false) {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute vec4 aReg;
      attribute vec4 aExt;
      ${bones ? `uniform mat4 uBone[${BONES}];` : ''}
      ${inst ? 'attribute vec4 aI;\nattribute vec4 aK;' : ''}
      varying vec2 vT;
      flat varying vec4 vReg;
      flat varying float vLayer;
      void main() {
        vec4 p = ${bones ? 'uBone[int(aExt.y + 0.5)] * ' : ''}vec4(position, 1.0);
        ${inst ? 'float cy = cos(aK.x), sy = sin(aK.x); p.xyz = vec3(p.x * cy + p.z * sy, p.y * aK.y, p.z * cy - p.x * sy) * aI.w + aI.xyz;' : ''}
        vT = uv;
        vReg = aReg * 2.0;
        vLayer = aExt.x;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * p;
      }`,
    fragmentShader: /* glsl */ `
      uniform highp sampler2DArray tKit;
      varying vec2 vT;
      flat varying vec4 vReg;
      flat varying float vLayer;
      void main() {
        if (textureLod(tKit, vec3((vReg.xy + fract(vT) * vReg.zw) / 128.0, vLayer), 0.0).a < 0.5) discard;
        gl_FragColor = vec4(gl_FragCoord.z, 0.0, 0.0, 1.0);
      }`,
    uniforms: { tKit: kit.uniform, ...(bones ? { uBone: { value: bones } } : {}) },
    side: THREE.DoubleSide,
  });
}
