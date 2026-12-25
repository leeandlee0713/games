"""무늬와 색을 그리는 붓. 색은 화면에 보이는 값(0..1) 그대로 쓴다"""
import numpy as np
from base import Curve, Path, bump, clamp, mix, smooth

rgb = lambda h: np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)]) / 255


class Canvas:
    def __init__(self, w, h, col=(1, 1, 1)):
        self.w, self.h = w, h
        self.c = np.ones((h, w, 3)) * np.asarray(col, float)

    def put(self, mask, col, a=1.0):
        k = clamp(np.asarray(mask) * a)[..., None]
        self.c += (np.asarray(col, float) - self.c) * k
        return self

    def mul(self, mask, col, a=1.0):
        k = clamp(np.asarray(mask) * a)[..., None]
        self.c *= 1 + (np.asarray(col, float) - 1) * k
        return self


def stroke(X, Y, pts, w, px, raw=False):
    """굵기가 변하는 붓질. w 는 반폭(수 또는 점마다)"""
    p = np.asarray(pts, float)
    w = np.broadcast_to(np.asarray(w, float), (len(p),))
    best = np.full(X.shape, -1e9)
    for a, b, wa, wb in zip(p[:-1], p[1:], w[:-1], w[1:]):
        m = max(wa, wb) + 3 * px
        lo, hi = np.minimum(a, b) - m, np.maximum(a, b) + m
        k = (X >= lo[0]) & (X <= hi[0]) & (Y >= lo[1]) & (Y <= hi[1])
        if not k.any():
            continue
        d = b - a
        l2 = max(d @ d, 1e-12)
        x, y = X[k] - a[0], Y[k] - a[1]
        t = clamp((x * d[0] + y * d[1]) / l2)
        best[k] = np.maximum(best[k], wa + (wb - wa) * t - np.hypot(x - t * d[0], y - t * d[1]))
    return best if raw else clamp(best / px + .5)


def curve(pts, n=40):
    p = np.asarray(pts, float)
    return Path(np.c_[p, np.zeros(len(p))])(np.linspace(0, 1, n))[:, :2]


def poly(X, Y, pts, px, soft=None):
    """속을 채운 도형"""
    p = np.asarray(pts, float)
    ins = np.zeros(X.shape, bool)
    d = np.full(X.shape, 1e9)
    for a, b in zip(p, np.roll(p, -1, 0)):
        if a[1] != b[1]:
            ins ^= ((a[1] > Y) != (b[1] > Y)) & (X < (b[0] - a[0]) * (Y - a[1]) / (b[1] - a[1]) + a[0])
        e = b - a
        t = clamp(((X - a[0]) * e[0] + (Y - a[1]) * e[1]) / max(e @ e, 1e-12))
        d = np.minimum(d, np.hypot(X - a[0] - t * e[0], Y - a[1] - t * e[1]))
    s = np.where(ins, d, -d)
    return clamp(s / (soft or px) + .5)


def oval(X, Y, c, r, px, rot=0.0):
    x, y = X - c[0], Y - c[1]
    if rot:
        x, y = x * np.cos(rot) + y * np.sin(rot), -x * np.sin(rot) + y * np.cos(rot)
    k = np.hypot(x / r[0], y / r[1])
    return clamp((1 - k) * min(r) / px + .5)


def blob(X, Y, c, r):
    return np.exp(-(((X - c[0]) / r[0]) ** 2 + ((Y - c[1]) / r[1]) ** 2))


_perm = {}


def noise(x, y, seed=0, wrap=None):
    """매끈한 값 잡음 -1..1"""
    if seed not in _perm:
        _perm[seed] = np.random.default_rng(seed + 7).random((256, 256)) * 2 - 1
    g = _perm[seed]
    i, j = np.floor(x).astype(int), np.floor(y).astype(int)
    f, h = x - i, y - j
    f, h = f * f * f * (f * (f * 6 - 15) + 10), h * h * h * (h * (h * 6 - 15) + 10)
    w = wrap or 256
    a, b = i % w % 256, (i + 1) % w % 256
    c, d = j % 256, (j + 1) % 256
    return mix(mix(g[a, c], g[b, c], f), mix(g[a, d], g[b, d], f), h)


