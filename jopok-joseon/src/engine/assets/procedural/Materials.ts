import * as THREE from 'three';
import { GROUND_GLSL, KIT_GLSL, KIT_TEX, LAYERS, LAYER_SIZE, PART_GLSL, SURF, type KitSheet, type SurfaceName } from '../../SurfaceTextures';

/**
 * 절차적 에셋이 공유하는 머티리얼.
 * StaticBatcher 는 머티리얼 참조가 같은 메쉬끼리 병합하므로, 절차적 빌더는 가능한 한 여기 있는 인스턴스만 씁니다.
 * 규약: standard / metal / lantern / paper / foliage / ice / character 를 쓰는 지오메트리는 non-indexed 이고
 * position·normal·color 세 속성만 가집니다 (캐릭터는 + skinIndex/skinWeight).
 *
 * M3 계절: standard·foliage·ice 는 onBeforeCompile 로 눈 덮임(uSnow)·젖음(uWet)을 셰이더에 주입합니다.
 * 유니폼 객체는 모든 머티리얼이 공유하므로 setSeasonState 한 번이면 배칭·인스턴싱된 메시까지 바뀝니다.
 * 캐릭터·말·무기는 눈이 쌓이면 안 되므로 character(계절 셰이더 없음)를 씁니다.
 */
export const MAT = {
  /** 기본 — 정점 색상 (건물·소품 대부분). 각진 부품은 면 법선, 둥근 부품은 이어지는 법선. 눈·젖음 적용 */
  standard: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }),
  /** 인물·말·들고 다니는 무기 — standard 와 같은 모양, 계절 셰이더 없음 */
  character: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, flatShading: true }),
  /** 사람과 짐승의 몸 — 이어지는 음영 + 옷감 결, 계절 셰이더 없음 */
  body: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 }),
  /** 활엽수 잎 — 정점 색 = [명도, 명도×난수, 명도×색조]; 계절 색은 유니폼이 정함. 겨울엔 visible=false */
  foliage: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, flatShading: true }),
  /** 블렌더 모형의 줄기·바위·대나무 — standard 와 같되 둥글게 이어지는 음영 */
  natural: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }),
  /** 활엽수 잎 카드 (foliage 와 같은 계절 색 규약, 겨울엔 안 보임) */
  leafCard: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.4, alphaToCoverage: true }),
  /** 늘푸른 잎 카드 (솔잎·댓잎·동백) — 정점 색 그대로 */
  everCard: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.4, alphaToCoverage: true }),
  /** 풀 카드 — 계절 풀빛 */
  grassCard: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.35, alphaToCoverage: true }),
  /** 얼음 덩이 — 반투명 옅은 푸른빛 */
  ice: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 0.05, flatShading: true, transparent: true, opacity: 0.8 }),
  /** 금속 — 환도 날, 조총 총열, 투구, 대종 */
  metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.65, flatShading: true }),
  /** 블렌더로 빚은 인물·짐승 — 옷감 결 + 주름·이목구비 그림판(aKit) */
  figure: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0 }),
  beast: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0 }),
  /** 블렌더로 만든 쇠붙이 — 이어지는 음영 */
  steel: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.7 }),
  /** 초롱·등 — 밤에 emissiveIntensity 가 올라갑니다 */
  lantern: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, emissive: new THREE.Color(0xffa850), emissiveIntensity: 0, flatShading: true }),
  /** 창호지 창 — 밤에 은은하게 빛납니다 */
  paper: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, emissive: new THREE.Color(0xffc27a), emissiveIntensity: 0, flatShading: true }),
};

for (const [k, m] of Object.entries(MAT)) m.name = `proc_${k}`;

/** 0(낮)~1(깊은 밤) */
export function setNightGlow(night01: number): void {
  const n = Math.max(0, Math.min(1, night01));
  MAT.lantern.emissiveIntensity = 2.4 * n;
  MAT.paper.emissiveIntensity = 0.5 * n;
}

let palette: Record<string, string> = {};
export function setPalette(p: Record<string, string>): void {
  palette = { ...p };
}
/** 매니페스트 팔레트 색 (없으면 fallback) */
export function pal(name: string, fallback = '#888888'): string {
  return palette[name] ?? fallback;
}

/** 모든 절차적 머티리얼을 순회 (렌더러 사전 컴파일·디버그용) */
export function allSharedMaterials(): THREE.Material[] {
  return Object.values(MAT);
}

