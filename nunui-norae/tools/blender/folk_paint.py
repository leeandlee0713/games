"""마을 사람과 감시관의 그림판. 사람마다 색을 갈아입으므로 바탕은 흰빛으로 칠하고 둘째 색 자리는 재질판에 적는다"""
import numpy as np
from base import Curve, clamp, mix, smooth
from brush import SHADE, crease, drape, flame, grade, hems, scroll, sew
from fabric import Cloth
import paint
from layout import CELLS, FOLK as R
from paint import blob, curve, fbm, noise, oval, poly, rgb, stroke

K = .8


class Rag(Cloth):
    """물들일 천. 값 .8 이 온전한 색이다"""

    def __init__(self, r, wm, hm, seed=1, weave=0, v=.80):
        super().__init__(r, wm, hm, (v, v, v) if np.ndim(v) == 0 else v, weave, seed)
        self.M[..., 2] = 0

    def second(self, mask, v=1.0):
        k = clamp(mask)
        self.M[..., 2] += (v - self.M[..., 2]) * k
        return self

    def dark(self, mask, a=.5, col=(.72, .67, .77)):
        return self.mul(mask, col, a)

    def lite(self, mask, a=.5):
        return self.put(mask, (.96, .96, .95), a)

    def gilt(self, mask, v=.80):
        """금실이나 금박. 둘째 색으로 물들고 쇠처럼 빛난다"""
        self.second(mask)
        self.put(mask, (v, v, v), 1)
        return self.shine(mask, .92)

    def line(self, d, at, w=.0012, a=.6):
        """가장자리에서 at 만큼 떨어진 가는 금"""
        return self.dark(clamp((w - np.abs(d - at)) / self.px + .5), a, (.50, .43, .54))

    def band(self, d, a, b, second=True, edge=True, gilt=False):
        """가장자리에서 a..b 만큼 떨어진 띠"""
        p = self.px
        k = clamp((d - a) / p + .5) * clamp((b - d) / p + .5)
        if gilt:
            self.gilt(k)
        elif second:
            self.second(k)
            self.put(k, (K, K, K), .95)
        if edge:
            for e in (a, b):
                if e > 0:
                    self.line(d, e, .0009, .75)
        return k

    def stitch(self, pts, l=.013, w=.0011):
        """꿰맨 자국"""
        return sew(self, pts, l, w)

    def patch(self, x, y, w, h, rot=0.0, second=True):
        """덧댄 헝겊"""
        c, s = np.cos(rot), np.sin(rot)
        q = np.array([(-w, -h), (w, -h * .9), (w * .94, h), (-w * .96, h * .94)]) / 2 @ np.array([[c, s], [-s, c]]) + [x, y]
        self.dark(poly(self.X, self.Y, q + [.0025, .0035], self.px * 2.5), .55)
        k = poly(self.X, self.Y, q, self.px)
        if second:
            self.second(k, .55)
        self.put(k, (.82, .82, .82), 1)
        self.dark(k * smooth(-.2, .9, ((self.X - x) * s + (self.Y - y) * c) / h * 2), .40)
        m = q.mean(0)
        i = m + (q - m) * .80
        self.stitch(np.concatenate([i, i[:1]]), .0125, .0012)
        return self

    def folds(self, us, v0, v1, w=.010, k=.32, lean=0.0):
        """세로 주름. w 는 너비에 대한 비율"""
        n = len(us)
        for i, u in enumerate(us):
            f = 1 if u < .5 else -1
            x = u * self.wm
            d = lean * self.hm
            crease(self, [(x, v0 * self.hm), (x + d * .3 + .004 * f, mix(v0, v1, .4) * self.hm), (x + d, v1 * self.hm)], w * self.wm * 1.7, min(.9, k * 1.5), f * (1 if i % 3 else -1))
        return self

    def soil(self, a=.35, h=.25):
        """밑으로 갈수록 짙고 눈물에 젖은 자리"""
        self.mul(smooth(1 - h * 1.6, 1, self.V), (.80, .73, .72), a * .8)
        return self


def key(c, d, y0, h, step, w=.0016):
    """번개무늬 띠"""
    x = c.X
    for i in range(int(c.wm / step) + 1):
        a = i * step
        q = np.array([(0, 1), (0, 0), (.78, 0), (.78, .72), (.30, .72), (.30, .36), (.54, .36)]) * [step * .92, h] + [a, y0]
        c.second(stroke(x, d, q, w, c.px))
    return c


def maze(c, d, a, b, step, w=.0013, v=.0):
    """무늬색 띠 위에 바탕색으로 남긴 번개무늬"""
    h = b - a
    for i in range(-1, int(c.wm / step) + 2):
        q = np.array([(0, 1), (0, 0), (.78, 0), (.78, .74), (.28, .74), (.28, .36), (.54, .36)]) * [step * .92, h] + [i * step, a]
        c.second(stroke(c.X, d, q, w, c.px), v)
    return c


def lobes(x, y0, h, w, at=0.0):
    """구름 어깨 덧천의 물결진 아랫단. x 자리의 높이를 돌려준다"""
    t = ((x - at) / w + .5) % 1
    return y0 + h * np.sin(np.pi * np.clip(t, .02, .98)) ** .62


def yoke(c, q, tone=.40, lace=True):
    """다른 천으로 덧댄 어깨. q 는 자리마다의 아랫단 높이다. 아랫단에는 굵은 줄과 가는 줄을 두른다"""
    g = np.gradient(q, axis=1) / c.px
    d = (q - c.Y) / np.sqrt(1 + np.minimum(np.abs(g), 2.2) ** 2)
    p = c.px
    on = clamp(d / p + .5)
    c.dark(clamp(.5 - d / p) * clamp(1 + d / .013) ** 1.5, .50)
    c.second(on, tone)
    k = on * clamp((.0052 - d) / p + .5)
    c.second(k).put(k, (K, K, K), .85)
    c.line(d, .0052, .0008, .75)
    c.line(d, 0, .0009, .85)
    if lace:
        k = clamp((.0011 - np.abs(d - .0108)) / p + .5)
        c.second(k, .95).put(k, (K, K, K), .6)
    return d


def ruyi(c, x, y, r, w=.0016, v=1.0):
    """마주 감긴 구름 두 송이"""
    for s in (-1, 1):
        P = scroll((x + s * r * 1.02, y), r, s, 1.2, .92, .55)
        k = stroke(c.X, c.Y, P, w * np.concatenate([np.linspace(.5, 1, 16), np.linspace(1, .55, 39)]), c.px * 1.1)
        c.second(k, v).put(k, (K, K, K), .85)
    return c


