import * as THREE from 'three';

/**
 * 하늘빛·햇빛·안개를 모든 머티리얼이 함께 쓰게 하는 공용 셰이더.
 *  - 안개: 먼 곳이 그 방향의 하늘빛으로 녹아들고(대기 원근), 낮은 곳에는 물안개가 깔리며, 해 쪽은 금빛으로 번짐
 *  - 그림자: 가까운 곳은 촘촘하고 부드러운 그림자(물체에서 멀수록 번짐), 먼 곳은 넓은 그림자 지도로 이어짐
 *  - 구름 그림자: 들판 위로 구름 그늘이 흘러감
 *  - 잎·풀: 햇빛이 뒤에서 비치면 환하게 투과 (JP_LEAF 를 정의한 머티리얼)
 *
 * three 의 ShaderChunk 를 바꾸고 Material.prototype.onBeforeCompile 로 유니폼 참조를 나눠 주므로,
 * 머티리얼마다 따로 손댈 것이 없습니다. WebGPU 빌드(노드 머티리얼)에는 적용되지 않습니다.
 */
/** 한 번에 비추는 등불 수 (Lamps 가 채움) */
export const LAMP_MAX = 8;

export const ATMO = {
  uSkTop: { value: new THREE.Color(0.2, 0.42, 0.8) },
  uSkHor: { value: new THREE.Color(0.78, 0.84, 0.9) },
  uSkGnd: { value: new THREE.Color(0.35, 0.32, 0.28) },
  uSkGlowA: { value: new THREE.Color(1, 0.36, 0.12) },
  uSkGlowB: { value: new THREE.Color(1, 0.7, 0.4) },
  uSkBelt: { value: new THREE.Color(0.86, 0.55, 0.62) },
  uSkSun: { value: new THREE.Vector3(0.3, 0.8, 0.2) },
  /** 해무리 색 (해 쪽 공기의 산란광) */
  uSkMie: { value: new THREE.Color(1, 0.9, 0.7) },
  /** x 노을 세기 · y 해무리 세기 · z 대기 원근의 푸른 기 · w 밤 */
  uSkK: { value: new THREE.Vector4(0, 0.4, 1, 0) },
  /** x 기준 높이 · y 높이 감쇠(1/m) · z 바닥 안개 농도(1/m) · w 최대 불투명도 */
  uFogH: { value: new THREE.Vector4(0, 0.06, 0, 1) },
  /** xy 흐름 · z 세기 · w 크기(1/m) */
  uCloudSh: { value: new THREE.Vector4(0, 0, 0, 1 / 260) },
  /** x 시각(초) · y 바람 */
  uJpTime: { value: new THREE.Vector4(0, 0.3, 0, 0) },
  /** 등불: xyz 자리(세계 좌표) · w 닿는 거리 */
  uLampP: { value: new Float32Array(LAMP_MAX * 4) },
  /** 등불: rgb 빛깔×세기 · w 감쇠 */
  uLampC: { value: new Float32Array(LAMP_MAX * 4) },
  uLampN: { value: 0 },
};

/** 하늘·안개·물이 함께 쓰는 하늘빛 (해·별·구름은 빼고 색 바탕만) */
export const SKY_GLSL = /* glsl */ `
#ifndef JP_SKY_FN
#define JP_SKY_FN
uniform vec3 uSkTop; uniform vec3 uSkHor; uniform vec3 uSkGnd;
uniform vec3 uSkGlowA; uniform vec3 uSkGlowB; uniform vec3 uSkBelt;
uniform vec3 uSkSun; uniform vec3 uSkMie; uniform vec4 uSkK;
vec3 jpSky(vec3 d) {
  float h = d.y;
  float hh = clamp(h, 0.0, 1.0);
  vec3 col = mix(uSkHor, uSkTop, 1.0 - exp(-hh * 3.4));
  col = mix(col, uSkGnd, clamp(-h * 3.0, 0.0, 1.0));
  vec2 sH = normalize(uSkSun.xz + vec2(1e-4));
  vec2 dH = normalize(d.xz + vec2(1e-4));
  float toward = dot(dH, sH) * 0.5 + 0.5;
  float dusk = uSkK.x;
  if (dusk > 0.001) {
    float low = exp(-hh * 8.0);
    vec3 glow = mix(uSkGlowB, uSkGlowA, low);
    float w = dusk * pow(toward, 2.2) * exp(-hh * 2.6);
    col = mix(col, glow, clamp(w * 1.5, 0.0, 1.0));
    float anti = pow(1.0 - toward, 1.6);
    col = mix(col, uSkBelt, dusk * anti * exp(-pow((hh - 0.13) / 0.09, 2.0)) * 0.6);
    col *= 1.0 - dusk * anti * exp(-hh * 20.0) * 0.38;
  }
  float mu = max(dot(d, uSkSun), 0.0);
  float halo = pow(mu, 6.0) * 0.32 + pow(mu, 40.0) * 0.5;
  col += uSkMie * halo * uSkK.y;
  return col;
}
#endif
`;

