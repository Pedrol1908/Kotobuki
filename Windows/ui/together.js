'use strict';

// See ListenTogetherStore, ListenTogetherModels and PlayerStore on macOS.
const togetherRoom = (() => {
  let session = null,
    operation = null;
  const idOf = (x) => String(x ?? '').trim();
  const currentSession = (s) => !!s && session === s && profile?.userId === s.uid;
  const host = (s) => idOf(s.info.creatorId) === idOf(s.uid);
  const validID = (v) => /^\d+$/.test(String(v)) && Number.isSafeInteger(+v) && +v > 0;
  const online = (t) => isOnline(t) && validID(t.id);
  const available = (s) => currentSession(s) && !s.applying && performance.now() >= s.suppress;
  function reconnect(s) {
    if (!currentSession(s)) return;
    s.failures = 2;
    refreshView();
  }
  function parse(txt) {
    const text = txt.trim().replace(/&amp;/gi, '&');
    const link = text.split(/\s+/).find((x) => /roomId=/i.test(x)) || text;
    const query = link
      .slice(link.indexOf('?') + 1)
      .split('#')[0]
      .replace(/[，。！？）」】>]+$/, '');
    const parts = new URLSearchParams(query);
    const value = (key) => [...parts].find(([k]) => k.toLowerCase() === key)?.[1].trim();
    const roomId = value('roomid'),
      inviterId = value('inviterid') || value('inviteruid');
    if (!roomId) throw Error('邀请链接中缺少房间 ID。');
    if (!inviterId) throw Error('邀请链接中缺少邀请者 ID。');
    return { roomId, inviterId };
  }
  function invitation(s) {
    if (!currentSession(s) || !online(nowTrack())) return '';
    return (
      'https://st.music.163.com/listen-together/share/?' +
      new URLSearchParams({ songId: nowTrack().id, roomId: s.id, inviterId: s.uid })
    );
  }
  async function request(route, body = {}, action = false) {
    const r = await api('listen/together/' + route, body, route === 'status/get' ? 'w+' : 'e');
    const data = r?.data;
    if (+r?.code !== 200 || data === false || data?.result === false || data?.success === false)
      throw Error(r?.message || '网易云音乐未完成一起听操作。');
    // Action responses in the native client may omit the optional payload.
    if (!action && (!data || typeof data !== 'object' || Array.isArray(data)))
      throw Error('房间数据无效，请稍后重试');
    return data;
  }
  async function getStatus() {
    const d = await request('status/get');
    const active = d.inRoom ?? d.isInRoom;
    if (typeof active !== 'boolean') throw Error('暂时无法获取一起听房间状态');
    return { active, info: d.roomInfo };
  }
  function position(s) {
    return {
      roomId: s.id,
      songId: nowTrack()?.id,
      playStatus: audio.paused ? 'PAUSE' : 'PLAY',
      progress: Math.max(0, Math.round((loadedId === nowTrack()?.id ? audio.currentTime : resumeAt) * 1000)),
    };
  }
  async function sendQueue(s) {
    if (!currentSession(s)) return;
    const ids = queue.filter(online).map((t) => String(t.id));
    if (!ids.length) return;
    const playlistParam = JSON.stringify({
      commandType: 'REPLACE',
      version: [{ userId: s.uid, version: ++s.seq }],
      anchorSongId: '',
      anchorPosition: -1,
      randomList: ids,
      displayList: ids,
    });
    await request('sync/list/command/report', { roomId: s.id, playlistParam }, true);
  }
  async function sendCommand(s, commandType, former) {
    if (!currentSession(s) || !online(nowTrack())) return;
    const { roomId, progress, playStatus, songId } = position(s);
    const commandInfo = JSON.stringify({
      commandType,
      progress,
      playStatus,
      formerSongId: String(
        former === undefined && commandType !== 'GOTO' ? songId : validID(former) ? former : -1,
      ),
      targetSongId: String(songId),
      clientSeq: ++s.seq,
    });
    await request('play/command/report', { roomId, commandInfo }, true);
  }
  async function heartbeat(s) {
    if (currentSession(s) && online(nowTrack())) await request('heartbeat', position(s), true);
  }
  function reportQueue() {
    const s = session;
    if (!available(s)) return;
    clearTimeout(s.reportTimer);
    s.reportTimer = setTimeout(() => {
      if (available(s)) sendQueue(s).catch(() => reconnect(s));
    }, 350);
  }
  function report(command, former) {
    const s = session;
    if (command === 'GOTO') refreshView();
    if (!available(s) || (command === 'PAUSE' && buffering)) return;
    sendCommand(s, command, former).catch(() => reconnect(s));
  }
  function shouldPlay(c) {
    const status = c?.playStatus?.toUpperCase();
    if (['PLAY', 'PLAYING'].includes(status)) return true;
    if (['PAUSE', 'PAUSED'].includes(status)) return false;
    const cmd = c?.commandType?.toUpperCase();
    if (['GOTO', 'NEXT', 'PREV', 'PLAY'].includes(cmd)) return true;
    if (cmd === 'PAUSE') return false;
    return !audio.paused;
  }
  async function synchronize(s, initial) {
    const before = tokenPlay;
    const { playlist: p, playCommand: c } = await request('sync/playlist/get', { roomId: s.id });
    if (!currentSession(s) || before !== tokenPlay) return;
    const mode = p?.playMode?.toUpperCase();
    const raw =
      /RANDOM|SHUFFLE/.test(mode) && p.randomList?.result?.length
        ? p.randomList.result
        : p?.displayList?.result || [];
    let ids = [...new Set(raw.filter(validID).map(Number))];
    const listKey = JSON.stringify([mode, ids, p?.version?.map((v) => [v.userId, v.version])]);
    const commandKey = JSON.stringify(
      c && [c.serverSeq, c.clientSeq, c.userId, c.commandType, c.targetSongId, c.progress, c.playStatus],
    );
    const changed = commandKey !== s.command;
    if (!initial && !changed && listKey === s.list) return;
    if (!p && !c) throw Error('一起听房间暂时没有可同步的播放内容。');
    if (!ids.length) ids = queue.filter(online).map((t) => t.id);
    const id = Number(c?.targetSongId ?? (online(nowTrack()) ? nowTrack().id : ids[0]));
    if (!validID(id)) throw Error('房间歌曲编号无效');
    if (!ids.includes(id)) ids.push(id);
    const sameList =
      ids.length === queue.length && ids.every((v, i) => v === queue[i].id && online(queue[i]));
    const list = sameList ? queue : await details(ids, queue.filter(online), 100);
    if (!currentSession(s) || before !== tokenPlay) return;
    const index = list.findIndex((t) => t.id === id);
    if (index < 0) throw Error('暂时无法获取房间歌曲');
    const playing = shouldPlay(c);
    const at = Number.isFinite(+c?.progress) ? Math.max(0, c.progress / 1000) : audio.currentTime;
    s.applying = true;
    clearTimeout(s.reportTimer);
    try {
      if (loadedId !== id || !audio.src || audio.error) {
        await play(index, at, { list, playing, signal: s.abort.signal });
        if (!currentSession(s) || loadedId !== id || queue !== list) return;
      } else {
        if ((initial || changed) && Math.abs(audio.currentTime - at) > 0.35) seek(at);
        if (!playing) audio.pause();
        else if (audio.paused) await toggle(true);
        if (!currentSession(s) || before !== tokenPlay) return;
        queue = list;
        current = index;
      }
      if (mode != null) prefs.loop = mode.includes('SINGLE') ? 2 : mode.includes('LOOP') ? 1 : 0;
      s.list = listKey;
      s.command = commandKey;
      renderBar();
      updatePanel();
      persist();
    } finally {
      s.applying = false;
      s.suppress = performance.now() + 1000;
    }
  }
  async function refreshStatus(s) {
    const status = await getStatus();
    if (!currentSession(s)) return;
    if (!status.active) return leave('一起听房间已结束。');
    if (!status.info) return;
    if (idOf(status.info.roomId) !== s.id) return leave('网易云账号已进入另一个一起听房间。');
    s.info = status.info;
  }
  function schedule(s, wait = 1000) {
    if (!currentSession(s)) return;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => poll(false), wait);
  }
  async function poll(force = true) {
    const s = session;
    if (!currentSession(s) || s.polling || operation) return;
    clearTimeout(s.timer);
    s.polling = true;
    try {
      if (force) await refreshStatus(s);
      if (!currentSession(s)) return;
      await synchronize(s, false);
      if (!currentSession(s)) return;
      if (force || ++s.tick === 1 || s.tick % 5 === 0) {
        if (!force) await refreshStatus(s);
        await heartbeat(s);
      }
      s.failures = 0;
    } catch (e) {
      if (!currentSession(s)) return;
      s.failures = force ? 2 : s.failures + 1;
      if (force) toast(e.message);
    } finally {
      s.polling = false;
      if (currentSession(s)) {
        refreshView();
        schedule(s);
      }
    }
  }
  function leave(notice) {
    operation = null;
    const s = session;
    session = null;
    if (s) {
      s.abort.abort();
      clearTimeout(s.timer);
      clearTimeout(s.reportTimer);
      Object.assign(prefs, s.saved);
      if (prefs.shuffle && queue.length && nowTrack()) {
        const t = nowTrack();
        originalQueue = queue.slice();
        if (
          s.shuffleOrder &&
          queue.length === s.shuffleOrder.length &&
          queue.every((x) => s.shuffleOrder.includes(x))
        ) {
          queue = s.shuffleOrder;
          current = queue.indexOf(t);
        } else {
          queue = [t, ...randomize(queue.filter((_, i) => i !== current))];
          current = 0;
        }
      }
      autoMix.change();
      renderBar();
      updatePanel();
      persist();
    }
    refreshView();
    if (notice) toast(notice);
  }
  async function start(kind, text = '') {
    if (operation || session || !profile?.userId) return;
    const op = (operation = { uid: profile.userId, kind });
    const active = () => operation === op && profile?.userId === op.uid;
    refreshView();
    try {
      let info;
      if (kind === 'create') {
        if (!online(nowTrack())) throw Error('请先播放一首网易云音乐歌曲，再发起一起听。');
        info = (await request('room/create', { refer: 'songplay_more' })).roomInfo;
      } else if (kind === 'join') {
        const invite = parse(text);
        const check = await request('room/check', { roomId: invite.roomId });
        if (!active()) return;
        if ((check.joinable ?? check.isJoinable) !== true)
          throw Error(
            check.status?.toUpperCase() === 'FULL' ? '一起听房间人数已满。' : '该一起听房间当前无法加入。',
          );
        info = (await request('play/invitation/accept', { refer: 'inbox_invite', ...invite })).roomInfo;
        if (!active()) return;
        if (!info) {
          const status = await getStatus();
          if (status.active) info = status.info;
        }
        if (idOf(info?.roomId) !== invite.roomId) throw Error('无法确认已加入邀请中的房间。');
      } else {
        const status = await getStatus();
        if (!status.active) return;
        info = status.info;
      }
      if (!active()) return;
      const id = idOf(info?.roomId);
      if (!id) throw Error('网易云音乐没有返回有效的一起听房间。');
      const { loop, shuffle, similar, mix } = prefs;
      const s = (session = {
        info,
        id,
        uid: op.uid,
        saved: { loop, shuffle, similar, mix },
        seq: 0,
        tick: 0,
        failures: 0,
        suppress: Infinity,
        abort: new AbortController(),
      });
      autoMix.cancel();
      if (shuffle && originalQueue?.includes(nowTrack())) {
        const t = nowTrack();
        s.shuffleOrder = queue.slice();
        queue = originalQueue;
        current = queue.indexOf(t);
      }
      originalQueue = null;
      heartModeEnabled = false;
      Object.assign(prefs, { loop: 1, shuffle: false, similar: false, mix: 'off' });
      renderBar();
      updatePanel();
      refreshView();
      try {
        if (kind === 'create') {
          await sendQueue(s);
          await sendCommand(s, 'GOTO', nowTrack()?.id);
        } else await synchronize(s, true);
        if (kind !== 'restore') await heartbeat(s);
      } catch (e) {
        reconnect(s);
        if (active() && kind !== 'restore') toast('房间已连接，等待同步。' + e.message);
      }
      s.suppress = performance.now() + 1000;
      schedule(s, 0);
    } finally {
      if (operation === op) {
        operation = null;
        refreshView();
      }
    }
  }
  async function end() {
    const s = session;
    if (!s || operation || !confirm(host(s) ? '要结束这个一起听房间吗？' : '要退出这个一起听房间吗？'))
      return;
    leave();
    const op = (operation = { uid: s.uid, kind: 'end' });
    refreshView();
    try {
      await request('end/v2', { roomId: s.id }, true);
    } catch (e) {
      if (op === operation) toast('已停止本机同步，网易云房间退出请求失败。' + e.message);
    } finally {
      if (op === operation) {
        operation = null;
        refreshView();
      }
    }
  }
  function inactiveView() {
    return `<div class="roomIntro">${icon('people')}
      <div><h3>和朋友一起听歌</h3><span>播放、暂停、切歌、进度和队列都会通过网易云一起听房间同步。</span></div>
      ${
        profile
          ? `${pill('newRoom', '发起一起听', '', 'people', 'primary')}
      <small ${online(nowTrack()) ? 'hidden' : ''}>请先播放一首歌曲，再发起一起听。</small>
      <div class="roomEntry"><b>加入房间</b><textarea id="inviteUrl" rows="2" maxlength="2048" aria-label="邀请链接" placeholder="粘贴邀请链接或房间号"></textarea>${pill('joinRoom', '加入房间')}</div>`
          : `<div class="roomLogin">${icon('user')}<h3>需要登录</h3><span>登录网易云音乐后即可创建或加入房间。</span>${pill('account', '登录')}</div>`
      }</div>`;
  }
  function activeView(s) {
    const t = nowTrack(),
      reconnecting = s.failures >= 2;
    const users = (Array.isArray(s.info.roomUsers) ? s.info.roomUsers : [])
      .map(
        (user) =>
          `<div class="roomMember">${img(user.avatarUrl, 160, 'circle')}${esc(user.nickname || '网易云用户')}${idOf(user.userId) === idOf(s.info.creatorId) ? '<strong>房主</strong>' : ''}</div>`,
      )
      .join('');
    return `<div class="roomLive">
      <div class="roomState ${reconnecting ? 'reconnecting' : ''}">${icon(reconnecting ? 'refresh' : 'okCircle')}
      <div><b role="status">${reconnecting ? '正在重新连接' : '已同步'}</b><small>${host(s) ? '你发起的房间' : '已加入好友的房间'}</small></div>
      ${btn('refreshRoom', 'refresh', '刷新')}</div>
      ${t ? `<div class="roomTrack">${img(cover(t), 288)}<div><small>正在同步播放</small><b>${esc(t.name)}</b><span>${esc(artist(t))}</span></div></div>` : ''}
      <div class="roomMembers"><b>房间成员</b>${users}</div>
      <div class="row">${invitation(s) ? pill('invite', '邀请好友', '', 'shareUp', 'primary') : ''}
      ${pill('endRoom', host(s) ? '结束房间' : '退出房间')}</div></div>`;
  }
  function refreshView(text = '') {
    const body = $('#roomBody');
    if (!dialog.open || !body) return;
    // Keep the typed invitation, scroll position and keyboard focus across polls.
    const content = session ? activeView(session) : inactiveView();
    if (body.previousHTML !== content) {
      const input = $('#inviteUrl')?.value ?? text,
        scroll = body.scrollTop,
        focus = document.activeElement?.dataset.a;
      body.innerHTML = content;
      body.previousHTML = content;
      if ($('#inviteUrl')) {
        $('#inviteUrl').value = input;
        const inputField = $('#inviteUrl');
        inputField.oninput = () => {
          inputField.style.height = 'auto';
          inputField.style.height = Math.min(94, inputField.scrollHeight + 2) + 'px';
          refreshView();
        };
        inputField.style.height = Math.min(94, inputField.scrollHeight + 2) + 'px';
      }
      if (focus)
        $$('button', body)
          .find((x) => x.dataset.a === focus)
          ?.focus({ preventScroll: true });
      body.scrollTop = scroll;
    }
    $('#roomProgress').hidden = !operation;
    for (const el of $$('button,textarea', body)) el.disabled = !!operation;
    if ($('#inviteUrl')) {
      $('[data-a=newRoom]', body).disabled = !!operation || !online(nowTrack());
      $('[data-a=joinRoom]', body).disabled = !!operation || !$('#inviteUrl').value.trim();
    }
  }
  async function open(text = '') {
    modal('一起听', '<div id="roomBody"></div>');
    dialog.classList.add('roomSheet');
    $('.modalHead', dialog).innerHTML =
      '<h2>一起听</h2><span id="roomProgress" role="status" aria-label="同步中" hidden></span>' +
      pill('dismiss', '完成');
    refreshView(text);
    if (profile && !session) await start('restore').catch((e) => toast(e.message));
  }
  async function invite() {
    const url = invitation(session);
    if (!url) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: '一起听邀请', url });
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    await copyText(url);
  }
  Object.assign(actions, {
    together: () => open(),
    newRoom: () => start('create'),
    joinRoom: () => start('join', $('#inviteUrl').value),
    invite,
    refreshRoom: () => poll(),
    endRoom: end,
  });
  return {
    open,
    parse,
    report,
    reportQueue,
    leave,
    restore: () => start('restore'),
    poll,
    refreshView,
    get active() {
      return !!session;
    },
    get saved() {
      return session?.saved;
    },
    get invitation() {
      return invitation(session);
    },
    get busy() {
      return !!(operation || session?.polling);
    },
    locked() {
      if (session) toast('一起听期间，播放模式由房间管理');
      return !!session;
    },
    isLink(text) {
      return /roomId=/i.test(text) && /inviterU?id=/i.test(text);
    },
  };
})();
const { leave: leaveRoom, report: syncRoom, reportQueue: shareQueue } = togetherRoom;
