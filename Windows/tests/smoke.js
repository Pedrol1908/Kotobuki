'use strict';
(async () => {
  const report = { version, passed: false, checks: [], failures: [], services: {} };
  function assert(cond, test) {
    if (!cond) throw Error(test);
    report.checks.push(test);
  }
  async function group(name, fn) {
    report.step = name;
    await save();
    try {
      await fn();
    } catch (e) {
      report.failures.push(
        name +
          ' · ' +
          e.message +
          ' ' +
          String(e.stack || '')
            .split('\n')[1]
            ?.replace(/http[^)]+\/([^/]+\.js)/, '$1'),
      );
    }
  }
  const shot = async (name) => {
    await wait(650);
    web(name);
    await wait(400);
  };
  const save = () => rpc('test', { report });
  const until = async (fn) => {
    for (let n = 0; n < 120; n++) {
      if (fn()) return;
      await wait(75);
    }
    throw Error('等待超时');
  };
  try {
    prefs.volume = 0;
    prefs.sync = false;
    prefs.cache = 0;
    prefs.theme = 'dark';
    prefs.intro = true;
    applyTheme();
    await group('歌词', async () => {
      let v = decodeLyrics({
        yrc: { lyric: '[0,1500](0,600,0)你(600,900,0)好' },
        tlyric: { lyric: '[00:00.00]Hello' },
      });
      assert(v.length === 1 && v[0].words[1].len === 900 && v[0].translation === 'Hello', 'YRC / 翻译对齐');
      assert(parseLyric('[00:01.3][00:04.05]hello')[1].at === 4050, 'LRC 多时间戳');
    });
    await group('本地', async () => {
      const track = tracks.find((x) => x.local);
      assert(track?.dt === 4000 && track.lyrics, 'WAV metadata & LRC');
      let r = await fetch('file/' + track.id, { headers: { Range: 'bytes=8-11' } });
      assert(r.status === 206 && (await r.text()) === 'WAVE', 'Range seek');
      await playSet([track, track]);
      await until(() => audio.currentTime > 0.1);
      assert(!audio.paused && audio.duration === 4, '本地解码播放');
      seek(1.9);
      await wait(200);
      syncLyrics(true);
      assert(lineIndex === 1, '本地跳转歌词');
      await step(1);
      assert(current === 1, '下一首');
      await step(-1);
      assert(current === 0, '上一首');
      await actions.shuffle();
      assert(queue.length === 2 && prefs.shuffle, '重复曲目随机保留');
      await toggle(false);
      assert(audio.paused, '暂停');
      await persist(true);
      let state = (await rpc('init')).state;
      assert(state.queue.length === 2 && state.current === 0, '播放快照');
      clearQueue();
      assert(!queue.length && current === -1, '清空播放队列');
    });
    await save();
    await group('音源包', async () => {
      let source = 'x00000000000000000000000000000000';
      const found = await providerSearch(source, 'Tone');
      assert(found[0].trackId === 'tone', '独立 Worker 搜索音源包');
      let item = externalSong(found[0], source);
      const src = await resolveTrack(item);
      assert(src.url.startsWith('asset/'), '包内音频寻址');
      await playSet([item]);
      await until(() => audio.currentTime > 0.1);
      assert(audio.duration === 4, '音源包内音频解码');
      clearQueue();
    });
    await group('主页', async () => {
      await until(() => $('#block-lists .card'));
      assert($$('.hero').length === 3 && $$('#block-lists .card').length >= 6, '主页在线推荐');
      await until(() => $('#block-lists img')?.naturalWidth > 0);
      assert($('#block-lists img').naturalWidth > 0, '推荐封面');
      await shot('home');
    });
    await group('搜索与播放', async () => {
      await go('search', { q: '海阔天空', type: 1 });
      assert(playingList.length > 0, '网易云搜索');
      assert(cover(playingList[0]), '歌曲封面元数据');
      await shot('results');
      let t = (await details([347230]))[0];
      assert(t?.id === 347230, '歌曲详情');
      await playSet([t]);
      await until(() => audio.currentTime > 0.1);
      assert(!audio.paused && duration() > 5, '线上音频流与解码');
      await until(() => lyrics.length > 0);
      assert(lyrics.length > 3, '同步歌词');
      seek(Math.min(duration() / 2, 42));
      await wait(500);
      assert(audio.currentTime > 2, '线上音频跳转');
      full(true);
      await shot('player');
      full(false);
      await toggle(false);
    });
    await save();
    await Promise.all(
      [
        ['charts', charts],
        ['artists', topArtists],
        ['albums', newAlbums],
        ['news', newSongs],
        ['podcasts', podcastList],
        ['suggest', async () => (await api('search/suggest/keyword', { s: '周杰' }, 'w+')).result.allMatch],
        ['qr', async () => (await rpc('qr')).img],
        [
          'fingerprint',
          async () => fingerprint(new Float32Array(32000).map((_, i) => Math.sin(i * 0.35) * 0.1)),
        ],
        ['iTunes', async () => (await sourceCall('itunes', 'catalog.search', { query: 'Beyond' })).items],
        ['qq', async () => providerSearch('qq', 'Beyond')],
      ].map(async ([name, fn]) => {
        try {
          report.services[name] = (await fn())?.length || 0;
        } catch (e) {
          report.services[name] = e.message.slice(0, 140);
        }
      }),
    );
    await group('详情', async () => {
      const first = (await recLists())[0];
      await go('detail', { id: first.id, kind: 'playlist' });
      assert(playingList.length > 0, '歌单曲目');
      let t = playingList.find((x) => x.al?.id && x.ar?.[0]?.id);
      if (t) {
        await go('detail', { id: t.al.id, kind: 'album' });
        assert(playingList.length > 0, '专辑曲目');
        await go('detail', { id: t.ar[0].id, kind: 'artist' });
        assert(playingList.length > 0, '歌手热门歌曲');
      }
    });
    await group('发现与播客', async () => {
      await go('discover', { cat: '精品歌单' });
      assert($$('.card', page).length > 0, '精品歌单列表');
      await go('podcasts');
      assert($$('.card', page).length > 0, '播客分类与推荐');
      let p = (await podcastList())[0];
      await go('detail', { id: p.id, kind: 'podcast' });
      assert(
        playingList.some((t) => t.program),
        '播客节目详情',
      );
      await go('search', { type: 10, q: 'Beyond' });
      assert($$('.card', page).length > 0, '专辑搜索');
      await go('search', { type: 100, q: 'Beyond' });
      assert($$('.card', page).length > 0, '歌手搜索');
      await go('search', { type: 1000, q: '民谣' });
      assert($$('.card', page).length > 0, '歌单搜索');
      await go('search', { type: 1009, q: '音乐' });
      assert($$('.card', page).length > 0, '播客搜索');
    });
    await group('互动只读', async () => {
      await comments(347230);
      assert($$('.comment').length > 0, '歌曲评论');
      const first = $('[data-a="replies"]');
      if (first) {
        await replies(first.dataset.v);
        assert($('.modalHead').textContent.includes('回复'), '评论回复');
      }
      await wiki(347230);
      report.services.wiki = $$('#modal p').length;
      dialog.close();
    });
    await group('设置与离线库', async () => {
      await go('settings', { tab: 'eq' });
      assert($$('[data-eq]').length === 10, '十段均衡器');
      await go('local');
      assert(playingList.length > 0, '本地库');
      side('queue');
      assert($('.queueList'), '队列侧栏');
      await shot('library');
    });
    await group('外观与显示', async () => {
      side('');
      prefs.theme = 'light';
      applyTheme();
      await go('settings', { tab: 'play' });
      assert($('[data-pref=mix]') && $('[data-pref=speed]'), '浅色播放设置');
      await go('settings', { tab: 'lyrics' });
      assert(
        $('[data-pref=style]')?.options.length === 4 && $('[data-pref=pv]')?.options.length === 18,
        '四种歌词布局与 18 种 PV 动效',
      );
      await go('settings', { tab: 'providers' });
      assert($('[data-a=removeSource]'), '音乐源管理');
      await actions.notices();
      assert($('#modal pre').textContent.includes('Microsoft WebView2'), '离线开源许可');
      dialog.close();
      prefs.theme = 'dark';
      applyTheme();
    });
    await group('离线错误处理和会话', async () => {
      await go('cloud');
      assert(page.textContent.includes('登录'), '未登录云盘提示');
      const item = tracks.find((x) => x.local);
      assert((await resolveTrack(item)).url.startsWith('file/'), '本地曲目离线解析');
      const invalid = await fetch('file/' + item.id, { headers: { Range: 'bytes=9999999-' } });
      assert(invalid.status === 416, '越界 Range 请求');
      const blocked = await fetch('rpc', { method: 'POST', body: '{}' });
      assert(blocked.status === 404, '拒绝无本地请求头的写入');
      const old = api;
      const requests = [];
      try {
        profile = { userId: 123 };
        api = async (path, data, mode) => {
          requests.push({ path, data, mode });
          if (path.includes('manipulate') && requests.length === 1) return { code: 512 };
          return { code: 200 };
        };
        await modifyList(71, 534, 'add');
        assert(requests.length === 2 && requests[1].data.trackIds === '["71","71"]', '模拟歌单 512 重试');
        await sendMessage(456, 'fixture');
        assert(
          requests.at(-1).mode === 'e' && requests.at(-1).data.userIds === '[456]',
          '模拟私信请求构造',
        );
        await like(71);
        assert(liked.has(71), '模拟收藏状态更新');
      } finally {
        api = old;
        profile = null;
        liked.clear();
      }
    });
    for (const key of [
      'artists',
      'fingerprint',
      'charts',
      'qr',
      'suggest',
      'podcasts',
      'albums',
      'news',
      'wiki',
    ]) {
      if (!(Number(report.services[key]) > 0)) report.failures.push(key + ' 无结果');
    }
    report.passed = !report.failures.length;
  } catch (e) {
    report.failures.push(e.message);
  } finally {
    await save();
    web('close');
  }
})();