def fbm(x, y, seed=0, o=4):
    s, a, t = 0, .5, 0
    for k in range(o):
        s = s + noise(x, y, seed + k) * a
        t += a
        x, y, a = x * 2.03 + 5.1, y * 2.03 + 1.7, a * .5
    return s / t


FACE = dict(x=.92, top=.71, bot=-.025)


def face_uv(P):
    # 옆과 뒤는 무늬가 없는 가장자리로 보낸다
    x = np.where(P[..., 2] < .02, np.where(P[..., 0] < 0, -1.0, 1.0), P[..., 0])
    # 뒤통수 한가운데서 좌우 끝이 맞닿으므로 맨 윗줄로 올려 둔다. 셰이더는 그 줄에서 거죽이 향한 쪽의 빛을 쓴다
    v = np.where(P[..., 2] < -.10, 0, (FACE['top'] - P[..., 1]) / (FACE['top'] - FACE['bot']))
    return clamp(.5 + x / FACE['x'], .012, .988), clamp(v, .012, .988)


def face(w, h, head, skin='#fff4ea', lip='#d98a80', blush=.35, cold=.35, old=0.0, scar=None, stub=0.0, dirt=0.0, lipk=.4, tint='#ea9478', tk=.5, tired=0.0, weep=0.0, bridge=0.0, bristle='#6d5a60'):
    """얼굴 한 장. 또렷한 금은 모두 그물로 빚으므로 여기에는 번지는 빛깔만 칠한다. head 는 눈과 입의 자리"""
    e, o = head['eye'], head['lip']
    U, V = np.meshgrid((np.arange(w) + .5) / w, (np.arange(h) + .5) / h)
    X, Y = (U - .5) * FACE['x'], FACE['top'] - V * (FACE['top'] - FACE['bot'])
    A = np.abs(X)
    px = FACE['x'] / w
    c = Canvas(w, h, rgb(skin))
    ex, ey = e['iris'][:2]
    up, lo = np.array(e['up']), np.array(e['lo'])
    red = np.array([.965, .620, .560])
    blush, cold = blush * .72, cold * .8
    # 볼의 붉은 기. 추운 데라 코끝까지 옅게 붉다
    c.put(blob(A, Y, (ex + .030, .290), (.062, .036)) * smooth(.31, .22, A), red, blush)
    c.put(blob(X, Y, (0, .280), (.030, .022)), [.97, .64, .57], cold * .24)
    c.put(blob(X, Y, (0, .300), (.090, .022)), red, blush * cold * .45)
    # 눈두덩과 눈꼬리, 눈구석의 따뜻한 빛
    U1, L1 = curve(up), curve(lo)
    k = Curve([(0, .35), (.25, .75), (.6, 1), (1, .9)])(np.linspace(0, 1, 40))
    c.put(clamp(stroke(A, Y, U1 + np.c_[np.linspace(-.002, .006, 40), np.full(40, .018)], .0160 * k, px, raw=True) / .014 + .35), rgb(tint), tk)
    c.put(blob(A, Y, (up[-1][0] + .004, up[-1][1] - .004), (.026, .022)), rgb(tint), tk * .8)
    c.put(blob(A, Y, (up[0][0] - .006, up[0][1] + .004), (.015, .020)), [.90, .62, .54], .42)
    c.put(clamp(stroke(A, Y, L1[8:] + [0, -.006], .0050, px, raw=True) / .010 + .4), [.94, .66, .58], .34)
    if weep:
        c.put(clamp(stroke(A, Y, L1[4:] + [0, -.008], .0080, px, raw=True) / .012 + .4), [.93, .52, .48], .50 * weep)
        c.put(clamp(stroke(A, Y, U1[4:] + [0, .010], .0060, px, raw=True) / .014 + .4), [.93, .54, .50], .35 * weep)
    if tired:
        q = L1[4:36] + np.c_[np.linspace(.0, .006, 32), np.linspace(-.020, -.024, 32)]
        c.put(clamp(stroke(A, Y, q, .0070, px, raw=True) / .014 + .4), [.80, .62, .64], .42 * tired)
    # 코 밑의 옅은 그늘과 콧등의 윤기
    c.put(blob(X, Y, (0, .2290), (.0135, .0060)), [.90, .66, .60], .14)
    c.put(oval(X, Y, (.0025, .2880), (.0050, .0085), max(px * 2, .006)), [1, .985, .965], .22)
    if bridge:
        c.put(blob(A, Y, (.044, .425), (.017, .040)), [.89, .66, .58], .40 * bridge)
        c.mul(blob(A, Y, (.232, .185), (.050, .070)), [.93, .82, .78], .22 * bridge)
    # 입술. 윗입술은 얇고 짙게, 아랫입술은 도톰하고 옅게
    ym, lw = o.get('y', .150), o.get('w', .046)
    t = np.linspace(-1, 1, 30)
    y0 = ym + o.get('lift', .002) * t ** 2
    f = np.sqrt(np.maximum(1 - t ** 2, 0))
    c.put(clamp(stroke(X, Y, np.c_[t * lw * .86, y0 + .0058 * f], .0050 * f + .0004, px, raw=True) / .0060 + .5), rgb(lip), .85 * lipk)
    c.put(clamp(stroke(X, Y, np.c_[t * lw * .78, y0 - .0092 * f], .0082 * f + .0004, px, raw=True) / .0080 + .5), rgb(lip), .62 * lipk)
    c.put(oval(X, Y, (.004, ym - .0110), (.0105 * lw / .046, .0030), max(px * 2, .005)), [1, .95, .92], .55 * lipk)
    if not stub and old < .6:
        # 아랫입술 밑의 짧은 금
        c.put(stroke(X, Y, np.c_[t * .0135, ym - .0530 - .0015 * (1 - t ** 2)], .0024 * f + .0002, px * 1.3), rgb('#c07f70'), .62)
    if old > 0:
        k = old
        w_ = rgb('#bb7f6b')
        dy, dx = lo[:, 1].min() - .372, ex - .165
        m = ym - .146
        for q, wd in (([(.050, .262), (.080, .222), (.098, .182 + m), (.096, .152 + m)], .0034), ([(.100 + dx, .346 + dy), (.138 + dx, .326 + dy), (.180 + dx, .324 + dy), (.214 + dx, .340 + dy)], .0028), ([(.112 + dx, .322 + dy), (.148 + dx, .306 + dy), (.185 + dx, .308 + dy)], .0018), ([(.262 + dx, .420), (.286 + dx, .432), (.306 + dx, .452)], .0022), ([(.264 + dx, .406), (.290 + dx, .408), (.312 + dx, .416)], .0022), ([(.262 + dx, .392), (.284 + dx, .384), (.304 + dx, .380)], .0018), ([(.078, .126 + m), (.090, .100), (.090, .076)], .0022)):
            c.put(stroke(A, Y, curve(q), wd * np.sin(np.linspace(.15, np.pi - .1, 40)) ** .6, px * 1.4), w_, .75 * k)
        for y, s in ((.632, .15), (.662, .11), (.604, .085)):
            c.put(stroke(X, Y, curve([(-s, y - .008), (-s * .4, y + .004), (0, y - .002), (s * .4, y + .004), (s, y - .008)]), .0022 * np.sin(np.linspace(.1, np.pi - .1, 40)) ** .6, px * 1.4), w_, .55 * k)
        c.put(stroke(A, Y, curve([(.022, .472), (.026, .492), (.021, .514)]), .002, px * 1.4), w_, .6 * k)
        c.mul(blob(A, Y, (.215, .205), (.05, .06)), [.90, .78, .74], .45 * k)
        if k > .8:
            # 콧방울
            c.put(stroke(A, Y, curve([(.028, .268), (.043, .254), (.046, .238), (.036, .226)]), .0022 * np.sin(np.linspace(.2, np.pi - .2, 40)) ** .6, px * 1.3), w_, .7)
    if stub:
        g = smooth(.215, .12, Y - .25 * np.maximum(A - .1, 0)) * smooth(-.03, .02, Y)
        g = g * (1 - .75 * blob(X, Y, (0, ym), (.06, .022)))
        c.put(g * (.80 + .20 * noise(X * 260, Y * 260, 3)), rgb(skin) * np.array([.70, .66, .70]), stub)
    if dirt:
        n = smooth(.05, .5, fbm(X * 7 + 3, Y * 7, 11)) * (.6 + .4 * fbm(X * 40, Y * 30, 5))
        c.mul(n, [.74, .64, .60], dirt)
    if scar:
        for q, wd in scar:
            c.put(stroke(X, Y, curve(q), wd * 2.6, px * 5), [.93, .62, .56], .5)
            c.put(stroke(X, Y, curve(q), wd * np.sin(np.linspace(.12, np.pi - .12, 40)) ** .5, px), rgb('#a8564c'), .9)
    if 'chin' in head:
        # 턱선. 턱 끝에서 또렷하고 턱뼈를 타고 오르며 가늘어진다
        q = head['chin'] + [0, .0016]
        c.put(stroke(A, Y, q, .0062 * smooth(.27, .03, q[:, 0]) ** .8, px * 1.1), rgb('#984c42'), .95)
    return c.c


