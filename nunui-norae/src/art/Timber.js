import { Paint, clamp, fbm, furry, hex, mul, plain, smooth } from './Wardrobe.js';
import { cloth, portrait, rag } from './Cloth.js';

const HAN = '"Gungsuh", "GungSeo", "Batang", "Noto Serif CJK KR", "Songti SC", serif';

/** 세월에 뒤틀린 널빤지 */
function planks(seed, base, n = 6, o = {}) {
  const p = new Paint(64, 64, seed);
  p.fill(base);
  const f = fbm(seed + 3, 6, 4);
  const w = 64 / n;
  for (let i = 0; i < n; i++) {
    const k = 0.72 + p.r() * 0.5;
    const x0 = Math.round(i * w);
    p.map((r, g, b, x, y) => (x >= x0 && x < x0 + w ? [r * k, g * k, b * k] : null));
    p.rect(x0, 0, 1, 64, '#0d0a08', 0.9).rect(x0 + 1, 0, 1, 64, '#c9b699', 0.16);
    for (let q = 0; q < 5; q++) {
      const x = x0 + 2 + p.r() * (w - 4);
      p.line(x, p.r() * 60, x + (p.r() - 0.5) * 2, p.r() * 60, mul(base, 0.5), 0.5, 1);
    }
    if (p.r() < 0.5) p.ellipse(x0 + w / 2, p.r() * 60, 1.6, 2.4, mul(base, 0.42), 0.8);
    p.rect(x0 + 2, 5, 1, 1, '#15110e').rect(x0 + w - 3, 58, 1, 1, '#15110e');
  }
  p.map((r, g, b, x, y) => {
    const k = 0.76 + 0.5 * f(x / 64, y / 64);
    return [r * k, g * k, b * k];
  });
  // 아래쪽은 눈 녹은 물에 젖어 검다
  if (o.wet !== false) p.map((r, g, b, x, y) => {
    const k = 1 - 0.5 * smooth(46, 64, y);
    return [r * k, g * k, b * k];
  });
  return p.quant(26);
}

function straw(seed, ragged) {
  const p = new Paint(64, 64, seed);
  p.fill('#7d6a49').grime(0.55, 1.2, 5, seed);
  for (let i = 0; i < 520; i++) {
    const x = p.r() * 64;
    const y = p.r() * 64;
    const k = 0.5 + p.r() * 0.95;
    p.line(x, y, x + (p.r() - 0.5) * 3, y + 6 + p.r() * 9, [150 * k, 128 * k, 88 * k], 0.75, 1);
  }
  for (let y = 10; y < 64; y += 18) p.rect(0, y, 64, 2, '#3b2f1e', 0.55);
  p.quant(26);
  if (ragged) rag(p, seed, [46, 17]);
  return p;
}

function blocks(seed, base, o = {}) {
  const p = new Paint(64, 64, seed);
  p.fill(base).grime(0.6, 1.25, 6, seed);
  for (let y = 0, j = 0; y < 64; y += 16, j++) {
    p.rect(0, y, 64, 1, '#0f0f12', 0.85).rect(0, y + 1, 64, 1, '#ffffff', 0.12);
    for (let x = (j % 2) * 11; x < 64; x += 21) {
      p.rect(x, y, 1, 16, '#0f0f12', 0.85);
      const k = 0.78 + p.r() * 0.42;
      p.map((r, g, b, a, c) => (a > x && a < x + 21 && c > y && c < y + 16 ? [r * k, g * k, b * k] : null));
    }
  }
  for (let i = 0; i < 5; i++) p.crack(p.r() * 64, p.r() * 64, 18, p.r() * 6, '#101014', 0.7);
  if (o.moss) p.mask('#c9d2de', (u, v, x, y) => (y % 16 < 3 ? 0.55 : 0));
  return p.quant(24);
}

function tiles(seed) {
  const p = new Paint(64, 64, seed);
  p.fill('#39404a').grime(0.6, 1.3, 6, seed);
  p.map((r, g, b, x, y) => {
    const u = (x % 16) / 16;
    const k = u < 0.5 ? 0.55 + Math.sin(u * 2 * Math.PI) * 0.75 : 0.42 + 0.14 * Math.cos((u - 0.75) * 12);
    const e = y % 16 < 2 ? 0.5 : y % 16 < 4 ? 1.24 : 1;
    return [r * k * e, g * k * e, b * k * e];
  });
  for (let i = 0; i < 9; i++) p.rect(Math.floor(p.r() * 4) * 16, Math.floor(p.r() * 4) * 16, 8, 15, '#14161a', 0.75);
  return p.quant(26);
}

function lacquer(seed) {
  const p = new Paint(64, 64, seed);
  p.fill('#6b2019').grime(0.6, 1.2, 5, seed);
  for (let i = 0; i < 5; i++) p.peel(p.r() * 64, p.r() * 64, 8 + p.r() * 9, '#57483a', i);
  for (let i = 0; i < 6; i++) p.crack(p.r() * 64, 0, 60, Math.PI / 2, '#1c0d0a', 0.8);
  return p.quant(24);
}

