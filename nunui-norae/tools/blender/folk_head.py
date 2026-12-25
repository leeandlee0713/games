"""마을 사람의 머리 스물네 가지. 여자 열은 저마다 제 얼굴을 갖고, 사내 여섯과 아이 넷과 노인 넷은 나누어 쓴다

폭 일곱은 눈 위, 눈, 볼 위, 볼, 입, 턱, 턱 끝의 반폭이다. 정수리에서 관자놀이까지는 모두 같아 머리카락과 모자를 함께 쓴다."""
from head import BLADE, eye, rings

HEADS = {
    # ── 여자 ──
    # 막소홍. 솥지기. 턱이 넉넉하고 눈매가 시원하다
    'W1': dict(
        rings=rings((.330, .318, .310, .290, .248, .184, .114), neck=1.06, box=.16), nose=1.08, tip=-.002, wide=1.10, lips=1.05,
        eye=eye(.180, .402, .160, .082, tilt=.005, droop=.05, iris=.0450, tall=1.20, wing=.65, spikes=1, lower=1, lash=.0225, brow=(.084, .258, .503, .012, -.02), brow_w=.0190, blunt=.45),
        lip=dict(y=.151, w=.054, lift=.0036),
    ),
    # 달래. 열다섯. 둥근 볼과 큰 눈, 콧등의 주근깨
    'W2': dict(
        rings=rings((.340, .335, .330, .307, .260, .188, .119), neck=.90), nose=.80, tip=.012, cheek=1.35, muzzle=.9,
        eye=eye(.185, .394, .184, .116, tilt=.000, iris=.0560, tall=1.16, wing=.95, spikes=2, lower=2, lash=.0260, brow=(.098, .236, .522, .015, -.03), brow_w=.0125),
        lip=dict(y=.152, w=.044, lift=.0046),
        spots=[(-.072, .292, .0042), (-.040, .312, .0036), (-.104, .306, .0036), (-.128, .282, .0034), (-.090, .270, .0032), (.056, .306, .0038), (.086, .286, .0042), (.112, .304, .0034), (.134, .284, .0032), (.010, .316, .0030)],
    ),
    # 한설. 아기 엄마. 갸름하고 눈꼬리가 순하게 처졌다
    'W3': dict(
        rings=rings((.322, .303, .289, .262, .217, .157, .095), neck=.92), nose=.96, tip=.002,
        eye=eye(.178, .402, .170, .096, tilt=-.055, droop=.12, iris=.0500, tall=1.20, wing=.55, spikes=2, lower=2, lash=.0240, brow=(.094, .244, .518, .014, -.13), brow_w=.0112, fold=1),
        lip=dict(y=.150, w=.044, lift=.0028),
    ),
    # 서문란. 빨래하는 이. 몰락한 집안의 곧은 얼굴. 길고 고요하다
    'W4': dict(
        rings=rings((.320, .300, .284, .258, .216, .158, .095), neck=.94, long=.008), nose=1.16, tip=-.004, muzzle=1.1,
        eye=eye(.176, .405, .172, .080, tilt=.045, droop=.02, iris=.0460, tall=1.20, wing=1.20, spikes=1, lower=0, lash=.0225, brow=(.080, .262, .512, .024, .06), brow_w=.0105),
        lip=dict(y=.148, w=.046, lift=.0014, bow=.0018),
    ),
    # 청아. 약초 캐는 소녀. 턱이 뾰족하고 눈꼬리가 고양이처럼 올라갔다
    'W5': dict(
        rings=rings((.337, .325, .313, .280, .224, .152, .085), neck=.88), nose=.84, tip=.009, cheek=1.1,
        eye=eye(.183, .396, .186, .110, tilt=.075, iris=.0545, tall=1.18, wing=1.25, spikes=3, lower=2, lash=.0255, brow=(.092, .228, .510, .008, .10), brow_w=.0155, blunt=.35, fold=1),
        lip=dict(y=.152, w=.040, lift=.0030),
    ),
    # 여화. 등불을 켜던 이. 볼이 야위고 눈을 반쯤 내리깔았다
    'W6': dict(
        rings=rings((.320, .298, .279, .249, .208, .155, .096), neck=.90), nose=1.10, cheek=.5, lips=.95,
        eye=eye(.178, .400, .172, .070, tilt=-.010, droop=.03, iris=.0465, tall=1.22, sit=.004, wing=.85, spikes=2, lower=1, lid=1.2, lash=.0265, brow=(.086, .250, .492, .008, -.04), brow_w=.0110),
        lip=dict(y=.149, w=.044, lift=-.0010),
    ),
    # 방 유모. 볼이 통통하고 눈이 작고 다정하다
    'W7': dict(
        rings=rings((.338, .334, .335, .319, .280, .213, .137), neck=1.08), nose=.90, tip=.004, wide=1.15, cheek=1.6,
        eye=eye(.182, .400, .148, .076, tilt=-.035, droop=.10, iris=.0435, tall=1.18, wing=.35, spikes=1, lower=0, lash=.0205, brow=(.104, .238, .510, .020, -.07), brow_w=.0135, fold=1),
        lip=dict(y=.153, w=.049, lift=.0050),
    ),
    # 은씨. 지아비를 묻은 이. 작고 여린 얼굴에 눈물점 하나
    'W8': dict(
        rings=rings((.320, .301, .288, .262, .214, .151, .090), neck=.86), nose=.88, tip=.003,
        eye=eye(.179, .400, .166, .090, tilt=-.030, droop=.08, iris=.0490, tall=1.22, wing=.75, spikes=3, lower=3, lash=.0225, brow=(.096, .240, .510, .008, -.18), brow_w=.0098),
        lip=dict(y=.149, w=.037, lift=-.0006),
        spots=[(.196, .330, .0052, 'mouth')],
    ),
    # 화영. 옛 정보각 향주. 여우 눈매에 붉은 입술, 입가의 점
    'W9': dict(
        rings=rings((.320, .300, .285, .255, .208, .146, .081), neck=.90), nose=1.18, tip=.000, chin=1.2,
        eye=eye(.180, .403, .188, .080, tilt=.105, iris=.0475, tall=1.20, wing=1.60, spikes=3, lower=1, lash=.0240, brow=(.082, .262, .506, .024, .17), brow_w=.0115, blunt=.2),
        lip=dict(y=.150, w=.050, lift=.0040, bow=.0022, line=1.15),
        spots=[(-.074, .118, .0050, 'mouth')],
    ),
    # 당소교. 젊은 감시관. 맑고 큰 눈
    'W10': dict(
        rings=rings((.334, .319, .307, .280, .232, .166, .101), neck=.90), nose=.94, tip=.005,
        eye=eye(.185, .400, .190, .106, tilt=.030, iris=.0565, tall=1.16, wing=1.10, spikes=3, lower=3, lash=.0270, brow=(.094, .248, .522, .018, -.02), brow_w=.0112, fold=1),
        lip=dict(y=.151, w=.042, lift=.0030),
    ),
    # ── 사내 ──
    # 젊고 여윈 얼굴
    'M1': dict(
        rings=rings((.326, .308, .298, .277, .238, .178, .109), neck=1.20, box=.22), nose=1.14, wide=1.05, lips=.7, muzzle=.9,
        eye=eye(.168, .400, .164, .072, tilt=.035, iris=.0420, tall=1.18, base=BLADE, wing=.45, spikes=0, lower=0, crease=.9, lash=.0165, brow=(.068, .262, .476, .016, .07), brow_w=.0205, blunt=.7, fold=1),
        lip=dict(y=.146, w=.054, lift=.0014, bow=.0006),
    ),
    # 순한 중년. 눈꼬리가 처지고 볼이 꺼졌다
    'M2': dict(
        rings=rings((.326, .306, .292, .269, .234, .180, .113), neck=1.18, box=.24, long=.006), nose=1.26, wide=1.12, cheek=.2, lips=.6, bags=.4, muzzle=.9,
        eye=eye(.165, .399, .152, .062, tilt=-.045, droop=.05, iris=.0390, tall=1.18, base=BLADE, wing=.20, spikes=0, lower=0, crease=1.0, lash=.0145, brow=(.070, .254, .468, .012, -.06), brow_w=.0195, blunt=.55, fold=1),
        lip=dict(y=.144, w=.056, lift=-.0010, bow=.0005),
    ),
    # 턱이 각진 장사
    'M3': dict(
        rings=rings((.332, .318, .312, .298, .266, .212, .137), neck=1.42, box=.60, long=.004), nose=1.34, wide=1.25, chin=1.4, lips=.7,
        eye=eye(.166, .398, .154, .060, tilt=.055, iris=.0385, tall=1.18, base=BLADE, wing=.30, spikes=0, lower=0, lash=.0165, brow=(.058, .262, .463, .012, .13), brow_w=.0290, blunt=.9, fold=1),
        lip=dict(y=.143, w=.062, lift=-.0020, bow=.0005, line=1.1),
    ),
    # 칼날 같은 얼굴. 눈이 길고 턱선이 곧다
    'M4': dict(
        rings=rings((.324, .304, .292, .269, .228, .167, .101), neck=1.16, box=.18, long=.004), nose=1.30, tip=-.004, lips=.7, muzzle=.9,
        eye=eye(.168, .402, .174, .064, tilt=.070, iris=.0410, tall=1.18, base=BLADE, wing=.75, spikes=1, lower=0, lash=.0175, brow=(.062, .268, .474, .020, .15), brow_w=.0195, blunt=.6),
        lip=dict(y=.146, w=.051, lift=-.0004, bow=.0008),
    ),
    # 거친 사내. 광대가 넓고 눈썹이 짙다
    'M5': dict(
        rings=rings((.332, .318, .306, .283, .246, .191, .121), neck=1.28, box=.42), nose=1.30, tip=-.002, wide=1.30, cheek=1.2, lips=.75,
        eye=eye(.166, .398, .150, .060, tilt=.010, iris=.0385, tall=1.18, base=BLADE, wing=.20, spikes=0, lower=0, lash=.0155, brow=(.062, .254, .466, .006, .05), brow_w=.0270, blunt=.95, fold=1),
        lip=dict(y=.144, w=.060, lift=.0008, bow=.0004),
    ),
    # 둥글고 넉넉한 얼굴
    'M6': dict(
        rings=rings((.336, .330, .334, .322, .288, .226, .146), neck=1.36, box=.30), nose=1.12, tip=.004, wide=1.35, cheek=1.5, lips=.8,
        eye=eye(.170, .398, .140, .060, tilt=-.020, droop=.06, iris=.0385, tall=1.14, base=BLADE, wing=.15, spikes=0, lower=0, lash=.0140, brow=(.080, .244, .474, .018, -.06), brow_w=.0225, blunt=.5),
        lip=dict(y=.147, w=.057, lift=.0040, bow=.0005),
    ),
    # ── 아이 ──
    'K1': dict(
        rings=rings((.346, .344, .343, .324, .278, .204, .130), neck=.82), nose=.58, tip=.014, lips=.8, cheek=1.6, muzzle=.7,
        eye=eye(.188, .386, .186, .116, tilt=.010, iris=.0565, tall=1.14, wing=.65, spikes=1, lower=1, lash=.0245, brow=(.108, .230, .512, .014, -.05), brow_w=.0120),
        lip=dict(y=.151, w=.044, lift=.0040),
    ),
    'K2': dict(
        rings=rings((.346, .345, .347, .332, .288, .214, .138), neck=.84, box=.10), nose=.62, tip=.010, wide=1.1, lips=.7, cheek=1.7, muzzle=.7,
        eye=eye(.186, .386, .174, .104, tilt=-.015, droop=.05, iris=.0530, tall=1.14, wing=.35, spikes=0, lower=0, lash=.0215, brow=(.096, .236, .498, .008, -.02), brow_w=.0175, blunt=.6, fold=1),
        lip=dict(y=.151, w=.049, lift=.0032),
    ),
    'K3': dict(
        rings=rings((.344, .339, .333, .309, .257, .182, .112), neck=.82), nose=.60, tip=.012, lips=.8, cheek=1.3, muzzle=.7,
        eye=eye(.188, .388, .190, .110, tilt=.055, iris=.0555, tall=1.16, wing=.95, spikes=2, lower=1, lash=.0250, brow=(.100, .234, .506, .010, .09), brow_w=.0135, blunt=.3, fold=1),
        lip=dict(y=.151, w=.042, lift=.0032),
    ),
    'K4': dict(
        rings=rings((.344, .339, .335, .314, .267, .196, .122), neck=.84, box=.12), nose=.66, tip=.008, lips=.7, cheek=1.2, muzzle=.7,
        eye=eye(.186, .387, .176, .098, tilt=.045, iris=.0520, tall=1.14, wing=.45, spikes=0, lower=0, lash=.0215, brow=(.088, .242, .494, .010, .12), brow_w=.0195, blunt=.75, fold=1),
        lip=dict(y=.150, w=.050, lift=.0020),
    ),
    # ── 노인 ──
    # 웃는 상
    'O1': dict(
        rings=rings((.326, .308, .296, .278, .248, .200, .136), neck=1.08, sag=1, box=.18), nose=1.50, tip=-.006, wide=1.30, cheek=.8, lips=.5, bags=.8,
        eye=eye(.164, .399, .146, .054, tilt=-.060, droop=.10, iris=.0370, tall=1.14, base=BLADE, wing=.05, spikes=0, lower=0, crease=1.1, lash=.0120, brow=(.072, .240, .478, .014, -.14), brow_w=.0245, blunt=.4),
        lip=dict(y=.146, w=.058, lift=.0050, bow=.0004),
    ),
    # 야위고 깊은 얼굴
    'O2': dict(
        rings=rings((.324, .302, .282, .257, .226, .181, .119), neck=1.04, sag=1, box=.22, long=.010), nose=1.62, tip=-.008, wide=1.15, cheek=.1, lips=.45, bags=1.0,
        eye=eye(.163, .398, .148, .052, tilt=-.030, droop=.08, iris=.0370, tall=1.14, base=BLADE, wing=.05, spikes=0, lower=0, crease=1.2, lash=.0125, brow=(.062, .246, .468, .010, .02), brow_w=.0255, blunt=.45),
        lip=dict(y=.143, w=.055, lift=-.0022, bow=.0004),
    ),
    # 할머니. 볼이 처지고 둥글다
    'O3': dict(
        rings=rings((.328, .312, .304, .286, .252, .198, .131), neck=.96, sag=1), nose=1.05, tip=-.002, wide=1.20, cheek=1.2, lips=.6, bags=.6,
        eye=eye(.168, .399, .144, .058, tilt=-.060, droop=.10, iris=.0385, tall=1.16, wing=.05, spikes=0, lower=0, crease=1.0, lash=.0120, brow=(.084, .234, .492, .014, -.12), brow_w=.0125, blunt=.2),
        lip=dict(y=.146, w=.048, lift=.0014),
    ),
    # 할머니. 갸름하고 곱게 늙었다
    'O4': dict(
        rings=rings((.324, .304, .290, .267, .230, .177, .115), neck=.92, sag=1), nose=1.12, wide=1.05, cheek=.6, lips=.6, bags=.5,
        eye=eye(.169, .400, .152, .060, tilt=-.040, droop=.08, iris=.0395, tall=1.16, wing=.15, spikes=0, lower=0, crease=1.0, lash=.0130, brow=(.080, .240, .494, .018, -.08), brow_w=.0105, blunt=.1),
        lip=dict(y=.147, w=.050, lift=.0046),
    ),
}

FORM = dict(man=('M1', 'M2', 'M3', 'M4', 'M5', 'M6'), woman=tuple(f'W{i}' for i in range(1, 11)), kid=('K1', 'K2', 'K3', 'K4'), elder=('O1', 'O2', 'O3', 'O4'))
# 얼굴을 나누어 함께 빚는 네 묶음
GROUPS = dict(face1=FORM['woman'][:5], face2=FORM['woman'][5:], face3=FORM['man'], face4=FORM['kid'] + FORM['elder'])
# 모자와 깃과 그늘을 맞추는 본
STD = dict(man='M1', woman='W1', kid='K1', elder='O1')
ARGS = {k: {n: x for n, x in v.items() if n != 'spots'} for k, v in HEADS.items()}
SPOTS = {k: v.get('spots', []) for k, v in HEADS.items()}
