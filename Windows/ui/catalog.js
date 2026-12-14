'use strict';
const views = {},
  providers = {},
  sources = { netease: '网易云音乐', library: '音乐库', qq: 'QQ 音乐', itunes: 'iTunes 试听' },
  types = { 1: '歌曲', 10: '专辑', 100: '歌手', 1000: '歌单', 1009: '播客', 2000: '播客节目' };
const homeLabels = {
  daily: '专属精选推荐',
  lists: '推荐歌单',
  new: '最近播放',
  tailored: '根据你的喜好为你推荐',
  albums: '新碟上架',
  podcasts: '根据你听过的热门节目推荐',
  trending: '近期云村热播',
  regional: '你所在地区最近的热门歌曲',
  tailoredSongs: '个性化歌曲推荐',
  radarLists: '你的雷达歌单',
  roam: '从你喜欢的歌开始漫游',
  favorites: '根据你喜爱的歌曲推荐',
  chart: '排行榜',
  saved: '我的歌单',
  hot: '热门歌手',
};
let cardsData = new Map(),
  serial = 0,
  groupData = [],
  detailData = null;
const ref = (data) => {
  let id = String(++serial);
  cardsData.set(id, data);
  if (cardsData.size > 18000) cardsData.delete(cardsData.keys().next().value);
  return id;
};
const subset = (a, i = 6) => (a || []).filter(Boolean).slice(0, i);
function simpleSong(s) {
  let a = album(s);
  return {
    id: s.id,
    name: s.name || s.songName || s.title,
    aliases: Array.isArray(s.alia) ? s.alia : s.aliases,
    ar: people(s).map((x) => ({ id: x.id, name: x.name || x })),
    al: { id: a.id, name: a.name || a.title, picUrl: cover(s), mark: a.mark },
    dt: s.dt || s.duration,
    fee: s.fee,
    mark: s.mark,
    source: s.source,
    extra: s.extra,
    provider: s.provider,
    cloud: s.cloud,
    cloudId: s.cloudId,
    isCloudUpload: s.isCloudUpload ?? s._meloxCloudUpload ?? (s.cd == null && s.pc != null),
    trackId: s.trackId,
    program: s.program,
  };
}
function program(p) {
  return {
    ...simpleSong(p.mainSong || {}),
    id: p.mainSong?.id || null,
    extra: {
      name: p.name,
      description: p.description,
      program: p.id,
      radioId: p.radio?.id,
      radioName: p.radio?.name,
      host: p.dj?.nickname || p.radio?.dj?.nickname,
      date: p.createTime,
      plays: p.listenerCount,
      likes: p.likedCount,
      comments: p.commentCount,
    },
    name: p.name,
    program: p.id,
    ar: [{ name: p.radio?.name || p.dj?.nickname || '播客' }],
    al: { picUrl: p.coverUrl || p.radio?.picUrl, name: p.radio?.name },
    dt: p.duration || p.mainSong?.dt || p.mainSong?.duration,
  };
}
async function details(ids, known = [], batchSize = 300) {
  let byId = new Map(known.map((x) => [String(x.id), x])),
    missing = ids.filter((id) => !byId.has(String(id)));
  for (let i = 0; i < missing.length; i += batchSize) {
    let r = await api(
      'v3/song/detail',
      { c: JSON.stringify(missing.slice(i, i + batchSize).map((id) => ({ id }))) },
      'w+',
    );
    for (let s of r.songs || []) byId.set(String(s.id), s);
  }
  return ids
    .map((id) => byId.get(String(id)))
    .filter(Boolean)
    .map(simpleSong);
}
const installed = new Map();
function registerSource(v) {
  installed.set(v.key, v.manifest);
  sources[v.key] = v.manifest.name;
}
function isolatedCall(key, method, args) {
  return new Promise((res, rej) => {
    const worker = new Worker('custom/' + key);
    const timer = setTimeout(() => {
      worker.terminate();
      rej(Error('音源响应超时'));
    }, 7000);
    worker.onmessage = ({ data }) => {
      clearTimeout(timer);
      worker.terminate();
      try {
        if (data.error) throw Error(data.error);
        res(JSON.parse(data.value));
      } catch (e) {
        rej(e);
      }
    };
    worker.onerror = (e) => {
      clearTimeout(timer);
      worker.terminate();
      rej(Error(e.message || '音源运行失败'));
    };
    worker.postMessage({ method, args });
  });
}
async function sourceCall(key, method, args) {
  const external = installed.get(key);
  if (!external && !['itunes', 'qq'].includes(key)) throw Error('请重新安装该音乐源');
  if (!external && !providers[key]) {
    await loadScript(`${key}.js`);
    providers[key] = globalThis.sourcePlugin;
  }
  let plugin = providers[key],
    ctx = {
      apiVersion: external?.apiVersion || (key === 'qq' ? 2 : 1),
      storage: {},
      config: {},
      readOnlyStorage: true,
    };
  let fn = method,
    params = [args];
  for (let i = 0; i < 16; ++i) {
    ctx.secureRandomBase64 = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(256))));
    const out = external ? await isolatedCall(key, fn, [...params, ctx]) : plugin[fn](...params, ctx);
    if (out.error || out.result?.error) throw Error(`${sources[key]} · ${out.error || out.result.error}`);
    if (!out.request) return out.result || out;
    const resp = await rpc('provider', { id: key, request: out.request });
    fn = 'onResponse';
    params = [method, resp, out.state ?? null];
  }
  throw Error('音源请求次数过多');
}
async function providerSearch(key, q, offset = 0) {
  try {
    const r = await sourceCall(key, 'catalog.search', { query: q, type: 'track', limit: 50, offset });
    return (r.items || []).map((x) => x.track || x);
  } catch (e) {
    if (key !== 'qq' || !e.message.includes('UNAVAILABLE')) throw e;
    const d = await sourceCall(key, 'feature.invoke', {
      feature: 'discovery',
      action: 'searchSuggestions',
      parameters: { query: q },
    });
    const found = uniq((d.items || []).filter((x) => x.type === 'track' && x.id && x.name)).slice(0, 20);
    if (!found.length) throw e;
    return Promise.all(
      found.map((item) =>
        sourceCall(key, 'catalog.track', { trackId: item.id }).catch(() => ({
          trackId: item.id,
          title: item.name,
        })),
      ),
    );
  }
}
function externalSong(t, key) {
  return {
    id: `${key}:${String(t.trackId)}`,
    name: String(t.title || ''),
    ar: (t.artists || []).map((x) => ({ name: x.name || x })),
    al: { name: String(t.album?.title || t.album || ''), picUrl: t.artworkUrl },
    dt: Number(t.durationMs) || 0,
    trackId: t.trackId,
    provider: key,
  };
}
const compactPlays = new Intl.NumberFormat('zh-CN', { notation: 'compact' });
function card(t, kind) {
  let title = ['album', 'song'].includes(kind) ? marked(t, t.title) : t.name || t.title || t.nickname,
    sub = t.copywriter || t.creator?.nickname || t.radio?.name || artist(t) || t.updateFrequency || '';
  let key = ref({ kind, t });
  const plays = Number(t.playCount ?? t.playcount);
  const badge =
    kind === 'playlist' && Number.isFinite(plays) && plays > 0
      ? '<span class="playCount">' + icon('play') + compactPlays.format(plays) + '</span>'
      : '';
  return `<button class="card ${kind === 'artist' ? 'round' : ''}" data-a="card" data-v="${key}" title="${esc(title)}">${img(cover(t))}${badge}<b>${esc(title)}</b><small>${esc(sub)}</small></button>`;
}
function cards(arr, kind, strip = false) {
  return arr?.length
    ? `<div class="cards ${strip ? 'strip' : ''}">${arr.map((x) => card(x, kind)).join('')}</div>`
    : empty();
}
function markPlaying() {
  $$('.localItem[data-id]').forEach((x) =>
    x.classList.toggle('current', x.dataset.id === String(nowTrack()?.id)),
  );
  $$('.song').forEach((x) => x.classList.toggle('current', x.dataset.id === String(nowTrack()?.id)));
  $$('[data-a="like"]').forEach((b) => b.classList.toggle('on', liked.has(+b.dataset.v)));
}
function songRow(t, i) {
  const selectedRow = selected.has(i);
  return `<div class="song ${selectedRow ? 'selected' : ''}" data-a="playAt" data-v="${i}" data-id="${esc(t.id)}" tabindex="0">
 <button data-a="select" data-v="${i}" class="index" title="选择歌曲">${selectedRow ? icon('check') : i + 1}</button>
 ${img(cover(t), 100)}<div class="title"><b>${esc(marked(t))}</b><small>${esc(artist(t) || '未知歌手')}${t.fee === 1 ? ' · VIP' : ''}${t.download ? ' · 已下载 · ' + esc(levels[t.level] || t.level || '本地音质') : ''}</small></div>
 <span class="album">${esc(marked(album(t)))}</span>${typeof t.id === 'number' && !t.program ? btn('like', 'heart', '喜欢', t.id, 'likeSlot') : '<span class="likeSlot"></span>'}<time>${fmt(dur(t))}</time>${btn('songMenu', 'more', '更多操作', i)}</div>`;
}
function songTools() {
  return `<div class="row actions">${pill('playAll', '播放全部', '', 'play', 'primary')}${pill('shuffleAll', '随机播放', '', 'shuffle')}${pill('append', '加入队列', '', 'plus')}${playingList.some((t) => isOnline(t) && !t.download) ? pill('bulk', '下载', '', 'download') : ''}${pill('selectAll', '多选')}<small id="selection">${playingList.length} 首</small></div>`;
}
function songs(list, token = pageToken, tools = true, collection = '') {
  if (token !== pageToken) return '';
  playingList = list.filter((x) => x?.id);
  return playingList.length
    ? (tools ? songTools() : '') +
        `<div class="songList${collection ? ' collectionTracks ' + collection : ''}">${playingList.map(songRow).join('')}</div>`
    : empty('暂时没有歌曲');
}
function selectedSongs() {
  return selected.size ? playingList.filter((_, i) => selected.has(i)) : playingList;
}
function updateSelected() {
  $$('.song').forEach((el, i) => {
    let yes = selected.has(i);
    el.classList.toggle('selected', yes);
    $('.index', el).innerHTML = yes ? icon('check') : i + 1;
  });
  if ($('#selection'))
    $('#selection').textContent = selected.size ? `已选 ${selected.size} 首` : `${playingList.length} 首`;
}
function tabset(map, active, action) {
  return `<div class="tabs">${Object.entries(map)
    .map(([k, t]) => pill(action, t, k, '', String(k) === String(active) ? 'chosen' : ''))
    .join('')}</div>`;
}
const quickActions = [
  ['daily', 'daily', '每日推荐', '每日更新', '为你定制的歌曲', 'calendar'],
  ['heart', 'love', '心动模式', '为你心动', '喜欢与惊喜交替播放', 'heart'],
  ['fm', 'fm', '私人漫游', '探索模式', '漫游到新的好音乐', 'wave'],
  ['charts', 'hot', '热歌榜', '全站热门', '大家都在听', 'hot'],
  ['radar', 'radar', '私人雷达', '持续发现', '发现符合你口味的歌单', 'radar'],
  ['similar', 'similar', '相似歌曲', '从当前歌曲出发', '播放更多相似歌曲', 'list'],
];
// Match DesktopHomeView's whole-card grid, including the gaps at page turns.
function measureShelves() {
  const observer = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    if (!width || route.name !== 'home') return;
    requestAnimationFrame(() => {
      if (route.name !== 'home') return;
      for (const [kind, min, gap] of [
        ['hero', 200, 20],
        ['media', 145, 24],
      ]) {
        const count = Math.max(1, Math.floor((width + gap) / (min + gap)));
        page.style.setProperty(
          '--' + kind + '-width',
          Math.floor((width - gap * (count - 1)) / count) + 'px',
        );
      }
      $$('.shelf', page).forEach(updateShelf);
    });
  });
  observer.observe(page);
  page.addEventListener(
    'scroll',
    (e) => {
      const el = e.target.parentElement;
      if (el?.classList.contains('shelf')) updateShelf(el);
    },
    true,
  );
}
function updateShelf(el) {
  const row = el.firstElementChild;
  el.children[1].disabled = row.scrollLeft <= 1;
  el.children[2].disabled = row.scrollLeft + row.clientWidth >= row.scrollWidth - 1;
}
function shelf(html) {
  return `<div class="shelf">${html}${btn('shelf', 'back', '上一页', '-1')}${btn('shelf', 'nextPage', '下一页', '1')}</div>`;
}
actions.shelf = (step, b) => {
  const row = b.parentElement.firstElementChild;
  const gap = parseFloat(getComputedStyle(row).gap);
  row.scrollBy({
    left: +step * (row.parentElement.clientWidth + gap),
    behavior: motion.reduce.matches ? 'instant' : 'smooth',
  });
};
actions.quick = async (name) => {
  if (name === 'similar') {
    if (!isOnline(nowTrack())) return toast('先播放一首在线歌曲');
    return go(name, { id: nowTrack().id });
  }
  if (['daily', 'heart', 'fm', 'radar'].includes(name) && !profile) return account();
  if (name === 'heart') {
    const btn = $('.hero.love');
    if (!btn || btn.disabled || togetherRoom.locked()) return;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    try {
      const fresh = heartPlaybackGuard();
      await startHeartMode(() => btn.isConnected && fresh());
    } finally {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
    return;
  }
  if (name === 'charts') {
    const top = (await charts()).find((t) => t.name?.includes('热歌榜') || t.id === 3778678);
    if (top) return go('detail', { kind: 'playlist', id: top.id });
  }
  await go(name);
};
function heroes() {
  return shelf(
    '<div class="heroes">' +
      quickActions
        .map(
          ([key, cls, title, small, desc, i]) =>
            `<button class="hero ${cls}" data-a="quick" data-v="${key}"><span class="monogram">${icon('music')}MeloX</span>${icon(i)}<div><small>${small}</small><strong>${title}</strong><b>${desc}</b></div></button>`,
        )
        .join('') +
      '</div>',
  );
}
async function recLists() {
  const read = async () => (await api('personalized/playlist', { limit: 30, total: true, n: 1000 })).result;
  try {
    const rows = await read();
    if (rows?.length) return rows;
  } catch (e) {
    if (/请先登录|权限|地区/.test(e.message)) throw e;
  }
  // Retry only the read shared by the two recommendation shelves.
  await wait(320);
  return read();
}
const newAlbums = async () =>
  (
    await api('album/new', {
      limit: 48,
      offset: 0,
      total: true,
      area: { 7: 'ZH', 96: 'EA', 8: 'KR', 16: 'JP' }[prefs.area] || 'ALL',
    })
  ).albums;
async function topArtists() {
  const d = await api('toplist/artist', { type: 1, offset: 0, limit: 100 }).catch(() => null);
  if (d?.list?.artists?.length) return d.list.artists;
  const fallback = await api(
    'artist/list',
    { cat: 1001, initial: -1, offset: 0, limit: 100, total: true },
    'w+',
  );
  return fallback.artists;
}
const charts = async () => (await api('toplist')).list;
const newSongs = async () =>
  (await api('v1/discovery/new/songs', { areaId: prefs.area, total: true }, 'w+')).data;
const podcastList = async () => (await api('djradio/recommend/v1', {}, 'w+')).djRadios;
// DesktopHomeStore orders the default shelves. Optional personalized shelves
// follow HomeRecommendationFeed and HomeRecommendationFallbackLoader.
function feedSlot(block) {
  const code = String(block.blockCode || '').toUpperCase();
  const title = String(
    block.uiElement?.subTitle?.title ||
      block.uiElement?.mainTitle?.title ||
      block.creatives?.find((c) => c.uiElement?.mainTitle?.title)?.uiElement.mainTitle.title ||
      '',
  ).replace(/\s/g, '');
  if (code === 'HOMEPAGE_BLOCK_PLAYLIST_RCMD' || title === '推荐歌单') return 'lists';
  if (title.includes('近期云村热播')) return 'trending';
  if (code.includes('TOPLIST') || code.includes('RANK') || title === '排行榜') return 'chart';
  if (code === 'HOMEPAGE_BLOCK_MGC_PLAYLIST' || title.includes('雷达歌单')) return 'radarLists';
  if (title.includes('最近的热门歌曲')) return 'regional';
  if (title.includes('从你喜欢的歌开始漫游')) return 'roam';
  if (title.includes('根据你喜爱的歌曲推荐')) return 'favorites';
  if (code === 'HOMEPAGE_VOICELIST_RCMD' || title.includes('根据你听过的热门节目推荐')) return 'podcasts';
  if (title.endsWith('的歌单')) return 'saved';
  if (title.startsWith('根据') && title.endsWith('为你推荐')) return 'tailoredSongs';
  if (code === 'HOMEPAGE_BLOCK_STYLE_RCMD') return 'trending';
}
function parseHomeFeed(data) {
  const result = new Map();
  for (const block of data?.blocks || []) {
    const slot = feedSlot(block);
    if (!slot || result.has(slot)) continue;
    const lists = new Map(),
      songs = new Map(),
      programs = new Map();
    for (const c of block.creatives || [])
      for (const r of c.resources || []) {
        const kind = String(r.resourceType || '').toLowerCase(),
          id = Number(r.resourceId),
          info = r.resourceExtInfo || {};
        const name = r.uiElement?.mainTitle?.title || info.songData?.name || info.song?.name || '网易云音乐';
        const picUrl = r.uiElement?.image?.imageUrl;
        if (['list', 'playlist'].includes(kind) && id > 0 && !lists.has(id))
          lists.set(id, {
            id,
            name,
            picUrl,
            playCount: info.playCount,
            copywriter: r.uiElement?.subTitle?.title,
          });
        const song =
          info.songData ||
          info.song ||
          (kind === 'song' ? { id, name, ar: info.artists || [], al: { name, picUrl } } : null);
        if (song?.id > 0 && !songs.has(+song.id)) songs.set(+song.id, song);
        const p = info.djProgram;
        if (['voice', 'program', 'dj_program'].includes(kind) && p?.id > 0 && !programs.has(+p.id))
          programs.set(+p.id, p);
      }
    for (const [kind, map] of [
      ['playlist', lists],
      ['song', songs],
      ['program', programs],
    ]) {
      if (!map.size) continue;
      result.set(slot, { kind, items: [...map.values()] });
      break;
    }
  }
  return result;
}
async function serverHome() {
  const d = await api('homepage/block/page', { refresh: false });
  return parseHomeFeed(d.data);
}
const personalizedSongs = async (areaId, limit) =>
  ((await api('personalized/newsong', { type: 'recommend', limit, areaId }, 'w+')).result || [])
    .map((e) => e.song)
    .filter((t) => t?.id > 0);
const recommendedPrograms = async (limit = 12, offset = 0) =>
  ((await api('program/recommend/v1', { limit, offset }, 'w+')).programs || []).filter((p) => p.id > 0);
function homeSource(enabled) {
  let rec, top, feed, allSongs;
  const lists = () => (rec ??= recLists());
  const ranks = () => (top ??= charts());
  const payload = () => (feed ??= profile ? serverHome().catch(() => new Map()) : Promise.resolve(new Map()));
  const all = () =>
    (allSongs ??= api('v1/discovery/new/songs', { areaId: 0, total: true }, 'w+').then((r) => r.data || []));
  async function get(slot) {
    if (slot === 'new') {
      if (historyList.length) return { kind: 'song', items: historyList.slice(0, 8) };
      const arr = await personalizedSongs(0, 18).catch(() => []);
      return { kind: 'song', items: (arr.length ? arr : await all()).slice(0, 8) };
    }
    if (slot === 'tailored') return { kind: 'playlist', items: await lists() };
    if (slot === 'albums') return { kind: 'album', items: await newAlbums() };
    if (slot === 'hot') return { kind: 'artist', items: await topArtists() };
    const data = await payload();
    if (data.has(slot)) return data.get(slot);
    switch (slot) {
      case 'lists':
        return { kind: 'playlist', items: await lists() };
      case 'trending':
        return { kind: 'song', items: (await all()).slice(0, 12) };
      case 'regional': {
        const skip = prefs.area === 0 && enabled.includes('trending') && !data.has('trending') ? 12 : 0;
        const tracks = prefs.area === 0 ? await all() : await newSongs();
        return {
          kind: 'song',
          items: tracks.slice(skip, skip + 12),
          title: areas[prefs.area] + '最近的热门歌曲',
        };
      }
      case 'tailoredSongs':
        return { kind: 'song', items: await personalizedSongs(prefs.area, 12) };
      case 'chart':
        return { kind: 'playlist', items: await ranks() };
      case 'saved':
        return {
          kind: 'playlist',
          items: accountLists.filter((t) => t.creator?.userId === profile?.userId),
          title: profile?.nickname + '的歌单',
        };
      case 'radarLists':
        return {
          kind: 'playlist',
          items: accountLists.filter(
            (t) => t.creator?.userId !== profile?.userId && t.name?.includes('雷达'),
          ),
          title: profile?.nickname + '的雷达歌单',
        };
      case 'roam':
        return { kind: 'song', items: (await api('v1/radio/get', { mode: 'EXPLORE', limit: 12 })).data };
      case 'favorites': {
        const songid = liked.values().next().value;
        return {
          kind: 'song',
          items: songid
            ? (await api('v1/discovery/simiSong', { songid, limit: 12, offset: 0 }, 'w+')).songs
            : [],
        };
      }
      case 'podcasts':
        return { kind: 'program', items: await recommendedPrograms() };
    }
  }
  return { get, ranks, payload };
}
const homeLinks = {
  tailored: 'playlists',
  albums: 'newAlbums',
  podcasts: 'podcasts',
  chart: 'charts',
  saved: 'playlists',
  hot: 'topArtists',
};
function section(title, body, next = '') {
  return `<section class="block"><h2>${esc(title)}${next ? pill('nav', '查看全部', next) : ''}</h2>${body}</section>`;
}
views.home = async (_, seq) => {
  const blocks = prefs.home.filter(
    (k) =>
      Object.hasOwn(homeLabels, k) &&
      k !== 'daily' &&
      (profile || !['saved', 'radarLists', 'roam', 'favorites'].includes(k)) &&
      !(k === 'podcasts' && prefs.hidden.includes('podcasts')) &&
      !(k === 'new' && prefs.hidden.includes('history')),
  );
  const source = homeSource(blocks);
  for (const k of blocks) {
    source
      .get(k)
      .then(async ({ kind, items: arr, title }) => {
        await wait(0);
        if (pageToken !== seq) return;
        const target = $('#block-' + k);
        if (!target) return;
        if (title) target.closest('section').querySelector('h2').firstChild.nodeValue = title;
        if (!arr?.length) {
          target.closest('section').hidden = true;
          return;
        }
        if (k === 'lists' && kind === 'playlist') {
          const artwork = arr.find((t) => t.name?.includes('私人雷达')) || arr[0];
          $('.hero.fm')?.insertAdjacentHTML('afterbegin', img(cover(artwork), 600));
          if (artwork.name?.includes('雷达') && !$('.hero.radar img'))
            $('.hero.radar')?.insertAdjacentHTML('afterbegin', img(cover(artwork), 600));
          const content = arr
            .slice(0, 7)
            .map(
              (t) =>
                `<button class="hero recommended" data-a="card" data-v="${ref({ kind, t })}">${img(cover(t), 480)}<div><small>${esc(t.copywriter || homeLabels.tailored)}</small><strong>${esc(t.name)}</strong>${t.creator?.nickname ? '<b>' + esc(t.creator.nickname) + '</b>' : ''}</div></button>`,
            )
            .join('');
          target.innerHTML = shelf('<div class="heroes">' + content + '</div>');
        } else
          target.innerHTML = shelf(
            cards(
              arr.slice(0, k === 'podcasts' ? 8 : 12),
              k === 'podcasts' && kind === 'program' ? 'homeProgram' : kind,
              true,
            ),
          );
        updateShelf(target.firstElementChild);
      })
      .catch((e) => {
        if (pageToken === seq && $('#block-' + k)) $('#block-' + k).innerHTML = fail(e);
      });
  }
  if (profile && prefs.home.includes('daily'))
    source.payload().then((data) => {
      if (seq !== pageToken) return;
      const radar = data.get('radarLists');
      const item = radar?.kind === 'playlist' ? radar.items[0] : null;
      if (item && cover(item)) {
        $('.hero.radar img')?.remove();
        $('.hero.radar')?.insertAdjacentHTML('afterbegin', img(cover(item), 600));
      }
    });
  if (prefs.home.includes('daily')) {
    if (cover(nowTrack()))
      setTimeout(() => {
        if (seq === pageToken)
          $('.hero.similar')?.insertAdjacentHTML('afterbegin', img(cover(nowTrack()), 600));
      }, 0);
    source
      .ranks()
      .then((list) => {
        const top = list.find((t) => t.name?.includes('热歌榜') || t.id === 3778678);
        if (seq === pageToken && cover(top))
          $('.hero.hot')?.insertAdjacentHTML('afterbegin', img(cover(top), 600));
      })
      .catch(() => {});
  }
  return (
    heading('主页') +
    (prefs.home.includes('daily') ? section('专属精选推荐', heroes()) : '') +
    blocks
      .map((k) => section(homeLabels[k], `<div id="block-${k}">${loading}</div>`, homeLinks[k] || ''))
      .join('')
  );
};
const areas = { 0: '全部', 7: '华语', 96: '欧美', 16: '日本', 8: '韩国' };
views.news = async (_, seq) =>
  heading('新歌速递') + tabset(areas, prefs.area, 'area') + songs((await newSongs()).map(simpleSong), seq);
views.newAlbums = async () =>
  heading('新碟上架') + tabset(areas, prefs.area, 'area') + cards(await newAlbums(), 'album');
views.topArtists = async () => heading('热门歌手') + cards(await topArtists(), 'artist');
views.charts = async () => heading('排行榜') + cards(await charts(), 'playlist');
const categories = [
  '推荐歌单',
  '精品歌单',
  '华语',
  '欧美',
  '日语',
  '韩语',
  '粤语',
  '流行',
  '摇滚',
  '民谣',
  '电子',
  '说唱',
  '轻音乐',
  '古典',
  '影视原声',
  'ACG',
  '治愈',
  '运动',
  '夜晚',
  '学习',
  '全部',
];
views.discover = async ({ cat, offset = 0 }, seq) => {
  if (!cat) {
    const [fresh, top, artists] = await Promise.allSettled([newSongs(), charts(), topArtists()]);
    const trackRows = fresh.value
      ? songs(fresh.value.slice(0, 12).map(simpleSong), seq, false)
      : fail(fresh.reason);
    return (
      heading('新发现') +
      section('新歌速递', trackRows, 'news') +
      section('排行榜', top.value ? cards(top.value, 'playlist') : fail(top.reason), 'charts') +
      section(
        '热门歌手',
        artists.value ? cards(artists.value.slice(0, 18), 'artist') : fail(artists.reason),
        'topArtists',
      ) +
      section('浏览分类', tabset(Object.fromEntries(categories.map((c) => [c, c])), '', 'category'))
    );
  }
  const arr =
    cat === '推荐歌单'
      ? await recLists()
      : (
          await api(cat === '精品歌单' ? 'playlist/highquality/list' : 'playlist/list', {
            cat: cat === '精品歌单' ? '全部' : cat,
            order: 'hot',
            offset,
            limit: 50,
            lasttime: 0,
            total: true,
          })
        ).playlists;
  return (
    heading('新发现', pill('nav', '排行榜', 'charts', 'chart') + pill('nav', '私人雷达', 'radar', 'radio')) +
    `<div class="row actions">${pill('nav', '新歌速递', 'news')}${pill('nav', '新碟上架', 'newAlbums')}${pill('nav', '热门歌手', 'topArtists')}${pill('nav', '个性新歌', 'personal')}</div>` +
    tabset(Object.fromEntries(categories.map((c) => [c, c])), cat, 'category') +
    cards(arr, 'playlist') +
    (categories.indexOf(cat) > 1 ? paging(offset, 50, arr?.length >= 50) : '')
  );
};
function paging(offset, limit, more) {
  return `<div class="row actions">${offset ? pill('offset', '上一页', Math.max(0, offset - limit)) : ''}${more ? pill('offset', '下一页', offset + limit) : ''}</div>`;
}
function requireLogin() {
  if (!profile) throw Error('登录网易云音乐后即可使用此功能');
}
function asList(title, fn, login = false) {
  return async (arg, seq) => {
    if (login) requireLogin();
    return (
      heading(title, pill('reload', '换一批')) +
      songs((await fn(arg)).map(simpleSong), seq, true, route.name === 'daily' ? 'daily' : '')
    );
  };
}
views.daily = asList(
  '每日推荐',
  async () => (await api('v3/discovery/recommend/songs', {})).data.dailySongs,
  true,
);
views.personal = asList('个性化新歌', async () =>
  (await api('personalized/newsong', { type: 'recommend', limit: 60, areaId: prefs.area }, 'w+')).result.map(
    (s) => s.song,
  ),
);
const fm = async (mode = 'EXPLORE') => (await api('v1/radio/get', { mode, limit: 30 })).data || [];
views.fm = asList('私人漫游', () => fm(), true);
views.radar = async (_, seq) => {
  const feed = profile ? await serverHome().catch(() => null) : null;
  const radarBlock = feed?.get('radarLists');
  let radar = radarBlock?.kind === 'playlist' ? radarBlock.items[0] : null;
  radar ??= accountLists.find((x) => x.creator?.userId !== profile?.userId && x.name?.includes('雷达'));
  if (!radar) radar = (await recLists())?.find((x) => x.name?.includes('私人雷达'));
  if (radar) return views.detail({ kind: 'playlist', id: radar.id }, seq);
  let r = await api('search/get', { s: '私人雷达', type: 1000, limit: 24, offset: 0 });
  return (
    heading('私人雷达') +
    cards(
      (r.result?.playlists || []).filter((t) => t.name.includes('私人雷达')),
      'playlist',
    )
  );
};
let heartRequest = 0;
function heartPlaybackGuard() {
  const request = ++heartRequest,
    play = tokenPlay,
    order = queue.slice(),
    at = current,
    deck = audio;
  return () =>
    request === heartRequest &&
    play === tokenPlay &&
    deck === audio &&
    at === current &&
    order.length === queue.length &&
    order.every((t, i) => queue[i] === t) &&
    !togetherRoom.active &&
    !togetherRoom.busy;
}
async function startHeartMode(fresh) {
  const user = profile,
    revision = accountRevision,
    source = accountLists[0]?.id;
  const valid = () =>
    fresh() && user && profile === user && revision === accountRevision && source === accountLists[0]?.id;
  if (!valid()) return;
  const list = await heartSongs().catch((e) => {
    if (valid()) throw e;
  });
  if (list && valid()) return playSet(list, 0, false, { source, heart: true });
}
const positiveSongID = (v) => Number.isSafeInteger(v) && v > 0;
function heartSeeds() {
  return positiveSongID(accountLists[0]?.id) ? [...liked].filter(positiveSongID) : [];
}
async function heartSongs() {
  const ids = heartSeeds();
  if (!ids.length) throw Error('需要先收藏歌曲');
  const id = ids[Math.floor(Math.random() * ids.length)];
  let d = await api(
    'playmode/intelligence/list',
    {
      songId: id,
      startMusicId: id,
      playlistId: accountLists[0].id,
      type: 'fromPlayOne',
      count: 1,
    },
    'e',
  );
  const songs = await details((d.data || []).map((x) => x.id).filter(positiveSongID));
  if (!songs.length) throw Error('暂时没有可播放的心动推荐');
  return songs;
}
views.heart = asList('心动模式', heartSongs, true);
views.similar = asList(
  '相似歌曲',
  async ({ id }) =>
    (await api('v1/discovery/simiSong', { songid: id, limit: 50, offset: 0 }, 'w+')).songs || [],
);
views.search = async ({ q = '', type = 1, offset = 0 }, seq) => {
  let source = prefs.source;

  if (!q)
    return section(
      '搜索历史',
      `<div class="row">${searches.map((x) => pill('search', x, x)).join('')}${searches.length ? pill('resetSearch', '清空') : ''}</div>`,
    );
  if (source === 'library') {
    const local = uniq([...tracks, ...historyList, ...queue]).filter((t) =>
      [t.name, artist(t), album(t).name].join(' ').toLowerCase().includes(q.toLowerCase()),
    );
    return songs(local, seq);
  }
  if (source !== 'netease') {
    let found = await providerSearch(source, q, offset);
    return songs(
      found.map((t) => externalSong(t, source)),
      seq,
    );
  }
  let d = (await api('search/get', { s: q, type: +type, limit: 50, offset })).result || {};
  let [items, kind] = {
    1: [d.songs, 'song'],
    10: [d.albums, 'album'],
    100: [d.artists, 'artist'],
    1000: [d.playlists, 'playlist'],
    1009: [d.djRadios || d.radios, 'podcast'],
    2000: [d.djPrograms || d.programs, 'program'],
  }[type];
  let body;
  if (kind === 'song' && items?.length) items = await details(items.map((t) => t.id)).catch(() => items);
  if (+type === 2000 && !items?.length) {
    const radio = (await api('search/get', { s: q, type: 1009, limit: 5, offset })).result?.djRadios || [];
    items = (
      await Promise.all(
        radio.map((t) =>
          programs(t.id, 0, false)
            .then((v) => v.programs || [])
            .catch(() => []),
        ),
      )
    )
      .flat()
      .filter((x) => x.name.includes(q) || x.radio?.name.includes(q));
  }
  if (kind === 'song' || kind === 'program')
    body = songs((items || []).map(kind === 'song' ? simpleSong : program), seq);
  else body = cards(items, kind);
  return (
    tabset(types, type, 'type') +
    (items?.length ? body : empty('没有找到匹配的内容')) +
    paging(offset, 50, d.hasMore || items?.length === 50)
  );
};
const programs = (id, offset = 0, asc = false) =>
  api('dj/program/byradio', { radioId: id, limit: 50, offset, asc }, 'w+');
views.podcasts = async ({ cat = 'recommend', offset = 0 }, seq) => {
  let categories = (await api('djradio/category/get', {}, 'w+')).categories || [];
  let tabs = { recommend: '精选播客', personal: '为你推荐', programs: '推荐节目' };
  for (let c of categories) tabs['c' + c.id] = c.name;
  let body;
  if (cat === 'recommend') {
    const [featured, latest] = await Promise.allSettled([podcastList(), recommendedPrograms()]);
    const episodes = (latest.value || []).map(program).filter((t) => t.id > 0);
    body =
      section('编辑推荐', featured.value ? cards(featured.value, 'podcast') : fail(featured.reason)) +
      (episodes.length ? section('最新节目', songs(episodes, seq, false)) : '');
  } else if (cat === 'personal') {
    let d = await api('djradio/personalize/rcmd', { limit: 40 }, 'w+');
    body = cards(d.data || d.djRadios, 'podcast');
  } else if (cat === 'programs')
    body = cards((await api('program/recommend/v1', { limit: 50, offset }, 'w+')).programs, 'program');
  else {
    let d = await api('djradio/hot', { cateId: +cat.slice(1), limit: 30, offset }, 'w+');
    body = cards(d.djRadios, 'podcast') + paging(offset, 30, d.hasMore || d.djRadios?.length === 30);
  }
  return (
    heading('广播') +
    section(
      '浏览分类',
      '<div class="categoryStrip">' +
        Object.entries(tabs)
          .map(([key, label]) => pill('podcat', label, key, 'radio', cat === key ? 'chosen' : ''))
          .join('') +
        '</div>',
    ) +
    (cat === 'recommend' ? body : section(tabs[cat], body))
  );
};
Object.assign(actions, {
  search: (q) => {
    if (togetherRoom.isLink(q)) return togetherRoom.open(q);
    q = q.trim();
    $('#query').value = q;
    $('#query').blur();
    if (q) {
      searches = [q, ...searches.filter((s) => s !== q)].slice(0, 24);
      persist();
    }
    return go('search', { q });
  },
  type: (v) => go('search', { q: route.arg.q, type: +v }, true),
  source: (v) => {
    const q = $('#query').value;
    prefs.source = v;
    persist();
    return go('search', { q }, true);
  },
  offset: (n) => go(route.name, { ...route.arg, offset: +n }, true),
  area: (n) => {
    prefs.area = +n;
    persist();
    return render(route);
  },
  category: (cat) => go('discover', { cat }, route.name === 'discover' && !!route.arg.cat),
  podcat: (cat) => go('podcasts', { cat }, true),
  card: (k) => {
    if (dialog.open) dialog.close();
    const { kind, t } = cardsData.get(k);
    if (kind === 'song') return playSet([simpleSong(t)]);
    if (kind === 'homeProgram' && t.radio?.id) return go('detail', { kind: 'podcast', id: t.radio.id });
    if (kind === 'program' || kind === 'homeProgram') return showProgram(t);
    return go('detail', { kind, id: t.id, t });
  },
  select: (v) => {
    if (selected.has(+v)) selected.delete(+v);
    else selected.add(+v);
    updateSelected();
  },
  selectAll: () => {
    selected = selected.size ? new Set() : new Set(playingList.map((_, i) => i));
    updateSelected();
  },
  playAll: () => playSet(selectedSongs()),
  playAt: (v) => playSet(playingList, +v),
  shuffleAll: () => playSet(selectedSongs(), 0, true),
  append: () => enqueue(selectedSongs()),
  bulk: () => download(selectedSongs()),
});

views.detail = async ({ kind, id, offset = 0, tab = 'hot', asc = false }, seq) => {
  let item,
    list = [],
    other = '',
    tools = '',
    isMine = false,
    sub = false,
    pageLinks = '';
  if (kind === 'playlist') {
    item = (await api('v6/playlist/detail', { id, n: 100, s: 8 })).playlist;
    if (!item) throw Error('歌单不可用');
    isMine = profile?.userId != null && item.creator?.userId === profile.userId;
    sub = !!item.subscribed;
    let ids = (item.trackIds || []).map((t) => t.id);
    list = ids.length ? await details(ids, item.tracks || []) : (item.tracks || []).map(simpleSong);
    if (isMine && accountLists.length && id !== accountLists[0].id && item.specialType !== 5)
      tools += pill('deleteList', '删除歌单', id);
  } else if (kind === 'album') {
    let r = await api('v1/album/' + id);
    item = r.album;
    list = (r.songs || []).map((x) =>
      simpleSong({
        ...x,
        al: { ...x.al, mark: x.al?.mark ?? item.mark, picUrl: x.al?.picUrl || item.picUrl },
      }),
    );
    const missing = list.filter((t) => t.mark == null && t.id).map((t) => t.id);
    if (missing.length) {
      const marks = new Map((await details(missing).catch(() => [])).map((t) => [t.id, t.mark]));
      for (const t of list) t.mark ??= marks.get(t.id);
    }
    sub = profile ? (await api('album/detail/dynamic', { id }, 'w+').catch(() => ({}))).isSub : false;
  } else if (kind === 'artist') {
    let r = await api('v1/artist/' + id);
    item = r.artist;
    sub = !!item.followed;
    other = tabset({ hot: '热门歌曲', all: '全部歌曲', albums: '专辑' }, tab, 'artTab');
    if (tab === 'albums') {
      let x = await api('artist/albums/' + id, { limit: 50, offset, total: true });
      other += cards(x.hotAlbums, 'album');
      pageLinks = paging(offset, 50, x.more);
    } else if (tab === 'all') {
      let x = await api('v1/artist/songs', { id, order: 'hot', work_type: 1, offset, limit: 100 });
      list = (x.songs || []).map(simpleSong);
      pageLinks = paging(offset, 100, x.more || list.length === 100);
    } else list = (r.hotSongs || []).map(simpleSong);
  } else if (kind === 'podcast') {
    let response = await api('djradio/v2/get', { id }, 'w+');
    item = response.data || response.djRadio;
    let d = await programs(id, offset, asc);
    list = (d.programs || []).map(program).filter((t) => t.id > 0);
    other =
      '<input id="episodeFilter" type="search" placeholder="搜索本页节目、播客或简介" aria-label="搜索节目">';

    sub = !!item?.subed;
    tools += pill('podSort', asc ? '正序' : '倒序');
    pageLinks = paging(offset, 50, d.more ?? offset + (d.programs?.length || 0) < d.count);
  }
  if (!item) throw Error('该内容暂不可用');
  if (seq !== pageToken) return '';
  detailData = { kind, id, item, isMine, sub };
  if (kind === 'podcast') detailData.episodes = list;
  const label = { playlist: '收藏', album: '收藏', artist: '关注', podcast: '订阅' }[kind];

  if (['playlist', 'album'].includes(kind)) tools += pill('resourceShare', '分享');
  const desc = item.description || item.briefDesc || item.desc || '';
  const kindName = { playlist: '播放列表', album: '专辑', artist: '歌手', podcast: '播客' }[kind];
  const credit = item.creator?.nickname || artist(item) || item.category;
  const count =
    (item.trackCount ?? item.programCount ?? list.length) + (kind === 'podcast' ? ' 期节目' : ' 首歌曲');
  const plays = item.playCount > 0 ? ' · ' + Number(item.playCount).toLocaleString('zh-CN') + ' 次播放' : '';
  const tracksHTML =
    tab === 'albums' ? '' : songs(list, seq, false, ['playlist', 'album'].includes(kind) ? kind : '');
  detailData.tools = tools;
  const playButtons = list.length
    ? pill('playAll', '播放', '', 'play', 'primary') + pill('shuffleAll', '随机播放', '', 'shuffle')
    : '';
  return `<div class="collection">${img(cover(item), 640, kind === 'artist' ? 'circle' : '')}
    <div class="collectionInfo"><small>${kindName}</small><h1 title="${esc(item.name)}">${esc(kind === 'album' ? marked(item) : item.name)}</h1>
    ${credit ? `<b>${esc(credit)}</b>` : ''}
    <span>${esc(count)}<span class="${kind === 'playlist' ? 'playCount' : ''}">${esc(plays)}</span></span>
    ${desc ? `<button class="summary" data-a="description">${esc(desc)}</button>` : ''}
    <div class="collectionButtons">${playButtons}${!isMine ? btn('subscribe', 'favorite', (sub ? '取消' : '') + label, '', sub ? 'on' : '') : ''}${btn('collectionMenu', 'more', '更多操作')}</div></div></div>
    ${other}<div class="trackDivision"></div>${kind === 'podcast' ? '<div id="episodes">' + tracksHTML + '</div>' : tracksHTML}${pageLinks}`;
};
actions.description = (_, b) =>
  modal($('.collectionInfo h1')?.textContent || '简介', '<p>' + esc(b.textContent) + '</p>');
actions.collectionMenu = (_, b) =>
  showPop(
    b,
    (playingList.length
      ? pill('append', '加入队列') +
        pill('bulk', '下载') +
        pill('selectAll', selected.size ? '取消多选' : '多选')
      : '') +
      (detailData.tools || '') +
      pill('reload', '刷新'),
  );
document.addEventListener('input', (e) => {
  if (e.target.id !== 'episodeFilter' || !detailData?.episodes) return;
  const q = e.target.value.trim().toLocaleLowerCase();
  const filtered = detailData.episodes.filter((t) =>
    [t.name, t.extra.radioName, t.extra.description].some((v) => v?.toLocaleLowerCase().includes(q)),
  );
  selected.clear();
  $('#episodes').innerHTML = songs(filtered, pageToken, false);
  markPlaying();
});
function showProgram(t) {
  const song = t.program ? t : program(t),
    meta = song.extra || {};
  const field = (label, value) =>
    value ? '<div class="setting"><span>' + label + '</span><b>' + esc(String(value)) + '</b></div>' : '';
  const count = (n) => (n > 0 ? Number(n).toLocaleString('zh-CN') : '');
  const playing = nowTrack()?.id === song.id && !audio.paused;
  modal(
    '节目详情',
    '<div class="welcome">' +
      img(cover(song), 420, 'episodeArt') +
      '<h2>' +
      esc(song.name) +
      '</h2>' +
      (meta.host ? '<small>' + esc(meta.host) + '</small>' : '') +
      (song.id
        ? pill('programPlay', playing ? '暂停' : '播放节目', ref(song), playing ? 'pause' : 'play', 'primary')
        : '<small>该节目暂不可播放</small>') +
      '</div>' +
      (meta.radioId
        ? '<div class="setting"><span>来自</span>' +
          pill('episodeRadio', meta.radioName || '播客', meta.radioId) +
          '</div>'
        : '') +
      field('发布日期', meta.date ? new Date(meta.date).toLocaleDateString('zh-CN') : '') +
      field('时长', song.dt ? fmt(dur(song)) : '') +
      field('播放次数', count(meta.plays)) +
      field('喜欢', count(meta.likes)) +
      field('评论', count(meta.comments)) +
      (meta.description ? '<h3>节目简介</h3><p class="episodeText">' + esc(meta.description) + '</p>' : ''),
  );
}
actions.episodeRadio = (id) => {
  dialog.close();
  return go('detail', { kind: 'podcast', id: +id });
};
views.liked = async (_, seq) => {
  requireLogin();
  return heading('收藏歌曲') + songs(await details([...liked]), seq);
};
views.playlists = async () => {
  requireLogin();
  await refreshLibrary();
  return (
    heading(
      '我的歌单',
      pill('sortLists', '调整顺序') + pill('createList', '新建歌单', '', 'plus', 'primary'),
    ) +
    section(
      '创建的歌单',
      cards(
        accountLists.filter((t) => t.creator?.userId === profile.userId),
        'playlist',
      ),
    ) +
    section(
      '收藏的歌单',
      cards(
        accountLists.filter((t) => t.creator?.userId !== profile.userId),
        'playlist',
      ),
    )
  );
};
for (let [name, path, kind] of [
  ['albums', 'album/sublist', 'album'],
  ['artists', 'artist/sublist', 'artist'],
  ['subscriptions', 'djradio/get/subed', 'podcast'],
]) {
  views[name] = async ({ offset = 0 }) => {
    requireLogin();
    let d = await api(path, { limit: 100, offset, total: true }, 'w+');
    let arr = d.data || d.djRadios || [];
    return (
      heading(navItems[name][1]) +
      cards(arr, kind) +
      paging(offset, 100, d.hasMore || d.more || arr.length >= 100)
    );
  };
}
views.cloud = async ({ offset = 0 }, seq) => {
  requireLogin();
  let d = await api('v1/cloud/get', { limit: 200, offset }, 'w+');
  let items = (d.data || []).map((x) => ({
    ...simpleSong(
      x.simpleSong || {
        id: x.songId,
        name: x.songName || x.fileName,
        ar: [{ name: x.artist }],
        al: { name: x.album },
      },
    ),
    cloud: true,
    cloudId: x.songId,
  }));
  return (
    heading('音乐云盘', pill('uploadPick', '上传本地音乐', '', 'cloud')) +
    `<small>${(d.size / 1073741824 || 0).toFixed(2)} GB / ${(d.maxSize / 1073741824 || 0).toFixed(1)} GB</small>` +
    songs(items, seq) +
    paging(offset, 200, d.hasMore || items.length >= 200)
  );
};
views.history = async ({ tab = 'local' }, seq) => {
  let items = historyList;
  if (tab !== 'local') {
    requireLogin();
    if (tab === 'cloud')
      items = ((await api('play-record/song/list', { limit: 100 }, 'w+')).data?.list || [])
        .map((x) => x.data)
        .filter(Boolean)
        .map(simpleSong);
    else {
      let d = await api('v1/play/record', { uid: profile.userId, type: tab === 'week' ? 1 : 0 }, 'w+');
      items = (d.weekData || d.allData || []).map((x) => simpleSong(x.song));
    }
  }
  return (
    heading('最近播放', tab === 'local' ? pill('clearHistory', '清空历史') : '') +
    tabset({ local: '本机', cloud: '云端最近', week: '最近一周', all: '全部时间' }, tab, 'histTab') +
    songs(items, seq)
  );
};
document.addEventListener('keydown', (e) => {
  if (e.target.classList.contains('song') && e.key === 'Enter') dispatch('playAt', e.target.dataset.v);
});
let menuTrack = null;
function songMenu(t, b) {
  if (!t) return;
  menuTrack = t;
  let choices = [
    ['next', '下一首播放'],
    ['append', '加入队列'],
    ['info', '歌曲详情'],
  ];
  if (t.program) choices.push(['program', '节目详情']);
  if (isOnline(t)) {
    choices.push(
      ['like', liked.has(t.id) ? '取消喜欢' : '喜欢歌曲'],
      ['add', '添加到歌单'],
      ['comment', '歌曲评论'],
      ['wiki', '歌曲百科'],
      ['similar', '相似歌曲'],
      ['download', '下载歌曲'],
      ['share', '分享'],
    );
    if (album(t).id) choices.push(['album', '查看专辑']);
    if (people(t)[0]?.id) choices.push(['artist', '查看歌手']);
    if (route.name === 'detail' && detailData?.isMine && playingList.includes(t)) {
      choices.push(['detach', '从歌单移除']);
      if (accountLists.length && detailData.id !== accountLists[0].id && detailData.item.specialType !== 5)
        choices.push(['move', '调整歌曲顺序']);
    }
  }
  if (t.local)
    choices.push(
      ['localOptions', '本地收藏、评分与歌单'],
      ['attachLyrics', '导入歌词…'],
      ['upload', '上传到音乐云盘'],
    );
  if (t.local || t.download) choices.push(['remove', t.local ? '从音乐库移除' : '删除下载文件']);
  if (t.cloud) choices.push(['removeCloud', '从云盘删除']);
  const more =
    t === nowTrack()
      ? pill(
          'quality',
          '播放音质 · ' + (levels[activeSource?.level] || activeSource?.level || levels[prefs.quality]),
        ) +
        pill('style', '歌词样式') +
        (lyrics.length && !isMini() ? pill('shareLyrics', '分享歌词') : '') +
        pill('floating', '桌面歌词') +
        pill('mini', '迷你播放器') +
        pill('together', '一起听') +
        (immersiveOpen ? pill('fullscreen', '切换全屏') : '')
      : '';
  showPop(b, more + choices.map(([k, v]) => pill('choice', v, k)).join(''));
}
async function choice(k) {
  const t = menuTrack;
  switch (k) {
    case 'next':
      return enqueue([t], true);
    case 'append':
      return enqueue([t]);
    case 'info':
      if (isOnline(t) && positiveSongID(t.id) && !t.program && !t.cloud) return go('song', { id: t.id });
      return modal(
        '歌曲详情',
        `<div class="detail">${img(cover(t))}<div><h2>${esc(t.name)}</h2><p>${esc(artist(t))}<br>${esc(marked(album(t)))}<br>${fmt(dur(t))} · ${esc(t.level || (t.local ? '本地音乐' : sources[t.provider || 'netease']))}</p>${pill('single', '播放', ref(t), 'play', 'primary')}</div></div>`,
      );
    case 'program':
      return showProgram(t);
    case 'download':
      return download([t]);
    case 'share':
      return share('song', t);
    case 'remove':
      if (!confirm(t.local ? '仅从音乐库移除，保留磁盘上的文件？' : '确定删除该下载文件？')) return;
      await rpc('remove', { id: String(t.id) });
      tracks = await rpc('list');
      return render(route);
    case 'upload':
      return upload(t);
    case 'localOptions':
      return localMusic.manage(t);
    case 'attachLyrics':
      return localMusic.importLyrics(t);
    case 'removeCloud':
      requireLogin();
      if (!confirm('确认从网易云音乐云盘删除这首歌？')) return;
      await api('cloud/del', { songIds: [t.cloudId] }, 'w-empty');
      return render(route);
    case 'album':
    case 'artist':
    case 'similar':
      if (immersiveOpen) full(false);
      if (k === 'similar') return go(k, { id: t.id });
      return go('detail', { kind: k, id: k === 'album' ? album(t).id : people(t)[0].id });
    case 'move': {
      requireLogin();
      const ids = ownedTrackIDs(detailData.item, profile.userId, detailData.id);
      return modal(
        '调整歌曲顺序',
        `<input class="text" type="number" id="toIndex" min="1" max="${ids.length}" value="${ids.indexOf(t.id) + 1}">${pill('orderSong', '保存到云端')}`,
      );
    }
    case 'detach':
      if (confirm('确认从当前歌单移除？')) return modifyList(t.id, detailData.id, 'del');
      return;
    case 'add':
      requireLogin();
      return modal(
        '添加到歌单',
        accountLists
          .filter((x) => x.creator?.userId === profile.userId)
          .map((x) => pill('chooseList', x.name, x.id, 'list'))
          .join('') + pill('createList', '新建歌单', '', 'plus'),
      );
    default:
      return dispatch(k, t.id);
  }
}
document.addEventListener('contextmenu', (e) => {
  const row = e.target.closest('.song');
  if (row) {
    e.preventDefault();
    songMenu(playingList[+row.dataset.v], {
      getBoundingClientRect: () => ({ right: e.clientX + 180, bottom: e.clientY }),
    });
  }
});
Object.assign(actions, {
  programPlay: (v) => {
    dialog.close();
    const song = cardsData.get(v);
    return nowTrack()?.id === song.id ? toggle() : playSet([song]);
  },
  single: (v) => {
    dialog.close();
    return playSet([cardsData.get(v)]);
  },
  artTab: (tab) => go('detail', { ...route.arg, tab, offset: 0 }, true),
  podSort: () => go('detail', { ...route.arg, asc: !route.arg.asc, offset: 0 }, true),
  histTab: (tab) => go('history', { tab }, true),
  clearHistory: () => {
    if (confirm('清空本机最近播放记录？')) {
      historyList = [];
      persist();
      render(route);
    }
  },
  songMenu: (i, b) => songMenu(playingList[+i], b),
  currentMore: (_, b) => songMenu(nowTrack(), b),
  choice,
  resourceShare: () => share(detailData.kind, detailData.item),
});
