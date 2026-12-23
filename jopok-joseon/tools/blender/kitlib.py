"""
블렌더 조각 도구 — 사람·짐승·무기·소품이 함께 쓰는 바탕.

좌표는 게임과 같음: +Y 위, +Z 앞, +X 왼쪽 (블렌더로 넘길 때만 돌림).
  Grid  : 곡면 함수 (u,v)→점. 촘촘하게 뽑아 주름·이목구비를 법선 그림판에 굽고, 성긴 그물만 게임에 보냄
  Solid : 블렌더 모디파이어(모깎기·부풀리기)로 다듬은 단단한 물건. 정점에 그늘을 구움
저장 형식(.kit.gz): 'JKIT' + JSON 길이 + JSON + 정점·색인 덩어리
"""
import bpy, bmesh, gzip, json, math, os, struct, sys, time, traceback
import numpy as np

PI2 = math.tau
BONES = ['root', 'hips', 'spine', 'chest', 'neck', 'head', 'shoulderL', 'armL_up', 'armL_lo', 'handL', 'shoulderR', 'armR_up', 'armR_lo', 'handR',
         'legL_up', 'legL_lo', 'footL', 'legR_up', 'legR_lo', 'footR']
BI = {n: i for i, n in enumerate(BONES)}
LAYERS = ['soil', 'grass', 'gravel', 'rock', 'wood', 'plaster', 'giwa', 'thatch', 'rubble', 'granite', 'cloth', 'bark', 'paving']
LAYER_SIZE = dict(soil=2.5, grass=1.6, gravel=1.6, rock=4, wood=1, plaster=2, giwa=1.2, thatch=1.2, rubble=2, granite=1.5, cloth=.24, bark=1, paving=3)
GUT = 4

_log = None


def open_log(path):
    global _log
    os.makedirs(os.path.dirname(path), exist_ok=True)
    _log = open(path, 'w', encoding='utf8')


def log(*a):
    _log.write(' '.join(str(x) for x in a) + '\n')
    _log.flush()


# ───────────── 수학 ─────────────

def lin(h):
    """'#rrggbb' → 선형 색"""
    h = h.lstrip('#')
    c = np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def unit(v, axis=-1):
    v = np.asarray(v, float)
    return v / (np.linalg.norm(v, axis=axis, keepdims=True) + 1e-12)


def ss(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * t


def bump(x, c, w):
    """c 를 중심으로 폭 w 인 종 모양"""
    return np.exp(-((np.asarray(x, float) - c) / w) ** 2)


def curve(x, pts):
    """점 (x, y1, y2, …) 들을 지나는 매끈한 곡선 (넘치지 않는 3차 보간)"""
    pts = np.asarray(sorted(pts, key=lambda p: p[0]), float)
    X, Y = pts[:, 0], pts[:, 1:]
    h = np.diff(X)[:, None]
    d = np.diff(Y, axis=0) / h
    m = np.zeros_like(Y)
    if len(X) > 2:
        w1, w2 = 2 * h[1:] + h[:-1], h[1:] + 2 * h[:-1]
        with np.errstate(divide='ignore', invalid='ignore'):
            hm = (w1 + w2) / (w1 / d[:-1] + w2 / d[1:])
        m[1:-1] = np.where(d[:-1] * d[1:] > 0, hm, 0)
    m[0], m[-1] = d[0], d[-1]
    x = np.clip(np.asarray(x, float), X[0], X[-1])
    i = np.clip(np.searchsorted(X, x, side='right') - 1, 0, len(X) - 2)
    t = ((x - X[i]) / (X[i + 1] - X[i]))[..., None]
    H = h[i]
    t2, t3 = t * t, t * t * t
    r = (2 * t3 - 3 * t2 + 1) * Y[i] + (t3 - 2 * t2 + t) * H * m[i] + (-2 * t3 + 3 * t2) * Y[i + 1] + (t3 - t2) * H * m[i + 1]
    return r[..., 0] if Y.shape[1] == 1 else r


def _h3(i, j, k):
    n = (i * 374761393 + j * 668265263 + k * 1274126177) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFF) / 65535.0


def noise(P, f=1.0, seed=0):
    """부드러운 3차원 난수 -1..1"""
    p = np.asarray(P, float) * f + seed * 17.31
    i = np.floor(p).astype(np.int64)
    t = p - i
    t = t * t * t * (t * (t * 6 - 15) + 10)
    r = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                w = (t[..., 0] if a else 1 - t[..., 0]) * (t[..., 1] if b else 1 - t[..., 1]) * (t[..., 2] if c else 1 - t[..., 2])
                r = r + w * _h3(i[..., 0] + a, i[..., 1] + b, i[..., 2] + c)
    return r * 2 - 1


def fbm(P, f, seed=0, n=3):
    return sum(noise(P, f * 2 ** k, seed + k) * 0.5 ** k for k in range(n)) / (2 - 0.5 ** (n - 1))


def ridge(x, p=1.5):
    """천 주름 단면: 둥근 마루와 좁은 골 (0..1), x 는 주름 번호"""
    f = x - np.floor(x)
    return 1 - np.abs(2 * f - 1) ** p


def rotx(p, a):
    c, s = math.cos(a), math.sin(a)
    return np.stack([p[..., 0], p[..., 1] * c - p[..., 2] * s, p[..., 1] * s + p[..., 2] * c], -1)


def roty(p, a):
    c, s = math.cos(a), math.sin(a)
    return np.stack([p[..., 0] * c + p[..., 2] * s, p[..., 1], -p[..., 0] * s + p[..., 2] * c], -1)


def rotz(p, a):
    c, s = math.cos(a), math.sin(a)
    return np.stack([p[..., 0] * c - p[..., 1] * s, p[..., 0] * s + p[..., 1] * c, p[..., 2]], -1)


def place(p, at=(0, 0, 0), rot=(0, 0, 0), s=1.0):
    """크기 → X → Y → Z 회전 → 옮김"""
    p = np.asarray(p, float) * s
    return rotz(roty(rotx(p, rot[0]), rot[1]), rot[2]) + np.asarray(at, float)


