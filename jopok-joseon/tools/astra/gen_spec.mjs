// ASTRA_ASSET_SPEC.md 자동 생성
//   node tools/astra/run.mjs measure && node tools/astra/gen_spec.mjs
// 입력: public/data/asset_manifest.json, tools/astra/out/measure.json, (있으면) tools/astra/out/pipeline_report.json
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { BUDGET } from './budget.mjs';

const manifest = JSON.parse(readFileSync(resolve('public/data/asset_manifest.json'), 'utf8'));
const measure = JSON.parse(readFileSync(resolve('tools/astra/out/measure.json'), 'utf8'));
const pipe = existsSync(resolve('tools/astra/out/pipeline_report.json')) ? JSON.parse(readFileSync(resolve('tools/astra/out/pipeline_report.json'), 'utf8')) : { report: [] };
const M = new Map(measure.assets.map((a) => [a.assetId, a]));
const P = new Map(pipe.report.map((r) => [r.assetId, r]));
const assets = manifest.assets;

const HAT = {
  durumi: '두건식 머리띠(왈자 차림)', heuknip: '흑립(黑笠) — 말총 갓, 넓은 양태', heuknip_tilt: '흑립을 비스듬히 쓴 모양', heuknip_worn: '해진 흑립',
  jangot: '장옷(長衣) — 머리부터 쓰는 쓰개치마형 겉옷', paraengi: '패랭이(平凉子) — 댓개비 갓', paraengi_cotton: '패랭이 + 목화송이(보부상 표식)', paraengi_cotton_big: '큰 목화송이 패랭이',
  suggeon: '수건 머리동이', tangeon: '탕건(宕巾)', choirip: '초립(草笠)', choirip_grand: '큰 초립(별감)', satgat: '삿갓', satgat_deep: '깊은 삿갓',
  jeonlip: '전립(戰笠) — 벙거지형 군모, 공작깃·상모', jeonlip_small: '작은 전립', jeonlip_gongjak: '공작깃 전립(장교)', jeonlip_band: '띠 두른 전립',
  tugu: '투구(胄)', tugu_round: '둥근 투구', none: '맨머리', headcloth: '머릿수건', heukgeon: '흑건(黑巾)', headband: '머리띠',
  nambawi: '남바위(방한모)', beonggeoji: '벙거지(군졸)', beonggeoji_ryeong: '영(令)자 벙거지', dugeon: '두건', fur_cap: '털모자(관북)', gwapimo: '과피모(청 상인 모자)', jeongdang: '정당(제주 대나무 모자)',
};
const OUTFIT = {
  jeogori_baji: '저고리·바지 (평민 남자)', dopo: '도포(道袍) — 양반 겉옷, 뒤트임·세조대', jeogori_chima: '저고리·치마', cheollik: '철릭(帖裏) — 무관 상하 연결 겉옷, 허리 주름',
  jeonbok: '전복(戰服) — 소매 없는 군복 덧옷', dujeonggap: '두정갑(頭釘甲) — 쇠못 박은 천 갑옷', kwaeja: '쾌자(快子)', short_jacket: '짧은 저고리', durumagi: '두루마기',
  open_vest: '앞트인 조끼', padded: '누비옷', myeongap: '면갑(綿甲) — 무명 겹 갑옷', qing_robe: '청 마괘(馬褂)·장포', haori_hakama: '하오리·하카마(왜관 상인)', haenyeo: '물소중이(해녀 작업복)',
};
const HAIR = { sangtu: '상투', jjok: '쪽 찐 머리', teure: '땋은 머리(총각)', queue: '변발(청인)', chonmage: '사카야키·촌마게(왜인)' };
const BODY = { male: '보통 남자', female: '여자', male_stout: '다부진 남자', male_burly: '건장한 남자', male_big: '큰 남자', male_huge: '거구' };

// 절차적 코드의 case 주석(`case 'durumi': { // 망건 + …`)을 그대로 설명으로 씀 → 명세와 실제 모델이 어긋나지 않음
const CODE_NOTES = {};
for (const f of ['CharacterFactory', 'PropFactory', 'WeaponFactory', 'VehicleFactory', 'BuildingFactory']) {
  const src = readFileSync(resolve(`src/engine/assets/procedural/${f}.ts`), 'utf8');
  for (const m of src.matchAll(/case '([a-z_0-9]+)':\s*\{?\s*\n\s*\/\/\s*([^\n]+)/g)) CODE_NOTES[m[1]] ??= m[2].trim();
}
const note = (dict, k) => CODE_NOTES[k] ?? dict[k] ?? k;

const fmt = (n) => (typeof n === 'number' ? (Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2)) : '-');
const sz = (s) => `${fmt(s[0])}×${fmt(s[1])}×${fmt(s[2])}`;
const esc = (s) => String(s ?? '').replace(/\|/g, '\\|');

