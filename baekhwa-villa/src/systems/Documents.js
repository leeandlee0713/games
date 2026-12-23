import { FONT, INK, wrapText } from '../engine/UICanvas.js';
import { rng, fbm } from '../engine/ProceduralTextures.js';
import {
  RULES, RULE_PAGES, RESIDENTS, PARCELS, LOG_OLD, MAIL_TEXT, BOARD_TEXT, BOARD_LOST, BOARD_OH, FLYER, METERS, CHANT, DOCTRINE, RULE_TRUTH, RULE_TRUTH_END, LOG_FIRST, ledgerRows,
} from '../data/ScenarioData.js';

/** 인쇄한 검정과 빨강, 빨간 볼펜, 고무인 잉크(빨강과 파랑), 흐린 회색 */
export const PEN = { black: '#241d14', red: '#8c2417', ball: '#b3261b', ink: '#b5261a', blue: '#2b468c', gray: '#6b6150' };

// ───────── 종이 ─────────

const paperCache = new Map();

/** 얼룩과 접힌 자국이 있는 낡은 종이. 같은 종류와 크기는 다시 만들지 않는다 */
function paper(w, h, kind, seed = 7) {
  const key = `${kind}${w}x${h}#${seed}`;
  if (paperCache.has(key)) return paperCache.get(key);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d');
  const im = x.createImageData(w, h);
  const d = im.data;
  const r = rng(seed * 31 + w);
  const base = { old: [212, 200, 166], fax: [203, 203, 192], hanji: [221, 212, 186], pink: [224, 170, 162], note: [222, 212, 178], slip: [226, 222, 206], ledger: [206, 197, 170] }[kind];
  const stain = fbm(seed, 3, 4, 0.55);
  const fine = fbm(seed + 9, 22, 2, 0.5);
  const tear = fbm(seed + 21, 9, 3, 0.6);
  for (let j = 0; j < h; j++) {
    const v = j / h;
    for (let i = 0; i < w; i++) {
      const u = i / w;
      const p = (j * w + i) * 4;
      let k = 1 - (fine(u, v) - 0.5) * 0.12 + (r() - 0.5) * 0.045;
      const st = stain(u, v);
      const e = Math.min(u, 1 - u, v * (h / w), (1 - v) * (h / w));
      k *= 1 - Math.max(0, 0.05 - e) * 3.4;
      let [cr, cg, cb] = base;
      if (st > 0.57) {
        const s = Math.min(1, (st - 0.57) * 7) * 0.32;
        cr *= 1 - s * 0.35;
        cg *= 1 - s * 0.62;
        cb *= 1 - s;
      }
      if (kind === 'fax') {
        k *= 1 - ((j % 7 === 0 ? 0.03 : 0) + (Math.sin(j * 0.9) > 0.97 ? 0.08 : 0));
        if (i > w - 26) k *= 0.96 - (i - w + 26) * 0.004;
      }
      if (kind === 'hanji' && r() < 0.004) k *= 0.8;
      let a = 255;
      if (kind === 'note') {
        const cut = h - 14 - tear(u * 0.9, 0.3) * 34;
        if (j > cut || (i < 4 && tear(0.1, v) > 0.5)) a = 0;
        else if (j > cut - 3) k *= 1.12;
      }
      // 두꺼운 색 단계로 떨어뜨려 화면의 다른 텍스처와 결을 맞춘다
      const q = (n) => Math.max(0, Math.min(255, Math.round((n * k) / 9) * 9));
      d[p] = q(cr);
      d[p + 1] = q(cg);
      d[p + 2] = q(cb);
      d[p + 3] = a;
    }
  }
  x.putImageData(im, 0, 0);
  if (kind === 'old' || kind === 'hanji' || kind === 'note') {
    x.fillStyle = 'rgba(70,52,26,0.16)';
    x.fillRect(0, Math.round(h * 0.5), w, 1);
    x.fillStyle = 'rgba(255,250,230,0.2)';
    x.fillRect(0, Math.round(h * 0.5) + 1, w, 1);
  }
  paperCache.set(key, c);
  return c;
}

export class Sheet {
  constructor(w, h, kind, seed) {
    this.w = w;
    this.h = h;
    this.c = document.createElement('canvas');
    this.c.width = w;
    this.c.height = h;
    this.x = this.c.getContext('2d');
    this.x.textBaseline = 'top';
    this.x.drawImage(paper(w, h, kind, seed), 0, 0);
    this.r = rng(seed + 5);
  }

  t(str, x, y, o = {}) {
    const c = this.x;
    c.font = o.font ?? FONT.body;
    c.textAlign = o.align ?? 'left';
    c.fillStyle = o.color ?? PEN.black;
    c.globalAlpha = o.alpha ?? 1;
    c.fillText(str, Math.round(x), Math.round(y));
    c.globalAlpha = 1;
  }

  /** 여러 줄. 다음 줄의 y 를 돌려준다 */
  p(str, x, y, w, o = {}) {
    this.x.font = o.font ?? FONT.body;
    const lh = o.lh ?? 19;
    for (const l of wrapText(this.x, str, w)) {
      if (o.hand) this.hand(l, x, y, o);
      else this.t(l, x, y, o);
      y += lh;
    }
    return y;
  }

  /** 손글씨처럼 글자마다 조금씩 흔들린다 */
  hand(str, x, y, o = {}) {
    const c = this.x;
    c.font = o.font ?? FONT.talk;
    c.textAlign = 'left';
    c.fillStyle = o.color ?? PEN.ball;
    let cx = x;
    for (const ch of str) {
      c.fillText(ch, Math.round(cx), Math.round(y + (this.r() - 0.5) * 3));
      cx += c.measureText(ch).width + (this.r() < 0.3 ? 1 : 0);
    }
  }

  line(x, y, w, color = PEN.black, a = 0.8, h = 1) {
    this.x.globalAlpha = a;
    this.x.fillStyle = color;
    this.x.fillRect(Math.round(x), Math.round(y), Math.round(w), h);
    this.x.globalAlpha = 1;
  }

  vline(x, y, h, color = PEN.black, a = 0.5) {
    this.x.globalAlpha = a;
    this.x.fillStyle = color;
    this.x.fillRect(Math.round(x), Math.round(y), 1, Math.round(h));
    this.x.globalAlpha = 1;
  }

  box(x, y, w, h, color = PEN.black, a = 0.8) {
    this.line(x, y, w, color, a);
    this.line(x, y + h - 1, w, color, a);
    this.vline(x, y, h, color, a);
    this.vline(x + w - 1, y, h, color, a);
  }

