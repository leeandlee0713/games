"""주인공 그림판 그리기"""
import numpy as np
import paint
from base import Curve, bump, clamp, mix, smooth
from fabric import CREAM, GOLD, GOLDD, INK, RED, WINE, Cloth, gold, leather, ragged
from head import BOYH, Head
from layout import HERO
from paint import blob, curve, fbm, noise, oval, poly, rgb, stroke

NIGHT = rgb('#2a2733')
DUSK = rgb('#4b3f52')


def tail(r, wm, hm, seed, big=True):
    """긴 옷자락: 검은 바탕, 밑단의 불꽃, 금테"""
    c = Cloth(r, wm, hm, INK, .045, seed)
    c.grade(NIGHT, .35, .0, .7).grade(rgb('#5a2b38'), .45, 1.05, .75)
    for i, (u, w) in enumerate(((.16, .030), (.36, .040), (.60, .034), (.82, .036))):
        c.fold(u + .02 * np.sin(seed + i), -.05, .55 + .3 * ((i * 7 + seed) % 5) / 5, w, .42, .03 * (-1) ** i)
    c.flames(hm * 1.01, hm * (.34 if big else .28), 5 if big else 4, RED, rgb('#e2703d'), seed=seed, edge=GOLD)
    x = np.minimum(c.X, wm - c.X)
    # 구름무늬
    for (a, b, s, f) in ((.36, .40, .022, 1), (.66, .30, .017, -1), (.60, .52, .020, 1)):
        c.cloud(a * wm, b * hm, s * .74, GOLD * .92, .0015, f, rot=.18 * f)
    c.trim(np.minimum(x, hm - c.Y), .66)
    return c.out()


def robe(r):
    c = Cloth(r, .92, .40, INK, .045, 11)
    c.grade(DUSK, .9, .0, .30).grade(NIGHT, .55, 1.0, .55)
    for u, a, b, w, l in ((.06, .35, 1, .012, .02), (.14, .45, 1.05, .012, -.02), (.22, .30, .95, .013, .03), (.32, .5, 1.05, .010, 0), (.42, .4, 1.05, .012, .02), (.5, .25, 1.05, .010, 0), (.58, .4, 1.05, .012, -.02), (.68, .5, 1.05, .010, 0), (.78, .3, .95, .013, -.03), (.87, .45, 1.05, .012, .02)):
        c.fold(u, a, b, w, .40, l)
    # 등판의 불꽃 문장
    x, y = c.X - .5 * .92, c.Y - .155
    k = np.hypot(x, y)
    ring = clamp((.0030 - np.abs(k - .058)) / c.px + .5) + clamp((.0014 - np.abs(k - .049)) / c.px + .5)
    c.put(ring, GOLD).shine(ring, .9)
    for i in range(9):
        a = i / 9 * 2 * np.pi
        t = np.linspace(0, 1, 14)
        q = np.stack([np.cos(a + .55 * t * t) * (.012 + .030 * t), np.sin(a + .55 * t * t) * (.012 + .030 * t)], -1) + [.46, .155]
        c.put(stroke(c.X, c.Y, q, .0052 * (1 - t) ** .6 * (.3 + t * 2).clip(0, 1), c.px * 1.2), rgb('#d2503a'))
    for s in (1, -1):
        for a, b, z in ((.15, .235, .0165), (.20, .12, .0135)):
            c.cloud((.5 + s * a) * .92, b, z, GOLD * .9, .0015, s, rot=.25 * s)
    c.trim(.40 - c.Y, .60, line=False)
    return c.out()


