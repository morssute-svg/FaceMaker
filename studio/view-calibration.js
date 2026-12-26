/* Single-view image evidence for a user-labelled oblique or profile.
 * Coordinates always refer to the displayed, upright ImageData. */
(() => {
  'use strict';
  const marks = ['eye','tip','chin','ear','base','chinFront','root','ala','mouth',
    'upper','seam','lower','jaw','submental','neckFold'];
  function valid(im) {
    return Number.isSafeInteger(im?.width) && Number.isSafeInteger(im.height) &&
      im.width > 0 && im.height > 0 && ArrayBuffer.isView(im.data) && im.data.BYTES_PER_ELEMENT === 1 &&
      im.data.length === im.width*im.height*4;
  }

  const round=Math.round, abs=Math.abs, min=Math.min, max=Math.max;
  function quantile(array,q=.5) {
    return array.sort((a,b)=>a-b)[Math.floor(q*array.length)] ?? 0;
  }
  // No descriptors survive this call. Use paired picture samples, not fitted points.
  function repeat(a,b) {
    if (!valid(b) || abs(a.width*b.height/(a.height*b.width)-1)>.015) return '';
    let match=0, mirror=0;
    for (let v=0;v<23;v++) for (let u=0;u<23;u++) {
      const idx=im=>4*(Math.floor((v+.5)*im.height/23)*im.width+Math.floor((u+.5)*im.width/23));
      const i=idx(a),j=idx(b),k=j+4*(b.width-1-2*Math.floor((u+.5)*b.width/23));
      for (let c=0;c<4;c++) {
        match+=abs(a.data[i+c]-b.data[j+c]);
        mirror+=abs(a.data[i+c]-b.data[k+c]);
      }
    }
    return min(match,mirror)<23*23*3 ? (match<=mirror?'重复':'镜像') : '';
  }

  // Normalize internally to a left-facing profile. The same inverse transform
  // handles manual seeds and the final points, including non-integral crops.
  function raster(image,box,flip) {
    const scale=min(1,640/max(box.width,box.height));
    const w=round(box.width*scale), h=round(box.height*scale), n=w*h;
    const sx=box.width/w,sy=box.height/h;
    const toX=x=>box.x+(flip?w-.5-x:x+.5)*sx;
    const toY=y=>box.y+(y+.5)*sy;
    const from=p=>({x:flip?w-.5-(p.x-box.x)/sx:(p.x-box.x)/sx-.5,y:(p.y-box.y)/sy-.5});
    const lum=new Float32Array(n),red=new Float32Array(n),warm=new Float32Array(n);
    const rgb=new Uint8Array(3*n);
    const samples=[], hues=[], border=[[],[],[]];
    for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
      const i=y*w+x, j=4*(Math.floor(toY(y))*image.width+Math.floor(toX(x)));
      const a=image.data[j+3]/255;
      for (let c=0;c<3;c++) rgb[3*i+c]=a*image.data[j+c]+(1-a)*232;
      const r=rgb[3*i],g=rgb[3*i+1],b=rgb[3*i+2];
      lum[i]=(r+g*2+b)/4;
      warm[i]=(r-b)*255/(r+b+40);
      red[i]=(r-2*g+b)*255/(r+g+b+40);
      if (i%7===0 && warm[i]>23 && lum[i]>40) { samples.push(lum[i]); hues.push(red[i]); }
      if (x<3 && y>h*.12 && y<h*.92) for (let c=0;c<3;c++) border[c].push(rgb[3*i+c]);
    }
    const bg=border.map(b=>quantile(b));
    const contrast=i=>abs(rgb[i*3]-bg[0])+abs(rgb[i*3+1]-bg[1])+abs(rgb[i*3+2]-bg[2]);
    const edge=new Float32Array(h).fill(NaN), offsets=[];
    let sharp=0;
    for (let y=0;y<h;y++) {
      const row=y*w;
      offsets.push(contrast(row+1));
      for (let x=1;x<w-4;x++) {
        if (contrast(row+x)<46 || contrast(row+x+1)<46 || contrast(row+x+3)<46) continue;
        if (x>=3) {
          edge[y]=x;
          if (contrast(row+x+1)-contrast(row+x-2)>65) sharp++;
        }
        break;
      }
    }
    const Y=(x,y)=>x<0||y<0||x>w-1||y>h-1?NaN:lum[round(y)*w+round(x)];
    return {w,h,toX,toY,from,Y,lum,red,warm,edge,contrast,sharp,
      noise:quantile(offsets,.75),light:quantile(samples),tone:quantile(hues),count:samples.length*7};
  }

  // 8-connected patches. Only measured extrema and contour medians are
  // returned. Keep small disconnected marks out of the candidate search.
  function patches(field, eye) {
    const {w,h,lum,warm,red,edge,tone,light}=field;
    const mask=new Uint8Array(w*h), todo=new Int32Array(w*h), list=[];
    for (let y=1;y<h-1;y++) {
      if (!Number.isFinite(edge[y])) continue;
      for (let x=edge[y]+(eye?3:0);x<w-1;x++) {
        const i=y*w+x;
        mask[i]=eye ? (warm[i]<31 || lum[i]<light*.55) :
          warm[i]>27 && red[i]>tone+max(7,tone*.58);
      }
    }
    const dirs=[-1,1,-w,w,-w-1,-w+1,w-1,w+1];
    for (let i=0;i<mask.length;i++) {
      if (!mask[i]) continue;
      let a=w,b=0,t=h,d=0,low=255,high=0,k=1,white=0;
      todo[0]=i; mask[i]=0;
      for (let j=0;j<k;j++) {
        const cur=todo[j],x=cur%w,y=Math.floor(cur/w);
        a=min(a,x); b=max(b,x); t=min(t,y); d=max(d,y);
        low=min(low,lum[cur]); high=max(high,lum[cur]);
        if (warm[cur]<30 && lum[cur]>light*.53) white++;
        for (const dir of dirs) if (mask[cur+dir]) {mask[cur+dir]=0;todo[k++]=cur+dir;}
      }
      if (k<12 || b-a+1>.62*w || d-t+1>.28*h) continue;
      // Dark brows may touch the lid in a downsampled frame. Keep only the
      // horizontal run crossing visible sclera, without chasing the pupil.
      if (eye && white>=3) {
        const ys=[];
        for (let j=0;j<k;j++) {
          const u=todo[j];
          if (warm[u]<30 && lum[u]>light*.53) ys.push(Math.floor(u/w));
        }
        const center=quantile(ys), radius=max(2,quantile(ys,.96)-quantile(ys,.04));
        if (abs((d+t)/2-center)>.7*radius) {
          let length=0;
          a=w;b=0;t=h;d=0;
          for (let j=0;j<k;j++) {
            const cur=todo[j],x=cur%w,y=Math.floor(cur/w);
            if (abs(y-center)>radius) continue;
            a=min(a,x); b=max(b,x); t=min(t,y); d=max(d,y);
            todo[length++]=cur;
          }
          k=length;
        }
      }
      const width=b-a+1,height=d-t+1;
      if (width<5 || height<3 || k<12 ||
          width<height*(eye ? .65 : .58) || width>height*(eye?6:4.5) ||
          k<.23*width*height || high-low<light*.115 || (eye && white<3)) continue;
      const end=[],top=[],bottom=[];
      for (let j=0;j<k;j++) {
        const x=todo[j]%w,y=Math.floor(todo[j]/w);
        if (x>=b-max(1,width*.06)) end.push(y);
        if (y<=t+height*.08) top.push(x);
        if (y>=d-height*.08) bottom.push(x);
      }
      list.push({x:(a+b)/2,y:(t+d)/2,a,b,t,d,width,height,k,
        corner:quantile(end),top:quantile(top),bottom:quantile(bottom)});
    }
    return list.sort((a,b)=>b.k-a.k).slice(0,18);
  }

  function peak(start,end,fn) {
    let best=-Infinity, index=NaN;
    for (let i=Math.ceil(start);i<=end;i++) {
      const s=fn(i);
      if (s>best) {best=s;index=i;}
    }
    return index;
  }
  function pairs(field,seed,profile) {
    const {edge,h,w}=field;
    const eyes=seed.eye?[seed.eye]:patches(field,true);
    const lips=patches(field,false);
    if (seed.mouth) lips.unshift({...seed.mouth,b:seed.mouth.x,corner:seed.mouth.y,manual:true});
    let best=0, selected;
    for (const eye of eyes) for (const lip of lips) {
      const D=lip.corner-eye.y, delta=(eye.x-lip.b)/D;
      if (D<max(44,h*.105) || D>h*.68 || D>w*.93 || delta<-.23 || delta>.55 ||
          (lip.width && (lip.width<D*.10 || lip.width>D*.89 || lip.height<D*.08 || lip.height>D*.43)) ||
          (eye.width && (eye.width<D*.055 || eye.width>D*.53))) continue;
      if (seed.mouth && Math.hypot(lip.b-seed.mouth.x,lip.corner-seed.mouth.y)>D*.18) continue;
      const mx=edge[round(lip.corner)];
      const near=(lip.b-mx)/D;
      if (!(near>.035 && near<.94) || (lip.a-mx)>.51*D) continue;
      const y=peak(eye.y+.24*D,eye.y+.72*D,i=>-edge[i]);
      const nose=edge[y], eyeGap=(eye.x-nose)/D;
      if (!(eyeGap>.20 && eyeGap<1.4)) continue;
      if (seed.tip && (seed.tip.y<=eye.y || seed.tip.y>=lip.corner ||
          seed.tip.x>eye.x || abs(seed.tip.y-y)>.26*D)) continue;
      const score=(eye.k||D*D*.02)**.25 * (lip.k||D*D*.01)**.25 *
        (1-abs(delta-.14)) * (1-.7*abs(eyeGap-(profile ? .53 : .86)));
      if (score>best) { best=score;selected={eye,lip,D}; }
    }
    return selected;
  }

  function geometry(p,sign) {
    const {eye,tip,ear,base,chin,chinFront,mouth}=p;
    if (tip && (eye && (eye.x-tip.x)*sign<=0 || ear && (ear.x-tip.x)*sign<=0) ||
        ear && eye && (ear.x-eye.x)*sign<=0)
      return '鼻尖、近侧眼或耳前的左右顺序不符，请按画面鼻尖方向改标签并检查镜像。';
    for (const [top,bottom] of [[eye,tip],[eye,base],[tip,base],[base,mouth],[tip,mouth],
        [mouth,chinFront],[base,chinFront],[chinFront,chin],[mouth,chin],[tip,chin],[eye,chin]])
      if (top && bottom && bottom.y<=top.y) return '眼、鼻、嘴和下巴的上下次序不符，请检查点名、旋转和裁剪。';
    if (eye && tip && chin) {
      const d=chin.y-eye.y;
      if ((tip.y-eye.y)/d<.09 || (tip.y-eye.y)/d>.64 || abs(eye.x-tip.x)>d ||
          abs(eye.x-chin.x)>1.1*d) return '眼鼻距离与下巴位置不一致，请核对鼻尖和下巴底，避免点到颈部。';
    }
    return '';
  }

  // No visible eye or lip texture. A clear profile can still supply the
  // bridge, tip and base if both concavities and a smooth arc are visible.
  function silhouette({edge,h,w},seed,put) {
    let best=0;
    for (let d=round(max(44,h*.12));d<min(h*.58,w*.83);d=round(1.2*d)) {
      const r=round(.15*d);
      for (let y=round(.16*h);y<.78*h;y++) {
        const x=edge[y];
        if (!(x<w*.5 && edge[y-1]>=x && edge[y+1]>=x &&
            edge[y-r]-x>.041*d && edge[y+r]-x>.057*d)) continue;
        if (seed.tip && Math.hypot(seed.tip.x-x,seed.tip.y-y)>.095*d ||
            seed.eye && (seed.eye.x<x || seed.eye.y>=y)) continue;
        const a=peak(y-.81*d,y-.27*d,i=>edge[i]-abs(i-y)*.006);
        const b=peak(y+.11*d,y+.39*d,i=>edge[i]-abs(i-y)*.006);
        const upper=min(edge[a]-edge[a-r],edge[a]-edge[a+r]);
        const lower=min(edge[b]-edge[b-r],edge[b]-edge[b+r]);
        if (!(upper>.012*d && lower>.012*d && edge[a]-x>.16*d && edge[b]-x>.081*d)) continue;
        let jump=0;
        for (let i=a;i<=b;i++) jump=max(jump,abs(edge[i]-edge[i-1]));
        const score=upper+lower+edge[b]-x;
        if (jump<max(4,d*.058) && score>best) {
          best=score;
          put('tip',x,y,.6);
          put('base',edge[b],b,.47);
          put('root',edge[a],a,.43);
        }
      }
    }
  }
  function locate(field,seed,profile,warnings) {
    const {w,h,edge,Y,warm,contrast}=field, out={};
    const put=(id,x,y,confidence)=>{
      if (x>=0 && y>=0 && x<w && y<h) out[id]={x,y,confidence};
    };
    const match=field.light>=44 && field.count>=w*h*.024 && pairs(field,seed,profile);
    if (!match) {
      if (profile) silhouette(field,seed,put);
      if (out.tip) warnings.push('眼或唇部不清晰，仅使用可见鼻部轮廓。请检查鼻尖和鼻底，手动补可见的近侧参照。');
      return out;
    }
    const {eye,lip,D}=match;
    const v=eye.y, m=lip.corner;
    const r=max(1,round(.014*D));
    function contour(y) {
      y=round(y);
      const x=edge[y], a=edge[y-r], b=edge[y+r];
      if (max(abs(a-x),abs(b-x))>.12*D) return NaN;
      return (2*x+a+b)/4;
    }
    const first=peak(v+.24*D,v+.71*D,y=>-contour(y));
    let last=first;
    while (last<first+.14*D && contour(last+1)<=contour(first)+.5) last++;
    const nose=round((first+last)/2);
    const tipX=contour(nose);
    const up=contour(nose-.27*D)-tipX, down=contour(nose+.20*D)-tipX;
    if (!Number.isFinite(tipX) || !Number.isFinite(up+down)) return out;
    const raised=up>.064*D && down>.055*D;
    const gap=(eye.x-tipX)/D;
    if ((profile && (gap>1.03 || (!raised && gap>.70))) ||
        (!profile && gap<.64 && raised)) {
      warnings.push('近侧眼与鼻尖的间距和角度不符，请检查斜侧、近侧面标签和近侧眼。');
      return out;
    }
    if (seed.tip && profile && Math.hypot(seed.tip.x-tipX,seed.tip.y-nose)>.17*D) {
      warnings.push('手动鼻尖与外轮廓相距较远，请核对方向或重新框选。');
      return out;
    }
    if (eye.width) put('eye',eye.x,eye.y,.73);
    if (lip.width) put('mouth',lip.b,m,.74);

    if (profile && raised) {
      // A projecting nose must turn back toward the philtrum before the lip.
      const t=seed.tip?.y??nose;
      const base=peak(t+.09*D,min(m-.135*D,t+.38*D),y=>contour(y));
      const root=peak(v-.22*D,v+.08*D,y=>contour(y));
      if (contour(base)-tipX>.065*D) {
        put('tip',tipX,nose,.84);
        if (base>t+.11*D && base<m-.14*D && contour(base-.085*D)<contour(base)-.007*D)
          put('base',contour(base),base,.64);
      }
      if (root>v-.21*D && root<v+.075*D && contour(root)-contour(root-.13*D)>.009*D &&
          contour(root)-contour(root+.13*D)>.009*D) put('root',contour(root),root,.62);
      if (lip.width && lip.width<.41*D) {
        if (lip.top-edge[lip.t]<.075*D) put('upper',lip.top,lip.t,.68);
        if (lip.bottom-edge[lip.d]<.075*D) put('lower',lip.bottom,lip.d,.68);
      }
    } else if (!profile) {
      oblique(field,match,put);
    }

    // Follow the *external* boundary from below the lower lip to its first
    // rounded knee. Interior shadows cannot be edges of this silhouette.
    const span=max(3,round(.065*D));
    let knee;
    for (let y=round(m+.32*D);y<min(h-span-1,m+.83*D);y++) {
      const x=edge[y],dx=edge[y+span]-x,prev=x-edge[y-span];
      if (!(dx>span*1.36 && dx>prev*1.18 && dx<span*5 && prev>=0 && prev<span*1.6)) continue;
      let maxJump=0,skin=0,curve=0,clean=0;
      for (let j=round(m+.17*D);j<=y+span;j++) {
        const k=edge[j];
        maxJump=max(maxJump,abs(k-edge[j-1]));
        if (warm[j*w+k+span]>18 && Y(k+span,j)>field.light*.39) skin++;
        if (contrast(j*w+k-2)<36) clean++;
        if (j>y-span && k!==edge[j-1]) curve++;
      }
      const rows=y+span-round(m+.17*D)+1;
      if (maxJump<max(4,.086*D) && skin>.8*rows && clean>.83*rows && curve>.65*span &&
          x>lip.b-.59*D && x<lip.b+.45*D) {knee=y;break;}
    }
    if (knee) {
      const end=knee+span;
      const flat=[];
      for (let j=round(m+.235*D);j<knee-.04*D;j++) {
        const rise=abs(contour(j+r*2)-contour(j-r*2));
        if (rise<=max(1,r*.87)) flat.push(j);
      }
      const front=flat.length?quantile(flat):peak(m+.24*D,knee-.05*D,y=>-contour(y));
      if (edge[end]-edge[front]>.083*D && edge[end]-edge[front]<.46*D) {
        // Traverse the first part of the underside by column, so a near
        // horizontal run does not jump directly to the neck in one row.
        let floor=end, last=edge[end], run=edge[end]-edge[knee];
        const limit=min(w-1,edge[end]+round(run*(profile ? .78 : 1.35)));
        for (let x=edge[end];x<=limit;x++) {
          while (floor<h-1 && edge[floor+1]<=x) floor++;
          if (floor>=h-1 || floor>end+span || !(edge[floor+1]>x) ||
              contrast((floor+1)*w+x)>45 || warm[(floor-2)*w+x]<18) break;
          last=x;
        }
        if (last>edge[end]+2) put('chin',last,min(floor,end+span),profile ? .62 : .44);
        if (profile && flat.length>=r && front<knee-.06*D) put('chinFront',contour(front),front,.52);
      }
    }
    if (!out.chin) warnings.push('未见连续的下巴转折。请框全下巴，在转到颏下前手动标底，避开影子、脖子和衣领。');
    earFold(field,match,put);
    return out;
  }

  function earFold({w,Y,warm,light}, {eye,D}, put) {
    // A downward forward-sloping dark fold with adjacent skin on both sides.
    const step=max(2,round(.039*D));
    const candidates=[];
    for (let y=round(eye.y+.125*D);y<eye.y+.5*D;y++)
      for (let x=round(eye.x+.74*D);x<min(w-4*step,eye.x+1.76*D);x++) {
        if (!(warm[y*w+x]>25 && warm[y*w+x+4*step]>22 && warm[y*w+x-2*step]>22 &&
            Y(x,y-3*step)>light*.41 && Y(x+step,y-4*step)>light*.42)) continue;
        let n=0,sum=0;
        for (let j=-2;j<=2;j++) {
          const yy=y+step*j,xx=x-.32*step*j;
          const a=Y(xx-step,yy),b=Y(xx+step*.4,yy),c=Y(xx+3.4*step,yy);
          const q=min(a-b,(c-b)*1.4);
          if (q>light*.033 && b>light*.27) {sum+=q;n++;}
        }
        const score=sum/5;
        if (n>=3 && score>.056*light) candidates.push({x,y,score});
      }
    // The upper helix and rear rim can both score higher than the short
    // fold in front of the canal. Prefer the anterior, lower ridge.
    const hit=candidates.sort((a,b)=>a.x-b.x+(b.y-a.y)*.6+(b.score-a.score)/light*.25*D)[0];
    if (hit) {
      const ridge=candidates.filter(a=>abs(a.x-hit.x)<D*.084 && abs(a.y-hit.y)<D*.245);
      if (ridge.length>=step) put('ear',quantile(ridge.map(a=>a.x),.25),quantile(ridge.map(a=>a.y),.4),.46);
    }
  }

  function oblique({Y,edge,light}, {eye,lip,D}, put) {
    // Nose against cheek. Look for an actual nostril depression and
    // descending alar rim. Do not use the far cheek silhouette as a tip.
    const r=max(2,round(.039*D));
    const pits=[];
    let best=.09*light;
    for (let y=round(eye.y+.38*D);y<lip.corner-.23*D;y++)
      for (let x=edge[y]+r;x<eye.x-D*.12;x++) {
        const b=Y(x,y);
        const depth=min(Y(x,y-r)-b,Y(x,y+r)-b,Y(x-1.6*r,y)-b,Y(x+1.6*r,y)-b);
        if (depth>.09*light) {best=max(best,depth);pits.push({x,y,depth});}
      }
    const pit=pits.filter(p=>p.depth>.64*best).sort((a,b)=>b.x-a.x)[0];
    if (!pit) return;
    const {x,y}=pit;
    const end=peak(x+.05*D,min(eye.x-.06*D,x+.26*D),i=>
      (Y(i+r,y)-Y(i,y))+(Y(i+r,y+r)-Y(i,y+r)));
    if (Y(end+r,y)-Y(end,y)>light*.052 && end<eye.x-.07*D) {
      const shoulder=peak(y-2*r,y,j=>Y(end+r,j)-Y(end,j));
      const rim=peak(y-2*r,shoulder,j=>Y(end+2*r,j)-Y(end+r,j));
      put('ala',end,(shoulder+rim)*.5,.47);
    }
    let ridge,contrast=.033*light;
    for (let j=y-round(.15*D);j<y-.052*D;j++) {
      const i=peak(max(edge[j]+1,x-.37*D),x-.155*D,u=>Y(u+r,j)-Y(u,j));
      const score=Y(i+r,j)-Y(i,j);
      if (score>contrast && i>edge[j]+1) {ridge={x:i+r*.5,y:j};contrast=score;}
    }
    if (ridge) put('tip',ridge.x,ridge.y,.46);
  }
  function suggest(image, kind, rect, options = {}) {
    const warnings=[], points={};
    const result=(ok,message)=>{
      const accepted=Object.values(points);
      const confidence=ok ? accepted.reduce((s,p)=>s+p.confidence,0)/max(6,accepted.length) : 0;
      return {ok,points,warnings,message,confidence};
    };
    if (options?.signal?.aborted) return result(false,'已取消。');
    if (!valid(image)) return result(false,'请重新读取正向图片或视频帧。');
    if (typeof kind!=='string' || !/^(left|right)(45|90)$/.test(kind))
      return result(false,'请选择鼻尖在画面中朝左或朝右的斜侧或近侧面。');
    const {x,y,width,height}=rect ?? {x:0,y:0,width:image.width,height:image.height};
    if (![x,y,width,height].every(Number.isFinite) || x<0 || y<0 || width<1 || height<1 ||
        x+width>image.width || y+height>image.height) return result(false,'请在画面内重新框选一张完整的脸。');
    const input=options?.points || options?.anchors || {};
    const skip=new Set(Array.isArray(options?.skip)?options.skip:[]);
    for (const id of marks) {
      const p=input[id];
      if (p===null || p?.visible===false || p?.occluded===true) skip.add(id);
      if (!p || skip.has(id) || p.manual===false) continue;
      if (![p.x,p.y].every(Number.isFinite) || p.x<x || p.y<y || p.x>=x+width || p.y>=y+height)
        return result(false,'手动点超出选区，请扩大范围或删除越界点。');
      points[id]={x:p.x,y:p.y,manual:true,confidence:1};
    }
    const flip=kind.startsWith('right'), profile=kind.endsWith('90');
    const issue=geometry(points,flip?-1:1);
    if (issue) return result(false,issue);
    if (Array.isArray(options?.peers)) for (const peer of options.peers) {
      const dup=repeat(image,peer);
      if (dup) return result(false,'与已选图片可能'+dup+'，请改用另一角度或其他时间的清晰帧。');
    }
    const manual=Object.keys(points).length;
    if (options?.manualOnly) return result(!!manual,'仅保留手动标记，请跳过不可见处。');
    if (width<104 || height<130 || width/height>4 || height/width>4)
      return result(false,'选区过小或过窄。请换高清图，框住一张脸并留出鼻尖和下巴外的空隙。');
    const field=raster(image,{x,y,width,height},flip);
    if (field.noise>40) return result(false,'鼻尖一侧的背景有干扰，请核对画面左右方向，收紧选区并保留一圈干净背景。');
    if (field.sharp<.18*field.h)
      return result(false,'明暗、颜色或边缘不够清晰。请换清晰、光照均匀的帧或直接手动标点。');
    const seeds=Object.fromEntries(Object.entries(points).map(([k,p])=>[k,field.from(p)]));
    const found=locate(field,seeds,profile,warnings);
    if (!Object.keys(found).length) return result(false,
      '未能确认近侧眼和口鼻轮廓。请核对鼻尖在画面中的左右方向，框住单脸，或先手动点近侧眼和嘴角。');
    for (const [id,p] of Object.entries(found)) {
      if (skip.has(id) || points[id]) continue;
      points[id]={x:field.toX(p.x),y:field.toY(p.y),manual:false,confidence:p.confidence};
      if (geometry(points,flip?-1:1)) {
        delete points[id];
        warnings.push('部分推荐与现有位置矛盾，已跳过。请检查点名和画面方向。');
      }
    }
    const count=Object.keys(points).length;
    if (!points.ear && !skip.has('ear')) warnings.push('耳前不清楚时请跳过，可核对近侧嘴角和鼻翼。');
    if (count<6 || !points.tip || !points.eye || !points.chin)
      warnings.push('请补齐清楚可见的眼、鼻和下巴等标记。联合求解至少需要六个可靠点。');
    return result(!!count,'已保留 '+manual+' 个手动点，推荐 '+(count-manual)+' 个。请核对近侧眼角中点、鼻尖和下巴轮廓，删除被遮挡的点。');
  }
  window.FMViewCalibration=Object.freeze({suggest});
})();
