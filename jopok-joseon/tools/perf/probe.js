/**
 * 개발 서버에서만 쓰는 프레임 계측기 (빌드에는 들어가지 않음).
 *   const { install } = await import('/tools/perf/probe.js'); const P = install();
 *   P.start(); … P.stop();  P.report()
 *
 * 프레임마다: 화면 간격 · 시스템별 CPU 시간 · GPU 시간(그림자/장면/후처리) · 새로 만든 셰이더 수 · 올린 버퍼 크기
 */
export function install() {
  const { ctx, engine } = window.__jopok;
  if (window.__prof) return window.__prof;
  const P = (window.__prof = { on: false, frames: [], cur: null, gpu: { shadow: [], main: [], post: [] } });
  const acc = () => (P.cur ??= blank());
  const blank = () => ({ t: 0, dt: 0, cpu: 0, s: {}, up: 0, upMs: 0, tex: 0, texMs: 0, prog: 0, progMs: 0, geo: 0 });
  P.wrap = (obj, name, label) => {
    const f = obj?.[name];
    if (typeof f !== 'function' || f.__p) return;
    const w = function (...a) {
      if (!P.on) return f.apply(this, a);
      const t = performance.now();
      try {
        return f.apply(this, a);
      } finally {
        const c = acc();
        c.s[label] = (c.s[label] || 0) + performance.now() - t;
      }
    };
    w.__p = f;
    obj[name] = w;
  };
  for (const k of ['time', 'autoTravel', 'repair', 'player', 'combat', 'npcs', 'vehicles', 'projectiles', 'wanted', 'disguise', 'economy', 'prison', 'interiors', 'market', 'seasons', 'factions', 'events', 'region', 'world', 'fx', 'terrain', 'audio'])
    P.wrap(ctx[k], 'update', k);
  P.wrap(ctx.physics, 'step', 'physics');
  P.wrap(engine.sky, 'update', 'sky');
  if (engine.grass) P.wrap(engine.grass, 'update', 'grass');
  P.wrap(engine, 'updateHud', 'hud');
  P.wrap(engine, 'updateCamera', 'camera');
  P.wrap(ctx.renderer, 'render', 'render');
  if (ctx.region) P.wrap(ctx.region.chunks, 'tick', 'chunkTick');

  // GPU 시간
  const r = ctx.renderer.renderer;
  const gl = r.getContext();
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  let q = null, qk = '';
  const pending = [];
  const begin = (k) => {
    if (!ext || !P.on) return;
    end();
    q = gl.createQuery();
    qk = k;
    gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
  };
  const end = () => {
    if (!q) return;
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    pending.push([qk, q]);
    q = null;
  };
  const poll = () => {
    while (pending.length) {
      const [k, x] = pending[0];
      if (!gl.getQueryParameter(x, gl.QUERY_RESULT_AVAILABLE)) break;
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        P.gpu[k].push(gl.getQueryParameter(x, gl.QUERY_RESULT) / 1e6);
        // 게임의 자동 화질이 쓰는 시계를 이쪽 값으로 대신 채움
        const G = ctx.renderer.gpu;
        if (G && k === 'post') G.ms += (['shadow', 'main', 'post'].reduce((a, n) => a + (P.gpu[n].at(-1) ?? 0), 0) - G.ms) * (G.ms ? 0.05 : 1);
      }
      gl.deleteQuery(x);
      pending.shift();
    }
  };
  const sm = r.shadowMap;
  const smr = sm.render;
  sm.render = function (...a) {
    const main = a[0]?.length > 0 || a[1] === ctx.scene;
    if (main) begin('shadow');
    const t = performance.now();
    smr.apply(this, a);
    if (P.on && main) {
      const c = acc();
      c.s['render.shadow'] = (c.s['render.shadow'] || 0) + performance.now() - t;
      begin('main');
    }
  };
  const post = ctx.renderer.post;
  if (post) {
    const run = post.run;
    post.run = function (m, t) {
      if (qk === 'main' && q) begin('post');
      run.call(this, m, t);
    };
  }
  const rr = ctx.renderer.render;
  ctx.renderer.render = function () {
    const p0 = r.info.programs?.length ?? 0, g0 = r.info.memory.geometries;
    rr.call(this);
    end();
    if (P.on) {
      const c = acc();
      c.prog += (r.info.programs?.length ?? 0) - p0;
      c.geo += r.info.memory.geometries - g0;
      c.calls = r.info.render.calls;
      c.tris = r.info.render.triangles;
      poll();
    }
  };

  // 버퍼·텍스처 올리기, 셰이더 만들기
  const size = (a) => (a == null ? 0 : typeof a === 'number' ? 0 : a.byteLength ?? 0);
  const hook = (name, f) => {
    const o = gl[name].bind(gl);
    gl[name] = (...a) => {
      if (!P.on) return o(...a);
      const t = performance.now();
      const v = o(...a);
      f(acc(), performance.now() - t, a);
      return v;
    };
  };
  hook('bufferData', (c, ms, a) => { c.up += size(a[1]); c.upMs += ms; });
  hook('bufferSubData', (c, ms, a) => { c.up += a[4] ? a[4] * (a[2].BYTES_PER_ELEMENT || 1) : size(a[2]); c.upMs += ms; });
  for (const n of ['texImage2D', 'texSubImage2D', 'texSubImage3D', 'texImage3D']) hook(n, (c, ms) => { c.tex++; c.texMs += ms; });
  for (const n of ['compileShader', 'linkProgram', 'getProgramParameter', 'getProgramInfoLog', 'getShaderInfoLog', 'getActiveUniform', 'getActiveAttrib', 'getUniformLocation'])
    if (typeof gl[n] === 'function') hook(n, (c, ms) => { c.progMs += ms; });

  // 프레임 나누기
  const tick = engine.tick;
  let last = 0;
  engine.tick = function (dt) {
    if (!P.on) return tick.call(this, dt);
    const t = performance.now();
    P.cur = blank();
    P.cur.t = t;
    P.cur.dt = last ? t - last : 0;
    last = t;
    tick.call(this, dt);
    P.cur.cpu = performance.now() - t;
    P.cur.pos = [Math.round(ctx.player.actor.pos.x), Math.round(ctx.player.actor.pos.z)];
    P.frames.push(P.cur);
    P.cur = null;
  };
  P.start = () => {
    P.frames = [];
    P.gpu = { shadow: [], main: [], post: [] };
    last = 0;
    if (ctx.renderer.gpu) ctx.renderer.gpu.enabled = false;
    P.on = true;
  };
  P.stop = () => { P.on = false; if (ctx.renderer.gpu) ctx.renderer.gpu.enabled = true; };
  const pct = (a, p) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0);
  const f1 = (x) => Math.round(x * 10) / 10;
  P.report = (worst = 8) => {
    const fr = P.frames.slice(2);
    if (!fr.length) return 'no frames';
    const dts = fr.map((f) => f.dt).sort((a, b) => a - b);
    const cpus = fr.map((f) => f.cpu).sort((a, b) => a - b);
    const sum = {}, mx = {};
    for (const f of fr) for (const k in f.s) { sum[k] = (sum[k] || 0) + f.s[k]; mx[k] = Math.max(mx[k] || 0, f.s[k]); }
    const avg = Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, v / fr.length]).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => [k, `${f1(v)} (max ${f1(mx[k])})`]));
    const g = {};
    for (const k in P.gpu) { const a = P.gpu[k].slice().sort((x, y) => x - y); g[k] = `${f1(pct(a, 0.5))} (p95 ${f1(pct(a, 0.95))}, n ${a.length})`; }
    const total = dts.reduce((a, b) => a + b, 0);
    const last = fr[fr.length - 1];
    return {
      n: fr.length, sec: f1(total / 1000), fps: f1((fr.length * 1000) / total),
      dt: { p50: f1(pct(dts, 0.5)), p95: f1(pct(dts, 0.95)), p99: f1(pct(dts, 0.99)), max: f1(dts[dts.length - 1]) },
      hitch: { over33: dts.filter((d) => d > 33.4).length, over50: dts.filter((d) => d > 50).length, over100: dts.filter((d) => d > 100).length },
      cpu: { p50: f1(pct(cpus, 0.5)), p95: f1(pct(cpus, 0.95)), max: f1(cpus[cpus.length - 1]) },
      gpu: g, calls: last.calls, tris: last.tris, progs: r.info.programs?.length, quality: post?.scale ? `${post.quality}/${post.samples}x/${post.scale}` : post?.quality, px: `${r.domElement.width}x${r.domElement.height}`,
      upKBperFrame: f1(fr.reduce((a, f) => a + f.up, 0) / fr.length / 1024), upMs: f1(fr.reduce((a, f) => a + f.upMs, 0) / fr.length),
      avg,
      worst: fr.slice().sort((a, b) => Math.max(b.cpu, b.dt) - Math.max(a.cpu, a.dt)).slice(0, worst).map((f) => ({
        dt: f1(f.dt), cpu: f1(f.cpu), top: Object.entries(f.s).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} ${f1(v)}`).join(', '),
        prog: f.prog, progMs: f1(f.progMs), upKB: Math.round(f.up / 1024), upMs: f1(f.upMs), tex: f.tex, texMs: f1(f.texMs), geo: f.geo, pos: f.pos,
      })),
    };
  };
  return P;
}

/** 키를 누르고 있는 것처럼 (Input 이 window 의 keydown 을 들음) */
export const key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key: code, bubbles: true }));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
