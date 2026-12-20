import * as THREE from 'three';
import { Rng } from '../../../core/Random';

export type ColorIn = THREE.ColorRepresentation | [number, number, number];

export interface PartOpts {
  color: ColorIn;
  /** 면 단위 명도 흔들림 (0~0.2) — 저폴리 질감 */
  noise?: number;
  /** 아래쪽 정점을 어둡게 (0~0.6) — 간이 AO */
  shadeBottom?: number;
  /** 위쪽 정점을 밝게 (0~0.4) */
  shadeTop?: number;
  /** 스키닝 본 인덱스 (skin 모드) */
  bone?: number;
  /** 두 본 사이 블렌딩: [boneB, weightB] — 치마·도포 아랫단 등 */
  boneBlend?: [number, number];
}

const tmpV = new THREE.Vector3();
const tmpN = new THREE.Vector3();
const tmpC = new THREE.Color();
const nMat = new THREE.Matrix3();
const _e = new THREE.Euler();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

/** 위치·회전(오일러 XYZ)·스케일 → Matrix4 */
export function T(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): THREE.Matrix4 {
  _e.set(rx, ry, rz, 'XYZ');
  _q.setFromEuler(_e);
  _p.set(x, y, z);
  _s.set(sx, sy, sz);
  return new THREE.Matrix4().compose(_p, _q, _s);
}

export function toColor(c: ColorIn, out = new THREE.Color()): THREE.Color {
  if (Array.isArray(c)) return out.setRGB(c[0], c[1], c[2]);
  return out.set(c);
}

const geoCache = new Map<string, THREE.BufferGeometry>();
function cached(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    if (g.index) {
      const ni = g.toNonIndexed();
      g.dispose();
      g = ni;
    }
    geoCache.set(key, g);
  }
  return g;
}

/**
 * 정점 색상 기반 저폴리 메쉬 조립기.
 * 결과 지오메트리는 non-indexed, 속성 position·normal·color (+옵션 uv, skinIndex/skinWeight).
 */
