import { UI_W, UI_H } from './Renderer.js';

/**
 * 640x480 UI 캔버스에 그리는 도구 모음.
 * 이 캔버스는 화면 후처리 안쪽에서 합성되므로 여기 그린 것은 전부 주사선과 색 번짐을 탄다.
 * 갈무리 폰트는 지정 크기의 정수배에서만 도트가 맞는다. 아래 FONT 밖의 크기는 쓰지 않는다.
 */
export const FONT = {
  tiny: '8px Galmuri7',
  small: '10px Galmuri9',
  body: '12px Galmuri11',
  bold: '12px Galmuri11Bold',
  talk: '15px Galmuri14',
  h3: '20px Galmuri9',
  h2: '24px Galmuri11Bold',
  h2r: '24px Galmuri11',
  h1: '36px Galmuri11Bold',
  h0: '48px Galmuri11Bold',
};

export const INK = {
  yellow: '#f4df4e',
  blue: '#62b4ff',
  white: '#ece8dc',
  dim: '#bcb7a4',
  red: '#ff5f47',
  green: '#86e594',
  black: '#07090c',
};

/** 문단을 폭에 맞춰 나눈다. 띄어쓰기를 우선하고, 한 덩어리가 길면 글자에서 끊는다. */
export function wrapText(x, str, width) {
  const out = [];
  for (const para of String(str).split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (x.measureText(next).width <= width) {
        line = next;
        continue;
      }
      if (line) out.push(line);
      line = word;
      while (x.measureText(line).width > width) {
        let n = line.length - 1;
        while (n > 1 && x.measureText(line.slice(0, n)).width > width) n--;
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    out.push(line);
  }
  return out;
}

export class UICanvas {
  constructor(canvas, input, audio) {
    this.canvas = canvas;
    this.input = input;
    this.audio = audio;
    this.x = canvas.getContext('2d');
    this.x.imageSmoothingEnabled = false;
    this.x.textBaseline = 'top';
    this.time = 0;
    this.cursor = false;
    this.cursorKind = 'arrow';
    this.hot = null;
    this.lastHot = null;
    this.blocked = false;
    this.cache = new Map();
  }

  begin(dt) {
    this.time += dt;
    this.x.clearRect(0, 0, UI_W, UI_H);
    this.x.globalAlpha = 1;
    this.hot = null;
    this.cursorKind = 'arrow';
  }

  end() {
    if (this.hot !== this.lastHot && this.hot != null) this.audio?.play('tick', { bus: this.audio.ui });
    this.lastHot = this.hot;
    if (this.cursor) this.drawCursor();
  }

  blink(hz = 1.6) {
    return (this.time * hz) % 1 < 0.6;
  }

  // ───────── 글자 ─────────

  text(str, x, y, o = {}) {
    const c = this.x;
    c.font = o.font ?? FONT.body;
    c.textAlign = o.align ?? 'left';
    c.textBaseline = 'top';
    c.globalAlpha = o.alpha ?? 1;
    const px = Math.round(x);
    const py = Math.round(y);
    if (o.shadow !== false) {
      c.fillStyle = o.shadow ?? 'rgba(0,0,0,0.85)';
      c.fillText(str, px + 1, py + 1);
    }
    c.fillStyle = o.color ?? INK.white;
    c.fillText(str, px, py);
    c.globalAlpha = 1;
  }

  /** 비디오 데크의 화면 표시처럼 두꺼운 검은 테두리를 두른 글자 */
  osd(str, x, y, o = {}) {
    const c = this.x;
    c.font = o.font ?? FONT.h2;
    c.textAlign = o.align ?? 'left';
    c.textBaseline = 'top';
    c.globalAlpha = o.alpha ?? 1;
    const px = Math.round(x);
    const py = Math.round(y);
    c.fillStyle = '#05070b';
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [2, 2], [1, 2], [2, 1]]) c.fillText(str, px + dx, py + dy);
    c.fillStyle = o.color ?? INK.yellow;
    c.fillText(str, px, py);
    c.globalAlpha = 1;
  }

  measure(str, font = FONT.body) {
    this.x.font = font;
    return this.x.measureText(str).width;
  }

  wrap(str, font, width) {
    const key = `${font}|${width}|${str}`;
    let r = this.cache.get(key);
    if (!r) {
      this.x.font = font;
      r = wrapText(this.x, str, width);
      if (this.cache.size > 400) this.cache.clear();
      this.cache.set(key, r);
    }
    return r;
  }

  // ───────── 상자 ─────────

  rect(x, y, w, h, fill, alpha = 1) {
    this.x.globalAlpha = alpha;
    this.x.fillStyle = fill;
    this.x.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    this.x.globalAlpha = 1;
  }

  frame(x, y, w, h, color, alpha = 1) {
    const c = this.x;
    c.globalAlpha = alpha;
    c.strokeStyle = color;
    c.lineWidth = 1;
    c.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w) - 1, Math.round(h) - 1);
    c.globalAlpha = 1;
  }

  panel(x, y, w, h, o = {}) {
    this.rect(x, y, w, h, o.fill ?? '#080b10', o.alpha ?? 0.8);
    this.frame(x, y, w, h, o.line ?? '#6f7a86', o.lineAlpha ?? 0.8);
  }

  dim(a) {
    this.rect(0, 0, UI_W, UI_H, '#000', a);
  }

  inside(x, y, w, h) {
    const m = this.input.mouse;
    return this.cursor && !this.blocked && m.x >= x && m.x < x + w && m.y >= y && m.y < y + h;
  }

  /** 마우스가 올라가 있으면 hot, 눌렸으면 true */
  area(id, x, y, w, h) {
    if (!this.inside(x, y, w, h)) return false;
    this.hot = id;
    this.cursorKind = 'hand';
    return this.input.eatClick();
  }

  button(id, label, x, y, w, h, o = {}) {
    const clicked = o.disabled ? false : this.area(id, x, y, w, h);
    const hot = !o.disabled && (this.hot === id || o.selected);
    this.rect(x, y, w, h, hot ? '#1f45a6' : o.fill ?? '#0a0f18', hot ? 0.95 : o.alpha ?? 0.84);
    this.frame(x, y, w, h, hot ? INK.yellow : o.line ?? '#57616d', 0.9);
    const font = o.font ?? FONT.body;
    const fh = parseInt(font, 10);
    const color = o.disabled ? '#5d5f5e' : hot ? INK.yellow : o.color ?? INK.white;
    if (o.align === 'left') this.text(label, x + 9, y + (h - fh) / 2, { font, color });
    else this.text(label, x + w / 2, y + (h - fh) / 2, { font, color, align: 'center' });
    if (clicked) this.audio?.play('select', { bus: this.audio.ui });
    return clicked;
  }

  image(img, x, y, w = img.width, h = img.height, alpha = 1) {
    this.x.globalAlpha = alpha;
    this.x.imageSmoothingEnabled = false;
    this.x.drawImage(img, Math.round(x), Math.round(y), w, h);
    this.x.globalAlpha = 1;
  }

  // ───────── 커서 ─────────

  drawCursor() {
    const m = this.input.mouse;
    const x = Math.round(m.x);
    const y = Math.round(m.y);
    const map = this.cursorKind === 'hand' ? HAND : ARROW;
    const c = this.x;
    const ox = this.cursorKind === 'hand' ? 4 : 0;
    for (let j = 0; j < map.length; j++) {
      for (let i = 0; i < map[j].length; i++) {
        const k = map[j][i];
        if (k === '.') continue;
        c.fillStyle = k === '#' ? '#0a0a0a' : '#f3efe2';
        c.fillRect(x + i - ox, y + j, 1, 1);
      }
    }
  }
}

const ARROW = [
  '#..........',
  '##.........',
  '#o#........',
  '#oo#.......',
  '#ooo#......',
  '#oooo#.....',
  '#ooooo#....',
  '#oooooo#...',
  '#ooooooo#..',
  '#oooooooo#.',
  '#ooooo#####',
  '#oo#oo#....',
  '#o#.#oo#...',
  '##..#oo#...',
  '#....#oo#..',
  '.....###...',
];

const HAND = [
  '....##.......',
  '...#oo#......',
  '...#oo#......',
  '...#oo#......',
  '...#oo###....',
  '...#oo#oo##..',
  '...#oo#oo#o#.',
  '.###oo#oo#oo#',
  '#oo#ooooooooo',
  '#ooooooooooo#',
  '.#oooooooooo#',
  '..#ooooooooo#',
  '..#oooooooo#.',
  '...#ooooooo#.',
  '...#ooooooo#.',
  '...#########.',
];
