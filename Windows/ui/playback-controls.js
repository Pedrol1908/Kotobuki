'use strict';
// DesktopPlaybackVolumeController keeps the two mute/restore levels separate.
// Serialize endpoint writes so rapid slider input cannot arrive out of order.
function makeVolumeController(endpoint = async (value) => rpc('volume', { value })) {
  let system,
    lastSystem = 0.8,
    lastIndependent = 0.8,
    reading = false,
    writing = false,
    queued,
    revision = 0;
  const independent = () => prefs.volumeMode === 'independent';
  const gain = () => (independent() ? prefs.volume : 1);
  const value = () => (independent() ? prefs.volume : system);
  function draw() {
    const n = value();
    for (const el of $$('.volumeBar input')) {
      el.disabled = n == null;
      el.value = (n ?? 0) * 100;
      paintSlider(el);
      const mute = $('[data-a=mute]', el.parentElement);
      mute.disabled = n == null;
      mute.innerHTML = icon(n ? 'vol' : 'mute');
    }
    const setting = $('#sysvol');
    if (setting && system != null && setting !== document.activeElement) setting.value = system * 100;
  }
  function applyGain() {
    if (!output) return;
    const t = ctx.currentTime;
    const param = output.gain;
    if (audio.paused) {
      // With no connected deck a Web Audio render quantum may never run.
      // Commit a muted level before starting the next deck.
      param.cancelScheduledValues(0);
      param.value = gain();
    } else {
      param.cancelAndHoldAtTime(t);
      param.setTargetAtTime(gain(), t, 0.012);
    }
  }
  function updateSystem(n) {
    if (!Number.isFinite(n)) return;
    system = Math.max(0, Math.min(n, 1));
    if (system > 0.001) lastSystem = system;
    draw();
  }
  async function refresh() {
    if (reading || writing || prefs.volumeMode !== 'system') return;
    const ticket = revision;
    reading = true;
    try {
      const found = await endpoint();
      if (revision === ticket && found !== system) updateSystem(found);
    } catch {
      if (revision === ticket) {
        system = undefined;
        draw();
      }
    } finally {
      reading = false;
    }
  }
  async function setSystem(n) {
    revision++;
    updateSystem(n);
    queued = system;
    if (writing) return;
    writing = true;
    try {
      while (queued != null) {
        const next = queued;
        queued = undefined;
        const result = await endpoint(next);
        if (queued == null) updateSystem(result);
      }
    } catch (e) {
      queued = undefined;
      system = undefined;
      draw();
      problem(e);
    } finally {
      writing = false;
    }
  }
  function set(n) {
    if (prefs.volumeMode === 'hidden' || !Number.isFinite(n)) return;
    n = Math.max(0, Math.min(1, n));
    if (!independent()) return setSystem(n);
    if (prefs.volume > 0.001) lastIndependent = prefs.volume;
    prefs.volume = n;
    if (n > 0.001) lastIndependent = n;
    applyGain();
    draw();
    persist();
  }
  function mute() {
    if (value() == null) return;
    return set(value() > 0.001 ? 0 : Math.max(0.08, independent() ? lastIndependent : lastSystem));
  }
  function apply() {
    applyGain();
    renderBar();
    draw();
    return refresh();
  }
  return { value, gain, set, mute, draw, apply, refresh, setSystem };
}
const playbackVolume = makeVolumeController();

// Web Audio exposes speaker layouts through the endpoint. Never synthesize
// surround channels or change Windows' global spatial processing preference.
function configureOutput(destination = ctx?.destination, mode = prefs.spatialMode) {
  if (!destination) return;
  const available = destination.maxChannelCount;
  if (!available) return;
  const channels = mode === 'disabled' ? Math.min(available, 2) : Math.min(available, 8);
  try {
    if (destination.channelCount !== channels) destination.channelCount = channels;
    const interpretation = mode === 'multichannelOnly' && channels > 2 ? 'discrete' : 'speakers';
    if (destination.channelInterpretation !== interpretation)
      destination.channelInterpretation = interpretation;
  } catch {
    // A driver may expose a fixed configuration even with a channel count.
    return destination.channelCount;
  }
  return channels;
}

const sleepTimer = (() => {
  const choices = [15, 30, 45, 60, 120];
  let deadline = 0,
    timer;
  function cancel() {
    clearTimeout(timer);
    deadline = 0;
  }
  async function check() {
    if (!deadline) return;
    const remaining = deadline - Date.now();
    clearTimeout(timer);
    if (remaining > 0) {
      timer = setTimeout(check, Math.min(remaining, 60000));
      return;
    }
    cancel();
    await toggle(false);
    await persist(true);
    if (dialog.open && $('.timerChoices', dialog)) dialog.close();
  }
  function start(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    cancel();
    deadline = Date.now() + seconds * 1000;
    check();
  }
  function show() {
    const stop = deadline
      ? new Date(deadline).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
      : '';
    modal(
      '定时关闭',
      '<section class="timerChoices">' +
        (stop ? '<small>将在 ' + esc(stop) + ' 停止播放</small>' : '') +
        choices.map((n) => pill('timerStart', n < 60 ? n + ' 分钟' : n / 60 + ' 小时', n)).join('') +
        (stop ? pill('timerCancel', '取消定时关闭') : '') +
        '</section>',
    );
  }
  actions.sleepTimer = show;
  actions.timerStart = (n) => {
    if (!choices.includes(+n)) return;
    start(+n * 60);
    dialog.close();
  };
  actions.timerCancel = () => {
    cancel();
    dialog.close();
  };
  document.addEventListener('visibilitychange', check);
  return {
    start,
    check,
    cancel,
    get deadline() {
      return deadline;
    },
  };
})();
