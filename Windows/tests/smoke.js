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
  const rect = (selector) => $(selector).getBoundingClientRect();
  const near = (x, y, tol = 2) => Math.abs(x - y) < tol;
  const hit = (selector) => {
    const r = rect(selector);
    return (
      document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest(selector) === $(selector)
    );
  };
  const resize = async (name, w, h) => {
    web('size-' + name);
    await until(() => near(innerWidth, w) && near(innerHeight, h));
    await wait(400);
  };
  const layout = (report.layout = {});
  async function checkCorners(label) {
    let reply;
    const receive = ({ data }) => {
      if (typeof data === 'string' && data.startsWith('corners:')) reply = data;
    };
    window.chrome.webview.addEventListener('message', receive);
    try {
      web('probe-corners');
      await until(() => !!reply);
      assert(reply === 'corners:rounded', label + '四角已裁圆且边缘可用');
    } finally {
      window.chrome.webview.removeEventListener('message', receive);
    }
  }
  const save = () => rpc('test', { report });
  const until = async (fn, attempts = 120) => {
    for (let n = 0; n < attempts; n++) {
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
    await group('扫码登录', async () => {
      const old = { rpc, api, profile, liked, accountLists, render, restore: togetherRoom.restore };
      const user = { userId: 42, nickname: '小雨' };
      let steps = [],
        generated = 0,
        commits = 0,
        stop,
        rejectSync,
        failedSave = false;
      const statuses = [],
        cancelled = [];
      const tick = async () => {
        statuses.push($('#qrText').textContent);
      };
      try {
        profile = null;
        liked = new Set();
        togetherRoom.restore = async () => {};
        render = async () => {};
        api = async (path) => {
          if (path === 'user/playlist')
            return new Promise((_, reject) => {
              rejectSync = reject;
            });
          throw Error('不应再次获取账号资料');
        };
        rpc = async (op, args) => {
          if (op === 'beginLogin') return ++generated;
          if (op === 'cancelLogin') {
            cancelled.push(args.attempt);
            return;
          }
          if (op === 'restoreAccount') return user;
          if (op === 'commitLogin') {
            if (failedSave) throw Error('本机保存失败');
            commits++;
            return user;
          }
          if (op !== 'loginStep') return old.rpc(op, args);
          const step = steps.shift();
          if (step === 'delay')
            return new Promise((resolve) => {
              stop = resolve;
            });
          if (step === 'error') throw Error('连接中断');
          if (step === 'qr')
            return {
              state: 'waiting',
              img: 'data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E',
            };
          if (step === 'reauthorize') return { state: step, code: 8821 };
          return { state: step };
        };
        steps = ['waiting', 'scanned', 'waiting', 'confirmed', 'error', 'verified'];
        const done = signInSheet('qr', tick);
        await until(() => !!rejectSync);
        assert(
          statuses[1].includes('手机') &&
            statuses[2].includes('等待网易云') &&
            statuses[3].includes('重新验证'),
          '扫码后短暂回到等待状态，不再要求重新扫码',
        );
        assert(
          !dialog.open && $('#me b').textContent === user.nickname && generated === 1 && commits === 1,
          '验证重试成功，音乐库返回前已更新账户并关闭窗口',
        );
        rejectSync(Error('模拟歌单加载失败'));
        await done;
        assert(
          profile === user && $('#toast').textContent.includes('音乐库同步失败'),
          '歌单失败保留已验证的账户',
        );
        profile = null;
        steps = ['scanned', 'confirmed', 'error', 'error', 'error'];
        await signInSheet('qr', tick);
        assert(
          dialog.open &&
            $('#qrText').textContent.includes('账号验证失败') &&
            $('[data-a=retryLogin]', dialog).textContent === '重新验证' &&
            !$('#qr img'),
          '连续验证失败保留重试入口，移除扫码提示',
        );
        failedSave = true;
        steps = ['verified'];
        await actions.retryLogin();
        assert(
          !profile && !$('#modal').inert && $('[data-a=retryLogin]', dialog).textContent === '重新保存',
          '会话保存失败不误报登录成功',
        );
        failedSave = false;
        api = async (path) => (path === 'user/playlist' ? { playlist: [] } : { ids: [7] });
        steps = ['verified'];
        await actions.retryLogin();
        assert(
          profile === user && liked.has(7) && commits === 2 && generated === 2,
          '手动重试沿用同一次授权',
        );
        profile = null;
        steps = ['delay', 'expired'];
        const late = signInSheet('qr', tick);
        await until(() => !!stop);
        await signInSheet('qr', tick);
        stop({ state: 'verified' });
        await late;
        assert(
          !profile && commits === 2 && cancelled.includes(3) && $('#qrText').textContent.includes('过期'),
          '刷新二维码后丢弃旧验证结果并标明过期',
        );
        stop = null;
        steps = ['delay'];
        const closed = signInSheet('qr', tick);
        await until(() => !!stop);
        dialog.close();
        stop({ state: 'verified' });
        await closed;
        await until(() => cancelled.includes(5));
        assert(commits === 2 && !profile, '关闭扫码窗口取消尚未完成的授权');
        steps = ['qr', 'scanned', 'reauthorize', 'verified'];
        await signInSheet('qr', tick);
        const official = $('#qr [data-a=webLogin]');
        assert(
          steps.length === 1 &&
            !profile &&
            commits === 2 &&
            !$('#qr img') &&
            $('#qrText').textContent.includes('8821') &&
            $('[data-a=retryLogin]', dialog).hidden &&
            official?.classList.contains('primary'),
          '8821 立即停用旧码，停止轮询并提供官方扫码入口',
        );
        steps = ['closed'];
        official.click();
        await until(() => $('#qrText')?.textContent.includes('已关闭'));
        assert(
          activeLogin.browser && generated === 7 && cancelled.includes(6) && !profile && commits === 2,
          '从 8821 转入官方登录，关闭官方窗口不保存账号',
        );
        steps = ['reauthorize'];
        await signInSheet('qr', tick);
        steps = ['expired'];
        $('[data-a=account]', dialog).click();
        await until(() => $('#qrText')?.textContent.includes('过期'));
        assert(
          generated === 9 && !activeLogin.browser && cancelled.includes(8) && !profile,
          '取码时返回 8821 也可重新创建独立扫码请求',
        );
        steps = ['reauthorize'];
        await signInSheet('qr', tick);
        steps = ['web', 'verified'];
        $('#qr [data-a=webLogin]').click();
        await until(() => profile === user && !dialog.open);
        assert(
          generated === 11 && commits === 3 && cancelled.includes(10),
          '官方扫码接续仍须经过验证且仅保存一次',
        );
        profile = null;
        await loadAccount();
        assert(profile === user && $('#me b').textContent === user.nickname, '启动时恢复已验证账号');
        profile = null;
        steps = ['error', 'error', 'error'];
        await signInSheet('web', tick);
        const stale = activeLogin.attempt;
        steps = ['closed'];
        await actions.retryLogin();
        assert(
          activeLogin.attempt !== stale && cancelled.includes(stale) && !profile,
          '官网连接断开后重试新建隔离窗口并注销旧请求',
        );
      } finally {
        cancelLogin();
        if (dialog.open) dialog.close();
        ({ rpc, api, profile, liked, accountLists, render } = old);
        togetherRoom.restore = old.restore;
        libraryGeneration++;
        clearTimeout(toastJob);
        $('#toast').hidden = true;
        nav();
      }
    });
    await group('登录方式与隐私窗口', async () => {
      try {
        await resize('tall', 980, 678);
        const qr = signInSheet();
        await until(() => $('#qr .qr')?.naturalWidth > 0);
        // Measure after pop-in completes, even when the compositor starts late.
        await Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished));
        const bounds = rect('.loginSheet');
        const title = rect('.loginSheet .modalHead h2');
        layout.login = {
          width: bounds.width,
          height: bounds.height,
          qrWidth: rect('.loginSheet img.qr').width,
          backingWidth: rect('#qr').width,
          titleOffset: title.left + title.width / 2 - bounds.left - bounds.width / 2,
        };
        assert(
          near(layout.login.titleOffset, 0) && title.left > rect('.loginSheet [data-a=dismiss]').right,
          '登录标题居中且不覆盖取消按钮',
        );
        assert(
          near(bounds.width, 680) &&
            near(bounds.height, 620) &&
            near(layout.login.qrWidth, 224) &&
            near(layout.login.backingWidth, 256),
          '登录面板与扫码图沿用 Mac 尺寸',
        );
        assert(
          $$('.loginPicker [role=tab]').length === 2 &&
            $('.loginPicker [aria-selected=true]').dataset.v === 'qr' &&
            hit('.loginFooter button'),
          '默认扫码登录和底部网页登录入口',
        );
        $('.loginPicker [data-v=sms]').click();
        await qr;
        assert(
          activeLogin.method === 'sms' &&
            !activeLogin.consent &&
            activeLogin.attempt == null &&
            !$('#officialPane') &&
            !$('#qr img'),
          '切换短信先销毁二维码，确认条款前无登录控件',
        );
        assert(
          $$('.smsTerms [data-a=open]')
            .map((b) => b.dataset.v)
            .join(',') === 'terms,privacy,children' && hit('.smsTerms [data-a=acceptSms]'),
          '短信条款的三份官方政策和同意按钮',
        );
        await shot('login-terms');
        $('.smsTerms [data-a=acceptSms]').click();
        await until(() => activeLogin?.ready || activeLogin?.ended);
        assert(
          activeLogin.ready && activeLogin.consent && activeLogin.method === 'sms' && !profile,
          activeLogin.ready
            ? '隐私 WebView 运行上游短信脚本与模拟控件，不向外发送短信'
            : '短信登录控件启动失败 ' + $('#qrText').textContent,
        );
        const old = activeLogin.attempt;
        $('.loginFooter button').click();
        assert(
          !$('.loginPicker') && $('.loginFooter button').textContent === '返回其他登录方式',
          '网页登录隐藏方式选择并提供返回',
        );
        // The native pane allows 35 seconds for the official site.
        await until(() => activeLogin?.ready || activeLogin?.ended, 500);
        assert(
          activeLogin.ready && activeLogin.method === 'web' && activeLogin.attempt !== old,
          '独立隐私 WebView 打开网易云官方登录页',
        );
        await resize('narrow', 620, 710);
        const panel = rect('#officialPane');
        assert(
          panel.top >= rect('.loginSheet .modalHead').bottom - 1 &&
            panel.bottom <= rect('.loginFooter').top + 1 &&
            panel.width < bounds.width &&
            hit('.loginFooter button'),
          '窄窗口保留官方页面上下控件',
        );
        $('.loginFooter button').click();
        await until(() => activeLogin?.ready || activeLogin?.ended);
        assert(
          activeLogin.ready && activeLogin.method === 'sms' && activeLogin.consent && !$('.smsTerms'),
          '返回原方式只在本次登录保留同意状态',
        );
        $('.loginSheet [data-a=dismiss]').click();
        await until(() => !activeLogin);
        await signInSheet('sms');
        assert(
          !activeLogin.consent && !!$('.smsTerms') && !$('#officialPane') && !profile,
          '关闭后重开需再次确认条款且没有写入账号',
        );
      } finally {
        cancelLogin();
        if (dialog.open) dialog.close();
        await resize('ref', 980, 592);
      }
    });
    await group('启动播放与通用偏好', async () => {
      const old = {
        rpc,
        api,
        render,
        play,
        profile,
        liked,
        accountLists,
        prefs,
        queue,
        originalQueue,
        current,
        heartModeEnabled,
        resumeAt,
        loadedId,
        restore: togetherRoom.restore,
      };
      let counter = 0,
        starts = 0,
        simulatedIds = [-3, 0, 71],
        release;
      const member = { userId: 22, nickname: '测试用户' };
      try {
        prefs = { ...prefs, startHeart: false };
        liked = new Set();
        profile = null;
        render = async () => {};
        rpc = async (op, arg) => (op === 'restoreAccount' ? member : old.rpc(op, arg));
        togetherRoom.restore = async () => {};
        play = async () => {
          starts++;
        };
        api = async (path) => {
          if (path === 'user/playlist') return { playlist: [{ id: 65 }] };
          if (path === 'v6/playlist/detail')
            return {
              playlist: { trackIds: simulatedIds.map((id) => ({ id })), trackCount: simulatedIds.length },
            };
          if (path === 'playmode/intelligence/list') {
            counter++;
            return { data: [{ id: 73 }, { id: 72 }] };
          }
          if (path === 'v3/song/detail')
            return {
              songs: [
                { id: 72, name: '二' },
                { id: 73, name: '三' },
              ],
            };
          throw Error('意外的启动请求');
        };
        await loadAccount();
        assert(
          !counter &&
            !starts &&
            !defaults.startHeart &&
            !defaults.clipboardOnLaunch &&
            defaults.searchSuggestions &&
            defaults.autoUpdate,
          '启动心动与剪贴板默认关闭，搜索联想和更新默认开启',
        );
        prefs.startHeart = true;
        prefs.shuffle = true;
        togetherRoom.restore = () => new Promise((resolve) => (release = resolve));
        const pending = loadAccount();
        await until(() => release && heartSeeds().join() === '71');
        assert(!counter, '等待一起听恢复完成，过滤无效收藏编号');
        release();
        await pending;
        assert(
          starts === 1 &&
            counter === 1 &&
            !prefs.shuffle &&
            heartModeEnabled &&
            current === 0 &&
            queue.map((t) => t.id).join() === '73,72' &&
            queue.every((t) => t.source === 65),
          '只在启动恢复时按推荐顺序播放并保留收藏来源',
        );
        const snapshot = { queue: queue.slice(), current, heartModeEnabled };
        await playSet([{ id: 33, name: '手动选择' }]);
        assert(!heartModeEnabled, '切换普通播放队列退出心动模式');
        restoreQueue(snapshot);
        assert(heartModeEnabled && nowTrack().id === 73, '重建队列恢复心动状态与当前歌曲');
        clearQueue();
        assert(!heartModeEnabled, '清空队列退出心动模式');
        togetherRoom.restore = async () => {
          throw Error('模拟房间服务不可用');
        };
        await loadAccount();
        assert(counter === 1 && !queue.length, '一起听状态未知时保留原播放选择');
        togetherRoom.restore = async () => {};
        simulatedIds = [];
        await loadAccount();
        assert(counter === 1 && !queue.length, '没有收藏时不请求心动推荐');
        simulatedIds = [71];
        const fixture = api;
        api = async (path, ...args) =>
          path === 'playmode/intelligence/list'
            ? new Promise((resolve) => (release = () => resolve({ data: [{ id: 73 }] })))
            : fixture(path, ...args);
        for (const cause of ['切歌', '换账号', '关闭选项']) {
          release = null;
          const load = loadAccount();
          await until(() => release);
          if (cause === '切歌') await playSet([{ id: 39, name: '现在播放' }]);
          if (cause === '换账号') accountRevision++;
          if (cause === '关闭选项') prefs.startHeart = false;
          release();
          await load;
          assert(nowTrack()?.id === 39 && !heartModeEnabled, '推荐请求期间' + cause + '不会被迟到的队列覆盖');
        }
        api = async (path, ...args) => {
          if (path === 'playmode/intelligence/list') throw Error('模拟推荐失败');
          return fixture(path, ...args);
        };
        prefs.startHeart = true;
        await loadAccount();
        assert(
          nowTrack().id === 39 && $('#toast').textContent.includes('无法自动启动'),
          '推荐失败保留队列并提示',
        );
        await openSettings('general');
        await Promise.allSettled(preferences.getAnimations().map((animation) => animation.finished));
        const options = $$('input[data-pref]', preferences).map((el) => el.dataset.pref);
        layout.general = {
          options,
          avatar: rect('.generalAccount img').width,
          themes: $$('.setting [data-choice=theme] button', preferences).length,
        };
        assert(
          options.slice(-4).join() === 'autoUpdate,clipboardOnLaunch,searchSuggestions,startHeart' &&
            options.includes('trackArtwork') &&
            options.includes('showPlayCount') &&
            near(rect('.generalAccount img').width, 42) &&
            $$('.setting [data-choice=theme] button', preferences).length === 3,
          '通用设置包含桌面版四个启动开关、外观分段和 42 像素账户图',
        );
        const search = $('[data-pref=searchSuggestions]', preferences);
        search.click();
        let queries = 0;
        api = async () => {
          queries++;
          return {};
        };
        $('#query').value = '测试输入';
        $('#query').oninput();
        await wait(320);
        assert(
          !prefs.searchSuggestions && !queries && $('#suggest').hidden,
          '关闭联想后输入内容不发往搜索服务',
        );
      } finally {
        $('#query').value = '';
        if (preferences.open) {
          preferences.close();
          await wait(60);
        }
        ({
          rpc,
          api,
          render,
          play,
          profile,
          liked,
          accountLists,
          prefs,
          queue,
          originalQueue,
          current,
          heartModeEnabled,
          resumeAt,
          loadedId,
        } = old);
        togetherRoom.restore = old.restore;
        libraryGeneration++;
        clearTimeout(toastJob);
        $('#toast').hidden = true;
        applyTheme();
        nav();
        renderBar();
        persist();
      }
    });
    await group('启动链接与收藏界面', async () => {
      const old = { api, prefs, play, queue, current, originalQueue, loadedId, resumeAt, heartModeEnabled };
      let reads = 0,
        at,
        searchesBefore = searches.slice();
      try {
        prefs = {
          ...prefs,
          clipboardOnLaunch: false,
          lyricSource: 'netease',
          trackArtwork: true,
          showPlayCount: true,
        };
        applyTheme();
        const fixture = async () => {
          reads++;
          return '分享歌曲 https://music.163.com/#/song?id=78&tracking=ignore';
        };
        await launchInspector(fixture)();
        assert(reads === 0, '关闭识别时不会访问剪贴板');
        const room = parseLaunchLink(
          'https://st.music.163.com/listen-together/share/?roomId=123&inviterId=456&extra=omit',
        );
        assert(
          room?.kind === 'room' &&
            !room.url.includes('extra') &&
            parseLaunchLink('https://music.163.com/m/song?ID=105。')?.id === 105,
          '本地识别移动版歌曲与一起听链接，只保留必要参数',
        );
        assert(
          [
            'https://music.163.com.example.org/song?id=3',
            'https://music.163.com@invalid.test/song?id=1',
            'https://music.163.com/song?id=0',
            'https://music.163.com/song?id=1e4',
            'file:///song?id=3',
            'https://music.163.com/playlist?id=33',
          ].every((x) => !parseLaunchLink(x)),
          '忽略仿冒域名、非法编号和非歌曲链接',
        );
        const track = {
          id: 78,
          name: '测试歌曲',
          ar: [{ name: '歌手', id: 36 }],
          al: { id: 91, name: '专辑' },
          dt: 200000,
        };
        api = async (path) => {
          if (path === 'v3/song/detail') return { songs: [track] };
          if (path === 'v1/discovery/simiSong') return { songs: [{ id: 79, name: '相似歌曲' }] };
          if (path === 'song/lyric/v1')
            return { lrc: { lyric: '[00:03.00]歌词' }, tlyric: { lyric: '[00:03.00]译文' } };
          if (path === 'v1/resource/comments/R_SO_4_78')
            return {
              hotComments: [{ content: '精彩', user: { nickname: '用户' }, time: 1 }],
              comments: [{ content: '最新', time: 1 }],
            };
          if (path === 'v6/playlist/detail')
            return { playlist: { id: 51, name: '测试歌单', playCount: 12345, tracks: [track] } };
          throw Error('未覆盖的歌曲请求 ' + path);
        };
        prefs.clipboardOnLaunch = true;
        const inspect = launchInspector(fixture);
        await inspect();
        await inspect();
        assert(
          reads === 1 && dialog.open && !!$('#openLaunchLink') && !dialog.textContent.includes('tracking'),
          '只读取一次模拟剪贴板，显示确认框，不显示原文',
        );
        $('#openLaunchLink').click();
        await until(() => $('.song', page)?.dataset.id === '79');
        assert(
          route.name === 'song' &&
            route.arg.id === 78 &&
            searches.join() === searchesBefore.join() &&
            $$('#page [data-a=songTab]').length === 3 &&
            $('.collectionInfo h1').textContent === track.name,
          '确认后进入歌曲详情和相似歌曲，未写入搜索记录',
        );
        actions.songTab('comments');
        await until(() => $$('#songContent .comment').length === 2);
        assert(
          $('#songContent').textContent.includes('精彩') && $('#songContent').textContent.includes('最新'),
          '详情页合并精彩评论和最新评论',
        );
        actions.songTab('lyrics');
        await until(() => $('.songLyrics small'));
        play = async (i, seconds) => {
          at = seconds;
        };
        $('.songLyrics button').click();
        await until(() => at !== undefined);
        assert(
          at === 3 && nowTrack().id === 78 && nowTrack().source === 91,
          '点击翻译歌词从指定时间播放并保留专辑来源',
        );
        await go('detail', { kind: 'playlist', id: 51 });
        const image = rect('.collectionTracks .song img');
        assert(
          near(image.width, 42) &&
            near(image.height, 42) &&
            near(rect('.collectionTracks .song').height, 54) &&
            image.left < rect('.collectionTracks .index').left &&
            rect('.collectionInfo .playCount').width > 0,
          '歌单默认使用 42 像素封面、54 像素行高和播放量',
        );
        prefs.trackArtwork = false;
        prefs.showPlayCount = false;
        applyTheme();
        assert(
          !rect('.collectionTracks .song img').width &&
            near(rect('.collectionTracks .song').height, 46) &&
            !rect('.collectionInfo .playCount').width,
          '关闭歌曲封面与播放量后恢复 46 像素紧凑行',
        );
      } finally {
        if (dialog.open) dialog.close();
        ({ api, prefs, play, queue, current, originalQueue, loadedId, resumeAt, heartModeEnabled } = old);
        applyTheme();
        renderBar();
        historyPages = [];
        await go('home', {}, true);
      }
    });
    if (await rpc('loginTestOnly')) {
      report.scope = 'login';
      report.failures.push(...new Set(runtimeErrors));
      report.passed = !report.failures.length;
      return;
    }
    await group('歌词', async () => {
      let v = decodeLyrics({
        yrc: { lyric: '[0,1500](0,600,0)你(600,900,0)好' },
        tlyric: { lyric: '[00:00.00]Hello' },
      });
      assert(v.length === 1 && v[0].words[1].len === 900 && v[0].translation === 'Hello', 'YRC / 翻译对齐');
      assert(parseLyric('[00:01.3][00:04.05]hello')[1].at === 4050, 'LRC 多时间戳');
    });
    await group('歌词来源与优先级', async () => {
      const song = {
        id: 990550,
        name: '晴天 (现场)',
        ar: [{ name: '小雨' }],
        dt: 185600,
        al: { name: '风云' },
      };
      const meta = lyricSources.metadata(song),
        match = { ...meta, id: 4, title: '晴天', duration: 181 };
      const doc =
        '<tt xmlns="http://www.w3.org/ns/ttml"><head><metadata><meta key="ncmMusicId" value="990550"/><meta key="musicName" value="晴天"/></metadata></head><body><div><p begin="1s" end="2s">阳光</p></div></body></tt>';
      const ncm = { lrc: { lyric: '[00:01.00]星星' } };
      const qrc = '[ar:小雨]\n[1000,1200]天(1000,400)空(1400,800)';
      const tags = lyricSources.qrc(qrc);
      assert(
        meta.duration === 185 &&
          tags === '[1000,1200](1000,400,0)天(1400,800,0)空' &&
          parseLyric(tags)[0].words[1].at === 1400,
        'QQ 逐字时长和正文转为统一时间轴',
      );
      assert(
        lyricSources.score(match, meta) > 0.66 &&
          !lyricSources.score({ ...match, artist: '星星' }, meta) &&
          !lyricSources.score({ ...match, duration: 194 }, meta) &&
          !lyricSources.score({ ...match, title: '别曲' }, meta),
        'QQ 匹配校验歌名、歌手和八秒时长容差',
      );
      assert(
        lyricSources.matches(doc, meta) &&
          !lyricSources.matches(doc, { ...meta, id: 200 }) &&
          !lyricSources.matches(doc, { ...meta, title: '别曲' }) &&
          !lyricSources.matches('<html/>', meta),
        'AMLL 排除错号、错名与无效文档',
      );
      const parse = (text) => decodeLyrics(lyricSources.parseCustom(text))[0];
      assert(
        parse('\uFEFF[00:02]月光').at === 2000 &&
          parse(doc).text === '阳光' &&
          parse(JSON.stringify({ ...ncm, tlyric: { lyric: '[00:01]Stars' } })).translation === 'Stars',
        '自定义歌词支持 LRC、TTML 和嵌套 JSON 翻译',
      );
      const url = 'https://example.org/{id}?q={title}&s={artist}&a={album}&t={duration}';
      const rendered = new URL(lyricSources.template(url, { ...meta, title: 'A & B?#' }));
      assert(
        rendered.pathname === '/990550' &&
          rendered.searchParams.get('q') === 'A & B?#' &&
          rendered.searchParams.get('a') === meta.album &&
          rendered.searchParams.get('s') === meta.artist &&
          rendered.searchParams.get('t') === '185',
        '模板参数逐项编码，不会注入额外参数',
      );
      const throws = (fn) => {
        try {
          fn();
          return false;
        } catch {
          return true;
        }
      };
      assert(
        [
          'http://example.org',
          'https://u:p@example.org/',
          'https://{artist}.org/',
          'https://example.org/{unknown}',
          'file:///a',
        ].every((raw) => throws(() => lyricSources.template(raw, meta))) &&
          throws(() => parse('一段普通文本')),
        '拒绝不可信模板格式和无时间歌词',
      );
      const pref = { ...defaults },
        calls = [],
        previews = [];
      let available = false;
      const request = async (source, args) => {
        calls.push(source);
        if (source === 'amll') return available ? doc : '';
        if (source === 'qqSearch') return [{ ...match, artist: '别人' }, match];
        if (source === 'qqLyrics')
          return args.verbatim
            ? { timed: true, lyric: qrc, translation: '[00:01]Sky' }
            : { lyric: '[00:01]天空' };
        if (source === 'custom' && args.url === lyricSources.template(url, meta))
          return JSON.stringify({ syncedLyrics: '[00:02]飞鸟' });
        throw Error('意外的歌词请求');
      };
      const resolve = () =>
        lyricSources.resolve(
          song,
          async () => ncm,
          (d) => previews.push(d),
          () => true,
          pref,
          request,
        );
      const first = await resolve();
      assert(
        previews[0] === ncm &&
          decodeLyrics(first)[0].translation === 'Sky' &&
          first.yrc.lyric === tags &&
          calls.filter((x) => x === 'qqLyrics').length === 2,
        '网易云先显示，自动匹配 QQ 逐字与逐行回退',
      );
      const timed = { ...ncm, yrc: { lyric: tags } };
      assert(
        lyricSources.best(timed, null, first) === timed &&
          lyricSources.best(ncm, null, { lrc: first.lrc }) === ncm,
        '已显示的网易云逐字歌词和逐行歌词不被同档 QQ 覆盖',
      );
      available = true;
      const upgraded = await resolve();
      assert(
        previews.at(-1) === first &&
          upgraded.lrc.lyric === doc &&
          calls.filter((x) => x === 'qqSearch').length === 1,
        '匹配缓存立即显示并允许 AMLL 升级，复用已核验的 QQ 曲目',
      );
      available = false;
      assert((await resolve()) === upgraded, '第三方临时失败不会使缓存降级');
      pref.lyricSource = 'netease';
      calls.length = 0;
      assert((await resolve()) === ncm && calls.length === 0, '指定网易云时不请求任何其他歌词源');
      pref.lyricSource = 'custom';
      pref.lyricCatalog = [{ id: 'local', template: url }];
      pref.lyricSelected = 'local';
      assert(
        decodeLyrics(await resolve())[0].text === '飞鸟' &&
          (await resolve()).lrc.lyric === '[00:02]飞鸟' &&
          calls.join() === 'custom',
        '自定义地址按选择请求并复用缓存',
      );
      lyricSources.clear();
    });
    await group('切歌与歌词来源设置', async () => {
      const old = { queue, current, prefs: structuredClone(prefs), api, profile, lyrics, lyricData };
      const first = { id: 990551, name: '示例甲' },
        second = { id: 990552, name: '示例乙' };
      try {
        queue = [];
        const container = document.createElement('div');
        container.hidden = true;
        document.body.append(container);
        try {
          container.innerHTML = lyricSourceSettings();
          const click = (a) => $('[data-a=' + a + ']', container).click();
          click('editLyricSource');
          $('[data-name]', container).value = '自检';
          $('[data-template]', container).value = 'http://example.org';
          click('storeLyricSource');
          assert(
            $('[role=alert]', container).textContent && !prefs.lyricCatalog.length,
            '编辑器内提示 HTTPS 校验失败',
          );
          $('[data-template]', container).value = 'https://example.org/{id}';
          click('storeLyricSource');
          assert(
            prefs.lyricSource === 'custom' && prefs.lyricSelected === prefs.lyricCatalog[0].id,
            '新建歌词源并自动选用',
          );
          click('editLyricSource');
          click('removeLyricSource');
          assert(
            prefs.lyricSource === 'automatic' && !prefs.lyricCatalog.length && !prefs.lyricSelected,
            '移除最后一个自定义源回到自动模式',
          );
        } finally {
          container.remove();
        }
        const calls = [];
        profile = { userId: 1234 };
        api = async (path, data, mode) => {
          calls.push([path, data, mode]);
          return { lrc: '[00:01]云盘' };
        };
        const uploaded = simpleSong({ ...first, pc: {}, cloudId: 771 });
        const embedded = await lyricData(uploaded);
        assert(
          uploaded.isCloudUpload &&
            embedded.lrc.lyric === '[00:01]云盘' &&
            calls.length === 1 &&
            calls[0][0] === 'cloud/lyric/get' &&
            calls[0][1].songId === 771 &&
            calls[0][1].userId === 1234 &&
            calls[0][2] === 'e',
          '云盘上传标记保留且使用账户内嵌歌词',
        );
        const local = await lyricData({ id: 'local:test', local: true, lyrics: '[00:01]本地' });
        assert(local.lrc.lyric === '[00:01]本地' && calls.length === 1, '本地内嵌歌词无需联网');
        api = async () => ({ pureMusic: true });
        assert((await neteaseLyrics(first.id)).instrumental, '纯音乐缺少歌词时提供提示');
        queue = [first, second];
        current = 0;
        const pending = [];
        lyricData = async (t, show, isCurrent) =>
          new Promise((resolve) => pending.push({ show, isCurrent, resolve }));
        const a = loadLyrics(first);
        current = 1;
        const b = loadLyrics(second);
        const c = loadLyrics(second);
        const emit = (word) => ({ lrc: { lyric: '[00:00]' + word } });
        pending[2].resolve(emit('最终'));
        await c;
        pending[0].show(emit('旧预览'));
        pending[1].resolve(emit('旧来源'));
        pending[0].resolve(emit('旧曲'));
        await Promise.all([a, b]);
        assert(
          !pending[0].isCurrent() &&
            !pending[1].isCurrent() &&
            pending[2].isCurrent() &&
            lyrics[0].text === '最终' &&
            !lyricsLoading,
          '切歌和同一首歌重选来源后忽略迟到的预览和结果',
        );
      } finally {
        ({ queue, current, prefs, api, profile, lyrics, lyricData } = old);
        lyricRequest++;
        lyricsLoading = false;
        redrawLines();
        persist();
      }
    });
    await group('通知歌词与自定义逐行动画', async () => {
      const sent = [];
      const test = createLyricNotices((title, opts) => {
        const item = {
          title,
          ...opts,
          close() {
            this.closed = true;
          },
        };
        sent.push(item);
        return item;
      });
      const p = { ...defaults, notifyLyrics: true, notifyContent: 'both', notifyTitle: '{歌名} · {歌词}' };
      const song = { id: 43, name: '夜曲', ar: [{ name: '自检歌手' }], picUrl: 'cover/43' };
      const rows = [{ text: 'Echo', translation: '回声' }, { text: '晚风' }];
      const show = (i = 0, playing = true, front = true) => test.present(p, song, i, rows, playing, front);
      show();
      show();
      assert(
        sent.length === 1 &&
          sent[0].silent &&
          sent[0].icon === 'cover/43' &&
          sent[0].title === '夜曲 · Echo' &&
          sent[0].body === '自检歌手\nEcho\n回声\n下一句：晚风',
        '模拟歌词通知的去重、封面、占位符和静音',
      );
      p.notifyForeground = false;
      show();
      assert(sent[0].closed && sent.length === 1, '前台禁用后撤回');
      show(1, true, false);
      show(1, false, false);
      assert(sent.length === 2 && sent[1].closed, '后台显示及暂停撤回');
      p.notifyDismiss = false;
      p.notifyArtwork = false;
      p.notifyFallback = true;
      show(-1, true, false);
      show(-1, false, false);
      assert(
        !sent[2].closed && !sent[2].icon && sent[2].title === '夜曲 · 夜曲',
        '无歌词使用曲目信息和暂停保留选项',
      );
      test.clear();
      const timing = motion.cascadeTiming(8, 4000, 1100);
      assert(
        timing(0, 0).ms === 740 && timing(1, 1).delay === 69 && timing(2, 2).delay === 95,
        '自定义动效逐行增加延迟',
      );
      assert(
        timing(2, 2).bounce > timing(1, 1).bounce && timing(2, 2).ms < timing(1, 1).ms,
        '追赶速度和回弹随顺序变化',
      );
      assert(
        motion.cascadeTiming(6, 600, 320)(0, 0).bounce === 0 && !motion.cascadeTiming(6, 500, 259),
        '短间隔关闭回弹，低于阈值直接定位',
      );
    });
    await group('本地', async () => {
      const track = tracks.find((x) => x.local && x.dt === 4000);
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
      const oldLoop = prefs.loop;
      try {
        prefs.loop = 2;
        const initial = audio;
        await step(1, true);
        assert(current === 0 && audio !== initial && !audio.paused, '单曲循环重播本曲');
        prefs.loop = 1;
        await step(1, true);
        await step(1, true);
        assert(current === 0 && !audio.paused, '列表循环从末尾回到首曲');
      } finally {
        prefs.loop = oldLoop;
      }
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
    await group('均衡器预设与音频输出', async () => {
      const saved = structuredClone(prefs);
      try {
        const legacy = { eq: [1, -1, 0, 0, 0, 0, 0, 0, 0, 0] };
        const migrated = structuredClone(defaults);
        graphicEQ.restore(migrated, legacy);
        assert(
          migrated.eqEnabled && migrated.eqPreset === 'custom' && migrated.eq[1] === -1,
          '保留旧版已生效的非零曲线',
        );
        graphicEQ.restore(migrated, {
          eq: [NaN, -30, 18, ...Array(7).fill(0)],
          eqEnabled: false,
          eqPreamp: 18,
        });
        assert(
          migrated.eqPreamp === 6 && migrated.eq.slice(0, 3).join() === '0,-12,12' && !migrated.eqEnabled,
          '限制前置放大和频段的异常值',
        );
        assert(
          eqFrequencies.join() === '31.25,62.5,125,250,500,1000,2000,4000,8000,16000' &&
            Object.keys(eqCurves).length === 15,
          '编译自 Swift 的十个中心频率和十五条曲线',
        );
        for (const [name, curve] of Object.entries(eqCurves)) {
          graphicEQ.select(migrated, name);
          assert(
            [migrated.eqPreamp, ...migrated.eq].join() === curve.join() && graphicEQ.names[name],
            '预设与原版曲线一致 · ' + name,
          );
        }
        await go('settings', { tab: 'play' });
        const control = (key) => $('[data-pref=' + key + ']', preferences);
        const change = (el, value) => {
          if (el.type === 'checkbox') el.checked = value;
          else el.value = value;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        const preset = control('eqPreset'),
          gain = $('[data-eq="5"]', preferences),
          preamp = control('eqPreamp');
        assert(
          preset.options.length === 16 && $$('.equalizer [data-eq]', preferences).length === 10,
          '播放页含自定义预设与十段调节',
        );
        change(control('eqEnabled'), true);
        change(preset, 'bassBoost');
        assert(
          prefs.eqPreamp === -6 && prefs.eq.join() === '7,6,5,3,1,0,0,0,0,0' && preamp.value === '-6',
          '低音增强同时应用前置衰减和各频段',
        );
        $('.equalizer', preferences).scrollIntoView({ block: 'center' });
        await until(() => preferences.getAnimations().every((a) => !a.pending && a.playState !== 'running'));
        await document.fonts.ready;
        layout.equalizer = {
          band: rect('#eq label'),
          slider: rect('#eq input'),
          spacing: rect('#eq label+label').x - rect('#eq label').right,
        };
        assert(
          near(layout.equalizer.band.width, 58) &&
            near(layout.equalizer.slider.height, 78) &&
            near(layout.equalizer.spacing, 12),
          '均衡器频段宽 58、间距 12、滑动范围 78',
        );
        await shot('equalizer');
        change(gain, 3.5);
        change(preamp, -2.5);
        change(control('eqEnabled'), false);
        assert(
          prefs.eqPreset === 'custom' &&
            preset.value === 'custom' &&
            prefs.eq[5] === 3.5 &&
            gain.title === '3.5 dB' &&
            prefs.eqPreamp === -2.5,
          '手动调节切到自定义，关闭后保留小数增益',
        );
        await persist(true);
        const stored = (await rpc('init')).state.prefs;
        const restored = { ...defaults, ...stored };
        graphicEQ.restore(restored, stored);
        assert(
          !restored.eqEnabled &&
            restored.eqPreset === 'custom' &&
            restored.eq[5] === 3.5 &&
            restored.eqPreamp === -2.5,
          '重载保存的自定义曲线、开关与前置放大',
        );
        async function measure(enabled, preamp) {
          const c = new OfflineAudioContext(1, 48000, 48000);
          const g = graphicEQ.create(c, c.destination, {
            eqEnabled: enabled,
            eqPreamp: preamp,
            eq: eqFrequencies.map((f) => (f === 1000 ? 6 : 0)),
          });
          const signal = c.createOscillator(),
            level = c.createGain();
          signal.frequency.value = 1000;
          level.gain.value = 0.01;
          signal.connect(level).connect(g.input);
          signal.start();
          const samples = (await c.startRendering()).getChannelData(0).subarray(24000);
          return +(
            10 * Math.log10(samples.reduce((sum, v) => sum + v * v, 0) / samples.length / 0.00005)
          ).toFixed(3);
        }
        const result = (report.equalizer = {
          bypass: await measure(false, -3),
          boost: await measure(true, 0),
          combined: await measure(true, -3),
        });
        assert(
          near(result.bypass, 0, 0.1) && near(result.boost, 6, 0.1) && near(result.combined, 3, 0.1),
          '48 kHz 离线正弦输出实测旁路 0、单段 +6、叠加前置 +3 dB',
        );
      } finally {
        preferences.close();
        prefs = saved;
        equalizerGraph?.update(prefs);
        persist();
      }
    });
    await group('悬浮歌词双窗口', async () => {
      const saved = structuredClone(prefs);
      const snapshots = {};
      let ready = false,
        serial = 0,
        locked;
      function onReport({ data }) {
        const info = data?.panelReport;
        if (!info) return;
        if (info.ready) ready = true;
        if (info.read) snapshots[info.read] = info;
        if ('locked' in info) locked = info.locked;
      }
      channel.addEventListener('message', onReport);
      const send = (probe) => channel.postMessage({ probe, id: serial });
      const inspect = async () => {
        const id = ++serial;
        send('read');
        await until(() => snapshots[id]);
        return snapshots[id];
      };
      try {
        web('lyrics');
        await until(() => ready);
        broadcast();
        await wait(200);
        const first = await inspect();
        assert(
          near(first.width, 420) && near(first.height, 96) && first.lyric === '暂无歌词',
          '实际悬浮窗初始 420 × 96 与无歌词状态',
        );
        assert(
          !first.visible &&
            first.alpha === '0' &&
            first.corner === '16px' &&
            first.align === 'left' &&
            first.font === '26px',
          '默认透明背景、左对齐、圆角与字号',
        );
        const track = tracks.find((x) => x.local && x.dt === 4000);
        await playSet([track, track]);
        await until(() => audio.currentTime > 0.05 && lyrics.length === 3);
        send('toggle');
        await until(() => audio.paused);
        assert(audio.paused, '悬浮窗暂停主播放器');
        send('toggle');
        await until(() => !audio.paused);
        assert(!audio.paused, '悬浮窗恢复主播放器');
        send('next');
        await until(() => current === 1 && !audio.paused);
        send('prev');
        await until(() => current === 0 && !audio.paused);
        assert(current === 0, '悬浮窗前后切歌');
        await toggle(false);
        seek(0.4);
        lyrics = parseLyric('[00:00.00]Moonlight on the water\n[00:01.50]微风拂过湖面\n[00:03.00]夜色渐深');
        lyrics[0].translation = '月光落在水面上';
        prefs.floatBack = 'dark';
        redrawLines();
        await wait(480);
        let screen = await inspect();
        assert(
          screen.lyric === lyrics[0].text &&
            screen.translation === lyrics[0].translation &&
            screen.next === lyrics[1].text &&
            screen.height >= screen.heightNeeded - 1,
          '主行、译文、下一句同时可见，窗口按内容增高',
        );
        send('floating');
        await wait(350);
        send('enter');
        await wait(300);
        screen = await inspect();
        layout.floating = screen;
        assert(
          screen.visible &&
            screen.name === track.name &&
            screen.count === 6 &&
            screen.clickable &&
            near(screen.controls.width, 184) &&
            near(screen.controls.top, 10) &&
            near(screen.controls.right, 410),
          '悬停时六个按钮、歌名和点击区域',
        );
        send('lock');
        await until(() => prefs.floatLocked);
        send('probe-lock');
        await until(() => locked === true);
        assert((await inspect()).lock, '主窗口、悬浮窗和 Win32 同步锁定状态');
        send('floating-controls');
        await wait(350);
        send('lock');
        await until(() => !prefs.floatLocked);
        send('probe-lock');
        await until(() => locked === false);
        send('leave');
        prefs.floatNext = false;
        prefs.floatTranslate = false;
        prefs.floatAlign = 'right';
        prefs.floatScale = 1.25;
        prefs.floatBack = 'blurredArtwork';
        prefs.floatCorner = 24;
        const original = queue[current];
        queue[current] = { ...original, al: { picUrl: 'logo.png' } };
        seek(1.55);
        await wait(400);
        screen = await inspect();
        assert(
          !screen.lock &&
            !screen.visible &&
            !screen.translation &&
            !screen.next &&
            screen.lyric === lyrics[1].text,
          '解锁、隐藏工具栏、独立关闭翻译和下一行',
        );
        assert(
          screen.hasArt && screen.corner === '24px' && screen.align === 'right' && screen.font === '32.5px',
          '悬浮窗实时应用封面、圆角、对齐、字号',
        );
        assert(screen.animation === (motion.reduce.matches ? 0 : 380), '悬浮歌词换行时长与系统减少动画');
        await persist(true);
        const stored = (await rpc('init')).state.prefs;
        assert(
          stored.floatCorner === 24 && !stored.floatNext && stored.floatAlign === 'right',
          '保存悬浮歌词偏好',
        );
      } finally {
        send('close');
        channel.removeEventListener('message', onReport);
        prefs = saved;
        clearQueue();
        applyTheme();
      }
    });
    await group('本地无损音频', async () => {
      for (const format of ['AIFF', 'ALAC', 'WV', 'APE', 'FLAC']) {
        const t = tracks.find((s) => s.local && s.format === format && s.name.startsWith('Codec-'));
        assert(t, '扫描识别 ' + format);
        const file = await fetch('file/' + t.id, { headers: { Range: 'bytes=0-3' } });
        assert(
          file.status === 206 && (await file.text()) === (format === 'FLAC' ? 'fLaC' : 'RIFF'),
          format + ' 字节范围与音频封装',
        );
        await playSet([t]);
        await until(() => audio.currentTime > 0.05);
        await toggle(false);
        seek(0.65);
        await until(() => !audio.seeking);
        assert(
          near(audio.duration, 1, 0.015) && near(audio.currentTime, 0.65, 0.02),
          format + ' 实际解码与暂停后跳转',
        );
      }
      clearQueue();
    });
    await group('Mac 本地音乐库', async () => {
      const original = tracks.slice();
      const t = tracks.find((t) => t.local && t.dt === 4000);
      const put = (selector, value) => {
        const input = $(selector);
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      try {
        const scan = await rpc('refreshLocal');
        assert(scan.scanned >= 2 && scan.updated === 0, '本地增量扫描跳过未变化的文件');
        tracks = Array.from({ length: 12 }, (_, i) => ({
          ...t,
          id: 'lc' + i,
          name: `测试曲目 ${i + 1}`,
          year: 1998 + i * 3,
          genre: i % 2 ? '流行' : '民谣',
          format: i % 2 ? 'WAV' : 'FLAC',
          track: (i % 2) + 1,
          ar: [{ name: '演唱者 ' + (Math.floor(i / 4) + 1) }],
          al: { name: '专辑 ' + (Math.floor(i / 2) + 1), picUrl: 'logo.png' },
        }));
        await go('local');
        await wait(450);
        assert(
          $$('.localItem').length === 3 &&
            $$('.localFacets>div').length === 3 &&
            near(rect('.localFacets').height, 180) &&
            near(rect('.localHead .tabs').width, 180),
          '歌手封面墙、180 高三栏和分段控件',
        );
        assert(
          hit('#localQuery') && hit('[data-a=localToggle][data-v=browser]') && hit('.localItem .localArt'),
          '曲库搜索、工具栏和封面可点击',
        );
        await shot('artists-local');
        $('.localItem').click();
        assert($$('.localItem').length === 2 && $('.localDetail'), '歌手进入专辑');
        $('.localItem').click();
        assert(playingList.length === 2 && $('.localItem[data-id]'), '专辑按曲序展开');
        actions.localBack();
        actions.localMode('songs');
        actions.localFilter('owner:1');
        assert(
          playingList.length === 4 && $$('.localFacets>div:last-child [data-a=localFilter]').length === 2,
          '选择专辑艺术家联动专辑列表',
        );
        actions.localClear('');
        actions.localToggle('layout');
        actions.localColumn('genre');
        actions.localSort('track');
        assert(
          $$('.localColumns button').length === 9 &&
            near(rect('.localColumns button').width, 64) &&
            playingList[0].track === 1,
          '歌曲表格、自定义列宽和曲序排序',
        );
        await shot('local-table');
        const scroller = $('.localScroll');
        scroller.scrollTo(70, 60);
        const savedXY = [scroller.scrollLeft, scroller.scrollTop];
        localMusic.visibility(true);
        assert(!$('.localItem') && playingList.length === 12, '最小化释放曲库可视内容并保留队列来源');
        localMusic.visibility(false);
        assert(
          $$('.localItem').length === 12 &&
            near($('.localScroll').scrollLeft, savedXY[0]) &&
            near($('.localScroll').scrollTop, savedXY[1]),
          '曲库恢复滚动位置',
        );
        put('#localQuery', '民谣 flac');
        await wait(350);
        assert(
          playingList.length === 6 && playingList.every((s) => s.genre === '民谣'),
          '流派与格式组合检索',
        );
        put('#localQuery', '');
        $('#localQuery').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        const first = playingList[0];
        localMusic.manage(first);
        actions.localOp('favorite');
        await actions.localSource('favorites');
        assert(playingList.length === 1 && playingList[0].id === first.id, '歌曲收藏与仅显示收藏');
        await actions.localSource('all');
        localMusic.manage(first);
        await actions.localRate(5);
        assert(
          localMusic.matches(first, { field: 'rating', op: 'between', value: 4, upper: 5 }, Date.now()) &&
            !localMusic.valid({ field: 'rating', op: 'atLeast', value: 6 }),
          '评分范围与无效条件',
        );
        localMusic.manage(first);
        actions.localEdit('add');
        put('#listName', '本地样例');
        await actions.localSave();
        assert(playingList.length === 1 && playingList[0].id === first.id, '本地歌单建单和选曲');
        actions.localEdit('smart');
        put('#listName', '民谣精选');
        actions.localRule('add');
        put('.smartRule:last-child [data-rule=field]', 'genre');
        put('.smartRule:last-child [data-rule=value]', '民谣');
        await shot('smart-list');
        await actions.localSave();
        const saved = await rpc('localCollection');
        assert(
          saved.lists.length === 2 &&
            saved.lists[1].rules.length === 2 &&
            playingList.length === 6 &&
            saved.stats[first.id].rating === 5,
          '智能列表按全部条件匹配，歌单与评分写入本地文件',
        );
        const media = { currentTime: 0, duration: 8, playbackRate: 1, paused: false };
        const stats = localMusic.playback(tracks[3], media),
          now = performance.now();
        media.currentTime = 6;
        stats(true, now);
        assert(
          localMusic.matches(tracks[3], { field: 'lastPlayedAt', op: 'unknown' }, Date.now()),
          '跳转不会算作有效播放',
        );
        media.currentTime = 0;
        stats(true, now + 1);
        media.currentTime = 4.1;
        stats(false, now + 4101);
        media.currentTime = 6;
        stats(false, now + 6001);
        assert(
          localMusic.matches(tracks[3], { field: 'playCount', op: 'equals', value: 1 }, Date.now()) &&
            localMusic.matches(tracks[3], { field: 'lastPlayedAt', op: 'withinDays', value: 1 }, Date.now()),
          '半曲阈值、去重和最近播放条件',
        );
        await actions.localSource('all');
        await actions.localMode('artists');
        await localMusic.save();
        await rpc('setRemoved', { ids: [t.id], removed: true });
        assert(
          !(await rpc('list')).some((s) => s.id === t.id) &&
            (await rpc('removedLocal')).some((s) => s.id === t.id),
          '移除后保留恢复入口',
        );
      } finally {
        if (dialog.open) dialog.close();
        await rpc('setRemoved', { ids: [t.id], removed: false });
        tracks = original;
        await actions.localSource('all');
        await actions.localMode('artists');
      }
      assert(
        (await rpc('list')).some((s) => s.id === t.id) && (await fetch('file/' + t.id)).ok,
        '恢复本地条目和原文件',
      );
    });
    await group('持续听歌识曲', async () => {
      const render = async (limit) => {
        const ctx = new OfflineAudioContext(1, 8000 * 12, 8000);
        const source = ctx.createBufferSource();
        source.buffer = ctx.createBuffer(1, ctx.length, 8000);
        const data = source.buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.floor(i / 8000) / 12;
        const snapshots = [];
        const node = await captureSamples(ctx, source, limit);
        node.port.onmessage = ({ data }) => {
          if (data.samples) snapshots.push(data.samples);
        };
        source.start();
        const output = await ctx.startRendering();
        await until(() => snapshots.length >= (limit || 12) / 3);
        node.disconnect();
        return { snapshots, silent: output.getChannelData(0).every((v) => v === 0) };
      };
      const live = await render(0),
        fixed = await render(6);
      assert(live.silent && fixed.silent, '识曲工作线程不回放采集的音频');
      assert(
        live.snapshots.map((v) => v.length).join(',') === '24000,48000,72000,72000' &&
          near(live.snapshots.at(-1)[0], 0.25, 0.0001) &&
          near(live.snapshots.at(-1).at(-1), 11 / 12, 0.0001),
        '每三秒处理最近九秒音频',
      );
      assert(
        fixed.snapshots.length === 2 && fixed.snapshots[1].length === 48000,
        '固定识别在设置时长停止采集',
      );
      const entry = (id) => ({ song: { id, name: 'sample' + id }, startTime: 3400 });
      const matches = mergeMatches([entry(8)], [entry(1), entry(1), entry(0), entry(2), entry(8)]);
      assert(
        matches.map((x) => x.song.id).join(',') === '1,2,8' &&
          mergeMatches(
            matches,
            Array.from({ length: 125 }, (_, i) => entry(i + 10)),
          ).length === 100,
        '持续识曲去重、更新与百首上限',
      );
      const fp = await fingerprint(live.snapshots.at(-1));
      assert(typeof fp === 'string' && fp.length > 1, '九秒窗口本地音频指纹');
    });
    await group('BeatNet 智能过渡', async () => {
      const saved = { ...prefs };
      try {
        const track = tracks.find((x) => x.local && x.name === 'BeatNet-120');
        assert(track?.dt === 64000, 'BeatNet 64 秒测试音');
        const deny = await fetch('beatnet', { method: 'POST', body: new Float32Array([0]) });
        const invalid = await fetch('beatnet', {
          method: 'POST',
          headers: { 'X-Kotobuki': '1' },
          body: new Float32Array([NaN]),
        });
        assert(!deny.ok && !invalid.ok, '拒绝缺少会话请求头或含非有限值的 PCM');
        Object.assign(prefs, { mix: 'smart', loop: 0, mixBars: 4, mixTail: 0, speed: 2, beat: true });
        await playSet([track, track]);
        await until(() => autoMix.plan);
        const t = autoMix.analysis,
          plan = autoMix.plan;
        report.beatNet = { segments: t?.segments, bpm: t?.bpm, confidence: t?.confidence, plan };
        assert(
          t?.segments === 2 && t.beat.length === 3200 && t.stats.count === 870400,
          '完整分段分析和 50 Hz 时间线',
        );
        assert(
          near(t.bpm, 120, 0.1) && t.confidence > 0.42 && t.beats.length === 128 && t.downbeats.length === 32,
          'BeatNet 节拍、重拍和置信度',
        );
        const pulse = t.triggers.findIndex((v) => v > 0);
        assert(pulse >= 0 && beatNet.pulse(t, pulse / 50 + 0.055) > 0.8, '联合起音触发节拍暗角');
        assert(
          plan.kind === 'smart' && near(plan.seconds, 8, 0.001) && plan.start > 40 && plan.at <= 16,
          '八秒智能过渡与切入点评分',
        );
        assert(
          mixPlan.make({ ...prefs, mixTail: 4, mixFallback: 'shortCrossfade' }, 64, 64).start === 53 &&
            mixPlan.make({ ...prefs, mixFallback: 'normal' }, 64, 64) === null,
          '分析不可用时的备用方案',
        );
        const tempo = mixPlan.make({ ...prefs, mixMaxTempo: 8 }, 64, 64, t, { ...t, bpm: 126 });
        assert(
          near(tempo.outRate, 1.05, 0.001) &&
            near(tempo.inRate, 120 / 126, 0.001) &&
            near(mixPlan.progress(mixPlan.content(8, 1, 1.05, 0.63), 8, 1, 1.05), 0.63, 0.00001),
          '双向节奏匹配及变速积分反解',
        );
        assert(
          near(mixPlan.gains(0.5, 'equalPower')[1], Math.SQRT1_2, 0.0001) &&
            mixPlan.gains(0.25, 'linear')[1] === 0.25 &&
            mixPlan.gains(0.25, 'smooth')[1] === 0.15625,
          '等功率、平滑和线性曲线',
        );
        assert(
          getComputedStyle($('#vignette')).backgroundImage.includes('radial-gradient'),
          '圆形渐变暗角渲染',
        );
        await openSettings('beatnet');
        await shot('beatnet');
        assert($('#beatNetPanel')?.textContent.includes('120.0'), 'BeatNet 实时分析详情');
        preferences.close();
        const old = audio;
        seek(plan.start - 0.35);
        await until(() => autoMix.active?.progress > 0.08);
        const r = autoMix.active;
        assert(
          old === audio && current === 0 && !r.next.paused && r.next.deck.bands[0].gain.value < 0,
          '提前预载、双轨播放与三段均衡',
        );
        await toggle(false);
        const position = r.next.currentTime;
        await wait(180);
        assert(
          r.next.paused && old.paused && near(position, r.next.currentTime, 0.02),
          '淡化期间同时暂停两轨',
        );
        await toggle(true);
        await until(() => current === 1);
        assert(
          audio === r.next && r.progress >= 0.5 && r.progress < 0.75 && old.deck.level.gain.value > 0,
          '过渡中点交接播放器',
        );
        await until(() => !autoMix.active);
        await wait(100);
        assert(
          !old.src &&
            !old.deck &&
            near(audio.deck.level.gain.value, 1, 0.01) &&
            near(audio.deck.bands[0].gain.value, 0, 0.01) &&
            audio.playbackRate === 2,
          '结束后释放旧轨并恢复音量、均衡与速度',
        );
        Object.assign(prefs, { mix: 'fixed', fade: 3, beat: false });
        await play(0);
        await until(() => autoMix.plan?.kind === 'fixed');
        seek(61.1);
        await until(() => autoMix.active?.progress > 0.04);
        const discard = autoMix.active.next;
        seek(2);
        assert(!autoMix.active && !discard.src && current === 0, '固定淡化期间跳转保留当前音轨');
        await until(() => autoMix.plan?.kind === 'fixed');
        seek(61.1);
        await until(() => autoMix.active?.handed);
        const retained = audio,
          oldDeck = autoMix.active.old;
        seek(3);
        assert(
          audio === retained && !oldDeck.src && current === 1 && !autoMix.active,
          '过渡交接后跳转保留新音轨',
        );
        await play(0);
        await until(() => autoMix.plan);
        queue.pop();
        autoMix.tick();
        assert(!autoMix.plan, '队列移除下一首时撤销预载');
        queue.push(track);
        prefs.loop = 2;
        autoMix.change();
        await wait(180);
        assert(!autoMix.plan, '单曲循环不准备下一首');
      } finally {
        if (preferences.open) preferences.close();
        clearQueue();
        prefs = saved;
      }
    });
    await group('动画与定位', async () => {
      const newRenderer = prefs.melisma;
      prefs.melisma = false;
      applyTheme();
      const track = tracks.find((x) => x.local && x.dt === 4000);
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
        let meshDuringSlide = false;
        await frames(400, () => {
          const top = player.getBoundingClientRect().top;
          if (top > 1 && $('#backdrop').dataset.renderer === 'mesh') meshDuringSlide = true;
          samples.push(top);
        });
        metrics.openPositions = new Set(samples.map((x) => Math.round(x))).size;
        assert(!meshDuringSlide, '首次展开避免提前切换至 WebGL 画布');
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
        const nextDraw = async () => {
          const color = await Promise.race([
            new Promise((resolve) =>
              canvas.addEventListener('meshdraw', () => resolve(pixels()), { once: true }),
            ),
            wait(750),
          ]);
          if (!color?.some((x) => x > 0)) throw Error('未读取到绘制完成的网格画面');
          return color;
        };
        const measure = gl && !reduced;
        const before = measure ? await nextDraw() : null;
        let draws = 0;
        const countDraw = () => draws++;
        canvas.addEventListener('meshdraw', countDraw);
        const times = await frames(1050);
        canvas.removeEventListener('meshdraw', countDraw);
        metrics.meshDraws = draws;
        const gaps = times
          .slice(1)
          .map((t, i) => t - times[i])
          .sort((a, b) => a - b);
        metrics.frames = times.length;
        metrics.sampleMs = Math.round(times.at(-1) - times[0]);
        metrics.medianMs = +gaps[Math.floor(gaps.length / 2)]?.toFixed(2);
        metrics.p95Ms = +gaps[Math.floor(gaps.length * 0.95)]?.toFixed(2);
        assert(reduced || times.length >= 6, '播放期间连续收到渲染帧');
        if (measure) {
          const after = await nextDraw();
          assert(draws >= 6, '采样期间网格背景连续绘制');
          metrics.rgbDelta = before.reduce((s, v, i) => s + Math.abs(v - after[i]), 0);
          assert(metrics.rgbDelta > 0 && gl.getError() === gl.NO_ERROR, '网格背景采样像素随时间变化');
        } else {
          assert(reduced || $('#ambient > div').getAnimations().length, '减弱动态效果或分层背景可用');
          assert(draws === 0, '关闭动画或 WebGL 时不持续提交网格绘制');
        }
        assert(cover.getBoundingClientRect().width > small * 1.28, '播放后封面恢复尺寸');
        layout.playing = cover.getBoundingClientRect();
        assert(near(layout.playing.width, 289, 3), '播放时封面展开至 289');
        await toggle(false);
        assert(!$('#backdrop').classList.contains('flowing'), '暂停时背景停止流动');
        prefs.backdrop = 'still';
        await backdrop.change('logo.png');
        assert($('#backdrop').dataset.renderer === 'still', '静态模糊封面');
        prefs.backdrop = 'light';
        await backdrop.change('logo.png');
        assert(['mesh', 'layers'].includes($('#backdrop').dataset.renderer), '流动光影背景');
        assert(
          backdrop.budget('mesh', 'automatic', true).limit === 640 &&
            backdrop.budget('mesh', 'standard', false).limit === 960 &&
            backdrop.budget('mesh', 'high', false).hz === 60 &&
            backdrop.budget('light', 'low', false).limit === 320 &&
            backdrop.budget('light', 'standard', false, true).hz === 30,
          '四档画质与节电降级沿用桌面端预算',
        );
        const palette = backdrop.lightPalette(cover);
        assert(
          palette.colors.length === 27 &&
            palette.colors.every((x) => x >= 0 && x <= 0.54) &&
            near(Math.max(...palette.luminous), 0.9, 0.001),
          '封面九宫格调色与主光色亮度',
        );
        const quality = prefs.backgroundQuality;
        const sampleLight = (at, intensity) => {
          audio.currentTime = at;
          prefs.backgroundMotion = intensity;
          let values;
          if (gl)
            canvas.addEventListener(
              'meshdraw',
              () => {
                values = pixels();
              },
              { once: true },
            );
          backdrop.resize();
          return values;
        };
        prefs.backgroundQuality = 'standard';
        const baseline = sampleLight(0.1, 0.4),
          different = sampleLight(3.2, 0.4),
          strong = sampleLight(3.2, 1.4),
          again = sampleLight(0.1, 0.4);
        const delta = (a, b) => (a ? a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) : null);
        metrics.lightSeekDelta = delta(baseline, different);
        metrics.lightMotionDelta = delta(strong, different);
        assert(
          !gl ||
            (Math.max(canvas.width, canvas.height) === 512 &&
              baseline.some((v) => v > 0) &&
              gl.getError() === gl.NO_ERROR),
          '流动光影标准画质绘制九点网格',
        );
        assert(
          !gl ||
            (delta(baseline, again) === 0 &&
              (reduced ? metrics.lightSeekDelta === 0 : metrics.lightSeekDelta > 0)),
          '光影随播放进度变化，回到同一时刻时恢复相同采样',
        );
        assert(!gl || metrics.lightMotionDelta > 0, '动态强度调整改变光影采样');
        prefs.backgroundMotion = 1;
        prefs.backgroundQuality = 'low';
        await backdrop.change('logo.png');
        assert(!gl || Math.max(canvas.width, canvas.height) === 320, '流动光影低画质切换到 320 像素长边');
        prefs.backgroundQuality = quality;
        await backdrop.change('logo.png');
        await shot('flowing-light');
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
            b = cover.getBoundingClientRect();
          return near(a.y + a.height / 2, b.y + b.height / 2, 3);
        };
        await until(() => near(cover.getBoundingClientRect().width, 214));
        const art = cover.getBoundingClientRect(),
          controls = rect('#prominent .mainPlay');
        layout.paused = { cover: art, controls, stage: rect('#stage'), line: rect('#fullLines .active') };
        assert(
          near(art.width, 214) && near(art.x + art.width / 2, 245) && near(art.y + art.height / 2, 201),
          '暂停封面为 214 且中心对齐原版',
        );
        assert(
          near(rect('#stage').x, innerWidth / 2) &&
            hit('#prominent .mainPlay') &&
            near(controls.y + controls.height / 2, 520, 7) &&
            getComputedStyle($('footer')).visibility === 'hidden',
          '左右分栏与大播放器控件',
        );
        assert(isCentered(), '当前歌词与封面中心对齐');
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
        assert(
          near(rect('#playerColumn').left + rect('#playerColumn').width / 2, innerWidth / 2) &&
            hit('#prominent .mainPlay'),
          '纯封面居中且控件可点',
        );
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
        assert(
          near(rect('#panel .queueTools button').top, 7) &&
            near(rect('#panel .queueTools button').height, 38) &&
            near(rect('#panel .qItem img').width, 34) &&
            hit('#panel [data-a=autoMix]'),
          '主窗口队列 7 点顶部间距与可点击的过渡开关',
        );
        side('');
      } finally {
        prefs.melisma = newRenderer;
        applyTheme();
        prefs.offset = 0;
        prefs.backdrop = 'mesh';
        prefs.backgroundMotion = 1;
        prefs.backgroundQuality = 'automatic';
        full(false);
        side('');
        clearQueue();
      }
    });
    await group('队列分区、随机顺序与播放页', async () => {
      const saved = structuredClone(prefs);
      try {
        const track = tracks.find((t) => t.local && t.dt === 4000);
        const items = Array.from({ length: 22 }, (_, i) => ({
          ...track,
          name: track.name + ' · ' + (i + 1),
        }));
        prefs.mix = 'off';
        prefs.loop = 0;
        prefs.rememberPage = true;
        await playSet(items, 3);
        await until(() => audio.currentTime > 0.05);
        await toggle(false);
        const active = audio,
          song = nowTrack(),
          position = audio.currentTime;
        assert(previousRestarts(5.01) && !previousRestarts(5), '上一首重播以超过五秒为界');
        prefs.previousRestarts = false;
        assert(!previousRestarts(12), '可关闭上一首重播当前歌曲');
        full(true);
        side('queue');
        await wait(620);
        const host = $('#fullQueue');
        const list = $('.queueList', host);
        assert(
          $$('.qItem', host).length === 22 &&
            $('.historyHeader', host) &&
            $('.current', host).dataset.v === '3' &&
            $('.current', host).nextElementSibling.matches('.upcomingHeader'),
          '历史含当前项，继续播放从下一项开始',
        );
        assert(
          near(rect('#fullQueue .queueInfo').height, 44) &&
            near(rect('#fullQueue .queueTools button').height, 38) &&
            near(rect('#fullQueue .qItem img').width, 34) &&
            near(rect('#fullQueue .queueTools button').top, 86),
          '沉浸队列标题、按钮、封面和顶部间距',
        );
        assert(
          near(rect('#fullQueue .upcomingHeader').top, list.getBoundingClientRect().top),
          '长队列打开时定位到继续播放标题',
        );
        list.scrollTop = 0;
        await shot('queue-history');
        const buttons = $$('.queueTools button', host);
        actions.similarToggle();
        assert(
          buttons[0].getAttribute('aria-pressed') === String(prefs.similar) && list.scrollTop === 0,
          '连播开关更新时保留滚动位置',
        );
        actions.similarToggle();
        actions.queueItemMore(current, $('.current button', host));
        assert($('[data-a=queued]', pop) && !$('[data-a=dequeue]', pop), '当前项操作菜单禁止移除');
        pop.hidden = true;
        const move = (a, b) => {
          const dataTransfer = new DataTransfer();
          const rows = $$('.qItem', host);
          rows[a].dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
          rows[b].dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }));
        };
        move(0, 6);
        assert(current === 2 && nowTrack() === song && audio === active, '跨区拖动后保留播放项和音频实例');
        move(2, 4);
        assert(current === 4 && nowTrack() === song, '拖动当前歌曲同步修改队列游标');
        actions.dequeue(current);
        actions.clearSection('history');
        assert(
          queue.length === 18 &&
            current === 0 &&
            nowTrack() === song &&
            $('.historyHeader button', host).disabled,
          '清除历史保留当前和后续的重复曲目',
        );
        await actions.shuffle();
        enqueue([song], true);
        const inserted = queue[1];
        assert(inserted !== song && originalQueue[1] === inserted, '随机时插入同一首歌独立保留两条记录');
        const order = originalQueue.map((t) => t.name);
        await persist(true);
        const state = (await rpc('init')).state;
        restoreQueue(state);
        assert(
          state.originalOrder.length === 19 &&
            originalQueue.map((t) => t.name).join() === order.join() &&
            originalQueue[1] === queue[1],
          '重载快照还原重复曲目的原始顺序',
        );
        const activeRow = nowTrack();
        const removed = queue[2];
        actions.dequeue(2);
        await actions.shuffle();
        assert(
          !prefs.shuffle &&
            current === 0 &&
            queue.length === 18 &&
            nowTrack() === activeRow &&
            !queue.includes(removed),
          '关闭随机后不复活已移除曲目',
        );
        actions.clearSection('upcoming');
        assert(
          queue.length === 1 &&
            nowTrack() === activeRow &&
            $('.upcomingHeader button', host).disabled &&
            $('.queueEmpty', host),
          '清除待播项保留当前项并显示空队列',
        );
        assert(
          active === audio && audio.paused && near(audio.currentTime, position, 0.02),
          '清除、重排和随机切换不影响暂停进度',
        );
        await step(-1);
        assert(audio === active && audio.currentTime < 0.01, '顺序首曲执行上一首回到开头');
        await toggle(true);
        await until(() => audio.currentTime > 0.05);
        await step(1);
        assert(
          audio === active && audio.paused && audio.currentTime < 0.01 && current === 0,
          '顺序队尾点击下一首停止并归零',
        );
        full(false);
        full(true);
        assert(sideMode === 'queue' && !host.hidden, '重新打开播放页恢复队列');
        side('');
        full(false);
        full(true);
        assert(sideMode === '' && $('#immersive').classList.contains('solo'), '可恢复仅封面播放页');
        prefs.rememberPage = false;
        full(false);
        full(true);
        assert(sideMode === 'lyrics', '不记忆时默认返回歌词页');
      } finally {
        full(false);
        side('');
        clearQueue();
        prefs = saved;
        applyTheme();
        persist();
      }
    });
    await group('播放设置、设备与屏幕常亮', async () => {
      const saved = structuredClone(prefs);
      try {
        await go('settings', { tab: 'play' });
        const change = (pref, value) => {
          const el = $('[data-pref="' + pref + '"]', preferences);
          if (el.type === 'checkbox') el.checked = value;
          else el.value = value;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        const shown = (key) => !!$('[data-pref="' + key + '"]', preferences)?.getClientRects().length;
        assert(
          shown('quality') &&
            shown('previousRestarts') &&
            shown('volumeMode') &&
            shown('spatialMode') &&
            shown('awake'),
          '音质与控制、空间音频和播放器选项',
        );
        await shot('playback');
        change('backdrop', 'light');
        assert(shown('beat') && shown('backgroundQuality'), '流动光影可调重拍暗角与背景画质');
        change('backgroundMotion', 1.3);
        change('backgroundQuality', 'low');
        assert(
          prefs.backgroundMotion === 1.3 &&
            prefs.backgroundQuality === 'low' &&
            $('.qualityDetail', preferences).textContent.includes('电量'),
          '背景动态强度和画质即时切换说明',
        );
        change('backdrop', 'still');
        assert(!shown('beat') && !shown('backgroundQuality'), '模糊封面隐藏重拍和渲染画质');
        change('backdrop', 'mesh');
        assert(!shown('beat') && shown('backgroundQuality'), '网格背景独立显示画质');
        change('rememberPage', true);
        assert(
          $('.rememberDetail', preferences).textContent.includes('恢复封面'),
          '播放页记忆说明与设置同步',
        );
        assert(
          keepAwake('player', true, true, 'queue') &&
            !keepAwake('player', true, false, 'lyrics') &&
            !keepAwake('disabled', true, true, 'lyrics') &&
            keepAwake('lyrics', true, true, 'lyrics') &&
            !keepAwake('lyrics', true, true, 'queue') &&
            !keepAwake('player', false, true, 'lyrics'),
          '常亮区分页面、前台与播放状态',
        );
        const endpoint = { maxChannelCount: 6 };
        assert(
          configureOutput(endpoint, 'automatic') === 6 &&
            endpoint.channelInterpretation === 'speakers' &&
            configureOutput(endpoint, 'multichannelOnly') === 6 &&
            endpoint.channelInterpretation === 'discrete' &&
            configureOutput(endpoint, 'disabled') === 2,
          '模拟 5.1 设备的扬声器、独立通道与立体声路由',
        );
        change('volumeMode', 'hidden');
        assert(
          !$('.volumeBar') && !$('#fullVolume').getClientRects().length,
          '隐藏音量时移除两个播放器中的音量条',
        );
        let hardware = 0.37;
        const calls = [];
        const vol = makeVolumeController(async (value) => {
          if (value == null) return hardware;
          calls.push(value);
          await wait(16);
          return (hardware = value);
        });
        vol.set(0.8);
        assert(!calls.length && vol.gain() === 1, '隐藏时不更改系统音量');
        prefs.volumeMode = 'system';
        await vol.refresh();
        assert(vol.value() === 0.37 && vol.gain() === 1 && prefs.volume === 0, '系统模式不叠加独立音量衰减');
        const first = vol.set(0.12);
        vol.set(0.9);
        vol.set(0.68);
        await first;
        assert(calls.join() === '0.12,0.68' && hardware === 0.68, '模拟系统音量快速拖动按序写入最新值');
        await vol.mute();
        assert(hardware === 0, '系统模式静音');
        await vol.mute();
        assert(hardware === 0.68, '系统模式恢复上次音量');
        change('volumeMode', 'independent');
        vol.set(0.41);
        vol.mute();
        vol.mute();
        await wait(175);
        report.volume = {
          gain: output.gain.value,
          level: vol.value(),
          main: $('#volume').value,
          immersive: $('#largeVolume').value,
        };
        assert(
          near(output.gain.value, 0.41, 0.001) &&
            hardware === 0.68 &&
            $('#volume').value === '41' &&
            $('#largeVolume').value === '41',
          '独立音量控制音频增益并同步两处音量条',
        );
        vol.set(0);
        await wait(160);
        assert(near(output.gain.value, 0, 0.001) && !Number($('#volume').value), '独立音量可以恢复静音');
      } finally {
        preferences.close();
        prefs = saved;
        applyTheme();
        await playbackVolume.apply();
        persist();
      }
    });
    await group('定时停止播放', async () => {
      try {
        actions.sleepTimer();
        await until(() => dialog.getAnimations().every((a) => a.playState !== 'running' && !a.pending));
        assert(
          $$('.timerChoices [data-a=timerStart]')
            .map((b) => b.dataset.v)
            .join() === '15,30,45,60,120' && near(dialog.getBoundingClientRect().width, 360),
          'Mac 定时关闭面板的五个时长选项与 360 宽度',
        );
        actions.timerStart(30);
        assert(
          !dialog.open && near(sleepTimer.deadline - Date.now(), 1800000, 500),
          '按所选分钟数计算到期时间',
        );
        actions.sleepTimer();
        await shot('sleep-timer');
        actions.timerCancel();
        assert(!sleepTimer.deadline && !dialog.open, '取消定时关闭');
        const song = tracks.find((t) => t.local && t.dt === 4000);
        await playSet([song]);
        await until(() => audio.currentTime > 0.06);
        sleepTimer.start(0.15);
        await until(() => audio.paused && !sleepTimer.deadline);
        const time = audio.currentTime;
        await wait(250);
        const state = (await rpc('init')).state;
        assert(
          time > 0.12 && near(audio.currentTime, time, 0.02) && near(state.position, time, 0.02),
          '到期暂停真实音频并保留进度快照',
        );
      } finally {
        sleepTimer.cancel();
        dialog.close();
        clearQueue();
      }
    });
    await group('新版桌面歌词与 TTML', async () => {
      const saved = structuredClone(prefs);
      try {
        assert(
          prefs.melisma && prefs.flowSize === 27 && prefs.roma && prefs.duet,
          '桌面歌词默认采用新版模式与 27 号字',
        );
        const song = tracks.find((t) => t.local && t.dt === 4000);
        await playSet([song]);
        await until(() => lyrics.length && audio.currentTime > 0.04);
        await toggle(false);
        prefs.offset = 200;
        seek(0.2);
        full(true);
        await wait(720);
        const box = () => $('#fullLines .lines'),
          active = () => $('.active', box());
        const centered = () => {
          const b = box().getBoundingClientRect(),
            a = active()?.getBoundingClientRect();
          return !!a && near(a.y + a.height / 2, b.y + b.height * 0.35, 2.1);
        };
        assert(
          centered() && getComputedStyle(active()).fontSize === '27px' && near(lyricPosition(), 400),
          '新版歌词 35% 焦点与逐行 200 毫秒提前量',
        );
        assert(!$('.active i', box()), '逐行歌词默认不生成伪逐字');
        prefs.pseudoTiming = true;
        redrawLines();
        assert($('.active i', box()), '可开启逐行歌词估算时间');
        const source = `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" xmlns:itunes="urn:local"><head><metadata>
          <ttm:agent xml:id="v1" type="person"/><ttm:agent xml:id="v2" type="person"/>
          <translation xml:lang="zh-Hans"><text for="L2">月光下的回声</text></translation>
          </metadata></head><body><div>
          <p begin="00:00.000" end="1s" ttm:agent="v1">星河在远处</p>
          <p begin="1s" end="2.5s" ttm:agent="v2" itunes:key="L2"><span begin="1s" end="1.5s">Moonlit </span><span begin="1500ms" end="2.5s">echo</span><span ttm:role="x-roman">tsuki</span><span ttm:role="x-bg"><span begin="1.4s" end="2.1s">回声</span></span></p>
          <p begin="2.5s" end="3.5s" ttm:agent="v1">明天见</p>
          <p begin="3.5s" end="4s" ttm:agent="v2">再见</p>
          </div></body></tt>`;
        lyrics = decodeLyrics({ lrc: { lyric: source } });
        const l = lyrics[1];
        assert(
          lyrics.length === 4 &&
            l.flipped &&
            l.text === 'Moonlit echo' &&
            l.words[1].at === 1500 &&
            l.background.text === '回声' &&
            l.translation === '月光下的回声' &&
            l.roma === 'tsuki',
          'TTML 多声部、词时间、伴唱、译文与罗马音',
        );
        assert(
          !timedText.parse('<!DOCTYPE tt><tt/>').length && !timedText.parse('<tt><p>').length,
          '异常 TTML 不执行外部引用',
        );
        redrawLines();
        seek(1.6);
        await wait(150);
        assert(
          centered() &&
            near(lyricPosition(), 1600) &&
            getComputedStyle(active()).textAlign === 'right' &&
            $('.backing i.lit', active()),
          '逐字时钟、对唱右对齐与伴唱同步',
        );
        assert(
          near(parseFloat(getComputedStyle($('small', active())).fontSize), 17.55, 0.1) &&
            getComputedStyle(active()).paddingLeft === '20px',
          '译文缩放 65% 和紧凑区水平内边距',
        );
        await shot('duet');
        const originalDuet = lyrics;
        lyrics = timedText.parse(source.replace('end="1s" ttm:agent="v1"', 'end="2s" ttm:agent="v1"'));
        redrawLines();
        seek(1.55);
        assert(
          lineIndex === 0 && $$('.active', box()).length === 2 && !!$('.flipped.active .lit', box()),
          '重叠对唱同时高亮，主声部保留滚动焦点',
        );
        seek(2.25);
        assert(
          lineIndex === 0 &&
            $$('.active', box()).length === 1 &&
            $('.active', box()).classList.contains('flipped'),
          '主声部结束后副声部继承原滚动位置',
        );
        seek(2.85);
        assert(lineIndex === 2 && $$('.active', box()).length === 1, '重叠结束后新主句独立获得焦点');
        lyrics = originalDuet;
        redrawLines();
        seek(1.6);
        actions.line('0');
        const taps = box()
          .getAnimations({ subtree: true })
          .filter((a) => a.id === 'cascade');
        assert(
          motion.reduce.matches ? !taps.length : taps.some((a) => a.effect.getTiming().delay === 30),
          '反向点击歌词按 30 毫秒错开或遵从减少动画',
        );
        seek(2.8);
        assert(
          centered() &&
            !box()
              .getAnimations({ subtree: true })
              .some((a) => a.id === 'cascade'),
          '进度条跳转立刻取消旧换行动画',
        );
        lyrics = decodeLyrics({
          lrc: { lyric: '[00:00]作词：示例\n[00:01]甲：第一句\n[00:02]乙：第二句\n[00:03]合：末句' },
          yrc: {
            lyric: '[1000,900](1000,900,0)第一句\n[2000,900](2000,900,0)第二句\n[3000,900](3000,900,0)末句',
          },
        });
        assert(
          lyrics.length === 3 && !lyrics[0].flipped && lyrics[1].flipped && !lyrics[2].flipped,
          'LRC 角色分配到 YRC 并排除署名与合唱',
        );
        lyrics = parseLyric(
          Array.from({ length: 14 }, (_, i) => `[${i * 500},500](${i * 500},500,0)第 ${i + 1} 句旋律`).join(
            '\n',
          ),
        );
        seek(0.1);
        redrawLines();
        audio.currentTime = 0.6;
        syncLyrics();
        const timings = box()
          .getAnimations({ subtree: true })
          .filter((a) => a.id === 'cascade')
          .map((a) => a.effect.getTiming());
        assert(
          motion.reduce.matches
            ? !timings.length
            : timings.some((t) => near(t.delay, 50, 0.2)) &&
                timings.some((t) => t.delay > 100 && t.delay < 150),
          '新版普通换行递减错开与动态弹簧',
        );
        const ys = new Set();
        for (let i = 0; i < 9; i++) {
          ys.add(Math.round(active().getBoundingClientRect().y));
          await wait(36);
        }
        report.motion.flowPositions = ys.size;
        assert(motion.reduce.matches || ys.size >= 3, '新版歌词真实窗口换行有中间位置');
        await wait(850);
        assert(centered(), '新版弹簧收敛到歌词区域 35%');
        await shot('melisma');
        const raw = decodeLyrics({ lrc: { lyric: '第一行\n第二行' } });
        assert(
          raw.length === 2 && raw.every((l) => l.plain && !Number.isFinite(l.at)),
          '未定时歌词保留可读文本',
        );
        assert(
          marked({ name: '示例', mark: 1048576 }) === '🅴 示例' &&
            marked({ name: '示例', mark: 1 }) === '示例',
          '歌曲和专辑区分露骨内容标志',
        );
      } finally {
        prefs = saved;
        applyTheme();
        full(false);
        side('');
        clearQueue();
      }
    });
    await group('文字 PV', async () => {
      const original = structuredClone(prefs);
      const results = (report.textPV = { component: !!textPV.expected, samples: [] });
      try {
        await playSet([tracks.find((t) => t.local && t.dt === 4000)]);
        await until(() => audio.currentTime > 0.06 && lyrics.length);
        await toggle(false);
        prefs.style = 'pv';
        prefs.offset = 0;
        applyTheme();
        lyrics = parseLyric('[00:00.00]风从海面吹来\n[00:01.00]星光落在你的眼里\n[00:03.90]把梦写进晚风');
        seek(2.7);
        full(true);
        redrawLines();
        await wait(600);
        const viewer = $('#pvFrame'),
          surface = $('#pvSurface');
        assert(!(await fetch('pv-viewer')).ok, '组件禁止作为普通网页加载');
        if (!textPV.expected) {
          assert(
            !textPV.active &&
              viewer.hidden &&
              $('#fullLines .active') &&
              lyricSettings().includes('installPV'),
            '无组件时基础动效与下载入口可用',
          );
          return;
        }
        const templates = textPV.library;
        assert(
          templates.length === 18 && templates[0].style === 'blueBold' && templates.at(-1).speed === 0.8,
          '读取 18 套原版模板、顺序和参考速度',
        );
        assert(
          textPV.active &&
            !viewer.hidden &&
            viewer.contentDocument === null &&
            viewer.sandbox.value === 'allow-scripts',
          '文字 PV 在隔离画布中绘制',
        );
        assert(
          near(rect('#pvFrame').width, innerWidth) &&
            near(rect('#pvFrame').height, innerHeight) &&
            hit('#pvSurface') &&
            hit('#prominent .mainPlay') &&
            hit('#switcher .sideQueue'),
          '文字 PV 铺满窗口，播放及队列可点',
        );
        const state = textPV.snapshot(2700, 1);
        assert(
          state.previous === lyrics[0].text &&
            state.text === lyrics[1].text &&
            state.start === 1 &&
            near(state.time, motion.reduce.matches ? 2.4 : 2.7, 0.001),
          '当前行、上一行与静态取样时钟',
        );
        assert(textPV.snapshot(0, -1).text === lyrics[0].text, '歌词首句前置显示');
        const paused = textPV.serial;
        await wait(165);
        assert(paused === textPV.serial, '暂停后画布停止取帧');
        await shot('pv-blue');
        for (const [style, t] of templates.entries()) {
          const at = (time) => textPV.probe({ ...state, style, time, speed: t.speed });
          const first = await at(1.065),
            last = await at(3.22);
          results.samples.push({ style: t.style, frames: [first.hash, last.hash], colors: last.colors });
        }
        for (const s of results.samples)
          assert(s.colors > 1 && s.frames[0] !== s.frames[1], s.style + ' 像素随时钟变化');
        actions.style();
        const change = (key, v) => {
          let el = $('[data-pref="' + key + '"]', dialog);
          el.value = v;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        change('pv', 15);
        assert(prefs.pvSpeed === 1 && +$('[data-pref=pvSpeed]', dialog).value === 1, '模板切换带入参考速度');
        change('pvSpeed', 0);
        assert(
          textPV.snapshot(1200, 1).time === textPV.snapshot(2600, 1).time,
          '速度为零时歌词仍然可见且停帧',
        );
        change('pvPower', 0);
        assert(textPV.snapshot(1200, 1).power === 0, '强度支持调至零');
        change('pvPower', 1);
        change('pvSpeed', 1);
        dialog.close();
        await shot('pv-pixel');
        surface.dispatchEvent(new MouseEvent('click', { detail: 1 }));
        await wait(570);
        assert(
          document.body.classList.contains('pvClean') && hit('#pvSurface') && !hit('#prominent .mainPlay'),
          '单击只显示画面',
        );
        surface.dispatchEvent(new MouseEvent('click', { detail: 2 }));
        assert(
          near(audio.currentTime, 1, 0.04) && document.body.classList.contains('pvClean'),
          '双击跳回本行并保留控制栏状态',
        );
        prefs.pv = 17;
        prefs.pvSpeed = 0.8;
        seek(2.8);
        await shot('pv-crayon');
        side('queue');
        assert(
          !textPV.active && viewer.hidden && !document.body.classList.contains('pvClean'),
          '打开队列时退出文字 PV',
        );
        side('lyrics');
        await wait(120);
        assert(
          textPV.active && surface.getAttribute('aria-label').includes(lyrics[1].text),
          '返回画布恢复当前歌词与辅助功能文本',
        );
        seek(0.12);
        await until(() => !audio.seeking && audio.readyState >= 3);
        const count = textPV.serial;
        await toggle(true);
        await wait(430);
        results.playedMs = Math.round((audio.currentTime - 0.12) * 1000);
        await toggle(false);
        results.playingRequests = textPV.serial - count;
        assert(
          motion.reduce.matches ? results.playingRequests <= 3 : results.playingRequests >= 4,
          '真实播放跟随音频时钟及减少动态效果',
        );
        seek(1.7);
        assert(surface.getAttribute('aria-label').includes(lyrics[1].text), '手动跳转同步换行');
        prefs.pvEngine = 'css';
        redrawLines();
        assert(!textPV.active && viewer.hidden && $('#fullLines .active'), '切回基础动效');
        prefs.pvEngine = 'auto';
        redrawLines();
        lyrics = [];
        redrawLines();
        assert(viewer.hidden && $('#fullLines').textContent.includes('暂无同步歌词'), '没有歌词时退出画布');
      } finally {
        if (dialog.open) dialog.close();
        full(false);
        prefs = original;
        applyTheme();
        clearQueue();
        await wait(425);
      }
    });
    await group('EVA 和天际歌词', async () => {
      const old = structuredClone(prefs);
      try {
        const families = [
          ['solo', '星', 3],
          ['short', '星光落在你的眼里', 5],
          ['long', '今夜星光落在你的眼里风从远方的海面吹来', 3],
          ['latin', 'A light in the night sky', 3],
        ];
        for (const [family, s, count] of families) {
          const ids = Array.from({ length: count }, (_, i) => eva.variant(42n, family, i));
          assert(
            eva.familyOf(s) === family &&
              new Set(ids).size === count &&
              ids.every((i) => eva.compose(s, family, i).every((b) => b.value && b.w > 0 && b.h > 0)),
            family + ' 排版循环无重复',
          );
        }
        const t = tracks.find((t) => t.local && t.dt === 4000);
        await playSet([t, t]);
        await until(() => audio.currentTime > 0 && lyrics.length);
        await toggle(false);
        prefs.style = 'eva';
        prefs.translate = true;
        prefs.roma = true;
        prefs.offset = 0;
        applyTheme();
        lyrics = decodeLyrics({
          lrc: {
            lyric:
              '[00:00.00]星光，落在你的眼里\n[00:01.00]A light in the night sky\n[00:02.00]今夜星光落在你的眼里 风从远方的海面吹来\n[00:03.00]远方',
          },
          tlyric: { lyric: '[00:00.00]Starlight in your eyes' },
          romalrc: { lyric: '[00:00.00]xing guang' },
        });
        seek(0.4);
        full(true);
        redrawLines();
        await document.fonts.load('900 48px KotobukiSerif');
        await wait(400);
        assert(
          document.fonts.check('900 48px KotobukiSerif') &&
            $('.evaSheet').dataset.family === 'short' &&
            $('.evaFooter').textContent === 'Starlight in your eyes',
          '思源宋体、字幕版面和译文',
        );
        assert(hit('.evaFooter') && hit('#prominent .mainPlay'), 'EVA 页脚和播放控件可点');
        const card = rect('.evaCard');
        assert(
          $$('.evaCard span').every((el) => {
            const r = el.getBoundingClientRect();
            return (
              r.top >= card.top - 1 &&
              r.bottom <= card.bottom + 1 &&
              r.left >= card.left - 1 &&
              r.right <= card.right + 1
            );
          }),
          'EVA 横竖文字不超出画布',
        );
        await shot('eva');
        prefs.translate = false;
        redrawLines();
        assert($('.evaFooter').textContent === lyrics[1].text, '关闭译文后页脚预告下一句');
        prefs.tapSeek = false;
        $('.evaFooter').dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true }));
        assert(near(audio.currentTime, 0.4, 0.01), '关闭歌词定位后双击不跳转');
        prefs.tapSeek = true;
        $('.evaFooter').dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true }));
        await until(() => !audio.seeking && $$('.evaSheet').length === 1);
        assert(
          near(audio.currentTime, 1, 0.01) &&
            $('.evaSheet:not([inert])').dataset.family === 'latin' &&
            +$('#largePosition').value === 2500 &&
            +$('#position').value === 2500,
          '双击页脚定位下一句并同步两个暂停进度条',
        );
        await shot('eva-latin');
        prefs.style = 'skyline';
        applyTheme();
        redrawLines();
        seek(0.2);
        seek(1.4);
        seek(2.45);
        await wait(850);
        const focus = rect('.skyCurrent');
        assert(
          near(focus.x + focus.width / 2, innerWidth / 2) &&
            near(focus.y + focus.height / 2, innerHeight / 2) &&
            $('.skyCurrent').textContent === lyrics[2].text,
          '天际歌词在窗口居中',
        );
        assert(
          $('.skyPreview').textContent === lyrics[3].text && rect('.skyPreview').top > focus.bottom,
          '天际预览位于当前句下方',
        );
        assert(
          !$('.skyOld') && $$('.skyField span').length <= 16 && $$('.skyField span').length >= 4,
          '环境文字增长、淘汰与预览退场',
        );
        assert(
          lyricStage.fragments('一二三四五六七八九十，星光落下，晚风轻拂，远方').length === 4 &&
            lyricStage.readableAccent([0, 0, 0])[0] === 0.86,
          '天际分组与深色封面回退',
        );
        assert(
          motion.reduce.matches
            ? !$('.skyField span').getAnimations().length
            : $('.skyField span')
                .getAnimations()
                .some((a) => a.animationName === 'skyDrift'),
          '背景文字随系统动画设置漂移',
        );
        await shot('skyline');
        prefs.skyLimit = 4;
        syncLyrics(true);
        assert($$('.skyField span:not(.departing)').length <= 4, '可调整背景文字上限');
        seek(3.2);
        assert(
          !$('.skyPreview') && $('.skyCurrent').textContent === lyrics[3].text,
          '天际最后一行保持居中，无残留预览',
        );
        prefs.style = 'apple';
        applyTheme();
        redrawLines();
        seek(0.2);
        assert(
          $('#lyricStage').hidden &&
            $('#pvSurface').hidden &&
            $('#fullLines .active small').textContent === 'xing guang',
          '切回流动歌词，罗马音正常显示',
        );
      } finally {
        full(false);
        prefs = old;
        applyTheme();
        clearQueue();
        await wait(425);
      }
    });
    await group('迷你窗口', async () => {
      const original = [innerWidth, innerHeight];
      const track = tracks.find((t) => t.local && t.dt === 4000);
      await playSet([track, track]);
      await until(() => audio.currentTime > 0 && lyrics.length);
      await toggle(false);
      const settled = () => !document.body.classList.contains('resizing');
      const heights = [];
      const record = () => heights.push(innerHeight);
      window.addEventListener('resize', record);
      actions.mini();
      try {
        await until(() => innerHeight <= 200 && !document.body.classList.contains('resizing'));
        assert(innerHeight <= 200 && $('footer').clientHeight > 0, '进入迷你窗口');
        await checkCorners('迷你窗口');
        await shot('miniature');
        $('footer [data-a=miniMenu]').focus();
        await wait(190);
        assert(
          hit('footer [data-a=miniMenu]') && hit('footer [data-a=queue]') && hit('footer [data-a=lyrics]'),
          '迷你工具栏的更多、歌词和队列',
        );
        $('footer [data-a=miniMenu]').blur();
        assert(
          hit('#traffic [data-v=close]') && hit('footer .mainPlay') && hit('footer #position'),
          '迷你播放器可操作并返回',
        );
        assert(
          near(innerWidth, 320) && near(innerHeight, 145) && near(rect('footer .now img').width, 42),
          '迷你播放器 320 × 145 及 42 像素封面',
        );
        actions.miniArt();
        await until(() => near(innerHeight, 320) && settled());
        await shot('mini-art');
        assert(hit('footer .mainPlay') && near(rect('footer .miniArtwork').width, 320), '迷你大封面布局');
        actions.queue();
        await until(() => innerHeight > 420 && settled());
        await shot('mini-queue');
        assert(
          near(rect('#miniPanel .queueTools button').height, 32) &&
            near(rect('#miniPanel .qItem img').width, 38) &&
            near(rect('#miniPanel .queueInfo').height, 44),
          '迷你队列 32 高按钮、38 封面和 44 高标题',
        );
        assert(hit('#miniPanel [data-a=autoMix]') && near(rect('#miniPanel').y, 320), '大封面下展开队列');
        actions.miniArt();
        await until(() => near(innerHeight, 145) && settled());
        actions.lyrics();
        await until(() => innerHeight > 300 && settled());
        await shot('mini-lyrics');
        assert(!!$('#miniPanel .active') && near(rect('#miniPanel').y, 145), '迷你窗口展开同步歌词');
        actions.lyrics();
        await until(() => near(innerHeight, 145) && settled());
      } finally {
        actions.mini();
        await until(() => innerHeight === original[1] && innerWidth === original[0]);
        window.removeEventListener('resize', record);
        prefs.miniLarge = false;
        clearQueue();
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
      await go('home');
      try {
        await until(() => $('#block-lists .recommended'));
      } catch {
        throw Error('推荐歌单未加载 ' + ($('#block-lists')?.textContent || '未返回数据').slice(0, 80));
      }
      assert(
        $$('.hero[data-a=quick]').length === 6 && $$('#block-lists .recommended').length >= 6,
        '主页在线推荐',
      );
      await until(() => $('#block-lists img')?.naturalWidth > 0);
      assert($('#block-lists img').naturalWidth > 0, '推荐封面');
      await shot('home');
      layout.home = {
        sidebar: rect('aside'),
        title: rect('#page h1'),
        cards: $$('.hero[data-a=quick]').map((el) => el.getBoundingClientRect()),
      };
      const { sidebar, title, cards } = layout.home;
      await checkCorners('主窗口');
      assert(
        near(sidebar.x, 8) &&
          near(sidebar.width, 199) &&
          near(sidebar.y, 8) &&
          near(sidebar.bottom, innerHeight - 8),
        '侧栏尺寸与边距',
      );
      assert(
        near(title.x, 259) && near(title.y, 71) && near(cards[0].x, 259) && near(cards[0].y, 201),
        '首页标题与精选卡片起点',
      );
      assert(
        near(cards[0].width, 209) &&
          near(cards[0].height, 279) &&
          near(cards[2].x, 717) &&
          cards[3].x >= rect('.heroes').right,
        '首屏三张 3:4 卡片',
      );
      assert(
        getComputedStyle($('footer')).visibility === 'hidden' && hit('#traffic [data-v=zoom]'),
        '空队列隐藏播放条且窗口控件可点',
      );
      try {
        const shelf = $('.heroes');
        const bounds = shelf.getBoundingClientRect();
        assert(
          [cards[0], cards[2]].every(
            (r) =>
              r.left - r.width * 0.006 > bounds.left &&
              r.right + r.width * 0.006 < bounds.right &&
              r.top - r.height * 0.006 > bounds.top &&
              r.bottom + r.height * 0.006 < bounds.bottom,
          ) && getComputedStyle($('.hero')).borderTopLeftRadius === '15px',
          '精选卡片悬停放大后四个圆角完整',
        );
        const next = shelf.parentElement.querySelector('[data-v="1"]'),
          prev = shelf.parentElement.querySelector('[data-v="-1"]');
        next.click();
        await until(() => next.disabled);
        assert(
          !prev.disabled && near(rect('.hero:nth-child(4)').left, cards[0].left, 4),
          '分页后正确停在第 4 张精选卡片',
        );
        prev.click();
        await until(() => prev.disabled);
        await resize('main', 1272, 600);
        await checkCorners('默认尺寸窗口');
        await shot('wide');
        assert(
          near(rect('.hero').width, 225) && rect('.hero:nth-child(4)').right <= rect('.heroes').right,
          '原版默认窗口显示四张精选卡片',
        );
        await resize('narrow', 620, 710);
        await checkCorners('窄窗口');
        await shot('narrow');
        assert($('main').scrollWidth === $('main').clientWidth && hit('nav [data-v=home]'), '窄窗无横向溢出');
      } finally {
        await resize('ref', 980, 592);
      }
    });
    await group('搜索与播放', async () => {
      await go('search', { q: '海阔天空', type: 1 });
      assert(motion.reduce.matches || page.getAnimations().some((a) => a.id === 'page'), '页面切换动画');
      assert(!page.inert, '新页面恢复交互');
      assert(playingList.length > 0, '网易云搜索');
      assert(
        hit('#query') && hit('#searchSource') && $$('#page > .tabs').length === 1,
        '搜索栏保留音源选择及单行类型切换',
      );
      assert(cover(playingList[0]), '歌曲封面元数据');
      await shot('results');
      let t = (await details([347230]))[0];
      assert(t?.id === 347230, '歌曲详情');
      await playSet([t, ...playingList.slice(0, 12)]);
      await until(() => audio.currentTime > 0.1);
      assert(!audio.paused && duration() > 5, '线上音频流与解码');
      await until(() => lyrics.length > 0);
      assert(lyrics.length > 3, '同步歌词');
      seek(Math.min(duration() / 2, 42));
      await wait(500);
      assert(audio.currentTime > 2, '线上音频跳转');
      const initialQuality = prefs.quality,
        initialCount = counts[t.id];
      const firstAudio = audio;
      await toggle(false);
      const at = audio.currentTime;
      try {
        prefs.quality = 'standard';
        await reloadQuality();
        await until(() => audio.readyState >= 2 && !audio.seeking);
        assert(
          audio !== firstAudio &&
            audio.paused &&
            near(audio.currentTime, at, 0.5) &&
            counts[t.id] === initialCount,
          '线上切换音质保留暂停进度和播放次数',
        );
        const secondAudio = audio;
        prefs.quality = initialQuality;
        await toggle(true);
        await reloadQuality();
        await until(() => !audio.paused && audio.currentTime > at);
        assert(
          audio !== secondAudio && current === 0 && nowTrack().id === t.id && counts[t.id] === initialCount,
          '播放中恢复原音质后从当前位置继续且不重复计次',
        );
      } finally {
        prefs.quality = initialQuality;
      }
      await go('home');
      await until(() => $('#toast').hidden);
      await shot('playing-home');
      const bar = (layout.bar = rect('footer'));
      assert(
        near(bar.width, 700) &&
          near(bar.height, 54) &&
          near(bar.bottom, innerHeight - 10) &&
          near(bar.x + bar.width / 2, (207 + innerWidth) / 2),
        '悬浮播放条尺寸与居中位置',
      );
      $('#volume').focus();
      await wait(350);
      assert(rect('#volume').width >= 60 && hit('#volume'), '音量滑块可展开');
      $('#volume').blur();
      full(true);
      await shot('player');
      try {
        await resize('large', 1440, 900);
        await shot('large-player');
        layout.large = { cover: rect('#artwork > img'), stage: rect('#stage') };
        assert(
          near(layout.large.cover.width, (308 * 900) / 768 / 0.74, 3) &&
            near(layout.large.stage.x, 720) &&
            getComputedStyle($('#fullLines .line')).fontSize === '27px',
          '宽屏封面按比例放大，新版歌词保留所选字号',
        );
        await resize('short', 980, 540);
        assert(
          hit('#prominent .mainPlay') &&
            rect('#prominent .transport').bottom < innerHeight &&
            hit('#switcher [data-a=queue]'),
          '最低窗口高度的播放及切换控件可操作',
        );
        await resize('narrow', 620, 710);
        assert(
          hit('#prominent .mainPlay') &&
            rect('#stage').top >= rect('#prominent').bottom &&
            hit('#largeVolume'),
          '窄窗上下布局可操作且歌词无覆盖',
        );
      } finally {
        await resize('ref', 980, 592);
      }
      report.motion.onlineRenderer = $('#backdrop').dataset.renderer;
      side('queue');
      await shot('queue');
      assert(
        hit('#fullQueue [data-a=similarToggle]') &&
          hit('#fullQueue [data-a=autoMix]') &&
          hit('#switcher [data-a=lyrics]'),
        '队列与歌词切换及连播控件',
      );
      const albumLink = $('#fullQueue .current .musicCredit[data-v^="album/"]');
      assert(
        albumLink && $('#fullQueue .current .musicCredit[data-v^="artist/"]') && $('.artMeta .musicCredit'),
        '当前队列行和播放信息分别链接歌手与专辑',
      );
      assert(
        !linkedCredit({ ...t, program: true }).includes('data-a=') &&
          !linkedCredit({ ...t, local: true, id: 'local:1' }).includes('data-a='),
        '播客与本地曲目不生成错误的在线链接',
      );
      const beforeCredit = audio;
      await actions.musicCredit(albumLink.dataset.v);
      assert(
        !immersiveOpen &&
          route.name === 'detail' &&
          route.arg.kind === 'album' &&
          route.arg.id === album(t).id &&
          beforeCredit === audio,
        '从队列进入真实专辑详情并保留当前播放',
      );
      await toggle(false);
      try {
        await resize('tall', 980, 678);
        side('lyrics');
        await shot('inspector');
        layout.inspector = { windowWidth: innerWidth, panel: rect('#panel') };
        assert(
          innerWidth >= 980 && innerWidth <= 1239 && near(rect('#panel').right, innerWidth),
          '侧栏在显示器可用宽度内展开',
        );

        assert(near(rect('#panel').width, 258) && hit('#panel [data-a=hidePanel]'), '侧栏歌词宽度与关闭按钮');
      } finally {
        side('');
        await resize('ref', 980, 592);
      }
    });
    await save();
    await Promise.all(
      [
        [
          'similar',
          async () =>
            (await api('v1/discovery/simiSong', { songid: 347230, limit: 24, offset: 0 }, 'w+')).songs,
        ],
        ['personal', async () => personalizedSongs(0, 12)],
        [
          'windowsReleases',
          async () => {
            const info = await rpc('updates');
            return info.tag?.startsWith('windows-v') ? info.notes : '';
          },
        ],
        ['charts', charts],
        ['artists', topArtists],
        ['albums', newAlbums],
        ['news', newSongs],
        ['podcasts', podcastList],
        ['suggest', async () => (await api('search/suggest/keyword', { s: '周杰' }, 'w+')).result.allMatch],
        [
          'qr',
          async () => {
            const attempt = await rpc('beginLogin');
            try {
              const start = await rpc('loginStep', { attempt });
              if (!start.img?.startsWith('data:image/svg+xml;base64,') || start.key) return '';
              const next = await rpc('loginStep', { attempt });
              if (next.state !== 'waiting') return '';
              report.services.qrWaiting = true;
              return start.img;
            } finally {
              await rpc('cancelLogin', { attempt });
            }
          },
        ],
        [
          'fingerprint',
          async () => fingerprint(new Float32Array(32000).map((_, i) => Math.sin(i * 0.35) * 0.1)),
        ],
        ['iTunes', async () => (await sourceCall('itunes', 'catalog.search', { query: 'Beyond' })).items],
        ['qq', async () => providerSearch('qq', 'Beyond')],
        [
          'amllLines',
          async () => {
            for (const id of [347230, 186016]) {
              const source = await rpc('lyricsSource', { source: 'amll', id }).catch(() => null);
              if (!source) continue;
              if (id === 347230 && !lyricSources.matches(source, { id, title: '海阔天空', artist: 'Beyond' }))
                continue;
              const lines = timedText.parse(source);
              if (lines.length) {
                report.services.amllTimedLines = lines.filter((l) => l.timed).length;
                return lines;
              }
            }
            return [];
          },
        ],
        [
          'qqLyricLines',
          async () => {
            const list = await rpc('lyricsSource', { source: 'qqSearch', query: '海阔天空 Beyond' });
            const match = list.find(
              (x) =>
                lyricSources.score(x, {
                  title: '海阔天空',
                  artist: 'Beyond',
                  duration: 324,
                  album: '乐与怒',
                }) > 0,
            );
            if (!match) return [];
            const result = await rpc('lyricsSource', { source: 'qqLyrics', ...match, verbatim: true });
            const lines = parseLyric(result.timed ? lyricSources.qrc(result.lyric) : result.lyric);
            report.services.qqTimedLines = lines.filter((l) => l.timed).length;
            const fallback = await rpc('lyricsSource', {
              source: 'qqLyrics',
              ...match,
              verbatim: false,
            }).catch(() => null);
            report.services.qqFallbackLines = parseLyric(fallback?.lyric).length;
            return lines;
          },
        ],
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
      try {
        await resize('tall', 980, 678);
        await shot('playlist');
        const art = (layout.playlist = rect('.collection > img'));
        assert(
          near(art.x, 249) &&
            near(art.y, 86) &&
            near(art.width, 278) &&
            near(rect('.collectionInfo').x - art.right, 34),
          '歌单封面与信息间距',
        );
        profile = { nickname: 'Kotobuki' };
        await account();
        await shot('account');
        assert(
          near(rect('dialog').width, 500) && near(rect('dialog').height, 600) && hit('.accountDone button'),
          '账户面板与完成按钮',
        );
      } finally {
        profile = null;
        if (dialog.open) dialog.close();
        await resize('ref', 980, 592);
      }
      let t = playingList.find((x) => x.al?.id && x.ar?.[0]?.id);
      if (t) {
        await go('detail', { id: t.al.id, kind: 'album' });
        assert(playingList.length > 0, '专辑曲目');
        await go('detail', { id: t.ar[0].id, kind: 'artist' });
        assert(playingList.length > 0, '歌手热门歌曲');
      }
    });
    await group('发现与播客', async () => {
      await go('discover');
      await shot('discovery');
      assert($$('.song', page).length === 12 && $$('.block', page).length >= 3, '新发现显示 12 首新歌和榜单');
      await go('discover', { cat: '华语' });
      const first = $('.card', page)?.title;
      assert(first && $$('.card', page).length === 50, '华语分类歌单');
      await go('discover', { cat: '华语', offset: 50 });
      assert(
        $$('.card', page).length > 0 &&
          $('.card', page).title !== first &&
          $('[data-a=offset][data-v="0"]', page),
        '分类歌单第二页和返回入口',
      );
      await go('discover', { cat: '精品歌单' });
      assert($$('.card', page).length > 0, '精品歌单列表');
      await go('podcasts');
      assert($$('.card', page).length > 0, '播客分类与推荐');
      assert(
        page.textContent.includes('编辑推荐') &&
          page.textContent.includes('最新节目') &&
          playingList.some((t) => t.program),
        '广播页编辑推荐与最新节目',
      );
      await shot('podcasts');
      let p = (await podcastList())[0];
      await go('detail', { id: p.id, kind: 'podcast' });
      assert(
        playingList.some((t) => t.program),
        '播客节目详情',
      );
      const filter = $('#episodeFilter'),
        initial = playingList.slice();
      filter.value = initial[0].name;
      filter.dispatchEvent(new Event('input', { bubbles: true }));
      assert(playingList[0]?.id === initial[0].id, '在播客内按节目搜索');
      filter.value = '';
      filter.dispatchEvent(new Event('input', { bubbles: true }));
      assert(playingList.length === initial.length, '清除节目筛选恢复完整播放列表');
      showProgram(initial[0]);
      await shot('episode');
      assert(
        $('.episodeArt', dialog) && $('[data-a=programPlay]', dialog) && dialog.textContent.includes('时长'),
        '节目封面、时长和播放入口',
      );
      await group('公开播客解码', async () => {
        const savedQuality = prefs.quality;
        try {
          prefs.quality = 'standard';
          let played = false;
          for (const item of initial.slice(0, 3)) {
            try {
              await actions.programPlay(ref(item));
              await until(() => audio.currentTime > 0.06 && !audio.paused);
              played = nowTrack()?.program === item.program && activeSource?.url?.startsWith('stream?');
              if (played) break;
            } catch {}
          }
          assert(played, '播客 mainSong 在线解析、解码并推进播放时间');
        } finally {
          await toggle(false);
          clearQueue();
          prefs.quality = savedQuality;
        }
      });
      dialog.close();
      await go('search', { type: 10, q: 'Beyond' });
      assert($$('.card', page).length > 0, '专辑搜索');
      await go('search', { type: 100, q: 'Beyond' });
      assert($$('.card', page).length > 0, '歌手搜索');
      await go('search', { type: 1000, q: '民谣' });
      assert($$('.card', page).length > 0, '歌单搜索');
      await go('search', { type: 1009, q: '音乐' });
      assert($$('.card', page).length > 0, '播客搜索');
      try {
        prefs.source = 'library';
        await go('search', { q: '自检' });
        assert(
          playingList.some((t) => t.local),
          '音乐库搜索',
        );
      } finally {
        prefs.source = 'netease';
      }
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
    await group('初次启动引导', async () => {
      try {
        await resize('tall', 980, 678);
        onboarding();
        await shot('onboarding');
        assert(
          near(rect('.onboarding').width, 760) &&
            near(rect('.onboarding').height, 650) &&
            hit('.introActions .primary'),
          '欢迎引导与操作区域',
        );
        $('.introActions .primary').click();
        assert($('[data-pref=shrink]') && $('[data-pref=recognitionSeconds]'), '引导可设置缩放和识曲时长');
        $('.introActions .primary').click();
        assert($('.introUser') && $('[data-v=login]'), '引导可选择稍后登录');
        $('.introActions [data-v=start]').click();
        assert(prefs.intro && !dialog.open, '引导完成后返回主页');
      } finally {
        if (dialog.open) dialog.close();
        await resize('ref', 980, 592);
      }
    });
    await group('设置与离线库', async () => {
      await go('settings');
      await shot('settings');
      assert(
        near(rect('#preferences').width, 650) &&
          $$('#preferences>.tabs button').length === 6 &&
          hit('.settingsActions .primary'),
        '设置窗口六个标签页',
      );
      const obsolete = go('settings', { tab: 'lyrics' });
      await go('settings', { tab: 'eq' });
      await obsolete;
      assert(
        !page.inert && preferences.open && preferences.dataset.tab === 'eq' && !$('[data-pref=pv]'),
        '连续导航不会覆盖最后一页',
      );
      assert($$('[data-eq]').length === 10, '十段均衡器');
      await go('local');
      assert(playingList.length > 0, '本地库');
      side('queue');
      assert($('.queueList'), '队列侧栏');
      await shot('library');
      side('');
      await until(() => near(innerWidth, 980));
      assert(near(innerWidth, 980), '关闭侧栏还原原窗口宽度');
    });
    await group('外观与显示', async () => {
      side('');
      prefs.theme = 'light';
      applyTheme();
      await go('home');
      await shot('light');
      await go('settings', { tab: 'play' });
      assert($('[data-pref=mix]') && $('[data-pref=speed]'), '浅色播放设置');
      const probe = $('.audioPreferences', preferences).cloneNode(false);
      probe.innerHTML = '<div class="systemVolume"></div><div class="outputDevices"></div>';
      probe.hidden = true;
      preferences.append(probe);
      let releaseDevices;
      const delayed = populateAudioPreferences(
        probe,
        async () => 0.56,
        () => new Promise((resolve) => (releaseDevices = resolve)),
      );
      await until(() => $('#sysvol', probe)?.value === '56');
      assert(!$('.outputDevices', probe).children.length, '音频设备查询未返回时仍可显示系统音量');
      await go('settings', { tab: 'lyrics' });
      releaseDevices([{ kind: 'audiooutput', deviceId: 'test', label: '示例' }]);
      await delayed;
      assert(
        !probe.isConnected &&
          !$('.outputDevices', probe).children.length &&
          !$('.audioPreferences', preferences),
        '迟到的设备结果不覆盖新设置页',
      );
      assert(
        $('[data-pref=style]')?.options.length === 4 && $('[data-pref=pv]')?.options.length === 18,
        '四种歌词布局与 18 种 PV 动效',
      );
      const saved = structuredClone(prefs);
      try {
        const choose = (page) => $('.lyricOptions [data-v="' + page + '"]').click();
        const setPref = (k, v) => {
          const el = $('[data-pref="' + k + '"]', preferences);
          if (el.type === 'checkbox') el.checked = v;
          else el.value = v;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        await until(() =>
          preferences.getAnimations().every((a) => !['pending', 'running'].includes(a.playState)),
        );
        layout.lyricSettings = {
          general: rect('#preferences .settingsScroll > .tabs'),
          pages: rect('#preferences .lyricOptions > .tabs'),
        };
        assert(
          $$('.settingsScroll > .tabs button', preferences).length === 2 &&
            $$('.lyricOptions > .tabs button', preferences).length === 5 &&
            near(layout.lyricSettings.general.width, 180) &&
            near(layout.lyricSettings.pages.width, 520),
          '歌词设置按 Mac 的两级分段布局显示',
        );
        setPref('melisma', false);
        setPref('motionPreset', 'custom');
        assert(
          $('[data-pref=focusY]') &&
            $('[data-pref=lineSpace]') &&
            document.body.classList.contains('customFlow'),
          '旧版自定义预设显示焦点与排版控制',
        );
        choose('animation');
        const visiblePref = (k) => !!$('[data-pref="' + k + '"]', preferences)?.getClientRects().length;
        setPref('movementBounce', false);
        setPref('scaleBounce', false);
        assert(
          !visiblePref('bounceAmount') && !visiblePref('scaleDuration') && visiblePref('focusLead'),
          '关闭回弹时隐藏关联参数，保留焦点提前量',
        );
        setPref('movementBounce', true);
        setPref('scaleBounce', true);
        setPref('delayPerLine', 28);
        setPref('lyricHz', 90);
        assert(
          prefs.lyricHz === 90 && motion.cascadeTiming(4, 1000, 1100)(1, 1).delay === 76,
          '自定义动效参数即时生效',
        );
        choose('content');
        setPref('roma', false);
        setPref('translate', false);
        setPref('word', false);
        setPref('pseudoTiming', false);
        assert(
          !visiblePref('romaScale') &&
            !visiblePref('translationScale') &&
            !visiblePref('longMode') &&
            visiblePref('lyricSource'),
          '关闭注音、翻译和逐字后折叠相关选项',
        );
        setPref('pseudoTiming', true);
        const preview = document.createElement('div');
        preview.innerHTML = '<span>' + lyricUnits(parseLyric('[00:00]天空')[0]) + '</span>';
        motion.words(preview, 1000, true);
        assert(
          visiblePref('longMode') &&
            $('i', preview)?.style.getPropertyValue('--progress') === '0.5000' &&
            !lyricUnits(parseLyric('[0,800](0,800,0)天空')[0]).includes('data-at='),
          '伪逐字与官方逐字开关可独立启用',
        );
        setPref('roma', true);
        setPref('translate', true);
        setPref('word', true);
        setPref('pseudoTiming', false);
        setPref('romaRange', 'focused');
        setPref('translationRange', 'focused');
        assert(
          document.body.classList.contains('focusRoma') &&
            document.body.classList.contains('focusTranslation'),
          '独立设置翻译和罗马音显示范围',
        );
        choose('interaction');
        setPref('followLyrics', false);
        assert(!visiblePref('followDelay') && visiblePref('timedOffset'), '关闭自动跟随后仅收起恢复延迟');
        setPref('followLyrics', true);
        setPref('followDelay', 5);
        assert(prefs.followDelay === 5 && $('[data-pref=followLyrics]'), '浏览与跟随设置');
        choose('extensions');
        setPref('floatBack', 'blurredArtwork');
        $('.segments[data-choice=floatAlign] [data-v=center]').click();
        assert(
          !$('.artBlur').hidden &&
            prefs.floatAlign === 'center' &&
            $('[data-pref=floatWeight]').options.length === 6,
          '悬浮歌词分段选择、六种字重和封面模糊选项',
        );
        await shot('lyric-options');
        $('[data-a=resetFloating]').click();
        assert(
          prefs.floatAlign === 'left' && prefs.floatBack === 'transparent' && prefs.lyricHz === 90,
          '仅重置悬浮歌词',
        );
      } finally {
        prefs = saved;
        applyTheme();
        redrawLines();
        if (preferences.open) preferences.close();
      }
      await go('settings', { tab: 'providers' });
      assert($('[data-a=removeSource]'), '音乐源管理');
      assert(
        newerWindowsVersion('windows-v0.10.0', '0.9.9') &&
          !newerWindowsVersion('windows-v0.4.0', '0.5.0') &&
          !newerWindowsVersion('windows-v0.5.0', '0.5.0') &&
          !newerWindowsVersion('v1.2.3', '0.5.0'),
        '更新提示只接受更高的 Windows 版本',
      );
      await actions.notices();
      assert($('#modal pre').textContent.includes('Microsoft WebView2'), '离线开源许可');
      dialog.close();
      preferences.close();
      await wait(350);
      prefs.theme = 'dark';
      applyTheme();
    });
    await group('首页推荐分区', async () => {
      const old = api,
        oldProfile = profile,
        oldLiked = liked,
        oldArea = prefs.area,
        oldLists = accountLists;
      try {
        const block = (blockCode, title, ...resources) => ({
          blockCode,
          uiElement: { subTitle: { title } },
          creatives: [{ resources }],
        });
        const item = {
          resourceType: 'playlist',
          resourceId: '7',
          uiElement: { mainTitle: { title: '测试歌单' } },
        };
        const song = { resourceType: 'song', resourceExtInfo: { songData: { id: 45, name: 'sample' } } };
        const voice = {
          resourceType: 'dj_program',
          resourceExtInfo: { djProgram: { id: 65, name: '节目' } },
        };
        const content = {
          blocks: [
            block('HOMEPAGE_BLOCK_PLAYLIST_RCMD', '', item, item),
            block('', '近期 云村热播', song),
            block('', '根据一首歌为你推荐', song),
            block('HOMEPAGE_BLOCK_TOPLIST', '', item),
            block('', '测试的歌单', item),
            block('HOMEPAGE_BLOCK_MGC_PLAYLIST', '', item),
            block('', '华语最近的热门歌曲', song),
            block('', '从你喜欢的歌开始漫游', song),
            block('', '根据你喜爱的歌曲推荐', song),
            block('HOMEPAGE_VOICELIST_RCMD', '', voice),
          ],
        };
        const parsed = parseHomeFeed(content);
        assert(
          parsed.size === 10 &&
            parsed.get('radarLists').items[0].id === 7 &&
            parsed.get('lists').items.length === 1,
          '模拟十类首页推荐、私人雷达与重复卡片过滤',
        );
        assert(
          parsed.get('podcasts').kind === 'program' && parsed.get('podcasts').items[0].id === 65,
          '模拟已听播客推荐',
        );
        profile = { userId: 7, nickname: '测试' };
        prefs.area = 0;
        liked = new Set([321]);
        accountLists = [
          { id: 6, name: '雷达', creator: { userId: 8 } },
          { id: 7, creator: { userId: 7 } },
        ];
        const calls = [];
        api = async (path, data) => {
          calls.push([path, data]);
          if (path === 'homepage/block/page') return { data: { blocks: [] } };
          if (path === 'v1/discovery/new/songs')
            return { data: Array.from({ length: 24 }, (_, n) => ({ id: n + 1 })) };
          if (path === 'v1/radio/get') return { data: [{ id: 8 }] };
          if (path === 'v1/discovery/simiSong') return { songs: [{ id: data.songid + 1 }] };
          if (path === 'personalized/newsong') return { result: [{ song: { id: 99 } }] };
          if (path === 'program/recommend/v1') return { programs: [{ id: 11 }] };
          throw Error(path);
        };
        const src = homeSource(['regional', 'trending']);
        const [a, b, c, d, e, f, g, h] = await Promise.all(
          [
            'trending',
            'regional',
            'roam',
            'favorites',
            'saved',
            'radarLists',
            'tailoredSongs',
            'podcasts',
          ].map(src.get),
        );
        assert(
          a.items.length === 12 &&
            b.items[0].id === 13 &&
            calls.filter(([p]) => p === 'v1/discovery/new/songs').length === 1,
          '同区域推荐复用请求并避免曲目重叠',
        );
        assert(
          c.items[0].id === 8 && d.items[0].id === 322 && calls.some(([_, v]) => v.mode === 'EXPLORE'),
          '模拟喜爱歌曲漫游与相似推荐',
        );
        assert(
          e.items[0].id === 7 && f.items[0].id === 6 && g.items[0].id === 99 && h.items[0].id === 11,
          '模拟歌单、雷达、个性新歌与节目回退',
        );
      } finally {
        api = old;
        profile = oldProfile;
        liked = oldLiked;
        prefs.area = oldArea;
        accountLists = oldLists;
      }
    });
    await group('分享歌词', async () => {
      const selection = lyricShare.selection(['星', '👏🏽', '夜'.repeat(148), '风', '雨'.repeat(151)], 0);
      assert(
        selection.select(2) &&
          selection.count === 150 &&
          selection.lines === 3 &&
          selection.state(1) === 'middle',
        '按扩展字素选择连续歌词，换行不计入 150 字',
      );
      assert(
        !selection.select(3) &&
          selection.state(3) === 'replaceable' &&
          selection.count === 150 &&
          selection.state(4) === 'disabled',
        '超长选段保留原选择，过长单句不可选',
      );
      assert(
        selection.select(3, true) && selection.text === '风' && selection.select(3) && !selection.count,
        '替换和取消选段',
      );
      const oldCopy = copyText;
      try {
        const t = tracks.find((t) => t.local && t.dt === 4000);
        await playSet([t]);
        await until(() => audio.currentTime > 0.05 && lyrics.length);
        await toggle(false);
        lyrics = parseLyric(
          '[00:00.00]风从海面吹来\n[00:01.00]星光落在你的眼里\n[00:02.00]把梦写进晚风\n[00:03.00]等天亮时再出发',
        );
        seek(1.7);
        full(true);
        redrawLines();
        await wait(500);
        const button = $('#fullLines .active');
        const pointer = (type, x) =>
          button.dispatchEvent(
            new PointerEvent(type, { bubbles: true, pointerId: 2, clientX: x, clientY: 220 }),
          );
        pointer('pointerdown', 290);
        pointer('pointermove', 320);
        await wait(540);
        assert(!dialog.open, '拖动取消长按分享');
        pointer('pointerdown', 290);
        await until(() => dialog.open && $('.excerptLines'));
        button.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }));
        assert(
          near(audio.currentTime, 1.7, 0.02) && $('.excerptLines [aria-pressed=true]').dataset.row === '1',
          '长按歌词打开分享且不跳转',
        );
        $('.excerptLines [data-row="3"]').click();
        let copied;
        copyText = async (v) => {
          copied = v;
        };
        await actions.excerptCopy();
        assert(
          copied ===
            lyrics
              .slice(1)
              .map((l) => l.text)
              .join('\n') && $$('.excerptLines [aria-pressed=true]').length === 3,
          '多行选段复制保留原行序',
        );
        const data = lyricShare.payload({ name: '例曲', id: 71, ar: [{ name: '歌手' }] }, copied);
        assert(
          !lyricShare.payload(t, copied).url &&
            data.title.includes('歌手') &&
            data.url === 'https://music.163.com/song?id=71',
          '分享内容含歌曲信息且不暴露本地路径',
        );
        await shot('excerpt');
      } finally {
        copyText = oldCopy;
        dialog.close();
        full(false);
        clearQueue();
        await wait(460);
      }
    });
    await group('下载队列与本地管理', async () => {
      const saved = structuredClone(prefs);
      const items = ['夜色', '远行', '听海', '雨后', '山风', '落日'].map((name, i) => ({
        id: 990001 + i,
        name,
        dt: 4000,
        ar: [{ name: '自检音频' }],
        al: { name: '本机样本' },
        lyrics: '[00:00.00]开始\n[00:01.50]切换\n[00:03.00]结束',
      }));
      const downloaded = () => tracks.filter((t) => items.some((x) => x.id === t.id) && t.download);
      async function cleanup() {
        for (const track of (await rpc('list')).filter((t) => t.download && items.some((x) => x.id === t.id)))
          await rpc('remove', { id: String(track.id) });
        tracks = await rpc('list');
      }
      try {
        await cleanup();
        await go('downloads');
        prefs.download = 'lossless';
        playingList = items;
        selected = new Set([0, 1, 2, 3, 4]);
        actions.bulk();
        selected.clear();
        assert(
          downloadTasks.length === 5 && downloadTasks.filter((x) => x.state === 'active').length === 3,
          '多选文件按 3 个并发任务排队',
        );
        assert(download(items.slice(0, 3)) === 0, '自动忽略在队重复项');
        // The transfer announces its expected length before reading the first
        // chunk. A determinate bar at 0% is not evidence of a byte transfer.
        const moving = () => $$('#jobs progress[value]').filter((bar) => bar.value > 0 && bar.value < 100);
        await until(() => moving().length === 3);
        assert(
          $$('#jobs .transfer').length === 5 && moving().length === 3,
          '隔离 WAV 经过真实下载队列并显示字节进度',
        );
        const task = downloadTasks.at(-1),
          queued = downloadTasks[0],
          old = task.request;
        await actions.cancel(queued.id);
        assert(queued.state === 'cancelled', '未开始的下载可单独取消');
        await actions.cancel(task.id);
        await until(() => task.state === 'cancelled');
        actions.retry(task.id);
        await until(() => task.request && task.request !== old);
        assert(!(await rpc('cancel', { id: String(task.t.id), request: old })), '取消旧请求不会影响重试任务');
        $('#toast').hidden = true;
        await shot('downloads');
        await until(() => downloaded().length === 4 && task.state === 'done');
        assert(
          downloaded().every(
            (t) => t.byteCount === 64044 && t.level === 'lossless' && t.format === 'wav' && t.downloadedAt,
          ),
          '记录实际大小、格式、音质和完成时间',
        );
        assert(download([items[0]]) === 0, '已下载的歌曲不会重复入队');
        prefs.cache = 3;
        prefs.cacheQuality = 'standard';
        counts[items[5].id] = 3;
        notePlay(items[5]);
        await until(() => downloaded().length === 5);
        assert(
          downloaded().find((t) => t.id === items[5].id).level === 'standard',
          '超过缓存阈值后使用独立缓存音质',
        );
        await playSet([downloaded()[0]]);
        await until(() => audio.currentTime > 0.04 && lyrics.length);
        assert(
          activeSource.url.startsWith('file/') && lyrics.length === 3,
          '从下载索引离线播放并读取同步歌词',
        );
        await toggle(false);

        await group('一起听 · 模拟会话与真实音频', async () => {
          const savedAPI = api,
            savedConfirm = window.confirm,
            user = profile;
          const [a, b, c] = downloaded().sort((x, y) => x.id - y.id),
            ids = [a.id, b.id, c.id];
          const info = {
            roomId: '987654321987654321',
            creatorId: 18,
            roomUsers: [
              { userId: 18, nickname: '小海' },
              { userId: '42', nickname: '晴音' },
            ],
          };
          const calls = [];
          let status = { inRoom: false },
            joinable = true,
            delayed,
            hold = false,
            bad = false,
            failEnd = false;
          const playback = {
            playlist: {
              playMode: 'RANDOM_LOOP',
              displayList: { result: ids },
              randomList: { result: [c.id, '0', b.id, String(b.id), 'x', String(a.id)] },
              version: [{ userId: 18, version: 1 }],
            },
            playCommand: {
              userId: 18,
              targetSongId: String(b.id),
              progress: '1200',
              serverSeq: 1,
              playStatus: 'PAUSED',
              commandType: 'GOTO',
            },
          };
          const replies = (path) => calls.filter((x) => x.path === path);
          const out = 'play/command/report',
            snapshot = 'sync/list/command/report',
            fetchList = 'sync/playlist/get';
          const link =
            '加入好友房间 https://st.music.163.com/listen-together/share/?RoomID=' +
            info.roomId +
            '&amp;inviterUID=%31%38&songId=' +
            a.id +
            ' 一起听歌';
          const waitIdle = () => until(() => !togetherRoom.busy);
          try {
            await resize('tall', 980, 678);
            Object.assign(prefs, { cache: 0, mix: 'smart', loop: 2, similar: true, sync: false });
            profile = { userId: 42, nickname: '晴音' };
            api = async (path, data, mode) => {
              if (path === 'v3/song/detail') {
                const wanted = JSON.parse(data.c).map((x) => x.id);
                if (hold) await new Promise((r) => (delayed = r));
                return { songs: [a, b, c].filter((t) => wanted.includes(t.id)) };
              }
              if (!path.startsWith('listen/together/')) throw Error('模拟请求未覆盖 ' + path);
              path = path.slice('listen/together/'.length);
              calls.push({ path, data, mode });
              const ok = (d) => ({ code: 200, data: d });
              switch (path) {
                case 'status/get':
                  return ok(status);
                case 'room/check':
                  return ok({ joinable, status: 'FULL' });
                case 'room/create':
                  return ok({ roomInfo: status.roomInfo });
                case 'play/invitation/accept':
                  return ok({});
                case 'sync/playlist/get':
                  return ok(bad ? null : playback);
                case 'end/v2':
                  return ok({ success: !failEnd });
                case 'heartbeat':
                case out:
                case snapshot:
                  return ok({ result: true });
                default:
                  throw Error('模拟房间接口无效 ' + path);
              }
            };
            await playSet([a]);
            await toggle(false);
            $('#toast').hidden = true;
            await actions.search(link);
            await wait(350);
            assert(
              near(rect('dialog[open]').width, 620) &&
                near(rect('dialog[open]').height, 620) &&
                hit('[data-a=joinRoom]'),
              '一起听 620 × 620 窗口和可操作的加入按钮',
            );
            assert(
              $('#inviteUrl').value === link &&
                !searches.includes(link) &&
                togetherRoom.parse('roomId=x%2Fy&inviterId=18').roomId === 'x/y',
              '搜索识别邀请和裸参数，不存进搜索历史',
            );
            await shot('together');
            joinable = false;
            const rejected = await actions.joinRoom().then(
              () => false,
              (e) => e.message.includes('已满'),
            );
            assert(rejected && !replies('play/invitation/accept').length, '已满房间不提交邀请接受请求');
            joinable = true;
            status = { inRoom: true, roomInfo: { ...info, roomId: 91 } };
            assert(
              await actions.joinRoom().then(
                () => false,
                () => !togetherRoom.active,
              ),
              '拒绝不匹配的房间恢复结果',
            );
            status = { inRoom: true, roomInfo: info };
            const prevCount = counts[b.id] || 0;
            await actions.joinRoom();
            await until(
              () => replies('heartbeat').length >= 2 && !togetherRoom.busy && audio.readyState >= 2,
            );
            const accept = replies('play/invitation/accept').at(-1);
            assert(
              accept.mode === 'e' &&
                accept.data.refer === 'inbox_invite' &&
                accept.data.inviterId === '18' &&
                accept.data.roomId === info.roomId &&
                replies('status/get').every((x) => x.mode === 'w+'),
              '兼容 joinable、inRoom 和缺少 roomInfo 的加入响应',
            );
            assert(
              queue.map((t) => t.id).join() === [c.id, b.id, a.id].join() &&
                nowTrack().id === b.id &&
                prefs.loop === 1 &&
                prefs.mix === 'off' &&
                !prefs.similar,
              '远端随机队列去重、保序、暂停自动过渡与连播',
            );
            assert(
              audio.paused &&
                near(audio.currentTime, 1.2, 0.04) &&
                (counts[b.id] || 0) === prevCount &&
                !replies(out).length,
              '远端暂停切歌无短暂播放、播放计数或指令回传',
            );
            assert(
              $('.roomTrack b').textContent === b.name &&
                near(rect('.roomTrack img').width, 72) &&
                near(rect('.roomMember img').height, 40) &&
                $('.roomMember strong') &&
                $('[data-a=endRoom]').textContent === '退出房间',
              '同步歌曲图、房主与成员显示',
            );
            assert(
              new URL(togetherRoom.invitation).searchParams.get('inviterId') === '42',
              '邀请链接由当前成员生成',
            );
            await shot('room');
            audio.currentTime = 2.25;
            playback.playlist.playMode = 'SINGLE_LOOP';
            await togetherRoom.poll();
            assert(
              queue.map((t) => t.id).join() === ids.join() &&
                near(audio.currentTime, 2.25, 0.04) &&
                prefs.loop === 2,
              '仅列表或模式变化保留已有进度',
            );
            let cmd = playback.playCommand;
            cmd.serverSeq++;
            cmd.progress = 2400;
            await togetherRoom.poll();
            assert(near(audio.currentTime, 2.25, 0.04), '未超过 350 毫秒的同步误差不跳转');
            cmd.serverSeq++;
            cmd.progress = 150;
            cmd.playStatus = 'PLAYING';
            await togetherRoom.poll();
            await until(() => !audio.paused && audio.currentTime > 0.16);
            assert(
              audio.currentTime < 1.4 && counts[b.id] === prevCount + 1,
              '真实音轨从暂停恢复并首次记录播放',
            );
            cmd.serverSeq++;
            cmd.playStatus = null;
            cmd.commandType = 'PAUSE';
            await togetherRoom.poll();
            assert(audio.paused && replies(out).length === 0, '无状态字段时采用暂停指令并抑制回传');
            bad = true;
            await togetherRoom.poll(false);
            await togetherRoom.poll(false);
            assert($('.roomState.reconnecting'), '连续两次空响应进入重连');
            bad = false;
            await togetherRoom.poll();
            assert(!$('.roomState.reconnecting'), '有效同步后恢复已连接');
            await wait(1080);
            seek(0.85);
            shareQueue();
            shareQueue();
            shareQueue();
            await until(() => replies(snapshot).length >= 1);
            const sent = JSON.parse(replies(out).at(-1).data.commandInfo),
              snap = JSON.parse(replies(snapshot)[0].data.playlistParam);
            assert(
              sent.commandType === 'PROGRESS' &&
                sent.progress === 850 &&
                sent.formerSongId === String(b.id) &&
                snap.version[0].version > sent.clientSeq &&
                replies(snapshot).length === 1,
              '本地定位、递增客户端序号与队列防抖',
            );
            cmd.targetSongId = 999999;
            await togetherRoom.poll();
            assert(nowTrack().id === b.id && audio.paused, '远端目标不可用时不跳到其他歌曲');
            hold = true;
            const pending = togetherRoom.poll();
            await until(() => !!delayed);
            leaveRoom();
            delayed();
            await pending;
            hold = false;
            assert(
              !togetherRoom.active &&
                nowTrack().id === b.id &&
                prefs.mix === 'smart' &&
                prefs.similar &&
                prefs.loop === 2,
              '退出后忽略迟到响应并恢复播放设置',
            );
            cmd.targetSongId = b.id;
            status = { inRoom: true, roomInfo: { ...info, creatorId: 42 } };
            calls.length = 0;
            await actions.newRoom();
            await until(() => replies(fetchList).length && !togetherRoom.busy);
            const first = JSON.parse(replies(out)[0].data.commandInfo);
            assert(
              calls
                .slice(0, 5)
                .map((r) => r.path)
                .join() === ['room/create', snapshot, out, 'heartbeat', fetchList].join() &&
                first.commandType === 'GOTO' &&
                first.clientSeq === 2 &&
                first.playStatus === 'PAUSE' &&
                $('[data-a=endRoom]').textContent === '结束房间',
              '建房先发队列、GOTO、心跳再轮询',
            );
            window.confirm = () => true;
            failEnd = true;
            await actions.endRoom();
            assert(
              !togetherRoom.active && $('#toast').textContent.includes('退出请求失败'),
              '结束请求失败仍停止本机同步并通知用户',
            );
            await togetherRoom.restore();
            await until(() => togetherRoom.active && !togetherRoom.busy);
            status = { inRoom: false };
            await togetherRoom.poll();
            assert(
              !togetherRoom.active && $('#toast').textContent.includes('已结束'),
              '恢复已有房间并识别远端结束',
            );
          } finally {
            leaveRoom();
            delayed?.();
            window.confirm = savedConfirm;
            if (dialog.open) dialog.close();
            clearQueue();
            api = savedAPI;
            profile = user;
            prefs.mix = 'off';
            await resize('ref', 980, 592);
          }
        });
        clearQueue();
        await go('settings', { tab: 'files' });
        assert(
          $('[data-pref=cacheQuality]').options.length === 7 &&
            $('[data-pref=cache] [value="20"]') &&
            $('#diskStats').textContent.includes('5 首'),
          '下载目录、音质和阈值设置',
        );
        preferences.close();
        await until(() => downloadTasks.every((t) => !['active', 'waiting', 'cancelling'].includes(t.state)));
        await actions.repairDownloads();
        assert(downloaded().length === 5, '修复下载记录保留可用文件');
        await cleanup();
        assert(
          !downloaded().length && tracks.some((t) => t.local && t.dt === 4000),
          '清理隔离下载文件保留用户导入类型',
        );
      } finally {
        if (preferences.open) preferences.close();
        await actions.cancelAll();
        clearQueue();
        prefs = saved;
        await until(() => downloadTasks.every((t) => !['active', 'waiting', 'cancelling'].includes(t.state)));
        actions.forgetFinished();
        await cleanup();
      }
    });

    await group('私信、联系人和分享 · 模拟账号', async () => {
      const oldAPI = api,
        oldProfile = profile;
      const me = { userId: 42, nickname: '晴音' },
        friend = { userId: 19, nickname: '夏天', remarkName: '暮夏', signature: '听听夏天的声音。' },
        other = { userId: 22, nickname: '遥远的海' };
      const song = { id: 17, name: '海边散步', ar: [{ name: '晴音' }] };
      const compose = (fromUser, msg, id) => ({
        id,
        fromUser,
        msg: JSON.stringify(msg),
        time: 1700000000000 + id * 60000,
      });
      const start = compose(friend, { msg: '这首歌好适合傍晚听。', song }, 3);
      const log = [
        start,
        compose(friend, { msg: '在听什么？' }, 1),
        compose(me, { msg: '刚好在找一首歌。' }, 2),
      ];
      const calls = [];
      let pending,
        delay = false;
      try {
        profile = me;
        api = async (path, data, mode) => {
          calls.push({ path, data, mode });
          switch (path) {
            case 'msg/private/users':
              return {
                msgs: [
                  {
                    fromUser: friend,
                    toUser: me,
                    lastMsg: start.msg,
                    newMsgCount: 3,
                    lastMsgTime: start.time,
                  },
                  {
                    fromUser: me,
                    toUser: other,
                    lastMsg: '{"album":{"id":1,"name":"海岸"}}',
                    newMsgCount: 4,
                    lastMsgTime: start.time,
                  },
                ],
              };
            case 'msg/private/history':
              if (delay) await new Promise((r) => (pending = r));
              if (data.userId === other.userId) return { msgs: [compose(other, { msg: '另一段对话' }, 7)] };
              return data.time === -1
                ? { msgs: log, more: true }
                : { msgs: [compose(me, { msg: '你好！' }, 0), log[1]] };
            case 'user/getfollows/42':
              return data.offset === 0
                ? { more: true, follow: [friend] }
                : { more: false, follow: [friend, other] };
            case 'msg/private/send':
              if (data.type === 'text') log.unshift(compose(me, { msg: data.msg }, 4));
              return { code: 200 };
            case 'share/friends/resource':
              return { code: 200 };
          }
          throw Error('未配置的模拟请求 ' + path);
        };
        await resize('tall', 980, 678);
        await go('messages');
        await wait(380);
        layout.messages = {
          width: rect('.dmList').width,
          compose: hit('[data-a=composeMessage]'),
          image: rect('.dmRow img').width,
        };
        assert(
          near(rect('.dmList').width, 330) &&
            hit('[data-a=composeMessage]') &&
            near(rect('.dmRow img').width, 44) &&
            $$('.dmRow').length === 2 &&
            $$('.dmRow')[1].textContent.includes('海岸'),
          '对话双栏、资源摘要与工具栏命中',
        );
        const key = (i) => $$('.dmRow')[i].dataset.v;
        await actions.openConversation(key(0));
        assert(
          calls[1].data.time === -1 &&
            calls[1].data.limit === 100 &&
            calls[1].mode === 'w+' &&
            !$('.dmRow em', $$('.dmRow')[0]) &&
            $$('.dmRow em').length === 1 &&
            near(rect('.dmHeader').height, 64) &&
            $('.dmHeader').textContent.includes('暮夏'),
          '选择联系人以 -1 读取私信和已读状态，优先显示备注',
        );
        assert(
          $('.dmBubble').textContent.includes('在听什么') &&
            $$('.dmBubble.outgoing').length === 1 &&
            near(rect('.dmResource img').width, 44) &&
            $('[data-a=sendText]').disabled,
          '按时间排序、区分收发、消息卡片和空输入禁发',
        );
        $('#toast').hidden = true;
        await shot('messages');
        await actions.older();
        assert(
          $$('.dmBubble').length === 4 &&
            $('.dmBubble').textContent.includes('你好') &&
            calls.at(-1).data.time === log[1].time,
          '向前读取历史并去重',
        );
        const separator = $('.dmDivider');
        for (let i = 0; i < 12; i++)
          separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
        assert(near(rect('.dmList').width, 270), '对话列表可调至 270 点下限');
        for (let i = 0; i < 6; i++)
          separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
        $('#dm').value = ' 收到啦 ';
        $('#dm').dispatchEvent(new Event('input'));
        await Promise.all([actions.sendText(), actions.sendText()]);
        const sent = calls.filter((c) => c.path === 'msg/private/send');
        assert(
          sent.length === 1 &&
            sent[0].data.msg === '收到啦' &&
            sent[0].data.userIds === '[19]' &&
            !$('#dm').value,
          '模拟发送去除首尾空格并防止重复提交',
        );
        await actions.composeMessage();
        await wait(280);
        assert(
          near(rect('dialog[open]').width, 480) &&
            near(rect('dialog[open]').height, 600) &&
            $$('.dmPeople button').length === 2,
          '480 × 600 联系人窗口、分页与去重',
        );
        await shot('contacts');
        $('#dmFind').value = '暮';
        $('#dmFind').dispatchEvent(new Event('input'));
        assert(
          $$('.dmPeople button').length === 1 && $('.dmPeople').textContent.includes('暮夏'),
          '按备注搜索联系人',
        );
        dialog.close();
        delay = true;
        const stale = actions.openConversation(key(0));
        await until(() => !!pending);
        delay = false;
        await actions.openConversation(key(1));
        pending();
        await stale;
        assert(
          $('.dmHistory').textContent.includes('另一段') && !$('.dmResource'),
          '切换对话后迟到内容不会混入',
        );
        share('song', song);
        await actions.sharePrivate();
        for (const option of $('#target').options) option.selected = true;
        $('#message').value = '好听';
        await actions.sendResource();
        const resource = calls.at(-1);
        assert(
          resource.mode === 'e' &&
            resource.path === 'msg/private/send' &&
            resource.data.type === 'song' &&
            resource.data.id === 17 &&
            resource.data.userIds === '[19,22]',
          '歌曲分享给多名模拟联系人',
        );
        share('album', song);
        assert(!$('[data-a=timeline]', dialog), '专辑不展示转发动态');
        share('playlist', { ...song, id: 38 });
        actions.timeline();
        $('#moment').value = '分享我的歌单';
        await actions.postMoment();
        assert(
          calls.at(-1).path === 'share/friends/resource' &&
            calls.at(-1).data.type === 'playlist' &&
            calls.at(-1).data.id === 38 &&
            calls.at(-1).mode === 'e',
          '模拟动态仅提交选定歌单及附言',
        );
      } finally {
        pending?.();
        if (dialog.open) dialog.close();
        messages.clear();
        profile = oldProfile;
        api = oldAPI;
        await resize('ref', 980, 592);
      }
    });

    await group('歌单与个人音乐库 · 模拟账号', async () => {
      const old = {
        api,
        profile,
        accountLists,
        liked,
        detailData,
        menuTrack,
        confirm: window.confirm,
        sync: prefs.sync,
        cache: prefs.cache,
      };
      const user = { userId: 123, nickname: '晴音', follows: 2, followeds: 4 };
      const songs = [71, 72, 73].map((id) => ({
        id,
        name: '测试曲目' + id,
        ar: [{ name: '歌手' }],
        al: { name: '专辑' },
        dt: 60000,
      }));
      const list = (id, items) => ({
        id,
        name: '歌单' + id,
        creator: user,
        trackCount: items.length,
        trackIds: items.map((t) => ({ id: t.id })),
        tracks: items,
      });
      const first = { ...list(1, [songs[0]]), specialType: 5 };
      let lists = [first, list(2, songs), list(3, [songs[1]])],
        changed = false,
        emptyCreation = false;
      let results = [],
        used = 0;
      const calls = (path) => results.filter((c) => c.path === path);
      const unavailable = async (fn) =>
        fn().then(
          () => false,
          () => true,
        );
      try {
        profile = user;
        prefs.sync = false;
        prefs.cache = 0;
        liked = new Set();
        api = async (path, data = {}, mode = 'e+') => {
          results.push({ path, data, mode });
          switch (path) {
            case 'user/playlist':
              return {
                playlist: lists.slice(data.offset, data.offset + 2),
                more: data.offset + 2 < lists.length,
              };
            case 'v6/playlist/detail':
              return {
                playlist:
                  changed && data.id === 2
                    ? list(2, [songs[1], songs[0]])
                    : lists.find((t) => t.id === data.id),
              };
            case 'v3/song/detail':
              return { songs: [...songs].reverse() };
            case 'playmode/intelligence/list':
              return { data: [{ id: 0 }, { id: 72 }, { id: 71 }] };
            case 'v1/radio/get':
              return { data: songs };
            case 'v3/discovery/recommend/songs':
              return { data: { dailySongs: songs } };
            case 'play-record/song/list':
              return { data: { list: [{ data: songs[1] }, {}] } };
            case 'v1/user/detail/123':
              return { profile: user, level: 7, listenSongs: 350 };
            case 'album/sublist':
            case 'artist/sublist':
              return { data: [{ id: 7, name: '已收藏' }] };
            case 'djradio/get/subed':
              return { djRadios: [{ id: 8, name: '电台' }] };
            case 'playlist/create':
              return emptyCreation ? { code: 200 } : { code: 200, playlist: list(9, []) };
            case 'playlist/order/update':
              lists = JSON.parse(data.ids).map((id) => lists.find((t) => t.id === id));
              throw Error('音乐服务返回空响应');
            case 'v1/cloud/get':
              return { data: [{ songId: 71, simpleSong: songs[0] }], size: 1234, maxSize: 2345 };
            case 'v1/playlist/manipulate/tracks':
              return { code: used++ === 0 ? 512 : 200 };
            case 'playlist/manipulate/tracks':
            case 'radio/like':
            case 'playlist/subscribe':
            case 'playlist/unsubscribe':
            case 'album/sub':
            case 'album/unsub':
            case 'artist/sub':
            case 'artist/unsub':
            case 'djradio/sub':
            case 'djradio/unsub':
            case 'playlist/remove':
            case 'feedback/weblog':
            case 'cloud/del':
              return { code: 200 };
          }
          throw Error('未覆盖的模拟账号路径 ' + path);
        };
        await go('playlists');
        assert(
          accountLists.length === 3 &&
            calls('user/playlist')[1].data.offset === 2 &&
            calls('v6/playlist/detail')[0].data.n === 0 &&
            liked.has(71),
          '个人歌单分页与收藏歌曲按原顺序读取',
        );
        const picks = await heartSongs();
        const seed = calls('playmode/intelligence/list')[0].data;
        assert(
          seed.startMusicId === 71 &&
            seed.songId === 71 &&
            seed.playlistId === 1 &&
            seed.type === 'fromPlayOne' &&
            picks.map((t) => t.id).join() === '72,71',
          '心动模式选取喜欢歌曲并恢复推荐顺序',
        );
        assert(
          (await fm()).length === 3 && calls('v1/radio/get')[0].data.mode === 'EXPLORE',
          '私人漫游探索模式',
        );
        const daily = await views.daily({}, pageToken);
        assert(
          daily.includes('测试曲目72') && calls('v3/discovery/recommend/songs').length === 1,
          '每日推荐歌曲解析',
        );
        const profilePage = await views.profile({ id: 123 });
        assert(
          profilePage.includes('晴音') && profilePage.includes('350') && profilePage.includes('歌单2'),
          '个人主页、关注数据及歌单',
        );
        await actions.sortLists();
        actions.moveList(2);
        await actions.saveListOrder();
        assert(
          calls('playlist/order/update').length === 1 &&
            calls('playlist/order/update')[0].data.ids === '[1,3,2]' &&
            accountLists[1].id === 3,
          '排序时保留喜欢歌单首位，空响应后复查避免重复提交',
        );
        await go('detail', { kind: 'playlist', id: 2 });
        menuTrack = playingList[0];
        await choice('move');
        $('#toIndex').value = 3;
        changed = true;
        assert(
          (await unavailable(actions.orderSong)) && !calls('playlist/manipulate/tracks').length,
          '远端增删歌曲后拒绝用过期页面提交排序',
        );
        changed = false;
        await actions.orderSong();
        assert(
          calls('playlist/manipulate/tracks')[0].data.trackIds === '[72,73,71]' &&
            calls('playlist/manipulate/tracks')[0].data.op === 'update',
          '核对本人歌单后按完整 ID 序列排序',
        );
        await modifyList(71, 2, 'del');
        assert(
          calls('v1/playlist/manipulate/tracks')[1].data.trackIds === '["71","71"]' &&
            calls('v1/playlist/manipulate/tracks')[1].data.op === 'del',
          '移除歌曲时处理 512 重试',
        );
        window.confirm = () => true;
        await actions.deleteList(2);
        assert(
          calls('playlist/remove')[0].mode === 'w' &&
            calls('playlist/remove')[0].data.ids === '[2]' &&
            (await unavailable(() => actions.deleteList(1))),
          '删除自建歌单请求与收藏歌单保护',
        );
        for (const priv of [false, true]) {
          actions.createList();
          $('#newName').value = '工作日';
          $('#private').checked = priv;
          await actions.makeList();
        }
        assert(
          calls('playlist/create')
            .map((c) => c.data.privacy)
            .join() === '0,10' &&
            calls('playlist/create').every((c) => c.mode === 'w' && c.data.type === 'NORMAL'),
          '公开及私密歌单参数',
        );
        emptyCreation = true;
        actions.createList();
        $('#newName').value = '模拟异常';
        assert((await unavailable(actions.makeList)) && dialog.open, '没有新歌单 ID 时不报告创建成功');
        dialog.close();
        for (const [kind, path, mode] of [
          ['artist', 'artist/sub', 'w-empty'],
          ['album', 'album/sub', 'w'],
          ['playlist', 'playlist/subscribe', 'e'],
          ['podcast', 'djradio/sub', 'w-empty'],
        ]) {
          detailData = { kind, id: 9, sub: false };
          await subscribe();
          assert(
            detailData.sub &&
              calls(path)[0].mode === mode &&
              (kind === 'artist' ? calls(path)[0].data.artistIds === '[9]' : calls(path)[0].data.id === 9),
            '模拟关注或收藏 ' + kind,
          );
          await subscribe();
          assert(
            !detailData.sub && calls(path.replace('/sub', '/unsub')).length === 1,
            '模拟取消关注或收藏 ' + kind,
          );
        }
        for (const section of ['albums', 'artists', 'subscriptions']) {
          await go(section);
          assert($('.card', page), '模拟音乐库列表 ' + section);
        }
        await go('history', { tab: 'cloud' });
        assert(playingList.length === 1 && playingList[0].id === 72, '忽略失效的云端播放记录');
        await go('cloud');
        menuTrack = playingList[0];
        assert(menuTrack?.cloudId === 71 && page.textContent.includes('测试曲目71'), '模拟云盘容量及歌曲表');
        window.confirm = () => false;
        await choice('removeCloud');
        assert(!calls('cloud/del').length, '未确认不提交删除云盘歌曲');
        window.confirm = () => true;
        await choice('removeCloud');
        assert(calls('cloud/del')[0].data.songIds[0] === 71, '模拟云盘删除使用原始歌曲 ID');
        prefs.sync = true;
        notePlay({ ...songs[0], source: 234 });
        playTime = 5.9;
        await reportEnd();
        prefs.sync = false;
        const logs = calls('feedback/weblog');
        const [start, end] = logs.map((x) => JSON.parse(x.data.logs)[0]);
        assert(
          logs[0].mode === 'log' &&
            start.action === 'startplay' &&
            start.json.content === 'id=234' &&
            start.json.id === '71',
          '模拟网易云播放记录和来源',
        );
        assert(
          logs[1].mode === 'w' &&
            end.action === 'play' &&
            end.json.sourceId === 234 &&
            end.json.time === 5 &&
            end.json.end === 'playend',
          '模拟播放时长同步只上报有效整秒',
        );
      } finally {
        if (dialog.open) dialog.close();
        window.confirm = old.confirm;
        api = old.api;
        profile = old.profile;
        accountLists = old.accountLists;
        liked = old.liked;
        detailData = old.detailData;
        menuTrack = old.menuTrack;
        prefs.sync = old.sync;
        prefs.cache = old.cache;
        reported = null;
      }
    });

    await group('离线错误处理和会话', async () => {
      await go('cloud');
      assert(page.textContent.includes('登录'), '未登录云盘提示');
      const item = tracks.find((x) => x.local && x.dt === 4000);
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
    report.failures.push(...new Set(runtimeErrors));
    report.passed = !report.failures.length;
  } catch (e) {
    report.failures.push(e.message);
  } finally {
    await save();
    web('close');
  }
})();
