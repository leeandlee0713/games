"""산양의 털빛과 얼굴"""
import numpy as np
from base import Curve, clamp, mix, smooth
from fabric import Cloth
from layout import GOAT as R, MANE
from paint import Canvas, blob, curve, fbm, noise, oval, poly, rgb, stroke

CREAM, PALE, TAN, DEEP = rgb('#f3dcba'), rgb('#fdf1e2'), rgb('#dda26a'), rgb('#b5794a')
BROWN, DARK = rgb('#ae6d42'), rgb('#7f4c2a')


def zig(x, n, seed, lean=.62):
    """털끝처럼 들쭉날쭉한 톱니 0..1"""
    r = np.random.default_rng(seed)
    k = r.random(400) * .55 + .45
    j = r.random(401) * .5 - .25
    x = np.asarray(x) * n + 50
    i = np.floor(x).astype(int)
    f = x - i
    a, b = i + j[i % 400], i + 1 + j[(i + 1) % 400]
    back = x < a
    fwd = x > b
    i = i - back + fwd
    a, b = i + j[i % 400], i + 1 + j[(i + 1) % 400]
    f = clamp((x - a) / np.maximum(b - a, 1e-3))
    t = np.where(f < lean, f / lean, (1 - f) / (1 - lean))
    return t ** .85 * k[i % 400]


def ticks(c, X, Y, n, seed, box, l, w, dirn, dark, lite, px, where=None):
    """짧은 털끝을 붓으로 툭툭 찍는다"""
    r = np.random.default_rng(seed)
    for _ in range(n):
        x, y = r.uniform(box[0], box[1]), r.uniform(box[2], box[3])
        if where is not None and not where(x, y):
            continue
        a = dirn(x, y) + r.normal() * .22
        L = l * r.uniform(.7, 1.3)
        d = np.array([np.cos(a), np.sin(a)])
        s = np.array([-d[1], d[0]])
        for q in range(r.integers(1, 4)):
            o = s * (q - .8) * L * .36
            p = np.array([x, y]) + o
            pts = curve([p, p + d * L * .5 + s * L * .07, p + d * L], 8)
            c.put(stroke(X, Y, pts, w * np.linspace(1, .12, 8), px), dark, .75)
            c.put(stroke(X, Y, pts - s * w * 1.5, w * .7 * np.linspace(.9, .1, 8), px), lite, .40)


def side(r):
    """옆모습. 가로가 앞뒤, 세로가 높이(m)"""
    c = Cloth(r, 1.40, 1.20, CREAM, 0, 5)
    z, y = c.X - .80, 1.20 - c.Y
    px = c.px
    e = lambda d: clamp(d / px + .5)
    f = (fbm(c.X * 7, c.Y * 7, 3, 3) - .5) * .10
    # 등과 엉덩이는 볕에 그을린 빛, 배와 가슴은 크림빛
    back = smooth(.84, 1.04, y + f) * smooth(.36, .10, z)
    rear = smooth(.10, -.36, z + f) * smooth(.60, .84, y + .10 * smooth(-.2, -.5, z))
    ham = smooth(-.12, -.40, z + f) * smooth(.30, .56, y) * .92
    c.put(np.maximum(np.maximum(back, rear), ham), TAN)
    c.put(smooth(.98, 1.09, y + f * .5) * smooth(.30, .05, z), mix(TAN, DEEP, .40), .65)
    c.put(smooth(.66, .54, y) * smooth(-.02, .06, z) * smooth(.40, .52, y), PALE, .5)
    # 볕이 드는 등줄기의 큰 붓자국
    top = Curve([(-.80, .90), (-.60, .955), (-.40, 1.000), (-.15, 1.000), (.15, .985), (.40, 1.02)])(z)
    c.put(e(y - top + .060 * zig(z, 8, 3)) * smooth(.32, .16, z), mix(TAN, PALE, .30), .55)
    # 무릎 아래로 물감이 번지듯 짙어지는 다리
    g = fbm(c.X * 22, c.Y * 9, 3, 5) - .5
    c.put(smooth(.50, .30, y + g * .12), mix(TAN, BROWN, .35), .92)
    c.put(e(.360 + .050 * (zig(z, 26, 11) - .4) + g * .06 - y), mix(TAN, BROWN, .75), .75)
    c.put(smooth(.34, .20, y + g * .05), BROWN)
    c.put(smooth(.22, .10, y), mix(BROWN, DARK, .55))
    c.M[..., 0] = .05
    c.M[..., 1] = .5
    # 가슴털 밑과 다리 사이의 그늘
    c.mul(blob(z, y, (.46, .80), (.20, .13)), [.84, .73, .64], .75)
    c.mul(blob(z, y, (-.02, .665), (.26, .050)), [.88, .79, .72], .6)
    return c.out()