def scarf(r, wm, hm, seed, tailed=True):
    c = Cloth(r, wm, hm, rgb('#b23434'), .05, seed)
    c.grade(rgb('#8e2430'), .3, 0, .5)
    n = noise(c.U * 5, c.V * 9 * hm + seed, seed)
    c.mul(smooth(.1, .6, n), [.80, .70, .72], .7)
    if tailed:
        for i, u in enumerate((.22, .5, .76)):
            c.fold(u, 0, .9, .05, .34, .04 * (-1) ** i)
        c.grade(rgb('#5e1c2b'), .55, 1.0, .85)
        c.flames(hm * 1.0, hm * .20, 3, rgb('#e07a3e'), rgb('#ffce77'), seed=seed + 2, edge=None, alpha=.95)
        x = np.minimum(c.X, wm - c.X)
        k = smooth(.004 - c.px, .004, x) * smooth(.0075 + c.px, .0075, x)
        c.put(k, GOLD, .95).shine(k, .8)
        for y in (.70, .725):
            k = clamp((.0022 - np.abs(c.Y - y * hm)) / c.px + .5)
            c.put(k, GOLD, .95).shine(k, .8)
        for i in range(3):
            f = 1 if i % 2 else -1
            c.cloud(wm * (.5 + .03 * f), hm * (.16 + .19 * i), .0125, rgb('#e0a05a'), .0015, f, rot=.95 * f, metal=.6)
        fr = smooth(.955, .985, c.V)
        c.put(fr * (.5 + .5 * np.sin(c.X * 1500)), rgb('#f0c07a'), .8)
    else:
        for i in range(9):
            y = (i + .5) / 9
            k = np.exp(-((c.V - y - .05 * np.sin(c.U * 9 + i)) / .030) ** 2) * (.4 + .6 * smooth(-.2, .5, noise(c.U * 7, c.V * 0 + i * 3.1, 9)))
            c.mul(k, [.66, .55, .60], .62)
            c.put(np.exp(-((c.V - y - .06 - .05 * np.sin(c.U * 9 + i)) / .020) ** 2), rgb('#dc6250'), .38)
    return c.out()


def lining(r):
    c = Cloth(r, .28, .38, rgb('#8c2630'), .05, 17)
    c.grade(rgb('#5b1826'), .0, 1.0, .55)
    for j in range(9):
        for i in range(5):
            x, y = (i + .5 * (j % 2)) * .062, j * .045 + .02
            k = poly(c.X, c.Y, [(x, y - .017), (x + .012, y), (x, y + .017), (x - .012, y)], c.px * 1.5) - poly(c.X, c.Y, [(x, y - .012), (x + .0085, y), (x, y + .012), (x - .0085, y)], c.px * 1.5)
            c.put(k, rgb('#c1503f'), .6)
    return c.out()


def boot(r):
    c = Cloth(r, .34, .56, rgb('#4a3b3c'), .05, 23)
    c.M[..., 0] = .35
    n = fbm(c.X * 40, c.Y * 40, 3, 4)
    c.mul(smooth(.1, .6, n), [.80, .74, .72], .5)
    c.grade(rgb('#7a5542'), .55, .95, .65).grade(rgb('#2f2830'), .25, .0, .5)
    for v, k in ((.30, .4), (.38, .5), (.45, .4), (.52, .6), (.57, .5)):
        g = np.exp(-((c.V - v - .02 * np.sin(c.U * 12 + v * 40)) / .008) ** 2)
        c.mul(g, [.62, .55, .58], k)
        c.put(np.exp(-((c.V - v - .018 - .02 * np.sin(c.U * 12 + v * 40)) / .008) ** 2), rgb('#a98770'), k * .45)
    # 앞코와 뒤축을 감싼 가죽
    a = np.abs(((c.U + .5) % 1) - .5)
    toe = smooth(.755, .765, c.V + .05 * np.cos(c.U * 2 * np.pi))
    c.put(toe, rgb('#3a2c30'), .95)
    k = clamp((.0022 - np.abs((c.V + .05 * np.cos(c.U * 2 * np.pi) - .76) * .56)) / c.px + .5)
    c.put(k, GOLD).shine(k, .9)
    return c.out()


