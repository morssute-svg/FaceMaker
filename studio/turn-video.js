// Local-only turn video for a classic file:// script. CSP needs media-src blob:.
// No file names, URLs, frames or inferred head angles in saved project data.
(() => {
  'use strict';

  const limits = Object.freeze({
    bytes: 128 * 1024 * 1024, seconds: 30, side: 4096, pixels: 3840 * 2160,
    samples: 40, candidates: 7, seeks: 128, frameSide: 2048, thumbnailSide: 192,
    headerMs: 2500, metadataMs: 7000, seekMs: 4500, scanMs: 45000
  });
  const clamp = x => Math.max(0, Math.min(1, x));
  const failure = (code, text) => Object.assign(new Error(text + '也可以换用多角度照片。'), {
    name: 'TurnVideoError', code
  });
  const aborted = () => new DOMException('已取消读取视频。', 'AbortError');
  const unsupported = () => failure('FORMAT', '请选择设备上的 MP4、MOV 或 WebM 视频文件。');
  const decodeError = () => failure('DECODE', '视频损坏、不能跳转或本机不支持该编码。请尝试 H.264 MP4。');
  const timeout = () => failure('TIMEOUT', '视频读取超时，请剪短视频或降低分辨率。');

  // Read a bounded prefix before exposing a blob to the media element. A
  // canonical MIME on a Blob slice keeps names and user-supplied types out.
  function readHeader(file, signal) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      const cancel = () => reader.abort();
      const timer = setTimeout(() => reader.abort(), limits.headerMs);
      signal.addEventListener('abort', cancel, {once:true});
      reader.onloadend = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        if (signal.aborted) reject(aborted());
        else if (reader.error?.name === 'AbortError') reject(timeout());
        else if (!reader.result) reject(decodeError());
        else resolve(new Uint8Array(reader.result));
      };
      reader.readAsArrayBuffer(Blob.prototype.slice.call(file, 0, 4096));
    });
  }

  // EBML permits non-minimal lengths, including a four-byte size for
  // the four-character DocType. Only walk the bounded EBML header.
  function isWebM(bytes) {
    let at=4;
    function vint(id=false) {
      const head=bytes[at++];
      if (!head) return NaN;
      const n=Math.clz32(head)-24;
      let value=id ? head : head & (127 >> n);
      for (let i=0; i<n; i++) value=value*256 + bytes[at++];
      return value;
    }
    const size=vint(), end=at+size;
    if (!(end<=bytes.length)) return false;
    while (at<end) {
      const tag=vint(true), length=vint();
      if (!(at+length<=end)) return false;
      if (tag===0x4282) return length===4 && String.fromCharCode(...bytes.subarray(at,at+4))==='webm';
      at+=length;
    }
    return false;
  }

  async function localBlob(file, signal) {
    if (!(file instanceof File) || /[\\/:\x00-\x1f]/.test(file.name)) throw unsupported();
    if (file.size > limits.bytes) throw failure('SIZE', '视频超过 128 MiB，请先剪短或压缩。');
    const ext = /\.(mp4|m4v|mov|webm)$/i.exec(file.name)?.[1].toLowerCase();
    const mime = file.type.split(';')[0].toLowerCase();
    if (!ext || file.size < 16 ||
        !['','application/octet-stream','video/mp4','video/x-m4v','video/quicktime','video/webm'].includes(mime))
      throw unsupported();
    const bytes = await readHeader(file, signal);
    const view = new DataView(bytes.buffer);
    const text = String.fromCharCode(...bytes.subarray(0,12));
    const webm = view.getUint32(0) === 0x1a45dfa3 && isWebM(bytes);
    const ftyp = view.getUint32(0);
    const mp4 = ftyp >= 16 && ftyp <= bytes.length && ftyp % 4 === 0 &&
      text.slice(4,8) === 'ftyp' && /^(isom|iso[2-9]|mp4[12]|avc1|M4V |qt  |MSNV)/.test(text.slice(8,12));
    if (ext === 'webm' ? !webm : !mp4) throw unsupported();
    return Blob.prototype.slice.call(file, 0, file.size, webm ? 'video/webm' : 'video/mp4');
  }

  function checkSize(width, height) {
    if (Math.min(width, height) < 80 || Math.max(width, height) > limits.side || width * height > limits.pixels)
      throw failure('RESOLUTION', '视频每边应在 80 至 4096 像素之间，总像素不超过 3840 × 2160。');
  }
  function checkDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > limits.seconds)
      throw failure('DURATION', '需要时长明确且不超过 30 秒的视频。');
  }

  // The canvas uses display dimensions, including sample aspect ratio and
  // the browser's track rotation. Never rotate or mirror a second time.
  function capture(video, side) {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, side / Math.max(video.videoWidth, video.videoHeight));
    const w = canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    const h = canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    try {
      // A fresh transparent canvas distinguishes a no-op draw from a real
      // black frame when the compositor lags behind the seeked event.
      const g = canvas.getContext('2d', {willReadFrequently:true});
      g.imageSmoothingQuality = 'high';
      g.drawImage(video, 0, 0, w, h);
      const image = g.getImageData(0, 0, w, h);
      for (let i=3; i<image.data.length; i+=4) if (image.data[i]) return image;
      return null;
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  // A centered subject is a recording recommendation, not a face detector.
  // Local derivative energy and curvature respond to contrast and edge width.
  function measure(image) {
    const {data, width:w, height:h} = image;
    const luma = new Uint8Array(w*h);
    for (let j=0; j<luma.length; j++) {
      const i = 4*j;
      luma[j] = (54*data[i] + 183*data[i+1] + 19*data[i+2]) >> 8;
    }
    const cols = 24, rows = 24;
    const signature = new Float32Array(cols*rows);
    const counts = new Uint16Array(cols*rows);
    const dx = Math.max(1, Math.floor(w*.15)), dy = Math.max(1, Math.floor(h*.12));
    let n=0, white=0, black=0, edge=0, detail=0;
    for (let y=dy; y<h-dy; y++) {
      for (let x=dx; x<w-dx; x++) {
        const i = y*w+x, v = luma[i];
        white += v >= 247;
        black += v <= 8;
        const a = v-luma[i-1], b = v-luma[i-w];
        edge += a*a+b*b;
        detail += (a+v-luma[i+1])**2 + (b+v-luma[i+w])**2;
        const cell = Math.floor((y-dy)*rows/(h-dy*2))*cols + Math.floor((x-dx)*cols/(w-dx*2));
        signature[cell] += v;
        counts[cell]++;
        n++;
      }
    }
    for (let j=0; j<signature.length; j++) signature[j] /= counts[j] || 1;
    const sharpness = clamp(Math.sqrt(detail/n)/14) * .6 + clamp(detail/(edge+1)/1.45) * .4;
    return {signature, sharpness, overexposure:white/n, underexposure:black/n};
  }

  // Discount uniform brightness shifts. Distances are visual change only.
  function distance(a,b) {
    let shift=0, diff=0;
    for (let i=0; i<a.length; i++) shift += a[i]-b[i];
    shift /= a.length;
    for (let i=0; i<a.length; i++) diff += Math.abs(a[i]-b[i]-shift);
    return diff/a.length;
  }

  function choose(frames, duration) {
    const gaps = frames.map(a => frames.map(b => distance(a.signature, b.signature)));
    const threshold = 3.5;
    const samples = frames.map((f,i) => {
      const {seconds, sharpness, overexposure, underexposure} = f;
      const change = clamp(Math.max(gaps[i][i-1] || 0, gaps[i][i+1] || 0)/22);
      // Motion blur is an estimate. Rapid, sharp motion alone is not a fault.
      const motionBlur = (1-sharpness)*(.45 + .55*change);
      const exposure = clamp(1 - 1.8*(overexposure+underexposure));
      const score = exposure*(.35 + .65*sharpness)*(1-.6*motionBlur);
      const duplicateOf = gaps[i].findIndex((gap,j) => j<i && gap<threshold);
      const quality = {sharpness, overexposure, underexposure, change, motionBlur, score,
        duplicate:duplicateOf !== -1, duplicateOf:duplicateOf !== -1 ? frames[duplicateOf].seconds : null};
      return {seconds, angle:null, quality};
    });

    // Greedy farthest-point sampling balances quality, visual novelty and
    // timeline spread. A later, clearer repeat may win over its earlier twin.
    const best = Math.max(...samples.map(s=>s.quality.score));
    const usable = samples.map((s,i) => i).filter(i => {
      const q = samples[i].quality;
      return q.score >= Math.max(.22, best*.47) && q.sharpness >= .13;
    });
    const selected = [];
    let minGap = Infinity;
    while (selected.length < limits.candidates) {
      let winner, top = -1, winnerGap;
      for (const i of usable) {
        const gap = Math.min(...selected.map(j => gaps[i][j]));
        if (gap < threshold) continue;
        const t = samples[i].seconds;
        const spread = selected.length ? Math.min(...selected.map(j => Math.abs(samples[j].seconds-t))) / duration
          : .5 - Math.abs(t/duration-.5);
        const rank = .46*samples[i].quality.score + .36*clamp(gap/24) + .18*spread*2;
        if (rank > top) { winner=i; top=rank; winnerGap=gap; }
      }
      if (winner === undefined) break;
      selected.push(winner);
      minGap = Math.min(minGap, winnerGap);
    }
    const candidates = selected.sort((a,b)=>a-b).map(i => ({...samples[i], thumbnail:frames[i].thumbnail}));
    const bins = new Set(candidates.map(f => Math.min(4, Math.floor(f.seconds/duration*5))));
    const timeSpan = candidates.length ? (candidates.at(-1).seconds - candidates[0].seconds)/duration : 0;
    const coverage = {sampled:samples.length, usable:usable.length, selected:candidates.length,
      timeSpan, timeBins:bins.size, minDifference:Number.isFinite(minGap) ? minGap : 0};
    return {candidates, samples, coverage};
  }

  let active;
  async function open(file, {signal}={}) {
    if (signal?.aborted) throw aborted();
    active?.close();
    const owner = session(signal);
    active = owner;
    try {
      const blob = await localBlob(file, owner.signal);
      return await owner.load(blob);
    } catch (error) {
      const cancelled = owner.signal.aborted;
      owner.close();
      if (cancelled) throw aborted();
      throw error?.name === 'TurnVideoError' ? error : decodeError();
    }
  }

  function session(lifetime) {
    const controller = new AbortController();
    const signal = controller.signal;
    let video, url, width, height, duration, probed = false, busy = false, seeks = 0;
    function close() {
      if (signal.aborted) return;
      if (active?.close === close) active = null;
      lifetime?.removeEventListener('abort', close);
      controller.abort();
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
        video = null;
      }
      if (url) URL.revokeObjectURL(url);
      url = null;
    }
    lifetime?.addEventListener('abort', close, {once:true});
    function check() {
      if (signal.aborted) throw aborted();
      if (video?.error) throw decodeError();
    }

    function wait(event, start, ms) {
      check();
      return new Promise((resolve, reject) => {
        const media = video;
        const finish = err => {
          clearTimeout(timer);
          signal.removeEventListener('abort', cancel);
          media.removeEventListener(event, done);
          media.removeEventListener('error', failed);
          if (err) reject(err);
          else resolve();
        };
        const cancel = () => finish(aborted());
        const failed = () => finish(decodeError());
        const done = () => finish();
        const timer = setTimeout(() => finish(timeout()), ms);
        signal.addEventListener('abort', cancel);
        media.addEventListener('error', failed);
        media.addEventListener(event, done);
        try { start(); } catch { failed(); }
      });
    }

    async function load(blob) {
      check();
      video = document.createElement('video');
      video.muted = video.playsInline = video.disableRemotePlayback = true;
      video.preload = 'metadata';
      url = URL.createObjectURL(blob);
      const until = performance.now()+limits.metadataMs;
      await wait('loadedmetadata', () => { video.src = url; }, limits.metadataMs);
      check();
      width = video.videoWidth;
      height = video.videoHeight;
      checkSize(width, height);
      // Some recorder WebMs initially report live duration. Probe once,
      // never with an unbounded seek and never accept an unknown duration.
      if (video.duration === Infinity && blob.type === 'video/webm') {
        probed = true;
        seeks++;
        await wait('seeked', () => { video.currentTime = limits.seconds + .1; },
          Math.min(limits.seekMs, until-performance.now()));
        check();
      }
      duration = video.duration;
      checkDuration(duration);
      if (probed) await resetAtEnd(until);
      if (performance.now()>until) throw timeout();
      return Object.freeze({width, height, duration, close, frameAt, scan,
        get closed() { return signal.aborted; },
        get remainingSeeks() { return limits.seeks - seeks; }});
    }

    // At EOF Chromium can signal seeked with the previous last frame still
    // selected. Reload the same blob before the next seek, within its deadline.
    async function resetAtEnd(until) {
      await wait('loadedmetadata', () => video.load(), until-performance.now());
      check();
      if (video.videoWidth !== width || video.videoHeight !== height) throw decodeError();
      if (!probed || video.duration !== Infinity) checkDuration(video.duration);
    }

    async function read(seconds, side, deadline=Infinity) {
      check();
      const until = Math.min(deadline, performance.now()+limits.seekMs);
      const target = Math.min(seconds, Math.max(0,duration-.001));
      if (seeks >= limits.seeks) throw failure('SEEKS', '已达到本次视频跳转上限，请重新选取。');
      if (video.ended || video.currentTime >= duration) await resetAtEnd(until);
      const ms = until - performance.now();
      if (ms <= 0) throw timeout();
      seeks++;
      await wait('seeked', () => { video.currentTime = target; }, ms);
      for (let attempt=0; attempt<4; attempt++) {
        if (attempt) await new Promise(resolve => setTimeout(resolve, 16));
        check();
        if (!probed || video.duration !== Infinity) checkDuration(video.duration);
        if (performance.now() > until) throw timeout();
        if (video.seeking || video.readyState < 2 || Math.abs(video.currentTime-target) > .005 ||
            video.videoWidth !== width || video.videoHeight !== height) throw decodeError();
        const image = capture(video, side);
        if (image) return image;
      }
      throw decodeError();
    }

    // One operation owns the decoder at a time. A cancelled decode is torn
    // down, so late media events cannot resolve a seek on another file.
    async function run(cancel, job) {
      if (signal.aborted || cancel?.aborted) throw aborted();
      if (busy) throw failure('BUSY','视频仍在读取，请等待上一次操作完成。');
      busy = true;
      cancel?.addEventListener('abort', close, {once:true});
      try {
        const result = await job();
        check();
        return result;
      } catch (error) {
        const cancelled = signal.aborted;
        close();
        if (cancelled) throw aborted();
        throw error?.name === 'TurnVideoError' ? error : decodeError();
      } finally {
        cancel?.removeEventListener('abort', close);
        busy = false;
      }
    }
    async function frameAt(seconds, {signal:cancel, maxSide=1280}={}) {
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > duration)
        throw failure('TIME', '请在视频时长内选择时刻。');
      if (!Number.isInteger(maxSide) || maxSide<80 || maxSide>limits.frameSide)
        throw failure('SIDE','画面长边应在 80 到 2048 像素之间。');
      return run(cancel, () => read(seconds, maxSide));
    }
    async function scan({signal:cancel, onProgress}={}) {
      const total = Math.min(limits.samples, Math.max(8, Math.ceil(duration*6)));
      return run(cancel, async () => {
        if (limits.seeks - seeks < total)
          throw failure('SEEKS', '剩余跳转次数不足以扫描，请重新选取视频。');
        const deadline = performance.now() + limits.scanMs;
        const frames = [];
        for (let i=0; i<total; i++) {
          const seconds = (i+.5)*duration/total;
          const thumbnail = await read(seconds, limits.thumbnailSide, deadline);
          check();
          frames.push({seconds, thumbnail, ...measure(thumbnail)});
          onProgress?.({done:i+1, total});
          check();
        }
        return choose(frames, duration);
      });
    }
    return {load, close, signal};
  }

  window.FMTurnVideo = Object.freeze({open, limits});
})();
