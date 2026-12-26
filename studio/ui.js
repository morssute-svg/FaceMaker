(() => {
  'use strict';

  const $ = selector => document.querySelector(selector);
  const canvas = $('#portrait');
  const panel = $('.panel');
  const dialog = $('#confirm-open');
  const modes = [...document.querySelectorAll('#modes button')];
  const views = [...document.querySelectorAll('[data-view]')];
  const scopes = [...document.querySelectorAll('[data-scope]')];
  const basicGroups = new Map([
    ['眼部', ['eyes', '向右拖动眼距，两眼会分开。点数值可直接输入。']],
    ['鼻子', ['nose', '切到侧面，看清鼻梁和鼻尖的变化。']],
    ['嘴部', ['mouth', '试着把嘴角调到 +0.30，观察嘴角的弧线。']],
    ['脸型', ['face', '正面看下颌，侧前方看颧骨。']]
  ]);
  // Preserve the original order and names for v1. New files use stable IDs.
  const basic = [
    ['eyeSpacing', '眼距', '靠近', '分开'], ['lidOpening', '眼睑', '收窄', '张开'],
    ['eyeTilt', '眼尾', '下降', '上扬'], ['noseBridge', '鼻梁', '降低', '隆起'],
    ['noseWidth', '鼻翼', '收窄', '变宽'], ['noseTilt', '鼻尖', '向下', '上翘'],
    ['lipFullness', '嘴唇', '变薄', '饱满'], ['mouthWidth', '嘴型', '变窄', '变宽'],
    ['mouthSmile', '嘴角', '下垂', '上扬'], ['cheekFullness', '颧骨', '内收', '饱满'],
    ['jawWidth', '下颌', '收窄', '变宽'], ['chinLength', '下巴', '缩短', '加长']
  ];
  const linkedColors = [['skinPreset', 'skinColor'], ['irisPreset', 'irisColor']];
  // Expression and gaze move vertices. Keep the current pose and lighting when
  // changing materials, hair and brows, even for a preset with its own pose.
  const keepForLook = new Set(['smileLeft','smileRight','gazeX','gazeY','lighting','exposure']);
  const relaxed = {smileLeft:0,smileRight:0,gazeX:0,gazeY:0};
  const core = window.FMExpressions;
  const expression = core?.version===1 && core.keys.length===21
    ? core.keys.map(f=>({...f,mode:'expression',type:'range'})) : [];
  const resting = expression.length ? core.normalize() : {};
  const hex = /^#[0-9a-f]{6}$/i;
  const history = [], future = [];
  let viewer, shape, appearance, fields, byId, defaults, controls, current, rendered;
  let mode = 'basic', group = '眼部', scope = 'all', onlyChanged = false;
  let comparing = false, dragStart = null, messageTimer;
  const lastGroup = {};
  const same = (a, b) => fields.every(f => a[f.id] === b[f.id]);
  const changed = f => current.values[f.id] !== f.default;
  const decimals = n => (String(n).split('.')[1] || '').length;
  const format = (f, n) => (n > 0 && f.min < 0 ? '+' : '') + n.toFixed(f.precision);
  const makeWork = (name, values) => ({work: {name, initial: values, download: null}, values});

  function notify(text) {
    clearTimeout(messageTimer);
    $('#message').textContent = text;
    messageTimer = setTimeout(() => { $('#message').textContent = ''; }, 5400);
  }

  function valid(f, value) {
    if (f.type === 'select') return f.options.some(o => o.value === value);
    if (f.type === 'color') return typeof value === 'string' && hex.test(value);
    if (!Number.isFinite(value) || value < f.min || value > f.max) return false;
    const index = Math.round((value - f.min) / f.step);
    return Number((f.min + index * f.step).toFixed(f.precision)) === value;
  }

  function readSchema() {
    if (!Array.isArray(viewer.keys) || viewer.keys.length < basic.length) throw Error('头模数据不完整。');
    shape = viewer.keys.map((key, i) => {
      if (i >= basic.length) return {...key, mode:'detail', type:'range'};
      const [id, name, low, high] = basic[i];
      if (!key.name.includes(name) || (key.id && key.id !== id) || key.min !== -1 || key.max !== 1) {
        throw Error('原始形态键与工作台不匹配。');
      }
      return {...key, id, name, legacyName:key.name, low, high, type:'range', step:.01, default:0,
        mode:'basic', group:[...basicGroups.keys()][Math.floor(i / 3)]};
    });
    if (shape.length !== 92 || viewer.appearanceControls?.length !== 50 || typeof viewer.setAppearance !== 'function') {
      throw Error('缺少精调或外观接口，请检查工作台文件是否为同一版本。');
    }
    appearance = viewer.appearanceControls.map(f => ({...f, mode:'look'}));
    fields = [...shape, ...appearance, ...expression];
    byId = new Map();
    for (const f of fields) {
      if (!f.name || !f.group || typeof f.id !== 'string' || !f.id || byId.has(f.id)
          || ['__proto__','constructor','prototype'].includes(f.id)) throw Error('参数名称缺失或重复。');
      if (f.type === 'range') {
        if (![f.min,f.max,f.step].every(Number.isFinite) || f.min >= f.max || f.step <= 0) {
          throw Error(f.name + '的数值范围无效。');
        }
        f.precision = Math.max(decimals(f.step), decimals(f.min));
      } else if (f.type === 'select') {
        if (!Array.isArray(f.options) || new Set(f.options.map(o => o.value)).size !== f.options.length) {
          throw Error(f.name + '的选项无效。');
        }
      } else if (f.type !== 'color') throw Error('未知参数类型。');
      if (f.type === 'color') f.default = f.default.toLowerCase();
      if (!valid(f, f.default)) throw Error(f.name + '的默认值无效。');
      byId.set(f.id, f);
    }
    defaults = Object.fromEntries(fields.map(f => [f.id, f.default]));
    current = makeWork('未命名作品', defaults);
  }

  function appearanceOf(values) {
    return Object.fromEntries(appearance.map(f => [f.id, values[f.id]]));
  }

  function render(values) {
    const differs = f => !rendered || rendered[f.id] !== values[f.id];
    if (shape.some(differs)) viewer.setValues(shape.map(f => values[f.id]));
    if (appearance.some(differs)) viewer.setAppearance(appearanceOf(values));
    if (expression.some(differs)) viewer.setExpression(values);
    rendered = values;
  }

  function unsaved() {
    const {work, values} = current;
    return !same(values, work.initial) && !(work.download && same(values, work.download));
  }

  function display() {
    const {work, values} = current;
    const count = fields.filter(changed).length;
    const dirty = unsaved();
    const requested = work.download && same(values, work.download);
    $('#filename').textContent = $('#filename').title = work.name;
    $('#status').hidden = !(dirty || requested);
    $('#status').textContent = dirty ? '尚未另存' : requested ? '请核对下载' : '';
    $('#count').textContent = '已调 ' + count + ' / ' + fields.length + ' 项';
    $('#count').disabled = !count && !onlyChanged;
    $('#reset').disabled = $('#compare').disabled = !count;
    $('#undo').disabled = !history.length;
    $('#redo').disabled = !future.length;
    if (expression.length) {
      $('#expression-zero').disabled = !expression.some(changed);
      $('#relax').disabled = $('#expression-zero').disabled && !Object.keys(relaxed).some(id=>values[id]!==0);
      $('#group-zero').disabled = !expression.some(f=>f.group===group && changed(f));
      for (const b of $('#moods').children) b.setAttribute('aria-pressed',expression.every(f=>b.pose[f.id]===values[f.id]));
    }
    for (const tab of $('#groups').children) {
      tab.classList.toggle('changed', fields.some(f => f.group === tab.dataset.group && f.mode === mode && changed(f)));
    }
    for (const c of controls) {
      const value = values[c.field.id];
      const inactive = c.styleId && values[c.styleId] === 'none';
      if (c.last === value && c.inactive === inactive) continue;
      c.last = value;
      c.inactive = inactive;
      if (c.styleId) {
        c.row.disabled = inactive;
        c.row.title = inactive ? '请先选择' + (c.styleId === 'hairStyle' ? '有头发的发型' : '有眉毛的眉形') : '';
      }
      c.row.classList.toggle('changed', changed(c.field));
      c.reset.disabled = !changed(c.field);
      c.sync(value);
    }
    if (onlyChanged && !dragStart) filter();
    for (const button of $('#collection').children) {
      button.setAttribute('aria-pressed', matchesPreset(button.values));
    }
    render(comparing ? defaults : values);
  }

  // Keep snapshots immutable. A complete drag and any linked fields make one undo step.
  function remember(previous) {
    history.push(previous);
    if (history.length > 100) history.shift();
    future.length = 0;
  }

  function finishDrag() {
    if (!dragStart) return;
    if (!same(current.values, dragStart.values)) remember(dragStart);
    dragStart = null;
    display();
  }

  function compare(active) {
    if (active === comparing || (active && $('#compare').disabled)) return;
    comparing = active;
    $('#compare').setAttribute('aria-pressed', active);
    $('#compare span').textContent = active ? '查看原脸' : '按住对比';
    render(active ? defaults : current.values);
  }

  function replace(next) {
    if (!dragStart) remember(current);
    $('#message').textContent = '';
    current = next;
    compare(false);
    display();
  }

  function assign(values, id, value, reset = false) {
    values[id] = value;
    for (const [preset, color] of linkedColors) {
      if (!byId.has(preset) || !byId.has(color)) continue;
      if (id === preset) {
        const option = byId.get(preset).options.find(o => o.value === value);
        if (option?.color && value !== 'custom') values[color] = option.color.toLowerCase();
        if (reset) values[color] = defaults[color];
      } else if (id === color) {
        values[preset] = reset ? defaults[preset] : 'custom';
      }
    }
  }

  function adjust(f, value, reset = false) {
    if (!valid(f, value)) return;
    const values = {...current.values};
    assign(values, f.id, value, reset);
    if (f.mode==='expression' && !reset && f.side!=='both' && $('#mirror').checked &&
        !$('#expression-tools').hidden && value!==current.values[f.id]) {
      const opposite = f.side==='left' ? f.id.replace(/Left$/,'Right') : f.id.replace(/Right$/,'Left');
      values[opposite] = value;
    }
    if (!same(current.values, values)) replace({work:current.work, values});
  }

  function step(from, to) {
    finishDrag();
    if (!from.length) return;
    $('#message').textContent = '';
    to.push(current);
    current = from.pop();
    compare(false);
    display();
  }

  function makeButton(name, title, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.setAttribute('aria-label', button.title = title);
    button.onclick = onClick;
    return button;
  }

  function buildRange(f, row, label, reset, i) {
    const fragment = $('#slider').content.cloneNode(true);
    const slider = fragment.querySelector('input[type=range]');
    const input = fragment.querySelector('.number');
    const minus = fragment.querySelector('.minus');
    const plus = fragment.querySelector('.plus');
    const [left, right] = fragment.querySelectorAll('.ends span');
    label.htmlFor = slider.id = 'slider-' + (i + 1);
    Object.assign(slider, {min:f.min, max:f.max, step:f.step});
    const range = f.min + ' 至 ' + f.max + '，步长 ' + f.step;
    input.title = f.name + ' · ' + range + '。回车确认，Esc 取消。';
    input.setAttribute('aria-label', f.name + '数值');
    input.setAttribute('aria-valuemin', f.min);
    input.setAttribute('aria-valuemax', f.max);
    left.textContent = f.low || format(f, f.min);
    right.textContent = f.high || format(f, f.max);
    const tick = n => {
      const t = (n - f.min) / (f.max - f.min);
      return 'calc(' + (100 * t) + '% + ' + (9 - t * 18) + 'px)';
    };
    slider.style.setProperty('--origin', tick(f.default));
    function sync(n) {
      input.value = format(f, n);
      input.setAttribute('aria-valuenow', n);
      minus.disabled = n <= f.min;
      plus.disabled = n >= f.max;
      if (slider.valueAsNumber !== n) slider.valueAsNumber = n;
      slider.setAttribute('aria-valuetext', format(f, n) + (n === f.default ? ' 默认' : ''));
      slider.style.setProperty('--lo', tick(Math.min(n, f.default)));
      slider.style.setProperty('--hi', tick(Math.max(n, f.default)));
      left.classList.toggle('active', n < f.default);
      right.classList.toggle('active', n > f.default);
    }
    function commit() {
      const text = input.value.trim().replace('−', '-');
      const n = /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN;
      if (valid(f, n)) adjust(f, n);
      else notify('请输入 ' + range + '。已保留原值。');
      sync(current.values[f.id]);
    }
    function nudge(sign) {
      const n = current.values[f.id] + sign * f.step;
      adjust(f, Number(n.toFixed(f.precision)));
    }
    for (const [button, sign] of [[minus,-1],[plus,1]]) {
      button.setAttribute('aria-label', button.title = f.name + (sign < 0 ? '减少 ' : '增加 ') + f.step);
      button.onclick = () => nudge(sign);
    }
    input.onfocus = () => input.select();
    input.onblur = commit;
    input.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        if (event.key === 'Escape') sync(current.values[f.id]);
        input.blur();
      }
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        nudge(event.key === 'ArrowUp' ? 1 : -1);
        input.select();
      }
    };
    slider.onpointerdown = event => {
      if (event.button === 0 && event.isPrimary) dragStart = current;
    };
    slider.oninput = () => adjust(f, slider.valueAsNumber);
    slider.onchange = finishDrag;
    reset.before(fragment.querySelector('.stepper'));
    row.append(fragment);
    return sync;
  }

  function buildChoice(f, row, label, reset, i) {
    const color = f.type === 'color';
    const input = document.createElement(color ? 'input' : 'select');
    const swatches = document.createElement('div');
    swatches.className = 'swatches';
    label.htmlFor = input.id = 'choice-' + (i + 1);
    const swatch = (shade, name, value) => {
      const button = makeButton('', name, () => adjust(f, value));
      button.style.background = shade;
      button.dataset.value = value;
      swatches.append(button);
    };
    let code;
    if (color) {
      input.type = 'color';
      code = document.createElement('input');
      code.type = 'text';
      code.className = 'hex';
      code.setAttribute('aria-label', f.name + '色号');
      code.spellcheck = false;
      code.autocomplete = 'off';
      code.onfocus = () => code.select();
      code.onblur = () => {
        const value = code.value.trim().toLowerCase();
        if (!valid(f, value)) notify('色号应为 # 和六位十六进制数字，例如 #54382a。已保留原色。');
        else if (value !== current.values[f.id]) adjust(f, value);
        code.value = current.values[f.id];
      };
      code.onkeydown = event => {
        if (event.key === 'Escape') code.value = current.values[f.id];
        if (event.key === 'Escape' || event.key === 'Enter') code.blur();
      };
      input.oninput = () => {
        if (!dragStart) dragStart = current;
        adjust(f, input.value);
      };
      input.onblur = input.onchange = finishDrag;
      reset.before(input, code);
      if (['hairColor','browColor'].includes(f.id)) {
        for (const shade of ['#201d21','#352621','#573529','#863f2d','#906c49','#c3a476','#908e88','#ded9ce']) {
          swatch(shade, f.name + ' ' + shade, shade);
        }
      }
    } else {
      for (const option of f.options) {
        input.append(new Option(option.label, option.value));
        if (option.color && hex.test(option.color)) swatch(option.color, option.label, option.value);
      }
      input.onchange = () => adjust(f, f.options[input.selectedIndex].value);
      reset.before(input);
    }
    if (swatches.children.length) row.append(swatches);
    return value => {
      input.value = value;
      if (code) code.value = value;
      for (const button of swatches.children) button.setAttribute('aria-pressed', button.dataset.value === String(value));
    };
  }

  function buildControl(field, i) {
    const row = $('#parameter').content.firstElementChild.cloneNode(true);
    row.dataset.id = field.id;
    row.dataset.group = field.group;
    row.dataset.mode = field.mode;
    const label = row.querySelector('label');
    label.textContent = field.name;
    const trail = row.querySelector('small');
    trail.textContent = modes.find(b => b.dataset.mode === field.mode).textContent + ' / ' + field.group;
    const reset = row.querySelector('.single');
    const pair = linkedColors.some(ids => ids.includes(field.id));
    reset.title = pair ? '恢复默认底色与对应预设' : '恢复' + field.name + '的默认值';
    reset.setAttribute('aria-label', reset.title);
    reset.onclick = () => adjust(field, field.default, true);
    const build = field.type === 'range' ? buildRange : buildChoice;
    const sync = build(field, row, label, reset, i);
    $('#controls').append(row);
    const aliases = {左右微调:'非对称 不对称', 眼部:'眼睛', 眼球:'眼睛 瞳色', 皮肤:'肤色', 发型:'头发', 眉毛:'眉形'};
    const words = [field.name, field.group, field.id, field.mode==='expression'?'表情':'', aliases[field.group], field.low, field.high,
      field.options?.map(o => o.label).join(' ')].join(' ').toLowerCase();
    const styleId = {发型:'hairStyle', 眉毛:'browStyle'}[field.group];
    return {field, row, trail, reset, sync, words, styleId:styleId !== field.id && styleId};
  }

  function hint() {
    if (mode === 'expression') return '左右以正面画面为准。组合替换 21 项，保留浅笑和视线。单项复位只清该项。';
    if (mode === 'preset') {
      if (scope === 'shape') return '替换脸型和五官，保留当前外观、表情、视线和灯光。';
      if (scope === 'look') return '保留脸型、五官、表情、视线和灯光。只换发型、眉毛、肤色肤质、唇妆和眼睛外观。';
      return '整套会替换脸型和所有外观。想保留拟合结果，请选「仅用外观」。';
    }
    if (mode === 'basic') return basicGroups.get(group)[1];
    if (group.includes('左右')) return '请切到正面，左右按画面方向判断。';
    if (group === '发型') return '点「发际线」看发根，切到背面检查后脑。无发时发色等不显示。';
    if (group === '眉毛') return '点「眼部」近看眉形。选无眉时眉色等不显示。';
    if (group === '表情') return '左右按正面画面判断。单边浅笑会带动同侧颊部与下睑。';
    if (group === '皮肤') return '切到「侧前方」，检查肤色、下睑褶皱、颊痣与胡茬。';
    if (group === '眼球') return '用「眼部」近看虹膜。视线按正面画面方向调整，单位为度。';
    if (group === '肤质') return '切换到「皮肤」近景，观察毛孔与皮肤光泽。';
    if (group === '灯光') return '试试左右侧光，观察鼻梁、眉骨和面颊的起伏。';
    if (group === '面颊与颌缘') return '正面看脸侧宽度，侧前方看下颌从哪里开始内收。';
    if (group === '颏部与颈部') return '正面看下巴圆宽和颈宽，转到侧面看颏下到颈根的过渡。';
    if (mode === 'look') return '点色块选色或输入数值，按住对比查看初始效果。';
    return '先在 ±0.50 内微调，用侧前方和侧面检查轮廓。';
  }

  function filter() {
    const query = $('#search').value.trim().toLowerCase();
    const filtered = !!query || onlyChanged;
    const showPresets = !filtered && mode === 'preset';
    $('#groups').hidden = filtered || showPresets;
    $('#count').setAttribute('aria-pressed', onlyChanged);
    $('#count').title = onlyChanged ? '返回全部参数' : '只看已调整的参数';
    for (const b of modes) b.setAttribute('aria-pressed', !filtered && b.dataset.mode === mode);
    for (const b of $('#groups').children) b.setAttribute('aria-pressed', b.dataset.group === group);
    panel.dataset.mode = filtered ? 'filtered' : mode;
    $('#presets').hidden = !showPresets;
    $('#expression-tools').hidden = filtered || mode!=='expression';
    $('#controls').hidden = showPresets;
    let count = 0;
    const tokens = query.split(/\s+/);
    for (const c of controls) {
      const visible = filtered ? (!onlyChanged || changed(c.field)) && tokens.every(t => c.words.includes(t))
        : c.field.mode === mode && c.field.group === group;
      c.row.hidden = !visible;
      c.trail.hidden = !filtered;
      if (visible) count++;
    }
    $('#tip').textContent = !filtered ? hint() : onlyChanged
      ? '只看已调 · ' + count + ' 项。再点右上角「已调」退出。'
      : count ? '找到 ' + count + ' 项。清空搜索返回原分组。' : '没有匹配项，请换个词或清空搜索。';
  }

  function refresh() {
    filter();
    $('#controls').scrollTop = $('#presets').scrollTop = 0;
    panel.scrollTop = 0;
  }

  function setMode(next) {
    mode = next;
    onlyChanged = false;
    $('#search').value = '';
    const groups = [...new Set(fields.filter(f => f.mode === mode).map(f => f.group))];
    group = lastGroup[mode] || groups[0];
    $('#groups').replaceChildren(...groups.map(name => {
      const button = makeButton(name, name, () => {
        lastGroup[mode] = group = name;
        refresh();
        display();
      });
      if (mode === 'basic') {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const use = document.createElementNS(svg.namespaceURI, 'use');
        use.setAttribute('href', '#' + basicGroups.get(name)[0] + '-icon');
        svg.setAttribute('aria-hidden', 'true');
        svg.append(use);
        button.prepend(svg);
      }
      button.dataset.group = name;
      return button;
    }));
    refresh();
    display();
  }

  // Original combinations. All preview chips are actual colors read from the applied recipe.
  const portraits = [
    ['清荷', '圆眼 · 短翘鼻 · 小巧唇峰 · 圆下巴', {
      crownHeight:-.24, vaultWidth:.24, foreheadVolume:.39, templeVolume:.25, foreheadSlope:-.18,
      browRidge:-.38, browLevel:.19, glabella:-.24, orbitDepth:-.32, orbitLevel:-.36,
      eyeSpacing:.43, lidOpening:.23, eyeTilt:-.18, fissureLength:-.39, innerCanthus:.21,
      outerCanthus:-.29, upperLidArch:.36, lowerLidArch:.23, infraorbital:.32,
      cheekFullness:.31, zygomaWidth:.32, zygomaHeight:-.25, buccalVolume:.62, masseter:-.28,
      noseBridge:-.41, radixDepth:-.32, radixLevel:-.33, dorsumWidth:-.22, dorsalHump:-.19,
      noseLength:-.48, noseTilt:.39, tipRotation:.24, tipProjection:-.37, tipWidth:.36,
      noseWidth:-.31, alaHeight:.29, alaProjection:-.17, narisWidth:-.21, columella:-.19,
      philtrumLength:-.43, philtrumWidth:-.4, philtrumDepth:.23, cupidBow:.49, lipTubercle:.54,
      mouthWidth:-.57, mouthSmile:.41, lipFullness:.32, upperLipHeight:.22, lowerLipHeight:.28,
      mouthProjection:.17, upperLipDepth:.18, cornerDepth:-.18,
      jawWidth:-.24, gonionWidth:-.18, gonionHeight:.48, chinLength:-.63, chinWidth:.19,
      chinDepth:-.32, mentolabial:-.2, earSize:-.55, earFlare:-.34, earLevel:.21, lobeLength:-.38,
      lidBalance:.14, browBalance:-.09, mouthCant:-.15, cheekBalance:.11, earBalance:.08,
      gazeX:-5, gazeY:10, wisps:68,
      skinColor:'#e0b39b', blush:48, lipColor:'#b85c5b', irisColor:'#493328', irisSize:105,
      hairStyle:'fringe', hairColor:'#2a2022', hairVolume:6, hairline:-11,
      browStyle:'straight', browColor:'#48312f', browDensity:55
    }],
    ['岑野', '低眉弓 · 长眼裂 · 宽鼻翼 · 方下颌', {
      crownHeight:-.3, vaultWidth:.46, occiputDepth:-.17, foreheadSlope:.44, templeVolume:.14,
      browRidge:.56, browLevel:-.49, glabella:.4, orbitDepth:.48, orbitLevel:.13,
      eyeSpacing:-.14, lidOpening:-.38, eyeTilt:.09, fissureLength:.55, innerCanthus:.24,
      outerCanthus:.17, upperLidArch:-.38, lowerLidArch:-.3, infraorbital:.2,
      cheekFullness:.16, zygomaWidth:.28, zygomaDepth:.21, buccalVolume:-.1, masseter:.52,
      noseBridge:.22, radixDepth:.33, radixLevel:.28, dorsumWidth:.54, noseLength:-.18,
      noseWidth:.59, tipWidth:.47, tipProjection:.12, tipRotation:-.18,
      alaProjection:.32, narisWidth:.36, narisDepth:.18, columella:.19,
      philtrumLength:.11, philtrumDepth:-.33, philtrumWidth:.44, cupidBow:-.46, lipTubercle:-.17,
      mouthWidth:.63, mouthSmile:-.08, lipFullness:.31, upperLipHeight:-.27, lowerLipHeight:.53,
      lowerLipDepth:.4, mouthProjection:.32, cornerDepth:.17,
      jawWidth:.6, gonionWidth:.42, gonionHeight:-.39, gonionDepth:.22, chinLength:.12,
      chinWidth:.57, chinDepth:.64, chinCleft:.45, mentolabial:.38,
      earSize:.23, earLevel:.34, earFlare:.46, lobeLength:-.36,
      noseDeviation:.14, browBalance:.17, lidBalance:-.11, chinDeviation:-.09, mouthCant:.1,
      gazeX:4, gazeY:-2, smileLeft:78, smileRight:24, tearTrough:60, stubble:48, mole:70,
      skinColor:'#875139', lipColor:'#793c37', lipGloss:21, blush:19, pores:69, sheen:46,
      irisColor:'#402719', irisSize:98, hairStyle:'crop', hairColor:'#211c1b', rootShade:80,
      browStyle:'sword', browColor:'#261b1a', browWidth:21, browDensity:87
    }],
    ['晚枫', '眼尾上挑 · 高颧骨 · 弓形唇 · 尖下巴', {
      crownHeight:.17, vaultWidth:-.2, foreheadSlope:.17, templeVolume:-.32, occiputDepth:.26,
      browLevel:.5, browRidge:-.16, orbitDepth:.14, orbitLevel:.31,
      eyeSpacing:.22, lidOpening:-.06, eyeTilt:.4, fissureLength:.47, innerCanthus:-.31,
      outerCanthus:.34, upperLidArch:.18, lowerLidArch:-.35, infraorbital:-.28,
      cheekFullness:.46, zygomaHeight:.59, zygomaDepth:.45, zygomaWidth:.23,
      buccalVolume:-.45, masseter:-.26, nasolabial:-.16,
      noseBridge:.34, radixDepth:.13, radixLevel:.41, dorsumWidth:-.44, dorsalHump:-.29,
      noseLength:.09, noseTilt:.1, tipProjection:.55, tipWidth:-.48, noseWidth:-.48,
      alaHeight:.31, narisWidth:-.29, columella:.2,
      philtrumLength:-.21, philtrumDepth:.49, philtrumWidth:.26, cupidBow:.68, lipTubercle:.33,
      mouthWidth:.28, mouthSmile:.28, lipFullness:-.07, upperLipHeight:.49, lowerLipHeight:-.39,
      upperLipDepth:.37, lowerLipDepth:-.14, cornerDepth:-.31, mouthProjection:-.15,
      jawWidth:-.39, gonionWidth:-.26, gonionHeight:.15, chinLength:.44, chinWidth:-.51,
      chinDepth:.25, mentolabial:.21, earSize:-.21, earLevel:-.16, earFlare:-.46, lobeLength:.42,
      cheekBalance:-.13, lidBalance:-.14, mouthCant:.19, noseDeviation:-.09, orbitBalance:.1,
      gazeX:-10, gazeY:2,
      skinColor:'#dfb6a3', irisColor:'#647361', irisDetail:79, freckles:63, lipColor:'#9f4544', lipGloss:58,
      hairStyle:'cascade', hairColor:'#783821', hairVolume:12, wisps:70,
      browStyle:'arch', browColor:'#6e3a26', browArch:9, browWidth:-16
    }],
    ['青石', '深眼窝 · 驼峰鼻 · 薄唇 · 长下巴', {
      crownHeight:.43, vaultWidth:-.29, occiputDepth:.2, foreheadVolume:.12, foreheadSlope:-.24,
      browRidge:.24, browLevel:.1, glabella:.16, orbitDepth:.59, orbitLevel:.18,
      eyeSpacing:-.48, lidOpening:-.13, eyeTilt:-.48, fissureLength:-.14, innerCanthus:.39,
      outerCanthus:-.48, upperLidArch:-.22, lowerLidArch:.45, infraorbital:-.43,
      cheekFullness:-.36, zygomaWidth:-.32, zygomaHeight:-.14, zygomaDepth:-.26,
      buccalVolume:-.29, masseter:.12, nasolabial:.5,
      noseBridge:.52, radixDepth:-.22, radixLevel:-.18, dorsumWidth:.12, dorsalHump:.59,
      noseLength:.56, noseTilt:-.36, tipRotation:-.27, tipProjection:.28, tipWidth:-.18,
      noseWidth:.09, alaProjection:-.24, alaHeight:-.29, narisDepth:.25, columella:.33,
      philtrumLength:.6, philtrumWidth:-.22, philtrumDepth:.19, cupidBow:-.26, lipTubercle:-.38,
      mouthWidth:-.16, mouthSmile:-.35, lipFullness:-.48, upperLipHeight:-.34, lowerLipHeight:-.14,
      mouthProjection:-.43, upperLipDepth:-.21, lowerLipDepth:.13, cornerDepth:.24,
      jawWidth:.07, gonionHeight:-.18, gonionDepth:-.26, chinLength:.58, chinWidth:-.12,
      chinDepth:-.21, chinCleft:.23, mentolabial:.32, earSize:.58, earFlare:.47, earLevel:-.4, lobeLength:.55,
      mouthCant:-.11, browBalance:-.19, orbitBalance:-.07, noseDeviation:.12, earBalance:-.14,
      gazeX:-2, gazeY:-1,
      skinColor:'#bd8366', irisColor:'#537080', irisSize:96, lipColor:'#965952', roughness:61, pores:72,
      hairStyle:'part', hairColor:'#756d63', hairline:26,
      browStyle:'natural', browColor:'#544736', browGap:-16
    }]
  ];

  // This recipe has no identity or pose of its own. Offer it solely in the
  // appearance tab, never as a complete face or a replacement shape.
  const tea = ['茶棕', '深棕虹膜', {
    hairStyle:'cascade', hairColor:'#2f2320', hairVolume:8, hairLength:12, wisps:67,
    browStyle:'arch', browColor:'#49362d', browWidth:-8, browArch:-8, browDensity:63,
    irisColor:'#422c22', irisSize:101, pupilSize:40, irisDetail:68, limbus:54,
    skinPreset:'rose', blush:27, freckles:5, variation:36, lipColor:'#ac5c54', lipGloss:41
  }];
  const irisDescriptions = {清荷:'棕色虹膜', 岑野:'深棕虹膜', 晚枫:'灰绿虹膜', 青石:'灰蓝虹膜'};

  function inScope(f) {
    if (scope === 'shape') return f.mode === 'basic' || f.mode === 'detail';
    if (scope === 'look') return f.mode === 'look' && !keepForLook.has(f.id);
    return true;
  }

  function matchesPreset(values) {
    return fields.every(f => !inScope(f) || current.values[f.id] === values[f.id]);
  }

  function selectScope(nextScope) {
    scope = nextScope;
    for (const option of scopes) option.setAttribute('aria-pressed', option.dataset.scope === scope);
    $('#collection').replaceChildren();
    $('#presets').scrollTop = 0;
    for (const [name, description, settings] of scope === 'look' ? [tea, ...portraits] : portraits) {
      const values = {...defaults};
      for (const [id, value] of Object.entries(settings)) {
        const field = byId.get(id);
        if (field && valid(field, value)) assign(values, id, value);
      }
      const label = id => byId.get(id).options.find(o => o.value === values[id]).label;
      const summary = scope === 'look'
        ? [label('hairStyle'), label('browStyle'), irisDescriptions[name] || description].join(' · ')
        : description;
      const button = makeButton('', name + ' · ' + summary, () => {
        if (matchesPreset(values)) return;
        finishDrag();
        const next = {...current.values};
        for (const f of fields) if (inScope(f)) next[f.id] = values[f.id];
        replace({work:current.work, values:next});
      });
      button.dataset.preset = name;
      button.values = values;
      const title = document.createElement('strong');
      title.textContent = name;
      const chips = document.createElement('span');
      for (const id of ['skinColor','irisColor','hairColor','browColor']) {
        if (!values[id]) continue;
        const chip = document.createElement('i');
        chip.style.background = values[id];
        chip.title = byId.get(id).name + ' ' + values[id];
        chips.append(chip);
      }
      const text = document.createElement('small');
      text.textContent = summary;
      button.append(title, chips, text);
      $('#collection').append(button);
    }
    if (mode === 'preset' && !$('#presets').hidden) $('#tip').textContent = hint();
  }

  function buildPresets() {
    selectScope(scope);
    for (const b of scopes) b.onclick = () => {
      selectScope(b.dataset.scope);
      display();
    };
  }

  function buildExpressions() {
    const tab = $('#modes [data-mode=expression]');
    if (!expression.length) {
      tab.title='缺少表情组件，暂时只能另存第 4 版作品。';
      return;
    }
    tab.disabled=false;
    function applyPose(patch) {
      finishDrag();
      const values = {...current.values,...patch};
      if (!same(current.values,values)) replace({work:current.work,values});
    }
    const moods = {
      '好奇':{innerBrowUpLeft:46,outerBrowUpLeft:58,innerBrowUpRight:14,squintRight:16,lipsPucker:15},
      '会心':{cheekRaiseLeft:52,cheekRaiseRight:46,squintLeft:30,squintRight:28,lipsPress:14},
      '专注':{browKnitLeft:45,browKnitRight:50,lidDownLeft:16,lidDownRight:16,lipsPress:36,chinRaise:12},
      '委屈':{innerBrowUpLeft:54,innerBrowUpRight:54,cornerDownLeft:41,cornerDownRight:41,chinRaise:45,lipsPucker:30}
    };
    for (const [name,settings] of Object.entries(moods)) {
      const b=makeButton(name,'试用'+name+'，替换全部新增表情',()=>applyPose(b.pose));
      b.pose=core.normalize(settings);
      $('#moods').append(b);
    }
    $('#group-zero').onclick=()=>applyPose(Object.fromEntries(expression.filter(f=>f.group===group).map(f=>[f.id,0])));
    $('#expression-zero').onclick=()=>applyPose(resting);
    $('#relax').onclick=()=>applyPose({...resting,...relaxed});
    $('#editable').disabled=!window.FMExpressionExport?.download;
    $('#editable').onclick=exportEditable;
    $('#editable-help button').onclick=()=>$('#editable-help').close();
  }

  async function exportEditable() {
    const button=$('#editable'), modal=$('#editable-help'), done=$('#editable-help button');
    const progress=$('#editable-progress');
    if (button.disabled || $('dialog[open]')) return;
    finishDrag();
    compare(false);
    button.disabled=done.disabled=true;
    modal.oncancel=e=>e.preventDefault();
    try {
      progress.textContent='正在准备当前三维模型…';
      modal.showModal();
      const pose=core.normalize(current.values);
      const series=viewer.snapshotSeries();
      await window.FMExpressionExport.download({
        current:series.current,expression:pose,
        async snapshot(values,neutral) {
          await new Promise(resolve=>setTimeout(resolve,0));
          return series.snapshot(values,neutral);
        },
        progress(n,total) { progress.textContent='正在生成表情快照 '+n+' / '+total; }
      });
      progress.textContent='已请求下载 .fmexpr，请在下载记录中确认。';
    } catch {
      modal.close();
      notify('工程导出失败。请检查表情与导出组件。当前作品保持不变。');
    } finally {
      modal.oncancel=null;
      button.disabled=done.disabled=false;
      if (modal.open) done.focus();
    }
  }

  function download() {
    finishDrag();
    const {work, values} = current;
    const data = {
      format:'FaceMaker',
      version:expression.length?5:4,
      parameters:shape.map(({id}) => ({id, value:values[id]})),
      appearance:appearanceOf(values)
    };
    if (expression.length) data.expression=core.normalize(values);
    const stamp = new Date().toISOString().replace(/[-:.]/g, '');
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:'application/json'}));
    link.href = url;
    link.download = 'FaceMaker-' + stamp + '.facemaker.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    work.download = values;
    display();
    notify('已请求下载 .facemaker.json 作品，请在下载记录中确认。');
  }

  function fieldsAre(object, keys) {
    return object && typeof object === 'object' && !Array.isArray(object)
      && Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
  }

  async function readValues(file) {
    if (!file.size || file.size > 131072) throw Error('作品文件为空或超过 128 KB。');
    let data, text;
    try {
      text = new TextDecoder('utf-8', {fatal:true}).decode(await file.arrayBuffer());
      data = JSON.parse(text);
    } catch {
      throw Error('无法读取，请选择另存的 .facemaker.json 文件。');
    }
    const legacy = data?.version === 1;
    const root = legacy ? ['format','version','parameters'] : ['format','version','parameters','appearance'];
    const hasPose = data?.version===5;
    if (hasPose) root.push('expression');
    if (!fieldsAre(data, root) || data.format !== 'FaceMaker' || ![1,2,3,4,5].includes(data.version)) {
      throw Error('请选择 Face Maker 第 1 至 5 版作品。');
    }
    const expected = legacy ? shape.slice(0, basic.length) : data.version < 4 ? shape.slice(0,78) : shape;
    if (!Array.isArray(data.parameters) || data.parameters.length !== expected.length) {
      throw Error('作品中的形态参数不完整或与当前版本不符。');
    }
    const key = legacy ? 'name' : 'id';
    const keys = new Map(expected.map(f => [legacy ? f.legacyName : f.id, f]));
    const values = {...defaults};
    if (hasPose) {
      if (!expression.length) throw Error('缺少表情组件，无法打开第 5 版作品。');
      if (!fieldsAre(data.expression,expression.map(f=>f.id))) throw Error('表情参数缺失或未知。');
      for (const f of expression) {
        if (!valid(f,data.expression[f.id])) throw Error(f.name+'应为 0 至 100 的整数。');
        values[f.id]=data.expression[f.id];
      }
    }
    for (const item of data.parameters) {
      if (!fieldsAre(item, [key,'value']) || !keys.has(item[key])) throw Error('形态键名未知或重复。');
      const f = keys.get(item[key]);
      if (!valid(f, item.value)) throw Error(f.name + '数值无效。');
      values[f.id] = item.value;
      keys.delete(item[key]);
    }
    // Early v2 works predate both gaze channels. Require one complete schema,
    // including both directions when present, before replacing the current work.
    const previous = data.version === 2;
    let look = legacy ? [] : previous ? appearance.filter(f => f.since !== 3) : appearance;
    if (!legacy) {
      if (previous && !fieldsAre(data.appearance, look.map(f => f.id))) {
        look = look.filter(f => f.since !== 2.1);
      }
      if (!fieldsAre(data.appearance, look.map(f => f.id))) throw Error('外观参数缺失或未知。');
      for (const f of look) {
        const value = data.appearance[f.id];
        if (!valid(f, value)) throw Error(f.name + '设置无效。');
        values[f.id] = f.type === 'color' ? value.toLowerCase() : value;
      }
      for (const [preset, color] of linkedColors) {
        const option = byId.get(preset)?.options.find(o => o.value === values[preset]);
        if (option?.color && values[preset] !== 'custom' && option.color.toLowerCase() !== values[color]) {
          throw Error('底色与选定的预设不符。');
        }
      }
    }
    // JSON.parse silently keeps the last duplicate object member. The validated schema
    // has a fixed member count. Only count keys outside escaped JSON string contents.
    const tokens = text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g);
    const keyCount = root.length + expected.length * 2 + look.length + (hasPose?expression.length:0);
    let members = 0;
    for (const match of tokens) if (match[1]) members++;
    if (members !== keyCount) throw Error('作品中有重复字段。');
    return {values, version:data.version, legacy, previous, neutralGaze:previous && !Object.hasOwn(data.appearance,'gazeX')};
  }

  function confirmOpen(name) {
    $('#incoming').textContent = name;
    dialog.returnValue = 'cancel';
    return new Promise(resolve => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'open'), {once:true});
      dialog.showModal();
    });
  }

  async function openFile() {
    const file = $('#file').files[0];
    if (!file) return;
    $('#file').value = '';
    $('#open').disabled = $('#multi').disabled = $('#photo').disabled = true;
    try {
      const {values, version, legacy, previous, neutralGaze} = await readValues(file);
      finishDrag();
      if (!same(current.values, current.work.initial) && !(await confirmOpen(file.name))) return;
      selectScope('look');
      replace(makeWork(file.name, values));
      notify(legacy ? '已打开旧作品。新增形态已归零，外观采用默认值。'
        : neutralGaze ? '已恢复 121 项。新增形态与视线归零，其他新增项采用默认值。'
        : previous ? '已恢复 123 项。新增形态归零，新增皮肤与表情采用默认值。'
        : version===3 ? '已恢复 128 项。新增形态已归零。'
        : '作品已打开。点「撤销」可返回上一份作品。');
    } catch (error) {
      notify(error.message + ' 当前作品保持不变。');
    } finally {
      $('#open').disabled = $('#multi').disabled = $('#photo').disabled = false;
    }
  }

  function markView(name) {
    for (const button of views) button.setAttribute('aria-pressed', button.dataset.view === name);
  }

  // Preview uses the live renderer but never enters document history.
  function beginPhoto() {
    finishDrag();
    compare(false);
    const source = current;
    const saved = viewer.saveView();
    const angle = $('.views [aria-pressed=true]')?.dataset.view;
    let pending;
    return {
      values:shape.map(f => source.values[f.id]),
      look:{...appearanceOf(source.values),...relaxed},
      hairOptions:byId.get('hairStyle').options,
      fieldName:id=>byId.get(id)?.name,
      align:pose=>viewer.alignPhoto(pose),
      alignView:pose=>viewer.alignView(pose),
      preview(results,patch={}) {
        if (!Array.isArray(results) || results.length !== shape.length) throw Error();
        const values = {...source.values};
        shape.forEach((f,i) => {
          const n = results[i];
          if (!Number.isFinite(n) || n < f.min || n > f.max) throw Error();
          values[f.id] = Number(n.toFixed(f.precision));
          if (!valid(f, values[f.id])) throw Error();
        });
        for (const [id,value] of Object.entries(patch)) {
          const f=byId.get(id);
          if (f?.mode!=='look' || keepForLook.has(id) || !valid(f,value)) throw Error();
          values[id] = f.type==='color'?value.toLowerCase():value;
        }
        for (const [preset,color] of linkedColors) {
          const option = byId.get(preset).options.find(o=>o.value===values[preset]);
          if (option.color && values[preset]!=='custom' && option.color.toLowerCase()!==values[color]) throw Error();
        }
        // Calibration and overlay use the resting face. The document keeps
        // all four older actions and all new keys through accept or cancel.
        render({...values,...resting,...relaxed});
        pending = values;
      },
      revert() {
        pending = null;
        render(current.values);
        saved();
        markView(angle);
      },
      accept() {
        if (!pending || source !== current || !$('#loading').hidden) throw Error();
        viewer.setView('front');
        markView('front');
        selectScope('look');
        if (same(pending, source.values)) {
          display();
          return notify('预览与当前作品一致。可在「精调」继续修改。');
        }
        replace({work:source.work, values:pending});
        setMode('basic');
        notify('已采用预览。可一步撤销，或在「精调」继续改脸型。预设默认仅用外观。');
      }
    };
  }

  async function refine() {
    finishDrag();
    compare(false);
    $('#refine').disabled = $('#multi').disabled = $('#photo').disabled = $('#open').disabled = true;
    try {
      if (!viewer.snapshot || !window.FMBlenderExport) throw Error();
      notify('正在准备三维模型与材质…');
      await window.FMBlenderExport.download(viewer.snapshot());
      $('#message').textContent = '';
      $('#export-help').showModal();
    } catch {
      notify('精修导出失败。请检查精修组件与三维预览，当前作品保持不变。');
    } finally {
      $('#refine').disabled = $('#multi').disabled = $('#photo').disabled = $('#open').disabled = false;
    }
  }

  function bindActions() {
    for (const tab of modes) tab.onclick = () => setMode(tab.dataset.mode);
    $('#search').oninput = refresh;
    $('#count').onclick = () => { onlyChanged = !onlyChanged; refresh(); };
    $('#undo').onclick = () => step(history, future);
    $('#redo').onclick = () => step(future, history);
    $('#reset').onclick = () => {
      finishDrag();
      replace({work:current.work, values:defaults});
      notify('已恢复初始形态、外观和表情，可以撤销。');
    };
    const hold = $('#compare');
    hold.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary) return;
      hold.setPointerCapture(event.pointerId);
      compare(true);
    };
    hold.onkeydown = event => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        compare(true);
      }
    };
    hold.onkeyup = event => {
      if (event.key === ' ' || event.key === 'Enter') compare(false);
    };
    hold.onlostpointercapture = hold.onblur = () => compare(false);
    for (const type of ['pointerup','pointercancel','blur']) {
      window.addEventListener(type, () => { finishDrag(); compare(false); });
    }
    document.addEventListener('visibilitychange', () => { if (document.hidden) compare(false); });
    for (const button of views) {
      button.disabled = false;
      button.onclick = () => {
        viewer.setView(button.dataset.view);
        markView(button.dataset.view);
      };
    }
    canvas.addEventListener('pointermove', event => { if (event.buttons) markView(null); });
    canvas.addEventListener('wheel', () => markView(null));
    canvas.addEventListener('webglcontextlost', () => {
      $('#loading').textContent = '三维预览暂时中断。请先另存作品，再刷新页面。';
      $('#loading').hidden = false;
    });
    canvas.addEventListener('webglcontextrestored', () => { $('#loading').hidden = true; });
    $('#open').disabled = $('#save').disabled = false;
    $('#open').onclick = () => $('#file').click();
    $('#file').onchange = openFile;
    $('#save').onclick = download;
    $('#refine').disabled = $('#multi').disabled = $('#photo').disabled = false;
    $('#multi').onclick = () => {
      if ($('dialog[open]')) return;
      if (!window.FMMultiViewUI?.ready()) return notify('多角度组件未就绪，请检查工作台文件。仍可使用单张照片建模。');
      window.FMMultiViewUI.open(beginPhoto());
    };
    $('#refine').onclick = refine;
    $('#export-help button').onclick = () => $('#export-help').close();
    $('#photo').onclick = () => {
      if (!window.FMPhotoUI || !window.FMPhotoFit?.landmarks) return notify('请检查照片建模组件是否齐全。');
      $('#photo-file').click();
    };
    $('#photo-file').onchange = () => {
      const file = $('#photo-file').files[0];
      $('#photo-file').value = '';
      if (!file || $('dialog[open]')) return;
      window.FMPhotoUI.open(file, beginPhoto());
    };
    window.addEventListener('keydown', event => {
      if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      if ($('dialog[open]')) {
        if (['s','o','z','y'].includes(event.key.toLowerCase())) event.preventDefault();
        return;
      }
      const id = {z:event.shiftKey ? 'redo' : 'undo', y:'redo', s:'save', o:'open', f:'search'}[event.key.toLowerCase()];
      if (!id) return;
      if ((id === 'undo' || id === 'redo') && event.target.matches('input[type=text],input[type=search]')) return;
      event.preventDefault();
      if (event.target.matches('input[type=text]')) event.target.blur();
      if (id === 'search') {
        $('#search').focus();
        $('#search').select();
      } else if (!event.repeat || id === 'undo' || id === 'redo') $('#' + id).click();
    });
    window.addEventListener('beforeunload', event => {
      if (unsaved()) {
        event.preventDefault();
        event.returnValue = true;
      }
    });
  }

  try {
    if (!window.FaceMaker3D || !window.FMAnatomy || !window.FMGroom) {
      throw Error('请检查 studio 目录中的 viewer.js、anatomy.js 和 groom.js 是否齐全。');
    }
    viewer = window.FaceMaker3D.create(canvas);
    readSchema();
    controls = fields.map(buildControl);
    buildExpressions();
    buildPresets();
    setMode('basic');
    bindActions();
    $('#loading').hidden = true;
  } catch (error) {
    $('#loading').textContent = '无法启动三维预览。' + error.message;
    console.error(error);
  }
})();
