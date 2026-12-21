# ASTRA_ASSET_SPEC — 조폭: 조선의 폭력배 에셋 제작 명세서

> 자동 생성 문서 · 생성 2026-12-21 · 매니페스트 v1 · 에셋 266개 (GLB 등록 17개)
> 다시 만들기: `npm run astra:spec` — 치수·폴리곤·본·소켓은 게임의 절차적 모델을 직접 재어 얻으므로 언제나 실제 게임과 같습니다.

## 1. 교체 방식

게임 로직은 메쉬를 직접 만들지 않고 `assetId` 로만 요청합니다. `public/data/asset_manifest.json` 에서 해당 `assetId` 의 `astraUpgrade.glbUrl` 에 GLB 경로를 넣으면 그 에셋만 GLB 로 바뀌고, 비어 있거나 읽기에 실패한 에셋은 절차적 저폴리 모델로 자동 대체됩니다. 코드 수정은 필요 없습니다.

```
Astra 원본(.blend / 생성 GLB)
  → assets_src/astra/raw/<assetId>.glb          (원본 GLB, 무압축)
  → npm run astra:pipeline -- --apply           (LOD 생성 · Draco/meshopt 압축 · 검증 · 매니페스트 갱신)
  → public/assets/astra/<assetId>.glb          (배포본)
  → 게임 F2 개발 패널 [Procedural ↔ GLB]         (즉시 확인, 새로고침 불필요)
```

충돌체·문 위치·조명·발판은 GLB 에 넣지 않습니다. 런타임이 같은 `assetId`·매개변수의 절차적 모델에서 그대로 복사하므로, GLB 는 아래 기준 치수(외곽 상자)에 맞춰야 플레이어가 벽을 통과하거나 허공을 밟는 일이 없습니다.

## 2. 공통 규격

| 항목 | 규격 |
|---|---|
| 형식 | glTF 2.0 바이너리(.glb), 파일 하나에 메쉬·머티리얼·텍스처·애니메이션 포함 |
| 단위·축 | 1 unit = 1 m, Y 위, 정면 +Z (glTF 기본) |
| 원점 | 바닥 중심 (건물·소품·인물 발바닥). 무기·투사체는 §6 |
| 머티리얼 | PBR metallic-roughness (`MeshStandardMaterial` 로 읽힘). 단청·기와·회벽·초가는 roughness 0.7 이상, 금속(투구·환도 날·용두)만 metalness 사용 |
| 색 공간 | baseColor·emissive 는 sRGB, normal·ORM 은 linear |
| 텍스처 | KTX2(Basis Universal): 색 텍스처 ETC1S, 노멀 UASTC. 가로·세로 2의 거듭제곱, 범주별 최대 크기는 §3 |
| 압축 | 정적 에셋 Draco(KHR_draco_mesh_compression), 애니메이션 에셋 meshopt(EXT_meshopt_compression) — 파이프라인이 자동 적용 |
| LOD | 형제 노드 `LOD0`(원본) · `LOD1` · `LOD2`. 파이프라인이 자동 생성하며, 직접 만든 LOD 도 같은 이름이면 그대로 쓰임. 전환 거리는 `astraUpgrade.lodDistances` (기본: 건물 0/70/170 m, 담장 0/55/140, 탈것 0/40/110, 소품 0/35/90) |
| 계절 | 건물·담장·소품 머티리얼에는 눈 덮임·젖음 셰이더가 자동으로 붙음(위를 향한 면). 활엽수 잎 머티리얼·메쉬 이름에 `leaf`/`leaves`/`foliage`/`canopy` 를 넣으면 겨울에 숨겨짐 |
| 밤 조명 | 초롱·횃불·창호 불빛은 emissive 로 칠함. 실제 점광원은 절차적 모델의 조명 목록을 런타임이 붙임 |
| 이름 | 노드·머티리얼 이름은 ASCII snake_case. 현판 한자는 텍스처로 그림 |

## 3. 범주별 예산

| 범주 | 개수 | LOD0 삼각형 상한 | LOD 비율 (LOD1/LOD2) | 텍스처 최대 | 절차적 기준 삼각형 (최소~최대) |
|---|---:|---:|---|---:|---|
| character | 73 | 12,000 | 없음 | 2048 | 633~1145 |
| vehicle | 9 | 15,000 | 45% / 15% | 2048 | 432~3240 |
| building | 25 | 30,000 | 40% / 12% | 2048 | 376~7582 |
| wall | 7 | 6,000 | 40% / 15% | 1024 | 132~1800 |
| prop | 55 | 5,000 | 45% / 15% | 1024 | 20~1220 |
| weapon | 16 | 3,000 | 없음 | 1024 | 20~368 |
| impostor | 72 | 400 | 없음 | 512 | 92~227 |
| fx | 9 | 300 | 없음 | 256 | 2~80 |

인물은 LOD 대신 60 m 밖에서 `imp_*` 저폴리 대역(InstancedMesh)으로, 180 m 밖에서는 점으로 바뀝니다. 그래서 인물 GLB 는 LOD0 하나만 있으면 됩니다.

## 4. 인물 (character)

### 4.1 골격

본 이름은 아래와 같거나 Mixamo 표준 이름(`mixamorig:Hips` 등)이면 자동으로 대응됩니다. 무기는 손 본에, 등짐·화살통은 소켓에 붙습니다.

| 본 | 부모 | 용도 |
|---|---|---|
| `root` | - | 이동 기준(발바닥, 움직이지 않음) |
| `hips` | `root` | 골반 · 루트 모션 없음, 높이만 출렁임 |
| `spine` | `hips` |  |
| `chest` | `spine` | 등 소켓·가슴 소켓 |
| `neck` | `chest` |  |
| `head` | `neck` | 머리 소켓(갓·전립이 붙음) |
| `shoulderL` | `chest` |  |
| `armL_up` | `shoulderL` |  |
| `armL_lo` | `armL_up` |  |
| `handL` | `armL_lo` | 왼손 (활·방패·초롱) |
| `shoulderR` | `chest` |  |
| `armR_up` | `shoulderR` |  |
| `armR_lo` | `armR_up` |  |
| `handR` | `armR_lo` | 오른손 무기 (칼·곤봉·조총) |
| `legL_up` | `hips` |  |
| `legL_lo` | `legL_up` |  |
| `footL` | `legL_lo` | 발 IK |
| `legR_up` | `hips` |  |
| `legR_lo` | `legR_up` |  |
| `footR` | `legR_lo` | 발 IK |

소켓(빈 노드, 본의 자식): `socket_head`, `socket_back`, `socket_chest`, `socket_hip`. 없으면 런타임이 같은 위치에 만듭니다.

바인드 자세는 A-포즈(팔 45° 내림), 정면 +Z. 키는 체형별로 맞춥니다: 보통 남자 1.68 m, 여자 1.55 m, 다부진·건장한 남자 1.70~1.74 m, 큰 남자·거구 1.80~1.92 m (아래 목록의 높이 열).

### 4.2 애니메이션 클립

클립 이름은 에셋마다 `astraUpgrade.animations` 의 값(예: `walk → "Walk"`)을 따르고, 목록에 없는 동작은 키 이름 그대로 씁니다. 빠진 동작은 런타임이 비슷한 클립으로 대체합니다(오른쪽 열).

| 키 | 반복 | 권장 길이 | 없을 때 대체 |
|---|---|---|---|
| idle | 반복 | 2~4 s | - |
| walk | 반복 | 한 걸음 주기 0.87 s @1.5 m/s | idle |
| run | 반복 | 0.47 s @3.8 m/s | walk |
| sprint | 반복 | 0.38 s @5.8 m/s | run |
| crouch / crouch_walk | 반복 | - | idle / walk |
| jump / fall | 1회 / 반복 | 0.4 s / - | idle |
| hang / hang_move | 반복 | - | idle |
| swim | 반복 | 1 s | idle |
| sit / mounted / drive / row / carry | 반복 | - | idle |
| cower / bound / downed / dead | 반복 | - | crouch / idle / knockdown |
| attack_light | 1회 | 0.45 s (준비 40% · 타격 15% · 회복) | attack |
| attack_heavy | 1회 | 0.8 s | attack_light |
| attack_thrust | 1회 | 0.5 s | attack_light |
| throw / shoot / bow_release / reload | 1회 | 0.55 / 0.35 / 0.35 / 2.0 s | attack_light / aim |
| block / parry / block_hit | 자세 / 1회 | - / 0.4 / 0.3 s | hit |
| hit / stagger | 1회 | 0.35 / 0.7 s | hit |
| knockdown / getup / death | 1회(마지막 자세 유지) | 0.9 / 1.1 / 1.2 s | death |
| roll / vault / climb / land_hard | 1회 | 0.7 / 0.7 / 1.0 / 0.6 s | climb |
| interact / bind / struggle / eat / smoke / point / whistle | 1회 | 0.7~3 s | interact |
| stealth_kill / push | 1회 | 1.4 / 0.5 s | attack_thrust |

