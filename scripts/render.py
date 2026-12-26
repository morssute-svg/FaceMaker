"""Render the released scenes using their stored lights, shaders and relative shapes."""
import hashlib
import json
import math
from pathlib import Path
import sys
import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from model import ROOT, DEMO, ZERO, LABELS

source = Path(bpy.data.filepath)
dest = source.parent
demo = dest/'examples'/'FaceMaker-demo.blend'
assert source.is_relative_to(ROOT) and source.name == 'FaceMaker.blend'
assert not bpy.app.online_access and not bpy.context.preferences.filepaths.use_scripts_auto_execute
report = json.loads((dest/'checks'/'blender.json').read_text(encoding='utf8'))
assert hashlib.sha256(source.read_bytes()).hexdigest() == report['source_sha256']
assert hashlib.sha256(demo.read_bytes()).hexdigest() == report['demo_sha256']
folder = dest/'previews'
folder.mkdir(exist_ok=True)
records = []


def shoot(name, angle, values, set_values=False, proof=False):
    scene = bpy.context.scene
    head = bpy.context.view_layer.objects.active
    keys = list(head.data.shape_keys.key_blocks)[1:]
    assert [k.name for k in keys] == list(LABELS)
    for k, value in zip(keys, values, strict=True):
        if set_values:
            k.value = value
        assert abs(k.value-value)<1.e-6
    target = Vector((0, .045+.014*math.sin(math.radians(angle)), -.023))
    phi = math.radians(angle)
    scene.camera.location = target+Vector((.905*math.sin(phi), -.905*math.cos(phi), 0))
    scene.camera.rotation_euler = (target-scene.camera.location).to_track_quat('-Z', 'Y').to_euler()
    path = folder/(name+'.png')
    if path.exists():
        raise FileExistsError(path)
    scene.render.filepath = str(path)
    scene.render.resolution_percentage = 75 if proof else 100
    scene.cycles.samples = 10 if proof else 24
    assert 'FINISHED' in bpy.ops.render.render(write_still=True)
    records.append(dict(file=path.name, source=Path(bpy.data.filepath).name, angle=angle,
                        weights=values, sha256=hashlib.sha256(path.read_bytes()).hexdigest()))


for suffix, angle in [('front',0), ('turn',38), ('side',90)]:
    shoot('neutral-'+suffix,angle,ZERO)
shoot('min',0,(-1,)*12,True,True)
shoot('max',0,(1,)*12,True,True)
assert 'FINISHED' in bpy.ops.wm.open_mainfile(filepath=str(demo), use_scripts=False, load_ui=True)
for suffix, angle in [('front',0), ('turn',38), ('side',90)]:
    shoot('demo-'+suffix,angle,DEMO)
(dest/'checks'/'renders.json').write_text(json.dumps(records,indent=2)+'\n',encoding='utf8')
print('PASS: eight CPU Cycles renders')
