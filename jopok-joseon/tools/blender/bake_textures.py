"""
재질 타일 텍스처 굽기 (블렌더 4.5, Cycles).
자갈·풀잎·기와·이엉·돌담 등을 실제 형상으로 만들고 바로 위에서 내려다본
  <이름>_col.png (색 비율) · <이름>_nrm.png (법선 xy + 틈새 그늘) 를 굽습니다.
모든 타일은 가장자리가 이어지도록 경계에 걸친 것을 반대편에도 복제합니다.

  blender-launcher --background --factory-startup --python tools/blender/bake_textures.py -- <출력 폴더> [이름,이름...]
"""
import bpy, addon_utils, json, math, os, sys, time, traceback
import numpy as np

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = argv[0]
ONLY = argv[1].split(',') if len(argv) > 1 else None
RES = 512
os.makedirs(OUT, exist_ok=True)
LOG = open(os.path.join(OUT, 'bake.log'), 'w', encoding='utf8')


def log(*a):
    LOG.write(' '.join(str(x) for x in a) + '\n')
    LOG.flush()


# ───────────── 이음매 없는 잡음 (주파수 공간에서 거름) ─────────────
def noise(rng, n=512, beta=2.0, lo=1, hi=200, ax=1.0, ay=1.0):
    """1/f^beta 잡음, 평균 0·표준편차 1. ax, ay > 1 이면 그 방향으로 늘어남"""
    f = np.fft.fft2(rng.standard_normal((n, n)))
    ky = np.fft.fftfreq(n) * n * ay
    kx = np.fft.fftfreq(n) * n * ax
    k = np.hypot(*np.meshgrid(kx, ky))
    amp = np.where((k >= lo) & (k <= hi), np.maximum(k, 1e-6) ** (-beta / 2), 0)
    r = np.real(np.fft.ifft2(f * amp))
    return (r - r.mean()) / (r.std() + 1e-9)