def blaze(c, d, y0, h, n, tone=.36, rim=.85, seed=3, x0=0.0, x1=None, wide=.60):
    """단에서 피어오르는 불길. 물 빠진 빛의 속과 또렷한 테두리, 그 안에 작은 불꽃 한 겹"""
    g = np.random.default_rng(seed)
    x1 = c.wm if x1 is None else x1
    w = (x1 - x0) / n
    big, low = np.zeros(c.X.shape), np.zeros(c.X.shape)

    def tongue(x, H, W, side):
        """뿌리가 단 밑에 잠긴 불꽃 한 잎. 끝이 한쪽으로 휜다"""
        t = np.linspace(0, 1, 26)
        m = x + side * H * (.30 * np.sin(t * 2.6) * t ** .8 - .16 * t)
        q = W * (1 - t) ** .80 * (1 + .55 * np.sin(np.pi * t) * (1 - t))
        y = y0 - .10 * h + H * t
        return poly(c.X, d, np.concatenate([np.stack([m - q, y], -1), np.stack([m + q, y], -1)[::-1]]), c.px * 1.2)
    for i in range(n):
        s = (1, -1, 1, 1, -1)[i % 5]
        H = h * ((.66, 1.06, .78, .94, .58)[i % 5] + .07 * g.normal())
        x = x0 + (i + .5 + .08 * g.normal()) * w
        big = np.maximum(big, tongue(x, H, w * wide, s))
        low = np.maximum(low, tongue(x - s * w * .06, H * .56, w * wide * .52, s))
    big = big * clamp((d - y0) / c.px + .5)
    low = low * clamp((d - y0) / c.px + .5)
    c.second(big, tone)
    if rim:
        e = clamp(np.hypot(*np.gradient(big)) * 1.6) * (d > y0 + c.px * 1.5)
        c.second(e, rim)
        c.put(e, (K, K, K), .5)
    c.second(low, min(1, tone * 1.9))
    return c


def cloud(c, x, y, r, flip=1, w=.0018, gilt=False, tail=2.4):
    """구름무늬 한 송이"""
    P = scroll((x, y), r, flip, tail=tail)
    ww = w * np.concatenate([np.linspace(.2, 1, 16), np.linspace(1, .6, 39)])
    k = stroke(c.X, c.Y, P, ww, c.px * 1.1)
    return c.gilt(k) if gilt else c.second(k).put(k, (K, K, K), .9)


def crest(c, x, y, r, a=1.0, gilt=False):
    """무림맹의 표식: 겹고리와 네 갈래 별"""
    X, Y = c.X - x, c.Y - y
    q = np.hypot(X, Y)
    p = c.px
    k = clamp((q - r * .90) / p + .5) * clamp((r - q) / p + .5) + clamp((q - r * .72) / p + .5) * clamp((r * .77 - q) / p + .5)
    P = []
    for i in range(8):
        t = i * np.pi / 4 - np.pi / 2
        P.append((np.cos(t) * r * (.62 if i % 2 == 0 else .20), np.sin(t) * r * (.62 if i % 2 == 0 else .20)))
    k = clamp(k + poly(X, Y, P, p)) * a
    return c.gilt(k) if gilt else c.second(k).put(k, (K, K, K), .9)


def fire(c, x, y, h, a=.8):
    """빛바랜 성화 무늬"""
    k = np.zeros(c.X.shape)
    for dx, dh, w, b in ((0, 1.0, .20, .16), (-.24, .62, .15, -.20), (.25, .66, .15, .24), (-.44, .34, .10, -.26), (.44, .36, .10, .28)):
        k = np.maximum(k, poly(c.X, c.Y, flame(x + dx * h, y + abs(dx) * h * .22, h * dh, h * w, b), c.px))
    k = k * (1 - poly(c.X, c.Y, flame(x + .01 * h, y - .10 * h, h * .46, h * .085, .16), c.px))
    g = c.Y - (y + .13 * h)
    k = np.maximum(k, clamp((.030 * h - np.abs(g + .10 * h * (1 - ((c.X - x) / (.52 * h)) ** 2) * -1)) / c.px + .5) * (np.abs(c.X - x) < .50 * h))
    c.second(k * a)
    return c.put(k, (K, K, K), a)


# ── 얼굴 ──
HEADS = {}


def shape(k):
    """머리꼴 하나의 눈과 입의 자리, 턱 금"""
    if k not in HEADS:
        import folk_head
        from head import Head
        h = Head(**folk_head.ARGS[k])
        HEADS[k] = dict(eye=h.eye, lip=h.lip, chin=h.chin())
    return HEADS[k]


# 칸마다 머리꼴과 살갗. 순서는 layout.CELLS 와 같다
FACES = [
    # 여자 열: 막소홍, 달래, 한설, 서문란, 청아, 여화, 방 유모, 은씨, 화영, 당소교
    ('W1', dict(blush=.26, lip='#c0705f', lipk=.42, tk=.42, dirt=.05)),
    ('W2', dict(blush=.62, lip='#dc7f74', lipk=.38, cold=.8, tk=.40)),
    ('W3', dict(blush=.20, lip='#d0867c', lipk=.36, tired=.55, tk=.45)),
    ('W4', dict(blush=.16, lip='#c26a62', lipk=.50, tk=.50, tint='#dd8f80')),
    ('W5', dict(blush=.52, lip='#dc8276', lipk=.36, cold=.7, tk=.48, tint='#ef9a72')),
    ('W6', dict(blush=.08, lip='#b56f6c', lipk=.44, tired=.75, tk=.55, tint='#c98792')),
    ('W7', dict(blush=.58, lip='#c97468', lipk=.42, cold=.6, tk=.36)),
    ('W8', dict(blush=.12, lip='#cb908a', lipk=.30, weep=.9, tired=.35, tk=.42, tint='#e39a8e')),
    ('W9', dict(blush=.14, lip='#b8332f', lipk=1.15, tk=.95, tint='#cf5442')),
    ('W10', dict(blush=.38, lip='#df7c74', lipk=.52, tk=.55)),
    # 사내: 순한 중년, 늙어 가는 중년, 흉터 있는 장사, 외눈의 옛 무인
    ('M2', dict(blush=.08, old=.34, stub=.34, dirt=.10, lipk=.18, tk=.28, bridge=.6)), ('M2', dict(blush=.05, old=.58, stub=.22, dirt=.14, lipk=.15, tk=.25, bridge=.6)),
    ('M3', dict(blush=.12, old=.26, stub=.34, dirt=.08, lipk=.18, tk=.28, bridge=.7, scar=[([(.262, .600), (.215, .47), (.155, .30), (.120, .17)], .0046)])),
    ('M3', dict(blush=.08, old=.38, stub=.30, lipk=.18, tk=.28, bridge=.7, scar=[([(-.30, .62), (-.20, .42), (-.13, .20)], .0046)])),
    # 노인: 웃는 노인, 야윈 노인, 불에 덴 장로, 할머니 둘
    ('O1', dict(blush=.30, old=1.0, lipk=.15, tk=.25)), ('O2', dict(blush=.10, old=1.10, stub=.10, dirt=.08, lipk=.12, tk=.22, tired=.4)), ('O2', dict(blush=.06, old=1.05, lipk=.12, tk=.22, burn=1)),
    ('O3', dict(blush=.28, old=.95, lip='#b9786c', lipk=.28, tk=.25)), ('O4', dict(blush=.36, old=.72, lip='#c27c70', lipk=.34, tk=.32)),
    # 주름과 흉터가 없는 얼굴: 청년, 칼날 같은 얼굴, 거친 사내, 둥근 사내, 아이 넷
    ('M1', dict(blush=.10, lipk=.20, tk=.30, bridge=.4)), ('M4', dict(blush=.03, lip='#c98a7c', lipk=.22, tk=.40, bridge=.8)), ('M5', dict(blush=.10, stub=.24, lipk=.16, tk=.26, bridge=.7)), ('M6', dict(blush=.42, stub=.32, lipk=.18, tk=.26, bridge=.3)),
    ('K1', dict(blush=.66, cold=1.0, lipk=.30, tk=.34)), ('K2', dict(blush=.78, cold=1.0, lipk=.26, tk=.30, dirt=.14)), ('K3', dict(blush=.58, cold=.9, lipk=.32, tk=.40)), ('K4', dict(blush=.60, cold=1.0, lipk=.24, tk=.30, dirt=.10)),
]


