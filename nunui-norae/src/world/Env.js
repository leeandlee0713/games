import * as THREE from 'three';
import { clamp, lerp, smooth } from '../engine/math.js';
import { CLOUD_DEEP, LAMPS } from '../engine/glsl.js';

const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/**
 * 해의 높이(도)마다 정한 빛깔. 사이는 부드럽게 섞는다.
 * sun 햇빛, up 위에서 오는 하늘빛, lo 아래에서 되비치는 빛, zen/mid 하늘 위와 가운데,
 * hs/ha 해가 있는 쪽과 반대쪽 지평선, fs/fa 해 쪽과 반대쪽 먼 안개, glow 해무리, cl/cs 구름의 밝은 면과 그늘
 */
const KEYS = [
  { e: -18, sun: [0, 0, 0], up: [0.030, 0.048, 0.110], lo: [0.012, 0.019, 0.044], zen: [0.006, 0.012, 0.040], mid: [0.014, 0.028, 0.080], hs: [0.030, 0.050, 0.115], ha: [0.024, 0.042, 0.100], fs: [0.030, 0.048, 0.105], fa: [0.022, 0.038, 0.090], glow: [0, 0, 0], cl: [0.10, 0.14, 0.26], cs: [0.022, 0.034, 0.078] },
  { e: -9, sun: [0, 0, 0], up: [0.050, 0.080, 0.195], lo: [0.022, 0.030, 0.072], zen: [0.012, 0.026, 0.090], mid: [0.040, 0.062, 0.175], hs: [0.260, 0.120, 0.150], ha: [0.052, 0.072, 0.170], fs: [0.150, 0.100, 0.150], fa: [0.050, 0.070, 0.165], glow: [0.16, 0.06, 0.05], cl: [0.15, 0.14, 0.26], cs: [0.045, 0.060, 0.140] },
  { e: -4, sun: [0, 0, 0], up: [0.090, 0.128, 0.310], lo: [0.056, 0.056, 0.120], zen: [0.028, 0.058, 0.185], mid: [0.130, 0.140, 0.320], hs: [0.880, 0.330, 0.190], ha: [0.190, 0.160, 0.310], fs: [0.480, 0.240, 0.230], fa: [0.130, 0.140, 0.290], glow: [0.50, 0.17, 0.08], cl: [0.42, 0.26, 0.34], cs: [0.100, 0.110, 0.230] },
  { e: 0, sun: [0.95, 0.25, 0.07], up: [0.122, 0.172, 0.400], lo: [0.098, 0.086, 0.160], zen: [0.052, 0.100, 0.290], mid: [0.290, 0.240, 0.420], hs: [1.350, 0.480, 0.170], ha: [0.420, 0.270, 0.420], fs: [0.820, 0.370, 0.230], fa: [0.250, 0.220, 0.400], glow: [1.00, 0.33, 0.09], cl: [1.05, 0.43, 0.29], cs: [0.165, 0.160, 0.335] },
  { e: 5, sun: [2.02, 0.78, 0.36], up: [0.138, 0.218, 0.480], lo: [0.112, 0.118, 0.205], zen: [0.060, 0.145, 0.390], mid: [0.300, 0.350, 0.560], hs: [1.320, 0.660, 0.280], ha: [0.500, 0.400, 0.530], fs: [0.920, 0.520, 0.310], fa: [0.280, 0.310, 0.500], glow: [1.15, 0.50, 0.16], cl: [1.62, 0.84, 0.48], cs: [0.205, 0.240, 0.460] },
  { e: 11, sun: [2.16, 1.06, 0.72], up: [0.150, 0.258, 0.555], lo: [0.120, 0.150, 0.245], zen: [0.054, 0.165, 0.460], mid: [0.260, 0.420, 0.700], hs: [1.050, 0.770, 0.490], ha: [0.500, 0.530, 0.700], fs: [0.800, 0.620, 0.460], fa: [0.300, 0.410, 0.640], glow: [0.90, 0.54, 0.24], cl: [1.62, 1.12, 0.76], cs: [0.240, 0.315, 0.560] },
  { e: 22, sun: [2.10, 1.43, 1.04], up: [0.180, 0.312, 0.620], lo: [0.140, 0.190, 0.300], zen: [0.044, 0.165, 0.500], mid: [0.220, 0.460, 0.820], hs: [0.800, 0.880, 0.970], ha: [0.550, 0.710, 0.920], fs: [0.660, 0.710, 0.780], fa: [0.350, 0.520, 0.790], glow: [0.50, 0.42, 0.30], cl: [1.55, 1.42, 1.26], cs: [0.310, 0.410, 0.660] },
  { e: 34, sun: [2.05, 1.73, 1.36], up: [0.200, 0.340, 0.650], lo: [0.160, 0.215, 0.330], zen: [0.036, 0.160, 0.520], mid: [0.190, 0.460, 0.860], hs: [0.700, 0.880, 1.040], ha: [0.550, 0.750, 0.980], fs: [0.600, 0.730, 0.870], fa: [0.370, 0.560, 0.850], glow: [0.36, 0.36, 0.32], cl: [1.55, 1.50, 1.40], cs: [0.340, 0.440, 0.690] },
];
const NAMES = ['sun', 'up', 'lo', 'zen', 'mid', 'hs', 'ha', 'fs', 'fa', 'glow', 'cl', 'cs'];