  /** 볼펜으로 그은 선. 힘이 들어간 데만 두껍다 */
  pen(points, color = PEN.ball) {
    const c = this.x;
    c.fillStyle = color;
    for (let i = 1; i < points.length; i++) {
      const [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
      for (let k = 0; k <= n; k++) {
        c.fillRect(Math.round(x0 + ((x1 - x0) * k) / n), Math.round(y0 + ((y1 - y0) * k) / n), this.r() < 0.75 ? 2 : 1, this.r() < 0.35 ? 2 : 1);
      }
    }
  }

  /** 볼펜 체크 */
  check(x, y) {
    const j = () => (this.r() - 0.5) * 2;
    this.pen([[x + j(), y + 5], [x + 4, y + 10 + j()], [x + 13 + j(), y - 2]]);
  }

  /**
   * 고무인. paint 가 그린 모양을 잉크가 고르지 않게 묻히고, 손으로 찍은 만큼 기울인다.
   * 도트가 뭉개지지 않도록 돌리는 대신 한 줄씩 밀어 옮긴다
   */
  stamp(x, y, w, h, paint, tilt = 0.07, color = PEN.ink) {
    const make = (cw, ch) => {
      const m = document.createElement('canvas');
      m.width = cw;
      m.height = ch;
      return [m, m.getContext('2d')];
    };
    const [a, c] = make(w, h);
    c.textBaseline = 'top';
    c.textAlign = 'center';
    c.fillStyle = color;
    paint(c);
    c.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < w * h * 0.07; i++) c.fillRect(Math.floor(this.r() * w), Math.floor(this.r() * h), 1, 1);
    for (let i = 0; i < 3; i++) {
      c.globalAlpha = 0.3;
      c.fillRect(Math.floor(this.r() * w), Math.floor(this.r() * h), Math.floor(w * 0.3), Math.floor(h * 0.22));
    }
    const pad = Math.ceil(Math.abs(tilt) * h) + 1;
    const [b, d] = make(w + pad * 2, h);
    for (let j = 0; j < h; j++) d.drawImage(a, 0, j, w, 1, pad + Math.round((j - h / 2) * tilt), j, w, 1);
    this.x.globalAlpha = 0.88;
    for (let i = 0; i < b.width; i++) this.x.drawImage(b, i, 0, 1, h, Math.round(x) - pad + i, Math.round(y) - Math.round((i - b.width / 2) * tilt), 1, h);
    this.x.globalAlpha = 1;
  }

  /** 둥근 도장 */
  round(cx, cy, r, ch = '白') {
    const n = r * 2 + 1;
    this.stamp(cx - r, cy - r, n, n, (c) => {
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const d = Math.hypot(i - r, j - r);
          if (d <= r && d > r - 2.2) c.fillRect(i, j, 1, 1);
        }
      }
      c.font = r > 14 ? FONT.h2r : FONT.body;
      c.fillText(ch, r + 1, r - (r > 14 ? 12 : 6));
    }, 0.12);
  }

  /** 네모난 고무인. solid 면 바탕을 다 칠하고 글자를 파낸다 */
  mark(str, x, y, w, h, o = {}) {
    this.stamp(x, y, w, h, (c) => {
      c.fillRect(0, 0, w, h);
      if (!o.solid) c.clearRect(2, 2, w - 4, h - 4);
      const lines = str.split('\n');
      const font = o.font ?? FONT.bold;
      const fh = parseInt(font, 10);
      const lh = fh + 3;
      c.font = font;
      if (o.solid) c.globalCompositeOperation = 'destination-out';
      lines.forEach((l, i) => c.fillText(l, Math.round(w / 2), Math.round((h - lines.length * lh + 3) / 2) + i * lh));
      c.globalCompositeOperation = 'source-over';
    }, o.tilt ?? 0.06, o.color);
  }

  /** 결재란. 서명할 칸들의 자리를 돌려준다 */
  approval(x, y, names, w, h) {
    const W = 16 + w * names.length;
    this.box(x, y, W, h, PEN.black, 0.9);
    this.vline(x + 15, y, h, PEN.black, 0.8);
    this.t('결', x + 8, y + h / 2 - 12, { font: FONT.small, align: 'center' });
    this.t('재', x + 8, y + h / 2 + 2, { font: FONT.small, align: 'center' });
    this.line(x + 15, y + 14, W - 15, PEN.black, 0.7);
    return names.map((n, i) => {
      const cx = x + 15 + i * w;
      if (i) this.vline(cx, y, h, PEN.black, 0.7);
      this.t(n, cx + w / 2, y + 3, { font: FONT.small, align: 'center' });
      return { x: cx + 1, y: y + 15, w: w - 1, h: h - 16 };
    });
  }

  /** 붉은 직인 */
  seal(x, y, s, chars = '白白之印', a = 0.86) {
    const c = this.x;
    c.globalAlpha = a;
    c.fillStyle = '#b02a1c';
    c.fillRect(x, y, s, s);
    c.fillStyle = '#e6d8b6';
    c.fillRect(x + 3, y + 3, s - 6, 1);
    c.fillRect(x + 3, y + s - 4, s - 6, 1);
    c.fillRect(x + 3, y + 3, 1, s - 6);
    c.fillRect(x + s - 4, y + 3, 1, s - 6);
    const big = s >= 60;
    c.font = big ? FONT.h2r : FONT.body;
    c.textAlign = 'center';
    const fs = big ? 24 : 12;
    // 도장은 오른쪽 위에서 아래로 읽는다
    const pos = [[0.71, 0], [0.71, 1], [0.29, 0], [0.29, 1]];
    [...chars].forEach((ch, i) => c.fillText(ch, Math.round(x + s * pos[i][0]), Math.round(y + s / 2 + (pos[i][1] ? 1 : -fs - 1))));
    c.globalAlpha = 1;
    for (let i = 0; i < s * 2; i++) {
      c.fillStyle = 'rgba(214,200,166,0.55)';
      c.fillRect(Math.floor(x + this.r() * s), Math.floor(y + this.r() * s), 1, 1);
    }
  }

  holes(n = 3) {
    for (let i = 0; i < n; i++) {
      const y = Math.round(this.h * ((i + 0.7) / (n + 0.4)));
      this.x.fillStyle = '#0a0a0b';
      this.x.fillRect(9, y, 8, 8);
      this.x.fillStyle = 'rgba(80,60,30,0.6)';
      this.x.fillRect(8, y - 1, 10, 1);
    }
  }
}

