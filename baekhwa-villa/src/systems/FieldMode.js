import { FONT, INK, ALERT } from '../engine/UICanvas.js';
import { EXAMINE } from '../data/ScenarioData.js';

// 펼쳐 보는 것들: [문서, 안내]
const PAPERS = {
  mailbox: ['mail', '우편함을 들여다본다'],
  board: ['board', '게시물을 읽는다'],
  meters: ['meters', '계량기 숫자를 읽는다'],
  photos: ['photos', '사진을 본다'],
  flyer201: ['flyer201', '문틈의 종이를 읽는다'],
  flyer101: ['flyer101', '문틈의 종이를 읽는다'],
};

/** 바라보는 곳의 상자까지 거리. 안 맞으면 null */
function rayBox(o, d, b) {
  let t0 = 0;
  let t1 = 1e9;
  for (let i = 0; i < 3; i++) {
    const oo = i === 0 ? o.x : i === 1 ? o.y : o.z;
    const dd = i === 0 ? d.x : i === 1 ? d.y : d.z;
    const lo = b[i] - 0.04;
    const hi = b[i + 3] + 0.04;
    if (Math.abs(dd) < 1e-6) {
      if (oo < lo || oo > hi) return null;
      continue;
    }
    let a = (lo - oo) / dd;
    let c = (hi - oo) / dd;
    if (a > c) [a, c] = [c, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, c);
    if (t0 > t1) return null;
  }
  return t0;
}
export { rayBox };

/** 1인칭 외근. 이동은 Player 가 하고, 여기서는 상호작용과 미니게임과 화면 표시를 맡는다 */
export class FieldMode {
  constructor(g) {
    this.g = g;
    this.reset();
  }

  reset() {
    this.actions = {};
    this.target = null;
    this.mini = null;
    this.presence = null;
    this.gaze = null;
    this.watch = null;
    this.holding = null;
    this.frozen = false;
    this.tip = 0;
    this.noise = null;
    // 잠깐 내 눈이 아닌 곳에서 비출 때 쓰는 카메라
    this.view = null;
  }

  enter(o = {}) {
    const g = this.g;
    g.setMode('field');
    const p = o.pos ?? [3.0, 0, 5.4];
    g.player.teleport(p[0], p[1], p[2], o.yaw ?? -0.6, o.pitch ?? 0);
    g.player.flash = o.flash ?? true;
    g.map.props.chair.visible = true;
    g.map.setDoor('office', 1, !!o.quiet);
    if (!o.quiet) g.audio.play('doorOpen', { pos: [3.8, 1.2, 4.1], delay: 0.15 });
    this.frozen = false;
    this.tip = 9;
  }

  leave() {
    const g = this.g;
    this.reset();
    g.player.flash = false;
    g.map.setDoor('office', 0, true);
  }

  /** id 자리에서 E 를 눌렀을 때 할 일. hold 초를 주면 누르고 있어야 한다 */
  on(id, a) {
    this.actions[id] = a;
    const s = this.g.map.spots[id];
    if (s) s.on = true;
  }

  off(...ids) {
    for (const id of ids) delete this.actions[id];
  }

  get busy() {
    return this.g.dlg.active || this.g.docs.active || this.frozen;
  }

  update(dt, live) {
    const g = this.g;
    const p = g.player;
    const free = live && !this.busy;
    p.canMove = free && !this.mini;
    p.canLook = live && !g.docs.active && !this.frozen;
    if (g.dlg.choices) p.canLook = live && (g.input.touch || g.input.locked) && !g.input.held('ArrowUp', 'ArrowDown');
    this.tip = Math.max(0, this.tip - dt);

    if (free && g.input.eat('KeyF')) {
      p.flash = !p.flash;
      g.audio.play('tick', { gain: 1.4 });
    }
    if (free && !this.mini && g.input.eat('KeyQ')) g.docs.open('rules').catch(() => {});

    if (this.mini) this.mini.update(dt, free);
    // 밸브를 쥐고 돌리는 동안의 마우스 이동은 미니게임이 먼저 가져간다
    p.update(dt, g.input);
    if (this.presence && !g.docs.active) this.presence.update(dt);
    if (this.gaze && free) this.gaze.update(dt);
    if (this.watch) this.watch.update(dt);

    this.findTarget(free && !this.mini);
    if (free && !this.mini) this.act(dt);
    if (this.noise) this.noise.v = Math.max(0, this.noise.v - dt * 0.42);
  }

  findTarget(free) {
    this.target = null;
    if (!free) return;
    const g = this.g;
    const e = g.player.eye;
    const l = g.player.look;
    let best = 1e9;
    for (const id in g.map.spots) {
      const s = g.map.spots[id];
      if (!s.on) continue;
      if (!this.actions[id] && !EXAMINE[id] && !this.docFor(id)) continue;
      // 열린 문짝은 더 살펴볼 것이 없다
      if (!this.actions[id] && g.map.doors[id]?.open > 0.3) continue;
      const t = rayBox(e, l, s.box);
      if (t == null || t > s.range + 0.25 || t >= best) continue;
      const q = { x: e.x + l.x * (t - 0.12), y: e.y, z: e.z + l.z * (t - 0.12) };
      if (t > 0.4 && g.map.blocked(e, q)) continue;
      best = t;
      this.target = s;
    }
  }

  docFor(id) {
    return PAPERS[id]?.[0] ?? null;
  }

