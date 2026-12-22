"""
나무·풀·바위 만들기 (블렌더 4.5).
  1) 잎사귀 그림판: 잎 한 장 한 장을 형상으로 만들어 위에서 내려다본 8칸 그림 (leaf_<칸>.png, 투명 배경)
  2) nature.glb: 줄기·가지(bark), 잎 카드(leaf=계절 따라 물듦, ever=늘푸른잎), 바위(rock), 대나무(culm)
     이름은 에셋 id, 먼 거리용은 뒤에 _far

  blender-launcher --background --factory-startup --python tools/blender/build_nature.py -- <그림 폴더> <nature.glb> [atlas|glb]
"""
import bpy, addon_utils, math, os, sys, time, traceback
import numpy as np

argv = sys.argv[sys.argv.index('--') + 1:]
OUT, GLB = argv[0], argv[1]
WHAT = argv[2] if len(argv) > 2 else 'all'
os.makedirs(OUT, exist_ok=True)
LOG = open(os.path.join(OUT, f'nature_{WHAT}.log'), 'w', encoding='utf8')
PI2 = math.tau


def log(*a):
    LOG.write(' '.join(str(x) for x in a) + '\n')
    LOG.flush()


def unit(v):
    v = np.asarray(v, float)
    return v / (np.linalg.norm(v) + 1e-9)


class Mesh:
    """정점·삼각/사각면·법선·uv·색 모음 (z 위)"""

    def __init__(self):
        self.v, self.n, self.uv, self.c, self.f = [], [], [], [], []
        self.k = 0

    def add(self, v, f, uv=None, c=(1, 1, 1), n=None):
        v = np.asarray(v, float)
        m = len(v)
        self.v.append(v)
        self.uv.append(np.zeros((m, 2)) if uv is None else np.asarray(uv, float))
        self.c.append(np.broadcast_to(np.asarray(c, float), (m, 3)))
        self.n.append(np.zeros((m, 3)) if n is None else np.asarray(n, float))
        self.f += [tuple(int(i) + self.k for i in q) for q in f]
        self.k += m

    def object(self, name, mat, use_n=True):
        v, n, uv, c = (np.concatenate(a) for a in (self.v, self.n, self.uv, self.c))
        me = bpy.data.meshes.new(name)
        me.from_pydata(v.tolist(), [], self.f)
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
        ul = me.uv_layers.new(name='UVMap')
        li = np.zeros(len(me.loops), int)
        me.loops.foreach_get('vertex_index', li)
        ul.data.foreach_set('uv', uv[li].astype(np.float32).ravel())
        at = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
        at.data.foreach_set('color', np.concatenate([c, np.ones((len(c), 1))], 1).astype(np.float32).ravel())
        me.color_attributes.active_color = at
        me.update()
        if use_n:
            me.normals_split_custom_set_from_vertices((n / (np.linalg.norm(n, axis=1)[:, None] + 1e-9)).tolist())
        ob = bpy.data.objects.new(name, me)
        ob.data.materials.append(bpy.data.materials.get(mat) or bpy.data.materials.new(mat))
        bpy.context.scene.collection.objects.link(ob)
        return ob


# ───────────────────────── 1. 잎사귀 그림판 ─────────────────────────

def leaf(m, p, ang, L, W, col, tilt=0.0, roll=0.0, tip=1.6, seg=4, wavy=0.0, curl=0.0):
    """잎 한 장: 가운데 잎맥을 따라 살짝 접힌 잎몸. p = 잎자루 자리, ang = 뻗는 방향(평면)"""
    t = np.linspace(0, 1, seg + 1)
    w = W * np.sin(np.pi * t ** (1 / tip * 1.25)) ** 0.85
    if wavy:
        w = w * (1 + wavy * np.sin(t * 22))
    z = np.sin(tilt) * t * L - curl * t * t * L
    x = t * L * math.cos(tilt)
    mid = np.stack([x, np.zeros_like(x), z], 1)
    fold = 0.35 * w
    lf = np.stack([x, w * math.cos(roll), z + fold + w * math.sin(roll)], 1)
    rt = np.stack([x, -w * math.cos(roll), z + fold - w * math.sin(roll)], 1)
    c, s = math.cos(ang), math.sin(ang)
    R = np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]])
    v = np.concatenate([lf, mid, rt]) @ R + np.asarray(p)
    n = seg + 1
    f = [(i, i + n, i + n + 1, i + 1) for i in range(seg)] + [(i + n, i + 2 * n, i + 2 * n + 1, i + n + 1) for i in range(seg)]
    cc = np.asarray(col)[None, :] * np.concatenate([np.full(n, 1.06), np.full(n, 0.86), np.full(n, 0.95)])[:, None] * (0.86 + 0.2 * np.tile(t, 3))[:, None]
    m.add(v, f, c=cc)


def twig(m, a, b, w, col=(0.42, 0.34, 0.26)):
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = unit(b - a)
    s = np.array([-d[1], d[0], 0]) * w
    m.add([a - s, a + s, b + s * 0.5, b - s * 0.5], [(0, 1, 2, 3)], c=col)


