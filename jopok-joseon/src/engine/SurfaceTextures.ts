import * as THREE from 'three';

/**
 * 블렌더로 구운 재질 타일 (tools/blender/bake_textures.py → pack_textures.mjs).
 * 두 장의 세로로 긴 그림을 읽어 층마다 한 재질인 배열 텍스처로 올립니다.
 *  - uSurfCol: 색 비율 (102/255 = 1.0) — 정점 색에 곱함
 *  - uSurfNrm: R,G = 법선 xy, B = 틈새 그늘
 */
export const LAYERS = ['soil', 'grass', 'gravel', 'rock', 'wood', 'plaster', 'giwa', 'thatch', 'rubble', 'granite', 'cloth', 'bark', 'paving'] as const;
export type SurfaceName = (typeof LAYERS)[number];
/** 타일 한 장이 덮는 크기 (m) — 굽는 스크립트의 S 와 같음 */
export const LAYER_SIZE: Record<SurfaceName, number> = {
  soil: 2.5, grass: 1.6, gravel: 1.6, rock: 4, wood: 1, plaster: 2, giwa: 1.2, thatch: 1.2, rubble: 2, granite: 1.5, cloth: 0.24, bark: 1, paving: 3,
};
const N = 512;

function arrayTex(data: Uint8Array, n: number): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(data, n, n, LAYERS.length);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = n > 1;
  if (n === 1) t.minFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

function flat(r: number, g: number, b: number): THREE.DataArrayTexture {
  const d = new Uint8Array(LAYERS.length * 4);
  for (let i = 0; i < LAYERS.length; i++) d.set([r, g, b, 255], i * 4);
  return arrayTex(d, 1);
}

/** 모든 재질 셰이더가 참조를 공유 (그림을 다 읽으면 값만 바뀜) */
export const SURF = {
  uSurfCol: { value: flat(102, 102, 102) },
  uSurfNrm: { value: flat(128, 128, 255) },
};

async function strip(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const cv = document.createElement('canvas');
  cv.width = N;
  cv.height = N;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  const out = new Uint8Array(N * N * 4 * LAYERS.length);
  const row = N * 4;
  for (let i = 0; i < LAYERS.length; i++) {
    g.drawImage(bmp, 0, i * N, N, N, 0, 0, N, N);
    const d = g.getImageData(0, 0, N, N).data;
    // 그림은 위에서 아래로, 텍스처는 아래(v=0)에서 위로
    for (let y = 0; y < N; y++) out.set(d.subarray((N - 1 - y) * row, (N - y) * row), i * N * row + y * row);
  }
  bmp.close();
  return out;
}

export async function loadSurfaces(base: string): Promise<void> {
  try {
    const [c, n] = await Promise.all([strip(`${base}assets/surface/surf_col.jpg`), strip(`${base}assets/surface/surf_nrm.jpg`)]);
    SURF.uSurfCol.value.dispose();
    SURF.uSurfNrm.value.dispose();
    SURF.uSurfCol.value = arrayTex(c, N);
    SURF.uSurfNrm.value = arrayTex(n, N);
  } catch (err) {
    console.warn('재질 텍스처를 읽지 못해 색만으로 그린다', err);
  }
}

// ───────────── 색 → 재질 ─────────────

