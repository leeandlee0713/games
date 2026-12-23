import * as THREE from 'three';

/**
 * 같은 꼭짓점을 하나로 합쳐 번호표(인덱스)로 그리게 함 — 정점 셰이더가 도는 횟수가 1/2~1/5 로 줄어듦.
 * exact: 값이 비트까지 같은 것만 합침 (빠름 — 플레이 중에 만드는 도형용)
 */
export function weld(g: THREE.BufferGeometry, exact = false): THREE.BufferGeometry {
  if (g.index) return g;
  const names = Object.keys(g.attributes);
  const src = names.map((n) => g.getAttribute(n) as THREE.BufferAttribute);
  const n = src[0].count;
  let stride = 0;
  for (const a of src) stride += a.itemSize;
  const q = new Int32Array(n * stride);
  let off = 0;
  names.forEach((name, k) => {
    const a = src[k];
    if (exact) {
      const w = a.itemSize, bits = a.array instanceof Float32Array ? new Int32Array(a.array.buffer, a.array.byteOffset, a.array.length) : a.array;
      for (let i = 0, o = off, p = 0; i < n; i++, o += stride) for (let c = 0; c < w; c++) q[o + c] = bits[p++];
      off += w;
      return;
    }
    const s = name === 'position' ? 5000 : name === 'normal' ? 200 : name === 'uv' ? 4096 : name === 'color' ? 255 : 1000;
    for (let i = 0; i < n; i++) for (let c = 0; c < a.itemSize; c++) q[i * stride + off + c] = Math.round(a.getComponent(i, c) * s);
    off += a.itemSize;
  });
  const size = 1 << Math.ceil(Math.log2(n * 2 + 2));
  const slots = new Int32Array(size).fill(-1);
  const first: number[] = [];
  const index = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let h = 2166136261;
    for (let c = 0; c < stride; c++) h = Math.imul(h ^ q[i * stride + c], 16777619);
    h ^= h >>> 15;
    for (let s = h & (size - 1); ; s = (s + 1) & (size - 1)) {
      const u = slots[s];
      if (u < 0) {
        slots[s] = index[i] = first.length;
        first.push(i);
        break;
      }
      const j = first[u];
      let same = true;
      for (let c = 0; c < stride && same; c++) same = q[i * stride + c] === q[j * stride + c];
      if (same) {
        index[i] = u;
        break;
      }
    }
  }
  const out = new THREE.BufferGeometry();
  names.forEach((name, k) => {
    const a = src[k], w = a.itemSize;
    const arr = new (a.array.constructor as new (n: number) => THREE.TypedArray)(first.length * w);
    first.forEach((i, v) => {
      for (let c = 0; c < w; c++) arr[v * w + c] = a.array[i * w + c];
    });
    out.setAttribute(name, new THREE.BufferAttribute(arr, w, a.normalized));
  });
  out.setIndex(new THREE.BufferAttribute(first.length < 65536 ? new Uint16Array(index) : index, 1));
  for (const gr of g.groups) out.addGroup(gr.start, gr.count, gr.materialIndex);
  out.boundingSphere = g.boundingSphere?.clone() ?? null;
  out.boundingBox = g.boundingBox?.clone() ?? null;
  out.userData = { ...g.userData };
  return out;
}

/** 인덱스 없는 도형에서 고른 삼각형만 남김 */
function pick(g: THREE.BufferGeometry, tris: number[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(g.attributes)) {
    const a = g.getAttribute(name) as THREE.BufferAttribute, w = a.itemSize * 3;
    const arr = new (a.array.constructor as new (n: number) => THREE.TypedArray)(tris.length * w);
    tris.forEach((t, k) => {
      for (let c = 0; c < w; c++) arr[k * w + c] = a.array[t * w + c];
    });
    out.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize, a.normalized));
  }
  return out;
}

/**
 * 잎 카드 솎기: 사각 카드 k 장마다 하나만 남기고 그만큼 키워, 멀리서 보는 우거진 정도는 그대로 두고 삼각형만 줄임
 */
export function thinCards(g: THREE.BufferGeometry, k: number): THREE.BufferGeometry {
  const quads = Math.floor(g.getAttribute('position').count / 6);
  const tris: number[] = [];
  for (let c = 0; c < quads; c += k) tris.push(c * 2, c * 2 + 1);
  const out = pick(g, tris);
  const p = out.getAttribute('position') as THREE.BufferAttribute;
  const s = Math.sqrt(k) * 0.92;
  for (let v = 0; v < p.count; v += 6) {
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < 6; i++) { x += p.getX(v + i) / 6; y += p.getY(v + i) / 6; z += p.getZ(v + i) / 6; }
    for (let i = 0; i < 6; i++) p.setXYZ(v + i, x + (p.getX(v + i) - x) * s, y + (p.getY(v + i) - y) * s, z + (p.getZ(v + i) - z) * s);
  }
  return out;
}

/** 넓은 삼각형만 남김 (먼 나무의 줄기: 잔가지는 버리고 몸통만) */
export function largestTriangles(g: THREE.BufferGeometry, keep: number): THREE.BufferGeometry {
  const p = g.getAttribute('position') as THREE.BufferAttribute, n = p.count / 3;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const area: [number, number][] = [];
  for (let t = 0; t < n; t++) {
    a.fromBufferAttribute(p, t * 3);
    b.fromBufferAttribute(p, t * 3 + 1).sub(a);
    c.fromBufferAttribute(p, t * 3 + 2).sub(a);
    area.push([b.cross(c).lengthSq(), t]);
  }
  return pick(g, area.sort((x, y) => y[0] - x[0]).slice(0, keep).map((x) => x[1]).sort((x, y) => x - y));
}

/** 한 번 놓이면 움직이지 않는 묶음: 새로 들어온 것만 자리를 계산하고, 매 프레임 수천 개를 훑지 않음 */
export function freezeChildren(root: THREE.Object3D): void {
  const done = new WeakSet<THREE.Object3D>();
  root.updateMatrixWorld = () => {
    for (const c of root.children) {
      if (done.has(c)) continue;
      done.add(c);
      c.updateMatrixWorld(true);
    }
  };
}
