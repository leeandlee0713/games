// Astra GLB 최적화 파이프라인
//   node tools/astra/pipeline.mjs [--apply] [--no-draco] [id...]
//
// assets_src/astra/raw/<id>.glb  →  public/assets/astra/<id>.glb
//   1) dedup · prune · (애니메이션) resample
//   2) LOD: 정적 메쉬는 LOD0(원본) + LOD1 + LOD2 를 형제 노드로 생성 (meshoptimizer 단순화)
//      — 노드 이름 규약 'LOD0' / 'LOD1' / 'LOD2' 를 런타임(AstraGLBAssetProvider)이 THREE.LOD 로 조립
//   3) Draco(KHR_draco_mesh_compression) 기하 압축
//   4) 검증: 절차적 기준 치수(measure.json) 대비 크기 오차, 삼각형 예산, 필수 본·클립, 텍스처 규격
// --apply 를 주면 asset_manifest.json 의 astraUpgrade.glbUrl 을 갱신합니다.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, resample, draco, meshopt, quantize, weldPrimitive, simplifyPrimitive, getBounds } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder } from 'meshoptimizer';
import draco3d from 'draco3dgltf';
import { readFileSync, writeFileSync, readdirSync, mkdirSync, statSync, existsSync } from 'node:fs';
import { resolve, basename } from 'node:path';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const DRACO = !args.includes('--no-draco');
const only = args.filter((a) => !a.startsWith('--'));

const RAW = resolve('assets_src/astra/raw');
const OUT = resolve('public/assets/astra');
const MANIFEST = resolve('public/data/asset_manifest.json');
const MEASURE = resolve('tools/astra/out/measure.json');
mkdirSync(OUT, { recursive: true });

import { BUDGET } from './budget.mjs';
const REQUIRED_BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'handL', 'handR', 'footL', 'footR'];
const BONE_ALIASES = { handl: ['lefthand', 'handl'], handr: ['righthand', 'handr'], footl: ['leftfoot', 'footl'], footr: ['rightfoot', 'footr'], hips: ['hips', 'pelvis'], chest: ['chest', 'spine2', 'upperchest'] };
const norm = (s) => s.toLowerCase().replace(/mixamorig[:_]?/g, '').replace(/[^a-z0-9]/g, '');

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const measure = existsSync(MEASURE) ? JSON.parse(readFileSync(MEASURE, 'utf8')).assets : [];
const ref = new Map(measure.map((m) => [m.assetId, m]));

await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
  'draco3d.encoder': await draco3d.createEncoderModule(),
  'meshopt.encoder': MeshoptEncoder,
});

function triCount(doc, filter) {
  let t = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    if (filter && !filter(mesh)) continue;
    for (const p of mesh.listPrimitives()) {
      const idx = p.getIndices();
      const pos = p.getAttribute('POSITION');
      t += (idx ? idx.getCount() : pos ? pos.getCount() : 0) / 3;
    }
  }
  return Math.round(t);
}

/**
 * 텍스처 없는 저폴리(면마다 정점 색) 프리미티브 단순화: 위치만으로 용접 → meshoptimizer → 색은 첫 정점 값.
 * 노멀을 넣지 않으므로 three 가 평면 음영(flatShading)으로 그림.
 */
function simplifyFlat(doc, prim, ratio) {
  const pos = prim.getAttribute('POSITION');
  if (!pos) return null;
  const col = prim.getAttribute('COLOR_0');
  const idx = prim.getIndices();
  const n = idx ? idx.getCount() : pos.getCount();
  const key = new Map();
  const P = [];
  const C = [];
  const I = new Uint32Array(n);
  const a = [0, 0, 0];
  const cc = [0, 0, 0, 1];
  const cs = col ? col.getElementSize() : 0;
  for (let i = 0; i < n; i++) {
    const vi = idx ? idx.getScalar(i) : i;
    pos.getElement(vi, a);
    const k = `${Math.round(a[0] * 1e3)},${Math.round(a[1] * 1e3)},${Math.round(a[2] * 1e3)}`;
    let id = key.get(k);
    if (id === undefined) {
      id = P.length / 3;
      key.set(k, id);
      P.push(a[0], a[1], a[2]);
      if (col) { col.getElement(vi, cc); for (let j = 0; j < cs; j++) C.push(cc[j]); }
    }
    I[i] = id;
  }
  const positions = new Float32Array(P);
  const target = Math.max(3, Math.floor((n * ratio) / 3) * 3);
  const [out] = MeshoptSimplifier.simplify(I, positions, 3, target, ratio > 0.3 ? 0.05 : 0.15, []);
  if (out.length < 3) return null;
  const buf = doc.getRoot().listBuffers()[0];
  const out32 = new Uint32Array(out);
  const c = doc.createPrimitive().setMaterial(prim.getMaterial()).setMode(prim.getMode());
  c.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(positions).setBuffer(buf));
  if (col) {
    const ctype = cs === 4 ? 'VEC4' : 'VEC3';
    c.setAttribute('COLOR_0', doc.createAccessor().setType(ctype).setArray(new Float32Array(C)).setBuffer(buf));
  }
  c.setIndices(doc.createAccessor().setType('SCALAR').setArray(out32).setBuffer(buf));
  return c;
}

