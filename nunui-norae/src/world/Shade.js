import * as THREE from 'three';
import { Pass, target } from '../engine/Gfx.js';
import { CLOUD_DEEP, CLOUD_SIZE, HASH } from '../engine/glsl.js';
import { smooth, tileNoise } from '../engine/math.js';
import { env } from './Env.js';
import { HALF, N, OHALF, ON, land } from './Land.js';

/**
 * 산그림자. 칸마다 "해가 이 높이 위로만 비친다"는 높이를 구해 둔다.
 * 해 쪽으로 1, 2, 4, 8… 칸 떨어진 값과 견주며 두 배씩 넓혀 가므로 열한 번이면 산 하나를 다 훑는다.
 * 집과 나무의 키도 함께 얹으면 그 그림자까지 공짜로 나온다.
 */
export class Shade {
  constructor(gl) {
    this.gl = gl;
    const float = (d, n, m) => {
      const t = new THREE.DataTexture(d, n, m, THREE.RedFormat, THREE.FloatType);
      t.minFilter = t.magFilter = THREE.LinearFilter;
      t.needsUpdate = true;
      return t;
    };
    this.tH = float(land.inner, N, N);
    this.tO = float(land.outer, ON, ON);
    /** 집과 나무의 키 (0..32m) */
    this.cast = new Uint8Array(2048 * 2048);
    this.tCast = new THREE.DataTexture(this.cast, 2048, 2048, THREE.RedFormat, THREE.UnsignedByteType);
    this.tCast.minFilter = this.tCast.magFilter = THREE.LinearFilter;
    this.tCast.unpackAlignment = 1;
    this.tCast.needsUpdate = true;

    const one = { type: THREE.FloatType, format: THREE.RedFormat };
    this.rt = [0, 1, 2, 3].map(() => target(2048, 2048, one));
    // 맨 앞은 지금 보여 주는 판, 뒤의 둘은 다음 것을 계산하는 판이다
    this.far = [0, 1, 2].map(() => target(512, 512, { type: THREE.FloatType, format: THREE.RGFormat }));
    this.cloud = [0, 1, 2].map(() => target(512, 512, { type: THREE.HalfFloatType, format: THREE.RGFormat, wrap: THREE.RepeatWrapping }));

    const dir = { value: new THREE.Vector3() };
    this.dir = dir;
    this.first = new Pass(
      /* glsl */ `
      uniform sampler2D tH, tCast;
      uniform vec3 uD;
      varying vec2 vUv;
      void main() {
        // 바로 앞의 몇 걸음은 면의 기울기가 알아서 어둡게 하므로 건너뛴다
        vec2 q = vUv + uD.xy * 5.0 / 4096.0;
        vec2 e = vec2(0.5 / 2049.0) + q * (2048.0 / 2049.0);
        gl_FragColor = vec4(texture2D(tH, e).r + texture2D(tCast, q).r * 32.0 - 5.0 * uD.z, 0.0, 0.0, 1.0);
      }`,
      { tH: { value: this.tH }, tCast: { value: this.tCast }, uD: dir },
    );
    this.grow = new Pass(
      /* glsl */ `
      uniform sampler2D tS;
      uniform vec3 uD;
      uniform float uStep;
      varying vec2 vUv;
      void main() {
        float a = texture2D(tS, vUv).r;
        vec2 q = vUv + uD.xy * uStep / 4096.0;
        float b = texture2D(tS, q).r - uStep * uD.z;
        if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) b = -9999.0;
        gl_FragColor = vec4(max(a, b), 0.0, 0.0, 1.0);
      }`,
      { tS: { value: null }, uD: dir, uStep: { value: 2 } },
    );
    this.firstF = new Pass(
      /* glsl */ `
      uniform sampler2D tH, tO;
      uniform vec3 uD;
      varying vec2 vUv;
      void main() {
        vec2 q = vUv + uD.xy * 96.0 / 32768.0;
        float o = texture2D(tO, vec2(0.5 / 1025.0) + q * (1024.0 / 1025.0)).r;
        vec2 w = (q - 0.5) * 32768.0;
        float in_ = step(max(abs(w.x), abs(w.y)), 2040.0);
        float h = mix(o, texture2D(tH, w / 4096.0 + 0.5).r, in_);
        gl_FragColor = vec4(h - 96.0 * uD.z, mix(o, -999.0, in_) - 96.0 * uD.z, 0.0, 1.0);
      }`,
      { tH: { value: this.tH }, tO: { value: this.tO }, uD: dir },
    );
    this.growF = new Pass(
      /* glsl */ `
      uniform sampler2D tS;
      uniform vec3 uD;
      uniform float uStep;
      varying vec2 vUv;
      void main() {
        vec2 a = texture2D(tS, vUv).rg;
        vec2 q = vUv + uD.xy * uStep / 32768.0;
        vec2 b = texture2D(tS, q).rg - uStep * uD.z;
        if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) b = vec2(-9999.0);
        gl_FragColor = vec4(max(a, b), 0.0, 1.0);
      }`,
      { tS: { value: null }, uD: dir, uStep: { value: 64 } },
    );
    this.firstC = new Pass(
      /* glsl */ `
      uniform sampler2D tC;
      varying vec2 vUv;
      void main() { float h = texture2D(tC, vUv).r; gl_FragColor = vec4(h, h - 0.04, 0.0, 1.0); }`,
      { tC: { value: this.makeCloud() } },
    );
    this.growC = new Pass(
      /* glsl */ `
      uniform sampler2D tS;
      uniform vec3 uD;
      uniform float uStep;
      varying vec2 vUv;
      void main() {
        vec2 a = texture2D(tS, vUv).rg;
        float b = texture2D(tS, vUv + uD.xy * uStep / ${CLOUD_SIZE.toFixed(1)}).g - uStep * uD.z / ${CLOUD_DEEP.toFixed(1)};
        gl_FragColor = vec4(a.r, max(a.g, b), 0.0, 1.0);
      }`,
      { tS: { value: null }, uD: dir, uStep: { value: 10 } },
    );

    this.job = null;
    this.done = new THREE.Vector3(0, -1, 0);
    this.next = new THREE.Vector3();
  }