def voronoi(rng, n, pts, sx=1.0, sy=1.0):
    """이음매 없는 보로노이: (가장 가까운 거리, 둘째 거리, 칸 번호)"""
    p = rng.random((pts, 2))
    g = (np.arange(n) + 0.5) / n
    X, Y = np.meshgrid(g, g)
    d1 = np.full((n, n), 9.0)
    d2 = np.full((n, n), 9.0)
    ids = np.zeros((n, n), int)
    for i, (px, py) in enumerate(p):
        dx = np.abs(X - px)
        dy = np.abs(Y - py)
        dx = np.minimum(dx, 1 - dx) * sx
        dy = np.minimum(dy, 1 - dy) * sy
        d = np.hypot(dx, dy)
        near = d < d1
        d2 = np.where(near, d1, np.minimum(d2, d))
        ids = np.where(near, i, ids)
        d1 = np.where(near, d, d1)
    return d1, d2, ids


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ───────────── 형상 모으기 ─────────────
class Soup:
    """정점·면·정점 색을 모아 메쉬 하나로 (타일 크기 S, 경계 복제)"""

    def __init__(self, S):
        self.S = S
        self.v, self.f, self.c = [], [], []
        self.n = 0

    def add(self, v, f, c, wrap=True):
        v = np.asarray(v, float)
        f = np.asarray(f, int)
        c = np.broadcast_to(np.asarray(c, float), (len(v), 3))
        S = self.S
        offs = [(0, 0)]
        if wrap:
            x0, y0 = v[:, 0].min(), v[:, 1].min()
            x1, y1 = v[:, 0].max(), v[:, 1].max()
            xs = [0] + ([S] if x0 < 0.06 * S else []) + ([-S] if x1 > 0.94 * S else [])
            ys = [0] + ([S] if y0 < 0.06 * S else []) + ([-S] if y1 > 0.94 * S else [])
            offs = [(a, b) for a in xs for b in ys]
        for ox, oy in offs:
            self.v.append(v + np.array([ox, oy, 0]))
            self.f.append(f + self.n)
            self.c.append(c)
            self.n += len(v)

    def height(self, h, c):
        """격자 높이장 (n×n, 행=y). 경계 밖까지 조금 넓힘"""
        n = h.shape[0]
        S = self.S
        pad = 8
        idx = np.arange(-pad, n + pad + 1)
        xs = (idx + 0.5) / n * S
        X, Y = np.meshgrid(xs, xs)
        H = h[np.ix_(idx % n, idx % n)]
        C = c[np.ix_(idx % n, idx % n)]
        m = len(idx)
        v = np.stack([X.ravel(), Y.ravel(), H.ravel()], 1)
        a = (np.arange(m - 1)[:, None] * m + np.arange(m - 1)[None, :]).ravel()
        f = np.stack([a, a + 1, a + m + 1, a + m], 1)
        self.add(v, f, C.reshape(-1, 3), wrap=False)

    def build(self, smooth_shade=True):
        quads = [f for f in self.f]
        verts = np.concatenate(self.v)
        cols = np.concatenate(self.c)
        me = bpy.data.meshes.new('soup')
        me.vertices.add(len(verts))
        me.vertices.foreach_set('co', verts.astype(np.float32).ravel())
        sizes = np.concatenate([np.full(len(f), f.shape[1]) for f in quads])
        loops = np.concatenate([f.ravel() for f in quads])
        me.loops.add(len(loops))
        me.loops.foreach_set('vertex_index', loops.astype(np.int32))
        me.polygons.add(len(sizes))
        starts = np.concatenate([[0], np.cumsum(sizes)[:-1]])
        me.polygons.foreach_set('loop_start', starts.astype(np.int32))
        me.polygons.foreach_set('use_smooth', np.full(len(sizes), smooth_shade))
        at = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
        at.data.foreach_set('color', np.concatenate([cols, np.ones((len(cols), 1))], 1).astype(np.float32).ravel())
        me.update(calc_edges=True)
        me.validate()
        ob = bpy.data.objects.new('soup', me)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def ico(sub=2):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=sub, radius=1)
    o = bpy.context.object
    v = np.array([p.co[:] for p in o.data.vertices])
    f = np.array([p.vertices[:] for p in o.data.polygons])
    bpy.data.objects.remove(o, do_unlink=True)
    return v, f


def rot_z(v, a):
    c, s = math.cos(a), math.sin(a)
    return v @ np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]])


def grey(k, warm=0.0):
    return np.array([k * (1 + warm), k, k * (1 - warm)])


def stone(rng, IV, IF, x, y, z, r, flat, col, bump=0.16):
    """모난 조약돌: 구를 몇 개의 평면으로 깎고 울퉁불퉁하게"""
    v = IV.copy()
    for _ in range(7):
        n = rng.standard_normal(3)
        n /= np.linalg.norm(n)
        d = v @ n
        lim = 0.62 + rng.random() * 0.3
        v -= np.outer(np.maximum(d - lim, 0), n) * 0.9
    v *= 1 + bump * (np.sin(v @ rng.standard_normal(3) * 3 + rng.random() * 6)[:, None]) * 0.4
    v = v * np.array([r * (0.8 + rng.random() * 0.5), r * (0.7 + rng.random() * 0.4), r * flat])
    v = rot_z(v, rng.random() * 6.283)
    return v + np.array([x, y, z]), IF, col