def shade(n, head):
    """빛이 옆으로 도는 각도마다 얼굴 그늘의 금이 어디에 오는지 적은 지도. +x 쪽 빛이 기준"""
    U, V = np.meshgrid((np.arange(n) + .5) / n, (np.arange(n) + .5) / n)
    X, Y = (U - .5) * FACE['x'], FACE['top'] - V * (FACE['top'] - FACE['bot'])
    w = Curve([(-.03, .085), (.017, .098), (.048, .118), (.070, .162), (.135, .224), (.205, .268), (.30, .296), (.395, .312), (.485, .330), (.58, .345), (.72, .345)])(Y)
    s = np.arcsin(clamp(X / w * .97, -.97, .97))
    T = (s + 1.52) / np.pi
    # 콧날의 그늘은 빛 반대쪽 콧방울 곁에 물방울처럼 작게 맺힌다
    drop = poly(X, Y, [(-.018, .322), (-.027, .301), (-.062, .264), (-.061, .250), (-.043, .243), (-.022, .250)], 1 / n, .010)
    T -= .37 * drop
    T -= .030 * blob(X, Y, (-.012, .345), (.012, .045))
    T += .10 * blob(X, Y, (.026, .270), (.020, .040))
    # 빛 반대쪽 눈 밑에 남는 세모난 밝은 자리
    T += .080 * poly(X, Y, [(-.090, .352), (-.262, .356), (-.205, .250), (-.120, .232)], 1 / n, .05)
    T -= .055 * blob(X, Y, (-.060, .425), (.032, .055))
    k = np.hanning(11)
    k /= k.sum()
    T = np.apply_along_axis(lambda r: np.convolve(np.pad(r, 5, 'edge'), k, 'valid'), 0, T)
    T = np.apply_along_axis(lambda r: np.convolve(np.pad(r, 5, 'edge'), k, 'valid'), 1, T)
    return clamp(T)