  /** 구름바다의 물결. 이어 붙는 높이판이다 */
  makeCloud() {
    const S = 512;
    const n = tileNoise(31);
    const m = tileNoise(44);
    const d = new Float32Array(S * S);
    let lo = 9;
    let hi = -9;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const wx = n.fbm(u * 3, v * 3, 3, 3) * 0.12;
      const wy = m.fbm(u * 3, v * 3, 3, 3) * 0.12;
      let s = m.fbm((u + wx) * 3, (v + wy) * 3, 3, 3) * 0.62;
      // 뭉게뭉게 부푼 머리. 골은 날카롭고 등은 둥글다
      let a = 0.62;
      let f = 7;
      for (let o = 0; o < 5; o++) {
        s += Math.abs(n(u * f + wx * 3 + o * 0.37, v * f + wy * 3, f)) * a;
        a *= 0.56;
        f *= 2;
      }
      d[y * S + x] = s;
      if (s < lo) lo = s;
      if (s > hi) hi = s;
    }
    const half = new Uint16Array(S * S);
    for (let i = 0; i < d.length; i++) half[i] = THREE.DataUtils.toHalfFloat(((d[i] - lo) / (hi - lo)) ** 1.15);
    const t = new THREE.DataTexture(half, S, S, THREE.RedFormat, THREE.HalfFloatType);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
    return t;
  }

  setDir(v) {
    const l = Math.hypot(v.x, v.z) || 1;
    this.dir.value.set(v.x / l, v.z / l, Math.min(6, Math.max(0.006, v.y / l)));
  }

  /**
   * 그림자 한 벌을 구하는 일감. 한 장면에 한 조각씩만 하므로 어느 장면도 무거워지지 않는다.
   * 큰 판은 네 조각으로 나눈다. whole 이면 나누지 않고 통째로 그린다
   */
  *work(whole) {
    const { gl } = this;
    this.next.copy(env.uniforms.uLDir.value);
    this.setDir(this.next);
    const big = function* (pass, rt) {
      if (whole) {
        pass.draw(gl, rt);
        return;
      }
      const h = rt.width / 2;
      for (let q = 0; q < 4; q++) {
        rt.scissor.set((q & 1) * h, (q >> 1) * h, h, h);
        rt.scissorTest = true;
        pass.draw(gl, rt);
        rt.scissorTest = false;
        yield;
      }
    };
    let w = 2;
    yield* big(this.first, this.rt[w]);
    for (let k = 0; k < 11; k++) {
      this.grow.uniforms.tS.value = this.rt[w].texture;
      this.grow.uniforms.uStep.value = 2 * 2 ** k;
      w = 5 - w;
      yield* big(this.grow, this.rt[w]);
    }
    const small = function* (first, grow, list, n, step) {
      let [, a, b] = list;
      first.draw(gl, a);
      for (let k = 0; k < n; k++) {
        grow.uniforms.tS.value = a.texture;
        grow.uniforms.uStep.value = step * 2 ** k;
        grow.draw(gl, b);
        [a, b] = [b, a];
        if (!whole && k % 3 === 2) yield;
      }
      return [a, b, list[0]];
    };
    const far = yield* small(this.firstF, this.growF, this.far, 8, 64);
    const cloud = yield* small(this.firstC, this.growC, this.cloud, 6, 10);
    // 새 그림자를 앞에 세우고, 지난 그림자에서 천천히 넘어간다
    const [old, cur] = this.rt;
    const fresh = this.rt[w];
    const spare = this.rt[5 - w];
    this.rt = [cur, fresh, old, spare];
    const u = env.uniforms;
    u.tSh0.value = this.rt[0].texture;
    u.tSh1.value = this.rt[1].texture;
    this.far = far;
    this.cloud = cloud;
    u.tShF.value = far[0].texture;
    u.tCloud.value = cloud[0].texture;
    u.uShK.value = 0;
    this.done.copy(this.next);
  }

  /** 처음 한 번, 또는 시간을 건너뛸 때 통째로 구한다 */
  now() {
    this.job = null;
    for (const _ of this.work(true));
    env.uniforms.uShK.value = 1;
  }

  update(dt, fast = false) {
    const u = env.uniforms;
    u.uShK.value = Math.min(1, u.uShK.value + dt * (fast ? 9 : 1.1));
    if (this.job) {
      for (let i = 0; i < (fast ? 8 : 1) && this.job; i++) if (this.job.next().done) this.job = null;
    } else if (u.uShK.value >= 1 && this.done.dot(u.uLDir.value) < Math.cos((fast ? 0.02 : 0.05) * (Math.PI / 180))) {
      this.job = this.work(false);
    }
  }
}