def head(r):
    """머리를 앞뒤 축으로 말아 편 그림. U 0 이 콧등, 1 이 턱밑, V 가 뒤통수에서 코로"""
    c = Cloth(r, 1, 1, CREAM, 0, 6)
    U, V = c.U, c.V
    px = 1 / r.w
    e = lambda d: clamp(d / px / 1.6 + .5)
    # 콧등은 조금 그을리고 볼 아래와 주둥이는 희다
    c.put(smooth(.24, .02, U) * smooth(.30, .55, V), mix(CREAM, TAN, .42), .85)
    c.put(smooth(.42, .60, U + .30 * smooth(.62, .86, V)), PALE, .95)
    c.put(e(V - .800 + .05 * np.cos(U * 9)) * smooth(.10, .30, U), rgb('#fdf4ea'), .8)
    # 턱선과 볼의 연보라 그늘
    c.mul(smooth(.70, .92, U) * smooth(.35, .7, V), [.86, .82, .86], .8)
    c.mul(blob(U, V, (.52, .80), (.10, .13)), [.90, .87, .91], .7)
    # 눈두덩과 눈꼬리의 붉은 붓질
    c.put(blob(U, V, (.30, .58), (.075, .085)), mix(CREAM, DEEP, .42), .50)
    c.put(stroke(U, V, curve([(.418, .540), (.404, .516), (.382, .494)], 16), np.linspace(.004, .017, 16), px), rgb('#d3743f'), .85)
    # 위 눈꺼풀. 그물의 눈 테두리를 그대로 따라가고 눈꼬리에서 가늘게 뺀다
    c.put(stroke(U, V, curve([(.290, .676), (.272, .668), (.259, .649), (.259, .631), (.265, .613), (.277, .594), (.293, .574), (.312, .553), (.336, .533), (.362, .512), (.352, .486)], 44), np.r_[np.linspace(.003, .0115, 18), np.linspace(.0115, .0135, 14), np.linspace(.0125, .0015, 12)], px), rgb('#3b2018'))
    c.mul(smooth(.34, .10, V), [.90, .82, .74], .7)
    c.M[..., 0] = .05
    return c.out()


def nose(r):
    """코끝을 앞에서 본 그림"""
    c = Cloth(r, 2, 2, rgb('#fdf4ea'), 0, 7)
    x, y = c.X - 1, 1 - c.Y
    px = c.px
    ax = np.abs(x)
    c.put(smooth(.42, .80, y) * smooth(.75, .30, ax), mix(CREAM, TAN, .42), .85)
    c.put(poly(ax, y, [(0, .60), (.20, .66), (.40, .56), (.22, .36), (0, .24)], px * 5), rgb('#d69a7a'), .80)
    c.put(stroke(ax, y, curve([(0, .22), (.20, .36), (.40, .57), (.47, .60)], 20), np.r_[np.linspace(.034, .060, 12), np.linspace(.056, .012, 8)], px), rgb('#5c3527'))
    c.put(stroke(ax, y, [(0, .24), (0, -.12)], .026, px), rgb('#7a4a3a'))
    c.put(stroke(ax, y, curve([(0, -.12), (.17, -.20), (.36, -.19), (.52, -.09)], 24), np.linspace(.034, .012, 24), px), rgb('#7a4a3a'))
    c.mul(smooth(-.18, -.62, y) * smooth(.9, .3, ax), [.86, .82, .86], .75)
    c.mul(smooth(.62, 1.0, ax) * smooth(.4, -.2, y), [.90, .87, .91], .7)
    return c.out()


