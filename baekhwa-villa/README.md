# 백화빌라 관리사무소 (BAEKHWA VILLA)

재개발이 멈춘 구축빌라의 야간 관리원이 되어 사흘 밤을 근무하는 1인칭 공포 게임입니다. 경비실에서 전화와 인터폰을 받고, 시설 알림이 뜨면 손전등을 들고 나가 직접 고칩니다. 관리수칙집에 적힌 대로만 하면 아무 일도 없습니다.

한 번 끝까지 하는 데 20분 안팎이 걸리고, 엔딩은 세 가지입니다.

**바로 하기: https://leeandlee0713.github.io/games/baekhwa-villa/**

## 내 컴퓨터에서 실행

```powershell
npm install
npm run dev
```

브라우저에서 `http://localhost:5180` 을 엽니다. 포트가 이미 쓰이고 있으면 터미널에 나오는 주소로 들어갑니다.

| 명령 | 결과 |
| --- | --- |
| `npm run build` | `dist/` 에 웹 서버용 파일을 만듭니다 |
| `npm run build:single` | `dist-single/index.html` 한 장으로 묶습니다. 서버 없이 더블클릭으로 열립니다 |

WebGL 2를 지원하는 최신 크롬이나 엣지를 권합니다. 소리가 단서인 장면이 많아 이어폰을 권합니다. 빛이 깜빡이는 장면과 갑작스러운 큰 소리가 있으며, 설정의 `번쩍임 줄이기`로 깜빡임을 누를 수 있습니다.

## 웹에 올리기

`games` 저장소의 `main` 브랜치에 올리면 GitHub Actions가 빌드해서 위 주소에 배포합니다. 설정은 저장소의 `.github/workflows/deploy.yml` 에 있습니다. `public/share.jpg` 는 링크를 공유할 때 나오는 미리보기 그림입니다.

## 조작

| 경비실 | | 외근 | |
| --- | --- | --- | --- |
| 마우스 | 책상 위 물건, 아랫줄 메뉴 | `W A S D` | 이동 |
| `E` `Space` | 벨 받기, 대사 넘기기 | `Shift` | 뛰기 |
| `1` ~ `4` | 선택지 | 마우스 | 시점 |
| `Q` | 관리수칙집 | `E` 또는 클릭 | 상호작용 |
| `R` | 입주자 명부, 택배 대장 | `F` | 손전등 |
| `C` | CCTV (`1` ~ `3`, `←` `→`) | `S` | 정비를 멈추고 물러서기 |
| `G` | 외근 나가기 | `ESC` | 문서 닫기, 일시정지 |

마우스 잠금이 막힌 환경에서는 드래그나 방향키로 시점을 돌립니다.

## 근무 요령

- 벨이 울리면 받습니다. 통화 중에도 수칙집, 명부, CCTV를 펼쳐 대조할 수 있고, 새 단서를 보면 선택지가 늘어나기도 합니다.
- 수칙은 매일 팩스로 늘어납니다. 어기면 일당이 깎이고 집주인의 의심이 쌓입니다. 의심 다섯 칸이 모두 차면 근무는 거기서 끝납니다.
- 진행은 사건 하나가 끝날 때마다 저장됩니다. 타이틀의 `이어서 근무`나 일시정지의 `마지막 지점부터 다시`로 돌아갑니다.

<details>
<summary>엔딩 조건 (스포일러)</summary>

모두 셋째 날 밤의 선택으로 갈립니다.

- **A 모범 관리원**: 흰 봉투를 소각로에 태우고, 지하 철문을 잠그고, 지하 인터폰으로 보고합니다.
- **B 진실의 기록**: 대장을 챙겨 현관 사슬을 풀고 나갑니다. 202호나 지하에 갇힌 사람을 데리고 나갈 수도 있고, 혼자 나갈 수도 있습니다.
- **C 무단잠적**: 의심이 가득 차거나, 정전된 지하에서 뒤를 돌아보거나, 쫓기다 붙잡히거나, 빈손으로 도망칩니다.

집주인에게 거짓 보고를 했을 때 의심이 낮으면 조용히 빠져나갈 틈이 생기고, 높으면 곧바로 쫓깁니다. 둘째 날 202호를 신고했거나 첫날 방문객을 들여보냈다면, 셋째 날 철문 안쪽이 달라집니다.

</details>

## 구조

| 파일 | 하는 일 |
| --- | --- |
| `src/main.js` | 게임 본체. 타이틀, 경비실, 외근, 정산, 엔딩을 오가는 한 프레임의 순서 |
| `src/data/ScenarioData.js` | 수칙, 명부, 대화와 선택지 등 모든 글 |
| `src/engine/Renderer.js` | 320x240 렌더 타깃과 CRT·VHS 후처리 |
| `src/engine/PS1Material.js` | 정점 스냅, 아핀 텍스처, 안개, 손전등 셰이더 |
| `src/engine/ProceduralTextures.js` | 캔버스로 그리는 픽셀 텍스처 |
| `src/engine/AudioEngine.js` | Web Audio로 합성하는 앰비언스, 효과음, 목소리 |
| `src/engine/Flow.js` `Input.js` `UICanvas.js` `store.js` | 장면 흐름, 입력, 640x480 화면 표시, 저장 |
| `src/world/VillaMap.js` `Builder.js` | 빌라 전체의 형태, 충돌, 조명, 길찾기 |
| `src/world/Figures.js` `Player.js` | 인물, 1인칭 이동과 시점 |
| `src/systems/DeskUI.js` | 책상, 벨, CCTV, 일일 정산 |
| `src/systems/Dialogue.js` `Documents.js` `Hud.js` `Menu.js` | 대사창, 종이 문서, 화면 표시, 메뉴 |
| `src/systems/FieldMode.js` | 외근 중의 조준과 상호작용 |
| `src/systems/MaintenanceMinigame.js` | 두꺼비집, 수압 밸브, 뒤돌아보기 시야각 판정 |
| `src/systems/Nights.js` `Director.js` | 사흘 밤의 사건 순서와 연출 |
| `src/systems/Pursuit.js` `Endings.js` | 추격과 동행, 엔딩 세 가지 |

## 고쳐 쓰기

- 대사, 선택지, 수칙은 `ScenarioData.js` 만 고치면 됩니다. 노드 형식은 파일 첫머리에 적혀 있습니다.
- 사건의 순서와 연출은 `Nights.js` 의 함수 하나가 사건 하나입니다. 맨 아래 `NIGHTS` 목록에 넣고 빼면 순서가 바뀝니다.
- 개발 서버에서는 주소로 원하는 사건부터 시작합니다. 예를 들어 `http://localhost:5180/?day=2&seg=5&f=memo,parcel1` 은 둘째 날 정전부터 시작합니다. `seg` 는 `NIGHTS` 목록에서의 순번(0부터), `f` 는 이미 지나온 분기 깃발입니다.

## 사용한 라이브러리와 글꼴

- [Three.js](https://threejs.org) (MIT License)
- [Galmuri](https://github.com/quiple/galmuri) (SIL Open Font License 1.1). 사용 조건은 `src/assets/fonts/OFL-LICENSE.txt` 에 있습니다.

## 창작물 고지

이 게임의 인물, 건물, 단체는 모두 지어낸 것입니다. 1930년대에 실제로 있었던 사이비 종교 사건에서 이름과 분위기만 빌렸습니다.
