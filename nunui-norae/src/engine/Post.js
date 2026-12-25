import * as THREE from 'three';
import { env } from '../world/Env.js';
import { Pass, target } from './Gfx.js';
import { DITHER, ENV, HASH } from './glsl.js';

const SKY = /* glsl */ `
uniform vec3 uSun, uMoon, uZen, uMid, uHs, uHa, uFs, uFa, uGlow, uCl, uCs, uDisc;
uniform float uStar;

float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0)), f.x), f.y); }

/** 해를 향한 쪽 1, 등진 쪽 0 */
float side(vec3 d) {
  vec2 a = d.xz / max(length(d.xz), 1e-4);
  vec2 b = uSun.xz / max(length(uSun.xz), 1e-4);
  return smoothstep(-0.55, 1.0, dot(a, b));
}
vec3 haze(vec3 d) {
  float s = side(d);
  float mu = max(dot(d, uSun), 0.0);
  return mix(uFa, uFs, s * s * (0.35 + 0.65 * exp(-max(d.y, 0.0) * 5.0))) + uGlow * (pow(mu, 14.0) * 0.32);
}
vec3 sky(vec3 d, float px) {
  float y = d.y;
  float up = max(y, 0.0);
  float s = side(d);
  vec3 hor = mix(uHa, uHs, s * s);
  vec3 c = mix(hor, uMid, 1.0 - exp(-up * mix(9.0, 6.2, s)));
  c = mix(c, uZen, smoothstep(0.05, 0.85, up));
  // 해 반대편 낮은 하늘의 푸른 땅그림자와 그 위의 분홍 띠
  float belt = (1.0 - s) * smoothstep(0.34, 0.0, abs(uSun.y));
  c = mix(c, c * vec3(0.62, 0.72, 0.95), belt * smoothstep(0.09, 0.0, y));
  float mu = max(dot(d, uSun), 0.0);
  c += uGlow * (pow(mu, 5.0) * 0.16 + pow(mu, 30.0) * 0.38 + pow(mu, 260.0) * 0.8);
  if (y < 0.0) c = mix(c, haze(d), smoothstep(0.0, -0.08, y));

  if (uStar > 0.01 && y > -0.02) {
    // 별. 점 하나 크기로 찍는다
    vec3 a = abs(d);
    vec2 q = a.y > a.x && a.y > a.z ? d.xz / a.y : a.x > a.z ? vec2(d.z / a.x, d.y / a.x + 3.0) : vec2(d.x / a.z + 7.0, d.y / a.z + 5.0);
    float band = exp(-pow(dot(d, normalize(vec3(0.55, 0.42, -0.72))) * 3.4, 2.0));
    for (int k = 0; k < 2; k++) {
      vec2 g = q * (k == 0 ? 74.0 : 150.0);
      vec2 id = floor(g);
      float h = h21(id + float(k) * 91.0);
      float dens = k == 0 ? 0.955 : mix(0.968, 0.86, band);
      if (h > dens) {
        vec2 o = vec2(h21(id + 5.0), h21(id + 11.0)) * 0.7 + 0.15;
        float r = length(fract(g) - o) / (px * (k == 0 ? 74.0 : 150.0));
        float tw = 0.7 + 0.3 * sin(uTime * (1.5 + h21(id) * 4.0) + h * 900.0);
        vec3 tint = mix(vec3(0.66, 0.78, 1.0), vec3(1.0, 0.86, 0.7), h21(id + 3.0));
        c += tint * step(r, 0.72) * tw * uStar * smoothstep(0.0, 0.16, y) * (k == 0 ? 0.9 : 0.34) * (h21(id + 8.0) * 0.8 + 0.2);
      }
    }
    float mw = vn(d.xz * 5.0 + d.y * 3.0) * 0.6 + vn(d.xz * 13.0 - d.y * 7.0) * 0.4;
    c += vec3(0.055, 0.062, 0.115) * band * uStar * smoothstep(0.25, 0.85, mw) * smoothstep(0.0, 0.3, y);
    float mm = dot(d, uMoon);
    float disc = smoothstep(0.99955, 0.99972, mm);
    vec3 mc = vec3(0.92, 0.95, 1.0) * (0.72 + 0.36 * vn(d.xy * 90.0 + 3.0)) * 1.15;
    c = mix(c, mc, disc * uStar) + vec3(0.16, 0.22, 0.38) * uStar * (pow(max(mm, 0.0), 900.0) * 0.6 + pow(max(mm, 0.0), 40.0) * 0.16);
  }

  // 높이 뜬 새털구름. 해가 낮으면 아래에서 물든다
  if (y > 0.015) {
    vec2 p = (uEye.xz + d.xz / (y + 0.045) * 6200.0) + uCloud.xy * 9.0;
    vec2 r = vec2(p.x * 0.83 + p.y * 0.55, -p.x * 0.55 + p.y * 0.83);
    float a = texture2D(tCloud, r / vec2(61000.0, 19000.0)).r;
    float b = texture2D(tCloud, r / vec2(23000.0, 5200.0) + a * 0.11).r;
    float k = smoothstep(0.42, 0.92, a * 0.72 + b * 0.5) * smoothstep(0.015, 0.16, y) * uCirrus;
    vec3 lit = uCl * mix(0.42, 1.0, s) * 0.72 + uGlow * pow(mu, 6.0) * 0.8;
    c = mix(c, mix(lit, uMid * 1.15 + uCs * 0.4, smoothstep(0.35, 0.8, b) * 0.4), k * 0.72);
  }
  // 해
  c += uDisc * smoothstep(0.99982, 0.99992, dot(d, uSun)) * step(-0.05, y);
  return c;
}`;