def eye(r):
    """아몬드꼴 눈. U 가 앞(코)에서 뒤, V 가 위에서 아래"""
    c = Cloth(r, 2, 2, rgb('#f4efe2'), 0, 8)
    x, y = c.X - 1, 1 - c.Y
    px = c.px
    k = oval(x, y, (-.05, -.02), (.72, .98), px * 2)
    c.put(k, rgb('#2f5a4a'))
    c.put(k * smooth(.75, -.55, y), rgb('#58b287'))
    c.put(k * smooth(.15, -.95, y), rgb('#c3ecb0'), .9)
    c.put(k * (1 - oval(x, y, (-.05, -.02), (.62, .88), px * 3)), rgb('#1e2f2c'), .9)
    c.put(oval(x, y, (-.05, .06), (.40, .24), px * 3), rgb('#1a1d1f'))
    c.put(oval(x, y, (-.36, .42), (.17, .24), px * 2), np.ones(3))
    c.put(oval(x, y, (.22, -.46), (.10, .13), px * 2), rgb('#f2ffe6'), .8)
    lid = 1 - x ** 2 * .0
    c.put(smooth(.52, .74, y), rgb('#2c1712'))
    c.put(smooth(-.80, -.93, y), rgb('#5d3423'), .85)
    c.put(smooth(.74, .92, np.abs(x)), rgb('#2c1712'))
    c.mul(smooth(.05, .62, y), [.62, .60, .66], .75)
    return c.out()


def tuft(r, mid, root, tip, seed):
    """털 뭉치. V 가 뿌리에서 끝으로. 넓은 면은 매끈하게 두고 끝에만 빛깔을 싣는다"""
    c = Cloth(r, 1, 1, mid, 0, seed)
    U, V = c.U, c.V
    c.put(smooth(.34, .0, V + .08 * np.abs(U * 2 - 1)), root, .55)
    c.put(smooth(.58, 1.0, V + .10 * np.abs(U * 2 - 1)), tip, .80)
    px = 1 / r.w
    g = np.random.default_rng(seed)
    for x0, x1, v0 in ((.30, .46, .30), (.68, .56, .46)):
        q = curve([(x0 + g.normal() * .02, v0), (mix(x0, x1, .5), .70), (x1, .97)], 18)
        c.put(stroke(U, V, q, np.r_[np.linspace(.004, .022, 9), np.linspace(.022, .004, 9)], px), mix(tip, root, .6), .60)
    c.M[..., 0] = .05
    return c.out()