# ───────────── 재질별 형상 ─────────────
def m_soil(rng):
    S = 2.5
    s = Soup(S)
    big, mid, fine = noise(rng, beta=3.0, hi=12), noise(rng, beta=2.0, lo=4, hi=60), noise(rng, beta=1.0, lo=30, hi=230)
    h = big * 0.010 + mid * 0.0055 + fine * 0.0016
    k = 1 + big * 0.055 + mid * 0.045 + fine * 0.05
    c = np.stack([k * 1.01, k, k * (0.98 - big * 0.012)], 2)
    s.height(h, c)
    IV, IF = ico(2)
    for i in range(620):
        r = 0.006 + 0.026 * rng.random() ** 4
        x, y = rng.random(2) * S
        hz = h[int(y / S * 512) % 512, int(x / S * 512) % 512]
        s.add(*stone(rng, IV, IF, x, y, hz + r * 0.12, r, 0.6, grey(0.8 + rng.random() * 0.55, 0.03 * rng.standard_normal())))
    # 지푸라기·잔가지
    for i in range(70):
        x, y = rng.random(2) * S
        L, a, w = 0.03 + rng.random() * 0.07, rng.random() * 6.283, 0.0016
        q = rot_z(np.array([[-L, -w, 0], [L, -w, 0], [L, w, 0], [-L, w, 0]], float), a)
        hz = h[int(y / S * 512) % 512, int(x / S * 512) % 512]
        s.add(q + np.array([x, y, hz + 0.006]), [[0, 1, 2, 3]], grey(1.25 + rng.random() * 0.3, 0.1))
    return s


def blade_mesh(rng, x, y, a, L, w, lean, c0, c1, seg=3):
    t = np.linspace(0, 1, seg + 1)
    along = t * L * math.sin(lean) * (0.4 + 0.6 * t)
    up = L * math.cos(lean) * (t - 0.42 * t * t * math.sin(lean))
    ww = w * (1 - t ** 1.6 * 0.92)
    v = np.concatenate([np.stack([along, -ww, up], 1), np.stack([along, ww, up], 1)])
    v = rot_z(v, a) + np.array([x, y, 0])
    f = [[i, i + 1, i + seg + 2, i + seg + 1] for i in range(seg)]
    col = np.concatenate([c0 + (c1 - c0) * t[:, None]] * 2)
    return v, f, col


def m_grass(rng):
    S = 1.6
    s = Soup(S)
    big, mid = noise(rng, beta=3, hi=8), noise(rng, beta=2, lo=4, hi=80)
    h = mid * 0.004
    k = 0.42 + mid * 0.06
    s.height(h, np.stack([k * 1.25, k, k * 0.8], 2))
    for i in range(15000):
        x, y = rng.random(2) * S
        d = big[int(y / S * 512) % 512, int(x / S * 512) % 512]
        dry = rng.random() < 0.09
        k = 0.95 + 0.13 * d + 0.2 * rng.standard_normal() * 0.6
        tip = np.array([1.5, 1.32, 1.05]) * k if dry else np.array([1.05 + 0.08 * d, 1.22, 0.86]) * k
        s.add(*blade_mesh(rng, x, y, rng.random() * 6.283, 0.05 + rng.random() * 0.07, 0.0016 + rng.random() * 0.002, 0.55 + rng.random() * 0.8, tip * 0.42, tip))
    # 토끼풀 무리
    for _ in range(26):
        cx, cy = rng.random(2) * S
        for _ in range(26):
            a, d = rng.random() * 6.283, abs(rng.standard_normal()) * 0.05
            r = 0.0065 + rng.random() * 0.004
            x, y, z = cx + math.cos(a) * d, cy + math.sin(a) * d, 0.045 + rng.random() * 0.018
            col = np.array([0.85, 1.12, 0.74]) * (0.8 + rng.random() * 0.4)
            for q in range(3):
                b = a + q * 2.094
                t = np.linspace(0, 6.283, 8)[:-1]
                v = np.stack([x + math.cos(b) * r * 0.8 + np.cos(t) * r * 0.8, y + math.sin(b) * r * 0.8 + np.sin(t) * r * 0.8, np.full(7, z) + np.cos(t - b) * 0.002], 1)
                s.add(v, [list(range(7))], col)
    return s


def m_gravel(rng):
    S = 1.6
    s = Soup(S)
    mid, fine = noise(rng, beta=2, lo=3, hi=60), noise(rng, beta=0.8, lo=30, hi=240)
    k = 0.82 + mid * 0.05 + fine * 0.06
    s.height(mid * 0.004 + fine * 0.0012, np.stack([k * 1.03, k, k * 0.95], 2))
    IV, IF = ico(2)
    for i in range(1500):
        r = 0.009 + 0.034 * rng.random() ** 2.6
        x, y = rng.random(2) * S
        s.add(*stone(rng, IV, IF, x, y, r * 0.2, r, 0.55, grey(0.72 + rng.random() * 0.62, 0.02 + 0.018 * rng.standard_normal()), 0.08))
    return s


