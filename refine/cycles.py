"""Face Maker offline renderer. Blender 4.5.18, Python + NumPy shipped with Blender."""
import hashlib
import math
import os
import struct
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import numpy as np

GROUPS = (298656, 10944, 172800, 18432, 27648, 9216, 16128, 1152)
FIELDS = ('warmth blush variation freckles pores tZone cheekPores roughness sheen '
          'lipAmount lipGloss irisSize pupilSize irisDetail limbus sclera veins cornea lidShade '
          'exposure tearTrough stubble mole smileLeft smileRight').split()
LIMIT = 56 * 1024 * 1024


def require(condition):
    if not condition:
        raise ValueError('Invalid Face Maker record')


def parse(blob):
    # Digest detects truncation and accidental damage. Validate every record even
    # when the digest matches. Never deserialize objects, filenames or strings.
    require(7343972 <= len(blob) <= LIMIT and blob[:8] == b'FMREND01')
    data = memoryview(blob)[:-32]
    require(hashlib.sha256(data).digest() == blob[-32:])
    at = 8

    def read(fmt):
        nonlocal at
        numbers = struct.unpack_from('<' + fmt, data, at)
        at += 4 * len(numbers)
        return numbers

    def floats(n, low, high):
        nonlocal at
        values = np.frombuffer(data, '<f4', 3*n, at).reshape(n, 3)
        at += n*12
        require(values.min() >= low and values.max() <= high)
        return values

    count, = read('I')
    require(count <= 10)
    limits = dict(warmth=(-100, 100), exposure=(-50, 50), irisSize=(80, 118), pupilSize=(20, 66))
    look = {}
    for key in FIELDS:
        x, = read('f')
        lo, hi = limits.get(key, (0, 100))
        require(lo <= x <= hi)
        look[key] = x / 100
    skin, lip, iris = floats(3, 0, 1)
    eyes = floats(4, -80, 80).reshape(2, 2, 3)
    for i, (center, axis) in enumerate(eyes):
        require(8 <= center[0]*(2*i-1) <= 58 and abs(axis[1]) >= 0.7 and axis[1] < 0
                and abs(np.linalg.norm(axis) - 1) < .0011)
    yaw, pitch = read('ff')
    key = floats(1, -1, 1)[0]
    require(abs(yaw) <= 6.284 and abs(pitch) <= 1.27 and abs(np.linalg.norm(key)-1) < .001)
    parts = []
    vertices = faces = 0
    for i in range(count + 1):
        kind, n, m = read('III')
        vertices += n
        faces += m
        require(3 <= n and 1 <= m and vertices <= 800000 and faces <= 1300000)
        require((i == 0 and kind == 0 and n == 106746 and m*3 == sum(GROUPS))
                or (i > 0 and 1 <= kind <= 3))
        pos = floats(n, -600, 600)
        normals = floats(n, -4, 4)
        if kind == 0:
            rest = floats(n, -600, 600)
            surface = floats(n, 0, 8)
            require(hashlib.sha256(rest).hexdigest() == 'dbbb0492af5f833f2fd9a460baa33f09bc634df98f4946b750cc6e03d4fc853d')
            require(np.abs(pos-rest).max() < 100)
        else:
            rest = floats(n, 0, 1)
            surface = floats(n, -4096, 4096)
        idx = np.frombuffer(data, '<u4', m*3, at).reshape(m, 3)
        at += m*12
        require(idx.max() < n and np.all(idx != np.roll(idx, 1, axis=1)))
        if kind == 0:
            require(hashlib.sha256(idx).hexdigest() == 'd9de0928f878ee4bb79c3ad642bd5c80750d2296d13c548e1f4a9235c9dee69e')
        parts.append(SimpleNamespace(kind=kind, pos=pos, normals=normals, rest=rest, info=surface, idx=idx))
    require(at == len(data))
    return SimpleNamespace(**look, skin=skin, lip=lip, iris=iris, eyes=eyes, yaw=yaw, pitch=pitch, key=key, parts=parts)


def input_packet():
    try:
        return parse(sys.stdin.buffer.read(LIMIT+1))
    except (ValueError, IndexError, struct.error):
        print('FM_REJECT', flush=True)
        raise

def smooth(a, b, t):
    x = np.clip((t-a)/(b-a), 0, 1)
    return x*x*(3-2*x)


def normalized(v):
    return v / np.maximum(1.e-8, np.linalg.norm(v, axis=-1, keepdims=True))


def attribute(mesh, name, values):
    array = np.ascontiguousarray(values, dtype=np.float32)
    scalar = array.ndim == 1
    channel = mesh.attributes.new(name, 'FLOAT' if scalar else 'FLOAT_VECTOR', 'POINT')
    channel.data.foreach_set('value' if scalar else 'vector', array.ravel())


def make_mesh(part):
    name = ('头像 · 当前表情与眼球', '发束', '眉毛', '睫毛')[part.kind]
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    # The workbench keeps a few unused legacy brow vertices in the head buffer.
    # Remove loose vertices without touching the triangulation or shape.
    used = np.unique(part.idx)
    mapping = np.zeros(len(part.pos), dtype=np.int32)
    mapping[used] = np.arange(len(used))
    idx = mapping[part.idx]
    mesh.vertices.add(len(used))
    mesh.vertices.foreach_set('co', (part.pos[used]*.001).ravel())
    mesh.loops.add(idx.size)
    mesh.loops.foreach_set('vertex_index', idx.ravel())
    mesh.polygons.add(len(idx))
    mesh.polygons.foreach_set('loop_start', np.arange(0, idx.size, 3, dtype=np.int32))
    mesh.polygons.foreach_set('use_smooth', np.ones(len(idx), dtype=bool))
    mesh.update(calc_edges=True)
    require(not mesh.validate(verbose=False))
    # Retain the groom's curved cross-section shading on its thin ribbons.
    mesh.normals_split_custom_set_from_vertices(normalized(part.normals[used]).tolist())
    obj['FM_kind'] = part.kind
    return obj, used


