/**
 * 블렌더로 인물과 산양을 빚어 게임에 싣는다.
 *
 *   npm run cast                    모두 빚고, 그늘을 굽고, 그림을 그려 src/assets/cast.js 로 묶는다
 *   npm run cast -- quick hero      주인공만 그늘 없이 빨리 빚는다. 이름은 hero buck doe folk
 *   npm run cast -- quick folk:face 마을 사람의 얼굴만 다시 빚는다
 *   npm run cast -- paint           모양은 두고 그림만 다시 그려 묶는다
 *   npm run models                  models/ 에 블렌더 파일을 만든다
 *
 * 블렌더 4.5 와, numpy 와 Pillow 가 깔린 파이썬이 있어야 한다.
 * 다른 자리에 깔았다면 환경 변수 BLENDER 와 PYTHON 에 길을 적는다.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE).replaceAll('\\', '/');
const BL = join(ROOT, '.dev', 'bl');
const BLENDER = process.env.BLENDER ?? 'blender-launcher';
const PYTHON = process.env.PYTHON ?? 'python';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(BL, { recursive: true });

const call = (cmd, args) => new Promise((ok, no) => {
  const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, PYTHONIOENCODING: 'utf8' }, windowsHide: true });
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
  p.on('error', () => no(new Error(`${cmd} 을(를) 찾을 수 없다`)));
  p.on('close', (code) => ok({ code, out }));
});

/** 블렌더는 화면 없이 돌 때 말이 없으므로, 스크립트가 끝에 남기는 기록을 읽는다 */
async function blender(script, tag, args = []) {
  const log = join(BL, `${tag}.log`);
  rmSync(log, { force: true });
  const p = call(BLENDER, ['--background', '--factory-startup', '--python', join(HERE, 'blender', script), '--', ROOT, log.replaceAll('\\', '/'), ...args]);
  let done = null;
  p.then((r) => { done = r; }, (e) => { done = { error: e }; });
  // 스토어판 블렌더는 여는 쪽이 먼저 끝나기도 한다
  for (let i = 0, idle = 0; !existsSync(log); i++) {
    if (done?.error) throw done.error;
    if (done && ++idle > 1200) throw new Error(`블렌더가 기록을 남기지 않았다: ${script}`);
    await wait(250);
  }
  await wait(100);
  const s = readFileSync(log, 'utf8');
  if (/!!|Traceback/.test(s)) throw new Error(s);
  return s;
}

const python = async (args) => {
  const r = await call(PYTHON, [join(HERE, 'blender', 'pack.py'), ...args]);
  if (r.code) throw new Error(r.out);
  return r.out.trim();
};

const FACE = ['face1', 'face2', 'face3', 'face4'];
const FOLK = ['man', 'woman', 'kid', 'elder', 'top', ...FACE].map((k) => `folk:${k}`);
const ALL = ['hero', 'buck', 'doe', ...FOLK];
const PICS = ['hero', 'heromsk', 'goat', 'goatmsk', 'folk', 'folkface', 'folkmsk'];
/** 묶을 때는 모두가 있어야 한다. 아직 빚은 적 없는 갈래를 찾는다 */
const lack = () => ALL.filter((n) => !existsSync(join(BL, `${n.replace(':', '-')}.npz`)));

/** 여러 갈래를 함께 빚고, 그동안 옆에서 그림을 그린다. quick 에 든 갈래는 그늘을 굽지 않는다 */
async function build(jobs, quick = []) {
  if (jobs.length) say(jobs.length, '갈래를 빚는다');
  await Promise.all([
    python(['paint']).then(() => say('그림을 그렸다')),
    ...jobs.map((n, i) => blender('build.py', `build-${i + 1}`, [...(quick.includes(n) ? ['fast'] : []), n]).then(() => say(n, '빚음'))),
  ]);
  say(await python(quick.length ? ['quick'] : []));
}

const arg = process.argv.slice(2);
const t0 = Date.now();
const say = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}초 `, ...a);

try {
  if (arg[0] === 'models') {
    // 블렌더 파일에는 눌러 담기 전의 고운 그림을 쓴다
    if (PICS.some((n) => !existsSync(join(BL, `${n}.png`)))) await build(lack());
    const r = await call(process.execPath, [join(HERE, 'models.mjs')]);
    if (r.code) throw new Error(r.out);
    say('모델을 꺼냈다');
    await blender('save.py', 'save');
    say('models/ 에 블렌더 파일을 만들었다');
  } else if (arg[0] === 'paint') {
    await build(lack());
  } else {
    const quick = arg.includes('quick');
    const names = arg.filter((a) => a !== 'quick').flatMap((n) => (n === 'folk' ? FOLK : n === 'folk:face' ? FACE.map((k) => `folk:${k}`) : [n]));
    const odd = names.find((n) => !ALL.includes(n));
    if (odd) throw new Error(`모르는 이름: ${odd}. 이름은 hero buck doe folk`);
    const want = names.length ? names : ALL;
    await build([...new Set([...want, ...lack()])], quick ? want : []);
  }
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
