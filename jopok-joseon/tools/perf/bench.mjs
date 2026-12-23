/**
 * 게임 속도 재기: 설치된 크롬을 화면 없이 따로 띄워(빈 임시 프로필) 정해진 장면을 돌며 프레임을 잽니다.
 *   node tools/perf/bench.mjs <임시폴더> [장면,장면…] [--url=http://localhost:5173/] [--size=1646x900] [--dpr=1.75] [--q=auto|0|1|2] [--shot] [--cpu]
 * 장면 이름은 아래 SCENES. 결과는 <임시폴더>/bench.json 과 화면 출력.
 * --net=20,60 : 내려받는 속도 20Mbps, 왕복 60ms 로 늦춤. --gz : 글자 파일을 압축해 보냄(깃허브 페이지처럼)
 * --cpu 를 주면 장면마다 CPU 표본(어느 함수가 시간을 쓰는지)도 뽑음.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const args = process.argv.slice(2);
const opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
const pos = args.filter((a) => !a.startsWith('--'));
const out = resolve(pos[0] ?? '.');
const want = (pos[1] ?? 'street').split(',');
let url = opt.url ?? 'http://localhost:5173/';
// --dist=dist : 빌드 결과를 이 스크립트가 직접 내보냄 (공개 사이트와 같은 묶음으로 잼)
if (opt.dist) {
  const zipped = new Map();
  const root = resolve(String(opt.dist));
  const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', wasm: 'application/wasm', jpg: 'image/jpeg', webp: 'image/webp', png: 'image/png' };
  const srv = createServer((q, r) => {
    let p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = join(root, p);
    if (!f.startsWith(root) || !existsSync(f)) { r.writeHead(404); r.end(); return; }
    const ext = f.split('.').pop(), head = { 'content-type': mime[ext] ?? 'application/octet-stream' };
    let body = readFileSync(f);
    if (opt.gz && ['html', 'js', 'css', 'json', 'wasm', 'bin', 'glb'].includes(ext)) { body = zipped.get(f) ?? zipped.set(f, gzipSync(body)).get(f); head['content-encoding'] = 'gzip'; }
    r.writeHead(200, head);
    r.end(body);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${srv.address().port}/`;
}
const [W, H] = (opt.size ?? '1646x900').split('x').map(Number);
const dpr = Number(opt.dpr ?? 1.75);
mkdirSync(out, { recursive: true });

const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const port = 9333 + Math.floor(Math.random() * 400);
const chrome = spawn(exe, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${join(out, 'chrome-profile')}`, `--window-size=${W},${H}`,
  '--no-first-run', '--no-default-browser-check', '--mute-audio', '--disable-extensions', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--force_high_performance_gpu', 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const done = async (code) => { try { await send('Browser.close'); } catch { /* 이미 닫힘 */ } await sleep(300); chrome.kill(); process.exit(code); };

let ws, id = 0;
const waits = new Map(), logs = [];
async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const p = l.find((x) => x.type === 'page');
      if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; }
    } catch { /* 아직 */ }
    await sleep(200);
  }
  if (!ws) throw new Error('크롬에 붙지 못함');
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waits.has(m.id)) { const w = waits.get(m.id); waits.delete(m.id); m.error ? w.j(new Error(m.error.message)) : w.r(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') logs.push('예외: ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 400));
    else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) logs.push(`${m.params.type}: ` + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300));
  };
}
const send = (method, params = {}) => new Promise((r, j) => { const i = ++id; waits.set(i, { r, j }); ws.send(JSON.stringify({ id: i, method, params })); });
async function js(expr, ms = 120000) {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true, timeout: ms });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}
async function shot(name, q = 80) {
  const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: q });
  writeFileSync(join(out, `${name}.jpg`), Buffer.from(r.data, 'base64'));
}

