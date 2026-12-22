import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { LAYERS } from '../SurfaceTextures';
import { MAT } from './procedural/Materials';

/**
 * 블렌더로 만든 나무·풀·바위 (tools/blender/build_nature.py → public/assets/nature).
 * 노드 이름 규약: `<에셋 id>[_far]__<재료>` — 재료는 게임의 공유 머티리얼로 바꿔 끼웁니다.
 */
const MATERIALS: Record<string, { mat: THREE.Material; layer?: string }> = {
  bark: { mat: MAT.natural, layer: 'bark' },
  rock: { mat: MAT.natural, layer: 'rock' },
  culm: { mat: MAT.natural },
  leaf: { mat: MAT.leafCard },
  ever: { mat: MAT.everCard },
  grass: { mat: MAT.grassCard },
};

export class NatureKit {
  private parts = new Map<string, { geometry: THREE.BufferGeometry; material: THREE.Material }[]>();

  async load(base: string): Promise<void> {
    const [gltf, bmp] = await Promise.all([
      new GLTFLoader().loadAsync(`${base}assets/nature/nature.glb`),
      new THREE.ImageBitmapLoader().setOptions({ premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).loadAsync(`${base}assets/nature/leaves.webp`),
    ]);
    const tex = new THREE.Texture(bmp);
    tex.flipY = false;
    tex.colorSpace = THREE.NoColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    for (const m of [MAT.leafCard, MAT.everCard, MAT.grassCard]) {
      m.map = tex;
      m.needsUpdate = true;
    }
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const [id, kind] = (mesh.name || mesh.parent?.name || '').split('__');
      const spec = MATERIALS[(kind ?? '').replace(/[._]?\d*$/, '')];
      if (!spec) return;
      mesh.geometry.applyMatrix4(mesh.matrixWorld);
      const list = this.parts.get(id) ?? [];
      list.push({ geometry: convert(mesh.geometry, spec.layer), material: spec.mat });
      this.parts.set(id, list);
    });
  }

  has(id: string): boolean {
    return this.parts.has(id);
  }

  build(id: string): THREE.Group | null {
    const parts = this.parts.get(id);
    if (!parts) return null;
    const g = new THREE.Group();
    g.name = id;
    for (const p of parts) {
      const m = new THREE.Mesh(p.geometry, p.material);
      m.castShadow = m.receiveShadow = true;
      m.userData.batchable = true;
      p.geometry.userData.shared = true;
      g.add(m);
    }
    return g;
  }
}

/** 색은 rgb 실수로, 줄기·바위의 uv 는 재질 좌표(aTex)로 */
function convert(src: THREE.BufferGeometry, layer?: string): THREE.BufferGeometry {
  const s = src.index ? src.toNonIndexed() : src;
  const g = new THREE.BufferGeometry();
  const P = s.getAttribute('position'), N = s.getAttribute('normal'), U = s.getAttribute('uv'), C = s.getAttribute('color');
  const n = P.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), tex = new Float32Array(n * 3);
  const L = layer ? LAYERS.indexOf(layer as (typeof LAYERS)[number]) + 1 : 0;
  for (let i = 0; i < n; i++) {
    pos.set([P.getX(i), P.getY(i), P.getZ(i)], i * 3);
    nor.set([N.getX(i), N.getY(i), N.getZ(i)], i * 3);
    if (C) col.set([C.getX(i), C.getY(i), C.getZ(i)], i * 3);
    else col.fill(1, i * 3, i * 3 + 3);
    if (U) {
      uv.set([U.getX(i), U.getY(i)], i * 2);
      if (L) tex.set([U.getX(i), 1 - U.getY(i), L], i * 3);
    }
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aTex', new THREE.BufferAttribute(tex, 3));
  g.computeBoundingSphere();
  return g;
}
