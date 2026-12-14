'use strict';
const $ = (s, e = document) => e.querySelector(s),
  $$ = (s, e = document) => [...e.querySelectorAll(s)];
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  );
const icons = {
  search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  mic: 'M8 6a4 4 0 0 1 8 0v5a4 4 0 0 1-8 0zM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6',
  home: 'M2 11l10-9 10 9M5 10v11h5v-7h4v7h5V10',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  radio:
    'M12 10a2 2 0 1 0 .01 0M7 7a7 7 0 0 0 0 10M17 7a7 7 0 0 1 0 10M4 4a11 11 0 0 0 0 16M20 4a11 11 0 0 1 0 16M12 15v6',
  heart: 'M12 21C7 17 2 14 2 8a5.5 5.5 0 0 1 10-3 5.5 5.5 0 0 1 10 3c0 6-5 9-10 13Z',
  list: 'M3 5h9M3 10h9M3 15h5M18 17V4l4 2M18 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0',
  cloud: 'M6 19a4.7 4.7 0 0 1-.6-9.3 7 7 0 0 1 13.8 1A4.2 4.2 0 0 1 18 19Z',
  download: 'M12 4v11m-4-4 4 4 4-4M4 15v5h16v-5',
  history: 'M3 10a9 9 0 1 1 2 8M3 5v5h5M12 7v5l3 2',
  folder: 'M2 6V4h8l2 3h10v13H2zm0 4h20',
  chat: 'M4 4h16q2 0 2 2v10q0 2-2 2h-9l-6 4v-4q-3 0-3-2V6q0-2 2-2zM7 11h.3m4.5 0h.3m4.4 0h.3',
  settings:
    'M3 6h3m4 0h11M3 12h11m4 0h3M3 18h6m4 0h8M10 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M13 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  composeMail: 'M13 5H5v15h15v-8M10 14l1-4 8-8 3 3-8 8zM17 4l3 3',
  sendUp: 'M12 20V4M5 11l7-7 7 7',
  people:
    'M13 8a3 3 0 1 1-6 0 3 3 0 1 1 6 0M4 18c0-6 12-6 12 0v1H4zM15 5a3 3 0 0 1 0 6M17 14q3 1 3 5h-2M3 5q-3 3 0 6M21 5q3 3 0 6',
  refresh: 'M19 10a7.5 7.5 0 1 0 0 4M19 4v6h-6',
  okCircle: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7 12l3 3 7-7',
  shareUp: 'M12 14V2M8 6l4-4 4 4M7 9H4v12h16V9h-3',
  user: 'M17 8a5 5 0 1 1-10 0 5 5 0 1 1 10 0M3 21a9 7 0 0 1 18 0Z',
  close: 'M6 6l12 12M18 6 6 18',
  back: 'M15 5l-7 7 7 7',
  next: 'M2 5Q2 4 3 4.6L12 10.6V5Q12 4 13 4.6L23 11Q24 12 23 13L13 19.4Q12 20 12 19V13.4L3 19.4Q2 20 2 19Z',
  prev: 'M22 5Q22 4 21 4.6L12 10.6V5Q12 4 11 4.6L1 11Q0 12 1 13L11 19.4Q12 20 12 19V13.4L21 19.4Q22 20 22 19Z',
  play: 'M6 4.5q0-2 2-1L21 11q1.5 1 0 2L8 20.5q-2 1-2-1Z',
  pause: 'M5 4h4v16H5zM15 4h4v16h-4z',
  repeat: 'M17 2l4 4-4 4M21 6H7q-4 0-4 5M7 14l-4 4 4 4M3 18h14q4 0 4-5',
  shuffle: 'M3 6h1c7 0 8 12 15 12h2l-3-3m3 3-3 3M3 18q4 0 6-4M14 9q2-3 5-3h2l-3-3m3 3-3 3',
  vol: 'M3 9h4l5-5v16l-5-5H3zM15 8q4 4 0 8M18 5q7 7 0 14',
  mute: 'M3 9h4l5-5v16l-5-5H3zM16 10l5 5m0-5-5 5',
  queue: 'M3 5h.2M3 12h.2M3 19h.2M8 5h13M8 12h13M8 19h13',
  music: 'M10 5L20 3V7L11 9V17A4.5 3.7 -15 1 1 9 14Z',
  favorite: 'M12 2L15 8.5L22 9.2L16.8 14L18.2 21.3L12 17.7L5.8 21.3L7.2 14L2 9.2L9 8.5Z',
  continuous: 'M12 12C6 3 1 7 1 12S6 21 12 12C18 3 23 7 23 12S18 21 12 12Z',
  radar: 'M21 12a9 9 0 1 1-9-9M12 12l8-8M16 12a4 4 0 1 1-4-4',
  hot: 'M4 14C4 9 9 8 10 2C15 4 14 10 17 9L19 6Q25 18 14 22Q18 17 12 13Q7 17 10 22Q4 20 4 14Z',
  circleDownload: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6V17M7 12l5 5 5-5',
  nextPage: 'M9 5l7 7-7 7',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 5V12H7',
  locate:
    'M12 1v5m0 12v5M1 12h5m12 0h5M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  lyrics: 'M4 3h16a2 2 0 0 1 2 2v12H11l-6 4v-4H2V5a2 2 0 0 1 2-2zM8 8v3h2v-1M14 8v3h2v-1',
  more: 'M5 12h.1m6.9 0h.1m6.9 0h.1',
  mini: 'M2 4h20v16H2zM11 11h8v6h-8z',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  plus: 'M12 4v16M4 12h16',
  check: 'M4 12l5 5L20 6',
  album: 'M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0M15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
  calendar:
    'M3 2h18q2 0 2 2v16q0 2-2 2H3q-2 0-2-2V4q0-2 2-2ZM4 7Q3 7 3 8v11q0 1 1 1h16q1 0 1-1V8q0-1-1-1ZM9 9h1.7v1.7H9zm4 0h1.7v1.7H13zm4 0h1.7v1.7H17zM5 13h1.7v1.7H5zm4 0h1.7v1.7H9zm4 0h1.7v1.7H13zm4 0h1.7v1.7H17zM5 17h1.7v1.7H5zm4 0h1.7v1.7H9zm4 0h1.7v1.7H13z',
  wave: 'M2 10v4M6 6v12M10 3v18m4-14v10m4-12v14m4-9v4',
  chart: 'M4 21v-7h3v7zM11 21V9h3v12zM18 21V3h3v18z',
  star: 'M12 2l2.5 7L22 12l-7.5 2.7L12 22l-2.8-7.3L2 12l7.2-3z',
};
function icon(n) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true" class="i ${n}"><path d="${icons[n] || icons.list}"/></svg>`;
}
const btn = (a, i, t = '', v = '', cls = '') =>
  `<button type="button" data-a="${a}" data-v="${esc(v)}" title="${esc(t)}" aria-label="${esc(t || a)}" class="${cls}">${i ? icon(i) : esc(t)}</button>`;
