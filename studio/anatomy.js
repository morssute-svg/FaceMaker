/* Face Maker · local morphs for the Z-up subdivided mesh (mm).
 * +X is screen right at yaw zero, -Y is anterior.
 */
(() => {
  'use strict';

  // IDs, not translated labels or slider positions, identify saved values.
  const catalog = [];
  function group(name, entries) {
    for (const [id, label, low, high] of entries) {
      catalog.push({id, name:label, group:name, low, high, min:-1, max:1, step:.01, default:0});
    }
  }
  group('头型与额部', [
    ['crownHeight', '颅顶高度', '低', '高'],
    ['vaultWidth', '头顶宽度', '窄', '宽'],
    ['occiputDepth', '后脑深度', '扁平', '后突'],
    ['foreheadSlope', '前额斜度', '直立', '后倾'],
    ['foreheadVolume', '额头饱满度', '平', '凸'],
    ['templeVolume', '太阳穴', '内收', '饱满']
  ]);
  group('眉骨与眼眶', [
    ['browRidge', '眉弓前突', '平缓', '突出'],
    ['browLevel', '眉骨高度', '低', '高'],
    ['glabella', '眉间隆起', '平缓', '突出'],
    ['orbitDepth', '眼窝深度', '浅', '深'],
    ['orbitLevel', '双眼高度', '低', '高']
  ]);
  group('眼角与眼睑', [
    ['fissureLength', '眼裂长度', '短', '长'],
    ['innerCanthus', '内眼角高度', '低', '高'],
    ['outerCanthus', '外眼角高度', '低', '高'],
    ['upperLidArch', '上睑弧度', '平缓', '拱起'],
    ['lowerLidArch', '下睑弧度', '平缓', '下弯'],
    ['infraorbital', '眼下饱满度', '凹陷', '饱满']
  ]);
  group('颧骨与面颊', [
    ['zygomaWidth', '颧弓宽度', '窄', '宽'],
    ['zygomaHeight', '颧骨高度', '低', '高'],
    ['zygomaDepth', '颧骨前突', '平缓', '突出'],
    ['buccalVolume', '面颊脂肪', '消瘦', '丰润'],
    ['masseter', '咬肌厚度', '薄', '厚'],
    ['nasolabial', '鼻唇沟深浅', '浅', '深']
  ]);
  group('鼻梁与鼻尖', [
    ['radixDepth', '鼻根前突', '凹', '凸'],
    ['radixLevel', '鼻根高度', '低', '高'],
    ['dorsumWidth', '鼻背宽度', '窄', '宽'],
    ['dorsalHump', '鼻背驼峰', '内凹', '隆起'],
    ['noseLength', '鼻长', '短', '长'],
    ['tipProjection', '鼻尖前突', '后收', '前伸'],
    ['tipWidth', '鼻尖宽度', '尖', '圆'],
    ['tipRotation', '鼻尖旋转', '下转', '上转']
  ]);
  group('鼻翼与鼻底', [
    ['alaProjection', '鼻翼前突', '后收', '前伸'],
    ['alaHeight', '鼻翼高度', '低', '高'],
    ['narisWidth', '鼻孔宽度', '窄', '宽'],
    ['narisDepth', '鼻孔凹入', '浅', '深'],
    ['columella', '鼻小柱下垂', '上收', '下垂']
  ]);
  group('人中与嘴唇', [
    ['philtrumLength', '人中长度', '短', '长'],
    ['philtrumDepth', '人中沟深浅', '浅', '深'],
    ['philtrumWidth', '人中嵴间距', '近', '远'],
    ['cupidBow', '唇峰起伏', '平缓', '鲜明'],
    ['lipTubercle', '唇珠饱满度', '平', '凸'],
    ['upperLipHeight', '上唇厚度', '薄', '厚'],
    ['lowerLipHeight', '下唇厚度', '薄', '厚'],
    ['upperLipDepth', '上唇前突', '后收', '前伸'],
    ['lowerLipDepth', '下唇前突', '后收', '前伸'],
    ['cornerDepth', '嘴角前突', '后收', '前伸'],
    ['mouthProjection', '口部整体前突', '后收', '前伸']
  ]);
  group('下颌与下巴', [
    ['gonionWidth', '下颌角外扩', '内收', '外扩'],
    ['gonionHeight', '下颌角高度', '低', '高'],
    ['gonionDepth', '下颌角前后', '靠后', '靠前'],
    ['chinWidth', '下巴宽度', '尖', '宽'],
    ['chinDepth', '下巴前突', '后收', '前伸'],
    ['chinCleft', '下巴中沟', '平滑', '凹入'],
    ['mentolabial', '颏唇沟深浅', '浅', '深']
  ]);
  group('耳廓', [
    ['earSize', '耳廓大小', '小', '大'],
    ['earLevel', '耳位高低', '低', '高'],
    ['earFlare', '耳廓外展', '贴头', '外张'],
    ['lobeLength', '耳垂长度', '短', '长']
  ]);
  group('左右微调', [
    ['browBalance', '眉骨高低差', '左高', '右高'],
    ['orbitBalance', '双眼高低差', '左高', '右高'],
    ['lidBalance', '上睑开度差', '左大', '右大'],
    ['cheekBalance', '面颊饱满差', '左丰', '右丰'],
    ['noseDeviation', '鼻尖偏移', '偏左', '偏右'],
    ['mouthCant', '嘴角高低差', '左高', '右高'],
    ['chinDeviation', '下巴偏移', '偏左', '偏右'],
    ['earBalance', '耳位高低差', '左高', '右高']
  ]);
  // Append only. A 78-value project has no active controls below this line.
  group('面颊与颌缘', [
    ['upperCheekVolume', '上颊体积', '平薄', '饱满'],
    ['lowerCheekVolume', '下颊体积', '内收', '饱满'],
    ['jawCornerWidth', '下颌转角宽度', '收窄', '加宽'],
    ['jawCornerDrop', '下颌转折位置', '上提', '下移'],
    ['jawPadding', '颌缘软组织', '薄', '厚']
  ]);
  group('颏部与颈部', [
    ['chinRoundness', '颏底圆宽', '尖窄', '圆宽'],
    ['chinShorten', '颏底收短', '拉长', '缩短'],
    ['submentalFullness', '颏下丰度', '紧致', '丰厚'],
    ['neckCrease', '颏颈沟', '浅', '深'],
    ['neckWidth', '颈部宽度', '细', '宽'],
    ['jawNeckBlend', '下颌至颈部', '分明', '平缓']
  ]);
  group('鼻翼与睑唇', [
    ['alaFlare', '鼻翼外展', '收拢', '外展'],
    ['lidNarrow', '眼睑收窄', '舒展', '收窄'],
    ['lipPress', '双唇抿合', '放松', '抿薄']
  ]);

  function ramp(t, a, b) {
    const v = (t - a) / (b - a);
    return v <= 0 ? 0 : v >= 1 ? 1 : v*v*(3-2*v);
  }
  const band = (t, a, b, c, d) => ramp(t,a,b) * ramp(t,d,c);
  const fall = (distance, inner, outer) => ramp(Math.abs(distance), outer, inner);
  function bulge(d,r) {
    const t = Math.max(0,1-d*d/(r*r));
    return t*t*t;
  }
  const cache = new WeakMap();

  function compile({base, indices, model}) {
    // A skin vertex may also be part of the lash or vermilion. Keep shared
    // vertices unified. Only the two closed eyeballs have slots 2 through 6.
    const globe = new Uint8Array(base.length/3);
    const begin = model.materials[0].count + model.materials[1].count;
    let end = begin;
    for (let k = 2; k <= 6; k++) end += model.materials[k].count;
    for (let i = begin; i < end; i++) globe[indices[i]] = 1;

    const fields = catalog.map(() => ({indices:[], weights:[]}));
    const field = Object.fromEntries(catalog.map(({id}, k) => [id,fields[k]]));
    const lids = [], lips = [];
    // The neutral asset already has sub-millimetre intersections inside the
    // right commissure. Identify opposed vermilion surfaces by winding, so
    // even nearly coincident vertices can be separated during oral edits.
    const lipZ = new Float32Array(globe.length);
    for (let j = model.materials[0].count; j < begin; j += 3) {
      const a = 3*indices[j], b = 3*indices[j+1], c = 3*indices[j+2];
      const nz = (base[b]-base[a]) * (base[c+1]-base[a+1])
               - (base[b+1]-base[a+1]) * (base[c]-base[a]);
      lipZ[a/3] += nz;
      lipZ[b/3] += nz;
      lipZ[c/3] += nz;
    }
    const seam = [];
    function add(target, axis, mm) {
      if (!mm) return;
      target.indices.push(axis);
      target.weights.push(mm);
    }

    for (let i = 0; i < base.length; i += 3) {
      const x = base[i], y = base[i+1], z = base[i+2];
      if (z < -151) continue;
      const u = Math.abs(x), s = x < 0 ? -1 : 1;
      const eye = globe[i/3];
      const X = i, Y = i+1, Z = i+2;

      // Eye inserts and the surrounding orbital rim travel together. The
      // horizontal stretch starts outside the iris. Central lids slide on the
      // actual mixed eyeball arc before these translations are applied.
      if (z > -35 && z < 35 && y < 40 && u < 72) {
        const d = u - 32.29, h = z + .25;
        const socket = eye ? 1 : band(u,0,18,48,69) * fall(h,8,32) * ramp(y,40,14);
        add(field.orbitDepth, Y, 3.4 * socket);
        add(field.orbitLevel, Z, 3.1 * socket);
        add(field.orbitBalance, Z, s * 1.65 * socket);
        const length = band(Math.abs(d),6.2,13,13,29) * fall(h,5,17) * ramp(y,24,10);
        add(field.fissureLength, X, s * Math.sign(d) * 1.82 * length);
        if (eye) continue;
        const corner = fall(h+1,2,13) * ramp(y,14,0);
        add(field.innerCanthus, Z, 1.5 * fall(d+13,1,11) * corner);
        add(field.outerCanthus, Z, 1.75 * fall(d-13,1,12) * corner);
        const eyelid = fall(d,.5,14.5) * ramp(y,1,-7);
        if (eyelid) {
          const upper = .13 * eyelid * band(h,-2,2,5,14);
          const lower = -.115 * eyelid * band(h,-17,-7,-4,.5);
          if (upper || lower) lids.push(i,upper,lower,s * .56 * upper);
        }
        const brow = band(u,2,21,43,63) * band(z,5,16,20,35) * ramp(y,22,0);
        add(field.browRidge, Y, -3 * brow);
        add(field.browLevel, Z, 2.65 * brow);
        add(field.browBalance, Z, s * 1.6 * brow);
        add(field.glabella, Y, -2.45 * fall(x,1,17) * fall(z-17,1,16) * ramp(y,-3,-17));
        add(field.infraorbital, Y, -2 * band(u,12,28,38,54) * fall(z+14,0,8) * ramp(y,11,-8));
      }
      if (z > -65) {
        add(field.crownHeight, Z, 10 * ramp(z,23,109));
        add(field.vaultWidth, X, .086*x * ramp(z,3,58) * ramp(y,-12,59));
        add(field.occiputDepth, Y, 11 * ramp(y,76,174) * ramp(z,-65,3));
        add(field.foreheadSlope, Y, 8 * ramp(z,18,82) * ramp(y,92,4));
        add(field.foreheadVolume, Y, -4 * fall(z-45,2,30) * ramp(y,44,-9));
        const temple = fall(z-21,4,34) * band(y,-7,18,33,72) * ramp(u,38,61);
        add(field.templeVolume, X, s * 4.8 * temple);
        add(field.templeVolume, Y, -1.5 * temple);
      }

      if (z < 0 && z > -100 && y < 78 && u > 8) {
        const arch = ramp(u,35,66) * band(y,-13,11,29,63) * fall(z+27,3,27);
        const cheek = band(u,18,44,54,72) * band(z,-60,-34,-27,-8) * ramp(y,36,-1);
        add(field.zygomaWidth, X, s * 4.6 * arch);
        add(field.zygomaHeight, Z, 4.2 * (arch + cheek * (1 - arch)));
        add(field.zygomaDepth, Y, -4.1 * cheek);
        const fat = band(u,17,39,53,68) * fall(z+57,3,30) * ramp(y,35,1);
        add(field.buccalVolume, X, s * 2.6 * fat);
        add(field.buccalVolume, Y, -3.8 * fat);
        add(field.cheekBalance, X, 1.7 * fat);
        add(field.cheekBalance, Y, -s * 2.1 * fat);
        const masseter = ramp(u,39,59) * band(y,0,22,39,65) * fall(z+61,5,31);
        add(field.masseter, X, s * 4.3 * masseter);
        const fold = fall(u - (19 - .38*(z+45)),0,8) * band(z,-81,-62,-50,-39) * ramp(y,3,-12);
        add(field.nasolabial, Y, 1.65 * fold);
      }

      if (z > -67 && z < 25 && u < 40 && y < 0) {
        const root = fall(x,1,16) * fall(z-3,1,19) * ramp(y,-3,-17);
        add(field.radixDepth, Y, -2.6 * root);
        add(field.radixLevel, Z, 3.4 * root);
        const dorsum = band(z,-36,-21,-11,3) * ramp(y,-6,-21);
        add(field.dorsumWidth, X, s * 2.1 * band(u,0,8,11,23) * dorsum);
        add(field.dorsalHump, Y, -2.35 * fall(x,1,13) * fall(z+16,0,14) * ramp(y,-9,-25));
        const nose = fall(x,8,32) * band(z,-67,-44,-33,-3) * ramp(y,0,-20);
        add(field.noseLength, Z, -3.3 * nose);
        add(field.noseDeviation, X, 2.8 * nose);
        const tip = fall(x,3,19) * fall(z+35,4,19) * ramp(y,-15,-39);
        add(field.tipProjection, Y, -3.75 * tip);
        add(field.tipWidth, X, s * 1.65 * band(u,0,7,9,19) * fall(z+34,2,13) * ramp(y,-22,-37));
        // Local pitch about the attachment of the tip, distinct from raising
        // the entire tip with the original Blender key.
        add(field.tipRotation, Y, .17 * (z+36) * tip);
        add(field.tipRotation, Z, -.17 * (y+30) * tip);
        const ala = band(u,4,14,18,29) * fall(z+40,3,16) * ramp(y,-8,-23);
        add(field.alaProjection, Y, -2.2 * ala);
        add(field.alaHeight, Z, 1.8 * ala);
        const nostril = fall(u-8,3,8) * fall(y+29,4,12) * fall(z+41,2,9);
        add(field.narisWidth, X, s * .245 * (u-8) * nostril);
        add(field.narisDepth, Z, 1.55 * nostril * fall(z+39,0,6));
        add(field.columella, Z, -1.72 * fall(x,1,8) * fall(z+45,1,13) * fall(y+33,4,15));
      }

      if (z < -38 && z > -108 && u < 55 && y < 19) {
        // The contact slit runs near z=-72.3. Both sides share the same
        // deformation at contact, with independent vermilion lobes above/below.
        const h = z + 72.3;
        const contact = band(x,16,19,22,24) * band(y,-21,-17,-13,-11) * fall(h+.45,.3,1.9);
        if (contact && lipZ[i/3]) seam.push(Z,-Math.sign(lipZ[i/3]) * .095 * contact);
        const front = ramp(y,12,-10);
        const lip = fall(x,8,26) * ramp(y,-4,-21);
        const mouth = fall(x,21,51) * fall(h,8,34) * front;
        add(field.philtrumLength, Z, -3.4 * mouth);
        add(field.mouthProjection, Y, -3.7 * mouth);
        add(field.mouthCant, Z, 2 * s * band(u,0,24,28,46) * fall(h,5,24) * front);
        add(field.cornerDepth, Y, -2.6 * fall(u-25,1,21) * fall(h,1,18) * front);
        const philtrum = fall(z+57,1,11) * ramp(y,-17,-28);
        add(field.philtrumDepth, Y, 1.35 * fall(x,0,6) * philtrum);
        add(field.philtrumWidth, X, 1.5 * s * band(u,0,5,7,16) * fall(z+60,2,13) * ramp(y,-14,-27));
        const bow = fall(z+64,1,8) * ramp(y,-18,-29);
        add(field.cupidBow, Z, (1.05 * fall(u-6,0,7) - .7 * fall(x,0,5)) * bow);
        add(field.lipTubercle, Y, -1.35 * fall(x,1,7) * fall(h-3.7,0,5.3) * ramp(y,-19,-28));
        add(field.upperLipHeight, Z, 1.85 * band(h,0,8,9,21) * lip);
        add(field.lowerLipHeight, Z, -1.95 * band(h,-25,-8,-7,0) * lip);
        add(field.upperLipDepth, Y, -2.2 * band(h,-.6,5,8,19) * lip);
        add(field.lowerLipDepth, Y, -2.25 * band(h,-23,-8,-5,.6) * lip);
      }

      if (z < -43 && z > -151 && y < 90) {
        const angle = ramp(u,27,56) * band(y,6,43,58,85) * fall(z+81,4,36);
        add(field.gonionWidth, X, s * 4.35 * angle);
        add(field.gonionHeight, Z, 5.7 * angle);
        add(field.gonionDepth, Y, -5.6 * angle);
        const chin = band(z,-150,-117,-104,-77) * ramp(y,54,5);
        add(field.chinWidth, X, s * 4.3 * band(u,0,19,23,44) * chin);
        add(field.chinDepth, Y, -6.2 * fall(x,8,43) * chin);
        add(field.chinDeviation, X, 4.35 * fall(x,9,54) * chin);
        add(field.chinCleft, Y, 1.9 * fall(x,0,9) * fall(z+100,1,13) * ramp(y,1,-15));
        add(field.mentolabial, Y, 2.3 * fall(x,6,25) * fall(z+89,0,11) * ramp(y,1,-15));
      }

      if (u > 49 && y > 40 && z > -80 && z < 35) {
        // Feather across the root. Outer helix, tragus and lobule have
        // different mobility even though they share the head topology.
        const ear = ramp(u,52,76) * band(y,44,70,102,133) * band(z,-77,-49,5,31);
        add(field.earSize, Y, .145 * (y-84) * ear);
        add(field.earSize, Z, .145 * (z+21) * ear);
        add(field.earLevel, Z, 4.8 * ear);
        add(field.earBalance, Z, s * 2.5 * ear);
        const rim = ramp(y,65,101) * ear;
        add(field.earFlare, X, 5.4 * s * rim);
        add(field.earFlare, Y, -.16 * (u-72) * rim);
        add(field.lobeLength, Z, -3.4 * fall(z+46,2,17) * ear);
      }

      // The upper and lower pads wrap the cheek from the anterior surface
      // onto the side. Turn their displacement outwards along that arc. Stop
      // before the lids, vermilion and ear root even at maximum fullness.
      if (z < -9 && z > -111 && y < 66 && u > 19) {
        const side = ramp(y,-13,38);
        const upper = ramp(u,22,43) * ramp(y,62,39) * bulge(z+37,32) * ramp(z,-9,-17);
        const lower = ramp(u,27,47) * ramp(y,62,39) * bulge(z+63,48);
        add(field.upperCheekVolume,X,s * (1.4+3.4*side) * upper);
        add(field.upperCheekVolume,Y,-4.6 * (1-.86*side) * upper);
        add(field.upperCheekVolume,Z,-.85 * upper);
        add(field.lowerCheekVolume,X,s * (2.4+2.35*side) * lower);
        add(field.lowerCheekVolume,Y,-5 * (1-.85*side) * lower);
        add(field.lowerCheekVolume,Z,-1.1 * lower);
      }
      if (z < -30 && y < 143) {
        // Move the mandibular body together with its corner. The oblique
        // inferior border runs towards the chin as both |x| and y decrease.
        const level = z + 93 - .32*(y-23);
        const belowEar = ramp(z,-32,-59) * ramp(y,75,39)
          * (1 - ramp(y,44,62)*ramp(z,-74,-52));
        const angle = ramp(u,22,54) * ramp(y,-11,23) * bulge(level-10,52) * belowEar;
        const drop = ramp(u,24,52) * ramp(y,-13,28) * bulge(level,48) * belowEar;
        add(field.jawCornerWidth,X,s * 5.85 * angle);
        add(field.jawCornerWidth,Y,-1.7 * angle);
        add(field.jawCornerDrop,Z,-7.6 * drop);
        add(field.jawCornerDrop,Y,-1.25 * drop);
        const rim = ramp(u,12,40) * band(y,-20,4,15,57) * bulge(level+2,43)
          * (1 - ramp(u,39,26)*ramp(y,6,-9)*ramp(z,-95,-78));
        add(field.jawPadding,X,s * 4.2 * rim);
        add(field.jawPadding,Y,-2.9 * rim * ramp(y,53,3));
        add(field.jawPadding,Z,-2.8 * rim);

        // Soften both wings of the chin without lowering its centre. The
        // separate vertical control tapers out before the throat and lips.
        const wing = band(u,0,20,22,50) * bulge(z+112,33) * ramp(y,38,1) * ramp(z,-83,-94);
        add(field.chinRoundness,X,s * 5.6 * wing);
        add(field.chinRoundness,Y,-1.55 * wing);
        add(field.chinRoundness,Z,-1.75 * wing);
        const tip = fall(u,10,46) * ramp(z,-92,-121) * ramp(y,29,1);
        add(field.chinShorten,Z,6.25 * tip);
        add(field.chinShorten,Y,-.95 * tip);

        // Separate the mobile floor under the chin, the receding fold and
        // the lateral neck. Bind to the original rest mesh so widening the
        // neck cannot change which points are treated as mandibular.
        const floor = fall(x,6,40) * band(y,-6,19,26,53) * band(z,-148,-125,-112,-88);
        add(field.submentalFullness,Y,-3.9 * floor);
        add(field.submentalFullness,Z,-6.9 * floor);
        const fold = fall(x,6,41) * fall(y-39-.012*x*x,4,22) * fall(z+126,5,25);
        add(field.neckCrease,Y,6.2 * fold);
        add(field.neckCrease,Z,2.8 * fold);
        const neck = band(z,-151,-126,-103,-66) * band(y,31,77,108,143);
        add(field.neckWidth,X,.122 * x * neck);
        add(field.neckWidth,Y,-1.45 * neck * ramp(y,94,55));
        const link = band(u,9,34,47,66) * fall(y-57,8,37) * fall(z+106,6,33);
        add(field.jawNeckBlend,X,s * 4.45 * link);
        add(field.jawNeckBlend,Y,-3.55 * link);
        add(field.jawNeckBlend,Z,-1.5 * link);
      }
      if (y < -4 && z > -100 && z < -19 && u < 38) {
        // Rotate the lateral wall away from the tip. The central columella
        // and the medial nostril rim remain fixed.
        const flare = band(u,6,16,19,33) * band(y,-33,-23,-20,-5) * fall(z+40,4,16);
        add(field.alaFlare,X,s * 2.45 * flare);
        add(field.alaFlare,Y,.84 * flare);
      }
      if (u < 31 && y < 3 && z > -108 && z < -36) lips.push(i);
    }

    return {
      lids:new Float32Array(lids), lips:new Uint32Array(lips), seam:new Float32Array(seam),
      fields:fields.map(({indices,weights}) => ({
        indices:new Uint32Array(indices), weights:new Float32Array(weights)
      }))
    };
  }

  function create(mesh) {
    let data = cache.get(mesh.base);
    if (!data) {
      data = compile(mesh);
      cache.set(mesh.base, data);
    }
    const {lids, lips, seam, fields} = data;
    const keys = catalog.map(k => ({...k}));
    const value = new Float32Array(keys.length);
    const index = Object.fromEntries(keys.map((k,i) => [k.id,i]));

    // Overlapping extrema can compress a thin fold from both sides. Limit
    // only the competing local controls, with unity gain through unit length
    // and a continuous first derivative at the transition.
    const oral = ['mouthProjection','philtrumLength','mouthCant','cornerDepth','upperLipHeight',
      'lowerLipHeight','upperLipDepth','lowerLipDepth'].map(id => index[id]);
    const families = [
      ['browLevel','browBalance','orbitLevel','orbitBalance','upperLidArch','lidBalance'],
      ['browRidge','glabella','orbitDepth','infraorbital'],
      ['fissureLength','innerCanthus','outerCanthus','lowerLidArch'],
      ['radixDepth','radixLevel','dorsumWidth','dorsalHump'],
      ['noseLength','tipProjection','tipWidth','tipRotation','noseDeviation'],
      ['alaProjection','alaHeight','narisWidth','narisDepth','columella'],
      ['philtrumLength','philtrumWidth','philtrumDepth','upperLipHeight','cupidBow'],
      ['lipTubercle','upperLipDepth','lowerLipDepth','cornerDepth','mouthProjection','mouthCant'],
      ['lowerLipHeight','mentolabial','chinDepth','chinCleft','chinWidth','chinDeviation']
    ].map(ids => ids.map(id => index[id]));

    // Only attenuate the new layer where several edits squeeze the same
    // patch. Legacy controls must retain their original response at zero.
    const layers = [
      [['upperCheekVolume','lowerCheekVolume'],['buccalVolume','masseter','zygomaDepth','cheekBalance']],
      [['jawCornerWidth','jawCornerDrop','jawPadding'],['gonionWidth','gonionHeight','gonionDepth','masseter','lowerCheekVolume']],
      [['chinRoundness','chinShorten'],['chinWidth','chinDepth','jawPadding','chinDeviation','mentolabial','lowerLipHeight','philtrumLength']],
      [['submentalFullness','neckCrease','jawNeckBlend'],['chinShorten','jawCornerDrop','neckWidth']],
      [['alaFlare'],['narisWidth','tipWidth','alaProjection','noseDeviation','alaHeight','noseLength','nasolabial']],
      [['lipPress'],['lowerLipHeight','upperLipHeight','philtrumLength','mouthProjection']],
      [['lidNarrow'],['upperLidArch','lowerLidArch','lidBalance','browLevel','browBalance','orbitLevel','orbitBalance']]
    ].map(([layer,others])=>[layer.map(id=>index[id]),others.map(id=>index[id])]);

    // The viewer can request a constant clearance in its render copy.
    // Two-argument clients retain exact legacy coordinates at zero.
    function apply(positions, extraValues, closeGap = false) {
      let active = false;
      for (let k = 0; k < keys.length; k++) {
        const v = extraValues[k];
        value[k] = Number.isFinite(v) ? Math.min(1,Math.max(-1,v)) : 0;
        if (value[k]) active = true;
      }
      if (!active && !closeGap) return;
      for (const [layer,others] of layers) {
        let e = 0;
        for (const k of layer) e += value[k]*value[k];
        for (const k of others) e += value[k]*value[k];
        if (e <= 1) continue;
        const gain = 1 / Math.sqrt(1 + .85 * (e-1)**2/e);
        for (const k of layer) value[k] *= gain;
      }
      for (const family of families) {
        let energy = 0;
        for (const k of family) energy += value[k]*value[k];
        if (energy <= 1) continue;
        const gain = 1 / Math.sqrt(1 + .46 * (energy-1)**2 / energy);
        for (const k of family) value[k] *= gain;
      }

      // Rotation is measured from the already mixed YZ coordinates. The
      // original eye-spacing morph only translates the sphere along X.
      const upper = value[index.upperLidArch];
      const lower = value[index.lowerLidArch];
      const balance = value[index.lidBalance];
      const narrow = value[index.lidNarrow];
      if (upper || lower || balance || narrow) {
        // Four opposing margin samples on the original control cage survive
        // subdivision. A nearly closed legacy pose has less room to flatten.
        const gap = ((positions[862*3+2]-positions[268*3+2])
          + (positions[276*3+2]-positions[269*3+2])
          + (positions[2404*3+2]-positions[1810*3+2])
          + (positions[1818*3+2]-positions[1811*3+2])) * .25;
        const room = .38 + .62 * ramp(gap,5.6,9.5);
        const squeeze = narrow * (narrow < 0 ? 1 - .81 * ramp(gap,8.8,12) : 1);
        for (let j = 0; j < lids.length; j += 4) {
          const i = lids[j];
          const angle = room * (upper*lids[j+1] + lower*lids[j+2] + balance*lids[j+3]
            - squeeze * (1.28*lids[j+1] + 1.25*lids[j+2]));
          if (!angle) continue;
          const sin = Math.sin(angle), cos = Math.cos(angle);
          const y = positions[i+1], h = positions[i+2] + .25;
          positions[i+1] = cos*y + sin*h;
          positions[i+2] = cos*h - sin*y - .25;
        }
      }
      let oralEnergy = 0;
      for (const k of oral) oralEnergy += value[k]*value[k];
      oralEnergy += value[index.lipPress] ** 2;
      if (closeGap || oralEnergy) {
        const amount = closeGap ? 1 : ramp(oralEnergy,0,.16);
        for (let j = 0; j < seam.length; j += 2) positions[seam[j]] += amount * seam[j+1];
      }
      for (let k = 0; k < fields.length; k++) {
        const factor = value[k];
        if (!factor) continue;
        const {indices, weights} = fields[k];
        for (let j = 0; j < indices.length; j++) {
          positions[indices[j]] += factor * weights[j];
        }
      }
      // Compress in posed space about the live slit so already compressed
      // surfaces keep their order. Both lips share the same smooth mapping.
      const press = value[index.lipPress];
      if (press) {
        const mid = (positions[3*3101+2]+positions[3*3083+2])*.5;
        for (const i of lips) {
          const h = positions[i+2]-mid, y = positions[i+1];
          const w = press * fall(positions[i],6,22) * ramp(y,-11,-22) * fall(h,8,21);
          positions[i+2] -= w * (.23 + .21 * fall(h,1,7)) * h;
          positions[i+1] += w * 1.3 * ramp(y,-19,-30);
        }
      }
    }
    return {keys, apply};
  }
  window.FMAnatomy = {create};
})();
