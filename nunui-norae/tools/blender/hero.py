"""주인공 전령"""
import numpy as np
from base import *
from mats import *
from head import BOYH, Head
from skel import Skel, human
from layout import HERO
import paint
from hair import BLADE, lock, polar, scalp

H = .246
CHIN = 1.420
Z0 = .006


# 옆머리와 말총의 뼈마디. 머리 단위
SIDE = ((.39, .42, .15), (.37, .16, .16), (.34, -.10, .16))
TAIL = ((0, .94, -.62), (0, .84, -.82), (0, .50, -.92), (0, .10, -.915), (0, -.32, -.87), (0, -.72, -.82))


def skeleton():
    o, b = human(sho=.139, hipx=.073)
    sk = Skel(o, b)
    g = lambda *q: [body(np.array(p, float)) for p in q]
    c = lambda name, *q, **k: [sk.id(i) for i in sk.chain(name, 'head', g(*q), **k)]
    sk.bangs = (c('bangL', (-.12, .74, .40), (-.13, .58, .42), kind='bang'), c('bangR', (.20, .74, .38), (.21, .58, .41), kind='bang'))
    sk.sideL = c('sideL', *[(-x, y, z) for x, y, z in SIDE], kind='lock')
    sk.sideR = c('sideR', *SIDE, kind='lock')
    sk.tail = c('tail', *TAIL, kind='tail')
    f = lambda name, root, pts, **k: [sk.id(i) for i in sk.chain(name, root, pts, **k)]
    line = lambda x0, x1, y0, y1, z0, z1, n, sag=0.0: [(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t - sag * np.sin(t * np.pi * .8)) for t in np.linspace(0, 1, n + 1)[1:]]
    sk.scA = f('scarfA', 'chest', line(.036, .150, 1.398, .378, -.150, -.150, 9, .10), kind='scarf')
    sk.scB = f('scarfB', 'chest', line(.012, -.085, 1.398, .558, -.140, -.140, 8, .10), kind='scarf')
    sk.skFR = f('skFR', 'hip', line(.10, .13, .95, .47, .10, .16, 3), kind='skirt')
    sk.skFL = f('skFL', 'hip', line(-.14, -.17, .95, .57, .06, .10, 3), kind='skirt')
    sk.skBR = f('skBR', 'hip', line(.09, .13, .94, .40, -.12, -.20, 3), kind='skirt')
    sk.skBL = f('skBL', 'hip', line(-.09, -.13, .94, .42, -.12, -.20, 3), kind='skirt')
    sk.sash = f('sash', 'hip', line(-.06, -.07, .97, .68, .11, .14, 3), kind='sash')
    sk.amul = f('amul', 'hip', [(.105, .975, .075), (.108, .90, .085)], kind='charm')
    return sk


def body(P):
    """머리 단위를 온몸 자리로"""
    P = np.array(P, float)
    P[..., 1] = squat(P[..., 1], .93)
    return P * H + [0, CHIN, Z0]


def neckW(sk):
    a, b, c = sk.id('chest'), sk.id('neck'), sk.id('head')

    def f(P):
        y, z = P[:, 1], P[:, 2]
        h = smooth(-.16, .04, y + clamp(z, 0, .2) * .5)
        n = smooth(-.42, -.22, y) * (1 - h)
        W = np.zeros((len(P), NB))
        W[:, c], W[:, b], W[:, a] = h, n, 1 - h - n
        return W
    return f


def put(m, s):
    """머리 단위로 만든 그물을 온몸에 붙인다"""
    A = np.concatenate(s.v['P'])
    s.morph = [(n, o, body(A[o:o + len(d)] + d) - body(A[o:o + len(d)])) for n, o, d in s.morph]
    for i in range(len(s.v['P'])):
        s.v['P'][i] = body(s.v['P'][i])
    return m.join(s)


def head_parts(m, sk):
    R = HERO
    hd = Head(**BOYH)
    s = Mesh()
    W = neckW(sk)
    fuv = lambda P: R['face'](*paint.face_uv(P))
    hd.mesh(s, W, fuv, FACE, nm=SKIN, line=lambda P: 1.0 - .75 * smooth(.10, .28, P[:, 2]) * smooth(.75, .6, P[:, 1]) * smooth(.30, .2, np.abs(P[:, 0])) * smooth(.02, .12, P[:, 1]))
    pic, mats = {k: R[k] for k in ('white', 'iris', 'lash', 'brow', 'rim', 'ink')}, dict(white=WHITE, rim=LASH, iris=IRIS, lash=LASH, brow=BROW)
    hd.eyes(s, W, pic, mats)
    hd.mouth(s, W, pic, mats)
    skin = lambda P: R['face'](np.full(len(P), .035), np.full(len(P), .30))
    hd.ears(s, W, skin, SKIN)
    put(m, s)
    return hd


