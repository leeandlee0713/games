import * as THREE from 'three';
import { Renderer } from './engine/Renderer.js';
import { shared } from './engine/PS1Material.js';
import { buildTextures } from './engine/ProceduralTextures.js';
import { buildPeople } from './engine/PeopleTextures.js';
import { AudioEngine } from './engine/AudioEngine.js';
import { Input } from './engine/Input.js';
import { UICanvas } from './engine/UICanvas.js';
import { Flow } from './engine/Flow.js';
import { VillaMap } from './world/VillaMap.js';
import { Figures } from './world/Figures.js';
import { Player } from './world/Player.js';
import { Dialogue } from './systems/Dialogue.js';
import { Documents } from './systems/Documents.js';
import { Hud } from './systems/Hud.js';
import { DeskUI } from './systems/DeskUI.js';
import { FieldMode } from './systems/FieldMode.js';
import { Pursuit } from './systems/Pursuit.js';
import { Director, newState } from './systems/Director.js';
import { Endings } from './systems/Endings.js';
import { NewsTV } from './systems/NewsTV.js';
import { Menu } from './systems/Menu.js';
import { TouchPad } from './systems/TouchPad.js';
import { SilentVisit } from './systems/SilentVisit.js';
import { view } from './engine/view.js';
import f7 from './assets/fonts/Galmuri7.woff2?url';
import f9 from './assets/fonts/Galmuri9.woff2?url';
import f11 from './assets/fonts/Galmuri11.woff2?url';
import f11b from './assets/fonts/Galmuri11-Bold.woff2?url';
import f14 from './assets/fonts/Galmuri14.woff2?url';
import h9 from './assets/fonts/BaekhwaHanja9.ttf?url';
import h11 from './assets/fonts/BaekhwaHanja11.ttf?url';
import h14 from './assets/fonts/BaekhwaHanja14.ttf?url';

const BLACK = 0x030405;
const FOG_IN = 0.14;
const FOG_OUT = 0.035;

/**
 * 게임 본체. 모드 하나가 화면 하나다.
 *   title  : 타이틀          desk  : 경비실 책상
 *   field  : 1인칭 외근      cut   : 엔딩의 실내 장면
 *   street : 바깥 장면       black : 검은 화면
 */
class Game {
  constructor(root) {
    this.R = new Renderer(root);
    this.fx = this.R.fx;
    this.T = buildTextures();
    buildPeople(this.T);
    this.scene = new THREE.Scene();
    this.map = new VillaMap(this.scene, this.T, this.R.monitorRT.texture);
    this.figs = new Figures(this.scene, this.T);
    this.pool = {};
    this.audio = new AudioEngine();
    this.player = new Player(this.map, this.audio);
    this.input = new Input(this.R.canvas, (x, y) => this.R.toUI(x, y));
    this.ui = new UICanvas(this.R.uiCanvas, this.input, this.audio);
    this.flow = new Flow();
    this.cutCam = new THREE.PerspectiveCamera(58, 4 / 3, 0.04, 60);
    // 뒷골목은 사람의 눈에만 보이고 CCTV 에는 잡히지 않는다
    for (const c of [this.cutCam, this.player.cam]) c.layers.enable(1);
    this.titleCam = new THREE.PerspectiveCamera(this.map.titleCam.fov, 4 / 3, 0.1, 60);
    this.time = 0;
    this.s = null;
    this.next = null;
    this.queued = null;
    this.flashRate = 1;
    this.mode = 'black';

    this.menu = new Menu(this);
    this.hud = new Hud(this);
    this.dlg = new Dialogue(this);
    this.docs = new Documents(this);
    this.desk = new DeskUI(this);
    this.field = new FieldMode(this);
    this.pursuit = new Pursuit(this);
    this.director = new Director(this);
    this.tv = new NewsTV(this);
    this.endings = new Endings(this);
    this.visit = new SilentVisit(this);

    // 손가락이 주된 입력인 기기는 처음부터 터치 조작으로 연다
    this.input.touch = matchMedia('(hover: none) and (pointer: coarse)').matches;
    this.pad = new TouchPad(this, document.getElementById('pad'));
    this.input.onTouchChange = () => {
      this.pad.letGo();
      this.pad.arrange();
    };
    this.input.onGesture = () => {
      this.audio.wake();
      if (!this.input.touch) return;
      view.awake();
      this.guard();
    };
    window.addEventListener('popstate', () => {
      if (!this.guarded) return;
      this.guarded = false;
      const { menu } = this;
      if (menu.screen === 'title' && !menu.ask) history.back();
      else this.input.pressed.add('Escape');
    });

    this.fx.fade = 0;
    this.input.onLockLost = () => {
      if (this.mode === 'field' && !this.menu.active && !this.docs.active) this.menu.open('pause');
    };
    document.addEventListener('visibilitychange', () => {
      this.audio.sleep(document.hidden);
      if (document.hidden && this.playing && !this.menu.active) this.menu.open('pause');
    });
    // 첫 입력이 있어야 소리를 낼 수 있다
    this.menu.open('warn');
    this.input.onFirstGesture = () => {
      this.audio.init();
      // 가로로 든 휴대폰은 주소창만 사라져도 화면이 부쩍 커진다
      if (this.input.touch && !this.pad.tall && this.ui.big) view.enter();
      this.menu.apply();
      this.audio.play('recorder', { bus: this.audio.ui, gain: 0.8 });
      this.input.pressed.clear();
      this.input.mouse.clicked = false;
      this.menu.open('title');
    };
  }