/** 불꽃 문양. 절반은 지워지고 찢겼다 */
function banner(seed) {
  return cloth(64, seed, '#19171c', (p) => {
    p.rect(0, 0, 64, 3, '#5b1614').rect(4, 0, 2, 64, '#5b1614', 0.7).rect(58, 0, 2, 64, '#5b1614', 0.7);
    const flame = [[32, 10, 1], [31, 13, 3], [29, 17, 6], [27, 21, 9], [25, 25, 13], [24, 30, 16], [24, 35, 16], [26, 39, 12]];
    for (const [x, y, w] of flame) p.rect(x, y, w, 5, '#a3201c');
    p.rect(30, 26, 5, 12, '#d8622c').rect(31, 31, 3, 7, '#e8b04a');
    p.ellipse(32, 30, 21, 21, '#a3201c', 0.0);
  }, { rag: [46, 18, 0.16], dirt: 0.6, dirtCol: '#3a322c', dirtN: 6, fold: 1.4 });
}

function allyFlag(seed) {
  return cloth(64, seed, '#c9d3dd', (p) => {
    p.rect(0, 0, 64, 6, '#35598c').rect(0, 58, 64, 6, '#35598c');
    p.ellipse(32, 32, 20, 20, '#35598c').ellipse(32, 32, 17, 17, '#dfe6ec');
    p.text('盟', 32, 19, `bold 26px ${HAN}`, '#24406c', 'center');
  }, { fold: 1.1 });
}

function patchwork(seed, cols) {
  return cloth(64, seed, cols[0], (p) => {
    for (let i = 0; i < 9; i++) {
      const w = 10 + p.r() * 16;
      const h = 9 + p.r() * 15;
      const x = p.r() * (62 - w);
      const y = p.r() * (62 - h);
      p.rect(x, y, w, h, cols[1 + Math.floor(p.r() * (cols.length - 1))]);
      for (let k = 0; k < w; k += 3) p.rect(x + k, y - 1, 1, 2, '#b8ab90', 0.6).rect(x + k, y + h - 1, 1, 2, '#b8ab90', 0.6);
    }
  }, { dirt: 0.6, dirtCol: '#2e241a', dirtN: 5, fold: 1.5 });
}

