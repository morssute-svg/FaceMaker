"""FaceMaker 构建时使用。保存前在物体模式调用 configure_scene(head)。"""

from math import sqrt

import bpy


def _has_sliders(obj):
    """只把有明确可调范围的数值属性视为控件，跳过标签、版本号等元数据。"""
    if obj is None:
        return False
    for name, value in obj.items():
        if name.startswith("_") or type(value) not in (float, int):
            continue
        ui = obj.id_properties_ui(name).as_dict()
        low = ui.get("soft_min", ui.get("min"))
        high = ui.get("soft_max", ui.get("max"))
        if low is not None and high is not None and -2**31 < low < high < 2**31 - 1:
            return True
    return False


def _face_view(space, show_controls):
    # FaceMaker 以米为单位，双眼在原点附近，鼻尖朝 -Y。保留右上角导航器。
    space.show_region_toolbar = False
    space.show_region_ui = show_controls
    space.overlay.show_overlays = False
    space.show_gizmo = True
    space.show_gizmo_navigate = True
    space.lens = 50.0
    space.clip_start = 0.001
    space.clip_end = 10.0

    view = space.region_3d
    view.view_perspective = "ORTHO"
    view.view_rotation = (sqrt(0.5), sqrt(0.5), 0.0, 0.0)
    view.view_location = (0.0, 0.05, -0.025)
    # 常见横屏中给头顶和下巴留白，后台构建时没有最终窗口尺寸。
    view.view_distance = 0.44

    shading = space.shading
    shading.type = "SOLID"
    shading.light = "STUDIO"
    shading.color_type = "MATERIAL"
    shading.background_type = "VIEWPORT"
    shading.background_color = (0.10, 0.12, 0.15)
    shading.show_object_outline = False


def configure_scene(head, controls=None):
    """在当前布局中设置捏脸视图和属性标签。控件必须已在当前视图层中可选。"""
    context = bpy.context
    layer = context.view_layer
    layer.update()
    if head.type != "MESH" or context.mode != "OBJECT":
        raise ValueError("请在物体模式中传入头部网格。")
    custom = _has_sliders(controls)
    target = controls if custom else head
    if layer.objects.get(target.name) != target or not target.visible_get(view_layer=layer):
        raise ValueError("请先将捏脸对象加入当前视图层并设为可见。")

    for obj in layer.objects:
        if obj != target and obj.select_get(view_layer=layer):
            obj.select_set(False, view_layer=layer)
    target.select_set(True, view_layer=layer)
    layer.objects.active = target

    keys = head.data.shape_keys
    if keys and keys.use_relative:
        for index, key in enumerate(keys.key_blocks):
            if index and not key.mute:
                head.active_shape_key_index = index
                head.show_only_shape_key = False
                break

    # 只改当前屏幕上最大的视图和属性编辑器，不切换或重建工作区。
    screen = context.screen or bpy.data.screens.get("Layout")
    if screen is None:
        print("FaceMaker 未找到当前布局。请在物体数据属性中展开形态键。")
        return
    for kind in ("VIEW_3D", "PROPERTIES"):
        candidates = (a for a in screen.areas if a.type == kind)
        area = max(candidates, key=lambda a: a.width * a.height, default=None)
        if area is None:
            print(f"FaceMaker 当前布局中缺少 {kind} 编辑器。")
            continue
        space = area.spaces.active
        if kind == "VIEW_3D":
            _face_view(space, custom)
        else:
            space.use_pin_id = False
            space.pin_id = None
            space.context = "OBJECT" if custom else "DATA"
