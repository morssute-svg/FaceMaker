"""QA only. Rebalance native variation before spots and pores. Restore before removing surface."""
import numpy as np
import bpy

TAG='色差频段'

def source(material):
    mixes=[n for n in material.node_tree.nodes if n.type=='MIX_RGB' and n.blend_type=='MULTIPLY'
           and n.inputs[1].is_linked and getattr(n.inputs[1].links[0].from_node,'attribute_name','')=='底色']
    mix,=mixes
    twice=mix.inputs[2].links[0].from_node
    noise=twice.inputs[0].links[0].from_node
    rest=noise.inputs['Vector'].links[0].from_socket
    if (mix.inputs[0].is_linked or twice.operation!='MULTIPLY' or twice.inputs[1].default_value!=2
        or noise.type!='TEX_NOISE' or abs(noise.inputs['Scale'].default_value-.26)>1e-6
        or noise.inputs['Detail'].default_value!=4 or rest.node.attribute_name!='静态坐标'):
        raise ValueError('Unknown skin pigment graph')
    return mix,twice.outputs[0],rest

def bands(mesh):
    count=len(mesh.vertices)
    xyz=np.empty((count,3),'f')
    mesh.attributes['静态坐标'].data.foreach_get('vector',xyz.ravel())
    x,y,z=xyz.T
    a=np.abs(x)
    facing=np.empty(count,'f')
    mesh.attributes['正面'].data.foreach_get('value',facing)
    def smooth(q):
        q=np.clip(q,0.,1.)
        return q*q*(3-2*q)
    face=facing*smooth((z+133)/52)
    def spot(u,h,rx,rz):
        return face*np.exp(-((a-u)/rx)**2-((z-h)/rz)**2)
    fore=spot(0,42,41,27)
    nasal=spot(5,-27,14,20)
    cheek=spot(42,-29,24,20)
    mouth=spot(20,-66,20,15)
    # Rest-space gains. The first band attenuates the native 3.85 mm noise.
    # The second is a fine diffuse grain, the last a lower frequency hue change.
    temple=spot(56,25,19,30)
    coarse=.335+.032*face-.102*fore-.05*nasal+.064*temple
    fine=.86+.11*face+.08*fore+.08*nasal+.12*cheek+.15*mouth+.12*temple
    hue=.34+.09*face+.33*cheek+.20*nasal+.26*mouth+.15*temple
    return np.column_stack((coarse,fine,hue))

def update(mat):
    mix,pigment,rest=source(mat)
    t=mat.node_tree
    def node(kind,x,y,label=''):
        n=t.nodes.new('ShaderNode'+kind)
        n.location=(x,y)
        n.label=label
        return n
    def op(a,b,x,y,operation='MULTIPLY',vector=False):
        n=node('VectorMath' if vector else 'Math',x,y)
        n.operation=operation
        for s,v in zip(n.inputs,(a,b)):
            if isinstance(v,bpy.types.NodeSocket):
                t.links.new(v,s)
            else:
                s.default_value=v
        return n.outputs[0]
    def noise(scale,detail,y,label):
        n=node('TexNoise',-3330,y,label)
        t.links.new(rest,n.inputs['Vector'])
        n.inputs['Scale'].default_value=scale
        n.inputs['Detail'].default_value=detail
        n.inputs['Distortion'].default_value=.14
        return op(n.outputs['Fac'],.5,-3110,y,'SUBTRACT')
    attr=node('Attribute',-3370,980,TAG)
    attr.attribute_name=TAG
    sep=node('SeparateXYZ',-3130,990)
    t.links.new(attr.outputs['Vector'],sep.inputs[0])
    low,high,red=sep.outputs
    coarse=op(op(pigment,1.,-3050,1320,'SUBTRACT'),low,-2780,1320)
    grain=op(noise(.616,2.35,560,'细色差'),high,-2790,620)
    tint=op(noise(.102,2.4,60,'冷暖变化'),red,-2790,50)
    neutral=op(op(coarse,grain,-2520,950,'ADD'),1.,-2310,950,'ADD')
    rgb=op(tint,(.65,-.22,-.58),-2520,235,vector=True)
    factor=op(neutral,rgb,-2080,750,'ADD',vector=True)
    t.links.new(factor,mix.inputs[2])

def apply(scene,v):
    obj,=[o for o in scene.objects if o.get('FM_kind')==0]
    mesh=obj.data
    slot=obj.material_slots[0]
    original=slot.material
    if (slot.link!='OBJECT' or not original.get('FM_surface') or mesh.users!=1 or TAG in mesh.attributes
        or bpy.app.version!=(4,5,18) or not bpy.app.background or bpy.app.online_access):
        raise ValueError('Expected untouched isolated B9E27C60 surface')
    mix,_,_=source(original)
    if not 0<=v.variation<=1 or abs(mix.inputs[0].default_value-.55*v.variation)>1e-6:
        raise ValueError('Mismatched variation')
    if not v.variation:
        return None
    copy=original.copy()
    try:
        update(copy)
        gains=bands(mesh)
        attr=mesh.attributes.new(TAG,'FLOAT_VECTOR','POINT')
        attr.data.foreach_set('vector',np.ascontiguousarray(gains,'f').ravel())
        slot.material=copy
    except Exception:
        if TAG in mesh.attributes:
            mesh.attributes.remove(mesh.attributes[TAG])
        if not copy.users:
            bpy.data.materials.remove(copy)
        raise
    return obj,original,copy

def restore(state):
    if state is None:
        return
    obj,original,copy=state
    if obj.material_slots[0].material!=copy or TAG not in obj.data.attributes:
        raise ValueError('Changed material')
    obj.material_slots[0].material=original
    obj.data.attributes.remove(obj.data.attributes[TAG])
    if not copy.users:
        bpy.data.materials.remove(copy)
