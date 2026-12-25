import { clamp, damp, lerp, smooth, turn } from '../engine/math.js';
import { QUALITY } from '../engine/Pace.js';
import { accel } from '../engine/card.js';
import { store } from '../engine/store.js';
import { view as screenView } from '../engine/view.js';
import { pathOf } from '../play/Path.js';
import { drawMap, mapAt } from '../ui/Map.js';
import { Mini } from '../ui/Mini.js';
import { clock } from '../ui/UI.js';
import { env } from '../world/Env.js';
import { RIM, land } from '../world/Land.js';
import { Film, Gaze, PLACES, VISTAS, io, opening } from './Film.js';
import { COURSE } from './Runs.js';

const G = 23;
/** 작은 지도의 반지름 도트 수. 끔, 작게, 보통, 크게 */
const DIAL = [0, 36, 46, 58];
/** T 를 누를 때마다 옮겨 가는 때 */
const HOURS = [[6.95, '새벽'], [8.6, '아침'], [12.2, '한낮'], [16.1, '해 질 녘'], [21.4, '밤']];
const KEYS = [
  ['[W] [A] [S] [D]', '걷기'],
  ['[마우스]', '둘러보기'],
  ['[Shift]', '누르고 달리면 경공. 오르막에서는 벽을 타고 오른다'],
  ['[Space]', '뛰기. 짧게 누르면 낮고 짧게, 길게 누르면 높고 멀리. 허공에서도 세 번 더 딛는다'],
  ['[Space] 누르고 있기', '내려올 때 소매를 펴고 난다'],
  ['[C] [오른쪽 단추]', '눌러앉아 미끄러지기'],
  ['[V]', '1인칭과 3인칭 바꾸기'],
  ['[휠]', '3인칭에서 당기고 물러나기. 끝까지 당기면 1인칭이 된다'],
  ['[E]', '이야기하기, 말 넘기기'],
  ['[Z]', '가부좌를 틀고 흐르는 시간 바라보기'],
  ['[T]', '새벽, 아침, 한낮, 해 질 녘, 밤'],
  ['[P]', '풍경 감상. 카메라만 자유롭게 난다'],
  ['[M]', '산길 지도 크게 보기'],
  ['[R]', '절벽길 들머리로 돌아가기'],
];

