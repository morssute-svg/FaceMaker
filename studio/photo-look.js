/* Local, one-shot analysis. Input is upright RGBA8 ImageData, FMPhotoFit
 * points and an optional {x,y,width,height} in the same pixel coordinates.
 * Only ordinary appearance patches and explanations leave this call. */
(() => {
  'use strict';
  const labels={skin:'肤色',lip:'唇色',iris:'虹膜',brow:'眉毛',hair:'头发'};
  const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
  const q=(a,t=.5)=>a.length ? a.slice().sort((a,b)=>a-b)[Math.floor((a.length-1)*t)] : NaN;
  const rgb=(a,t=.5)=>[0,1,2].map(i=>q(a.map(v=>v[i]),t));
  const y=c=>.25*c[0]+.63*c[1]+.12*c[2];
  const spread=c=>Math.max(...c)-Math.min(...c);
  const diff=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
  const red=c=>(c[0]-c[1])/(y(c)+24);
  const chroma=c=>c.map(v=>(v-y(c))/(y(c)+30));
  const hex=c=>'#'+c.map(v=>clamp(Math.round(v),0,255).toString(16).padStart(2,'0')).join('');
  const integer=(v,min,max)=>Math.round(clamp(v,min,max));

  function suggest(image,points,rect) {
    const regions=Object.entries(labels).map(([id,label])=>
      ({id,label,ok:false,reason:'缺少清晰标记',values:{},confidence:0}));
    const answer=message=>({ok:regions.some(r=>r.ok),regions,message});
    function set(id,reason,confidence=0,values={}) {
      const item=regions.find(r=>r.id===id);
      if (confidence>=.46 && Number.isFinite(confidence)) {
        Object.assign(item,{ok:true,values,confidence:Math.round(Math.min(.91,confidence)*100)/100,reason});
      } else item.reason=confidence?'两侧证据不足':reason;
    }
    const {width:w,height:h,data}=image||{};
    if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<=0||h<=0||
       !(data instanceof Uint8ClampedArray || data instanceof Uint8Array)||data.length!==4*w*h)
      return answer('未读取到本机照片');
    const box=rect??{x:0,y:0,width:w,height:h};
    const x0=Math.max(0,box.x), y0=Math.max(0,box.y);
    const x1=Math.min(w,box.x+box.width), y1=Math.min(h,box.y+box.height);
    const inside=(x,y)=>x>=x0&&x<x1&&y>=y0&&y<y1;
    const valid=p=>p&&[p.x,p.y].every(Number.isFinite)&&inside(p.x,p.y)
      &&(p.manual||p.confidence==null||p.confidence>=.32);
    const {eyeL:L,eyeR:R}=points||{};
    if(!valid(L)||!valid(R)) return answer('先核对左右眼中心和选区');
    const dx=R.x-L.x, dy=R.y-L.y,d=Math.hypot(dx,dy);
    if(d<36||dx<d*.8) return answer('眼距过小或倾斜过大，先核对双眼');
    const cx=(L.x+R.x)/2,cy=(L.y+R.y)/2;
    // Frame in units of interocular distance, following the measured roll.
    const local=p=>[((p.x-cx)*dx+(p.y-cy)*dy)/(d*d),((p.y-cy)*dx-(p.x-cx)*dy)/(d*d)];
    function sample(u,v) {
      const x=Math.floor(cx+dx*u-dy*v), yy=Math.floor(cy+dy*u+dx*v);
      if (!inside(x,yy)) return null;
      const i=4*(yy*w+x);
      return data[i+3]<225?null:[data[i],data[i+1],data[i+2]];
    }
    function patch(x,z,rx,rz,n=8) {
      const a=[];
      for(let i=-n;i<=n;i++) for(let j=-n;j<=n;j++) {
        if(i*i+j*j>n*n) continue;
        const c=sample(x+i*rx/n,z+j*rz/n);
        if(c&&y(c)>6&&Math.max(...c)<252) a.push(c);
      }
      return a;
    }
    const sides=[-1,1];
    const cheeks=sides.map(s=>[...patch(.59*s,.37,.163,.137),...patch(.54*s,.62,.14,.105)]);
    const usable=cheeks.every(a=>a.length>=175);
    const med=cheeks.map(a=>rgb(a));
    const base=rgb(med.flatMap((c,i)=>cheeks[i].filter(v=>Math.abs(y(v)-y(c))<30)));
    const lum=y(base),lit=med.map(y);
    const asym=Math.abs(lit[0]-lit[1])/lum;
    const skinOK=usable&&lum>36&&lum<244&&asym<.62&&diff(...med.map(chroma))<.25&&
      spread(base)>8&&cheeks.some(a=>q(a.map(y),.93)-q(a.map(y),.07)>2)&&
      med.every(c=>red(c)>-.014&&red(c)<.68&&c[2]<c[0]+12&&c[1]>c[2]-24);
    // Find a bilateral valley with lighter flanks, then sample the annulus
    // off the pupil. Never assign an iris from eyelashes or a lone dark dot.
    function eye(sign,offset) {
      const side=sign<0?'L':'R',top=points['lidTop'+side],bot=points['lidBottom'+side];
      const a=valid(top)&&valid(bot)?local(top)[1]:-.066;
      const b=valid(top)&&valid(bot)?local(bot)[1]:.066;
      if (d<68||b-a<.046||b-a>.28||Math.abs(a+b)>.17) return;
      const z=(a+b)/2+offset*(b-a), h=Math.min(.034,(b-a)*.19);
      const row=Array.from({length:37},(_,j)=>{
        const u=sign*.5+(j-18)*.01, c=rgb(patch(u,z,.011,h,3));
        return {u,c,l:y(c)};
      });
      const core=row.slice(10,27).sort((a,b)=>a.l-b.l)[0];
      const band=row.filter(r=>Math.abs(r.u-core.u)>.032&&Math.abs(r.u-core.u)<.078&&r.l<230);
      const flanks=[row.slice(0,8),row.slice(-8)].map(a=>rgb(a.filter(r=>r.l<244).map(r=>r.c),.74));
      const ink=rgb(band.map(r=>r.c),.42),sideLight=Math.min(...flanks.map(y));
      if(band.length<4||!(sideLight-y(ink)>19&&sideLight-core.l>29&&y(ink)<169))return;
      return {ink,white:rgb(flanks),u:core.u-sign*.5,contrast:sideLight-y(ink)};
    }
    // Seek the most clearly exposed row within the aperture on both sides.
    // The darkest row may be upper lashes. Rank by bilateral flank contrast.
    const candidates=[0,.16,-.16].map(offset=>sides.map(s=>eye(s,offset)))
      .filter(a=>a.every(Boolean)&&Math.abs(a[0].u-a[1].u)<.095&&diff(...a.map(e=>e.ink))<56);
    const quality=a=>Math.min(...a.map(e=>e.contrast));
    const eyes=candidates.sort((a,b)=>quality(b)-quality(a))[0];
    const irisOK=!!eyes;
    // Only a weak correction, and only when both sclerae provide comparable
    // bright, low-chroma references. No universal target complexion.
    const white=irisOK&&rgb(eyes.map(e=>e.white));
    const balance=white&&y(white)>118&&spread(white)<48&&diff(...eyes.map(e=>e.white))<53;
    const gains=balance?white.map(v=>clamp((y(white)/v)**.62,.92,1.08)):[1,1,1];
    const adjust=(c,scale=1)=>c.map((v,i)=>v*gains[i]*scale);
    const cast=balance?'双眼亮部轻校色':'保留现场光色';
    if(skinOK) {
      // The viewer adds blush on top of the swatch. Compensate only for
      // the broad default cheek flush, never change the user's blush dial.
      const skin=adjust(base,1+.12*asym).map((v,i)=>v*[.966,1.043,1.008][i]);
      set('skin','两侧面颊去除阴影和高光，'+cast,.87-asym*.47,
        {skinPreset:'custom',skinColor:hex(skin)});
    } else set('skin','偏色、曝光或遮挡过重');
    if(irisOK) {
      const color=adjust(rgb(eyes.map(e=>e.ink)),.87);
      set('iris','双眼暗芯两侧均见较亮眼白，避开瞳孔与反光',
        .55+Math.min(...eyes.map(e=>e.contrast))*.0022,{irisPreset:'custom',irisColor:hex(color)});
    } else set('iris','眼裂或双侧明暗不清');
    const {mouthL:ml,mouthR:mr,upper,lower,seam}=points;
    if(valid(ml)&&valid(mr)&&skinOK) {
      const [l,t]=local(ml),[r,b]=local(mr),width=r-l;
      const [x,z]=valid(seam)?local(seam):[(l+r)*.5,(t+b)*.5];
      const gap=valid(upper)&&valid(lower)?local(lower)[1]-local(upper)[1]:.19;
      const bands=sides.map(s=>[-1,1].flatMap(dir=>
        patch(x+s*width*.17,z+(b-t)*s*.17+dir*gap*.225,width*.128,gap*.143)
          .filter(c=>y(c)>lum*.46&&y(c)<Math.min(240,lum*1.52)&&red(c)>red(base)+.027&&
            (c[2]-c[1])/(y(c)+20)>(base[2]-base[1])/(lum+20)+.012)));
      if (width>.35&&width<1.19&&z>.69&&z<1.56&&gap>.048&&gap<.38&&Math.abs(x)<.36&&
          bands.every(a=>a.length>=24)&&diff(...bands.map(a=>rgb(a)))<55) {
        const c=adjust(rgb(bands.flat(),.56));
        set('lip','唇线两侧相对面颊偏红，剔除唇缝与高光',.58+Math.min(...bands.map(a=>a.length))/1150,
          {lipColor:hex(c),lipAmount:integer(58+115*(red(c)-red(base)),55,89)});
      } else set('lip','唇缘、色差或口部遮挡不清');
    }
    // Estimate brow centreline and density relative to the *local* skin
    // above and below the ridge. Bilateral agreement rejects stray hairs.
    function brow(s) {
      const cols=[];
      for(let i=0;i<27;i++){
        const u=s*(.255+i*.021);
        const row=Array.from({length:38},(_,j)=>sample(u,-.088-.01*j));
        if(row.some(c=>!c)) continue;
        // Symmetric local shoulders remove gradual illumination changes.
        // Reject one-sided edges such as bangs, rims or cast shadows.
        const level=row.map(y);
        let k=0,best=.077,ref=0;
        for(let j=7;j<=30;j++) {
          const lo=q(level.slice(j-7,j-3),.75), hi=q(level.slice(j+4,j+8),.75);
          const local=.25*(lo+hi)+.5*Math.min(lo,hi);
          const score=1-level[j]/local;
          if(local>.54*lum&&score>best&&level[j]<.977*Math.min(lo,hi)){
            k=j;best=score;ref=local;
          }
        }
        if(!k)continue;
        let weight=0,h=0;
        for(let j=k-4;j<=k+4;j++){
          const a=Math.max(0,1-level[j]/ref-.042);
          weight+=a; h+=j*a;
        }
        if(weight<.124||level[k-4]+level[k+4]-2*level[k]<.058*ref)continue;
        cols.push({i,h:h/weight,ink:row[k],weight});
      }
      const part=(a,b)=>q(cols.filter(c=>c.i>=a&&c.i<b).map(c=>c.h));
      const head=part(0,11), peak=part(10,20), tail=part(18,27);
      if(cols.length<13||!Number.isFinite(head+peak+tail)||
          q(cols.map(c=>Math.abs(c.h-peak)),.75)>6)return;
      return {ink:rgb(cols.map(c=>c.ink),.28),strength:q(cols.map(c=>c.weight)),
        rise:peak-head,tip:tail-head,coverage:cols.length/27,peak};
    }
    const pair=sides.map(brow);
    if(d>=60&&skinOK&&pair.every(Boolean)&&Math.abs(pair[0].peak-pair[1].peak)<6&&
        Math.abs(pair[0].rise-pair[1].rise)<5&&diff(...pair.map(b=>b.ink))<80){
      const mean=k=>(pair[0][k]+pair[1][k])*.5;
      const flat=mean('rise')<4.4, strength=mean('strength');
      const soft=flat&&strength<3.4;
      const fibre=rgb(pair.map(b=>b.ink));
      // Dark resolved hairs already show their dye. Dilute pale samples
      // less when the local contrast comes from isolated fine tips.
      const ink=adjust(fibre,clamp(1.27-.92*y(fibre)/lum,.58,1.09));
      set('brow','双侧眉带的局部明暗、覆盖与眉峰走势一致',.47+.37*mean('coverage'),
        {browStyle:soft?'softFlat':flat?'straight':'natural',browColor:hex(ink),
          browDensity:integer(21+strength*11,22,86),browWidth:integer((strength-2)*8,-23,21),
          browArch:integer((mean('rise')-(flat?2:6))*9,-46,46),
          browTail:integer((mean('tip')+3)*7,-42,48)});
    } else set('brow','双侧眉带不连续或有遮挡');
    // Follow forehead-to-hair transitions upward. A dark backdrop alone
    // lacks a verified skin boundary and crown or a textured fringe.
    const columns=[];
    for(let i=-15;i<=15;i++){
      const u=i*.044, row=[];
      for(let j=0;j<66;j++)row.push(sample(u,-.39-j*.024));
      let start=0;
      while(start<15&&!(row[start]&&y(row[start])>.71*lum&&diff(chroma(row[start]),chroma(base))<.26))start++;
      if(start===15)continue;
      let end=start+1;
      const dark=c=>c&&y(c)<lum*.61&&spread(c)<Math.max(38,y(c)*.58);
      while(end<43&&!row.slice(end,end+4).every(dark))end++;
      if(end>=43)continue;
      let k=end;
      while(k<row.length&&dark(row[k])) k++;
      if(k-end<6)continue;
      const block=row.slice(end,k);
      const edge=.39+.024*end;
      if(edge<.48||edge>1.35)continue;
      columns.push({u,edge,block,top:row[k]&&row[k+1]&&!dark(row[k+1]) ? .39+.024*k : null});
    }
    const centre=columns.filter(c=>Math.abs(c.u)<.48);
    const coverage=centre.length/21;
    const pigment=centre.flatMap(c=>c.block);
    const boundary=centre.map(c=>c.edge), depth=q(boundary);
    const tips=q(boundary,.88)-q(boundary,.12);
    const crowns=centre.map(c=>c.top).filter(Boolean);
    const varied=q(pigment.map(y),.88)-q(pigment.map(y),.12);
    if(skinOK&&coverage>=.6&&columns.length>=18&&varied>4&&
        sides.every(s=>columns.filter(c=>s*c.u>.31).length>=4)&&
        (crowns.length>=8||tips>.046||varied>14)){
      const values={hairColor:hex(adjust(rgb(pigment,.53)))};
      const low=depth<.91&&tips>.046;
      const visible=crowns.length>=8&&q(crowns)>1.23&&q(crowns)<1.94;
      if((visible||low)&&tips<.44){
        Object.assign(values,{hairStyle:low?'texture':'taper',
          hairLength:integer((low ? .785 : 1.04)*220-depth*220,-58,55),
          hairLayers:integer(50+tips*110,54,88),wisps:integer(39+tips*78,43,76)});
        if(visible)values.hairVolume=integer((q(crowns)-1.82)*220,-66,33);
      }
      set('hair',values.hairStyle?(visible?'可见额缘与顶部明暗边界，仅推荐正面轮廓':'仅据额前参差边缘试短刘海，头顶未测'):
        '可见连续深色发区，轮廓不足，仅取色',.53+.24*coverage,values);
    } else set('hair','选区内发际或顶部纹理不足');
    return answer('按可见区域估计，可逐项试用，光照会影响颜色');
  }
  window.FMPhotoLook=Object.freeze({suggest});
})();
