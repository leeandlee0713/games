const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// 가로로 들면 화면 양옆에, 세로로 들면 화면 아래에 단추 놓을 자리를 남긴다
const SIDE = 88;
const BELOW = 250;
const GAP = 8;
const ROWS = 6;

/** 누르면 글쇠를 대신 눌러 주는 단추 */
const CODES = {
  act: 'KeyE', light: 'KeyF', rules: 'KeyQ', reg: 'KeyR', log: 'KeyL', cctv: 'KeyC', close: 'Escape', skip: 'Escape', back: 'KeyS', prev: 'ArrowLeft', next: 'ArrowRight', ccw: 'KeyA', cw: 'KeyD',
};
const IDS = ['pause', 'run', 'cam0', 'cam1', 'cam2', 'tab0', 'tab1', ...Object.keys(CODES)];

/** 안티앨리어싱 없이 찍은 도트 원 */
function disc(size, paint) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const col = paint(Math.hypot(i - (size - 1) / 2, j - (size - 1) / 2) / (size / 2), i, j);
      if (!col) continue;
      x.fillStyle = col;
      x.fillRect(i, j, 1, 1);
    }
  }
  return c;
}

/**
 * 손가락 조작. 화면 바깥의 단추와 스틱을 그리고, 닿은 손가락을 나눠 준다.
 *   단추 → 글쇠    스틱 → input.stick    나머지 → 시점·문서 끌기와 클릭
 * 어떤 단추를 놓을지는 프레임마다 게임의 상태를 보고 정하고, 자리는 바뀔 때만 다시 잡는다.
 */
export class TouchPad {
  constructor(g, root) {
    this.g = g;
    this.root = root;
    this.touches = new Map();
    this.todo = [];
    this.text = new Map();
    this.tall = false;
    this.cap = Math.min(3, window.devicePixelRatio || 1);
    this.gaps = [];
    this.last = 0;
    this.eased = null;
    this.steady = false;
    this.plan = { kind: 'none', k: {}, stick: false, rows: null };
    this.sig = '';
    this.sprint = false;
    this.stillAt = 0;
    this.build();
    this.listen();
    this.arrange();
  }

  // ───────── 만들기 ─────────

  build() {
    const make = (tag, cls, parent = this.root) => {
      const e = document.createElement(tag);
      e.className = cls;
      if (tag === 'button') {
        e.type = 'button';
        e.tabIndex = -1;
      }
      parent.append(e);
      return e;
    };
    this.el = {};
    for (const id of IDS) {
      this.el[id] = make('button', `key ${id}`);
      this.el[id].dataset.id = id;
    }
    this.rows = Array.from({ length: ROWS }, (_, i) => {
      const box = make('div', 'row');
      const pick = make('button', 'pick', box);
      const less = make('button', 'step', box);
      const more = make('button', 'step', box);
      for (const b of [pick, less, more]) b.dataset.row = i;
      less.dataset.d = -1;
      more.dataset.d = 1;
      less.textContent = '−';
      more.textContent = '+';
      return { box, pick, label: make('span', 't', pick), value: make('span', 'v', pick), less, more };
    });
    this.stick = make('div', 'stick');
    const ring = disc(46, (r, i, j) => {
      if (r > 1) return null;
      if (r > 0.9) return '#5d554e';
      // 네 방향 눈금
      const a = Math.abs(i - 22.5);
      const b = Math.abs(j - 22.5);
      if (r > 0.7 && r < 0.82 && Math.min(a, b) < 1.6) return '#978d82';
      return 'rgba(15,11,10,0.72)';
    });
    const knob = disc(22, (r) => (r > 1 ? null : r > 0.82 ? '#cfcabb' : r > 0.5 ? '#38302b' : '#261f1c'));
    ring.className = 'ring';
    knob.className = 'knob';
    this.stick.append(ring, knob);
    this.knob = knob;
    this.note = make('p', 'note');
    this.note.textContent = '가로로 돌리면 화면이 커진다';

    // 화면의 크기와, 노치나 홈 막대가 가리는 폭을 재는 자
    this.probe = document.createElement('div');
    this.probe.className = 'probe';
    document.body.append(this.probe);
  }