def face(r, h, o):
    o = dict(o)
    burn = o.pop('burn', 0)
    S = 2
    c = paint.face(r.w * S, r.h * S, shape(h), skin='#fff5ec', **o)
    if burn:
        U, V = np.meshgrid((np.arange(r.w * S) + .5) / (r.w * S), (np.arange(r.h * S) + .5) / (r.h * S))
        n = fbm(U * 7, V * 7, 5, 4)
        k = smooth(.71, .78, U + n * .15) * smooth(.95, .70, V)
        c += (np.array([.88, .62, .55]) * (1 + .12 * noise(U * 26, V * 22, 3))[..., None] - c) * (k * .50)[..., None]
    c = (c[::2, ::2] + c[1::2, ::2] + c[::2, 1::2] + c[1::2, 1::2]) / 4
    M = np.zeros_like(c)
    M[:] = [0, .5, 0]
    M[..., 2] = paint.ridge(r.w, r.h)
    return c * K, M


def eyes(r, k):
    if k == 'iris':
        a = paint.iris(r.w, top='#232327', mid='#7e7e82', low='#ffffff', rim='#1f1f23', pupil='#101012', glow='#ffffff')
        # 반짝임과 아래쪽 밝은 데는 눈빛이 아니라 흰빛이다
        t = (np.arange(r.w) + .5) / r.w * 2 - 1
        X, Y = np.meshgrid(t, t)
        M = np.zeros_like(a)
        M[..., 1] = .5
        g, q = paint.glints(X, Y, 2 / r.w)
        M[..., 2] = clamp(g + .85 * q + .38 * clamp((1 - np.hypot(X / .60, (Y - .52) / .40)) / .34))
        return a * K, M
    if k == 'white':
        return paint.white(r.w, r.h)
    if k == 'lash':
        return paint.lash(r.w, r.h)
    if k == 'ink':
        return paint.ink(r.w, r.h)
    if k == 'brow':
        return np.ones((r.h, r.w, 3)) * .54
    return np.ones((r.h, r.w, 3)) * np.array([.80, .47, .42])


def hair(r, seed, end):
    c, m = paint.hair(r.w, r.h, '#838187', '#716e76', end, seed, .74, .50)
    return clamp(c * 1.10), m


# ── 옷 ──
def jack(r, fine=False):
    """여미는 저고리. U=0 이 겉섶 가장자리, .5 가 등. fine 은 두루마기와 여자 저고리에 쓰는 수놓은 것"""
    c = Rag(r, .95, .46, 31)
    if fine:
        # 띠 위로 피어오르는 빛바랜 불길
        blaze(c, .372 - c.Y, .0, .085, 11, .22, .42, 6)
    grade(c, .40, v0=.35)
    c.dark(smooth(.14, 0, c.V), .45)
    # 겨드랑에서 허리로 모이는 주름
    for q, w, k, f in (([(.205, .115), (.140, .270), (.040, .430)], .034, .62, 1), ([(.215, .150), (.175, .300), (.105, .455)], .028, .50, 1), ([(.175, .070), (.120, .150), (.060, .235)], .022, .36, 1),
                       ([(.262, .120), (.300, .280), (.318, .455)], .032, .58, -1), ([(.285, .220), (.340, .340), (.368, .460)], .024, .42, -1),
                       ([(.668, .120), (.640, .270), (.626, .455)], .032, .58, 1), ([(.650, .240), (.600, .350), (.575, .460)], .024, .42, 1),
                       ([(.730, .115), (.790, .250), (.880, .420)], .034, .58, -1), ([(.722, .160), (.752, .310), (.810, .455)], .026, .48, -1),
                       ([(.430, .080), (.448, .230), (.440, .455)], .026, .34, -1), ([(.520, .090), (.505, .240), (.512, .455)], .026, .34, 1)):
        crease(c, q, w, k, f)
    r_ = np.random.default_rng(3)
    for u in np.linspace(.03, .97, 21):
        x = u * c.wm + r_.normal() * .006
        crease(c, [(x, .46 - .05 - .045 * r_.random()), (x + .004, .47)], .016, .55, 1 if r_.random() < .5 else -1)
    if fine:
        # 깃을 따라 흐르는 가는 줄과 가슴, 등의 구름
        c.band(c.X, .0275, .0305, edge=False)
        for x, y, q, f, w in ((.150, .205, .0215, -1, .0024), (.112, .238, .0150, 1, .0020), (.185, .243, .0130, -1, .0018), (.128, .172, .0105, 1, .0015),
                              (.385, .205, .0190, 1, .0022), (.418, .236, .0125, -1, .0018), (.565, .205, .0190, -1, .0022), (.532, .236, .0125, 1, .0018), (.820, .215, .0190, 1, .0022), (.785, .246, .0125, -1, .0018)):
            cloud(c, x, y, q, f, w, tail=2.1)
        fire(c, .475, .225, .100, .85)
    else:
        q = lobes(c.X, .112, .026, .145, .475)
        yoke(c, q)
        for x in (.040, .185, .330, .475, .620, .765, .910):
            ruyi(c, x, .102, .0105, .0015)
        fire(c, .475, .285, .108, .85)
        c.band(c.X, .0275, .0305, edge=False)
        for u in (.338, .628):
            c.stitch([(u * c.wm, .155), (u * c.wm + .004, .44)])
    c.band(c.X, -1, .013)
    c.patch(.245, .335, .075, .070, .12)
    c.patch(.690, .300, .070, .080, -.14)
    return c.out()


def jack2(r):
    return jack(r, True)


