"""도형을 만드는 기본 연장. 길이는 미터, 정면은 +z, 위는 +y. 넘파이만 쓴다."""
import numpy as np

TAU = 2 * np.pi


def clamp(x, a=0.0, b=1.0):
    return np.minimum(np.maximum(x, a), b)


def smooth(a, b, x):
    t = clamp((np.asarray(x, float) - a) / (b - a))
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * t


def bump(x, c, s):
    return np.exp(-(((x - c) / s) ** 2))


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def rad(d):
    return np.deg2rad(d)


class Curve:
    """마디를 지나는 매끄러운 곡선. rows 는 [(x, 값…), …]. kind: mono 는 넘치지 않고, c2 는 더 부드럽다"""

    def __init__(self, rows, kind='mono'):
        a = np.array(rows, float)
        self.x = a[:, 0]
        self.y = a[:, 1:]
        n = len(a)
        h = np.diff(self.x)[:, None]
        d = np.diff(self.y, axis=0) / h
        m = np.zeros_like(self.y)
        if n == 2:
            m[:] = d[0]
        elif kind == 'c2':
            A = np.zeros((n, n))
            b = np.zeros_like(self.y)
            A[0, 0], A[0, 1] = 2, 1
            b[0] = 3 * d[0]
            A[-1, -1], A[-1, -2] = 2, 1
            b[-1] = 3 * d[-1]
            for i in range(1, n - 1):
                p, q = 1 / h[i - 1, 0], 1 / h[i, 0]
                A[i, i - 1], A[i, i], A[i, i + 1] = p, 2 * (p + q), q
                b[i] = 3 * (d[i - 1] * p + d[i] * q)
            m = np.linalg.solve(A, b)
        else:
            w1 = 2 * h[1:] + h[:-1]
            w2 = h[1:] + 2 * h[:-1]
            same = d[:-1] * d[1:] > 0
            with np.errstate(divide='ignore', invalid='ignore'):
                k = (w1 + w2) / (w1 / d[:-1] + w2 / d[1:])
            m[1:-1] = np.where(same, k, 0)
            m[0] = d[0]
            m[-1] = d[-1]
        self.m = m

    def __call__(self, q):
        q = np.asarray(q, float)
        s = q.shape
        q = q.ravel()
        i = np.clip(np.searchsorted(self.x, q) - 1, 0, len(self.x) - 2)
        h = (self.x[i + 1] - self.x[i])
        t = clamp((q - self.x[i]) / h)[:, None]
        h = h[:, None]
        t2, t3 = t * t, t * t * t
        o = (2 * t3 - 3 * t2 + 1) * self.y[i] + (t3 - 2 * t2 + t) * h * self.m[i] + (-2 * t3 + 3 * t2) * self.y[i + 1] + (t3 - t2) * h * self.m[i + 1]
        return o.reshape(s) if o.shape[1] == 1 else o.reshape(s + (o.shape[1],))


class Path:
    """점들을 지나는 공간 곡선. 0..1 은 길이를 따라 고르게 센다"""

    def __init__(self, pts, kind='c2'):
        p = np.array(pts, float)
        d = np.r_[0, np.cumsum(np.maximum(np.linalg.norm(np.diff(p, axis=0), axis=1), 1e-6))]
        c = Curve(np.c_[d / d[-1], p], kind if len(p) > 2 else 'mono')
        t = np.linspace(0, 1, 400)
        q = c(t)
        L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))]
        self.L = L[-1]
        self.c, self.t, self.s = c, t, L / L[-1]

    def __call__(self, u):
        return self.c(np.interp(np.asarray(u, float), self.s, self.t))

    def tan(self, u, e=1e-3):
        u = np.asarray(u, float)
        return unit(self(clamp(u + e)) - self(clamp(u - e)))


NB = 128

# 얼마나 촘촘하게 짤지. 먼 데서 볼 그물은 이 값을 낮춰 같은 식으로 다시 짠다
LOD = [1.0]


def seg(n, lo=2):
    if np.ndim(n):
        a = np.asarray(n, float)
        k = max(1, int(round(1 / LOD[0])))
        return a if k == 1 else np.r_[a[:-1:k], a[-1]]
    return n if LOD[0] == 1 else max(lo, int(round(n * LOD[0])))


def keep(a):
    """간략 모형에서도 줄지 않는 칸 나누기"""
    a = np.asarray(a, float)
    k = max(1, int(round(1 / LOD[0])))
    return np.interp(np.arange((len(a) - 1) * k + 1) / k, np.arange(len(a)), a)


def squat(y, k):
    """아래 얼굴을 짧게 한다. 턱 끝은 두고 눈 높이(.42)까지 곱게 내린 뒤 정수리에서 제자리로 돌아온다"""
    y = np.asarray(y, float)
    return y - (1 - k) * .42 * smooth(0, .42, y) * smooth(1.06, .42, y)


