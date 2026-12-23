/** 플레이가 중단됐을 때 대기 중이던 시나리오를 조용히 끊는 신호 */
export class Cancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'Cancelled';
  }
}

export const ease = {
  linear: (t) => t,
  inOut: (t) => t * t * (3 - 2 * t),
  out: (t) => 1 - (1 - t) ** 3,
  in: (t) => t ** 3,
};

/**
 * 게임 시간으로 흐르는 대기열.
 * 시나리오는 `await flow.wait(2)`, `await flow.until(() => 조건)` 처럼 읽히고,
 * 일시정지하면 같이 멈추고, 엔딩이나 재시작 때는 한 번에 끊긴다.
 */
export class Flow {
  constructor() {
    this.items = new Set();
  }

  _push(item) {
    return new Promise((resolve, reject) => {
      item.resolve = resolve;
      item.reject = reject;
      this.items.add(item);
    });
  }

  wait(sec) {
    return this._push({ t: sec, step: (i, dt) => (i.t -= dt) <= 0 });
  }

  /** 조건이 참이 되면 그 값으로 풀린다. timeout 이 지나면 null */
  until(pred, timeout = Infinity) {
    return this._push({
      t: timeout,
      step: (i, dt) => {
        const v = pred();
        if (v) {
          i.value = v;
          return true;
        }
        i.t -= dt;
        if (i.t <= 0) {
          i.value = null;
          return true;
        }
        return false;
      },
    });
  }

  tween(sec, fn, e = ease.inOut) {
    fn(e(0));
    return this._push({
      t: 0,
      step: (i, dt) => {
        i.t += dt;
        const p = Math.min(1, i.t / sec);
        fn(e(p));
        return p >= 1;
      },
    });
  }

  update(dt) {
    for (const i of [...this.items]) {
      if (!this.items.has(i)) continue;
      if (i.step(i, dt)) {
        this.items.delete(i);
        i.resolve(i.value);
      }
    }
  }

  cancelAll() {
    const list = [...this.items];
    this.items.clear();
    for (const i of list) i.reject(new Cancelled());
  }
}
