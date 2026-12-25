import * as THREE from 'three';
import { Mold } from '../art/Kit.js';
import { Paint, furry, mul, plain } from '../art/Wardrobe.js';
import { Sculpt } from '../art/Sculpt.js';
import { shade as depth, solid } from '../art/Solid.js';
import { DITHER, ENV, HASH } from '../engine/glsl.js';
import { TAU, clamp, lerp, rng, smooth, tileNoise } from '../engine/math.js';
import { env } from './Env.js';
import { CALM, COURSES, HALF, LAKE, land } from './Land.js';

const CELL = 16;
const M = (HALF * 2) / CELL;
const REACH = 340;
const SHAPES = 5;
const PEB = 44;
const PCELL = 2;
const FIR3D = 118;

/** 절벽길 한가운데에서 떨어진 거리를 길 반폭으로 나눈 값. 길 위는 0, 가장자리는 1 */
const lanes = (() => {
  const S = 64;
  const K = (HALF * 2) / S;
  const grid = new Map();
  for (const c of COURSES) for (let i = 0; i < c.pts.length - 1; i++) {
    const [x, z] = c.pts[i];
    const a = Math.floor((x + HALF) / S);
    const b = Math.floor((z + HALF) / S);
    for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) {
      const k = (b + q) * K + a + p;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push([c.pts[i], c.pts[i + 1]]);
    }
  }
  return (x, z) => {
    const l = grid.get(Math.floor((z + HALF) / S) * K + Math.floor((x + HALF) / S));
    if (!l) return 9;
    let best = 9;
    for (const [a, b] of l) {
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1));
      const d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) / lerp(a[2], b[2], t);
      if (d < best) best = d;
    }
    return best;
  };
})();

const slopeAt = (x, z) => Math.hypot(land.base(x + 2.5, z) - land.base(x - 2.5, z), land.base(x, z + 2.5) - land.base(x, z - 2.5)) / 5;
const inCalm = (x, z, k) => Math.hypot((x - CALM[0]) / CALM[2], (z - CALM[1]) / CALM[3]) < k;

/** 모난 돌덩이 하나. 둥근 공을 여러 방향에서 깎아 낸다 */
function stone(seed, detail, cuts) {
  const r = rng(seed);
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  const planes = Array.from({ length: cuts }, () => {
    const a = r() * TAU;
    const y = r() * 1.5 - 0.5;
    const s = Math.sqrt(Math.max(0, 1 - y * y));
    return [Math.cos(a) * s, y, Math.sin(a) * s, 0.5 + r() * 0.34];
  });
  const sx = 0.86 + r() * 0.4;
  const sz = 0.8 + r() * 0.3;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i);
    let y = p.getY(i);
    let z = p.getZ(i);
    for (const [a, b, c, d] of planes) {
      const o = x * a + y * b + z * c - d;
      if (o > 0) {
        x -= a * o;
        y -= b * o;
        z -= c * o;
      }
    }
    p.setXYZ(i, x * sx, y, z * sz);
  }
  g.computeVertexNormals();
  g.deleteAttribute('uv');
  return g;
}

function instanced(g, n) {
  const o = new THREE.InstancedBufferGeometry();
  o.setAttribute('position', g.attributes.position);
  o.setAttribute('normal', g.attributes.normal);
  if (g.index) o.setIndex(g.index);
  const I = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const K = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
  o.setAttribute('aI', I);
  o.setAttribute('aK', K);
  o.instanceCount = 0;
  return { g: o, I, K };
}

const ROCK_V = (depthOnly) => /* glsl */ `
attribute vec4 aI;
attribute vec4 aK;
uniform float uFar;
uniform vec3 uEyeR;
varying vec3 vW;
varying vec3 vN;
varying vec3 vO;
varying float vTone;
void main() {
  float c = cos(aK.x), s = sin(aK.x);
  float r = aI.w * clamp((uFar - distance(aI.xyz, uEyeR)) / (uFar * 0.12), 0.0, 1.0);
  vec3 p = vec3(position.x * c + position.z * s, position.y * aK.y, position.z * c - position.x * s);
  vec3 n = normalize(vec3(normal.x * c + normal.z * s, normal.y / aK.y, normal.z * c - normal.x * s));
  vW = aI.xyz + p * r;
  vN = n;
  vO = p;
  vTone = aK.z;
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
}`;

