'use strict';
// Desktop LyricsService, LyricSourceMerger and QQMusicLyricMatcher.
const lyricSources = (() => {
  const names = {
    automatic: '自动',
    amll: 'AMLL TTML',
    netease: '网易云音乐',
    qqMusic: 'QQ 音乐',
    custom: '自定义',
  };
  const cache = new Map();
  const fold = (s) =>
    String(s || '')
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '');
  const clean = (s) =>
    String(s || '')
      .replace(/[(（\[【][^)）\]】]*[)）\]】]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  const artists = (s) =>
    String(s || '')
      .split(/[,，、/&]/)
      .map(fold)
      .filter(Boolean);
  const similar = (a, b) => !!a && !!b && (a.includes(b) || b.includes(a));
  const shares = (a, b) => artists(a).some((v) => artists(b).some((w) => similar(v, w)));
  function metadata(t) {
    return {
      id: t.id,
      title: t.name || '',
      artist: people(t)
        .map((a) => a.name || a)
        .join(','),
      album: album(t).name || '',
      duration: Math.floor(dur(t)),
    };
  }
  function score(candidate, song) {
    const delta = Math.abs(candidate.duration - song.duration);
    if (!Number.isFinite(delta) || delta > 8) return 0;
    const a = fold(candidate.title),
      b = fold(song.title),
      ca = fold(clean(candidate.title)),
      cb = fold(clean(song.title));
    if (!a || !b) return 0;
    const title = a === b ? 1 : ca && ca === cb ? 0.95 : similar(a, b) || similar(a, cb) ? 0.88 : 0;
    if (!title) return 0;
    const singer = !artists(song.artist).length
      ? 0.5
      : !artists(candidate.artist).length
        ? 0.25
        : shares(candidate.artist, song.artist)
          ? 1
          : 0.15;
    if (song.artist && candidate.artist && singer < 0.3) return 0;
    const albumA = fold(candidate.album),
      albumB = fold(song.album);
    const release = !albumA || !albumB ? 0.5 : albumA === albumB ? 1 : similar(albumA, albumB) ? 0.9 : 0.35;
    const duration = delta === 0 ? 1 : delta <= 2 ? 0.85 : delta <= 5 ? 0.7 : 0.5;
    const result = title * 0.45 + singer * 0.3 + duration * 0.15 + release * 0.1;
    return result >= 0.66 ? result : 0;
  }
  function matches(source, song) {
    if (!source || /<!DOCTYPE|<!ENTITY/i.test(source)) return false;
    const xml = new DOMParser().parseFromString(source, 'application/xml');
    if (xml.documentElement.localName !== 'tt') return false;
    const meta = Object.fromEntries(
      Array.from(xml.getElementsByTagNameNS('*', 'meta'), (n) => [
        n.getAttribute('key'),
        n.getAttribute('value'),
      ]),
    );
    if (meta.ncmMusicId && Number(meta.ncmMusicId) !== song.id) return false;
    const title = fold(meta.musicName),
      singer = fold(meta.artists);
    if (!title && !singer) return true;
    const okTitle =
      similar(title, fold(song.title)) || similar(fold(clean(meta.musicName)), fold(clean(song.title)));
    const okArtist = !singer || !song.artist || shares(meta.artists, song.artist);
    return !title ? okArtist : !singer ? okTitle : okTitle || okArtist;
  }
  function qrc(src) {
    return String(src || '')
      .split(/\r?\n/)
      .map((line) => {
        const match = line.match(/^(\[\d+,\d+\])(.*)$/);
        if (!match) return '';
        const words = Array.from(match[2].matchAll(/([^()]*)\((\d+),(\d+)\)/g), ([, text, at, len]) =>
          text ? '(' + at + ',' + len + ',0)' + text : '',
        ).join('');
        return words ? match[1] + words : line;
      })
      .filter(Boolean)
      .join('\n');
  }
  function template(input, song) {
    const raw = input.trim();
    if (!/^https:\/\/[^\s\\/?#{}@]+(?:[/?]|$)/i.test(raw) || /[\\#\x00-\x1f]/.test(raw))
      throw Error('请填写不含登录信息和片段的 HTTPS 模板');
    const expanded = raw.replace(/\{(id|artist|title|album|duration)\}/g, (_, key) =>
      encodeURIComponent(song[key] ?? 'sample').replace(
        /[!'()*]/g,
        (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
      ),
    );
    if (/[{}]/.test(expanded)) throw Error('歌词地址包含未知占位符');
    const u = new URL(expanded);
    if (u.host !== new URL(raw).host || u.username || u.password) throw Error('歌词地址无效');
    return u.href;
  }
  function parseCustom(text) {
    let lyric = text.trim(),
      translation = '';
    if (lyric.startsWith('{')) {
      const obj = JSON.parse(lyric);
      lyric =
        [obj.syncedLyrics, obj.lrc, obj.ttml, obj.text, obj.lrc?.lyric]
          .find((s) => typeof s === 'string')
          ?.trim() || '';
      translation = [obj.translation, obj.tlyric?.lyric].find((s) => typeof s === 'string') || '';
    }
    if (!lyric || !parseLyric(lyric).length) throw Error('没有可用的同步歌词');
    return { lrc: { lyric }, tlyric: { lyric: translation } };
  }
  const remote = (source, args) => rpc('lyricsSource', { source, ...args });
  const qqMatches = new Map();
  async function qq(song, current, request) {
    const main = song.artist.split(/[,，、/&]/)[0].trim();
    const titles = [...new Set([song.title, clean(song.title)].filter(Boolean))];
    const queries = main ? [...titles.map((t) => t + ' ' + main), ...titles] : titles;
    let match = qqMatches.get(song.id);
    if (!match || !score(match, song)) {
      match = null;
      for (const query of queries) {
        if (!current()) return;
        const rows = await request('qqSearch', { query });
        const best = rows
          .map((row) => ({ row, confidence: score(row, song) }))
          .sort((a, b) => b.confidence - a.confidence)[0];
        if (best?.confidence) {
          match = best.row;
          break;
        }
      }
      if (!match) return;
      qqMatches.set(song.id, match);
      if (qqMatches.size > 256) qqMatches.delete(qqMatches.keys().next().value);
    }
    if (!current()) return;
    const load = (verbatim) => request('qqLyrics', { ...match, verbatim });
    const primary = await load(true).catch(() => null);
    if (!current()) return;
    const fallback = primary && !primary.timed ? primary : await load(false).catch(() => null);
    if (!fallback && !primary) return;
    return {
      lrc: { lyric: fallback?.lyric || '' },
      yrc: { lyric: primary?.timed ? qrc(primary.lyric) : '' },
      tlyric: { lyric: primary?.translation || fallback?.translation || '' },
      romalrc: { lyric: primary?.roma || fallback?.roma || '' },
      yromalrc: { lyric: qrc(primary?.roma) },
    };
  }
  function selected(p) {
    return p.lyricCatalog.find((s) => s.id === p.lyricSelected) || p.lyricCatalog[0];
  }
  function best(ncm, amll, qqData) {
    if (amll?.lrc?.lyric && parseLyric(amll.lrc.lyric).length) return amll;
    if (ncm?.yrc?.lyric && parseLyric(ncm.yrc.lyric).length) return ncm;
    if (qqData?.yrc?.lyric && parseLyric(qqData.yrc.lyric).length)
      return { ...qqData, duet: ncm?.lrc?.lyric };
    if (!ncm?.instrumental && ncm?.lrc?.lyric && parseLyric(ncm.lrc.lyric).length) return ncm;
    if (qqData?.lrc?.lyric && parseLyric(qqData.lrc.lyric).length)
      return { ...qqData, duet: ncm?.lrc?.lyric };
    return ncm || {};
  }
  async function resolve(t, primary, show = () => {}, current = () => true, p = prefs, request = remote) {
    const song = metadata(t);
    const mode = p.lyricSource;
    const automatic = mode === 'automatic';
    const useA = mode === 'amll' || (automatic && p.lyricAMLL);
    const useQ = mode === 'qqMusic' || (automatic && p.lyricQQ);
    const custom = mode === 'custom' ? selected(p) : null;
    const key = JSON.stringify([song, mode, useA, useQ, custom]);
    if (!current()) return {};
    const cached = cache.get(key);
    if (cached && custom) return cached.data;
    let latest = cached;
    const consider = (data, quality, preview = false) => {
      if (!current() || !data || !(data.lrc?.lyric || data.yrc?.lyric)) return;
      if (
        latest &&
        (quality < latest.quality ||
          (quality === latest.quality && JSON.stringify(latest.data) === JSON.stringify(data)))
      )
        return;
      latest = { data, quality };
      if (preview) show(data);
    };
    if (cached) show(cached.data);
    let data;
    if (mode === 'custom') {
      if (!custom) throw Error('请先添加自定义歌词源');
      const url = template(custom.template, song);
      data = parseCustom(await request('custom', { url }));
      consider(data, 6);
    } else {
      const ncmTask = primary().catch(() => null);
      let ncm = automatic || mode === 'netease' ? await ncmTask : null;
      if (!current()) return {};
      const ncmQuality = (d) =>
        d?.instrumental ? 0 : d?.yrc?.lyric && parseLyric(d.yrc.lyric).length ? 4 : 2;
      if (ncm) consider(ncm, ncmQuality(ncm), useA || useQ);
      const [amll, q, reference] = await Promise.all([
        useA
          ? request('amll', { id: song.id })
              .then((text) => (matches(text, song) ? { lrc: { lyric: text } } : null))
              .catch(() => null)
          : null,
        useQ ? qq(song, current, request).catch(() => null) : null,
        ncmTask,
      ]);
      if (!current()) return {};
      if (!ncm && reference?.instrumental) ncm = reference;
      data = best(ncm, amll, q);
      if (data === amll) consider(data, 5);
      else if (data === ncm) consider(data, ncmQuality(data));
      else consider({ ...data, duet: reference?.lrc?.lyric }, data.yrc?.lyric ? 3 : 1);
    }
    if (!current()) return {};
    if (latest) {
      cache.delete(key);
      cache.set(key, latest);
      if (cache.size > 48) cache.delete(cache.keys().next().value);
    }
    return latest?.data || {};
  }
  return {
    names,
    template,
    metadata,
    matches,
    qrc,
    score,
    best,
    resolve,
    selected,
    parseCustom,
    clear: () => cache.clear(),
  };
})();

function changeLyricSource() {
  lyricSources.clear();
  persist();
  const song = nowTrack();
  if (isOnline(song) && !song.cloud && !song.local) loadLyrics(song).catch(problem);
}
function lyricSourceSettings() {
  const selected = lyricSources.selected(prefs);
  const rows = prefs.lyricCatalog
    .map(
      (s) =>
        '<div class="setting">' +
        pill(
          'useLyricSource',
          s.name,
          s.id,
          prefs.lyricSource === 'custom' && s.id === selected?.id ? 'check' : '',
        ) +
        pill('editLyricSource', '编辑', s.id) +
        '</div>',
    )
    .join('');
  return (
    '<div class="lyricSources"><h3>歌词来源</h3>' +
    selectSetting('lyricSource', '默认来源', lyricSources.names) +
    toggleSetting('lyricAMLL', '自动匹配 AMLL TTML') +
    toggleSetting('lyricQQ', '自动匹配 QQ 音乐歌词') +
    '<small>自动模式先显示网易云歌词。开启匹配后，AMLL 会收到公开歌曲编号，QQ 音乐会收到歌曲和歌手名称。可以单独指定来源。</small>' +
    '<h3>自定义歌词源</h3>' +
    rows +
    '<div class="setting">' +
    pill('editLyricSource', '添加歌词源', '', 'plus') +
    '</div>' +
    '<div class="customLyricsEditor" hidden></div></div>'
  );
}
function refreshSources(box) {
  box.outerHTML = lyricSourceSettings();
  changeLyricSource();
}
actions.useLyricSource = (id, b) => {
  prefs.lyricSelected = id;
  prefs.lyricSource = 'custom';
  refreshSources(b.closest('.lyricSources'));
};
actions.editLyricSource = (id, b) => {
  const box = b.closest('.lyricSources');
  const editor = $('.customLyricsEditor', box);
  const item = prefs.lyricCatalog.find((s) => s.id === id);
  editor.hidden = false;
  editor.innerHTML =
    '<label>名称<input data-name maxlength="64" value="' +
    esc(item?.name) +
    '"></label>' +
    '<label>HTTPS 地址模板<textarea data-template rows="3" maxlength="2048" placeholder="https://example.org/lyrics/{id}">' +
    esc(item?.template) +
    '</textarea></label>' +
    '<small>可使用 {id}、{title}、{artist}、{album}、{duration}。服务会收到模板中的歌曲信息。仅填写可信地址，请勿包含密码或密钥。</small><small role="alert"></small>' +
    '<div class="row">' +
    (item ? pill('removeLyricSource', '移除', item.id) : '') +
    pill('cancelLyricSource', '取消') +
    pill('storeLyricSource', '完成', id, '', 'primary') +
    '</div>';
  $('[data-name]', editor).focus();
  editor.scrollIntoView({ block: 'nearest' });
};
actions.cancelLyricSource = (_, b) => {
  b.closest('.customLyricsEditor').hidden = true;
};
actions.removeLyricSource = (id, b) => {
  prefs.lyricCatalog = prefs.lyricCatalog.filter((s) => s.id !== id);
  if (id === prefs.lyricSelected) prefs.lyricSelected = prefs.lyricCatalog[0]?.id || '';
  if (!prefs.lyricCatalog.length && prefs.lyricSource === 'custom') prefs.lyricSource = 'automatic';
  refreshSources(b.closest('.lyricSources'));
};
actions.storeLyricSource = (id, b) => {
  const editor = b.closest('.customLyricsEditor');
  const name = $('[data-name]', editor).value.trim(),
    template = $('[data-template]', editor).value.trim();
  try {
    if (!name) throw Error('请输入歌词源名称');
    lyricSources.template(template, {});
  } catch (error) {
    $('[role=alert]', editor).textContent = error.message;
    return;
  }
  const item = { id: id || crypto.randomUUID(), name, template };
  prefs.lyricCatalog = id
    ? prefs.lyricCatalog.map((s) => (s.id === id ? item : s))
    : [...prefs.lyricCatalog, item];
  prefs.lyricSelected = item.id;
  prefs.lyricSource = 'custom';
  refreshSources(b.closest('.lyricSources'));
};
