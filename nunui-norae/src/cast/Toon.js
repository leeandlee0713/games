import * as THREE from 'three';
import { MATS, SKIN } from './toon.glsl.js';

/** 모든 인물이 함께 쓰는 빛. 색은 화면에 보이는 값이다 */
export const light = {
  uL: { value: new THREE.Vector3(0.5, 0.6, 0.6).normalize() },
  uLit: { value: new THREE.Vector3(1, 1, 1) },
  uDim: { value: new THREE.Vector3(1, 1, 1) },
  uRimC: { value: new THREE.Vector3(1, 1, 1) },
  uEye: { value: new THREE.Vector3() },
  /** 1m 앞에서 1m 가 차지하는 점 수 */
  uNear: { value: 1 },
  tPre: { value: null },
  uPx: { value: new THREE.Vector2(1, 1) },
  uTime: { value: 0 },
};

/** 게임 화면에서만 쓰는 값: 인물마다 잰 빛, 세상 그림과의 앞뒤 */
export const stage = {
  on: false,
  uniforms: {
    tProbe: { value: null },
    tScene: { value: null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uSS: { value: 1 },
    uBarrel: { value: 0 },
    uHold: { value: new THREE.Matrix4() },
  },
};

/** 꼭짓점마다 햇빛과 등불, 안개를 읽는다 */
const AIR_V = /* glsl */ `
varying vec3 vLamp;
varying vec4 vAir;
varying float vSun;
uniform float uSunK;
#ifdef HOLD
uniform mat4 uHold;
#endif
#ifdef GAME
uniform highp sampler2D tProbe;
uniform float uRow;
uniform vec4 uRoot;
vec4 probe(int o, float t) {
  int i = int(t);
  ivec2 c = ivec2(o + i, int(uRow + 0.5));
  return mix(texelFetch(tProbe, c, 0), texelFetch(tProbe, c + ivec2(1, 0), 0), t - float(i));
}
#endif
void air(vec3 w) {
  #ifdef GAME
  float t = clamp(((w.y - uRoot.y) / uRoot.w - 0.08) / 0.30, 0.0, 2.999);
  vec4 a = probe(0, t);
  vLamp = a.rgb;
  vSun = mix(1.0, a.a, uSunK);
  vAir = probe(4, t);
  #else
  vLamp = vec3(0.0);
  vSun = 1.0;
  vAir = vec4(0.0, 0.0, 0.0, 1.0);
  #endif
}
vec4 place(vec4 w) {
  #ifdef HOLD
  // 눈앞의 두 손은 따로 정한 화각으로, 늘 맨 앞에 그린다
  vec4 c = uHold * viewMatrix * w;
  c.z = (c.z + c.w) * 0.02 - c.w;
  return c;
  #else
  return projectionMatrix * viewMatrix * w;
  #endif
}
`;

const AIR_F = /* glsl */ `
varying vec3 vLamp;
varying vec4 vAir;
vec3 airy(vec3 c, vec3 b) {
  // 환한 데서는 등불이 덜 보이고, 넘치는 빛은 빛깔을 지킨 채 눌러 살빛이 누렇게 뜨지 않게 한다
  c = sqrt(c * c + b * b * vLamp * (1.0 - 0.72 * dot(c, vec3(0.3, 0.59, 0.11))));
  c /= max(max(c.r, max(c.g, c.b)), 1.0);
  return c * vAir.a + vAir.rgb;
}
#if defined(GAME) && !defined(HOLD)
uniform highp sampler2D tScene;
uniform vec2 uRes;
uniform float uSS;
uniform float uBarrel;
/** 이 점에 보이는 세상이 인물보다 앞에 있으면 가려진다. 세상은 도트 한 칸씩 가린다 */
bool hid(float d) {
  vec2 c = gl_FragCoord.xy * uPx * 2.0 - 1.0;
  vec2 q = c;
  for (int i = 0; i < 3; i++) q = c * (1.0 + uBarrel) / (1.0 + uBarrel * dot(q, q) * 0.5);
  vec2 e = (floor((q * 0.5 + 0.5) * uRes) + 0.5) / uRes * 2.0 - 1.0;
  vec2 uv = e * (1.0 + uBarrel * dot(e, e) * 0.5) / (1.0 + uBarrel) * 0.5 + 0.5;
  float o = uSS > 1.5 ? 0.5 : 0.0;
  float a = texelFetch(tScene, clamp(ivec2(floor(uv * uRes * uSS - o)), ivec2(0), ivec2(uRes * uSS) - 1), 0).a;
  return a > 0.0005 && d > a * 1.002 + 0.035;
}
#else
bool hid(float d) { return false; }
#endif
`;

const common = (o) => ({ NB: o.bones, ...(o.shut ? { SHUT: 1 } : {}), ...(o.mo ?? {}), ...(o.slots ? { SLOTS: 1 } : {}), ...(stage.on ? { GAME: 1 } : {}), ...(o.hold ? { HOLD: 1 } : {}) });
const extra = () => (stage.on ? stage.uniforms : {});

export function toon(o) {
  return new THREE.ShaderMaterial({
    defines: common(o),
    uniforms: { uFurSh: { value: new THREE.Vector3(0.76, 0.69, 0.79) }, ...light, ...extra(), ...o.uniforms },
    side: THREE.FrontSide,
    vertexShader: /* glsl */ `
      ${SKIN}
      ${MATS}
      ${AIR_V}
      uniform vec3 uEye;
      uniform vec3 uGaze;
      varying vec3 vN;
      varying vec3 vW;
      varying vec2 vU;
      varying float vAO;
      flat varying int vM;
      flat varying int vS;
      void main() {
        bones();
        vM = int(aX.x * 255.0 + 0.5);
        vS = int(aX.y * 255.0 + 0.5);
        vec3 p = body();
        if (vM == M_IRIS) p += vec3(dot(B0.xy, uGaze.xy), dot(B1.xy, uGaze.xy), dot(B2.xy, uGaze.xy));
        vec4 w = modelMatrix * vec4(p, 1.0);
        vW = w.xyz;
        vN = mat3(modelMatrix) * turn(oct(aN.xy));
        vU = aU;
        vAO = aX.z;
        air(w.xyz);
        gl_Position = place(w);
        // 눈썹과 속눈썹은 앞머리 위로 비친다
        if (vM == M_BROW) gl_Position.z -= 0.0016 * gl_Position.w / max(gl_Position.w, 0.4);
      }`,
    fragmentShader: /* glsl */ `
      ${MATS}
      uniform vec2 uPx;
      ${AIR_F}
      uniform sampler2D tAlb;
      uniform sampler2D tMsk;
      uniform sampler2D tFace;
      uniform sampler2D tPre;
      uniform vec3 uL, uLit, uDim, uRimC, uEye;
      uniform vec4 uFaceRect;
      uniform vec4 uHeadL;
      uniform vec3 uUp;
      uniform float uNear;
      uniform float uRim;
      uniform vec3 uFurSh;
      #ifdef SLOTS
      uniform vec3 uPal[SLOTS_N];
      #endif
      varying vec3 vN;
      varying vec3 vW;
      varying vec2 vU;
      varying float vAO;
      varying float vSun;
      flat varying int vM;
      flat varying int vS;
      float lum(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
      vec3 sat(vec3 c, float k) { return max(mix(vec3(lum(c)), c, k), 0.0); }
      void main() {
        vec3 E = uEye - vW;
        float dist = length(E);
        if (hid(dist)) discard;
        vec3 V = E / dist;
        vec4 alb = texture2D(tAlb, vU);
        vec3 base = alb.rgb;
        vec3 msk = texture2D(tMsk, vU).rgb;
        #ifdef SLOTS
        if (vS > 0) base = clamp(base * 1.25, 0.0, 1.0) * mix(uPal[vS * 2], uPal[vS * 2 + 1], alb.a);
        #endif
        vec3 N = normalize(vN);
        if (!gl_FrontFacing) N = -N;
        float nl = dot(N, uL);
        float occ = clamp(vAO * msk.g * 2.0, 0.0, 1.0);
        vec3 col;
        float lit;
        vec2 sc = gl_FragCoord.xy * uPx;
        if (vM == M_IRIS || vM == M_WHITE || vM == M_LASH || vM == M_BROW) {
          lit = vSun * 0.55 + 0.45;
          col = base * mix(vM == M_WHITE ? vec3(0.86, 0.80, 0.86) : vec3(0.90, 0.85, 0.90), vec3(1.0), lit);
          col *= mix(uDim, uLit, vM == M_LASH || vM == M_BROW ? lit : max(lit, 0.6));
          gl_FragColor = vec4(airy(col, base), 1.0);
          return;
        }
        // 재질마다 그늘의 빛깔이 다르다
        vec3 sh = vec3(0.70, 0.64, 0.75);
        float w = 0.022;
        if (vM == M_SKIN || vM == M_FACE) { sh = vec3(0.945, 0.785, 0.748); w = vM == M_FACE ? 0.018 : 0.026; }
        else if (vM == M_HAIR) sh = vec3(0.64, 0.56, 0.70);
        else if (vM == M_LEATHER) sh = vec3(0.64, 0.54, 0.62);
        else if (vM == M_METAL) sh = vec3(0.70, 0.56, 0.56);
        else if (vM == M_FUR) sh = uFurSh;
        float x = nl * 0.5 + 0.5;
        if (vM == M_FACE) {
          vec2 f = (vU - uFaceRect.xy) / uFaceRect.zw;
          float t = texture2D(tFace, vec2(uHeadL.x < 0.0 ? 1.0 - f.x : f.x, f.y)).r;
          float a = acos(clamp(uHeadL.z, -1.0, 1.0)) / 3.14159;
          x = 0.5 + (t - a) * 2.2;
          // 얼굴 옆은 뒤통수와 이어지도록 거죽이 향한 쪽의 빛으로 차차 바꾼다
          float si = max(smoothstep(0.35, 0.42, abs(f.x - 0.5)), smoothstep(0.045, 0.015, f.y));
          x = mix(x, nl * 0.5 + 0.5 + (occ - 1.0) * 0.62, si);
          x = min(x, 0.5 + (occ - 0.52) * 1.1 + si * 2.0);
          // 앞머리가 이마에 드리우는 또렷한 그늘
          vec3 lv = (viewMatrix * vec4(uL, 0.0)).xyz;
          vec2 sd = normalize(lv.xy + vec2(0.0, 0.75)) * 0.0088 * uNear / max(dist, 0.25) * uPx;
          vec4 h = texture2D(tPre, sc + sd);
          if (h.y > 0.75 && h.y < 1.25 && h.x < dist + 0.03) x = min(x, 0.40);
        } else {
          x += (occ - 1.0) * (vM == M_SKIN ? 0.62 : 0.50);
        }
        float fw = max(fwidth(x), 0.004);
        lit = smoothstep(0.5 - max(w, fw), 0.5 + max(w, fw), x) * vSun;
        float deep = (vM == M_FACE || vM == M_SKIN ? 0.0 : smoothstep(0.34, 0.24, x) * 0.5) + smoothstep(0.42, 0.15, occ) * 0.5;
        vec3 dark = base * sh;
        // 그늘진 얼굴에도 콧등에는 빛이 한 줄기 남는다
        if (vM == M_FACE) dark = mix(dark, base * vec3(0.99, 0.93, 0.91), msk.b * 0.72);
        dark = sat(dark, vM == M_SKIN || vM == M_FACE ? 0.96 : 1.12);
        dark *= mix(vec3(1.0), vM == M_SKIN || vM == M_FACE ? vec3(0.93, 0.83, 0.82) : vec3(0.80, 0.76, 0.84), deep);
        vec3 lite = base;
        // 빛과 그늘이 만나는 좁은 띠는 더 붉고 진하다
        float edge = smoothstep(0.5 - w * 2.0, 0.5, x) * smoothstep(0.5 + w * 5.0, 0.5 + w, x);
        vec3 band = vM == M_SKIN || vM == M_FACE ? vec3(1.0, 0.885, 0.84) : vec3(0.97, 0.92, 0.95);
        lite = mix(lite, sat(base * band, 1.12), edge * (vM == M_FACE ? 0.22 : 0.7));
        col = mix(dark, lite, lit);
        vec3 H = normalize(V + uL);
        float nv = max(dot(N, V), 0.0);
        vec3 nvw = (viewMatrix * vec4(N, 0.0)).xyz;
        if (vM == M_METAL || (msk.r > 0.75 && vM != M_HAIR)) {
          // 쇠붙이는 둘레 풍경이 비친 듯 띠가 진다
          float b = nvw.y * 0.75 + nvw.x * 0.45 + (uL.x * N.x + uL.y * N.y) * 0.35;
          float k = 0.50 + 0.28 * smoothstep(-0.55, 0.05, b) + 0.26 * smoothstep(0.26, 0.40, b) - 0.22 * smoothstep(0.64, 0.76, b);
          vec3 mc = sat(base * k, 1.06);
          mc = mix(mc, min(base * 1.12 + vec3(0.13, 0.12, 0.09), 1.0), smoothstep(0.42, 0.47, b) * smoothstep(0.62, 0.56, b) * 0.80);
          mc += pow(max(dot(N, H), 0.0), 70.0) * 0.45 * lit;
          col = mix(mc * sh, mc, 0.40 + 0.60 * lit) * mix(0.72, 1.0, occ);
        } else if (vM == M_HAIR) {
          // 머리 둘레를 도는 윤기 띠. 가닥마다 끊기고 톱니처럼 갈라진다
          vec3 up = normalize(uUp + V * 0.95 + uL * 0.30);
          float r = dot(N, up) + (msk.b - 0.5) * 0.16;
          float g = smoothstep(0.900, 0.925, r);
          col += min((base * 0.62 + vec3(0.035, 0.028, 0.038)) * g * msk.r * mix(0.12, 0.62, lit) * smoothstep(0.40, 0.75, occ), vec3(0.17));
        } else if (vM == M_LEATHER || msk.r > 0.3) {
          float s = smoothstep(0.93, 0.955, dot(N, H)) * 0.55 + smoothstep(0.80, 0.95, dot(N, H)) * 0.25;
          col += (base * 0.6 + 0.10) * s * lit * (vM == M_LEATHER ? 1.0 : msk.r);
        } else if (vM == M_SKIN) {
          col += vec3(0.05, 0.035, 0.03) * smoothstep(0.93, 0.97, dot(N, H)) * lit;
        }
        // 굵기가 고른 가장자리 빛
        if (uRim > 0.0) {
          vec2 nd = nvw.xy / max(length(nvw.xy), 0.001);
          float rw = clamp(0.0080 * uNear / max(dist, 0.25), 1.2, 14.0);
          vec4 q = texture2D(tPre, sc + nd * rw * uPx);
          float r = smoothstep(0.05, 0.16, q.x - dist) * smoothstep(0.30, 0.62, 1.0 - nv);
          float side = smoothstep(-0.25, 0.55, dot(N, normalize(uL + V * -0.15)));
          vec3 rc = (col * 0.75 + base * 0.35 + 0.10) * uRimC;
          if (vM == M_FACE || vM == M_SKIN) rc = min(col * vec3(1.05, 1.07, 1.08) + 0.012, 1.0);
          col = mix(col, rc, r * mix(0.20, 0.95, side * max(lit, 0.35)) * (vM == M_FACE ? 0.3 : 1.0) * uRim);
        }
        if (vM == M_GLOW) { col = base * 1.12; lit = 1.0; }
        // 살갗의 그늘은 눈밭의 푸른빛에 물들지 않고 따뜻하게 남는다
        vec3 dm = vM == M_SKIN || vM == M_FACE ? mix(uDim, uLit, mix(0.55, 0.82, vSun)) : uDim;
        col *= mix(dm, uLit, lit);
        if (vM == M_GLOW) col = max(col, base);
        gl_FragColor = vec4(airy(col, base), 1.0);
      }`,
  });
}

/** 바탕색을 짙게 한 가는 윤곽선. 뒤집힌 겉껍질을 조금 부풀려 그린다 */
export function outline(o) {
  return new THREE.ShaderMaterial({
    defines: common(o),
    uniforms: { ...light, ...extra(), ...o.uniforms },
    side: THREE.BackSide,
    vertexShader: /* glsl */ `
      ${SKIN}
      ${MATS}
      ${AIR_V}
      uniform vec3 uEye;
      uniform vec2 uPx;
      uniform float uLine;
      uniform float uNear;
      varying vec2 vU;
      varying vec3 vW;
      flat varying int vM;
      flat varying int vS;
      void main() {
        bones();
        vM = int(aX.x * 255.0 + 0.5);
        vS = int(aX.y * 255.0 + 0.5);
        vec4 w = modelMatrix * vec4(body(), 1.0);
        vec3 n = mat3(modelMatrix) * turn(oct(aN.zw));
        float d = length(w.xyz - uEye);
        vW = w.xyz;
        vU = aU;
        air(w.xyz);
        gl_Position = place(w);
        // 가까우면 굵어지지 않고, 멀면 화면 점 하나보다 가늘어지지 않는다
        float px = clamp(0.0019 * uNear / max(d, 0.3), 0.6, 3.0) * uLine * aX.w * 2.0;
        #ifdef HOLD
        vec3 nc = mat3(uHold) * (mat3(viewMatrix) * n);
        #else
        vec3 nc = mat3(projectionMatrix) * (mat3(viewMatrix) * n);
        #endif
        vec2 dir = nc.xy / max(length(nc.xy), 1e-4);
        gl_Position.xy += dir * px * uPx * 2.0 * gl_Position.w * step(0.004, aX.w);
        // 속의 겹친 주름에는 선이 끼지 않게 조금 물린다
        gl_Position.z += 0.0009 * step(0.004, aX.w);
        // 선이 없는 점은 제자리에서 끝 너머로 물려 잘려 나가게 한다
        if (aX.w < 0.004) gl_Position.z = gl_Position.w * 2.0;
      }`,
    fragmentShader: /* glsl */ `
      ${MATS}
      uniform vec2 uPx;
      ${AIR_F}
      uniform sampler2D tAlb;
      uniform vec3 uLit, uDim, uEye;
      #ifdef SLOTS
      uniform vec3 uPal[SLOTS_N];
      #endif
      varying vec2 vU;
      varying vec3 vW;
      varying float vSun;
      flat varying int vM;
      flat varying int vS;
      void main() {
        float d = length(vW - uEye);
        if (hid(d)) discard;
        vec3 b = texture2D(tAlb, vU, 2.5).rgb;
        #ifdef SLOTS
        if (vS > 0) b = clamp(b * 1.25, 0.0, 1.0) * uPal[vS * 2];
        #endif
        float l = dot(b, vec3(0.3, 0.59, 0.11));
        vec3 c = max(mix(vec3(l), b, 1.35), 0.0) * vec3(0.34, 0.27, 0.31);
        if (vM == M_SKIN || vM == M_FACE) c = vec3(0.60, 0.335, 0.300) * mix(vec3(1.0), b, 0.6);
        else if (vM == M_METAL) c = b * vec3(0.42, 0.29, 0.24);
        else if (vM == M_HAIR) c = b * vec3(0.42, 0.33, 0.40);
        else if (vM == M_FUR) c = b * vec3(0.56, 0.47, 0.54);
        c *= mix(uDim, uLit, 0.6 * vSun);
        gl_FragColor = vec4(airy(c, c * 0.6), 1.0);
      }`,
  });
}

/** 가장자리 빛과 머리카락 그늘에 쓰는 밑그림: 거리와 종류 */
export function under(o) {
  return new THREE.ShaderMaterial({
    defines: common(o),
    uniforms: { ...light, ...extra(), ...o.uniforms },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      ${SKIN}
      ${AIR_V}
      uniform vec3 uEye;
      varying float vD;
      flat varying float vK;
      void main() {
        bones();
        int m = int(aX.x * 255.0 + 0.5);
        vK = m == 2 ? 1.0 : m == 1 ? 2.0 : 0.0;
        vec4 w = modelMatrix * vec4(body(), 1.0);
        vD = length(w.xyz - uEye);
        gl_Position = place(w);
      }`,
    fragmentShader: /* glsl */ `
      varying float vD;
      flat varying float vK;
      void main() { gl_FragColor = vec4(vD, vK, 0.0, 1.0); }`,
  });
}

/** 땅에 지는 그림자를 뜨는 재질 */
export function caster(o) {
  return new THREE.ShaderMaterial({
    defines: { NB: o.bones, ...(o.shut ? { SHUT: 1 } : {}) },
    uniforms: o.uniforms,
    side: THREE.DoubleSide,
    vertexShader: `${SKIN}\nvoid main() { bones(); gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(body(), 1.0); }`,
    fragmentShader: 'void main() { gl_FragColor = vec4(gl_FragCoord.z, 0.0, 0.0, 1.0); }',
  });
}
