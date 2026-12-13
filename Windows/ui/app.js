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
  user: 'M17 8a5 5 0 1 1-10 0 5 5 0 1 1 10 0M3 21a9 7 0 0 1 18 0Z',
  close: 'M6 6l12 12M18 6 6 18',
  back: 'M15 5l-7 7 7 7',
  next: 'M5 5l10 7-10 7zM18 5h1v14h-1z',
  prev: 'M19 5 9 12l10 7zM5 5h1v14H5z',
  play: 'M6 4.5q0-2 2-1L21 11q1.5 1 0 2L8 20.5q-2 1-2-1Z',
  pause: 'M5 4h4v16H5zM15 4h4v16h-4z',
  repeat: 'M17 2l4 4-4 4M21 6H7q-4 0-4 5M7 14l-4 4 4 4M3 18h14q4 0 4-5',
  shuffle: 'M3 6h1c7 0 8 12 15 12h2l-3-3m3 3-3 3M3 18q4 0 6-4M14 9q2-3 5-3h2l-3-3m3 3-3 3',
  vol: 'M3 9h4l5-5v16l-5-5H3zM15 8q4 4 0 8M18 5q7 7 0 14',
  mute: 'M3 9h4l5-5v16l-5-5H3zM16 10l5 5m0-5-5 5',
  queue: 'M3 5h18M3 12h18M3 19h18',
  lyrics: 'M4 3h16a2 2 0 0 1 2 2v12H11l-6 4v-4H2V5a2 2 0 0 1 2-2zM8 8v3h2v-1M14 8v3h2v-1',
  more: 'M5 12h.1m6.9 0h.1m6.9 0h.1',
  mini: 'M2 4h20v16H2zM11 11h8v6h-8z',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  plus: 'M12 4v16M4 12h16',
  check: 'M4 12l5 5L20 6',
  album: 'M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0M15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
  calendar: 'M3 6h18v15H3zM7 3v6m10-6v6M3 11h18M8 15h.1m4 0h.1m4 0h.1M8 18h.1m4 0h.1',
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
const dur = (t) => (t?.dt || t?.duration || 0) / 1000;
const fmt = (x) => {
  x = Math.max(0, Math.floor(x || 0));
  return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const uniq = (list) => [...new Map(list.map((item) => [item.id, item])).values()];
const web = (msg) => window.chrome?.webview?.postMessage(msg);
const isTest = location.search === '?test',
  overlay = location.search === '?overlay';
if (isTest) {
  const recordError = (msg) =>
    rpc('test', { report: { passed: false, error: String(msg).slice(0, 400) } }).catch(() => {});
  window.addEventListener('error', (e) => recordError(e.message + ' ' + e.lineno));
  window.addEventListener('unhandledrejection', (e) => recordError(e.reason?.message));
  recordError('loading scripts');
}
const defaults = {
  theme: 'system',
  quality: 'exhigh',
  download: 'exhigh',
  volume: 0.63,
  speed: 1,
  loop: 1,
  shuffle: false,
  similar: false,
  mix: 'off',
  fade: 5,
  eq: Array(10).fill(0),
  sync: false,
  cache: 0,
  awake: false,
  style: 'apple',
  lift: 'word',
  glow: true,
  word: true,
  translate: true,
  roma: false,
  offset: 0,
  lyricSize: 29,
  blur: true,
  backdrop: 'mesh',
  beat: false,
  pv: 0,
  pvSpeed: 1,
  pvPower: 1,
  opacity: 0.86,
  home: ['daily', 'lists', 'new', 'albums', 'podcasts'],
  hidden: [],
  intro: false,
  autoUpdate: false,
  source: 'netease',
  area: 0,
};
let prefs = { ...defaults },
  queue = [],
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
    exhigh: '极高',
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
  (dialog.open ? dialog : document.body).append(t);
  clearTimeout(toastJob);
  t.textContent = String(msg);
  t.hidden = false;
  toastJob = setTimeout(() => (t.hidden = true), ms);
}
function problem(err) {
  if (isTest)
    rpc('test', { report: { passed: false, error: String(err.stack || err).slice(0, 320) } }).catch(() => {});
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
  if (overlay) return;
  clearTimeout(saveJob);
  if (!now) {
    saveJob = setTimeout(() => persist(true), 280);
    return;
  }
  const state = {
    prefs,
    queue,
    current,
    historyList,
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
function modal(title, html, wide = false) {
  modalId++;
  $('#modal').innerHTML =
    `<div class="modalHead"><h2>${esc(title)}</h2>${btn('dismiss', 'close', '关闭')}</div>${html}`;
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
  home: ['home', '主页'],
  discover: ['grid', '新发现'],
  podcasts: ['radio', '广播'],
  charts: ['chart', '排行榜'],
  liked: ['heart', '收藏歌曲'],
  playlists: ['list', '我的歌单'],
  albums: ['album', '收藏专辑'],
  artists: ['user', '关注歌手'],
  subscriptions: ['mic', '订阅播客'],
  local: ['folder', '本地音乐'],
  downloads: ['download', '下载'],
  cloud: ['cloud', '云盘'],
  history: ['history', '最近播放'],
  messages: ['chat', '私信'],
};
function nav() {
  const list = $('nav'),
    scroll = list.scrollTop;
  list.innerHTML = Object.entries(navItems)
    .map(
      ([k, [i, t]]) =>
        `${k === 'liked' ? '<h5>音乐库</h5>' : ''}${prefs.hidden.includes(k) ? '' : `<button data-a="nav" data-v="${k}" title="${t}" class="${route.name === k ? 'active' : ''}">${icon(i)}${t}</button>`}`,
    )
    .join('');
  list.scrollTop = scroll;
  navSelection();
  $('#me').innerHTML =
    `<button data-a="account" class="person">${profile ? img(profile.avatarUrl, 80) : icon('user')}<b>${esc(profile?.nickname || '登录网易云音乐')}</b></button>${btn('settings', 'settings', '设置')}`;
}
function navSelection() {
  const list = $('nav'),
    active = $('.active', list);
  if (!active) {
    list.style.removeProperty('--selection-opacity');
    return;
  }
  list.style.setProperty('--selection-opacity', 1);
  list.style.setProperty('--selection-offset', active.offsetTop + 'px');
  list.style.setProperty('--selection-height', active.offsetHeight + 'px');
}
window.addEventListener('resize', () => {
  if (!overlay && !document.body.classList.contains('resizing')) navSelection();
});
function heading(title, tools = '') {
  return `<header>${historyPages.length ? btn('back', 'back', '返回') : ''}<h1>${esc(title)}</h1><div class="tools">${tools}</div></header>`;
}
function go(name, arg = {}, replace = false) {
  if (!replace && route.name) {
    historyPages.push({ ...route, scroll: $('main').scrollTop });
    if (historyPages.length > 40) historyPages.shift();
  }
  return render({ name, arg });
}
async function render(r, backwards = false) {
  const seq = ++pageToken;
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
  nav: (v) => go(v),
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
  document.body.append($('#toast'));
  if (!dialog.open) {
    modalId++;
    $('#modal').replaceChildren();
  }
});
dialog.addEventListener('click', (e) => {
  if (e.target === dialog) dialog.close();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!pop.hidden) {
      e.preventDefault();
      pop.hidden = true;
      return;
    }
    if (dialog.open) return;
    if (immersiveOpen) full(false);
    else if (!panel.hidden) side('');
    else $('#suggest').hidden = true;
  }
  if (dialog.open || e.target.matches('input,textarea,select,[contenteditable]')) return;
  if (e.ctrlKey && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    $('#query').focus();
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
$('#query').oninput = () => {
  let q = $('#query').value.trim();
  clearTimeout(pendingSearch);
  $('#suggest').hidden = true;
  if (!q) return;
  pendingSearch = setTimeout(async () => {
    const list = await api('search/suggest/keyword', { s: q }, 'w+')
      .then((r) => r.result?.allMatch || [])
      .catch(() => []);
    if ($('#query').value.trim() !== q || document.activeElement !== $('#query')) return;
    const box = $('#suggest');
    box.innerHTML = [...new Set(list.map((i) => i.keyword))]
      .slice(0, 8)
      .map((k) => pill('search', k, k, 'search'))
      .join('');
    box.style.top = $('#search').getBoundingClientRect().bottom + 5 + 'px';
    box.hidden = !box.innerHTML;
  }, 250);
};
function applyTheme() {
  document.documentElement.dataset.theme = prefs.theme;
  document.documentElement.style.setProperty('--size', prefs.lyricSize + 'px');
  document.documentElement.style.setProperty('--opacity', prefs.opacity);
  document.body.classList.toggle('moving', prefs.blur);
  document.body.classList.toggle('glow', prefs.glow);
  document.body.dataset.lift = prefs.lift;
  document.body.dataset.style = prefs.style;
  document.documentElement.style.setProperty('--power', prefs.pvPower);
  document.documentElement.style.setProperty('--pvSpeed', 1 / prefs.pvSpeed + 's');
}
async function boot() {
  $$('[data-icon]').forEach((b) => (b.innerHTML = icon(b.dataset.icon)));
  const data = await rpc('init');
  version = data.version;
  tracks = data.tracks;
  const st = data.state || {};
  prefs = { ...defaults, ...st.prefs };
  for (const s of data.sources || []) registerSource(s);
  if (!Object.hasOwn(sources, prefs.source)) prefs.source = 'netease';
  queue = st.queue || [];
  current = st.current ?? -1;
  historyList = st.historyList || [];
  recentStarts = st.recentStarts || [];
  searches = st.searches || [];
  counts = st.counts || {};
  resumeAt = st.position || 0;
  applyTheme();
  if (overlay) {
    startOverlay();
    return;
  }
  initPlayer();
  nav();
  go('home');
  if (data.logged)
    loadAccount()
      .then(() => {
        if (route.name === 'home') render(route);
      })
      .catch(problem);
  if (!prefs.intro && !isTest) {
    modal(
      '欢迎使用 Kotobuki',
      `<div class="welcome"><img src="logo.png"><h2>MeloX 桌面音乐</h2><p>搜索歌曲，或从电脑导入音乐。登录网易云音乐后可以同步歌单与收藏。</p><div class="row">${pill('welcome', '先听听看')}${pill('welcome', '登录网易云音乐', 'login', '', 'primary')}</div></div>`,
    );
    prefs.intro = true;
    persist();
  }
  if (prefs.autoUpdate) checkUpdate(false).catch(() => {});
  if (isTest) await loadScript('test.js');
}
actions.welcome = (v) => {
  if (v) actions.account();
  else dialog.close();
};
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
  if (!overlay) {
    reportEnd();
    persist(true);
  }
});
