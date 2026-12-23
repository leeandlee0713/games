import * as THREE from 'three';
import { KIT_TEX } from '../SurfaceTextures';
import { MAT } from './procedural/Materials';

/**
 * 블렌더로 빚은 모형 묶음 (tools/blender/kitlib.py 가 저장한 .kit.gz).
 * 모형마다 정점은 한 벌이고, 먼 거리용은 같은 정점을 성기게 잇는 색인만 따로 있습니다.
 * 색 칸(slot): '=#색' 보통, 'M#색' 쇠붙이, 'L#색' 등불, 'P#색' 창호지, 그 밖의 이름은 조립할 때 색을 정함 (top, skin, hat…)
 */
interface RawModel {
  n: string; slots: string[]; nv: number; lo: number[]; sc: number[];
  p: number; m: number; c: number; t: number; k: number; j?: number; w?: number; i: [number, number][];
}

export interface KitPart {
  slots: string[];
  count: number;
  position: Float32Array;
  normal: Float32Array;
  /** 그늘·채색 배율 */
  shade: Float32Array;
  slot: Uint8Array;
  tex: Float32Array;
  kit: Float32Array;
  skinIndex: Uint8Array | null;
  skinWeight: Uint8Array | null;
  /** 가까이·중간·멀리 */
  index: Uint16Array[];
}

export type MatClass = '=' | 'M' | 'L' | 'P';
const _c = new THREE.Color();