// ───────── 문서별 그림 ─────────

function rulePage(pg) {
  const fax = pg.day > 1;
  const s = new Sheet(384, 400, fax ? 'fax' : 'old', pg.day * 3);
  let y = 22;
  if (fax) {
    s.t(`2026-11-${11 + pg.day}  21:5${pg.day}   건물주 → 백화빌라 관리실   P.01/01`, 26, 12, { font: FONT.small, color: '#4a4a48' });
    s.line(20, 26, 344, '#4a4a48', 0.6);
    y = 38;
  } else s.holes();
  s.t(pg.head, 192, y, { font: FONT.h3, align: 'center' });
  s.line(120, y + 26, 144, PEN.black, 0.8, 2);
  y += 44;
  for (const n of pg.rules) {
    s.t(`제${n}조`, 32, y, { font: FONT.bold, color: PEN.red });
    y = s.p(RULES[n].text, 76, y, 276, { lh: 20 }) + 13;
  }
  if (pg.cold) {
    // 셋째 날부터는 손글씨가 사라지고 활자와 도장만 남는다
    const hy = Math.max(y + 10, 318);
    s.line(32, hy - 10, 320, PEN.black, 0.7);
    s.t(pg.cold, 34, hy + 6, { font: FONT.bold });
    s.mark('엄수', 292, hy - 40, 44, 24, { solid: true, tilt: 0.05 });
  } else {
    let hy = Math.max(y + 8, 312);
    for (const l of pg.hand.split('\n')) {
      s.hand(l, 128, hy);
      hy += 22;
    }
  }
  s.seal(316, 346, 36);
  return s.c;
}

/** 표 한 장. 머리글과 세로줄 자리만 다르다 */
function gridHead(s, title, note, cols, heads) {
  s.holes(3);
  s.t(title, 30, 16, { font: FONT.h3 });
  s.t(note, 424, 26, { font: FONT.small, align: 'right', color: PEN.gray });
  s.line(30, 46, 394, PEN.black, 0.9, 2);
  heads.forEach((h, i) => s.t(h, cols[i] + 6, 53, { font: FONT.bold }));
  s.line(30, 70, 394);
  return 70;
}

function registerPage() {
  const s = new Sheet(452, 396, 'ledger', 4);
  const cols = [30, 82, 150, 190, 424];
  let y = gridHead(s, '입주자 명부', '백화빌라 관리실', cols, ['호수', '성명', '나이', '비고']);
  for (const r of RESIDENTS) {
    const vac = r.name === '공실';
    s.t(r.room, cols[0] + 6, y + 11, { font: FONT.bold });
    s.t(r.name, cols[1] + 6, y + 11, { color: vac ? PEN.gray : PEN.black });
    s.t(r.age, cols[2] + 9, y + 11);
    s.x.font = FONT.body;
    const ls = wrapText(s.x, r.note, 224);
    ls.forEach((l, i) => s.t(l, cols[3] + 6, y + (ls.length > 1 ? 5 : 11) + i * 14, { color: vac ? PEN.gray : PEN.black }));
    if (r.room === '401') s.hand('4층은 없는데?', 322, y + 11, { font: FONT.body });
    y += 35;
    s.line(30, y, 394, PEN.black, 0.35);
  }
  // 수정액으로 덮은 자리. 기울여 보면 눌린 획이 남아 있다
  s.t('관리실', cols[0] + 4, y + 11, { font: FONT.bold });
  s.x.fillStyle = '#ebe8dc';
  s.x.fillRect(cols[1] + 3, y + 6, 60, 23);
  s.x.fillRect(cols[1] + 8, y + 4, 44, 27);
  for (let i = 0; i < 26; i++) {
    s.x.fillStyle = '#d6d2c2';
    s.x.fillRect(cols[1] + 9 + Math.floor(s.r() * 44), y + 10 + Math.floor(s.r() * 13), 1 + Math.floor(s.r() * 5), 1);
  }
  s.t('(수정액)', cols[3] + 6, y + 11, { color: PEN.gray, font: FONT.small });
  y += 35;
  s.line(30, y, 394, PEN.black, 0.9, 2);
  for (const c of cols) s.vline(c, 46, y - 46);
  return s.c;
}

function parcelPage(st) {
  const s = new Sheet(452, 396, 'ledger', 6);
  const cols = [30, 76, 172, 304, 424];
  let y = gridHead(s, '택배 · 등기 대장', '매일 아침 사모님이 확인함', cols, ['날짜', '받는 이', '품목', '처리']);
  for (const r of [...PARCELS, ...st.parcels].slice(-10)) {
    const color = r.mine ? PEN.ball : PEN.black;
    const cell = (t, i) => {
      s.x.font = FONT.body;
      const ls = wrapText(s.x, t, cols[i + 1] - cols[i] - 8).slice(0, 2);
      ls.forEach((l, k) => s.t(l, cols[i] + 5, y + (ls.length > 1 ? 2 : 9) + k * 14, { color }));
    };
    [r.d, r.to, r.item, r.res].forEach(cell);
    y += 31;
    s.line(30, y, 394, PEN.black, 0.3);
  }
  for (const c of cols) s.vline(c, 46, y - 46);
  return s.c;
}

// ───────── 민원 및 업무처리 일지 ─────────

const LOG_X = 26;
const LOG_W = 400;
const LOG_L = 64;

/** 네 줄짜리 양식 한 칸의 높이와 줄바꿈 */
function logShape(s, e) {
  s.x.font = FONT.body;
  const wrap = (t) => wrapText(s.x, t, LOG_W - LOG_L - 26);
  const text = wrap(e.text);
  const result = wrap(e.result);
  const h = [20, text.length * 16 + 6, result.length * 16 + 6, 20];
  return { text, result, h, all: h.reduce((a, b) => a + b, 0) };
}