# ───────────── 음함수 조각 ─────────────

def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def ell(p, c, r):
    r = np.asarray(r, float)
    q = (p - np.asarray(c, float)) / r
    k0 = np.linalg.norm(q, axis=-1)
    k1 = np.linalg.norm(q / r, axis=-1)
    return k0 * (k0 - 1) / (k1 + 1e-9)


def cap(p, a, b, ra, rb=None):
    rb = ra if rb is None else rb
    a, b = np.asarray(a, float), np.asarray(b, float)
    ab = b - a
    t = np.clip(((p - a) @ ab) / (ab @ ab + 1e-12), 0, 1)
    return np.linalg.norm(p - a - t[..., None] * ab, axis=-1) - (ra + (rb - ra) * t)


def cast(sdf, o, d, r0, r1, n=26):
    """안쪽 점 o 에서 d 쪽으로 나아가 겉면(sdf=0)까지의 거리"""
    shp = d.shape[:-1]
    o = np.broadcast_to(np.asarray(o, float), d.shape)
    r0, r1 = np.broadcast_to(np.asarray(r0, float), shp), np.broadcast_to(np.asarray(r1, float), shp)
    lo, hi = r0.copy(), r1.copy()
    # 바깥에서 안으로 훑어 첫 겉면을 찾은 뒤 반씩 좁힘
    ts = np.linspace(r1, r0, n)
    done = np.zeros(shp, bool)
    prev = r1.copy()
    for t in ts[1:]:
        s = sdf(o + d * t[..., None]) < 0
        hit = s & ~done
        lo = np.where(hit, t, lo)
        hi = np.where(hit, prev, hi)
        done |= s
        prev = np.where(done, prev, t)
        if done.all():
            break
    for _ in range(12):
        m = (lo + hi) / 2
        s = sdf(o + d * m[..., None]) < 0
        lo, hi = np.where(s, m, lo), np.where(s, hi, m)
    return (lo + hi) / 2


# ───────────── 뼈 무게 ─────────────

def W(P, **kw):
    """뼈 이름=무게 배열 → (n, 20)"""
    w = np.zeros(P.shape[:-1] + (len(BONES),))
    for k, v in kw.items():
        w[..., BI[k]] = v
    return w


def bone(name):
    return lambda P: W(P, **{name: 1.0})


def garment(legK):
    """몸통에서 치맛자락까지: 위는 가슴, 허리는 척추·골반, 아랫단은 두 다리를 따라감"""
    def f(P):
        x, y = P[..., 0], P[..., 1]
        c = np.clip((y - 1.08) / 0.17, 0, 1)
        h = np.clip((1.08 - y) / 0.13, 0, 1)
        s = 1 - np.maximum(c, h)
        tl = np.clip((0.89 - y) / 0.89, 0, 1) * legK
        side = ss(-0.09, 0.09, x)
        return W(P, chest=c, spine=s, hips=h * (1 - tl), legL_up=h * tl * side, legR_up=h * tl * (1 - side))
    return f


def arm_w(P):
    """왼팔 (팔꿈치 1.13, 손목 0.89). 오른팔은 mirror 로"""
    y = P[..., 1]
    lo = ss(1.175, 1.085, y)
    return W(P, armL_up=1 - lo, armL_lo=lo)


def leg_w(P):
    y = P[..., 1]
    lo = ss(0.55, 0.43, y)
    hip = ss(0.86, 0.96, y) * 0.85
    ft = ss(0.13, 0.075, y)
    return W(P, hips=hip, legL_up=(1 - hip) * (1 - lo), legL_lo=lo * (1 - ft), footL=ft)


SWAP = np.array([BI[n[:-1] + 'R'] if n.endswith('L') else BI[n[:-1] + 'L'] if n.endswith('R') else
                 BI[n.replace('L_', 'R_')] if 'L_' in n else BI[n.replace('R_', 'L_')] if 'R_' in n else i for i, n in enumerate(BONES)])


# ───────────── 조각 ─────────────

class Piece:
    pass


def dens(n, *peaks):
    """n 칸 눈금. peaks = (중심, 폭, 세기) 둘레를 촘촘하게"""
    x = np.linspace(0, 1, 2001)
    w = np.ones_like(x)
    for c, s, k in peaks:
        w += k * np.exp(-((x - c) / s) ** 2)
    c = np.concatenate([[0], np.cumsum((w[1:] + w[:-1]) / 2)])
    return np.interp(np.linspace(0, 1, n + 1), c / c[-1], x)


def _normals(P, closed):
    if closed:
        e = np.concatenate([P[:, -1:], P, P[:, :1]], 1) if not np.allclose(P[:, 0], P[:, -1]) else np.concatenate([P[:, -2:-1], P, P[:, 1:2]], 1)
        du = (e[:, 2:] - e[:, :-2])
    else:
        du = np.gradient(P, axis=1)
    dv = np.gradient(P, axis=0)
    n = np.cross(du, dv)
    L = np.linalg.norm(n, axis=-1)
    bad = L < 1e-13
    n = n / np.maximum(L, 1e-13)[..., None]
    if bad.any():
        H = len(P)
        for r in np.nonzero(bad.mean(1) > 0.5)[0]:
            k = r + 1 if r < H / 2 else r - 1
            while 0 <= k < H and bad[k].mean() > 0.5:
                k += 1 if r < H / 2 else -1
            m = n[np.clip(k, 0, H - 1)].mean(0)
            n[r] = m / (np.linalg.norm(m) + 1e-12)
    return n


