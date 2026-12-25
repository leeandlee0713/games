// 화면 없는 크롬으로 게임을 돌려 본다. node tools/play.mjs 각본.mjs [--file=묶은.html | --url=주소]
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const args = process.argv.slice(2);
const script = (await import(pathToFileURL(resolve(args[0])).href)).default;
const opt = script.options ?? {};
const { width = 1440, height = 900, dpr = 2, query = '?dev' } = opt;
const file = args.find((a) => a.startsWith('--file='))?.slice(7);
const site = args.find((a) => a.startsWith('--url='))?.slice(6);

let server = null;
let url;
if (file) url = pathToFileURL(resolve(file)).href + query;
else if (site) url = new URL(query, site).href;
else {
  server = await createServer({ root: ROOT, logLevel: 'error', server: { port: 5290, strictPort: false, hmr: false, watch: null } });
  await server.listen();
  url = `${server.resolvedUrls.local[0]}${query}`;
}

// 지난번에 브라우저가 쥐고 있어 지우지 못한 임시 폴더를 치운다. 한 시간이 안 된 것은 지금 도는 시험일 수 있어 둔다
for (const n of readdirSync(tmpdir())) {
  if (!/^janseol-[A-Za-z0-9]{6}$/.test(n)) continue;
  try {
    if (Date.now() - statSync(join(tmpdir(), n)).mtimeMs > 36e5) rmSync(join(tmpdir(), n), { recursive: true, force: true });
  } catch {
    // 아직 쓰이는 폴더는 다음에 지운다
  }
}
const dir = mkdtempSync(join(tmpdir(), 'janseol-'));
// window 를 켜면 진짜 창을 전체 화면으로 띄워, 쓰는 사람과 똑같은 조건에서 잰다
const real = !!opt.window;
const chrome = spawn(process.env.BROWSER === 'edge' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : CHROME, real ? [
  '--remote-debugging-port=0', `--user-data-dir=${dir}`, ...(opt.soft ? ['--disable-gpu'] : []), ...(opt.window === 'plain' ? ['--window-size=1280,860'] : ['--start-fullscreen']), '--no-first-run', '--no-default-browser-check', '--mute-audio', '--autoplay-policy=no-user-gesture-required', 'about:blank',
] : [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, `--window-size=${width},${height}`, `--force-device-scale-factor=${dpr}`,
  '--no-first-run', '--no-default-browser-check', ...(opt.soft ? ['--disable-gpu'] : ['--ignore-gpu-blocklist', '--enable-gpu', `--use-angle=${opt.angle ?? 'd3d11'}`]), '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
const ws = await new Promise((ok, no) => {
  let s = '';
  chrome.stderr.on('data', (d) => {
    s += d;
    const m = s.match(/ws:\/\/[^\s]+/);
    if (m) ok(m[0]);
  });
  setTimeout(() => no(new Error('크롬이 뜨지 않았다')), 20000);
});
const port = new URL(ws).port;
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const sock = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (sock.onopen = r));
let id = 0;
const wait = new Map();
const errors = [];
const events = [];
const hear = new Map();
sock.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) {
    const w = wait.get(m.id);
    wait.delete(m.id);
    if (m.error) w.no(new Error(m.error.message));
    else w.ok(m.result);
    return;
  }
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails;
    errors.push(d.exception?.description ?? d.text);
    console.log('!! ', (d.exception?.description ?? d.text).slice(0, 1500));
  }
  if (m.method === 'Runtime.consoleAPICalled') {
    const t = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
    if (['error', 'warning'].includes(m.params.type)) errors.push(t);
    console.log(`[${m.params.type}]`, t.slice(0, 2600));
  }
  events.push(m.method);
  hear.get(m.method)?.(m.params);
};
const send = (method, params = {}) => new Promise((ok, no) => {
  const i = ++id;
  wait.set(i, { ok, no });
  sock.send(JSON.stringify({ id: i, method, params }));
});
const run = async (expression) => {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(join(ROOT, '.dev'), { recursive: true });
/** 실제 화면 그대로 찍는다 */
const shot = async (name, o = {}) => {
  const clip = o.clip ?? (o.scale ? { x: 0, y: 0, width, height } : null);
  const r = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { scale: o.scale ?? 1, ...clip } } : {}) });
  const f = join(ROOT, '.dev', `${name}.png`);
  writeFileSync(f, Buffer.from(r.data, 'base64'));
  return f;
};
/** 도트 원본 크기로 여러 장을 이어 붙여 찍는다 */
const key = async (code, type = 'keyDown', o = {}) => {
  const map = { Space: [' ', 32], Escape: ['Escape', 27], Enter: ['Enter', 13], ShiftLeft: ['Shift', 16], Tab: ['Tab', 9] };
  const [k, vk] = map[code] ?? [code.replace('Key', '').toLowerCase(), code.replace('Key', '').charCodeAt(0)];
  await send('Input.dispatchKeyEvent', { type, code, key: k, windowsVirtualKeyCode: vk, ...(type === 'keyDown' && k.length === 1 ? { text: k } : {}), ...o });
};
const mouse = (type, x, y, o = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...o });

let code = 0;
try {
  await send('Runtime.enable');
  await send('Page.enable');
  if (opt.init) await send('Page.addScriptToEvaluateOnNewDocument', { source: opt.init });
  if (!real) await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  const t0 = Date.now();
  await send('Page.navigate', { url });
  let ready = false;
  while (!ready && Date.now() - t0 < (opt.boot ?? 30000)) {
    await sleep(120);
    ready = await send('Runtime.evaluate', { expression: '!!window.__ready', returnByValue: true }).then((r) => r.result.value).catch(() => false);
    if (errors.length && !ready && Date.now() - t0 > 6000) break;
  }
  console.log(ready ? `준비 ${((Date.now() - t0) / 1000).toFixed(1)}s` : '준비되지 않았다');
  if (ready || opt.anyway) await script({ send, run, sleep, shot, key, mouse, errors, ROOT, on: (k, f) => hear.set(k, f) });
  if (!ready) code = 1;
} catch (e) {
  console.log('각본 오류:', e.message.slice(0, 2000));
  code = 1;
} finally {
  if (errors.length) console.log(`오류·경고 ${errors.length}개`);
  // 창이 닫히지 않아도 여기서 끝낸다
  await Promise.race([send('Browser.close').catch(() => {}), sleep(1200)]);
  await sleep(300);
  chrome.kill();
  await Promise.race([server?.close(), sleep(1200)]);
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // 크롬이 아직 쥐고 있는 파일은 다음에 지워진다
  }
}
process.exit(code);
