import * as THREE from 'three';
import { ATMO, LAMP_MAX } from './Atmosphere';
import { WEBGPU_BUILD } from './RendererAdapter';

/**
 * 등불 (거리 초롱·방 안 등잔·아궁이).
 * three 의 PointLight 는 켜진 개수가 바뀔 때마다 모든 셰이더를 다시 만들어 화면이 몇 초씩 멈춥니다.
 * 그래서 등불의 자리와 빛깔만 공용 유니폼 배열에 적고 셰이더는 그대로 둡니다. (빛이 닿지 않는 곳은 셰이더가 바로 건너뜀)
 * 노드 머티리얼을 쓰는 WebGPU 빌드에는 진짜 점광원을 쓰되, 개수가 바뀌지 않게 늘 켜 두고 세기만 바꿉니다.
 */
export interface Lamp {
  x: number;
  y: number;
  z: number;
  color: number;
  intensity: number;
  distance: number;
  decay: number;
}

const P = ATMO.uLampP.value, C = ATMO.uLampC.value;
const c = new THREE.Color();

export class Lamps {
  private n = 0;
  private real: THREE.PointLight[] = [];

  constructor(root: THREE.Object3D) {
    if (!WEBGPU_BUILD) return;
    for (let i = 0; i < 6; i++) {
      const l = new THREE.PointLight(0xffb566, 0, 14, 1.6);
      this.real.push(l);
      root.add(l);
    }
  }

  get max(): number {
    return WEBGPU_BUILD ? this.real.length : LAMP_MAX;
  }

  begin(): void {
    this.n = 0;
  }

  /** 자리가 다 찼으면 버림 (급한 것부터 넣을 것) */
  add(l: Lamp, k = 1): void {
    if (this.n >= this.max || l.intensity * k <= 0) return;
    const i = this.n++;
    if (WEBGPU_BUILD) {
      const r = this.real[i];
      r.position.set(l.x, l.y, l.z);
      r.color.setHex(l.color);
      r.intensity = l.intensity * k;
      r.distance = l.distance;
      r.decay = l.decay;
      return;
    }
    c.setHex(l.color).multiplyScalar(l.intensity * k);
    P[i * 4] = l.x;
    P[i * 4 + 1] = l.y;
    P[i * 4 + 2] = l.z;
    P[i * 4 + 3] = l.distance;
    C[i * 4] = c.r;
    C[i * 4 + 1] = c.g;
    C[i * 4 + 2] = c.b;
    C[i * 4 + 3] = l.decay;
  }

  end(): void {
    ATMO.uLampN.value = this.n;
    for (let i = this.n; i < this.real.length; i++) this.real[i].intensity = 0;
  }
}