class Model:
    def __init__(self, name):
        self.name = name
        self.p = []

    def grid(self, fn, slot, res=(128, 128), cols=16, rows=12, closed=True, detail=None, tint=None, w=None, layer='cloth', tile=1.0, lod=2, steps=None,
             out=None, mirror=False, ao=1.0, atlas=True, col=1.0):
        """fn(u,v)->점. res = 그림판 칸수, cols/rows = 게임에 보낼 그물(수 또는 0..1 눈금)
        detail(u,v,P)->겉면에서 밀어낼 높이(m): 법선 그림판에만. tint(u,v,P,N)->색 배율 rgb 또는 rgba(a=고유색 비율)
        lod = 몇 단계 먼 모형까지 남길지(0..2), steps = 단계별 건너뛰기 ((행,열),(행,열)), out = 바깥 방향 판단용 점/함수"""
        q = Piece()
        q.kind, q.fn, q.slot, q.closed, q.detail, q.tint, q.w, q.layer, q.tile, q.lod, q.out, q.mirror, q.aoK, q.atlas, q.col = \
            'grid', fn, slot, closed, detail, tint, w or bone('root'), layer, tile, lod, out, mirror, ao, atlas, col
        q.res = res
        q.cu = np.linspace(0, 1, cols + 1) if np.isscalar(cols) else np.asarray(cols, float)
        q.rv = np.linspace(0, 1, rows + 1) if np.isscalar(rows) else np.asarray(rows, float)
        q.steps = steps or ((2, 2), (4, 4))
        self.p.append(q)
        return self

    def solid(self, V, F, slot, N=None, w=None, layer=None, tile=1.0, tint=None, lod=1, mirror=False, ao=1.0, uv=None, angle=40):
        """완성된 덩어리: V 점, F 면(삼각·사각…), N 이 없으면 꺾인 각을 살린 법선"""
        q = Piece()
        q.kind, q.slot, q.w, q.layer, q.tile, q.tint, q.lod, q.mirror, q.aoK = 'solid', slot, w or bone('root'), layer, tile, tint, lod, mirror, ao
        q.V, q.F, q.N, q.uv, q.angle = np.asarray(V, float), [tuple(f) for f in F], N, uv, angle
        self.p.append(q)
        return self


# ───────────── 단단한 물건 (블렌더 모디파이어) ─────────────

def to_bl(P):
    P = np.asarray(P, float)
    return np.stack([P[..., 0], -P[..., 2], P[..., 1]], -1)


def from_bl(P):
    P = np.asarray(P, float)
    return np.stack([P[..., 0], P[..., 2], -P[..., 1]], -1)


def bmod(V, F, bevel=0.0, seg=2, angle=35, subsurf=0, solidify=0.0, smooth=0, decimate=None, weld=0.0, keep_tri=False):
    """게임 좌표 덩어리에 블렌더 모디파이어를 걸어 (V, F, 면 귀퉁이 법선) 으로 돌려줌"""
    me = bpy.data.meshes.new('t')
    me.from_pydata(to_bl(V).tolist(), [], [tuple(int(i) for i in f) for f in F])
    me.update()
    bm = bmesh.new()
    bm.from_mesh(me)
    if weld:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new('t', me)
    bpy.context.scene.collection.objects.link(ob)
    if solidify:
        m = ob.modifiers.new('s', 'SOLIDIFY')
        m.thickness, m.offset = solidify, 0
    if subsurf:
        m = ob.modifiers.new('u', 'SUBSURF')
        m.levels = m.render_levels = subsurf
    if smooth:
        m = ob.modifiers.new('m', 'SMOOTH')
        m.iterations = smooth
    if bevel:
        m = ob.modifiers.new('b', 'BEVEL')
        m.width, m.segments, m.limit_method, m.angle_limit = bevel, seg, 'ANGLE', math.radians(angle)
        m.harden_normals = False
    if decimate:
        m = ob.modifiers.new('d', 'DECIMATE')
        m.ratio = decimate
    dg = bpy.context.evaluated_depsgraph_get()
    e = ob.evaluated_get(dg)
    r = e.to_mesh()
    r.polygons.foreach_set('use_smooth', [True] * len(r.polygons))
    v = np.zeros(len(r.vertices) * 3)
    r.vertices.foreach_get('co', v)
    v = from_bl(v.reshape(-1, 3))
    f = [tuple(p.vertices) for p in r.polygons]
    e.to_mesh_clear()
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me)
    return v, f


def box(w, h, d, at=(0, 0, 0), rot=(0, 0, 0), bevel=0.004, seg=1, taper=1.0):
    """모깎은 상자 (가운데 원점). taper = 윗면 배율"""
    V = np.array([[x * (taper if y > 0 else 1), y, z * (taper if y > 0 else 1)] for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)]) * np.array([w, h, d]) / 2
    F = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    b = min(bevel, min(w, h, d) * 0.42)
    v, f = bmod(V, F, bevel=b, seg=seg) if b > 0 else (V, F)
    return place(v, at, rot), f


def lathe(prof, n=12, at=(0, 0, 0), rot=(0, 0, 0), sx=1.0, sz=1.0, facet=False):
    """돌림 모양: prof = [(반지름, 높이)…] 아래→위. 반지름 0 이면 뾰족하게 닫힘"""
    V, F = [], []
    ring = []
    for r, y in prof:
        if r < 1e-6:
            ring.append([len(V)])
            V.append((0, y, 0))
        else:
            ring.append(list(range(len(V), len(V) + n)))
            V += [(math.sin(PI2 * i / n) * r * sx, y, math.cos(PI2 * i / n) * r * sz) for i in range(n)]
    for a, b in zip(ring, ring[1:]):
        for i in range(n):
            j = (i + 1) % n
            if len(a) == 1 and len(b) == 1:
                continue
            if len(a) == 1:
                F.append((a[0], b[j], b[i]))
            elif len(b) == 1:
                F.append((a[i], a[j], b[0]))
            else:
                F.append((a[i], a[j], b[j], b[i]))
    return place(np.array(V, float), at, rot), F


