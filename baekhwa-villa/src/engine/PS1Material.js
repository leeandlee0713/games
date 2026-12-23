import * as THREE from 'three';

/**
 * PS1 스타일 재질.
 *  - 버텍스를 화면 격자에 스냅해 덜덜 떨리는 폴리곤을 만든다.
 *  - UV를 화면 공간에서 선형 보간(어파인)해 텍스처가 일그러지게 한다.
 *  - 광원은 상자 범위를 가진다. 그림자 없이도 벽 너머로 빛이 새지 않는다.
 * 조명 계산은 의도적으로 감마 공간에서 한다. 당시 콘솔이 그랬다.
 */
export const MAX_LIGHTS = 8;

const vec3s = () => Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3());

export const shared = {
  uTime: { value: 0 },
  uSnap: { value: new THREE.Vector2(118, 88) },
  uAmbient: { value: new THREE.Vector3(0.085, 0.095, 0.115) },
  uFogColor: { value: new THREE.Vector3(0.012, 0.015, 0.02) },
  uFogDensity: { value: 0.14 },
  uExpo: { value: 1.75 },
  uLPos: { value: vec3s() },
  uLCol: { value: vec3s() },
  uLRange: { value: new Array(MAX_LIGHTS).fill(1) },
  uLMin: { value: vec3s() },
  uLMax: { value: vec3s() },
  uFlashPos: { value: new THREE.Vector3() },
  uFlashDir: { value: new THREE.Vector3(0, 0, -1) },
  uFlashCol: { value: new THREE.Vector3() },
};

const VERT = /* glsl */ `
uniform vec2 uSnap;
uniform float uSnapAmt;
uniform vec2 uUvOff;
varying vec2 vUvP;
varying vec3 vUvA;
varying vec3 vW;
varying vec3 vN;
varying vec3 vC;
varying float vDist;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  vN = mat3(modelMatrix) * normal;
  vC = color;
  vec4 cp = projectionMatrix * viewMatrix * wp;
  if (cp.w > 0.05) {
    vec2 ndc = cp.xy / cp.w;
    vec2 snapped = floor(ndc * uSnap + 0.5) / uSnap;
    cp.xy = mix(ndc, snapped, uSnapAmt) * cp.w;
  }
  gl_Position = cp;
  vec2 tuv = uv + uUvOff;
  vUvP = tuv;
  vUvA = vec3(tuv * cp.w, cp.w);
  vDist = length(wp.xyz - cameraPosition);
}`;

const FRAG = /* glsl */ `
#define NL ${MAX_LIGHTS}
uniform sampler2D map;
uniform vec3 uColor;
uniform vec3 uEmit;
uniform float uAffine;
uniform float uCut;
uniform float uDitherA;
uniform float uBoost;
uniform float uFogMul;
uniform float uTime;
uniform vec3 uAmbient;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uExpo;
uniform vec3 uLPos[NL];
uniform vec3 uLCol[NL];
uniform float uLRange[NL];
uniform vec3 uLMin[NL];
uniform vec3 uLMax[NL];
uniform vec3 uFlashPos;
uniform vec3 uFlashDir;
uniform vec3 uFlashCol;
varying vec2 vUvP;
varying vec3 vUvA;
varying vec3 vW;
varying vec3 vN;
varying vec3 vC;
varying float vDist;

float b2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float b4(vec2 a) { return b2(0.5 * a) * 0.25 + b2(a); }

void main() {
  vec2 uvA = vUvA.xy / vUvA.z;
  vec2 uvv = mix(vUvP, uvA, uAffine);
  vec4 tex = texture2D(map, uvv);
  if (tex.a < uCut) discard;
  // 반투명은 섞지 않고 체크무늬로 뚫는다
  if (uDitherA < 0.999 && b4(gl_FragCoord.xy) + 0.03 > uDitherA * max(tex.a, 0.0)) discard;

  vec3 base = tex.rgb * uColor * vC;
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;

  vec3 light = uAmbient * (0.75 + 0.25 * N.y);
  for (int i = 0; i < NL; i++) {
    vec3 inside = step(uLMin[i], vW) * step(vW, uLMax[i]);
    float ok = inside.x * inside.y * inside.z;
    vec3 L = uLPos[i] - vW;
    float d = length(L);
    float att = clamp(1.0 - d / uLRange[i], 0.0, 1.0);
    att *= att;
    float nl = max(dot(N, L / max(d, 0.001)), 0.0) * 0.78 + 0.22;
    light += uLCol[i] * (att * nl * ok);
  }

  vec3 FL = uFlashPos - vW;
  float fd = length(FL);
  FL /= max(fd, 0.001);
  float c = dot(-FL, uFlashDir);
  float cone = smoothstep(0.885, 0.955, c);
  float hot = smoothstep(0.962, 0.992, c);
  float ring = smoothstep(0.90, 0.915, c) - smoothstep(0.915, 0.935, c);
  float spot = cone * 0.62 + hot * 0.55 + ring * 0.12;
  float fatt = 1.0 / (1.0 + 0.10 * fd + 0.075 * fd * fd);
  float fnl = max(dot(N, FL), 0.0) * 0.72 + 0.28;
  light += uFlashCol * (spot * fatt * fnl);
  // 손전등이 새는 약한 주변광
  light += uFlashCol * (0.055 * smoothstep(0.35, 0.95, c) / (1.0 + 0.35 * fd * fd));

  // 밝은 쪽만 부드럽게 눌러 흰 벽이 날아가지 않게 한다
  light *= uExpo;
  light = light / (1.0 + max(light - 0.8, 0.0) * 0.6);

  vec3 col = base * light + base * uEmit;
  col += (base * 0.55 + vec3(0.05, 0.045, 0.01)) * uBoost;

  float fg = vDist * uFogDensity * uFogMul;
  float fog = 1.0 - exp(-fg * fg);
  col = mix(col, uFogColor, clamp(fog, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
}`;

