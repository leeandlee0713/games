"""산양. 몸은 부피로 빚고 털 뭉치를 겹겹이 두른다"""
import numpy as np
import bl
import sdf
from base import *
from cloth import boxy, cord, solid, tufts
from hair import lock
from layout import GOAT as R, MANE
from mats import *
from sdf import ball, cone, egg, smax, smin
from skel import Skel

PI = np.pi
NAMES = ['body', 'rump', 'neck', 'nape', 'head', 'earL', 'earR', 'flU', 'flL', 'flP', 'frU', 'frL', 'frP', 'blU', 'blS', 'blL', 'blP', 'brU', 'brS', 'brL', 'brP', 'tail']
PARENT = dict(rump='body', neck='body', nape='neck', head='nape', earL='head', earR='head', tail='rump')
for s in 'lr':
    PARENT.update({f'f{s}U': 'body', f'f{s}L': f'f{s}U', f'f{s}P': f'f{s}L', f'b{s}U': 'rump', f'b{s}S': f'b{s}U', f'b{s}L': f'b{s}S', f'b{s}P': f'b{s}L'})
TILT, NOD = .46, .30
BIG = 1.50
LEN = .228


def skeleton():
    o = dict(body=(0, .86, 0), rump=(0, .06, -.12), neck=(0, .08, .34), nape=(0, LEN, 0), head=(0, LEN, 0), tail=(0, .085, -.45))
    b = dict(neck=(TILT, 0, 0), head=(-TILT + NOD, 0, 0))
    for s, k in (('l', -1), ('r', 1)):
        o[f'f{s}U'], o[f'f{s}L'], o[f'f{s}P'] = (k * .128, -.14, .32), (0, -.365, 0), (0, -.225, -.008)
        o[f'b{s}U'], o[f'b{s}S'] = (k * .130, -.10, -.22), (0, -.185, .075)
        o[f'b{s}L'], o[f'b{s}P'] = (0, -.225, -.215), (0, -.27, .018)
        o['ear' + s.upper()] = (k * .072 * BIG, .118 * BIG, .002 * BIG)
    sk = Skel(o, b, names=NAMES, parent=PARENT)
    sk.flc = [sk.id(i) for i in sk.chain('fleece', 'body', [(0, .84, .50), (0, .68, .50)], kind='fleece')]
    return sk


def torso(p):
    x = np.abs(p[..., 0])
    q = np.stack([x, p[..., 1], p[..., 2]], -1)
    d = egg(q, (0, .875, .12), (.205, .225, .36), rotx(.03))
    d = smin(d, egg(q, (0, .900, -.17), (.180, .188, .32)), .10)
    d = smin(d, egg(q, (0, .905, -.40), (.186, .196, .205)), .09)
    d = smin(d, egg(q, (0, .850, .35), (.192, .205, .185)), .08)
    d = smin(d, cone(q, (0, .96, .28), (0, 1.335, .530), .190, .118), .12)
    d = smin(d, cone(q, (0, .735, .405), (0, .610, .365), .095, .022), .07)
    return d


def flesh(p):
    x = np.abs(p[..., 0])
    q = np.stack([x, p[..., 1], p[..., 2]], -1)
    d = torso(p)
    # 앞다리
    f = egg(q, (.142, .825, .285), (.098, .205, .150), rotx(-.18))
    f = smin(f, cone(q, (.146, .700, .310), (.136, .560, .318), .092, .072), .06)
    f = smin(f, cone(q, (.138, .560, .318), (.121, .395, .322), .072, .050), .04)
    f = smin(f, ball(q, (.120, .372, .327), .0530), .03)
    f = smin(f, cone(q, (.119, .360, .320), (.119, .165, .312), .0460, .0425), .03)
    f = smin(f, cone(q, (.119, .165, .312), (.119, .070, .336), .0440, .0480), .03)
    # 뒷다리
    b = egg(q, (.142, .790, -.350), (.106, .222, .178), rotx(.32))
    b = smin(b, cone(q, (.146, .660, -.285), (.132, .500, -.405), .108, .062), .06)
    b = smin(b, cone(q, (.132, .500, -.405), (.125, .412, -.474), .062, .047), .04)
    b = smin(b, ball(q, (.125, .418, -.496), .0430), .03)
    b = smin(b, cone(q, (.125, .400, -.482), (.125, .165, -.462), .0455, .0420), .03)
    b = smin(b, cone(q, (.125, .165, -.462), (.125, .070, -.438), .0430, .0480), .03)
    return smin(d, smin(f, b, .02), .065)


def skull(p):
    """머리. 목 끝을 원점으로 +z 가 코. 넓은 이마에 짧고 둥근 주둥이"""
    x = np.abs(p[..., 0])
    q = np.stack([x, p[..., 1], p[..., 2]], -1)
    d = egg(q, (0, .082, .008), (.086, .084, .096))
    d = smin(d, egg(q, (.040, .044, .046), (.048, .058, .068)), .035)
    d = smin(d, cone(q, (0, .058, .070), (0, .020, .150), .064, .049), .05)
    d = smin(d, egg(q, (0, .014, .166), (.0480, .043, .040)), .025)
    d = smin(d, egg(q, (.0185, -.004, .184), (.0250, .024, .024)), .014)
    d = smin(d, egg(q, (0, -.028, .148), (.0300, .021, .036)), .022)
    d = smin(d, ball(q, (.052, .112, .066), .026), .03)
    d = smax(d, -ball(q, (.122, .076, .128), .050), .026)
    d = smin(d, cone(q, (0, .040, -.03), (0, -.050, -.06), .074, .082), .05)
    return d


