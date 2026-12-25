import { SPOT, TENTS, around } from '../world/Village.js';

const [fx, fz] = SPOT.fire;
const [rx, rz] = SPOT.roll;
const [hx, hz] = SPOT.hall;
const [gx, gz] = SPOT.gate;
const near = (a, dx, dz) => [a[0] + dx, a[1] + dz];
const TRAIN = around(-156, 21);
const PLAY = around(164, 22);
/** 가마솥 앞의 줄 */
const line = (i) => [fx + 2.0 + i * 0.78 + Math.sin(i * 2.1) * 0.12, fz + 2.6 + i * 0.52];

/**
 * 살아남은 마흔아홉. 전령까지 쉰 명이다.
 * say 대사, feel 대사 한 줄마다의 낯빛, rest 가만히 있을 때의 낯빛(src/cast/Mood.js 의 FACES)
 * act 하는 일, at 자리, to 바라보는 곳, path 오가는 길, up 앉은 자리의 높이
 */
export const CULT = [
  // ── 가마솥 둘레 ──
  { name: '막소홍', role: '솥지기', act: 'stir', at: [fx + 0.95, fz + 0.75], to: SPOT.fire, fem: true, set: 'rust', face: 'fW1', hat: 'wrap', hatMat: 'oFur', shawl: 'tentB', prop: 'ladle', wide: 1.12, say: ['보리 반에 눈 녹인 물 반이다. 그래도 뜨거우니 식기 전에 먹어라.', '옛날엔 이 솥 하나로 흑풍대 이백을 먹였지. 지금은 쉰이 먹어도 바닥이 보인다.'], feel: ['warm', 'wistful'] },
  { name: '달래', role: '솥지기의 딸', act: 'serve', at: [fx + 1.55, fz + 2.0], to: line(0), fem: true, set: 'hemp', face: 'fW2', hairMat: 'hChest', hair: 'braid', prop: 'bowl', scale: 0.88, muffler: 'ragRed', say: ['오늘은 말린 무가 들어갔어. 아무한테도 말하지 마, 줄 길어져.', '아래에 내려가면 소금값 좀 봐 줘. 사려는 건 아니고. 그냥 궁금해서.'], feel: ['glad', 'wistful'], rest: 'warm' },
  { name: '조부생', role: '곳간지기 장로', act: 'sitWarm', at: [191.4, -204], to: SPOT.fire, old: true, set: 'ink', face: 'fO2', beard: { len: 0.2 }, shawl: 'oFurGray', say: ['천 석을 쌓아 두던 곳간이 있었네. 지금은 콩을 알로 센다네.', '무림맹은 사람을 세고, 나는 남은 끼니를 세지.'], feel: ['wistful', 'stern'] },
  { name: '벽노', role: '눈먼 이야기꾼', act: 'sit', at: [196.0, -201.6], to: SPOT.fire, old: true, set: 'moss', face: 'fO5', beard: { len: 0.26 }, hat: 'hood', hatMat: 'oFur', prop: 'cane', say: ['눈이 멀고 나니 산이 더 잘 들려. 자네 발소리는 눈도 거의 모르더군.', '옛 교주님 이야기? 오늘은 춥다. 봄에 하지.'], feel: ['warm', 'weary'], rest: 'ease' },
  { name: '한설', role: '아기 엄마', act: 'cradle', at: [197.1, -201.5], to: SPOT.fire, fem: true, set: 'ash', face: 'fW3', hairMat: 'hOlive', shawl: 'tentA', prop: 'baby', hat: 'wrap', hatMat: 'tentB', say: ['쉿, 방금 잠들었어요.', '명부에는 아직 안 올렸어요. 이름을 올리면 그때부터 세어 가니까.'], feel: ['hush', 'worry'] },
  { name: '구철', role: '다리를 잃은 창병', act: 'sit', at: [201.35, -208.55], to: SPOT.fire, set: 'ink', face: 'fM3', beard: { len: 0.08 }, prop: 'crutch', muffler: 'ragAsh', say: ['다리 한 짝은 협곡에 두고 왔다. 지나가거든 안부나 전해라.', '네가 절벽 타는 걸 보면 없는 발바닥이 간지러워.'], feel: ['smug', 'warm'], rest: 'weary' },
  { name: '오복', role: '줄 선 사내', act: 'queue', at: line(0), to: line(-1), set: 'ash', face: 'fM4', prop: 'bowl', hat: 'fur', say: ['내 앞에 하나, 내 뒤에 다섯. 오늘은 운이 좋군.'], feel: ['glad'], rest: 'glad' },
  { name: '마달', role: '옛 산문지기', act: 'queue', at: line(1.2), to: line(0), set: 'soil', face: 'fM6', wide: 1.34, scale: 1.12, prop: 'bowl', hair: 'crop', beard: { len: 0.1 }, collar: 'oFur', say: ['문이 무너진 뒤로 문지기는 할 일이 없다. 그래서 배만 고프다.', '이 그릇? 내 것이 아니라 솥이다. 헷갈리지 마라.'], feel: ['weary', 'pout'], rest: 'weary' },
  { name: '연두', role: '열두 살', act: 'queue', at: line(2.3), to: line(1.2), kid: true, scale: 0.78, fem: true, set: 'rust', face: 'fK1', hair: 'braid', prop: 'bowl', muffler: 'tentA', say: ['나 어제 두 그릇 먹었다고 소문났어. 한 그릇 반이야.'], feel: ['pout'] },
  { name: '천가', role: '말 없는 사내', act: 'queue', at: line(3.2), to: line(2.3), set: 'ink', face: 'fM2', prop: 'bowl', hat: 'straw', hatMat: 'oStraw', say: ['…….', '줄 서.'], feel: ['calm', 'stern'], rest: 'calm' },
  { name: '순이 할멈', role: '여든하나', act: 'queue', at: line(4.2), to: line(3.2), old: true, fem: true, set: 'hemp', face: 'fO3', hair: 'bun', prop: 'bowl', shawl: 'tentB', scale: 0.86, say: ['젊은 것이 먼저 먹어라. 늙은이는 냄새만 맡아도 배가 불러.', '거짓말이다. 빨리 떠 와라.'], feel: ['warm', 'pout'] },
  { name: '도칠', role: '불평꾼', act: 'queue', at: line(5.2), to: line(4.2), set: 'moss', face: 'fM1', prop: 'bowl', hat: 'wrap', hatMat: 'ragAsh', say: ['맹에서 보낸 보리라더니 반이 모래야. 이빨이 먼저 항복하겠어.'], feel: ['angry'], rest: 'pout' },
  // ── 일하는 사람들 ──
  { name: '곽도', role: '옛 우호법', act: 'chop', at: near(SPOT.chop, 0.1, 0.95), to: SPOT.chop, set: 'ink', face: 'fM5', wide: 1.2, scale: 1.08, beard: { len: 0.14 }, collar: 'oFur', prop: 'axe', say: ['천 명을 베던 팔로 장작을 팬다. 팔은 이쪽을 더 좋아하더군.', '검은 다 거둬 가면서 도끼는 놔두더라. 맹도 겨울은 무서운 게지.'], feel: ['proud', 'smug'] },
  { name: '장대', role: '나무꾼 형', path: [around(152, 40), around(120, 6.5), around(60, 7.6)], vest: true, set: 'soil', face: 'fM6', prop: 'wood', hat: 'fur', say: ['밑으로 갈수록 나무가 굵다. 올라올 때는 그게 다 죄다.'], feel: ['weary'] },
  { name: '장소', role: '나무꾼 동생', path: [around(156, 43), around(126, 7.6), around(68, 7.0)], lag: 3, set: 'ash', face: 'fM4', prop: 'wood', hat: 'wrap', hatMat: 'ragBlue', scale: 0.94, say: ['형은 말이 많아서 숨이 차는 거야.'], feel: ['smug'] },
  { name: '우씨', role: '물지기', path: [around(-172, 44), around(-150, 12), around(-20, 7.2)], vest: true, set: 'hemp', face: 'fM2', prop: 'yoke', carry: true, hat: 'wrap', hatMat: 'tentB', say: ['눈을 녹이면 되지 왜 물을 긷냐고? 장작이 물보다 귀하니까.'], feel: ['weary'] },
  { name: '서문란', role: '빨래하는 이', act: 'hang', at: around(105, 25.2), to: around(100, 26), fem: true, set: 'blue', face: 'fW4', hairMat: 'hInk', hat: 'wrap', hatMat: 'ragAsh', say: ['널면 반 시진 만에 널빤지가 돼. 그래도 햇볕 냄새는 나거든.', '무림맹 도포도 두 벌 섞여 있어. 빨랫줄에서는 다 같은 옷이야.'], feel: ['warm', 'smug'] },
  { name: '철우', role: '대장장이', act: 'hammer', at: null, forge: true, bib: true, set: 'soil', face: 'fM3', wide: 1.22, bald: true, beard: { mat: 'hBlack', len: 0.16 }, prop: 'hammer', say: ['칼은 금지다. 못을 열 개 만들면 아홉 개를 세어 간다.', '열 번째 못은 네 신발 바닥에 박아 두었다. 얼음에서도 안 미끄러질 거다.'], feel: ['angry', 'smug'] },
  { name: '갈 노인', role: '짚신장이', act: 'mend', at: around(-86, 11.2), to: SPOT.fire, stool: true, old: true, vest: true, set: 'hemp', face: 'fO1', beard: { len: 0.13 }, hat: 'wrap', hatMat: 'tentA', prop: 'shoe', say: ['네 신은 사흘이면 해지는구나. 산이 신을 먹는 게냐, 네가 먹는 게냐.'], feel: ['pout'] },
  { name: '곽씨', role: '침모', act: 'mend', at: around(-52, 11.3), to: SPOT.fire, stool: true, old: true, fem: true, set: 'rust', face: 'fO4', hair: 'bun', prop: 'sewing', shawl: 'oFurGray', say: ['그 목도리는 옛 깃발 자락이다. 함부로 굴리지 마라.', '구멍은 부끄러운 게 아니야. 안 깁는 게 부끄러운 거지.'], feel: ['stern', 'warm'] },
  { name: '소백', role: '눈 쓰는 청년', act: 'sweep', at: around(24, 7.4), to: around(10, 9), set: 'ash', face: 'fM4', prop: 'broom', muffler: 'ragRed', say: ['쓸면 쌓이고 쓸면 쌓이고. 그래도 길이 있어야 사람 사는 데 같잖아.'], feel: ['wistful'] },
  { name: '호연걸', role: '사냥꾼', act: 'sit', at: around(146, 12.4), to: SPOT.fire, stool: true, vest: true, set: 'soil', face: 'fM3', hat: 'fur', collar: 'oFur', beard: { len: 0.1 }, say: ['산양을 따라가 봐라. 놈들이 딛는 데는 무너지지 않는다.', '한 마리도 못 잡았냐고? 요즘은 잡을 마음이 안 들어.'], feel: ['proud', 'wistful'], rest: 'calm' },
  { name: '거북', role: '썰매 고치는 이', act: 'squat', at: near(SPOT.sled, 1.5, 0.2), to: SPOT.sled, vest: true, set: 'moss', face: 'fM6', hat: 'wrap', hatMat: 'oFur', say: ['이걸 고치면 저 아래까지 한 번에 간다. 문제는 세우는 법이지.'], feel: ['worry'] },
  { name: '이연', role: '서기', act: 'read', at: around(-27, 10.8), to: SPOT.fire, stool: true, set: 'blue', face: 'fM2', prop: ['book', 'brush'], hat: 'band', hatMat: 'oRedDark', say: ['우리가 진 싸움은 저쪽에서 책으로 썼더군. 나는 그 뒤를 쓴다.', '오늘 치. 눈. 사람 쉰. 장작 석 단.'], feel: ['stern', 'calm'] },
  // ── 검술 마당 ──
  { name: '사공진', role: '외팔이 검술 사범', act: 'teach', at: near(TRAIN, 0.4, 3.4), to: TRAIN, set: 'ink', face: 'fM1', lost: 'L', hair: 'tail', beard: { len: 0.07 }, muffler: 'oRedDark', say: ['팔이 하나면 베는 법도 하나다. 덜 헷갈려서 좋지.', '아이들에게는 막대기만 쥐여 준다. 맹과 그렇게 약속했다.'], feel: ['smug', 'stern'] },
  { name: '아령', role: '검술 배우는 아이', act: 'train', at: near(TRAIN, -1.6, 0.4), to: near(TRAIN, -1.6, 9), kid: true, fem: true, scale: 0.76, set: 'rust', face: 'fK3', hair: 'tail', prop: 'stick', say: ['하나! 둘! 셋! 그다음이 뭐였지?'], feel: ['wonder'] },
  { name: '돌이', role: '검술 배우는 아이', act: 'train', at: near(TRAIN, 0.2, 0.0), to: near(TRAIN, 0.2, 9), kid: true, scale: 0.7, set: 'soil', face: 'fK2', hair: 'crop', prop: 'stick', say: ['나는 커서 전령 할 거야. 검은 팔 아파.'], feel: ['proud'] },
  { name: '보리', role: '검술 배우는 아이', act: 'train', at: near(TRAIN, 2.0, 0.5), to: near(TRAIN, 2.0, 9), kid: true, scale: 0.82, set: 'ash', face: 'fK4', hair: 'knot', prop: 'stick', muffler: 'ragBlue', say: ['사범님은 한 팔인데 왜 우리가 더 자주 맞아?'], feel: ['pout'] },
  { name: '소금', role: '구경하는 아이', act: 'squat', at: near(TRAIN, -4.2, 2.2), to: near(TRAIN, 0, 1), kid: true, scale: 0.66, set: 'hemp', face: 'fK2', hat: 'hood', hatMat: 'oFur', say: ['저번에 네가 뛰어내릴 때 서른까지 셌는데 그래도 안 보였어.'], feel: ['wonder'] },
  // ── 뛰노는 아이들 ──
  { name: '콩새', role: '술래', loop: [PLAY, 5.5], kid: true, scale: 0.72, set: 'rust', face: 'fK3', hair: 'braid', fem: true, muffler: 'ragRed', say: ['잡아 봐! 경공 쓰기 없기!'], feel: ['laugh'] },
  { name: '두칠', role: '도망치는 아이', loop: [PLAY, 5.5], lag: 0.9, kid: true, scale: 0.75, set: 'blue', face: 'fK4', hair: 'crop', say: ['전령이 술래 하면 재미없어. 너무 금방 끝나.'], feel: ['pout'] },
  { name: '막내 운', role: '뒤처진 아이', loop: [PLAY, 5.0], lag: 2.4, kid: true, scale: 0.6, set: 'ash', face: 'fK2', hat: 'hood', hatMat: 'tentA', say: ['헉, 헉……. 나 안 힘들어.'], feel: ['pant'] },
  // ── 약방 천막 ──
  { name: '백약선', role: '의원', act: 'squat', at: around(TENTS[0][0] + 5, TENTS[0][1] - 3.0), to: around(TENTS[0][0] - 1, TENTS[0][1] - 2.4), old: true, set: 'hemp', face: 'fO1', beard: { mat: 'hWhite', len: 0.24 }, hat: 'band', hatMat: 'oBandage', say: ['동상, 기침, 허기. 셋 다 약은 하나야. 따뜻한 방.', '아래쪽 숲에 마른 꽃대가 남아 있거든 한 줌만 꺾어 오게.'], feel: ['weary', 'warm'] },
  { name: '적운', role: '앓아누운 검객', act: 'lie', at: around(TENTS[0][0] - 3, TENTS[0][1] - 2.4), to: SPOT.fire, set: 'ink', face: 'fM2', hair: 'long', front: 'slick', say: ['내 검은 어디 있지. ……아, 그래. 팔았지.'], feel: ['pain'] },
  { name: '청아', role: '약초 캐는 소녀', path: [around(-140, 11), around(-160, 38), around(-112, 24)], fem: true, scale: 0.86, set: 'moss', face: 'fW5', hairMat: 'hSand', hair: 'braid', prop: 'basket', muffler: 'tentA', say: ['구름 아래에는 아직 초록색이 있대. 정말이야?'], feel: ['wonder'] },
  { name: '노적', role: '기침하는 노인', act: 'sitWarm', at: around(-122, 11.6), to: SPOT.fire, stool: true, old: true, set: 'ash', face: 'fO2', hat: 'hood', hatMat: 'tentB', shawl: 'tentA', say: ['콜록. 저리 가라, 옮는다. ……조금만 있다가 가든지.'], feel: ['pout'] },
  // ── 무너진 대전 ──
  { name: '단목현', role: '마지막 장로', act: 'sit', at: [hx - 1.6, hz + 5.4], to: [hx - 3.4, hz + 6.5], hall: true, stool: true, old: true, set: 'ink', face: 'fElder', hair: 'long', hairMat: 'hWhite', beard: { mat: 'hWhite', len: 0.3 }, prop: 'cane', say: ['불씨는 아직 살아 있다. 나머지는 천천히 생각하자.', '절벽은 맹의 장부에 없다. 그러니 너도 없는 길로 다녀라.'], feel: ['ease', 'stern'], rest: 'weary' },
  { name: '위무', role: '성화지기', act: 'tend', at: [hx - 4.4, hz + 7.0], to: [hx - 3.4, hz + 6.5], hall: true, set: 'rust', face: 'fM1', hair: 'long', prop: 'stick', say: ['기름이 다 되어 간다. 요즘은 불을 지키는 게 아니라 달래는 거야.'], feel: ['weary'] },
  { name: '홍 노파', role: '날마다 오는 이', act: 'pray', at: [hx - 5.4, hz + 0.9], to: [hx - 3.4, hz - 4.4], hall: true, old: true, fem: true, set: 'ash', face: 'fO3', hair: 'bun', hairMat: 'hWhite', scale: 0.86, shawl: 'tentB', say: ['빌기는 무얼 빌어. 그냥 인사하러 오는 게지.'], feel: ['warm'] },
  { name: '적염', role: '옛 흑풍대 조장', act: 'pray', at: [hx - 3.0, hz + 1.5], to: [hx - 3.4, hz - 4.4], hall: true, set: 'ink', face: 'fM5', hair: 'tail', wide: 1.1, say: ['우리는 저 앞마당에서 마지막으로 검을 내려놓았다. 그 소리가 아주 길었지.'], feel: ['sad'], rest: 'mourn' },
  { name: '여화', role: '등불을 켜던 이', act: 'stand', pose: 1, at: [hx - 7.6, hz + 2.6], to: [hx - 3.4, hz - 4.4], hall: true, fem: true, set: 'moss', face: 'fW6', hat: 'hood', hatMat: 'ragInk', say: ['상이 무너졌는데도 그늘은 그 자리에 그대로네.'], feel: ['wistful'], rest: 'wistful' },
  { name: '서하', role: '아홉 살', act: 'sit', at: [hx + 0.45, hz + 1.1], to: [hx + 1.6, hz + 9], hall: true, up: 1.02, kid: true, scale: 0.7, set: 'ink', face: 'fK3', hair: 'tail', muffler: 'oRed', say: ['쉿. 감시관 앞에서는 그냥 서하라고 불러.', '이 돌 얼굴이 우리 할아버지의 할아버지래. 앉아도 안 혼나.'], feel: ['hush', 'proud'], rest: 'calm' },
  { name: '방 유모', role: '서하의 유모', act: 'stand', pose: 1, at: [hx + 2.2, hz + 2.6], to: [hx + 0.4, hz + 0.6], hall: true, fem: true, set: 'soil', face: 'fW7', hat: 'wrap', hatMat: 'ragAsh', wide: 1.1, say: ['작은 주인. 아니, 서하야. 거기서 내려오너라. ……방금 말은 못 들은 걸로 하세요.'], feel: ['worry'], rest: 'worry' },
  // ── 벼랑 끝 ──
  { name: '유하', role: '퉁소 악사', act: 'flute', at: [214, -116.2], to: [206, -60], stool: true, set: 'blue', face: 'fM4', hair: 'tail', prop: 'flute', say: ['이 가락 이름이 눈의노래야. 눈 내리는 소리를 듣고 지었대.', '숨이 얼어서 소리가 안 나. 그래도 불다 보면 제일 낮은 음 하나는 나와.'], feel: ['warm', 'weary'] },
  { name: '은산', role: '내려다보는 사람', act: 'stand', pose: 1, at: [211.6, -113.4], to: [206, -40], set: 'hemp', face: 'fM2', hat: 'hood', hatMat: 'tentB', say: ['날이 맑으면 고향 굴뚝이 보인다던데. 십 년째 구름이야.'], feel: ['wistful'], rest: 'wistful' },
  { name: '고목', role: '늙은 전령', act: 'stand', pose: 2, at: [199.6, -118.2], to: [205, -100], old: true, set: 'ink', face: 'fO2', hair: 'tail', beard: { len: 0.16 }, muffler: 'oRed', prop: 'cane', say: ['비탈에서는 버티지 마라. 발이 닿는 순간 고개를 돌리면 몸이 따라간다.', '겁이 나면 눌러앉아 미끄러져라. 부끄러운 일이 아니다.', '떨어질 때는 소매를 펴라. 바람이 받쳐 준다. 나는 그걸 늦게 배워서 다리를 버렸지.'], feel: ['stern', 'ease', 'wistful'], rest: 'ease' },
  // ── 무덤 ──
  { name: '묵노인', role: '무덤지기', act: 'sweep', at: [93, -181], to: [88, -178], old: true, set: 'moss', face: 'fO5', beard: { len: 0.22 }, hat: 'straw', hatMat: 'oStraw', prop: 'broom', say: ['팻말에 이름은 안 쓴다. 맹이 읽으니까.', '걱정 마라. 이름은 내가 다 외운다.'], feel: ['stern', 'warm'] },
  { name: '은씨', role: '지아비를 묻은 이', act: 'pray', at: [84.4, -172.6], to: [84, -176], fem: true, set: 'hemp', face: 'fW8', hairMat: 'hAsh', hat: 'hood', hatMat: 'ragAsh', say: ['오늘은 눈만 치우고 갈게요.'], feel: ['sad'], rest: 'mourn' },
  // ── 산문 앞 ──
  { name: '화영', role: '옛 정보각 향주', act: 'stand', pose: 1, at: [gx - 9.6, gz + 5.2], to: [gx - 1, gz + 1], fem: true, set: 'blue', face: 'fW9', hairMat: 'hWine', hair: 'tail', muffler: 'ragInk', collar: 'oFurGray', say: ['감시관 셋의 생일을 알아냈어. 쓸데없는 걸 모으는 게 습관이라서.', '산문 보초는 자시에 졸아. 둘 다. 알아만 둬.'], feel: ['smug', 'smug'], rest: 'smug' },
];