def tube(pts, rad, n=8, caps=True, up=(0, 0, 1), flat=1.0, twist=0.0):
    """길을 따라 휜 대롱. rad = 반지름(수 또는 점마다), flat = 두 번째 축 배율"""
    P = np.asarray(pts, float)
    m = len(P)
    R = np.broadcast_to(np.asarray(rad, float), (m,)) if np.ndim(rad) < 2 else None
    T = unit(np.gradient(P, axis=0))
    A = np.zeros_like(P)
    a = np.asarray(up, float)
    for i in range(m):
        a = a - T[i] * (a @ T[i])
        if np.linalg.norm(a) < 1e-6:
            a = np.cross(T[i], (1, 0, 0))
        a = unit(a)
        A[i] = a
    B = np.cross(T, A)
    V, F = [], []
    for i in range(m):
        for k in range(n):
            t = PI2 * k / n + twist * i
            V.append(P[i] + (A[i] * math.cos(t) + B[i] * math.sin(t) * flat) * R[i])
    for i in range(m - 1):
        for k in range(n):
            j = (k + 1) % n
            F.append((i * n + k, i * n + j, (i + 1) * n + j, (i + 1) * n + k))
    if caps:
        F.append(tuple(range(n))[::-1])
        F.append(tuple((m - 1) * n + k for k in range(n)))
    return np.array(V), F


def join(*parts):
    V, F, k = [], [], 0
    for v, f in parts:
        V.append(np.asarray(v, float))
        F += [tuple(i + k for i in q) for q in f]
        k += len(v)
    return np.concatenate(V), F


def split_normals(V, F, angle=40):
    """꺾인 모서리는 날카롭게, 완만한 곳은 이어지게. 반환: 펼친 정점·법선·삼각형"""
    FN, area = [], []
    for f in F:
        n = np.zeros(3)
        for i in range(1, len(f) - 1):
            n += np.cross(V[f[i]] - V[f[0]], V[f[i + 1]] - V[f[0]])
        L = np.linalg.norm(n)
        area.append(L)
        FN.append(n / (L + 1e-15))
    FN = np.array(FN)
    at = {}
    for k, f in enumerate(F):
        for i in f:
            at.setdefault(i, []).append(k)
    ca = math.cos(math.radians(angle))
    oV, oN, oS, T, key = [], [], [], [], {}
    for k, f in enumerate(F):
        ids = []
        for i in f:
            n = np.zeros(3)
            for j in at[i]:
                if FN[j] @ FN[k] > ca:
                    n += FN[j] * area[j]
            L = np.linalg.norm(n)
            n = n / L if L > 1e-15 else FN[k]
            kk = (i, *np.round(n, 3))
            if kk not in key:
                key[kk] = len(oV)
                oV.append(V[i])
                oN.append(n)
                oS.append(i)
            ids.append(key[kk])
        for a in range(1, len(ids) - 1):
            T.append((ids[0], ids[a], ids[a + 1]))
    return np.array(oV), np.array(oN), np.array(T, int), np.array(oS, int)


# ───────────── 묶음: 그늘 굽기·그림판·저장 ─────────────

