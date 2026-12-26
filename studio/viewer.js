/* Offline renderer. Model coordinates are millimetres in Blender's Z-up space. */
(() => {
  'use strict';

  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  let asset;

  function decode(Type, encoded) {
    const data = atob(encoded);
    const bytes = new Uint8Array(data.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = data.charCodeAt(i);
    return new Type(bytes.buffer);
  }

  // Subtract neutral triangle normals so the zero pose retains the original
  // smooth Blender normals, even at poles and across material boundaries.
  function surfaceNormals(positions, indices, result) {
    result.fill(0);
    for (let i = 0; i < indices.length; i += 3) {
      const a = 3 * indices[i], b = 3 * indices[i + 1], c = 3 * indices[i + 2];
      const ux = positions[b] - positions[a];
      const uy = positions[b + 1] - positions[a + 1];
      const uz = positions[b + 2] - positions[a + 2];
      const vx = positions[c] - positions[a];
      const vy = positions[c + 1] - positions[a + 1];
      const vz = positions[c + 2] - positions[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      result[a] += x; result[b] += x; result[c] += x;
      result[a + 1] += y; result[b + 1] += y; result[c + 1] += y;
      result[a + 2] += z; result[b + 2] += z; result[c + 2] += z;
    }
    for (let i = 0; i < result.length; i += 3) {
      const x = result[i], y = result[i + 1], z = result[i + 2];
      const inverse = 1 / Math.sqrt(x*x + y*y + z*z || 1);
      result[i] *= inverse; result[i + 1] *= inverse; result[i + 2] *= inverse;
    }
  }

  function loadModel() {
    const raw = window.FaceMakerModel;
    if (!raw || raw.keys.length !== 12) throw Error('头模数据缺失，请检查 studio/model.js。');
    const base = decode(Float32Array, raw.position);
    const triangles = decode(Uint32Array, raw.triangles);
    const normals = decode(Int16Array, raw.normal);
    const ambient = decode(Uint8Array, raw.ambient);
    // The source AO was baked with two separate eyebrow ribbons. Remove
    // only their footprint from the upper socket before replacing the brows.
    if (window.FMGroom) {
      for (let i=0;i<raw.materials[0].count;i++) {
        const v=triangles[i], x=Math.abs(base[3*v]), y=base[3*v+1], z=base[3*v+2];
        if (x>9 && x<60 && z>8 && z<25 && y<10) {
          const transition=clamp(Math.min(z-8,25-z,x-9,60-x)/3,0,1);
          const clear=254-21*Math.exp(-((x-12)**2+(z-10)**2)/85);
          ambient[v]=Math.max(ambient[v],Math.round(clear*transition));
        }
      }
    }
    const correction = new Float32Array(base.length);
    surfaceNormals(base, triangles, correction);
    for (let i = 0; i < correction.length; i++) correction[i] = normals[i] / 32767 - correction[i];

    // Feather the original lip border over one mesh ring without splitting normals.
    const tint = new Float32Array(ambient.length);
    const counts = new Uint8Array(ambient.length);
    const skin = raw.materials[0].count;
    for (let i = 0; i < skin + raw.materials[1].count; i++) {
      counts[triangles[i]]++;
      if (i >= skin) tint[triangles[i]]++;
    }
    for (let i = 0; i < tint.length; i++) tint[i] /= counts[i] || 1;
    const keys = raw.keys.map(({name, min, max},i) => ({
      name, min, max, id:baseIds[i], step:.01, default:0, group:['眼部','鼻子','嘴部','脸型'][Math.floor(i/3)]
    }));
    const morphs = raw.keys.map(key => ({
      ids: decode(Uint32Array, key.ids),
      delta: decode(Int16Array, key.delta)
    }));
    const forehead=[];
    for (const i of new Set(triangles.subarray(0,skin))) {
      if (Math.abs(base[3*i])<68 && base[3*i+1]<24 && base[3*i+2]>0 && base[3*i+2]<40)
        forehead.push(i*3);
    }
    return {forehead,eyes:eyeTopology(base,triangles,raw.materials), base, triangles, correction, ambient, tint, keys, morphs,
      scale: raw.scale, materials: raw.materials};
  }


  const baseIds = ['eyeSpacing','lidOpening','eyeTilt','noseBridge','noseWidth','noseTilt',
    'lipFullness','mouthWidth','mouthSmile','cheekFullness','jawWidth','chinLength'];
  const views = {
    front:[0], threeQuarter:[38], profile:[90], leftProfile:[-90], back:[180],
    eyes:[0, 4.3, 0, -11, 3], skin:[-18, 6.4, 32, -15, -21], hairline:[0, 2.4, 0, 0, 55]
  };
  const skin = [
    ['porcelain','瓷白','#edc8b3'], ['rose','粉白','#e4b39d'], ['sand','暖沙','#d5a184'],
    ['honey','蜂蜜','#bf8c66'], ['olive','橄榄','#ab7957'], ['umber','棕褐','#855139'],
    ['espresso','深棕','#593526'], ['custom','自定义']
  ];
  const eyes = [
    ['brown','深棕','#573322'], ['hazel','榛褐','#796036'], ['amber','琥珀','#956431'],
    ['green','灰绿','#54715b'], ['blue','雾蓝','#597b94'], ['slate','灰褐','#676563'],
    ['deep','自然深瞳','#382820'], ['custom','自定义']
  ];
  function appearance() {
    const list = [];
    let group = '皮肤';
    const range = (id, name, value, min=0, max=100, step=1) =>
      list.push({id,name,group,type:'range',min,max,step,default:value});
    const color = (id, name, value) => list.push({id,name,group,type:'color',default:value});
    const select = (id, name, value, items) => list.push({id,name,group,type:'select',default:value,
      options:items.map(([value,label,color]) => color ? {value,label,color} : {value,label})});
    select('skinPreset','自然肤色','sand',skin);
    color('skinColor','肤色底色',skin[2][2]);
    range('warmth','冷暖',0,-100,100);
    range('blush','面颊红润',36);
    range('variation','肤色起伏',42);
    range('freckles','雀斑',12);
    const since3 = (id,name,value=0) => {
      range(id,name,value);
      list.at(-1).since=3;
    };
    since3('tearTrough','下睑褶皱',30);
    since3('stubble','胡茬');
    since3('mole','颊痣');
    group = '肤质';
    range('pores','毛孔深浅',54);
    range('tZone','额鼻毛孔',62);
    range('cheekPores','面颊毛孔',53);
    range('roughness','粗糙度',54);
    range('sheen','皮肤光泽',39);
    group = '嘴唇';
    color('lipColor','唇色','#b25d58');
    range('lipAmount','唇色浓度',75);
    range('lipGloss','唇部光泽',35);
    group = '眼球';
    select('irisPreset','自然虹膜','brown',eyes);
    color('irisColor','虹膜颜色',eyes[0][2]);
    range('gazeX','视线左右',0,-18,18);
    Object.assign(list.at(-1),{since:2.1,low:'向左 18°',high:'向右 18°'});
    range('gazeY','视线上下',0,-12,12);
    Object.assign(list.at(-1),{since:2.1,low:'向下 12°',high:'向上 12°'});
    range('irisSize','虹膜大小',100,80,118);
    range('pupilSize','瞳孔大小',38,20,66);
    range('irisDetail','放射纹理',63);
    range('limbus','虹膜外环',64);
    range('sclera','眼白亮度',54);
    range('veins','眼白血丝',34);
    range('cornea','角膜高光',60);
    range('lidShade','眼睑投影',64);
    range('lashes','上睫毛长度',54);
    group = '表情';
    since3('smileLeft','画面左侧浅笑');
    since3('smileRight','画面右侧浅笑');
    group = '灯光';
    select('lighting','布光','soft', [['soft','中性柔光'],['left','左侧塑形'],['right','右侧塑形']]);
    range('exposure','亮度',0,-50,50);
    return list;
  }
  function linear(hex) {
    return [1,3,5].map(i => (parseInt(hex.slice(i,i+2),16)/255)**2.2);
  }
  function palette(presets, id, custom) {
    return linear(presets.find(row => row[0] === id)?.[2] || custom);
  }
  function randomSequence(seed) {
    return () => ((seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 4294967296);
  }

  // Generate a periodic microscopic relief once. R/G encode signed slopes, B the
  // height and A scattered pigment. Mipmaps integrate the fine detail at distance.
  function microRelief() {
    const n = 512, rand = randomSequence(3417);
    const height = new Float32Array(n*n), stains = new Float32Array(n*n);
    const index = (x,y) => ((y & 511) << 9) + (x & 511);
    function dots(field, count, radius) {
      for (let i=0; i<count; i++) {
        const x=rand()*n, y=rand()*n, r=radius*(.36+rand()*.85), d=Math.ceil(r*2);
        const skew=rand()*.65-.325, aspect=.68+rand()*.64, strength=.35+rand()*.65;
        for (let j=Math.floor(y)-d; j<=y+d; j++) for (let k=Math.floor(x)-d; k<=x+d; k++) {
          const u=(k-x+skew*(j-y))/r, v=(j-y)*aspect/r, q=u*u+v*v;
          if (q<4) field[index(k,j)] += strength*Math.exp(-q*1.6);
        }
      }
    }
    for (let i=0; i<n*n; i++) height[i]=(rand()-.5)*.27;
    dots(height,7600,2.6);
    dots(stains,460,3.3);
    const bytes = new Uint8ClampedArray(n*n*4);
    for (let y=0, j=0; y<n; y++) for (let x=0; x<n; x++,j++) {
      bytes[j*4]=128+135*(height[index(x+1,y)]-height[index(x-1,y)]);
      bytes[j*4+1]=128+135*(height[index(x,y+1)]-height[index(x,y-1)]);
      bytes[j*4+2]=198-182*height[j];
      bytes[j*4+3]=255*stains[j];
    }
    return new Uint8Array(bytes.buffer);
  }


  function eyeTopology(base, triangles, materials) {
    const start = i => materials.slice(0,i).reduce((sum,m) => sum+m.count,0);
    const rim = [[],[]], globes = [], roots = [[],[]];
    const unique = (i,j) => new Set(triangles.subarray(start(i),start(j)));
    for (const i of unique(2,7)) if (base[3*i+1]<0) globes.push(i);
    for (const i of [...unique(0,1),...unique(7,8)]) {
      const x=base[3*i], y=base[3*i+1], z=base[3*i+2];
      if (y < -1 && Math.abs(Math.hypot(Math.abs(x)-32.29,y,z+.25)-11.76)<.26)
        rim[+(x>0)].push(3*i);
    }
    // Sample the outer edge of the original eyelid strip in neutral space.
    for (const i of unique(7,8)) {
      const x=base[3*i], row=roots[+(x>0)], bin=Math.round((Math.abs(x)-22)*1.6);
      if (row[bin]===undefined || base[3*i+1]<base[row[bin]+1]) row[bin]=3*i;
    }
    // Keep neighbours in the neutral orbital frame. Rigid socket translations
    // then cancel out and each update only visits local rim samples.
    const ids=[], offsets=[0];
    for (const i of globes) {
      const j=i*3, x=base[j], y=base[j+1], z=base[j+2];
      const row=rim[+(x>0)];
      let nearest=49;
      const squared=[];
      for (const a of row) {
        const d=(x-base[a])**2+(y-base[a+1])**2+(z-base[a+2])**2;
        nearest=Math.min(nearest,d);
        squared.push(d);
      }
      const limit=(Math.sqrt(nearest)+2.2)**2;
      for (let k=0;k<row.length;k++) if (squared[k]<limit) ids.push(row[k]);
      offsets.push(ids.length);
    }
    const poles=[0,0], score=[Infinity,Infinity];
    for (const i of unique(6,7)) {
      const j=3*i, side=+(base[j]>0);
      const d=(Math.abs(base[j])-32.29)**2+(base[j+2]+1.285)**2;
      if (d<score[side]) {poles[side]=j;score[side]=d;}
    }
    // Keep only the anterior margins for the reflection masks. Other
    // socket surfaces also approach the sphere, especially in a squint.
    const margins=rim.map(row=>[-6,0,6].map(d=>{
      const band=row.filter(j=>Math.abs(Math.abs(base[j])-32.29-d)<1.15 && base[j+1]<-6);
      return [band.filter(j=>base[j+2]<-2),band.filter(j=>base[j+2]>-.5)];
    }));
    return {ids:new Uint32Array(ids), offsets, globes, poles, margins, roots:roots.map(row=>row.filter(Number.isInteger))};
  }

  // Sample a quadratic through the deformed margin at three positions on
  // the globe. Interior skin points or the back of the lid cannot light up
  // as a meniscus simply because their absolute distance is small.
  function lidArcs(samples,p,c) {
    const arc=upper=>{
      const [a,b,d]=samples.map((pair,j)=>{
        let sum=0, weight=0;
        for(const i of pair[upper]) {
          const x=(p[i]-c[0])*Math.sign(c[0]);
          const w=1/(.3+(x-6*(j-1))**2);
          sum+=w*(p[i+2]-c[2]); weight+=w;
        }
        return weight?sum/weight:(upper?3:-6);
      });
      return [b,(d-a)/12,(a+d-2*b)/72];
    };
    return [arc(0),arc(1)];
  }

  // Distance to the deformed rim, evaluated only when the geometry changes.
  function contact(topology, p, result, surface, base) {
    for (let q=0;q<topology.globes.length;q++) {
      const i=topology.globes[q];
      const j=3*i, x=p[j], y=p[j+1], z=p[j+2];
      const row=topology.ids;
      let d=49, upper=49, lower=49, nearest=-1;
      for (let k=topology.offsets[q]; k<topology.offsets[q+1]; k++) {
        const a=row[k], dx=x-p[a], dy=y-p[a+1], dz=z-p[a+2];
        const dd=dx*dx+dy*dy+dz*dz;
        if (dd<d) {nearest=a;d=dd;}
        if (base[a+2]>-.9) upper=Math.min(upper,dd);
        else lower=Math.min(lower,dd);
      }
      // Resolve the segment between neighbours near the edge, where a
      // discrete nearest-vertex distance makes the tear strip look dotted.
      if (nearest>=0 && d<2.56) {
        const ax=p[nearest], ay=p[nearest+1], az=p[nearest+2];
        for (let k=topology.offsets[q]; k<topology.offsets[q+1]; k++) {
          const a=row[k];
          const dx=p[a]-ax, dy=p[a+1]-ay, dz=p[a+2]-az;
          const den=dx*dx+dy*dy+dz*dz;
          if (den<.01 || den>3.5) continue;
          const t=((x-ax)*dx+(y-ay)*dy+(z-az)*dz)/den;
          if (t<=0||t>=1) continue;
          d=Math.min(d,(ax+t*dx-x)**2+(ay+t*dy-y)**2+(az+t*dz-z)**2);
        }
      }
      result[i]=Math.sqrt(d);
      surface[j]=Math.sqrt(upper);
      surface[j+1]=Math.sqrt(lower);
    }
  }

  function eyelashes(topology,p,length) {
    if (!length) return [];
    const positions=[], normals=[], colors=[], fibers=[], indices=[], rand=randomSequence(157);
    for (let side=0; side<2; side++) {
      const sign=side*2-1, roots=topology.roots[side];
      for (let i=0;i<114;i++) {
        const t=(i+.7*rand())/114, f=t*(roots.length-1), a=roots[Math.floor(f)], b=roots[Math.ceil(f)];
        const coord=k=>p[a+k]+(p[b+k]-p[a+k])*(f%1);
        const x=coord(0), y=coord(1), z=coord(2);
        const l=length*.066*(.55+.55*Math.sin(Math.PI*t*.79))*(.7+rand()*.5);
        const curve=.49+rand()*.43, s=sign*((t-.28)*.84+(rand()-.5)*.45);
        const shade=.14+.086*rand(), width=.052+.074*rand();
        for (let j=0;j<=5;j++) {
          const h=j/5, v=positions.length/3;
          for (const edge of [-1,1]) {
            positions.push(x+s*l*h+edge*width*(1-h*.9), y+.28-l*h*(.96-.35*h), z-.13+l*h*(h*curve-.11));
            colors.push(shade,shade*.74,shade*.65);
            fibers.push(0,h,0);
            normals.push(.1*sign,-.85,.5);
          }
          if (j) indices.push(v-2,v-1,v, v,v-1,v+1);
        }
      }
    }
    return [{kind:'lash',fibers:new Float32Array(fibers),positions:new Float32Array(positions),normals:new Float32Array(normals),
      colors:new Float32Array(colors),indices:new Uint32Array(indices)}];
  }

  // Estimate local ambient loss from the actual brow fibres in millimetres.
  // Binning on the frontal plane is only a search aid. Reject distant points
  // in depth so this follows a raised or asymmetric brow without an old stain.
  function shadeBrows(model,p,surface,brow) {
    const grid=new Float32Array(160*64);
    const depth=new Float32Array(grid.length);
    if (brow) {
      const q=brow.positions;
      for (let i=0;i<q.length;i+=3) {
        const x=Math.floor(q[i]+80), z=Math.floor(q[i+2]+10);
        if (x<0 || x>=160 || z<0 || z>=64) continue;
        const j=z*160+x;
        grid[j]++;
        depth[j]+=q[i+1];
      }
    }
    for (const i of model.forehead) {
      let w=0;
      const x=p[i]+79.5,z=p[i+2]+9.5;
      if (brow && x>=3 && x<157 && z>=3 && z<61) {
        for (let a=Math.round(x)-3;a<=Math.round(x)+3;a++)
          for (let b=Math.round(z)-3;b<=Math.round(z)+3;b++) {
            const j=b*160+a;
            if (!grid[j]) continue;
            const dist=(a-x)**2+(b-z)**2+.55*(p[i+1]-depth[j]/grid[j])**2;
            if (dist<14) w+=Math.min(18,grid[j])*Math.exp(-dist*.32);
          }
      }
      surface[i+2]=1-Math.exp(-w*.019);
    }
  }

  // Work in the head's own coordinate system. Aim at one distant target
  // relative to the midpoint of the two *deformed* pupil poles. At zero the
  // inverse distance vanishes, so v1 and the original v2 retain parallel gaze.
  function orientEyes(model,p,look,distances,centers) {
    const yaw=look.gazeX*Math.PI/180, pitch=look.gazeY*Math.PI/180-.088;
    const direction=[Math.sin(yaw)*Math.cos(pitch),-Math.cos(yaw)*Math.cos(pitch),Math.sin(pitch)];
    const invDistance=Math.min(1,Math.hypot(look.gazeX,look.gazeY)/9)/1900;
    const axes=centers.map((c,i)=>unit(c.map((v,k)=>direction[k]+.5*(centers[1-i][k]-v)*invDistance)));
    // Low corneal dome. Feather to the original sphere at both the limbus
    // and the contact band. No additional shell, gap or decal is introduced.
    for (const i of model.eyes.globes) {
      const j=i*3, g=axes[+(p[j]>0)], c=centers[+(p[j]>0)];
      const x=p[j]-c[0],y=p[j+1]-c[1],z=p[j+2]-c[2];
      const r=Math.sqrt(x*x+y*y+z*z);
      const cos=(x*g[0]+y*g[1]+z*g[2])/r;
      const dome=clamp((cos-.815)/.185,0,1), room=clamp((distances[i]-.45)/1.9,0,1);
      const scale=.34*dome*dome*room*room*(3-2*room)/r;
      p[j]+=x*scale; p[j+1]+=y*scale; p[j+2]+=z*scale;
    }
    return axes.map((axis,i)=>({center:centers[i],axis,radius:11.76}));
  }

  const vertex = `
    precision highp float;
    attribute vec3 position;
    attribute vec3 normal;
    attribute vec3 rest;
    attribute vec3 surface;
    uniform mat3 rotation;
    uniform mat3 shadowBasis;
    uniform vec3 pivot;
    uniform vec2 fit;
    uniform vec2 shift;
    uniform float inverseDistance;
    varying vec3 N;
    varying vec3 local;
    varying vec3 P;
    varying vec3 info;
    varying vec3 lightPos;
    void main() {
      vec3 p = rotation * (position - pivot);
      float w = 1. - inverseDistance * p.z;
      gl_Position = vec4(p.xy * fit + shift * w, -p.z / 440., w);
      lightPos = shadowBasis * (position - vec3(0.,66.,-25.));
      local = normalize(normal);
      N = rotation * local;
      P = rest;
      info = surface;
    }`;
  const depthVertex = `
    precision highp float;
    attribute vec3 position;
    uniform mat3 shadowBasis;
    void main() {
      vec3 q=shadowBasis*(position-vec3(0.,66.,-25.));
      gl_Position=vec4(q.xy/235.,-q.z/420.,1.);
    }`;
  const depthFragment = `
    precision highp float;
    void main() {
      float z=gl_FragCoord.z*255.;
      gl_FragColor=vec4(floor(z)/255.,fract(z),0.,1.);
    }`;

  const fragment = `
    precision highp float;
    uniform int slot;
    uniform mat3 rotation;
    uniform vec3 key;
    uniform vec3 clay;
    uniform vec3 lip;
    uniform vec3 iris;
    uniform vec3 gazeLeft, gazeRight;
    uniform vec3 lowerL, upperL, lowerR, upperR;
    uniform vec4 complexion; // warm, blush, tonal variation, freckles
    uniform vec4 relief;     // pores, T-zone, cheeks, roughness
    uniform vec4 finish;     // skin gloss, lip saturation, lip gloss, exposure
    uniform vec4 irisParams; // diameter, pupil ratio, fibres, limbus
    uniform vec4 eyeParams;  // sclera, veins, cornea, lid
    uniform vec3 features;   // lower lid fold, stubble, mole
    uniform vec2 smile;
    uniform float hairline;
    uniform float sculpt;
    uniform float mm;
    uniform sampler2D grain;
    uniform sampler2D shadowMap;
    varying vec3 N;
    varying vec3 local;
    varying vec3 P;
    varying vec3 info;
    varying vec3 lightPos;
    const vec3 warm = vec3(1.,.962,.933);
    const vec3 cool = vec3(.81,.90,1.);
    const vec3 view = vec3(0.,0.,1.);
    float sat(float v) {return clamp(v,0.,1.);}
    float spot(vec2 d) {return exp(-dot(d,d));}
    float wrapped(float nl, float w) {return max(0.,(nl+w)/(1.+w));}
    float shine(vec3 n,vec3 l,float power) {
      return pow(sat(dot(n,normalize(l+view))),power);
    }
    // Project into the actual key light. Compare at the receiver's tangent
    // plane to reduce acne on steep surfaces. The depth pass includes hair.
    float visibility(vec3 n) {
      vec2 uv=lightPos.xy/470.+.5;
      if (any(greaterThan(abs(uv-.5),vec2(.49)))) return 1.;
      float total=0.;
      float slope=1.-sat(dot(key,n));
      for (int j=-1;j<=1;j++) for(int i=-1;i<=1;i++) {
        vec2 d=vec2(float(i),float(j));
        vec2 z=texture2D(shadowMap,uv+d*.0024).rg;
        float gap=(.5-dot(z,vec2(1.,1./255.)))*840.-lightPos.z;
        total+=smoothstep(.28+slope*1.6,3.4+slope*3.5,gap);
      }
      return 1.-total*(.053+.035*sculpt);
    }

    vec4 sampleSkin(vec3 p,vec3 w) {
      return texture2D(grain,p.yz)*w.x+texture2D(grain,p.xz)*w.y+texture2D(grain,p.xy)*w.z;
    }
    vec3 skinMaterial(vec3 normal, vec3 fill, vec3 rim, float vis) {
      vec3 l=normalize(local);
      vec3 weight=l*l;
      weight*=weight;
      weight/=dot(weight,vec3(1.));
      vec2 q=vec2(abs(P.x),P.z);
      float front=1.-smoothstep(18.,60.,P.y);
      float cheek=front*spot((q-vec2(43.,-31.))/vec2(25.,22.));
      float nose=front*spot((q-vec2(0.,-35.))/vec2(15.,12.));
      float forehead=front*spot((q-vec2(0.,35.))/vec2(38.,30.));
      float tZone=sat(nose+forehead+front*spot((q-vec2(0.,-15.))/vec2(10.,26.)));
      float underEye=front*spot((q-vec2(34.,-7.))/vec2(18.,8.));
      float laugh=mix(smile.x,smile.y,smoothstep(-12.,12.,P.x));
      float ala=front*spot((q-vec2(16.,-40.))/vec2(9.,9.));
      float bridge=front*spot((q-vec2(22.,-30.))/vec2(24.,12.));
      float socket=front*spot((q-vec2(32.,3.))/vec2(21.,10.));
      float ear=smoothstep(65.,81.,q.x)*spot((P.yz-vec2(65.,-22.))/vec2(28.,35.));
      float vermilion=smoothstep(.02,.98,info.y);
      float chin=front*spot((q-vec2(4.,-96.))/vec2(23.,15.));
      float temples=front*spot((q-vec2(60.,11.))/vec2(21.,27.));
      float pores=relief.x*(.31+relief.y*(tZone*1.31+.69*chin+.45*ala)+
        relief.z*(cheek*1.36+.42*bridge))*(1.-.71*socket);

      // Triplanar mm-scale detail is anchored to the undeformed vertices.
      // Use distinct frequencies for raised pores, spots and colour breakup.
      vec3 u=P/28.7;
      vec4 yz=texture2D(grain,u.yz);
      vec4 xz=texture2D(grain,u.xz);
      vec4 xy=texture2D(grain,u.xy);
      vec4 detail=yz*weight.x+xz*weight.y+xy*weight.z;
      vec3 slope=vec3(0.,yz.rg-.5)*weight.x+vec3(xz.r-.5,0.,xz.g-.5)*weight.y
                +vec3(xy.rg-.5,0.)*weight.z;
      vec4 spots=sampleSkin(P/91.,weight);
      vec4 coarse=sampleSkin(P/268.+vec3(.46,.12,.37),weight);
      vec4 fine=sampleSkin(P/54.-vec3(.42,.62,.18),weight);
      float mottle=(spots.b-.70)*.21+(coarse.b-.70)*.142+(fine.b-.70)*.15;
      // Low frequency flush and fine relief use independent fields.
      float blood=(coarse.r-.5)*.28+(spots.g-.5)*.17;
      float oil=sat(.85*tZone+.65*ala+.48*chin+.28*bridge-.25*underEye);
      slope+=vec3(fine.r-.5,0.,fine.g-.5)*front*(.32+.45*cheek);
      float fleck=(spots.a+.74*fine.a)*(.17+1.08*cheek+.67*nose)*front;
      vec4 grooves=texture2D(grain,vec2(P.x*.022+sin(P.z*.45)*.002,P.z*.0034+abs(P.x)*.00034));
      slope=mix(slope*pores,vec3(grooves.r-.5,0.,.28*(grooves.g-.5))*.82,vermilion);
      // A soft trough and a shorter crease share the lower lid's rest arc.
      // The highlights use its differential so they reverse with the lamp.
      float dx=q.x-34.;
      float arc=q.y+10.4-.013*dx*dx-.065*dx+.34*(fine.b-.7);
      float fold=features.x+.21*laugh;
      float zone=front*spot(vec2(dx/13.,arc/6.))*fold;
      float edge=exp(-arc*arc/.62);
      float inner=front*fold*spot(vec2((dx+7.)/10.,(arc+3.3+.26*dx)/2.));
      float creaseZ=exp(-arc*arc/5.)*.12-arc*edge*.49;
      slope.z+=zone*creaseZ;
      vec3 n=normalize(normal+rotation*(slope-l*dot(slope,l))*.68);

      vec3 pigment=clay*exp2(complexion.x*vec3(.18,.013,-.43));
      float flush=(cheek*(1.+.19*laugh)+.52*nose+.85*ear+.16*forehead+.44*bridge+.57*ala)*complexion.y;
      pigment*=exp2(vec3(.15,-.6,-.42)*flush);
      pigment*=1.-vec3(.025,.131,.119)*ala-vec3(.09,.05,.015)*bridge;
      pigment*=1.-vec3(.23,.29,.30)*zone*edge-vec3(.19,.25,.2)*inner;
      float foldX=q.x-19.+.48*(q.y+45.)+.003*(q.y+45.)*(q.y+45.);
      pigment*=1.-vec3(.071,.11,.095)*laugh*front*spot(vec2(foldX/4.6,(q.y+53.)/11.));
      pigment*=1.-vec3(.22,.30,.26)*socket-vec3(.105,.13,.11)*underEye;
      pigment*=1.+complexion.z*(mottle*vec3(.99,1.48,1.37)+blood*vec3(.35,-.72,-.48));
      pigment*=1.-vec3(.51,.72,.74)*sat(fleck*complexion.w*1.85);
      pigment*=1.+pores*(detail.b-.70)*.37;
      float melanin=1.-smoothstep(.08,.58,clay.r);
      // Face-local projected whiskers: pigments, not detached geometry.
      vec3 whisk=P*vec3(.025,.023,.015);
      whisk.x+=.18*whisk.z;
      vec4 whiskers=sampleSkin(whisk,weight);
      float jaw=smoothstep(45.,90.,-P.z+.48*q.x)*(1.-smoothstep(105.,139.,-P.z));
      float moustache=spot((q-vec2(11.,-61.))/vec2(11.,5.));
      float beard=features.y*(1.-smoothstep(4.,51.,P.y))*sat(jaw+.77*moustache)
                  *(1.-.8*spot((q-vec2(10.,-84.))/vec2(19.,7.)));
      float dots=smoothstep(.23,.80,.83-whiskers.b+.52*whiskers.a);
      pigment*=1.-beard*(vec3(.27,.184,.089)+dots*.64);
      float beauty=front*spot((P.xz-vec2(36.,-31.))/vec2(1.12,1.03));
      pigment*=1.-vec3(.88,.94,.91)*features.z*smoothstep(.12,.66,beauty+.08*(detail.b-.7));
      vec3 lipTone=mix(clay*vec3(.90,.56,.64),lip,finish.y*(1.-melanin*(1.-finish.y)*1.53));
      float lower=smoothstep(70.,77.,-q.y);
      float center=exp(-abs(q.y+72.4)*.56);
      float lipWet=sat(.15+.49*lower+.36*center+.65*(grooves.b-.70)+.42*(fine.b-.70));
      pigment=mix(pigment,lipTone*(.82+.24*lower+.25*(grooves.b-.72)-.18*center),vermilion);
      float duct=front*spot((q-vec2(20.,-2.))/vec2(3.6,3.1));
      float clearance=abs(length(vec3(q.x-32.29,P.y,q.y+.25))-11.76);
      float margin=front*socket*(1.-smoothstep(.28,2.1,clearance))*(1.-smoothstep(-6.,-1.,P.y));
      float waterline=front*spot((q-vec2(32.,-6.))/vec2(12.,2.))+.65*margin*(1.-smoothstep(-3.,1.,q.y));
      pigment*=1.-vec3(.06,.38,.29)*(duct+.46*waterline);
      if (slot==7) pigment*=vec3(.26,.18,.17);

      float ao=info.x*(1.-.195*info.z);
      if(hairline>0.) {
        float split=spot(vec2((P.x-6.)/14.,(P.y-50.)/112.));
        ao*=1.-.49*split*smoothstep(hairline-6.,hairline+1.,P.z);
      }
      float nasal=front*spot((q-vec2(9.,-41.))/vec2(8.5,7.5));
      ao*=1.-.79*nasal*(1.-smoothstep(.47,.82,ao));
      ao*=1.-.23*spot((P.xz-vec2(0.,-132.))/vec2(44.,41.))*smoothstep(4.,37.,P.y);
      vec3 shade=pow(vec3(max(.015,ao)),vec3(1.48,1.88,2.03));
      // Indirect red bounce inside the opposed lip surfaces. The falloff is
      // driven by cavity occlusion, so the outer corners stay in shadow.
      float bounce=vermilion*(1.-smoothstep(.1,.61,ao))*(1.-smoothstep(9.,25.,q.x));
      shade+=bounce*vec3(.105,.073,.06);
      // The original opening sees the back of the oral cavity. Give that
      // occluded surface a warm floor that follows the actual opening.
      float cavity=(1.-smoothstep(.06,.25,ao))*smoothstep(-27.,-16.,P.y)*
        (1.-smoothstep(100.,133.,P.y))*(1.-smoothstep(13.,43.,q.x))*
        (1.-smoothstep(11.,26.,abs(P.z+72.)));
      float nl=dot(n,key);
      // Broad red lobe and narrower green/blue lobes approximate scattering.
      float penetration=.10*cheek+.14*ear+.075*vermilion-.056*temples-.043*oil;
      vec3 diffuse=vec3(wrapped(mix(nl,dot(normal,key),.33),.37+penetration),
        wrapped(nl,.23+penetration*.43),wrapped(nl,.18+penetration*.25));
      vec3 light=(.227-.091*sculpt)*vec3(1.,.98,1.)+normal.y*vec3(.023,.032,.047);
      light+=warm*mix(.91,1.32,sculpt)*diffuse*mix(vec3(vis),vec3(1.),vec3(.13,.025,.01));
      light+=cool*mix(.27,.13,sculpt)*wrapped(dot(n,fill),.17);
      light+=cool*(.58+.12*sculpt)*wrapped(dot(n,rim),.05);
      light+=warm*.064*max(-normal.y,0.)+ear*vec3(.25,.045,.026)*sat(-nl);
      float rough=clamp(relief.w+.071-.19*oil+.062*cheek+.096*temples+.12*underEye+
        .17*(detail.b-.70)+mottle+.063*(fine.r-.5),.19,1.);
      rough=mix(rough,.56-.23*finish.z-.116*lipWet,vermilion);
      float power=14./(rough*rough);
      float gloss=mix(finish.x*(.78+.57*oil-.14*cheek-.12*beard),finish.z*(.68+1.95*lipWet),vermilion);
      gloss+=front*laugh*finish.x*.58*spot((q-vec2(36.,-29.))/vec2(15.,10.));
      float fresnel=pow(1.-sat(normal.z),3.);
      vec3 spec=warm*(.092*shine(n,key,18.)+(.15+.086/rough)*shine(n,key,power))*vis;
      spec+=cool*(.092*shine(n,fill,power)+.39*shine(n,rim,24.)+.081*fresnel);
      float crease=front*spot((q-vec2(33.,4.6))/vec2(16.,2.9));
      pigment*=1.-vec3(.15,.21,.21)*crease*(1.-sat(-l.y));
      vec3 film=warm*eyeParams.z*(.50*duct+.36*waterline+.26*margin)*(shine(n,key,54.)+shine(n,fill,38.));
      film+=vermilion*lipWet*finish.z*(cool*.32*shine(n,fill,156.)+
        warm*.64*vis*shine(n,key,270.))*(.5+.68*lower);
      vec3 indirect=mix(clay,lipTone,.66)*vec3(.086,.052,.049)*cavity*
        (.47+.53*spot(vec2(q.x/13.,(q.y+72.)/6.)));
      return (pigment*light+spec*gloss*.68+film)*shade+indirect;
    }


    vec3 eyeMaterial(vec3 n,float vis) {
      vec3 globe=normalize(P-vec3(sign(P.x)*32.29,0.,-.25));
      vec3 axis=P.x<0.?gazeLeft:gazeRight;
      float x=globe.x*sign(P.x)*11.76, z=globe.z*11.76;
      vec3 quadratic=vec3(1.,x,x*x);
      float above=z-dot(P.x<0.?lowerL:lowerR,quadratic);
      float below=dot(P.x<0.?upperL:upperR,quadratic)-z;
      float open=above+below;
      vec3 tangent=normalize(vec3(-axis.y,axis.x,0.));
      vec3 bitangent=cross(axis,tangent);
      vec2 coord=vec2(dot(globe,tangent),dot(globe,bitangent))*11.76;
      float alignment=dot(globe,axis);
      float cap=smoothstep(.80,.945,alignment);
      // Apparent iris depth through a clear anterior cap. Fade parallax
      // at the limbus and grazing angles, keeping the globe/lid join fixed.
      vec2 viewSlope=vec2((rotation*tangent).z,(rotation*bitangent).z);
      coord-=viewSlope*(.89*cap*smoothstep(.04,.52,(rotation*axis).z));
      vec3 dome=normalize(globe+.47*cap*(alignment*globe-axis));
      n=normalize(mix(n,rotation*dome,1.-smoothstep(.45,.93,length(globe.xz))));
      float r=length(coord)/(irisParams.x*5.96);
      float w=clamp(mm*.105,.012,.11);
      float angle=atan(coord.y,coord.x+.00001);
      float pupil=1.-smoothstep(irisParams.y-w,irisParams.y+w,r);
      // Integer cycles keep the seam continuous. Mipmapped relief and radial
      // attenuation suppress high frequencies on distant or oblique eyes.
      float turn=angle/6.2831853;
      float bend=.0024*sin(13.*angle+5.*r)+.0018*sin(29.*angle-3.*r);
      float seed=sign(P.x)*.116;
      vec4 fibre=texture2D(grain,vec2(turn+bend,r*.022+seed));
      vec4 tuft=texture2D(grain,vec2(turn+bend*.33,r*.007+seed+.43));
      float broken=texture2D(grain,vec2(2.*turn+bend*1.4,r*.064+seed)).b;
      float rays=1.7*(fibre.b-.70)+1.58*(tuft.b-.70)+1.42*(broken-.70);
      rays+=.23*sin(angle*41.+3.*r)*sat(1.-mm*1.56);
      float fringe=.009*sin(angle*13.+seed*17.)+.008*sin(angle*23.)+.019*rays;
      float ring=smoothstep(.76,.989,r+fringe);
      float edge=r+.53*fringe+.009*sin(angle*7.+seed);
      float disk=(1.-smoothstep(.934-w,1.052+w,edge))*smoothstep(.45,.68,alignment);
      float collarette=spot(vec2((r-irisParams.y-.116-.04*sin(angle*14.))/.09,0.));
      float crypt=spot(vec2((r-.68-.037*sin(17.*angle))/.16,0.))*smoothstep(.17,.62,-rays);
      float furrow=sin((r+.011*sin(15.*angle)+.005*sin(26.*angle))*87.)*
        smoothstep(.65,.91,r)*sat(1.-1.6*mm);
      vec3 stroma=mix(iris,iris*vec3(1.46,1.14,.79)+vec3(.006,.003,.001),collarette*.73);
      stroma*=1.-irisParams.z*(.47*crypt+.17*furrow);
      stroma*=clamp(1.12+irisParams.z*rays,.23,2.42)*(1.-.90*irisParams.w*ring);
      stroma*=.82+.35*sat(-coord.y*.35);
      stroma=mix(stroma,vec3(.002,.0016,.0014),pupil);
      // Tangent frame follows both iris and scleral detail. Slight variation
      // between the two globes prevents mirrored vessels and identical fibres.
      float side=smoothstep(.35,.99,abs(globe.x));
      float radial=smoothstep(.92,1.85,r);
      vec2 vascular=vec2(turn+.003*sin(8.*r+5.*angle)+.0015*sin(32.*r+7.*angle),
                        r*.028+seed);
      vec4 capillary=texture2D(grain,vascular);
      float veins=eyeParams.y*(.26+.67*side+.31*radial)*smoothstep(.57,.84,capillary.r);
      vec3 white=vec3(.921,.897,.868)*(.24+.58*eyeParams.x);
      white*=1.-vec3(.14,.35,.36)*side-vec3(.09,.31,.39)*veins;
      float haze=exp(-abs(edge-.998)*6.4)*(.44+.68*irisParams.w);
      white*=1.-vec3(.43,.34,.25)*haze*(.91+.18*sin(4.*angle+seed*12.));
      white*=1.-vec3(.04,.11,.14)*smoothstep(.32,.81,abs(globe.x))*
        (.59+.41*sin(angle+r*2.1+seed));
      vec3 pigment=mix(white,stroma,disk);
      // Nearest-vertex sets can omit the opposite lid in a squint. Use
      // continuous clearance to the lid arcs through the central opening,
      // blending into the true contact distances at the canthi.
      float center=1.-smoothstep(6.5,10.8,abs(x));
      float du=mix(min(info.x,max(.1,below+1.2)),max(.0,below),center);
      float dl=mix(min(info.y,max(.1,above+1.2)),max(.0,above),center);
      float upper=exp(-du*.43), lower=exp(-dl*.78);
      float close=exp(-min(du,dl)*1.82);
      float shade=sat(.99*upper+.53*lower+.37*close+.21*smoothstep(-.26,.48,globe.z));
      vec3 contact=1.-vec3(.99,1.1,1.13)*shade*eyeParams.w;
      float facing=sat(n.z);
      float diffuse=.36+.29*facing+.35*wrapped(dot(key,n),.42);
      float rimBlood=(.20*lower+.11*upper+.29*close)*(1.-disk)*eyeParams.w;
      pigment=mix(pigment,pigment*vec3(1.13,.72,.68),rimBlood);
      vec3 eye=pigment*diffuse*max(vec3(.065),contact)*(.55+.45*vis);
      // Two reflected soft boxes and a broad cool skylight. The normal is
      // perturbed by the moving cornea, so highlights slip over the iris.
      vec2 highlight=normalize(key+view).xy*vec2(.88,.65);
      vec2 aperture=(n.xy-highlight)/vec2(.080,.052);
      aperture.y+=.23*aperture.x;
      float energy=spot(aperture*.51)*.20+spot(aperture)*.78;
      energy+=1.74*(1.-smoothstep(.28,1.08,length(aperture)));
      float secondary=spot((n.xy-vec2(-sign(key.x)*.21,-.047))/vec2(.053,.036));
      float strip=spot((n.xy-vec2(.11,-.302))/vec2(.10,.018));
      float sky=.034*smoothstep(-.17,.21,n.y)*(.3+.7*facing);
      float window=smoothstep(.08,.84,min(above,below))*smoothstep(1.5,4.7,open);
      float wet=smoothstep(.06,.85,info.z)*(1.-.37*upper)*smoothstep(.13,.53,facing);
      float lens=cap*window;
      vec3 reflection=cool*(sky+.032*pow(1.-facing,3.)+lens*(.58*secondary+.015*strip))+warm*energy*lens;
      float coat=.7+.3*cap+.39*pow(1.-facing,4.);
      eye+=reflection*wet*eyeParams.z*coat;
      float band=(above-.38)/(.14+.23*min(.52,mm));
      float meniscus=exp(-band*band)*(1.-smoothstep(.44,.94,info.z))*
        smoothstep(.21,1.56,du-dl)*(1.-smoothstep(6.,9.8,abs(x)));
      float sparkle=.09+.91*spot(vec2((n.x+sign(key.x)*.24)*4.,0.));
      eye+=cool*meniscus*eyeParams.z*(.22+.36*sat(-n.y))*sparkle*smoothstep(2.4,6.3,open);
      return eye;
    }

    void main() {
      vec3 n=normalize(N);
      vec3 fill=normalize(vec3(-sign(key.x)*.88,.06,.54));
      vec3 rim=normalize(vec3(-sign(key.x)*.76,.56,-.59));
      float vis=visibility(n);
      vec3 result;
      if (slot==0||slot==1||slot==7) result=skinMaterial(n,fill,rim,vis);
      else if (slot<=6) result=eyeMaterial(n,vis);
      else {
        vec3 dye=slot<10 ? vec3(.063,.028,.018) : pow(clamp(P,0.,1.),vec3(2.2));
        float fibre=0.;
        if (slot==10) {
          // Two bands, sampled across the strand in the generator's own
          // coordinates. Trilinear mip filtering averages thin fibres in motion.
          vec2 uv=vec2(info.x*.0017,info.y*.004);
          vec4 ridges=texture2D(grain,uv)+texture2D(grain,uv*2.14+.36);
          fibre=info.z*clamp((ridges.b-1.40)*.84+(ridges.r-1.)*.63,-.5,.44);
          dye*=1.+fibre*1.12;
        }
        float sparkle=slot==10?.025*(1.+.41*info.z+1.82*fibre)*(1.-.38*info.z*(1.-smoothstep(.0,.36,info.y))):(slot==11?.007:.004);
        vec3 diffuse=vec3(.26)+warm*wrapped(dot(n,key),.37)*.86*vis;
        diffuse+=cool*(.23*wrapped(dot(n,fill),.28)+.44*wrapped(dot(n,rim),.26));
        result=dye*diffuse+sparkle*(vis*warm*shine(n,key,27.)+cool*.90*shine(n,rim,15.));
      }
      result*=exp2(finish.w);
      vec3 excess=max(result-.69,0.);
      result=min(result,.69)+excess/(1.+3.23*excess);
      float alpha=slot==12 ? (.95-.61*smoothstep(.13,1.,info.y))*(1.-.36*smoothstep(.05,.5,mm)) : 1.;
      gl_FragColor=vec4(pow(max(result,.0),vec3(.454545)),alpha);
    }`;


  function setup(gl,model) {
    function compile(vs,fs) {
      const program=gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]) {
        const shader=gl.createShader(type);
        gl.shaderSource(shader,source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program,shader);
        gl.deleteShader(shader);
      }
      ['position','normal','rest','surface'].forEach((name,i)=>gl.bindAttribLocation(program,i,name));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
      const uniforms={};
      for (let i=0;i<gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);i++) {
        const name=gl.getActiveUniform(program,i).name;
        uniforms[name]=gl.getUniformLocation(program,name);
      }
      return {program,u:uniforms};
    }
    const main=compile(vertex,fragment), depth=compile(depthVertex,depthFragment);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.DITHER);
    gl.useProgram(main.program);
    gl.uniform1i(main.u.grain,0);
    gl.uniform1i(main.u.shadowMap,1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,512,512,0,gl.RGBA,gl.UNSIGNED_BYTE,microRelief());
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    const size=Math.min(1024,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const fbo=gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    gl.activeTexture(gl.TEXTURE1);
    const shadow=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,shadow);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,size,size,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,shadow,0);
    const z=gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER,z);
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,size,size);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,z);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw Error('无法创建灯光缓冲区。');
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);

    function upload(data,buffer=gl.createBuffer(),target=gl.ARRAY_BUFFER,usage=gl.DYNAMIC_DRAW) {
      gl.bindBuffer(target,buffer);
      gl.bufferData(target,data,usage);
      return buffer;
    }
    const head={xyz:gl.createBuffer(),normal:gl.createBuffer(),surface:gl.createBuffer(),
      rest:upload(model.base,undefined,gl.ARRAY_BUFFER,gl.STATIC_DRAW),
      index:upload(model.triangles,undefined,gl.ELEMENT_ARRAY_BUFFER,gl.STATIC_DRAW)};
    const parts=[];
    function updatePositions(meshes,moved) {
      // Only upload affected sections. Merge nearby ranges to avoid a
      // separate WebGL call for every pair of strand edges.
      moved.forEach((mask,i)=>{
        const xyz=meshes[i].positions;
        gl.bindBuffer(gl.ARRAY_BUFFER,parts[i].xyz);
        let start=-1,end=0;
        for(let j=0;j<mask.length;j++) {
          if(mask[j]) {
            if(start<0) start=j;
            end=j+1;
          }
          if(start>=0 && (j-end>=64 || j===mask.length-1)) {
            gl.bufferSubData(gl.ARRAY_BUFFER,start*3*xyz.BYTES_PER_ELEMENT,xyz.subarray(start*3,end*3));
            start=-1;
          }
        }
      });
    }
    function updateParts(meshes,skip) {
      meshes.forEach(({positions,normals,colors,indices,kind,fibers},i)=>{
        if(i<skip) return;
        const part=parts[i] ||= {};
        part.xyz=upload(positions,part.xyz);
        part.normal=upload(normals,part.normal);
        part.rest=upload(colors,part.rest);
        if (fibers) part.surface=upload(fibers,part.surface);
        else if (part.surface) {gl.deleteBuffer(part.surface);delete part.surface;}
        part.index=upload(indices instanceof Uint32Array ? indices : new Uint32Array(indices),
          part.index,gl.ELEMENT_ARRAY_BUFFER);
        part.slot=kind==='brow'?11:kind==='lash'?12:10;
        part.count=indices.length;
      });
      while (parts.length>meshes.length) {
        const p=parts.pop();
        for (const b of [p.xyz,p.normal,p.rest,p.index,p.surface]) gl.deleteBuffer(b);
      }
    }
    function attribute(loc,buffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc,3,gl.FLOAT,false,0,0);
    }
    function bind(item,lit) {
      attribute(0,item.xyz);
      if (lit) {
        attribute(1,item.normal);
        attribute(2,item.rest);
        if (item.surface) attribute(3,item.surface);
        else {
          gl.disableVertexAttribArray(3);
          gl.vertexAttrib3f(3,1,0,0);
        }
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,item.index);
    }
    function scene(lit,replaceBrows) {
      // A removed surface may still be bound to the previous VAO. The depth
      // pass needs position only and must never reference a deleted buffer.
      if (!lit) for (let i=1;i<=3;i++) gl.disableVertexAttribArray(i);
      gl.enable(gl.CULL_FACE);
      bind(head,lit);
      let offset=0;
      for (let i=0;i<(replaceBrows?8:10);i++) {
        const {count}=model.materials[i];
        if (lit) gl.uniform1i(main.u.slot,i);
        gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_INT,offset);
        offset+=4*count;
      }
      gl.disable(gl.CULL_FACE);
      for (const part of parts) {
        if (!part.count || (!lit&&part.slot===12)) continue;
        bind(part,lit);
        if (lit) gl.uniform1i(main.u.slot,part.slot);
        if (part.slot===12) {
          gl.enable(gl.BLEND);
          gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
        }
        gl.drawElements(gl.TRIANGLES,part.count,gl.UNSIGNED_INT,0);
        if (part.slot===12) gl.disable(gl.BLEND);
      }
    }
    function cast(basis,replaceBrows) {
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
      gl.viewport(0,0,size,size);
      gl.clearColor(1,1,1,1);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.useProgram(depth.program);
      gl.uniformMatrix3fv(depth.u.shadowBasis,false,basis);
      scene(false,replaceBrows);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    }
    return {main,head,cast,scene,upload,updateParts,updatePositions};
  }

  const unit = v => v.map(t=>t/Math.hypot(...v));
  function lightBasis(matrix,key) {
    const x=unit([key[2],0,-key[0]]);
    const y=[key[1]*x[2],key[2]*x[0]-key[0]*x[2],-key[1]*x[0]];
    const basis=[];
    for (let i=0;i<9;i+=3) for (const v of [x,y,key])
      basis.push(v[0]*matrix[i]+v[1]*matrix[i+1]+v[2]*matrix[i+2]);
    return basis;
  }

  function materials(gl,u,v) {
    gl.uniform3fv(u.clay,palette(skin,v.skinPreset,v.skinColor));
    gl.uniform3fv(u.lip,linear(v.lipColor));
    gl.uniform3fv(u.iris,palette(eyes,v.irisPreset,v.irisColor));
    gl.uniform4f(u.complexion,v.warmth/100,v.blush/100,v.variation/100,v.freckles/100);
    gl.uniform4f(u.relief,v.pores/100,v.tZone/100,v.cheekPores/100,v.roughness/100);
    gl.uniform4f(u.finish,v.sheen/100,v.lipAmount/100,v.lipGloss/100,v.exposure/65);
    gl.uniform4f(u.irisParams,v.irisSize/100,v.pupilSize/100,v.irisDetail/100,v.limbus/100);
    gl.uniform4f(u.eyeParams,v.sclera/100,v.veins/100,v.cornea/100,v.lidShade/100);
    gl.uniform3f(u.features,v.tearTrough/100,v.stubble/100,v.mole/100);
    gl.uniform2f(u.smile,v.smileLeft/100,v.smileRight/100);
    gl.uniform1f(u.hairline,v.hairStyle==='cascade'?62+v.hairline*.12:0);
    gl.uniform1f(u.sculpt,+(v.lighting!=='soft'));
  }

  function create(canvas, frozenView=null) {
    const options = {alpha: true, antialias: true, preserveDrawingBuffer: true};
    const gl = canvas && (canvas.getContext('webgl2', options) || canvas.getContext('webgl', options));
    if (!frozenView && (!gl || (!(window.WebGL2RenderingContext && gl instanceof WebGL2RenderingContext)
        && !gl.getExtension('OES_element_index_uint')))) {
      throw Error('需要支持 WebGL 的浏览器，请尝试在 Edge 或 Chrome 中打开。');
    }
    const model = asset || (asset = loadModel());
    let gpu = gl && setup(gl, model);
    const positions = new Float32Array(model.base.length);
    const normals = new Float32Array(model.base.length);
    const mesh={base:model.base,indices:model.triangles,model:window.FaceMakerModel};
    const anatomy=window.FMAnatomy?.create(mesh);
    const groom=window.FMGroom?.create(mesh);
    const portrait=window.FMPortrait?.create(mesh);
    const core=window.FMExpressions;
    const rig=core?.create(mesh);
    let expression=core?.normalize();
    const keys=[...model.keys,...(anatomy?.keys||[])];
    const appearanceControls=[...appearance(),...(groom?.controls||[])];
    const groomKeys=new Set(groom?.controls.map(c=>c.id));
    const look=Object.fromEntries(appearanceControls.map(c=>[c.id,c.default]));
    const values=new Float32Array(keys.length);
    const surface=new Float32Array(model.base.length);
    const distances=new Float32Array(model.tint.length);
    let dirty=true, groomDirty=true, lidsDirty=false, lashDirty=true, shadowDirty=true;
    let frame=0, yaw=0, pitch=0, roll=0, zoom=1, panX=0, panY=0, focus=null, focusWidth=520, inverseDistance=0;
    let hair=[], lashes=[], headroom=0, gaze, arcs;

    function updateGeometry() {
      positions.set(model.base);
      for (let k = 0; k < model.keys.length; k++) {
        if (!values[k]) continue;
        const factor = values[k] / model.scale;
        const {ids, delta} = model.morphs[k];
        for (let i = 0, j = 0; i < ids.length; i++, j += 3) {
          const offset = ids[i] * 3;
          positions[offset] += factor * delta[j];
          positions[offset + 1] += factor * delta[j + 1];
          positions[offset + 2] += factor * delta[j + 2];
        }
      }
      // Separate the intersecting inner corner of the source lips in the
      // preview only. The original deltas, files and saved values stay intact.
      anatomy?.apply(positions,values.subarray(12),true);
      const centers=model.eyes.poles.map((pole,i)=>[32.29*(i*2-1),0,-.25].map((v,k)=>
        v+positions[pole+k]-model.base[pole+k]));
      portrait?.apply(positions,look,centers);
      rig?.apply(positions,expression,centers);
      arcs=model.eyes.margins.map((row,i)=>lidArcs(row,positions,centers[i]));
      for (let i=0;i<distances.length;i++) {
        surface[i*3]=model.ambient[i]/255;
        surface[i*3+1]=model.tint[i];
      }
      contact(model.eyes,positions,distances,surface,model.base);
      for (const i of model.eyes.globes) surface[i*3+2]=distances[i];
      gaze=orientEyes(model,positions,look,distances,centers);
      surfaceNormals(positions,model.triangles,normals);
      for (let i=0;i<normals.length;i++) normals[i]+=model.correction[i];
      gpu?.upload(positions,gpu.head.xyz);
      gpu?.upload(normals,gpu.head.normal);
      dirty=false;
      lashDirty=shadowDirty=true;
    }

    function baseScale(w,h) {
      return Math.min(h/(348+headroom),w/(focus?focusWidth:226+56*Math.sin(yaw)**2));
    }
    function prepare() {
      const updateSurface=dirty||groomDirty;
      if (dirty) updateGeometry();
      if (groomDirty||lashDirty) {
        if (groomDirty) {
          hair=groom?.build(positions,look)||[];
        } else if (lidsDirty && groom) {
          const moved=groom.refitGaze(positions);
          gpu?.updatePositions(hair,moved);
        }
        if (groomDirty || lidsDirty) {
          shadeBrows(model,positions,surface,hair.find(part=>part.kind==='brow'));
          let top=0;
          for (const piece of hair) if (piece.kind==='hair')
            for (let i=2;i<piece.positions.length;i+=3) top=Math.max(top,piece.positions[i]);
          headroom=Math.max(0,top-146);
          shadowDirty=true;
        }
        if (lashDirty) lashes=eyelashes(model.eyes,positions,look.lashes);
        if(updateSurface) gpu?.upload(surface,gpu.head.surface);
        gpu?.updateParts([...hair,...lashes],groomDirty?0:hair.length);
        groomDirty=lidsDirty=lashDirty=false;
      }
    }
    function camera() {
      const a=Math.cos(yaw), b=Math.sin(yaw), c=Math.cos(pitch), d=Math.sin(pitch);
      const rotation=[a,-b*d,b*c, b,a*d,-a*c, 0,c,d];
      if (roll) {
        const e=Math.cos(roll), f=Math.sin(roll);
        for (let j=0;j<9;j+=3) {
          const x=rotation[j], y=rotation[j+1];
          rotation[j]=e*x+f*y;
          rotation[j+1]=e*y-f*x;
        }
      }
      const key=unit(look.lighting==='soft'?[-.62,.77,.98]:[look.lighting==='left'?-1.15:1.15,.58,.55]);
      return {yaw,pitch,zoom,panX,panY,rotation,key,pivot:focus?.slice()||[0,54+21*b*b,-11+headroom/2]};
    }
    function projection() {
      prepare();
      const width=canvas.clientWidth,height=canvas.clientHeight;
      return {...camera(),roll,width,height,scale:zoom*baseScale(width,height),inverseDistance};
    }
    // Match the joint solver's model origin, optical centre and pixels/mm.
    // The perspective term is only live in the temporary comparison view.
    function alignView({x,y,scale,yaw:turn,pitch:tilt,roll:lean,inverseDistance:inv=0}) {
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if (!w||!h||![x,y,scale,turn,tilt,lean,inv].every(Number.isFinite)||
          scale<=0||inv<0||inv>.0021) return false;
      prepare();
      focus=[0,0,0]; focusWidth=226;
      yaw=turn*Math.PI/180; pitch=tilt*Math.PI/180; roll=lean*Math.PI/180;
      inverseDistance=inv;
      zoom=scale/baseScale(w,h);
      panX=(x-w/2)/scale; panY=(y-h/2)/scale;
      shadowDirty=true;
      invalidate();
      return true;
    }
    // Rigid 2-D registration in CSS pixels. Use the two current canthal
    // midpoints, never the iris direction or a guessed head extent.
    function alignPhoto({eyeL,eyeR,yaw:turn=0,pitch:tilt=0}={}) {
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if (!w||!h||![eyeL?.x,eyeL?.y,eyeR?.x,eyeR?.y,turn,tilt].every(Number.isFinite)||
          Math.abs(turn)>65||Math.abs(tilt)>60||eyeL.x>=eyeR.x) return false;
      const dx=eyeR.x-eyeL.x,dy=eyeR.y-eyeL.y,span=Math.hypot(dx,dy);
      if (span<2||span>16*Math.max(w,h)) return false;
      prepare();
      const mid=(a,b)=>[0,1,2].map(j=>(positions[3*a+j]+positions[3*b+j])*.5);
      const left=mid(265,299), right=mid(1807,1841);
      const u=turn*Math.PI/180,v=tilt*Math.PI/180;
      const [x,y,z]=right.map((value,i)=>value-left[i]);
      const horizontal=x*Math.cos(u)+y*Math.sin(u);
      const vertical=(x*Math.sin(u)-y*Math.cos(u))*Math.sin(v)-z*Math.cos(v);
      const distance=Math.hypot(horizontal,vertical);
      if (!(distance>1)) return false;
      yaw=u; pitch=v; inverseDistance=0;
      roll=Math.atan2(dy,dx)-Math.atan2(vertical,horizontal);
      focus=left.map((value,i)=>(value+right[i])*.5);
      focusWidth=226;
      const scale=span/distance;
      zoom=scale/baseScale(w,h);
      panX=(eyeL.x+eyeR.x-w)*.5/scale;
      panY=(eyeL.y+eyeR.y-h)*.5/scale;
      shadowDirty=true;
      invalidate();
      return true;
    }
    function saveView() {
      const saved=[yaw,pitch,roll,zoom,panX,panY,focus,focusWidth,inverseDistance];
      return ()=>{
        [yaw,pitch,roll,zoom,panX,panY,focus,focusWidth,inverseDistance]=saved;
        shadowDirty=true;
        invalidate();
      };
    }
    // The RGB values in parts are display-space, like the input swatches.
    // All other colours here are linear. No live buffers escape the viewer.
    function snapshot() {
      if (gl?.isContextLost()) throw Error('预览暂时中断，请待恢复后再导出。');
      prepare();
      let count=0;
      const materials=model.materials.slice(0,groom?8:10).map(m=>{
        const start=count;
        count+=m.count;
        return {...m,start,color:m.color.slice()};
      });
      const colors={skin:palette(skin,look.skinPreset,look.skinColor),lip:linear(look.lipColor),
        iris:palette(eyes,look.irisPreset,look.irisColor)};
      return {units:'mm',positions:positions.slice(),normals:normals.slice(),rest:model.base.slice(),
        indices:model.triangles.slice(0,count),surface:surface.slice(),materials,
        parts:[...hair,...lashes].map(m=>({kind:m.kind,positions:m.positions.slice(),
          normals:m.normals.slice(),indices:m.indices.slice(),colors:m.colors.slice(),fibers:m.fibers?.slice()})),
        eyes:gaze.map(e=>({...e,center:e.center.slice(),axis:e.axis.slice()})),
        look:{...look},values:Object.fromEntries(keys.map((k,i)=>[k.id,values[i]])),colors,
        view:frozenView?structuredClone(frozenView):camera()};
    }
    function draw() {
      frame=0;
      if (gl.isContextLost()) return;
      const w=canvas.clientWidth, h=canvas.clientHeight;
      if (!w||!h) return;
      const dpr=Math.min(Math.max(devicePixelRatio||1,1.45),2,2400/Math.max(w,h));
      const width=Math.round(w*dpr), height=Math.round(h*dpr);
      if (canvas.width!==width) canvas.width=width;
      if (canvas.height!==height) canvas.height=height;
      prepare();
      const {rotation,key,pivot}=camera();
      const basis=lightBasis(rotation,key);
      if (shadowDirty) {
        gpu.cast(basis,!!groom);
        shadowDirty=false;
      }
      const {u,program}=gpu.main;
      gl.useProgram(program);
      gl.viewport(0,0,width,height);
      gl.clearColor(0,0,0,0);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix3fv(u.rotation,false,rotation);
      gl.uniformMatrix3fv(u.shadowBasis,false,basis);
      gl.uniform3fv(u.key,key);
      gl.uniform3fv(u.pivot,pivot);
      const scale=zoom*baseScale(w,h);
      gl.uniform2f(u.fit,2*scale/w,2*scale/h);
      gl.uniform2f(u.shift,2*panX*scale/w,-2*panY*scale/h);
      gl.uniform1f(u.inverseDistance,inverseDistance);
      gl.uniform1f(u.mm,1/(scale*dpr));
      gl.uniform3fv(u.gazeLeft,gaze[0].axis);
      gl.uniform3fv(u.gazeRight,gaze[1].axis);
      gl.uniform3fv(u.lowerL,arcs[0][0]); gl.uniform3fv(u.upperL,arcs[0][1]);
      gl.uniform3fv(u.lowerR,arcs[1][0]); gl.uniform3fv(u.upperR,arcs[1][1]);
      materials(gl,u,look);
      gpu.scene(true,!!groom);
    }

    function invalidate() {
      if (gl && !frame) frame=requestAnimationFrame(draw);
    }
    function setExpression(next) {
      if (!rig) return;
      const normalized=core.normalize(next);
      if (!core.keys.some(({id})=>expression[id]!==normalized[id])) return;
      expression=normalized;
      dirty=groomDirty=true;
      invalidate();
    }
    function setValues(next) {
      if (!next || (next.length!==values.length && next.length!==12 && !(next.length===78&&values.length>=78)))
        throw Error('捏脸参数数量不符。');
      for (let i=0;i<values.length;i++) {
        const v=Math.fround(Number.isFinite(next[i])?clamp(next[i],keys[i].min,keys[i].max):0);
        if (v!==values[i]) {values[i]=v;dirty=groomDirty=true;}
      }
      if (dirty) invalidate();
    }
    function setAppearance(next) {
      let changed=false;
      for (const c of appearanceControls) {
        let v=next?.[c.id];
        if (c.type==='range') v=Number.isFinite(v)?clamp(v,c.min,c.max):c.default;
        if (c.type==='color' && !/^#[0-9a-f]{6}$/i.test(v)) v=c.default;
        if (c.type==='select' && !c.options.some(o=>o.value===v)) v=c.default;
        if (look[c.id]===v) continue;
        look[c.id]=v;
        if (groomKeys.has(c.id)) groomDirty=true;
        if (c.id==='gazeX') dirty=true;
        if (c.id==='gazeY') {
          dirty=lidsDirty=true;
          if (rig && core.keys.some(({id})=>expression[id])) groomDirty=true;
        }
        if (c.id==='smileLeft'||c.id==='smileRight') dirty=groomDirty=true;
        if (c.id==='lighting') shadowDirty=true;
        if (c.id==='lashes') lashDirty=true;
        changed=true;
      }
      if (changed) invalidate();
    }
    function setView(view) {
      if (!Object.hasOwn(views,view)) return;
      const [angle,magnification=1,...target]=views[view];
      yaw=angle*Math.PI/180;
      pitch=roll=panX=panY=inverseDistance=0;
      zoom=magnification;
      focus=target.length?target:null;
      focusWidth=view==='hairline'?424:520;
      shadowDirty=true;
      invalidate();
    }
    function zoomAt(x,y,ratio) {
      const box=canvas.getBoundingClientRect();
      const next=clamp(zoom*ratio,.68,13);
      const delta=(1/next-1/zoom)/baseScale(box.width,box.height);
      panX+=(x-box.left-box.width/2)*delta;
      panY+=(y-box.top-box.height/2)*delta;
      zoom=next;
    }
    function pan(dx,dy) {
      const s=zoom*baseScale(canvas.clientWidth,canvas.clientHeight);
      panX+=dx/s;
      panY+=dy/s;
    }
    // Same CPU pipeline, independent scratch buffers and groom. No canvas,
    // GPU resources, event listeners or scheduled frames to retain after export.
    if (frozenView) return {setValues,setAppearance,setExpression,snapshot};
    function snapshotSeries() {
      const current=snapshot();
      const isolated=create(null,structuredClone(current.view));
      isolated.setValues(values);
      const original={...look};
      return {current,snapshot(next,neutral) {
        isolated.setAppearance(neutral ? {...original,smileLeft:0,smileRight:0,gazeX:0,gazeY:0} : original);
        isolated.setExpression(next);
        return isolated.snapshot();
      }};
    }
    canvas.style.touchAction='none';
    const fingers=new Map();
    function pinch() {
      const [a,b]=fingers.values();
      return [(a.clientX+b.clientX)/2,(a.clientY+b.clientY)/2,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)];
    }
    canvas.addEventListener('pointerdown',e=>{
      if ((e.button!==0 && e.button!==1)||fingers.size>=2) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId,e);
    });
    canvas.addEventListener('pointermove',e=>{
      const prev=fingers.get(e.pointerId);
      if (!prev) return;
      const before=fingers.size===2?pinch():null;
      fingers.set(e.pointerId,e);
      const dx=e.clientX-prev.clientX,dy=e.clientY-prev.clientY;
      if (before) {
        const [x,y,r]=pinch();
        pan(x-before[0],y-before[1]);
        if (before[2]>0) zoomAt(x,y,r/before[2]);
      } else if (e.shiftKey || (e.buttons&4)) pan(dx,dy);
      else {
        const speed=4/Math.max(300,Math.min(canvas.clientWidth,canvas.clientHeight))/Math.sqrt(zoom);
        yaw-=dx*speed;
        pitch=clamp(pitch+dy*speed,-1.26,1.26);
        shadowDirty=true;
      }
      invalidate();
    });
    for (const type of ['pointerup','pointercancel','lostpointercapture'])
      canvas.addEventListener(type,e=>fingers.delete(e.pointerId));
    canvas.addEventListener('wheel',e=>{
      e.preventDefault();
      const mode=e.deltaMode===1?16:e.deltaMode===2?canvas.clientHeight:1;
      zoomAt(e.clientX,e.clientY,Math.exp(-e.deltaY*mode*.0013));
      invalidate();
    },{passive:false});
    canvas.addEventListener('webglcontextlost',e=>e.preventDefault());
    canvas.addEventListener('webglcontextrestored',()=>{
      gpu=setup(gl,model);
      dirty=groomDirty=true;
      invalidate();
    });
    new ResizeObserver(invalidate).observe(canvas);
    window.addEventListener('resize',invalidate);
    draw();
    return {keys:keys.map(k=>({...k})),setValues,setView,saveView,alignPhoto,alignView,projection,appearanceControls,setAppearance,setExpression,snapshot,snapshotSeries};
  }

  window.FaceMaker3D={create:canvas=>create(canvas)};
})();