루트 모션은 쓰지 않습니다(이동은 게임이 함). 보행 클립은 제자리 걸음으로, 발이 미끄러지지 않도록 위 주기에 맞춥니다.

### 4.3 인물 목록

| assetId | 이름 | 키(m) | 기준 외곽 W×H×D (m) | 기준 삼각형 | 고증·외형 | GLB |
|---|---|---:|---|---:|---|---|
| `chr_player` | 주인공(평복 왈자) | 1.68 | 0.50×1.74×0.33 | 747 | 보통 남자 · 상투 · 쓰개: 망건 + 머리에 둘러 묶은 검은 천 + 뒤 매듭 끈 · 옷: 저고리·바지 (평민 남자) · 장구: sash, haengjeon · 색: top #2f3e57, bottom #8c8579, belt #7a1f1f, hat #1b1b1d, accent #b83227 | ✔ |
| `npc_yangban` | 양반 | 1.68 | 0.60×1.79×0.48 | 799 | 보통 남자 · 상투 · 쓰개: 흑립(黑笠) — 말총 갓, 넓은 양태 · 옷: 도포(道袍) — 양반 겉옷, 뒤트임·세조대 · 색: top #e9ecea, bottom #e9ecea, belt #3d5a8a, hat #121212, accent #3d5a8a · 색 변형 3종 |  |
| `npc_yangban_f` | 양반가 부인(장옷) | 1.58 | 0.60×1.60×0.58 | 635 | 여자 · 쪽 찐 머리 · 쓰개: 장옷: 머리부터 무릎까지 덮어쓰는 녹색 쓰개 · 옷: 아주 짧은 저고리 + 바닥까지 퍼지는 치마 · 색: top #f1e9d8, bottom #8e2f35, hat #4e6b3c, accent #9b2a2a · 색 변형 3종 |  |
| `npc_sangmin_m` | 상민 사내 | 1.68 | 0.50×1.74×0.38 | 730 | 보통 남자 · 상투 · 쓰개: 패랭이(平凉子) — 댓개비 갓 · 옷: 저고리·바지 (평민 남자) · 색: top #ddd3bd, bottom #cfc5ae, belt #7d6d55, hat #8a6b42 · 색 변형 4종 | ✔ |
| `npc_sangmin_f` | 아낙 | 1.58 | 0.60×1.59×0.56 | 633 | 여자 · 쪽 찐 머리 · 쓰개: 수건 머리동이 · 옷: 아주 짧은 저고리 + 바닥까지 퍼지는 치마 · 색: top #efe7d4, bottom #3c4a63, hat #ece6d6, accent #7a2f2a · 색 변형 4종 |  |
| `npc_bobusang` | 보부상 | 1.68 | 0.50×1.74×0.77 | 898 | 보통 남자 · 상투 · 쓰개: 패랭이 + 목화송이(보부상 표식) · 옷: 저고리·바지 (평민 남자) · 장구: jige, haengjeon · 색: top #d5c9ad, bottom #c6b99b, belt #6d5a40, hat #7d5f3a, accent #f7f5ee |  |
| `npc_nobi` | 노비 | 1.68 | 0.50×1.74×0.31 | 699 | 보통 남자 · 상투 · 쓰개: 수건 머리동이 · 옷: 저고리·바지 (평민 남자) · 색: top #8f7759, bottom #9c8a6c, belt #5a4a36, hat #a89478 · 색 변형 1종 |  |
| `npc_merchant` | 시전 상인 | 1.72 | 0.57×1.81×0.35 | 703 | 다부진 남자 · 상투 · 쓰개: 탕건(宕巾) · 옷: 저고리·바지 (평민 남자) · 색: top #6d7f8c, bottom #d6ccb5, belt #4a3a2a, hat #151515 · 색 변형 2종 |  |
| `npc_byeolgam` | 별감 | 1.68 | 0.71×1.84×0.55 | 739 | 보통 남자 · 상투 · 쓰개: 초립: 노란 풀 갓 (작은 테·좁은 대우) + 깃 장식 · 옷: 철릭(帖裏) — 무관 상하 연결 겉옷, 허리 주름 · 색: top #a8252a, bottom #a8252a, belt #2a6b4f, hat #d9b45a, accent #e8c25a · 색 변형 1종 |  |
| `npc_geomgye` | 검계 | 1.68 | 0.57×1.82×0.60 | 691 | 보통 남자 · 상투 · 쓰개: 삿갓: 큰 원뿔 · 옷: 저고리·바지 (평민 남자) · 장구: sash, haengjeon · 색: top #2b2c33, bottom #33343b, belt #4a1f1f, hat #9e8150 · 색 변형 1종 |  |
| `npc_watchman` | 야경꾼·통수 | 1.68 | 0.50×1.74×0.38 | 730 | 보통 남자 · 상투 · 쓰개: 패랭이(平凉子) — 댓개비 갓 · 옷: 저고리·바지 (평민 남자) · 장구: haengjeon · 색: top #b9ae95, bottom #a89d86, belt #6d5a40, hat #7a5d3a |  |
| `npc_pojol` | 포졸 | 1.68 | 0.50×1.80×0.43 | 893 | 보통 남자 · 상투 · 쓰개: 전립(戰笠) — 벙거지형 군모, 공작깃·상모 · 옷: 소매 있는 저고리 + 소매 없는 긴 전복 (옆트임) · 장구: jeondae, haengjeon, patch · 색: top #26365a, bottom #e0d8c6, belt #b32b25, hat #151515, accent #b02a26 | ✔ |
| `npc_pogyo` | 포교 | 1.68 | 0.71×1.88×0.55 | 801 | 보통 남자 · 상투 · 쓰개: 전립(戰笠) — 벙거지형 군모, 공작깃·상모 · 옷: 철릭(帖裏) — 무관 상하 연결 겉옷, 허리 주름 · 장구: jeondae · 색: top #1f2c48, bottom #1f2c48, belt #b32b25, hat #151515, accent #d9b44a |  |
| `npc_sunra` | 순라군 | 1.68 | 0.50×1.80×0.43 | 893 | 보통 남자 · 상투 · 쓰개: 전립(戰笠) — 벙거지형 군모, 공작깃·상모 · 옷: 소매 있는 저고리 + 소매 없는 긴 전복 (옆트임) · 장구: jeondae, haengjeon, patch · 색: top #2a2f3e, bottom #cfc7b4, belt #b32b25, hat #151515, accent #b02a26 |  |
| `npc_damo` | 다모 | 1.58 | 0.60×1.62×0.56 | 671 | 여자 · 땋은 머리(총각) · 옷: 아주 짧은 저고리 + 바닥까지 퍼지는 치마 · 색: top #2c3f5c, bottom #5e646b, accent #8a2a2a |  |
| `npc_pogyo_elite` | 정예 포교 | 1.68 | 0.71×1.88×0.55 | 841 | 보통 남자 · 상투 · 쓰개: 전립(戰笠) — 벙거지형 군모, 공작깃·상모 · 옷: 철릭(帖裏) — 무관 상하 연결 겉옷, 허리 주름 · 장구: jeondae, sash · 색: top #17223a, bottom #17223a, belt #b32b25, hat #151515, accent #cc3a2a |  |
| `npc_pojol_archer` | 활 든 포졸 | 1.68 | 0.50×1.80×0.45 | 989 | 보통 남자 · 상투 · 쓰개: 전립(戰笠) — 벙거지형 군모, 공작깃·상모 · 옷: 소매 있는 저고리 + 소매 없는 긴 전복 (옆트임) · 장구: jeondae, haengjeon, patch, quiver · 색: top #26365a, bottom #e0d8c6, belt #b32b25, hat #151515, accent #b02a26 |  |
| `npc_plainclothes` | 사복 포교 | 1.68 | 0.50×1.74×0.38 | 730 | 보통 남자 · 상투 · 쓰개: 패랭이(平凉子) — 댓개비 갓 · 옷: 저고리·바지 (평민 남자) · 장구: haengjeon · 색: top #6b6355, bottom #5d574c, belt #3a3128, hat #4a3c2a |  |
| `npc_sumungun` | 수문군 | 1.68 | 0.71×1.88×0.55 | 801 | 보통 남자 · 상투 · 쓰개: 전립(戰笠) — 벙거지형 군모, 공작깃·상모 · 옷: 철릭(帖裏) — 무관 상하 연결 겉옷, 허리 주름 · 장구: jeondae · 색: top #3b3a36, bottom #3b3a36, belt #8a2a25, hat #151515, accent #c9a227 |  |
| `npc_salsu` | 살수(두정갑) | 1.72 | 0.65×2.33×0.82 | 933 | 다부진 남자 · 상투 · 쓰개: 투구: 반구 + 테 + 뾰족한 간주 + 목가리개 · 옷: 두정갑: 무릎길이 갑옷 외투 + 두정(징) · 장구: back_flag · 색: top #8c2a24, bottom #1f2430, belt #1f2430, hat #3a3a3f, accent #b02a26 |  |
| `npc_posu` | 포수(두정갑) | 1.72 | 0.65×1.91×0.49 | 929 | 다부진 남자 · 상투 · 쓰개: 투구: 반구 + 테 + 뾰족한 간주 + 목가리개 · 옷: 두정갑: 무릎길이 갑옷 외투 + 두정(징) · 장구: pouch · 색: top #2b3d63, bottom #1f2430, belt #1f2430, hat #3a3a3f, accent #b02a26 |  |
| `npc_sasu` | 사수(두정갑) | 1.72 | 0.65×1.91×0.50 | 993 | 다부진 남자 · 상투 · 쓰개: 투구: 반구 + 테 + 뾰족한 간주 + 목가리개 · 옷: 두정갑: 무릎길이 갑옷 외투 + 두정(징) · 장구: quiver · 색: top #6e2622, bottom #1f2430, belt #1f2430, hat #3a3a3f, accent #b02a26 |  |
| `npc_mabyeong` | 마병(기마병) | 1.72 | 0.65×2.33×0.82 | 933 | 다부진 남자 · 상투 · 쓰개: 투구: 반구 + 테 + 뾰족한 간주 + 목가리개 · 옷: 두정갑: 무릎길이 갑옷 외투 + 두정(징) · 장구: back_flag · 색: top #8c2a24, bottom #1f2430, belt #1f2430, hat #3a3a3f, accent #c9a227 |  |
| `npc_najang` | 의금부 나장 | 1.68 | 0.71×1.88×0.55 | 801 | 보통 남자 · 상투 · 쓰개: 전립(戰笠) — 벙거지형 군모, 공작깃·상모 · 옷: 철릭(帖裏) — 무관 상하 연결 겉옷, 허리 주름 · 장구: jeondae · 색: top #141418, bottom #141418, belt #b32b25, hat #151515, accent #d9b44a |  |
| `npc_bounty` | 현상금 사냥꾼 | 1.68 | 0.71×1.82×0.60 | 803 | 보통 남자 · 상투 · 쓰개: 삿갓: 큰 원뿔 · 옷: 철릭(帖裏) — 무관 상하 연결 겉옷, 허리 주름 · 장구: quiver, sash · 색: top #3c3b38, bottom #2e2d2a, belt #5a2a1f, hat #6e5a3a |  |
| `npc_cannon_crew` | 화포수 | 1.72 | 0.65×1.91×0.49 | 929 | 다부진 남자 · 상투 · 쓰개: 투구: 반구 + 테 + 뾰족한 간주 + 목가리개 · 옷: 두정갑: 무릎길이 갑옷 외투 + 두정(징) · 장구: pouch · 색: top #2b3d63, bottom #1f2430, belt #1f2430, hat #3a3a3f, accent #b02a26 |  |
| `npc_walja` | 왈자(시정 협객) | 1.68 | 0.50×1.80×0.48 | 983 | 보통 남자 · 상투 · 쓰개: 흑립을 비스듬히 쓴 모양 · 옷: 쾌자: 화려한 소매 없는 긴 겉옷(옆트임) + 금빛 테두리 — 왈자 협객 · 장구: sash · 색: top #6b3a8c, bottom #d9d3c6, belt #d9a83a, hat #121212, accent #e0a030 · 색 변형 2종 |  |
| `npc_mapo_thug` | 경강 무뢰배(마포패) | 1.74 | 0.57×1.80×0.36 | 792 | 건장한 남자 · 상투 · 쓰개: 수건 두건: 이마에 질끈 동여맨 무명 수건 + 앞 왼쪽 매듭과 꽁지 · 옷: 경강 무뢰배: 허리 위 짧은 저고리 + 걷어붙인 소매 + 드러난 아래팔 · 장구: haengjeon, sash · 색: top #2c3550, bottom #5a4632, belt #6b2a20, hat #3a3f52 · 색 변형 2종 |  |
| `npc_busang_guard` | 보부상 접장 자경단 | 1.68 | 0.50×1.74×0.51 | 838 | 보통 남자 · 상투 · 쓰개: 패랭이 + 목화송이(보부상 표식) · 옷: 저고리·바지 (평민 남자) · 장구: haengjeon, bundle · 색: top #b8893c, bottom #7a5a3a, belt #4a3524, hat #7d5f3a, accent #f7f5ee · 색 변형 1종 |  |
| `npc_amhaeng` | 암행어사(변복) | 1.68 | 0.60×1.77×0.48 | 859 | 보통 남자 · 상투 · 쓰개: 흑립(갓): 얇고 넓은 양태 + 원통 대우. worn = 해진 갓(테가 이지러지고 대우가 눌림) · 옷: 도포(道袍) — 양반 겉옷, 뒤트임·세조대 · 장구: patches, mapae · 색: top #b4ae9e, bottom #aaa392, belt #6a6458, hat #3a3632, accent #5a5248 |  |
| `npc_yeokjol` | 역졸(암행 수행) | 1.68 | 0.50×1.80×0.43 | 805 | 보통 남자 · 상투 · 쓰개: 전립(戰笠) — 벙거지형 군모, 공작깃·상모 · 옷: 소매 있는 저고리 + 소매 없는 긴 전복 (옆트임) · 장구: jeondae, haengjeon · 색: top #6a2224, bottom #d6cdb8, belt #2c2c33, hat #151515, accent #b02a26 |  |
| `npc_boss_geomgye` | 검계 두목 | 1.83 | 0.68×1.86×0.54 | 774 | 큰 남자 · 상투 · 쓰개: 흑건: 머리를 덮어 뒤로 늘어뜨린 검은 천 (검계 두목) · 옷: 두루마기: 도포보다 좁은 소매, 종아리까지 오는 겉옷 + 고름 · 장구: sash, scar, haengjeon · 색: top #17171b, bottom #17171b, belt #5a1a1a, hat #0f0f11, accent #5a1a1a · 색 변형 1종 |  |
| `npc_boss_byeolgam` | 별감 두목 | 1.83 | 0.86×2.21×0.66 | 1145 | 큰 남자 · 상투 · 쓰개: 별감 두목: 큰 초립 + 대모관자 + 공작깃 + 금빛 구슬 갓끈 · 옷: 철릭(帖裏) — 무관 상하 연결 겉옷, 허리 주름 · 장구: gold_trim · 색: top #b0122a, bottom #b0122a, belt #d4a832, hat #e0b850, accent #f0c850 |  |
| `npc_boss_mapo` | 마포패 두목 | 1.85 | 0.67×1.91×0.43 | 872 | 거구 · 상투 · 쓰개: 수건 두건: 이마에 질끈 동여맨 무명 수건 + 앞 왼쪽 매듭과 꽁지 · 옷: 마포패 두목: 맨가슴 + 앞섶을 풀어헤친 조끼 + 맨팔 · 장구: haengjeon, sash · 색: top #3a2a1e, bottom #2f3446, belt #7a2a1e, hat #2a2e3e |  |
| `npc_boss_busang` | 보부상 접장(두목) | 1.83 | 0.87×2.06×0.52 | 996 | 큰 남자 · 상투 · 쓰개: 패랭이: 둥근 대오리 갓 · 옷: 소매 있는 저고리 + 소매 없는 긴 전복 (옆트임) · 장구: haengjeon, staff_back, jeondae · 색: top #5a3f24, bottom #8a6a42, belt #3a2a1a, hat #6a4e2e, accent #ffffff |  |
| `npc_seokjeon_east` | 석전꾼(칠패·동편, 흰 머리띠) | 1.68 | 0.50×1.74×0.37 | 759 | 보통 남자 · 상투 · 쓰개: 석전 머리띠: 굵은 띠 + 뒤로 길게 날리는 두 꽁지 (멀리서도 편 구분) · 옷: 저고리·바지 (평민 남자) · 장구: cross_band, haengjeon · 색: top #8a7c66, bottom #7a6e5c, belt #5a4a36 · 색 변형 2종 |  |
| `npc_seokjeon_west` | 석전꾼(서강·서편, 검은 머리띠) | 1.68 | 0.50×1.74×0.37 | 759 | 보통 남자 · 상투 · 쓰개: 석전 머리띠: 굵은 띠 + 뒤로 길게 날리는 두 꽁지 (멀리서도 편 구분) · 옷: 저고리·바지 (평민 남자) · 장구: cross_band, haengjeon · 색: top #d9d0bb, bottom #cbc1a9, belt #6d5a40 · 색 변형 2종 |  |
| `npc_ice_cutter` | 채빙 인부(솜옷) | 1.68 | 0.52×1.72×0.33 | 958 | 보통 남자 · 상투 · 쓰개: 남바위: 귀를 덮는 겨울 털모자 (정수리 트임) + 털 테 · 옷: 솜옷: 두툼한 누비 저고리·바지 (채빙 인부) · 장구: haengjeon, ice_pick · 색: top #6e6a5e, bottom #5e5a50, belt #3e3a32, hat #3e3228, accent #b9a888 · 색 변형 1종 |  |
| `npc_saryeong` | 지방 관아 사령(높은 벙거지·검푸른 철릭) | 1.68 | 0.71×1.95×0.55 | 781 | 보통 남자 · 상투 · 쓰개: 벙거지(군졸) · 옷: 철릭(帖裏) — 무관 상하 연결 겉옷, 허리 주름 · 장구: sash · 색: top #1f2a3a, bottom #1f2a3a, belt #b32b25, hat #141414, accent #b02a26 · 색 변형 1종 |  |
| `npc_najol` | 나졸(작은 벙거지·검은 더그레) | 1.68 | 0.50×1.78×0.41 | 793 | 보통 남자 · 상투 · 쓰개: 작은 전립 · 옷: 소매 있는 저고리 + 소매 없는 긴 전복 (옆트임) · 장구: jeondae, haengjeon · 색: top #18181c, bottom #d6cdb8, belt #b32b25, hat #151515, accent #b02a26 · 색 변형 1종 |  |
| `npc_topo_gungwan` | 토포영 군관(공작깃 전립·남색 철릭·환도) | 1.68 | 0.71×1.99×0.59 | 953 | 보통 남자 · 상투 · 쓰개: 전립: 둥근 모정 + 넓고 평평한 테. small = 나졸의 작은 벙거지, band = 모정에 두른 색 테(토포 포졸), gongjak = 공작깃(군관) · 옷: 철릭(帖裏) — 무관 상하 연결 겉옷, 허리 주름 · 장구: jeondae, sheath · 색: top #2a3a6a, bottom #2a3a6a, belt #b32b25, hat #151515, accent #b02a26 |  |
| `npc_topo_pojol` | 토포영 포졸(쪽빛 전복·황색 테 전립) | 1.68 | 0.50×1.80×0.43 | 821 | 보통 남자 · 상투 · 쓰개: 띠 두른 전립 · 옷: 소매 있는 저고리 + 소매 없는 긴 전복 (옆트임) · 장구: jeondae, haengjeon · 색: top #1d4a66, bottom #d6cdb8, belt #b32b25, hat #151515, accent #b02a26 · 색 변형 1종 |  |
| `npc_sokogun` | 속오군(면갑·둥근 투구·영기) | 1.72 | 0.65×2.08×0.76 | 963 | 다부진 남자 · 상투 · 쓰개: 속오군 둥근 투구: 낮은 반구 + 테 + 정자(구슬 꼭지) + 천 목가리개 · 옷: 면갑(속오군): 솜을 누빈 무릎길이 갑옷 — 가로 누빔 줄, 깃·앞여밈 테, 징 없음 · 장구: haengjeon, back_flag_small · 색: top #9a7a48, bottom #5a4632, belt #4a3524, hat #4a3e30 · 색 변형 2종 |  |
| `npc_sugun` | 수군(벙거지·쪽빛 협수·맨 종아리) | 1.68 | 0.50×1.77×0.33 | 769 | 보통 남자 · 상투 · 쓰개: 작은 전립 · 옷: 경강 무뢰배: 허리 위 짧은 저고리 + 걷어붙인 소매 + 드러난 아래팔 · 장구: sash, bare_shins · 색: top #2a4a6e, bottom #d6cdb8, belt #b32b25, hat #151515, accent #b02a26 · 색 변형 1종 |  |
| `npc_myeonghwajeok` | 명화적(검은 두건·누더기) | 1.68 | 0.50×1.70×0.34 | 784 | 보통 남자 · 상투 · 쓰개: 명화적 검은 두건: 머리를 감싸 뒤로 늘어진 천 + 이마 매듭 · 옷: 저고리·바지 (평민 남자) · 장구: haengjeon, tatters · 색: top #3a352e, bottom #2e2b26, belt #4a3a2a, hat #141416 · 색 변형 2종 |  |
| `npc_sujeok` | 서남해 수적(머리띠 두건·짧은 적삼) | 1.68 | 0.50×1.73×0.28 | 768 | 보통 남자 · 상투 · 쓰개: 수건 두건: 이마에 질끈 동여맨 무명 수건 + 앞 왼쪽 매듭과 꽁지 · 옷: 경강 무뢰배: 허리 위 짧은 저고리 + 걷어붙인 소매 + 드러난 아래팔 · 장구: bare_shins, sash · 색: top #c9bfa6, bottom #3a5a6a, belt #6a2a20, hat #2a4a5a · 색 변형 2종 |  |
| `npc_chaengmun_guard` | 책문 밀수단(털모자·솜옷·등짐) | 1.68 | 0.52×1.76×0.60 | 916 | 보통 남자 · 상투 · 쓰개: 털모자: 두툼한 털 테 + 둥근 모정 + 귀덮개 (책문·삼채) · 옷: 솜옷: 두툼한 누비 저고리·바지 (채빙 인부) · 장구: haengjeon, pack · 색: top #5a4a3a, bottom #4a4036, belt #3a3028, hat #4a3a2a, accent #8a6a48 · 색 변형 1종 |  |
| `npc_deokdae` | 광산 덕대패(머리수건·흙 묻은 짧은 옷) | 1.74 | 0.57×1.80×0.36 | 792 | 건장한 남자 · 상투 · 쓰개: 수건 두건: 이마에 질끈 동여맨 무명 수건 + 앞 왼쪽 매듭과 꽁지 · 옷: 경강 무뢰배: 허리 위 짧은 저고리 + 걷어붙인 소매 + 드러난 아래팔 · 장구: haengjeon, earth_stain · 색: top #8a7a62, bottom #7a6a52, belt #4a3a2a, hat #bfb39a · 색 변형 1종 |  |
| `npc_samchae` | 삼채 무장단(개가죽 조끼·털모자·망태기) | 1.68 | 0.56×1.76×0.35 | 852 | 보통 남자 · 상투 · 쓰개: 털모자: 두툼한 털 테 + 둥근 모정 + 귀덮개 (책문·삼채) · 옷: 저고리·바지 (평민 남자) · 장구: fur_vest, mangtae, haengjeon · 색: top #6a5a44, bottom #5a4e3c, belt #3a3028, hat #5a4630, accent #9a8060 · 색 변형 1종 |  |
| `npc_boss_myeonghwajeok` | 명화적 두목(호피 어깨걸이) | 1.83 | 0.66×1.85×0.44 | 894 | 큰 남자 · 상투 · 쓰개: 명화적 검은 두건: 머리를 감싸 뒤로 늘어진 천 + 이마 매듭 · 옷: 저고리·바지 (평민 남자) · 장구: haengjeon, tiger_pelt, sash, scar · 색: top #2a2622, bottom #24211d, belt #7a1f1f, hat #0f0f11 |  |
| `npc_boss_sujeok` | 수적 두목(붉은 두건·붉은 어깨띠) | 1.83 | 0.59×1.89×0.35 | 788 | 큰 남자 · 상투 · 쓰개: 수건 두건: 이마에 질끈 동여맨 무명 수건 + 앞 왼쪽 매듭과 꽁지 · 옷: 경강 무뢰배: 허리 위 짧은 저고리 + 걷어붙인 소매 + 드러난 아래팔 · 장구: bare_shins, cross_band · 색: top #d9cfb4, bottom #2e4a5a, belt #2a2622, hat #9a2a22 |  |
| `npc_boss_chaengmun` | 책문 만상 사병 두목(털 어깨걸이) | 1.83 | 0.68×1.91×0.54 | 816 | 큰 남자 · 상투 · 쓰개: 털모자: 두툼한 털 테 + 둥근 모정 + 귀덮개 (책문·삼채) · 옷: 두루마기: 도포보다 좁은 소매, 종아리까지 오는 겉옷 + 고름 · 장구: pelt_cape, haengjeon · 색: top #3a3028, bottom #3a3028, belt #5a1a1a, hat #2a2018, accent #c9b08a |  |
| `npc_boss_deokdae` | 덕대 두목(맨가슴 조끼·곡괭이) | 1.83 | 0.88×1.89×0.46 | 872 | 큰 남자 · 상투 · 쓰개: 수건 두건: 이마에 질끈 동여맨 무명 수건 + 앞 왼쪽 매듭과 꽁지 · 옷: 마포패 두목: 맨가슴 + 앞섶을 풀어헤친 조끼 + 맨팔 · 장구: haengjeon, pickaxe_back · 색: top #5a4a36, bottom #4a4232, belt #6a2a1e, hat #8a7a62 |  |
| `npc_boss_samchae` | 삼채 두목(곰가죽 어깨걸이) | 1.83 | 0.71×1.91×0.44 | 888 | 큰 남자 · 상투 · 쓰개: 털모자: 두툼한 털 테 + 둥근 모정 + 귀덮개 (책문·삼채) · 옷: 저고리·바지 (평민 남자) · 장구: pelt_cape, mangtae, haengjeon · 색: top #4a4034, bottom #3e362c, belt #3a2a1a, hat #3a2c22, accent #5a4632 |  |
| `npc_songsang` | 개성 송상(흑립·옥색 두루마기·주판) | 1.68 | 0.57×1.79×0.48 | 883 | 보통 남자 · 상투 · 쓰개: 흑립(黑笠) — 말총 갓, 넓은 양태 · 옷: 두루마기: 도포보다 좁은 소매, 종아리까지 오는 겉옷 + 고름 · 장구: jeondae, abacus · 색: top #bcd8cf, bottom #bcd8cf, belt #6a4a2a, hat #121212, accent #4a6a7a · 색 변형 1종 |  |
| `npc_mansang` | 의주 만상(털 배자·짙은 두루마기) | 1.72 | 0.66×1.83×0.53 | 819 | 다부진 남자 · 상투 · 쓰개: 흑립(黑笠) — 말총 갓, 넓은 양태 · 옷: 두루마기: 도포보다 좁은 소매, 종아리까지 오는 겉옷 + 고름 · 장구: fur_vest · 색: top #3a3a44, bottom #3a3a44, belt #2a2a30, hat #121212, accent #5a4a3a · 색 변형 1종 |  |
| `npc_qing_merchant` | 청 상인(과피모·장포·마괘·변발) | 1.72 | 0.63×1.77×0.48 | 789 | 다부진 남자 · 변발(청인) · 쓰개: 과피모(청 상인): 여섯 쪽 둥근 모자 + 좁은 테 + 붉은 꼭지 매듭 · 옷: 청 상인: 장포(발목까지 오는 긴 옷, 말굽 소맷부리) + 마괘(허리까지 오는 짙은 덧옷, 가운데 매듭단추) · 색: top #24242a, bottom #4a6a8a, hat #1a1a1e, accent #b02a26 · 색 변형 2종 |  |
| `npc_wae_merchant` | 왜관 일본 상인(하오리·하카마·촌마게) | 1.68 | 0.56×1.70×0.46 | 851 | 보통 남자 · 사카야키·촌마게(왜인) · 옷: 왜관 상인: 기모노 위 하오리(엉덩이 길이 겉옷, 네모진 넓은 소매) + 주름 잡힌 하카마 · 장구: fan · 색: top #2e2e34, bottom #6a6458, belt #3a3a3a · 색 변형 1종 |  |
| `npc_farmer_m` | 농부(패랭이·걷어 올린 바지·낫) | 1.68 | 0.50×1.73×0.49 | 738 | 보통 남자 · 상투 · 쓰개: 패랭이(平凉子) — 댓개비 갓 · 옷: 저고리·바지 (평민 남자) · 장구: bare_shins, sickle · 색: top #e0d8c2, bottom #d6cdb8, belt #7d6d55, hat #8a6b42 · 색 변형 2종 |  |
| `npc_farmer_f` | 농부 아낙(머릿수건·호미) | 1.58 | 0.60×1.59×0.56 | 665 | 여자 · 쪽 찐 머리 · 쓰개: 수건 머리동이 · 옷: 아주 짧은 저고리 + 바닥까지 퍼지는 치마 · 장구: homi · 색: top #e8e0cc, bottom #6f5640, hat #ece6d6, accent #7a2f2a · 색 변형 1종 |  |
| `npc_fisher` | 어부(삿갓·그물 꾸러미) | 1.68 | 0.57×1.82×0.65 | 747 | 보통 남자 · 상투 · 쓰개: 삿갓: 큰 원뿔 · 옷: 경강 무뢰배: 허리 위 짧은 저고리 + 걷어붙인 소매 + 드러난 아래팔 · 장구: bare_shins, net_bundle · 색: top #cfc5ad, bottom #8a8270, belt #6d5a40, hat #a8874f · 색 변형 1종 |  |
| `npc_simmani` | 심마니(삿갓·망태기·마대 지팡이) | 1.68 | 0.60×1.82×0.60 | 783 | 보통 남자 · 상투 · 쓰개: 삿갓: 큰 원뿔 · 옷: 저고리·바지 (평민 남자) · 장구: haengjeon, mangtae, staff_hand · 색: top #d9d0bb, bottom #cbc1a9, belt #6d5a40, hat #9e8150 |  |
| `npc_hwajeonmin` | 화전민(누더기 솜옷·등짐 장작) | 1.68 | 0.82×1.74×0.46 | 1086 | 보통 남자 · 상투 · 쓰개: 수건 두건: 이마에 질끈 동여맨 무명 수건 + 앞 왼쪽 매듭과 꽁지 · 옷: 솜옷: 두툼한 누비 저고리·바지 (채빙 인부) · 장구: tatters, firewood_back, haengjeon · 색: top #7a6e5a, bottom #6a604e, belt #4a3e2e, hat #a89a80 · 색 변형 1종 |  |
| `npc_jeju_m` | 제주 테우리(갈옷·정당벌립) | 1.68 | 0.55×1.74×0.55 | 767 | 보통 남자 · 상투 · 쓰개: 정당벌립(제주 테우리): 넓고 평평한 대오리 테 + 낮은 모정 + 턱끈 · 옷: 저고리·바지 (평민 남자) · 장구: haengjeon · 색: top #8a4a2e, bottom #7a4228, belt #4a2a1a, hat #8a6a3e · 색 변형 1종 |  |
| `npc_jeju_f` | 제주 여인(갈옷·물허벅 구덕) | 1.58 | 0.60×1.59×0.69 | 751 | 여자 · 쪽 찐 머리 · 쓰개: 수건 머리동이 · 옷: 아주 짧은 저고리 + 바닥까지 퍼지는 치마 · 장구: heobeok · 색: top #8a4a2e, bottom #7a4228, hat #d9cfb4, accent #5a2a1a |  |
| `npc_haenyeo` | 잠녀(흰 물소중이·물적삼·테왁) | 1.58 | 0.50×1.59×0.35 | 653 | 여자 · 쪽 찐 머리 · 쓰개: 수건 머리동이 · 옷: 잠녀 물옷: 흰 무명 물적삼(긴소매) + 넓적다리까지 몸을 가리는 물소중이 · 장구: tewak · 색: top #f0ece0, bottom #e8e2d2, belt #cfc5ad, hat #f0ece0, accent #7a6a4a |  |
| `npc_yakjae` | 약령시 약재상(갓·흰 두루마기·약초 다발) | 1.68 | 0.57×1.79×0.51 | 891 | 보통 남자 · 상투 · 쓰개: 흑립(黑笠) — 말총 갓, 넓은 양태 · 옷: 두루마기: 도포보다 좁은 소매, 종아리까지 오는 겉옷 + 고름 · 장구: herb_back · 색: top #ece8dc, bottom #ece8dc, belt #6a6458, hat #121212, accent #6a6458 |  |
| `npc_gamyeong_guard` | 감영 군뢰(붉은 더그레·令자 벙거지·곤장) | 1.72 | 0.82×2.00×0.45 | 881 | 다부진 남자 · 상투 · 쓰개: 벙거지(사령·군뢰): 둥근 테 + 깔때기처럼 높이 솟은 검은 모정 + 붉은 상모. ryeong = 모정 앞 '令' 표식 · 옷: 소매 있는 저고리 + 소매 없는 긴 전복 (옆트임) · 장구: jeondae, haengjeon, gonjang · 색: top #a8252a, bottom #d6cdb8, belt #1f1f24, hat #141414, accent #b02a26 |  |
| `chr_disguise_yangban` | 변장: 양반(흑립·도포) | 1.68 | 0.60×1.79×0.48 | 791 | 보통 남자 · 상투 · 쓰개: 흑립(黑笠) — 말총 갓, 넓은 양태 · 옷: 도포(道袍) — 양반 겉옷, 뒤트임·세조대 · 색: top #dfe9e2, bottom #dfe9e2, belt #3d5a8a, hat #121212, accent #3d5a8a |  |
| `chr_disguise_bobusang` | 변장: 보부상(패랭이·지게) | 1.68 | 0.50×1.74×0.77 | 898 | 보통 남자 · 상투 · 쓰개: 패랭이 + 목화송이(보부상 표식) · 옷: 저고리·바지 (평민 남자) · 장구: jige, haengjeon · 색: top #cdbf9f, bottom #9e9888, belt #6d5a40, hat #7d5f3a, accent #f7f5ee |  |
| `chr_disguise_wanderer` | 변장: 방랑객(삿갓·두루마기) | 1.68 | 0.68×1.82×0.68 | 715 | 보통 남자 · 상투 · 쓰개: 깊게 눌러쓴 큰 삿갓: 테가 눈 아래(코끝)까지 내려와 얼굴을 가림. 속면은 어두운 안감(뒤집힌 원뿔) · 옷: 두루마기: 도포보다 좁은 소매, 종아리까지 오는 겉옷 + 고름 · 장구: haengjeon · 색: top #8d8f8c, bottom #8d8f8c, belt #4a4a48, hat #a8874f, accent #5a5c5a |  |
| `chr_disguise_pojol` | 변장: 포졸(전립·전복) | 1.68 | 0.50×1.80×0.43 | 893 | 보통 남자 · 상투 · 쓰개: 전립(戰笠) — 벙거지형 군모, 공작깃·상모 · 옷: 소매 있는 저고리 + 소매 없는 긴 전복 (옆트임) · 장구: jeondae, haengjeon, patch · 색: top #26365a, bottom #e0d8c6, belt #b32b25, hat #151515, accent #b02a26 |  |
| `chr_disguise_byeolgam` | 변장: 별감(초립·홍철릭) | 1.68 | 0.71×1.84×0.55 | 731 | 보통 남자 · 상투 · 쓰개: 초립: 노란 풀 갓 (작은 테·좁은 대우) + 깃 장식 · 옷: 철릭(帖裏) — 무관 상하 연결 겉옷, 허리 주름 · 색: top #c4232b, bottom #c4232b, belt #2a6b4f, hat #e0bd5e, accent #f0c94a |  |

