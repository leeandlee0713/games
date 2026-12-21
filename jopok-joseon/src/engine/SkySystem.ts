import * as THREE from 'three';
import { WEBGPU_BUILD } from './RendererAdapter';
import type { RendererAdapter } from './RendererAdapter';
import type { TimeWeatherSystem } from '../core/TimeWeatherSystem';
import { clamp, lerp, smoothstep } from '../core/MathUtil';
import { setNightGlow, setSeasonState } from './assets/procedural/Materials';

const skyVert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const skyFrag = /* glsl */ `
uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uGround;
uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uSunSize;
uniform vec3 uMoonDir; uniform float uNight; uniform float uTime; uniform float uCloud;
uniform vec3 uGlowA; uniform vec3 uGlowB; uniform vec3 uBelt; uniform float uDusk;
varying vec3 vDir;
float hash(vec3 p){ p = fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float noise(vec2 p){ vec2 i=floor(p); vec2 f=fract(p); f=f*f*(3.0-2.0*f);
  float a=hash(vec3(i,0.)), b=hash(vec3(i+vec2(1,0),0.)), c=hash(vec3(i+vec2(0,1),0.)), d=hash(vec3(i+vec2(1,1),0.));
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y); }
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = h > 0.0 ? mix(uHorizon, uTop, pow(clamp(h,0.0,1.0), 0.55)) : mix(uHorizon, uGround, clamp(-h*4.0,0.0,1.0));
  // 노을·아침놀: 해 쪽 지평선은 붉고 위로 갈수록 금빛, 반대쪽은 분홍 띠와 푸른 지구 그림자
  vec3 sunH = normalize(vec3(uSunDir.x, 0.0, uSunDir.z) + vec3(1e-4));
  vec3 dH = normalize(vec3(d.x, 0.0, d.z) + vec3(1e-4));
  float toward = dot(dH, sunH) * 0.5 + 0.5;
  float hh = clamp(h, 0.0, 1.0);
  if (uDusk > 0.001 && h > -0.08) {
    float low = exp(-hh * 9.0);
    vec3 glow = mix(uGlowB, uGlowA, low);
    float w = uDusk * pow(toward, 1.5) * exp(-hh * 2.0);
    col = mix(col, glow, clamp(w * 1.7, 0.0, 1.0));
    float anti = pow(1.0 - toward, 1.6);
    float belt = uDusk * anti * exp(-pow((hh - 0.1) / 0.075, 2.0));
    col = mix(col, uBelt, belt * 0.6);
    col *= 1.0 - uDusk * anti * exp(-hh * 22.0) * 0.4;
    // 해 쪽 높은 하늘의 보랏빛
    col = mix(col, vec3(0.42, 0.3, 0.5), uDusk * pow(toward, 0.8) * smoothstep(0.18, 0.55, hh) * 0.28);
  }
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 900.0/uSunSize) * 6.0 + pow(sd, 12.0) * 0.35 + pow(sd, 3.0) * 0.55 * uDusk);
  float md = max(dot(d, uMoonDir), 0.0);
  col += vec3(0.85,0.88,0.95) * (smoothstep(0.9993, 0.9996, md) * 1.2 + pow(md, 40.0)*0.08) * uNight;
  if (h > 0.0) {
    vec3 sp = floor(d * 420.0);
    float s = hash(sp);
    float tw = 0.6 + 0.4*sin(uTime*2.0 + s*40.0);
    col += vec3(step(0.9975, s) * tw * uNight * uNight * smoothstep(0.0, 0.25, h));
    vec2 cp = d.xz / (h + 0.15) * 1.6 + vec2(uTime*0.004, uTime*0.002);
    float c = noise(cp*2.0)*0.6 + noise(cp*5.0)*0.3 + noise(cp*11.0)*0.1;
    c = smoothstep(0.55 - uCloud*0.35, 0.95, c) * smoothstep(0.0, 0.2, h);
    vec3 cloudCol = mix(vec3(1.0,0.98,0.94), vec3(0.16,0.17,0.2), uNight) * mix(1.0, 0.62, uCloud);
    // 노을빛 구름: 해 쪽은 불타는 주황·금빛 테, 반대쪽은 분홍·보라
    vec3 duskCloud = mix(vec3(0.62, 0.4, 0.55), mix(uGlowA, vec3(1.0, 0.82, 0.55), 0.35), pow(toward, 1.4));
    duskCloud *= 0.75 + 0.9 * pow(sd, 6.0);
    cloudCol = mix(cloudCol, duskCloud, uDusk * (1.0 - uCloud * 0.55));
    col = mix(col, cloudCol, c * 0.85);
  }
  gl_FragColor = vec4(col, 1.0);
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
  private readonly rainCount = 2600;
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
        uTop: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uGround: { value: new THREE.Color(0x5a5248) },
        uSunDir: { value: this.sunDir },
        uSunColor: { value: new THREE.Color(1, 0.9, 0.7) },
        uSunSize: { value: 1 },
        uMoonDir: { value: new THREE.Vector3(-0.4, 0.6, -0.5).normalize() },
        uNight: { value: 0 },
        uTime: { value: 0 },
        uCloud: { value: 0 },
        uGlowA: { value: new THREE.Color(1, 0.36, 0.12) },
        uGlowB: { value: new THREE.Color(1, 0.7, 0.4) },
        uBelt: { value: new THREE.Color(0.86, 0.55, 0.62) },
        uDusk: { value: 0 },
      },
    });
    if (WEBGPU_BUILD) {
      // WebGPU 빌드: GLSL ShaderMaterial 대신 정점 색 그라데이션 하늘 (해·달·구름 그림은 생략)
      const g = new THREE.SphereGeometry(800, 32, 16);
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 3), 3));
      this.sky = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false }));
    } else {
      this.sky = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 16), this.mat);
    }
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    r.scene.add(this.sky);
    r.scene.background = null;

    const rg = new THREE.BoxGeometry(0.012, 0.9, 0.012);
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
      (u.uGlowA.value as THREE.Color).setRGB(lerp(0.55, 1.0, deep), lerp(0.18, 0.4, deep), lerp(0.2, 0.22, deep));
      (u.uGlowB.value as THREE.Color).setRGB(lerp(0.5, 1.0, deep), lerp(0.34, 0.74, deep), lerp(0.4, 0.5, deep));
      (u.uBelt.value as THREE.Color).setRGB(lerp(0.32, 0.8, deep), lerp(0.28, 0.64, deep), lerp(0.45, 0.8, deep));
    } else {
      (u.uGlowA.value as THREE.Color).setRGB(lerp(0.5, 1.0, deep), lerp(0.08, 0.26, deep), lerp(0.06, 0.05, deep));
      (u.uGlowB.value as THREE.Color).setRGB(lerp(0.55, 1.0, deep), lerp(0.24, 0.58, deep), lerp(0.22, 0.24, deep));
      (u.uBelt.value as THREE.Color).setRGB(lerp(0.34, 0.9, deep), lerp(0.24, 0.52, deep), lerp(0.4, 0.62, deep));
    }
    u.uSunSize.value = 1 + glowK * 1.8;
    (u.uTop.value as THREE.Color)
      .setRGB(lerp(0.28, 0.02, night), lerp(0.48, 0.03, night), lerp(0.78, 0.07, night))
      .lerp(this.tmpC.setRGB(0.42, 0.45, 0.5), cloud * (1 - night))
      .lerp(this.tmpC.setRGB(0.66, 0.69, 0.74), snowAmt * (1 - night) * 0.5)
      .lerp(this.tmpC.setRGB(0.17, 0.19, 0.22), storm * (1 - night) * 0.75)
      .lerp(this.tmpC.setRGB(0.75, 0.78, 0.95), flash * 0.8)
      .lerp(this.tmpC.setRGB(0.12, 0.14, 0.32), glowK * 0.45 * (1 - night * 0.5));
    (u.uHorizon.value as THREE.Color)
      .setRGB(lerp(0.78, 0.06, night), lerp(0.8, 0.07, night), lerp(0.82, 0.11, night))
      .lerp(this.tmpC.setRGB(0.95, 0.55, 0.32), dusk * 0.75 * (1 - storm))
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

    // 조명
    const sunUp = smoothstep(-0.05, 0.25, elev);
    const sun = this.r.sun;
    sun.color.setRGB(1, lerp(0.94, 0.62, dusk), lerp(0.84, 0.42, dusk));
    // 겨울: 낮은 해의 차고 흰 빛
    sun.color.lerp(this.tmpC.setRGB(0.92, 0.95, 1.0), winter * 0.6 * (1 - dusk));
    sun.intensity = 2.6 * sunUp * (1 - cloud * 0.65) * (1 - storm * 0.45);
    const lightDir = elev > -0.02 ? this.sunDir : moonDir;
    if (elev <= -0.02) {
      sun.color.setRGB(0.55, 0.62, 0.85);
      sun.intensity = 0.32 * (1 - cloud * 0.7) * (1 + winter * 0.35);
    }
    this.r.updateSun(focus, lightDir);
    const hemi = this.r.hemi;
    hemi.intensity = lerp(0.95, 0.38, night) * (1 - cloud * 0.15) * (1 - storm * 0.3) * (1 + winter * 0.18) + flash * 2.6;
    hemi.color.setRGB(lerp(0.85, 0.32, night), lerp(0.88, 0.38, night), lerp(0.9, 0.6, night));
    hemi.color.lerp(this.tmpC.setRGB(0.82, 0.88, 1.0), winter * 0.45);
    hemi.color.lerp(this.tmpC.setRGB(0.86, 0.9, 1.0), flash);
    // 놀빛이 땅과 벽을 물들임
    hemi.color.lerp(morning ? this.tmpC.setRGB(0.95, 0.78, 0.72) : this.tmpC.setRGB(1.0, 0.7, 0.55), glowK * 0.45);
    hemi.groundColor.setRGB(lerp(0.42, 0.1, night), lerp(0.36, 0.09, night), lerp(0.28, 0.1, night));
    // 눈 쌓인 땅의 반사광
    hemi.groundColor.lerp(this.tmpC.setRGB(lerp(0.75, 0.2, night), lerp(0.78, 0.22, night), lerp(0.84, 0.28, night)), cover * 0.7);
    this.r.renderer.toneMappingExposure = lerp(1.0, 1.25, night) * (1 + winter * 0.05) + flash * 0.35;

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
    fog.density = (lerp(0.0028, 0.0042, night) + tw.rain01 * 0.006 + storm * 0.006 + snowAmt * 0.0045 + tw.fog01 * 0.016 + dawnMist * 0.0032) * this.fogScale;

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