  act(dt) {
    const g = this.g;
    const s = this.target;
    const inp = g.input;
    if (this.holding && this.holding !== s?.id) {
      const h = this.actions[this.holding];
      if (h && !h.keep) h.prog = 0;
      this.holding = null;
    }
    if (!s) return;
    const a = this.actions[s.id];
    if (a?.hold) {
      a.prog ??= 0;
      if (inp.held('KeyE') || (inp.locked && inp.mouse.down) || inp.pressing) {
        this.holding = s.id;
        a.prog += dt / (typeof a.hold === 'function' ? a.hold() : a.hold);
        a.tick?.(dt, a.prog);
        if (a.prog >= 1 && this.actions[s.id] === a) {
          a.prog = 0;
          inp.eat('KeyE');
          a.run();
        }
      } else if (!a.keep) a.prog = 0;
      return;
    }
    if (!inp.eat('KeyE') && !((inp.locked || inp.touch) && inp.eatClick())) return;
    if (a) return a.run();
    const d = this.docFor(s.id);
    if (d) {
      g.docs.open(d).then(() => {
        const t = EXAMINE[s.id]?.(g.s);
        if (t) g.hud.sub(t);
      }).catch(() => {});
      return;
    }
    const text = EXAMINE[s.id](g.s);
    if (text) g.hud.sub(text);
    if (['iron', 'iron3', 'gate', 'door102'].includes(s.id)) g.audio.play('locked', { gain: 0.8 });
    if (s.id === 'd201') g.audio.play('chant', { line: 0, pos: [3.05, 4.3, 1.0], muffle: 700, voices: 3, gain: 1.4 });
    if (s.id === 'door401') g.audio.play('knock', { pos: [-3.6, 4.2, 1.2], n: 2, gap: 0.7, delay: 1.6, muffle: 900 });
  }

  // ───────── 화면 ─────────

  draw(ui) {
    const g = this.g;
    if (g.docs.active || g.hud.quiet) return;
    const { big } = ui;
    const { touch } = g.input;
    const font = big ? FONT.h3 : FONT.body;
    g.hud.drawTop(ui);
    // 작은 화면에서는 정비판이 목표가 있던 자리까지 차지한다
    if (!(big && this.mini)) g.hud.drawObjective(ui);
    if (this.mini) {
      this.mini.draw(ui);
      return;
    }
    if (this.busy) return;
    const s = this.target;
    // 가운데 점
    ui.rect(318, 238, 5, 5, '#000', 0.55);
    ui.rect(319, 239, 3, 3, s ? INK.yellow : '#e9e6da', s ? 1 : 0.75);
    if (s) {
      const a = this.actions[s.id];
      for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        ui.rect(320 + i * 14 - (i > 0 ? 5 : 0), 240 + j * 11, 6, 1, INK.yellow);
        ui.rect(320 + i * 14, 240 + j * 11 - (j > 0 ? 4 : 0), 1, 5, INK.yellow);
      }
      ui.osd(a?.osd ?? s.osd, 320, 262, { align: 'center' });
      const hint = a?.hint ?? PAPERS[s.id]?.[1] ?? '살펴본다';
      const how = touch ? (a?.hold ? '길게 눌러 ' : '') : a?.hold ? '[E] 누르고 있기  ' : '[E] ';
      ui.osd(how + hint, 320, 291, { font, color: INK.red, align: 'center', back: true });
      if (a?.hold && a.prog > 0) {
        const [w, h, y] = big ? [220, 14, 322] : [120, 8, 312];
        ui.rect(320 - w / 2, y, w, h, '#0b0706', 0.85);
        ui.rect(321 - w / 2, y + 1, (w - 2) * Math.min(1, a.prog), h - 2, INK.yellow);
      }
    }
    if (this.noise && this.noise.v > 0.02) this.drawNoise(ui, this.noise.v, big ? 352 : 330);
    if (touch) {
      if (this.tip > 0) ui.osd('스틱으로 걷고, 화면을 밀어 둘러본다', 320, 446, { font: big ? FONT.h3 : FONT.talk, align: 'center', color: INK.white, alpha: Math.min(1, this.tip) });
    } else if (!g.input.locked && !g.menu.active) {
      const t = g.input.lockFailed ? '화면을 클릭해 시점을 고정하거나, 드래그 · 방향키로 돌린다' : '화면을 클릭하면 시점이 고정된다';
      ui.osd(t, 320, 424, { font: FONT.body, align: 'center', color: INK.white });
    } else if (this.tip > 0) {
      ui.osd('WASD 이동   SHIFT 뛰기   E 상호작용   F 손전등   Q 수칙집   ESC 일시정지', 320, 448, { font: FONT.body, align: 'center', color: INK.white, alpha: Math.min(1, this.tip) });
    }
  }

  /** 내가 낸 소리. 들킬 만큼 커지면 이름표와 막대가 함께 번쩍인다 */
  drawNoise(ui, v, y) {
    const { big } = ui;
    const loud = v > 0.65;
    const [x, w, h] = big ? [232, 220, 20] : [236, 164, 13];
    const font = big ? FONT.h3 : FONT.body;
    const lw = big ? 52 : 30;
    if (loud) ui.warn('소리', x - 4, y - 3, lw, h + 6, { font, hz: 4 });
    else ui.osd('소리', x, y, { font, color: INK.white });
    ui.rect(x + lw + 4, y + 1, w - lw, h - 3, '#0b0706', 0.85);
    ui.rect(x + lw + 5, y + 2, (w - lw - 2) * Math.min(1, v), h - 5, loud ? (ui.blink(4) ? ALERT.on : ALERT.line) : '#cfcabb');
  }
}