/** 정적 메쉬 노드 트리를 LOD 사본으로 복제 (노멀 제거 → 용접 → 단순화: 멀리서는 평면 음영 저폴리) */
function copyTree(doc, node, ratio, lodMeshes) {
  const n = doc.createNode(node.getName()).setTranslation(node.getTranslation()).setRotation(node.getRotation()).setScale(node.getScale());
  const mesh = node.getMesh();
  if (mesh) {
    const m = doc.createMesh(`${mesh.getName()}_lod`);
    for (const p of mesh.listPrimitives()) {
      const mat = p.getMaterial();
      const textured = !!mat && (!!mat.getBaseColorTexture() || !!mat.getNormalTexture());
      let c;
      if (textured) {
        c = p.clone();
        if (c.getAttribute('NORMAL')) c.setAttribute('NORMAL', null);
        weldPrimitive(c, {});
        simplifyPrimitive(c, { simplifier: MeshoptSimplifier, ratio, error: ratio > 0.3 ? 0.04 : 0.1, lockBorder: false });
      } else {
        c = simplifyFlat(doc, p, ratio);
      }
      if (c) m.addPrimitive(c);
    }
    lodMeshes.add(m);
    n.setMesh(m);
  }
  for (const ch of node.listChildren()) n.addChild(copyTree(doc, ch, ratio, lodMeshes));
  return n;
}

function buildLODs(doc, ratios) {
  const lodMeshes = new Set();
  // 원본이 이미 가벼우면 LOD 를 만들지 않음 (노드·드로콜만 늘어남)
  if (!ratios.length || triCount(doc) < 600) return lodMeshes;
  for (const scene of doc.getRoot().listScenes()) {
    for (const top of scene.listChildren()) {
      if (top.getSkin() || top.listChildren().some((c) => c.getName().startsWith('LOD'))) continue;
      const kids = top.listChildren();
      const hasMesh = (n) => !!n.getMesh() || n.listChildren().some(hasMesh);
      if (!kids.some(hasMesh)) continue;
      const lod0 = doc.createNode('LOD0');
      for (const k of kids) { top.removeChild(k); lod0.addChild(k); }
      top.addChild(lod0);
      ratios.forEach((r, i) => {
        const g = doc.createNode(`LOD${i + 1}`);
        for (const k of lod0.listChildren()) g.addChild(copyTree(doc, k, r, lodMeshes));
        top.addChild(g);
      });
    }
  }
  return lodMeshes;
}

function validate(doc, entry, issues) {
  const cat = String(entry.category);
  const b = BUDGET[cat] ?? BUDGET.prop;
  const r = ref.get(entry.assetId);
  // 크기: LOD0 기준 경계 상자를 절차적 기준과 비교
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const bb = getBounds(scene);
  const size = [0, 1, 2].map((i) => bb.max[i] - bb.min[i]);
  if (r && entry.astraUpgrade?.fit !== 'stretch') {
    const s = entry.astraUpgrade?.scale ?? 1;
    size.forEach((v, i) => {
      const want = r.size[i];
      if (want > 0.05 && Math.abs(v * s - want) / want > 0.15) issues.push(`size ${'XYZ'[i]} ${(v * s).toFixed(2)}m vs 기준 ${want.toFixed(2)}m (±15% 초과)`);
    });
    if (Math.abs(bb.min[1] * s - r.min[1]) > 0.05 * Math.max(1, size[1])) issues.push(`바닥 높이 어긋남 (min.y=${(bb.min[1] * s).toFixed(2)}, 기준 ${r.min[1].toFixed(2)})`);
  }
  const lod0 = triCount(doc, (m) => !m.getName().endsWith('_lod'));
  if (lod0 > b.tris) issues.push(`LOD0 삼각형 ${lod0} > 예산 ${b.tris}`);
  if (cat === 'character') {
    const names = new Set(doc.getRoot().listNodes().map((n) => norm(n.getName())));
    for (const req of REQUIRED_BONES) {
      const al = BONE_ALIASES[norm(req)] ?? [norm(req)];
      if (!al.some((a) => names.has(a))) issues.push(`필수 본 없음: ${req}`);
    }
    const clips = new Set(doc.getRoot().listAnimations().map((a) => a.getName()));
    for (const [k, clip] of Object.entries(entry.astraUpgrade?.animations ?? {})) {
      if (!clips.has(clip) && !clips.has(k)) issues.push(`클립 없음: ${k} (→ '${clip}')`);
    }
  }
  for (const t of doc.getRoot().listTextures()) {
    const sz = t.getSize();
    const mime = t.getMimeType();
    if (sz && (sz[0] > b.tex || sz[1] > b.tex)) issues.push(`텍스처 ${t.getName() || t.getURI()} ${sz[0]}×${sz[1]} > ${b.tex}`);
    if (sz && ((sz[0] & (sz[0] - 1)) || (sz[1] & (sz[1] - 1)))) issues.push(`텍스처 ${t.getName()} 2의 거듭제곱 아님`);
    if (mime !== 'image/ktx2') issues.push(`텍스처 ${t.getName() || '(무명)'} 형식 ${mime} — 배포본은 KTX2(Basis) 권장`);
  }
  return { lod0, size: size.map((v) => +v.toFixed(3)) };
}

