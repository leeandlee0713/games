"""거리장으로 빚는 부피. 부드럽게 이어 붙인 뒤 그물로 뜬다"""
import numpy as np
from base import clamp, unit


def smin(a, b, k):
    h = clamp(0.5 + 0.5 * (b - a) / k)
    return b + (a - b) * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def dot(a, b):
    return (a * b).sum(-1)


def ball(p, c, r):
    return np.linalg.norm(p - np.asarray(c, float), axis=-1) - r


def egg(p, c, r, R=None):
    """타원체. R 의 줄은 자기 축"""
    q = p - np.asarray(c, float)
    if R is not None:
        q = q @ np.asarray(R, float)
    r = np.asarray(r, float)
    k0 = np.linalg.norm(q / r, axis=-1)
    k1 = np.linalg.norm(q / (r * r), axis=-1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-9)


def cone(p, a, b, ra, rb):
    """두 끝의 굵기가 다른 둥근 막대"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    ba = b - a
    l2 = ba @ ba
    rr = ra - rb
    a2 = l2 - rr * rr
    il2 = 1 / l2
    pa = p - a
    y = pa @ ba
    z = y - l2
    x2 = ((pa * l2 - y[..., None] * ba) ** 2).sum(-1)
    y2 = y * y * l2
    z2 = z * z * l2
    k = np.sign(rr) * rr * rr * x2
    d = (np.sqrt(x2 * a2 * il2) + y * rr) * il2 - ra
    d = np.where(np.sign(z) * a2 * z2 > k, np.sqrt(x2 + z2) * il2 - rb, d)
    d = np.where(np.sign(y) * a2 * y2 < k, np.sqrt(x2 + y2) * il2 - ra, d)
    return d


def box(p, c, h, r=0.0, R=None):
    q = p - np.asarray(c, float)
    if R is not None:
        q = q @ np.asarray(R, float)
    q = np.abs(q) - np.asarray(h, float) + r
    return np.linalg.norm(np.maximum(q, 0), axis=-1) + np.minimum(q.max(-1), 0) - r


def nets(fn, lo, hi, h):
    """거리장을 매끈한 네모 그물로 뜬다(표면 그물). 꼭짓점과 세모를 돌려준다"""
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    n = np.ceil((hi - lo) / h).astype(int) + 1
    ax = [lo[k] + np.arange(n[k]) * h for k in range(3)]
    f = np.empty(n)
    for i in range(0, n[0], 24):
        g = np.stack(np.meshgrid(ax[0][i:i + 24], ax[1], ax[2], indexing='ij'), -1)
        f[i:i + 24] = fn(g.reshape(-1, 3)).reshape(g.shape[:3])
    s = f < 0
    c = np.stack([s[i:n[0] - 1 + i, j:n[1] - 1 + j, k:n[2] - 1 + k] for i in (0, 1) for j in (0, 1) for k in (0, 1)], -1)
    m = c.any(-1) & ~c.all(-1)
    idx = -np.ones(m.shape, int)
    cell = np.argwhere(m)
    idx[m] = np.arange(len(cell))
    off = np.array([(i, j, k) for i in (0, 1) for j in (0, 1) for k in (0, 1)])
    val = np.stack([f[cell[:, 0] + o[0], cell[:, 1] + o[1], cell[:, 2] + o[2]] for o in off], -1)
    acc = np.zeros((len(cell), 3))
    cnt = np.zeros(len(cell))
    for a in range(8):
        for b in range(a + 1, 8):
            if np.abs(off[a] - off[b]).sum() != 1:
                continue
            x = (val[:, a] < 0) != (val[:, b] < 0)
            t = val[x, a] / (val[x, a] - val[x, b])
            acc[x] += off[a] + (off[b] - off[a]) * t[:, None]
            cnt[x] += 1
    V = lo + (cell + acc / cnt[:, None]) * h
    Q = []
    for ax_ in range(3):
        d = np.zeros(3, int)
        d[ax_] = 1
        A = s[:n[0] - d[0], :n[1] - d[1], :n[2] - d[2]]
        B = s[d[0]:, d[1]:, d[2]:]
        u, v = np.eye(3, dtype=int)[(ax_ + 1) % 3], np.eye(3, dtype=int)[(ax_ + 2) % 3]
        e = np.argwhere(A != B)
        ok = ((e @ u) > 0) & ((e @ v) > 0) & ((e @ u) < n[(ax_ + 1) % 3] - 1) & ((e @ v) < n[(ax_ + 2) % 3] - 1)
        e = e[ok]
        at = lambda q: idx[q[:, 0], q[:, 1], q[:, 2]]
        q = np.stack([at(e - u - v), at(e - v), at(e), at(e - u)], -1)
        fl = ~A[e[:, 0], e[:, 1], e[:, 2]]
        q[fl] = q[fl][:, ::-1]
        Q.append(q)
    Q = np.concatenate(Q)
    return V, np.concatenate([Q[:, [0, 1, 2]], Q[:, [0, 2, 3]]])


def grad(fn, p, e=4e-4):
    g = np.stack([fn(p + e * np.eye(3)[k]) - fn(p - e * np.eye(3)[k]) for k in range(3)], -1)
    return g / (2 * e)


def snap(fn, p, n=4):
    """꼭짓점을 겉면에 붙이고 법선을 돌려준다"""
    for _ in range(n):
        g = grad(fn, p)
        p = p - g * (fn(p) / np.maximum(dot(g, g), 0.05))[:, None]
    return p, unit(grad(fn, p))
