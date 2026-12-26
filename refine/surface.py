"""Opt-in surface response for native Face Maker Cycles materials."""
import hashlib
import bpy
import numpy as np

TAG='FM_surface'
MAP='局部反射'
DETAIL='纹理响应'

def smooth(a,b,x):
    q=np.clip((x-a)/(b-a),0,1)
    return q*q*(3-2*q)

def read(mesh,key):
    v=np.empty(len(mesh.vertices),'f')
    mesh.attributes[key].data.foreach_get('value',v)
    return v

def limit(v):
    # Only bound additional reflected energy. Never feed this into Base Color.
    luminance=float(v.skin @ np.array([.2126,.7152,.0722]))
    return float(.27+.73*smooth(.075,.279,luminance))

def weights(mesh,v):
    # Rest space is common to all supported faces. No pixel, colour or pose inputs.
    xyz=np.empty((len(mesh.vertices),3),'f')
    mesh.attributes['静态坐标'].data.foreach_get('vector',xyz.ravel())
    x,y,z=xyz.T
    a=abs(x)
    front=read(mesh,'正面')*smooth(42,4,y)
    def spot(u,w,s,t):
        return front*np.exp(-((a-u)/s)**2-((z-w)/t)**2)
    forehead=spot(0,42,37,24)
    nose=np.minimum(1,spot(0,-21,10,23)+.67*spot(0,-35,12,8)+.29*spot(13,-38,7,7))
    eye=spot(33,-11,17,5)
    brow=spot(34,10,21,7)
    cheek=spot(39,-25,22,16)
    flank=spot(54,-42,22,22)
    chin=spot(0,-94,23,14)
    ao=v.parts[0].info[np.unique(v.parts[0].idx),0]
    nose*=smooth(.27,.81,ao)*smooth(-43,-35,z)
    strength=(1-.4*read(mesh,'胡茬'))*smooth(.27,.76,ao)
    budget=limit(v)
    shine=min(1.06,2.42*v.sheen)*(.71+.52*(1-v.roughness))*strength*budget
    # Differential roughness, existing specular multiplier and thin surface film.
    fade=float(smooth(0.,.30,v.sheen))
    bias=(fade*(.071*brow+.041*flank)-shine*(.092*forehead+.084*nose+.068*eye+.065*cheek+.042*chin))
    spec=1+shine*(1.35*forehead+1.07*nose+.73*eye+.72*cheek+.18*chin)-fade*(.34*brow+.22*flank)
    film=np.minimum(.108,shine*(.13*forehead+.11*nose+.039*eye+.050*cheek+.018*chin))
    response=np.column_stack((bias,spec,film))
    # All skin relief goes through the original '微表面' strength socket.
    # Gloss variation is independent of the pore slider.
    scatter=strength*(.41*forehead+.47*nose+.42*cheek+.08*chin)
    pace=(.69+.31*budget)*(.98-.28*smooth(.58,.94,v.pores))
    relief=pace*strength*(.74*forehead+.67*nose+.69*cheek+.26*flank+.35*chin)
    detail=np.column_stack((scatter,relief,pace*(1.93*forehead+v.tearTrough*1.44*eye+.23*cheek)))
    return response,detail

