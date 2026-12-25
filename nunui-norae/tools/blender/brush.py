"""천의 결을 그리는 붓. 한쪽은 칼로 벤 듯 또렷하고 다른 쪽은 스르르 풀리는 주름을 그린다"""
import numpy as np
from base import clamp, mix, smooth
from paint import curve, stroke

SHADE = np.array([.735, .690, .790])


def side(X, Y, pts, w):
    """곡선에서 잰 거리와 어느 쪽인지. 돌려주는 값은 (부호 붙은 거리, 0..1 길이 자리, 살필 자리)"""
    p = np.asarray(pts, float)
    m = float(np.max(w)) * 1.3
    lo, hi = p.min(0) - m, p.max(0) + m
    k = (X >= lo[0]) & (X <= hi[0]) & (Y >= lo[1]) & (Y <= hi[1])
    if not k.any():
        return None, None, k
    x, y = X[k], Y[k]
    best, sg, at = np.full(x.shape, 1e9), np.ones(x.shape), np.zeros(x.shape)
    L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    for i, (a, b) in enumerate(zip(p[:-1], p[1:])):
        d = b - a
        l2 = max(d @ d, 1e-12)
        t = clamp(((x - a[0]) * d[0] + (y - a[1]) * d[1]) / l2)
        q = np.hypot(x - a[0] - t * d[0], y - a[1] - t * d[1])
        c = d[0] * (y - a[1]) - d[1] * (x - a[0])
        n = q < best
        best[n], sg[n], at[n] = q[n], np.sign(c[n]) + (c[n] == 0), (L[i] + t[n] * np.sqrt(l2)) / L[-1]
    return best * sg, at, k


def crease(c, pts, w=.014, k=.6, flip=1, lite=.35, n=22, thin=True, raw=False):
    """주름 하나. 점들은 미터 단위의 자리, w 는 그늘이 퍼지는 너비, flip 은 그늘이 지는 쪽"""
    P = curve(pts, n) if len(pts) > 2 else np.linspace(pts[0], pts[1], n)
    s, t, on = side(c.X, c.Y, P, w)
    if s is None:
        return c
    s = s * flip
    env = np.sin(np.pi * clamp(t * .92 + .04)) ** .55 if not raw else np.ones_like(t)
    ww = w * (.30 + .70 * env)
    # 그늘 쪽: 금에서 가장 짙고 바깥으로 풀린다
    g = clamp(s / c.px + .5) * clamp(1 - s / ww) ** 1.6 * env
    g = g * (np.abs(s) < ww * 1.05)
    a = np.zeros(c.X.shape)
    a[on] = clamp(g * k * 1.25)
    c.mul(a, SHADE)
    if thin:
        a = np.zeros(c.X.shape)
        a[on] = clamp((c.px * .75 - np.abs(s - c.px * .5)) / c.px + .5) * env * k * .55
        c.mul(a, SHADE * .82)
    if lite:
        a = np.zeros(c.X.shape)
        a[on] = clamp(-s / c.px + .5) * clamp(1 + s / (ww * .55)) ** 1.3 * env * lite * k * (s > -ww)
        c.put(a, np.ones(3) * .97)
    return c


def drape(c, us, v0=.05, v1=1.02, w=.022, k=.55, wave=.012, seed=1, flip=None):
    """위에서 아래로 떨어지는 주름 여러 가닥"""
    r = np.random.default_rng(seed)
    for i, u in enumerate(us):
        a = v0 + (v1 - v0) * (.05 + .30 * r.random())
        b = v1 if r.random() < .72 else mix(v0, v1, .72 + .2 * r.random())
        x = u * c.wm
        d = wave * (r.random() - .5) * 2
        f = flip if flip is not None else (1 if r.random() < .5 else -1)
        crease(c, [(x + d * .6, a * c.hm), (x - d * .5, mix(a, b, .35) * c.hm), (x + d, mix(a, b, .70) * c.hm), (x + d * 1.6, b * c.hm)], w * (.7 + .6 * r.random()), k * (.75 + .4 * r.random()), f)
    return c


def grade(c, a=.45, col=(.80, .76, .86), v0=.15, v1=1.0):
    """아래로 갈수록 짙어지는 물"""
    return c.mul(smooth(v0, v1, c.V), col, a)


def hems(c, d, w0, w1, ink=.55):
    """박음선: 가는 줄 두 가닥 사이를 조금 짙게"""
    p = c.px
    c.mul(clamp((.0011 - np.abs(d - w0)) / p + .5), SHADE * .85, ink)
    if w1:
        c.mul(clamp((.0011 - np.abs(d - w1)) / p + .5), SHADE * .85, ink)
    return c


def sew(c, pts, l=.013, w=.0011, col=(.95, .95, .94), a=.9, under=True):
    """실땀. 아래에 눌린 자국을 함께 넣는다"""
    p = np.asarray(pts, float)
    for a0, b0 in zip(p[:-1], p[1:]):
        n = max(1, int(np.hypot(*(b0 - a0)) / l))
        if under:
            c.mul(stroke(c.X, c.Y, [a0, b0], w * 1.6, c.px * 1.6), SHADE, .30)
        for i in range(n):
            q0, q1 = a0 + (b0 - a0) * (i + .16) / n, a0 + (b0 - a0) * (i + .72) / n
            c.put(stroke(c.X, c.Y, [q0, q1], w, c.px), col, a)
    return c


def scroll(P0, r, flip=1, turns=1.25, tail=2.4, rise=.9):
    """구름무늬 한 가닥의 길: 꼬리에서 들어와 안으로 감긴다"""
    a = np.linspace(0, turns * 2 * np.pi, 40)
    rr = r * (1 - a / (a[-1] * 1.14))
    S = np.stack([rr * np.sin(a), -rr * np.cos(a)], -1)
    t = np.linspace(1, 0, 16)[:, None]
    T = np.c_[-t * r * tail, -r + r * rise * t ** 1.8]
    q = np.concatenate([T, S[1:]]) * [flip, 1]
    return q + np.asarray(P0, float)


def flame(x, y, h, w, bend=.18, n=26):
    """불꽃 한 잎의 테두리"""
    t = np.linspace(0, 1, n)
    c = x + h * bend * np.sin(t * np.pi * 1.35) * t ** .6
    hw = w * np.sin(np.pi * np.clip(t * .80 + .20, 0, 1)) ** .9 * (1 - t ** 3) ** .8
    yy = y - h * t
    return np.concatenate([np.stack([c - hw, yy], -1), np.stack([c + hw, yy], -1)[::-1]])
