'use strict';
// Mirrors DesktopLibraryProjection and SmartPlaylistRule. Track IDs remain
// stable across rescans. The local namespace never goes to the account API.
const localMusic = (() => {
  const modes = { artists: '歌手', albums: '专辑', songs: '歌曲' };
  const columns = {
    track: ['曲序', 64],
    title: ['标题', 250],
    artist: ['艺术家', 145],
    album: ['专辑', 180],
    duration: ['时间', 65],
    genre: ['流派', 110],
    quality: ['格式/码率', 150],
    rating: ['评分', 100],
    plays: ['播放次数', 80],
  };
  const fields = {
    genre: '流派',
    year: '年份',
    format: '格式',
    rating: '评分',
    playCount: '播放次数',
    dateAdded: '添加时间',
    lastPlayedAt: '最近播放',
  };
  const labels = {
    equals: '等于',
    contains: '包含',
    atLeast: '至少',
    atMost: '至多',
    between: '范围',
    withinDays: '最近天数',
    olderThanDays: '早于天数',
    unknown: '未填写／从未播放',
  };
  const facets = { decade: '年代', owner: '专辑艺术家', album: '专辑' };
  const sizes = [110, 150, 205, 280];
  const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  const norm = (v) =>
    String(v ?? '')
      .normalize('NFKD')
      .replace(/\p{Diacritic}/gu, '')
      .trim()
      .toLocaleLowerCase();
  const title = (t) => album(t).name || '未知专辑';
  const owner = (t) => t.albumArtist || artist(t) || '未知艺术家';
  const groupKey = (t, mode) =>
    mode === 'songs'
      ? t.id
      : mode === 'artists'
        ? norm(owner(t))
        : JSON.stringify([norm(owner(t)), norm(album(t).name || t.directoryId || title(t))]);
  const favoriteId = (t, mode) => mode + ':' + groupKey(t, mode);
  const facetValue = (t, k) =>
    k === 'owner'
      ? owner(t)
      : k === 'album'
        ? title(t) + ' · ' + owner(t)
        : t.year >= 1000 && t.year <= 9999
          ? `${Math.floor(t.year / 10) * 10}年代`
          : '未知年代';
  const blank = () => ({
    lists: [],
    favorites: [],
    stats: {},
    view: {
      mode: 'artists',
      source: 'all',
      browser: true,
      layout: {},
      descending: {},
      size: 2,
      columns: Object.keys(columns).filter((k) => k !== 'genre'),
    },
  });
  let db = blank(),
    view = db.view,
    ready = false,
    failed = false,
    saving = Promise.resolve(),
    scanning = false,
    issues = [];
  let query = '',
    timer,
    drill = {},
    filters = {},
    tableSort = 'title',
    ordered = true,
    projection,
    items = [],
    selection = new Set(),
    anchor = -1,
    context,
    draft;
  const source = () => db.lists.find((p) => p.id === view.source);
  const stats = (t) => db.stats[t.id] || {};
  const collection = () => (drill.album || drill.songs ? 'songs' : drill.artist ? 'albums' : view.mode);
  async function load() {
    try {
      const data = await rpc('localCollection');
      if (data) {
        if (!Array.isArray(data.lists) || !data.view || !data.stats || !Array.isArray(data.favorites))
          throw Error('本地歌单文件格式无效');
        db = data;
        view = db.view;
      }
      ready = true;
    } catch (e) {
      failed = true;
      toast('本地歌单暂时只读，原文件已保留。' + e.message);
    }
  }
  function save() {
    if (failed || !ready) {
      toast('无法保存本地歌单，原文件已保留');
      return;
    }
    const value = structuredClone(db);
    saving = saving.then(() => rpc('localCollection', { value })).catch(problem);
    return saving;
  }
  // A minimized music library does not need to retain thousands of image
  // elements. Only release the scrolling body, keeping the controls and
  // playback state intact. Ignore stale restores after navigating away.
  let suspended;
  function visibility(hidden) {
    if (route.name !== 'local' || page.inert) {
      suspended = null;
      return;
    }
    if (hidden) {
      const scroll = $('.localScroll');
      if (!scroll || suspended) return;
      suspended = { token: pageToken, x: scroll.scrollLeft, y: scroll.scrollTop };
      $('.localBody').replaceChildren();
      items = [];
      return;
    }
    const old = suspended;
    suspended = null;
    if (old?.token === pageToken) {
      refresh(true);
      $('.localScroll')?.scrollTo(old.x, old.y);
    }
  }
  document.addEventListener('visibilitychange', () => visibility(document.hidden));
  function operations(field) {
    if (field === 'genre' || field === 'format') return ['equals', 'contains', 'unknown'];
    if (field === 'dateAdded' || field === 'lastPlayedAt')
      return ['withinDays', 'olderThanDays', ...(field === 'lastPlayedAt' ? ['unknown'] : [])];
    return ['equals', 'atLeast', 'atMost', 'between', ...(field === 'year' ? ['unknown'] : [])];
  }
  function valid(r) {
    if (!Object.hasOwn(fields, r.field) || !operations(r.field).includes(r.op)) return false;
    if (r.op === 'unknown') return true;
    if (r.field === 'genre' || r.field === 'format') return !!norm(r.value);
    const integer = (v) =>
      v !== '' && Number.isSafeInteger(+v) && +v >= 0 && (r.field !== 'rating' || +v <= 5);
    return integer(r.value) && (r.op !== 'between' || (integer(r.upper) && +r.upper >= +r.value));
  }
  function matches(t, r, now) {
    if (!valid(r)) return false;
    const value =
      r.field === 'rating' || r.field === 'playCount'
        ? stats(t)[r.field] || 0
        : r.field === 'lastPlayedAt'
          ? stats(t).lastPlayedAt
          : t[r.field];
    const missing = value == null || norm(value) === '';
    if (r.op === 'unknown') return missing;
    if (missing) return false;
    const boundary = now - +r.value * 86400000;
    switch (r.op) {
      case 'equals':
        return typeof value === 'number' ? value === +r.value : norm(value) === norm(r.value);
      case 'contains':
        return norm(value).includes(norm(r.value));
      case 'atLeast':
        return value >= +r.value;
      case 'atMost':
        return value <= +r.value;
      case 'between':
        return value >= +r.value && value <= +r.upper;
      case 'withinDays':
        return boundary <= value && value <= now;
      case 'olderThanDays':
        return value < boundary;
    }
    return false;
  }
  function cell(t, k, sort = false) {
    switch (k) {
      case 'track':
        return sort ? (t.disc || 1) * 100000 + (t.track || 0) : t.track ? `${t.disc || 1}-${t.track}` : '—';
      case 'title':
        return t.name;
      case 'artist':
        return artist(t) || '未知艺术家';
      case 'album':
        return title(t);
      case 'duration':
        return sort ? dur(t) : fmt(dur(t));
      case 'quality':
        return [t.format, t.bitrate && t.bitrate + ' kbps'].filter(Boolean).join(' · ') || '—';
      case 'plays':
        return stats(t).playCount || 0;
      case 'rating':
        return sort ? stats(t).rating || 0 : '★'.repeat(stats(t).rating || 0) || '—';
      default:
        return t[k] || '—';
    }
  }
  function project(input, now = Date.now()) {
    const list = source(),
      favorites = new Set(db.favorites);
    let rows = input.filter((t) => t.local);
    if (list?.ids) {
      const byId = new Map(rows.map((t) => [t.id, t]));
      rows = list.ids.map((id) => byId.get(id)).filter(Boolean);
    } else if (list?.rules) {
      rows = rows.filter((t) =>
        list.rules[list.match === 'any' ? 'some' : 'every']((r) => matches(t, r, now)),
      );
    } else if (view.source === 'favorites') {
      rows = rows.filter((t) => favorites.has(favoriteId(t, view.mode)));
    }
    const words = norm(query).split(/\s+/).filter(Boolean);
    if (words.length)
      rows = rows.filter((t) => {
        const text = norm([t.name, artist(t), title(t), owner(t), t.genre, t.year, t.format].join(' '));
        return words.every((w) => text.includes(w));
      });
    const sections = {};
    for (const field of Object.keys(facets)) {
      const values = new Map();
      for (const t of rows) {
        const v = facetValue(t, field);
        values.set(v, (values.get(v) || 0) + 1);
      }
      sections[field] = [...values].sort(([a], [b]) => collator.compare(a, b));
      if (filters[field]?.size) rows = rows.filter((t) => filters[field].has(facetValue(t, field)));
    }
    if (drill.artist) rows = rows.filter((t) => groupKey(t, 'artists') === drill.artist);
    if (drill.album) rows = rows.filter((t) => groupKey(t, 'albums') === drill.album);
    const sort = drill.album ? drill.sort || 'track' : tableSort;
    if (!list?.ids || !ordered || drill.album)
      rows.sort((a, b) => {
        const x = cell(a, sort, true),
          y = cell(b, sort, true);
        return (
          (typeof x === 'number' ? x - y : collator.compare(x, y)) ||
          collator.compare(a.name, b.name) ||
          a.id.localeCompare(b.id)
        );
      });
    if (view.descending.songs) rows.reverse();
    return { rows, sections, albums: new Set(rows.map((t) => groupKey(t, 'albums'))).size };
  }
  function grouped(rows, kind) {
    if (kind === 'songs') return rows.map((t) => ({ title: t.name, rows: [t], key: t.id }));
    const groups = new Map();
    for (const t of rows) {
      const key = groupKey(t, kind);
      if (!groups.has(key))
        groups.set(key, { title: kind === 'artists' ? owner(t) : title(t), rows: [], key });
      groups.get(key).rows.push(t);
    }
    const sorted = [...groups.values()].sort((a, b) => collator.compare(a.title, b.title));
    return view.descending[kind] ? sorted.reverse() : sorted;
  }
  function playback(t, media) {
    if (!t.local) return () => {};
    let previous = media.currentTime,
      last = performance.now(),
      rate = media.paused ? 0 : media.playbackRate,
      listened = 0,
      counted = false;
    return (reset = false, now = performance.now()) => {
      if (counted) return;
      const elapsed = (now - last) / 1000,
        delta = media.currentTime - previous;
      if (
        !reset &&
        !media.seeking &&
        rate > 0 &&
        elapsed > 0 &&
        elapsed < 5 &&
        delta > 0 &&
        delta <= elapsed * 2 + 0.5
      )
        listened += Math.min(delta, elapsed * rate);
      previous = media.currentTime;
      last = now;
      rate = media.paused ? 0 : media.playbackRate;
      const threshold = Math.min(30, (media.duration || dur(t)) / 2);
      if (threshold > 0 && listened >= threshold) {
        counted = true;
        db.stats[t.id] = { ...stats(t), playCount: (stats(t).playCount || 0) + 1, lastPlayedAt: Date.now() };
        save();
        if (route.name === 'local' && !page.inert) refresh(true);
      }
    };
  }

  function tools() {
    const container = $('#localTools'),
      kind = collection(),
      list = view.layout[kind];
    const focus = $('#localQuery') === document.activeElement;
    const previous = $('#localQuery')?.selectionStart;
    container.hidden = false;
    container.innerHTML = `<div>${btn('scan', 'refresh', scanning ? '取消扫描' : '刷新曲库', scanning ? 'cancel' : 'refresh')}${btn('localMenu', 'plus', '添加音乐', 'import')}</div>
      <div>${btn('localMenu', 'composeMail', '管理播放列表', 'lists')}${btn('localMenu', 'list', '切换播放列表 · ' + (source()?.name || (view.source === 'favorites' ? '仅显示收藏' : '所有音乐')), 'source', view.source === 'all' ? '' : 'on')}</div>
      <div>${btn('localToggle', list ? 'queue' : 'grid', '切换显示方式', 'layout')}${btn('localToggle', 'localSplit', '多栏浏览器', 'browser', view.browser ? 'on' : '')}${kind === 'songs' && list ? btn('localMenu', 'settings', '自定义歌曲列', 'columns') : ''}</div>
      <label>${icon('search')}<input type="search" id="localQuery" value="${esc(query)}" placeholder="歌曲、专辑、艺人、流派或格式" aria-label="筛选本地音乐"></label>`;
    const input = $('#localQuery');
    if (focus) {
      input.focus();
      input.setSelectionRange(previous, previous);
    }
    input.oninput = () => {
      query = input.value;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (input.isConnected && route.name === 'local' && !page.inert) refresh();
      }, 280);
    };
    input.onkeydown = (e) => {
      if (e.key === 'Enter') {
        clearTimeout(timer);
        refresh();
      }
    };
  }
  function header(kind) {
    const count = Object.values(filters).reduce((a, b) => a + b.size, 0);
    const selected = source()?.name || (view.source === 'favorites' ? '仅显示收藏' : '');
    return (
      `<div class="localHead"><div><h1>本地音乐库</h1>${selected ? `<small>${esc(selected)}</small>` : ''}</div>${tabset(modes, view.mode, 'localMode')}${btn('localToggle', view.descending[kind] ? 'localDown' : 'localUp', '切换排序方向', 'sort')}</div>` +
      (count
        ? `<div class="localFilter">筛选　${Object.entries(facets)
            .map(([k, f]) => `${filters[k]?.size || 0} 项${f}`)
            .join(' · ')}${btn('localClear', '', '清除筛选')}</div>`
        : '')
    );
  }
  function browser() {
    return (
      '<div class="localFacets">' +
      Object.entries(facets)
        .map(
          ([key, label]) =>
            `<div><b>${label}${btn('localClear', '', '全部', key)}</b><div>${projection.sections[key].map(([v, n], i) => `<button data-a="localFilter" data-v="${key}:${i}" class="${filters[key]?.has(v) ? 'chosen' : ''}"><span>${esc(v)}</span><small>${n}</small></button>`).join('')}</div></div>`,
        )
        .join('') +
      '</div>'
    );
  }
  function itemHTML(item, i, kind, list, keys) {
    const t = item.rows[0];
    const track = kind === 'songs';
    const desc =
      kind === 'artists'
        ? `${new Set(item.rows.map((t) => groupKey(t, 'albums'))).size} 张专辑 · ${item.rows.length} 首`
        : kind === 'albums'
          ? owner(t)
          : cell(t, 'artist');
    const subtitle = track
      ? `${title(t)}　${fmt(dur(t))}`
      : kind === 'albums'
        ? `${item.rows.length} 首`
        : '';
    const selected = track && selection.has(t.id);
    const attrs = `class="localItem ${selected ? 'picked' : ''} ${track && t.missing ? 'unavailable' : ''}" tabindex="0" role="button" data-i="${i}" ${track ? `data-id="${esc(t.id)}"` : ''}`;
    if (track && list)
      return `<div ${attrs}>${keys.map((k) => `<span class="lc-${k}" title="${esc(cell(t, k))}">${esc(cell(t, k))}</span>`).join('')}</div>`;
    const art = cover(item.rows.find((v) => cover(v)));
    return `<div ${attrs}><div class="localArt ${kind === 'artists' ? 'roundArt' : ''}">${art ? `<img loading="lazy" src="${esc(imgUrl(art))}" alt="">` : icon(kind === 'artists' ? 'user' : 'music')}${track ? btn('localPlay', 'play', '播放 ' + item.title, i) : ''}</div>
      <div class="localCopy"><b>${esc(item.title)}</b><small>${esc(desc)}</small>${subtitle ? `<small>${esc(subtitle)}</small>` : ''}</div>${list ? icon('nextPage') : ''}</div>`;
  }
  function body(kind, list) {
    if (!items.length)
      return tracks.some((t) => t.local)
        ? empty('找不到匹配的音乐', pill('localReset', '显示所有音乐'))
        : `<div class="localBlank">${icon('grid')}<h2>建立你的音乐仓库</h2><small>添加音乐文件夹，按专辑、歌手和标签浏览收藏。</small>${pill('scan', '添加音乐文件夹', 'folder', '', 'primary')}</div>`;
    const keys = Object.keys(columns).filter((k) => k === 'title' || view.columns.includes(k));
    const table = kind === 'songs' && list;
    const style = table
      ? `--cols:${keys.map((k) => columns[k][1] + 'px').join(' ')}`
      : `--tile:${sizes[view.size - 1]}px`;
    const sort = drill.album ? drill.sort || 'track' : tableSort;
    const columnsHTML = table
      ? `<div class="localColumns">${keys.map((k) => btn('localSort', '', columns[k][0] + (sort === k && (!source()?.ids || !ordered) ? (view.descending.songs ? ' ↓' : ' ↑') : ''), k)).join('')}</div>`
      : '';
    const index = new Map();
    const html = items
      .map((item, i) => {
        const key = initial(item.title);
        if (!index.has(key)) index.set(key, i);
        return itemHTML(item, i, kind, list, keys);
      })
      .join('');
    return (
      `<div class="localScroll"><div class="${list ? (table ? 'localTable' : 'localList') : 'localWall'}" style="${style}">${columnsHTML}${html}</div></div>` +
      (items.length > 12
        ? `<div class="localAlphabet">${[...index].map(([k, i]) => btn('localIndex', '', k, i)).join('')}</div>`
        : '') +
      (list
        ? ''
        : `<label class="localZoom">${icon('grid')}<input type="range" min="1" max="4" step="1" value="${view.size}" aria-label="照片墙大小">${icon('grid')}<small>${view.size}/4</small></label>`)
    );
  }
  function initial(label) {
    const first = norm(label)[0]?.toUpperCase() || '#';
    if (/[A-Z]/.test(first)) return first;
    if (!/\p{Script=Han}/u.test(first)) return '#';
    const keys = 'ABCDEFGHJKLMNOPQRSTWXYZ',
      starts = '阿八嚓哒妸发旮哈讥咔垃妈拿噢趴七呥仨他哇夕丫匝';
    let i = starts.length - 1;
    while (i > 0 && collator.compare(first, starts[i]) < 0) i--;
    return keys[i] || '#';
  }
  function html() {
    projection = project(tracks);
    playingList = projection.rows;
    const kind = collection(),
      list = !!view.layout[kind];
    items = grouped(playingList, kind);
    const missing = playingList.filter((t) => t.missing).length;
    const info = scanning
      ? '正在扫描音乐文件夹…'
      : `${playingList.length} 首歌曲 · ${projection.albums} 张专辑${missing ? ` · ${missing} 首暂不可播放` : ''}`;
    return (
      header(kind) +
      (view.browser ? browser() : '') +
      (drill.artist || drill.album
        ? `<div class="localDetail">${btn('localBack', 'back', '返回曲库')}<b>${esc(drill.title)}</b>${pill('localPlay', '播放', '0', 'play')}</div>`
        : '') +
      `<div class="localBody">${body(kind, list)}</div><div class="localStatus"><span>${info}</span>${scanning ? btn('scan', '', '取消', 'cancel') : issues.length ? btn('localIssues', '', issues.length + ' 项扫描问题') : ''}<span>${kind === 'songs' ? '双击歌曲播放' : '点击打开，右键播放'}</span></div>`
    );
  }
  function mount() {
    tools();
    const zoom = $('.localZoom input');
    if (zoom)
      zoom.oninput = () => {
        view.size = +zoom.value;
        $('.localWall').style.setProperty('--tile', sizes[view.size - 1] + 'px');
        $('.localZoom small').textContent = view.size + '/4';
        save();
      };
  }
  function refresh(keep = false) {
    if (route.name !== 'local' || page.inert || suspended?.token === pageToken) return;
    const scroller = $('.localScroll'),
      y = scroller?.scrollTop || 0,
      x = scroller?.scrollLeft || 0;
    const offsets = $$('.localFacets>div>div').map((d) => d.scrollTop);
    if (!keep) {
      selection.clear();
      anchor = -1;
    }
    page.innerHTML = html();
    mount();
    markPlaying();
    if (keep) $('.localScroll')?.scrollTo(x, y);
    $$('.localFacets>div>div').forEach((d, i) => (d.scrollTop = offsets[i] || 0));
  }
  function setSource(value) {
    view.source = value;
    drill = {};
    filters = {};
    ordered = true;
    query = '';
    if (source()?.ids) view.mode = 'songs';
    refresh();
    return save();
  }
  function open(i, allSongs = false) {
    const item = items[i];
    if (!item) return;
    if (collection() === 'artists') drill = { artist: item.key, title: item.title, songs: allSongs };
    else if (collection() === 'albums') drill = { album: item.key, title: item.title };
    else return actions.localPlay(i);
    refresh();
  }
  function select(i, e) {
    if (!items[i]) return;
    if (!e.ctrlKey && !e.metaKey) selection.clear();
    if (e.shiftKey && anchor >= 0) {
      for (const item of items.slice(Math.min(i, anchor), Math.max(i, anchor) + 1)) selection.add(item.key);
    } else {
      anchor = i;
      const id = items[i].key;
      if (selection.has(id)) selection.delete(id);
      else selection.add(id);
    }
    $$('.localItem').forEach((el) => el.classList.toggle('picked', selection.has(el.dataset.id)));
  }
  page.addEventListener('click', (e) => {
    const el = e.target.closest('.localItem');
    if (!el || e.target.closest('[data-a]')) return;
    const i = +el.dataset.i;
    if (collection() === 'songs') {
      if (e.detail < 2) select(i, e);
    } else open(i);
  });
  page.addEventListener('dblclick', (e) => {
    const el = e.target.closest('.localItem[data-id]');
    if (el && !e.target.closest('[data-a]')) dispatch('localPlay', el.dataset.i);
  });
  page.addEventListener('keydown', (e) => {
    const el = e.target.closest('.localItem');
    if (!el || e.target !== el) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      Promise.resolve(open(+el.dataset.i)).catch(problem);
    }
    if (e.ctrlKey && e.code === 'KeyA' && collection() === 'songs') {
      e.preventDefault();
      selection = new Set(playingList.map((t) => t.id));
      refresh(true);
    }
  });
  page.addEventListener('contextmenu', (e) => {
    const el = e.target.closest('.localItem');
    if (!el) return;
    e.preventDefault();
    const i = +el.dataset.i,
      kind = collection();
    if (kind === 'songs' && !selection.has(items[i].key)) select(i, {});
    const rows = kind === 'songs' ? playingList.filter((t) => selection.has(t.id)) : items[i].rows;
    manage(rows[0], rows, kind, i, {
      getBoundingClientRect: () => ({ right: e.clientX + 202, bottom: e.clientY }),
    });
  });
  function menu(v, b) {
    const p = source();
    let content = '';
    if (v === 'import')
      content =
        pill('scan', '添加音乐文件夹', 'folder', 'folder') + pill('scan', '导入音乐文件', '', 'music');
    if (v === 'lists')
      content =
        pill('localEdit', '新建本地歌单…', 'manual') +
        pill('localEdit', '新建智能播放列表…', 'smart') +
        (p
          ? pill('localEdit', p.rules ? '编辑智能播放列表…' : '重命名本地歌单…', 'edit') +
            pill('localDelete', '删除当前歌单')
          : '') +
        pill('localRemoved', '查看已移除的歌曲…');
    if (v === 'source')
      content = [{ id: 'all', name: '所有音乐' }, { id: 'favorites', name: '仅显示收藏' }, ...db.lists]
        .map((item) =>
          pill(
            'localSource',
            item.name,
            item.id,
            item.id === view.source ? 'check' : item.rules ? 'star' : '',
          ),
        )
        .join('');
    if (v === 'columns')
      content = Object.entries(columns)
        .filter(([k]) => k !== 'title')
        .map(([k, [name]]) => pill('localColumn', name, k, view.columns.includes(k) ? 'check' : ''))
        .join('');
    showPop(b, content);
  }
  function manage(t, rows = [t], kind = 'songs', index = 0, point = null) {
    const keys = [...new Set(rows.map((x) => favoriteId(x, kind)))];
    const fav = keys.every((k) => db.favorites.includes(k));
    context = { rows, kind, index, keys, fav };
    const single = kind === 'songs' && rows.length === 1;
    const op = (text, key) => pill('localOp', text, key);
    const html =
      op(`播放（${rows.length} 首）`, 'play') +
      op('下一首播放', 'next') +
      op('加入播放队列', 'append') +
      op((fav ? '取消收藏' : '收藏') + modes[kind], 'favorite') +
      (kind === 'artists' ? op('查看所示歌曲', 'songs') : op('评分…', 'rating')) +
      op('添加到歌单…', 'add') +
      op('显示简介…', 'info') +
      (single
        ? op('在资源管理器中打开文件夹', 'reveal') +
          op('导入歌词…', 'lyrics') +
          op('上传到音乐云盘', 'upload')
        : '') +
      (source()?.ids ? op('从当前歌单移除', 'detach') : '') +
      op('从曲库移除…', 'remove');
    if (point) showPop(point, html);
    else modal(t.name, `<div class="row">${html}</div>`);
  }
  async function importLyrics(t) {
    if (!(await rpc('importLyrics', { id: t.id }))) return;
    tracks = await rpc('list');
    if (nowTrack()?.id === t.id) await loadLyrics(nowTrack());
    toast('已导入歌词');
  }
  async function setRemoved(ids, removed) {
    if (
      removed &&
      !confirm(`从曲库移除 ${ids.length} 首歌曲？磁盘文件将保留，之后可从「已移除的歌曲」恢复。`)
    )
      return;
    await rpc('setRemoved', { ids, removed });
    tracks = await rpc('list');
    if (dialog.open) dialog.close();
    refresh();
  }
  const playable = (rows) => rows.filter((t) => !t.missing);
  async function op(k) {
    const { rows, keys, fav, index } = context;
    const t = rows[0],
      ids = rows.map((t) => t.id);
    if (dialog.open) dialog.close();
    switch (k) {
      case 'play':
        return playSet(playable(rows));
      case 'next':
      case 'append':
        return enqueue(playable(rows), k === 'next');
      case 'favorite':
        db.favorites = fav
          ? db.favorites.filter((v) => !keys.includes(v))
          : [...new Set([...db.favorites, ...keys])];
        break;
      case 'rating':
        return modal(
          '评分',
          `<div class="row">${Array.from({ length: 6 }, (_, i) => pill('localRate', i ? '★'.repeat(i) : '清除评分', i, '', rows.every((t) => (stats(t).rating || 0) === i) ? 'chosen' : '')).join('')}</div>`,
        );
      case 'songs':
        return open(index, true);
      case 'add':
        return modal(
          '添加到歌单',
          `<div class="row">${
            pill('localEdit', '新建歌单…', 'add') +
            db.lists
              .filter((v) => v.ids)
              .map((v) => pill('localAdd', v.name, v.id))
              .join('')
          }</div>`,
        );
      case 'info':
        return modal(
          '显示简介',
          `<div class="localInfo">${rows.map((s) => `<div><b>${esc(s.name)}</b><small>${esc([cell(s, 'artist'), title(s), s.year, s.genre, cell(s, 'quality'), s.sampleRate && s.sampleRate + ' Hz', s.bitDepth && s.bitDepth + ' bit', fmt(dur(s)), cell(s, 'rating'), cell(s, 'plays') + ' 次播放', stats(s).lastPlayedAt && new Date(stats(s).lastPlayedAt).toLocaleString()].filter(Boolean).join(' · '))}</small></div>`).join('')}</div>`,
        );
      case 'lyrics':
        return importLyrics(t);
      case 'reveal':
        return rpc('revealLocal', { id: t.id });
      case 'upload':
        return upload(t);
      case 'detach':
        if (source()?.ids) source().ids = source().ids.filter((v) => !ids.includes(v));
        break;
      case 'remove':
        return setRemoved(ids, true);
    }
    refresh(true);
    return save();
  }
  const firstRule = () => ({ field: 'format', op: 'equals', value: 'FLAC', upper: 5 });
  function edit(v) {
    draft =
      v === 'edit'
        ? structuredClone(source())
        : {
            id: crypto.randomUUID(),
            name: '',
            ...(v === 'smart'
              ? { match: 'all', rules: [firstRule()] }
              : { ids: v === 'add' ? context.rows.map((t) => t.id) : [] }),
          };
    editor();
    $('#listName').focus();
  }
  function editor() {
    const opts = (entries, value) =>
      Object.entries(entries)
        .map(([k, l]) => `<option value="${esc(k)}" ${k === value ? 'selected' : ''}>${esc(l)}</option>`)
        .join('');
    const rules = draft.rules;
    const html = rules
      ? `<label>匹配 <select id="localMatch">${opts({ all: '全部条件', any: '任一条件' }, draft.match)}</select></label><div id="localRules">${rules
          .map((r, i) => {
            const text = ['genre', 'format'].includes(r.field);
            const input = (k, label) =>
              `<input data-rule="${k}" aria-label="${label}" value="${esc(r[k])}" ${text ? 'type="text"' : 'type="number" min="0" step="1"'}>`;
            return `<div class="smartRule" data-i="${i}"><select data-rule="field" aria-label="字段">${opts(fields, r.field)}</select>
        <select data-rule="op" aria-label="条件">${opts(Object.fromEntries(operations(r.field).map((k) => [k, labels[k]])), r.op)}</select>
        ${r.op === 'unknown' ? '' : input('value', '值')}${r.op === 'between' ? input('upper', '上限') : ''}${btn('localRule', 'close', '移除条件', i)}</div>`;
          })
          .join('')}</div>${pill('localRule', '添加条件', 'add', 'plus')}`
      : '';
    modal(
      rules ? '智能播放列表' : '本地歌单',
      `<div id="localEditor"><input class="text" id="listName" maxlength="128" aria-label="歌单名称" placeholder="歌单名称" value="${esc(draft.name)}">${html}<div class="row">${pill('dismiss', '取消')}${pill('localSave', '保存', '', '', 'primary')}</div></div>`,
      !!rules,
    );
    $('#localEditor').oninput = (e) => {
      const el = e.target,
        key = el.dataset.rule;
      if (el.id === 'listName') draft.name = el.value;
      if (el.id === 'localMatch') draft.match = el.value;
      if (!key) return;
      const r = rules[+el.closest('.smartRule').dataset.i];
      r[key] = el.value;
      if (key === 'field') {
        r.op = operations(r.field)[0];
        r.value = ['genre', 'format'].includes(r.field) ? '' : 0;
        r.upper = 5;
      }
      if (key === 'field' || key === 'op') editor();
    };
    $('#listName').onkeydown = (e) => {
      if (e.key === 'Enter') dispatch('localSave');
    };
  }
  async function scan(v) {
    if (v === 'cancel') return rpc('cancelScan');
    if (scanning) return;
    scanning = true;
    issues = [];
    refresh(true);
    try {
      const result = await (v === 'refresh' ? rpc('refreshLocal') : rpc('scan', { folder: v === 'folder' }));
      if (!result) return;
      if (result.cancelled) return toast('已取消扫描');
      tracks = await rpc('list');
      issues = result.issues;
      toast(`已扫描 ${result.scanned} 首，更新 ${result.updated} 首`);
      if (nowTrack()?.local) await loadLyrics(nowTrack());
    } finally {
      scanning = false;
      refresh(true);
    }
  }
  Object.assign(icons, {
    localUp: 'M12 21V3M4 11l8-8 8 8',
    localDown: 'M12 3v18M4 13l8 8 8-8',
    localSplit: 'M2 4h20v16H2zM9 4v16M15 4v16',
  });
  views.local = async () => html();
  Object.assign(actions, {
    scan,
    localMenu: menu,
    localSource: setSource,
    localOp: op,
    localEdit: edit,
    localMode: (v) => {
      drill = {};
      view.mode = v;
      refresh();
      return save();
    },
    localBack: () => {
      drill = {};
      refresh();
    },
    localPlay: (i) => {
      const rows = playable(playingList),
        t = playingList[+i];
      if (t?.missing && collection() === 'songs') return toast('文件已移动或删除，请刷新曲库');
      return playSet(rows, Math.max(0, rows.indexOf(t)));
    },
    localIssues: () =>
      modal(
        '扫描问题',
        `<p>无法读取以下项目，请检查路径、格式或访问权限。</p>${issues.map((v) => `<p>${esc(v)}</p>`).join('')}`,
      ),
    localRemoved: async () => {
      const removed = await rpc('removedLocal');
      modal(
        '已移除的歌曲',
        removed.length
          ? removed
              .map(
                (t) =>
                  `<div class="row">${esc(t.name)} ${esc(artist(t))}${pill('localRestore', '恢复', t.id)}</div>`,
              )
              .join('')
          : empty('没有已移除的歌曲'),
      );
    },
    localRestore: (id) => setRemoved([id], false),
    localReset: () => setSource('all'),
    localClear: (k) => {
      if (k) delete filters[k];
      else filters = {};
      refresh();
    },
    localFilter: (v) => {
      const [k, i] = v.split(':'),
        value = projection.sections[k][+i][0];
      const set = (filters[k] ??= new Set());
      if (set.has(value)) set.delete(value);
      else set.add(value);
      if (k === 'decade') delete filters.owner;
      if (k !== 'album') delete filters.album;
      refresh();
    },
    localIndex: (i) => $$('.localItem', page)[+i]?.scrollIntoView({ block: 'start' }),
    localToggle: (v) => {
      const k = collection();
      if (v === 'browser') view.browser = !view.browser;
      if (v === 'layout') view.layout[k] = !view.layout[k];
      if (v === 'sort') view.descending[k] = !view.descending[k];
      refresh();
      return save();
    },
    localSort: (k) => {
      ordered = false;
      view.descending.songs =
        (drill.album ? drill.sort || 'track' : tableSort) === k ? !view.descending.songs : false;
      if (drill.album) drill.sort = k;
      else tableSort = k;
      refresh();
      return save();
    },
    localColumn: (k) => {
      view.columns = view.columns.includes(k) ? view.columns.filter((c) => c !== k) : [...view.columns, k];
      refresh(true);
      return save();
    },
    localRate: (n) => {
      for (const t of context.rows) db.stats[t.id] = { ...stats(t), rating: +n };
      dialog.close();
      refresh(true);
      return save();
    },
    localAdd: (id) => {
      const p = db.lists.find((v) => v.id === id);
      p.ids = [...new Set([...p.ids, ...context.rows.map((t) => t.id)])];
      dialog.close();
      refresh(true);
      toast('已添加到「' + p.name + '」');
      return save();
    },
    localRule: (i) => {
      if (i === 'add') draft.rules.push(firstRule());
      else if (draft.rules.length > 1) draft.rules.splice(+i, 1);
      else return toast('请至少保留一个条件');
      editor();
    },
    localSave: () => {
      draft.name = draft.name.trim();
      if (!draft.name) return toast('请输入歌单名称');
      if (draft.rules && !draft.rules.every(valid)) return toast('请检查条件值、范围和评分（0 至 5）');
      const i = db.lists.findIndex((v) => v.id === draft.id);
      if (i < 0) db.lists.push(draft);
      else db.lists[i] = draft;
      dialog.close();
      return setSource(draft.id);
    },
    localDelete: () => {
      if (!source() || !confirm('确认删除「' + source().name + '」？曲库文件将保留。')) return;
      db.lists = db.lists.filter((p) => p !== source());
      return setSource('all');
    },
  });
  return {
    load,
    mount,
    project,
    manage,
    importLyrics,
    playback,
    valid,
    matches,
    refresh,
    save,
    visibility,
    flush: () => saving,
  };
})();
