/* 表情与视线在面部形态之后、眼球高光与毛发贴合之前处理。 */
(() => {
  'use strict';
  const smooth=(a,b,x)=>{
    const t=Math.max(0,Math.min(1,(x-a)/(b-a)));
    return t*t*(3-2*t);
  };
  function create({base,indices,model}) {
    // Bind once in the rest pose. The vermilion and its inner seam must move
    // together, while the globe and the original brow inserts must stay out.
    const skin=new Set();
    let end=0;
    model.materials.forEach(({count},slot)=>{
      if (slot===0||slot===1||slot===7)
        for(let i=end;i<end+count;i++) skin.add(3*indices[i]);
      end+=count;
    });
    const lids=[],face=[];
    for (const i of skin) {
      const x=base[i], u=Math.abs(x), y=base[i+1], z=base[i+2], sign=Math.sign(x);
      if (u>73||y>32||z>17||z< -108) continue;
      const d=u-32.29;
      const mask=smooth(15,2,Math.abs(d))*smooth(0,-7,y);
      const upper=mask*smooth(-2,1,z)*smooth(15,5,z);
      const lower=mask*smooth(.6,-4,z)*smooth(-17,-7,z);
      if (upper||lower) lids.push(i,+(x>0),upper,lower);

      const front=smooth(28,-6,y);
      const cheek=front*smooth(8,34,u)*smooth(70,42,u)*smooth(-77,-48,z)*smooth(-6,-22,z);
      const corner=smooth(5,-10,y)*smooth(5,29,u)*smooth(51,27,u)
        *smooth(-104,-77,z)*smooth(-43,-66,z);
      const bow=smooth(2,-12,y)*smooth(32,6,u)*smooth(-92,-75,z)*smooth(-49,-65,z);
      // Compress the central lip opening continuously on both sides of the
      // seam, leaving the pre-existing clearance at each commissure alone.
      const seal=bow*smooth(18,7,u)*smooth(5,1,Math.abs(z+72.35))*(z+72.35);
      // The cheek pad banks against the lateral nose. A broad convex roll
      // moves with the zygomatic pull, tapering before the inner canthus.
      const fold=u-19+.48*(z+45)+.003*(z+45)**2;
      const line=smooth(-73,-56,z)*smooth(-34,-43,z)*smooth(8,-11,y);
      const roll=line*Math.exp(-((fold-6)**2)/54);
      const groove=line*Math.exp(-fold*fold/17);
      const pad=front*smooth(9,20,u)*smooth(62,44,u)*smooth(-63,-43,z)*smooth(-9,-22,z)
        *Math.exp(-(((u-34-.15*(z+32))/16)**2+((z+32)/15)**2));
      const ala=smooth(1,-16,y)*smooth(4,14,u)*smooth(30,19,u)*smooth(-57,-44,z)*smooth(-24,-37,z);
      const squint=smooth(15,30,u)*smooth(58,41,u)*smooth(13,-7,y)
        *smooth(-26,-13,z)*smooth(-6,-10,z);
      if (!(cheek||corner||bow||groove||squint||pad||ala)) continue;
      const across=smooth(-13,13,x);
      face.push(i,across,sign*(2.23*corner+.58*cheek+.74*pad+.84*ala+.33*roll),
        1.18*corner-.98*cheek-3.11*pad+.63*groove-1.34*roll-.42*squint+.38*ala,
        5.16*corner+.36*bow+2.47*cheek+1.89*pad+.75*squint+1.51*ala+1.37*roll-.30*seal);
    }
    const orbit=Float32Array.from(lids), muscles=Float32Array.from(face);
    function apply(p,look,centers) {
      const left=look.smileLeft*.01, right=look.smileRight*.01, pitch=look.gazeY*Math.PI/180;
      if (!(left||right||pitch)) return;
      // Rotate eyelids about the *current* socket, preserving radial clearance.
      // Ease the differential motion when a legacy pose is already squinting.
      const gap=(p[862*3+2]-p[268*3+2]+p[276*3+2]-p[269*3+2]
        +p[2404*3+2]-p[1810*3+2]+p[1818*3+2]-p[1811*3+2])*.25;
      const room=.32+.68*smooth(4.2,8.8,gap);
      for(let k=0;k<orbit.length;k+=4) {
        const i=orbit[k], side=orbit[k+1], upper=orbit[k+2], lower=orbit[k+3];
        const lift=(side?right:left)*room;
        const angle=pitch*((.32+.33*room)*upper+.235*lower)+lift*(.092*lower-.019*upper);
        const c=centers[side], y=p[i+1]-c[1], h=p[i+2]-c[2];
        const sn=Math.sin(angle), cs=Math.cos(angle);
        p[i+1]=c[1]+y*cs+h*sn;
        p[i+2]=c[2]+h*cs-y*sn;
      }
      if (!(left||right)) return;
      for(let k=0;k<muscles.length;k+=5) {
        const i=muscles[k], gain=left+(right-left)*muscles[k+1];
        p[i]+=gain*muscles[k+2];
        p[i+1]+=gain*muscles[k+3];
        p[i+2]+=gain*muscles[k+4];
      }
    }
    return {apply};
  }
  window.FMPortrait={create};
})();