let whiteTex = null;
function white() {
  if (!whiteTex) {
    whiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    whiteTex.needsUpdate = true;
  }
  return whiteTex;
}

const v3 = (c, d) => {
  if (c == null) return new THREE.Vector3(d, d, d);
  if (typeof c === 'number') return new THREE.Vector3(c, c, c);
  if (Array.isArray(c)) return new THREE.Vector3(c[0], c[1], c[2]);
  return c;
};

export function ps1(opts = {}) {
  const m = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    vertexColors: true,
    side: opts.side ?? THREE.FrontSide,
    uniforms: {
      ...shared,
      map: { value: opts.map ?? white() },
      uColor: { value: v3(opts.color, 1) },
      uEmit: { value: v3(opts.emit, 0) },
      uAffine: { value: opts.affine ?? 0.42 },
      uCut: { value: opts.cut ?? 0 },
      uDitherA: { value: opts.dither ?? 1 },
      uBoost: { value: 0 },
      uFogMul: { value: opts.fog ?? 1 },
      uSnapAmt: { value: opts.snap ?? 1 },
      uUvOff: { value: new THREE.Vector2(0, 0) },
    },
  });
  m.name = opts.name ?? 'ps1';
  return m;
}

/** CCTV 모니터 화면 전용. 저해상도 피드를 녹색 단색으로 띄운다. */
export function screenMaterial(tex) {
  const m = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      map: { value: tex },
      uOn: { value: 1 },
      uStatic: { value: 0.08 },
      uBoost: { value: 0 },
    },
    vertexColors: true,
    vertexShader: /* glsl */ `
      uniform vec2 uSnap;
      varying vec2 vUvP;
      void main() {
        vUvP = uv;
        vec4 cp = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        cp.xy = floor(cp.xy / cp.w * uSnap + 0.5) / uSnap * cp.w;
        gl_Position = cp;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform float uTime, uOn, uStatic, uBoost;
      varying vec2 vUvP;
      float h(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      void main() {
        vec2 uv = vUvP;
        float l = dot(texture2D(map, uv).rgb, vec3(0.3, 0.59, 0.11));
        l = pow(clamp(l * 2.1, 0.0, 1.0), 0.78);
        float n = h(floor(uv * vec2(96.0, 72.0)) + floor(uTime * 18.0));
        l = mix(l, n, uStatic);
        l += 0.035 * step(0.5, fract(uv.y * 36.0));
        float roll = smoothstep(0.08, 0.0, abs(fract(uv.y + uTime * 0.13) - 0.5));
        l += roll * 0.05;
        vec2 e = uv * (1.0 - uv);
        l *= clamp(pow(16.0 * e.x * e.y, 0.35), 0.0, 1.0);
        vec3 c = vec3(0.34, 0.86, 0.46) * l + vec3(0.01, 0.035, 0.02);
        gl_FragColor = vec4(mix(vec3(0.02, 0.025, 0.025), c, uOn) + uBoost * 0.06, 1.0);
      }`,
  });
  return m;
}