대역(`imp_*`)은 같은 인물의 정지 자세 저폴리(삼각형 400 이하, 텍스처 512 이하)입니다. 대역 GLB 가 없으면 원본 인물의 절차적 대역이 쓰입니다.

## 5. 건물 (building)

`fit: "stretch"` 인 건물은 배치마다 폭(w)·깊이(d)가 달라서, GLB 를 기준 크기로 만들면 런타임이 외곽 상자를 배치 크기에 맞춰 늘립니다. 기둥 간격(칸)이 늘어나 보이지 않게, 기준 크기의 0.8~1.3배에서 자연스러운 비례로 만듭니다. 문은 정면(+Z) 가운데, 기단 앞 계단은 +Z 모서리에 둡니다.

| assetId | 이름 | 기준 외곽 W×H×D (m) | 처마/용마루 높이 | 기준 삼각형 | 충돌체 (종류별) | 문·조명 | 비고 | GLB |
|---|---|---|---|---:|---|---|---|---|
| `bldg_haengnang` | 시전 행랑 | 16.8×5.66×7.80 | 2.75 / 4.30 | 1764 | floor 3, roof 3, solid 8 | 문 5 | 양식 haengnang · fit stretch |  |
| `bldg_giwa` | 기와집 | 11.3×6.36×8.27 | 2.80 / 5.00 | 1500 | floor 3, roof 5, solid 1 | 문 1 | 양식 giwa · fit stretch | ✔ |
| `bldg_choga` | 초가집 | 8.40×4.63×5.90 | 2.10 / 3.40 | 1124 | floor 2, roof 5, solid 1 | 문 1 | 양식 choga · fit stretch | ✔ |
| `bldg_jumak` | 주막 | 12.4×6.60×9.40 | 2.10 / 3.50 | 2418 | floor 4, roof 10, solid 4 | 문 2, 조명 1 | 양식 jumak · fit stretch | ✔ |
| `bldg_gibang` | 기방 | 15.4×6.56×10.6 | 2.90 / 5.20 | 2370 | floor 3, roof 5, solid 1 | 문 1, 조명 2 | 양식 gibang · fit stretch |  |
| `bldg_gwana` | 관아 정청(동헌) | 19.8×8.14×12.1 | 3.80 / 6.80 | 2534 | floor 2, roof 5, solid 3 | 문 1, 조명 2 | 양식 gwana · fit stretch |  |
| `bldg_oksa` | 옥사 | 11.2×5.66×6.80 | 2.60 / 4.30 | 1390 | floor 2, roof 3, solid 1 | 문 1 | 양식 oksa · fit stretch |  |
| `bldg_samun` | 삼문(三門) | 13.2×6.66×4.40 | 3.30 / 5.30 | 1540 | floor 1, solid 21, roof 3 | 문 1, 조명 2 | 양식 samun · fit stretch |  |
| `bldg_daemun` | 솟을대문 | 10.2×6.26×4.50 | 2.50 / 4.90 | 1608 | floor 1, roof 9, solid 9 | 문 1 | 양식 daemun · fit stretch |  |
| `bldg_jonggak` | 종각(鐘閣) | 14.4×8.35×11.4 | 4.20 / 7.00 | 2066 | floor 5, solid 14, roof 5 | - | 양식 jonggak · fit none |  |
| `bldg_sungnyemun` | 숭례문 | 30.1×19.9×13.1 | 11.2 / 18.6 | 5460 | solid 11, floor 2, roof 9 | 문 2, 문짝 2 | 양식 sungnyemun · fit none |  |
| `bldg_warehouse` | 객주 창고 | 13.2×6.26×8.80 | 2.90 / 4.90 | 1108 | floor 2, roof 3, solid 1 | 문 1 | 양식 warehouse · fit stretch |  |
| `bldg_pavilion` | 정자·활터 사정 | 11.5×6.76×7.99 | 3.20 / 5.40 | 1838 | floor 3, solid 15, roof 5 | - | 양식 pavilion · fit stretch |  |
| `bldg_shed` | 헛간 | 4.50×2.80×3.30 | 1.80 / 2.50 | 376 | roof 1, solid 1 | - | 양식 shed · fit stretch |  |
| `bldg_jeju_choga` | 제주 새지붕 초가(돌담) | 8.04×4.12×5.04 | 1.70 / 2.90 | 1790 | floor 1, roof 5, solid 1 | 문 1 | 양식 jeju_choga · fit stretch | ✔ |
| `bldg_eupseong_gate` | 읍성 성문(홍예문+문루, params.name·hanja 현판) | 18.1×12.0×8.11 | 8.20 / 10.6 | 2688 | solid 21, floor 2, roof 5 | 문 2 | 양식 eupseong_gate · fit stretch |  |
| `bldg_gamyeong` | 감영 선화당 | 21.8×9.23×15.0 | 4.40 / 7.90 | 3168 | floor 2, roof 5, solid 3 | 문 1, 조명 2 | 양식 gamyeong · fit stretch |  |
| `bldg_station` | 역참(초가 역사+마구간) | 16.7×4.83×9.13 | 2.20 / 3.60 | 1892 | floor 2, roof 8, solid 13 | 문 1 | 양식 station · fit stretch |  |
| `bldg_jochang` | 조창(세곡 창고) | 29.2×6.76×10.8 | 3.40 / 5.40 | 2134 | floor 4, roof 3, solid 1 | 문 3 | 양식 jochang · fit stretch |  |
| `bldg_mine_entrance` | 광산 갱도 입구 | 13.0×4.84×9.81 | 2.50 / 4.80 | 1528 | floor 2, solid 6 | 문 1 | 양식 mine_entrance · fit stretch |  |
| `bldg_waegwan_house` | 왜관 일본식 건물 | 15.3×5.98×10.1 | 2.60 / 4.60 | 1720 | floor 4, roof 3, solid 1 | 문 1 | 양식 waegwan_house · fit stretch |  |
| `bldg_qing_shop` | 책문 청 상인 점포 | 11.2×6.23×8.16 | 3.00 / 4.86 | 1036 | floor 1, roof 3, solid 4 | 문 1 | 양식 qing_shop · fit stretch |  |
| `bldg_watch_hut` | 파수막(망루) | 3.96×5.88×3.50 | 4.65 / 5.86 | 560 | solid 8, floor 1, ledge 1, roof 5 | - | 양식 watch_hut · fit stretch |  |
| `bldg_tongunjeong` | 언덕 위 누정(석축+팔작 정자, params.name·hanja 현판) | 12.1×9.76×14.8 | 6.40 / 8.60 | 2084 | floor 5, solid 20, roof 5 | - | 양식 tongunjeong · fit stretch |  |
| `bldg_sanchae` | 산채 본채(목책 안 초막+횃대) | 20.3×5.33×17.4 | 2.30 / 4.10 | 7582 | floor 2, roof 5, solid 12 | 문 2, 조명 4 | 양식 sanchae · fit stretch |  |

