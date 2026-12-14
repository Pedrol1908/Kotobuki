'use strict';
let audio = new Audio(),
  ctx,
  equalizerGraph,
  output,
  tokenPlay = 0,
  resumeAt = 0,
  playTime = 0,
  lastTick = 0,
  activeSource,
  loadedId,
  reported,
  lyrics = [],
  lyricRequest = 0,
  lyricsLoading = false,
  lineIndex = -1,
  manualUntil = 0,
  dragging = false,
  originalQueue = null,
  sideMode = '',
  immersiveOpen = false,
  skipAfter = 0;
let channel = new BroadcastChannel('Kotobuki'),
  frame,
  buffering = false;
const nowTrack = () => queue[current],
  isOnline = (t) => typeof t?.id === 'number' && !t.program;
function audioGraph() {
  if (ctx) return;
  ctx = new AudioContext();
  let dest = ctx.destination;
  configureOutput(dest);
  output = ctx.createGain();
  output.connect(dest);
  output.gain.value = playbackVolume.gain();
  equalizerGraph = graphicEQ.create(ctx, output, prefs);
}
let miniMode = '',
  pendingCredit = null,
  openAfterMini = false;
const isMini = () => document.body.classList.contains('compact');
function miniSize(adjust = false) {
  const mode = adjust ? 'compact' : 'mini';
  const size = prefs.miniLarge ? '-large' : '';
  const panel = adjust && miniMode ? '-panel' : '';
  web(mode + size + panel + (motion.reduce.matches ? '-instant' : ''));
}
function renderMiniPanel() {
  const host = $('#miniPanel');
  const visible = isMini() && !!miniMode;
  host.hidden = !visible;
  if (!visible) {
    host.replaceChildren();
    return;
  }
  if (miniMode === 'queue') {
    host.innerHTML = queueHTML();
    positionQueue(host);
  } else if (!$('.lyricsBody', host)) {
    host.innerHTML = '<div class="lyricsBody"></div>';
    redrawLines();
  }
}
function miniTogglePanel(name) {
  miniMode = miniMode === name ? '' : name;
  manualUntil = 0;
  renderMiniPanel();
  barState();
  miniSize(true);
}
function miniToolbar(active) {
  const close = $('#traffic [data-v=close]'),
    zoom = $('#traffic [data-v=zoom]');
  close.title = active ? '返回主窗口' : '关闭';
  zoom.title = active ? (prefs.miniLarge ? '隐藏大封面' : '显示大封面') : '最大化或还原';
  for (const button of [close, zoom]) button.setAttribute('aria-label', button.title);
  document.body.classList.toggle('miniLarge', active && prefs.miniLarge);
  const now = $('footer .now');
  now.title = active ? zoom.title : '沉浸式播放器';
  now.dataset.a = active ? 'miniArt' : 'full';
}
actions.miniArt = () => {
  if (!isMini()) return;
  prefs.miniLarge = !prefs.miniLarge;
  miniToolbar(true);
  miniTogglePanel('');
  persist();
};
actions.miniMenu = (_, b) =>
  showPop(
    b,
    pill('miniArt', prefs.miniLarge ? '隐藏大封面' : '显示大封面') +
      pill('mini', '返回主窗口') +
      pill('full', '打开完整播放器') +
      pill('floating', '桌面歌词'),
  );
