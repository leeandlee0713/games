import * as THREE from 'three';
import { Rng } from '../../../core/Random';
import { LAYERS, LAYER_SIZE, surfaceOf, type SurfaceName } from '../../SurfaceTextures';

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
  /** 표면 재질 (없으면 색으로 짐작, 'none' = 무늬 없음) */
  surf?: SurfaceName | 'none';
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

/** 모서리를 둥글린 상자 (44 삼각형) — 모서리마다 면 법선 셋을 이어 부드러운 음영을 만듦 */
function roundBox(w: number, h: number, d: number): THREE.BufferGeometry {
  const r = Math.min(Math.min(w, h, d) * 0.44, 0.05);
  const H = [w / 2, h / 2, d / 2];
  const P: number[] = [], N: number[] = [], idx: number[] = [];
  // 꼭짓점 번호 = 모서리(8) × 면 축(3)
  for (let c = 0; c < 8; c++) {
    const s = [c & 1 ? 1 : -1, c & 2 ? 1 : -1, c & 4 ? 1 : -1];
    for (let a = 0; a < 3; a++) {
      const n = [0.34 * s[0], 0.34 * s[1], 0.34 * s[2]];
      n[a] = s[a];
      const l = Math.hypot(n[0], n[1], n[2]);
      for (let k = 0; k < 3; k++) {
        P.push(s[k] * (k === a ? H[k] : H[k] - r));
        N.push(n[k] / l);
      }
    }
  }
  const tri = (a: number, b: number, c: number): void => {
    const p = (i: number, k: number): number => P[i * 3 + k];
    const u = [0, 1, 2].map((k) => p(b, k) - p(a, k)), v = [0, 1, 2].map((k) => p(c, k) - p(a, k));
    const x = u[1] * v[2] - u[2] * v[1], y = u[2] * v[0] - u[0] * v[2], z = u[0] * v[1] - u[1] * v[0];
    const out = x * (p(a, 0) + p(b, 0) + p(c, 0)) + y * (p(a, 1) + p(b, 1) + p(c, 1)) + z * (p(a, 2) + p(b, 2) + p(c, 2));
    if (out >= 0) idx.push(a, b, c);
    else idx.push(a, c, b);
  };
  const v = (c: number, a: number): number => c * 3 + a;
  for (let a = 0; a < 3; a++) {
    const b = 1 << ((a + 1) % 3), c = 1 << ((a + 2) % 3), s = 1 << a;
    for (const o of [0, s]) {
      tri(v(o, a), v(o | b, a), v(o | b | c, a));
      tri(v(o, a), v(o | b | c, a), v(o | c, a));
    }
    // 축 a 방향 모서리 넷
    const a1 = (a + 1) % 3, a2 = (a + 2) % 3;
    for (const o of [0, b, c, b | c]) {
      tri(v(o, a1), v(o | s, a1), v(o | s, a2));
      tri(v(o, a1), v(o | s, a2), v(o, a2));
    }
  }
  for (let c = 0; c < 8; c++) tri(v(c, 0), v(c, 1), v(c, 2));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setIndex(idx);
  return g;
}

export interface SweepOpts {
  /** 단면 각도 범위 (0 = 위/등쪽, +X 쪽으로 증가). 없으면 한 바퀴 */
  arc?: [number, number];
  /** 양 끝을 막음 (기본 true, arc 가 있으면 false) */
  caps?: boolean;
  /** 옷 주름: 물결 수, 깊이(반지름 비율) — 경로 첫 점 쪽에서 가장 깊음 */
  folds?: [number, number];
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
  /** 표면 재질 좌표 (u, v, 층+1) */
  private tex: number[] | null;
  private parts = 0;
  private rng: Rng;
  /** 둥근 모서리·촘촘한 곡면·이어지는 음영 (인물·짐승) */
  private readonly soft: boolean;
  private readonly surfMode: 'guess' | 'cloth' | 'none';
  /** 옷감 무늬를 얹지 않을 색 (살갗·머리카락) */
  private readonly bare: THREE.Color[];

