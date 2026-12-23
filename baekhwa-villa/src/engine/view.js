const root = document.documentElement;
const enter = root.requestFullscreen ?? root.webkitRequestFullscreen;
const exit = document.exitFullscreen ?? document.webkitExitFullscreen;
let lamp = null;

/** 전체 화면, 화면 방향, 화면 꺼짐 막기. 기기가 못 하는 일은 조용히 넘어간다 */
export const view = {
  can: !!enter && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled ?? true),
  /** 화면을 가로로 돌려 줄 수 있는 기기인가 */
  turns: typeof screen.orientation?.lock === 'function',

  get on() {
    return !!(document.fullscreenElement ?? document.webkitFullscreenElement);
  },

  async enter() {
    if (!this.can || this.on) return;
    try {
      await enter.call(root, { navigationUI: 'hide' });
    } catch {
      // 앱 안의 브라우저처럼 막아 둔 곳이 있다
    }
  },

  async exit() {
    try {
      await exit?.call(document);
    } catch {
      // 이미 빠져나왔다
    }
  },

  /** 전체 화면으로 바꾸고 가로로 눕힌다. 전체 화면을 끄면 방향도 풀린다 */
  async wide() {
    await this.enter();
    try {
      await screen.orientation.lock('landscape');
    } catch {
      // 돌리지 못하는 기기에서는 전체 화면만 된다
    }
  },

  /** 대사를 읽거나 숨어 있느라 손을 떼고 있어도 화면이 꺼지지 않게 한다 */
  async awake() {
    if (lamp || document.hidden || !navigator.wakeLock) return;
    try {
      lamp = await navigator.wakeLock.request('screen');
      lamp.addEventListener('release', () => {
        lamp = null;
      });
    } catch {
      lamp = null;
    }
  },
};