/** 장면: before = 준비, run = 재는 동안 하는 일 (페이지 안에서 돎) */
const PRE = `const {ctx:c,engine:e}=window.__jopok; const {key,sleep}=window.__pt; c.god=true;`;
const at = (x, z, h = 12, w = 'clear', yaw = 0) => `c.time.timeScale=0; c.time.jumpToHour(${h}); c.time.setWeather('${w}'); c.player.teleport(${x},${z}); c.camera.yaw=${yaw}; c.player.actor.yaw=${yaw};`;
const MOUNT = `await sleep(300);c.vehicles.spawnNear('horse');await sleep(300);c.vehicles.enter(c.vehicles.list.at(-1),true);await sleep(900);`;
const GALLOP = `const v=c.vehicles.active,x0=v.pos.x,z0=v.pos.z;const h=setInterval(()=>{v.stamina=1;},200);key('KeyW',1);key('ShiftLeft',1);await sleep(14000);key('KeyW',0);key('ShiftLeft',0);clearInterval(h);window.__moved=Math.round(Math.hypot(v.pos.x-x0,v.pos.z-z0));`;
const SCENES = {
  // 종루 앞 한낮 번화가에 서서 (사람이 가장 많음)
  street: { before: at(-100, -375, 12, 'clear', 1.57), run: `await sleep(5000);` },
  // 제자리에서 한 바퀴 둘러봄
  look: { before: at(-90, -372, 12), run: `for(let i=0;i<160;i++){c.camera.yaw+=0.04;await sleep(33);}` },
  // 운종가를 달림
  run: { before: at(-420, -375, 12, 'clear', 1.57), run: `key('KeyW',1);key('ShiftLeft',1);await sleep(9000);key('KeyW',0);key('ShiftLeft',0);` },
  // 밤거리를 달림 (초롱불)
  night: { before: at(-420, -375, 21, 'clear', 1.57), run: `key('KeyW',1);key('ShiftLeft',1);await sleep(9000);key('KeyW',0);key('ShiftLeft',0);` },
  // 큰길 서쪽 끝에서 달림
  west: { before: at(-600, -375, 10, 'clear', 1.57), run: `key('KeyW',1);key('ShiftLeft',1);await sleep(9000);key('KeyW',0);key('ShiftLeft',0);` },
  // 말을 타고 도성 큰길을 내달림 (초속 13m, 좌판을 부수며)
  horse: { before: at(-700, -375, 10, 'clear', 1.57) + MOUNT, run: GALLOP },
  // 말을 타고 들판을 내달림
  gallop: { before: at(-90, -372, 11), pre2: `c.region.teleport(3000,6000);await sleep(2500);` + MOUNT, run: GALLOP },
  // 싸움 (수배 3단계)
  fight: { before: at(-60, -375, 12, 'clear', 1.57), run: `c.wanted.setLevel(3);await sleep(9000);c.wanted.setLevel(0);` },
  // 비 오는 거리
  rain: { before: at(-100, -375, 15, 'rain', 1.57), run: `await sleep(5000);` },
  // 도성 밖 들길을 달림 (땅 조각이 들고 남)
  field: { before: at(-90, -372, 11), pre2: `c.region.teleport(3000,6000);await sleep(3500);`, run: `key('KeyW',1);key('ShiftLeft',1);await sleep(9000);key('KeyW',0);key('ShiftLeft',0);` },
  // 큰 고을 안
  town: { before: at(-90, -372, 11), pre2: `const h=c.region.geo.hubs.find(h=>h.id==='pyongyang')??c.region.geo.hubs[3];c.region.teleport(h.x,h.z);await sleep(4500);`, run: `await sleep(5000);` },
  // 지도 켜기·끄기
  map: { before: at(-90, -372, 12), run: `for(let i=0;i<3;i++){key('KeyM',1);await sleep(60);key('KeyM',0);await sleep(1200);key('KeyM',1);await sleep(60);key('KeyM',0);await sleep(700);}` },
};