def surf(fn, o, d, far=.5):
    """안쪽 점 o 에서 d 쪽으로 나가 겉면을 만나는 자리"""
    o, d = np.asarray(o, float), unit(np.asarray(d, float))
    a, b = 0.0, far
    ts = np.linspace(0, far, 60)
    v = fn(o + d * ts[:, None])
    i = np.argmax(v > 0) if (v > 0).any() else 59
    a, b = ts[max(i - 1, 0)], ts[i]
    for _ in range(14):
        c = (a + b) / 2
        if fn((o + d * c)[None])[0] > 0:
            b = c
        else:
            a = c
    return o + d * b


def reach(fn, O, D, far=.46):
    """surf 를 한꺼번에. 안쪽 점마다 겉면까지의 거리"""
    ts = np.linspace(0, far, 42)
    v = fn((O[:, None] + D[:, None] * ts[None, :, None]).reshape(-1, 3)).reshape(len(O), -1) > 0
    i = np.where(v.any(1), v.argmax(1), len(ts) - 1)
    a, b = ts[np.maximum(i - 1, 0)], ts[i]
    for _ in range(12):
        c = (a + b) / 2
        o = fn(O + D * c[:, None]) > 0
        a, b = np.where(o, a, c), np.where(o, c, b)
    return b


def bell(m, S, n, W, rng, uv, inner, valley=.78, tip=1.06, var=.06, K=6, lines=(0, .16, .32, .47, .60, .71, .81, .90, 1), bulge=.020, split=.42, curl=0.0, flare=0.0, th=.020, lean=.16, sway=.0, soft=.45, ao=(.80, 1.0), closed=True, slot=1, line=.9, mat=FUR, from_=.5):
    """종처럼 매끈하게 흘러내리다가 끝에서만 큰 뭉치로 갈라지는 털. S(t, v) 가 겉면이고 v=1 언저리가 끝단"""
    q = LOD[0]
    lines = np.asarray(lines, float)
    if q < 1:
        n, K = max(3, int(round(n * (.80 if q > .4 else .55)))), 4 if q > .4 else 2
        lines = lines[[0, 2, 4, 6, 8]] if q > .4 else lines[[0, 4, 8]]
    e = (np.arange(n + 1) + np.r_[rng.normal(size=n) * .13, 0]) / n
    e[0], e[-1] = (e[0], e[0] + 1) if closed else (0, 1)
    top = tip + np.clip(rng.normal(size=n), -1.5, 1.5) * var
    low = valley + np.clip(rng.normal(size=n + 1), -1.5, 1.5) * var * .7
    if closed:
        low[-1] = low[0]
    mid = np.clip(.5 + rng.normal(size=n) * lean, .28, .72)
    T, U, E, F = [], [], [], []
    for i in range(n):
        for c in range(K + 1):
            u = c / K
            # 끝이 놓일 자리에 줄이 하나 꼭 지나가게 한다
            u = u * 2 * mid[i] if u < .5 else mid[i] + (u - .5) * 2 * (1 - mid[i])
            f = u / mid[i] if u < mid[i] else (1 - u) / (1 - mid[i])
            T.append(e[i] + (e[i + 1] - e[i]) * u)
            U.append(i + u)
            F.append(f)
            E.append(mix(mix(low[i], low[i + 1], u), top[i], f ** .82))
    T, U, E, F = map(np.array, (T, U, E, F))
    I = np.floor(np.minimum(U, n - 1e-6)).astype(int)
    I = np.repeat(np.arange(n), K + 1)
    w = lines[None] * np.ones((len(T), 1))
    v = E[:, None] * w
    wide = (e[1:] - e[:-1])[I]
    t = T[:, None] + (sway + (mid[I] - .5) * .5)[:, None] * wide[:, None] * F[:, None] * w ** 3
    f3 = lambda t, v: S((t % 1 if closed else clamp(t)).ravel(), v.ravel()).reshape(t.shape + (3,))
    h = 2e-3
    P0 = f3(t, v)
    O = unit(np.cross(f3(t + h, v) - f3(t - h, v), f3(t, v + h) - f3(t, np.maximum(v - h, 0))))
    O = O * np.sign((O * (P0 - P0.mean((0, 1)))).sum(-1).sum())
    k = smooth(split, 1, w)
    P = P0 + O * (bulge * (1 - np.abs(2 * (U - I) - 1)[:, None] ** 2.2) * k + curl * w ** 4 + flare * smooth(.45, .88, w) * (1 - .7 * smooth(.90, 1, w)))[..., None]
    du = np.zeros_like(P)
    M = K + 1
    for i in range(n):
        a = slice(i * M, (i + 1) * M)
        du[a] = np.gradient(P[a], axis=0)
    N = np.cross(du, np.gradient(P, axis=1))
    s0 = np.sign((N * O).sum(-1).sum())
    N = unit(N * np.sign((N * O).sum(-1, keepdims=True) + 1e-12))
    N = unit(mix(O, N, (1 - soft) * k[..., None]))
    for i in range(n if closed else n - 1):
        x, y = i * M + K, ((i + 1) % n) * M
        N[x] = N[y] = unit(N[x] + N[y])
    A = mix(ao[0], ao[1], smooth(0, .30, w))
    C = cells(n * M - 1, len(lines) - 1)
    col = np.repeat(np.arange(n * M - 1), (len(lines) - 1) * 2)
    ok = (col % M) != K
    C = C[ok]
    a, b, c = C[0]
    fl = np.cross(P.reshape(-1, 3)[b] - P.reshape(-1, 3)[a], P.reshape(-1, 3)[c] - P.reshape(-1, 3)[a]) @ O.reshape(-1, 3)[a] < 0
    Wt = W(P.reshape(-1, 3), w.ravel())
    TU = np.broadcast_to(U[:, None], w.shape)
    m.add(P, C, uv(TU, w, n), Wt, mat, N, slot, ao=A, line=line * smooth(.10, .55, w), flip=fl)
    if q > .4:
        # 끝단의 안쪽 면
        j = int(np.searchsorted(lines, from_))
        sub_ = slice(j, len(lines))
        Q = (P - O * (th * (1 - .75 * w ** 3))[..., None])[:, sub_]
        C2 = cells(n * M - 1, len(lines) - 1 - j)
        col = np.repeat(np.arange(n * M - 1), (len(lines) - 1 - j) * 2)
        C2 = C2[(col % M) != K]
        m.add(Q, C2, inner(TU[:, sub_], w[:, sub_], n), W(Q.reshape(-1, 3), w[:, sub_].ravel()), mat, -O[:, sub_], slot, ao=.58, line=line * smooth(.10, .55, w[:, sub_]), flip=not fl)
    return m