/**
 * 엔딩의 안테나 TV 화면. map 은 뉴스 화면, over 는 자막 띠, 나머지 값으로 전파 상태를 흉내 낸다.
 * uOn 0 = 꺼짐, 0~1 = 가로줄에서 번쩍 펴지는 중. uStatic 은 전파 잡음, uRoll 은 화면이 위아래로 도는 정도
 */
export function tvMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uSnap: shared.uSnap,
      map: { value: white() },
      over: { value: white() },
      uOn: { value: 0 },
      uStatic: { value: 1 },
      uRoll: { value: 0 },
      uTint: { value: 0.5 },
    },
    vertexColors: true,
    vertexShader: /* glsl */ `
      uniform vec2 uSnap;
      varying vec2 vUvP;
      void main() {
        vUvP = uv;
        vec4 cp = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        cp.xy = floor(cp.xy / cp.w * uSnap + 0.5) / uSnap * cp.w;
        gl_Position = cp;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map, over;
      uniform float uTime, uOn, uStatic, uRoll, uTint;
      varying vec2 vUvP;
      float h(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      vec3 pick(vec2 uv) {
        vec4 o = texture2D(over, uv);
        return mix(texture2D(map, uv).rgb, o.rgb, o.a);
      }
      void main() {
        // 브라운관 유리의 배
        vec2 c = vUvP * 2.0 - 1.0;
        vec2 p = c * (1.0 + 0.07 * (c.yx * c.yx));
        float edge = smoothstep(1.03, 0.97, max(abs(p.x), abs(p.y)));
        // 켜질 때는 가운데 가로줄이 먼저 벌어진다
        float wx = smoothstep(0.0, 0.35, uOn);
        float wy = mix(0.012, 1.0, smoothstep(0.35, 1.0, uOn));
        vec2 q = vec2(p.x / max(wx, 0.001), p.y / wy);
        float inside = step(abs(q.x), 1.0) * step(abs(q.y), 1.0) * step(0.001, uOn);
        vec2 uv = q * 0.5 + 0.5;
        float line = floor(uv.y * 120.0);
        float jit = (h(vec2(line, floor(uTime * 15.0))) - 0.5) * (uStatic * uStatic * 0.16 + 0.0012);
        jit += smoothstep(0.06, 0.0, abs(fract(uv.y - uTime * 0.21) - 0.5)) * uStatic * 0.06;
        uv = vec2(uv.x + jit, fract(uv.y + uRoll));
        float s = 0.0035 + uStatic * 0.022;
        vec3 col = vec3(pick(uv + vec2(s, 0.0)).r, pick(uv).g, pick(uv - vec2(s, 0.0)).b);
        col = mix(vec3(dot(col, vec3(0.3, 0.59, 0.11))), col, 0.72);
        // 전파가 겹쳐 생기는 흐린 두 번째 상
        col += pick(uv + vec2(0.045, 0.0)) * (0.05 + uStatic * 0.1);
        float n = h(floor(uv * vec2(160.0, 120.0)) + floor(uTime * 24.0));
        col = mix(col, vec3(n * n * 1.1), clamp(uStatic, 0.0, 1.0));
        col = mix(col, col * vec3(0.78, 0.92, 1.22) + vec3(0.02, 0.035, 0.07), uTint);
        col *= 0.8 + 0.2 * step(0.5, fract(uv.y * 60.0));
        col += (1.0 - smoothstep(0.35, 1.0, uOn)) * vec3(0.9, 1.0, 1.15) * uOn * 1.6;
        vec3 off = vec3(0.018, 0.022, 0.022) + 0.03 * smoothstep(0.5, 0.0, length(c - vec2(-0.5, 0.55)));
        gl_FragColor = vec4(mix(off, col, inside) * edge, 1.0);
      }`,
  });
}

/** 방 단위로 광원을 관리한다. 매 프레임 카메라에 가까운 여덟 개만 쉐이더로 보낸다. */
export class LightRig {
  constructor() {
    this.lights = [];
    this.power = true;
  }