const COMPOSE = /* glsl */ `
${DITHER}
${HASH}
${ENV}
uniform float uCirrus;
${SKY}
uniform sampler2D tScene;
uniform vec2 uRes;
uniform vec3 uRight, uUp, uFwd;
uniform float uBarrel;
uniform float uHaze;
uniform float uSS;
varying vec2 vUv;

vec2 lens(vec2 uv) {
  vec2 c = uv * 2.0 - 1.0;
  float r = dot(c, c) * 0.5;
  return c * (1.0 + uBarrel * r) / (1.0 + uBarrel) * 0.5 + 0.5;
}

/** 구름 아래로 지나는 길이의 비율 */
float under(float a, float b, float y) {
  float lo = min(a, b), hi = max(a, b);
  return clamp((y - lo) / max(hi - lo, 0.01), 0.0, 1.0);
}

void main() {
  vec2 uv = lens(vUv);
  vec2 q = uv * 2.0 - 1.0;
  vec3 rd = normalize(uFwd + uRight * q.x + uUp * q.y);
  ivec2 lim = ivec2(uRes * uSS) - 1;
  int o = uSS > 1.5 ? 1 : 0;
  ivec2 b = ivec2(floor(uv * uRes * uSS - 0.5 * float(o)));
  vec4 c0 = texelFetch(tScene, clamp(b, ivec2(0), lim), 0);
  vec4 c1 = texelFetch(tScene, clamp(b + ivec2(o, 0), ivec2(0), lim), 0);
  vec4 c2 = texelFetch(tScene, clamp(b + ivec2(0, o), ivec2(0), lim), 0);
  vec4 c3 = texelFetch(tScene, clamp(b + ivec2(o, o), ivec2(0), lim), 0);
  vec4 D = vec4(c0.a, c1.a, c2.a, c3.a);
  // 거리가 음수면 보는 사람과 함께 움직이는 몸이다
  float own = step(c0.a, -0.001);
  D = abs(D);
  vec4 sk = step(D, vec4(0.001));
  D = mix(D, vec4(90000.0), sk);
  float ny = 1.0 / uRes.y;
  vec3 S = sk.x + sk.y + sk.z + sk.w > 0.0 ? sky(rd, ny * length(uUp) * 1.5) : vec3(0.0);
  vec3 H = haze(rd);
  float mid = uCloud.z + uCloud.w * 0.5;
  // 맑은 산공기는 옅게, 구름 아래 골짜기는 짙게
  vec4 Y = uEye.y + rd.y * D;
  vec4 un = vec4(under(uEye.y, Y.x, mid), under(uEye.y, Y.y, mid), under(uEye.y, Y.z, mid), under(uEye.y, Y.w, mid));
  vec4 F = 1.0 - exp(-D * mix(vec4(4.6e-5), vec4(4.4e-4), un) * uHaze);
  vec3 HU = mix(uCs * 0.92, H, 0.25);
  // 가까운 것은 도트가 또렷하게 한 점만, 먼 것은 넷을 고루 섞는다
  float close = 1.0 - smoothstep(26.0, 95.0, min(min(D.x, D.y), min(D.z, D.w)));
  vec4 W = mix(vec4(0.25), vec4(1.0, 0.0, 0.0, 0.0), close);
  vec4 T = vec4(1.0);

  // 구름바다를 앞에서부터 훑는다
  float lo = uCloud.z - 6.0;
  float hi = uCloud.z + uCloud.w + 2.0;
  float roof = smoothstep(lo + 4.0, lo - 22.0, uEye.y);
  float inv = 1.0 / (abs(rd.y) < 1e-4 ? 1e-4 : rd.y);
  float ta = (lo - uEye.y) * inv;
  float tb = (hi - uEye.y) * inv;
  float t0 = max(0.0, min(ta, tb));
  float t1 = min(max(ta, tb), min(max(max(D.x, D.y), max(D.z, D.w)), 42000.0));
  vec3 acc = vec3(0.0);
  if (roof > 0.0 && rd.y > 0.003) {
    // 구름 아래에서 올려다본 천장. 한 겹으로 부드럽게 그린다
    float tm = (uCloud.z + uCloud.w * 0.2 - uEye.y) / rd.y;
    vec3 p = uEye + rd * tm;
    float h = cloudH(p.xz) * 0.6 + cloudH(p.xz * 1.9 + 700.0) * 0.4;
    float od = smoothstep(uCloudP.x - 0.08, uCloudP.x + 0.26, h) * (0.35 + h * 2.4) / max(rd.y, 0.16);
    float a = (1.0 - exp(-od * 1.5)) * roof;
    float glow = pow(max(dot(rd, uLDir), 0.0), 6.0);
    vec3 cc = mix(uCs * 1.18, uCl * 0.5 + uCs * 0.7 + uGlow * glow * 0.5, exp(-od * (1.0 - 0.45 * glow)));
    cc = mix(cc, HU, 1.0 - exp(-tm * 1.7e-4 * uHaze));
    vec4 vs = step(vec4(tm), D);
    acc += cc * a * dot(vs, W);
    T = mix(T, vec4(1.0 - a), vs);
  }
  if (t1 > t0 && uCloudP.x < 0.99 && !(roof > 0.99 && rd.y > 0.0)) {
    float tr = 1.0;
    float thin = rd.y > 0.0 ? 1.0 - roof : 1.0;
    float t = t0;
    // 아래에서 올려다볼 때는 구름 두께를 고르게 나눠 훑는다
    bool below = uEye.y < lo + 40.0 && rd.y > 0.0;
    float st = below ? max(5.0, (min(t1, t0 + 2600.0) - t0) / 26.0) : 5.0 + t0 * 0.011;
    float jit = b4(gl_FragCoord.xy);
    t += st * jit;
    float mu = max(dot(rd, uLDir), 0.0);
    vec3 lit = uCl + uGlow * pow(mu, 9.0) * 1.1;
    float prev = 1e6, pst = 0.0;
    bool in_ = false;
    for (int i = 0; i < 34; i++) {
      if (t > t1 || tr < 0.02) break;
      vec3 p = uEye + rd * t;
      vec2 cv = textureLod(tCloud, (p.xz + uCloud.xy) / CLOUD_SIZE, 0.0).rg;
      float near = exp(-t / 260.0);
      float wisp = near > 0.02 ? (vn(p.xz * 0.055 + p.y * 0.04 + uTime * 0.16) + vn(p.xz * 0.15 - p.y * 0.11 - uTime * 0.21) * 0.5 - 0.75) * near : 0.0;
      float h = cv.r + wisp * 0.2;
      float topY = uCloud.z + uCloud.w * h;
      float gap = p.y - topY;
      // 겉면을 지나쳤으면 되짚어 바로 그 자리부터 촘촘히 훑는다. 층진 띠가 생기지 않는다
      if (i == 0 && gap < 0.0) in_ = true;
      if (!in_ && gap < 0.0 && prev > 0.0) {
        t += -pst * gap / (gap - prev);
        st = min(pst, 9.0 + t * 0.005);
        t += st * (jit * 0.5 + 0.12);
        in_ = true;
        continue;
      }
      if (gap > 9.0) in_ = false;
      prev = gap;
      pst = st;
      float dens = clamp(-gap / 22.0, 0.0, 1.0) * smoothstep(uCloudP.x - 0.05, uCloudP.x + 0.13, h) * smoothstep(lo, lo + 26.0, p.y);
      if (dens > 0.004) {
        // 구름 속에서도 몇 걸음 앞은 보인다
        float a = (1.0 - exp(-dens * st * 0.034 * (1.0 - 0.88 * exp(-t * t / 3400.0)))) * thin;
        float rel = (p.y - uCloud.z) / uCloud.w;
        vec2 az = uLDir.xz / max(length(uLDir.xz), 1e-4);
        float face = clamp(0.5 + (cv.r - textureLod(tCloud, (p.xz + uCloud.xy + az * 52.0) / CLOUD_SIZE, 0.0).r) * 3.4 + uLDir.y * 0.5, 0.0, 1.0);
        float self = clamp((rel - cv.g) * 6.0 + 0.62, 0.0, 1.0) * face * clamp(1.0 - (topY - p.y) / 75.0, 0.1, 1.0);
        float hill = i < 3 || (i & 3) == 0 ? sunHill(vec3(p.x, max(p.y, topY - 8.0), p.z)) : 1.0;
        vec3 cc = mix(uCs * (0.6 + 0.75 * clamp(rel, 0.0, 1.0)), lit, self * hill * (below ? 0.45 : 1.0));
        float f = 1.0 - exp(-t * 4.2e-5 * uHaze);
        cc = mix(cc, H, f);
        vec4 vs = step(vec4(t), D);
        acc += cc * a * tr * dot(vs, W);
        tr *= 1.0 - a;
        T *= mix(vec4(1.0), vec4(1.0 - a), vs);
      }
      t += st;
      st *= below ? 1.02 : in_ ? 1.06 : 1.115;
    }
  }

  vec3 col = (mix(mix(c0.rgb, mix(H, HU, un.x), F.x), S, sk.x) * T.x) * W.x
    + (mix(mix(c1.rgb, mix(H, HU, un.y), F.y), S, sk.y) * T.y) * W.y
    + (mix(mix(c2.rgb, mix(H, HU, un.z), F.z), S, sk.z) * T.z) * W.z
    + (mix(mix(c3.rgb, mix(H, HU, un.w), F.w), S, sk.w) * T.w) * W.w + acc;
  // 알파에는 하늘이 얼마나 드러났는지 적어 두었다가 빛줄기에 쓴다
  gl_FragColor = vec4(clamp(col, 0.0, 30.0), own > 0.5 ? -1.0 : dot(sk * T, W));
}`;

