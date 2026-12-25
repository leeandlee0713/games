import css from './style.css?inline';
import { brushTitle, seal } from './Brush.js';
import { clamp } from '../engine/math.js';

const el = (tag, o = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(o)) {
    if (k === 'cls') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.filter(Boolean));
  return n;
};
/** '[E] 이야기하기' 처럼 적은 글에서 [ ] 안을 글쇠 모양으로 바꾼다 */
const keyed = (s) => s.split(/(\[[^\]]+\])/).filter(Boolean).map((p) => (p[0] === '[' ? el('kbd', { text: p.slice(1, -1) }) : p));

const LO = 60;
const HI = 1660;
export const clock = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

/** 화면 위에 얹는 글씨와 차림표. 바뀐 것만 고쳐 쓴다 */
export class UI {
  constructor(gfx) {
    document.head.append(el('style', { text: css }));
    this.root = el('div', { id: 'ui' });
    document.body.append(this.root);
    this.last = {};
    this.menuOn = null;
    this.tick = null;
    const size = () => {
      const dpr = window.devicePixelRatio || 1;
      const h = window.innerHeight * dpr;
      const w = window.innerWidth * dpr;
      const u = Math.max(1, Math.round(Math.min(h / 450, w / 700)));
      this.root.style.setProperty('--u', `${u / dpr}px`);
      // 창이 낮으면 차림표를 촘촘하게 짠다
      this.root.classList.toggle('low', h / u < 440);
    };
    size();
    window.addEventListener('resize', size);
    this.build();
    window.addEventListener('keydown', (e) => this.key(e), true);
  }

  build() {
    const { root } = this;
    const alt = (y) => `${(1 - (y - LO) / (HI - LO)) * 100}%`;
    this.speedN = el('b', { cls: 'line' });
    this.speed = el('div', { id: 'speed', cls: 'fade gone' }, this.speedN, el('span', { cls: 'f9 line', text: '시속 km' }));
    this.altMe = el('div', { cls: 'me f9 line' });
    this.altT = document.createTextNode('');
    this.altMe.append(this.altT);
    this.alt = el('div', { id: 'alt', cls: 'fade gone' });
    for (let y = 100; y <= 1600; y += 100) this.alt.append(el('i', { cls: y % 500 ? '' : 'long', style: `top:${alt(y)}` }));
    this.alt.append(el('div', { cls: 'sea', style: `top:${alt(646)};height:${(176 / (HI - LO)) * 100}%` }), this.altMe);
    this.runN = el('span', { cls: 'line' });
    this.runT = el('span', { cls: 'line t' });
    this.run = el('div', { id: 'run', cls: 'fade gone' }, this.runN, this.runT);
    this.pop = el('div', { id: 'pop', cls: 'line' });
    this.ask = el('div', { id: 'ask', cls: 'line fade gone' });
    this.hint = el('div', { id: 'hint', cls: 'line fade gone' });
    // 왼쪽 아래의 작은 지도와, 지금이 몇 인칭인지
    this.disc = el('div', { cls: 'disc' }, el('span', { cls: 'f7 line', text: '북' }));
    this.eyeN = el('span');
    this.mini = el('div', { id: 'mini', cls: 'fade gone' }, this.disc, el('div', { cls: 'side f9 line' }, el('div', {}, el('kbd', { text: 'V' }), this.eyeN), el('div', {}, el('kbd', { text: 'M' }), '지도')));
    this.hud = el('div', { id: 'hud' }, this.speed, this.alt, this.run, this.mini, this.pop, el('div', { id: 'foot' }, this.ask, this.hint));
    this.cardH = el('h2', { cls: 'line' });
    this.cardP = el('p', { cls: 'line' });
    this.card = el('div', { id: 'card', cls: 'gone' }, seal(), el('div', {}, this.cardH, this.cardP));
    this.cap = el('div', { id: 'cap', cls: 'line f14 gone' });
    this.skip = el('div', { id: 'skip', cls: 'f9 line fade gone' }, ...keyed('[Space] 건너뛰기'));
    root.append(this.hud, this.card, this.cap, this.skip);
  }

