"""Read an existing FaceMaker.blend, test its evaluated geometry and save a new example."""
from pathlib import Path
import hashlib
import sys
import json
import bpy
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from model import ROOT, LABELS, ZERO, DEMO, model, mix
from brows import add_brows

SOURCE = Path(bpy.data.filepath)
DEST = SOURCE.parent
EXAMPLE = DEST/'examples'/'FaceMaker-demo.blend'
REPORT = DEST/'checks'/'blender.json'


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def inspect_scene():
    c = bpy.context
    assert not c.preferences.filepaths.use_scripts_auto_execute
    assert not bpy.app.online_access
    assert not bpy.data.libraries and not bpy.data.actions
    assert all(t.name.endswith('.txt') and not t.use_module for t in bpy.data.texts)
    assert all(not getattr(obj, 'animation_data', None) for obj in
               (*bpy.data.objects, *bpy.data.shape_keys, *bpy.data.meshes, *bpy.data.materials))
    head = c.view_layer.objects.active
    assert head.type == 'MESH' and head.select_get() and head.visible_get()
    assert c.mode == 'OBJECT' and head.active_shape_key_index == 1 and not head.show_only_shape_key
    assert len(c.visible_objects) == 1
    keys = head.data.shape_keys
    blocks = list(keys.key_blocks)
    assert keys.use_relative and [k.name for k in blocks[1:]] == list(LABELS)
    assert all((k.slider_min, k.slider_max, k.mute, k.relative_key) == (-1., 1., False, blocks[0])
               for k in blocks[1:])
    assert len(head.modifiers) == 1 and head.modifiers[0].levels == 2 and head.modifiers[0].show_viewport
    spaces = {a.type:a.spaces.active for a in c.screen.areas}
    view = spaces['VIEW_3D']
    assert spaces['PROPERTIES'].context == 'DATA'
    assert view.region_3d.view_perspective == 'ORTHO'
    assert np.allclose(tuple(view.region_3d.view_rotation), [.5**.5, .5**.5, 0, 0], atol=1.e-6)
    assert view.shading.type == 'SOLID' and view.shading.color_type == 'MATERIAL'
    assert sum(o.type=='LIGHT' for o in c.scene.objects) == 4 and c.scene.camera
    return head, blocks[1:]


def sample(head, normals=False):
    bpy.context.view_layer.update()
    ev = head.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    coords = np.empty(len(ev.vertices)*3, dtype='f')
    ev.vertices.foreach_get('co', coords)
    assert np.isfinite(coords).all()
    if not normals:
        return coords.reshape(-1,3)*1000
    n = np.empty(len(ev.polygons)*3, dtype='f')
    ev.polygons.foreach_get('normal', n)
    assert np.isfinite(n).all()
    return coords.reshape(-1,3)*1000, n.reshape(-1,3)


def maximum(a,b):
    return float(np.linalg.norm(a-b, axis=1).max())


def main():
    assert bpy.app.background and SOURCE.is_relative_to(ROOT) and SOURCE.name == 'FaceMaker.blend'
    assert not EXAMPLE.exists() and not REPORT.exists(), 'Choose a fresh build directory'
    before = digest(SOURCE)
    verts, faces, slots, fields = model()
    add_brows(verts, faces, slots, fields)
    head, keys = inspect_scene()
    assert len(head.data.polygons) == len(faces)
    assert [p.material_index for p in head.data.polygons] == slots
    assert all(k.value == 0.0 for k in keys)
    neutral, n0 = sample(head, True)
    report = dict(blender=bpy.app.version_string, build=bpy.app.build_hash.decode(),
                  source_sha256=before, online_access=bpy.app.online_access,
                  autoexec=bpy.context.preferences.filepaths.use_scripts_auto_execute,
                  active=head.name, first_key=head.active_shape_key.name,
                  view='DATA / ORTHO front / SOLID MATERIAL',
                  cage_vertices=len(verts), cage_faces=len(faces),
                  evaluated_vertices=len(neutral), evaluated_faces=len(n0), cases=[])

    def check(name, values, assign=True):
        if assign:
            for key,w in zip(keys, values, strict=True):
                key.value=w
        assert np.allclose([k.value for k in keys], values, atol=1.e-6)
        head.modifiers[0].show_viewport=False
        actual=sample(head)
        head.modifiers[0].show_viewport=True
        expected=np.array(mix(verts, fields, values))
        error=maximum(actual,expected)
        assert error < .001, (name,error)
        current, normals = sample(head, True)
        delta=maximum(current,neutral)
        assert delta > .5 if any(values) else delta < .001
        normal_dot = (normals*n0).sum(axis=1)
        report['cases'].append(dict(name=name, max_change_mm=round(delta,5),
                                     max_cage_error_mm=round(error,7),
                                     min_subdiv_normal_dot=round(float(normal_dot.min()),6),
                                     reversed_vs_neutral=int(np.sum(normal_dot <= 0))))
        print(name, report['cases'][-1])
        return current

    check('neutral',ZERO,False)
    for i,label in enumerate(LABELS):
        for w in (-1., 1.):
            check(label+' '+str(int(w)),ZERO[:i]+(w,)+ZERO[i+1:])
    check('all_positive',(1.,)*len(LABELS))
    check('all_negative',(-1.,)*len(LABELS))
    check('alternating',(-1.,1.)*6)
    check('alternating_inverse',(1.,-1.)*6)
    combined = check('demo',DEMO)
    EXAMPLE.parent.mkdir(exist_ok=True)
    assert 'FINISHED' in bpy.ops.wm.save_as_mainfile(filepath=str(EXAMPLE), copy=True, compress=True,
                                                      relative_remap=False, check_existing=True)
    assert 'FINISHED' in bpy.ops.object.shape_key_clear()
    check('reset_after_demo',ZERO,False)
    assert 'FINISHED' in bpy.ops.wm.open_mainfile(filepath=str(EXAMPLE), load_ui=True, use_scripts=False)
    head, keys = inspect_scene()
    restored = check('demo_reopened',DEMO,False)
    report['reopen_delta_mm']=maximum(combined, restored)
    assert report['reopen_delta_mm'] < .001
    check('edit_after_reopening',(-.62,)+DEMO[1:])
    assert 'FINISHED' in bpy.ops.object.shape_key_clear()
    reset=check('reset_after_reopening',ZERO,False)
    report['reset_delta_mm']=maximum(neutral,reset)
    report['demo_sha256']=digest(EXAMPLE)
    assert digest(SOURCE)==before
    assert not any(case['reversed_vs_neutral'] for case in report['cases'])
    REPORT.parent.mkdir(exist_ok=True)
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n', encoding='utf8')
    print("PASS:",len(report['cases']),"states and save/reopen")


if __name__=='__main__':
    main()
