import * as THREE from 'three';
import { Pass, target } from '../engine/Gfx.js';
import { ENV } from '../engine/glsl.js';
import { env } from '../world/Env.js';
import { stage } from './Toon.js';

/** 한꺼번에 재는 인물 수 */
export const ROWS = 72;

/**
 * 인물마다 발치부터 머리까지 네 높이에서 햇빛과 등불, 안개와 구름을 잰다.
 * 가로 0-3 칸은 등불빛과 해가 드는 정도, 4-7 칸은 앞을 가린 안개의 빛깔과 맑은 정도다.
 */
export class Probe {
  constructor() {
    this.rt = target(8, ROWS, { filter: THREE.NearestFilter });
    this.at = Array.from({ length: ROWS }, () => new THREE.Vector4(0, -9999, 0, 1));
    this.pass = new Pass(/* glsl */ `
      ${ENV}
      uniform vec4 uAt[${ROWS}];
      uniform vec3 uSun, uFs, uFa, uGlow, uCl, uCs;
      uniform float uHaze, uExpo;
      vec3 tone(vec3 c) {
        c = max(c, 0.0);
        vec3 a = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
        vec3 b = c * (1.0 + c / 12.0) / (1.0 + c);
        c = mix(a, b, 0.5);
        float l = dot(c, vec3(0.3, 0.59, 0.11));
        c = mix(vec3(l), c, 1.06) * mix(vec3(0.84, 0.985, 1.17), vec3(1.05, 1.005, 0.95), smoothstep(0.04, 0.72, l));
        return pow(max(c, 0.0), vec3(1.0 / 2.12));
      }
      vec3 haze(vec3 d) {
        vec2 a = d.xz / max(length(d.xz), 1e-4);
        vec2 b = uSun.xz / max(length(uSun.xz), 1e-4);
        float s = smoothstep(-0.55, 1.0, dot(a, b));
        return mix(uFa, uFs, s * s * (0.35 + 0.65 * exp(-max(d.y, 0.0) * 5.0))) + uGlow * (pow(max(dot(d, uSun), 0.0), 14.0) * 0.32);
      }
      void main() {
        ivec2 c = ivec2(gl_FragCoord.xy);
        vec4 f = uAt[c.y];
        int k = c.x & 3;
        vec3 p = f.xyz + vec3(0.0, (0.08 + 0.30 * float(k)) * f.w, 0.0);
        if (f.y < -9000.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
        if (c.x < 4) {
          // 제 그림자는 세지 않도록 해 쪽으로 한 걸음 나아가 잰다
          vec3 q = p + uLDir * (0.42 + 0.62 * f.w * max(uLDir.y, 0.15));
          vec3 s = normalize(vec3(uLDir.z, 0.0, -uLDir.x)) * 0.16;
          float man = (sunMan(q) * 2.0 + sunMan(q + s) + sunMan(q - s) + sunMan(q + vec3(0.0, 0.16, 0.0)) + sunMan(q - vec3(0.0, 0.16, 0.0))) / 6.0;
          float v = sunHill(p + vec3(0.0, 0.5, 0.0)) * sunCloud(p) * man * clamp(max(uLCol.r, uLCol.b) * 5.0, 0.0, 1.0);
          gl_FragColor = vec4(lamps(p, normalize(uEye - p) * 0.7 + vec3(0.0, 0.2, 0.0)), v);
          return;
        }
        vec3 e = p - uEye;
        float d = length(e);
        vec3 rd = e / max(d, 0.001);
        float mid = uCloud.z + uCloud.w * 0.5;
        float lo = min(uEye.y, p.y), hi = max(uEye.y, p.y);
        float un = clamp((mid - lo) / max(hi - lo, 0.01), 0.0, 1.0);
        float h = 1.0 - exp(-d * mix(4.6e-5, 4.4e-4, un) * uHaze);
        vec3 H = haze(rd);
        vec3 col = mix(H, mix(uCs * 0.92, H, 0.25), un) * h;
        float T = 1.0 - h;
        // 구름 속에 있으면 앞을 가린 구름만큼 흐려진다
        float a = uCloud.z - 6.0, b = uCloud.z + uCloud.w + 2.0;
        if (lo < b && hi > a) {
          float st = min(d, 400.0) / 12.0;
          for (int i = 0; i < 12; i++) {
            float t = d - (float(i) + 0.5) * st;
            vec3 w = uEye + rd * t;
            float g = cloudH(w.xz);
            float top = uCloud.z + uCloud.w * g;
            float n = clamp((top - w.y) / 22.0, 0.0, 1.0) * smoothstep(uCloudP.x - 0.05, uCloudP.x + 0.13, g) * smoothstep(a, a + 26.0, w.y);
            float q = 1.0 - exp(-n * st * 0.034 * (1.0 - 0.88 * exp(-t * t / 3400.0)));
            vec3 cc = mix(uCs, uCl, clamp(1.0 - (top - w.y) / 60.0, 0.1, 0.9));
            col = mix(col, cc, q);
            T *= 1.0 - q;
          }
        }
        gl_FragColor = vec4(tone(col / max(1.0 - T, 0.001) * uExpo) * (1.0 - T), T);
      }`, { ...env.uniforms, uSun: env.sky.uSun, uFs: env.sky.uFs, uFa: env.sky.uFa, uGlow: env.sky.uGlow, uCl: env.sky.uCl, uCs: env.sky.uCs, uAt: { value: this.at }, uHaze: { value: 1 }, uExpo: { value: 1.12 } });
    stage.uniforms.tProbe.value = this.rt.texture;
  }

  draw(gl) {
    this.pass.draw(gl, this.rt);
  }
}