/** 높이판에서 법선, 우묵한 정도, 눈 덮인 정도를 구워 둔다 */
export function bakeNormals(gl, tH, size, cells, dx, half, inner) {
  const rt = target(size, size, { type: THREE.UnsignedByteType, filter: THREE.LinearFilter, mips: true });
  rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
  rt.texture.anisotropy = 4;
  const p = new Pass(
    /* glsl */ `
    ${HASH}
    uniform sampler2D tH;
    varying vec2 vUv;
    const float C = ${cells.toFixed(1)};
    const float DX = ${dx.toFixed(1)};
    float H(vec2 g) { return texture2D(tH, (g + 0.5) / (C + 1.0)).r; }
    float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0)), f.x), f.y); }
    void main() {
      vec2 g = vUv * C;
      float c = H(g);
      vec2 s = vec2(H(g + vec2(1.0, 0.0)) - H(g - vec2(1.0, 0.0)), H(g + vec2(0.0, 1.0)) - H(g - vec2(0.0, 1.0))) / (2.0 * DX);
      vec3 n = normalize(vec3(-s.x, 1.0, -s.y));
      vec2 s2 = vec2(H(g + vec2(3.0, 0.0)) - H(g - vec2(3.0, 0.0)), H(g + vec2(0.0, 3.0)) - H(g - vec2(0.0, 3.0))) / (6.0 * DX);
      float broad = 1.0 / length(vec3(s2.x, 1.0, s2.y));
      // 둘레의 산이 하늘을 얼마나 가리는가
      float occ = 0.0;
      for (int i = 0; i < 16; i++) {
        float a = (float(i) + 0.5) * 0.3926991;
        vec2 d = vec2(cos(a), sin(a));
        float m = 0.0;
        for (int k = 0; k < 6; k++) {
          float r = ${inner ? '3.0 * pow(1.9, float(k))' : '1.5 * pow(1.7, float(k))'};
          vec2 q = g + d * r;
          if (q.x < 0.0 || q.y < 0.0 || q.x > C || q.y > C) break;
          m = max(m, (H(q) - c) / (r * DX));
        }
        occ += m / sqrt(1.0 + m * m);
      }
      float ao = 1.0 - occ / 16.0;
      // 골에는 눈이 모이고 등은 바람이 쓸어 간다
      float r3 = ${inner ? '5.0' : '2.0'};
      float cave = (H(g + vec2(r3, 0.0)) + H(g - vec2(r3, 0.0)) + H(g + vec2(0.0, r3)) + H(g - vec2(0.0, r3))) * 0.25 - c;
      cave = clamp(cave / (r3 * DX) * 1.5, -0.3, 0.35);
      float w = vn(g * 0.045) * 0.6 + vn(g * 0.19) * 0.4;
      float ny = mix(n.y, broad, 0.45);
      float snow = smoothstep(0.545, 0.735, ny + (w - 0.5) * 0.17 + cave * 0.42 - max(0.0, -n.x) * 0.03);
      gl_FragColor = vec4(n.x * 0.5 + 0.5, n.z * 0.5 + 0.5, ao, snow);
    }`,
    { tH: { value: tH } },
  );
  p.draw(gl, rt);
  gl.setRenderTarget(null);
  return rt.texture;
}
export const INNER_HALF = HALF;
export const OUTER_HALF = OHALF;
