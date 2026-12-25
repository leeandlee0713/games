"""머리와 눈과 입. 단위는 턱 끝에서 정수리까지가 1 이고, 귀를 잇는 축이 z=0 이다.

입술은 금을 따라 위아래로 갈라져 있고 그 안에 입안과 이와 혀가 들어 있다. 눈을 감고, 말하고, 웃고,
찌푸리는 모양은 모두 모양 키(morph)로 적는다."""
import numpy as np
from base import Curve, LOD, Mesh, NB, Path, bump, clamp, mix, normals, seg, smooth, unit
import sdf

# 고리 하나: 앞점(y,z) 옆점(폭,y,z) 뒷점(y,z) 앞뒤 네모진 정도
RINGS = [
    # v   yf     zf     w     ys     zs     yb     zb     nf   nb
    [0, 1.000, -.030, .004, 1.00, -.040, 1.000, -.05, 2.0, 2.0],
    [1, .985, .080, .122, .985, -.040, .982, -.165, 2.0, 2.0],
    [2, .945, .180, .220, .940, -.040, .925, -.275, 2.0, 2.0],
    [3, .865, .268, .298, .850, -.040, .825, -.360, 2.10, 2.0],
    [4, .745, .322, .338, .720, -.040, .680, -.412, 2.25, 2.0],
    [5, .605, .346, .343, .580, -.030, .520, -.415, 2.45, 2.05],
    [6, .485, .345, .326, .470, -.015, .390, -.372, 2.60, 2.1],
    [7, .395, .336, .308, .385, .000, .270, -.305, 2.60, 2.0],
    [8, .300, .334, .294, .308, .015, .165, -.245, 2.42, 1.85],
    [9, .205, .333, .268, .234, .040, .075, -.205, 2.18, 1.65],
    [10, .135, .324, .222, .163, .070, .005, -.182, 2.02, 1.50],
    [11, .070, .306, .160, .099, .104, -.050, -.170, 1.92, 1.45],
    [12, .016, .281, .098, .050, .128, -.095, -.163, 1.62, 1.50],
    [13, -.002, .212, .072, .026, .058, -.130, -.157, 1.50, 1.80],
    [14, -.022, .105, .112, -.070, -.018, -.170, -.153, 2.0, 2.0],
    [15, -.120, .066, .124, -.140, -.040, -.230, -.152, 2.0, 2.0],
    [16, -.240, .062, .128, -.260, -.045, -.320, -.158, 2.0, 2.0],
    [17, -.380, .066, .130, -.390, -.047, -.430, -.162, 2.0, 2.0],
]


def rings(w, neck=1.0, sag=0.0, box=0.0, fwd=0.0, long=0.0):
    """w 는 눈 위에서 턱 끝까지 여섯째부터 열두째 고리의 반폭. box 는 턱을 네모지게, fwd 는 턱 끝을 앞으로, long 은 턱을 길게"""
    out = [list(map(float, r)) for r in RINGS]
    for i, x in enumerate(w):
        out[6 + i][3] = x
    for r in out:
        v = r[0]
        if v >= 14:
            r[3] *= neck
            for i in (2, 7):
                r[i] *= 1 + (neck - 1) * .8
        if v == 13 and neck > 1:
            r[3] *= 1 + (neck - 1) * .8
        if 10 <= v <= 12:
            k = (.35, .8, 1.0)[int(v) - 10]
            r[8] += box * k
            r[2] += fwd * k
            r[1] -= long * k
            r[4] -= long * k * .6
        if v == 13:
            r[1] -= long
            r[2] += fwd * .6
        if 9 <= v <= 12:
            r[4] -= sag * .02
    return out


# 눈의 본. 안쪽 끝이 -1, 바깥 끝이 1, 가장 높은 데가 1
ALMOND = dict(
    up=[(-1, -.06), (-.88, .36), (-.60, .76), (-.16, .99), (.32, .99), (.72, .72), (1, .14)],
    lo=[(-1, -.06), (-.86, -.52), (-.52, -.90), (-.02, -1.0), (.46, -.92), (.82, -.52), (1, .14)],
)
# 사내의 눈. 윗금이 곧고 낮으며 아랫금이 얕다
BLADE = dict(
    up=[(-1, -.30), (-.86, .22), (-.56, .68), (-.12, .96), (.34, 1.0), (.74, .74), (1, .10)],
    lo=[(-1, -.30), (-.76, -.66), (-.36, -.92), (.08, -1.0), (.50, -.88), (.82, -.48), (1, .10)],
)


def eye(cx=.172, cy=.402, w=.170, h=.096, tilt=0.0, droop=0.0, iris=.048, tall=1.20, look=0.0, sit=0.0, base=ALMOND, lash=.024, wing=1.0, spikes=2, lower=2, crease=1.0, lid=1.0, brow=(.085, .235, .512, .016, .0), brow_w=.0125, blunt=0.0, fold=0):
    """눈 한 쪽의 치수를 푼다. tilt 는 바깥 끝을 올리고 droop 은 바깥쪽 윗금을 끌어내린다.
    brow 는 (안쪽 끝, 바깥 끝, 높이, 휨, 기울기). fold 가 1 이면 쌍꺼풀이 눈구석 위의 짧은 금 하나로 줄어든다"""
    c, s = np.cos(tilt), np.sin(tilt)

    def f(p, up):
        q = np.array(p, float) * [w / 2, h / 2]
        if up:
            q[:, 1] -= droop * np.maximum(q[:, 0] + w * .1, 0)
        q = np.stack([q[:, 0] * c - q[:, 1] * s, q[:, 0] * s + q[:, 1] * c], -1)
        return [tuple(x) for x in q + [cx, cy]]
    up, lo = f(base['up'], True), f(base['lo'], False)
    lo[0], lo[-1] = up[0], up[-1]
    x0, x1, y, arch, bt = brow
    t = np.linspace(0, 1, 5)
    b = np.c_[mix(x0, x1, t), y + arch * (np.sin(np.pi * np.minimum(t * 1.02, 1)) ** 1.1) + (t - .5) * (x1 - x0) * bt]
    return dict(up=up, lo=lo, iris=(cx + look, cy + sit + .0035, iris, iris * (tall - .055)), lash=lash, wing=wing, spikes=spikes, lower=lower, crease=crease, lid=lid, brow=[tuple(x) for x in b], brow_w=brow_w, blunt=blunt, fold=fold)


EYE = eye()

# 소년의 눈. 위아래가 좁고 바깥 끝이 들리며 눈썹이 눈에 가깝다
BOY = eye(.172, .4005, .176, .082, tilt=.045, iris=.0470, tall=1.16, base=BLADE, lash=.0215, wing=.9, spikes=1, lower=0, brow=(.070, .262, .487, .020, .10), brow_w=.0180, blunt=.5)
# 소년의 턱. 볼에서 턱끝까지 곧게 모인다
BOYR = rings((.325, .307, .294, .270, .229, .168, .098), box=.14)

# 말하는 입과 표정 있는 입. 폭은 다문 입에 견준 배수, 나머지는 머리 단위
#   w 폭, y 가운데 높이, up 위로, lo 아래로, e 모서리(작을수록 네모), lift 입꼬리, jaw 턱, push 내밀기, cheek 볼
#   tu 윗니, tl 아랫니, tg 혀가 움직이는 높이
MOUTH = dict(
    A=dict(w=1.00, y=-.004, up=.013, lo=.050, e=.74, jaw=.022, tu=.004, tl=-.034, tg=.012),
    I=dict(w=1.24, y=.001, up=.010, lo=.016, e=.60, lift=.004, jaw=.004, tu=.000, tl=-.004, tg=.018),
    U=dict(w=.50, y=-.003, up=.010, lo=.014, e=.95, jaw=.006, push=.012, tu=.014, tl=-.010, tg=.010),
    E=dict(w=1.12, y=.000, up=.011, lo=.030, e=.66, lift=.002, jaw=.011, tu=.003, tl=-.018, tg=.020),
    O=dict(w=.68, y=-.005, up=.014, lo=.037, e=.92, jaw=.015, push=.008, tu=.010, tl=-.024, tg=.010),
    smile=dict(w=1.26, y=-.003, lift=.0125, cheek=.006),
    frown=dict(w=.94, y=.004, lift=-.0120),
    grin=dict(w=1.66, y=-.004, up=.003, lo=.056, e=.86, lift=.017, jaw=.016, cheek=.010, tu=-.008, tl=-.030, tg=.008),
    grit=dict(w=1.26, y=.000, up=.012, lo=.015, e=.36, lift=-.003, jaw=.000, tu=.003, tl=.035, tg=-.010),
)
LIDS = ('shut', 'joy', 'angry', 'sad')
LIP = dict(y=.150, w=.046, lift=.0020, bow=.0012, line=1.0)
BOYL = dict(y=.147, w=.050, lift=.0016, bow=.0008)
BOYH = dict(rings=BOYR, eye=BOY, lip=BOYL, nose=1.10, lips=.75, muzzle=.9)
# 가는 금과 입안의 빛깔이 놓인 차례. paint.ink 와 같아야 한다
INK = ('crease', 'lid', 'mouth', 'lip', 'cave', 'tongue', 'teeth', 'under', 'spot')
# 모양 키가 놓이는 차례. src/cast/Mood.js 와 같아야 한다. 눈을 감는 shut 은 두 눈을 따로 움직이므로 여기 넣지 않는다
MORPHS = LIDS[1:] + ('raise',) + tuple(MOUTH)


