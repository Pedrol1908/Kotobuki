'use strict';
// eqCurves and eqFrequencies come from AudioEqualizerPreferences.swift at build time.
const graphicEQ = (() => {
  const names = {
    flat: '平直',
    acoustic: '原声',
    bassBoost: '低音增强',
    bassReduce: '低音减弱',
    classical: '古典',
    dance: '舞曲',
    electronic: '电子',
    hipHop: '嘻哈',
    jazz: '爵士',
    pop: '流行',
    rock: '摇滚',
    spokenWord: '播客与有声书',
    trebleBoost: '高音增强',
    trebleReduce: '高音减弱',
    vocal: '人声突出',
    custom: '自定义',
  };
  const limit = (n, max = 12) => (Number.isFinite(n) ? Math.min(max, Math.max(-12, n)) : 0);
  function restore(p, stored) {
    p.eqPreset = Object.hasOwn(names, stored?.eqPreset) ? stored.eqPreset : 'flat';
    const curve = eqCurves[p.eqPreset] || eqCurves.flat;
    const gains = stored?.eq;
    p.eq =
      Array.isArray(gains) && gains.length === eqFrequencies.length
        ? gains.map((v) => limit(v))
        : curve.slice(1);
    p.eqPreamp = limit(stored?.eqPreamp ?? curve[0], 6);
    if (stored && !Object.hasOwn(stored, 'eqEnabled')) {
      // Previous versions always ran the ten-band curve.
      p.eqEnabled = p.eq.some((gain) => gain !== 0);
      p.eqPreset = p.eqEnabled ? 'custom' : 'flat';
    } else p.eqEnabled = stored?.eqEnabled === true;
  }
  function select(p, name) {
    if (!Object.hasOwn(names, name)) return;
    p.eqPreset = name;
    if (name !== 'custom') {
      p.eqPreamp = eqCurves[name][0];
      p.eq = eqCurves[name].slice(1);
    }
  }
  function create(context, destination, p) {
    const input = context.createGain();
    let last = input;
    const bands = eqFrequencies.map((f) => {
      const node = context.createBiquadFilter();
      node.type = 'peaking';
      node.frequency.value = Math.min(f, context.sampleRate / 2);
      // AudioEqualizerProcessor specifies a bandwidth of 1.4 octaves.
      node.Q.value = 1 / (2 * Math.sinh(Math.LN2 * 0.7));
      last.connect(node);
      last = node;
      return node;
    });
    last.connect(destination);
    function update(state, instant = false) {
      const change = (param, value) => {
        if (instant) {
          param.value = value;
          return;
        }
        param.cancelScheduledValues(context.currentTime);
        param.setTargetAtTime(value, context.currentTime, 0.015);
      };
      change(input.gain, state.eqEnabled ? 10 ** (limit(state.eqPreamp, 6) / 20) : 1);
      bands.forEach((node, i) => change(node.gain, state.eqEnabled ? limit(state.eq[i]) : 0));
    }
    update(p, true);
    return { input, bands, update };
  }
  const db = (value) => value.toFixed(1) + ' dB';
  function panel() {
    const sliders = eqFrequencies
      .map((freq, i) => {
        const label = freq >= 1000 ? freq / 1000 + ' kHz' : Math.floor(freq) + ' Hz';
        const value = prefs.eq[i];
        return (
          '<label><input type="range" data-eq="' +
          i +
          '" aria-label="' +
          label +
          ' 频段" aria-valuetext="' +
          db(value) +
          '" min="-12" max="12" step="0.1" value="' +
          value +
          '" title="' +
          db(value) +
          '"><small>' +
          label +
          '</small></label>'
        );
      })
      .join('');
    return (
      '<section class="equalizer"><h3>均衡器</h3>' +
      toggleSetting('eqEnabled', '图形均衡器') +
      selectSetting('eqPreset', '预设', names) +
      '<label class="setting"><span>前置放大</span><input data-pref="eqPreamp" type="range" min="-12" max="6" step="0.1" value="' +
      prefs.eqPreamp +
      '"><output>' +
      db(prefs.eqPreamp) +
      '</output></label>' +
      '<div id="eq">' +
      sliders +
      '</div></section>'
    );
  }
  function change(el) {
    const panel = el.closest('.equalizer');
    const { pref, eq } = el.dataset;
    if (eq != null) {
      const index = Number(eq);
      if (!Number.isInteger(index) || index < 0 || index >= eqFrequencies.length) return;
      prefs.eq[index] = limit(Number(el.value));
      prefs.eqPreset = 'custom';
    } else if (pref === 'eqEnabled') prefs.eqEnabled = el.checked;
    else if (pref === 'eqPreset') select(prefs, el.value);
    else if (pref === 'eqPreamp') {
      prefs.eqPreamp = limit(Number(el.value), 6);
      prefs.eqPreset = 'custom';
    } else return;
    $('[data-pref=eqPreset]', panel).value = prefs.eqPreset;
    const preamp = $('[data-pref=eqPreamp]', panel);
    preamp.value = prefs.eqPreamp;
    preamp.nextElementSibling.textContent = db(prefs.eqPreamp);
    for (const control of $$('[data-eq]', panel)) {
      const value = prefs.eq[+control.dataset.eq];
      control.value = value;
      control.title = db(value);
      control.setAttribute('aria-valuetext', control.title);
    }
    equalizerGraph?.update(prefs);
    persist();
  }
  return { names, restore, select, create, panel, change };
})();