const REFS: [string, SurfaceName][] = [
  ['#3e4248', 'giwa'], ['#2b2e33', 'giwa'], ['#33373c', 'giwa'],
  ['#6b4a2b', 'wood'], ['#4a321d', 'wood'], ['#7a5a3a', 'wood'], ['#5a3a22', 'wood'], ['#3a2a1a', 'wood'], ['#8a5a32', 'wood'], ['#5a4632', 'wood'],
  ['#2e2016', 'wood'], ['#6b3324', 'wood'], ['#5a2a1e', 'wood'], ['#9b3a2a', 'wood'], ['#3d6b5a', 'wood'], ['#7a2a1e', 'wood'], ['#8a3b2b', 'wood'], ['#6e5238', 'wood'],
  ['#e6dfcc', 'plaster'], ['#d2ccbf', 'plaster'], ['#b89466', 'plaster'], ['#d9cfb0', 'plaster'], ['#cdbf9e', 'plaster'],
  ['#c2a160', 'thatch'], ['#a68a52', 'thatch'], ['#c8ac6a', 'thatch'], ['#8a7048', 'thatch'], ['#b8995a', 'thatch'],
  ['#9a958b', 'granite'], ['#77736b', 'granite'], ['#b3ada2', 'granite'], ['#8a8478', 'granite'], ['#57544f', 'granite'], ['#bdb7aa', 'granite'],
  ['#8a4a2e', 'bark'], ['#5d5040', 'bark'], ['#6a5a48', 'bark'], ['#5a5048', 'bark'],
];
const refC = REFS.map(([h, s]) => ({ c: new THREE.Color(h), s }));
const cache = new Map<number, SurfaceName | null>();

/** 부품 색으로 재료를 짐작 (밝기만 조금 다른 색도 같은 재료로). 어느 것과도 멀면 null */
export function surfaceOf(c: THREE.Color): SurfaceName | null {
  const key = c.getHex();
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const len = Math.hypot(c.r, c.g, c.b) + 0.004;
  let best = 0.17;
  let out: SurfaceName | null = null;
  for (const { c: r, s } of refC) {
    const rr = r.r * r.r + r.g * r.g + r.b * r.b;
    const k = Math.max(0.74, Math.min(1.3, (c.r * r.r + c.g * r.g + c.b * r.b) / rr));
    const d = Math.hypot(c.r - k * r.r, c.g - k * r.g, c.b - k * r.b) / len;
    if (d < best) { best = d; out = s; }
  }
  cache.set(key, out);
  return out;
}

// ───────────── 셰이더 조각 ─────────────

const COMMON = /* glsl */ `
uniform highp sampler2DArray uSurfCol;
uniform highp sampler2DArray uSurfNrm;
vec3 jpBump(vec3 N, vec2 st0, vec2 st1, vec3 m) {
  vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition);
  vec3 a = cross(q1, N), b = cross(N, q0);
  vec3 T = a * st0.x + b * st1.x, B = a * st0.y + b * st1.y;
  float det = max(dot(T, T), dot(B, B));
  float k = det == 0.0 ? 0.0 : inversesqrt(det);
  return normalize(T * (m.x * k) + B * (m.y * k) + N * m.z);
}
`;

/** 부품용: aTex = (u, v, 층+1) — MeshBuilder 가 채움. 없으면 0 이라 아무 일도 안 함 */
export const PART_GLSL = {
  vertPars: 'attribute vec3 aTex;\nvarying vec3 vTexC;\n',
  vert: 'vTexC = aTex;\n',
  fragPars: `varying vec3 vTexC;\n${COMMON}`,
  color: /* glsl */ `
  vec2 jpD0 = dFdx(vTexC.xy), jpD1 = dFdy(vTexC.xy);
  vec3 jpM = vec3(0.0, 0.0, 1.0);
  float jpRough = 0.0;
  if (vTexC.z > 0.5) {
    float jpL = floor(vTexC.z + 0.5) - 1.0;
    vec3 jpUv = vec3(vTexC.xy, jpL);
    vec3 jpC = textureGrad(uSurfCol, jpUv, jpD0, jpD1).rgb * 2.5;
    vec3 jpN = textureGrad(uSurfNrm, jpUv, jpD0, jpD1).rgb;
    if (jpL == 6.0) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.040, 0.044, 0.048), 0.6);
    // 기와는 하늘빛을 받아 은회색으로 뜸 · 다듬은 돌과 회벽은 요철이 얕음
    diffuseColor.rgb *= jpC * mix(1.0, jpN.b, 0.7) * (jpL == 6.0 ? 2.5 : 1.0);
    jpM.xy = (jpN.rg - 0.5019) * (jpL == 9.0 ? 0.7 : jpL == 5.0 ? 1.3 : jpL == 3.0 ? 1.5 : 1.9);
    jpM.z = sqrt(max(0.05, 1.0 - dot(jpM.xy, jpM.xy)));
    // 기와는 비스듬한 볕에 은은히 번들거림
    jpRough = jpL == 6.0 ? -0.34 : jpL == 9.0 ? -0.08 : jpL == 4.0 ? -0.1 : 0.0;
  }
`,
  normal: 'if (vTexC.z > 0.5) normal = jpBump(normal, jpD0, jpD1, jpM);\n',
  rough: 'roughnessFactor = clamp(roughnessFactor + jpRough, 0.05, 1.0);\n',
};