def collar(r):
    """깃. 양 가장자리에 무늬색 줄을 두르고 가운데에 마름모를 드문드문 놓았다"""
    c = Rag(r, .95, .036, 32)
    grade(c, .30, v0=0, v1=1)
    for d in (c.Y, c.hm - c.Y):
        c.band(d, .0016, .0062, edge=False)
        c.line(d, .0062, .0009, .8)
        c.line(d, .0012, .0008, .7)
    x = (c.X + .019) % .038 - .019
    q = np.abs(x) / .0085 + np.abs(c.Y - .018) / .0060
    k = clamp((1 - q) * .0049 / c.px + .5) * clamp((q - .40) * .0049 / c.px + .5)
    c.second(k, .85).put(k, (K, K, K), .6)
    return c.out()


def neck(r):
    """감시관의 곧게 선 깃"""
    c = Rag(r, .42, .055, 78)
    grade(c, .35, v0=0, v1=1)
    c.dark(np.exp(-((c.U - .5) / .10) ** 2), .20)
    for s in (0, 1):
        for x, q, f, w in ((.036, .0098, 1, .0013), (.073, .0072, -1, .0011), (.103, .0055, 1, .0009)):
            cloud(c, c.wm - x if s else x, .029, q, -f if s else f, w, True, 1.5)
    c.gilt(clamp((.0010 - np.abs(c.Y - .0475)) / c.px + .5))
    return c.out()


def sleeve(r):
    """긴소매. V=1 이 소맷부리, U=.25 가 앞쪽"""
    c = Rag(r, .42, .50, 33)
    grade(c, .30, v0=.5)
    c.dark(smooth(.16, 0, c.V) * smooth(.9, .4, np.abs(c.U - .5) * 2), .35)
    e = .575 * c.hm
    for x0, x1, y, dy, w, k, f in ((.030, .190, 0, .012, .020, .62, 1), (.055, .215, .028, .020, .022, .55, 1), (.025, .165, -.032, -.004, .018, .48, -1), (.250, .380, .006, .016, .018, .36, 1), (.040, .180, .062, .026, .016, .36, 1), (.060, .200, -.070, -.018, .018, .32, -1)):
        crease(c, [(x0, e + y), (mix(x0, x1, .5), e + y + dy), (x1, e + y + dy * .3)], w, k, f)
    for u, k in ((.30, .34), (.62, .30), (.86, .30)):
        crease(c, [(u * c.wm, .05), (u * c.wm + .010, .14), (u * c.wm - .004, .23)], .022, k, 1)
    for u, k in ((.18, .40), (.52, .34), (.80, .36)):
        crease(c, [(u * c.wm, .335), (u * c.wm + .006, .40), (u * c.wm + .002, .462)], .020, k, -1)
    # 어깨 덧천의 끝자락. 저고리의 것과 이어진다
    q = lobes(c.X, .084, .034, .21, 0)
    yoke(c, q)
    for x in (0, .21, .42):
        ruyi(c, x, .080, .0135, .0018)
    # 소맷부리: 번개무늬를 두른 넓은 단과 그 위로 피어오르는 불길
    d = c.hm - c.Y
    blaze(c, d, .0415, .048, 9, .30, .75, 5)
    c.band(d, -1, .0345)
    maze(c, d, .0095, .0245, .030)
    c.line(d, .0050, .0008, .5)
    c.line(d, .0295, .0008, .5)
    c.band(d, .0390, .0415, edge=False)
    c.patch(.345, e - .012, .072, .080, .10)
    return c.loop(.03).out()


def skirt(r):
    """넓은 치마. 주름마다 결이 있고 밑단에 무늬 띠를 둘렀다"""
    c = Rag(r, 1.75, .92, 34)
    n = 18
    t = (c.U * n) % 1
    v = smooth(.0, .16, c.V)
    c.dark(clamp(t / (c.px * n / c.wm)) * clamp(1 - t / .34) ** 1.5 * v, .95)
    c.lite(clamp(1 - np.abs(t - .97) / .05) * v, .45)
    c.dark(clamp((.012 - np.abs(t - .012)) / .02 + .5) * v, .45, (.55, .48, .60))
    c.dark(smooth(.62, .92, t) * smooth(1, .92, t) * v, .22)
    grade(c, .38, v0=.2)
    d = c.hm - c.Y
    c.band(d, -1, .012)
    c.band(d, .064, .071)
    key(c, d, .021, .032, .054)
    blaze(c, d, .071, .125, n + 5, .30, .75, 7)
    c.soil(.30, .16)
    c.patch(.66, .56, .10, .10, .1)
    c.patch(1.38, .40, .09, .11, -.12)
    return c.out()


def robe(r):
    """긴 겉옷의 아랫자락. U=0 이 겉섶"""
    c = Rag(r, 1.20, .62, 35)
    grade(c, .42)
    drape(c, (.05, .115, .19, .255, .33, .40, .47, .54, .60, .68, .745, .82, .89, .95), .0, 1.03, .040, .62, .012, 5)
    d = np.minimum(c.hm - c.Y, c.X)
    c.band(d, -1, .019)
    c.band(d, .027, .0305)
    blaze(c, c.hm - c.Y, .0305, .165, 15, .30, .75, 9, .03)
    c.soil(.30, .18)
    for i in range(9):
        cloud(c, .13 + i * .125, c.hm - .068, .014, 1 if i % 2 else -1, .0019)
    c.patch(.38, .27, .085, .090, .14)
    c.patch(.90, .20, .080, .095, -.1)
    return c.out()


def tails(r):
    """짧은 저고리 자락"""
    c = Rag(r, 1.10, .30, 36)
    grade(c, .40)
    drape(c, np.linspace(.04, .96, 17), -.02, 1.04, .034, .66, .008, 9)
    d = c.hm - c.Y
    blaze(c, d, .0465, .072, 17, .28, .70, 4)
    c.band(d, -1, .0125)
    key(c, d, .0185, .0190, .034, .0014)
    c.band(d, .0430, .0465, edge=False)
    c.patch(.32, .13, .075, .070, -.1)
    return c.out()


def pants(r):
    c = Rag(r, .46, .62, 37)
    grade(c, .35, v0=.4)
    drape(c, (.10, .30, .55, .80), .0, .58, .034, .40, .010, 4)
    for x0, x1, v, dy, k, f in ((.02, .20, .60, .02, .5, 1), (.05, .24, .66, .025, .6, 1), (.24, .44, .70, .02, .5, -1), (.02, .19, .76, .03, .62, 1), (.20, .42, .80, .02, .55, -1), (.05, .24, .85, .025, .6, 1), (.26, .45, .90, .02, .5, 1), (.02, .20, .94, .02, .5, -1)):
        crease(c, [(x0, v * c.hm), (mix(x0, x1, .5), v * c.hm + dy), (x1, v * c.hm + dy * .2)], .022, k, f)
    c.patch(.115, .345, .090, .100, .08)
    return c.out()


