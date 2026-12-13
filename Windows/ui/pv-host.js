'use strict';

// Only the checksum-pinned, sandboxed viewer can announce templates. Keep
// transport, track identifiers and all privileged API calls in this document.
const textPV = (() => {
  const viewer = $('#pvFrame'),
    surface = $('#pvSurface');
  let library = [],
    expected = false,
    loadTimer,
    pending,
    last = -Infinity,
    active = false;
  let sequence = 0,
    drawing = 0,
    pendingFrame = null,
    drawStart = 0,
    late = 0,
    pixelRatio = 0;
  const samples = new Map();
  const enabled = () => prefs.pvEngine === 'auto' && !!library[prefs.pv];
  function visible() {
    return (
      immersiveOpen &&
      sideMode === 'lyrics' &&
      prefs.style === 'pv' &&
      !isMini() &&
      !!lyrics.length &&
      !lyrics[0].plain &&
      enabled()
    );
  }
  function display(on) {
    if (active === on) return;
    active = on;
    viewer.hidden = !on;
    document.body.classList.toggle('pvReady', on);
    if (!on) {
      pendingFrame = null;
      late = pixelRatio = 0;
    }
    last = -Infinity;
  }
  function hide() {
    if (active && !visible()) display(false);
  }
  function load(available) {
    expected = available;
    if (!available) return Promise.resolve(false);
    if (pending) return pending.promise;
    let resolve;
    const promise = new Promise((r) => {
      resolve = r;
    });
    pending = { resolve, promise };
    loadTimer = setTimeout(() => fail('加载超时'), 5000);
    viewer.src = 'pv-viewer';
    return promise;
  }
  function finish(result) {
    clearTimeout(loadTimer);
    pending?.resolve(result);
    pending = null;
  }
  function fail(reason) {
    finish(false);
    library = [];
    display(false);
    drawing = 0;
    viewer.removeAttribute('src');
    redrawLines();
    if (isTest) runtimeErrors.push('PV ' + reason);
    toast('文字 PV 组件无法运行，已切换为基础动效');
    refreshPVSettings();
  }
  function send(state) {
    // Don't accumulate stale frames on high-refresh displays or slow GPUs.
    if (drawing) {
      pendingFrame = state;
      return;
    }
    // Cap pixel density only after repeated late replies. Preserve the logical
    // layout and the audio clock, restoring full resolution when paused.
    const full = !pixelRatio || audio.paused || motion.reduce.matches;
    if (!full) state = { ...state, pixelRatio };
    drawStart = performance.now();
    drawing = ++sequence;
    viewer.contentWindow.postMessage({ type: 'render', state, serial: drawing }, '*');
  }
  addEventListener('message', (event) => {
    if (event.source !== viewer.contentWindow || event.origin !== 'null') return;
    const msg = event.data;
    if (msg?.type === 'templates' && pending) {
      if (
        !Array.isArray(msg.library) ||
        msg.library.length !== 18 ||
        !msg.library.every(
          (t) => typeof t.title === 'string' && [30, 60].includes(t.fps) && t.speed > 0 && t.speed <= 4,
        )
      ) {
        fail('模板不匹配');
        return;
      }
      library = msg.library;
      if (!library[prefs.pv]) prefs.pv = 0;
      if (!prefs.pvCustomized && enabled()) prefs.pvSpeed = library[prefs.pv].speed;
      finish(true);
      applyTheme();
      redrawLines();
      refreshPVSettings();
    } else if (msg?.type === 'painted' && drawing === msg.serial) {
      const elapsed = performance.now() - drawStart;
      if (active && !audio.paused && !motion.reduce.matches) {
        const budget = 1000 / (library[prefs.pv]?.fps || 30);
        if (elapsed > budget * 1.7) late = Math.max(0, late) + 1;
        else if (elapsed < budget * 0.65) late = Math.min(0, late) - 1;
        else late = 0;
        if (late >= 2 || elapsed > budget * 3.5) {
          pixelRatio = Math.max(
            0.8,
            (pixelRatio || devicePixelRatio) * (elapsed > budget * 3.5 ? 0.64 : 0.78),
          );
          late = 0;
        } else if (pixelRatio && late <= -90) {
          pixelRatio = pixelRatio * 1.2 < devicePixelRatio ? pixelRatio * 1.2 : 0;
          late = 0;
        }
      } else late = pixelRatio = 0;
      drawing = 0;
      const state = pendingFrame;
      pendingFrame = null;
      if (active && state) send(state);
    } else if (msg?.type === 'sample' && isTest) {
      samples.get(msg.probe)?.(msg);
    } else if (msg?.type === 'viewerError' && (pending || library.length)) fail(msg.reason);
  });
  function snapshot(pos, index) {
    const i = Math.max(0, index),
      line = lyrics[i],
      start = line.at / 1000;
    const duration = Math.max(0.12, (lyrics[i + 1] ? lyrics[i + 1].at - line.at : line.len || 3000) / 1000);
    const settled = motion.reduce.matches || prefs.pvSpeed === 0;
    return {
      style: prefs.pv,
      text: line.text,
      timing: line.timed ? 'yrc' : 'lrc',
      occurrence: line.occurrence || 0,
      previous: lyrics[i - 1]?.text || '',
      time: settled ? start + Math.min(duration * 0.58, 1.4) : Math.max(0, pos / 1000),
      start,
      speed: prefs.pvSpeed || library[prefs.pv].speed,
      power: prefs.pvPower,
    };
  }
  function sync(pos, index, force) {
    const on = visible();
    const changed = on !== active;
    display(on);
    if (!on) return;
    const now = performance.now(),
      interval = 1000 / library[prefs.pv].fps;
    if (
      !changed &&
      !force &&
      (audio.paused ||
        document.hidden ||
        motion.reduce.matches ||
        !prefs.pvSpeed ||
        now - last < interval - 1)
    )
      return;
    last = changed || force || now - last > interval * 2 ? now : last + interval;
    const state = snapshot(pos, index);
    if (changed || force) {
      const translation = prefs.translate && lyrics[Math.max(0, index)].translation;
      surface.setAttribute(
        'aria-label',
        [state.text, translation, library[prefs.pv].title].filter(Boolean).join(' · '),
      );
    }
    send(state);
  }
  motion.reduce.addEventListener('change', () => {
    if (active) syncLyrics(true);
  });
  function probe(state) {
    return new Promise((resolve, reject) => {
      if (!isTest || !active) return reject(Error('文字 PV 未就绪'));
      const probe = ++sequence;
      const timeout = setTimeout(() => {
        samples.delete(probe);
        reject(Error('渲染超时'));
      }, 2000);
      samples.set(probe, (result) => {
        clearTimeout(timeout);
        samples.delete(probe);
        resolve(result);
      });
      viewer.contentWindow.postMessage({ type: 'render', state, probe }, '*');
    });
  }
  return {
    load,
    sync,
    hide,
    enabled,
    visible,
    get library() {
      return library;
    },
    get scaled() {
      return active && pixelRatio > 0;
    },
    get active() {
      return active;
    },
    get expected() {
      return expected;
    },
    get serial() {
      return sequence;
    },
    ...(isTest
      ? {
          probe,
          snapshot,
        }
      : {}),
  };
})();
