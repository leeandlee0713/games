/**
 * Astra 에셋 도구 (Node 전용, esbuild 로 번들해 실행 — tools/astra/run.mjs 참고)
 *
 *   measure                → tools/astra/out/measure.json  (모든 assetId 의 절차적 기준 치수·폴리곤·본·소켓·충돌체)
 *   bake <id...>           → assets_src/astra/raw/<id>.glb  (절차적 모델을 PBR GLB 로 내보냄. 캐릭터는 절차 애니메이션을 클립으로 샘플링)
 *
 * 게임 런타임 코드(ProceduralAssetProvider 등)를 그대로 불러 쓰므로, 명세서의 치수는 실제 게임과 항상 일치합니다.
 */
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { AssetManifest, AssetManifestEntry } from '../../src/core/types';
import { ProceduralAssetProvider } from '../../src/engine/assets/ProceduralAssetProvider';
import type { AssetUserData, RigAction, RigLocomotion, RigState } from '../../src/engine/assets/IAssetProvider';
import { BONE_NAMES } from '../../src/engine/assets/procedural/CharacterFactory';

// ── Node 폴리필 (GLTFExporter 바이너리 출력용) ──
class NodeFileReader {
  result: ArrayBuffer | string | null = null;
  onloadend: (() => void) | null = null;
  onload: (() => void) | null = null;
  readAsArrayBuffer(b: Blob): void {
    void b.arrayBuffer().then((ab) => { this.result = ab; this.onload?.(); this.onloadend?.(); });
  }
  readAsDataURL(b: Blob): void {
    void b.arrayBuffer().then((ab) => {
      this.result = `data:${b.type || 'application/octet-stream'};base64,${Buffer.from(ab).toString('base64')}`;
      this.onload?.(); this.onloadend?.();
    });
  }
}
(globalThis as unknown as { FileReader: unknown }).FileReader ??= NodeFileReader;

