import * as THREE from 'three';

/**
 * 렌더러 추상화. 현재는 WebGL2(WebGLRenderer) 백엔드이며,
 * 게임 코드는 이 클래스만 거치므로 추후 WebGPURenderer 로 바꿀 때 이 파일만 교체하면 됩니다.
 */
export type RenderBackendKind = 'webgl2' | 'webgpu';

export class RendererAdapter {
  readonly kind: RenderBackendKind = 'webgl2';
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
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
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
