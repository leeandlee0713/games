import * as THREE from 'three';
import { WEBGPU_BUILD } from './RendererAdapter';
import type { RendererAdapter } from './RendererAdapter';
import type { TimeWeatherSystem } from '../core/TimeWeatherSystem';
import { clamp, lerp, smoothstep } from '../core/MathUtil';
import { setNightGlow, setSeasonState } from './assets/procedural/Materials';
import { ATMO, SKY_GLSL } from './Atmosphere';

const skyVert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const skyFrag = /* glsl */ `
uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uSunSize;
uniform vec3 uMoonDir; uniform float uNight; uniform float uTime; uniform float uCloud; uniform float uFlash;
varying vec3 vDir;
${SKY_GLSL}
float hash2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 grad2(vec2 p) {
  // 정수 해시: 칸 경계에서 값이 어긋나 금이 가는 일이 없음
  uvec2 q = uvec2(ivec2(floor(p + 0.5)) + 32768) * uvec2(1597334673u, 3812015801u);
  uint n = (q.x ^ q.y) * 1597334673u;
  n ^= n >> 15; n *= 2246822519u; n ^= n >> 13;
  float a = float(n >> 8) * (6.2831853 / 16777216.0);
  return vec2(cos(a), sin(a));
}
float hash3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec2 p) {
  // 기울기 잡음: 격자 모양이 드러나지 않음
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(grad2(i), f), b = dot(grad2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
  float c = dot(grad2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), d = dot(grad2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
  return clamp(mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 0.85 + 0.5, 0.0, 1.0);
}
const mat2 RT = mat2(0.8, 0.6, -0.6, 0.8);
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p = RT * p * 2.03 + 11.7; a *= 0.5; } return s; }
float fbm3(vec2 p) { float a = 0.55, s = 0.0; for (int i = 0; i < 3; i++) { s += a * noise(p); p = RT * p * 2.03 + 11.7; a *= 0.5; } return s; }
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = jpSky(d);
  float mu = max(dot(d, uSunDir), 0.0);
  float dusk = uSkK.x;
  vec3 add = vec3(0.0);
  // 해: 가장자리로 갈수록 붉게 가라앉는 둥근 해 (HDR 이라 후처리에서 눈부시게 번짐)
  float sr = 0.0105 * uSunSize;
  float sa = acos(clamp(mu, 0.0, 1.0)) / sr;
  float disc = 1.0 - smoothstep(0.92, 1.0, sa);
  add += uSunColor * disc * mix(1.0, 0.55, sa * sa) * 34.0 * smoothstep(-0.05, 0.02, h);
  // 달: 달바다 무늬와 달무리
  float md = max(dot(d, uMoonDir), 0.0);
  float ma = acos(clamp(md, 0.0, 1.0)) / 0.017;
  if (ma < 1.2) {
    vec3 mx = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir));
    vec3 my = cross(uMoonDir, mx);
    vec2 mp = vec2(dot(d, mx), dot(d, my)) / 0.017;
    float sea = smoothstep(0.42, 0.7, fbm3(mp * 1.6 + 4.0));
    float shade = sqrt(max(0.0, 1.0 - min(ma * ma, 1.0))) * 0.35 + 0.65;
    add += vec3(1.0, 0.96, 0.86) * (1.0 - smoothstep(0.94, 1.02, ma)) * shade * mix(2.6, 1.5, sea) * uNight;
  }
  add += vec3(0.5, 0.6, 0.85) * (pow(md, 220.0) * 0.28 + pow(md, 24.0) * 0.05) * uNight;
  if (h > 0.0) {
    // 별과 은하수
    float nn = uNight * uNight * smoothstep(0.0, 0.28, h);
    if (nn > 0.01) {
      vec3 g = d * 190.0;
      vec3 id = floor(g);
      float s = hash3(id);
      if (s > 0.985) {
        vec3 c = id + 0.5 + (vec3(hash3(id + 3.1), hash3(id + 7.7), hash3(id + 5.3)) - 0.5) * 0.5;
        float r = length(g - c);
        float mag = pow((s - 0.985) / 0.015, 6.0) * 2.6 + 0.35;
        float tw = 0.75 + 0.25 * sin(uTime * (1.5 + s * 3.0) + s * 900.0);
        add += mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.86, 0.7), hash3(id + 9.0)) * exp(-r * r * 22.0) * mag * tw * nn;
      }
      float band = exp(-pow(dot(d, normalize(vec3(0.55, 0.35, -0.75))) / 0.2, 2.0));
      float mw = fbm(vec2(atan(d.x, d.z) * 3.0, d.y * 5.0));
      add += vec3(0.1, 0.12, 0.19) * band * smoothstep(0.3, 0.8, mw) * nn * 0.75;
    }
    // 뭉게구름: 해 쪽을 한 번 더 더듬어 볕 든 면과 그늘진 배를 나눔
    float fadeH = smoothstep(0.015, 0.16, h);
    vec2 cp = d.xz / (h + 0.13) * 0.85 + vec2(uTime * 0.0042, uTime * 0.0021);
    float base = fbm(cp * 1.5);
    float lo = mix(0.53, 0.2, uCloud), hi = mix(0.78, 0.62, uCloud);
    float dens = smoothstep(lo, hi, base) * fadeH;
    vec2 toS = normalize(uSunDir.xz / max(uSunDir.y + 0.35, 0.2) - d.xz / (h + 0.13) + 1e-3);
    float shadowD = smoothstep(lo, hi + 0.1, fbm3(cp * 1.5 + toS * 0.16) * 1.04);
    float lit = exp(-shadowD * 1.7) * mix(1.0, 0.45, dens * 0.6);
    vec3 sunC = mix(uSunColor * 1.25, mix(uSkGlowA, uSkGlowB, 0.55) * 1.5, dusk);
    vec3 shC = mix(uSkTop * 0.5 + uSkHor * 0.42, uSkBelt * 0.36 + uSkTop * 0.25, dusk);
    vec3 cc = shC + sunC * lit * 0.95;
    cc += sunC * pow(mu, 9.0) * (1.0 - dens) * 1.5;
    cc = mix(cc, vec3(0.055, 0.065, 0.095) + vec3(0.12, 0.14, 0.19) * pow(md, 6.0), uNight);
    cc = mix(cc, vec3(dot(cc, vec3(0.333))) * mix(0.82, 0.62, uCloud), uCloud * 0.75);
    cc += vec3(0.8, 0.85, 1.0) * uFlash * dens * 1.4;
    // 높은 새털구름
    vec2 hp = d.xz / (h + 0.3) * vec2(1.1, 3.4) + vec2(uTime * 0.0016, 0.0);
    float ci = smoothstep(0.52, 0.9, fbm(RT * hp * 1.7)) * smoothstep(0.05, 0.3, h) * (1.0 - uCloud) * 0.55;
    vec3 ciC = mix(uSkHor * 1.15 + uSunColor * 0.2, mix(uSkGlowB, uSkGlowA, 0.35) * 1.2, dusk);
    ciC = mix(ciC, vec3(0.05, 0.06, 0.09), uNight);
    col = mix(col + add * (1.0 - ci * 0.6), ciC, ci * (1.0 - disc));
    col = mix(col, cc, dens * 0.94);
  } else col += add;
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
  #include <colorspace_fragment>
}`;