def cyc(name):
    """그림판의 머릿결 가운데 한 줄을 골라 쓴다"""
    r = HERO[name]
    st = [0]

    def pick(w=.16, end=.98):
        a = (st[0] * .618) % 1 * (1 - w)
        st[0] += 1
        return lambda s, v: r(a + w * s, .02 + (end - .02) * v)
    return pick


def hair_parts(m, sk, hd):
    s = Mesh()
    A, B = cyc('hairA'), cyc('hairB')
    head = sk.id('head')
    tie = np.array([0, .855, -.425])
    yl = Curve([(0, .775), (.55, .74), (.95, .66), (1.25, .56), (1.5, .50), (1.75, .44), (2.1, .26), (2.6, .115), (3.1416, .085)])
    scalp(s, hd, tie, {head: 1}, lambda u, v: HERO['hairA'](u, .04 + .7 * v), HAIR, yl, off=.090)

    def on(x, y, o):
        """이마와 얼굴 앞 겉면에서 o 만큼 띄운 점"""
        p, n = hd.front(np.array([x]), np.array([y]))
        return (p + n * (o + .016 * smooth(.55, .85, np.array(y))))[0]

    def bang(q, w, top=None, bones=None, **k):
        """q: 앞에서 본 (x, y, 띄움). 정수리 쪽 두 점은 스스로 잇는다"""
        p = [on(*a) for a in q]
        x = q[0][0]
        a = np.array([x * .55, 1.062, .010]) if top is None else np.array(top, float)
        f = lambda P, v: chainW(P, v, head, bones) if bones else {head: 1}
        lock(s, [a] + p, w, f(None, None) if not bones else (lambda P, v: chainW(P, v, head, bones)), A(.17), HAIR, **k)

    L, R = sk.bangs
    # 띄운 높이에 두루 곱하는 부피
    at0 = polar(hd)
    at = lambda a, e, o: at0(a, e, o * .92)
    FRONT = np.array([0, .30, 1.0])

    def clump(q, w, bones, n=20, k=8, th=.34, bend=.14, face=None, pick=A, **o):
        """앞머리 한 뭉치. q 는 (앞에서 돌아간 각, 정수리에서 내려온 각, 띄움).
        face 를 주면 끝으로 갈수록 넓은 면이 그쪽을 바라본다"""
        P = np.array([at(*p) for p in q])
        up = None
        if face is not None:
            r = unit(P - [0, .50, -.05])
            t = np.linspace(0, 1, len(P))[:, None]
            up = unit(r * (1 - smooth(.30, .85, t)) + unit(np.asarray(face, float)) * smooth(.30, .85, t))
        o = {**dict(width=BLADE, ridge=.03, soft=.82), **o}
        lock(s, P, w, (lambda P, v: chainW(P, v, head, bones, .25)) if bones else {head: 1}, pick(.24), HAIR, n=n, k=k, th=th, bend=bend, up=up, cen=(0, .50, -.05), **o)
    # 앞머리: 가르마에서 크게 갈라져 이마를 쓸고, 끝이 갈고리처럼 바깥으로 휜다
    clump([(27, 8, .108), (58, 35, .160), (73, 59, .182), (81, 80, .184), (90, 94, .222), (100, 98, .352)], .112, R, face=(.38, .45, .80))
    clump([(-8, 8, .108), (-45, 36, .162), (-66, 60, .184), (-77, 82, .186), (-88, 98, .222), (-99, 103, .362)], .114, L, face=(-.38, .45, .80))
    clump([(20, 6, .110), (38, 32, .160), (48, 56, .172), (49, 78, .150), (55, 93, .130), (70, 99, .150)], .110, R)
    clump([(3, 6, .110), (-23, 32, .162), (-41, 56, .176), (-47, 79, .156), (-56, 95, .136), (-73, 102, .160)], .118, L)
    clump([(10, 6, .110), (15, 30, .158), (9, 54, .170), (0, 77, .142), (-3, 95, .106), (5, 107, .094)], .096, L)
    # 큰 뭉치 사이로 겹쳐 내려온 작은 뭉치
    clump([(4, 16, .092), (-9, 44, .172), (-20, 68, .170), (-25, 86, .134), (-20, 99, .104)], .046, L, n=14, k=6, th=.42)
    clump([(16, 16, .092), (26, 45, .170), (30, 68, .164), (27, 86, .130), (19, 97, .104)], .044, R, n=14, k=6, th=.42)
    # 앞머리 뒤로 이마 금을 가리는 짧은 속머리
    for i, a in enumerate((-64, -43, -20, 3, 22, 44, 66)):
        d, e = (4, -3, 5, -4, 2, -5, 3)[i], 70 + (4, -3, 1, 5, -2, 3, 0)[i]
        lock(s, [at(*p) for p in ((a * .55, 20, .088), (a * .86, 42, .108), (a, 58, .094), (a + d, e, .050))], .082, {head: 1}, A(.20, .46), HAIR, n=10, k=6, th=.26, bend=.12, back=.1, ao=(.45, .80), line=.7, width=[(0, .9), (.4, 1), (.72, .74), (.9, .36), (1, .02)], cen=(0, .50, -.05), soft=.5)
    # 정수리에서 옆으로 층층이 흘러 끝이 갈고리처럼 들린 머리. 앞에서 보면 머리 둘레가 톱니처럼 갈라진다
    for k, d in ((1, 0), (-1, 6)):
        F = (k * .42, .60, .66)
        clump([(k * 56, 12, .108), (k * 86, 33 + d, .172), (k * 99, 51 + d, .204), (k * 107, 63 + d, .262), (k * 113, 66 + d, .398)], .088, None, n=17, face=F, th=.38)
        clump([(k * 66, 24, .108), (k * 92, 53 + d, .184), (k * 104, 74 + d, .206), (k * 110, 87 + d, .258), (k * 116, 90 + d, .384)], .084, None, n=17, face=F, th=.38)
        F = (k * .45, .55, .60)
        clump([(k * 84, 26 + d, .100), (k * 116, 52 + d, .172), (k * 130, 71 + d, .196), (k * 139, 85 + d, .246), (k * 147, 88 + d, .352)], .080, None, n=16, face=F, th=.40)
        clump([(k * 78, 48 + d, .092), (k * 102, 76 + d, .160), (k * 110, 96 + d, .180), (k * 116, 110 + d, .222), (k * 121, 115 + d, .318)], .072, None, n=16, face=F, th=.42)
        # 관자놀이와 귀 뒤에서 묶은 데로 넘어간 머리
        for q, w0 in (([(74, 50, .092), (104, 52, .118), (134, 52, .122), (162, 50, .108), (176, 47, .080)], .078), ([(96, 82, .084), (122, 76, .112), (148, 66, .116), (168, 55, .100), (178, 48, .076)], .080), ([(126, 106, .076), (144, 94, .100), (160, 78, .106), (173, 62, .094), (179, 50, .074)], .070)):
            clump([(k * a, e, o) for a, e, o in q], w0, None, n=14, k=6, pick=lambda w: A(w, .60), th=.30, bend=.16, width=[(0, .30), (.16, .80), (.45, 1), (.78, .70), (1, .30)])
    # 귀 앞으로 내려와 턱 옆에서 안으로 휘는 옆머리
    for k, b, d in ((1, sk.sideR, 0), (-1, sk.sideL, .05)):
        f = nearW([(k * x, y, z) for x, y, z in SIDE], head, b)
        top = [k * .190, 1.045, .045]
        lock(s, [top, [k * .380, .800, .205], [k * .456, .560, .165], [k * .452, .320, .158], [k * .414, .110, .190], [k * .340, -.070 - d, .238]], .084, f, B(.2), HAIR, th=.34, width=[(0, .5), (.2, .9), (.42, 1), (.68, .82), (.87, .44), (1, .02)], n=20, ridge=.03, soft=.65)
        lock(s, [top, [k * .388, .790, .120], [k * .464, .550, .075], [k * .458, .330, .070], [k * .450, .160, .085], [k * .478, .040, .080]], .066, f, B(.2), HAIR, th=.36, n=16, ridge=.03, soft=.65)
        lock(s, [[k * .24, 1.02, .06], [k * .385, .770, .235], [k * .420, .560, .222], [k * .388, .400, .230], [k * .330, .270, .246]], .034, f, B(.12), HAIR, th=.42, n=13, soft=.4)
        # 귀 뒤와 목덜미의 잔머리. 끝이 바깥으로 들린다
        lock(s, [[k * .30, .44, -.20], [k * .325, .23, -.225], [k * .295, .05, -.225], [k * .335, -.075, -.215], [k * .415, -.120, -.200]], .056, {head: 1}, B(.14), HAIR, th=.4, n=12, soft=.3)
        lock(s, [[k * .16, .28, -.32], [k * .175, .09, -.292], [k * .140, -.060, -.272], [k * .170, -.180, -.262], [k * .235, -.235, -.262]], .050, {head: 1}, B(.14), HAIR, th=.4, n=12, soft=.3)
    # 정수리에서 솟았다 앞으로 휘는 두 올
    lock(s, [[.015, 1.040, -.03], [.030, 1.150, -.02], [.090, 1.215, .030], [.180, 1.205, .085], [.245, 1.135, .115]], .030, {head: 1}, A(.1), HAIR, th=.5, n=14, up=(-.2, .5, .8))
    lock(s, [[-.02, 1.035, -.04], [-.050, 1.115, -.045], [-.115, 1.135, -.010], [-.175, 1.090, .025]], .022, {head: 1}, A(.1), HAIR, th=.5, n=10, up=(.2, .5, .8))
    # 말총: 묶은 데서 잘록하고 한 번 크게 부풀었다가, 끝이 여러 갈래로 휘어 갈라진다
    b = sk.tail
    core = Path([[0, .855, -.440], [0, .968, -.590], [0, .960, -.765], [0, .745, -.915], [0, .380, -.965], [0, -.020, -.900], [0, -.420, -.805], [0, -.790, -.800], [0, -1.02, -.870]])
    along = alongW(core, TAIL, head, b)
    rng = np.random.default_rng(5)
    #  갈래, 퍼짐, 반폭, 끝의 휨, 굵기를 접는 정도, 길이들
    tiers = [(5, .124, .106, .20, .24, (.98, .74, .90, .68, .84)), (4, .050, .096, .13, .16, (1.0, .86, .93, .78)), (5, .196, .058, .15, .10, (.56, .72, .46, .64, .78))]
    for ti, (n, rad_, w, hook, bend, lens) in enumerate(tiers):
        for i in range(n):
            a = 2 * np.pi * (i + (.30, .5, .7)[ti]) / n + rng.normal() * .08
            l = lens[i]
            t = np.linspace(0, l, 13)
            c = core(t)
            tn = core.tan(t)
            e1 = np.tile([1.0, 0, 0], (13, 1))
            e2 = unit(np.cross(tn, e1))
            v = t / l
            fan = Curve([(0, .16), (.09, .74), (.26, 1.18), (.50, 1.14), (.76, .86), (1.0, .80)] if ti < 2 else [(0, .10), (.12, .40), (.32, .84), (.50, .98), (.76, .94), (1.0, .90)])(v) * rad_
            wave = .046 * np.sin(v * 5.6 + (0, 1.1, 2.4)[ti] + i * 1.3) * smooth(.20, .85, v)
            d = e1 * np.cos(a) + e2 * np.sin(a)
            # 끝은 저마다 다른 쪽으로 휘어 갈라진다
            hk = hook * smooth(.62, 1.0, v) ** 1.8 * (1 if (i + ti) % 3 or ti == 2 else -.55)
            q = c + e1 * (np.cos(a) * fan * 1.10 + wave)[:, None] + e2 * (np.sin(a) * fan * .95)[:, None] + d * [1, 0, 1] * hk[:, None]
            q[:, 1] += .42 * np.abs(hk)
            lock(s, q, w * (1 + .08 * rng.normal()), lambda P, v, l=l: along(v * l), B(.24, .98 * min(1, .10 + l)), HAIR, th=.40 if ti < 2 else .30, bend=bend, up=d + np.array([0, .10, -.10]), n=22 if ti < 2 else 15, k=8 if ti < 2 else 5, ridge=.05,
                 width=[(0, .36), (.08, .74), (.26, 1.0), (.55, .98), (.76, .70), (.90, .36), (1, .02)])
    # 붉은 끈 세 겹
    for i, (r, z) in enumerate(((.066, 0), (.073, .034), (.064, .068))):
        ring(s, core(np.array([.012 + z * .55]))[0], core.tan(np.array([.03 + z * .5]))[0], r, .022, {head: 1}, lambda u, v: HERO['cord'](.5 + 0 * u, .5 + 0 * v), CLOTH)
    put(m, s)