function initPlayer() {
  playbackVolume.refresh();
  window.addEventListener('focus', () => playbackVolume.refresh());
  setInterval(() => {
    if (!document.hidden) playbackVolume.refresh();
  }, 1500);
  setInterval(() => {
    if (immersiveOpen && !document.hidden)
      rpc('lowPower')
        .then(backdrop.setLowPower)
        .catch(() => {});
  }, 30000);
  window.chrome?.webview?.addEventListener('message', async ({ data }) => {
    if (data === 'mini-adjust') {
      document.body.classList.add('resizing');
      return;
    }
    if (data === 'mini-enter' || data === 'mini-exit') {
      miniMode = '';
      pop.hidden = true;
      document.body.classList.toggle('compact', data === 'mini-enter');
      lyricStage.hide();
      miniToolbar(isMini());
      renderMiniPanel();
      barState();
      document.body.classList.add('resizing');
      return;
    }
    if (data === 'mini-settled') {
      document.body.classList.remove('resizing');
      const compact = document.body.classList.contains('compact');
      motion.animate(
        compact ? $('footer') : immersiveOpen ? $('#immersive') : $('#shell'),
        'mini',
        [
          { opacity: 0.56, scale: 0.975 },
          { opacity: 1, scale: 1 },
        ],
        160,
        'ease-out',
      );
      if (!compact && pendingCredit) {
        const target = pendingCredit;
        pendingCredit = null;
        go('detail', target).catch(problem);
      } else if (!compact && openAfterMini) {
        openAfterMini = false;
        full(true);
      }
      if (!compact) window.dispatchEvent(new Event('resize'));
      else {
        for (const box of $$('#miniPanel .lines')) box.focusIndex = undefined;
        syncLyrics(true);
      }
      return;
    }
    if (data !== 'shutdown') return;
    lyricNotices.clear();
    try {
      await Promise.allSettled([persist(true), reportEnd(), localMusic.flush()]);
    } finally {
      web('exit');
    }
  });
  renderBar();
  if (nowTrack()) {
    renderArt();
    loadLyrics(nowTrack()).catch(() => {});
  }
  if (navigator.mediaSession) {
    const handlers = {
      play: () => toggle(true),
      pause: () => toggle(false),
      previoustrack: () => step(-1),
      nexttrack: () => step(1),
      seekto: (e) => seek(e.seekTime),
      seekforward: (e) => seek(audio.currentTime + (e.seekOffset || 10)),
      seekbackward: (e) => seek(audio.currentTime - (e.seekOffset || 10)),
    };
    for (let [k, fn] of Object.entries(handlers))
      try {
        navigator.mediaSession.setActionHandler(k, fn);
      } catch {}
  }
  navigator.mediaDevices?.addEventListener('devicechange', () => {
    playbackVolume.refresh();
    configureOutput();
    if (prefs.pauseDevice && !audio.paused) toggle(false);
  });
  channel.onmessage = (e) => {
    if (e.data === 'refresh') broadcast();
    if (e.data === 'showMain') {
      if (isMini()) actions.mini();
      web('show-main');
    }
    if (e.data === 'lock') {
      prefs.floatLocked = !prefs.floatLocked;
      const control = $('[data-pref=floatLocked]');
      if (control) control.checked = prefs.floatLocked;
      broadcast();
      persist();
    }
    if (['toggle', 'next', 'prev', 'rewind', 'forward'].includes(e.data)) dispatch(e.data);
  };
  setInterval(() => {
    if (!audio.paused) {
      updateTime();
      persist();
      if (!document.hidden) return;
      syncLyrics();
    }
  }, 3000);
  for (const event of ['focus', 'blur', 'visibilitychange'])
    window.addEventListener(event, () => lyricNotices.update());
  let lastTimePaint = 0,
    lastLyricsPaint = -Infinity;
  const animate = (time = 0) => {
    if (!audio.paused) {
      // Keep a little vsync headroom as in LyricsRefreshRate.timelineMinimumInterval.
      const hz = prefs.lyricHz;
      if (prefs.style !== 'apple' || hz === 120 || time - lastLyricsPaint >= (hz === 90 ? 900 : 850) / hz) {
        lastLyricsPaint = time;
        syncLyrics();
      }
      if (time - lastTimePaint >= 1000 / 60 - 1) {
        lastTimePaint = time;
        updateTime();
      }
      backdrop.frame(time);
    }
    frame = requestAnimationFrame(animate);
  };
  animate();
  let layout;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(layout);
    layout = requestAnimationFrame(() => {
      if (isMini() || document.body.classList.contains('resizing')) return;
      if (immersiveOpen) playerLayout();
      for (const box of $$('.lines')) box.focusIndex = undefined;
      syncLyrics(true);
      backdrop.resize();
    });
  });
}
// DesktopNowPlayingLayout uses the artwork's *unexpanded* frame as the
// baseline for lyrics and metadata. Playback scales only the painted cover.
function playerLayout() {
  const w = innerWidth,
    h = innerHeight;
  const step = Math.max(0, Math.min(1, (h - 600) / 168));
  const scale = Math.min(
    Math.max(h / 768, 1),
    Math.max(w / 1200, 1),
    w < 900 ? (0.45 * w) / (320 + step * 102) : Infinity,
  );
  const cover = (214 + step * 94) * scale;
  const y = 48 + (54 - Math.min(Math.max(600 - h, 0), 50) + step * 60) * scale;
  const px = (key, value) => $('#immersive').style.setProperty(key, value + 'px');
  px('--cover', cover);
  px('--column-width', (320 + step * 102) * scale);
  px('--cover-top', y);
  px('--metadata-gap', (70 + step * 10) * scale);
  px('--cover-center', y + cover / 2);
  $('#immersive').style.setProperty('--element-scale', scale);
}
function transport() {
  return `<div class="transport">${btn('shuffle', 'shuffle', '随机播放', '', prefs.shuffle ? 'on' : '')}${btn('prev', 'prev', '上一首')}${btn('toggle', audio.paused ? 'play' : 'pause', '播放 / 暂停', '', 'mainPlay')}${btn('next', 'next', '下一首')}${btn('repeat', 'repeat', ['顺序播放', '列表循环', '单曲循环'][prefs.loop], '', prefs.loop ? 'on repeat' + prefs.loop : '')}</div>`;
}
function seekBar(large) {
  return `<div class="seek"><time class="elapsed">0:00</time><input class="positionBar" type="range" id="${large ? 'largePosition' : 'position'}" min="0" max="10000" value="0" aria-label="播放进度"><time class="remaining">−${fmt(dur(nowTrack()))}</time></div>`;
}
function volumeBar(large) {
  if (prefs.volumeMode === 'hidden') return '';
  const n = playbackVolume.value();
  const title = prefs.volumeMode === 'system' ? '系统音量' : '播放器音量';
  return `<div class="volumeBar" title="${title}"><input type="range" id="${large ? 'largeVolume' : 'volume'}" value="${(n ?? 0) * 100}" aria-label="${title}">${btn('mute', n ? 'vol' : 'mute', '静音')}</div>`;
}
function inspectorButtons() {
  return (
    btn('lyrics', 'lyrics', '歌词', '', 'sideLyrics') + btn('queue', 'queue', '播放队列', '', 'sideQueue')
  );
}
function trackCredit(t) {
  return [artist(t), marked(album(t))].filter(Boolean).join(' — ');
}
function linkedCredit(t) {
  if (!isOnline(t) || t.provider) return esc(trackCredit(t));
  function textLink(item, kind, label) {
    const name = esc(label);
    if (!name || !Number.isSafeInteger(item?.id) || item.id <= 0) return name;
    return `<button type="button" class="musicCredit" data-a="musicCredit" data-v="${kind}/${item.id}">${name}</button>`;
  }
  const artists = people(t)
    .map((a) => textLink(a, 'artist', a.name || a.nickname || a))
    .filter(Boolean);
  return [artists.join(' / ') || esc(artist(t)), textLink(album(t), 'album', marked(album(t)))]
    .filter(Boolean)
    .join(' — ');
}
actions.musicCredit = (value) => {
  const match = /^(artist|album)\/([1-9]\d*)$/.exec(value);
  if (!match || !Number.isSafeInteger(+match[2])) return;
  const target = { kind: match[1], id: +match[2] };
  if (immersiveOpen) full(false);
  if (isMini()) {
    pendingCredit = target;
    openAfterMini = false;
    return actions.mini();
  }
  return go('detail', target);
};
function renderBar() {
  const t = nowTrack();
  document.body.classList.toggle('hasTrack', !!t);
  $('footer').innerHTML =
    transport() +
    `<div class="metadata"><button class="now" data-a="full" title="沉浸式播放器">${img(cover(t), 128)}<div><b>${esc(marked(t, '尚未播放'))}</b><small>${esc(trackCredit(t) || 'MeloX')}</small></div></button>${btn('currentMore', 'more', '歌曲操作')}${seekBar(false)}</div>
      <div class="end">${btn('miniMenu', 'more', '迷你播放器菜单')}${inspectorButtons()}${volumeBar(false)}</div>`;
  $('footer').insertAdjacentHTML('afterbegin', img(cover(t), 480, 'miniArtwork'));
  if (isMini()) miniToolbar(true);
  $('#prominent').innerHTML = seekBar(true) + transport();
  $('#switcher').innerHTML = inspectorButtons();
  $('#fullVolume').innerHTML = volumeBar(true);
  $('#floatButtons').innerHTML = btn('full', 'close', '退出沉浸模式') + btn('mini', 'mini', '迷你播放器');
  for (const pos of $$('.positionBar')) {
    pos.oninput = () => {
      dragging = true;
      const sec = (pos.value / 10000) * duration();
      $('.elapsed', pos.parentElement).textContent = fmt(sec);
      $('.remaining', pos.parentElement).textContent = '−' + fmt(duration() - sec);
      paintSlider(pos);
    };
    pos.onchange = () => {
      dragging = false;
      seek((pos.value / 10000) * duration());
      updateTime();
    };
    pos.onpointerup = () => setTimeout(() => (dragging = false), 100);
    pos.onpointercancel = () => (dragging = false);
  }
  for (const input of $$('.volumeBar input')) {
    input.oninput = () => playbackVolume.set(input.value / 100);
  }
  playbackVolume.draw();
  updateTime();
  markPlaying();
  barState();
}
function barState() {
  const playing = !audio.paused;
  const changed = playing !== document.body.classList.contains('playing');
  document.body.classList.toggle('playing', playing);
  const symbol = buffering ? 'wait' : playing ? 'pause' : 'play';
  for (const b of $$('[data-a="toggle"]')) {
    if (b.dataset.symbol === symbol) continue;
    const was = b.dataset.symbol;
    b.dataset.symbol = symbol;
    b.innerHTML = buffering ? '<i class="spinner"></i>' : icon(symbol);
    if (was)
      motion.animate(
        b.firstElementChild,
        'transport',
        [{ opacity: 0.2, scale: 0.55 }, { opacity: 1, scale: 1.1, offset: 0.65 }, { scale: 1 }],
        200,
      );
  }
  if (changed && immersiveOpen) bounceArt(playing);
  if (changed && textPV.active) syncLyrics(true);
  for (const b of $$('.sideLyrics,.sideQueue')) {
    const active = b.dataset.a === (isMini() ? miniMode : sideMode);
    b.classList.toggle('on', active);
    b.setAttribute('aria-pressed', String(active));
  }
  backdrop.playing(playing);
  if (navigator.mediaSession) navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
  broadcast();
  lyricNotices.update();
  applyAwake();
}
function keepAwake(mode, playing, open, page) {
  return playing && open && (mode === 'player' || (mode === 'lyrics' && page === 'lyrics'));
}
function applyAwake() {
  web(
    keepAwake(prefs.awake, !audio.paused, immersiveOpen && !document.hidden && !isMini(), sideMode) ||
      (lyricStage.skyline && prefs.skyAwake)
      ? 'awake'
      : 'sleep',
  );
}
document.addEventListener('visibilitychange', applyAwake);
function duration() {
  return Number.isFinite(audio.duration) ? audio.duration : dur(nowTrack());
}
function paintSlider(s) {
  s.style.setProperty('--percent', (s.value / (+s.max || 100)) * 100 + '%');
}
function updateTime() {
  if (dragging || !$('#position')) return;
  const n = audio.currentTime || resumeAt,
    len = duration();
  const value = len ? Math.round((n * 10000) / len) : 0;
  for (const slider of $$('.positionBar')) {
    const parent = slider.parentElement;
    const elapsed = $('.elapsed', parent),
      remaining = $('.remaining', parent);
    if (elapsed.textContent !== fmt(n)) elapsed.textContent = fmt(n);
    if (remaining.textContent !== '−' + fmt(len - n)) remaining.textContent = '−' + fmt(len - n);
    if (+slider.value !== value) {
      slider.value = value;
      paintSlider(slider);
    }
  }
}
async function toggle(want = audio.paused) {
  if (!want) {
    audio.pause();
    autoMix.pause();
    if (buffering) {
      tokenPlay++;
      buffering = false;
    }
    // pause() changes paused synchronously but posts the event later.
    barState();
    return;
  }
  if (!nowTrack()) return toast('先选择一首歌曲');
  if (buffering) {
    tokenPlay++;
    buffering = false;
    barState();
    return;
  }
  if (loadedId === nowTrack().id && audio.src && !audio.error) {
    await ctx.resume();
    await audio.play();
    await autoMix.resume();
  } else return play(current, resumeAt);
}
function seek(sec, fromLyric = false) {
  if (autoMix.active) autoMix.cancel();
  let t = Math.min(Math.max(0, sec), duration() || sec);
  if (!audio.src) {
    if (!nowTrack()) return;
    resumeAt = t;
    return play(current, t);
  }
  audio.currentTime = t;
  updateTime();
  manualUntil = 0;
  syncLyrics(true, fromLyric ? 'tap' : 'seek');
  persist();
  syncRoom('PROGRESS');
}
async function resolveTrack(t) {
  let local = tracks.find((x) => x.id === t.id);
  if (local) return { url: `file/${encodeURIComponent(t.id)}`, level: local.level || '本地' };
  if (t.local || String(t.id).startsWith('l')) throw Error('请重新导入本地音乐');
  if (t.provider) {
    let v = await sourceCall(t.provider, 'playback.resolve', { trackId: t.trackId, quality: 'standard' });
    if (v.uri?.startsWith('asset://') && installed.has(t.provider)) {
      const name = v.uri.slice(8);
      if (!/^[a-z0-9_-][a-z0-9_.-]*$/i.test(name)) throw Error('包内音频名称无效');
      return { url: 'asset/' + t.provider + '/' + name, level: '本地' };
    }
    if (installed.has(t.provider)) {
      let u = new URL(v.uri),
        domains = installed.get(t.provider).permissions?.network || [];
      if (!domains.some((s) => (s.startsWith('*.') ? u.hostname.endsWith(s.slice(1)) : u.hostname === s)))
        throw Error('媒体地址不在音源授权域名内');
    }
    return {
      url: 'stream?url=' + encodeURIComponent(v.uri),
      level: v.quality,
      trial: t.provider === 'itunes',
    };
  }
  let levels = [prefs.quality, ...(prefs.quality !== 'standard' ? ['standard'] : [])];
  let trial;
  for (const level of levels) {
    const body = {
      ids: JSON.stringify([t.id]),
      level,
      encodeType: 'flac',
      ...(level === 'sky' ? { immerseType: 'c51' } : {}),
    };
    for (let mode of ['e', 'w']) {
      let d = await api('song/enhance/player/url/v1', body, mode).catch(() => null);
      let s = d?.data?.find((x) => x.id === t.id && x.url);
      if (!s) continue;
      let r = {
        url: 'stream?url=' + encodeURIComponent(s.url),
        level: s.level || level,
        trial: !!s.freeTrialInfo,
      };
      if (r.trial) {
        trial = r;
        continue;
      }
      return r;
    }
  }
  if (trial) return trial;
  throw Error('未获得播放地址，请检查登录状态、版权或网络');
}
function clean(a) {
  if (!a) return;
  a.onplay = a.onpause = a.ontimeupdate = a.onended = a.onerror = a.onseeked = null;
  a.pause();
  if (a.deck) {
    for (const node of [a.deck.chain, ...a.deck.bands, a.deck.level]) node.disconnect();
    delete a.deck;
  }
  a.removeAttribute('src');
  a.load();
}
function reportEnd() {
  let r = reported;
  reported = null;
  if (!r || !prefs.sync || !profile) return;
  let secs = Math.floor(playTime);
  if (secs < 1) return;
  const fields = {
    download: 0,
    end: 'playend',
    id: r.id,
    sourceId: r.source || 0,
    time: secs,
    type: 'song',
    wifi: 0,
    source: 'list',
    mainsite: 1,
    content: '',
  };
  return api('feedback/weblog', { logs: JSON.stringify([{ action: 'play', json: fields }]) }, 'w').catch(
    () => {},
  );
}
function notePlay(t) {
  historyList = [t, ...historyList.filter((x) => x.id !== t.id)].slice(0, 300);
  recentStarts = [...recentStarts.filter((id) => id !== t.id), t.id].slice(-20);
  counts[t.id] = (counts[t.id] || 0) + 1;
  if (isOnline(t) && prefs.cache > 0 && counts[t.id] >= prefs.cache && !tracks.some((x) => x.id === t.id))
    download([t], prefs.cacheQuality, true);
  if (prefs.sync && profile && isOnline(t)) {
    reported = t;
    api(
      'feedback/weblog',
      {
        logs: JSON.stringify([
          {
            action: 'startplay',
            json: {
              id: String(t.id),
              type: 'song',
              mainsite: '1',
              mainsiteWeb: '1',
              content: `id=${t.source || 0}`,
            },
          },
        ]),
      },
      'log',
    ).catch(() => {});
  }
  persist();
}
async function reloadQuality() {
  const track = nowTrack();
  if (
    !track ||
    !isOnline(track) ||
    tracks.some((t) => t.id === track.id) ||
    !audio.src ||
    togetherRoom.active
  )
    return;
  const position = audio.currentTime || resumeAt;
  const playing = !audio.paused || buffering;
  return play(current, position, null, { playing });
}
async function play(index, at = 0, remote = null, reload = null) {
  const list = remote?.list || queue;
  if (!list[index] || remote?.signal.aborted) return;
  autoMix.cancel();
  const request = ++tokenPlay,
    t = list[index],
    old = audio;
  buffering = true;
  old.pause();
  barState();
  try {
    audioGraph();
    if (ctx.state !== 'running' && !navigator.userActivation?.hasBeenActive) {
      // Some managed WebView2 installations require an explicit user gesture.
      await Promise.race([ctx.resume(), wait(2500)]);
      if (request !== tokenPlay || remote?.signal.aborted) return;
      if (ctx.state !== 'running') throw Error('请点击播放按钮继续');
    } else await ctx.resume();
    let src = await resolveTrack(t);
    if (request !== tokenPlay || remote?.signal.aborted) return;
    const next = new Audio();
    next.preload = 'auto';
    next.src = src.url;
    autoMix.connect(next, 1);
    if (at > 0) next.currentTime = at;
    if (prefs.sink && ctx.setSinkId)
      await ctx
        .setSinkId(prefs.sink)
        .then(() => configureOutput())
        .catch(() => {});
    if (request !== tokenPlay || remote?.signal.aborted) {
      clean(next);
      return;
    }
    const cancelPending = () => clean(next);
    remote?.signal.addEventListener('abort', cancelPending, { once: true });
    try {
      // A paused remote track must never briefly start playing or count as a listen.
      if (reload) next.currentTime = old.currentTime || at;
      if (remote?.playing !== false && reload?.playing !== false) await next.play();
    } catch (err) {
      clean(next);
      if (remote?.signal.aborted) return;
      throw Error(
        err.name === 'NotAllowedError' ? '请点击播放按钮继续' : '音频加载失败，可能是当前格式或网络不可用',
      );
    } finally {
      remote?.signal.removeEventListener('abort', cancelPending);
    }
    if (request !== tokenPlay || remote?.signal.aborted) {
      clean(next);
      return;
    }
    if (remote) queue = list;
    else if (queue[index] !== t) {
      // A pending decode can finish after the user reordered or removed a row.
      index = queue.indexOf(t);
      if (index < 0) {
        clean(next);
        return;
      }
    }
    clean(old);
    activateDeck(next, src, t, index, !!reload);
  } finally {
    if (request === tokenPlay) {
      buffering = false;
      barState();
      autoMix.tick();
    }
  }
}
function activateDeck(next, src, t, index, reloaded = false) {
  const formerId = audio.songId;
  next.songId = t.id;
  if (!reloaded) {
    reportEnd();
    playTime = 0;
  }
  lastTick = performance.now();
  audio = next;
  current = index;
  loadedId = t.id;
  resumeAt = 0;
  activeSource = src;
  const sampleLocal = localMusic.playback(t, next);
  autoMix.primaryChanged();
  if (src.trial) toast('当前播放的是试听片段');
  next.ontimeupdate = () => {
    if (next !== audio || next.paused) return;
    sampleLocal();
    if (document.hidden) syncLyrics();
    const n = performance.now();
    playTime += Math.max(0, Math.min(1, (n - lastTick) / 1000));
    lastTick = n;
    autoMix.tick();
  };
  next.onseeked = () => {
    sampleLocal(true);
    // Chromium can clamp a seek to available media after currentTime is set.
    if (next === audio && next.paused) {
      updateTime();
      syncLyrics();
      if (immersiveOpen && prefs.backdrop === 'light') backdrop.resize();
    }
  };
  next.onended = () => {
    sampleLocal();
    if (!autoMix.ended(next) && audio === next && !buffering) step(1, true).catch(problem);
  };
  next.onpause = () => {
    if (audio === next) {
      sampleLocal();
      barState();
      if (textPV.scaled) syncLyrics(true);
      persist();
      syncRoom('PAUSE');
    }
  };
  let counted = reloaded || !next.paused;
  next.onplay = () => {
    if (audio === next) {
      sampleLocal(true);
      if (!counted) {
        counted = true;
        notePlay(t);
      }
      lastTick = performance.now();
      barState();
      syncRoom('PLAY');
    }
  };
  next.onerror = () => {
    if (audio === next && next.src) toast('音频流中断，点击播放重试');
  };
  if (counted && !reloaded) notePlay(t);
  renderBar();
  renderArt();
  updatePanel();
  if (!reloaded) loadLyrics(t).catch(problem);
  else {
    syncLyrics(true);
    persist();
  }
  if (navigator.mediaSession)
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.name,
      artist: artist(t),
      album: album(t).name || '',
      artwork: [{ src: new URL(imgUrl(cover(t)), location.href).href }],
    });
  if (!reloaded) syncRoom('GOTO', formerId);
}
function randomize(xs) {
  let a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    let j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
async function shuffled(list, keep = -1) {
  const rest = list.filter((_, i) => i !== keep),
    online = rest.filter(isOnline),
    offline = randomize(rest.filter((t) => !isOnline(t)));
  let remote = online;
  if (online.length > 1)
    try {
      let d = await api('playmode/song/vector/get', { ids: online.map((t) => t.id).join(',') }, 'e');
      let pending = online.slice();
      remote = [];
      for (let x of d.data?.songVectorList || []) {
        let i = pending.findIndex((t) => t.id === +x.songId);
        if (i !== -1) remote.push(...pending.splice(i, 1));
      }
      if (!remote.length) throw Error();
      remote.push(...pending);
    } catch {
      remote = randomize(online);
    }
  let start = remote.findIndex((t) => !recentStarts.slice(-Math.min(20, remote.length - 1)).includes(t.id));
  if (start > 0) remote.push(...remote.splice(0, start));
  let i = 0,
    j = 0;
  return [...(keep >= 0 ? [list[keep]] : []), ...rest.map((t) => (isOnline(t) ? remote[i++] : offline[j++]))];
}
function queueOrder() {
  if (!prefs.shuffle || !originalQueue || originalQueue.length !== queue.length) return;
  const positions = new Map(queue.map((t, i) => [t, i]));
  const order = originalQueue.map((t) => positions.get(t));
  if (positions.size === queue.length && order.every(Number.isInteger)) return order;
}
function restoreQueue(state) {
  queue = Array.isArray(state.queue) ? state.queue : [];
  heartModeEnabled = state.heartModeEnabled === true && queue.length > 0 && !togetherRoom.active;
  current = Number.isInteger(state.current) && queue[state.current] ? state.current : queue.length ? 0 : -1;
  originalQueue = null;
  const order = state.originalOrder;
  if (prefs.shuffle && queue.length) {
    const valid =
      Array.isArray(order) &&
      order.length === queue.length &&
      new Set(order).size === queue.length &&
      order.every((i) => Number.isInteger(i) && i >= 0 && i < queue.length);
    originalQueue = valid ? order.map((i) => queue[i]) : queue.slice();
  }
}
function previousRestarts(seconds) {
  return (prefs.previousRestarts && seconds > 5) || (current === 0 && prefs.loop !== 1);
}
async function playSet(list, at = 0, shuffle = false, options = {}) {
  if (!list.length) return toast('列表为空');
  const source = route.name === 'detail' && ['playlist', 'album'].includes(route.arg.kind) ? route.arg.id : 0;
  const cleanList = list.map((t) => ({ ...t, source: options.source ?? (t.source || source) }));
  const request = ++tokenPlay;
  shuffle = shuffle && !togetherRoom.active;
  const order = shuffle ? await shuffled(cleanList) : cleanList;
  if (shuffle && togetherRoom.active) return;
  if (request !== tokenPlay) return;
  originalQueue = shuffle ? cleanList : null;
  prefs.shuffle = shuffle;
  heartModeEnabled = !!options.heart && !togetherRoom.active;
  queue = order;
  current = at;
  resumeAt = options.seconds || 0;
  loadedId = null;
  renderBar();
  updatePanel();
  shareQueue();
  try {
    await play(at, resumeAt);
  } catch (e) {
    if (loadedId == null) {
      reportEnd();
      renderArt();
      loadLyrics(nowTrack()).catch(() => {});
    }
    throw e;
  }
}
async function step(n, auto = false) {
  if (!queue.length) return;
  if (n < 0 && previousRestarts(audio.currentTime || resumeAt)) return seek(0);
  if (auto && prefs.loop === 2) return play(current);
  let i = current + n;
  if (i >= queue.length && prefs.loop !== 1 && prefs.similar && isOnline(nowTrack())) {
    const ref = nowTrack(),
      request = tokenPlay;
    const d = await api('v1/discovery/simiSong', { songid: ref.id, limit: 24, offset: 0 }, 'w+').catch(
      () => null,
    );
    if (nowTrack() !== ref || request !== tokenPlay) return;
    i = current + n;
    if (prefs.similar && prefs.loop !== 1 && i >= queue.length) {
      const suggestions = uniq(d?.songs || [])
        .filter((t) => t.id && !queue.some((x) => x.id === t.id))
        .map(simpleSong);
      queue.push(...suggestions);
      originalQueue?.push(...suggestions);
    }
  }
  if (i >= queue.length && prefs.loop !== 1) {
    await toggle(false);
    autoMix.cancel();
    reportEnd();
    resumeAt = 0;
    audio.currentTime = 0;
    updateTime();
    syncLyrics(true);
    barState();
    persist();
    return;
  }
  return play((i + queue.length) % queue.length);
}
function enqueue(list, after = false) {
  if (!list.length) return;
  const added = list.map((t) => ({ ...t }));
  if (originalQueue)
    originalQueue.splice(after ? originalQueue.indexOf(nowTrack()) + 1 : originalQueue.length, 0, ...added);
  queue.splice(after ? current + 1 : queue.length, 0, ...added);
  if (current < 0) current = 0;
  autoMix.queueChanged();
  toast(`已加入 ${list.length} 首`);
  renderBar();
  updatePanel();
  persist();
  shareQueue();
}

const pvStyles = [
  '逐光',
  '留白',
  '霓虹',
  '剪影',
  '雨幕',
  '涟漪',
  '极光',
  '墨色',
  '节拍',
  '棱镜',
  '回声',
  '打字机',
  '旋转',
  '跃动',
  '折页',
  '浮游',
  '星轨',
  '信笺',
];
function parseLyric(text = '') {
  if (/^\s*</.test(text)) return timedText.parse(text);
  const lines = [];
  let offset = +(text.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0);
  for (let raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line || line.startsWith('{')) continue;
    let y = line.match(/^\[(\d+),(\d+)\](.*)/);
    if (y) {
      const words = [...y[3].matchAll(/\((\d+),(\d+)(?:,-?\d+)?\)(.*?)(?=\(\d+,\d+(?:,-?\d+)?\)|$)/g)].map(
        (m) => ({ at: +m[1] + offset, len: +m[2], text: m[3] }),
      );
      let txt = words.length ? words.map((x) => x.text).join('') : y[3];
      if (txt.trim())
        lines.push({ at: +y[1] + offset, len: +y[2], text: txt, words, timed: words.length > 0 });
      continue;
    }
    let stamps = [...line.matchAll(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g)];
    let txt = line.replace(/\[[\d:.]+\]/g, '').trim();
    if (!txt) continue;
    for (let m of stamps)
      lines.push({
        at: (+m[1] * 60 + +m[2]) * 1000 + Number(((m[3] || '') + '000').slice(0, 3)) + offset,
        text: txt,
        words: [],
      });
  }
  lines.sort((a, b) => a.at - b.at);
  const signatures = new Map();
  for (let [i, l] of lines.entries()) {
    const key = l.at + '|' + l.text;
    l.occurrence = signatures.get(key) || 0;
    signatures.set(key, l.occurrence + 1);
    l.len = l.len || Math.min(8000, (lines[i + 1]?.at ?? l.at + 4000) - l.at);
    if (!l.words.length && l.len > 0) {
      let letters = Array.from(l.text),
        len = l.len / letters.length;
      l.words = letters.map((text, k) => ({ text, len, at: l.at + k * len }));
    }
  }
  return lines;
}
function decodeLyrics(d) {
  const arr = parseLyric(d.yrc?.lyric || '');
  const sourceText = d.lrc?.lyric || '';
  const reference = parseLyric(sourceText);
  let lines = arr.length ? arr : reference;
  if (!/^\s*</.test(sourceText)) lines = timedText.duet(lines, d.duet ? parseLyric(d.duet) : reference);
  // Untimed text is readable but must not invent karaoke times or seek points.
  if (!lines.length && sourceText && !/^\s*</.test(sourceText)) {
    lines = sourceText
      .split(/\r?\n/)
      .map((t) => t.trim())
      .filter((t) => t && !/^\[\w+:/.test(t) && !t.startsWith('{'))
      .map((text) => ({ at: Infinity, text, plain: true, words: [] }));
  }
  for (let [key, source] of [
    ['translation', d.ytlrc?.lyric || d.tlyric?.lyric],
    ['roma', d.yromalrc?.lyric || d.romalrc?.lyric],
  ]) {
    if (!source) continue;
    let extra = parseLyric(source),
      j = 0;
    for (let l of lines) {
      while (j + 1 < extra.length && Math.abs(extra[j + 1].at - l.at) < Math.abs(extra[j].at - l.at)) j++;
      if (extra[j] && Math.abs(extra[j].at - l.at) < 950) l[key] = extra[j++].text;
    }
  }
  return lines;
}
async function lyricData(t, show, currentRequest) {
  const local = tracks.find((x) => x.id === t.id);
  if (local?.lyricData) return local.lyricData;
  if (local?.lyrics || t.lyrics) return { lrc: { lyric: local?.lyrics || t.lyrics } };
  if (t.provider === 'qq') {
    const v = await sourceCall('qq', 'lyrics.get', { trackId: t.trackId });
    return {
      lrc: { lyric: v?.text || v?.lrc || v?.lyrics || v?.lyric || '' },
      tlyric: { lyric: v?.translation || '' },
    };
  }
  if (!isOnline(t) || t.id <= 0) return {};
  if (t.cloud || t.cloudId || t.isCloudUpload || t._meloxCloudUpload || (t.cd == null && t.pc != null)) {
    if (profile?.userId) {
      const embedded = await api(
        'cloud/lyric/get',
        { songId: t.cloudId || t.id, userId: profile.userId, lv: '-1', kv: '-1' },
        'e',
      ).catch(() => null);
      if (typeof embedded?.lrc === 'string' && embedded.lrc.trim()) return { lrc: { lyric: embedded.lrc } };
    }
    return neteaseLyrics(t.id);
  }
  if (t.local || (t.provider && t.provider !== 'netease') || t.download || t.downloaded)
    return neteaseLyrics(t.id);
  return lyricSources.resolve(t, () => neteaseLyrics(t.id), show, currentRequest);
}
async function neteaseLyrics(id) {
  let d = await api('song/lyric/v1', {
    id,
    cp: false,
    tv: 0,
    lv: 0,
    rv: 0,
    kv: 0,
    yv: 0,
    ytv: 0,
    yrv: 0,
  }).catch(() => null);
  if (!d?.lrc && !d?.yrc && !d?.pureMusic)
    d = await api('song/lyric', { id, tv: -1, lv: -1, rv: -1, kv: -1, _nmclfl: 1 });
  const out = {};
  for (let k of ['lrc', 'yrc', 'tlyric', 'ytlrc', 'romalrc', 'yromalrc'])
    if (d?.[k]?.lyric) out[k] = { lyric: d[k].lyric };
  if (d?.pureMusic && !out.lrc && !out.yrc)
    return { lrc: { lyric: '[00:00.00]纯音乐，请欣赏' }, instrumental: true };
  return out;
}
async function loadLyrics(t) {
  if (!t) return;
  lyrics = [];
  lineIndex = -1;
  manualUntil = 0;
  const request = ++lyricRequest;
  const isCurrent = () => request === lyricRequest && t.id === nowTrack()?.id;
  lyricsLoading = true;
  // Fade the prior song out while the new line timings are fetched.
  for (const box of $$('.lines')) {
    box.inert = true;
    box.style.opacity = 0;
    motion.animate(box, 'old-lyrics', [{ opacity: 1 }, { opacity: 0 }], 180, 'ease-in-out');
  }
  syncLyrics(true);
  let shown;
  const present = (value) => {
    if (!isCurrent() || shown === value) return;
    const lines = decodeLyrics(value);
    if (!lines.length && shown) return;
    shown = value;
    lyricsLoading = false;
    lyrics = lines;
    redrawLines();
    animateLyricsIn();
  };
  const value = await lyricData(t, present, isCurrent).catch((error) => {
    if (isCurrent() && prefs.lyricSource === 'custom') toast(error.message);
    return {};
  });
  present(value);
}
function animateLyricsIn() {
  for (const box of $$('.lines'))
    motion.animate(
      box,
      'new-lyrics',
      [
        { opacity: 0, scale: 0.98 },
        { opacity: 1, scale: 1 },
      ],
      300,
    );
}
const letterSegments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
function lyricUnits(l, pseudo = prefs.pseudoTiming) {
  if (!l.words.length || !(l.timed ? prefs.word : pseudo)) return esc(l.text);
  return l.words
    .map((w) => {
      const parts =
        prefs.lift === 'char' || prefs.longMode === 'char'
          ? Array.from(letterSegments.segment(w.text), (s) => s.segment)
          : [w.text];
      const len = w.len / Math.max(1, parts.length);
      return parts
        .map((text, i) => {
          const at = w.at + i * len;
          const wordTone = prefs.longMode === 'word';
          return `<i data-at="${at}" data-len="${len}" data-tone-at="${wordTone ? w.at : at}" data-tone="${wordTone ? w.len : len}">${esc(text)}</i>`;
        })
        .join('');
    })
    .join('');
}
function lyricHTML() {
  if (!lyrics.length) return empty(nowTrack() ? '暂无同步歌词' : '选择一首歌曲开始播放');
  const duet = prefs.duet && lyrics.some((l) => l.flipped);
  const pseudo = prefs.pseudoTiming && !lyrics.some((l) => l.timed);
  return `<div class="lines${duet ? ' duet' : ''}${lyrics[0]?.plain ? ' plain' : ''}" data-pv="${prefs.pv}">${lyrics
    .map((l, i) => {
      const bg = l.background;
      return `<button class="line${duet && l.flipped ? ' flipped' : ''}" data-a="line" data-v="${i}"><span>${lyricUnits(l, pseudo)}</span>
    ${prefs.roma && l.roma ? `<small class="roma">${esc(l.roma)}</small>` : ''}${prefs.translate && l.translation ? `<small class="translation">${esc(l.translation)}</small>` : ''}${bg ? `<span class="backing"><span>${lyricUnits(bg)}</span>${prefs.translate && bg.translation ? `<small class="translation">${esc(bg.translation)}</small>` : ''}</span>` : ''}</button>`;
    })
    .join('')}</div><div class="countdown" aria-hidden="true" hidden><i></i><i></i><i></i></div>`;
}
function redrawLines() {
  for (let el of $$('.lyricsBody:not([hidden])')) {
    if (el.closest('[inert]')) continue;
    if (el.id === 'fullLines' && lyricStage.visible()) {
      el.renderedLyrics = null;
      el.replaceChildren();
      continue;
    }
    el.renderedLyrics = lyrics;
    el.innerHTML = lyricHTML();
    let box = $('.lines', el);
    if (box) {
      const manual = () => {
        manualUntil = prefs.followLyrics ? Date.now() + prefs.followDelay * 1000 : Infinity;
        box.classList.add('reading');
        for (const a of box.getAnimations({ subtree: true })) if (a.id === 'cascade') a.cancel();
      };
      box.onwheel = manual;
      box.ontouchmove = manual;
      box.onpointermove = () => {
        box.classList.add('reading');
        clearTimeout(box.readTimer);
        box.readTimer = setTimeout(() => box.classList.remove('reading'), 1500);
      };
      box.onpointerleave = () => box.classList.remove('reading');
      box.oncontextmenu = (e) => {
        let b = e.target.closest('.line');
        if (b) {
          e.preventDefault();
          copyText(lyrics[+b.dataset.v].text);
        }
      };
    }
  }
  syncLyrics(true);
}
function broadcast() {
  const song = nowTrack();
  const line = lyrics[lineIndex];
  channel.postMessage({
    type: 'lyrics',
    theme: prefs.theme,
    style: floatingPreferences(),
    name: song?.name,
    art: cover(song) ? imgUrl(cover(song), 640) : '',
    key: JSON.stringify([song?.id, lineIndex, line?.text]),
    pending: lyricsLoading || (!!lyrics.length && !lyrics[0].plain),
    canNext: prefs.similar || (queue.length > 1 && (current + 1 < queue.length || prefs.loop === 1)),
    playing: !audio.paused,
    text: line?.text,
    translation: line?.translation?.trim(),
    next: line && lyrics[lineIndex + 1]?.text,
  });
}
let cachedTimeline,
  voicePosition,
  hasTiming = false;
function lyricPosition() {
  if (cachedTimeline !== lyrics) {
    cachedTimeline = lyrics;
    hasTiming = lyrics.some((l) => l.timed);
    voicePosition = timedText.voices(lyrics);
  }
  const advance = hasTiming && !prefs.timedOffset ? 0 : prefs.offset;
  return (audio.currentTime || resumeAt) * 1000 + advance;
}
function lyricIndexAt(pos) {
  let lo = 0,
    hi = lyrics.length;
  while (lo < hi) {
    const m = (lo + hi) >>> 1;
    if (lyrics[m].at <= pos) lo = m + 1;
    else hi = m;
  }
  return lo - 1;
}
function syncLyrics(force = false, reason = '') {
  const pos = lyricPosition();
  const latest = lyricIndexAt(pos);
  const voices = prefs.duet && prefs.style === 'apple' && voicePosition?.(pos, latest);
  let index = voices?.anchor ?? latest,
    changed = index !== lineIndex;
  let follow = manualUntil && Date.now() > manualUntil;
  if (follow) manualUntil = 0;
  lineIndex = index;
  if (changed || force) {
    broadcast();
    lyricNotices.update();
    web('title:' + ((prefs.systemLyrics && lyrics[index]?.text) || nowTrack()?.name || 'MeloX'));
  }
  lyricStage.sync(pos, index, force || changed);
  // Only the visual scroll starts early. System lyrics, seek and the
  // syllable gradient stay on the audio clock.
  const next = lyrics[latest + 1];
  const custom = !prefs.melisma && prefs.motionPreset === 'custom' && prefs.style === 'apple';
  const focusIndex =
    !voices && custom && prefs.focusLead && !audio.paused ? lyricIndexAt(pos + prefs.focusLead) : index;
  const early =
    !force &&
    !voices &&
    !custom &&
    !prefs.melisma &&
    !audio.paused &&
    prefs.style === 'apple' &&
    !motion.reduce.matches &&
    next &&
    next.at - pos <= 100;
  const target = early ? index + 1 : index;
  for (const box of $$('.lines')) {
    if (box.closest('[hidden],[inert]')) continue;
    if (lyrics[0]?.plain) {
      box.nextElementSibling.hidden = true;
      continue;
    }
    const line = lyrics[latest];
    if (follow || reason) box.classList.remove('reading');
    const repaint = changed || force || follow || focusIndex !== box.colorFocus || box.voices !== voices;
    if (repaint) {
      box.colorFocus = focusIndex;
      box.voices = voices;
      const indices = voices?.active ?? [focusIndex];
      const nextRows = indices.map((i) => box.children[i]).filter(Boolean);
      for (const old of box.activeRows || []) if (!nextRows.includes(old)) old.classList.remove('active');
      for (const el of nextRows) el.classList.add('active');
      box.activeRows = nextRows;
    }
    if (box.focusIndex !== target || force || follow || (voices && repaint)) {
      motion.focus(box, target, force || !!follow, manualUntil, reason);
    }
    motion.interlude(box.nextElementSibling, pos, line ? line.at + line.len : 0, next?.at);
    for (const active of box.activeRows || []) {
      motion.words(active, pos, repaint);
      if (lyrics[+active.dataset.v]?.background) motion.words($('.backing', active), pos, repaint);
    }
  }
  if (changed && prefs.systemLyrics && navigator.mediaSession?.metadata)
    navigator.mediaSession.metadata.artist = lyrics[index]?.text || artist(nowTrack());
}
function bounceArt(playing) {
  const img = $('#artwork > img');
  if (!img) return;
  motion.animate(
    img,
    'bounce',
    [
      { scale: 1, easing: 'ease-out' },
      { scale: 1.055, offset: 170 / 590, easing: 'cubic-bezier(.22,1.45,.35,1)' },
      { scale: 1 },
    ],
    playing ? 590 : 0,
    'linear',
  );
}
function renderArt() {
  const t = nowTrack(),
    src = imgUrl(cover(t), 800);
  const root = $('#artwork');
  let image = $('img', root);
  if (!image || image.getAttribute('src') !== src) {
    const old = image?.naturalWidth ? image : $('img.leaving', root) || image;
    if (old !== image) image.remove();
    image = document.createElement('img');
    image.alt = '';
    image.src = src;
    // Keep the last decoded cover in place while the next cover loads.
    if (old && immersiveOpen) {
      root.prepend(image);
      image.style.opacity = 0;
      const reveal = () => {
        if (root.firstElementChild !== image) return;
        image.style.opacity = '';
        motion.animate(image, 'cover-in', [{ opacity: 0 }, { opacity: 1 }], 480, 'ease-in-out', 0, () =>
          old.remove(),
        );
        motion.animate(old, 'cover-out', [{ opacity: 1 }, { opacity: 0 }], 480, 'ease-in-out');
      };
      for (const a of old.getAnimations()) if (a.id === 'cover-in') a.cancel();
      old.classList.add('leaving');
      old.style.opacity = '';
      for (const stale of $$('img', root).slice(2)) stale.remove();
      image.decode().then(reveal, reveal);
    } else root.replaceChildren(image);
    if (immersiveOpen && !audio.paused) bounceArt(true);
  }
  if (immersiveOpen) backdrop.change(src);
  const meta = $('.artMeta', root) || document.createElement('div');
  meta.className = 'artMeta';
  const key = String(t?.id ?? '');
  const changed = meta.dataset.track !== key;
  meta.dataset.track = key;
  meta.innerHTML = `<div><h2>${esc(marked(t, '尚未播放'))}</h2><span>${linkedCredit(t)}</span></div>
    ${isOnline(t) ? btn('like', 'favorite', '收藏歌曲', t.id, liked.has(t.id) ? 'on' : '') : ''}${btn('currentMore', 'more', '歌曲菜单')}`;
  root.append(meta);
  if (changed && immersiveOpen)
    motion.animate(
      meta,
      'track',
      [
        { opacity: 0, translate: '0 10px' },
        { opacity: 1, translate: '0 0' },
      ],
      300,
    );
}
function full(show = true) {
  if (immersiveOpen === show) return;
  immersiveOpen = show;
  const player = $('#immersive');
  const shell = $('#shell');
  shell.inert = show;
  if (show) playerLayout();
  document.body.classList.toggle('full', show);
  sideMode = show
    ? prefs.rememberPage && ['', 'lyrics', 'queue'].includes(prefs.lastPage)
      ? prefs.lastPage
      : 'lyrics'
    : '';
  motion.layer(player, show, 'player', false, () => {
    if (!show) {
      for (const el of [$('#fullLines'), $('#fullQueue')]) {
        el.hidden = true;
        el.renderedLyrics = null;
        el.replaceChildren();
      }
      backdrop.stop();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }
  });
  if (show) {
    renderArt();
    if (!audio.paused) bounceArt(true);
    manualUntil = 0;
  }
  updatePanel();
  barState();
}
function side(mode) {
  sideMode = mode;
  if (immersiveOpen && prefs.rememberPage) {
    prefs.lastPage = mode;
    persist();
  }
  manualUntil = 0;
  updatePanel();
  barState();
}
function updatePanel() {
  lyricStage.hide();
  if (isMini()) renderMiniPanel();
  const lines = $('#fullLines'),
    list = $('#fullQueue');
  if (immersiveOpen) {
    const alternate =
      !!sideMode &&
      ((!list.hidden && !list.inert && sideMode === 'lyrics') ||
        (!lines.hidden && !lines.inert && sideMode === 'queue'));
    const needLines =
      sideMode === 'lyrics' &&
      (lines.hidden || lines.inert || !lines.childElementCount || lines.renderedLyrics !== lyrics);
    $('#immersive').classList.toggle('solo', !sideMode);
    $('#immersive').classList.toggle('showLyrics', sideMode === 'lyrics');
    motion.layer(lines, sideMode === 'lyrics', 'lyrics', alternate, () => {
      if (lines.hidden) {
        lines.renderedLyrics = null;
        lines.replaceChildren();
      }
    });
    motion.layer(list, sideMode === 'queue', 'queue', alternate, () => {
      if (list.hidden) list.replaceChildren();
    });
    if (needLines) redrawLines();
    else if (lyricStage.visible()) syncLyrics(true);
    if (sideMode === 'queue') list.innerHTML = queueHTML();
  }
  const visible = !!sideMode && !immersiveOpen;
  if (visible !== document.body.classList.contains('inspecting')) {
    document.body.classList.toggle('inspecting', visible);
    web(visible ? 'inspector-open' : 'inspector-close');
  }
  motion.layer(panel, visible, 'side', false, () => {
    if (panel.hidden) panel.replaceChildren();
  });
  if (visible) {
    const changed = panel.dataset.mode !== sideMode;
    panel.dataset.mode = sideMode;
    if (
      changed ||
      !panel.childElementCount ||
      sideMode === 'queue' ||
      $('.lyricsBody', panel)?.renderedLyrics !== lyrics
    ) {
      panel.innerHTML =
        `<div class="panelHead">${sideMode === 'lyrics' ? btn('style', 'settings', '歌词样式') + btn('floating', 'mini', '桌面歌词') : ''}${btn('hidePanel', 'close', '收起')}</div>` +
        (sideMode === 'queue' ? queueHTML() : '<div class="lyricsBody"></div>');
      if (sideMode === 'lyrics') redrawLines();
      if (changed)
        motion.animate(
          panel.lastElementChild,
          'alternate',
          [
            { opacity: 0, scale: 0.92 },
            { opacity: 1, scale: 1 },
          ],
          440,
        );
    }
  }
  if (sideMode === 'queue') positionQueue(immersiveOpen ? list : panel);
}
function positionQueue(host) {
  const box = $('.queueList', host),
    heading = $('.upcomingHeader', host);
  if (box && heading) box.scrollTop = heading.offsetTop;
}
function updateQueueModes() {
  for (const el of $$('.queueTools [aria-pressed]')) {
    el.setAttribute(
      'aria-pressed',
      String(el.dataset.a === 'similarToggle' ? prefs.similar : prefs.mix !== 'off'),
    );
  }
}
function queueHTML() {
  const mode = (action, title, on) =>
    `<button data-a="${action}" type="button" aria-label="${title}" title="${title}" aria-pressed="${!!on}">${icon('continuous')}</button>`;
  const header = (section, title, disabled) =>
    `<div class="queueInfo ${section}Header"><b>${title}</b><button data-a="clearSection" data-v="${section}" aria-label="清除${title}" ${disabled ? 'disabled' : ''}>清除</button></div>`;
  const rows = queue.map(
    (t, i) =>
      `<div class="qItem ${i === current ? 'current' : ''}" draggable="true" data-a="queued" data-v="${i}" ${i === current ? 'aria-current="true"' : ''}>${img(cover(t), 100)}<div class="title"><b>${esc(marked(t))}</b><small>${linkedCredit(t)}</small></div>${btn('queueItemMore', 'more', '歌曲操作', i)}</div>`,
  );
  const split = nowTrack() ? current + 1 : 0;
  const history = split ? header('history', '历史', split === 1) + rows.slice(0, split).join('') : '';
  const rest = rows.slice(split).join('');
  return `<div class="queueTools">${mode('similarToggle', '自动连播', prefs.similar)}${mode('autoMix', '自动混音', prefs.mix !== 'off')}</div>
    <div class="queueList">${history}${header('upcoming', '继续播放', !rest)}${rest || '<div class="queueEmpty">播放队列为空</div>'}</div>`;
}
function retainQueue(keep) {
  const oldIndex = current;
  if (!nowTrack() || !keep(oldIndex)) return;
  const retained = [];
  const kept = new Map();
  for (const [i, t] of queue.entries()) {
    if (!keep(i)) continue;
    if (i === oldIndex) current = retained.length;
    retained.push(t);
    kept.set(t, (kept.get(t) || 0) + 1);
  }
  if (retained.length === queue.length) return;
  queue = retained;
  if (originalQueue) {
    originalQueue = originalQueue.filter((t) => {
      const n = kept.get(t) || 0;
      if (!n) return false;
      kept.set(t, n - 1);
      return true;
    });
  }
  autoMix.queueChanged();
  updatePanel();
  barState();
  persist();
  shareQueue();
}
actions.clearSection = (section) => {
  const at = current;
  if (section === 'history') retainQueue((i) => i >= at);
  else if (section === 'upcoming') retainQueue((i) => i <= at);
};
actions.autoMix = () => {
  if (togetherRoom.locked()) return;
  if (prefs.mix !== 'off') prefs.mixLast = prefs.mix;
  prefs.mix = prefs.mix === 'off' ? prefs.mixLast : 'off';
  autoMix.change();
  persist();
  updateQueueModes();
};
actions.queueItemMore = (i, b) => {
  if (!queue[+i]) return;
  showPop(b, pill('queued', '播放', i, 'play') + (+i === current ? '' : pill('dequeue', '从队列移除', i)));
};
let fromIndex;
document.addEventListener('contextmenu', (e) => {
  const row = e.target.closest('.qItem');
  if (!row) return;
  e.preventDefault();
  songMenu(queue[Number(row.dataset.v)], {
    getBoundingClientRect: () => ({ right: e.clientX + 180, bottom: e.clientY }),
  });
});
document.addEventListener('dragstart', (e) => {
  let q = e.target.closest('.qItem');
  if (q) {
    fromIndex = +q.dataset.v;
    e.dataTransfer.setData('text/plain', String(fromIndex));
  }
});
document.addEventListener('dragover', (e) => {
  if (e.target.closest('.qItem')) e.preventDefault();
});
document.addEventListener('drop', (e) => {
  let q = e.target.closest('.qItem');
  if (!q || fromIndex == null) return;
  e.preventDefault();
  const to = +q.dataset.v;
  if (!queue[fromIndex] || !queue[to]) return;
  queue.splice(to, 0, ...queue.splice(fromIndex, 1));
  if (current === fromIndex) current = to;
  else if (fromIndex < current && to >= current) current--;
  else if (fromIndex > current && to <= current) current++;
  fromIndex = null;
  autoMix.queueChanged();
  persist();
  updatePanel();
  barState();
  shareQueue();
});
document.addEventListener('dragend', () => (fromIndex = null));
function clearQueue() {
  lyricRequest++;
  tokenPlay++;
  buffering = false;
  reportEnd();
  loadedId = null;
  queue = [];
  heartModeEnabled = false;
  originalQueue = null;
  prefs.shuffle = false;
  current = -1;
  togetherRoom.refreshView();
  lyrics = [];
  lyricsLoading = false;
  lineIndex = -1;
  resumeAt = 0;
  autoMix.cancel();
  autoMix.primaryChanged();
  clean(audio);
  audio = new Audio();
  renderBar();
  renderArt();
  redrawLines();
  updatePanel();
  persist();
}
Object.assign(actions, {
  toggle: () => toggle(),
  next: () => step(1),
  prev: () => step(-1),
  forward: () => seek(audio.currentTime + 5),
  rewind: () => seek(audio.currentTime - 5),
  louder: () => playbackVolume.set(playbackVolume.value() + 0.05),
  quieter: () => playbackVolume.set(playbackVolume.value() - 0.05),
  mute: () => playbackVolume.mute(),
  repeat: () => {
    if (togetherRoom.locked()) return;
    prefs.loop = (prefs.loop + 1) % 3;
    autoMix.change();
    toast(['顺序播放', '列表循环', '单曲循环'][prefs.loop]);
    renderBar();
    persist();
  },
  shuffle: async () => {
    if (togetherRoom.locked()) return;
    if (!queue.length) return toast('队列为空');
    if (!prefs.shuffle) {
      let copy = queue.slice(),
        a = nowTrack();
      let result = await shuffled(copy, current);
      if (
        togetherRoom.active ||
        nowTrack() !== a ||
        queue.length !== copy.length ||
        copy.some((t, i) => queue[i] !== t)
      )
        return;
      originalQueue = copy;
      queue = result;
      current = 0;
    } else if (originalQueue) {
      let t = nowTrack();
      queue = originalQueue;
      current = queue.indexOf(t);
      originalQueue = null;
    }
    prefs.shuffle = !prefs.shuffle;
    autoMix.queueChanged();
    renderBar();
    updatePanel();
    persist();
    shareQueue();
  },
  mini: () => miniSize(),
  floating: () => web('lyrics'),
  full: () => {
    if (isMini()) {
      openAfterMini = true;
      return actions.mini();
    }
    full(!immersiveOpen);
  },
  fullscreen: () =>
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(),
  queue: () => (isMini() ? miniTogglePanel('queue') : side(sideMode === 'queue' ? '' : 'queue')),
  lyrics: () => (isMini() ? miniTogglePanel('lyrics') : side(sideMode === 'lyrics' ? '' : 'lyrics')),
  hidePanel: () => side(''),
  queued: (i) => play(+i),
  line: (i) => prefs.tapSeek && Number.isFinite(lyrics[+i]?.at) && seek(lyrics[+i].at / 1000, true),
  similarToggle: () => {
    if (togetherRoom.locked()) return;
    prefs.similar = !prefs.similar;
    persist();
    updateQueueModes();
    broadcast();
  },
  clearQueue,
  dequeue: (i) => retainQueue((index) => index !== Number(i)),
  style: () => modal('歌词显示', lyricSettings()),
  quality: () =>
    modal(
      '播放音质',
      selectSetting('quality', '播放音质', levels) +
        `<p>实际音质取决于音源和账号权限。在线歌曲切换音质时保留进度，本地文件仍按原音质播放。</p>`,
    ),
});