## 5b. 담장·성곽 (wall)

담장은 로컬 X 방향으로 길이 1 단위(기준 길이)를 만들고, 런타임이 `length` 매개변수로 늘립니다. 반복 무늬(돌 쌓기·기와 골)가 늘어나 보이지 않게 텍스처 좌표를 월드 기준으로 반복시키거나, 짧은 마디를 여러 번 배치할 수 있게 만듭니다.

| assetId | 이름 | 기준 외곽 W×H×D (m) | 처마/용마루 높이 | 기준 삼각형 | 충돌체 (종류별) | 문·조명 | 비고 | GLB |
|---|---|---|---|---:|---|---|---|---|
| `wall_stone` | 돌담(기와 얹은 담) | 10.0×2.37×0.90 | 2.00 / 2.11 | 192 | solid 1, ledge 1 | - | 양식 stone · fit stretch | ✔ |
| `wall_mud` | 토담 | 10.0×2.27×0.74 | 1.90 / 2.00 | 192 | solid 1, ledge 1 | - | 양식 mud · fit stretch |  |
| `wall_sari` | 싸리울타리 | 10.1×1.55×0.12 | 1.30 / 1.40 | 148 | solid 1 | - | 양식 sari · fit stretch |  |
| `wall_gwana` | 관아 담장 | 10.0×2.96×1.10 | 2.60 / 2.73 | 132 | solid 1, ledge 1 | - | 양식 gwana · fit stretch |  |
| `wall_fortress` | 도성 성벽(여장) | 10.0×9.27×5.00 | 6.50 / 8.07 | 264 | solid 3, floor 1 | - | 양식 fortress · fit stretch |  |
| `wall_embankment` | 청계천 석축 | 10.0×4.00×1.20 | 3.00 / 3.00 | 132 | solid 1, floor 1 | - | 양식 embankment · fit stretch |  |
| `wall_basalt` | 제주 현무암 돌담 | 10.1×1.51×0.56 | 1.30 / 1.30 | 1800 | solid 1 | - | 양식 basalt · fit stretch | ✔ |