def pants(r):
    c = Cloth(r, .38, .60, rgb('#35323d'), .05, 29)
    c.grade(rgb('#26232d'), .55, 1.0, .5)
    for u, a, b, w, l in ((.1, .02, .35, .02, .1), (.3, .0, .3, .02, -.12), (.62, .02, .32, .02, .1), (.85, 0, .3, .02, -.1), (.2, .6, .95, .02, .1), (.5, .62, 1, .02, -.1), (.8, .6, .95, .02, .08)):
        c.fold(u, a, b, w, .42, l)
    for v in (.60, .66, .72, .90):
        c.mul(np.exp(-((c.V - v - .015 * np.sin(c.U * 15 + v * 30)) / .010) ** 2) * (.5 + .5 * np.sin(c.U * 6.28 + v * 9)), [.62, .58, .66], .6)
    # 바깥 솔기를 따라 내려오는 붉은 띠
    d = np.abs(c.X - .25 * .38)
    k = clamp((.011 - d) / c.px + .5)
    c.put(k, rgb('#7e2430'), .95)
    k = clamp((.0016 - np.abs(d - .0135)) / c.px + .5)
    c.put(k, GOLD, .95).shine(k, .85)
    for i in range(9):
        y = .04 + i * .062
        k = poly(c.X, c.Y, [(.095, y - .012), (.102, y), (.095, y + .012), (.088, y)], c.px * 1.3)
        c.put(k, rgb('#d98a45'), .9)
    return c.out()


def sleeve(r):
    c = Cloth(r, .46, .26, INK, .045, 31)
    c.grade(DUSK, .7, .0, .35)
    for i in range(11):
        c.fold(.04 + i * .092, .12 + .1 * (i % 3), 1.0, .016, .40, .03 * (-1) ** i)
    # 붉은 단과 금선, 그 사이에 마름모와 작은 점
    d, p = .26 - c.Y, c.px
    b = lambda y0, y1: smooth(y0 - p, y0 + p, d) * smooth(y1 + p, y1 - p, d)
    c.put(b(-1, .056), RED).shine(b(-1, .056), 0)
    c.mul(b(.044, .056), [.80, .72, .74], .7)
    c.put(b(.0560, .0592), GOLD * .95).shine(b(.0560, .0592), .9)
    c.put(b(.0640, .0656), GOLD * .80, .9).shine(b(.0640, .0656), .8)
    w = .46 / 12
    x = (c.X % w) - w / 2
    q = np.abs(x) / .0105 + np.abs(d - .0430) / .0078
    a, e = clamp((1 - q) * 9), clamp((.60 - q) * 9)
    c.put(a, GOLD * .95).shine(a - e, .9)
    c.put(e, rgb('#7a1c28')).shine(e, 0)
    k = oval(np.abs(x) - w / 2, d, (0, .0430), (.0022, .0022), p * 1.5)
    c.put(k, GOLD).shine(k, .9)
    c.trim(d, .70)
    return c.out()


def nail(r):
    """손톱 한 장. 바깥은 살빛 그대로다"""
    c = Cloth(r, .012, .0155, rgb('#fff4ea'), 0, 5)
    U, V = c.U * 2 - 1, c.V * 2 - 1
    half = .60 - .10 * smooth(.30, .95, V)
    d = np.maximum(np.abs(U) - half * np.sqrt(np.maximum(1 - (np.maximum(-V - .10, 0) / .52) ** 2, 0)), np.maximum(V - .80 + .22 * U * U, -.62 - V))
    e = 1.6 * 2 / c.U.shape[1]
    k = clamp(.5 - d / e)
    c.put(clamp(.5 - (d - .075) / e), rgb('#d9988a'), .85)
    c.put(k, rgb('#ffd9cf'))
    c.put(k * smooth(.42, .56, V + .10 * U * U), rgb('#fff3ec'), .9)
    c.put(k * smooth(-.20, -.62, V), rgb('#f6bcb0'), .55)
    c.put(oval(U, V, (-.22, -.02), (.085, .34), e * 1.2), np.array([1, 1, .99]), .85)
    return c.out()


