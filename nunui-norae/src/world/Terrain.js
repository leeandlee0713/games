import * as THREE from 'three';
import { DITHER, ENV, HASH } from '../engine/glsl.js';
import { env } from './Env.js';
import { DN, DS, DX, GROUND, HALF, LAKE, N, ODX, OHALF, ON, detail, land } from './Land.js';
import { bakeNormals } from './Shade.js';

const P = 32;

/** 32x32 칸 천 조각 하나. 멀수록 크게 늘려 덮는다 */
function patch() {
  const g = new THREE.InstancedBufferGeometry();
  const v = new Float32Array((P + 1) * (P + 1) * 3);
  for (let j = 0, o = 0; j <= P; j++) for (let i = 0; i <= P; i++) {
    v[o++] = i;
    v[o++] = j;
    v[o++] = 0;
  }
  const ix = new Uint16Array(P * P * 6);
  for (let j = 0, o = 0; j < P; j++) for (let i = 0; i < P; i++) {
    const a = j * (P + 1) + i;
    const b = a + 1;
    const c = a + P + 1;
    const d = c + 1;
    ix[o++] = a;
    ix[o++] = c;
    ix[o++] = d;
    ix[o++] = a;
    ix[o++] = d;
    ix[o++] = b;
  }
  g.setAttribute('position', new THREE.BufferAttribute(v, 3));
  g.setIndex(new THREE.BufferAttribute(ix, 1));
  return g;
}

/** 잘게 나눈 조각이 미치는 거리(m). 간격 1m, 50cm */
const FINE = [120, 46];

const VERT = (inner) => /* glsl */ `
attribute vec3 aNode;
uniform sampler2D tH;
uniform vec4 uGrid;     // 반폭, 간격, 첫 단계 거리, 가장 성긴 간격
uniform vec3 uEye;
varying vec3 vW;
${inner ? GROUND : ''}
float at(ivec2 p) { ivec2 m = ivec2(int(uGrid.x * 2.0 / uGrid.y)); return texelFetch(tH, clamp(p, ivec2(0), m), 0).r; }
float H(vec2 g) {
  vec2 c = floor(g + 0.5);
  vec2 t = g - c;
  ivec2 p = ivec2(c);
  vec3 wx = vec3(0.5 * (0.5 - t.x) * (0.5 - t.x), 0.75 - t.x * t.x, 0.5 * (0.5 + t.x) * (0.5 + t.x));
  vec3 wy = vec3(0.5 * (0.5 - t.y) * (0.5 - t.y), 0.75 - t.y * t.y, 0.5 * (0.5 + t.y) * (0.5 + t.y));
  float h = dot(wy, vec3(
    dot(wx, vec3(at(p + ivec2(-1, -1)), at(p + ivec2(0, -1)), at(p + ivec2(1, -1)))),
    dot(wx, vec3(at(p + ivec2(-1, 0)), at(p), at(p + ivec2(1, 0)))),
    dot(wx, vec3(at(p + ivec2(-1, 1)), at(p + ivec2(0, 1)), at(p + ivec2(1, 1))))));
  ${inner ? `vec2 w = g * uGrid.y - uGrid.x;
  float a = detAmp(w, h);
  return a > 0.0 ? h + det(w) * a : h;` : 'return h;'}
}
void main() {
  float s = aNode.z;
  vec2 g = aNode.xy + position.xy * s;
  vec2 xz = g * uGrid.y - uGrid.x;
  float h = H(g);
  // 경계에 가까울수록 한 단계 성긴 면과 똑같아져서, 이음매도 튀는 순간도 없다
  float R = s > 0.9 ? uGrid.z * s : s > 0.4 ? ${FINE[0].toFixed(1)} : ${FINE[1].toFixed(1)};
  float k = s < uGrid.w ? clamp((distance(xz, uEye.xz) / R - 0.74) / 0.24, 0.0, 1.0) : 0.0;
  vec2 odd = mod(position.xy, 2.0) * s;
  if (k > 0.0 && odd.x + odd.y > 0.0) h = mix(h, (H(g - odd) + H(g + odd)) * 0.5, k);
  vW = vec3(xz.x, h, xz.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
}`;

