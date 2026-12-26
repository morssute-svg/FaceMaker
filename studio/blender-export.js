/* Offline .fmrender v1. Fixed little-endian records only. See refine/cycles.py.
 * No project JSON, filenames, source images or user strings cross this boundary. */
(() => {
  'use strict';
  const groups = [298656,10944,172800,18432,27648,9216,16128,1152];
  const fields = ('warmth blush variation freckles pores tZone cheekPores roughness sheen ' +
    'lipAmount lipGloss irisSize pupilSize irisDetail limbus sclera veins cornea lidShade ' +
    'exposure tearTrough stubble mole smileLeft smileRight').split(' ');
  const ranges = {warmth:[-100,100], exposure:[-50,50], irisSize:[80,118], pupilSize:[20,66]};
  function check(ok) {
    if (!ok) throw Error('当前三维数据不完整或超出精修范围，请重新打开工作台再试。');
  }
  function triple(v, lo, hi) {
    check(v?.length === 3);
    for (const x of v) check(Number.isFinite(x) && x >= lo && x <= hi);
    return [...v];
  }
  async function encode(s) {
    check(s?.units === 'mm' && s.materials?.length === 8 && s.eyes?.length === 2 &&
      Array.isArray(s.parts) && s.parts.length <= 10 && new Uint8Array(new Uint16Array([1]).buffer)[0] === 1);
    let start = 0;
    groups.forEach((count,i) => {
      check(s.materials[i].start === start && s.materials[i].count === count);
      start += count;
    });
    check(s.indices.length === start && s.positions.length === 106746*3);
    const header = [];
    for (const key of fields) {
      const v = s.look[key] ?? (fields.indexOf(key) >= 20 ? 0 : NaN);
      const [lo,hi] = ranges[key] || [0,100];
      check(Number.isFinite(v) && v >= lo && v <= hi);
      header.push(v);
    }
    for (const key of ['skin','lip','iris']) header.push(...triple(s.colors[key],0,1));
    for (const eye of s.eyes) {
      check(Math.abs(eye.radius - 11.76) < .001 && Math.abs(Math.hypot(...triple(eye.axis,-1,1))-1) < .001);
      header.push(...triple(eye.center,-80,80), ...eye.axis);
    }
    const {yaw,pitch,key} = s.view;
    check(Number.isFinite(yaw) && Number.isFinite(pitch) && Math.abs(pitch) <= 1.27);
    header.push(yaw % (2*Math.PI), pitch, ...triple(key,-1,1));
    const chunks = [new TextEncoder().encode('FMREND01'),new Uint32Array([s.parts.length]),new Float32Array(header)];
    let vertices = 0, triangles = 0;
    for (const p of [s,...s.parts]) {
      const code = p === s ? 0 : ['','hair','brow','lash'].indexOf(p.kind);
      const n = p.positions.length/3, m = p.indices.length/3;
      vertices += n;
      triangles += m;
      check((p === s || code > 0) && n >= 3 && m >= 1 && Number.isInteger(n) && Number.isInteger(m)
        && vertices <= 800000 && triangles <= 1300000 && p.indices instanceof Uint32Array);
      chunks.push(new Uint32Array([code,n,m]));
      function append(a,lo,hi) {
        check(a instanceof Float32Array && a.length === n*3);
        for (let i=0;i<a.length;i++) check(a[i] >= lo && a[i] <= hi);
        chunks.push(a);
      }
      append(p.positions,-600,600);
      append(p.normals,-4,4);
      if (code) {
        append(p.colors,0,1);
        append(p.fibers || new Float32Array(n*3),-4096,4096);
      } else {
        append(p.rest,-600,600);
        append(p.surface,0,8);
      }
      for (let i=0;i<p.indices.length;i++) check(p.indices[i] < n);
      chunks.push(p.indices);
    }
    const data = new Blob(chunks);
    check(data.size + 32 <= 56*1024*1024);
    const digest = await crypto.subtle.digest('SHA-256',await data.arrayBuffer());
    return new Blob([data,digest],{type:'application/octet-stream'});
  }
  async function download(snapshot) {
    const blob = await encode(snapshot);
    const a = document.createElement('a');
    a.download = 'FaceMaker-' + new Date().toISOString().replace(/\D/g,'').slice(0,17) + '.fmrender';
    a.href = URL.createObjectURL(blob);
    try { a.click(); } finally { setTimeout(() => URL.revokeObjectURL(a.href),60000); }
    return {filename:a.download, bytes:blob.size};
  }
  window.FMBlenderExport = Object.freeze({download,encode});
})();