// ───────────────────────── M3 계절 셰이더 ─────────────────────────

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

/** 모든 계절 머티리얼이 참조를 공유하는 유니폼 (값만 바꾸면 재컴파일 없이 반영) */
export const SEASON_UNIFORMS = {
  uSnow: { value: 0 },
  uWet: { value: 0 },
  uLeafA: { value: new THREE.Color('#355f27') },
  uLeafB: { value: new THREE.Color('#4c7a32') },
  uLeafBloom: { value: new THREE.Color('#4c7a32') },
  uBloomFrac: { value: 0 },
  /** 땅 위 풀빛 (계절) */
  uGrassTint: { value: new THREE.Color(1, 1, 1) },
};

const SEASON_PARS = /* glsl */ `
uniform float uSnow;
uniform float uWet;
float jpSeasonHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float jpSeasonNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(jpSeasonHash(i), jpSeasonHash(i + vec2(1.0, 0.0)), f.x),
             mix(jpSeasonHash(i + vec2(0.0, 1.0)), jpSeasonHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

const LEAF_PARS = /* glsl */ `
uniform vec3 uLeafA;
uniform vec3 uLeafB;
uniform vec3 uLeafBloom;
uniform float uBloomFrac;
`;

/* 정점 색: r = 명도, g/r = 덩어리 난수(꽃·단풍 반점 밀도), b/r = 색조(A↔B). 면 단위 명도 흔들림은 세 채널에 같이 곱해지므로 비율은 보존됨 */
/** 잎 그림판: 색 비율(0.4 = 1.0) × 정점 색. 멀어질수록 잎이 성겨 보이지 않게 투명도를 보정 */
const CARD_COLOR = /* glsl */ `
#ifdef USE_MAP
  {
    vec4 lt = texture2D(map, vMapUv);
    vec2 lx = dFdx(vMapUv) * vec2(2048.0, 1024.0), ly = dFdy(vMapUv) * vec2(2048.0, 1024.0);
    float lLod = max(0.0, 0.5 * log2(max(dot(lx, lx), dot(ly, ly))));
    diffuseColor.rgb *= lt.rgb * 2.5;
    diffuseColor.a *= min(1.0, lt.a * (1.0 + lLod * 0.3));
  }
#endif
`;
const CARD_WIND = /* glsl */ `
{
#ifdef USE_INSTANCING
  vec3 jO = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
#else
  vec3 jO = modelMatrix[3].xyz;
#endif
  float jT = uJpTime.x, jK = 0.3 + uJpTime.y + uJpTime.z * 1.6;
  float jP = dot(jO.xz, vec2(0.11, 0.075));
  // 바람결: 들판을 가로질러 흐르는 세기 물결
  float jG = 0.55 + 0.45 * sin(jT * 0.55 - jP * 0.9) * sin(jT * 0.23 + jP * 0.4);
#ifdef JP_GRASS
  // 멀리 있는 풀은 스르르 작아짐
  transformed *= 1.0 - smoothstep(24.0, 33.0, distance(jO.xz, cameraPosition.xz));
  float jH = max(transformed.y, 0.0);
  transformed.xz += (vec2(0.10, 0.05) * jG + vec2(sin(jT * 2.1 + jP * 6.0 + transformed.x * 2.0), cos(jT * 1.7 + jP * 5.0)) * 0.06) * jK * jH * 1.6;
#else
  float jH = min(max(transformed.y, 0.0), 9.0);
  transformed.xz += vec2(sin(jT * 0.9 + jP) + 0.6, cos(jT * 0.7 + jP * 1.3)) * jK * jG * 0.0022 * jH * jH;
  transformed += normal * sin(jT * 2.7 + dot(position, vec3(2.3, 1.7, 2.9)) + jP) * 0.05 * jK * jG;
  transformed.y += sin(jT * 3.4 + dot(position, vec3(3.1, 0.9, 1.9))) * 0.025 * jK;
#endif
}
`;

const LEAF_COLOR = /* glsl */ `
#if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
  {
    float lShade = max(vColor.r, 0.001);
    float lRnd = vColor.g / lShade;
    float lHue = clamp(vColor.b / lShade, 0.0, 1.0);
    vec3 lc = mix(uLeafA, uLeafB, lHue);
    vec3 lWP = cameraPosition + (vec4(-vViewPosition, 0.0) * viewMatrix).xyz;
    float lCell = jpSeasonNoise(lWP.xz * 3.1 + vec2(lWP.y * 2.3, -lWP.y * 1.7));
    lc = mix(lc, uLeafBloom, smoothstep(0.0, 0.04, lCell - (1.0 - uBloomFrac * 3.2 * lRnd)) * step(0.001, uBloomFrac));
    diffuseColor.rgb = diffuse * lc * (lShade * 1.25);
  }