/** 현판 글씨용 캔버스 대용품 (치수 측정만 하면 되므로 그리기는 무시) */
class StubCanvas {
  readonly __stub = true;
  constructor(public width: number, public height: number) {}
  getContext(): unknown {
    return new Proxy({}, {
      get: (_t, k) => (k === 'measureText' ? (s: string) => ({ width: s.length * 10 }) : k === 'canvas' ? this : () => {}),
      set: () => true,
    });
  }
}
(globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas ??= StubCanvas;

const ROOT = resolve(process.cwd());
const manifest = JSON.parse(readFileSync(resolve(ROOT, 'public/data/asset_manifest.json'), 'utf8')) as AssetManifest;
const provider = new ProceduralAssetProvider();
provider.setManifest(manifest);
const origWarn = console.warn;
const origErr = console.error;

function quiet<T>(fn: () => T): T {
  console.warn = () => {};
  console.error = () => {};
  try { return fn(); } finally { console.warn = origWarn; console.error = origErr; }
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

interface Measure {
  assetId: string;
  category: string;
  label: string;
  builder: string;
  ok: boolean;
  size: [number, number, number];
  min: [number, number, number];
  max: [number, number, number];
  triangles: number;
  vertices: number;
  meshes: number;
  skinned: boolean;
  materials: { name: string; color: string | null; vertexColors: boolean; transparent: boolean }[];
  bones?: string[];
  sockets?: string[];
  colliders?: number;
  colliderTags?: Record<string, number>;
  doors?: number;
  lights?: number;
  footprint?: [number, number];
  eaveHeight?: number;
  ridgeHeight?: number;
  height?: number;
  gateLeaves?: number;
  animations?: Record<string, string>;
  scale?: number;
  fit?: string;
  glbUrl: string | null;
  procedural: Record<string, unknown>;
}

function measureObject(e: AssetManifestEntry, obj: THREE.Object3D, ok: boolean): Measure {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3();
  let tris = 0;
  let verts = 0;
  let meshes = 0;
  let skinned = false;
  const mats = new Map<string, Measure['materials'][number]>();
  const sockets: string[] = [];
  obj.traverse((o) => {
    if (o.name.startsWith('socket_')) sockets.push(o.name);
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    meshes++;
    if ((m as unknown as THREE.SkinnedMesh).isSkinnedMesh) skinned = true;
    const g = m.geometry;
    const pos = g.getAttribute('position');
    if (!pos) return;
    const inst = (m as unknown as THREE.InstancedMesh).isInstancedMesh ? (m as unknown as THREE.InstancedMesh).count : 1;
    verts += pos.count * inst;
    tris += ((g.index ? g.index.count : pos.count) / 3) * inst;
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox!.clone().applyMatrix4(m.matrixWorld);
    box.union(bb);
    const list = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of list) {
      if (!mat) continue;
      const key = mat.name || mat.uuid;
      if (mats.has(key)) continue;
      const c = (mat as THREE.MeshStandardMaterial).color;
      mats.set(key, {
        name: mat.name || '(unnamed)',
        color: c ? `#${c.getHexString()}` : null,
        vertexColors: !!mat.vertexColors,
        transparent: !!mat.transparent,
      });
    }
  });
  const size = new THREE.Vector3();
  if (box.isEmpty()) box.set(new THREE.Vector3(), new THREE.Vector3());
  box.getSize(size);
  const ud = obj.userData as Partial<AssetUserData> & { height?: number };
  const out: Measure = {
    assetId: e.assetId,
    category: String(e.category),
    label: e.label ?? e.assetId,
    builder: String(e.procedural.builder),
    ok,
    size: [r3(size.x), r3(size.y), r3(size.z)],
    min: [r3(box.min.x), r3(box.min.y), r3(box.min.z)],
    max: [r3(box.max.x), r3(box.max.y), r3(box.max.z)],
    triangles: Math.round(tris),
    vertices: verts,
    meshes,
    skinned,
    materials: [...mats.values()],
    glbUrl: e.astraUpgrade?.glbUrl ?? null,
    procedural: e.procedural,
  };
  if (skinned) out.bones = [...BONE_NAMES];
  if (sockets.length) out.sockets = sockets;
  if (ud.colliders?.length) {
    out.colliders = ud.colliders.length;
    const tags: Record<string, number> = {};
    for (const c of ud.colliders) tags[c.tag ?? 'solid'] = (tags[c.tag ?? 'solid'] ?? 0) + 1;
    out.colliderTags = tags;
  }
  if (ud.doors?.length) out.doors = ud.doors.length;
  if (ud.lights?.length) out.lights = ud.lights.length;
  if (ud.footprint) out.footprint = ud.footprint;
  if (typeof ud.eaveHeight === 'number') out.eaveHeight = r3(ud.eaveHeight);
  if (typeof ud.ridgeHeight === 'number') out.ridgeHeight = r3(ud.ridgeHeight);
  if (typeof ud.height === 'number') out.height = r3(ud.height);
  if (ud.gateLeaves?.length) out.gateLeaves = ud.gateLeaves.length;
  if (e.astraUpgrade?.animations) out.animations = e.astraUpgrade.animations;
  if (typeof e.astraUpgrade?.scale === 'number') out.scale = e.astraUpgrade.scale;
  if (e.astraUpgrade?.fit) out.fit = e.astraUpgrade.fit;
  return out;
}

function cmdMeasure(): void {
  const res: Measure[] = [];
  for (const e of manifest.assets) {
    const obj = quiet(() => provider.build(e.assetId, { seed: 1 }));
    const ok = !obj.userData?.missing;
    const m = measureObject(e, obj, ok);
    if (e.procedural.builder === 'character') {
      const rig = quiet(() => provider.buildCharacter(e.assetId, 0));
      const sk: string[] = [];
      rig.root.traverse((o) => { if (o.name.startsWith('socket_')) sk.push(o.name); });
      m.sockets = sk;
      m.height = r3(rig.height);
    }
    res.push(m);
  }
  const file = resolve(ROOT, 'tools/astra/out/measure.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ generated: new Date().toISOString(), manifestVersion: manifest.version, assets: res }, null, 1));
  const bad = res.filter((m) => !m.ok).map((m) => m.assetId);
  console.log(`measured ${res.length} assets → ${file}${bad.length ? `  (procedural build failed in Node: ${bad.join(', ')})` : ''}`);
}

// ───────────────────────── bake ─────────────────────────

/** 절차적 공유 머티리얼 → 독립 PBR(MeshStandard) 머티리얼. onBeforeCompile 셰이더 훅은 GLB 로 가지 않으므로 제거 */
function toPBR(mat: THREE.Material, cache: Map<THREE.Material, THREE.Material>, category: string): THREE.Material {
  const hit = cache.get(mat);
  if (hit) return hit;
  const src = mat as THREE.MeshStandardMaterial;
  const out = new THREE.MeshStandardMaterial({
    name: mat.name || `${category}_mat`,
    color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
    vertexColors: !!mat.vertexColors,
    roughness: typeof src.roughness === 'number' ? src.roughness : 0.85,
    metalness: typeof src.metalness === 'number' ? src.metalness : 0,
    transparent: mat.transparent,
    opacity: mat.opacity,
    side: mat.side,
    alphaTest: mat.alphaTest,
  });
  if (src.emissive) out.emissive.copy(src.emissive);
  if (typeof src.emissiveIntensity === 'number') out.emissiveIntensity = src.emissiveIntensity;
  if (src.map) out.map = src.map;
  cache.set(mat, out);
  return out;
}

function prepareForExport(root: THREE.Object3D, category: string): void {
  const cache = new Map<THREE.Material, THREE.Material>();
  const drop: THREE.Object3D[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    // 캔버스 텍스처(현판 글씨)는 Node 에서 그릴 수 없음 → 제외 (런타임은 절차적 현판을 겹쳐 쓰지 않으므로 Astra 가 직접 텍스처로 제작)
    const list = Array.isArray(m.material) ? m.material : [m.material];
    if (list.some((x) => { const t = (x as THREE.MeshStandardMaterial).map; return !!t && (!t.image || (t.image as { __stub?: boolean }).__stub); })) { drop.push(m); return; }
    m.material = Array.isArray(m.material) ? m.material.map((x) => toPBR(x, cache, category)) : toPBR(m.material, cache, category);
    // InstancedMesh 는 glTF 코어에 없음 → 인스턴스를 개별 메쉬로 펼침
    const im = m as unknown as THREE.InstancedMesh;
    if (im.isInstancedMesh) {
      const parent = m.parent!;
      const mat4 = new THREE.Matrix4();
      for (let i = 0; i < im.count; i++) {
        im.getMatrixAt(i, mat4);
        const c = new THREE.Mesh(m.geometry, m.material);
        c.name = `${m.name || 'inst'}_${i}`;
        c.applyMatrix4(mat4.premultiply(m.matrix));
        parent.add(c);
      }
      drop.push(m);
    }
  });
  for (const d of drop) d.removeFromParent();
  // 게임플레이 userData(충돌체 등)는 런타임이 절차적 빌드에서 복사하므로 GLB 에는 식별 정보만 남김
  root.traverse((o) => { o.userData = o === root ? { assetId: root.userData.assetId, astraReference: true } : {}; });
}

const LOOP_CLIPS: { key: string; loco: RigLocomotion; speed: number; dur?: number }[] = [
  { key: 'idle', loco: 'idle', speed: 0, dur: 3.2 },
  { key: 'walk', loco: 'walk', speed: 1.5 },
  { key: 'run', loco: 'run', speed: 3.8 },
  { key: 'sprint', loco: 'sprint', speed: 5.8 },
  { key: 'crouch', loco: 'crouch', speed: 0, dur: 2 },
  { key: 'crouch_walk', loco: 'crouch_walk', speed: 1.2 },
  { key: 'swim', loco: 'swim', speed: 1.2 },
  { key: 'hang', loco: 'hang', speed: 0, dur: 2 },
  { key: 'sit', loco: 'sit', speed: 0, dur: 2 },
  { key: 'downed', loco: 'downed', speed: 0, dur: 1 },
  { key: 'fall', loco: 'fall', speed: 0, dur: 1 },
];
const CYCLE: Partial<Record<RigLocomotion, number>> = { walk: 1.3, run: 1.8, sprint: 2.2, crouch_walk: 0.9, swim: 1.2 };
const ACTION_CLIPS: { key: string; action: RigAction; dur: number; stance?: RigState['stance'] }[] = [
  { key: 'attack_light', action: 'attack_light', dur: 0.45, stance: 'fist' },
  { key: 'attack_heavy', action: 'attack_heavy', dur: 0.8, stance: 'fist' },
  { key: 'hit', action: 'hit', dur: 0.35 },
  { key: 'knockdown', action: 'knockdown', dur: 0.9 },
  { key: 'death', action: 'death', dur: 1.2 },
  { key: 'roll', action: 'roll', dur: 0.7 },
  { key: 'vault', action: 'vault', dur: 0.7 },
  { key: 'climb', action: 'climb', dur: 1.0 },
  { key: 'throw', action: 'throw', dur: 0.55 },
  { key: 'interact', action: 'interact', dur: 0.7 },
  { key: 'attack', action: 'attack_light', dur: 0.5, stance: 'blunt' },
];
/** 자세 유지형 클립 (막기·조준) */
const POSE_CLIPS: { key: string; st: Partial<RigState> }[] = [
  { key: 'block', st: { stance: 'blade', blocking: true } },
  { key: 'aim', st: { stance: 'gun', aiming: true } },
];

function baseState(loco: RigLocomotion, speed: number, stance: RigState['stance'] = 'none'): RigState {
  return { locomotion: loco, speed, stance, aiming: false, aimPitch: 0, blocking: false, drawProgress: 0, lean: 0, lookYaw: 0 };
}

/** ProceduralRig 를 30fps 로 돌려 본 회전·엉덩이 위치를 AnimationClip 으로 기록 */
function sampleClips(assetId: string, names: Record<string, string>): { root: THREE.Object3D; clips: THREE.AnimationClip[] } {
  const rig = quiet(() => provider.buildCharacter(assetId, 0));
  const root = rig.root;
  const bones: THREE.Bone[] = [];
  root.traverse((o) => { if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone); });
  const FPS = 30;
  const clips: THREE.AnimationClip[] = [];
  const record = (name: string, dur: number, step: (dt: number) => void): void => {
    const n = Math.max(2, Math.round(dur * FPS) + 1);
    const times = new Float32Array(n);
    const qs = bones.map(() => new Float32Array(n * 4));
    const hp = new Float32Array(n * 3);
    const hips = bones.find((b) => b.name === 'hips');
    for (let i = 0; i < n; i++) {
      if (i > 0) step(dur / (n - 1));
      times[i] = (i * dur) / (n - 1);
      bones.forEach((b, bi) => b.quaternion.toArray(qs[bi], i * 4));
      hips?.position.toArray(hp, i * 3);
    }
    const tracks: THREE.KeyframeTrack[] = bones.map((b, bi) => new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, qs[bi]));
    if (hips) tracks.push(new THREE.VectorKeyframeTrack('hips.position', times, hp));
    // 매니페스트 astraUpgrade.animations 의 키 → 클립 이름 규약을 그대로 따름
    clips.push(new THREE.AnimationClip(names[name] ?? name, dur, tracks));
  };
  for (const c of LOOP_CLIPS) {
    const st = baseState(c.loco, c.speed);
    for (let i = 0; i < 40; i++) rig.update(1 / 30, st); // 교차 페이드 정착
    const cyc = CYCLE[c.loco];
    const dur = cyc && c.speed > 0 ? cyc / c.speed : c.dur ?? 2;
    record(c.key, dur, (dt) => rig.update(dt, st));
  }
  for (const a of ACTION_CLIPS) {
    const st = baseState('idle', 0, a.stance ?? 'none');
    for (let i = 0; i < 40; i++) rig.update(1 / 30, st);
    rig.play(a.action, { duration: a.dur });
    record(a.key, a.dur, (dt) => rig.update(dt, st));
  }
  for (const p of POSE_CLIPS) {
    const st = { ...baseState('idle', 0), ...p.st };
    for (let i = 0; i < 40; i++) rig.update(1 / 30, st);
    record(p.key, 1.5, (dt) => rig.update(dt, st));
  }
  // 바인드(휴식) 자세로 되돌린 뒤 내보냄
  for (let i = 0; i < 40; i++) rig.update(1 / 30, baseState('idle', 0));
  return { root, clips };
}