def under(P):
    """턱 밑 그늘. 앞목은 턱을 따라 둥글게 그늘지고 목덜미는 밝다"""
    x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]
    t = mix(-.225, -.140, smooth(.02, .15, x))
    # 그늘 금이 매끈하도록 넓고 고르게 바뀐다
    return mix(1, mix(1.0, .22, clamp((y - t + .07) / .14)), clamp((z + .13) / .12))


def unfold(P, N, q, T, side):
    """점의 방향과 면의 방향이 어긋난 납작한 세모를 이웃과 다시 나눈다. 그대로 두면 살갗에 어두운 실금이 비친다.
    q 는 펼친 그물 위의 자리, side 가 다른 세모끼리는 건드리지 않는다"""
    T = T.copy()

    def fit(t):
        f = np.cross(P[t[1]] - P[t[0]], P[t[2]] - P[t[0]])
        return f @ unit(N[t].sum(0)) / max(np.linalg.norm(f), 1e-12)

    def flat(t):
        (ax, ay), (bx, by) = q[t[1]] - q[t[0]], q[t[2]] - q[t[0]]
        return ax * by - ay * bx

    for _ in range(4):
        own, n, used = {}, 0, set()
        for i, t in enumerate(T):
            for k in range(3):
                own[t[k], t[(k + 1) % 3]] = i
        g = np.array([fit(t) for t in T])
        for i in np.where(g < .6)[0]:
            best = None
            for k in range(3):
                a, b, c = np.roll(T[i], -k)
                j = own.get((b, a))
                if j is None or side[j] != side[i] or {i, j} & used:
                    continue
                d = next(x for x in T[j] if x not in (a, b))
                new = np.array([[a, d, c], [d, b, c]])
                if flat(new[0]) * flat(new[1]) <= 0:
                    continue
                gain = min(fit(new[0]), fit(new[1])) - min(g[i], g[j])
                if gain > .1 and (best is None or gain > best[0]):
                    best = gain, j, new
            if best:
                T[i], T[best[1]] = best[2]
                used |= {i, best[1]}
                n += 1
        if not n:
            break
    return T


