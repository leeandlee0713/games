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
  /** 먼 모형에서는 옆면 넷만 (윗면·밑면이 다른 부품에 가려짐) */
  sides?: boolean;
}

/** 먼 거리용 모형을 만드는 중 — 잔 부품을 빼고 곡면을 성기게 */
let farDetail = false;
export function withFarDetail<R>(fn: () => R): R {
  const prev = farDetail;
  farDetail = true;
  try {
    return fn();
  } finally {
    farDetail = prev;
  }
}
export function isFarDetail(): boolean {
  return farDetail;
}

/** 뒤로 늘어나는 실수 배열 (정점을 하나씩 push 하지 않으려고) */
/** 다 쓴 작업 배열 — 모형마다 배열을 키우며 새로 잡지 않게 돌려씀 */
const spare: Float32Array[] = [];
const SPARE_MAX = 1 << 18;

export class FloatBuf {
  a: Float32Array;
  n = 0;
  /** 돌려쓰는 배열이라 앞서 쓴 값이 남아 있을 수 있음 */
  private used = false;
  constructor(cap = 0) {
    this.a = new Float32Array(cap);
  }
  /** k 칸을 더 잡고 그 시작 자리를 돌려줌 (새 칸은 0) */
  grow(k: number): number {
    const at = this.n;
    const need = at + k;
    if (need > this.a.length) {
      let b = spare.pop();
      this.used = !!b && b.length >= need;
      if (!b || !this.used) b = new Float32Array(Math.max(need, this.a.length * 2, 432));
      b.set(this.a.subarray(0, at));
      this.a = b;
    }
    if (this.used) this.a.fill(0, at, need);
    this.n = need;
    return at;
  }
  take(): Float32Array {
    if (this.a.length === this.n) return this.a;
    const out = this.a.slice(0, this.n);
    if (spare.length < 16 && this.a.length <= SPARE_MAX) spare.push(this.a);
    this.a = out;
    this.used = false;
    return out;
  }
}

