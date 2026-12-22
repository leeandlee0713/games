import * as THREE from 'three';

/**
 * 강·호수·바다 물 표면.
 *  - 결: 크기가 다른 물결 다섯 겹이 제각기 흘러 법선을 만듦 (멀수록 잔결은 가라앉음)
 *  - 빛: 비스듬히 볼수록 하늘빛을 비추고(노을이면 노을빛), 해·달 쪽으로는 윤슬이 반짝임
 *  - 물가: 얕을수록 바닥이 비치고, 가장자리에는 잔물결 거품
 * 지오메트리에 aDepth(수심 m) 속성이 있어야 합니다.
 */
export interface WaterOpts {
  /** 물결 세기 (개울 0.5 · 강 1 · 바다 1.7) */
  wave?: number;
  /** 깊은 곳 물빛 */
  deep: string;
  /** 얕은 곳 물빛 */
  shallow: string;
  /** 흐르는 쪽 (m/s, 세계 xz) */
  flow?: [number, number];
  sea?: boolean;
}

const VERT_PARS = 'attribute float aDepth;\nvarying float vDp;\nvarying vec3 vWp;\n';
const FRAG_PARS = /* glsl */ `
varying float vDp;
varying vec3 vWp;
uniform vec3 uWDeep; uniform vec3 uWShal;
uniform vec4 uWk; // x 물결 세기 · y 얼음 · zw 흐름
uniform float uWSea;
float jpWh(vec2 p) { p = fract(p * vec2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
vec3 jpWn(vec2 p) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float a = jpWh(i), b = jpWh(i + vec2(1.0, 0.0)), c = jpWh(i + vec2(0.0, 1.0)), d = jpWh(i + vec2(1.0, 1.0));
  float k1 = b - a, k2 = c - a, k4 = a - b - c + d;
  return vec3(a + k1 * u.x + k2 * u.y + k4 * u.x * u.y, du * vec2(k1 + k4 * u.y, k2 + k4 * u.x));
}
vec2 jpWaveGrad(vec2 p, float t, float dist) {
  vec2 g = vec2(0.0);
  mat2 m = mat2(1.0, 0.0, 0.0, 1.0);
  float fr = 0.16, am = 0.17;
  for (int i = 0; i < 5; i++) {
    float fade = exp(-dist * fr * 0.010);
    vec3 n = jpWn(m * (p * vec2(1.0, 1.25)) * fr + t * vec2(0.23, 0.31) * sqrt(fr) * 1.6 + float(i) * 7.3);
    g += (n.yz * m) * fr * am * fade;
    m = mat2(0.8, 0.6, -0.6, 0.8) * m;
    fr *= 2.35;
    am *= 0.43;
  }
  return g;
}
`;
const BODY = /* glsl */ `
  float jpDist = length(vViewPosition);
  float jpT = uJpTime.x;
  vec2 jpP = vWp.xz - uWk.zw * jpT;
  float jpIce = uWk.y;
  vec2 jpGr = jpWaveGrad(jpP, jpT, jpDist) * uWk.x * (0.75 + uJpTime.y * 0.7 + uJpTime.z * 1.6) * (1.0 - jpIce);
  vec3 jpWN = normalize(vec3(-jpGr.x, 1.0, -jpGr.y));
  vec3 jpV = normalize(cameraPosition - vWp);
  float jpF = 0.02 + 0.98 * pow(1.0 - clamp(dot(jpWN, jpV), 0.0, 1.0), 5.0);
  jpF *= 0.92 * (1.0 - jpIce * 0.7);
  float jpD = max(vDp, 0.0);
  float jpN0 = jpWn(jpP * 0.9).x, jpN1 = jpWn(jpP * 3.1 + jpT * 0.35).x;
  float jpClear = exp(-jpD * 0.85);
  vec3 jpBodyC = mix(uWDeep, uWShal, jpClear);
  // 물가 거품: 얕은 띠를 따라 밀려왔다 물러남
  float jpEdge = jpD + (jpN0 - 0.5) * 0.22;
  float jpFoam = (1.0 - smoothstep(0.02, 0.22, jpEdge)) * smoothstep(0.35, 0.7, jpN1) * 0.55;
  if (uWSea > 0.5) {
    float lap = sin(jpEdge * 5.0 + jpT * 0.9 + jpN0 * 5.0);
    jpFoam = max(jpFoam, smoothstep(0.72, 0.98, lap) * (1.0 - smoothstep(0.5, 1.7, jpD)) * smoothstep(0.3, 0.65, jpN1) * 0.9);
  }
  jpFoam *= 1.0 - jpIce;
  if (jpIce < 0.5) diffuseColor.rgb = mix(jpBodyC, vec3(0.8), jpFoam);
  float jpA = mix(1.0 - jpClear * 0.86, opacity, jpIce);
  jpA *= mix(smoothstep(-0.02, 0.10, vDp), 1.0, jpIce);
`;
const OUT = /* glsl */ `
  if (jpIce < 0.5) {
    vec3 jpR = reflect(-jpV, jpWN);
    jpR.y = abs(jpR.y) + 0.02;
    jpR = normalize(jpR);
#ifdef USE_FOG
    vec3 jpSk = jpSky(jpR);
#else
    vec3 jpSk = vec3(0.6, 0.7, 0.8);
#endif
    // 물에 비친 뭉게구름
    float jpCl = smoothstep(0.5, 0.78, jpWn(jpR.xz / (jpR.y + 0.16) * 1.4 + jpT * 0.004).x) * (1.0 - uSkK.w);
    jpSk = mix(jpSk, uSkHor * 1.12 + uSkGlowB * uSkK.x * 0.25, jpCl * 0.35);
    outgoingLight = mix(outgoingLight - reflectedLight.directSpecular, jpSk, jpF * (1.0 - jpFoam)) + reflectedLight.directSpecular * 1.35;
    float jpSp = clamp(dot(reflectedLight.directSpecular, vec3(0.33)), 0.0, 1.0);
    diffuseColor.a = clamp(max(max(jpA, jpF), max(jpFoam, jpSp)) * smoothstep(-0.02, 0.06, vDp), 0.0, 1.0);
  } else diffuseColor.a = jpA;
`;

export function makeWater(o: WaterOpts): THREE.MeshStandardMaterial {
  const deep = new THREE.Color(o.deep), shallow = new THREE.Color(o.shallow);
  const m = new THREE.MeshStandardMaterial({ color: deep.clone(), roughness: 0.14, metalness: 0, transparent: true, opacity: 0.92, depthWrite: false });
  const u = {
    uWDeep: { value: deep }, uWShal: { value: shallow },
    uWk: { value: new THREE.Vector4(o.wave ?? 1, 0, o.flow?.[0] ?? 0, o.flow?.[1] ?? 0) },
    uWSea: { value: o.sea ? 1 : 0 },
  };
  m.userData.water = u;
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDp = aDepth;\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', `${FRAG_PARS}\nvoid main() {`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${BODY}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(clamp(0.1 + jpDist * 0.0007, 0.1, 0.34), roughness, jpIce);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize((viewMatrix * vec4(jpWN, 0.0)).xyz);')
      .replace('#include <opaque_fragment>', `${OUT}\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'jpWater';
  return m;
}

/** 수심 속성 */
export function setDepth(g: THREE.BufferGeometry, depth: (x: number, y: number, z: number) => number): void {
  const p = g.getAttribute('position');
  const d = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) d[i] = depth(p.getX(i), p.getY(i), p.getZ(i));
  g.setAttribute('aDepth', new THREE.BufferAttribute(d, 1));
}
