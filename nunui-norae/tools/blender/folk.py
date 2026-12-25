"""마을 사람과 감시관. 몸집 넷, 얼굴 스물넷, 머리와 모자와 소품을 따로 빚어 사람마다 골라 입힌다"""
import numpy as np
import bl
import folk_head
import paint
import sdf
from base import *
from cloth import *
from folk_wear import CPE, HAT, HR, IRS, LOW, LTH, MTL, SK, SSH, TOP, TRM, UND, WRP, fl, fleece, furs, outfit, tx
from form import TAIL, Form
from hair import BLADE, cap, lock, polar, scalp
from head import Head, under
from hero import alongW, chainW, nearW, ring
from layout import FOLK as R
from mats import *

_h = {}


def head_of(t):
    if t not in _h:
        _h[t] = Head(**folk_head.ARGS[t])
    return _h[t]


def neckW(sk):
    c, b, a = sk.id('chest'), sk.id('neck'), sk.id('head')

    def f(P):
        y, z = P[:, 1], P[:, 2]
        h = smooth(-.16, .04, y + clamp(z, 0, .2) * .5)
        n = smooth(-.42, -.22, y) * (1 - h)
        W = np.zeros((len(P), NB))
        W[:, a], W[:, b], W[:, c] = h, n, 1 - h - n
        return W
    return f


def put(m, s, f):
    A = np.concatenate(s.v['P'])
    s.morph = [(n, o, f.body(A[o:o + len(d)] + d) - f.body(A[o:o + len(d)])) for n, o, d in s.morph]
    for i in range(len(s.v['P'])):
        s.v['P'][i] = f.body(s.v['P'][i])
    return m.join(s)


def face(f, t):
    hd = head_of(t)
    s = Mesh()
    W = neckW(f.sk)
    uv = lambda P: R['face0'](*paint.face_uv(P))
    ln = lambda P: 1.0 - .75 * smooth(.10, .28, P[:, 2]) * smooth(.75, .6, P[:, 1]) * smooth(.30, .2, np.abs(P[:, 0])) * smooth(.02, .12, P[:, 1])
    hd.mesh(s, W, uv, FACE, step=(.046, .100), line=ln, slot=SK, nm=SKIN, end=CUT, tail=16 if LOD[0] == 1 else 7)
    n = len(s.v['P'])
    pic, mats = {k: R[k] for k in ('white', 'iris', 'lash', 'brow', 'rim', 'ink')}, dict(white=WHITE, rim=LASH, iris=IRIS, lash=LASH, brow=BROW)
    hd.eyes(s, W, pic, mats, slots=(0, HR))
    hd.mouth(s, W, pic, mats)
    hd.spots(s, W, pic, mats, folk_head.SPOTS[t])
    for i in range(n, len(s.v['P'])):
        if s.v['mat'][i][0] == IRIS:
            s.v['slot'][i][:] = IRS
    if LOD[0] > .4:
        hd.ears(s, W, lambda P: R['face0'](np.full(len(P), .030), np.full(len(P), .30)), SKIN, tris=300, slot=SK, size=1.0 if t[0] != 'O' else 1.12, y=hd.eye['iris'][1])
    return yoke(put(Mesh(), s, f), f, hd)


CUT = 14.3


def yoke(m, f, hd):
    """목에서 빗장뼈와 어깨로 이어지는 살갗 한 장. 턱 밑 고리에서 시작해 몸통 겉면에 부드럽게 눕는다"""
    tw, nw = f.tw(), neckW(f.sk)
    un = lambda P: (P - [0, f.CHIN, f.Z0]) / f.H
    nu, nv = 96, 60
    vs = np.linspace(0, 1, nv + 1)
    G = np.empty((nu + 1, nv + 1, 3))
    # 옷이 덮는 자리에서는 몸통보다 조금 안쪽에 둔다
    skin = lambda th, y: f.tor(np.array(th), np.array(y), -.0014 if LOD[0] > .4 else -.0060)
    for i in range(nu + 1):
        t = i / nu * 2 - 1
        k = np.array([-1.0 if t < 0 else 1.0, 1, 1])
        a = [f.body(hd.at(np.array(abs(t) * hd.nu), np.array(v * hd.rv))) * k for v in (CUT, 14.75, 15.2)]
        c = a[-1]
        zc = f.Z0 - .045 * f.H
        th = np.arctan2(c[0], c[2] - zc)
        q = .5 + .5 * np.cos(th)
        y1 = mix(1.345, 1.318, q)
        b = [skin(th, y) for y in (y1, mix(y1, 1.215, .45), 1.215)]
        # 목에서 어깨로 휘는 자리
        e = c + (b[0] - c) * [.36, .66, .36]
        G[i] = Path(np.array(a + [e] + b))(vs)

    def g(U, V):
        x, y = clamp(np.asarray(U, float)) * nu, clamp(np.asarray(V, float)) * nv
        i, j = np.minimum(x.astype(int), nu - 1), np.minimum(y.astype(int), nv - 1)
        p, q = (x - i)[..., None], (y - j)[..., None]
        return (G[i, j] * (1 - p) + G[i + 1, j] * p) * (1 - q) + (G[i, j + 1] * (1 - p) + G[i + 1, j + 1] * p) * q
    L = LOD[0] == 1
    P, N, T, Q = sheet(g, 32 if L else 14, np.linspace(0, 1, 17 if L else 7), period=True)
    U, V = Q[..., 0], Q[..., 1]
    fc = ((P - P[:, :1].mean((0, 1))) * N * [1, 0, 1]).sum() < 0
    N, T = (-N, T[:, ::-1]) if fc else (N, T)
    t = U * 2 - 1
    n0 = hd.at(np.abs(t) * hd.nu, np.full(t.shape, CUT * hd.rv), hd.N) * np.stack([np.where(t < 0, -1.0, 1.0), 1 + 0 * t, 1 + 0 * t], -1)
    N = unit(mix(n0, N, smooth(0, .14, V)[..., None]))
    q = un(P)
    k = smooth(.20, .55, V).reshape(-1, 1)
    W = nw(q.reshape(-1, 3)) * (1 - k) + tw(P.reshape(-1, 3)) * k
    m.add(P, T, R['face0'](.030 + 0 * U, .30 + 0 * U), W, SKIN, N, SK, ao=under(q), line=smooth(.03, -.05, q[..., 2]) * smooth(.45, .30, V))
    return m


def cyc(name):
    r, st = R[name], [0]

    def pick(w=.18, end=.98):
        a = (st[0] * .618) % 1 * (1 - w)
        st[0] += 1
        return lambda s, v: r(a + w * s, .02 + (end - .02) * v)
    return pick


HAIRLINE = Curve([(0, .755), (.55, .725), (.95, .66), (1.25, .56), (1.5, .50), (1.75, .44), (2.1, .26), (2.6, .115), (3.1416, .085)])
cloth_uv = lambda n, a=1.0, b=1.0: (lambda u, v: R[n](clamp(u * a), clamp(v * b)))
flat = lambda n: (lambda u, v: R[n](.5 + 0 * np.asarray(u), .5 + 0 * np.asarray(v)))


# 머리 부피. 띄운 높이에 두루 곱한다
VOL = .84