def under(r):
    c = Cloth(r, .24, .50, rgb('#3b3743'), .05, 37)
    for i in range(16):
        v = .06 + i * .058
        k = np.exp(-((c.V - v - .012 * np.sin(c.U * 9 + i * 2)) / .009) ** 2) * (.35 + .65 * (np.sin(c.U * 6.28 + i * 1.9) > -.3))
        c.mul(k, [.64, .60, .68], .55 * (1 + .8 * bump(v, .52, .10)))
        c.put(np.exp(-((c.V - v - .022 - .012 * np.sin(c.U * 9 + i * 2)) / .008) ** 2), np.ones(3), .07)
    return c.out()


def bracer(r):
    c = leather(r, .22, .15, '#5b3d33', 41)
    d = np.minimum(c.Y, .15 - c.Y)
    k = smooth(.0125 + c.px, .0125, d)
    c.put(k, GOLD).shine(k, .95)
    k = clamp((.0014 - np.abs(d - .0125)) / c.px + .5) + clamp((.0008 - np.abs(d - .0055)) / c.px + .5)
    c.put(k, GOLDD, .9)
    # 꿰맨 자리
    s = clamp((.0011 - np.abs(d - .0185)) / c.px + .5) * (np.sin(c.X * 1100) > -.2)
    c.put(s, rgb('#d9b27a'), .9)
    for i in range(4):
        x = .055 * i + .0275
        for q in ([(-.016, .038), (0, .062), (.016, .038)], [(-.016, .112), (0, .088), (.016, .112)]):
            k = stroke(c.X, c.Y, np.array(q) + [x, 0], .0016, c.px)
            c.put(k, GOLD * .92).shine(k, .9)
        k = poly(c.X, c.Y, [(x, .064), (x + .009, .075), (x, .086), (x - .009, .075)], c.px)
        c.put(k, rgb('#b8393a')).shine(k, .4)
    return c.out()


def bandage(r):
    c = Cloth(r, .20, .20, rgb('#e4d8c8'), .05, 43)
    # 위 겹의 가장자리가 아래 겹에 그늘을 드리운다
    f = (c.V * 12 + c.U) % 1
    c.mul(smooth(.30, .0, f), [.70, .60, .62], .85)
    c.put(smooth(.62, .92, f), np.ones(3), .42)
    c.mul(smooth(.95, .985, f), [.66, .56, .56], .9)
    for i in range(3):
        c.mul(np.exp(-(((f - .36 - i * .17)) / .03) ** 2) * smooth(.0, .3, noise(c.X * 40 + i, c.Y * 9, i)), [.88, .82, .80], .5)
    c.mul(smooth(.25, .7, fbm(c.X * 12, c.Y * 12, 5, 3)), [.90, .82, .78], .4)
    return c.out()


def cape(r):
    c = Cloth(r, 1.15, .22, rgb('#3a3541'), .045, 47)
    c.grade(DUSK, .6, 0, .4)
    for i in range(15):
        c.fold(.03 + i * .066, .1 + .12 * (i % 2), 1.0, .010, .42, .02 * (-1) ** i)
    for i in range(8):
        c.cloud((i + .5) * 1.15 / 8, .122 + .008 * (-1) ** i, .0150, GOLD * .92, .0016, 1 if i % 2 else -1)
    c.trim(.22 - c.Y, .72)
    return c.out()