충돌체 종류: `solid` 벽·몸체, `roof` 걸을 수 있는 지붕면(지붕 위 추격), `floor` 기단·마루, `ledge` 매달리기 모서리, `gate` 성문짝. GLB 의 지붕 경사·처마 높이가 위 값과 다르면 지붕 위를 걷는 캐릭터가 떠 보이므로, 처마·용마루 높이는 ±10 cm 안에서 맞춥니다.

## 6. 탈것·무기·소품·효과

### 6.1 탈것 (vehicle)

말·조랑말은 클립 `idle` / `walk` / `gallop`(이름은 `astraUpgrade.animations`), 기수가 앉을 빈 노드 `saddle` 을 둡니다(없으면 몸높이 78% 지점에 자동 생성). 배·달구지·가마는 정지 모델이며, 노·바퀴처럼 움직이는 부품은 이름을 `oar_L`/`oar_R`/`wheel_*` 로 둡니다.

| assetId | 이름 | 기준 외곽 W×H×D (m) | 기준 삼각형 | 클립 | GLB |
|---|---|---|---:|---|---|
| `veh_horse` | 말(군마) | 0.73×2.10×2.17 | 956 | Idle, Walk, Gallop |  |
| `veh_cannon_cart` | 불랑기포 수레 | 1.32×1.13×2.46 | 988 | - |  |
| `veh_gama` | 가마(사인교) | 1.29×2.12×3.60 | 444 | - |  |
| `veh_oxcart` | 달구지(소 수레) | 1.68×1.43×5.33 | 1940 | Idle, Walk |  |
| `veh_boat` | 나룻배(노 젓는 배) | 3.44×2.41×9.22 | 432 | - |  |
| `veh_gama_carried` | 사인교(가마꾼 4명) | 1.29×2.94×3.60 | 3240 | - |  |
| `veh_jeju_pony` | 제주 조랑말 | 0.63×1.72×1.88 | 992 | - |  |
| `veh_teu` | 테우(제주 통나무 뗏목) | 3.16×1.87×6.82 | 902 | - |  |
| `veh_joun_ship` | 조운선(세곡 돛배) | 6.18×14.4×20.7 | 2876 | - |  |

