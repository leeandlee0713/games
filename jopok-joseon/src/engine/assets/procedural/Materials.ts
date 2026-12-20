import * as THREE from 'three';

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
  /** 기본 — 정점 색상, 플랫 셰이딩 (건물·소품 대부분). 눈·젖음 적용 */
  standard: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, flatShading: true }),
  /** 인물·말·들고 다니는 무기 — standard 와 같은 모양, 계절 셰이더 없음 */
  character: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, flatShading: true }),
  /** 활엽수 잎 — 정점 색 = [명도, 명도×난수, 명도×색조]; 계절 색은 유니폼이 정함. 겨울엔 visible=false */
  foliage: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, flatShading: true }),
  /** 얼음 덩이 — 반투명 옅은 푸른빛 */
  ice: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 0.05, flatShading: true, transparent: true, opacity: 0.8 }),
  /** 금속 — 환도 날, 조총 총열, 투구, 대종 */
  metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.65, flatShading: true }),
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

export interface SeasonShadingOpts {
  /** 위를 향한 면에 눈 (기본 true) */
  snow?: boolean;
  /** 비에 젖음 (기본 true) */
  wet?: boolean;
  /** 활엽수 잎 계절 색 (정점 색 규약은 MAT.foliage 참고) */
  leaf?: boolean;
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
  const key = `jpSeason|${snow ? 's' : ''}${wet ? 'w' : ''}${leaf ? 'l' : ''}`;
  m.userData.jpSeason = key;
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey;
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer);
    shader.uniforms.uSnow = SEASON_UNIFORMS.uSnow;
    shader.uniforms.uWet = SEASON_UNIFORMS.uWet;
    let defs = '';
    if (snow) defs += '#define JP_SNOW\n';
    if (wet) defs += '#define JP_WET\n';
    let fs = shader.fragmentShader.replace('#include <common>', `#include <common>\n${defs}${SEASON_PARS}${leaf ? LEAF_PARS : ''}`);
    if (leaf) {
      shader.uniforms.uLeafA = SEASON_UNIFORMS.uLeafA;
      shader.uniforms.uLeafB = SEASON_UNIFORMS.uLeafB;
      shader.uniforms.uLeafBloom = SEASON_UNIFORMS.uLeafBloom;
      shader.uniforms.uBloomFrac = SEASON_UNIFORMS.uBloomFrac;
      fs = fs.replace('#include <color_fragment>', `#include <color_fragment>\n${LEAF_COLOR}`);
    }
    fs = fs.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${SEASON_APPLY}`);
    shader.fragmentShader = fs;
  };
  m.customProgramCacheKey = () => `${prevKey.call(m)}|${key}`;
  m.needsUpdate = true;
}

enableSeasonShading(MAT.standard);
enableSeasonShading(MAT.foliage, { leaf: true });
enableSeasonShading(MAT.ice, { wet: false });

interface LeafPalette { a: string; b: string; bloom: string; bloomFrac: number }
const LEAF: Record<Season, LeafPalette> = {
  // 봄: 연둣빛 새잎 + 드문드문 꽃빛
  spring: { a: '#8fbf4e', b: '#b5d468', bloom: '#eebccb', bloomFrac: 0.08 },
  // 여름: 짙은 초록
  summer: { a: '#355f27', b: '#4c7a32', bloom: '#4c7a32', bloomFrac: 0 },
  // 가을: 감빛 붉은 잎 ↔ 노란 잎 (일부 갈빛)
  autumn: { a: '#c0461f', b: '#d9a336', bloom: '#8a5a2a', bloomFrac: 0.08 },
  // 겨울: 잎 숨김 (색은 갈빛 — 혹시 보일 때 대비)
  winter: { a: '#7a5a34', b: '#8f7446', bloom: '#7a5a34', bloomFrac: 0 },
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
    MAT.foliage.visible = season !== 'winter';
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
