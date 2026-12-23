/**
 * 켜 둔 크롬에 붙어 실험하기 (매번 불러오지 않음).
 *   node tools/perf/lab.mjs open <임시폴더> [--dist=dist] [--size=1646x900] [--dpr=1.75]   … 띄우고 게임 시작까지 (이 프로세스는 계속 떠 있음)
 *   node tools/perf/lab.mjs run <임시폴더> <코드.js>    … 페이지 안에서 코드 실행 (P=계측기, c=ctx, e=engine, gpu(이름,ms)=GPU 시간 재기), 결과 출력
 *   node tools/perf/lab.mjs shot <임시폴더> <이름>      … 화면 저장
 *   node tools/perf/lab.mjs close <임시폴더>
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [cmd, dir, arg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const opt = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
const out = resolve(dir);
const info = join(out, 'lab.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function client(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const waits = new Map(), logs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waits.has(m.id)) { const w = waits.get(m.id); waits.delete(m.id); m.error ? w.j(new Error(m.error.message)) : w.r(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') logs.push('예외: ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 500));
    else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) logs.push(`${m.params.type}: ` + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400));
  };
  const send = (method, params = {}) => new Promise((r, j) => { const i = ++id; waits.set(i, { r, j }); ws.send(JSON.stringify({ id: i, method, params })); });
  const js = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}\n})()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  return { ready: new Promise((r, j) => { ws.onopen = r; ws.onerror = j; }), send, js, logs, close: () => ws.close() };
}

if (cmd === 'open') {
  mkdirSync(out, { recursive: true });
  let url = opt.url ?? 'http://localhost:5173/';
  if (opt.dist) {
    const root = resolve(String(opt.dist));
    const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', wasm: 'application/wasm', jpg: 'image/jpeg', webp: 'image/webp' };
    const srv = createServer((q, r) => {
      let p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const f = join(root, p);
      if (!f.startsWith(root) || !existsSync(f)) { r.writeHead(404); r.end(); return; }
      r.writeHead(200, { 'content-type': mime[f.split('.').pop()] ?? 'application/octet-stream' });
      r.end(readFileSync(f));
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${srv.address().port}/`;
  }
  const [W, H] = (opt.size ?? '1646x900').split('x').map(Number);
  const port = 9800 + Math.floor(Math.random() * 150);
  const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
  const chrome = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${join(out, 'lab-profile')}`, `--window-size=${W},${H}`, '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--disable-extensions', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', 'about:blank'], { stdio: 'ignore' });
  let page = null;
  for (let i = 0; i < 80 && !page; i++) { await sleep(200); page = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).then((l) => l.find((x) => x.type === 'page')).catch(() => null); }
  const c = client(page.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Page.enable');
  await c.send('Runtime.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: Number(opt.dpr ?? 1.75), mobile: false });
  await c.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c.send('Page.navigate', { url });
  for (let i = 0; i < 600; i++) { await sleep(200); if (await c.js('return !!window.__jopok').catch(() => false)) break; }
  const probe = readFileSync(new URL('./probe.js', import.meta.url), 'utf8');
  await c.js(`await new Promise(r=>setTimeout(r,500));const u=URL.createObjectURL(new Blob([${JSON.stringify(probe)}],{type:'text/javascript'}));window.__pt=await import(u);window.__pt.install();
    let b;for(let i=0;i<100&&!b;i++){b=[...document.querySelectorAll('button')].find(b=>b.textContent.includes('새로 시작'));if(!b)await new Promise(r=>setTimeout(r,200));}
    await new Promise(r=>setTimeout(r,${Number(opt.rest) || 0}));b?.click();await new Promise(r=>setTimeout(r,2500));
    window.__idle=(on)=>{const e=window.__jopok.engine;if(on)e.running=false;else if(!e.running){e.running=true;e.last=performance.now();requestAnimationFrame(e.frame);}};window.__idle(true);`);
  writeFileSync(info, JSON.stringify({ ws: page.webSocketDebuggerUrl, port, pid: chrome.pid, url }));
  console.log('준비됨', url, 'pid', chrome.pid, c.logs.filter((l) => !/X3595|읽지 못해/.test(l)).slice(0, 5).join('\n'));
  chrome.on('exit', () => process.exit(0));
  // 오래 켜 두지 않도록 40분 뒤 스스로 닫음
  setTimeout(() => { chrome.kill(); process.exit(0); }, 40 * 60e3);
} else {
  const { ws } = JSON.parse(readFileSync(info, 'utf8'));
  const c = client(ws);
  await c.ready;
  await c.send('Runtime.enable');
  if (cmd === 'close') { await c.send('Browser.close').catch(() => 0); process.exit(0); }
  if (cmd === 'shot') {
    const r = await c.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    writeFileSync(join(out, `${arg}.jpg`), Buffer.from(r.data, 'base64'));
  } else {
    const code = readFileSync(arg, 'utf8');
    if (opt.cpu) { await c.send('Profiler.enable'); await c.send('Profiler.setSamplingInterval', { interval: 400 }); await c.send('Profiler.start'); }
    try {
      const v = await c.js(`const {ctx:c,engine:e}=window.__jopok,P=window.__prof,{key,sleep}=window.__pt;const R=c.renderer,gl=R.renderer.getContext();window.__idle(false);
        const med=(a)=>{const s=a.slice().sort((x,y)=>x-y);return s.length?Math.round(s[s.length>>1]*100)/100:0};
        const gpu=async(name,ms=900)=>{await sleep(250);P.start();await sleep(ms);P.stop();const f=P.frames,l=f[f.length-1]??{};const r={name,main:med(P.gpu.main),shadow:med(P.gpu.shadow),post:med(P.gpu.post),fps:Math.round(f.length*1000/Math.max(1,(l.t??0)-(f[0]?.t??0))),cpu:med(f.map(x=>x.cpu)),render:med(f.map(x=>x.s.render||0)),calls:l.calls,tris:l.tris};return r;};
        try{${code}
        }finally{window.__idle(true);}`);
      if (Array.isArray(v) && v[0]?.name !== undefined) console.table(v);
      else console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1));
      if (opt.cpu) {
        const { profile } = await c.send('Profiler.stop');
        const self = new Map(), by = new Map(profile.nodes.map((x) => [x.id, x]));
        let tot = 0;
        profile.samples.forEach((s, i) => { const f = by.get(s).callFrame, k = `${f.functionName || '(이름없음)'} ${f.url.split('/').pop().split('?')[0]}:${f.lineNumber + 1}:${f.columnNumber}`; self.set(k, (self.get(k) || 0) + (profile.timeDeltas[i] || 0)); tot += profile.timeDeltas[i] || 0; });
        console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, Number(opt.top ?? 40)).map(([k, t]) => `${((t / tot) * 100).toFixed(1)}%  ${(t / 1000).toFixed(0)}ms  ${k}`).join('\n'));
      }
    } catch (err) { console.error('실패', err.message); }
    const l = [...new Set(c.logs.filter((x) => !/X3595|읽지 못해/.test(x)))];
    if (l.length) console.log('콘솔', l.slice(0, 8).join('\n'));
  }
  c.close();
  process.exit(0);
}