const FRAG = (inner) => /* glsl */ `
${DITHER}
${HASH}
${ENV}
${inner ? GROUND : ''}
uniform sampler2D tNrm;
uniform highp sampler2DArray tTile;
uniform highp sampler2DArray tSoft;
uniform vec4 uGrid;
uniform vec4 uLake;
uniform sampler2D tTrail;
uniform vec4 uTrail;
varying vec3 vW;

vec3 dX, dY;
vec4 tileXZ(vec2 p, float s, float l) { return textureGrad(tTile, vec3(p * s, l), dX.xz * s, dY.xz * s); }
vec4 softXZ(vec2 p, float s, float l) { return textureGrad(tSoft, vec3(p * s, l), dX.xz * s, dY.xz * s); }
vec4 softW(vec3 p, float pick, vec2 s, float l) {
  vec2 q = mix(p.zy, p.xy, pick);
  return textureGrad(tSoft, vec3(q * s, l), mix(dX.zy, dX.xy, pick) * s, mix(dY.zy, dY.xy, pick) * s);
}
vec4 tileW(vec3 p, float pick, vec2 s, float l) {
  vec2 q = mix(p.zy, p.xy, pick);
  return textureGrad(tTile, vec3(q * s, l), mix(dX.zy, dX.xy, pick) * s, mix(dY.zy, dY.xy, pick) * s);
}

void main() {
  dX = dFdx(vW);
  dY = dFdy(vW);
  vec3 V = uEye - vW;
  float dist = length(V);
  V /= dist;
  vec4 nt = texture2D(tNrm, vW.xz / (uGrid.x * 2.0) + 0.5);
  vec3 N = vec3(nt.x * 2.0 - 1.0, 0.0, nt.y * 2.0 - 1.0);
  N.y = sqrt(max(0.03, 1.0 - dot(N.xz, N.xz)));
  N = normalize(N);
  vec3 N0 = N;
  ${inner ? `if (dist < 420.0) {
    vec4 dt = texture2D(tDet, vW.xz / ${DS.toFixed(1)} + 0.5 / ${DN.toFixed(1)});
    N = normalize(N - vec3(dt.g, 0.0, dt.b) * detAmp(vW.xz, vW.y) * smoothstep(420.0, 60.0, dist) * 1.25);
  }` : ''}
  float ao = nt.z;
  // 경계는 땅에 붙은 알갱이로 흩뜨린다. 화면에 붙은 점무늬를 쓰면 렌즈 왜곡과 어긋나 큰 격자가 떠오른다
  float grain = exp2(ceil(log2(max(0.05, dist * 0.0028))));
  float dth = h21(floor(vW.xz / grain) + mod(floor(vW.y / grain), 61.0) * 17.0) - 0.5;

  // 가까이는 5cm 도트, 멀어지면 큰 무늬
  float far = smoothstep(18.0, 260.0, dist);
  // 위에서 칠할지 옆에서 칠할지는 산의 큰 기울기로 정한다
  vec3 A = abs(N0);
  ${inner ? `vec4 s1 = tileXZ(vW.xz, 1.0 / 7.2, 0.0);
  vec4 s2 = softXZ(vW.xz * mat2(0.86, 0.5, -0.5, 0.86), 1.0 / 59.0, 0.0);` : `vec4 s1 = tileXZ(vW.xz, 1.0 / 480.0, 0.0);
  vec4 s2 = tileXZ(vW.xz * mat2(0.86, 0.5, -0.5, 0.86), 1.0 / 2300.0, 0.0);`}
  // 두 칠이 만나는 선은 눈결을 따라 구불구불하게 하고, 끝만 알갱이로 조금 흩뜨린다
  float pick = step(A.x + dth * 0.2, A.z);
  float top = step(0.66, A.y + (s2.a - 0.5) * 0.26 + dth * 0.022);
  vec4 r1, r2;
  ${inner ? `
  if (top > 0.5) { r1 = tileXZ(vW.xz, 1.0 / 6.4, 2.0); r2 = softXZ(vW.xz, 1.0 / 71.0, 2.0); }
  else { r1 = tileW(vW, pick, vec2(1.0 / 6.4), 1.0); r2 = softW(vW, pick, vec2(1.0 / 83.0, 1.0 / 57.0), 1.0); }
  float kn = 1.0 - far * 0.85;
  ` : `
  if (top > 0.5) { r1 = tileXZ(vW.xz, 1.0 / 420.0, 2.0); r2 = tileXZ(vW.xz, 1.0 / 1900.0, 2.0); }
  else { r1 = tileW(vW, pick, vec2(1.0 / 420.0), 1.0); r2 = tileW(vW, pick, vec2(1.0 / 1700.0, 1.0 / 900.0), 1.0); }
  float kn = 1.0;
  `}
  // 렌즈에 닿을 듯한 땅은 점 하나가 손바닥만 해지므로 결을 눌러 준다
  float close = ${inner ? 'smoothstep(0.7, 3.4, dist)' : '1.0'};
  float kd = kn * mix(0.35, 1.0, close);
  vec2 g1 = r1.rg * 2.0 - 1.0;
  vec2 g2 = r2.rg * 2.0 - 1.0;
  ${inner ? `
  // 중간 크기의 갈라진 결. 가까이 지나칠 때 벽이 밋밋해 보이지 않게 한다
  vec4 r3 = top > 0.5 ? softXZ(vW.xz, 1.0 / 23.0, 2.0) : softW(vW, pick, vec2(1.0 / 21.0, 1.0 / 27.0), 1.0);
  vec2 g3 = r3.rg * 2.0 - 1.0;` : 'vec4 r3 = r1; vec2 g3 = vec2(0.0);'}
  vec2 gr = g1 * 0.75 * kd + g3 * 0.85 + g2 * ${inner ? '0.62' : '0.5'};
  vec3 Nr = normalize(N + (top > 0.5 ? vec3(gr.x, 0.0, gr.y) : mix(vec3(0.0, gr.y, gr.x), vec3(gr.x, gr.y, 0.0), pick)));

  // 눈은 틈과 턱에 먼저 쌓인다
  ${inner ? `float relief = mix(mix(r1.a, r3.a, 0.55), r2.a, mix(0.2, 0.7, far)) - 0.45;
  float w = mix(0.09, 0.3, far);` : `float relief = (r1.a - 0.45) * 1.25 + (r2.a - 0.45) * 0.95;
  float w = 0.1;`}
  float dust = top > 0.5 ? 0.0 : smoothstep(0.12, 0.5, gr.y) * 0.62;
  float sn = nt.w;
  float snow = smoothstep(0.5 - w, 0.5 + w, sn * 1.16 - 0.06 - relief * 0.95 * (1.0 - sn * 0.55));
  snow = max(snow, dust * smoothstep(0.1, 0.42, N0.y) * (0.45 + sn));
  ${inner ? `
  // 바람이 벽에 짓이겨 붙인 눈. 세로로 길게 남는다
  float paste = r2.a * 0.45 + s2.a * 0.35 + r3.a * 0.4;
  snow = max(snow, smoothstep(0.66, 0.78, paste + (sn - 0.2) * 0.3) * smoothstep(0.04, 0.3, N0.y) * 0.95);
  // 물가는 눈에 덮여 둥글다
  vec2 lq = vW.xz - uLake.xy;
  snow = max(snow, smoothstep(9.0, 3.0, vW.y - uLake.w) * step(dot(lq, lq), uLake.z * uLake.z * 1.9));` : ''}
  ${inner ? `// 가까운 땅에서는 점마다 눈이거나 바위다. 어중간하게 섞이면 모래처럼 보인다
  snow = mix(snow, smoothstep(0.40, 0.60, snow + (r2.a - 0.5) * 0.3 + (r1.a - 0.5) * 0.2), 0.86 * kn);` : ''}
  vec2 gs = (s1.rg * 2.0 - 1.0) * 0.62 * kd + (s2.rg * 2.0 - 1.0) * ${inner ? '0.34' : '0.3'};
  vec3 Ns = normalize(N + vec3(gs.x, 0.0, gs.y));

  // 지층마다 빛깔이 조금씩 다르다
  float band = clamp(r2.b * 1.25 - 0.1 + (fract(vW.y * 0.021 + r2.a * 0.7) - 0.5) * 0.28, 0.0, 1.0);
  vec3 rock = mix(vec3(0.040, 0.047, 0.066), vec3(0.098, 0.110, 0.142), band) * (0.42 + 0.72 * r1.b + 0.5 * r3.b);
  // 갈라진 틈은 검다
  rock *= mix(1.0, 0.42 + 0.9 * smoothstep(0.18, 0.5, r3.a), 0.7 * (1.0 - far * 0.5));
  vec3 white = vec3(0.80, 0.86, 0.95) * mix(vec3(0.62, 0.71, 0.86), vec3(1.05), mix(s1.b, 0.62, max(far * 0.6, 0.6 - 0.6 * close))) * (0.82 + 0.26 * s2.b);
  ${inner ? `
  // 발자국과 미끄러진 자리
  vec2 tq = (vW.xz - uTrail.xy) / uTrail.z;
  if (dist < 60.0 && max(abs(tq.x), abs(tq.y)) < 0.48) {
    vec2 tuv = fract(vW.xz / uTrail.z);
    float t0 = texture2D(tTrail, tuv).r;
    if (t0 > 0.02) {
      float e = 1.0 / 512.0;
      vec2 tg = vec2(texture2D(tTrail, tuv + vec2(e, 0.0)).r - texture2D(tTrail, tuv - vec2(e, 0.0)).r, texture2D(tTrail, tuv + vec2(0.0, e)).r - texture2D(tTrail, tuv - vec2(0.0, e)).r);
      Ns = normalize(Ns + vec3(tg.x, 0.0, tg.y) * 1.5);
      white *= 1.0 - t0 * 0.2;
      ao *= 1.0 - t0 * 0.35;
    }
  }
  ` : `
  // 먼 골짜기의 숲
  float wood = smoothstep(1010.0, 640.0, vW.y + (s2.a - 0.5) * 760.0 + (r1.a - 0.5) * 260.0) * smoothstep(0.5, 0.7, N0.y);
  wood *= smoothstep(0.3, 0.62, s2.a * 0.6 + r2.b * 0.55);
  // 가까운 숲은 한 그루씩 뾰족하게 선다. 점보다 작아지면 고르게 섞는다
  float foot = max(length(dX.xz), length(dY.xz));
  float tree = 0.0;
  float leaf = 0.0;
  if (wood > 0.02 && foot < 6.0) {
    vec2 ey = normalize(V.xz + 1e-4);
    vec2 ex = vec2(-ey.y, ey.x);
    // 눈길이 비탈과 이루는 각이 얕을수록 나무가 길게 가린다
    float rise = V.y / max(length(V.xz), 0.05) + dot(N0.xz, ey) / max(N0.y, 0.2);
    float L = clamp(10.0 / max(rise, 0.1), 2.4, 8.0);
    for (int i = 0; i < 2; i++) {
      vec2 tp = vW.xz / 13.0 + float(i) * vec2(0.5, 0.37);
      vec2 tc = floor(tp);
      vec3 th = h33(vec3(tc, 5.0 + float(i)));
      vec2 tf = (fract(tp) - 0.5 - (th.xy - 0.5) * 0.36) * 13.0 - ey * L * 0.4;
      float a = dot(tf, ey);
      float R = 1.5 + 1.3 * th.z;
      float body = a > 0.0 ? sqrt(max(0.0, R * R - a * a * 2.0)) : R * (1.0 + a / L);
      float side = dot(tf, ex);
      if (abs(side) < body && th.z * 0.7 + 0.3 * h21(tc + 7.0) < wood * 1.15) {
        tree = 1.0;
        leaf = side / max(body, 0.1);
      }
    }
    N = normalize(mix(N, vec3(ex.x * leaf + ey.x * 0.5, 0.55, ex.y * leaf + ey.y * 0.5), tree));
    Ns = normalize(mix(Ns, N, tree * smoothstep(6.0, 2.4, foot)));
  }
  wood = mix(tree, wood * 0.42, smoothstep(2.4, 6.0, foot));
  white = mix(white, vec3(0.034, 0.052, 0.06) * (0.6 + 0.9 * s1.b), wood);
  `}

  vec3 al = mix(rock, white, snow);
  float vis = sunHill(vW) * sunCloud(vW) ${inner ? '* sunMan(vW)' : ''};
  float ls = clamp((dot(Ns, uLDir) + 0.16) / 1.16, 0.0, 1.0);
  float lr = max(dot(Nr, uLDir), 0.0);
  // 그늘진 눈은 하늘빛으로 푸르고, 볕이 닿는 곳만 물든다
  vec3 L = uLCol * mix(lr, ls, snow) * vis * mix(1.0, 1.13, snow);
  // 볕과 그늘이 만나는 눈결은 발그레하게 비친다
  float ts = dot(Ns, uLDir);
  L += uLCol * vec3(0.15, 0.022, 0.075) * smoothstep(-0.14, 0.14, ts) * smoothstep(0.66, 0.18, ts) * snow * vis;
  vec3 am = ambient(mix(Nr, Ns, snow)) * mix(0.35, 1.0, ao) * ao;
  // 건너편 볕 든 눈밭이 되비추는 빛
  am *= mix(vec3(1.0), vec3(0.78, 0.97, 1.17), snow * (1.0 - 0.55 * vis));
  am += uLCol * vec3(0.055, 0.045, 0.04) * (1.0 - ao) * smoothstep(-0.2, 0.7, uLDir.y + 0.2);
  vec3 col = al * (L + am ${inner ? '+ lamps(vW, mix(Nr, Ns, snow))' : ''});

  ${inner ? `
  // 호수
  vec2 lk = vW.xz - uLake.xy;
  if (vW.y < uLake.w + 0.25 && dot(lk, lk) < uLake.z * uLake.z * 1.7) {
    vec4 i1 = tileXZ(vW.xz, 1.0 / 23.0, 3.0);
    vec4 i2 = tileXZ(vW.xz, 1.0 / 140.0, 3.0);
    float cover = smoothstep(0.5, 0.62, s2.a * 0.7 + i2.a * 0.5 - 0.02);
    vec3 ice = mix(vec3(0.02, 0.07, 0.11), vec3(0.22, 0.40, 0.47), i1.b * 0.65 + i2.b * 0.3);
    vec3 R = reflect(-V, normalize(vec3((i1.r - 0.5) * 0.05, 1.0, (i1.g - 0.5) * 0.05)));
    float fr = 0.05 + 0.7 * pow(1.0 - max(V.y, 0.0), 4.0);
    vec3 refl = mix(uAmbUp * 1.5, uAmbUp * 0.8 + uLCol * 0.12, smoothstep(0.3, 0.0, R.y));
    vec3 ic = ice * (uLCol * max(uLDir.y, 0.0) * vis * 1.3 + ambient(vec3(0.0, 1.0, 0.0)));
    ic = mix(ic, refl, fr) + uLCol * vis * pow(max(dot(R, uLDir), 0.0), 220.0) * 6.0;
    col = mix(ic, col, cover);
  }
  // 볕이 비껴드는 눈밭의 반짝임
  if (dist < 46.0 && snow > 0.6) {
    vec2 c = floor(vW.xz * 20.0);
    float h = h21(c);
    float tw = pow(max(dot(normalize(V + uLDir), normalize(N + (h33(vec3(c, 1.0)) - 0.5) * 0.9)), 0.0), 60.0);
    col += uLCol * vis * step(0.93, h) * tw * 1.6 * (1.0 - dist / 46.0);
  }
  ` : ''}
  gl_FragColor = vec4(col, dist);
}`;

