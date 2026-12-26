/* Offline joint registration on the native 92-control head. No photo data,
 * identity matching, DOM or persistent fitted geometry. */
(() => {
  'use strict';
  const rad = Math.PI / 180;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const unit = q => Number.isFinite(q) ? clamp(q, 0, 1) : 0;
  const slider = x => Math.round(x*100)/100;
  const mean = a => a.reduce((s,v) => s+v, 0) / Math.max(1,a.length);
  const median = a => a.slice().sort((x,y) => x-y)[Math.floor(a.length/2)];
  const kinds = Object.freeze([
    ['front','近正脸',0],
    ['left45','鼻尖朝画面左 · 斜侧',45], ['right45','鼻尖朝画面右 · 斜侧',-45],
    ['left90','鼻尖朝画面左 · 近侧面',90], ['right90','鼻尖朝画面右 · 近侧面',-90]
  ].map(([id,label,yaw]) => Object.freeze({id,label,yaw})));
  const sideMarks = Object.freeze([
    ['eye','近侧眼中心','靠镜头一侧内外眼角的中点，避开瞳孔。'],
    ['tip','鼻尖','鼻头最前端，避开鼻孔。'],
    ['chin','下巴底','下巴前端下方，刚往脖子转弯的地方。避开最凸处、颏下中段和颈影。'],
    ['ear','耳前','近侧耳孔前方的小突起，取耳屏前缘中点。'],
    ['base','鼻底','鼻小柱与上唇连接的转折。'],
    ['chinFront','颏前','下巴最向前突出的地方，在下巴底的上方。'],
    ['root','鼻根','两眼间鼻梁与额头交界的凹点。'],
    ['ala','近侧鼻翼','靠镜头一侧的鼻翼外缘，避开鼻孔。'],
    ['mouth','近侧嘴角','靠镜头一侧的上下唇交接尽头。'],
    ['upper','上唇上沿','唇红上边缘正中央，两个唇峰之间。'],
    ['seam','唇缝','闭口时唇缝中央，张口或遮挡时留空。'],
    ['lower','下唇下沿','唇红下边缘正中央，避开下方阴影。'],
    ['jaw','下颌转角','近侧耳垂下方，下颌后缘转向下巴的位置。'],
    ['submental','颏下','从下巴底到颏颈沟之间的轮廓中段，避开投影。'],
    ['neckFold','颏颈沟','颏下轮廓转入颈前的折弯，遮挡时留空。']
  ].map(([id,label,hint]) => Object.freeze({id,label,hint,required:false})));
  function landmarks(kind) {
    if (kind==='front') return window.FMPhotoFit?.landmarks || [];
    return kinds.some(k=>k.id===kind) ? sideMarks : [];
  }

  // Correspondences on the subdivided skin. The left/right suffix is the
  // screen side in the neutral front camera. At positive yaw X+ is nearer.
  const anchors = {
    innerL:265, innerR:1807, outerL:299, outerR:1841,
    alaL:53785, alaR:66137, mouthL:42234, mouthR:33222, chin:3069,
    cheekL:6940, cheekR:38062, jawL:49332, jawR:61684,
    tip:42444, upper:3104, lower:3080,
    root:32099, base:3106, chinFront:3075, submental:3162,
    earL:33865, earR:18787, cornerL:55518, cornerR:67862
  };
  const baseKeys = ['eyeSpacing','lidOpening','eyeTilt','noseBridge','noseWidth','noseTilt',
    'lipFullness','mouthWidth','mouthSmile','cheekFullness','jawWidth','chinLength'];
  let neutral;
  function asset() {
    const raw = window.FaceMakerModel, api = window.FMAnatomy, contour = window.FMPhotoContour;
    if (!raw || !api || !contour || raw.keys?.length!==12) return null;
    if (neutral?.raw===raw && neutral.api===api) return neutral;
    function decode(Type,s) {
      const bytes=atob(s), out=new Uint8Array(bytes.length);
      for (let i=0;i<out.length;i++) out[i]=bytes.charCodeAt(i);
      return new Type(out.buffer);
    }
    const mesh = {model:raw,base:decode(Float32Array,raw.position),indices:decode(Uint32Array,raw.triangles)};
    const keys = baseKeys.concat(api.create(mesh).keys.map(k=>k.id));
    if (mesh.base.length!==106746*3 || keys.length!==92 || new Set(keys).size!==92) return null;
    const morphs = raw.keys.map(k=>({ids:decode(Uint32Array,k.ids),delta:decode(Int16Array,k.delta)}));
    neutral = {raw,api,mesh,keys,morphs};
    return neutral;
  }

  // Re-evaluate the actual coupled anatomy and lip/lid contact at every
  // accepted iterate. One reusable vertex buffer is local to this solve.
  function evaluator({raw,api,mesh,morphs}) {
    const anatomy = api.create(mesh), p = new Float32Array(mesh.base.length);
    const contour = window.FMPhotoContour;
    const ids = {...anchors,...contour.anchors};
    function shape(values) {
      p.set(mesh.base);
      for (let i=0; i<morphs.length; i++) {
        if (!values[i]) continue;
        const {ids,delta} = morphs[i], w = Math.fround(values[i])/raw.scale;
        for (let j=0; j<ids.length; j++) {
          const k=3*ids[j];
          p[k]+=w*delta[3*j];
          p[k+1]+=w*delta[3*j+1];
          p[k+2]+=w*delta[3*j+2];
        }
      }
      anatomy.apply(p,values.slice(12),true);
      const xyz={};
      for (const [id,i] of Object.entries(ids)) xyz[id]=[p[3*i],p[3*i+1],p[3*i+2]];
      for (const s of ['L','R']) xyz['eye'+s]=xyz['inner'+s].map((x,j)=>(x+xyz['outer'+s][j])/2);
      contour.refine(xyz,p);
      return xyz;
    }
    // A front outline mark is a tangent, not a fixed vertex. Bind it near
    // the calibrated single-view projection before differentiating motion.
    function bindOutline(rows,base,camera) {
      const project=projector(camera);
      const cut=rows.filter(r=>/^(cheek|angle|jaw|jowl|chinSide|neck)[LR]$/.test(r.id));
      if (!cut.length) return;
      const {indices,base:rest,model}=mesh;
      const visited=new Uint8Array(p.length/3);
      for (let j=0; j<model.materials[0].count; j++) {
        const i=indices[j], k=3*i;
        if (visited[i]) continue;
        visited[i]=1;
        if (Math.abs(rest[k])<12 || rest[k+2]>12 || rest[k+2]<-151 || rest[k+1]>120) continue;
        const u=project([p[k],p[k+1],p[k+2]]);
        for (const r of cut) {
          if ((rest[k+1]>60)!==r.id.startsWith('neck')) continue;
          const d=(u.x-r.x)**2+(u.y-r.y)**2;
          if (d<(r.best??Infinity)) {r.best=d; ids[r.id]=i;}
        }
      }
      for (const {id} of cut) {
        const k=3*ids[id];
        base[id]=[p[k],p[k+1],p[k+2]];
      }
    }
    return {shape,bindOutline};
  }

  // Camera coordinates: translation in image pixels, log(px/mm), yaw,
  // pitch, roll in radians and optional inverse subject distance in 1/mm.
  function projector([x,y,logScale,yaw,pitch,roll,inv=0]) {
    const a=Math.cos(yaw), b=Math.sin(yaw), c=Math.cos(pitch), d=Math.sin(pitch);
    const e=Math.cos(roll), f=Math.sin(roll), k=Math.exp(logScale);
    return ([X,Y,Z]) => {
      const depth=b*X-a*Y, u=a*X+b*Y, v=d*depth-c*Z;
      const s=k/(1-inv*(c*depth+d*Z));
      return {x:x+s*(e*u-f*v),y:y+s*(e*v+f*u)};
    };
  }
  function pose([x,y,logScale,yaw,pitch,roll,inv=0]) {
    return {x,y,scale:Math.exp(logScale),yaw:yaw/rad,pitch:pitch/rad,roll:roll/rad,inverseDistance:inv};
  }
  function sideKey(id,sign) {
    if (!['eye','ear','ala','mouth','jaw'].includes(id)) return id;
    return (id==='jaw'?'corner':id)+(sign>0?'R':'L');
  }
  function viewInfo(v) {
    return {id:typeof v?.id==='string'||Number.isFinite(v?.id)?v.id:null,
      kind:typeof v?.kind==='string'?v.kind:'', used:false, reason:'', warnings:[],
      confidence:0, camera:null, projected:{}, reviewIds:[], pointIds:[]};
  }
  function reject(info,message) {
    info.reason=message;
    info.used=false;
    return null;
  }
  function read(view,info) {
    const kind=kinds.find(k=>k.id===info.kind);
    if (!kind) return reject(info,'请按画面中鼻尖的朝向选择正面、斜侧或近侧面。');
    const {width,height,points}=view;
    if (![width,height].every(n=>Number.isFinite(n)&&n>0&&n<1e7))
      return reject(info,'请核对正向原图的宽高和坐标尺度。');
    const quality=unit(view.confidence===undefined?1:view.confidence);
    if (quality<.2) return reject(info,'本图把握过低，请换清晰帧或手动复核。');
    const clean={}, rows=[], sign=Math.sign(kind.yaw);
    for (const {id,label,required} of landmarks(kind.id)) {
      const p=points?.[id];
      if (p==null || p.visible===false || p.occluded===true) continue;
      const auto=p.manual===false;
      const q=unit(p.confidence===undefined ? (auto ? .5 : 1) : p.confidence);
      if (!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.x<0||p.y<0||p.x>=width||p.y>=height||q<.2) {
        info.reviewIds.push(id);
        if (required) return reject(info,'请在正面图内重新标出'+label+'。');
        info.warnings.push(label+'超出画面或把握过低，已忽略。');
        continue;
      }
      clean[id]={x:p.x,y:p.y,manual:p.manual,confidence:q};
      if (required && q<.38) return reject(info,'正面'+label+'把握不足，请手动定位。');
      rows.push({id,key:sign?sideKey(id,sign):id,label,x:p.x,y:p.y,q:q*(auto ? .83 : 1)});
    }
    info.pointIds=rows.map(r=>r.id);
    return {info,rows,clean,quality,sign,nominal:Math.abs(kind.yaw)};
  }

  // Robust similarity seed for each trial orientation. A small grid avoids
  // the yaw/pitch ambiguity of a single initial guess on a near profile.
  function seed(view,xyz) {
    const {rows,sign,nominal}=view;
    let best=null;
    for (const degrees of [12,25,35,45,55,65,76,87,96,107]) for (const tilt of [-12,0,12]) {
      const yaw=sign*degrees*rad, pitch=tilt*rad;
      const fn=projector([0,0,0,yaw,pitch,0]);
      const uv=rows.map(r=>fn(xyz[r.key]));
      const weights=rows.map(r=>r.weight);
      for (let step=0; step<3; step++) {
        let sum=0,x=0,y=0,u=0,v=0;
        for (let i=0;i<rows.length;i++) {
          const w=weights[i];
          sum+=w;
          x+=w*rows[i].x; y+=w*rows[i].y;
          u+=w*uv[i].x; v+=w*uv[i].y;
        }
        x/=sum; y/=sum; u/=sum; v/=sum;
        let dot=0,cross=0,norm=0;
        for (let i=0;i<rows.length;i++) {
          const w=weights[i], a=uv[i].x-u, b=uv[i].y-v;
          dot+=w*(a*(rows[i].x-x)+b*(rows[i].y-y));
          cross+=w*(a*(rows[i].y-y)-b*(rows[i].x-x));
          norm+=w*(a*a+b*b);
        }
        const a=dot/norm,b=cross/norm,scale=Math.hypot(a,b),roll=Math.atan2(b,a);
        if (!(scale>.01)||Math.abs(roll)>58*rad) break;
        const tx=x-a*u+b*v,ty=y-b*u-a*v;
        let score=0;
        for (let i=0;i<rows.length;i++) {
          const p=uv[i],r=rows[i];
          const d2=((tx+a*p.x-b*p.y-r.x)**2+(ty+b*p.x+a*p.y-r.y)**2)/(scale*scale);
          score+=r.weight*Math.log1p(d2/25);
          weights[i]=r.weight/(1+d2/25);
        }
        score+=((degrees-nominal)/60)**2+(tilt/40)**2;
        if (!best||score<best.score) best={score,t:[tx,ty,Math.log(scale),yaw,pitch,roll,0]};
      }
    }
    return best?.t;
  }

  // Damped positive-definite normal equations, using a dense Cholesky
  // factorization. At most four supplemental cameras and one shape vector.
  function increment(columns,residual,weight,damping) {
    const n=columns.length, L=Array.from({length:n},()=>new Float64Array(n));
    const b=new Float64Array(n);
    for (let i=0;i<n;i++) {
      const a=columns[i];
      for (let k=0;k<a.length;k++) b[i]-=a[k]*weight[k]*residual[k];
      for (let j=0;j<=i;j++) {
        const c=columns[j];
        let s=0;
        for (let k=0;k<a.length;k++) s+=a[k]*weight[k]*c[k];
        if (i===j) s+=damping*(s+.000001);
        for (let k=0;k<j;k++) s-=L[i][k]*L[j][k];
        L[i][j]=i===j?Math.sqrt(Math.max(1e-16,s)):s/L[j][j];
      }
      for (let j=0;j<i;j++) b[i]-=L[i][j]*b[j];
      b[i]/=L[i][i];
    }
    for (let i=n-1;i>=0;i--) {
      for (let j=i+1;j<n;j++) b[i]-=L[j][i]*b[j];
      b[i]/=L[i][i];
    }
    return b;
  }

  // All cameras see the same native mesh. Rows are measured in each view's
  // own approximate mm. Robust weights are per point (both coordinates).
  function solve(views,base,shape,params,iterations) {
    const prior=[],lo=[],hi=[],step=[],start=[];
    function add(value,min,max,delta,target=value,weight=0) {
      start.push(value); lo.push(min); hi.push(max); step.push(delta); prior.push({target,weight});
    }
    for (const {index,limit,penalty} of params)
      add(base[index],Math.max(-1,base[index]-limit),Math.min(1,base[index]+limit),base[index]>.97?-.02:.02,base[index],penalty);
    for (const v of views) {
      if (!v.sign) continue;
      v.offset=start.length;
      const [tx,ty,s,yaw,pitch,roll,inv]=v.t;
      add(tx,tx-45*v.scale,tx+45*v.scale,.01*v.scale);
      add(ty,ty-45*v.scale,ty+45*v.scale,.01*v.scale);
      add(s,s-.32,s+.32,.0001);
      // Registration searches outside the declared angle to detect a bad
      // label. Only after validation may the joint step use bounded motion.
      const range=params.length ? (v.nominal===45 ? [22,66] : [66,106]) : [0,113];
      const angles=range.map(d=>v.sign*d*rad);
      add(yaw,Math.min(...angles),Math.max(...angles),.0001,
        v.sign*v.nominal*rad,v.posePrior);
      const tilt=(params.length ? 25 : 33)*rad, lean=(params.length ? 38 : 55)*rad;
      add(pitch,-tilt,tilt,.0001,0,v.posePrior*1.5);
      add(roll,-lean,lean,.0001,0,v.posePrior*.25);
      if (v.perspective) add(inv,0,.002,.000001,0,2e6);
    }
    function values(state) {
      const out=base.slice();
      for (let i=0;i<params.length;i++) out[params[i].index]=state[i];
      return out;
    }
    const camera=(v,t)=>v.sign?t.slice(v.offset,v.offset+(v.perspective?7:6)):v.t;
    function evaluate(state,xyz,weights=false) {
      const error=[],weight=[];
      let cost=0;
      for (const v of views) {
        const project=projector(camera(v,state)), c2=v.sign?19:36;
        for (const r of v.rows) {
          const p=project(xyz[r.key]);
          const dx=(p.x-r.x)/v.scale, dy=(p.y-r.y)/v.scale;
          error.push(dx,dy);
          if (!weights) continue;
          const z=(dx*dx+dy*dy)/c2;
          const w=r.weight*v.strength;
          cost+=w*c2*Math.log1p(z);
          weight.push(w/(1+z),w/(1+z));
        }
      }
      for (let j=0;j<state.length;j++) {
        const d=state[j]-prior[j].target;
        error.push(d);
        if (weights) {weight.push(prior[j].weight);cost+=prior[j].weight*d*d;}
      }
      return {error,weight,cost};
    }
    let state=start, xyz=shape(values(state)), last=evaluate(state,xyz,true);
    let lambda=.002;
    for (let it=0; it<iterations; it++) {
      const columns=state.map((x,i)=>{
        const trial=state.slice(), h=i<params.length && x>.97?-.02:step[i];
        trial[i]+=h;
        const e=evaluate(trial,i<params.length?shape(values(trial)):xyz).error;
        for (let j=0;j<e.length;j++) e[j]=(e[j]-last.error[j])/h;
        return e;
      });
      let gain=0;
      for (let k=0;k<4 && !gain;k++) {
        const d=increment(columns,last.error,last.weight,lambda);
        const next=state.map((x,i)=>clamp(x+d[i],lo[i],hi[i]));
        const candidate=shape(values(next)), fit=evaluate(next,candidate,true);
        if (fit.cost<last.cost) {
          gain=last.cost-fit.cost;
          state=next; xyz=candidate; last=fit;
          lambda=Math.max(.0001,lambda*.4);
        } else lambda*=8;
      }
      if (gain<.0002) break;
    }
    for (const v of views) if (v.sign) v.t=camera(v,state);
    return {xyz,values:values(state)};
  }

  function measure(v,xyz) {
    const project=projector(v.t), scale=Math.exp(v.t[2]);
    const out=v.info;
    out.camera=pose(v.t);
    out.projected={};
    const residuals=v.rows.map(r=>{
      const u=project(xyz[r.key]);
      out.projected[r.id]=u;
      r.dx=(u.x-r.x)/scale;
      r.dy=(u.y-r.y)/scale;
      r.distance=Math.hypot(r.dx,r.dy);
      return r.distance;
    });
    out.medianError=median(residuals)*scale;
    return median(residuals);
  }
  function covers(rows) {
    const ids=new Set(rows.map(r=>r.id));
    const any=(...keys)=>keys.some(k=>ids.has(k));
    return ids.size>=6 && any('eye','root','ear') && any('tip','base','ala') &&
      any('chin','chinFront') && any('eye','ear','ala','mouth','jaw');
  }
  function prepare(v,xyz) {
    const {info,rows,clean:p,nominal,sign}=v;
    const near=rows.filter(r=>r.q>=.28 && /^(eye|ear|ala|mouth|jaw)$/.test(r.id));
    const reliable=rows.filter(r=>r.q>=.28);
    if (!covers(reliable))
      return reject(info,'请补到六个清晰点，覆盖眼或鼻根、鼻部和下巴，并标出近侧眼、耳前或嘴角。遮挡处留空。');
    for (const r of rows) {
      const w=({ear:1.12,eye:1.2,jaw:.56,root:.9,tip:1.22,chinFront:.95,chin:1,
        upper:.48,lower:.48,seam:.32,mouth:.62,submental:.84,neckFold:.76})[r.id]??.85;
      r.weight=w*r.q;
    }
    v.perspective=!!(p.ear && p.eye && reliable.length>=10 && near.length>=3);
    v.posePrior=near.length>=3?9:23;
    v.strength=1;
    v.t=seed(v,xyz);
    const direction='请检查鼻尖朝向、近侧眼和耳前位置，按画面左右重新选角度，核对镜像。';
    if (!v.t) return reject(info,direction);
    v.scale=Math.exp(v.t[2]);
    solve([v],[],()=>xyz,[],7);
    const err=measure(v,xyz), c=info.camera;
    v.scale=c.scale;
    const yaw=c.yaw*sign;
    if (!(c.scale>=.3)) return reject(info,'脸部过小，请换清晰近照或更高分辨率的帧。');
    if (yaw<22 || (nominal===45?yaw>66:yaw<66||yaw>106) ||
        Math.abs(c.pitch)>25 || Math.abs(c.roll)>38)
      return reject(info,'估计转角或头倾与所选视角不符。'+direction);
    const bad=rows.filter(r=>r.distance>10);
    const good=rows.filter(r=>r.distance<=8 && r.q>=.28);
    if (err>5.8 || bad.length>rows.length*.23 || !covers(good) || !near.some(r=>r.distance<7))
      return reject(info,'轮廓或五官位置矛盾。'+direction+'请换表情自然、非广角的清晰图。');
    for (const r of bad) {
      info.reviewIds.push(r.id);
      info.warnings.push(r.label+'偏离较大，已忽略，请核对位置、遮挡或表情。');
    }
    v.rows=rows.filter(r=>r.distance<=10);
    info.pointIds=v.rows.map(r=>r.id);
    const coverage=Math.min(1,.49+.045*(good.length-6)+.046*near.length+(p.ear ? .08 : 0));
    const poseScore=Math.exp(-((yaw-nominal)**2/1400+(c.pitch/42)**2+(c.roll/55)**2));
    const q=v.quality*mean(good.map(r=>r.q))*coverage*poseScore*Math.exp(-((err/6)**2))*(1-bad.length/rows.length);
    if (q<.16) return reject(info,'姿态或有效标记把握不足，请补清晰的近侧点、耳前和鼻底，或换帧。');
    if (!p.ear || near.length<2) info.warnings.push('缺少侧向参照，转角和深度较难分开。可补耳前或近侧眼。');
    if (c.inverseDistance>.0016) info.warnings.push('透视变化较强，请复查耳前和鼻尖，尽量避免近距离广角。');
    info.confidence=q;
    v.strength=q;
    return v;
  }

  // Compare geometry after translation, in-plane rotation and scale. A
  // reflected copy does not supply an independent opposite-side measurement.
  function repeated(a,b) {
    const sign=a.sign*b.sign;
    if (Math.abs(Math.abs(a.t[3])-Math.abs(b.t[3]))>7*rad) return false;
    const same=a.rows.filter(r=>b.info.pointIds.includes(r.id));
    if (same.length<6) return false;
    const ax=mean(same.map(r=>r.x)),ay=mean(same.map(r=>r.y));
    const bx=mean(same.map(r=>b.clean[r.id].x)),by=mean(same.map(r=>b.clean[r.id].y));
    let dot=0,cross=0,norm=0;
    for (const r of same) {
      const u=r.x-ax,v=r.y-ay,x=sign*(b.clean[r.id].x-bx),y=b.clean[r.id].y-by;
      dot+=u*x+v*y; cross+=u*y-v*x; norm+=u*u+v*v;
    }
    const e=dot/norm,f=cross/norm;
    return mean(same.map(r=>Math.hypot(e*(r.x-ax)-f*(r.y-ay)-sign*(b.clean[r.id].x-bx),
      f*(r.x-ax)+e*(r.y-ay)-(b.clean[r.id].y-by)))) / b.scale < (sign<0 ? .018 : 1.2);
  }
  function evidence(views) {
    return {
      usedViews:views.filter(v=>v.used).length,
      sideViews:views.filter(v=>v.used&&v.kind!=='front').length,
      usedPoints:views.reduce((s,v)=>s+(v.used?v.pointIds.length:0),0),
      skippedViews:views.filter(v=>!v.used).length
    };
  }
  // Opposite residuals at independent views after pose registration are
  // evidence against moving the shared vertex. Suppress the conflicting
  // measurement, never infer a hidden feature from a second person's face.
  function reconcile(sides) {
    const fixed=new Set();
    for (const {id,label} of sideMarks) {
      if (!/^(tip|chinFront|submental|neckFold|root|upper|lower|base|seam)$/.test(id)) continue;
      const group=[];
      for (const v of sides) {
        const r=v.rows.find(row=>row.id===id);
        if (!r || r.q<.45) continue;
        const u=Math.cos(v.t[5]),w=Math.sin(v.t[5]);
        const z=id==='submental'?w*r.dx-u*r.dy:(u*r.dx+w*r.dy)*v.sign;
        group.push({v,r,z});
      }
      if (group.length<2) continue;
      const hi=Math.max(...group.map(a=>a.z)), lo=Math.min(...group.map(a=>a.z));
      if (hi>1.7 && lo< -1.7 && hi-lo>5.2) {
        const center=median(group.map(a=>a.z));
        for (const {v,r,z} of group) {
          if (group.length>2 && Math.abs(z-center)<3) continue;
          r.weight=0;
          v.info.reviewIds.push(id);
          v.info.warnings.push(label+'在多图中相互矛盾，已忽略该点，请核对位置或换图。');
        }
        if (group.length===2) fixed.add(id);
      }
    }
    return fixed;
  }
  function controls(keys,sides,fixed) {
    const active=[];
    function add(id,marks,penalty,bound=1) {
      let total=0;
      for (const v of sides) {
        const q=Math.max(0,...v.rows.filter(r=>marks.includes(r.id)&&r.weight>0&&!fixed.has(r.id)).map(r=>r.q));
        total+=q*v.strength*(.45+.55*Math.abs(Math.sin(v.t[3])));
      }
      if (total<.12) return;
      const limit=bound*Math.min(1,.12+total);
      const index=keys.indexOf(id);
      if (index>=0) active.push({index,limit,penalty:penalty/Math.min(1,total+.12)});
    }
    add('tipProjection',['tip'],1.35);
    add('radixDepth',['root'],3.5,.75);
    add('chinDepth',['chin','chinFront'],2.6);
    add('submentalFullness',['submental','neckFold'],3.5);
    add('neckCrease',['neckFold'],3.6);
    add('alaProjection',['ala'],4,.65);
    add('mouthProjection',['upper','lower','seam','mouth'],6,.65);
    add('upperLipDepth',['upper'],5,.6);
    add('lowerLipDepth',['lower'],5,.6);
    add('gonionDepth',['jaw'],6,.72);
    add('gonionHeight',['jaw'],10,.58);
    add('gonionWidth',['jaw'],10,.48);
    return active;
  }

  // Optional one-entry cache scoped to the caller's open calibration panel.
  // Never reuse a front fit across changed values, positions or confidence.
  // Store no image, frame, user object, display name or source path.
  function createSession() {
    let entry=null;
    function baseline(points,current) {
      const model=asset();
      if (!model || typeof structuredClone!=='function') return window.FMPhotoFit.fit(points,current);
      const array=Array.isArray(current)||ArrayBuffer.isView(current);
      const key=model.keys.map((id,i)=>current?.[array?i:id]??0);
      if (!key.every(Number.isFinite)) return window.FMPhotoFit.fit(points,current);
      for (const [id,p] of Object.entries(points))
        key.push(id,p.x,p.y,p.confidence,p.manual===true?1:p.manual===false?-1:0);
      if (entry && entry.model===model && entry.api===window.FMPhotoFit &&
          entry.key.length===key.length && key.every((n,i)=>Object.is(n,entry.key[i])))
        return structuredClone(entry.single);
      entry=null;
      const single=window.FMPhotoFit.fit(points,current);
      if (single.ok) entry={key,model,api:window.FMPhotoFit,single:structuredClone(single)};
      return single;
    }
    return Object.freeze({fit:(input,current)=>run(input,current,baseline),clear(){entry=null;}});
  }
  function run(input,current={},baseline) {
    const valid=Array.isArray(input)&&input.length>0&&input.length<=16;
    const views=valid?Array.from(input,viewInfo):[];
    function result(mode,message,warnings=[],data={}) {
      return {ok:mode!=='failed',mode,message,confidence:0,views,evidence:evidence(views),
        warnings:[...new Set([...warnings,...views.flatMap(v=>{
          const prefix=(kinds.find(k=>k.id===v.kind)?.label||'视图')+' · ';
          return v.warnings.concat(v.reason?[v.reason]:[]).map(s=>prefix+s);
        })])],...data};
    }
    if (!valid) return result('failed','请提供一张近正脸与不同角度的附图，每次最多 16 张候选。');
    const frontIndex=views.findIndex(v=>v.kind==='front');
    if (frontIndex<0 || views.filter(v=>v.kind==='front').length!==1)
      return result('failed','请指定唯一一张清晰的近正脸作为基准。');
    const fi=views[frontIndex];
    if (!window.FMPhotoFit?.fit || !window.FMPhotoContour)
      return result('failed','单照拟合与轮廓模块未就绪，请检查工作台文件。');
    const front=read(input[frontIndex],fi);
    if (!front) return result('failed',fi.reason);
    // The single-view API alone decides whether the reference is frontal.
    const single=baseline ? baseline(front.clean,current) : window.FMPhotoFit.fit(front.clean,current);
    if (!single.ok) {
      reject(fi,single.message);
      return result('failed',single.message);
    }
    // A projection may exist for every model landmark. Only measurements
    // retained by the front calibration can constrain the joint solve.
    const omitted=new Set(single.omitted||[]);
    if (omitted.size) {
      if (landmarks('front').some(m=>omitted.has(m.id)&&front.clean[m.id]&&
          (m.required||front.clean[m.id].manual!==false))) {
        reject(fi,'正面拟合跳过了必填点或手动标记，请重新校对。');
        return result('failed',fi.reason);
      }
      fi.omitted=fi.pointIds.filter(id=>omitted.has(id));
      front.rows=front.rows.filter(r=>!omitted.has(r.id));
      fi.pointIds=front.rows.map(r=>r.id);
    }
    const c=single.pose;
    Object.assign(fi,{used:true,confidence:single.confidence*front.quality,camera:{...c,inverseDistance:0},
      projected:Object.fromEntries(fi.pointIds.map(id=>[id,single.projected[id]])),
      reviewIds:fi.reviewIds.concat(single.reviewIds).filter(id=>!omitted.has(id))});
    function fallback(message) {
      for (const v of views) if (v!==fi && !v.reason) reject(v,message);
      const values=single.values.map(slider);
      const params=Object.fromEntries(Object.keys(single.params).map((k,i)=>[k,values[i]]));
      return result('front',message,single.warnings,{values,params,confidence:fi.confidence});
    }
    const extra=views.map((v,i)=>i===frontIndex?null:read(input[i],v)).filter(Boolean);
    if (!extra.length) return fallback('已保留正面拟合。请另加一张清晰斜侧或近侧面。');
    const model=asset();
    if (!model || single.values.length!==92) return fallback('形态模块不匹配，已保留正面拟合。');
    const {shape,bindOutline}=evaluator(model);
    const base=single.values, ref=shape(base);
    const ordered=extra.map(v=>prepare(v,ref)).filter(Boolean).sort((a,b)=>b.strength-a.strength);
    const sides=[];
    for (const v of ordered) {
      if (sides.some(s=>repeated(v,s)))
        reject(v.info,'疑似重复或镜像帧，未重复计权。请选不同角度。');
      else if (sides.some(s=>s.info.kind===v.info.kind))
        reject(v.info,'同角度已采用把握更高的图，请改选其他视角。');
      else sides.push(v);
    }
    if (!sides.length) return fallback('附图没有提供足够的独立证据，已保留正面拟合。');
    const fixed=reconcile(sides);
    if (fixed.size>=3 || sides.some(v=>!covers(v.rows.filter(r=>r.q>=.28&&r.weight>0))))
      return fallback('多图证据相互矛盾，已保留正面拟合。请核对标记、表情和镜像。');
    // Near profile, horizontal motion directly measures anterior depth.
    // Off-axis views mix a depth change with facial width and small yaw
    // errors. Prefer a well-supported profile where available, retaining
    // oblique observations and a full-weight oblique-only path.
    const profile=Math.max(0,...sides.filter(v=>v.nominal===90).map(v=>v.strength));
    for (const v of sides) {
      if (v.nominal===45 && profile>0) {
        const factor=1-profile*(1-Math.sin(v.t[3])**4);
        v.strength*=factor;
        v.posePrior*=factor;
      }
      v.info.weight=v.strength;
    }
    const active=controls(model.keys,sides,fixed);
    if (!active.length) return fallback('深度证据偏弱，已保留正面拟合。请补清晰的鼻尖、颏前或颏下轮廓。');

    // Preserve front projection displacements relative to the approved
    // baseline. Its camera remains fixed, so pose cannot hide new drift.
    front.t=[c.x,c.y,Math.log(c.scale),c.yaw*rad,c.pitch*rad,c.roll*rad];
    front.scale=c.scale;
    front.strength=3.2;
    for (const r of front.rows) Object.assign(r,single.projected[r.id]);
    bindOutline(front.rows,ref,front.t);
    const frontProject=projector(front.t);
    for (const r of front.rows) {
      Object.assign(r,frontProject(ref[r.id]));
      r.weight=Math.max(.6,r.q);
    }
    const joint=solve([front,...sides],base,shape,active,6);
    // Version 4 validates every slider against its 0.01 step. Reproject
    // the exact reopenable state rather than the continuous minimizer.
    joint.values=joint.values.map(slider);
    joint.xyz=shape(joint.values);
    const shift=front.rows.map(r=>{
      const u=frontProject(joint.xyz[r.id]);
      return {id:r.id,x:u.x-r.x,y:u.y-r.y};
    });
    const drift=shift.map(r=>Math.hypot(r.x,r.y)/front.scale);
    const rms=Math.sqrt(mean(drift.map(d=>d*d)));
    if (!(rms<=.9 && Math.max(...drift)<=2.4) || !joint.values.every(x=>Number.isFinite(x)&&Math.abs(x)<=1))
      return fallback('联合结果会明显改变正面，请检查标记、拍摄距离或表情。已保留正面拟合。');
    fi.projected={};
    for (const r of shift) {
      const u=single.projected[r.id];
      fi.projected[r.id]={x:u.x+r.x,y:u.y+r.y};
    }
    for (const v of sides) {
      const out=v.info;
      measure(v,joint.xyz);
      out.used=true;
      out.pointIds=v.rows.filter(r=>r.weight>0).map(r=>r.id);
      for (const r of v.rows) if (r.weight && r.distance>4.5) {
        out.reviewIds.push(r.id);
        out.warnings.push('请复核'+r.label+'与投影的位置。');
      }
    }
    const warnings=single.warnings.filter(s=>!s.includes('单张正面照'));
    if (sides.every(v=>v.nominal===45)) warnings.push('仅有斜侧参照，建议增加清晰近侧面核对深度。');
    if (!sides.some(v=>v.info.pointIds.includes('submental')&&v.info.pointIds.includes('neckFold')))
      warnings.push('颏下及颈前转折证据不足，建议在近侧面补齐可见点。');
    const saturated=active.filter(k=>Math.abs(joint.values[k.index])>.99).map(k=>model.keys[k.index]);
    if (saturated.length) warnings.push('部分形态已到调节边界，请复核投影。');
    const confidence=Math.min(.94,.48*fi.confidence+.52*mean(sides.map(v=>v.info.confidence)));
    const params=Object.fromEntries(model.keys.map((k,i)=>[k,joint.values[i]]));
    const out=result('joint','已联合正面与 '+sides.length+' 张附图，请逐图核对投影与轮廓。',warnings,
      {confidence,values:joint.values,params,saturated});
    out.evidence.frontDriftPixels=rms*front.scale;
    out.evidence.controls=active.map(k=>model.keys[k.index]);
    return out;
  }
  function fit(input,current) {return run(input,current);}
  window.FMMultiViewFit=Object.freeze({kinds,landmarks,fit,createSession});
})();
