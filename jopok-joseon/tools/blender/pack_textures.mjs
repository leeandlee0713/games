// 구운 타일들을 세로로 이어 게임용 JPEG 두 장으로 묶음 (층 순서는 src/engine/SurfaceTextures.ts 의 LAYERS 와 같아야 함)
//   surf_col.jpg = 색 비율 · surf_nrm.jpg = R,G 법선 xy + B 틈새 그늘
// node tools/blender/pack_textures.mjs <굽기 폴더> <public/assets/surface>
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
const [src, dst] = process.argv.slice(2);
const LAYERS = ['soil', 'grass', 'gravel', 'rock', 'wood', 'plaster', 'giwa', 'thatch', 'rubble', 'granite', 'cloth', 'bark', 'paving'];
const N = 512;
fs.mkdirSync(dst, { recursive: true });
const raw = async (f) => (await sharp(path.join(src, f)).removeAlpha().raw().toBuffer({ resolveWithObject: true })).data;
const col = Buffer.alloc(N * N * 3 * LAYERS.length), nrm = Buffer.alloc(col.length);
await Promise.all(LAYERS.map(async (name, i) => {
  const [c, n, a] = await Promise.all([raw(`${name}_col.png`), raw(`${name}_nrm.png`), raw(`${name}_ao.png`)]);
  // 평균 밝기를 1.0(=102) 로 맞춰 재질을 입혀도 전체 밝기가 변하지 않게
  let sum = 0;
  for (let k = 0; k < c.length; k += 3) sum += c[k] * 0.2126 + c[k + 1] * 0.7152 + c[k + 2] * 0.0722;
  const g = 102 / (sum / (c.length / 3));
  const o = i * N * N * 3;
  for (let k = 0; k < c.length; k += 3) {
    for (let q = 0; q < 3; q++) col[o + k + q] = Math.min(255, Math.round(c[k + q] * g));
    nrm[o + k] = n[k];
    nrm[o + k + 1] = n[k + 1];
    nrm[o + k + 2] = a[k];
  }
}));
const opt = { raw: { width: N, height: N * LAYERS.length, channels: 3 } };
await sharp(col, opt).jpeg({ quality: 84, chromaSubsampling: '4:2:0', mozjpeg: true }).toFile(path.join(dst, 'surf_col.jpg'));
await sharp(nrm, opt).jpeg({ quality: 86, chromaSubsampling: '4:4:4', mozjpeg: true }).toFile(path.join(dst, 'surf_nrm.jpg'));
for (const f of ['surf_col.jpg', 'surf_nrm.jpg']) console.log(f, (fs.statSync(path.join(dst, f)).size / 1e6).toFixed(2), 'MB');
