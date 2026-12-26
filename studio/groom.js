/* Face Maker 毛发与眉毛。毫米，Z 向上，-Y 朝向观者。所有曲线和颜色均在本地生成。 */
(() => {
  'use strict';
  const {PI, sin, cos, atan2, sqrt, abs, min, max, exp} = Math;
  const TAU = PI * 2;
  const clamp = (x, a = 0, b = 1) => min(b, max(a, x));
  const mix = (a, b, t) => a + (b - a) * t;
  function smooth(a, b, x) {
    const t = clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  }
  function random(seed) {
    return () => ((seed = Math.imul(1664525, seed) + 1013904223 | 0) >>> 0) / 4294967296;
  }

  const range = (id, name, value = 0, lo = -100) =>
    ({id, name, type:'range', default:value, min:lo, max:100, step:1});
  const color = (id, name, value) => ({id, name, type:'color', default:value});
  const select = (id, name, value, items) => ({id, name, type:'select', default:value,
    options:Object.entries(items).map(([value, label]) => ({value, label}))});
  const hairControls = [
    select('hairStyle','发型','part', {none:'无发', crop:'贴头短发', part:'自然侧分', fringe:'前额碎发', sweep:'蓬松后梳', cascade:'分缝中长发',taper:'低蓬渐层短发',texture:'自然短碎刘海'}),
    color('hairColor','发色','#432d24'),
    range('hairline','发际线高度'),
    range('sideburns','鬓角长度'),
    range('hairLength','发长'),
    range('hairVolume','蓬松度'),
    range('rootShade','发根阴影',58,0),
    range('hairLayers','层次感',60,0),
    range('wisps','细碎发丝',48,0)
  ].map(c => ({...c, group:'发型'}));
  const browControls = [
    select('browStyle','眉形','natural', {natural:'自然弯眉', straight:'平直眉', arch:'柳叶弯眉', sword:'英气剑眉', none:'无眉',softFlat:'浅散平眉'}),
    color('browColor','眉色','#40291f'),
    range('browDensity','眉毛密度',68,0),
    range('browWidth','眉毛粗细'),
    range('browArch','眉峰高度'),
    range('browTail','眉尾走向'),
    range('browGap','眉间距')
  ].map(c => ({...c, group:'眉毛'}));

  // Flatten only the search domain. A polar chart avoids a seam through the
  // crown, while the brow chart projects from the front. Each sample keeps
  // the original triangle and barycentric weights, including at the temples.
  function chart({base, indices, model}, brow) {
    const uv = new Float32Array(base.length / 3 * 2);
    const normals = new Float32Array(base.length);
    const step = brow ? 2 : 5;
    const cell = (x, y) => (y + 64) * 128 + x + 64;
    const bins = [];
    const count = model.materials[0].count;
    for (let i = 0, j = 0; i < base.length; i += 3, j += 2) {
      const x = base[i], y = base[i+1], z = base[i+2];
      if (brow) {
        if (z < 0 || z > 48 || y > 38 || abs(x) > 74) { uv[j] = NaN; continue; }
        uv[j] = x;
        uv[j+1] = z;
      } else {
        if (z < -115) { uv[j] = NaN; continue; }
        const a = x/78, b = (y-76)/95, r = sqrt(a*a + b*b);
        const scale = 85 * atan2(r, (z-22)/90) / (r || 1);
        uv[j] = scale * a;
        uv[j+1] = scale * b;
      }
    }
    for (let i = 0; i < count; i += 3) {
      const a = indices[i], b = indices[i+1], c = indices[i+2];
      const x = uv[2*a], y = uv[2*a+1], x1 = uv[2*b], y1 = uv[2*b+1], x2 = uv[2*c], y2 = uv[2*c+1];
      const det = (x1-x)*(y2-y) - (y1-y)*(x2-x);
      // Skip the rear of the ear and inside of the mouth or orbit.
      if (!(det > 1e-7) || det > 500) continue;
      const ia = a*3, ib = b*3, ic = c*3;
      const dx = base[ib]-base[ia], dy = base[ib+1]-base[ia+1], dz = base[ib+2]-base[ia+2];
      const ex = base[ic]-base[ia], ey = base[ic+1]-base[ia+1], ez = base[ic+2]-base[ia+2];
      for (const k of [ia,ib,ic]) {
        normals[k] += dy*ez-dz*ey;
        normals[k+1] += dz*ex-dx*ez;
        normals[k+2] += dx*ey-dy*ex;
      }
      const tri = {ia,ib,ic,x,y,ux:(y2-y)/det,uy:(x-x2)/det,vx:(y-y1)/det,vy:(x1-x)/det};
      for (let v = Math.floor(min(y,y1,y2)/step); v <= max(y,y1,y2)/step; v++) {
        for (let u = Math.floor(min(x,x1,x2)/step); u <= max(x,x1,x2)/step; u++) {
          const id = cell(u,v);
          (bins[id] || (bins[id] = [])).push(tri);
        }
      }
    }
    for (let i = 0; i < normals.length; i += 3) {
      const s = 1 / (sqrt(normals[i]**2 + normals[i+1]**2 + normals[i+2]**2) || 1);
      normals[i] *= s; normals[i+1] *= s; normals[i+2] *= s;
    }
    return (x,y) => {
      const list = bins[cell(Math.floor(x/step), Math.floor(y/step))];
      if (!list) return null;
      let hit = null, best = -Infinity;
      for (let i = 0; i < list.length; i++) {
        const q = list[i], dx = x-q.x, dy = y-q.y;
        const u = dx*q.ux + dy*q.uy, v = dx*q.vx + dy*q.vy, w = 1-u-v;
        if (min(w,u,v) < -1e-6) continue;
        const a = q.ia, b = q.ib, c = q.ic;
        const px = base[a]*w + base[b]*u + base[c]*v;
        const py = base[a+1]*w + base[b+1]*u + base[c+1]*v;
        const pz = base[a+2]*w + base[b+2]*u + base[c+2]*v;
        const score = brow ? -py : px*px + (py-76)**2 + (pz-22)**2;
        if (score <= best) continue;
        best = score;
        let nx = normals[a]*w + normals[b]*u + normals[c]*v;
        let ny = normals[a+1]*w + normals[b+1]*u + normals[c+1]*v;
        let nz = normals[a+2]*w + normals[b+2]*u + normals[c+2]*v;
        const s = 1 / (sqrt(nx*nx + ny*ny + nz*nz) || 1);
        hit = {a,b,c,u,v,x:px,y:py,z:pz,nx:nx*s,ny:ny*s,nz:nz*s};
      }
      return hit;
    };
  }

  // One binding for each cross-section, shared by its two edges and crest.
  // Position updates use deltas because the viewer reuses the same array.
  class Strands {
    constructor(kind, capacity) {
      this.kind = kind;
      // Capacity is an upper bound on the generator's fixed guide counts.
      // Keep working arrays packed, avoiding hundreds of thousands of
      // temporary boxed numbers while a length slider is moving.
      this.xyz = new Float32Array(capacity*3);
      this.normals = new Float32Array(capacity*3);
      this.indices = new Uint32Array(capacity*4);
      this.shade = new Float32Array(capacity*2);
      this.bindings = new Float32Array(capacity*3+34000);
      this.fibers = kind === 'hair' ? new Float32Array(capacity*3) : null;
      this.n = this.nb = this.ni = this.phase = 0;
    }
    bind(p) {
      const b = this.bindings, i = this.nb;
      b[i] = this.n*3; b[i+1] = p.a; b[i+2] = p.b; b[i+3] = p.c;
      b[i+4] = p.u; b[i+5] = p.v;
      this.nb += 6;
    }
    vertex(p, lift, value, root, sx = 0, sy = 0, sz = 0, width = 0, lean = 0) {
      const j = this.n++, i = j*3;
      this.xyz[i] = p.x+p.nx*lift+sx*width;
      this.xyz[i+1] = p.y+p.ny*lift+sy*width;
      this.xyz[i+2] = p.z+p.nz*lift+sz*width;
      const inv = 1/sqrt(1+lean*lean);
      this.normals[i] = (p.nx+sx*lean)*inv;
      this.normals[i+1] = (p.ny+sy*lean)*inv;
      this.normals[i+2] = (p.nz+sz*lean)*inv;
      this.shade[2*j] = value;
      this.shade[2*j+1] = root;
    }
    triangle(a,b,c) {
      const i = this.ni;
      this.indices[i] = a; this.indices[i+1] = b; this.indices[i+2] = c;
      this.ni += 3;
    }
    quad(a,b,c,d) {
      this.triangle(a,b,c);
      this.triangle(b,d,c);
    }
    curve(points, ridged) {
      const n = points.length;
      if (n < 2) return;
      const stride = ridged ? 3 : 2;
      const seed = ridged ? (this.phase += 19) % 31 : 0;
      let radius = 0;
      for (const p of points) radius = max(radius,p.width);
      for (let i = 0; i < n; i++) {
        const p = points[i], a = points[max(0,i-1)], b = points[min(n-1,i+1)];
        const tx = b.x-a.x, ty = b.y-a.y, tz = b.z-a.z;
        let sx = p.ny*tz-p.nz*ty, sy = p.nz*tx-p.nx*tz, sz = p.nx*ty-p.ny*tx;
        const inv = 1 / (sqrt(sx*sx+sy*sy+sz*sz) || 1);
        sx *= inv; sy *= inv; sz *= inv;
        const j = this.n;
        this.bind(p);
        // A clipped lock is thinner and flatter than a long combed ridge.
        const lean = this.clipped ? (ridged ? .094 : .125) : ridged ? .23 : .18;
        this.vertex(p,p.h,p.value*(ridged ? .86 : .93),p.root,sx,sy,sz,-p.width,-lean);
        if (ridged) this.vertex(p,p.h+(this.clipped ? .055 : .15)*p.width,p.value*(this.clipped ? 1 : 1.07),p.root);
        this.vertex(p,p.h,p.value*(ridged ? .87 : 1),p.root,sx,sy,sz,p.width,lean);
        if (ridged) {
          for (let k = 0; k < 3; k++) {
            const offset = 3*(j+k);
            this.fibers[offset] = seed + (k-1)*radius*(7+seed*.063);
            this.fibers[offset+1] = i/(n-1);
            this.fibers[offset+2] = smooth(.1,.6,p.width);
          }
        }
        if (i) for (let k = j; k < j+stride-1; k++) this.quad(k-stride,k,k-stride+1,k+1);
      }
    }
    finish() {
      const len = this.n*3;
      if (len > this.xyz.length || this.nb > this.bindings.length || this.ni > this.indices.length)
        throw Error('发束网格超出预留空间。');
      const geometry = {kind:this.kind, positions:new Float32Array(len),
        normals:this.normals.subarray(0,len), indices:this.indices.subarray(0,this.ni),
        colors:new Float32Array(len)};
      if (this.fibers) geometry.fibers = this.fibers.subarray(0,len);
      const xyz = this.xyz.subarray(0,len), bindings = this.bindings.subarray(0,this.nb);
      const shade = this.shade.subarray(0,this.n*2);
      let pigment, shadow;
      return {
        geometry,
        fit(base, next, changed, moved) {
          const dest = geometry.positions;
          for (let i = 0; i < bindings.length; i += 6) {
            const end = i+6 < bindings.length ? bindings[i+6] : xyz.length;
            const a = bindings[i+1], b = bindings[i+2], c = bindings[i+3];
            if (changed) {
              // A section can move with its root, or because a nearby
              // skin cell changed the clearance of just one of its edges.
              let update = changed[a] || changed[b] || changed[c];
              for (let j = bindings[i]; !update && j < end; j += 3) update = moved[j/3];
              if (!update) continue;
              moved.fill(1, bindings[i]/3, end/3);
            }
            const u = bindings[i+4], v = bindings[i+5], w = 1-u-v;
            for (let k = 0; k < 3; k++) {
              const d = w*(next[a+k]-base[a+k]) + u*(next[b+k]-base[b+k]) + v*(next[c+k]-base[c+k]);
              for (let j = bindings[i]+k; j < end; j += 3) dest[j] = xyz[j]+d;
            }
          }
        },
        tint(hex, strength) {
          if (pigment === hex && shadow === strength) return;
          pigment = hex; shadow = strength;
          const rgb = parseInt(hex.slice(1),16);
          const r = (rgb >>> 16)/255, g = ((rgb >>> 8)&255)/255, b = (rgb&255)/255;
          for (let i = 0, j = 0; i < shade.length; i += 2, j += 3) {
            const v = shade[i]*(1-strength*shade[i+1]);
            geometry.colors[j] = clamp(r*v);
            geometry.colors[j+1] = clamp(g*v);
            geometry.colors[j+2] = clamp(b*v);
          }
        }
      };
    }
  }

  function point(p, h, width, value, root) {
    p.h = h; p.width = width; p.value = value; p.root = root;
    return p;
  }

  function brows(surface, options) {
    const {browStyle, browWidth, browDensity, browGap, browArch, browTail} = options;
    // Inboard height, peak rise, peak position, outer height, half width, span.
    const [head,rise,peak,tail,radius,span] = {
      natural:[14.4,4.1,.63,11.5,3.08,43],
      straight:[15.6,.75,.62,13.5,3.03,41.6],
      softFlat:[14.5,1.35,.59,12.1,3.04,42.4],
      arch:[13.4,8.2,.62,12.4,2.29,44],
      sword:[12.6,7.3,.76,19.1,3.42,44.6]
    }[browStyle];
    const girth = radius * (1+browWidth*.0052);
    const inner = 12.8+browGap*.045;
    const length = span-browGap*.019;
    const diffuse=browStyle==='softFlat';
    const count = Math.round((diffuse?6.6:8.1) * browDensity * (girth/2.85)**.7);
    const paths = new Strands('brow',count*20);
    const crest = head+rise+browArch*.045;
    const angular = browStyle === 'sword';
    const center = t => {
      const a = clamp(t/peak), b = clamp((t-peak)/(1-peak));
      const ascent = angular ? a**1.08 : smooth(-.06,1,a);
      return mix(head,crest,ascent) + (tail+browTail*.049-crest)*(angular ? b : b**1.64);
    };
    const half = t => girth * (.58+.42*smooth(0,.135,t)) *
      (1-.17*t) * (1-.94*smooth(angular ? .65 : .47,1.05,t));
    for (const side of [-1,1]) {
      const rng = random(92381 + side*541);
      for (let i = 0; i < count; i++) {
        const start = .925*rng()**1.16;
        // Scatter the outer fringe around the main fan. A hard shared
        // endpoint would turn hundreds of tips into a drawn tail.
        const wisp=diffuse && rng()<.29;
        const jitter=diffuse ? (rng()-.5)*(.48+2.1*start+1.4*+wisp) : 0;
        const band = rng()*2-1, base = band * (.78+.25*rng());
        // The inner fan grows up. Above and below the crest the streams
        // cross towards a common tail. Stragglers soften the lower edge.
        const fan = 1-smooth(.02,.32,start);
        const end = min(diffuse?.93+.102*rng():1+.015*rng(),start+(.099+.103*rng())*(1-.67*fan));
        const towards = mix(.2*band + (rng()-.46)*1.23, .64+.5*rng(),fan);
        const origin = mix(base,min(base,.14-rng()*.95),fan);
        const size = (.054+.055*rng())*(1-.29*fan)*(1+browWidth*.0017)*(wisp?.57:diffuse?.86:1);
        const curl = (.44-.22*band)*(.4+.8*rng());
        const hue = (.87+.53*rng())*(1+.31*fan+.24*start);
        const lift = .11 + .36*rng();
        const points = [];
        for (let j = 0; j <= 4; j++) {
          const t = j/4, f = mix(start,end,t);
          const x = side*(inner+length*f);
          const z = max(6.8, center(f)+jitter + half(f)*mix(origin,towards,t)
            + sin(PI*t)*curl + side*sin(5*f)*.15);
          const p = surface(x,z);
          if (!p) break;
          points.push(point(p, .028+lift*sin(2.51*t)+.12*t,
            size*(.5+.5*smooth(0,.25,t))*(1-.96*t**2.2), hue*(.84+.28*t),0));
        }
        paths.curve(points,false);
      }
    }
    return paths.finish();
  }

  // Distance from the crown in the polar chart. The narrow lobe just
  // ahead of the helix is the sideburn, independent of the nape.
  function hairline(options) {
    const high = options.hairline*.12;
    const side = options.sideburns*.168;
    const nape = options.hairLength*.06;
    const profile = [
      [0,96-high],[12,93-high],[27,95-high],[40,97-high*.84],
      [48,107-high*.54],[54,124-high*.35],[59,129-high*.25],
      [64,139],[69,154+side*.32],[74.8,166+side],[78,159+side*.53],
      [81.5,147],[87,143],[98,142],[104,145],[108,157],[112,176],
      [117,187+nape*.65],[130,195+nape],[147,202+nape],[161,199+nape],[180,202+nape]
    ];
    const step = PI / 720;
    const table = new Float32Array(1441);
    for (let i = 0; i <= 1440; i++) {
      const a = (i-720)*step, degrees = abs(i-720)/4;
      let j = 0;
      while (profile[j+1][0] < degrees) j++;
      const [x,y] = profile[j], [x1,y1] = profile[j+1];
      const [l,lo] = profile[max(j-1,0)], [r,hi] = profile[min(j+2,profile.length-1)];
      const t = (degrees-x)/(x1-x);
      const start = (y1-lo)/(x1-l), end = (hi-y)/(r-x);
      const curve = mix(y,y1,t*t*(3-2*t)) + (x1-x)*t*(1-t)*((1-t)*start-t*end);
      table[i] = curve + .66*sin(9*a)+.47*sin(17*a+1)+.42*sin(33*a)+.21*sin(73*a);
    }
    return a => {
      const f = clamp(a/step+720,0,1439.999);
      const j = Math.floor(f);
      return mix(table[j],table[j+1],f-j);
    };
  }

  // Refit a coarse cylindrical envelope from the deformed head and neck.
  // Only the hanging lengths use this pass. Bound roots keep their exact
  // barycentric attachments, including at low hairlines and thin temples.
  function avoidSkin(mesh,paths,ranges) {
    const step=5, cols=72, rows=64;
    const skin=Array.from(new Set(mesh.indices.subarray(0,mesh.model.materials[0].count)),
      v=>3*v).filter(i=>mesh.base[i+2]<95);
    const grid=new Float32Array(rows*cols), radius=grid.slice(), previous=grid.slice();
    const changedCells=new Uint8Array(grid.length);
    const result=paths.finish(), fit=result.fit;
    // Each hanging vertex remembers the lower corner of its interpolation
    // cell, before projection. Refit from the original binding, never from
    // the last pushed-out position, to avoid drift during undo and redo.
    const cells=new Int16Array(result.geometry.positions.length/3).fill(-1);
    result.fit=(base,next,changed,moved)=>{
      if(changed) previous.set(radius);
      grid.fill(0);
      for(const i of skin) {
        const x=next[i], y=next[i+1]-76, z=next[i+2];
        const column=Math.round(atan2(x,-y)*cols/TAU+cols)%cols;
        const row=clamp(Math.round((85-z)/step),0,rows-1);
        const j=row*cols+column;
        grid[j]=max(grid[j],sqrt(x*x+y*y));
      }
      for(let row=1;row<rows-1;row++) for(let col=0;col<cols;col++) {
        const m=row*cols+col, a=row*cols+(col+cols-1)%cols, b=row*cols+(col+1)%cols;
        radius[m]=max(grid[a],grid[m],grid[b],grid[m-cols],grid[m+cols],
          grid[a-cols],grid[a+cols],grid[b-cols],grid[b+cols]);
      }
      const p=result.geometry.positions;
      if(changed) {
        for(let a=0;a<radius.length-cols;a++) {
          const b=a%cols===cols-1?a+1-cols:a+1;
          changedCells[a]=radius[a]!==previous[a] || radius[b]!==previous[b] ||
            radius[a+cols]!==previous[a+cols] || radius[b+cols]!==previous[b+cols];
        }
        for(let j=0;j<cells.length;j++) if(cells[j]>=0 && changedCells[cells[j]]) moved[j]=1;
      }
      fit(base,next,changed,moved);
      for(const [begin,end,top=45] of ranges) for(let i=begin*3;i<end*3;i+=3) {
        if(changed && !moved[i/3]) continue;
        const z=p[i+2];
        if(z>=top) {cells[i/3]=-1; continue;}
        const x=p[i], y=p[i+1]-76, r=sqrt(x*x+y*y);
        const u=atan2(x,-y)*cols/TAU+cols, v=min(rows-2.01,(85-z)/step);
        const col=Math.floor(u)%cols, row=Math.floor(v), f=u%1;
        const a=row*cols+col, b=row*cols+(col+1)%cols;
        cells[i/3]=a;
        const limit=mix(mix(radius[a],radius[b],f),mix(radius[a+cols],radius[b+cols],f),v%1);
        const d=limit+2-r;
        const scale=1+.5*(d+sqrt(d*d+15))*smooth(top,top-31,z)/r;
        p[i]=x*scale;
        p[i+1]=76+y*scale;
      }
    };
    return result;
  }

  // Start each row on either side of a real part in the scalp chart.
  // After the temple, let the hair leave the scalp. All free sections
  // inherit the final scalp triangle's motion, never the ear or the jaw.
  function cascade(surface,options,mesh) {
    const paths=new Strands('hair',251000);
    const count=162, crown=20, fall=22, total=crown+fall;
    const length=options.hairLength*.01, volume=options.hairVolume*.01;
    const layers=options.hairLayers*.01, wisps=options.wisps*.01;
    const edge=hairline(options);
    const start=-edge(.07)+1;
    // Follow a shallow S across the scalp. Let groups of roots overlap
    // slightly at irregular intervals as they approach the crown whorl.
    const split=y=>(9-.085*y+3.9*sin(y*.053)+.96*sin(y*.19)+.37*sin(y*.31))*smooth(65,-3,y);
    const curl=(u,t)=>sin(13*u+6*t)+.46*sin(31*u-4*t);
    const ranges=[];
    for (const side of [-1,1]) {
      const first=paths.n;
      let previous=[];
      for(let i=0;i<=count;i++) {
        const rand=random(Math.imul(4911+7127*i+side*674,0x9e3779b1));
        const u=i/count, front=smooth(.46,0,u), back=smooth(.34,.82,u);
        const rootY=mix(start,71,u)+.72*(rand()-.5);
        const partWidth=.48+.31*sin(29*u)+.21*sin(73*u+side)+.52*(rand()-.5);
        const rootX=split(rootY)+side*partWidth*smooth(.78,.36,u);
        const a=mix(.77,PI,u), sx=side*sin(a), sy=-cos(a);
        const temple=smooth(.07,.30,u)*smooth(.57,.34,u);
        const body=(14+4*volume+layers*2*curl(u,0))*(1-.23*front)+11*temple;
        const wave=rand()*TAU, height=layers*(rand()-.5)*4;
        const width=1.13+rand()*1.17, value=.79+.34*rand()+.055*curl(u,.54);
        // Correlate neighbouring guides, then loosen individual strands.
        // Keep direction and length independent of the flyaway count.
        const phase=39*u+side*1.72+1.56*sin(14*u+side);
        const bunch=sin(phase), bend=sin(phase*1.37+side);
        const flip=sin(phase*.84+side*2.1);
        const depth=layers*.72+.36;
        const sweep=4.5*front*sin(phase*.56+.7*side);
        const ridge=(1.72*bunch+.75*sin(phase*2.1+.6))*depth;
        const row=[];
        for(let j=0;j<=crown;j++) {
          const t=j/crown, arch=sin(t*PI), w=sin(.5*PI*t);
          // The tangent turns radially outwards as the guide reaches the ear.
          const x=rootX*(1-t)**2+sx*124*t+side*arch*(7.*front+layers*sin(wave+t*5)+ridge);
          const y=rootY*(1-t*t)+sy*124*t*t+front*arch*(3*side-2+sweep)
            +depth*arch*(sin(wave+4*t)+3.8*sin(phase*.46+t*3.1));
          const p=surface(x,y);
          const lift=.23+(body+height*.85+arch*(1.7+3.6*front+layers*curl(u,t))+
            ridge*smooth(.05,.41,t))*smooth(0,.39+.032*bend,t);
          row.push(point(p,lift,width*(.17+.83*smooth(0,.29,t)),value*(.88+.12*w),.14+.5*(1-smooth(0,.4,t))));
        }
        const anchor=row[crown], h=anchor.h;
        const x0=anchor.x+h*anchor.nx, y0=anchor.y+h*anchor.ny, z0=anchor.z+h*anchor.nz;
        const end=-141-21*length+10*back+front*(15-8*side)-15*sin(PI*u)
          +depth*(12*bunch+8*sin(phase*1.67)+29*(rand()-.5));
        const fly=rand()-.5;
        for(let j=1;j<=fall;j++) {
          const t=j/fall, root=smooth(0,.29,t), tip=smooth(.64,1,t);
          const hook=smooth(.66+.08*bend,1,t);
          const waveX=(2.5+layers*3)*curl(u,t)*root+height*sin(9*t+wave)*t;
          const turnOut=depth*(16*flip+9*fly);
          const bow=depth*root*(2.5*sin(phase*.65+8*t)+2.3*bend*sin(6*t));
          const radius=3*sin(t*PI)+3*back*tip+2*temple*tip+waveX+bow
            +turnOut*hook*hook-6*depth*flip*sin(PI*hook);
          const swing=9*sin(27*u+4*t+side)*t*layers+fly*13*tip+
            depth*(5.6*sin(phase*.52+6*t)*root+8*bend*hook+7*bunch*sin(PI*hook));
          const x=x0+sx*radius+side*(front*(4*sin(2*PI*t)-4*tip)+3*temple*root)+sy*swing;
          const y=y0+sy*radius+front*(4*sin(PI*t)-9*tip)-temple*12*tip+3*sin(10*u+4*t)*root-sx*swing;
          const z=mix(z0,end,t)+abs(turnOut)*.52*hook*hook;
          const turn=side*(.055*waveX+.15*tip+.16*bow/4);
          const slope=.038*turnOut*sin(PI*hook*.67);
          const p={...anchor,x,y,z,nx:sin(side*a+turn)*cos(slope),ny:-cos(side*a+turn)*cos(slope),nz:sin(slope)};
          const taper=1-.988*smooth(.60+.15*fly+.058*bunch,.99,t);
          row.push(point(p,0,width*taper,value*(1+.044*sin(wave+4*t)),.16*(1-t)));
        }
        // Spread the bend over adjacent sections so the S wave has no
        // hard horizontal step where it separates from the scalp.
        for(let j=crown+5;j<total;j++) {
          const p=row[j], prev=row[j-1], next=row[j+1];
          p.x=.6*p.x+.2*(prev.x+next.x);
          p.y=.6*p.y+.2*(prev.y+next.y);
        }
        // Smooth the tangent where a combed arc turns into a hanging lock.
        for(let j=crown-5;j<=crown+5;j++) {
          const p=row[j];
          p.x+=p.nx*p.h; p.y+=p.ny*p.h; p.z+=p.nz*p.h;
          p.h=0;
        }
        for(let step=0;step<6;step++) for(let j=crown-4;j<=crown+4;j++) {
          const p=row[j], prev=row[j-1], next=row[j+1];
          p.x=.5*p.x+.25*(prev.x+next.x);
          p.y=.5*p.y+.25*(prev.y+next.y);
          p.z=.5*p.z+.25*(prev.z+next.z);
          const nx=.5*p.nx+.25*(prev.nx+next.nx), ny=.5*p.ny+.25*(prev.ny+next.ny);
          const nz=.5*p.nz+.25*(prev.nz+next.nz), inv=1/sqrt(nx*nx+ny*ny+nz*nz);
          p.nx=nx*inv; p.ny=ny*inv; p.nz=nz*inv;
        }
        // Join neighbours below their ridges. Leave the part and the tips
        // open. No scalp cover traverses the gap between the two roots.
        const current=[];
        for(let j=0;j<total-12;j++) {
          const p=row[j], v=paths.n;
          current.push(v);
          paths.bind(p);
          paths.vertex(p,j<4 ? .26+.62*p.h : p.h-2.2,p.value*.82,p.root+.04);
          paths.fibers[3*v]=i*19;
          paths.fibers[3*v+1]=j/total;
          paths.fibers[3*v+2]=1;
          if(i&&j) paths.quad(previous[j-1],previous[j],v-1,v);
        }
        previous=current;
        paths.curve(row,true);
        // Stagger the underside and separate the tips into softer filaments.
        for(let k=0;k<6;k++) {
          const drift=14*(rand()-.5), drop=28*rand()-16, phase=rand()*TAU;
          const shade=.83+.36*rand(), width=.135+.212*rand(), depth=rand()*6-3;
          paths.curve(row.slice(-17).map((p,j)=>{
            const f=j/16, s=sin(phase+f*6)*(1+2*wisps)*smooth(0,.35,f)+drift*f*f;
            return {...p,x:p.x-p.ny*s,y:p.y+p.nx*s,z:p.z+f*drop,
              h:depth*smooth(0,.36,f)+sin(phase+f*6)*f*2.4,
              width:width*(1-.95*f*f)*smooth(-.02,.23,f),value:p.value*shade};
          }),false);
        }
        // Offset fine strands independently in tangent and normal directions.
        // Broken tips and a few longer strays keep the silhouette porous.
        const strands=2+(rand()<wisps?1:0);
        for(let k=0;k<strands;k++) {
          const loose=k===2, offset=(rand()-.5)*width*2, phase=rand()*TAU;
          const lift=.26+.66*rand()+(loose?wisps*5:0), drop=rand()*15-6;
          const shade=.85+.49*rand(), thin=.064+rand()*.089;
          const points=row.map((p,j)=>{
            const f=j/total, g=smooth(0,.17,f), tail=smooth(.61,1,f);
            const sweep=offset+sin(phase+f*8)*g*(.74+3.6*tail+(loose?4*wisps:0));
            return {...p,x:p.x-sweep*p.ny,y:p.y+sweep*p.nx,z:p.z+tail*drop,
              h:p.h+lift*g*(.79+.21*sin(f*9+phase)),value:p.value*shade,width:thin*(1-.92*tail)};
          });
          paths.curve(points,false);
        }
        // A few longer face-framing strands leave the main sweep early.
        if(i<6) {
          const stray=random(128+i*364+side);
          for(let k=0;k<10;k++) {
            const arc=1.3+stray()*8*wisps, bend=2+stray()*11*wisps;
            const phase=stray()*TAU, width=.047+.11*stray(), value=.82+.41*stray();
            const n=total-2-Math.floor(stray()*15);
            paths.curve(row.slice(0,n).map((p,j)=>{
              const t=j/(n-1), out=smooth(.12,.41,t);
              const loose=out*(.65+.35*sin(phase+6*t));
              return {...p,x:p.x-side*loose*(bend+4*sin(t*8)),y:p.y-out*arc,
                z:p.z-(arc+bend)*.63*sin(PI*t)**2,
                width:width*(1-.97*t**3),value,h:p.h+out*4};
            }),false);
          }
        }
      }
      ranges.push([first,paths.n]);
      // Short baby hairs run from the frontal hairline into the longer
      // crown. Finer locks curve outwards in front of the ear.
      const rand=random(8673+side);
      for(let i=0;i<245;i++) {
        const y=mix(start,48,rand()), x=split(y)+side*(rand()*2-1.42);
        const len=8+15*rand(), width=.048+.05*rand(), drift=rand()*16-8;
        const points=[];
        for(let j=0;j<=5;j++) {
          const t=j/5, p=surface(x+side*t*len,y+t*drift);
          points.push(point(p,.21+6.4*t*t+sin(PI*t),width*(1-.91*t*t),1.06,.4));
        }
        paths.curve(points,false);
      }
      for(let i=0;i<620;i++) {
        const a=side*(.11+rand()*1.22), len=9+17*rand();
        const r=edge(a)+(rand()-.6)*(5+8*wisps);
        const tilt=side*(.14+.23*rand()), width=.049+.072*rand(), tone=.95+.41*rand();
        const points=[];
        for(let j=0;j<=5;j++) {
          const t=j/5, b=a+tilt*t, d=r-len*t;
          const p=surface(d*sin(b),-d*cos(b));
          points.push(point(p,.06+(4+4*wisps)*t*t,width*(.14+.81*sin(PI*t)),tone,.47*(1-t)));
        }
        paths.curve(points,false);
      }
      for(let i=0;i<48+72*wisps;i++) {
        const a=side*(.8+.38*rand()), r=edge(a)-6*rand(), p=surface(r*sin(a),-r*cos(a));
        const drop=20+rand()*62+options.sideburns*.13, bend=5+13*rand();
        const width=.069+.104*rand(), value=.86+.49*rand(), points=[];
        for(let j=0;j<=12;j++) {
          const t=j/12, bow=sin(t*PI);
          const q={...p,x:p.x+side*(8*t+bend*bow),y:p.y-bow*bend-5*t,z:p.z-t*drop};
          points.push(point(q,.1+4*t,width*(1-.97*t*t),value,.21*(1-t)));
        }
        // Keep the root pair attached and allow only the free end to move.
        ranges.push([paths.n+2,paths.n+2*points.length,75]);
        paths.curve(points,false);
      }
    }
    return avoidSkin(mesh,paths,ranges);
  }

  function hair(surface, options,mesh) {
    if (options.hairStyle==='cascade') return cascade(surface,options,mesh);
    const {hairStyle} = options;
    const short = hairStyle==='taper'||hairStyle==='texture';
    const bang = hairStyle==='texture';
    const paths = new Strands('hair',short ? 208000 : hairStyle === 'crop' ? 96000 :
      hairStyle === 'fringe' ? 168000 : 151000);
    paths.clipped=short;
    const outline = hairline(options);
    const edge = short ? a=>outline(a)-7.5*smooth(1.11,1.29,abs(a))*smooth(1.48,1.32,abs(a)) : outline;
    const crop = hairStyle === 'crop'||short, parted = hairStyle === 'part';
    const swept = hairStyle === 'sweep', fringe = hairStyle === 'fringe';
    const length = 1+options.hairLength*.0036;
    const body = 1+options.hairVolume*.0053;
    const layers = options.hairLayers*.01, wisps = options.wisps*.01;
    const rng = random(871333);
    const partAt = y => 28-.093*y+1.8*sin(.039*y);
    // Both passes travel down the same gently turning scalp paths. Drop
    // their sideways drift near the ears so the temple points stay fine.
    const flow=(a,r)=>a+(.38-.18*sin(a))*smooth(128,14,r)+.046*sin(a*3+r*.03)*smooth(121,81,r);
    const temple=a=>smooth(.81,1.14,abs(a))*smooth(2,1.56,abs(a));
    function volume(x,y,dist) {
      const top = smooth(130,49,abs(x))*smooth(136,6,y);
      const size = short ? 1.54+top*(bang?6.2:4.9) : crop ? 4.2+top*2.9 : 7.3+top*(swept ? 11 : 8.5);
      const ripple = .058*sin(.098*x+.034*y)+.035*sin(.17*y-.048*x);
      const valley = parted ? .26*smooth(18,1,abs(x-partAt(y)))*smooth(48,21,y) : 0;
      const crest = parted ? (11*smooth(75,2,abs(x+25))+4*smooth(51,0,abs(x-66)))*
        smooth(83,-40,y) : 0;
      return .24+(size+crest)*body*(.59+.41*length)*smooth(-.6,crop ? 16 : 32,dist)*
        (1+ripple*layers-valley);
    }
    // Shadow between the locks. Taper into the skin inside the actual
    // hairline so the outline consists of individual strands.
    const rings = 29, cols = 192;
    const crown = surface(0,0);
    paths.bind(crown);
    paths.vertex(crown,volume(0,0,100)*.65,.78,.63);
    for (let j = 1; j <= rings; j++) {
      for (let i = 0; i < cols; i++) {
        const a = i*TAU/cols-PI;
        const inset=short?10+4*smooth(.55,1.3,abs(a))+6*temple(a)+1.8*sin(55*a):4.7;
        const r = (edge(a)-inset)*(1-(1-j/rings)**1.38);
        const x = r*sin(a), y = -r*cos(a), d = edge(a)-r;
        const p = surface(x,y);
        paths.bind(p);
        paths.vertex(p,volume(x,y,d)*.62,.76+.12*rng(),.55+.19*smooth(20,1,d));
        const curr = (j-1)*cols + i+1;
        const next = curr + (i===cols-1 ? 1-cols : 1);
        if (j === 1) paths.triangle(0,curr,next);
        else paths.quad(curr-cols,curr,next-cols,next);
      }
    }

    // Guide knots are sampled on the real scalp, with a separate lifted
    // centreline. Each lock has a rounded cross-section plus finer strays.
    function lock(knots, width, value, fine = false, inner = false) {
      const points = [];
      for (const knot of knots) {
        const p = surface(knot.x,knot.y);
        if (!p) break;
        // Underlying radial hairs sit in shadow on either side of the
        // part. Keep their tips from shining through the darker roots.
        const seam = inner && parted ? max(smooth(13,3,abs(knot.x-partAt(knot.y))) *
          smooth(74,46,knot.y),.22*smooth(69,104,abs(knot.x))*smooth(12,-35,knot.y)) : 0;
        points.push(point(p,knot.h,width*knot.w,value*knot.v*(1-.16*seam),mix(knot.root,.86,seam)));
      }
      paths.curve(points,!fine);
    }

    function brushTemple(a,r) {
      if (!parted) return a;
      const shift = .29*sin(a)*smooth(.61,1.33,abs(a))*smooth(2.3,1.63,abs(a))*
        smooth(36,79,r)*smooth(143,84,r);
      // Keep the combed layer inside the temple recess at all hairline heights.
      return a-shift*smooth(-2,10,edge(a-shift)-r);
    }

    // Continuous coverage on the occiput and temples. Stagger the tips,
    // with the widest part of each lock on the widest part of the skull.
    function foundation() {
      const columns = 307;
      for (let i = 0; i < columns; i++) {
        const a = (i+.19*rng())/columns*TAU-PI;
        const boundary = edge(a), phase = TAU*rng();
        const turn = .18*sin(a)*(.7+.3*rng());
        const end = boundary-(short ? 6+8*rng()+7*temple(a):1.8+2.7*rng());
        const width = 2.13+.82*rng(), shade = .82+.29*rng();
        const lift = (.86+.14*rng());
        const steps = Math.ceil(end/8);
        const knots = [];
        for (let j = 0; j <= steps; j++) {
          const t = j/steps;
          const r = end*(1-(1-t)**1.26);
          const theta = short ? flow(a,r) : brushTemple(a + .71*(1-smooth(0,99,r)) - turn*sin(PI*t),r);
          const d = max(.3,edge(theta)-r);
          const wave = layers*sin(phase+10*t);
          const x = r*sin(theta), y = -r*cos(theta);
          const h = volume(x,y,d)*lift*(short ? (.78+.16*smooth(14,66,r)) : 1) + .35*wave;
          knots.push({x,y,h:.12+h, w:(.25+.75*smooth(0,54,r))*(.09+.91*smooth(0,12,d)),
            v:.94+.06*wave,root:.21+.51*smooth(16,0,d)});
        }
        lock(knots,short ? width*.74 : width,shade,false,true);
      }
    }
    foundation();

    // Overlapping short layers break up the longer silhouette.
    function undercut(fine) {
      const rng = random(fine ? 7101 : 8811);
      const count = fine ? Math.round(704+1340*wisps) : (crop ? 1180 : 700);
      for (let i = 0; i < count; i++) {
        const a = TAU*rng()-PI;
        const boundary = edge(a);
        const border = i%3 === 0;
        const end = border ? boundary + (fine ? 6 : 2)*rng()-4.5 : boundary*sqrt(rng());
        const sweep = (.12+.18*rng())*sin(a)*smooth(45,96,end);
        const reach = (crop ? 18+19*rng() : 29+35*rng())*length;
        const steps = crop ? 4 : 6;
        const width = (fine ? .071+.16*rng() : .56+1.14*rng())*
          (short?smooth(-5,15,boundary-end)*.82+.18:1);
        const shade = .91+rng()*.37;
        const phase = rng()*TAU;
        const raised = (.18+rng())*layers;
        const knots = [];
        for (let j = 0; j <= steps; j++) {
          const t = j/steps;
          const uncombed = a-sweep*(1-t)*min(1,reach/42)*smooth(4,65,boundary-end+22);
          const r = min(edge(uncombed)+(fine ? 1 : -2),end-reach*(1-t));
          const angle = short ? flow(a,max(0,r))+.025*sin(phase+2.85*t) : brushTemple(uncombed,r);
          const d = edge(angle)-r;
          const wave = sin(phase+t*4.3)*layers*.88;
          const x = r*sin(angle)+wave, y = -r*cos(angle);
          const h = volume(x,y,d);
          const crest = .68+.32*smooth(0,.47,t);
          const lift = short ? (h*(.69+.23*raised)+.26*wave+.29*raised)*crest :
            (h*(.85+.15*raised)+raised*.61+wave*.31)*crest;
          const stray = fine ? .44+raised*(border ? .86 : .75) : .14;
          const taper=short ? (1-.74*temple(a)*smooth(22,0,d)) : 1;
          knots.push({x,y,h:.1+lift + stray*t, w:(.021+sin(PI*t)**1.05)*taper,
            v:.81+.25*t,root:.68*(1-crest)+.34*smooth(22,1,d)});
        }
        lock(knots,width,shade,fine,true);
      }
    }
    undercut(false);
    undercut(true);

    // At the front, fine short hairs emerge directly from the skin. They
    // start at different heights, thinning into the temples on both sides.
    for (let i = 0; i < 1240+520*wisps; i++) {
      const a = (rng()-.5)*2.83, sign = parted ? (a>.31 ? 1 : -1) : Math.sign(a);
      const extent = 8+12*rng(), offset = (rng()**2-.55)*(5.4+3*wisps);
      const sweptAngle = (.011+.076*rng())*sign;
      const width = (.051+.12*rng())*(short?1-.50*temple(a):1);
      const knots = [];
      for (let j = 0; j < 5; j++) {
        const t = j/4, theta = a+t*sweptAngle;
        const d = t*extent-offset, r = edge(theta)-d;
        const x = r*sin(theta), y = -r*cos(theta);
        const height=.035+(.61+volume(x,y,d))*smooth(0,.8,t);
        knots.push({x,y,h:height*(parted ? 1-.86*smooth(1.06,1.35,abs(a)) : 1),
          w:.17+.78*sin(PI*t),v:1.52-.57*t,root:.14*(1-t)});
      }
      lock(knots,width, .94+.45*rng(),true,true);
    }

    if (short) {
      // Clipper graduation around both temples and at the nape. Sparse
      // short stems bind at the skin and grow denser towards the crown.
      for(let i=0;i<3250;i++){
        const a=(rng()-.5)*TAU, d=1+26*sqrt(rng()), root=edge(a)-d;
        const span=min(d+1.4,(4+rng()*12)*length), lean=(rng()-.38)*.034;
        const points=[];
        for(let j=0;j<=3;j++){
          const t=j/3, theta=a+lean*t, r=root+span*t;
          const x=r*sin(theta), y=-r*cos(theta);
          points.push({x,y,h:.04+(.25+volume(x,y,d-span*t))*smooth(0,.76,t),
            w:.11+.88*sin(PI*t),v:.93+t*.35,root:.47*(1-t)});
        }
        lock(points,(.065+.107*rng())*(1-.34*temple(a)),.91+.48*rng(),true);
      }
      // Overlapping root rows cross the old polar origin. Each moves
      // forward across the crown and sinks into the next row. The radial
      // foundation stays underneath, without an exposed central part.
      for(let i=0;i<196;i++){
        const rand=random(Math.imul(i+1031,0x9e3779b1));
        const u=(i+rand())/196*2-1;
        const x0=51*u-7, y0=22+38*rand()-9*u;
        const x1=70*u+5, y1=-33-31*rand()+22*u*u;
        const curl=5*sin(5*u)+layers*(2.8*sin(18*u)+2*(rand()-.5));
        const height=.56+rand()*.56, phase=rand()*TAU;
        const knots=[];
        for(let j=0;j<=13;j++){
          const t=j/13, wave=sin(PI*t);
          const x=mix(x0,x1,t)+wave*curl+sin(t*6+phase)*layers, y=mix(y0,y1,t);
          const d=edge(atan2(x,-y))-sqrt(x*x+y*y);
          const rise=smooth(0,.37,t)*smooth(1,.73,t);
          const flank=smooth(14,52,abs(x));
          const h=volume(x,y,d)*(.62+(.37-.38*flank)*rise)+height*wave*body*(1-flank)*.55;
          knots.push({x,y,h,w:.035+.96*wave**.75,v:.92+.14*t,root:.52*(1-t)});
        }
        lock(knots,.89+.66*rand(),.93+.27*rand());
      }
      // Feather the hand-off between the crown and each temple. Short
      // staggered rootlets enter underneath the crossing sections, sharing
      // the local height instead of forming isolated bright arches.
      for(let i=0;i<152;i++){
        const rand=random(Math.imul(i+7381,0x9e3779b1)), u=(i+rand())/76-1;
        const rear=50+18*rand(), front=-27-26*rand();
        const shift=4*rand()-2, phase=rand()*TAU;
        const knots=[];
        for(let j=0;j<=14;j++){
          const t=j/14, y=mix(rear,front,t);
          const x=u*(37+14*t)-7+13*t+shift*sin(PI*t)+layers*.7*sin(phase+5*t);
          const fringe=smooth(13,45,abs(x)), rise=smooth(0,.36,t)*smooth(1,.68,t);
          const h=volume(x,y,44)*(.61+(.44-.22*fringe)*rise);
          knots.push({x,y,h,w:.038+.96*sin(PI*t)**.7,v:.95+.13*t,root:.37*(1-t)});
        }
        lock(knots,.55+.46*rand(),.94+.21*rand());
      }
      // Guide ends are sampled along the forehead, but the roots form a
      // broad, staggered row. Bend the final section gently across the face.
      const guides=bang?226:173;
      for(let i=0;i<guides;i++){
        const rng=random(Math.imul(i+527,0x9e3779b1)), u=(i+rng())/guides, a=(u-.5)*1.92;
        const center=smooth(.97,.47,abs(a));
        const clump=sin(43*u+.73*sin(20*u))+.56*sin(87*u+1.4)+.34*sin(142*u);
        const trim=(.57+.43*layers)*(4.2*clump+3.7*sin(19*u)+2.9*sin(10*u-1));
        const reach=bang?17.7*length+options.hairLength*.03:-.5+options.hairLength*.038;
        const end=min(128,edge(a)+mix(-4,reach,center)+trim*(.52+.36*center)+(rng()-.54)*(bang?12:7));
        const start=24-49*rng(),phase=rng()*TAU;
        const x0=68*sin(a)-9*center, x1=end*sin(a);
        const bend=center*(18+layers*(9*sin(27*u)+6*sin(57*u)+4*sin(12*u))+(rng()-.5)*8);
        const loft=(1.09+.84*rng()+.53*layers*clump)*body;
        const width=.64+.91*rng(), shade=.89+.35*rng();
        const knots=[];
        for(let j=0;j<=18;j++){
          const t=j/18, wave=sin(PI*t);
          const x=mix(x0,x1,t)-bend*wave*t**2.35+layers*(1.32*sin(phase+t*5)+2.35*clump*wave);
          const y=mix(start,-end*cos(a),t)+layers*sin(phase+t*5);
          const d=edge(atan2(x,-y))-sqrt(x*x+y*y);
          const rise=smooth(0,.34,t);
          const flank=smooth(18,53,abs(x))*smooth(-81,-26,y);
          const h=.17+volume(x,y,18)*(.53+(.46-.42*flank)*rise)*smooth(-19,27,d)+
            loft*wave**.75*(1-.86*flank)*(.56+.44*smooth(-18,-65,y))+smooth(.6,1,t)*.76;
          knots.push({x,y,h,w:.026+smooth(0,.23,t)*(1-smooth(.77,.984,t)),
            v:.87+.20*t,root:.44*(1-t)});
        }
        lock(knots,width,shade);
        if(bang&&center>.07){
          // An independently trimmed, slightly shorter layer shows through
          // the openings between groups. Let its tips diverge from the
          // main shafts instead of ending in the same vertical line.
          const slip=1.4+1.6*rng(), cut=trim*.68+7*rng()-2;
          const fill=knots.slice(8).map((p,j)=>{
            const t=j/10;
            return {...p,x:p.x+slip-4.4*t*t+sin(PI*t)*1.1,y:p.y+cut*t*t,
              h:.12+p.h*(.53+.32*sin(t*PI)), w:.018+smooth(0,.26,t)*smooth(1,.66,t)*center};
          });
          lock(fill,width*.76,shade*.97);
        }
        for(let k=0;k<4+Math.round(4*wisps);k++){
          const offset=(rng()-.5)*width*2.5,cut=rng()*10-3,fly=rng()*.68;
          const flick=(rng()-.39)*6.4-.28*cut;
          const points=knots.slice(7).map((p,j)=>{
            const t=j/11;
            return {...p,x:p.x+offset*(1+.45*t)+flick*t*t*t,y:p.y+cut*t*t,
              h:p.h+sin(PI*t)*fly+.13*t,w:.028+.96*(1-t**2.35)};
          });
          lock(points,.059+.075*rng(),shade*(.83+.44*rng()),true);
        }
      }
    }

    // At high lift, the crown can be several centimetres above its
    // foundation. Bridge adjacent long guides just below their ridges,
    // leaving the roots, loose tips and silhouette open.
    function fillLiftedRows(rows,steps) {
      const first=2, last=steps-(fringe ? 5 : 3), stride=last-first+1;
      for (let i=1;i<rows.length-1;i++) {
        for (let j=first;j<=last;j++) {
          const a=rows[i-1][j], b=rows[i][j], c=rows[i+1][j];
          const x=(a.x+2*b.x+c.x)*.25, y=(a.y+2*b.y+c.y)*.25;
          const h=(a.h+2*b.h+c.h)*.25;
          const p=surface(x,y), id=paths.n;
          paths.bind(p);
          paths.vertex(p,max(.1,h-1.8),.88*b.v,.24+.58*b.root);
          paths.fibers[3*id]=i*9.5;
          paths.fibers[3*id+1]=j/steps;
          paths.fibers[3*id+2]=.92;
          if (i>1 && j>first) paths.quad(id-stride-1,id-1,id-stride,id);
        }
      }
    }

    // Split the last few centimetres of a fringe into slender, curved
    // strands of different lengths. Their starts overlap the parent lock.
    function feather(knots,width,shade,seed) {
      const rng=random(seed);
      const last=knots.length-1;
      for (let i=0;i<8;i++) {
        const side=(i+rng())/4-1;
        const cut=16*rng()-3;
        const flick=(rng()-.5)*7;
        const points=[];
        for (let j=last-6;j<=last;j++) {
          const q=knots[j], t=1-(last-j)/6;
          points.push({...q, x:q.x+side*width*(1.16-.37*t)+flick*t*t+side*1.3*sin(t*PI),
            y:q.y+cut*t*t, h:q.h+.27*sin(PI*t),w:.07+.93*(1-t**2.6)});
        }
        lock(points,.131+.19*rng(),shade*(.84+.33*rng()),true);
      }
    }

    // Long guides are grouped in families. The side part opens along a
    // curved seam, the fringe falls over the forehead, and the swept crest
    // lifts directly away from the hairline before turning towards the nape.
    function top(count, direction, steps) {
      const rows=[];
      for (let i = 0; i < count; i++) {
        // Extra flyaways must not reroll the next guide's shape or color.
        const rng = random(Math.imul(i+1541+591*direction,0x9e3779b1));
        const u = (i+rng())/count;
        const phase = TAU*rng(), size = rng(), level = rng();
        const flow = .74+.26*sin(42*u+.71*sin(18*u));
        const irregular = (level-.46)*layers;
        const reach = (.93+.12*size+.12*irregular)*(.72+.28*length);
        const flyaways = 2 + (rng() < wisps ? 1 : 0);
        const cross = (u-.5)*2;
        const shade = .89+.24*rng()+.075*flow;
        const width = (1.79+1.88*size)*(.87+.13*body)*(parted ? 1+.55*smooth(.23,0,u) : 1);
        const knots = [];
        for (let j = 0; j <= steps; j++) {
          const t = j/steps, wave = sin(PI*t);
          const wiggle = layers*(sin(phase+6*t)+.38*sin(phase+13*t))*1.45;
          let x,y,h;
          if (parted) {
            const left = direction === -1;
            // Fan the first roots along the forehead. The remaining rows
            // emerge from the part and turn behind the ear.
            const split = left ? .42 : .28;
            const front = smooth(split+.06,split-.06,u);
            const a = mix(left ? -.99 : 1.01,.37,min(1,u/split));
            const r = edge(a)-3.2+irregular*3;
            const start = mix(-.927*(edge(.37)-3.2),71,max(0,(u-split)/(1-split)));
            const x0 = mix(partAt(start)+direction*.69,r*sin(a),front);
            const y0 = mix(start,-r*cos(a),front);
            const x1 = direction*min(134,(127-27*u+10*smooth(.32,0,u))*reach);
            const y1 = mix(left ? -10 : 4,121,u);
            const bow = (left ? 12 : 6)*front;
            x = mix(x0,x1,t) + wiggle + direction*5*wave*smooth(.26,0,u);
            y = mix(y0,y1,t**1.22) + bow*wave + wiggle;
            const crest = (left ? 5 : 3.2)*(1-.8*u)*sin(PI*t);
            h = (1.5+crest+irregular*2.7+flow*1.8)*body*length;
          } else if (fringe) {
            // A feather cut: vary the depth of neighbouring groups, and
            // bend the last section across the forehead before it tapers.
            const end = 118+3.5*sin(12*u)+3*sin(21*u-1.8)+2.5*sin(39*u+.5)+
              options.hairLength*.147+(size-.45)*8+irregular*14;
            const s = cross*1.04;
            const bend = sin(12*u+1.2)*7 + 12*cos(6*u);
            const curl = (14*cos(8*u-.83)+6*sin(20*u)+irregular*6)*(1-.7*abs(cross));
            const flick = (7+4*sin(13*u))*(1-cross*cross)*smooth(.76,1,t);
            x = mix(73*cross,end*sin(s),t)+wiggle+wave*bend+curl*t**4+flick;
            y = mix(48+irregular*31,-end*cos(s),t)+wave*wiggle;
            h = (5.7+4.3*wave+irregular*4+2*flow)*body*length;
          } else {
            const a = cross*1.27;
            const start = edge(a)-1.9+irregular*4.5;
            const reachBack = (158+22*flow)*reach;
            x = start*sin(a)*(1-.24*t) + 6*wave + wiggle;
            // Let the swept guides turn down the occiput before merging
            // with the short layers instead of all ending at the crown.
            const nape = smooth(.4,1,t)*(1-.86*abs(cross))*(66+9*sin(14*u));
            y = -start*cos(a)+reachBack*t**1.36+nape;
            h = (7.6+6.9*sin(PI*t**.63)+irregular*5+flow*3)*(1-.58*abs(cross))*body*length;
          }
          const a = atan2(x,-y), r = sqrt(x*x+y*y), limit = edge(a);
          const cap = fringe ? min(140, limit + 41) : limit-1;
          if (r > cap) { x *= cap/r; y *= cap/r; }
          const d = limit-min(r,cap);
          const endFall = fringe ? .82 : .94;
          const lift = smooth(0,swept ? .33 : .31,t);
          const rank = (1-abs(cross)**3*.37)*(1+irregular*.14);
          const base = volume(x,y,d);
          const tail = smooth(.6,1,t);
          const temple = smooth(.022,.17,u)*smooth(1.02,.75,u);
          const tuck = parted ? smooth(62,108,abs(x))*smooth(11,-41,y) : 0;
          const blend = swept ? smooth(.56,.96,t) : 0;
          const height = parted ?
            base*(.77+.26*temple-.14*tail-.22*tuck) + h*rank*(.27+.73*lift)*(1-endFall*tail)*
              smooth(-.6,16,d)*temple*(1-tuck)+.43*wiggle :
            base*(.7+.33*lift-.26*blend) + h*rank*lift*(1-endFall*tail) + .47*wiggle;
          const w = (.11+.89*smooth(0,parted ? .085 : .24,t))*
            (1-.986*smooth(fringe ? .72+.07*level : swept ? .68 : .57,fringe ? .89 : 1,t));
          knots.push({x,y,h:.12+max(.2,height),w,
            v:.89+.16*sin(2.7*t)+.09*irregular-.14*blend, root:.84*(1-lift)+.12*(1-t)+.13*blend});
        }
        if (fringe) feather(knots,width,shade,923789+i*698117);
        lock(fringe ? knots.slice(0,-2) : knots,width,shade);
        if (!parted) rows.push(knots);
        for (let k = 0; k < flyaways; k++) {
          const side = 2*rng()-1;
          const loose = k > 1;
          const lift = loose ? wisps*(1+3.4*rng()) : .21+.42*rng();
          const points = knots.map((p,j) => {
            const t = j/steps, f = sin(PI*t);
            const offset = side*(width*(.23+.79*p.w)+t*t*(loose ? 5*wisps : 1.8));
            return {x:p.x+(parted ? .22 : 1)*offset, y:p.y+(parted ? 1 : .2)*offset+
              (fringe ? (side*4-1)*t**5 : 0),
              h:max(.04,p.h + (lift+.38*width*p.w)*f + t*(loose ? 1.2 : .12)-
                (parted ? 3*smooth(76,109,abs(p.x))*smooth(9,-30,p.y) : 0)),
              w:.065+.935*(1-t**2.8), v:p.v, root:p.root};
          });
          lock(points, .079+.115*rng(),shade*(.86+.52*rng()),true);
        }
      }
      if (rows.length) fillLiftedRows(rows,steps);
    }
    if (parted) { top(167,-1,22); top(131,1,18); }
    if (fringe) top(167,0,22);
    if (swept) top(192,0,25);
    return paths.finish();
  }

  function create(mesh) {
    const controls = [...hairControls,...browControls];
    const bound = [], last = new Float32Array(mesh.base.length), changed = new Uint8Array(last.length);
    function layer(list, isBrow, generate) {
      let previous, surface, result;
      const shape = list.filter(c => c.type !== 'color' && c.id !== 'rootShade');
      return (positions,options,output) => {
        if (options[list[0].id] === 'none' || (isBrow && !options.browDensity)) return;
        if (!previous || shape.some(c => previous[c.id] !== options[c.id])) {
          surface ||= chart(mesh,isBrow);
          result = generate(surface,options,mesh);
          previous = options;
        }
        result.fit(mesh.base, positions);
        result.tint(isBrow ? options.browColor : options.hairColor,options.rootShade*.01);
        output.push(result.geometry);
        bound.push(result);
      };
    }
    const buildHair = layer(hairControls,false,hair);
    const buildBrow = layer(browControls,true,brows);
    return {
      controls,
      // A vertical gaze moves lids but changes neither topology nor tint.
      // Test the actual positions so this also works with custom eye shapes.
      refitGaze(positions) {
        for(let i=0;i<last.length;i+=3)
          changed[i]=last[i]!==positions[i] || last[i+1]!==positions[i+1] || last[i+2]!==positions[i+2];
        last.set(positions);
        return bound.map(part=>{
          const moved=part.moved ||= new Uint8Array(part.geometry.positions.length/3);
          moved.fill(0);
          part.fit(mesh.base,positions,changed,moved);
          return moved;
        });
      },
      build(positions,appearance) {
        const options = {};
        for (const control of controls) {
          const {id,type,min,max} = control;
          const v = appearance?.[id];
          if (type === 'range') options[id] = Number.isFinite(v) ? clamp(v,min,max) : control.default;
          else if (type === 'select') options[id] = control.options.some(o => o.value === v) ? v : control.default;
          else options[id] = /^#[0-9a-f]{6}$/i.test(v) ? v : control.default;
        }
        const output = [];
        bound.length = 0;
        last.set(positions);
        buildHair(positions,options,output);
        buildBrow(positions,options,output);
        return output;
      }
    };
  }
  window.FMGroom = {create};
})();
