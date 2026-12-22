// 구운 텍스처를 한 장으로 모아 보기: node tools/blender/contact.mjs <폴더> <출력.jpg> [col|nrm|ao]
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
const [dir, out, kind = 'col'] = process.argv.slice(2);
const names = fs.readdirSync(dir).filter((f) => f.endsWith(`_${kind}.png`));
const N = 300, cols = 4, rows = Math.ceil(names.length / cols);
const comps = [];
for (const [i, f] of names.entries()) {
  // 2×2 로 이어 붙여 이음매도 함께 확인
  const t = await sharp(path.join(dir, f)).resize(N / 2, N / 2).toBuffer();
  const x = (i % cols) * N, y = Math.floor(i / cols) * N;
  for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) comps.push({ input: t, left: x + (a * N) / 2, top: y + (b * N) / 2 });
}
await sharp({ create: { width: cols * N, height: rows * N, channels: 3, background: '#000' } }).composite(comps).jpeg({ quality: 88 }).toFile(out);
console.log(names.join(' '));