/** 접수, 내용, 결과, 처리자. 누가 어떤 마음으로 적었든 같은 칸에 들어간다 */
function logEntry(s, y, e, o = {}) {
  const sh = logShape(s, e);
  const X = LOG_X;
  const ink = o.ink ?? '#23252e';
  // 25번부터는 글씨가 흔들리지 않는다. 줄도 간격도 자로 잰 것처럼 고르다
  const put = (t, x, yy) => (e.odd ? s.t(t, x, yy, { color: PEN.black }) : s.hand(t, x, yy, { font: FONT.body, color: ink }));
  s.box(X, y, LOG_W, sh.all, PEN.black, 0.85);
  s.vline(X + LOG_L, y, sh.all, PEN.black, 0.5);
  let yy = y;
  ['접수', '민원내용', '처리결과', '처리자'].forEach((t, i) => {
    s.t(t, X + 6, yy + 4, { font: FONT.bold });
    yy += sh.h[i];
    if (i < 3) s.line(X, yy, LOG_W, PEN.black, 0.35);
  });
  s.t(`<${e.no}>`, X + LOG_L + 6, y + 4, { font: FONT.bold, color: PEN.red });
  put(`${e.d}${e.t ? ` ${e.t}` : ''}`, X + LOG_L + 40, y + 4);
  put(`${e.room} ${e.name}`.trim(), X + LOG_L + 134, y + 4);
  sh.text.forEach((l, i) => put(l, X + LOG_L + 6, y + sh.h[0] + 4 + i * 16));
  if (!o.blank) sh.result.forEach((l, i) => put(l, X + LOG_L + 6, y + sh.h[0] + sh.h[1] + 4 + i * 16));
  const by = y + sh.all - 20;
  s.t('야간 관리원', X + LOG_L + 6, by + 4);
  if (o.open) return y + sh.all;
  if (e.odd) s.round(X + LOG_W - 22, by - 2, 13);
  else s.mark('접수', X + LOG_W - 44, by - 8, 34, 18, { tilt: 0.05, color: PEN.blue });
  return y + sh.all;
}

function logHead(s, mine) {
  s.t('민원 및 업무처리 일지', LOG_X, 12, { font: FONT.h3 });
  const R = LOG_X + LOG_W;
  if (mine) s.t('작성자  야간 관리원', R, 21, { font: FONT.small, align: 'right', color: PEN.gray });
  else {
    // 전임자의 이름은 볼펜으로 여러 번 그어 지웠다
    s.t('작성자', R - 58, 21, { font: FONT.small, align: 'right', color: PEN.gray });
    for (let i = 0; i < 7; i++) {
      const k = i % 2 ? 1 : -1;
      s.pen([[R - 52 + s.r() * 4, 25 + k * 4 + s.r() * 2], [R - 3 - s.r() * 5, 25 - k * 3 + s.r() * 2]], '#1b1814');
    }
  }
  return 40;
}

/** 25번과 26번은 뜯겨 나가고 윗머리만 남아 있다 */
function tornStub(st) {
  const s = new Sheet(452, 396, 'ledger', 33);
  let y = logHead(s, false);
  const rip = fbm(41, 11, 3, 0.6);
  const cut = y + 13;
  logEntry(s, y, LOG_OLD[4]);
  const clear = (from, to) => {
    for (let i = 0; i < s.w; i++) {
      const a = Math.round(from + rip(i / s.w, 0.3) * 16);
      s.x.clearRect(i, a, 1, to - a);
      s.x.fillStyle = 'rgba(238,230,206,0.9)';
      s.x.fillRect(i, a - 2, 1, 2);
    }
  };
  clear(cut, s.h);
  const found = [st.f.page25 && LOG_OLD[4], st.f.page26 && LOG_OLD[5]].filter(Boolean);
  y = cut + 26;
  for (const e of found) {
    // 찾아온 뒷장을 테이프로 이어 붙였다
    const pg = tornPage(e, 408);
    s.x.drawImage(pg, 22, y);
    s.x.fillStyle = 'rgba(214,206,160,0.75)';
    s.x.fillRect(60, y - 14, 34, 30);
    s.x.fillRect(340, y - 12, 34, 28);
    y += pg.height + 6;
  }
  return s.c;
}

/** 우편함과 보일러실에서 나온 일지 뒷장 */
function tornPage(e, w = 430) {
  const probe = new Sheet(452, 60, 'ledger', 35);
  const H = logShape(probe, e).all + 34;
  const s = new Sheet(452, H + 20, 'note', e.no);
  logEntry(s, 14, e);
  if (w === 452) return s.c;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = H;
  c.getContext('2d').drawImage(s.c, (452 - w) / 2, 0, w, H, 0, 0, w, H);
  return c;
}

/** 26번 뒷장의 뒷면. 연필로 눌러 적은 글씨가 남아 있다 */
function tornBack() {
  const s = new Sheet(452, 196, 'note', 77);
  s.x.save();
  s.x.translate(30, 34);
  s.x.rotate(-0.035);
  s.hand('철문 열쇠 — 우편함 401', 0, 0, { font: FONT.h3, color: '#34302a' });
  s.x.restore();
  s.pen([[34, 62], [262, 55]], '#34302a');
  s.pen([[36, 67], [250, 60]], '#34302a');
  s.hand('다음 사람에게.', 40, 92, { font: FONT.talk, color: '#4a453c' });
  s.hand('잠그라고 하면, 안에 사람이 있다는 뜻이다.', 40, 118, { font: FONT.talk, color: '#4a453c' });
  s.hand('나는 닷새째에 물어보지 못했다.', 40, 144, { font: FONT.talk, color: '#4a453c' });
  return s.c;
}

function logPages(st) {
  const out = [];
  const page = (seed, mine, list) => {
    const s = new Sheet(452, 396, 'ledger', seed);
    s.holes(3);
    let y = logHead(s, mine);
    for (const e of list) y = logEntry(s, y, e) + 9;
    out.push(s.c);
  };
  page(31, false, LOG_OLD.slice(0, 2));
  page(32, false, LOG_OLD.slice(2, 4));
  out.push(tornStub(st));
  // 이어서 내가 적은 것. 한 장에 들어가는 만큼 채우고 넘긴다
  const probe = new Sheet(452, 60, 'ledger', 35);
  let list = [];
  let y = 40;
  const flush = () => {
    if (list.length) page(36 + (out.length % 3), true, list);
    list = [];
    y = 40;
  };
  for (const e of st.log) {
    const h = logShape(probe, e).all + 9;
    if (y + h > 392) flush();
    list.push(e);
    y += h;
  }
  flush();
  return out;
}