### 6.2 무기 (weapon)

- 근접·장병기: 원점 = 자루 끝(병부·물미), 로컬 +Y 로 뻗음, 칼날의 날 쪽 = +Z. 쥐는 위치는 `weapons.json` 의 `grip` 이 정함.
- 활: 원점 = 줌통, 활대 ±Y, 활 등 +Z, 시위 -Z. 시위 양 끝 빈 노드 `bowStringTop` / `bowStringBot` 을 두면 당김이 표현됨.
- 조총: 원점 = 개머리 손목(방아쇠 뒤), 총구 +Y, 윗면 -Z, 용두(화승 장치) -X.
- 돌은 중심 원점, 초롱은 손잡이 원점(등은 아래로 매달림), 투사체는 +Z 를 향하고 중심 원점.

| assetId | 이름 | 기준 외곽 W×H×D (m) | 기준 삼각형 | GLB |
|---|---|---|---:|---|
| `wpn_club` | 육모방망이 | 0.07×0.65×0.08 | 108 |  |
| `wpn_iron_flail` | 쇠도리깨 | 0.05×0.94×0.19 | 144 |  |
| `wpn_pyeongon` | 편곤 | 0.05×1.99×0.29 | 216 |  |
| `wpn_hwando` | 환도 | 0.07×0.96×0.11 | 212 |  |
| `wpn_stone` | 돌 | 0.10×0.08×0.08 | 20 |  |
| `wpn_bow` | 각궁 | 0.04×1.16×0.23 | 156 |  |
| `wpn_jochong` | 조총 | 0.07×1.30×0.12 | 268 |  |
| `wpn_bisu` | 비수 | 0.03×0.30×0.04 | 64 |  |
| `wpn_spear` | 장창 | 0.09×3.54×0.10 | 92 |  |
| `wpn_dangpa` | 당파 | 0.28×2.76×0.05 | 144 |  |
| `wpn_nangseon` | 낭선 | 0.30×3.68×0.29 | 368 |  |
| `wpn_jujang` | 주장 | 0.05×1.70×0.05 | 72 |  |
| `wpn_lantern` | 순라 초롱 | 0.23×0.66×0.23 | 170 |  |
| `wpn_waegeom` | 왜검 | 0.08×1.04×0.14 | 328 |  |
| `wpn_pickaxe` | 곡괭이 | 0.07×0.94×0.56 | 82 |  |
| `wpn_torch` | 횃불 | 0.10×0.95×0.11 | 94 |  |