  /**
   * 화면 끝을 쓸거나 뒤로 가기를 눌러도 게임이 닫히지 않고 ESC 를 누른 것처럼 한 단계만 물러나게 한다.
   * 브라우저는 손이 닿은 순간에 만든 자리만 인정하므로, 쓰고 나면 다음 손짓 때 다시 마련한다
   */
  guard() {
    if (this.guarded || this.mode === 'title') return;
    try {
      history.pushState('baekhwa', '');
      this.guarded = true;
    } catch {
      // 다른 페이지 안에 끼워 넣은 창에서는 막혀 있다
    }
  }

  get playing() {
    return this.mode === 'desk' || this.mode === 'field';
  }

  setMode(m) {
    this.mode = m;
    shared.uFogDensity.value = m === 'title' || m === 'street' ? FOG_OUT : FOG_IN;
    if (m === 'field') this.input.lock();
    else {
      this.input.unlock();
      this.player.flash = false;
      shared.uFlashCol.value.set(0, 0, 0);
    }
  }

  /** 등장인물을 꺼내 쓴다. fresh 면 지금 화면에 없는 몸을 하나 더 가져온다 */
  fig(kind, fresh = false) {
    const pool = (this.pool[kind] ??= []);
    let f = fresh ? pool.find((x) => !x.visible) : pool[0];
    if (!f) {
      f = this.figs.make(kind).hide();
      pool.push(f);
    }
    if (!f.visible) Object.assign(f, { steps: false, reach: false, headSpeed: 5, stepGain: 0.8, gait: 0 });
    return f;
  }

  flashScreen(col, amount, dur) {
    this.fx.flashCol.set(...col);
    this.fx.flash = amount;
    this.flashRate = amount / dur;
  }

  /** 외근 중에 문서를 펴면 마우스를 풀어 주고, 덮으면 다시 잠근다 */
  onOverlay() {
    if (this.mode !== 'field') return;
    if (this.docs.active) this.input.unlock();
    else if (!this.menu.active) this.input.lock();
  }

  /** 진행 중이던 흐름을 끊고 다음 프레임부터 fn 을 돌린다 */
  run(fn) {
    this.next = fn;
  }

  turnover() {
    if (this.queued) {
      const fn = this.queued;
      this.queued = null;
      Promise.resolve().then(fn).catch((e) => {
        if (e?.name === 'Cancelled') return;
        console.error(e);
        this.menu.open('fault');
      });
    }
    if (this.next) {
      this.queued = this.next;
      this.next = null;
      this.flow.cancelAll();
    }
  }