def wraps(r):
    """다리에 감은 베. 한 줄이 한 바퀴다"""
    c = Rag(r, .30, .38, 38)
    s = (c.V * 10) % 1
    c.dark(clamp(1 - s / .46) ** 1.5, .80)
    c.dark(clamp((.040 - s) / .03 + .5), .5, (.52, .45, .56))
    c.lite(smooth(.84, .96, s), .5)
    g = np.random.default_rng(3)
    for i in range(10):
        for j in range(3):
            u, y = g.random(), (i + .25) / 10
            crease(c, [(u * .30, y * .38), (u * .30 + .012, (y + .035) * .38), (u * .30 + .020, (y + .07) * .38)], .010, .42, 1 if j % 2 else -1)
    grade(c, .30)
    return c.loop().out()


def sock(r):
    """버선"""
    c = Rag(r, .28, .22, 75)
    grade(c, .30, v0=.3)
    for q in ([(.02, .02), (.07, .035), (.13, .025)], [(.14, .045), (.20, .055), (.27, .040)], [(.01, .070), (.05, .080), (.10, .072)], [(.18, .085), (.23, .095), (.27, .085)]):
        crease(c, q, .014, .55, 1)
    c.line(np.abs(c.X - .0), .0, .0012, .5)
    return c.loop().out()


def straw2(r):
    """꼰 새끼"""
    c = Rag(r, .60, .06, 76)
    s = (c.X / .012 + c.Y / .030) % 1
    c.dark(clamp(1 - s / .40) ** 1.2, .75, (.66, .55, .50))
    c.lite(smooth(.55, .75, s) * smooth(.95, .8, s), .45)
    return c.out()


def gslv(r):
    """감시관의 부푼 소매. 토시 위에서 모인다"""
    c = Rag(r, .42, .50, 77)
    grade(c, .30, v0=.2, v1=.62)
    c.dark(smooth(.14, 0, c.V), .30)
    y0, y1 = .16, .60
    for i, u in enumerate((.04, .13, .22, .31, .40, .49, .58, .67, .76, .85, .94)):
        x = u * c.wm
        h = (.30, .20, .26, .17, .28)[i % 5]
        crease(c, [(x + (.5 - u) * .010, y1 * c.hm), (x + .003 * (i % 3 - 1), (y1 - h * .5) * c.hm), (x + .012 * (i % 3 - 1), (y1 - h) * c.hm)], .020, .70, 1 if i % 2 else -1)
    for x0, x1, y, dy in ((.03, .17, .20, .02), (.24, .38, .24, .02), (.06, .20, .27, .03)):
        crease(c, [(x0, y * c.hm + .02), (mix(x0, x1, .5), y * c.hm + .02 + dy), (x1, y * c.hm + .02 + dy * .3)], .024, .36, 1)
    return c.out()


def boot(r):
    c = Rag(r, .34, .56, 40)
    c.M[..., 0] = .42
    grade(c, .30, v0=.55)
    for v, x0, x1, k, f in ((.47, .02, .19, .55, 1), (.505, .06, .24, .60, 1), (.54, .15, .33, .50, -1), (.575, .01, .16, .55, 1), (.61, .10, .28, .5, -1)):
        crease(c, [(x0, .56 * v), (mix(x0, x1, .5), .56 * v + .012), (x1, .56 * v + .002)], .018, k, f, lite=.8)
    for u in (.12, .62):
        crease(c, [(u * .34, .05), (u * .34 + .006, .14), (u * .34, .24)], .026, .36, 1, lite=.6)
    c.band(c.Y, -1, .026)
    c.line(c.Y, .0325, .0009, .5)
    c.line(c.Y, .56 * .745, .0010, .7)
    c.lite(clamp((.0010 - np.abs(c.Y - .56 * .745 - .0022)) / c.px + .5), .45)
    c.line(c.Y, .56 * .915, .0010, .7)
    return c.out()


def sash(r):
    """여러 겹 감은 허리띠"""
    c = Rag(r, .85, .095, 41)
    g = np.random.default_rng(4)
    for i, (y, f) in enumerate(((.018, 1), (.036, 1), (.055, 1), (.074, 1))):
        q = [(-.02, y), (.20, y + .006 * g.normal()), (.44, y + .005 * g.normal()), (.66, y + .006 * g.normal()), (.87, y)]
        crease(c, q, .017, .75, f, lite=.5, n=60, raw=True)
    for x in np.linspace(.03, .80, 9):
        y = .012 + .06 * g.random()
        crease(c, [(x, y), (x + .035, y + .010), (x + .080, y + .006)], .010, .5, 1)
    d = np.minimum(c.Y, c.hm - c.Y)
    c.band(d, -1, .0055)
    return c.loop().out()


def belt(r):
    c = Rag(r, .80, .036, 42)
    c.M[..., 0] = .42
    grade(c, .30, v0=0)
    for y in (.0052, .0308):
        c.line(c.Y, y, .0010, .7)
        c.lite(clamp((.0008 - np.abs(c.Y - y - .0018)) / c.px + .5), .4)
    for i in range(20):
        k = oval(c.X, c.Y, (.02 + i * .04, .018), (.0052, .0052), c.px)
        c.dark(oval(c.X, c.Y, (.0208 + i * .04, .0195), (.0066, .0066), c.px * 1.5), .6)
        c.gilt(k)
    return c.out()


def end(r):
    c = Rag(r, .075, .34, 43)
    grade(c, .40)
    crease(c, [(.022, 0), (.020, .16), (.026, .35)], .022, .55, 1)
    crease(c, [(.052, .02), (.055, .18), (.048, .35)], .020, .50, -1)
    d = np.minimum(c.hm - c.Y, np.minimum(c.X, c.wm - c.X))
    c.band(d, -1, .0050)
    c.band(c.hm - c.Y, .034, .044)
    return c.out()


def shawl(r):
    """격자무늬 두르개. 밑단에 술이 달린다"""
    c = Rag(r, 1.25, .34, 44)
    for p, w, o in ((.125, .016, 0), (.125, .0030, .030), (.125, .0030, -.030)):
        kx = clamp((w - np.abs((c.X + o) % p - p / 2)) / c.px + .5)
        ky = clamp((w - np.abs((c.Y + o) % p - p / 2)) / c.px + .5)
        c.second(np.maximum(kx, ky), .62)
        c.second(kx * ky, 1)
    grade(c, .35)
    drape(c, np.linspace(.03, .97, 13), -.02, .9, .044, .55, .012, 21)
    d = c.hm - c.Y
    c.band(d, .042, .052)
    s = np.abs((c.X / .0125) % 1 - .5) * 2
    k = clamp((.042 - d) / c.px + .5)
    c.dark(k * smooth(.55, .85, s), .9, (.50, .44, .52))
    c.lite(k * smooth(.45, .1, s), .35)
    return c.out()


