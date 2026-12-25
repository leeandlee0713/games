"""놀이에 담긴 인물과 산양을 블렌더 파일(models/*.blend)로 저장한다. 블렌더 안에서 돈다: save.py -- 뿌리 기록 [그림]
tools/models.mjs 가 꺼내 둔 그물을 받아 뼈대와 무게, 표정과 입모양의 셰이프 키, 그림판, 셀 셰이딩 재질과 윤곽선을 입힌다."""
import json
import math
import os
import sys

arg = sys.argv[sys.argv.index('--') + 1:]
ROOT, OUT = arg[0], arg[1]
sys.path.insert(0, os.path.join(ROOT, 'tools', 'blender'))
import numpy as np
import bpy
import bl
from mats import BROW, FACE, FUR, GLOW, HAIR, IRIS, LASH, LEATHER, METAL, SKIN, WHITE

BL = os.path.join(ROOT, '.dev', 'bl')
#       이름, 그늘의 빛깔, 늘 밝은 정도, 쇠붙이
KINDS = [('살', (.93, .798, .785), 0, 0), ('얼굴', (.93, .798, .785), .75, 0), ('머리카락', (.64, .56, .70), 0, 0), ('옷감', (.70, .64, .75), 0, 0), ('가죽', (.64, .54, .62), 0, 0), ('쇠', (.70, .56, .56), 0, 1),
         ('눈동자', (.9, .85, .9), 1, 0), ('흰자', (.86, .80, .86), 1, 0), ('속눈썹', (.9, .85, .9), 1, 0), ('털', (.76, .69, .79), 0, 0), ('불빛', (1, 1, 1), 1, 0), ('눈썹', (.9, .85, .9), 1, 0)]
# 놀이의 축(위 y, 앞 z)을 블렌더의 축(위 z, 앞 -y)으로
AX = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float)
turn = lambda v: np.asarray(v, float) @ AX


class Raw:
    def __init__(self):
        self.b = np.fromfile(os.path.join(BL, 'models.bin'), np.uint8)
        with open(os.path.join(BL, 'models.json'), encoding='utf8') as f:
            self.list = json.load(f)

    def get(self, m, k, t, c, n):
        if k not in m:
            return None
        return self.b[m[k]:m[k] + n * c * np.dtype(t).itemsize].copy().view(t).reshape(n, c)


def octa(e):
    v = np.c_[e, 1 - np.abs(e).sum(1)]
    lo = v[:, 2] < 0
    s = np.where(v[:, :2] >= 0, 1.0, -1.0)
    v[lo, :2] = ((1 - np.abs(v[:, 1::-1])) * s)[lo]
    return v / np.linalg.norm(v, axis=1, keepdims=True)


def picture(name, face=None):
    im = bpy.data.images.get(name)
    if im:
        return im
    im = bpy.data.images.load(os.path.join(BL, f'{name}.png'))
    im.name = name
    im.alpha_mode = 'CHANNEL_PACKED'
    if face:
        # 따로 그린 얼굴 칸을 왼쪽 위에 올린다. 블렌더는 맨 아랫줄부터 센다
        f = bpy.data.images.load(os.path.join(BL, f'{face}.png'))
        f.alpha_mode = 'CHANNEL_PACKED'
        (w, h), (a, b) = im.size, f.size
        q = np.empty(w * h * 4, np.float32)
        im.pixels.foreach_get(q)
        r = np.empty(a * b * 4, np.float32)
        f.pixels.foreach_get(r)
        q = q.reshape(h, w, 4)
        q[h - b:, :a] = r.reshape(b, a, 4)
        im.pixels.foreach_set(q.ravel())
        im.update()
        bpy.data.images.remove(f)
    im.pack()
    return im