def coat(r, name, seed, marks):
    """가슴을 덮는 털 한 겹. 가로가 몸 둘레 한 바퀴(가운데가 앞), 세로가 턱밑(0)에서 끝단(1). 자는 cm"""
    c = Cloth(r, 170, 90, CREAM, 0, seed)
    x, y, V = c.X - 85, c.Y, c.V
    a = x / 85 * 180
    far = np.abs(a) / 180
    px = c.px
    ink = mix(TAN, DEEP, .8)
    S = lambda pts, w, k, col=ink: c.put(stroke(x, y, pts, w, px * 1.3), col, k)
    d = np.array([q[0] for q in MANE[name]], float)
    e = np.r_[(d[-1] - 360 + d[0]) / 2, (d[1:] + d[:-1]) / 2, (d[-1] + d[0] + 360) / 2] * 85 / 180
    if name == 'bib':
        c.put(np.ones_like(V), mix(TAN, DEEP, .55))
        c.put(smooth(.80, 1.0, V), mix(DEEP, BROWN, .7), .85)
        return c.out()
    # 등 쪽은 몸과 같은 볕에 그을린 빛, 턱 밑은 그늘
    c.put(smooth(.60, .90, far + (fbm(c.U * 9, V * 5, 3, 2) - .5) * .22), mix(CREAM, TAN, .85), .92)
    c.put(smooth(.16, .0, V), mix(TAN, DEEP, .35), .55)
    c.put(smooth(.55, .0, V) * smooth(.5, .1, far), PALE, .35)
    # 털끝에 번지는 빛깔
    c.put(smooth(.76, 1.0, V), mix(CREAM, TAN, .85), .72)
    c.put(smooth(.945, 1.0, V), mix(TAN, DEEP, .7), .72)
    # 털끝 사이의 골. 짧게 치켜 올라간다
    g = np.random.default_rng(seed)
    for i, b in enumerate(e):
        t = .80 + g.random() * .05
        for o in ((0, 170) if i == 0 else (0, -170) if i == len(e) - 1 else (0,)):
            q = curve([(b + g.normal() * 1.2 + o, t * 90), (b + g.normal() * .5 + o, 84), (b + o, 91)], 14)
            S(q, np.linspace(.25, 1.5, 14), .85)
    # 매끈한 면에 몇 군데만 새긴 W 자 붓자국
    Z = ((-1.0, -.16), (-.46, .40), (-.30, .06), (.10, .50), (.30, .10), (.56, .34), (1.0, -.20))
    for b, v, k in marks:
        for j in range(6):
            (p0, h0), (p1, h1) = Z[j], Z[j + 1]
            S([(b * 85 / 180 + p0 * k, v * 90 + h0 * k), (b * 85 / 180 + p1 * k, v * 90 + h1 * k)], np.array([.40, 1.35]) if j % 2 == 0 else np.array([1.35, .40]), .72)
    c.M[..., 0] = .05
    return c.out()


def cuff(r):
    """발목 털. 뭉치 여섯 개"""
    n = 6
    c = Cloth(r, n, 1, BROWN, 0, 31)
    x, V = c.X, c.V
    px = c.px
    c.put(smooth(.35, 1.0, V), DARK, .72)
    g = np.random.default_rng(31)
    S = lambda pts, w, k, col: c.put(stroke(x, V * 4, [(a, b * 4) for a, b in pts], w, px * 1.4), col, k)
    for i in range(n + 1):
        t = .16 + g.random() * .12
        for o in ((0, -n, n) if i in (0, n) else (0,)):
            S(np.asarray(curve([(i + g.normal() * .06, t), (i + .02, .55), (i, 1.0)], 18)) + [o, 0], np.linspace(.008, .070, 18), .85, rgb('#5a3019'))
    for i in range(n):
        S(curve([(i + .34, .22), (i + .42, .55), (i + .50, .92)], 16), np.r_[np.linspace(.01, .075, 8), np.linspace(.075, .01, 8)], .55, rgb('#cf9160'))
    c.M[..., 0] = .05
    return c.out()


def horn(r):
    """마디 아홉 개. 마디마다 아래가 짙고 위로 밝아지며 끝은 붉게 어둡다"""
    c = Cloth(r, 1, 1, rgb('#a06f48'), 0, 11)
    U, V = c.U, c.V
    w = V * 9 + .14 * np.abs(((U * 3) % 1) * 2 - 1) + .05 * noise(U * 3, V * 20, 4)
    f = w - np.floor(w)
    c.put(smooth(.10, .55, f), rgb('#bb8759'), .85)
    c.put(smooth(.74, .98, f), rgb('#8a5835'), .75)
    c.put(np.maximum(smooth(.055, .015, f), smooth(.965, .995, f)), rgb('#4a2a1c'), .95)
    # 각진 면의 붓자국
    k = (np.floor(U * 5) + np.floor(w)) % 2
    c.mul(k * smooth(.08, .2, f), [.90, .86, .84], .75)
    c.put(smooth(.58, .86, V), rgb('#7d3f28'), .80)
    c.put(smooth(.82, 1.0, V), rgb('#46231a'), .90)
    c.mul(smooth(.10, 0, V), [.70, .60, .56], .8)
    c.M[..., 0] = .10
    return c.out()