class Shader:
    """Small helpers for labeled, editable node graphs in the output blend."""
    def __init__(self, name):
        self.material = bpy.data.materials.new(name)
        self.material.use_nodes = True
        self.tree = self.material.node_tree
        self.tree.nodes.clear()
        self.bsdf = self.node('BsdfPrincipled', 520, 0)
        output = self.node('OutputMaterial', 860, 0)
        self.connect(self.bsdf.outputs[0], output.inputs['Surface'])

    def node(self, kind, x, y, label=''):
        n = self.tree.nodes.new('ShaderNode'+kind)
        n.location = (x, y)
        n.label = label
        return n

    def connect(self, value, socket):
        if isinstance(value, bpy.types.NodeSocket):
            self.tree.links.new(value, socket)
        else:
            socket.default_value = value

    def set(self, key, value):
        self.connect(value, self.bsdf.inputs[key])

    def attr(self, name, x, y, scalar=False):
        node = self.node('Attribute', x, y, name)
        node.attribute_name = name
        return node.outputs['Fac' if scalar else 'Vector']

    def math(self, op, a, b, x, y):
        node = self.node('Math', x, y)
        node.operation = op
        self.connect(a, node.inputs[0])
        self.connect(b, node.inputs[1])
        return node.outputs[0]

    def mix(self, a, b, f, x, y, mode='MULTIPLY'):
        node = self.node('MixRGB', x, y)
        node.blend_type = mode
        for i, val in enumerate([f, a, b]):
            self.connect(val, node.inputs[i])
        return node.outputs[0]

    def noise(self, coords, scale, detail, x, y):
        node = self.node('TexNoise', x, y)
        self.connect(coords, node.inputs['Vector'])
        node.inputs['Scale'].default_value = scale
        node.inputs['Detail'].default_value = detail
        return node.outputs['Fac']

    def bump(self, height, strength, distance):
        n = self.node('Bump', 250, -750)
        self.connect(height, n.inputs['Height'])
        self.connect(strength, n.inputs['Strength'])
        n.inputs['Distance'].default_value = distance
        self.set('Normal', n.outputs[0])


