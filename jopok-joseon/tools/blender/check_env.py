"""블렌더 환경 점검: 렌더 장치·numpy·GLB 내보내기. 결과는 인자로 받은 파일에 JSON 으로 적음."""
import bpy, addon_utils, json, sys, os, time, traceback
out = sys.argv[sys.argv.index('--') + 1]
res = {'version': bpy.app.version_string}
try:
    addon_utils.enable('cycles')
    addon_utils.enable('io_scene_gltf2')
    p = bpy.context.preferences.addons['cycles'].preferences
    res['devices'] = {}
    for t in ('ONEAPI', 'CUDA', 'OPTIX', 'HIP'):
        try:
            p.compute_device_type = t
            p.get_devices()
            res['devices'][t] = [(d.name, d.type) for d in p.devices]
        except Exception as e:
            res['devices'][t] = str(e)[:120]
    import numpy
    res['numpy'] = numpy.__version__
    bpy.ops.wm.read_factory_settings(use_empty=True)
    addon_utils.enable('cycles')
    addon_utils.enable('io_scene_gltf2')
    bpy.ops.mesh.primitive_monkey_add()
    glb = os.path.splitext(out)[0] + '_test.glb'
    t0 = time.time()
    bpy.ops.export_scene.gltf(filepath=glb, export_format='GLB')
    res['glb_bytes'] = os.path.getsize(glb)
    os.remove(glb)
    res['glb_sec'] = round(time.time() - t0, 2)
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.samples = 8
    s.render.resolution_x = s.render.resolution_y = 128
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.location = (0, -5, 0)
    cam.rotation_euler = (1.5708, 0, 0)
    s.collection.objects.link(cam)
    s.camera = cam
    png = os.path.splitext(out)[0] + '_test.png'
    s.render.filepath = png
    t0 = time.time()
    bpy.ops.render.render(write_still=True)
    res['render_bytes'] = os.path.getsize(png)
    os.remove(png)
    res['render_sec'] = round(time.time() - t0, 2)
except Exception:
    res['error'] = traceback.format_exc()
open(out, 'w', encoding='utf8').write(json.dumps(res, ensure_ascii=False, indent=1))
