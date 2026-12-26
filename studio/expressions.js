/* Face Maker · local expression shapes, in millimetres. Apply once to the
   current post-portrait face, before corneal contact and strand fitting. */
(() => {
  'use strict';
  const keys = [];
  function define(id, name, group, side) {
    const prefix = {left:'画面左侧', right:'画面右侧', both:''}[side];
    keys.push(Object.freeze({id, name:prefix+name, group, side, min:0, max:100, step:1, default:0}));
  }
  const mouth = '嘴唇与下巴';
  function pair(id, name, group='眉眼') {
    define(id+'Left', name, group, 'left');
    define(id+'Right', name, group, 'right');
  }
  pair('innerBrowUp','抬眉头');
  pair('outerBrowUp','抬眉尾');
  pair('browKnit','皱眉压眉头');
  pair('outerBrowDown','压眉尾');
  pair('lidDown','上睑下压');
  pair('squint','眯眼');
  pair('cheekRaise','提颊','面颊与鼻翼');
  pair('noseWrinkle','提鼻翼','面颊与鼻翼');
  pair('cornerDown','嘴角下压',mouth);
  define('lipsPress','收抿双唇',mouth,'both');
  define('lipsPucker','双唇前噘',mouth,'both');
  define('chinRaise','提下巴',mouth,'both');
  Object.freeze(keys);

  function normalize(input) {
    const result = {};
    for (const {id} of keys) {
      const v = input && Object.prototype.hasOwnProperty.call(input,id) ? input[id] : 0;
      result[id] = Number.isFinite(v) ? Math.max(0,Math.min(100,Math.round(v))) : 0;
    }
    return result;
  }
  function ramp(lo,hi,v) {
    const t = Math.max(0,Math.min(1,(v-lo)/(hi-lo)));
    return t*t*(3-2*t);
  }
  const band = (x,a,b,c,d) => ramp(a,b,x)*ramp(d,c,x);
  const bell = x => Math.exp(-x*x);

  // Bind in neutral space. Include the inner seam and lid strip exactly once.
  // Skip the globes and the unused source brow meshes. A snapshot may already
  // have omitted the old brow indices.
  function bind({base, indices, model}) {
    const skin = new Set();
    let end = 0;
    for (let slot=0; slot<8; slot++) {
      const start = end;
      end += model.materials[slot].count;
      if (slot===0 || slot===1 || slot===7)
        for (let k=start; k<end; k++) skin.add(3*indices[k]);
    }
    const fields = keys.map(()=>[]), lids = [], lips = [], brows=[];
    for (const i of skin) {
      const x=base[i], u=Math.abs(x), y=base[i+1], z=base[i+2];
      if (u>=73 || y>=35 || z>=47 || z<=-132) continue;
      const side=+(x>0), sign=side*2-1;
      function add(channel,dx,dy,dz) {
        if (dx||dy||dz) fields[channel+side].push(i,sign*dx,dy,dz);
      }

      if (z>1) {
        // The frontal sheet carries the brow, with a separate medial pull at
        // the glabella and a wider lateral arc toward the temporal fascia.
        const brow=band(z,1+3*band(u,12,23,38,49),11,23,45)*ramp(31,1,y);
        if (brow) brows.push(i,side,brow,band(u,0,14,21,44),band(u,20,42,49,70),
          band(u,0,15,18,42),band(u,0,7,9,20)*ramp(1,-11,y));
      }
      if (z>-31 && z<17) {
        const d=Math.abs(u-32.29);
        const socket=ramp(15,2,d)*ramp(1,-7,y);
        const upper=socket*band(z,-2,1,5,16);
        const lower=socket*band(z,-19,-8,-4,.5);
        if (upper||lower) lids.push(i,side,upper,lower);
        const bag=band(z,-30,-16,-14,-7)*band(u,13,29,42,59)*ramp(19,-7,y);
        const sideFold=band(u,41,49,52,65)*band(z,-18,-8,-2,8)*ramp(27,1,y);
        add(10,-.46*sideFold,-.63*bag-.35*sideFold,.81*bag+.91*sideFold);
      }
      if (z<-6 && z>-81) {
        const front=ramp(31,-8,y);
        const pad=front*band(u,9,23,43,71)*band(z,-79,-51,-33,-8);
        const apex=pad*bell((u-36+.23*(z+30))/16)*bell((z+31)/18);
        const bank=u-19+.47*(z+45)+.003*(z+45)**2;
        const line=ramp(8,-10,y)*band(z,-69,-56,-44,-31);
        const groove=line*bell(bank/4.5), roll=line*bell((bank-6)/7);
        add(12,.69*pad+.75*apex,-.75*pad-2.17*apex-.86*roll+.42*groove,
          2.06*pad+1.48*apex+.88*roll);
        const ala=band(u,3,14,18,32)*band(z,-61,-44,-35,-17)*ramp(2,-17,y);
        const lip=band(u,2,11,14,28)*band(z,-75,-60,-55,-39)*ramp(-5,-20,y);
        add(14,.95*ala+.21*lip,-.63*ala+.76*groove-.56*roll-.55*lip,
          2.71*ala+1.55*lip+1.26*roll);
      }
      if (u<56 && z<-36 && y<22) lips.push(i);
    }
    return {fields:fields.map(row=>new Float32Array(row)), brows:new Float32Array(brows),
      lids:new Float32Array(lids), lips:new Uint32Array(lips)};
  }

  const cache = new WeakMap();
  function create(mesh) {
    const {base} = mesh;
    if (!cache.has(base)) cache.set(base,bind(mesh));
    const {fields,lids,lips,brows} = cache.get(base);
    // Active channels accumulate in double precision without changing their
    // shared input. Quantize each endpoint once, like a stored shape key.
    const sum = new Float64Array(base.length);
    const touched = new Uint32Array(base.length/3);
    const marked = new Uint8Array(base.length/3);
    let count = 0;
    function move(p,i,g,dx,dy,dz) {
      if (!marked[i/3]) {
        marked[i/3]=1;
        touched[count++]=i;
      }
      sum[i]   += g*(Math.fround(p[i]+dx)-p[i]);
      sum[i+1] += g*(Math.fround(p[i+1]+dy)-p[i+1]);
      sum[i+2] += g*(Math.fround(p[i+2]+dz)-p[i+2]);
    }

    function forehead(p,g,centers) {
      for (let j=0; j<brows.length; j+=7) {
        const i=brows[j], side=brows[j+1], sign=side*2-1;
        const h=p[i+2]-centers[side][2]-.25;
        const brow=brows[j+2]*(.18+.82*ramp(0,15,h));
        const inner=brow*brows[j+3], outer=brow*brows[j+4], knit=brow*brows[j+5];
        const crease=brow*brows[j+6]*ramp(32,18,h);
        if (g[side]) move(p,i,g[side],-sign*.64*inner,-.53*inner,5.45*inner);
        if (g[2+side]) move(p,i,g[2+side],sign*1.02*outer,-.46*outer,4.85*outer);
        if (g[4+side]) move(p,i,g[4+side],-sign*2.22*knit,-.63*knit-.50*crease,-2.84*knit-.26*crease);
        if (g[6+side]) move(p,i,g[6+side],-sign*.66*outer,-.28*outer,-3.05*outer);
      }
    }

    // Measure both sides independently after the old gaze and smile. Blend
    // between the two ends of a short circular arc. Sharing the upper lid's
    // arc between two keys bounds the combined sweep without a pose driver.
    function orbit(p,g,centers) {
      const room=[0,1542].map(offset=>{
        const z=v=>p[3*(v+offset)+2];
        const gap=Math.min(z(862)-z(268),z(276)-z(269));
        return Math.min(1, Math.max(0,(gap-2.15)/6.75));
      });
      for (let j=0; j<lids.length; j+=4) {
        const i=lids[j], side=lids[j+1], c=centers[side];
        const y=p[i+1]-c[1], h=p[i+2]-c[2];
        const up=-.285*room[side]*lids[j+2];
        const down=.129*room[side]*lids[j+3];
        const dy=y*(Math.cos(up)-1)+h*Math.sin(up);
        const dz=h*(Math.cos(up)-1)-y*Math.sin(up);
        if (g[8+side]) move(p,i,g[8+side],0,.82*dy,.82*dz);
        if (g[10+side]) move(p,i,g[10+side],0,
          .18*dy+y*(Math.cos(down)-1)+h*Math.sin(down),
          .18*dz+h*(Math.cos(down)-1)-y*Math.sin(down));
      }
    }

    // Both opposing lip surfaces use the same smooth field in *posed*
    // space. A compressed mouth can only lose a fraction of its live gap.
    function oral(p,g) {
      const mid=(p[3101*3+2]+p[3083*3+2])*.5;
      const center=(p[3101*3]+p[3083*3])*.5;
      const press=.32+.68*ramp(.12,.62,p[3101*3+2]-p[3083*3+2]);
      for (const i of lips) {
        const x=p[i]-center, u=Math.abs(x), y=p[i+1], h=p[i+2]-mid;
        const side=+(base[i]>0), sign=side*2-1;
        const front=ramp(9,-16,y), around=ramp(25,6,Math.abs(h));
        if (g[16+side]) {
          const edge=ramp(0,13,Math.abs(base[i]));
          const corner=front*edge*band(u,4,24,28,49)*around;
          const pull=front*edge*band(u,9,24,28,45)*band(h,-42,-22,-16,0);
          move(p,i,g[16+side],sign*(.78*corner+.6*pull),
            .94*corner-.54*pull,-4.71*corner-1.88*pull);
        }
        if (g[18]) {
          const w=ramp(-7,-21,y)*ramp(27,8,u)*around;
          move(p,i,g[18],.033*x*w,1.72*w*ramp(-17,-28,y),
            -h*w*press*(.27+.16*ramp(7,1,Math.abs(h))));
        }
        if (g[19]) {
          const ring=front*ramp(45,23,u)*around;
          const tip=ring*ramp(32,6,u);
          move(p,i,g[19],-.146*x*ring,-1.24*ring-3.09*tip,
            .64*tip+.077*tip*h);
        }
        if (g[20]) {
          const tissue=front*ramp(33,8,u)*band(h,-50,-25,-14,6);
          const dimple=tissue*bell((h+17)/6);
          move(p,i,g[20],-.04*x*tissue,-1.65*tissue+.92*dimple,3.03*tissue);
        }
      }
    }

    function apply(p,expression,centers) {
      const values=normalize(expression);
      const g=keys.map(({id})=>values[id]/100);
      if (!g.some(Boolean)) return;
      if (p.buffer===base.buffer || p.length!==base.length) throw Error('请使用当前形态的独立坐标副本。');
      if (!centers || ![0,1].every(j=>centers[j]?.length===3 && centers[j].every(Number.isFinite)))
        throw Error('请提供当前左右眼球中心。');
      if (g.slice(0,8).some(Boolean)) forehead(p,g,centers);
      if (g[8]||g[9]||g[10]||g[11]) orbit(p,g,centers);
      if (g[16]||g[17]||g[18]||g[19]||g[20]) oral(p,g);
      for (let k=0; k<fields.length; k++) {
        if (!g[k]) continue;
        const row=fields[k];
        for (let j=0; j<row.length; j+=4)
          move(p,row[j],g[k],row[j+1],row[j+2],row[j+3]);
      }
      for (let j=0; j<count; j++) {
        const i=touched[j];
        marked[i/3]=0;
        for (let d=i; d<i+3; d++) {
          if (sum[d]) p[d]+=sum[d];
          sum[d]=0;
        }
      }
      count=0;
    }
    function pose(neutral,expression,centers) {
      const result=neutral.slice();
      apply(result,expression,centers);
      return result;
    }
    function shapes(neutral,expression,centers) {
      const basis=neutral.slice(), values=normalize(expression);
      const targets=keys.map(({id,name})=>({id,name,value:values[id]/100,
        positions:pose(basis,{[id]:100},centers)}));
      return {basis,targets,values,current:pose(basis,values,centers)};
    }
    return Object.freeze({apply,pose,shapes});
  }
  window.FMExpressions=Object.freeze({version:1,keys,normalize,create});
})();