### 6.3 소품·나무 (prop)

`seed`·`text`·`color` 매개변수로 모양이 바뀌는 소품(가판대 물건, 가게 깃발 글자, 세력 깃발 색·글자, 짐 더미)은 GLB 한 벌로는 배치마다 다른 모습을 담지 못합니다. 이런 소품은 절차적 모델을 그대로 두거나, 변형마다 assetId 를 따로 등록합니다 (예: `prop_stall_cloth`, `prop_stall_pottery`).

나무는 줄기와 잎을 다른 머티리얼로 나누고 잎 머티리얼 이름에 `leaves` 를 넣습니다(겨울에 활엽수 잎이 사라짐, 소나무 `tree_pine`·대나무는 상록). 바람 흔들림은 셰이더가 하므로 잎에 애니메이션을 넣지 않습니다.

| assetId | 이름 | 기준 외곽 W×H×D (m) | 기준 삼각형 | 충돌체 | 비고 | GLB |
|---|---|---|---:|---:|---|---|
| `prop_stall` | 난전 좌판 | 2.10×1.24×1.10 | 394 | 1 | 종류 stall |  |
| `prop_jar` | 항아리 | 0.57×0.80×0.56 | 176 | 1 | 종류 jar |  |
| `prop_jangdok` | 장독대 | 2.40×1.30×1.60 | 586 | 1 | 종류 jangdok | ✔ |
| `prop_haystack` | 짚더미 | 2.02×1.88×2.02 | 84 | 1 | 종류 haystack | ✔ |
| `prop_well` | 우물 | 2.10×1.90×1.73 | 196 | 1 | 종류 well | ✔ |
| `prop_stone_pile` | 돌무더기 | 1.07×0.51×1.01 | 220 | 1 | 종류 stone_pile |  |
| `prop_rice_sacks` | 쌀가마니 | 1.72×0.79×1.07 | 280 | 1 | 종류 rice_sacks |  |
| `prop_cart` | 달구지 | 2.74×1.20×2.90 | 296 | 1 | 종류 cart |  |
| `prop_pyeongsang` | 평상 | 2.00×0.44×1.50 | 92 | 1 | 종류 pyeongsang |  |
| `prop_barricade` | 목책 | 4.00×1.58×1.22 | 184 | 1 | 종류 barricade |  |
| `prop_weapon_rack` | 병기 걸이 | 1.62×2.14×0.45 | 180 | 1 | 종류 weapon_rack |  |
| `prop_hyeongteul` | 형틀 | 0.66×0.86×2.00 | 132 | 1 | 종류 hyeongteul |  |
| `prop_target` | 과녁 | 1.68×2.20×0.17 | 140 | 1 | 종류 target |  |
| `prop_boat` | 나룻배 | 2.22×0.88×6.85 | 152 | 1 | 종류 boat |  |
| `prop_sailboat` | 황포돛배 | 3.22×8.63×11.2 | 300 | 1 | 종류 sailboat |  |
| `prop_salt_jars` | 소금 독 | 1.83×0.96×1.24 | 440 | 1 | 종류 salt_jars |  |
| `prop_fence_sari` | 싸리울 한 칸 | 3.01×1.45×0.12 | 234 | 1 | 종류 fence_sari |  |
| `prop_gauge_stone` | 수표(水標) | 0.95×3.02×0.95 | 144 | 1 | 종류 gauge_stone |  |
| `prop_lantern` | 초롱(청사초롱·주막 등) | 0.35×2.00×0.75 | 128 | 1 | 종류 lantern |  |
| `prop_banner_jumak` | 주막 깃발(酒) | 1.12×4.60×0.16 | 38 | 1 | 종류 banner_jumak |  |
| `prop_bell` | 종루 대종 | 2.00×2.46×1.00 | 264 | 2 | 종류 bell |  |
| `prop_pickup` | 떨어진 병기 표식 | 1.06×0.39×1.06 | 168 | - | 종류 pickup |  |
| `tree_pine` | 소나무 | 4.13×8.50×3.27 | 234 | 1 | 종류 tree_pine | ✔ |
| `tree_willow` | 버드나무 | 5.01×5.76×4.92 | 221 | 1 | 종류 tree_willow | ✔ |
| `tree_zelkova` | 느티나무 | 10.4×9.41×10.8 | 387 | 1 | 종류 tree_zelkova | ✔ |
| `tree_bamboo` | 대나무 무리(상록) | 3.05×8.42×2.40 | 814 | - | 종류 tree_bamboo |  |
| `tree_oak` | 참나무(활엽, 계절색) | 7.45×7.22×7.36 | 380 | 1 | 종류 tree_oak |  |
| `tree_camellia` | 동백(상록, 붉은 꽃) | 2.96×4.14×2.65 | 482 | 1 | 종류 tree_camellia |  |
| `prop_tent` | 차일 천막 | 5.89×3.01×5.89 | 240 | - | 종류 tent |  |
| `prop_tujeon_mat` | 투전판 | 1.83×0.09×1.45 | 1216 | - | 종류 tujeon_mat |  |
| `prop_yut_mat` | 윷판 | 1.83×0.06×1.85 | 1220 | - | 종류 yut_mat |  |
| `prop_ssireum_ring` | 씨름판 | 7.24×0.12×7.24 | 312 | - | 종류 ssireum_ring |  |
| `prop_clothesline` | 빨랫줄 | 3.84×2.27×0.26 | 340 | 2 | 종류 clothesline |  |
| `prop_shop_sign` | 가게 깃발(글자: params.text) | 1.11×3.60×0.32 | 74 | 1 | 종류 shop_sign |  |
| `prop_drum` | 북 | 0.89×1.08×0.81 | 516 | - | 종류 drum |  |
| `prop_janggu` | 장구 | 0.83×0.47×0.55 | 584 | - | 종류 janggu |  |
| `prop_cargo_sack` | 쌀가마니(1개, 달구지 짐) | 0.82×0.45×0.51 | 276 | 1 | 종류 cargo_sack |  |
| `prop_turf_banner` | 세력 깃발(params.color·text, userData.setBanner) | 1.85×6.48×0.70 | 260 | 2 | 종류 turf_banner |  |
| `prop_segok_flag` | 세곡 조운 깃발(漕) | 0.69×2.44×0.11 | 50 | - | 종류 segok_flag |  |
| `prop_ice_block` | 얼음 덩이(채빙) | 0.96×0.48×0.66 | 48 | 1 | 종류 ice_block |  |
| `prop_snow_pile` | 눈더미 | 1.97×0.51×2.07 | 89 | - | 종류 snow_pile |  |
| `prop_footprint` | 눈 발자국(단품 — 대량은 fx_footprint) | 0.11×0.00×0.29 | 20 | - | 종류 footprint |  |
| `prop_palisade` | 목책 한 구간(params.length) | 4.02×2.93×0.35 | 324 | 1 | 종류 palisade |  |
| `prop_wae_gate` | 왜관 설문(문짝 gate 콜라이더) | 5.10×4.00×1.73 | 276 | 3 | 종류 wae_gate |  |
| `prop_jangseung` | 장승 한 쌍(천하대장군·지하여장군) | 2.59×2.86×0.83 | 402 | 2 | 종류 jangseung | ✔ |
| `prop_seonangdang` | 서낭당(돌무더기+오색 천 나무) | 6.64×6.85×6.32 | 889 | 2 | 종류 seonangdang |  |
| `prop_dolhareubang` | 돌하르방 | 0.90×1.64×0.87 | 343 | 1 | 종류 dolhareubang | ✔ |
| `prop_ginseng_shade` | 인삼밭 해가림 한 줄(~12m) | 12.1×1.38×1.80 | 504 | 1 | 종류 ginseng_shade |  |
| `prop_herb_stall` | 약재 좌판 | 1.83×1.30×1.25 | 738 | 1 | 종류 herb_stall |  |
| `prop_ore_pile` | 광석 더미 | 1.93×0.75×2.32 | 415 | 1 | 종류 ore_pile |  |
| `prop_torch_stand` | 횃대(불 켜진 횃불) | 0.66×2.98×0.57 | 150 | 1 | 종류 torch_stand |  |
| `prop_rock` | 바위(params.scale) | 2.76×1.91×2.27 | 120 | 1 | 종류 rock |  |
| `prop_rock_basalt` | 현무암 바위(params.scale) | 2.76×1.43×2.27 | 200 | 1 | 종류 rock_basalt |  |
| `prop_ferry_post` | 나루 표지(渡 깃발) | 1.18×5.40×0.95 | 122 | 2 | 종류 ferry_post |  |
| `prop_milestone` | 이정표 장승(리수, params.text) | 0.32×1.57×0.32 | 214 | 1 | 종류 milestone |  |

