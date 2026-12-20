import * as THREE from 'three';

/**
 * 절차적 에셋이 공유하는 머티리얼.
 * StaticBatcher 는 머티리얼 참조가 같은 메쉬끼리 병합하므로, 절차적 빌더는 가능한 한 여기 있는 인스턴스만 씁니다.
 * 규약: standard / metal / lantern / paper 를 쓰는 지오메트리는 non-indexed 이고 position·normal·color 세 속성만 가집니다.
 */
export const MAT = {
  /** 기본 — 정점 색상, 플랫 셰이딩 (건물·인물·소품 대부분) */
  standard: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, flatShading: true }),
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
