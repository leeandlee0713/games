import * as THREE from 'three';
import { installAtmosphere } from './Atmosphere';
import { AutoQuality, DRAW_LEVELS, FramePacer, GpuTimer, levelCost, type DrawLevel } from './AutoQuality';
import { PostFX, type FxQuality } from './PostFX';

/**
 * 렌더러 추상화. 기본 빌드는 WebGL2(WebGLRenderer),
 * `vite build --mode webgpu` 빌드는 WebGPURenderer (WebGPU 미지원 브라우저에서는 three 가 WebGL2 백엔드로 자동 전환).
 * 게임 코드는 이 클래스만 거치며, 두 렌더러가 공통으로 가진 API(render·setSize·shadowMap·toneMapping·info)만 씁니다.
 */
export type RenderBackendKind = 'webgl2' | 'webgpu' | 'webgpu-webgl2-fallback';

/** 먼 그림자 지도에만 그리는 것들의 층 (먼 그림자를 드리울 것은 이 층을 켬) */
export const FAR_SHADOW_LAYER = 1;

export const WEBGPU_BUILD: boolean = typeof __JP_WEBGPU__ !== 'undefined' && __JP_WEBGPU__;

/** 새로 나타나는 고을을 한 프레임에 이만큼씩 올림 */
const REVEAL_BYTES = 3 * 1024 * 1024;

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
  /** 해(달)가 낮아 그림자가 길게 눕는 때 */
  sunLow = false;
  pixelRatioCap = 1.5;
  /** 화질: auto 면 프레임을 보고 스스로 낮추거나 높임. 2 높음 · 1 보통 · 0 낮음 */
  qualityMode: 'auto' | FxQuality = 'auto';
  readonly auto = new AutoQuality();
  readonly pace = new FramePacer();
  /** 시점이 멈춰 있던 시간 (초) */
  private stillT = 0;
  /** 그래픽 처리 시간 (WebGL 빌드만) */
  readonly gpu: GpuTimer | null = null;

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
      this.gpu = new GpuTimer(this.renderer.getContext() as WebGL2RenderingContext);
      this.splitShadowPass();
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

  /** 먼 그림자 지도에는 FAR_SHADOW_LAYER 를 켠 것(먼 모형·나무·성벽)만 그림 — 정밀한 집과 사람까지 다시 그리지 않게 */
  private splitShadowPass(): void {
    const sm = this.renderer.shadowMap as unknown as { render(lights: THREE.Light[], scene: THREE.Scene, camera: THREE.Camera): void };
    const draw = sm.render;
    const near: THREE.Light[] = [], far: THREE.Light[] = [];
    sm.render = (lights, scene, camera) => {
      near.length = far.length = 0;
      for (const l of lights) (l === this.sunFar ? far : near).push(l);
      draw.call(sm, near, scene, camera);
      if (!far.length || !(far[0] as THREE.DirectionalLight).shadow.needsUpdate) return;
      const keep = camera.layers.mask;
      camera.layers.set(FAR_SHADOW_LAYER);
      draw.call(sm, far, scene, camera);
      camera.layers.mask = keep;
    };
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

  /** 직접 고른 화질의 그리기 단계. 화면 배율이 낮은 모니터에서는 해상도를 덜 깎음 */
  private manualLevel(q: FxQuality): DrawLevel {
    const pr = this.renderer.getPixelRatio();
    if (q === 2) return DRAW_LEVELS[0];
    return q === 1 ? { fx: 2, samples: 2, scale: Math.min(1, 1.2 / pr) } : { fx: 1, samples: 2, scale: Math.min(1, 0.85 / pr) };
  }

  /** 지금 고른 화질을 그림에 반영 */
  applyQuality(): void {
    const m = this.qualityMode;
    if (this.post) this.post.apply(m === 'auto' ? DRAW_LEVELS[this.auto.level] : this.manualLevel(m));
    else {
      const cap = m === 1 ? 1.2 : m === 0 ? 0.85 : 1.5;
      if (cap === this.pixelRatioCap) return;
      this.pixelRatioCap = cap;
      this.resize();
    }
  }

  /** 시작 화면에서 한 번씩 그려 볼 단계 */
  private readonly trial = [0, 7, 2];

  /**
   * 시작 화면에서 프레임마다: 자동 화질이 쓸 단계를 한 번씩 미리 그려 봄 (처음 쓰는 단계는 드라이버가 준비하느라 0.1초쯤 멈춤).
   * 같은 프레임에 원래 화질로 다시 그리므로 눈에는 보이지 않음.
   */
  rehearse(): void {
    if (!this.post || this.qualityMode !== 'auto' || !this.trial.length) return;
    this.post.apply(DRAW_LEVELS[this.trial.shift()!]);
    this.render();
    this.applyQuality();
  }

  /** 프레임마다: 화면 박자와 자동 화질 조절. dt = 지난 간격(초), cpu = 게임 계산 시간(ms) */
  tuneQuality(dt: number, cpu: number): void {
    const gpu = this.gpu?.ms ?? 0;
    this.pace.tune(dt, gpu, cpu);
    if (this.post && this.qualityMode === 'auto') {
      const was = this.auto.level;
      const a = _m.elements, b = this.camera.matrixWorld.elements;
      let moved = 0;
      for (const i of [8, 9, 10, 12, 13, 14]) moved += Math.abs(a[i] - b[i]);
      this.stillT = moved < 0.002 ? this.stillT + dt : 0;
      _m.copy(this.camera.matrixWorld);
      const now = this.auto.update(dt, this.pace.target, gpu, cpu, this.stillT > 0.4);
      if (now !== was) this.gpu?.rescale(levelCost(DRAW_LEVELS[now]) / levelCost(DRAW_LEVELS[was]));
    }
    this.applyQuality();
  }

  /** 태양 방향(빛이 오는 쪽, 정규화) 기준으로 그림자 카메라를 플레이어 주위에 고정 (텍셀 스냅) */
  updateSun(center: THREE.Vector3, dirToSun: THREE.Vector3): void {
    this.sunLow = dirToSun.y < 0.22;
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

  /** 첫 화면을 그리기 전에 셰이더를 미리 만들어 둠 (그리면서 하나씩 기다리면 화면이 멈춤) */
  async warmUp(): Promise<void> {
    if (!this.post) return;
    await Promise.race([this.post.compile(this.scene, this.camera), new Promise((ok) => setTimeout(ok, 8000))]);
  }

  /** 이미 셰이더를 만들어 본 (재질, 물체 종류) */
  private readonly ready = new Set<string>();

  /**
   * 멀리서 새로 나타날 큰 덩어리(고을)를 여러 프레임에 나눠 보이게 함: 처음 쓰는 셰이더는 뒤에서 만들고,
   * 그림과 정점은 조금씩 올림 (한 프레임에 다 하면 0.2초 넘게 멈춤).
   */
  reveal(obj: THREE.Object3D): void {
    if (!this.post) return;
    let fresh = false;
    const maps = new Set<THREE.Texture>();
    obj.traverse((o) => {
      const m = o as THREE.InstancedMesh;
      if (!m.isMesh) return;
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        const k = `${mat.uuid}|${m.isInstancedMesh ? (m.instanceColor ? 2 : 1) : 0}|${m.geometry.attributes.color ? 1 : 0}`;
        if (this.ready.has(k)) continue;
        this.ready.add(k);
        fresh = true;
        const map = (mat as THREE.MeshStandardMaterial).map;
        if (map) maps.add(map);
      }
    });
    const parts = obj.children.filter((o) => o.visible) as THREE.Mesh[];
    for (const o of parts) o.visible = false;
    const frame = (): Promise<unknown> => new Promise((ok) => requestAnimationFrame(ok));
    const show = async (): Promise<void> => {
      if (fresh) await this.post!.compileFor(obj, this.scene, this.camera);
      for (const t of maps) {
        this.renderer.initTexture(t);
        await frame();
      }
      while (parts.length) {
        // 화면 밖에 있어도 지금 올려 둠 (고개를 돌리는 순간 한꺼번에 올리지 않게)
        const now: THREE.Mesh[] = [];
        for (let sum = 0; parts.length && sum < REVEAL_BYTES; ) {
          const o = parts.shift()!;
          o.visible = true;
          if (!o.isMesh) continue;
          for (const a of Object.values(o.geometry.attributes)) sum += (a as THREE.BufferAttribute).array.byteLength;
          sum += o.geometry.index?.array.byteLength ?? 0;
          if (o.frustumCulled) now.push(o);
          o.frustumCulled = false;
        }
        await frame();
        await frame();
        for (const o of now) o.frustumCulled = true;
      }
    };
    void show().catch(() => {
      for (const o of parts) o.visible = true;
    });
  }

  render(): void {
    if (this.post) {
      this.renderer.info.reset();
      this.gpu?.begin();
      this.post.render(this.scene, this.camera);
      this.gpu?.end();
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
const _m = new THREE.Matrix4();
