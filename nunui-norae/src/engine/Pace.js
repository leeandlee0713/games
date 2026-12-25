import { store } from './store.js';

/** 그림의 곱기. 위에서부터 차례로 가벼워진다. k 는 인물 층에서 점 하나를 몇으로 나눌지 */
const STEPS = [
  { ss: 2, lines: 450, k: 3 },
  { ss: 1, lines: 450, k: 2 },
  { ss: 1, lines: 360, k: 2 },
  { ss: 1, lines: 300, k: 1 },
];
export const QUALITY = ['자동', '곱게', '보통', '가볍게', '아주 가볍게'];

/**
 * 끊기지 않게 지키는 장치. 장면 사이가 잇따라 벌어지면 점을 조금 굵게 해서 짐을 던다.
 * 한참 매끄러우면 다시 곱게 올려 보고, 버거우면 물러나 더 오래 기다린다.
 * 열에 한 장쯤 늦는 일이 이어져도 한 단계 낮춰 본다. 나아지지 않으면 그림 탓이 아니니 되돌리고 그대로 둔다.
 * 켜자마자와 자리를 옮긴 직후에 덜컥하는 것은 그림 탓이 아니니 세지 않는다.
 * 끝까지 낮춰도 나아지지 않으면 화면이 본래 그 빠르기인 것이니 처음 그림으로 돌아간다.
 */
export class Pace {
  constructor(gfx, post, cfg, stage) {
    Object.assign(this, { gfx, post, cfg, stage });
    // 그리는 장치가 바뀌었으면 예전에 고른 곱기는 잊는다
    if (store.get('janseol.card') !== gfx.card.name) {
      store.set('janseol.card', gfx.card.name);
      store.set('janseol.pace', 0);
      store.set('janseol.base', 0);
    }
    this.gap = [];
    this.wait = 40;
    this.tried = 1e9;
    /** 이 화면이 낼 수 있는 가장 짧은 사이(ms) */
    this.base = Math.max(16.7, store.get('janseol.base') ?? 0);
    this.trial = null;
    /** 드문드문 늦는 일이 이어진 정도(잰 늦음들)와, 그 때문에 한 단계 낮춰 보는 시험 */
    this.mild = [];
    this.test = null;
    /** 낮춰도 소용없던 뒤로 다시 시험해 보기까지 남은 시간(초) */
    this.stuck = 0;
    this.apply(cfg.quality ? cfg.quality - 1 : gfx.card.soft ? STEPS.length - 1 : Math.min(STEPS.length - 1, store.get('janseol.pace') ?? 0));
    this.settle(4);
  }

  /** 새 자리를 막 그리기 시작한 동안은 재지 않는다 */
  settle(sec) {
    this.rest = Math.max(this.rest, sec);
    this.gap.length = 0;
    this.span = 0;
    this.slow = 0;
  }

  apply(i) {
    const s = STEPS[i];
    this.at = i;
    if (this.post.ss !== s.ss || this.gfx.lines !== s.lines) {
      this.post.ss = s.ss;
      this.gfx.lines = s.lines;
      this.gfx.resize();
      this.post.resize(this.gfx.w, this.gfx.h);
    }
    this.stage?.resize(s.k);
    this.good = 0;
    this.rest = 0;
    this.settle(1);
  }

  /** 스스로 고른 곱기는 다음에 켤 때도 이어 쓴다 */
  auto(i) {
    this.apply(i);
    store.set('janseol.pace', i);
  }

  choose(q) {
    this.cfg.quality = q;
    this.trial = this.test = null;
    this.mild = [];
    this.stuck = 0;
    this.apply(q ? q - 1 : 0);
  }

  /** ms: 앞 장면과의 사이 */
  frame(ms) {
    if (this.cfg.quality) return;
    this.tried += ms / 1000;
    if (this.rest > 0) {
      this.rest -= ms / 1000;
      return;
    }
    // 창을 가렸다가 돌아온 때처럼 아주 긴 틈은 세지 않는다
    if (ms > 400) {
      this.gap.length = 0;
      this.span = 0;
      return;
    }
    this.gap.push(ms);
    this.span += ms;
    if (this.gap.length < 100 && this.span < 2400) return;
    const { base } = this;
    const span = this.span / 1000;
    const late = this.span / this.gap.length;
    const bad = this.gap.filter((v) => v > base * 1.45).length / this.gap.length;
    this.gap.length = 0;
    this.span = 0;
    if (base > 17 && late < base * 0.9) {
      this.base = Math.max(16.7, late);
      store.set('janseol.base', this.base);
    }
    this.stuck = Math.max(0, this.stuck - span);
    if (late > base * 1.25 || bad > 0.29) {
      // 잇따라 두 번 버거웠거나, 한눈에 느릴 때만 움직인다
      this.slow += late > base * 1.6 ? 2 : 1;
      if (this.slow < 2) return;
      this.slow = 0;
      this.mild = [];
      this.test = null;
      if (this.at < STEPS.length - 1) {
        this.trial ??= { from: this.at, late };
        // 올렸다가 곧바로 버거워졌다면 다음에는 더 오래 기다린다
        if (this.tried < 14) this.wait = Math.min(900, this.wait * 2.5);
        this.auto(this.at + 1);
      } else if (this.trial) {
        const { from, late: was } = this.trial;
        this.trial = null;
        if (late > was * 0.9) {
          this.base = late;
          store.set('janseol.base', late);
          this.auto(from);
        }
      }
      return;
    }
    this.slow = 0;
    this.trial = null;
    if (this.drift(bad)) return;
    this.good = bad < 0.05 ? this.good + span : 0;
    if (this.at > 0 && this.good > this.wait) {
      this.auto(this.at - 1);
      this.tried = 0;
    }
  }

  /** 이따금 늦는 일이 이어지면 한 단계 낮춰 보고, 세 번을 더 재어 나아졌는지 가린다. 심할수록 빨리 움직인다 */
  drift(bad) {
    const t = this.test;
    if (t) {
      t.sum += bad;
      if (++t.n < 3) return false;
      this.test = null;
      if (t.sum / t.n < t.was * 0.6) {
        this.wait = Math.max(this.wait, 180);
        return false;
      }
      this.stuck = 300;
      this.auto(t.from);
      return true;
    }
    const m = this.mild;
    if (bad > 0.07) m.push(bad);
    else m.length = 0;
    if (m.reduce((a, v) => a + (v > 0.16 ? 2.5 : 1), 0) < 5 || this.stuck || this.at === STEPS.length - 1) return false;
    if (this.tried < 14) this.wait = Math.min(900, this.wait * 2.5);
    this.test = { from: this.at, was: m.reduce((a, v) => a + v, 0) / m.length, sum: 0, n: 0 };
    m.length = 0;
    this.auto(this.at + 1);
    return true;
  }
}