const AROUND = /* glsl */ `
vec3 around(sampler2D t, vec2 u, vec2 e) {
  return 0.25 * (texture2D(t, u + e * vec2(-0.5, -0.5)).rgb + texture2D(t, u + e * vec2(0.5, -0.5)).rgb
    + texture2D(t, u + e * vec2(-0.5, 0.5)).rgb + texture2D(t, u + e * vec2(0.5, 0.5)).rgb);
}`;

/** 화면이 볼록한 만큼 인물 층에서 읽을 자리를 옮긴다 */
const BULGE = /* glsl */ `
vec2 bulge(vec2 u, float k) {
  vec2 c = u * 2.0 - 1.0;
  return c * (1.0 + k * dot(c, c) * 0.5) / (1.0 + k) * 0.5 + 0.5;
}`;

/** 번질 만큼 밝은 곳만 남긴다. 인물에 가린 빛은 번지지 않는다 */
const GLINT = /* glsl */ `
${AROUND}
${BULGE}
uniform sampler2D tA, tLayer;
uniform vec2 uE;
uniform vec4 uBox;
uniform float uOn, uBarrel;
varying vec2 vUv;
void main() {
  vec3 c = around(tA, vUv, uE);
  float l = max(c.r, max(c.g, c.b));
  c *= max(l - 0.95, 0.0) / max(l, 1e-3);
  if (uOn > 0.5 && l > 0.95) {
    vec2 p = bulge(vUv, uBarrel);
    if (p.x > uBox.x && p.y > uBox.y && p.x < uBox.z && p.y < uBox.w) {
      vec2 e = uE * 0.5;
      c *= 1.0 - 0.25 * (textureLod(tLayer, p + e, 0.0).a + textureLod(tLayer, p - e, 0.0).a + textureLod(tLayer, p + vec2(e.x, -e.y), 0.0).a + textureLod(tLayer, p + vec2(-e.x, e.y), 0.0).a);
    }
  }
  gl_FragColor = vec4(min(c, vec3(12.0)), 1.0);
}`;