  constructor(opts: { uv?: boolean; skin?: boolean; seed?: number; soft?: boolean; surface?: 'guess' | 'cloth' | 'none'; bare?: ColorIn[] } = {}) {
    this.soft = !!opts.soft;
    this.surfMode = opts.surface ?? 'guess';
    this.bare = (opts.bare ?? []).map((c) => toColor(c, new THREE.Color()));
    this.uv = opts.uv ? [] : null;
    this.si = opts.skin ? [] : null;
    this.sw = opts.skin ? [] : null;
    this.tex = opts.skin && !opts.surface ? null : [];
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
      tmpV.fromBufferAttribute(P, i);
      if (this.soft) {
        // 같은 자리의 정점은 같은 값 → 면 경계가 생기지 않음
        const h = Math.sin(tmpV.x * 127.1 + tmpV.y * 311.7 + tmpV.z * 74.7) * 4375.85;
        faceJ = ((h - Math.floor(h)) * 2 - 1) * noise * 0.4;
      } else if (i % 3 === 0) faceJ = noise > 0 ? (this.rng.next() * 2 - 1) * noise : 0;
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
    if (this.tex) this.addSurface(P, m, base, o.surf);
    if (g !== geo) g.dispose();
    return this;
  }

  private isBare(c: THREE.Color): boolean {
    const l = c.r + c.g + c.b + 1e-4;
    return this.bare.some((b) => {
      const k = b.r + b.g + b.b + 1e-4;
      return Math.abs(l - k) < 0.35 * k && Math.abs(c.r / l - b.r / k) + Math.abs(c.g / l - b.g / k) + Math.abs(c.b / l - b.b / k) < 0.02;
    });
  }

