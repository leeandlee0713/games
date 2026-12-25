import * as THREE from 'three';
import { DITHER, ENV, HASH } from '../engine/glsl.js';
import { rng } from '../engine/math.js';
import { env } from '../world/Env.js';
import { land } from '../world/Land.js';

const MAX = 2600;
const quad = () => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};

/** 튀어 오르는 눈가루, 눈덩이, 돌조각. 투명한 정도는 점무늬로 나타낸다 */
export class Dust {
  constructor() {
    this.n = 0;
    this.P = new Float32Array(MAX * 3);
    this.V = new Float32Array(MAX * 3);
    // 나이, 수명, 처음 크기, 나중 크기, 진하기, 종류
    this.A = new Float32Array(MAX * 6);
    this.r = rng(91);
    const g = quad();
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.b = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.c = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aA', this.a);
    g.setAttribute('aB', this.b);
    g.setAttribute('aC', this.c);
    g.instanceCount = 0;
    this.g = g;
    this.vel = { value: new THREE.Vector3() };
    /** 이보다 가까운 눈가루는 옅어져 앞을 가리지 않는다 */
    this.thin = { value: 2 };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { ...env.uniforms, uVel: this.vel, uThin: this.thin },
      vertexShader: /* glsl */ `
        ${ENV}
        attribute vec4 aA;
        attribute vec4 aB;
        attribute vec3 aC;
        uniform vec3 uVel;
        varying vec2 vC;
        varying vec4 vB;
        varying float vVis;
        varying float vD;
        varying float vMu;
        varying float vCell;
        varying float vGrain;
        void main() {
          vec3 r = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 u = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec3 d = aA.xyz - uEye;
          vD = length(d);
          // 눈가루 하나가 화면을 덮지 않게 눈에 보이는 크기를 묶어 둔다
          float s = aB.y < 0.5 ? min(aA.w, vD * 0.11) : aA.w;
          vCell = clamp(s / max(vD, 0.1) * 90.0, 2.0, 9.0);
          // 알갱이 하나가 늘 도트 하나쯤 되게 한다. 크기가 바뀌어도 흐르지 않도록 계단으로 끊는다
          vGrain = exp2(floor(log2(max(s / max(vD, 0.1) * 300.0, 2.0)) * 2.0 + 0.5) * 0.5);
          vec3 off = (r * position.x + u * position.y) * s;
          off *= smoothstep(0.5, 1.9, vD);
          if (aB.y > 0.5) off += (aC - uVel) * position.y * 0.007 * smoothstep(1.2, 3.0, vD);
          vec3 w = aA.xyz + off;
          vC = position.xy;
          vB = aB;
          vVis = sunHill(aA.xyz) * sunCloud(aA.xyz);
          vMu = max(dot(d / max(vD, 0.01), uLDir), 0.0);
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${DITHER}
        ${HASH}
        uniform vec3 uLCol, uAmbUp, uAmbLo;
        uniform float uThin;
        varying vec2 vC;
        varying vec4 vB;
        varying float vVis;
        varying float vD;
        varying float vMu;
        varying float vCell;
        varying float vGrain;
        void main() {
          float r = dot(vC, vC);
          vec3 c;
          float a;
          if (vB.y < 0.5) {
            // 눈가루 뭉치
            float n = h21(floor(vC * vCell + vB.w * 61.0)) * 0.5 + h21(floor(vC * vCell * 2.0) + vB.w * 17.0) * 0.5;
            a = (1.0 - r) * vB.x * (0.55 + n * 0.9);
            c = vec3(0.86, 0.90, 0.97) * (uLCol * vVis * (0.34 + 1.1 * pow(vMu, 6.0)) + uAmbUp * 0.95 + uAmbLo * 0.3) * (0.86 + 0.22 * n - 0.1 * vC.y * -1.0);
          } else {
            a = r < 1.0 ? vB.x * 1.4 : 0.0;
            vec3 base = vB.y < 1.5 ? vec3(0.84, 0.88, 0.95) : vec3(0.12, 0.10, 0.09) * (0.7 + vB.w);
            c = base * (uLCol * vVis * 0.62 + uAmbUp * 0.9);
          }
          a *= smoothstep(uThin * 0.35, uThin, vD);
          // 옅은 눈가루는 고른 격자가 아니라 흩날리는 알갱이로 보인다. 알갱이는 뭉치와 함께 움직인다
          vec2 q = floor(gl_FragCoord.xy * 0.5) + floor(vec2(vB.w * 4.0, fract(vB.w * 7.0) * 4.0));
          float grain = vB.y < 0.5 ? mix(b4(q), h21(floor(vC * vGrain) + vB.w * 97.0), 0.82) : b4(q);
          if (a < grain * 0.92 + 0.05) discard;
          gl_FragColor = vec4(c, vD);
        }`,
    }));
    this.mesh.frustumCulled = false;
  }

  /** kind 0 눈가루, 1 눈덩이, 2 돌조각 */
  add(kind, x, y, z, vx, vy, vz, life, s0, s1, a) {
    let i = this.n;
    if (i >= MAX) i = Math.floor(this.r() * MAX);
    else this.n++;
    this.P.set([x, y, z], i * 3);
    this.V.set([vx, vy, vz], i * 3);
    this.A.set([0, life, s0, s1, a, kind], i * 6);
  }

  /** 딛거나 떨어진 자리에서 눈이 터진다 */
  burst(x, y, z, vx, vy, vz, power, stone = 0, carry = 0) {
    const { r } = this;
    const n = Math.min(46, 6 + power * 34);
    for (let i = 0; i < n; i++) {
      const a = r() * 6.283;
      const s = (0.6 + r() * 2.6) * (0.5 + power);
      const f = carry + (0.2 + r() * 0.42) * (1 - carry * 0.6);
      this.add(0, x + Math.cos(a) * 0.2, y + 0.06, z + Math.sin(a) * 0.2, vx * f + Math.cos(a) * s, vy * f * 0.4 + 0.7 + r() * 2.6 * (0.5 + power), vz * f + Math.sin(a) * s, 0.5 + r() * 0.9, 0.08 + r() * 0.12, 0.35 + r() * 0.75 * (0.6 + power), 0.35 + r() * 0.4);
    }
    const m = Math.min(34, 3 + power * 24);
    for (let i = 0; i < m; i++) {
      const a = r() * 6.283;
      const s = (1 + r() * 4) * (0.5 + power);
      const f = carry * 0.6 + 0.4 + r() * 0.6;
      const k = r() < stone ? 2 : 1;
      this.add(k, x, y + 0.1, z, vx * f + Math.cos(a) * s, vy * f * 0.5 + 1.5 + r() * 5 * (0.4 + power), vz * f + Math.sin(a) * s, 0.7 + r() * 0.9, (k > 1 ? 0.02 : 0.014) + r() * 0.035, 0.012, 1);
    }
  }

  update(dt, wind) {
    const { P, V, A } = this;
    let i = 0;
    while (i < this.n) {
      const o = i * 6;
      A[o] += dt;
      if (A[o] >= A[o + 1]) {
        const j = --this.n;
        if (j !== i) {
          P.copyWithin(i * 3, j * 3, j * 3 + 3);
          V.copyWithin(i * 3, j * 3, j * 3 + 3);
          A.copyWithin(o, j * 6, j * 6 + 6);
        }
        continue;
      }
      const q = i * 3;
      const soft = A[o + 5] < 0.5;
      const k = Math.exp(-dt * (soft ? 2.4 : 0.35));
      V[q] = wind.x + (V[q] - wind.x) * k;
      V[q + 2] = wind.z + (V[q + 2] - wind.z) * k;
      V[q + 1] = V[q + 1] * k - (soft ? 0.7 : 15) * dt;
      P[q] += V[q] * dt;
      P[q + 1] += V[q + 1] * dt;
      P[q + 2] += V[q + 2] * dt;
      if (!soft && (i & 3) === 0) {
        const g = land.height(P[q], P[q + 2]);
        if (P[q + 1] < g) A[o] = A[o + 1];
      }
      i++;
    }
    const a = this.a.array;
    const b = this.b.array;
    const c = this.c.array;
    for (let j = 0; j < this.n; j++) {
      const o = j * 6;
      const t = A[o] / A[o + 1];
      a[j * 4] = P[j * 3];
      a[j * 4 + 1] = P[j * 3 + 1];
      a[j * 4 + 2] = P[j * 3 + 2];
      a[j * 4 + 3] = A[o + 2] + (A[o + 3] - A[o + 2]) * Math.sqrt(t);
      b[j * 4] = A[o + 4] * (1 - t) ** 1.3;
      b[j * 4 + 1] = A[o + 5];
      b[j * 4 + 2] = t;
      b[j * 4 + 3] = (j * 0.618) % 1;
      c[j * 3] = V[j * 3];
      c[j * 3 + 1] = V[j * 3 + 1];
      c[j * 3 + 2] = V[j * 3 + 2];
    }
    this.g.instanceCount = this.n;
    for (const [t, s] of [[this.a, 4], [this.b, 4], [this.c, 3]]) {
      t.clearUpdateRanges();
      t.addUpdateRange(0, this.n * s);
      t.needsUpdate = true;
    }
  }
}