class Top:
    """머리에 얹는 것들. 머리 단위로 빚는다"""

    def __init__(self, f, t='M1'):
        self.f, self.sk, self.hd = f, f.sk, head_of(t)
        self.s = Mesh()
        self.h = {f.sk.id('head'): 1}
        self.A, self.B = cyc('hairA'), cyc('hairB')
        self.rng = np.random.default_rng(7)
        self.hat = False
        self.at = polar(self.hd)

    def on(self, x, y, o):
        p, n = self.hd.front(np.array([x]), np.array([y]))
        return (p + n * (o + .016 * smooth(.55, .85, np.array(y))))[0]

    def clump(self, q, w, W=None, n=14, k=8, uv=None, width=BLADE, th=.36, bend=.12, face=None, **o):
        """앞머리와 옆머리 한 뭉치. q 는 (앞에서 돌아간 각, 정수리에서 내려온 각, 띄움).
        face 를 주면 끝으로 갈수록 넓은 면이 그쪽을 바라본다"""
        if self.hat:
            # 모자 밑에 눌린 머리. 모자가 덮는 데까지는 머리통에 붙고 그 아래에서 부푼다
            q = [(a, max(e, 40 + i), min(o_ * VOL, float(np.interp(max(e, 40 + i) - np.interp(abs(a), [0, 55, 90], [58, 74, 94]), [-26, -4, 16], [-.030, .012, .095])))) for i, (a, e, o_) in enumerate(q)]
            th = min(th, .26)
        else:
            q = [(a, e, (min(o_, .062) if i == 0 and q[0][1] > 12 else o_) * VOL) for i, (a, e, o_) in enumerate(q)]
        P = np.array([self.at(*p) for p in q])
        if face is not None:
            t = smooth(.30, .85, np.linspace(0, 1, len(P))[:, None])
            o['up'] = unit(unit(P - [0, .50, -.05]) * (1 - t) + unit(np.asarray(face, float)) * t)
        lock(self.s, P, w, W or self.h, uv or self.A(.24), HAIR, slot=HR, n=n, k=k, width=width, th=th, bend=bend, cen=(0, .50, -.05), **{**dict(ridge=.04, soft=.78), **o})

    def both(self, q, w, **o):
        for k in (1, -1):
            self.clump([(k * a, e, o_) for a, e, o_ in q], w, **o)

    def flick(self, e=0.0):
        """귀 옆에서 바깥으로 삐치는 끝"""
        if self.hat:
            return
        # 관자놀이와 귀 옆에서 갈고리처럼 휘어 앞에서도 뒤에서도 머리 둘레가 갈라져 보인다
        for k, d in ((1, 0), (-1, 6)):
            F = (k * .42, .60, .66)
            self.clump([(k * 60, 20, .118), (k * 88, 46 + d, .186), (k * 100, 66 + d, .214), (k * 107, 80 + d + e, .272), (k * 113, 84 + d + e, .400)], .074, n=12, k=6, th=.40, face=F)
            self.clump([(k * 72, 46 + d, .108), (k * 97, 74 + d, .184), (k * 107, 95 + d, .208), (k * 113, 109 + d + e, .256), (k * 118, 114 + d + e, .372)], .068, n=12, k=6, th=.40, face=F)

    def hem(self, az, e1=70, w=.082):
        """앞머리 뒤로 이마 금을 가리는 짧은 속머리"""
        if self.hat:
            return
        for i, a in enumerate(az):
            d = (4, -3, 5, -4, 2, -5)[i % 6]
            e = e1 + (4, -3, 1, 5, -2, 3)[i % 6]
            self.clump([(a * .55, 20, .084), (a * .86, 42, .104), (a, 58, .092), (a + d, e, .050)], w, uv=self.A(.20, .46), n=9, k=6, th=.26, back=.1, ao=(.45, .80), line=.7, width=[(0, .9), (.4, 1), (.72, .74), (.9, .36), (1, .02)])

    def lk(self, pts, w, W=None, uv=None, **o):
        lock(self.s, pts, w, W or self.h, uv or self.B(.2), HAIR, slot=HR, **{**dict(ridge=.05, soft=0 if 'up' in o else .5), **o})

    def scalp(self, tie, off=.100, line=HAIRLINE, **o):
        scalp(self.s, self.hd, tie, self.h, lambda u, v: R['hairA'](u, .04 + .42 * v), HAIR, line, cols=72, rows=11, off=off * VOL, slot=HR, **o)

    def tail_w(self, start=0.0):
        hd, b = self.sk.id('head'), self.f.tail
        return lambda P, v: chainW(P, v, hd, b, start)

    def nape(self):
        for k in (1, -1):
            self.lk([[k * .30, .42, -.20], [k * .325, .27, -.225], [k * .318, .13, -.236], [k * .345, .03, -.236], [k * .415, -.010, -.226]], .052, th=.4, n=10, k=6)
            self.lk([[k * .16, .26, -.32], [k * .175, .13, -.306], [k * .165, .025, -.296], [k * .195, -.045, -.292], [k * .262, -.070, -.286]], .048, th=.4, n=10, k=6)

    def burns(self, y=0, w=.082):
        """귀를 덮고 볼 옆으로 흐르는 머리"""
        self.both([(60, 26, .060), (80, 60, .122), (87, 92, .132), (80, 114 + y, .116), (66, 134 + y, .072)], w, n=12)

    # ── 앞머리 ──
    def sweep(self):
        """한쪽 가르마에서 크게 넘긴 앞머리"""
        c = self.clump
        self.hem((-62, -42, -20, 4, 24, 46, 66))
        self.flick()
        self.both([(28, 4, .106), (74, 40, .140), (88, 70, .150), (85, 102, .138), (70, 131, .085)], .112)
        c([(20, 8, .104), (50, 34, .138), (63, 60, .146), (66, 87, .130), (56, 111, .078)], .102)
        c([(2, 8, .104), (-36, 36, .142), (-58, 62, .148), (-64, 89, .132), (-55, 115, .078)], .106)
        c([(17, 9, .102), (27, 32, .136), (37, 57, .142), (42, 78, .122), (35, 97, .074)], .094)
        c([(9, 9, .102), (-11, 34, .142), (-29, 60, .148), (-38, 83, .124), (-34, 106, .074)], .106)
        c([(14, 9, .070), (9, 32, .140), (0, 58, .146), (-7, 81, .120), (-5, 101, .070)], .092)
        c([(12, 18, .118), (13, 48, .166), (14, 70, .148), (8, 90, .096)], .032, n=9, k=6, th=.5)
        c([(-18, 34, .130), (-46, 62, .172), (-55, 86, .150), (-49, 103, .100)], .036, n=9, k=6, th=.5)

    def part(self):
        """가운데 가르마"""
        c = self.clump
        self.hem((-64, -42, -20, 0, 20, 42, 64))
        self.flick(4)
        self.both([(24, 4, .106), (71, 40, .140), (87, 70, .150), (85, 102, .138), (70, 132, .085)], .112)
        self.both([(11, 8, .104), (40, 36, .140), (57, 62, .148), (64, 91, .130), (55, 117, .078)], .106)
        self.both([(3, 9, .102), (10, 32, .140), (24, 59, .146), (36, 84, .122), (36, 108, .074)], .104)
        c([(5, 18, .115), (9, 46, .164), (17, 69, .146), (13, 89, .094)], .034, n=9, k=6, th=.5)
        c([(-5, 20, .115), (-15, 50, .166), (-20, 73, .148), (-29, 94, .096)], .034, n=9, k=6, th=.5)

    def full(self):
        """눈썹까지 내린 앞머리"""
        c = self.clump
        self.hem((-56, -36, -12, 8, 32, 56), 74)
        self.flick(4)
        self.both([(26, 4, .106), (71, 40, .140), (86, 70, .150), (84, 100, .138), (68, 127, .085)], .110)
        self.both([(16, 8, .104), (40, 34, .140), (47, 60, .146), (50, 86, .126), (43, 107, .078)], .100)
        c([(-8, 9, .102), (-19, 32, .140), (-26, 58, .146), (-28, 79, .120), (-34, 96, .076)], .098)
        c([(8, 9, .102), (17, 32, .140), (23, 58, .146), (22, 78, .120), (16, 94, .076)], .098)
        c([(0, 9, .070), (-1, 32, .144), (-3, 58, .150), (-7, 78, .122), (-4, 93, .074)], .094)
        c([(12, 20, .115), (31, 50, .166), (36, 72, .150), (33, 92, .100)], .032, n=9, k=6, th=.5)
        c([(-4, 20, .115), (-13, 50, .168), (-17, 71, .150), (-13, 88, .100)], .030, n=9, k=6, th=.5)

    def curtain(self):
        """가운데에서 갈라 볼을 따라 턱까지 길게 휘어 내린 앞머리. 이마가 드러난다"""
        c = self.clump
        self.hem((-66, -50, -34, -14, 14, 32, 48, 64), 60)
        self.flick(4)
        self.both([(24, 4, .106), (71, 40, .140), (87, 70, .150), (85, 102, .138), (72, 134, .085)], .112)
        for k, d in ((1, 0), (-1, 4)):
            c([(k * 14, 8, .100), (k * 38, 31, .144), (k * 57, 57, .158), (k * 66, 84, .150), (k * 65, 111 + d, .122), (k * 52, 137 + d, .070)], .100, n=16)
            c([(k * 5, 8, .102), (k * 17, 32, .148), (k * 37, 57, .166), (k * 52, 80, .158), (k * 58, 104 + d, .128), (k * 50, 128 + d, .074)], .100, n=16)
            c([(k * 3, 10, .100), (k * 7, 33, .146), (k * 20, 55, .160), (k * 37, 75, .148), (k * 47, 93 + d, .116), (k * 47, 109 + d, .080)], .074, n=14)
        c([(0, 10, .090), (0, 36, .128), (1, 54, .126), (4, 66, .080)], .066, n=9, k=6)
        c([(3, 16, .116), (6, 41, .176), (15, 61, .176), (29, 79, .142), (35, 96, .098)], .028, n=11, k=6, th=.5)
        c([(-3, 16, .116), (-5, 42, .176), (-12, 64, .170), (-23, 85, .132), (-26, 104, .086)], .032, n=11, k=6, th=.5)

    def tuft(self):
        """바람에 한쪽으로 쏠린 짧고 삐죽한 앞머리"""
        c = self.clump
        self.hem((-62, -42, -20, 4, 24, 46, 66), 66)
        self.flick()
        self.both([(28, 4, .106), (74, 40, .140), (88, 70, .150), (85, 102, .138), (70, 129, .085)], .110)
        c([(-18, 8, .104), (-47, 34, .140), (-62, 60, .146), (-66, 86, .128), (-58, 110, .078)], .098)
        c([(-13, 8, .104), (-33, 33, .144), (-45, 58, .152), (-46, 80, .132), (-35, 99, .084)], .086)
        c([(-7, 8, .104), (-15, 33, .148), (-21, 57, .158), (-17, 76, .136), (-3, 91, .092)], .086)
        c([(0, 8, .104), (5, 33, .150), (7, 56, .162), (15, 74, .140), (30, 87, .098)], .086)
        c([(7, 8, .104), (24, 33, .146), (33, 57, .158), (43, 77, .138), (56, 91, .098)], .086)
        c([(13, 8, .104), (43, 35, .140), (58, 60, .148), (65, 84, .130), (64, 106, .082)], .092)
        c([(-10, 18, .118), (-25, 45, .176), (-31, 67, .166), (-24, 86, .112)], .030, n=9, k=6, th=.5)
        c([(5, 20, .120), (14, 47, .180), (24, 66, .170), (39, 79, .124)], .030, n=9, k=6, th=.5)

    def veil(self):
        """한쪽 눈가를 가리는 긴 옆머리"""
        c = self.clump
        self.hem((-62, -42, -20, 4, 24, 46, 66))
        self.flick()
        self.both([(28, 4, .106), (74, 40, .140), (88, 70, .150), (85, 102, .138), (70, 133, .085)], .112)
        c([(26, 8, .104), (55, 36, .138), (67, 62, .146), (71, 90, .130), (62, 121, .078)], .098)
        c([(24, 10, .102), (40, 34, .138), (50, 58, .144), (52, 82, .122), (45, 103, .074)], .070)
        c([(20, 8, .104), (-14, 33, .146), (-42, 58, .160), (-56, 86, .152), (-55, 116, .118), (-41, 142, .066)], .110, n=16)
        c([(19, 9, .102), (0, 31, .148), (-23, 54, .164), (-38, 80, .154), (-41, 107, .118), (-31, 129, .070)], .086, n=15)
        c([(20, 9, .100), (11, 31, .146), (-7, 54, .156), (-19, 77, .130), (-23, 97, .076)], .072)
        c([(21, 16, .118), (17, 42, .176), (2, 63, .172), (-10, 84, .110)], .030, n=9, k=6, th=.5)

    def blunt(self):
        """눈썹 위에서 가지런히 자른 앞머리와 볼 길이로 자른 옆머리"""
        c = self.clump
        W = [(0, .55), (.20, .92), (.45, 1.0), (.80, 1.0), (.975, .97), (1, .74)]
        self.hem((-56, -36, -12, 8, 32, 56), 74)
        self.both([(26, 4, .106), (71, 40, .140), (86, 70, .150), (85, 100, .138), (74, 131, .085)], .110)
        self.both([(34, 8, .100), (56, 36, .142), (62, 62, .152), (62, 92, .142), (59, 124, .100)], .070, width=W, n=15)
        for a, e, w in ((-46, 91.5, .070), (-31, 93, .076), (-14, 93.6, .084), (4, 93.2, .080), (20, 94, .072), (33.5, 92.6, .068), (47, 91.2, .066)):
            c([(a * .34, 9, .100), (a * .84, 33, .142), (a, 58, .150), (a * 1.03, 78, .128), (a * 1.02, e, .092)], w, width=W, n=13)
        c([(-6, 20, .115), (-21, 50, .172), (-24, 71, .158), (-19, 88, .118)], .024, n=9, k=6, th=.5)
        c([(8, 20, .115), (20, 50, .172), (22, 72, .158), (24, 90, .118)], .022, n=9, k=6, th=.5)

    def loose(self):
        """넘긴 머리에서 흘러내린 몇 가닥"""
        c = self.clump
        self.burns()
        c([(9, 40, .070), (20, 62, .122), (34, 84, .112), (34, 107, .068)], .056)
        c([(-7, 40, .070), (-19, 62, .126), (-37, 85, .118), (-39, 111, .070)], .064)
        c([(2, 40, .074), (0, 60, .122), (9, 78, .104), (15, 91, .070)], .028, n=9, k=6, th=.5)

    def slick(self):
        """이마를 드러내고 뒤로 크게 넘긴 머리. 앞선에서 솟았다가 정수리 쪽으로 눕고 몇 가닥만 흘러내린다"""
        W = [(0, .16), (.07, .56), (.18, .92), (.38, 1.0), (.64, .90), (.85, .55), (1, .05)]

        def c(q, w, **o):
            self.clump(q, w, **{**dict(width=W, back=.5, bend=.16, th=.34, ao=(.62, 1.0)), **o})
        # 관자놀이와 귀 위에서 뒤로 누운 머리
        for k, d in ((1, 0), (-1, 3)):
            c([(k * 84, 80 + d, .040), (k * 97, 74 + d, .092), (k * 116, 68, .112), (k * 142, 54, .100), (k * 160, 44, .066)], .098)
            c([(k * 66, 78, .026), (k * 74, 66, .104), (k * 96, 52, .136), (k * 130, 40, .122), (k * 156, 32, .076)], .104)
            c([(k * 51, 68, .024), (k * 55, 56, .116), (k * 68, 40, .150), (k * 102, 26, .138), (k * 146, 22, .080)], .104)
        # 이마 앞선에서 솟아 넘어가는 머리
        for a, b, h in ((36, 30, .150), (19, 13, .162), (-34, -29, .152), (-17, -12, .158), (2, 1, .150)):
            c([(a, 61 if a in (2, 36, -34) else 57, .020), (a * .99, 50, h * .82), (mix(a, b, .5), 34, h), (b, 14, h * .92), (b * .5, 356 if abs(a) > 30 else 350, .086)], .094)
        # 흘러내린 가닥
        c = self.clump
        self.both([(66, 76, .050), (78, 90, .084), (81, 106, .080), (76, 120, .046)], .052, n=10, k=6)
        c([(14, 52, .100), (23, 63, .150), (36, 80, .130), (39, 101, .066)], .040, n=11, k=6, th=.46)
        c([(-9, 52, .100), (-20, 62, .156), (-37, 80, .138), (-43, 106, .070)], .048, n=11, k=6, th=.46)
        c([(8, 50, .100), (6, 62, .150), (13, 76, .116), (19, 88, .076)], .022, n=9, k=5, th=.5)

    def comb(self):
        """가르마를 타서 귀 위로 곱게 빗어 넘긴 머리. 뒤에서 쪽으로 모인다"""
        W = [(0, .22), (.10, .70), (.30, 1.0), (.62, .96), (.86, .66), (1, .20)]
        for k, d in ((1, 0), (-1, 4)):
            def c(q, w, **o):
                self.clump([(k * a + 5, e, h) for a, e, h in q], w, **{**dict(width=W, back=.5, bend=.20, th=.30, ao=(.66, 1.0), n=15), **o})
            c([(8, 350, .080), (70, 22, .126), (112, 50, .128), (140, 72, .108), (158, 90, .070)], .120)
            c([(3, 6, .084), (42, 33, .134), (74, 58, .140), (106, 78, .122), (140, 96, .074)], .118)
            c([(2, 24, .080), (24, 46, .124), (50, 65, .140), (80, 85, .130), (116, 102, .076)], .106)
            c([(1, 42, .064), (17, 57, .098), (39, 72, .118), (64, 90 + d, .112), (96, 110, .066)], .078)
            # 귀 앞에 흘러내린 한 올
            self.clump([(k * 58, 78, .080), (k * 70, 92, .108), (k * 74, 110, .098), (k * 68, 126 + d, .056)], .030, n=10, k=5, th=.46)

    def guan(self):
        """상투를 감싼 금관. 앞에 붉은 구슬을 박고 비녀를 가로질렀다"""
        s, me = self.s, fl('metal')
        ax = unit(np.array([0, .97, -.24]))
        c = np.array([0, 1.100, -.165])
        x = np.array([1.0, 0, 0])
        f = unit(np.cross(x, ax))
        lathe(s, c, ax, [(.066, -.04), (.072, .06), (.094, .120), (.098, .165), (.078, .215), (.040, .240), (0, .246)], self.h, lambda u, v: R['hairA'](u, .1 + .6 * v), HAIR, 12, slot=HR)
        for i in range(4):
            a = i / 4 * 2 * PI + .5
            d, e = f * np.cos(a) + x * np.sin(a), f * np.cos(a + 1.1) + x * np.sin(a + 1.1)
            self.lk([c + d * .060 + ax * .100, c + d * .094 + ax * .150, c + (d * .082 + e * .040) + ax * .215, c + (d * .02 + e * .050) + ax * .262], .062, up=[d, d, d + ax, ax], th=.42, n=9, k=6, ao=(.6, 1))
        lathe(s, c, ax, [(.090, -.050), (.130, -.046), (.136, -.026), (.122, -.014), (.120, .036), (.132, .046), (.126, .060), (.090, .058)], self.h, me, METAL, 18, slot=MTL)
        for i in range(6):
            a = i / 6 * 2 * PI
            d = f * np.cos(a) + x * np.sin(a)
            L, w = (.215, .066) if i == 0 else (.150, .058) if i in (1, 5) else (.115, .056)
            p = c + d * .118 + ax * .030
            lock(s, [p, p + d * .026 + ax * L * .45, p + d * .034 + ax * L * .80, p + d * .014 + ax * L], w, self.h, me, METAL, th=.18, n=8, k=4, back=1.0, up=d, ridge=0, width=[(0, .80), (.32, 1), (.70, .62), (1, .03)], slot=MTL, ao=(.9, 1))
        lathe(s, c + f * .150 + ax * .078, f, [(0, -.012), (.030, -.008), (.035, .006), (.024, .020), (0, .025)], self.h, me, METAL, 12, slot=TRM)
        q = c + ax * .118
        cord(s, [q - x * .270, q + x * .270], .0120, self.h, me, METAL, sides=6, n=2, slot=MTL)
        for k in (1, -1):
            lathe(s, q + x * k * .262, x * k, [(0, 0), (.020, .003), (.027, .018), (.018, .036), (.008, .044), (0, .062)], self.h, me, METAL, 9, slot=MTL)

    def locks(self):
        """귀 앞으로 길게 내린 옆머리"""
        for k, d in ((1, 0), (-1, .05)):
            self.lk([[k * .250, .930, .130], [k * .366, .760, .190], [k * .404, .560, .185], [k * .428, .330, .180], [k * .392, .080, .205], [k * .350, -.150 - d, .190]], .068, th=.40, width=[(0, .10), (.16, .40), (.36, .92), (.52, 1), (.74, .78), (.89, .42), (1, .02)], n=15, bend=.10)

    # ── 뒷머리 ──
    def knot(self):
        """상투"""
        s = self.s
        self.scalp((0, 1.08, -.20))
        ax = unit(np.array([0, .90, -.42]))
        c = np.array([0, 1.075, -.215])
        x, z = np.array([1.0, 0, 0]), np.cross(ax, [1.0, 0, 0])
        lathe(s, c, ax, [(.060, -.03), (.066, .02), (.112, .055), (.128, .105), (.108, .160), (.055, .190), (0, .197)], self.h, lambda u, v: R['hairA'](u, .1 + .6 * v), HAIR, 12, slot=HR)
        for i in range(6):
            a = i / 6 * 2 * PI + .3
            d = x * np.cos(a) + z * np.sin(a)
            e = x * np.cos(a + 1.1) + z * np.sin(a + 1.1)
            self.lk([c + d * .062 + ax * .012, c + d * .135 + ax * .070, c + (d * .118 + e * .045) + ax * .150, c + (d * .02 + e * .065) + ax * .212], .078, up=[d, d, d + ax, ax], th=.42, n=9, k=6, ao=(.6, 1))
        for r, h in ((.076, .012), (.080, .034)):
            ring(s, c + ax * h, ax, r, .015, self.h, flat('plain'), CLOTH, nu=16, nv=6)
        self.tint(TRM, 2)
        cord(s, [c + ax * .085 + x * -.225, c + ax * .085 + x * .225], .0125, self.h, cloth_uv('wood'), CLOTH, sides=6, n=2)
        self.nape()

    def tint(self, slot, n):
        for i in range(1, n + 1):
            self.s.v['slot'][-i][:] = slot

    def horse(self, long_=1.0):
        """말총머리"""
        self.scalp((0, .82, -.45))
        core = Path([[0, .815, -.440], [0, .870, -.560], [0, .800, -.665], [0, .550, -.690], [0, .200, -.665], [0, -.150, -.620], [0, -.500, -.560]])
        along = alongW(core, TAIL, self.sk.id('head'), self.f.tail)
        rng = np.random.default_rng(5)
        tiers = [(5, .106, .092, .16, .22, (.98, .76, .92, .70, .86)), (4, .042, .084, .10, .14, (1.0, .86, .94, .78)), (4, .166, .050, .12, .10, (.60, .78, .52, .70))]
        for ti, (n, r, w, hook, bend, lens) in enumerate(tiers):
            for i in range(n):
                a = 2 * PI * (i + (.30, .5, .7)[ti]) / n + rng.normal() * .08
                l = lens[i]
                t = np.linspace(0, l * long_, 11)
                q0, tn = core(clamp(t)), core.tan(clamp(t))
                e1 = np.tile([1.0, 0, 0], (11, 1))
                e2 = unit(np.cross(tn, e1))
                v = np.linspace(0, 1, 11)
                fan = Curve([(0, .20), (.10, .76), (.28, 1.16), (.52, 1.10), (.78, .82), (1.0, .76)] if ti < 2 else [(0, .12), (.14, .46), (.34, .86), (.52, .98), (1.0, .90)])(v) * r
                d = e1 * np.cos(a) + e2 * np.sin(a)
                hk = hook * smooth(.62, 1.0, v) ** 1.8 * (1 if (i + ti) % 3 or ti == 2 else -.55)
                q = q0 + e1 * (np.cos(a) * fan * 1.10 + .034 * np.sin(v * 5.6 + ti + i * 1.3) * smooth(.2, .85, v))[:, None] + e2 * (np.sin(a) * fan * .92)[:, None] + d * [1, 0, 1] * hk[:, None]
                q[:, 1] += .40 * np.abs(hk)
                self.lk(q, w, lambda P, v, l=l * long_: along(v * l), uv=self.B(.22, .98 * min(1, .12 + l)), th=.40 if ti < 2 else .30, bend=bend, up=d + np.array([0, .10, -.10]), n=15 if ti < 2 else 11, k=6 if ti < 2 else 5, width=[(0, .40), (.09, .78), (.28, 1.0), (.56, .96), (.78, .66), (.91, .34), (1, .02)])
        for v, r in ((.012, .068), (.050, .074)):
            ring(self.s, core(np.array([v]))[0], core.tan(np.array([v + .02]))[0], r, .022, self.h, flat('plain'), CLOTH, nu=16, nv=6)
        self.tint(TRM, 2)
        self.nape()

    def bun(self):
        """쪽 찐 머리"""
        s = self.s
        self.scalp((0, .58, -.48), rise=.014)
        c, ax = np.array([0, .575, -.455]), unit(np.array([0, .10, -1.0]))
        x, z = np.array([1.0, 0, 0]), np.array([0, 1.0, .10])
        lathe(s, c, ax, [(.090, -.04), (.100, .01), (.150, .045), (.158, .095), (.125, .150), (.060, .178), (0, .184)], self.h, lambda u, v: R['hairA'](u, .1 + .6 * v), HAIR, 14, slot=HR)
        for i in range(6):
            a = i / 6 * 2 * PI
            d = x * np.cos(a) + z * np.sin(a)
            e = x * np.cos(a + 1.2) + z * np.sin(a + 1.2)
            self.lk([c + d * .080 + ax * .005, c + d * .165 + ax * .055, c + d * .135 + e * .070 + ax * .135, c + d * .015 + e * .075 + ax * .198], .092, up=[d, d, d + ax, ax], th=.40, n=9, k=6, ao=(.6, 1))
        p0, p1 = c + ax * .075 + np.array([-.285, .10, 0]), c + ax * .075 + np.array([.300, -.03, 0])
        cord(s, [p0, p1], .0135, self.h, cloth_uv('wood'), CLOTH, sides=6, n=2)
        lathe(s, p0, unit(p0 - p1), [(.0, -.01), (.026, .0), (.034, .02), (.022, .044), (0, .05)], self.h, fl('metal'), METAL, 9, slot=MTL)
        self.nape()

    def braid(self):
        """땋은 머리"""
        s = self.s
        self.scalp((0, .30, -.44))
        core = Path([[0, .36, -.440], [0, .20, -.520], [0, -.06, -.555], [0, -.36, -.550], [0, -.68, -.520]])
        W0 = self.tail_w(0)
        L = 1.0
        n = 9
        for i in range(n):
            t0 = i / n * .90
            k = 1 if i % 2 else -1
            w = Curve([(0, .088), (.35, .092), (1, .058)])(t0)
            c0, c1, c2 = core(np.array([t0, t0 + .06, t0 + .19]))
            q = [c0 + [k * w * .35, .01, .02], c0 * .5 + c1 * .5 + [k * w * 1.02, 0, -.030], c1 * .4 + c2 * .6 + [k * w * .40, 0, -.055], c2 + [-k * w * .30, 0, -.020]]
            self.lk(q, w * .92, lambda P, v, t0=t0: W0(P, clamp(t0 + v * .19)), up=[[k * .8, 0, -.4], [k * .7, 0, -.7], [0, 0, -1], [0, 0, -1]], th=.62, n=8, k=6, width=[(0, .5), (.3, 1), (.65, .95), (1, .30)], ao=(.6, 1))
        e = core(np.array([.92]))[0]
        We = lambda *_: W0(np.zeros((1, 3)), np.array([.94]))
        for h, r in ((0, .052), (.030, .054), (.060, .050)):
            ring(s, e + [0, -h, 0], [0, -1, .08], r, .016, We(), flat('plain'), CLOTH, nu=14, nv=5)
        self.tint(TRM, 3)
        for a in range(5):
            d = np.array([np.cos(a * 1.2566), 0, np.sin(a * 1.2566)])
            self.lk([e + [0, -.05, 0], e + d * .045 + [0, -.13, 0], e + d * .05 + [0, -.22, 0], e + d * .02 + [0, -.31, .01]], .042, lambda P, v: W0(P, np.full(len(P), .98)), up=d, th=.45, n=7, k=5)
        self.nape()

    def crop(self):
        """짧고 삐죽한 머리"""
        self.scalp((0, 1.04, -.14), off=.075, rise=.006)
        c = np.array([0, 1.055, -.13])
        hd = self.hd
        from hair import skullf
        cen = np.array([0, .50, -.05])
        sk = skullf(hd, cen)
        rng = np.random.default_rng(11)

        def row(n, a0, a1, th0, th1, w, off, flick):
            for i in range(n):
                a = mix(a0, a1, (i + .5) / n) + rng.normal() * .05
                d = lambda t: np.array([np.sin(a) * np.sin(t), np.cos(t), np.cos(a) * np.sin(t)])
                t0 = th0 * .35
                ts = [t0, mix(t0, th1, .42), mix(t0, th1, .76), th1 + rng.normal() * .05]
                q = [sk(d(t)[None])[0] + d(t) * o for t, o in zip(ts, (.010, off * 1.05, off * 1.2, off * .90 + flick))]
                self.lk(q, w * (1 + rng.normal() * .08), uv=self.A(.18), th=.40, n=8, k=6, cen=cen)
        row(7, 1.15, 2 * PI - 1.15, .55, 1.50, .160, .108, .026)
        row(8, 1.55, 2 * PI - 1.55, 2.2, 2.12, .128, .074, .070)
        self.lk([c + [.02, .02, .05], c + [.03, .10, .08], c + [.09, .13, .12], c + [.15, .09, .15]], .034, th=.5, n=7, k=5)

    def half(self):
        """윗머리만 틀어 올리고 뒤는 푼 머리. 두툼한 목깃을 넘어 등으로 흐른다"""
        self.long(True)

    def long(self, over=False):
        """풀어 내린 머리. 짙은 속머리 위로 길이가 다른 굵은 가닥이 겹치고, 끝은 저마다 다른 쪽으로 휜다"""
        self.scalp((0, 1.03, -.17), off=.095, rise=.012, ridges=24)
        W = nearW(TAIL, self.sk.id('head'), self.f.tail)

        def fall(a, y1, w, o=0.0, side=0.0, hook=.08, top=1.02, **k):
            """뒤통수를 타고 내려와 목에서 모였다가 등에서 퍼지는 한 가닥. a 는 뒤에서 돌아간 각"""
            a = np.deg2rad(a)
            x, z = np.sin(a), -np.cos(a)
            r = .150 if top > .9 else .40
            low = lambda t: mix(-.02, y1, t)
            up = lambda v: v if over else 0
            q = [[x * r, top, -.17 + z * r], [x * (.452 + o), .70, -.06 + z * (.462 + o)], [x * (.458 + o), .34, -.09 + z * (.470 + o)], [x * (.400 + o), -.02 + up(.05), -.18 + z * (.400 + o) - up(.140)],
                 [x * (.350 + o) + side * hook * .20, low(.48 - up(.14)), -.42 + z * (.135 + o) - up(.275)], [x * (.345 + o) + side * hook * .55, low(.82), -.485 + z * (.120 + o) - up(.215)], [x * (.345 + o) + side * hook * 1.9, low(1.0), -.515 + z * (.130 + o) - up(.130)]]
            self.lk(q, w, W, up=[[x, .6, z], [x, .1, z], [x, 0, z], [x * .8, 0, z - .2], [x * .4, 0, -1], [x * .3, 0, -1]], **{**dict(n=18, k=7, th=.30, bend=.15, ridge=.05, soft=.6, width=[(0, .42), (.14, .86), (.34, 1), (.60, .96), (.78, .72), (.91, .36), (1, .02)]), **k})
        # 속머리: 겉 가닥 사이로 비치는 짙은 바닥
        wide = lambda a: over and abs(a) > 56
        for i, a in enumerate((-66, -40, -13, 13, 40, 66)):
            if wide(a):
                continue
            fall(a, (-.56, -.74, -.70, -.76, -.70, -.60)[i], .150, -.040, hook=0, n=13, k=5, uv=self.A(.20, .50), ao=(.45, .70), line=.6)
        # 겉머리
        for i, a in enumerate((-80, -53, -27, 1, 28, 54, 81)):
            if wide(a):
                continue
            fall(a, (-.66, -1.02, -.80, -1.12, -.88, -.96, -.60)[i], (.122, .140, .126, .148, .130, .138, .120)[i], (-.024, .024, .008, .034, .010, .022, -.024)[i], (-1, -1, 1, -1, -1, 1, 1)[i], (.10, .11, .08, .09, .07, .12, .10)[i])
        # 겉을 덮는 짧은 층
        for a, y1, w, side, hook in ((-68, -.34, .098, -1, .12), (-38, -.52, .092, -1, .09), (-12, -.62, .088, 1, .07), (15, -.50, .090, -1, .07), (42, -.58, .094, 1, .10), (70, -.30, .098, 1, .12)):
            if wide(a):
                continue
            fall(a, y1, w, .062, side, hook, n=15, k=6)
        # 귀 뒤에서 바깥으로 삐친 끝
        for k, d in ((1, 0), (-1, -.05)):
            self.lk([[k * .28, .84, -.16], [k * .455, .62, -.17], [k * .462, .34, -.20], [k * .450, .06 + d, -.225], [k * .500, -.10 + d, -.250], [k * .625, -.165 + d, -.260]], .082, W, th=.36, n=13, k=6, soft=.5, width=[(0, .5), (.2, .95), (.5, 1), (.74, .72), (.9, .36), (1, .02)], up=[[k, .4, -.3], [k, 0, -.5], [k * .5, 0, -1], [0, .2, -1]])
        self.locks()

    def under(self):
        """모자 밑으로 보이는 머리"""
        self.scalp((0, 1.02, -.24), off=.030, rise=.010, start=.012)
        # 모자와 쓰개 안은 늘 그늘이다
        self.s.v['ao'][-1][:] *= .42
        self.hat = True
        # 모자 아래로 흘러 목덜미에서 저마다 다르게 끝나는 뒷머리
        for a, e, o in ((-47, 143, .050), (-15, 150, .060), (13, 146, .052), (43, 149, .062)):
            self.clump([(180 + a * .80, 58, .06), (180 + a * .90, 88, .07), (180 + a * 1.0, 112, .075), (180 + a * 1.06, 131, .062), (180 + a * 1.18, e, o)], .125, n=10, k=6, uv=self.B(.2))
        self.both([(64, 60, .100), (80, 88, .120), (86, 106, .128), (80, 124, .110), (68, 140, .070)], .082, n=12)
        self.nape()
        for k in (1, -1):
            # 끝은 깃 위에서 끝난다. 더 길면 깃 안쪽을 뚫고 목 옆으로 비친다
            self.lk([[k * .235, .40, -.300], [k * .245, .20, -.300], [k * .212, .05, -.292], [k * .196, -.055, -.284]], .062, th=.4, n=8, k=6)

    # ── 모자 ──
    def wrap(self):
        """두건"""
        s, hd = self.s, self.hd
        ln = Curve([(0, .700), (.6, .690), (1.1, .610), (1.5, .520), (2.0, .400), (2.6, .300), (3.1416, .290)])
        o = lambda ph, t: .088 + .020 * np.abs(np.sin(ph * 5 + .6)) * smooth(0, .2, t) * smooth(1, .85, t) + .014 * smooth(.7, 1, t) + .035 * smooth(.45, 0, t)
        P, n = cap(s, hd, (0, .46, -.46), o, self.h, cloth_uv('hat'), CLOTH, ln, cols=56, rows=10, slot=HAT, ao=lambda ph: .74 + .26 * np.abs(np.sin(ph * 5 + .6)))
        e = P[:, -1]
        k = max(1, (len(e) - 1) // 18)
        # 접어 올린 이마 띠
        strap(s, e[::k] + n[::k, -1] * .012 + [0, .030, 0], n[::k, -1], .085, self.h, cloth_uv('hat', 1, .3), CLOTH, .020, n=30, closed=True, slot=HAT)
        c = np.array([0, .40, -.545])
        lathe(s, c + [0, 0, .05], [0, -.1, -1], [(.030, -.02), (.062, .010), (.070, .045), (.045, .080), (0, .090)], self.h, flat('hat'), CLOTH, 10, slot=HAT, squash=.8)
        W = self.tail_w(.0)
        for x, L in ((-1, .46), (1, .36)):
            f = lambda U, V, x=x, L=L: c + np.stack([x * (.02 + .06 * V) + (U - .5) * mix(.05, .115, V), -L * V, -.035 - .045 * np.sin(V * 2.4) + .012 * np.sin(U * 5 + x) * V], -1)
            shell(s, f, 3, 5, lambda U, V: W(np.zeros((U.size, 3)), V.ravel() * .35), cloth_uv('hat', .3, .6), cloth_uv('hat', .3, .6), CLOTH, CLOTH, .012, HAT, HAT, face=[0, 0, -1])

    def hood(self):
        """쓰개. 몸집마다 어깨에 맞춰 드리운다"""
        s, sk, f = self.s, self.sk, self.f
        a = sk.at('armR')
        k = f.c['limb']
        sx = (a[0] + .054 * k) / f.H
        sy = (a[1] + .030 * k - f.CHIN) / f.H
        H = Curve([  # y, 옆 반폭, 앞, 뒤, 벌어진 반각(도), 가운데 z
            (1.180, .02, .02, .02, 0, -.14), (1.155, .185, .165, .200, 0, -.13), (1.070, .345, .345, .360, 0, -.10), (.935, .440, .475, .450, 27, -.07), (.800, .485, .505, .505, 39, -.06), (.620, .508, .485, .535, 47, -.06),
            (.400, .510, .440, .525, 50, -.06), (.180, .492, .405, .490, 48, -.05), (sy + .20, max(.470, sx * .80), .395, .460, 40, -.04), (sy + .05, sx * .98 + .045, .430, .490, 26, -.04), (sy - .12, sx * 1.04 + .070, .480, .560, 16, -.05), (sy - .34, sx * 1.23 + .110, .540, .640, 13, -.06), (sy - .56, sx * 1.42 + .150, .580, .690, 14, -.06)][::-1])
        TOPY = 1.048
        cw = f.cw()
        hd, nk = sk.id('head'), sk.id('neck')
        ys = [1.180, 1.145, 1.03, .86, .63, .37, .12, sy + .20, sy + .05, sy - .12, sy - .34, sy - .56]
        vs = np.r_[0, np.cumsum([.06, .10, .10, .11, .12, .11, .06, .07, .07, .10, .10])]

        def g(U, V):
            U, V = np.asarray(U, float), np.asarray(V, float)
            y = np.interp(V, vs / vs[-1], ys)
            q = H(y)
            # 얼굴이 나오는 데는 둥근 아치
            arch = np.arcsin(.77 * np.sqrt(clamp(1 - (np.maximum(y - .45, 0) / (TOPY - .45)) ** 2)))
            op = np.where(y > .45, arch, np.deg2rad(q[..., 3]))
            t = op + U * (2 * PI - 2 * op)
            c, sn = np.cos(t), np.sin(t)
            lo = smooth(sy + .15, sy - .45, y)
            fo = .030 * np.sin(t * 8 + 1) * lo + .012 * np.sin(t * 5 + y * 7) * smooth(1.0, .7, y) * (1 - lo)
            rz = np.where(c > 0, q[..., 1], q[..., 2])
            return np.stack([(q[..., 0] + fo) * spow(sn, .90), y + (.10 * np.abs(sn) ** 2 - .05 * np.maximum(c, 0)) * smooth(sy - .10, sy - .56, y), q[..., 4] + (rz + fo) * c], -1)

        def W(U, V):
            P = g(U, V).reshape(-1, 3)
            y = P[:, 1]
            h = smooth(sy + .02, .20, y)
            n = smooth(sy - .10, sy + .14, y) * (1 - h)
            w = cw(f.body(P)) * (1 - h - n)[:, None]
            w[:, hd] += h
            w[:, nk] += n
            return w
        Vy = lambda y: np.interp(-np.asarray(y, float), -np.array(ys), vs / vs[-1])
        rows = [1.180, 1.172, 1.155, 1.125, 1.088, TOPY, 1.043, 1.025, .990, .940, .870, .780, .670, .540, .400, .250, .120, sy + .20, sy + .12, sy + .05, sy - .03, sy - .12, sy - .23, sy - .34, sy - .45, sy - .56]
        shell(s, g, 40, Vy(np.array(rows) if LOD[0] > .4 else np.array(rows)[[0, 3, 5, 7, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19, 21, 23, 25]]), W, cloth_uv('hat'), flat('plain'), CLOTH, CLOTH, .020, HAT, UND, face=None)
        # 안쪽은 늘 그늘
        s.v['ao'][-2 if LOD[0] > .3 else -1][:] = .22
        if LOD[0] > .4:
            v = Vy(np.r_[TOPY, 1.040, 1.020, .985, .930, .860, .770, .660, .530, .390, .250, .120, np.linspace(sy + .20, sy - .545, 8)])
            u = np.r_[0 * v, np.linspace(.03, .97, 29), 0 * v + 1]
            vv = np.r_[v, 0 * np.linspace(0, 1, 29) + 1, v[::-1]]
            e = g(u, vv)
            d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(e, axis=0), axis=1))]
            cord(s, e, .024, lambda P, t: W(np.interp(np.broadcast_to(t, len(P)), d / d[-1], u), np.interp(np.broadcast_to(t, len(P)), d / d[-1], vv)), cloth_uv('hat', 1, .1), CLOTH, sides=6, n=92, slot=HAT)

    def fur(self):
        """털모자"""
        s, hd = self.s, self.hd
        ln = Curve([(0, .80), (1.4, .74), (3.1416, .60)])
        cap(s, hd, (0, 1.08, -.12), lambda ph, t: .165 - .050 * smooth(.35, 1, t) + .018 * np.abs(np.sin(ph * 3)) ** .6, self.h, cloth_uv('hat'), CLOTH, ln, cols=36, rows=7, slot=HAT, ao=lambda ph: .7 + .3 * np.abs(np.sin(ph * 3)) ** .6)
        yb = lambda a: .790 - .13 * (1 - np.cos(a)) / 2

        def base(t, r):
            a = t * 2 * PI
            return np.stack([(.445 + .02 * r) * np.sin(a), yb(a) + .055 - .075 * r, -.045 + (.455 + .02 * r) * np.cos(a)], -1)
        g = lambda U, V: base(U, 0) + np.stack([np.sin(U * 2 * PI), 0 * V, np.cos(U * 2 * PI)], -1) * (.055 * np.cos(V * 2 * PI))[..., None] + np.stack([0 * V, .095 * np.sin(V * 2 * PI) - .03, 0 * V], -1)
        if LOD[0] > .4:
            tube(s, g, 24, 7, self.h, flat('fur'), FUR, slot=CPE)
        else:
            # 멀리서는 톱니처럼 삐죽한 고리 하나로 털을 대신한다
            far = lambda U, V: base(U, .5) + np.stack([np.sin(U * 2 * PI), 0 * V, np.cos(U * 2 * PI)], -1) * ((.055 + .035 * np.abs(np.sin(U * PI * 9))) * np.sin(V * PI) ** .6)[..., None] + np.stack([0 * V, .215 - .400 * V - .040 * np.abs(np.sin(U * PI * 9)) * V, 0 * V], -1)
            tube(s, far, 82, 18, self.h, flat('fur'), FUR, slot=CPE)
        o = lambda t: np.array([np.sin(t * 2 * PI), 0, np.cos(t * 2 * PI)])
        tg = lambda t: np.array([np.cos(t * 2 * PI), 0, -np.sin(t * 2 * PI)])
        rng = np.random.default_rng(5)
        if LOD[0] > .4:
            for r, (y, x, n, L, up, dn, ot, ln) in enumerate(((-.030, .035, 17, .190, .10, -1.0, .16, .8), (.045, .048, 17, .175, .40, -1.0, .40, .5), (.150, -.050, 16, .175, 1.0, -.80, .85, .5))):
                fleece(s, lambda t, y=y, x=x: base(t, 0) + o(t) * x + [0, y, 0], lambda t, up=up: o(t) + [0, up, 0], lambda t, dn=dn, ot=ot, r=r: o(t) * ot + tg(t) * .10 * (1 - r) + [0, dn, 0], n, L, self.h, rng, lift=.24, line=ln)
        for k in (1, -1):
            # 귀덮개. 납작한 털주머니를 아래로 늘어뜨린다
            c = lambda v, k=k: np.array([k * (.432 - .030 * v), .66 - .50 * v, -.050 - .01 * v])
            rz, rx = Curve([(0, .155), (.5, .150), (.85, .115), (1, .070)]), .034
            f = lambda U, V, c=c: np.stack([c(0)[0] + (c(1)[0] - c(0)[0]) * V + rx * np.cos(U * 2 * PI), .66 - .50 * V, -.050 - .01 * V + rz(V) * np.sin(U * 2 * PI)], -1)
            tube(s, f, 12, 5, self.h, flat('fur'), FUR, slot=CPE)
            if LOD[0] > .4:
                for v, L in ((.86, .150), (.56, .200), (.26, .200), (-.04, .190)):
                    fleece(s, lambda t, v=v, f=f: f(np.array(t), np.array(max(v, 0))) + [0, .02 * (v < 0), 0], lambda t, k=k: np.array([np.cos(t * 2 * PI) * 1.4, .05, np.sin(t * 2 * PI)]), lambda t: np.array([np.cos(t * 2 * PI) * .22, -1, np.sin(t * 2 * PI) * (.10 if v < .8 else -.25)]), 8 if v < .8 else 6, L, self.h, rng, lift=.22, sway=.18 * k, line=.7, under=v > .8)

    def straw(self):
        """삿갓"""
        s = self.s
        c, ax = np.array([0, .84, -.06]), unit(np.array([0, 1.0, .06]))
        n = 22
        prof = [(.985, -.165), (.990, -.145), (.80, -.010), (.55, .150), (.30, .305), (.12, .400), (.04, .425), (0, .428)]
        uv = lambda u, v: R['straw'](u, clamp(1 - v * .98))
        lathe(s, c, ax, prof, self.h, uv, CLOTH, n * 2 if LOD[0] == 1 else 26)
        lathe(s, c, ax, [(0, .37), (.30, .262), (.55, .108), (.80, -.052), (.985, -.165)], self.h, lambda u, v: R['straw'](u, clamp(v * .85)), CLOTH, n * 2 if LOD[0] == 1 else 26)
        if LOD[0] > .4:
            for r, h in ((.86, -.050), (.56, .150), (.30, .312)):
                a = np.linspace(0, 2 * PI, 25)
                e1, e2 = np.array([1.0, 0, 0]), np.cross(ax, [1.0, 0, 0])
                cord(s, c + ax * h + (e1 * np.cos(a)[:, None] + e2 * np.sin(a)[:, None]) * r, .011, self.h, flat('straw'), CLOTH, sides=5, n=36, closed=True)
            q = [[.415, .80, -.03], [.385, .46, .015], [.318, .20, .085], [.190, .012, .185], [.020, -.052, .262]]
            for k in (1, -1):
                cord(s, [[k * x, y, z] for x, y, z in q], .0115, self.h, flat('plain'), CLOTH, sides=5, n=16, slot=TRM)
                cord(s, [[0, -.050, .268], [k * .034, -.120, .282], [k * .026, -.215, .272]], .0105, self.h, flat('plain'), CLOTH, sides=5, n=6, slot=TRM)
            lathe(s, [0, -.052, .250], [0, 0, 1], [(0, -.004), (.024, .004), (.028, .018), (.018, .032), (0, .037)], self.h, flat('plain'), CLOTH, 9, slot=TRM)

    def band(self):
        """이마 띠"""
        s, hd = self.s, self.hd
        a = np.linspace(0, 2 * PI, 25)
        x, z = np.sin(a), np.cos(a)
        y = .735 - .085 * (1 - z) / 2
        from hair import skullf
        c = np.array([0, .50, -.05])
        d = unit(np.stack([x * .42, y - c[1], z * .42], -1))
        p = skullf(hd, c)(d) + d * (.100 - .012 * smooth(.2, -.9, z))[:, None]
        strap(s, p, unit(d * [1, .25, 1]), .098, self.h, cloth_uv('hat', 1, .3), CLOTH, .016, n=34, closed=True, slot=HAT)
        c = np.array([0, .645, -.545])
        lathe(s, c + [0, 0, .04], [0, 0, -1], [(.022, -.02), (.048, .005), (.052, .034), (.032, .060), (0, .066)], self.h, flat('hat'), CLOTH, 9, slot=HAT, squash=.8)
        W = self.tail_w(0)
        for k, L in ((-1, .74), (1, .60)):
            f = lambda U, V, k=k, L=L: c + np.stack([k * (.015 + .085 * V) + (U - .5) * mix(.045, .085, V), .01 - L * V + .03 * np.sin(V * PI), -.020 - .060 * np.sin(V * 2.6) + .012 * np.sin(U * 5 + k) * V], -1)
            shell(s, f, 3, 6, lambda U, V: W(np.zeros((U.size, 3)), V.ravel() * .55), cloth_uv('hat', .3, .6), cloth_uv('hat', .3, .6), CLOTH, CLOTH, .010, HAT, HAT, face=[0, 0, -1])

    # ── 수염 ──
    def beard(self, L, long_=False):
        """L 은 턱 아래로 내려오는 길이(머리 단위)"""
        on = lambda x, y, o: self.on(x, y, o)
        hair = lambda u, v: R['hairB'](.10 + .8 * u, .06 + .80 * v)
        rng = np.random.default_rng(9)
        for k in (1, -1):
            # 콧수염
            q = [on(k * .006, .200, .010), on(k * .046, .190, .032), on(k * .094, .158, .034), on(k * .132, .128 - min(.05, L * .2), .036)]
            if long_:
                q.append(on(k * .140, .020, .070) + [0, -.06, .01])
            self.lk(q, .036, up=[0, .35, 1.0], th=.55, n=11, k=8, width=[(0, .45), (.22, 1), (.55, .82), (.82, .42), (1, .02)])
        if not L:
            return
        J = Curve([(0, .316, .400), (.18, .304, .300), (.42, .262, .205), (.66, .180, .128), (.85, .100, .084), (1, 0, .066)])

        def along(o, dy=0.0):
            """왼쪽 귀밑에서 턱 끝을 지나 오른쪽 귀밑까지. 수염이 돋는 앞쪽 금이다"""
            def f(t):
                a = 2 * float(t) - 1
                x, y = J(np.array(1 - abs(a)))
                return on(np.sign(a) * float(x), float(y) + dy, o)
            return f
        side = lambda t: np.array([np.sin((2 * float(t) - 1) * 1.45), .10, np.cos((2 * float(t) - 1) * 1.45)])

        def down(t):
            # 귀 쪽은 뒤로 빗겨 눕고 턱은 아래로 처진다
            a = 2 * float(t) - 1
            k = float(smooth(.30, .85, abs(a)))
            return mix(np.array([-.25 * a, -1, .10]), np.array([np.sign(a) * .16, -1.0, -.62]), k)
        if L > .25:
            for n, l, o, dy, a in ((17, .170, .002, -.030, .82), (15, .140, .008, .010, 1.0)):
                fleece(self.s, along(o, dy), side, down, n, l, self.h, rng, slot=HR, mat=HAIR, uv=hair, lift=.10, curl=.12, bulge=.16, valley=.66, sway=0, lean=.08, var=.10, closed=False, under=False, ao=(a * .85, a), line=1.0)
        if L <= .25:
            # 아랫입술 밑에서 턱을 감싸고 내려와 한 끝으로 모이는 짧은 수염
            for x, y, l, w in ((-.066, .098, .55, .050), (.066, .098, .55, .050), (-.030, .092, .80, .054), (.030, .092, .80, .054), (0, .112, 1.0, .052)):
                e = on(x * .30, .004, .020)
                q = [on(x, y, -.012), on(x * .92, y * .62, .020), on(x * .62, .014, .030) + [0, -.012, .002], e + [0, -.030 - L * l * .50, .004], e + [-x * .22, -.030 - L * l, -.012]]
                self.lk(q, w, up=[x * 2.0, .1, 1.0], th=.42, n=12, k=8, bend=.12, width=[(0, .30), (.20, .92), (.50, 1), (.78, .58), (.92, .25), (1, .02)])
            return
        # 턱 아래로 모이는 큰 뭉치
        m, x1 = 5, .120
        for r in ((0, 1) if L > .45 else (0,)):
            for i in range(m - r):
                t = (i + .5 * r) / (m - 1) * 2 - 1
                x = x1 * t
                l = L * (1 - .40 * abs(t) ** 1.5) * (1 - .22 * r)
                p = on(x, .062 + .040 * abs(t) ** 1.6 + .030 * r, -.014)
                q = [p, p + [x * .06, -.060 - l * .12, .040 + .012 * r], p + [-x * .16, -.060 - l * .56, .030 + .014 * r], p + [-x * .72, -.060 - l, -.010 + .02 * r]]
                self.lk(q, .086 * (1.10 - .22 * abs(t)), up=[x * 2.2, .1, 1.0], th=.46, n=12, k=8, bend=.10, width=[(0, .42), (.22, 1), (.56, .92), (.80, .56), (.93, .24), (1, .02)])

    def patch(self):
        """안대"""
        s = self.s
        f = lambda U, V: self.hd.front((-.172 + (U - .5) * .185 * (1 - .20 * np.abs(2 * V - 1) ** 3)).ravel(), (.408 + (.5 - V) * .165 * (1 - .20 * np.abs(2 * U - 1) ** 3)).ravel(), .034)[0].reshape(U.shape + (3,)) + np.stack([0 * U, 0 * U, .014 * (1 - (2 * U - 1) ** 2) * (1 - (2 * V - 1) ** 2)], -1)
        shell(s, f, 6, 5, self.h, flat('leather'), flat('leather'), LEATHER, LEATHER, .012, LTH, LTH, face=[0, 0, 1])
        a = np.linspace(0, 1, 12)
        x = mix(-.25, .335, a)
        p = self.hd.front(x, mix(.445, .690, a), .022)
        strap(s, p[0], p[1], .026, self.h, flat('leather'), LEATHER, .007, n=18, slot=LTH)
        p = self.hd.front(np.array([-.255, -.300, -.335]), np.array([.420, .425, .430]), .022)
        strap(s, p[0], p[1], .026, self.h, flat('leather'), LEATHER, .007, n=4, slot=LTH)