def modify(mat,v,lip):
    tree=mat.node_tree
    bsdf,=[n for n in tree.nodes if n.type=='BSDF_PRINCIPLED']
    inputs=bsdf.inputs
    def node(t,x,y,label=''):
        n=tree.nodes.new('ShaderNode'+t)
        n.location=(x,y)
        n.label=label
        return n
    def link(a,b):
        if isinstance(a,bpy.types.NodeSocket):
            tree.links.new(a,b)
        else:
            b.default_value=a
    def math(op,a,b,x,y):
        n=node('Math',x,y)
        n.operation=op
        link(a,n.inputs[0])
        link(b,n.inputs[1])
        return n.outputs[0]
    def src(k):
        return inputs[k].links[0].from_socket
    def attr(k,x,y):
        n=node('Attribute',x,y,k)
        n.attribute_name=k
        return n.outputs['Vector']
    def channels(name,y):
        n=node('SeparateXYZ',-1760,y)
        link(attr(name,-1960,y),n.inputs[0])
        return n.outputs
    rough=src('Roughness')
    spec=src('Specular IOR Level')
    coat=src('Coat Weight')
    bump=src('Normal').node
    def lobe(weight,normal,roughness):
        out,=[n for n in tree.nodes if n.type=='OUTPUT_MATERIAL']
        sheen=node('BsdfAnisotropic',820,-720,'宽反射')
        link(weight,sheen.inputs['Color'])
        link(normal,sheen.inputs['Normal'])
        link(roughness,sheen.inputs['Roughness'])
        out.location.x=1430
        union=node('AddShader',1170,0,'原材质与表层反射')
        link(bsdf.outputs[0],union.inputs[0])
        link(sheen.outputs[0],union.inputs[1])
        link(union.outputs[0],out.inputs['Surface'])
    if lip:
        # Keep lip lining and corners on the native response. In particular
        # do not replace Distance on the original whole-lip Bump node.
        if not v.lipGloss:
            return
        def channel(k,y):
            n=node('Attribute',-2110,y,k)
            n.attribute_name=k
            return n.outputs['Fac']
        def bound(x):
            x.node.use_clamp=True
            return x
        ref=attr('静态坐标',-2140,-2570)
        xyz=node('SeparateXYZ',-1870,-2600)
        link(ref,xyz.inputs[0])
        u=math('ABSOLUTE',xyz.outputs[0],0,-1650,-2640)
        corner=bound(math('MULTIPLY',math('SUBTRACT',23.,u,-1440,-2640),1./6,-1240,-2640))
        inside=math('MULTIPLY',channel('内唇反射',-2190),3.,-1830,-2190)
        outside=bound(math('SUBTRACT',1.,inside,-1570,-2210))
        wet=math('SUBTRACT',channel('唇面光泽',-1840),.06,-1800,-1840)
        area=bound(math('MULTIPLY',wet,2.,-1580,-1870))
        mask=math('MULTIPLY',math('MULTIPLY',area,outside,-1310,-2070),corner,-1030,-2120)
        ramp=float(smooth(0.,.26,v.lipGloss))
        weight=math('MULTIPLY',mask,ramp,-740,-2110)
        # Keep the native lip normal unchanged. Only the extra reflected
        # lobe uses the broken wet film, with no coupling to skin pores.
        patch=node('TexNoise',-1720,-3480,'唇膜疏密')
        link(ref,patch.inputs['Vector'])
        patch.inputs['Scale'].default_value=.31
        patch.inputs['Detail'].default_value=1.7
        broken=bound(math('MULTIPLY',math('SUBTRACT',patch.outputs['Fac'],.33,-1320,-3410),3.8,-1100,-3340))
        base=math('MULTIPLY',coat,min(.16,.67*v.lipGloss)*limit(v)**.5,-900,-3090)
        film=math('MULTIPLY',math('MULTIPLY',broken,base,-660,-3180),weight,-400,-3010)
        width=math('SUBTRACT',.42-.06*v.lipGloss,math('MULTIPLY',broken,.115,-710,-3570),-400,-3430)
        lobe(film,src('Normal'),width)
        return
    if not (v.pores or v.sheen):
        return
    bias,gain,film=channels(MAP,-1890)
    amount,depth,fold=channels(DETAIL,-2330)
    coords=attr('静态坐标',-1980,-2750)
    warp=node('TexNoise',-1670,-2690,'微区光泽')
    link(coords,warp.inputs['Vector'])
    warp.inputs['Scale'].default_value=.68
    warp.inputs['Detail'].default_value=2.1
    warp.inputs['Distortion'].default_value=.18
    fleck=math('SUBTRACT',warp.outputs['Fac'],.5,-1430,-2700)
    # Retain both existing fine grain and the pore Voronoi field.
    if v.pores:
        top=bump.inputs['Height']
        texture=math('MULTIPLY',fleck,math('MULTIPLY',depth,3.5,-1220,-2580),-990,-2520)
        direction=node('VectorMath',-1730,-3190,'横向细纹')
        direction.operation='MULTIPLY'
        link(coords,direction.inputs[0])
        direction.inputs[1].default_value=(.132,.21,.82)
        wrinkle=node('TexNoise',-1480,-3170,'纹路')
        link(direction.outputs[0],wrinkle.inputs[0])
        wrinkle.inputs['Scale'].default_value=.76
        wrinkle.inputs['Detail'].default_value=1.35
        wrinkle.inputs['Distortion'].default_value=.39
        fine=math('MULTIPLY',fold,math('SUBTRACT',wrinkle.outputs['Fac'],.50,-1220,-3320),-1000,-3310)
        layer=math('ADD',texture,fine,-750,-3270)
        link(math('ADD',top.links[0].from_socket,layer,-740,-2460),top)
        link(math('ADD',.000121,math('MULTIPLY',depth,.000221,-1150,-2870),-750,-2900),bump.inputs['Distance'])
    if not v.sheen:
        return
    delta=math('MULTIPLY',math('MULTIPLY',amount,.54*min(1,3*v.sheen)*limit(v),-1250,-2330),fleck,-1040,-2240)
    r=math('ADD',math('ADD',rough,bias,-960,-1890),delta,-690,-1900)
    floor=math('MINIMUM',rough,.215+.077*v.roughness,-970,-1580)
    link(math('MAXIMUM',r,floor,-480,-1900),inputs['Roughness'])
    link(math('MULTIPLY',spec,gain,-430,-2130),inputs['Specular IOR Level'])
    width=math('ADD',.241+.18*v.roughness+.045*(1-limit(v)),math('MULTIPLY',delta,.57,-630,-2560),-340,-2560)
    lobe(film,src('Normal'),width)

