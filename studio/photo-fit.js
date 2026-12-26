/* Offline single-view fitting, no DOM, storage or image retention. Pixel coordinates
 * start at the upright image's top left. L/R always mean screen left/right. */
(() => {
  'use strict';
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const unit = x => clamp(x, 0, 1);
  const rad = Math.PI / 180;
  const contour=window.FMPhotoContour;
  const landmarks = [];
  function mark(id, label, hint, required = false) {
    landmarks.push(Object.freeze({id, label, hint, required}));
  }
  function pair(id, label, hint, required) {
    mark(id+'L', '左'+label, hint, required);
    mark(id+'R', '右'+label, hint, required);
  }
  pair('eye','眼中心','内外眼角的中点，视线偏移时也按眼角定位。',true);
  pair('ala','鼻翼','鼻翼最外缘，避开鼻孔和投影。',true);
  pair('mouth','嘴角','上下唇交接的尽头，避开笑纹。',true);
  mark('chin','下巴底','下巴前端下方，刚往脖子转弯的地方。避开最凸处、颏下中段和颈影。',true);
  pair('cheek','颧颊','在眼下至鼻翼之间取脸颊最宽的外缘，不含耳朵和头发。');
  pair('jaw','下颌','在嘴角稍下方取下颌外缘，约向下巴走六分之一高度，避开脖子。');
  pair('inner','内眼角','眼裂靠近鼻梁的尖端。');
  pair('outer','外眼角','眼裂靠近太阳穴的尖端。');
  mark('tip','鼻尖','鼻头最向前凸出的位置，避开鼻孔。');
  mark('upper','上唇上沿','唇红上边缘正中央，两个唇峰之间。');
  mark('lower','下唇下沿','唇红下边缘正中央，避开唇下阴影。');
  if (contour) landmarks.push(...contour.marks);
  Object.freeze(landmarks);
  const required = landmarks.filter(f => f.required);
  const fail = message => ({ok:false, confidence:0, warnings:[message], message});

  // Subdivision vertices on the lid commissures, lateral alae, vermilion
  // commissures/borders, menton, malar arch, mandibular margin and pronasale.
  // Eye centres are midpoints of the two canthi, independent of pupil motion.
  const anchors = {
    innerL:265, innerR:1807, outerL:299, outerR:1841,
    alaL:53785, alaR:66137, mouthL:42234, mouthR:33222, chin:3069,
    cheekL:6940, cheekR:38062, jawL:49332, jawR:61684,
    tip:42444, upper:3104, lower:3080,...contour?.anchors
  };
  const baseIds = ['eyeSpacing','lidOpening','eyeTilt','noseBridge','noseWidth','noseTilt',
    'lipFullness','mouthWidth','mouthSmile','cheekFullness','jawWidth','chinLength'];
  let model;
  function loadModel() {
    const raw = window.FaceMakerModel;
    if (model && model.raw === raw) return model;
    if (!raw || !window.FMAnatomy || raw.keys?.length !== 12) return null;
    function decode(Type, data) {
      const s = atob(data), bytes = new Uint8Array(s.length);
      for (let i=0; i<s.length; i++) bytes[i] = s.charCodeAt(i);
      return new Type(bytes.buffer);
    }
    const base = decode(Float32Array, raw.position);
    const indices = decode(Uint32Array, raw.triangles);
    const mesh = {base,indices,model:raw};
    const keys = baseIds.concat(window.FMAnatomy.create(mesh).keys.map(k => k.id));
    const morphs = raw.keys.map(k => ({
      ids:decode(Uint32Array,k.ids), delta:decode(Int16Array,k.delta)
    }));
    if (base.length !== 106746*3 || keys.length < 78 || new Set(keys).size!==keys.length) return null;

    // Evaluate the same 12 sparse morphs, coupled controls and contact
    // correction as the viewer. The only persistent data is the neutral asset.
    function shape(values, vertices, anatomy) {
      vertices.set(base);
      for (let k=0; k<morphs.length; k++) {
        if (!values[k]) continue;
        const {ids,delta} = morphs[k], w = Math.fround(values[k])/raw.scale;
        for (let i=0; i<ids.length; i++) {
          const j = ids[i]*3;
          vertices[j] += w*delta[i*3];
          vertices[j+1] += w*delta[i*3+1];
          vertices[j+2] += w*delta[i*3+2];
        }
      }
      anatomy.apply(vertices,values.slice(12),true);
      const xyz = {};
      for (const [id,k] of Object.entries(anchors)) {
        xyz[id] = [vertices[3*k],vertices[3*k+1],vertices[3*k+2]];
      }
      for (const side of ['L','R']) {
        xyz['eye'+side] = xyz['inner'+side].map((v,j)=>(v+xyz['outer'+side][j])/2);
      }
      contour?.refine(xyz,vertices);
      return xyz;
    }
    model = {raw,keys,shape,mesh};
    return model;
  }

  // Weak perspective in viewer axes. Positive yaw turns toward screen left,
  // pitch looks down, roll is clockwise. Scale in pixels per model mm.
  function project(xyz, camera) {
    const [tx,ty,logScale,yaw,pitch,roll] = camera;
    const a=Math.cos(yaw), b=Math.sin(yaw), c=Math.cos(pitch), d=Math.sin(pitch);
    const scale=Math.exp(logScale), e=scale*Math.cos(roll), f=scale*Math.sin(roll);
    const result = {};
    for (const [id,[x,y,z]] of Object.entries(xyz)) {
      const u=a*x+b*y, v=d*(b*x-a*y)-c*z;
      result[id] = {x:tx+e*u-f*v, y:ty+f*u+e*v};
    }
    return result;
  }

  function validate(points) {
    if (!points || typeof points !== 'object') return fail('请先在照片上标出双眼、鼻翼、嘴角和下巴底。');
    const rows = [];
    for (const {id,label,required} of landmarks) {
      const p=points[id];
      if (p == null && !required) continue;
      if (!p || ![p.x,p.y].every(v=>Number.isFinite(v) && v>=0 && v<1e7))
        return fail('请在照片上标出'+label+'。');
      const auto = p.manual === false || (p.manual !== true && p.confidence != null && p.confidence !== 1);
      const q = !auto ? 1 : Number.isFinite(p.confidence) ? unit(p.confidence) : 0;
      if (q < .38 && required) return fail(label+'把握不足，请手动定位。');
      if (q >= .20) rows.push({id,label,q,auto,x:p.x,y:p.y});
    }
    const a=points.eyeL, b=points.eyeR, dx=b.x-a.x, dy=b.y-a.y;
    const distance=Math.hypot(dx,dy), roll=Math.atan2(dy,dx);
    if (distance<18 || Math.abs(roll)>35*rad) return fail('双眼过近、左右相反或头太斜，请按画面左右校准或换近正脸。');
    const x0=(a.x+b.x)/2, y0=(a.y+b.y)/2, pixel=distance/65;
    const local={};
    for (const r of rows) {
      r.x=(r.x-x0)/pixel;
      r.y=(r.y-y0)/pixel;
      local[r.id]={x:(dx*r.x+dy*r.y)/distance, y:(dx*r.y-dy*r.x)/distance};
    }
    const within=(v,lo,hi)=>v>=lo && v<=hi;
    const {chin,alaL,alaR,mouthL,mouthR}=local;
    const nose=(alaL.y+alaR.y)/2, mouth=(mouthL.y+mouthR.y)/2;
    if (!within(alaR.x-alaL.x,17,63) || !within(nose,20,69) || Math.abs(alaR.y-alaL.y)>15 ||
        !within(mouthR.x-mouthL.x,25,86) || !within(mouth-nose,9,56) || Math.abs(mouthR.y-mouthL.y)>23 ||
        !within(chin.y-mouth,17,76) || !within(chin.y,78,166))
      return fail('五官比例或顺序异常，请依画面左右复核双眼、鼻翼、嘴角和下巴底。');
    if (Math.abs(alaR.x+alaL.x)>39 || Math.abs(mouthR.x+mouthL.x)>40 || Math.abs(chin.x)>27)
      return fail('转头过多或中线偏移，请核对标记，尽量换单人近正脸。');
    for (const {id,label} of rows) {
      const {x,y}=local[id], u=id.endsWith('L')?-x:x;
      if ((id.startsWith('cheek') && (!within(u,30,114)||!within(y,-5,nose+18))) ||
          (id.startsWith('lid') && (!within(u,18,48)||Math.abs(y)>16)) ||
          (id==='seam' && (Math.abs(x)>20||!within(y,mouth-20,mouth+20))) ||
          (id.startsWith('angle') && (!within(u,24,108)||!within(y,mouth-19,mouth+16))) ||
          (/^(jowl|chinSide)/.test(id) && (!within(u,6,94)||!within(y,mouth,chin.y+1))) ||
          (/^neck[LR]/.test(id) && (!within(u,20,100)||!within(y,chin.y-4,chin.y+34))) ||
          (id==='neckFold' && (Math.abs(x)>24||!within(y,chin.y+1,chin.y+33))) ||
          (id.startsWith('jaw') && (!within(u,18,100)||!within(y,mouth-15,chin.y+4))) ||
          (id.startsWith('inner') && (!within(u,4,32)||Math.abs(y)>12)) ||
          (id.startsWith('outer') && (!within(u,33,65)||Math.abs(y)>14)) ||
          (id==='tip' && (Math.abs(x)>30||!within(y,nose-25,nose+12))) ||
          ((id==='upper'||id==='lower') && (Math.abs(x)>26||!within(y,mouth-29,mouth+29))))
        return fail(label+'位置异常，请核对或移除这个选填点。');
    }
    if (local.upper && local.lower && local.upper.y>=local.lower.y)
      return fail('请核对上下唇边缘的顺序。');
    for (const s of ['L','R']) {
      const t=local['lidTop'+s], b=local['lidBottom'+s];
      if(t&&b && (!within(b.y-t.y,0,21)||Math.abs(b.x-t.x)>9)) return fail('请核对上、下眼睑的位置。');
    }
    return {ok:true,rows,x0,y0,pixel,roll,local};
  }

  // The normal matrix is positive definite after the prior / damping terms.
  function solve(A,b) {
    for (let i=0; i<A.length; i++) {
      for (let j=0; j<=i; j++) {
        let s=A[i][j];
        for (let k=0; k<j; k++) s-=A[i][k]*A[j][k];
        A[i][j]=i===j?Math.sqrt(s):s/A[j][j];
      }
      for (let j=0; j<i; j++) b[i]-=A[i][j]*b[j];
      b[i]/=A[i][i];
    }
    for (let i=A.length-1; i>=0; i--) {
      for (let j=i+1; j<A.length; j++) b[i]-=A[j][i]*b[j];
      b[i]/=A[i][i];
    }
    return b;
  }

  // All residuals use a 65-unit inter-eye distance. In particular, increasing
  // photo resolution must not reduce the shape prior. Reduce influence along
  // the tangent of a contour and vertically at expressive mouth corners.
  function optimize(rows,start,limits,prior,evaluate,iterations) {
    const n=start.length, weight=[];
    for (const {id,q,wx,wy} of rows) {
      const w=q*q;
      weight.push(w*(wx??(id==='chin' ? .58 : 1)),
        w*(wy??(/^(jaw|cheek)/.test(id) ? .13 : id.startsWith('mouth') ? .46 : 1)));
    }
    function residual(v) {
      const pred=evaluate(v), r=[];
      for (const p of rows) r.push(pred[p.id].x-p.x,pred[p.id].y-p.y);
      return r;
    }
    // Pseudo-Huber loss with less leverage for a far-off suggestion.
    const loss=(v,r)=>r.reduce((s,e,i)=>s+weight[i]*18*(Math.hypot(1,e/3)-1),0)
      +v.reduce((s,x,i)=>s+prior[i]*(x-start[i])**2,0);
    let v=start.slice(), r=residual(v), cost=loss(v,r);
    for (let iter=0; iter<iterations; iter++) {
      if (cost<1e-8) break;
      const robust=r.map((e,i)=>weight[i]/Math.hypot(1,e/3));
      const J=v.map((x,k)=>{
        if(limits[k][0]===limits[k][1])return new Float64Array(r.length);
        const h=k<6 ? .0001 : x>.99 ? -.01 : .01;
        const test=v.slice();
        test[k]+=h;
        return residual(test).map((e,i)=>(e-r[i])/h);
      });
      const A=J.map(()=>new Float64Array(n)), b=new Float64Array(n);
      for (let k=0; k<n; k++) {
        for (let i=0; i<r.length; i++) {
          const w=J[k][i]*robust[i];
          b[k]-=w*r[i];
          for (let j=0; j<=k; j++) A[k][j]+=w*J[j][i];
        }
        A[k][k]+=prior[k]+.001*(A[k][k]+1);
        b[k]-=prior[k]*(v[k]-start[k]);
      }
      const step=solve(A,b);
      let improve=0;
      for (let f=1; f>=1/16; f*=.5) {
        const test=v.map((x,k)=>clamp(x+step[k]*f,...limits[k]));
        const err=residual(test), next=loss(test,err);
        if (next>=cost) continue;
        improve=cost-next;
        v=test; r=err; cost=next;
        break;
      }
      if (improve<.0005) break;
    }
    return v;
  }

  const yawLimit=26*rad, pitchLimit=23*rad;
  const needCheeks='仅凭当前标记难以判断俯仰，请核对鼻翼和下巴底，再补齐两侧颧颊。';

  // With no lateral contours, vertical facial proportions can masquerade
  // as pitch. Hold out one anatomical group at a time on the same fixed
  // mesh. A repeatable high angle is evidence against a frontal preview.
  function pitchConflict(rows,rest,local,roll,pitch,bounds,prior) {
    // Scale the frontal template to the measured eye-to-chin height.
    // Under weak perspective the cos(pitch) term then cancels. Remaining
    // vertical parallax is proportional to depth times sin(pitch). Keep
    // a large-pitch veto independent of confidence and of the solver seed.
    const eyeSpan=rest.eyeR[0]-rest.eyeL[0];
    const eyeY=(rest.eyeL[1]+rest.eyeR[1])/2, eyeZ=(rest.eyeL[2]+rest.eyeR[2])/2;
    const parallax=group=>{
      const l=group+'L', r=group+'R';
      const fraction=(eyeZ-(rest[l][2]+rest[r][2])/2)/(eyeZ-rest.chin[2]);
      const depth=eyeY-(rest[l][1]+rest[r][1])/2-fraction*(eyeY-rest.chin[1]);
      const offset=(local[l].y+local[r].y)/2-fraction*local.chin.y;
      if (Math.abs(depth)<1) return NaN;
      return Math.sign(pitch)*offset/(65*depth/eyeSpan);
    };
    const nose=parallax('ala'), mouth=parallax('mouth');
    if (!Number.isFinite(nose+mouth)) return false;
    if (Math.min(nose,mouth)>0 && Math.max(nose,mouth)>=Math.sin(pitchLimit)) return false;

    let support=0, worst=0;
    for (const group of ['ala','mouth','chin']) {
      const kept=rows.filter(p=>!p.id.startsWith(group));
      const camera=optimize(kept,[0,0,0,0,0,roll],bounds,prior,v=>project(rest,v),12);
      if (Math.abs(camera[3])>yawLimit) return false;
      if (Math.sign(pitch)*camera[4]>pitchLimit) support++;
      const pred=project(rest,camera);
      const held=rows.filter(p=>p.id.startsWith(group));
      const error=held.reduce((s,p)=>s+(pred[p.id].x-p.x)**2+(pred[p.id].y-p.y)**2,0);
      worst=Math.max(worst,Math.sqrt(error/held.length));
    }
    // Require disagreement in a majority of folds AND a prediction error
    // above the robust loss scale (3 units at 65 units between eyes).
    return support<2 && worst>3;
  }

  // A manual eye correction can leave the old automatic pair on a brow.
  // Only ignore a complete, ordered, inconsistent automatic pair. Never
  // move a manual mark, resupply a removed mark or mutate the edit history.
  function correctedEyes(points) {
    const omitted=[];
    const a=points?.eyeL,b=points?.eyeR;
    if(!a||!b)return omitted;
    const x=b.x-a.x,y=b.y-a.y,d=x*x+y*y;
    const auto=p=>p?.manual===false&&[p.x,p.y].every(t=>Number.isFinite(t)&&t>=0&&t<1e7);
    for(const s of ['L','R']){
      const eye=points['eye'+s];
      if(eye.manual!==true)continue;
      const u=p=>((p.x-eye.x)*x+(p.y-eye.y)*y)/d;
      const v=p=>((p.y-eye.y)*x-(p.x-eye.x)*y)/d;
      const t=points['lidTop'+s],h=points['lidBottom'+s];
      if(auto(t)&&auto(h)){
        if(v(t)<=v(h)&&v(h)-v(t)<=.32&&Math.abs(u(t)-u(h))<=.13&&
            (v(t)>.04||v(h)<-.04||Math.abs(u(t)+u(h))>.24))omitted.push('lidTop'+s,'lidBottom'+s);
      }else{
        if(auto(t)&&(v(t)>.04||v(t)<-.2||Math.abs(u(t))>.12))omitted.push('lidTop'+s);
        if(auto(h)&&(v(h)<-.04||v(h)>.2||Math.abs(u(h))>.12))omitted.push('lidBottom'+s);
      }
      const i=points['inner'+s],o=points['outer'+s];
      if(auto(i)&&auto(o)&&(s==='L'?1:-1)*(u(i)-u(o))>.25&&
          Math.hypot(u(i)+u(o),v(i)+v(o))>.22)omitted.push('inner'+s,'outer'+s);
    }
    return omitted;
  }
  function fit(points,current={}) {
    const omitted=correctedEyes(points);
    if(omitted.length){
      points={...points};
      for(const id of omitted)delete points[id];
    }
    const input=validate(points);
    if (!input.ok) return input;
    const asset=loadModel();
    if (!asset) return fail('三维底模或形态模块未就绪，请检查工作台文件。');
    const {keys,mesh}=asset;
    const {rows,x0,y0,pixel,local}=input;
    // FMAnatomy shares neutral deformation fields by base mesh. Its transient
    // parameter buffer, like this vertex copy, belongs to one call only.
    const vertices=new Float32Array(mesh.base.length);
    const anatomy=window.FMAnatomy.create(mesh);
    const shape=values=>asset.shape(values,vertices,anatomy);
    const array=Array.isArray(current)||ArrayBuffer.isView(current);
    const initial=keys.map((id,i)=>current?.[array?i:id]??0);
    if (!initial.every(v=>Number.isFinite(v)&&Math.abs(v)<=1)) return fail('当前形态数值异常，请先检查滑块。');
    const rest=shape(initial);
    const sparse=rows.length===required.length;
    const sideError='转头角度较大或左右标记偏移，请核对轮廓和鼻翼，或换近正脸。';
    const detailed=!!contour&&!sparse;
    // Check pose from the original anatomical landmarks before fitting a
    // silhouette. A tangent on the jaw can never overrule this guard.
    const core=rows.filter(p=>!contour?.anchors[p.id]);
    const check=detailed?{...input,rows:core}:input;
    const reference=detailed?keys.map(()=>0):initial;
    let result=estimate(check,keys,reference,detailed?shape(reference):rest,shape,false);
    if (Math.abs(result.pose[3])>yawLimit) return fail(sideError);
    let conservative=false;
    if (Math.abs(result.pose[4])>pitchLimit) {
      if (!sparse || !pitchConflict(rows,rest,local,input.roll,result.pose[4],result.bounds,result.prior))
        return fail(!local.cheekL || !local.cheekR ? needCheeks :
          '俯仰角度较大或轮廓位置不准，请核对两侧颧颊和鼻翼，或换近正脸。');
      // Refit from the original shape, never clip an existing result.
      // Reject large tilt, side turns and mismatched points even on retry.
      result=estimate(input,keys,initial,rest,shape,true);
      if (Math.abs(result.pose[3])>yawLimit) return fail(sideError);
      if (!Number.isFinite(result.after) || result.after>3 || Math.max(...result.distances)>6)
        return fail(needCheeks);
      conservative=true;
    }
    // Without lateral depth cues an elongated face can underestimate a
    // large tilt. Leave a three degree uncertainty margin at the pose gate.
    if(sparse&&Math.abs(result.pose[4])>=pitchLimit-3*rad)return fail(needCheeks);
    if(detailed) {
      result=contour.fit(input,keys,initial,shape,mesh,vertices,project,optimize,result.pose);
      if(Math.abs(result.pose[3])>=yawLimit-.001)return fail(sideError);
      if(Math.abs(result.pose[4])>=pitchLimit-.001)return fail('俯仰证据冲突，请核对鼻翼、颏底及两侧颧颊，或换近正脸。');
    }
    const {pose,prediction,distances,before,after,values,q,loose}=result;
    const worst=rows[distances.indexOf(Math.max(...distances))];
    if (!Number.isFinite(after)||after>8 || Math.max(...distances)>17)
      return fail('标记偏差过大，请先核对'+worst.label+'以及双眼中心。');
    const projected={};
    for (const [id,p] of Object.entries(prediction)) projected[id]={x:x0+p.x*pixel,y:y0+p.y*pixel};
    const weakJaw=detailed&&rows.every(p=>p.auto)&&!rows.some(p=>/^(jaw|angle)[LR]$/.test(p.id)&&p.q>=.5);
    const weakEye=rows.some(p=>p.auto&&/^eye[LR]$/.test(p.id)&&p.q<=.42);
    const confidence=Math.min(conservative || sparse || weakJaw || weakEye ? .45 : 1,q*Math.exp(-after/9)*(.82+.18*rows.length/landmarks.length));
    const warnings=[];
    if(omitted.length)warnings.push('手调眼中心与旧自动眼睑或眼角不一致，已跳过冲突的自动点。请核对眼角和上下睑。');
    if(weakEye)warnings.push('眼裂证据不足，仅供低把握预览。请按内外眼角的中点核对双眼。');
    if (conservative) warnings.push('七点难以确定俯仰，已按近正脸保守预览。建议补齐两侧颧颊后再确认。');
    else if (sparse) warnings.push('七点仅供低把握预览。缺少脸宽信息，请补颧颊、下颌和颏侧。');
    if (loose) warnings.push('自动点仅供参考，请对照原图复核后再应用。');
    if (weakJaw) warnings.push('下颌轮廓不清，仅供低把握预览。请核对颌角与颏底，颈侧不能代替下颌。仍看不清时请用侧照核对。');
    if (after>before+.05) warnings.push('整体偏差未改善，请返回修点或保留当前形态。');
    if (after>3 || Math.max(...distances)>6) warnings.push('请重点检查'+worst.label+'的位置。');
    if (Math.abs(local.mouthR.y-local.mouthL.y)>3)
      warnings.push(detailed?'嘴角有高低差，请核对微笑和唇缝。':'嘴角有高低差，已减小其影响。微笑请单独调整表情。');
    const saturated=keys.filter((k,i)=>Math.abs(values[i])>=.99&&values[i]!==initial[i]);
    if(saturated.length)warnings.push('部分形态已到调节边界，超出范围的差异仍会保留。请核对投影和标记。');
    if (!conservative && (!local.jawL||!local.jawR||!local.cheekL||!local.cheekR))
      warnings.push('补齐两侧颧颊和下颌点可帮助确定脸宽与转角。');
    if(detailed&&(!local.chinSideL||!local.chinSideR))
      warnings.push('颏侧轮廓证据不足。看清下巴与颈部的分界时可手动补点。');
    if(detailed&&!local.neckFold)warnings.push('颏颈沟深浅无法从单张正面照确定，请从侧面检查。');
    return {ok:true,values,params:Object.fromEntries(keys.map((k,i)=>[k,values[i]])),
      projected, before:pixel*before, after:pixel*after, confidence,warnings,...(omitted.length?{omitted}:{}),
      reviewIds:rows.filter((p,i)=>p.q<.5||distances[i]>4).map(p=>p.id),
      saturated,
      outline:Object.fromEntries(['L','R'].map(s=>[s,result.outline?
        result.outline[s].map(p=>({x:x0+p.x*pixel,y:y0+p.y*pixel})):
        ['cheek','angle','jaw','jowl','chinSide','chin'].map(k=>projected[k==='chin'?k:k+s]).filter(Boolean)])),
      message:conservative ? warnings[0] : '已拟合可见形态，侧面深度和表情请自行调整。',
      pose:{x:x0+pixel*pose[0],y:y0+pixel*pose[1],scale:pixel*Math.exp(pose[2]),
        yaw:pose[3]/rad,pitch:pose[4]/rad,roll:pose[5]/rad}};
  }

  function estimate({rows,roll,local},keys,initial,rest,shape,conservative) {
    const pitchBound=conservative ? 10*rad : 26*rad;
    const bounds=[[-45,45],[-40,40],[-.36,.36],[-30*rad,30*rad],[-pitchBound,pitchBound],[-40*rad,40*rad]];
    const prior=[0,0,0,5,24,0];
    const camera=optimize(rows,[0,0,0,0,0,roll],bounds,prior,v=>project(rest,v),9);
    const errors=pred=>rows.map(p=>Math.hypot(pred[p.id].x-p.x,pred[p.id].y-p.y));
    const rms=e=>Math.sqrt(e.reduce((s,x)=>s+x*x,0)/e.length);
    const before=rms(errors(project(rest,camera)));
    const q=rows.reduce((s,p)=>s+p.q,0)/rows.length;
    const loose=rows.filter(p=>p.auto).length/rows.length;
    const strength=.75+1.8*loose+2*(1-q);
    const maxChange=conservative ? .55 : 1.6-1.03*loose;

    // Only identifiable directions are released. Leave expression, gaze,
    // cranium, ears and depth-only sliders at their starting values.
    const controls={
      eyeSpacing:1, orbitLevel:2, orbitBalance:3, noseWidth:1, noseLength:1.6,
      alaHeight:2.6, noseDeviation:3, mouthWidth:1.15, philtrumLength:1.7,
      chinLength:1, chinDeviation:2.5
    };
    if (local.cheekL||local.cheekR) Object.assign(controls,{zygomaWidth:1.1,zygomaHeight:2.8});
    if (local.jawL||local.jawR) Object.assign(controls,{jawWidth:1,gonionWidth:1.8,gonionHeight:3});
    if (local.innerL||local.innerR||local.outerL||local.outerR)
      Object.assign(controls,{fissureLength:1.4,eyeTilt:2.6,innerCanthus:3,outerCanthus:3});
    if (local.tip) controls.noseTilt=2.4;
    if (local.upper && local.lower)
      Object.assign(controls,{lipFullness:1.8,upperLipHeight:3,lowerLipHeight:3});
    const ids=Object.keys(controls), indices=ids.map(id=>keys.indexOf(id));
    const start=camera.slice();
    for (const [j,id] of ids.entries()) {
      const x=initial[indices[j]];
      start.push(x);
      const limit=/Balance|Deviation/.test(id)?maxChange*.55:maxChange;
      bounds.push([Math.max(-1,x-limit),Math.min(1,x+limit)]);
      prior.push(strength*controls[id]);
    }
    function compose(v,round=false) {
      const values=initial.slice();
      for (let j=0; j<indices.length; j++) values[indices[j]]=round?Math.round(v[6+j]*100)/100:v[6+j];
      return values;
    }
    const v=optimize(rows,start,bounds,prior,v=>project(shape(compose(v)),v),7);
    const values=compose(v,true);
    const xyz=shape(values);
    const pose=optimize(rows,v.slice(0,6),bounds,prior,p=>project(xyz,p),3);
    const prediction=project(xyz,pose), distances=errors(prediction), after=rms(distances);
    return {pose,prediction,distances,before,after,values,q,loose,bounds,prior};
  }

  // Local image evidence. A selection spans both cheeks, from the hairline to
  // just below the chin. Box filters run on a bounded, downsampled luminance
  // and chroma raster. Alpha is composited before measuring contrast.
  function raster(w,h,sample) {
    const stride=w+1;
    const light=new Float32Array(stride*(h+1)), red=light.slice();
    let total=0, energy=0, rough=0, count=0;
    for (let y=0; y<h; y++) {
      let l=0, r=0, prev=0;
      for (let x=0; x<w; x++) {
        const p=sample(x,y);
        const i=(y+1)*stride+x+1;
        if (p) {
          const lum=(p[0]+2*p[1]+p[2])/4;
          l+=lum;
          r+=p[0]-p[1];
          total+=lum; energy+=lum*lum; count++;
          if (x>0) rough+=Math.abs(lum-prev);
          prev=lum;
        }
        light[i]=light[i-stride]+l;
        red[i]=red[i-stride]+r;
      }
    }
    function avg(x,y,rx=1,ry=1,field=light) {
      const l=clamp(Math.round(x-rx),0,w-1), a=clamp(Math.round(y-ry),0,h-1);
      const r=clamp(Math.round(x+rx)+1,1,w), b=clamp(Math.round(y+ry)+1,1,h);
      return (field[b*stride+r]-field[b*stride+l]-field[a*stride+r]+field[a*stride+l])/((r-l)*(b-a));
    }
    return {avg,red,rough:rough/count,sd:Math.sqrt(Math.max(0,energy/count-(total/count)**2))};
  }

  // Score compact dark centres with brighter neighbours on both sides. A brow
  // or frame edge often has vertical contrast but no bilateral return to light.
  function eyes({avg},w,h) {
    const spots=[];
    for (let y=Math.round(h*.19); y<h*.61; y+=2) {
      for (let x=Math.round(w*.16); x<w*.84; x+=2) {
        const dark=avg(x,y,4,3);
        const left=avg(x-12,y,3,3)-dark, right=avg(x+12,y,3,3)-dark;
        const up=avg(x,y-11,5,2)-dark, down=avg(x,y+11,5,2)-dark;
        const lateral=.7*Math.min(left,right)+.3*Math.max(left,right);
        const vertical=.55*Math.min(up,down)+.45*Math.max(up,down);
        if (lateral<8 || vertical<5 || down<5) continue;
        const score=(.64*lateral+.36*vertical)/(1+Math.abs(y/h-.395)*1.5);
        if (score>9) spots.push({x,y,score});
      }
    }
    spots.sort((a,b)=>b.score-a.score);
    const peaks=[];
    for (const spot of spots) {
      if (peaks.every(p=>Math.hypot(spot.x-p.x,spot.y-p.y)>16)) peaks.push(spot);
      if (peaks.length>=28) break;
    }
    let best=null;
    for (const a of peaks) for (const b of peaks) {
      const dx=b.x-a.x, dy=b.y-a.y, mid=(a.x+b.x)/2;
      if (dx<.30*w || dx>.57*w || Math.abs(dy)>.40*dx || Math.abs(mid/w-.5)>.145) continue;
      const min=Math.min(a.score,b.score), max=Math.max(a.score,b.score);
      if (min<.28*max) continue;
      const prior=1+12*(mid/w-.5)**2+15*(dx/w-.415)**2+2*(dy/dx)**2;
      const score=(min*.68+max*.32)/prior;
      if (!best || score>best.score) best={a,b,dx,dy,score};
    }
    if (!best || best.score<12) return null;
    best.ambiguous=peaks.some(p=>p.score>.77*best.score &&
      Math.abs(p.y-(best.a.y+best.b.y)/2)<h*.065 &&
      [best.a,best.b].every(s=>Math.abs(p.x-s.x)>.21*w));
    return best;
  }

  function peak(start,end,score) {
    let best={at:start,score:-Infinity};
    for (let i=start; i<=end; i++) {
      const value=score(i);
      if (value>best.score) best={at:i,score:value};
    }
    return best;
  }

  // A rectified patch has 100 samples between candidate eyes. Anatomical
  // ranges bound each search. Missing edges never produce a fallback point.
  function features(patch, put) {
    const {avg,red}=patch;
    const L=(x,y,w,h)=>avg(x+150,y+40,w,h);
    const R=(x,y,w,h)=>avg(x+150,y+40,w,h,red);
    const darkness=(x,y,w=2,h=1,radius=6)=>
      (L(x,y-radius,w,2)+L(x,y+radius,w,2))*.5-L(x,y,w,h);

    // Find both ends of each lid fissure near the compact dark spot. A
    // displaced iris alone is a poor centre when the subject looks sideways.
    for (const side of [-1,1]) {
      const ends=[];
      for (const dir of [-1,1]) {
        let best={score:0};
        for (let u=13; u<=30; u++) for (let y=-9; y<=9; y++) {
          const x=side*(50+dir*u), step=side*dir;
          const dark=L(x,y,0,1);
          const outside=L(x+step*4,y,1,2)-dark;
          const inside=L(x-step*4,y,1,1)-dark;
          const vertical=darkness(x,y,1,1,4);
          const score=(.53*outside+.23*inside+.24*vertical)/
            (1+((u-21)/13)**2+((y-1)/10)**2);
          if (outside>10 && inside>2 && vertical>6 && score>best.score)
            best={x,y,score};
        }
        if (best.score>13) {
          // Follow the lid shadow to its terminating edge. The darkest
          // point itself is usually still inside the aperture.
          const step=side*dir;
          let edge={score:0};
          for (let i=0; i<=6; i++) for (let j=-4; j<=4; j++) {
            const x=best.x+i*step, y=best.y+j;
            const span=L(x+2*step,y,1,1)-L(x-2*step,y,1,1);
            const score=span/(1+((j+2*dir)/4)**2+((i-3)/5)**2);
            if (score>edge.score) edge={x,y,score};
          }
          if (edge.score>9) best={...edge,score:Math.min(edge.score,best.score)};
          else best.score=0;
        }
        ends.push(best);
      }
      const [inner,outer]=ends;
      const score=Math.min(inner.score,outer.score);
      const suffix=side<0?'L':'R';
      const span=Math.abs(outer.x-inner.x);
      if (score>13 && span>=33 && span<=53 && Math.abs(inner.y-outer.y)<=13) {
        if(contour) {
          // A local peak can fall on the iris or a lash before the true
          // commissure. Follow a connected thin line to its last contrast
          // return, requiring light on BOTH sides of the lid.
          for(const [end,dir] of [[inner,-1],[outer,1]]){
            let far=0,last=end.y;
            for(let i=1;i<=7;i++){
              const x=end.x+dir*side*i;
              const ridge=peak(last-1,last+1,y=>Math.min(L(x,y-5,1,1),L(x,y+5,1,1))-L(x,y,1,0));
              if(ridge.score<11||Math.abs(ridge.at-end.y)>3)break;
              far=i;last=ridge.at;
            }
            if(far>=2&&far<7){
              end.x+=(far-1)*dir*side;
              end.y=last;
            }
          }
        }
        put('inner'+suffix,inner.x,inner.y,Math.min(.68,.21+.006*inner.score));
        put('outer'+suffix,outer.x,outer.y,Math.min(.68,.21+.006*outer.score));
        put('eye'+suffix,(inner.x+outer.x)/2,(inner.y+outer.y)/2,Math.min(.9,.47+.007*score));
      }
    }

    // Paired nostril shadows and the nearby lateral alar creases.
    const holes=[];
    for (const side of [-1,1]) {
      let best={score:0};
      for (let y=41; y<=82; y++) for (let u=-2; u<=30; u++) {
        const x=u*side, dark=L(x,y,2,1);
        const horizontal=(L(x-7,y)+L(x+7,y))/2-dark;
        const score=(.70*darkness(x,y,2,1,7)+.30*horizontal)/
          (1+((y-61)/20)**2+((u-14)/18)**2);
        if (score>best.score) best={score,x,y};
      }
      holes.push(best);
    }
    const [left,right]=holes, gap=right.x-left.x;
    const noseOK=gap>=12 && gap<=47 && Math.abs(right.y-left.y)<10 && Math.min(left.score,right.score)>8;
    const noseX=noseOK?(left.x+right.x)/2:0, noseY=noseOK?(left.y+right.y)/2:60;
    if (noseOK) {
      for (const side of [-1,1]) {
        const hole=side<0?left:right;
        let edge={score:0};
        for (let y=hole.y-8; y<=hole.y+3; y++) {
          for (let d=8; d<=20; d++) {
            const x=hole.x+side*d;
            const outside=L(x+side*4,y,1,3), inside=L(x-side*3,y,1,3);
            const crease=(outside+inside)*.5-L(x,y,0,3);
            const score=(Math.max(0,crease)+.15*Math.abs(outside-inside))/
              (1+((d-13)/6)**2+((y-hole.y+4)/5)**2);
            if (score>edge.score) edge={score,x,y};
          }
        }
        if (edge.score>=2.8) put(side<0?'alaL':'alaR',edge.x,edge.y,
          Math.min(.79,.27+hole.score*.006+edge.score*.016));
      }
    }

    // A lip seam is long in the horizontal direction, usually redder than
    // neighbouring skin. Test persistence across the mouth to avoid moles.
    const seam=(x,y)=>.65*darkness(x,y,3,1,6)+.35*darkness(x,y,3,1,14)
      +.43*(R(x,y,4,5)-(R(x,y-18,4,3)+R(x,y+18,4,3))*.5);
    const lip=peak(Math.round(noseY+24),Math.round(noseY+69),y=>{
      const scores=[-16,-8,0,8,16].map(x=>seam(x+noseX,y)).sort((a,b)=>a-b);
      return (.5*scores[2]+.25*scores[1]+.25*scores[3])/(1+((y-noseY-47)/25)**2);
    });
    const mouthOK=lip.score>8;
    if (mouthOK) {
      const y=lip.at;
      for (const side of [-1,1]) {
        let end={score:0};
        for (let d=22; d<=55; d++) {
          const x=noseX+side*d;
          for (let j=y-10; j<=y+8; j++) {
            const outside=L(x+side*5,j,3,2);
            const inside=L(x-side*4,j,2,1);
            const drop=outside-inside;
            const line=darkness(x-side*3,j);
            const score=(drop*.6+line*.4-Math.max(0,darkness(x+side*5,j))*.6)/
              (1+((j-y)/9)**2+((d-38)/19)**2);
            if (line>5 && drop>5 && score>end.score) end={score,x,y:j};
          }
        }
        if (end.score>6) put(side<0?'mouthL':'mouthR',end.x,end.y,
          Math.min(.86,.28+.009*end.score+.004*lip.score));
      }
      for (const side of [-1,1]) {
        const border=peak(5,19,d=>{
          const inside=y+side*(d-2), outside=y+side*(d+2);
          return (R(noseX,inside,5,1)-R(noseX,outside,5,1)
             +.35*(L(noseX,outside,5,1)-L(noseX,inside,5,1)))/(1+((d-11)/7)**2);
        });
        if (border.score>6) put(side<0?'upper':'lower',noseX,y+side*border.at,
          Math.min(.74,.30+.012*border.score));
      }
    }

    // A chin edge must span several columns. Use its centroid, or leave the
    // point for manual placement when a beard or crop hides the transition.
    if (mouthOK) {
      const responses=[];
      const chin=peak(lip.at+40,Math.min(218,lip.at+94),y=>{
        const drops=[-16,-8,0,8,16].map(x=>L(x,y-5,3,3)-L(x,y+5,3,3)).sort((a,b)=>a-b);
        const score=(.6*drops[2]+.4*drops[1])/(1+((y-lip.at-67)/25)**2);
        responses.push({at:y,score});
        return score;
      });
      if (chin.score>7) {
        // A second descent into neck or collar shadow can be as strong as
        // the jaw. With two distinct, comparable peaks, stay in the first
        // peak's half of the interval and flag the ambiguous point for review.
        const peaks=responses.filter((p,i)=>p.score>=Math.max(7,chin.score*.72) &&
          p.score>=(responses[i-1]?.score||0) && p.score>=(responses[i+1]?.score||0));
        const first=peaks[0], second=peaks.find(p=>p.at-first.at>=7);
        const center=second ? first.at : chin.at;
        const limit=second ? Math.floor((center+second.at)/2) : center+13;
        let sum=0, wx=0, wy=0;
        for (let x=-18; x<=18; x++) {
          // Soft shading often darkens well above the contour. Follow it
          // down to the narrow cast shadow / transition into the neck.
          const edge=peak(center-2,limit,y=>L(x,y-3,2,2)-L(x,y+2,2,1)
            +.65*(L(x,y+7,2,2)-L(x,y+2,2,1)));
          const w=Math.sqrt(Math.max(0,edge.score))*Math.exp((edge.at-center)/13);
          sum+=w; wx+=x*w; wy+=edge.at*w;
        }
        if (sum>0) put('chin',wx/sum,wy/sum,Math.min(second ? .46 : .84,.31+.01*chin.score));
      }
    }

    // Trace a locally continuous skin/background or skin/hair transition on
    // either side. At the jaw, reject long-distance edges from loose hair.
    for (const side of [-1,1]) {
      const edge=(u,y)=>{
        const a=side*(u-4), b=side*(u+4);
        const lum=Math.abs(L(a,y,2,4)-L(b,y,2,4));
        const color=Math.abs(R(a,y,2,4)-R(b,y,2,4));
        return lum+.52*color;
      };
      for (const jaw of [false,true]) {
        if (jaw && !mouthOK) continue;
        const level=jaw?lip.at+11:34;
        const prior=jaw?92:106;
        let best={score:0};
        for (let y=level-10; y<=level+10; y+=2) {
          for (let u=prior-26; u<=prior+22; u++) {
            const score=(edge(u,y)+.45*(edge(u+(jaw?4:0),y-8)+edge(u-(jaw?4:0),y+8)))/
              (1.9*(1+((u-prior)/19)**2+((y-level)/12)**2));
            if (score>best.score) best={score,x:u*side,y};
          }
        }
        if (best.score>14) put((jaw?'jaw':'cheek')+(side<0?'L':'R'),best.x,best.y,
          Math.min(.68,.18+.006*best.score));
      }
    }
    return {noseOK,mouthOK};
  }

  // The brow can give a strong dark centre AND two vertical margins.
  // Look for a brighter interval to either side of the iris, bounded by
  // a dark upper margin and less chromatic than nearby skin, or a bright
  // ridge enclosed between two darker margins in a monochrome image.
  function eyeEvidence(p,sample) {
    const dx=(p.eyeR.x-p.eyeL.x)/100,dy=(p.eyeR.y-p.eyeL.y)/100;
    return ['L','R'].map(s=>{
      const eye=p['eye'+s],corners=!!(p['inner'+s]&&p['outer'+s]);
      const lids=!!(p['lidTop'+s]&&p['lidBottom'+s]);
      const read=(u,v)=>{
        const [r,g,b]=sample(eye.x+dx*u-dy*v,eye.y+dy*u+dx*v);
        return [(r+2*g+b)*.25,Math.max(r,g,b)-Math.min(r,g,b)];
      };
      let wings=0;
      for(const dir of [-1,1]){
        let run=0;
        for(let u=9;u<=17;u+=2){
          const x=dir*u,[,above]=read(x,-12),[,below]=read(x,12);
          let lit=false;
          for(let y=-3;y<=4;y++){
            const [light,chroma]=read(x,y);
            const iris=(read(-2,y)[0]+read(0,y)[0]+read(2,y)[0])/3;
            const upper=Math.min(read(x,y-3)[0],read(x,y-6)[0]);
            if(light-iris>13&&light-upper>9&&
                ((above+below)*.5-chroma>6||light-Math.min(read(x,y+3)[0],read(x,y+6)[0])>8)){
              lit=true;break;
            }
          }
          run=lit?run+1:0;
          if(run>=2){wings++;break;}
        }
      }
      return {corners,lids,wings};
    });
  }
  function scan(image,rect,region,evidence) {
    const {width:w,height:h,data}=image||{};
    const bad=message=>({...fail(message),points:{}});
    if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w<=0 || h<=0 ||
        !data || data.length!==4*w*h) return bad('无法读取图像，请重新选择照片。');
    const box=rect??{x:0,y:0,width:w,height:h};
    if (![box.x,box.y,box.width,box.height].every(Number.isFinite))
      return bad('请框选一张正脸。');
    const x0=Math.max(0,box.x), y0=Math.max(0,box.y);
    const width=Math.min(w,box.x+box.width)-x0, height=Math.min(h,box.y+box.height)-y0;
    if (width<92 || height<108) return bad('选区太小，请换清晰大图或手动标记。');
    if (height/width<.96 || height/width>1.95)
      return bad('请只框一个人的脸，左右到两颊，上到发际线，下到下巴底，稍留空隙。');
    const factor=width/240, H=Math.round(height/factor);
    function sample(x,y) {
      // Replicate the last sample at the boundary. Zero padding would
      // fabricate dark edges along a crop, especially below the chin.
      x=clamp(x,region?.x??x0,region?region.x+region.width-.001:x0+width-.001);
      y=clamp(y,region?.y??y0,region?region.y+region.height-.001:y0+height-.001);
      const i=4*(Math.floor(y)*w+Math.floor(x));
      const alpha=data[i+3]/255, bg=128*(1-alpha);
      return [data[i]*alpha+bg,data[i+1]*alpha+bg,data[i+2]*alpha+bg];
    }
    const view=raster(240,H,(u,v)=>sample(x0+(u+.5)*factor,y0+(v+.5)*factor));
    if (!(view.sd>9) || view.rough>32 || view.rough<.27)
      return bad('亮度、清晰度或对比度不足，请换清晰近正脸或手动定位。');
    const pair=eyes(view,240,H);
    if (!pair || pair.ambiguous || Math.max(pair.a.score,pair.b.score)<22)
      return bad('未找到清晰的一对眼睛，请只框一张近正脸，避开遮挡或改用手动标记。');
    const {a,b,dx,dy}=pair;
    const mx=(a.x+b.x+1)*.5, my=(a.y+b.y+1)*.5;
    const map=(u,v)=>({x:x0+(mx+(dx*u-dy*v)*.01)*factor,y:y0+(my+(dy*u+dx*v)*.01)*factor});
    const points={};
    function put(id,u,v,q) {
      const {x,y}=map(u,v);
      if (x>=x0 && y>=y0 && x<x0+width && y<y0+height)
        points[id]={x,y,confidence:unit(q),manual:false};
    }
    put('eyeL',-50,0,Math.min(.9,.31+.009*a.score));
    put('eyeR',50,0,Math.min(.9,.31+.009*b.score));
    const patch=raster(300,272,(u,v)=>{
      const {x,y}=map(u-150,v-40);
      return sample(x,y);
    });
    const {noseOK,mouthOK}=features(patch,put);
    if (!noseOK || !mouthOK)
      return bad('鼻口纹理或双侧结构不清，请避开遮挡和侧脸，改用手动定位。');
    const range=region||{x:x0,y:y0,width,height};
    const uncertain=contour?.detect(points,sample,p=>p.x>=range.x&&p.x<range.x+range.width&&p.y>=range.y&&p.y<range.y+range.height);
    if(evidence&&contour)evidence.set(points,eyeEvidence(points,sample));
    if(uncertain==='collar')
      return {...fail('下巴底附近有横向遮挡。避开衣领，看不清转弯处请换清晰正面照。'),points};
    const check=validate(points);
    const warnings=[];
    if (uncertain) warnings.push('直边可能来自遮挡或颈部，相关点已跳过或降低把握。请看清下颌与颈部的分界后再手动校正。');
    if (!check.ok) warnings.push(check.message);
    const low=required.filter(f=>!points[f.id]||points[f.id].confidence<.5);
    if (low.length) warnings.push('请手动核对'+low.map(f=>f.label).join('、')+'。');
    const confidence=required.reduce((s,f)=>s+(points[f.id]?.confidence||0),0)/required.length;
    return {ok:check.ok,points,confidence,warnings,
      message:check.ok?'已按图像明暗和颜色推荐，请核对眼角中点、鼻翼和轮廓。':'部分位置未能确定，请手动补齐或调整。'};
  }
  function suggest(image,rect) {
    const evidence=new WeakMap();
    const first=scan(image,rect,undefined,evidence);
    // A single bright return per side can be skin between two sloping
    // brow segments. Require a return on both sides of at least one iris.
    const confirmed=p=>{
      const sides=evidence.get(p);
      return sides?.every(e=>e.corners&&e.lids&&e.wings)&&sides.some(e=>e.wings===2);
    };
    // Keep agreement of facial evidence separate from the visibility of
    // the jaw. Never promote an unsupported jaw to a confident result.
    function reviewed(result) {
      const p=result.points;
      if(contour&&evidence.has(p)&&!confirmed(p)){
        const weak=evidence.get(p);
        const suspect=weak.every(e=>e.wings<2);
        for(const [i,s] of ['L','R'].entries()){
          const e=weak[i];
          if(!suspect&&e.corners&&e.lids&&e.wings)continue;
          const id='eye'+s;
          if(suspect||!e.corners||!e.wings){
            // No evidence for this eye. Don't leave a rejected pair of
            // eyebrow points on the editable photograph.
            for(const prefix of ['eye','inner','outer','lidTop','lidBottom'])delete p[prefix+s];
            result.ok=false;
          }else p[id].confidence=Math.min(.42,p[id].confidence);
        }
        result.confidence=Math.min(.42,result.confidence);
        result.message='眼裂证据不足，眉毛可能被误选。请按内外眼角的中点手动核对双眼。';
        // All subsequent searches used the rejected eye pair as their
        // coordinate frame. Without either eye or a complete nose/mouth
        // layout, do not pass those guesses on as independent evidence.
        if(!p.eyeL&&!p.eyeR&&(!p.alaL||!p.alaR||!p.mouthL||!p.mouthR)){
          for(const [id,t] of Object.entries(p))if(t.manual===false)delete p[id];
          result.confidence=0;
          result.warnings=result.warnings.filter(w=>!/^(请在照片上标出|请手动核对)|把握不足，请手动定位。$/.test(w));
          result.message='双眼定位不可靠，鼻翼或嘴角不完整。已撤回本轮自动点，未改手动点。可重新框选，或按画面先左后右，依次补标双眼中心、两侧鼻翼、两侧嘴角和下巴底。';
        }else result.warnings.unshift(result.message);
      }
      if(result.ok&&contour&&![p.jawL,p.angleL].some(t=>t&&t.confidence>=.5)){
        result.confidence=Math.min(.45,result.confidence);
        result.warnings.push('下颌边界不确定。请对照照片手动核对，颈侧与下颌难以区分时请留空。');
      }
      return result;
    }
    const reviewEyes=first.ok&&!confirmed(first.points);
    if(!contour||!image||!image.data||(!reviewEyes&&
       (first.ok||!/鼻口纹理|未找到清晰|部分位置/.test(first.message))))return reviewed(first);
    const b=rect||{x:0,y:0,width:image.width,height:image.height};
    const {x,y,width:w,height:h}=b;
    if(x<0||y<0||x+w>image.width||y+h>image.height||w<180||h<205)return reviewed(first);
    // Full portrait framing may leave more background than the face-box
    // detector accepts. Require agreement at two scales before promotion.
    const choices=[],partial=[],corners=[];
    let review;
    // When the first pair failed the nose/mouth test, also try nearby
    // scales before a tighter field clips part of a broad face.
    const scales=reviewEyes?[.96,.91,.86,.81,.76,.73,.65,.59,.54,.49]:[.84,.73,.65,.59,.54,.49];
    if(!reviewEyes&&/鼻口纹理/.test(first.message))scales.splice(2,0,.96,.92,.88,.80,.76);
    // If a narrow range yielded only one usable scan, corroborate
    // it at a neighbouring scale before falling back to manual entry.
    let neighbour=false;
    for(const scale of scales) {
      const width=w*scale,height=Math.min(h,width*1.52);
      const trial=scan(image,{x:x+(w-width)/2,y:y+(h-height)/2,width,height},b,evidence);
      const p=trial.points;
      if(!trial.ok||trial.confidence<.53||!p.seam)continue;
      const d=Math.hypot(p.eyeR.x-p.eyeL.x,p.eyeR.y-p.eyeL.y);
      if(!confirmed(p)){
        // Reflections can hide one central lid pair without hiding
        // either canthus. Check all four corners independently, both
        // flanks of both irises and the original mouth and jaw gates.
        // Prefer a fully supported result if a later scan provides one.
        const sides=evidence.get(p);
        if(!p.jawL||!p.jawR||(!p.cheekL&&!p.angleL)||
            !sides?.every(e=>e.corners&&e.wings===2)||!sides.some(e=>e.lids))continue;
        const ids=[...required.map(m=>m.id),'seam','innerL','innerR','outerL','outerR'];
        const prior=corners.find(c=>ids.every(id=>
          Math.hypot(c.points[id].x-p[id].x,c.points[id].y-p[id].y)<.065*d));
        if(prior&&!review)review=prior.confidence>=trial.confidence?prior:trial;
        corners.push(trial);
        continue;
      }
      // A missing chin alone is not a reason to search more eye scales.
      if(!neighbour&&evidence.has(first.points)&&!confirmed(first.points)){
        neighbour=true;
        const nearby=scale*1.04;
        if(nearby<1&&scales.every(t=>Math.abs(t-nearby)>.01))scales.push(nearby);
      }
      if(!p.jawL||!p.jawR){
        if(p.angleL)continue;
        // A compact nose and mouth can be lost when a neighbouring
        // eye pair wins at one raster phase. Require two independent
        // passes with seven agreeing landmarks and a stable lip seam.
        const match=partial.find(c=>(c.points.cheekL||p.cheekL)&&[...required,{id:'seam'}].every(({id})=>
          Math.hypot(c.points[id].x-p[id].x,c.points[id].y-p[id].y)<.055*d));
        if(match){
          // Only the corroborating pass may lack the cheek pair. Do
          // not combine points from different rectifications.
          const result=match.points.cheekL&&(!p.cheekL||match.confidence>trial.confidence)?match:trial;
          result.warnings.push('两个缩放比例下五官一致，未确认下颌。请先检查颧颊和颏底。');
          return reviewed(result);
        }
        partial.push(trial);
        continue;
      }
      if(!p.cheekL&&!p.angleL)continue;
      const prior=choices.find(c=>required.every(({id})=>Math.hypot(c.points[id].x-p[id].x,
        c.points[id].y-p[id].y)<(.09+(id==='chin'?.035:0))*d));
      if(prior) {
        const best=trial.confidence>prior.confidence?trial:prior;
        best.warnings.push('已缩小搜索区域，请复核眼睑、下颌与颏底，必要时重新框选。');
        return reviewed(best);
      }
      choices.push(trial);
    }
    if(review){
      const r=reviewed(review);
      r.message='多次扫描的四个眼角一致，但部分睑缘不清。仅供低把握预览，请手动核对眼中心和缺失的眼睑。';
      r.warnings[0]=r.message;
      return r;
    }
    return reviewed(first);
  }
  window.FMPhotoFit=Object.freeze({landmarks,suggest,fit,regions:contour?.regions});
})();
