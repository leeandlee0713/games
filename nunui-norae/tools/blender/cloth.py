"""옷 짓기. 단위는 미터"""
import numpy as np
from base import *

PI = np.pi


def spow(x, p):
    return np.sign(x) * np.abs(x) ** p


class Frame:
    """마디를 잇는 팔다리의 축. s 는 첫 마디에서 잰 길이(m)"""

    def __init__(self, sk, bones, front=(0, 0, 1), blend=.035, root=None, ends=(.10, .10)):
        self.sk = sk
        self.ids = [sk.id(b) for b in bones]
        p = [sk.at(b) for b in bones]
        self.root = sk.id(root) if root else self.ids[0]
        d0, d1 = unit(p[1] - p[0]), unit(p[-1] - p[-2])
        self.p = np.array([p[0] - d0 * ends[0]] + p + [p[-1] + d1 * ends[1]])
        L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(self.p, axis=0), axis=1))]
        self.L = L - L[1]
        self.path = Curve(np.c_[self.L, self.p], 'mono')
        self.front = np.asarray(front, float)
        self.blend = blend

    def __call__(self, s):
        """축 위의 자리와 (옆, 앞, 길이) 방향"""
        c = self.path(s)
        t = unit(self.path(s + .004) - self.path(s - .004))
        x = unit(np.cross(self.front, t))
        z = np.cross(t, x)
        return c, x, z, t

    def w(self, s):
        """길이를 따라 마디마다 무게를 나눈다"""
        s = np.asarray(s, float).ravel()
        W = np.zeros((len(s), NB))
        r = np.arange(len(s))
        cuts = self.L[1:-1]
        ids = [self.root] + self.ids
        acc = np.ones(len(s))
        for i in range(len(cuts) - 1, -1, -1):
            b = self.blend if i else self.blend * 1.3
            k = smooth(cuts[i] - b, cuts[i] + b, s)
            W[r, ids[i + 1]] += acc * k
            acc = acc * (1 - k)
        W[r, ids[0]] += acc
        return W


def tube(m, fn, nu, nv, W, uv, mat, lin=None, th=.005, lips=(1, 1), ao=1.0, line=1.0, slot=0, slot2=None, period=True, tag=0):
    """둘레가 닫힌 천. lin=(무늬자리, 재질) 을 주면 안감과 테두리가 생긴다"""
    nu, nv = seg(nu, 6), seg(nv, 2)
    P, N, T, Q = sheet(fn, nu, nv, period=period)
    ctr = P[:-1].mean(0)
    if ((P - ctr) * N).sum() < 0:
        N, T = -N, T[:, ::-1]
    P[-1], N[-1] = P[0], unit(N[0] + N[-1])
    N[0] = N[-1]
    U, V = Q[..., 0], Q[..., 1]
    w = W(U, V) if callable(W) else W
    a = ao(U, V) if callable(ao) else ao
    ln = line(U, V) if callable(line) else line
    m.add(P, T, uv(U, V), w, mat, N, slot, ln, a, tag)
    if lin and LOD[0] > .3:
        I = P - N * th
        m.add(I, T, lin[0](U, V), w, lin[1], -N, slot if slot2 is None else slot2, ln, np.asarray(a) * .7, tag, flip=True)
        for j, on in ((0, lips[0]), (nv if np.ndim(nv) == 0 else len(nv) - 1, lips[1])):
            if not on:
                continue
            A, B = P[:, j], I[:, j]
            k = len(A)
            i = np.arange(k - 1)
            t = np.stack([np.c_[i, i + 1, i + k], np.c_[i + 1, i + k + 1, i + k]], 1).reshape(-1, 3)
            out = P[:, 1] - P[:, 0] if j == 0 else P[:, -2] - P[:, -1]
            nn = unit(-out)
            ww = w.reshape(P.shape[0], P.shape[1], -1)[:, j] if not isinstance(w, dict) else w
            if not isinstance(w, dict):
                ww = np.concatenate([ww, ww])
            q = uv(U[:, j], V[:, j])
            f = np.cross(A[1] - A[0], B[0] - A[0]) @ nn[0]
            m.add(np.concatenate([A, B]), t, np.concatenate([q, q]), ww, mat, np.concatenate([nn, nn]), slot, 1.0, 1.0, tag, flip=f < 0)
    return P, N