  /**
   * 세로면(YZ)에 놓인 길을 따라 타원 단면을 이어 붙인 매끈한 덩이.
   * 점 = [y, z, 반너비(X), 반높이]. 머리·몸통·목·다리·치마처럼 굽고 굵기가 변하는 모양에 씀.
   */
  sweep(pts: readonly (readonly [number, number, number, number])[], seg: number, m: THREE.Matrix4, o: PartOpts, s: SweepOpts = {}): this {
    const n = pts.length;
    const full = !s.arc;
    const [a0, a1] = s.arc ?? [0, Math.PI * 2];
    const cols = full ? seg : seg + 1;
    const P: number[] = [], idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const [y, z, w, h] = pts[i];
      const p = pts[Math.max(0, i - 1)], q = pts[Math.min(n - 1, i + 1)];
      const dy = q[0] - p[0], dz = q[1] - p[1];
      const l = Math.hypot(dy, dz) || 1;
      const uy = dz / l, uz = -dy / l;
      const deep = s.folds ? 1 - i / (n - 1) : 0;
      for (let j = 0; j < cols; j++) {
        const a = a0 + ((a1 - a0) * j) / seg;
        const k = s.folds ? 1 + s.folds[1] * deep * (Math.cos(a * s.folds[0]) + 0.4 * Math.cos(a * (s.folds[0] * 2 - 3) + 1.3)) : 1;
        P.push(Math.sin(a) * w * k, y + uy * Math.cos(a) * h * k, z + uz * Math.cos(a) * h * k);
      }
    }
    for (let i = 0; i + 1 < n; i++) for (let j = 0; j < seg; j++) {
      const j1 = full ? (j + 1) % seg : j + 1;
      const A = i * cols + j, B = (i + 1) * cols + j, C = (i + 1) * cols + j1, D = i * cols + j1;
      idx.push(A, B, D, B, C, D);
    }
    if (s.caps ?? full) {
      const c0 = P.length / 3;
      P.push(0, pts[0][0], pts[0][1], 0, pts[n - 1][0], pts[n - 1][1]);
      for (let j = 0; j < seg; j++) {
        const j1 = (j + 1) % seg;
        idx.push(c0, j, j1, c0 + 1, (n - 1) * cols + j1, (n - 1) * cols + j);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    this.add(g, m, o);
    g.dispose();
    return this;
  }

  /**
   * 부품 자체 좌표(변환 전, 크기만 반영)에서 면마다 상자 투영으로 재질 좌표를 매김 (단위 m → 타일).
   * 나무는 긴 쪽으로 결이 흐르고, 기와·이엉은 물매를 따라 아래로 흐름.
   */
  private addSurface(P: THREE.BufferAttribute, m: THREE.Matrix4, base: THREE.Color, surf?: SurfaceName | 'none'): void {
    const tex = this.tex!;
    const name = surf === 'none' ? null : surf ?? (this.surfMode === 'guess' ? surfaceOf(base) : this.surfMode === 'none' || this.isBare(base) ? null : 'cloth');
    this.parts++;
    if (!name) {
      for (let i = 0; i < P.count; i++) tex.push(0, 0, 0);
      return;
    }
    const e = m.elements;
    const S = [Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10])];
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    const get = (i: number, k: number): number => P.getComponent(i, k) * S[k];
    for (let i = 0; i < P.count; i++) for (let k = 0; k < 3; k++) {
      const v = get(i, k);
      if (v < lo[k]) lo[k] = v;
      if (v > hi[k]) hi[k] = v;
    }
    const ext = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    // 사람 옷은 결이 더 고움
    const inv = (this.surfMode === 'cloth' ? 2.4 : 1) / LAYER_SIZE[name];
    const layer = LAYERS.indexOf(name) + 1;
    // 나무·돌은 부품마다 무늬 자리를 옮겨 같은 얼굴이 되풀이되지 않게
    const own = name === 'wood' || name === 'granite' || name === 'bark';
    const h = Math.sin(this.parts * 12.9898) * 43758.5453;
    const ou = own ? h - Math.floor(h) : 0;
    const ov = own ? (h * 7.31) - Math.floor(h * 7.31) : 0;
    const flow = name === 'giwa' || name === 'thatch';
    for (let t = 0; t + 2 < P.count; t += 3) {
      const ax = get(t, 0), ay = get(t, 1), az = get(t, 2);
      const ux = get(t + 1, 0) - ax, uy = get(t + 1, 1) - ay, uz = get(t + 1, 2) - az;
      const vx = get(t + 2, 0) - ax, vy = get(t + 2, 1) - ay, vz = get(t + 2, 2) - az;
      const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const an = n.map(Math.abs);
      const k = flow && an[1] > 0.35 * Math.max(an[0], an[2]) ? 1 : an[0] > an[1] && an[0] > an[2] ? 0 : an[1] > an[2] ? 1 : 2;
      let iu: number, iv: number, sv = 1;
      if (k === 0) { iu = 2; iv = 1; } else if (k === 2) { iu = 0; iv = 1; } else { iu = 0; iv = 2; }
      if (own && name !== 'granite') {
        if (ext[iu] > ext[iv]) { const q = iu; iu = iv; iv = q; }
      } else if (flow && k === 1) {
        if (an[0] > an[2]) { iu = 2; iv = 0; }
        sv = n[iv] * (n[1] < 0 ? -1 : 1) < 0 ? -1 : 1;
      }
      for (let q = 0; q < 3; q++) tex.push(get(t + q, iu) * inv + ou, get(t + q, iv) * inv * sv + ov, layer);
    }
  }

  box(w: number, h: number, d: number, m: THREE.Matrix4, o: PartOpts): this {
    if (this.soft && Math.min(w, h, d) >= 0.012) return this.add(cached(`r${w}|${h}|${d}`, () => roundBox(w, h, d)), m, o);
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
    if (this.soft) seg = Math.max(seg, Math.max(rTop, rBot) > 0.15 ? 18 : Math.max(rTop, rBot) > 0.03 ? 11 : 7);
    // 바퀴·가마솥·독처럼 큰 둥근 물건은 각이 보이지 않게
    else if (seg >= 9 && Math.max(rTop, rBot) > 0.28) seg = Math.max(seg, 20);
    return this.add(cached(`c${rTop}|${rBot}|${h}|${seg}|${open}`, () => new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open)), m, o);
  }

  cone(r: number, h: number, seg: number, m: THREE.Matrix4, o: PartOpts, open = false): this {
    return this.add(cached(`k${r}|${h}|${seg}|${open}`, () => new THREE.ConeGeometry(r, h, seg, 1, open)), m, o);
  }

  sphere(r: number, wSeg: number, hSeg: number, m: THREE.Matrix4, o: PartOpts): this {
    if (this.soft) {
      wSeg = Math.max(wSeg, r > 0.05 ? 12 : 8);
      hSeg = Math.max(hSeg, r > 0.05 ? 8 : 6);
    }
    return this.add(cached(`s${r}|${wSeg}|${hSeg}`, () => new THREE.SphereGeometry(r, wSeg, hSeg)), m, o);
  }

  /** 반구 (y>=0) */
  dome(r: number, wSeg: number, hSeg: number, m: THREE.Matrix4, o: PartOpts): this {
    if (this.soft) {
      wSeg = Math.max(wSeg, 14);
      hSeg = Math.max(hSeg, 5);
    }
    return this.add(cached(`d${r}|${wSeg}|${hSeg}`, () => new THREE.SphereGeometry(r, wSeg, hSeg, 0, Math.PI * 2, 0, Math.PI / 2)), m, o);
  }

  torus(r: number, tube: number, rSeg: number, tSeg: number, m: THREE.Matrix4, o: PartOpts): this {
    if (this.soft && tube > 0.012) {
      rSeg = Math.max(rSeg, 7);
      tSeg = Math.max(tSeg, 14);
    } else if (r > 0.28 && tSeg >= 10) tSeg = Math.max(tSeg, 24);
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
    if (this.tex) g.setAttribute('aTex', new THREE.Float32BufferAttribute(this.tex, 3));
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