def m_rock(rng):
    S = 4.0
    s = Soup(S)
    n = RES
    ridg = lambda a: 1 - np.abs(np.tanh(a))
    b1, b2, b3 = noise(rng, beta=3, hi=6), noise(rng, beta=2.4, lo=3, hi=40, ay=0.6), noise(rng, beta=1.4, lo=12, hi=220)
    d1, d2, ids = voronoi(rng, n, 26, 1.0, 1.5)
    warp = d2 - d1 + noise(rng, beta=2, lo=5, hi=60) * 0.012
    crack = 1 - smooth(0.0, 0.03, warp)
    step = rng.random(26)[ids]
    h = b1 * 0.05 + ridg(b2) * 0.09 + b3 * 0.010 + step * 0.10 - crack * 0.09
    k = 0.96 + b1 * 0.05 + b2 * 0.05 + b3 * 0.06 + (step - 0.5) * 0.16 - crack * 0.42
    lichen = smooth(0.9, 1.7, noise(rng, beta=2.2, lo=4, hi=90))
    c = np.stack([k * (1.02 - lichen * 0.04), k * (1 + lichen * 0.12), k * (0.98 - lichen * 0.12)], 2)
    s.height(h, np.clip(c, 0.2, 2))
    return s


def m_wood(rng):
    S = 1.0
    s = Soup(S)
    n = RES
    # 결은 y(길이) 방향. x 를 구불거리게 하고 나이테 줄무늬를 얹음
    g = (np.arange(n) + 0.5) / n
    X, Y = np.meshgrid(g, g)
    warp = noise(rng, beta=3, lo=1, hi=8, ay=5) * 0.03
    ring = np.sin((X + warp) * 2 * math.pi * 14 + noise(rng, beta=2.5, lo=1, hi=20, ay=8) * 1.3)
    fib = noise(rng, beta=0.7, lo=20, hi=250, ay=26)
    fib2 = noise(rng, beta=1.4, lo=4, hi=120, ay=14)
    h = ring * 0.0011 + fib2 * 0.0014 + fib * 0.0006
    k = 1 + ring * 0.075 + fib2 * 0.085 + fib * 0.05
    chk = smooth(1.75, 2.5, noise(rng, beta=1.6, lo=6, hi=90, ay=18))
    h -= chk * 0.006
    k -= chk * 0.5
    for _ in range(1):
        px, py = rng.random(2)
        dx, dy = X - px, Y - py
        dx -= np.round(dx)
        dy -= np.round(dy)
        d = np.hypot(dx, dy * 0.6)
        w = np.exp(-(d / 0.028) ** 2)
        k = k * (1 - 0.26 * w) + np.sin(d * 420) * 0.09 * np.exp(-(d / 0.06) ** 2)
        h -= w * 0.002
    k = np.clip(k, 0.3, 1.7)
    s.height(h, np.stack([k * 1.02, k, k * (0.93 + 0.06 * k)], 2))
    return s


def m_plaster(rng):
    S = 2.0
    s = Soup(S)
    a, b, c3 = noise(rng, beta=3, hi=10), noise(rng, beta=2, lo=4, hi=80, ax=0.6), noise(rng, beta=0.6, lo=50, hi=250)
    d1, d2, _ = voronoi(rng, RES, 18)
    e = d2 - d1 + noise(rng, beta=2, lo=6, hi=80) * 0.02
    crack = (1 - smooth(0.0, 0.006, np.abs(e))) * smooth(0.2, 0.9, noise(rng, beta=3, hi=5))
    stain = smooth(0.4, 1.8, noise(rng, beta=2.6, lo=1, hi=40, ay=4))
    k = 1 + a * 0.025 + b * 0.022 + c3 * 0.018 - crack * 0.3 - stain * 0.08
    s.height(a * 0.004 + b * 0.0022 + c3 * 0.0006 - crack * 0.005, np.stack([k * (1 + stain * 0.015), k, k * (1 - stain * 0.045)], 2))
    return s