def muff(r, wm=.75, hm=.18, tail=False):
    c = Rag(r, wm, hm, 45)
    if tail:
        grade(c, .35)
        drape(c, (.22, .50, .78), -.02, 1.02, .045, .58, .008, 2)
        d = c.hm - c.Y
        c.band(np.minimum(c.X, c.wm - c.X), -1, .0055)
        for a in (.050, .070):
            c.band(d, a, a + .010)
        s = np.abs((c.X / .0105) % 1 - .5) * 2
        k = clamp((.036 - d) / c.px + .5)
        c.dark(k * smooth(.5, .85, s), .9, (.50, .44, .52))
    else:
        # 목을 감아 도는 굵은 주름. 골은 어둡고 등은 밝다
        for i in range(8):
            y = (i + .5) / 8
            w_ = y + .050 * np.sin(c.U * 9 + i * 1.3)
            k = .35 + .65 * smooth(-.25, .45, noise(c.U * 7, c.V * 0 + i * 3.1, 9))
            c.dark(np.exp(-((c.V - w_) / .030) ** 2) * k, .66)
            c.dark(smooth(.075, .0, c.V - w_) * smooth(-.012, .004, c.V - w_) * k, .30)
            c.lite(np.exp(-((c.V - w_ + .045) / .020) ** 2) * k, .40)
    return c.loop().out()


def fur(r):
    """털 바탕. 부드러운 결만 살짝 보인다"""
    c = Rag(r, .16, .13, 46, 0, .80)
    c.second(smooth(.70, .0, c.V), .55)
    g = np.random.default_rng(2)
    for i in range(9):
        x, y = .16 * g.random(), .02 + .09 * g.random()
        c.dark(stroke(c.X, c.Y, curve([(x, y), (x + .003, y + .012), (x + .001, y + .026)], 12), .0011 * np.sin(np.linspace(.2, 3, 12)), c.px * 1.3), .35, (.84, .78, .82))
    return c.out()


def fleece(r):
    """털 뭉치 넷이 나란히 있는 칸. 세로는 뿌리에서 끝, 가운데가 뾰족한 끝이다"""
    c = Rag(r, .16, .055, 78, 0, .80)
    # 위층 털에 덮여 그늘진 뿌리에서 밝은 끝으로
    c.second(smooth(.78, .28, c.V), .75)
    c.dark(smooth(.60, .26, c.V), .46, (.78, .71, .80))
    c.lite(smooth(.55, .95, c.V), .42)
    g = np.random.default_rng(9)
    x = c.X / .04
    i, u = np.floor(np.clip(x, 0, 3.999)), x % 1
    # 뭉치마다 한쪽이 살짝 그늘진 두 톤
    e = .56 + .10 * np.sin(c.V * 3.1 + i * 1.7) - .06 * i % .12
    c.dark(clamp((u - e) / .05 + .5) * smooth(1.0, .80, c.V), .30, (.80, .74, .82))
    for i in range(4):
        for x0, x1, v0, k in (((.22, .42, .34, .9), (.40, .47, .52, .7)), ((.30, .45, .30, .9), (.72, .57, .46, .8)), ((.18, .38, .42, .8), (.44, .50, .36, .9), (.80, .62, .54, .7)), ((.34, .47, .44, .9), (.66, .55, .32, .8)))[i]:
            x0, x1 = x0 + g.normal() * .02, x1 + g.normal() * .01
            q = curve([((i + x0) * .04, v0 * c.hm), ((i + mix(x0, x1, .55)) * .04, mix(v0, 1, .5) * c.hm), ((i + x1) * .04, .97 * c.hm)], 16)
            c.dark(stroke(c.X, c.Y, q, np.r_[np.linspace(.0002, .0011, 8), np.linspace(.0011, .0003, 8)], c.px * 1.2), k * .70, (.74, .66, .74))
    return c.out()


def tassel(r):
    """실을 모아 만든 술 한 가닥"""
    c = Rag(r, .06, .20, 74)
    grade(c, .40, v0=.35)
    for x, k in ((.012, .5), (.022, .8), (.033, .6), (.045, .8)):
        c.dark(stroke(c.X, c.Y, curve([(x, .02), (x + .003, .10), (.5 * x + .015, .20)], 16), .0012, c.px * 1.2), k)
    c.lite(smooth(.02, .06, c.V) * smooth(.14, .08, c.V), .4)
    return c.out()


def straw(r):
    c = Rag(r, .90, .40, 47, 0, rgb('#dcbd80'))
    a = (c.U * 46) % 1
    b = (c.V * 13) % 1
    c.dark(clamp(1 - a / .35), .55, (.68, .56, .48))
    c.lite(smooth(.45, .6, a) * smooth(.85, .7, a), .35)
    c.dark(clamp(1 - b / .20), .80, (.60, .47, .42))
    c.lite(smooth(.86, .97, b), .35)
    c.mul(smooth(.90, .905, c.V), (.72, .42, .36), .85)
    return c.out()


def hat(r):
    """머리쓰개 천"""
    c = Rag(r, .60, .50, 48)
    grade(c, .35, v0=.3)
    g = np.random.default_rng(6)
    for i, u in enumerate(np.linspace(.04, .96, 13)):
        x = u * c.wm
        crease(c, [(x + .010 * g.normal(), .03 + .16 * g.random()), (x + .010 * g.normal(), .24), (x + .014 * g.normal(), .52)], .030, .40 + .25 * g.random(), 1 if g.random() < .5 else -1)
    c.patch(.165, .285, .075, .070, .2)
    d = c.hm - c.Y
    c.band(d, -1, .014)
    c.line(d, .020, .0009, .5)
    return c.loop().out()


def wood(r):
    c = Rag(r, .10, .50, 49, 0, rgb('#a97d54'))
    g = np.random.default_rng(3)
    for i in range(13):
        x = (i + .5) / 13 * c.wm + g.normal() * .002
        y = g.random() * .3
        l = .14 + .3 * g.random()
        c.dark(stroke(c.X, c.Y, curve([(x, y), (x + .004 * g.normal(), y + l * .5), (x, y + l)], 16), .0014 * np.sin(np.linspace(.1, 3.0, 16)), c.px * 1.2), .75, (.62, .50, .46))
    c.lite(smooth(.25, .5, c.U) * smooth(.75, .5, c.U), .16)
    return c.out()


def metal(r, seed=50, v=.80):
    c = Rag(r, .06, .06, seed, 0, v)
    c.M[..., 0] = 1
    return c.out()


def leather(r):
    c = Rag(r, .12, .12, 51)
    c.M[..., 0] = .42
    c.dark(smooth(.3, 1, c.V), .15)
    return c.out()


def plain(r):
    return Rag(r, .12, .12, 52).out()


def tone(r, a, b=None):
    c = Rag(r, 1, 1, 53, 0)
    c.c[:] = rgb(a)
    if b:
        c.put(blob(c.U, c.V, (.45, .4), (.3, .3)), rgb(b))
    return c.out()


# ── 감시관 ──
def gjack(r):
    """갑옷 밑에 받쳐 입은 저고리"""
    c = Rag(r, .95, .46, 61)
    grade(c, .30, v0=.3)
    c.dark(smooth(.10, 0, c.V), .35)
    for u in (.22, .30, .68, .77):
        crease(c, [(u * .95, .10), (u * .95 + .01, .24), (u * .95, .42)], .030, .5, 1 if u < .5 else -1)
    return c.out()