def head(scene):
    obj,=[o for o in scene.objects if o.get('FM_kind')==0]
    return obj

def restore(scene):
    obj=head(scene)
    slots=list(obj.material_slots)[:2]
    if all(s.link=='DATA' for s in slots):
        return False
    if not all(s.link=='OBJECT' and s.material and s.material.get(TAG) for s in slots):
        raise ValueError('Unexpected material assignment')
    for slot in slots:
        copy=slot.material
        slot.material=None
        slot.link='DATA'
        if not copy.users:
            bpy.data.materials.remove(copy)
    for name in (MAP,DETAIL):
        obj.data.attributes.remove(obj.data.attributes[name])
    return True

def apply_all(pairs):
    pairs=list(pairs)
    if len(pairs) not in (1,2) or len({s.as_pointer() for s,v in pairs})!=len(pairs):
        raise ValueError('Expected distinct scenes')
    for scene,v in pairs:
        obj=head(scene)
        m=obj.data
        if m.users!=1 or len(obj.material_slots)!=4 or len(obj.users_scene)!=1 or any(
            k in m.attributes for k in (MAP,DETAIL)) or any(s.link!='DATA' for s in obj.material_slots):
            raise ValueError('Expected native unmodified materials')
        if obj.mode!='OBJECT' or bpy.app.version!=(4,5,18) or not bpy.app.background or bpy.app.online_access:
            raise ValueError('Expected offline renderer')
        p=v.parts[0]
        if p.kind!=0 or hashlib.sha256(p.idx).hexdigest()!='d9de0928f878ee4bb79c3ad642bd5c80750d2296d13c548e1f4a9235c9dee69e' or hashlib.sha256(p.rest).hexdigest()!='dbbb0492af5f833f2fd9a460baa33f09bc634df98f4946b750cc6e03d4fc853d':
            raise ValueError('Unexpected template')
        for name in ('pores','tZone','cheekPores','sheen','roughness','lipGloss','stubble','tearTrough'):
            if not 0<=getattr(v,name)<=1 or getattr(v,name)!=getattr(pairs[0][1],name):
                raise ValueError('Mismatched controls')
        ids=np.unique(p.idx)
        loops=np.empty(len(m.loops),'i')
        m.loops.foreach_get('vertex_index',loops)
        if len(m.vertices)!=len(ids) or not np.array_equal(ids[loops],p.idx.ravel()):
            raise ValueError('Unexpected triangles')
        slots=np.empty(len(m.polygons),'i')
        m.polygons.foreach_get('material_index',slots)
        if len(slots)!=len(p.idx) or not (np.all(slots[:99552]==0) and np.all(slots[99552:103200]==1) and np.all(slots[103200:]>1)):
            raise ValueError('Unexpected slots')
        rest=np.empty((len(ids),3),'f')
        m.attributes['静态坐标'].data.foreach_get('vector',rest.ravel())
        if not np.array_equal(rest,p.rest[ids]):
            raise ValueError('Unexpected coordinates')
        if m.shape_keys:
            if len(m.shape_keys.key_blocks)!=22:
                raise ValueError('Unexpected keys')
        else:
            m.vertices.foreach_get('co',rest.ravel())
            if not np.max(abs(rest*1000-p.pos[ids]))<.0001:
                raise ValueError('Unexpected positions')
        micro=read(m,'微表面')
        if not (0<=micro.min()<=micro.max()<=1 and bool(micro.max())==bool(v.pores)):
            raise ValueError('Invalid weights')
    controls=pairs[0][1]
    if not (controls.pores or controls.sheen or controls.lipGloss):
        return False
    saved=[]
    attrs=[]
    copies=[]
    try:
        for scene,v in pairs:
            obj=head(scene)
            mesh=obj.data
            for name,values in zip((MAP,DETAIL),weights(mesh,v)):
                field=mesh.attributes.new(name,'FLOAT_VECTOR','POINT')
                attrs.append((mesh,name))
                field.data.foreach_set('vector',np.ascontiguousarray(values,'f').ravel())
            for i in (0,1):
                slot=obj.material_slots[i]
                copy=slot.material.copy()
                copies.append(copy)
                copy[TAG]=1
                modify(copy,v,i)
                saved.append(slot)
                slot.link='OBJECT'
                slot.material=copy
    except Exception:
        for s in saved:
            s.material=None
            s.link='DATA'
        for m,k in attrs:
            m.attributes.remove(m.attributes[k])
        for c in copies:
            if not c.users:
                bpy.data.materials.remove(c)
        raise
    return True

def apply(scene,v):
    return apply_all([(scene,v)])
