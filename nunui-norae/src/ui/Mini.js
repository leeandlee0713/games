import { clamp, lerp } from '../engine/math.js';
import { PATHS } from '../play/Path.js';
import { env } from '../world/Env.js';
import { ROAD, land } from '../world/Land.js';
import { ink } from './Map.js';

/** 한 도트가 담는 거리(m). 걸을 때와 내달릴 때 */
const SCALE = [1.25, 4];
/** 등고선 사이의 높이(m) */
const LEVEL = [10, 50];
/** 그려 둔 땅을 기억하는 칸 수. 화면에 보이는 것보다 넉넉하다 */
const M = 128;
const KEY = (ix, iz) => (iz + 4096) * 8192 + ix + 4096;
const hex = (s) => (255 << 24) | (parseInt(s.slice(5, 7), 16) << 16) | (parseInt(s.slice(3, 5), 16) << 8) | parseInt(s.slice(1, 3), 16);
const [TREE, ROADS, PAPER, TRAIL, LOW, ROOF] = [1, 2, 3, 4, 5, 6];
const MARK = [0, '#86907c', '#6a604f', '#efe6d2', '#a8321f', '#c0ab88', '#8f6f50'].map((s) => s && hex(s));
const C = { ink: hex('#0a0d17'), paper: hex('#efeadd'), red: hex('#d8402a'), lit: hex('#ff7a58'), gold: hex('#f0bc5e'), fire: hex('#f08a30'), man: hex('#231d2b'), ally: hex('#2c60b4'), goat: hex('#8b5a2b'), ash: hex('#8d93a0'), glow: hex('#fff2c8'), warm: hex('#f4c871') };
const BLANK = hex('#30323a');
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
/** 작은 표시들. k 먹, r 빨강, p 종이, g 금빛, o 불빛, a 재 */
const SPRITE = {
  flag: ['kkk..', 'krrk.', 'krrrk', 'krrk.', 'kkk..', 'k....', 'k....'],
  fire: ['.o.', 'ogo', 'ooo'],
  spot: ['.k.', 'kpk', '.k.'],
  been: ['.k.', 'kak', '.k.'],
  away: ['kkk.', 'krrk', 'kkk.', 'k...', 'k...'],
};
const INK = { k: C.ink, r: C.red, p: C.paper, g: C.gold, o: C.fire, a: C.ash };

/** 길과 집과 나무가 어느 칸에 있는지 미리 적어 둔다 */
function marks(s, solids, trees) {
  const m = new Map();
  const put = (x, z, kind, w = 1) => {
    const ix = Math.floor(x / s);
    const iz = Math.floor(z / s);
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
      const k = KEY(ix + i, iz + j);
      if ((m.get(k) ?? 0) <= kind) m.set(k, kind);
    }
  };
  for (const [x, z] of trees) put(x, z, TREE);
  for (let i = 1; i < ROAD.length; i++) {
    const [ax, az] = ROAD[i - 1];
    const [bx, bz] = ROAD[i];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / s));
    for (let q = 0; q < n; q++) if (q % 3 !== 2) put(lerp(ax, bx, q / n), lerp(az, bz, q / n), ROADS);
  }
  for (const p of PATHS) for (let d = 0; d < p.L; d += s * 0.5) {
    const [x, z] = p.at(d);
    put(x, z, Math.floor(d / (s * 5)) % 5 === 4 ? PAPER : TRAIL, s < 3 ? 2 : 1);
  }
  const seen = new Set();
  for (const l of solids.boxes.values()) for (const b of l) {
    if (seen.has(b) || b.hw * b.hd < 0.4) continue;
    seen.add(b);
    const kind = b.eave - b.base > 1.2 && b.hw * b.hd > 1.5 ? ROOF : LOW;
    const R = Math.hypot(b.hw, b.hd);
    for (let z = b.z - R; z <= b.z + R; z += s * 0.5) for (let x = b.x - R; x <= b.x + R; x += s * 0.5) {
      const dx = x - b.x;
      const dz = z - b.z;
      if (Math.abs(dx * b.c - dz * b.s) <= b.hw && Math.abs(dx * b.s + dz * b.c) <= b.hd) put(x, z, kind);
    }
  }
  return m;
}

/**
 * 왼쪽 아래의 작은 지도. 산길 지도와 같은 종이와 먹으로, 서 있는 자리 둘레만 도트로 그린다.
 * 위쪽이 늘 북쪽이고, 내달리면 두 배 넓게 본다. 땅은 새로 드러난 칸만 칠한다.
 */