class Kit:
    def __init__(self, name, atlas=None, scale=1.0, ao_dist=0.12, ao_samples=48, skin=True):
        self.name, self.size, self.scale, self.ao_dist, self.spp, self.skin = name, atlas, scale, ao_dist, ao_samples, skin
        self.models, self.ctx = [], {}
        self.t0 = time.time()

    def model(self, name, ctx=()):
        m = Model(name)
        m.ctx = ctx
        self.models.append(m)
        return m

    # 1) 곡면을 뽑음
    def _eval(self, q):
        if q.kind == 'solid':
            q.lv, q.ln, q.tri, q.src = split_normals(q.V, q.F, q.angle)
            if q.N is not None:
                q.ln = unit(q.N[q.src])
            return
        s = self.scale if q.atlas else 1
        W_, H_ = (max(8, int(round(q.res[0] * s))), max(4, int(round(q.res[1] * s)))) if q.atlas else (max(32, 4 * (len(q.cu) - 1)), max(16, 4 * (len(q.rv) - 1)))
        q.W, q.H = W_, H_
        u = (np.arange(W_) + 0.5) / W_
        v = np.linspace(0, 1, H_)
        U, V = np.meshgrid(u, v)
        q.U, q.VV = U, V
        P = np.asarray(q.fn(U, V), float)
        N = _normals(P, q.closed)
        # 바깥쪽 판단
        a = np.linalg.norm(np.cross(np.gradient(P, axis=1), np.gradient(P, axis=0)), axis=-1)
        if q.out is None:
            sg = np.sum(a[..., None] * N * (P - P.reshape(-1, 3).mean(0)))
        else:
            o = q.out(P) if callable(q.out) else (np.asarray(q.out, float) if np.ndim(q.out) else np.zeros(3))
            sg = np.sum(a[..., None] * N * (o if callable(q.out) else np.broadcast_to(o, P.shape)))
        q.sg = 1.0 if sg >= 0 else -1.0
        N = N * q.sg
        q.P, q.N = P, N
        # 게임에 보낼 그물
        LU, LV = np.meshgrid(q.cu, q.rv)
        q.LP = np.asarray(q.fn(LU, LV), float)
        fx, fy = q.cu * W_ - 0.5, q.rv * (H_ - 1)
        LN = self._samp(N, fx, fy, q.closed)
        q.LN = unit(LN)
        if q.detail is not None:
            D = np.asarray(q.detail(U, V, P), float)
            q.HP = P + N * D[..., None]
            q.HN = _normals(q.HP, q.closed) * q.sg
        else:
            q.HP, q.HN = P, N

    @staticmethod
    def _samp(A, fx, fy, closed):
        H, W_ = A.shape[:2]
        x0 = np.floor(fx).astype(int)
        tx = (fx - x0)[None, :, None]
        x1 = x0 + 1
        x0, x1 = (x0 % W_, x1 % W_) if closed else (np.clip(x0, 0, W_ - 1), np.clip(x1, 0, W_ - 1))
        y0 = np.clip(np.floor(fy).astype(int), 0, H - 1)
        ty = (fy - y0)[:, None, None]
        y1 = np.clip(y0 + 1, 0, H - 1)
        A = A if A.ndim == 3 else A[..., None]
        r = (A[y0][:, x0] * (1 - tx) + A[y0][:, x1] * tx) * (1 - ty) + (A[y1][:, x0] * (1 - tx) + A[y1][:, x1] * tx) * ty
        return r

    # 2) 그늘 굽기 (Cycles)
    def _obj(self, q, name, coll):
        if q.kind == 'solid':
            V = q.lv
            F = q.tri.tolist()
        else:
            st = 2 if (q.atlas and q.W > 48) else 1
            r = np.arange(0, q.H, st)
            if r[-1] != q.H - 1:
                r = np.append(r, q.H - 1)
            c = np.arange(0, q.W, st)
            A = (q.HP if q.atlas else q.P)[r][:, c]
            q.aor, q.aoc = r, c
            V = A.reshape(-1, 3)
            h, w = A.shape[:2]
            I = np.arange(h * w).reshape(h, w)
            J = np.concatenate([I, I[:, :1]], 1) if q.closed else I
            a, b, cc, d = J[:-1, :-1].ravel(), J[:-1, 1:].ravel(), J[1:, 1:].ravel(), J[1:, :-1].ravel()
            F = np.stack([a, b, cc, d] if q.sg > 0 else [d, cc, b, a], 1).tolist()
        me = bpy.data.meshes.new(name)
        me.from_pydata(to_bl(V).tolist(), [], F)
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
        me.color_attributes.new('AO', 'FLOAT_COLOR', 'POINT')
        me.color_attributes.active_color_index = 0
        me.update()
        ob = bpy.data.objects.new(name, me)
        ob.data.materials.append(self.mat)
        coll.objects.link(ob)
        return ob

    def _bake(self):
        sc = bpy.context.scene
        sc.render.engine = 'CYCLES'
        try:
            pr = bpy.context.preferences.addons['cycles'].preferences
            pr.compute_device_type = 'ONEAPI'
            pr.get_devices()
            for d in pr.devices:
                d.use = True
            sc.cycles.device = 'GPU'
        except Exception as e:
            log('GPU 없음', e)
        sc.cycles.samples = self.spp
        if not sc.world:
            sc.world = bpy.data.worlds.new('w')
        sc.world.light_settings.distance = self.ao_dist
        self.mat = bpy.data.materials.new('ao')
        self.mat.use_nodes = True
        coll = sc.collection
        byname = {m.name: m for m in self.models}
        for m in self.models:
            obs = [(q, self._obj(q, f'{m.name}_{i}', coll)) for i, q in enumerate(m.p)]
            ctx = [self._obj(q, f'ctx_{c}', coll) for c in m.ctx for q in byname[c].p]
            bpy.ops.object.select_all(action='DESELECT')
            for _, o in obs:
                o.select_set(True)
            bpy.context.view_layer.objects.active = obs[0][1]
            bpy.ops.object.bake(type='AO', target='VERTEX_COLORS')
            for q, o in obs:
                at = o.data.color_attributes['AO']
                c = np.zeros(len(at.data) * 4, np.float32)
                at.data.foreach_get('color', c)
                a = np.clip(c.reshape(-1, 4)[:, 0], 0, 1) ** q.aoK
                if q.kind == 'solid':
                    # 다른 덩어리 속에 묻힌 정점은 그늘 값이 0 → 둘레의 드러난 정점 값으로 메움
                    a = a.copy()
                    for _ in range(4):
                        low = a < 0.12
                        if not low.any():
                            break
                        s, c_ = np.zeros(len(a)), np.zeros(len(a))
                        for i, j in ((0, 1), (1, 2), (2, 0), (1, 0), (2, 1), (0, 2)):
                            ok = a[q.tri[:, j]] >= 0.12
                            np.add.at(s, q.tri[ok, i], a[q.tri[ok, j]])
                            np.add.at(c_, q.tri[ok, i], 1)
                        a = np.where(low & (c_ > 0), s / np.maximum(c_, 1), a)
                    q.ao = np.maximum(a, 0.3)
                else:
                    A = a.reshape(len(q.aor), len(q.aoc))
                    st = q.aoc[1] - q.aoc[0] if len(q.aoc) > 1 else 1
                    q.AO = self._samp(A, np.arange(q.W) / st, np.interp(np.arange(q.H), q.aor, np.arange(len(q.aor))), q.closed)[..., 0]
            for o in [o for _, o in obs] + ctx:
                me = o.data
                bpy.data.objects.remove(o)
                bpy.data.meshes.remove(me)
        log('그늘', round(time.time() - self.t0, 1), 's')

    # 3) 그림판
    def _pack(self):
        R = [q for m in self.models for q in m.p if q.kind == 'grid' and q.atlas]
        W_, H_ = self.size
        x = y = GUT * 2
        row = 0
        for q in sorted(R, key=lambda q: (-q.H, -q.W)):
            w, h = q.W + 2 * GUT, q.H + 2 * GUT
            if x + w > W_:
                x, y, row = 0, y + row, 0
            q.ax, q.ay = x + GUT, y + GUT
            x += w
            row = max(row, h)
        used = y + row
        log('그림판', f'{W_}x{H_}', '쓴 높이', used, '조각', len(R))
        if used > H_:
            raise RuntimeError(f'그림판이 넘침: {used} > {H_}')
        nrm = np.zeros((H_, W_, 3), np.float32)
        nrm[:] = (128 / 255, 128 / 255, 1)
        col = np.zeros((H_, W_, 4), np.float32)
        col[:] = (0.4, 0.4, 0.4, 1)
        for q in R:
            n, c = self._texels(q)
            mode = 'wrap' if q.closed else 'edge'
            pad = lambda A: np.pad(np.pad(A, ((0, 0), (GUT, GUT), (0, 0)), mode), ((GUT, GUT), (0, 0), (0, 0)), 'edge')
            s = (slice(q.ay - GUT, q.ay + q.H + GUT), slice(q.ax - GUT, q.ax + q.W + GUT))
            nrm[s], col[s] = pad(n), pad(c)
        self.nrm, self.colr = nrm, col

    def _texels(self, q):
        # 성긴 그물을 그림판 칸마다 되살려, 촘촘한 겉면과의 기울기 차이를 적음
        fx = np.interp(q.U[0], q.cu, np.arange(len(q.cu)))
        fy = np.interp(q.VV[:, 0], q.rv, np.arange(len(q.rv)))
        N = unit(self._samp(q.LN, fx, fy, False))
        i = np.clip(fx.astype(int), 0, len(q.cu) - 2)
        j = np.clip(fy.astype(int), 0, len(q.rv) - 2)
        tx, ty = (fx - i)[None, :, None], (fy - j)[:, None, None]
        L = q.LP
        a, b, c, d = L[j][:, i], L[j][:, i + 1], L[j + 1][:, i], L[j + 1][:, i + 1]
        du = (b - a) * (1 - ty) + (d - c) * ty
        dv = (c - a) * (1 - tx) + (d - b) * tx
        du -= N * np.sum(du * N, -1, keepdims=True)
        dv -= N * np.sum(dv * N, -1, keepdims=True)
        # u, v 가 늘어나는 방향 (셰이더가 화면 미분으로 얻는 축과 같음)
        T = np.cross(dv, N)
        T *= np.sign(np.sum(T * du, -1, keepdims=True) + 1e-20)
        B = np.cross(N, du)
        B *= np.sign(np.sum(B * dv, -1, keepdims=True) + 1e-20)
        T, B = unit(T), unit(B)
        h = q.HN
        tb = np.sum(T * B, -1)
        ht, hb, hn = np.sum(h * T, -1), np.sum(h * B, -1), np.sum(h * N, -1)
        det = np.maximum(1 - tb * tb, 0.08)
        mx, my = (ht - tb * hb) / det, (hb - tb * ht) / det
        L_ = np.sqrt(mx * mx + my * my + np.maximum(hn, 0.05) ** 2)
        mx, my = np.clip(mx / L_, -0.95, 0.95), np.clip(my / L_, -0.95, 0.95)
        bad = np.linalg.norm(du, axis=-1) < 1e-9
        mx[bad] = my[bad] = 0
        n = np.stack([mx * 0.5 + 128 / 255, my * 0.5 + 128 / 255, np.clip(q.AO, 0, 1)], -1)
        t = np.ones(q.U.shape + (4,))
        t[..., 3] = 0
        if q.tint is not None:
            r = np.asarray(q.tint(q.U, q.VV, q.HP, q.HN), float)
            t[..., :r.shape[-1]] = r
        t[..., :3] *= q.col
        k = t[..., 3:4]
        rgb = np.clip(t[..., :3] * (0.4 * (1 - k) + k), 0, 1)   # 배율은 0.4 = 1.0, 고유색은 그대로
        q.TINT = t
        return n.astype(np.float32), np.concatenate([rgb, 1 - k * 0.5], -1).astype(np.float32)

    def _save_img(self, A, path, q, alpha):
        H_, W_ = A.shape[:2]
        im = bpy.data.images.new('o', W_, H_, alpha=alpha, float_buffer=False)
        im.colorspace_settings.name = 'Non-Color'
        im.alpha_mode = 'CHANNEL_PACKED'
        px = np.ones((H_, W_, 4), np.float32)
        px[..., :A.shape[2]] = A
        im.pixels.foreach_set(px[::-1].ravel())
        s = bpy.context.scene.render.image_settings
        s.file_format, s.color_mode, s.quality = 'WEBP', 'RGBA' if alpha else 'RGB', q
        s.color_management = 'OVERRIDE'
        s.view_settings.view_transform = 'Raw'
        s.display_settings.display_device = 'sRGB'
        im.file_format = 'WEBP'
        im.filepath_raw = path
        im.save(quality=q)
        log(os.path.basename(path), round(os.path.getsize(path) / 1e6, 2), 'MB')
        bpy.data.images.remove(im)

    # 4) 저장
    def _rows(self, q, k):
        """k 단계 모형이 쓰는 행·열"""
        def sub(n, s):
            r = list(range(0, n, s))
            if r[-1] != n - 1:
                r.append(n - 1)
            return r
        R, C = len(q.rv), len(q.cu)
        if k == 0:
            return list(range(R)), list(range(C))
        s = q.steps[k - 1]
        return (s[0] if isinstance(s[0], (list, tuple)) else sub(R, s[0])), (s[1] if isinstance(s[1], (list, tuple)) else sub(C, s[1]))

    def _emit(self, q, mirrored):
        """(정점 묶음, 단계별 삼각형)"""
        o = {}
        if q.kind == 'solid':
            P, N, tr = q.lv.copy(), q.ln.copy(), q.tri
            n = len(P)
            uv = np.zeros((n, 2))
            if q.layer:
                if q.uv is not None:
                    uv = np.asarray(q.uv, float)[q.src]
                else:
                    a = np.abs(N)
                    x = np.where(((a[:, 0] >= a[:, 1]) & (a[:, 0] >= a[:, 2]))[:, None], P[:, [2, 1]], np.where((a[:, 1] >= a[:, 2])[:, None], P[:, [0, 2]], P[:, [0, 1]]))
                    uv = x / LAYER_SIZE[q.layer]
                uv = uv * q.tile
            c = np.ones((n, 3)) if q.tint is None else np.broadcast_to(np.asarray(q.tint(P, N) if callable(q.tint) else q.tint, float), (n, 3))
            o['c'] = c * q.ao[:, None]
            o['k'] = np.zeros((n, 2))
            lods = [tr if k <= q.lod else tr[:0] for k in range(3)]
        else:
            R, C = q.LP.shape[:2]
            P, N = q.LP.reshape(-1, 3).copy(), q.LN.reshape(-1, 3).copy()
            n = len(P)
            if q.atlas:
                kx = (q.ax + q.cu * q.W) / self.size[0]
                ky = (q.ay + 0.5 + q.rv * (q.H - 1)) / self.size[1]
                o['k'] = np.stack(np.meshgrid(kx, ky), -1).reshape(-1, 2)
                o['c'] = np.ones((n, 3))
            else:
                o['k'] = np.zeros((n, 2))
                fx, fy = q.cu * q.W - 0.5, q.rv * (q.H - 1)
                a = self._samp(q.AO, fx, fy, q.closed)[..., :1].reshape(-1, 1)
                t = 1.0
                if q.tint is not None:
                    LU, LV = np.meshgrid(q.cu, q.rv)
                    t = np.asarray(q.tint(LU, LV, q.LP, q.LN), float)[..., :3].reshape(-1, 3)
                o['c'] = np.broadcast_to(a * t * q.col, (n, 3))
            uv = np.zeros((n, 2))
            if q.layer:
                # 결은 겉면 길이대로 (가장 굵은 둘레 기준)
                g = np.linalg.norm(np.diff(q.P, axis=1), axis=-1).sum(1).max() * (q.W / max(1, q.W - 1))
                h = np.linalg.norm(np.diff(q.P, axis=0), axis=-1).sum(0).max()
                S = LAYER_SIZE[q.layer]
                ku = max(1, round(g / S * q.tile)) if q.closed else g / S * q.tile
                uv = np.stack(np.meshgrid(q.cu * ku, q.rv * h / S * q.tile), -1).reshape(-1, 2)
            I = np.arange(n).reshape(R, C)
            lods = []
            for k in range(3):
                if k > q.lod:
                    lods.append(np.zeros((0, 3), int))
                    continue
                r, c = self._rows(q, k)
                J = I[r][:, c]
                a, b, cc, d = J[:-1, :-1].ravel(), J[:-1, 1:].ravel(), J[1:, 1:].ravel(), J[1:, :-1].ravel()
                t = np.concatenate([np.stack([a, b, cc], 1), np.stack([a, cc, d], 1)])
                if q.sg < 0:
                    t = t[:, ::-1]
                A = P[t]
                ar = np.linalg.norm(np.cross(A[:, 1] - A[:, 0], A[:, 2] - A[:, 0]), axis=1)
                lods.append(t[ar > 1e-10])
        o['P'], o['N'], o['t'] = P, N, uv
        o['L'] = np.full(n, LAYERS.index(q.layer) + 1 if q.layer else 0)
        w = np.asarray(q.w(P), float) if self.skin else np.zeros((n, 20))
        if mirrored:
            o['P'], o['N'] = P * (-1, 1, 1), N * (-1, 1, 1)
            w = w[:, SWAP]
            lods = [t[:, ::-1] for t in lods]
        o['w'] = w
        return o, lods

    def finish(self, outdir):
        for m in self.models:
            for q in m.p:
                self._eval(q)
        log('곡면', round(time.time() - self.t0, 1), 's')
        self._bake()
        if self.size:
            self._pack()
            self._save_img(self.nrm, os.path.join(outdir, f'{self.name}_nrm.webp'), 90, False)
            self._save_img(self.colr, os.path.join(outdir, f'{self.name}_col.webp'), 90, True)
        head = dict(version=1, atlas=self.size, models=[])
        blob = bytearray()

        def put(a):
            while len(blob) % 4:
                blob.append(0)
            o = len(blob)
            blob.extend(a.tobytes())
            return o

        total = [0, 0, 0]
        for m in self.models:
            slots, acc, L, k = [], [], [[], [], []], 0
            for q in m.p:
                for mir in ((False, True) if q.mirror else (False,)):
                    o, lods = self._emit(q, mir)
                    if q.slot not in slots:
                        slots.append(q.slot)
                    o['s'] = np.full(len(o['P']), slots.index(q.slot))
                    acc.append(o)
                    for i in range(3):
                        L[i].append(lods[i] + k)
                    k += len(o['P'])
            A = {key: np.concatenate([o[key] for o in acc]) for key in acc[0]}
            P = A['P']
            lo, hi = P.min(0), P.max(0)
            sc = np.maximum(hi - lo, 1e-6)
            e = dict(n=m.name, slots=slots, nv=k, lo=[round(float(x), 5) for x in lo], sc=[round(float(x), 6) for x in sc])
            pq = np.zeros((k, 4), np.uint16)
            pq[:, :3] = np.round((P - np.array(e['lo'])) / np.array(e['sc']) * 65535).clip(0, 65535)
            pq[:, 3] = A['s'] + (A['L'] << 8)
            e['p'] = put(pq)
            nq = np.zeros((k, 4), np.int8)
            nq[:, :3] = np.round(unit(A['N']) * 127)
            e['m'] = put(nq)
            cq = np.full((k, 4), 255, np.uint8)
            cq[:, :3] = np.round(np.clip(A['c'] / 1.6, 0, 1) * 255)
            e['c'] = put(cq)
            e['t'] = put(np.round(np.clip(A['t'], -31, 31) * 1024).astype(np.int16))
            e['k'] = put(np.round(np.clip(A['k'], 0, 1) * 65535).astype(np.uint16))
            if self.skin:
                w = A['w'] / (A['w'].sum(1, keepdims=True) + 1e-9)
                top = np.argsort(-w, axis=1)[:, :4]
                ww = np.take_along_axis(w, top, 1)
                ww = ww / (ww.sum(1, keepdims=True) + 1e-9)
                wq = np.floor(ww * 255 + 0.5).astype(int)
                wq[:, 0] += 255 - wq.sum(1)
                e['j'] = put(top.astype(np.uint8))
                e['w'] = put(wq.astype(np.uint8))
            e['i'] = []
            for i in range(3):
                t = np.concatenate(L[i]) if L[i] else np.zeros((0, 3), int)
                total[i] += len(t)
                e['i'].append([put(t.astype(np.uint16)), int(len(t) * 3)])
            head['models'].append(e)
            log(f"{m.name:22s} 점 {k:5d}  삼각형 {e['i'][0][1] // 3:5d} {e['i'][1][1] // 3:5d} {e['i'][2][1] // 3:5d}  {slots}")
        js = json.dumps(head, ensure_ascii=False, separators=(',', ':')).encode('utf8')
        js += b' ' * (-len(js) % 4)
        raw = b'JKIT' + struct.pack('<I', len(js)) + js + bytes(blob)
        path = os.path.join(outdir, f'{self.name}.kit.gz')
        with open(path, 'wb') as f:
            f.write(gzip.compress(raw, 9, mtime=0))
        log('저장', path, round(len(raw) / 1e6, 2), '→', round(os.path.getsize(path) / 1e6, 2), 'MB', '합', total, round(time.time() - self.t0, 1), 's')

    # ───────────── 미리보기 ─────────────

    def show(self, shots, path, size=(1600, 900), cam=(0, 1.0, 6.0), look=(0, 0.9, 0), fov=22, spp=32):
        """shots = [(모형 이름들, 색 사전, 옮김, y회전)] 을 한 장에 그림. finish 다음에 부름"""
        byname = {m.name: m for m in self.models}
        sc = bpy.context.scene
        for o in list(bpy.data.objects):
            bpy.data.objects.remove(o)
        mat = bpy.data.materials.new('show')
        mat.use_nodes = True
        nt = mat.node_tree
        bs = nt.nodes['Principled BSDF']
        bs.inputs['Roughness'].default_value = 0.8
        at = nt.nodes.new('ShaderNodeVertexColor')
        at.layer_name = 'Col'
        nt.links.new(at.outputs['Color'], bs.inputs['Base Color'])
        for names, colors, at_, ry in shots:
            for nm in names:
                if nm not in byname:
                    log('없는 모형', nm)
                    continue
                for q in byname[nm].p:
                    sl = q.slot
                    base = lin(sl[1:]) if sl[1:2] == '#' else lin(colors.get(sl, '#c8c0b0'))
                    for mir in ((False, True) if q.mirror else (False,)):
                        if q.kind == 'solid':
                            V, F = q.lv.copy(), q.tri
                            t = np.ones((len(V), 3)) if q.tint is None else np.broadcast_to(np.asarray(q.tint(q.lv, q.ln) if callable(q.tint) else q.tint, float), (len(V), 3))
                            c = base * t * q.ao[:, None]
                        else:
                            A = q.HP
                            H_, W_ = A.shape[:2]
                            V = A.reshape(-1, 3).copy()
                            I = np.arange(H_ * W_).reshape(H_, W_)
                            J = np.concatenate([I, I[:, :1]], 1) if q.closed else I
                            F = np.stack([J[:-1, :-1].ravel(), J[:-1, 1:].ravel(), J[1:, 1:].ravel(), J[1:, :-1].ravel()] if q.sg > 0 else
                                         [J[1:, :-1].ravel(), J[1:, 1:].ravel(), J[:-1, 1:].ravel(), J[:-1, :-1].ravel()], 1)
                            if hasattr(q, 'TINT'):
                                k = q.TINT[..., 3:4]
                                g = np.clip(q.TINT[..., :3] * (0.4 * (1 - k) + k), 0, 1)      # 셰이더와 같은 식
                                c = (base * g * 2.5 * (1 - k) + g * k) * mix(0.25, 1.0, q.AO[..., None])
                            else:
                                t = 1.0 if q.tint is None else np.asarray(q.tint(q.U, q.VV, q.P, q.N), float)[..., :3]
                                c = np.broadcast_to(base * t * q.col * q.AO[..., None], q.P.shape)
                            c = c.reshape(-1, 3)
                        if mir:
                            V = V * (-1, 1, 1)
                            F = F[:, ::-1]
                        V = roty(V, ry) + np.asarray(at_, float)
                        me = bpy.data.meshes.new('s')
                        me.from_pydata(to_bl(V).tolist(), [], F.tolist())
                        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
                        ca = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
                        ca.data.foreach_set('color', np.concatenate([np.clip(c, 0, 1), np.ones((len(c), 1))], 1).astype(np.float32).ravel())
                        if q.kind == 'solid':
                            me.normals_split_custom_set_from_vertices(to_bl(q.ln * ((-1, 1, 1) if mir else 1) if not ry else roty(q.ln * ((-1, 1, 1) if mir else 1), ry)).tolist())
                        me.materials.append(mat)
                        ob = bpy.data.objects.new('s', me)
                        sc.collection.objects.link(ob)
        # 바닥·빛·카메라
        me = bpy.data.meshes.new('fl')
        me.from_pydata([(-30, -30, 0), (30, -30, 0), (30, 30, 0), (-30, 30, 0)], [], [(0, 1, 2, 3)])
        fl = bpy.data.objects.new('fl', me)
        fm = bpy.data.materials.new('fl')
        fm.use_nodes = True
        fm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.32, 0.29, 0.25, 1)
        me.materials.append(fm)
        sc.collection.objects.link(fl)
        sun = bpy.data.lights.new('sun', 'SUN')
        sun.energy, sun.angle, sun.color = 3.6, 0.03, (1, 0.93, 0.82)
        so = bpy.data.objects.new('sun', sun)
        so.rotation_euler = (math.radians(48), 0, math.radians(38))
        sc.collection.objects.link(so)
        sc.world.use_nodes = True
        sc.world.node_tree.nodes['Background'].inputs[0].default_value = (0.42, 0.52, 0.66, 1)
        sc.world.node_tree.nodes['Background'].inputs[1].default_value = 0.75
        cd = bpy.data.cameras.new('c')
        cd.angle = math.radians(fov)
        co = bpy.data.objects.new('c', cd)
        from mathutils import Vector
        a, b = Vector(to_bl(np.array(cam, float))), Vector(to_bl(np.array(look, float)))
        co.location = a
        co.rotation_euler = (b - a).to_track_quat('-Z', 'Y').to_euler()
        sc.collection.objects.link(co)
        sc.camera = co
        sc.render.engine = 'CYCLES'
        sc.cycles.samples = spp
        sc.cycles.use_denoising = True
        sc.render.resolution_x, sc.render.resolution_y = size
        sc.render.resolution_percentage = 100
        s = sc.render.image_settings
        s.color_management = 'FOLLOW_SCENE'
        s.file_format, s.color_mode, s.quality = 'JPEG', 'RGB', 90
        sc.view_settings.view_transform = 'AgX'
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True)
        log('그림', path, round(time.time() - self.t0, 1), 's')


def fresh():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    import addon_utils
    addon_utils.enable('cycles')


def run(logpath, fn):
    open_log(logpath)
    try:
        fresh()
        fn()
        log('DONE')
    except Exception:
        log('실패', traceback.format_exc())
    _log.close()