/** 엔딩에서 내가 채우는 마지막 칸. 처리결과만 빈 장, 다 쓴 장, 고무인까지 찍힌 장을 겹쳐 쓴다 */
export function closingLog(st, e) {
  const probe = new Sheet(452, 60, 'ledger', 35);
  const mine = { no: LOG_FIRST + st.log.length, d: `11/${12 + st.day}`, t: '05:40', name: '', odd: true, ...e };
  const own = logShape(probe, mine);
  // 바로 위에는 지난 기록을 들어가는 만큼만 남긴다
  const list = [];
  let y = 40;
  for (const x of [...st.log].reverse()) {
    const h = logShape(probe, x).all + 9;
    if (y + h + own.all > 372) break;
    list.unshift(x);
    y += h;
  }
  const make = (o) => {
    const s = new Sheet(452, y + own.all + 16, 'ledger', 38);
    s.holes(3);
    let yy = logHead(s, true);
    for (const x of list) yy = logEntry(s, yy, x) + 9;
    logEntry(s, yy, mine, o);
    return s.c;
  };
  probe.x.font = FONT.body;
  const X = LOG_X + LOG_L + 6;
  return {
    w: 452,
    h: y + own.all + 16,
    blank: make({ blank: true, open: true }),
    full: make({ open: true }),
    sealed: make({}),
    box: { x: X - 2, y: y + own.h[0] + own.h[1] + 2, w: Math.ceil(probe.x.measureText(mine.result).width) + 5, h: 18 },
    mark: { x: LOG_X + LOG_W - 48, y: y + own.all - 44, w: 60, h: 52 },
  };
}

// ───────── 우편물, 게시판 ─────────

function mailPage() {
  const s = new Sheet(420, 396, 'old', 15);
  s.t('우편함에 꽂혀 있는 것들', 210, 16, { font: FONT.h3, align: 'center' });
  s.line(30, 44, 360);
  let y = 56;
  for (const m of MAIL_TEXT) {
    const y0 = y;
    s.t(m.to, 34, y, { font: FONT.bold, color: PEN.red });
    y = s.p(m.body, 34, y + 20, m.main ? 270 : 352, { lh: 18 }) + 14;
    if (m.main) {
      s.box(28, y0 - 6, 364, y - y0 - 2, PEN.red, 0.7);
      s.mark('지급\n정지', 326, y0 + 10, 52, 40, { solid: true, tilt: 0.05 });
    } else s.line(30, y - 8, 360, PEN.gray, 0.4);
  }
  return s.c;
}

function boardPage(st) {
  const s = new Sheet(420, 396, 'slip', 17);
  let y = 16;
  for (const b of [...BOARD_TEXT, BOARD_LOST, ...(st.day >= 2 ? [BOARD_OH] : [])]) {
    s.t(b.head, 30, y, { font: FONT.bold });
    s.line(30, y + 17, 120, PEN.red, 0.8, 2);
    y = s.p(b.body, 30, y + 25, 360, { lh: 17 }) + 13;
  }
  return s.c;
}

// ───────── 2층 벽면 계량기 ─────────

/** 전기와 수도 계량기 여섯 벌. 301호만 바늘이 한 번도 움직인 적이 없다 */
function meterPage() {
  const W = 452;
  const H = 396;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d');
  const r = rng(909);
  const R = (px, py, w, h, col) => {
    x.fillStyle = col;
    x.fillRect(Math.round(px), Math.round(py), Math.round(w), Math.round(h));
  };
  R(0, 0, W, H, '#23271f');
  R(6, 6, W - 12, H - 12, '#4b5047');
  R(10, 10, W - 20, H - 20, '#5b6056');
  x.textBaseline = 'top';
  const txt = (t, px, py, font, col, align = 'center') => {
    x.font = font;
    x.textAlign = align;
    x.fillStyle = col;
    x.fillText(t, px, py);
  };
  txt('2층 계량기함', 24, 18, FONT.bold, '#d8d3bd', 'left');
  txt('지난 검침 10/30', W - 24, 20, FONT.small, '#c9c3aa', 'right');
  const disc = (cx, cy, rad, col) => {
    for (let j = -rad; j <= rad; j++) {
      const w = Math.round(Math.sqrt(rad * rad - j * j));
      R(cx - w, cy + j, w * 2 + 1, 1, col);
    }
  };
  METERS.forEach((m, i) => {
    const cx = 20 + (i % 3) * 138;
    const cy = 40 + Math.floor(i / 3) * 170;
    R(cx, cy, 134, 162, '#33372f');
    R(cx + 2, cy + 2, 130, 158, m.zero ? '#6e6a5c' : '#676c61');
    R(cx + 44, cy + 6, 46, 16, '#e6dfc6');
    txt(`${m.room}호`, cx + 67, cy + 8, FONT.bold, '#1c1a16');
    // 전기: 검은 통에 숫자창과 도는 원판
    R(cx + 10, cy + 28, 114, 56, '#15171a');
    R(cx + 13, cy + 31, 108, 50, '#2a2e33');
    R(cx + 17, cy + 35, 78, 20, '#090a0b');
    [...m.e].forEach((d, k) => {
      R(cx + 19 + k * 15, cy + 37, 13, 16, k === 4 ? '#5a1a14' : '#1a1c1f');
      txt(d, cx + 26 + k * 15, cy + 39, FONT.bold, m.zero ? '#ff6450' : '#efe9d2');
    });
    txt('kWh', cx + 109, cy + 40, FONT.small, '#b9b39d');
    R(cx + 17, cy + 62, 100, 10, '#0c0d0e');
    R(cx + 19, cy + 66, 96, 3, '#8d939a');
    R(cx + 19 + (m.use === '0' ? 4 : 18 + ((i * 29) % 60)), cy + 65, 7, 5, '#c23a26');
    // 수도: 둥근 유리
    disc(cx + 34, cy + 112, 21, '#15171a');
    disc(cx + 34, cy + 112, 18, m.zero ? '#b8b29a' : '#d9d3bb');
    R(cx + 18, cy + 104, 33, 13, '#101214');
    [...m.w].forEach((d, k) => txt(d, cx + 23 + k * 8, cy + 105, FONT.small, m.zero ? '#ff6450' : '#efe9d2'));
    txt('㎥', cx + 34, cy + 119, FONT.small, '#3a3a34');
    // 꼬리표: 지난 검침 뒤로 얼마나 썼는지
    R(cx + 62, cy + 92, 62, 40, '#e3dcc2');
    txt('사용량', cx + 93, cy + 96, FONT.small, '#5a5346');
    txt(m.use, cx + 93, cy + 111, FONT.talk, m.use === '0' ? '#b3261b' : '#241d14');
    txt(m.zero ? '2주째 변동 없음' : m.dead ? '공실' : '정상', cx + 67, cy + 142, FONT.small, m.zero ? '#ffb09c' : '#d2ccb4');
  });
  // 먼지와 긁힌 자국
  for (let i = 0; i < 2600; i++) {
    x.fillStyle = r() < 0.6 ? 'rgba(0,0,0,0.16)' : 'rgba(255,250,220,0.07)';
    x.fillRect(Math.floor(r() * W), Math.floor(r() * H), 1 + Math.floor(r() * 2), 1);
  }
  for (let i = 0; i < 5; i++) R(30 + r() * 380, 40 + r() * 300, 1, 10 + r() * 40, 'rgba(120,70,40,0.35)');
  return c;
}