#endif
`;

/*
 * 세계 법선·위치는 조각 셰이더에서 뷰 공간 값으로 복원 (정점 셰이더를 건드리지 않음 → 일반·인스턴싱·배칭·플랫 셰이딩 모두 동작).
 * R = viewMatrix 의 회전 → world = R^T * view = vec4(view,0) * viewMatrix
 */
const SEASON_APPLY = /* glsl */ `
  {
    vec3 sWN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
    vec3 sWP = cameraPosition + (vec4(-vViewPosition, 0.0) * viewMatrix).xyz;
    float sCover = 0.0;
#ifdef JP_SNOW
    if (uSnow > 0.001) {
      float sN = jpSeasonNoise(sWP.xz * 0.45) * 0.65 + jpSeasonNoise(sWP.xz * 2.3) * 0.35;
      float sT = mix(1.3, 0.28, uSnow);
      sCover = smoothstep(sT - 0.12, sT + 0.12, sWN.y + (sN - 0.5) * 0.4) * smoothstep(0.0, 0.08, uSnow);
      vec3 snowCol = vec3(0.9, 0.93, 0.97) * (0.92 + 0.08 * sN);
      diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, sCover);
    }
#endif
#ifdef JP_WET
    float wK = uWet * (0.55 + 0.45 * clamp(sWN.y, 0.0, 1.0)) * (1.0 - sCover);
    diffuseColor.rgb *= 1.0 - 0.3 * wK;
#endif
#ifdef STANDARD
#ifdef JP_SNOW
    roughnessFactor = mix(roughnessFactor, 0.82, sCover);
    metalnessFactor = mix(metalnessFactor, 0.0, sCover);
#endif
#ifdef JP_WET
    roughnessFactor = mix(roughnessFactor, 0.32, wK);
#endif
#endif
  }
`;

/** 정점 속성 없이 상자 투영으로 재질을 얹음 (단위 상자를 늘려 쓰는 실내 가구·벽) */
function boxVert(name: SurfaceName): { vertPars: string; vert: string } {
  return {
    vertPars: 'varying vec3 vTexC;\n',
    vert: /* glsl */ `
  {
    vec3 jpS = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
    vec3 jpP = position * jpS, jpA = abs(normal);
    vec2 jpU = jpP.xy, jpE = jpS.xy;
    if (jpA.x > 0.6) { jpU = jpP.zy; jpE = jpS.zy; } else if (jpA.y > 0.6) { jpU = jpP.xz; jpE = jpS.xz; }
    ${name === 'wood' ? 'if (jpE.x > jpE.y) jpU = jpU.yx;' : ''}
    vTexC = vec3(jpU / ${LAYER_SIZE[name].toFixed(3)} + modelMatrix[3].xz * 0.37, ${(LAYERS.indexOf(name) + 1).toFixed(1)});
  }