const DOWN = /* glsl */ `
${AROUND}
uniform sampler2D tA;
uniform vec2 uE;
varying vec2 vUv;
void main() {
  gl_FragColor = vec4(min(around(tA, vUv, uE), vec3(12.0)), 1.0);
}`;

const UPS = /* glsl */ `
uniform sampler2D tA, tB;
uniform vec2 uE;
uniform float uK;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tA, vUv).rgb * 0.25;
  c += (texture2D(tA, vUv + uE * vec2(1.0, 0.0)).rgb + texture2D(tA, vUv - uE * vec2(1.0, 0.0)).rgb + texture2D(tA, vUv + uE * vec2(0.0, 1.0)).rgb + texture2D(tA, vUv - uE * vec2(0.0, 1.0)).rgb) * 0.125;
  c += (texture2D(tA, vUv + uE).rgb + texture2D(tA, vUv - uE).rgb + texture2D(tA, vUv + uE * vec2(1.0, -1.0)).rgb + texture2D(tA, vUv + uE * vec2(-1.0, 1.0)).rgb) * 0.0625;
  gl_FragColor = vec4(texture2D(tB, vUv).rgb + c * uK, 1.0);
}`;

const RAYS = /* glsl */ `
${DITHER}
uniform sampler2D tA;
uniform vec2 uPos;
uniform vec3 uCol;
varying vec2 vUv;
void main() {
  vec2 d = (uPos - vUv) / 22.0;
  vec2 p = vUv + d * b4(gl_FragCoord.xy);
  float s = 0.0;
  float w = 1.0;
  for (int i = 0; i < 22; i++) {
    if (p.x > 0.0 && p.y > 0.0 && p.x < 1.0 && p.y < 1.0) s += max(texture2D(tA, p).a, 0.0) * w;
    w *= 0.94;
    p += d;
  }
  gl_FragColor = vec4(uCol * s / 12.4, 1.0);
}`;