def mane(m, S, tips, W, uv, inner, valley=.80, lines=(0, .16, .34, .50, .64, .76, .86, .94, 1), bulge=.014, split=.66, curl=0.0, th=.022, sway=.0, soft=.45, ao=(.80, 1.0), slot=1, line=.9, mat=FUR, from_=.6, tint=1.0):
    """매끈한 종 모양 털 한 겹. tips 마다 큰 털끝이 뾰족하게 빠지고 그 곁에 작은 털끝이 붙는다"""
    q = LOD[0]
    lines = np.asarray(lines, float)
    X = np.array([-1, -.86, -.70, -.55, -.42, -.27, -.12, 0, .12, .27, .42, .55, .70, .86, 1])
    if q < 1:
        X = np.array([-1, -.62, -.30, 0, .30, .62, 1]) if q > .4 else np.array([-1, 0, 1.0])
        lines = lines[[0, 2, 4, 6, 8]] if q > .4 else lines[[0, 4, 8]]
    n, K = len(tips), len(X) - 1
    d = np.array([a[0] for a in tips], float)
    e = np.r_[(d[-1] - 360 + d[0]) / 2, (d[1:] + d[:-1]) / 2, (d[-1] + d[0] + 360) / 2]
    T, E, XX, SW = [], [], [], []
    for i, (a, L, l, r) in enumerate(tips):
        ax = np.abs(X)
        g = clamp(1 - ax / .92) ** .74
        if q == 1:
            g = clamp(1 - ax / (.92 - .20 * np.where(X < 0, l, r) / .5)) ** .74
            k = np.where(X < 0, l, r)
            g = np.maximum(g, k * clamp(1 - np.abs(ax - .70) / .27) ** .8)
        T.append(np.where(X < 0, a + (a - e[i]) * X, a + (e[i + 1] - a) * X))
        E.append(valley * (.88 + .12 * L) + (L - valley * (.88 + .12 * L)) * g)
        XX.append(X)
        SW.append((1 - ax) * (e[i + 1] - e[i]) / 2 * sway * (1 if i % 2 else -.6))
    T, E, XX, SW = map(np.concatenate, (T, E, XX, SW))
    M = K + 1
    w = lines[None] * np.ones((len(T), 1))
    v = E[:, None] * w
    t = .5 + (T[:, None] + SW[:, None] * w ** 4) / 360
    f3 = lambda t, v: S((t % 1).ravel(), v.ravel()).reshape(t.shape + (3,))
    h = 2e-3
    P0 = f3(t, v)
    O = unit(np.cross(f3(t + h, v) - f3(t - h, v), f3(t, v + h) - f3(t, np.maximum(v - h, 0))))
    O = O * np.sign((O * (P0 - P0.mean((0, 1)))).sum(-1).sum())
    k = smooth(split, 1, w)
    P = P0 + O * (bulge * (1 - np.abs(XX)[:, None] ** 2.2) * k + curl * w ** 6)[..., None]
    du = np.concatenate([np.gradient(P[i * M:(i + 1) * M], axis=0) for i in range(n)])
    N = np.cross(du, np.gradient(P, axis=1))
    N = unit(N * np.sign((N * O).sum(-1, keepdims=True) + 1e-12))
    N = unit(mix(O, N, (1 - soft) * k[..., None]))
    for i in range(n):
        x, y = i * M + K, ((i + 1) % n) * M
        N[x] = N[y] = unit(N[x] + N[y])
    C = cells(n * M - 1, len(lines) - 1)
    col = np.repeat(np.arange(n * M - 1), (len(lines) - 1) * 2)
    C = C[(col % M) != K]
    a, b, c = C[0]
    q3 = P.reshape(-1, 3)
    fl = np.cross(q3[b] - q3[a], q3[c] - q3[a]) @ O.reshape(-1, 3)[a] < 0
    A = mix(ao[0], ao[1], smooth(0, .30, w))
    ln = line * smooth(.10, .55, w)
    m.add(P, C, uv(t, w), W(q3, w.ravel()), mat, N, slot, ao=A, line=ln, flip=fl)
    if q > .4 and th > 0:
        j = int(np.searchsorted(lines, from_))
        z = slice(j, len(lines))
        Q = (P - O * (th * (1 - .80 * w ** 3))[..., None])[:, z]
        C2 = cells(n * M - 1, len(lines) - 1 - j)
        col = np.repeat(np.arange(n * M - 1), (len(lines) - 1 - j) * 2)
        C2 = C2[(col % M) != K]
        m.add(Q, C2, inner(t[:, z], w[:, z]), W(Q.reshape(-1, 3), w[:, z].ravel()), mat, -O[:, z], slot, ao=.62, line=ln[:, z], flip=not fl)
    return m


