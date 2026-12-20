import * as THREE from 'three';
import type { RendererAdapter } from './RendererAdapter';
import type { TimeWeatherSystem } from '../core/TimeWeatherSystem';
import { clamp, lerp, smoothstep } from '../core/MathUtil';
import { setNightGlow } from './assets/procedural/Materials';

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
varying vec3 vDir;
float hash(vec3 p){ p = fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float noise(vec2 p){ vec2 i=floor(p); vec2 f=fract(p); f=f*f*(3.0-2.0*f);
  float a=hash(vec3(i,0.)), b=hash(vec3(i+vec2(1,0),0.)), c=hash(vec3(i+vec2(0,1),0.)), d=hash(vec3(i+vec2(1,1),0.));
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y); }
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = h > 0.0 ? mix(uHorizon, uTop, pow(clamp(h,0.0,1.0), 0.55)) : mix(uHorizon, uGround, clamp(-h*4.0,0.0,1.0));
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 900.0/uSunSize) * 6.0 + pow(sd, 12.0) * 0.35);
  float md = max(dot(d, uMoonDir), 0.0);
  col += vec3(0.85,0.88,0.95) * (smoothstep(0.9993, 0.9996, md) * 1.2 + pow(md, 40.0)*0.08) * uNight;
  if (h > 0.0) {
    vec3 sp = floor(d * 420.0);
    float s = hash(sp);
    float tw = 0.6 + 0.4*sin(uTime*2.0 + s*40.0);
    col += vec3(step(0.9975, s) * tw * uNight * smoothstep(0.0, 0.25, h));
    vec2 cp = d.xz / (h + 0.15) * 1.6 + vec2(uTime*0.004, uTime*0.002);
    float c = noise(cp*2.0)*0.6 + noise(cp*5.0)*0.3 + noise(cp*11.0)*0.1;
    c = smoothstep(0.55 - uCloud*0.35, 0.95, c) * smoothstep(0.0, 0.2, h);
    vec3 cloudCol = mix(vec3(1.0,0.98,0.94), vec3(0.16,0.17,0.2), uNight) * mix(1.0, 0.62, uCloud);
    col = mix(col, cloudCol, c * 0.85);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

/** 하늘 돔·해와 달·별·구름, 시간대별 조명/안개, 비 */
export class SkySystem {
  private sky: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  readonly sunDir = new THREE.Vector3(0.3, 0.8, 0.2);
  private rain: THREE.InstancedMesh;
  private rainData: Float32Array;
  private readonly rainCount = 1600;
  private m4 = new THREE.Matrix4();
  private t = 0;
  private cFogDay = new THREE.Color(0xc9c4b4);
  private cFogDusk = new THREE.Color(0xc79a74);
  private cFogNight = new THREE.Color(0x10141c);
  private cFogRain = new THREE.Color(0x8a9196);
  private tmpC = new THREE.Color();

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
      },
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 16), this.mat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    r.scene.add(this.sky);
    r.scene.background = null;

    const rg = new THREE.BoxGeometry(0.012, 0.9, 0.012);
    const rm = new THREE.MeshBasicMaterial({ color: 0xaab8c4, transparent: true, opacity: 0.38, depthWrite: false, fog: true });
    this.rain = new THREE.InstancedMesh(rg, rm, this.rainCount);
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    this.rainData = new Float32Array(this.rainCount * 3);
    for (let i = 0; i < this.rainCount; i++) {
      this.rainData[i * 3] = (Math.random() - 0.5) * 50;
      this.rainData[i * 3 + 1] = Math.random() * 22;
      this.rainData[i * 3 + 2] = (Math.random() - 0.5) * 50;
    }
    r.scene.add(this.rain);
  }

  update(dt: number, camPos: THREE.Vector3, focus: THREE.Vector3): void {
    this.t += dt;
    const tw = this.time;
    const h = tw.hour;
    // 태양: 동쪽(+x)에서 떠서 남쪽(+z) 하늘을 지나 서쪽(-x)으로
    const dayT = (h - 6.1) / (18.9 - 6.1);
    const az = dayT * Math.PI;
    const elev = tw.sunElevation;
    this.sunDir.set(Math.cos(az), Math.max(-0.4, Math.sin(Math.max(-0.4, elev))), 0.45 + 0.25 * Math.sin(az)).normalize();
    const moonT = ((h + 12 - 6.1 + 24) % 24) / 12.8;
    const moonDir = this.mat.uniforms.uMoonDir.value as THREE.Vector3;
    moonDir.set(Math.cos(moonT * Math.PI), Math.max(0.1, Math.sin(moonT * Math.PI)), 0.5).normalize();

    const night = tw.night01;
    const dusk = clamp(1 - Math.abs(elev - 0.06) / 0.28, 0, 1) * (1 - night * 0.6);
    const cloud = clamp(tw.rain01 * 0.9 + tw.fog01 * 0.6, 0, 1);
    const u = this.mat.uniforms;
    (u.uTop.value as THREE.Color).setRGB(lerp(0.28, 0.02, night), lerp(0.48, 0.03, night), lerp(0.78, 0.07, night)).lerp(this.tmpC.setRGB(0.42, 0.45, 0.5), cloud * (1 - night));
    (u.uHorizon.value as THREE.Color)
      .setRGB(lerp(0.78, 0.06, night), lerp(0.8, 0.07, night), lerp(0.82, 0.11, night))
      .lerp(this.tmpC.setRGB(0.95, 0.55, 0.32), dusk * 0.75)
      .lerp(this.tmpC.setRGB(0.62, 0.64, 0.66), cloud * (1 - night) * 0.8);
    (u.uSunColor.value as THREE.Color).setRGB(1, lerp(0.92, 0.55, dusk), lerp(0.78, 0.3, dusk)).multiplyScalar((1 - cloud * 0.8) * (elev > -0.05 ? 1 : 0));
    u.uNight.value = night * (1 - cloud * 0.85);
    u.uTime.value = this.t;
    u.uCloud.value = cloud;
    this.sky.position.copy(camPos);

    // 조명
    const sunUp = smoothstep(-0.05, 0.25, elev);
    const sun = this.r.sun;
    sun.color.setRGB(1, lerp(0.94, 0.62, dusk), lerp(0.84, 0.42, dusk));
    sun.intensity = 2.6 * sunUp * (1 - cloud * 0.65);
    const lightDir = elev > -0.02 ? this.sunDir : moonDir;
    if (elev <= -0.02) {
      sun.color.setRGB(0.55, 0.62, 0.85);
      sun.intensity = 0.32 * (1 - cloud * 0.7);
    }
    this.r.updateSun(focus, lightDir);
    const hemi = this.r.hemi;
    hemi.intensity = lerp(0.95, 0.38, night) * (1 - cloud * 0.15);
    hemi.color.setRGB(lerp(0.85, 0.32, night), lerp(0.88, 0.38, night), lerp(0.9, 0.6, night));
    hemi.groundColor.setRGB(lerp(0.42, 0.1, night), lerp(0.36, 0.09, night), lerp(0.28, 0.1, night));
    this.r.renderer.toneMappingExposure = lerp(1.0, 1.25, night);

    // 안개
    const fog = this.r.fog;
    fog.color.copy(this.cFogDay).lerp(this.cFogDusk, dusk * 0.7).lerp(this.cFogNight, night).lerp(this.cFogRain, tw.rain01 * (1 - night) * 0.6);
    fog.density = lerp(0.0028, 0.0042, night) + tw.rain01 * 0.006 + tw.fog01 * 0.016;

    setNightGlow(night);

    // 비
    const rainAmt = tw.rain01;
    this.rain.visible = rainAmt > 0.05;
    if (this.rain.visible) {
      const n = Math.floor(this.rainCount * rainAmt);
      this.rain.count = n;
      const fall = 18 * dt;
      for (let i = 0; i < n; i++) {
        let y = this.rainData[i * 3 + 1] - fall;
        if (y < 0) y += 22;
        this.rainData[i * 3 + 1] = y;
        const x = camPos.x + this.rainData[i * 3];
        const z = camPos.z + this.rainData[i * 3 + 2];
        this.m4.makeTranslation(x + tw.wind * (y - 11) * 0.08, camPos.y - 8 + y, z);
        this.rain.setMatrixAt(i, this.m4);
      }
      this.rain.instanceMatrix.needsUpdate = true;
    }
  }
}