const FINAL = /* glsl */ `
${DITHER}
${HASH}
uniform sampler2D tA, tBloom, tRay, tScene;
uniform vec2 uRes;
uniform float uSS;
uniform float uTime, uExpo, uLevels, uBlur, uFade, uFlash, uVig, uSat, uFrost, uDark, uWarm, uBar;
uniform vec2 uVan;
uniform vec3 uFadeCol;
varying vec2 vUv;

/** 어두운 쪽은 단단하게, 밝은 쪽은 길게 눌러 눈의 빛깔이 날아가지 않게 한다 */
vec3 tone(vec3 c) {
  c = max(c, 0.0);
  vec3 a = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
  vec3 b = c * (1.0 + c / 12.0) / (1.0 + c);
  return mix(a, b, 0.5);
}

void main() {
  vec2 px = floor(vUv * uRes);
  vec2 uv = (px + 0.5) / uRes;
  vec4 c4 = texture2D(tA, uv);
  vec3 c = c4.rgb;
  // 빠르게 달리면 가까운 땅만 뒤로 흐른다. 먼 산은 또렷하게 남는다
  if (uBlur > 0.02 && c4.a > -0.5) {
    float D = abs(texelFetch(tScene, ivec2(px * uSS), 0).a);
    float k = D < 0.001 ? 0.0 : min(uBlur / D, 0.052);
    vec2 d = (uv - uVan) * k;
    float len = length(d * uRes);
    if (len > 0.7) {
      float j = b4(px) + 0.06;
      float n = 1.0;
      for (int i = 0; i < 7; i++) {
        vec4 q = texture2D(tA, uv - d * (float(i) + j) / 7.0);
        float w = step(-0.5, q.a);
        c += q.rgb * w;
        n += w;
      }
      c /= n;
    }
  }
  c += texture2D(tBloom, uv).rgb * 0.15;
  c += texture2D(tRay, uv).rgb;
  vec2 e = uv - 0.5;
  float v = dot(e * vec2(1.0, 0.86), e * vec2(1.0, 0.86));
  c *= 1.0 - uVig * smoothstep(0.1, 0.62, v) * 0.85;
  c = tone(c * uExpo * (1.0 - uDark));
  // 밝은 곳은 따뜻하게, 그늘은 푸르게 벌린다
  float l = dot(c, vec3(0.3, 0.59, 0.11));
  c = mix(vec3(l), c, uSat);
  c *= mix(vec3(0.84, 0.985, 1.17), vec3(1.05, 1.005, 0.95), smoothstep(0.04, 0.72, l) * uWarm + (1.0 - uWarm) * 0.5);
  c = pow(max(c, 0.0), vec3(1.0 / 2.12));
  // 렌즈에 붙은 눈과 서리
  float ice = 0.0;
  if (uFrost > 0.004) {
    float edge = smoothstep(0.1, 0.62, length(e * vec2(1.1, 1.0)));
    float k = 0.0;
    for (int i = 0; i < 2; i++) {
      float sz = i == 0 ? 34.0 : 13.0;
      vec2 g = px / sz + float(i) * 7.3;
      vec2 id = floor(g);
      float h = h21(id + 3.1);
      vec2 o = vec2(h21(id + 11.0), h21(id + 27.0)) * 0.6 + 0.2;
      float r = (0.06 + 0.26 * h21(id + 41.0)) * (0.35 + 0.65 * uFrost);
      float d = length((g - id - o) * vec2(1.0, 0.86 + 0.3 * h));
      k = max(k, smoothstep(r, r * 0.35, d) * step(1.0 - uFrost * (0.12 + 0.75 * edge), h));
    }
    ice = k * 0.62;
    c = mix(c, vec3(0.86, 0.92, 1.0) * (0.62 + 0.38 * l) + 0.06, ice);
  }
  c = mix(c, vec3(0.95, 0.97, 1.0), uFlash);
  c = mix(c, uFadeCol, uFade);
  if (abs(uv.y - 0.5) > 0.5 - uBar) c = vec3(0.0);
  c = floor(c * uLevels + (b4(px) - 0.47) * 0.95 + 0.5) / uLevels;
  gl_FragColor = vec4(max(c, 0.0), ice);
}`;