  listen() {
    const o = { passive: false, capture: true };
    window.addEventListener('touchstart', (e) => this.start(e), o);
    window.addEventListener('touchmove', (e) => this.move(e), o);
    window.addEventListener('touchend', (e) => this.end(e, false), o);
    window.addEventListener('touchcancel', (e) => this.end(e, true), o);
    // 사파리의 두 손가락 확대와 길게 눌러 뜨는 메뉴
    window.addEventListener('gesturestart', (e) => e.preventDefault());
    window.addEventListener('contextmenu', (e) => {
      if (this.g.input.touch) e.preventDefault();
    });
    window.addEventListener('blur', () => this.letGo());
    document.addEventListener('visibilitychange', () => this.letGo());
    // 화면 낭독기는 손가락 대신 click 을 보낸다
    this.root.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.row) return this.choose(b);
      this.press(b.dataset.id);
      setTimeout(() => this.lift(b.dataset.id, 0), 90);
    });
    new ResizeObserver(() => this.arrange()).observe(this.probe);
    window.addEventListener('resize', () => this.arrange());
  }

  /** 누르고 있던 것을 모두 놓는다 */
  letGo() {
    for (const t of this.touches.values()) t.el?.classList.remove('hit');
    this.touches.clear();
    this.sprint = false;
    if (this.g.input.touch) this.g.input.release();
    this.knob.style.transform = '';
    this.stick.classList.remove('hit');
  }

  // ───────── 손가락 나누기 ─────────

  start(e) {
    const { input } = this.g;
    input.setTouch(true);
    if (e.cancelable) e.preventDefault();
    for (const c of e.changedTouches) {
      const b = c.target.closest?.('#pad button');
      const t = { x: c.clientX, y: c.clientY, at: performance.now(), el: b };
      if (b) {
        t.kind = b.dataset.row ? 'row' : 'key';
        t.id = b.dataset.id;
        t.list = this.listed;
        b.classList.add('hit');
        if (t.kind === 'key') this.press(t.id);
      } else if (this.inStick(t)) {
        t.kind = 'stick';
        this.grip(t);
      } else {
        t.kind = 'free';
        input.fingerDown(c.identifier, t.x, t.y);
      }
      this.touches.set(c.identifier, t);
    }
  }

  move(e) {
    if (e.cancelable) e.preventDefault();
    const { input } = this.g;
    for (const c of e.changedTouches) {
      const t = this.touches.get(c.identifier);
      if (!t) continue;
      if (t.kind === 'stick') this.push(t, c.clientX, c.clientY);
      else if (t.kind === 'free') input.fingerMove(c.identifier, c.clientX, c.clientY);
      else if (t.kind === 'row') t.el.classList.toggle('hit', this.over(t.el, c));
      // 뛰기를 누른 채로 밀어 방향을 튼다
      else if (t.id === 'run') input.lookBy(c.clientX - t.x, c.clientY - t.y);
      t.x = c.clientX;
      t.y = c.clientY;
    }
  }

  end(e, cancelled) {
    if (e.cancelable) e.preventDefault();
    const { input } = this.g;
    for (const c of e.changedTouches) {
      const t = this.touches.get(c.identifier);
      if (!t) continue;
      this.touches.delete(c.identifier);
      t.el?.classList.remove('hit');
      if (t.kind === 'stick') this.loose();
      else if (t.kind === 'free') input.fingerUp(c.identifier, cancelled);
      else if (t.kind === 'key') this.lift(t.id, performance.now() - t.at);
      else if (!cancelled && t.list === this.listed && this.over(t.el, c)) this.choose(t.el);
    }
    // 소리와 전체 화면은 손가락을 뗄 때만 허락된다
    if (!cancelled) input.gesture();
  }

  over(el, c) {
    const r = el.getBoundingClientRect();
    return c.clientX > r.left - 12 && c.clientX < r.right + 12 && c.clientY > r.top - 8 && c.clientY < r.bottom + 8;
  }

  // ───────── 단추 ─────────

  press(id) {
    const { g } = this;
    const { input } = g;
    if (id === 'pause') {
      this.todo.push(() => {
        if (!g.menu.active && g.mode !== 'title') g.menu.open('pause');
      });
    } else if (id === 'run') {
      this.sprint = !this.sprint;
      this.stillAt = performance.now();
    } else if (id.startsWith('cam')) this.todo.push(() => g.desk.channel(Number(id[3])));
    else if (id.startsWith('tab')) this.todo.push(() => g.docs.show(Number(id[3])));
    else if (id === 'act' && this.plan.act) this.todo.push(this.plan.act);
    else {
      input.pressed.add(CODES[id]);
      input.down.add(CODES[id]);
    }
  }

  lift(id, ms) {
    if (id === 'run') {
      // 톡 치면 켜 두고, 누르고 있었으면 떼는 순간 걷는다
      if (ms > 350) this.sprint = false;
    } else if (CODES[id]) this.g.input.down.delete(CODES[id]);
  }

  choose(b) {
    const r = this.plan.rows?.[Number(b.dataset.row)];
    if (!r || r.off || (r.step && !b.dataset.d)) return;
    r.run(Number(b.dataset.d ?? 1));
  }

  // ───────── 스틱 ─────────

  inStick(t) {
    const z = this.zone;
    return this.plan.stick && !!z && t.x < z.x && t.y > z.y && ![...this.touches.values()].some((o) => o.kind === 'stick');
  }

  /** 스틱은 손가락이 닿은 자리로 따라온다 */
  grip(t) {
    const { R, W, H, inset: s } = this;
    t.ox = clamp(t.x, s.l + R + 4, W - R);
    t.oy = clamp(t.y, R, H - s.b - R - 4);
    this.stick.style.left = `${t.ox - R}px`;
    this.stick.style.top = `${t.oy - R}px`;
    this.stick.classList.add('hit');
    this.push(t, t.x, t.y);
  }

  push(t, x, y) {
    const { R } = this;
    const dx = x - t.ox;
    const dy = y - t.oy;
    const L = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, R / L);
    this.knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    const m = clamp((L / R - 0.16) / 0.64, 0, 1);
    this.g.input.stick.x = (dx / L) * m;
    this.g.input.stick.y = (-dy / L) * m;
  }

  loose() {
    this.g.input.stick.x = this.g.input.stick.y = 0;
    this.knob.style.transform = '';
    this.stick.classList.remove('hit');
    const [x, y] = this.home ?? [0, 0];
    this.stick.style.left = `${x - this.R}px`;
    this.stick.style.top = `${y - this.R}px`;
  }

  // ───────── 지금 장면의 단추 ─────────

  /** id → [글, 상태]. 상태는 on 지금 쓸 수 있다, call 눌러야 한다, off 지금은 할 일이 없다 */
  scene() {
    const { menu, docs, dlg, desk, field, hud, mode, player, endings, tv } = this.g;
    const k = {};
    const p = { kind: mode, k, stick: false, rows: null, act: null };
    if (menu.active) {
      p.kind = `menu-${menu.screen}`;
      if (this.tall) p.rows = menu.touchRows();
      return p;
    }
    if (mode === 'title') return p;
    if (docs.active) {
      const a = docs.active;
      p.kind = 'docs';
      if (a.tabs) a.tabs.forEach((t, i) => (k[`tab${i}`] = [t, a.page === i ? 'on' : '']));
      else if (a.pages.length > 1) {
        k.prev = ['◀ 앞 장', a.page > 0 ? '' : 'off'];
        k.next = ['뒷장 ▶', a.page < a.pages.length - 1 ? '' : 'off'];
      }
      k.close = ['닫기', 'on'];
      return p;
    }
    k.pause = ['일시정지', ''];
    const talk = () => {
      if (dlg.choices) {
        if (this.tall) p.rows = dlg.choices.map((c, i) => ({ t: c.t, run: () => dlg.age > 0.25 && dlg.take(i) }));
      } else k.act = ['다음', ''];
    };
    if (mode === 'desk') {
      if (desk.paper) {
        if (desk.paper.ready) k.act = ['다음 근무로', 'call'];
        return p;
      }
      const g = desk.guide;
      k.rules = ['수칙집', g === 'rulebook' ? 'call' : ''];
      k.reg = ['명부·대장', g === 'register' ? 'call' : ''];
      k.log = ['민원 일지', g === 'log' ? 'call' : ''];
      k.cctv = [desk.cctv ? 'CCTV 끄기' : 'CCTV', desk.cctv ? 'on' : g === 'cctv' || desk.motion != null ? 'call' : ''];
      if (desk.cctv) for (let i = 0; i < 3; i++) k[`cam${i}`] = [`CAM ${i + 1}`, desk.ch === i ? 'on' : desk.motion === i ? 'call' : ''];
      if (dlg.active) talk();
      else if (desk.incoming) k.act = [desk.incoming.kind === 'phone' ? '전화 받기' : '인터폰 받기', 'call'];
      else if (desk.fax) {
        k.act = ['팩스 읽기', 'call'];
        p.act = () => desk.use('fax');
      } else {
        k.act = ['외근 나가기', desk.exit ? 'call' : 'off'];
        p.act = () => desk.use('flashlight');
      }
      return p;
    }
    if (mode === 'field') {
      if (field.frozen) return p;
      if (dlg.active) talk();
      else if (field.mini) {
        k.back = ['물러서기', ''];
        if ('needle' in field.mini) {
          k.ccw = ['◀', ''];
          k.cw = ['▶', ''];
        }
      } else {
        const s = field.target;
        p.stick = true;
        k.rules = ['수칙집', ''];
        k.light = ['손전등', player.flash ? 'on' : ''];
        k.run = ['뛰기', this.sprint ? 'on' : ''];
        k.act = [s && field.actions[s.id]?.hold ? '길게 누르기' : '상호작용', s ? 'on' : 'off'];
      }
      return p;
    }
    if (dlg.active) talk();
    else if (endings.write) k.act = ['누르고 적기', endings.write.on ? 'call' : 'off'];
    else if (hud.black?.skip || hud.subs[0]) k.act = ['넘기기', ''];
    if (tv.canSkip && tv.credits) k.skip = ['뉴스 건너뛰기', ''];
    return p;
  }

  update() {
    // 단추가 시킨 일은 프레임 맨 앞에서 한다
    for (const fn of this.todo.splice(0)) fn();
    if (!this.g.input.touch) return;
    this.pace();
    const p = this.scene();
    this.plan = p;
    this.running(p.stick);
    this.listed = `${p.kind}|${p.rows?.map((r) => r.t).join('|')}`;
    const sig = `${p.kind}|${Object.keys(p.k)}|${p.stick}|${p.rows?.length}|${p.rows?.map((r) => !!r.step)}`;
    if (sig !== this.sig) {
      this.sig = sig;
      this.place();
    }
    const put = (el, s) => {
      if (this.text.get(el) === s) return;
      this.text.set(el, s);
      el.textContent = s;
    };
    for (const id in p.k) {
      const [t, s] = p.k[id];
      put(this.el[id], t);
      for (const c of ['on', 'call', 'off']) this.el[id].classList.toggle(c, s === c);
    }
    p.rows?.forEach((r, i) => {
      const w = this.rows[i];
      put(w.label, r.t);
      put(w.value, r.v ?? '');
      w.pick.classList.toggle('off', !!r.off);
    });
  }

  /** 화면을 그리기 버거운 기기에서는 해상도를 한 단계씩 낮춘다. 낮춰도 그대로면 되돌리고 그만둔다 */
  pace() {
    const now = performance.now();
    const gap = now - this.last;
    this.last = now;
    if (this.steady || gap > 250) return;
    this.gaps.push(gap);
    if (this.gaps.length < 120) return;
    const mid = this.gaps.sort((a, b) => a - b)[60];
    this.gaps = [];
    const was = this.eased;
    if (was && mid > was.mid * 0.86) {
      this.steady = true;
      this.cap = was.cap;
      this.arrange();
      return;
    }
    this.eased = null;
    if (mid < 22 || this.cap <= 1.25) return;
    this.eased = { cap: this.cap, mid };
    this.cap = Math.max(1.25, this.cap * 0.75);
    this.arrange();
  }

  /** 뛰기는 한 번 치면 켜지고, 스틱을 놓고 멈춰 서면 꺼진다 */
  running(on) {
    const { input } = this.g;
    const now = performance.now();
    if (!on) this.sprint = false;
    if (input.stick.x || input.stick.y || [...this.touches.values()].some((t) => t.id === 'run')) this.stillAt = now;
    else if (now - this.stillAt > 1000) this.sprint = false;
    if (this.sprint) input.down.add('ShiftLeft');
    else input.down.delete('ShiftLeft');
  }

  // ───────── 자리 잡기 ─────────

  /** 창 크기나 방향, 조작하는 장치가 바뀌었을 때 */
  arrange() {
    const { input, R, ui } = this.g;
    const on = input.touch;
    const c = getComputedStyle(this.probe);
    const s = { t: parseFloat(c.paddingTop) || 0, r: parseFloat(c.paddingRight) || 0, b: parseFloat(c.paddingBottom) || 0, l: parseFloat(c.paddingLeft) || 0 };
    this.inset = s;
    this.W = this.probe.offsetWidth;
    this.H = this.probe.offsetHeight;
    const { W, H } = this;
    this.tall = on && H > W;
    const st = R.container.style;
    st.height = '';
    if (!on) st.inset = '';
    else if (this.tall) {
      st.inset = `${s.t}px ${s.r}px auto ${s.l}px`;
      st.height = `${Math.max(120, Math.min((W - s.l - s.r) * 0.75, H - s.t - s.b - BELOW))}px`;
    } else {
      const side = Math.max(SIDE, W * 0.085);
      st.inset = `${s.t}px ${s.r + side}px 0 ${s.l + side}px`;
    }
    R.cap = on ? this.cap : 2;
    R.resize();
    // 화면보다 성기게 그렸을 때는 부드럽게 늘려야 획의 굵기가 고르다
    R.canvas.style.imageRendering = on && this.cap < window.devicePixelRatio - 0.01 ? 'auto' : '';
    ui.big = on && R.scale < 1.1;
    this.root.hidden = !on;
    this.sig = '';
  }

  /** 단추마다 [x, y, 폭, 높이] 를 정한다 */
  place() {
    const { k, rows, stick, kind } = this.plan;
    const { W, H, inset: s, tall } = this;
    const c = this.g.R.rect;
    const box = {};
    const has = (id) => id in k;
    // 장면이 바뀌며 사라진 단추는 손가락이 남아 있어도 뗀 것으로 친다
    for (const t of this.touches.values()) if (t.kind === 'key' && !has(t.id)) this.lift(t.id, 0);
    this.zone = null;
    this.note.hidden = true;
    if (tall) {
      const w = Math.min(W - s.l - s.r - 20, 560);
      const x0 = s.l + (W - s.l - s.r - w) / 2;
      const end = H - s.b - 14;
      let y = c.top + c.height + 12;
      const small = clamp((end - y) * 0.15, 42, 54);
      const line = (ids, h) => {
        const n = ids.length;
        const bw = (w - GAP * (n - 1)) / n;
        ids.forEach((id, i) => (box[id] = [x0 + i * (bw + GAP), y, bw, h]));
        y += h + GAP + 2;
      };
      const top = ['back', 'rules', 'reg', 'log', 'cctv', 'light', 'tab0', 'tab1', 'prev', 'next', 'skip', 'pause'].filter(has);
      if (top.length === 1) {
        box[top[0]] = [x0 + w * 0.72, y, w * 0.28, small];
        y += small + GAP + 2;
      } else if (top.length) line(top, small);
      if (has('cam0')) line(['cam0', 'cam1', 'cam2'], small);
      const room = end - y;
      if (rows) {
        const h = clamp((room - GAP * (rows.length - 1)) / Math.max(1, rows.length), 34, 54);
        rows.forEach((_, i) => (box[`row${i}`] = [x0, y + i * (h + GAP), w, h]));
        this.note.hidden = !/warn|title/.test(kind) || room - rows.length * (h + GAP) < 48;
        this.note.style.cssText = `left:${x0}px;width:${w}px;top:${Math.min(end - 24, y + rows.length * (h + GAP) + 18)}px`;
      }
      const low = clamp((room - 90) * 0.3, 0, 70);
      if (stick) {
        this.R = clamp(Math.min(w * 0.17, room * 0.24), 42, 66);
        this.home = [x0 + this.R + 14, end - this.R - 14 - low * 0.4];
        this.zone = { x: W * 0.5, y: y - 4 };
        const bw = clamp(w * 0.36, 112, 160);
        const h = clamp(room * 0.34, 70, 92);
        const by = end - h - low * 0.4;
        box.act = [x0 + w - bw, by, bw, h];
        box.run = [x0 + w - bw, by - GAP - 2 - h * 0.68, bw, h * 0.68];
      } else {
        const one = has('act') ? 'act' : has('close') ? 'close' : null;
        if (one) box[one] = [x0, end - 66 - low, w, 66];
        if (has('cw')) {
          const h = clamp(room * 0.5, 70, 120);
          box.ccw = [x0, end - h - low, (w - 14) / 2, h];
          box.cw = [x0 + (w + 14) / 2, end - h - low, (w - 14) / 2, h];
        }
      }
    } else {
      const gl = c.left - s.l;
      const gr = W - s.r - c.left - c.width;
      const bw = clamp(Math.min(gl, gr) - 12, 64, 124);
      const lx = s.l + clamp((gl - bw) / 2, 6, 24);
      const rx = W - s.r - clamp((gr - bw) / 2, 6, 24) - bw;
      const top = s.t + 10;
      const end = H - s.b - 12;
      const u = clamp((end - top) / 340, 0.78, 1.2);
      const stack = (x, y, dir, list) => {
        for (const [id, h] of list) {
          if (!has(id)) continue;
          const hh = Math.round(h * u);
          if (dir < 0) y -= hh;
          box[id] = [x, y, bw, hh];
          y += dir < 0 ? -GAP : hh + GAP;
        }
        return y;
      };
      const desk = has('reg');
      const under = stack(lx, top, 1, [['pause', 42], ['back', 48], ...(desk ? [] : [['rules', 48]])]);
      stack(lx, end, -1, [['ccw', 104], ...(desk ? [['cctv', 50], ['log', 50], ['reg', 50], ['rules', 50]] : [])]);
      stack(rx, end, -1, [['cw', 104], ['close', 70], ['act', 80], ['skip', 50], ['run', 58], ['light', 48], ['next', 52], ['prev', 52], ['tab1', 52], ['tab0', 52], ['cam2', 42], ['cam1', 42], ['cam0', 42]]);
      if (stick) {
        this.R = clamp(Math.min(gl / 2 - 4, (end - under) * 0.42), 36, 62);
        this.home = [s.l + clamp(gl / 2, this.R + 6, this.R + 34), end - this.R - 10];
        this.zone = { x: c.left + c.width * 0.3, y: under - 4 };
      }
    }
    const set = (el, b) => {
      el.hidden = !b;
      if (b) el.style.cssText = `left:${b[0].toFixed(1)}px;top:${b[1].toFixed(1)}px;width:${b[2].toFixed(1)}px;height:${b[3].toFixed(1)}px`;
    };
    for (const id of IDS) set(this.el[id], has(id) ? box[id] : null);
    this.rows.forEach((r, i) => {
      set(r.box, rows?.[i] ? box[`row${i}`] : null);
      const step = !!rows?.[i]?.step;
      r.less.hidden = r.more.hidden = !step;
      r.pick.classList.toggle('plain', step);
    });
    this.stick.hidden = !stick;
    if (stick) {
      this.stick.style.width = this.stick.style.height = `${this.R * 2}px`;
      if (![...this.touches.values()].some((t) => t.kind === 'stick')) this.loose();
    }
  }
}
