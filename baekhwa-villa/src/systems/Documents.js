import { FONT, INK, wrapText } from '../engine/UICanvas.js';
import { rng, fbm } from '../engine/ProceduralTextures.js';
import {
  RULES, RULE_PAGES, RESIDENTS, PARCELS, MEMO_TEXT, MAIL_TEXT, BOARD_TEXT, BOARD_OH, PHOTO_BACK, DOCTRINE, RULE_TRUTH, RULE_TRUTH_END, ledgerRows,
} from '../data/ScenarioData.js';

export const PEN = { black: '#241d14', red: '#8c2417', blue: '#27407e', gray: '#6b6150' };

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
    c.fillStyle = o.color ?? PEN.blue;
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
    s.t(`2026-11-${11 + pg.day}  21:5${pg.day}   집주인 → 백화빌라 관리실   P.01/01`, 26, 12, { font: FONT.small, color: '#4a4a48' });
    s.line(20, 26, 344, '#4a4a48', 0.6);
    y = 38;
  } else s.holes();
  s.t(pg.head, 192, y, { font: FONT.h3, align: 'center' });
  s.line(120, y + 26, 144, PEN.black, 0.8, 2);
  y += 44;
  for (const n of pg.rules) {
    s.t(`제${n}조`, 34, y, { font: FONT.bold, color: PEN.red });
    y = s.p(RULES[n].text, 76, y, 276, { lh: 20 }) + 13;
  }
  let hy = Math.max(y + 8, 312);
  for (const l of pg.hand.split('\n')) {
    s.hand(l, 150, hy);
    hy += 22;
  }
  s.seal(316, 340, 36);
  return s.c;
}

function registerPage(st) {
  const s = new Sheet(452, 396, 'ledger', 4);
  s.holes(3);
  s.t('입주자 명부', 30, 16, { font: FONT.h3 });
  s.t('백화빌라 관리실', 424, 26, { font: FONT.small, align: 'right', color: PEN.gray });
  const cols = [30, 82, 150, 190, 424];
  const top = 46;
  s.line(30, top, 394, PEN.black, 0.9, 2);
  ['호수', '성명', '나이', '비고'].forEach((h, i) => s.t(h, cols[i] + 6, top + 7, { font: FONT.bold }));
  s.line(30, top + 24, 394);
  let y = top + 24;
  for (const r of RESIDENTS) {
    const vac = r.name === '공실';
    const gone = r.room === '202' && (st.f.struck || st.f.struckByOwner);
    s.t(r.room, cols[0] + 6, y + 11, { font: FONT.bold });
    if (gone) {
      s.x.fillStyle = '#efece0';
      s.x.fillRect(cols[1] + 3, y + 7, 58, 20);
      s.x.fillRect(cols[2] + 3, y + 8, 30, 18);
      s.x.fillRect(cols[3] + 3, y + 6, 214, 22);
      s.t('공실', cols[1] + 6, y + 11, { color: PEN.gray });
    } else {
      s.t(r.name, cols[1] + 6, y + 11, { color: vac ? PEN.gray : PEN.black });
      s.t(r.age, cols[2] + 9, y + 11);
      s.x.font = FONT.body;
      const ls = wrapText(s.x, r.note, 224);
      ls.forEach((l, i) => s.t(l, cols[3] + 6, y + (ls.length > 1 ? 5 : 11) + i * 14, { color: vac ? PEN.gray : PEN.black }));
    }
    if (r.room === '404') s.hand('4층은 없음', 334, y + 12, { font: FONT.body, color: PEN.blue });
    y += 35;
    s.line(30, y, 394, PEN.black, 0.35);
  }
  // 수정액으로 덮은 자리. 기울여 보면 눌린 획이 남아 있다
  s.t('관리실', cols[0] + 4, y + 11, { font: FONT.bold });
  s.x.fillStyle = '#ebe8dc';
  s.x.fillRect(cols[1] + 3, y + 6, 60, 23);
  s.x.fillRect(cols[1] + 8, y + 4, 44, 27);
  s.t('한도윤', cols[1] + 8, y + 11, { color: '#d3cfbf' });
  s.t('(수정액)', cols[3] + 6, y + 11, { color: PEN.gray, font: FONT.small });
  y += 35;
  s.line(30, y, 394, PEN.black, 0.9, 2);
  for (const c of cols) s.vline(c, top, y - top);
  return s.c;
}

