"""Mesh construction and relative shape deltas. All dimensions before Blender import are mm."""
from pathlib import Path
from math import sin, cos, pi, asin
import gzip
import hashlib
import json

ROOT = Path(__file__).resolve().parents[1]
HEAD_VERTS = 3242
HEAD_FACES = 3234
EYE = (32.29, 0.0, -0.25)
RADIUS = 11.78
LABELS = (
    '01  眼距 · 远近', '02  眼睑 · 开合', '03  眼尾 · 上扬',
    '04  鼻梁 · 高度', '05  鼻翼 · 宽度', '06  鼻尖 · 上翘',
    '07  嘴唇 · 厚度', '08  嘴型 · 宽度', '09  嘴角 · 上扬',
    '10  颧骨 · 饱满', '11  下颌 · 宽度', '12  下巴 · 长度',
)
DEMO = (0.68, 0.68, 0.58, 0.85, -0.72, 0.55, 0.56, 0.52, 0.78, 0.32, -0.86, -0.52)
ZERO = (0.0,) * len(LABELS)
# Material slot IDs on the combined mesh
CLAY, LIP, WHITE, LIMBUS, IRIS, AMBER, PUPIL, LASH, BROW, BROW_EDGE = range(10)


def smooth(x, a, b):
    """C1 transition. Reversed bounds give a smooth falloff."""
    t = min(1., max(0., (x-a)/(b-a)))
    return t*t*(3-2*t)


def window(x, a, b, c, d):
    return smooth(x, a, b)*smooth(x, d, c)


def deltas(point):
    x, y, z = point
    side = 1 if x >= 0 else -1
    u = abs(x)
    # Translate the entire socket rim, with a plateau around the eyeball.
    d = u - EYE[0]
    h = z - EYE[2]
    socket = smooth(y, 37, 14)*smooth(abs(h), 33, 11)
    separation = 3.8*side*socket*window(u, 1, 16, 48, 71)
    # Tangents of spherical rotation about the eye centre. The eyelid keeps its
    # depth while the outer fold eases into the brow and cheek.
    lid = (smooth(abs(d), 14, 5)*smooth(abs(h), 15, 6)*smooth(y, 4, -6)
           * (0.28*smooth(h, -4.5, 2.9) - 0.092))
    tilt = 0.147*socket*smooth(abs(d), 26, 13)
    bridge = (smooth(u, 16, 2)*window(z, -36, -16, -6, 20)*smooth(y, -6, -20))
    wings = (window(u, 2, 14, 19, 34)*window(z, -57, -44, -35, -17)
             * smooth(y, -4, -21))
    tip = smooth(u, 19, 3)*window(z, -54, -43, -32, -15)*smooth(y, -18, -36)
    # Continuous fields across both lip surfaces keep the resting seam together.
    l = z+72.6
    oral = smooth(y, 5, -13)
    lip = smooth(u, 25, 6)*smooth(abs(l), 19, 7)*smooth(y, -8, -24)
    width = 4.4*side*window(u, 0, 23, 26, 49)*smooth(abs(l), 27, 6)*oral
    corner = window(u, 3, 23, 26, 45)*smooth(abs(l), 23, 4)*oral
    cheek = (window(u, 21, 48, 57, 75)*window(z, -65, -35, -29, -10)
             * smooth(y, 46, 8))
    jaw = (smooth(u, 8, 49)*window(z, -129, -88, -80, -26)
           * window(y, -19, 7, 55, 95))
    chin = smooth(u, 52, 12)*window(z, -156, -120, -109, -81)*smooth(y, 61, 12)
    return (
        (separation, 0, 0), (0, h*lid, -y*lid), (-side*h*tilt, 0, d*tilt),
        (0, -4.6*bridge, 0), (side*3.3*wings, 0, 0), (0, -1.1*tip, 3.5*tip),
        (0, -1.95*lip, 0.26*l*lip), (width, 0, 0), (0, 0.8*corner, 3.25*corner),
        (side*3.2*cheek, -3.5*cheek, 0), (side*5.6*jaw, 0, 0),
        (0, -1.5*chin, -6.9*chin),
    )


