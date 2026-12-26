/* A single in-memory gallery. Only the existing shape/appearance transaction
 * reaches the document. Video sessions and image surfaces have explicit owners. */
(() => {
  'use strict';
  const $=id=>document.getElementById('mv-'+id);
  const photo=id=>document.getElementById('photo-'+id);
  const dialog=$('dialog'), ui=window.FMPhotoUI, fit=window.FMMultiViewFit;
  const ready=()=>!!(ui?.edit && ui.compare && ui.decode && fit?.createSession && fit.landmarks &&
    fit.kinds?.length===5 && window.FMPhotoFit?.landmarks && window.FMPhotoChoices);
  const text=messages=>[...new Set(messages.filter(Boolean))].join('\n');
  const label=kind=>fit.kinds.find(k=>k.id===kind)?.label||'待选方向';
  const short=kind=>({front:'正脸',left45:'左斜侧',right45:'右斜侧',left90:'左侧面',right90:'右侧面'})[kind]||'待选方向';
  const pixels=image=>image.getContext('2d').getImageData(0,0,image.width,image.height);
  const release=image=>{if (image) image.width=image.height=0;};
  const stamp=t=>t.toFixed(2)+' 秒';
  const count=v=>Object.keys(v.points).length;
  const missing=v=>fit.landmarks(v.kind).filter(m=>m.required&&!v.points[m.id]);
  function supplement(kind,points,skipped) {
    if (kind==='front'||Object.keys(points).length>=6) return '';
    const order=kind.endsWith('45')?['eye','tip','chin','ear','mouth','ala','base']:['eye','tip','chin','ear','base','chinFront','mouth'];
    const names=order.filter(id=>!points[id]&&!skipped?.has(id)).slice(0,2)
      .map(id=>fit.landmarks(kind).find(m=>m.id===id).label);
    return '当前 '+Object.keys(points).length+' 个点。'+(names.length?'看得清可补'+names.join('、')+'。':'')+'被挡住就留空，或换个角度。';
  }
  const status=v=>v.excluded?'暂不使用':!v.kind?'选方向':!v.checked?'待校对':missing(v).length?'缺 '+missing(v).length+' 点':count(v)+' 点';
  const surface=data=>{
    const image=document.createElement('canvas');
    image.width=data.width;image.height=data.height;
    image.getContext('2d',{willReadFrequently:true}).putImageData(data,0,0);
    return image;
  };
  function copy(to,from,size=Infinity) {
    const k=Math.min(1,size/Math.max(from.width,from.height));
    to.width=Math.max(1,Math.round(from.width*k));
    to.height=Math.max(1,Math.round(from.height*k));
    to.getContext('2d').drawImage(from,0,0,to.width,to.height);
    return to;
  }
  function purge(node) {
    for(const c of node.querySelectorAll('canvas')) release(c);
    node.replaceChildren();
  }
  const note=msg=>{ $('note').textContent=msg; $('note').scrollTop=0; };
  const fresh=()=>({points:{},edits:[],skipped:new Set(),checked:false,active:null,notice:'',diagnosis:''});
  let s=null;
  function open(doc) {
    if (s) return;
    s={doc,views:[],selected:null,video:null,busy:false,serial:0,solver:fit.createSession()};
    $('kind').replaceChildren(new Option('请选择方向…',''),...fit.kinds.map(k=>new Option(k.label,k.id)));
    dialog.showModal();
    dialog.querySelector('.photo-info').scrollTop=0;
    refresh(!window.FMViewCalibration?.suggest?'侧向定位组件未就绪，可手动标点。':'');
  }
  function close() {
    if (!s) return;
    dropVideo(true);
    clearSolver();
    for (const v of s.views) release(v.image);
    s=null;
    purge($('list'));
    release($('preview'));
    for (const id of ['images','file','kind']) $(id).value='';
    for (const id of ['note','count','badge','time','coverage']) $(id).textContent='';
    dialog.close();
  }
  $('cancel').onclick=close;
  dialog.oncancel=e=>{ e.preventDefault(); close(); };
  window.addEventListener('pagehide',close);
  function clearSolver() {
    s.solver?.clear();
    s.solver=null;
    resetResults();
  }
  function resetResults() {
    for (const v of s.views) {
      v.reason='';
      v.omitted=null;
    }
  }
  function remove(v) {
    clearSolver();
    release(v.image);
    s.views.splice(s.views.indexOf(v),1);
    if (v.kind==='front') s.choices=null;
    if (s.selected===v) s.selected=s.views[0]||null;
    resetResults();
  }
  function insert(image,kind='',old=null,seconds=null) {
    // Test pixel identity on small copies before discarding a replaced view.
    const thumb=copy(document.createElement('canvas'),image,96);
    const a=pixels(thumb).data, w=thumb.width;
    release(thumb);
    for(const v of s.views) {
      if (v===old||a.length!==v.sample.length||w!==v.sampleWidth) continue;
      const same=a.every((n,i)=>n===v.sample[i]);
      let mirror=0;
      if (!same) for (let i=0;i<a.length;i+=4) {
        const j=i+4*(w-1-2*((i/4)%w));
        for(let c=0;c<3;c++) mirror+=Math.abs(a[i+c]-v.sample[j+c]);
      }
      if (same||mirror/(a.length*.75)<.5) {
        release(image);
        return same?'画面重复，请换一个角度。':'疑似同一画面水平镜像，请换一个角度。';
      }
    }
    const v={...fresh(),id:'v'+(++s.serial),image,kind,seconds,sample:a,sampleWidth:w};
    clearSolver();
    if (old) remove(old);
    s.views.push(v);
    s.selected=v;
    s.picking=false;
    resetResults();
    return '';
  }
  function readyForPreview() {
    const front=s.views.find(v=>v.kind==='front');
    return !!(front&&s.views.length>=2&&s.views.every(v=>v.kind&&v.checked)&&!missing(front).length);
  }
  function showImage(image,badge='') {
    const c=$('preview');
    if (image) copy(c,image); else release(c);
    c.hidden=!image;
    $('badge').hidden=!badge;
    $('badge').textContent=badge;
  }
  function frameButton() {
    const kind=$('kind').value;
    const old=s.views.find(v=>v.kind===kind);
    const full=!old&&s.views.length===5;
    $('keep').disabled=!kind||full||!s.video?.frame||s.video.reading||s.video.wanted!=null;
    $('keep').textContent=old?'替换「'+short(kind)+'」并重新校对':full?'已满，请先删一张':'加入这一帧';
  }
  function refresh(message='') {
    const {views,video,busy,selected:v,picking}=s;
    const blank=!views.length&&!video&&!busy;
    const film=!!(video?.session&&picking&&!video.scanning);
    $('intro').hidden=!blank;
    $('tools').hidden=blank;
    $('stop-load').hidden=!busy;
    $('timeline').hidden=!film;
    $('resume').hidden=!video?.session||picking||busy;
    $('add').disabled=busy||views.length>=5;
    $('movie').textContent=video||views.some(o=>o.seconds!=null)?'换视频':'选视频';
    $('movie').title='选择新视频会移除旧视频的帧和标记，保留独立照片';
    $('movie').disabled=$('video').disabled=!window.FMTurnVideo?.open;
    if ($('video').disabled) message=text([message,'视频组件未就绪，请使用照片。']);
    $('photos').disabled=busy;
    $('count').textContent=blank?'准备视角':film?'选择这一帧':'已选 '+views.length+' / 5 张';
    $('guide').textContent=blank?'首选近正脸加一张接近 90° 的侧面。只有斜侧也可以试。其余角度可选，最多五张，图多不一定更准。':
      film?'点缩略图或拖动时间条。每帧自行选方向，选已有方向可换帧。':
      '按画面选方向，逐张框选并复核。需要近正脸和至少一张斜侧或侧面。';
    $('edit').hidden=busy||(!film&&!v);
    $('keep').hidden=!film;
    $('actions').hidden=film;
    $('kind').value=film?'':v?.kind||'';
    $('mark').disabled=!v?.kind;
    $('toggle').hidden=!v?.checked||v.kind==='front';
    $('toggle').textContent=v?.excluded?'恢复参与':'暂不使用 · 保留标记';
    $('mark').textContent=v?.checked?'继续校对 · 可重选范围':'框选与校对';
    $('remove').textContent=v?.seconds!=null?'删帧':'删除照片';
    $('next').disabled=busy||!!video?.reading||video?.wanted!=null||!readyForPreview();
    $('next').textContent=readyForPreview()?(views.some(v=>v.kind!=='front'&&!v.excluded)?'生成联合预览':'仅预览正脸 · 附图已停用'):views.length<2?'还需不同角度':'请逐张选方向和校对';
    if (film) {
      showImage(video.frame,video.frame?stamp(video.time):'正在取帧…');
      frameButton();
    } else showImage(v?.image,v?label(v.kind)+(v.seconds!=null?' · '+stamp(v.seconds):''):'');
    purge($('list'));
    for (const view of views) {
      const b=document.createElement('button');
      b.dataset.id=view.id;
      b.setAttribute('aria-pressed',!picking&&view===v);
      b.disabled=busy||!!video?.reading||video?.wanted!=null;
      b.append(copy(document.createElement('canvas'),view.image,108));
      const name=document.createElement('span'), detail=document.createElement('small');
      name.textContent=short(view.kind)+(view.seconds!=null?' · '+stamp(view.seconds):'');
      detail.textContent=view.reason?'需复核':status(view);
      b.append(name,detail);
      b.onclick=()=>{
        s.selected=view;s.picking=false;
        refresh(view.reason||view.notice);
      };
      $('list').append(b);
    }
    note(message);
  }
  $('remove').onclick=()=>{ remove(s.selected);refresh(); };
  $('toggle').onclick=()=>{
    const v=s.selected;
    if (!v||v.kind==='front') return;
    v.excluded=!v.excluded;
    resetResults();
    refresh(v.excluded?'这张图暂不参与。图片与校对点已保留，可恢复参与。':'已恢复参与，重新预览后生效。');
  };
  $('kind').onchange=()=>{
    if (s.picking) return frameButton();
    const v=s.selected, next=$('kind').value;
    if (!next||s.views.some(o=>o!==v&&o.kind===next)) {
      $('kind').value=v.kind;
      return note('这个方向已选或为空。请换个方向，也可以选中原图再点「换照片」。');
    }
    const changedSchema=v.kind&&((v.kind==='front')!==(next==='front'));
    if (changedSchema) {
      clearSolver();
      Object.assign(v,fresh());
      s.choices=null;
    } else if (v.kind!==next) {
      v.checked=false;
      for(const [id,p] of Object.entries(v.points)) if (!p.manual) delete v.points[id];
      v.edits=[];
    }
    v.kind=next;
    v.excluded=false;
    resetResults();
    refresh(changedSchema?'正脸与侧向的标记不同，请重新定位。':'请框选并校对「'+label(next)+'」。');
  };

  // Each async operation checks both its owner and cancellation before
  // committing pixels. A failed replacement never drops a valid old photo.
  function choose(replace) {
    s.replace=replace;
    $('images').multiple=!replace;
    $('images').click();
  }
  $('photos').onclick=$('add').onclick=()=>choose(null);
  $('replace').onclick=()=>choose(s.selected);
  $('images').oncancel=()=>{ if(s) s.replace=null; };
  $('images').onchange=async()=>{
    const files=Array.from($('images').files);
    $('images').value='';
    if (!s||!files.length||s.busy) return;
    const job=s, old=s.replace, limit=old?1:5-s.views.length;
    s.replace=null;
    const ticket=s.load={};
    const active=()=>s===job&&s.load===ticket;
    s.busy=true;
    const errors=[];
    let first;
    for (const file of files.slice(0,limit)) {
      refresh('正在本机读取照片…');
      try {
        const c=await ui.decode(file,active);
        if (!active()) return release(c);
        const err=insert(c,old?.kind,old);
        if (err) errors.push(err);
        else first??=s.selected;
      } catch (e) {
        if (!active()) return;
        errors.push(e.message);
      }
    }
    if (first) s.selected=first;
    s.busy=false;s.load=null;
    if (files.length>limit) errors.push('已按可用位置读取前 '+limit+' 张，最多五张。');
    refresh(text(errors));
  };

  function dropVideo(discard) {
    const video=s.video;
    if (!video) return;
    s.video=null;s.picking=false;
    clearTimeout(video.timer);
    video.abort.abort();video.session?.close();
    release(video.frame);
    purge($('thumbs'));
    $('range').value='0';$('time').textContent=$('coverage').textContent='';
    if (discard) for(const v of [...s.views]) if (v.seconds!=null) remove(v);
  }
  $('stop').onclick=()=>{ dropVideo(false);refresh('已关闭视频，保留已选帧用于本次建模。'); };
  $('stop-load').onclick=()=>{
    if (s.load) s.load=null; else dropVideo(true);
    s.busy=false;
    refresh('已取消读取。');
  };
  $('video').onclick=$('movie').onclick=()=>$('file').click();
  $('file').onchange=async()=>{
    const file=$('file').files[0];
    $('file').value='';
    if (!s||!file) return;
    s.load=null;
    clearSolver();
    dropVideo(true);
    // A decoder may have been closed explicitly while keeping chosen frames.
    for (const v of [...s.views]) if (v.seconds!=null) remove(v);
    s.busy=true;
    const video=s.video={abort:new AbortController(),scanning:true};
    const {signal}=video.abort;
    refresh('正在本机打开视频…');
    try {
      const session=await window.FMTurnVideo.open(file,{signal});
      if (signal.aborted) return session.close();
      video.session=session;
      const {candidates,coverage}=await session.scan({signal,onProgress:({done,total})=>{
        if (!signal.aborted) note('正在筛选画面　'+done+' / '+total);
      }});
      if (signal.aborted) return;
      $('range').max=session.duration;
      $('coverage').textContent='抽查 '+coverage.sampled+' 帧 · 候选 '+coverage.selected+' 帧 · 仅按清晰度和画面变化筛选，方向需自选';
      for (const {seconds,thumbnail,quality} of candidates) {
        const b=document.createElement('button');
        b.append(surface(thumbnail),stamp(seconds)+' · '+(quality.score>=.65?'较清晰':'请复核'));
        b.onclick=()=>seek(seconds,0);
        $('thumbs').append(b);
      }
      video.scanning=s.busy=false;
      s.picking=true;
      refresh(candidates.length?'':'未筛出清晰候选。可拖动时间条手动选帧，或改用照片。');
      seek(candidates[0]?.seconds||0,0);
    } catch (e) { videoFailure(video,e); }
  };
  function videoFailure(video,e) {
    if (s?.video!==video) return;
    dropVideo(true);s.busy=false;
    refresh(e.name==='TurnVideoError'?e.message:'视频读取失败，请换一段短视频或改用照片。');
  }
  function seek(t,delay) {
    const v=s.video;
    release(v.frame);
    v.frame=null;
    showImage(null,'正在取帧…');
    $('range').value=t;
    $('time').textContent='取帧中…';
    $('kind').value='';
    $('keep').disabled=true;
    $('next').disabled=true;
    for (const b of $('list').children) b.disabled=true;
    for(const b of $('thumbs').children) b.setAttribute('aria-pressed',b.textContent.startsWith(stamp(t)+' '));
    clearTimeout(v.timer);
    v.wanted=t;
    v.timer=setTimeout(()=>readFrame(v),delay);
  }
  async function readFrame(v) {
    if (s?.video!==v||v.reading||v.wanted==null) return;
    v.reading=true;
    try {
      while(v.wanted!=null) {
        const t=v.wanted;
        v.wanted=null;
        const data=await v.session.frameAt(t,{signal:v.abort.signal,maxSide:1280});
        if (s?.video!==v) return;
        if (v.wanted!=null) continue;
        release(v.frame);
        v.frame=surface(data);v.time=t;
      }
      v.reading=false;
      $('time').textContent=stamp(v.time);
      $('next').disabled=s.busy||!readyForPreview();
      for (const b of $('list').children) b.disabled=s.busy;
      if (s.picking) { showImage(v.frame,stamp(v.time));frameButton(); }
    } catch (e) { videoFailure(v,e); }
  }
  $('range').oninput=()=>seek(+$('range').value,110);
  $('resume').onclick=()=>{s.picking=true;refresh();};
  $('keep').onclick=()=>{
    const v=s.video, kind=$('kind').value;
    if (!kind||v.reading||v.wanted!=null||!v.frame) return;
    const old=s.views.find(o=>o.kind===kind);
    const error=insert(copy(document.createElement('canvas'),v.frame),kind,old,v.time);
    refresh(error||'已选「'+label(kind)+'」。可先校对，或继续选帧。');
  };

  // Change only the help and actions specific to the borrowed dialog.
  function editorTitle(title,preview=false,side=false) {
    const crop=photo('crop'), mark=photo('mark');
    const originals=new Map();
    function set(el,value) { originals.set(el,el.textContent);el.textContent=value; }
    set(photo('title'),title);
    set(photo('cancel'),preview?'取消建模':'放弃本次修点');
    set(photo('dialog').querySelector('li:last-child'),preview?'3　对照预览':'3　保留标记');
    set(photo('dialog').querySelector('.photo-nav small'),'素材仅在本页内存中使用。退出建模后释放。');
    if (!preview&&!side) set(photo('guide'),'颧颊信息不足时，转角估计可能不稳。');
    if (side) {
      set(crop.querySelector('h3'),'框出完整的头和颈部');
      set(crop.querySelector('p'),'从头顶到颈根，鼻尖前和耳后留一点余地。尽量避开字幕和其他人。');
      set(mark.querySelector('.photo-tips'),'先核对近侧眼中心、鼻尖、下巴底、耳前、鼻底和颏前。耳前被挡可补近侧嘴角、鼻翼和唇缝。不清楚的点请移除。');
    }
    return ()=>{
      for(const [el,value] of originals) el.textContent=value;
    };
  }
  $('mark').onclick=()=>{
    const view=s.selected,kind=view.kind,marks=fit.landmarks(kind);
    const restore=editorTitle(short(kind)+' · 校对',false,kind!=='front');
    const required=marks.filter(m=>m.required);
    // Keep scan diagnostics separate from instructions. Edits may fill or
    // reopen a gap between the scan and the return to the gallery.
    let diagnosis=view.diagnosis;
    function review(state) {
      const gaps=required.filter(m=>!state.points[m.id]);
      let instruction='';
      if (required.length) {
        instruction='必填点已齐，请逐点复核位置。';
        if (gaps.length) {
          const start=gaps.length===required.length?'必填点尚未标记。':'还缺 '+gaps.length+' 个必填点。';
          instruction=start+'请先标出'+gaps[0].label+'。';
        }
      }
      return text([instruction,state.skipped.size?'已保留手动移除的空位。':'',diagnosis]);
    }
    ui.edit(view,{
      marks,
      guidance:state=>supplement(kind,state.points,state.skipped),
      suggest(state,data,region) {
        if(kind==='front') return window.FMPhotoFit.suggest(data,region);
        if(!window.FMViewCalibration?.suggest) return {ok:false,message:'侧向定位组件未就绪，请手动标记。'};
        return window.FMViewCalibration.suggest(data,kind,region,{points:state.points,skip:[...state.skipped]});
      },
      merge(state,result) {
        if (!result) {
          diagnosis='放大后核对每一处，移除看不清的点。';
          state.notice=review(state);
          return;
        }
        // Preserve explicit edits, including intentional omissions. Automatic
        // suggestions from the old crop must not survive a new request.
        const {width,height}=state.image;
        for (const {id} of marks) {
          if (state.points[id]?.manual) continue;
          delete state.points[id];
          const p=result.points?.[id];
          if (!state.skipped.has(id)&&p&&p.x>=0&&p.x<width&&p.y>=0&&p.y<height&&Number.isFinite(p.confidence))
            state.points[id]={x:p.x,y:p.y,manual:false,confidence:p.confidence};
        }
        state.edits=[];
        const low=!result.ok||result.confidence<.5;
        const notes=[...(result.warnings||[]),result.message].filter(Boolean);
        // Scan messages describe the unmerged suggestions, not the marks
        // retained by the editor. Keep the cause, not obsolete placement steps.
        const detail=line=>required.length?line
            .replace(/可重新框选，或按画面先左后右，依次补标双眼中心、两侧鼻翼、两侧嘴角和下巴底。|请在照片上标出[^。]*。|请手动补齐或调整。/g,'')
            .replace(/(?:或|，改用)(?:直接)?手动(?:定位|标记|标点)/g,'')
            .replace(/请(?:手动)?补标|请手动标出|请手动定位|可直接手动补齐/g,'请核对')
            .replace(/^已按图像明暗和颜色推荐，/,''):
          line.replace(/^已保留 \d+ 个手动点，推荐 \d+ 个。|^请补齐[^。]*。/,'');
        diagnosis=text([low?'自动定位把握较低。':'请逐点核对，白点也可能有误。',...notes.map(detail)]);
        state.notice=review(state);
      },
      finish(kept) {
        restore();
        if (!s) return;
        if (kept) {
          resetResults();
          view.diagnosis=diagnosis;
          view.notice=review(view);
          const thumb=copy(document.createElement('canvas'),view.image,96);
          view.sample=pixels(thumb).data;
          view.sampleWidth=thumb.width;
          release(thumb);
        }
        refresh(kept?text([supplement(kind,view.points,view.skipped),view.notice]):view.reason);
      }
    });
  };
  function preview(result,front) {
    const joint=result.mode==='joint';
    const used=result.views.filter(v=>v.used);
    if (!used.some(v=>v.kind==='front')||joint!==(used.length>1)||!['front','joint'].includes(result.mode)||
        used.some(v=>!v.projected||!v.camera)) throw Error();
    const suggestion=ui.suggestLook(front.image,front.points,front.box,front.omitted);
    const title=joint?'联合建模 · '+used.length+' 个视角':'仅正脸 · 未联合';
    const restore=editorTitle(title,true);
    $('result').hidden=false;
    $('mode').textContent=title;
    $('mode').dataset.mode=result.mode;
    const unused=result.views.filter(v=>!v.used);
    const skipped=s.views.filter(v=>v.excluded);
    const switches=$('switches');
    for (const view of s.views.filter(v=>v.kind!=='front')) {
      const btn=document.createElement('button');
      btn.dataset.switch=view.kind;
      const selected=used.some(info=>info.id===view.id);
      btn.textContent=(view.excluded?'恢复 ':selected?'停用 ':'跳过 · 停用 ')+short(view.kind);
      btn.title='保留标记并立即重算';
      btn.onclick=()=>{
        view.excluded=!view.excluded;
        photo('back').click();
        $('next').click();
      };
      switches.append(btn);
    }
    photo('deviation').textContent='外观只参考正脸。点位偏差不能代表人物相似度。';
    ui.compare(s.doc,{
      refresh() { photo('back').textContent='返回修点'; },
      action:joint?'采用联合脸型':'仅采用正脸',
      remember(choices) {s.choices=choices;},
      align(pose,screen,scale) {
        photo('tips').textContent='圆点为照片标记，橙色待复核，灰色未采用。青色十字为模型投影。分屏可拖动模型转头，点「叠看」检查轮廓。';
        return s.doc.alignView({...pose,...screen(pose),scale:pose.scale*scale});
      },
      select(show) {
        for (const info of used) {
          const view=s.views.find(v=>v.id===info.id);
          const b=document.createElement('button');
          b.textContent=short(view.kind);
          b.dataset.kind=view.kind;
          b.onclick=()=>{
            for (const btn of $('angles').children) btn.setAttribute('aria-pressed',btn===b);
            s.selected=view;
            const names=ids=>fit.landmarks(view.kind).filter(m=>ids.includes(m.id)).map(m=>m.label);
            const review=names(info.reviewIds);
            const omitted=Object.keys(view.points).filter(id=>!info.pointIds.includes(id));
            $('points').querySelector('p').textContent=text([
              '采用　'+names(info.pointIds).join('、'),'跳过　'+(names(omitted).join('、')||'无'),
              '待复核　'+(review.join('、')||'请检查所有建议点')]);
            $('status').textContent=text([label(view.kind)+' · '+(info.confidence<.5?'把握低，请复核':'请核对投影'),
              '本图采用 '+info.pointIds.length+' 点，跳过 '+omitted.length+' 点。'+(result.confidence<.5?'整体把握较低。':''),
              skipped.length?'已停用 '+skipped.map(v=>short(v.kind)).join('、')+'，保留标记。':'',
              unused.length?'未使用 '+unused.map(v=>short(v.kind)).join('、')+'，可返回修点。':'']);
            show({...view,pose:info.camera,projected:info.projected,omitted,review:info.reviewIds,note:text([
              ui.omissionNote(info.omitted),
              joint?'':result.message,
              review.length?'重点复核 '+review.join('、')+'。':'',
              ...unused.map(v=>short(v.kind)+' · '+s.views.find(o=>o.id===v.id).reason),
              ...info.warnings,...result.warnings.filter(w=>!front.omitted?.length||!w.includes('已跳过冲突的自动点'))])});
          };
          $('angles').append(b);
        }
        $('angles').querySelector('[data-kind=front]').click();
      },
      finish(accepted,exit) {
        restore();
        $('result').hidden=true;
        $('angles').replaceChildren();
        switches.replaceChildren();
        $('points').open=false;
        $('points').querySelector('p').textContent='';
        delete $('mode').dataset.mode;
        $('mode').textContent=$('status').textContent=photo('tips').textContent='';
        if (!s) return;
        if (accepted||exit) return close();
        const rejected=s.views.find(v=>unused.some(o=>o.id===v.id));
        if (rejected) s.selected=rejected;
        refresh(s.selected.reason||'选择视角继续校对，再次预览会从原作品重新计算。');
      }
    },result,suggestion,s.choices);
  }
  $('next').onclick=async()=>{
    if(!s||s.busy||!readyForPreview()) return;
    const job=s;
    s.busy=true;s.picking=false;
    refresh('正在联合匹配三维形态…');
    $('stop-load').hidden=true;
    $('movie').disabled=true;
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    if (s!==job) return;
    const front=s.views.find(v=>v.kind==='front');
    try {
      const input=s.views.filter(v=>!v.excluded).map(({id,kind,image:{width,height},points})=>({id,kind,width,height,points}));
      s.solver??=fit.createSession();
      const result=s.solver.fit(input,s.doc.values.slice());
      s.busy=false;
      for(const v of s.views) {
        const info=result.views?.find(i=>i.id===v.id);
        v.omitted=info?.used?info.omitted:null;
        v.reason=info?text([ui.omissionNote(v.omitted),!info.used&&supplement(v.kind,v.points,v.skipped),info.reason,...info.warnings]):'';
        const review=info?.reviewIds.find(id=>fit.landmarks(v.kind).some(m=>m.id===id));
        if (review) v.active=review;
      }
      if(!result.ok) {
        s.selected=front;
        return refresh(text([result.message,...(result.warnings||[])]));
      }
      refresh();
      preview(result,front);
    } catch {
      if (!s) return;
      clearSolver();
      s.busy=false;
      refresh('无法生成预览，请检查组件或重新校对。原作品保持不变。');
    }
  };
  window.FMMultiViewUI=Object.freeze({open,ready});
})();