const ROCK_F = /* glsl */ `
${DITHER}
${HASH}
${ENV}
uniform highp sampler2DArray tTile;
varying vec3 vW;
varying vec3 vN;
varying vec3 vO;
varying float vTone;
void main() {
  vec3 dX = dFdx(vW), dY = dFdy(vW);
  vec3 V = uEye - vW;
  float dist = length(V);
  vec3 N = normalize(vN);
  vec3 A = abs(N);
  float top = step(0.7, A.y);
  float pick = step(A.x, A.z);
  vec2 q = top > 0.5 ? vW.xz : mix(vW.zy, vW.xy, pick);
  vec2 qx = top > 0.5 ? dX.xz : mix(dX.zy, dX.xy, pick);
  vec2 qy = top > 0.5 ? dY.xz : mix(dY.zy, dY.xy, pick);
  vec4 a = textureGrad(tTile, vec3(q / 3.3, 1.0 + top), qx / 3.3, qy / 3.3);
  vec4 b = textureGrad(tTile, vec3(q / 13.0, 1.0 + top), qx / 13.0, qy / 13.0);
  vec2 g = (a.rg * 2.0 - 1.0) * 0.7 + (b.rg * 2.0 - 1.0) * 0.5;
  vec3 Nr = normalize(N + (top > 0.5 ? vec3(g.x, 0.0, g.y) : mix(vec3(0.0, g.y, g.x), vec3(g.x, g.y, 0.0), pick)));
  vec3 rock = mix(vec3(0.040, 0.046, 0.062), vec3(0.108, 0.116, 0.142), clamp(vTone * 0.8 + b.b * 0.5 - 0.1, 0.0, 1.0)) * (0.42 + 0.95 * a.b);
  rock *= mix(1.0, 0.4 + 0.9 * smoothstep(0.18, 0.5, a.a), 0.7);
  float snow = smoothstep(0.42, 0.66, N.y + (a.a - 0.5) * 0.5 + (b.a - 0.5) * 0.3 + (0.5 - vTone) * 0.16);
  // 밑동에는 눈이 몰려 있다
  snow = max(snow, smoothstep(-0.02, -0.22, vO.y + (a.a - 0.5) * 0.25));
  vec3 al = mix(rock, vec3(0.80, 0.86, 0.95) * (0.84 + 0.2 * a.b), snow);
  float vis = sunHill(vW + N * 0.5) * sunCloud(vW) * sunMan(vW + N * 0.12);
  float ao = 0.55 + 0.45 * smoothstep(-0.25, 0.5, vO.y);
  vec3 M = mix(Nr, N, snow);
  vec3 c = al * (uLCol * max(dot(M, uLDir), 0.0) * vis + ambient(M) * ao + uLCol * vec3(0.05, 0.042, 0.038) * max(uLDir.y + 0.1, 0.0) * (1.0 - N.y) + lamps(vW, M));
  gl_FragColor = vec4(c, dist);
}`;