def m_giwa(rng):
    # u = 처마 방향, v(+y) = 처마 쪽(아래). 암키와 골 위에 수키와가 얹히고, 아래 장이 위 장 밑으로 겹침
    S = 1.2
    s = Soup(S)
    cols, rows = 4, 4
    cw, rh = S / cols, S / rows
    seg = 14
    for i in range(-1, cols + 1):
        for j in range(-1, rows + 1):
            r2 = np.random.default_rng(1000 + (i % cols) * 17 + (j % rows) * 131)
            y0, y1 = j * rh - 0.05, (j + 1) * rh
            for kind in ('pan', 'cover'):
                k = 0.95 + r2.random() * 0.14 + (0.05 if kind == 'cover' else -0.08)
                blot = r2.random()
                col = np.array([k, k * (1.0 + 0.01 * blot), k * (1.0 + 0.025 * blot)])
                xc = (i + (0.5 if kind == 'pan' else 0.0)) * cw + r2.standard_normal() * 0.003
                half = cw * 0.5 if kind == 'pan' else 0.068
                t = np.linspace(-1, 1, seg + 1)
                x = xc + t * half
                prof = (t * t * 0.045) if kind == 'pan' else 0.05 + np.sqrt(np.maximum(1 - t * t, 0)) * 0.066
                tilt = r2.standard_normal() * 0.004
                th = 0.016
                rowsy = [(y0, -0.004), (y1 - 0.012, 0.026), (y1, 0.022)]
                v = []
                for (yy, dz) in rowsy:
                    v.append(np.stack([x + tilt * (yy - y0) / rh, np.full(seg + 1, yy), prof + dz], 1))
                v.append(np.stack([x + tilt, np.full(seg + 1, y1), prof + 0.022 - th], 1))
                v = np.concatenate(v)
                m = seg + 1
                f = [[a * m + b, a * m + b + 1, (a + 1) * m + b + 1, (a + 1) * m + b] for a in range(3) for b in range(seg)]
                cc = np.tile(col, (len(v), 1))
                cc[:m] *= 0.72
                cc[-m:] *= 0.6
                s.add(v, f, cc, wrap=False)
    return s


def m_thatch(rng):
    S = 1.2
    s = Soup(S)
    s.height(np.full((64, 64), -0.02), np.full((64, 64, 3), 0.4))
    # 이엉 네 켜: 아래(처마) 켜가 먼저, 위 켜 끝단이 덮음
    for layer in range(4):
        yb = (layer + 1) * S / 4
        for i in range(2300):
            x = rng.random() * S
            L = 0.16 + rng.random() * 0.17
            end = yb + rng.standard_normal() * 0.022
            a = rng.standard_normal() * 0.13
            w = 0.0022 + rng.random() * 0.0022
            z0 = 0.004 + rng.random() * 0.012
            z1 = 0.022 + rng.random() * 0.022
            k = 0.98 + rng.standard_normal() * 0.17
            old = rng.random() < 0.16
            tip = np.array([0.72, 0.7, 0.68]) * k if old else np.array([1.12, 1.06, 0.92]) * k
            dx = math.sin(a) * L
            v = np.array([[x - w, end - L, z0], [x + w, end - L, z0], [x + dx + w, end, z1], [x + dx - w, end, z1], [x, end - L, z0 + w * 1.3], [x + dx, end, z1 + w * 1.3]])
            s.add(v, [[0, 4, 5, 3], [4, 1, 2, 5]], np.array([tip * 0.6, tip * 0.6, tip, tip, tip * 0.7, tip * 1.05]))
    return s