export class MeshBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private uv: number[] | null;
  private si: number[] | null;
  private sw: number[] | null;
  private rng: Rng;

  constructor(opts: { uv?: boolean; skin?: boolean; seed?: number } = {}) {
    this.uv = opts.uv ? [] : null;
    this.si = opts.skin ? [] : null;
    this.sw = opts.skin ? [] : null;
    this.rng = new Rng(opts.seed ?? 7);
  }

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  /** 임의 지오메트리를 변환해 추가 */
  add(geo: THREE.BufferGeometry, m: THREE.Matrix4, o: PartOpts): this {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const P = g.getAttribute('position') as THREE.BufferAttribute;
    const N = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const U = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
    nMat.getNormalMatrix(m);
    const base = toColor(o.color, new THREE.Color());
    let minY = Infinity, maxY = -Infinity;
    if (o.shadeBottom || o.shadeTop) {
      for (let i = 0; i < P.count; i++) {
        const y = P.getY(i);
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    const span = maxY - minY || 1;
    const noise = o.noise ?? 0.05;
    let faceJ = 0;
    for (let i = 0; i < P.count; i++) {
      if (i % 3 === 0) faceJ = noise > 0 ? (this.rng.next() * 2 - 1) * noise : 0;
      tmpV.fromBufferAttribute(P, i);
      const ly = tmpV.y;
      tmpV.applyMatrix4(m);
      this.pos.push(tmpV.x, tmpV.y, tmpV.z);
      if (N) tmpN.fromBufferAttribute(N, i).applyMatrix3(nMat).normalize();
      else tmpN.set(0, 1, 0);
      this.nor.push(tmpN.x, tmpN.y, tmpN.z);
      let k = 1 + faceJ;
      if (o.shadeBottom || o.shadeTop) {
        const t = (ly - minY) / span;
        if (o.shadeBottom) k *= 1 - o.shadeBottom * (1 - t);
        if (o.shadeTop) k *= 1 + o.shadeTop * t;
      }
      tmpC.copy(base).multiplyScalar(k);
      this.col.push(Math.min(1, tmpC.r), Math.min(1, tmpC.g), Math.min(1, tmpC.b));
      if (this.uv) {
        if (U) this.uv.push(U.getX(i), U.getY(i));
        else this.uv.push(0, 0);
      }
      if (this.si && this.sw) {
        const b = o.bone ?? 0;
        if (o.boneBlend) {
          this.si.push(b, o.boneBlend[0], 0, 0);
          this.sw.push(1 - o.boneBlend[1], o.boneBlend[1], 0, 0);
        } else {
          this.si.push(b, 0, 0, 0);
          this.sw.push(1, 0, 0, 0);
        }
      }
    }
    if (g !== geo) g.dispose();
    return this;
  }

  box(w: number, h: number, d: number, m: THREE.Matrix4, o: PartOpts): this {
    return this.add(cached(`b`, () => new THREE.BoxGeometry(1, 1, 1)), m.clone().multiply(new THREE.Matrix4().makeScale(w, h, d)), o);
  }

  /** 바닥이 y=0 에 오도록 세운 상자 (m 은 바닥 중심 기준) */
  boxUp(w: number, h: number, d: number, m: THREE.Matrix4, o: PartOpts): this {
    return this.add(
      cached(`b`, () => new THREE.BoxGeometry(1, 1, 1)),
      m.clone().multiply(new THREE.Matrix4().makeTranslation(0, h / 2, 0)).multiply(new THREE.Matrix4().makeScale(w, h, d)),
      o,
    );
  }

  cylinder(rTop: number, rBot: number, h: number, seg: number, m: THREE.Matrix4, o: PartOpts, open = false): this {
    return this.add(cached(`c${rTop}|${rBot}|${h}|${seg}|${open}`, () => new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open)), m, o);
  }

  cone(r: number, h: number, seg: number, m: THREE.Matrix4, o: PartOpts, open = false): this {
    return this.add(cached(`k${r}|${h}|${seg}|${open}`, () => new THREE.ConeGeometry(r, h, seg, 1, open)), m, o);
  }

  sphere(r: number, wSeg: number, hSeg: number, m: THREE.Matrix4, o: PartOpts): this {
    return this.add(cached(`s${r}|${wSeg}|${hSeg}`, () => new THREE.SphereGeometry(r, wSeg, hSeg)), m, o);
  }

  /** 반구 (y>=0) */
  dome(r: number, wSeg: number, hSeg: number, m: THREE.Matrix4, o: PartOpts): this {
    return this.add(cached(`d${r}|${wSeg}|${hSeg}`, () => new THREE.SphereGeometry(r, wSeg, hSeg, 0, Math.PI * 2, 0, Math.PI / 2)), m, o);
  }

  torus(r: number, tube: number, rSeg: number, tSeg: number, m: THREE.Matrix4, o: PartOpts): this {
    return this.add(cached(`t${r}|${tube}|${rSeg}|${tSeg}`, () => new THREE.TorusGeometry(r, tube, rSeg, tSeg)), m, o);
  }

  /** XY 평면 사각형 (+Z 를 바라봄) */
  plane(w: number, h: number, m: THREE.Matrix4, o: PartOpts): this {
    return this.add(cached(`p`, () => new THREE.PlaneGeometry(1, 1)), m.clone().multiply(new THREE.Matrix4().makeScale(w, h, 1)), o);
  }

  /** 임의 삼각형 목록 (로컬 좌표, 법선 자동 계산) */
  tris(verts: number[], m: THREE.Matrix4, o: PartOpts): this {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.computeVertexNormals();
    this.add(g, m, o);
    g.dispose();
    return this;
  }

  /** 사각형 하나(4점, 반시계)를 두 삼각형으로 */
  quad(a: THREE.Vector3Like, b: THREE.Vector3Like, c: THREE.Vector3Like, d: THREE.Vector3Like, m: THREE.Matrix4, o: PartOpts): this {
    return this.tris([a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z], m, o);
  }

  /** 이미 추가한 정점 범위 [start, end) 를 행렬로 다시 변환 (예: 갓을 통째로 비스듬히) */
  transformRange(start: number, end: number, m: THREE.Matrix4): this {
    nMat.getNormalMatrix(m);
    for (let i = start; i < end; i++) {
      tmpV.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]).applyMatrix4(m);
      this.pos[i * 3] = tmpV.x;
      this.pos[i * 3 + 1] = tmpV.y;
      this.pos[i * 3 + 2] = tmpV.z;
      tmpN.set(this.nor[i * 3], this.nor[i * 3 + 1], this.nor[i * 3 + 2]).applyMatrix3(nMat).normalize();
      this.nor[i * 3] = tmpN.x;
      this.nor[i * 3 + 1] = tmpN.y;
      this.nor[i * 3 + 2] = tmpN.z;
    }
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.si && this.sw) {
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    }
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }

  /** 정적 메쉬 생성 (batchable 표시) */
  mesh(material: THREE.Material): THREE.Mesh {
    const m = new THREE.Mesh(this.build(), material);
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.batchable = true;
    return m;
  }

  isEmpty(): boolean {
    return this.pos.length === 0;
  }
}
