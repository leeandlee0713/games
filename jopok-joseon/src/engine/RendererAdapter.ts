import * as THREE from 'three';

/**
 * 렌더러 추상화. 기본 빌드는 WebGL2(WebGLRenderer),
 * `vite build --mode webgpu` 빌드는 WebGPURenderer (WebGPU 미지원 브라우저에서는 three 가 WebGL2 백엔드로 자동 전환).
 * 게임 코드는 이 클래스만 거치며, 두 렌더러가 공통으로 가진 API(render·setSize·shadowMap·toneMapping·info)만 씁니다.
 */
export type RenderBackendKind = 'webgl2' | 'webgpu' | 'webgpu-webgl2-fallback';

export const WEBGPU_BUILD: boolean = typeof __JP_WEBGPU__ !== 'undefined' && __JP_WEBGPU__;

export class RendererAdapter {
  kind: RenderBackendKind = 'webgl2';
  /** WebGPU 빌드에서는 WebGPURenderer (같은 공통 API 로만 사용) */
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly fog: THREE.FogExp2;
  private shadowTarget = new THREE.Vector3();
  private readonly shadowExtent = 55;
  pixelRatioCap = 1.5;

  constructor(readonly canvas: HTMLCanvasElement) {
    if (WEBGPU_BUILD) {
      const Ctor = (THREE as unknown as Record<string, new (p: object) => THREE.WebGLRenderer>).WebGPURenderer;
      this.renderer = new Ctor({ canvas, antialias: true, powerPreference: 'high-performance' });
      this.kind = 'webgpu';
    } else {
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
    }
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.pixelRatioCap));

    this.camera = new THREE.PerspectiveCamera(62, 1, 0.12, 900);
    this.fog = new THREE.FogExp2(0xc9c3b2, 0.0032);
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(0xb8c4c8);

    this.hemi = new THREE.HemisphereLight(0xdfe6ea, 0x6d5c44, 0.9);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    this.sun.castShadow = true;
    const s = this.sun.shadow;
    s.mapSize.set(2048, 2048);
    s.camera.left = -this.shadowExtent;
    s.camera.right = this.shadowExtent;
    s.camera.top = this.shadowExtent;
    s.camera.bottom = -this.shadowExtent;
    s.camera.near = 1;
    s.camera.far = 400;
    s.bias = -0.0004;
    s.normalBias = 0.04;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  /** WebGPURenderer 는 장치 초기화가 비동기 — 첫 렌더 전에 한 번 기다림 (WebGL 은 즉시 끝남) */
  async init(): Promise<void> {
    if (!WEBGPU_BUILD) return;
    const r = this.renderer as unknown as { init(): Promise<void>; backend?: { isWebGPUBackend?: boolean } };
    await r.init();
    this.kind = r.backend?.isWebGPUBackend ? 'webgpu' : 'webgpu-webgl2-fallback';
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.pixelRatioCap));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** 태양 방향(빛이 오는 쪽, 정규화) 기준으로 그림자 카메라를 플레이어 주위에 고정 (텍셀 스냅) */
  updateSun(center: THREE.Vector3, dirToSun: THREE.Vector3): void {
    const texel = (this.shadowExtent * 2) / this.sun.shadow.mapSize.x;
    this.shadowTarget.set(Math.round(center.x / texel) * texel, center.y, Math.round(center.z / texel) * texel);
    this.sun.target.position.copy(this.shadowTarget);
    this.sun.position.copy(this.shadowTarget).addScaledVector(dirToSun, 180);
    this.sun.target.updateMatrixWorld();
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  stats(): { calls: number; triangles: number } {
    const i = this.renderer.info.render;
    return { calls: i.calls, triangles: i.triangles };
  }

  /** 화면 좌표로 투영 (화면 밖·뒤면 null) */
  project(p: THREE.Vector3, out: { x: number; y: number }): boolean {
    _v.copy(p).project(this.camera);
    if (_v.z > 1 || _v.z < -1) return false;
    out.x = (_v.x * 0.5 + 0.5) * window.innerWidth;
    out.y = (-_v.y * 0.5 + 0.5) * window.innerHeight;
    return _v.x > -1.2 && _v.x < 1.2 && _v.y > -1.2 && _v.y < 1.2;
  }
}

const _v = new THREE.Vector3();