def m_rubble(rng):
    # 막돌 담: 켜마다 높이가 다른 돌을 쌓고 사이는 진흙으로 메움
    S = 2.0
    s = Soup(S)
    mid, fine = noise(rng, beta=2, lo=4, hi=80), noise(rng, beta=0.8, lo=40, hi=240)
    k = 0.86 + mid * 0.05 + fine * 0.05
    s.height(-0.03 + mid * 0.005 + fine * 0.0015, np.stack([k * 1.12, k * 0.99, k * 0.8], 2))
    IV, IF = ico(4)
    hs = np.array([1.0, 0.8, 1.15, 0.9, 1.05, 0.75, 1.1])
    hs = hs / hs.sum() * S
    y = 0.0
    for row, hh in enumerate(hs):
        ws = []
        while sum(ws) < S - 0.12:
            ws.append(hh * (0.85 + rng.random() * 1.05))
        ws = np.array(ws) / sum(ws) * S
        x = rng.random() * S
        for w in ws:
            v = IV.copy()
            p = 3.6 + rng.random() * 2.4
            nrm = (np.abs(v) ** p).sum(1) ** (1 / p)
            v = v / nrm[:, None]
            for _ in range(5):
                n = rng.standard_normal(3) * np.array([1, 1, 0.7])
                n /= np.linalg.norm(n)
                v -= np.outer(np.maximum(v @ n - (0.86 + rng.random() * 0.22), 0), n) * 0.8
            q = v @ rng.standard_normal((3, 4)) * 2.4
            v *= 1 + 0.018 * np.sin(q + rng.random(4) * 6).sum(1)[:, None]
            q2 = v @ rng.standard_normal((3, 6)) * 9
            v[:, 2] += 0.008 * np.sin(q2).sum(1) / 2.4
            v *= np.array([w / 2 - 0.011, hh / 2 - 0.011, 0.075 + rng.random() * 0.02])
            v = rot_z(v, rng.standard_normal() * 0.035)
            k = 0.82 + rng.random() * 0.42
            tone = noise(rng, 128, beta=1.6, lo=2, hi=60)
            shade = 1 + 0.06 * tone[(v[:, 1] / S * 420).astype(int) % 128, (v[:, 0] / S * 420).astype(int) % 128]
            col = grey(k, 0.015 + 0.016 * rng.standard_normal())[None, :] * shade[:, None]
            cx = x + w / 2
            v = v + np.array([cx % S, y + hh / 2, 0])
            s.add(v, IF, col)
            x += w
        y += hh
    return s


def m_granite(rng):
    S = 1.5
    s = Soup(S)
    a, b, f1, f2 = noise(rng, beta=3, hi=8), noise(rng, beta=1.8, lo=6, hi=90), noise(rng, beta=0.4, lo=70, hi=255), noise(rng, beta=0.4, lo=60, hi=255)
    pit = smooth(1.2, 2.4, noise(rng, beta=1.2, lo=20, hi=160))
    k = 1 + a * 0.045 + b * 0.04 + f1 * 0.045 - pit * 0.2 - smooth(1.6, 2.2, f2) * 0.32 + smooth(1.6, 2.2, -f2) * 0.16
    drip = smooth(0.5, 1.9, noise(rng, beta=2.4, lo=1, hi=40, ay=5)) * 0.13
    k -= drip
    s.height(a * 0.006 + b * 0.0035 + f1 * 0.0006 - pit * 0.006, np.stack([k * 1.01, k, k * 0.985], 2))
    return s


def m_cloth(rng):
    S = 0.24
    s = Soup(S)
    n = RES
    g = (np.arange(n) + 0.5) / n
    X, Y = np.meshgrid(g, g)
    T = 44
    wx, wy = noise(rng, beta=2, lo=2, hi=40, ay=8) * 0.0016, noise(rng, beta=2, lo=2, hi=40, ax=8) * 0.0016
    u, w = (X + wx) * T, (Y + wy) * T
    chk = np.sign(np.sin(u * math.pi) * np.sin(w * math.pi))
    warp = np.abs(np.sin(u * math.pi)) * (0.75 + 0.25 * chk)
    weft = np.abs(np.sin(w * math.pi)) * (0.75 - 0.25 * chk)
    h = np.maximum(warp, weft)
    slub = noise(rng, beta=1.2, lo=3, hi=120, ay=14) + noise(rng, beta=1.2, lo=3, hi=120, ax=14)
    fold = noise(rng, beta=3.4, lo=1, hi=5, ay=2.4)
    k = 0.92 + (h - 0.7) * 0.22 + slub * 0.028 + fold * 0.03
    s.height(h * 0.0012 + slub * 0.0002 + fold * 0.0022, np.stack([k, k, k], 2))
    return s


