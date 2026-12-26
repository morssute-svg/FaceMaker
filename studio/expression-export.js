/* Face Maker · FMEXPR01, fixed little-endian records. All strings are constants.
   Two independently checked FMREND01 records plus sparse absolute coordinates.
   No paths, preset metadata, landmarks or media enter the stream. */
(() => {
  'use strict';
  const ids = ['innerBrowUp','outerBrowUp','browKnit','outerBrowDown','lidDown','squint',
    'cheekRaise','noseWrinkle','cornerDown'].flatMap(k=>[k+'Left',k+'Right'])
    .concat('lipsPress','lipsPucker','chinRaise');
  const clear = ['smileLeft','smileRight','gazeX','gazeY'];
  const limit = 160 * 1024 * 1024;
  function check(ok) {
    if (!ok) throw Error('表情快照不完整或不一致，请保留当前作品并重新打开工作台再试。');
  }
  function same(a,b) {
    check(a instanceof Uint32Array && b instanceof Uint32Array && a.length===b.length);
    for (let i=0;i<a.length;i++) check(a[i]===b[i]);
  }
  function match(reference,s,neutral) {
    check(s?.units==='mm' && s.parts?.length===reference.parts.length);
    for (const id of Object.keys(reference.values)) check(reference.values[id]===s.values[id]);
    for (const id of Object.keys(reference.look))
      check(s.look[id]===(neutral && clear.includes(id) ? 0 : reference.look[id]));
    const layers = [s,...s.parts];
    for (const [i,a] of [reference,...reference.parts].entries()) {
      const b=layers[i];
      check(b.kind===a.kind && b.positions instanceof Float32Array && b.positions.length===a.positions.length);
      same(a.indices,b.indices);
    }
    return s;
  }

  // Store sorted vertex ids followed by XYZ (mm) for just the changed vertices.
  // Each pose references the same zero-key mesh. Only the zero pose itself
  // references the current record, purely to avoid storing unchanged points.
  function sparse(a,b) {
    const n=a.length/3;
    const index=new Uint32Array(n);
    let count=0;
    for (let i=0;i<a.length;i+=3) {
      if (a[i]!==b[i] || a[i+1]!==b[i+1] || a[i+2]!==b[i+2]) index[count++]=i/3;
    }
    const xyz=new Float32Array(count*3);
    for (let j=0;j<count;j++) {
      const i=index[j]*3;
      for (let k=0;k<3;k++) {
        const x=b[i+k];
        check(Math.abs(x)<=600 && Math.abs(x-a[i+k])<=24);
        xyz[j*3+k]=x;
      }
    }
    return [new Uint32Array([count]),index.slice(0,count),xyz];
  }
  async function encode({current,expression,snapshot,progress}) {
    const core=window.FMExpressions;
    check(core?.version===1 && core.keys.length===ids.length &&
      core.keys.every((k,i)=>k.id===ids[i]) && typeof snapshot==='function');
    const values=ids.map(id=>expression?.[id]);
    check(values.every(x=>Number.isInteger(x)&&x>=0&&x<=100));
    const live=await FMBlenderExport.encode(current);
    const chunks=[];
    let done=0, bytes=0;
    const notify=()=>progress?.(++done,ids.length+2);
    function append(ref,pose) {
      const parts=[pose,...pose.parts];
      for (const [i,p] of [ref,...ref.parts].entries()) {
        const arrays=sparse(p.positions,parts[i].positions);
        for (const a of arrays) {
          bytes+=a.byteLength;
          check(bytes<=48*1024*1024);
        }
        chunks.push(...arrays);
      }
    }
    const basis=match(current,await snapshot(core.normalize(),false),false);
    append(current,basis);
    notify();
    for (const id of ids) {
      const pose=match(current,await snapshot(core.normalize({[id]:100}),false),false);
      const at=chunks.length;
      append(basis,pose);
      check(chunks[at][0]>0);
      notify();
    }
    const neutral=match(current,await snapshot(core.normalize(),true),true);
    const clean=await FMBlenderExport.encode({...neutral,view:current.view});
    notify();
    const header=new Uint32Array([ids.length,current.parts.length+1,live.size,clean.size,bytes,...values]);
    const data=new Blob([new TextEncoder().encode('FMEXPR01'),header,live,clean,...chunks]);
    check(data.size+32<=limit);
    const hash=await crypto.subtle.digest('SHA-256',await data.arrayBuffer());
    return new Blob([data,hash],{type:'application/octet-stream'});
  }
  async function download(options) {
    const blob=await encode(options);
    const a=document.createElement('a');
    a.download='FaceMaker-'+new Date().toISOString().replace(/\D/g,'').slice(0,17)+'.fmexpr';
    a.href=URL.createObjectURL(blob);
    try { a.click(); } finally { setTimeout(()=>URL.revokeObjectURL(a.href),60000); }
    return {filename:a.download,bytes:blob.size};
  }
  window.FMExpressionExport=Object.freeze({encode,download});
})();