function describe(e) {
  const p = e.procedural;
  const bits = [];
  if (p.body) bits.push(BODY[p.body] ?? p.body);
  if (p.hair) bits.push(HAIR[p.hair] ?? p.hair);
  if (p.hat && p.hat !== 'none') bits.push(`쓰개: ${note(HAT, p.hat)}`);
  if (p.outfit) bits.push(`옷: ${note(OUTFIT, p.outfit)}`);
  if (p.gear?.length) bits.push(`장구: ${p.gear.map((g) => (CODE_NOTES[g] ? `${g}(${CODE_NOTES[g]})` : g)).join(', ')}`);
  if (p.colors) bits.push(`색: ${Object.entries(p.colors).filter(([k]) => ['top', 'bottom', 'hat', 'belt', 'accent'].includes(k)).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  if (p.variants?.length) bits.push(`색 변형 ${p.variants.length}종`);
  if (p.style) bits.push(`양식 ${p.style}`);
  if (p.kind && e.category !== 'character') bits.push(CODE_NOTES[p.kind] ? `${p.kind}: ${CODE_NOTES[p.kind]}` : `종류 ${p.kind}`);
  if (p.source) bits.push(`원본 ${p.source}`);
  return bits.join(' · ');
}

const L = [];
const w = (s = '') => L.push(s);
const total = assets.length;
const glbDone = assets.filter((a) => a.astraUpgrade?.glbUrl).length;

w('# ASTRA_ASSET_SPEC — 조폭: 조선의 폭력배 에셋 제작 명세서');
w();
w(`> 자동 생성 문서 · 생성 ${measure.generated.slice(0, 10)} · 매니페스트 v${manifest.version} · 에셋 ${total}개 (GLB 등록 ${glbDone}개)`);
w('> 다시 만들기: `npm run astra:spec` — 치수·폴리곤·본·소켓은 게임의 절차적 모델을 직접 재어 얻으므로 언제나 실제 게임과 같습니다.');
w();
w('## 1. 교체 방식');
w();
w('게임 로직은 메쉬를 직접 만들지 않고 `assetId` 로만 요청합니다. `public/data/asset_manifest.json` 에서 해당 `assetId` 의 `astraUpgrade.glbUrl` 에 GLB 경로를 넣으면 그 에셋만 GLB 로 바뀌고, 비어 있거나 읽기에 실패한 에셋은 절차적 저폴리 모델로 자동 대체됩니다. 코드 수정은 필요 없습니다.');
w();
w('```');
w('Astra 원본(.blend / 생성 GLB)');
w('  → assets_src/astra/raw/<assetId>.glb          (원본 GLB, 무압축)');
w('  → npm run astra:pipeline -- --apply           (LOD 생성 · Draco/meshopt 압축 · 검증 · 매니페스트 갱신)');
w('  → public/assets/astra/<assetId>.glb          (배포본)');
w('  → 게임 F2 개발 패널 [Procedural ↔ GLB]         (즉시 확인, 새로고침 불필요)');
w('```');
w();
w('충돌체·문 위치·조명·발판은 GLB 에 넣지 않습니다. 런타임이 같은 `assetId`·매개변수의 절차적 모델에서 그대로 복사하므로, GLB 는 아래 기준 치수(외곽 상자)에 맞춰야 플레이어가 벽을 통과하거나 허공을 밟는 일이 없습니다.');
w();
w('## 2. 공통 규격');
w();
w('| 항목 | 규격 |');
w('|---|---|');
w('| 형식 | glTF 2.0 바이너리(.glb), 파일 하나에 메쉬·머티리얼·텍스처·애니메이션 포함 |');
w('| 단위·축 | 1 unit = 1 m, Y 위, 정면 +Z (glTF 기본) |');
w('| 원점 | 바닥 중심 (건물·소품·인물 발바닥). 무기·투사체는 §6 |');
w('| 머티리얼 | PBR metallic-roughness (`MeshStandardMaterial` 로 읽힘). 단청·기와·회벽·초가는 roughness 0.7 이상, 금속(투구·환도 날·용두)만 metalness 사용 |');
w('| 색 공간 | baseColor·emissive 는 sRGB, normal·ORM 은 linear |');
w('| 텍스처 | KTX2(Basis Universal): 색 텍스처 ETC1S, 노멀 UASTC. 가로·세로 2의 거듭제곱, 범주별 최대 크기는 §3 |');
w('| 압축 | 정적 에셋 Draco(KHR_draco_mesh_compression), 애니메이션 에셋 meshopt(EXT_meshopt_compression) — 파이프라인이 자동 적용 |');
w('| LOD | 형제 노드 `LOD0`(원본) · `LOD1` · `LOD2`. 파이프라인이 자동 생성하며, 직접 만든 LOD 도 같은 이름이면 그대로 쓰임. 전환 거리는 `astraUpgrade.lodDistances` (기본: 건물 0/70/170 m, 담장 0/55/140, 탈것 0/40/110, 소품 0/35/90) |');
w('| 계절 | 건물·담장·소품 머티리얼에는 눈 덮임·젖음 셰이더가 자동으로 붙음(위를 향한 면). 활엽수 잎 머티리얼·메쉬 이름에 `leaf`/`leaves`/`foliage`/`canopy` 를 넣으면 겨울에 숨겨짐 |');
w('| 밤 조명 | 초롱·횃불·창호 불빛은 emissive 로 칠함. 실제 점광원은 절차적 모델의 조명 목록을 런타임이 붙임 |');
w('| 이름 | 노드·머티리얼 이름은 ASCII snake_case. 현판 한자는 텍스처로 그림 |');
w();
w('## 3. 범주별 예산');
w();
w('| 범주 | 개수 | LOD0 삼각형 상한 | LOD 비율 (LOD1/LOD2) | 텍스처 최대 | 절차적 기준 삼각형 (최소~최대) |');
w('|---|---:|---:|---|---:|---|');
for (const [cat, b] of Object.entries(BUDGET)) {
  const list = measure.assets.filter((a) => a.category === cat);
  if (!list.length) continue;
  const t = list.map((a) => a.triangles);
  w(`| ${cat} | ${list.length} | ${b.tris.toLocaleString()} | ${b.lods.length ? b.lods.map((r) => `${Math.round(r * 100)}%`).join(' / ') : '없음'} | ${b.tex} | ${Math.min(...t)}~${Math.max(...t)} |`);
}
w();
w('인물은 LOD 대신 60 m 밖에서 `imp_*` 저폴리 대역(InstancedMesh)으로, 180 m 밖에서는 점으로 바뀝니다. 그래서 인물 GLB 는 LOD0 하나만 있으면 됩니다.');
w();

// ── 인물 ──
const chars = assets.filter((a) => a.category === 'character');
const sample = M.get('chr_player');
w('## 4. 인물 (character)');
w();
w('### 4.1 골격');
w();
w('본 이름은 아래와 같거나 Mixamo 표준 이름(`mixamorig:Hips` 등)이면 자동으로 대응됩니다. 무기는 손 본에, 등짐·화살통은 소켓에 붙습니다.');
w();
w('| 본 | 부모 | 용도 |');
w('|---|---|---|');
const PARENT = [-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 3, 10, 11, 12, 1, 14, 15, 1, 17, 18];
const USE = { root: '이동 기준(발바닥, 움직이지 않음)', hips: '골반 · 루트 모션 없음, 높이만 출렁임', chest: '등 소켓·가슴 소켓', head: '머리 소켓(갓·전립이 붙음)', handR: '오른손 무기 (칼·곤봉·조총)', handL: '왼손 (활·방패·초롱)', footL: '발 IK', footR: '발 IK' };
(sample?.bones ?? []).forEach((b, i) => w(`| \`${b}\` | ${PARENT[i] >= 0 ? `\`${sample.bones[PARENT[i]]}\`` : '-'} | ${USE[b] ?? ''} |`));
w();
w(`소켓(빈 노드, 본의 자식): ${(sample?.sockets ?? []).map((s) => `\`${s}\``).join(', ')}. 없으면 런타임이 같은 위치에 만듭니다.`);
w();
w('바인드 자세는 A-포즈(팔 45° 내림), 정면 +Z. 키는 체형별로 맞춥니다: 보통 남자 1.68 m, 여자 1.55 m, 다부진·건장한 남자 1.70~1.74 m, 큰 남자·거구 1.80~1.92 m (아래 목록의 높이 열).');
w();
w('### 4.2 애니메이션 클립');
w();
w('클립 이름은 에셋마다 `astraUpgrade.animations` 의 값(예: `walk → "Walk"`)을 따르고, 목록에 없는 동작은 키 이름 그대로 씁니다. 빠진 동작은 런타임이 비슷한 클립으로 대체합니다(오른쪽 열).');
w();
w('| 키 | 반복 | 권장 길이 | 없을 때 대체 |');
w('|---|---|---|---|');
const CLIPS = [
  ['idle', '반복', '2~4 s', '-'], ['walk', '반복', '한 걸음 주기 0.87 s @1.5 m/s', 'idle'], ['run', '반복', '0.47 s @3.8 m/s', 'walk'], ['sprint', '반복', '0.38 s @5.8 m/s', 'run'],
  ['crouch / crouch_walk', '반복', '-', 'idle / walk'], ['jump / fall', '1회 / 반복', '0.4 s / -', 'idle'], ['hang / hang_move', '반복', '-', 'idle'], ['swim', '반복', '1 s', 'idle'],
  ['sit / mounted / drive / row / carry', '반복', '-', 'idle'], ['cower / bound / downed / dead', '반복', '-', 'crouch / idle / knockdown'],
  ['attack_light', '1회', '0.45 s (준비 40% · 타격 15% · 회복)', 'attack'], ['attack_heavy', '1회', '0.8 s', 'attack_light'], ['attack_thrust', '1회', '0.5 s', 'attack_light'],
  ['throw / shoot / bow_release / reload', '1회', '0.55 / 0.35 / 0.35 / 2.0 s', 'attack_light / aim'], ['block / parry / block_hit', '자세 / 1회', '- / 0.4 / 0.3 s', 'hit'],
  ['hit / stagger', '1회', '0.35 / 0.7 s', 'hit'], ['knockdown / getup / death', '1회(마지막 자세 유지)', '0.9 / 1.1 / 1.2 s', 'death'],
  ['roll / vault / climb / land_hard', '1회', '0.7 / 0.7 / 1.0 / 0.6 s', 'climb'], ['interact / bind / struggle / eat / smoke / point / whistle', '1회', '0.7~3 s', 'interact'],
  ['stealth_kill / push', '1회', '1.4 / 0.5 s', 'attack_thrust'],
];
for (const c of CLIPS) w(`| ${c[0]} | ${c[1]} | ${c[2]} | ${c[3]} |`);
w();
w('루트 모션은 쓰지 않습니다(이동은 게임이 함). 보행 클립은 제자리 걸음으로, 발이 미끄러지지 않도록 위 주기에 맞춥니다.');
w();
w('### 4.3 인물 목록');
w();
w('| assetId | 이름 | 키(m) | 기준 외곽 W×H×D (m) | 기준 삼각형 | 고증·외형 | GLB |');
w('|---|---|---:|---|---:|---|---|');
for (const e of chars) {
  const m = M.get(e.assetId);
  w(`| \`${e.assetId}\` | ${esc(e.label)} | ${fmt(m?.height)} | ${m ? sz(m.size) : '-'} | ${m?.triangles ?? '-'} | ${esc(describe(e))} | ${e.astraUpgrade?.glbUrl ? '✔' : ''} |`);
}
w();
w('대역(`imp_*`)은 같은 인물의 정지 자세 저폴리(삼각형 400 이하, 텍스처 512 이하)입니다. 대역 GLB 가 없으면 원본 인물의 절차적 대역이 쓰입니다.');
w();

// ── 건물·담장 ──
for (const [cat, title] of [['building', '5. 건물 (building)'], ['wall', '5b. 담장·성곽 (wall)']]) {
  const list = assets.filter((a) => a.category === cat);
  w(`## ${title}`);
  w();
  if (cat === 'building') {
    w('`fit: "stretch"` 인 건물은 배치마다 폭(w)·깊이(d)가 달라서, GLB 를 기준 크기로 만들면 런타임이 외곽 상자를 배치 크기에 맞춰 늘립니다. 기둥 간격(칸)이 늘어나 보이지 않게, 기준 크기의 0.8~1.3배에서 자연스러운 비례로 만듭니다. 문은 정면(+Z) 가운데, 기단 앞 계단은 +Z 모서리에 둡니다.');
  } else {
    w('담장은 로컬 X 방향으로 길이 1 단위(기준 길이)를 만들고, 런타임이 `length` 매개변수로 늘립니다. 반복 무늬(돌 쌓기·기와 골)가 늘어나 보이지 않게 텍스처 좌표를 월드 기준으로 반복시키거나, 짧은 마디를 여러 번 배치할 수 있게 만듭니다.');
  }
  w();
  w('| assetId | 이름 | 기준 외곽 W×H×D (m) | 처마/용마루 높이 | 기준 삼각형 | 충돌체 (종류별) | 문·조명 | 비고 | GLB |');
  w('|---|---|---|---|---:|---|---|---|---|');
  for (const e of list) {
    const m = M.get(e.assetId);
    const tags = m?.colliderTags ? Object.entries(m.colliderTags).map(([k, v]) => `${k} ${v}`).join(', ') : '-';
    const eave = m?.eaveHeight !== undefined ? `${fmt(m.eaveHeight)} / ${fmt(m.ridgeHeight)}` : '-';
    const dl = [m?.doors ? `문 ${m.doors}` : '', m?.lights ? `조명 ${m.lights}` : '', m?.gateLeaves ? `문짝 ${m.gateLeaves}` : ''].filter(Boolean).join(', ') || '-';
    w(`| \`${e.assetId}\` | ${esc(e.label)} | ${m ? sz(m.size) : '-'} | ${eave} | ${m?.triangles ?? '-'} | ${tags} | ${dl} | ${esc(describe(e))}${e.astraUpgrade?.fit ? ` · fit ${e.astraUpgrade.fit}` : ''} | ${e.astraUpgrade?.glbUrl ? '✔' : ''} |`);
  }
  w();
}
w('충돌체 종류: `solid` 벽·몸체, `roof` 걸을 수 있는 지붕면(지붕 위 추격), `floor` 기단·마루, `ledge` 매달리기 모서리, `gate` 성문짝. GLB 의 지붕 경사·처마 높이가 위 값과 다르면 지붕 위를 걷는 캐릭터가 떠 보이므로, 처마·용마루 높이는 ±10 cm 안에서 맞춥니다.');
w();

// ── 탈것 ──
w('## 6. 탈것·무기·소품·효과');
w();
w('### 6.1 탈것 (vehicle)');
w();
w('말·조랑말은 클립 `idle` / `walk` / `gallop`(이름은 `astraUpgrade.animations`), 기수가 앉을 빈 노드 `saddle` 을 둡니다(없으면 몸높이 78% 지점에 자동 생성). 배·달구지·가마는 정지 모델이며, 노·바퀴처럼 움직이는 부품은 이름을 `oar_L`/`oar_R`/`wheel_*` 로 둡니다.');
w();
w('| assetId | 이름 | 기준 외곽 W×H×D (m) | 기준 삼각형 | 클립 | GLB |');
w('|---|---|---|---:|---|---|');
for (const e of assets.filter((a) => a.category === 'vehicle')) {
  const m = M.get(e.assetId);
  w(`| \`${e.assetId}\` | ${esc(e.label)} | ${m ? sz(m.size) : '-'} | ${m?.triangles ?? '-'} | ${e.astraUpgrade?.animations ? Object.values(e.astraUpgrade.animations).join(', ') : '-'} | ${e.astraUpgrade?.glbUrl ? '✔' : ''} |`);
}
w();
w('### 6.2 무기 (weapon)');
w();
w('- 근접·장병기: 원점 = 자루 끝(병부·물미), 로컬 +Y 로 뻗음, 칼날의 날 쪽 = +Z. 쥐는 위치는 `weapons.json` 의 `grip` 이 정함.');
w('- 활: 원점 = 줌통, 활대 ±Y, 활 등 +Z, 시위 -Z. 시위 양 끝 빈 노드 `bowStringTop` / `bowStringBot` 을 두면 당김이 표현됨.');
w('- 조총: 원점 = 개머리 손목(방아쇠 뒤), 총구 +Y, 윗면 -Z, 용두(화승 장치) -X.');
w('- 돌은 중심 원점, 초롱은 손잡이 원점(등은 아래로 매달림), 투사체는 +Z 를 향하고 중심 원점.');
w();
w('| assetId | 이름 | 기준 외곽 W×H×D (m) | 기준 삼각형 | GLB |');
w('|---|---|---|---:|---|');
for (const e of assets.filter((a) => a.category === 'weapon')) {
  const m = M.get(e.assetId);
  w(`| \`${e.assetId}\` | ${esc(e.label)} | ${m ? sz(m.size) : '-'} | ${m?.triangles ?? '-'} | ${e.astraUpgrade?.glbUrl ? '✔' : ''} |`);
}
w();
w('### 6.3 소품·나무 (prop)');
w();
w('`seed`·`text`·`color` 매개변수로 모양이 바뀌는 소품(가판대 물건, 가게 깃발 글자, 세력 깃발 색·글자, 짐 더미)은 GLB 한 벌로는 배치마다 다른 모습을 담지 못합니다. 이런 소품은 절차적 모델을 그대로 두거나, 변형마다 assetId 를 따로 등록합니다 (예: `prop_stall_cloth`, `prop_stall_pottery`).');
w();
w('나무는 줄기와 잎을 다른 머티리얼로 나누고 잎 머티리얼 이름에 `leaves` 를 넣습니다(겨울에 활엽수 잎이 사라짐, 소나무 `tree_pine`·대나무는 상록). 바람 흔들림은 셰이더가 하므로 잎에 애니메이션을 넣지 않습니다.');
w();
w('| assetId | 이름 | 기준 외곽 W×H×D (m) | 기준 삼각형 | 충돌체 | 비고 | GLB |');
w('|---|---|---|---:|---:|---|---|');
for (const e of assets.filter((a) => a.category === 'prop')) {
  const m = M.get(e.assetId);
  w(`| \`${e.assetId}\` | ${esc(e.label)} | ${m ? sz(m.size) : '-'} | ${m?.triangles ?? '-'} | ${m?.colliders ?? '-'} | ${esc(describe(e))} | ${e.astraUpgrade?.glbUrl ? '✔' : ''} |`);
}
w();
w('### 6.4 효과 (fx)');
w();
w('파티클 한 장(쿼드·저폴리)과 머티리얼만 씁니다. 투명 효과는 `alphaMode: BLEND`, 깊이 쓰기 끔. 삼각형 300 이하, 텍스처 256 이하.');
w();
w(`대상: ${assets.filter((a) => a.category === 'fx').map((e) => `\`${e.assetId}\` (${esc(e.label)})`).join(', ')}`);
w();

// ── 파이프라인 결과 ──
w('## 7. 등록된 GLB 와 파이프라인 결과');
w();
if (pipe.report.length) {
  w(`최근 파이프라인 실행: ${String(pipe.generated).slice(0, 16).replace('T', ' ')} · 압축 ${pipe.draco ? '사용' : '끔'}`);
  w();
  w('| assetId | 원본 KB | 배포 KB | 삼각형 LOD0/1/2 | 클립 | 검증 |');
  w('|---|---:|---:|---|---:|---|');
  for (const r of pipe.report) w(`| \`${r.assetId}\` | ${r.rawKB} | ${r.outKB} | ${r.tris.filter((t, i) => i === 0 || t > 0).join(' / ')} | ${r.clips || '-'} | ${r.issues.length ? esc(r.issues.join('; ')) : '통과'} |`);
  w();
  w('현재 등록된 GLB 는 절차적 모델을 그대로 구운 기준본입니다. 파이프라인·LOD·압축·폴백 경로를 검증하는 용도이며, 같은 경로에 Astra 제작본을 덮어쓰면 그대로 교체됩니다.');
} else {
  w('아직 파이프라인을 실행한 기록이 없습니다.');
}
w();
w('## 8. 검수 목록');
w();
w('1. `npm run astra:pipeline -- <assetId>` 의 검증 줄이 모두 “통과” — 크기 ±15%, 바닥 높이, 삼각형 예산, 필수 본(hips·spine·chest·neck·head·handL·handR·footL·footR), 매니페스트에 적힌 클립, 텍스처 규격.');
w('2. 게임에서 F2 → [Procedural ↔ GLB] 로 바꿔 같은 자리에서 비교: 문으로 드나들기, 지붕 위 달리기, 담 넘기가 그대로 되는지.');
w('3. 인물: 걷기·달리기에서 발 미끄러짐, 무기 쥔 손 방향(날 +Z), 갓·전립이 머리에 맞는지.');
w('4. 밤·눈·비: 초롱 emissive, 지붕 눈 덮임, 젖은 기와 반사.');
w('5. 디버그 패널의 에셋 줄에서 대체(fallback) 수가 늘지 않는지.');
w();

writeFileSync(resolve('ASTRA_ASSET_SPEC.md'), L.join('\n'));
console.log(`ASTRA_ASSET_SPEC.md: ${L.length} lines, ${total} assets`);
