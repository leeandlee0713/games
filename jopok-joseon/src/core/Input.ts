// 키보드·마우스 입력 — 포인터 락(시점) + 드래그 시점 폴백, 프레임 단위 눌림/뗌 감지.
const GAME_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight',
  'KeyC', 'KeyE', 'KeyF', 'KeyQ', 'KeyR', 'KeyV', 'KeyX', 'KeyM', 'Tab', 'F2',
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit0',
]);

export class Input {
  private keys = new Set<string>();
  private pressedSet = new Set<string>();
  private releasedSet = new Set<string>();
  private keyDownAt = new Map<string, number>();
  private mouse = [false, false, false];
  private mousePressed = [false, false, false];
  private mouseReleased = [false, false, false];
  private dx = 0;
  private dy = 0;
  private wheelAcc = 0;
  private dragging = false;
  locked = false;
  /** 모달·지도 등이 열려 있으면 false */
  enabled = true;
  /** 포인터 락 미지원·거부 시 드래그로 시점 조작 */
  dragLook = false;
  sensitivity = 0.0022;
  invertY = false;
  /** 자동 이동이 누르는 가상 키 (매 프레임 새로 채움) */
  readonly virtual = new Set<string>();
  private guardInstalled = false;

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', this.onKeyDown, { capture: true });
    window.addEventListener('keyup', this.onKeyUp, { capture: true });
    window.addEventListener('blur', () => this.clearAll());
    canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (this.locked) this.dragLook = false;
    });
    document.addEventListener('pointerlockerror', () => {
      this.locked = false;
      this.dragLook = true;
    });
  }

  /** 플레이 시작 후: 실수로 Ctrl+W·새로고침 시 이탈 확인 */
  installLeaveGuard(): void {
    if (this.guardInstalled) return;
    this.guardInstalled = true;
    window.addEventListener('beforeunload', (e) => {
      e.preventDefault();
      e.returnValue = '';
    });
    document.addEventListener('fullscreenchange', () => {
      const kb = (navigator as unknown as { keyboard?: { lock?: (k?: string[]) => Promise<void>; unlock?: () => void } }).keyboard;
      if (!kb) return;
      if (document.fullscreenElement) kb.lock?.(['KeyW', 'Escape', 'Tab', 'ControlLeft', 'AltLeft']).catch(() => undefined);
      else kb.unlock?.();
    });
  }

  requestLock(): void {
    if (this.locked) return;
    try {
      const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => (this.dragLook = true));
    } catch {
      this.dragLook = true;
    }
  }

  exitLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return;
    if (GAME_KEYS.has(e.code) || (e.ctrlKey && (e.code === 'KeyS' || e.code === 'KeyD' || e.code === 'KeyW'))) e.preventDefault();
    if (e.repeat) return;
    if (!this.keys.has(e.code)) {
      this.pressedSet.add(e.code);
      this.keyDownAt.set(e.code, performance.now());
    }
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (GAME_KEYS.has(e.code)) e.preventDefault();
    if (this.keys.has(e.code)) this.releasedSet.add(e.code);
    this.keys.delete(e.code);
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (e.button > 2) return;
    if (e.button === 1) e.preventDefault();
    if (!this.mouse[e.button]) this.mousePressed[e.button] = true;
    this.mouse[e.button] = true;
    // 포인터 락이 없을 때: 휠 단추(조준) 누르는 동안, 또는 락 미지원이면 끌어서 시점 조작
    if (!this.locked && (this.dragLook || e.button === 1)) this.dragging = true;
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button > 2) return;
    if (this.mouse[e.button]) this.mouseReleased[e.button] = true;
    this.mouse[e.button] = false;
    if (!this.mouse[0] && !this.mouse[1] && !this.mouse[2]) this.dragging = false;
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.locked || this.dragging) {
      this.dx += e.movementX;
      this.dy += e.movementY;
    }
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.wheelAcc += Math.sign(e.deltaY);
  };

  private clearAll(): void {
    for (const k of this.keys) this.releasedSet.add(k);
    this.keys.clear();
    for (let i = 0; i < 3; i++) {
      if (this.mouse[i]) this.mouseReleased[i] = true;
      this.mouse[i] = false;
    }
    this.dragging = false;
  }

  down(code: string): boolean {
    return this.enabled && (this.keys.has(code) || this.virtual.has(code));
  }
  pressed(code: string): boolean {
    return this.enabled && this.pressedSet.has(code);
  }
  released(code: string): boolean {
    return this.enabled && this.releasedSet.has(code);
  }
  /** 키를 누르고 있는 시간 (초), 안 누르면 0 */
  heldTime(code: string): number {
    if (!this.keys.has(code)) return 0;
    return (performance.now() - (this.keyDownAt.get(code) ?? performance.now())) / 1000;
  }
  /** UI 등 enabled 와 무관하게 확인 */
  rawPressed(code: string): boolean {
    return this.pressedSet.has(code);
  }
  btn(b: 0 | 1 | 2): boolean {
    return this.enabled && this.mouse[b];
  }
  btnPressed(b: 0 | 1 | 2): boolean {
    return this.enabled && this.mousePressed[b];
  }
  btnReleased(b: 0 | 1 | 2): boolean {
    return this.enabled && this.mouseReleased[b];
  }
  /** 이번 프레임 마우스 이동량 (rad 단위로 환산하지 않은 px) */
  mouseDelta(): { x: number; y: number } {
    return { x: this.dx, y: this.invertY ? -this.dy : this.dy };
  }
  wheel(): number {
    return this.enabled ? this.wheelAcc : 0;
  }
  /** 프레임 끝에 호출 */
  endFrame(): void {
    this.pressedSet.clear();
    this.releasedSet.clear();
    this.mousePressed = [false, false, false];
    this.mouseReleased = [false, false, false];
    this.dx = 0;
    this.dy = 0;
    this.wheelAcc = 0;
  }
}