  // ───────── 한 프레임 ─────────

  frame(dt) {
    const { menu, docs, dlg, hud, desk, field, input, director, fx, map } = this;
    this.time += dt;
    shared.uTime.value = this.time;
    input.beginFrame();
    this.pad.update();
    this.turnover();
    const s = this.s;
    if (s && this.playing && s.suspicion >= 100) director.end('C', 'suspicion');

    menu.update(dt);
    if (!menu.pausing) {
      const live = !menu.active;
      this.flow.update(this.visit.holding ? 0 : dt);
      if (this.s) {
        director.update(dt);
        hud.update(dt);
      }
      if (live) docs.update(dt);
      const free = live && !docs.active;
      dlg.update(dt, free);
      if (this.mode === 'desk') {
        if (desk.paper) desk.updateSettle(dt);
        desk.update(dt, free && !desk.paper);
      } else if (this.mode === 'field') {
        field.update(dt, free);
        this.audio.zone(this.player.zone);
      }
      this.visit.update(dt);
      this.pursuit.update(dt);
      this.tv.update(dt);
      this.endings.update(dt);
      this.figs.update(dt, this.time);
      map.rig.update(dt, fx.calm);
      map.update(dt);
      this.audio.update(dt);
      fx.glitch = Math.max(0, fx.glitch - dt * 1.1);
      fx.flash = Math.max(0, fx.flash - dt * this.flashRate);
      if (free && this.mode !== 'title' && input.eat('Escape')) menu.open('pause');
    }
    fx.static = Math.max(0, fx.static - dt * 2.2);
    fx.cctv = this.mode === 'desk' && desk.cctv ? 1 : 0;

    this.draw(dt);
    this.render(dt);
    input.endFrame();
  }

  draw(dt) {
    const { ui, menu, docs, dlg, hud, desk, field, input, mode } = this;
    const live = !menu.active && !docs.active;
    ui.cursor = menu.active || !!docs.active || mode === 'title' || mode === 'desk' || (!input.locked && !!dlg.choices);
    ui.begin(dt);
    ui.blocked = menu.active || !!docs.active;
    if (this.s) {
      this.endings.draw(ui);
      // 일시정지 중에는 메뉴 글씨와 겹치지 않게 장면만 남긴다
      if (menu.root !== 'pause') {
        if (mode === 'desk') desk.draw(ui, live);
        else if (mode === 'field') field.draw(ui);
        if (!desk.paper) {
          // 책상에서는 벨 안내와 외근 단추, 복도에서는 조준점 안내를 가리지 않게 자리를 비킨다
          hud.drawSubs(ui, dlg.active ? (ui.big ? 140 : 124) : mode === 'desk' ? (ui.big ? 350 : 372) : ui.big && field.mini ? 440 : 398);
          hud.drawSlip(ui, this.slipY);
        }
        dlg.draw(ui, live);
        if (mode === 'desk') desk.pointer(ui, live && !desk.paper);
        ui.blocked = menu.active;
        docs.draw(ui);
        dlg.drawMemo(ui);
      }
      hud.drawBlack(ui);
      hud.drawCard(ui);
      this.endings.drawClear(ui);
    }
    ui.blocked = false;
    menu.draw(ui);
    ui.end();
  }

  /** 시정 지시서가 내려와 멈추는 높이. 통화 메모와 대사창, 책상 위 안내를 피한다 */
  get slipY() {
    const { big } = this.ui;
    if (this.dlg.active) return big ? Math.max(92, this.dlg.memoEnd + 8) : 48;
    if (this.mode === 'field') return big ? 92 : 48;
    return big ? 120 : 150;
  }