const FOG_PARS_VERT = /* glsl */ `
#ifdef USE_FOG
  varying vec3 vFogView;
#endif
`;
const FOG_VERT = /* glsl */ `
#ifdef USE_FOG
  vFogView = mvPosition.xyz;
#endif
`;
const FOG_PARS_FRAG = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying vec3 vFogView;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  uniform vec4 uFogH;
  ${SKY_GLSL}
  vec3 jpFog(vec3 col) {
    vec3 ray = (vec4(vFogView, 0.0) * viewMatrix).xyz;
    float dist = length(ray);
    vec3 dir = ray / max(dist, 1e-4);
    #ifdef FOG_EXP2
      float od = fogDensity * dist;
      // 짧은 거리는 맑게, 먼 거리는 지수로 (제곱 안개와 선형 안개의 중간)
      od = od * od / (0.35 + od);
    #else
      float od = 3.0 * smoothstep(fogNear, fogFar, dist);
    #endif
    // 푸른 빛이 먼저 흩어짐 → 먼 산이 푸르게 물러남
    vec3 ext = mix(vec3(1.0), vec3(0.78, 0.96, 1.2), uSkK.z);
    vec3 f = 1.0 - exp(-od * ext);
    // 낮게 깔린 안개 (높이에 따라 지수로 옅어지는 층을 시선 따라 적분)
    float k = uFogH.y;
    float ry = dir.y * dist * k;
    float layer = uFogH.z * exp(-clamp((cameraPosition.y - uFogH.x) * k, -4.0, 40.0)) * dist * (abs(ry) > 1e-3 ? (1.0 - exp(-clamp(ry, -30.0, 30.0))) / ry : 1.0);
    f = 1.0 - (1.0 - f) * exp(-min(layer, 6.0));
    f = min(f, vec3(uFogH.w));
    vec3 air = jpSky(normalize(vec3(dir.x, max(dir.y, 0.015), dir.z)));
    air = mix(air, fogColor, 0.25);
    return mix(col, air, f);
  }
#endif
`;
const FOG_FRAG = /* glsl */ `
#ifdef USE_FOG
  gl_FragColor.rgb = jpFog(gl_FragColor.rgb);
#endif
`;

const SHADOW_PARS = /* glsl */ `
uniform vec4 uCloudSh;
uniform vec4 uJpTime;
float jpCHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float jpCNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(jpCHash(i), jpCHash(i + vec2(1.0, 0.0)), f.x), mix(jpCHash(i + vec2(0.0, 1.0)), jpCHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
/* 흘러가는 구름 그늘 (1 = 볕) */
float jpCloudShade(vec3 wp) {
  if (uCloudSh.z < 0.001) return 1.0;
  vec2 p = wp.xz * uCloudSh.w + uCloudSh.xy;
  float n = jpCNoise(p) * 0.62 + jpCNoise(p * 2.7 + 7.3) * 0.28 + jpCNoise(p * 6.1 + 3.1) * 0.1;
  return 1.0 - uCloudSh.z * smoothstep(0.46, 0.66, n);
}
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
/* 물체에서 멀어질수록 번지는 그림자: 가리는 것까지의 거리를 재어 반그림자 너비를 정함 */
float jpSunShadow(sampler2D map, vec2 size, float bias, vec3 c, vec3 dx, vec3 dy) {
  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0 || c.z >= 1.0) return 1.0;
  float det = dx.x * dy.y - dx.y * dy.x;
  vec2 dz = abs(det) > 1e-14 ? vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det : vec2(0.0);
  vec2 tx = 1.0 / size;
  float z = c.z + bias;
  float ang = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  mat2 rot = mat2(cos(ang), sin(ang), -sin(ang), cos(ang));
  float sum = 0.0, cnt = 0.0;
  for (int i = 0; i < 6; i++) {
    float fi = float(i) + 0.5;
    float r = sqrt(fi / 6.0), a = fi * 2.3999632;
    vec2 o = rot * vec2(cos(a), sin(a)) * r * 6.0 * tx;
    float d = unpackRGBAToDepth(texture2D(map, c.xy + o));
    if (d < z + clamp(dot(o, dz), -0.0022, 0.0) - 0.0002) { sum += d; cnt += 1.0; }
  }
  if (cnt < 0.5) return 1.0;
  float gap = max(z - sum / cnt, 0.0) * 399.0;
  float rad = clamp(gap * 0.55, 0.9, 6.0);
  float lit = 0.0;
  for (int i = 0; i < 14; i++) {
    float fi = float(i) + 0.5;
    float r = sqrt(fi / 14.0), a = fi * 2.3999632;
    vec2 o = rot * vec2(cos(a), sin(a)) * r * rad * tx;
    lit += step(z + clamp(dot(o, dz), -0.0022, 0.0), unpackRGBAToDepth(texture2D(map, c.xy + o)));
  }
  return lit / 14.0;
}
#endif
`;

const DIR_OLD_HEAD = '#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )';
const LAMP_PARS = /* glsl */ `
uniform vec4 uLampP[${LAMP_MAX}];
uniform vec4 uLampC[${LAMP_MAX}];
uniform int uLampN;
`;
const DIR_NEW = /* glsl */ `
#ifdef RE_Direct
  /* 등불 (초롱·등잔): 켜진 개수가 바뀌어도 셰이더는 그대로 */
  if ( uLampN > 0 ) {
    vec3 jpLW = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
    for ( int i = 0; i < uLampN; i ++ ) {
      vec3 jpLD = uLampP[ i ].xyz - jpLW;
      float jpL2 = dot( jpLD, jpLD ), jpLR = uLampP[ i ].w;
      if ( jpL2 < jpLR * jpLR ) {
        float jpL = sqrt( jpL2 );
        directLight.direction = ( viewMatrix * vec4( jpLD / max( jpL, 1e-3 ), 0.0 ) ).xyz;
        directLight.color = uLampC[ i ].rgb * getDistanceAttenuation( jpL, jpLR, uLampC[ i ].w );
        directLight.visible = true;
        RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
      }
    }
  }