/** 도트로 찍은 세상 위에 또렷한 인물 층을 얹어 화면에 낸다 */
const PRESENT = /* glsl */ `
${BULGE}
uniform sampler2D tDots, tLayer, tBloom, tRay;
uniform vec2 uRes;
uniform vec4 uBox;
uniform float uDot, uOn, uBarrel, uVig, uFlash, uFade, uBar;
uniform vec3 uFadeCol;
varying vec2 vUv;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy / uDot);
  vec4 d = texelFetch(tDots, p, 0);
  vec3 col = d.rgb;
  if (uOn > 0.5 && abs((float(p.y) + 0.5) / uRes.y - 0.5) <= 0.5 - uBar) {
    vec2 uv = bulge(vUv, uBarrel);
    if (uv.x > uBox.x && uv.y > uBox.y && uv.x < uBox.z && uv.y < uBox.w) {
      vec4 m = textureLod(tLayer, uv, 0.0);
      if (m.a > 0.003) {
        vec3 k = m.rgb;
        vec2 e = vUv - 0.5;
        float v = dot(e * vec2(1.0, 0.86), e * vec2(1.0, 0.86));
        k *= 1.0 - uVig * smoothstep(0.1, 0.62, v) * 0.45;
        vec3 g = min(texture2D(tBloom, vUv).rgb * 0.12 + texture2D(tRay, vUv).rgb * 0.55, 1.0);
        k = k + (m.a - k) * g * 0.6;
        k = mix(k, vec3(0.95, 0.97, 1.0) * m.a, uFlash);
        k = mix(k, uFadeCol * m.a, uFade);
        col = mix(col, k + col * (1.0 - m.a), 1.0 - d.a);
      }
    }
  }
  gl_FragColor = vec4(col, 1.0);
}`;