  put(k, node, v) {
    if (this.last[k] === v) return;
    this.last[k] = v;
    node.textContent = v;
  }

  show(k, node, on) {
    if (this.last[k] === on) return;
    this.last[k] = on;
    node.classList.toggle('gone', !on);
  }

  /** s: { on, speed, y, first, run } */
  gauges(s) {
    this.show('sp', this.speed, s.on && s.speed > 6);
    this.show('al', this.alt, s.on && (s.speed > 9 || !!s.run));
    if (s.on) {
      this.put('spn', this.speedN, String(Math.round(s.speed * 3.6)));
      const y = Math.round(s.y);
      if (this.last.y !== y) {
        this.last.y = y;
        this.altT.data = `${y}m`;
        this.altMe.style.top = `${clamp(1 - (y - LO) / (HI - LO), 0, 1) * 100}%`;
      }
    }
    this.show('rn', this.run, s.on && !!s.run);
    if (s.run) {
      this.put('rnn', this.runN, s.run.name);
      this.put('rnt', this.runT, clock(s.run.t));
    }
  }

  /** 작은 지도. size 는 지름 도트 수이고 0 이면 글쇠 안내만 남는다 */
  dial(on, size, third) {
    this.show('mn', this.mini, on);
    if (this.last.dial !== size) {
      this.last.dial = size;
      this.root.style.setProperty('--dial', size);
      this.disc.style.display = size ? '' : 'none';
    }
    this.put('eye', this.eyeN, third ? '3인칭' : '1인칭');
  }

  close(n) {
    this.pop.replaceChildren(el('span', {}, '아슬아슬 ', el('b', { text: `×${n}` })));
  }

  prompt(s) {
    if (this.last.ask === s) return;
    this.last.ask = s;
    if (s) this.ask.replaceChildren(...keyed(s));
    this.ask.classList.toggle('gone', !s);
  }

  hints(list) {
    const k = list.join('|');
    if (this.last.hint === k) return;
    this.last.hint = k;
    if (k) this.hint.replaceChildren(...list.map((s) => el('div', {}, ...keyed(s))));
    this.hint.classList.toggle('gone', !k);
  }

  place(name, line, sec = 4.6) {
    this.cardH.textContent = name;
    this.cardP.textContent = line;
    this.card.classList.remove('gone');
    clearTimeout(this.cardT);
    this.cardT = setTimeout(() => this.card.classList.add('gone'), sec * 1000);
  }

  caption(s) {
    if (this.last.cap === s) return;
    this.last.cap = s;
    if (s) this.cap.textContent = s;
    this.cap.classList.toggle('gone', !s);
  }

  // ── 이야기 ──
  talk(o) {
    this.talkN?.remove();
    this.talkN = null;
    if (!o) return;
    this.line = o.text;
    this.typed = 0;
    this.lineP = el('p');
    this.nextN = el('div', { cls: 'next f9' }, ...keyed(o.more ? '[E] 다음' : '[E] 닫기'));
    this.nextN.style.visibility = 'hidden';
    this.talkN = el('div', { id: 'talk', role: 'dialog' }, el('h3', { text: o.name }, el('small', { text: o.role })), this.lineP, this.nextN);
    this.root.append(this.talkN);
  }

  /** 글자가 하나씩 찍힌다 */
  type(dt) {
    if (!this.talkN || this.typed >= this.line.length) return false;
    const a = Math.floor(this.typed);
    this.typed = Math.min(this.line.length, this.typed + dt * 34);
    const b = Math.floor(this.typed);
    if (b > a) this.lineP.textContent = this.line.slice(0, b);
    if (b >= this.line.length) this.nextN.style.visibility = '';
    return b > a && /\S/.test(this.line[b - 1]);
  }