class Head:
    def __init__(self, rings=None, eye=None, nose=1.0, lips=1.0, socket=1.0, cheek=1.0, chin=1.0, warp=None, bags=0.0, lip=None, tip=0.0, wide=1.0, muzzle=1.0):
        """nose 코 높이, tip 코끝을 올리는 만큼, wide 콧방울 너비, muzzle 입언저리가 나온 정도, lip 입의 자리와 폭"""
        self.eye = {**EYE, **(eye or {})}
        self.lip = {**LIP, **(lip or {})}
        a = np.array(rings or RINGS, float)
        nv, nu = 300, 200
        v = np.linspace(0, a[-1, 0], nv)
        c = Curve(a, 'c2')(v)
        t = np.linspace(0, np.pi / 2, 400)
        G = np.empty((nu + 1, nv, 3))
        for j in range(nv):
            yf, zf, w, ys, zs, yb, zb, nf, nb = c[j]
            cf, sf = np.cos(t) ** (2 / nf), np.sin(t) ** (2 / nf)
            cb, sb = np.cos(t) ** (2 / nb), np.sin(t) ** (2 / nb)
            F = np.stack([w * sf, ys + (yf - ys) * cf, zs + (zf - zs) * cf], -1)
            B = np.stack([w * sb, ys + (yb - ys) * cb, zs + (zb - zs) * cb], -1)[::-1]
            R = np.concatenate([F, B[1:]])
            L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(R, axis=0), axis=1))]
            # 코와 입이 놓인 앞 가운데를 더 촘촘히 센다
            q = np.linspace(0, 1, nu + 1)
            q = (q + .55 * q ** 2 * (1 - q) - .30 * q * (1 - q) ** 3) * L[-1]
            G[:, j] = np.stack([np.interp(q, L, R[:, k]) for k in range(3)], -1)
        # 옆턱 밑은 턱뼈에서 목으로 곧게 내려간다. 고리만 이으면 안으로 파여 면이 접힌다
        j0, j1 = (int(round(q * (nv - 1) / a[-1, 0])) for q in (11.3, 14.4))
        k = np.linspace(0, 1, j1 - j0 + 1)[None, :, None]
        G[:, j0:j1 + 1] = mix(G[:, j0:j1 + 1], G[:, j0:j0 + 1] * (1 - k) + G[:, j1:j1 + 1] * k, smooth(50, 80, np.arange(nu + 1.0))[:, None, None])
        G[0, :, 0] = 0
        G[-1, :, 0] = 0
        self.G0 = G.copy()
        # 얼굴 앞면의 굴곡: 코, 입, 눈두덩, 볼
        x, y, z = G[..., 0], G[..., 1], G[..., 2]
        front = smooth(.02, .16, z) * smooth(-.02, .03, y)
        ny = y - tip * smooth(.20, .28, y) * smooth(.42, .32, y)
        na = Curve([(.0, 0), (.190, 0), (.208, .002), (.222, .011), (.236, .029), (.250, .047), (.263, .0605), (.276, .0660), (.290, .0615), (.308, .0480), (.332, .0310), (.362, .0165), (.400, .0070), (.445, .002), (.50, 0), (1.2, 0)])
        ns = Curve([(0, .034), (.2, .034), (.235, .0320), (.262, .0245), (.285, .0225), (.33, .0225), (.40, .026), (.5, .03), (1.2, .03)])
        d = na(ny) * np.exp(-np.abs(x / (ns(ny) * wide)) ** 1.55) * nose
        ym = self.lip['y']
        yy = y - ym + .150
        d += .021 * muzzle * bump(yy, .186, .052) * bump(x, 0, .088)
        d += .012 * lips * bump(yy, .1710, .0135) * bump(x, 0, .046)
        d += .010 * lips * bump(yy, .1310, .0150) * bump(x, 0, .040)
        d -= .0090 * lips * bump(yy, .1500, .0058) * bump(x, 0, .052)
        d -= .0075 * bump(yy, .097, .016) * bump(x, 0, .058)
        d += .009 * chin * bump(y, .045, .028) * bump(x, 0, .052)
        ex, ey = self.eye['iris'][:2]
        d -= .015 * socket * bump(x, ex, .095) * bump(y, ey + .022, .064)
        d -= .008 * socket * bump(x, .085, .03) * bump(y, .455, .055)
        d += .007 * cheek * bump(x, .195, .080) * bump(y, .270, .070)
        d += .007 * bump(y, .565, .035) * bump(x, .16, .11)
        d -= bags * .012 * bump(x, ex, .07) * bump(y, .30, .02)
        G[..., 2] += d * front
        if warp:
            G = warp(G)
        self.G = G
        self.nu, self.nv = nu, nv
        self.rv = (nv - 1) / a[-1, 0]
        self.N = self.facing(G)
        self.N0 = self.facing(self.G0)
        su = np.linalg.norm(np.diff(G, axis=0), axis=-1).sum(0)
        sv = np.linalg.norm(np.diff(G, axis=1), axis=-1).mean(0)
        self.sv = np.r_[0, np.cumsum(sv)]
        self.su = su.max()

    @staticmethod
    def facing(G):
        du = np.gradient(G, axis=0)
        # 앞뒤 가운데 줄은 거울 대칭이다
        for i in (0, -1):
            du[i] = G[1] - G[0] if i == 0 else G[-1] - G[-2]
            du[i][:, 1:] = 0
        dv = np.gradient(G, axis=1)
        N = unit(np.cross(dv, du))
        N[:, 0] = [0, 1, 0]
        return N

    def at(self, u, v, A=None):
        """칸 자리(실수)에서 겉면의 값"""
        A = self.G if A is None else A
        u, v = clamp(np.asarray(u, float), 0, self.nu), clamp(np.asarray(v, float), 0, self.nv - 1)
        i, j = np.minimum(u.astype(int), self.nu - 1), np.minimum(v.astype(int), self.nv - 2)
        f, g = (u - i)[..., None], (v - j)[..., None]
        return (A[i, j] * (1 - f) + A[i + 1, j] * f) * (1 - g) + (A[i, j + 1] * (1 - f) + A[i + 1, j + 1] * f) * g

    def find(self, x, y):
        """앞에서 본 (x>=0, y) 에 놓이는 칸 자리"""
        x, y = np.atleast_1d(np.asarray(x, float)), np.atleast_1d(np.asarray(y, float))
        ok = (self.N[..., 2] > .12) & (self.G[..., 2] > .02)
        I = np.argwhere(ok)
        Q = self.G[ok][:, :2]
        out = np.empty((len(x), 2))
        for a in range(0, len(x), 200):
            d = (Q[None, :, 0] - x[a:a + 200, None]) ** 2 + (Q[None, :, 1] - y[a:a + 200, None]) ** 2
            out[a:a + 200] = I[d.argmin(1)]
        u, v = out[:, 0].copy(), out[:, 1].copy()
        for _ in range(12):
            p = self.at(u, v)[:, :2]
            pu = self.at(u + .5, v)[:, :2] - self.at(u - .5, v)[:, :2]
            pv = self.at(u, v + .5)[:, :2] - self.at(u, v - .5)[:, :2]
            e = np.stack([x, y], -1) - p
            det = pu[:, 0] * pv[:, 1] - pu[:, 1] * pv[:, 0]
            det = np.where(np.abs(det) < 1e-9, 1e-9, det)
            u = clamp(u + clamp((e[:, 0] * pv[:, 1] - e[:, 1] * pv[:, 0]) / det, -4, 4), 0, self.nu)
            v = clamp(v + clamp((pu[:, 0] * e[:, 1] - pu[:, 1] * e[:, 0]) / det, -4, 4), 0, self.nv - 1)
        return u, v

    def front(self, x, y, off=0.0):
        """앞에서 본 (x, y) 의 겉면 점. 왼쪽은 거울로 뒤집는다"""
        x = np.asarray(x, float)
        s = np.where(x < 0, -1.0, 1.0)
        u, v = self.find(np.abs(x).ravel(), np.asarray(y, float).ravel())
        p, n = self.at(u, v), unit(self.at(u, v, self.N))
        p = p + n * np.asarray(off, float).reshape(-1, 1) if np.ndim(off) else p + n * off
        k = np.stack([s.ravel(), np.ones(s.size), np.ones(s.size)], -1)
        return p * k, n * k

    def jawline(self):
        """턱 금의 칸 자리. 턱 끝 밑을 가로질러 턱뼈를 타고 귀밑으로 오른다. 턱뼈의 모서리는 겉면이 밑을 보기 시작하는 자리다"""
        us = np.arange(0, 99, 9)
        a = []
        for u in us:
            j = np.arange(int(mix(11.3, 9.2, smooth(30, 84, u)) * self.rv), int(12.6 * self.rv))
            hit = np.where(self.N[u, j, 1] < mix(-.90, -.58, smooth(6, 84, u)))[0]
            a.append(j[hit[0]] if len(hit) else j[-1])
        a = np.minimum.accumulate(np.array(a, float))
        for _ in range(3):
            a[1:-1] = (a[:-2] + 2 * a[1:-1] + a[2:]) / 4
        return np.r_[us, 112, 126, 150, self.nu], np.r_[a, np.minimum(np.array([9.35, 8.95, 8.55, 8.3]) * self.rv, a[-1])]

    def chin(self):
        """앞에서 본 턱 금 (x, y). 얼굴 그림에 턱선을 그릴 때 쓴다"""
        u, v = self.jawline()
        q = np.linspace(0, 90, 46)
        return self.at(q, np.interp(q, u, v))[:, :2]

    def lids(self, x):
        """눈구멍의 위아래 금"""
        u, l = Curve(self.eye['up'], 'c2'), Curve(self.eye['lo'], 'c2')
        return u(x), l(x)

    def loop(self, n=22):
        """눈구멍 테두리. 안쪽 끝에서 위로 돌아 바깥 끝, 아래로 돌아온다"""
        up, lo = np.array(self.eye['up']), np.array(self.eye['lo'])
        a = Path(np.c_[up, 0 * up[:, 0]])(np.linspace(0, 1, n + 1))[:, :2]
        b = Path(np.c_[lo, 0 * lo[:, 0]])(np.linspace(0, 1, n + 1))[:, :2]
        return np.concatenate([a, b[::-1][1:-1]])

    # ── 눈꺼풀이 움직이는 모양 ──
    def lidmove(self, key, x, y):
        """key 모양일 때 (x, y) 의 살갗이 오르내리는 만큼"""
        x = np.abs(np.asarray(x, float))
        up, lo = self.eye['up'], self.eye['lo']
        x0, x1 = up[0][0], up[-1][0]
        X = clamp(x, x0, x1)
        t = (X - x0) / (x1 - x0)
        yu, yl = self.lids(X)
        h = yu - yl
        # 감긴 눈은 위 눈꺼풀이 아래 눈꺼풀을 살짝 덮어야 눈동자가 비치지 않는다
        if key == 'shut':
            a, b = yl + h * .06, yl + h * .16
        elif key == 'joy':
            # 눈웃음. 감은 금이 위로 둥글게 휜다
            a = mix(up[0][1] - .016, up[-1][1] - .014, t) + (.026 + .12 * h.max()) * np.sin(np.pi * clamp(t * .96 + .02)) ** .85
            b = a + .006
        elif key == 'angry':
            a, b = yu - h * (.44 * (1 - t) ** 1.2 + .08), yl + h * .08
        else:
            a, b = yu - h * (.06 + .30 * t ** 1.3), yl + h * .02
        hi = y >= (yu + yl) / 2
        d = np.where(hi, y - yu, yl - y)
        k = clamp(1 - np.maximum(d, 0) / np.where(hi, .105, .045)) ** 1.5
        k = k * smooth(.05, 0, x0 - x) * smooth(.06, 0, x - x1)
        return np.where(hi, a - yu, b - yl) * k

    def lidded(self, key, x, y, off=0.0):
        """key 모양일 때 (x, y) 겉면의 점이 옮겨 가는 거리. 감긴 눈꺼풀은 눈알 위로 조금 부푼다"""
        dy = self.lidmove(key, x, y)
        p0, _ = self.front(x, y, off)
        p1, n1 = self.front(x, y + dy, off)
        return p1 + n1 * self.puff(x, y, dy)[:, None] - p0

    def puff(self, x, y, dy):
        yu, yl = self.lids(clamp(np.abs(np.asarray(x, float)), self.eye['up'][0][0], self.eye['up'][-1][0]))
        return .010 * clamp(np.abs(dy) / .08) * np.where(np.asarray(y, float) >= (yu + yl) / 2, 1, .25)

    # ── 입 ──
    def lipy(self, s):
        """다문 입술 금의 높이. s 는 가운데 0, 입꼬리 1"""
        s = np.asarray(s, float)
        o = self.lip
        return o['y'] + o['lift'] * s ** 2 - o['bow'] * np.exp(-(s / .22) ** 2) + o['bow'] * .8 * np.exp(-((s - .42) / .24) ** 2)

    def lips(self, key, s):
        """key 모양일 때 입술 금의 (폭, 윗금, 아랫금)"""
        o = MOUTH[key]
        W = self.lip['w'] * o['w']
        k = self.lip['w'] / .046
        op = o.get('up', 0) + o.get('lo', 0) > 0
        q = np.sin(s * np.pi / 2) if op else s
        g = np.cos(np.minimum(s, 1) * np.pi / 2) ** o.get('e', 1.0) if op else 0 * s
        # 벌린 입에서는 다문 금의 잔 굽이가 펴진다
        y = (self.lip['y'] + self.lip['lift'] * q ** 2 if op else self.lipy(s)) + o['y'] + o.get('lift', 0) * q ** 2
        return W * q, y + o.get('up', 0) * k * g, y - o.get('lo', 0) * k * g

    def talk(self, key, x, y, low, z=None):
        """key 모양일 때 겉면의 (x, y) 가 옮겨 가는 거리. low 는 아랫입술 쪽"""
        x, y = np.asarray(x, float), np.asarray(y, float)
        sg = np.where(x < 0, -1.0, 1.0)
        x = np.abs(x)
        low = np.broadcast_to(np.asarray(low, bool), x.shape)
        o = MOUTH[key]
        w = self.lip['w']
        s = clamp(x / w)
        y0 = self.lipy(s)
        X, U, L = self.lips(key, s)
        tx, ty = X - w * s, np.where(low, L, U) - y0
        over = np.maximum(x - w, 0) / .085
        ru, rl = np.hypot(over, np.maximum(y - y0, 0) / .060), np.hypot(over, np.maximum(y0 - y, 0) / .108)
        f = lambda r: (1 - clamp(r)) ** 2 * (1 + 2 * clamp(r))
        k = f(np.where(low, rl, ru))
        # 턱은 통째로 내려가고 입꼬리는 그 절반만 따라간다
        jw = o.get('jaw', 0)
        jc = smooth(y0 + .055, y0 - .055, y)
        sd = smooth(.33, .13, x)
        J = np.where(low, mix(1.0, jc, s ** 3), mix(0.0, jc, s ** 3)) * sd
        Jl = np.where(low, mix(1.0, .5, s ** 3), mix(0.0, .5, s ** 3)) * smooth(.33, .13, w * s)
        if z is not None:
            J = J * smooth(.10, .25, z)
        dy = (ty + jw * Jl) * k
        dx = tx * k
        c = o.get('cheek', 0) * bump(x, .170, .062) * bump(y, .272, .052)
        # 살갗이 얼굴의 휜 겉을 따라 미끄러지게 한다. 코나 입술의 굴곡은 살갗과 함께 움직인다
        u, v = self.find(x, y)
        n = unit(self.at(u, v, self.N0))
        nz = np.maximum(n[:, 2], .40)
        dz = -n[:, 0] / nz * dx - n[:, 1] / nz * dy + o.get('push', 0) * k ** 1.5 - jw * J * .30 + c * .7
        return np.stack([dx * sg, dy - jw * J + c, dz], -1)

    def mesh(self, m, W, uv, mat, step=(.040, .085), keep=None, line=1.0, neck=True, hole=True, slot=0, nm=None, end=None, tail=16):
        """피부 그물. 얼굴 앞은 촘촘하고 머리카락에 가리는 뒤통수는 성기다"""
        from mathutils.geometry import delaunay_2d_cdt
        from mathutils import Vector
        fine = LOD[0] == 1
        step = tuple(x / LOD[0] ** .8 for x in step)
        su, sv = self.su / self.nu, self.sv
        dom = lambda u, v: np.stack([u * su, np.interp(v, np.arange(self.nv), sv)], -1)
        inv = lambda q: (q[:, 0] / su, np.interp(q[:, 1], sv, np.arange(self.nv)))
        L = self.loop(22 if fine else 9)
        holey = hole
        c = L.mean(0)
        loops = [L]
        # 눈을 감을 때 살갗이 곱게 늘어나도록 테두리를 따라 고리를 두른다
        for r in ((.014, .034, .062) if fine else (.035,)):
            t = np.roll(L, -1, 0) - np.roll(L, 1, 0)
            n = unit(np.stack([-t[:, 1], t[:, 0]], -1))
            n *= np.sign(((L - c) * n).sum(-1, keepdims=True))
            n = unit(n + np.roll(n, 1, 0) + np.roll(n, -1, 0) + np.roll(n, 2, 0) + np.roll(n, -2, 0))
            k = max(1, int(1 + r * 18))
            loops.append((L + n * r)[::k])
        pts, edges, hole = [], [], None
        for i, l in enumerate(loops):
            u, v = self.find(np.maximum(l[:, 0], .004), l[:, 1])
            q = dom(u, v)
            if i == 0:
                hole = q
            a = len(pts)
            pts += list(q)
            edges += [(a + k, a + (k + 1) % len(l)) for k in range(len(l))]
        # 입술 금과 그 둘레의 고리. 금을 따라 위아래를 가른다
        o = self.lip
        lip = None
        if fine and holey:
            s = np.sin(np.linspace(0, 1, 13) * np.pi / 2)
            l = np.stack([o['w'] * s, self.lipy(s)], -1)
            lip = dom(*self.find(l[:, 0], l[:, 1]))
            lip[0, 0] = 0
            a = len(pts)
            pts += list(lip)
            edges += [(a + k, a + k + 1) for k in range(len(l) - 1)]
            for r, n, h in ((.0055, 9, 3), (.0125, 8, 4), (.0230, 7, 5), (.0370, 6, 5)):
                t = np.linspace(0, 1, n)
                b = np.stack([o['w'] * t, self.lipy(t)], -1)
                g = np.linspace(np.pi / 2, -np.pi / 2, h + 2)[1:-1]
                q = np.concatenate([b + [0, r], b[-1] + np.stack([np.cos(g), np.sin(g)], -1) * r, b[::-1] - [0, r]])
                a = len(pts)
                pts += list(dom(*self.find(q[:, 0], q[:, 1])))
                edges += [(a + k, a + k + 1) for k in range(len(q) - 1)]
        else:
            l = np.array([(0, o['y']), (o['w'], o['y'])])
            pts += list(dom(*self.find(l[:, 0], l[:, 1])))
        # 콧날과 콧방울
        if fine:
            q = np.array([(x * (1 if y < .30 else .8), y) for y in (.214, .228, .242, .256, .268, .280, .294, .312, .336, .366, .402) for x in ((0, .010, .021, .034) if y < .33 else (0, .016))])
        else:
            q = np.array([(0, .225), (0, .250), (0, .274), (0, .300), (0, .35), (0, .42), (.030, .245)])
        pts += list(dom(*self.find(q[:, 0], q[:, 1])))
        # 턱 금에서 얼굴과 목을 나눈다
        jaw = None
        if nm is not None:
            jaw = self.jawline()
            t = np.linspace(0, 1, 34 if fine else 14)
            l = dom(np.interp(t, np.linspace(0, 1, len(jaw[0])), jaw[0]), np.interp(t, np.linspace(0, 1, len(jaw[0])), jaw[1]))
            a = len(pts)
            pts += list(l)
            edges += [(a + k, a + k + 1) for k in range(len(l) - 1)]
        fix = np.array(pts)
        # 바탕 점
        y = 0.0
        rows = []
        E = sv[-1] if end is None else float(np.interp(end * self.rv, np.arange(self.nv), sv))
        while y < E - (step[0] * .5 if end else 0):
            g = self.at(np.array([0.0]), np.array([np.interp(y, sv, np.arange(self.nv))]))[0]
            d = mix(step[1], step[0], smooth(.98, .80, g[1])) if g[1] > .05 else mix(step[0], step[1], .35)
            rows.append(y)
            y += d
        rows.append(E)
        base = []
        for k, y in enumerate(rows):
            if end and k == len(rows) - 1:
                # 끝 줄은 목을 이어 짜는 그물과 같은 자리에 점을 둔다
                base += [(q / tail * self.nu * su, y) for q in range(tail + 1)]
                continue
            vv = np.interp(y, sv, np.arange(self.nv))
            ring = self.at(np.linspace(0, self.nu, 60), np.full(60, vv))
            ln = np.linalg.norm(np.diff(ring, axis=0), axis=1).sum()
            n = max(4 if k else 1, int(round(ln / (rows[k] - rows[k - 1] if 0 < k < len(rows) - 1 else step[1]) * .82)))
            u = (np.arange(n + 1) + (.5 if k % 2 else 0)) / n
            u = np.r_[0, u[(u > .3 / n) & (u < 1 - .3 / n)], 1]
            base += [(q * self.nu * su, y) for q in u]
        base = np.array(base)
        near = np.linalg.norm(base[:, None] - fix[None], axis=-1).min(1)
        edge = (base[:, 0] < 1e-6) | (base[:, 0] > self.nu * su - 1e-6)
        base = base[(near > step[0] * .55) & ~((near < step[0] * .8) & ~edge & (near < .02))]
        q = np.concatenate([fix, base])
        co, _, fa, *_ = delaunay_2d_cdt([Vector(p) for p in q.tolist()], edges, [], 0, 1e-7)
        q = np.array([tuple(p) for p in co])
        T = np.array([f for f in fa])
        # 눈구멍 안의 세모를 버린다
        g = q[T].mean(1)
        ins = np.zeros(len(g), bool)
        for a, b in zip(hole, np.roll(hole, -1, 0)):
            x = (a[1] > g[:, 1]) != (b[1] > g[:, 1])
            ins ^= x & (g[:, 0] < (b[0] - a[0]) * (g[:, 1] - a[1]) / np.where(b[1] == a[1], 1e-12, b[1] - a[1]) + a[0])
        if holey:
            T = T[~ins]
        used = np.unique(T)
        re = -np.ones(len(q), int)
        re[used] = np.arange(len(used))
        T, q = re[T], q[used]
        low = None
        if lip is not None:
            # 입술 금 위의 점을 둘로 나누어 아래쪽 세모에는 아랫입술 점을 준다
            at = np.array([np.linalg.norm(q - p, axis=1).argmin() for p in lip[:-1]])
            assert np.linalg.norm(q[at] - lip[:-1], axis=1).max() < 1e-5
            g = q[T].mean(1)
            hit = np.isin(T, at).any(1) & (g[:, 1] > np.interp(g[:, 0], lip[:, 0], lip[:, 1]))
            re = np.arange(len(q))
            re[at] = len(q) + np.arange(len(at))
            T = T.copy()
            T[hit] = re[T[hit]]
            low = np.r_[np.zeros(len(q), bool), np.ones(len(at), bool)]
            seam = low.copy()
            seam[at] = True
            q = np.concatenate([q, q[at]])
        u, v = inv(q)
        P, N = self.at(u, v), unit(self.at(u, v, self.N))
        mid = (u < 1e-3) | (u > self.nu - 1e-3)
        P[mid, 0] = 0
        # 뒤통수는 매끄러운 타원체의 법선을 쓴다. 빛 경계가 물결치지 않는다
        bk = smooth(.02, -.16, P[:, 2]) * smooth(.24, .42, P[:, 1])
        Z = P[bk > .5]
        e = np.linalg.lstsq(np.c_[Z ** 2, Z[:, 1:]], np.ones(len(Z)), rcond=None)[0]
        N = unit(N * (1 - bk)[:, None] + unit(np.c_[2 * e[0] * P[:, 0], 2 * e[1] * P[:, 1] + e[3], 2 * e[2] * P[:, 2] + e[4]] * np.sign(e[0])) * bk[:, None])
        # 세모의 앞뒤를 맞춘다. 펼친 그물에서는 모두 한 방향이므로 먼저 한꺼번에 뒤집고, 접힌 세모를 편 뒤에 남은 것만 하나씩 뒤집는다
        turn = lambda T: (np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]) * N[T].mean(1)).sum(-1) < 0
        if turn(T).mean() > .5:
            T = T[:, ::-1].copy()
        nk = lambda T: np.interp(q[T].mean(1)[:, 1], sv, np.arange(self.nv)) > np.interp(q[T].mean(1)[:, 0] / su, *jaw)
        T = unfold(P, N, q, T, nk(T) if jaw is not None else np.zeros(len(T), bool))
        bad = turn(T)
        T[bad] = T[bad][:, ::-1]
        if keep is not None:
            k = keep(P)
            T = T[k[T].any(1)]
        # 눈꺼풀과 입이 움직이는 모양
        D = {}
        for name in (LIDS if fine else ('shut',)):
            dy = self.lidmove(name, P[:, 0], P[:, 1]) * smooth(.05, .14, P[:, 2])
            mv = np.abs(dy) > 1e-5
            d = np.zeros_like(P)
            if mv.any():
                p1, n1 = self.front(P[mv, 0], P[mv, 1] + dy[mv])
                d[mv] = p1 + n1 * (.010 * clamp(np.abs(dy[mv]) / .08))[:, None] - P[mv]
            D[name] = d
        if lip is not None:
            low = np.where(seam, low, P[:, 1] < self.lipy(clamp(P[:, 0] / o['w'])))
            for name in MOUTH:
                d = np.zeros_like(P)
                mv = (P[:, 2] > .06) & (P[:, 1] < .36) & (P[:, 1] > -.09)
                d[mv] = self.talk(name, P[mv, 0], P[mv, 1], low[mv], P[mv, 2])
                d[mid & ~seam, 0] = 0
                d[np.abs(d).max(1) < 1e-5] = 0
                D[name] = d
        mt, sh = np.full(len(P), float(mat)), np.ones(len(P))
        if jaw is not None:
            nk = nk(T)
            un = np.unique(T[nk])
            re = np.arange(len(P))
            re[un] = len(P) + np.arange(len(un))
            T = T.copy()
            T[nk] = re[T[nk]]
            P, N, mid = (np.concatenate([x, x[un]]) for x in (P, N, mid))
            D = {n: np.concatenate([d, d[un]]) for n, d in D.items()}
            mt = np.r_[mt, np.full(len(un), float(nm))]
            sh = np.r_[sh, under(P[-len(un):])]
        # 거울로 나머지 절반을 붙인다
        k = np.array([-1, 1, 1.0])
        oth = np.where(mid)[0]
        re = np.arange(len(P)) + len(P)
        re[oth] = oth
        P2 = np.concatenate([P, P * k])
        N[mid, 0] = 0
        N2 = np.concatenate([N, N * k])
        T2 = np.concatenate([T, re[T][:, ::-1]])
        used = np.unique(T2)
        re = -np.ones(len(P2), int)
        re[used] = np.arange(len(used))
        P2, N2, T2 = P2[used], unit(N2[used]), re[T2]
        mt, sh = np.r_[mt, mt][used], np.r_[sh, sh][used]
        ln = line(P2) if callable(line) else line
        if nm is not None:
            # 목은 뒤쪽에만 선을 둔다. 턱선은 얼굴 그림에 그려 두므로 턱 밑의 살은 그림 가장자리의 무늬 없는 자리를 쓴다
            y, z = P2[:, 1], P2[:, 2]
            ln = np.where(mt == nm, np.where(z < -.10, 1, smooth(.0, -.05, z) * smooth(-.10, -.16, y)), ln)
        Q = P2.copy()
        Q[mt == nm] = [-.432, .490, .05]
        m.add(P2, T2, uv(Q), W(P2), mt, N2, slot, line=ln, ao=sh, morph={n: np.concatenate([d, d * k])[used] for n, d in D.items()})
        return m

    # ── 금 ──
    def ribbon(self, m, q, wa, wb, off, uv, mat, W, k, morph=None, slot=0, nm=None, fold=()):
        """겉면에 붙인 가는 띠. q 는 (x, y) 길, wa 와 wb 는 길의 왼쪽과 오른쪽으로 벌어진 폭, morph 는 {이름: 길을 따라 옮기는 거리},
        fold 는 띠가 접혀 사라지는 모양의 이름"""
        q = np.asarray(q, float)
        n = len(q)
        if nm is None:
            t = np.gradient(q, axis=0)
            nm = unit(np.stack([-t[:, 1], t[:, 0]], -1))
        a, b = q + nm * np.broadcast_to(wa, (n,))[:, None], q - nm * np.broadcast_to(wb, (n,))[:, None]
        V = np.concatenate([self.front(p[:, 0], p[:, 1], off)[0] for p in (a, b)])
        i = np.arange(n - 1)
        T = np.concatenate([np.c_[i, i + n, i + 1], np.c_[i + 1, i + n, i + n + 1]])
        f = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])[:, 2]
        T[f < 0] = T[f < 0][:, ::-1]
        mo = {name: np.concatenate([d, d]) for name, d in (morph or {}).items()}
        for name in set(fold) & set(mo):
            mo[name] = mo[name] + np.tile(self.front(q[:, 0], q[:, 1], off)[0], (2, 1)) - V
        mo = {name: d * k for name, d in mo.items()}
        t = np.linspace(0, 1, n)
        return m.add(V * k, T, np.concatenate([uv(t, 0 * t), uv(t, 0 * t + 1)]), W(V), mat, np.tile([0, 0, 1.0], (2 * n, 1)), slot, line=0, flip=k[0] < 0, morph=mo)

    def ink(self, R, name):
        i = INK.index(name)
        return lambda u, v: R['ink']((i + .5) / len(INK) + 0 * np.asarray(u, float), np.asarray(v, float))

    def eyes(self, m, W, R, mats, rec=.026, lash=True, slots=(0, 0)):
        """눈알, 눈동자, 속눈썹, 쌍꺼풀, 눈썹. R 은 그림판 칸 {white, iris, lash, brow, rim, ink}"""
        from mathutils.geometry import delaunay_2d_cdt
        from mathutils import Vector
        e = self.eye
        fine = LOD[0] == 1
        lidn = LIDS if fine else ('shut',)
        nl = 18 if fine else 8
        L = self.loop(nl)
        c = L.mean(0)
        lo, hi = L.min(0) - .012, L.max(0) + .012
        for s in (1, -1):
            k = np.array([s, 1, 1.0])
            fl = s < 0
            # 흰자
            B = c + (L - c) * 1.10
            q = np.concatenate([B, c + (L - c) * .55, [c]])
            _, _, fa, *_ = delaunay_2d_cdt([Vector(p) for p in q.tolist()], [], [], 0, 1e-7)
            T = np.array([f for f in fa])
            P, N = self.front(q[:, 0], q[:, 1])
            # 코 쪽 흰자가 얼굴을 따라 앞으로 나오면 옆에서 볼 때 눈동자 앞에 흰 띠가 생긴다
            mid = self.front(e['iris'][0], e['iris'][1])[0][0, 2]

            def bowl(x, y):
                z = self.front(x, np.full(len(x), e['iris'][1]))[0][:, 2]
                return np.where(z > mid, mid + (z - mid) * .20, z) - rec + (y - e['iris'][1]) * .06
            P[:, 2] = bowl(q[:, 0], q[:, 1])
            f = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
            T[f[:, 2] < 0] = T[f[:, 2] < 0][:, ::-1]
            t = (q - lo) / (hi - lo)
            m.add(P * k, T, R['white'](t[:, 0], 1 - t[:, 1]), W(P), mats['white'], N * k, line=0, flip=fl)
            # 눈구멍의 옆벽
            P0, N0 = self.front(L[:, 0], L[:, 1])
            P1 = P0.copy()
            P1[:, 2] = bowl(L[:, 0], L[:, 1]) - .002
            n = len(L)
            i = np.arange(n)
            j = (i + 1) % n
            T = np.concatenate([np.c_[i, j, i + n], np.c_[j, j + n, i + n]])
            top = np.r_[np.ones(nl + 1), np.zeros(n - nl - 1)]
            mo = {name: np.tile(self.lidded(name, L[:, 0], L[:, 1] + np.where(top > 0, 1e-6, -1e-6)), (2, 1)) * k for name in lidn}
            V = np.concatenate([P0, P1])
            nn = np.concatenate([c[None] - L] * 2)
            nn = unit(np.c_[nn, np.full(len(nn), .05)])
            a, b = R['lash'](np.full(2 * n, .5), np.full(2 * n, .5)), R['rim'](np.full(2 * n, .5), np.full(2 * n, .5))
            uvw = np.where(np.r_[top, top][:, None] > 0, a, b)
            # 눈구석과 아래의 옆벽은 흰자와 이어진 듯 흰빛으로 둔다
            wl = np.isin(T % n, np.r_[np.arange(nl // 3 + 1), np.arange(nl, n)]).all(1) | (T % n >= nl).any(1)
            m.add(V * k, T[~wl], uvw, W(V), mats['rim'], nn * k, line=0, flip=fl, morph=mo)
            m.add(V * k, T[wl], R['white'](np.full(2 * n, .30), np.r_[np.full(n, .62), np.full(n, .56)]), W(V), mats['white'], nn * k, line=0, flip=fl, morph=mo)
            # 눈동자
            ix, iy, rx, ry = e['iris']
            K = 28 if fine else 12
            a = np.linspace(0, 2 * np.pi, K + 1)[:-1]
            rr = np.array([1.0, .62, .3])
            q = np.concatenate([np.stack([np.cos(a) * r, np.sin(a) * r], -1) for r in rr] + [[[0, 0]]])
            P, N = self.front(ix + q[:, 0] * rx, np.full(len(q), iy))
            P[:, 1] = iy + q[:, 1] * ry
            P[:, 2] += -rec * .55 - .006 * (1 - (q ** 2).sum(-1)) + (q[:, 1] * ry) * .06
            T = []
            for r in range(2):
                for i in range(K):
                    j = (i + 1) % K
                    T += [(r * K + i, r * K + j, (r + 1) * K + i), (r * K + j, (r + 1) * K + j, (r + 1) * K + i)]
            T += [(2 * K + i, 2 * K + (i + 1) % K, 3 * K) for i in range(K)]
            # 반짝임은 두 눈 모두 같은 쪽에 있어야 한다
            uv = R['iris'](.5 + q[:, 0] * s * .5, .5 - q[:, 1] * .5)
            # 놀라면 눈동자가 오그라든다
            m.add(P * k, np.array(T), uv, W(P), mats['iris'], np.tile([0, 0, 1.0], (len(P), 1)), line=0, flip=fl, morph={'shut': np.c_[-q[:, 0] * rx, -q[:, 1] * ry, 0 * q[:, 0]] * k})
            if not lash:
                continue
            self.lash(m, W, R, mats, slots, k, lidn)
            self.brow(m, W, R, mats, slots, k)
        return m

    def lash(self, m, W, R, mats, slots, k, lidn):
        """속눈썹 띠와 갈래, 쌍꺼풀, 아래 눈꺼풀 금"""
        e = self.eye
        fine = LOD[0] == 1
        fl = k[0] < 0
        up = np.array(e['up'])
        wing = e['wing']
        d = unit(up[-1] - up[-3])
        # 안쪽 끝은 눈구석을 지나 살짝 내려가고 바깥 끝은 꼬리로 뻗는다
        head = up[0] + np.array([-.006, -.006])
        r = np.array([d[1], -d[0]])
        tail = [up[-1] + np.array([.011, .003 + .003 * wing]), up[-1] + np.array([.024, .008 + .012 * wing]) * (.4 + .6 * wing)]
        path = np.concatenate([[head], up, tail])
        pa = Path(np.c_[path, 0 * path[:, 0]])
        t = np.linspace(0, 1, 31 if fine else 11)
        q, tn = pa(t)[:, :2], pa.tan(t)[:, :2]
        nm = unit(np.stack([-tn[:, 1], tn[:, 0]], -1))
        wd = Curve([(0, .02), (.06, .22), (.16, .58), (.34, .90), (.55, 1.0), (.74, 1.02), (.86, .90), (.94, .54), (1, .02)])(t) * e['lash']
        x1 = up[-1][0]
        # 눈꺼풀이 움직이면 띠도 새 금을 따라 휜다. 눈꼬리 밖의 살갗은 덜 움직인다
        hold = mix(.35, 1.0, smooth(1.0, .90, t))
        new = {}
        for name in lidn:
            y0 = np.where(q[:, 0] > x1, up[-1][1], q[:, 1]) + 1e-5
            dy = self.lidmove(name, np.minimum(q[:, 0], x1), y0) * hold
            # 감으면 꼬리도 아래로 눕는다
            if name in ('shut', 'joy'):
                dy = dy - smooth(.86, 1.0, t) * (.010 + .018 * wing) * (1.0 if name == 'shut' else .55)
            q1 = q + np.stack([0 * dy, dy], -1)
            t1 = unit(np.gradient(q1, axis=0))
            t1 = unit(t1 + np.roll(t1, 1, 0) * (t > t[0])[:, None] + np.roll(t1, -1, 0) * (t < t[-1])[:, None])
            new[name] = q1, t1, np.stack([-t1[:, 1], t1[:, 0]], -1), self.puff(np.minimum(q[:, 0], x1), y0, dy)
        rows, mv = [], {name: [] for name in lidn}
        for g, o in ((-.10, .004), (.30, .010), (1.0, .0030)):
            def edge(q, nm, th=1.0, pf=0.0):
                p = q + nm * (wd * g * th)[:, None]
                P, N = self.front(p[:, 0], p[:, 1], .0012)
                P[:, 2] += o * smooth(0, .12, t)
                return P + N * np.broadcast_to(pf, len(P))[:, None]
            P = edge(q, nm)
            rows.append((P, (g + .10) / 1.10))
            for name, (q1, _, n1, pf) in new.items():
                mv[name].append(edge(q1, n1, .82 if name in ('shut', 'joy') else 1.0, pf) - P)
        n = len(t)
        V = np.concatenate([a for a, _ in rows])
        uv = np.concatenate([R['lash'](t, np.full(n, .95 - .90 * g)) for _, g in rows])
        T = []
        for a in range(2):
            i = np.arange(n - 1) + a * n
            T += [np.c_[i, i + 1, i + n], np.c_[i + 1, i + n + 1, i + n]]
        m.add(V * k, np.concatenate(T), uv, W(V), mats['lash'], np.tile([0, 0, 1.0], (len(V), 1)), slots[0], line=0, flip=fl, morph={a: np.concatenate(b) * k for a, b in mv.items()})
        ln = lambda u, v: R['lash'](.55 + 0 * u, .45 + 0 * v)
        if fine:
            # 바깥쪽으로 뻗친 갈래
            for i in range(int(e['spikes'])):
                at, size, ang = ((.835, 1.0, .74), (.68, .92, .96), (.55, .60, 1.10))[i]
                j = int(round(at * (n - 1)))
                o = q[j] + nm[j] * wd[j] * .62
                dr = unit(tn[j] * np.cos(ang) + nm[j] * np.sin(ang))
                sd = np.array([dr[1], -dr[0]])
                h = np.linspace(0, 1, 5)
                size *= .034 * (e['lash'] / .024) * (.60 + .40 * wing)
                g = o + dr * (h * size)[:, None] - sd * (h ** 2 * size * .22)[:, None]
                # 털이 아니라 세모난 깃으로 빚는다
                w = .0125 * (1 - h) ** 1.05 * (e['lash'] / .024) * (1 - .28 * (i > 0)) + .0002
                # 눈을 감으면 갈래가 아래로 눕는다
                mo = {}
                for name, (q1, t1, n1, pf) in new.items():
                    dn = -1 if name == 'shut' else 1
                    d1 = unit(t1[j] * np.cos(ang) + n1[j] * np.sin(ang) * dn)
                    s1 = np.array([d1[1], -d1[0]]) * dn
                    g1 = q1[j] + n1[j] * wd[j] * (.62 if dn > 0 else .05) + d1 * (h * size)[:, None] - s1 * (h ** 2 * size * .22)[:, None]
                    A, B = self.front(g[:, 0], g[:, 1], .0062)[0], self.front(g1[:, 0], g1[:, 1], .0062)
                    mo[name] = B[0] + B[1] * pf[j] - A
                self.ribbon(m, g, w, w, .0062, ln, mats['lash'], W, k, mo)
        if LOD[0] < .4:
            return
        U = Path(np.c_[up, 0 * up[:, 0]])
        # 쌍꺼풀
        if e['fold']:
            # 눈구석 위에 비스듬히 그은 짧은 금
            a = np.linspace(.02, .27, 9 if fine else 4)
            g = U(a)[:, :2]
            tg = U.tan(a)[:, :2]
            nn = unit(np.stack([-tg[:, 1], tg[:, 0]], -1) * [.35, 1])
            g = g + nn * (np.interp(a, t, wd) * .9 + np.linspace(.0135, .0225, len(a)))[:, None]
            w = Curve([(0, .0010), (.25, .0030), (.6, .0022), (1, .0002)])(np.linspace(0, 1, len(a))) * e['fold']
            self.ribbon(m, g, w, w, .0024, self.ink(R, 'crease'), mats['lash'], W, k, {x: self.lidded(x, g[:, 0], g[:, 1], .0024) for x in lidn})
        elif e['crease'] > 0:
            a = np.linspace(.08, .93, 19 if fine else 7)
            g = U(a)[:, :2]
            tg = U.tan(a)[:, :2]
            nn = unit(np.stack([-tg[:, 1], tg[:, 0]], -1))
            g = g + nn * (np.interp(a, t, wd) * .98 + Curve([(0, .006), (.3, .0115), (.7, .0135), (1, .010)])(a))[:, None]
            w = Curve([(0, .0002), (.18, .0014), (.55, .0020), (.85, .0014), (1, .0002)])(np.linspace(0, 1, len(a))) * e['crease'] * (1 if fine else 1.3)
            self.ribbon(m, g, w, w, .0024, self.ink(R, 'crease'), mats['lash'], W, k, {x: self.lidded(x, g[:, 0], g[:, 1], .0024) for x in lidn})
        # 아래 눈꺼풀. 바깥쪽 절반에만 금이 있다
        lo = np.array(e['lo'])
        Lp = Path(np.c_[lo, 0 * lo[:, 0]])
        if e['lid'] > 0:
            a = np.linspace(.42, 1.0, 14 if fine else 6)
            g = Lp(a)[:, :2] - [0, .0010]
            w = Curve([(0, .0002), (.35, .0016), (.72, .0042), (1, .0088)])(np.linspace(0, 1, len(a))) * e['lid']
            self.ribbon(m, g, w * .3, w, .0026, self.ink(R, 'lid'), mats['lash'], W, k, {x: self.lidded(x, g[:, 0], g[:, 1] - 1e-5, .0026) for x in lidn}, fold=('shut', 'joy'))
            if fine:
                for i in range(int(e['lower'])):
                    at, size = ((.74, .0130), (.88, .0150), (.61, .0100))[i]
                    p, tg = Lp(np.array([at]))[0, :2], Lp.tan(np.array([at]))[0, :2]
                    dn = np.array([tg[1], -tg[0]])
                    dr = unit(dn + tg * .55)
                    h = np.linspace(0, 1, 4)
                    g = p + dr * (h * size)[:, None]
                    w = .0026 * (1 - h) + .0001
                    self.ribbon(m, g, w, w, .0030, self.ink(R, 'lid'), mats['lash'], W, k, {x: self.front(np.full(4, p[0]), np.full(4, p[1]), .003)[0] + self.lidded(x, p[:1], p[1:] - 1e-5, .003) - self.front(g[:, 0], g[:, 1], .003)[0] if x in ('shut', 'joy') else np.tile(self.lidded(x, p[:1], p[1:] - 1e-5, .003), (4, 1)) for x in lidn}, fold=('shut', 'joy'))

    def brow(self, m, W, R, mats, slots, k):
        """눈썹. 올리고, 찌푸리고, 처지는 모양을 갖는다"""
        e = self.eye
        fine = LOD[0] == 1
        n = 19 if fine else 9
        b = Path(np.c_[np.array(e['brow']), np.zeros(len(e['brow']))])
        t = np.linspace(0, 1, n) ** 1.1
        q, tn = b(t)[:, :2], b.tan(t)[:, :2]
        nm = np.stack([-tn[:, 1], tn[:, 0]], -1)
        soft = Curve([(0, .10), (.07, .52), (.20, .92), (.38, 1.0), (.66, .74), (.88, .34), (1, .02)])(t)
        hard = Curve([(0, .42), (.05, .82), (.16, 1.0), (.36, .98), (.66, .70), (.88, .34), (1, .02)])(t)
        w = mix(soft, hard, e['blunt']) * e['brow_w']
        mo = {}
        if fine:
            z = 0 * t
            f = {
                'raise': np.stack([z, .022 + .007 * np.sin(np.pi * t), z], -1),
                'angry': np.stack([-.010 * (1 - t), mix(-.024, .008, smooth(0, .9, t)), z], -1),
                'sad': np.stack([.002 * (1 - t), mix(.022, -.013, t), z], -1),
            }
            for name, d in f.items():
                a, _ = self.front(q[:, 0], q[:, 1], .006)
                c, _ = self.front(q[:, 0] + d[:, 0], q[:, 1] + d[:, 1], .006)
                mo[name] = c - a
        # 눈썹 결을 따라 위쪽이 조금 더 도톰하다
        self.ribbon(m, q, w * .5, w * .5, .006, lambda u, v: R['brow'](u, .05 + .90 * v), mats['brow'], W, k, mo, slots[1], nm=nm)

    def mouth(self, m, W, R, mats):
        """입술 금, 입안, 이, 혀"""
        o = self.lip
        fine = LOD[0] == 1
        w, ym = o['w'], o['y']
        names = tuple(MOUTH) if fine else ()
        s = np.sin(np.linspace(0, 1, 13 if fine else 5) * np.pi / 2)
        x, y = w * s, self.lipy(s)
        thick = o['line']
        far = 1.0 if LOD[0] > .4 else 1.5
        # 입꼬리 밖으로 살짝 더 그은 끝
        q = np.concatenate([np.stack([x, y], -1), [[w + .0042, y[-1] + .0010 + o['lift'] * .6]]])
        n = len(q)
        nm = np.tile([0, 1.0], (n, 1))
        a = np.r_[s, 1.12]
        # 가운데는 옅고 입꼬리로 갈수록 또렷하다
        wu = Curve([(0, .0012), (.35, .0016), (.80, .0026), (1.0, .0022), (1.12, .0001)])(a) * thick * far
        wl = Curve([(0, .0008), (.35, .0010), (.80, .0018), (1.0, .0014), (1.12, .0001)])(a) * thick * far
        for sd in (1, -1):
            k = np.array([sd, 1, 1.0])
            for low, wa, wb in ((False, wu, 0 * wu), (True, 0 * wl, wl)):
                mo = {}
                for name in names:
                    d = self.talk(name, x, y, low)
                    mo[name] = np.concatenate([d, d[-1:]])
                self.ribbon(m, q, wa, wb, .0014, self.ink(R, 'mouth'), mats['lash'], W, k, mo, nm=nm)
            if not fine:
                continue
            # 입술 안쪽 벽
            P0, _ = self.front(x, y)
            for low in (False, True):
                P1 = P0 + [0, -.0012 if low else .0012, -.016]
                V = np.concatenate([P0, P1])
                i, c = np.arange(len(x) - 1), len(x)
                T = np.concatenate([np.c_[i, i + 1, i + c], np.c_[i + 1, i + c + 1, i + c]])
                N = np.tile(unit(np.array([0, 1.0 if low else -1.0, .3])), (2 * c, 1))
                f = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
                bad = (f * N[T[:, 0]]).sum(1) < 0
                T[bad] = T[bad][:, ::-1]
                mo = {name: np.tile(self.talk(name, x, y, low), (2, 1)) * k for name in names}
                u = np.r_[0 * x, 0 * x + 1]
                m.add(V * k, T, self.ink(R, 'lip')(u, u), W(V), mats['lash'], N * k, line=0, flip=sd < 0, morph=mo)
        # 아랫입술 밑의 짧은 그늘
        if LOD[0] > .4 and o.get('under', 1.0) > 0:
            h = np.linspace(-1, 1, 9 if fine else 5)
            g = np.stack([.0150 * h * w / .046, np.full(len(h), ym - .0465) + .0015 * h ** 2], -1)
            ww = .0017 * (1 - h ** 2) ** .7 * o.get('under', 1.0)
            self.ribbon(m, g, ww, ww, .0016, self.ink(R, 'under'), mats['lash'], W, np.ones(3), {name: self.talk(name, g[:, 0], g[:, 1], True) for name in names})
        if not fine:
            return m
        # 입안은 다문 입술 뒤에 숨어 있다가 벌어진 틈으로 보인다
        # 턱은 입술보다 물러나 있으므로 제 높이의 살갗보다 늘 안쪽에 둔다
        def face(x, y):
            x, y = np.broadcast_arrays(np.abs(np.asarray(x, float)), np.asarray(y, float))
            t = np.linspace(0, 1, 6)[:, None]
            yy = ym + np.minimum(y.ravel() - ym, 0) * t
            z = self.front(np.tile(x.ravel(), 6), yy.ravel())[0][:, 2].reshape(6, -1).min(0)
            return z.reshape(x.shape)
        K = w / .046
        one = np.ones(3)

        def patch(X, Y, Z, name, T0, V01, move):
            V = np.stack([X, Y, Z], -1)
            a, b = X.shape
            i, j = np.meshgrid(np.arange(a - 1), np.arange(b - 1), indexing='ij')
            i = (i * b + j).ravel()
            T = np.concatenate([np.c_[i, i + b, i + 1], np.c_[i + b, i + b + 1, i + 1]])
            V = V.reshape(-1, 3)
            f = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])[:, 2]
            T[f < 0] = T[f < 0][:, ::-1]
            mo = {}
            for nme in names:
                d = move(MOUTH[nme], V)
                if np.abs(d).max() > 0:
                    mo[nme] = np.broadcast_to(d, V.shape)
            m.add(V, T, self.ink(R, name)(0 * V[:, 0], V01.reshape(-1)), W(V), mats['white'], np.tile([0, 0, 1.0], (len(V), 1)), line=0, morph=mo)

        # 아랫니와 혀는 올라오면서 앞으로 나온다
        rise = lambda key: lambda o, V: np.stack([0 * V[:, 0], np.full(len(V), o.get(key, 0.0) * K), np.full(len(V), max(o.get(key, 0.0), 0) * K * (.0 if key == 'tu' else .45))], -1)
        # 입천장에서 혀 밑까지 오목한 벽
        U, V = np.meshgrid(np.linspace(-1, 1, 11), np.linspace(0, 1, 8), indexing='ij')
        Y = ym + mix(.034, -.094, V) * K
        # 아래로 갈수록 좁아야 갸름한 턱 밖으로 비어져 나오지 않는다
        X = U * (.084 - .044 * V ** 1.3) * K
        patch(X, Y, face(X, Y) - .019 - .020 * V ** 2 - .036 * (1 - U ** 2) * np.sin(np.pi * clamp(V * .9 + .06)) ** .7, 'cave', None, V, lambda o, V: 0 * V)
        # 윗니와 아랫니
        for key, y0, y1, zz in (('tu', .030, -.0070, .0165), ('tl', -.030, -.072, .0185)):
            U, V = np.meshgrid(np.linspace(-1, 1, 13), np.linspace(0, 1, 3), indexing='ij')
            X = U * (.082 if key == 'tu' else .048) * K
            # 윗니는 입술을 따라 입꼬리로 갈수록 가늘어진다
            Y = ym + (mix(y0, y1, V) + np.where(V > .9, .0230, 0) * U ** 2 * (1 if key == 'tu' else 0) - np.where(V < .1, .0030, 0) * U ** 2 * (1 if key == 'tl' else 0)) * K
            patch(X, Y, face(X, Y) - zz - .008 * U ** 2, 'teeth', None, V if key == 'tu' else .75 - .5 * V, rise(key))
        # 혀
        U, V = np.meshgrid(np.linspace(-1, 1, 11), np.linspace(0, 1, 5), indexing='ij')
        X = U * (.040 - .016 * V) * K
        Y = ym + mix(-.046 - .020 * np.abs(U) ** 2.4, -.086, V) * K
        patch(X, Y, face(X, Y) - .0225 - .018 * V - .006 * U ** 2 + .003 * np.sin(np.pi * V), 'tongue', None, V, rise('tg'))
        return m

    def spots(self, m, W, R, mats, pts):
        """점과 주근깨. pts 는 (x, y, 반지름[, 빛깔])"""
        if LOD[0] < .4:
            return m
        for p in pts:
            x, y, r = p[:3]
            a = np.linspace(0, 2 * np.pi, 8 if LOD[0] == 1 else 6)[:-1]
            q = np.concatenate([[[x, y]], np.stack([x + np.cos(a) * r, y + np.sin(a) * r * .9], -1)])
            V, N = self.front(q[:, 0], q[:, 1], .0016)
            n = len(a)
            T = np.array([(0, 1 + i, 1 + (i + 1) % n) for i in range(n)])
            mo = {}
            if LOD[0] == 1:
                for name in MOUTH:
                    d = self.talk(name, [x], [y], y < self.lip['y'], V[:1, 2])
                    if np.abs(d).max() > 1e-5:
                        mo[name] = np.tile(d, (len(q), 1))
            m.add(V, T, self.ink(R, p[3] if len(p) > 3 else 'spot')(0 * q[:, 0] + .5, 0 * q[:, 0] + .5), W(V), mats['lash'], np.tile([0, 0, 1.0], (len(q), 1)), line=0, morph=mo)
        return m

    def ears(self, m, W, uv, mat, tris=420, size=1.0, tilt=0.0, slot=0, y=.402):
        """귀. 거리장으로 빚어 귓바퀴의 홈까지 살린다"""
        import bl
        from base import rotx, roty, rotz
        c = np.array([self.G[..., 0][np.abs(self.G[..., 1] - y - .003) < .012].max() + .013, y + .003, -.045])
        R = roty(-.38 + tilt) @ rotz(-.10) @ rotx(-.16)
        z = size

        def f(p):
            q = (p - c) @ R / z
            o = sdf.egg(q, (0, .020, 0), (.030, .105, .062))
            o = sdf.smin(o, sdf.egg(q, (-.006, -.070, .010), (.022, .045, .034)), .03)
            i = sdf.egg(q, (.034, .022, .008), (.030, .080, .042))
            o = sdf.smax(o, -i, .014)
            i2 = sdf.egg(q, (.012, -.004, .030), (.016, .034, .022))
            o = sdf.smin(o, i2, .012)
            return o * z

        tris = int(tris * LOD[0])
        V, T = sdf.nets(f, c - .15 * z, c + .15 * z, .0062)
        P, T = bl.thin(V, T, tris)
        P, N = sdf.snap(f, P)
        a = .78 + .22 * smooth(-.012, .012, f(P + N * .02) - .012)
        for s in (1, -1):
            k = np.array([s, 1, 1.0])
            m.add(P * k, T, uv(P * k), W(P), mat, N * k, slot, flip=s < 0, ao=a, line=.8)
        return m
