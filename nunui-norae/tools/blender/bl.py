"""블렌더에서 하는 일: 면 줄이기, 그늘 굽기, 모서리 깎기, 장면 저장"""
import os
import time
import traceback
import numpy as np
import bpy
import bmesh


LOG = []
T0 = time.time()


def log(*a):
    LOG.append(f'[{time.time() - T0:6.1f}] ' + ' '.join(str(x) for x in a))


def wipe():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make(name, P, T, link=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata(np.asarray(P, float).tolist(), [], np.asarray(T, int).tolist())
    me.update()
    o = bpy.data.objects.new(name, me)
    if link:
        bpy.context.scene.collection.objects.link(o)
    return o


def take(o, mods=True):
    """물체에서 꼭짓점과 세모를 꺼낸다"""
    dg = bpy.context.evaluated_depsgraph_get()
    e = o.evaluated_get(dg) if mods else o
    me = e.to_mesh()
    me.calc_loop_triangles()
    P = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', P)
    T = np.empty(len(me.loop_triangles) * 3, int)
    me.loop_triangles.foreach_get('vertices', T)
    e.to_mesh_clear()
    return P.reshape(-1, 3), T.reshape(-1, 3)


def thin(P, T, tris):
    """면을 줄인다"""
    o = make('thin', P, T)
    m = o.modifiers.new('d', 'DECIMATE')
    m.ratio = min(1.0, tris / max(len(T), 1))
    m.use_collapse_triangulate = True
    r = take(o)
    bpy.data.objects.remove(o)
    return r


def bevel(P, T, w, seg=2, sub=0, angle=0.5):
    """모서리를 깎아 쇠붙이처럼 빛이 걸리게 한다"""
    o = make('bev', P, T)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.dissolve_limit(bm, angle_limit=0.02, verts=bm.verts, edges=bm.edges)
    bm.to_mesh(o.data)
    bm.free()
    m = o.modifiers.new('b', 'BEVEL')
    m.width = w
    m.segments = seg
    m.limit_method = 'ANGLE'
    m.angle_limit = angle
    if sub:
        s = o.modifiers.new('s', 'SUBSURF')
        s.levels = sub
    r = take(o)
    bpy.data.objects.remove(o)
    return r


def ao(P, T, dist=0.35, samples=48, N=None, floor=None):
    """겹치고 파인 곳의 어두움. 꼭짓점마다 0..1. 사이클스로 굽는다"""
    import addon_utils
    addon_utils.enable('cycles')
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    sc.cycles.use_denoising = False
    if not sc.world:
        sc.world = bpy.data.worlds.new('w')
    sc.world.light_settings.distance = dist
    o = make('ao', P, T)
    me = o.data
    me.color_attributes.new('ao', 'FLOAT_COLOR', 'POINT')
    me.color_attributes.active_color_index = 0
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    if N is not None:
        me.normals_split_custom_set_from_vertices(np.asarray(N, float).tolist())
    mt = bpy.data.materials.new('m')
    mt.use_nodes = True
    me.materials.append(mt)
    for x in bpy.context.selected_objects:
        x.select_set(False)
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.bake(type='AO', target='VERTEX_COLORS')
    a = np.empty(len(me.vertices) * 4)
    me.color_attributes[0].data.foreach_get('color', a)
    a = a.reshape(-1, 4)[:, 0]
    bpy.data.objects.remove(o)
    return a


def run(main, out):
    try:
        main()
        log('끝')
    except Exception:
        log('!! ' + traceback.format_exc())
    with open(out, 'w', encoding='utf8') as f:
        f.write('\n'.join(LOG))
