// 여러 쉐이더가 함께 쓰는 조각들

/** 4x4 베이어 점무늬. 백화빌라와 같은 식을 쓴다 */
export const DITHER = /* glsl */ `
float b2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float b4(vec2 a) { return b2(0.5 * a) * 0.25 + b2(a); }
`;

export const HASH = /* glsl */ `
float h11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float h31(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 h33(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
`;

export const CLOUD_SIZE = 5120;
/** 구름바다의 두께(m) */
export const CLOUD_DEEP = 176;
export const LAMPS = 8;

/** 해와 달, 하늘빛, 산그림자, 구름그림자, 등불 */
export const ENV = /* glsl */ `
uniform float uTime;
uniform vec3 uEye;
uniform vec3 uLDir;
uniform vec3 uLCol;
uniform vec3 uAmbUp;
uniform vec3 uAmbLo;
uniform vec3 uAmbS;
uniform sampler2D tSh0;
uniform sampler2D tSh1;
uniform sampler2D tShF;
uniform float uShK;
uniform sampler2D tCloud;
uniform vec4 uCloud;
uniform vec4 uCloudP;
uniform sampler2D tMan;
uniform mat4 uManM;
uniform float uManOn;
uniform vec4 uLampP[${LAMPS}];
uniform vec3 uLampC[${LAMPS}];

const float CLOUD_SIZE = ${CLOUD_SIZE.toFixed(1)};

/** 산에 가려 해가 들지 않는 곳은 0 */
float sunHill(vec3 p) {
  vec2 q = abs(p.xz);
  float far = max(q.x, q.y);
  vec2 f = texture2D(tShF, p.xz / 32768.0 + 0.5).rg;
  if (far > 2040.0) return smoothstep(-34.0, 26.0, p.y - f.r);
  vec2 uv = p.xz / 4096.0 + 0.5;
  float a = clamp((p.y - texture2D(tSh0, uv).r) / 1.7 + 0.5, 0.0, 1.0);
  float b = clamp((p.y - texture2D(tSh1, uv).r) / 1.7 + 0.5, 0.0, 1.0);
  return mix(a, b, uShK) * smoothstep(-20.0, 26.0, p.y - f.g);
}

float cloudH(vec2 xz) { return textureLod(tCloud, (xz + uCloud.xy) / CLOUD_SIZE, 0.0).r; }

/** 구름바다 아래로 새어 드는 해 */
float sunCloud(vec3 p) {
  float top = uCloud.z + uCloud.w;
  if (p.y > top) return 1.0;
  float mid = uCloud.z + uCloud.w * 0.45;
  vec2 q = p.xz;
  if (p.y < mid) q += uLDir.xz / max(uLDir.y, 0.12) * (mid - p.y);
  float h = cloudH(q);
  float hole = smoothstep(uCloudP.x + 0.16, uCloudP.x - 0.04, h) * smoothstep(0.03, 0.42, uLDir.y);
  float above = smoothstep(-26.0, 6.0, p.y - (uCloud.z + uCloud.w * h));
  return mix(hole, max(above, hole), smoothstep(uCloud.z - 6.0, uCloud.z + 16.0, p.y)) ;
}

/** 사람과 짐승의 그림자 */
float sunMan(vec3 p) {
  if (uManOn < 0.5) return 1.0;
  vec4 c = uManM * vec4(p, 1.0);
  vec3 q = c.xyz * 0.5 + 0.5;
  if (q.x < 0.01 || q.y < 0.01 || q.x > 0.99 || q.y > 0.99 || q.z > 1.0) return 1.0;
  float z = q.z - 0.0009;
  vec2 e = vec2(0.5 / 1024.0);
  float s = step(z, texture2D(tMan, q.xy + e * vec2(-1.0, -1.0)).r) + step(z, texture2D(tMan, q.xy + e * vec2(1.0, -1.0)).r)
    + step(z, texture2D(tMan, q.xy + e * vec2(-1.0, 1.0)).r) + step(z, texture2D(tMan, q.xy + e).r);
  return s * 0.25;
}

vec3 lamps(vec3 p, vec3 n) {
  vec3 s = vec3(0.0);
  for (int i = 0; i < ${LAMPS}; i++) {
    vec3 d = uLampP[i].xyz - p;
    float r = uLampP[i].w;
    float l2 = dot(d, d);
    if (l2 > r * r) continue;
    float l = sqrt(l2);
    float a = 1.0 - l / r;
    s += uLampC[i] * (a * a / (0.35 + l2 * 0.16)) * (max(dot(n, d / max(l, 0.01)), 0.0) * 0.75 + 0.25);
  }
  return s;
}

/** 그늘에서도 해가 있는 쪽 하늘이 더 밝다. 그래야 그늘 속에서도 형태가 산다 */
vec3 ambient(vec3 n) {
  vec2 a = uLDir.xz / max(length(uLDir.xz), 1e-4);
  return mix(uAmbLo, uAmbUp, clamp(n.y * 0.5 + 0.5, 0.0, 1.0)) + uAmbS * clamp(dot(n, vec3(a.x, 0.2, a.y)) + 0.1, 0.0, 1.0);
}
`;

export const FULL_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
