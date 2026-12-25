/** 뼈대로 움직이는 인물의 꼭짓점 셈. 자리와 법선은 정수로 눌러 담았다 */
export const SKIN = /* glsl */ `
attribute vec4 aP;
attribute vec4 aN;
attribute vec2 aU;
attribute vec4 aB;
attribute vec4 aW;
attribute vec4 aX;
#ifdef SHUT
attribute vec4 aS;
uniform vec2 uShut;
#endif
#ifdef MO_K
// 표정과 입모양. uMo 는 (모양 번호, 세기)이고 세기가 0 인 데서 끝난다
uniform highp isampler2D tMo;
uniform int uMoAt;
uniform vec2 uMo[MO_N];
uniform float uIrisK;
#define MO_STEP 0.0001
#endif
uniform vec4 uBone[NB * 3];
uniform vec3 uLo;
uniform vec3 uSz;
vec3 oct(vec2 e) {
  vec3 v = vec3(e, 1.0 - abs(e.x) - abs(e.y));
  if (v.z < 0.0) v.xy = (1.0 - abs(v.yx)) * vec2(v.x >= 0.0 ? 1.0 : -1.0, v.y >= 0.0 ? 1.0 : -1.0);
  return normalize(v);
}
vec4 B0, B1, B2;
void bones() {
  ivec4 b = ivec4(aB + 0.5) * 3;
  B0 = uBone[b.x] * aW.x + uBone[b.y] * aW.y + uBone[b.z] * aW.z + uBone[b.w] * aW.w;
  B1 = uBone[b.x + 1] * aW.x + uBone[b.y + 1] * aW.y + uBone[b.z + 1] * aW.z + uBone[b.w + 1] * aW.w;
  B2 = uBone[b.x + 2] * aW.x + uBone[b.y + 2] * aW.y + uBone[b.z + 2] * aW.z + uBone[b.w + 2] * aW.w;
}
vec3 turn(vec3 n) { return normalize(vec3(dot(B0.xyz, n), dot(B1.xyz, n), dot(B2.xyz, n))); }
vec3 body() {
  vec3 p = uLo + aP.xyz * uSz;
  #ifdef MO_K
  // 눈동자는 감기지 않고 오그라든다
  p += aS.xyz * 0.05 * (int(aX.x * 255.0 + 0.5) == 6 ? uIrisK : p.x > 0.0 ? uShut.x : uShut.y);
  float mr = aS.w * 32767.0;
  if (abs(mr) > 0.5 && uMo[0].y != 0.0) {
    int r = uMoAt + int(abs(mr) + 0.5) - 1;
    ivec2 c = ivec2(r % MO_W * MO_K, r / MO_W);
    vec3 d = vec3(0.0);
    for (int i = 0; i < MO_N; i++) {
      if (uMo[i].y == 0.0) break;
      d += vec3(texelFetch(tMo, c + ivec2(int(uMo[i].x + 0.5), 0), 0).xyz) * uMo[i].y;
    }
    p += d * vec3(sign(mr), 1.0, 1.0) * MO_STEP;
  }
  #elif defined(SHUT)
  p += aS.xyz * 0.05 * (p.x > 0.0 ? uShut.x : uShut.y);
  #endif
  vec4 q = vec4(p, 1.0);
  return vec3(dot(B0, q), dot(B1, q), dot(B2, q));
}
`;

/** 재질 번호. tools/blender/mats.py 와 같아야 한다 */
export const MATS = /* glsl */ `
#define M_SKIN 0
#define M_FACE 1
#define M_HAIR 2
#define M_CLOTH 3
#define M_LEATHER 4
#define M_METAL 5
#define M_IRIS 6
#define M_WHITE 7
#define M_LASH 8
#define M_FUR 9
#define M_GLOW 10
#define M_BROW 11
`;