def lip_faces(faces):
    """Follow the source lip loops across quads from midline to commissure."""
    adj = {}
    shared = {}
    for f in faces:
        for a, b in zip(f, f[1:]+f[:1]):
            adj.setdefault(a, set()).add(b)
            adj.setdefault(b, set()).add(a)
            shared.setdefault(tuple(sorted((a, b))), set()).update(f)

    def ring(a, b):
        found = {a}
        while b not in found:
            found.add(b)
            nxt, = adj[b]-shared[tuple(sorted((a, b)))]
            a, b = b, nxt
        assert len(found) == 38
        return found

    outer = ring(3104, 1887)
    middle = ring(3103, 2482)
    inner = ring(3102, 2030)
    lip = outer | middle | inner
    return [LIP if set(p).issubset(lip) or len(inner.intersection(p)) >= 2 else CLAY for p in faces]


def add_eye(verts, faces, slots, side):
    # Concentric quad loops on a closed sphere. Iris and pupil use the same
    # geometry as the sclera to avoid floating decals and z-fighting.
    n = 48
    cx, cy, cz = EYE
    v0 = len(verts)
    def globe(x, y, z):
        # Bring the gaze slightly below the geometric centre of the eye.
        a = 0.088
        return side*cx+x, cy+y*cos(a)-z*sin(a), cz+y*sin(a)+z*cos(a)
    verts.append(globe(0, -RADIUS, 0))
    radii = [1.2, 2.32, 2.62, 3.25, 4.35, 5.05, 5.48, 5.92]
    rings = [asin(r/RADIUS) for r in radii]
    rings += [rings[-1]+(pi-rings[-1])*i/19 for i in range(1, 19)]
    colors = [PUPIL, PUPIL, LIMBUS, AMBER, IRIS, IRIS, IRIS, LIMBUS]
    for k, theta in enumerate(rings):
        start = len(verts)
        for i in range(n):
            a = 2*pi*i/n
            r = RADIUS*sin(theta)
            verts.append(globe(r*cos(a), -RADIUS*cos(theta), r*sin(a)))
        for i in range(n):
            a, b = start+i, start+(i+1)%n
            faces.append([a-n, a, b, b-n] if k else [v0, a, b])
            slots.append(colors[k] if k < len(colors) else WHITE)
    end = len(verts)
    verts.append(globe(0, RADIUS, 0))
    for i in range(n):
        faces.append([start+i, end, start+(i+1)%n])
        slots.append(WHITE)


def model():
    data = gzip.decompress((ROOT/'sources'/'head.json.gz').read_bytes())
    if hashlib.sha256(data).hexdigest() != 'ae77ee183f2dbf78464efe39f448be212f594ec0309830165d2c5d9a6c4346b1':
        raise ValueError('Unexpected head topology or coordinates')
    verts, faces = json.loads(data)
    slots = lip_faces(faces)
    upper_lid = {1819,1813,2404,1818,1814,1815,1816,1836,1837,2401,1838,1839,1840,1841,
                 277,271,862,276,272,273,274,294,295,859,296,297,298,299}
    for i, face in enumerate(faces):
        if set(face).issubset(upper_lid):
            slots[i] = LASH
    fields = [deltas(p) for p in verts]
    # Slightly softer resting vermilion. Keep the seam and both corners fixed.
    for i, row in enumerate(fields):
        verts[i] = [x - .36*w for x,w in zip(verts[i], row[6])]
    for side in (-1, 1):
        n = len(verts)
        add_eye(verts, faces, slots, side)
        fields.extend([((3.8*side, 0, 0),)+((0, 0, 0),)*(len(LABELS)-1)]*(len(verts)-n))
    return verts, faces, slots, fields


def mix(verts, fields, values):
    """Evaluate relative keys independently of Blender for comparison."""
    active = [(i, w) for i, w in enumerate(values) if w]
    return [tuple(coord+sum(w*d[i][axis] for i, w in active) for axis, coord in enumerate(p))
            for p, d in zip(verts, fields)]