/** 하늘 돔·해와 달·별·구름, 시간대별 조명/안개, 비·폭우·번개, 눈 */
export class SkySystem {
  /** M4: 한양 밖에서는 안개를 옅게, 하늘 구를 크게 */
  fogScale = 1;
  /** 실내에 있으면 비·눈을 그리지 않음 */
  indoor = false;
  skyScale = 1;
  private sky: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  readonly sunDir = new THREE.Vector3(0.3, 0.8, 0.2);
  private rain: THREE.InstancedMesh;
  private rainData: Float32Array;
  private readonly rainCount = 4200;
  private snow: THREE.InstancedMesh;
  /** 눈송이: [dx, y, dz, phase] (카메라 기준 상자 안에서 감김) */
  private snowData: Float32Array;
  private readonly snowCount = 1500;
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private sc = new THREE.Vector3(1, 1, 1);
  private eul = new THREE.Euler();
  private t = 0;
  private cFogDay = new THREE.Color(0xc9c4b4);
  private cFogDusk = new THREE.Color(0xc79a74);
  private cFogNight = new THREE.Color(0x10141c);
  private cFogRain = new THREE.Color(0x8a9196);
  private cFogStorm = new THREE.Color(0x4e565e);
  private cFogSnow = new THREE.Color(0xdfe4ea);
  private cFogSnowNight = new THREE.Color(0x2a3038);
  private tmpC = new THREE.Color();
  private tmpC2 = new THREE.Color();
  /** 번개: 남은 섬광 시간(초) · 다음 번개까지 · 섬광 세기 */
  private flashT = 0;
  private flashDur = 0.35;
  private flashK = 0;
  private nextBolt = 6;
  /**
   * 번개가 칠 때 호출 (엔진이 천둥소리를 연결). delaySec = 섬광 뒤 천둥까지 권장 지연(거리), intensity01 = 세기.
   * 예: sky.onLightning = (d, k) => setTimeout(() => audio.thunder(k), d * 1000)
   */
  onLightning?: (delaySec: number, intensity01: number) => void;
  /** true 면 매 프레임 TimeWeatherSystem 의 season·snowCover·wetness 로 공유 머티리얼 계절을 맞춤 (AssetRegistry.setSeason 과 같은 효과, GLB 잎 숨김 제외) */
  autoSeason = true;

