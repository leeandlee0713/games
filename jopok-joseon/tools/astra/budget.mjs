/** 범주별 LOD0 삼각형 예산 · LOD 비율 · 텍스처 한도 (ASTRA_ASSET_SPEC.md 와 같은 표) */
export const BUDGET = {
  character: { tris: 12000, lods: [], tex: 2048 },
  vehicle: { tris: 15000, lods: [0.45, 0.15], tex: 2048 },
  building: { tris: 30000, lods: [0.4, 0.12], tex: 2048 },
  wall: { tris: 6000, lods: [0.4, 0.15], tex: 1024 },
  prop: { tris: 5000, lods: [0.45, 0.15], tex: 1024 },
  weapon: { tris: 3000, lods: [], tex: 1024 },
  impostor: { tris: 400, lods: [], tex: 512 },
  fx: { tris: 300, lods: [], tex: 256 },
};
