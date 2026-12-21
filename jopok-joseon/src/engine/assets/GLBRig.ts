import * as THREE from 'three';
import type { CharacterRig, RigAction, RigLocomotion, RigPlayOptions, RigSocket, RigState } from './IAssetProvider';

/**
 * AnimationMixer 기반 CharacterRig (Astra GLB 캐릭터).
 * astraUpgrade.animations 의 키(idle, walk, run, sprint, attack_light, attack_heavy, block, hit, knockdown,
 * death, aim, throw, climb, vault, roll, hang, swim …)를 클립 이름으로 바꿔 재생합니다.
 */

const SOCKET_BONES: Record<RigSocket, string[]> = {
  handR: ['righthand', 'handr', 'rhand', 'handright', 'wristr', 'rightwrist'],
  handL: ['lefthand', 'handl', 'lhand', 'handleft', 'wristl', 'leftwrist'],
  head: ['head', 'headtop', 'neck'],
  chest: ['spine2', 'chest', 'upperchest', 'spine03', 'spine1', 'spine'],
  back: ['spine2', 'chest', 'upperchest', 'spine03', 'spine1', 'spine'],
  hip: ['hips', 'pelvis', 'hip', 'root'],
};

/** 이동 상태 → 시도할 애니메이션 키 (앞에서부터) */
const LOCO_KEYS: Record<RigLocomotion, string[]> = {
  idle: ['idle'],
  walk: ['walk', 'idle'],
  run: ['run', 'walk', 'idle'],
  sprint: ['sprint', 'run', 'walk', 'idle'],
  crouch: ['crouch', 'idle'],
  crouch_walk: ['crouch_walk', 'crouch', 'walk', 'idle'],
  jump: ['jump', 'fall', 'idle'],
  fall: ['fall', 'jump', 'idle'],
  hang: ['hang', 'idle'],
  hang_move: ['hang_move', 'hang', 'idle'],
  swim: ['swim', 'idle'],
  downed: ['downed', 'knockdown', 'death', 'idle'],
  dead: ['dead', 'death', 'idle'],
  sit: ['sit', 'idle'],
  mounted: ['mounted', 'sit', 'idle'],
  bound: ['bound', 'idle'],
  cower: ['cower', 'crouch', 'idle'],
  // M2 탈것 자세: 전용 클립이 없으면 앉기·걷기로 대체
  drive: ['drive', 'sit', 'mounted', 'idle'],
  row: ['row', 'idle'],
  carry: ['carry', 'walk', 'idle'],
  rest_cross: ['idle'],
  rest_behind: ['idle'],
  rest_hips: ['idle'],
  rest_front: ['idle'],
  rest_lean: ['idle'],
  rest_pipe: ['idle'],
  talk: ['talk', 'idle'],
  squat: ['squat', 'crouch', 'idle'],
  sit_ground: ['sit', 'idle'],
  kneel_work: ['crouch', 'idle'],
};

const ACTION_KEYS: Record<RigAction, string[]> = {
  attack_light: ['attack_light', 'attack'],
  attack_heavy: ['attack_heavy', 'attack_light', 'attack'],
  attack_thrust: ['attack_thrust', 'attack_light', 'attack'],
  throw: ['throw', 'attack_light', 'attack'],
  shoot: ['shoot', 'aim'],
  bow_release: ['bow_release', 'shoot', 'aim'],
  reload: ['reload'],
  block_hit: ['block_hit', 'block', 'hit'],
  parry: ['parry', 'block'],
  hit: ['hit'],
  stagger: ['stagger', 'hit'],
  knockdown: ['knockdown', 'death'],
  getup: ['getup'],
  death: ['death', 'knockdown'],
  roll: ['roll'],
  vault: ['vault', 'climb'],
  climb: ['climb'],
  land_hard: ['land_hard', 'land'],
  interact: ['interact'],
  bind: ['bind', 'interact'],
  struggle: ['struggle', 'hit'],
  eat: ['eat', 'interact'],
  smoke: ['smoke', 'interact'],
  push: ['push', 'attack_light', 'attack'],
  point: ['point', 'interact'],
  stealth_kill: ['stealth_kill', 'attack_thrust', 'attack_light', 'attack'],
  whistle: ['whistle', 'interact'],
};

const CLAMP_ACTIONS: ReadonlySet<RigAction> = new Set<RigAction>(['knockdown', 'death']);
const LOOP_LOCO: ReadonlySet<string> = new Set(['downed', 'dead', 'knockdown', 'death', 'jump']);
const NOMINAL_SPEED: Partial<Record<RigLocomotion, number>> = { walk: 1.5, run: 3.8, sprint: 5.8, crouch_walk: 1.2, swim: 1.2, carry: 1.3 };