function kitFlat(r: number, g: number, b: number): THREE.Texture {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}

/** 인물·짐승 그림판: uKitNrm = 주름 법선(RG)+그늘(B), uKitCol = 색 배율(0.4 = 1.0) 또는 고유색(A 로 구분) */
const kitSet = () => ({ uKitNrm: { value: kitFlat(128, 128, 255) }, uKitCol: { value: kitFlat(102, 102, 102) } });
export const KIT_TEX = { people: kitSet(), animals: kitSet() };
export type KitSheet = keyof typeof KIT_TEX;

export const KIT_GLSL = {
  pars: /* glsl */ `
varying vec2 vKit;
uniform sampler2D uKitNrm;
uniform sampler2D uKitCol;
`,
  color: /* glsl */ `
  vec3 kitN = texture2D(uKitNrm, vKit).rgb;
  {
    vec4 kitC = texture2D(uKitCol, vKit);
    diffuseColor.rgb = mix(diffuseColor.rgb * kitC.rgb * 2.5, kitC.rgb, clamp((1.0 - kitC.a) * 2.0, 0.0, 1.0)) * mix(0.25, 1.0, kitN.b);
  }
`,
  normal: /* glsl */ `
  {
    vec2 kM = (kitN.rg - 0.50196) * 2.0;
    vec2 k0 = dFdx(vKit), k1 = dFdy(vKit);
    vec3 kq0 = dFdx(-vViewPosition), kq1 = dFdy(-vViewPosition);
    vec3 ka = cross(kq1, normal), kb = cross(normal, kq0);
    vec3 kT = ka * k0.x + kb * k1.x, kB = ka * k0.y + kb * k1.y;
    kT *= inversesqrt(max(dot(kT, kT), 1e-20));
    kB *= inversesqrt(max(dot(kB, kB), 1e-20));
    normal = normalize(kT * kM.x + kB * kM.y + normal * sqrt(max(0.04, 1.0 - dot(kM, kM))));
  }
`,
};

