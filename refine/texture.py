"""Optional regional skin and lip response for native Face Maker projects."""
import hashlib
import os
import runpy
import struct
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import bpy


def require(condition, why):
    if not condition:
        raise ValueError(why)


def readers():
    # The launcher holds read locks on both existing readers and this file.
    file = Path(__file__).with_name('expression.py')
    require(hashlib.sha256(file.read_bytes()).hexdigest() ==
            'f8d490e01392216ebc3d7ead56780f248325fe45f20a73ce93d6d2e985b094d7', 'reader')
    return SimpleNamespace(**runpy.run_path(str(file)))


def surface():
    path = Path(__file__).with_name('surface.py')
    require(hashlib.sha256(path.read_bytes()).hexdigest() ==
            'b9e27c60c07f7e3592466c90b4065201b4a985cc2361ee6ab08200194e05597e', 'surface')
    return SimpleNamespace(**runpy.run_path(str(path)))


def finish(pairs):
    # Apply exactly once to both scenes. Stop before saving if either postcondition fails.
    layer = surface()
    v = pairs[0][1]
    started = time.monotonic()
    enabled = layer.apply_all(pairs)
    effects = [name for name, value in (('GRAIN',v.pores), ('SKIN',v.sheen), ('LIP',v.lipGloss)) if value]
    require(enabled == bool(effects), 'surface state')
    for scene, view in pairs:
        obj = layer.head(scene)
        for i in (0, 1):
            slot = obj.material_slots[i]
            if enabled:
                require(slot.link == 'OBJECT' and slot.material.get(layer.TAG) == 1
                        and slot.material != obj.data.materials[i], 'surface slot')
            else:
                require(slot.link == 'DATA' and slot.material == obj.data.materials[i], 'native slot')
        for name in (layer.MAP, layer.DETAIL):
            require((name in obj.data.attributes) == enabled, 'surface field')
    mode = '-'.join(effects) if enabled else 'OFF'
    print('FM_SURFACE', mode, round((time.monotonic()-started)*1000), flush=True)
    return enabled


def main():
    start = time.monotonic()
    require(bpy.app.background and bpy.app.version == (4,5,18) and not bpy.app.online_access
            and not bpy.context.preferences.filepaths.use_scripts_auto_execute, 'offline')
    stage = Path(os.environ['FM_STAGE'])
    require(not any(stage.iterdir()), 'destination')
    fmt = os.environ['FM_FORMAT']
    require(fmt in ('FMREND01','FMEXPR01'), 'format')
    edit = fmt == 'FMEXPR01'
    expression = readers()
    render = expression.render
    reader = expression if edit else render
    try:
        data = reader.parse(sys.stdin.buffer.read(reader.LIMIT+1))
    except (ValueError,IndexError,struct.error):
        print('FM_REJECT',flush=True)
        raise
    if edit:
        scene = expression.build(data)
        clean, = [s for s in bpy.data.scenes if s!=scene]
        pairs = [(scene,data.live),(clean,data.clean)]
        blend, image = stage/'Expressions.blend', stage/'Current.png'
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        scene = render.studio(data)
        render.model(data)
        pairs = [(scene,data)]
        blend, image = stage/'Portrait.blend', stage/'Portrait.png'
    enabled = finish(pairs)
    print('FM_TEXTURE', 'ON' if enabled else 'OFF', len(pairs), flush=True)
    scene.cycles.device = 'CPU'
    device = render.accelerator()
    print('FM_START', device, flush=True)
    bpy.context.preferences.filepaths.save_version = 0
    require(not blend.exists() and not image.exists(), 'exists')
    result = bpy.ops.wm.save_as_mainfile(filepath=str(blend), compress=True, relative_remap=False)
    require('FINISHED' in result and blend.is_file(), 'save')
    scene.cycles.device = 'CPU' if device == 'CPU' else 'GPU'
    try:
        result = bpy.ops.render.render()
    except RuntimeError:
        if device == 'CPU':
            raise
        print('FM_RETRY CPU', flush=True)
        scene.cycles.device = 'CPU'
        result = bpy.ops.render.render()
    require('FINISHED' in result, 'render')
    bpy.data.images['Render Result'].save_render(str(image), scene=scene)
    print('FM_READY', round(time.monotonic()-start, 1), flush=True)


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        import traceback
        print('FM_ERROR', type(exc).__name__, traceback.extract_tb(exc.__traceback__)[-1].lineno, flush=True)
        raise
