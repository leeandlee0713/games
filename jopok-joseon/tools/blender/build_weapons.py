"""
무기·투사체 18종 (블렌더 4.5).
  원점과 축 규약은 src/engine/assets/procedural/WeaponFactory.ts 와 같음: 자루 끝 원점, +Y 로 뻗고 칼날은 +Z.
  색 칸 이름: '=#색' 보통 재질, 'M#색' 쇠붙이, 'L#색' 등불
  blender-launcher --background --factory-startup --python tools/blender/build_weapons.py -- <저장 폴더> <기록·그림 폴더>
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kitlib import *

OUT, TMP = sys.argv[sys.argv.index('--') + 1:][:2]
WOOD, WOOD_D, HILT, IRON, STEEL, BRASS, RED = '#7a5a36', '#3d2a1a', '#24180f', '#6b6e72', '#c3c8ce', '#b08f42', '#9e2a22'


def grey(k):
    return np.repeat(np.asarray(k, float)[:, None], 3, 1)


def grain(P, N):
    """나무 자루: 결 따라 짙고 옅음, 손때"""
    return grey(0.92 + 0.16 * noise(P * (60, 4, 60)) + 0.08 * noise(P * (9, 1.4, 9), 1, 3))


def worn(P, N):
    return grey(0.92 + 0.12 * fbm(P, 45, 5))


def shaft(m, L, r0, r1, c=WOOD, y0=0.0, n=10, wob=0.0012):
    k = max(5, int(L / 0.16))
    y = np.linspace(y0, y0 + L, k)
    p = np.stack([wob * np.sin(y * 9 + 1), y, wob * np.cos(y * 7)], 1)
    m.solid(*tube(p, np.linspace(r0, r1, k), n), '=' + c, layer='wood', tile=2.0, tint=grain)


def ring(m, y, r, h, c=IRON, n=12, sz=1.0):
    """자루에 끼운 쇠테 (가운데가 살짝 부른)"""
    m.solid(*lathe([(r * 0.97, -h / 2), (r * 1.04, -h * 0.36), (r * 1.05, 0), (r * 1.04, h * 0.36), (r * 0.97, h / 2)], n, (0, y, 0), sz=sz), 'M' + c, tint=worn)


def link(m, at, rot, R=0.019, r=0.0048, stretch=1.35, c=IRON):
    t = np.linspace(0, PI2, 13)
    V, F = tube(np.stack([np.sin(t) * R, np.cos(t) * R * stretch, 0 * t], 1), r, 6, caps=False)
    m.solid(place(V, at, rot), F, 'M' + c)


def wrap(m, y0, y1, r, c, pitch=0.012, th=0.0032, sz=1.0, cross=False):
    """감은 끈"""
    for sg in ((1, -1) if cross else (1,)):
        t = np.linspace(0, 1, max(12, int((y1 - y0) / pitch * 9)))
        a = sg * t * (y1 - y0) / pitch * PI2 / (1.6 if cross else 1.0)
        p = np.stack([np.sin(a) * (r + th * 0.4), y0 + (y1 - y0) * t, np.cos(a) * (r + th * 0.4) * sz], 1)
        m.solid(*tube(p, th, 4, up=(0, 1, 0)), '=' + c, layer='cloth', lod=0)


def tassel(m, at, L=0.12, r=0.02, c=RED, n=7, spread=1.0):
    """술: 매듭과 여러 가닥"""
    at = np.asarray(at, float)
    m.solid(*lathe([(0, 0.012), (r * 0.5, 0.008), (r * 0.62, 0), (r * 0.45, -0.012), (r * 0.5, -0.016)][::-1], 8, at), '=' + c)
    for i in range(n):
        a = PI2 * i / n
        k = 0.85 + 0.3 * ((i * 7) % 5) / 5
        o = np.array([math.sin(a), 0, math.cos(a)])
        p = [at + o * r * 0.3 + (0, -0.012, 0), at + o * r * 0.85 * spread + (0, -L * 0.4 * k, 0), at + o * r * 0.8 * spread + (0, -L * k, 0)]
        m.solid(*tube(p, [r * 0.36, r * 0.46, r * 0.12], 5), '=' + c, tint=lambda P, N: grey(0.8 + 0.3 * noise(P * (200, 12, 200))))


def loft(st, faces=None):
    """단면(점 목록)들을 이어 붙인 덩어리"""
    n = len(st[0])
    V = [p for s in st for p in s]
    F = [(i * n + k, i * n + (k + 1) % n, (i + 1) * n + (k + 1) % n, (i + 1) * n + k) for i in range(len(st) - 1) for k in range(n)]
    F += [tuple(range(n))[::-1], tuple(len(V) - n + k for k in range(n))]
    return bmod(np.array(V, float), F)


def blade(m, y0, L, w, th, bend, c=STEEL, seg=14, tip=0.16):
    """외날 칼: 날 +Z, 등 -Z, 끝으로 갈수록 등 쪽으로 휨. 날·옆면·등이 꺾인 단면"""
    st = []
    y, z, ang = y0, 0.0, 0.0
    ds = L / seg
    for i in range(seg + 1):
        t = i / seg
        s = np.clip((t - (1 - tip)) / tip, 0, 1)
        ww = w * (1 - 0.22 * t)
        b = -ww * 0.5
        e = b + 0.0006 if i == seg else ww * 0.5 * (1 - 1.96 * s ** 1.8)   # 날 쪽이 등 쪽으로 깎여 들어가며 칼끝을 이룸
        tk = th * (1 - 0.3 * t) * (1 - 0.75 * s ** 2)
        mid = b + (e - b) * 0.42
        ca, sa = math.cos(ang), math.sin(ang)
        st.append([(x, y + q * sa, z + q * ca) for x, q in ((0, e), (tk * 0.5, mid), (tk * 0.36, b), (-tk * 0.36, b), (-tk * 0.5, mid))])
        am = ang + bend / seg / 2
        y += math.cos(am) * ds
        z -= math.sin(am) * ds
        ang += bend / seg
    m.solid(*loft(st), 'M' + c, tint=lambda P, N: grey(0.9 + 0.35 * np.clip(N[:, 2], 0, 1) + 0.05 * noise(P * (30, 40, 90))), angle=9)


def lance_head(m, y, L, w, th, c=STEEL):
    """잎사귀꼴 창날 (가운데 등줄기)"""
    st = [[(w / 2 * k, y + L * t, 0), (0, y + L * t, th / 2 * q), (-w / 2 * k, y + L * t, 0), (0, y + L * t, -th / 2 * q)]
          for t, k, q in [(0, .32, 1.6), (.12, .55, 1.3), (.3, 1, 1), (.5, .92, .9), (.75, .55, .7), (.92, .2, .45), (1, .01, .05)]]
    m.solid(*loft(st), 'M' + c, angle=12, tint=worn)


def club(m):
    # 육모방망이: 여섯 모로 깎은 박달나무, 끈 감은 손잡이, 붉은 손목술
    m.solid(*lathe([(0, 0), (0.021, 0.0), (0.023, 0.012), (0.019, 0.03), (0.018, 0.17), (0.021, 0.2)], 10), '=' + WOOD_D, layer='wood', tile=2, tint=grain)
    V, F = lathe([(0, 0.185), (0.022, 0.185), (0.03, 0.21), (0.036, 0.36), (0.043, 0.55), (0.039, 0.572), (0.026, 0.581), (0, 0.583)], 6)
    m.solid(*bmod(V, F, bevel=0.0035, seg=2, angle=28), '=' + WOOD, layer='wood', tile=2, tint=grain)
    wrap(m, 0.035, 0.165, 0.019, '#5a3a24')
    ring(m, 0.2, 0.026, 0.014, BRASS)
    ring(m, 0.555, 0.044, 0.012, IRON, 6)
    m.solid(*tube([(0, 0.02, 0.018), (0.012, -0.03, 0.03), (0.004, -0.075, 0.022), (-0.012, -0.03, 0.0), (0, 0.02, -0.018)], 0.0035, 5), '=' + RED)
    tassel(m, (0.004, -0.075, 0.022), 0.08, 0.013)


def flail(m, L, r, headL, ang, hexa):
    shaft(m, L, r * 1.12, r * 0.95)
    ring(m, 0.02, r * 1.25, 0.03)
    wrap(m, 0.06, 0.24, r * 1.12, '#4a3524')
    ring(m, L - 0.045, r * 1.2, 0.06)
    m.solid(*lathe([(r * 1.2, L - 0.02), (r * 1.1, L), (r * 0.6, L + 0.012), (0, L + 0.016)], 12), 'M' + IRON)
    y = L + 0.026
    for i in range(3):
        link(m, (0, y, 0.002 * i), (0.05 * i, math.pi / 2 * (i % 2 == 0), 0), 0.013, 0.004, 1.35)
        y += 0.025
    base = np.array([0, y - 0.008, 0.008])
    d = np.array([0, math.cos(ang), math.sin(ang)])
    P = lambda t: base + d * headL * t

    def put(vf, at, c, mat='M', **kw):
        m.solid(place(vf[0], at, (ang, 0, 0)), vf[1], mat + c, **kw)
    if hexa:
        V, F = lathe([(0, 0), (0.012, 0), (0.017, 0.012), (0.021, headL * 0.6), (0.0225, headL - 0.012), (0.017, headL), (0, headL + 0.002)], 6)
        put(bmod(V, F, bevel=0.0025, seg=1, angle=28), base, IRON, tint=worn)
        for t in (0.12, 0.5, 0.9):
            put(lathe([(0.021, -0.006), (0.0255, -0.003), (0.0255, 0.003), (0.021, 0.006)], 6), P(t), '#55585c')
    else:
        m.solid(*tube([P(t) for t in np.linspace(0, 1, 5)], [0.019, 0.021, 0.022, 0.022, 0.021], 10), '=' + WOOD_D, layer='wood', tile=2, tint=grain)
        for t in (0.03, 0.27, 0.5, 0.73, 0.97):
            put(lathe([(0.021, -0.011), (0.0255, -0.007), (0.026, 0.007), (0.021, 0.011)], 12), P(t), IRON, tint=worn)
        for t in (0.15, 0.385, 0.615, 0.85):      # 징
            for a in range(4):
                V, F = lathe([(0.0055, 0.0), (0.0045, 0.003), (0, 0.0045)], 6, (0, 0.021, 0))
                V = roty(rotx(V, math.pi / 2), a * math.pi / 2)
                put((V, F), P(t), IRON)


def hwando(m):
    m.solid(*lathe([(0, 0.016), (0.0165, 0.016), (0.0175, 0.07), (0.016, 0.13), (0.0165, 0.214)], 12, sz=1.28), '=' + HILT, layer='cloth', tile=0.6)
    wrap(m, 0.03, 0.205, 0.0172, '#4a3020', 0.014, 0.0026, 1.28, True)
    m.solid(*lathe([(0, 0), (0.012, 0.0005), (0.019, 0.006), (0.0195, 0.018), (0.0175, 0.024)], 14, sz=1.22), 'M' + BRASS, tint=worn)
    # 코등이: 네 잎 꽃 모양
    V, F = lathe([(0.012, 0.2205), (0.036, 0.2205), (0.0405, 0.2225), (0.0405, 0.2265), (0.036, 0.2285), (0.012, 0.2285)], 32)
    k = 1 + 0.11 * np.cos(4 * np.arctan2(V[:, 0], V[:, 2])) * (np.hypot(V[:, 0], V[:, 2]) > 0.03)
    m.solid(V * np.stack([k * 0.9, 0 * k + 1, k * 1.12], 1), F, 'M' + BRASS, tint=worn)
    m.solid(*lathe([(0.0175, 0.2285), (0.018, 0.236), (0.0165, 0.25), (0.012, 0.2525)], 12, sx=0.62, sz=1.12), 'M' + BRASS)
    blade(m, 0.25, 0.7, 0.032, 0.0078, 0.13)
    m.solid(*tube([(0, 0.012, -0.022), (0.004, -0.02, -0.03), (0.002, -0.055, -0.028)], 0.0028, 5), '=' + RED)
    tassel(m, (0.002, -0.06, -0.028), 0.075, 0.012)


def bisu(m):
    m.solid(*lathe([(0, 0), (0.0125, 0.001), (0.0155, 0.008), (0.0135, 0.03), (0.0145, 0.06), (0.013, 0.1)], 12, sz=1.25), '=' + HILT, layer='wood', tile=3, tint=grain)
    for y in (0.012, 0.055, 0.092):
        ring(m, y, 0.0145, 0.005, BRASS, 12, sz=1.25)
    m.solid(*box(0.017, 0.008, 0.042, (0, 0.104, 0), bevel=0.003, seg=2), 'M' + BRASS)
    blade(m, 0.106, 0.195, 0.024, 0.0056, 0.05, seg=9, tip=0.35)


def spear(m):
    L = 3.2
    shaft(m, L, 0.0195, 0.016)
    m.solid(*lathe([(0, -0.03), (0.009, -0.012), (0.02, 0.02), (0.021, 0.075), (0.0195, 0.085)], 12), 'M' + IRON, tint=worn)
    m.solid(*lathe([(0.017, L - 0.06), (0.0215, L - 0.05), (0.0215, L - 0.03), (0.018, L), (0.0125, L + 0.06), (0.0105, L + 0.085), (0.015, L + 0.1), (0.008, L + 0.115)], 12), 'M' + IRON, tint=worn)
    lance_head(m, L + 0.1, 0.27, 0.052, 0.017)
    tassel(m, (0, L - 0.04, 0), 0.15, 0.05, n=12, spread=0.9)
    wrap(m, 1.2, 1.42, 0.0182, '#5a3a24')


def dangpa(m):
    L = 2.3
    shaft(m, L, 0.0205, 0.017)
    m.solid(*lathe([(0, -0.03), (0.009, -0.012), (0.02, 0.02), (0.021, 0.07)], 12), 'M' + IRON, tint=worn)
    m.solid(*lathe([(0.018, L - 0.06), (0.023, L - 0.05), (0.023, L - 0.02), (0.02, L + 0.05), (0.014, L + 0.09), (0, L + 0.1)], 12), 'M' + IRON, tint=worn)
    lance_head(m, L + 0.08, 0.38, 0.032, 0.015)
    for sx in (-1, 1):
        # 곁날: 옆으로 뻗다 위로 휘어 오름
        p = [(0, L + 0.075, 0), (sx * 0.05, L + 0.082, 0), (sx * 0.095, L + 0.1, 0), (sx * 0.122, L + 0.15, 0), (sx * 0.132, L + 0.22, 0), (sx * 0.133, L + 0.29, 0), (sx * 0.128, L + 0.345, 0)]
        m.solid(*tube(p, [0.012, 0.0115, 0.0115, 0.0115, 0.011, 0.008, 0.001], 6, flat=0.62), 'M' + STEEL, angle=30, tint=worn)
    tassel(m, (0, L - 0.05, 0), 0.12, 0.04, n=10)


def nangseon(m):
    L = 3.5
    # 대나무 장대: 마디마다 도드라짐
    pr, y = [(0, 0), (0.023, 0.002)], 0.0
    while y < L - 0.34:
        r = 0.024 - 0.0065 * y / L
        pr += [(r, y + 0.03), (r * 0.985, y + 0.17), (r, y + 0.318), (r * 1.13, y + 0.332), (r * 0.96, y + 0.34)]
        y += 0.34
    m.solid(*lathe(pr + [(0.0165, L), (0, L)], 10), '=#a7a05a', tint=lambda P, N: grey(0.86 + 0.2 * noise(P * (12, 3, 12))))
    r = np.random.default_rng(4)
    for i in range(11):
        a, ln = i * 2.4, 0.42 - i * 0.022
        d = unit(np.array([math.sin(a), 0.75, math.cos(a)]))
        b = np.array([0, L - 1.4 + i * 0.125, 0])
        m.solid(*tube([b, b + d * ln * 0.5 + (0, -0.01, 0), b + d * ln], [0.0062, 0.0045, 0.0018], 5), '=#8c8746')
        m.solid(*lathe([(0.004, 0), (0, 0.05)], 5, b + d * ln * 0.99), 'M' + STEEL)
        for k in range(4):      # 댓잎
            p = b + d * ln * (0.45 + 0.17 * k)
            q = unit(np.cross(d, (0.2, 1, 0.1)) * (1 if k % 2 else -1) + d * 0.7 + (0, -0.5, 0) + r.normal(0, .15, 3))
            s = unit(np.cross(q, (0, 1, 0)))
            V = np.array([p, p + q * 0.056 + s * 0.011, p + q * 0.14, p + q * 0.056 - s * 0.011])
            m.solid(np.concatenate([V, V - (0, 0.0015, 0)]), [(0, 1, 2, 3), (7, 6, 5, 4)], '=#6f8a3e', lod=0)
    lance_head(m, L - 0.03, 0.22, 0.034, 0.014)
    ring(m, L - 0.03, 0.02, 0.05)


def jujang(m):
    L = 1.7
    shaft(m, L, 0.0205, 0.0245, '#a3291f')
    for y in (0.03, 0.09, L - 0.1, L - 0.03):
        ring(m, y, 0.0215 + 0.004 * y / L, 0.028)
    m.solid(*lathe([(0.022, L - 0.02), (0.02, L + 0.004), (0, L + 0.012)], 12), 'M' + IRON)
    m.solid(*lathe([(0, -0.012), (0.018, -0.004), (0.02, 0.02)], 12), 'M' + IRON)


def stone(m):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1)
    V = np.array([v.co[:] for v in bm.verts])
    F = [tuple(v.index for v in f.verts) for f in bm.faces]
    bm.free()
    k = 1 + 0.16 * noise(V, 1.3, 2) + 0.06 * noise(V, 3.1, 5)
    for d in ((0.8, 0.5, 0.2), (-0.5, 0.7, -0.5), (-0.2, -0.9, 0.4), (0.3, -0.2, -0.95)):   # 깨져 납작한 면
        h = V @ unit(d) * k
        k = np.where(h > 0.72, k * (0.4 / np.maximum(h, 1e-6) + 0.45), k)
    m.solid(V * k[:, None] * (0.053, 0.042, 0.049), F, '=#8d877c', layer='rock', tile=6, angle=32, tint=lambda P, N: grey(0.95 + 0.25 * fbm(P, 60, 3)))


def bow(m):
    # 각궁: 줌통에서 뒤로 휘었다가 고자에서 앞으로 되휨. 바깥은 자작나무 껍질, 안쪽은 검은 물소뿔
    prof = [(0, 0), (0.06, -0.006), (0.15, -0.045), (0.3, -0.13), (0.39, -0.178), (0.46, -0.2), (0.52, -0.187), (0.57, -0.155), (0.6, -0.128)]
    for sg in (1, -1):
        s = np.linspace(0, 0.6, 15)
        c = np.stack([0 * s, s * sg, curve(s, prof)], 1)
        t = unit(np.gradient(c, axis=0))
        n = np.stack([0 * s, -t[:, 2] * sg, t[:, 1] * sg], 1)
        w = curve(s, [(0, 0.0125), (0.08, 0.0155), (0.3, 0.0165), (0.42, 0.013), (0.5, 0.0085), (0.6, 0.006)])
        h = curve(s, [(0, 0.012), (0.08, 0.0085), (0.3, 0.007), (0.42, 0.0085), (0.5, 0.009), (0.6, 0.006)])
        for sec, col in ((((-1, 0), (1, 0), (0.82, 1), (-0.82, 1)), '#a8772f'), (((-0.82, -1), (0.82, -1), (1, 0), (-1, 0)), '#1c1613')):
            st = [[c[i] + np.array([x * w[i], 0, 0]) + n[i] * q * h[i] for x, q in sec] for i in range(len(s))]
            m.solid(*loft(st), '=' + col, angle=50, tint=lambda P, N: grey(0.9 + 0.2 * noise(P * (50, 90, 50))))
        for y in (0.1, 0.36, 0.475):       # 심줄로 동여맨 자리
            m.solid(*box(0.036 - 0.014 * (y > 0.4), 0.016, 0.022, (0, y * sg, float(curve(y, prof))), ((-0.5 if y < 0.4 else 0.15) * sg, 0, 0), bevel=0.004, seg=2), '=#7a2a1e')
        m.solid(*box(0.016, 0.022, 0.02, (0, 0.57 * sg, -0.155), (0.7 * sg, 0, 0), bevel=0.004), '=#e0d6bc')
    m.solid(*lathe([(0.012, -0.062), (0.0165, -0.055), (0.0185, -0.02), (0.0185, 0.02), (0.0165, 0.055), (0.012, 0.062)], 14, sz=0.85), '=#7a2a1e', layer='cloth', tile=0.5)
    wrap(m, -0.05, 0.05, 0.0178, '#9a4630', 0.0085, 0.0018, 0.86)


def jochong(m):
    # 개머리: 뺨에 대고 쏘는 짧고 굽은 모양 → 총대까지 한 덩이로 깎음
    pr = [(-0.3, 0.034, 0.018, 0.036), (-0.285, 0.036, 0.0215, 0.041), (-0.22, 0.026, 0.0215, 0.038), (-0.13, 0.012, 0.0195, 0.031), (-0.05, 0.0, 0.0165, 0.022), (0.03, -0.002, 0.0165, 0.021), (0.1, -0.006, 0.0185, 0.022),
          (0.3, -0.006, 0.0185, 0.0195), (0.6, -0.007, 0.0175, 0.017), (0.79, -0.008, 0.0165, 0.0155), (0.815, -0.009, 0.0125, 0.011)]
    yy = np.concatenate([np.linspace(-0.3, 0.12, 13), np.linspace(0.2, 0.815, 7)])
    q = curve(yy, pr)
    t = PI2 * np.arange(12) / 12
    sq = lambda v: np.sign(v) * np.abs(v) ** 0.72
    st = [np.stack([sq(np.sin(t)) * q[i, 1], 0 * t + a, q[i, 0] + sq(np.cos(t)) * q[i, 2]], 1) for i, a in enumerate(yy)]
    m.solid(*loft(st), '=#6e4526', layer='wood', tile=1.6, tint=grain, angle=48)
    # 팔각 총열
    m.solid(*lathe([(0, -0.012), (0.012, -0.012), (0.0175, 0.0), (0.0165, 0.12), (0.0145, 0.6), (0.014, 0.97), (0.0178, 0.978), (0.0182, 1.0), (0.0165, 1.008), (0.0072, 1.008), (0.0068, 0.96), (0, 0.95)], 8, (0, 0, -0.032)), 'M#3e3f42', angle=30, tint=worn)
    for y0, s in ((0.965, (0.005, 0.014, 0.014)), (0.13, (0.013, 0.012, 0.012))):
        m.solid(*box(*s, (0, y0, -0.053), bevel=0.0015), 'M' + BRASS)
    m.solid(*tube([(0, 0.1, 0.012), (0, 0.82, 0.009)], 0.0042, 6), '=' + WOOD_D)
    m.solid(*lathe([(0.004, 0.8), (0.0065, 0.815), (0.0065, 0.83), (0, 0.832)], 8, (0, 0, 0.009)), 'M' + BRASS)
    for yb in (0.22, 0.42, 0.62, 0.785):
        m.solid(*lathe([(0.0208, -0.006), (0.0222, -0.004), (0.0222, 0.004), (0.0208, 0.006)], 16, (0, yb, -0.018), sz=1.5), 'M' + BRASS)
    # 화승 장치: 자리판·화약 접시·용두·방아쇠
    m.solid(*box(0.005, 0.15, 0.026, (-0.0185, 0.075, -0.012), bevel=0.002), 'M' + BRASS)
    m.solid(*lathe([(0, 0), (0.007, 0.002), (0.0105, 0.009), (0.0105, 0.011), (0.008, 0.009), (0, 0.005)], 10, (-0.0265, 0.125, -0.028), (-math.pi / 2, 0, 0)), 'M' + BRASS)
    m.solid(*tube([(-0.0235, 0.035, -0.012), (-0.0265, 0.05, -0.028), (-0.027, 0.072, -0.047), (-0.027, 0.098, -0.056), (-0.027, 0.118, -0.047)], [0.0048, 0.0042, 0.004, 0.0045, 0.0055], 7), 'M' + BRASS)
    m.solid(*tube([(-0.027, 0.112, -0.052), (-0.027, 0.126, -0.036)], 0.0036, 6), '=#c9b184')
    for a in (0.035, 0.11):
        m.solid(*lathe([(0.005, 0), (0.0048, 0.003), (0, 0.004)], 8, (-0.021, a, -0.012), (0, 0, math.pi / 2)), 'M#8a6e30')
    m.solid(*tube([(0, 0.045, 0.012), (0, 0.036, 0.03), (0, 0.04, 0.043)], [0.0032, 0.003, 0.0022], 6), 'M' + BRASS)
    for k in range(3):    # 개머리에 감은 화승
        t = np.linspace(0, PI2, 15)
        m.solid(*tube(np.stack([np.sin(t) * 0.0235, -0.14 - 0.012 * k + 0.004 * np.cos(t), 0.013 + np.cos(t) * 0.035], 1), 0.0045, 6, caps=False), '=#b89a6a', layer='cloth')
    m.solid(*tube([(0.02, -0.15, 0.02), (0.03, -0.11, 0.05), (0.026, -0.06, 0.055), (0.012, -0.03, 0.03)], 0.0042, 6), '=#b89a6a')


def lantern(m):
    # 청사초롱: 대나무 손잡이, 여덟 모 틀, 위는 청 아래는 홍 비단
    o8 = lambda a: np.array([math.sin(a), 0, math.cos(a)])
    m.solid(*tube([(0, -0.03, 0), (0, 0.04, 0), (0, 0.115, 0)], [0.0105, 0.012, 0.0115], 9), '=' + WOOD_D, layer='wood', tile=2, tint=grain)
    ring(m, 0.108, 0.0125, 0.012, BRASS)
    m.solid(*tube([(0, -0.03, 0), (0.006, -0.055, 0), (0, -0.07, 0)], 0.003, 5), 'M' + IRON)
    link(m, (0, -0.082, 0), (0, 0, 0), 0.011, 0.0025)
    for i in range(4):
        m.solid(*tube([(0, -0.095, 0), o8(PI2 * i / 4 + 0.39) * 0.062 + (0, -0.13, 0)], 0.0018, 4), '=#2a2020')
    m.solid(*lathe([(0.095, -0.168), (0.108, -0.166), (0.108, -0.158), (0.09, -0.14), (0.058, -0.126), (0.02, -0.122), (0, -0.121)], 8), '=' + WOOD_D, angle=25)
    m.solid(*lathe([(0, -0.462), (0.03, -0.462), (0.085, -0.456), (0.104, -0.444), (0.104, -0.434), (0.09, -0.432)], 8), '=' + WOOD_D, angle=25)
    for i in range(8):
        o = o8(PI2 * i / 8)
        m.solid(*tube([o * 0.103 + (0, -0.165, 0), o * 0.119 + (0, -0.3, 0), o * 0.1 + (0, -0.437, 0)], 0.0032, 4), '=' + WOOD_D)
        if i % 2 == 0:
            m.solid(*tube([o * 0.109 + (0, -0.163, 0), o * 0.121 + (0, -0.2, 0), o * 0.123 + (0, -0.255, 0)], [0.003, 0.005, 0.002], 5), '=' + RED)
    glow = lambda P, N: grey(0.82 + 0.28 * bump(P[:, 1], -0.33, 0.1))
    m.solid(*lathe([(0.115, -0.245), (0.11, -0.2), (0.1, -0.166)], 8), 'L#3a5a9a', tint=glow, angle=20, ao=0.3)
    m.solid(*lathe([(0.096, -0.436), (0.108, -0.39), (0.115, -0.32), (0.115, -0.245)], 8), 'L#d0452f', tint=glow, angle=20, ao=0.3)
    tassel(m, (0, -0.47, 0), 0.1, 0.016, '#b8352a')


def arrow(m):
    a = lambda pr, n, z: lathe(pr, n, (0, 0, z), (math.pi / 2, 0, 0))
    m.solid(*a([(0, 0), (0.0036, 0.001), (0.0042, 0.1), (0.0042, 0.7), (0.0034, 0.79)], 7, -0.42), '=#c9b78e', tint=grain)
    m.solid(*loft([[(x, 0, z), (0, y, z), (-x, 0, z), (0, -y, z)] for z, x, y in [(0.365, .0036, .0036), (0.372, .0095, .0045), (0.395, .0075, .0038), (0.425, .0002, .0002)]]), 'M#55585c', angle=15)
    for i in range(3):
        t = PI2 * i / 3
        o, s = np.array([math.sin(t), math.cos(t), 0]), np.array([math.cos(t), -math.sin(t), 0]) * 0.0007
        A = [o * r + (0, 0, z) for r, z in [(0.004, -0.395), (0.02, -0.385), (0.022, -0.36), (0.017, -0.3), (0.004, -0.262)]]
        m.solid(np.array([p + s for p in A] + [p - s for p in A]), [(0, 1, 2, 3, 4), (9, 8, 7, 6, 5)], '=' + (RED if i == 0 else '#ece6d6'), tint=lambda P, N: grey(0.9 + 0.2 * noise(P * (40, 40, 260))))
    for z in (-0.25, -0.402, 0.36):
        m.solid(*a([(0.0046, 0), (0.0052, 0.003), (0.0046, 0.006)], 7, z), '=' + RED)


def shell(m):
    m.solid(*lathe([(0, -0.12)] + [(0.12 * math.sin(t), -0.12 * math.cos(t)) for t in np.linspace(0, math.pi, 11)[1:-1]] + [(0, 0.12)], 16), 'M#2e2f31', tint=worn)
    ring(m, 0.0, 0.1195, 0.012, '#26272a', 20)


def waegeom(m):
    m.solid(*lathe([(0, 0.012), (0.0175, 0.012), (0.018, 0.08), (0.0165, 0.15), (0.0175, 0.258)], 12, sz=1.3), '=#e4dccb', tint=lambda P, N: grey(0.9 + 0.22 * noise(P, 500)))
    wrap(m, 0.022, 0.252, 0.018, '#1a1714', 0.026, 0.0034, 1.3, True)
    m.solid(*lathe([(0, 0), (0.014, 0.0005), (0.0195, 0.007), (0.0195, 0.018), (0.018, 0.022)], 14, sz=1.26), 'M#2e2c2a')
    for sx in (-1, 1):
        m.solid(*box(0.005, 0.045, 0.012, (sx * 0.0185, 0.15, 0), (0, 0, 0.12), bevel=0.0015), 'M' + BRASS)
    m.solid(*lathe([(0.012, 0.2605), (0.038, 0.2605), (0.0425, 0.2615), (0.0425, 0.2665), (0.038, 0.2675), (0.012, 0.2675)], 28, sz=1.08), 'M#2e2c2a', tint=worn)
    m.solid(*lathe([(0.0145, 0.2675), (0.0145, 0.29), (0.011, 0.294)], 12, sx=0.62, sz=1.28), 'M' + BRASS)
    blade(m, 0.29, 0.745, 0.031, 0.0078, 0.21, seg=16, tip=0.09)


def pickaxe(m):
    L = 0.92
    shaft(m, L + 0.03, 0.023, 0.0195, n=10)
    wrap(m, 0.06, 0.2, 0.0232, '#5a4632')
    m.solid(*box(0.05, 0.075, 0.062, (0, L - 0.03, 0), bevel=0.009, seg=2), 'M' + IRON, tint=worn)
    p = [(0, L - 0.028, 0.02), (0, L - 0.026, 0.1), (0, L - 0.036, 0.19), (0, L - 0.062, 0.27), (0, L - 0.098, 0.335)]
    m.solid(*tube(p, [0.027, 0.0225, 0.0175, 0.011, 0.0015], 8, up=(1, 0, 0), flat=0.85), 'M' + IRON, tint=worn, angle=35)
    st = [[(x, y + h, z), (-x, y + h, z), (-x, y - h, z), (x, y - h, z)] for z, y, x, h in [(-0.02, L - 0.028, .024, .022), (-0.1, L - 0.027, .026, .016), (-0.17, L - 0.038, .032, .009), (-0.225, L - 0.058, .038, .0014)]]
    m.solid(*bmod(*loft(st), bevel=0.003, seg=1), 'M' + IRON, tint=worn, angle=30)


def torch(m):
    L = 0.62
    shaft(m, L - 0.02, 0.0155, 0.0205, y0=-0.1)
    V, F = lathe([(0.02, L - 0.165), (0.034, L - 0.155), (0.0385, L - 0.12), (0.036, L - 0.09), (0.042, L - 0.06), (0.041, L - 0.02), (0.034, L + 0.004), (0, L + 0.012)], 14)
    k = 1 + 0.09 * noise(V, 60, 2)
    m.solid(V * np.stack([k, 0 * k + 1, k], 1), F, '=#33251a', layer='cloth', tile=0.6, tint=lambda P, N: grey(0.6 + 0.8 * ss(L, L - 0.16, P[:, 1])))
    for y in (L - 0.14, L - 0.075):
        m.solid(*lathe([(0.0385, y - 0.007), (0.0435, y - 0.003), (0.0435, y + 0.003), (0.0385, y + 0.007)], 14), '=#6e5a3e', layer='cloth')
    # 불꽃: 비틀려 오르는 혀 여러 갈래
    for r, h, c, a, o in [(0.05, 0.25, '#ff8a1e', 0.0, 0), (0.034, 0.2, '#ffb43a', 1.2, 0.016), (0.03, 0.17, '#ff9a2a', 3.4, 0.024), (0.022, 0.27, '#ffd878', 5.1, 0.004)]:
        t = np.linspace(0, 1, 8)
        p = np.stack([o * math.sin(a) + 0.018 * np.sin(t * 5 + a) * t, L - 0.015 + h * t, o * math.cos(a) + 0.018 * np.cos(t * 4 + a) * t], 1)
        m.solid(*tube(p, r * (np.sin(np.clip(t * 1.05 + 0.2, 0, 1) ** 0.6 * math.pi) * 0.95 + 0.02), 8), 'L' + c, tint=lambda P, N: grey(1.15 - 1.6 * (P[:, 1] - L)), ao=0.0)


BUILD = dict(club=club, iron_flail=lambda m: flail(m, 0.56, 0.0195, 0.33, 0.45, True), pyeongon=lambda m: flail(m, 1.5, 0.0215, 0.45, 0.55, False), hwando=hwando, bisu=bisu, spear=spear, dangpa=dangpa,
             nangseon=nangseon, jujang=jujang, stone=stone, bow=bow, jochong=jochong, lantern=lantern, arrow=arrow, shell=shell, waegeom=waegeom, pickaxe=pickaxe, torch=torch)


def main():
    k = Kit('weapons', skin=False, ao_dist=0.05)
    for n, f in BUILD.items():
        f(k.model(n))
    k.finish(OUT)
    a = ['club', 'iron_flail', 'hwando', 'bisu', 'waegeom', 'jochong', 'bow', 'lantern', 'torch', 'pickaxe', 'arrow', 'stone', 'shell']
    k.show([([n], {}, (-1.5 + 0.22 * i, 0.55, 0), 1.3 if n == 'bow' else 0.9) for i, n in enumerate(a)], os.path.join(TMP, 'weapons_a.jpg'), cam=(-0.2, 1.2, 4.2), look=(-0.2, 0.98, 0), fov=40)
    b = [('spear', 2.7), ('dangpa', 1.9), ('nangseon', 2.6), ('jujang', 0.9), ('pyeongon', 0.9)]
    k.show([([n], {}, (-0.9 + 0.36 * i, -d, 0), 0.6) for i, (n, d) in enumerate(b)], os.path.join(TMP, 'weapons_b.jpg'), cam=(-0.1, 0.7, 3.2), look=(-0.1, 0.55, 0), fov=40)


run(os.path.join(TMP, 'weapons.log'), main)
