"""머리카락. 뿌리는 넓고 끝은 뾰족한 가닥을 곡선 따라 세운다. 단위는 머리 하나"""
import numpy as np
from base import Curve, LOD, Mesh, NB, Path, clamp, mix, seg, smooth, unit
import sdf

CEN = np.array([0, .52, -.03])


def lock(m, pts, w, W, uv, mat, th=.30, width=None, up=None, bend=0.0, n=14, k=8, ridge=.12, twist=0.0, back=.35, tint=0.0, ao=(.55, 1.0), line=1.0, cen=None, lift=0.0, cut=0.0, slot=0, soft=0.0):
    """가닥 하나.
    pts 지나는 점, w 가장 넓은 반폭, th 두께/반폭, width 길이를 따른 너비 곡선,
    up 겉을 향하는 쪽(없으면 머리 가운데에서 바깥), bend 가로로 휘어 감싸는 정도"""
    if LOD[0] < 1:
        n, k = seg(n, 3), seg(k, 2)
    p = Path(pts)
    t = np.linspace(0, 1, n + 1) ** .92
    C = p(t)
    T = p.tan(t)
    cen = CEN if cen is None else np.asarray(cen, float)
    if up is None:
        U = unit(C - cen)
        # 아래로 늘어진 데서는 옆으로만 바깥을 본다
        lo = smooth(.35, -.2, C[:, 1])[:, None]
        U = unit(U * [1, 1, 1] * (1 - lo) + unit((C - cen) * [1, 0, 1]) * lo)
    else:
        up = np.asarray(up, float)
        if up.ndim == 1:
            U = np.broadcast_to(unit(up), C.shape)
        else:
            q = np.linspace(0, 1, len(up))
            U = unit(np.stack([np.interp(t, q, up[:, j]) for j in range(3)], -1))
    B = unit(np.cross(T, U))
    U = unit(np.cross(B, T))
    if twist:
        a = np.linspace(0, twist, n + 1)[:, None]
        B, U = B * np.cos(a) + U * np.sin(a), U * np.cos(a) - B * np.sin(a)
    ww = Curve(width or [(0, .62), (.18, .92), (.42, 1.0), (.72, .72), (.90, .34), (1, .02)])(t) * w
    s = np.linspace(-1, 1, k + 1)
    # 겉은 둥글게 솟고 결을 따라 얕은 골이 진다
    top = (1 - np.abs(s) ** 2.1) * (1 + ridge * np.cos(s * np.pi * 3))
    P = C[:, None] + B[:, None] * (s[None, :, None] * ww[:, None, None]) + U[:, None] * ((top[None] * th - bend * s[None] ** 2) * ww[:, None])[..., None]
    Q = C[:, None] + B[:, None] * (s[None, :, None] * ww[:, None, None]) - U[:, None] * ((back * th * (1 - np.abs(s) ** 2.1)[None] + bend * s[None] ** 2) * ww[:, None])[..., None]
    if lift:
        P, Q = P + U[:, None] * lift, Q + U[:, None] * lift
    N = grid_n(P)
    M = -grid_n(Q)
    if soft:
        # 머리에 붙은 데는 둥근 머리의 법선을 섞어 빛이 큰 덩어리로 갈라지게 하고, 삐친 끝은 제 모양대로 둔다
        d = P - cen
        g = soft * smooth(1.05, .72, np.linalg.norm(d, axis=-1, keepdims=True))
        sg = np.sign((N * U[:, None]).sum(-1, keepdims=True) + 1e-9)
        N = unit(N * sg * (1 - g) + unit(d) * g) * sg
    from base import cells
    F = cells(n, k)
    S, V = np.meshgrid((s + 1) / 2, t, indexing='xy')
    f = np.cross(P[1, k // 2] - P[0, k // 2], P[0, k // 2 + 1] - P[0, k // 2])
    fl = (f * U[0]).sum() < 0
    a = mix(ao[0], ao[1], smooth(0, .22, V))
    pt = P.reshape(-1, 3)
    qt = Q.reshape(-1, 3)
    ww_ = W(pt, V.ravel()) if callable(W) else W
    m.add(P, F, uv(S, V), ww_, mat, N, slot, ao=a, line=line * smooth(-.02, .10, V) , flip=fl)
    ww_ = W(qt, V.ravel()) if callable(W) else W
    if LOD[0] > .4 or back > .5:
        m.add(Q, F, uv(S, V), ww_, mat, M, slot, ao=a * .55, line=line * smooth(-.02, .10, V), flip=not fl)
    return m


def skullf(hd, c):
    """가운데 c 에서 d 쪽으로 뻗은 줄이 머리통 겉면과 만나는 자리. 정수리를 가운데 둔 둥근 지도에 거리를 적어 두고 쓴다"""
    c = np.asarray(c, float)
    memo = hd.__dict__.setdefault('_skull', {})
    key = tuple(c.round(4))
    M = 220
    if key not in memo:
        G, Nn = hd.G.reshape(-1, 3), hd.N.reshape(-1, 3)
        k = np.array([-1, 1, 1.0])
        G, Nn = np.concatenate([G, G * k]) - c, np.concatenate([Nn, Nn * k])
        l = np.linalg.norm(G, axis=-1)
        D = G / l[:, None]
        ok = D[:, 1] > -.97
        G, Nn, l, D = G[ok], Nn[ok], l[ok], D[ok]
        f = np.sqrt(2 / (1 + D[:, 1]))
        i = np.clip(((D[:, 0] * f + 2) / 4 * M).astype(int), 0, M - 1)
        j = np.clip(((D[:, 2] * f + 2) / 4 * M).astype(int), 0, M - 1)
        X, Z = (i + .5) / M * 4 - 2, (j + .5) / M * 4 - 2
        q = np.sqrt(np.maximum(1 - (X * X + Z * Z) / 4, 0))
        d = np.stack([X * q, 1 - (X * X + Z * Z) / 2, Z * q], -1)
        r = clamp((G * Nn).sum(-1) / np.maximum((d * Nn).sum(-1), .2), l * .985, l * 1.015)
        S, C = np.zeros((M, M)), np.zeros((M, M))
        np.add.at(S, (i, j), r)
        np.add.at(C, (i, j), 1)
        for _ in range(60):
            hole = C == 0
            if not hole.any():
                break
            A, B = np.pad(S / np.maximum(C, 1), 1), np.pad((C > 0) * 1.0, 1)
            s = sum(A[1 + x:M + 1 + x, 1 + y:M + 1 + y] for x in (-1, 0, 1) for y in (-1, 0, 1))
            n = sum(B[1 + x:M + 1 + x, 1 + y:M + 1 + y] for x in (-1, 0, 1) for y in (-1, 0, 1))
            g = hole & (n > 0)
            S[g], C[g] = s[g] / n[g], 1
        memo[key] = S / np.maximum(C, 1)
    T = memo[key]

    def skull(d):
        f = np.sqrt(2 / np.maximum(1 + d[..., 1], .02))
        x, z = clamp((d[..., 0] * f + 2) / 4 * M - .5, 0, M - 1.001), clamp((d[..., 2] * f + 2) / 4 * M - .5, 0, M - 1.001)
        i, j = x.astype(int), z.astype(int)
        a, b = x - i, z - j
        r = (T[i, j] * (1 - a) + T[i + 1, j] * a) * (1 - b) + (T[i, j + 1] * (1 - a) + T[i + 1, j + 1] * a) * b
        return c + d * r[..., None]
    return skull


def polar(hd, c=(0, .50, -.05)):
    """앞에서 a 도, 정수리에서 e 도 돌아간 쪽의 머리 겉면에서 o 만큼 띄운 점"""
    c = np.asarray(c, float)
    sk = skullf(hd, c)

    def f(a, e, o):
        a, e = np.deg2rad(a), np.deg2rad(e)
        d = np.array([np.sin(a) * np.sin(e), np.cos(e), np.cos(a) * np.sin(e)])
        return sk(d[None])[0] + d * o
    return f


# 넓게 흐르다 끝 셋째 토막에서 칼끝처럼 모이는 너비
BLADE = [(0, .72), (.22, .98), (.56, 1.0), (.76, .74), (.90, .38), (1, .02)]


def cap(m, hd, tie, off, W, uv, mat, line, cols=84, rows=13, cen=None, slot=0, ao=None, start=.10, power=.85, ln=1.0):
    """머리통을 덮는 껍질. 결이 tie 쪽 한 점에 모인다. line(방위) 는 끝단의 높이, off(방위각, 0..1) 는 뜨는 높이"""
    c = np.array([0, .50, -.05]) if cen is None else np.asarray(cen, float)
    ax = unit(np.asarray(tie, float) - c)
    ex = np.array([1.0, 0, 0])
    ey = unit(np.cross(ax, ex))
    skull = skullf(hd, c)
    cols, rows = seg(cols, 14), seg(rows, 4)
    ph = np.linspace(0, 2 * np.pi, cols + 1)
    way = lambda f, th: ax * np.cos(th)[..., None] + (ex * np.cos(f)[..., None] + ey * np.sin(f)[..., None]) * np.sin(th)[..., None]
    ths = np.linspace(.35, 3.0, 70)
    p = skull(way(ph[:, None] + 0 * ths, ths[None] + 0 * ph[:, None]))
    ok = p[..., 1] > line(np.arctan2(np.abs(p[..., 0]), p[..., 2]))
    first = np.where(ok.all(1), 69, (~ok).argmax(1))
    tm = ths[np.maximum(first - 1, 0)]
    # 금이 들쭉날쭉하지 않게 고른다
    h = min(8, cols // 2)
    e = np.r_[tm[-h - 1:-1], tm, tm[1:h + 1]]
    w = np.hanning(9 if cols > 40 else 5)
    tm = np.convolve(e, w / w.sum(), 'same')[h:-h]
    s = np.linspace(0, 1, rows + 1) ** power
    TH = start + (tm[:, None] - start) * s[None]
    P = skull(way(ph[:, None] + 0 * TH, TH))
    n = unit(P - c)
    P = P + n * off(ph[:, None] + 0 * TH, s[None] + 0 * TH)[..., None]
    from base import cells
    N = grid_n(P)
    N[0] = N[-1] = unit(N[0] + N[-1])
    if (N * n).sum() < 0:
        N = -N
    F = cells(cols, rows)
    f = np.cross(P[1, 2] - P[0, 2], P[0, 3] - P[0, 2])
    UU, VV = np.meshgrid(ph / (2 * np.pi), 1 - s, indexing='ij')
    pt = P.reshape(-1, 3)
    m.add(P, F, uv(UU, VV), W(pt, VV.ravel()) if callable(W) else W, mat, N, slot, line=ln, ao=1.0 if ao is None else ao(ph[:, None] + 0 * TH), flip=(f * n[0, 2]).sum() < 0)
    return P, n


def scalp(m, hd, tie, W, uv, mat, line, cols=84, rows=13, off=.048, ridges=30, rise=.012, cen=None, slot=0, start=.10):
    """뒤로 넘겨 묶은 정수리"""
    if LOD[0] < .7:
        rise = 0
    g = lambda ph: np.abs(np.sin(ph * ridges / 2)) ** .7
    o = lambda ph, s: off * smooth(1.02, .80, s) + .006 + rise * (g(ph) - .6) * smooth(0, .12, s) * smooth(1.0, .9, s)
    cap(m, hd, tie, o, W, uv, mat, line, cols, rows, cen, slot, ao=lambda ph: .72 + .28 * g(ph), start=start)
    return m


def grid_n(P):
    du = np.gradient(P, axis=0)
    dv = np.gradient(P, axis=1)
    n = np.cross(dv, du)
    l = np.linalg.norm(n, axis=-1)
    bad = l < 1e-12
    n = unit(n)
    if bad.any():
        n[bad] = np.roll(n, 1, 0)[bad]
    c = P.mean((0, 1))
    return n if (n * 1).sum() is None else n
