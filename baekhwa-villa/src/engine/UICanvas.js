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
  red: '#ff6450',
  white: '#ece8dc',
  dim: '#bcb7a4',
  black: '#07090c',
};

/** 강조하는 글자도 붉은색이라, 경고는 꽉 찬 칸과 깜빡임으로 따로 알아보게 한다 */
export const ALERT = { on: '#d42a14', off: '#5c130b', text: '#fff2cf', dim: '#e2a797', line: '#ff8a70' };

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
    // 휴대폰처럼 화면이 작을 때 글씨와 누르는 자리를 키운다
    this.big = false;
    this.tf = { k: 1, x: 0, y: 0 };
    this.cache = new Map();
    this.sheets = new WeakMap();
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
    if (this.cursor && !this.input.touch) this.drawCursor();
  }

  /** fn 이 그리는 것을 k 배로 키워 (x, y) 만큼 옮긴다. 누르는 자리도 같이 따라간다 */
  at(k, x, y, fn) {
    const c = this.x;
    const p = this.tf;
    this.tf = { k: p.k * k, x: p.x + p.k * x, y: p.y + p.k * y };
    c.save();
    c.translate(x, y);
    c.scale(k, k);
    fn();
    c.restore();
    this.tf = p;
  }

  /** (ox, oy) 를 제자리에 두고 k 배로 키운다 */
  zoom(k, ox, oy, fn) {
    if (k === 1) fn();
    else this.at(k, ox * (1 - k), oy * (1 - k), fn);
  }

  /** '{Space 로|화면을 눌러} 넘긴다' 처럼 적힌 안내에서 지금 쓰는 조작에 맞는 쪽을 고른다 */
  say(str) {
    return str.replace(/\{([^|}]*)\|([^}]*)\}/g, this.input.touch ? '$2' : '$1');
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

  /** CCTV 녹화기의 화면 표시처럼 두꺼운 검은 테두리를 두른 글자 */
  osd(str, x, y, o = {}) {
    const c = this.x;
    c.font = o.font ?? FONT.h2;
    c.textAlign = o.align ?? 'left';
    c.textBaseline = 'top';
    c.globalAlpha = o.alpha ?? 1;
    const px = Math.round(x);
    const py = Math.round(y);
    // 붉은 글씨는 불빛이나 간판에 겹치면 묻힌다. 어두운 띠를 깔아 준다
    if (o.back) {
      const w = Math.ceil(c.measureText(str).width);
      const left = o.align === 'center' ? px - w / 2 : o.align === 'right' ? px - w : px;
      this.rect(Math.round(left) - 7, py - 4, w + 14, parseInt(o.font ?? FONT.h2, 10) + 8, '#080505', 0.72 * (o.alpha ?? 1));
      c.globalAlpha = o.alpha ?? 1;
    }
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
    this.rect(x, y, w, h, o.fill ?? '#0b0908', o.alpha ?? 0.8);
    this.frame(x, y, w, h, o.line ?? '#7d756c', o.lineAlpha ?? 0.8);
  }

  /** 깜빡이는 경고 칸 */
  warn(str, x, y, w, h, o = {}) {
    const on = this.blink(o.hz ?? 1.4);
    const font = o.font ?? FONT.bold;
    this.rect(x, y, w, h, on ? ALERT.on : ALERT.off, 0.94);
    this.frame(x, y, w, h, ALERT.line, 0.85);
    this.text(str, x + w / 2, y + (h - parseInt(font, 10)) / 2, { font, color: on ? ALERT.text : ALERT.dim, align: 'center' });
  }

  dim(a) {
    this.rect(0, 0, UI_W, UI_H, '#000', a);
  }

  inside(x, y, w, h) {
    const m = this.input.mouse;
    const mx = (m.x - this.tf.x) / this.tf.k;
    const my = (m.y - this.tf.y) / this.tf.k;
    return this.cursor && !this.blocked && m.over && mx >= x && mx < x + w && my >= y && my < y + h;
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
    const lit = o.alert && !hot && this.blink(3);
    this.rect(x, y, w, h, hot ? '#9c2418' : lit ? ALERT.on : o.fill ?? '#0f0b0a', hot || lit ? 0.95 : o.alpha ?? 0.84);
    this.frame(x, y, w, h, hot ? INK.yellow : lit ? ALERT.line : o.line ?? '#665f58', 0.9);
    const font = o.font ?? FONT.body;
    const fh = parseInt(font, 10);
    const color = o.disabled ? '#5f5c57' : hot ? INK.yellow : lit ? ALERT.text : o.color ?? INK.white;
    if (o.align === 'left') this.text(label, x + 9, y + (h - fh) / 2, { font, color });
    else this.text(label, x + w / 2, y + (h - fh) / 2, { font, color, align: 'center' });
    if (clicked && !o.quiet) this.audio?.play('select', { bus: this.audio.ui });
    return clicked;
  }

  /**
   * 글씨가 든 종이. 정수배가 아니게 키울 때는 세 배로 찍어 둔 것을 줄여 써야 획의 굵기가 고르다.
   * 그린 뒤에 내용이 바뀌는 종이는 ver 를 올려 다시 찍게 한다
   */
  sheet(img, x, y, alpha = 1) {
    if (Number.isInteger(this.tf.k)) {
      this.image(img, x, y, img.width, img.height, alpha);
      return;
    }
    let big = this.sheets.get(img);
    if (!big) {
      big = document.createElement('canvas');
      big.width = img.width * 3;
      big.height = img.height * 3;
      this.sheets.set(img, big);
    }
    if (big.ver !== (img.ver ?? 0)) {
      const b = big.getContext('2d');
      b.imageSmoothingEnabled = false;
      b.clearRect(0, 0, big.width, big.height);
      b.drawImage(img, 0, 0, big.width, big.height);
      big.ver = img.ver ?? 0;
    }
    const c = this.x;
    c.globalAlpha = alpha;
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.drawImage(big, x, y, img.width, img.height);
    c.imageSmoothingEnabled = false;
    c.globalAlpha = 1;
  }

  /** 종이의 한 부분만 제자리에 그린다 */
  part(img, x, y, w, h) {
    const c = this.x;
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    this.sheet(img, 0, 0);
    c.restore();
  }

  image(img, x, y, w = img.width, h = img.height, alpha = 1) {
    this.x.globalAlpha = alpha;
    this.x.imageSmoothingEnabled = false;
    this.x.drawImage(img, Math.round(x), Math.round(y), w, h);
    this.x.globalAlpha = 1;
  }

  // ───────── 커서 ─────────

  /** 자리를 주면 저절로 움직이는 화살표를 그린다 */
  drawCursor(px = null, py = null) {
    const m = this.input.mouse;
    const hand = px == null && this.cursorKind === 'hand';
    const x = Math.round(px ?? m.x);
    const y = Math.round(py ?? m.y);
    const map = hand ? HAND : ARROW;
    const c = this.x;
    const ox = hand ? 4 : 0;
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
