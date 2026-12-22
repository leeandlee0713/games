import * as THREE from 'three';
import { installAtmosphere } from './Atmosphere';
import { PostFX, type FxQuality } from './PostFX';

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
  /** 먼 그림자 지도용 빛 (빛은 내지 않고 그림자만 빌려줌 — Atmosphere 참고) */
  readonly sunFar: THREE.DirectionalLight | null = null;
  /** 후처리 (WebGL 빌드만) */
  readonly post: PostFX | null = null;
  readonly hemi: THREE.HemisphereLight;
  readonly fog: THREE.FogExp2;
  private shadowTarget = new THREE.Vector3();
  private readonly shadowExtent = 42;
  private readonly farExtent = 230;
  private farCenter = new THREE.Vector3(1e9, 0, 0);
  private farDir = new THREE.Vector3();
  private farAge = 0;
  pixelRatioCap = 1.5;
  /** 화면 품질: auto 면 프레임을 보고 스스로 낮추거나 높임 */
  qualityMode: 'auto' | FxQuality = 'auto';
  private slowT = 0;
  /** 품질을 낮춘 뒤 지켜보는 시간과 낮추기 전 프레임 */
  private trialT = -1;
  private trialFps = 0;
  /** 낮춰도 빨라지지 않으면(화면 주사율·절전 제한) 더는 건드리지 않음 */
  private capped = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    if (WEBGPU_BUILD) {
      const Ctor = (THREE as unknown as Record<string, new (p: object) => THREE.WebGLRenderer>).WebGPURenderer;
      this.renderer = new Ctor({ canvas, antialias: true, powerPreference: 'high-performance' });
      this.kind = 'webgpu';
    } else {
      installAtmosphere();
      // 계단 현상 제거는 후처리 쪽 HDR 버퍼(MSAA)가 맡음
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
      this.renderer.info.autoReset = false;
      this.post = new PostFX(this.renderer);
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
    s.bias = WEBGPU_BUILD ? -0.0004 : -0.00012;
    s.normalBias = 0.035;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
    if (!WEBGPU_BUILD) {
      const far = new THREE.DirectionalLight(0x000000, 0);
      far.castShadow = true;
      const f = far.shadow;
      f.mapSize.set(2048, 2048);
      f.camera.left = f.camera.bottom = -this.farExtent;
      f.camera.right = f.camera.top = this.farExtent;
      f.camera.near = 1;
      f.camera.far = 900;
      f.bias = -0.0006;
      f.normalBias = 0.25;
      f.autoUpdate = false;
      f.needsUpdate = true;
      this.sunFar = far;
      this.scene.add(far, far.target);
    }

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
    const pr = this.renderer.getPixelRatio();
    this.post?.setSize(w * pr, h * pr);
  }

  /** 화면 품질 적용: 2 높음 · 1 보통 · 0 낮음 */
  private applyQuality(q: FxQuality): void {
    if (!this.post || this.post.quality === q) return;
    this.post.setQuality(q);
    this.pixelRatioCap = q === 2 ? 1.5 : q === 1 ? 1.25 : 1;
    this.resize();
  }

  /** 자동 품질: 40프레임 아래로 4초 넘게 느리면 한 단계 낮춰 보고, 그래도 빨라지지 않으면 되돌림 */
  tuneQuality(dt: number, fps: number): void {
    if (!this.post) return;
    if (this.qualityMode !== 'auto') { this.applyQuality(this.qualityMode); return; }
    if (this.capped) return;
    if (this.trialT >= 0) {
      this.trialT += dt;
      if (this.trialT < 4) return;
      this.trialT = -1;
      if (fps < this.trialFps * 1.12) {
        this.capped = true;
        this.applyQuality((this.post.quality + 1) as FxQuality);
      }
      return;
    }
    this.slowT = fps < 40 ? this.slowT + dt : Math.max(0, this.slowT - dt * 2);
    if (this.slowT > 4 && this.post.quality > 0) {
      this.trialFps = fps;
      this.trialT = 0;
      this.slowT = 0;
      this.applyQuality((this.post.quality - 1) as FxQuality);
    }
  }

  /** 태양 방향(빛이 오는 쪽, 정규화) 기준으로 그림자 카메라를 플레이어 주위에 고정 (텍셀 스냅) */
  updateSun(center: THREE.Vector3, dirToSun: THREE.Vector3): void {
    const texel = (this.shadowExtent * 2) / this.sun.shadow.mapSize.x;
    this.shadowTarget.set(Math.round(center.x / texel) * texel, center.y, Math.round(center.z / texel) * texel);
    this.sun.target.position.copy(this.shadowTarget);
    this.sun.position.copy(this.shadowTarget).addScaledVector(dirToSun, 180);
    this.sun.target.updateMatrixWorld();
    // 먼 그림자는 가끔만 다시 그림 (자리를 옮기거나 해가 움직였을 때)
    const far = this.sunFar;
    if (far) {
      this.farAge++;
      const moved = Math.hypot(center.x - this.farCenter.x, center.z - this.farCenter.z);
      if (this.farAge > 300 || (this.farAge > 45 && (moved > 22 || this.farDir.distanceToSquared(dirToSun) > 2e-5)) || moved > 80) {
        const ft = (this.farExtent * 2) / far.shadow.mapSize.x;
        this.farAge = 0;
        this.farCenter.copy(center);
        this.farDir.copy(dirToSun);
        far.target.position.set(Math.round(center.x / ft) * ft, center.y, Math.round(center.z / ft) * ft);
        far.position.copy(far.target.position).addScaledVector(dirToSun, 450);
        far.target.updateMatrixWorld();
        far.updateMatrixWorld();
        far.shadow.needsUpdate = true;
      }
    }
  }

  render(): void {
    if (this.post) {
      this.renderer.info.reset();
      this.post.render(this.scene, this.camera);
    } else this.renderer.render(this.scene, this.camera);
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