def ridge(w, h):
    """그늘 속에서도 콧등에 한 줄기 비치는 빛"""
    U, V = np.meshgrid((np.arange(w) + .5) / w, (np.arange(h) + .5) / h)
    X, Y = (U - .5) * FACE['x'], FACE['top'] - V * (FACE['top'] - FACE['bot'])
    k = clamp((Y - .246) / .092)
    half = .0125 * np.sin(np.pi * k ** .8) ** 1.1
    return clamp((half - np.abs(X - .004)) / (FACE['x'] / w * 1.4) + .5) * (half > .0004)


def glints(X, Y, px):
    """눈동자에 맺힌 빛. 위쪽에 큰 것 하나, 맞은편 아래에 작은 것 하나"""
    return oval(X, Y, (-.47, -.33), (.215, .290), px * 1.6, .16), oval(X, Y, (.44, .40), (.095, .095), px * 1.6)


def iris(n, top='#3a0d12', mid='#a8271c', low='#ffb04d', rim='#2a0a10', pupil='#1c0509', glow='#ffe39a', gl=(1, 1, 1)):
    """눈동자. 위는 어둡고 아래로 갈수록 밝아진다. 테두리는 위와 옆에만 짙다"""
    t = (np.arange(n) + .5) / n * 2 - 1
    X, Y = np.meshgrid(t, t)
    px = 2 / n
    r = np.hypot(X, Y)
    top, mid, low, rim, pupil, glow = map(rgb, (top, mid, low, rim, pupil, glow))
    k = clamp((Y + .55) / 1.45)[..., None]
    c = Canvas(n, n)
    c.c = np.where(k < .5, mix(mix(top, mid, .55), mid, k / .5), mix(mid, low, (k - .5) / .5))
    # 아래에 고인 밝은 원과 그 둘레의 옅은 고리
    c.put(clamp((1 - np.hypot(X / .60, (Y - .52) / .40)) / .34), glow, .74)
    c.put(bump(r, .800, .050) * smooth(.05, .55, Y), low, .55)
    c.put(bump(r, .660, .035) * smooth(-.10, .30, Y), mix(mid, top, .35), .38)
    # 윗눈꺼풀이 드리운 짙은 반쪽. 아랫금이 물결처럼 갈라진다
    edge = .035 - .085 * np.abs(np.sin(X * 5.4 + .35)) ** .8 + .10 * X ** 2
    c.put(smooth(edge + .050, edge - .050, Y), mix(top, mid, .10), .80)
    c.put(smooth(.10, -.62, Y), top, .62)
    # 맞은편 위에 비친 하늘 한 조각
    c.put(oval(X, Y, (.40, -.40), (.30, .20), px * 2.5, -.5), mix(mid, top, .25), .60)
    # 동공은 짙은 반쪽에서 조금 내려와 맺힌다
    c.put(oval(X, Y, (0, .03), (.300, .360), px * 7), mix(pupil, mid, .30), .60)
    c.put(oval(X, Y, (0, .02), (.215, .275), px * 2.4), pupil, .92)
    c.put(smooth(.86, .95, r) * smooth(.62, .02, Y), rim, .92)
    c.put(smooth(.90, .985, r) * smooth(.0, .7, Y), mix(mid, rim, .45), .55)
    a, b = glints(X, Y, px)
    c.put(a, gl, 1)
    c.put(b, gl, .85)
    return c.c


