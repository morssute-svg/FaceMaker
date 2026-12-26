/* Local photo workspace. No persistence, object URLs or image requests. */

(() => {
  'use strict';
  const $ = id => document.getElementById('photo-' + id);
  const dialog = $('dialog'), canvas = $('canvas'), ctx = canvas.getContext('2d');
  const model = document.getElementById('portrait');
  const clamp = (n, a, b) => Math.max(a, Math.min(n, b));
  const frontMarks = window.FMPhotoFit?.landmarks || [];
  let marks=frontMarks, required=marks.filter(m=>m.required);
  const marker = id => marks.find(m => m.id === id);
  // A fit decision is temporary. Keep the original editable marks separate
  // from both the last fit and the user's deliberate removals (skipped).
  function omissionNote(ids) {
    if (!ids?.length) return '';
    const names=frontMarks.filter(m=>ids.includes(m.id)).map(m=>m.label);
    const reason=ids.every(id=>/^(inner|outer|lidTop|lidBottom)[LR]$/.test(id))?
      '与手调眼中心不符':'与其他标记冲突';
    return '已跳过 '+names.length+' 个自动点（'+names.join('、')+'），'+reason+'。灰点仍可编辑，修正后请重新预览。';
  }
  function suggestLook(image,points,box,omitted) {
    const kept=omitted?.length?Object.fromEntries(Object.entries(points).filter(([id])=>!omitted.includes(id))):points;
    try { return window.FMPhotoLook?.suggest(pixels(image),kept,box); } catch {}
  }
  const imageSize = (w,h) => {
    if (w < 80 || h < 80) throw new PhotoError('图片太小，请选宽高至少 80 像素的清晰照片。');
    if (w > 10000 || h > 10000 || w*h > 32000000)
      throw new PhotoError('图片过大，请缩到 3200 万像素以内，且每边不超过 10000 像素。');
  };
  class PhotoError extends Error {}

  // Inspect dimensions before allocating a decoded surface. Check the actual
  // WebP bitstream as well as its optional extended canvas.
  function checkHeader(bytes) {
    const d = new DataView(bytes);
    const u8 = i => d.getUint8(i), u16 = i => d.getUint16(i), le = i => d.getUint32(i,true);
    const tag = i => String.fromCharCode(u8(i),u8(i+1),u8(i+2),u8(i+3));
    if (d.getUint32(0) === 0x89504e47 && d.getUint32(4) === 0x0d0a1a0a && tag(12) === 'IHDR') {
      imageSize(d.getUint32(16),d.getUint32(20));
      for (let i=8; i+12<=d.byteLength; i+=12+d.getUint32(i)) {
        if (tag(i+4)==='acTL') throw new PhotoError('请选择静态 PNG。');
        if (tag(i+4)==='IDAT') return;
      }
    } else if (tag(0)==='RIFF' && tag(8)==='WEBP') {
      for (let i=12; i+8<=d.byteLength; ) {
        const type=tag(i), len=le(i+4), p=i+8;
        if (p+len>d.byteLength) break;
        if (type==='ANIM' || type==='ANMF' || (type==='VP8X' && (u8(p)&2))) throw new PhotoError('请选择静态 WebP。');
        if (type==='VP8X') imageSize(1+(le(p+4)&0xffffff),1+(le(p+7)&0xffffff));
        if (type==='VP8 ') return imageSize(d.getUint16(p+6,true)&16383,d.getUint16(p+8,true)&16383);
        if (type==='VP8L') return imageSize((le(p+1)&16383)+1,((le(p+1)>>>14)&16383)+1);
        i=p+len+(len&1);
      }
    } else if (u16(0)===0xffd8) {
      for (let i=2; i<d.byteLength && u8(i)===255;) {
        while (u8(i)===255) i++;
        const k=u8(i++), len=u16(i);
        if (len<2 || k===0xda || k===0xd9) break;
        if ([0xc0,0xc1,0xc2].includes(k)) return imageSize(u16(i+5),u16(i+3));
        i+=len;
      }
    }
    throw new PhotoError('无法识别图片。请选择设备上的 JPEG、PNG 或 WebP 静态照片。');
  }

  function surface(w,h) {
    const c=document.createElement('canvas');
    c.width=w; c.height=h;
    return c;
  }
  const release = c => { if (c) c.width=c.height=0; };
  const pixels = c => c.getContext('2d').getImageData(0,0,c.width,c.height);
  function trim(c,part) {
    // Look only for near-black edge bands. Use a small copy for responsiveness.
    const factor=Math.min(1,420/Math.max(c.width,c.height));
    const w=Math.round(c.width*factor), h=Math.round(c.height*factor);
    const small=surface(w,h);
    small.getContext('2d').drawImage(c,0,0,w,h);
    const {data}=pixels(small);
    release(small);
    let left=0, right=w, top=part===2?Math.floor(h/2):0, bottom=part===1?Math.ceil(h/2):h;
    const black=(i,n,stride)=>{
      let count=0;
      for (;n>0;n--,i+=stride) if (Math.max(data[i],data[i+1],data[i+2])>28 && ++count>2) return false;
      return true;
    };
    while(top<bottom && black(4*top*w,w,4)) top++;
    while(bottom>top && black(4*(bottom-1)*w,w,4)) bottom--;
    while(left<right && black(4*(top*w+left),bottom-top,4*w)) left++;
    while(right>left && black(4*(top*w+right-1),bottom-top,4*w)) right--;
    if (right-left<w*.2 || bottom-top<h*.12) {
      left=0; right=w; top=part===2?Math.floor(h/2):0; bottom=part===1?Math.ceil(h/2):h;
    }
    return rect(left*c.width/w,top*c.height/h,right*c.width/w,bottom*c.height/h);
  }
  const rect = (x,y,r,b) => ({x:Math.min(x,r),y:Math.min(y,b),width:Math.abs(x-r),height:Math.abs(y-b)});

  // All photo state belongs to one invocation. Test identity again after every
  // await so that late decodes never populate the next invocation.
  let s=null;
  async function decode(file,active) {
    let bitmap,c;
    try {
      if (!file.size || file.size>20*1024*1024) throw new PhotoError('文件为空或超过 20 MB。请重新选择。');
      checkHeader(await file.arrayBuffer());
      if (!active()) return;
      bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});
      if (!active()) return;
      const {width,height}=bitmap;
      imageSize(width,height);
      const ratio=Math.min(1,2048/Math.max(width,height));
      c=surface(Math.round(width*ratio), Math.round(height*ratio));
      const g=c.getContext('2d',{willReadFrequently:true});
      g.fillStyle='#808080'; g.fillRect(0,0,c.width,c.height);
      g.drawImage(bitmap,0,0,c.width,c.height);
      return c;
    } catch (e) {
      release(c);
      throw e instanceof PhotoError?e:new PhotoError('无法解码图片。文件可能损坏，请重新选择 JPEG、PNG 或 WebP 静态照片。');
    } finally {
      bitmap?.close();
    }
  }
  async function open(file,doc) {
    if (s) return;
    const job=s={doc, step:1, busy:true, image:null, pan:false, points:{}, edits:[], overlay:true};
    dialog.showModal();
    refresh('正在本地读取照片…');
    try {
      const image=await decode(file,()=>s===job);
      if (s!==job) return release(image);
      s.image=image;
      s.busy=false;
      autoBox(0);
    } catch (e) {
      if (s!==job) return;
      close(false);
      document.getElementById('photo-error').textContent=e instanceof PhotoError?e.message:
        '无法解码图片。文件可能损坏，请重新选择 JPEG、PNG 或 WebP 静态照片。';
      document.getElementById('photo-failure').showModal();
    }
  }
  function clearPreview() {
    if (s.choiceState) s.choices=s.choiceState();
    if (s.multi) s.multi.remember(s.choices);
    s.choiceState=null;
    window.FMPhotoChoices.clear();
    model.style.clipPath=model.style.opacity='';
    delete dialog.dataset.blend;
    $('opacity').value=50;
    s.blend=false;
    s.aligned=false;
    s.result=null;
    s.register=null;
  }
  function restoreModel() {
    clearPreview();
    if (model.parentElement===$('model')) {
      document.getElementById('stage').prepend(model);
      s.doc.revert();
    }
  }
  function close(accept,exit=false) {
    if (!s) return;
    const multi=s.multi;
    if (s.edit) {
      if (s.image!==s.edit.image) release(s.image);
    } else if (accept) {
      try { s.doc.accept(); }
      catch { refresh('暂时无法采用，请检查三维预览或取消返回。'); return; }
      clearPreview();
      document.getElementById('stage').prepend(model);
    } else restoreModel();
    if (!multi) release(s.image);
    release(canvas);
    s=null;
    $('empty').hidden=$('reselect').hidden=$('full-box').hidden=true;
    $('shrink').hidden=$('restore').hidden=true;
    for (const id of ['deviation','note','progress','hint']) $(id).textContent='';
    $('optional').open=false;
    for (const b of dialog.querySelectorAll('[data-mark]')) {
      delete b.dataset.state;
      b.textContent=marker(b.dataset.mark).label;
      b.removeAttribute('title');
      b.setAttribute('aria-pressed','false');
    }
    dialog.close();
    if (multi) {
      useMarks(frontMarks);
      multi.finish(accept,exit);
    }
  }
  dialog.oncancel=e=>{e.preventDefault(); close(false,true);};
  $('cancel').onclick=()=>close(false,true);
  window.addEventListener('pagehide',()=>close(false,true));
  document.querySelector('#photo-failure button').onclick=()=>document.getElementById('photo-failure').close();

  function refresh(note='') {
    const {step,busy}=s;
    dialog.dataset.step=step;
    dialog.setAttribute('aria-busy', busy);
    dialog.querySelectorAll('li').forEach((item,i)=>{
      if (i+1===step) item.setAttribute('aria-current','step');
      else item.removeAttribute('aria-current');
    });
    for (const b of dialog.querySelectorAll('button:not(#photo-cancel)')) b.disabled=busy;
    $('crop').hidden=$('rotate').hidden=step!==1;
    $('full-box').hidden=step!==1||!!s.multi||!s.image;
    $('reselect').hidden=$('restore').hidden=step!==1||!s.reframe;
    $('empty').hidden=$('shrink').hidden=true;
    $('mark').hidden=step!==2;
    $('check').hidden=$('model').hidden=$('overlay').hidden=step!==3;
    $('blend').hidden=$('front').hidden=step!==3;
    $('alpha').hidden=step!==3||!s.blend;
    $('back').textContent=step===1?'手动定位':step===2?'重选范围':'返回修点';
    $('next').textContent=step===1?'建议定位':step===2?'生成预览':'采用脸型';
    $('pan').hidden=step===3;
    if (s.edit) {
      $('next').textContent=step===1?'建议定位':'保留标记';
      $('back').textContent=step===1?'手动定位':'重选范围';
    }
    if (s.multi) s.multi.refresh?.(step,busy);
    $('note').textContent=note;
    $('note').scrollTop=0;
    if (step===2) syncPoints();
    dialog.querySelector('.photo-info').scrollTop=0;
    draw();
  }

  function autoBox(part) {
    s.box=trim(s.image,part);
    home(false);
    const tall=s.box.height>s.box.width*1.85;
    refresh(tall?'画面较长。如果是拼图，请分开选择上半张或下半张。':'');
  }
  $('top-half').onclick=()=>autoBox(1);
  $('bottom-half').onclick=()=>autoBox(2);
  $('auto-box').onclick=()=>autoBox(0);
  $('full-box').onclick=()=>{
    if (!s?.image || s.multi || s.step!==1 || s.busy || s.drag) return;
    s.box=rect(0,0,s.image.width,s.image.height);
    refresh('已恢复整张照片的范围。请核对选框。');
    home(false);
  };
  $('rotate').onclick=()=>{
    if (!s?.image || s.step!==1 || s.busy || s.drag) return;
    s.reframe=null;
    const old=s.image;
    const oldHeight=old.height;
    s.image=surface(old.height,old.width);
    const g=s.image.getContext('2d',{willReadFrequently:true});
    g.translate(old.height,0);
    g.rotate(Math.PI/2);
    g.drawImage(old,0,0);
    if (old!==s.edit?.image) release(old);
    if (s.edit) {
      for(const [id,p] of Object.entries(s.points)) s.points[id]={...p,x:oldHeight-p.y-1,y:p.x};
      s.edits=[];
    }
    autoBox(0);
  };
  const scale=()=>{
    const b=s.step===3?s.box:s.image;
    return s.zoom*Math.min(canvas.clientWidth/b.width,canvas.clientHeight/b.height);
  };
  function home(crop) {
    const b=crop?s.box:{x:0,y:0,width:s.image.width,height:s.image.height};
    s.x=b.x+b.width/2; s.y=b.y+b.height/2;
    s.zoom=1;
    if (crop && s.step!==3) s.zoom=clamp(.92*Math.min(canvas.clientWidth/b.width,canvas.clientHeight/b.height)/scale(),1,30);
    s.pan=false;
    draw();
  }
  const local=(x,y)=>({x:s.x+(x-canvas.clientWidth/2)/scale(),y:s.y+(y-canvas.clientHeight/2)/scale()});
  const screen=({x,y})=>({x:(x-s.x)*scale()+canvas.clientWidth/2,y:(y-s.y)*scale()+canvas.clientHeight/2});
  function zoom(factor,x=canvas.clientWidth/2,y=canvas.clientHeight/2) {
    const a=local(x,y);
    s.zoom=clamp(s.zoom*factor,1,30);
    const b=local(x,y);
    s.x+=a.x-b.x; s.y+=a.y-b.y;
    if (s.zoom===1) home(s.step===3);
    else draw();
  }
  $('plus').onclick=()=>zoom(1.4);
  $('minus').onclick=()=>zoom(1/1.4);
  $('reset').onclick=()=>home(false);
  $('focus').onclick=()=>home(true);
  $('pan').onclick=()=>{s.pan=!s.pan;draw();};
  $('overlay').onclick=()=>{s.overlay=!s.overlay;draw();};
  $('front').onclick=()=>{s.aligned=true;home(true);};
  $('blend').onclick=()=>{
    s.blend=!s.blend;s.aligned=true;
    dialog.dataset.blend=s.blend;
    $('blend').setAttribute('aria-pressed',s.blend);
    $('blend').textContent=s.blend?'分屏':'叠看';
    $('alpha').hidden=!s.blend;
    draw();
  };
  $('opacity').oninput=()=>model.style.opacity=$('opacity').value/100;
  function freeView(e) {
    if (s?.step!==3 || !s.aligned || s.blend || e.type==='pointermove'&&!e.buttons) return;
    s.aligned=false;
    draw();
  }
  model.addEventListener('pointermove',freeView);
  model.addEventListener('wheel',freeView,{passive:true});
  // Only a 2D similarity transform is allowed. The solver's projected marks
  // use its best fit, while the comparison camera pins both eye centres.
  function registration(projected,points) {
    const a=projected.eyeL,b=projected.eyeR,p=points.eyeL,q=points.eyeR;
    const x=b.x-a.x,y=b.y-a.y,u=q.x-p.x,v=q.y-p.y,d=x*x+y*y;
    if (!(d>0)) throw Error();
    const k=(u*x+v*y)/d, t=(v*x-u*y)/d;
    return r=>({x:p.x+k*(r.x-a.x)-t*(r.y-a.y),y:p.y+t*(r.x-a.x)+k*(r.y-a.y)});
  }
  function align(w,h,x,y,r,b) {
    $('state').textContent=s.aligned?'同尺度 · 拖动转头':'自由视角 · 已离开对齐';
    $('tips').textContent=s.aligned?
      '双眼按眼角中点对齐。点「叠看」调透明度，分屏可拖动模型转头。单照只能估计可见比例，采用后请在「精调」检查颏下到颈根的过渡。':
      '右侧是自由视角。左图仍显示对齐时的投影。点「恢复对齐」回到照片角度。';
    model.style.opacity=s.blend?$('opacity').value/100:'';
    if (!s.aligned) { model.style.clipPath='';return; }
    model.style.clipPath='inset('+[y,w-r,h-b,x].map(n=>Math.max(0,n)+'px').join(' ')+')';
    const {yaw,pitch}=s.result.pose;
    const ok=s.multi?s.multi.align(s.result.pose,screen,scale(),s.aligned):
      s.doc.align({yaw,pitch,eyeL:screen(s.points.eyeL),eyeR:screen(s.points.eyeR)});
    if (!ok) {
      $('state').textContent='暂时无法对齐';
      $('tips').textContent='当前画面太小或放大过多。请放大窗口、恢复对齐或返回修点。';
      model.style.opacity='0';
    }
  }
  function trace(path,color,dash=[]) {
    if (!path?.length) return;
    ctx.save();
    ctx.setLineDash(dash);
    ctx.beginPath();
    path.forEach((p,i)=>{
      const {x,y}=screen(p);
      if (i) ctx.lineTo(x,y); else ctx.moveTo(x,y);
    });
    ctx.lineWidth=3;ctx.strokeStyle='#121722aa';ctx.stroke();
    ctx.lineWidth=1.6;ctx.strokeStyle=color;ctx.stroke();
    ctx.restore();
  }
  canvas.onwheel=e=>{
    e.preventDefault();
    if (s?.image && !s.busy) zoom(Math.exp(-e.deltaY*(e.deltaMode===0?.0015:.05)),e.offsetX,e.offsetY);
  };
  function draw() {
    if (!s?.image) return;
    const {image,box,step}=s;
    const w=canvas.clientWidth,h=canvas.clientHeight,k=scale();
    if (!k) return;
    const dpr=Math.min(2,devicePixelRatio||1);
    if (canvas.width!==Math.round(w*dpr)) canvas.width=Math.round(w*dpr);
    if (canvas.height!==Math.round(h*dpr)) canvas.height=Math.round(h*dpr);
    ctx.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
    ctx.clearRect(0,0,w,h);
    const bounds=step===3?box:{x:0,y:0,width:image.width,height:image.height};
    const limitX=Math.min(bounds.width/2,w/(2*k)), limitY=Math.min(bounds.height/2,h/(2*k));
    s.x=bounds.x+clamp(s.x-bounds.x,limitX,bounds.width-limitX);
    s.y=bounds.y+clamp(s.y-bounds.y,limitY,bounds.height-limitY);
    const origin=screen({x:0,y:0});
    if (step===3) {
      const {x,y}=screen(box),bw=box.width*k,bh=box.height*k;
      ctx.drawImage(image,box.x,box.y,box.width,box.height,x,y,bw,bh);
      align(w,h,x,y,x+bw,y+bh);
    } else ctx.drawImage(image,origin.x,origin.y,image.width*k,image.height*k);
    $('pan').setAttribute('aria-pressed',s.pan);
    canvas.dataset.pan=s.pan;
    $('overlay').setAttribute('aria-pressed',s.overlay);
    $('legend').hidden=step!==3||!s.overlay;
    if (step===1) {
      const {x,y}=screen(box), bw=box.width*k, bh=box.height*k;
      ctx.fillStyle='#090910a6';
      ctx.beginPath();ctx.rect(0,0,w,h);ctx.rect(x,y,bw,bh);ctx.fill('evenodd');
      ctx.lineWidth=2;ctx.strokeStyle='#ffb38d';ctx.strokeRect(x,y,bw,bh);
      ctx.fillStyle='#ffe1cd';
      for(const u of [x,x+bw]) for(const v of [y,y+bh]) ctx.fillRect(u-5,v-5,10,10);
      const cx=x+bw/2,cy=y+bh/2;
      ctx.fillStyle='#19171caf'; ctx.beginPath();ctx.arc(cx,cy,16,0,2*Math.PI);ctx.fill();
      ctx.fillStyle='white';ctx.font='21px sans-serif';ctx.textAlign='center';ctx.fillText('✥',cx,cy+7);
      return;
    }
    if (step===3 && !s.overlay) return;
    for (const side of ['L','R']) {
      const chain=['cheek','angle','jaw','jowl','chinSide'].map(id=>s.points[id+side]).filter(Boolean);
      if (s.points.chin) chain.push(s.points.chin);
      if (chain.length>=3 && s.points['jowl'+side]) trace(chain,'#fff',[3,4]);
      if (step===3) trace(s.result.outline?.[side]?.map(s.register),'#69fff3');
    }
    const selected=step===2?s.active:null;
    for(const id of Object.keys(s.points).sort((a,b)=>Number(a===selected)-Number(b===selected))) {
      const p=s.points[id], {x,y}=screen(p);
      const dot=selected===id, preview=step===3;
      const skipped=(preview?s.result.omitted:s.omitted)?.includes(id);
      const color=skipped?'#989aa1':preview?(s.result.review?.includes(id)?'#ffad64':'#fff'):p.manual?'#96efbc':p.confidence<.5?'#ffad64':'#fff';
      ctx.strokeStyle='#19191d'; ctx.fillStyle=color; ctx.lineWidth=1.8;
      ctx.beginPath();ctx.arc(x,y,preview?3:4.5,0,2*Math.PI);ctx.fill();ctx.stroke();
      if (dot) {
        ctx.strokeStyle='#ffb38d'; ctx.lineWidth=2;
        ctx.beginPath(); ctx.arc(x,y,9,0,2*Math.PI);ctx.stroke();
        const name=marker(id).label;
        ctx.font='bold 13px "Microsoft YaHei UI",sans-serif';
        const width=ctx.measureText(name).width+18;
        const tx=clamp(x-width/2,0,w-width),ty=y<40?y+12:y-36;
        ctx.fillStyle='#14151beb';ctx.fillRect(tx,ty,width,23);
        ctx.fillStyle='#fff';ctx.textAlign='center';ctx.fillText(name,tx+width/2,ty+16);
      }
      if (preview && !skipped && s.result.projected[id]) {
        const q=screen(s.register(s.result.projected[id]));
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(q.x,q.y);
        ctx.moveTo(q.x-6,q.y);ctx.lineTo(q.x+6,q.y);
        ctx.moveTo(q.x,q.y-6);ctx.lineTo(q.x,q.y+6);
        ctx.lineWidth=3.5;ctx.strokeStyle='#0a2336';ctx.stroke();
        ctx.lineWidth=1.8;ctx.strokeStyle='#69fff3';ctx.stroke();
      }
    }
  }
  new ResizeObserver(draw).observe(canvas);

  function stateOf(p) {
    return !p?'empty':p.manual?'manual':p.confidence<.5?'check':'auto';
  }
  function syncPoints() {
    const missing=required.filter(m=>!s.points[m.id]);
    const weak=marks.filter(m=>s.points[m.id]?.confidence<.5&&!s.omitted?.includes(m.id));
    const count=required.length?'必填 '+(required.length-missing.length)+' / '+required.length:
      '已标 '+Object.keys(s.points).length+' 处 · 建议至少 6 处';
    $('progress').textContent=count+(weak.length?' · '+weak.length+' 处待复核':'')+
      (s.omitted?.length?' · 跳过 '+s.omitted.length+' 点':'');
    const active=marker(s.active);
    const chin=active.id==='chin';
    $('chin').hidden=chin||!s.points.chin||!!missing.length;
    const advice=!chin?'':s.points.chin?'看不清或有两道暗边，先留原点，预览时转头核对。':
      required.length?'看不清请换清晰正面照，侧面照只能辅助核对。':'看不清就留空。';
    const hint=$('hint');
    hint.textContent=active.label+(s.omitted?.includes(active.id)?'（自动点已跳过）':'')+'　'+active.hint+advice;
    const guidance=s.multi?.guidance(s)||'';
    const {cheekL,cheekR}=s.points;
    $('empty').hidden=$('shrink').hidden=!s.offerCrop||!!Object.keys(s.points).length;
    $('guide').hidden=required.length?!!missing.length||!!(cheekL?.manual&&cheekR?.manual):!guidance;
    $('guide').textContent=!required.length?guidance:cheekL&&cheekR?
      '请核对左右颧颊，别把耳廓或发束当脸缘。':
      '缺少颧颊点时转角估计可能不稳。看清才补，看不清就留空。';
    $('remove').disabled=s.busy||!s.points[s.active];
    $('undo').disabled=s.busy||!s.edits.length;
    $('next').disabled=s.busy||(!s.edit&&!!missing.length);
    if (chin && !s.busy) {
      const panel=dialog.querySelector('.photo-info');
      const row=hint.getBoundingClientRect(), bounds=panel.getBoundingClientRect();
      if (row.top<bounds.top || row.bottom>bounds.bottom) panel.scrollTop+=row.top-bounds.top;
    }
    for (const b of dialog.querySelectorAll('[data-mark]')) {
      const id=b.dataset.mark;
      const omitted=s.omitted?.includes(id);
      b.dataset.state=omitted?'omitted':stateOf(s.points[id]);
      b.textContent=marker(id).label+(omitted?' · 已跳过':'');
      b.setAttribute('aria-pressed',s.active===id);
      b.title=marker(id).hint+' '+({empty:'未标记',manual:'已手调',check:'把握较低，请核对',auto:'自动建议',omitted:'自动点已跳过，修正后请重新预览'})[b.dataset.state];
    }
  }
  function useMarks(list) {
    if (list===marks && $('required').childElementCount) return;
    marks=list;
    $('guide').textContent='';
    required=marks.filter(m=>m.required);
    $('required').replaceChildren();
    $('optional').querySelector('div').replaceChildren();
    $('optional').hidden=!required.length;
    for (const m of marks) {
      const b=document.createElement('button');
      b.dataset.mark=m.id;
      b.textContent=m.label;
      b.onclick=()=>{s.active=m.id;s.picked=m.id;s.pan=false;syncPoints();draw();canvas.focus({preventScroll:true});};
      (!required.length||m.required?$('required'):$('optional').querySelector('div')).append(b);
    }
  }
  useMarks(frontMarks);
  $('optional').ontoggle=()=>{
    if(s?.step!==2 || !required.length || $('optional').open || marker(s.active).required) return;
    s.active=(required.find(m=>!s.points[m.id])||required[0]).id;
    syncPoints();draw();
  };
  const within=(p,b)=>p.x>=b.x && p.y>=b.y && p.x<b.x+b.width && p.y<b.y+b.height;
  const manual=p=>({x:clamp(p.x,0,s.image.width-1),y:clamp(p.y,0,s.image.height-1),confidence:1,manual:true});
  function remember(id,previous) {
    s.offerCrop=false;
    s.omitted=null;
    s.edits.push({id,previous,skipped:s.skipped?.has(id)});
    s.skipped?.delete(id);
    if(s.edits.length>100) s.edits.shift();
    $('note').textContent='';
  }
  $('undo').onclick=()=>{
    s.omitted=null;
    const {id,previous,skipped}=s.edits.pop();
    if (skipped) s.skipped?.add(id); else s.skipped?.delete(id);
    if(previous) s.points[id]=previous; else delete s.points[id];
    s.active=id;
    if (required.length&&!marker(id).required) $('optional').open=true;
    $('note').textContent='';
    syncPoints();draw();
  };
  $('remove').onclick=()=>{
    remember(s.active,s.points[s.active]);
    s.skipped?.add(s.active);
    delete s.points[s.active];
    syncPoints();draw();
  };
  canvas.onkeydown=e=>{
    if (!s || s.busy || s.drag || s.step!==2 || !s.points[s.active]) return;
    if (e.key==='Delete') {
      e.preventDefault();
      $('remove').click();
      return;
    }
    const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if (!delta) return;
    e.preventDefault();
    const p=s.points[s.active], n=e.shiftKey?5:1;
    remember(s.active,p);
    s.points[s.active]=manual({x:p.x+n*delta[0],y:p.y+n*delta[1]});
    syncPoints();draw();
  };

  canvas.onpointerdown=e=>{
    if (!s?.image || s.busy || s.drag || !e.isPrimary || (e.button!==0 && e.button!==1)) return;
    const x=e.offsetX,y=e.offsetY,p=local(x,y);
    const d={x,y,p,id:e.pointerId};
    if (s.step===3 || s.pan || e.shiftKey || e.button===1) {
      Object.assign(d,{type:'pan',cx:s.x,cy:s.y});
    } else if (s.step===1) {
      const b=s.box, right=b.x+b.width, bottom=b.y+b.height;
      const r=(e.pointerType==='touch'?23:15)/scale();
      const cornerX=Math.min(Math.abs(p.x-b.x),Math.abs(p.x-right))<=r;
      const cornerY=Math.min(Math.abs(p.y-b.y),Math.abs(p.y-bottom))<=r;
      d.old=b;
      if (cornerX&&cornerY) {
        d.type='resize';
        d.fixed={x:p.x<b.x+b.width/2?right:b.x, y:p.y<b.y+b.height/2?bottom:b.y};
      } else if (Math.hypot(p.x-b.x-b.width/2,p.y-b.y-b.height/2)<r*1.6) d.type='move';
      else {
        d.type='resize';
        d.fixed=manual(p);
      }
    } else {
      let hit=null, dist=e.pointerType==='touch'?20:11;
      for (const [id,pos] of Object.entries(s.points)) {
        const q=screen(pos), r=Math.hypot(x-q.x,y-q.y);
        if (r<dist) {hit=id;dist=r;}
      }
      if (!hit && !within(p,{x:0,y:0,width:s.image.width,height:s.image.height})) return;
      // A missing mark may legitimately be very close to an existing one,
      // especially at the eyelids. Do not steal a deliberate placement.
      if ((!s.edit&&!s.points[s.active]) || s.picked===s.active && hit!==s.active) hit=null;
      s.picked=null;
      if (hit) {
        s.active=hit;
        if (required.length&&!marker(hit).required) $('optional').open=true;
      }
      Object.assign(d,{type:'mark',key:s.active,old:s.points[s.active],hit});
      if (!hit) s.points[s.active]=manual(p);
      syncPoints();draw();
    }
    s.drag=d;
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
    if (!s?.drag || s.drag.id!==e.pointerId) return;
    const d=s.drag, p=local(e.offsetX,e.offsetY), {width:w,height:h}=s.image;
    if (d.type==='pan') {
      s.x=d.cx-(e.offsetX-d.x)/scale();s.y=d.cy-(e.offsetY-d.y)/scale();
    } else if(d.type==='move') {
      const b=d.old;
      s.box={...b,x:clamp(b.x+p.x-d.p.x,0,w-b.width),y:clamp(b.y+p.y-d.p.y,0,h-b.height)};
    } else if(d.type==='resize') {
      s.box=rect(d.fixed.x,d.fixed.y,clamp(p.x,0,w),clamp(p.y,0,h));
    } else if(d.type==='mark' && (e.offsetX!==d.x || e.offsetY!==d.y || s.points[d.key]!==d.old)) {
      s.points[d.key]=manual(p);
    }
    draw();
  };
  function finish(e) {
    if (!s?.drag || s.drag.id!==e.pointerId) return;
    const d=s.drag;
    s.drag=null;
    const cancel=e.type!=='pointerup';
    if (d.type==='mark') {
      if(cancel) {
        if(d.old) s.points[d.key]=d.old;else delete s.points[d.key];
      } else if(s.points[d.key]!==d.old) {
        // A click to inspect or remove an automatic mark must not turn it
        // into high-confidence manual evidence or consume an undo step.
        remember(d.key,d.old);
        if(!d.old && (!required.length||marker(d.key).required)) s.active=(required.length?required:marks).find(m=>!s.points[m.id])?.id||d.key;
        if(!d.old && d.key.endsWith('L') && !marker(d.key).required) {
          const pair=d.key.slice(0,-1)+'R';
          if (marker(pair) && !s.points[pair]) s.active=pair;
        }
      }
      syncPoints();
    } else if (d.type!=='pan') {
      if(cancel || Math.min(s.box.width,s.box.height)<5) s.box=d.old;
      $('note').textContent='';
    }
    draw();
  }
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=finish;

  function startMarking(result) {
    if (s.edit) {
      s.step=2;s.busy=false;s.picked=null;
      s.multi.merge(s,result);
      const priorities=required.length?required:marks;
      s.active=(priorities.find(m=>!s.points[m.id])||marks.find(m=>s.points[m.id]?.confidence<.5)||priorities[0]).id;
      if (required.length&&!marker(s.active).required) $('optional').open=true;
      refresh(s.notice);
      return home(true);
    }
    s.reframe=null;
    s.step=2;s.busy=false;s.points={};s.edits=[];s.choices=null;s.picked=null;
    for (const m of marks) {
      const p=result?.points?.[m.id];
      if (p && Number.isFinite(p.confidence) && within(p,{x:0,y:0,width:s.image.width,height:s.image.height})) {
        s.points[m.id]={x:p.x,y:p.y,manual:false,confidence:p.confidence};
      }
    }
    s.active=(required.find(m=>!s.points[m.id])||required.find(m=>s.points[m.id].confidence<.5)||required[0]).id;
    const {box,image}=s;
    s.offerCrop=result?.ok===false && !Object.keys(s.points).length &&
      box.x===0 && box.y===0 && box.width===image.width && box.height===image.height &&
      /^(鼻口纹理或双侧结构不清|未找到清晰的一对眼睛)/.test(result.message);
    const note=result?[!result.ok||result.confidence<.5?'把握较低，请手动复核。':'',...(result.warnings||[]),result.message]:['依提示点照片。七点即可尝试预览，颧颊看清才补。'];
    refresh([...new Set(note.filter(Boolean))].join('\n'));
    home(true);
  }
  // Keep only the old editing state. The crop page replaces its box and
  // point containers, so it cannot mutate the marks or their undo stack.
  function reframe(shrink) {
    if (!s || s.step!==2 || s.busy || s.drag) return;
    if (shrink && (!s.offerCrop || s.multi || Object.keys(s.points).length)) return;
    if (!s.edit) {
      const {box,points,edits,skipped,omitted,active,picked,offerCrop}=s;
      s.reframe={box:{...box},points,edits,skipped,omitted,active,picked,offerCrop,
        optional:$('optional').open,note:$('note').textContent};
      s.points={};s.edits=[];s.skipped=null;s.offerCrop=false;
      if (shrink) {
        const {width:w,height:h}=s.image;
        const inset=n=>Math.min(Math.round(n/8),Math.floor((n-64)/2));
        const x=inset(w),y=inset(h);
        s.box=rect(x,y,w-x,h-y);
      }
    }
    s.step=1;
    s.omitted=null;
    $('optional').open=false;
    refresh(shrink?'四边已各收约 1/8。拖动框角，留全额头、双颊和下巴，四周稍留空。确认后点「建议定位」，再核对下巴底。':'');
    home(false);
  }
  $('shrink').onclick=()=>reframe(true);
  $('restore').onclick=()=>{
    if (!s?.reframe || s.step!==1 || s.busy || s.drag || s.multi) return;
    const {optional,note,...saved}=s.reframe;
    Object.assign(s,saved,{step:2,reframe:null});
    $('optional').open=optional;
    refresh(note);
    home(true);
  };
  $('back').onclick=()=>{
    if (!s || s.busy || s.drag) return;
    if (s.step===1) return startMarking(null);
    if (s.multi && s.step===3) return close(false);
    if (s.step===3) {
      restoreModel();
      s.step=2;
      const weak=s.omitted?.[0]||s.review?.find(id=>marker(id));
      if (weak) {
        s.active=weak;
        if (!marker(weak).required) $('optional').open=true;
      }
      refresh(omissionNote(s.omitted));
      home(true);
    } else reframe(false);
  };
  $('next').onclick=async()=>{
    if (!s || s.busy || s.drag) return;
    if (s.step===3) return close(true);
    if (s.edit && s.step===2) {
      const {edit,image,points,box,edits,notice,skipped}=s;
      const outside=marks.find(m=>points[m.id]&&!within(points[m.id],box));
      if (outside) {
        s.active=outside.id;
        if (required.length&&!outside.required) $('optional').open=true;
        home(false);
        return refresh(outside.label+'在选区外。请扩大选区、修正位置或移除此点。');
      }
      if (image!==edit.image) release(edit.image);
      Object.assign(edit,{image,points,box,edits,notice,skipped,checked:true});
      edit.active=s.active;
      return close(true);
    }
    const job=s;
    const suggest=s.step===1;
    if (suggest && Math.min(s.box.width,s.box.height)<64) return refresh('选区太小。请放大范围或使用更清晰的照片。');
    s.busy=true;
    refresh(suggest?'正在查找五官…':'正在匹配三维形态…');
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    if (job!==s) return;
    try {
      if (suggest) {
        const {x,y,width,height}=s.box;
        const region=rect(Math.floor(x),Math.floor(y),Math.min(s.image.width,Math.ceil(x+width)),Math.min(s.image.height,Math.ceil(y+height)));
        return startMarking(s.edit?s.multi.suggest(s,pixels(s.image),region):window.FMPhotoFit.suggest(pixels(s.image),region));
      }
      const r=window.FMPhotoFit.fit(s.points,s.doc.values);
      s.busy=false;
      if (!r.ok) return refresh(r.message||'拟合失败。请核对定位或换一张清晰正脸。');
      if (!Number.isFinite(r.before)||!Number.isFinite(r.after)||!r.projected) throw Error();
      const omitted=(r.omitted||[]).filter(id=>s.points[id]&&marker(id));
      if (omitted.some(id=>marker(id).required||s.points[id].manual!==false))
        return refresh('正面拟合跳过了必填点或手动标记，请重新校对。');
      s.omitted=omitted;
      const suggestion=suggestLook(s.image,s.points,s.box,omitted);
      s.register=registration(r.projected,s.points);
      $('model').append(model);
      s.step=3;s.overlay=true;s.aligned=true;s.blend=false;s.result=r;
      s.review=(r.reviewIds||[]).filter(id=>!omitted.includes(id));
      $('blend').setAttribute('aria-pressed','false');
      $('blend').textContent='叠看';
      $('deviation').textContent='求解点位偏差 '+r.before.toFixed(1)+' → '+r.after.toFixed(1)+' 像素（工作图均方根）。只反映点位误差，不能代表人物相似度。';
      const review=s.review.map(id=>marker(id)?.label).filter(Boolean);
      const limits=(r.saturated||[]).map(s.doc.fieldName).filter(Boolean);
      const notes=[omissionNote(omitted),r.confidence<.5?'把握较低。可点「返回修点」保留定位并调整。':'',
        limits.length?'已到调节上限或下限，轮廓可能超出可调范围。请核对'+limits.join('、')+'。':'',
        review.length?'请核对'+review.slice(0,5).join('、')+(review.length>5?'等 '+review.length+' 处':'')+'。':'',
        ...(r.warnings||[]).filter(text=>!(limits.length&&text.includes('调节边界'))&&
          !(omitted.length&&text.includes('已跳过冲突的自动点'))&&!(review.length&&text.startsWith('请重点检查')))];
      refresh([...new Set(notes.filter(Boolean))].join('\n'));
      s.choiceState=window.FMPhotoChoices.show(s.doc,suggestion,s.choices,patch=>{
        s.doc.preview(r.values,patch);
        draw();
      });
      home(true);
    } catch {
      s.busy=false;
      if (suggest) return startMarking({ok:false,message:'自动定位失败。可直接手动补齐。'});
      restoreModel();s.step=2;s.omitted=null;
      refresh('无法完成拟合，请重新核对标记。当前作品保持不变。');
    }
  };
  // Borrow a view from the multi-photo session. Edits are transactional,
  // including rotation. The gallery owns the input surfaces until final exit.
  function edit(view,multi) {
    if (s) return;
    useMarks(multi.marks);
    s={multi,edit:view,step:view.checked?2:1,busy:false,image:view.image,pan:false,
      points:{...view.points},edits:[...view.edits],skipped:new Set(view.skipped),notice:view.notice,
      box:view.box||trim(view.image,0),omitted:view.omitted,active:view.omitted?.[0]||view.active||marks[0].id};
    if (s.step===2&&required.length&&!marker(s.active).required) $('optional').open=true;
    dialog.showModal();
    refresh(view.reason||s.notice);
    home(s.step===2);
  }
  function compare(doc,multi,result,suggestion,choices) {
    if (s) return;
    s={doc,multi,step:3,busy:false,overlay:true,blend:false,aligned:true,register:p=>p};
    const showView=({image,points,box,pose,projected,note,omitted,review})=>{
      Object.assign(s,{image,points,box,result:{pose,projected,omitted,review},aligned:true});
      $('note').textContent=note;
      $('note').scrollTop=0;
      home(true);
    };
    try {
      dialog.showModal();
      $('model').append(model);
      $('blend').setAttribute('aria-pressed','false');
      $('blend').textContent='叠看';
      refresh();
      multi.select(showView);
      s.choiceState=window.FMPhotoChoices.show(doc,suggestion,choices,patch=>{
        doc.preview(result.values,patch);
        draw();
      },multi.action);
    } catch {
      close(false);
      throw Error();
    }
  }
  window.FMPhotoUI=Object.freeze({open,decode,edit,compare,omissionNote,suggestLook});
})();
