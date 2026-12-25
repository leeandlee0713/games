import * as THREE from 'three';
import { clamp, lerp, rng, smooth, tileNoise } from '../engine/math.js';

const S = 128;

/** 이어 붙는 갈라짐 무늬. 가장 가까운 두 점까지의 거리 차 */
function cells(seed, nx, ny, stretch = 1) {
  const r = rng(seed);
  const P = Array.from({ length: nx * ny }, () => [r(), r(), r()]);
  return (u, v) => {
    const x = u * nx;
    const y = v * ny;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    let a = 9;
    let b = 9;
    let id = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const c = P[(((yi + j) % ny) + ny) % ny * nx + (((xi + i) % nx) + nx) % nx];
      const dx = xi + i + c[0] - x;
      const dy = (yi + j + c[1] - y) * stretch;
      const d = Math.hypot(dx, dy);
      if (d < a) {
        b = a;
        a = d;
        id = c[2];
      } else if (d < b) b = d;
    }
    return [b - a, id];
  };
}

/**
 * 산을 덮는 도트 무늬. R,G 는 기울기(빛을 받을 때 쓴다), B 는 밝기, A 는 솟은 정도(눈이 틈에 낀다)
 * 0 눈밭  1 바위벽(가로 지층)  2 바위 바닥  3 얼음
 */
export function makeTiles() {
  const data = new Uint8Array(S * S * 4 * 4);
  const n1 = tileNoise(5);
  const n2 = tileNoise(8);
  const c1 = cells(3, 5, 7, 1.7);
  const c2 = cells(6, 11, 17, 1.8);
  const c3 = cells(9, 7, 7);
  const c4 = cells(12, 4, 4);
  const c5 = cells(15, 15, 15);
  const H = [
    // 바람이 남긴 물결
    (u, v) => {
      const w = n1.fbm(u * 4, v * 4, 3, 4) * 0.32;
      const ripple = 0.5 + 0.5 * Math.sin((v * 9 + u * 3 + w * 2.6) * Math.PI * 2);
      const drift = n2.fbm(u * 3, v * 6, 4, 3, 6);
      const [e, id] = c5(u, v);
      // 바람에 깎인 물결과, 군데군데 굳은 눈덩이
      const lump = smooth(0.62, 0.86, id) * smooth(0.05, 0.4, e) * 0.16;
      return 0.46 + drift * 0.42 + ripple ** 2 * 0.17 * smooth(-0.3, 0.4, drift) + n1.fbm(u * 24, v * 24, 2, 24) * 0.09 + lump;
    },
    // 가로로 층진 벽
    (u, v) => {
      const bend = n1.fbm(u * 3, v * 3, 3, 3) * 0.055;
      const [e, id] = c1(u, v + bend);
      const [e2, id2] = c2(u + bend, v);
      const layer = v * 7 + bend * 22;
      const f = layer - Math.floor(layer);
      const shelf = smooth(0, 0.16, f) * smooth(1, 0.86, f);
      return 0.18 + id * 0.34 + id2 * 0.13 + smooth(0, 0.14, e) * 0.16 + smooth(0, 0.12, e2) * 0.07 + shelf * 0.13 + n2.fbm(u * 16, v * 16, 3, 16) * 0.1;
    },
    // 부서진 바위 바닥
    (u, v) => {
      const [e, id] = c3(u + n1.fbm(u * 4, v * 4, 2, 4) * 0.05, v);
      const [e2, id2] = c2(u, v);
      return 0.2 + id * 0.36 + smooth(0, 0.2, e) * 0.2 + id2 * 0.12 + smooth(0, 0.14, e2) * 0.06 + n2.fbm(u * 12, v * 12, 3, 12) * 0.13;
    },
    // 얼음의 금과 거품
    (u, v) => {
      const [e] = c4(u + n1.fbm(u * 5, v * 5, 3, 5) * 0.09, v + n2.fbm(u * 5, v * 5, 3, 5) * 0.09);
      const [e2] = c3(u + n2.fbm(u * 6, v * 6, 2, 6) * 0.05, v);
      return 0.55 + n1.fbm(u * 3, v * 3, 4, 3) * 0.3 - smooth(0.035, 0, e) * 0.35 - smooth(0.02, 0, e2) * 0.16;
    },
  ];
  const slope = [2.6, 3.4, 3.4, 1.2];
  const r = rng(77);
  for (let l = 0; l < 4; l++) {
    const h = new Float32Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) h[y * S + x] = H[l](x / S, y / S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const o = (l * S * S + y * S + x) * 4;
      const at = (a, b) => h[(((y + b) % S) + S) % S * S + (((x + a) % S) + S) % S];
      const gx = (at(1, 0) - at(-1, 0)) * slope[l];
      const gy = (at(0, 1) - at(0, -1)) * slope[l];
      const c = at(0, 0);
      let b = 0.5 + (c - 0.5) * 0.7 + (r() - 0.5) * (l ? 0.09 : 0.03);
      if (l === 0) b = 0.6 + (c - 0.5) * 1.6 + (r() - 0.5) * 0.24;
      if (l === 3) b = clamp(0.35 + (c - 0.3) * 0.9);
      data[o] = clamp(0.5 - gx * 0.5) * 255;
      data[o + 1] = clamp(0.5 - gy * 0.5) * 255;
      data[o + 2] = clamp(b) * 255;
      data[o + 3] = clamp(lerp(c, 0.5, 0.05)) * 255;
    }
  }
  const t = new THREE.DataArrayTexture(data, S, S, 4);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  t.soft = t.clone();
  t.soft.magFilter = THREE.LinearFilter;
  t.soft.needsUpdate = true;
  return t;
}