def ring(m, c, ax, r, t, W, uv, mat, nu=22, nv=8, squash=1.0, up=None):
    """둥근 고리"""
    ax = unit(np.asarray(ax, float))
    e1 = unit(np.cross(ax, [1.0, 0, 0] if abs(ax[0]) < .8 else [0, 1.0, 0]) if up is None else np.asarray(up, float))
    e2 = np.cross(ax, e1)

    def f(U, V):
        a, b = U * 2 * np.pi, V * 2 * np.pi
        d = e1 * np.cos(a)[..., None] + e2 * np.sin(a)[..., None]
        return c + d * (r + t * np.cos(b))[..., None] + ax * (t * squash * np.sin(b))[..., None]
    nu, nv = seg(nu, 7), seg(nv, 3)
    P, N, T, Q = sheet(f, nu, nv, period=True)
    k = ((P[1, 1] - c) - 0) @ N[1, 1]
    a = (np.arange(nu + 1) / nu * 2 * np.pi)[:, None]
    ctr = c + (e1 * np.cos(a) + e2 * np.sin(a)) * r
    if ((P - ctr[:, None]) * N).sum() < 0:
        N = -N
        T = T[:, ::-1]
    m.add(P, T, uv(Q[..., 0], Q[..., 1]), W, mat, N)
    return m