def cell_broad(r, m, size=0.085, wide=0.4, n=330, tone=(1.0, 1.08, 0.9), wavy=0.0, tip=1.7):
    twig(m, (0.5, 0.02, 0), (0.5, 0.7, 0), 0.007)
    for i in range(9):
        y = 0.12 + i * 0.075
        s = 1 if i % 2 else -1
        L = 0.40 - abs(y - 0.42) * 0.35
        twig(m, (0.5, y, 0), (0.5 + s * L, y + L * 0.5, 0.01), 0.004)
    k = 0
    while k < n:
        a, d = r.random() * PI2, math.sqrt(r.random())
        lump = 0.465 - size * 0.8 + 0.045 * math.sin(a * 5 + 1.0) + 0.03 * math.sin(a * 9 + 2.0)
        x, y = 0.5 + math.cos(a) * d * lump, 0.52 + math.sin(a) * d * lump
        out = math.atan2(y - 0.18, x - 0.5) + r.standard_normal() * 0.75
        z = 0.02 + r.random() * 0.16 * (1.1 - d * 0.6)
        b = 0.62 + 0.5 * z / 0.18 + r.standard_normal() * 0.13
        hue = r.standard_normal() * 0.06
        L = size * (0.75 + r.random() * 0.5)
        leaf(m, (x, y, z), out, L, L * wide * 0.5, np.array([tone[0] + hue, tone[1], tone[2] - hue]) * b, tilt=r.standard_normal() * 0.35, roll=r.standard_normal() * 0.5, tip=tip, wavy=wavy, seg=7 if wavy else 4)
        k += 1


def cell_pine(r, m):
    tufts = []
    for i in range(52):
        a, d = r.random() * PI2, math.sqrt(r.random()) * 0.375
        tufts.append((0.5 + math.cos(a) * d, 0.5 + math.sin(a) * d * 0.95, r.random() * 0.12))
    for x, y, z in tufts:
        twig(m, (0.5 + (x - 0.5) * 0.55, 0.36 + (y - 0.5) * 0.5, 0), (x, y, z), 0.004, (0.5, 0.36, 0.24))
        up = math.atan2(y - 0.3, x - 0.5)
        base = 0.72 + z * 3.2 + r.standard_normal() * 0.07
        for _ in range(95):
            a = up + r.standard_normal() * 1.15
            L = 0.085 + r.random() * 0.05
            q = np.array([math.cos(a), math.sin(a), 0]) * L
            w = np.array([-math.sin(a), math.cos(a), 0]) * 0.0021
            p = np.array([x, y, z + r.random() * 0.03])
            c = np.array([0.92, 1.08, 0.86]) * base * (0.8 + r.random() * 0.45)
            m.add([p - w, p + w, p + q + (0, 0, 0.02)], [(0, 1, 2)], c=[c * 0.62, c * 0.62, c * 1.12])


def cell_willow(r, m):
    # 가로 1 : 세로 1 로 굽지만 게임에서는 세로로 늘려 쓰므로 잎 길이를 줄여 둠
    for i in range(9):
        x0 = 0.08 + 0.84 * (i + 0.5) / 9 + r.standard_normal() * 0.02
        end = 0.03 + r.random() * 0.3
        ph, z = r.random() * 6, r.random() * 0.1
        y = 0.99
        b = 0.78 + z * 3
        pts = []
        while y > end:
            pts.append((x0 + math.sin(y * 3 + ph) * 0.022, y, z))
            y -= 0.011
        for a, c in zip(pts[:-1], pts[1:]):
            twig(m, a, c, 0.0018, (0.8, 0.78, 0.42))
        for j, p in enumerate(pts):
            s = 1 if j % 2 else -1
            t = 1 - (p[1] - end) / (0.99 - end)
            L = (0.052 + r.random() * 0.018) * (0.75 if t > 0.93 else 1)
            leaf(m, p, -math.pi / 2 + s * (0.5 + r.standard_normal() * 0.22), L, L * 0.105, np.array([1.04, 1.08, 0.78]) * b * (0.82 + r.random() * 0.38), roll=r.standard_normal() * 0.5, tip=1.5, seg=3)


def cell_bamboo(r, m):
    for i in range(17):
        a = -0.3 + r.random() * (math.pi + 0.6)
        d = 0.10 + r.random() * 0.22
        x, y = 0.5 + math.cos(a) * d, 0.44 + math.sin(a) * d
        z = r.random() * 0.14
        twig(m, (0.5, 0.3, 0), (x, y, z), 0.003, (0.7, 0.75, 0.4))
        for j in range(6):
            g = a + (j - 2.5) * 0.36 + r.standard_normal() * 0.15 - math.cos(a) * 0.45
            L = 0.17 + r.random() * 0.08
            leaf(m, (x, y, z + j * 0.004), g, L, L * 0.075, np.array([1.0, 1.1, 0.8]) * (0.66 + z * 3.4) * (0.84 + r.random() * 0.34), roll=r.standard_normal() * 0.45, tip=1.25, seg=5)


def cell_grass(r, m):
    for i in range(120):
        x = 0.5 + r.standard_normal() * 0.13
        lean = (x - 0.5) * 1.8 + r.standard_normal() * 0.24
        H = 0.45 + r.random() * 0.5
        w = 0.0045 + r.random() * 0.005
        z = r.random() * 0.1
        t = np.linspace(0, 1, 7)
        px = x + lean * t * t * H * 0.62
        py = H * (t - 0.18 * abs(lean) * t * t)
        ww = w * (1 - t ** 2.2 * 0.95)
        b = (0.7 + z * 3.4) * (0.84 + r.random() * 0.32)
        dry = r.random() < 0.13
        tip = np.array([1.35, 1.2, 0.8]) if dry else np.array([1.02, 1.12, 0.74])
        c = (0.42 + 0.7 * t)[:, None] * tip[None, :] * b
        v = np.concatenate([np.stack([px - ww, py, np.full(7, z)], 1), np.stack([px + ww, py, np.full(7, z)], 1)])
        m.add(v, [(j, j + 7, j + 8, j + 1) for j in range(6)], c=np.concatenate([c, c]))


