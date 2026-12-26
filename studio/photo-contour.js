/* Optional offline contour extension. Every point is in the upright work image,
 * in screen order. No retained image, pose, landmarks, fitted or sampled mesh. */
(() => {
  'use strict';
  const marks=[];
  function add(id,label,hint) { marks.push(Object.freeze({id,label,hint,required:false})); }
  function pair(id,label,hint) {
    add(id+'L','左'+label,hint);
    add(id+'R','右'+label,hint);
  }
  pair('lidTop','上睑','眼中心正上方，眼球与上睑交界，避开睫毛和双眼皮。');
  pair('lidBottom','下睑','眼中心正下方，眼球与下睑交界。');
  add('seam','唇缝','两唇交界中央，张嘴或遮挡时留空。');
  pair('angle','下颌角','与嘴角大致同高的面部外缘，避开耳垂和颈部。');
  pair('jowl','下颌缘','嘴角到颏底向下约一半处的下颌外缘。看不清和颈部的分界时留空。');
  pair('chinSide','颏侧','嘴角到颏底向下约四分之三处的颏部边缘，避开颏下投影和颈部。');
  pair('neck','颈侧','颏底往下约五分之一眼距处的颈侧外缘。被衣领、头发挡住时留空。');
  add('neckFold','颏颈沟','只在看清颏底下方到颈部的转折时标出沟中央，勿用衣领或任意暗线。');
  const anchors={
    lidTopL:862,lidBottomL:268,lidTopR:2404,lidBottomR:1810,seam:3101,
    angleL:49630,angleR:61986,jowlL:48693,jowlR:61047,chinSideL:48727,chinSideR:61077,
    neckL:56476,neckR:68830,neckFold:26741
  };
  function refine(xyz,p) {
    for(const [id,v] of Object.entries({lidTopL:276,lidBottomL:269,lidTopR:1818,lidBottomR:1811,seam:3083}))
      xyz[id]=xyz[id].map((x,k)=>(x+p[v*3+k])/2);
  }
  const valid=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
  function regions(points={}) {
    const r={}, {eyeL:a,eyeR:b,mouthL:l,mouthR:h}=points;
    if (!valid(a)||!valid(b)) return r;
    const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy),angle=Math.atan2(dy,dx);
    if (d<18||dx<=0) return r;
    for(const s of ['L','R']){
      const {x,y}=points['eye'+s], top=points['lidTop'+s],bottom=points['lidBottom'+s];
      const gap=valid(top)&&valid(bottom)?Math.hypot(top.x-bottom.x,top.y-bottom.y):.15*d;
      r['eye'+s]={x,y,rx:.22*d,ry:Math.max(.035*d,Math.min(.12*d,gap*.55)),angle};
      r['brow'+s]={x:x+.26*dy,y:y-.26*dx,rx:.32*d,ry:.12*d,angle};
    }
    if (valid(l)&&valid(h)&&h.x>l.x) {
      const mid=valid(points.seam)?points.seam:{x:(l.x+h.x)/2,y:(l.y+h.y)/2};
      const gap=valid(points.upper)&&valid(points.lower)?Math.hypot(points.upper.x-points.lower.x,points.upper.y-points.lower.y):.21*d;
      r.lips={x:mid.x,y:mid.y,rx:.50*Math.hypot(l.x-h.x,l.y-h.y),ry:Math.max(.04*d,Math.min(.18*d,gap*.52)),angle:Math.atan2(h.y-l.y,h.x-l.x)};
    }
    return r;
  }
  // Visible support from skin triangle intersections, classified once on
  // neutral topology. Ear lobes and neck never enter the mandibular envelope.
  const topology=new WeakMap();
  const lateral=/^(cheek|angle|jaw|jowl|chinSide|neck)[LR]$/;
  function sections({base,indices,model}) {
    if(topology.has(base)) return topology.get(base);
    const remap=new Int32Array(base.length/3).fill(-1),vertices=[],edges=[],neck=[];
    function index(i) {
      if(remap[i]!==-1)return remap[i];
      const [x,y,z]=base.subarray(i*3,i*3+3);
      if(z>14||z< -121||Math.abs(x)<Math.min(42,(z+121)*.86)||
         y< -15||y>Math.min(60,55+1.4*(z+80)))return remap[i]=-2;
      return remap[i]=vertices.push(i*3)-1;
    }
    for(let i=0;i<model.materials[0].count;i++){
      const a=indices[i],b=indices[i%3===2?i-2:i+1];
      if(a>=b)continue;
      if(base[3*a+2]<-89&&base[3*a+2]>-138&&base[3*a+1]>61&&base[3*a+1]<119&&
         base[3*b+1]>61&&base[3*b+1]<119&&Math.abs(base[3*a])>26)neck.push(3*a,3*b);
      const p=index(a),q=index(b);
      if(p>=0&&q>=0) edges.push(p,q);
    }
    const table={vertices:Int32Array.from(vertices),edges:Int32Array.from(edges),neck:Int32Array.from(neck)};
    topology.set(base,table);
    return table;
  }
  function surface(mesh,vertices,local) {
    const table=sections(mesh);
    const ux=new Float64Array(table.vertices.length),vy=ux.slice();
    const L=new Float64Array(101),R=L.slice();
    const levels=Object.keys(local).filter(id=>lateral.test(id)&&!id.startsWith('neck'));
    const widths=Object.fromEntries(levels.map(id=>[id,Math.max(5,Math.min(96,100*local[id].y/local.chin.y))]));
    const interp=(row,i)=>{
      const j=Math.floor(i);
      return row[j]*(1+j-i)+row[j+1]*(i-j);
    };
    function trace(out,camera,draw=false) {
      const [tx,ty,logScale,yaw,pitch,roll]=camera,scale=Math.exp(logScale);
      const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(pitch),d=Math.sin(pitch);
      const e=Math.cos(roll),f=Math.sin(roll),down=(out.chin.y-ty)*e-(out.chin.x-tx)*f;
      const ey=(out.eyeL.y+out.eyeR.y)/2,ex=(out.eyeL.x+out.eyeR.x)/2;
      const start=(ey-ty)*e-(ex-tx)*f,unit=(down-start)*.01;
      const rowPoint=(x,y)=>({x:tx+e*x-f*y,y:ty+f*x+e*y});
      L.fill(Infinity); R.fill(-Infinity);
      for(let i=0;i<ux.length;i++){
        const v=table.vertices[i],x=vertices[v],y=vertices[v+1],z=vertices[v+2];
        ux[i]=scale*(a*x+b*y);
        vy[i]=(scale*(d*(b*x-a*y)-c*z)-start)/unit;
      }
      const edges=table.edges;
      for(let i=0;i<edges.length;i+=2) {
        const v=edges[i],w=edges[i+1],y=vy[v],h=vy[w];
        if(y===h)continue;
        const end=Math.min(99,Math.max(y,h));
        for(let j=Math.max(0,Math.ceil(Math.min(y,h)));j<=end;j++){
          const x=ux[v]+(ux[w]-ux[v])*(j-y)/(h-y);
          if(x<L[j])L[j]=x;
          if(x>R[j])R[j]=x;
        }
      }
      for(const id of levels) {
        const i=widths[id],x=interp(id.endsWith('L')?L:R,i);
        if(Number.isFinite(x))out[id]=rowPoint(x,start+i*unit);
      }
      // The neck marks represent a horizontal cut through the visible neck,
      // not a pair of fixed posterior vertices at an arbitrary height.
      for(const id of ['neckL','neckR'])if(local[id]){
        const s=id==='neckL'?-1:1,level=down+local[id].y-local.chin.y;
        const cut=table.neck;
        let far=-Infinity;
        for(let i=0;i<cut.length;i+=2){
          const j=cut[i],k=cut[i+1];
          const y=scale*(d*(b*vertices[j]-a*vertices[j+1])-c*vertices[j+2]);
          const z=scale*(d*(b*vertices[k]-a*vertices[k+1])-c*vertices[k+2]);
          if((y>level)===(z>level))continue;
          const x=a*vertices[j]+b*vertices[j+1],u=a*vertices[k]+b*vertices[k+1];
          far=Math.max(far,scale*s*(x+(u-x)*(level-y)/(z-y)));
        }
        const anchor=(out[id].x-tx)*e+(out[id].y-ty)*f;
        out[id]=rowPoint(Math.abs(far-Math.abs(anchor))<4?s*far:anchor,level);
      }
      if(!draw)return;
      const outline={L:[],R:[]};
      for(const s of ['L','R']){
        const row=s==='L'?L:R;
        for(let i=4;i<=98;i+=2)if(Number.isFinite(row[i]))outline[s].push(rowPoint(row[i],start+i*unit));
        outline[s].push(out.chin);
      }
      return outline;
    }
    return trace;
  }
  const deg=Math.PI/180;
  // Refine in eye-aligned coordinates. Scale, translation and in-plane
  // rotation are derived anew from actual canthi for each trial shape.
  function fit(input,keys,initial,shape,mesh,vertices,project,optimize,seed) {
    const {local,roll}=input;
    const rows=input.rows.map(row=>({...row,...local[row.id]}));
    const quality=id=>rows.find(p=>p.id===id)?.q||0;
    const has=id=>quality(id)>.25;
    const both=id=>has(id+'L')&&has(id+'R');
    const contour=surface(mesh,vertices,local);
    const groups=[{}, {}, {}], [global,fine,asym]=groups;
    const jaw=both('jaw')||both('angle')||both('jowl');
    const width=both('cheek')||jaw;
    if(width)Object.assign(global,{eyeSpacing:5,zygomaWidth:2.6,upperCheekVolume:1.5});
    Object.assign(global,{chinLength:6,chinShorten:1.4,orbitLevel:6});
    if(jaw)Object.assign(global,{jawWidth:4,jawCornerWidth:1.4,lowerCheekVolume:1.45});
    if(both('jowl')||both('chinSide'))Object.assign(global,{jawPadding:1.3,jawCornerDrop:2.1,chinRoundness:1.15,chinWidth:2});
    const cervical={};
    if(both('neck'))cervical.neckWidth=1.4;
    if(has('neckFold'))Object.assign(cervical,{submentalFullness:3,neckCrease:2});
    groups.push(cervical);
    Object.assign(fine,{noseWidth:1.1,alaFlare:1.15,noseLength:1.55,alaHeight:2.2,mouthWidth:1.2,philtrumLength:1.6});
    if(both('inner')||both('outer'))Object.assign(fine,{fissureLength:1.3,eyeTilt:3.1,innerCanthus:5,outerCanthus:5});
    if(['L','R'].some(s=>has('lidTop'+s)&&has('lidBottom'+s)))
      Object.assign(fine,{lidOpening:1.7,lidNarrow:1.1,upperLidArch:2.3,lowerLidArch:2.3});
    if(has('upper')&&has('lower'))Object.assign(fine,{lipFullness:1.5,lipPress:1.3,upperLipHeight:2.5,lowerLipHeight:2.5});
    if(has('seam'))fine.mouthSmile=4;
    if(both('lidTop')&&both('lidBottom'))asym.lidBalance=4;
    if(has('seam')||Math.abs(local.mouthL.y-local.mouthR.y)>1.2)asym.mouthCant=2.2;
    if(width)Object.assign(asym,{noseDeviation:4,chinDeviation:4,cheekBalance:5});
    const groupIds=groups.map(g=>Object.keys(g).filter(id=>keys.includes(id)));
    const indices=Object.fromEntries(keys.map((id,i)=>[id,i]));
    // Remove preset bias only along measured directions. Keep depth, ears,
    // expression without seam evidence, gaze and unobserved regions intact.
    const values=initial.slice();
    for(const id of groupIds.flat())values[indices[id]]=0;
    function camera(xyz,yaw,pitch){
      const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(pitch),d=Math.sin(pitch);
      const turn=([x,y,z])=>[a*x+b*y,d*(b*x-a*y)-c*z];
      const l=turn(xyz.eyeL),r=turn(xyz.eyeR);
      const dx=r[0]-l[0],dy=r[1]-l[1],k=65/Math.hypot(dx,dy);
      const ang=-Math.atan2(dy,dx),e=k*Math.cos(ang),f=k*Math.sin(ang);
      const x=(l[0]+r[0])*.5,y=(l[1]+r[1])*.5;
      return [-e*x+f*y,-f*x-e*y,Math.log(k),yaw,pitch,ang];
    }
    function samples(xyz,yaw,pitch,draw=false) {
      const pose=camera(xyz,yaw,pitch),p=project(xyz,pose);
      const outline=contour(p,pose,draw);
      return {pose,p,outline};
    }
    let yaw=seed[3],pitch=seed[4];
    const measured=rows.map(p=>{
      const side=lateral.test(p.id);
      return {...p,q:p.auto?Math.min(.93,p.q*1.19):1,
        wx:side?1.24:p.id.startsWith('lid')?.25:1,
        wy:side?.01:p.id.startsWith('mouth')?.72:1};
    });
    // Bilateral widths and fissure heights cannot be removed by panning.
    const pairs=[];
    function pair(a,b,axis,w) {
      if(!has(a)||!has(b))return;
      const id='@'+pairs.length;
      pairs.push({id,a,b,axis});
      measured.push({id,q:Math.min(quality(a),quality(b)),x:local[b][axis]-local[a][axis],y:0,wx:w,wy:0});
    }
    for(const id of ['cheek','angle','jaw','jowl','chinSide','neck','ala','mouth'])pair(id+'L',id+'R','x',.52);
    for(const s of ['L','R'])pair('lidTop'+s,'lidBottom'+s,'y',1.2);
    pair('upper','lower','y',.72);
    pair('chin','neckFold','y',1.2);
    const faceRows=measured.filter(row=>!row.id.startsWith('neck')&&
      !pairs.some(p=>p.id===row.id&&p.b.startsWith('neck')));
    function residual(p) {
      for(const {id,a,b,axis} of pairs)p[id]={x:p[b][axis]-p[a][axis],y:0};
      return p;
    }
    const errors=p=>rows.map(r=>Math.hypot(p[r.id].x-r.x,p[r.id].y-r.y));
    const rms=d=>Math.sqrt(d.reduce((s,n)=>s+n*n,0)/d.length);
    const q=rows.reduce((s,r)=>s+r.q,0)/rows.length;
    // An extra neck measurement must not change the strength of the
    // facial priors. Preserve manual behaviour and the public score.
    const faceEvidence=rows.filter(r=>!(r.auto&&/^neck[LR]$/.test(r.id)));
    const faceQ=faceEvidence.reduce((s,r)=>s+r.q,0)/faceEvidence.length;
    const loose=rows.filter(r=>r.auto).length/rows.length;
    // Keep a camera prior separate from the initial head. Lateral landmarks
    // constrain pitch via parallax. Outside support, shrink toward frontal.
    const fixed=[0,0,0,0,0,0];
    const bounds=[[0,0],[0,0],[0,0],[-26*deg,26*deg],[-23*deg,23*deg],[0,0]];
    const manualArch=rows.filter(p=>!p.auto&&/^(cheek|jaw)/.test(p.id)).length;
    const cameraStart=fixed.slice();
    cameraStart[3]=seed[3];
    // A tangent sampled at a fraction of face height has no independent
    // parallax. Preserve the sparse anatomical pose when available. Suppress
    // ambiguous small pitch, especially for automatically positioned rows.
    const reliable=manualArch>=2;
    cameraStart[4]=Math.sign(seed[4])*Math.max(0,Math.abs(seed[4])-(reliable?1.5:3)*deg)*(reliable?1:.53);
    function orient(xyz) {
      const prior=[1,1,1,680,reliable?24000:8500,1];
      const v=optimize(faceRows.filter(p=>!lateral.test(p.id)&&!p.id.startsWith('@')),
        cameraStart,bounds,prior,t=>project(xyz,camera(xyz,t[3],t[4])),5);
      yaw=v[3];pitch=v[4];
    }
    const before=rms(errors(samples(shape(initial),yaw,pitch).p));
    orient(shape(values));
    function stage(ids,iterations,observations=faceRows) {
      if(!ids.length)return;
      const strength=(.58+.84*(1-(observations===measured?q:faceQ)))*(width?1:1.7);
      const start=fixed.concat(ids.map(()=>0));
      const limits=bounds.concat(ids.map(id=>id in asym?[-.82,.82]:[-1,1]));
      const prior=[1,1,1,1,1,1,...ids.map(id=>strength*(global[id]||fine[id]||asym[id]||cervical[id]))];
      const set=v=>{for(let i=0;i<ids.length;i++)values[indices[ids[i]]]=v[i+6]};
      const smooth=[['jawCornerWidth','lowerCheekVolume'],['jawCornerDrop','jawPadding'],
        ['chinRoundness','jawPadding'],['chinShorten','chinLength',-1]]
        .filter(([a,b])=>ids.includes(a)&&ids.includes(b));
      const costs=observations.concat(smooth.map(([id])=>({id:'~'+id,q:1,x:0,y:0,wx:1.65,wy:0})));
      const v=optimize(costs,start,limits,prior,t=>{
        set(t);
        const p=residual(samples(shape(values),yaw,pitch).p);
        for(const [a,b,sign=1] of smooth)p['~'+a]={x:values[indices[a]]-sign*values[indices[b]],y:0};
        return p;
      },iterations);
      set(v);
    }
    // First establish height. Simultaneously fitting unanchored rows at
    // different heights can move a cheek triangle into a jaw observation.
    stage(groupIds[0].filter(id=>['chinLength','chinShorten','orbitLevel','eyeSpacing'].includes(id)),4,
      faceRows.filter(p=>!lateral.test(p.id)&&!p.id.startsWith('@')));
    stage(groupIds[0].filter(id=>!['chinLength','chinShorten','orbitLevel','eyeSpacing'].includes(id)),6);
    orient(shape(values));
    stage(groupIds[1],5);
    stage(groupIds[2],4);
    orient(shape(values));
    stage(groupIds[3],4,measured);
    for(const id of groupIds.flat())values[indices[id]]=Math.round(values[indices[id]]*100)/100;
    const xyz=shape(values);
    const {pose,p,outline}=samples(xyz,yaw,pitch,true),distances=errors(p);
    const a=Math.cos(roll),b=Math.sin(roll);
    const rotate=({x,y})=>({x:a*x-b*y,y:b*x+a*y});
    const prediction=Object.fromEntries(Object.entries(p).map(([k,v])=>[k,rotate(v)]));
    const origin=rotate({x:pose[0],y:pose[1]});
    pose[0]=origin.x;pose[1]=origin.y;pose[5]+=roll;
    for(const s of ['L','R'])outline[s]=outline[s].map(rotate);
    return {values,pose,prediction,distances,before,after:rms(distances),q,loose,outline};
  }
  const median=a=>a.slice().sort((a,b)=>a-b)[a.length>>1];
  // Follow a piecewise continuous edge in eye units. A prior restricts the
  // search window only. Missing local evidence produces a gap, never a point.
  function detect(points,sample,inside) {
    const {eyeL:l,eyeR:r,chin,mouthL:ml,mouthR:mr}=points;
    if(!l||!r||!ml||!mr||!chin)return;
    const dx=(r.x-l.x)/100,dy=(r.y-l.y)/100,mx=(l.x+r.x)/2,my=(l.y+r.y)/2;
    const d=dx*dx+dy*dy;
    const map=(u,v)=>({x:mx+dx*u-dy*v,y:my+dy*u+dx*v});
    const from=({x,y})=>({x:((x-mx)*dx+(y-my)*dy)/d,y:((y-my)*dx-(x-mx)*dy)/d});
    const patch=new Float32Array(300*250*3).fill(NaN);
    for(let v=-20;v<230;v++)for(let u=-150;u<150;u++){
      const p=map(u,v);
      if(!inside(p))continue;
      const c=sample(p.x,p.y),i=((v+20)*300+u+150)*3;
      patch[i]=(c[0]+2*c[1]+c[2])*.25;
      patch[i+1]=c[0]-c[1];
      patch[i+2]=c[2]-c[1];
    }
    const val=(u,v,k=0)=>patch[((Math.round(v)+20)*300+Math.round(u)+150)*3+k];
    const L=(x,y)=>(val(x-1,y)+2*val(x,y)+val(x+1,y))*.25;
    const save=(id,x,y,q)=>{
      const p=map(x,y);
      if(inside(p)&&Number.isFinite(q))points[id]={...p,confidence:Math.min(.87,q),manual:false};
    };
    const peak=(lo,hi,f)=>{
      let at,score=-Infinity;
      for(let i=Math.round(lo);i<=hi;i++){const q=f(i);if(q>score){at=i;score=q}}
      return {at,score};
    };
    for(const s of ['L','R']){
      const x=s==='L'?-50:50,levels=[];
      // Three independent slices must agree on both lid margins. Reject
      // eyebrow, frame and iris reflections if either boundary is missing.
      for(const j of [-4,-2,0,2,4]){
        const edge=(y,sign)=>sign*(L(x+j,y+1.5)-L(x+j,y-1.5));
        const t=peak(-12,0,y=>edge(y,-1)/(1+((y+5)/9)**2));
        const b=peak(0,13,y=>edge(y,1)/(1+((y-6)/9)**2));
        if(Math.min(t.score,b.score)>10&&b.at-t.at>=3&&b.at-t.at<=21&&
          (L(x+j,t.at-3)+L(x+j,b.at+3))*.5-L(x+j,(b.at+t.at)*.5)>15)
          levels.push([t.at,b.at,Math.min(t.score,b.score)]);
      }
      if(levels.length>=3){
        const [top,bottom,contrast]=[0,1,2].map(i=>median(levels.map(a=>a[i])));
        const consistent=levels.filter(a=>Math.abs(a[0]-top)<=2&&Math.abs(a[1]-bottom)<=2);
        if(consistent.length>=3){
          const q=.38+.003*contrast+.035*consistent.length;
          save('lidTop'+s,x,top,q);
          save('lidBottom'+s,x,bottom,q);
        }
      }
    }
    const a=from(ml),b=from(mr),x=(a.x+b.x)*.5,y=(a.y+b.y)*.5;
    const seam=(u,v)=>(L(u,v-5)+L(u,v+5))*.5-L(u,v);
    const mid=peak(y-11,y+13,j=>median([-8,-4,0,4,8].map(u=>seam(x+u,j))));
    if(mid.score>9&&(!points.upper||from(points.upper).y<mid.at)&&(!points.lower||from(points.lower).y>mid.at))
      save('seam',x,mid.at,.44+.008*mid.score);
    const floor=from(chin).y;
    if(floor-y<33||floor>220||Math.abs(from(chin).x)>24)return;
    const levels=[['cheek',.215],['belowEar',.40],['angle',y/floor],['jaw',(y+(floor-y)/6)/floor],
      ['jowl',(y+.48*(floor-y))/floor],['chinSide',(y+.75*(floor-y))/floor]];
    const distance=(x,y,u,v)=>Math.hypot(val(x,y)-val(u,v),.72*(val(x,y,1)-val(u,v,1)),.72*(val(x,y,2)-val(u,v,2)));
    const candidates={};
    for(const side of [-1,1]) {
      const s=side<0?'L':'R';
      // No fallback to an old fixed-radius suggestion when a segment lacks support.
      delete points['cheek'+s];
      delete points['jaw'+s];
      let prev=null;
      for(const [name,f] of levels) {
        const v=f*floor,lower=f>.72;
        const guess=108-72*Math.max(0,(f-.45)/.55)**2;
        let best={score:0};
        for(let u=Math.max(24,Math.round(guess-36));u<=Math.min(140,guess+31);u++){
          if(prev&&(u>prev.u+8||prev.u-u>10+2.5*(v-prev.v)))continue;
          for(const slope of (lower?[.45,.85,1.4,2]:[0,.22,.5,.85])){
            const evidence=[];
            for(const j of [-6,-3,0,3,6]){
              const k=side*(u-j*slope),p=v+j;
              const cross=distance(k-2*side,p,k+2*side,p);
              const flank=distance(k-5*side,p,k-2*side,p)+distance(k+2*side,p,k+5*side,p);
              evidence.push(cross-.23*flank);
            }
            if(!evidence.every(Number.isFinite))continue;
            const power=median(evidence);
            if(power<10||evidence.filter(n=>n>6).length<4)continue;
            // A vertical neck or collar is not descending jaw tissue.
            if(lower&&slope<.6&&f>.85)continue;
            const score=(Math.min(80,power)+.3*Math.min(50,evidence[2]))/
              (1+((u-guess)/42)**2+.06*(slope-(lower?1:.2))**2);
            if(score>best.score)best={u,v,power,score,slope};
          }
        }
        if(best.score>9) {
          candidates[name+s]=best;
          if(name!=='belowEar')prev=best;
        }
      }
    }
    for(const [name,f] of levels){
      const l=candidates[name+'L'],r=candidates[name+'R'];
      if(!l||!r||Math.abs(l.u-r.u)>32)continue;
      const w=(l.u+r.u)/2;
      if(name==='cheek'&&candidates.angleL&&candidates.angleR&&
        w-(candidates.angleL.u+candidates.angleR.u)/2>19)continue;
      if(name==='belowEar'&&(points.cheekL||!candidates.angleL||!candidates.angleR||
        Math.abs(w-(candidates.angleL.u+candidates.angleR.u)/2)>16||
        from(points.alaL||ml).y+22<l.v||from(points.alaR||mr).y+22<r.v))continue;
      if(name==='jowl'&&(!points.jawL||!points.jawR||w>=(candidates.jawL.u+candidates.jawR.u)/2-4))continue;
      if(name==='chinSide'){
        // A vertical neck edge or shirt seam may continue below the jaw.
        // Require a bilateral inward turn AND continuation toward menton
        // before attributing any lower edge to jaw tissue.
        if(!points.jowlL||!points.jowlR||w>=(candidates.jowlL.u+candidates.jowlR.u)/2-7)continue;
        const turnsIn=(side,p)=>{
          const prev=candidates['jowl'+(side<0?'L':'R')];
          if(prev.u-p.u<4 || p.slope<.8)return false;
          const y=p.v+(floor-p.v)*.5;
          const next=peak(Math.max(12,p.u-32),p.u-6,
            u=>median([-2,0,2].map(j=>distance(side*(u-3-j),y+j,side*(u+3-j),y+j))));
          return next.score>9;
        };
        if(!turnsIn(-1,l)||!turnsIn(1,r))continue;
      }
      for(const [side,p] of [[-1,l],[1,r]]){
        const q=(.45+Math.min(.39,p.power*.006))*(f>.85?.79:name==='belowEar'?.7:1);
        save((name==='belowEar'?'cheek':name)+(side<0?'L':'R'),p.u*side,p.v,q);
      }
    }
    // Neck width is optional. Only offer it when two long, bilateral side
    // edges persist below the menton and are not a continuation of a shirt.
    const boundary=[];
    for(const s of [-1,1]) {
      const v=floor+20;
      const best=peak(49,108,u=>{
        const e=[-9,-4,0,4,9].map(j=>distance(s*(u-3),v+j,s*(u+3),v+j));
        if(e.some(x=>!Number.isFinite(x)||x<10))return -Infinity;
        const inside=distance(s*(u-8),v-8,s*(u-8),v+8);
        const lateral=distance(s*(u-7),v,s*(u-15),v);
        if(inside>35||lateral>25)return -Infinity;
        const chroma=Math.hypot(val(s*(u-9),v,1)-val(s*44,y-16,1),val(s*(u-9),v,2)-val(s*44,y-16,2));
        return chroma<32?median(e)/(1+((u-79)/26)**2):-Infinity;
      });
      if(best.score>17)boundary.push([best.at,s]);
    }
    if(boundary.length===2&&Math.abs(boundary[0][0]-boundary[1][0])<20)
      for(const [u,s] of boundary)save(s<0?'neckL':'neckR',s*u,floor+20,.52);
    // A straight step extending into the upper face can be the edge of
    // a flat obstruction. A similar step lower down often belongs to the
    // neck. Do not treat a long neck edge alone as proof of occlusion.
    function straight(side,u,v) {
      const x=side*(u+5);
      let level=0;
      for(const slope of [-.18,-.09,0,.09,.18]){
        let run=0,start=0;
        for(let t=-80;t<=80;t+=8){
          const a=side*(u+slope*t),b=v+t,outer=a+side*5;
          if(Math.abs(a)<140&&distance(x,v,outer,b)<2&&distance(outer,b,outer+4*side,b)<2&&
             distance(a-3*side,b,a+3*side,b)>10){
            if(!run)start=t;
            if(++run>=10&&start<=0&&t>=0){
              if(v+start<floor*.5){
                // A missing cheek can mean the crop ends at the ear. In
                // that case a straight segment starting near the mouth
                // alone cannot establish an upper-face obstruction.
                if((!points.neckL&&(points.cheekL||v+start<floor*.3))||v+start<12)return 2;
                // A neck can touch the jaw. Only discard an independently
                // supported neck when the flat region has an upper corner.
                for(let j=start-16;j<=start+16;j+=3){
                  if([10,18,26].every(k=>{
                    const u0=side*(u+slope*j+k);
                    return Math.abs(u0)<149&&distance(x,v,u0,v+j)<2&&distance(x,v,u0,v+j-6)>12;
                  }))return 2;
                }
              }
              level=1;
            }
          }else run=0;
        }
      }
      return level;
    }
    // A jaw turns inward toward the chin. If the exterior remains on
    // the same line down to menton, the visible edge may be cervical.
    function continues(side,u,v) {
      const x=side*(u+5);
      return [0,.2,.4,.6,.8,1].every(t=>{
        const b=v+t*(floor-v);
        return distance(x,v,x,b)<3&&distance(x,b,x+side*4,b)<3&&distance(x,b,x-side*10,b)>10;
      });
    }
    let uncertain=false,blocked=false,ambiguous=false,vertical=false;
    for(const name of ['cheek','angle','jaw','jowl','chinSide','neck']){
      const pair=[points[name+'L'],points[name+'R']];
      if(!pair[0]||!pair[1])continue;
      const risk=Math.max(...pair.map((point,i)=>{
        const p=from(point);
        return straight(i?1:-1,Math.abs(p.x),p.y);
      }));
      if(risk===2)blocked=true;
      if(name==='neck'&&!blocked)continue;
      if(name==='jowl'&&pair.some((point,i)=>{
        const p=from(point);
        return continues(i?1:-1,Math.abs(p.x),p.y);
      })){
        vertical=ambiguous=true;
        // The detector's least oblique lower ray also responds to
        // vertical neck edges. These give no equality for jaw width.
        if(candidates.jowlL.slope<.6&&candidates.jowlR.slope<.6){
          uncertain=true;
          delete points.jowlL;delete points.jowlR;
          continue;
        }
      }
      // An independently observed lower arc may survive a straight
      // segment above it. Require a continuous tangent on both sides.
      const arc=name==='chinSide'&&ambiguous;
      // Even with an occluding neck silhouette, a lower skin crease
      // can be visible well inside it. It must turn inward on both
      // sides and darken outward into a non-flat field.
      const crease=arc&&vertical&&!points.jowlL&&[-1,1].every(side=>{
        const {u,v}=candidates[side<0?'chinSideL':'chinSideR'];
        const contrast=L(side*(u-4),v)-L(side*(u+3),v);
        return contrast>8&&contrast<45&&distance(side*(u+4),v,side*(u+12),v)>4;
      });
      const disconnected=arc&&!crease&&(vertical||!points.jowlL||['L','R'].some(s=>{
        const a=candidates['jowl'+s],b=candidates['chinSide'+s];
        const slope=(a.u-b.u)/(b.v-a.v);
        return slope<.25||slope>Math.max(a.slope,b.slope)+.45||
          continues(s==='L'?-1:1,b.u,b.v);
      }));
      if(blocked||(name==='chinSide'&&(disconnected||risk))){
        uncertain=true;
        delete points[name+'L'];delete points[name+'R'];
      }else if(arc){
        uncertain=true;
        for(const point of pair)point.confidence=Math.min(.45,point.confidence);
      }else if(risk||(name==='jowl'&&ambiguous)){
        ambiguous=uncertain=true;
        for(const point of pair)point.confidence=Math.min(.3,point.confidence);
      }
    }
    // With both cheeks and jaw obscured, ask for a manual chin before
    // previewing. A central shadow by itself is insufficient evidence.
    if(blocked&&!points.cheekL&&!points.jawL)delete points.chin;
    // At the base of a narrow neck a fixed vertical probe can straddle
    // the shoulder. Trace both edges a little higher. Accept only with
    // a consistent outer field and skin-like interior on both sides.
    // Never feed the measured widths back into facial observations.
    if(!blocked&&points.jawL&&!points.neckL&&floor+22<229){
      const level=floor+12;
      const edges=[-1,1].map(s=>{
        let best=null;
        for(const slope of [0,.25,.5,.75,1])for(let u=49;u<=108;u++){
          if(distance(s*(u+6),level,s*(u+15),level)>4)continue;
          const chroma=Math.hypot(val(s*(u-9),level,1)-val(s*44,y-16,1),val(s*(u-9),level,2)-val(s*44,y-16,2));
          if(!(chroma<30))continue;
          let score=Infinity;
          for(const j of [-8,-4,0,4,8]){
            const a=s*(u+slope*j),b=level+j;
            if(!(distance(a+5*s,b,s*(u+6),level)<5&&distance(a-6*s,b,s*(u-8),level)<30)){
              score=0;break;
            }
            score=Math.min(score,distance(a-3*s,b,a+3*s,b));
          }
          if(score>17&&(!best||score>best.score))best={u,score,slope};
        }
        return best;
      });
      const [a,b]=edges;
      if(a&&b&&Math.abs(a.u-b.u)<15&&Math.abs(a.slope-b.slope)<=.5){
        save('neckL',-a.u,level,.44);save('neckR',b.u,level,.44);
      }
    }
    // A cropped or uniformly coloured band just under the jaw cannot
    // distinguish a chin from the top edge of a collar. Preserve a weak
    // suggestion only if there is surrounding facial evidence.
    const u=from(chin).x;
    // A flat band crossing the whole chin at nearly constant height
    // provides no evidence for the menton itself. Test in eye units;
    // a weak shadow alone, or a narrow bright spot, is insufficient.
    for(const slope of [0,-.1,.1,-.2,.2]){
      for(let j=-7;j<=7;j+=2){
        const v=floor+j;
        let support=0;
        for(let k=-40;k<=40;k+=10){
          const x=u+k,y=v+k*slope;
          if(distance(x,y-3,x,y+3)>13&&distance(x,y+3,u,v+4)<4&&
             distance(x,y+3,x,y+8)<4)support++;
        }
        if(support>=8){
          delete points.chin;
          delete points.neckL;delete points.neckR;
          return 'collar';
        }
      }
    }
    if(!inside(map(u,floor+5)))delete points.chin;
    else {
      const changes=[-18,-9,0,9,18].map(j=>distance(u+j,floor-5,u+j,floor+6));
      const lower=median([-10,0,10].map(j=>L(u+j,floor+6)));
      if(!Number.isFinite(lower)||changes.filter(x=>x>7).length<3||lower<25||
         (!points.jawL&&!points.angleL)||median(changes)>92)
        chin.confidence=Math.min(chin.confidence,.43);
    }
    return uncertain;
  }
  window.FMPhotoContour=Object.freeze({marks:Object.freeze(marks),anchors:Object.freeze(anchors),refine,regions,fit,detect});
})();