/** 장면 위에 하늘과 구름과 안개를 얹고, 빛을 번지게 하고, 도트로 찍는다 */
export class Post {
  constructor(gfx) {
    this.gfx = gfx;
    this.gl = gfx.gl;
    const v = () => ({ value: null });
    this.compose = new Pass(COMPOSE, {
      ...env.uniforms, ...env.sky, tScene: v(), uRes: { value: new THREE.Vector2(1, 1) }, uRight: { value: new THREE.Vector3() }, uUp: { value: new THREE.Vector3() }, uFwd: { value: new THREE.Vector3() },
      uBarrel: { value: 0.06 }, uHaze: { value: 1 }, uCirrus: { value: 1 }, uSS: { value: 2 },
    });
    /** 장면을 몇 배로 촘촘히 그려 점 하나로 모을지 */
    this.ss = 2;
    this.down = new Pass(DOWN, { tA: v(), uE: { value: new THREE.Vector2() } });
    this.ups = new Pass(UPS, { tA: v(), tB: v(), uE: { value: new THREE.Vector2() }, uK: { value: 1 } });
    this.rays = new Pass(RAYS, { tA: v(), uPos: { value: new THREE.Vector2() }, uCol: { value: new THREE.Vector3() } });
    this.final = new Pass(FINAL, {
      tA: v(), tBloom: v(), tRay: v(), tScene: v(), uSS: { value: 2 }, uRes: { value: new THREE.Vector2(1, 1) }, uTime: env.uniforms.uTime, uExpo: { value: 1.12 }, uLevels: { value: 26 }, uBlur: { value: 0 }, uVan: { value: new THREE.Vector2(0.5, 0.5) },
      uFade: { value: 0 }, uFadeCol: { value: new THREE.Vector3() }, uFlash: { value: 0 }, uVig: { value: 0.55 }, uSat: { value: 1.06 }, uFrost: { value: 0 }, uDark: { value: 0 }, uWarm: { value: 1 }, uBar: { value: 0 },
    });
    this.fx = this.final.uniforms;
    const f = this.fx;
    this.present = new Pass(PRESENT, {
      tDots: v(), tLayer: v(), tBloom: v(), tRay: v(), uRes: f.uRes, uBox: { value: new THREE.Vector4(0, 0, 1, 1) }, uDot: { value: 1 }, uOn: { value: 0 }, uBarrel: this.compose.uniforms.uBarrel,
      uVig: f.uVig, uFlash: f.uFlash, uFade: f.uFade, uFadeCol: f.uFadeCol, uBar: f.uBar,
    });
    const q = this.present.uniforms;
    this.glint = new Pass(GLINT, { tA: v(), uE: { value: new THREE.Vector2() }, tLayer: q.tLayer, uBox: q.uBox, uOn: q.uOn, uBarrel: q.uBarrel });
    /** 도트 층 위에 얹을 그림을 그리는 곳 */
    this.over = null;
    gfx.onResize.push((w, h) => this.resize(w, h));
  }