def complexion(mesh, part, ids, v):
    rest = part.rest[ids]
    x, y, z = rest.T
    ao, lip_weight, brow = part.info[ids].T
    u = abs(x)
    front = 1 - smooth(18, 60, y)

    def spot(cx, cz, rx, rz):
        return front*np.exp(-((u-cx)/rx)**2-((z-cz)/rz)**2)

    cheek = spot(43, -31, 25, 22)
    nose = spot(0, -35, 15, 12)
    fore = spot(0, 35, 38, 30)
    zone = np.minimum(1, nose + fore + spot(0, -15, 10, 26))
    socket = spot(32, 3, 21, 10)
    ear = smooth(65, 81, u)*np.exp(-((y-65)/28)**2-((z+22)/35)**2)
    smile = v.smileLeft + (v.smileRight-v.smileLeft)*smooth(-12, 12, x)
    flush = v.blush*(cheek*(1+.19*smile)+.52*nose+.85*ear+.16*fore+.5*spot(16,-40,9,9))
    base = v.skin*np.exp2(v.warmth*np.array([.18,.013,-.43]))
    color = base*np.exp2(flush[:,None]*[.16,-.62,-.43])
    # The pale ridge above the lash strip is part of the skin. Follow its
    # distance to the fixed rest globe so tint travels with each deformed lid.
    distance = np.sqrt((u-32.29)**2+y**2+(z+.25)**2)-11.76
    lids = (1-smooth(1.3,3.7,distance))*(1-smooth(-6,-1,y))*spot(32,1,18,13)
    upper = lids*smooth(-1,2.5,z)
    color *= 1-socket[:,None]*[.22,.31,.30]-spot(34,-7,18,8)[:,None]*[.12,.16,.14]
    color *= 1-lids[:,None]*[.16,.245,.22]-upper[:,None]*[.23,.325,.305]
    dx = u-34
    arc = z+10.4-.013*dx**2-.065*dx
    fold = (v.tearTrough+.21*smile)*front*np.exp(-(dx/14)**2)
    trough = fold*(.31*np.exp(-arc**2/1.25)+.18*np.exp(-((arc+3+.26*dx)/2)**2))
    color *= 1-trough[:,None]*[.9,1.15,1.08]
    tear = np.clip(.63*spot(20,-2,3.6,3.1)+.18*spot(32,-6,12,1.5), 0, 1)
    color *= 1-tear[:,None]*[.08,.42,.32]
    crease = spot(33,4.6,16,2.9)*(1-np.clip(-part.normals[ids,1],0,1))
    color *= 1-crease[:,None]*[.22,.31,.29]
    # Cycles already casts shadows. Only keep the small-scale residual AO.
    ao = np.clip(ao,0,1)
    nasal = spot(9,-41,8.5,7.5)*(1-smooth(.47,.82,ao))
    color *= ((.30+.70*ao)*(1-.75*nasal))[:,None]
    color *= 1-spot(16,-40,9,9)[:,None]*[.04,.13,.11]
    color *= 1-(smile*front*np.exp(-((u-19+.38*(z+45))/2.5)**2-((z+56)/13)**2))[:,None]*[.13,.19,.19]
    if any(p.kind==1 for p in v.parts):
        color *= (1-.44*smooth(84,114,z))[:,None]
    # Diffuse the pigment mask over the actual outer lip boundary without
    # moving vertices. Keep the gloss concentrated inside the vermilion.
    faces = np.searchsorted(ids,part.idx[:sum(GROUPS[:2])//3]).ravel()
    adjacent = faces.reshape(-1,3)[:,[1,2,0]].ravel()
    degree = np.bincount(faces,minlength=len(ids))
    zone_lip = smooth(.08,.93,lip_weight)
    for _ in range(3):
        mean = np.bincount(faces,zone_lip[adjacent],minlength=len(ids))/np.maximum(degree,1)
        zone_lip = .32*zone_lip+.68*mean
    vermilion = np.minimum(1,zone_lip*.84+lip_weight*.20)
    wet_lip = smooth(.22,.98,zone_lip)*(.34+.66*smooth(70,77,-z))*(1-.65*smooth(10,26,u))
    # The gap between the lips sometimes exposes the dark inner mouth
    # tens of millimetres behind the opening. Model a dim warm tissue bounce.
    oral = (1-smooth(30,45,u))*(1-smooth(15,32,abs(z+73)))*(1-smooth(.07,.26,ao))*smooth(-28,-14,y)
    oral += vermilion*(1-smooth(.48,.82,ao))
    jaw = smooth(45,90,-z+.48*u)*(1-smooth(105,139,-z))
    beard = v.stubble*(1-smooth(4,51,y))*np.minimum(1,jaw+.77*spot(11,-61,11,5))*(1-.8*spot(10,-84,19,7))*(1-vermilion)
    color *= 1-beard[:,None]*[.29,.21,.14]
    color *= 1-(np.clip(brow,0,1)*.10)[:,None]
    melanin = 1-smooth(.08,.58,v.skin[0])
    amount = v.lipAmount*(1-melanin*(1-v.lipAmount)*1.53)
    tint = base*[.90,.56,.64]*(1-amount)+v.lip*amount
    color = color*(1-.94*vermilion[:,None])+tint*((.72+.18*smooth(70,77,-z))*vermilion)[:,None]
    chin = spot(4,-96,23,15)
    ala = spot(16,-40,9,9)
    temples = spot(60,11,21,27)
    bridge = spot(22,-30,24,12)
    oil = np.clip(.85*zone+.65*ala+.48*chin+.28*bridge,0,1)
    pores = v.pores*(.31+v.tZone*(1.31*zone+.69*chin+.45*ala)
                     +v.cheekPores*(1.36*cheek+.42*bridge))*(1-.71*socket)
    rough = np.clip(.25+.48*v.roughness-.14*oil+.037*cheek+.073*temples-.12*tear+.12*lids,.23,.84)
    scatter = np.clip(.23+.118*cheek+.17*ear+.067*vermilion-.041*oil-.046*temples,.13,.44)
    for key, values in [('静态坐标',rest), ('底色',color), ('肤质',rough), ('正面',front),
                        ('卧蚕起伏',fold*arc*np.exp(-arc**2/1.9)),
                        ('唇面光泽',wet_lip), ('内唇反射',np.minimum(oral,1)),
                        ('眼睑反射',1-.59*lids+.23*oil-.14*temples), ('区域散射',scatter),
                        ('面颊',v.freckles*front*(.16+cheek+.6*nose)), ('胡茬',beard),
                        ('微表面',np.minimum(.98,.78*pores)), ('泪线',tear)]:
        attribute(mesh, key, values)


def skin_material(v, lip=False):
    graph = Shader('唇 · 湿润膜' if lip else '皮肤 · 散射与分区')
    # Preserve the legacy fallback in editable projects if the user unlinks
    # the regional scatter map. Linked values take precedence in Cycles.
    graph.set('Subsurface Weight', .25 if lip else .27)
    if not lip:
        graph.set('Subsurface Weight',graph.attr('区域散射',-115,-1670,True))
    graph.set('Subsurface Radius', (1.,.44,.23))
    graph.set('Subsurface Scale', .00113 if lip else .00135)
    graph.set('IOR', 1.42)
    graph.set('Specular IOR Level',graph.math('MULTIPLY',graph.attr('眼睑反射',-135,-1380,True),.22+v.sheen*.48,150,-1370))
    graph.set('Emission Color',(*(v.lip*[.068,.070,.068]),1))
    graph.set('Emission Strength',graph.attr('内唇反射',120,-1100,True))
    graph.bsdf.subsurface_method = 'RANDOM_WALK'
    coords = graph.attr('静态坐标',-1570,0)
    color = graph.attr('底色',-1560,750)
    if lip:
        grooves = graph.node('VectorMath', -1300,-430,'纵向唇纹')
        grooves.operation = 'MULTIPLY'
        graph.connect(coords,grooves.inputs[0])
        grooves.inputs[1].default_value = (1.45,.26,.21)
        height = graph.noise(grooves.outputs[0],2.2,2,-930,-430)
        wet = graph.attr('唇面光泽',-1200,60,True)
        color = graph.mix(color,graph.math('MULTIPLY',height,2,-620,300),.31,-210,300)
        graph.bump(height,.52,.000096)
        energy = graph.math('MULTIPLY',wet,.09+.54*v.lipGloss,-420,-270)
        graph.set('Coat Weight',energy)
        graph.set('Coat Roughness',.30-.18*v.lipGloss)
        graph.set('Roughness',graph.math('SUBTRACT',.52,graph.math('MULTIPLY',wet,.09+.20*v.lipGloss,-560,-530),-150,-440))
    else:
        mottling = graph.noise(coords,.26,4,-1310,400)
        pigment = graph.math('MULTIPLY',mottling,2,-1040,460)
        color = graph.mix(color,pigment,.55*v.variation,-790,560)
        for mask, scale, radius, y in [('面颊',.37,.255,1450),('胡茬',1.36,.245,900)]:
            spots = graph.node('TexVoronoi',-1520,y,mask)
            graph.connect(coords,spots.inputs[0])
            spots.inputs['Scale'].default_value = scale
            edge = graph.math('SUBTRACT',radius,spots.outputs['Distance'],-1250,y)
            dot = graph.math('MULTIPLY',edge,5,-1050,y)
            dot.node.use_clamp = True
            area = graph.attr(mask,-1050,y-190,True)
            weight = graph.math('MULTIPLY',dot,area,-790,y)
            color = graph.mix(color,(.20,.12,.09,1),weight,-495,y)
        if v.mole:
            mole = graph.node('VectorMath',-1190,-980,'颊痣')
            mole.operation = 'DISTANCE'
            q = graph.node('VectorMath',-1410,-980)
            q.operation = 'MULTIPLY'
            graph.connect(coords,q.inputs[0])
            q.inputs[1].default_value = (1,0,1)
            graph.connect(q.outputs[0],mole.inputs[0])
            mole.inputs[1].default_value = (36,0,-31)
            edge = graph.math('SUBTRACT',1.55,mole.outputs['Value'],-950,-1010)
            spot = graph.math('MULTIPLY',edge,1.52*v.mole,-745,-1010)
            spot.node.use_clamp = True
            weight = graph.math('MULTIPLY',spot,graph.attr('正面',-720,-1240,True),-455,-1070)
            color = graph.mix(color,(.075,.034,.04,1),weight,-40,700)
        height = graph.noise(coords,2.08,2.8,-1190,-435)
        # Combine fine relief and irregular pore depressions. Their shading
        # remains attached to rest coordinates across all shape changes.
        pores = graph.node('TexVoronoi',-1570,-1350,'毛孔凹陷')
        graph.connect(coords,pores.inputs[0])
        pores.inputs['Scale'].default_value = 1.83
        center = graph.math('SUBTRACT',.31,pores.outputs['Distance'],-1280,-1240)
        center.node.use_clamp = True
        pits = graph.math('MULTIPLY',center,1.16,-1050,-1120)
        field = graph.math('SUBTRACT',height,pits,-845,-1020)
        relief = graph.math('ADD',field,graph.attr('卧蚕起伏',-630,-765,True),-356,-600)
        graph.bump(relief,graph.attr('微表面',-200,-900,True),.000121)
        micro = graph.math('MULTIPLY',height,2,-790,180)
        color = graph.mix(color,micro,graph.math('MULTIPLY',graph.attr('微表面',-625,60,True),.69,-355,70),-40,250)
        variability = graph.math('SUBTRACT',field,.47,-880,-490)
        delta = graph.math('MULTIPLY',variability,.37,-660,-490)
        graph.set('Roughness',graph.math('ADD',graph.attr('肤质',-620,-230,True),delta,-350,-250))
        graph.set('Coat Weight',graph.attr('泪线',-80,-520,True))
        graph.set('Coat Roughness',.155)
    graph.set('Base Color',color)
    return graph.material

def iris_image(v):
    # Generate a linear, analytic disc in the moving eye tangent frame. Pack
    # into the blend so reopening needs neither a texture directory nor code.
    size = 768
    t = ((np.arange(size,dtype=np.float32)+.5)/size-.5)*24
    x, z = np.meshgrid(t,t)
    r = np.hypot(x,z)/(5.96*v.irisSize)
    angle = np.arctan2(z,x)
    a = angle + .012*np.sin(angle*13+5*r)+.009*np.sin(angle*29-3*r)
    rng = np.random.default_rng(3021)
    rays = np.zeros_like(r)
    for f in [37,41,63,111,138,184,203,251,310,365,421]:
        rays += np.sin(a*f+r*rng.uniform(-10,10)+rng.uniform(0,6))
    ring = smooth(.79,.972,r+.012*np.sin(angle*19))
    collarette = np.exp(-((r-v.pupilSize-.116-.04*np.sin(angle*14))/.09)**2)
    # Use the selected iris colour as the reference for both the fibre
    # halo and the limbus. A constant amber additive overwhelms light irises.
    halo = collarette[...,None]*v.iris*[.41,.21,.078]
    haze = .12+.22*smooth(.04,.24,v.iris.mean())
    iris = v.iris*(1-haze)+haze*v.iris.mean()+halo*.77
    crypt = np.exp(-((r-.68-.037*np.sin(17*angle))/.16)**2)*smooth(1.3,3.4,-rays)
    furrow = np.sin((r+.011*np.sin(15*angle)+.005*np.sin(26*angle))*87)*smooth(.65,.91,r)
    iris *= (np.clip(1.04+v.irisDetail*(.171*rays-.34*crypt-.17*furrow),.30,2.18)*(1-.83*v.limbus*ring)
             *(.72+.39*np.clip(-z*.24,0,1)))[...,None]
    pupil = 1-smooth(v.pupilSize-.022,v.pupilSize+.024,r)
    iris += ([.0031,.0025,.0024]-iris)*pupil[...,None]
    iris += (.008*smooth(-3,4,z))[...,None]*[.68,.87,1.0]
    capillary = np.sin(29*angle+np.sin(10*r+11*angle)+.19*np.sin(42*r+17*angle))
    veins = v.veins*smooth(.90,1,capillary)*smooth(1,2,r)
    white = np.array([.921,.897,.868])*(.19+.44*v.sclera)
    white = white*(1-smooth(4,11,abs(x))[...,None]*[.14,.35,.36]-veins[...,None]*[.10,.32,.35])
    white *= 1-np.exp(-abs(r-1)*8)[...,None]*[.34,.28,.21]*(.40+.57*v.limbus)
    rgba = np.ones((size,size,4),dtype=np.float32)
    edge = r+.008*np.sin(13*angle)+.005*np.sin(23*angle)+.003*rays
    rgba[:,:,:3] = iris + (white-iris)*smooth(.925,1.083,edge)[...,None]
    image = bpy.data.images.new('虹膜 · 放射纹与血丝',size,size,alpha=False,float_buffer=True)
    image.colorspace_settings.name = 'Non-Color'
    image.pixels.foreach_set(rgba.ravel())
    image.pack()
    image.filepath_raw = ''
    return image


def eyes(mesh, part, ids, v):
    p = part.rest[ids]
    side = (p[:,0] > 0).astype(int)
    axis = v.eyes[side,1,:]
    tangent = normalized(np.column_stack((-axis[:,1],axis[:,0],np.zeros(len(ids)))))
    globe = normalized(p - np.column_stack(((side*2-1)*32.29,np.zeros(len(ids)),np.full(len(ids),-.25))))
    uv = np.column_stack(((globe*tangent).sum(1),(globe*np.cross(axis,tangent)).sum(1),np.zeros(len(ids))))
    # A jump to a single UV corner creates a false iris across triangles
    # along the visible sclera. Extend radially into the rear hemisphere.
    facing = (globe*axis).sum(1)
    uv *= (1+smooth(.58,-.08,facing)*(1.16/np.maximum(.01,np.linalg.norm(uv,axis=1))-1))[:,None]
    upper, lower, nearest = part.info[ids].T
    shade = np.clip(.87*np.exp(-upper*.40)+.37*np.exp(-lower*.77)+.43*np.exp(-nearest*1.6)
                    +.13*smooth(-.28,.45,globe[:,2]),0,1)
    film = np.clip(smooth(.07,1.18,nearest)*(1-.57*np.exp(-upper*.48)),0,1)
    # The lower tear strip catches light mainly near the softbox reflection.
    # Avoid a uniformly bright line across the lower half of both eyes.
    sparkle = .18+.82*np.exp(-((globe[:,0]-.37*v.key[0])/.32)**2)
    meniscus = np.exp(-((nearest-.43)/.25)**2)*smooth(.15,1.55,upper-lower)*sparkle
    attribute(mesh,'虹膜坐标',uv*(11.76/24)+.5)
    # The same moving tangent frame as the viewer. Keep the original UV
    # attribute intact. Evaluate apparent depth per ray, even after a
    # camera move in a reopened project. Leave the limbus and sclera fixed.
    attribute(mesh,'水平切线',tangent)
    attribute(mesh,'垂直切线',np.cross(axis,tangent))
    attribute(mesh,'光轴',axis)
    attribute(mesh,'虹膜深度',smooth(.80,.945,facing)*(.89/24))
    attribute(mesh,'睑缘遮光',1-.95*shade*v.lidShade)
    attribute(mesh,'角膜反射',film)
    # Base the wet normal on the moving optical axis, not the tessellated
    # edges of the corneal cap. Reflections still use the scene's lights.
    dome = smooth(.78,.93,facing)
    normal = normalized(globe+.09*axis)
    wet = normalized(part.normals[ids]*(1-dome[:,None])+normal*dome[:,None])
    attribute(mesh,'角膜曲面',wet)
    weight = np.clip(.46*film*smooth(.78,.96,facing)+.76*meniscus,0,1)
    # Attenuate the long lower softbox while retaining lid occlusion.
    attribute(mesh,'角膜湿润',weight*(1+dome*(2*smooth(-.17,.035,normal[:,2])-.45)))
    attribute(mesh,'泪膜',meniscus)
    g = Shader('眼球 · 角膜与泪膜')
    image = g.node('TexImage',-710,500)
    image.image = iris_image(v)
    image.extension = 'EXTEND'
    ray = g.node('NewGeometry',-2700,940,'观察方向').outputs['Incoming']
    shift = g.node('CombineXYZ',-1840,860,'角膜内层')
    for i,name in enumerate(('水平切线','垂直切线','光轴')):
        dot = g.node('VectorMath',-2150,870-i*280,name)
        dot.operation = 'DOT_PRODUCT'
        g.connect(ray,dot.inputs[0])
        g.connect(g.attr(name,-2450,810-i*280),dot.inputs[1])
        if i<2:
            g.connect(dot.outputs['Value'],shift.inputs[i])
        else:
            edge = g.node('MapRange',-1850,350,'掠射衰减')
            edge.interpolation_type = 'SMOOTHSTEP'
            edge.inputs['From Min'].default_value = .04
            edge.inputs['From Max'].default_value = .52
            g.connect(dot.outputs['Value'],edge.inputs[0])
    depth = g.math('MULTIPLY',g.attr('虹膜深度',-1810,5,True),edge.outputs[0],-1550,310)
    offset = g.node('VectorMath',-1510,815)
    offset.operation = 'SCALE'
    g.connect(shift.outputs[0],offset.inputs[0])
    g.connect(depth,offset.inputs['Scale'])
    coord = g.node('VectorMath',-1040,560,'视角视差')
    coord.operation = 'SUBTRACT'
    g.connect(g.attr('虹膜坐标',-1300,440),coord.inputs[0])
    g.connect(offset.outputs[0],coord.inputs[1])
    g.connect(coord.outputs[0],image.inputs[0])
    color = g.mix(image.outputs[0],g.attr('睑缘遮光',-680,100,True),1,-190,420)
    g.set('Base Color',color)
    g.set('Roughness',.096-.074*v.cornea)
    g.set('IOR',1.376)
    g.set('Specular IOR Level',g.math('MULTIPLY',g.attr('角膜反射',-630,-830,True),.055+.54*v.cornea,-240,-810))
    world = g.node('VectorTransform',-255,-1120,'角膜法线')
    world.vector_type,world.convert_from,world.convert_to = 'NORMAL','OBJECT','WORLD'
    g.connect(g.attr('角膜曲面',-575,-1120),world.inputs[0])
    g.set('Normal',world.outputs[0])
    g.set('Coat Normal',world.outputs[0])
    coat = g.math('MULTIPLY',g.attr('角膜湿润',-615,-245,True),v.cornea,-355,-270)
    coat.node.use_clamp = True
    g.set('Coat Weight',coat)
    g.set('Coat Roughness',.105)
    g.set('Coat IOR',1.395)
    g.set('Emission Color',(.61,.72,.83,1))
    g.set('Emission Strength',g.math('MULTIPLY',g.attr('泪膜',-570,-520,True),.36*v.cornea,-170,-490))
    return g.material


def groom(mesh, part, ids):
    g = Shader(('','丝缕 · 发根到发梢','眉毛 · 染色','睫毛 · 染色')[part.kind])
    dye = np.power(part.rest[ids],2.2)
    attribute(mesh,'发色',dye)
    color = g.attr('发色',-860,340)
    if part.kind == 1:
        # Coordinate 0 travels across a lock, coordinate 1 along it.
        attribute(mesh,'纤维坐标',part.info[ids]*[1,.75,.25])
        grain = g.noise(g.attr('纤维坐标',-1090,-150),1.50,2.4,-850,-140)
        g.bump(grain,.29,.000041)
        grain = g.math('MULTIPLY',grain,2.2,-520,-90)
        color = g.mix(color,grain,.87,-140,310)
        g.set('Anisotropic',.28)
        g.set('Coat Weight',.021)
        g.set('Coat Roughness',.35)
    g.set('Base Color',color)
    g.set('Roughness',.51 if part.kind == 1 else .56)
    g.set('Specular IOR Level',.16 if part.kind == 1 else .14)
    if part.kind == 1:
        # At grazing angles the ribbons would have a near-perfect Fresnel
        # edge. Let the interpolated round fibres supply that reflection.
        diffuse = g.node('BsdfDiffuse',490,390)
        g.connect(color,diffuse.inputs['Color'])
        diffuse.inputs['Roughness'].default_value = .65
        layer = g.node('LayerWeight',230,720)
        blend = g.node('MixShader',890,360)
        g.connect(g.math('MULTIPLY',layer.outputs['Facing'],.69,540,680),blend.inputs[0])
        g.connect(g.bsdf.outputs[0],blend.inputs[1])
        g.connect(diffuse.outputs[0],blend.inputs[2])
        out = next(n for n in g.tree.nodes if n.type=='OUTPUT_MATERIAL')
        out.location = (1150,360)
        g.connect(blend.outputs[0],out.inputs[0])
    return g.material


def parting_strands(part, remaining):
    # Cascade has two mirrored banks of linked underlay rows, each followed
    # by a three-vertex ribbon. Skip fans, unrelated styles and unknown layouts.
    # groom.js cascade(): 162 joins per bank, 30 underlay samples then
    # triples (left / centre / right) with 42 intervals along the lock.
    if part.idx[0,0]==0:
        return
    a,b,c = part.idx.astype(np.int64).T
    join = (b==a+1) & (c>a+130) & (part.info[a,1]==0)
    if join.sum()!=324:
        return
    roots = a[join].reshape(2,162)
    if (not np.array_equal(c[join].reshape(2,162)[:,:-1], roots[:,1:])
            or roots.max()+62>=len(part.pos)):
        return
    guides = roots[:,:,None]+31+3*np.arange(10)
    if not np.allclose(part.info[guides,1],np.arange(10)/42,atol=1e-5):
        return
    center = part.pos[guides]
    if (np.max(np.linalg.norm(np.diff(center,axis=2),axis=-1))>16 or
            np.max(np.linalg.norm(center[0,:,0]-center[1,:,0],axis=-1))>6):
        return
    # Interpolate in the guide frame. Thin the rear and stagger the crosses.
    rng = np.random.default_rng(8329)
    rows = np.r_[np.arange(400)/10,40+np.arange(294)/3]
    fringe, steps = 206, 12
    n = 2*(len(rows)+fringe)
    if n*steps > remaining:
        return
    t = np.linspace(0,1,steps)[None,:]
    side = np.repeat([0,1],n//2)[:,None]
    def rand(lo,hi):
        return rng.uniform(lo,hi,(n,1))
    row = np.tile(np.r_[rows,np.zeros(fringe)],2)[:,None]
    hairline = np.tile(np.arange(n//2)>=len(rows),2)[:,None]
    u = np.where(hairline,.05,np.maximum(0,row+rand(0,.12)+rand(-2,2)*t))
    i = u.astype(int)
    along = np.where(hairline,rand(0,1)**1.9*4.9+t*rand(1.6,3.9),t*rand(3.4,7.5))
    j = along.astype(int)
    def sample(field):
        def interpolate(k):
            first = field[side,k,j]
            return first+(field[side,k,j+1]-first)*(along-j)[...,None]
        a = interpolate(i)
        return a+(interpolate(i+1)-a)*(u-i)[...,None]
    pos = sample(center)
    normal = normalized(sample(part.normals[guides]))
    tangent = normalized(center[side,i,j+1]-center[side,i,j])
    tangent = normalized(tangent-normal*(normal*tangent).sum(2,keepdims=True))
    across = normalized(np.cross(normal,tangent))*(2*side-1)[...,None]
    wave = np.sin(t*math.pi)
    cross = rand(-.45,2.15)+.74*np.sin(row*.43+side*math.pi)
    # Keep the added crown fibres short and sparse in the rim light.
    crown = smooth(20,62,row)
    lift = .25 + (rand(.28,1.65)*wave + .12*smooth(0,.13,t))*(1-.62*crown)
    spread = rand(-1.2,1.2)*wave - hairline*rand(.5,4.7)*np.sin(.88*t*math.pi)
    pos += normal*lift[...,None] + across*spread[...,None] - tangent*(cross*(1-t)**3)[...,None]
    pos[:,1:-1] = .5*pos[:,1:-1]+.25*(pos[:,:-2]+pos[:,2:])
    radii = rand(.021,.041)*(.68+.32*smooth(0,.14,t))*(1-.97*smooth(.59,1,t))
    return pos, radii*(1-.74*crown)


def silk(part, budget):
    # The groom emits two quads between consecutive three-vertex lock
    # sections. Interpolate tapered Cycles strands along these exact guides.
    a,b,c = part.idx.astype(np.int64).T
    rows = np.unique(a[(b==a+3)&(c==a+1)&(a+5<len(part.pos))])
    rows = rows[np.isin(rows+1,rows)]
    if not len(rows):
        return
    breaks = np.nonzero(np.diff(rows)!=3)[0]+1
    if len(breaks) > 15000:
        return
    guides = np.split(rows,breaks)
    guides = [np.append(g,g[-1]+3) for g in guides if 2 <= len(g) <= 100]
    if not guides:
        return
    rng = np.random.default_rng(749)
    # Keep a hard upper bound even for a damaged groom with adversarial indices.
    repeats = min(40, budget//sum(map(len,guides)))
    if not repeats:
        return
    sizes = np.array(list(map(len,guides)))
    rows = np.concatenate(guides)
    u = np.repeat(rng.uniform(-.97,.97,(len(guides),repeats)),sizes,axis=0)
    f = np.clip(part.info[rows+1,1:2],0,1)
    phase = np.repeat(rng.uniform(0,6.28,(len(guides),repeats)),sizes,axis=0)
    u += (.04+.16*f**3)*np.sin(f*8+phase)
    center = part.pos[rows+1,None]
    edge = np.where((u<0)[:,:,None],part.pos[rows,None],part.pos[rows+2,None])
    normal = normalized(part.normals[rows+1,None])
    lift = np.repeat(rng.uniform(.06,.98,(len(guides),repeats)),sizes,axis=0)
    lift *= (.58+.35*np.sin(f*7+phase)+f**2*.78)*smooth(0,.16,f)
    pos = center+(edge-center)*abs(u)[:,:,None]+normal*lift[:,:,None]
    radius = np.repeat(rng.uniform(.027,.056,(len(guides),repeats)),sizes,axis=0)
    radius *= (.65+.35*smooth(0,.16,f))*(1-.93*smooth(.67,1,f))
    curves = bpy.data.hair_curves.new('发丝 · 随当前发束')
    # Append to the existing object before expression.bind_strands. Its
    # original points and radii keep their order, indices and material.
    lengths = np.tile(sizes,repeats).tolist()
    xyz = pos.transpose(1,0,2).reshape(-1,3)
    widths = radius.T.ravel()
    extra = parting_strands(part,budget-len(xyz))
    if extra is not None:
        roots, thickness = extra
        lengths.extend([roots.shape[1]]*len(roots))
        xyz = np.concatenate((xyz,roots.reshape(-1,3)))
        widths = np.concatenate((widths,thickness.ravel()))
    curves.add_curves(lengths)
    curves.attributes['position'].data.foreach_set('vector',np.ascontiguousarray(xyz*.001,dtype=np.float32).ravel())
    attribute(curves,'radius',widths*.001)
    obj = bpy.data.objects.new('发丝 · 细节',curves)
    bpy.context.collection.objects.link(obj)
    g = Shader('发丝 · 纵向高光')
    g.tree.nodes.remove(g.bsdf)
    hair = g.node('BsdfHairPrincipled',300,0)
    hair.parametrization = 'COLOR'
    dye = np.mean(part.rest[rows+1]**2.2,axis=0)
    strand = g.node('HairInfo',-570,300,'发根至末梢')
    ramp = g.node('ValToRGB',-220,300,'发根浓淡')
    ramp.color_ramp.elements[0].color = (*(dye*.59),1)
    ramp.color_ramp.elements[1].color = (*np.clip(dye*1.33,0,1),1)
    g.connect(strand.outputs['Intercept'],ramp.inputs[0])
    g.connect(ramp.outputs[0],hair.inputs['Color'])
    hair.inputs['Roughness'].default_value = .475
    g.connect(hair.outputs[0],next(n for n in g.tree.nodes if n.type=='OUTPUT_MATERIAL').inputs[0])
    curves.materials.append(g.material)
    return len(xyz)


def brow_fibres(part):
    # The original brow consists of paired edges, five samples per strand.
    # Derive a thin rounded ridge only for verified contiguous guide strips.
    n = len(part.pos)//10
    if n<1 or n>5000 or n*10!=len(part.pos) or len(part.idx)!=8*n:
        return
    guide = part.idx.reshape(n,8,3)
    expected = np.arange(n)[:,None,None]*10 + np.arange(4)[None,:,None]*2
    if not (np.array_equal(guide[:,::2],expected+[0,2,1]) and
            np.array_equal(guide[:,1::2],expected+[2,3,1])):
        return
    path = part.pos.reshape(n,5,2,3)
    normal = normalized(part.normals.reshape(n,5,2,3).mean(2))
    pts = path.mean(2)+normal*np.array([.002,.042,.059,.038,.002])[None,:,None]
    radius = np.clip(np.linalg.norm(path[:,:,1]-path[:,:,0],axis=2)*.225,.002,.046)
    curves = bpy.data.hair_curves.new('眉毛 · 随眉形细丝')
    curves.add_curves([5]*n)
    curves.attributes['position'].data.foreach_set('vector',(pts*.001).astype(np.float32).ravel())
    attribute(curves,'radius',(radius*.001).ravel())
    obj = bpy.data.objects.new('眉毛 · 细节',curves)
    bpy.context.collection.objects.link(obj)
    g = Shader('眉毛 · 圆角纤维')
    g.set('Base Color',(*np.mean(part.rest**2.2,axis=0),1))
    g.set('Specular IOR Level',.135)
    g.set('Roughness',.48)
    curves.materials.append(g.material)


def stubble(part, v):
    if v.stubble <= 0:
        return
    # Sample skin triangles by current area, then anchor the hair roots to
    # their barycentric positions. Never scatter on the lips or inner mouth.
    rng = np.random.default_rng(105)
    faces = part.idx[:GROUPS[0]//3]
    a,b,c = part.pos[faces].transpose(1,0,2)
    x,y,z = part.rest[faces].mean(1).T
    u = abs(x)
    jaw = smooth(54,94,-z+.48*u)*(1-smooth(101,127,-z))
    moustache = np.exp(-((u-11)/11)**2-((z+61)/4)**2)
    mask = (1-smooth(0,39,y))*np.minimum(1,jaw+.82*moustache)
    mask *= (1-smooth(58,71,u))*smooth(47,58,-z)*(1-np.exp(-(x/26)**4-((z+74)/10)**4))
    mask *= np.all(part.info[faces,1] < .03,axis=1)
    weights = mask*np.linalg.norm(np.cross(b-a,c-a),axis=1)
    n = round(7600*v.stubble)
    if not n or weights.sum() < .01:
        return
    tri = faces[rng.choice(len(faces),n,p=weights.astype(float)/weights.astype(float).sum())]
    fractions = rng.dirichlet([1,1,1],n)[:,:,None]
    root = (fractions*part.pos[tri]).sum(1)
    normal = normalized((fractions*part.normals[tri]).sum(1))
    direction = normalized(normal + [0,0,-.82]+rng.normal(0,.32,(n,3)))
    height = rng.uniform(.15,.9,(n,1))*(.46+v.stubble)
    pos = np.stack((root-.06*normal, root+height*direction),axis=1)
    hairs = bpy.data.hair_curves.new('胡茬')
    hairs.add_curves([2]*n)
    hairs.attributes['position'].data.foreach_set('vector',(pos*.001).astype(np.float32).ravel())
    attribute(hairs,'radius',(rng.uniform(.036,.071,(n,1))*[1,.38]*.001).ravel())
    obj = bpy.data.objects.new('胡茬',hairs)
    bpy.context.collection.objects.link(obj)
    material = Shader('胡茬 · 短绒')
    material.set('Base Color',(.033,.019,.013,1))
    material.set('Roughness',.64)
    hairs.materials.append(material.material)


def model(v):
    guide_budget = 640000
    for part in v.parts:
        obj, ids = make_mesh(part)
        mesh = obj.data
        if part.kind:
            mesh.materials.append(groom(mesh,part,ids))
            if part.kind == 1 and guide_budget:
                guide_budget -= silk(part, guide_budget) or 0
            elif part.kind == 2:
                brow_fibres(part)
            continue
        complexion(mesh,part,ids,v)
        stubble(part,v)
        mesh.materials.append(skin_material(v))
        mesh.materials.append(skin_material(v,True))
        mesh.materials.append(eyes(mesh,part,ids,v))
        rim = Shader('睑缘 · 暖褐')
        rim.set('Base Color',(*(v.skin*[.24,.15,.14]),1))
        rim.set('Roughness',.33)
        mesh.materials.append(rim.material)
        indices = np.repeat([0,1,2,2,2,2,2,3],np.array(GROUPS)//3)
        mesh.polygons.foreach_set('material_index',indices.astype(np.int32))

def studio(v):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.render.resolution_x = 1080
    scene.render.resolution_y = 1350
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.image_settings.color_depth = '8'
    scene.render.use_stamp = False
    # Blender also writes stamp fields into PNG metadata when the visible
    # overlay is off. Never include the staging file or the host's path.
    scene.render.use_stamp_filename = False
    scene.render.use_stamp_date = False
    scene.render.use_stamp_camera = False
    scene.render.use_stamp_scene = False
    scene.render.filepath = '//Portrait-'
    scene.cycles.samples = 64
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = .018
    scene.cycles.adaptive_min_samples = 12
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.cycles.sample_clamp_indirect = 4
    scene.cycles.use_animated_seed = False
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    scene.view_settings.exposure = v.exposure/.65-.18
    camera = bpy.data.cameras.new('人像 · 正交')
    camera.type = 'ORTHO'
    camera.clip_start = .02
    camera.clip_end = 6
    obj = bpy.data.objects.new('人像镜头',camera)
    scene.collection.objects.link(obj)
    scene.camera = obj
    # Same rotation and headroom as the studio. Auto-frame a full portrait
    # even when the workbench is panned or zoomed in on a detail.
    a,b,c,d = math.cos(v.yaw),math.sin(v.yaw),math.cos(v.pitch),math.sin(v.pitch)
    basis = Matrix(((a,-b*d,b*c),(b,a*d,-a*c),(0,c,d)))
    top = max([146]+[p.pos[:,2].max() for p in v.parts if p.kind==1])
    room = float(top)-146
    center = Vector((0,54+21*b*b,-11+room/2))*.001
    camera.ortho_scale = .348+room*.001
    obj.location = center+basis@Vector((0,0,.85))
    obj.rotation_euler = basis.to_euler()
    face = center + basis@Vector((0,0,.043))
    def softbox(name, offset, dimensions, power, color, gloss):
        light = bpy.data.lights.new(name,'AREA')
        light.energy = power
        light.shape = 'ELLIPSE'
        light.specular_factor = gloss
        light.size,light.size_y = dimensions
        light.color = color
        lamp = bpy.data.objects.new(name,light)
        scene.collection.objects.link(lamp)
        lamp.visible_glossy = gloss > 0
        lamp.location = face + basis@Vector(offset)
        lamp.rotation_euler = (face-lamp.location).to_track_quat('-Z','Y').to_euler()
    sign = 1 if v.key[0]<0 else -1
    # Offset the broad source laterally and let a small, round catchlight
    # carry the corneal highlight without copying a square into the pupil.
    turn = max(0,b*sign)
    direction = normalized(v.key+np.array([-(.24+.34*turn)*sign,.035,-.06-.38*turn]))
    softbox('主光 · 柔光箱',direction*.64,(.54,.65),9.4,(1,.937,.882),0)
    softbox('补光 · 天光',(.56*sign,.095,.45),(.63,.80),2.05,(.80,.89,1),.24)
    softbox('轮廓 · 细发丝',(.32*sign,.33,-.39),(.38,.68),4.7,(.76,.86,1),.71)
    softbox('反光 · 眼神',(-.224*sign,.143,.52),(.127,.112),.78,(1,.95,.92),1)
    softbox('反光 · 下沿',(.05,-.25,.36),(.38,.1),.28,(1,.78,.69),.6)

    world = bpy.data.worlds.new('雾蓝背景')
    scene.world = world
    world.use_nodes = True
    tree = world.node_tree
    background = next(n for n in tree.nodes if n.type == 'BACKGROUND')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    coords.location = (-1140,0)
    distance = tree.nodes.new('ShaderNodeVectorMath')
    distance.operation = 'DISTANCE'
    distance.inputs[1].default_value = (.38,.54,0)
    distance.location = (-860,0)
    tree.links.new(coords.outputs['Window'],distance.inputs[0])
    fade = tree.nodes.new('ShaderNodeValToRGB')
    fade.location = (-620,0)
    fade.color_ramp.elements[0].color = (.16,.20,.24,1)
    fade.color_ramp.elements[1].position = .79
    fade.color_ramp.elements[1].color = (.017,.026,.043,1)
    tree.links.new(distance.outputs['Value'],fade.inputs[0])
    tree.links.new(fade.outputs[0],background.inputs[0])
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == 'VIEW_3D':
                area.spaces.active.region_3d.view_perspective = 'CAMERA'
                area.spaces.active.overlay.show_overlays = False
    return scene


def accelerator():
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for api in ('OPTIX','CUDA','HIP','ONEAPI'):
        try:
            prefs.compute_device_type = api
            prefs.refresh_devices()
            for device in prefs.devices:
                device.use = device.type == api
            if any(d.use for d in prefs.devices):
                return api
        except (RuntimeError, TypeError):
            continue
    return 'CPU'


def render():
    start = time.monotonic()
    v = input_packet()
    stage = Path(os.environ['FM_STAGE'])
    require(bpy.app.version == (4,5,18) and not bpy.app.online_access and not any(stage.iterdir()))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = studio(v)
    model(v)
    device = accelerator()
    print('FM_START',device,flush=True)
    bpy.context.preferences.filepaths.save_version = 0
    blend = stage/'Portrait.blend'
    image = stage/'Portrait.png'
    require(not blend.exists() and not image.exists())
    # No startup add-ons or scripts are needed for later editing or rendering.
    scene.cycles.device = 'CPU'
    bpy.ops.wm.save_as_mainfile(filepath=str(blend), compress=True, relative_remap=False)
    scene.cycles.device = 'CPU' if device == 'CPU' else 'GPU'
    try:
        bpy.ops.render.render()
    except RuntimeError:
        if device == 'CPU':
            raise
        print('FM_RETRY CPU',flush=True)
        scene.cycles.device = 'CPU'
        bpy.ops.render.render()
    bpy.data.images['Render Result'].save_render(str(image),scene=scene)
    print('FM_READY',round(time.monotonic()-start,1),flush=True)


if __name__ == '__main__':
    import bpy
    from mathutils import Matrix, Vector
    try:
        render()
    except Exception as exc:
        import traceback
        print('FM_ERROR',type(exc).__name__,traceback.extract_tb(exc.__traceback__)[-1].lineno,flush=True)
        raise