const results = {};
try {
  await connect();
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: dpr, mobile: false });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__boot=[];const T0=performance.now();
    new PerformanceObserver(l=>{for(const e of l.getEntries())(window.__long??=[]).push([Math.round(e.startTime),Math.round(e.duration)])}).observe({type:'longtask',buffered:true});
    const seen=new Set();new MutationObserver((l)=>{if(!window.__title&&[...document.querySelectorAll('button')].some(b=>b.textContent.includes('새로 시작')))window.__title=performance.now();if(window.__title)return;for(const m of l)for(const n of m.addedNodes.length?m.addedNodes:[m.target]){const t=(n.textContent||'').trim();if(t.length<40&&/(중|완료|길…)$/.test(t)&&!seen.has(t)){seen.add(t);window.__boot.push([Math.round(performance.now()),t]);}}}).observe(document,{childList:true,subtree:true,characterData:true});` });
  const profTop = (profile, n, div) => {
    const self = new Map(), by = new Map(profile.nodes.map((x) => [x.id, x]));
    profile.samples.forEach((s, i) => { const fr = by.get(s).callFrame, k = `${fr.functionName || '(이름없음)'} ${fr.url.split('/').pop().split('?')[0]}:${fr.lineNumber + 1}:${fr.columnNumber}`; self.set(k, (self.get(k) || 0) + (profile.timeDeltas[i] || 0)); });
    return [...self].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${(v / 1000 / div).toFixed(2)}ms ${k}`);
  };
  if (opt.loadcpu) { await send('Profiler.enable'); await send('Profiler.setSamplingInterval', { interval: 1000 }); await send('Profiler.start'); }
  const t0 = Date.now();
  if (opt.net) {
    const [mbps, rtt] = String(opt.net).split(',').map(Number);
    await send('Network.enable');
    await send('Network.emulateNetworkConditions', { offline: false, latency: rtt || 0, downloadThroughput: (mbps * 1e6) / 8, uploadThroughput: 1e6 });
  }
  await send('Page.navigate', { url });
  let ready = false;
  for (let i = 0; i < 480 && !ready; i++) { await sleep(250); ready = await js(`return !!window.__jopok && !!window.__title`).catch(() => false); }
  if (!ready) throw new Error('게임이 뜨지 않음');
  const load = await js(`await new Promise(r=>setTimeout(r,600));const m=performance.getEntriesByType('resource');const g=document.createElement('canvas').getContext('webgl2');const x=g?.getExtension('WEBGL_debug_renderer_info');
    return {ms:Math.round(window.__title), steps:window.__boot, long:(window.__long||[]).filter(l=>l[1]>150), kb:Math.round(m.reduce((a,r)=>a+(r.encodedBodySize||0),0)/1024), gpu:x?g.getParameter(x.UNMASKED_RENDERER_WEBGL):'?', px:document.querySelector('#game').width+'x'+document.querySelector('#game').height}`);
  if (opt.loadcpu) { const { profile } = await send('Profiler.stop'); load.top = profTop(profile, 45, 1); if (opt.raw) writeFileSync(join(out, 'load.cpuprofile'), JSON.stringify(profile)); }
  console.log('불러오기', JSON.stringify({ ...load, steps: undefined, top: undefined }), '\n' + load.steps.map((s, i) => `  ${s[0]}ms (+${(load.steps[i + 1]?.[0] ?? load.ms) - s[0]}) ${s[1]}`).join('\n'), load.top ? '\n' + load.top.join('\n') : '');
  results.load = load;
  const probe = readFileSync(new URL('./probe.js', import.meta.url), 'utf8');
  await send('Runtime.evaluate', { expression: `(async()=>{const u=URL.createObjectURL(new Blob([${JSON.stringify(probe)}],{type:'text/javascript'}));const m=await import(u);window.__pt=m;m.install();})()`, awaitPromise: true });
  await js(`const b=[...document.querySelectorAll('button')].find(b=>b.textContent.includes('새로 시작'));b?.click();await new Promise(r=>setTimeout(r,2500));`);
  if (opt.q !== undefined && opt.q !== 'auto') await js(`${PRE} c.renderer.qualityMode=${Number(opt.q)};`);
  if (opt.cpu) { await send('Profiler.enable'); await send('Profiler.setSamplingInterval', { interval: 500 }); }
  for (const n of want) {
    const s = SCENES[n];
    if (!s) { console.log('모르는 장면', n); continue; }
    await js(`${PRE} ${s.before}`);
    await js(`await window.__pt.sleep(${opt.warm ?? 1500});`);
    if (s.pre2) await js(`${PRE} ${s.pre2}`);
    if (opt.cpu) await send('Profiler.start');
    const rep = await js(`${PRE} const P=window.__prof;P.start();${s.run}P.stop();const R=P.report(${opt.worst ?? 6});R.moved=window.__moved;return R;`);
    if (opt.cpu) {
      const { profile } = await send('Profiler.stop');
      rep.top = profTop(profile, Number(opt.top ?? 28), rep.n);
    }
    results[n] = rep;
    const w = (rep.worst ?? []).map((f) => `   dt ${f.dt} cpu ${f.cpu} [${f.top}] 셰이더 ${f.prog}(${f.progMs}ms) 버퍼 ${f.upKB}KB(${f.upMs}ms) 텍스처 ${f.tex}(${f.texMs}ms) @${f.pos}`).join('\n');
    console.log(`\n■ ${n}  ${rep.fps}fps  간격 ${JSON.stringify(rep.dt)}  끊김 ${JSON.stringify(rep.hitch)}\n  CPU ${JSON.stringify(rep.cpu)}  GPU ${JSON.stringify(rep.gpu)}  호출 ${rep.calls} 삼각형 ${rep.tris} 셰이더 ${rep.progs} 품질 ${rep.quality} ${rep.px} 버퍼 ${rep.upKBperFrame}KB/프레임${rep.moved ? ` 이동 ${rep.moved}m` : ''}\n  ${Object.entries(rep.avg ?? {}).slice(0, 10).map(([k, v]) => k + ' ' + v).join(' · ')}\n${w}${rep.top ? '\n   ' + rep.top.join('\n   ') : ''}`);
    if (opt.shot) await shot(`shot_${opt.tag ? opt.tag + '_' : ''}${n}`);
  }
  const uniq = [...new Set(logs.filter((l) => !/X3595|읽지 못해/.test(l)))];
  if (uniq.length) console.log('\n콘솔', uniq.slice(0, 12).join('\n'));
  writeFileSync(join(out, `bench${opt.tag ? '_' + opt.tag : ''}.json`), JSON.stringify(results, null, 1));
  console.log(`\n끝 ${((Date.now() - t0) / 1000).toFixed(0)}초`);
  await done(0);
} catch (err) {
  console.error('실패', err.message, logs.slice(0, 8).join('\n'));
  await done(1);
}