/** 무엇을 언제 보여 줄지 정한다. 표지, 여는 이야기, 놀이, 쉼, 지도와 감상을 오간다 */
export class Show {
  constructor({ game, ui, sound, pace }) {
    Object.assign(this, { game, ui, sound, pace });
    this.film = new Film(game, ui);
    this.gaze = new Gaze();
    this.state = 'title';
    this.seen = new Set(store.get('janseol.vista') ?? []);
    this.tips = new Set(store.get('janseol.tips') ?? []);
    this.tip = null;
    this.slow = { t: 0, cool: 4 };
    this.freeze = 0;
    this.course = 'goat';
    this.shutT = 0;
    this.st = { mode: 'title', fires: game.village.fires };
    ui.tick = (k) => {
      sound.wake();
      sound.ui(k);
    };
    game.input.onGesture = () => sound.wake();
    window.addEventListener('pointerdown', () => sound.wake());
    // 마우스를 붙잡은 동안의 Esc 는 브라우저가 삼키고 마우스만 놓아준다. 그때도 Esc 를 누른 것과 같게 한다
    game.input.onLockLost = () => {
      if (this.state === 'play') this.pause();
      else if (document.hasFocus()) {
        if (this.state === 'film') this.film.skip();
        else if (this.state === 'sit') this.stand();
        else if (this.state === 'photo') this.unphoto();
      }
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        sound.ctx?.suspend?.();
        if (this.state === 'play') this.pause();
      } else sound.ctx?.resume?.();
    });
    game.on = (e) => this.feel(e);
    game.onLook = () => sound.ui('move');
    this.mini = new Mini(game, VISTAS, this.seen);
    ui.disc.prepend(this.mini.canvas);
    const { runs } = game;
    runs.onStart = (id) => {
      this.course = id;
      this.sum(null);
      if (!(this.cardT > 0)) this.sign(COURSE[id].name, COURSE[id].line, 3);
    };
    runs.onClose = (n, o) => {
      ui.close(n);
      const { pl } = game;
      const s = Math.sign((o.x - pl.p.x) * Math.cos(pl.yaw) - (o.z - pl.p.z) * Math.sin(pl.yaw));
      game.cues.push({ type: 'close', pan: s * 0.8 });
    };
    runs.onEnd = (r) => {
      this.endT = 1.4;
      this.end = r;
    };
    this.toTitle(true);
  }

  // ── 표지 ──
  toTitle(first) {
    const { game, ui } = this;
    this.state = 'title';
    this.st.mode = 'title';
    game.input.unlock();
    game.runs.cancel();
    this.sum(null);
    ui.talk(null);
    game.talk = null;
    ui.prompt(null);
    ui.hints([]);
    this.film.shots = null;
    game.hidden = false;
    game.auto = null;
    game.idle = true;
    env.flow = 1 / 900;
    game.quick = false;
    game.slow = 1;
    game.place(203.8, -113.8, 2.3);
    game.runner.sit = game.rig.sit = true;
    this.film.play([{ sec: 64, loop: true, hour: 16.1, fade: [first ? 1.6 : 0.9], bar: 0, abs: true, ease: (u) => 0.5 - Math.cos(u * Math.PI * 2) * 0.5, pos: [[209.9, 1216.0, -115.0], [208.9, 1216.4, -115.5]], look: [[198.4, 1216.9, -107.0], [197.4, 1217.0, -107.8]], fov: [44, 42] }]);
    if (first && game.gfx.card.soft) this.plea();
    else this.titleMenu();
  }

  /** 그래픽 카드 없이 도는 브라우저라면, 뚝뚝 끊기기 전에 켜는 길부터 알린다 */
  plea() {
    const { ui } = this;
    const head = ui.el('div', { cls: 'how line' },
      ui.el('p', { text: '이 브라우저는 그래픽 카드를 쓰지 않고 있어 그림이 뚝뚝 끊긴다. 아래대로 켜면 매끄럽게 달릴 수 있다.' }),
      ui.el('ol', {}, ...accel().map((t) => ui.el('li', { text: t }))));
    ui.menu([{ label: '그래도 시작한다', go: () => this.titleMenu() }], { title: '그래픽 가속이 꺼져 있다', veil: true, mid: true, head });
  }

  titleMenu(at = 0) {
    const { ui } = this;
    const again = store.get('janseol.seen');
    ui.menu([
      { label: again ? '마을로 들어간다' : '시작한다', go: () => this.begin() },
      { label: '절벽길 고르기', go: () => this.map('title') },
      ...(again ? [{ label: '여는 이야기 다시 보기', go: () => this.intro() }] : []),
      { label: '조작', go: () => this.keysMenu(() => this.titleMenu(again ? 3 : 2)) },
      { label: '설정', go: () => this.settings(() => this.titleMenu(again ? 4 : 3)) },
      ...this.wide(),
    ], { art: ui.title(), at, ink: true });
  }

  /** 화면을 가득 채우는 차림. 할 수 없는 곳에서는 보이지 않는다 */
  wide() {
    if (!screenView.can) return [];
    return [{
      label: '전체 화면',
      note: '산이 화면을 가득 채운다',
      value: () => `◀ ${screenView.on ? '켬' : '끔'} ▶`,
      side: async () => {
        await (screenView.on ? screenView.exit() : screenView.enter());
        this.ui.refresh();
      },
    }];
  }

  begin() {
    if (store.get('janseol.seen')) this.enter(PLACES[0], true);
    else this.intro();
  }

  intro() {
    const { game, ui, film } = this;
    ui.shut();
    this.state = 'film';
    this.st.mode = 'film';
    game.runner.sit = game.rig.sit = false;
    game.input.lock();
    ui.skip.classList.remove('gone');
    this.wasOut = false;
    film.play(opening(game), () => {
      store.set('janseol.seen', 1);
      ui.skip.classList.add('gone');
      this.enter(PLACES[0], true);
    });
  }

  /** 그 자리에 내려놓고 놀이를 시작한다. 화면은 뒤에서 다가와 눈으로 들어간다 */
  enter(place, far) {
    const { game, ui, film } = this;
    ui.shut();
    ui.caption(null);
    this.sum(null);
    let { x, z, yaw } = place;
    if (x == null) {
      const p = pathOf(place.id);
      const [a, b] = p.pts;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      x = a[0] - ((b[0] - a[0]) / l) * 5;
      z = a[1] - ((b[1] - a[1]) / l) * 5;
      yaw = Math.atan2(-(b[0] - a[0]), -(b[1] - a[1]));
    }
    if (place.run) this.course = place.id;
    game.runs.cancel();
    game.runner.sit = game.rig.sit = false;
    game.hidden = false;
    game.talk = null;
    ui.talk(null);
    game.auto = null;
    game.slow = 1;
    env.flow = 1 / 480;
    game.quick = false;
    this.pace.settle(2.5);
    if (far || this.state === 'title' || this.state === 'film') film.hour(place.hour ?? (this.state === 'play' ? env.hour : 15.75));
    game.place(x, z, yaw);
    game.herd.look = 0;
    this.state = 'play';
    this.st.mode = 'play';
    game.input.lock();
    game.input.endFrame();
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    const y = land.height(x, z);
    const far2 = [x + s * 8.4 + c * 2.6, 0, z + c * 8.4 - s * 2.6];
    far2[1] = Math.max(land.height(far2[0], far2[2]) + 1.4, y + 3.3);
    const done = () => {
      this.entry = null;
      game.view = null;
      game.idle = false;
      game.fx.fade = 0;
      if (place.id === 'yard' && !this.tips.has('walk')) this.tell('walk');
      if (place.run) this.sign(COURSE[place.id].name, COURSE[place.id].line, 3.4);
    };
    film.play([
      { sec: 0.9, abs: true, bar: 0.08, pos: [far2, [far2[0] - s * 0.7, far2[1] - 0.1, far2[2] - c * 0.7]], look: [[x - s * 6, y + 1.2, z - c * 6]], fov: [56, 58], fade: [0.8] },
      { sec: 1.7, join: true },
    ], done);
    this.entry = { t: 0, done };
    game.idle = true;
  }

  /** 서두르는 이는 들어오는 카메라를 기다리지 않는다. 움직이는 키를 누르면 몸이 먼저 나가고 눈이 곧 따라붙는다 */
  rush(real) {
    const { game, film, entry } = this;
    const { input } = game;
    entry.t += real;
    if (input.hit('Escape')) this.pause();
    else if (entry.t > 0.2 && (input.has('KeyW', 'ArrowUp') || input.hit('KeyA', 'KeyS', 'KeyD', 'KeyC', 'Space', 'ShiftLeft', 'ShiftRight'))) {
      this.entry = null;
      game.idle = false;
      film.play([{ sec: 0.5, join: true }], entry.done);
    }
  }

  /** 어두워졌다가 다른 자리에서 밝아진다 */
  travel(place) {
    this.ui.shut();
    this.game.input.lock();
    this.state = 'dark';
    this.dark = { t: 0, place };
  }

  // ── 차림표 ──
  pause() {
    const { ui, game } = this;
    if (this.state !== 'play') return;
    this.state = 'pause';
    game.input.unlock();
    this.quiet();
    this.pauseMenu();
  }

  /** 화면에 떠 있던 글씨를 거둔다 */
  quiet() {
    const { ui } = this;
    ui.prompt(null);
    ui.hints([]);
    ui.card.classList.add('gone');
    this.cardT = 0;
  }

  /** 자리 이름을 띄운다. 겹치지 않게 앞의 이름이 걷힐 때까지 기다리게 한다 */
  sign(name, line, sec) {
    this.ui.place(name, line, sec);
    this.cardT = sec + 1.2;
  }

  pauseMenu(at = 0) {
    this.ui.menu([
      { label: '계속한다', go: () => this.resume() },
      { label: '산길 지도', go: () => this.map('pause') },
      { label: '조작', go: () => this.keysMenu(() => this.pauseMenu(2)) },
      { label: '설정', go: () => this.settings(() => this.pauseMenu(3)) },
      { label: '표지로', go: () => this.toTitle() },
    ], { title: '쉬는 중', veil: true, mid: true, back: () => this.resume(), at });
  }

  resume() {
    this.ui.shut();
    this.state = 'play';
    this.game.input.lock();
    this.game.input.endFrame();
  }

  keysMenu(back) {
    const { ui } = this;
    ui.menu([{ label: '돌아간다', go: back }], { title: '조작', veil: true, mid: true, head: ui.keysTable(KEYS), back });
  }

  settings(back) {
    const { ui, game, sound, pace } = this;
    const { cfg } = game;
    const save = () => {
      store.set('janseol.cfg', cfg);
      sound.volume();
    };
    const num = (label, k, a, b, st, show, note) => ({ label, note, value: () => `◀ ${show(cfg[k])} ▶`, side: (d) => { cfg[k] = Math.round(clamp(cfg[k] + d * st, a, b) * 100) / 100; save(); } });
    const flag = (label, k, note, on = '켬', off = '끔') => ({ label, note, value: () => `◀ ${cfg[k] ? on : off} ▶`, side: () => { cfg[k] = typeof cfg[k] === 'number' ? (cfg[k] ? 0 : 1) : !cfg[k]; save(); } });
    const pct = (v) => `${Math.round(v * 100)}%`;
    const pick = (label, k, names, note) => ({ label, note, value: () => `◀ ${names[cfg[k]]} ▶`, side: (d) => { cfg[k] = (cfg[k] + d + names.length) % names.length; save(); } });
    const more = [
      num('시야각', 'fov', 56, 92, 2, (v) => `${v}°`, '넓을수록 빠르게 느껴진다. 어지러우면 줄인다'),
      num('화면 흔들림', 'shake', 0, 1, 0.25, pct, '발을 딛고 떨어질 때의 흔들림. 멀미가 나면 줄인다'),
      flag('비탈 보기', 'assist', '내리막에서 시선이 저절로 아래를 향한다'),
      flag('느린 장면', 'slow', '아주 높이서 떨어질 때 잠깐 시간이 늦춰진다'),
      flag('영화 띠', 'bars', '빠를수록 위아래에 검은 띠가 내려온다'),
      { label: '돌아간다', go: () => main(8) },
    ];
    const main = (at = 0) => ui.menu([
      { label: '시점', note: '달리는 중에도 V 로 언제든 바꾼다', value: () => `◀ ${game.rig.wantThird ? '3인칭' : '1인칭'} ▶`, side: () => game.look(!game.rig.wantThird) },
      num('3인칭 거리', 'dist', 0.55, 1.9, 0.15, pct, '등 뒤에서 얼마나 떨어져 따라갈지. 휠로도 바꾼다'),
      pick('미니맵', 'mini', ['끔', '작게', '보통', '크게'], '왼쪽 아래의 작은 지도'),
      num('소리', 'vol', 0, 1, 0.1, pct, '바람과 발소리를 포함한 전체 소리'),
      num('음악', 'music', 0, 1, 0.1, pct, '달릴수록 북과 장구가 붙는다'),
      num('마우스 빠르기', 'sens', 0.2, 3, 0.1, (v) => v.toFixed(1), '둘러보는 속도'),
      flag('위아래 뒤집기', 'flip', '마우스를 밀면 아래를 본다'),
      { label: '그림', note: '자동으로 두면 느려질 때 스스로 점을 굵게 해 끊김을 막는다', value: () => `◀ ${QUALITY[cfg.quality ?? 0]} ▶`, side: (d) => { pace.choose(((cfg.quality ?? 0) + d + QUALITY.length) % QUALITY.length); save(); } },
      { label: '화면 느낌', note: '시야각, 흔들림, 느린 장면, 영화 띠', value: () => '▶', go: () => ui.menu(more, { title: '화면 느낌', veil: true, mid: true, back: () => main(8) }) },
      ...this.wide(),
      { label: '돌아간다', go: back },
    ], { title: '설정', veil: true, mid: true, back, at });
    main();
  }

  map(from) {
    const { ui, game } = this;
    if (from === 'play') game.input.unlock();
    this.quiet();
    this.state = 'map';
    this.sheet ??= drawMap();
    const el = ui.el;
    const dots = PLACES.map((p) => {
      const q = p.x == null ? pathOf(p.id).pts[0] : [p.x, p.z];
      const [a, b] = mapAt(q[0], q[1]);
      return el('div', { cls: 'dot', style: `left:${a}%;top:${b}%` });
    });
    const [a, b] = mapAt(game.pl.p.x, game.pl.p.z);
    const me = from !== 'title' && a > 0 && a < 100 && b > 0 && b < 100 ? el('div', { cls: 'here', style: `left:${a}%;top:${b}%` }) : null;
    const into = el('div', { id: 'map' }, el('div', { cls: 'sheet' }, this.sheet, ...dots, me));
    const back = () => {
      if (from === 'title') {
        this.state = 'title';
        this.titleMenu(1);
      } else if (from === 'pause') {
        this.state = 'pause';
        this.pauseMenu(1);
      } else this.resume();
    };
    const { best } = game.runs;
    ui.menu([
      ...PLACES.map((p) => ({ label: p.name, note: p.note, value: p.run ? () => (best[p.id] ? clock(best[p.id].t) : '') : null, go: () => this.travel(p) })),
      { label: '돌아간다', note: '', go: back },
    ], { title: '산길 지도', veil: true, into, back, onpick: (i) => dots.forEach((d, k) => d.classList.toggle('on', k === i)) });
    dots.forEach((d, i) => {
      d.style.pointerEvents = 'auto';
      d.style.cursor = 'pointer';
      d.onpointerenter = () => ui.pick(i);
      d.onclick = () => this.travel(PLACES[i]);
    });
  }

  // ── 가부좌와 감상 ──
  sit() {
    const { game, ui } = this;
    if (game.view || !game.pl.ground || game.pl.speed > 3) return;
    this.state = 'sit';
    this.st.mode = 'still';
    game.idle = true;
    game.runner.sit = game.rig.sit = true;
    this.gaze.begin(game);
    game.view = this.gaze.view;
    ui.prompt(null);
    ui.hints(['시간이 흐른다', '[Z] 일어난다']);
    this.hideT = 5;
  }

  stand() {
    const { game, ui } = this;
    game.runner.sit = game.rig.sit = false;
    game.quick = false;
    env.flow = 1 / 480;
    this.st.mode = 'play';
    ui.hints([]);
    this.state = 'play';
    this.film.view.pos.copy(this.gaze.view.pos);
    this.film.view.quat.copy(this.gaze.view.quat);
    this.film.view.fov = this.gaze.view.fov;
    this.film.view.bar = 0.1;
    this.film.play([{ sec: 1.1, join: true }], () => {
      game.view = null;
      game.idle = false;
    });
  }

  photo() {
    const { game, ui } = this;
    // 일어서는 동안처럼 다른 카메라가 도는 중에는 들어가지 않는다
    if (game.view) return;
    this.state = 'photo';
    this.st.mode = 'still';
    game.idle = true;
    const { rig } = game;
    this.cam = { pos: rig.pos.clone(), v: rig.pos.clone().set(0, 0, 0), yaw: rig.yaw, pitch: clamp(rig.pitch + rig.assist, -1.4, 1.4), fov: 60 };
    const v = this.gaze.view;
    this.film.view.pos.copy(rig.pos);
    game.view = { pos: this.cam.pos, quat: v.quat, fov: 60, bar: 0, expo: rig.expo, focus: this.cam.pos.clone() };
    ui.prompt(null);
    ui.hints(['[W] [A] [S] [D] 날기  [Space] 위로  [C] 아래로  [Shift] 빠르게', '[휠] 당겨 보기  [T] 시간  [P] 돌아간다']);
    this.hideT = 6;
  }

  unphoto() {
    const { game, ui } = this;
    game.view = null;
    game.idle = false;
    this.state = 'play';
    this.st.mode = 'play';
    ui.hints([]);
  }

  fly(dt) {
    const { game, cam } = this;
    const { input } = game;
    const s = 0.0021 * game.cfg.sens * (cam.fov / 60);
    cam.yaw -= (input.dx + input.edge.x * 900 * dt) * s;
    cam.pitch = clamp(cam.pitch - (input.dy + input.edge.y * 620 * dt) * s * (game.cfg.flip ? -1 : 1), -1.5, 1.5);
    cam.fov = clamp(cam.fov * 1.09 ** input.wheel, 14, 96);
    const a = input.axis();
    const sp = input.has('ShiftLeft', 'ShiftRight') ? 90 : 16;
    const cp = Math.cos(cam.pitch);
    const fx = -Math.sin(cam.yaw) * cp;
    const fz = -Math.cos(cam.yaw) * cp;
    const up = (input.has('Space', 'KeyQ') ? 1 : 0) - (input.has('KeyC') ? 1 : 0);
    const k = damp(3.4, dt);
    cam.v.x += ((fx * a.y + Math.cos(cam.yaw) * a.x) * sp - cam.v.x) * k;
    cam.v.y += ((Math.sin(cam.pitch) * a.y + up) * sp - cam.v.y) * k;
    cam.v.z += ((fz * a.y - Math.sin(cam.yaw) * a.x) * sp - cam.v.z) * k;
    cam.pos.addScaledVector(cam.v, dt);
    cam.pos.x = clamp(cam.pos.x, -RIM, RIM);
    cam.pos.z = clamp(cam.pos.z, -RIM, RIM);
    cam.pos.y = clamp(cam.pos.y, land.height(cam.pos.x, cam.pos.z) + 0.6, 2600);
    const { view } = game;
    view.quat.setFromEuler(game.rig.e.set(cam.pitch, cam.yaw, 0));
    view.fov += (cam.fov - view.fov) * damp(9, dt);
    view.focus.copy(cam.pos);
  }

  nextHour() {
    const h = env.hour;
    let best = HOURS[0];
    let d = 99;
    for (const q of HOURS) {
      const g = (q[0] - h + 24) % 24;
      if (g > 0.35 && g < d) {
        d = g;
        best = q;
      }
    }
    this.goal = { h: best[0], left: d, name: best[1] };
    this.sign(best[1], '', 2);
  }

  // ── 이야기 ──
  speak(s) {
    const { game, ui } = this;
    const list = s.d.say;
    if (game.talk !== s) {
      game.talk = s;
      this.lineI = 0;
    } else {
      if (ui.typeAll()) return;
      this.lineI++;
    }
    if (this.lineI >= list.length) {
      this.hush();
      return;
    }
    ui.prompt(null);
    s.line = this.lineI;
    s.a.mood.speak(list[this.lineI]);
    ui.talk({ name: s.d.name, role: s.d.role, text: list[this.lineI], more: this.lineI < list.length - 1 });
  }

  hush() {
    this.game.talk?.a.mood.speak(null);
    this.game.talk = null;
    this.ui.talk(null);
  }

  // ── 처음 한 번씩만 일러 주는 말 ──
  tell(id) {
    const T = {
      walk: ['[W] [A] [S] [D] 걷기, 마우스로 둘러보기', '[Shift] 를 누르고 달리면 경공이 붙는다'],
      edge: ['[Shift] 와 [W] 를 누른 채 벼랑을 박차라', '발은 스스로 디딜 곳을 찾는다'],
      leap: ['[Space] 짧게 누르면 낮고 짧게, 길게 누르면 높고 멀리 뛴다'],
      eyes: ['[V] 1인칭과 3인칭을 바꾼다', '[휠] 3인칭에서 당기고 물러난다'],
      air: ['[Space] 허공을 딛는다. 누르고 있으면 소매를 펴고 난다'],
      slide: ['[C] 나 오른쪽 단추로 눌러앉아 미끄러진다'],
      rim: ['거센 산바람이 되민다. 이 너머로는 길이 없다'],
      sit: ['[Z] 가부좌를 틀고 풍경을 바라본다', '[P] 카메라만 자유롭게 날린다'],
    }[id];
    if (!T || this.tips.has(id)) return;
    this.tips.add(id);
    store.set('janseol.tips', [...this.tips]);
    this.tip = { id, T, t: 0, sec: id === 'walk' ? 11 : 6.5 };
  }

  teach(dt) {
    const { game, ui } = this;
    const { pl } = game;
    if (game.talk || this.sumN) {
      ui.hints([]);
      return;
    }
    if (this.tip) {
      this.tip.t += dt;
      ui.hints(this.tip.T);
      if (this.tip.t > this.tip.sec) {
        this.tip = null;
        ui.hints([]);
      }
      return;
    }
    if (Math.max(Math.abs(pl.p.x), Math.abs(pl.p.z)) > RIM) this.tell('rim');
    else if (pl.p.y > 1205 && Math.abs(pl.p.x - 205) < 26 && pl.p.z > -152 && pl.p.z < -108) this.tell('edge');
    else if (!pl.ground && pl.air > 0.9 && pl.above > 10) this.tell('air');
    else if (this.tips.has('air') && pl.ground && pl.speed > 16 && pl.slope > 0.3 && game.runs.cur?.t > 14) this.tell('slide');
    else if (this.tips.has('walk') && !game.runs.cur && pl.ground && pl.speed > 4 && (this.calm = (this.calm ?? 0) + dt) > 5) {
      // 마을을 거니는 동안 하나씩
      this.calm = 0;
      this.tell(this.tips.has('leap') ? 'eyes' : 'leap');
    }
    else if (this.end === null && pl.speed < 3 && this.tips.has('air') && this.sums > 0) this.tell('sit');
  }

  // ── 기록 ──
  sum(r) {
    this.sumN?.remove();
    this.sumN = null;
    if (!r) return;
    const { ui } = this;
    this.quiet();
    this.cardT = 1;
    const el = ui.el;
    const rows = [
      ['낙차', `${Math.round(r.drop).toLocaleString('ko-KR')}m`, false],
      ['걸린 시간', clock(r.t), r.fresh.t],
      ['가장 빠를 때', `시속 ${Math.round(r.top * 3.6)}km`, r.fresh.top],
      ['가장 긴 체공', `${r.air.toFixed(1)}초`, r.fresh.air],
      ['아슬아슬', `${r.close}번`, r.fresh.close],
    ];
    const dl = el('dl');
    for (const [k, v, f] of rows) dl.append(el('dt', { text: k }), el('dd', { text: v }), el('em', { text: f ? '새 기록' : '' }));
    this.sumN = el('div', { id: 'sum' }, el('h2', { text: COURSE[r.id].name }), dl, el('div', {}, el('kbd', { text: 'R' }), ' 다시 뛰어내린다'), el('div', {}, el('kbd', { text: 'M' }), ' 다른 길을 고른다'));
    ui.root.append(this.sumN);
    this.sumT = 16;
    this.sums = (this.sums ?? 0) + 1;
  }

  // ── 몸으로 느끼는 순간 ──
  feel(e) {
    const { game, sound } = this;
    const { pl, cfg } = game;
    const rock = pl.n.y < 0.62 ? 0.8 : pl.n.y < 0.75 ? 0.35 : 0;
    sound.body(e, pl, rock);
    if (this.state !== 'play') return;
    if (e.type === 'land' && e.power > 19 && cfg.slow) this.freeze = 0.05;
    if (['off', 'hop', 'jump', 'leap'].includes(e.type) && cfg.slow && this.slow.cool <= 0 && pl.speed > 19) {
      // 앞으로 얼마나 떨어질지 미리 셈해, 까마득한 벼랑이면 시간을 늦춘다
      const p = pl.p.clone();
      const v = pl.v.clone();
      let t = 0;
      while (t < 3.4 && p.y > land.height(p.x, p.z) - 0.1) {
        t += 0.08;
        v.y -= G * 0.08;
        p.addScaledVector(v, 0.08);
      }
      const drop = pl.p.y - p.y;
      if (drop > 24 && t > 1.0) {
        this.slow.t = 1.15;
        this.slow.cool = 15;
        game.cues.push({ type: 'drop' });
      }
    }
  }

  // ── 매 장면 ──
  frame(real) {
    const { game, ui, film, sound, state } = this;
    const { input, pl } = game;
    const was = state === 'play' && !game.view;
    ui.type(real) && sound.hit('tick', 0.035, { rate: 0.55, vary: 0.2 });

    if (state === 'film') {
      if (input.hit('Space', 'Enter', 'Escape') || (input.left && this.wasOut)) film.skip();
      this.wasOut = !input.left;
    }
    if (state === 'play' && this.entry) this.rush(real);
    film.update(real);
    if (this.state === 'dark') {
      this.dark.t += real;
      game.fx.fade = clamp(this.dark.t / 0.4);
      if (this.dark.t > 0.45) {
        const { place } = this.dark;
        this.state = 'play';
        this.enter(place, false);
      }
    }

    // 때를 옮긴다
    if (this.goal) {
      const v = lerp(0.6, 3.4, smooth(0, 1.4, this.goal.left)) + 0.2;
      env.flow = v;
      game.quick = true;
      this.goal.left -= real * v;
      if (this.goal.left <= 0) {
        this.goal = null;
        env.flow = 1 / 480;
        game.quick = false;
      }
    } else if (this.state === 'sit') {
      this.sitT = Math.min(1, (this.sitT ?? 0) + real * 0.4);
      env.flow = lerp(1 / 480, 0.16, this.sitT);
      game.quick = true;
    } else this.sitT = 0;

    if (this.state === 'sit') {
      this.gaze.update(real, game);
      if (input.hit('KeyZ', 'Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Escape', 'KeyE')) this.stand();
    } else if (this.state === 'photo') {
      this.fly(real);
      if (input.hit('KeyT')) this.nextHour();
      if (input.hit('KeyP', 'Escape')) this.unphoto();
    }
    if (this.hideT > 0 && (this.hideT -= real) <= 0 && ['sit', 'photo'].includes(this.state)) ui.hints([]);

    // 느린 장면과 부딪힘의 멈칫
    this.slow.cool -= real;
    let want = 1;
    if (this.slow.t > 0) {
      this.slow.t -= real;
      want = pl.ground ? 1 : lerp(1, 0.3, smooth(0, 0.35, this.slow.t));
      if (pl.ground) this.slow.t = 0;
    }
    if (this.freeze > 0) {
      this.freeze -= real;
      want = 0.06;
      game.slow = want;
    } else game.slow += (want - game.slow) * damp(want < game.slow ? 13 : 5, real);

    if (was && this.state === 'play' && !game.view) this.play(real);
    const on = this.state === 'play' && !game.view;
    const c = game.runs.cur;
    this.g ??= { run: { name: '', t: 0 } };
    this.g.run.name = c ? COURSE[c.path.id].name : '';
    this.g.run.t = c?.t ?? 0;
    ui.gauges({ on, speed: pl.speed, y: pl.p.y, run: c ? this.g.run : null });
    const dial = DIAL[game.cfg.mini] ?? DIAL[2];
    ui.dial(on && !game.talk, dial && dial * 2 + 1, game.rig.wantThird);
    if (on && !game.talk) this.mini.frame(real, dial);

    if (this.endT > 0 && (this.endT -= real) <= 0 && this.end) {
      this.sum(this.end);
      this.end = null;
    }
    if (this.sumN && (this.sumT -= real) <= 0) this.sum(null);
  }

  play(real) {
    const { game, ui } = this;
    const { input, pl } = game;
    const wasLeft = this.wasLeft;
    this.wasLeft = input.left;
    if (input.hit('Escape')) {
      if (game.talk) this.hush();
      else this.pause();
      return;
    }
    if (input.hit('KeyM')) {
      this.hush();
      this.sum(null);
      this.map('play');
      return;
    }
    if (input.hit('KeyR')) {
      this.hush();
      this.travel(PLACES.find((p) => p.id === this.course));
      return;
    }
    if (input.hit('KeyP')) {
      this.hush();
      this.photo();
      return;
    }
    if (input.hit('KeyZ')) {
      this.hush();
      this.sit();
      return;
    }
    if (input.hit('KeyT') && !this.goal) this.nextHour();
    if (input.hit('Enter')) this.sum(null);

    const s = game.people.focus;
    if (game.talk) {
      const d = Math.hypot(game.talk.p.x - pl.p.x, game.talk.p.z - pl.p.z);
      const click = input.left && !wasLeft;
      if (d > 4.2) this.hush();
      else if (input.hit('KeyE', 'Space', 'Enter') || click) {
        this.speak(game.talk);
        // 말을 넘긴 글쇠로 뛰어오르지 않는다
        input.pressed.clear();
      } else if (input.hit('KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight')) this.hush();
      else {
        // 이야기하는 이를 부드럽게 바라본다
        const a = Math.atan2(-(game.talk.p.x - pl.p.x), -(game.talk.p.z - pl.p.z));
        game.rig.yaw += turn(game.rig.yaw, a) * damp(3.2, real);
        game.rig.pitch += (-0.04 - game.rig.pitch) * damp(3.2, real);
      }
    } else if (s) {
      ui.prompt(`[E] ${s.d.name}, ${s.d.role}`);
      if (input.hit('KeyE')) this.speak(s);
    } else ui.prompt(null);

    // 처음 와 본 자리
    this.cardT = Math.max(0, (this.cardT ?? 0) - real);
    this.vt = (this.vt ?? 0) + real;
    if (this.vt > 0.4 && !this.cardT && !game.talk) {
      this.vt = 0;
      for (const v of VISTAS) {
        if (this.seen.has(v.id) || Math.abs(pl.p.y - v.y) > 40 || Math.hypot(pl.p.x - v.x, pl.p.z - v.z) > v.r) continue;
        if (game.runs.cur && pl.speed > 20 && v.id !== 'wood') continue;
        this.seen.add(v.id);
        store.set('janseol.vista', [...this.seen]);
        this.sign(v.name, v.line, 5);
        this.sound.hit('bell', 0.12, { rate: 1.5, wet: 0.5, vary: 0 });
        break;
      }
    }
    this.teach(real);
  }
}