const files = readdirSync(RAW).filter((f) => f.endsWith('.glb')).filter((f) => !only.length || only.includes(basename(f, '.glb')));
const report = [];
for (const f of files) {
  const id = basename(f, '.glb');
  const entry = manifest.assets.find((a) => a.assetId === id);
  if (!entry) { console.log(`skip ${id}: manifest 에 없음`); continue; }
  const src = resolve(RAW, f);
  const doc = await io.read(src);
  const issues = [];
  const cat = String(entry.category);
  const b = BUDGET[cat] ?? BUDGET.prop;
  await doc.transform(dedup(), prune({ keepLeaves: cat === 'character' }));
  if (doc.getRoot().listAnimations().length) await doc.transform(resample({ tolerance: 1e-4 }));
  const info = validate(doc, entry, issues);
  buildLODs(doc, b.lods);
  const lodTris = b.lods.map((_, i) => {
    let t = 0;
    for (const s of doc.getRoot().listScenes()) for (const top of s.listChildren()) {
      const g = top.listChildren().find((c) => c.getName() === `LOD${i + 1}`);
      g?.traverse((n) => { const m = n.getMesh(); if (m) for (const p of m.listPrimitives()) t += (p.getIndices()?.getCount() ?? 0) / 3; });
    }
    return Math.round(t);
  });
  // 애니메이션이 있는 에셋(인물·탈것)은 EXT_meshopt_compression (키프레임까지 압축), 정적 에셋은 Draco
  const animated = doc.getRoot().listAnimations().length > 0;
  if (DRACO && animated) await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  else if (DRACO) await doc.transform(draco({ method: 'edgebreaker', quantizePosition: 14, quantizeNormal: 10, quantizeColor: 8, quantizeGeneric: 12 }));
  await doc.transform(prune({ keepLeaves: cat === 'character' }));
  const dst = resolve(OUT, `${id}.glb`);
  await io.write(dst, doc);
  const rawKB = statSync(src).size / 1024;
  const outKB = statSync(dst).size / 1024;
  const row = { assetId: id, category: cat, rawKB: +rawKB.toFixed(1), outKB: +outKB.toFixed(1), tris: [info.lod0, ...lodTris], size: info.size, clips: doc.getRoot().listAnimations().length, issues };
  report.push(row);
  console.log(`${id.padEnd(18)} ${rawKB.toFixed(0).padStart(5)}KB → ${outKB.toFixed(0).padStart(4)}KB  tris ${row.tris.filter((t, i) => i === 0 || t > 0).join('/')}${row.clips ? `  clips ${row.clips}` : ''}${issues.length ? `\n    ! ${issues.join('\n    ! ')}` : ''}`);
  if (APPLY) entry.astraUpgrade.glbUrl = `assets/astra/${id}.glb`;
}
writeFileSync(resolve('tools/astra/out/pipeline_report.json'), JSON.stringify({ generated: new Date().toISOString(), draco: DRACO, report }, null, 1));
if (APPLY) {
  // 한 줄에 에셋 하나씩 쓰는 기존 형식 유지
  const txt = readFileSync(MANIFEST, 'utf8');
  let out = txt;
  for (const r of report) {
    const re = new RegExp(`("assetId": "${r.assetId}"[^\\n]*?"glbUrl": )(null|"[^"]*")`);
    out = out.replace(re, `$1"assets/astra/${r.assetId}.glb"`);
  }
  writeFileSync(MANIFEST, out);
  console.log(`manifest: ${report.length}개 glbUrl 갱신`);
}