const LAT = (38 * Math.PI) / 180;
const DEC = (-19 * Math.PI) / 180;

/** 겨울 해의 자리. 남쪽으로 낮게 돌아 서남서로 진다 */
function sunAt(hour, dec, out) {
  const H = ((hour - 12) / 12) * Math.PI;
  const s = Math.sin(LAT) * Math.sin(dec) + Math.cos(LAT) * Math.cos(dec) * Math.cos(H);
  const c = Math.sqrt(Math.max(0, 1 - s * s));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(LAT) - Math.tan(dec) * Math.cos(LAT));
  // az 는 남쪽에서 서쪽으로 잰 각
  return out.set(-Math.sin(az) * c, s, Math.cos(az) * c);
}

/** 온 세상이 함께 쓰는 빛의 상태. uniforms 는 모든 재질이 나눠 쓴다 */
export const env = {
  hour: 15.75,
  /** 실제 1초에 흐르는 게임 시간(시) */
  flow: 1 / 480,
  sun: v3(),
  moon: v3(),
  elev: 0,
  night: 0,
  c: Object.fromEntries(NAMES.map((k) => [k, v3()])),
  uniforms: {
    uTime: { value: 0 },
    uEye: { value: v3() },
    uLDir: { value: v3(0, 1, 0) },
    uLCol: { value: v3() },
    uAmbUp: { value: v3() },
    uAmbLo: { value: v3() },
    uAmbS: { value: v3() },
    tSh0: { value: null },
    tSh1: { value: null },
    tShF: { value: null },
    uShK: { value: 0 },
    tCloud: { value: null },
    uCloud: { value: new THREE.Vector4(0, 0, 470, CLOUD_DEEP) },
    uCloudP: { value: new THREE.Vector4(0.3, 0, 0, 0) },
    tMan: { value: null },
    uManM: { value: new THREE.Matrix4() },
    uManOn: { value: 0 },
    uLampP: { value: Array.from({ length: LAMPS }, () => new THREE.Vector4(0, -999, 0, 0.001)) },
    uLampC: { value: Array.from({ length: LAMPS }, () => v3()) },
  },
  /** 하늘과 안개를 그리는 데만 쓰는 값 */
  sky: {
    uSun: { value: v3() },
    uMoon: { value: v3() },
    uZen: { value: v3() },
    uMid: { value: v3() },
    uHs: { value: v3() },
    uHa: { value: v3() },
    uFs: { value: v3() },
    uFa: { value: v3() },
    uGlow: { value: v3() },
    uCl: { value: v3() },
    uCs: { value: v3() },
    uStar: { value: 0 },
    uDisc: { value: v3() },
  },

  update(dt) {
    this.hour = (((this.hour + dt * this.flow) % 24) + 24) % 24;
    this.uniforms.uTime.value = (this.uniforms.uTime.value + dt) % 3600;
    sunAt(this.hour, DEC, this.sun);
    // 달은 해와 엇갈려 뜬다. 겨울 달은 높다
    sunAt((this.hour + 12.6) % 24, -DEC * 0.55, this.moon);
    const e = (Math.asin(clamp(this.sun.y, -1, 1)) * 180) / Math.PI;
    this.elev = e;
    let i = 0;
    while (i < KEYS.length - 2 && e > KEYS[i + 1].e) i++;
    const a = KEYS[i];
    const b = KEYS[i + 1];
    const t = clamp((e - a.e) / (b.e - a.e));
    for (const k of NAMES) this.c[k].set(lerp(a[k][0], b[k][0], t), lerp(a[k][1], b[k][1], t), lerp(a[k][2], b[k][2], t));
    // 아침은 저녁보다 차고 분홍빛이다
    const am = this.hour < 12 ? smooth(24, 6, e) * smooth(-12, -4, e) : 0;
    if (am > 0) for (const k of ['sun', 'hs', 'fs', 'glow', 'cl']) {
      const c = this.c[k];
      c.set(c.x * (1 - 0.1 * am), c.y * (1 + 0.02 * am), c.z * (1 + 0.55 * am));
    }

    const u = this.uniforms;
    const day = smooth(-1.6, 1.2, e);
    this.night = smooth(-5, -10, e);
    if (e > -4.2) {
      u.uLDir.value.copy(this.sun);
      // 해가 산 아래로 내려가도 그림자 방향이 뒤집히지 않게 조금 띄운다
      if (u.uLDir.value.y < 0.012) u.uLDir.value.y = 0.012;
      u.uLDir.value.normalize();
      u.uLCol.value.copy(this.c.sun).multiplyScalar(day);
    } else {
      u.uLDir.value.copy(this.moon);
      if (u.uLDir.value.y < 0.05) u.uLDir.value.y = 0.05;
      u.uLDir.value.normalize();
      const m = smooth(-4.6, -9, e) * smooth(0.02, 0.2, this.moon.y);
      u.uLCol.value.set(0.30, 0.42, 0.72).multiplyScalar(0.62 * m);
      this.c.cl.lerp(v3(0.17, 0.24, 0.42), m);
    }
    u.uAmbUp.value.copy(this.c.up);
    u.uAmbLo.value.copy(this.c.lo);
    u.uAmbS.value.copy(this.c.fs).multiplyScalar(0.2).add(this.c.up.clone().multiplyScalar(0.25));

    const s = this.sky;
    s.uSun.value.copy(this.sun);
    s.uMoon.value.copy(this.moon);
    s.uZen.value.copy(this.c.zen);
    s.uMid.value.copy(this.c.mid);
    s.uHs.value.copy(this.c.hs);
    s.uHa.value.copy(this.c.ha);
    s.uFs.value.copy(this.c.fs);
    s.uFa.value.copy(this.c.fa);
    s.uGlow.value.copy(this.c.glow);
    s.uCl.value.copy(this.c.cl);
    s.uCs.value.copy(this.c.cs);
    s.uStar.value = smooth(-3, -11, e);
    s.uDisc.value.copy(this.c.sun).multiplyScalar(smooth(-3, -0.6, e) * 7).add(this.c.glow);

    // 구름바다는 천천히 흐른다
    u.uCloud.value.x += dt * 3.4;
    u.uCloud.value.y -= dt * 1.5;
  },
};