const norm = (s: string): string => s.toLowerCase().replace(/mixamorig[:_]?/g, '').replace(/[^a-z0-9]/g, '');

export class GLBRig implements CharacterRig {
  readonly root: THREE.Object3D;
  readonly height: number;
  readonly assetId: string;

  private readonly mixer: THREE.AnimationMixer;
  private readonly ownsMixer: boolean;
  private readonly clips = new Map<string, THREE.AnimationClip>();
  private readonly animMap: Record<string, string>;
  private readonly sockets: Record<RigSocket, THREE.Object3D>;
  private readonly attached: Record<RigSocket, THREE.Object3D | null> = { handR: null, handL: null, back: null, hip: null, head: null, chest: null };
  private locoKey = '';
  private locoAction: THREE.AnimationAction | null = null;
  private oneShot: THREE.AnimationAction | null = null;
  private oneShotName: RigAction | null = null;
  private oneShotT = 0;
  private oneShotDur = 0;
  private holding = false;
  private flashT = 0;
  private flashDur = 0;
  private readonly flashMats = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();

  constructor(
    root: THREE.Object3D, clips: THREE.AnimationClip[], animMap: Record<string, string>, height: number, assetId: string,
    mixer?: THREE.AnimationMixer | null,
  ) {
    this.root = root;
    this.height = height;
    this.assetId = assetId;
    this.animMap = animMap;
    this.ownsMixer = !mixer;
    this.mixer = mixer ?? new THREE.AnimationMixer(root);
    for (const c of clips) {
      this.clips.set(c.name, c);
      this.clips.set(norm(c.name), c);
    }
    this.sockets = {
      handR: this.findBone('handR'),
      handL: this.findBone('handL'),
      head: this.findBone('head'),
      chest: this.socketChild('chest', 0, 0.05, 0.14),
      back: this.socketChild('back', 0, 0.03, -0.17),
      hip: this.socketChild('hip', 0.17, -0.03, 0.05),
    };
  }

  private findBone(slot: RigSocket): THREE.Object3D {
    const wanted = SOCKET_BONES[slot];
    let best: THREE.Object3D | null = null;
    let bestRank = Infinity;
    this.root.traverse((o) => {
      if (!o.name) return;
      const n = norm(o.name);
      const r = wanted.indexOf(n);
      if (r >= 0 && r < bestRank) {
        best = o;
        bestRank = r;
      }
    });
    return (best as THREE.Object3D | null) ?? this.root;
  }

  /** 뼈 아래 오프셋 소켓 (월드 m 단위 오프셋을 뼈 축척으로 보정) */
  private socketChild(slot: RigSocket, x: number, y: number, z: number): THREE.Object3D {
    const bone = this.findBone(slot);
    const o = new THREE.Object3D();
    o.name = `socket_${slot}`;
    this.root.updateMatrixWorld(true);
    const ws = new THREE.Vector3();
    bone.getWorldScale(ws);
    const k = 1 / (Math.abs(ws.y) > 1e-6 ? ws.y : 1);
    o.position.set(x * k, y * k, z * k);
    bone.add(o);
    return o;
  }

  private clipFor(keys: string[]): THREE.AnimationClip | null {
    for (const k of keys) {
      const name = this.animMap[k];
      const c = (name && (this.clips.get(name) ?? this.clips.get(norm(name)))) || this.clips.get(norm(k));
      if (c) return c;
    }
    return null;
  }

  update(dt: number, st: RigState): void {
    // 이동 클립
    let keys = LOCO_KEYS[st.locomotion] ?? LOCO_KEYS.idle;
    if (st.blocking && (st.locomotion === 'idle' || st.locomotion === 'walk')) keys = ['block', ...keys];
    else if (st.aiming && (st.stance === 'bow' || st.stance === 'gun' || st.stance === 'throw') && (st.locomotion === 'idle' || st.locomotion === 'walk')) keys = ['aim', ...keys];
    const clip = this.clipFor(keys);
    const key = clip ? clip.name : '';
    if (key !== this.locoKey) {
      this.locoKey = key;
      const prev = this.locoAction;
      this.locoAction = clip ? this.mixer.clipAction(clip) : null;
      if (this.locoAction) {
        const once = LOOP_LOCO.has(norm(keys[0])) && (st.locomotion === 'dead' || st.locomotion === 'downed');
        this.locoAction.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
        this.locoAction.clampWhenFinished = once;
        this.locoAction.reset().setEffectiveWeight(1).fadeIn(0.15).play();
        if (prev && prev !== this.locoAction) prev.fadeOut(0.15);
      } else if (prev) prev.fadeOut(0.15);
    }
    if (this.locoAction) {
      const nominal = NOMINAL_SPEED[st.locomotion];
      this.locoAction.timeScale = nominal ? Math.max(0.3, Math.min(2, st.speed / nominal)) : 1;
    }
    // 1회성 동작
    if (this.oneShot) {
      this.oneShotT += dt;
      if (this.oneShotT >= this.oneShotDur && !this.holding) this.endOneShot(0.15);
      else if (this.holding && this.oneShotName) {
        const target: RigLocomotion = this.oneShotName === 'knockdown' ? 'downed' : 'dead';
        if (st.locomotion === target && this.oneShotT >= this.oneShotDur) this.endOneShot(0.25);
      }
    }
    this.mixer.update(dt);
    this.updateFlash(dt);
  }