def cell_flower(r, m):
    # 동백: 겹쳐 핀 붉은 꽃잎과 노란 꽃술
    for ring, (n, L, z) in enumerate(((7, 0.42, 0.0), (6, 0.31, 0.05))):
        for i in range(n):
            a = (i + ring * 0.5) / n * PI2 + r.standard_normal() * 0.06
            leaf(m, (0.5, 0.5, z), a, L, L * 0.40, np.array([1.62, 0.10, 0.14]) * (0.85 + r.random() * 0.3), tilt=0.2 + ring * 0.25, tip=1.0, seg=6)
    for i in range(70):
        a, d = r.random() * PI2, math.sqrt(r.random()) * 0.085
        x, y = 0.5 + math.cos(a) * d, 0.5 + math.sin(a) * d
        t = np.linspace(0, PI2, 7)[:-1]
        m.add(np.stack([x + np.cos(t) * 0.012, y + np.sin(t) * 0.012, np.full(6, 0.2 + r.random() * 0.02)], 1), [tuple(range(6))], c=np.array([2.0, 1.45, 0.25]) * (0.8 + r.random() * 0.3))


CELLS = [
    ('broad', lambda r, m: cell_broad(r, m)),
    ('oak', lambda r, m: cell_broad(r, m, size=0.15, wide=0.52, n=150, tone=(1.02, 1.06, 0.84), wavy=0.16, tip=2.1)),
    ('pine', cell_pine),
    ('willow', cell_willow),
    ('bamboo', cell_bamboo),
    ('camellia', lambda r, m: cell_broad(r, m, size=0.13, wide=0.56, n=190, tone=(0.96, 1.08, 0.92), tip=1.5)),
    ('grass', cell_grass),
    ('flower', cell_flower),
]


def bake_atlas():
    for i, (name, fn) in enumerate(CELLS):
        t0 = time.time()
        bpy.ops.wm.read_factory_settings(use_empty=True)
        addon_utils.enable('cycles')
        sc = bpy.context.scene
        sc.render.engine = 'CYCLES'
        try:
            p = bpy.context.preferences.addons['cycles'].preferences
            p.compute_device_type = 'ONEAPI'
            p.get_devices()
            for d in p.devices:
                d.use = d.type == 'ONEAPI'
            sc.cycles.device = 'GPU'
        except Exception as e:
            log('GPU 없음', e)
        sc.render.resolution_x = sc.render.resolution_y = 512
        sc.render.film_transparent = True
        sc.view_settings.view_transform = 'Raw'
        sc.render.image_settings.file_format = 'PNG'
        sc.render.image_settings.color_mode = 'RGBA'
        sc.render.dither_intensity = 0
        sc.cycles.samples = 96
        sc.cycles.use_denoising = False
        sc.cycles.max_bounces = 1
        sc.world = bpy.data.worlds.new('w')
        m = Mesh()
        fn(np.random.default_rng(40 + i), m)
        ob = m.object(name, 'e', use_n=False)
        mt = ob.data.materials[0]
        mt.use_nodes = True
        nt = mt.node_tree
        nt.nodes.clear()
        out, em = nt.nodes.new('ShaderNodeOutputMaterial'), nt.nodes.new('ShaderNodeEmission')
        at, ao = nt.nodes.new('ShaderNodeAttribute'), nt.nodes.new('ShaderNodeAmbientOcclusion')
        at.attribute_name = 'Col'
        ao.inputs['Distance'].default_value = 0.09
        ao.samples = 6
        mr = nt.nodes.new('ShaderNodeMapRange')
        mr.inputs['To Min'].default_value = 0.42
        mr.inputs['To Max'].default_value = 1.12
        mul = nt.nodes.new('ShaderNodeVectorMath')
        mul.operation = 'SCALE'
        nt.links.new(at.outputs['Color'], mul.inputs[0])
        nt.links.new(ao.outputs['AO'], mr.inputs['Value'])
        nt.links.new(mr.outputs[0], mul.inputs['Scale'])
        nt.links.new(mul.outputs[0], em.inputs[0])
        em.inputs[1].default_value = 0.4
        nt.links.new(em.outputs[0], out.inputs[0])
        cam = bpy.data.cameras.new('c')
        cam.type = 'ORTHO'
        cam.ortho_scale = 1.0
        co = bpy.data.objects.new('c', cam)
        co.location = (0.5, 0.5, 3)
        sc.collection.objects.link(co)
        sc.camera = co
        sc.render.filepath = os.path.join(OUT, f'leaf_{i}.png')
        bpy.ops.render.render(write_still=True)
        log(name, 'faces', len(m.f), 'sec', round(time.time() - t0, 1))


# ───────────────────────── 2. 나무 모형 ─────────────────────────

def cell_uv(i):
    """그림판 4×2 칸의 (u0, v0, du, dv) — 가장자리 번짐을 막게 조금 안쪽. v 는 아래가 0"""
    c, r = i % 4, i // 4
    e = 0.004
    return c / 4 + e / 2, (1 - r) / 2 + e, 1 / 4 - e, 1 / 2 - 2 * e