const FLAKES = 4200;

/** 내리는 눈. 눈송이는 늘 보는 사람 둘레에만 있고, 빨리 달리면 길게 늘어난다 */
export class Flakes {
  constructor() {
    const g = quad();
    const r = rng(17);
    const s = new Float32Array(FLAKES * 4);
    for (let i = 0; i < s.length; i++) s[i] = r();
    g.setAttribute('aS', new THREE.InstancedBufferAttribute(s, 4));
    g.instanceCount = FLAKES;
    this.u = { ...env.uniforms, uFall: { value: new THREE.Vector3() }, uRel: { value: new THREE.Vector3() }, uDens: { value: 0.2 }, uBox: { value: 44 }, uDust: { value: 0 } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: /* glsl */ `
        ${ENV}
        ${HASH}
        attribute vec4 aS;
        uniform vec3 uFall, uRel;
        uniform float uDens, uBox, uDust;
        varying vec2 vC;
        varying vec3 vCol;
        varying float vD;
        varying float vA;
        void main() {
          vC = position.xy;
          vec3 p = aS.xyz * uBox + uFall * (0.7 + aS.w * 0.6);
          p.x += sin(uTime * (0.7 + aS.w) + aS.x * 40.0) * 0.5;
          p.z += cos(uTime * (0.6 + aS.w) + aS.y * 40.0) * 0.5;
          p = mod(p - uEye, uBox) - uBox * 0.5;
          vD = length(p);
          vec3 w = uEye + p;
          vec3 f = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
          vec3 v = uRel * 0.013;
          float l = length(v);
          vec3 dir = l > 1e-4 ? v / l : vec3(0.0, 1.0, 0.0);
          vec3 side = normalize(cross(dir, p / max(vD, 0.01)) + 1e-5);
          float s = mix(0.012, 0.026, aS.w) * (1.0 + vD * 0.035) * mix(1.0, 0.6, uDust);
          w += side * position.x * s + dir * position.y * (s + l * 0.5);
          float vis = sunHill(w) * sunCloud(w);
          float mu = max(dot(p / max(vD, 0.01), uLDir), 0.0);
          float tw = uDust > 0.5 ? pow(0.5 + 0.5 * sin(uTime * (5.0 + aS.x * 9.0) + aS.y * 90.0), 8.0) * 2.4 : 1.0;
          vCol = vec3(0.9, 0.94, 1.0) * (uLCol * vis * (0.4 + 2.2 * pow(mu, 8.0)) * tw + uAmbUp * mix(1.3, 0.5, uDust));
          vA = step(fract(aS.x * 7.0 + aS.z * 13.0), uDens) * smoothstep(uBox * 0.5, uBox * 0.36, vD) * smoothstep(0.35, 1.1, vD);
          gl_Position = vA > 0.01 ? projectionMatrix * viewMatrix * vec4(w, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${DITHER}
        varying vec2 vC;
        varying vec3 vCol;
        varying float vD;
        varying float vA;
        void main() {
          if (dot(vC, vC) > 1.0 || vA < b4(gl_FragCoord.xy * 0.5) + 0.03) discard;
          gl_FragColor = vec4(vCol, vD);
        }`,
    }));
    this.mesh.frustumCulled = false;
  }

  /** dens 0..1, dust 는 맑은 날 반짝이는 얼음가루 */
  update(dt, wind, vel, dens, dust) {
    const f = this.u.uFall.value;
    f.x += wind.x * dt;
    f.y -= (dust ? 0.5 : 1.9) * dt;
    f.z += wind.z * dt;
    for (const k of ['x', 'y', 'z']) f[k] %= 4400;
    this.u.uRel.value.set(wind.x - vel.x, -1.9 - vel.y, wind.z - vel.z);
    this.u.uDens.value = dens;
    this.u.uDust.value = dust;
  }
}