`,
  };
}

export interface SeasonShadingOpts {
  /** surface: 'part' 와 함께 — 지오메트리에 aTex 가 없을 때 쓸 재질 */
  box?: SurfaceName;
  /** 위를 향한 면에 눈 (기본 true) */
  snow?: boolean;
  /** 비에 젖음 (기본 true) */
  wet?: boolean;
  /** 활엽수 잎 계절 색 (정점 색 규약은 MAT.foliage 참고) */
  leaf?: boolean;
  /** 블렌더로 구운 재질: part = 건물·소품 부품(aTex), ground = 땅(aGround), road = 길 */
  surface?: 'part' | 'ground' | 'road';
  /** 잎 그림판 카드: 바람에 흔들리고, 볕이 비쳐 듦 */
  card?: 'tree' | 'grass';
  /** 블렌더로 구운 주름·채색 그림판 (정점 속성 aKit) */
  kit?: KitSheet;
}

/**
 * MeshStandardMaterial / MeshLambertMaterial / MeshPhongMaterial 에 계절 셰이더(눈·젖음)를 주입합니다.
 * 같은 옵션끼리 같은 프로그램을 공유하며(customProgramCacheKey), 이후 값 변경은 SEASON_UNIFORMS 갱신만으로 반영됩니다.
 * 월드(지형·도로 등) 머티리얼에도 그대로 쓸 수 있습니다: enableSeasonShading(terrainMat).
 */
export function enableSeasonShading(material: THREE.Material, opts: SeasonShadingOpts = {}): void {
  const m = material as THREE.Material & { isMeshStandardMaterial?: boolean; isMeshLambertMaterial?: boolean; isMeshPhongMaterial?: boolean };
  if (!m.isMeshStandardMaterial && !m.isMeshLambertMaterial && !m.isMeshPhongMaterial) return;
  if (m.userData.jpSeason) return;
  const snow = opts.snow !== false;
  const wet = opts.wet !== false;
  const leaf = !!opts.leaf;
  const surf = opts.surface;
  const card = opts.card;
  const key = `jpSeason|${snow ? 's' : ''}${wet ? 'w' : ''}${leaf ? 'l' : ''}|${surf ?? ''}|${card ?? ''}|${opts.box ?? ''}|${opts.kit ?? ''}`;
  m.userData.jpSeason = key;
  // 이 모듈은 렌더러보다 먼저 읽히므로, 대기 값을 붙이는 공통 처리(원형 메서드)는 컴파일할 때 찾아 씀
  const own = Object.prototype.hasOwnProperty.call(m, 'onBeforeCompile') ? m.onBeforeCompile : null;
  const prevKey = m.customProgramCacheKey;
  m.onBeforeCompile = (shader, renderer) => {
    (own ?? THREE.Material.prototype.onBeforeCompile).call(m, shader, renderer);
    shader.uniforms.uSnow = SEASON_UNIFORMS.uSnow;
    shader.uniforms.uWet = SEASON_UNIFORMS.uWet;
    let defs = '';
    if (snow) defs += '#define JP_SNOW\n';
    if (wet) defs += '#define JP_WET\n';
    if (leaf || card) defs += '#define JP_LEAF\n';
    if (surf === 'road') defs += '#define JP_ROAD\n';
    let fs = shader.fragmentShader.replace('#include <common>', `#include <common>\n${defs}${SEASON_PARS}${leaf ? LEAF_PARS : ''}`);
    if (leaf) {
      shader.uniforms.uLeafA = SEASON_UNIFORMS.uLeafA;
      shader.uniforms.uLeafB = SEASON_UNIFORMS.uLeafB;
      shader.uniforms.uLeafBloom = SEASON_UNIFORMS.uLeafBloom;
      shader.uniforms.uBloomFrac = SEASON_UNIFORMS.uBloomFrac;
      fs = fs.replace('#include <color_fragment>', `#include <color_fragment>\n${LEAF_COLOR}`);
    }
    if (card) {
      if (card === 'grass') {
        shader.uniforms.uGrassTint = SEASON_UNIFORMS.uGrassTint;
        fs = fs.replace('#include <common>', '#include <common>\nuniform vec3 uGrassTint;');
      }
      fs = fs
        .replace('#include <map_fragment>', '')
        .replace('#include <alphatest_fragment>', `${CARD_COLOR}${card === 'grass' ? '\ndiffuseColor.rgb *= uGrassTint;' : ''}\n#include <alphatest_fragment>`)
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec4 uJpTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${card === 'grass' ? '#define JP_GRASS\n' : ''}${CARD_WIND}`);
    }
    fs = fs.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${SEASON_APPLY}`);
    if (surf) {
      const G = opts.box ? { ...PART_GLSL, ...boxVert(opts.box) } : surf === 'part' ? PART_GLSL : GROUND_GLSL;
      Object.assign(shader.uniforms, SURF);
      shader.uniforms.uGrassTint = SEASON_UNIFORMS.uGrassTint;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${G.vertPars}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${G.vert}`);
      fs = fs
        .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${G.fragPars}`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${G.color}`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${G.rough}`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${opts.kit ? KIT_GLSL.normal : ''}${G.normal}`);
      if (opts.kit) {
        Object.assign(shader.uniforms, KIT_TEX[opts.kit]);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nattribute vec2 aKit;\nvarying vec2 vKit;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvKit = aKit;');
        fs = fs
          .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${KIT_GLSL.pars}`)
          .replace('#include <roughnessmap_fragment>', `${KIT_GLSL.color}\n#include <roughnessmap_fragment>`);
      }
    }
    shader.fragmentShader = fs;
  };
  m.customProgramCacheKey = () => `${prevKey.call(m)}|${key}`;
  m.needsUpdate = true;
}