/** 거리마다 촘촘함이 다른 산. 화면에 든 조각만 골라 한 번에 그린다 */
class Sheet {
  constructor(o) {
    this.o = o;
    const { n, h } = o;
    this.levels = o.levels;
    // 조각마다 가장 낮은 곳과 높은 곳
    this.box = [];
    let c = (n - 1) / P;
    let lo = new Float32Array(c * c);
    let hi = new Float32Array(c * c);
    for (let b = 0; b < c; b++) for (let a = 0; a < c; a++) {
      let m = 1e9;
      let M = -1e9;
      for (let y = b * P; y <= b * P + P; y += 2) for (let x = a * P; x <= a * P + P; x += 2) {
        const v = h[y * n + x];
        if (v < m) m = v;
        if (v > M) M = v;
      }
      lo[b * c + a] = m - o.dx * 2;
      hi[b * c + a] = M + o.dx * 2;
    }
    this.box.push({ c, lo, hi });
    for (let l = 1; l < o.levels; l++) {
      const d = c >> 1;
      const lo2 = new Float32Array(d * d);
      const hi2 = new Float32Array(d * d);
      for (let b = 0; b < d; b++) for (let a = 0; a < d; a++) {
        const i = [(b * 2) * c + a * 2, (b * 2) * c + a * 2 + 1, (b * 2 + 1) * c + a * 2, (b * 2 + 1) * c + a * 2 + 1];
        lo2[b * d + a] = Math.min(...i.map((k) => lo[k]));
        hi2[b * d + a] = Math.max(...i.map((k) => hi[k]));
      }
      c = d;
      lo = lo2;
      hi = hi2;
      this.box.push({ c, lo, hi });
    }
    this.max = 1400;
    this.data = new Float32Array(this.max * 3);
    this.attr = new THREE.InstancedBufferAttribute(this.data, 3);
    this.attr.setUsage(THREE.DynamicDrawUsage);
    this.geo = patch();
    this.geo.setAttribute('aNode', this.attr);
    this.geo.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({ vertexShader: VERT(o.inner), fragmentShader: FRAG(o.inner), uniforms: o.uniforms });
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.b = new THREE.Box3();
  }