  get camera() {
    if (this.mode === 'desk') return this.desk.view;
    if (this.mode === 'field') return this.field.view ?? this.player.cam;
    if (this.mode === 'cut' || this.mode === 'street') return this.cutCam;
    if (this.mode === 'title') {
      // 전봇대에 매단 감시 카메라라 바람이 불 때마다 조금씩 흔들린다
      const { pos, look } = this.map.titleCam;
      const t = this.time;
      const c = this.titleCam;
      const gust = 0.5 + 0.5 * Math.sin(t * 0.37);
      c.position.copy(pos);
      c.lookAt(look.x + Math.sin(t * 0.43) * 0.07 + Math.sin(t * 5.1) * 0.012 * gust, look.y + Math.sin(t * 0.61) * 0.03 + Math.sin(t * 6.3) * 0.01 * gust, look.z);
      c.updateMatrixWorld();
      return c;
    }
    return null;
  }

  render(dt) {
    const { R, map, scene } = this;
    const cam = this.camera;
    if (this.mode === 'desk') this.desk.drawMonitor(dt);
    this.tv.render(dt);
    R.update(dt, this.time);
    if (cam) {
      map.rig.apply(cam.position);
      cam.getWorldDirection(LOOK);
      this.audio.listener(cam.position, LOOK);
      R.renderTo(R.sceneRT, scene, cam, BLACK);
    } else {
      R.gl.setRenderTarget(R.sceneRT);
      R.gl.setClearColor(0, 1);
      R.gl.clear(true, true, false);
    }
    R.present();
  }
}

const LOOK = new THREE.Vector3();

window.addEventListener('unhandledrejection', (e) => {
  if (e.reason?.name === 'Cancelled') e.preventDefault();
});

const boot = document.getElementById('boot');

function supported() {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

async function main() {
  if (!supported()) {
    boot.textContent = '이 브라우저에서는 WebGL 2를 쓸 수 없습니다. 최신 크롬, 엣지, 파이어폭스, 사파리로 열어 주세요.';
    return;
  }
  // 캔버스에 글자를 그리기 전에 폰트가 모두 올라와 있어야 한다
  const HANJA = 'U+3400-9FFF, U+F900-FAFF';
  // 주문에 나오는 禱, 尙 은 갈무리에 없어서 따로 찍어 넣었다. 굵은 글꼴에는 한자가 없어 보통 글꼴로 채운다
  const OWN = 'U+79B1, U+5C19';
  const fonts = [
    ['Galmuri7', f7], ['Galmuri9', f9], ['Galmuri11', f11], ['Galmuri11Bold', f11b], ['Galmuri14', f14],
    ['Galmuri11Bold', f11, HANJA], ['Galmuri9', h9, OWN], ['Galmuri11', h11, OWN], ['Galmuri11Bold', h11, OWN], ['Galmuri14', h14, OWN],
  ];
  const faces = await Promise.all(fonts.map(([name, url, unicodeRange]) => new FontFace(name, `url(${url})`, unicodeRange ? { unicodeRange } : {}).load()));
  for (const f of faces) document.fonts.add(f);
  const game = new Game(document.getElementById('app'));
  boot.hidden = true;

  let last = performance.now();
  const loop = (now) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (!game.hold) game.frame(dt);
  };
  requestAnimationFrame(loop);

  if (import.meta.env.DEV) {
    // 개발 중 확인용: ?day=2&seg=4&f=memo,ohIn 으로 원하는 지점에서 시작한다
    window.__g = game;
    const q = new URLSearchParams(location.search);
    if (q.has('day')) {
      const s = Object.assign(newState(), { day: Number(q.get('day')), seg: Number(q.get('seg') ?? 0) });
      s.rulesUpTo = s.seg > 0 ? s.day : Math.max(1, s.day - 1);
      for (const k of (q.get('f') ?? '').split(',')) if (k) s.f[k] = true;
      game.input.onFirstGesture = () => {
        game.audio.init();
        game.menu.close();
        game.run(() => game.director.play(s));
      };
    }
  }
}

main().catch((e) => {
  console.error(e);
  boot.hidden = false;
  boot.textContent = '게임을 불러오지 못했습니다. 페이지를 새로 고쳐 주세요.';
});