def white(w, h, col='#f8f4f3'):
    """흰자. 윗눈꺼풀의 그늘이 띠처럼 또렷하게 진다"""
    U, V = np.meshgrid((np.arange(w) + .5) / w, (np.arange(h) + .5) / h)
    c = Canvas(w, h, rgb(col))
    line = .30 + .46 * np.abs(U * 2 - 1) ** 2.4
    c.put(smooth(line + .035, line - .010, V), rgb('#c9bccb'), 1)
    c.put(smooth(line - .10, line - .22, V), rgb('#a897b0'), .75)
    c.put(blob(U, V, (.02, .62), (.09, .20)), rgb('#e9a69a'), .75)
    c.put(blob(U, V, (.99, .46), (.07, .20)), rgb('#e6b0a6'), .5)
    return c.c


def lash(w, h, col='#2a1417', end='#84382a'):
    """속눈썹. 검은 밤빛에 아랫단이 붉게 비친다"""
    U, V = np.meshgrid((np.arange(w) + .5) / w, (np.arange(h) + .5) / h)
    c = Canvas(w, h, rgb(col))
    c.put(smooth(.66, .92, V) * smooth(.04, .16, U) * smooth(.92, .74, U), rgb(end), .80)
    c.put(smooth(.86, 1.0, U), rgb(end), .60)
    c.put(smooth(.12, .02, U), rgb(end), .75)
    return c.c