// ───────── 같은 벽 앞에서 찍은 사진 스물네 장 ─────────

function photosPage(st) {
  const s = new Sheet(452, 396, 'slip', 19);
  const x = s.x;
  const r = rng(77);
  const names = { 3: '이정애', 9: '김만복', 14: '강두식', 20: '오태식', 21: '(긁힘)' };
  if (st.f.ohTaken) names[22] = '오태민';
  names[23] = '관리원';
  const box = (px, py, w, h, c) => {
    x.fillStyle = c;
    x.fillRect(Math.round(px), Math.round(py), Math.round(w), Math.round(h));
  };
  for (let i = 0; i < 24; i++) {
    const px = 20 + (i % 6) * 70;
    const py = 14 + Math.floor(i / 6) * 94;
    box(px + 2, py + 3, 62, 74, 'rgba(0,0,0,0.25)');
    box(px, py, 62, 74, '#efe9d8');
    // 마지막 한 장은 아직 비어 있다
    const empty = i === 23 || (i === 22 && !st.f.ohTaken);
    box(px + 4, py + 4, 54, 62, '#8c8a7a');
    box(px + 4, py + 4 + 38, 54, 24, '#5c5b50');
    box(px + 4 + 34, py + 4, 9, 40, '#7d7a69');
    if (!empty) {
      const skin = ['#b99a80', '#a98a70', '#c4a68c', '#9c7f68'][Math.floor(r() * 4)];
      const hair = ['#1d1916', '#2a221d', '#8a8780', '#4a3a2e'][Math.floor(r() * 4)];
      const top = ['#3b4048', '#5a3a36', '#4a5142', '#6a6154', '#2f3a4a', '#77684e'][Math.floor(r() * 6)];
      const h = 40 + r() * 5;
      const cx = px + 31 + (r() - 0.5) * 3;
      const ty = py + 66 - h;
      box(cx - 13, ty + 21, 26, h - 21, top);
      box(cx - 16, ty + 25, 5, h - 27, top);
      box(cx + 11, ty + 25, 5, h - 27, top);
      box(cx - 6, ty + 3, 12, 16, skin);
      box(cx - 7, ty, 14, 6, hair);
      if (r() < 0.5) box(cx - 8, ty + 2, 3, 13, hair), box(cx + 5, ty + 2, 3, 13, hair);
      // 모두 눈이 지워져 있다
      box(cx - 5, ty + 9, 10, 3, '#15120f');
      box(cx - 2, ty + 19, 4, 3, skin);
    }
    for (let k = 0; k < 60; k++) box(px + 4 + r() * 54, py + 4 + r() * 62, 1, 1, r() < 0.5 ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.14)');
    if (names[i]) s.t(names[i], px + 31, py + 78, { font: FONT.small, align: 'center', color: i === 23 ? PEN.red : PEN.black });
    else s.line(px + 18, py + 82, 26, PEN.gray, 0.5);
  }
  return s.c;
}

// ───────── 백백 헌납 및 퇴거 대장 ─────────

/** 세로로, 오른쪽 줄부터 */
function vertical(s, str, x, y, per, o = {}) {
  let i = 0;
  let cx = x;
  const lh = o.lh ?? 18;
  for (const ch of str) {
    if (i === per) {
      i = 0;
      cx -= o.gap ?? 26;
    }
    if (ch === ' ') {
      if (i) i++;
      continue;
    }
    s.t(ch, cx, y + i * lh, { font: o.font ?? FONT.talk, align: 'center', color: o.color });
    i++;
  }
  return cx;
}

/** 문틈에 꽂힌 전단지. 위아래는 친절하고, 가운데만 뜻을 알 수 없다 */
function flyerPage(marked) {
  const s = new Sheet(372, 396, 'slip', 31);
  s.box(12, 12, 348, 372, PEN.red, 0.7);
  s.t(FLYER.head, 186, 24, { font: FONT.h3, align: 'center' });
  s.p(FLYER.body, 32, 54, 308, { lh: 18 });
  s.line(32, 96, 308, PEN.black, 0.5);
  const o = { lh: 17, gap: 27 };
  let x = vertical(s, CHANT[0], 294, 106, 13, o);
  s.vline(x - 20, 106, 219, PEN.black, 0.4);
  x = vertical(s, CHANT[1], x - 40, 106, 13, { ...o, color: PEN.red });
  s.vline(x - 20, 106, 219, PEN.black, 0.4);
  vertical(s, CHANT[2], x - 40, 106, 13, o);
  s.line(32, 333, 308, PEN.black, 0.5);
  s.t(FLYER.when, 186, 341, { font: FONT.bold, align: 'center' });
  s.t(FLYER.how, 186, 360, { align: 'center' });
  if (marked) {
    s.x.font = FONT.body;
    const x0 = 186 - s.x.measureText(FLYER.how).width / 2;
    const w = s.x.measureText('흰 옷').width;
    for (const y of [375, 378]) s.pen([[x0 - 1, y], [x0 + w * 0.5, y + 1], [x0 + w + 2, y - 1]]);
  }
  return s.c;
}