/** 땅·길: 세계 좌표로 깔고, 흙·풀·자갈·바위를 무게(aGround)에 따라 결이 맞물리게 섞음 */
export const GROUND_GLSL = {
  vertPars: 'attribute vec4 aGround;\nvarying vec4 vGround;\nvarying vec3 vGPos;\n',
  vert: 'vGround = aGround;\nvGPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n',
  fragPars: `varying vec4 vGround;\nvarying vec3 vGPos;\nuniform vec3 uGrassTint;\n${COMMON}
void jpLayer(float L, vec2 p, vec2 dx, vec2 dy, float w, float mixK, inout vec3 cs, inout vec3 ns, inout float ws) {
  if (w < 0.02) return;
  vec3 a = textureGrad(uSurfCol, vec3(p, L), dx, dy).rgb;
  vec3 n = textureGrad(uSurfNrm, vec3(p, L), dx, dy).rgb;
  // 되풀이 무늬가 보이지 않게 크기와 방향이 다른 한 겹을 섞음
  vec2 q = mat2(0.79, 0.61, -0.61, 0.79) * p * 0.37 + 3.7;
  vec3 b = textureGrad(uSurfCol, vec3(q, L), dx * 0.37, dy * 0.37).rgb;
  a = mix(a, b, mixK) * 2.5;
  float k = w * (0.35 + dot(a, vec3(0.33)));
  k = k * k * k;
  cs += a * mix(1.0, n.b, 0.75) * k;
  ns += vec3((n.rg - 0.5019) * 1.35, 0.0) * k;
  ws += k;
}
`,
  color: /* glsl */ `
  // 지형 색표는 화면 색(sRGB)으로 적혀 있음 → 빛 계산용으로 되돌림
  diffuseColor.rgb = pow(max(diffuseColor.rgb, vec3(0.0)), vec3(2.2)) * 1.12;
  vec2 jpG = vGPos.xz;
  vec2 jpGx = dFdx(jpG), jpGy = dFdy(jpG);
  float jpN1 = jpSeasonNoise(jpG * 0.13), jpN2 = jpSeasonNoise(jpG * 0.71 + 9.0), jpN3 = jpSeasonNoise(jpG * 0.021);
  vec4 jpW = vGround;
#ifdef JP_ROAD
  // 길: 가장자리는 풀·흙과 들쭉날쭉 섞이고, 사람과 수레가 다닌 가운데는 단단하고 밝음
  float jpEdge = vGround.x + (jpN2 - 0.5) * 0.42 + (jpSeasonNoise(jpG * 3.3) - 0.5) * 0.2;
  if (jpEdge > 0.9) discard;
  jpW = vec4(1.0, 0.0, 0.16 + 0.5 * smoothstep(0.62, 0.86, jpN1), 0.0);
  diffuseColor.rgb *= mix(1.06, 0.84, smoothstep(0.55, 0.9, jpEdge)) * (0.9 + 0.2 * jpN2);
#else
  jpW.y *= 0.55 + 0.9 * jpN2;
#endif
  float jpMk = smoothstep(0.3, 0.7, jpN1) * 0.65;
  vec3 jpCs = vec3(0.0), jpNs = vec3(0.0);
  float jpWs = 0.0;
  jpLayer(0.0, jpG / 2.5, jpGx / 2.5, jpGy / 2.5, jpW.x, jpMk, jpCs, jpNs, jpWs);
  vec3 jpGc = vec3(0.0), jpGn = vec3(0.0);
  float jpGw = 0.0;
  jpLayer(1.0, jpG / 1.6, jpGx / 1.6, jpGy / 1.6, jpW.y, jpMk, jpGc, jpGn, jpGw);
  jpCs += jpGc * uGrassTint * 1.3;
  jpNs += jpGn;
  jpWs += jpGw;
  jpLayer(2.0, jpG / 1.6, jpGx / 1.6, jpGy / 1.6, jpW.z, jpMk, jpCs, jpNs, jpWs);
  if (jpW.w > 0.02) {
    vec3 gn = normalize(cross(dFdx(vGPos), dFdy(vGPos)));
    vec3 an = abs(gn);
    vec2 rp = an.y > 0.72 ? vGPos.xz : (an.x > an.z ? vGPos.zy : vGPos.xy);
    vec2 rx = an.y > 0.72 ? jpGx : (an.x > an.z ? dFdx(vGPos).zy : dFdx(vGPos).xy);
    vec2 ry = an.y > 0.72 ? jpGy : (an.x > an.z ? dFdy(vGPos).zy : dFdy(vGPos).xy);
    jpLayer(3.0, rp / 4.0, rx / 4.0, ry / 4.0, jpW.w, jpMk, jpCs, jpNs, jpWs);
  }
  if (jpWs > 0.0) diffuseColor.rgb *= jpCs / jpWs;
  diffuseColor.rgb *= 0.86 + 0.28 * jpN3;
  vec3 jpM = jpWs > 0.0 ? jpNs / jpWs : vec3(0.0);
  jpM.z = sqrt(max(0.05, 1.0 - dot(jpM.xy, jpM.xy)));
`,
  normal: 'normal = jpBump(normal, jpGx, jpGy, vec3(jpM.x, jpM.y, jpM.z));\n',
  rough: '',
};