def chainW(P, v, root, bones, start=.0):
    """가닥을 따라 뼈줄에 무게를 나눈다"""
    W = np.zeros((len(P), NB))
    n = len(bones)
    x = clamp((v - start) / (1 - start)) * n
    ids = [root] + list(bones)
    i = np.minimum(x.astype(int), n - 1)
    f = x - i
    f = f * f * (3 - 2 * f)
    r = np.arange(len(P))
    W[r, np.array(ids)[i]] = 1 - f
    W[r, np.array(ids)[i + 1]] += f
    return W


def ease(x, root, bones):
    """x 가 j + .5 면 j 번째 마디 위. 그 앞뒤 반 칸씩에서 두 뼈가 섞인다"""
    n = len(bones)
    x = clamp(x, 0, n)
    ids = np.array([root] + list(bones))
    i = np.minimum(x.astype(int), n - 1)
    f = x - i
    f = f * f * (3 - 2 * f)
    W = np.zeros((len(x), NB))
    r = np.arange(len(x))
    W[r, ids[i]] = 1 - f
    W[r, ids[i + 1]] += f
    return W


def alongW(core, J, root, bones):
    """심을 두고 둘러선 가닥들. 심의 어디쯤인지(t)로 무게를 나누어 길고 짧은 가닥이 함께 휜다"""
    t = np.linspace(0, 1, 400)
    C = core(t)
    s = [t[np.argmin(np.linalg.norm(C - np.asarray(j, float), axis=1))] for j in J]
    n = len(J)
    xs, ys = np.r_[0, s, max(1.0, s[-1] + .1)], np.r_[0, np.arange(n) + .5, n]
    return lambda t_: ease(np.interp(np.asarray(t_, float), xs, ys), root, bones)