export const ALLIANCE = [
  { name: '남궁휘', role: '무림맹 감시대장', act: 'stand', pose: 3, at: [rx + 0.4, rz - 1.1], to: [rx - 20, rz], deck: true, set: 'capt', face: 'fI1', hair: 'long', prop: 'sword', scale: 1.04, say: ['머릿수만 맞으면 나는 아무것도 묻지 않겠소.', '해 질 녘 종이 울리면 단 앞에 서시오. 한 사람도 빠짐없이.'], feel: ['stern', 'stern'], rest: 'stern' },
  { name: '제갈서', role: '기록관', act: 'write', at: [rx + 0.75, rz + 1.0], to: [rx - 20, rz + 1.0], deck: true, set: 'ally', face: 'fI3', hair: 'knot', hat: 'band', hatMat: 'oBlue', prop: 'brush', say: ['작년보다 셋이 줄었소. 도망이 아니라 장례였지.', '절벽이라……. 그쪽은 적을 칸이 없소.'], feel: ['calm', 'stern'] },
  { name: '팽두', role: '산문 보초', act: 'guard', at: [gx - 1.6, gz - 1.6], to: [gx - 20, gz + 3], set: 'ally', face: 'fI2', wide: 1.2, hat: 'fur', hatMat: 'oFurW', prop: 'spear', say: ['돌아가. 이 길은 위로만 열려 있다.'], feel: ['angry'] },
  { name: '청운', role: '산문 보초', act: 'guard', at: [gx - 2.2, gz + 2.4], to: [gx - 20, gz + 6], set: 'ally', face: 'fI3', prop: 'spear', say: ['십 년 전에 저는 여덟 살이었습니다. 솔직히 누굴 지키는 건지 모르겠습니다.'], feel: ['worry'], rest: 'worry' },
  { name: '고연', role: '망루 보초', act: 'guard', at: SPOT.tower, to: [286, -240], tower: true, set: 'ally', face: 'fI2', hat: 'fur', hatMat: 'oFurW', prop: 'spear', say: ['절벽 쪽은 안 봐. 떨어지면 떨어진 거고.'], feel: ['stern'] },
  { name: '조환', role: '순찰', path: [[rx - 6, rz + 4], around(96, 9), around(168, 9.5), around(172, 34), [rx - 6, rz + 24]], set: 'ally', face: 'fI5', prop: ['sword', 'lantern'], lamp: true, say: ['움막 열여덟, 천막 여덟. 이상 없음.'], feel: ['calm'] },
  { name: '위청', role: '순찰', path: [[rx - 5, rz + 5.2], around(98, 10.2), around(166, 10.8), around(170, 35.4), [rx - 5, rz + 25.4]], lag: 0.9, set: 'ally', face: 'fI3', prop: 'sword', hat: 'fur', hatMat: 'oFurW', say: ['발이 얼어서 감각이 없어. 너희는 대체 어떻게 사는 거냐.'], feel: ['cold'] },
  { name: '당소교', role: '젊은 감시관', act: 'sitWarm', at: [483.9, -249.1], to: [486, -250], fem: true, set: 'ally', face: 'fI4', hair: 'tail', say: ['상비약을 잃어버렸다고 적을게요. 벌써 두 번째라 대장님도 눈치채셨겠지만.', '봄이 오면 저는 돌아가요. 당신들은요?'], feel: ['glad', 'wistful'], rest: 'ease' },
  { name: '황보강', role: '감시관', act: 'sitWarm', at: [488.5, -249.2], to: [486, -250], set: 'ally', face: 'fI2', beard: { mat: 'hBlack', len: 0.08 }, wide: 1.15, say: ['마교 놈들한테 보리를 먹이다니. 맹도 늙었어.'], feel: ['angry'], rest: 'stern' },
];

/** 점호 때 서는 자리. 단 앞에 일곱 줄로 선다 */
export const muster = (i) => [rx - 7.2 - Math.floor(i / 7) * 1.5, rz + ((i % 7) - 3) * 1.4];