#endif
#if ( NUM_DIR_LIGHTS > 1 ) && defined( RE_Direct ) && defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
  /* 해: 가까운 그림자 지도(0)와 먼 그림자 지도(1)를 이어 씀. 1번 빛은 그림자만 빌려줌 */
  {
    DirectionalLight jpSun = directionalLights[ 0 ];
    getDirectionalLightInfo( jpSun, directLight );
    vec3 jpC0 = vDirectionalShadowCoord[ 0 ].xyz;
    vec3 jpC1 = vDirectionalShadowCoord[ 1 ].xyz;
    vec3 jpDx = dFdx( jpC0 ), jpDy = dFdy( jpC0 );
    float jpSh = 1.0;
    if ( receiveShadow ) {
      float e0 = max( abs( jpC0.x - 0.5 ), abs( jpC0.y - 0.5 ) ) * 2.0;
      float k0 = smoothstep( 0.8, 0.97, e0 );
      float s0 = 1.0, s1 = 1.0;
      if ( k0 < 1.0 ) s0 = jpSunShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowBias, jpC0, jpDx, jpDy );
      if ( k0 > 0.0 ) {
        float e1 = max( abs( jpC1.x - 0.5 ), abs( jpC1.y - 0.5 ) ) * 2.0;
        s1 = getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, 1.0, directionalLightShadows[ 1 ].shadowBias, 1.0, vDirectionalShadowCoord[ 1 ] );
        s1 = mix( s1, 1.0, smoothstep( 0.82, 1.0, e1 ) );
      }
      jpSh = mix( s0, s1, k0 );
    }
    vec3 jpWP = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
    jpSh *= jpCloudShade( jpWP );
    #ifdef JP_LEAF
      /* 역광에 비치는 잎: 해를 바라보고 볼수록 연둣빛으로 환해짐 */
      float jpBack = pow( saturate( dot( - geometryViewDir, directLight.direction ) ), 3.0 );
      float jpThru = saturate( dot( - geometryNormal, directLight.direction ) );
      reflectedLight.directDiffuse += directLight.color * mix( 0.25, 1.0, jpSh ) * material.diffuseColor * vec3( 1.15, 1.2, 0.62 ) * ( jpBack * 0.85 + jpThru * 0.4 ) * RECIPROCAL_PI;
    #endif
    directLight.color *= jpSh;
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
#elif ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )`;

let installed = false;

/** 렌더러를 만들기 전에 한 번 부름 (WebGL 빌드 전용) */
export function installAtmosphere(): void {
  if (installed) return;
  installed = true;
  const C = THREE.ShaderChunk as unknown as Record<string, string>;
  C.fog_pars_vertex = FOG_PARS_VERT;
  C.fog_vertex = FOG_VERT;
  C.fog_pars_fragment = FOG_PARS_FRAG;
  C.fog_fragment = FOG_FRAG;
  C.shadowmap_pars_fragment = C.shadowmap_pars_fragment + SHADOW_PARS;
  C.lights_pars_begin = C.lights_pars_begin + LAMP_PARS;
  if (!C.lights_fragment_begin.includes(DIR_OLD_HEAD)) console.warn('[Atmosphere] three 의 조명 셰이더 형식이 달라 그림자 이음을 건너뜀');
  C.lights_fragment_begin = C.lights_fragment_begin.replace(DIR_OLD_HEAD, DIR_NEW);
  THREE.Material.prototype.onBeforeCompile = function (shader: { uniforms: Record<string, THREE.IUniform> }): void {
    Object.assign(shader.uniforms, ATMO);
  } as THREE.Material['onBeforeCompile'];
}