async function gunzip(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`);
  const raw = new Uint8Array(await res.arrayBuffer());
  // 서버가 이미 풀어 보냈으면 그대로 (개발 서버는 Content-Encoding 을 붙이기도 함)
  if (raw[0] !== 0x1f || raw[1] !== 0x8b) return raw.buffer;
  return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

async function sheet(url: string): Promise<THREE.Texture> {
  const bmp = await new THREE.ImageBitmapLoader().setOptions({ premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).loadAsync(url);
  const t = new THREE.Texture(bmp);
  t.flipY = false;
  t.premultiplyAlpha = false;
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

export class Kit {
  private parts = new Map<string, KitPart>();

  static async load(url: string): Promise<Kit> {
    const buf = await gunzip(url);
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x54494b4a) throw new Error(`${url}: 모형 묶음이 아님`);
    const n = dv.getUint32(4, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n))) as { models: RawModel[] };
    const base = 8 + n;
    const kit = new Kit();
    for (const r of head.models) {
      const v = r.nv;
      const pq = new Uint16Array(buf, base + r.p, v * 4);
      const nq = new Int8Array(buf, base + r.m, v * 4);
      const cq = new Uint8Array(buf, base + r.c, v * 4);
      const tq = new Int16Array(buf, base + r.t, v * 2);
      const kq = new Uint16Array(buf, base + r.k, v * 2);
      const position = new Float32Array(v * 3), normal = new Float32Array(v * 3), shade = new Float32Array(v * 3);
      const tex = new Float32Array(v * 3), kt = new Float32Array(v * 2), slot = new Uint8Array(v);
      for (let i = 0; i < v; i++) {
        for (let a = 0; a < 3; a++) {
          position[i * 3 + a] = r.lo[a] + (pq[i * 4 + a] / 65535) * r.sc[a];
          normal[i * 3 + a] = nq[i * 4 + a] / 127;
          shade[i * 3 + a] = (cq[i * 4 + a] / 255) * 1.6;
        }
        slot[i] = pq[i * 4 + 3] & 255;
        tex[i * 3] = tq[i * 2] / 1024;
        tex[i * 3 + 1] = tq[i * 2 + 1] / 1024;
        tex[i * 3 + 2] = pq[i * 4 + 3] >> 8;
        kt[i * 2] = kq[i * 2] / 65535;
        kt[i * 2 + 1] = kq[i * 2 + 1] / 65535;
      }
      kit.parts.set(r.n, {
        slots: r.slots, count: v, position, normal, shade, slot, tex, kit: kt,
        skinIndex: r.j === undefined ? null : new Uint8Array(buf, base + r.j, v * 4),
        skinWeight: r.w === undefined ? null : new Uint8Array(buf, base + r.w, v * 4),
        index: r.i.map(([o, c]) => new Uint16Array(buf, base + o, c)),
      });
    }
    return kit;
  }

  has(name: string): boolean {
    return this.parts.has(name);
  }

  get(name: string): KitPart | undefined {
    return this.parts.get(name);
  }

  names(): string[] {
    return [...this.parts.keys()];
  }

  /**
   * 색이 정해진 물건 → 재질별 지오메트리. flat = 색인 없이 펼침(배칭 규약).
   * colors 로 이름 붙은 색 칸을 채우거나, 고정 색 칸도 바꿀 수 있음
   */
  geometries(name: string, lod = 0, colors: Record<string, string> = {}, flat = false): { cls: MatClass; geometry: THREE.BufferGeometry }[] {
    const p = this.parts.get(name);
    if (!p) return [];
    const cls = p.slots.map((s) => (s[1] === '#' ? (s[0] as MatClass) : '='));
    const rgb = slotColors(p.slots, colors);
    const idx = p.index[lod];
    const out: { cls: MatClass; geometry: THREE.BufferGeometry }[] = [];
    for (const k of [...new Set(cls)]) {
      const map = new Map<number, number>();
      const order: number[] = [];
      const ix: number[] = [];
      for (let i = 0; i < idx.length; i += 3) {
        if (cls[p.slot[idx[i]]] !== k) continue;
        for (let j = 0; j < 3; j++) {
          const v = idx[i + j];
          if (flat) { order.push(v); continue; }
          let q = map.get(v);
          if (q === undefined) { q = order.length; map.set(v, q); order.push(v); }
          ix.push(q);
        }
      }
      if (!order.length) continue;
      const g = new THREE.BufferGeometry();
      const n = order.length;
      const P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3), X = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const v = order[i], s = p.slot[v];
        for (let a = 0; a < 3; a++) {
          P[i * 3 + a] = p.position[v * 3 + a];
          N[i * 3 + a] = p.normal[v * 3 + a];
          C[i * 3 + a] = p.shade[v * 3 + a] * rgb[s * 3 + a];
          X[i * 3 + a] = p.tex[v * 3 + a];
        }
      }
      g.setAttribute('position', new THREE.BufferAttribute(P, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
      g.setAttribute('color', new THREE.BufferAttribute(C, 3));
      if (k === '=') g.setAttribute('aTex', new THREE.BufferAttribute(X, 3));
      if (!flat) g.setIndex(ix);
      g.computeBoundingBox();
      g.computeBoundingSphere();
      g.userData.shared = true;
      out.push({ cls: k, geometry: g });
    }
    return out;
  }
}

/** 색 칸 → 선형 rgb */
export function slotColors(slots: string[], colors: Record<string, string>): Float32Array {
  const out = new Float32Array(slots.length * 3);
  slots.forEach((s, i) => {
    _c.set(colors[s] ?? (s[1] === '#' ? s.slice(1) : '#c8c0b0'));
    out.set([_c.r, _c.g, _c.b], i * 3);
  });
  return out;
}

export function classMaterial(cls: MatClass, soft: THREE.Material): THREE.Material {
  return cls === 'M' ? MAT.steel : cls === 'L' ? MAT.lantern : cls === 'P' ? MAT.paper : soft;
}

/** 지금 있는 묶음 — 파일을 더하면 여기에 이름을 적음 */
const READY: readonly ('people' | 'animals' | 'weapons' | 'props')[] = ['weapons'];

/** 다 읽은 묶음 (없으면 옛 절차적 모형을 씀) */
export const KITS: { people?: Kit; animals?: Kit; weapons?: Kit; props?: Kit } = {};

export async function loadKits(base: string): Promise<void> {
  const dir = `${base}assets/kit/`;
  await Promise.all([
    ...READY.map(async (k) => {
      try {
        KITS[k] = await Kit.load(`${dir}${k}.kit.gz`);
      } catch (err) {
        console.warn(`모형 묶음 ${k} 을 읽지 못해 간단한 모형을 쓴다`, err);
      }
    }),
    ...(['people', 'animals'] as const).filter((k) => READY.includes(k)).map(async (k) => {
      try {
        const [n, c] = await Promise.all([sheet(`${dir}${k}_nrm.webp`), sheet(`${dir}${k}_col.webp`)]);
        const t = KIT_TEX[k] as Record<'uKitNrm' | 'uKitCol', { value: THREE.Texture }>;
        t.uKitNrm.value.dispose();
        t.uKitCol.value.dispose();
        t.uKitNrm.value = n;
        t.uKitCol.value = c;
      } catch (err) {
        console.warn(`${k} 그림판을 읽지 못해 민무늬로 그린다`, err);
      }
    }),
  ]);
}
