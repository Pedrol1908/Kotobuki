'use strict';
// DesktopSongDetailView has one header and three independently loaded tabs.
const songPage = (() => {
  let model;
  const tabs = { details: '歌曲详情', lyrics: '歌词', comments: '评论' };
  function credit(kind, item) {
    const label = kind === 'album' ? marked(item) : item.name;
    return positiveSongID(item.id)
      ? '<button data-a="card" data-v="' + ref({ kind, t: item }) + '">' + esc(label) + '</button>'
      : esc(label);
  }
  views.song = async ({ id }, seq) => {
    if (!positiveSongID(+id)) throw Error('歌曲编号无效');
    const [t] = await details([+id]);
    if (!t) throw Error('网易云音乐没有返回这首歌曲的信息。');
    if (seq !== pageToken) return '';
    model = { t, seq, tab: 'details' };
    const credits = people(t)
      .map((a) => credit('artist', a))
      .join(' / ');
    return (
      '<div class="collection">' +
      img(cover(t), 640) +
      '<div class="collectionInfo"><small>歌曲</small><h1>' +
      esc(marked(t)) +
      '</h1><b>' +
      credits +
      '</b>' +
      (album(t).name ? '<div class="albumCredit">' + credit('album', album(t)) + '</div>' : '') +
      '<span>' +
      fmt(dur(t)) +
      '</span>' +
      (t.aliases?.length
        ? '<button class="summary" data-a="description">' + esc(t.aliases.join(' · ')) + '</button>'
        : '') +
      '<div class="collectionButtons">' +
      pill('songPlay', '播放', '0', 'play', 'primary') +
      btn('like', 'heart', '喜欢', t.id) +
      btn('songOptions', 'more', '更多操作') +
      '</div></div></div>' +
      tabset(tabs, model.tab, 'songTab') +
      '<div id="songContent">' +
      loading +
      '</div>'
    );
  };
  function active(m) {
    return m && m.seq === pageToken && route.name === 'song';
  }
  function paint(m) {
    if (!active(m)) return;
    const body = $('#songContent');
    if (!body) return;
    const { tab, t } = m,
      data = m[tab];
    if (!data) {
      body.innerHTML = loading;
      return;
    }
    if (tab === 'details') {
      body.innerHTML = '<h2>相似歌曲</h2>' + songs(data, m.seq, false);
      markPlaying();
    } else if (tab === 'lyrics') {
      body.innerHTML = data.length
        ? '<div class="songLyrics">' +
          data
            .map(
              (line) =>
                '<button data-a="songPlay" data-v="' +
                line.at / 1000 +
                '">' +
                esc(line.text) +
                (line.translation ? '<small>' + esc(line.translation) + '</small>' : '') +
                '</button>',
            )
            .join('') +
          '</div>'
        : empty('暂无歌词');
    } else {
      body.innerHTML = data.length
        ? data.map((c) => commentHTML(c, t.id, false)).join('')
        : empty('暂无评论');
    }
  }
  function mount() {
    const m = model;
    if (!active(m)) return;
    const { t } = m,
      id = t.id;
    const put = (tab, data) => {
      if (!active(m)) return;
      m[tab] = data;
      if (m.tab === tab) paint(m);
    };
    api('v1/discovery/simiSong', { songid: id, limit: 20, offset: 0 }, 'w+')
      .then((r) =>
        put(
          'details',
          (r.songs || []).map((s) => ({ ...simpleSong(s), source: album(t).id })),
        ),
      )
      .catch(() => put('details', []));
    lyricData(
      t,
      (d) => put('lyrics', decodeLyrics(d)),
      () => active(m),
    )
      .then((d) => put('lyrics', decodeLyrics(d)))
      .catch(() => put('lyrics', m.lyrics || []));
    api('v1/resource/comments/R_SO_4_' + id, { rid: id, limit: 40, offset: 0, beforeTime: 0 }, 'w+')
      .then((d) => put('comments', [...(d.hotComments || []), ...(d.comments || [])]))
      .catch(() => put('comments', []));
  }
  actions.songTab = (tab) => {
    if (!active(model) || !Object.hasOwn(tabs, tab) || model.tab === tab) return;
    model.tab = tab;
    for (const b of $$('[data-a=songTab]', page)) b.classList.toggle('chosen', b.dataset.v === tab);
    paint(model);
    motion.animate($('#songContent'), 'settings-page', [{ opacity: 0 }, { opacity: 1 }], 180);
  };
  actions.songPlay = (seconds) => {
    if (!active(model)) return;
    const t = model.t;
    return playSet([t], 0, false, { source: album(t).id || 0, seconds: Math.max(0, +seconds || 0) });
  };
  actions.songOptions = (_, b) => active(model) && songMenu(model.t, b);
  return { mount };
})();
