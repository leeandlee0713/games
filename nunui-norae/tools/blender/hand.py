"""손. 손목이 원점이고 손가락은 -y 로 뻗는다. 손바닥은 몸 쪽, 엄지는 앞을 본다"""
import numpy as np
from base import *
import sdf

FING = dict(in_=(.0285, -.088, .042, .0235, .0215, .0083), mi=(.0095, -.092, .0465, .0270, .0230, .0085), ri=(-.0095, -.088, .0435, .0255, .0220, .0081), pi=(-.0265, -.080, .035, .0200, .0185, .0072))


def bones(k, h=1.0):
    """손가락 마디의 자리. k=+1 은 +x 쪽 손"""
    o = {}
    for n, (z, y, a, b, c, r) in FING.items():
        # 가만히 있어도 조금 굽는다
        p0 = np.array([0, y, z])
        d1 = np.array([-k * .10, -1, 0.02 * np.sign(z)])
        d2 = np.array([-k * .34, -1, 0])
        d3 = np.array([-k * .52, -1, 0])
        p1 = p0 + unit(d1) * a
        p2 = p1 + unit(d2) * b
        p3 = p2 + unit(d3) * c
        o[n] = [p * h for p in (p0, p1, p2, p3)] + [r * h]
    q0 = np.array([-k * .010, -.030, .026])
    q1 = q0 + np.array([-k * .004, -.032, .022])
    q2 = q1 + np.array([-k * .003, -.026, .009])
    q3 = q2 + np.array([-k * .003, -.020, .001])
    o['th'] = [p * h for p in (q0, q1, q2, q3)] + [.0100 * h]
    return o


def flesh(k, h=1.0, thick=1.0):
    B = bones(k, h)
    t = thick

    def f(p):
        # 손등뼈 네 줄기와 손바닥 살
        d = None
        for n in ('in_', 'mi', 'ri', 'pi'):
            z = B[n][0][2]
            a = np.array([k * .001, -.004, z * .52 / h]) * h
            c = sdf.cone(p, a, B[n][0], .0150 * h * t, B[n][4] * 1.18 * t)
            d = c if d is None else sdf.smin(d, c, .012 * h)
        d = sdf.smin(d, sdf.egg(p, np.array([-k * .006, -.040, .020]) * h, np.array([.0125, .030, .0165]) * h * t), .012 * h)
        d = sdf.smin(d, sdf.egg(p, np.array([-k * .005, -.045, -.022]) * h, np.array([.0105, .030, .0125]) * h * t), .012 * h)
        d = sdf.smin(d, sdf.egg(p, np.array([0, .012, 0]) * h, np.array([.0175, .036, .0225]) * h * t), .014 * h)
        for n in ('in_', 'mi', 'ri', 'pi'):
            p0, p1, p2, p3, r = B[n]
            r = r * t
            g = sdf.cone(p, p0, p1, r * 1.10, r * .98)
            g = sdf.smin(g, sdf.cone(p, p1, p2, r * .99, r * .88), .002 * h)
            g = sdf.smin(g, sdf.cone(p, p2, p3, r * .90, r * .54), .002 * h)
            d = sdf.smin(d, g, .0045 * h)
        q0, q1, q2, q3, r = B['th']
        r = r * t
        g = sdf.cone(p, q0, q1, r * 1.35, r * 1.02)
        g = sdf.smin(g, sdf.cone(p, q1, q2, r * 1.0, r * .92), .002 * h)
        g = sdf.smin(g, sdf.cone(p, q2, q3, r * .95, r * .56), .002 * h)
        return sdf.smin(d, g, .010 * h)
    return f, B