enableSeasonShading(MAT.standard, { surface: 'part' });
enableSeasonShading(MAT.foliage, { leaf: true });
enableSeasonShading(MAT.natural, { surface: 'part' });
enableSeasonShading(MAT.leafCard, { leaf: true, card: 'tree' });
enableSeasonShading(MAT.everCard, { card: 'tree' });
enableSeasonShading(MAT.grassCard, { card: 'grass' });
enableSeasonShading(MAT.ice, { wet: false });
enableSeasonShading(MAT.body, { snow: false, wet: false, surface: 'part' });
enableSeasonShading(MAT.figure, { snow: false, wet: false, surface: 'part', kit: 'people' });
enableSeasonShading(MAT.beast, { snow: false, wet: false, surface: 'part', kit: 'animals' });

interface LeafPalette { a: string; b: string; bloom: string; bloomFrac: number; grass: [number, number, number] }
const LEAF: Record<Season, LeafPalette> = {
  // 봄: 연둣빛 새잎 + 드문드문 꽃빛
  spring: { a: '#8fbf4e', b: '#b5d468', bloom: '#eebccb', bloomFrac: 0.08, grass: [0.98, 1.06, 0.8] },
  // 여름: 짙은 초록
  summer: { a: '#355f27', b: '#4c7a32', bloom: '#4c7a32', bloomFrac: 0, grass: [0.8, 0.98, 0.7] },
  // 가을: 감빛 붉은 잎 ↔ 노란 잎 (일부 갈빛)
  autumn: { a: '#c0461f', b: '#d9a336', bloom: '#8a5a2a', bloomFrac: 0.08, grass: [1.3, 1.0, 0.62] },
  // 겨울: 잎 숨김 (색은 갈빛 — 혹시 보일 때 대비)
  winter: { a: '#7a5a34', b: '#8f7446', bloom: '#7a5a34', bloomFrac: 0, grass: [1.36, 1.06, 0.84] },
};

const seasonState = { season: '' as Season | '', snow: -1, wet: -1 };

/**
 * 공유 머티리얼만 바꾸는 계절 적용. 매 프레임 불러도 됨 (값이 거의 같으면 아무것도 안 함).
 * snow01 은 쌓인 눈 양(TimeWeatherSystem.snowCover 권장), wet01 은 젖음(TimeWeatherSystem.wetness 권장).
 */
export function setSeasonState(season: Season, snow01: number, wet01: number): void {
  const s = Math.max(0, Math.min(1, Number.isFinite(snow01) ? snow01 : 0));
  const w = Math.max(0, Math.min(1, Number.isFinite(wet01) ? wet01 : 0));
  if (season !== seasonState.season) {
    seasonState.season = season;
    const p = LEAF[season] ?? LEAF.summer;
    SEASON_UNIFORMS.uLeafA.value.set(p.a);
    SEASON_UNIFORMS.uLeafB.value.set(p.b);
    SEASON_UNIFORMS.uLeafBloom.value.set(p.bloom);
    SEASON_UNIFORMS.uBloomFrac.value = p.bloomFrac;
    SEASON_UNIFORMS.uGrassTint.value.setRGB(p.grass[0], p.grass[1], p.grass[2]);
    MAT.foliage.visible = season !== 'winter';
    MAT.leafCard.visible = season !== 'winter';
  }
  if (Math.abs(s - seasonState.snow) > 0.004 || (s === 0) !== (seasonState.snow === 0)) {
    seasonState.snow = s;
    SEASON_UNIFORMS.uSnow.value = s;
  }
  if (Math.abs(w - seasonState.wet) > 0.004 || (w === 0) !== (seasonState.wet === 0)) {
    seasonState.wet = w;
    SEASON_UNIFORMS.uWet.value = w;
  }
}

/** 현재 적용된 계절 상태 (디버그) */
export function getSeasonState(): { season: Season | ''; snow: number; wet: number } {
  return { ...seasonState };
}
