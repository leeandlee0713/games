/** 놀이에 담긴 인물과 산양을 블렌더가 읽을 꼴로 꺼낸다. tools/blender/save.py 가 이어받아 models/*.blend 를 만든다 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import * as THREE from 'three';
import { MESH, META } from '../src/assets/cast.js';
import { assemble, recipe } from '../src/cast/dress.js';
import { Bones } from '../src/cast/Figure.js';
import { cast } from '../src/cast/load.js';
import { unpack } from '../src/cast/unpack.js';
import * as list from '../src/game/cast.js';

const out = new URL('../.dev/bl/', import.meta.url);
THREE.ColorManagement.enabled = false;
cast.raw = await unpack(inflateRawSync(Buffer.from(MESH, 'base64')), META.kinds, META.bytes, META.mo);
const shapes = META.mo.names;
const table = new Int16Array(cast.raw.buffer, META.mo.at, META.mo.w * shapes.length * META.mo.h * 4);
const all = Object.values(list).filter((v) => Array.isArray(v) && v[0]?.name && v[0]?.face).flat();
const want = (process.argv[2] ?? '막소홍,달래,벽노,한설,구철,순이 할멈,장대,적운,남궁휘,당소교').split(',');

const bin = [];
let at = 0;
const put = (a) => {
  const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength);
  bin.push(b);
  at += b.length;
  return at - b.length;
};
const head = [];
const bones = (s) => {
  const b = new Bones(s);
  return { names: s.names, parent: s.parent, at: Array.from(b.bp), turn: Array.from(b.bR) };
};
/** 표정과 입모양마다 움직이는 점과 그 거리. M 은 이 머리가 쓰는 표의 자리 */
const moves = (S, [from]) => {
  const at = [], to = [];
  for (let i = 0; i < S.length / 4; i++) {
    const r = S[i * 4 + 3];
    if (!r) continue;
    at.push(i);
    shapes.forEach((_, j) => {
      const o = ((from + Math.abs(r) - 1) * shapes.length + j) * 4;
      to.push(table[o] * Math.sign(r), table[o + 1], table[o + 2]);
    });
  }
  return [Uint32Array.from(at), Int16Array.from(to)];
};
const add = (o, g, lo, sz, M) => {
  const m = { ...o, n: g.aP.length / 4, t: g.I.length / 3, lo, sz };
  if (M) {
    const [at, to] = moves(g.aS, M);
    Object.assign(m, { shapes, moved: at.length, moAt: put(at), moTo: put(to) });
  }
  for (const k of ['aP', 'aN', 'aU', 'aB', 'aW', 'aX', 'aS']) if (g[k]) m[k] = put(g[k].slice());
  m.I = put(Uint32Array.from(g.I));
  head.push(m);
};

for (const kind of ['hero', 'buck', 'doe']) {
  const K = META.kinds[kind], m = K.parts.a, b = cast.raw.buffer;
  const g = { aP: new Uint16Array(b, m.P, m.n * 4), aN: new Int16Array(b, m.N, m.n * 4), aU: new Uint16Array(b, m.U, m.n * 2), aB: new Uint8Array(b, m.B, m.n * 4), aW: new Uint8Array(b, m.W, m.n * 4), aX: new Uint8Array(b, m.X, m.n * 4), I: new Uint16Array(b, m.I, m.t * 3) };
  if (m.S !== undefined) g.aS = new Int16Array(b, m.S, m.n * 4);
  add({ file: kind === 'hero' ? '주인공' : '산양', name: { hero: '전령', buck: '숫산양', doe: '암산양' }[kind], sheet: K.alb, skel: bones(K.skel), pal: K.pal ?? null, size: 1 }, g, m.lo, m.sz, m.M);
}
for (const name of want) {
  const i = all.findIndex((d) => d.name === name);
  if (i < 0) throw new Error(`${name}: 배역에 없는 이름`);
  const r = recipe(all[i], i);
  const { geo, lo, sz } = assemble(r, 'a', Bones);
  const g = Object.fromEntries(Object.entries(geo.attributes).map(([k, v]) => [k, v.array]));
  add({ file: '마을사람', name, sheet: META.kinds.folk.alb, skel: bones(META.kinds.folk.forms[r.form]), pal: r.pal.map((c) => [c.x, c.y, c.z]), size: r.scale }, { ...g, I: geo.index.array }, lo, sz, META.kinds.folk.parts[`${r.head}/a`].M);
}
mkdirSync(out, { recursive: true });
writeFileSync(new URL('models.bin', out), Buffer.concat(bin));
writeFileSync(new URL('models.json', out), JSON.stringify(head));
console.log(head.map((h) => `${h.name} ${h.t}`).join(', '), '|', (at / 1e6).toFixed(1), 'MB');