def weigh(sk, side, k, h=1.0):
    """살점이 가장 가까운 마디를 따라간다. P 는 손목 기준"""
    B = bones(k, h)
    ids = {n: (sk.id(f'{n[:2]}1{side}'), sk.id(f'{n[:2]}2{side}')) for n in B}
    hd = sk.id(f'hand{side}')

    def seg(p, a, b):
        d = b - a
        t = clamp(((p - a) @ d) / (d @ d))
        return np.linalg.norm(p - a - t[:, None] * d, axis=1), t

    def f(P):
        W = np.zeros((len(P), NB))
        names = list(B)
        D = np.stack([np.minimum(seg(P, B[n][0], B[n][1])[0], np.minimum(seg(P, B[n][1], B[n][2])[0], seg(P, B[n][2], B[n][3])[0])) for n in names], 1)
        near = D.argmin(1)
        r = np.arange(len(P))
        for j, n in enumerate(names):
            p0, p1, p2, p3, rad_ = B[n]
            d1 = unit(p1 - p0)
            s = (P - p0) @ d1
            on = smooth(-.010 * h, .012 * h, s) if n != 'th' else smooth(-.002 * h, .022 * h, s)
            two = smooth(-.008 * h, .008 * h, (P - p1) @ unit(p2 - p1))
            w = on * (near == j)
            W[:, ids[n][0]] += w * (1 - two)
            W[:, ids[n][1]] += w * two
        W[:, hd] += np.maximum(1 - W.sum(1), 0)
        return W
    return f


def hand(m, sk, side, uv, mat, tris=1500, h=1.0, thick=1.0, cut=None, off=0.0, step=.0021, place=None, line=.9, keep=None, slot=0, tag=0, tuck=None):
    """손 하나를 붙인다. off 로 부풀리고 cut(p)>0 인 데를 잘라 내면 장갑이 된다. tuck(p) 는 장갑 밑 살을 안으로 들이는 깊이"""
    import bl
    k = -1 if side == 'L' else 1
    f0, B = flesh(k, h, thick)
    f = f0
    if off or cut:
        f = lambda p: sdf.smax(f0(p) - off, cut(p) if cut else -1.0 + 0 * p[:, 0], .0012)
    lo, hi = np.array([-.045, -.200, -.050]) * h, np.array([.045, .034, .072]) * h
    tris = int(tris * LOD[0])
    V, T = sdf.nets(f, lo, hi, step * h)
    P, T = bl.thin(V, T, tris)
    P, N = sdf.snap(f, P, 3)
    if keep is not None:
        ok = keep(P)
        T = T[ok[T].any(1)]
        u = np.unique(T)
        re = -np.ones(len(P), int)
        re[u] = np.arange(len(u))
        P, N, T = P[u], N[u], re[T]
    W = weigh(sk, side, k, h)(P)
    if tuck is not None:
        P = P - N * tuck(P)[:, None]
    M = sk.world[f'hand{side}']
    m.add(P @ M[:3, :3].T + M[:3, 3], T, uv(P, N, k), W, mat, N @ M[:3, :3].T, slot, line, 1.0, tag)
    return m


def nails(m, sk, side, uv, mat, h=1.0, thick=1.0, slot=0, tag=0):
    """손톱. 끝마디 등에 얹은 얇은 조각에 손톱을 그려 넣는다"""
    if LOD[0] < .9:
        return m
    k = -1 if side == 'L' else 1
    f, B = flesh(k, h, thick)
    M = sk.world[f'hand{side}']
    wt = weigh(sk, side, k, h)
    V, U = np.meshgrid(np.linspace(-1, 1, 5), np.linspace(-1, 1, 5))
    for n, (_, p1, p2, p3, r) in B.items():
        d = unit(p3 - p2)
        o = np.array([k * .5, 0, .87]) if n == 'th' else np.array([k, 0, 0.])
        o = unit(o - d * (o @ d))
        s = np.cross(d, o)
        L = np.linalg.norm(p3 - p2)
        c = p2 + d * (L * .60) + o * r * .7
        P = c + d * (V * L * .58)[..., None] + s * (U * r * .66)[..., None]
        P, N = sdf.snap(f, P.reshape(-1, 3), 5)
        P = P + N * .00035 * h
        m.add(P @ M[:3, :3].T + M[:3, 3], cells(4, 4), uv((U + 1) / 2, (V + 1) / 2), wt(P), mat, N @ M[:3, :3].T, slot, 0.0, 1.0, tag, flip=(np.cross(s, d) @ o) < 0)
    return m