function ledgerPages(st) {
  const out = [];
  {
    const s = new Sheet(420, 396, 'hanji', 23);
    s.t('白白', 210, 62, { font: FONT.h0.replace('Bold', ''), align: 'center' });
    s.t('獻納 및 退去 臺帳', 210, 128, { font: FONT.h2r, align: 'center' });
    s.line(110, 164, 200, PEN.black, 0.8, 2);
    s.t('백백 헌납 및 퇴거 대장', 210, 178, { font: FONT.talk, align: 'center' });
    s.t('백화빌라 · 1991 ~', 210, 206, { align: 'center', color: PEN.gray });
    s.seal(174, 260, 72);
    out.push(s.c);
  }
  {
    const s = new Sheet(420, 396, 'hanji', 24);
    s.t('뜻', 210, 26, { font: FONT.h3, align: 'center' });
    let y = 66;
    for (const l of DOCTRINE) y = s.p(l, 46, y, 330, { font: FONT.talk, lh: 26 }) + 16;
    s.t('百花는 白化라. 이 집의 이름이 곧 뜻이다.', 46, y + 4, { color: PEN.red });
    s.seal(334, 318, 48);
    out.push(s.c);
  }
  {
    const s = new Sheet(420, 396, 'hanji', 27);
    s.t('소리', 210, 20, { font: FONT.h3, align: 'center' });
    s.line(40, 48, 340, PEN.black, 0.7);
    let x = vertical(s, CHANT[0], 366, 62, 15);
    s.vline(x - 18, 60, 274, PEN.black, 0.4);
    x = vertical(s, CHANT[1], x - 36, 62, 15, { color: PEN.red });
    s.vline(x - 18, 60, 274, PEN.black, 0.4);
    vertical(s, CHANT[2], x - 36, 62, 15);
    s.t('입으로 외지 말 것. 틀어 두면 저절로 난다.', 40, 352, { font: FONT.bold });
    out.push(s.c);
  }
  {
    const s = new Sheet(452, 396, 'hanji', 25);
    s.t('헌납 · 퇴거', 226, 18, { font: FONT.h3, align: 'center' });
    const cols = [22, 106, 160, 260, 338];
    s.line(18, 46, 416, PEN.black, 0.9, 2);
    ['이름', '호수', '헌납', '퇴거', '처리'].forEach((h, i) => s.t(h, cols[i], 53, { font: FONT.bold }));
    s.line(18, 71, 416);
    let y = 72;
    for (const r of ledgerRows(st)) {
      const you = r[0] === '(묻지 않음)';
      const mine = r[4].startsWith('관리원이');
      s.x.font = FONT.body;
      r.forEach((c, i) => {
        const w = (cols[i + 1] ?? 436) - cols[i] - 4;
        const ls = wrapText(s.x, c, w);
        ls.slice(0, 2).forEach((l, k) => s.t(l, cols[i], y + (ls.length > 1 ? 4 : 11) + k * 15, { color: you || (mine && i === 4) ? PEN.red : PEN.black }));
      });
      y += 36;
      s.line(18, y, 416, PEN.black, 0.3);
    }
    s.seal(398, 354, 36);
    out.push(s.c);
  }
  {
    const s = new Sheet(452, 396, 'hanji', 26);
    s.t('관리원을 들이는 법', 226, 14, { font: FONT.h3, align: 'center' });
    s.line(30, 40, 392);
    let y = 48;
    for (const [n, t] of RULE_TRUTH) {
      const ok = st.rules[Number.parseInt(n, 10)];
      s.t(n, 32, y, { font: FONT.bold, color: PEN.red });
      s.t(t, 72, y);
      // 지킨 것은 볼펜 체크, 어긴 것은 꽉 찬 고무인
      if (ok === true) s.check(402, y + 1);
      else if (ok === false) s.mark('어김', 388, y - 3, 36, 16, { solid: true, tilt: 0.04 });
      y += 26;
    }
    s.line(30, y, 392);
    s.p(RULE_TRUTH_END, 32, y + 11, 336, { lh: 20, font: FONT.bold, color: PEN.red });
    s.seal(384, y + 14, 42);
    out.push(s.c);
  }
  return out;
}

// ───────── 문서 보기 ─────────

/** 낡은 종이를 화면 가운데에 띄운다. CRT 필터 안쪽에서 그려지므로 주사선이 그대로 얹힌다 */
export class Documents {
  constructor(g) {
    this.g = g;
    this.active = null;
  }

  open(id, o = {}) {
    const st = this.g.s;
    const a = { id, page: 0, t: 0, closed: false, opts: o };
    if (id === 'rules') {
      a.pages = RULE_PAGES.filter((p) => p.day <= st.rulesUpTo).map(rulePage);
      a.page = o.page ?? Math.min(this.lastRule ?? 0, a.pages.length - 1);
      a.osd = 'RULEBOOK';
      st.f.rulesRead = st.rulesUpTo;
    } else if (id === 'register') {
      a.pages = [registerPage(), parcelPage(st)];
      a.tabs = ['입주자 명부', '택배 대장'];
      a.page = o.page ?? 0;
      a.osd = 'REGISTER';
      st.f.registerRead = true;
    } else if (id === 'log') {
      a.pages = logPages(st);
      // 처음에는 전임자가 적은 첫 장부터, 그다음부터는 방금 적은 장을 편다
      a.page = st.f.logRead ? a.pages.length - 1 : 0;
      a.osd = 'LOGBOOK';
      st.f.logRead = true;
    } else if (id === 'page25' || id === 'page26') {
      a.pages = [tornPage(LOG_OLD[id === 'page25' ? 4 : 5], 452)];
      if (id === 'page26') a.pages.push(tornBack());
      a.osd = 'TORN PAGE';
    } else if (id === 'mail') {
      a.pages = [mailPage()];
      a.osd = 'MAILBOX';
    } else if (id === 'board') {
      a.pages = [boardPage(st)];
      a.osd = 'NOTICE';
    } else if (id === 'flyer101' || id === 'flyer201') {
      a.pages = [flyerPage(id === 'flyer101')];
      a.osd = 'LEAFLET';
    } else if (id === 'meters') {
      a.pages = [meterPage()];
      a.osd = 'METER';
      st.f.meter = true;
    } else if (id === 'photos') {
      a.pages = [photosPage(st)];
      a.osd = 'PHOTO';
    } else if (id === 'ledger') {
      a.pages = ledgerPages(st);
      a.osd = 'LEDGER';
      a.seen = new Set([0]);
    }
    this.active = a;
    this.g.audio.play('paper');
    this.g.onOverlay?.();
    return this.g.flow.until(() => a.closed);
  }

  close() {
    const a = this.active;
    if (!a) return;
    if (a.id === 'rules') this.lastRule = a.page;
    a.closed = true;
    this.active = null;
    this.g.audio.play('paper', { gain: 0.7 });
    this.g.onOverlay?.();
  }

  reset() {
    this.active = null;
    this.lastRule = 0;
  }

  turn(d) {
    this.show((this.active?.page ?? 0) + d);
  }

  /** n 번째 장을 편다 */
  show(n) {
    const a = this.active;
    if (!a || n === a.page || n < 0 || n >= a.pages.length) return;
    a.page = n;
    a.seen?.add(n);
    this.g.audio.play('paper');
  }

