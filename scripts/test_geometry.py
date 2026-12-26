"""Tests for the stored control cage. No DCC, packages or network required."""
from itertools import product
from collections import Counter
from math import dist, isfinite
from pathlib import Path
import sys
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from model import model, mix, HEAD_VERTS, HEAD_FACES, LABELS, ZERO, DEMO, ROOT, EYE, RADIUS
import json


def sub(a, b):
    return tuple(x-y for x, y in zip(a, b))


def cross(u, v):
    x,y,z = u
    a,b,c = v
    return y*c-z*b, z*a-x*c, x*b-y*a


def dot(a, b):
    return sum(x*y for x, y in zip(a,b))


def normal(pts):
    if len(pts) == 3:
        a,b,c = pts
        return cross(sub(b,a), sub(c,a))
    if len(pts) == 4:
        a,b,c,d = pts
        return cross(sub(c,a), sub(d,b))
    a = pts[0]
    return tuple(map(sum, zip(*(cross(sub(b,a), sub(c,a)) for b,c in zip(pts[1:], pts[2:])))))


def main():
    v, f, s, d = model()
    assert len(v) == len(d) == 5742 and len(f) == len(s) == 5826
    assert all(isfinite(x) for p in mix(v, d, DEMO) for x in p)
    directed = Counter((a,b) for p in f for a,b in zip(p,p[1:]+p[:1]))
    assert all(count == directed[b,a] == 1 for (a,b),count in directed.items())
    assert all(dist(a,b)==0 for a,b in zip(v, mix(v,d,ZERO)))
    assert all(not any(any(vec) for vec in row) for row,p in zip(d, v) if p[2] < -160)
    targets = [1818,2404,1815,3115,1873,3111,3104,1949,1949,2069,2170,3070]
    report = {'neutral_vertices': len(v), 'polygons':len(f), 'paired_directed_edges': len(directed),
              'controls': {}, 'demo': list(DEMO)}
    for k, label in enumerate(LABELS):
        length = [dist(row[k], (0,0,0)) for row in d]
        count = sum(x > 1.e-6 for x in length[:HEAD_VERTS])
        assert 5 < count < HEAD_VERTS // 2 and 1 < max(length) < 8
        assert length[targets[k]] > 1, label
        report['controls'][label] = dict(changed_head_vertices=count, max_mm=round(max(length),3),
                                         landmark=targets[k], landmark_mm=round(length[targets[k]],3))

    # A face depends on very few controls. Exhaust their signs locally, exactly
    # covering the projections of all 2^12 global +/- combinations on each face.
    least = (1.0,)
    tested = 0
    for j, p in enumerate(f[:HEAD_FACES]):
        verts, fields = [v[i] for i in p], [d[i] for i in p]
        active = [k for k in range(len(LABELS)) if any(any(row[k]) for row in fields)]
        if not active:
            continue
        n0 = normal(verts)
        for weights in product((-1, 1), repeat=len(active)):
            vals = list(ZERO)
            for k, w in zip(active, weights):
                vals[k] = w
            n = normal(mix(verts, fields, vals))
            ratio = dot(n, n0)/dot(n0,n0)
            if ratio < least[0]:
                least = (ratio,j,p,vals)
            tested += 1
    print("Minimum oriented area ratio, face, indices, combo:",least)
    assert least[0] > 0.16
    report['face_local_corner_cases'] = tested
    report['global_sign_combinations_covered'] = 2**len(LABELS)
    report['min_projected_area_ratio'] = round(least[0],5)
    report['limiting_face'] = least[1]

    # Central upper and lower margins should track the eyeball while opening.
    max_err, min_gap, max_gap = 0, 100., 0.
    for a,b,c in product((-1,0,1), repeat=3):
        pts = mix(v, d, (a,b,c)+ZERO[3:])
        for side, pairs in [(-1, [(862,268), (276,269)]), (1, [(2404,1810),(1818,1811)])]:
            center = (side*(EYE[0]+a*3.8), EYE[1], EYE[2])
            for upper,lower in pairs:
                gap = pts[upper][2]-pts[lower][2]
                min_gap, max_gap = min(min_gap,gap), max(max_gap,gap)
                for i in (upper,lower):
                    max_err=max(max_err,abs(dist(center,pts[i])-RADIUS))
        for p,q in zip(v[HEAD_VERTS:], pts[HEAD_VERTS:]):
            assert abs(dist(p,q)-abs(a*3.8)) < 1.e-8
    print('Central lid checks (mm)',min_gap,max_gap,max_err)
    assert 4 < min_gap < 9 < max_gap < 14 and max_err < 1.6
    report['lid_gap_sample_mm']=[round(min_gap,3),round(max_gap,3)]
    report['max_central_lid_radial_difference_mm']=round(max_err,3)
    report['scope']='Base control cage. Projected polygon areas at sign corners and central lid samples, not a general collision test.'
    # A standalone check only reports to the console. Explicit builds pass a new work directory.
    if '--' in sys.argv:
        dest = Path(sys.argv[sys.argv.index('--')+1]).resolve()
        if not dest.is_relative_to(ROOT / 'work') or not dest.is_dir():
            raise ValueError('Expected an existing project work directory')
        (dest/'checks').mkdir()
        with (dest/'checks'/'geometry.json').open('x', encoding='utf8') as output:
            output.write(json.dumps(report, indent=2, ensure_ascii=False)+'\n')
    print('Geometry checks passed')


if __name__ == '__main__':
    main()