def on_head(f, name, t='M1'):
    T = Top(f, t)
    if name[:2] == 'bd':
        T.beard(dict(x=0, s=.13, m=.30, l=.72)[name[2]], name[2] == 'l')
    else:
        T.hat = name[-1] == '_'
        getattr(T, name.rstrip('_'))()
    return put(Mesh(), T.s, f)


# ── 손에 들고 등에 지는 것 ──
def place(sk, bone, s):
    M = sk.world[bone]
    for i in range(len(s.v['P'])):
        s.v['P'][i] = s.v['P'][i] @ M[:3, :3].T + M[:3, 3]
        s.v['N'][i] = s.v['N'][i] @ M[:3, :3].T
    return s


def prop(f, name):
    sk, s = f.sk, Mesh()
    wd, ir, st = cloth_uv('wood'), flat('gold'), cloth_uv('straw')
    P, L, C = {sk.id('prop'): 1}, {sk.id('handL'): 1}, {sk.id('chest'): 1}
    pole = lambda y0, y1, r, W=P, b=.006, rf=None: cord(s, [[0, y0, 0], [b, mix(y0, y1, .35), 0], [-b, mix(y0, y1, .7), 0], [0, y1, 0]], r, W, lambda u, v: R['wood'](v, clamp(u)), CLOTH, sides=8, n=8, rf=rf)
    bind = lambda y0, n, r, W=P, t='plain', slot=TRM: [ring(s, np.array([0, y0 + i * .012, 0]), [0, 1, 0], r, .0065, W, flat(t), CLOTH, nu=12, nv=5) for i in range(n)] and [s.v['slot'][-i - 1].fill(slot) for i in range(n)]
    wedge = lambda V, W, w=.003, t='gold', mat=METAL: solid(s, np.array(V, float), boxy((1, 1, 1))[1], W, lambda p, n: R[t](clamp(.5 + p[:, 2] * 3), clamp(.5 + p[:, 1] * 2)), mat, w, 1)
    bone = 'prop'
    if name == 'stick':
        pole(-.16, .62, .015, rf=lambda t: 1 - .25 * t)
    elif name == 'cane':
        pole(-.82, .10, .0145, b=.012, rf=lambda t: .75 + .3 * t)
        cord(s, [[0, .09, 0], [.004, .135, .010], [0, .165, .045], [0, .150, .085], [0, .118, .092]], .0165, P, cloth_uv('wood', .4, 1), CLOTH, sides=8, n=9)
        bind(.02, 3, .016)
    elif name == 'crutch':
        pole(-.86, .42, .017)
        cord(s, [[0, .425, -.10], [0, .435, 0], [0, .425, .10]], .021, P, flat('plain'), CLOTH, sides=8, n=6, slot=WRP)
        bind(.36, 3, .019)
    elif name == 'broom':
        pole(-.74, .55, .0145)
        g = np.random.default_rng(8)
        for i in range(17):
            a = i / 16 * 2 - 1
            z = g.normal() * .016
            lock(s, [[a * .020, -.62, z * .5], [a * .045, -.76, z], [a * .115, -.95, z * 1.6], [a * .170, -1.12 - .02 * (1 - a * a), z * 2]], .024, P, lambda u, v: R['straw'](clamp(u * .1 + .4), clamp(v)), CLOTH, th=.6, up=[0, 0, 1.0 if i % 2 else -1.0], n=5, k=3, width=[(0, .6), (.4, 1), (.8, .9), (1, .3)])
        bind(-.70, 4, .030)
        bind(-.80, 2, .050)
    elif name == 'axe':
        pole(-.14, .70, .0155)
        wedge([(a * (.017 if c < 0 else .0012), .60 + b * (.036 if c < 0 else .085) - (.012 if c > 0 else 0), -.045 if c < 0 else .165) for a in (-1, 1) for b in (-1, 1) for c in (-1, 1)], P)
        bind(.02, 3, .0165)
    elif name == 'hammer':
        pole(-.08, .33, .0145)
        V, T = boxy((.029, .034, .078))
        wedge(V + [0, .325, 0], P, .008)
        bind(.0, 4, .0155)
    elif name == 'ladle':
        pole(-.60, .30, .0125)
        lathe(s, [0, -.66, 0], [0, 1, 0], [(0, -.055), (.035, -.048), (.062, -.018), (.068, .020), (.060, .020), (.052, -.014), (.028, -.038), (0, -.042)], P, flat('wood'), CLOTH, 14)
    elif name == 'spear':
        pole(-1.12, 1.16, .0145, b=.0)
        lathe(s, [0, 1.12, 0], [0, 1, 0], [(.016, -.02), (.024, 0), (.021, .035), (.030, .050), (.018, .075), (.014, .10)], P, flat('metal'), METAL, 10, slot=MTL)
        V = np.array([(0, 1.19, .0), (.034, 1.27, 0), (.030, 1.33, 0), (0, 1.50, 0), (-.030, 1.33, 0), (-.034, 1.27, 0), (0, 1.29, .010), (0, 1.29, -.010)])
        T = np.array([(i, (i + 1) % 6, 6) for i in range(6)] + [((i + 1) % 6, i, 7) for i in range(6)])
        q = V[T].reshape(-1, 3)
        T2 = np.arange(len(q)).reshape(-1, 3)
        fn = np.cross(q[1::3] - q[0::3], q[2::3] - q[0::3])
        sg = np.sign((fn * [0, 0, 1] * np.sign(q[2::3][:, 2:])).sum(-1))
        T2[sg < 0] = T2[sg < 0][:, ::-1]
        s.add(q, T2, R['cream'](.5 + 0 * q[:, 0], .5 + 0 * q[:, 0]), P, METAL, np.repeat(unit(fn * sg[:, None]), 3, 0))
        g = np.random.default_rng(6)
        # 붉은 술 한 다발. 가는 가닥이 갓 아래에서 살짝 부풀었다가 모인다
        tube(s, lambda U, V: np.stack([np.cos(U * 2 * PI) * np.interp(V, [0, .25, .7, 1], [.010, .020, .019, .008]), 1.112 - .150 * V, np.sin(U * 2 * PI) * np.interp(V, [0, .25, .7, 1], [.010, .020, .019, .008])], -1), 10, 4, P, cloth_uv('tassel'), CLOTH, slot=TRM)
        for r, (n, l, rr) in enumerate(((13, .185, .0215), (9, .215, .0140))):
            for i in range(n):
                t = (i + .5 * r) / n * 2 * PI + g.normal() * .08
                d = np.array([np.sin(t), 0, np.cos(t)])
                L_ = l * (1 + g.normal() * .07)
                e = np.array([np.cos(t), 0, -np.sin(t)]) * g.normal() * .005
                lock(s, [d * .009 + [0, 1.120, 0], d * rr + [0, 1.098, 0], d * (rr + .004) + e + [0, 1.11 - L_ * .55, 0], d * (rr - .006) + e * 2 + [0, 1.11 - L_, 0]], .0078, P, cloth_uv('tassel'), CLOTH, up=d, th=.70, n=6, k=3, slot=TRM, width=[(0, .55), (.22, .95), (.6, 1), (.85, .62), (1, .05)], line=.5)
        lathe(s, [0, -1.10, 0], [0, -1, 0], [(.0155, -.02), (.021, 0), (.018, .03), (0, .06)], P, flat('metal'), METAL, 8, slot=MTL)
    elif name == 'flute':
        cord(s, [[0, -.20, 0], [0, .08, 0], [0, .36, 0]], .0125, P, lambda u, v: R['wood'](v, u), CLOTH, sides=9, n=4)
        for y in (-.19, -.02, .16, .345):
            ring(s, np.array([0, y, 0]), [0, 1, 0], .0128, .0028, P, flat('straw'), CLOTH, nu=12, nv=5)
        for i in range(6):
            lathe(s, [0, .02 + i * .032, .0118], [0, 0, 1], [(.0048, 0), (.0048, .0012), (0, .0013)], P, flat('dark'), CLOTH, 7)
    elif name == 'brush':
        cord(s, [[0, -.06, 0], [0, .06, 0], [0, .15, 0]], .0058, P, lambda u, v: R['wood'](v, u), CLOTH, sides=7, n=3)
        lathe(s, [0, -.055, 0], [0, -1, 0], [(.006, -.004), (.0085, .006), (.0095, .016), (.006, .032), (0, .050)], P, flat('dark'), HAIR, 8)
    elif name == 'bowl':
        bone = 'handL'
        c = [0, -.115, .030]
        lathe(s, c, [0, 0, 1], [(0, 0), (.034, 0), (.034, .010), (.060, .030), (.078, .062), (.080, .078), (.073, .078), (.068, .058)], L, lambda u, v: R['wood'](u, v), CLOTH, 18)
        lathe(s, c, [0, 0, 1], [(.070, .060), (.04, .0605), (0, .061)], L, flat('stew'), CLOTH, 16)
    elif name == 'sewing':
        bone = 'handL'
        g = lambda U, V: np.stack([(U - .5) * mix(.10, .26, V), .015 - .27 * V, .050 + .018 * np.sin(U * 9 + V * 3) * V + .02 * V], -1)
        shell(s, g, 9, 6, L, cloth_uv('hat', .8, .8), cloth_uv('hat', .8, .8), CLOTH, CLOTH, .006, WRP, WRP, face=[0, 0, 1])
    elif name == 'shoe':
        bone = 'handL'
        q = Curve([(0, .012, .010), (.12, .034, .026), (.45, .038, .030), (.75, .046, .026), (.95, .030, .014), (1, .004, .004)])
        g = lambda U, V: np.stack([q(V)[..., 0] * np.cos(U * 2 * PI), .01 - .25 * V, .052 + q(V)[..., 1] * np.sin(U * 2 * PI)], -1)
        tube(s, g, 14, 10, L, st, CLOTH)
        for y in (-.06, -.09, -.12):
            cord(s, [[-.036, y, .055], [0, y + .01, .092], [.036, y, .055]], .0045, L, flat('straw'), CLOTH, sides=5, n=6)
    elif name == 'book':
        bone = 'handL'
        for k in (-1, 1):
            g = lambda U, V, k=k: np.stack([k * (.002 + .098 * U), -.01 - .24 * V, .046 + .020 * np.sin(np.clip(U * 1.15, 0, 1) * PI) ** .8 + .010 * U], -1)
            shell(s, g, 6, 3, L, lambda U, V, k=k: R['paper'](clamp(.5 + k * U * .48), clamp(V)), flat('paper'), CLOTH, CLOTH, .010, 0, 0, face=[0, 0, 1])
        V, T = boxy((.108, .126, .0035))
        solid(s, V + [0, -.13, .038], T, L, lambda p, n: R['leather'](.5 + 0 * p[:, 0], .5 + 0 * p[:, 0]), LEATHER, .002, 1, slot=TRM)
    elif name == 'lantern':
        bone = 'handL'
        cord(s, [[0, -.085, 0], [0, -.14, 0], [0, -.20, 0]], .0035, L, flat('dark'), CLOTH, sides=5, n=2)
        lathe(s, [0, -.20, 0], [0, -1, 0], [(0, 0), (.020, .004), (.030, .016), (.066, .030), (.070, .038), (.050, .042)], L, flat('wood'), CLOTH, 6)
        lathe(s, [0, -.24, 0], [0, -1, 0], [(.046, 0), (.056, .030), (.056, .105), (.046, .135)], L, lambda u, v: R['glow'](.45 + 0 * u, clamp(.12 + v * .76)), GLOW, 12)
        lathe(s, [0, -.372, 0], [0, -1, 0], [(.050, 0), (.062, .004), (.062, .016), (.030, .024), (0, .026)], L, flat('wood'), CLOTH, 6)
        for i in range(6):
            a = i / 6 * 2 * PI
            d = np.array([np.cos(a), 0, np.sin(a)])
            cord(s, [d * .050 + [0, -.238, 0], d * .061 + [0, -.30, 0], d * .050 + [0, -.376, 0]], .0035, L, flat('wood'), CLOTH, sides=4, n=4)
    elif name == 'baby':
        bone = 'chest'
        ax = unit(np.array([.42, .72, -.05]))
        c = np.array([-.115, 1.035, .235])
        lathe(s, c, ax, [(0, 0), (.055, .010), (.088, .055), (.098, .13), (.094, .21), (.082, .28), (.075, .32)], C, lambda u, v: R['baby'](u, v), CLOTH, 18, squash=.95)
        h = c + ax * .335
        # 아기는 포대기가 누운 결을 따라 기울어 있다
        fw = np.array([.06, .04, 1.0])
        fw = unit(fw - ax * (fw @ ax))
        rt = np.cross(ax, fw)
        O = lambda x, y, z: h + rt * np.asarray(x)[..., None] + ax * np.asarray(y)[..., None] + fw * np.asarray(z)[..., None]
        lathe(s, h - ax * .02, ax, [(.074, -.02), (.082, .02), (.079, .062), (.054, .098), (0, .112)], C, lambda u, v: R['baby'](u, clamp(v * .5)), CLOTH, 16)
        g = lambda U, V: O(.052 * np.sin(U * PI - PI / 2) * np.sin(V * PI), .012 + .054 * np.cos(V * PI), .062 + .030 * np.cos(U * PI - PI / 2) * np.sin(V * PI) ** .7)
        P0, N, T, Q = sheet(g, 12, 10)
        fl_ = ((P0 - h) * N).sum() < 0
        s.add(P0, T, R['face0'](.030 + 0 * Q[..., 0], .30 + 0 * Q[..., 1]), C, SKIN, -N if fl_ else N, SK, flip=fl_)
        a = np.linspace(0, 2 * PI, 17)
        cord(s, O(.054 * np.sin(a), .012 + .057 * np.cos(a), .064 + .006 * np.cos(a * 2)), .0085, C, flat('fur'), FUR, sides=6, n=26, closed=True, slot=CPE)
        for k in (-1, 1):
            e = O(np.array([.0095, .0150, .0215, .0285, .0335]) * k, np.array([.0085, .0035, .0020, .0050, .0105]), np.array([.0925, .0922, .0910, .0885, .0860]))
            cord(s, e, .0013, C, flat('dark'), LASH, sides=4, n=7, line=0, rf=lambda t: .5 + .7 * np.sin(np.clip(t, 0, 1) * PI))
        cord(s, O(np.array([-.0055, 0, .0055]), np.array([-.0195, -.0215, -.0195]), np.array([.0905, .0915, .0905])), .0011, C, lambda u, v: R['rim'](.5 + 0 * u, .5 + 0 * v), LASH, sides=4, n=4, line=0)
    elif name == 'wood':
        bone = 'chest'
        g = np.random.default_rng(3)
        for i in range(12):
            y, z = 1.02 + (i % 4) * .088 + (i // 4 % 2) * .035, -.250 - (i // 4) * .082
            l = .40 + g.random() * .10
            a, b = np.array([-l, y + g.normal() * .012, z]), np.array([l, y + g.normal() * .012, z])
            cord(s, [a, (a + b) / 2 + [0, g.normal() * .008, 0], b], .039 + g.normal() * .003, C, lambda u, v: R['wood'](v, u) * 1.0, CLOTH, sides=8, n=3, caps=False)
            for e, k in ((a, -1), (b, 1)):
                lathe(s, e, [k, 0, 0], [(.039, -.001), (.034, .004), (0, .005)], C, flat('cream'), CLOTH, 8)
        for x in (-.15, .15):
            cord(s, [[x, .90, -.205], [x, 1.20, -.200], [x * .8, 1.52, -.185]], .017, C, wd, CLOTH, sides=7, n=4)
            cord(s, [[x, .93, -.46], [x, .915, -.33], [x, .93, -.205]], .015, C, wd, CLOTH, sides=6, n=4)
            cord(s, [[x, .95, -.47], [x, 1.22, -.485], [x, 1.44, -.40], [x, 1.47, -.20]], .0085, C, flat('straw'), CLOTH, sides=5, n=10)
            strap(s, f.tor(np.array([PI - np.sign(x) * .55, PI - np.sign(x) * 1.0, np.sign(x) * 1.55, np.sign(x) * .95, np.sign(x) * .75, np.sign(x) * 1.2, PI - np.sign(x) * .9]), np.array([1.30, 1.365, 1.375, 1.32, 1.18, 1.04, 1.02]), .030), unit(f.tor(np.array([PI - np.sign(x) * .55, PI - np.sign(x) * 1.0, np.sign(x) * 1.55, np.sign(x) * .95, np.sign(x) * .75, np.sign(x) * 1.2, PI - np.sign(x) * .9]), np.array([1.30, 1.365, 1.375, 1.32, 1.18, 1.04, 1.02]), .030) - [0, 1.2, 0]), .034, f.tw(), cloth_uv('straw', .5, .2), CLOTH, .006, n=20)
    elif name == 'yoke':
        bone = 'chest'
        cord(s, [[-.84, 1.425, -.085], [-.40, 1.455, -.095], [0, 1.462, -.100], [.40, 1.455, -.095], [.84, 1.425, -.085]], .021, C, lambda u, v: R['wood'](v, u), CLOTH, sides=8, n=12)
        for k in (-1, 1):
            x = k * .78
            for d in (-.115, .115):
                cord(s, [[x + d, .66, -.09], [x + d * .55, 1.05, -.09], [x, 1.432, -.09]], .0055, C, flat('straw'), CLOTH, sides=5, n=4)
            lathe(s, [x, .36, -.09], [0, 1, 0], [(0, 0), (.112, 0), (.120, .02), (.148, .30), (.138, .30), (.128, .24)], C, lambda u, v: R['wood'](clamp((u * 6) % 1), v), CLOTH, 16)
            lathe(s, [x, .36, -.09], [0, 1, 0], [(.130, .245), (.06, .246), (0, .247)], C, flat('sky'), CLOTH, 14)
            for h, r in ((.06, .127), (.22, .145)):
                ring(s, np.array([x, .36 + h, -.09]), [0, 1, 0], r, .006, C, flat('straw'), CLOTH, nu=18, nv=4)
    elif name == 'basket':
        bone = 'chest'
        sq = .74
        lathe(s, [0, .955, -.275], [0, 1, 0], [(0, 0), (.110, 0), (.128, .02), (.178, .34), (.188, .385), (.178, .385), (.165, .33)], C, lambda u, v: R['straw'](u, clamp(v * .88)), CLOTH, 20, up=[1.0, 0, 0], squash=sq)
        for h, r in ((.02, .130), (.385, .186)):
            a = np.linspace(0, 2 * PI, 19)
            cord(s, np.stack([np.cos(a) * r, .955 + h + 0 * a, -.275 + np.sin(a) * r * sq], -1), .012, C, flat('straw'), CLOTH, sides=6, n=26, closed=True)
        g = np.random.default_rng(9)
        for i in range(14):
            a, r = g.random() * 6.283, .11 * g.random() ** .5
            b = np.array([np.cos(a) * r, 1.27, -.275 + np.sin(a) * r * sq])
            d = np.array([np.cos(a) * .8, 0, np.sin(a) * .6])
            lock(s, [b, b + d * .04 + [0, .07, 0], b + d * .10 + [0, .13, 0], b + d * .17 + [0, .125 + .03 * g.random(), 0]], .030, C, lambda u, v: R['herb'](clamp(.2 + u * .6), clamp(.1 + v * .8)), CLOTH, th=.3, up=[d[0], 1.0, d[2]], n=5, k=4)
        for x in (-1, 1):
            t = np.array([PI - x * .5, PI - x * 1.0, x * 1.55, x * .95, x * .8, x * 1.3, PI - x * .85])
            y = np.array([1.30, 1.365, 1.375, 1.32, 1.18, 1.06, 1.05])
            q = f.tor(t, y, .028)
            strap(s, q, unit(q - [0, 1.2, 0]), .028, f.tw(), cloth_uv('straw', .5, .2), CLOTH, .005, n=20)
    elif name == 'sword':
        bone = 'hip'
        I = {sk.id('hip'): 1}
        # 칼집은 허리 갑옷 바깥에 놓인다. 자루의 자리는 src/cast/Person.js 의 HOLD.hilt 와 같다
        a, b, c = np.array([.345, .52, -.34]), np.array([.222, .985, .130]), np.array([.194, 1.116, .262])
        d = unit(b - a)
        sd = unit(np.cross(d, [1.0, 0, 0]))
        strap(s, [a, (a + b) / 2 - [0, .006, 0], b], [[1, .1, 0]] * 3, .046, I, cloth_uv('belt', 1, .2), LEATHER, .012, n=6, slot=CPE)
        strap(s, [a, (a + b) / 2 - [0, .006, 0], b], [[-1, -.1, 0]] * 3, .046, I, cloth_uv('belt', 1, .2), LEATHER, .012, n=6, slot=CPE)
        for t in (.02, .30, .72, .97):
            q = mix(a, b, t)
            lathe(s, q, d, [(.022, -.014), (.028, -.012), (.028, .012), (.022, .014)], I, flat('metal'), METAL, 10, slot=MTL, up=[1.0, 0, 0], squash=1.25)
        lathe(s, b + d * .006, d, [(0, 0), (.040, .002), (.044, .008), (.040, .014), (.012, .016)], I, flat('metal'), METAL, 12, slot=MTL)
        cord(s, [b + d * .015, mix(b, c, .6), c], .0135, I, cloth_uv('sash', .4, 1), CLOTH, sides=8, n=8, slot=TRM, ridge=.12)
        lathe(s, c, unit(c - b), [(.013, -.004), (.021, .006), (.022, .018), (.012, .030), (0, .032)], I, flat('metal'), METAL, 10, slot=MTL)
        tassel(s, c + unit(c - b) * .030, [0, -1, .12], I, flat('metal'), cloth_uv('fur'), L=.10, r=.012, mat=CLOTH, mc=METAL, slot=TRM)
    if bone in ('prop', 'handL'):
        place(sk, bone, s)
    return s, bone


# ── 묶기 ──
HEADS, STD = folk_head.FORM, folk_head.STD
WEAR = dict(
    man=('work', 'coat', 'tie', 'guard', 'legs', 'boots', 'slv', 'gslv', 'stump', 'muffler', 'ruff', 'mantle', 'vest', 'bib', 'hood'),
    woman=('dress', 'bow', 'guard', 'boots', 'feet', 'slv', 'wslv', 'gslv', 'shawl', 'muffler', 'apron', 'hood'),
    kid=('work', 'dress', 'tie', 'bow', 'legs', 'feet', 'slv', 'muffler', 'hood'),
    elder=('coat', 'dress', 'tie', 'bow', 'legs', 'feet', 'slv', 'wslv', 'shawl', 'muffler', 'vest', 'hood'),
)
TOPS = ('knot', 'horse', 'bun', 'braid', 'crop', 'long', 'half', 'under', 'sweep', 'part', 'full', 'curtain', 'tuft', 'blunt', 'loose', 'locks', 'sweep_', 'part_', 'loose_', 'curtain_', 'veil_', 'comb_', 'slick', 'comb', 'guan', 'wrap', 'fur', 'straw', 'band', 'bdx', 'bds', 'bdm', 'bdl', 'patch')
PROPS = ('stick', 'cane', 'crutch', 'broom', 'axe', 'hammer', 'ladle', 'spear', 'flute', 'brush', 'bowl', 'sewing', 'shoe', 'book', 'lantern', 'baby', 'wood', 'yoke', 'basket', 'sword')
# 그늘을 구울 때 곁에 세워 두는 것들
BODY = dict(man=('work', 'legs', 'slv'), woman=('dress', 'feet', 'slv'), kid=('work', 'legs', 'slv'), elder=('coat', 'legs', 'slv'))
GROUP = dict(work=0, coat=0, dress=0, guard=0, legs=1, boots=1, feet=1, slv=2, gslv=2, wslv=2, stump=2)


def wear(f, n):
    if n in ('slv', 'gslv', 'wslv'):
        return outfit(f, n + 'L').join(outfit(f, n + 'R'))
    if n == 'stump':
        return outfit(f, 'stump').join(outfit(f, 'slvR'))
    if n == 'hood':
        return on_head(f, 'hood', STD[f.kind])
    return outfit(f, n)


def bake(m, ctx, fast):
    o = m.done() if hasattr(m, 'done') else dict(m)
    if not fast:
        P, T, N = [o['P']], [o['T']], [o['N']]
        n = len(o['P'])
        for c in ctx:
            P.append(c['P'])
            T.append(c['T'] + n)
            N.append(c['N'])
            n += len(c['P'])
        a = bl.ao(np.concatenate(P), np.concatenate(T), .26, 28, np.concatenate(N))[:len(o['P'])]
        # 얼굴은 턱선이 흔들리지 않도록 손으로 정한 그늘만 쓴다
        o['ao'] = o['ao'] * np.where(o['mat'] == FACE, 1, a)
    o['baked'] = 1
    return o


def build(fast=False, only=None):
    """only: 몸집 이름이나 top 이나 얼굴 묶음. 여러 갈래로 나누어 함께 돌린다"""
    want = only.split(',') if only else ['man', 'woman', 'kid', 'elder', 'top', *folk_head.GROUPS]
    faces = {t for g in want for t in folk_head.GROUPS.get(g, ())}
    parts, roots, skels = {}, {}, {}
    F = {k: Form(k) for k in ('man', 'woman', 'kid', 'elder')}
    for k, f in F.items():
        skels[k] = dict(f.sk.dump(), H=round(f.H, 4), sq=f.sq)
    for lod, d in (('a', 1.0), ('b', .5), ('c', .22)):
        LOD[0] = d
        for k in F:
            if k in want:
                std = face(F[k], STD[k]).done()
                raw = {n: wear(F[k], n) for n in WEAR[k]}
                body = {n: raw[n].done() if n in raw else wear(F[k], n).done() for n in BODY[k]}
                for n, m in raw.items():
                    g = GROUP.get(n, 9)
                    parts[f'{k}.{n}/{lod}'] = bake(m, [std] + [o for c, o in body.items() if GROUP[c] != g], fast)
            mine = [t for t in HEADS[k] if t in faces]
            if mine:
                body = [] if fast else [wear(F[k], n).done() for n in BODY[k]]
                for t in mine:
                    parts[f'{t}/{lod}'] = bake(face(F[k], t), body, fast)
        if 'top' in want:
            f = Form('man')
            f.sq = 1.0
            ctx = [] if fast else [face(f, 'M1').done(), wear(f, 'work').done(), wear(f, 'slv').done()]
            for n in TOPS:
                parts[f'{n}/{lod}'] = bake(on_head(f, n), ctx, fast)
                roots[n] = 'head'
            for n in PROPS:
                m, r = prop(f, n)
                parts[f'{n}/{lod}'] = bake(m, [], fast)
                roots[n] = r
        bl.log('자세함', lod, '세모', sum(len(p['T']) for n, p in parts.items() if n.endswith('/' + lod)))
    LOD[0] = 1.0
    from layout import CELLS
    return dict(skel=F['man'].sk, parts=parts, info=dict(alb='folk', msk='folkmsk', face=R.norm('face0'), fur=[.78, .70, .70], forms=skels, roots=roots,
                                                         cells=[R.norm(k) for k in CELLS]))
