// 잎사귀 8칸(512²)을 4×2 그림판 한 장으로 묶음. 투명한 곳에 잎 색을 번지게 채워 멀리서 테두리가 검게 뜨지 않게 함.
// node tools/blender/pack_leaves.mjs <굽기 폴더> <leaves.webp>
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
const [src, out] = process.argv.slice(2);
const N = 512;
const atlas = Buffer.alloc(N * 4 * N * 2 * 4);
await Promise.all(Array.from({ length: 8 }, async (_, i) => {
  const d = (await sharp(path.join(src, `leaf_${i}.png`)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })).data;
  let cur = new Float32Array(N * N * 4), sum = [0, 0, 0, 0];
  for (let k = 0; k < N * N; k++) {
    const a = d[k * 4 + 3] / 255;
    for (let q = 0; q < 3; q++) { cur[k * 4 + q] = d[k * 4 + q] * a; sum[q] += d[k * 4 + q] * a; }
    cur[k * 4 + 3] = a; sum[3] += a;
  }
  // 점점 넓게 흐린 색으로 빈 곳을 채움
  const fill = new Float32Array(N * N * 3), done = new Uint8Array(N * N);
  for (let k = 0; k < N * N; k++) if (cur[k * 4 + 3] > 0.5) { done[k] = 1; for (let q = 0; q < 3; q++) fill[k * 3 + q] = d[k * 4 + q]; }
  for (const r of [2, 6, 16, 40]) {
    const tmp = new Float32Array(cur.length), nx = new Float32Array(cur.length);
    for (let y = 0; y < N; y++) for (let q = 0; q < 4; q++) {
      let s = 0;
      for (let x = -r; x < N; x++) { if (x + r < N) s += cur[(y * N + x + r) * 4 + q]; if (x - r - 1 >= 0) s -= cur[(y * N + x - r - 1) * 4 + q]; if (x >= 0) tmp[(y * N + x) * 4 + q] = s; }
    }
    for (let x = 0; x < N; x++) for (let q = 0; q < 4; q++) {
      let s = 0;
      for (let y = -r; y < N; y++) { if (y + r < N) s += tmp[((y + r) * N + x) * 4 + q]; if (y - r - 1 >= 0) s -= tmp[((y - r - 1) * N + x) * 4 + q]; if (y >= 0) nx[(y * N + x) * 4 + q] = s; }
    }
    for (let k = 0; k < N * N; k++) if (!done[k] && nx[k * 4 + 3] > 0.05) { done[k] = 1; for (let q = 0; q < 3; q++) fill[k * 3 + q] = nx[k * 4 + q] / nx[k * 4 + 3]; }
  }
  const cx = (i % 4) * N, cy = Math.floor(i / 4) * N;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = y * N + x, o = ((cy + y) * N * 4 + cx + x) * 4;
    for (let q = 0; q < 3; q++) atlas[o + q] = Math.round(done[k] ? fill[k * 3 + q] : sum[q] / Math.max(sum[3], 1));
    atlas[o + 3] = d[k * 4 + 3];
  }
}));
fs.mkdirSync(path.dirname(out), { recursive: true });
await sharp(atlas, { raw: { width: N * 4, height: N * 2, channels: 4 } }).webp({ quality: 88, alphaQuality: 92, exact: true, effort: 5 }).toFile(out);
console.log(out, (fs.statSync(out).size / 1e6).toFixed(2), 'MB');
