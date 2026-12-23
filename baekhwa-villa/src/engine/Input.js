// 손가락이 1px 움직일 때 마우스가 몇 px 움직인 것으로 볼지. 엄지로 한 번 밀면 70도쯤 돈다
const LOOK = 3.6;
// 이만큼 움직이기 전에는 끄는 것이 아니라 누르는 것으로 본다
const SLOP = 10;
const PLAY_KEY = /^(Key|Digit|Numpad|Arrow|Space|Enter|Escape|Shift|Tab)/;

/**
 * 키보드·마우스·손가락 입력. 한글 입력기가 켜져 있어도 동작하도록 key 대신 code 를 읽는다.
 * 포인터 잠금이 막힌 환경에서는 드래그와 방향키로 시점을 돌린다.
 * 손가락은 TouchPad 가 나눠 준다: 단추는 글쇠로, 스틱은 stick 으로, 나머지는 마우스와 drag 로 들어온다.
 */
export class Input {
  constructor(canvas, toUI) {
    this.canvas = canvas;
    this.toUI = toUI;
    this.down = new Set();
    this.pressed = new Set();
    // over: 화면 위를 가리키고 있는가 (손가락을 떼면 거짓), held: 클릭이 되기까지 누르고 있던 시간(ms)
    this.mouse = { x: 320, y: 240, dx: 0, dy: 0, down: false, clicked: false, right: false, wheel: 0, moved: false, over: true, held: 0 };
    this.locked = false;
    this.wantLock = false;
    this.lockFailed = false;
    this.onLockLost = null;
    this.onFirstGesture = null;
    this.onGesture = null;
    this._programmatic = false;

    // 지금 손가락으로 조작하는 중인가. 마지막에 쓴 장치를 따라 바뀐다
    this.touch = false;
    this.onTouchChange = null;
    this.stick = { x: 0, y: 0 };
    this.drag = { x: 0, y: 0, zoom: 1, cx: 320, cy: 240 };
    this.fingers = new Map();
    this.tap = null;

    const BLOCK = new Set(['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Quote', 'Slash', 'AltLeft']);
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey) return;
      if (this.touch && PLAY_KEY.test(e.code)) this.setTouch(false);
      if (BLOCK.has(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.down.add(e.code);
      this.gesture();
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => {
      this.down.clear();
      this.mouse.down = false;
    });
    // 손가락으로 하다가 마우스를 쥐면 원래 조작으로 돌아간다
    const back = (e) => {
      if (this.touch && e.pointerType === 'mouse') this.setTouch(false);
    };
    window.addEventListener('pointermove', back);
    window.addEventListener('pointerdown', back);
    window.addEventListener('mousemove', (e) => {
      const m = this.mouse;
      if (this.locked) {
        // 일부 브라우저는 잠금 직후 튀는 값을 한 번 보낸다
        if (Math.abs(e.movementX) < 300 && Math.abs(e.movementY) < 300) {
          m.dx += e.movementX;
          m.dy += e.movementY;
        }
      } else {
        if (m.down && this.wantLock) {
          m.dx += e.movementX * 1.6;
          m.dy += e.movementY * 1.6;
        }
        const p = this.toUI(e.clientX, e.clientY);
        m.x = p.x;
        m.y = p.y;
        m.moved = true;
      }
    });
    canvas.addEventListener('mousedown', (e) => {
      canvas.focus({ preventScroll: true });
      if (!this.locked) {
        const p = this.toUI(e.clientX, e.clientY);
        this.mouse.x = p.x;
        this.mouse.y = p.y;
      }
      if (e.button === 0) {
        this.mouse.down = true;
        this.mouse.clicked = true;
      } else if (e.button === 2) this.mouse.right = true;
      this.gesture();
      if (this.wantLock && !this.locked) this.lock();
    });
    window.addEventListener('mouseup', () => {
      this.mouse.down = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => {
      this.mouse.wheel += Math.sign(e.deltaY);
      e.preventDefault();
    }, { passive: false });
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === canvas;
      if (this.locked) this.lockFailed = false;
      if (was && !this.locked && !this._programmatic && this.wantLock) this.onLockLost?.();
      this._programmatic = false;
    });
    document.addEventListener('pointerlockerror', () => this.lockDenied());
  }

  /** 크롬은 ESC 로 잠금을 푼 뒤 1초 남짓 다시 잠그지 못하게 한다. 그 뒤에 한 번 더 해 본다 */
  lockDenied() {
    if (this._retry || !this.wantLock || this.locked) return;
    this._retry = setTimeout(() => {
      if (this.wantLock && !this.locked) {
        try {
          this.canvas.requestPointerLock()?.catch?.(() => {
            this.lockFailed = true;
          });
        } catch {
          this.lockFailed = true;
        }
      }
      setTimeout(() => {
        this._retry = null;
        if (this.wantLock && !this.locked) this.lockFailed = true;
      }, 400);
    }, 1300);
  }

  gesture() {
    this.onGesture?.();
    if (this.onFirstGesture) {
      const f = this.onFirstGesture;
      this.onFirstGesture = null;
      this.tap = null;
      f();
    }
  }

  lock() {
    this.wantLock = true;
    if (this.locked || this.touch || !this.canvas.requestPointerLock) return;
    try {
      const p = this.canvas.requestPointerLock();
      p?.catch?.(() => this.lockDenied());
    } catch {
      this.lockDenied();
    }
  }

  unlock() {
    this.wantLock = false;
    if (document.pointerLockElement) {
      this._programmatic = true;
      document.exitPointerLock();
    }
  }

  // ───────── 손가락 ─────────

  setTouch(on) {
    if (this.touch === on) return;
    this.touch = on;
    this.release();
    this.mouse.over = !on;
    if (on && document.pointerLockElement) {
      this._programmatic = true;
      document.exitPointerLock();
    }
    this.onTouchChange?.(on);
  }

  /** 누르고 있던 것을 모두 놓는다 */
  release() {
    this.down.clear();
    this.fingers.clear();
    this.tap = null;
    this.stick.x = this.stick.y = 0;
    this.mouse.down = false;
  }

  /** 단추도 스틱도 아닌 곳에 닿은 손가락. 끌면 시점과 문서가 움직이고, 톡 치면 클릭이 된다 */
  fingerDown(id, cx, cy) {
    const p = this.toUI(cx, cy);
    this.fingers.set(id, { cx, cy, sx: cx, sy: cy, x: p.x, y: p.y, out: p.out, at: performance.now(), moved: this.fingers.size > 0, seen: false });
  }

  fingerMove(id, cx, cy) {
    const f = this.fingers.get(id);
    if (!f) return;
    // 밸브를 쥔 손가락은 시점을 돌리지 않는다
    if (!f.grip) this.lookBy(cx - f.cx, cy - f.cy);
    f.cx = cx;
    f.cy = cy;
    const p = this.toUI(cx, cy);
    const d = this.drag;
    if (this.fingers.size > 1) {
      // 두 손가락: 사이가 벌어진 만큼 키우고, 가운데가 움직인 만큼 민다
      const o = [...this.fingers.values()].find((x) => x !== f);
      const was = Math.hypot(f.x - o.x, f.y - o.y);
      const now = Math.hypot(p.x - o.x, p.y - o.y);
      if (was > 20 && now > 20) d.zoom *= now / was;
      d.x += (p.x - f.x) / 2;
      d.y += (p.y - f.y) / 2;
      d.cx = (p.x + o.x) / 2;
      d.cy = (p.y + o.y) / 2;
      f.moved = o.moved = true;
    } else {
      f.moved ||= Math.hypot(cx - f.sx, cy - f.sy) > SLOP;
      if (f.moved) {
        d.x += p.x - f.x;
        d.y += p.y - f.y;
      }
    }
    f.x = p.x;
    f.y = p.y;
  }

  fingerUp(id, cancelled = false) {
    const f = this.fingers.get(id);
    if (!f) return;
    this.fingers.delete(id);
    if (cancelled || f.moved) return;
    this.tap = { x: f.x, y: f.y, out: f.out, held: performance.now() - f.at, seen: f.seen };
  }

  lookBy(dx, dy) {
    this.mouse.dx += dx * LOOK;
    this.mouse.dy += dy * LOOK * 0.8;
  }

  /** 화면의 한 자리를 가만히 누르고 있는가 */
  get pressing() {
    const f = this.fingers.values().next().value;
    return this.touch && !!f && !f.moved && !f.out && performance.now() - f.at > 220;
  }

  /**
   * 손가락의 자리를 마우스로 옮긴다. 프레임마다 맨 먼저 부른다.
   * 아주 짧게 친 것도 한 프레임은 눌린 채로 그려야, 무엇을 눌렀는지 정해진 다음에 클릭이 된다.
   */
  beginFrame() {
    if (!this.touch) return;
    const m = this.mouse;
    const t = this.tap;
    const f = this.fingers.values().next().value;
    m.over = false;
    if (t) {
      if (!t.out) Object.assign(m, { x: t.x, y: t.y, over: true, moved: true });
      if (t.seen) {
        m.clicked = true;
        m.held = t.held;
        this.tap = null;
      }
      t.seen = true;
    } else if (f) {
      if (!f.out) Object.assign(m, { x: f.x, y: f.y, over: !f.moved, moved: true });
      f.seen = true;
    }
    m.down = !!f || !!this.tap;
  }

  hit(...codes) {
    return codes.some((c) => this.pressed.has(c));
  }

  held(...codes) {
    return codes.some((c) => this.down.has(c));
  }

  /** 이 프레임의 누름을 소비한다. 겹친 창이 같은 입력에 두 번 반응하지 않게 한다. */
  eat(...codes) {
    let r = false;
    for (const c of codes) r = this.pressed.delete(c) || r;
    return r;
  }

  eatClick() {
    const c = this.mouse.clicked;
    this.mouse.clicked = false;
    return c;
  }

  endFrame() {
    this.pressed.clear();
    const m = this.mouse;
    m.dx = m.dy = m.wheel = 0;
    m.clicked = m.right = m.moved = false;
    this.drag.x = this.drag.y = 0;
    this.drag.zoom = 1;
  }
}