  select(eye, frustum) {
    this.count = 0;
    this.ex = eye.x;
    this.ez = eye.z;
    this.fr = frustum;
    const top = this.levels - 1;
    const c = this.box[top].c;
    for (let b = 0; b < c; b++) for (let a = 0; a < c; a++) this.visit(top, a, b);
    this.geo.instanceCount = this.count;
    this.attr.clearUpdateRanges();
    this.attr.addUpdateRange(0, this.count * 3);
    this.attr.needsUpdate = true;
  }

  put(a, b, s) {
    if (this.count >= this.max) return;
    const o = this.count++ * 3;
    this.data[o] = a;
    this.data[o + 1] = b;
    this.data[o + 2] = s;
  }

  /** 발밑은 더 잘게 나눈다 */
  fine(a, b, s, k) {
    const { dx, half } = this.o;
    const w = P * s * dx;
    const x0 = a * dx - half;
    const z0 = b * dx - half;
    if (k > 0) {
      this.b.min.x = x0;
      this.b.min.z = z0;
      this.b.max.x = x0 + w;
      this.b.max.z = z0 + w;
      if (!this.fr.intersectsBox(this.b)) return;
    }
    const ddx = Math.max(x0 - this.ex, 0, this.ex - x0 - w);
    const ddz = Math.max(z0 - this.ez, 0, this.ez - z0 - w);
    if (k < FINE.length && Math.hypot(ddx, ddz) < FINE[k]) {
      const h = (P * s) / 2;
      for (let q = 0; q < 4; q++) this.fine(a + (q & 1) * h, b + (q >> 1) * h, s / 2, k + 1);
      return;
    }
    this.put(a, b, s);
  }

