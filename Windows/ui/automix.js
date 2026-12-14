'use strict';
// Own at most one standby deck. The primary is published only at 50%.
// Use media positions, not elapsed timers, so pause and buffering freeze the fade.
const autoMix = (() => {
  let job,
    running,
    timer,
    diagnostic,
    requestAnalysis = false,
    status = '';
  function connect(a, gain) {
    const chain = ctx.createMediaElementSource(a);
    let node = chain;
    const bands = [120, 1500, 7000].map((f) => {
      const band = ctx.createBiquadFilter();
      band.type = 'peaking';
      band.frequency.value = f;
      band.Q.value = 1 / (2 * Math.sinh(Math.LN2 * 0.7));
      node.connect(band);
      node = band;
      return band;
    });
    const level = ctx.createGain();
    level.gain.value = gain;
    node.connect(level).connect(equalizerGraph.input);
    a.deck = { chain, bands, level };
    a.preservesPitch = true;
    a.playbackRate = prefs.speed;
  }
  function apply(a, volume, rate, bands) {
    if (!a.deck) return;
    const change = (param, value) => {
      param.cancelScheduledValues(ctx.currentTime);
      param.setTargetAtTime(value, ctx.currentTime, 0.005);
    };
    change(a.deck.level.gain, volume);
    a.deck.bands.forEach((b, i) => change(b.gain, bands[i]));
    const speed = prefs.speed * rate;
    if (Math.abs(speed - a.playbackRate) > 0.00001) a.playbackRate = speed;
  }
  function reset(a) {
    apply(a, 1, 1, [0, 0, 0]);
  }
  function stopTimer() {
    clearInterval(timer);
    timer = null;
  }
  function cancel() {
    const standby = running ? (running.old === audio ? running.next : running.old) : job?.next;
    job?.controller.abort();
    job = null;
    running = null;
    stopTimer();
    if (standby && standby !== audio) clean(standby);
    if (audio.deck) reset(audio);
    if (diagnostic?.song !== nowTrack()) diagnostic = null;
    status = '';
  }
  function other() {
    return running && (audio === running.old ? running.next : running.old);
  }
  function pause() {
    other()?.pause();
  }
  async function resume() {
    const a = other();
    if (a && !a.ended)
      try {
        await a.play();
      } catch {
        if (other() === a) cancel();
      }
  }
  function handoff(r) {
    if (r.handed) return;
    r.index = (current + 1) % queue.length;
    if (queue[r.index] !== r.track) {
      cancel();
      return;
    }
    r.handed = true;
    activateDeck(r.next, r.src, r.track, r.index);
    diagnostic = { song: r.track, result: beatNet.lookup(r.track, r.src) };
    requestAnalysis = false;
  }
  function finish(r) {
    handoff(r);
    if (r !== running) return;
    stopTimer();
    running = null;
    job = null;
    clean(r.old);
    reset(r.next);
    status = '';
  }
  function ended(a) {
    if (!running) return false;
    if (a === running.old) {
      finish(running);
      return true;
    }
    if (a === running.next) {
      cancel();
      return a !== audio;
    }
    return false;
  }
  function envelope() {
    const r = running;
    if (!r || audio.paused || r.starting) return;
    if (!r.handed && following() !== r.track) {
      cancel();
      return;
    }
    const { old, next, plan } = r;
    if (next.error || next.ended) {
      cancel();
      return;
    }
    if (old.ended) {
      finish(r);
      return;
    }
    const po = mixPlan.progress(old.currentTime - r.x, plan.seconds, 1, plan.outRate);
    const pi = mixPlan.progress(next.currentTime - r.y, plan.seconds, plan.inRate, 1);
    const p = (r.progress = Math.max(r.progress, Math.min(po, pi)));
    const [ga, gb] = mixPlan.gains(p, plan.curve),
      [ea, eb] = mixPlan.adjustments(p),
      s = mixPlan.smooth(p);
    apply(old, ga, 1 + (plan.outRate - 1) * s, ea);
    apply(next, gb, plan.inRate + (1 - plan.inRate) * s, eb);
    if (p >= 0.5) handoff(r);
    if (p >= 1 && r === running) finish(r);
  }
  function start(j) {
    const { next, plan } = j;
    const r = (running = {
      old: audio,
      next,
      src: j.src,
      plan,
      track: j.track,
      index: (current + 1) % queue.length,
      x: audio.currentTime,
      y: next.currentTime,
      starting: true,
      progress: 0,
      handed: false,
    });
    apply(next, 0, plan.inRate, mixPlan.adjustments(0)[1]);
    next
      .play()
      .then(() => {
        if (r === running) {
          r.starting = false;
          envelope();
        }
      })
      .catch((e) => {
        if (r === running && !(e.name === 'AbortError' && audio.paused)) {
          cancel();
          status = '预载播放失败，将顺序播放';
        } else if (r === running) r.starting = false;
      });
  }
  function following() {
    return prefs.mix !== 'off' &&
      prefs.loop !== 2 &&
      queue.length > 1 &&
      (current + 1 < queue.length || prefs.loop === 1)
      ? queue[(current + 1) % queue.length]
      : null;
  }
  function check() {
    if (running) {
      envelope();
      return;
    }
    if (!job?.plan || audio.paused || buffering) return;
    const j = job;
    if (j.outgoing !== audio || j.track !== following()) {
      cancel();
      return;
    }
    const left = audio.duration - audio.currentTime;
    if (!j.next && left <= Math.max(audio.duration - j.plan.start + 12, prefs.mixPreload)) {
      const next = (j.next = new Audio());
      next.preload = 'auto';
      next.onerror = () => {
        if (job !== j || running?.handed) return;
        if (running) cancel();
        else {
          j.plan = null;
          clean(next);
          j.next = null;
          stopTimer();
        }
        status = '预载失败，将顺序播放';
      };
      connect(next, 0);
      next.src = j.src.url;
      if (j.plan.at > 0) next.currentTime = j.plan.at;
    }
    if (!j.next) return;
    if (timer && audio.currentTime < j.plan.start - 1) stopTimer();
    if (!timer && audio.currentTime >= j.plan.start - 1) timer = setInterval(check, 20);
    if (audio.currentTime >= j.plan.start && left > 0 && j.next.readyState >= 3 && !j.next.seeking) start(j);
  }
  function allowed(src) {
    return !src?.trial && (prefs.mixStream || !src.url.startsWith('stream?'));
  }
  async function prepare(j) {
    const signal = j.controller.signal;
    const currentSource = activeSource;
    let a = beatNet.lookup(j.song, currentSource),
      b;
    const smart = j.track && prefs.mix === 'smart';
    const needCurrent = (prefs.beat || requestAnalysis || smart) && allowed(currentSource);
    if (needCurrent && !a) {
      diagnostic = { song: j.song };
      try {
        a = await beatNet.analyze(j.song, currentSource, signal, (i, n) => {
          status = '正在分析当前歌曲 ' + i + ' / ' + n;
        });
      } catch (e) {
        if (signal.aborted) return;
        diagnostic.error = e.message;
        status = e.message;
      }
    }
    if (signal.aborted) return;
    if (a) {
      diagnostic = { song: j.song, result: a };
      status = '分析完成';
    }
    if (!j.track) return;
    j.src = await resolveTrack(j.track);
    signal.throwIfAborted();
    if (j.src.trial || currentSource.trial) {
      status = '试听片段将顺序播放';
      return;
    }
    if (smart && a && allowed(currentSource) && allowed(j.src)) {
      try {
        b = await beatNet.analyze(j.track, j.src, signal, (i, n) => {
          status = '正在分析下一首 ' + i + ' / ' + n;
        });
      } catch (e) {
        if (signal.aborted) return;
        status = e.message;
      }
    }
    signal.throwIfAborted();
    j.plan = mixPlan.make(prefs, j.outgoing.duration, b?.duration || dur(j.track), a, b);
    status =
      { smart: '智能过渡已就绪', fixed: '固定淡化已就绪', fallback: '采用备用淡化' }[j.plan?.kind] ||
      '顺序播放';
    check();
  }
  function tick() {
    if (running || !audio.src || audio.paused || buffering || !Number.isFinite(audio.duration) || !nowTrack())
      return;
    let track = following();
    if (prefs.mix === 'fixed' && audio.duration - audio.currentTime > prefs.mixPreload) track = null;
    if (job && (job.outgoing !== audio || job.track !== track || job.song !== nowTrack())) cancel();
    if (job) {
      check();
      return;
    }
    if (!track && !prefs.beat && !requestAnalysis) return;
    const j = (job = { controller: new AbortController(), outgoing: audio, song: nowTrack(), track });
    prepare(j).catch((e) => {
      if (job === j) status = e.message;
    });
  }
  function primaryChanged() {
    if (running) return;
    diagnostic = null;
    requestAnalysis = false;
    status = '';
  }
  function change() {
    cancel();
    tick();
  }
  function queueChanged() {
    // Removing history must not cut off a crossfade between two retained songs.
    if (running?.handed || (running && running.track === following())) return;
    if (running || (job && job.track !== following())) cancel();
    tick();
  }
  function analyze() {
    if (running) return;
    cancel();
    beatNet.clear();
    diagnostic = null;
    requestAnalysis = true;
    if (!audio.src || !nowTrack()) status = '请先播放歌曲';
    else if (!allowed(activeSource)) status = activeSource.trial ? '试听片段不分析' : '已关闭流媒体分析';
    else if (audio.paused) {
      const j = (job = { controller: new AbortController(), outgoing: audio, song: nowTrack(), track: null });
      prepare(j).catch((e) => {
        if (job === j) status = e.message;
      });
    } else tick();
  }
  return {
    connect,
    ended,
    tick,
    pause,
    resume,
    cancel,
    change,
    queueChanged,
    primaryChanged,
    analyze,
    get analysis() {
      return diagnostic?.song === nowTrack() ? diagnostic?.result : null;
    },
    get plan() {
      return job?.plan;
    },
    get active() {
      return running;
    },
    get status() {
      return status || diagnostic?.error || '等待分析';
    },
  };
})();
