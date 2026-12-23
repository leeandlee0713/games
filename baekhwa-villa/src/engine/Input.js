/**
 * 키보드·마우스 입력. 한글 입력기가 켜져 있어도 동작하도록 key 대신 code 를 읽는다.
 * 포인터 잠금이 막힌 환경에서는 드래그와 방향키로 시점을 돌린다.
 */
export class Input {
  constructor(canvas, toUI) {
    this.canvas = canvas;
    this.toUI = toUI;
    this.down = new Set();
    this.pressed = new Set();
    this.mouse = { x: 320, y: 240, dx: 0, dy: 0, down: false, clicked: false, right: false, wheel: 0, moved: false };
    this.locked = false;
    this.wantLock = false;
    this.lockFailed = false;
    this.onLockLost = null;
    this.onFirstGesture = null;
    this._programmatic = false;

    const BLOCK = new Set(['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Quote', 'Slash', 'AltLeft']);
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey) return;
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
    if (this.onFirstGesture) {
      const f = this.onFirstGesture;
      this.onFirstGesture = null;
      f();
    }
  }

  lock() {
    this.wantLock = true;
    if (this.locked || !this.canvas.requestPointerLock) return;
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
  }
}
