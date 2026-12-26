"""Bind two tapered brows to samples of the subdivided forehead at build time."""
from math import sin, cos, pi
import bpy
from mathutils import Vector, geometry, bvhtree
from model import HEAD_VERTS, HEAD_FACES, BROW, BROW_EDGE, smooth, ZERO


def surfaces(verts, faces, fields):
    mesh = bpy.data.meshes.new("Temporary surface")
    mesh.from_pydata(verts[:HEAD_VERTS], [], faces[:HEAD_FACES])
    target = bpy.data.objects.new("Temporary surface", mesh)
    bpy.context.scene.collection.objects.link(target)
    target.modifiers.new("Surface", 'SUBSURF').levels = 2
    result = []
    # Only eye spacing, eyelids, eye tilt and the bridge overlap the brows.
    for k in (None, 0, 1, 2, 3):
        if k is not None:
            mesh.vertices.foreach_set('co', [x+fields[i][k][j] for i, p in enumerate(verts[:HEAD_VERTS])
                                              for j, x in enumerate(p)])
            mesh.update()
        bpy.context.view_layer.update()
        ev = target.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
        if k is None:
            tris = [tuple(t.vertices) for t in ev.loop_triangles]
        result.append([v.co.copy() for v in ev.vertices])
    bpy.data.objects.remove(target, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    return tris, result


def add_brows(verts, faces, slots, fields):
    tris, (base, *poses) = surfaces(verts, faces, fields)
    tree = bvhtree.BVHTree.FromPolygons(base, tris, all_triangles=True)
    n = 10
    rows = 45
    for side in (-1,1):
        start = len(verts)
        for j in range(rows):
            t = j/(rows-1)
            x = side*(14.6+40*t)
            arch = 14.4 + 3.7*sin(pi*t**1.36) - 3.35*t**5
            width = .09+2.48*smooth(t,0,.125)**.5*(1-.24*t)*smooth(t,1,.45)**.52
            for k in range(n):
                a = k*2*pi/n
                z = arch+width*sin(a)
                hit, normal, idx, distance = tree.ray_cast(Vector((x,-55,z)), Vector((0,1,0)), 100)
                if hit is None:
                    raise ValueError("Brow sample missed forehead")
                ids = tris[idx]
                co = [base[i] for i in ids]
                delta = [tuple(geometry.barycentric_transform(hit, *co, *(pose[i] for i in ids))-hit)
                         for pose in poses]
                height = (.07+width*.17)*cos(a)
                verts.append(tuple(hit+height*normal))
                fields.append(tuple(delta)+((0,0,0),)*(len(ZERO)-len(delta)))
        for j in range(rows-1):
            for k in range(n):
                a = start+j*n+k
                b = start+j*n+(k+1)%n
                f = [a, a+n, b+n, b]
                faces.append(f if side == 1 else f[::-1])
                slots.append(BROW if k in (0,1,n-1,n-2) and j >= 3 else BROW_EDGE)
        for j in (0, rows-1):
            end = list(range(start+j*n,start+(j+1)*n))
            faces.append(end if (side == 1) == (j==0) else end[::-1])
            slots.append(BROW_EDGE)