function parcelPage(st) {
  const s = new Sheet(452, 396, 'ledger', 6);
  s.holes(3);
  s.t('택배 · 등기 대장', 30, 16, { font: FONT.h3 });
  s.t('매일 아침 집주인이 확인함', 424, 26, { font: FONT.small, align: 'right', color: PEN.gray });
  const cols = [30, 76, 172, 312, 424];
  const top = 46;
  s.line(30, top, 394, PEN.black, 0.9, 2);
  ['날짜', '받는 이', '품목', '처리'].forEach((h, i) => s.t(h, cols[i] + 6, top + 7, { font: FONT.bold }));
  s.line(30, top + 24, 394);
  let y = top + 24;
  const rows = [...PARCELS, ...st.parcels];
  for (const r of rows.slice(-10)) {
    const mine = r.mine;
    const color = mine ? PEN.blue : PEN.black;
    s.t(r.d, cols[0] + 5, y + 9, { color });
    s.t(r.to, cols[1] + 5, y + 9, { color });
    s.t(r.item, cols[2] + 5, y + 9, { color });
    s.x.font = FONT.body;
    wrapText(s.x, r.res, 104).slice(0, 2).forEach((l, i, a) => s.t(l, cols[3] + 5, y + (a.length > 1 ? 2 : 9) + i * 14, { color }));
    y += 31;
    s.line(30, y, 394, PEN.black, 0.3);
  }
  for (const c of cols) s.vline(c, top, y - top);
  return s.c;
}

function memoPage() {
  const s = new Sheet(316, 268, 'note', 12);
  let y = 26;
  for (const l of MEMO_TEXT) y = s.p(l, 26, y, 264, { font: FONT.talk, lh: 24, hand: true, color: PEN.blue }) + (l ? 2 : -10);
  return s.c;
}

function mailPage() {
  const s = new Sheet(420, 392, 'old', 15);
  s.t('우편함에 꽂혀 있는 것들', 210, 18, { font: FONT.h3, align: 'center' });
  s.line(30, 46, 360);
  let y = 60;
  for (const m of MAIL_TEXT) {
    s.t(m.to, 32, y, { font: FONT.bold, color: PEN.red });
    y = s.p(m.body, 32, y + 20, 356, { lh: 19 }) + 14;
    s.line(30, y - 8, 360, PEN.gray, 0.4);
  }
  return s.c;
}

function boardPage(st) {
  const list = [...BOARD_TEXT];
  if (st.day >= 2) list.push(BOARD_OH);
  const s = new Sheet(420, 392, 'slip', 17);
  let y = 20;
  for (const b of list) {
    s.t(b.head, 30, y, { font: FONT.h3 });
    s.line(30, y + 24, 120, PEN.red, 0.8, 2);
    y = s.p(b.body, 30, y + 34, 360, { lh: 18 }) + 16;
  }
  return s.c;
}

