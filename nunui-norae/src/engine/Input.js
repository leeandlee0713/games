const BLOCK = new Set(['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Quote', 'Slash', 'AltLeft']);

/**
 * 키보드와 마우스. 한글 입력기가 켜져 있어도 동작하도록 key 대신 code 를 읽는다.
 * 포인터 잠금이 막힌 곳에서는 마우스를 움직이는 만큼 돌고, 화면 가장자리에 대고 있으면 계속 돈다.
 */
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.down = new Set();
    this.pressed = new Set();
    this.dx = 0;
    this.dy = 0;
    this.wheel = 0;
    this.right = false;
    this.left = false;
    this.locked = false;
    this.wantLock = false;
    this.lockFailed = false;
    this.onLockLost = null;
    this.onGesture = null;
    this.quiet = false;
    this.edge = { x: 0, y: 0 };

    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey) return;
      if (e.target?.closest?.('input, select, textarea') && e.code !== 'Escape') return;
      if (BLOCK.has(e.code) && this.wantLock) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.down.add(e.code);
      this.onGesture?.();
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.release());
    window.addEventListener('mousemove', (e) => {
      const far = Math.abs(e.movementX) > 320 || Math.abs(e.movementY) > 320;
      if (this.locked) {
        // 잠금 직후 튀는 값을 한 번 보내는 브라우저가 있다
        if (!far) {
          this.dx += e.movementX;
          this.dy += e.movementY;
        }
      } else if (this.wantLock && this.lockFailed && !far) {
        this.dx += e.movementX * 1.25;
        this.dy += e.movementY * 1.25;
        const w = window.innerWidth;
        const h = window.innerHeight;
        const side = (v, m) => (v < 0.09 ? (v - 0.09) / 0.09 : v > 0.91 ? (v - 0.91) / 0.09 : 0) * m;
        this.edge.x = side(e.clientX / w, 1);
        this.edge.y = side(e.clientY / h, 0.6);
      }
    });
    canvas.addEventListener('mousedown', (e) => {
      canvas.focus({ preventScroll: true });
      if (e.button === 0) this.left = true;
      if (e.button === 2) this.right = true;
      this.onGesture?.();
      if (this.wantLock && !this.locked) this.lock();
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.left = false;
      if (e.button === 2) this.right = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('wheel', (e) => {
      // 마우스 휠 한 칸은 1, 손가락으로 미는 판은 미는 만큼 잘게 쌓인다
      if (this.wantLock && !e.ctrlKey) this.wheel += e.deltaMode ? Math.sign(e.deltaY) : Math.max(-1, Math.min(1, e.deltaY / 100));
    }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === canvas;
      if (this.locked) {
        this.lockFailed = false;
        this.edge.x = this.edge.y = 0;
      }
      if (was && !this.locked && !this.quiet && this.wantLock) this.onLockLost?.();
      this.quiet = false;
    });
    document.addEventListener('pointerlockerror', () => this.denied());
  }

  release() {
    this.down.clear();
    this.left = this.right = false;
    this.edge.x = this.edge.y = 0;
  }

  /** 크롬은 ESC 로 잠금을 푼 뒤 1초 남짓 다시 잠그지 못하게 한다. 그 뒤에 한 번 더 해 본다 */
  denied() {
    if (this.retry || !this.wantLock || this.locked) return;
    this.retry = setTimeout(() => {
      this.retry = null;
      if (!this.wantLock || this.locked) return;
      this.ask(() => {
        this.lockFailed = true;
      });
    }, 1300);
  }

  ask(fail) {
    try {
      const p = this.canvas.requestPointerLock?.();
      if (p?.catch) p.catch(fail);
      else if (!this.canvas.requestPointerLock) fail();
    } catch {
      fail();
    }
  }

  lock() {
    this.wantLock = true;
    if (!this.locked) this.ask(() => this.denied());
  }

  unlock() {
    this.wantLock = false;
    this.edge.x = this.edge.y = 0;
    if (document.pointerLockElement) {
      this.quiet = true;
      document.exitPointerLock();
    }
  }

  has(...codes) {
    return codes.some((c) => this.down.has(c));
  }

  hit(...codes) {
    return codes.some((c) => this.pressed.has(c));
  }

  /** 방향. x 오른쪽, y 앞 */
  axis() {
    return {
      x: (this.has('KeyD', 'ArrowRight') ? 1 : 0) - (this.has('KeyA', 'ArrowLeft') ? 1 : 0),
      y: (this.has('KeyW', 'ArrowUp') ? 1 : 0) - (this.has('KeyS', 'ArrowDown') ? 1 : 0),
    };
  }

  endFrame() {
    this.pressed.clear();
    this.dx = this.dy = 0;
    this.wheel = 0;
  }
}