/** 속성을 납작한 실수 배열로 (대부분은 그대로 돌려줌) */
export function plainArray(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, size: number): ArrayLike<number> {
  if (!(attr as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute && !attr.normalized && attr.itemSize === size) return attr.array;
  const out = new Float32Array(attr.count * size);
  for (let i = 0; i < attr.count; i++) for (let k = 0; k < size; k++) out[i * size + k] = k < attr.itemSize ? attr.getComponent(i, k) : 0;
  return out;
}

/** 경계 상자·구를 배열에서 바로 */
export function setBounds(g: THREE.BufferGeometry, P: ArrayLike<number>, n: number): void {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < n; i += 3) {
    const x = P[i], y = P[i + 1], z = P[i + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  const box = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
  const c = n ? box.getCenter(new THREE.Vector3()) : new THREE.Vector3();
  let r = 0;
  for (let i = 0; i < n; i += 3) {
    const x = P[i] - c.x, y = P[i + 1] - c.y, z = P[i + 2] - c.z, d = x * x + y * y + z * z;
    if (d > r) r = d;
  }
  g.boundingBox = box;
  g.boundingSphere = new THREE.Sphere(c, Math.sqrt(r));
}

const tmpV = new THREE.Vector3();
const tmpN = new THREE.Vector3();
const _base = new THREE.Color();
const _tm = new THREE.Matrix4();
const _tm2 = new THREE.Matrix4();
const _S = [1, 1, 1], _lo = [0, 0, 0], _ext = [0, 0, 0], _hi = [0, 0, 0];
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

/** 밑면이 없는 단위 상자 (top 이 거짓이면 윗면도 없음) */
function openBox(top: boolean): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const N = g.getAttribute('normal');
  const pick: number[] = [];
  for (let i = 0; i < N.count; i++) if (Math.abs(N.getY(i)) < 0.5 || (top && N.getY(i) > 0.5)) pick.push(i);
  const out = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]] as const) {
    const a = g.getAttribute(name);
    const b = new Float32Array(pick.length * size);
    pick.forEach((v, i) => { for (let k = 0; k < size; k++) b[i * size + k] = a.getComponent(v, k); });
    out.setAttribute(name, new THREE.BufferAttribute(b, size));
  }
  return out;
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
  private pos = new FloatBuf();
  private nor = new FloatBuf();
  private col = new FloatBuf();
  private uv: FloatBuf | null;
  private si: number[] | null;
  private sw: number[] | null;
  /** 표면 재질 좌표 (u, v, 층+1) */
  private tex: FloatBuf | null;
  /** 먼 거리용 모형 */
  readonly far: boolean;
  /** 먼 모형에서도 작은 부품을 남김 (창호지·초롱처럼 밤에 멀리서 보이는 것) */
  private readonly keep: boolean;
  private parts = 0;
  private rng: Rng;
  /** 둥근 모서리·촘촘한 곡면·이어지는 음영 (인물·짐승) */
  private readonly soft: boolean;
  private readonly surfMode: 'guess' | 'cloth' | 'none';
  /** 옷감 무늬를 얹지 않을 색 (살갗·머리카락) */
  private readonly bare: THREE.Color[];

  constructor(opts: { uv?: boolean; skin?: boolean; seed?: number; soft?: boolean; surface?: 'guess' | 'cloth' | 'none'; bare?: ColorIn[]; keep?: boolean } = {}) {
    this.far = farDetail && !opts.skin;
    this.keep = !!opts.keep;
    this.soft = !!opts.soft;
    this.surfMode = opts.surface ?? 'guess';
    this.bare = (opts.bare ?? []).map((c) => toColor(c, new THREE.Color()));
    this.uv = opts.uv ? new FloatBuf() : null;
    this.si = opts.skin ? [] : null;
    this.sw = opts.skin ? [] : null;
    this.tex = opts.skin && !opts.surface ? null : new FloatBuf();
    this.rng = new Rng(opts.seed ?? 7);
  }

  get vertexCount(): number {
    return this.pos.n / 3;
  }

  /** 먼 모형에서 뺄 잔 부품인가: 70cm 도 안 되거나, 가느다란 살·띠 */
  private tiny(geo: THREE.BufferGeometry, m: THREE.Matrix4): boolean {
    if (!geo.boundingBox) geo.computeBoundingBox();
    const b = geo.boundingBox!, e = m.elements;
    const x = (b.max.x - b.min.x) * Math.hypot(e[0], e[1], e[2]);
    const y = (b.max.y - b.min.y) * Math.hypot(e[4], e[5], e[6]);
    const z = (b.max.z - b.min.z) * Math.hypot(e[8], e[9], e[10]);
    const hi = Math.max(x, y, z), mid = x + y + z - hi - Math.min(x, y, z);
    return hi < 0.7 || (mid < 0.25 && (hi < 1.8 || mid < 0.09));
  }

  /** 임의 지오메트리를 변환해 추가 */
  add(geo: THREE.BufferGeometry, m: THREE.Matrix4, o: PartOpts): this {
    if (this.far && !this.keep && this.tiny(geo, m)) return this;
    return this.put(geo, m, o);
  }

  private put(geo: THREE.BufferGeometry, m: THREE.Matrix4, o: PartOpts): this {
    const gp = geo.getAttribute('position') as THREE.BufferAttribute;
    const gn = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const gu = this.uv ? (geo.getAttribute('uv') as THREE.BufferAttribute | undefined) : undefined;
    const P = plainArray(gp, 3);
    const N = gn ? plainArray(gn, 3) : null;
    const U = gu ? plainArray(gu, 2) : null;
    const ix = geo.index ? geo.index.array : null;
    const count = ix ? ix.length : gp.count;
    const base = toColor(o.color, _base);
    const br = base.r, bg = base.g, bb = base.b;
    const sb = o.shadeBottom ?? 0, st = o.shadeTop ?? 0;
    const shaded = !!(sb || st);
    let minY = Infinity, maxY = -Infinity;
    if (shaded) {
      for (let i = 0; i < count; i++) {
        const y = P[(ix ? ix[i] : i) * 3 + 1];
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    const span = maxY - minY || 1;
    const noise = o.noise ?? 0.05;
    const e = m.elements;
    const m0 = e[0], m1 = e[1], m2 = e[2], m4 = e[4], m5 = e[5], m6 = e[6], m8 = e[8], m9 = e[9], m10 = e[10], m12 = e[12], m13 = e[13], m14 = e[14];
    const q = nMat.getNormalMatrix(m).elements;
    const q0 = q[0], q1 = q[1], q2 = q[2], q3 = q[3], q4 = q[4], q5 = q[5], q6 = q[6], q7 = q[7], q8 = q[8];
    const soft = this.soft, rng = this.rng;
    let k3 = this.pos.grow(count * 3);
    this.nor.grow(count * 3);
    this.col.grow(count * 3);
    const pos = this.pos.a, nor = this.nor.a, col = this.col.a;
    let faceJ = 0;
    for (let i = 0; i < count; i++, k3 += 3) {
      const s = (ix ? ix[i] : i) * 3;
      const x = P[s], y = P[s + 1], z = P[s + 2];
      if (soft) {
        // 같은 자리의 정점은 같은 값 → 면 경계가 생기지 않음
        const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 4375.85;
        faceJ = ((h - Math.floor(h)) * 2 - 1) * noise * 0.4;
      } else if (i % 3 === 0) faceJ = noise > 0 ? (rng.next() * 2 - 1) * noise : 0;
      pos[k3] = m0 * x + m4 * y + m8 * z + m12;
      pos[k3 + 1] = m1 * x + m5 * y + m9 * z + m13;
      pos[k3 + 2] = m2 * x + m6 * y + m10 * z + m14;
      if (N) {
        const a = N[s], b = N[s + 1], c = N[s + 2];
        const nx = q0 * a + q3 * b + q6 * c, ny = q1 * a + q4 * b + q7 * c, nz = q2 * a + q5 * b + q8 * c;
        const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nor[k3] = nx / l;
        nor[k3 + 1] = ny / l;
        nor[k3 + 2] = nz / l;
      } else nor[k3 + 1] = 1;
      let k = 1 + faceJ;
      if (shaded) {
        const t = (y - minY) / span;
        if (sb) k *= 1 - sb * (1 - t);
        if (st) k *= 1 + st * t;
      }
      const r = br * k, g = bg * k, b = bb * k;
      col[k3] = r > 1 ? 1 : r;
      col[k3 + 1] = g > 1 ? 1 : g;
      col[k3 + 2] = b > 1 ? 1 : b;
    }
    if (this.uv) {
      let at = this.uv.grow(count * 2);
      if (U) for (let i = 0; i < count; i++) {
        const s = (ix ? ix[i] : i) * 2;
        this.uv.a[at++] = U[s];
        this.uv.a[at++] = U[s + 1];
      }
    }
    if (this.si && this.sw) {
      const b = o.bone ?? 0;
      const [b1, w1] = o.boneBlend ?? [0, 0];
      for (let i = 0; i < count; i++) {
        this.si.push(b, b1, 0, 0);
        this.sw.push(1 - w1, w1, 0, 0);
      }
    }
    if (this.tex) this.addSurface(P, ix, count, e, base, o.surf);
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
  private addSurface(P: ArrayLike<number>, ix: ArrayLike<number> | null, count: number, e: ArrayLike<number>, base: THREE.Color, surf?: SurfaceName | 'none'): void {
    const buf = this.tex!;
    let at = buf.grow(count * 3);
    const name = surf === 'none' ? null : surf ?? (this.surfMode === 'guess' ? surfaceOf(base) : this.surfMode === 'none' || this.isBare(base) ? null : 'cloth');
    this.parts++;
    if (!name) return;
    const tex = buf.a;
    _S[0] = Math.hypot(e[0], e[1], e[2]);
    _S[1] = Math.hypot(e[4], e[5], e[6]);
    _S[2] = Math.hypot(e[8], e[9], e[10]);
    const s0 = _S[0], s1 = _S[1], s2 = _S[2];
    // 나무·돌은 부품마다 무늬 자리를 옮겨 같은 얼굴이 되풀이되지 않게
    const own = name === 'wood' || name === 'granite' || name === 'bark';
    const grain = own && name !== 'granite';
    if (grain) {
      _lo[0] = _lo[1] = _lo[2] = Infinity;
      _hi[0] = _hi[1] = _hi[2] = -Infinity;
      for (let i = 0; i < count; i++) {
        const s = (ix ? ix[i] : i) * 3;
        for (let k = 0; k < 3; k++) {
          const v = P[s + k] * _S[k];
          if (v < _lo[k]) _lo[k] = v;
          if (v > _hi[k]) _hi[k] = v;
        }
      }
      for (let k = 0; k < 3; k++) _ext[k] = _hi[k] - _lo[k];
    }
    // 사람 옷은 결이 더 고움
    const inv = (this.surfMode === 'cloth' ? 2.4 : 1) / LAYER_SIZE[name];
    const layer = LAYERS.indexOf(name) + 1;
    const h = Math.sin(this.parts * 12.9898) * 43758.5453;
    const ou = own ? h - Math.floor(h) : 0;
    const ov = own ? (h * 7.31) - Math.floor(h * 7.31) : 0;
    const flow = name === 'giwa' || name === 'thatch';
    for (let t = 0; t + 2 < count; t += 3) {
      const a = (ix ? ix[t] : t) * 3, b = (ix ? ix[t + 1] : t + 1) * 3, c = (ix ? ix[t + 2] : t + 2) * 3;
      const ax = P[a] * s0, ay = P[a + 1] * s1, az = P[a + 2] * s2;
      const ux = P[b] * s0 - ax, uy = P[b + 1] * s1 - ay, uz = P[b + 2] * s2 - az;
      const vx = P[c] * s0 - ax, vy = P[c + 1] * s1 - ay, vz = P[c + 2] * s2 - az;
      const n0 = uy * vz - uz * vy, n1 = uz * vx - ux * vz, n2 = ux * vy - uy * vx;
      const a0 = Math.abs(n0), a1 = Math.abs(n1), a2 = Math.abs(n2);
      const k = flow && a1 > 0.35 * Math.max(a0, a2) ? 1 : a0 > a1 && a0 > a2 ? 0 : a1 > a2 ? 1 : 2;
      let iu: number, iv: number, sv = 1;
      if (k === 0) { iu = 2; iv = 1; } else if (k === 2) { iu = 0; iv = 1; } else { iu = 0; iv = 2; }
      if (grain) {
        if (_ext[iu] > _ext[iv]) { const w = iu; iu = iv; iv = w; }
      } else if (flow && k === 1) {
        if (a0 > a2) { iu = 2; iv = 0; }
        sv = (iv === 0 ? n0 : iv === 1 ? n1 : n2) * (n1 < 0 ? -1 : 1) < 0 ? -1 : 1;
      }
      const ku = _S[iu] * inv, kv = _S[iv] * inv * sv;
      tex[at] = P[a + iu] * ku + ou;
      tex[at + 1] = P[a + iv] * kv + ov;
      tex[at + 2] = layer;
      tex[at + 3] = P[b + iu] * ku + ou;
      tex[at + 4] = P[b + iv] * kv + ov;
      tex[at + 5] = layer;
      tex[at + 6] = P[c + iu] * ku + ou;
      tex[at + 7] = P[c + iv] * kv + ov;
      tex[at + 8] = layer;
      at += 9;
    }
  }

  box(w: number, h: number, d: number, m: THREE.Matrix4, o: PartOpts): this {
    if (this.soft && Math.min(w, h, d) >= 0.012) return this.add(cached(`r${w}|${h}|${d}`, () => roundBox(w, h, d)), m, o);
    return this.add(cached(`b`, () => new THREE.BoxGeometry(1, 1, 1)), _tm.copy(m).multiply(_tm2.makeScale(w, h, d)), o);
  }

  /** 바닥이 y=0 에 오도록 세운 상자 (m 은 바닥 중심 기준) */
  boxUp(w: number, h: number, d: number, m: THREE.Matrix4, o: PartOpts): this {
    return this.add(
      // 세운 상자의 밑면은 보이지 않으므로 먼 모형에서는 뺌
      this.far ? cached(o.sides ? 'b4' : 'b5', () => openBox(!o.sides)) : cached(`b`, () => new THREE.BoxGeometry(1, 1, 1)),
      _tm.copy(m).multiply(_tm2.makeScale(w, h, d).setPosition(0, h / 2, 0)),
      o,
    );
  }

  cylinder(rTop: number, rBot: number, h: number, seg: number, m: THREE.Matrix4, o: PartOpts, open = false): this {
    if (this.soft) seg = Math.max(seg, Math.max(rTop, rBot) > 0.15 ? 18 : Math.max(rTop, rBot) > 0.03 ? 11 : 7);
    // 바퀴·가마솥·독처럼 큰 둥근 물건은 각이 보이지 않게
    else if (this.far) seg = Math.min(seg, Math.max(rTop, rBot) > 0.5 ? 9 : 5);
    else if (seg >= 9 && Math.max(rTop, rBot) > 0.28) seg = Math.max(seg, 20);
    return this.add(cached(`c${rTop}|${rBot}|${h}|${seg}|${open}`, () => new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open)), m, o);
  }

  cone(r: number, h: number, seg: number, m: THREE.Matrix4, o: PartOpts, open = false): this {
    if (this.far) seg = Math.min(seg, 7);
    return this.add(cached(`k${r}|${h}|${seg}|${open}`, () => new THREE.ConeGeometry(r, h, seg, 1, open)), m, o);
  }

  sphere(r: number, wSeg: number, hSeg: number, m: THREE.Matrix4, o: PartOpts): this {
    if (this.soft) {
      wSeg = Math.max(wSeg, r > 0.05 ? 12 : 8);
      hSeg = Math.max(hSeg, r > 0.05 ? 8 : 6);
    } else if (this.far) {
      wSeg = Math.min(wSeg, 7);
      hSeg = Math.min(hSeg, 4);
    }
    return this.add(cached(`s${r}|${wSeg}|${hSeg}`, () => new THREE.SphereGeometry(r, wSeg, hSeg)), m, o);
  }

  /** 반구 (y>=0) */
  dome(r: number, wSeg: number, hSeg: number, m: THREE.Matrix4, o: PartOpts): this {
    if (this.soft) {
      wSeg = Math.max(wSeg, 14);
      hSeg = Math.max(hSeg, 5);
    } else if (this.far) {
      wSeg = Math.min(wSeg, 7);
      hSeg = Math.min(hSeg, 3);
    }
    return this.add(cached(`d${r}|${wSeg}|${hSeg}`, () => new THREE.SphereGeometry(r, wSeg, hSeg, 0, Math.PI * 2, 0, Math.PI / 2)), m, o);
  }

  torus(r: number, tube: number, rSeg: number, tSeg: number, m: THREE.Matrix4, o: PartOpts): this {
    if (this.soft && tube > 0.012) {
      rSeg = Math.max(rSeg, 7);
      tSeg = Math.max(tSeg, 14);
    } else if (this.far) {
      rSeg = 3;
      tSeg = Math.min(tSeg, 10);
    } else if (r > 0.28 && tSeg >= 10) tSeg = Math.max(tSeg, 24);
    return this.add(cached(`t${r}|${tube}|${rSeg}|${tSeg}`, () => new THREE.TorusGeometry(r, tube, rSeg, tSeg)), m, o);
  }

  /** XY 평면 사각형 (+Z 를 바라봄) */
  plane(w: number, h: number, m: THREE.Matrix4, o: PartOpts): this {
    return this.add(cached(`p`, () => new THREE.PlaneGeometry(1, 1)), _tm.copy(m).multiply(_tm2.makeScale(w, h, 1)), o);
  }

  /** 임의 삼각형 목록 (로컬 좌표, 법선 자동 계산) */
  tris(verts: number[], m: THREE.Matrix4, o: PartOpts): this {
    const P = Float32Array.from(verts), N = new Float32Array(P.length);
    for (let i = 0; i + 8 < P.length; i += 9) {
      const cx = P[i + 6] - P[i + 3], cy = P[i + 7] - P[i + 4], cz = P[i + 8] - P[i + 5];
      const ax = P[i] - P[i + 3], ay = P[i + 1] - P[i + 4], az = P[i + 2] - P[i + 5];
      const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
      const l = Math.sqrt(x * x + y * y + z * z) || 1;
      for (let k = 0; k < 9; k += 3) {
        N[i + k] = x / l;
        N[i + k + 1] = y / l;
        N[i + k + 2] = z / l;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    return this.put(g, m, o);
  }

  /** 사각형 하나(4점, 반시계)를 두 삼각형으로 */
  quad(a: THREE.Vector3Like, b: THREE.Vector3Like, c: THREE.Vector3Like, d: THREE.Vector3Like, m: THREE.Matrix4, o: PartOpts): this {
    return this.tris([a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z], m, o);
  }

  /** 이미 추가한 정점 범위 [start, end) 를 행렬로 다시 변환 (예: 갓을 통째로 비스듬히) */
  transformRange(start: number, end: number, m: THREE.Matrix4): this {
    nMat.getNormalMatrix(m);
    const P = this.pos.a, N = this.nor.a;
    for (let i = start; i < end; i++) {
      tmpV.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).applyMatrix4(m);
      P[i * 3] = tmpV.x;
      P[i * 3 + 1] = tmpV.y;
      P[i * 3 + 2] = tmpV.z;
      tmpN.set(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]).applyMatrix3(nMat).normalize();
      N[i * 3] = tmpN.x;
      N[i * 3 + 1] = tmpN.y;
      N[i * 3 + 2] = tmpN.z;
    }
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const pos = this.pos.take();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor.take(), 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col.take(), 3));
    if (this.uv) g.setAttribute('uv', new THREE.BufferAttribute(this.uv.take(), 2));
    if (this.tex) g.setAttribute('aTex', new THREE.BufferAttribute(this.tex.take(), 3));
    if (this.si && this.sw) {
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    }
    setBounds(g, pos, pos.length);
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
    return this.pos.n === 0;
  }
}