function photoPage() {
  const s = new Sheet(360, 372, 'slip', 19);
  const x = s.x;
  x.fillStyle = '#0d0f10';
  x.fillRect(28, 24, 304, 212);
  const r = rng(77);
  // 사진: 202호 문, 바깥쪽에 걸린 사슬
  const block = (px, py, w, h, c) => {
    x.fillStyle = c;
    x.fillRect(28 + px, 24 + py, w, h);
  };
  block(0, 0, 304, 212, '#3c4640');
  block(0, 128, 304, 84, '#26352c');
  block(88, 14, 128, 198, '#1e2a30');
  block(96, 22, 112, 190, '#4d626c');
  block(108, 38, 88, 58, '#435660');
  block(108, 112, 88, 84, '#435660');
  block(132, 2, 40, 12, '#d8d2bd');
  x.font = FONT.small;
  x.textAlign = 'center';
  x.fillStyle = '#1a1a1a';
  x.fillText('202', 28 + 152, 24 + 3);
  for (let i = 0; i < 11; i++) block(196 + i * 3, 96 + Math.round(Math.sin(i / 3.2) * 7) + i, 4, 3, i % 2 ? '#d9b65a' : '#8b6d2c');
  block(222, 106, 14, 16, '#e0bd62');
  block(226, 100, 6, 7, '#7c6432');
  block(226, 112, 5, 5, '#2b2110');
  block(0, 0, 304, 8, '#0f1311');
  for (let i = 0; i < 1500; i++) {
    x.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.09)';
    x.fillRect(28 + Math.floor(r() * 152) * 2, 24 + Math.floor(r() * 106) * 2, 2, 2);
  }
  x.strokeStyle = '#d9482f';
  x.lineWidth = 2;
  x.strokeRect(28 + 184, 24 + 84, 66, 50);
  s.p(PHOTO_BACK, 40, 256, 290, { font: FONT.talk, lh: 24, hand: true });
  s.t('서부사진관', 330, 340, { font: FONT.small, align: 'right', color: PEN.gray });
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
    const s = new Sheet(452, 396, 'hanji', 25);
    s.t('헌납 · 퇴거', 226, 18, { font: FONT.h3, align: 'center' });
    const cols = [22, 106, 166, 268, 350];
    s.line(18, 46, 416, PEN.black, 0.9, 2);
    ['이름', '호수', '헌납', '퇴거', '처리'].forEach((h, i) => s.t(h, cols[i], 53, { font: FONT.bold }));
    s.line(18, 71, 416);
    let y = 72;
    for (const r of ledgerRows(st)) {
      const you = r[0].startsWith('(');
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
    s.t('관리원을 들이는 법', 226, 18, { font: FONT.h3, align: 'center' });
    s.line(30, 46, 392);
    let y = 58;
    for (const [n, t] of RULE_TRUTH) {
      const k = Number(n[0]);
      const ok = st.rules[k];
      s.t(n, 32, y, { font: FONT.bold, color: PEN.red });
      s.t(t, 68, y);
      if (ok === true) s.t('○ 지킴', 420, y, { color: PEN.blue, align: 'right', font: FONT.small });
      else if (ok === false) s.t('× 어김', 420, y, { color: PEN.red, align: 'right', font: FONT.small });
      y += 27;
    }
    s.line(30, y + 2, 392);
    s.p(RULE_TRUTH_END, 32, y + 14, 330, { lh: 21, font: FONT.bold, color: PEN.red });
    s.seal(382, y + 18, 42);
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
      a.pages = [registerPage(st), parcelPage(st)];
      a.tabs = ['입주자 명부', '택배 대장'];
      a.page = o.page ?? 0;
      a.osd = 'REGISTER';
      st.f.registerRead = true;
    } else if (id === 'memo') {
      a.pages = [memoPage()];
      a.osd = 'LETTER';
    } else if (id === 'mail') {
      a.pages = [mailPage()];
      a.osd = 'MAILBOX';
    } else if (id === 'board') {
      a.pages = [boardPage(st)];
      a.osd = 'NOTICE';
    } else if (id === 'photo') {
      a.pages = [photoPage()];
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
    const a = this.active;
    const n = a.page + d;
    if (n < 0 || n >= a.pages.length) return;
    a.page = n;
    a.seen?.add(n);
    this.g.audio.play('paper');
  }

  update(dt) {
    const a = this.active;
    if (!a) return;
    a.t += dt;
    const inp = this.g.input;
    if (a.erase) {
      a.erase.t += dt;
      if (a.erase.t > 1.5) {
        this.g.s.f.struck = true;
        a.erase = null;
        a.opts.erase = false;
        this.close();
      }
      return;
    }
    if (inp.eat('ArrowLeft', 'KeyA')) this.turn(-1);
    if (inp.eat('ArrowRight', 'KeyD')) this.turn(1);
    if (inp.mouse.wheel) this.turn(Math.sign(inp.mouse.wheel));
    if (a.t > 0.2 && !a.opts.erase && inp.eat('Escape', 'KeyE', 'KeyQ', 'KeyR', 'Space', 'Enter')) this.close();
  }

  draw(ui) {
    const a = this.active;
    if (!a) return;
    ui.dim(0.62);
    const pg = a.pages[a.page];
    const k = Math.min(1, a.t * 5);
    const e = 1 - (1 - k) ** 3;
    const x = Math.round(320 - pg.width / 2);
    const y = Math.round(44 + (1 - e) * 60);
    ui.rect(x + 5, y + 6, pg.width, pg.height - 16, '#000', 0.5 * e);
    ui.image(pg, x, y, pg.width, pg.height, e);
    if (a.t < 0.18) return;

    if (a.opts.erase) this.drawErase(ui, a, x, y);
    if (a.tabs) {
      a.tabs.forEach((t, i) => {
        if (ui.button(`tab${i}`, t, x + pg.width - 2, y + 24 + i * 34, 84, 28, { selected: a.page === i, font: FONT.body }) && a.page !== i) {
          a.page = i;
          this.g.audio.play('paper');
        }
      });
    }
    const by = 450;
    if (!a.tabs && a.pages.length > 1) {
      if (a.page > 0 && ui.button('prev', '◀ 이전', 226, by, 70, 21)) this.turn(-1);
      if (a.page < a.pages.length - 1 && ui.button('next', '다음 ▶', 344, by, 70, 21)) this.turn(1);
      ui.osd(`${a.page + 1}/${a.pages.length}`, 320, by + 5, { font: FONT.body, align: 'center', color: INK.white });
    }
    ui.osd(a.osd, 24, by - 2, { font: FONT.h2, color: INK.blue });
    if (!a.opts.erase) {
      const w = 128;
      if (ui.area('close', 640 - w - 22, by - 4, w, 26)) this.close();
      else ui.osd('ESC : EXIT', 616, by + 1, { font: FONT.talk, color: ui.hot === 'close' ? INK.white : INK.yellow, align: 'right' });
    }
  }

  /** 3일차: 명부에서 202호를 제 손으로 지운다 */
  drawErase(ui, a, x, y) {
    const rx = x + 84;
    const ry = y + 46 + 24 + 35 * 3 + 5;
    const w = 338;
    const h = 25;
    if (a.erase) {
      const k = Math.min(1, a.erase.t / 1.1);
      for (let i = 0; i < 3; i++) {
        const kk = Math.max(0, Math.min(1, k * 3 - i));
        ui.rect(rx + (i % 2 ? w * (1 - kk) : 0), ry + i * 8, w * kk, 9, '#efece0');
      }
      return;
    }
    if (ui.blink(1.5)) ui.frame(rx - 2, ry - 2, w + 4, h + 4, '#c03020');
    ui.osd('202호를 눌러 지운다', 320, 452, { font: FONT.talk, align: 'center', color: INK.yellow });
    if (ui.area('erase', rx, ry, w, h) || this.g.input.eat('KeyE', 'Enter')) {
      a.erase = { t: 0 };
      this.g.audio.play('drag', { dur: 0.9, gain: 0.5 });
    }
  }
}