class Net:
    """마디를 짧게 잇는 손잡이"""

    def __init__(self, tree):
        self.t = tree
        self.n = 0

    def add(self, kind, inputs=(), out=0, **k):
        n = self.t.nodes.new(kind)
        n.location = (self.n % 8 * 190 - 1500, 300 - self.n // 8 * 240)
        self.n += 1
        for a, v in k.items():
            setattr(n, a, v)
        for i, v in dict(inputs).items():
            if hasattr(v, 'is_output'):
                self.t.links.new(v, n.inputs[i])
            else:
                n.inputs[i].default_value = v
        return n if out is None else n.outputs[out]

    def math(self, op, a, b=0.0, c=0.0):
        return self.add('ShaderNodeMath', {0: a, 1: b, 2: c} if op in ('MULTIPLY_ADD', 'SMOOTH_MIN') else {0: a, 1: b}, operation=op)

    def mix(self, f, a, b, op='MIX'):
        return self.add('ShaderNodeMix', {0: f, 6: a, 7: b}, 2, data_type='RGBA', blend_type=op)

    def ramp(self, v, a, b):
        return self.add('ShaderNodeMapRange', {0: v, 1: a, 2: b}, interpolation_type='SMOOTHSTEP')


def toon():
    """두 톤으로 끊기는 셀 셰이딩. 빛이 닿은 데는 그림 그대로, 그늘은 재질마다 다른 빛깔을 곱한다"""
    g = bpy.data.node_groups.get('셀 셰이딩')
    if g:
        return g
    g = bpy.data.node_groups.new('셀 셰이딩', 'ShaderNodeTree')
    face = g.interface
    for n, t, d in (('바탕색', 'NodeSocketColor', (.8, .8, .8, 1)), ('그늘색', 'NodeSocketColor', (.7, .64, .75, 1)), ('파인 정도', 'NodeSocketFloat', 1), ('늘 밝게', 'NodeSocketFloat', 0), ('쇠붙이', 'NodeSocketFloat', 0)):
        face.new_socket(n, in_out='INPUT', socket_type=t).default_value = d
    face.new_socket('겉', in_out='OUTPUT', socket_type='NodeSocketShader')
    q = Net(g)
    i = q.add('NodeGroupInput', out=None)
    lit = q.add('ShaderNodeRGBToBW', {0: q.add('ShaderNodeShaderToRGB', {0: q.add('ShaderNodeBsdfDiffuse', {0: (1, 1, 1, 1), 1: 0})})})
    dip = q.math('MULTIPLY', q.math('SUBTRACT', 1, i.outputs[2]), .9)
    f = q.math('MAXIMUM', q.ramp(q.math('SUBTRACT', lit, dip), .02, .08), i.outputs[3])
    # 쇠붙이에 비친 둘레 풍경의 띠
    n = q.add('ShaderNodeVectorTransform', {0: q.add('ShaderNodeNewGeometry', out=1)}, vector_type='NORMAL', convert_from='WORLD', convert_to='CAMERA')
    s = q.add('ShaderNodeSeparateXYZ', {0: n}, None)
    b = q.math('ADD', q.math('MULTIPLY', s.outputs[1], .75), q.math('MULTIPLY', s.outputs[0], .45))
    k = q.math('ADD', q.math('ADD', q.math('MULTIPLY', q.ramp(b, -.55, .05), .28), q.math('MULTIPLY', q.ramp(b, .26, .40), .30)), q.math('MULTIPLY', q.ramp(b, .64, .76), -.24))
    band = q.math('ADD', k, .55)
    base = q.mix(i.outputs[4], i.outputs[0], q.add('ShaderNodeVectorMath', {0: i.outputs[0], 3: band}, operation='SCALE'))
    dark = q.mix(1.0, base, i.outputs[1], 'MULTIPLY')
    e = q.add('ShaderNodeEmission', {0: q.mix(f, dark, base), 1: 1.0})
    o = g.nodes.new('NodeGroupOutput')
    o.location = (300, 0)
    g.links.new(e, o.inputs[0])
    return g


def skins(sheet, face, own):
    """그림판 하나를 쓰는 재질 열둘과 윤곽선"""
    out = []
    pic, msk = picture(sheet, face), picture(sheet + 'msk')
    msk.colorspace_settings.name = 'Non-Color'
    for i, (n, shade, lit, metal) in enumerate(KINDS):
        name = f'{own}_{n}'
        m = bpy.data.materials.get(name)
        if not m:
            m = bpy.data.materials.new(name)
            m.use_nodes = True
            m.use_backface_culling = i in (FACE, IRIS, WHITE, LASH, BROW)
            m.node_tree.nodes.clear()
            q = Net(m.node_tree)
            t = q.add('ShaderNodeTexImage', out=None, image=pic)
            base = t.outputs[0]
            if face:
                # 사람마다 다른 옷 빛깔. 그림의 투명도가 바탕색과 무늬색을 가른다
                A, B, on = (q.add('ShaderNodeAttribute', attribute_name=a, out=o) for a, o in (('바탕색', 0), ('무늬색', 0), ('물들임', 2)))
                bright = q.add('ShaderNodeVectorMath', {0: base, 1: (1.25,) * 3}, operation='MULTIPLY')
                base = q.mix(on, base, q.mix(1.0, bright, q.mix(t.outputs[1], A, B), 'MULTIPLY'))
            r = q.add('ShaderNodeSeparateColor', {0: q.add('ShaderNodeTexImage', image=msk)}, None)
            shine = metal if metal or i == HAIR else q.math('GREATER_THAN', r.outputs[0], .75)
            ao = q.math('MINIMUM', q.math('MULTIPLY', q.math('MULTIPLY', q.add('ShaderNodeAttribute', attribute_name='파인 정도', out=2), r.outputs[1]), 2.0), 1.0)
            c = tuple(x ** 2.2 for x in shade)
            w = q.add('ShaderNodeGroup', out=None, node_tree=toon())
            for k, v in enumerate((base, (*c, 1), ao, lit, shine)):
                if hasattr(v, 'is_output'):
                    m.node_tree.links.new(v, w.inputs[k])
                else:
                    w.inputs[k].default_value = v
            o = m.node_tree.nodes.new('ShaderNodeOutputMaterial')
            o.location = (300, 0)
            m.node_tree.links.new(w.outputs[0], o.inputs[0])
        out.append(m)
    n = '윤곽선'
    m = bpy.data.materials.get(n)
    if not m:
        m = bpy.data.materials.new(n)
        m.use_nodes = True
        m.use_backface_culling = m.use_backface_culling_shadow = True
        m.node_tree.nodes.clear()
        e = m.node_tree.nodes.new('ShaderNodeEmission')
        e.inputs[0].default_value = (.035, .012, .014, 1)
        o = m.node_tree.nodes.new('ShaderNodeOutputMaterial')
        m.node_tree.links.new(e.outputs[0], o.inputs[0])
    return out + [m]


def armature(name, sk):
    a = bpy.data.armatures.new(name + '_뼈대')
    a.display_type = 'STICK'
    o = bpy.data.objects.new(name, a)
    bpy.context.scene.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.mode_set(mode='EDIT')
    P = turn(np.array(sk['at']).reshape(-1, 3))
    par = sk['parent']
    kids = {i: [j for j, p in enumerate(par) if p == i] for i in range(len(par))}
    E = []
    for i, n in enumerate(sk['names']):
        b = a.edit_bones.new(n)
        b.head = P[i]
        # 꼬리는 이어지는 뼈 쪽으로. 끝마디는 어미뼈가 가던 쪽으로 조금 더 간다
        near = [P[j] for j in kids[i] if np.linalg.norm(P[j] - P[i]) > .012]
        d = near[0] - P[i] if len(near) == 1 or n[:3] in ('arm', 'elb', 'leg', 'kne') and near else np.mean(near, 0) - P[i] if near else (P[i] - P[par[i]]) * .6 if par[i] >= 0 else np.array([0, 0, .1])
        l = np.linalg.norm(d)
        b.tail = P[i] + (d if l > .015 else np.array([0, 0, .02]))
        E.append(b)
    for i, b in enumerate(E):
        if par[i] >= 0:
            b.parent = E[par[i]]
    bpy.ops.object.mode_set(mode='OBJECT')
    return o


# 표정과 입모양의 이름. head.MORPHS 와 짝을 이룬다
SHAPES = dict(joy='눈웃음', angry='눈썹 찌푸림', sad='눈썹 처짐', A='아', I='이', U='우', E='에', O='오', smile='미소', frown='입꼬리 내림', grin='활짝 웃음', grit='이 악물기')
SHAPES['raise'] = '눈썹 올림'


def build(raw, m, at):
    """한 사람. 몸과 얼굴을 따로 두고, 얼굴에는 표정과 입모양을 셰이프 키로 넣는다"""
    n, t = m['n'], m['t']
    g = lambda k, ty, c: raw.get(m, k, ty, c, n)
    P = np.array(m['lo']) + g('aP', np.uint16, 4)[:, :3] / 65535 * np.array(m['sz'])
    N = octa(g('aN', np.int16, 4)[:, :2] / 32767)
    U = g('aU', np.uint16, 2) / 65535
    X, B, W = g('aX', np.uint8, 4), g('aB', np.uint8, 4), g('aW', np.uint8, 4)
    S = g('aS', np.int16, 4)
    T = raw.get(m, 'I', np.uint32, 3, t).astype(int)
    name = m['name']
    mats = X[:, 0].astype(int)
    folk = m['sheet'] == 'folk'
    # 모양마다 점이 옮겨 가는 거리
    keys = {}
    if S is not None and np.abs(S[:, :3]).max() > 0:
        d = S[:, :3] / 32767 * .05
        eye = (mats == IRIS)[:, None]
        keys['눈 감기'] = np.where(eye, 0, d)
        if (eye & (d != 0)).any():
            keys['눈동자 작게'] = np.where(eye, d, 0)
    if m.get('moved'):
        i = raw.get(m, 'moAt', np.uint32, 1, m['moved'])[:, 0]
        v = raw.get(m, 'moTo', np.int16, 3, m['moved'] * len(m['shapes'])).reshape(len(i), -1, 3) * .0001
        for j, k in enumerate(m['shapes']):
            keys[SHAPES[k]] = q = np.zeros((n, 3))
            q[i] = v[:, j]
    face = np.isin(mats, (FACE, IRIS, WHITE, LASH, BROW))
    for q in keys.values():
        face |= (q != 0).any(1)
    face = face[T].any(1) if keys else np.zeros(t, bool)
    a = armature(name, m['skel'])

    def piece(own, pick, keys):
        V, F = np.unique(T[pick], return_inverse=True)
        F = F.reshape(-1, 3)
        c, k_ = len(V), len(F)
        me = bpy.data.meshes.new(own)
        me.vertices.add(c)
        me.vertices.foreach_set('co', turn(P[V]).ravel())
        me.loops.add(k_ * 3)
        me.loops.foreach_set('vertex_index', F.ravel())
        me.polygons.add(k_)
        me.polygons.foreach_set('loop_start', np.arange(k_) * 3)
        for x in skins(m['sheet'], 'folkface' if folk else None, {'hero': '전령', 'goat': '산양', 'folk': '마을'}[m['sheet']]):
            me.materials.append(x)
        me.update(calc_edges=True)
        me.polygons.foreach_set('material_index', mats[T[pick][:, 0]])
        me.polygons.foreach_set('use_smooth', np.ones(k_, bool))
        uv = me.uv_layers.new(name='UV')
        q = U[T[pick].ravel()]
        uv.data.foreach_set('uv', np.c_[q[:, 0], 1 - q[:, 1]].ravel().astype(np.float32))
        me.attributes.new('파인 정도', 'FLOAT', 'POINT').data.foreach_set('value', (X[V, 2] / 255).astype(np.float32))
        if folk:
            pal = np.array(m['pal']) ** 2.2
            s = X[V, 1].astype(int)
            for k, at_ in enumerate(('바탕색', '무늬색')):
                me.attributes.new(at_, 'FLOAT_COLOR', 'POINT').data.foreach_set('color', np.c_[pal[s * 2 + k], np.ones(c)].ravel().astype(np.float32))
            me.attributes.new('물들임', 'FLOAT', 'POINT').data.foreach_set('value', (s > 0).astype(np.float32))
        me.validate(clean_customdata=False)
        me.normals_split_custom_set_from_vertices(turn(N[V]).tolist())
        o = bpy.data.objects.new(own, me)
        bpy.context.scene.collection.objects.link(o)
        for b, bone in enumerate(m['skel']['names']):
            w = np.where(B[V] == b, W[V], 0).sum(1)
            if not w.any():
                continue
            vg = o.vertex_groups.new(name=bone)
            for v in np.unique(w[w > 0]):
                vg.add(np.flatnonzero(w == v).tolist(), min(1.0, float(v) / 255), 'REPLACE')
        line = o.vertex_groups.new(name='윤곽선')
        L = X[V, 3]
        for v in np.unique(L[L > 0]):
            line.add(np.flatnonzero(L == v).tolist(), min(1.0, float(v) / 255), 'REPLACE')
        if keys:
            o.shape_key_add(name='기본', from_mix=False)
            for k, q in keys.items():
                o.shape_key_add(name=k, from_mix=False).data.foreach_set('co', turn(P[V] + q[V]).ravel().astype(np.float32))
        o.parent = a
        d = o.modifiers.new('뼈대', 'ARMATURE')
        d.object = a
        d = o.modifiers.new('윤곽선', 'SOLIDIFY')
        d.thickness, d.offset, d.use_flip_normals, d.use_rim = .0034, 1, True, False
        d.vertex_group, d.material_offset = '윤곽선', len(KINDS)
        return c

    c = piece(name + '_몸', ~face, {})
    f = piece(name + '_얼굴', face, keys) if face.any() else 0
    a.scale = (m['size'],) * 3
    a.location = at
    bl.log(name, '점', c, '+', f, '세모', t, '뼈', len(m['skel']['names']), '표정', len(keys))
    return a


def stage(w, h, tall, look):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE_NEXT'
    sc.view_settings.view_transform = 'Standard'
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.unit_settings.system = 'METRIC'
    wd = bpy.data.worlds.new('하늘')
    sc.world = wd
    wd.use_nodes = True
    q = Net(wd.node_tree)
    bg = next(n for n in wd.node_tree.nodes if n.type == 'BACKGROUND')
    # 바탕은 보이기만 하고 인물을 밝히지 않는다
    c = q.mix(q.add('ShaderNodeLightPath'), (0, 0, 0, 1), (.36, .43, .53, 1))
    wd.node_tree.links.new(c, bg.inputs[0])
    s = bpy.data.objects.new('해', bpy.data.lights.new('해', 'SUN'))
    s.data.energy, s.data.angle = math.pi, .01
    s.rotation_euler = (math.radians(48), 0, math.radians(-32))
    sc.collection.objects.link(s)
    c = bpy.data.objects.new('카메라', bpy.data.cameras.new('카메라'))
    c.data.lens = 70
    dist = tall * 70 / 36 * max(1, w / h) * 1.12
    c.location = (look[0] + dist * .26, look[1] - dist, look[2] + .12)
    d = np.array(look) - np.array(c.location)
    c.rotation_euler = (math.atan2(math.hypot(d[0], d[1]), -d[2]), 0, math.atan2(-d[0], d[1]))
    sc.collection.objects.link(c)
    sc.camera = c
    for scr in bpy.data.screens:
        for ar in scr.areas:
            for sp in ar.spaces:
                if sp.type == 'VIEW_3D':
                    sp.shading.type = 'RENDERED'
                    sp.region_3d.view_perspective = 'CAMERA'
                    sp.overlay.show_bones = False


def main():
    raw = Raw()
    os.makedirs(os.path.join(ROOT, 'models'), exist_ok=True)
    for file in dict.fromkeys(m['file'] for m in raw.list):
        bl.wipe()
        ms = [m for m in raw.list if m['file'] == file]
        k = 1.65 if file == '산양' else 1.35
        for i, m in enumerate(ms):
            build(raw, m, ((i - (len(ms) - 1) / 2) * k, 0, 0))
        wide = len(ms) > 2
        stage(*((2400, 640, len(ms) * k * 640 / 2400, (0, 0, .88)) if wide else (1600, 1000, 2.05, (0, 0, .92)) if len(ms) == 2 else (1000, 1250, 1.95, (0, 0, .88))))
        p = os.path.join(ROOT, 'models', f'{file}.blend')
        # 덮어쓸 때 .blend1 을 남기지 않는다
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=p, compress=True)
        bl.log(file, round(os.path.getsize(p) / 1e6, 1), 'MB')
        if '그림' in arg[2:]:
            bpy.context.scene.render.filepath = os.path.join(BL, f'save_{ms[0]["sheet"]}.png')
            bpy.ops.render.render(write_still=True)


bl.run(main, OUT)