class Goat:
    def __init__(self, buck):
        self.buck = buck
        self.sk = skeleton()
        self.HM = self.sk.world['head']
        self.ax0 = self.sk.at('neck')
        self.axd = unit(self.sk.at('head') - self.ax0)

    def hw(self, P):
        return P * BIG @ self.HM[:3, :3].T + self.HM[:3, 3]

    def w(self, P):
        P = np.asarray(P, float).reshape(-1, 3)
        i = self.sk.id
        n = len(P)
        W = np.zeros((n, NB))
        x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
        r = smooth(.02, -.24, z)
        s = (P - self.ax0) @ self.axd
        nk = smooth(-.10, .14, s) * smooth(.16, .30, z)
        a = smooth(.14, .31, s)
        h = smooth(.385, .515, s)
        W[:, i('rump')] = r
        W[:, i('body')] = 1 - r
        W *= (1 - nk)[:, None]
        W[:, i('neck')] = nk * (1 - a)
        W[:, i('nape')] = nk * a * (1 - h)
        W[:, i('head')] = nk * a * h
        for sd, on in (('l', P[:, 0] < 0), ('r', P[:, 0] >= 0)):
            f = on & (z > .08)
            k = smooth(.80, .66, y) * mix(smooth(.030, .100, x), 1, smooth(.66, .58, y)) * f
            W *= (1 - k)[:, None]
            l, p = smooth(.388, .322, y), smooth(.160, .105, y)
            W[:, i(f'f{sd}U')] += k * (1 - l)
            W[:, i(f'f{sd}L')] += k * l * (1 - p)
            W[:, i(f'f{sd}P')] += k * l * p
            b = on & (z <= .08)
            k = smooth(.88, .70, y) * mix(smooth(.030, .105, x), 1, smooth(.66, .58, y)) * smooth(-.10, -.22, z) * b
            W *= (1 - k)[:, None]
            g = smooth(.70, .575, y + (z + .30) * .35)
            l, p = smooth(.455, .375, y), smooth(.165, .110, y)
            W[:, i(f'b{sd}U')] += k * (1 - g)
            W[:, i(f'b{sd}S')] += k * g * (1 - l)
            W[:, i(f'b{sd}L')] += k * g * l * (1 - p)
            W[:, i(f'b{sd}P')] += k * g * l * p
        return W

    def side(self, P):
        return R['side'](clamp((P[:, 2] + .80) / 1.40), clamp((1.20 - P[:, 1]) / 1.20))

    def body(self, m):
        V, T = sdf.nets(flesh, (-.32, .03, -.68), (.32, 1.50, .74), .0145)
        P, T = bl.thin(V, T, int(2900 * LOD[0]))
        P, N = sdf.snap(flesh, P, 3)
        hid = smooth(1.22, 1.30, P[:, 1])
        m.add(P, T, self.side(P), self.w(P), FUR, N, 1, line=1 - hid)

    def head(self, m):
        V, T = sdf.nets(skull, (-.13, -.15, -.16), (.13, .19, .24), .0075)
        P, T = bl.thin(V, T, int(1500 * LOD[0]))
        P, N = sdf.snap(skull, P, 3)
        f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
        c = P[T].mean(1)
        fn = unit(f)
        tip = (c[:, 2] > .150) & (fn[:, 2] > .50) & (c[:, 1] < .060)
        i = self.sk.id('head')
        D = N @ self.HM[:3, :3].T
        q = self.hw(P)
        ph = np.arctan2(np.abs(P[:, 0]), P[:, 1] - mix(.070, .008, clamp(P[:, 2] / .17))) / PI
        uv1 = R['head'](clamp(ph), clamp((P[:, 2] + .10) / .32))
        uv2 = R['nose'](clamp(.5 + P[:, 0] / .116), clamp(.5 - (P[:, 1] - .004) / .116))
        for k, uv in ((~tip, uv1), (tip, uv2)):
            t = T[k]
            u, inv = np.unique(t, return_inverse=True)
            m.add(q[u], inv.reshape(-1, 3), uv[u], {i: 1}, FUR, D[u], 1, line=1 - smooth(-.035, -.08, P[u, 1]))

    def eyes(self, m):
        i = self.sk.id('head')
        for s in (-1, 1):
            c = np.array([s * .0760, .0800, .0880])
            c, n = sdf.snap(skull, c[None], 6)
            c, n = c[0], unit(n[0] * [1, .35, 1] + [0, 0, .50])
            e1 = unit(np.cross([0, 1, 0], n)) * s
            e1 = e1 if e1[2] < 0 else -e1
            e2 = unit(np.cross(e1, n))
            e2 = e2 if e2[1] > 0 else -e2
            a = -.16
            f, g = e1 * np.cos(a) - e2 * np.sin(a), e2 * np.cos(a) + e1 * np.sin(a)
            nu, nv = (12, 5) if LOD[0] == 1 else (6, 2)
            U, V = np.meshgrid(np.linspace(-1, 1, nu + 1), np.linspace(-1, 1, nv + 1), indexing='ij')
            up = .0180 * (1 - np.abs(U + .04 * (1 - U * U)) ** 2.1)
            lo = -.0138 * (1 - np.abs(U - .10 * (1 - U * U)) ** 2.1)
            b = mix(lo, up, (V + 1) / 2)
            P = c + f * (U * .0325)[..., None] + g * b[..., None]
            Q, qn = sdf.snap(skull, P.reshape(-1, 3), 4)
            Q = Q + qn * .0024
            mid = c + f * (U * .0325)[..., None] + g * (lo * .55)[..., None]
            M, qn = sdf.snap(skull, mid.reshape(-1, 3), 4)
            M = M + qn * .0026 + (g * ((V - 0) * .0016)[..., None]).reshape(-1, 3)
            T = cells(nu, nv)
            fl = np.cross(Q[nv + 1] - Q[0], Q[1] - Q[0]) @ n
            k = nu // 2 * (nv + 1)
            fl = np.cross(Q[k + nv + 1] - Q[k], Q[k + 1] - Q[k]) @ n
            m.add(self.hw(Q), T, R['eye']((U + 1) / 2, (1 - V) / 2), {i: 1}, LASH, np.tile(n @ self.HM[:3, :3].T, (len(Q), 1)), 0, line=0, morph={'shut': (M - Q) * BIG @ self.HM[:3, :3].T}, flip=fl < 0)

    def ears(self, m):
        for s, nm in ((-1, 'earL'), (1, 'earR')):
            b = np.array([s * .066, .112, .000])
            d = unit(np.array([s * .95, -.02, -.10]))
            up = unit(np.array([s * -.06, .93, .36]))
            f = unit(np.cross(d, up)) * s
            f = f if f[2] > 0 else -f
            up = unit(np.cross(f, d))
            up = up if up[1] > 0 else -up
            wd = Curve([(0, .016), (.12, .025), (.40, .0335), (.70, .0235), (.90, .0095), (1, .0006)])

            def fn(U, V):
                a = (U * 2 - 1)
                w = wd(V)
                P = b + d * (V * .138)[..., None] + up * (a * w)[..., None] - f * (.55 * w * (1 - a * a) * (1 - .55 * V))[..., None] + up * (.012 * V ** 2)[..., None] - f * (.022 * V ** 2)[..., None]
                return self.hw(P)
            W = lambda U, V: np.stack([1 - smooth(0, .22, V).ravel(), smooth(0, .22, V).ravel()], -1) @ np.eye(NB)[[self.sk.id('head'), self.sk.id(nm)]]
            shell(m, fn, 8, 8, W, lambda u, v: R['earI'](u, v), lambda u, v: R['earO'](u, v), FUR, FUR, .006, slot=0, slot2=1, face=f @ self.HM[:3, :3].T)

    def horns(self, m):
        i = self.sk.id('head')
        for s in (-1, 1):
            if self.buck:
                pts = [(.043, .116, .014), (.056, .194, .000), (.086, .262, -.044), (.124, .290, -.098), (.172, .262, -.146), (.204, .196, -.160), (.222, .136, -.132), (.250, .106, -.088), (.296, .118, -.056)]
                rr = Curve([(0, .0375), (.12, .0385), (.35, .0365), (.60, .0300), (.80, .0195), (.93, .0095), (1, .0008)])
                nl, rings = 54, 9
            else:
                pts = [(.041, .116, .014), (.050, .182, .004), (.066, .234, -.034), (.088, .256, -.086)]
                rr = Curve([(0, .0270), (.3, .0235), (.7, .0140), (1, .0008)])
                nl, rings = 38, 9
            p = Path([(s * a, b_, c) for a, b_, c in pts])
            nl, ns = seg(nl, 7), seg(9, 5)
            t = np.linspace(0, 1, nl + 1)
            C, T = p(t), p.tan(t)
            F = [unit(np.cross(T[0], [1.0, 0, 0]))]
            for k in range(1, nl + 1):
                F.append(unit(F[-1] - T[k] * (F[-1] @ T[k])))
            F = np.array(F)
            G = np.cross(T, F)
            a = np.linspace(0, 2 * PI, ns + 1)
            saw = (t * rings) % 1
            r = rr(t) * (1 + (.115 * np.where(saw < .14, saw / .14, (1 - saw) / .86) * smooth(.95, .72, t) if LOD[0] == 1 else .05))
            D = F[:, None] * (np.cos(a) * 1.16)[None, :, None] + G[:, None] * (np.sin(a) * .92)[None, :, None]
            P = C[:, None] + D * r[:, None, None]
            A, Vv = np.meshgrid(a / (2 * PI), t, indexing='xy')
            N = unit(D) @ self.HM[:3, :3].T
            Tr = cells(nl, ns)
            fl = np.cross(P[1, 0] - P[0, 0], P[0, 1] - P[0, 0]) @ D[0, 0]
            m.add(self.hw(P.reshape(-1, 3)), Tr, R['horn'](A, Vv), {i: 1}, CLOTH, N, 0, flip=fl < 0)

    def hooves(self, m):
        for x, z, nm in ((-.119, .350, 'flP'), (.119, .350, 'frP'), (-.125, -.424, 'blP'), (.125, -.424, 'brP')):
            for s in (-1, 1):
                V, F = boxy((.0290, .044, .052))
                t = (V[:, 1] > 0)
                V[:, 0] *= np.where(t, .86, 1.06)
                V[:, 2] = np.where(V[:, 2] > 0, np.where(t, .036, .074), np.where(t, -.050, -.046))
                fr = V[:, 2] > .06
                V[fr, 0] = V[fr, 0] * .62 - s * .006
                M = np.eye(4)
                M[:3, :3] = roty(s * .10)
                M[:3, 3] = (x + s * .0325, .044, z)
                if LOD[0] == 1:
                    solid(m, V, F, {self.sk.id(nm): 1}, lambda P, n: R['hoof'](clamp(.5 + P[:, 0] * 7), clamp(1 - P[:, 1] / .090)), CLOTH, .0110, 2, M)
                else:
                    P = V @ M[:3, :3].T + M[:3, 3]
                    m.add(P, F, R['hoof'](clamp(.5 + P[:, 0] * 0), clamp(1 - P[:, 1] / .090)), {self.sk.id(nm): 1}, CLOTH)

    def coat(self, lift, wide, hang):
        """목에서 가슴으로 흘러내리는 털의 겉면"""
        c = Path([(0, 1.375, .553), (0, 1.262, .500), (0, 1.135, .432), (0, 1.015, .362), (0, .905, .302), (0, .775, .262)])
        g = Curve([(0, .30), (.30, .44), (.70, .60), (1.0, .74), (1.25, .80)])
        rx = Curve([(0, .098), (.12, .150), (.30, .186), (.52, .238), (.75, .282), (.95, .302), (1.1, .296), (1.25, .280)])
        rz = Curve([(0, .094), (.12, .142), (.30, .180), (.52, .228), (.75, .262), (.95, .276), (1.1, .266), (1.25, .250)])
        big = 1.0 if self.buck else .90

        def S(t, v):
            a = (np.asarray(t) - .5) * 2 * PI
            v = np.asarray(v, float) * hang
            o = c(np.minimum(v, 1.2) / 1.25)
            k = g(v)
            fr = np.stack([0 * k, -np.sin(k), np.cos(k)], -1)
            d = fr * np.cos(a)[:, None] + np.array([1.0, 0, 0]) * np.sin(a)[:, None]
            e = 1 / np.sqrt((np.sin(a) / rx(v)) ** 2 + (np.cos(a) / rz(v)) ** 2) * wide * big
            b = reach(flesh, o, d) + lift * smooth(0, .3, v)
            r = np.maximum(e, b) + .5 * np.maximum(0, .03 - np.abs(e - b)) ** 2 / .06
            return o + d * r[:, None]
        return S

    def fleece(self, m):
        rng = np.random.default_rng(5)
        far = LOD[0] < .4
        big = 1.0 if self.buck else .86
        A, B, C = [(lambda n: (lambda s, v: R[n](clamp(s), clamp(v))))(n) for n in ('tuftA', 'tuftB', 'tuftC')]
        flc = self.sk.flc
        W1 = [(0, .84), (.20, 1), (.50, .82), (.76, .46), (1, .02)]

        def Wc(P, v):
            o = self.w(P)
            k = (.50 * smooth(.35, 1, v) * smooth(.12, .34, P[:, 2]))[:, None]
            o = o * (1 - k)
            o[:, flc[0]] += k[:, 0] * .55
            o[:, flc[1]] += k[:, 0] * .45
            return o
        coat = lambda name: lambda u, v, n: R[name](u / n, v)
        # 밑에서 비치는 짙은 한 겹과 그 위를 덮는 매끈한 큰 한 겹
        sheet_ = lambda name: lambda t, w: R[name](t % 1, w)
        mane(m, self.coat(.018, 1.0, 1.0), MANE['bib'], Wc, sheet_('bib'), sheet_('bib'), valley=.82, lines=(.55, .66, .74, .81, .87, .92, .96, .985, 1), bulge=.012, split=.70, th=0, soft=.4, ao=(.62, .74), line=.7)
        mane(m, self.coat(.044, 1.06, 1.0), MANE['coat'], Wc, sheet_('coat'), sheet_('bib'), valley=.80, bulge=.020, split=.60, curl=.004, th=.024, sway=.22, soft=.40)
        # 어깨 위로 덧덮인 털 몇 가닥
        SH = self.coat(.052, 1.09, 1.0)
        for a, v0, v1, w in ((-150, .34, .74, .086), (146, .36, .75, .088), (180, .30, .66, .090)):
            q = [SH(np.array([.5 + a / 360]), np.array([v0 + (v1 - v0) * k]))[0] for k in (0, .36, .70, 1)]
            o = unit(q[2] - np.array([0, q[2][1], .30]))
            q = [q[0] - o * .050, q[1] - o * .008, q[2] + o * .006, q[3] + o * .024]
            lock(m, q, w, Wc(np.array(q[1])[None], np.array([.5]))[0], A, FUR, th=.20, width=[(0, .50), (.34, 1), (.64, .84), (.85, .44), (1, .02)], up=o, n=7, k=6, ridge=0, line=.9, slot=1)
        # 발목을 덮는 털
        for x, z, nm in ((-.119, .322, 'fl'), (.119, .322, 'fr'), (-.125, -.452, 'bl'), (.125, -.452, 'br')):
            i, j = self.sk.id(nm + 'P'), self.sk.id(nm + 'L')
            rr = Curve([(0, .045), (.20, .051), (.50, .068), (.80, .092), (1.1, .108)])

            def S(t, v, x=x, z=z):
                a = np.asarray(t) * 2 * PI
                r = rr(np.asarray(v))
                f = np.cos(a)
                return np.stack([x + np.sin(a) * r * .94, .215 - .172 * np.asarray(v), z - .004 + f * r * np.where(f < 0, 1.10, .96) + .016 * np.asarray(v)], -1)

            def Wh(P, v, i=i, j=j):
                o = np.zeros((len(P), NB))
                k = smooth(.0, .45, v)
                o[:, i] = k
                o[:, j] = 1 - k
                return o
            bell(m, S, 6, Wh, rng, coat('cuff'), coat('cuff'), valley=.74, tip=1.0, var=.05, bulge=.012, split=.30, curl=.004, th=.014, lines=(0, .18, .34, .48, .60, .71, .81, .90, 1), K=4, line=.8, soft=.3)
            if far:
                continue
            s = np.sign(x)
            for a, y, L, w in ((PI, .150, .092, .042), (PI - .70, .124, .076, .036), (PI + .70, .124, .076, .036)):
                d = np.array([np.sin(a), 0, np.cos(a)])
                b = np.array([x, y, z]) + d * .046
                lock(m, [b + [0, .030, 0] - d * .012, b + d * .020 + [0, -.006, 0], b + d * L * .62 + [0, -.044, 0], b + d * L + [0, -.050, 0]], w, {i: .7, j: .3}, C, FUR, th=.42, width=W1, up=d + [0, .6, 0], n=5, k=3, ridge=0, line=.8, slot=1)
        if far:
            return
        # 꼬리
        t0, ti = self.sk.at('tail'), self.sk.id('tail')
        for a, L, w, up_ in ((0, .190, .096, .80), (-.70, .150, .070, .60), (.70, .150, .070, .60), (0, .150, .084, .20)):
            d = np.array([np.sin(a) * .60, up_, -.60])
            lock(m, [t0 + [0, -.06, .09], t0 + d * L * .32 + [0, .006, -.01], t0 + d * L * .80 + [0, .010, -.010], t0 + d * L + [0, -.004, -.040]], w, {ti: 1}, B, FUR, th=.74, width=[(0, .70), (.30, 1), (.60, .86), (.82, .50), (1, .02)], up=[np.sin(a) * .8, .6, .5], n=6, k=4, ridge=0, line=.85, slot=1)
        # 이마 앞머리, 볼털, 턱털
        hi = self.sk.id('head')
        H = lambda *q: [self.hw(np.array(p, float)[None])[0] for p in q]
        Hd = lambda v: np.asarray(v, float) @ self.HM[:3, :3].T
        WF = [(0, .62), (.22, 1), (.52, .92), (.80, .56), (1, .02)]
        on = lambda x, y, z, o: (lambda q, n: q[0] + n[0] * o)(*sdf.snap(skull, np.array([[x, y, z]], float), 8))
        # 한쪽으로 크게 쓸어 넘긴 앞머리. 뿌리 끝은 위로 삐치고 털끝은 눈 위로 떨어진다
        WS = [(0, .30), (.14, .74), (.38, 1), (.62, .86), (.82, .50), (1, .02)]
        for q, w, up, th, wd in (
                (((-.034, .172, -.012, .006), (-.024, .168, .018, .012), (.000, .146, .058, .010), (.030, .114, .082, .008), (.058, .084, .090, .007)), .060, (.06, .90, .52), .40, WS),
                (((.030, .160, -.006, .004), (.050, .150, .020, .010), (.068, .124, .042, .010), (.082, .094, .052, .007)), .034, (.55, .9, .40), .42, WF),
                (((-.030, .164, .004, .006), (-.044, .150, .038, .010), (-.052, .124, .064, .010), (-.050, .092, .080, .007)), .028, (-.50, .8, .50), .42, WF)):
            lock(m, H(*[on(*k) for k in q]), w, {hi: 1}, A, FUR, th=th, width=wd, up=Hd(up), n=11, k=6, ridge=0, line=1.0, slot=1)
        for q, w in ((((-.020, .160, .010), (-.034, .186, .010), (-.048, .206, .002), (-.062, .224, -.012)), .024), (((-.012, .160, -.040), (-.020, .196, -.044), (-.036, .222, -.040), (-.056, .236, -.028)), .026)):
            lock(m, H(*q), w, {hi: 1}, A, FUR, th=.6, width=WF, up=Hd((-.3, .3, 1)), n=7, k=4, ridge=0, line=.95, slot=1)
        # 뿔과 귀 사이의 삐친 털
        for s in (-1, 1):
            for x, y, z, dx, dy, L, w in ((.066, .126, .022, .50, .86, .056, .018), (.078, .112, -.006, .82, .56, .050, .017)):
                b = np.array([s * x, y, z])
                d = np.array([s * dx, dy, -.10])
                lock(m, H(b - d * .014, b + d * L * .30, b + d * L * .72 + [s * .004, 0, 0], b + d * L + [s * .010, -.002, 0]), w, {hi: 1}, A, FUR, th=.5, width=WF, up=Hd([s * .2, .1, 1]), n=5, k=4, ridge=0, line=.9, slot=1)
        for s in (-1, 1):
            for y, z, L, w, o in ((.020, -.020, .064, .040, .020), (-.018, .012, .058, .036, .016), (-.040, .046, .046, .028, .010), (.060, -.050, .056, .036, .014)):
                b = sdf.snap(skull, np.array([[s * .085, y, z]]), 5)[0][0]
                lock(m, H(b + [-s * .010, .028, .018], b + [s * .008, .004, -.002], b + [s * o, -.020, -.012 - L * .25], b + [s * (o + .006), -.022 - L * .55, -.014 - L * .50]), w, {hi: 1}, A, FUR, th=.34, width=W1, up=Hd([s, .15, .25]), n=5, k=3, ridge=0, line=.85, slot=1)
        for a, y, L, w in ((-1.05, -.004, .070, .046), (1.05, -.004, .070, .046), (-.36, .016, .085, .054), (.36, .016, .085, .054), (0, -.022, .080, .050), (-.70, -.030, .066, .044), (.70, -.030, .066, .044)):
            d = np.array([np.sin(a), 0, -np.cos(a)])
            b, n_ = sdf.snap(skull, (np.array([0, y, -.030]) + d * .10)[None], 8)
            b, n_ = b[0], n_[0]
            lock(m, H(b + [0, .036, 0] - d * .006, b + d * .010, b + d * .022 + [0, -L * .50, 0], b + d * .026 + [0, -L, 0]), w, {hi: .8, self.sk.id('nape'): .2}, A, FUR, th=.30, width=W1, up=Hd(d + [0, .2, 0]), n=5, k=3, ridge=0, line=.85, slot=1)
        for x, L, w in ((0, .070 * big, .020), (-.014, .046 * big, .015), (.014, .050 * big, .015)):
            lock(m, H((x, -.030, .130), (x, -.050, .138), (x * 1.3, -.050 - L * .6, .128), (x * .6, -.050 - L, .108)), w, {hi: 1}, A, FUR, th=.6, width=W1, up=Hd([x * 20, 0, 1]), n=5, k=3, ridge=0, line=.85, slot=1)

    def all(self):
        m = Mesh()
        self.body(m)
        self.head(m)
        self.eyes(m)
        self.ears(m)
        self.horns(m)
        self.hooves(m)
        self.fleece(m)
        return m


def build(fast, buck=True):
    parts = {}
    g = None
    for n, k in (('a', 1.0), ('b', .5), ('c', .22)):
        LOD[0] = k
        g = Goat(buck)
        parts[n] = g.all()
    LOD[0] = 1.0
    return dict(skel=g.sk, parts=parts, info=dict(alb='goat', msk='goatmsk', face=[0, 0, 1, 1], fur=[.845, .765, .715], pal=[[1.0, 1.0, 1.0]] * 4))
