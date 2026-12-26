"""Bake a freshly built V0.0.1 template for offline WebGL."""
import base64
import hashlib
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[1]
SCALE = 4096  # units per millimetre for signed, sparse displacements


def packed(array, dtype):
    return base64.b64encode(array.astype(dtype).tobytes()).decode('ascii')


def read(items, name, width=3, dtype=np.float32):
    values = np.empty(len(items) * width, dtype=dtype)
    items.foreach_get(name, values)
    return values.reshape(-1, width)


def evaluated(obj):
    bpy.context.view_layer.update()
    return obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data


def coordinates(obj, keys, weights):
    for key, value in zip(keys, weights, strict=True):
        key.value = float(value)
    return read(evaluated(obj).vertices, 'co') * 1000


def oral_cavity(triangles, slots):
    # The lip material forms a closed ring separating the inside of the mouth
    # from the face. The throat receives almost no light through that slit.
    skin = triangles[slots == 0]
    parent = list(range(int(skin.max()) + 1))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for a, b, c in skin.tolist():
        parent[root(b)] = parent[root(c)] = root(a)
    vertices = np.unique(skin)
    components = np.array([root(i) for i in vertices])
    ids, sizes = np.unique(components, return_counts=True)
    if len(ids) != 2:
        raise ValueError('Expected separate outer face and inner mouth')
    return vertices[components == ids[np.argmin(sizes)]]


def ambient(points, normals, triangles, slots):
    """Cosine-weighted visibility from the neutral surface, smoothed along edges."""
    tree = BVHTree.FromPolygons(points.tolist(), triangles.tolist(), all_triangles=True)
    count = 128
    samples = []
    for i in range(count):
        r = math.sqrt((i + .5) / count)
        angle = i * 2.399963229728653
        samples.append((math.cos(angle)*r, math.sin(angle)*r, math.sqrt(1-r*r)))
    result = np.ones(len(points))
    # The eyelids move relative to the eyeball. Shade the eye itself in the viewer.
    skin = np.unique(triangles[(slots < 2) | (slots >= 7)])
    for i in skin:
        n = Vector(normals[i]).normalized()
        u = n.orthogonal().normalized()
        v = n.cross(u)
        origin = Vector(points[i]) + .045*n
        blocked = 0
        for x, y, z in samples:
            distance = tree.ray_cast(origin, u*x + v*y + n*z, 85.0)[3]
            if distance is not None:
                blocked += 1 - (distance/85)**.85
        result[i] -= blocked / count
    a = triangles.flatten()
    b = triangles[:, [1, 2, 0]].flatten()
    neighbors = np.bincount(a)
    for _ in range(2):
        average = np.bincount(a, weights=result[b]) / neighbors
        result = .6*result + .4*average
    result[oral_cavity(triangles, slots)] *= .074
    return np.rint(result*255)


def main():
    if not bpy.app.background or bpy.data.filepath or bpy.context.preferences.filepaths.use_scripts_auto_execute:
        raise RuntimeError('Use export-studio.cmd with a fresh, offline Blender process')
    dest = Path(sys.argv[sys.argv.index('--')+1]).resolve()
    if not dest.is_relative_to(ROOT / 'work') or not dest.is_dir():
        raise ValueError('Expected a project-local work directory')
    if bpy.app.online_access or (dest/'model.js').exists():
        raise RuntimeError('Use a new offline export directory')
    # Build from the pinned mesh in this process. Never load an external template.
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import build
    build.main()
    source = dest/'FaceMaker.blend'
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    bpy.ops.wm.open_mainfile(filepath=str(source), load_ui=False, use_scripts=False)
    head, = (o for o in bpy.context.scene.objects if o.type == 'MESH')
    shapes = head.data.shape_keys
    keys = list(shapes.key_blocks)[1:]
    if not shapes.use_relative or len(keys) != 12 or any(
        k.relative_key != shapes.reference_key or k.value or k.slider_min != -1 or k.slider_max != 1
        for k in keys
    ):
        raise ValueError('Expected the neutral template with twelve relative keys')
    mesh = evaluated(head)
    positions = read(mesh.vertices, 'co') * 1000
    normals = read(mesh.vertices, 'normal')
    triangles = read(mesh.loop_triangles, 'vertices', 3, np.int32)
    polygon_ids = read(mesh.loop_triangles, 'polygon_index', 1, np.int32).ravel()
    slots = read(mesh.polygons, 'material_index', 1, np.int32).ravel()[polygon_ids]
    materials = []
    for index, m in enumerate(mesh.materials):
        surface = m.node_tree.nodes['Principled BSDF'].inputs
        materials.append(dict(name=m.name, color=list(m.diffuse_color)[:3], roughness=m.roughness,
                              specular=surface['Specular IOR Level'].default_value,
                              count=int((slots == index).sum()) * 3))
    print('Baking visibility', len(positions), len(triangles), flush=True)
    ao = ambient(positions, normals, triangles, slots)
    model = dict(source=digest, scale=SCALE, keys=[], materials=materials,
                 position=packed(positions, '<f4'), normal=packed(np.rint(normals*32767), '<i2'),
                 ambient=packed(ao, 'u1'), triangles=packed(triangles[np.argsort(slots, kind='stable')], '<u4'))
    report = dict(source=digest, vertices=len(positions), triangles=len(triangles), materials=materials,
                  boundsMM=[positions.min(axis=0).tolist(), positions.max(axis=0).tolist()], tests=[])
    decoded = []
    for key, weights in zip(keys, np.eye(len(keys)), strict=True):
        delta = np.rint((coordinates(head, keys, weights) - positions)*SCALE)
        if not np.isfinite(delta).all() or np.abs(delta).max() > 32767:
            raise ValueError(key.name)
        indices = np.flatnonzero(np.any(delta != 0, axis=1))
        if not len(indices):
            raise ValueError('Empty key ' + key.name)
        model['keys'].append(dict(name=key.name, min=key.slider_min, max=key.slider_max,
                                  ids=packed(indices, '<u4'), delta=packed(delta[indices], '<i2')))
        decoded.append(delta/SCALE)
    # Compare a quantized reconstruction against independent native evaluations.
    cases = [(k.name, -w) for k, w in zip(keys, np.eye(len(keys)), strict=True)]
    cases += [('mixed', [.68, .68, .58, .85, -.72, .55, .56, .52, .78, .32, -.86, -.52]),
              ('minimum', [-1]*12), ('maximum', [1]*12), ('neutral', [0]*12)]
    for label, weights in cases:
        target = coordinates(head, keys, weights)
        actual = positions + sum(w*d for w, d in zip(weights, decoded, strict=True))
        error = float(np.linalg.norm(target-actual, axis=1).max())
        if not error < .002:
            raise ValueError(f'{label} differs by {error} mm')
        report['tests'].append(dict(pose=label, maxErrorMM=error))
    output = dest/'model.js'
    with output.open('x', encoding='utf-8', newline='\n') as file:
        file.write('// Generated by scripts/export_studio.py from FaceMaker.blend. CC0 base mesh, see sources/README.md.\n')
        file.write('window.FaceMakerModel = ')
        json.dump(model, file, ensure_ascii=False, separators=(',', ':'))
        file.write(';\n')
    report['asset'] = hashlib.sha256(output.read_bytes()).hexdigest()
    (dest/'export.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print('Exported', output, flush=True)


if __name__ == '__main__':
    main()