def tube(m, pts, rad, sides, col, tile=1.0, flare=0.0):
    pts = np.asarray(pts, float)
    n = len(pts)
    rad = np.asarray(rad, float)
    d = np.gradient(pts, axis=0)
    ref = np.array([0.31, 0.95, 0.05])
    L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
    wrap = max(1, round(PI2 * rad[0] / tile))
    V, N, U = [], [], []
    for i in range(n):
        t = unit(d[i])
        a = unit(np.cross(t, ref))
        b = np.cross(t, a)
        for j in range(sides + 1):
            g = j / sides * PI2
            k = rad[i]
            if flare and i == 0:
                k *= 1 + flare * (0.6 + 0.4 * math.sin(g * 3 + 1))
            nn = a * math.cos(g) + b * math.sin(g)
            V.append(pts[i] + nn * k)
            N.append(nn)
            U.append((j / sides * wrap, L[i] / tile))
    s = sides + 1
    f = [(i * s + j, i * s + j + 1, (i + 1) * s + j + 1, (i + 1) * s + j) for i in range(n - 1) for j in range(sides)]
    c = np.asarray(col, float)
    cc = c if c.ndim == 1 else np.repeat(c, s, axis=0)
    m.add(V, f, U, cc, N)


def bend(r, a, b, n, sag=0.0, wob=0.0):
    """a→b 를 잇는 자연스레 휜 선"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    t = np.linspace(0, 1, n)[:, None]
    p = a + (b - a) * t
    L = np.linalg.norm(b - a)
    p[:, 2] += (np.sin(t[:, 0] * math.pi) * sag) * L
    off = r.standard_normal(3) * wob * L
    p += np.sin(t * math.pi) * off + np.sin(t * PI2) * (r.standard_normal(3) * wob * 0.6 * L)
    return p


def card(m, p, nrm, up, w, h, cell, col, center, soft=0.85, anchor=0.5, droop=0.0, flip=False):
    """잎 카드 한 장 (가운데서 한 번 접힌 사각형 2쪽). 법선은 나무갓 중심에서 바깥으로 둥글게 → 부드러운 덩어리 볕"""
    nrm = unit(nrm)
    x = unit(np.cross(up, nrm))
    y = np.cross(nrm, x)
    u0, v0, du, dv = cell_uv(cell)
    V, U = [], []
    for j, ty in enumerate((0, 1)):
        for tx, bow in ((-0.5, -0.12), (0, 0.06), (0.5, -0.12)):
            q = p + x * (tx * w) + y * ((ty - anchor) * h) + nrm * (bow * w - (droop * h if ty == 1 else 0))
            V.append(q)
            uu = tx + 0.5
            U.append((u0 + du * (1 - uu if flip else uu), v0 + dv * ty))
    V = np.array(V)
    out = V - center
    out = out / (np.linalg.norm(out, axis=1)[:, None] + 1e-6)
    N = out * soft + nrm * (1 - soft) * (1 if np.dot(nrm, out.mean(0)) > 0 else -1)
    m.add(V, [(0, 1, 4, 3), (1, 2, 5, 4)], U, col, N)


def srgb(h):
    c = np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def leafc(k, rnd, hue):
    """계절 잎 색 규약: r = 밝기, g/r = 무작위, b/r = A↔B 색조 (Materials.ts 의 LEAF_COLOR)"""
    v = 0.8 * k
    return np.array([v, v * rnd, v * min(max(hue, 0), 1)])


def puff(r, L, c, rad, n, size, cell, colf, crown, squash=0.75, facing=0.75, updir=0.25, core=0.5):
    """잎 뭉치: 공 껍질 근처에 카드를 흩뿌리고 바깥을 보게"""
    c = np.asarray(c, float)
    for i in range(n):
        z = 1 - 2 * (i + 0.5) / n
        a = i * 2.39996 + r.random() * 0.6
        q = math.sqrt(max(0, 1 - z * z))
        d = np.array([q * math.cos(a), q * math.sin(a), z])
        k = core + (1 - core) * r.random() ** 0.6
        p = c + d * np.array([rad, rad, rad * squash]) * k
        nn = unit(d * facing + r.standard_normal(3) * 0.38 + np.array([0, 0, updir]))
        up = unit(np.array([0, 0, 1.0]) + r.standard_normal(3) * 0.5)
        if abs(np.dot(up, nn)) > 0.93:
            up = unit(np.array([math.cos(a), math.sin(a), 0.2]))
        s = size * (0.82 + r.random() * 0.4)
        rel = (p - crown[0]) / crown[1]
        dist = min(1.0, float(np.linalg.norm(rel)))
        ao = (0.46 + 0.54 * dist ** 1.5) * (0.80 + 0.2 * min(1, max(-1, rel[2])) + 0.05 * d[2])
        card(L, p, nn, up, s, s, cell, colf(ao * (0.93 + r.random() * 0.14)), crown[0], flip=r.random() < 0.5)


def tree_zelkova(r, q):
    B, L = Mesh(), Mesh()
    bc = srgb('#75685a')
    th = 2.7
    trunk = bend(r, (0, 0, -0.25), (0.12, -0.08, th), 5 if q else 3, 0, 0.03)
    tube(B, trunk, np.linspace(0.58, 0.43, len(trunk)), 10 if q else 6, bc, flare=0.45)
    crown = (np.array([0, 0, 5.9]), np.array([4.7, 4.7, 3.7]))
    puffs = [(np.array([0.2, 0, 8.0]), 1.75), (np.array([-0.5, 0.5, 6.4]), 1.7)]
    for i in range(6):
        a = i / 6 * PI2 + r.random() * 0.5
        R, z = 1.7 + r.random() * 0.5, 5.6 + r.random() * 1.2
        mid = np.array([math.cos(a) * R, math.sin(a) * R, z])
        tube(B, bend(r, trunk[-1] - (0, 0, 0.35), mid, 5 if q else 3, 0.05, 0.05), np.linspace(0.27, 0.11, 5 if q else 3), 6 if q else 4, bc)
        for k in range(2):
            g = a + (k - 0.5) * 0.95 + r.standard_normal() * 0.12
            e = np.array([math.cos(g) * (3.3 + r.random() * 0.5), math.sin(g) * (3.3 + r.random() * 0.5), z - 0.3 + r.random() * 1.7 - k * 0.5])
            if q:
                tube(B, bend(r, mid, e, 4, 0.06, 0.06), np.linspace(0.10, 0.025, 4), 4, bc * 1.05)
                for _ in range(2):
                    w = e + r.standard_normal(3) * 0.8 + (0, 0, 0.5)
                    tube(B, bend(r, (mid + e) / 2, w, 3, 0.05, 0.06), (0.045, 0.028, 0.012), 3, bc * 1.1)
            puffs.append((e, 1.35 + r.random() * 0.35))
        puffs.append((mid + (0, 0, 1.0), 1.4))
    hue0 = 0.35
    for c, rad in puffs:
        h = hue0 + r.random() * 0.5
        rr = r.random()
        puff(r, L, c, rad, 15 if q else 4, 1.5 if q else 2.7, 0, lambda k: leafc(k, rr, h), crown)
    return {'bark': B, 'leaf': L}


def tree_oak(r, q):
    B, L = Mesh(), Mesh()
    bc = srgb('#655a50')
    th = 3.0
    trunk = bend(r, (0, 0, -0.2), (0.2, 0.1, th), 5 if q else 3, 0, 0.035)
    tube(B, trunk, np.linspace(0.36, 0.26, len(trunk)), 9 if q else 5, bc, flare=0.35)
    top = np.array([0.1, 0.0, 6.6])
    tube(B, bend(r, trunk[-1], top, 5 if q else 3, 0, 0.05), np.linspace(0.25, 0.06, 5 if q else 3), 6 if q else 4, bc)
    crown = (np.array([0, 0, 5.2]), np.array([3.2, 3.2, 3.1]))
    puffs = [(top + (0, 0, 0.3), 1.25)]
    for i in range(9):
        a = i * 2.4 + r.random() * 0.4
        z0 = 2.5 + i * 0.36
        R = 2.3 - i * 0.13 + r.random() * 0.3
        e = np.array([math.cos(a) * R, math.sin(a) * R, z0 + 1.1 + r.random() * 0.5])
        s = np.array([0.15, 0.05, z0])
        if q or i % 2 == 0:
            tube(B, bend(r, s, e, 5 if q else 3, 0.04, 0.06), np.linspace(0.12, 0.03, 5 if q else 3), 5 if q else 3, bc)
        if q:
            tube(B, bend(r, (s + e) / 2, e + r.standard_normal(3) * 0.7, 3, 0.05, 0.06), (0.05, 0.03, 0.012), 3, bc * 1.1)
        puffs.append((e, 1.05 + r.random() * 0.3))
        if i % 2:
            puffs.append((s * 0.45 + e * 0.55 + (0, 0, 0.6), 1.0))
    for c, rad in puffs:
        h, rr = 0.1 + r.random() * 0.4, r.random()
        puff(r, L, c, rad, 13 if q else 4, 1.35 if q else 2.2, 1, lambda k: leafc(k * 0.94, rr, h), crown)
    return {'bark': B, 'leaf': L}


def tree_pine(r, q):
    """소나무: 붉은 줄기가 굽이쳐 오르고, 옆으로 뻗은 가지 끝마다 구름처럼 납작한 솔잎"""
    B, L = Mesh(), Mesh()
    lo, hi = srgb('#6b5546'), srgb('#a5613c')
    n = 9 if q else 5
    t = np.linspace(0, 1, n)
    H = 7.6
    px = 0.75 * np.sin(t * 4.0) * t ** 0.5 + 0.12 * np.sin(t * 11)
    py = 0.45 * np.sin(t * 3.0 + 1.5) * t
    P = np.stack([px, py, -0.2 + t * (H + 0.2)], 1)
    col = lo + (hi - lo) * np.clip((t - 0.15) / 0.45, 0, 1)[:, None]
    tube(B, P, 0.29 * (1 - t * 0.72), 9 if q else 5, col, flare=0.3)
    crown = (np.array([P[-1, 0] * 0.6, P[-1, 1] * 0.6, 5.4]), np.array([3.4, 3.4, 3.2]))
    at = lambda f: np.array([np.interp(f, t, P[:, k]) for k in range(3)])
    pads = [(at(1.0) + (0, 0, 0.35), 1.35), (at(0.93) + (0.7, -0.4, 0.15), 1.05)]
    ang = 0.6
    for i in range(9):
        f = 0.44 + i * 0.06
        ang += 2.4 + r.standard_normal() * 0.25
        R = (2.75 - i * 0.2) * (0.85 + r.random() * 0.3)
        s = at(f)
        e = s + np.array([math.cos(ang) * R, math.sin(ang) * R, 0.35 + r.random() * 0.45])
        k = 5 if q else 3
        if q or i % 2 == 0:
            tube(B, bend(r, s, e, k, -0.07, 0.07), np.linspace(0.105, 0.03, k), 5 if q else 3, hi * 0.92)
        pads.append((e + (0, 0, 0.12), 1.12 + r.random() * 0.3))
        if i < 6:
            m2 = s * 0.42 + e * 0.58
            g = ang + (0.8 if i % 2 else -0.8)
            e2 = m2 + np.array([math.cos(g) * 1.0, math.sin(g) * 1.0, 0.3])
            if q:
                tube(B, bend(r, m2, e2, 3, -0.05, 0.05), (0.05, 0.035, 0.015), 4, hi * 0.95)
            pads.append((e2 + (0, 0, 0.1), 0.85 + r.random() * 0.2))
    g0 = srgb('#3f5f33')
    for c, rad in pads:
        tint = np.array([1 + r.standard_normal() * 0.07, 1 + r.standard_normal() * 0.05, 1 + r.standard_normal() * 0.06])
        m = 11 if q else 3
        for i in range(m):
            a = i * 2.39996 + r.random()
            d = math.sqrt((i + 0.4) / m)
            p = c + np.array([math.cos(a) * d * rad, math.sin(a) * d * rad, 0.30 * rad * (1 - d * d) - 0.05 + r.random() * 0.08])
            nn = unit(np.array([math.cos(a) * d * 0.85, math.sin(a) * d * 0.85, 0.75]) + r.standard_normal(3) * 0.22)
            s = (1.12 if q else 2.0) * (0.85 + r.random() * 0.35)
            rel = (p - crown[0]) / crown[1]
            ao = (0.62 + 0.38 * min(1, np.linalg.norm(rel))) * (0.86 + 0.18 * max(-1, min(1, rel[2]))) * (0.84 + 0.16 * (1 - d) + 0.06 * d)
            card(L, p, nn, np.array([math.cos(a), math.sin(a), 0.3]), s, s, 2, g0 * tint * ao * 1.22, c - (0, 0, rad * 1.0), soft=0.7, flip=r.random() < 0.5)
    return {'bark': B, 'ever': L}


def tree_willow(r, q):
    B, L = Mesh(), Mesh()
    bc = srgb('#655846')
    th = 2.9
    trunk = bend(r, (0, 0, -0.2), (0.35, 0.1, th), 6 if q else 3, 0, 0.05)
    tube(B, trunk, np.linspace(0.40, 0.27, len(trunk)), 9 if q else 5, bc, flare=0.4)
    crown = (np.array([0.2, 0, 4.6]), np.array([3.4, 3.4, 3.0]))
    arms = []
    N = 9
    for i in range(N):
        a = i / N * PI2 + r.random() * 0.4
        R = 1.5 + (i % 3) * 0.55 + r.random() * 0.3
        top = 5.5 + (2 - i % 3) * 0.55 + r.random() * 0.4
        k = 6 if q else 4
        t = np.linspace(0, 1, k)[:, None]
        s, e = trunk[-1] - (0, 0, 0.2), np.array([math.cos(a) * R + 0.2, math.sin(a) * R, top - 0.7])
        P = s + (e - s) * t
        P[:, 2] += (np.sin(t[:, 0] * math.pi * 0.72) ** 1.2) * 1.0
        if q or i % 2 == 0:
            tube(B, P, np.linspace(0.13, 0.028, k), 5 if q else 3, bc)
        arms.append((P, a))
    for P, a in arms:
        cnt = 16 if q else 4
        for j in range(cnt):
            f = 0.35 + 0.68 * (j + r.random()) / cnt
            i0 = min(len(P) - 2, int(f * (len(P) - 1)))
            fr = min(1.0, f * (len(P) - 1) - i0)
            p = P[i0] + (P[i0 + 1] - P[i0]) * fr
            p = p + np.array([r.standard_normal() * 0.42, r.standard_normal() * 0.42, 0.12 + r.random() * 0.12])
            h = min(p[2] - 0.7, (2.1 + r.random() * 1.6))
            w = 1.05 if q else 2.0
            g = a + r.standard_normal() * 0.9
            nn = np.array([math.cos(g), math.sin(g), 0.05])
            rel = (p - crown[0]) / crown[1]
            ao = 0.62 + 0.4 * min(1, np.hypot(rel[0], rel[1]))
            card(L, p, nn, np.array([0, 0, 1.0]), w, h, 3, leafc(ao * (0.95 + r.random() * 0.12), r.random(), 0.65 + r.random() * 0.35), crown[0] - (0, 0, 1.0), soft=0.8, anchor=1.0, droop=-0.04, flip=r.random() < 0.5)
        # 꼭대기를 덮는 잎
        for j in range(4 if q else 1):
            p = P[-2] * 0.5 + P[-3] * 0.5 + r.standard_normal(3) * 0.35 + (0, 0, 0.15)
            card(L, p, np.array([math.cos(a) * 0.5, math.sin(a) * 0.5, 0.8]) + r.standard_normal(3) * 0.2, np.array([-math.cos(a), -math.sin(a), 0.4]), 1.5, 1.5, 3, leafc(1.05, r.random(), 0.8), crown[0], soft=0.85)
    return {'bark': B, 'leaf': L}


def tree_camellia(r, q):
    B, L = Mesh(), Mesh()
    bc = srgb('#8d8174')
    crown = (np.array([0, 0, 2.3]), np.array([1.6, 1.6, 1.75]))
    puffs = [(np.array([0, 0, 3.3]), 0.72), (np.array([0, 0, 2.3]), 0.9)]
    for i in range(6):
        a = i / 6 * PI2 + r.random() * 0.4
        e = np.array([math.cos(a) * 0.85, math.sin(a) * 0.85, 1.55 + (i % 3) * 0.5])
        if q or i % 2 == 0:
            tube(B, bend(r, (math.cos(a) * 0.06, math.sin(a) * 0.06, -0.1), e, 4 if q else 3, 0.05, 0.06), np.linspace(0.085, 0.03, 4 if q else 3), 5 if q else 3, bc)
        puffs.append((e, 0.68 + r.random() * 0.12))
    g = srgb('#2f5532')
    for c, rad in puffs:
        t = 0.92 + r.random() * 0.2
        puff(r, L, c, rad, 14 if q else 4, 0.8 if q else 1.35, 5, lambda k: g * t * k * 1.15, crown)
    if q:
        for i in range(34):
            z = 1 - 1.5 * (i + 0.5) / 34
            a = i * 2.39996
            k = math.sqrt(1 - z * z)
            d = np.array([k * math.cos(a), k * math.sin(a), z])
            p = crown[0] + d * crown[1] * (0.90 + r.random() * 0.12)
            if p[2] < 0.6:
                continue
            card(L, p, d + r.standard_normal(3) * 0.2, np.array([0, 0, 1.0]) + r.standard_normal(3) * 0.3, 0.2, 0.2, 7, (0.62, 0.62, 0.62), crown[0])
        for i in range(9):
            a, d = r.random() * PI2, 0.5 + r.random() * 1.0
            card(L, np.array([math.cos(a) * d, math.sin(a) * d, 0.05]), np.array([0, 0, 1.0]) + r.standard_normal(3) * 0.1, np.array([math.cos(a), math.sin(a), 0]), 0.18, 0.18, 7, (0.5, 0.5, 0.5), np.array([0, 0, -2.0]))
    return {'bark': B, 'ever': L}


def tree_bamboo(r, q):
    C, L = Mesh(), Mesh()
    n = 13 if q else 7
    g = srgb('#4f7a3c')
    for i in range(n):
        a, d = i * 2.4 + r.random(), math.sqrt((i + 0.3) / n) * 1.0
        x, y = math.cos(a) * d, math.sin(a) * d
        h = 6.2 + r.random() * 2.6
        lean = np.array([math.cos(a), math.sin(a)]) * (0.35 + r.random() * 0.75)
        k = 7 if q else 3
        t = np.linspace(0, 1, k)
        P = np.stack([x + lean[0] * t ** 2.2, y + lean[1] * t ** 2.2, -0.1 + t * h], 1)
        c = srgb('#8f9e4d') if r.random() < 0.25 else srgb('#5f8540')
        tube(C, P, 0.05 * (1 - t * 0.75), 6 if q else 3, c * (0.7 + 0.4 * t)[:, None])
        if q:
            for j in range(1, 6):  # 마디
                f = j / 7
                p = np.array([np.interp(f, t, P[:, m]) for m in range(3)])
                rr = 0.05 * (1 - f * 0.75) * 1.22
                tube(C, [p - (0, 0, 0.02), p + (0, 0, 0.02)], (rr, rr), 5, c * 0.72)
        m = 8 if q else 3
        for j in range(m):
            f = 0.42 + 0.58 * (j + 0.6) / m
            p = np.array([np.interp(f, t, P[:, k2]) for k2 in range(3)])
            b = r.random() * PI2
            o = np.array([math.cos(b), math.sin(b), 0])
            s = (1.25 if q else 2.2) * (1.1 - f * 0.35)
            p = p + o * 0.32
            ao = 0.7 + 0.35 * f
            card(L, p, o * 0.8 + np.array([0, 0, 0.45]) + r.standard_normal(3) * 0.25, np.array([0, 0, 1.0]) + o * 0.3, s, s, 4, g * ao * (0.95 + r.random() * 0.25) * 1.15, np.array([0, 0, f * h - 1.4]), soft=0.7, flip=r.random() < 0.5)
    return {'culm': C, 'ever': L}


def bush(r, q):
    B, L = Mesh(), Mesh()
    crown = (np.array([0, 0, 0.45]), np.array([1.05, 1.05, 0.85]))
    for i in range(5):
        a = i / 5 * PI2 + r.random()
        tube(B, bend(r, (0, 0, -0.05), (math.cos(a) * 0.5, math.sin(a) * 0.5, 0.75), 3, 0.05, 0.08), (0.03, 0.02, 0.008), 3, srgb('#6d5c49'))
        h, rr = 0.15 + r.random() * 0.45, r.random()
        puff(r, L, (math.cos(a) * 0.45, math.sin(a) * 0.45, 0.42 + r.random() * 0.2), 0.42, 7 if q else 3, 0.66, 0, lambda k: leafc(k * 0.92, rr, h), crown)
    puff(r, L, (0, 0, 0.72), 0.45, 8 if q else 3, 0.68, 0, lambda k: leafc(k, 0.5, 0.4), crown)
    return {'bark': B, 'leaf': L}


def grass_tuft(r, q, n=5):
    L = Mesh()
    for i in range(n):
        a = i / n * math.pi + r.random() * 0.3
        nn = np.array([math.cos(a), math.sin(a), 0.0])
        s = 0.62 + r.random() * 0.25
        p = np.array([r.standard_normal() * 0.1, r.standard_normal() * 0.1, -0.03])
        card(L, p, nn, np.array([0, 0, 1.0]), s, s, 6, srgb('#7f9a4c') * (0.95 + r.random() * 0.2), np.array([0, 0, -1.6]), soft=0.95, anchor=0.0)
    return {'grass': L}


def boxuv(v, f, tile):
    """면마다 상자 투영 (정점을 면별로 나눔)"""
    V, U, F = [], [], []
    for t in f:
        p = v[list(t)]
        n = np.abs(np.cross(p[1] - p[0], p[2] - p[0]))
        k = int(np.argmax(n))
        iu, iv = [(1, 2), (0, 2), (0, 1)][k]
        F.append(tuple(range(len(V), len(V) + len(t))))
        for q in p:
            V.append(q)
            U.append((q[iu] / tile, q[iv] / tile))
    return np.array(V), np.array(U), F


def rock(r, basalt):
    m = Mesh()

    def lump(c, s, sub, col, cuts):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=sub, radius=1)
        o = bpy.context.object
        v = np.array([p.co[:] for p in o.data.vertices])
        f = [tuple(p.vertices) for p in o.data.polygons]
        bpy.data.objects.remove(o, do_unlink=True)
        for _ in range(cuts):
            n = unit(r.standard_normal(3) * (1, 1, 0.8))
            v = v - np.outer(np.maximum(v @ n - (0.55 + r.random() * 0.3), 0), n) * 0.92
        for amp, fr in ((0.07, 2.3), (0.035, 5.5)):
            v = v * (1 + amp * np.sin(v @ r.standard_normal((3, 3)) * fr + r.random(3) * 6).sum(1)[:, None] / 1.7)
        v = v * np.asarray(s) + np.asarray(c)
        # 정점 법선 (부드럽되 모서리가 살게 면 법선과 섞음)
        N = np.zeros_like(v)
        fn = []
        for t in f:
            n = np.cross(v[t[1]] - v[t[0]], v[t[2]] - v[t[0]])
            fn.append(unit(n))
            for i in t:
                N[i] += n
        N = N / (np.linalg.norm(N, axis=1)[:, None] + 1e-9)
        V, U, F = boxuv(v, f, 4.0)
        NN = np.array([unit(N[i] * 0.55 + fn[k] * 0.45) for k, t in enumerate(f) for i in t])
        shade = np.clip(0.62 + 0.5 * (V[:, 2] - V[:, 2].min()) / (np.ptp(V[:, 2]) + 1e-6), 0.5, 1.06)[:, None]
        m.add(V, F, U, np.asarray(col) * shade, NN)

    col = srgb('#4a4844') if basalt else srgb('#979184')
    k = 0.78 if basalt else 1.0
    lump((0, 0, 0.32 * k), (1.12, 0.92, 0.80 * k), 3, col, 9)
    lump((0.95, 0.35, 0.1), (0.46, 0.4, 0.34 * k), 2, col * 0.92, 7)
    lump((-0.75, -0.55, 0.08), (0.38, 0.42, 0.28 * k), 2, col * 1.06, 7)
    return {'rock': m}


ITEMS = {
    'tree_pine': (tree_pine, 11), 'tree_zelkova': (tree_zelkova, 12), 'tree_oak': (tree_oak, 13), 'tree_willow': (tree_willow, 14),
    'tree_camellia': (tree_camellia, 15), 'tree_bamboo': (tree_bamboo, 16), 'prop_bush': (bush, 17), 'prop_grass_tuft': (grass_tuft, 18),
}


def build_glb():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    addon_utils.enable('io_scene_gltf2')

    def put(name, parts):
        tris = 0
        for mat, m in parts.items():
            if not m.f:
                continue
            m.object(f'{name}__{mat}', mat)
            tris += sum(len(f) - 2 for f in m.f)
        log(name, 'tris', tris)

    for name, (fn, seed) in ITEMS.items():
        put(name, fn(np.random.default_rng(seed), True))
        if name.startswith('tree_') or name == 'prop_bush':
            put(name + '_far', fn(np.random.default_rng(seed), False))
    put('grass_field_far', grass_tuft(np.random.default_rng(19), True, 3))  # 플레이어 둘레에 까는 들풀
    put('prop_rock', rock(np.random.default_rng(21), False))
    put('prop_rock_basalt', rock(np.random.default_rng(22), True))
    os.makedirs(os.path.dirname(GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=GLB, export_format='GLB', export_yup=True, export_normals=True, export_texcoords=True, export_materials='EXPORT', export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_animations=False, export_skins=False, export_morph=False)
    log('glb', os.path.getsize(GLB) / 1e6, 'MB')


try:
    if WHAT in ('all', 'atlas'):
        bake_atlas()
    if WHAT in ('all', 'glb'):
        build_glb()
    log('DONE')
except Exception:
    log('실패', traceback.format_exc())
LOG.close()