def m_bark(rng):
    S = 1.0
    s = Soup(S)
    d1, d2, ids = voronoi(rng, RES, 95, 2.7, 1.0)
    e = d2 - d1 + noise(rng, beta=2, lo=5, hi=80, ay=2) * 0.02
    plate = smooth(0.0, 0.085, e)
    a, f = noise(rng, beta=2, lo=6, hi=120, ay=4), noise(rng, beta=0.9, lo=30, hi=240, ay=5)
    st = rng.random(95)[ids]
    h = plate * 0.042 + a * 0.004 + f * 0.0014 + st * plate * 0.018
    k = 0.42 + plate * 0.62 + a * 0.055 + f * 0.055 + (st - 0.5) * 0.24 * plate
    s.height(h, np.stack([k * 1.03, k, k * 0.95], 2))
    return s


def m_paving(rng):
    # 박석 마당: 크기와 모양이 제각각인 얇고 넓적한 돌을 맞물려 깔고, 틈에는 흙과 풀
    S = 4.0
    s = Soup(S)
    n = RES
    g = (np.arange(n) + 0.5) / n
    X, Y = np.meshgrid(g, g)
    X = X + noise(rng, beta=3, lo=2, hi=14) * 0.004
    Y = Y + noise(rng, beta=3, lo=2, hi=14) * 0.004
    N = 6
    P = np.array([((i + 0.5 + 0.5 * (j % 2) + rng.standard_normal() * 0.17) / N % 1, (j + 0.5 + rng.standard_normal() * 0.15) / N % 1) for j in range(N) for i in range(N)])
    dx = X[..., None] - P[:, 0]
    dy = Y[..., None] - P[:, 1]
    dx -= np.round(dx)
    dy -= np.round(dy)
    d = np.sort(np.hypot(dx * 0.86, dy), axis=2)
    ids = np.argmin(np.hypot(dx * 0.86, dy), axis=2)
    e = (d[..., 1] - d[..., 0]) + noise(rng, beta=2, lo=6, hi=60) * 0.0016
    top = smooth(0.008, 0.026, e)
    k1, tx, ty = rng.random(N * N)[ids], rng.standard_normal(N * N)[ids], rng.standard_normal(N * N)[ids]
    a, b, f = noise(rng, beta=2.6, lo=2, hi=30), noise(rng, beta=1.8, lo=8, hi=120), noise(rng, beta=0.6, lo=50, hi=250)
    ix = np.take_along_axis(dx, ids[..., None], 2)[..., 0]
    iy = np.take_along_axis(dy, ids[..., None], 2)[..., 0]
    h = top * (0.05 + k1 * 0.012 + ix * tx * 0.05 + iy * ty * 0.05) + (a * 0.0028 + b * 0.0018) * top + f * 0.0006
    k = top * (0.9 + k1 * 0.24 + a * 0.03 + b * 0.035 + f * 0.03) + (1 - top) * 0.5
    moss = (1 - top) * smooth(-0.4, 0.8, a)
    s.height(h, np.stack([k * (1.01 - moss * 0.25), k * (1 + moss * 0.12), k * (0.98 - moss * 0.5)], 2))
    for i in range(5200):
        x, y = rng.random(2)
        if top[int(y * n) % n, int(x * n) % n] > 0.35 or moss[int(y * n) % n, int(x * n) % n] < 0.25:
            continue
        kk = 0.8 + rng.random() * 0.4
        tip = np.array([0.86, 1.12, 0.52]) * kk
        s.add(*blade_mesh(rng, x * S, y * S, rng.random() * 6.283, 0.05 + rng.random() * 0.05, 0.003, 0.7 + rng.random() * 0.6, tip * 0.5, tip))
    return s