  typeAll() {
    if (this.typed >= this.line.length) return false;
    this.typed = this.line.length;
    this.lineP.textContent = this.line;
    this.nextN.style.visibility = '';
    return true;
  }

  // ── 차림표 ──
  /**
   * items: { label, value(), note, go(), side(dir) }. o: { title, head, mid, veil, back() }
   */
  menu(items, o = {}) {
    this.shut();
    const box = el('div', { cls: `menu${o.mid ? ' mid' : ''}${o.ink ? ' ink' : ''}`, role: 'menu' });
    if (o.title) box.append(el('h2', { cls: 'line', text: o.title }));
    if (o.head) box.append(o.head);
    const note = el('div', { cls: 'note line' });
    const m = { items, o, box, at: o.at ?? 0, nodes: [], note };
    items.forEach((it, i) => {
      const v = el('small', { text: it.value ? it.value() : '' });
      const b = el('button', { cls: 'line', role: 'menuitem', onpointerenter: () => this.pick(i), onclick: () => { this.pick(i); this.go(); } }, el('span', { text: it.label }), v);
      b.v = v;
      m.nodes.push(b);
      box.append(b);
    });
    if (items.some((i) => i.note)) box.append(note);
    const parts = [];
    if (o.veil) parts.push(el('div', { id: 'veil' }));
    if (o.art) parts.push(o.art);
    m.parts = parts;
    this.menuOn = m;
    this.root.append(...parts, o.into ?? box);
    if (o.into) o.into.append(box);
    m.top = o.into ?? box;
    this.pick(m.at, true);
    document.body.style.cursor = 'default';
    return m;
  }

  shut() {
    const m = this.menuOn;
    if (!m) return;
    m.top.remove();
    for (const p of m.parts) p.remove();
    this.menuOn = null;
    document.body.style.cursor = '';
  }

  pick(i, quiet) {
    const m = this.menuOn;
    if (!m || !m.items.length) return;
    const n = m.items.length;
    const j = ((i % n) + n) % n;
    if (j !== m.at && !quiet) this.tick?.('move');
    m.at = j;
    m.nodes.forEach((b, k) => b.classList.toggle('on', k === j));
    m.note.textContent = m.items[j].note ?? '';
    m.o.onpick?.(j);
  }

  refresh() {
    const m = this.menuOn;
    m?.items.forEach((it, i) => it.value && (m.nodes[i].v.textContent = it.value()));
  }

  go() {
    const it = this.menuOn?.items[this.menuOn.at];
    if (!it) return;
    this.tick?.('ok');
    if (it.go) it.go();
    else if (it.side) {
      it.side(1);
      this.refresh();
    }
  }

  key(e) {
    const m = this.menuOn;
    if (!m || e.ctrlKey || e.metaKey || e.altKey) return;
    const c = e.code;
    const d = { ArrowUp: -1, KeyW: -1, ArrowDown: 1, KeyS: 1 }[c];
    const s = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 }[c];
    if (d) this.pick(m.at + d);
    else if (s) {
      const it = m.items[m.at];
      if (it.side) {
        it.side(s);
        this.tick?.('move');
        this.refresh();
      }
    } else if (['Enter', 'Space', 'NumpadEnter', 'KeyE'].includes(c)) {
      if (!e.repeat) this.go();
    } else if (['Escape', 'KeyP', 'KeyM'].includes(c)) {
      if (m.o.back && !e.repeat) m.o.back();
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  title() {
    const c = brushTitle({ ink: [22, 24, 38] });
    c.className = 'name';
    const s = seal();
    s.className = 'seal';
    return el('div', { id: 'title' }, c, s, el('p', { text: '무너진 마교의 마지막 전령, 절벽을 길로 삼다' }));
  }

  keysTable(rows) {
    return el('dl', { cls: 'keys line' }, ...rows.flatMap(([k, t]) => [el('dt', {}, ...keyed(k)), el('dd', { text: t })]));
  }

  el = el;
}