def chest(r):
    """가슴받이(왼쪽 절반)와 등받이(오른쪽 절반)"""
    c = Rag(r, .74, .30, 62)
    c.M[..., 0] = .42
    p = c.px
    for h, x0 in ((0, .185), (1, .555)):
        on = (c.X > .37) if h else (c.X <= .37)
        x = c.X - x0
        ax = np.abs(x)
        c.dark(on * smooth(.06, .185, ax), .42)
        c.lite(on * smooth(.055, .02, ax) * smooth(.30, .10, c.Y) * clamp(np.sign(x) * -1 + .5), .16)
        # 배를 덮는 가죽 넉 장
        for i, y in enumerate((.158, .194, .230, .266)):
            yy = y + .020 * (1 - (ax / .185) ** 2) - .010
            d = c.Y - yy
            c.dark(on * clamp(d / p + .5) * clamp(1 - d / .030) ** 1.5, .95)
            c.lite(on * clamp(-d / p + .5) * clamp(1 + d / .007), .55)
        # 가운데 금줄과 양 가슴의 구름
        d = np.minimum(np.minimum(c.Y, c.hm - c.Y), .185 - ax)
        c.gilt(on * clamp((d - .0150) / p + .5) * clamp((.0182 - d) / p + .5))
        c.line(np.where(on, d, 1.0), .0205, .0008, .5)
    for s in (-1, 1):
        cloud(c, .185 + s * .072, .092, .021, s, .0024, True, 2.0)
        cloud(c, .185 + s * .110, .122, .013, -s, .0019, True, 1.6)
    crest(c, .555, .092, .050, 1, True)
    for s in (-1, 1):
        cloud(c, .555 + s * .098, .120, .016, s, .0021, True, 1.8)
    return c.out()


def plate(r):
    """어깨쇠. V=1 이 아래 끝"""
    c = Rag(r, .26, .13, 63)
    c.M[..., 0] = .42
    c.dark(smooth(.25, 0, c.V), .30)
    c.dark(smooth(.30, .5, np.abs(c.U - .5)), .45)
    d = c.hm - c.Y
    c.gilt(clamp((d - .0110) / c.px + .5) * clamp((.0140 - d) / c.px + .5))
    c.line(d, .0160, .0008, .55)
    for s in (-1, 1):
        cloud(c, .13 + s * .048, .072, .0135, s, .0019, True, 1.9)
    for y in (.030, .044):
        g = c.Y - y - .010 * (1 - ((c.U - .5) * 2) ** 2)
        c.dark(clamp(g / c.px + .5) * clamp(1 - g / .014) ** 1.4, .7)
        c.lite(clamp(-g / c.px + .5) * clamp(1 + g / .004), .45)
    return c.out()


def tasset(r):
    """허리에서 드리운 가죽판. 가로로 겹친 조각을 끈으로 엮었다"""
    c = Rag(r, .30, .38, 64)
    c.M[..., 0] = .42
    grade(c, .30)
    for i in range(5):
        y = .052 + i * .052
        g = c.Y - y - .006 * (1 - ((c.U - .5) * 2) ** 2)
        c.dark(clamp(g / c.px + .5) * clamp(1 - g / .034) ** 1.5, .95)
        c.lite(clamp(-g / c.px + .5) * clamp(1 + g / .006), .55)
        for j in range(6):
            x = .035 + j * .046
            k = stroke(c.X, c.Y, [(x, y - .012), (x, y + .004)], .0030, c.px)
            c.dark(stroke(c.X, c.Y, [(x + .0015, y - .010), (x + .0015, y + .007)], .0036, c.px * 1.4), .6)
            c.second(k).put(k, (K, K, K))
    d = c.hm - c.Y
    k = clamp((.066 - d) / c.px + .5)
    c.put(k, (K, K, K), 1)
    c.dark(k * smooth(.066, .0, d), .30)
    c.band(d, .062, .066, gilt=True)
    c.band(d, .012, .0145, gilt=True)
    for i in range(int(c.wm / .050) + 1):
        a = i * .050
        q = np.array([(0, 1), (0, 0), (.78, 0), (.78, .72), (.30, .72), (.30, .36), (.54, .36)]) * [.050 * .92, .034] + [a, .021]
        c.gilt(stroke(c.X, d, q, .0019, c.px))
    return c.out()


def tabard(r):
    """앞에 드리운 띠천"""
    c = Rag(r, .24, .56, 65)
    grade(c, .40)
    crease(c, [(.070, .0), (.066, .26), (.074, .57)], .040, .50, 1)
    crease(c, [(.172, .02), (.176, .28), (.168, .57)], .040, .50, -1)
    d = np.minimum(c.hm - c.Y, np.minimum(c.X, c.wm - c.X))
    c.band(d, .0085, .0125, gilt=True)
    c.band(d, .0170, .0185, edge=False, gilt=True)
    crest(c, .12, .330, .044, 1, True)
    for s in (-1, 1):
        cloud(c, .12 + s * .042, .452, .020, s, .0025, True, 1.6)
        cloud(c, .12 + s * .030, .492, .012, -s, .0019, True, 1.5)
    k = poly(c.X - .12, c.Y - .412, [(0, -.020), (.011, 0), (0, .020), (-.011, 0)], c.px)
    c.gilt(k)
    return c.out()


def pleat(r):
    """감시관의 주름 잡은 속치마"""
    c = Rag(r, 1.60, .60, 66)
    n = 15
    t = (c.U * n) % 1
    v = smooth(.0, .14, c.V)
    c.dark(clamp(t / (c.px * n / c.wm)) * clamp(1 - t / .36) ** 1.5 * v, .85)
    c.lite(clamp(1 - np.abs(t - .97) / .05) * v, .45)
    c.dark(clamp((.012 - np.abs(t - .012)) / .02 + .5) * v, .40, (.55, .50, .62))
    grade(c, .32)
    d = c.hm - c.Y
    c.band(d, .010, .044)
    c.band(d, .052, .056)
    return c.out()


def bracer(r):
    """팔목 보호대. V=1 이 손목"""
    c = Rag(r, .28, .21, 67)
    c.M[..., 0] = .42
    grade(c, .25)
    d = np.minimum(c.Y, c.hm - c.Y)
    c.band(d, .0110, .0135, gilt=True)
    for y in (.055, .100, .145):
        k = clamp((.0075 - np.abs(c.Y - y)) / c.px + .5)
        c.dark(clamp((.0095 - np.abs(c.Y - y - .002)) / (c.px * 2) + .5), .65)
        c.second(k, .35).put(k, (.80, .80, .80))
        c.line(np.abs(c.Y - y), .0075, .0008, .8)
        for u in (.42, .60):
            x = u * c.wm
            q = np.maximum(np.abs(c.X - x) / .0075, np.abs(c.Y - y) / .0095)
            c.gilt(clamp((1 - q) * .0075 / c.px + .5) * clamp((q - .58) * .0075 / c.px + .5))
    return c.out()