  visit(l, a, b) {
    const { dx, half, r0, hole } = this.o;
    const { c, lo, hi } = this.box[l];
    const s = P * 2 ** l * dx;
    const x0 = a * s - half;
    const z0 = b * s - half;
    // 안쪽 산이 차지한 자리는 비운다
    let cut = 0;
    if (hole) {
      if (x0 >= -hole && x0 + s <= hole && z0 >= -hole && z0 + s <= hole) return;
      cut = x0 < hole && x0 + s > -hole && z0 < hole && z0 + s > -hole;
    }
    const i = b * c + a;
    this.b.min.set(x0, lo[i], z0);
    this.b.max.set(x0 + s, hi[i], z0 + s);
    if (!this.fr.intersectsBox(this.b)) return;
    if (l > 0) {
      const ddx = Math.max(x0 - this.ex, 0, this.ex - x0 - s);
      const ddz = Math.max(z0 - this.ez, 0, this.ez - z0 - s);
      if (cut || Math.hypot(ddx, ddz) < r0 * 2 ** (l - 1)) {
        for (let q = 0; q < 4; q++) this.visit(l - 1, a * 2 + (q & 1), b * 2 + (q >> 1));
        return;
      }
    }
    if (l === 0 && this.o.inner) this.fine(a * P, b * P, 1, 0);
    else this.put(a * P * 2 ** l, b * P * 2 ** l, 2 ** l);
  }
}