  add(o) {
    const l = {
      name: o.name,
      pos: new THREE.Vector3(...o.pos),
      color: new THREE.Vector3(...o.color),
      range: o.range ?? 5,
      min: new THREE.Vector3(...(o.min ?? [-999, -999, -999])),
      max: new THREE.Vector3(...(o.max ?? [999, 999, 999])),
      mode: o.mode ?? 'steady',
      mains: o.mains ?? true,
      on: o.on ?? true,
      dead: false,
      gain: o.gain ?? 1,
      level: 1,
      fixture: o.fixture ?? null,
      _t: Math.random() * 10,
      _next: 1 + Math.random() * 4,
      _burst: 0,
      onBlink: null,
    };
    l.base = { on: l.on, mode: l.mode, gain: l.gain, color: l.color.clone() };
    this.lights.push(l);
    return l;
  }

  /** 모든 광원을 처음 놓았을 때로 되돌린다 */
  reset() {
    this.power = true;
    for (const l of this.lights) {
      l.on = l.base.on;
      l.mode = l.base.mode;
      l.gain = l.base.gain;
      l.color.copy(l.base.color);
      l.dead = false;
      l.onBlink = null;
      l._script = null;
    }
  }

  get(name) {
    return this.lights.find((l) => l.name === name);
  }

  /** count 회 뚜렷하게 껐다 켠다. 제4조 이벤트에 쓴다. */
  blink(name, count, period = 0.55) {
    const l = this.get(name);
    if (l) l._script = { left: count, t: 0, period };
  }

  update(dt, calm = false) {
    for (const l of this.lights) {
      l._t += dt;
      let v = 1;
      if (l._script) {
        const s = l._script;
        s.t += dt;
        const ph = s.t / s.period;
        const inOff = ph % 1 < 0.45;
        v = inOff ? 0.03 : 1;
        const idx = Math.floor(ph);
        if (idx !== s.idx) {
          s.idx = idx;
          if (idx < s.left && l.onBlink) l.onBlink(l);
        }
        if (ph >= s.left) l._script = null;
      } else if (l.mode === 'fluoro') {
        v = 0.95 + 0.05 * Math.sin(l._t * 47);
        l._next -= dt;
        if (l._next <= 0) {
          l._burst = 0.12 + Math.random() * 0.3;
          l._next = 3 + Math.random() * 9;
          if (l.onBlink) l.onBlink(l);
        }
        if (l._burst > 0) {
          l._burst -= dt;
          v *= calm ? 0.7 : Math.random() < 0.5 ? 0.25 : 0.9;
        }
      } else if (l.mode === 'dying') {
        l._next -= dt;
        if (l._next <= 0) {
          l._lit = !l._lit;
          l._next = l._lit ? 0.05 + Math.random() * (calm ? 1.6 : 0.5) : 0.1 + Math.random() * 2.4;
          if (l._lit && l.onBlink) l.onBlink(l);
        }
        v = l._lit ? 0.75 : 0.06;
      } else if (l.mode === 'fire') {
        v = 0.75 + 0.18 * Math.sin(l._t * 11.3) + 0.12 * Math.sin(l._t * 23.7 + 1.3);
      } else if (l.mode === 'candle') {
        v = 0.85 + 0.1 * Math.sin(l._t * 7.1) + 0.06 * Math.sin(l._t * 17.9);
      } else if (l.mode === 'alarm') {
        v = 0.25 + 0.75 * Math.max(0, Math.sin(l._t * 3.4));
      }
      const target = l.on && !l.dead && (this.power || !l.mains) ? v * l.gain : 0;
      l.level = target;
      if (l.fixture) {
        const u = l.fixture.uniforms;
        if (u?.uEmit) u.uEmit.value.setScalar(target * 1.15);
      }
    }
  }

  apply(camPos) {
    const list = this.lights
      .filter((l) => l.level > 0.001)
      .map((l) => ({ l, k: l.pos.distanceTo(camPos) - l.range }))
      .sort((a, b) => a.k - b.k)
      .slice(0, MAX_LIGHTS);
    for (let i = 0; i < MAX_LIGHTS; i++) {
      const e = list[i];
      if (e) {
        const l = e.l;
        shared.uLPos.value[i].copy(l.pos);
        shared.uLCol.value[i].copy(l.color).multiplyScalar(l.level);
        shared.uLRange.value[i] = l.range;
        shared.uLMin.value[i].copy(l.min);
        shared.uLMax.value[i].copy(l.max);
      } else {
        shared.uLCol.value[i].set(0, 0, 0);
        shared.uLRange.value[i] = 1;
      }
    }
  }
}
