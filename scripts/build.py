"""Use only in a disposable background Blender process. See README.md."""
from pathlib import Path
import sys
import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from model import ROOT, LABELS, model
from brows import add_brows
sys.path.insert(0, str(ROOT))
from facemaker_ui import configure_scene


def material(name, color, roughness, specular):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1.0)
    m.roughness = roughness
    m.use_nodes = True
    surface = m.node_tree.nodes.get('Principled BSDF')
    surface.inputs['Base Color'].default_value = m.diffuse_color
    surface.inputs['Roughness'].default_value = roughness
    surface.inputs['Specular IOR Level'].default_value = specular
    return m


def create_head():
    verts, faces, slots, fields = model()
    add_brows(verts, faces, slots, fields)
    mesh = bpy.data.meshes.new("面部与双眼 · 相对形态键")
    mesh.from_pydata([tuple(x*.001 for x in p) for p in verts], [], faces)
    mesh.update()
    if mesh.validate():
        raise ValueError("Unexpected mesh correction")
    head = bpy.data.objects.new('FaceMaker · 捏脸', mesh)
    bpy.context.scene.collection.objects.link(head)
    for params in (
        ('陶土 · 暖砂', (.56, .344, .237), .50, .28),
        ('唇部 · 赤陶', (.485, .222, .169), .43, .28),
        ('眼白 · 象牙', (.77, .698, .605), .22, .44),
        ('虹膜 · 外环', (.026, .035, .032), .18, .48),
        ('虹膜 · 青褐', (.072, .124, .112), .19, .49),
        ('虹膜 · 琥珀', (.145, .087, .038), .17, .51),
        ('瞳孔 · 墨黑', (.005, .004, .003), .14, .54),
        ('睑缘 · 焦糖', (.21, .094, .055), .55, .18),
        ('眉毛 · 深茶', (.135, .071, .046), .69, .17),
        ('眉梢 · 浅茶', (.235, .128, .083), .69, .17),
    ):
        mesh.materials.append(material(*params))
    for p, slot in zip(mesh.polygons, slots, strict=True):
        p.use_smooth = True
        p.material_index = slot
    basis = head.shape_key_add(name='中性 · 基准', from_mix=False)
    mesh.shape_keys.use_relative = True
    mesh.shape_keys.name = 'FaceMaker · 十二项调节'
    for k, label in enumerate(LABELS):
        key = head.shape_key_add(name=label, from_mix=False)
        key.relative_key = basis
        key.slider_min, key.slider_max = -1.0, 1.0
        key.value = 0
        key.data.foreach_set('co', [(x + delta[k][axis])*.001
                                    for p, delta in zip(verts, fields)
                                    for axis,x in enumerate(p)])
    sub = head.modifiers.new('平滑表面 · 保留原始拓扑', 'SUBSURF')
    sub.subdivision_type = 'CATMULL_CLARK'
    sub.levels = 2
    sub.render_levels = 2
    sub.show_only_control_edges = True
    mesh.update()
    return head


def aim(obj, at):
    obj.rotation_euler = (Vector(at)-obj.location).to_track_quat('-Z', 'Y').to_euler()


def studio(scene):
    rig = bpy.data.collections.new('摄影棚 · 渲染用')
    scene.collection.children.link(rig)

    def place(data, position, at):
        obj = bpy.data.objects.new(data.name, data)
        rig.objects.link(obj)
        obj.location = position
        aim(obj, at)
        obj.hide_select = True
        obj.hide_set(True)
        return obj

    for name, pos, size, power, color in (
        ('主光 · 左上', (-.39, -.42, .42), .38, 7.4, (1., .908, .823)),
        ('补光 · 右侧', (.42, -.37, .07), .46, 2.42, (.685, .81, 1.)),
        ('轮廓光 · 后上', (.28, .32, .285), .31, 6.8, (.76, .87, 1.)),
        ('眼神光', (-.07, -.46, .13), .076, .97, (1., .975, .92)),
    ):
        light = bpy.data.lights.new(name, 'AREA')
        light.shape = 'DISK'
        light.energy = power
        light.size = size
        light.color = color
        place(light, pos, (0,0,-.015))
    camera = bpy.data.cameras.new('相机 · 正面')
    camera.type = 'ORTHO'
    camera.ortho_scale = .305
    camera.clip_start = .005
    camera.clip_end = 10
    scene.camera = place(camera, (0, -.86, -.023), (0, .045, -.023))

    world = bpy.data.worlds.new('摄影棚 · 冷灰')
    world.use_nodes = True
    background = world.node_tree.nodes.get('Background')
    background.inputs['Color'].default_value = (.065, .092, .126, 1.)
    background.inputs['Strength'].default_value = .6
    scene.world = world
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 2
    scene.render.resolution_x = 896
    scene.render.resolution_y = 1024
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.filepath = '//previews/portrait.png'
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'


def main():
    if not bpy.app.background or bpy.data.filepath or bpy.context.preferences.filepaths.use_scripts_auto_execute:
        raise RuntimeError('Run in a fresh --background --factory-startup --disable-autoexec process.')
    if '--' not in sys.argv:
        raise ValueError('Specify a new output directory after --')
    dest = Path(sys.argv[sys.argv.index('--')+1]).resolve()
    if not dest.is_relative_to(ROOT):
        raise ValueError('Keep all output in the project')
    dest.mkdir(parents=True, exist_ok=True)
    output = dest/'FaceMaker.blend'
    if output.exists():
        raise FileExistsError(output)
    scene = bpy.context.scene
    scene.name = 'FaceMaker · 01'
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for coll in list(bpy.data.collections):
        bpy.data.collections.remove(coll)
    head = create_head()
    studio(scene)
    guide = bpy.data.texts.new('请先阅读 · 捏脸操作.txt')
    guide.write('FaceMaker   /   01\n\n选中人头，在右侧绿色三角形的「形态键 / Shape Keys」展开列表。\n'
                '选中 01 至 12 任一行，调节值 Value。0 为中性，范围 -1 至 +1。\n'
                '中键旋转，滚轮缩放。小键盘 1 回正面。\n'
                '复位请把改过的各项设为 0，另存请按 Ctrl Shift S。\n\n'
                '头部基础网格  GEO-head_animation_realistic\n'
                'Human Base Meshes v1.4.1 • Blender Studio and community contributions • CC0\n'
                'https://www.blender.org/download/demo-files/#assets\n')
    guide.use_module = False
    guide.use_fake_user = True
    configure_scene(head, controls=None)
    bpy.context.view_layer.update()
    result = bpy.ops.wm.save_as_mainfile(filepath=str(output), compress=True, check_existing=True)
    assert 'FINISHED' in result and output.is_file()
    print("FaceMaker saved", output)


if __name__ == '__main__':
    main()