const FIR_V = /* glsl */ `
${ENV}
attribute vec4 aT;
attribute float aS;
varying vec2 vT;
varying vec3 vR;
varying vec3 vB;
varying float vVis;
varying float vD;
varying float vS;
varying float vY;
void main() {
  vec3 to = uEye - aT.xyz;
  vD = length(to);
  vec3 b = normalize(vec3(to.x, 0.0, to.z));
  vec3 r = vec3(b.z, 0.0, -b.x);
  vec3 w = aT.xyz + (r * position.x * 0.36 + vec3(0.0, position.y, 0.0)) * aT.w;
  w.xz += vec2(0.62, 0.34) * position.y * position.y * sin(uTime * 1.3 + aT.x * 0.21) * 0.05;
  vT = vec2(position.x * 0.5 + 0.5, position.y);
  if (fract(aS * 7.0) > 0.5) vT.x = 1.0 - vT.x;
  vR = r;
  vB = b;
  vS = aS;
  vY = w.y;
  vec3 m = aT.xyz + vec3(0.0, aT.w * 0.55, 0.0);
  vVis = sunHill(m) * sunCloud(m);
  gl_Position = vD < ${(FIR3D - 8).toFixed(1)} ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

const FIR_F = /* glsl */ `
${ENV}
uniform highp sampler2DArray tKit;
uniform vec4 uReg;
uniform float uLay;
varying vec2 vT;
varying vec3 vR;
varying vec3 vB;
varying float vVis;
varying float vD;
varying float vS;
varying float vY;
void main() {
  vec4 t = textureLod(tKit, vec3((uReg.xy + clamp(vT, 0.01, 0.99) * uReg.zw) / 128.0, uLay), vD > 330.0 ? 1.0 : 0.0);
  if (t.a < 0.42) discard;
  float x = (vT.x * 2.0 - 1.0) * 0.9;
  vec3 N = normalize(vR * x + vB * sqrt(1.0 - x * x) * 0.8 + vec3(0.0, 0.42, 0.0));
  vec3 al = pow(t.rgb, vec3(2.2)) * (0.8 + 0.4 * vS);
  vec3 c = al * (uLCol * max(dot(N, uLDir), 0.0) * vVis + ambient(N) * (0.45 + 0.55 * vT.y));
  gl_FragColor = vec4(c, vD);
}`;

/** 바위와 자갈과 나무. 자리는 처음에 모두 정해 두고, 보는 사람 둘레만 골라 그린다 */
export class Scatter {
  constructor(gl, shade, tiles, kit) {
    this.shade = shade;
    this.kit = kit;
    this.solid = [];
    this.uFar = { value: REACH };
    this.uEyeR = { value: new THREE.Vector3() };
    this.group = new THREE.Group();
    this.shadows = new THREE.Group();
    this.last = new THREE.Vector3(1e9, 0, 0);
    this.lastP = null;
    this.paint();
    this.rocks(tiles);
    this.pebbles(tiles);
    this.firs();
    this.pines();
    shade.tCast.needsUpdate = true;
  }

  paint() {
    const { kit } = this;
    // 전나무 한 그루. 층층이 처진 가지마다 눈을 얹는다
    const fir = (seed) => {
      const p = new Paint(64, 64, seed);
      const { r } = p;
      p.rect(30, 52, 4, 12, '#2a2019');
      const n = 9;
      for (let k = 0; k < n; k++) {
        const t = k / (n - 1);
        const y0 = 3 + t * 44;
        const w = 4 + t * 25 + (r() - 0.5) * 3;
        const h = 9 + t * 4;
        for (let x = -w; x <= w; x++) {
          const u = Math.abs(x) / w;
          const yb = y0 + h * (0.42 + u * 0.75) + (r() - 0.5) * 3.4;
          const yt = y0 + h * u * 0.72;
          for (let y = Math.floor(yt); y < yb; y++) {
            const v = (y - yt) / Math.max(1, yb - yt);
            const snow = v < 0.34 + (r() - 0.5) * 0.34 && r() > 0.16;
            const g = 0.75 + r() * 0.6;
            p.rect(Math.round(32 + x), y, 1, 1, snow ? [205 * (0.86 + r() * 0.16), 218 * (0.9 + r() * 0.12), 236] : [27 * g, 47 * g, 44 * g]);
          }
        }
      }
      return p;
    };
    const clear = (p, f) => {
      // 그린 자리만 남기고 나머지는 비운다
      const im = p.x.getImageData(0, 0, p.w, p.h);
      for (let i = 0; i < p.w * p.h; i++) if (f(i % p.w, Math.floor(i / p.w), im.data, i * 4)) im.data[i * 4 + 3] = 0;
      p.x.putImageData(im, 0, 0);
      return p;
    };
    kit.add('firA', fir(301));
    kit.add('firB', fir(302));
    const skirt = furry(303, '#22392f', '#3c5a48');
    clear(skirt, (x, y) => y > 40 + Math.sin(x * 0.9) * 5 + ((x * 7919) % 13) + (x % 5) * 1.6);
    kit.add('needle', skirt);
    const pad = furry(304, '#26402f', '#4b6b4c');
    clear(pad, (x, y) => y > 46 + ((x * 104729) % 17) || (x * 31 + y * 57) % 23 === 0);
    kit.add('pine', pad);
    kit.add('barkF', plain(305, '#3a2d24', 0.6, 1.3, ['#241b15', '#57473a']));
    const bark = new Paint(64, 64, 306);
    bark.fill('#6a4232').grime(0.55, 1.25, 7, 306);
    for (let i = 0; i < 60; i++) {
      const x = bark.r() * 64;
      const y = bark.r() * 64;
      bark.line(x, y, x + (bark.r() - 0.5) * 5, y + 5 + bark.r() * 7, '#2d1b15', 0.8, 1);
    }
    kit.add('barkP', bark.quant(24));
  }

  rocks(tiles) {
    const r = rng(505);
    const noise = tileNoise(71);
    const start = new Int32Array(M * M + 1);
    const d = [];
    for (let b = 0, i = 0; b < M; b++) for (let a = 0; a < M; a++, i++) {
      start[i] = d.length / 8;
      for (let k = 0; k < 2; k++) {
        const x = -HALF + (a + r()) * CELL;
        const z = -HALF + (b + r()) * CELL;
        const roll = r();
        const size = r();
        const yaw = r() * TAU;
        const flat = r();
        const tone = r();
        if (Math.abs(x) > HALF - 40 || Math.abs(z) > HALF - 40) continue;
        if (Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.r + 14 || inCalm(x, z, 0.92)) continue;
        const lane = lanes(x, z);
        const s = slopeAt(x, z);
        const field = noise.fbm(x / 210, z / 210, 3, 64) + 0.5;
        let p = smooth(0.12, 0.5, s) * smooth(1.9, 1.15, s) * lerp(0.1, 0.62, smooth(0.35, 0.75, field));
        let rad = 0.7 + size ** 5 * 5.2;
        if (lane < 1.5) {
          if (lane < 0.34) continue;
          // 길섶의 바위가 스쳐 지나야 빠르게 느껴진다
          p = 0.42;
          rad = lane < 0.75 ? 0.45 + size * 0.75 : 0.7 + size * size * 2.4;
        }
        if (roll > p) continue;
        const h = rad * (0.62 + flat * 0.62);
        d.push(x, land.height(x, z) - rad * 0.2, z, rad, yaw, h / rad, tone, Math.floor(r() * SHAPES));
      }
    }
    start[M * M] = d.length / 8;
    this.rk = new Float32Array(d);
    this.rs = start;
    this.rockMat = new THREE.ShaderMaterial({ vertexShader: ROCK_V(false), fragmentShader: ROCK_F, uniforms: { ...env.uniforms, tTile: { value: tiles }, uFar: this.uFar, uEyeR: this.uEyeR } });
    const dm = new THREE.ShaderMaterial({ vertexShader: ROCK_V(true), fragmentShader: 'void main() { gl_FragColor = vec4(gl_FragCoord.z, 0.0, 0.0, 1.0); }', uniforms: { uFar: this.uFar, uEyeR: this.uEyeR } });
    this.sets = Array.from({ length: SHAPES }, (_, i) => {
      const s = instanced(stone(900 + i * 7, 2, 9), 900);
      const m = new THREE.Mesh(s.g, this.rockMat);
      m.frustumCulled = false;
      const q = new THREE.Mesh(s.g, dm);
      q.frustumCulled = false;
      this.group.add(m);
      this.shadows.add(q);
      return s;
    });
  }

  pebbles(tiles) {
    this.pb = instanced(stone(77, 0, 5), PEB * PEB);
    this.pb.g.instanceCount = PEB * PEB;
    const m = new THREE.Mesh(this.pb.g, new THREE.ShaderMaterial({ vertexShader: ROCK_V(false), fragmentShader: ROCK_F, uniforms: { ...env.uniforms, tTile: { value: tiles }, uFar: { value: (PEB * PCELL) / 2 - 1 }, uEyeR: this.uEyeR } }));
    m.frustumCulled = false;
    this.group.add(m);
  }

  /** 자갈은 칸을 돌려쓴다. 새로 들어온 줄만 다시 정한다 */
  pebble(i, j) {
    const o = ((((j % PEB) + PEB) % PEB) * PEB + (((i % PEB) + PEB) % PEB)) * 4;
    const h = (n) => {
      const s = Math.sin(i * 127.1 + j * 311.7 + n * 74.7) * 43758.5453;
      return s - Math.floor(s);
    };
    const I = this.pb.I.array;
    const x = (i + h(1)) * PCELL;
    const z = (j + h(2)) * PCELL;
    I[o + 3] = 0;
    if (Math.abs(x) > HALF - 20 || Math.abs(z) > HALF - 20) return;
    if (Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.r + 6) return;
    const s = slopeAt(x, z);
    const calm = inCalm(x, z, 0.95);
    if (h(3) > (calm ? 0.05 : 0.1 + 0.46 * smooth(0.25, 1.1, s))) return;
    I[o] = x;
    I[o + 1] = land.height(x, z) + 0.01;
    I[o + 2] = z;
    I[o + 3] = 0.05 + h(4) ** 3 * 0.34;
    this.pb.K.array.set([h(5) * TAU, 0.6 + h(6) * 0.5, h(7), 0], o);
  }

  firs() {
    const r = rng(606);
    const noise = tileNoise(81);
    const at = [];
    const cast = this.shade.cast;
    const C = 9;
    const n = Math.floor((HALF * 2 - 60) / C);
    this.fg = new Map();
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
      const x = -HALF + 30 + (a + r()) * C;
      const z = -HALF + 30 + (b + r()) * C;
      const q = r();
      const e = r();
      const seed = r();
      const h0 = land.inner[Math.round((z + HALF) / 2) * 2049 + Math.round((x + HALF) / 2)];
      if (h0 > 760) continue;
      const wood = noise.fbm(x / 260, z / 260, 3, 64) + 0.5;
      if (q > smooth(740, 420, h0) * smooth(0.36, 0.62, wood) * 0.62) continue;
      const s = slopeAt(x, z);
      if (s > 0.9) continue;
      if (Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.r + 16) continue;
      const l = lanes(x, z);
      if (l < 0.72 || (l < 1.1 && q > 0.2)) continue;
      const h = lerp(6, 15, e * e * 0.7 + 0.3 * smooth(700, 250, h0));
      const y = land.height(x, z) - 0.3;
      const i = at.length / 5;
      at.push(x, y, z, h, seed);
      const k = `${Math.floor(x / 32)},${Math.floor(z / 32)}`;
      if (!this.fg.has(k)) this.fg.set(k, []);
      this.fg.get(k).push(i);
      this.throwShadow(cast, x, z, h * 0.82, 1);
      this.solid.push([x, z, 0.32 + h * 0.012, y + h * 0.7, 1]);
    }
    this.ft = new Float32Array(at);
    const N = at.length / 5;
    this.firN = N;
    const T = new Float32Array(N * 4);
    const S = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      T.set(at.slice(i * 5, i * 5 + 4), i * 4);
      S[i] = at[i * 5 + 4];
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aT', new THREE.InstancedBufferAttribute(T, 4));
    g.setAttribute('aS', new THREE.InstancedBufferAttribute(S, 1));
    g.instanceCount = N;
    const k = this.kit.map.firA;
    this.sprites = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: FIR_V, fragmentShader: FIR_F, side: THREE.DoubleSide, uniforms: { ...env.uniforms, tKit: this.kit.uniform, uReg: { value: new THREE.Vector4(k.x, k.y, k.w, k.h) }, uLay: { value: k.layer } } }));
    this.sprites.frustumCulled = false;
    this.group.add(this.sprites);

    // 가까운 나무는 가지 층을 하나하나 깎는다. 키를 1로 두고 크기를 곱한다
    const mo = new Mold();
    const b = new Sculpt(61);
    b.loft(this.kit.map.barkF, [[-0.06, 0.05, 0.05], [0.3, 0.038, 0.038], [0.86, 0.012, 0.012]], { n: 5 });
    mo.pour(b, { snow: 0 });
    for (let t = 0; t < 7; t++) {
      const u = t / 6;
      const s = new Sculpt(70 + t);
      const w = lerp(0.6, 0.12, u ** 0.85);
      const y = lerp(0.12, 0.84, u);
      const h = lerp(0.24, 0.17, u);
      s.loft(this.kit.map.needle, [[y - h * 0.42, w * 1.02, w * 1.02], [y + h * 0.1, w * 0.62, w * 0.62], [y + h, 0.012, 0.012]], { n: 8, k: 1, jit: 0.014, ur: 3, v0: 0.02, v1: 1, vary: 0.4, a0: t * 21, a1: t * 21 + 360 });
      // 눈은 가지 한가운데에 얹히고, 처진 끝과 줄기 쪽 그늘에는 잎이 드러난다
      const load = lerp(0.72, 1, u);
      mo.pour(s, {
        snow: (x, _, z) => {
          const q = Math.hypot(x, z) / w;
          const heap = 0.84 + 0.24 * Math.sin(Math.atan2(z, x) * 3 + t * 2.1);
          return q > 0.85 ? lerp(0.3, 0.86, u) * heap : q > 0.3 ? load * (heap + 0.14) : lerp(0.14, 0.7, u);
        },
        sway: () => 0.1 + u * 0.24,
      });
    }
    this.fir3 = this.trees(mo, 420);
  }

  /** 뼈대 하나를 여러 자리에 찍는다 */
  trees(mold, max) {
    const g = mold.geometry();
    const o = new THREE.InstancedBufferGeometry();
    for (const k of ['position', 'aNor', 'uv', 'aReg', 'aExt']) o.setAttribute(k, g.attributes[k]);
    o.setIndex(g.index);
    const I = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    const K = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    o.setAttribute('aI', I);
    o.setAttribute('aK', K);
    o.instanceCount = 0;
    const m = new THREE.Mesh(o, solid(this.kit, { inst: true, both: true, snap: false }));
    m.frustumCulled = false;
    const q = new THREE.Mesh(o, depth(this.kit, null, true));
    q.frustumCulled = false;
    this.group.add(m);
    this.shadows.add(q);
    return { g: o, I, K };
  }

  pines() {
    const { map } = this.kit;
    const r = rng(707);
    const at = [];
    // 손으로 고른 자리. 마을 어귀와 벼랑 끝
    const own = [[168, -120, 5.6, 2.9], [238, -112, 7.4, 3.4], [66, -150, 6.4, 3.8], [330, -170, 6.8, 2.6], [128, -258, 7.6, 0.6], [350, -290, 6.2, 1.2], [446, -214, 6.6, 2.4], [250, -300, 7.2, 0.4]];
    for (const [x, z, h, yaw] of own) at.push([x, z, h, yaw]);
    let guard = 0;
    while (at.length < 230 && guard++ < 60000) {
      const x = (r() - 0.5) * (HALF * 2 - 300);
      const z = (r() - 0.5) * (HALF * 2 - 300);
      const h = land.base(x, z);
      const e = r();
      const t = r();
      if (h < 560 || h > 1290 || inCalm(x, z, 0.9)) continue;
      const s = slopeAt(x, z);
      if (s < 0.55 || s > 1.7 || lanes(x, z) < 1.05) continue;
      if (at.some(([a, b]) => (a - x) ** 2 + (b - z) ** 2 < 28 * 28)) continue;
      const gx = land.base(x + 3, z) - land.base(x - 3, z);
      const gz = land.base(x, z + 3) - land.base(x, z - 3);
      // 가지는 벼랑 바깥으로 뻗는다
      at.push([x, z, lerp(4.2, 8.4, e), Math.atan2(-gx, -gz) + (t - 0.5) * 0.8]);
    }
    const mo = new Mold();
    const b = new Sculpt(63);
    const spine = [[0, -0.12, 0], [0.012, 0.2, 0.05], [-0.03, 0.42, 0.17], [0.03, 0.6, 0.23], [0.01, 0.8, 0.4], [0.0, 0.93, 0.5]];
    const rad = [0.052, 0.045, 0.037, 0.029, 0.02, 0.012];
    for (let i = 0; i < spine.length - 1; i++) b.tube(map.barkP, spine[i], spine[i + 1], rad[i], 6, { r1: rad[i + 1], vs: 0.35 });
    const arms = [[2, [0.3, 0.5, 0.06]], [3, [-0.33, 0.66, 0.2]], [3, [0.2, 0.74, -0.1]], [4, [0.25, 0.86, 0.62]], [1, [-0.2, 0.36, 0.36]]];
    for (const [i, e] of arms) b.tube(map.barkP, spine[i], e, rad[i] * 0.5, 5, { r1: 0.008, vs: 0.35 });
    mo.pour(b, { snow: 0.5 });
    const pads = [[0.3, 0.5, 0.06, 0.44, 0.34], [-0.33, 0.66, 0.2, 0.5, 0.38], [0.2, 0.74, -0.1, 0.4, 0.34], [0.25, 0.86, 0.62, 0.46, 0.36], [-0.2, 0.36, 0.36, 0.34, 0.28], [0, 0.94, 0.48, 0.56, 0.46]];
    pads.forEach(([x, y, z, w, d], i) => {
      const s = new Sculpt(80 + i);
      s.loft(map.pine, [[y - 0.05, w * 1.04, d * 1.04, x, z], [y + 0.012, w * 0.9, d * 0.9, x, z], [y + 0.07, w * 0.52, d * 0.5, x, z], [y + 0.095, 0.05, 0.05, x, z]], { n: 9, k: 0.95, jit: 0.02, ur: 3, v0: 0.05, v1: 1, vary: 0.4 });
      s.loft(map.pine, [[y - 0.052, w * 0.94, d * 0.94, x, z], [y - 0.02, 0.06, 0.06, x, z]], { n: 7, k: 0.95, jit: 0.01, ur: 2, v0: 0.4, v1: 1 });
      mo.pour(s, { snow: 0.74, sway: () => 0.16 });
    });
    this.pine = this.trees(mo, at.length);
    at.forEach(([x, z, h, yaw], i) => {
      const y = land.height(x, z) - 0.35;
      this.pine.I.array.set([x, y, z, h], i * 4);
      this.pine.K.array.set([yaw, 1, 0.8 + r() * 0.4, 0], i * 4);
      this.solid.push([x, z, h * 0.05, y + h * 0.6, 1]);
      this.throwShadow(this.shade.cast, x + Math.sin(yaw) * h * 0.25, z + Math.cos(yaw) * h * 0.25, h * 0.85, 1);
    });
    this.pine.g.instanceCount = at.length;
    this.pineAt = at;
  }

  /** 산그림자 판에 키를 얹어 긴 그림자를 얻는다 */
  throwShadow(cast, x, z, h, wide) {
    const i = Math.floor((x + HALF) / 2);
    const j = Math.floor((z + HALF) / 2);
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      if (a && b) continue;
      const k = (a || b ? 0.62 : 1) * wide;
      const o = (j + b) * 2048 + i + a;
      const v = Math.min(255, (h * k * 255) / 32);
      if (v > cast[o]) cast[o] = v;
    }
  }

  before(cam) {
    const p = cam.position;
    this.uEyeR.value.copy(p);
    if (Math.hypot(p.x - this.last.x, p.z - this.last.z) > 9) {
      this.last.copy(p);
      this.gather(p);
    }
    const ci = Math.floor(p.x / PCELL);
    const cj = Math.floor(p.z / PCELL);
    if (!this.lastP || Math.abs(ci - this.lastP[0]) + Math.abs(cj - this.lastP[1]) >= 2) {
      const H = PEB / 2;
      const [oi, oj] = this.lastP ?? [1e9, 1e9];
      for (let j = cj - H; j < cj + H; j++) for (let i = ci - H; i < ci + H; i++) {
        if (i >= oi - H && i < oi + H && j >= oj - H && j < oj + H) continue;
        this.pebble(i, j);
      }
      this.lastP = [ci, cj];
      this.pb.I.needsUpdate = true;
      this.pb.K.needsUpdate = true;
    }
  }

  gather(p) {
    const n = new Array(SHAPES).fill(0);
    const R = Math.ceil(REACH / CELL);
    const ca = Math.floor((p.x + HALF) / CELL);
    const cb = Math.floor((p.z + HALF) / CELL);
    const { rk, rs } = this;
    for (let b = Math.max(0, cb - R); b <= Math.min(M - 1, cb + R); b++) for (let a = Math.max(0, ca - R); a <= Math.min(M - 1, ca + R); a++) {
      for (let i = rs[b * M + a]; i < rs[b * M + a + 1]; i++) {
        const o = i * 8;
        const d = Math.hypot(rk[o] - p.x, rk[o + 1] - p.y, rk[o + 2] - p.z);
        if (d > REACH || rk[o + 3] / d < 0.0036) continue;
        const s = rk[o + 7];
        const q = this.sets[s];
        if (n[s] >= 900) continue;
        const k = n[s]++ * 4;
        q.I.array[k] = rk[o];
        q.I.array[k + 1] = rk[o + 1];
        q.I.array[k + 2] = rk[o + 2];
        q.I.array[k + 3] = rk[o + 3];
        q.K.array[k] = rk[o + 4];
        q.K.array[k + 1] = rk[o + 5];
        q.K.array[k + 2] = rk[o + 6];
      }
    }
    this.sets.forEach((s, i) => this.push(s, n[i]));
    // 가까운 전나무
    let f = 0;
    const W = Math.ceil((FIR3D + 14) / 32);
    const fa = Math.floor(p.x / 32);
    const fb = Math.floor(p.z / 32);
    for (let b = fb - W; b <= fb + W; b++) for (let a = fa - W; a <= fa + W; a++) for (const i of this.fg.get(`${a},${b}`) ?? []) {
      const o = i * 5;
      const d = Math.hypot(this.ft[o] - p.x, this.ft[o + 1] - p.y, this.ft[o + 2] - p.z);
      if (d > FIR3D + 12 || f >= 420) continue;
      this.fir3.I.array.set([this.ft[o], this.ft[o + 1], this.ft[o + 2], this.ft[o + 3]], f * 4);
      this.fir3.K.array.set([this.ft[o + 4] * TAU, 1, 0.8 + this.ft[o + 4] * 0.4, FIR3D], f * 4);
      f++;
    }
    this.push(this.fir3, f);
    this.count = [...n, f];
  }

  push(s, n) {
    s.g.instanceCount = n;
    for (const a of [s.I, s.K]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * 4);
      a.needsUpdate = true;
    }
  }

  /** 가슴 높이보다 큰 바위 곁을 스쳤는가 */
  graze(p, gap) {
    const a = Math.floor((p.x + HALF) / CELL);
    const b = Math.floor((p.z + HALF) / CELL);
    const { rk, rs } = this;
    for (let j = Math.max(0, b - 1); j <= Math.min(M - 1, b + 1); j++) for (let i = Math.max(0, a - 1); i <= Math.min(M - 1, a + 1); i++) {
      const k = j * M + i;
      for (let q = rs[k]; q < rs[k + 1]; q++) {
        const o = q * 8;
        const d = Math.hypot(p.x - rk[o], p.z - rk[o + 2]) - rk[o + 3];
        if (d > 0.05 && d < gap && rk[o + 1] + rk[o + 3] * rk[o + 5] * 0.8 > p.y + 0.9 && rk[o + 1] - rk[o + 3] < p.y + 1.6) return { id: q, x: rk[o], y: p.y, z: rk[o + 2] };
      }
    }
    return null;
  }

  /** 바위 위를 딛는다. 둥근 봉우리로 여겨 부드럽게 타고 넘는다 */
  top(x, z, y, h) {
    const a = Math.floor((x + HALF) / CELL);
    const b = Math.floor((z + HALF) / CELL);
    const { rk, rs } = this;
    let t = h;
    for (let j = Math.max(0, b - 1); j <= Math.min(M - 1, b + 1); j++) for (let i = Math.max(0, a - 1); i <= Math.min(M - 1, a + 1); i++) {
      const k = j * M + i;
      for (let q = rs[k]; q < rs[k + 1]; q++) {
        const o = q * 8;
        const R = rk[o + 3] * 0.98;
        const dx = x - rk[o];
        const dz = z - rk[o + 2];
        const d = (dx * dx + dz * dz) / (R * R);
        if (d >= 1) continue;
        const v = rk[o + 1] + rk[o + 3] * rk[o + 5] * 0.86 * (1 - d * d);
        if (v > t) t = v;
      }
    }
    return t;
  }
}
