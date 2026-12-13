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
    await group('动画与定位', async () => {
      const track = tracks.find((x) => x.local);
      const reduced = motion.reduce.matches;
      const metrics = (report.motion = { reduced });
      const player = $('#immersive');
      const frames = async (ms, onFrame) => {
        const samples = [];
        const start = performance.now();
        while (performance.now() - start < ms) {
          const time = await Promise.race([new Promise(requestAnimationFrame), wait(750)]);
          if (!Number.isFinite(time)) throw Error('没有动画帧');
          samples.push(time);
          onFrame?.(time);
        }
        return samples;
      };
      const samples = [];
      try {
        await playSet([track, track]);
        await until(() => lyrics.length > 0 && audio.currentTime > 0.05);
        await toggle(false);
        full(true);
        await frames(400, () => samples.push(player.getBoundingClientRect().top));
        metrics.openPositions = new Set(samples.map((x) => Math.round(x))).size;
        assert(!player.hidden && (reduced || metrics.openPositions >= 3), '播放器自底部连续展开');
        await wait(340);
        assert(Math.abs(player.getBoundingClientRect().top) < 1, '播放器展开到位');
        const cover = $('#artwork > img');
        const small = cover.getBoundingClientRect().width;
        assert(Math.abs(small / cover.offsetWidth - 0.74) < 0.02, '暂停时封面缩至 74%');
        await until(() => $('#backdrop').dataset.renderer === 'mesh' || !$('#mesh').getContext('webgl'));
        metrics.renderer = $('#backdrop').dataset.renderer;
        const canvas = $('#mesh');
        const gl = metrics.renderer === 'mesh' && canvas.getContext('webgl');
        const pixels = () => {
          if (!gl) return;
          const bytes = new Uint8Array(4);
          const values = [];
          for (const x of [0.2, 0.5, 0.8])
            for (const y of [0.25, 0.5, 0.75]) {
              gl.readPixels(
                Math.floor(canvas.width * x),
                Math.floor(canvas.height * y),
                1,
                1,
                gl.RGBA,
                gl.UNSIGNED_BYTE,
                bytes,
              );
              values.push(...bytes.slice(0, 3));
            }
          return values;
        };
        await toggle(true);
        await wait(100);
        let before;
        await frames(50, () => {
          before = pixels();
        });
        const times = await frames(1050);
        const gaps = times
          .slice(1)
          .map((t, i) => t - times[i])
          .sort((a, b) => a - b);
        metrics.frames = times.length;
        metrics.sampleMs = Math.round(times.at(-1) - times[0]);
        metrics.medianMs = +gaps[Math.floor(gaps.length / 2)]?.toFixed(2);
        metrics.p95Ms = +gaps[Math.floor(gaps.length * 0.95)]?.toFixed(2);
        assert(reduced || times.length >= 6, '播放期间连续收到渲染帧');
        if (gl && !reduced) {
          let after;
          await frames(50, () => {
            after = pixels();
          });
          metrics.rgbDelta = before.reduce((s, v, i) => s + Math.abs(v - after[i]), 0);
          assert(metrics.rgbDelta > 0 && gl.getError() === gl.NO_ERROR, '网格背景采样像素随时间变化');
        } else assert(reduced || $('#ambient > div').getAnimations().length, '减弱动态效果或分层背景可用');
        assert(cover.getBoundingClientRect().width > small * 1.28, '播放后封面恢复尺寸');
        await toggle(false);
        assert(!$('#backdrop').classList.contains('flowing'), '暂停时背景停止流动');
        prefs.backdrop = 'still';
        await backdrop.change('logo.png');
        assert($('#backdrop').dataset.renderer === 'still', '静态模糊封面');
        prefs.backdrop = 'light';
        await backdrop.change('logo.png');
        assert(['mesh', 'layers'].includes($('#backdrop').dataset.renderer), '流动光影背景');
        prefs.backdrop = 'mesh';
        await backdrop.change('logo.png');
        lyrics = parseLyric(
          Array.from(
            { length: 18 },
            (_, i) => '[' + i * 1100 + ',1000](' + i * 1100 + ',1000,0)测试歌词 ' + (i + 1),
          ).join('\n'),
        );
        prefs.offset = 0;
        seek(0);
        redrawLines();
        const box = $('#fullLines .lines');
        const isCentered = () => {
          const a = $('.active', box).getBoundingClientRect(),
            b = box.getBoundingClientRect();
          return (
            Math.abs((a.top + a.bottom - b.top - b.bottom) / 2) < 2 &&
            b.bottom < $('footer').getBoundingClientRect().top
          );
        };
        assert(isCentered(), '歌词居中且视口不覆盖播放栏');
        audio.currentTime = 1.45;
        syncLyrics();
        const cascades = box.getAnimations({ subtree: true }).filter((a) => a.id === 'cascade');
        const delays = cascades.map((a) => a.effect.getTiming().delay);
        assert(reduced || (delays.includes(0) && delays.includes(50)), '正向换行相邻歌词错开 50 毫秒');
        assert(
          $('.active .lit.long', box) && $('.active .lit', box).style.getPropertyValue('--progress') > 0,
          '逐字进度和长音抬升',
        );
        assert(parseFloat($('.active .long', box).style.getPropertyValue('--expansion')) > 1, '长音连续膨胀');
        const positions = [];
        await frames(700, () => positions.push(Math.round($('.active', box).getBoundingClientRect().top)));
        assert(reduced || new Set(positions).size > 3, '歌词逐帧位移');
        await wait(410);
        assert(isCentered(), '正向弹簧收敛到中心');
        seek(0.2);
        const reverse = box
          .getAnimations({ subtree: true })
          .filter((a) => a.id === 'cascade')
          .map((a) => a.effect.getTiming().delay);
        assert(reduced || reverse.includes(25), '反向换行错开 25 毫秒');
        box.dispatchEvent(new WheelEvent('wheel'));
        const saved = box.scrollTop;
        audio.currentTime = 2.45;
        syncLyrics();
        assert(box.scrollTop === saved, '手动滚动暂不强制跟随');
        manualUntil = Date.now() - 10;
        syncLyrics();
        assert(box.scrollTop > saved, '手动滚动后恢复跟随');
        side('queue');
        const opacities = [];
        await frames(300, () => opacities.push(+getComputedStyle($('#fullQueue')).opacity));
        metrics.queueOpacities = new Set(opacities.map((o) => o.toFixed(3))).size;
        assert(reduced || opacities.some((v) => v > 0 && v < 1), '队列切换中间帧');
        side('lyrics');
        await wait(680);
        assert(
          !$('#fullLines').hidden && $('#fullQueue').hidden && !!$('#fullLines .active'),
          '队列切换中途反向',
        );
        side('');
        await wait(540);
        assert(player.classList.contains('solo') && !$('#artwork').hidden, '纯封面模式');
        side('lyrics');
        full(false);
        await wait(78);
        full(true);
        await wait(710);
        assert(!player.hidden && !player.inert && !!$('#fullLines .active'), '关闭中途重新展开');
        const oldLyric = $('#fullLines .active');
        await step(1);
        await step(-1);
        await until(() => !!$('#fullLines .active') && $('#fullLines .active') !== oldLyric);
        assert(
          current === 0 && !$('#fullLines .lines').inert && $$('#artwork img').length === 1,
          '连续切歌后歌词与封面有效',
        );
        full(false);
        await wait(390);
        assert(player.hidden && !$('#shell').inert && !$('#fullLines').childElementCount, '收起后释放歌词');
        side('lyrics');
        await wait(450);
        const inspector = $('#panel .lines');
        const focusTop =
          $('.active', inspector).getBoundingClientRect().top - inspector.getBoundingClientRect().top;
        assert(Math.abs(focusTop - Math.min(69.73, inspector.clientHeight * 0.24)) < 4, '侧栏歌词独立定位');
        side('queue');
        side('');
        await wait(90);
        side('queue');
        await wait(420);
        assert(!panel.hidden && !panel.inert && $('.queueList', panel), '侧栏收起时反向展开');
        side('');
      } finally {
        prefs.offset = 0;
        prefs.backdrop = 'mesh';
        full(false);
        side('');
        clearQueue();
      }
    });
    await group('迷你窗口', async () => {
      const original = [innerWidth, innerHeight];
      const heights = [];
      const record = () => heights.push(innerHeight);
      window.addEventListener('resize', record);
      actions.mini();
      try {
        await until(() => innerHeight <= 200 && !document.body.classList.contains('resizing'));
        assert(innerHeight <= 200 && $('footer').clientHeight > 0, '进入迷你窗口');
      } finally {
        actions.mini();
        await until(() => innerHeight === original[1] && innerWidth === original[0]);
        window.removeEventListener('resize', record);
      }
      assert(motion.reduce.matches || new Set(heights).size > 3, '迷你窗口连续缩放并恢复原尺寸');
    });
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
      assert(motion.reduce.matches || page.getAnimations().some((a) => a.id === 'page'), '页面切换动画');
      assert(!page.inert, '新页面恢复交互');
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
      report.motion.onlineRenderer = $('#backdrop').dataset.renderer;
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
      const obsolete = go('settings', { tab: 'lyrics' });
      await go('settings', { tab: 'eq' });
      await obsolete;
      assert(!page.inert && route.arg.tab === 'eq' && !$('[data-pref=pv]'), '连续导航不会覆盖最后一页');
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
        assert(requests.at(-1).mode === 'e' && requests.at(-1).data.userIds === '[456]', '模拟私信请求构造');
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