async function exportGLB(root: THREE.Object3D, clips: THREE.AnimationClip[], file: string): Promise<number> {
  const exporter = new GLTFExporter();
  const scene = new THREE.Scene();
  scene.add(root);
  const buf = (await exporter.parseAsync(scene, { binary: true, animations: clips, onlyVisible: true })) as ArrayBuffer;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.from(buf));
  return buf.byteLength;
}

async function cmdBake(ids: string[]): Promise<void> {
  for (const id of ids) {
    const e = manifest.assets.find((a) => a.assetId === id);
    if (!e) { console.log(`skip ${id}: not in manifest`); continue; }
    let root: THREE.Object3D;
    let clips: THREE.AnimationClip[] = [];
    if (e.procedural.builder === 'character') {
      ({ root, clips } = sampleClips(id, e.astraUpgrade.animations ?? {}));
    } else {
      root = quiet(() => provider.build(id, { seed: 1 }));
    }
    root.name = id;
    root.userData.assetId = id;
    prepareForExport(root, String(e.category));
    const file = resolve(ROOT, `assets_src/astra/raw/${id}.glb`);
    const bytes = await exportGLB(root, clips, file);
    console.log(`baked ${id}: ${(bytes / 1024).toFixed(1)} KB${clips.length ? `, ${clips.length} clips` : ''}`);
  }
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'measure') cmdMeasure();
else if (cmd === 'bake') await cmdBake(rest);
else {
  console.log('usage: astra_cli measure | bake <assetId...>');
  process.exitCode = 1;
}