const pill = (a, t, v = '', i = '', cls = '') =>
  `<button type="button" data-a="${a}" data-v="${esc(v)}" class="pill ${cls}">${i ? icon(i) : ''}${esc(t)}</button>`;
const imgUrl = (s, n = 360) => {
  s = String(s || '').replace(/^http:/, 'https:');
  if (s.startsWith('cover/')) return s;
  if (!s.startsWith('https://')) return 'logo.png';
  return s.includes('music.126.net') && !s.includes('?') ? s + `?param=${n}y${n}` : s;
};
const img = (s, n, cl = '') =>
  `<img class="${cl}" loading="${n === 100 ? 'lazy' : 'eager'}" src="${esc(imgUrl(s, n))}" alt="">`;
const cover = (t) =>
  t?.al?.picUrl ||
  t?.album?.picUrl ||
  t?.picUrl ||
  t?.coverImgUrl ||
  t?.coverUrl ||
  t?.avatarUrl ||
  t?.artworkUrl;
const people = (t) => t?.ar || t?.artists || [t?.artist || t?.dj].filter(Boolean);
const artist = (t) =>
  people(t)
    .map((a) => a.name || a.nickname || a)
    .join(' / ') ||
  t?.creator?.nickname ||
  t?.description ||
  '';
const album = (t) => t?.al || t?.album || {};
const marked = (t, fallback = '') => (t?.mark & 1048576 ? '🅴 ' : '') + (t?.name || fallback);
const dur = (t) => (t?.dt || t?.duration || 0) / 1000;
const fmt = (x) => {
  x = Math.max(0, Math.floor(x || 0));
  return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const uniq = (list) => [...new Map(list.map((item) => [item.id, item])).values()];
const web = (msg) => window.chrome?.webview?.postMessage(msg);
const isTest = location.search === '?test';
const runtimeErrors = [];
if (isTest) {
  const recordError = (msg) => {
    if (msg !== 'loading scripts') runtimeErrors.push(String(msg).slice(0, 400));
    rpc('test', { report: { passed: false, error: String(msg).slice(0, 400) } }).catch(() => {});
  };
  window.addEventListener('error', (e) => recordError(e.message + ' ' + e.lineno));
  window.addEventListener('unhandledrejection', (e) => recordError(e.reason?.message));
  recordError('loading scripts');
}
const defaults = {
  theme: 'system',
  quality: 'exhigh',
  download: 'exhigh',
  volume: 0.63,
  volumeMode: 'system',
  spatialMode: 'automatic',
  speed: 1,
  loop: 1,
  shuffle: false,
  similar: false,
  mix: 'off',
  mixLast: 'smart',
  mixBars: 8,
  mixTail: 4,
  mixTempo: true,
  mixQuiet: true,
  mixStream: true,
  mixMaxTempo: 5,
  mixConfidence: 0.42,
  mixPreload: 90,
  mixFallback: 'crossfade',
  mixCurve: 'equalPower',
  fade: 8,
  eq: Array(10).fill(0),
  eqEnabled: false,
  eqPreset: 'flat',
  eqPreamp: 0,
  rememberPage: false,
  lastPage: 'lyrics',
  previousRestarts: true,
  sync: false,
  cache: 0,
  awake: 'lyrics',
  style: 'apple',
  melisma: true,
  flowSize: 27,
  motionPreset: 'appleMusic26',
  lyricWeight: 800,
  focusScale: 1.02,
  lineSpace: 48,
  focusY: 0.25,
  baseBlur: 0.8,
  distanceBlur: 1.05,
  dimAmount: 1,
  lyricHz: 60,
  lyricSource: 'automatic',
  lyricAMLL: true,
  lyricQQ: true,
  lyricCatalog: [],
  lyricSelected: '',
  followLyrics: true,
  followDelay: 3,
  delayPerLine: 21,
  delayIncrease: 5,
  followingDelay: 48,
  catchRatio: 0.97,
  chaseGradient: 0.7,
  settle: 0.74,
  snap: 260,
  movementBounce: true,
  bounceAmount: 0.26,
  bounceGradient: 0.85,
  scaleBounce: true,
  scaleDuration: 0.58,
  scaleAmount: 0.32,
  focusLead: 0,
  longMode: 'word',
  longThreshold: 950,
  expansion: 0.05,
  gradientWidth: 0.7,
  gradientReduction: 0.65,
  glowOnlyLong: true,
  glowPower: 1.6,
  romaScale: 0.65,
  romaAlpha: 0.9,
  romaRange: 'all',
  translationRange: 'all',
  translationScale: 0.65,
  translationAlpha: 0.9,
  duet: true,
  pseudoTiming: false,
  timedOffset: false,
  countdown: true,
  lift: 'word',
  glow: true,
  word: true,
  translate: true,
  roma: true,
  offset: 200,
  lyricSize: 29,
  blur: true,
  backdrop: 'mesh',
  backgroundMotion: 1,
  backgroundQuality: 'automatic',
  beat: false,
  shrink: true,
  miniLarge: false,
  recognitionSeconds: 6,
  recognitionSource: 'mic',
  skyAwake: true,
  skySize: 54,
  skyScale: 1.1,
  skyNext: 24,
  skyGap: 14,
  skyWidth: 0.64,
  skyPreview: 0.48,
  skyAmbient: 44,
  skyChars: 4,
  skyLimit: 16,
  skyOpacity: 1,
  skyBlur: 1,
  skyTilt: 8,
  skyDrift: 1,
  tapSeek: true,
  longPressShare: true,
  cacheQuality: 'exhigh',
  pv: 0,
  pvEngine: 'auto',
  pvCustomized: false,
  pvSpeed: 1,
  pvPower: 1,
  floatLocked: false,
  floatTranslate: true,
  floatNext: true,
  floatAlign: 'left',
  floatWeight: 700,
  floatEffect: 'shadow',
  floatScale: 1,
  floatInk: 1,
  floatGap: 6,
  floatBack: 'transparent',
  floatAlpha: 0.82,
  floatBlur: 24,
  floatCorner: 16,
  notifyLyrics: false,
  notifyArtwork: true,
  notifyForeground: true,
  notifyBackground: true,
  notifyDismiss: true,
  notifyTitle: '{歌名}',
  notifySubtitle: true,
  notifyArtist: '{作者}',
  notifyContent: 'translation',
  notifyFallback: false,
  home: ['daily', 'lists', 'new', 'tailored', 'albums', 'podcasts'],
  hidden: [],
  intro: false,
  autoUpdate: true,
  clipboardOnLaunch: false,
  searchSuggestions: true,
  startHeart: false,
  trackArtwork: true,
  showPlayCount: true,
  source: 'netease',
  area: 0,
};
let prefs = { ...defaults },
  queue = [],
  heartModeEnabled = false,
  current = -1,
  historyList = [],
  recentStarts = [],
  tracks = [],
  liked = new Set(),
  profile = null,
  accountLists = [],
  historyPages = [],
  route = {},
  pageToken = 0,
  playingList = [],
  selected = new Set(),
  downloadTasks = [],
  searches = [],
  counts = {},
  version,
  saveJob,
  savePending = Promise.resolve(),
  pendingSearch,
  modalId = 0,
  available = 0;
let toastJob;
const actions = {},
  levels = {
    standard: '标准',
    exhigh: '高品质',
    lossless: '无损',
    hires: 'Hi-Res',
    jyeffect: '高清环绕声',
    sky: '沉浸环绕声',
    jymaster: '超清母带',
  };
const panel = $('#panel'),
  page = $('#page'),
  dialog = $('dialog'),
  pop = $('#pop');
function toast(msg, ms = 3400) {
  let t = $('#toast');
  (dialog.open ? dialog : preferences.open ? preferences : document.body).append(t);
  clearTimeout(toastJob);
  t.textContent = String(msg);
  t.hidden = false;
  toastJob = setTimeout(() => (t.hidden = true), ms);
}
function problem(err) {
  if (isTest) {
    runtimeErrors.push(String(err.message || err).slice(0, 160));
    rpc('test', { report: { passed: false, error: String(err.stack || err).slice(0, 320) } }).catch(() => {});
  }
  toast(err.message || err, 4700);
  if (isTest) console.error(err);
}
async function rpc(op, args = {}, keepalive = false) {
  const resp = await fetch('rpc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Kotobuki': '1' },
    body: JSON.stringify({ op, ...args }),
    keepalive,
  });
  if (!resp.ok) throw Error('无法连接本地播放器');
  let v = await resp.json();
  if (v.error) throw Error(v.error);
  return v.ok;
}
async function api(path, data = {}, mode = 'e+', raw = false) {
  const d = await rpc('api', { path: '/api/' + path, data, mode });
  if (!raw && d.code != null && ![200, 201].includes(+d.code))
    throw Error(
      [301, 302, 401].includes(+d.code)
        ? '请先登录网易云音乐'
        : (d.message || d.msg || '服务暂不可用') + ` (${d.code})`,
    );
  return d;
}
function persist(now = false) {
  clearTimeout(saveJob);
  if (!now) {
    saveJob = setTimeout(() => persist(true), 280);
    return;
  }
  const state = {
    prefs: { ...prefs, ...togetherRoom.saved },
    queue: queue.map(snapshotTrack),
    heartModeEnabled,
    originalOrder: queueOrder(),
    current,
    historyList: historyList.map(snapshotTrack),
    recentStarts,
    counts,
    searches,
    position: loadedId === nowTrack()?.id ? audio.currentTime : resumeAt,
  };
  return (savePending = savePending
    .catch(() => {})
    .then(() => rpc('save', { state }))
    .catch(problem));
}
function snapshotTrack(t) {
  if (!t.local) return t;
  const { lyrics, lyricData, ...track } = t;
  return track;
}
function modal(title, html, wide = false) {
  cancelLogin();
  modalId++;
  $('#modal').innerHTML =
    `<div class="modalHead"><h2>${esc(title)}</h2>${btn('dismiss', 'close', '关闭')}</div>${html}`;
  dialog.classList.remove('accountSheet', 'onboarding', 'loginSheet', 'roomSheet', 'messageSheet');
  dialog.classList.toggle('wide', wide);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  return modalId;
}
function showPop(target, contents) {
  pop.innerHTML = contents;
  pop.hidden = false;
  let rect = target.getBoundingClientRect();
  pop.style.left =
    Math.max(8, Math.min(innerWidth - pop.offsetWidth - 10, rect.right - pop.offsetWidth)) + 'px';
  pop.style.top = Math.max(8, Math.min(innerHeight - pop.offsetHeight - 8, rect.bottom + 6)) + 'px';
}
const loading = '<div class="status"><i class="spinner"></i>正在加载…</div>';
const empty = (msg = '这里还没有内容', buttons = '') =>
  `<div class="status">${icon('list')}<span>${esc(msg)}</span>${buttons}</div>`;