def strap(m, pts, nrm, w, W, uv, mat, h=.004, n=None, puff=.0, line=1.0, ao=1.0, caps=True, slot=0, closed=False, tilt=None, tag=0, path='c2'):
    """겉면을 따라가는 납작한 띠. nrm 은 점마다 바깥 방향. uv(길이, 너비)"""
    pts, nrm = np.asarray(pts, float), np.asarray(nrm, float)
    p = Path(pts, path)
    n = seg(n or max(4, int(p.L / .018)), 4)
    t = np.linspace(0, 1, n + 1)
    C = p(t)
    T = p.tan(t)
    ts = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
    U = np.stack([np.interp(t, ts / ts[-1], nrm[:, k]) for k in range(3)], -1)
    U = unit(U - T * (U * T).sum(-1, keepdims=True))
    B = unit(np.cross(T, U))
    if tilt is not None:
        a = np.interp(t, np.linspace(0, 1, len(tilt)), tilt)[:, None]
        U, B = U * np.cos(a) + B * np.sin(a), B * np.cos(a) - U * np.sin(a)
    if closed:
        C[-1], U[-1], B[-1] = C[0], U[0], B[0]
    ww = (w(t) if callable(w) else np.full(n + 1, w))[:, None] / 2
    # 모서리를 눕힌 단면: 바닥 왼쪽, 어깨, 가운데, 어깨, 바닥 오른쪽
    prof = [(-1, -.2, -1, .0), (-1, .55, -.9, .45), (-.86, 1, -.25, 1), (0, 1 + puff / max(h, 1e-6), 0, 1), (.86, 1, .25, 1), (1, .55, .9, .45), (1, -.2, 1, .0)]
    if LOD[0] < .7:
        prof = [(-1, -.2, -.9, .4), (-.86, 1, -.3, 1), (.86, 1, .3, 1), (1, -.2, .9, .4)]
    z = len(prof) - 1
    R, NN, vv = [], [], []
    for x, y, nx, ny in prof:
        R.append(C + B * ww * x + U * h * y)
        NN.append(unit(B * nx + U * ny))
        vv.append((x + 1) / 2)
    P, N = np.stack(R, 1), np.stack(NN, 1)
    F = cells(n, len(prof) - 1)
    UU, VV = np.meshgrid(t, vv, indexing='ij')
    q = W(P.reshape(-1, 3), UU.ravel()) if callable(W) else W
    f = np.cross(P[1, z // 2] - P[0, z // 2], P[0, z // 2 + 1] - P[0, z // 2]) @ U[0]
    m.add(P, F, uv(UU, VV), q, mat, N, slot, line, ao, tag, flip=f < 0)
    # 속면
    q2 = P[:, [0, z]]
    F = cells(n, 1)
    w2 = q.reshape(n + 1, len(prof), -1)[:, [0, z]] if not isinstance(q, dict) else q
    m.add(q2, F, uv(UU[:, [0, z]], VV[:, [0, z]]), w2 if isinstance(w2, dict) else w2.reshape(-1, NB), mat, np.repeat(-U[:, None], 2, 1), slot, line, .6, tag, flip=f > 0)
    if caps and not closed:
        for e, s in ((0, -1), (-1, 1)):
            r = P[e]
            ww_ = {0: 1} if isinstance(q, dict) else q.reshape(n + 1, len(prof), -1)[e]
            if isinstance(q, dict):
                ww_ = q
            f2 = np.cross(r[z // 2] - r[0], r[z] - r[0]) @ (T[e] * s)
            m.add(r, [[0, i, i + 1] for i in range(1, z)], uv(UU[e], VV[e]), ww_, mat, np.tile(T[e] * s, (z + 1, 1)), slot, line, ao, tag, flip=f2 < 0)
    return m


def cord(m, pts, r, W, uv, mat, sides=7, n=None, line=1.0, slot=0, closed=False, ridge=0.0, rf=None, caps=True):
    """둥근 끈"""
    p = Path(pts)
    n = seg(n or max(4, int(p.L / .012)), 3)
    sides = seg(sides, 3)
    t = np.linspace(0, 1, n + 1)
    C, T = p(t), p.tan(t)
    u = np.cross(T[0], [0, 0, 1.0]) if abs(T[0][2]) < .8 else np.cross(T[0], [1.0, 0, 0])
    F = [unit(u)]
    for i in range(1, n + 1):
        v = F[-1] - T[i] * (F[-1] @ T[i])
        F.append(unit(v))
    F = np.array(F)
    G = np.cross(T, F)
    if closed:
        C[-1], T[-1], F[-1], G[-1] = C[0], T[0], F[0], G[0]
    a = np.linspace(0, 2 * PI, sides + 1)
    rr = (rf(t) if rf else np.ones(n + 1)) * r
    rr = rr[:, None] * (1 + ridge * np.sin(a[None] * 2 + t[:, None] * p.L / r * 1.2))
    D = F[:, None] * np.cos(a)[None, :, None] + G[:, None] * np.sin(a)[None, :, None]
    P = C[:, None] + D * rr[..., None]
    q = W(P.reshape(-1, 3), np.repeat(t, sides + 1)) if callable(W) else W
    UU, VV = np.meshgrid(t, a / (2 * PI), indexing='ij')
    Fc = cells(n, sides)
    f = np.cross(P[1, 0] - P[0, 0], P[0, 1] - P[0, 0]) @ D[0, 0]
    m.add(P, Fc, uv(UU, VV), q, mat, D, slot, line, 1.0, flip=f < 0)
    if caps and not closed:
        for e, s in ((0, -1), (-1, 1)):
            V = np.concatenate([P[e][:-1], [C[e] + T[e] * s * rr[e, 0] * .5]])
            k = sides
            F2 = [[i, (i + 1) % k, k] for i in range(k)]
            ww = W(V, np.full(len(V), t[e])) if callable(W) else W
            f = np.cross(V[1] - V[0], V[k] - V[0]) @ (V[0] - C[e] + T[e] * s * r)
            m.add(V, F2, uv(np.full(len(V), t[e]), np.linspace(0, 1, len(V))), ww, mat, unit(V - C[e] + T[e] * s * r * .4), slot, line, flip=f < 0)
    return m


def tassel(m, top, d, W, uvc, uvs, L=.07, r=.011, mat=3, mc=5, slot=0):
    """술. 쇠 갓 아래로 실이 퍼진다"""
    top, d = np.asarray(top, float), unit(np.asarray(d, float))
    x = unit(np.cross(d, [0, 0, 1.0]) if abs(d[2]) < .9 else np.cross(d, [1.0, 0, 0]))
    z = np.cross(d, x)

    def prof(rows):
        c = Curve(rows)
        return lambda U, V: top + d * c(V)[..., :1] + (x * np.cos(U * 2 * PI)[..., None] + z * np.sin(U * 2 * PI)[..., None]) * (c(V)[..., 1:2])
    cap = prof([(0, 0, .0005), (.12, .001, r * .55), (.4, .005, r * .95), (.7, .011, r * 1.02), (.85, .013, r * 1.25), (1, .015, r * 1.05)])
    tube(m, cap, 12, [0, .12, .4, .7, .85, 1], W, uvc, mc, slot=slot)
    c = Curve([(0, .013, r * .85), (.25, .013 + L * .22, r * 1.05), (.8, .013 + L * .8, r * 1.35), (1, .013 + L, r * 1.42)])
    sk = lambda U, V: top + d * (c(V)[..., :1] + (V * .006 * np.sin(U * 2 * PI * 7))[..., None]) + (x * np.cos(U * 2 * PI)[..., None] + z * np.sin(U * 2 * PI)[..., None]) * (c(V)[..., 1] * (1 + .13 * V * np.cos(U * 2 * PI * 7)))[..., None]
    tube(m, sk, 21, 5, W, uvs, mat, lin=(uvs, mat), th=.0025, lips=(0, 1), slot=slot)
    return m


def tufts(m, base, out, down, n, w, L, W, uv, mat, rng, rows=1, th=.35, slot=0, curl=.35, spread=.25, k=4, seg=6, ao=(.5, 1.0), line=.8):
    """털 뭉치. base(t) 자리, out(t) 바깥, down(t) 눕는 쪽. 끝이 뾰족한 가닥을 겹겹이 두른다"""
    from hair import lock
    if LOD[0] < 1:
        n, w, seg_, k = max(5, int(n * LOD[0] ** .7)), w / LOD[0] ** .6, 2, 2
    else:
        seg_ = seg
    for r in range(rows):
        for i in range(n):
            t = ((i + .5 * (r % 2) + rng.normal() * .10) / n) % 1
            b, o, d = base(t, r), unit(out(t, r)), unit(down(t, r))
            l = L * (1 + rng.normal() * .14)
            sd = unit(np.cross(o, d)) * rng.normal() * spread * l
            q = [b - d * l * .10, b + d * l * .25 + o * l * curl * .55 + sd * .2, b + d * l * .65 + o * l * curl * .62 + sd * .6, b + d * l + o * l * curl * .22 + sd]
            lock(m, q, w * (1 + rng.normal() * .12), W(t, r) if callable(W) else W, uv, mat, th=th, up=o, n=seg_, k=k, ridge=0, ao=ao, line=line, slot=slot, width=[(0, .8), (.25, 1), (.6, .78), (1, .02)])
    return m


def lathe(m, c, ax, prof, W, uv, mat, sides=20, up=None, line=1.0, slot=0, arc=None, squash=None):
    """축을 따라 돌려 깎은 것. prof 는 (반지름, 높이). 구슬, 단추, 통, 방울"""
    ax = unit(np.asarray(ax, float))
    x = unit(np.cross(ax, [0, 0, 1.0]) if abs(ax[2]) < .9 else np.cross(ax, [1.0, 0, 0])) if up is None else np.asarray(up, float)
    z = np.cross(ax, x)
    sides = seg(sides, 5)
    q = np.asarray(prof, float)
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))]
    d /= d[-1]
    P, N, UV, T = [], [], [], []
    a = np.linspace(0, 2 * PI, sides + 1)
    D = x * np.cos(a)[:, None] + z * np.sin(a)[:, None] * (squash or 1)
    n = 0
    # 마디마다 끊어 모서리를 또렷하게 세운다
    for i in range(len(q) - 1):
        r0, h0 = q[i]
        r1, h1 = q[i + 1]
        e = np.array([r1 - r0, h1 - h0])
        nr = np.array([e[1], -e[0]]) / max(np.hypot(*e), 1e-9)

        def nm(j, k):
            if not (0 <= k < len(q) - 1):
                return nr
            f = np.array([q[k + 1][0] - q[k][0], q[k + 1][1] - q[k][1]])
            g = np.array([f[1], -f[0]]) / max(np.hypot(*f), 1e-9)
            return (g + nr) if g @ nr > .55 else nr
        A = np.asarray(c, float) + D * r0 + ax * h0
        B = np.asarray(c, float) + D * r1 + ax * h1
        na, nb = nm(i, i - 1), nm(i, i + 1)
        P += [A, B]
        N += [unit(D * na[0] + ax * na[1]), unit(D * nb[0] + ax * nb[1])]
        UV += [uv(a / (2 * PI), np.full(sides + 1, d[i])), uv(a / (2 * PI), np.full(sides + 1, d[i + 1]))]
        k = np.arange(sides)
        t = np.stack([np.c_[k, k + 1, k + sides + 1], np.c_[k + 1, k + sides + 2, k + sides + 1]], 1).reshape(-1, 3) + n
        T.append(t)
        n += 2 * (sides + 1)
    P, N, UV, T = np.concatenate(P), np.concatenate(N), np.concatenate(UV), np.concatenate(T)
    f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    ok = np.linalg.norm(f, axis=1) > 1e-14
    fl = (f * N[T].mean(1)).sum(-1) < 0
    T[fl] = T[fl][:, ::-1]
    m.add(P, T[ok], UV, W(P) if callable(W) else W, mat, N, slot, line)
    return m


def solid(m, P, T, W, uv, mat, w=.002, seg=2, place=None, line=1.0, slot=0):
    """모난 덩어리의 모서리를 블렌더로 깎아 붙인다"""
    import bl
    V, F = bl.bevel(P, T, w, seg)
    n = None
    # 넓은 면은 평평하게, 깎은 모서리만 둥글게 보이도록 법선을 고른다
    a, b, c = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    f = np.cross(b - a, c - a)
    s = np.zeros_like(V)
    for k in range(3):
        np.add.at(s, F[:, k], f * np.linalg.norm(f, axis=1, keepdims=True))
    n = unit(s)
    if place is not None:
        V, n = V @ place[:3, :3].T + place[:3, 3], n @ place[:3, :3].T
    m.add(V, F, uv(V, n), W(V) if callable(W) else W, mat, n, slot, line)
    return m


def boxy(h):
    x, y, z = h
    V = np.array([(a * x, b * y, c * z) for a in (-1, 1) for b in (-1, 1) for c in (-1, 1)], float)
    F = [(0, 1, 3), (0, 3, 2), (4, 6, 7), (4, 7, 5), (0, 4, 5), (0, 5, 1), (2, 3, 7), (2, 7, 6), (0, 2, 6), (0, 6, 4), (1, 5, 7), (1, 7, 3)]
    return V, np.array(F)


def drape(ax, y, over=1.0):
    """어깨에 두른 천이 팔을 따라가는 정도와 빗장뼈의 몫. 어깨마루에서는 좁게, 밑단으로 갈수록 넓게 번진다"""
    k = smooth(1.385, 1.20, y)
    a = smooth(mix(.100, .050, k), mix(.190, .285, k), ax) * over
    return a, smooth(.03, .12, ax) * (1 - a) * .6


# 옆으로 벌린 팔을 덮는 옆선. 목에서 어깨마루를 넘어 팔 바깥을 탄다
OVER = Path([[.080, 1.404, 0], [.118, 1.400, 0], [.160, 1.388, 0], [.200, 1.358, 0], [.240, 1.312, 0], [.280, 1.264, 0], [.318, 1.221, 0]])