def nearW(J, root, bones):
    """마디를 이은 줄에서 가장 가까운 데로 무게를 나눈다"""
    J = np.asarray(J, float)
    A = np.vstack([2 * J[0] - J[1], J, 2 * J[-1] - J[-2]])

    def f(P, *_):
        P = np.asarray(P, float).reshape(-1, 3)
        u, best = np.zeros(len(P)), np.full(len(P), 1e9)
        for k in range(len(A) - 1):
            d = A[k + 1] - A[k]
            t = clamp((P - A[k]) @ d / (d @ d))
            q = np.linalg.norm(P - A[k] - t[:, None] * d, axis=1)
            on = q < best
            u[on], best[on] = k - 1 + t[on], q[on]
        return ease(u + .5, root, bones)
    return f


def build(fast=False):
    from hero_wear import Wear
    sk = skeleton()
    parts = {}
    # 가까이서 볼 몸, 뒤따라가며 볼 몸, 멀리서 볼 몸
    for name, k in (('a', 1.0), ('b', .5), ('c', .22)):
        LOD[0] = k
        m = Mesh()
        hd = head_parts(m, sk)
        hair_parts(m, sk, hd)
        Wear(m, sk).all()
        parts[name] = m
    LOD[0] = 1.0
    return dict(skel=sk, parts=parts, info=dict(alb='hero', msk='heromsk', face=HERO.norm('face')))