const fail = (e) =>
  empty(e.message || e, pill('reload', '重试') + (!profile ? pill('account', '登录网易云音乐') : ''));
const navItems = {
  search: ['search', '搜索'],
  home: ['home', '主页'],
  discover: ['grid', '新发现'],
  podcasts: ['radio', '广播'],
  liked: ['heart', '收藏歌曲'],
  playlists: ['list', '收藏歌单'],
  albums: ['album', '收藏专辑'],
  artists: ['user', '关注歌手'],
  subscriptions: ['mic', '订阅播客'],
  local: ['folder', '本地音乐'],
  downloads: ['circleDownload', '下载'],
  cloud: ['cloud', '云盘'],
  history: ['clock', '最近播放'],
};
function nav() {
  const list = $('nav'),
    scroll = list.scrollTop;
  const parent = [route, ...historyPages.slice().reverse()].find((r) => Object.hasOwn(navItems, r.name));
  const active = route.name === 'messages' ? 'messages' : parent?.name || 'home';
  $('#messageTools').hidden = true;
  $('#localTools').hidden = route.name !== 'local';
  $('#search').hidden = route.name !== 'search';
  if (route.name === 'search') {
    const select = $('#searchSource');
    select.innerHTML = Object.entries(sources)
      .map(([key, name]) => `<option value="${esc(key)}">${esc(name)}</option>`)
      .join('');
    select.value = prefs.source;
    select.onchange = () => dispatch('source', select.value);
    $('#query').value = route.arg.q || '';
  }
  $('#navigateBack').hidden =
    (Object.hasOwn(navItems, route.name) && !(route.name === 'discover' && route.arg.cat)) ||
    !historyPages.length;
  page.dataset.view = route.name;
  list.innerHTML = Object.entries(navItems)
    .map(
      ([k, [i, t]]) =>
        `${k === 'liked' ? '<h5>音乐库</h5>' : ''}${prefs.hidden.includes(k) ? '' : `<button data-a="nav" data-v="${k}" title="${t}" class="${active === k ? 'active' : ''}">${icon(i)}${t}</button>`}`,
    )
    .join('');
  list.scrollTop = scroll;
  navSelection();
  $('#me').innerHTML =
    `<button data-a="account" class="person" title="账户">${profile ? img(profile.avatarUrl, 80) : '<span class="avatar">洛</span>'}<b>${esc(profile?.nickname || '未登录')}</b></button>${btn('appMenu', 'more', '更多与设置')}`;
}
function navSelection() {
  const list = $('nav');
  if (!list) return;
  const active = $('.active', list);
  if (!active) {
    list.style.removeProperty('--selection-opacity');
    return;
  }
  list.style.setProperty('--selection-opacity', 1);
  list.style.setProperty('--selection-offset', active.offsetTop + 'px');
  list.style.setProperty('--selection-height', active.offsetHeight + 'px');
}
window.addEventListener('resize', () => {
  if (!document.body.classList.contains('resizing')) navSelection();
});
function heading(title, tools = '') {
  return `<header><h1>${esc(title)}</h1><div class="tools">${tools}</div></header>`;
}
function go(name, arg = {}, replace = false) {
  if (name === 'settings') return openSettings(arg.tab);
  settingsToken++;
  if (preferences.open) preferences.close();
  if (!replace && route.name) {
    historyPages.push({ ...route, scroll: $('main').scrollTop });
    if (historyPages.length > 40) historyPages.shift();
  }
  return render({ name, arg });
}
async function render(r, backwards = false) {
  const seq = ++pageToken;
  messages.clear();
  route = r;
  selected.clear();
  playingList = [];
  pop.hidden = true;
  $('#suggest').hidden = true;
  nav();
  // Keep the previous frame on fast navigations. Avoid a one-frame spinner flash.
  const begin = motion.leavePage(page, backwards);
  page.inert = true;
  const spinner = setTimeout(() => {
    if (seq !== pageToken) return;
    $('main').scrollTop = 0;
    page.innerHTML = heading(navItems[r.name]?.[1] || '音乐') + loading;
    motion.enterPage(page, backwards);
  }, 160);
  try {
    if (r.name === 'home') {
      await begin;
      if (seq !== pageToken) return;
    }
    const html = await views[r.name](r.arg, seq);
    await begin;
    if (seq !== pageToken) return;
    page.innerHTML = html;
    if (r.name === 'messages') messages.mount();
    if (r.name === 'song') songPage.mount();
    if (r.name === 'local') localMusic.mount();
    markPlaying();
    $('main').scrollTop = r.scroll || 0;
    if (r.name === 'downloads') showJobs();
  } catch (e) {
    if (seq === pageToken) page.innerHTML = heading(navItems[r.name]?.[1] || '音乐') + fail(e);
  } finally {
    clearTimeout(spinner);
    if (seq === pageToken) {
      page.inert = false;
      motion.enterPage(page, backwards);
    }
  }
}
Object.assign(actions, {
  nav: async (v) => {
    await go(v);
    if (v === 'search' && route.name === 'search') $('#query').focus();
  },
  window: (v) => {
    if (isMini() && v === 'close') return actions.mini();
    if (isMini() && v === 'zoom') return actions.miniArt();
    web(v);
  },
  appMenu: (_, b) =>
    showPop(
      b,
      pill('settings', '设置', '', 'settings') +
        (profile ? pill('myProfile', '个人主页', '', 'user') : '') +
        pill('nav', '私信', 'messages', 'chat') +
        pill('nav', '排行榜', 'charts', 'chart') +
        pill('category', '歌单分类', '推荐歌单', 'grid') +
        pill('nav', '新碟上架', 'newAlbums', 'album') +
        pill('nav', '个性化新歌', 'personal', 'music') +
        pill('together', '一起听', '', 'radio') +
        pill('recognize', '听歌识曲', '', 'mic') +
        pill('sleepTimer', sleepTimer.deadline ? '定时关闭（已开启）' : '定时关闭', '', 'clock') +
        pill('mini', '迷你播放器', '', 'mini') +
        pill('floating', '桌面歌词', '', 'lyrics'),
    ),
  myProfile: () => profile && go('profile', { id: profile.userId }),
  back: () => render(historyPages.pop() || { name: 'home', arg: {} }, true),
  reload: () => render(route),
  dismiss: () => dialog.close(),
  open: (id) => rpc('open', { id }),
  settings: () => go('settings'),
  resetSearch: () => {
    searches = [];
    persist();
    render(route);
  },
});
async function dispatch(a, v = '', b) {
  try {
    if (actions[a]) return await actions[a](v, b);
  } catch (e) {
    problem(e);
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-a]');
  if (!e.target.closest('#suggest')) $('#suggest').hidden = true;
  if (!e.target.closest('#pop') || b) pop.hidden = true;
  if (b && !b.disabled) dispatch(b.dataset.a, b.dataset.v, b);
});
document.addEventListener(
  'error',
  (e) => {
    if (e.target instanceof HTMLImageElement && !e.target.src.endsWith('logo.png')) e.target.src = 'logo.png';
  },
  true,
);
dialog.addEventListener('close', () => {
  (preferences.open ? preferences : document.body).append($('#toast'));
  if (!dialog.open) {
    cancelLogin();
    modalId++;
    $('#modal').replaceChildren();
  }
});
dialog.addEventListener('cancel', (e) => {
  if (dialog.matches('.onboarding,.savingLogin')) e.preventDefault();
});
dialog.addEventListener('click', (e) => {
  if (e.target === dialog && !dialog.matches('.onboarding,.savingLogin')) dialog.close();
});
document.addEventListener('keydown', (e) => {
  if (preferences.open || e.defaultPrevented || e.isComposing) return;
  if (e.key === 'Escape') {
    if (!pop.hidden) {
      e.preventDefault();
      pop.hidden = true;
      return;
    }
    if (dialog.open) return;
    if (isMini()) {
      if (miniMode) miniTogglePanel('');
      else actions.mini();
    } else if (immersiveOpen) full(false);
    else if (!panel.hidden) side('');
    else $('#suggest').hidden = true;
  }
  if (dialog.open || e.target.matches('input,textarea,select,[contenteditable]')) return;
  if (e.ctrlKey && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    if (isMini()) return;
    if (immersiveOpen) full(false);
    if (route.name === 'local' && $('#localQuery')) $('#localQuery').focus();
    else if (route.name === 'search') $('#query').focus();
    else dispatch('nav', 'search');
    return;
  }
  if (e.ctrlKey && e.code === 'Comma') {
    e.preventDefault();
    if (isMini()) return;
    if (immersiveOpen) full(false);
    dispatch('settings');
    return;
  }
  const a = {
    Space: 'toggle',
    ArrowRight: e.ctrlKey ? 'next' : 'forward',
    ArrowLeft: e.ctrlKey ? 'prev' : 'rewind',
    ArrowUp: 'louder',
    ArrowDown: 'quieter',
    KeyL: 'lyrics',
    KeyQ: 'queue',
    KeyM: 'mini',
    KeyF: 'full',
  }[e.code];
  if (a && !e.altKey) {
    e.preventDefault();
    dispatch(a);
  }
  if (e.altKey && e.key === 'ArrowLeft') dispatch('back');
});
$('#search').onsubmit = (e) => {
  e.preventDefault();
  dispatch('search', $('#query').value.trim());
};
let suggestionRequest = 0;
function cancelSuggestions() {
  suggestionRequest++;
  clearTimeout(pendingSearch);
  $('#suggest').hidden = true;
}
$('#query').oninput = () => {
  const q = $('#query').value.trim();
  cancelSuggestions();
  if (!prefs.searchSuggestions || !q || togetherRoom.isLink(q) || prefs.source !== 'netease') return;
  const request = suggestionRequest;
  pendingSearch = setTimeout(async () => {
    const list = await api('search/suggest/keyword', { s: q }, 'w+')
      .then((r) => r.result?.allMatch || [])
      .catch(() => []);
    if (
      request !== suggestionRequest ||
      !prefs.searchSuggestions ||
      prefs.source !== 'netease' ||
      $('#query').value.trim() !== q ||
      document.activeElement !== $('#query')
    )
      return;
    const box = $('#suggest');
    box.innerHTML = [...new Set(list.map((i) => i.keyword))]
      .slice(0, 8)
      .map((k) => pill('search', k, k, 'search'))
      .join('');
    const anchor = $('#search').getBoundingClientRect();
    box.style.top = anchor.bottom + 5 + 'px';
    box.style.left = Math.max(6, anchor.right - 290) + 'px';
    box.hidden = !box.innerHTML;
  }, 250);
};
function applyTheme() {
  const custom = prefs.motionPreset === 'custom' && prefs.style === 'apple';
  document.body.classList.toggle('customFlow', custom && !prefs.melisma);
  document.body.classList.toggle('customBlur', custom);
  document.body.classList.toggle('focusRoma', prefs.romaRange === 'focused');
  document.body.classList.toggle('focusTranslation', prefs.translationRange === 'focused');
  document.body.classList.toggle('onlyLong', prefs.glowOnlyLong);
  for (const [name, value] of Object.entries({
    'roman-size': prefs.romaScale + 'em',
    'roman-alpha': prefs.romaAlpha,
    'lyric-weight': prefs.lyricWeight,
    'focus-scale': prefs.focusScale,
    'custom-gap': prefs.lineSpace / 2 + 'px',
    'base-blur': prefs.baseBlur + 'px',
    'far-blur': prefs.baseBlur * (prefs.melisma ? 2 : 1 + prefs.distanceBlur) + 'px',
    'line-dim': 1 - 0.6 * prefs.dimAmount,
    'focus-curve': motion.bounceCurve(prefs.scaleBounce ? prefs.scaleAmount : 0),
    'focus-duration': prefs.scaleDuration + 's',
    'glow-power': prefs.glowPower,
    feather: 100 * prefs.gradientWidth * (1 - prefs.gradientReduction) + '%',
  }))
    document.documentElement.style.setProperty('--' + name, value);
  document.documentElement.dataset.theme = prefs.theme;
  document.body.classList.toggle('trackArtwork', !!prefs.trackArtwork);
  document.body.classList.toggle('showPlayCount', !!prefs.showPlayCount);
  document.documentElement.style.setProperty('--size', prefs.lyricSize + 'px');
  document.documentElement.style.setProperty('--size-factor', prefs.lyricSize / defaults.lyricSize);
  document.documentElement.style.setProperty('--flow-size', prefs.flowSize + 'px');
  document.documentElement.style.setProperty('--translation-size', prefs.translationScale + 'em');
  document.documentElement.style.setProperty('--translation-alpha', prefs.translationAlpha);
  document.body.classList.toggle('melisma', prefs.melisma && prefs.style === 'apple');
  document.body.classList.toggle('moving', prefs.blur);
  document.body.classList.toggle('glow', prefs.glow);
  document.body.dataset.lift = prefs.lift;
  document.body.dataset.style = prefs.style;
  document.body.dataset.shrink = prefs.shrink ? 'on' : 'off';
  document.documentElement.style.setProperty('--power', prefs.pvPower);
  document.documentElement.style.setProperty('--pvSpeed', (prefs.pvSpeed ? 1 / prefs.pvSpeed : 0) + 's');
}
async function boot() {
  $$('[data-icon]').forEach((b) => (b.innerHTML = icon(b.dataset.icon)));
  const data = await rpc('init');
  version = data.version;
  tracks = data.tracks;
  await localMusic.load();
  const st = data.state || {};
  prefs = { ...structuredClone(defaults), ...st.prefs };
  graphicEQ.restore(prefs, st.prefs);
  if (st.prefs && !Object.hasOwn(st.prefs, 'volumeMode')) prefs.volumeMode = 'independent';
  if (typeof prefs.awake === 'boolean') prefs.awake = prefs.awake ? 'player' : 'disabled';
  if (isTest) prefs.volumeMode = 'independent';
  backdrop.setLowPower(data.lowPower);
  if (st.prefs && !Object.hasOwn(st.prefs, 'floatAlpha') && Number.isFinite(st.prefs.opacity)) {
    prefs.floatAlpha = Math.min(1, Math.max(0, st.prefs.opacity));
    if (prefs.floatAlpha !== 0.86) prefs.floatBack = 'dark';
    delete prefs.opacity;
  }
  // Migrate an existing user's size, timing and word choices once.
  if (st.prefs && !Object.hasOwn(st.prefs, 'melisma')) {
    if (st.prefs.lyricSize && st.prefs.lyricSize !== 29) prefs.flowSize = Math.max(20, st.prefs.lyricSize);
    prefs.timedOffset = true;
    prefs.pseudoTiming = true;
  }
  prefs.fade = Math.min(20, Math.max(3, prefs.fade));
  for (const s of data.sources || []) registerSource(s);
  if (!Object.hasOwn(sources, prefs.source)) prefs.source = 'netease';
  restoreQueue(st);
  historyList = st.historyList || [];
  recentStarts = st.recentStarts || [];
  searches = st.searches || [];
  counts = st.counts || {};
  resumeAt = st.position || 0;
  applyTheme();
  const viewerLoaded = textPV.load(data.textPV);
  if (isTest) await viewerLoaded;
  $('#edges').innerHTML = ['n', 's', 'e', 'w', 'nw', 'ne', 'se', 'sw']
    .map((edge) => `<i data-edge="${edge}"></i>`)
    .join('');
  $('#edges').onmousedown = (e) => {
    if (e.button === 0 && e.target.dataset.edge) {
      e.preventDefault();
      web('edge-' + e.target.dataset.edge);
    }
  };
  // Fallback for WebView2 runtimes without non-client app regions.
  $('#frame').onmousedown = (e) => {
    if (e.button === 0 && e.target === $('#frame')) web(e.detail === 2 ? 'zoom' : 'move-window');
  };
  measureShelves();
  initPlayer();
  if (!isTest) web('lyrics-restore');
  nav();
  go('home');
  if (data.logged) loadAccount().catch(problem);
  if (!prefs.intro && !isTest) onboarding();
  if (!isTest) launchPrompts().catch(() => {});
  if (isTest) await loadScript('test.js');
}
const scripts = new Map();
function loadScript(src) {
  if (!scripts.has(src))
    scripts.set(
      src,
      new Promise((ok, no) => {
        let s = document.createElement('script');
        s.src = src;
        s.onload = () => ok();
        s.onerror = () => no(Error('组件加载失败'));
        document.head.append(s);
      }),
    );
  return scripts.get(src);
}
window.addEventListener('unhandledrejection', (e) => problem(e.reason));
window.addEventListener('pagehide', () => {
  lyricNotices.clear();
  reportEnd();
  persist(true);
});
