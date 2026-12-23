import * as THREE from 'three';
import { FloatBuf, setBounds } from './assets/procedural/MeshBuilder';
import { finish } from '../core/Steps';

/**
 * 변환한 정점을 속성별 배열에 이어 붙이는 통 — 지오메트리를 복제해 합치는 대신 곧바로 한 덩어리로 씀.
 * 이웃한 두 삼각형이 한 사각형이면 정점 넷만 두고 인덱스로 이어, 메모리와 정점 계산을 3분의 1 줄임.
 */
export class VertexSink {
  readonly names: string[];
  readonly sizes: number[];
  readonly bufs: FloatBuf[];
  index = new Uint32Array(0);
  ni = 0;
  count = 0;

  private constructor(names: string[], sizes: number[]) {
    this.names = names;
    this.sizes = sizes;
    this.bufs = names.map(() => new FloatBuf());
  }

  /** 이 통에 담을 수 있는 구성이면 구분 이름, 아니면 null (압축·교차 배열 등은 예전 방식으로) */
  static layoutOf(g: THREE.BufferGeometry): string | null {
    if (g.morphAttributes.position || !g.attributes.position) return null;
    const names = Object.keys(g.attributes).sort();
    let out = '';
    for (const n of names) {
      const a = g.attributes[n] as THREE.BufferAttribute;
      if ((a as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute || (a as unknown as THREE.InstancedBufferAttribute).isInstancedBufferAttribute) return null;
      if (!(a.array instanceof Float32Array) || n === 'tangent' || n === 'skinIndex' || n === 'skinWeight') return null;
      out += `${n}${a.itemSize},`;
    }
    return out;
  }

  static forGeometry(g: THREE.BufferGeometry): VertexSink {
    const names = Object.keys(g.attributes).sort((a, b) => (a === 'position' ? -1 : b === 'position' ? 1 : a === 'normal' ? -1 : b === 'normal' ? 1 : a < b ? -1 : 1));
    return new VertexSink(names, names.map((n) => g.attributes[n].itemSize));
  }

  /** 같은 구성의 빈 통 */
  blank(): VertexSink {
    return new VertexSink([...this.names], [...this.sizes]);
  }

  private needIndex(k: number): void {
    const need = this.ni + k;
    if (need <= this.index.length) return;
    const b = new Uint32Array(Math.max(need, this.index.length * 2, 384));
    b.set(this.index.subarray(0, this.ni));
    this.index = b;
  }

  add(g: THREE.BufferGeometry, m: THREE.Matrix4): void {
    const src = this.names.map((n) => g.attributes[n].array as Float32Array);
    const nv = g.attributes.position.count;
    const e = m.elements;
    const flip = m.determinant() < 0;
    const hasN = this.names[1] === 'normal';
    _n3.getNormalMatrix(m);
    if (g.index) {
      const at = this.count;
      this.grow(nv);
      for (let v = 0; v < nv; v++) this.put(src, v, at + v, e, hasN);
      const ix = g.index.array;
      this.needIndex(ix.length);
      let w = this.ni;
      for (let i = 0; i + 2 < ix.length; i += 3) {
        this.index[w++] = at + ix[i];
        this.index[w++] = at + ix[flip ? i + 2 : i + 1];
        this.index[w++] = at + ix[flip ? i + 1 : i + 2];
      }
      this.ni = w;
      this.count = at + nv;
      return;
    }
    // 삼각형 목록: 앞 삼각형과 변을 나누면 정점 하나만 더함
    const nt = Math.floor(nv / 3);
    this.grow(nv);
    this.needIndex(nt * 3);
    const P = src[0], N = hasN ? src[1] : null;
    const iTex = this.names.indexOf('aTex'), iCol = this.names.indexOf('color'), iUv = this.names.indexOf('uv');
    const X = iTex >= 0 ? src[iTex] : null, U = iUv >= 0 ? src[iUv] : null;
    const cs = iCol >= 0 ? this.sizes[iCol] : 0;
    const C = iCol >= 0 ? src[iCol] : null;
    let prev = -1;
    let at = this.count;
    let w = this.ni;
    const o = _out, sh = _share;
    for (let t = 0; t < nt; t++) {
      const s = t * 3;
      let hits = 0;
      sh[0] = sh[1] = sh[2] = -1;
      if (prev >= 0) {
        for (let k = 0; k < 3; k++) {
          const a = (s + k) * 3;
          for (let j = 0; j < 3; j++) {
            const b = (prev + j) * 3;
            if (P[a] !== P[b] || P[a + 1] !== P[b + 1] || P[a + 2] !== P[b + 2]) continue;
            if (N && (Math.abs(N[a] - N[b]) > 0.02 || Math.abs(N[a + 1] - N[b + 1]) > 0.02 || Math.abs(N[a + 2] - N[b + 2]) > 0.02)) continue;
            if (X && (X[a + 2] !== X[b + 2] || Math.abs(X[a] - X[b]) > 2e-3 || Math.abs(X[a + 1] - X[b + 1]) > 2e-3)) continue;
            if (U && (U[(s + k) * 2] !== U[(prev + j) * 2] || U[(s + k) * 2 + 1] !== U[(prev + j) * 2 + 1])) continue;
            sh[k] = j;
            hits++;
            break;
          }
        }
      }
      if (hits === 2) {
        const k = sh[0] < 0 ? 0 : sh[1] < 0 ? 1 : 2;
        this.put(src, s + k, at, e, hasN);
        if (C) {
          // 두 삼각형의 밝기 흔들림을 앞의 것으로 맞춤
          const r = (k + 1) % 3, a = (s + r) * cs, b = (prev + sh[r]) * cs, D = this.bufs[iCol].a, d = at * cs;
          for (let q = 0; q < 3; q++) if (C[a + q] > 1e-4) D[d + q] = Math.min(1, (D[d + q] * C[b + q]) / C[a + q]);
        }
        const i0 = sh[0] < 0 ? at : o[sh[0]], i1 = sh[1] < 0 ? at : o[sh[1]], i2 = sh[2] < 0 ? at : o[sh[2]];
        this.index[w++] = i0;
        this.index[w++] = flip ? i2 : i1;
        this.index[w++] = flip ? i1 : i2;
        at++;
        prev = -1;
        continue;
      }
      for (let k = 0; k < 3; k++) {
        this.put(src, s + k, at + k, e, hasN);
        o[k] = at + k;
      }
      this.index[w++] = at;
      this.index[w++] = flip ? at + 2 : at + 1;
      this.index[w++] = flip ? at + 1 : at + 2;
      at += 3;
      prev = s;
    }
    this.ni = w;
    this.count = at;
    for (let i = 0; i < this.bufs.length; i++) this.bufs[i].n = at * this.sizes[i];
  }

  private grow(nv: number): void {
    for (let i = 0; i < this.bufs.length; i++) {
      this.bufs[i].n = this.count * this.sizes[i];
      this.bufs[i].grow(nv * this.sizes[i]);
    }
  }

  private put(src: Float32Array[], v: number, at: number, e: ArrayLike<number>, hasN: boolean): void {
    const s = v * 3, d = at * 3;
    const P = src[0], D = this.bufs[0].a;
    const x = P[s], y = P[s + 1], z = P[s + 2];
    D[d] = e[0] * x + e[4] * y + e[8] * z + e[12];
    D[d + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    D[d + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    let i = 1;
    if (hasN) {
      const N = src[1], q = _n3.elements, E = this.bufs[1].a;
      const a = N[s], b = N[s + 1], c = N[s + 2];
      const nx = q[0] * a + q[3] * b + q[6] * c, ny = q[1] * a + q[4] * b + q[7] * c, nz = q[2] * a + q[5] * b + q[8] * c;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      E[d] = nx / l;
      E[d + 1] = ny / l;
      E[d + 2] = nz / l;
      i = 2;
    }
    for (; i < src.length; i++) {
      const k = this.sizes[i], A = src[i], B = this.bufs[i].a;
      for (let q = 0; q < k; q++) B[at * k + q] = A[v * k + q];
    }
  }

  /** 다른 통의 내용을 뒤에 붙임 (이미 변환된 것) → [인덱스 시작, 개수] */
  append(o: VertexSink): [number, number] {
    const at = this.count, start = this.ni;
    for (let i = 0; i < this.bufs.length; i++) {
      const k = this.sizes[i];
      this.bufs[i].n = at * k;
      const w = this.bufs[i].grow(o.count * k);
      this.bufs[i].a.set(o.bufs[i].a.subarray(0, o.count * k), w);
    }
    this.needIndex(o.ni);
    for (let i = 0; i < o.ni; i++) this.index[start + i] = o.index[i] + at;
    this.ni += o.ni;
    this.count += o.count;
    return [start, o.ni];
  }

  /** 자리를 미리 잡아 다시 늘리는 일을 없앰 */
  reserve(vertices: number, indices: number): void {
    for (let i = 0; i < this.bufs.length; i++) {
      const b = this.bufs[i], need = vertices * this.sizes[i];
      if (b.a.length < need) {
        const a = new Float32Array(need);
        a.set(b.a.subarray(0, this.count * this.sizes[i]));
        b.a = a;
      }
    }
    if (this.index.length < indices) {
      const a = new Uint32Array(indices);
      a.set(this.index.subarray(0, this.ni));
      this.index = a;
    }
  }

  build(): THREE.BufferGeometry {
    return finish(this.buildSteps());
  }

  /** build 를 속성마다 쉬어 가며 함 (정점이 아주 많을 때) */
  *buildSteps(): Generator<void, THREE.BufferGeometry> {
    const big = this.count > 30000;
    const g = new THREE.BufferGeometry();
    for (let i = 0; i < this.names.length; i++) {
      const b = this.bufs[i];
      b.n = this.count * this.sizes[i];
      g.setAttribute(this.names[i], new THREE.BufferAttribute(b.take(), this.sizes[i]));
      if (big) yield;
    }
    g.setIndex(new THREE.BufferAttribute(this.count < 65536 ? new Uint16Array(this.index.subarray(0, this.ni)) : this.index.slice(0, this.ni), 1));
    if (big) yield;
    const P = (g.attributes.position as THREE.BufferAttribute).array;
    setBounds(g, P, P.length);
    return g;
  }
}

const _n3 = new THREE.Matrix3();
const _out = [0, 0, 0];
const _share = [-1, -1, -1];