def cape(r):
    c = Rag(r, .95, 1.05, 68)
    grade(c, .55, (.70, .70, .86), .3)
    drape(c, (.07, .17, .27, .38, .48, .58, .68, .78, .88, .95), .02, 1.03, .062, .60, .020, 13)
    d = np.minimum(np.minimum(c.hm - c.Y, c.X), c.wm - c.X)
    c.band(d, -1, .024)
    c.band(d, .033, .0375)
    for i in range(7):
        cloud(c, .14 + i * .115, c.hm - .092, .022, 1 if i % 2 else -1, .0027)
    crest(c, .475, .42, .135, 1)
    return c.out()


# ── 덧옷 ──
def quilt(r):
    """마름모로 누빈 솜옷. 만나는 자리마다 무늬색 실로 매듭을 지었다"""
    c = Rag(r, 1.10, .54, 69)
    grade(c, .40)
    n, h = 18, .060
    a, b = c.U * n, (c.Y + .004) / h
    p, q = (a + b) % 1, (a - b) % 1
    s = 1 / np.hypot(n / c.wm, 1 / h)
    e = np.minimum(np.minimum(p, 1 - p), np.minimum(q, 1 - q)) * s
    # 마름모 안의 위아래. 솜이 부풀어 위는 밝고 아래는 그늘진다
    k = (p - q) / 2
    c.dark(clamp(1 - e / .011) ** 1.6, .58)
    c.dark(smooth(.02, .42, k), .34)
    c.lite(smooth(.02, -.30, k) * smooth(.004, .013, e), .34)
    c.line(e, 0, .0010, .8)
    x, y = (a - np.round(a * 2) / 2) * c.wm / n, (b - np.round(b * 2) / 2) * h
    on = np.abs((np.round(a * 2) + np.round(b * 2)) % 2) < .5
    d = np.hypot(x, y)
    c.dark(on * clamp((.0062 - d) / c.px + .5), .45)
    c.second(np.maximum(c.M[..., 2], on * clamp((.0044 - d) / c.px + .5)))
    c.patch(.80, .30, .11, .10, .1)
    return c.out()


def hide(r):
    """불똥에 그을린 가죽 앞치마"""
    c = Rag(r, .42, .82, 70)
    c.M[..., 0] = .22
    grade(c, .45)
    for q, w, k, f in (([(.10, .20), (.13, .45), (.09, .82)], .045, .5, 1), ([(.30, .22), (.28, .50), (.33, .82)], .045, .5, -1), ([(.20, .34), (.21, .55), (.19, .80)], .035, .35, 1)):
        crease(c, q, w, k, f, lite=.5)
    d = np.minimum(np.minimum(c.hm - c.Y, c.Y), np.minimum(c.X, c.wm - c.X))
    c.line(d, .012, .0010, .6)
    c.stitch([(.017, .017), (.403, .017), (.403, .803), (.017, .803), (.017, .017)], .014, .0012)
    # 주머니
    k = np.maximum(np.abs(c.X - .21) - .075, np.abs(c.Y - .235) - .045)
    c.dark(clamp((.0035 - np.abs(k - .002)) / (c.px * 2) + .5), .7)
    c.dark(clamp(-k / c.px + .5) * smooth(.19, .28, c.Y), .30)
    c.stitch([(.142, .198), (.278, .198), (.278, .273), (.142, .273), (.142, .198)], .013, .0011)
    g = np.random.default_rng(5)
    for i in range(16):
        x, y, q = .04 + .34 * g.random(), .30 + .46 * g.random(), .003 + .005 * g.random()
        c.dark(oval(c.X, c.Y, (x, y), (q * 1.9, q * 1.6), c.px * 6), .42, (.62, .48, .46))
        c.dark(oval(c.X, c.Y, (x, y), (q * .8, q * .7), c.px * 3), .55, (.48, .38, .40))
    return c.out()


def apron(r):
    c = Rag(r, .36, .46, 71)
    grade(c, .35)
    drape(c, (.16, .38, .62, .86), .0, 1.02, .045, .55, .010, 3)
    d = np.minimum(np.minimum(c.hm - c.Y, c.X), c.wm - c.X)
    c.band(d, -1, .011)
    c.line(d, .017, .0009, .5)
    c.patch(.125, .20, .085, .090, .1)
    c.patch(.255, .325, .075, .070, -.15)
    return c.out()


def paper(r):
    c = Rag(r, .26, .19, 72)
    c.c[:] = rgb('#f0e5cc')
    for i in range(9):
        q = curve([(.02 + i * .027, .025), (.021 + i * .027, .09), (.02 + i * .027, .165)], 20)
        k = stroke(c.X, c.Y, q, .0038, c.px)
        c.put(k * smooth(-.2, .2, np.sin(c.Y * 520 + i * 2)), rgb('#4a4048'), .8)
    return c.out()


def baby(r):
    c = Rag(r, .3, .3, 73, 0, rgb('#cfa784'))
    s = (c.Y / .05 + c.X * 1.6) % 1
    c.dark(clamp(1 - s / .4) ** 1.4, .75)
    c.put(clamp((s - .80) / .02 + .5) * clamp((.96 - s) / .02 + .5), rgb('#a94f42'), .9)
    return c.out()


PANELS = {k: (face, (R[k], *f)) for k, f in zip(CELLS, FACES)}
PANELS.update({k: (eyes, (R[k], k)) for k in ('iris', 'white', 'lash', 'brow', 'rim', 'ink')})
PANELS.update(hairA=(hair, (R['hairA'], 71, '#f2ecee')), hairB=(hair, (R['hairB'], 72, '#fff6f4')), muffend=(muff, (R['muffend'], .16, .60, True)), glow=(tone, (R['glow'], '#ff9a4a', '#fff2c0')),
              stew=(tone, (R['stew'], '#a8713c', '#cf9a58')), cream=(tone, (R['cream'], '#e9dfce')), herb=(tone, (R['herb'], '#6f8a5a', '#9db378')), dark=(tone, (R['dark'], '#2c2830')), sky=(tone, (R['sky'], '#8fb4cf', '#d8ecf6')), gold=(metal, (R['gold'], 54, rgb('#a9adb8'))))
for k in ('jack', 'jack2', 'collar', 'neck', 'sleeve', 'skirt', 'robe', 'tails', 'pants', 'wraps', 'sock', 'straw2', 'gslv', 'boot', 'sash', 'belt', 'end', 'shawl', 'muff', 'fur', 'fleece', 'tassel', 'straw', 'hat', 'wood', 'metal', 'leather', 'plain', 'gjack', 'chest', 'plate', 'tasset', 'tabard', 'pleat', 'bracer', 'quilt', 'hide', 'cape', 'apron', 'paper', 'baby'):
    PANELS[k] = (globals()[k], (R[k],))


def main():
    from sheets import fill
    return fill(R, PANELS, 'folk', ('brush.py',))