  play(action: RigAction, opts: RigPlayOptions = {}): void {
    const clip = this.clipFor(ACTION_KEYS[action] ?? [action]);
    const phased = opts.windup !== undefined || opts.active !== undefined || opts.recovery !== undefined;
    const dur = phased ? (opts.windup ?? 0.2) + (opts.active ?? 0.08) + (opts.recovery ?? 0.25) : opts.duration ?? (clip ? clip.duration : 0.5);
    if (this.oneShot) this.oneShot.fadeOut(0.08);
    this.oneShotName = action;
    this.oneShotT = 0;
    this.oneShotDur = Math.max(0.05, dur);
    this.holding = CLAMP_ACTIONS.has(action);
    if (!clip) {
      this.oneShot = null;
      return;
    }
    const a = this.mixer.clipAction(clip);
    a.reset();
    a.setLoop(THREE.LoopOnce, 1);
    a.clampWhenFinished = this.holding;
    a.timeScale = clip.duration > 0 ? clip.duration / this.oneShotDur : 1;
    a.setEffectiveWeight(1).fadeIn(0.08).play();
    this.oneShot = a;
  }

  private endOneShot(fade: number): void {
    if (this.oneShot) this.oneShot.fadeOut(fade);
    this.oneShot = null;
    this.oneShotName = null;
    this.holding = false;
  }

  isPlaying(action?: RigAction): boolean {
    if (!this.oneShotName || this.oneShotT >= this.oneShotDur) return false;
    return !action || action === this.oneShotName;
  }

  stop(): void {
    this.endOneShot(0.12);
  }

  attach(slot: RigSocket, obj: THREE.Object3D | null): void {
    const prev = this.attached[slot];
    if (prev && prev !== obj) prev.removeFromParent();
    this.attached[slot] = obj;
    if (obj) this.sockets[slot].add(obj);
  }

  getSocketWorld(slot: RigSocket, out: THREE.Vector3): THREE.Vector3 {
    return this.sockets[slot].getWorldPosition(out);
  }

  flash(duration: number): void {
    this.flashDur = Math.max(0.01, duration);
    this.flashT = this.flashDur;
    if (this.flashMats.size === 0) {
      this.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        this.flashMats.set(m, m.material);
        const src = Array.isArray(m.material) ? m.material : [m.material];
        const clones = src.map((mat) => {
          const c = mat.clone();
          if ((c as THREE.MeshStandardMaterial).emissive) (c as THREE.MeshStandardMaterial).emissive.setRGB(1, 0.6, 0.55);
          return c;
        });
        m.material = Array.isArray(m.material) ? clones : clones[0];
      });
    }
  }

  private updateFlash(dt: number): void {
    if (this.flashMats.size === 0) return;
    this.flashT = Math.max(0, this.flashT - dt);
    const k = this.flashT / this.flashDur;
    if (k <= 0) {
      this.restoreMaterials();
      return;
    }
    for (const m of this.flashMats.keys()) {
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        const s = mat as THREE.MeshStandardMaterial;
        if (s.emissive) s.emissiveIntensity = 1.5 * k;
      }
    }
  }

  private restoreMaterials(): void {
    for (const [m, orig] of this.flashMats) {
      const cur = Array.isArray(m.material) ? m.material : [m.material];
      for (const c of cur) c.dispose();
      m.material = orig;
    }
    this.flashMats.clear();
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  dispose(): void {
    for (const k of Object.keys(this.attached) as RigSocket[]) {
      this.attached[k]?.removeFromParent();
      this.attached[k] = null;
    }
    this.restoreMaterials();
    this.mixer.stopAllAction();
    if (this.ownsMixer) this.mixer.uncacheRoot(this.root);
    this.root.removeFromParent();
  }
}