  // ───────── 손가락으로 보기 ─────────

  /**
   * 종이의 배율과 왼쪽 위 자리. 장을 넘기면 처음 크기로 돌아간다.
   * 휴대폰에서는 화면 폭에 맞춰 키우고, 넘치는 아래쪽은 끌어서 본다
   */
  sight(a) {
    const pg = a.pages[a.page];
    if (a.view?.pg === pg) return a.view;
    const k = this.g.ui.big ? Math.min(1.6, 616 / pg.width) : 1;
    a.view = { pg, k, k0: k, x: 320 - (pg.width * k) / 2, y: 8, sx: 0, sy: 0 };
    this.settleView(a.view);
    return a.view;
  }

  settleView(v) {
    const w = v.pg.width * v.k;
    const h = v.pg.height * v.k;
    v.x = w <= 624 ? 320 - w / 2 : Math.max(632 - w, Math.min(8, v.x));
    v.y = h <= 432 ? 224 - h / 2 : Math.max(440 - h, Math.min(8, v.y));
  }

  zoomTo(v, k, cx, cy) {
    const n = Math.max(v.k0, Math.min(3.2, k));
    v.x = cx - ((cx - v.x) * n) / v.k;
    v.y = cy - ((cy - v.y) * n) / v.k;
    v.k = n;
  }

  handle(a, inp) {
    const v = this.sight(a);
    const d = inp.drag;
    if (d.zoom !== 1) this.zoomTo(v, v.k * d.zoom, d.cx, d.cy);
    v.x += d.x;
    v.y += d.y;
    // 키우지 않은 종이는 옆으로 밀어 넘긴다
    const flat = v.k < v.k0 * 1.05;
    if (inp.fingers.size === 1 && flat) {
      v.sx += d.x;
      v.sy += d.y;
    } else {
      if (!inp.fingers.size && Math.abs(v.sx) > 110 && Math.abs(v.sx) > Math.abs(v.sy) * 2) this.turn(-Math.sign(v.sx));
      v.sx = v.sy = 0;
    }
    this.settleView(v);
    if (d.x || d.y || d.zoom !== 1) this.taught = true;
    if (!inp.mouse.clicked) return;
    // 두 번 누르면 그 자리를 키우고, 다시 두 번 누르면 되돌린다
    const { x, y } = inp.mouse;
    inp.eatClick();
    if (a.t - (a.tapAt ?? -9) < 0.36 && Math.hypot(x - a.tapX, y - a.tapY) < 60) {
      a.tapAt = -9;
      if (flat) this.zoomTo(v, Math.max(v.k0 * 1.6, 2), x, y);
      else this.zoomTo(v, v.k0, x, y);
      this.settleView(v);
      this.taught = true;
      this.g.audio.play('paper', { gain: 0.4 });
    } else Object.assign(a, { tapAt: a.t, tapX: x, tapY: y });
  }

  update(dt) {
    const a = this.active;
    if (!a) return;
    a.t += dt;
    const inp = this.g.input;
    if (inp.touch) this.handle(a, inp);
    if (inp.eat('ArrowLeft', 'KeyA')) this.turn(-1);
    if (inp.eat('ArrowRight', 'KeyD')) this.turn(1);
    if (inp.mouse.wheel) this.turn(Math.sign(inp.mouse.wheel));
    if (a.t > 0.2 && inp.eat('Escape', 'KeyE', 'KeyQ', 'KeyR', 'KeyL', 'Space', 'Enter')) this.close();
  }

  draw(ui) {
    const a = this.active;
    if (!a) return;
    ui.dim(0.62);
    const pg = a.pages[a.page];
    const k = Math.min(1, a.t * 5);
    const e = 1 - (1 - k) ** 3;
    if (ui.input.touch) {
      this.drawTouch(ui, a, pg, e);
      return;
    }
    const x = Math.round(320 - pg.width / 2);
    const y = Math.round(44 + (1 - e) * 60);
    ui.rect(x + 5, y + 6, pg.width, pg.height - 16, '#000', 0.5 * e);
    ui.image(pg, x, y, pg.width, pg.height, e);
    if (a.t < 0.18) return;

    if (a.tabs) {
      a.tabs.forEach((t, i) => {
        if (ui.button(`tab${i}`, t, x + pg.width - 2, y + 24 + i * 34, 84, 28, { selected: a.page === i, font: FONT.body })) this.show(i);
      });
    }
    const by = 450;
    if (!a.tabs && a.pages.length > 1) {
      if (a.page > 0 && ui.button('prev', '◀ 이전', 226, by, 70, 21)) this.turn(-1);
      if (a.page < a.pages.length - 1 && ui.button('next', '다음 ▶', 344, by, 70, 21)) this.turn(1);
      ui.osd(`${a.page + 1}/${a.pages.length}`, 320, by + 5, { font: FONT.body, align: 'center', color: INK.white });
    }
    ui.osd(a.osd, 24, by - 2, { font: FONT.h2, color: INK.red });
    const w = 128;
    if (ui.area('close', 640 - w - 22, by - 4, w, 26)) this.close();
    else ui.osd('ESC : EXIT', 616, by + 1, { font: FONT.talk, color: ui.hot === 'close' ? INK.white : INK.yellow, align: 'right' });
  }

  /** 종이를 화면에 맞춰 키우고, 아래 띠에 이름과 쪽수를 적는다. 닫기와 넘기기는 화면 밖 단추가 맡는다 */
  drawTouch(ui, a, pg, e) {
    const v = this.sight(a);
    ui.at(v.k, v.x + v.sx * 0.3, v.y + (1 - e) * 60, () => {
      ui.rect(4, 5, pg.width, pg.height, '#000', 0.4 * e);
      ui.sheet(pg, 0, 0, e);
    });
    const { big } = ui;
    ui.rect(0, 446, 640, 34, '#000', 0.78);
    const font = big ? FONT.h3 : FONT.talk;
    const y = big ? 452 : 455;
    ui.osd(a.osd, 22, y, { font, color: INK.red });
    if (a.pages.length > 1 && !a.tabs) ui.osd(`${a.page + 1}/${a.pages.length}`, 230, y, { font, align: 'center', color: INK.white });
    if (!this.taught) ui.osd('끌어서 보고, 두 번 눌러 키운다', 618, y, { font, align: 'right', color: INK.white });
  }
}