  resize(w, h) {
    for (const t of [this.scene, this.hdr, this.ray, this.dots, ...(this.d ?? []), ...(this.u ?? [])]) t?.dispose();
    this.scene = target(w * this.ss, h * this.ss, { depth: true, filter: THREE.NearestFilter });
    this.compose.uniforms.uSS.value = this.ss;
    this.hdr = target(w, h);
    this.ray = target(w >> 1, h >> 1);
    this.dots = target(w, h, { type: THREE.UnsignedByteType, filter: THREE.NearestFilter });
    this.present.uniforms.uDot.value = this.gfx.s;
    this.d = [];
    this.u = [];
    for (let i = 1; i <= 4; i++) {
      this.d.push(target(Math.max(2, w >> i), Math.max(2, h >> i)));
      this.u.push(target(Math.max(2, w >> i), Math.max(2, h >> i)));
    }
    this.compose.uniforms.uRes.value.set(w, h);
    this.final.uniforms.uRes.value.set(w, h);
  }

  draw(camera) {
    const { gl } = this;
    const c = this.compose.uniforms;
    const e = camera.matrixWorld.elements;
    const t = Math.tan((camera.fov * Math.PI) / 360);
    c.tScene.value = this.scene.texture;
    c.uRight.value.set(e[0], e[1], e[2]).multiplyScalar(t * camera.aspect);
    c.uUp.value.set(e[4], e[5], e[6]).multiplyScalar(t);
    c.uFwd.value.set(-e[8], -e[9], -e[10]);
    this.compose.draw(gl, this.hdr);
    this.over?.(camera);

    let src = this.hdr;
    this.d.forEach((d, i) => {
      const p = i ? this.down : this.glint;
      p.uniforms.tA.value = src.texture;
      p.uniforms.uE.value.set(1 / src.width, 1 / src.height);
      p.draw(gl, d);
      src = d;
    });
    for (let i = this.d.length - 2; i >= 0; i--) {
      this.ups.uniforms.tA.value = src.texture;
      this.ups.uniforms.tB.value = this.d[i].texture;
      this.ups.uniforms.uE.value.set(1 / src.width, 1 / src.height);
      this.ups.draw(gl, this.u[i]);
      src = this.u[i];
    }

    // 해가 화면 가까이 있으면 구름과 능선 사이로 빛줄기가 샌다
    const sun = env.elev > -4.2 ? env.sun : env.moon;
    const f = c.uFwd.value;
    const z = sun.dot(f);
    const r = this.rays.uniforms;
    let k = 0;
    if (z > 0.05) {
      const x = sun.dot(c.uRight.value) / (z * (t * camera.aspect) ** 2);
      const y = sun.dot(c.uUp.value) / (z * t * t);
      r.uPos.value.set(x * 0.5 + 0.5, y * 0.5 + 0.5);
      k = Math.max(0, Math.min(1, (z - 0.35) * 2.2)) * Math.max(0, 1 - Math.max(0, Math.hypot(x, y) - 1) * 0.8);
    }
    r.uCol.value.copy(env.c.glow).multiplyScalar(0.2 * k);
    r.tA.value = this.hdr.texture;
    this.rays.draw(gl, this.ray);

    const n = this.final.uniforms;
    n.tScene.value = this.scene.texture;
    n.uSS.value = this.ss;
    n.tA.value = this.hdr.texture;
    n.tBloom.value = src.texture;
    n.tRay.value = this.ray.texture;
    this.final.draw(gl, this.dots);

    const o = this.present.uniforms;
    o.tDots.value = this.dots.texture;
    o.tBloom.value = src.texture;
    o.tRay.value = this.ray.texture;
    this.present.draw(gl, null);
  }
}