/** 집과 물건의 겉면 */
export function timber(kit) {
  const add = (n, p, o) => kit.add(n, p, o);
  add('plank', planks(401, '#6d5b48'));
  add('plankB', planks(402, '#594c40', 5));
  add('plankN', planks(403, '#8c7355', 7, { wet: false }));
  add('char', planks(404, '#26211f', 4));
  add('straw', straw(405, false));
  add('thatch', straw(406, true));
  add('stone', blocks(407, '#6b6a6c', { moss: true }));
  add('tile', tiles(408));
  add('lacquer', lacquer(409));
  add('banner', banner(410));
  add('ally', allyFlag(411));
  add('tentA', patchwork(412, ['#6e5a44', '#57432f', '#7f6d55', '#4a3a2e', '#6b3a30']));
  add('tentB', patchwork(413, ['#83796a', '#6d6253', '#97907f', '#5d5347', '#4d5560']));
  add('tentW', cloth(64, 414, '#c4c9cc', (p) => {
    p.rect(0, 50, 64, 8, '#3d5f8a').rect(0, 47, 64, 1, '#3d5f8a');
    for (let x = 0; x < 64; x += 16) p.rect(x, 0, 1, 64, '#8b9299', 0.6);
  }, { fold: 1.0 }));
  const ragged = (n, s, c) => add(n, cloth(64, s, c, null, { rag: [40, 23, 0.1], dirt: 0.5, dirtCol: '#2e261e', fold: 1.5 }));
  ragged('ragRed', 415, '#7a211d');
  ragged('ragInk', 416, '#2a282e');
  ragged('ragAsh', 417, '#77705f');
  ragged('ragBlue', 418, '#3c4a5c');
  add('mud', (() => {
    const p = new Paint(64, 64, 419);
    p.fill('#6c5a47').grime(0.68, 1.2, 6, 419);
    for (let i = 0; i < 90; i++) p.line(p.r() * 64, p.r() * 64, p.r() * 64, p.r() * 64, '#a08a62', 0.06, 1);
    p.speck(120, ['#95825f', '#443728'], 1, 2, 0.6);
    for (let i = 0; i < 6; i++) p.crack(p.r() * 64, p.r() * 64, 26, p.r() * 6, '#2a2018', 0.8);
    return p.quant(24);
  })());
  add('logs', (() => {
    const p = new Paint(64, 64, 420);
    p.fill('#17110d');
    for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) {
      const cx = x * 11 + (y % 2) * 5.5 + p.r() * 2;
      const cy = 6 + y * 13 + p.r() * 2;
      const r = 5 + p.r() * 1.4;
      const k = 0.75 + p.r() * 0.4;
      p.ellipse(cx, cy, r, r, [70 * k, 48 * k, 33 * k]).ellipse(cx, cy, r - 1.4, r - 1.4, [176 * k, 136 * k, 92 * k]).ellipse(cx, cy, r - 3, r - 3, [148 * k, 108 * k, 70 * k]).ellipse(cx, cy, 1, 1, [96, 66, 42]);
    }
    return p.quant(26);
  })());
  add('sign', (() => {
    const p = new Paint(128, 64, 421);
    p.fill('#2b211a').grime(0.6, 1.3, 5, 421).frame(1, 1, 126, 62, '#7a5f34', '#17110c');
    p.text('天魔神敎', 64, 15, `bold 29px ${HAN}`, '#9a7a35', 'center');
    // 칼로 긁어낸 자국
    for (let i = 0; i < 9; i++) {
      const x = 14 + p.r() * 96;
      p.line(x, 8 + p.r() * 14, x + 12 + p.r() * 14, 40 + p.r() * 18, '#b79c74', 0.7, 1).line(x + 1, 8, x + 14, 52, '#120d0a', 0.5, 1);
    }
    return p.quant(24);
  })());
  add('board', (() => {
    const p = planks(422, '#6a5641', 6, { wet: false });
    const sheet = (x, y, w, h, t, a) => {
      p.rect(x + 1, y + 1, w, h, '#0d0a08', 0.5).rect(x, y, w, h, '#c9bd9d').rect(x, y, w, 1, '#e6ddc4');
      p.text(t, x + w / 2, y + 2, `bold 9px ${HAN}`, '#2a1c16', 'center');
      for (let i = 0; i < 4; i++) for (let j = 0; j < (h - 16) / 3; j++) if (p.r() < 0.82) p.rect(x + 3 + i * ((w - 5) / 4), y + 13 + j * 3, 2, 2, '#3a2c24', 0.85);
      if (a) p.ellipse(x + w - 6, y + h - 6, 4, 4, '#a3231c', 0.85).rect(x + w - 8, y + h - 7, 4, 1, '#c9bd9d');
    };
    sheet(4, 5, 25, 38, '禁令', true);
    sheet(33, 9, 26, 32, '點呼', true);
    p.rect(12, 47, 18, 12, '#b9ad8d').rect(38, 46, 14, 14, '#c4b795');
    return p.quant(28);
  })());
  // 톱으로 자른 통나무의 나이테
  add('ring', (() => {
    const p = new Paint(32, 32, 433);
    p.fill('#241a13').ellipse(16, 16, 14.4, 14.4, '#8b6d46').ellipse(16, 16, 13, 13, '#a88a5e').ellipse(16, 16, 10.4, 10.4, '#8d6f48').ellipse(16, 16, 9, 9, '#a3855a').ellipse(16, 16, 5.6, 5.6, '#86673f').ellipse(16, 16, 4.2, 4.2, '#99794e').ellipse(16, 16, 1.6, 1.6, '#6a4d2e');
    p.crack(16, 16, 13, 0.7, '#3a2818', 0.8).crack(16, 16, 11, 3.6, '#3a2818', 0.7);
    return p.quant(24);
  })());
  add('snowT', plain(423, '#dfe7f0', 0.9, 1.06));
  add('ice', plain(424, '#a9c9de', 0.8, 1.12));
  add('coal', plain(425, '#d8571e', 0.35, 1.3, ['#2a0f08', '#ffb347', '#160a07']), { glow: 1 });
  add('clay', plain(426, '#4b342a', 0.55, 1.6, ['#2b1c16', '#7e5c49']));
  add('stew', plain(427, '#8a6a43', 0.8, 1.2, ['#a98a5b', '#6d5232', '#5d7a48']));
  add('dark', plain(428, '#14100e', 0.8, 1.2));
  add('paper', plain(429, '#cfc3a4', 0.86, 1.06));
  add('faceStone', (() => {
    const p = portrait(431, { skin: '#77777b', brow: [-3, 1, 3, '#3b3b40', 0.9], open: 1.0, curve: -3, mouthW: 9, lip: '#5b5b60', hollow: 0.3, deep: 0.5, wrinkle: 0.4 });
    p.crack(20, 0, 60, 1.3, '#17171a', 0.95).crack(50, 8, 40, 1.9, '#17171a', 0.9);
    p.mask('#dfe7f0', (u, v) => smooth(0.18, 0.02, v) * 0.9);
    return p;
  })());
  add('stoneP', plain(432, '#717073', 0.6, 1.25, ['#4c4b50', '#8d8c8e']));
}

export { Paint, clamp, furry, hex, plain };