### 6.4 효과 (fx)

파티클 한 장(쿼드·저폴리)과 머티리얼만 씁니다. 투명 효과는 `alphaMode: BLEND`, 깊이 쓰기 끔. 삼각형 300 이하, 텍스처 256 이하.

대상: `proj_arrow` (화살), `proj_shell` (포탄), `fx_smoke` (), `fx_chip` (), `fx_spark` (), `fx_blob` (), `fx_ring` (), `fx_rain` (), `fx_footprint` (눈 발자국 데칼(InstancedMesh))

## 7. 등록된 GLB 와 파이프라인 결과

최근 파이프라인 실행: 2026-12-21 08:49 · 압축 사용

| assetId | 원본 KB | 배포 KB | 삼각형 LOD0/1/2 | 클립 | 검증 |
|---|---:|---:|---|---:|---|
| `bldg_choga` | 120.9 | 15.8 | 1124 / 451 / 132 | - | 통과 |
| `bldg_giwa` | 160.5 | 18.9 | 1500 / 609 / 169 | - | 통과 |
| `bldg_jeju_choga` | 191.2 | 19.6 | 1790 / 718 / 213 | - | 통과 |
| `bldg_jumak` | 259.2 | 30.2 | 2416 / 1009 / 306 | - | 통과 |
| `chr_player` | 696.1 | 174.4 | 747 | 24 | 통과 |
| `npc_pojol` | 721.8 | 178.3 | 893 | 24 | 통과 |
| `npc_sangmin_m` | 693.1 | 174.6 | 730 | 24 | 통과 |
| `prop_dolhareubang` | 37.4 | 4.2 | 343 | - | 통과 |
| `prop_haystack` | 10.1 | 2.2 | 84 | - | 통과 |
| `prop_jangdok` | 63.1 | 4.5 | 586 | - | 통과 |
| `prop_jangseung` | 43.3 | 3.9 | 398 | - | 통과 |
| `prop_well` | 21.9 | 2.5 | 196 | - | 통과 |
| `tree_pine` | 26 | 3.3 | 234 | - | 통과 |
| `tree_willow` | 25.6 | 4.4 | 221 | - | 통과 |
| `tree_zelkova` | 43.1 | 5.9 | 387 | - | 통과 |
| `wall_basalt` | 191.2 | 26.1 | 1800 / 720 / 270 | - | 통과 |
| `wall_stone` | 21.5 | 2.6 | 192 | - | 통과 |

현재 등록된 GLB 는 절차적 모델을 그대로 구운 기준본입니다. 파이프라인·LOD·압축·폴백 경로를 검증하는 용도이며, 같은 경로에 Astra 제작본을 덮어쓰면 그대로 교체됩니다.

## 8. 검수 목록

1. `npm run astra:pipeline -- <assetId>` 의 검증 줄이 모두 “통과” — 크기 ±15%, 바닥 높이, 삼각형 예산, 필수 본(hips·spine·chest·neck·head·handL·handR·footL·footR), 매니페스트에 적힌 클립, 텍스처 규격.
2. 게임에서 F2 → [Procedural ↔ GLB] 로 바꿔 같은 자리에서 비교: 문으로 드나들기, 지붕 위 달리기, 담 넘기가 그대로 되는지.
3. 인물: 걷기·달리기에서 발 미끄러짐, 무기 쥔 손 방향(날 +Z), 갓·전립이 머리에 맞는지.
4. 밤·눈·비: 초롱 emissive, 지붕 눈 덮임, 젖은 기와 반사.
5. 디버그 패널의 에셋 줄에서 대체(fallback) 수가 늘지 않는지.
