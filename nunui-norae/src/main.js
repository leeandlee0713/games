import { Kit } from './art/Kit.js';
import { snap } from './art/Solid.js';
import { timber } from './art/Timber.js';
import { wardrobe } from './art/Wardrobe.js';
import { Stage } from './cast/Layer.js';
import { cast, loadCast, seal } from './cast/load.js';
import { accel, card } from './engine/card.js';
import { Gfx } from './engine/Gfx.js';
import { Post } from './engine/Post.js';
import { Game } from './game/Game.js';
import { People } from './game/People.js';
import { Show } from './game/Show.js';
import { Sound } from './audio/Sound.js';
import { voices } from './audio/voices.js';
import { Pace } from './engine/Pace.js';
import { fonts } from './ui/fonts.js';
import { UI } from './ui/UI.js';
import { env } from './world/Env.js';
import { land } from './world/Land.js';
import { Scatter } from './world/Scatter.js';
import { Shade } from './world/Shade.js';
import { Terrain } from './world/Terrain.js';
import { makeTiles } from './world/Tiles.js';
import { Village } from './world/Village.js';
import { Herd } from './play/Herd.js';
import { Solids } from './play/Solids.js';

const dev = new URLSearchParams(location.search).has('dev');
const boot = document.getElementById('boot');
const breathe = () => new Promise((r) => setTimeout(r, 0));

/** 올려 둔 그물과 그림을 그래픽 카드가 다 받아 낼 때까지 기다린다 */
async function settle(c) {
  const done = c.fenceSync(c.SYNC_GPU_COMMANDS_COMPLETE, 0);
  c.flush();
  const t0 = performance.now();
  while (c.getSyncParameter(done, c.SYNC_STATUS) !== c.SIGNALED && performance.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 8));
  c.deleteSync(done);
}

async function start() {
  const gfx = new Gfx(document.getElementById('app'));
  const [, , sounds] = await Promise.all([land.load(), fonts(), voices(breathe).catch(() => null), loadCast(breathe)]);
  await breathe();
  seal(gfx.gl);
  // 그래픽 카드가 끊겼다가 돌아오면 구워 둔 그림이 모두 사라진다. 처음부터 다시 연다
  gfx.canvas.addEventListener('webglcontextrestored', () => location.reload());
  const post = new Post(gfx);
  const stage = new Stage(gfx, post);
  gfx.onResize.push((w, h) => snap.value.set(w, h));
  gfx.open();
  env.update(0);
  const shade = new Shade(gfx.gl);
  await breathe();
  const tiles = makeTiles();
  const terrain = new Terrain(gfx.gl, shade, tiles);
  await breathe();
  const kit = new Kit();
  wardrobe(kit);
  timber(kit);
  await breathe();
  const scatter = new Scatter(gfx.gl, shade, tiles, kit);
  await breathe();
  const solids = new Solids(scatter);
  const village = new Village(kit, solids, shade);
  await breathe();
  const people = new People(await People.born(breathe), stage, village, solids);
  await breathe();
  const herd = new Herd(stage);
  await breathe();
  const game = new Game({ gfx, post, stage, shade, terrain, kit, scatter, solids, village, people, herd });
  kit.finish();
  shade.tCast.needsUpdate = true;
  shade.now();
  await breathe();
  await stage.warm(breathe);
  await game.shadow.warm(breathe);
  await settle(gfx.gl.getContext());
  // 다 올렸으니 펼쳐 둔 인물 자료를 놓아 준다
  cast.raw = null;

  const sound = new Sound(game.cfg, sounds);
  sound.prepare();
  const ui = new UI(gfx);
  const pace = new Pace(gfx, post, game.cfg, stage);
  const show = new Show({ game, ui, sound, pace });
  game.sound = sound;

  const rest = new Set(['pause', 'map']);
  let last = 0;
  function frame(now) {
    if (game.stop) return;
    requestAnimationFrame(frame);
    const ms = last ? now - last : 16.7;
    last = now;
    pace.frame(ms);
    const dt = Math.min(0.05, ms / 1000);
    show.frame(dt);
    if (!rest.has(show.state) || game.view) game.tick(dt);
    game.input.endFrame();
    game.render();
    sound.frame(dt, game, show.st);
  }
  show.frame(1 / 60);
  game.tick(1 / 60);
  game.render();
  boot.remove();
  if (dev) window.__g = { show, ui, sound, pace, game, gfx, gl: gfx.gl, post, env, shade, terrain, land, frame };
  window.__ready = true;
  if (!new URLSearchParams(location.search).has('still')) requestAnimationFrame(frame);
}

/** 산을 그리지 못하면 반쯤 뜬 화면을 걷어 내고, 무엇을 하면 되는지와 까닭을 적는다 */
start().catch((e) => {
  document.getElementById('app').replaceChildren();
  const line = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
  const { soft } = card();
  const box = document.createElement('div');
  box.append(line('h1', '산을 그리지 못했다'));
  if (soft) {
    const list = document.createElement('ol');
    list.append(...accel().map((t) => line('li', t)));
    box.append(line('p', '이 브라우저가 그래픽 카드를 쓰지 않고 있다. 아래대로 켜면 된다.'), list);
  } else box.append(line('p', '새로 고침을 누르거나 다른 탭을 닫고 다시 연다.'));
  box.append(line('small', `${e?.name ?? '오류'}: ${String(e?.message ?? e).slice(0, 200)}`));
  boot.replaceChildren(box);
  throw e;
});