MATS = {
    'soil': m_soil, 'grass': m_grass, 'gravel': m_gravel, 'rock': m_rock, 'wood': m_wood, 'plaster': m_plaster,
    'giwa': m_giwa, 'thatch': m_thatch, 'rubble': m_rubble, 'granite': m_granite, 'cloth': m_cloth, 'bark': m_bark, 'paving': m_paving,
}


# ───────────── 렌더 ─────────────
def emission(kind, S):
    m = bpy.data.materials.new(kind)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    em = nt.nodes.new('ShaderNodeEmission')
    nt.links.new(em.outputs[0], out.inputs[0])
    if kind == 'col':
        a = nt.nodes.new('ShaderNodeAttribute')
        a.attribute_name = 'Col'
        nt.links.new(a.outputs['Color'], em.inputs[0])
        em.inputs[1].default_value = 0.4  # 1.0 = 평균색, 2.5 까지 담음
    elif kind == 'nrm':
        g = nt.nodes.new('ShaderNodeNewGeometry')
        mul = nt.nodes.new('ShaderNodeVectorMath')
        mul.operation = 'MULTIPLY_ADD'
        mul.inputs[1].default_value = (0.5, 0.5, 0.5)
        mul.inputs[2].default_value = (0.5, 0.5, 0.5)
        nt.links.new(g.outputs['Normal'], mul.inputs[0])
        nt.links.new(mul.outputs[0], em.inputs[0])
    else:
        ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
        ao.inputs['Distance'].default_value = 0.06 * S
        ao.samples = 8
        nt.links.new(ao.outputs['AO'], em.inputs[0])
    return m


def setup():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    addon_utils.enable('cycles')
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    p = bpy.context.preferences.addons['cycles'].preferences
    try:
        p.compute_device_type = 'ONEAPI'
        p.get_devices()
        for d in p.devices:
            d.use = d.type == 'ONEAPI'
        sc.cycles.device = 'GPU'
    except Exception as e:
        log('GPU 없음', e)
    sc.render.resolution_x = sc.render.resolution_y = RES
    sc.render.resolution_percentage = 100
    sc.view_settings.view_transform = 'Raw'
    sc.view_settings.look = 'None'
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGB'
    sc.render.image_settings.color_depth = '8'
    sc.render.dither_intensity = 0
    sc.cycles.use_denoising = False
    sc.cycles.max_bounces = 1
    w = bpy.data.worlds.new('w')
    sc.world = w
    return sc


def bake(name):
    t0 = time.time()
    sc = setup()
    s = MATS[name](np.random.default_rng(abs(hash(name)) % 1 + sum(map(ord, name))))
    ob = s.build()
    cam = bpy.data.cameras.new('c')
    cam.type = 'ORTHO'
    cam.ortho_scale = s.S
    cam.clip_end = 20
    co = bpy.data.objects.new('c', cam)
    co.location = (s.S / 2, s.S / 2, 5)
    sc.collection.objects.link(co)
    sc.camera = co
    for kind, spp in (('col', 32), ('nrm', 32), ('ao', 96)):
        ob.data.materials.clear()
        ob.data.materials.append(emission(kind, s.S))
        sc.cycles.samples = spp
        sc.render.filepath = os.path.join(OUT, f'{name}_{kind}.png')
        bpy.ops.render.render(write_still=True)
    log(name, 'S', s.S, 'verts', s.n, 'sec', round(time.time() - t0, 1))
    return s.S


sizes = {}
for nm in MATS:
    if ONLY and nm not in ONLY:
        continue
    try:
        sizes[nm] = bake(nm)
    except Exception:
        log('실패', nm, traceback.format_exc())
log('DONE', json.dumps(sizes))
LOG.close()