def belt(r, wm, hm, base):
    c = leather(r, wm, hm, base, 51)
    d = np.minimum(c.Y, hm - c.Y)
    k = smooth(.0034 + c.px, .0034, d)
    c.put(k, GOLD).shine(k, .95)
    c.put(clamp((.0007 - np.abs(d - .0040)) / c.px + .5), GOLDD, .8)
    n = int(wm / .042)
    for i in range(n):
        x = (i + .5) * wm / n
        k = oval(c.X, c.Y, (x, hm / 2), (.0068, .0068), c.px)
        c.put(k, GOLD).shine(k, .95)
        c.put(oval(c.X, c.Y, (x, hm / 2), (.0034, .0034), c.px), rgb('#b23a36'), 1)
    return c.out()


def sash(r):
    c = Cloth(r, .80, .085, rgb('#a23231'), .05, 53)
    for i in range(5):
        y = .1 + i * .2
        c.mul(np.exp(-((c.V - y - .07 * np.sin(c.U * 4 * np.pi + i * 2)) / .05) ** 2), [.68, .56, .62], .6)
        c.put(np.exp(-((c.V - y - .10 - .07 * np.sin(c.U * 4 * np.pi + i * 2)) / .035) ** 2), rgb('#d9654f'), .35)
    d = np.minimum(c.Y, .085 - c.Y)
    k = smooth(.005 + c.px, .005, d)
    c.put(k, GOLD).shine(k, .85)
    return c.out()


def tube(r):
    c = Cloth(r, .24, .36, rgb('#7c2229'), .03, 57)
    c.M[..., 0] = .6
    for v in (.06, .12, .30, .70, .88, .94):
        k = clamp((.0055 - np.abs((c.V - v) * .36)) / c.px + .5)
        c.put(k, GOLD).shine(k, .98)
    for j in (.40, .52, .64):
        for i in range(4):
            c.spiral((i + .5 * ((j * 100) % 3 > 1)) * .06 + .02, j * .36, .013, GOLD, .0012, 1)
    return c.out()


def glove(r):
    c = leather(r, .11, .16, '#3f343c', 61)
    c.M[..., 0] = .35
    d = np.abs(c.V - .06) * .16
    k = clamp((.0030 - d) / c.px + .5)
    c.put(k, GOLD).shine(k, .9)
    for i in range(4):
        x = (.17 + i * .22) * .11
        c.mul(np.exp(-((c.X - x) / .0022) ** 2) * smooth(.1, .3, c.V), [.60, .55, .60], .7)
    return c.out()


def swatch(r, base, seed):
    return gold(r, base, seed).out()


def hide(r):
    return leather(r).out()


def fur(r, base='#f3e9dc', dark='#b99f93'):
    """털 한 겹. 가로로 네 뭉치가 들어가고, 세로는 뿌리에서 끝으로 간다"""
    c = Cloth(r, .06, .06, rgb(base), 0, 63)
    c.put(smooth(.50, .0, c.V), rgb(dark), .62)
    # 뭉치 가장자리로 갈수록 살짝 그늘지고, 가는 결이 몇 줄만 지난다
    u = c.U * 4 % 1
    e = np.abs(u - .5) * 2
    c.mul(smooth(.55, 1.0, e) * smooth(1.0, .3, c.V), [.86, .78, .80], .55)
    for i, (a, b, w) in enumerate(((.30, .25, .030), (.52, .10, .026), (.70, .35, .028))):
        x = u - a - (.5 - a) * smooth(.3, 1.0, c.V) * .8
        t = clamp((c.V - b) / (.95 - b))
        c.mul(np.exp(-(x / (w * (1.1 - t))) ** 2) * np.sin(np.pi * t) ** .7, [.78, .69, .72], .65)
    c.put(smooth(.70, 1.0, c.V), np.ones(3), .45)
    return c.out()