export class Terrain {
  constructor(gl, shade, tiles) {
    const nrm = bakeNormals(gl, shade.tH, 2048, N - 1, DX, HALF, true);
    const nrmO = bakeNormals(gl, shade.tO, 1024, ON - 1, ODX, OHALF, false);
    this.nrm = nrm;
    /** 발자국 지도. Trail 이 채운다 */
    this.trail = { value: null };
    this.trailP = { value: new THREE.Vector4(0, 0, 64, 0) };
    const det = new THREE.DataTexture(detail, DN, DN, THREE.RGBAFormat, THREE.FloatType);
    det.wrapS = det.wrapT = THREE.RepeatWrapping;
    det.magFilter = THREE.LinearFilter;
    det.minFilter = THREE.LinearMipmapLinearFilter;
    det.generateMipmaps = true;
    det.needsUpdate = true;
    this.det = det;
    const common = { ...env.uniforms, tDet: { value: det }, tTile: { value: tiles }, tSoft: { value: tiles.soft }, uLake: { value: new THREE.Vector4(LAKE.x, LAKE.z, LAKE.r, LAKE.y) }, tTrail: this.trail, uTrail: this.trailP };
    this.inner = new Sheet({
      n: N, dx: DX, half: HALF, h: land.inner, levels: 5, r0: 380, inner: true,
      uniforms: { ...common, tH: { value: shade.tH }, tNrm: { value: nrm }, uGrid: { value: new THREE.Vector4(HALF, DX, 380, 16) } },
    });
    this.outer = new Sheet({
      n: ON, dx: ODX, half: OHALF, h: land.outer, levels: 5, r0: 6200, hole: HALF, inner: false,
      uniforms: { ...common, tH: { value: shade.tO }, tNrm: { value: nrmO }, uGrid: { value: new THREE.Vector4(OHALF, ODX, 6200, 16) } },
    });
    this.m = new THREE.Matrix4();
    this.f = new THREE.Frustum();
  }

  update(near, far) {
    this.m.multiplyMatrices(near.projectionMatrix, near.matrixWorldInverse);
    this.f.setFromProjectionMatrix(this.m);
    this.inner.select(near.position, this.f);
    this.m.multiplyMatrices(far.projectionMatrix, far.matrixWorldInverse);
    this.f.setFromProjectionMatrix(this.m);
    this.outer.select(far.position, this.f);
  }
}
