"""FMEXPR01. Offline generation only. The resulting project needs no script."""
import hashlib
import math
import os
import runpy
import struct
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.kdtree import KDTree

# Fixed sibling, separately pinned and read-locked by the launcher. Never use
# a path from the input packet. Load source directly, without a .pyc lookup.
source = Path(__file__).with_name('cycles.py')
if hashlib.sha256(source.read_bytes()).hexdigest() != 'd6c565ea7168c688b4d81ca1ae0f5e387e75e77a2cae71a7f3ca91061c26eadf':
    raise RuntimeError('Renderer changed')
render = SimpleNamespace(**runpy.run_path(str(source), init_globals=dict(bpy=bpy, Matrix=Matrix, Vector=Vector)))
require = render.require
LIMIT = 160 * 1024**2
MINIMUM = 112 + 2*7343972 + 22*4 + 32
NAMES = tuple(side + key for key in ('抬眉头', '抬眉尾', '皱眉压眉头', '压眉尾',
              '上睑下压', '眯眼', '提颊', '提鼻翼', '嘴角下压') for side in ('画面左侧', '画面右侧')) + (
              '收抿双唇', '双唇前噘', '提下巴')
LABELS = [f'{i:02d} · {name}' for i, name in enumerate(NAMES, 1)]


def validate_groom(part):
    """Reject malformed ribbons before passing any geometry to Blender."""
    faces, n = part.idx, len(part.pos)
    require(np.bincount(faces.ravel(), minlength=n).max() <= 192)
    if part.kind in (2, 3):
        brow = part.kind == 2
        stride = 10 if brow else 12
        count = n // stride
        require(n == stride*count and ((1 <= count <= 5000) if brow else (count == 228)))
        offsets = np.arange(count)[:, None, None]*stride + np.arange(stride//2-1)[None, :, None]*2
        expected = np.stack([offsets + ([0, 2, 1] if brow else [0, 1, 2]),
                             offsets + ([2, 3, 1] if brow else [2, 1, 3])], axis=2)
        require(np.array_equal(faces, expected.reshape(-1, 3)))
        return
    require(part.kind == 1 and n >= 30)
    if faces[0, 0] == 0:
        # Short styles use a 192-triangle fan at the crown, then quad strips.
        ring = np.arange(1, 193)
        require(np.array_equal(faces[:192], np.column_stack((ring*0, ring, np.roll(ring, -1)))))
        faces = faces[192:]
    require(len(faces) >= 2 and len(faces) % 2 == 0)
    left, right = faces[::2], faces[1::2]
    require(np.array_equal(left[:, 1], right[:, 0]) and np.array_equal(left[:, 2], right[:, 2])
            and np.all(left[:, 0] != right[:, 1]))
    # Catch duplicates regardless of winding and prevent pathological fans.
    a, b, c = np.sort(faces.astype(np.int64), axis=1).T
    require(len(np.unique((a*n+b)*n+c)) == len(faces))


def validate_pair(live, clean, count):
    require(len(live.parts) == len(clean.parts) == count)
    require(clean.smileLeft == clean.smileRight == 0)
    require(np.max(np.abs(clean.eyes[:, 1] - [0, -math.cos(.088), -math.sin(.088)])) < 1.e-5)
    require(np.array_equal(clean.eyes[:, 0], live.eyes[:, 0]))
    for key in render.FIELDS[:-2] + ['skin', 'lip', 'iris', 'yaw', 'pitch', 'key']:
        require(np.array_equal(getattr(live, key), getattr(clean, key)))
    last = -1
    for a, b in zip(live.parts, clean.parts):
        require(last < a.kind == b.kind and np.array_equal(a.idx, b.idx)
                and np.array_equal(a.rest, b.rest) and np.max(np.abs(a.pos-b.pos)) < 40)
        if a.kind:
            require(np.array_equal(a.info, b.info))
            validate_groom(a)
        last = a.kind


def parse(blob):
    require(MINIMUM <= len(blob) <= LIMIT and blob[:8] == b'FMEXPR01')
    data = memoryview(blob)[:-32]
    require(hashlib.sha256(data).digest() == blob[-32:])
    size, count, first, second, payload, *weights = struct.unpack_from('<26I', data, 8)
    require(size == len(NAMES) and 1 <= count <= 4 and max(weights) <= 100)
    require(7343972 <= first == second <= render.LIMIT and payload <= 48*1024**2
            and 112+first+second+payload == len(data))
    # Both embedded records pass the original parser, including its pinned
    # template and triangle hashes, scalar limits, exact EOF and own digest.
    live = render.parse(data[112:112+first])
    at = 112+first+second
    clean = render.parse(data[112+first:at])
    validate_pair(live, clean, count)
    values = np.array(weights, dtype=np.float64)/100
    layers = [SimpleNamespace(targets=[]) for _ in live.parts]
    for key in range(-1, size):
        for index, (part, layer) in enumerate(zip(live.parts, layers)):
            require(at+4 <= len(data))
            n, = struct.unpack_from('<I', data, at)
            at += 4
            require(n <= len(part.pos) and at+16*n <= len(data))
            ids = np.frombuffer(data, '<u4', n, at)
            xyz = np.frombuffer(data, '<f4', n*3, at+4*n).reshape(-1, 3)
            at += 16*n
            if n:
                require(ids[-1] < len(part.pos) and np.all(ids[1:] > ids[:-1])
                        and np.isfinite(xyz).all() and np.abs(xyz).max() <= 600)
            if key < 0:
                layer.basis = part.pos.copy()
                if n:
                    require(np.abs(xyz-part.pos[ids]).max() <= 24)
                    layer.basis[ids] = xyz
                layer.linear = layer.basis.astype(np.float64)
                layer.span = np.zeros_like(layer.basis)
                continue
            require(index != 0 or n > 0)
            if n:
                delta = xyz.astype(np.float64)-layer.basis[ids]
                require(np.abs(delta).max() <= 24 and np.any(delta, axis=1).all())
                layer.linear[ids] += delta * values[key]
                layer.span[ids] += np.abs(delta)
            layer.targets.append((ids, xyz))
    require(at == len(data))
    for layer, part in zip(layers, live.parts):
        layer.residual = part.pos-layer.linear
        # Bound cumulative deformation and reject a mismatched live record.
        require(layer.span.max() <= 80 and np.abs(layer.residual).max() <= (2 if part.kind == 1 else .65))
        if part.kind in (2, 3) or not any(weights) or (sum(weights) == 100 and max(weights) == 100):
            require(np.abs(layer.residual).max() < .0001)
        if part.kind == 0:
            skin = np.concatenate((part.idx[:sum(render.GROUPS[:2])//3], part.idx[-render.GROUPS[-1]//3:]))
            require(np.abs(layer.residual[skin]).max() < .00015)
    return SimpleNamespace(live=live, clean=clean, layers=layers, values=values)


def link_weight(owner, path, key):
    driver = owner.driver_add(path).driver
    driver.type = 'AVERAGE'  # Native single-property link, no script expression.
    item = driver.variables.new()
    item.type = 'SINGLE_PROP'
    target = item.targets[0]
    target.id_type = 'KEY'
    target.id = key.id_data
    target.data_path = key.path_from_id('value')


class Nodes:
    def __init__(self, name):
        self.tree = bpy.data.node_groups.new(name, 'GeometryNodeTree')
        for side in ('INPUT', 'OUTPUT'):
            self.tree.interface.new_socket(name='Geometry', in_out=side, socket_type='NodeSocketGeometry')
        self.src = self.node('NodeGroupInput', -1320, 200)
        self.out = self.node('NodeGroupOutput', 980, 200)
        self.move = self.node('GeometryNodeSetPosition', 730, 200)
        self.link(self.src.outputs[0], self.move.inputs['Geometry'])
        self.link(self.move.outputs[0], self.out.inputs[0])

    def node(self, kind, x, y):
        node = self.tree.nodes.new(kind)
        node.location = x, y
        return node

    def link(self, src, dst):
        self.tree.links.new(src, dst)

    def attribute(self, name, kind, x, y):
        n = self.node('GeometryNodeInputNamedAttribute', x, y)
        n.data_type = kind
        n.inputs['Name'].default_value = name
        return n.outputs[0]

    def math(self, op, a, b, x, y):
        n = self.node('ShaderNodeMath', x, y)
        n.operation = op
        for i, arg in enumerate((a, b)):
            if isinstance(arg, float):
                n.inputs[i].default_value = arg
            else:
                self.link(arg, n.inputs[i])
        return n.outputs[0]

    def attach(self, obj):
        mod = obj.modifiers.new(self.tree.name, 'NODES')
        mod.node_group = self.tree
        return mod


def correction(obj, keys, values, difference):
    # Native compact bump function in weight space. Exactly 1 at the live
    # pose, zero at the origin and each single-key endpoint. The relative
    # targets stay untouched, even after an edit or a reset.
    if np.abs(difference).max() < .00005:
        return
    radius2 = min(.25, float(values @ values), float(values @ values + 1 - 2*values.max()))
    require(radius2 > 1.e-8)
    graph = Nodes('当前组合 · 局部贴合')
    attr = '当前组合贴合量'
    render.attribute(obj.data, attr, difference*.001)
    slots = [graph.tree.interface.new_socket(name=name, in_out='INPUT', socket_type='NodeSocketFloat')
             for name in LABELS]
    squares = []
    for j in range(7):
        y = -j*260-150
        triple = graph.node('ShaderNodeCombineXYZ', -1040, y)
        for k in range(3):
            graph.link(graph.src.outputs[3*j+k+1], triple.inputs[k])
        dist = graph.node('ShaderNodeVectorMath', -850, y)
        dist.operation = 'DISTANCE'
        graph.link(triple.outputs[0], dist.inputs[0])
        dist.inputs[1].default_value = values[3*j:3*j+3]
        d = dist.outputs['Value']
        squares.append(graph.math('MULTIPLY', d, d, -660, y))
    for step in range(3):
        squares = [graph.math('ADD', v, squares[k+1], -470+step*180, -170-k*260*(2**step))
                   if k+1 < len(squares) else v for k, v in enumerate(squares) if k % 2 == 0]
    scale = graph.math('MULTIPLY', squares[0], float(-1/radius2), 90, -170)
    ramp = graph.math('ADD', 1., scale, 270, -170)
    ramp.node.use_clamp = True
    # Smooth the decay and its first derivative at the edge of the patch.
    smooth = graph.node('ShaderNodeMapRange', 490, -240)
    smooth.interpolation_type = 'SMOOTHSTEP'
    graph.link(ramp, smooth.inputs[0])
    vector = graph.node('ShaderNodeVectorMath', 510, 0)
    vector.operation = 'SCALE'
    graph.link(graph.attribute(attr, 'FLOAT_VECTOR', 255, 30), vector.inputs[0])
    graph.link(smooth.outputs[0], vector.inputs['Scale'])
    graph.link(vector.outputs[0], graph.move.inputs['Offset'])
    mod = graph.attach(obj)
    for key, slot in zip(keys, slots):
        link_weight(mod, '["'+slot.identifier+'"]', key)


def bind_strands(curves, mesh, part, used):
    # Extra Cycles strands follow displacements from the exported live pose.
    # On brows the paired edges share their translation. For beard stubble
    # both samples of each short shaft follow one nearest root.
    ref = part.pos[used]*.001
    render.attribute(mesh.data, '初始位置', ref)
    n = len(curves.data.points)
    if part.kind == 2 and len(used) == 2*n:
        ids = np.arange(n, dtype=np.int32)*2
    else:
        pos = np.empty(3*n, np.float32)
        curves.data.attributes['position'].data.foreach_get('vector', pos)
        tree = KDTree(len(used))
        for i, co in enumerate(ref):
            tree.insert(co, i)
        tree.balance()
        step = 2 if not part.kind else 1
        ids = np.repeat(np.fromiter((tree.find(p)[1] for p in pos.reshape(-1, 3)[::step]),
                                   dtype=np.int32), step)
    index = curves.data.attributes.new('跟随顶点', 'INT', 'POINT')
    index.data.foreach_set('value', ids)
    graph = Nodes('细丝 · 跟随网格')
    info = graph.node('GeometryNodeObjectInfo', -830, 0)
    info.inputs['Object'].default_value = mesh
    delta = graph.node('ShaderNodeVectorMath', -470, -190)
    delta.operation = 'SUBTRACT'
    graph.link(graph.node('GeometryNodeInputPosition', -830, -310).outputs[0], delta.inputs[0])
    graph.link(graph.attribute('初始位置', 'FLOAT_VECTOR', -830, -420), delta.inputs[1])
    sample = graph.node('GeometryNodeSampleIndex', 120, 0)
    sample.data_type = 'FLOAT_VECTOR'
    sample.domain = 'POINT'
    graph.link(info.outputs['Geometry'], sample.inputs['Geometry'])
    graph.link(delta.outputs[0], sample.inputs['Value'])
    graph.link(graph.attribute('跟随顶点', 'INT', -270, -420), sample.inputs['Index'])
    graph.link(sample.outputs[0], graph.move.inputs['Offset'])
    graph.attach(curves)


def editable(packet):
    live = packet.live
    scene = render.studio(live)
    scene.name = '01 · 可编辑表情'
    render.model(live)
    meshes = {ob['FM_kind']: ob for ob in scene.objects if 'FM_kind' in ob}
    require(len(meshes) == len(live.parts))
    head = meshes[0]
    head.name = '01 · 头像 · 在此调表情'
    controls = []
    for part, layer in zip(live.parts, packet.layers):
        obj = meshes[part.kind]
        obj['FM_editable'] = True
        used = np.unique(part.idx)
        basis = layer.basis[used]*.001
        obj.data.vertices.foreach_set('co', basis.ravel())
        obj.data.update()
        if not part.kind or any(len(ids) for ids, _ in layer.targets):
            obj.shape_key_add(name='基础 · 保留浅笑和视线', from_mix=False)
            obj.data.shape_keys.use_relative = True
            for i, (ids, xyz) in enumerate(layer.targets):
                if part.kind and not len(ids):
                    continue
                key = obj.shape_key_add(name=LABELS[i], from_mix=False)
                pos = layer.basis.copy()
                pos[ids] = xyz
                key.data.foreach_set('co', (pos[used]*.001).ravel())
                key.value = packet.values[i]
                if not part.kind:
                    controls.append(key)
                else:
                    link_weight(key, 'value', controls[i])
            correction(obj, controls, packet.values, layer.residual[used])
        for ob in scene.objects:
            if ob.type == 'CURVES' and ob.name.startswith(('胡茬', '发丝', '眉毛', '无')[part.kind]):
                bind_strands(ob, obj, part, used)
    head.active_shape_key_index = 1
    head.select_set(True)
    bpy.context.view_layer.objects.active = head
    for area in bpy.context.screen.areas:
        if area.type == 'PROPERTIES':
            area.spaces.active.context = 'DATA'
    bpy.context.view_layer.update()
    return scene


def build(packet):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = editable(packet)
    neutral = bpy.data.scenes.new('02 · 全放松 · 静态对照')
    bpy.context.window.scene = neutral
    render.studio(packet.clean)
    render.model(packet.clean)
    for obj in neutral.objects:
        if 'FM_kind' in obj:
            obj.name = '全放松 · '+('头像', '发束', '眉毛', '睫毛')[obj['FM_kind']]
    # Same camera and light matrices, even when the groom top moves.
    for obj in neutral.objects:
        if obj.type in ('LIGHT', 'CAMERA'):
            original = scene.objects[obj.name.rsplit('.', 1)[0]]
            # An inactive scene may have an unevaluated world matrix. These
            # objects are unparented, so copy their authored transforms.
            obj.location = original.location.copy()
            obj.rotation_euler = original.rotation_euler.copy()
    neutral.camera.data.ortho_scale = scene.camera.data.ortho_scale
    bpy.context.view_layer.update()
    bpy.context.window.scene = scene
    for item in (scene, neutral):
        item.render.filepath = '//Expression-'
        item.cycles.device = 'CPU'
    bpy.context.view_layer.update()
    return scene


def main():
    start = time.monotonic()
    require(bpy.app.version == (4, 5, 18) and not bpy.app.online_access
            and not bpy.context.preferences.filepaths.use_scripts_auto_execute)
    stage = Path(os.environ['FM_STAGE'])
    require(not any(stage.iterdir()))
    try:
        packet = parse(sys.stdin.buffer.read(LIMIT+1))
    except (ValueError, IndexError, struct.error):
        print('FM_REJECT', flush=True)
        raise
    scene = build(packet)
    device = render.accelerator()
    print('FM_START', device, flush=True)
    bpy.context.preferences.filepaths.save_version = 0
    blend, image = stage/'Expressions.blend', stage/'Current.png'
    require(not blend.exists() and not image.exists())
    bpy.ops.wm.save_as_mainfile(filepath=str(blend), compress=True, relative_remap=False)
    scene.cycles.device = 'CPU' if device == 'CPU' else 'GPU'
    try:
        bpy.ops.render.render()
    except RuntimeError:
        if device == 'CPU':
            raise
        print('FM_RETRY CPU', flush=True)
        scene.cycles.device = 'CPU'
        bpy.ops.render.render()
    bpy.data.images['Render Result'].save_render(str(image), scene=scene)
    print('FM_READY', round(time.monotonic()-start, 1), flush=True)


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        import traceback
        print('FM_ERROR', type(exc).__name__, traceback.extract_tb(exc.__traceback__)[-1].lineno, flush=True)
        raise