  constructor(private r: RendererAdapter, private time: TimeWeatherSystem) {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: skyVert,
      fragmentShader: skyFrag,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        // 하늘 바탕색은 안개·물과 같은 유니폼을 씀
        uTop: ATMO.uSkTop,
        uHorizon: ATMO.uSkHor,
        uGround: ATMO.uSkGnd,
        uSunDir: { value: this.sunDir },
        uSunColor: { value: new THREE.Color(1, 0.9, 0.7) },
        uSunSize: { value: 1 },
        uMoonDir: { value: new THREE.Vector3(-0.4, 0.6, -0.5).normalize() },
        uNight: { value: 0 },
        uTime: { value: 0 },
        uCloud: { value: 0 },
        uFlash: { value: 0 },
        uGlowA: ATMO.uSkGlowA,
        uGlowB: ATMO.uSkGlowB,
        uBelt: ATMO.uSkBelt,
        uDusk: { value: 0 },
      },
    });
    if (WEBGPU_BUILD) {
      // WebGPU 빌드: GLSL ShaderMaterial 대신 정점 색 그라데이션 하늘 (해·달·구름 그림은 생략)
      const g = new THREE.SphereGeometry(800, 32, 16);
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 3), 3));
      this.sky = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false }));
    } else {
      this.sky = new THREE.Mesh(new THREE.SphereGeometry(800, 48, 24), this.mat);
    }
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    r.scene.add(this.sky);
    r.scene.background = null;

    const rg = new THREE.BoxGeometry(0.007, 0.75, 0.007);
    const rm = new THREE.MeshBasicMaterial({ color: 0xaab8c4, transparent: true, opacity: 0.38, depthWrite: false, fog: true });
    this.rain = new THREE.InstancedMesh(rg, rm, this.rainCount);
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    this.rain.count = 0;
    this.rainData = new Float32Array(this.rainCount * 3);
    for (let i = 0; i < this.rainCount; i++) {
      this.rainData[i * 3] = (Math.random() - 0.5) * 50;
      this.rainData[i * 3 + 1] = Math.random() * 22;
      this.rainData[i * 3 + 2] = (Math.random() - 0.5) * 50;
    }
    r.scene.add(this.rain);

    // 눈송이: 작은 팔면체 (8 삼각형) — 1500개 = 1.2만 삼각형
    const sg = new THREE.OctahedronGeometry(0.024, 0);
    const sm = new THREE.MeshBasicMaterial({ color: 0xf4f7fb, transparent: true, opacity: 0.9, depthWrite: false, fog: true });
    this.snow = new THREE.InstancedMesh(sg, sm, this.snowCount);
    this.snow.frustumCulled = false;
    this.snow.visible = false;
    this.snow.count = 0;
    this.snowData = new Float32Array(this.snowCount * 4);
    for (let i = 0; i < this.snowCount; i++) {
      this.snowData[i * 4] = (Math.random() - 0.5) * SNOW_BOX;
      this.snowData[i * 4 + 1] = Math.random() * SNOW_H;
      this.snowData[i * 4 + 2] = (Math.random() - 0.5) * SNOW_BOX;
      this.snowData[i * 4 + 3] = Math.random() * Math.PI * 2;
    }
    r.scene.add(this.snow);
  }

  /** 번개 섬광 강도 0~1 (HUD·후처리용) */
  get lightning01(): number {
    return this.flashK;
  }

  /** 즉시 번개 한 번 (디버그·연출) */
  strike(intensity01 = 1): void {
    const k = clamp(intensity01, 0.2, 1);
    this.flashDur = 0.28 + Math.random() * 0.22;
    this.flashT = this.flashDur;
    this.flashPeak = k;
    this.onLightning?.(0.6 + (1 - k) * 4 + Math.random() * 1.5, k);
  }
  private flashPeak = 1;

  /** WebGPU 빌드: 셰이더와 같은 식(지평선→천정 pow 0.55, 땅 쪽 ×4)으로 정점 색을 칠함 */
  private paintSky(): void {
    const u = this.mat.uniforms;
    const top = u.uTop.value as THREE.Color;
    const hor = u.uHorizon.value as THREE.Color;
    const gnd = u.uGround.value as THREE.Color;
    const geo = this.sky.geometry;
    const pos = geo.getAttribute('position');
    const col = geo.getAttribute('color') as THREE.BufferAttribute;
    const c = this.tmpC;
    const dusk = u.uDusk.value as number;
    const ga = u.uGlowA.value as THREE.Color, gb = u.uGlowB.value as THREE.Color, belt = u.uBelt.value as THREE.Color;
    const sl = Math.hypot(this.sunDir.x, this.sunDir.z) || 1;
    const shx = this.sunDir.x / sl, shz = this.sunDir.z / sl;
    const g2 = this.tmpC2;
    for (let i = 0; i < pos.count; i++) {
      const h = pos.getY(i) / 800;
      if (h > 0) c.copy(hor).lerp(top, Math.pow(Math.min(1, h), 0.55));
      else c.copy(hor).lerp(gnd, Math.min(1, -h * 4));
      if (dusk > 0.001 && h > -0.08) {
        const px = pos.getX(i), pz = pos.getZ(i), pl = Math.hypot(px, pz) || 1;
        const toward = ((px / pl) * shx + (pz / pl) * shz) * 0.5 + 0.5;
        const hh = Math.max(0, Math.min(1, h));
        g2.copy(gb).lerp(ga, Math.exp(-hh * 9));
        c.lerp(g2, Math.min(1, dusk * Math.pow(toward, 1.5) * Math.exp(-hh * 2.0) * 1.7));
        const anti = Math.pow(1 - toward, 1.6);
        c.lerp(belt, dusk * anti * Math.exp(-(((hh - 0.1) / 0.075) ** 2)) * 0.6);
        c.multiplyScalar(1 - dusk * anti * Math.exp(-hh * 22) * 0.4);
      }
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  }

  update(dt: number, camPos: THREE.Vector3, focus: THREE.Vector3): void {
    if (WEBGPU_BUILD) this.paintSky();
    this.t += dt;
    const tw = this.time;
    const h = tw.hour;
    const storm = clamp(tw.storm01 ?? 0, 0, 1);
    const snowAmt = clamp(tw.snow01 ?? 0, 0, 1);
    const cover = clamp(tw.snowCover ?? 0, 0, 1);
    const season = tw.season ?? 'summer';
    // 겨울빛: 계절 + 쌓인 눈 반사
    const winter = Math.max(season === 'winter' ? 0.7 : 0, cover);
    if (this.autoSeason) setSeasonState(season, cover, tw.wetness ?? tw.rain01);

    // 태양: 동쪽(+x)에서 떠서 남쪽(+z) 하늘을 지나 서쪽(-x)으로
    const dayT = (h - 6.1) / (18.9 - 6.1);
    const az = dayT * Math.PI;
    const elev = tw.sunElevation;
    this.sunDir.set(Math.cos(az), Math.max(-0.4, Math.sin(Math.max(-0.4, elev))), 0.45 + 0.25 * Math.sin(az)).normalize();
    const moonT = ((h + 12 - 6.1 + 24) % 24) / 12.8;
    const moonDir = this.mat.uniforms.uMoonDir.value as THREE.Vector3;
    moonDir.set(Math.cos(moonT * Math.PI), Math.max(0.1, Math.sin(moonT * Math.PI)), 0.5).normalize();

    // 번개
    this.updateLightning(dt, storm);
    const flash = this.flashK;

    const night = tw.night01;
    const dusk = clamp(1 - Math.abs(elev - 0.06) / 0.28, 0, 1) * (1 - night * 0.6);
    const cloud = clamp(tw.rain01 * 0.9 + tw.fog01 * 0.6 + snowAmt * 0.75 + storm * 0.3, 0, 1);
    const u = this.mat.uniforms;
    // 노을: 해 뜨기 직전~아침놀, 저녁놀~해 진 뒤 잔광까지 (흐리면 옅게)
    const morning = h < 12;
    const glowK = smoothstep(-0.3, -0.04, elev) * (1 - smoothstep(0.12, 0.45, elev)) * (1 - cloud * 0.75) * (1 - storm);
    const deep = smoothstep(-0.28, 0.02, elev); // 해가 깊이 잠길수록 핏빛·어둡게
    u.uDusk.value = glowK;
    if (morning) {
      (u.uGlowA.value as THREE.Color).setRGB(lerp(0.5, 0.95, deep), lerp(0.16, 0.33, deep), lerp(0.18, 0.16, deep));
      (u.uGlowB.value as THREE.Color).setRGB(lerp(0.44, 0.92, deep), lerp(0.28, 0.6, deep), lerp(0.34, 0.36, deep));
      (u.uBelt.value as THREE.Color).setRGB(lerp(0.28, 0.62, deep), lerp(0.24, 0.46, deep), lerp(0.4, 0.62, deep));
    } else {
      (u.uGlowA.value as THREE.Color).setRGB(lerp(0.42, 0.95, deep), lerp(0.06, 0.2, deep), lerp(0.05, 0.03, deep));
      (u.uGlowB.value as THREE.Color).setRGB(lerp(0.45, 0.92, deep), lerp(0.18, 0.42, deep), lerp(0.18, 0.13, deep));
      (u.uBelt.value as THREE.Color).setRGB(lerp(0.28, 0.62, deep), lerp(0.19, 0.33, deep), lerp(0.34, 0.46, deep));
    }
    u.uSunSize.value = 1 + glowK * 1.1;
    u.uFlash.value = flash;
    (u.uTop.value as THREE.Color)
      .setRGB(lerp(0.12, 0.008, night), lerp(0.3, 0.014, night), lerp(0.7, 0.04, night))
      .lerp(this.tmpC.setRGB(0.42, 0.45, 0.5), cloud * (1 - night))
      .lerp(this.tmpC.setRGB(0.66, 0.69, 0.74), snowAmt * (1 - night) * 0.5)
      .lerp(this.tmpC.setRGB(0.17, 0.19, 0.22), storm * (1 - night) * 0.75)
      .lerp(this.tmpC.setRGB(0.75, 0.78, 0.95), flash * 0.8)
      .lerp(this.tmpC.setRGB(0.12, 0.14, 0.32), glowK * 0.45 * (1 - night * 0.5));
    (u.uHorizon.value as THREE.Color)
      .setRGB(lerp(0.66, 0.028, night), lerp(0.78, 0.038, night), lerp(0.92, 0.075, night))
      .lerp(this.tmpC.setRGB(0.74, 0.38, 0.22), dusk * 0.75 * (1 - storm))
      .lerp(this.tmpC.setRGB(0.62, 0.64, 0.66), cloud * (1 - night) * 0.8)
      .lerp(this.tmpC.setRGB(0.86, 0.88, 0.91), snowAmt * (1 - night) * 0.6)
      .lerp(this.tmpC.setRGB(0.3, 0.33, 0.36), storm * (1 - night) * 0.7)
      .lerp(this.tmpC.setRGB(0.85, 0.87, 1.0), flash * 0.7);
    (u.uSunColor.value as THREE.Color).setRGB(1, lerp(0.92, 0.55, dusk), lerp(0.78, 0.3, dusk)).multiplyScalar((1 - cloud * 0.8) * (elev > -0.05 ? 1 : 0));
    u.uNight.value = night * (1 - cloud * 0.85) * (1 - flash);
    u.uTime.value = this.t;
    u.uCloud.value = cloud;
    this.sky.position.copy(camPos);
    this.sky.scale.setScalar(this.skyScale);

    // 대기: 안개·먼 산·물이 함께 쓰는 값
    ATMO.uSkSun.value.copy(this.sunDir);
    (ATMO.uSkGnd.value as THREE.Color).setRGB(lerp(0.36, 0.015, night), lerp(0.35, 0.018, night), lerp(0.33, 0.028, night)).lerp(this.tmpC.setRGB(0.5, 0.3, 0.22), glowK * 0.4);
    ATMO.uSkMie.value.copy(u.uSunColor.value as THREE.Color);
    const clear = (1 - cloud) * (1 - storm);
    ATMO.uSkK.value.set(glowK, (0.34 + glowK * 0.3) * clear * smoothstep(-0.12, 0.02, elev), 1 - Math.max(cloud * 0.8, night * 0.5), night);
    ATMO.uJpTime.value.set(this.t, clamp(tw.wind, 0, 3), storm, 0);

    // 조명
    const sunUp = smoothstep(-0.05, 0.25, elev);
    const sun = this.r.sun;
    sun.color.setRGB(1, lerp(0.93, 0.5, dusk), lerp(0.79, 0.2, dusk));
    // 겨울: 낮은 해의 차고 흰 빛
    sun.color.lerp(this.tmpC.setRGB(0.92, 0.95, 1.0), winter * 0.6 * (1 - dusk));
    sun.intensity = (WEBGPU_BUILD ? 2.6 : lerp(4.3, 3.9, dusk)) * sunUp * (1 - cloud * 0.86) * (1 - storm * 0.45);
    const lightDir = elev > -0.02 ? this.sunDir : moonDir;
    if (elev <= -0.02) {
      sun.color.setRGB(0.55, 0.62, 0.85);
      sun.intensity = (WEBGPU_BUILD ? 0.32 : 0.85) * smoothstep(-0.02, -0.12, elev) * (1 - cloud * 0.7) * (1 + winter * 0.35);
    }
    this.r.updateSun(focus, lightDir);
    const hemi = this.r.hemi;
    hemi.intensity = lerp(WEBGPU_BUILD ? 0.95 : 1.25, WEBGPU_BUILD ? 0.42 : 0.55, night) * (1 + cloud * 0.22) * (1 - storm * 0.45) * (1 + winter * 0.18) + flash * 2.6;
    if (WEBGPU_BUILD) hemi.color.setRGB(lerp(0.85, 0.32, night), lerp(0.88, 0.38, night), lerp(0.9, 0.6, night));
    // 그늘에는 푸른 하늘빛, 흐리면 고른 잿빛
    else hemi.color.setRGB(lerp(0.62, 0.3, night), lerp(0.77, 0.38, night), lerp(1.0, 0.66, night)).lerp(this.tmpC.setRGB(0.84, 0.87, 0.92), cloud * (1 - night));
    hemi.color.lerp(this.tmpC.setRGB(0.82, 0.88, 1.0), winter * 0.45);
    hemi.color.lerp(this.tmpC.setRGB(0.86, 0.9, 1.0), flash);
    // 놀빛이 땅과 벽을 물들임
    hemi.color.lerp(morning ? this.tmpC.setRGB(0.95, 0.78, 0.72) : this.tmpC.setRGB(1.0, 0.7, 0.55), glowK * 0.45);
    hemi.groundColor.setRGB(lerp(0.42, 0.1, night), lerp(0.36, 0.09, night), lerp(0.28, 0.1, night));
    // 눈 쌓인 땅의 반사광
    hemi.groundColor.lerp(this.tmpC.setRGB(lerp(0.75, 0.2, night), lerp(0.78, 0.22, night), lerp(0.84, 0.28, night)), cover * 0.7);
    this.r.renderer.toneMappingExposure = lerp(1.0, 1.25, night) * (1 - glowK * 0.16) * (1 + winter * 0.05) + flash * 0.35;

    // 안개
    const fog = this.r.fog;
    fog.color.copy(this.cFogDay).lerp(this.cFogDusk, dusk * 0.7 * (1 - storm)).lerp(this.cFogNight, night)
      .lerp(this.cFogRain, tw.rain01 * (1 - night) * 0.6)
      .lerp(this.cFogStorm, storm * (1 - night) * 0.7)
      .lerp(night > 0.5 ? this.cFogSnowNight : this.cFogSnow, snowAmt * 0.6)
      .lerp(this.tmpC.setRGB(0.8, 0.83, 0.95), flash * 0.6)
      .lerp(morning ? this.tmpC.setRGB(0.86, 0.7, 0.66) : this.tmpC.setRGB(0.86, 0.52, 0.38), glowK * 0.55 * deep);
    // 새벽 물안개 (해 뜰 무렵 낮게 깔렸다가 아침 햇살에 걷힘)
    const dawnMist = smoothstep(4.6, 5.8, h) * (1 - smoothstep(7.2, 9.0, h)) * (1 - tw.rain01);
    fog.density = (lerp(WEBGPU_BUILD ? 0.0028 : 0.0021, 0.0036, night) + tw.rain01 * 0.006 + storm * 0.006 + snowAmt * 0.0045 + tw.fog01 * 0.016 + dawnMist * 0.0014) * this.fogScale;

    // 땅에 깔리는 물안개: 새벽·해 질 녘·비 온 뒤
    const mist = dawnMist * 0.0045 + glowK * 0.0016 + tw.fog01 * 0.02 + tw.rain01 * 0.003 + night * 0.001;
    ATMO.uFogH.value.set(focus.y - 1, 0.16, this.indoor ? 0 : mist * (0.5 + 0.5 * this.fogScale), this.indoor ? 0.35 : 1);
    // 흘러가는 구름 그늘
    const cs = ATMO.uCloudSh.value;
    cs.x += dt * (0.008 + tw.wind * 0.006);
    cs.y += dt * (0.003 + tw.wind * 0.002);
    cs.z = this.indoor ? 0 : 0.5 * clear * sunUp * (1 - night);
    const post = this.r.post;
    if (post) {
      post.sunDir.copy(this.sunDir);
      post.rayTint.copy(sun.color).lerp(this.tmpC.setRGB(1, 0.86, 0.62), 0.3);
      post.rays = this.indoor ? 0 : (0.08 + glowK * 0.17 + dawnMist * 0.2) * clear * smoothstep(-0.1, 0.03, elev);
      post.night = night;
      post.dusk = glowK;
      post.saturation = 1.14 + glowK * 0.1 - night * 0.06;
      post.bloom = 0.5 + night * 0.35 + glowK * 0.15;
    }

    setNightGlow(night);

    this.updateRain(dt, camPos, this.indoor ? 0 : storm);
    this.updateSnow(dt, camPos, this.indoor ? 0 : snowAmt);
  }

  private updateLightning(dt: number, storm: number): void {
    if (storm > 0.35) {
      this.nextBolt -= dt * storm;
      if (this.nextBolt <= 0) {
        this.nextBolt = 4 + Math.random() * 12;
        this.strike(0.35 + Math.random() * 0.65);
      }
    } else if (this.nextBolt < 3) this.nextBolt = 3 + Math.random() * 6;
    if (this.flashT > 0) {
      this.flashT = Math.max(0, this.flashT - dt);
      const p = 1 - this.flashT / this.flashDur;
      // 두 번 번쩍임 (주 섬광 → 잠깐 어둡 → 약한 재섬광)
      const env = p < 0.18 ? 1 : p < 0.32 ? 0.25 : p < 0.45 ? 0.75 : Math.max(0, 1 - (p - 0.45) / 0.55) * 0.5;
      this.flashK = env * this.flashPeak;
    } else this.flashK = 0;
  }

  private updateRain(dt: number, camPos: THREE.Vector3, storm: number): void {
    const tw = this.time;
    const rainAmt = this.indoor ? 0 : tw.rain01;
    this.rain.visible = rainAmt > 0.05;
    if (!this.rain.visible) {
      this.rain.count = 0;
      return;
    }
    const n = Math.min(this.rainCount, Math.floor(this.rainCount * rainAmt * (0.6 + 0.4 * storm)));
    this.rain.count = n;
    const speed = 18 + storm * 12;
    const fall = speed * dt;
    // 폭우: 바람에 비스듬히 (모든 빗줄기 같은 기울기)
    const windX = tw.wind * (1 + storm * 4);
    const tilt = Math.atan2(windX, speed);
    this.q.setFromEuler(this.eul.set(0, 0, -tilt));
    const len = 1 + storm * 0.6;
    this.sc.set(1, len, 1);
    const drift = Math.tan(tilt);
    const mat = this.rain.material as THREE.MeshBasicMaterial;
    mat.opacity = 0.38 + storm * 0.14;
    for (let i = 0; i < n; i++) {
      let y = this.rainData[i * 3 + 1] - fall;
      if (y < 0) y += 22;
      this.rainData[i * 3 + 1] = y;
      const x = camPos.x + this.rainData[i * 3];
      const z = camPos.z + this.rainData[i * 3 + 2];
      this.v.set(x + drift * (y - 11), camPos.y - 8 + y, z);
      this.m4.compose(this.v, this.q, this.sc);
      this.rain.setMatrixAt(i, this.m4);
    }
    this.rain.instanceMatrix.needsUpdate = true;
  }

  private updateSnow(dt: number, camPos: THREE.Vector3, snowAmt: number): void {
    this.snow.visible = snowAmt > 0.05;
    if (!this.snow.visible) {
      this.snow.count = 0;
      return;
    }
    const n = Math.min(this.snowCount, Math.floor(this.snowCount * clamp((snowAmt - 0.05) / 0.75, 0, 1)));
    this.snow.count = n;
    const wind = this.time.wind;
    const t = this.t;
    const D = this.snowData;
    const half = SNOW_BOX / 2;
    // 카메라 기준으로 감싸 돌림 (카메라가 움직여도 눈송이는 세계 공간에 남는 느낌)
    const cx = camPos.x, cz = camPos.z;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const ph = D[o + 3];
      let y = D[o + 1] - (0.9 + (ph % 1) * 0.6) * dt;
      if (y < 0) y += SNOW_H;
      D[o + 1] = y;
      // 바람에 날림 + 흔들림
      D[o] += (wind * 1.2 + Math.sin(t * 0.7 + ph) * 0.35) * dt;
      D[o + 2] += Math.cos(t * 0.53 + ph * 1.7) * 0.3 * dt;
      // 세계 좌표 → 카메라 둘레 상자로 감기
      let wx = D[o] - cx;
      let wz = D[o + 2] - cz;
      wx -= Math.floor((wx + half) / SNOW_BOX) * SNOW_BOX;
      wz -= Math.floor((wz + half) / SNOW_BOX) * SNOW_BOX;
      D[o] = cx + wx;
      D[o + 2] = cz + wz;
      this.v.set(D[o], camPos.y - 6 + y, D[o + 2]);
      const s = 0.7 + (ph % 0.6);
      this.m4.makeRotationY(ph + t * 0.8);
      this.m4.scale(this.sc.set(s, s, s));
      this.m4.setPosition(this.v);
      this.snow.setMatrixAt(i, this.m4);
    }
    this.snow.instanceMatrix.needsUpdate = true;
  }
}

const SNOW_BOX = 44;
const SNOW_H = 18;