class Mesh:
    """꼭짓점 모음. 조각마다 자리, 법선, 무늬 자리, 재질, 뼈 무게를 함께 적는다"""

    def __init__(self):
        self.v = {k: [] for k in ('P', 'N', 'UV', 'W', 'mat', 'slot', 'line', 'ao', 'tag')}
        self.t = []
        self.n = 0
        self.morph = []

    def add(self, P, T, UV, W, mat=0, N=None, slot=0, line=1.0, ao=1.0, tag=0, morph=None, flip=False):
        P = np.asarray(P, float).reshape(-1, 3)
        n = len(P)
        T = np.asarray(T, int).reshape(-1, 3)
        if flip:
            T = T[:, ::-1]
        if N is None:
            N = normals(P, T)
        full = lambda x: (np.asarray(x, float).reshape(-1) if np.size(x) == n else np.broadcast_to(np.asarray(x, float), (n,))).copy()
        v = self.v
        v['P'].append(P)
        v['N'].append(unit(np.asarray(N, float).reshape(-1, 3)))
        v['UV'].append(np.asarray(UV, float).reshape(-1, 2))
        v['W'].append(weights(W, n))
        for k, x in (('mat', mat), ('slot', slot), ('line', line), ('ao', ao), ('tag', tag)):
            v[k].append(full(x))
        for name, d in (morph or {}).items():
            self.morph.append((name, self.n, np.asarray(d, float).reshape(-1, 3)))
        self.t.append(T + self.n)
        self.n += n
        return self

    def join(self, m, W=None):
        for k in self.v:
            self.v[k] += m.v[k]
        self.t += [t + self.n for t in m.t]
        self.morph += [(n, o + self.n, d) for n, o, d in m.morph]
        self.n += m.n
        return self

    def done(self):
        o = {k: np.concatenate(x) if x else np.zeros((0,)) for k, x in self.v.items()}
        o['T'] = np.concatenate(self.t) if self.t else np.zeros((0, 3), int)
        o['morph'] = {}
        for name, at, d in self.morph:
            a = o['morph'].setdefault(name, np.zeros((self.n, 3)))
            a[at:at + len(d)] += d
        return o


def weights(W, n):
    """{뼈: 무게} 나 (n, NB) 배열을 고르게 만든다"""
    if isinstance(W, dict):
        a = np.zeros((n, NB))
        for b, x in W.items():
            a[:, b] += np.broadcast_to(np.asarray(x, float).ravel() if np.ndim(x) else x, (n,))
        W = a
    W = np.asarray(W, float)
    W = np.maximum(np.broadcast_to(W.reshape(1, NB), (n, NB)) if W.size == NB else W.reshape(n, NB), 0)
    return W / np.maximum(W.sum(1, keepdims=True), 1e-9)


def normals(P, T, weld=True):
    """면 넓이로 고른 법선. 겹친 점은 한 점으로 본다"""
    a, b, c = P[T[:, 0]], P[T[:, 1]], P[T[:, 2]]
    f = np.cross(b - a, c - a)
    if weld:
        _, inv = np.unique(np.round(P, 6), axis=0, return_inverse=True)
        inv = inv.ravel()
    else:
        inv = np.arange(len(P))
    m = np.zeros((inv.max() + 1, 3))
    for k in range(3):
        np.add.at(m, inv[T[:, k]], f)
    return unit(m)[inv]


def cells(nu, nv):
    """(nu+1) x (nv+1) 그물의 세모들. 첫째 축이 u"""
    i, j = np.meshgrid(np.arange(nu), np.arange(nv), indexing='ij')
    a = (i * (nv + 1) + j).ravel()
    b = ((i + 1) * (nv + 1) + j).ravel()
    c, d = b + 1, a + 1
    # 대각선을 엇갈려 놓아 무늬가 한쪽으로 쏠리지 않게 한다
    odd = ((i + j) % 2).ravel().astype(bool)
    t1 = np.where(odd[:, None], np.c_[a, b, d], np.c_[a, b, c])
    t2 = np.where(odd[:, None], np.c_[b, c, d], np.c_[a, c, d])
    # 한 칸의 두 세모를 나란히 두어 그래픽카드가 방금 센 꼭짓점을 다시 쓰게 한다
    return np.stack([t1, t2], 1).reshape(-1, 3)


def sheet(fn, us, vs, e=1e-3, period=False):
    """매개 곡면 fn(U, V)->(…,3) 을 그물로 뜬다. 법선은 dP/du x dP/dv 쪽"""
    us = np.linspace(0, 1, us + 1) if np.ndim(us) == 0 else np.asarray(us, float)
    vs = np.linspace(0, 1, vs + 1) if np.ndim(vs) == 0 else np.asarray(vs, float)
    U, V = np.meshgrid(us, vs, indexing='ij')
    P = fn(U, V)
    lo = (lambda x: x) if period else clamp
    du = fn(lo(U + e), V) - fn(lo(U - e), V)
    dv = fn(U, clamp(V + e)) - fn(U, clamp(V - e))
    N = np.cross(du, dv)
    bad = np.linalg.norm(N, axis=-1) < 1e-14
    N = unit(N)
    if bad.any():
        # 한 점으로 모이는 끝은 바로 곁의 법선을 빌린다
        N2 = np.roll(N, 1, axis=1) + np.roll(N, -1, axis=1)
        N[bad] = unit(N2)[bad]
    return P, N, cells(len(us) - 1, len(vs) - 1), np.stack([U, V], -1)