def ear(r, inside):
    """뿌리는 크림빛, 끝으로 갈수록 주황으로 물든다"""
    c = Cloth(r, 1, 1, mix(CREAM, PALE, .3), 0, 12)
    U, V = c.U, c.V
    d = np.abs(U * 2 - 1)
    e = lambda k: clamp(k * r.w / 2.4 + .5)
    z = .10 * (zig(U, 7, 9 if inside else 10) - .5)
    if inside:
        c.put(smooth(.02, .30, V + .10 * (1 - d)), mix(CREAM, TAN, .7), .8)
        c.put(e(V - .20 - .30 * d ** 2 + z), rgb('#d9763f'))
        c.put(smooth(.42, .90, V), rgb('#b84f2c'), .9)
        c.put(smooth(.42, .05, d) * smooth(.12, .36, V) * smooth(.92, .55, V), rgb('#9c4a33'), .55)
        ticks(c, U, V, 9, 3, (.30, .70, .0, .12), .30, .030, lambda a, b: np.pi / 2 + (a - .5) * .6, mix(CREAM, DEEP, .30), PALE, 1 / r.w)
    else:
        c.put(smooth(.30, .66, V), mix(CREAM, TAN, .7), .7)
        c.put(e(V - .66 + z * 1.4), rgb('#d9763f'))
        c.put(smooth(.74, 1, V), rgb('#b84f2c'), .9)
    return c.out()


def hoof(r):
    c = Cloth(r, 1, 1, rgb('#6f4029'), 0, 13)
    c.put(smooth(.45, 0, c.V), rgb('#935d3d'), .8)
    c.put(smooth(.62, .98, c.V), rgb('#4e2a1c'), .8)
    c.M[..., 0] = .10
    return c.out()


PANELS = dict(
    side=(side, (R['side'],)), head=(head, (R['head'],)), nose=(nose, (R['nose'],)), eye=(eye, (R['eye'],)),
    tuftA=(tuft, (R['tuftA'], tuple(CREAM), tuple(mix(CREAM, TAN, .5)), tuple(mix(CREAM, TAN, .75)), 21)), tuftB=(tuft, (R['tuftB'], tuple(TAN), tuple(mix(TAN, DEEP, .6)), tuple(mix(CREAM, TAN, .35)), 22)),
    tuftC=(tuft, (R['tuftC'], tuple(BROWN), tuple(BROWN), tuple(DARK), 23)), horn=(horn, (R['horn'],)),
    coat=(coat, (R['coat'], 'coat', 41, ((-26, .57, 11.0), (64, .62, 9.0), (-92, .53, 8.0)))), bib=(coat, (R['bib'], 'bib', 42, ())), cuff=(cuff, (R['cuff'],)),
    earI=(ear, (R['earI'], True)), earO=(ear, (R['earO'], False)), hoof=(hoof, (R['hoof'],)),
)


def main():
    from sheets import fill
    PANELS_ = {k: (f, tuple(np.array(x) if isinstance(x, tuple) else x for x in a)) for k, (f, a) in PANELS.items()}
    A, M = fill(R, PANELS_, 'goat')
    # 마리마다 빛깔을 곱하는 칸은 셰이더가 1.25 를 곱하므로 그만큼 눌러 담는다
    for k in ('side', 'head', 'nose', 'coat', 'bib', 'cuff', 'tuftA', 'tuftB', 'tuftC', 'earO'):
        r = R[k]
        A[r.y:r.y + r.h, r.x:r.x + r.w] *= .8
    return A, M