export class Mini {
  constructor(game, vistas, seen) {
    this.game = game;
    this.vistas = vistas;
    this.seen = seen;
    this.gates = PATHS.map((p) => p.pts[0]);
    this.tiles = SCALE.map((s, i) => ({ s, level: LEVEL[i], marks: marks(s, game.solids, game.scatter.solid), tag: new Int32Array(M * M).fill(-1), col: new Uint32Array(M * M) }));
    this.canvas = document.createElement('canvas');
    this.g = this.canvas.getContext('2d', { willReadFrequently: true });
    this.lut = [new Uint8Array(256), new Uint8Array(256), new Uint8Array(256)];
    this.dim = -1;
    /** 0 이면 걸을 때의 넓이, 1 이면 내달릴 때의 넓이 */
    this.mix = 0;
    this.hurry = 0;
    this.t = 1;
    this.rgb = [0, 0, 0];
    this.resize(46);
  }

  /** r 은 반지름 도트 수 */
  resize(r) {
    if (this.r === r) return;
    this.r = r;
    const D = r * 2 + 1;
    this.canvas.width = this.canvas.height = D;
    this.img = this.g.createImageData(D, D);
    this.px = new Uint32Array(this.img.data.buffer);
    const list = [];
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const d = Math.hypot(i, j);
      if (d < r - 2.2) list.push([d, i, j]);
      else if (d < r + 0.4) this.px[(j + r) * D + i + r] = d >= r - 0.6 || d < r - 1.4 ? C.ink : C.paper;
    }
    // 가운데부터 칠해 먹이 번지듯 퍼진다
    list.sort((a, b) => a[0] - b[0]);
    this.di = Int16Array.from(list, (q) => q[1]);
    this.dj = Int16Array.from(list, (q) => q[2]);
    this.at = Int32Array.from(list, (q) => (q[2] + r) * D + q[1] + r);
    this.far = Float32Array.from(list, (q) => q[0]);
    this.shade(this.dim);
  }

  /** 밤에는 지도도 어둑해진다 */
  shade(n) {
    this.dim = n;
    const [r, g, b] = this.lut;
    for (let i = 0; i < 256; i++) {
      r[i] = i * lerp(1, 0.5, n);
      g[i] = i * lerp(1, 0.56, n);
      b[i] = i * lerp(1, 0.74, n);
    }
  }

  ground(T, ix, iz, k, key) {
    T.tag[k] = key;
    const mark = T.marks.get(key);
    if (mark) {
      T.col[k] = MARK[mark];
      return;
    }
    const { s, level } = T;
    const x = (ix + 0.5) * s;
    const z = (iz + 0.5) * s;
    const y = land.base(x, z);
    const a = land.base(x + s, z);
    const b = land.base(x, z + s);
    const h = Math.floor(y / level);
    const cut = (h !== Math.floor(a / level) || h !== Math.floor(b / level)) && Math.abs(a - y) + Math.abs(b - y) < level * 0.4;
    // 기울기는 조금 넓게 재어 잔굴곡에 먹이 튀지 않게 하고, 먹도 산길 지도보다 묽게 쓴다
    const c = ink(x, z, y, (land.base(x + 7, z) - land.base(x - 7, z)) / 14, (land.base(x, z + 7) - land.base(x, z - 7)) / 14, cut, ix, iz, this.rgb);
    const soft = (v, to) => v + (to - v) * 0.3;
    T.col[k] = (255 << 24) | (soft(c[2], 190) << 16) | (soft(c[1], 208) << 8) | soft(c[0], 218);
  }

  stamp(name, x, y) {
    const s = SPRITE[name];
    const { r, px } = this;
    const D = r * 2 + 1;
    for (let j = 0; j < s.length; j++) for (let i = 0; i < s[j].length; i++) {
      const c = INK[s[j][i]];
      if (!c) continue;
      const u = x + i;
      const v = y + j;
      if (Math.hypot(u, v) < r - 2.2) px[(v + r) * D + u + r] = c;
    }
  }

  dot(x, y, w, c) {
    const { r, px } = this;
    const D = r * 2 + 1;
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) if (Math.hypot(x + i, y + j) < r - 2.2) px[(y + j + r) * D + x + i + r] = c;
  }

  /** 몸이 향한 쪽을 가리키는 화살촉 */
  arrow(yaw) {
    const { r, px } = this;
    const D = r * 2 + 1;
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    for (let j = -8; j <= 8; j++) for (let i = -8; i <= 8; i++) {
      // u 는 옆, v 는 앞. 앞은 뾰족하고 뒤는 가운데가 팬다
      const u = i * c - j * s;
      const v = -(i * s + j * c);
      const w = Math.abs(u);
      const tip = 6.2 - v - w * 2.35;
      const tail = v + 4.6 - (3.6 - w) * 0.62;
      if (tip > 0 && tail > 0) px[(j + r) * D + i + r] = u < 0 ? C.lit : C.red;
      else if (tip > -3.1 && tail > -1.35 && w < 5.4) px[(j + r) * D + i + r] = C.ink;
    }
  }

  frame(dt, size) {
    if (!size) return;
    this.resize(size);
    const { game } = this;
    const { pl, rig } = game;
    this.hurry = game.runs.cur || pl.speed > 22 ? 1.4 : Math.max(0, this.hurry - dt);
    this.t += dt;
    if (this.t < 1 / 31) return;
    const step = Math.min(this.t, 0.1);
    this.t = 0;
    const night = Math.round(env.night * 12) / 12;
    if (night !== this.dim) this.shade(night);

    const want = this.hurry > 0 ? 1 : 0;
    const { p } = pl;
    const { di, dj, at, far, px, tiles, r } = this;
    const [R, G, B] = this.lut;
    const n = at.length;
    const from = tiles.map((T) => [Math.floor(p.x / T.s), Math.floor(p.z / T.s)]);

    // 새로 드러난 칸을 칠한다. 한꺼번에 많이 드러나면 몇 장면에 나누어 가운데부터 칠한다
    let left = 2600;
    let miss = 0;
    const T = tiles[want];
    const [cx, cz] = from[want];
    for (let q = 0; q < n; q++) {
      const ix = cx + di[q];
      const iz = cz + dj[q];
      const k = ((iz & (M - 1)) << 7) | (ix & (M - 1));
      const key = KEY(ix, iz);
      if (T.tag[k] === key) continue;
      if (left > 0) {
        left--;
        this.ground(T, ix, iz, k, key);
      } else miss++;
    }
    // 넓이를 바꿀 때는 도트가 하나씩 갈아 끼워진다
    if (!miss) this.mix = clamp(this.mix + Math.sign(want - this.mix) * step * 3.2);
    const lens = -rig.yaw;
    const fx = Math.sin(lens);
    const fz = -Math.cos(lens);
    const wide = Math.cos(((rig.fov * 0.62) * Math.PI) / 180);
    const mix = this.mix * 16;
    for (let q = 0; q < n; q++) {
      const i = di[q];
      const j = dj[q];
      const o = BAYER[((j & 3) << 2) | (i & 3)];
      const w = o < mix ? 1 : 0;
      const S = tiles[w];
      const ix = from[w][0] + i;
      const iz = from[w][1] + j;
      const k = ((iz & (M - 1)) << 7) | (ix & (M - 1));
      let c = S.tag[k] === KEY(ix, iz) ? S.col[k] : BLANK;
      // 눈이 보고 있는 쪽을 환하게 밝힌다
      const d = far[q];
      if (d > 3 && d < 27 && i * fx + j * fz > d * wide && o < 11 * (1 - d / 27)) c = (c & 255) > 170 ? C.warm : C.glow;
      px[at[q]] = (255 << 24) | (B[(c >> 16) & 255] << 16) | (G[(c >> 8) & 255] << 8) | R[c & 255];
    }

    const s = SCALE[this.mix > 0.5 ? 1 : 0];
    const X = (x) => Math.floor(x / s) - Math.floor(p.x / s);
    const Z = (z) => Math.floor(z / s) - Math.floor(p.z / s);
    const near = (x, z) => Math.hypot(x - p.x, z - p.z) < r * s;
    for (const v of this.vistas) if (near(v.x, v.z)) this.stamp(this.seen.has(v.id) ? 'been' : 'spot', X(v.x) - 1, Z(v.z) - 1);
    const f = this.game.village.fires.find((q) => q.wide);
    if (f && near(f.x, f.z)) this.stamp('fire', X(f.x) - 1, Z(f.z) - 1);
    for (const a of game.herd.list) if (near(a.p.x, a.p.z)) this.dot(X(a.p.x), Z(a.p.z), 2, C.goat);
    for (const m of game.people.list) if (!m.gone && near(m.p.x, m.p.z)) this.dot(X(m.p.x), Z(m.p.z), s < 3 ? 2 : 1, m === game.people.focus ? C.gold : m.ally ? C.ally : C.man);
    // 절벽길 들머리. 멀리 있으면 테두리에 어느 쪽인지 찍는다
    for (const [x, z] of this.gates) {
      const dx = x - p.x;
      const dz = z - p.z;
      const d = Math.hypot(dx, dz) || 1;
      if (d < (r - 6) * s) this.stamp('flag', X(x), Z(z) - 6);
      else if (!game.runs.cur && d < 1900) this.stamp('away', Math.round((dx / d) * (r - 7)) - 1, Math.round((dz / d) * (r - 7)) - 2);
    }
    this.arrow(pl.yaw);
    this.g.putImageData(this.img, 0, 0);
  }
}