def eyes(name):
    r = HERO[name]
    def skin():
        M = np.zeros((r.h, r.w, 3))
        M[:] = [0, .5, 0]
        M[..., 2] = paint.ridge(r.w, r.h)
        h = Head(**BOYH)
        return paint.face(r.w, r.h, dict(eye=h.eye, lip=h.lip, chin=h.chin()), skin='#fff4ea', blush=.16, lipk=.20, tk=.34, bridge=.35), M
    return dict(face=skin, iris=lambda: paint.iris(r.w), white=lambda: paint.white(r.w, r.h), lash=lambda: paint.lash(r.w, r.h, '#29131a', '#94382f'), brow=lambda: paint.brow(r.w, r.h), rim=lambda: flat(r, [.80, .47, .42]), ink=lambda: paint.ink(r.w, r.h))[name]()


def flat(r, col):
    return np.ones((r.h, r.w, 3)) * col


def glow(r):
    g = Cloth(r, 1, 1, rgb('#ff8a3c'), 0)
    g.put(blob(g.U, g.V, (.42, .38), (.30, .30)), rgb('#fff0b8'), 1).put(smooth(.35, .52, np.hypot(g.U - .5, g.V - .5)), rgb('#d63a26'), .8)
    return g.out()


def collar(r):
    c = Cloth(r, .95, .036, rgb('#a83232'), .04, 71)
    d = np.minimum(c.Y, .036 - c.Y)
    k = smooth(.0068 + c.px, .0068, d)
    c.put(k, GOLD).shine(k, .92)
    c.put(clamp((.0008 - np.abs(d - .0072)) / c.px + .5), GOLDD, .9)
    for i in range(24):
        c.spiral(.02 + i * .04, .0215, .0062, GOLD, .0009, 1 if i % 2 else -1, tail=1.6)
    return c.out()


def peplum(r):
    c = Cloth(r, .95, .17, rgb('#7d2530'), .05, 73)
    for i in range(16):
        c.fold(.03 + i * .062, 0, 1, .010, .4)
    c.trim(.17 - c.Y, .60, red=False)
    return c.out()


R = HERO
PANELS = {k: (eyes, (k,)) for k in ('face', 'iris', 'white', 'lash', 'brow', 'rim', 'ink')}
PANELS.update(
    hairA=(paint.hair, (R['hairA'].w, R['hairA'].h, '#43344a', '#2b2132', '#a2383a', 21, .74, .42)),
    hairB=(paint.hair, (R['hairB'].w, R['hairB'].h, '#43344a', '#2b2132', '#c03a33', 22, .60, .58)),
    cord=(flat, (R['cord'], tuple(rgb('#b5312e')))), gold=(swatch, (R['gold'], '#e6b869', 3)), steel=(swatch, (R['steel'], '#b9bcc9', 5)),
    leather=(hide, (R['leather'],)), glow=(glow, (R['glow'],)), fur=(fur, (R['fur'],)), robe=(robe, (R['robe'],)), collar=(collar, (R['collar'],)),
    tailBL=(tail, (R['tailBL'], .30, .66, 1)), tailBR=(tail, (R['tailBR'], .30, .66, 2)), tailFL=(tail, (R['tailFL'], .27, .60, 3)), tailFR=(tail, (R['tailFR'], .24, .48, 4, False)),
    lining=(lining, (R['lining'],)), peplum=(peplum, (R['peplum'],)), sleeve=(sleeve, (R['sleeve'],)), under=(under, (R['under'],)), pants=(pants, (R['pants'],)), boot=(boot, (R['boot'],)),
    bracer=(bracer, (R['bracer'],)), wrapc=(bandage, (R['wrapc'],)), belt=(belt, (R['belt'], .78, .034, '#4b342f')), sash=(sash, (R['sash'],)), swrap=(scarf, (R['swrap'], .60, .14, 3, False)),
    stail=(scarf, (R['stail'], .15, 1.10, 5)), cape=(cape, (R['cape'],)), tube=(tube, (R['tube'],)), glove=(glove, (R['glove'],)), nail=(nail, (R['nail'],)), sashend=(scarf, (R['sashend'], .055, .34, 8)),
)


def main():
    from sheets import fill
    return fill(HERO, PANELS, 'hero')
