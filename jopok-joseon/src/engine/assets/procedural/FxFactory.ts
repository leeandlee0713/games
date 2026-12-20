import * as THREE from 'three';
import type { AssetManifestEntry } from '../../../core/types';
import type { FxResource } from '../IAssetProvider';

/**
 * 파티클·효과 자원 (InstancedMesh 용).
 * 색 틴트가 필요한 효과는 흰 바탕 — 게임이 setColorAt 으로 색을 곱합니다.
 */

function radialAlphaTexture(size = 64): THREE.Texture {
  if (typeof document !== 'undefined') {
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d');
    if (ctx) {
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.45, 'rgba(190,190,190,1)');
      g.addColorStop(0.8, 'rgba(70,70,70,1)');
      g.addColorStop(1, 'rgba(0,0,0,1)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      const tex = new THREE.CanvasTexture(cv);
      tex.needsUpdate = true;
      return tex;
    }
  }
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5, dy = (y + 0.5) / size - 0.5;
      const r = Math.min(1, Math.sqrt(dx * dx + dy * dy) * 2);
      const v = Math.round(255 * Math.max(0, 1 - r * r) ** 1.2);
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function make(kind: string): FxResource | null {
  switch (kind) {
    case 'smoke': {
      const geometry = new THREE.IcosahedronGeometry(0.5, 0);
      const material = new THREE.MeshStandardMaterial({
        color: 0xffffff, roughness: 1, metalness: 0, flatShading: true, transparent: true, opacity: 0.6, depthWrite: false,
      });
      return { geometry, material };
    }
    case 'chip': {
      const geometry = new THREE.BoxGeometry(0.08, 0.08, 0.08);
      const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, flatShading: true });
      return { geometry, material };
    }
    case 'spark': {
      const geometry = new THREE.BoxGeometry(0.015, 0.015, 0.18);
      const material = new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      });
      return { geometry, material };
    }
    case 'blob': {
      const geometry = new THREE.CircleGeometry(0.5, 20).rotateX(-Math.PI / 2);
      const material = new THREE.MeshBasicMaterial({
        color: 0x000000, transparent: true, opacity: 0.45, alphaMap: radialAlphaTexture(), depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      return { geometry, material };
    }
    case 'ring': {
      const geometry = new THREE.RingGeometry(0.44, 0.5, 32).rotateX(-Math.PI / 2);
      const material = new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      });
      return { geometry, material };
    }
    case 'rain': {
      const geometry = new THREE.PlaneGeometry(0.012, 0.5);
      const material = new THREE.MeshBasicMaterial({
        color: 0xc8d4e0, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide,
      });
      return { geometry, material };
    }
    default:
      return null;
  }
}

export class FxFactory {
  private cache = new Map<string, FxResource>();

  /** null = 알 수 없는 kind */
  get(entry: AssetManifestEntry): FxResource | null {
    let r = this.cache.get(entry.assetId);
    if (!r) {
      const made = make(String(entry.procedural.kind ?? ''));
      if (!made) return null;
      made.material.name = `fx_${entry.procedural.kind}`;
      r = made;
      this.cache.set(entry.assetId, r);
    }
    return r;
  }

  dispose(): void {
    for (const r of this.cache.values()) {
      r.geometry.dispose();
      const m = r.material as THREE.MeshBasicMaterial;
      m.alphaMap?.dispose();
      r.material.dispose();
    }
    this.cache.clear();
  }
}
