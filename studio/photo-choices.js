/* Temporary look choices. Only a validated control patch goes to the document. */
(() => {
  'use strict';
  const $=id=>document.getElementById('photo-'+id);
  const actionButtons=['shape','both','keep','undo-look'];
  function clear() {
    $('hair').replaceChildren();
    $('looks').replaceChildren();
    $('summary').textContent='';
    $('hair').onchange=null;
    for (const id of actionButtons) $(id).onclick=null;
  }
  function show(doc,suggestion,previous,preview,action='采用脸型') {
    clear();
    const groups=[], undo=[];
    const regions=suggestion?.regions||[];
    const hairLabel=value=>doc.hairOptions.find(o=>o.value===value)?.label;
    const hair=$('hair');
    hair.add(new Option('沿用 · '+hairLabel(doc.look.hairStyle),''));
    const add=(region,id,label,values)=>{
      if (!Object.keys(values).length) return;
      const group={id,values,auto:region.confidence>=.5};
      groups.push(group);
      if (id==='style') {
        hair.add(new Option('建议 · '+hairLabel(values.hairStyle)+(group.auto?'':'（请核对）'),'suggested'));
        return;
      }
      const line=document.createElement('label');
      const input=document.createElement('input');
      input.type='checkbox';
      input.dataset.part=id;
      line.append(input,label);
      const color=Object.entries(values).find(([key])=>key.endsWith('Color'))?.[1];
      if (color) {
        const chip=document.createElement('i');
        chip.style.backgroundColor=color;
        chip.title=color;
        line.append(chip);
      }
      if (!group.auto) line.append(' · 请核对');
      line.title=region.reason||'';
      $('looks').append(line);
      group.input=input;
      input.onchange=()=>change({...state,[id]:input.checked});
    };
    const skipped=[];
    for (const region of regions) {
      const {ok,values,id,label,reason}=region;
      if (!ok || !values || !Object.keys(values).length) {
        skipped.push(label+(reason?'（'+reason+'）':''));
        continue;
      }
      if (id==='hair'||id==='brow') {
        const parts={...values}, key=id+'Color';
        if (parts[key]) add(region,id,id==='hair'?'发色':'眉色',{[key]:parts[key]});
        delete parts[key];
        if (id==='brow') add(region,'arch','眉形',parts);
        else if (parts.hairStyle && hairLabel(parts.hairStyle)) add(region,'style','发型',parts);
      } else add(region,id,label,values);
    }
    for (const o of doc.hairOptions) hair.add(new Option(o.label,o.value));
    if (skipped.length || !groups.length) {
      const note=document.createElement('small');
      note.textContent=skipped.length?'沿用原值 · '+skipped.join('、'):suggestion?.message||'取色不足，可手动试换发型。';
      $('looks').append(note);
    }
    const auto=Object.fromEntries(groups.map(g=>[g.id,g.auto]));
    auto.hairChoice=auto.style?'suggested':'';
    let state={};
    function apply(next) {
      const choice=next.hairChoice||'';
      const patch={};
      for (const g of groups) {
        if (g.id==='style'?choice==='suggested':next[g.id]) Object.assign(patch,g.values);
      }
      if (choice && choice!=='suggested') patch.hairStyle=choice;
      preview(patch);
      state=next;
      hair.value=choice;
      for (const g of groups) if (g.input) g.input.checked=!!next[g.id];
      const used=Object.keys(patch).length>0;
      $('shape').setAttribute('aria-pressed',!used);
      $('both').setAttribute('aria-pressed',used);
      $('both').disabled=!groups.some(g=>g.auto);
      $('keep').disabled=!used;
      $('undo-look').disabled=!undo.length;
      $('next').textContent=action+(used?'与外观':'');
      $('summary').textContent=used?'未选项、浅笑、视线和灯光沿用当前值。照片光线会影响取色。':'沿用当前角色的外观。可勾选试色或试换发型。';
    }
    function change(next) {
      undo.push(state);
      if (undo.length>50) undo.shift();
      apply(next);
    }
    $('shape').onclick=$('keep').onclick=()=>change({});
    $('both').onclick=()=>change(auto);
    $('undo-look').onclick=()=>apply(undo.pop());
    hair.onchange=()=>change({...state,hairChoice:hair.value});
    apply(previous?.hairChoice==='suggested' && !groups.some(g=>g.id==='style')?
      {...previous,hairChoice:''}:previous||{});
    return ()=>state;
  }
  window.FMPhotoChoices=Object.freeze({show,clear});
})();