def brow(w, h, col='#2b2028'):
    U, V = np.meshgrid((np.arange(w) + .5) / w, (np.arange(h) + .5) / h)
    c = Canvas(w, h, rgb(col))
    c.put(smooth(.15, .0, U), mix(rgb(col), np.array([.75, .5, .45]), .45), .6)
    c.put(smooth(.55, 1, U), mix(rgb(col), np.array([.55, .3, .28]), .3), .5)
    return c.c


# 가는 금과 입안의 빛깔. head.INK 와 같은 차례로, 위에서 아래로 번진다
INKS = (('#b8695a', '#b8695a'), ('#7a4440', '#6b3634'), ('#8a4640', '#8a4640'), ('#a8524c', '#5e2426'), ('#5a1c20', '#9a4040'), ('#ea968c', '#c4635c'), ('#d9ced2', '#fdf9f5'), ('#d39a88', '#d39a88'), ('#d49a7c', '#d49a7c'))


def ink(w, h):
    V = np.repeat(((np.arange(h) + .5) / h)[:, None], w, 1)
    c = Canvas(w, h)
    for i, (a, b) in enumerate(INKS):
        q = slice(round(i * w / len(INKS)), round((i + 1) * w / len(INKS)))
        c.c[:, q] = mix(rgb(a), rgb(b), smooth(.08, .80, V[:, q])[..., None])
    return c.c


def hair(w, h, base, root, end, seed=0, tipat=.62, tip=.25):
    """머릿결. 세로가 뿌리에서 끝으로 가는 길이다"""
    tipk = tip
    tip = end
    U, V = np.meshgrid((np.arange(w) + .5) / w, (np.arange(h) + .5) / h)
    c = Canvas(w, h, rgb(base))
    c.put(smooth(.42, 0, V), rgb(root), .80)
    # 바탕은 고르게 두고 넓은 결만 옅게 깐다
    n1 = noise(U * 8 + .5 * np.sin(V * 2.2 + 1), V * 1.0 + seed, seed)
    c.mul(smooth(.05, .65, n1), [.87, .84, .89], .60)
    c.put(smooth(.05, .7, -n1), mix(rgb(base), np.ones(3), .13), .45)
    g = smooth(tipat - .30, 1.0, V + .06 * n1)
    c.put(g, rgb(tip), min(1, tipk * 1.8))
    c.put(smooth(.86, 1.0, V + .04 * n1), mix(rgb(tip), np.array([1, .62, .45]), .35), tipk * .8)
    # 붓으로 그은 가는 금. 굵기가 가운데서 도톰하고 양 끝이 사라진다
    rng = np.random.default_rng(seed * 7 + 3)
    n = 19
    for i in range(n):
        u0 = (i + .5 + rng.uniform(-.32, .32)) / n
        a, b = rng.uniform(.02, .42), rng.uniform(.62, .97)
        x = u0 + .012 * np.sin(V * rng.uniform(2, 4.5) + rng.uniform(0, 6)) + rng.uniform(-.012, .012) * V
        t = clamp((V - a) / (b - a))
        k = np.sin(np.pi * t) ** .8
        d = np.abs(U - x) * w
        c.mul(clamp(rng.uniform(.55, 1.05) * k + .35 - d) * (k > .02), [.60, .54, .64], .80)
        c.put(np.exp(-((U - x) * w / 2.6 - 1.2) ** 2) * k, mix(rgb(base), np.ones(3), .30), .22)
    m = np.zeros((h, w, 3))
    m[..., 0] = clamp(.88 + .22 * n1)
    m[..., 1] = .5
    # 윤기 띠의 가장자리를 톱니로 가르는 값
    xs = np.r_[0, np.sort(rng.uniform(0, 1, 46)), 1]
    ys = np.where(np.arange(48) % 2, 1, -1) * rng.uniform(.35, 1, 48)
    m[..., 2] = clamp(.5 + .46 * np.interp(U + .006 * np.sin(V * 9), xs, ys))
    return c.c, m