def shell(m, fn, us, vs, W, uv, uv2, mat, mat2, th=0.004, slot=0, slot2=None, line=1.0, rim=True, tag=0, ao=1.0, face=None, th_fn=None):
    """두께가 있는 천 한 장. 겉과 안과 테두리를 모두 막아 윤곽선이 곱게 돈다"""
    P, N, T, Q = sheet(fn, seg(us, 2), seg(vs, 2))
    # face 는 겉이 바라볼 쪽(한 방향이나 가운데 점에서 바깥)
    c = np.array([0, 0, -.01]) if face is None else np.asarray(face, float)
    ref = (P - c) * [1, 0, 1] if face is None else np.broadcast_to(c, P.shape)
    flip = (N * ref).sum() < 0
    if flip:
        N = -N
    t = th if th_fn is None else th * th_fn(Q[..., 0], Q[..., 1])[..., None]
    n = P.shape[0] * P.shape[1]
    w = W(Q[..., 0], Q[..., 1]) if callable(W) else W
    if not isinstance(w, dict) and np.size(w) == NB:
        w = np.broadcast_to(np.reshape(w, (1, NB)), (n, NB))
    m.add(P, T, uv(Q[..., 0], Q[..., 1]), w, mat, N, slot, line, ao, tag, flip=flip)
    I = P - N * t
    m.add(I, T, uv2(Q[..., 0], Q[..., 1]), w, mat2, -N, slot if slot2 is None else slot2, line, np.asarray(ao) * 0.82, tag, flip=not flip)
    if rim and LOD[0] > .3:
        a, b = P.shape[:2]
        ring = [(i, 0) for i in range(a)] + [(a - 1, j) for j in range(1, b)] + [(i, b - 1) for i in range(a - 2, -1, -1)] + [(0, j) for j in range(b - 2, 0, -1)]
        ring.append(ring[0])
        r = np.array(ring)
        A, B = P[r[:, 0], r[:, 1]], I[r[:, 0], r[:, 1]]
        k = len(r)
        V = np.concatenate([A, B])
        i = np.arange(k - 1)
        t1 = np.stack([np.c_[i, i + k, i + 1], np.c_[i + 1, i + k, i + k + 1]], 1).reshape(-1, 3)
        q = Q[r[:, 0], r[:, 1]]
        wr = w.reshape(a, b, -1)[r[:, 0], r[:, 1]] if not isinstance(w, dict) else w
        if not isinstance(w, dict):
            wr = np.concatenate([wr, wr])
        uvr = uv(q[:, 0], q[:, 1])
        m.add(V, t1, np.concatenate([uvr, uvr]), wr, mat, None, slot, line, ao if np.ndim(ao) == 0 else 1.0, tag, flip=flip)
    return m


class Rect:
    """그림판 안의 한 칸. 0..1 자리를 그림판 자리로 옮긴다. 가장자리 두 점은 비워 둔다"""

    def __init__(self, x, y, w, h, size, pad=2):
        self.x, self.y, self.w, self.h, self.size, self.pad = x, y, w, h, size, pad

    def __call__(self, u, v):
        p = self.pad
        u, v = np.broadcast_arrays(np.asarray(u, float), np.asarray(v, float))
        return np.stack([(self.x + p + u * (self.w - 2 * p)) / self.size, (self.y + p + v * (self.h - 2 * p)) / self.size], -1)

    def grid(self):
        """칸 안의 모든 점이 가리키는 (u, v)"""
        p = self.pad
        u = (np.arange(self.w) + 0.5 - p) / (self.w - 2 * p)
        v = (np.arange(self.h) + 0.5 - p) / (self.h - 2 * p)
        return np.meshgrid(u, v)


class Atlas:
    """그림판에 칸을 차곡차곡 넣는다. 큰 것부터 넣어야 빈틈이 적다"""

    def __init__(self, size):
        self.size = size
        self.rects = {}
        self.rows = []
        self.y = 0

    def put(self, name, w, h):
        for r in self.rows:
            if h <= r[1] and r[2] + w <= self.size and h > r[1] * 0.5:
                q = Rect(r[2], r[0], w, h, self.size)
                r[2] += w
                self.rects[name] = q
                return q
        if self.y + h > self.size:
            raise ValueError(f'그림판이 찼다: {name} {w}x{h} y={self.y}')
        self.rows.append([self.y, h, w])
        q = Rect(0, self.y, w, h, self.size)
        self.y += h
        self.rects[name] = q
        return q

    def __getitem__(self, k):
        return self.rects[k]


def lay(items, size):
    """[(이름, 너비, 높이)] 를 큰 것부터 넣은 그림판"""
    a = Atlas(size)
    for n, w, h in sorted(items, key=lambda i: (-i[2], -i[1])):
        a.put(n, w, h)
    return a


def rotx(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def roty(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def rotz(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def euler(x, y, z):
    """게임과 같은 YXZ 차례"""
    return roty(y) @ rotx(x) @ rotz(z)
